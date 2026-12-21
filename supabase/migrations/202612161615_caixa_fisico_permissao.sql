-- Correção urgente: a policy de leitura de lancamentos_dinheiro chama
-- public.eh_membro_geral(), mas a migration do caixa físico revogou o
-- execute dela de anon/authenticated. Policy é avaliada como o usuário
-- que consulta, então todo carregamento de lançamentos (join com
-- lancamentos_dinheiro) falhava com "permission denied for function
-- eh_membro_geral" para administrador e funcionário, e-mail ou aparelho.
-- A função só devolve um booleano sobre quem chama (security definer),
-- igual a dispositivo_membro()/dispositivo_admin(), que já têm grant.
grant execute on function public.eh_membro_geral() to anon, authenticated, service_role;
