-- Project M / Ion Eletric — Pacotes A + B (parte gratuita), 2026-12-21.
--
-- A2: origem DAV não forjável por cliente comum (current_user dentro de
--     função security definer é o dono da função; a trava antiga não
--     distinguia cliente de operação administrativa).
-- A3: validações de cartão no servidor (bandeira cadastrada, desconto,
--     taxa, líquido e data de recebimento derivados/coerentes).
-- A4: idempotência (client_id único) em boletos, contas a receber,
--     contas fixas e saldos, com RPCs transacionais de criação.
-- A5: controle otimista de edição (coluna versao; RPCs e updates da tela
--     conferem a versão esperada e recusam sobrescrever edição alheia).
-- B1: rate limit da solicitação de aparelho por origem (hash do IP vindo
--     do cabeçalho que o PostgREST expõe; IP nunca gravado em claro),
--     teto global menor e pendente expirando em 48h.
--
-- Compatibilidade: o frontend anterior continua funcionando após esta
-- migration (client_id/versao têm default/preenchimento no servidor e as
-- validações só recusam valores incoerentes). Aplicar em transação única,
-- somente após backup verificável. Não apaga nem reescreve dados: as
-- colunas novas nascem com default e nenhum total/papel/horário muda.
begin;

-- =====================================================================
-- Operação administrativa de banco (pareamento DAV, importações)
-- =====================================================================
-- Verdadeiro somente fora do cliente comum:
--  * chamada com JWT service_role (chave de servidor, nunca no navegador);
--  * sessão SQL direta do operador (SQL editor/ponte: session_user é
--    postgres/supabase_admin e não há claims de cliente).
-- PostgREST sempre injeta request.jwt.claims (anon/authenticated), então
-- cliente comum — logado, funcionário, aparelho aprovado ou deslogado —
-- nunca satisfaz a segunda condição. session_user não muda com
-- security definer nem com SET ROLE; current_user mudaria, por isso a
-- trava antiga (current_user) era forjável na prática.
create or replace function public.operacao_administrativa_banco()
returns boolean language plpgsql stable set search_path = public as $$
declare
  v_claims text := nullif(current_setting('request.jwt.claims', true), '');
  v_role text;
begin
  if v_claims is not null then
    begin
      v_role := (v_claims::jsonb) ->> 'role';
    exception when others then
      v_role := null;
    end;
    return coalesce(v_role = 'service_role', false);
  end if;
  return session_user in ('postgres', 'supabase_admin');
end;
$$;
revoke execute on function public.operacao_administrativa_banco()
  from public, anon, authenticated;
grant execute on function public.operacao_administrativa_banco()
  to service_role;

-- =====================================================================
-- A2 — Horário da venda: cliente não forja DAV nem "registro" antigo
-- =====================================================================
create or replace function public.lancamentos_horario_venda_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_hoje date := (now() at time zone 'America/Bahia')::date;
  v_admin_banco boolean := public.operacao_administrativa_banco();
begin
  if tg_op = 'INSERT' then
    if not v_admin_banco then
      -- Cliente comum: o servidor carimba. Entrada de hoje nasce
      -- "registro/agora"; qualquer outro caso nasce sem horário. Nada
      -- do que o cliente enviar nestes campos é aproveitado.
      if new.tipo::text = 'entrada' and new.data = v_hoje then
        new.horario_venda := now();
        new.horario_venda_origem := 'registro';
        new.horario_venda_confianca := 'alta';
        new.horario_venda_referencia := 'lancamento-no-ato';
      else
        new.horario_venda := null;
        new.horario_venda_origem := null;
        new.horario_venda_confianca := null;
        new.horario_venda_referencia := null;
      end if;
      return new;
    end if;
    -- Operação administrativa (pareamento DAV/importação): preserva o
    -- horário informado, com coerência mínima.
    if new.tipo::text <> 'entrada' then
      new.horario_venda := null;
      new.horario_venda_origem := null;
      new.horario_venda_confianca := null;
      new.horario_venda_referencia := null;
    elsif new.horario_venda is null and new.data = v_hoje then
      new.horario_venda := now();
      new.horario_venda_origem := 'registro';
      new.horario_venda_confianca := 'alta';
      new.horario_venda_referencia := 'lancamento-no-ato';
    end if;
  else
    -- UPDATE comum não altera o pareamento. Se data, tipo ou valor
    -- mudar, o par deixa de ser confiável e o horário é limpo.
    if not v_admin_banco then
      if new.data is distinct from old.data
         or new.tipo is distinct from old.tipo
         or new.valor is distinct from old.valor then
        new.horario_venda := null;
        new.horario_venda_origem := null;
        new.horario_venda_confianca := null;
        new.horario_venda_referencia := null;
      else
        new.horario_venda := old.horario_venda;
        new.horario_venda_origem := old.horario_venda_origem;
        new.horario_venda_confianca := old.horario_venda_confianca;
        new.horario_venda_referencia := old.horario_venda_referencia;
      end if;
    end if;
    if new.tipo::text <> 'entrada' then
      new.horario_venda := null;
      new.horario_venda_origem := null;
      new.horario_venda_confianca := null;
      new.horario_venda_referencia := null;
    end if;
  end if;

  if new.horario_venda is not null then
    if new.horario_venda > now() + interval '5 minutes' then
      raise exception 'Horário da venda no futuro não é aceito.';
    end if;
    if (new.horario_venda at time zone 'America/Bahia')::date <> new.data then
      raise exception 'Horário da venda precisa ser do mesmo dia do lançamento.';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.lancamentos_horario_venda_regras()
  from public, anon, authenticated;
grant execute on function public.lancamentos_horario_venda_regras()
  to service_role;

drop trigger if exists lancamentos_horario_venda_trigger on public.lancamentos;
create trigger lancamentos_horario_venda_trigger
before insert or update on public.lancamentos
for each row execute function public.lancamentos_horario_venda_regras();

