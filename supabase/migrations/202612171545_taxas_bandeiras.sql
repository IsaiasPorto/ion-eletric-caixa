-- Taxas por bandeira (2026-12-17): cada bandeira tem sua taxa.
--
-- Decisões registradas:
-- 1. Tabela nova config_taxas_bandeiras, uma linha por bandeira
--    (visa, mastercard, elo, amex, hipercard, outra), semeada VAZIA:
--    taxa null = não configurada, nunca chute. Débito e crédito
--    separados; crédito parcelado (2x+) tem taxa própria opcional
--    (null = usa a taxa de crédito da bandeira). Dias até cair também
--    por bandeira (null = usa os dias da configuração geral).
-- 2. config_taxas (geral) continua existindo como reserva: campo da
--    bandeira em branco cai para a geral, e venda antiga sem bandeira
--    continua funcionando pela geral, sem recálculo em massa.
-- 3. lancamentos.bandeira guarda a bandeira da venda no cartão (só
--    entrada em débito/crédito; o trigger limpa fora disso). O trigger
--    lancamentos_financeiro_regras resolve taxa/líquido/data pela
--    bandeira, com a mesma regra da lib src/lib/financeiro.ts.
--    Trocar forma, bandeira ou cruzar 1x<->2x+ na edição recalcula a
--    taxa (se ela não foi alterada à mão no mesmo update); editar só
--    valor/descrição mantém a taxa gravada da venda.
-- 4. Backup: exportar_backup() passa a incluir config_taxas_bandeiras
--    (e lancamentos já leva a coluna bandeira no to_jsonb). Versão 2.
-- 5. atualizar_lancamento_removendo_dinheiro ganha p_bandeira para a
--    edição dinheiro -> cartão não perder a bandeira escolhida.
-- 6. Taxa manual por venda: as taxas da maquininha mudam conforme o
--    volume/meta do mês, então o administrador informa na agenda o
--    valor REAL descontado naquela venda, em reais
--    (lancamentos.taxa_desconto_valor + taxa_manual). O líquido é
--    bruto - desconto e a taxa_percentual gravada é a equivalente
--    (desconto/bruto*100), calculada no trigger. A bandeira fica como
--    padrão/sugestão inicial; o desconto informado manda. Limpar
--    (desconto/taxa null + taxa_manual false) volta ao padrão da
--    bandeira/geral. Desconto manual sobrevive a troca de
--    bandeira/parcelas na edição; trocar a forma (débito<->crédito)
--    volta ao padrão. A data de recebimento é mantida no ajuste.

select set_config('request.headers', '{}', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select set_config('request.jwt.claim.sub', '', false);

-- ===== Lançamentos: bandeira do cartão =====

alter table public.lancamentos
  add column if not exists bandeira text,
  add column if not exists taxa_manual boolean not null default false,
  add column if not exists taxa_desconto_valor numeric(12,2);

comment on column public.lancamentos.taxa_manual is
  'True quando o desconto foi informado manualmente para esta venda (agenda de cartão a cair), sobrescrevendo o padrão da bandeira. Limpar volta ao padrão.';
comment on column public.lancamentos.taxa_desconto_valor is
  'Valor real descontado pela maquininha nesta venda, em R$ (só com taxa_manual). Líquido = valor - desconto; taxa_percentual é a equivalente.';

comment on column public.lancamentos.bandeira is
  'Bandeira do cartão da venda (visa, mastercard, elo, amex, hipercard, outra). Null em venda antiga sem bandeira (vale a taxa geral) e fora de entrada em débito/crédito.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lancamentos_desconto_valido') then
    alter table public.lancamentos add constraint lancamentos_desconto_valido
      check (taxa_desconto_valor is null or taxa_desconto_valor >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'lancamentos_bandeira_valida') then
    alter table public.lancamentos add constraint lancamentos_bandeira_valida
      check (bandeira is null or bandeira in
        ('visa', 'mastercard', 'elo', 'amex', 'hipercard', 'outra'));
  end if;
end;
$$;

create index if not exists lancamentos_bandeira_idx
  on public.lancamentos (bandeira, data)
  where bandeira is not null;

-- ===== Configuração de taxas por bandeira =====

