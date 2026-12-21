-- Caixa físico (2026-12-16): quanto dinheiro há na gaveta, denominação
-- por denominação (notas 200/100/50/20/10/5/2 e moedas 1/0,50/0,25/0,10/0,05).
--
-- Desenho:
-- - lancamentos_dinheiro guarda o detalhamento de cada lançamento em
--   dinheiro: o que ENTROU na gaveta (notas recebidas) e o que SAIU
--   (troco devolvido ou retirada). Líquido = entrou - saiu = valor lançado.
-- - caixa_fisico_movimentos é o livro-razão da gaveta (append-only):
--   entrada, troco, retirada, ajuste de contagem, estorno e correção.
--   O saldo por denominação é a soma dos movimentos. Editar/excluir um
--   lançamento gera correção/estorno, nunca apaga o rastro.
-- - A regra antiga "dinheiro só em múltiplos de R$ 50" cai: o usuário
--   pediu exatidão tintim por tintim. Valor em dinheiro agora precisa ser
--   formável com as denominações (múltiplo de R$ 0,05) e vir detalhado.
-- - Lançamentos antigos em dinheiro ficam marcados
--   dinheiro_sem_detalhamento e NÃO mexem na gaveta; o administrador
--   concilia pela contagem de abertura/ajuste.
-- - Escrita só pelas RPCs/triggers (security definer); leitura do saldo
--   para membros aprovados, movimentos só para administrador.

-- ===== Coluna de legado + fim da regra dos múltiplos de 50 =====
alter table public.lancamentos
  add column if not exists dinheiro_sem_detalhamento boolean not null default false;
update public.lancamentos
  set dinheiro_sem_detalhamento = true
  where forma = 'dinheiro' and not dinheiro_sem_detalhamento;
alter table public.lancamentos drop constraint if exists dinheiro_multiplo_de_50;
alter table public.lancamentos drop constraint if exists dinheiro_formavel_gaveta;
alter table public.lancamentos add constraint dinheiro_formavel_gaveta
  check (forma <> 'dinheiro' or mod(round(valor * 100), 5) = 0);

-- ===== Tabelas =====
create table if not exists public.lancamentos_dinheiro (
  lancamento_id uuid primary key references public.lancamentos(id) on delete cascade,
  entrou jsonb not null default '{}'::jsonb,
  saiu jsonb not null default '{}'::jsonb,
  criado_por uuid,
  criado_em timestamptz not null default now(),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);
alter table public.lancamentos_dinheiro enable row level security;
revoke all on public.lancamentos_dinheiro from public, anon, authenticated;
grant all on public.lancamentos_dinheiro to service_role;

create table if not exists public.caixa_fisico_movimentos (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('entrada', 'retirada', 'troco', 'ajuste', 'estorno', 'correcao')),
  lancamento_id uuid,
  denominacoes jsonb not null default '{}'::jsonb,
  valor numeric not null default 0,
  ator_id uuid,
  ator_nome text not null default 'Sistema',
  ator_tipo text not null default 'sistema' check (ator_tipo in ('email', 'dispositivo', 'sistema')),
  resumo text not null default '',
  criado_em timestamptz not null default now()
);
create index if not exists caixa_fisico_movimentos_data_idx
  on public.caixa_fisico_movimentos (criado_em desc, id desc);
alter table public.caixa_fisico_movimentos enable row level security;
revoke all on public.caixa_fisico_movimentos from public, anon, authenticated;
grant all on public.caixa_fisico_movimentos to service_role;

-- ===== Helpers =====
create or replace function public.eh_membro_geral()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (auth.uid() is not null and (public.has_role(auth.uid(), 'admin')
                                 or public.has_role(auth.uid(), 'funcionario')))
    or public.dispositivo_membro(), false)
$$;
revoke execute on function public.eh_membro_geral() from public;
-- Precisa de execute para anon/authenticated: é usada em policy de leitura,
-- que é avaliada como o usuário que consulta. Só devolve booleano sobre
-- quem chama, igual a dispositivo_membro().
grant execute on function public.eh_membro_geral() to anon, authenticated, service_role;

