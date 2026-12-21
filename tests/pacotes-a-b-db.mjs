// Fixture PostgreSQL local (PGlite): NÃO usa credenciais nem produção.
//
// A1: testes negativos diretos (equivalente a chamar PostgREST/RPC fora
// da tela) por papel — deslogado, pendente (e-mail sem papel), revogado,
// funcionário dentro/fora do turno, aparelho aprovado/revogado, admin
// comum e admin máximo — conferindo linhas visíveis/afetadas = 0 nas
// tentativas negadas. As policies/funções de papel replicam as regras
// vigentes (turno, boletos só máximo, Financeiro só admin, Materiais
// membro no turno); a migration nova é aplicada por cima, duas vezes.
// Também cobre A2 (DAV forjável), A3 (cartão), A4 (idempotência),
// A5 (conflito de edição) e B1 (rate limit por origem do aparelho).
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/202612211800_pacotes_a_b_gratis.sql', import.meta.url),
  'utf8',
);

const MAXIMO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADMIN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FUNC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PENDENTE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const APARELHO_FUNC = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const APARELHO_REVOGADO = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const CATEGORIA = '11111111-1111-4111-8111-111111111111';
const LANC_ADMIN = '22222222-2222-4222-8222-222222222222';
const LANC_FUNC = '33333333-3333-4333-8333-333333333333';

const db = new PGlite();
let verificacoes = 0;
const ok = (cond, msg) => { verificacoes += 1; assert.ok(cond, msg); };
const igual = (a, b, msg) => { verificacoes += 1; assert.equal(a, b, msg); };

await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('teste.uid', true), '')::uuid $$;
create type public.app_role as enum ('admin', 'funcionario');
create table public.profiles (id uuid primary key, nome text, email text);
create table public.user_roles (user_id uuid primary key, role public.app_role);
create table public.identidade_admin_maximo (user_id uuid primary key);
create table public.acessos_dispositivo (
  id uuid primary key default gen_random_uuid(), nome text, status text,
  papel public.app_role, secret_hash text unique,
  codigo_conferencia_seguro text not null default 'CODIGO123456',
  solicitado_em timestamptz not null default now(), expira_em timestamptz,
  sessao_expira_em timestamptz, nome_alterado_em timestamptz,
  ultimo_uso_em timestamptz, aprovado_em timestamptz, aprovado_por uuid,
  revogado_em timestamptz
);
create table public.categorias (
  id uuid primary key, nome text, ativa boolean not null default true, ordem int);
create table public.lancamentos (
  id uuid primary key default gen_random_uuid(), client_id uuid unique,
  criado_por uuid, data date not null, tipo text not null,
  valor numeric not null check (valor > 0), forma text not null,
  bandeira text, taxa_manual boolean not null default false,
  taxa_desconto_valor numeric, taxa_percentual numeric,
  valor_liquido numeric, data_recebimento date, parcelas int,
  descricao text not null default '', categoria_id uuid,
  dinheiro_sem_detalhamento boolean not null default false,
  criado_em timestamptz not null default now(),
  alterado_por uuid, alterado_em timestamptz, retroativo boolean default false,
  horario_venda timestamptz, horario_venda_origem text,
  horario_venda_confianca text, horario_venda_referencia text,
  constraint lancamentos_horario_venda_consistente check (
    (horario_venda is null and horario_venda_origem is null
     and horario_venda_confianca is null and horario_venda_referencia is null)
    or (tipo = 'entrada' and horario_venda is not null
        and horario_venda_origem in ('dav', 'registro')
        and horario_venda_confianca in ('alta', 'media', 'baixa')
        and char_length(coalesce(horario_venda_referencia, '')) <= 80))
);
create table public.lancamentos_dinheiro (
  lancamento_id uuid primary key, entrou jsonb default '{}', saiu jsonb default '{}');
create table public.boletos (
  id uuid primary key default gen_random_uuid(),
  nome text not null, material text not null default '', grupo_id uuid,
  parcela_numero int, parcela_total int, fornecedor text not null default '',
  categoria text not null default '', valor numeric not null check (valor > 0),
  vencimento date not null, pago_em date, observacao text not null default '',
  criado_por uuid, criado_em timestamptz not null default now(),
  atualizado_por uuid, atualizado_em timestamptz not null default now());
create table public.contas_receber (
  id uuid primary key default gen_random_uuid(), cliente text not null,
  descricao text not null default '', valor numeric not null check (valor > 0),
  vencimento date not null, recebido_em date, forma text,
  criado_por uuid, criado_em timestamptz not null default now(),
  atualizado_por uuid, atualizado_em timestamptz not null default now());
create table public.contas_fixas_recorrentes (
  id uuid primary key default gen_random_uuid(), nome text not null,
  fornecedor text not null default '', categoria text not null default '',
  valor numeric not null check (valor > 0),
  dia_vencimento int not null check (dia_vencimento between 1 and 28),
  ativa boolean not null default true,
  criado_por uuid, criado_em timestamptz not null default now(),
  atualizado_por uuid, atualizado_em timestamptz not null default now());
