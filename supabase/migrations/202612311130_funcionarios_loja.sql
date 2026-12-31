-- Funcionários da loja no PC loja + Caixa físico visível (2026-12-31):
-- o administrador configura em Configurações quais funcionários aparecem
-- no seletor "Quem está vendendo" do Novo lançamento quando a conta do
-- PC da loja (funcionário) está logada; o nome escolhido fica gravado em
-- lancamentos.autor_nome. O saldo do Caixa físico passa a ser visível
-- para qualquer usuário aprovado (ajustar a contagem continua só admin).
-- Materiais: seções de cadastro removidas e dados apagados de vez por
-- ordem expressa do dono; fica só a Lista de faltas.

create table if not exists public.funcionarios_loja (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 60),
  ativo boolean not null default true,
  ordem integer not null default 0,
  criado_em timestamptz not null default now()
);

create unique index if not exists funcionarios_loja_nome_uidx
  on public.funcionarios_loja (lower(nome));

alter table public.funcionarios_loja enable row level security;

drop policy if exists funcionarios_loja_leitura on public.funcionarios_loja;
create policy funcionarios_loja_leitura on public.funcionarios_loja
  for select using (public.eh_membro_geral());

drop policy if exists funcionarios_loja_inserir on public.funcionarios_loja;
create policy funcionarios_loja_inserir on public.funcionarios_loja
  for insert with check (public.eh_admin_geral());

drop policy if exists funcionarios_loja_atualizar on public.funcionarios_loja;
create policy funcionarios_loja_atualizar on public.funcionarios_loja
  for update using (public.eh_admin_geral()) with check (public.eh_admin_geral());

drop policy if exists funcionarios_loja_excluir on public.funcionarios_loja;
create policy funcionarios_loja_excluir on public.funcionarios_loja
  for delete using (public.eh_admin_geral());

grant select, insert, update, delete on public.funcionarios_loja
  to anon, authenticated;

insert into public.funcionarios_loja (nome, ordem)
values ('Isaias', 1), ('Ionilson', 2)
on conflict do nothing;

alter table public.lancamentos
  add column if not exists autor_nome text
  check (autor_nome is null or char_length(autor_nome) <= 60);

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
  if not public.eh_membro_geral() then
    raise exception 'Apenas usuários aprovados podem ver o saldo do caixa físico.';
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

-- Materiais de cadastro (fios, tubos, mangueiras, cordas, pregos, tintas):
-- dados apagados de vez; a Lista de faltas (lista_faltas) não é tocada.
delete from public.materiais_loja;