-- Valida e normaliza uma contagem {centavos: quantidade}. Só denominações
-- reais da gaveta; quantidade inteira entre 0 e 100000 (sinal à parte).
create or replace function public.caixa_fisico_validar_contagem(p_contagem jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_chave text;
  v_qtd numeric;
  v_saida jsonb := '{}'::jsonb;
begin
  if p_contagem is null or jsonb_typeof(p_contagem) <> 'object' then
    raise exception 'Informe as notas e moedas da gaveta.';
  end if;
  for v_chave, v_qtd in select key, value::numeric from jsonb_each_text(p_contagem) loop
    if v_chave not in ('20000','10000','5000','2000','1000','500','200','100','50','25','10','5') then
      raise exception 'Denominação inválida no caixa físico: %.', v_chave;
    end if;
    if v_qtd is null or v_qtd <> trunc(v_qtd) or v_qtd < 0 or v_qtd > 100000 then
      raise exception 'Quantidade inválida de notas/moedas no caixa físico.';
    end if;
    if v_qtd > 0 then
      v_saida := v_saida || jsonb_build_object(v_chave, v_qtd::integer);
    end if;
  end loop;
  return v_saida;
end;
$$;
revoke execute on function public.caixa_fisico_validar_contagem(jsonb) from public, anon, authenticated;
grant execute on function public.caixa_fisico_validar_contagem(jsonb) to service_role;

create or replace function public.caixa_fisico_total_centavos(p_contagem jsonb)
returns bigint language sql immutable set search_path = public as $$
  select coalesce(sum(key::bigint * value::bigint), 0)::bigint
  from jsonb_each_text(coalesce(p_contagem, '{}'::jsonb))
$$;
revoke execute on function public.caixa_fisico_total_centavos(jsonb) from public, anon, authenticated;
grant execute on function public.caixa_fisico_total_centavos(jsonb) to service_role;

-- Saldo atual por denominação (soma do livro-razão), com todas as chaves.
create or replace function public.caixa_fisico_saldo_atual()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(denom, qtd), '{}'::jsonb)
  from (
    select d.denom, coalesce(sum((m.denominacoes ->> d.denom)::bigint), 0) as qtd
    from (values ('20000'),('10000'),('5000'),('2000'),('1000'),('500'),('200'),
                 ('100'),('50'),('25'),('10'),('5')) as d(denom)
    left join public.caixa_fisico_movimentos m on m.denominacoes ? d.denom
    group by d.denom
  ) s
$$;
revoke execute on function public.caixa_fisico_saldo_atual() from public, anon, authenticated;
grant execute on function public.caixa_fisico_saldo_atual() to service_role;

-- "2× R$ 50 · 1× R$ 20" para resumos legíveis (aceita quantidade negativa).
create or replace function public.caixa_fisico_resumir(p_contagem jsonb)
returns text language sql immutable set search_path = public as $$
  select coalesce(string_agg(
    format('%s× R$ %s', qtd,
      case denom
        when '20000' then '200' when '10000' then '100' when '5000' then '50'
        when '2000' then '20' when '1000' then '10' when '500' then '5'
        when '200' then '2' when '100' then '1' when '50' then '0,50'
        when '25' then '0,25' when '10' then '0,10' else '0,05' end),
    ' · ' order by denom::bigint desc), 'nada')
  from (
    select key as denom, value::bigint as qtd
    from jsonb_each_text(coalesce(p_contagem, '{}'::jsonb))
    where value::bigint <> 0
  ) x
$$;
revoke execute on function public.caixa_fisico_resumir(jsonb) from public, anon, authenticated;
grant execute on function public.caixa_fisico_resumir(jsonb) to service_role;