create table public.saldos_contas (
  id uuid primary key default gen_random_uuid(), nome text not null,
  saldo numeric not null default 0,
  criado_por uuid, criado_em timestamptz not null default now(),
  atualizado_por uuid, atualizado_em timestamptz not null default now());
create unique index saldos_contas_nome_uidx on public.saldos_contas (lower(btrim(nome)));
create table public.config_taxas (
  id boolean primary key default true check (id),
  taxa_debito numeric check (taxa_debito between 0 and 100),
  taxa_credito numeric check (taxa_credito between 0 and 100),
  dias_recebimento_debito int not null default 1 check (dias_recebimento_debito between 0 and 90),
  dias_recebimento_credito int not null default 30 check (dias_recebimento_credito between 0 and 90),
  atualizado_por uuid, atualizado_em timestamptz not null default now());
create table public.config_taxas_bandeiras (
  bandeira text primary key, rotulo text,
  taxa_debito numeric check (taxa_debito between 0 and 100),
  taxa_credito numeric check (taxa_credito between 0 and 100),
  taxa_credito_parcelado numeric check (taxa_credito_parcelado between 0 and 100),
  dias_recebimento_debito int check (dias_recebimento_debito between 0 and 90),
  dias_recebimento_credito int check (dias_recebimento_credito between 0 and 90),
  atualizado_por uuid, atualizado_em timestamptz not null default now());
create table public.materiais_loja (
  id uuid primary key default gen_random_uuid(), nome text, secao text,
  preco numeric, criado_por uuid, criado_em timestamptz default now(),
  atualizado_por uuid, atualizado_em timestamptz default now());
create table public.lista_faltas (
  id uuid primary key default gen_random_uuid(), nome text, observacao text,
  comprado_em timestamptz, criado_por uuid, criado_em timestamptz default now(),
  atualizado_por uuid, atualizado_em timestamptz default now());

create function public.has_role(p_user uuid, p_role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles
                 where user_id = p_user and role = p_role) $$;
create function public.dispositivo_secret_hash() returns text
language sql stable as $$ select nullif(current_setting('teste.device_hash', true), '') $$;
create function public.dispositivo_atual_id() returns uuid
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is not null then null else (
    select id from public.acessos_dispositivo
    where secret_hash = public.dispositivo_secret_hash()
      and status = 'aprovado'
      and (sessao_expira_em is null or sessao_expira_em > now())
    limit 1) end $$;
create function public.dispositivo_atual_papel() returns public.app_role
language sql stable security definer set search_path = public as $$
  select case when auth.uid() is not null then null else (
    select papel from public.acessos_dispositivo
    where secret_hash = public.dispositivo_secret_hash()
      and status = 'aprovado'
      and (sessao_expira_em is null or sessao_expira_em > now())
    limit 1) end $$;
create function public.turno_funcionario_aberto() returns boolean
language sql stable as $$
  select coalesce(current_setting('teste.turno', true), 'aberto') = 'aberto' $$;
create function public.is_member(_user_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.has_role(_user_id, 'admin')
    or (public.has_role(_user_id, 'funcionario')
        and public.turno_funcionario_aberto()), false) $$;
create function public.dispositivo_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.dispositivo_atual_papel() = 'admin', false) $$;
create function public.dispositivo_membro() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.dispositivo_admin()
    or (public.dispositivo_atual_papel() = 'funcionario'
        and public.turno_funcionario_aberto()), false) $$;
create function public.eh_membro_geral() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((auth.uid() is not null and public.is_member(auth.uid()))
    or public.dispositivo_membro(), false) $$;
create function public.eh_admin_geral() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((auth.uid() is not null and public.has_role(auth.uid(), 'admin'))
    or public.dispositivo_admin(), false) $$;
create function public.admin_caixa() returns boolean
language sql stable security definer set search_path = public as $$
  select public.eh_admin_geral() $$;
create function public.membro_caixa() returns boolean
language sql stable security definer set search_path = public as $$
  select public.eh_membro_geral() $$;
create function public.funcionario_caixa() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((auth.uid() is not null and public.has_role(auth.uid(), 'funcionario'))
    or public.dispositivo_atual_papel() = 'funcionario', false) $$;
create function public.ator_caixa_id() returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(auth.uid(), public.dispositivo_atual_id()) $$;
create function public.eh_admin_maximo() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.uid() is not null and exists (
    select 1 from public.identidade_admin_maximo where user_id = auth.uid()), false) $$;
create function public.existe_admin_geral() returns boolean
language sql stable as $$ select true $$;
create function public.auditoria_registrar(text, text, text, text, jsonb)
returns void language plpgsql as $$ begin return; end; $$;

