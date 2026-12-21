-- Caminho secundário para a Área do Administrador (2026-12-17).
--
-- A conta pessoal do dono passa a ter o mesmo acesso à Área do
-- Administrador e aos boletos que a conta da loja, para ele não ficar
-- preso à senha da conta da loja. A conta da loja continua sendo o
-- administrador máximo protegido e irremovível. A conta pessoal é
-- protegida contra remoção/rebaixamento por administradores comuns:
-- só uma das duas contas máximas pode mexer no papel dela.
-- A trava vale no banco (funções de identidade + RLS + trigger), não só
-- na tela. Nenhuma senha é alterada e nenhuma conta é criada.
--
-- ATENÇÃO (histórico sanitizado em 2026-12-21): originalmente as identidades
-- eram reconhecidas por e-mail (placeholders neste repositório). Isso foi
-- abolido: máximo é só o UUID imutável (migration 202612211600) e o caminho
-- secundário está encerrado. Aqui as funções negam todo mundo
-- (fail-closed) para um replay nunca conceder poder por e-mail.
-- Não reaplique migrations históricas em produção.

-- ===== Identidades máximas =====

-- Este usuário (por id) é a conta de e-mail da loja?
create or replace function public.eh_usuario_conta_loja(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select false
$$;
revoke execute on function public.eh_usuario_conta_loja(uuid) from public, anon;
grant execute on function public.eh_usuario_conta_loja(uuid)
  to authenticated, service_role;

-- Este usuário (por id) é a conta pessoal, caminho secundário?
create or replace function public.eh_usuario_admin_secundario(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select false
$$;
revoke execute on function public.eh_usuario_admin_secundario(uuid) from public, anon;
grant execute on function public.eh_usuario_admin_secundario(uuid)
  to authenticated, service_role;

-- Acesso máximo à Área do Administrador: conta da loja ou conta pessoal.
create or replace function public.eh_usuario_admin_maximo(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    public.eh_usuario_conta_loja(p_user)
    or public.eh_usuario_admin_secundario(p_user),
    false)
$$;
revoke execute on function public.eh_usuario_admin_maximo(uuid) from public, anon;
grant execute on function public.eh_usuario_admin_maximo(uuid)
  to authenticated, service_role;

-- eh_admin_maximo() e eh_admin_geral() já usam eh_usuario_admin_maximo(),
-- então as duas contas entram na área e nos boletos sem mudar a tela.

-- ===== Proteção dos papéis =====
-- Conta da loja: ninguém remove nem rebaixa, nunca.
-- Conta pessoal: administrador comum não remove nem rebaixa; só uma das
-- duas contas máximas pode. Acesso direto ao banco (auth.uid() nulo, ex.
-- manutenção) não é bloqueado para a conta pessoal.

create or replace function public.proteger_admin_maximo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' or new.role <> 'admin' then
    if public.eh_usuario_conta_loja(old.user_id) then
      raise exception 'A conta da loja é o administrador máximo e o acesso dela não pode ser removido nem rebaixado.';
    end if;
    if public.eh_usuario_admin_secundario(old.user_id)
       and auth.uid() is not null
       and not public.eh_usuario_admin_maximo(auth.uid()) then
      raise exception 'Essa conta é o caminho secundário do administrador e só ele pode alterar esse acesso.';
    end if;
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

-- definir_papel com as mesmas travas e mensagens claras.
create or replace function public.definir_papel(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare v_atual public.app_role;
begin
  if not public.eh_admin_geral() then raise exception 'Apenas o administrador pode alterar perfis.'; end if;
  if p_role is not null and p_role not in ('admin', 'funcionario') then raise exception 'Perfil inválido.'; end if;
  if public.eh_usuario_conta_loja(p_user) and coalesce(p_role, '') <> 'admin' then
    raise exception 'A conta da loja é o administrador máximo e o acesso dela não pode ser removido nem rebaixado.';
  end if;
  if public.eh_usuario_admin_secundario(p_user) and coalesce(p_role, '') <> 'admin'
     and not public.eh_admin_maximo() then
    raise exception 'Essa conta é o caminho secundário do administrador e só ele pode alterar esse acesso.';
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

-- (Histórico sanitizado: nenhum papel/nome é concedido por e-mail aqui;
-- a migration 202612211600 garante o máximo pelo UUID semeado.)
