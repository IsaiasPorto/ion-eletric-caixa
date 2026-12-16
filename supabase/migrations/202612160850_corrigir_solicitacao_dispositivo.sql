-- Correção urgente: RETURNS TABLE cria variáveis PL/pgSQL com os mesmos nomes
-- das colunas (id, nome, status, papel). Qualificar as colunas evita o erro
-- 42702 "column reference status is ambiguous" ao solicitar aprovação.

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

  select a.* into v_row
  from public.acessos_dispositivo a
  where a.secret_hash = p_secret_hash;
  if found then
    return query select v_row.id, v_row.nome, v_row.status, v_row.papel,
      public.existe_admin_geral(), v_row.codigo_conferencia, v_row.solicitado_em,
      v_row.expira_em, v_row.sessao_expira_em;
    return;
  end if;

  if (select count(*) from public.acessos_dispositivo a where a.status = 'pendente') >= 100 then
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
  select a.* into v_row
  from public.acessos_dispositivo a
  where a.secret_hash = public.dispositivo_secret_hash();
  if not found then return; end if;

  if v_row.status = 'pendente' and v_row.expira_em is not null and v_row.expira_em <= now() then
    update public.acessos_dispositivo a set status = 'expirado' where a.id = v_row.id
    returning a.* into v_row;
  elsif v_row.status = 'aprovado' and v_row.sessao_expira_em is not null and v_row.sessao_expira_em <= now() then
    update public.acessos_dispositivo a set status = 'expirado', sessao_expira_em = null where a.id = v_row.id
    returning a.* into v_row;
  elsif v_row.ultimo_uso_em is null or v_row.ultimo_uso_em < now() - interval '5 minutes' then
    update public.acessos_dispositivo a set ultimo_uso_em = now() where a.id = v_row.id
    returning a.* into v_row;
  end if;

  return query select v_row.id, v_row.nome, v_row.status,
    case when v_row.status = 'aprovado' then v_row.papel else null end,
    public.existe_admin_geral(), v_row.codigo_conferencia, v_row.solicitado_em,
    v_row.expira_em, v_row.sessao_expira_em;
end;
$$;

revoke execute on function public.solicitar_acesso_dispositivo(text, text) from public;
revoke execute on function public.status_acesso_dispositivo() from public;
grant execute on function public.solicitar_acesso_dispositivo(text, text) to anon, authenticated, service_role;
grant execute on function public.status_acesso_dispositivo() to anon, authenticated, service_role;
