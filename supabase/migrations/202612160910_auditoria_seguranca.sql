-- Auditoria Project M/Ion Eletric: bootstrap único, código de conferência
-- gerado pelo servidor, expiração/estado das solicitações, identidade
-- exclusiva e-mail x aparelho, resumo protegido e carimbos no servidor.
-- Inclui também (pedido de 2026-12-16): autorização de aparelho sem PIN
-- válida por 1 mês (30 dias), sem renovação silenciosa por uso, exigindo
-- nova solicitação/aprovação; e trilha de auditoria de atividade para o
-- administrador (logins e alterações). Preserva contas e dados existentes.

create table if not exists public.loja_configuracao (
  id boolean primary key default true check (id),
  ja_teve_admin boolean not null default false
);
alter table public.loja_configuracao enable row level security;
revoke all on public.loja_configuracao from public, anon, authenticated;
grant all on public.loja_configuracao to service_role;

insert into public.loja_configuracao (id, ja_teve_admin)
values (true,
  exists (select 1 from public.user_roles where role = 'admin')
  or exists (select 1 from public.acessos_dispositivo where papel = 'admin'))
on conflict (id) do update
set ja_teve_admin = public.loja_configuracao.ja_teve_admin or excluded.ja_teve_admin;

update public.acessos_dispositivo
set sessao_expira_em = least(
      coalesce(sessao_expira_em, now() + interval '30 days'),
      greatest(coalesce(aprovado_em, now()) + interval '30 days',
               now() + interval '7 days'))
where status = 'aprovado';

alter table public.acessos_dispositivo
  add column if not exists codigo_conferencia_seguro text;
update public.acessos_dispositivo
set codigo_conferencia_seguro = upper(substr(encode(sha256(convert_to(
  gen_random_uuid()::text || gen_random_uuid()::text || id::text, 'UTF8')), 'hex'), 1, 12))
