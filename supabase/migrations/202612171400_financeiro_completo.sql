-- Financeiro completo (2026-12-17): itens 1-6, 10, 11 e 14 da avaliação
-- crítica do Project M. Aditivo e idempotente onde possível; não apaga
-- dado nenhum. Identidade reaproveitada, sem função nova de papel:
--   admin_caixa()       = eh_admin_geral() (e-mail admin, aparelho chefe
--                         ou administrador máximo)
--   membro_caixa()      = admin a qualquer hora; funcionário só no turno
--   funcionario_caixa() / ator_caixa_id() = papel e id de quem chama
--   eh_admin_maximo()   = só a conta de e-mail da loja (boletos/backup)
-- Aparelho aprovado consulta como anon + segredo no cabeçalho; por isso
-- as policies novas valem para anon E authenticated e quem decide é a
-- função de identidade, nunca a role do Postgres sozinha.
--
-- Decisões registradas:
-- 1. Cartão: taxa/líquido/data de recebimento só para ENTRADA em débito
--    ou crédito. Crédito parcelado guarda o líquido TOTAL e a data da
--    ÚLTIMA parcela (data + dias_credito + (parcelas-1)*30); não há
--    agenda parcela a parcela nesta etapa. Taxa não informada pega o
--    padrão de config_taxas; sem padrão, líquido fica null (sem chute).
--    Lançamento antigo NÃO é recalculado em massa (dispararia auditoria
--    e travaria em dia fechado): editar o lançamento recalcula.
-- 2. Funcionário enxuto no banco: vê lista e totais da semana atual da
--    loja (sábado até hoje), lança e corrige/exclui só os próprios dessa
--    semana. Não acessa metas, vendas_anteriores, boletos (já era só
--    máximo), contas_receber, contas_fixas_recorrentes, saldos_contas,
--    fechamentos_conferencia, auditoria (já era só admin), comprovante
--    de outro, saldo/movimentos da gaveta. Continua detalhando dinheiro
--    nos próprios lançamentos (RPC salvar_lancamento_dinheiro) e lendo
--    categorias. Nomes de pessoas/papéis continuam visíveis para a lista
--    da semana mostrar o autor. Fechamentos (dia fechado) ele vê só os
--    da semana atual, para saber por que um dia travou.
-- 3. As policies das tabelas antigas são SUBSTITUÍDAS por completo
--    (drop dinâmico de todas + recriação): policy permissiva antiga
--    esquecida somaria com a nova e furaria o enxuto. A matriz recriada
--    está no fim deste arquivo; administrador mantém tudo.
-- 4. Backup: exportar_backup() só do administrador máximo, registra em
--    backup_registros e na auditoria. Sem pg_cron confirmado, nenhum
--    agendamento é criado no banco: agendar fora (manual/semanal) e
--    guardar o JSON fora do Supabase. Arquivos de comprovante NÃO vão
--    no JSON (só os metadados); o bucket precisa de cópia à parte.
--
-- Sessão de migration (pooler/SQL editor) pode vir com request.headers
-- vazio (''), e o cast para jsonb em dispositivo_secret_hash quebra no
-- primeiro trigger que consulta identidade (seed de categorias). Zera
-- o contexto de requisição nesta sessão: migration não é usuário.
select set_config('request.headers', '{}', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select set_config('request.jwt.claim.sub', '', false);

-- Mesma lógica de sempre, só tolerando request.headers vazio ('') de
-- sessão direta/pooler, que antes quebrava o cast para jsonb.
create or replace function public.dispositivo_secret_hash()
returns text language sql stable security definer set search_path = public as $$
  select case
    when coalesce(nullif(current_setting('request.headers', true), '')::jsonb
                    ->> 'x-ion-device-secret', '') = ''
      then null
    else encode(sha256(convert_to(
      nullif(current_setting('request.headers', true), '')::jsonb
        ->> 'x-ion-device-secret', 'UTF8'
    )), 'hex')
  end
$$;

-- ===== Helpers de calendário da loja =====

create or replace function public.hoje_loja()
returns date language sql stable set search_path = public as $$
  select (now() at time zone 'America/Bahia')::date
$$;

create or replace function public.semana_loja_inicio()
returns date language sql stable set search_path = public as $$
  -- Semana da loja: sábado a sexta (mesma conta de lancamentos_regras).
  select public.hoje_loja()
       - ((extract(dow from public.hoje_loja())::int + 1) % 7)
$$;

revoke execute on function public.hoje_loja() from public;
revoke execute on function public.semana_loja_inicio() from public;
grant execute on function public.hoje_loja() to anon, authenticated, service_role;
grant execute on function public.semana_loja_inicio() to anon, authenticated, service_role;

-- ===== Configuração de taxas da maquininha (linha única) =====

create table if not exists public.config_taxas (
  id boolean primary key default true check (id),
  taxa_debito numeric(6,3) check (taxa_debito is null or taxa_debito between 0 and 100),
  taxa_credito numeric(6,3) check (taxa_credito is null or taxa_credito between 0 and 100),
  dias_recebimento_debito integer not null default 1
    check (dias_recebimento_debito between 0 and 90),
  dias_recebimento_credito integer not null default 30
    check (dias_recebimento_credito between 0 and 90),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);

comment on table public.config_taxas is
  'Taxas padrão da maquininha e prazos de recebimento. Taxa null = ainda não configurada (líquido do cartão fica null). Membro lê (para a tela prever o líquido); só administrador altera.';

insert into public.config_taxas (id) values (true) on conflict (id) do nothing;

alter table public.config_taxas enable row level security;
revoke all on public.config_taxas from public, anon, authenticated;
grant select, insert, update, delete on public.config_taxas to anon, authenticated;
grant all on public.config_taxas to service_role;

drop policy if exists "Membro lê taxas" on public.config_taxas;
create policy "Membro lê taxas" on public.config_taxas
  for select to anon, authenticated using ((select public.membro_caixa()));
drop policy if exists "Admin cria taxas" on public.config_taxas;
create policy "Admin cria taxas" on public.config_taxas
  for insert to anon, authenticated with check ((select public.admin_caixa()));
drop policy if exists "Admin altera taxas" on public.config_taxas;
create policy "Admin altera taxas" on public.config_taxas
  for update to anon, authenticated
  using ((select public.admin_caixa())) with check ((select public.admin_caixa()));
drop policy if exists "Admin exclui taxas" on public.config_taxas;
create policy "Admin exclui taxas" on public.config_taxas
  for delete to anon, authenticated using ((select public.admin_caixa()));

-- ===== Lançamentos: taxa, líquido e data de recebimento do cartão =====

alter table public.lancamentos
  add column if not exists taxa_percentual numeric(6,3),
  add column if not exists valor_liquido numeric(12,2),
  add column if not exists data_recebimento date;

comment on column public.lancamentos.taxa_percentual is
  'Taxa da maquininha (%) aplicada nesta venda no cartão; null fora de entrada em débito/crédito ou sem taxa configurada.';
comment on column public.lancamentos.valor_liquido is
  'Valor líquido esperado do cartão: valor * (1 - taxa/100). No crédito parcelado é o total, não uma parcela.';
comment on column public.lancamentos.data_recebimento is
  'Quando o cartão cai. Crédito parcelado: data da última parcela (simplificação registrada).';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lancamentos_taxa_valida') then
    alter table public.lancamentos add constraint lancamentos_taxa_valida
      check (taxa_percentual is null or taxa_percentual between 0 and 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'lancamentos_liquido_valido') then
    alter table public.lancamentos add constraint lancamentos_liquido_valido
      check (valor_liquido is null or valor_liquido >= 0);
  end if;
end;
$$;

create index if not exists lancamentos_recebimento_idx
  on public.lancamentos (data_recebimento)
  where data_recebimento is not null;

create or replace function public.lancamentos_financeiro_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_forma text := new.forma::text;
  v_config public.config_taxas%rowtype;
  v_dias integer;
begin
  -- Só venda no cartão tem taxa/recebimento; o resto limpa os campos
  -- para nunca sobrar líquido de uma forma anterior.
  if new.tipo::text <> 'entrada' or v_forma not in ('debito', 'credito') then
    new.taxa_percentual := null;
    new.valor_liquido := null;
    new.data_recebimento := null;
    return new;
  end if;

  select * into v_config from public.config_taxas where id;

  -- Trocou débito<->crédito mantendo a taxa antiga: ela era da outra
  -- forma, então volta para o padrão configurado da forma nova.
  if tg_op = 'UPDATE' and old.forma::text in ('debito', 'credito')
     and old.forma::text <> v_forma
     and new.taxa_percentual is not distinct from old.taxa_percentual then
    new.taxa_percentual := null;
  end if;
  if new.taxa_percentual is null then
    new.taxa_percentual := case v_forma
      when 'debito' then v_config.taxa_debito
      else v_config.taxa_credito end;
  end if;

  new.valor_liquido := case
    when new.taxa_percentual is null then null
    else round(new.valor * (1 - new.taxa_percentual / 100), 2) end;

  v_dias := case v_forma
    when 'debito' then coalesce(v_config.dias_recebimento_debito, 1)
    else coalesce(v_config.dias_recebimento_credito, 30)
         + (greatest(coalesce(new.parcelas, 1), 1) - 1) * 30 end;

  -- Recalcula a data quando ela não veio, ou quando data/forma/parcelas
  -- mudaram. Editar só a data_recebimento é ajuste manual e é mantido.
  if new.data_recebimento is null
     or (tg_op = 'UPDATE'
         and (new.data is distinct from old.data
              or new.forma is distinct from old.forma
              or new.parcelas is distinct from old.parcelas)) then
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

-- ===== Tabelas financeiras novas (administrador; funcionário não entra) =====

create table if not exists public.contas_receber (
  id uuid primary key default gen_random_uuid(),
  cliente text not null check (char_length(btrim(cliente)) between 1 and 120),
  descricao text not null default '' check (char_length(descricao) <= 300),
  valor numeric(12,2) not null check (valor > 0),
  vencimento date not null,
  recebido_em date,
  forma text check (forma is null or forma in ('debito', 'credito', 'pix', 'dinheiro')),
  criado_por uuid,
  criado_em timestamptz not null default now(),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);
comment on table public.contas_receber is
  'Contas a receber (fiado e afins). Só administrador lê/escreve; funcionário não acessa.';
create index if not exists contas_receber_vencimento_idx
  on public.contas_receber (vencimento) where recebido_em is null;

create table if not exists public.contas_fixas_recorrentes (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 120),
  fornecedor text not null default '' check (char_length(fornecedor) <= 120),
  categoria text not null default '' check (char_length(categoria) <= 80),
  valor numeric(12,2) not null check (valor > 0),
  dia_vencimento integer not null check (dia_vencimento between 1 and 28),
  ativa boolean not null default true,
  criado_por uuid,
  criado_em timestamptz not null default now(),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);
