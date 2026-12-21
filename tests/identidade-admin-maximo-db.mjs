// Fixture PostgreSQL local (PGlite): NÃO usa credenciais nem produção.
// Valida a migration P0 202612211600: máximo por UUID imutável, fim da
// auto-confirmação de e-mail e revogação do próprio aparelho com reuso negado.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/202612211600_identidade_admin_maximo_uuid.sql', import.meta.url),
  'utf8',
);

const MAXIMO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADMIN_COMUM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FUNCIONARIO = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MESMO_EMAIL = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NOVO = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const APARELHO = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const APARELHO_VENCIDO = '99999999-9999-4999-8999-999999999999';

async function base({ candidatos = 1 } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (
      id uuid primary key, email text,
      email_confirmed_at timestamptz, confirmation_token text,
      confirmation_sent_at timestamptz
    );
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('teste.uid', true), '')::uuid $$;
    create type public.app_role as enum ('admin', 'funcionario');
    create table public.profiles (
      id uuid primary key, nome text, email text, nome_alterado_em timestamptz
    );
    create table public.user_roles (user_id uuid primary key, role public.app_role);
    create table public.acessos_dispositivo (
      id uuid primary key, nome text, status text, papel public.app_role,
      secret_hash text, sessao_expira_em timestamptz, expira_em timestamptz,
      revogado_em timestamptz, nome_alterado_em timestamptz
    );
    create function public.has_role(p_user uuid, p_role public.app_role)
    returns boolean language sql stable as $$
      select exists (select 1 from public.user_roles
                      where user_id = p_user and role = p_role) $$;
    create function public.dispositivo_secret_hash() returns text language sql stable as $$
      select nullif(current_setting('teste.device_hash', true), '') $$;
    -- Réplica fiel da regra de produção (202612160910): só aparelho aprovado,
    -- não vencido, com o hash exato do segredo e sem JWT de e-mail.
    create function public.dispositivo_atual_id() returns uuid language sql stable as $$
      select case when auth.uid() is not null then null else (
        select id from public.acessos_dispositivo
        where secret_hash = public.dispositivo_secret_hash()
          and status = 'aprovado'
          and (sessao_expira_em is null or sessao_expira_em > now())
        limit 1) end $$;
    create function public.dispositivo_admin() returns boolean language sql stable as $$
      select false $$;
    create function public.admins_validos() returns integer language sql stable as $$
      select (select count(*)::integer from public.user_roles where role = 'admin')
           + (select count(*)::integer from public.acessos_dispositivo
               where status = 'aprovado' and papel = 'admin'
                 and (sessao_expira_em is null or sessao_expira_em > now())) $$;
    create function public.marcar_ja_teve_admin() returns void language plpgsql as $$
      begin return; end; $$;
    -- Regra ANTIGA vigente em produção: máximo reconhecido por e-mail
    -- (aqui fictício). A migration deve semear o UUID a partir dela uma vez.
    create function public.normalizar_email_admin(p_email text) returns text
    language sql immutable as $$ select lower(btrim(coalesce(p_email, ''))) $$;
    create function public.eh_usuario_conta_loja(p_user uuid)
    returns boolean language sql stable security definer set search_path = public as $$
      select coalesce(
        exists (select 1 from auth.users u where u.id = p_user
                 and public.normalizar_email_admin(u.email) = 'loja@exemplo.com')
        or exists (select 1 from public.profiles p where p.id = p_user
                 and public.normalizar_email_admin(p.email) = 'loja@exemplo.com'),
        false) $$;
    -- Trigger antigo de auto-confirmação, para provar que a migration o remove.
    create function public.confirmar_email_automatico() returns trigger
    language plpgsql security definer set search_path = '' as $$
    begin
      if new.email_confirmed_at is null then new.email_confirmed_at := now(); end if;
      return new;
    end; $$;
    create trigger confirmar_email_automatico
      before insert on auth.users
      for each row execute function public.confirmar_email_automatico();
  `);
  const emailLoja = candidatos >= 1 ? 'loja@exemplo.com' : 'outra@exemplo.com';
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${MAXIMO}', '${emailLoja}', now()),
      ('${ADMIN_COMUM}', 'admin-comum@exemplo.com', now()),
      ('${FUNCIONARIO}', 'funcionario@exemplo.com', now());
    insert into public.profiles (id, nome, email) values
      ('${MAXIMO}', 'Ionilson', '${emailLoja}'),
      ('${ADMIN_COMUM}', 'Isaias', 'admin-comum@exemplo.com'),
      ('${FUNCIONARIO}', 'Funcionario', 'funcionario@exemplo.com');
    insert into public.user_roles (user_id, role) values
      ('${MAXIMO}', 'admin'), ('${ADMIN_COMUM}', 'admin'),
      ('${FUNCIONARIO}', 'funcionario');
  `);
  if (candidatos >= 2) {
    await db.exec(`
      insert into auth.users (id, email, email_confirmed_at)
      values ('${MESMO_EMAIL}', 'loja@exemplo.com', now());
      insert into public.profiles (id, nome, email)
      values ('${MESMO_EMAIL}', 'Clone', 'loja@exemplo.com');
    `);
  }
  return db;
}