create table if not exists public.config_taxas_bandeiras (
  bandeira text primary key check (bandeira in
    ('visa', 'mastercard', 'elo', 'amex', 'hipercard', 'outra')),
  taxa_debito numeric(6,3) check (taxa_debito is null or taxa_debito between 0 and 100),
  taxa_credito numeric(6,3) check (taxa_credito is null or taxa_credito between 0 and 100),
  taxa_credito_parcelado numeric(6,3)
    check (taxa_credito_parcelado is null or taxa_credito_parcelado between 0 and 100),
  dias_recebimento_debito integer
    check (dias_recebimento_debito is null or dias_recebimento_debito between 0 and 90),
  dias_recebimento_credito integer
    check (dias_recebimento_credito is null or dias_recebimento_credito between 0 and 90),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);

comment on table public.config_taxas_bandeiras is
  'Taxas e prazos da maquininha por bandeira. Campo null = usa a configuração geral (config_taxas); parcelado null = usa o crédito da bandeira. Membro lê; só administrador altera.';

-- Nasce vazia de propósito: nenhuma taxa é chutada.
insert into public.config_taxas_bandeiras (bandeira) values
  ('visa'), ('mastercard'), ('elo'), ('amex'), ('hipercard'), ('outra')
on conflict (bandeira) do nothing;

alter table public.config_taxas_bandeiras enable row level security;
revoke all on public.config_taxas_bandeiras from public, anon, authenticated;
grant select, insert, update, delete on public.config_taxas_bandeiras to anon, authenticated;
grant all on public.config_taxas_bandeiras to service_role;

drop policy if exists "Membro lê taxas por bandeira" on public.config_taxas_bandeiras;
create policy "Membro lê taxas por bandeira" on public.config_taxas_bandeiras
  for select to anon, authenticated using ((select public.membro_caixa()));
drop policy if exists "Admin cria taxas por bandeira" on public.config_taxas_bandeiras;
create policy "Admin cria taxas por bandeira" on public.config_taxas_bandeiras
  for insert to anon, authenticated with check ((select public.admin_caixa()));
drop policy if exists "Admin altera taxas por bandeira" on public.config_taxas_bandeiras;
create policy "Admin altera taxas por bandeira" on public.config_taxas_bandeiras
  for update to anon, authenticated
  using ((select public.admin_caixa())) with check ((select public.admin_caixa()));
drop policy if exists "Admin exclui taxas por bandeira" on public.config_taxas_bandeiras;
create policy "Admin exclui taxas por bandeira" on public.config_taxas_bandeiras
  for delete to anon, authenticated using ((select public.admin_caixa()));

-- ===== Carimbo e auditoria da tabela nova (mesmas trilhas) =====

create or replace function public.financeiro_carimbo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ator uuid := public.ator_caixa_id();
  v_esperado numeric;
  v_contado numeric;
begin
  if tg_table_name in ('config_taxas', 'config_taxas_bandeiras') then
    new.atualizado_por := v_ator;
    new.atualizado_em := now();
    return new;
  end if;

  if tg_table_name = 'fechamentos_conferencia' then
    select coalesce(sum(value::numeric), 0) into v_esperado
      from jsonb_each_text(new.esperado)
     where value ~ '^-?[0-9]+(\.[0-9]+)?$';
    select coalesce(sum(value::numeric), 0) into v_contado
      from jsonb_each_text(new.contado)
     where value ~ '^-?[0-9]+(\.[0-9]+)?$';
    new.diferenca := round(v_contado - v_esperado, 2);
    new.justificativa := btrim(coalesce(new.justificativa, ''));
    if new.diferenca <> 0 and new.justificativa = '' then
      raise exception 'A conferência deu diferença de R$ %. Escreva a justificativa para fechar.',
        replace(to_char(abs(new.diferenca), 'FM999999999990.00'), '.', ',');
    end if;
    new.fechado_por := v_ator;
    new.fechado_em := now();
    return new;
  end if;

  -- contas_receber / contas_fixas_recorrentes / saldos_contas
  if tg_op = 'INSERT' then
    new.criado_por := v_ator;
    new.criado_em := now();
  else
    new.id := old.id;
    new.criado_por := old.criado_por;
    new.criado_em := old.criado_em;
  end if;
  new.atualizado_por := v_ator;
  new.atualizado_em := now();
  return new;
end;
$$;
revoke execute on function public.financeiro_carimbo_trigger()
  from public, anon, authenticated;
