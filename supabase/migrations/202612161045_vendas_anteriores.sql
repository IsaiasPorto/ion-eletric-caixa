-- Valores anteriores ao site / fora do caixa, por mês de referência.
-- O administrador informa somente vendas que ainda NÃO estão lançadas no
-- site. O valor entra na meta e aparece separado como "Valores anteriores";
-- ele não é lançamento, não entra em saldo/ticket/forma de pagamento e não
-- pode duplicar vendas já registradas (a tela orienta reduzir o valor
-- externo quando uma venda passar a estar lançada).

create table if not exists public.vendas_anteriores (
  ano integer not null check (ano between 2000 and 2100),
  mes integer not null check (mes between 1 and 12),
  valor numeric(14,2) not null check (valor >= 0 and valor <= 99999999),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now(),
  primary key (ano, mes)
);

comment on table public.vendas_anteriores is
  'Valor manual mensal de vendas anteriores ao site/fora do caixa, ainda não lançadas. Entra separado na meta; não é lançamento.';
comment on column public.vendas_anteriores.valor is
  'Somente o valor ainda fora do site, para não duplicar lançamentos já registrados.';

alter table public.vendas_anteriores enable row level security;
revoke all on public.vendas_anteriores from public, anon, authenticated;
grant select on public.vendas_anteriores to anon, authenticated;
grant all on public.vendas_anteriores to service_role;

-- Leitura: somente membros liberados (e-mail ou aparelho aprovado).
-- Escrita direta fica sem policy: só a RPC abaixo, que exige administrador.
-- is_member/has_role precisam de execute para anon também: a policy abaixo
-- é avaliada como quem consulta, e aparelho aprovado consulta como anon.
-- Sem isso, "permission denied for function is_member" (correção em
-- 202612170815_is_member_anon.sql).
grant execute on function public.is_member(uuid)
  to anon, authenticated, service_role;
grant execute on function public.has_role(uuid, public.app_role)
  to anon, authenticated, service_role;
drop policy if exists "Membros veem valores anteriores" on public.vendas_anteriores;
create policy "Membros veem valores anteriores" on public.vendas_anteriores
  for select to anon, authenticated
  using (
    (auth.uid() is not null and public.is_member(auth.uid()))
    or public.dispositivo_membro()
  );

create or replace function public.definir_vendas_anteriores(
  p_ano integer,
  p_mes integer,
  p_valor numeric
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ator uuid;
  v_valor numeric(14,2);
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode alterar os valores anteriores.';
  end if;
  if p_ano is null or p_ano < 2000 or p_ano > 2100
     or p_mes is null or p_mes < 1 or p_mes > 12 then
    raise exception 'Mês de referência inválido para valores anteriores.';
  end if;
  if p_valor is null or p_valor < 0 or p_valor > 99999999 then
    raise exception 'Valor anterior precisa ser maior ou igual a zero.';
  end if;
  if make_date(p_ano, p_mes, 1)
       > date_trunc('month', (now() at time zone 'America/Bahia'))::date then
    raise exception 'O mês de referência dos valores anteriores não pode ser futuro.';
  end if;

  v_valor := round(p_valor, 2);
  v_ator := coalesce(auth.uid(), public.dispositivo_atual_id());

  if v_valor = 0 then
    delete from public.vendas_anteriores
     where ano = p_ano and mes = p_mes;
  else
    insert into public.vendas_anteriores (ano, mes, valor, atualizado_por, atualizado_em)
    values (p_ano, p_mes, v_valor, v_ator, now())
    on conflict (ano, mes) do update
      set valor = excluded.valor,
          atualizado_por = excluded.atualizado_por,
          atualizado_em = excluded.atualizado_em;
  end if;

  return v_valor;
end;
$$;
revoke execute on function public.definir_vendas_anteriores(integer, integer, numeric)
  from public;
grant execute on function public.definir_vendas_anteriores(integer, integer, numeric)
  to anon, authenticated, service_role;

-- Auditoria de criação/alteração/remoção, com ator de e-mail ou aparelho.
create or replace function public.vendas_anteriores_auditoria_trigger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_meses text[] := array[
    'janeiro','fevereiro','março','abril','maio','junho',
    'julho','agosto','setembro','outubro','novembro','dezembro'
  ];
  v_ano integer := coalesce(new.ano, old.ano);
  v_mes integer := coalesce(new.mes, old.mes);
  v_antigo text;
  v_novo text;
begin
  if tg_op = 'UPDATE' and new.valor is not distinct from old.valor then
    return new;
  end if;
  v_antigo := 'R$ ' || replace(to_char(coalesce(old.valor, 0), 'FM999999999990.00'), '.', ',');
  v_novo := 'R$ ' || replace(to_char(coalesce(new.valor, 0), 'FM999999999990.00'), '.', ',');

  if tg_op = 'INSERT' then
    perform public.auditoria_registrar(
      'vendas_anteriores_criado', 'vendas_anteriores',
      v_ano::text || '-' || v_mes::text,
      format('Definiu valores anteriores de %s de %s em %s (fora do site, para a meta).',
             v_meses[v_mes], v_ano, v_novo),
      jsonb_build_object('ano', v_ano, 'mes', v_mes, 'valor', new.valor));
  elsif tg_op = 'UPDATE' then
    perform public.auditoria_registrar(
      'vendas_anteriores_alterado', 'vendas_anteriores',
      v_ano::text || '-' || v_mes::text,
      format('Alterou valores anteriores de %s de %s de %s para %s (fora do site, para a meta).',
             v_meses[v_mes], v_ano, v_antigo, v_novo),
      jsonb_build_object('ano', v_ano, 'mes', v_mes,
                         'valor_anterior', old.valor, 'valor', new.valor));
  else
    perform public.auditoria_registrar(
      'vendas_anteriores_excluido', 'vendas_anteriores',
      v_ano::text || '-' || v_mes::text,
      format('Removeu valores anteriores de %s de %s (%s).',
             v_meses[v_mes], v_ano, v_antigo),
      jsonb_build_object('ano', v_ano, 'mes', v_mes, 'valor_anterior', old.valor));
  end if;
  return coalesce(new, old);
end;
$$;
revoke execute on function public.vendas_anteriores_auditoria_trigger()
  from public, anon, authenticated;
grant execute on function public.vendas_anteriores_auditoria_trigger()
  to service_role;

drop trigger if exists auditoria_vendas_anteriores on public.vendas_anteriores;
create trigger auditoria_vendas_anteriores
after insert or update or delete on public.vendas_anteriores
for each row execute function public.vendas_anteriores_auditoria_trigger();

-- Realtime para a meta atualizar nos outros aparelhos sem recarregar.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'vendas_anteriores'
     ) then
    alter publication supabase_realtime add table public.vendas_anteriores;
  end if;
end;
$$;
