-- Project M: revisão de integridade 21/12/2026.
-- Aplicar SOMENTE após as migrations anteriores, em ambiente de teste primeiro.
-- Não muda o administrador máximo, não apaga dados e não reescreve históricos.
begin;

-- Serializa checagem de status com aprovações/revogações concorrentes.
create or replace function public.status_acesso_dispositivo()
returns table (
  id uuid, nome text, status text, papel public.app_role, existe_admin boolean,
  codigo_conferencia text, solicitado_em timestamptz, expira_em timestamptz,
  sessao_expira_em timestamptz, nome_alterado_em timestamptz
)
language plpgsql security definer set search_path = public as $$
declare v_row public.acessos_dispositivo%rowtype;
begin
  if auth.uid() is not null then return; end if;
  select * into v_row from public.acessos_dispositivo a
  where a.secret_hash = public.dispositivo_secret_hash() for update;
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

-- Compra usa horário oficial, não o relógio do aparelho.
create or replace function public.materiais_carimbo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ator uuid := public.ator_caixa_id();
begin
  if tg_op = 'INSERT' then
    new.criado_por := v_ator;
    new.criado_em := now();
  else
    new.id := old.id;
    new.criado_por := old.criado_por;
    new.criado_em := old.criado_em;
  end if;
  new.nome := btrim(new.nome);
  if tg_table_name = 'materiais_loja' then
    new.quantidade := btrim(coalesce(new.quantidade, ''));
    new.tipo := btrim(coalesce(new.tipo, ''));
    new.grupo := btrim(coalesce(new.grupo, ''));
    if new.secao <> 'tintas' then
      new.quantidade := '';
      new.tipo := '';
    end if;
    if new.secao <> 'fios_cabos' then
      new.grupo := '';
    end if;
    if new.secao = 'tubos' then
      new.comprimento_barra := coalesce(new.comprimento_barra, 6);
      -- Preço por barra é manual: só usa o valor calculado como ponto de
      -- partida quando o cliente antigo não enviou nenhum valor.
      new.preco_barra := coalesce(
        new.preco_barra,
        round(new.preco * new.comprimento_barra, 2));
    else
      new.comprimento_barra := null;
      new.preco_barra := null;
    end if;
  elsif tg_table_name = 'lista_faltas' then
    new.observacao := btrim(coalesce(new.observacao, ''));
    if new.comprado_em is null then
      new.comprado_por := null;
    elsif tg_op = 'INSERT' or old.comprado_em is null then
      new.comprado_por := v_ator;
      new.comprado_em := now();
    else
      new.comprado_por := old.comprado_por;
      new.comprado_em := old.comprado_em;
    end if;
  end if;
  new.atualizado_por := v_ator;
  new.atualizado_em := now();
  return new;
end;
$$;
revoke execute on function public.materiais_carimbo_trigger()
  from public, anon, authenticated;
grant execute on function public.materiais_carimbo_trigger() to service_role;