grant execute on function public.financeiro_carimbo_trigger() to service_role;

create or replace function public.financeiro_auditoria_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_novo jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_velho jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_rotulo text := coalesce(
    v_novo ->> 'nome', v_novo ->> 'cliente', v_novo ->> 'bandeira',
    v_novo ->> 'data',
    v_velho ->> 'nome', v_velho ->> 'cliente', v_velho ->> 'bandeira',
    v_velho ->> 'data', '');
  v_acao text := tg_table_name || '_' ||
    case tg_op when 'INSERT' then 'criado'
               when 'UPDATE' then 'alterado' else 'excluido' end;
begin
  perform public.auditoria_registrar(
    v_acao, tg_table_name,
    coalesce(v_novo ->> 'id', v_novo ->> 'bandeira', v_novo ->> 'data',
             v_velho ->> 'id', v_velho ->> 'bandeira', v_velho ->> 'data'),
    format('%s em %s%s.',
      case tg_op when 'INSERT' then 'Criou'
                 when 'UPDATE' then 'Alterou' else 'Excluiu' end,
      tg_table_name,
      case when v_rotulo <> '' then ': ' || left(v_rotulo, 80) else '' end),
    jsonb_build_object('antes', v_velho, 'depois', v_novo));
  return coalesce(new, old);
end;
$$;
revoke execute on function public.financeiro_auditoria_trigger()
  from public, anon, authenticated;
grant execute on function public.financeiro_auditoria_trigger() to service_role;

drop trigger if exists financeiro_carimbo on public.config_taxas_bandeiras;
create trigger financeiro_carimbo before insert or update
  on public.config_taxas_bandeiras
  for each row execute function public.financeiro_carimbo_trigger();
drop trigger if exists financeiro_auditoria on public.config_taxas_bandeiras;
create trigger financeiro_auditoria after insert or update or delete
  on public.config_taxas_bandeiras
  for each row execute function public.financeiro_auditoria_trigger();

-- ===== Trigger do cartão: taxa/líquido/data pela bandeira =====

create or replace function public.lancamentos_financeiro_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_forma text := new.forma::text;
  v_config public.config_taxas%rowtype;
  v_bandeira public.config_taxas_bandeiras%rowtype;
  v_parcelas integer := greatest(coalesce(new.parcelas, 1), 1);
  v_taxa_config numeric;
  v_dias integer;
