-- Fios e cabos separados por tipo (2026-12-18, pedido do balcão):
-- alumínio, flexível, semirrígido, PP e paralelo, cada um no seu bloco.
-- Coluna grupo em materiais_loja (só fios_cabos usa; '' = sem tipo,
-- aparece no bloco "Outros / sem tipo"). Cadastro antigo é classificado
-- pelo nome (cabo flexível 1,5/2,5/10 cai no bloco do flexível) sem
-- apagar nem alterar nome/preço de nada que a loja já cadastrou.
-- RLS/policies da aba Materiais continuam as mesmas.

select set_config('request.headers', '{}', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select set_config('request.jwt.claim.sub', '', false);

alter table public.materiais_loja
  add column if not exists grupo text not null default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'materiais_loja_grupo_check'
      and conrelid = 'public.materiais_loja'::regclass
  ) then
    alter table public.materiais_loja
      add constraint materiais_loja_grupo_check
      check (grupo in ('', 'aluminio', 'flexivel', 'semirrigido', 'pp', 'paralelo'));
  end if;
end;
$$;

comment on column public.materiais_loja.grupo is
  'Tipo de cabo na seção fios_cabos: aluminio, flexivel, semirrigido, pp, paralelo; vazio = sem tipo. Outras seções sempre vazio.';

-- Classifica o que já existe pelo nome, só onde ainda está sem tipo.
-- A ordem importa: alumínio/semirrígido/paralelo/PP antes de flexível
-- (ex.: "cabo PP flexível" é PP). Sem tocar em nome, preço ou datas:
-- o carimbo de atualização é desligado só neste backfill para não
-- fingir que alguém editou o cadastro hoje.
alter table public.materiais_loja disable trigger materiais_carimbo;
alter table public.materiais_loja disable trigger materiais_auditoria;
update public.materiais_loja
set grupo = case
  when lower(nome) like '%alumínio%' or lower(nome) like '%aluminio%' then 'aluminio'
  when lower(nome) like '%semirrígido%' or lower(nome) like '%semirrigido%'
    or lower(nome) like '%semi rígido%' or lower(nome) like '%semi rigido%' then 'semirrigido'
  when lower(nome) like '%paralelo%' then 'paralelo'
  when lower(nome) ~ '\mpp\M' then 'pp'
  when lower(nome) like '%flexível%' or lower(nome) like '%flexivel%' then 'flexivel'
  else grupo
end
where secao = 'fios_cabos' and grupo = '';
alter table public.materiais_loja enable trigger materiais_auditoria;
alter table public.materiais_loja enable trigger materiais_carimbo;

-- Mesmo nome em tipos diferentes é material diferente (ex.: "2,5 mm"
-- flexível e "2,5 mm" semirrígido): o índice único passa a incluir o grupo.
drop index if exists public.materiais_loja_unico_uidx;
create unique index if not exists materiais_loja_unico_uidx
  on public.materiais_loja
     (secao, grupo, lower(btrim(nome)), lower(btrim(tipo)), lower(btrim(quantidade)));

-- Carimbo: grupo só existe em fios_cabos; nas outras seções o banco
-- limpa, igual já fazia com quantidade/tipo fora de tintas.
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
