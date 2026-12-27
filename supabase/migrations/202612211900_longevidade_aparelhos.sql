-- Longevidade gratuita (2026-12-21): renovação antecipada de aparelho.
-- Não há autoaprovação nem renovação pelo uso. Somente administrador,
-- somente aparelho aprovado e somente nos últimos 7 dias antes do
-- vencimento. A extensão é de 30 dias a partir do vencimento atual,
-- preservando papel, segredo e código de conferência.

create or replace function public.decidir_acesso_dispositivo(
  p_id uuid,
  p_acao text,
  p_papel text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.acessos_dispositivo%rowtype;
  v_novo_vencimento timestamptz;
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode decidir acessos.';
  end if;
  if p_acao not in ('aprovar', 'recusar', 'revogar', 'reativar', 'renovar') then
    raise exception 'Ação inválida.';
  end if;
  if p_acao in ('aprovar', 'reativar')
     and coalesce(p_papel, '') not in ('admin', 'funcionario') then
    raise exception 'Perfil inválido.';
  end if;

  perform pg_advisory_xact_lock(884422);
  select * into v_row
  from public.acessos_dispositivo a
  where a.id = p_id
  for update;
  if not found then
    raise exception 'Solicitação não encontrada.';
  end if;

  if p_acao = 'aprovar' and not (
    v_row.status = 'pendente'
    and (v_row.expira_em is null or v_row.expira_em > now())
  ) then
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
  if p_acao = 'renovar' and not (
    v_row.status = 'aprovado'
    and v_row.sessao_expira_em is not null
    and v_row.sessao_expira_em > now()
    and v_row.sessao_expira_em <= now() + interval '7 days'
  ) then
    raise exception 'Renovação disponível somente para aparelho aprovado nos últimos 7 dias antes do vencimento.';
  end if;
  if v_row.status = 'aprovado'
     and v_row.papel = 'admin'
     and public.admins_validos() <= 1
     and p_acao = 'revogar' then
    raise exception 'Não é possível remover o último administrador.';
  end if;

  if p_acao in ('aprovar', 'reativar') then
    update public.acessos_dispositivo
    set status = 'aprovado',
        papel = p_papel::public.app_role,
        aprovado_por = coalesce(auth.uid(), public.dispositivo_atual_id()),
        aprovado_em = now(),
        expira_em = null,
        revogado_em = null,
        sessao_expira_em = now() + interval '30 days'
    where id = p_id;
    if p_papel = 'admin' then
      perform public.marcar_ja_teve_admin();
    end if;
  elsif p_acao = 'renovar' then
    v_novo_vencimento := v_row.sessao_expira_em + interval '30 days';
    update public.acessos_dispositivo
    set sessao_expira_em = v_novo_vencimento,
        aprovado_por = coalesce(auth.uid(), public.dispositivo_atual_id()),
        aprovado_em = now()
    where id = p_id;
    perform public.auditoria_registrar(
      'acesso_renovado',
      'acessos_dispositivo',
      v_row.id::text,
      format(
        'Renovou o aparelho de %s como %s (autorização até %s).',
        v_row.nome,
        case when v_row.papel = 'admin' then 'administrador' else 'funcionário' end,
        to_char(v_novo_vencimento at time zone 'America/Bahia', 'DD/MM/YYYY')
      )
    );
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

revoke execute on function public.decidir_acesso_dispositivo(uuid, text, text)
  from public;
grant execute on function public.decidir_acesso_dispositivo(uuid, text, text)
  to anon, authenticated, service_role;