where codigo_conferencia_seguro is null;
alter table public.acessos_dispositivo
  alter column codigo_conferencia_seguro set default upper(substr(encode(sha256(convert_to(
    gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'), 1, 12)),
  alter column codigo_conferencia_seguro set not null;
create unique index if not exists acessos_dispositivo_codigo_seguro_idx
  on public.acessos_dispositivo (codigo_conferencia_seguro);

create or replace function public.marcar_ja_teve_admin()
returns void language sql security definer set search_path = public as $$
  insert into public.loja_configuracao (id, ja_teve_admin) values (true, true)
  on conflict (id) do update set ja_teve_admin = true
$$;
revoke execute on function public.marcar_ja_teve_admin() from public, anon, authenticated;
grant execute on function public.marcar_ja_teve_admin() to service_role;

create or replace function public.admins_validos()
returns integer language sql stable security definer set search_path = public as $$
  select (select count(*)::integer from public.user_roles where role = 'admin')
       + (select count(*)::integer from public.acessos_dispositivo
          where status = 'aprovado' and papel = 'admin'
            and (sessao_expira_em is null or sessao_expira_em > now()))
$$;
revoke execute on function public.admins_validos() from public, anon, authenticated;
grant execute on function public.admins_validos() to service_role;

-- Identidade exclusiva: com JWT de e-mail, o cabeçalho de aparelho é ignorado.
create or replace function public.dispositivo_atual_id()
returns uuid language sql stable security definer set search_path = public as $$
  select case when auth.uid() is not null then null else (
    select id from public.acessos_dispositivo
    where secret_hash = public.dispositivo_secret_hash()
      and status = 'aprovado'
      and (sessao_expira_em is null or sessao_expira_em > now())
    limit 1) end
$$;

create or replace function public.dispositivo_atual_papel()
returns public.app_role language sql stable security definer set search_path = public as $$
  select case when auth.uid() is not null then null else (
    select papel from public.acessos_dispositivo
    where secret_hash = public.dispositivo_secret_hash()
      and status = 'aprovado'
      and (sessao_expira_em is null or sessao_expira_em > now())
    limit 1) end
$$;

create or replace function public.existe_admin_geral()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select ja_teve_admin from public.loja_configuracao where id), false)
      or public.admins_validos() > 0
$$;

create or replace function public.dispositivo_membro()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.dispositivo_atual_id() is not null, false)
$$;

create or replace function public.dispositivo_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.dispositivo_atual_papel() = 'admin', false)
$$;

create or replace function public.eh_admin_geral()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((auth.uid() is not null and public.has_role(auth.uid(), 'admin'))
      or public.dispositivo_admin(), false)
$$;

revoke execute on function public.dispositivo_secret_hash() from public, anon, authenticated;
revoke execute on function public.dispositivo_atual_papel() from public, anon, authenticated;
revoke execute on function public.existe_admin_geral() from public, anon, authenticated;
revoke execute on function public.eh_admin_geral() from public, anon, authenticated;
grant execute on function public.dispositivo_atual_id() to anon, authenticated, service_role;
grant execute on function public.dispositivo_membro() to anon, authenticated, service_role;
grant execute on function public.dispositivo_admin() to anon, authenticated, service_role;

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
  if char_length(v_nome) not between 1 and 80 then raise exception 'Informe seu nome.'; end if;
  if coalesce(p_secret_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Solicitação inválida.'; end if;
  perform pg_advisory_xact_lock(884423);
  update public.acessos_dispositivo a set status = 'expirado'
  where a.status = 'pendente' and a.expira_em is not null and a.expira_em <= now();

  select * into v_row from public.acessos_dispositivo a where a.secret_hash = p_secret_hash;
  if found then
    if public.dispositivo_secret_hash() is distinct from p_secret_hash then
      raise exception 'Solicitação inválida.';
    end if;
    return query select v_row.id, v_row.nome, v_row.status,
      case when v_row.status = 'aprovado' then v_row.papel else null end,
      public.existe_admin_geral(), v_row.codigo_conferencia_seguro,
      v_row.solicitado_em, v_row.expira_em, v_row.sessao_expira_em;
    return;
  end if;

  if (select count(*) from public.acessos_dispositivo a
      where a.status = 'pendente' and (a.expira_em is null or a.expira_em > now())) >= 100 then
    raise exception 'Muitas solicitações pendentes. Fale com o administrador.';
  end if;
  if (select count(*) from public.acessos_dispositivo a
      where lower(a.nome) = lower(v_nome) and a.status = 'pendente'
        and a.solicitado_em > now() - interval '24 hours') >= 5 then
    raise exception 'Muitas solicitações para este nome. Aguarde o administrador.';
  end if;

  insert into public.acessos_dispositivo (nome, secret_hash, expira_em)
  values (v_nome, p_secret_hash, now() + interval '7 days')
  returning * into v_row;
  return query select v_row.id, v_row.nome, v_row.status, null::public.app_role,
    public.existe_admin_geral(), v_row.codigo_conferencia_seguro,
    v_row.solicitado_em, v_row.expira_em, v_row.sessao_expira_em;
end;
$$;

create or replace function public.status_acesso_dispositivo()
returns table (
  id uuid, nome text, status text, papel public.app_role, existe_admin boolean,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  sessao_expira_em timestamptz
)
language plpgsql security definer set search_path = public as $$
declare v_row public.acessos_dispositivo%rowtype;
begin
  select * into v_row from public.acessos_dispositivo a
  where a.secret_hash = public.dispositivo_secret_hash();
  if not found then return; end if;
  if v_row.status = 'pendente' and v_row.expira_em is not null and v_row.expira_em <= now() then
    update public.acessos_dispositivo a set status = 'expirado' where a.id = v_row.id returning a.* into v_row;
  elsif v_row.status = 'aprovado' and v_row.sessao_expira_em is not null and v_row.sessao_expira_em <= now() then
    -- Autorização mensal vencida: exige nova solicitação e nova aprovação.
    -- O uso NÃO renova o prazo. Mantém sessao_expira_em para exibição.
    update public.acessos_dispositivo a set status = 'expirado'
    where a.id = v_row.id returning a.* into v_row;
  elsif v_row.ultimo_uso_em is null or v_row.ultimo_uso_em < now() - interval '5 minutes' then
    update public.acessos_dispositivo a set ultimo_uso_em = now() where a.id = v_row.id returning a.* into v_row;
  end if;
  return query select v_row.id, v_row.nome, v_row.status,
    case when v_row.status = 'aprovado' then v_row.papel else null end,
    public.existe_admin_geral(), v_row.codigo_conferencia_seguro,
    v_row.solicitado_em, v_row.expira_em, v_row.sessao_expira_em;
end;
$$;

create or replace function public.reivindicar_primeiro_admin_dispositivo()
returns boolean language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(884422);
  if public.existe_admin_geral() then
    raise exception 'Já existe um administrador. Peça a ele para aprovar seu aparelho.';
  end if;
  select a.id into v_id from public.acessos_dispositivo a
  where a.secret_hash = public.dispositivo_secret_hash()
    and ((a.status = 'pendente' and (a.expira_em is null or a.expira_em > now()))
      or (a.status = 'aprovado' and (a.sessao_expira_em is null or a.sessao_expira_em > now())));
  if v_id is null then raise exception 'Solicite o acesso neste aparelho primeiro.'; end if;
  update public.acessos_dispositivo
  set status = 'aprovado', papel = 'admin', aprovado_por = v_id, aprovado_em = now(),
      expira_em = null, revogado_em = null, sessao_expira_em = now() + interval '30 days'
  where id = v_id;
  perform public.marcar_ja_teve_admin();
  return true;
end;
$$;

create or replace function public.reivindicar_primeiro_admin()
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Entre com sua conta primeiro.'; end if;
  perform pg_advisory_xact_lock(884422);
  if public.existe_admin_geral() then
    raise exception 'Já existe um administrador. Peça a ele para liberar seu acesso.';
  end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Perfil não encontrado.';
  end if;
  insert into public.user_roles (user_id, role) values (auth.uid(), 'admin')
  on conflict (user_id) do update set role = 'admin';
  perform public.marcar_ja_teve_admin();
  return true;
end;
$$;
revoke execute on function public.reivindicar_primeiro_admin() from public, anon;
grant execute on function public.reivindicar_primeiro_admin() to authenticated, service_role;

create or replace function public.revogar_proprio_dispositivo()
returns void language plpgsql security definer set search_path = public as $$
declare v_row public.acessos_dispositivo%rowtype;
begin
  perform pg_advisory_xact_lock(884422);
  select * into v_row from public.acessos_dispositivo a
  where a.secret_hash = public.dispositivo_secret_hash() for update;
  if not found then return; end if;
  if v_row.status = 'aprovado' and v_row.papel = 'admin' and public.admins_validos() <= 1 then
    raise exception 'Não é possível revogar o último administrador.';
  end if;
  update public.acessos_dispositivo
  set status = 'revogado', sessao_expira_em = null, revogado_em = now()
  where id = v_row.id;
end;
$$;

drop function if exists public.listar_acessos_dispositivo();
create function public.listar_acessos_dispositivo()
returns table (
  id uuid, nome text, status text, papel public.app_role,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  aprovado_em timestamptz, ultimo_uso_em timestamptz, sessao_expira_em timestamptz
)
language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_admin_geral() then raise exception 'Apenas o administrador pode ver solicitações.'; end if;
  update public.acessos_dispositivo a set status = 'expirado'
  where a.status = 'pendente' and a.expira_em is not null and a.expira_em <= now();
  update public.acessos_dispositivo a set status = 'expirado'
  where a.status = 'aprovado' and a.sessao_expira_em is not null and a.sessao_expira_em <= now();
  return query
    select a.id, a.nome, a.status, a.papel, a.codigo_conferencia_seguro,
           a.solicitado_em, a.expira_em, a.aprovado_em, a.ultimo_uso_em, a.sessao_expira_em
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
      and (a.sessao_expira_em is null or a.sessao_expira_em > now())
    order by a.nome;
end;
$$;

create or replace function public.decidir_acesso_dispositivo(p_id uuid, p_acao text, p_papel text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_row public.acessos_dispositivo%rowtype;
begin
  if not public.eh_admin_geral() then raise exception 'Apenas o administrador pode decidir acessos.'; end if;
  if p_acao not in ('aprovar', 'recusar', 'revogar', 'reativar') then raise exception 'Ação inválida.'; end if;
  if p_acao in ('aprovar', 'reativar') and coalesce(p_papel, '') not in ('admin', 'funcionario') then
    raise exception 'Perfil inválido.';
  end if;
  perform pg_advisory_xact_lock(884422);
  select * into v_row from public.acessos_dispositivo a where a.id = p_id for update;
  if not found then raise exception 'Solicitação não encontrada.'; end if;

  if p_acao = 'aprovar' and not (v_row.status = 'pendente'
      and (v_row.expira_em is null or v_row.expira_em > now())) then
    raise exception 'Esta solicitação não está pendente ou já expirou.';
  end if;
  if p_acao = 'recusar' and v_row.status <> 'pendente' then
    raise exception 'Só é possível recusar uma solicitação pendente.';
  end if;
  if p_acao = 'revogar' and v_row.status <> 'aprovado' then
    raise exception 'Só é possível revogar um aparelho aprovado.';
  end if;
  if p_acao = 'reativar' and v_row.status = 'expirado' then
    raise exception 'Autorização vencida: a pessoa precisa solicitar de novo neste aparelho.';
  end if;
  if p_acao = 'reativar' and v_row.status not in ('recusado', 'revogado') then
    raise exception 'Este aparelho não está recusado ou revogado.';
  end if;
  if v_row.status = 'aprovado' and v_row.papel = 'admin' and public.admins_validos() <= 1
     and p_acao = 'revogar' then
    raise exception 'Não é possível remover o último administrador.';
  end if;

  if p_acao in ('aprovar', 'reativar') then
    update public.acessos_dispositivo
    set status = 'aprovado', papel = p_papel::public.app_role,
        aprovado_por = coalesce(auth.uid(), public.dispositivo_atual_id()),
        aprovado_em = now(), expira_em = null, revogado_em = null,
        sessao_expira_em = now() + interval '30 days'
    where id = p_id;
    if p_papel = 'admin' then perform public.marcar_ja_teve_admin(); end if;
  elsif p_acao = 'recusar' then
    update public.acessos_dispositivo set status = 'recusado', papel = null, sessao_expira_em = null where id = p_id;
  else
    update public.acessos_dispositivo set status = 'revogado', sessao_expira_em = null, revogado_em = now() where id = p_id;
  end if;
end;
$$;

create or replace function public.definir_papel(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare v_atual public.app_role;
begin
  if not public.eh_admin_geral() then raise exception 'Apenas o administrador pode alterar perfis.'; end if;
  if p_role is not null and p_role not in ('admin', 'funcionario') then raise exception 'Perfil inválido.'; end if;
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

revoke execute on function public.solicitar_acesso_dispositivo(text, text) from public;
revoke execute on function public.status_acesso_dispositivo() from public;
revoke execute on function public.reivindicar_primeiro_admin_dispositivo() from public;
revoke execute on function public.revogar_proprio_dispositivo() from public;
revoke execute on function public.listar_acessos_dispositivo() from public;
revoke execute on function public.listar_pessoas_dispositivo() from public;
revoke execute on function public.decidir_acesso_dispositivo(uuid, text, text) from public;
revoke execute on function public.definir_papel(uuid, text) from public;
grant execute on function public.solicitar_acesso_dispositivo(text, text) to anon, authenticated, service_role;
grant execute on function public.status_acesso_dispositivo() to anon, authenticated, service_role;
grant execute on function public.reivindicar_primeiro_admin_dispositivo() to anon, authenticated, service_role;
grant execute on function public.revogar_proprio_dispositivo() to anon, authenticated, service_role;
grant execute on function public.listar_acessos_dispositivo() to anon, authenticated, service_role;
grant execute on function public.listar_pessoas_dispositivo() to anon, authenticated, service_role;
grant execute on function public.decidir_acesso_dispositivo(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.definir_papel(uuid, text) to anon, authenticated, service_role;

-- Resumo: membro obrigatório, texto escapado e período limitado.
drop function if exists public.resumo_lancamentos(date, date, text, text, text, text, uuid, uuid);
create function public.resumo_lancamentos(
  p_inicio date, p_fim date, p_grupo text default 'total',
  p_texto text default null, p_tipo text default null, p_forma text default null,
  p_categoria uuid default null, p_autor uuid default null
)
returns table (periodo text, tipo text, forma text, total numeric, qtd bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not ((auth.uid() is not null and public.is_member(auth.uid())) or public.dispositivo_membro()) then
    raise exception 'Acesso não liberado.';
  end if;
  if p_inicio is null or p_fim is null or p_inicio > p_fim or p_fim - p_inicio > 3662 then
    raise exception 'Período inválido.';
  end if;
  if coalesce(p_grupo, 'total') not in ('total', 'dia', 'mes') then raise exception 'Agrupamento inválido.'; end if;
  return query
    select
      case when p_grupo = 'dia' then l.data::text
           when p_grupo = 'mes' then date_trunc('month', l.data)::date::text
           else p_inicio::text end,
      l.tipo::text, l.forma::text, sum(l.valor), count(*)::bigint
    from public.lancamentos l
    where l.data between p_inicio and p_fim
      and (p_tipo is null or l.tipo::text = p_tipo)
      and (p_forma is null or l.forma::text = p_forma)
      and (p_categoria is null or l.categoria_id = p_categoria)
      and (p_autor is null or l.criado_por = p_autor)
      and (nullif(btrim(coalesce(p_texto, '')), '') is null
        or l.descricao ilike '%' || replace(replace(replace(left(btrim(p_texto), 200), '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\')
    group by 1, l.tipo, l.forma
    order by 1, l.tipo, l.forma;
end;
$$;
revoke execute on function public.resumo_lancamentos(date, date, text, text, text, text, uuid, uuid) from public;
grant execute on function public.resumo_lancamentos(date, date, text, text, text, text, uuid, uuid)
  to anon, authenticated, service_role;

-- Regras de lançamento com lock por data e validação de categoria/descrição.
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
    perform pg_advisory_xact_lock(884500, (old.data - date '2000-01-01'));
    if not v_admin and exists (select 1 from public.fechamentos where data = old.data) then
      raise exception 'Este dia está fechado. Só o administrador pode alterar.';
    end if;
    if v_funcionario and (old.data < v_segunda or old.data > v_hoje) then
      raise exception 'Funcionário só pode alterar lançamentos da semana atual.';
    end if;
    return old;
  end if;

  perform pg_advisory_xact_lock(884500, (new.data - date '2000-01-01'));
  if tg_op = 'UPDATE' and old.data <> new.data then
    perform pg_advisory_xact_lock(884500, (old.data - date '2000-01-01'));
  end if;
  if char_length(btrim(coalesce(new.descricao, ''))) > 200 then
    raise exception 'Descrição muito longa.';
  end if;
  if tg_op = 'INSERT' or new.categoria_id is distinct from old.categoria_id then
    if not exists (select 1 from public.categorias c where c.id = new.categoria_id and c.ativa) then
      raise exception 'Escolha uma categoria ativa.';
    end if;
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
    new.id := old.id;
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

-- Carimbos/autoria de fechamento, meta, categoria e perfil no servidor.
create or replace function public.fechamentos_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_entradas numeric; v_saidas numeric; v_qtd bigint;
begin
  if tg_op = 'DELETE' then
    perform pg_advisory_xact_lock(884500, (old.data - date '2000-01-01'));
    return old;
  end if;
  perform pg_advisory_xact_lock(884500, (new.data - date '2000-01-01'));
  if new.data > (now() at time zone 'America/Bahia')::date then
    raise exception 'Não é possível fechar um dia futuro.';
  end if;
  select coalesce(sum(valor) filter (where tipo = 'entrada'), 0),
         coalesce(sum(valor) filter (where tipo = 'saida'), 0), count(*)
    into v_entradas, v_saidas, v_qtd
  from public.lancamentos where data = new.data;
  new.fechado_por := v_uid;
  new.fechado_em := now();
  new.resumo := format('Ion Eletric · Caixa da Loja — %s | Entradas: R$ %s | Saídas: R$ %s | Saldo: R$ %s | Lançamentos: %s',
    to_char(new.data, 'DD/MM/YYYY'),
    replace(to_char(v_entradas, 'FM999999999990.00'), '.', ','),
    replace(to_char(v_saidas, 'FM999999999990.00'), '.', ','),
    replace(to_char(v_entradas - v_saidas, 'FM999999999990.00'), '.', ','),
    v_qtd);
  return new;
end;
$$;
drop trigger if exists fechamentos_regras_trigger on public.fechamentos;
create trigger fechamentos_regras_trigger
before insert or update or delete on public.fechamentos
for each row execute function public.fechamentos_regras();

create or replace function public.metas_regras()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ano not between 2000 and 2100 or new.mes not between 0 and 12 or new.valor <= 0 then
    raise exception 'Meta inválida.';
  end if;
  new.atualizado_por := coalesce(auth.uid(), public.dispositivo_atual_id());
  new.atualizado_em := now();
  return new;
end;
$$;
drop trigger if exists metas_regras_trigger on public.metas;
create trigger metas_regras_trigger
before insert or update on public.metas
for each row execute function public.metas_regras();

create or replace function public.categorias_regras()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.nome := btrim(coalesce(new.nome, ''));
  if char_length(new.nome) not between 1 and 40 then raise exception 'Nome de categoria inválido.'; end if;
  return new;
end;
$$;
drop trigger if exists categorias_regras_trigger on public.categorias;
create trigger categorias_regras_trigger
before insert or update on public.categorias
for each row execute function public.categorias_regras();

create or replace function public.profiles_regras()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.email := old.email;
    new.id := old.id;
  end if;
  if new.nome is not null then
    new.nome := btrim(new.nome);
    if char_length(new.nome) > 80 then raise exception 'Nome muito longo.'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_regras_trigger on public.profiles;
create trigger profiles_regras_trigger
before insert or update on public.profiles
for each row execute function public.profiles_regras();

-- ===== Trilha de auditoria de atividade (somente administrador lê) =====
-- Registra logins e alterações a partir da ativação desta migration.
-- Não inventa histórico anterior. Senhas e segredos nunca são gravados.

create table if not exists public.auditoria_atividade (
  id bigint generated always as identity primary key,
  ocorrido_em timestamptz not null default now(),
  ator_id uuid,
  ator_nome text not null default 'Sistema',
  ator_tipo text not null default 'sistema'
    check (ator_tipo in ('email', 'dispositivo', 'sistema')),
  acao text not null,
  entidade text not null,
  entidade_id text,
  resumo text not null,
  detalhes jsonb not null default '{}'::jsonb
);
create index if not exists auditoria_atividade_data_idx
  on public.auditoria_atividade (ocorrido_em desc, id desc);
create index if not exists auditoria_atividade_ator_idx
  on public.auditoria_atividade (ator_id, ocorrido_em desc);
alter table public.auditoria_atividade enable row level security;
revoke all on public.auditoria_atividade from public, anon, authenticated;
grant all on public.auditoria_atividade to service_role;

create or replace function public.auditoria_registrar(
  p_acao text, p_entidade text, p_entidade_id text, p_resumo text,
  p_detalhes jsonb default '{}'::jsonb,
  p_ator_id uuid default null, p_ator_nome text default null, p_ator_tipo text default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_ator_id;
  v_nome text := p_ator_nome;
  v_tipo text := p_ator_tipo;
begin
  if v_id is null and auth.uid() is not null then
    v_id := auth.uid();
    v_tipo := 'email';
    select coalesce(nullif(btrim(nome), ''), email, 'Usuário') into v_nome
    from public.profiles where id = v_id;
  end if;
  if v_id is null and public.dispositivo_atual_id() is not null then
    v_id := public.dispositivo_atual_id();
    v_tipo := 'dispositivo';
    select nome into v_nome from public.acessos_dispositivo where id = v_id;
  end if;
  insert into public.auditoria_atividade
    (ator_id, ator_nome, ator_tipo, acao, entidade, entidade_id, resumo, detalhes)
  values (v_id, coalesce(nullif(btrim(v_nome), ''), 'Sistema'),
          coalesce(v_tipo, 'sistema'), p_acao, p_entidade, p_entidade_id,
          left(p_resumo, 500), coalesce(p_detalhes, '{}'::jsonb));
end;
$$;
revoke execute on function public.auditoria_registrar(text, text, text, text, jsonb, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.auditoria_registrar(text, text, text, text, jsonb, uuid, text, text)
  to service_role;

-- Login: chamado pelo app ao entrar (e-mail ou aparelho aprovado).
-- Deduplica entradas do mesmo ator em 10 minutos para não encher a trilha
-- com recarregamentos de página.
create or replace function public.registrar_login()
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_nome text;
  v_tipo text;
begin
  if auth.uid() is not null then
    v_id := auth.uid(); v_tipo := 'email';
    select coalesce(nullif(btrim(nome), ''), email, 'Usuário') into v_nome
    from public.profiles where id = v_id;
    if v_nome is null then return false; end if;
  elsif public.dispositivo_atual_id() is not null then
    v_id := public.dispositivo_atual_id(); v_tipo := 'dispositivo';
    select nome into v_nome from public.acessos_dispositivo where id = v_id;
  else
    return false;
  end if;
  if exists (select 1 from public.auditoria_atividade
             where ator_id = v_id and acao = 'login'
               and ocorrido_em > now() - interval '10 minutes') then
    return false;
  end if;
  perform public.auditoria_registrar('login', 'sessao', v_id::text,
    case when v_tipo = 'email' then 'Entrou com e-mail e senha.'
         else 'Entrou pelo aparelho aprovado (sem PIN).' end,
    '{}'::jsonb, v_id, v_nome, v_tipo);
  return true;
end;
$$;
revoke execute on function public.registrar_login() from public;
grant execute on function public.registrar_login() to anon, authenticated, service_role;

create or replace function public.listar_auditoria(
  p_limite integer default 100,
  p_antes timestamptz default null,
  p_antes_id bigint default null
)
returns table (
  id bigint, ocorrido_em timestamptz, ator_id uuid, ator_nome text,
  ator_tipo text, acao text, entidade text, resumo text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode ver a auditoria.';
  end if;
  return query
    select a.id, a.ocorrido_em, a.ator_id, a.ator_nome, a.ator_tipo,
           a.acao, a.entidade, a.resumo
    from public.auditoria_atividade a
    where p_antes is null
       or (a.ocorrido_em, a.id) < (p_antes, coalesce(p_antes_id, 9223372036854775807))
    order by a.ocorrido_em desc, a.id desc
    limit least(greatest(coalesce(p_limite, 100), 1), 200);
end;
$$;
revoke execute on function public.listar_auditoria(integer, timestamptz, bigint) from public;
grant execute on function public.listar_auditoria(integer, timestamptz, bigint)
  to anon, authenticated, service_role;

create or replace function public.auditoria_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_resumo text;
  v_detalhes jsonb := '{}'::jsonb;
  v_ator_id uuid;
  v_ator_nome text;
  v_ator_tipo text;
  v_alvo_nome text;
  v_valor text;
begin
  if tg_table_name = 'lancamentos' then
    v_valor := 'R$ ' || replace(to_char(coalesce(new.valor, old.valor), 'FM999999999990.00'), '.', ',');
    v_detalhes := jsonb_build_object(
      'tipo', coalesce(new.tipo, old.tipo)::text,
      'valor', coalesce(new.valor, old.valor),
      'forma', coalesce(new.forma, old.forma)::text,
      'data', coalesce(new.data, old.data),
      'descricao', coalesce(new.descricao, old.descricao));
    if tg_op = 'INSERT' then
      perform public.auditoria_registrar('lancamento_criado', 'lancamentos', new.id::text,
        format('Salvou %s de %s (%s) em %s%s.',
          case when new.tipo = 'entrada' then 'entrada' else 'saída' end,
          v_valor, new.forma, to_char(new.data, 'DD/MM/YYYY'),
          case when nullif(btrim(new.descricao), '') is not null
               then ' — ' || left(btrim(new.descricao), 80) else '' end),
        v_detalhes);
    elsif tg_op = 'UPDATE' then
      perform public.auditoria_registrar('lancamento_editado', 'lancamentos', new.id::text,
        format('Editou lançamento: %s de %s (%s) em %s%s.',
          case when new.tipo = 'entrada' then 'entrada' else 'saída' end,
          v_valor, new.forma, to_char(new.data, 'DD/MM/YYYY'),
          case when nullif(btrim(new.descricao), '') is not null
               then ' — ' || left(btrim(new.descricao), 80) else '' end),
        v_detalhes);
    else
      perform public.auditoria_registrar('lancamento_excluido', 'lancamentos', old.id::text,
        format('Excluiu %s de %s (%s) de %s%s.',
          case when old.tipo = 'entrada' then 'entrada' else 'saída' end,
          v_valor, old.forma, to_char(old.data, 'DD/MM/YYYY'),
          case when nullif(btrim(old.descricao), '') is not null
               then ' — ' || left(btrim(old.descricao), 80) else '' end),
        v_detalhes);
    end if;

  elsif tg_table_name = 'fechamentos' then
    if tg_op = 'INSERT' then
      perform public.auditoria_registrar('dia_fechado', 'fechamentos', new.data::text,
        format('Fechou o dia %s.', to_char(new.data, 'DD/MM/YYYY')));
    elsif tg_op = 'DELETE' then
      perform public.auditoria_registrar('dia_reaberto', 'fechamentos', old.data::text,
        format('Reabriu o dia %s.', to_char(old.data, 'DD/MM/YYYY')));
    else
      perform public.auditoria_registrar('fechamento_atualizado', 'fechamentos', new.data::text,
        format('Atualizou o fechamento de %s.', to_char(new.data, 'DD/MM/YYYY')));
    end if;

  elsif tg_table_name = 'metas' then
    v_valor := 'R$ ' || replace(to_char(coalesce(new.valor, old.valor), 'FM999999999990.00'), '.', ',');
    if tg_op = 'DELETE' then
      perform public.auditoria_registrar('meta_excluida', 'metas',
        old.ano::text || '-' || old.mes::text,
        format('Excluiu a meta %s de %s (%s).',
          case when old.mes = 0 then 'anual' else 'do mês ' || old.mes end, old.ano, v_valor));
    else
      perform public.auditoria_registrar(
        case when tg_op = 'INSERT' then 'meta_criada' else 'meta_alterada' end,
        'metas', new.ano::text || '-' || new.mes::text,
        format('%s a meta %s de %s para %s.',
          case when tg_op = 'INSERT' then 'Criou' else 'Alterou' end,
          case when new.mes = 0 then 'anual' else 'do mês ' || new.mes end, new.ano, v_valor));
    end if;

  elsif tg_table_name = 'categorias' then
    if tg_op = 'INSERT' then
      perform public.auditoria_registrar('categoria_criada', 'categorias', new.id::text,
        format('Criou a categoria "%s".', new.nome));
    elsif tg_op = 'DELETE' then
      perform public.auditoria_registrar('categoria_excluida', 'categorias', old.id::text,
        format('Excluiu a categoria "%s".', old.nome));
    elsif new.nome is distinct from old.nome or new.ativa is distinct from old.ativa then
      perform public.auditoria_registrar('categoria_alterada', 'categorias', new.id::text,
        case when new.ativa is distinct from old.ativa
             then format('%s a categoria "%s".',
                    case when new.ativa then 'Ativou' else 'Desativou' end, new.nome)
             else format('Renomeou a categoria "%s" para "%s".', old.nome, new.nome) end);
    end if;

  elsif tg_table_name = 'user_roles' then
    select coalesce(nullif(btrim(nome), ''), email, 'Usuário') into v_alvo_nome
    from public.profiles where id = coalesce(new.user_id, old.user_id);
    if tg_op = 'DELETE' then
      perform public.auditoria_registrar('papel_removido', 'user_roles', old.user_id::text,
        format('Removeu o acesso de %s.', coalesce(v_alvo_nome, 'usuário')));
    else
      perform public.auditoria_registrar('papel_definido', 'user_roles', new.user_id::text,
        format('Definiu %s como %s.', coalesce(v_alvo_nome, 'usuário'),
          case when new.role = 'admin' then 'administrador' else 'funcionário' end));
    end if;

  elsif tg_table_name = 'profiles' then
    if tg_op = 'UPDATE' and new.nome is distinct from old.nome then
      perform public.auditoria_registrar('perfil_alterado', 'profiles', new.id::text,
        format('Alterou o nome exibido para "%s".', coalesce(new.nome, '')),
        '{}'::jsonb, new.id, coalesce(new.nome, old.nome), 'email');
    end if;

  elsif tg_table_name = 'acessos_dispositivo' then
    if tg_op = 'INSERT' then
      perform public.auditoria_registrar('acesso_solicitado', 'acessos_dispositivo', new.id::text,
        'Solicitou acesso sem PIN neste aparelho.',
        '{}'::jsonb, new.id, new.nome, 'dispositivo');
    elsif tg_op = 'UPDATE' then
      if new.status is distinct from old.status then
        if new.status = 'aprovado' then
          v_resumo := format('Aprovou o aparelho de %s como %s (autorização até %s).',
            new.nome,
            case when new.papel = 'admin' then 'administrador' else 'funcionário' end,
            coalesce(to_char(new.sessao_expira_em at time zone 'America/Bahia', 'DD/MM/YYYY'), '—'));
        elsif new.status = 'recusado' then
          v_resumo := format('Recusou a solicitação de %s.', new.nome);
        elsif new.status = 'revogado' then
          v_resumo := format('Revogou o aparelho de %s.', new.nome);
        elsif new.status = 'expirado' and old.status = 'aprovado' then
          v_resumo := format('Autorização mensal de %s venceu; precisa solicitar e ser aprovada de novo.', new.nome);
          v_ator_id := new.id; v_ator_nome := new.nome; v_ator_tipo := 'dispositivo';
        elsif new.status = 'expirado' then
          v_resumo := format('Solicitação de %s expirou sem aprovação.', new.nome);
          v_ator_id := new.id; v_ator_nome := new.nome; v_ator_tipo := 'dispositivo';
        else
          v_resumo := format('Alterou o acesso de %s para %s.', new.nome, new.status);
        end if;
        perform public.auditoria_registrar('acesso_' || new.status, 'acessos_dispositivo',
          new.id::text, v_resumo, '{}'::jsonb, v_ator_id, v_ator_nome, v_ator_tipo);
      elsif new.nome is distinct from old.nome then
        perform public.auditoria_registrar('perfil_alterado', 'acessos_dispositivo', new.id::text,
          format('Alterou o nome exibido para "%s".', new.nome),
          '{}'::jsonb, new.id, new.nome, 'dispositivo');
      end if;
      -- Atualizações só de ultimo_uso_em/sessao_expira_em não geram registro.
    end if;
  end if;

  return coalesce(new, old);
end;
$$;
revoke execute on function public.auditoria_trigger() from public, anon, authenticated;
grant execute on function public.auditoria_trigger() to service_role;

drop trigger if exists auditoria_lancamentos on public.lancamentos;
create trigger auditoria_lancamentos
after insert or update or delete on public.lancamentos
for each row execute function public.auditoria_trigger();

drop trigger if exists auditoria_fechamentos on public.fechamentos;
create trigger auditoria_fechamentos
after insert or update or delete on public.fechamentos
for each row execute function public.auditoria_trigger();

drop trigger if exists auditoria_metas on public.metas;
create trigger auditoria_metas
after insert or update or delete on public.metas
for each row execute function public.auditoria_trigger();

drop trigger if exists auditoria_categorias on public.categorias;
create trigger auditoria_categorias
after insert or update or delete on public.categorias
for each row execute function public.auditoria_trigger();

drop trigger if exists auditoria_user_roles on public.user_roles;
create trigger auditoria_user_roles
after insert or update or delete on public.user_roles
for each row execute function public.auditoria_trigger();

drop trigger if exists auditoria_profiles on public.profiles;
create trigger auditoria_profiles
after update on public.profiles
for each row execute function public.auditoria_trigger();

drop trigger if exists auditoria_acessos_dispositivo on public.acessos_dispositivo;
create trigger auditoria_acessos_dispositivo
after insert or update on public.acessos_dispositivo
for each row execute function public.auditoria_trigger();
