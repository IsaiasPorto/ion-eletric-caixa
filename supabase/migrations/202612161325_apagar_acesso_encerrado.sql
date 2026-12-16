-- Apagar da lista de acessos uma autorizacao ja encerrada.
-- Somente administrador; somente revogado, recusado ou expirado.
-- Nao apaga lancamentos nem qualquer dado do caixa: remove apenas a linha
-- da solicitacao/autorizacao do aparelho. A exclusao fica registrada de
-- forma minima na auditoria de seguranca, sem recriar a solicitacao.

create or replace function public.apagar_acesso_dispositivo(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_row public.acessos_dispositivo%rowtype;
  v_rotulo text;
begin
  if not public.eh_admin_geral() then
    raise exception 'Apenas o administrador pode apagar solicitações de acesso.';
  end if;

  select * into v_row
  from public.acessos_dispositivo a
  where a.id = p_id
  for update;

  if not found then
    raise exception 'Solicitação de acesso não encontrada.';
  end if;

  if v_row.status not in ('revogado', 'recusado', 'expirado') then
    raise exception 'Só é possível apagar uma autorização revogada, recusada ou expirada.';
  end if;

  v_rotulo := case v_row.status
    when 'revogado' then 'revogada'
    when 'recusado' then 'recusada'
    else 'expirada'
  end;

  perform public.auditoria_registrar(
    'acesso_apagado',
    'acessos_dispositivo',
    v_row.id::text,
    format('Apagou da lista de acessos a autorização %s de %s.', v_rotulo, v_row.nome),
    jsonb_build_object('status_anterior', v_row.status, 'alvo_id', v_row.id)
  );

  delete from public.acessos_dispositivo where id = v_row.id;
end;
$$;

revoke execute on function public.apagar_acesso_dispositivo(uuid) from public;
grant execute on function public.apagar_acesso_dispositivo(uuid)
  to anon, authenticated, service_role;
