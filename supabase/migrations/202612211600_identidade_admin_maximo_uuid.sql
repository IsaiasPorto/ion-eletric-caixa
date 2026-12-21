-- P0 (2026-12-21): administrador máximo por UUID imutável + fim da
-- auto-confirmação de e-mail + revogação do próprio aparelho reforçada.
--
-- Desenho:
-- * A identidade do administrador máximo (conta da loja / Ionilson) deixa de
--   ser reconhecida por e-mail (auth.users.email ou profiles.email) e passa
--   a ser o UUID gravado uma única vez em public.identidade_admin_maximo.
--   Trocar o e-mail da conta, cadastrar outra conta com o mesmo e-mail ou
--   editar profiles.email NÃO concede nem retira o poder máximo.
-- * Semeadura: se a tabela já tiver a linha (reaplicação idempotente ou
--   bootstrap manual em ambiente novo), ela é mantida como está. Se estiver
--   vazia, a migration procura candidatos pela regra ANTIGA ainda vigente
--   no banco (eh_usuario_conta_loja atual) entre auth.users e profiles.
--   Exatamente um candidato -> grava esse UUID. Zero ou vários -> ABORTA a
--   transação inteira sem conceder nada a ninguém e sem quebrar a regra
--   antiga (Ionilson continua máximo pela regra de e-mail até a correção
--   ser aplicada com o banco em estado íntegro).
-- * Ambiente novo/staging (sem a conta real): crie a conta da loja, confirme
--   o e-mail dela e aplique esta migration na MESMA sessão SQL em que o
--   operador informou o UUID dela fora do repositório:
--     select set_config('app.admin_maximo_uuid', '<uuid-da-conta>', false);
--   Sem isso e sem candidato pela regra antiga, a migration aborta com
--   erro claro (fail-closed), sem travar o restante do replay: basta
--   informar o UUID e reaplicar. Nenhum e-mail/UUID real fica no repo.
-- * Novos cadastros NÃO nascem confirmados: o trigger
--   confirmar_email_automatico é removido e a função apagada. Contas
--   existentes não são alteradas (quem já estava confirmado continua).
--   A confirmação passa a depender do Supabase Auth
--   (enable_confirmations = true em supabase/config.toml e no painel).
-- * Isaias continua administrador comum (user_roles), Ionilson continua
--   máximo; boletos/backup/financeiro restrito seguem só do máximo porque
--   continuam chamando eh_admin_maximo(), agora por UUID.
--
-- Aplicação: transacional (begin/commit abaixo). Quem aplicar deve fazê-lo
-- em transação única e conferir, logo depois, as consultas de verificação
-- em supabase/README.md. Não reaplique migrations históricas em produção.

begin;

-- ===== Tabela protegida da identidade imutável =====

create table if not exists public.identidade_admin_maximo (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique
    references auth.users (id) on delete restrict,
  origem text not null default 'regra_antiga_email'
    check (origem in ('regra_antiga_email', 'bootstrap_manual')),
  criado_em timestamptz not null default now()
);

comment on table public.identidade_admin_maximo is
  'UUID imutável do administrador máximo (conta da loja). Sem acesso para anon/authenticated; só funções security definer e service_role. E-mail nunca concede poder máximo.';

-- RLS ligada e NENHUMA policy: anon/authenticated não leem nem escrevem,
-- nem pela API. Não usar FORCE: as funções security definer (dono postgres)
-- precisam ler a tabela; o dono ignora RLS sem FORCE, os demais não.
alter table public.identidade_admin_maximo enable row level security;
revoke all on public.identidade_admin_maximo from public, anon, authenticated;
grant all on public.identidade_admin_maximo to service_role;

-- Imutabilidade: depois de gravada, a linha não muda nem some pela API/SQL
-- comum. Rotação legítima futura exige manutenção direta e consciente
-- (desabilitar este trigger em janela controlada), nunca um clique no site.
create or replace function public.proteger_identidade_admin_maximo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  raise exception 'A identidade do administrador máximo é imutável.';
end;
$$;
revoke execute on function public.proteger_identidade_admin_maximo_trigger()
  from public, anon, authenticated;
