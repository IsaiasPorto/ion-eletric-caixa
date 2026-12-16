-- Ion Eletric (Project M): acesso por aparelho aprovado sem PIN,
-- lançamentos de funcionário dentro da semana atual e marca de retroativo.
-- Contas antigas por e-mail/senha e seus dados são preservados.

alter table public.lancamentos
  add column if not exists retroativo boolean not null default false;

create table if not exists public.acessos_dispositivo (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 80),
  secret_hash text not null unique check (secret_hash ~ '^[0-9a-f]{64}$'),
  codigo_conferencia text generated always as (upper(substr(secret_hash, 1, 6))) stored,
  status text not null default 'pendente'
    check (status in ('pendente', 'aprovado', 'recusado', 'revogado', 'expirado')),
  papel public.app_role,
  solicitado_em timestamptz not null default now(),
  expira_em timestamptz,
  aprovado_por uuid,
  aprovado_em timestamptz,
  revogado_em timestamptz,
  ultimo_uso_em timestamptz,
  sessao_expira_em timestamptz
);

create index if not exists acessos_dispositivo_status_idx
  on public.acessos_dispositivo (status, solicitado_em desc);

alter table public.acessos_dispositivo enable row level security;
revoke all on public.acessos_dispositivo from public, anon, authenticated;
grant all on public.acessos_dispositivo to service_role;

-- ===== Identidade do aparelho (segredo só viaja no cabeçalho; banco guarda hash) =====

create or replace function public.dispositivo_secret_hash()
returns text language sql stable security definer set search_path = public as $$
  select case
    when coalesce(current_setting('request.headers', true)::jsonb ->> 'x-ion-device-secret', '') = ''
      then null
    else encode(sha256(convert_to(
      current_setting('request.headers', true)::jsonb ->> 'x-ion-device-secret', 'UTF8'
    )), 'hex')
  end
$$;

create or replace function public.dispositivo_atual_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.acessos_dispositivo
  where secret_hash = public.dispositivo_secret_hash()
    and status = 'aprovado'
    and (sessao_expira_em is null or sessao_expira_em > now())
  limit 1
$$;

create or replace function public.dispositivo_atual_papel()
returns public.app_role language sql stable security definer set search_path = public as $$
  select papel from public.acessos_dispositivo
  where secret_hash = public.dispositivo_secret_hash()
    and status = 'aprovado'
    and (sessao_expira_em is null or sessao_expira_em > now())
  limit 1
$$;

create or replace function public.dispositivo_membro()
returns boolean language sql stable security definer set search_path = public as $$
  select public.dispositivo_atual_id() is not null
$$;

create or replace function public.dispositivo_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.dispositivo_atual_papel() = 'admin'
$$;

create or replace function public.existe_admin_geral()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where role = 'admin')
      or exists (select 1 from public.acessos_dispositivo where status = 'aprovado' and papel = 'admin')
$$;

create or replace function public.eh_admin_geral()
returns boolean language sql stable security definer set search_path = public as $$
  select (auth.uid() is not null and public.has_role(auth.uid(), 'admin'))
      or public.dispositivo_admin()
$$;

revoke execute on function public.dispositivo_secret_hash() from public;
revoke execute on function public.dispositivo_atual_id() from public;
revoke execute on function public.dispositivo_atual_papel() from public;
revoke execute on function public.dispositivo_membro() from public;
revoke execute on function public.dispositivo_admin() from public;
revoke execute on function public.existe_admin_geral() from public;
revoke execute on function public.eh_admin_geral() from public;
grant execute on function public.dispositivo_secret_hash() to anon, authenticated, service_role;
grant execute on function public.dispositivo_atual_id() to anon, authenticated, service_role;
grant execute on function public.dispositivo_atual_papel() to anon, authenticated, service_role;
grant execute on function public.dispositivo_membro() to anon, authenticated, service_role;
grant execute on function public.dispositivo_admin() to anon, authenticated, service_role;
grant execute on function public.existe_admin_geral() to anon, authenticated, service_role;
grant execute on function public.eh_admin_geral() to anon, authenticated, service_role;

-- existe_admin passa a considerar também o chefe por aparelho.
create or replace function public.existe_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.existe_admin_geral()
$$;
revoke execute on function public.existe_admin() from public, anon;
grant execute on function public.existe_admin() to authenticated, service_role;

-- ===== Solicitação, status e decisão =====