begin
  -- Só venda no cartão tem bandeira/taxa/recebimento; o resto limpa os
  -- campos para nunca sobrar líquido de uma forma anterior.
  if new.tipo::text <> 'entrada' or v_forma not in ('debito', 'credito') then
    new.bandeira := null;
    new.taxa_manual := false;
    new.taxa_desconto_valor := null;
    new.taxa_percentual := null;
    new.valor_liquido := null;
    new.data_recebimento := null;
    return new;
  end if;

  select * into v_config from public.config_taxas where id;
  if new.bandeira is not null then
    select * into v_bandeira
      from public.config_taxas_bandeiras where bandeira = new.bandeira;
  end if;

  -- Bandeira primeiro, geral como reserva. Parcelado (2x+) usa a taxa
  -- própria da bandeira, se houver; senão a de crédito dela, senão a geral.
  v_taxa_config := case
    when v_forma = 'debito'
      then coalesce(v_bandeira.taxa_debito, v_config.taxa_debito)
    when v_parcelas >= 2
      then coalesce(v_bandeira.taxa_credito_parcelado,
                    v_bandeira.taxa_credito, v_config.taxa_credito)
    else coalesce(v_bandeira.taxa_credito, v_config.taxa_credito)
  end;

  -- Trocou forma/bandeira ou cruzou 1x<->2x+ mantendo a taxa antiga:
  -- ela era da configuração anterior, então volta para a configurada.
  -- Taxa alterada à mão no mesmo update é respeitada, e taxa manual
  -- da venda sobrevive a troca de bandeira/parcelas (só a troca de
  -- forma débito<->crédito a derruba de volta ao padrão).
  if tg_op = 'UPDATE'
     and new.taxa_percentual is not distinct from old.taxa_percentual
     and new.taxa_desconto_valor is not distinct from old.taxa_desconto_valor
     and (old.tipo::text <> 'entrada'
          or old.forma::text not in ('debito', 'credito')
          or old.forma::text <> v_forma
          or (not new.taxa_manual
              and (old.bandeira is distinct from new.bandeira
                   or (v_forma = 'credito'
                       and (greatest(coalesce(old.parcelas, 1), 1) >= 2)
                           <> (v_parcelas >= 2))))) then
    new.taxa_percentual := null;
    new.taxa_manual := false;
    new.taxa_desconto_valor := null;
  end if;

  if new.taxa_manual and new.taxa_desconto_valor is not null then
    -- Desconto real em R$ manda: líquido = bruto - desconto e o
    -- percentual gravado é o equivalente. Desconto acima do valor
    -- (ex.: valor editado para baixo) trava no valor da venda.
    new.taxa_desconto_valor := least(round(new.taxa_desconto_valor, 2), new.valor);
    new.taxa_percentual := case when new.valor > 0
      then round(new.taxa_desconto_valor / new.valor * 100, 3) else 0 end;
    new.valor_liquido := round(new.valor - new.taxa_desconto_valor, 2);
  else
    if new.taxa_percentual is null then
      new.taxa_percentual := v_taxa_config;
      new.taxa_manual := false;
    end if;
    if not new.taxa_manual then
      new.taxa_desconto_valor := null;
    end if;
    new.valor_liquido := case
      when new.taxa_percentual is null then null
      else round(new.valor * (1 - new.taxa_percentual / 100), 2) end;
    if new.taxa_manual and new.valor_liquido is not null then
      -- Manual só em % (caminho antigo): grava o desconto equivalente
      -- para os dois campos ficarem consistentes.
      new.taxa_desconto_valor := round(new.valor - new.valor_liquido, 2);
    end if;
  end if;

  v_dias := case v_forma
    when 'debito' then coalesce(v_bandeira.dias_recebimento_debito,
                                v_config.dias_recebimento_debito, 1)
    else coalesce(v_bandeira.dias_recebimento_credito,
                  v_config.dias_recebimento_credito, 30)
         + (v_parcelas - 1) * 30 end;

  -- Recalcula a data quando ela não veio, ou quando
  -- data/tipo/forma/parcelas/bandeira mudaram. Editar só a
  -- data_recebimento é ajuste manual e é mantido.
  if new.data_recebimento is null
     or (tg_op = 'UPDATE'
         and (new.data is distinct from old.data
              or new.tipo is distinct from old.tipo
              or new.forma is distinct from old.forma
              or new.parcelas is distinct from old.parcelas
              or new.bandeira is distinct from old.bandeira)) then
    new.data_recebimento := new.data + v_dias;
  end if;
  return new;
end;
$$;
revoke execute on function public.lancamentos_financeiro_regras()
  from public, anon, authenticated;
grant execute on function public.lancamentos_financeiro_regras() to service_role;

drop trigger if exists lancamentos_financeiro_trigger on public.lancamentos;
create trigger lancamentos_financeiro_trigger
before insert or update on public.lancamentos
for each row execute function public.lancamentos_financeiro_regras();

-- ===== Edição dinheiro -> cartão leva a bandeira junto =====

drop function if exists public.atualizar_lancamento_removendo_dinheiro(
  uuid, date, text, numeric, text, integer, text, uuid);