grant execute on function public.proteger_identidade_admin_maximo_trigger()
  to service_role;

drop trigger if exists proteger_identidade_admin_maximo
  on public.identidade_admin_maximo;
create trigger proteger_identidade_admin_maximo
before update or delete on public.identidade_admin_maximo
for each row execute function public.proteger_identidade_admin_maximo_trigger();

-- ===== Semeadura única (regra antiga -> UUID), com aborto seguro =====
-- Roda ANTES de redefinir eh_usuario_conta_loja: usa a definição que está
-- hoje no banco de produção (e-mail real fora do repositório).

do $$
declare
  v_existentes integer;
  v_candidatos uuid[];
  v_bootstrap text := nullif(btrim(coalesce(
    current_setting('app.admin_maximo_uuid', true), '')), '');
begin
  select count(*) into v_existentes from public.identidade_admin_maximo;
  if v_existentes = 1 then
    -- Reaplicação idempotente ou bootstrap manual: mantém o UUID gravado,
    -- mesmo que o e-mail da conta tenha mudado desde então.
    return;
  end if;
  if v_existentes > 1 then
    raise exception 'Identidade do administrador máximo inconsistente: % linhas. Migration abortada sem alterar nada.', v_existentes;
  end if;

  if v_bootstrap is not null then
    -- Bootstrap manual (ambiente novo): só quem já tem acesso direto ao
    -- banco consegue informar isto; o UUID precisa ser de conta existente.
    if v_bootstrap !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not exists (select 1 from auth.users u where u.id = v_bootstrap::uuid) then
      raise exception 'Bootstrap do administrador máximo inválido: UUID inexistente ou malformado. Migration abortada sem conceder poder a ninguém.';
    end if;
    insert into public.identidade_admin_maximo (singleton, user_id, origem)
    values (true, v_bootstrap::uuid, 'bootstrap_manual');
    return;
  end if;

  select array_agg(distinct candidato.id) into v_candidatos
    from (
      select u.id from auth.users u
      union
      select p.id from public.profiles p
    ) candidato
   where public.eh_usuario_conta_loja(candidato.id);

  if v_candidatos is null or coalesce(array_length(v_candidatos, 1), 0) <> 1 then
    raise exception 'Administrador máximo não semeado: a regra antiga encontrou % candidato(s), esperado exatamente 1. Migration abortada sem conceder poder a ninguém; confira a conta da loja (ou faça o bootstrap manual do UUID em ambiente novo) e reaplique.',
      coalesce(array_length(v_candidatos, 1), 0);
  end if;

  insert into public.identidade_admin_maximo (singleton, user_id, origem)
  values (true, v_candidatos[1], 'regra_antiga_email');
end;
$$;

-- Garante o papel admin do UUID semeado (sem tocar em mais ninguém:
-- administrador comum continua como está em user_roles).
do $$
declare v_id uuid;
begin
  select user_id into v_id from public.identidade_admin_maximo where singleton;
  insert into public.user_roles (user_id, role) values (v_id, 'admin')
  on conflict (user_id) do update set role = 'admin';
  perform public.marcar_ja_teve_admin();
end;
$$;

-- ===== Identidade por UUID (nunca por e-mail) =====

create or replace function public.eh_usuario_conta_loja(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    p_user is not null and exists (
      select 1 from public.identidade_admin_maximo i
       where i.singleton and i.user_id = p_user
    ),
    false)
$$;
revoke execute on function public.eh_usuario_conta_loja(uuid) from public, anon;
grant execute on function public.eh_usuario_conta_loja(uuid)
  to authenticated, service_role;