create or replace function public.solicitar_acesso_dispositivo(p_nome text, p_secret_hash text)
returns table (
  id uuid, nome text, status text, papel public.app_role, existe_admin boolean,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  sessao_expira_em timestamptz
)
language plpgsql security definer set search_path = public as $$
declare
  v_nome text := btrim(coalesce(p_nome, ''));
  v_row public.acessos_dispositivo%rowtype;
begin
  if char_length(v_nome) not between 1 and 80 then
    raise exception 'Informe seu nome.';
  end if;
  if coalesce(p_secret_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Solicitação inválida.';
  end if;

  select * into v_row from public.acessos_dispositivo where secret_hash = p_secret_hash;
  if found then
    return query select v_row.id, v_row.nome, v_row.status, v_row.papel,
      public.existe_admin_geral(), v_row.codigo_conferencia, v_row.solicitado_em,
      v_row.expira_em, v_row.sessao_expira_em;
    return;
  end if;

  if (select count(*) from public.acessos_dispositivo where status = 'pendente') >= 100 then
    raise exception 'Muitas solicitações pendentes. Fale com o administrador.';
  end if;
  if (select count(*) from public.acessos_dispositivo
      where lower(nome) = lower(v_nome) and status = 'pendente'
        and solicitado_em > now() - interval '24 hours') >= 5 then
    raise exception 'Muitas solicitações para este nome. Aguarde o administrador.';
  end if;

  insert into public.acessos_dispositivo (nome, secret_hash, expira_em)
  values (v_nome, p_secret_hash, now() + interval '7 days')
  returning * into v_row;

  return query select v_row.id, v_row.nome, v_row.status, v_row.papel,
    public.existe_admin_geral(), v_row.codigo_conferencia, v_row.solicitado_em,
    v_row.expira_em, v_row.sessao_expira_em;
end;
$$;

create or replace function public.status_acesso_dispositivo()
returns table (
  id uuid, nome text, status text, papel public.app_role, existe_admin boolean,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  sessao_expira_em timestamptz
)
language plpgsql security definer set search_path = public as $$
declare
  v_row public.acessos_dispositivo%rowtype;
begin
  select * into v_row from public.acessos_dispositivo
  where secret_hash = public.dispositivo_secret_hash();
  if not found then return; end if;

  if v_row.status = 'pendente' and v_row.expira_em is not null and v_row.expira_em <= now() then
    update public.acessos_dispositivo set status = 'expirado' where id = v_row.id
    returning * into v_row;
  elsif v_row.status = 'aprovado' and v_row.sessao_expira_em is not null and v_row.sessao_expira_em <= now() then
    update public.acessos_dispositivo set status = 'expirado', sessao_expira_em = null where id = v_row.id
    returning * into v_row;
  elsif v_row.ultimo_uso_em is null or v_row.ultimo_uso_em < now() - interval '5 minutes' then
    update public.acessos_dispositivo set ultimo_uso_em = now() where id = v_row.id
    returning * into v_row;
  end if;

  return query select v_row.id, v_row.nome, v_row.status,
    case when v_row.status = 'aprovado' then v_row.papel else null end,
    public.existe_admin_geral(), v_row.codigo_conferencia, v_row.solicitado_em,
    v_row.expira_em, v_row.sessao_expira_em;
end;
$$;

create or replace function public.reivindicar_primeiro_admin_dispositivo()
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  select id into v_id from public.acessos_dispositivo
  where secret_hash = public.dispositivo_secret_hash()
    and status in ('pendente', 'aprovado');
  if v_id is null then
    raise exception 'Solicite o acesso neste aparelho primeiro.';
  end if;
  perform pg_advisory_xact_lock(884422);
  if public.existe_admin_geral() then
    raise exception 'Já existe um administrador. Peça a ele para aprovar seu aparelho.';
  end if;
  update public.acessos_dispositivo
  set status = 'aprovado', papel = 'admin', aprovado_por = v_id,
      aprovado_em = now(), expira_em = null, revogado_em = null,
      sessao_expira_em = now() + interval '180 days'
  where id = v_id;
  return true;
end;
$$;

create or replace function public.revogar_proprio_dispositivo()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_row public.acessos_dispositivo%rowtype;
begin
  select * into v_row from public.acessos_dispositivo
  where secret_hash = public.dispositivo_secret_hash();
  if not found then return; end if;
  perform pg_advisory_xact_lock(884422);
  if v_row.status = 'aprovado' and v_row.papel = 'admin'
     and (select count(*) from public.user_roles where role = 'admin')
       + (select count(*) from public.acessos_dispositivo where status = 'aprovado' and papel = 'admin') <= 1 then
    raise exception 'Não é possível revogar o último administrador.';
  end if;
  update public.acessos_dispositivo
  set status = 'revogado', sessao_expira_em = null, revogado_em = now()
  where id = v_row.id;
end;
$$;

create or replace function public.listar_acessos_dispositivo()
returns table (
  id uuid, nome text, status text, papel public.app_role,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  aprovado_em timestamptz, ultimo_uso_em timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode ver solicitações.';
  end if;
  return query
    select a.id, a.nome, a.status, a.papel, a.codigo_conferencia,
           a.solicitado_em, a.expira_em, a.aprovado_em, a.ultimo_uso_em
    from public.acessos_dispositivo a
    order by case a.status when 'pendente' then 0 when 'aprovado' then 1 else 2 end,
             a.solicitado_em desc;
end;
$$;

create or replace function public.listar_pessoas_dispositivo()
returns table (id uuid, nome text, papel public.app_role, criado_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not ((auth.uid() is not null and public.is_member(auth.uid())) or public.dispositivo_membro()) then
    raise exception 'Acesso não liberado.';
  end if;
  return query
    select a.id, a.nome, a.papel, coalesce(a.aprovado_em, a.solicitado_em)
    from public.acessos_dispositivo a
    where a.status = 'aprovado'
    order by a.nome;
end;
$$;

create or replace function public.decidir_acesso_dispositivo(p_id uuid, p_acao text, p_papel text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_row public.acessos_dispositivo%rowtype;
  v_admins integer;
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode decidir acessos.';
  end if;
  if p_acao not in ('aprovar', 'recusar', 'revogar', 'reativar') then
    raise exception 'Ação inválida.';
  end if;
  if p_acao in ('aprovar', 'reativar') and coalesce(p_papel, '') not in ('admin', 'funcionario') then
    raise exception 'Perfil inválido.';
  end if;
  perform pg_advisory_xact_lock(884422);
  select * into v_row from public.acessos_dispositivo where id = p_id for update;
  if not found then raise exception 'Solicitação não encontrada.'; end if;

  select (select count(*) from public.user_roles where role = 'admin')
       + (select count(*) from public.acessos_dispositivo where status = 'aprovado' and papel = 'admin')
    into v_admins;
  if v_row.status = 'aprovado' and v_row.papel = 'admin' and v_admins <= 1
     and (p_acao in ('recusar', 'revogar') or coalesce(p_papel, '') <> 'admin') then
    raise exception 'Não é possível remover o último administrador.';
  end if;

  if p_acao in ('aprovar', 'reativar') then
    update public.acessos_dispositivo
    set status = 'aprovado', papel = p_papel::public.app_role,
        aprovado_por = coalesce(auth.uid(), public.dispositivo_atual_id()),
        aprovado_em = now(), expira_em = null, revogado_em = null,
        sessao_expira_em = now() + interval '180 days'
    where id = p_id;
  elsif p_acao = 'recusar' then
    update public.acessos_dispositivo
    set status = 'recusado', papel = null, sessao_expira_em = null
    where id = p_id;
  else
    update public.acessos_dispositivo
    set status = 'revogado', sessao_expira_em = null, revogado_em = now()
    where id = p_id;
  end if;
end;
$$;

create or replace function public.atualizar_nome_dispositivo(p_nome text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if char_length(btrim(coalesce(p_nome, ''))) not between 1 and 80 then
    raise exception 'Informe seu nome.';
  end if;
  update public.acessos_dispositivo set nome = btrim(p_nome)
  where secret_hash = public.dispositivo_secret_hash() and status = 'aprovado';
  if not found then raise exception 'Aparelho não aprovado.'; end if;
end;
$$;

revoke execute on function public.solicitar_acesso_dispositivo(text, text) from public;
revoke execute on function public.status_acesso_dispositivo() from public;
revoke execute on function public.reivindicar_primeiro_admin_dispositivo() from public;
revoke execute on function public.revogar_proprio_dispositivo() from public;
revoke execute on function public.listar_acessos_dispositivo() from public;
revoke execute on function public.listar_pessoas_dispositivo() from public;
revoke execute on function public.decidir_acesso_dispositivo(uuid, text, text) from public;
revoke execute on function public.atualizar_nome_dispositivo(text) from public;
grant execute on function public.solicitar_acesso_dispositivo(text, text) to anon, authenticated, service_role;
grant execute on function public.status_acesso_dispositivo() to anon, authenticated, service_role;
grant execute on function public.reivindicar_primeiro_admin_dispositivo() to anon, authenticated, service_role;
grant execute on function public.revogar_proprio_dispositivo() to anon, authenticated, service_role;
grant execute on function public.listar_acessos_dispositivo() to anon, authenticated, service_role;
grant execute on function public.listar_pessoas_dispositivo() to anon, authenticated, service_role;
grant execute on function public.decidir_acesso_dispositivo(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.atualizar_nome_dispositivo(text) to anon, authenticated, service_role;

-- Chefe por aparelho também administra contas antigas; último admin é protegido
-- considerando os dois sistemas.
create or replace function public.definir_papel(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_atual public.app_role;
  v_admins integer;
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode alterar perfis.';
  end if;
  if p_role is not null and p_role not in ('admin', 'funcionario') then
    raise exception 'Perfil inválido.';
  end if;
  perform pg_advisory_xact_lock(884422);
  select role into v_atual from public.user_roles where user_id = p_user;
  select (select count(*) from public.user_roles where role = 'admin')
       + (select count(*) from public.acessos_dispositivo where status = 'aprovado' and papel = 'admin')
    into v_admins;
  if v_atual = 'admin' and coalesce(p_role, '') <> 'admin' and v_admins <= 1 then
    raise exception 'Não é possível remover o último administrador.';
  end if;
  if p_role is null then
    delete from public.user_roles where user_id = p_user;
  else
    if not exists (select 1 from public.profiles where id = p_user) then
      raise exception 'Usuário não encontrado.';
    end if;
    insert into public.user_roles (user_id, role) values (p_user, p_role::public.app_role)
    on conflict (user_id) do update set role = excluded.role;
  end if;
end;
$$;
revoke execute on function public.definir_papel(uuid, text) from public;
grant execute on function public.definir_papel(uuid, text) to anon, authenticated, service_role;

-- ===== Policies para aparelho aprovado (role anon + segredo no cabeçalho) =====

grant select on public.profiles to anon;
grant select on public.user_roles to anon;
grant select, insert, update on public.categorias to anon;
grant select, insert, delete on public.fechamentos to anon;
grant select, insert, update, delete on public.lancamentos to anon;
grant select, insert, update, delete on public.metas to anon;

drop policy if exists "Aparelho aprovado vê perfis" on public.profiles;
create policy "Aparelho aprovado vê perfis" on public.profiles
  for select to anon using ((select public.dispositivo_membro()));

drop policy if exists "Aparelho aprovado vê papéis" on public.user_roles;
create policy "Aparelho aprovado vê papéis" on public.user_roles
  for select to anon using ((select public.dispositivo_membro()));

drop policy if exists "Aparelho aprovado vê categorias" on public.categorias;
create policy "Aparelho aprovado vê categorias" on public.categorias
  for select to anon using ((select public.dispositivo_membro()));
drop policy if exists "Chefe por aparelho cria categorias" on public.categorias;
create policy "Chefe por aparelho cria categorias" on public.categorias
  for insert to anon with check ((select public.dispositivo_admin()));
drop policy if exists "Chefe por aparelho altera categorias" on public.categorias;
create policy "Chefe por aparelho altera categorias" on public.categorias
  for update to anon
  using ((select public.dispositivo_admin()))
  with check ((select public.dispositivo_admin()));

drop policy if exists "Aparelho aprovado vê fechamentos" on public.fechamentos;
create policy "Aparelho aprovado vê fechamentos" on public.fechamentos
  for select to anon using ((select public.dispositivo_membro()));
drop policy if exists "Chefe por aparelho fecha o dia" on public.fechamentos;
create policy "Chefe por aparelho fecha o dia" on public.fechamentos
  for insert to anon
  with check ((select public.dispositivo_admin())
    and fechado_por = (select public.dispositivo_atual_id()));
drop policy if exists "Chefe por aparelho reabre o dia" on public.fechamentos;
create policy "Chefe por aparelho reabre o dia" on public.fechamentos
  for delete to anon using ((select public.dispositivo_admin()));

drop policy if exists "Aparelho aprovado vê lançamentos" on public.lancamentos;
create policy "Aparelho aprovado vê lançamentos" on public.lancamentos
  for select to anon using ((select public.dispositivo_membro()));
drop policy if exists "Aparelho aprovado lança em seu nome" on public.lancamentos;
create policy "Aparelho aprovado lança em seu nome" on public.lancamentos
  for insert to anon
  with check ((select public.dispositivo_membro())
    and criado_por = (select public.dispositivo_atual_id()));
drop policy if exists "Chefe por aparelho altera tudo, funcionário os próprios" on public.lancamentos;
create policy "Chefe por aparelho altera tudo, funcionário os próprios" on public.lancamentos
  for update to anon
  using ((select public.dispositivo_admin())
    or (criado_por = (select public.dispositivo_atual_id())
        and (select public.dispositivo_membro())))
  with check ((select public.dispositivo_admin())
    or (criado_por = (select public.dispositivo_atual_id())
        and (select public.dispositivo_membro())));
drop policy if exists "Chefe por aparelho exclui tudo, funcionário os próprios" on public.lancamentos;
create policy "Chefe por aparelho exclui tudo, funcionário os próprios" on public.lancamentos
  for delete to anon
  using ((select public.dispositivo_admin())
    or (criado_por = (select public.dispositivo_atual_id())
        and (select public.dispositivo_membro())));

drop policy if exists "Aparelho aprovado vê metas" on public.metas;
create policy "Aparelho aprovado vê metas" on public.metas
  for select to anon using ((select public.dispositivo_membro()));
drop policy if exists "Chefe por aparelho cria metas" on public.metas;
create policy "Chefe por aparelho cria metas" on public.metas
  for insert to anon with check ((select public.dispositivo_admin()));
drop policy if exists "Chefe por aparelho altera metas" on public.metas;
create policy "Chefe por aparelho altera metas" on public.metas
  for update to anon
  using ((select public.dispositivo_admin()))
  with check ((select public.dispositivo_admin()));
drop policy if exists "Chefe por aparelho exclui metas" on public.metas;
create policy "Chefe por aparelho exclui metas" on public.metas
  for delete to anon using ((select public.dispositivo_admin()));

grant execute on function public.resumo_lancamentos(date, date, text, text, text, text, uuid, uuid)
  to anon, authenticated, service_role;

-- ===== Regras de lançamento: semana atual, fechamento e retroativo =====

create or replace function public.lancamentos_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_admin boolean := (auth.uid() is not null and public.has_role(auth.uid(), 'admin'))
                     or public.dispositivo_admin();
  v_funcionario boolean := (auth.uid() is not null and public.has_role(auth.uid(), 'funcionario'))
                           or public.dispositivo_atual_papel() = 'funcionario';
  v_hoje date := (now() at time zone 'America/Bahia')::date;
  v_segunda date := date_trunc('week', (now() at time zone 'America/Bahia')::date)::date;
begin
  if tg_op = 'DELETE' then
    if not v_admin and exists (select 1 from public.fechamentos where data = old.data) then
      raise exception 'Este dia está fechado. Só o administrador pode alterar.';
    end if;
    if v_funcionario and (old.data < v_segunda or old.data > v_hoje) then
      raise exception 'Funcionário só pode alterar lançamentos da semana atual.';
    end if;
    return old;
  end if;

  if not v_admin and exists (select 1 from public.fechamentos where data = new.data) then
    raise exception 'Este dia está fechado. Só o administrador pode alterar.';
  end if;
  if v_funcionario and (new.data < v_segunda or new.data > v_hoje) then
    raise exception 'Funcionário só pode lançar de segunda-feira da semana atual até hoje.';
  end if;

  if tg_op = 'INSERT' then
    if v_uid is not null then new.criado_por := v_uid; end if;
    new.criado_em := now();
    new.alterado_por := null;
    new.alterado_em := null;
    new.retroativo := new.data < v_hoje;
  else
    if not v_admin and exists (select 1 from public.fechamentos where data = old.data) then
      raise exception 'Este dia está fechado. Só o administrador pode alterar.';
    end if;
    if v_funcionario and (old.data < v_segunda or old.data > v_hoje) then
      raise exception 'Funcionário só pode alterar lançamentos da semana atual.';
    end if;
    new.criado_por := old.criado_por;
    new.criado_em := old.criado_em;
    new.client_id := old.client_id;
    new.retroativo := old.retroativo or new.data < v_hoje;
    new.alterado_por := v_uid;
    new.alterado_em := now();
  end if;
  new.descricao := btrim(new.descricao);
  return new;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.categorias;
exception when duplicate_object then null;
end $$;