comment on table public.contas_fixas_recorrentes is
  'Contas fixas mensais (aluguel, luz, DAS...). gerar_boletos_recorrentes cria os boletos futuros sem duplicar. Só administrador.';

-- Origem do boleto gerado: recorrente + mês de referência (1º dia).
-- A chave única é por recorrente+mês, então gerar de novo não duplica
-- nem se o dia de vencimento da recorrente mudar depois.
alter table public.boletos
  add column if not exists recorrente_id uuid
    references public.contas_fixas_recorrentes(id) on delete set null,
  add column if not exists recorrente_mes date;
create unique index if not exists boletos_recorrente_mes_uidx
  on public.boletos (recorrente_id, recorrente_mes)
  where recorrente_id is not null;

create table if not exists public.fechamentos_conferencia (
  data date primary key,
  esperado jsonb not null default '{}'::jsonb
    check (jsonb_typeof(esperado) = 'object'),
  contado jsonb not null default '{}'::jsonb
    check (jsonb_typeof(contado) = 'object'),
  diferenca numeric(12,2) not null default 0,
  justificativa text not null default '' check (char_length(justificativa) <= 500),
  fechado_por uuid,
  fechado_em timestamptz not null default now()
);
comment on table public.fechamentos_conferencia is
  'Conferência do fechamento: esperado x contado por forma ({"dinheiro":0,"pix":0,"debito":0,"credito":0}, sem chave de total). Diferenca é recalculada no banco. Só administrador.';

