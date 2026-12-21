-- Tubos: preço por barra MANUAL (2026-12-18, correção do balcão).
-- Antes o preço da barra era calculado na tela (preço/m x comprimento);
-- o dono quer digitar ele mesmo o preço por barra, sem cálculo por
-- cima. Nova coluna preco_barra guarda exatamente o valor digitado,
-- independente do preço por metro e do comprimento da barra.
-- Tubo já cadastrado entra com o valor que aparecia calculado
-- (preço/m x comprimento) como ponto de partida, sem tocar em nome,
-- preço por metro, comprimento ou datas; daí em diante ele edita.
-- Outras seções: coluna sempre nula (trigger limpa). RLS intacta.

select set_config('request.headers', '{}', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select set_config('request.jwt.claim.sub', '', false);

alter table public.materiais_loja
  add column if not exists preco_barra numeric(12,2);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'materiais_loja_preco_barra_check'
      and conrelid = 'public.materiais_loja'::regclass
  ) then
    alter table public.materiais_loja
      add constraint materiais_loja_preco_barra_check
      check (preco_barra is null or preco_barra >= 0);
  end if;
end;
$$;

comment on column public.materiais_loja.preco_barra is
  'Só tubos: preço da barra inteira, MANUAL (digitado no cadastro, sem cálculo a partir do preço por metro/comprimento). Outras seções sempre nulo.';

-- Backfill: tubo existente ganha o valor que a tela mostrava calculado,
-- para nada mudar sozinho. Sem fingir edição: carimbo/auditoria fora.
alter table public.materiais_loja disable trigger materiais_carimbo;
alter table public.materiais_loja disable trigger materiais_auditoria;
update public.materiais_loja
set preco_barra = round(preco * coalesce(comprimento_barra, 6), 2)
where secao = 'tubos' and preco_barra is null;
alter table public.materiais_loja enable trigger materiais_auditoria;
alter table public.materiais_loja enable trigger materiais_carimbo;

-- Carimbo: preco_barra só existe em tubos e NUNCA é recalculado aqui;
-- se vier nulo em tubo (cadastro antigo/cliente velho), entra o valor
-- que aparecia antes, uma única vez, e depois só muda se editarem.
-- Nas outras seções o banco limpa, igual quantidade/tipo/grupo.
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
      new.preco_barra := coalesce(
        new.preco_barra,
        round(new.preco * new.comprimento_barra, 2));
    else
      new.comprimento_barra := null;
      new.preco_barra := null;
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