-- Caminho secundário encerrado em 2026-12-17: continua não concedendo nada.
create or replace function public.eh_usuario_admin_secundario(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select false
$$;
revoke execute on function public.eh_usuario_admin_secundario(uuid) from public, anon;
grant execute on function public.eh_usuario_admin_secundario(uuid)
  to authenticated, service_role;

create or replace function public.eh_usuario_admin_maximo(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.eh_usuario_conta_loja(p_user), false)
$$;
revoke execute on function public.eh_usuario_admin_maximo(uuid) from public, anon;
grant execute on function public.eh_usuario_admin_maximo(uuid)
  to authenticated, service_role;

-- Quem chama agora é o máximo? Só JWT da conta cujo UUID foi semeado.
-- Aparelho sem PIN (anon + segredo) nunca é máximo: auth.uid() é nulo.
create or replace function public.eh_admin_maximo()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    auth.uid() is not null and public.eh_usuario_conta_loja(auth.uid()),
    false)
$$;
revoke execute on function public.eh_admin_maximo() from public, anon;
grant execute on function public.eh_admin_maximo()
  to authenticated, service_role;

-- Administrador geral: máximo (UUID), admin comum por papel (ex.: Isaias)
-- ou aparelho chefe aprovado. Sem mudança de alcance, só de identidade.
create or replace function public.eh_admin_geral()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    public.eh_admin_maximo()
    or (auth.uid() is not null and public.has_role(auth.uid(), 'admin'))
    or public.dispositivo_admin(),
    false)
$$;
revoke execute on function public.eh_admin_geral() from public, anon, authenticated;
grant execute on function public.eh_admin_geral() to service_role;

-- ===== Proteções passam a valer pelo UUID =====

create or replace function public.proteger_admin_maximo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'DELETE' or new.role <> 'admin')
     and public.eh_usuario_conta_loja(old.user_id) then
    raise exception 'A conta da loja é o administrador máximo e o acesso dela não pode ser removido nem rebaixado.';
  end if;
  return coalesce(new, old);
end;
$$;
revoke execute on function public.proteger_admin_maximo_trigger()
  from public, anon, authenticated;
grant execute on function public.proteger_admin_maximo_trigger() to service_role;

drop trigger if exists proteger_admin_maximo on public.user_roles;
create trigger proteger_admin_maximo
before update or delete on public.user_roles
for each row execute function public.proteger_admin_maximo_trigger();

