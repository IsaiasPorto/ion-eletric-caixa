-- Bandeiras personalizadas (2026-12-17): a loja pode adicionar
-- cartão/bandeira fora da lista padrão (ex.: Cabal) em Financeiro >
-- Taxas por bandeira. A bandeira vira slug livre validado por padrão,
-- com nome de exibição guardado em config_taxas_bandeiras.rotulo.

alter table public.config_taxas_bandeiras
  add column if not exists rotulo text;

-- Solta as travas da lista fixa e troca por padrão de slug.
alter table public.config_taxas_bandeiras
  drop constraint if exists config_taxas_bandeiras_bandeira_check;
alter table public.lancamentos
  drop constraint if exists lancamentos_bandeira_valida;

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'config_taxas_bandeiras_slug_valido') then
    alter table public.config_taxas_bandeiras
      add constraint config_taxas_bandeiras_slug_valido
      check (bandeira ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(bandeira) <= 40);
  end if;
  if not exists (select 1 from pg_constraint
                 where conname = 'lancamentos_bandeira_slug_valida') then
    alter table public.lancamentos
      add constraint lancamentos_bandeira_slug_valida
      check (bandeira is null
             or (bandeira ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(bandeira) <= 40));
  end if;
end;
$$;

comment on column public.config_taxas_bandeiras.rotulo is
  'Nome de exibição da bandeira (o digitado pela loja ao criar). Null nas padrão, que têm nome fixo na tela.';
comment on column public.lancamentos.bandeira is
  'Slug da bandeira do cartão da venda (padrão ou criada pela loja em config_taxas_bandeiras). Null em venda antiga sem bandeira (vale a taxa geral) e fora de entrada em débito/crédito.';

-- Edição dinheiro -> cartão: aceita slug de bandeira criada pela loja.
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
  if p_bandeira is not null
     and p_bandeira !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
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