-- Carimbos pré-existentes (simplificados, mesma responsabilidade).
create function public.boletos_carimbo_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.material := btrim(coalesce(new.material, ''));
  if new.material = '' then new.material := btrim(new.nome); end if;
  new.nome := new.material;
  new.fornecedor := btrim(coalesce(new.fornecedor, ''));
  new.categoria := btrim(coalesce(new.categoria, ''));
  new.observacao := btrim(coalesce(new.observacao, ''));
  new.valor := round(new.valor, 2);
  if tg_op = 'INSERT' then
    new.criado_por := auth.uid(); new.criado_em := now();
  else
    new.criado_por := old.criado_por; new.criado_em := old.criado_em;
  end if;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end; $$;
create trigger boletos_carimbo before insert or update on public.boletos
for each row execute function public.boletos_carimbo_trigger();
create function public.financeiro_carimbo_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name in ('config_taxas', 'config_taxas_bandeiras') then
    new.atualizado_por := public.ator_caixa_id();
    new.atualizado_em := now();
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.criado_por := public.ator_caixa_id(); new.criado_em := now();
  else
    new.id := old.id; new.criado_por := old.criado_por;
    new.criado_em := old.criado_em;
  end if;
  new.atualizado_por := public.ator_caixa_id();
  new.atualizado_em := now();
  return new;
end; $$;
create trigger financeiro_carimbo before insert or update on public.contas_receber
for each row execute function public.financeiro_carimbo_trigger();
create trigger financeiro_carimbo before insert or update on public.contas_fixas_recorrentes
for each row execute function public.financeiro_carimbo_trigger();
create trigger financeiro_carimbo before insert or update on public.saldos_contas
for each row execute function public.financeiro_carimbo_trigger();
create trigger financeiro_carimbo before insert or update on public.config_taxas
for each row execute function public.financeiro_carimbo_trigger();
create trigger financeiro_carimbo before insert or update on public.config_taxas_bandeiras
for each row execute function public.financeiro_carimbo_trigger();

-- RLS/grants no formato de produção para as tabelas do escopo.
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','user_roles','categorias','lancamentos','lancamentos_dinheiro',
    'contas_receber','contas_fixas_recorrentes','saldos_contas',
    'config_taxas','config_taxas_bandeiras','materiais_loja','lista_faltas'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
alter table public.boletos enable row level security;
grant select, insert, update, delete on public.boletos to authenticated;
grant all on public.boletos to service_role;
alter table public.acessos_dispositivo enable row level security;
grant all on public.acessos_dispositivo to service_role;

create policy "proprio perfil" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.eh_membro_geral()));
create policy "proprio papel" on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.eh_membro_geral()));
create policy "membro categorias" on public.categorias for select to anon, authenticated
  using ((select public.eh_membro_geral()));
create policy "membro ve lancamentos" on public.lancamentos for select to anon, authenticated
  using ((select public.eh_membro_geral()));
create policy "membro lanca" on public.lancamentos for insert to anon, authenticated
  with check ((select public.eh_membro_geral())
              and criado_por = (select public.ator_caixa_id()));
create policy "altera lancamentos" on public.lancamentos for update to anon, authenticated
  using ((select public.eh_membro_geral())
         and ((select public.eh_admin_geral())
              or criado_por = (select public.ator_caixa_id())))
  with check ((select public.eh_membro_geral()));
create policy "exclui lancamentos" on public.lancamentos for delete to anon, authenticated
  using ((select public.eh_membro_geral())
         and ((select public.eh_admin_geral())
              or criado_por = (select public.ator_caixa_id())));
create policy "membro dinheiro" on public.lancamentos_dinheiro for select to anon, authenticated
  using ((select public.eh_membro_geral()));
create policy "maximo boletos sel" on public.boletos for select to authenticated
  using (public.eh_admin_maximo());
create policy "maximo boletos ins" on public.boletos for insert to authenticated
  with check (public.eh_admin_maximo());
create policy "maximo boletos upd" on public.boletos for update to authenticated
  using (public.eh_admin_maximo()) with check (public.eh_admin_maximo());
create policy "maximo boletos del" on public.boletos for delete to authenticated
  using (public.eh_admin_maximo());
do $$
declare t text;
begin
  foreach t in array array['contas_receber','contas_fixas_recorrentes','saldos_contas'] loop
    execute format('create policy "admin %s" on public.%I for all to anon, authenticated '
      'using ((select public.admin_caixa())) with check ((select public.admin_caixa()))', t, t);
  end loop;
  foreach t in array array['config_taxas','config_taxas_bandeiras'] loop
    execute format('create policy "membro le %s" on public.%I for select to anon, authenticated '
      'using ((select public.membro_caixa()))', t, t);
    execute format('create policy "admin escreve %s" on public.%I for insert to anon, authenticated '
      'with check ((select public.admin_caixa()))', t, t);
    execute format('create policy "admin altera %s" on public.%I for update to anon, authenticated '
      'using ((select public.admin_caixa())) with check ((select public.admin_caixa()))', t, t);
    execute format('create policy "admin exclui %s" on public.%I for delete to anon, authenticated '
      'using ((select public.admin_caixa()))', t, t);
  end loop;
  foreach t in array array['materiais_loja','lista_faltas'] loop
    execute format('create policy "membro %s" on public.%I for all to anon, authenticated '
      'using ((select public.eh_membro_geral())) with check ((select public.eh_membro_geral()))', t, t);
  end loop;
