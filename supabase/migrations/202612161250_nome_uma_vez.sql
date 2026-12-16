-- Nome exibido: usuario comum altera o proprio nome uma unica vez.
-- Depois disso, somente administrador altera. Administrador nao fica preso
-- pela regra (nem mudando o proprio nome, nem o dos outros; alteracao feita
-- por administrador nao consome a unica chance do usuario).
-- nome_alterado_em nasce NULL para todos: mudancas passadas nao contam,
-- a chance comeca disponivel a partir desta migration. Nomes atuais ficam.

alter table public.profiles
  add column if not exists nome_alterado_em timestamptz;
alter table public.acessos_dispositivo
  add column if not exists nome_alterado_em timestamptz;

-- ===== Contas de e-mail (profiles) =====
create or replace function public.profiles_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_admin boolean := public.eh_admin_geral();
  v_sistema boolean := auth.uid() is null and public.dispositivo_atual_id() is null;
begin
  if tg_op = 'INSERT' then
    if not (v_admin or v_sistema) then new.nome_alterado_em := null; end if;
  else
    new.email := old.email;
    new.id := old.id;
    if new.nome is distinct from old.nome then
      if v_admin or v_sistema then
        -- Administrador/sistema: nao consome nem devolve a chance do usuario.
        new.nome_alterado_em := old.nome_alterado_em;
      elsif auth.uid() is not null and auth.uid() = old.id then
        if old.nome_alterado_em is not null then
          raise exception 'Você já alterou seu nome uma vez. Agora só o administrador pode alterar.';
        end if;
        new.nome_alterado_em := now();
      else
        raise exception 'Só o administrador pode alterar o nome de outra pessoa.';
      end if;
    else
      -- Sem troca de nome, ninguem mexe no carimbo pela porta dos fundos.
      if not (v_admin or v_sistema) then
        new.nome_alterado_em := old.nome_alterado_em;
      end if;
    end if;
  end if;
  if new.nome is not null then
    new.nome := btrim(new.nome);
    if char_length(new.nome) > 80 then raise exception 'Nome muito longo.'; end if;
    if char_length(new.nome) = 0 then raise exception 'Informe seu nome.'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_regras_trigger on public.profiles;
create trigger profiles_regras_trigger
before insert or update on public.profiles
for each row execute function public.profiles_regras();

-- ===== Aparelhos sem PIN (acessos_dispositivo) =====
create or replace function public.acessos_dispositivo_nome_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_admin boolean := public.eh_admin_geral();
  v_sistema boolean := auth.uid() is null and public.dispositivo_atual_id() is null;
  v_proprio boolean := public.dispositivo_atual_id() is not null
    and public.dispositivo_atual_id() = old.id;
begin
  if tg_op = 'INSERT' then
    if not (v_admin or v_sistema) then new.nome_alterado_em := null; end if;
    return new;
  end if;
  if new.nome is distinct from old.nome then
    if v_admin or v_sistema then
      new.nome_alterado_em := old.nome_alterado_em;
    elsif v_proprio then
      if old.nome_alterado_em is not null then
        raise exception 'Você já alterou seu nome uma vez. Agora só o administrador pode alterar.';
      end if;
      new.nome_alterado_em := now();
    else
      raise exception 'Só o administrador pode alterar o nome de outra pessoa.';
    end if;
  else
    if not (v_admin or v_sistema) then
      new.nome_alterado_em := old.nome_alterado_em;
    end if;
  end if;
  new.nome := btrim(coalesce(new.nome, ''));
  if char_length(new.nome) not between 1 and 80 then
    raise exception 'Informe seu nome.';
  end if;
  return new;
end;
$$;
revoke execute on function public.acessos_dispositivo_nome_regras()
  from public, anon, authenticated;
grant execute on function public.acessos_dispositivo_nome_regras() to service_role;
drop trigger if exists acessos_dispositivo_nome_regras_trigger on public.acessos_dispositivo;
create trigger acessos_dispositivo_nome_regras_trigger
before insert or update on public.acessos_dispositivo
for each row execute function public.acessos_dispositivo_nome_regras();