const um = async (db, sql, params) => (await db.query(sql, params)).rows[0];

// ===== Caminho feliz: exatamente um candidato pela regra antiga =====
{
  const db = await base();
  await db.exec(migration);

  const identidade = await um(db, 'select user_id, origem from public.identidade_admin_maximo');
  assert.equal(identidade.user_id, MAXIMO);
  assert.equal(identidade.origem, 'regra_antiga_email');
  console.log('OK: UUID do máximo semeado uma vez a partir da regra antiga.');

  // UUID certo x errado; admin comum não é máximo; deslogado não é máximo.
  assert.equal((await um(db, 'select public.eh_usuario_conta_loja($1) as v', [MAXIMO])).v, true);
  assert.equal((await um(db, 'select public.eh_usuario_conta_loja($1) as v', [ADMIN_COMUM])).v, false);
  assert.equal((await um(db, 'select public.eh_usuario_admin_maximo($1) as v', [FUNCIONARIO])).v, false);
  assert.equal((await um(db, 'select public.eh_usuario_conta_loja(null) as v')).v, false);
  await db.exec(`select set_config('teste.uid', '${MAXIMO}', false)`);
  assert.equal((await um(db, 'select public.eh_admin_maximo() as v')).v, true);
  await db.exec(`select set_config('teste.uid', '${ADMIN_COMUM}', false)`);
  assert.equal((await um(db, 'select public.eh_admin_maximo() as v')).v, false);
  assert.equal((await um(db, 'select public.eh_admin_geral() as v')).v, true, 'admin comum continua admin geral');
  await db.exec(`select set_config('teste.uid', '${FUNCIONARIO}', false)`);
  assert.equal((await um(db, 'select public.eh_admin_geral() as v')).v, false);
  await db.exec(`select set_config('teste.uid', '', false)`);
  assert.equal((await um(db, 'select public.eh_admin_maximo() as v')).v, false, 'deslogado negado');
  assert.equal((await um(db, 'select public.eh_admin_geral() as v')).v, false);
  console.log('OK: máximo só pelo UUID; admin comum preservado; deslogado negado.');

  // Mesmo e-mail, UUID diferente: negado. Trocar e-mail do máximo: continua.
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at)
    values ('${MESMO_EMAIL}', 'loja@exemplo.com', now());
    insert into public.profiles (id, nome, email)
    values ('${MESMO_EMAIL}', 'Clone', 'loja@exemplo.com');
    update auth.users set email = 'trocado@exemplo.com' where id = '${MAXIMO}';
    update public.profiles set email = 'trocado@exemplo.com' where id = '${MAXIMO}';
  `);
  assert.equal((await um(db, 'select public.eh_usuario_conta_loja($1) as v', [MESMO_EMAIL])).v, false,
    'mesmo e-mail com UUID diferente não vira máximo');
  assert.equal((await um(db, 'select public.eh_usuario_conta_loja($1) as v', [MAXIMO])).v, true,
    'trocar o e-mail não retira o máximo');
  console.log('OK: e-mail não concede nem retira poder máximo.');

  // Tabela protegida: sem grant para anon/authenticated, RLS sem policies.
  for (const papel of ['anon', 'authenticated']) {
    for (const privilegio of ['select', 'insert', 'update', 'delete']) {
      const r = await um(db,
        'select has_table_privilege($1, $2, $3) as v',
        [papel, 'public.identidade_admin_maximo', privilegio]);
      assert.equal(r.v, false, `${papel} sem ${privilegio} na identidade`);
    }
  }
  assert.equal((await um(db,
    "select has_table_privilege('service_role', 'public.identidade_admin_maximo', 'select') as v")).v, true);
  assert.equal((await um(db,
    "select relrowsecurity as v from pg_class where relname = 'identidade_admin_maximo'")).v, true);
  assert.equal((await um(db,
    "select count(*)::int as v from pg_policies where tablename = 'identidade_admin_maximo'")).v, 0);
  // Imutável: nem update nem delete.
  await assert.rejects(db.exec(`update public.identidade_admin_maximo set user_id = '${ADMIN_COMUM}'`), /imutável/);
  await assert.rejects(db.exec('delete from public.identidade_admin_maximo'), /imutável/);
  console.log('OK: tabela da identidade protegida e imutável.');

  // Proteções pelo UUID: admin comum não rebaixa/remove o máximo.
  await db.exec(`select set_config('teste.uid', '${ADMIN_COMUM}', false)`);
  await assert.rejects(db.query('select public.definir_papel($1, $2)', [MAXIMO, 'funcionario']), /máximo/);
  await assert.rejects(db.query('select public.definir_papel($1, null)', [MAXIMO]), /máximo/);
  await assert.rejects(
    db.exec(`update public.user_roles set role = 'funcionario' where user_id = '${MAXIMO}'`),
    /máximo/);
  await assert.rejects(
    db.exec(`delete from public.user_roles where user_id = '${MAXIMO}'`), /máximo/);
  // Nome do máximo: terceiro não troca; ele mesmo pode.
  await assert.rejects(
    db.query('select public.alterar_nome_usuario($1, $2, $3)', [MAXIMO, 'Outro', 'email']),
    /não pode ser alterado/);
  await db.exec(`select set_config('teste.uid', '${MAXIMO}', false)`);
  await db.query('select public.alterar_nome_usuario($1, $2, $3)', [MAXIMO, 'Ionilson', 'email']);
  console.log('OK: papel e nome do máximo protegidos pelo UUID.');

  // Cadastro novo NÃO nasce confirmado; trigger/funções antigas sumiram;
  // contas existentes não foram alteradas.
  await db.exec(`insert into auth.users (id, email) values ('${NOVO}', 'novo@exemplo.com')`);
  assert.equal((await um(db, 'select email_confirmed_at from auth.users where id = $1', [NOVO]))
    .email_confirmed_at, null, 'signup novo não é auto-confirmado');
  assert.notEqual((await um(db, 'select email_confirmed_at from auth.users where id = $1', [MAXIMO]))
    .email_confirmed_at, null, 'conta existente continua confirmada');
  assert.equal((await um(db,
    "select count(*)::int as v from pg_trigger where tgname = 'confirmar_email_automatico'")).v, 0);
  assert.equal((await um(db,
    `select count(*)::int as v from pg_proc
      where proname in ('confirmar_email_automatico', 'normalizar_email_admin')`)).v, 0);
  console.log('OK: sem auto-confirmação de e-mail; contas existentes intactas.');

  // Aparelho: revogar o próprio e reuso negado por status/hash/expiração.
  await db.exec(`
    insert into public.acessos_dispositivo (id, nome, status, papel, secret_hash, sessao_expira_em)
    values ('${APARELHO}', 'Balcao', 'aprovado', 'funcionario', 'hash-ativo', now() + interval '30 days'),
           ('${APARELHO_VENCIDO}', 'Velho', 'aprovado', 'funcionario', 'hash-vencido', now() - interval '1 day');
    select set_config('teste.uid', '', false);
    select set_config('teste.device_hash', 'hash-ativo', false);
  `);
  assert.equal((await um(db, 'select public.dispositivo_atual_id() as v')).v, APARELHO);
  assert.equal((await um(db, 'select public.revogar_proprio_dispositivo() as v')).v, true,
    'revogação confirma true');
  const revogado = await um(db,
    'select status, papel, sessao_expira_em from public.acessos_dispositivo where id = $1', [APARELHO]);
  assert.equal(revogado.status, 'revogado');
  assert.equal(revogado.papel, null);
  assert.equal(revogado.sessao_expira_em, null);
  assert.equal((await um(db, 'select public.dispositivo_atual_id() as v')).v, null,
    'segredo revogado não volta a valer');
  assert.equal((await um(db, 'select public.revogar_proprio_dispositivo() as v')).v, false,
    'segunda revogação não finge sucesso');
  await db.exec(`select set_config('teste.device_hash', 'hash-errado', false)`);
  assert.equal((await um(db, 'select public.dispositivo_atual_id() as v')).v, null, 'hash errado negado');
  assert.equal((await um(db, 'select public.revogar_proprio_dispositivo() as v')).v, false);
  await db.exec(`select set_config('teste.device_hash', 'hash-vencido', false)`);
  assert.equal((await um(db, 'select public.dispositivo_atual_id() as v')).v, null, 'vencido negado');
  console.log('OK: logout revoga no servidor e o reuso é negado.');

  // Idempotente: reaplicar mantém o UUID mesmo com e-mail trocado.
  await db.exec(migration);
  assert.equal((await um(db, 'select user_id from public.identidade_admin_maximo')).user_id, MAXIMO);
  assert.equal((await um(db, 'select count(*)::int as v from public.identidade_admin_maximo')).v, 1);
  console.log('OK: migration idempotente.');
  await db.close();
}

// ===== Zero candidatos: aborta sem conceder e sem quebrar a regra antiga =====
{
  const db = await base({ candidatos: 0 });
  await assert.rejects(db.exec(migration), /exatamente 1/);
  await db.exec('rollback');
  assert.equal((await um(db,
    "select to_regclass('public.identidade_admin_maximo') as v")).v, null,
    'aborto não deixa resíduo');
  assert.equal((await um(db, 'select public.eh_usuario_conta_loja($1) as v', [MAXIMO])).v, false,
    'regra antiga continua vigente após aborto');
  console.log('OK: zero candidatos aborta com segurança.');
  await db.close();
}

// ===== Múltiplos candidatos: aborta sem escolher ninguém =====
{
  const db = await base({ candidatos: 2 });
  await assert.rejects(db.exec(migration), /exatamente 1/);
  await db.exec('rollback');
  assert.equal((await um(db,
    "select to_regclass('public.identidade_admin_maximo') as v")).v, null);
  console.log('OK: múltiplos candidatos aborta sem conceder a ninguém.');
  await db.close();
}

// ===== Bootstrap manual em ambiente novo (UUID fora do repo) =====
{
  const db = await base({ candidatos: 0 });
  await db.exec(`select set_config('app.admin_maximo_uuid', '${ADMIN_COMUM}', false)`);
  await db.exec(migration);
  const identidade = await um(db, 'select user_id, origem from public.identidade_admin_maximo');
  assert.equal(identidade.user_id, ADMIN_COMUM);
  assert.equal(identidade.origem, 'bootstrap_manual');
  console.log('OK: bootstrap manual do UUID em ambiente novo.');
  await db.close();
}

// ===== Bootstrap inválido: aborta =====
{
  const db = await base({ candidatos: 0 });
  await db.exec(`select set_config('app.admin_maximo_uuid', '${NOVO}', false)`);
  await assert.rejects(db.exec(migration), /Bootstrap/);
  await db.exec('rollback');
  console.log('OK: bootstrap com UUID inexistente aborta.');
  await db.close();
}

console.log('OK: identidade do administrador máximo por UUID validada.');