end $$;
grant execute on all functions in schema public to anon, authenticated, service_role;
`);

const hoje = (await db.query(
  "select (now() at time zone 'America/Bahia')::date::text as hoje")).rows[0].hoje;

await db.exec(`
insert into public.profiles (id, nome, email) values
  ('${MAXIMO}','Chefe','chefe@exemplo.com'),
  ('${ADMIN}','Admin','admin@exemplo.com'),
  ('${FUNC}','Funcionario','func@exemplo.com'),
  ('${PENDENTE}','Pendente','pendente@exemplo.com');
insert into public.user_roles (user_id, role) values
  ('${MAXIMO}','admin'), ('${ADMIN}','admin'), ('${FUNC}','funcionario');
insert into public.identidade_admin_maximo (user_id) values ('${MAXIMO}');
insert into public.acessos_dispositivo (id, nome, status, papel, secret_hash, sessao_expira_em) values
  ('${APARELHO_FUNC}','Balcao','aprovado','funcionario','hash-aparelho-func', now() + interval '30 days'),
  ('${APARELHO_REVOGADO}','Velho','revogado',null,'hash-aparelho-revogado', null);
insert into public.categorias (id, nome, ordem) values ('${CATEGORIA}','Venda',1);
insert into public.config_taxas (id, taxa_debito, taxa_credito, dias_recebimento_debito, dias_recebimento_credito)
  values (true, 1.5, 3.5, 1, 30);
insert into public.config_taxas_bandeiras
  (bandeira, rotulo, taxa_debito, taxa_credito, taxa_credito_parcelado, dias_recebimento_debito, dias_recebimento_credito)
  values ('visa','Visa',1.2,3.0,4.0,1,30), ('cabal','Cabal',2.0,4.0,null,2,30);
insert into public.lancamentos (id, client_id, criado_por, data, tipo, valor, forma, descricao, categoria_id)
  values ('${LANC_ADMIN}', gen_random_uuid(), '${ADMIN}', '${hoje}', 'entrada', 100, 'pix', 'venda admin', '${CATEGORIA}'),
         ('${LANC_FUNC}', gen_random_uuid(), '${FUNC}', '${hoje}', 'entrada', 50, 'pix', 'venda func', '${CATEGORIA}');
insert into public.boletos (nome, material, valor, vencimento)
  values ('Cimento','Cimento', 500, '${hoje}');
insert into public.contas_receber (cliente, valor, vencimento)
  values ('Cliente A', 200, '${hoje}');
insert into public.contas_fixas_recorrentes (nome, valor, dia_vencimento)
  values ('Aluguel', 1000, 10);
