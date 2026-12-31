-- PC loja pode ajustar a contagem do Caixa físico (2026-12-31): a conta
-- do computador da loja (funcionário aprovado) ajusta a gaveta; o ajuste
-- fica registrado com quem fez e quando, visível no histórico das
-- Configurações que o administrador máximo (Ionison) acompanha.

create or replace function public.ajustar_contagem_caixa_fisico(
  p_denominacoes jsonb, p_motivo text default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_alvo jsonb;
  v_saldo jsonb;
  v_delta jsonb;
begin
  if not public.eh_membro_geral() then
    raise exception 'Apenas usuários aprovados podem ajustar a contagem do caixa físico.';
  end if;
  perform pg_advisory_xact_lock(884600);
  v_alvo := public.caixa_fisico_validar_contagem(p_denominacoes);
  v_saldo := public.caixa_fisico_saldo_atual();
  select coalesce(jsonb_object_agg(denom, qtd), '{}'::jsonb) into v_delta
  from (
    select d.denom,
           coalesce((v_alvo ->> d.denom)::bigint, 0)
           - coalesce((v_saldo ->> d.denom)::bigint, 0) as qtd
    from (values ('20000'),('10000'),('5000'),('2000'),('1000'),('500'),('200'),
                 ('100'),('50'),('25'),('10'),('5')) as d(denom)
  ) s where qtd <> 0;
  perform public.caixa_fisico_registrar('ajuste', null, v_delta,
    format('Contagem do caixa físico ajustada para %s (total R$ %s)%s.',
      public.caixa_fisico_resumir(v_alvo),
      replace(to_char(public.caixa_fisico_total_centavos(v_alvo) / 100.0,
                      'FM999999999990.00'), '.', ','),
      case when nullif(btrim(coalesce(p_motivo, '')), '') is not null
           then ' — ' || left(btrim(p_motivo), 200) else '' end));
end;
$$;
revoke execute on function public.ajustar_contagem_caixa_fisico(jsonb, text) from public;
grant execute on function public.ajustar_contagem_caixa_fisico(jsonb, text)
  to anon, authenticated, service_role;
