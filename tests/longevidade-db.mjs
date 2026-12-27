import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/202612211900_longevidade_aparelhos.sql', import.meta.url),
  'utf8',
);
const db = new PGlite();
let verificacoes = 0;
const ok = (cond, msg) => { verificacoes += 1; assert.ok(cond, msg); };

await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid $$;
create type public.app_role as enum ('admin', 'funcionario');
create table public.acessos_dispositivo (
  id uuid primary key, nome text, status text, papel public.app_role,
  expira_em timestamptz, sessao_expira_em timestamptz,
  aprovado_por uuid, aprovado_em timestamptz, revogado_em timestamptz
);
create table public.auditoria_teste (acao text, resumo text);
create function public.eh_admin_geral() returns boolean language sql stable as $$
  select coalesce(current_setting('teste.admin', true), 'true') = 'true' $$;
create function public.admins_validos() returns integer language sql stable as $$ select 2 $$;
create function public.dispositivo_atual_id() returns uuid language sql stable as $$ select null::uuid $$;
create function public.marcar_ja_teve_admin() returns void language plpgsql as $$ begin end $$;
create function public.auditoria_registrar(
  p_acao text, p_entidade text, p_entidade_id text, p_resumo text,
  p_detalhes jsonb default '{}'::jsonb, p_ator_id uuid default null,
  p_ator_nome text default null, p_ator_tipo text default null
) returns void language plpgsql as $$
begin insert into public.auditoria_teste values (p_acao, p_resumo); end $$;
insert into public.acessos_dispositivo values
 ('11111111-1111-4111-8111-111111111111','Perto','aprovado','funcionario',null,now()+interval '3 days',null,null,null),
 ('22222222-2222-4222-8222-222222222222','Longe','aprovado','funcionario',null,now()+interval '20 days',null,null,null),
 ('33333333-3333-4333-8333-333333333333','Vencido','expirado','admin',null,now()-interval '1 day',null,null,null);
`);

// Idempotente: aplicar duas vezes não muda dados nem quebra grants.
await db.exec(migration);
await db.exec(migration);

const antes = (await db.query(
  "select sessao_expira_em from public.acessos_dispositivo where nome='Perto'",
)).rows[0].sessao_expira_em;
await db.query("select public.decidir_acesso_dispositivo('11111111-1111-4111-8111-111111111111','renovar',null)");
const depois = (await db.query(
  "select papel, sessao_expira_em from public.acessos_dispositivo where nome='Perto'",
)).rows[0];
ok(depois.papel === 'funcionario', 'renovação preserva papel');
ok(Math.abs((new Date(depois.sessao_expira_em) - new Date(antes)) - 30 * 86400000) < 1000,
  'renovação estende 30 dias a partir do vencimento atual');
ok((await db.query("select count(*)::int n from public.auditoria_teste where acao='acesso_renovado'")).rows[0].n === 1,
  'renovação gera auditoria');

for (const [id, msg] of [
  ['22222222-2222-4222-8222-222222222222', 'cedo demais é recusado'],
  ['33333333-3333-4333-8333-333333333333', 'vencido não renova'],
]) {
  let recusou = false;
  try {
    await db.query('select public.decidir_acesso_dispositivo($1,$2,null)', [id, 'renovar']);
  } catch { recusou = true; }
  ok(recusou, msg);
}

await db.exec("select set_config('teste.admin','false',false)");
let recusouNaoAdmin = false;
try {
  await db.query("select public.decidir_acesso_dispositivo('11111111-1111-4111-8111-111111111111','renovar',null)");
} catch { recusouNaoAdmin = true; }
ok(recusouNaoAdmin, 'não administrador não renova');

console.log(`longevidade-db: ${verificacoes} verificações aprovadas`);