create table if not exists public.saldos_contas (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 60),
  saldo numeric(12,2) not null default 0,
  criado_por uuid,
  criado_em timestamptz not null default now(),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);
comment on table public.saldos_contas is
  'Saldo real fora da gaveta (ex.: Banco), atualizado manualmente pelo administrador. Saldo real = gaveta (caixa físico) + estas contas + a cair.';
create unique index if not exists saldos_contas_nome_uidx
  on public.saldos_contas (lower(btrim(nome)));

create table if not exists public.backup_registros (
  id uuid primary key default gen_random_uuid(),
  criado_em timestamptz not null default now(),
  criado_por uuid,
  tamanho_bytes bigint not null check (tamanho_bytes >= 0)
);
comment on table public.backup_registros is
  'Registro de cada exportar_backup() (quando, quem, tamanho). O conteúdo vai para fora do banco; aqui fica só o rastro.';

-- RLS das tabelas novas: administrador geral (admin_caixa) em tudo.
-- backup_registros é mais fechado: só administrador máximo lê, e a
-- escrita é só pela função exportar_backup() (security definer).
do $$
declare t text;
begin
  foreach t in array array[
    'contas_receber', 'contas_fixas_recorrentes',
    'fechamentos_conferencia', 'saldos_contas'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format(
      'grant select, insert, update, delete on public.%I to anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists "Admin vê %s" on public.%I', t, t);
    execute format(
      'create policy "Admin vê %s" on public.%I for select to anon, authenticated '
      'using ((select public.admin_caixa()))', t, t);
    execute format('drop policy if exists "Admin cria %s" on public.%I', t, t);
    execute format(
      'create policy "Admin cria %s" on public.%I for insert to anon, authenticated '
      'with check ((select public.admin_caixa()))', t, t);
    execute format('drop policy if exists "Admin altera %s" on public.%I', t, t);
    execute format(
      'create policy "Admin altera %s" on public.%I for update to anon, authenticated '
      'using ((select public.admin_caixa())) with check ((select public.admin_caixa()))', t, t);
    execute format('drop policy if exists "Admin exclui %s" on public.%I', t, t);
    execute format(
      'create policy "Admin exclui %s" on public.%I for delete to anon, authenticated '
      'using ((select public.admin_caixa()))', t, t);
  end loop;
end;
$$;

alter table public.backup_registros enable row level security;
revoke all on public.backup_registros from public, anon, authenticated;
grant select on public.backup_registros to authenticated;
grant all on public.backup_registros to service_role;
drop policy if exists "Admin máximo vê registros de backup" on public.backup_registros;
create policy "Admin máximo vê registros de backup" on public.backup_registros
  for select to authenticated using (public.eh_admin_maximo());

-- ===== Carimbos e regras das tabelas novas =====

create or replace function public.financeiro_carimbo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ator uuid := public.ator_caixa_id();
  v_esperado numeric;
  v_contado numeric;
begin
  if tg_table_name = 'config_taxas' then
    new.atualizado_por := v_ator;
    new.atualizado_em := now();
    return new;
  end if;

  if tg_table_name = 'fechamentos_conferencia' then
    -- Diferenca é conta do banco, não opinião da tela: soma das formas.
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

do $$
declare t text;
begin
  foreach t in array array[
    'config_taxas', 'contas_receber', 'contas_fixas_recorrentes',
    'fechamentos_conferencia', 'saldos_contas'
  ] loop
    execute format('drop trigger if exists financeiro_carimbo on public.%I', t);
    execute format(
      'create trigger financeiro_carimbo before insert or update on public.%I '
      'for each row execute function public.financeiro_carimbo_trigger()', t);
  end loop;
end;
$$;

-- Auditoria das tabelas novas (mesma trilha do resto da loja).
create or replace function public.financeiro_auditoria_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_novo jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_velho jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_rotulo text := coalesce(
    v_novo ->> 'nome', v_novo ->> 'cliente', v_novo ->> 'data',
    v_velho ->> 'nome', v_velho ->> 'cliente', v_velho ->> 'data', '');
  v_acao text := tg_table_name || '_' ||
    case tg_op when 'INSERT' then 'criado'
               when 'UPDATE' then 'alterado' else 'excluido' end;
begin
  perform public.auditoria_registrar(
    v_acao, tg_table_name,
    coalesce(v_novo ->> 'id', v_novo ->> 'data', v_velho ->> 'id', v_velho ->> 'data'),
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

do $$
declare t text;
begin
  foreach t in array array[
    'config_taxas', 'contas_receber', 'contas_fixas_recorrentes',
    'fechamentos_conferencia', 'saldos_contas'
  ] loop
    execute format('drop trigger if exists financeiro_auditoria on public.%I', t);
    execute format(
      'create trigger financeiro_auditoria after insert or update or delete '
      'on public.%I for each row execute function public.financeiro_auditoria_trigger()', t);
  end loop;
end;
$$;

-- ===== Contas fixas: gerar boletos futuros sem duplicar =====

create or replace function public.gerar_boletos_recorrentes(p_meses integer default 3)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_meses integer := least(greatest(coalesce(p_meses, 3), 1), 24);
  v_mes_base date := date_trunc('month', public.hoje_loja())::date;
  v_recorrente public.contas_fixas_recorrentes%rowtype;
  v_mes date;
  v_criados integer := 0;
  v_linhas integer;
begin
  if not public.admin_caixa() then
    raise exception 'Apenas o administrador pode gerar boletos das contas fixas.';
  end if;
  perform pg_advisory_xact_lock(884700);

  -- Do mês atual em diante (o boleto do mês existe mesmo se o dia já
  -- passou; se já foi pago por fora, o administrador exclui/marca pago).
  -- Boleto gerado continua visível só na Área do Administrador, como
  -- todo boleto. Rodar de novo não duplica: chave recorrente+mês.
  for v_recorrente in
    select * from public.contas_fixas_recorrentes where ativa order by nome
  loop
    for i in 0 .. v_meses - 1 loop
      v_mes := (v_mes_base + make_interval(months => i))::date;
      insert into public.boletos
        (nome, material, fornecedor, categoria, valor, vencimento,
         observacao, recorrente_id, recorrente_mes)
      select v_recorrente.nome, v_recorrente.nome, v_recorrente.fornecedor,
             v_recorrente.categoria, v_recorrente.valor,
             v_mes + (v_recorrente.dia_vencimento - 1),
             'Gerado automaticamente da conta fixa recorrente.',
             v_recorrente.id, v_mes
      where not exists (
        select 1 from public.boletos b
        where b.recorrente_id = v_recorrente.id and b.recorrente_mes = v_mes
      );
      get diagnostics v_linhas = row_count;
      v_criados := v_criados + v_linhas;
    end loop;
  end loop;
  return v_criados;
end;
$$;
revoke execute on function public.gerar_boletos_recorrentes(integer) from public;
grant execute on function public.gerar_boletos_recorrentes(integer)
  to anon, authenticated, service_role;

-- ===== Categorias fixas simples (plano de contas enxuto) =====

-- Seed sem apagar nem renomear o que já existe; ordem depois das atuais.
insert into public.categorias (nome, ativa, ordem)
select v.nome, true,
       coalesce((select max(ordem) from public.categorias), 0) + v.rn * 10
from (values
  ('Vendas', 1), ('Fornecedores', 2), ('Despesas fixas', 3),
  ('Impostos', 4), ('Pró-labore', 5), ('Taxas', 6), ('Outros', 7)
) as v(nome, rn)
where not exists (
  select 1 from public.categorias c
  where lower(btrim(c.nome)) = lower(v.nome)
);

-- Duplicata por nome normalizado ("Cimento" x " cimento ") é barrada
-- no banco, mesmo que já existam duplicatas antigas para fundir à mão.
create or replace function public.categorias_sem_duplicata_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from public.categorias c
    where c.id <> new.id and lower(btrim(c.nome)) = lower(btrim(new.nome))
  ) then
    raise exception 'Já existe uma categoria com o nome "%".', btrim(new.nome);
  end if;
  return new;
end;
$$;
revoke execute on function public.categorias_sem_duplicata_trigger()
  from public, anon, authenticated;
grant execute on function public.categorias_sem_duplicata_trigger() to service_role;

drop trigger if exists categorias_sem_duplicata_trigger on public.categorias;
create trigger categorias_sem_duplicata_trigger
before insert or update of nome on public.categorias
for each row execute function public.categorias_sem_duplicata_trigger();

-- Índice único quando os dados atuais permitem; se já houver duplicata
-- antiga, a migration não quebra: fica o trigger e o aviso no log.
do $$
begin
  execute 'create unique index if not exists categorias_nome_normalizado_uidx '
       || 'on public.categorias (lower(btrim(nome)))';
exception when unique_violation then
  raise notice 'Categorias com nome duplicado já existem: índice único não criado; fundir à mão e reaplicar.';
end;
$$;

-- ===== Backup exportável (só administrador máximo) =====

create or replace function public.exportar_backup()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_backup jsonb;
begin
  if not public.eh_admin_maximo() then
    raise exception 'Apenas o administrador máximo pode exportar o backup.';
  end if;

  -- Todas as tabelas principais. Fora do JSON, de propósito:
  -- secret_hash/códigos dos aparelhos (segredo não vai para backup) e
  -- os arquivos de comprovante do Storage (só os metadados vão).
  v_backup := jsonb_build_object(
    'versao', 1,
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

-- ===== Item 1: funcionário enxuto no banco =====
-- Substitui TODAS as policies das tabelas abaixo (inclusive as da base
-- antiga, cujos nomes não estão neste repositório) pela matriz nova.
-- Sem isso, uma policy permissiva antiga somaria com a nova e o
-- funcionário continuaria vendo tudo pela API.

do $$
declare p record;
begin
  for p in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in (
        'lancamentos', 'categorias', 'metas', 'fechamentos',
        'vendas_anteriores', 'comprovantes_lancamentos',
        'lancamentos_dinheiro'
      )
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end;
$$;

-- Grants: quem decide é a policy; escrita direta só onde a tela usa.
-- vendas_anteriores/comprovantes/detalhe em dinheiro: escrita só por RPC.
grant select, insert, update, delete on public.lancamentos to anon, authenticated;
grant select, insert, update, delete on public.categorias to anon, authenticated;
grant select, insert, update, delete on public.metas to anon, authenticated;
grant select, insert, update, delete on public.fechamentos to anon, authenticated;
revoke insert, update, delete on public.vendas_anteriores from anon, authenticated;
grant select on public.vendas_anteriores to anon, authenticated;
revoke insert, update, delete on public.comprovantes_lancamentos from anon, authenticated;
grant select on public.comprovantes_lancamentos to anon, authenticated;
revoke insert, update, delete on public.lancamentos_dinheiro from anon, authenticated;
grant select on public.lancamentos_dinheiro to anon, authenticated;

-- Lançamentos: admin tudo; funcionário (no turno) vê a semana atual da
-- loja, lança em seu nome nela e corrige/exclui só os próprios dela.
-- As travas de dia fechado/semana do trigger lancamentos_regras seguem.
create policy "Admin vê lançamentos; funcionário a semana atual" on public.lancamentos
  for select to anon, authenticated
  using ((select public.admin_caixa())
      or ((select public.membro_caixa())
          and data between public.semana_loja_inicio() and public.hoje_loja()));
create policy "Admin lança; funcionário em seu nome na semana" on public.lancamentos
  for insert to anon, authenticated
  with check ((select public.admin_caixa())
      or ((select public.membro_caixa())
          and criado_por = (select public.ator_caixa_id())
          and data between public.semana_loja_inicio() and public.hoje_loja()));
create policy "Admin altera lançamentos; funcionário os próprios da semana" on public.lancamentos
  for update to anon, authenticated
  using ((select public.admin_caixa())
      or ((select public.membro_caixa())
          and criado_por = (select public.ator_caixa_id())
          and data between public.semana_loja_inicio() and public.hoje_loja()))
  with check ((select public.admin_caixa())
      or ((select public.membro_caixa())
          and criado_por = (select public.ator_caixa_id())
          and data between public.semana_loja_inicio() and public.hoje_loja()));
create policy "Admin exclui lançamentos; funcionário os próprios da semana" on public.lancamentos
  for delete to anon, authenticated
  using ((select public.admin_caixa())
      or ((select public.membro_caixa())
          and criado_por = (select public.ator_caixa_id())
          and data between public.semana_loja_inicio() and public.hoje_loja()));

-- Categorias: membro lê (precisa para lançar); só admin escreve.
create policy "Membro vê categorias" on public.categorias
  for select to anon, authenticated using ((select public.membro_caixa()));
create policy "Admin cria categorias" on public.categorias
  for insert to anon, authenticated with check ((select public.admin_caixa()));
create policy "Admin altera categorias" on public.categorias
  for update to anon, authenticated
  using ((select public.admin_caixa())) with check ((select public.admin_caixa()));
create policy "Admin exclui categorias" on public.categorias
  for delete to anon, authenticated using ((select public.admin_caixa()));

-- Metas e valores anteriores: só administrador (funcionário nem lê;
-- a tela dele recebe lista vazia, sem erro).
create policy "Admin vê metas" on public.metas
  for select to anon, authenticated using ((select public.admin_caixa()));
create policy "Admin cria metas" on public.metas
  for insert to anon, authenticated with check ((select public.admin_caixa()));
create policy "Admin altera metas" on public.metas
  for update to anon, authenticated
  using ((select public.admin_caixa())) with check ((select public.admin_caixa()));
create policy "Admin exclui metas" on public.metas
  for delete to anon, authenticated using ((select public.admin_caixa()));

create policy "Admin vê valores anteriores" on public.vendas_anteriores
  for select to anon, authenticated using ((select public.admin_caixa()));

-- Fechamentos: admin fecha/reabre; funcionário só enxerga os da semana
-- atual (para entender o dia travado), sem fechar nem reabrir.
create policy "Admin vê fechamentos; funcionário os da semana" on public.fechamentos
  for select to anon, authenticated
  using ((select public.admin_caixa())
      or ((select public.membro_caixa())
          and data between public.semana_loja_inicio() and public.hoje_loja()));
create policy "Admin fecha o dia" on public.fechamentos
  for insert to anon, authenticated with check ((select public.admin_caixa()));
create policy "Admin altera fechamento" on public.fechamentos
  for update to anon, authenticated
  using ((select public.admin_caixa())) with check ((select public.admin_caixa()));
create policy "Admin reabre o dia" on public.fechamentos
  for delete to anon, authenticated using ((select public.admin_caixa()));

-- Comprovante e detalhe em dinheiro: admin tudo; funcionário só o dos
-- próprios lançamentos (escrita continua só pelas RPCs existentes).
create policy "Admin vê comprovantes; funcionário os próprios" on public.comprovantes_lancamentos
  for select to anon, authenticated
  using ((select public.admin_caixa())
      or ((select public.membro_caixa())
          and exists (select 1 from public.lancamentos l
                      where l.id = lancamento_id
                        and l.criado_por = (select public.ator_caixa_id()))));
create policy "Admin vê detalhe em dinheiro; funcionário o próprio" on public.lancamentos_dinheiro
  for select to anon, authenticated
  using ((select public.admin_caixa())
      or ((select public.membro_caixa())
          and exists (select 1 from public.lancamentos l
                      where l.id = lancamento_id
                        and l.criado_por = (select public.ator_caixa_id()))));

-- Arquivo do comprovante no Storage segue a mesma regra (a policy de
-- storage.objects já chama pode_ver_comprovante; muda só a função).
create or replace function public.pode_ver_comprovante(p_caminho text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    public.admin_caixa()
    or (public.membro_caixa()
        and exists (
          select 1
          from public.comprovantes_lancamentos c
          join public.lancamentos l on l.id = c.lancamento_id
          where c.caminho = p_caminho and l.tipo = 'saida'
            and l.criado_por = public.ator_caixa_id()
        )),
    false)
$$;

-- Limpeza de objeto sem vínculo: admin, ou o dono do lançamento do
-- caminho (o prefixo é o id do lançamento). Antes qualquer membro
-- podia apagar objeto sem vínculo de qualquer um.
create or replace function public.pode_excluir_objeto_comprovante(p_caminho text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (public.admin_caixa() or public.membro_caixa())
    and p_caminho ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|heic|heif|pdf)$'
    and not exists (
      select 1 from public.comprovantes_lancamentos c where c.caminho = p_caminho
    )
    and (public.admin_caixa()
         or exists (
           select 1 from public.lancamentos l
           where l.id = split_part(p_caminho, '/', 1)::uuid
             and l.criado_por = public.ator_caixa_id()
         )),
    false)
$$;

-- Saldo da gaveta: só administrador. Funcionário continua lançando em
-- dinheiro com detalhamento (salvar_lancamento_dinheiro não muda), mas
-- não vê o total da gaveta nem os movimentos (estes já eram só admin).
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
  if not public.admin_caixa() then
    raise exception 'Apenas o administrador pode ver o saldo do caixa físico.';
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

-- Resumo (totais): funcionário só enxerga a semana atual. O período
-- pedido é cortado para sábado..hoje em vez de dar erro, para a tela
-- dele não quebrar; período totalmente fora devolve vazio.
create or replace function public.resumo_lancamentos(
  p_inicio date, p_fim date, p_grupo text default 'total',
  p_texto text default null, p_tipo text default null, p_forma text default null,
  p_categoria uuid default null, p_autor uuid default null
)
returns table (periodo text, tipo text, forma text, total numeric, qtd bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  v_inicio date := p_inicio;
  v_fim date := p_fim;
begin
  if not public.membro_caixa() then
    raise exception 'Acesso não liberado.';
  end if;
  if p_inicio is null or p_fim is null or p_inicio > p_fim or p_fim - p_inicio > 3662 then
    raise exception 'Período inválido.';
  end if;
  if coalesce(p_grupo, 'total') not in ('total', 'dia', 'mes') then
    raise exception 'Agrupamento inválido.';
  end if;
  if not public.admin_caixa() then
    v_inicio := greatest(p_inicio, public.semana_loja_inicio());
    v_fim := least(p_fim, public.hoje_loja());
    if v_inicio > v_fim then return; end if;
  end if;
  return query
    select
      case when p_grupo = 'dia' then l.data::text
           when p_grupo = 'mes' then date_trunc('month', l.data)::date::text
           else v_inicio::text end,
      l.tipo::text, l.forma::text, sum(l.valor), count(*)::bigint
    from public.lancamentos l
    where l.data between v_inicio and v_fim
      and (p_tipo is null or l.tipo::text = p_tipo)
      and (p_forma is null or l.forma::text = p_forma)
      and (p_categoria is null or l.categoria_id = p_categoria)
      and (p_autor is null or l.criado_por = p_autor)
      and (nullif(btrim(coalesce(p_texto, '')), '') is null
        or l.descricao ilike '%' || replace(replace(replace(left(btrim(p_texto), 200), '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\')
    group by 1, l.tipo, l.forma
    order by 1, l.tipo, l.forma;
end;
$$;
revoke execute on function public.resumo_lancamentos(date, date, text, text, text, text, uuid, uuid) from public;
grant execute on function public.resumo_lancamentos(date, date, text, text, text, text, uuid, uuid)
  to anon, authenticated, service_role;

-- Realtime das tabelas novas (RLS continua valendo na entrega).
do $$
declare t text;
begin
  foreach t in array array[
    'config_taxas', 'contas_receber', 'contas_fixas_recorrentes',
    'fechamentos_conferencia', 'saldos_contas'
  ] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables
                       where pubname = 'supabase_realtime'
                         and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;
