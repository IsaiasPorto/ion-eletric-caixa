-- Administrador máximo definitivo: somente a conta recriada da loja
-- (perfil Ionilson). A conta pessoal volta a ser administrador comum,
-- sem acesso à Área do Administrador/boletos. A conta da loja não pode
-- ser removida, rebaixada nem ter o nome trocado por terceiros.
--
-- ATENÇÃO (repositório público): o e-mail abaixo é placeholder fictício.
-- Em produção, esta migration foi aplicada com o e-mail real da conta
-- recriada fora do repositório; nunca grave o e-mail real aqui.

create or replace function public.eh_usuario_conta_loja(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    exists (
      select 1 from auth.users u
       where u.id = p_user
         and public.normalizar_email_admin(u.email)
             = public.normalizar_email_admin('administrador-maximo@exemplo.com')
    )
    or exists (
      select 1 from public.profiles p
       where p.id = p_user
         and public.normalizar_email_admin(p.email)
             = public.normalizar_email_admin('administrador-maximo@exemplo.com')
    ),
    false)
$$;
revoke execute on function public.eh_usuario_conta_loja(uuid) from public, anon;
grant execute on function public.eh_usuario_conta_loja(uuid)
  to authenticated, service_role;

-- Caminho secundário encerrado: ninguém mais é máximo por essa via.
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

-- Papel: conta da loja nunca sai de admin; conta pessoal segue admin comum.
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

-- Nome do administrador máximo: terceiros não trocam. A própria conta e
-- manutenção direta no banco (auth.uid() nulo) continuam podendo ajustar.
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

-- Garante Ionilson como nome e admin; conta pessoal permanece admin comum.
do $$
declare v_loja uuid;
begin
  select p.id into v_loja
    from public.profiles p
   where public.normalizar_email_admin(p.email)
         = public.normalizar_email_admin('administrador-maximo@exemplo.com')
   limit 1;
  if v_loja is null then
    raise exception 'Conta da loja não encontrada para definir o administrador máximo.';
  end if;
  update public.profiles set nome = 'Ionilson' where id = v_loja;
  insert into public.user_roles (user_id, role) values (v_loja, 'admin')
  on conflict (user_id) do update set role = 'admin';
  perform public.marcar_ja_teve_admin();
end;
$$;