-- =====================================================================
-- A4/A5 — client_id idempotente + versao otimista
-- =====================================================================
alter table public.lancamentos
  add column if not exists versao integer not null default 1;
alter table public.boletos
  add column if not exists client_id uuid,
  add column if not exists versao integer not null default 1;
alter table public.contas_receber
  add column if not exists client_id uuid,
  add column if not exists versao integer not null default 1;
alter table public.contas_fixas_recorrentes
  add column if not exists client_id uuid,
  add column if not exists versao integer not null default 1;
alter table public.saldos_contas
  add column if not exists client_id uuid,
  add column if not exists versao integer not null default 1;

-- Linhas antigas ganham client_id próprio (sem tocar em nenhum outro
-- campo); a unicidade passa a valer para toda a tabela.
update public.boletos set client_id = gen_random_uuid() where client_id is null;
update public.contas_receber set client_id = gen_random_uuid() where client_id is null;
update public.contas_fixas_recorrentes set client_id = gen_random_uuid() where client_id is null;
update public.saldos_contas set client_id = gen_random_uuid() where client_id is null;

alter table public.boletos alter column client_id set default gen_random_uuid();
alter table public.contas_receber alter column client_id set default gen_random_uuid();
alter table public.contas_fixas_recorrentes alter column client_id set default gen_random_uuid();
alter table public.saldos_contas alter column client_id set default gen_random_uuid();
alter table public.boletos alter column client_id set not null;
alter table public.contas_receber alter column client_id set not null;
alter table public.contas_fixas_recorrentes alter column client_id set not null;
alter table public.saldos_contas alter column client_id set not null;

create unique index if not exists boletos_client_id_uidx
  on public.boletos (client_id);
create unique index if not exists contas_receber_client_id_uidx
  on public.contas_receber (client_id);
create unique index if not exists contas_fixas_client_id_uidx
  on public.contas_fixas_recorrentes (client_id);
create unique index if not exists saldos_contas_client_id_uidx
  on public.saldos_contas (client_id);

do $$
declare t text;
begin
  foreach t in array array[
    'lancamentos', 'boletos', 'contas_receber',
    'contas_fixas_recorrentes', 'saldos_contas'
  ] loop
    if not exists (
      select 1 from pg_constraint
      where conname = t || '_versao_valida'
        and conrelid = ('public.' || t)::regclass
    ) then
      execute format(
        'alter table public.%I add constraint %I check (versao >= 1)',
        t, t || '_versao_valida');
    end if;
  end loop;
end;
$$;

comment on column public.lancamentos.versao is
  'Versão otimista de edição: sobe a cada UPDATE; a tela/RPC confere a versão esperada para não sobrescrever edição simultânea.';
comment on column public.boletos.client_id is
  'Chave idempotente gerada pela tela: repetir o cadastro (timeout/clique) devolve o boleto original em vez de duplicar.';
comment on column public.contas_receber.client_id is
  'Chave idempotente gerada pela tela: repetir o cadastro devolve a conta original.';
comment on column public.contas_fixas_recorrentes.client_id is
  'Chave idempotente gerada pela tela: repetir o cadastro devolve a conta fixa original.';
comment on column public.saldos_contas.client_id is
  'Chave idempotente gerada pela tela: repetir o cadastro devolve a conta original.';

-- versao é do servidor: nasce 1 e sobe 1 a cada UPDATE, qualquer que
-- seja o valor enviado. client_id nunca muda depois de criado.
create or replace function public.versao_otimista_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.versao := 1;
    if tg_table_name <> 'lancamentos' and new.client_id is null then
      new.client_id := gen_random_uuid();
    end if;
  else
    new.versao := old.versao + 1;
    if tg_table_name <> 'lancamentos' then
      new.client_id := old.client_id;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.versao_otimista_trigger()
  from public, anon, authenticated;
grant execute on function public.versao_otimista_trigger() to service_role;

do $$
declare t text;
begin
  foreach t in array array[
    'lancamentos', 'boletos', 'contas_receber',
    'contas_fixas_recorrentes', 'saldos_contas'
  ] loop
    execute format('drop trigger if exists versao_otimista on public.%I', t);
    execute format(
      'create trigger versao_otimista before insert or update on public.%I '
      'for each row execute function public.versao_otimista_trigger()', t);
  end loop;
end;
$$;

-- Mensagem única de conflito (a tela mostra como está).
create or replace function public.erro_conflito_edicao()
returns void language plpgsql immutable set search_path = public as $$
begin
  raise exception 'Conflito de edição: este registro foi alterado em outro aparelho. Atualize a tela, confira os valores atuais e tente de novo.';
end;
$$;
revoke execute on function public.erro_conflito_edicao()
  from public, anon, authenticated;
grant execute on function public.erro_conflito_edicao() to service_role;

-- =====================================================================
-- A3 — Cartão: validações e derivações no servidor
-- =====================================================================
-- Mesma semântica da migration 202612171545, com as travas que faltavam:
--  * parcelas só no crédito, 1..24 (débito/pix/dinheiro: null);
--  * bandeira precisa existir em config_taxas_bandeiras (slug livre
--    inventado via API é recusado; bandeira criada pela loja continua
--    valendo, porque ela existe na tabela);
--  * desconto manual entre 0 e o valor (acima do valor recusa, em vez
--    de travar silenciosamente no valor da venda);
--  * taxa percentual avulsa via API não manda: sem desconto manual, a
--    taxa é a configurada (bandeira/geral). O caminho antigo "manual
--    só em %" continua valendo quando taxa_manual=true e a taxa muda
--    no mesmo update (ajuste consciente), sempre entre 0 e 100;
--  * valor_liquido é sempre derivado (bruto - desconto ou
--    bruto*(1-taxa/100)); líquido enviado pelo cliente é ignorado;
--  * data_recebimento é derivada da regra (dias da bandeira/geral +
--    parcelas). Ajuste manual continua possível só para administrador
--    e dentro de uma janela sã (data da venda .. venda+400 dias);
--    funcionário/aparelho não move a data via API.
create or replace function public.lancamentos_financeiro_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_forma text := new.forma::text;
  v_config public.config_taxas%rowtype;
  v_bandeira public.config_taxas_bandeiras%rowtype;
  v_parcelas integer;
  v_taxa_config numeric;
  v_dias integer;
  v_data_regra date;
  v_admin boolean := public.admin_caixa()
                     or public.operacao_administrativa_banco();
