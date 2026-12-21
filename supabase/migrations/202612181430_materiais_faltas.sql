-- Aba Materiais (2026-12-18): consulta/cadastro de balcão para todos os
-- papéis aprovados (funcionário, administrador e administrador máximo).
-- Seções por metro (fios e cabos, tubos, mangueiras, cordas e arames,
-- pregos) e tintas (quantidade, tipo e preço) em materiais_loja; lista
-- de faltas em lista_faltas, com checkbox "comprado": ao marcar, o item
-- sai da lista ativa e entra no histórico agrupado pelo mês da compra
-- (comprado_em). Começa vazia: nenhum material real é inventado aqui.
--
-- Acesso: membro_caixa() em tudo — administrador a qualquer hora,
-- funcionário só dentro do turno (mesma regra do resto da loja),
-- revogado/visitante não lê nem escreve. Aparelho aprovado consulta
-- como anon + segredo no cabeçalho, por isso as policies valem para
-- anon E authenticated e quem decide é a função de identidade.
-- Alterações entram na auditoria/Histórico da loja, como o resto.

select set_config('request.headers', '{}', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select set_config('request.jwt.claim.sub', '', false);

create table if not exists public.materiais_loja (
  id uuid primary key default gen_random_uuid(),
  secao text not null check (secao in (
    'fios_cabos', 'tubos', 'mangueiras', 'cordas_arames', 'pregos', 'tintas'
  )),
  nome text not null check (char_length(btrim(nome)) between 1 and 160),
  -- Preço por metro nas seções de metro; preço da lata/embalagem em tintas.
  preco numeric(12,2) not null check (preco >= 0),
  -- Só tintas usam quantidade/tipo (ex.: "3,6 L", "acrílica fosca").
  quantidade text not null default '' check (char_length(quantidade) <= 60),
  tipo text not null default '' check (char_length(tipo) <= 80),
  criado_por uuid,
  criado_em timestamptz not null default now(),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);
comment on table public.materiais_loja is
  'Materiais e preços de balcão por seção (metro; tintas com quantidade/tipo). Todos os membros aprovados leem/escrevem; funcionário só no turno.';
create index if not exists materiais_loja_secao_idx
  on public.materiais_loja (secao, nome);
-- Mesmo material não duplica na seção; tinta igual com outra
-- quantidade/tipo continua permitida.
create unique index if not exists materiais_loja_unico_uidx
  on public.materiais_loja
     (secao, lower(btrim(nome)), lower(btrim(tipo)), lower(btrim(quantidade)));

create table if not exists public.lista_faltas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 160),
  observacao text not null default '' check (char_length(observacao) <= 300),
  -- Null = ainda faltando (lista ativa). Preenchido = comprado, vai
  -- para o histórico do mês de comprado_em (America/Bahia na tela).
  comprado_em timestamptz,
  comprado_por uuid,
  criado_por uuid,
  criado_em timestamptz not null default now(),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);
comment on table public.lista_faltas is
  'Lista de faltas da loja. comprado_em null = faltando; preenchido = comprado e no histórico mensal. Membros aprovados leem/escrevem; funcionário só no turno.';
create index if not exists lista_faltas_ativas_idx
  on public.lista_faltas (criado_em) where comprado_em is null;
create index if not exists lista_faltas_historico_idx
  on public.lista_faltas (comprado_em desc) where comprado_em is not null;

-- RLS: membro aprovado (no turno, se funcionário) faz tudo nas duas.
do $$
declare t text;
begin
  foreach t in array array['materiais_loja', 'lista_faltas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format(
      'grant select, insert, update, delete on public.%I to anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists "Membro vê %s" on public.%I', t, t);
    execute format(
      'create policy "Membro vê %s" on public.%I for select to anon, authenticated '
      'using ((select public.membro_caixa()))', t, t);
    execute format('drop policy if exists "Membro cria %s" on public.%I', t, t);
    execute format(
      'create policy "Membro cria %s" on public.%I for insert to anon, authenticated '
      'with check ((select public.membro_caixa()))', t, t);
    execute format('drop policy if exists "Membro altera %s" on public.%I', t, t);
    execute format(
      'create policy "Membro altera %s" on public.%I for update to anon, authenticated '
      'using ((select public.membro_caixa())) with check ((select public.membro_caixa()))', t, t);
    execute format('drop policy if exists "Membro exclui %s" on public.%I', t, t);
    execute format(
      'create policy "Membro exclui %s" on public.%I for delete to anon, authenticated '
      'using ((select public.membro_caixa()))', t, t);
  end loop;
end;
$$;