-- Proprio nome pelo aparelho aprovado (a trava de uma vez fica no trigger).
create or replace function public.atualizar_nome_dispositivo(p_nome text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid := public.dispositivo_atual_id();
begin
  if char_length(btrim(coalesce(p_nome, ''))) not between 1 and 80 then
    raise exception 'Informe seu nome.';
  end if;
  if v_id is null then raise exception 'Aparelho não aprovado.'; end if;
  update public.acessos_dispositivo set nome = btrim(p_nome) where id = v_id;
end;
$$;
revoke execute on function public.atualizar_nome_dispositivo(text) from public;
grant execute on function public.atualizar_nome_dispositivo(text)
  to anon, authenticated, service_role;

-- Administrador altera o nome de qualquer pessoa (e-mail ou aparelho),
-- sem consumir a unica chance dela. Auditoria sai pelos triggers.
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

-- ===== Estado do aparelho passa a informar se a chance ja foi usada =====
drop function if exists public.solicitar_acesso_dispositivo(text, text);
create function public.solicitar_acesso_dispositivo(p_nome text, p_secret_hash text)
returns table (
  id uuid, nome text, status text, papel public.app_role, existe_admin boolean,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  sessao_expira_em timestamptz, nome_alterado_em timestamptz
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
      v_row.solicitado_em, v_row.expira_em, v_row.sessao_expira_em,
      v_row.nome_alterado_em;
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
    v_row.solicitado_em, v_row.expira_em, v_row.sessao_expira_em,
    v_row.nome_alterado_em;
end;
$$;
revoke execute on function public.solicitar_acesso_dispositivo(text, text) from public;
grant execute on function public.solicitar_acesso_dispositivo(text, text)
  to anon, authenticated, service_role;

drop function if exists public.status_acesso_dispositivo();
create function public.status_acesso_dispositivo()
returns table (
  id uuid, nome text, status text, papel public.app_role, existe_admin boolean,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  sessao_expira_em timestamptz, nome_alterado_em timestamptz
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
    update public.acessos_dispositivo a set status = 'expirado'
    where a.id = v_row.id returning a.* into v_row;
  elsif v_row.ultimo_uso_em is null or v_row.ultimo_uso_em < now() - interval '5 minutes' then
    update public.acessos_dispositivo a set ultimo_uso_em = now() where a.id = v_row.id returning a.* into v_row;
  end if;
  return query select v_row.id, v_row.nome, v_row.status,
    case when v_row.status = 'aprovado' then v_row.papel else null end,
    public.existe_admin_geral(), v_row.codigo_conferencia_seguro,
    v_row.solicitado_em, v_row.expira_em, v_row.sessao_expira_em,
    v_row.nome_alterado_em;
end;
$$;
revoke execute on function public.status_acesso_dispositivo() from public;
grant execute on function public.status_acesso_dispositivo()
  to anon, authenticated, service_role;

drop function if exists public.listar_acessos_dispositivo();
create function public.listar_acessos_dispositivo()
returns table (
  id uuid, nome text, status text, papel public.app_role,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  aprovado_em timestamptz, ultimo_uso_em timestamptz, sessao_expira_em timestamptz,
  nome_alterado_em timestamptz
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
           a.solicitado_em, a.expira_em, a.aprovado_em, a.ultimo_uso_em, a.sessao_expira_em,
           a.nome_alterado_em
    from public.acessos_dispositivo a
    order by case a.status when 'pendente' then 0 when 'aprovado' then 1 else 2 end,
             a.solicitado_em desc;
end;
$$;
revoke execute on function public.listar_acessos_dispositivo() from public;
grant execute on function public.listar_acessos_dispositivo()
  to anon, authenticated, service_role;

drop function if exists public.listar_pessoas_dispositivo();
create function public.listar_pessoas_dispositivo()
returns table (id uuid, nome text, papel public.app_role, criado_em timestamptz, nome_alterado_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not ((auth.uid() is not null and public.is_member(auth.uid())) or public.dispositivo_membro()) then
    raise exception 'Acesso não liberado.';
  end if;
  return query
    select a.id, a.nome, a.papel, coalesce(a.aprovado_em, a.solicitado_em), a.nome_alterado_em
    from public.acessos_dispositivo a
    where a.status = 'aprovado'
      and (a.sessao_expira_em is null or a.sessao_expira_em > now())
    order by a.nome;
end;
$$;
revoke execute on function public.listar_pessoas_dispositivo() from public;
grant execute on function public.listar_pessoas_dispositivo()
  to anon, authenticated, service_role;

-- Auditoria de nome: ator real (quem alterou), resumo de -> para.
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
        format('Alterou o nome exibido de "%s" para "%s".',
          coalesce(old.nome, ''), coalesce(new.nome, '')),
        jsonb_build_object('nome_anterior', old.nome, 'nome_novo', new.nome,
          'alvo_id', new.id, 'alvo_email', new.email));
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
          format('Alterou o nome exibido de "%s" para "%s".', old.nome, new.nome),
          jsonb_build_object('nome_anterior', old.nome, 'nome_novo', new.nome,
            'alvo_id', new.id));
      end if;
      -- Atualizações só de ultimo_uso_em/sessao_expira_em não geram registro.
    end if;
  end if;

  return coalesce(new, old);
end;
$$;
