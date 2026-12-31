-- Lançamento em dinheiro sem contagem de cédulas (pedido de 2026-12-31):
-- a grade de denominações sai dos lançamentos e a conferência das cédulas
-- fica só na contagem do Caixa físico. Lançamentos novos em dinheiro nascem
-- com dinheiro_sem_detalhamento = true (não mexem na gaveta; o administrador
-- concilia pela contagem). Esta migration só libera editar um lançamento
-- antigo detalhado mantendo a forma dinheiro: o detalhamento é estornado
-- da gaveta e o lançamento passa a sem detalhamento, numa transação só.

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
      categoria_id = p_categoria_id,
      dinheiro_sem_detalhamento = (p_forma = 'dinheiro')
  where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.atualizar_lancamento_removendo_dinheiro_v3(
  uuid, date, text, numeric, text, text, integer, text, uuid, numeric, integer) from public;
grant execute on function public.atualizar_lancamento_removendo_dinheiro_v3(
  uuid, date, text, numeric, text, text, integer, text, uuid, numeric, integer)
  to anon, authenticated, service_role;