create or replace function public.atualizar_lancamento_removendo_dinheiro(
  p_id uuid,
  p_data date,
  p_tipo text,
  p_valor numeric,
  p_forma text,
  p_bandeira text default null,
  p_parcelas integer default 1,
  p_descricao text default '',
  p_categoria_id uuid default null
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
  if p_bandeira is not null and p_bandeira not in
      ('visa', 'mastercard', 'elo', 'amex', 'hipercard', 'outra') then
    raise exception 'Bandeira inválida.';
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
      bandeira = case when p_tipo = 'entrada' and p_forma in ('debito', 'credito')
                      then p_bandeira else null end,
      parcelas = p_parcelas, descricao = coalesce(p_descricao, ''),
      categoria_id = p_categoria_id, dinheiro_sem_detalhamento = false
  where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.atualizar_lancamento_removendo_dinheiro(
  uuid, date, text, numeric, text, text, integer, text, uuid) from public;
grant execute on function public.atualizar_lancamento_removendo_dinheiro(
  uuid, date, text, numeric, text, text, integer, text, uuid)
  to anon, authenticated, service_role;

-- ===== Backup: inclui as taxas por bandeira (versão 2) =====

create or replace function public.exportar_backup()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_backup jsonb;
begin
  if not public.eh_admin_maximo() then
    raise exception 'Apenas o administrador máximo pode exportar o backup.';
  end if;

  v_backup := jsonb_build_object(
    'versao', 2,
    'gerado_em', now(),
    'tabelas', jsonb_build_object(
      'lancamentos', (select coalesce(jsonb_agg(to_jsonb(l) order by l.data, l.criado_em), '[]'::jsonb)
                      from public.lancamentos l),
      'lancamentos_dinheiro', (select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb)
                      from public.lancamentos_dinheiro d),
      'categorias', (select coalesce(jsonb_agg(to_jsonb(c) order by c.ordem, c.nome), '[]'::jsonb)
                      from public.categorias c),
      'metas', (select coalesce(jsonb_agg(to_jsonb(m) order by m.ano, m.mes), '[]'::jsonb)
                      from public.metas m),
      'fechamentos', (select coalesce(jsonb_agg(to_jsonb(f) order by f.data), '[]'::jsonb)
                      from public.fechamentos f),
      'fechamentos_conferencia', (select coalesce(jsonb_agg(to_jsonb(f) order by f.data), '[]'::jsonb)
                      from public.fechamentos_conferencia f),
      'vendas_anteriores', (select coalesce(jsonb_agg(to_jsonb(v) order by v.ano, v.mes), '[]'::jsonb)
                      from public.vendas_anteriores v),
      'boletos', (select coalesce(jsonb_agg(to_jsonb(b) order by b.vencimento), '[]'::jsonb)
                      from public.boletos b),
      'contas_receber', (select coalesce(jsonb_agg(to_jsonb(c) order by c.vencimento), '[]'::jsonb)
                      from public.contas_receber c),
      'contas_fixas_recorrentes', (select coalesce(jsonb_agg(to_jsonb(c) order by c.nome), '[]'::jsonb)
                      from public.contas_fixas_recorrentes c),
      'saldos_contas', (select coalesce(jsonb_agg(to_jsonb(s) order by s.nome), '[]'::jsonb)
                      from public.saldos_contas s),
      'config_taxas', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
                      from public.config_taxas c),
      'config_taxas_bandeiras', (select coalesce(jsonb_agg(to_jsonb(c) order by c.bandeira), '[]'::jsonb)
                      from public.config_taxas_bandeiras c),
      'loja_configuracao', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
                      from public.loja_configuracao c),
      'caixa_fisico_movimentos', (select coalesce(jsonb_agg(to_jsonb(m) order by m.id), '[]'::jsonb)
                      from public.caixa_fisico_movimentos m),
      'comprovantes_lancamentos', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
                      from public.comprovantes_lancamentos c),
      'profiles', (select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb)
                      from public.profiles p),
      'user_roles', (select coalesce(jsonb_agg(to_jsonb(u)), '[]'::jsonb)
                      from public.user_roles u),
      'acessos_dispositivo', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', a.id, 'nome', a.nome, 'status', a.status,
                        'papel', a.papel, 'solicitado_em', a.solicitado_em,
                        'aprovado_em', a.aprovado_em,
                        'sessao_expira_em', a.sessao_expira_em)), '[]'::jsonb)
                      from public.acessos_dispositivo a),
      'auditoria_atividade', (select coalesce(jsonb_agg(to_jsonb(a) order by a.id), '[]'::jsonb)
                      from public.auditoria_atividade a)
    )
  );

  insert into public.backup_registros (criado_por, tamanho_bytes)
  values (auth.uid(), octet_length(v_backup::text));
  perform public.auditoria_registrar(
    'backup_exportado', 'backup_registros', null,
    format('Exportou o backup completo da loja (%s bytes).',
           octet_length(v_backup::text)),
    jsonb_build_object('tamanho_bytes', octet_length(v_backup::text)));

  return v_backup;
end;
$$;
revoke execute on function public.exportar_backup() from public, anon;
grant execute on function public.exportar_backup() to authenticated, service_role;

-- Realtime da tabela nova (RLS continua valendo na entrega).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime'
                       and schemaname = 'public'
                       and tablename = 'config_taxas_bandeiras') then
    alter publication supabase_realtime add table public.config_taxas_bandeiras;
  end if;
end;
$$;