-- Carimbos: quem criou/alterou é o banco que diz, não a tela. Na lista
-- de faltas, marcar comprado carimba comprado_por; desmarcar limpa.
create or replace function public.materiais_carimbo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ator uuid := public.ator_caixa_id();
begin
  if tg_op = 'INSERT' then
    new.criado_por := v_ator;
    new.criado_em := now();
  else
    new.id := old.id;
    new.criado_por := old.criado_por;
    new.criado_em := old.criado_em;
  end if;
  new.nome := btrim(new.nome);
  if tg_table_name = 'materiais_loja' then
    new.quantidade := btrim(coalesce(new.quantidade, ''));
    new.tipo := btrim(coalesce(new.tipo, ''));
    if new.secao <> 'tintas' then
      new.quantidade := '';
      new.tipo := '';
    end if;
  elsif tg_table_name = 'lista_faltas' then
    new.observacao := btrim(coalesce(new.observacao, ''));
    if new.comprado_em is null then
      new.comprado_por := null;
    elsif tg_op = 'INSERT' or old.comprado_em is null then
      new.comprado_por := v_ator;
    else
      new.comprado_por := old.comprado_por;
    end if;
  end if;
  new.atualizado_por := v_ator;
  new.atualizado_em := now();
  return new;
end;
$$;
revoke execute on function public.materiais_carimbo_trigger()
  from public, anon, authenticated;
grant execute on function public.materiais_carimbo_trigger() to service_role;

do $$
declare t text;
begin
  foreach t in array array['materiais_loja', 'lista_faltas'] loop
    execute format('drop trigger if exists materiais_carimbo on public.%I', t);
    execute format(
      'create trigger materiais_carimbo before insert or update on public.%I '
      'for each row execute function public.materiais_carimbo_trigger()', t);
    -- Fora do turno, funcionário recebe a mensagem clara do turno em
    -- vez da negação genérica do RLS (mesma trava das outras tabelas).
    execute format('drop trigger if exists materiais_turno on public.%I', t);
    execute format(
      'create trigger materiais_turno before insert or update or delete on public.%I '
      'for each row execute function public.turno_funcionario_trigger()', t);
  end loop;
end;
$$;

-- Auditoria: mesma trilha do resto da loja (Histórico da loja).
create or replace function public.materiais_auditoria_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_novo jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_velho jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_nome text := coalesce(v_novo ->> 'nome', v_velho ->> 'nome', '');
  v_acao text;
  v_resumo text;
begin
  if tg_table_name = 'lista_faltas' and tg_op = 'UPDATE'
     and (v_velho ->> 'comprado_em') is null
     and (v_novo ->> 'comprado_em') is not null then
    v_acao := 'falta_comprada';
    v_resumo := format('Marcou como comprado na lista de faltas: %s.', left(v_nome, 80));
  elsif tg_table_name = 'lista_faltas' and tg_op = 'UPDATE'
     and (v_velho ->> 'comprado_em') is not null
     and (v_novo ->> 'comprado_em') is null then
    v_acao := 'falta_reaberta';
    v_resumo := format('Voltou para a lista de faltas: %s.', left(v_nome, 80));
  else
    v_acao := tg_table_name || '_' ||
      case tg_op when 'INSERT' then 'criado'
                 when 'UPDATE' then 'alterado' else 'excluido' end;
    v_resumo := format('%s em %s%s.',
      case tg_op when 'INSERT' then 'Cadastrou'
                 when 'UPDATE' then 'Alterou' else 'Excluiu' end,
      case tg_table_name when 'materiais_loja' then 'Materiais'
                         else 'Lista de faltas' end,
      case when v_nome <> '' then ': ' || left(v_nome, 80) else '' end);
  end if;
  perform public.auditoria_registrar(
    v_acao, tg_table_name,
    coalesce(v_novo ->> 'id', v_velho ->> 'id'),
    v_resumo,
    jsonb_build_object('antes', v_velho, 'depois', v_novo));
  return coalesce(new, old);
end;
$$;
revoke execute on function public.materiais_auditoria_trigger()
  from public, anon, authenticated;
grant execute on function public.materiais_auditoria_trigger() to service_role;

do $$
declare t text;
begin
  foreach t in array array['materiais_loja', 'lista_faltas'] loop
    execute format('drop trigger if exists materiais_auditoria on public.%I', t);
    execute format(
      'create trigger materiais_auditoria after insert or update or delete '
      'on public.%I for each row execute function public.materiais_auditoria_trigger()', t);
  end loop;
end;
$$;

-- Realtime (RLS continua valendo na entrega): o balcão vê a falta
-- marcada/comprada nos outros aparelhos sem recarregar.
do $$
declare t text;
begin
  foreach t in array array['materiais_loja', 'lista_faltas'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables
                       where pubname = 'supabase_realtime'
                         and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;