-- Registra um movimento no livro-razão + auditoria, com o ator atual.
create or replace function public.caixa_fisico_registrar(
  p_tipo text, p_lancamento_id uuid, p_delta jsonb, p_resumo text
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_nome text;
  v_tipo text;
  v_delta jsonb := '{}'::jsonb;
  v_chave text;
  v_qtd bigint;
begin
  for v_chave, v_qtd in select key, value::bigint from jsonb_each_text(coalesce(p_delta, '{}'::jsonb)) loop
    if v_qtd <> 0 then v_delta := v_delta || jsonb_build_object(v_chave, v_qtd); end if;
  end loop;
  if v_delta = '{}'::jsonb and p_tipo <> 'ajuste' then return; end if;

  if auth.uid() is not null then
    v_id := auth.uid(); v_tipo := 'email';
    select coalesce(nullif(btrim(nome), ''), email, 'Usuário') into v_nome
    from public.profiles where id = v_id;
  elsif public.dispositivo_atual_id() is not null then
    v_id := public.dispositivo_atual_id(); v_tipo := 'dispositivo';
    select nome into v_nome from public.acessos_dispositivo where id = v_id;
  else
    v_tipo := 'sistema';
  end if;

  insert into public.caixa_fisico_movimentos
    (tipo, lancamento_id, denominacoes, valor, ator_id, ator_nome, ator_tipo, resumo)
  values (p_tipo, p_lancamento_id, v_delta,
          public.caixa_fisico_total_centavos(v_delta) / 100.0,
          v_id, coalesce(nullif(btrim(v_nome), ''), 'Sistema'), v_tipo, left(p_resumo, 500));

  perform public.auditoria_registrar(
    'caixa_fisico_' || p_tipo, 'caixa_fisico',
    coalesce(p_lancamento_id::text, ''), p_resumo,
    jsonb_build_object('denominacoes', v_delta), v_id, v_nome, v_tipo);
end;
$$;
revoke execute on function public.caixa_fisico_registrar(text, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.caixa_fisico_registrar(text, uuid, jsonb, text) to service_role;

-- Delta líquido de um detalhamento: entrou - saiu, por denominação.
create or replace function public.caixa_fisico_delta(p_entrou jsonb, p_saiu jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(denom, qtd), '{}'::jsonb)
  from (
    select d.denom,
           coalesce((p_entrou ->> d.denom)::bigint, 0)
           - coalesce((p_saiu ->> d.denom)::bigint, 0) as qtd
    from (values ('20000'),('10000'),('5000'),('2000'),('1000'),('500'),('200'),
                 ('100'),('50'),('25'),('10'),('5')) as d(denom)
  ) s where qtd <> 0
$$;
revoke execute on function public.caixa_fisico_delta(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.caixa_fisico_delta(jsonb, jsonb) to service_role;

-- Trava de estoque: nenhuma denominação pode ficar negativa na gaveta.
create or replace function public.caixa_fisico_conferir_estoque(p_delta jsonb)
returns void language plpgsql stable security definer set search_path = public as $$
declare
  v_saldo jsonb := public.caixa_fisico_saldo_atual();
  v_chave text;
  v_delta bigint;
  v_disponivel bigint;
begin
  for v_chave, v_delta in select key, value::bigint from jsonb_each_text(coalesce(p_delta, '{}'::jsonb)) loop
    v_disponivel := coalesce((v_saldo ->> v_chave)::bigint, 0);
    if v_disponivel + v_delta < 0 then
      raise exception 'Não há notas/moedas de R$ % suficientes na gaveta: há % e a operação tiraria %. Confira a contagem no Caixa físico.',
        case v_chave
          when '20000' then '200' when '10000' then '100' when '5000' then '50'
          when '2000' then '20' when '1000' then '10' when '500' then '5'
          when '200' then '2' when '100' then '1' when '50' then '0,50'
          when '25' then '0,25' when '10' then '0,10' else '0,05' end,
        v_disponivel, -v_delta;
    end if;
  end loop;
end;
$$;
revoke execute on function public.caixa_fisico_conferir_estoque(jsonb) from public, anon, authenticated;
grant execute on function public.caixa_fisico_conferir_estoque(jsonb) to service_role;

-- ===== Trigger do detalhamento: valida e movimenta a gaveta =====
create or replace function public.lancamentos_dinheiro_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_lanc public.lancamentos%rowtype;
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_delta jsonb;
  v_delta_antigo jsonb;
  v_correcao jsonb;
  v_liquido bigint;
begin
  perform pg_advisory_xact_lock(884600);

  if tg_op = 'DELETE' then
    v_delta := public.caixa_fisico_delta(old.entrou, old.saiu);
    perform public.caixa_fisico_registrar('estorno', old.lancamento_id,
      public.caixa_fisico_delta(old.saiu, old.entrou),
      format('Estorno do detalhamento em dinheiro (%s) por exclusão/alteração do lançamento.',
             public.caixa_fisico_resumir(v_delta)));
    return old;
  end if;

  select * into v_lanc from public.lancamentos where id = new.lancamento_id;
  if not found then raise exception 'Lançamento não encontrado.'; end if;
  if v_lanc.forma <> 'dinheiro' then
    raise exception 'Detalhamento por denominação só vale para lançamento em dinheiro.';
  end if;

  new.entrou := public.caixa_fisico_validar_contagem(new.entrou);
  new.saiu := public.caixa_fisico_validar_contagem(new.saiu);
  v_liquido := public.caixa_fisico_total_centavos(new.entrou)
             - public.caixa_fisico_total_centavos(new.saiu);
  if v_lanc.tipo = 'entrada' and v_liquido <> round(v_lanc.valor * 100) then
    raise exception 'O detalhamento não fecha: recebido menos troco precisa ser exatamente o valor lançado.';
  end if;
  if v_lanc.tipo = 'saida' and (new.entrou <> '{}'::jsonb
      or -v_liquido <> round(v_lanc.valor * 100)) then
    raise exception 'O detalhamento não fecha: as notas/moedas retiradas precisam somar exatamente o valor lançado.';
  end if;

  if tg_op = 'INSERT' then
    new.criado_por := v_uid;
    new.criado_em := now();
    new.atualizado_por := v_uid;
    new.atualizado_em := now();
    v_delta := public.caixa_fisico_delta(new.entrou, new.saiu);
    perform public.caixa_fisico_conferir_estoque(v_delta);
    if v_lanc.tipo = 'entrada' then
      perform public.caixa_fisico_registrar('entrada', new.lancamento_id, new.entrou,
        format('Entrada em dinheiro na gaveta: %s.', public.caixa_fisico_resumir(new.entrou)));
      if new.saiu <> '{}'::jsonb then
        perform public.caixa_fisico_registrar('troco', new.lancamento_id,
          public.caixa_fisico_delta('{}'::jsonb, new.saiu),
          format('Troco devolvido da gaveta: %s.', public.caixa_fisico_resumir(new.saiu)));
      end if;
    else
      perform public.caixa_fisico_registrar('retirada', new.lancamento_id,
        public.caixa_fisico_delta('{}'::jsonb, new.saiu),
        format('Retirada em dinheiro da gaveta: %s.', public.caixa_fisico_resumir(new.saiu)));
    end if;
  else
    new.lancamento_id := old.lancamento_id;
    new.criado_por := old.criado_por;
    new.criado_em := old.criado_em;
    new.atualizado_por := v_uid;
    new.atualizado_em := now();
    v_delta_antigo := public.caixa_fisico_delta(old.entrou, old.saiu);
    v_delta := public.caixa_fisico_delta(new.entrou, new.saiu);
    -- correção = novo líquido - antigo líquido, por denominação
    select coalesce(jsonb_object_agg(denom, qtd), '{}'::jsonb) into v_correcao
    from (
      select d.denom,
             coalesce((v_delta ->> d.denom)::bigint, 0)
             - coalesce((v_delta_antigo ->> d.denom)::bigint, 0) as qtd
      from (values ('20000'),('10000'),('5000'),('2000'),('1000'),('500'),('200'),
                   ('100'),('50'),('25'),('10'),('5')) as d(denom)
    ) s where qtd <> 0;
    perform public.caixa_fisico_conferir_estoque(v_correcao);
    perform public.caixa_fisico_registrar('correcao', new.lancamento_id, v_correcao,
      format('Correção do detalhamento em dinheiro: antes %s; agora %s.',
             public.caixa_fisico_resumir(v_delta_antigo),
             public.caixa_fisico_resumir(v_delta)));
  end if;
  return new;
end;
$$;
revoke execute on function public.lancamentos_dinheiro_regras() from public, anon, authenticated;
grant execute on function public.lancamentos_dinheiro_regras() to service_role;

drop trigger if exists lancamentos_dinheiro_regras_trigger on public.lancamentos_dinheiro;
create trigger lancamentos_dinheiro_regras_trigger
before insert or update or delete on public.lancamentos_dinheiro
for each row execute function public.lancamentos_dinheiro_regras();

-- Dinheiro novo sempre detalhado; detalhe só em lançamento em dinheiro.
-- Constraint trigger adiado: a RPC grava lançamento + detalhe na mesma
-- transação, em qualquer ordem.
create or replace function public.lancamentos_dinheiro_obrigatorio()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.forma = 'dinheiro' and not new.dinheiro_sem_detalhamento
     and not exists (select 1 from public.lancamentos_dinheiro d
                     where d.lancamento_id = new.id) then
    raise exception 'Informe as notas e moedas deste lançamento em dinheiro (Caixa físico).';
  end if;
  if new.forma <> 'dinheiro'
     and exists (select 1 from public.lancamentos_dinheiro d
                 where d.lancamento_id = new.id) then
    raise exception 'Este lançamento tem detalhamento em dinheiro; remova-o antes de mudar a forma.';
  end if;
  return null;
end;
$$;
revoke execute on function public.lancamentos_dinheiro_obrigatorio() from public, anon, authenticated;
grant execute on function public.lancamentos_dinheiro_obrigatorio() to service_role;

drop trigger if exists lancamentos_dinheiro_obrigatorio_trigger on public.lancamentos;
create constraint trigger lancamentos_dinheiro_obrigatorio_trigger
after insert or update on public.lancamentos
deferrable initially deferred
for each row execute function public.lancamentos_dinheiro_obrigatorio();

-- Leitura do detalhamento junto do lançamento (join do app): só membros.
grant select on public.lancamentos_dinheiro to anon, authenticated;
drop policy if exists lancamentos_dinheiro_leitura on public.lancamentos_dinheiro;
create policy lancamentos_dinheiro_leitura on public.lancamentos_dinheiro
  for select using (public.eh_membro_geral());

-- ===== RPCs =====
create or replace function public.caixa_fisico_saldo()
returns table (
  denominacoes jsonb,
  sem_detalhamento_qtd bigint,
  sem_detalhamento_valor numeric,
  ultimo_ajuste_em timestamptz,
  ultimo_ajuste_por text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_membro_geral() then
    raise exception 'Apenas usuários aprovados podem ver o caixa físico.';
  end if;
  return query
  select public.caixa_fisico_saldo_atual(),
    (select count(*) from public.lancamentos l
      where l.forma = 'dinheiro' and l.dinheiro_sem_detalhamento),
    (select coalesce(sum(case when l.tipo = 'entrada' then l.valor else -l.valor end), 0)
      from public.lancamentos l
      where l.forma = 'dinheiro' and l.dinheiro_sem_detalhamento),
    (select m.criado_em from public.caixa_fisico_movimentos m
      where m.tipo = 'ajuste' order by m.id desc limit 1),
    (select m.ator_nome from public.caixa_fisico_movimentos m
      where m.tipo = 'ajuste' order by m.id desc limit 1);
end;
$$;
revoke execute on function public.caixa_fisico_saldo() from public;
grant execute on function public.caixa_fisico_saldo() to anon, authenticated, service_role;

create or replace function public.listar_movimentos_caixa_fisico(
  p_limite integer default 60,
  p_antes timestamptz default null,
  p_antes_id bigint default null
)
returns table (
  id bigint, tipo text, lancamento_id uuid, denominacoes jsonb, valor numeric,
  ator_nome text, ator_tipo text, resumo text, criado_em timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode ver os movimentos do caixa físico.';
  end if;
  return query
    select m.id, m.tipo, m.lancamento_id, m.denominacoes, m.valor,
           m.ator_nome, m.ator_tipo, m.resumo, m.criado_em
    from public.caixa_fisico_movimentos m
    where p_antes is null
       or (m.criado_em, m.id) < (p_antes, coalesce(p_antes_id, 9223372036854775807))
    order by m.criado_em desc, m.id desc
    limit least(greatest(coalesce(p_limite, 60), 1), 200);
end;
$$;
revoke execute on function public.listar_movimentos_caixa_fisico(integer, timestamptz, bigint) from public;
grant execute on function public.listar_movimentos_caixa_fisico(integer, timestamptz, bigint)
  to anon, authenticated, service_role;

create or replace function public.ajustar_contagem_caixa_fisico(
  p_denominacoes jsonb, p_motivo text default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_alvo jsonb;
  v_saldo jsonb;
  v_delta jsonb;
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode ajustar a contagem do caixa físico.';
  end if;
  perform pg_advisory_xact_lock(884600);
  v_alvo := public.caixa_fisico_validar_contagem(p_denominacoes);
  v_saldo := public.caixa_fisico_saldo_atual();
  select coalesce(jsonb_object_agg(denom, qtd), '{}'::jsonb) into v_delta
  from (
    select d.denom,
           coalesce((v_alvo ->> d.denom)::bigint, 0)
           - coalesce((v_saldo ->> d.denom)::bigint, 0) as qtd
    from (values ('20000'),('10000'),('5000'),('2000'),('1000'),('500'),('200'),
                 ('100'),('50'),('25'),('10'),('5')) as d(denom)
  ) s where qtd <> 0;
  perform public.caixa_fisico_registrar('ajuste', null, v_delta,
    format('Contagem do caixa físico ajustada para %s (total R$ %s)%s.',
      public.caixa_fisico_resumir(v_alvo),
      replace(to_char(public.caixa_fisico_total_centavos(v_alvo) / 100.0,
                      'FM999999999990.00'), '.', ','),
      case when nullif(btrim(coalesce(p_motivo, '')), '') is not null
           then ' — ' || left(btrim(p_motivo), 200) else '' end));
end;
$$;
revoke execute on function public.ajustar_contagem_caixa_fisico(jsonb, text) from public;
grant execute on function public.ajustar_contagem_caixa_fisico(jsonb, text)
  to anon, authenticated, service_role;

-- Salva lançamento em dinheiro + detalhamento numa transação só.
create or replace function public.salvar_lancamento_dinheiro(
  p_id uuid,
  p_client_id uuid,
  p_data date,
  p_tipo text,
  p_valor numeric,
  p_descricao text,
  p_categoria_id uuid,
  p_entrou jsonb,
  p_saiu jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_admin boolean := public.eh_admin_geral();
  v_id uuid := p_id;
  v_existente public.lancamentos%rowtype;
begin
  if not public.eh_membro_geral() then
    raise exception 'Apenas usuários aprovados podem lançar no caixa.';
  end if;
  if p_tipo not in ('entrada', 'saida') then raise exception 'Tipo inválido.'; end if;
  perform pg_advisory_xact_lock(884600);

  if v_id is null and p_client_id is not null then
    select id into v_id from public.lancamentos where client_id = p_client_id;
  end if;

  if v_id is null then
    insert into public.lancamentos
      (client_id, data, tipo, valor, forma, parcelas, descricao, categoria_id,
       criado_por, dinheiro_sem_detalhamento)
    values (coalesce(p_client_id, gen_random_uuid()), p_data, p_tipo, p_valor,
            'dinheiro', null, coalesce(p_descricao, ''), p_categoria_id,
            v_uid, false)
    returning id into v_id;
  else
    select * into v_existente from public.lancamentos where id = v_id for update;
    if not found then raise exception 'Lançamento não encontrado.'; end if;
    if not v_admin and v_existente.criado_por is distinct from v_uid then
      raise exception 'Você só pode alterar os seus próprios lançamentos.';
    end if;
    update public.lancamentos
    set data = p_data, tipo = p_tipo, valor = p_valor, forma = 'dinheiro',
        parcelas = null, descricao = coalesce(p_descricao, ''),
        categoria_id = p_categoria_id, dinheiro_sem_detalhamento = false
    where id = v_id;
  end if;

  -- Sem INSERT ... ON CONFLICT: ele dispararia o trigger de INSERT mesmo
  -- no caminho de atualização e movimentaria a gaveta duas vezes.
  if exists (select 1 from public.lancamentos_dinheiro where lancamento_id = v_id) then
    update public.lancamentos_dinheiro
    set entrou = coalesce(p_entrou, '{}'::jsonb), saiu = coalesce(p_saiu, '{}'::jsonb)
    where lancamento_id = v_id;
  else
    insert into public.lancamentos_dinheiro (lancamento_id, entrou, saiu)
    values (v_id, coalesce(p_entrou, '{}'::jsonb), coalesce(p_saiu, '{}'::jsonb));
  end if;

  return v_id;
end;
$$;
revoke execute on function public.salvar_lancamento_dinheiro(uuid, uuid, date, text, numeric, text, uuid, jsonb, jsonb) from public;
grant execute on function public.salvar_lancamento_dinheiro(uuid, uuid, date, text, numeric, text, uuid, jsonb, jsonb)
  to anon, authenticated, service_role;

-- Realtime: a gaveta atualiza nas outras telas abertas.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime'
                       and schemaname = 'public'
                       and tablename = 'caixa_fisico_movimentos') then
    alter publication supabase_realtime add table public.caixa_fisico_movimentos;
  end if;
end;
$$;

-- Editar um lançamento em dinheiro para outra forma: remove o
-- detalhamento (estorno na gaveta) e atualiza o lançamento na mesma
-- transação, para nunca ficar meio caminho.
create or replace function public.atualizar_lancamento_removendo_dinheiro(
  p_id uuid,
  p_data date,
  p_tipo text,
  p_valor numeric,
  p_forma text,
  p_parcelas integer,
  p_descricao text,
  p_categoria_id uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_existente public.lancamentos%rowtype;
begin
  if not public.eh_membro_geral() then
    raise exception 'Apenas usuários aprovados podem lançar no caixa.';
  end if;
  if p_forma = 'dinheiro' then
    raise exception 'Para continuar em dinheiro, use o detalhamento por denominação.';
  end if;
  perform pg_advisory_xact_lock(884600);
  select * into v_existente from public.lancamentos where id = p_id for update;
  if not found then raise exception 'Lançamento não encontrado.'; end if;
  if not public.eh_admin_geral() and v_existente.criado_por is distinct from v_uid then
    raise exception 'Você só pode alterar os seus próprios lançamentos.';
  end if;
  delete from public.lancamentos_dinheiro where lancamento_id = p_id;
  update public.lancamentos
  set data = p_data, tipo = p_tipo, valor = p_valor, forma = p_forma,
      parcelas = p_parcelas, descricao = coalesce(p_descricao, ''),
      categoria_id = p_categoria_id, dinheiro_sem_detalhamento = false
  where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.atualizar_lancamento_removendo_dinheiro(uuid, date, text, numeric, text, integer, text, uuid) from public;
grant execute on function public.atualizar_lancamento_removendo_dinheiro(uuid, date, text, numeric, text, integer, text, uuid)
  to anon, authenticated, service_role;