begin
  -- Parcelas: só crédito, 1..24. Fora do crédito, null.
  if v_forma = 'credito' and new.tipo::text = 'entrada' then
    v_parcelas := coalesce(new.parcelas, 1);
    if v_parcelas < 1 or v_parcelas > 24 then
      raise exception 'Parcelas devem ser um número de 1 a 24.';
    end if;
    new.parcelas := v_parcelas;
  else
    v_parcelas := 1;
    new.parcelas := null;
  end if;

  -- Só venda no cartão tem bandeira/taxa/recebimento; o resto limpa.
  if new.tipo::text <> 'entrada' or v_forma not in ('debito', 'credito') then
    new.bandeira := null;
    new.taxa_manual := false;
    new.taxa_desconto_valor := null;
    new.taxa_percentual := null;
    new.valor_liquido := null;
    new.data_recebimento := null;
    return new;
  end if;

  if new.valor is null or new.valor <= 0 or new.valor > 99999999 then
    raise exception 'Valor da venda inválido.';
  end if;

  select * into v_config from public.config_taxas where id;
  if new.bandeira is not null then
    if new.bandeira !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
       or char_length(new.bandeira) > 40 then
      raise exception 'Bandeira inválida.';
    end if;
    select * into v_bandeira
      from public.config_taxas_bandeiras where bandeira = new.bandeira;
    if not found then
      raise exception 'Bandeira não cadastrada. Escolha uma bandeira da lista ou cadastre-a em Financeiro, Taxas por bandeira.';
    end if;
  end if;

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
  -- Desconto manual sobrevive a bandeira/parcelas; troca de forma o
  -- derruba de volta ao padrão (regra registrada em 2026-12-17).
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

  if new.taxa_desconto_valor is not null
     and (new.taxa_desconto_valor < 0 or new.taxa_desconto_valor > new.valor) then
    raise exception 'Desconto manual inválido: informe entre R$ 0 e o valor da venda.';
  end if;
  if new.taxa_percentual is not null
     and (new.taxa_percentual < 0 or new.taxa_percentual > 100) then
    raise exception 'Taxa do cartão inválida: informe entre 0%% e 100%%.';
  end if;

  if new.taxa_manual and new.taxa_desconto_valor is not null then
    -- Desconto real em R$ manda; percentual e líquido são derivados.
    new.taxa_desconto_valor := round(new.taxa_desconto_valor, 2);
    new.taxa_percentual := round(new.taxa_desconto_valor / new.valor * 100, 3);
    new.valor_liquido := round(new.valor - new.taxa_desconto_valor, 2);
  elsif new.taxa_manual and new.taxa_percentual is not null
        and (tg_op = 'INSERT'
             or new.taxa_percentual is distinct from old.taxa_percentual) then
    -- Manual só em % (caminho antigo, ajuste consciente): grava o
    -- desconto equivalente para os campos ficarem consistentes.
    new.valor_liquido := round(new.valor * (1 - new.taxa_percentual / 100), 2);
    new.taxa_desconto_valor := round(new.valor - new.valor_liquido, 2);
  else
    -- Sem manual: a taxa é a configurada. Percentual avulso enviado
    -- via API é descartado (não vira líquido inventado).
    new.taxa_manual := false;
    new.taxa_desconto_valor := null;
    new.taxa_percentual := v_taxa_config;
    new.valor_liquido := case
      when new.taxa_percentual is null then null
      else round(new.valor * (1 - new.taxa_percentual / 100), 2) end;
  end if;

  v_dias := case v_forma
    when 'debito' then coalesce(v_bandeira.dias_recebimento_debito,
                                v_config.dias_recebimento_debito, 1)
    else coalesce(v_bandeira.dias_recebimento_credito,
                  v_config.dias_recebimento_credito, 30)
         + (v_parcelas - 1) * 30 end;
  if v_dias < 0 or v_dias > 90 + 23 * 30 then
    raise exception 'Prazo de recebimento do cartão inválido.';
  end if;
  v_data_regra := new.data + v_dias;

  if tg_op = 'INSERT' then
    -- Data de recebimento nasce da regra; cliente não escolhe.
    new.data_recebimento := v_data_regra;
  elsif new.data is distinct from old.data
        or new.tipo is distinct from old.tipo
        or new.forma is distinct from old.forma
        or new.parcelas is distinct from old.parcelas
        or new.bandeira is distinct from old.bandeira then
    new.data_recebimento := v_data_regra;
  elsif new.data_recebimento is distinct from old.data_recebimento then
    -- Ajuste manual da data: só administrador, janela sã.
    if not v_admin then
      raise exception 'Só o administrador pode ajustar a data de recebimento do cartão.';
    end if;
    if new.data_recebimento is null
       or new.data_recebimento < new.data
       or new.data_recebimento > new.data + 400 then
      raise exception 'Data de recebimento inválida: precisa ficar entre a data da venda e 400 dias depois.';
    end if;
  elsif new.data_recebimento is null then
    new.data_recebimento := v_data_regra;
  end if;
  return new;
end;
$$;
revoke execute on function public.lancamentos_financeiro_regras()
  from public, anon, authenticated;
grant execute on function public.lancamentos_financeiro_regras()
  to service_role;

drop trigger if exists lancamentos_financeiro_trigger on public.lancamentos;
create trigger lancamentos_financeiro_trigger
before insert or update on public.lancamentos
for each row execute function public.lancamentos_financeiro_regras();

