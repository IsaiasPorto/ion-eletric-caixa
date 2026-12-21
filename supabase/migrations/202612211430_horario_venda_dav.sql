-- Project M: horário real da venda separado do horário de registro.
-- criado_em continua sendo auditoria do lançamento; horario_venda guarda
-- a hora da compra quando ela é conhecida com confiança (DAV pareado ou
-- lançamento feito no ato). Ambíguo fica null: nenhum horário é inventado.
begin;

alter table public.lancamentos
  add column if not exists horario_venda timestamptz,
  add column if not exists horario_venda_origem text,
  add column if not exists horario_venda_confianca text,
  add column if not exists horario_venda_referencia text;

alter table public.lancamentos
  drop constraint if exists lancamentos_horario_venda_consistente;
alter table public.lancamentos
  add constraint lancamentos_horario_venda_consistente check (
    (
      horario_venda is null
      and horario_venda_origem is null
      and horario_venda_confianca is null
      and horario_venda_referencia is null
    )
    or (
      tipo = 'entrada'
      and horario_venda is not null
      and horario_venda_origem in ('dav', 'registro')
      and horario_venda_confianca in ('alta', 'media', 'baixa')
      and char_length(coalesce(horario_venda_referencia, '')) <= 80
    )
  );

create or replace function public.lancamentos_horario_venda_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_hoje date := (now() at time zone 'America/Bahia')::date;
  v_pode_dav boolean := current_user in ('postgres', 'service_role', 'supabase_admin');
begin
  if tg_op = 'INSERT' then
    -- Cliente comum não forja origem DAV; pareamento histórico é operação
    -- administrativa feita fora da tela, com manifesto e rollback.
    if new.horario_venda_origem = 'dav' and not v_pode_dav then
      new.horario_venda := null;
      new.horario_venda_origem := null;
      new.horario_venda_confianca := null;
      new.horario_venda_referencia := null;
    end if;

    if new.tipo = 'entrada' and new.data = v_hoje and new.horario_venda is null then
      new.horario_venda := now();
      new.horario_venda_origem := 'registro';
      new.horario_venda_confianca := 'alta';
      new.horario_venda_referencia := 'lancamento-no-ato';
    elsif new.tipo <> 'entrada' then
      new.horario_venda := null;
      new.horario_venda_origem := null;
      new.horario_venda_confianca := null;
      new.horario_venda_referencia := null;
    end if;
    return new;
  end if;

  -- Edição comum não altera o pareamento DAV. Se data, tipo ou valor mudar,
  -- o par deixa de ser confiável e o horário é limpo em vez de ficar falso.
  if not v_pode_dav then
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

  if new.tipo <> 'entrada' then
    new.horario_venda := null;
    new.horario_venda_origem := null;
    new.horario_venda_confianca := null;
    new.horario_venda_referencia := null;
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

comment on column public.lancamentos.horario_venda is
  'Horário real da venda quando conhecido; null quando ambíguo/sem fonte confiável.';
comment on column public.lancamentos.horario_venda_origem is
  'dav = pareado com sistema de vendas; registro = lançado no ato.';
comment on column public.lancamentos.horario_venda_confianca is
  'Confiança do pareamento do horário: alta, media ou baixa.';
comment on column public.lancamentos.horario_venda_referencia is
  'Referência curta da fonte, sem nome/CPF de cliente (ex.: dav:0000006280).';

commit;
