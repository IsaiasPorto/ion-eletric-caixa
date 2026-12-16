-- Semana da loja: sábado a sexta. O sábado seguinte abre um novo ciclo.
-- Dia futuro (America/Bahia) não recebe lançamento de ninguém, nem do
-- administrador, em INSERT/UPDATE. Excluir lançamento futuro já existente
-- continua permitido para limpeza.
-- Recria somente a função de regras de lançamento, preservando lock por data,
-- fechamento, categoria/descrição, autoria, retroativo e auditoria existentes.
create or replace function public.lancamentos_regras()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_admin boolean := (auth.uid() is not null and public.has_role(auth.uid(), 'admin'))
                     or public.dispositivo_admin();
  v_funcionario boolean := (auth.uid() is not null and public.has_role(auth.uid(), 'funcionario'))
                           or public.dispositivo_atual_papel() = 'funcionario';
  v_hoje date := (now() at time zone 'America/Bahia')::date;
  -- extract(dow): domingo=0 ... sábado=6; volta até o sábado do ciclo atual.
  v_sabado date := v_hoje - ((extract(dow from v_hoje)::int + 1) % 7);
begin
  if tg_op = 'DELETE' then
    perform pg_advisory_xact_lock(884500, (old.data - date '2000-01-01'));
    if not v_admin and exists (select 1 from public.fechamentos where data = old.data) then
      raise exception 'Este dia está fechado. Só o administrador pode alterar.';
    end if;
    if v_funcionario and (old.data < v_sabado or old.data > v_hoje) then
      raise exception 'Funcionário só pode alterar lançamentos da semana atual.';
    end if;
    return old;
  end if;

  if new.data > v_hoje then
    raise exception 'Não é possível lançar em dia futuro. Espere o dia chegar.';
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
  if v_funcionario and (new.data < v_sabado or new.data > v_hoje) then
    raise exception 'Funcionário só pode lançar do sábado da semana atual até hoje.';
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
    if v_funcionario and (old.data < v_sabado or old.data > v_hoje) then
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