-- Reenvio de lançamento em dinheiro confirma a mesma venda sem alterar outra.
create or replace function public.salvar_lancamento_dinheiro(
  p_id uuid,
  p_client_id uuid,
  p_data date,
  p_tipo text,
  p_valor numeric,
  p_descricao text,
  p_categoria_id uuid,
  p_entrou jsonb,
  p_saiu jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_admin boolean := public.eh_admin_geral();
  v_id uuid := p_id;
  v_existente public.lancamentos%rowtype;
begin
  if not coalesce(public.eh_membro_geral(), false) then
    raise exception 'Apenas usuários aprovados podem lançar no caixa.';
  end if;
  if p_tipo not in ('entrada', 'saida') then raise exception 'Tipo inválido.'; end if;
  perform pg_advisory_xact_lock(884600);

  if v_id is null and p_client_id is not null then
    select * into v_existente from public.lancamentos where client_id = p_client_id for update;
    if found then
      if v_existente.criado_por is distinct from v_uid
        or v_existente.data is distinct from p_data
        or v_existente.tipo::text is distinct from p_tipo
        or v_existente.forma::text is distinct from 'dinheiro'
        or v_existente.valor is distinct from p_valor
        or v_existente.descricao is distinct from coalesce(p_descricao, '')
        or v_existente.categoria_id is distinct from p_categoria_id
        or not exists (
          select 1 from public.lancamentos_dinheiro d
          where d.lancamento_id = v_existente.id
            and d.entrou = coalesce(p_entrou, '{}'::jsonb)
            and d.saiu = coalesce(p_saiu, '{}'::jsonb)
        ) then
        raise exception 'Este lançamento já foi registrado com dados diferentes. Confira o histórico antes de criar outro.';
      end if;
      -- Reenvio após timeout: retorna o id original sem movimentar a gaveta.
      return v_existente.id;
    end if;
  end if;

  if v_id is null then
    insert into public.lancamentos
      (client_id, data, tipo, valor, forma, parcelas, descricao, categoria_id,
       criado_por, dinheiro_sem_detalhamento)
    values (coalesce(p_client_id, gen_random_uuid()), p_data, p_tipo, p_valor,
            'dinheiro', null, coalesce(p_descricao, ''), p_categoria_id,
            v_uid, false)
    returning id into v_id;
  else
    select * into v_existente from public.lancamentos where id = v_id for update;
    if not found then raise exception 'Lançamento não encontrado.'; end if;
    if not v_admin and v_existente.criado_por is distinct from v_uid then
      raise exception 'Você só pode alterar os seus próprios lançamentos.';
    end if;
    update public.lancamentos
    set data = p_data, tipo = p_tipo, valor = p_valor, forma = 'dinheiro',
        parcelas = null, descricao = coalesce(p_descricao, ''),
        categoria_id = p_categoria_id, dinheiro_sem_detalhamento = false
    where id = v_id;
  end if;

  -- Sem INSERT ... ON CONFLICT: ele dispararia o trigger de INSERT mesmo
  -- no caminho de atualização e movimentaria a gaveta duas vezes.
  if exists (select 1 from public.lancamentos_dinheiro where lancamento_id = v_id) then
    update public.lancamentos_dinheiro
    set entrou = coalesce(p_entrou, '{}'::jsonb), saiu = coalesce(p_saiu, '{}'::jsonb)
    where lancamento_id = v_id;
  else
    insert into public.lancamentos_dinheiro (lancamento_id, entrou, saiu)
    values (v_id, coalesce(p_entrou, '{}'::jsonb), coalesce(p_saiu, '{}'::jsonb));
  end if;

  return v_id;
end;
$$;
revoke execute on function public.salvar_lancamento_dinheiro(uuid, uuid, date, text, numeric, text, uuid, jsonb, jsonb) from public;
grant execute on function public.salvar_lancamento_dinheiro(uuid, uuid, date, text, numeric, text, uuid, jsonb, jsonb)
  to anon, authenticated, service_role;

-- Conversão dinheiro -> outra forma: estorno + forma + desconto em uma operação.
create or replace function public.atualizar_lancamento_removendo_dinheiro_v2(
  p_id uuid,
  p_data date,
  p_tipo text,
  p_valor numeric,
  p_forma text,
  p_bandeira text default null,
  p_parcelas integer default 1,
  p_descricao text default '',
  p_categoria_id uuid default null,
  p_taxa_desconto_valor numeric default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := coalesce(auth.uid(), public.dispositivo_atual_id());
  v_existente public.lancamentos%rowtype;
begin
  if not public.eh_membro_geral() then
    raise exception 'Apenas usuários aprovados podem lançar no caixa.';
  end if;
  if p_forma = 'dinheiro' then
    raise exception 'Para continuar em dinheiro, use o detalhamento por denominação.';
  end if;
  if p_bandeira is not null
     and p_bandeira !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception 'Bandeira inválida.';
  end if;
  if p_taxa_desconto_valor is not null and
    (p_tipo <> 'entrada' or p_forma not in ('debito', 'credito')
      or p_taxa_desconto_valor < 0 or p_taxa_desconto_valor > p_valor) then
    raise exception 'Desconto manual inválido.';
  end if;
  perform pg_advisory_xact_lock(884600);
  select * into v_existente from public.lancamentos where id = p_id for update;
  if not found then raise exception 'Lançamento não encontrado.'; end if;
  if not public.eh_admin_geral() and v_existente.criado_por is distinct from v_uid then
    raise exception 'Você só pode alterar os seus próprios lançamentos.';
  end if;
  delete from public.lancamentos_dinheiro where lancamento_id = p_id;
  update public.lancamentos
  set data = p_data, tipo = p_tipo, valor = p_valor, forma = p_forma,
      bandeira = case when p_tipo = 'entrada' and p_forma in ('debito', 'credito')
                      then p_bandeira else null end,
      taxa_manual = p_taxa_desconto_valor is not null,
      taxa_desconto_valor = p_taxa_desconto_valor,
      taxa_percentual = null,
      parcelas = p_parcelas, descricao = coalesce(p_descricao, ''),
      categoria_id = p_categoria_id, dinheiro_sem_detalhamento = false
  where id = p_id;
  return p_id;
end;
$$;
revoke execute on function public.atualizar_lancamento_removendo_dinheiro_v2(
  uuid, date, text, numeric, text, text, integer, text, uuid, numeric) from public;
grant execute on function public.atualizar_lancamento_removendo_dinheiro_v2(
  uuid, date, text, numeric, text, text, integer, text, uuid, numeric)
  to anon, authenticated, service_role;

-- Grava as taxas gerais e das bandeiras em uma transação. Erro em uma
-- linha reverte tudo. Mantém triggers, auditoria e a regra de acesso admin.
create or replace function public.salvar_taxas_atomico(
  p_geral jsonb, p_bandeiras jsonb
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.admin_caixa(), false) then
    raise exception 'Apenas o administrador pode alterar taxas.';
  end if;
  if jsonb_typeof(p_geral) is distinct from 'object'
     or jsonb_typeof(p_bandeiras) is distinct from 'array' then
    raise exception 'Configuração de taxas inválida.';
  end if;
  perform pg_advisory_xact_lock(884621);
  insert into public.config_taxas (
    id, taxa_debito, taxa_credito, dias_recebimento_debito, dias_recebimento_credito
  ) values (
    true, (p_geral->>'taxa_debito')::numeric, (p_geral->>'taxa_credito')::numeric,
    (p_geral->>'dias_recebimento_debito')::integer, (p_geral->>'dias_recebimento_credito')::integer
  ) on conflict (id) do update set
    taxa_debito = excluded.taxa_debito, taxa_credito = excluded.taxa_credito,
    dias_recebimento_debito = excluded.dias_recebimento_debito,
    dias_recebimento_credito = excluded.dias_recebimento_credito;

  insert into public.config_taxas_bandeiras (
    bandeira, rotulo, taxa_debito, taxa_credito, taxa_credito_parcelado,
    dias_recebimento_debito, dias_recebimento_credito
  )
  select bandeira, rotulo, taxa_debito, taxa_credito, taxa_credito_parcelado,
         dias_recebimento_debito, dias_recebimento_credito
    from jsonb_to_recordset(p_bandeiras) as r(
      bandeira text, rotulo text, taxa_debito numeric, taxa_credito numeric,
      taxa_credito_parcelado numeric, dias_recebimento_debito integer, dias_recebimento_credito integer
    )
  on conflict (bandeira) do update set
    rotulo = excluded.rotulo, taxa_debito = excluded.taxa_debito,
    taxa_credito = excluded.taxa_credito, taxa_credito_parcelado = excluded.taxa_credito_parcelado,
    dias_recebimento_debito = excluded.dias_recebimento_debito,
    dias_recebimento_credito = excluded.dias_recebimento_credito;
end;
$$;
revoke execute on function public.salvar_taxas_atomico(jsonb, jsonb) from public;
grant execute on function public.salvar_taxas_atomico(jsonb, jsonb) to anon, authenticated, service_role;

-- Backup JSON inclui as tabelas de materiais e faltas, sem expor segredos.
create or replace function public.exportar_backup()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_backup jsonb;
begin
  if not public.eh_admin_maximo() then
    raise exception 'Apenas o administrador máximo pode exportar o backup.';
  end if;

  v_backup := jsonb_build_object(
    'versao', 3,
    'gerado_em', now(),
    'tabelas', jsonb_build_object(
      'lancamentos', (select coalesce(jsonb_agg(to_jsonb(l) order by l.data, l.criado_em), '[]'::jsonb)
                      from public.lancamentos l),
      'lancamentos_dinheiro', (select coalesce(jsonb_agg(to_jsonb(d)), '[]'::jsonb)
                      from public.lancamentos_dinheiro d),
      'categorias', (select coalesce(jsonb_agg(to_jsonb(c) order by c.ordem, c.nome), '[]'::jsonb)
                      from public.categorias c),
      'metas', (select coalesce(jsonb_agg(to_jsonb(m) order by m.ano, m.mes), '[]'::jsonb)
                      from public.metas m),
      'fechamentos', (select coalesce(jsonb_agg(to_jsonb(f) order by f.data), '[]'::jsonb)
                      from public.fechamentos f),
      'fechamentos_conferencia', (select coalesce(jsonb_agg(to_jsonb(f) order by f.data), '[]'::jsonb)
                      from public.fechamentos_conferencia f),
      'vendas_anteriores', (select coalesce(jsonb_agg(to_jsonb(v) order by v.ano, v.mes), '[]'::jsonb)
                      from public.vendas_anteriores v),
      'boletos', (select coalesce(jsonb_agg(to_jsonb(b) order by b.vencimento), '[]'::jsonb)
                      from public.boletos b),
      'contas_receber', (select coalesce(jsonb_agg(to_jsonb(c) order by c.vencimento), '[]'::jsonb)
                      from public.contas_receber c),
      'contas_fixas_recorrentes', (select coalesce(jsonb_agg(to_jsonb(c) order by c.nome), '[]'::jsonb)
                      from public.contas_fixas_recorrentes c),
      'saldos_contas', (select coalesce(jsonb_agg(to_jsonb(s) order by s.nome), '[]'::jsonb)
                      from public.saldos_contas s),
      'config_taxas', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
                      from public.config_taxas c),
      'config_taxas_bandeiras', (select coalesce(jsonb_agg(to_jsonb(c) order by c.bandeira), '[]'::jsonb)
                      from public.config_taxas_bandeiras c),
      'loja_configuracao', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
                      from public.loja_configuracao c),
      'caixa_fisico_movimentos', (select coalesce(jsonb_agg(to_jsonb(m) order by m.id), '[]'::jsonb)
                      from public.caixa_fisico_movimentos m),
      'comprovantes_lancamentos', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
                      from public.comprovantes_lancamentos c),
      'materiais_loja', (select coalesce(jsonb_agg(to_jsonb(m) order by m.secao, m.nome), '[]'::jsonb)
                         from public.materiais_loja m),
      'lista_faltas', (select coalesce(jsonb_agg(to_jsonb(f) order by f.criado_em), '[]'::jsonb)
                       from public.lista_faltas f),
      'profiles', (select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb)
                      from public.profiles p),
      'user_roles', (select coalesce(jsonb_agg(to_jsonb(u)), '[]'::jsonb)
                      from public.user_roles u),
      'acessos_dispositivo', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', a.id, 'nome', a.nome, 'status', a.status,
                        'papel', a.papel, 'solicitado_em', a.solicitado_em,
                        'aprovado_em', a.aprovado_em,
                        'sessao_expira_em', a.sessao_expira_em)), '[]'::jsonb)
                      from public.acessos_dispositivo a),
      'auditoria_atividade', (select coalesce(jsonb_agg(to_jsonb(a) order by a.id), '[]'::jsonb)
                      from public.auditoria_atividade a)
    )
  );

  insert into public.backup_registros (criado_por, tamanho_bytes)
  values (auth.uid(), octet_length(v_backup::text));
  perform public.auditoria_registrar(
    'backup_exportado', 'backup_registros', null,
    format('Exportou o backup completo da loja (%s bytes).',
           octet_length(v_backup::text)),
    jsonb_build_object('tamanho_bytes', octet_length(v_backup::text)));

  return v_backup;
end;
$$;
revoke execute on function public.exportar_backup() from public, anon;
grant execute on function public.exportar_backup() to authenticated, service_role;

commit;