insert into public.saldos_contas (nome, saldo) values ('Banco', 1000);
insert into public.materiais_loja (nome, secao, preco) values ('Cimento 50kg','geral', 35);
insert into public.lista_faltas (nome) values ('Tomada');
`);

// Migration aplicada duas vezes (idempotente) sobre dados existentes.
await db.exec(migration);
await db.exec(migration);
console.log('OK: migration A+B aplicada duas vezes sobre dados existentes.');

const um = async (sql, params) => (await db.query(sql, params)).rows[0];
const contar = async (tabela) => (await um(`select count(*)::int as n from public.${tabela}`)).n;

// Dados preservados + colunas novas preenchidas.
igual(await contar('lancamentos'), 2, 'lançamentos preservados');
igual(await contar('boletos'), 1, 'boletos preservados');
igual(Number((await um('select sum(valor) as s from public.lancamentos')).s), 150, 'total preservado');
ok((await um('select client_id is not null as v from public.boletos')).v, 'boleto antigo ganhou client_id');
igual((await um('select versao from public.boletos')).versao, 1, 'versao nasce 1');
console.log('OK: dados/totais preservados; client_id/versao preenchidos.');

// ---- Atores (equivalente ao JWT/cabeçalho que o PostgREST injeta) ----
async function como({ uid = '', device = '', turno = 'aberto', ip = null } = {}) {
  await db.exec('reset role');
  const claims = uid
    ? JSON.stringify({ role: 'authenticated', sub: uid })
    : JSON.stringify({ role: 'anon' });
  const headers = ip ? JSON.stringify({ 'x-forwarded-for': ip }) : '{}';
  await db.query(
    `select set_config('teste.uid', $1, false),
            set_config('teste.device_hash', $2, false),
            set_config('teste.turno', $3, false),
            set_config('request.jwt.claims', $4, false),
            set_config('request.headers', $5, false)`,
    [uid, device, turno, claims, headers]);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
}
async function comoBanco() {
  await db.exec('reset role');
  await db.query(
    `select set_config('teste.uid', '', false),
            set_config('teste.device_hash', '', false),
            set_config('request.jwt.claims', '', false),
            set_config('request.headers', '', false)`);
}
async function tentar(sql, params) {
  try {
    const r = await db.query(sql, params);
    return { ok: true, rows: r.rows, afetadas: r.affectedRows ?? r.rows.length };
  } catch (e) {
    return { ok: false, erro: String(e.message || e) };
  }
}
const visiveis = async (tabela) => {
  const r = await tentar(`select count(*)::int as n from public.${tabela}`);
  return r.ok ? r.rows[0].n : 0;
};

const ATORES_NEGADOS = [
  ['deslogado', {}],
  ['pendente sem papel', { uid: PENDENTE }],
  ['funcionario fora do turno', { uid: FUNC, turno: 'fechado' }],
  ['aparelho revogado', { device: 'hash-aparelho-revogado' }],
  ['aparelho funcionario fora do turno', { device: 'hash-aparelho-func', turno: 'fechado' }],
];

// A1: negados não leem nada da loja nem escrevem (linhas afetadas = 0).
for (const [nome, ator] of ATORES_NEGADOS) {
  await como(ator);
  for (const tabela of ['lancamentos', 'boletos', 'contas_receber',
    'contas_fixas_recorrentes', 'saldos_contas', 'config_taxas',
    'materiais_loja', 'lista_faltas']) {
    igual(await visiveis(tabela), 0, `${nome} não lê ${tabela}`);
  }
  const ins = await tentar(
    `insert into public.lancamentos (client_id, criado_por, data, tipo, valor, forma, descricao, categoria_id)
     values (gen_random_uuid(), $1, $2, 'entrada', 10, 'pix', 'invasao', $3)`,
    [ator.uid || APARELHO_FUNC, hoje, CATEGORIA]);
  ok(!ins.ok || ins.afetadas === 0, `${nome} não lança`);
  const upd = await tentar(
    `update public.lancamentos set valor = 1 where id = $1 returning id`, [LANC_ADMIN]);
  ok(!upd.ok || upd.rows.length === 0, `${nome} não altera lançamento`);
  const del = await tentar(
    `delete from public.lancamentos where id = $1 returning id`, [LANC_ADMIN]);
  ok(!del.ok || del.rows.length === 0, `${nome} não exclui lançamento`);
  const rpcBoleto = await tentar(
    `select public.criar_boletos_idempotente($1::jsonb)`,
    [JSON.stringify([{ client_id: '99999999-9999-4999-8999-999999999999', nome: 'X', material: 'X', valor: 1, vencimento: hoje }])]);
  ok(!rpcBoleto.ok, `${nome} não cria boleto via RPC`);
  const rpcConta = await tentar(
    `select public.criar_conta_receber_idempotente(gen_random_uuid(), 'X', '', 1, $1)`, [hoje]);
  ok(!rpcConta.ok, `${nome} não cria conta a receber via RPC`);
  const rpcTaxas = await tentar(
    `select public.salvar_taxas_atomico('{"taxa_debito":1,"taxa_credito":1,"dias_recebimento_debito":1,"dias_recebimento_credito":30}'::jsonb, '[]'::jsonb)`);
  ok(!rpcTaxas.ok, `${nome} não altera taxas via RPC`);
}
console.log('OK A1: deslogado/pendente/revogado/fora do turno negados em leitura, escrita e RPC.');

// A1: funcionário no turno lê/lança o seu, não vê Financeiro/boletos,
// não altera lançamento alheio nem taxas.
await como({ uid: FUNC });
ok((await visiveis('lancamentos')) >= 2, 'funcionário no turno vê lançamentos');
igual(await visiveis('boletos'), 0, 'funcionário não vê boletos');
igual(await visiveis('contas_receber'), 0, 'funcionário não vê contas a receber');
igual(await visiveis('saldos_contas'), 0, 'funcionário não vê saldos');
ok((await visiveis('materiais_loja')) >= 1, 'funcionário no turno vê Materiais');
const updAlheio = await tentar(
  `update public.lancamentos set valor = 1 where id = $1 returning id`, [LANC_ADMIN]);
ok(!updAlheio.ok || updAlheio.rows.length === 0, 'funcionário não altera lançamento do admin');
const rpcContaFunc = await tentar(
  `select public.criar_conta_receber_idempotente(gen_random_uuid(), 'X', '', 1, $1)`, [hoje]);
ok(!rpcContaFunc.ok, 'funcionário não cria conta a receber');
console.log('OK A1: funcionário no turno limitado ao caixa/Materiais.');

// A1: aparelho aprovado no turno equivale a funcionário.
await como({ device: 'hash-aparelho-func' });
ok((await visiveis('lancamentos')) >= 2, 'aparelho aprovado vê lançamentos');
igual(await visiveis('boletos'), 0, 'aparelho não vê boletos');
igual(await visiveis('contas_receber'), 0, 'aparelho não vê Financeiro');
console.log('OK A1: aparelho aprovado sem PIN limitado; nunca máximo.');

// A1: admin comum vê Financeiro, não vê boletos nem cria boleto.
await como({ uid: ADMIN });
ok((await visiveis('contas_receber')) >= 1, 'admin comum vê contas a receber');
ok((await visiveis('saldos_contas')) >= 1, 'admin comum vê saldos');
igual(await visiveis('boletos'), 0, 'admin comum NÃO vê boletos');
const boletoAdmin = await tentar(
  `select public.criar_boletos_idempotente($1::jsonb)`,
  [JSON.stringify([{ client_id: '88888888-8888-4888-8888-888888888888', nome: 'X', material: 'X', valor: 1, vencimento: hoje }])]);
ok(!boletoAdmin.ok, 'admin comum não cria boleto via RPC');
const updBoletoAdmin = await tentar(
  `update public.boletos set valor = 1 returning id`);
ok(!updBoletoAdmin.ok || updBoletoAdmin.rows.length === 0, 'admin comum não altera boleto direto');
console.log('OK A1: admin comum sem boletos; Financeiro liberado.');

// A1: admin máximo vê e altera boletos.
await como({ uid: MAXIMO });
igual(await visiveis('boletos'), 1, 'admin máximo vê boletos');
console.log('OK A1: admin máximo vê boletos.');

// ---- A2: DAV forjável fechado ----
await como({ uid: ADMIN });
const forja = await tentar(
  `insert into public.lancamentos (client_id, criado_por, data, tipo, valor, forma, descricao, categoria_id,
     horario_venda, horario_venda_origem, horario_venda_confianca, horario_venda_referencia)
   values (gen_random_uuid(), $1, $2, 'entrada', 10, 'pix', 'forja dav', $3,
     ($2::date + time '03:00') at time zone 'America/Bahia', 'dav', 'alta', 'dav:123')
   returning horario_venda_origem, horario_venda_referencia`,
  [ADMIN, hoje, CATEGORIA]);
ok(forja.ok, 'lançamento comum continua aceito');
igual(forja.rows[0].horario_venda_origem, 'registro', 'origem dav forjada vira registro do servidor');
igual(forja.rows[0].horario_venda_referencia, 'lancamento-no-ato', 'referência forjada descartada');
const forjaAntiga = await tentar(
  `insert into public.lancamentos (client_id, criado_por, data, tipo, valor, forma, descricao, categoria_id,
     horario_venda, horario_venda_origem, horario_venda_confianca, horario_venda_referencia)
   values (gen_random_uuid(), $1, $2::date - 3, 'entrada', 10, 'pix', 'forja antiga', $3,
     (($2::date - 3) + time '03:00') at time zone 'America/Bahia', 'registro', 'alta', 'x')
   returning horario_venda, horario_venda_origem`,
  [ADMIN, hoje, CATEGORIA]);
igual(forjaAntiga.rows[0].horario_venda, null, 'registro retroativo forjado é limpo');
igual(forjaAntiga.rows[0].horario_venda_origem, null, 'origem retroativa limpa');
// Pareamento administrativo (sessão SQL direta) continua funcionando.
await comoBanco();
const pareado = await tentar(
  `update public.lancamentos set
     horario_venda = ($2::date + time '09:30') at time zone 'America/Bahia',
     horario_venda_origem = 'dav', horario_venda_confianca = 'alta',
     horario_venda_referencia = 'dav:0001'
   where id = $1 returning horario_venda_origem`,
  [LANC_ADMIN, hoje]);
ok(pareado.ok && pareado.rows[0].horario_venda_origem === 'dav',
  'pareamento DAV administrativo preservado');
// Edição comum não apaga nem troca o pareamento (sem mudar valor/data).
await como({ uid: ADMIN });
const edicaoComum = await tentar(
  `update public.lancamentos set descricao = 'descricao editada',
     horario_venda_origem = 'registro' where id = $1
   returning horario_venda_origem, horario_venda_referencia`, [LANC_ADMIN]);
igual(edicaoComum.rows[0].horario_venda_origem, 'dav', 'edição comum preserva DAV');
igual(edicaoComum.rows[0].horario_venda_referencia, 'dav:0001', 'referência DAV preservada');
console.log('OK A2: cliente não forja DAV/registro; pareamento administrativo intacto.');

// ---- A3: cartão no servidor ----
await como({ uid: ADMIN });
const cartao = async (campos) => tentar(
  `insert into public.lancamentos (client_id, criado_por, data, tipo, valor, forma,
     bandeira, taxa_manual, taxa_desconto_valor, taxa_percentual, valor_liquido,
     data_recebimento, parcelas, descricao, categoria_id)
   values (gen_random_uuid(), $1, $2, 'entrada', $3, $4, $5, $6, $7, $8, $9, $10, $11, 'cartao', $12)
   returning taxa_percentual, taxa_desconto_valor, valor_liquido, data_recebimento, parcelas`,
  [ADMIN, hoje, campos.valor ?? 100, campos.forma ?? 'credito',
   campos.bandeira ?? 'visa', campos.manual ?? false,
   campos.desconto ?? null, campos.taxa ?? null, campos.liquido ?? null,
   campos.recebimento ?? null, campos.parcelas ?? 1, CATEGORIA]);

let r = await cartao({ bandeira: 'inventada' });
ok(!r.ok && /não cadastrada/.test(r.erro), 'bandeira inventada recusada');
r = await cartao({ bandeira: 'cabal', forma: 'debito', parcelas: null });
ok(r.ok, 'bandeira criada pela loja (cabal) aceita');
igual(Number(r.rows[0].taxa_percentual), 2, 'taxa da bandeira aplicada');
r = await cartao({ desconto: 150, manual: true });
ok(!r.ok && /Desconto manual inválido/.test(r.erro), 'desconto acima do valor recusado');
r = await cartao({ desconto: -1, manual: true });
ok(!r.ok, 'desconto negativo recusado');
r = await cartao({ taxa: 99, liquido: 1, recebimento: '2030-01-01' });
ok(r.ok, 'venda comum aceita');
igual(Number(r.rows[0].taxa_percentual), 3, 'taxa avulsa via API descartada; vale a configurada');
igual(Number(r.rows[0].valor_liquido), 97, 'líquido derivado, não o enviado');
ok(String(r.rows[0].data_recebimento).slice(0, 10) !== '2030-01-01',
  'data de recebimento derivada da regra no insert');
r = await cartao({ desconto: 2.5, manual: true });
igual(Number(r.rows[0].valor_liquido), 97.5, 'desconto manual real manda no líquido');
igual(Number(r.rows[0].taxa_percentual), 2.5, 'percentual equivalente derivado');
r = await cartao({ parcelas: 25 });
ok(!r.ok && /Parcelas/.test(r.erro), 'parcelas acima de 24 recusadas');
r = await cartao({ forma: 'debito', parcelas: 3 });
ok(r.ok && r.rows[0].parcelas === null, 'débito não guarda parcelas');
// Funcionário não move data de recebimento; admin move dentro da janela.
const vendaCartao = (await um(
  `select id, versao, data_recebimento from public.lancamentos
   where descricao = 'cartao' and forma = 'credito' order by criado_em desc limit 1`));
await como({ uid: FUNC });
r = await tentar(
  `update public.lancamentos set data_recebimento = $2::date + 10 where id = $1 returning id`,
  [vendaCartao.id, hoje]);
ok(!r.ok || r.rows.length === 0, 'funcionário não move recebimento de venda alheia/admin');
await como({ uid: ADMIN });
r = await tentar(
  `update public.lancamentos set data_recebimento = $2::date + 10 where id = $1
   returning data_recebimento`, [vendaCartao.id, hoje]);
ok(r.ok, 'admin ajusta data de recebimento');
r = await tentar(
  `update public.lancamentos set data_recebimento = $2::date + 500 where id = $1 returning id`,
  [vendaCartao.id, hoje]);
ok(!r.ok && /Data de recebimento inválida/.test(r.erro), 'data absurda recusada mesmo para admin');
console.log('OK A3: bandeira/desconto/taxa/líquido/data validados e derivados no servidor.');

// ---- A4: idempotência boletos/contas/saldos ----
await como({ uid: MAXIMO });
const chaveBoleto = '77777777-7777-4777-8777-777777777777';
const linhasBoleto = JSON.stringify([
  { client_id: chaveBoleto, nome: 'Areia', material: 'Areia', grupo_id: null,
    parcela_numero: null, parcela_total: null, fornecedor: '', categoria: '',
    valor: 300, vencimento: hoje, pago_em: null, observacao: '' },
]);
const b1 = await tentar('select public.criar_boletos_idempotente($1::jsonb) as id', [linhasBoleto]);
const b2 = await tentar('select public.criar_boletos_idempotente($1::jsonb) as id', [linhasBoleto]);
ok(b1.ok && b2.ok, 'criação e repetição de boleto aceitas');
igual(b1.rows[0].id, b2.rows[0].id, 'repetição devolve o boleto original');
await comoBanco();
igual((await um('select count(*)::int as n from public.boletos where client_id = $1', [chaveBoleto])).n,
  1, 'boleto não duplicou');
await como({ uid: MAXIMO });
const b3 = await tentar('select public.criar_boletos_idempotente($1::jsonb) as id',
  [JSON.stringify([{ client_id: chaveBoleto, nome: 'Areia', material: 'Areia', valor: 999, vencimento: hoje }])]);
ok(!b3.ok && /dados diferentes/.test(b3.erro), 'mesma chave com dados diferentes recusa');

await como({ uid: ADMIN });
for (const [nome, sql, params] of [
  ['conta a receber',
    'select public.criar_conta_receber_idempotente($1, $2, $3, $4, $5) as id',
    ['66666666-6666-4666-8666-666666666666', 'Cliente B', '', 150, hoje]],
  ['conta fixa',
    'select public.criar_conta_fixa_idempotente($1, $2, $3, $4, $5, $6) as id',
    ['55555555-5555-4555-8555-555555555555', 'Energia', '', '', 400, 15]],
  ['saldo',
    'select public.criar_saldo_conta_idempotente($1, $2, $3) as id',
    ['44444444-4444-4444-8444-444444444444', 'Caixa banco', 2000]],
]) {
  const primeira = await tentar(sql, params);
  const repetida = await tentar(sql, params);
  ok(primeira.ok && repetida.ok, `${nome}: criação e repetição aceitas`);
  igual(primeira.rows[0].id, repetida.rows[0].id, `${nome}: repetição devolve original`);
}
console.log('OK A4: repetir cadastro não duplica boleto/conta fixa/receber/saldo.');

// ---- A5: conflito de edição simultânea ----
await comoBanco();
const boleto = await um('select id, versao from public.boletos where client_id = $1', [chaveBoleto]);
const conta = await um(
  "select id, versao from public.contas_receber where cliente = 'Cliente B'");
const lanc = await um('select versao from public.lancamentos where id = $1', [LANC_FUNC]);

await como({ uid: MAXIMO });
r = await tentar(
  `select public.atualizar_boleto_conflito($1, $2, 'Areia', 'Areia', null, null, null,
     '', '', 310, $3, null, '')`,
  [boleto.id, boleto.versao, hoje]);
ok(r.ok, 'edição com versão certa salva');
r = await tentar(
  `select public.atualizar_boleto_conflito($1, $2, 'Areia', 'Areia', null, null, null,
     '', '', 320, $3, null, '')`,
  [boleto.id, boleto.versao, hoje]);
ok(!r.ok && /Conflito de edição/.test(r.erro), 'edição com versão velha recusa (boleto)');
await comoBanco();
igual(Number((await um('select valor from public.boletos where id = $1', [boleto.id])).valor),
  310, 'valor da primeira edição preservado');

await como({ uid: ADMIN });
r = await tentar(
  `select public.definir_recebimento_conta_conflito($1, $2, $3, 'pix')`,
  [conta.id, conta.versao, hoje]);
ok(r.ok, 'baixa com versão certa salva');
r = await tentar(
  `select public.definir_recebimento_conta_conflito($1, $2, $3, 'pix')`,
  [conta.id, conta.versao, hoje]);
ok(r.ok, 'repetir a mesma baixa é sucesso idempotente');
r = await tentar(
  `select public.definir_recebimento_conta_conflito($1, $2, null, null)`,
  [conta.id, conta.versao]);
ok(!r.ok && /Conflito de edição/.test(r.erro), 'reabrir com versão velha recusa');

await como({ uid: FUNC });
r = await tentar(
  `update public.lancamentos set descricao = 'editado 1' where id = $1 and versao = $2 returning versao`,
  [LANC_FUNC, lanc.versao]);
ok(r.ok && r.rows.length === 1, 'update direto com versão certa afeta 1 linha');
r = await tentar(
  `update public.lancamentos set descricao = 'editado 2' where id = $1 and versao = $2 returning versao`,
  [LANC_FUNC, lanc.versao]);
ok(r.ok && r.rows.length === 0, 'update direto com versão velha afeta 0 linhas');
console.log('OK A5: edição simultânea vira conflito visível, sem perda silenciosa.');

// ---- B1: rate limit por origem na solicitação de aparelho ----
const hashSolicitacao = (n) => String(n).padStart(64, '0');
await como({ ip: '203.0.113.10' });
let criadas = 0;
for (let i = 1; i <= 6; i += 1) {
  const s = await tentar(
    'select * from public.solicitar_acesso_dispositivo($1, $2)',
    [`Pessoa ${i}`, hashSolicitacao(i)]);
  if (s.ok) criadas += 1;
  else ok(/Muitas solicitações/.test(s.erro), 'excesso por origem recusado com mensagem');
}
igual(criadas, 5, 'no máximo 5 solicitações novas por origem/hora');
await como({ ip: '203.0.113.11' });
r = await tentar('select * from public.solicitar_acesso_dispositivo($1, $2)',
  ['Outra Pessoa', hashSolicitacao(99)]);
ok(r.ok, 'outra origem não é bloqueada pela primeira');
await comoBanco();
const pendente = await um(
  "select expira_em, origem_hash from public.acessos_dispositivo where nome = 'Pessoa 1'");
ok(pendente.origem_hash && pendente.origem_hash.length === 64
   && !pendente.origem_hash.includes('203.0.113'),
  'origem guardada só como hash, sem IP em claro');
const horas = (new Date(pendente.expira_em) - Date.now()) / 3_600_000;
ok(horas > 47 && horas <= 48.1, 'pendente expira em 48h');
console.log('OK B1: limite por origem, teto de pendentes e expiração curta.');

await comoBanco();
console.log(`OK: Pacotes A+B validados em PostgreSQL local (${verificacoes} verificações).`);
await db.close();