create or replace function public.definir_papel(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare v_atual public.app_role;
begin
  if not public.eh_admin_geral() then raise exception 'Apenas o administrador pode alterar perfis.'; end if;
  if p_role is not null and p_role not in ('admin', 'funcionario') then raise exception 'Perfil inválido.'; end if;
  if public.eh_usuario_conta_loja(p_user) and coalesce(p_role, '') <> 'admin' then
    raise exception 'A conta da loja é o administrador máximo e o acesso dela não pode ser removido nem rebaixado.';
  end if;
  perform pg_advisory_xact_lock(884422);
  select role into v_atual from public.user_roles where user_id = p_user;
  if v_atual = 'admin' and coalesce(p_role, '') <> 'admin' and public.admins_validos() <= 1 then
    raise exception 'Não é possível remover o último administrador.';
  end if;
  if p_role is null then
    delete from public.user_roles where user_id = p_user;
  else
    if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Usuário não encontrado.'; end if;
    insert into public.user_roles (user_id, role) values (p_user, p_role::public.app_role)
    on conflict (user_id) do update set role = excluded.role;
    if p_role = 'admin' then perform public.marcar_ja_teve_admin(); end if;
  end if;
end;
$$;
revoke execute on function public.definir_papel(uuid, text) from public;
grant execute on function public.definir_papel(uuid, text)
  to anon, authenticated, service_role;

create or replace function public.proteger_nome_admin_maximo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.nome is distinct from old.nome
     and public.eh_usuario_conta_loja(old.id)
     and auth.uid() is not null
     and auth.uid() <> old.id then
    raise exception 'O nome do administrador máximo não pode ser alterado por outra pessoa.';
  end if;
  return new;
end;
$$;
revoke execute on function public.proteger_nome_admin_maximo_trigger()
  from public, anon, authenticated;
grant execute on function public.proteger_nome_admin_maximo_trigger() to service_role;

drop trigger if exists proteger_nome_admin_maximo on public.profiles;
create trigger proteger_nome_admin_maximo
before update on public.profiles
for each row execute function public.proteger_nome_admin_maximo_trigger();

create or replace function public.alterar_nome_usuario(p_id uuid, p_nome text, p_origem text)
returns void language plpgsql security definer set search_path = public as $$
declare v_nome text := btrim(coalesce(p_nome, ''));
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode alterar o nome de outra pessoa.';
  end if;
  if char_length(v_nome) not between 1 and 80 then
    raise exception 'Informe o nome.';
  end if;
  if p_origem = 'email' and public.eh_usuario_conta_loja(p_id)
     and auth.uid() is distinct from p_id then
    raise exception 'O nome do administrador máximo não pode ser alterado por outra pessoa.';
  end if;
  if p_origem = 'email' then
    update public.profiles set nome = v_nome where id = p_id;
  elsif p_origem = 'dispositivo' then
    update public.acessos_dispositivo set nome = v_nome where id = p_id;
  else
    raise exception 'Origem inválida.';
  end if;
  if not found then raise exception 'Usuário não encontrado.'; end if;
end;
$$;
revoke execute on function public.alterar_nome_usuario(uuid, text, text) from public;
grant execute on function public.alterar_nome_usuario(uuid, text, text)
  to anon, authenticated, service_role;

-- ===== Fim da auto-confirmação de e-mail =====
-- Remove o trigger e a função. Não altera auth.users de contas existentes:
-- quem já estava confirmado continua confirmado; cadastro novo só entra
-- depois de confirmar o e-mail no Supabase Auth e ser aprovado pelo admin.
-- Não é preciso guard contra "ocupar o e-mail do máximo": com UUID mandando,
-- uma conta nova com qualquer e-mail nasce sem papel e sem poder máximo.

drop trigger if exists confirmar_email_automatico on auth.users;
drop function if exists public.confirmar_email_automatico();

-- Normalização de e-mail não decide mais identidade: remove o oráculo.
drop function if exists public.normalizar_email_admin(text);

-- ===== Revogar o próprio aparelho: resultado explícito e reuso negado =====
-- A tela chama esta RPC ao sair/trocar de usuário/bloquear, ANTES de limpar
-- o segredo local. Retorna true só quando revogou agora; false quando o
-- segredo não corresponde a aparelho ativo (já revogado/recusado/expirado
-- ou desconhecido) — a tela não deve fingir revogação nesse caso.
-- Depois de revogado, o mesmo segredo não volta a valer: dispositivo_atual_*
-- exige status 'aprovado' e sessão não vencida, e o hash continua sendo o
-- único vínculo (segredo errado = hash diferente = nenhum aparelho).

drop function if exists public.revogar_proprio_dispositivo();
create function public.revogar_proprio_dispositivo()
returns boolean language plpgsql security definer set search_path = public as $$
declare v_row public.acessos_dispositivo%rowtype;
begin
  perform pg_advisory_xact_lock(884422);
  select * into v_row from public.acessos_dispositivo a
  where a.secret_hash = public.dispositivo_secret_hash() for update;
  if not found then return false; end if;
  if v_row.status not in ('pendente', 'aprovado') then return false; end if;
  if v_row.status = 'aprovado' and v_row.papel = 'admin'
     and public.admins_validos() <= 1 then
    raise exception 'Não é possível revogar o último administrador.';
  end if;
  update public.acessos_dispositivo
  set status = 'revogado', papel = null, sessao_expira_em = null,
      expira_em = null, revogado_em = now()
  where id = v_row.id;
  return true;
end;
$$;
revoke execute on function public.revogar_proprio_dispositivo() from public;
grant execute on function public.revogar_proprio_dispositivo()
  to anon, authenticated, service_role;

commit;