-- Configuração de taxas: faixas também na RPC atômica (a tabela já tem
-- CHECK; aqui a mensagem fica clara e nada grava pela metade).
create or replace function public.salvar_taxas_atomico(
  p_geral jsonb, p_bandeiras jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_linha jsonb;
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode alterar taxas.';
  end if;
  if jsonb_typeof(p_geral) is distinct from 'object'
     or jsonb_typeof(p_bandeiras) is distinct from 'array' then
    raise exception 'Configuração de taxas inválida.';
  end if;
  if jsonb_array_length(p_bandeiras) > 50 then
    raise exception 'Configuração de taxas inválida: bandeiras demais.';
  end if;
  for v_linha in select value from jsonb_array_elements(p_bandeiras) loop
    if coalesce(v_linha ->> 'bandeira', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
       or char_length(coalesce(v_linha ->> 'bandeira', '')) > 40
       or char_length(coalesce(v_linha ->> 'rotulo', '')) > 60 then
      raise exception 'Bandeira inválida na configuração de taxas.';
    end if;
  end loop;
  perform pg_advisory_xact_lock(884621);
  insert into public.config_taxas (
    id, taxa_debito, taxa_credito, dias_recebimento_debito, dias_recebimento_credito
  ) values (
    true, (p_geral->>'taxa_debito')::numeric, (p_geral->>'taxa_credito')::numeric,
    (p_geral->>'dias_recebimento_debito')::integer, (p_geral->>'dias_recebimento_credito')::integer
  ) on conflict (id) do update set
    taxa_debito = excluded.taxa_debito, taxa_credito = excluded.taxa_credito,
    dias_recebimento_debito = excluded.dias_recebimento_debito,
    dias_recebimento_credito = excluded.dias_recebimento_credito;

  insert into public.config_taxas_bandeiras (
    bandeira, rotulo, taxa_debito, taxa_credito, taxa_credito_parcelado,
    dias_recebimento_debito, dias_recebimento_credito
  )
  select bandeira, rotulo, taxa_debito, taxa_credito, taxa_credito_parcelado,
         dias_recebimento_debito, dias_recebimento_credito
    from jsonb_to_recordset(p_bandeiras) as r(
      bandeira text, rotulo text, taxa_debito numeric, taxa_credito numeric,
      taxa_credito_parcelado numeric, dias_recebimento_debito integer, dias_recebimento_credito integer
    )
  on conflict (bandeira) do update set
    rotulo = excluded.rotulo, taxa_debito = excluded.taxa_debito,
    taxa_credito = excluded.taxa_credito, taxa_credito_parcelado = excluded.taxa_credito_parcelado,
    dias_recebimento_debito = excluded.dias_recebimento_debito,
    dias_recebimento_credito = excluded.dias_recebimento_credito;
end;
$$;
revoke execute on function public.salvar_taxas_atomico(jsonb, jsonb) from public;
grant execute on function public.salvar_taxas_atomico(jsonb, jsonb)
  to anon, authenticated, service_role;

-- =====================================================================
-- A4/A5 — RPCs idempotentes e com conflito (boletos/contas/saldos)
-- =====================================================================
-- Criação: repetir com o mesmo client_id e os mesmos dados devolve o
-- id original sem duplicar; mesmo client_id com dados diferentes
-- recusa (não sobrescreve em silêncio). Edição/baixa/exclusão conferem
-- p_versao_esperada quando informada (null = caminho antigo, sem
-- trava, para compatibilidade durante a publicação).

create or replace function public.criar_boletos_idempotente(
  p_linhas jsonb
) returns setof uuid language plpgsql security definer set search_path = public as $$
declare
  v_linha jsonb;
  v_existente public.boletos%rowtype;
  v_id uuid;
begin
  if not public.eh_admin_maximo() then
    raise exception 'Apenas o administrador máximo pode cadastrar boletos.';
  end if;
  if jsonb_typeof(p_linhas) is distinct from 'array'
     or jsonb_array_length(p_linhas) < 1
     or jsonb_array_length(p_linhas) > 60 then
    raise exception 'Cadastro de boletos inválido.';
  end if;
  perform pg_advisory_xact_lock(884640);
  for v_linha in select value from jsonb_array_elements(p_linhas) loop
    if (v_linha ->> 'client_id') is null then
      raise exception 'Cadastro de boleto sem chave idempotente.';
    end if;
    select * into v_existente from public.boletos
      where client_id = (v_linha ->> 'client_id')::uuid for update;
    if found then
      if v_existente.material is distinct from btrim(coalesce(v_linha ->> 'material', v_linha ->> 'nome', ''))
         or v_existente.grupo_id is distinct from nullif(v_linha ->> 'grupo_id', '')::uuid
         or v_existente.parcela_numero is distinct from nullif(v_linha ->> 'parcela_numero', '')::integer
         or v_existente.parcela_total is distinct from nullif(v_linha ->> 'parcela_total', '')::integer
         or v_existente.fornecedor is distinct from btrim(coalesce(v_linha ->> 'fornecedor', ''))
         or v_existente.categoria is distinct from btrim(coalesce(v_linha ->> 'categoria', ''))
         or v_existente.valor is distinct from round((v_linha ->> 'valor')::numeric, 2)
         or v_existente.vencimento is distinct from (v_linha ->> 'vencimento')::date
         or v_existente.pago_em is distinct from nullif(v_linha ->> 'pago_em', '')::date
         or v_existente.observacao is distinct from btrim(coalesce(v_linha ->> 'observacao', '')) then
        raise exception 'Este boleto já foi cadastrado com dados diferentes. Confira a lista antes de cadastrar outro.';
      end if;
      return next v_existente.id;
    else
      insert into public.boletos (
        client_id, nome, material, grupo_id, parcela_numero, parcela_total,
        fornecedor, categoria, valor, vencimento, pago_em, observacao
      ) values (
        (v_linha ->> 'client_id')::uuid,
        coalesce(v_linha ->> 'nome', v_linha ->> 'material', ''),
        coalesce(v_linha ->> 'material', v_linha ->> 'nome', ''),
        nullif(v_linha ->> 'grupo_id', '')::uuid,
        nullif(v_linha ->> 'parcela_numero', '')::integer,
        nullif(v_linha ->> 'parcela_total', '')::integer,
        coalesce(v_linha ->> 'fornecedor', ''),
        coalesce(v_linha ->> 'categoria', ''),
        (v_linha ->> 'valor')::numeric,
        (v_linha ->> 'vencimento')::date,
        nullif(v_linha ->> 'pago_em', '')::date,
        coalesce(v_linha ->> 'observacao', '')
      ) returning id into v_id;
      return next v_id;
    end if;
  end loop;
  return;
end;
$$;
revoke execute on function public.criar_boletos_idempotente(jsonb) from public;
grant execute on function public.criar_boletos_idempotente(jsonb)
  to authenticated, service_role;

create or replace function public.atualizar_boleto_conflito(
  p_id uuid,
  p_versao_esperada integer,
  p_nome text,
  p_material text,
  p_grupo_id uuid,
  p_parcela_numero integer,
  p_parcela_total integer,
  p_fornecedor text,
  p_categoria text,
  p_valor numeric,
  p_vencimento date,
  p_pago_em date,
  p_observacao text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_atual public.boletos%rowtype;
begin
  if not public.eh_admin_maximo() then
    raise exception 'Apenas o administrador máximo pode alterar boletos.';
  end if;
  select * into v_atual from public.boletos where id = p_id for update;
  if not found then raise exception 'Boleto não encontrado. Atualize a lista.'; end if;
  if p_versao_esperada is not null and v_atual.versao <> p_versao_esperada then
    perform public.erro_conflito_edicao();
  end if;
  update public.boletos set
    nome = p_nome, material = p_material, grupo_id = p_grupo_id,
    parcela_numero = p_parcela_numero, parcela_total = p_parcela_total,
    fornecedor = p_fornecedor, categoria = p_categoria, valor = p_valor,
    vencimento = p_vencimento, pago_em = p_pago_em, observacao = p_observacao
  where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.atualizar_boleto_conflito(
  uuid, integer, text, text, uuid, integer, integer, text, text, numeric, date, date, text) from public;
grant execute on function public.atualizar_boleto_conflito(
  uuid, integer, text, text, uuid, integer, integer, text, text, numeric, date, date, text)
  to authenticated, service_role;

create or replace function public.definir_pagamento_boleto_conflito(
  p_id uuid,
  p_versao_esperada integer,
  p_pago_em date
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_atual public.boletos%rowtype;
begin
  if not public.eh_admin_maximo() then
    raise exception 'Apenas o administrador máximo pode alterar boletos.';
  end if;
  select * into v_atual from public.boletos where id = p_id for update;
  if not found then raise exception 'Boleto não encontrado. Atualize a lista.'; end if;
  -- Repetir a mesma baixa (timeout) é sucesso, não conflito.
  if v_atual.pago_em is not distinct from p_pago_em then
    return p_id;
  end if;
  if p_versao_esperada is not null and v_atual.versao <> p_versao_esperada then
    perform public.erro_conflito_edicao();
  end if;
  update public.boletos set pago_em = p_pago_em where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.definir_pagamento_boleto_conflito(uuid, integer, date) from public;
grant execute on function public.definir_pagamento_boleto_conflito(uuid, integer, date)
  to authenticated, service_role;

create or replace function public.excluir_boleto_conflito(
  p_id uuid,
  p_versao_esperada integer
) returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_atual public.boletos%rowtype;
begin
  if not public.eh_admin_maximo() then
    raise exception 'Apenas o administrador máximo pode excluir boletos.';
  end if;
  select * into v_atual from public.boletos where id = p_id for update;
  if not found then return false; end if;
  if p_versao_esperada is not null and v_atual.versao <> p_versao_esperada then
    perform public.erro_conflito_edicao();
  end if;
  delete from public.boletos where id = p_id;
  return true;
end;
$$;
revoke execute on function public.excluir_boleto_conflito(uuid, integer) from public;
grant execute on function public.excluir_boleto_conflito(uuid, integer)
  to authenticated, service_role;

-- Contas a receber / fixas / saldos: administrador geral (admin_caixa),
-- mesmo alcance das policies atuais do Financeiro.
create or replace function public.criar_conta_receber_idempotente(
  p_client_id uuid,
  p_cliente text,
  p_descricao text,
  p_valor numeric,
  p_vencimento date
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_existente public.contas_receber%rowtype;
  v_id uuid;
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode cadastrar contas a receber.';
  end if;
  perform pg_advisory_xact_lock(884641);
  select * into v_existente from public.contas_receber
    where client_id = p_client_id for update;
  if found then
    if v_existente.cliente is distinct from btrim(coalesce(p_cliente, ''))
       or v_existente.descricao is distinct from btrim(coalesce(p_descricao, ''))
       or v_existente.valor is distinct from round(p_valor, 2)
       or v_existente.vencimento is distinct from p_vencimento then
      raise exception 'Esta conta a receber já foi cadastrada com dados diferentes. Confira a lista antes de cadastrar outra.';
    end if;
    return v_existente.id;
  end if;
  insert into public.contas_receber (client_id, cliente, descricao, valor, vencimento)
  values (p_client_id, p_cliente, coalesce(p_descricao, ''), p_valor, p_vencimento)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.criar_conta_receber_idempotente(uuid, text, text, numeric, date) from public;
grant execute on function public.criar_conta_receber_idempotente(uuid, text, text, numeric, date)
  to anon, authenticated, service_role;

create or replace function public.criar_conta_fixa_idempotente(
  p_client_id uuid,
  p_nome text,
  p_fornecedor text,
  p_categoria text,
  p_valor numeric,
  p_dia_vencimento integer
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_existente public.contas_fixas_recorrentes%rowtype;
  v_id uuid;
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode cadastrar contas fixas.';
  end if;
  perform pg_advisory_xact_lock(884642);
  select * into v_existente from public.contas_fixas_recorrentes
    where client_id = p_client_id for update;
  if found then
    if v_existente.nome is distinct from btrim(coalesce(p_nome, ''))
       or v_existente.fornecedor is distinct from btrim(coalesce(p_fornecedor, ''))
       or v_existente.categoria is distinct from btrim(coalesce(p_categoria, ''))
       or v_existente.valor is distinct from round(p_valor, 2)
       or v_existente.dia_vencimento is distinct from p_dia_vencimento then
      raise exception 'Esta conta fixa já foi cadastrada com dados diferentes. Confira a lista antes de cadastrar outra.';
    end if;
    return v_existente.id;
  end if;
  insert into public.contas_fixas_recorrentes
    (client_id, nome, fornecedor, categoria, valor, dia_vencimento, ativa)
  values (p_client_id, p_nome, coalesce(p_fornecedor, ''),
          coalesce(p_categoria, ''), p_valor, p_dia_vencimento, true)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.criar_conta_fixa_idempotente(uuid, text, text, text, numeric, integer) from public;
grant execute on function public.criar_conta_fixa_idempotente(uuid, text, text, text, numeric, integer)
  to anon, authenticated, service_role;

create or replace function public.criar_saldo_conta_idempotente(
  p_client_id uuid,
  p_nome text,
  p_saldo numeric
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_existente public.saldos_contas%rowtype;
  v_id uuid;
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode cadastrar contas de saldo.';
  end if;
  perform pg_advisory_xact_lock(884643);
  select * into v_existente from public.saldos_contas
    where client_id = p_client_id for update;
  if found then
    if v_existente.nome is distinct from btrim(coalesce(p_nome, ''))
       or v_existente.saldo is distinct from round(p_saldo, 2) then
      raise exception 'Esta conta de saldo já foi cadastrada com dados diferentes. Confira a lista antes de cadastrar outra.';
    end if;
    return v_existente.id;
  end if;
  insert into public.saldos_contas (client_id, nome, saldo)
  values (p_client_id, p_nome, p_saldo)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.criar_saldo_conta_idempotente(uuid, text, numeric) from public;
grant execute on function public.criar_saldo_conta_idempotente(uuid, text, numeric)
  to anon, authenticated, service_role;

-- Edições do Financeiro com versão esperada. Repetir a mesma baixa/
-- estado (timeout) devolve sucesso sem nova escrita.
create or replace function public.definir_recebimento_conta_conflito(
  p_id uuid,
  p_versao_esperada integer,
  p_recebido_em date,
  p_forma text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_atual public.contas_receber%rowtype;
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode alterar contas a receber.';
  end if;
  if p_forma is not null and p_forma not in ('debito', 'credito', 'pix', 'dinheiro') then
    raise exception 'Forma de recebimento inválida.';
  end if;
  select * into v_atual from public.contas_receber where id = p_id for update;
  if not found then raise exception 'Conta a receber não encontrada. Atualize a lista.'; end if;
  if v_atual.recebido_em is not distinct from p_recebido_em
     and v_atual.forma is not distinct from p_forma then
    return p_id;
  end if;
  if p_versao_esperada is not null and v_atual.versao <> p_versao_esperada then
    perform public.erro_conflito_edicao();
  end if;
  update public.contas_receber
  set recebido_em = p_recebido_em, forma = p_forma where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.definir_recebimento_conta_conflito(uuid, integer, date, text) from public;
grant execute on function public.definir_recebimento_conta_conflito(uuid, integer, date, text)
  to anon, authenticated, service_role;

create or replace function public.alternar_conta_fixa_conflito(
  p_id uuid,
  p_versao_esperada integer,
  p_ativa boolean
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_atual public.contas_fixas_recorrentes%rowtype;
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode alterar contas fixas.';
  end if;
  select * into v_atual from public.contas_fixas_recorrentes where id = p_id for update;
  if not found then raise exception 'Conta fixa não encontrada. Atualize a lista.'; end if;
  if v_atual.ativa is not distinct from p_ativa then
    return p_id;
  end if;
  if p_versao_esperada is not null and v_atual.versao <> p_versao_esperada then
    perform public.erro_conflito_edicao();
  end if;
  update public.contas_fixas_recorrentes set ativa = p_ativa where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.alternar_conta_fixa_conflito(uuid, integer, boolean) from public;
grant execute on function public.alternar_conta_fixa_conflito(uuid, integer, boolean)
  to anon, authenticated, service_role;

create or replace function public.atualizar_saldo_conta_conflito(
  p_id uuid,
  p_versao_esperada integer,
  p_nome text,
  p_saldo numeric
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_atual public.saldos_contas%rowtype;
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode alterar contas de saldo.';
  end if;
  select * into v_atual from public.saldos_contas where id = p_id for update;
  if not found then raise exception 'Conta de saldo não encontrada. Atualize a lista.'; end if;
  if v_atual.nome is not distinct from btrim(coalesce(p_nome, ''))
     and v_atual.saldo is not distinct from round(p_saldo, 2) then
    return p_id;
  end if;
  if p_versao_esperada is not null and v_atual.versao <> p_versao_esperada then
    perform public.erro_conflito_edicao();
  end if;
  update public.saldos_contas set nome = p_nome, saldo = p_saldo where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.atualizar_saldo_conta_conflito(uuid, integer, text, numeric) from public;
grant execute on function public.atualizar_saldo_conta_conflito(uuid, integer, text, numeric)
  to anon, authenticated, service_role;

-- Exclusões do Financeiro com versão esperada (já excluído = sucesso
-- idempotente, para repetir após timeout não virar erro).
create or replace function public.excluir_registro_financeiro_conflito(
  p_tabela text,
  p_id uuid,
  p_versao_esperada integer
) returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_versao integer;
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode excluir registros do Financeiro.';
  end if;
  if p_tabela not in ('contas_receber', 'contas_fixas_recorrentes', 'saldos_contas') then
    raise exception 'Registro inválido.';
  end if;
  execute format('select versao from public.%I where id = $1 for update', p_tabela)
    into v_versao using p_id;
  if v_versao is null then return false; end if;
  if p_versao_esperada is not null and v_versao <> p_versao_esperada then
    perform public.erro_conflito_edicao();
  end if;
  execute format('delete from public.%I where id = $1', p_tabela) using p_id;
  return true;
end;
$$;
revoke execute on function public.excluir_registro_financeiro_conflito(text, uuid, integer) from public;
grant execute on function public.excluir_registro_financeiro_conflito(text, uuid, integer)
  to anon, authenticated, service_role;

-- =====================================================================
-- A5 — Lançamentos: RPCs de dinheiro/conversão com versão esperada
-- =====================================================================
-- Assinaturas novas com p_versao_esperada no fim (default null mantém
-- chamadas antigas). As antigas continuam existindo para o frontend
-- anterior durante a publicação; a tela nova usa estas.
create or replace function public.salvar_lancamento_dinheiro_v3(
  p_id uuid,
  p_client_id uuid,
  p_data date,
  p_tipo text,
  p_valor numeric,
  p_descricao text,
  p_categoria_id uuid,
  p_entrou jsonb,
  p_saiu jsonb,
  p_versao_esperada integer default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_admin boolean := public.eh_admin_geral();
  v_id uuid := p_id;
  v_existente public.lancamentos%rowtype;
begin
  if not coalesce(public.eh_membro_geral(), false) then
    raise exception 'Apenas usuários aprovados podem lançar no caixa.';
  end if;
  if p_tipo not in ('entrada', 'saida') then raise exception 'Tipo inválido.'; end if;
  perform pg_advisory_xact_lock(884600);

  if v_id is null and p_client_id is not null then
    select * into v_existente from public.lancamentos where client_id = p_client_id for update;
    if found then
      if v_existente.criado_por is distinct from v_uid
        or v_existente.data is distinct from p_data
        or v_existente.tipo::text is distinct from p_tipo
        or v_existente.forma::text is distinct from 'dinheiro'
        or v_existente.valor is distinct from p_valor
        or v_existente.descricao is distinct from coalesce(p_descricao, '')
        or v_existente.categoria_id is distinct from p_categoria_id
        or not exists (
          select 1 from public.lancamentos_dinheiro d
          where d.lancamento_id = v_existente.id
            and d.entrou = coalesce(p_entrou, '{}'::jsonb)
            and d.saiu = coalesce(p_saiu, '{}'::jsonb)
        ) then
        raise exception 'Este lançamento já foi registrado com dados diferentes. Confira o histórico antes de criar outro.';
      end if;
      return v_existente.id;
    end if;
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
    if p_versao_esperada is not null and v_existente.versao <> p_versao_esperada then
      perform public.erro_conflito_edicao();
    end if;
    update public.lancamentos
    set data = p_data, tipo = p_tipo, valor = p_valor, forma = 'dinheiro',
        parcelas = null, descricao = coalesce(p_descricao, ''),
        categoria_id = p_categoria_id, dinheiro_sem_detalhamento = false
    where id = v_id;
  end if;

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
revoke execute on function public.salvar_lancamento_dinheiro_v3(
  uuid, uuid, date, text, numeric, text, uuid, jsonb, jsonb, integer) from public;
grant execute on function public.salvar_lancamento_dinheiro_v3(
  uuid, uuid, date, text, numeric, text, uuid, jsonb, jsonb, integer)
  to anon, authenticated, service_role;

create or replace function public.atualizar_lancamento_removendo_dinheiro_v3(
  p_id uuid,
  p_data date,
  p_tipo text,
  p_valor numeric,
  p_forma text,
  p_bandeira text default null,
  p_parcelas integer default 1,
  p_descricao text default '',
  p_categoria_id uuid default null,
  p_taxa_desconto_valor numeric default null,
  p_versao_esperada integer default null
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
  if p_bandeira is not null
     and p_bandeira !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception 'Bandeira inválida.';
  end if;
  if p_taxa_desconto_valor is not null and
    (p_tipo <> 'entrada' or p_forma not in ('debito', 'credito')
      or p_taxa_desconto_valor < 0 or p_taxa_desconto_valor > p_valor) then
    raise exception 'Desconto manual inválido: informe entre R$ 0 e o valor da venda.';
  end if;
  perform pg_advisory_xact_lock(884600);
  select * into v_existente from public.lancamentos where id = p_id for update;
  if not found then raise exception 'Lançamento não encontrado.'; end if;
  if not public.eh_admin_geral() and v_existente.criado_por is distinct from v_uid then
    raise exception 'Você só pode alterar os seus próprios lançamentos.';
  end if;
  if p_versao_esperada is not null and v_existente.versao <> p_versao_esperada then
    perform public.erro_conflito_edicao();
  end if;
  delete from public.lancamentos_dinheiro where lancamento_id = p_id;
  update public.lancamentos
  set data = p_data, tipo = p_tipo, valor = p_valor, forma = p_forma,
      bandeira = case when p_tipo = 'entrada' and p_forma in ('debito', 'credito')
                      then p_bandeira else null end,
      taxa_manual = p_taxa_desconto_valor is not null,
      taxa_desconto_valor = p_taxa_desconto_valor,
      taxa_percentual = null,
      parcelas = case when p_forma = 'credito' then p_parcelas else null end,
      descricao = coalesce(p_descricao, ''),
      categoria_id = p_categoria_id, dinheiro_sem_detalhamento = false
  where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.atualizar_lancamento_removendo_dinheiro_v3(
  uuid, date, text, numeric, text, text, integer, text, uuid, numeric, integer) from public;
grant execute on function public.atualizar_lancamento_removendo_dinheiro_v3(
  uuid, date, text, numeric, text, text, integer, text, uuid, numeric, integer)
  to anon, authenticated, service_role;

-- =====================================================================
-- B1 — Solicitação de aparelho: limite por origem + pendente curto
-- =====================================================================
-- A origem é o IP que o PostgREST expõe em request.headers
-- (x-forwarded-for). Gravamos só o SHA-256 com sal do próprio banco
-- (hash do IP + nome da tabela); IP em claro nunca é persistido nem
-- devolvido. Sem cabeçalho (SQL direto/teste), a origem é 'sem-origem'
-- e valem os tetos globais/por nome.
alter table public.acessos_dispositivo
  add column if not exists origem_hash text;
create index if not exists acessos_dispositivo_origem_idx
  on public.acessos_dispositivo (origem_hash, solicitado_em desc)
  where origem_hash is not null;
comment on column public.acessos_dispositivo.origem_hash is
  'SHA-256 da origem da solicitação (rate limit B1). Nunca contém o IP em claro.';

create or replace function public.origem_solicitacao_hash()
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_headers text := nullif(current_setting('request.headers', true), '');
  v_ip text;
begin
  if v_headers is not null then
    begin
      v_ip := btrim(split_part(
        coalesce((v_headers::jsonb) ->> 'x-forwarded-for',
                 (v_headers::jsonb) ->> 'cf-connecting-ip',
                 (v_headers::jsonb) ->> 'x-real-ip', ''),
        ',', 1));
    exception when others then
      v_ip := '';
    end;
  end if;
  if coalesce(v_ip, '') = '' then
    return null;
  end if;
  return encode(sha256(convert_to('ion-eletric-origem:' || v_ip, 'UTF8')), 'hex');
end;
$$;
revoke execute on function public.origem_solicitacao_hash()
  from public, anon, authenticated;
grant execute on function public.origem_solicitacao_hash() to service_role;

create or replace function public.solicitar_acesso_dispositivo(p_nome text, p_secret_hash text)
returns table (
  id uuid, nome text, status text, papel public.app_role, existe_admin boolean,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  sessao_expira_em timestamptz, nome_alterado_em timestamptz
)
language plpgsql security definer set search_path = public as $$
declare
  v_nome text := btrim(coalesce(p_nome, ''));
  v_row public.acessos_dispositivo%rowtype;
  v_origem text := public.origem_solicitacao_hash();
begin
  if char_length(v_nome) not between 1 and 80 then raise exception 'Informe seu nome.'; end if;
  if coalesce(p_secret_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Solicitação inválida.'; end if;
  perform pg_advisory_xact_lock(884423);
  update public.acessos_dispositivo a set status = 'expirado'
  where a.status = 'pendente' and a.expira_em is not null and a.expira_em <= now();

  select * into v_row from public.acessos_dispositivo a where a.secret_hash = p_secret_hash;
  if found then
    if public.dispositivo_secret_hash() is distinct from p_secret_hash then
      raise exception 'Solicitação inválida.';
    end if;
    return query select v_row.id, v_row.nome, v_row.status,
      case when v_row.status = 'aprovado' then v_row.papel else null end,
      public.existe_admin_geral(), v_row.codigo_conferencia_seguro,
      v_row.solicitado_em, v_row.expira_em, v_row.sessao_expira_em,
      v_row.nome_alterado_em;
    return;
  end if;

  -- B1: tetos gratuitos contra encher a fila variando nomes.
  -- Loja pequena, poucos IPs: 10 pendentes no total, 5 novas/origem/hora,
  -- 20 novas/origem/dia, 3 pendentes por nome/dia. Pendente expira em
  -- 48h (antes 7 dias): fila velha não bloqueia cadastro legítimo.
  if (select count(*) from public.acessos_dispositivo a
      where a.status = 'pendente' and (a.expira_em is null or a.expira_em > now())) >= 10 then
    raise exception 'Muitas solicitações pendentes. Fale com o administrador.';
  end if;
  if v_origem is not null and (select count(*) from public.acessos_dispositivo a
      where a.origem_hash = v_origem
        and a.solicitado_em > now() - interval '1 hour') >= 5 then
    raise exception 'Muitas solicitações deste aparelho/rede. Aguarde um pouco e tente de novo, ou fale com o administrador.';
  end if;
  if v_origem is not null and (select count(*) from public.acessos_dispositivo a
      where a.origem_hash = v_origem
        and a.solicitado_em > now() - interval '24 hours') >= 20 then
    raise exception 'Muitas solicitações deste aparelho/rede hoje. Fale com o administrador.';
  end if;
  if (select count(*) from public.acessos_dispositivo a
      where lower(a.nome) = lower(v_nome) and a.status = 'pendente'
        and a.solicitado_em > now() - interval '24 hours') >= 3 then
    raise exception 'Muitas solicitações para este nome. Aguarde o administrador.';
  end if;

  insert into public.acessos_dispositivo (nome, secret_hash, expira_em, origem_hash)
  values (v_nome, p_secret_hash, now() + interval '48 hours', v_origem)
  returning * into v_row;
  return query select v_row.id, v_row.nome, v_row.status, null::public.app_role,
    public.existe_admin_geral(), v_row.codigo_conferencia_seguro,
    v_row.solicitado_em, v_row.expira_em, v_row.sessao_expira_em,
    v_row.nome_alterado_em;
end;
$$;
revoke execute on function public.solicitar_acesso_dispositivo(text, text) from public;
grant execute on function public.solicitar_acesso_dispositivo(text, text)
  to anon, authenticated, service_role;

commit;
