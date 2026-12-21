-- Janela de acesso do funcionário (America/Bahia):
-- segunda a sexta 07:00-17:30, sábado 07:00-12:30, domingo fechado.
-- Fora da janela, funcionário não lê nem escreve dados da loja (RLS/RPC);
-- administrador entra a qualquer hora. A conta/aparelho continua podendo
-- se identificar (perfil/papel/status) para a tela mostrar o bloqueio.

create or replace function public.turno_funcionario_aberto(p_agora timestamptz default now())
returns boolean language sql stable set search_path = public as $$
  select case
    when extract(dow from (p_agora at time zone 'America/Bahia'))::int between 1 and 5
      then (p_agora at time zone 'America/Bahia')::time >= time '07:00'
       and (p_agora at time zone 'America/Bahia')::time <  time '17:31'
    when extract(dow from (p_agora at time zone 'America/Bahia'))::int = 6
      then (p_agora at time zone 'America/Bahia')::time >= time '07:00'
       and (p_agora at time zone 'America/Bahia')::time <  time '12:31'
    else false
  end
$$;
revoke execute on function public.turno_funcionario_aberto(timestamptz) from public;
grant execute on function public.turno_funcionario_aberto(timestamptz)
  to anon, authenticated, service_role;

-- Membro com acesso aos dados AGORA: admin sempre; funcionário só no turno.
create or replace function public.is_member(_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    public.has_role(_user_id, 'admin')
    or (public.has_role(_user_id, 'funcionario') and public.turno_funcionario_aberto()),
    false)
$$;

create or replace function public.dispositivo_membro()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    public.dispositivo_admin()
    or (public.dispositivo_atual_papel() = 'funcionario'
        and public.turno_funcionario_aberto()),
    false)
$$;
grant execute on function public.dispositivo_membro() to anon, authenticated, service_role;

create or replace function public.eh_membro_geral()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (auth.uid() is not null and public.is_member(auth.uid()))
    or public.dispositivo_membro(), false)
$$;
grant execute on function public.eh_membro_geral() to anon, authenticated, service_role;

-- Identificação própria continua possível fora do turno (só o próprio
-- perfil/papel), para a tela saber que é funcionário e mostrar o horário.
drop policy if exists "Próprio perfil sempre visível" on public.profiles;
create policy "Próprio perfil sempre visível" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
drop policy if exists "Próprio papel sempre visível" on public.user_roles;
create policy "Próprio papel sempre visível" on public.user_roles
  for select to authenticated using (user_id = (select auth.uid()));

-- Escrita fora do turno: mensagem clara em vez de negação genérica do RLS.
create or replace function public.garantir_turno_funcionario()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if public.funcionario_caixa() and not public.admin_caixa()
     and not public.turno_funcionario_aberto() then
    raise exception 'Fora do horário de acesso do funcionário. O acesso é de segunda a sexta, das 07:00 às 17:30, e sábado, das 07:00 às 12:30. Administrador pode acessar a qualquer hora.';
  end if;
end;
$$;
revoke execute on function public.garantir_turno_funcionario() from public, anon, authenticated;
grant execute on function public.garantir_turno_funcionario() to service_role;

create or replace function public.turno_funcionario_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.garantir_turno_funcionario();
  return coalesce(new, old);
end;
$$;
revoke execute on function public.turno_funcionario_trigger() from public, anon, authenticated;
grant execute on function public.turno_funcionario_trigger() to service_role;

-- Nome do aparelho/perfil: só a troca de nome é modificação do funcionário;
-- revogar o próprio aparelho e decisões do admin seguem livres.
create or replace function public.turno_nome_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.nome is distinct from old.nome then
    perform public.garantir_turno_funcionario();
  end if;
  return new;
end;
$$;
revoke execute on function public.turno_nome_trigger() from public, anon, authenticated;
grant execute on function public.turno_nome_trigger() to service_role;

do $$
declare
  t text;
begin
  foreach t in array array[
    'lancamentos', 'lancamentos_dinheiro', 'comprovantes_lancamentos',
    'comprovantes_uploads_pendentes', 'categorias', 'metas', 'fechamentos',
    'vendas_anteriores', 'caixa_fisico_movimentos', 'user_roles'
  ] loop
    execute format('drop trigger if exists turno_funcionario_escrita on public.%I', t);
    execute format(
      'create trigger turno_funcionario_escrita '
      'before insert or update or delete on public.%I '
      'for each row execute function public.turno_funcionario_trigger()', t);
  end loop;
end;
$$;

drop trigger if exists turno_funcionario_nome on public.profiles;
create trigger turno_funcionario_nome
  before update on public.profiles
  for each row execute function public.turno_nome_trigger();

drop trigger if exists turno_funcionario_nome on public.acessos_dispositivo;
create trigger turno_funcionario_nome
  before update on public.acessos_dispositivo
  for each row execute function public.turno_nome_trigger();

-- Comprovante: editar fora do turno não pode (admin pode sempre).
create or replace function public.pode_editar_lancamento(p_lancamento_id uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_hoje date := (now() at time zone 'America/Bahia')::date;
  v_sabado date := v_hoje - ((extract(dow from v_hoje)::int + 1) % 7);
begin
  if public.admin_caixa() then
    return exists (select 1 from public.lancamentos l where l.id = p_lancamento_id);
  end if;
  if not public.funcionario_caixa() or not public.turno_funcionario_aberto() then
    return false;
  end if;
  return exists (
    select 1
    from public.lancamentos l
    where l.id = p_lancamento_id
      and l.criado_por = public.ator_caixa_id()
      and l.data between v_sabado and v_hoje
      and not exists (select 1 from public.fechamentos f where f.data = l.data)
  );
end;
$$;

-- Hora oficial para a tela: relógio do servidor, nunca o do aparelho.
create or replace function public.agora_servidor()
returns timestamptz language sql stable set search_path = public as $$
  select now()
$$;
revoke execute on function public.agora_servidor() from public;
grant execute on function public.agora_servidor() to anon, authenticated, service_role;
