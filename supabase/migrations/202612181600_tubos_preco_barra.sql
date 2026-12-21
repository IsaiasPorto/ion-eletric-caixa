-- Tubos com preço por metro E preço por barra (2026-12-18, pedido do
-- balcão): cada tubo mostra os dois valores lado a lado. O preço por
-- barra é calculado na tela (preço/m × comprimento); o banco guarda só
-- o comprimento da barra em metros, padrão 6 m (há barras de 3 m, o
-- cadastro permite trocar). Cadastro de tubo que já existe ganha 6 m
-- sem tocar em nome, preço ou datas. Outras seções: coluna nula.
-- RLS/policies da aba Materiais continuam as mesmas.

select set_config('request.headers', '{}', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select set_config('request.jwt.claim.sub', '', false);

alter table public.materiais_loja
  add column if not exists comprimento_barra numeric(6,2);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'materiais_loja_comprimento_barra_check'
      and conrelid = 'public.materiais_loja'::regclass
  ) then
    alter table public.materiais_loja
      add constraint materiais_loja_comprimento_barra_check
      check (comprimento_barra is null
             or (comprimento_barra > 0 and comprimento_barra <= 100));
  end if;
end;
$$;

comment on column public.materiais_loja.comprimento_barra is
  'Só tubos: comprimento da barra em metros (padrão 6). Preço por barra = preco (por metro) x comprimento_barra, calculado na tela. Outras seções sempre nulo.';

-- Tubo já cadastrado entra na barra padrão de 6 m. Sem fingir edição:
-- carimbo e auditoria desligados só neste backfill.
alter table public.materiais_loja disable trigger materiais_carimbo;
alter table public.materiais_loja disable trigger materiais_auditoria;
update public.materiais_loja
set comprimento_barra = 6
where secao = 'tubos' and comprimento_barra is null;
alter table public.materiais_loja enable trigger materiais_auditoria;
alter table public.materiais_loja enable trigger materiais_carimbo;

-- Carimbo: comprimento da barra só existe em tubos (sem valor vira o
-- padrão de 6 m); nas outras seções o banco limpa, igual já faz com
-- quantidade/tipo fora de tintas e grupo fora de fios e cabos.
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
    new.grupo := btrim(coalesce(new.grupo, ''));
    if new.secao <> 'tintas' then
      new.quantidade := '';
      new.tipo := '';
    end if;
    if new.secao <> 'fios_cabos' then
      new.grupo := '';
    end if;
    if new.secao = 'tubos' then
      new.comprimento_barra := coalesce(new.comprimento_barra, 6);
    else
      new.comprimento_barra := null;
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
