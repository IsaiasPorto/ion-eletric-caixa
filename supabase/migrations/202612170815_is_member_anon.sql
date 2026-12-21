-- Correção 2026-12-17: aparelho aprovado (role anon + segredo no cabeçalho)
-- recebia "Você não tem permissão para fazer isso" ao abrir o Caixa.
--
-- Causa: a policy de leitura de public.vendas_anteriores chama
-- public.is_member(auth.uid()). Policy é avaliada como quem consulta, e
-- is_member/has_role (funções antigas, da base anterior) só tinham execute
-- para authenticated — para anon o banco respondia
-- "permission denied for function is_member" (42501), derrubando o
-- carregamento principal inteiro. Reproduzido em produção via REST:
-- anon em vendas_anteriores = 401 permission denied for function is_member;
-- authenticated = 200.
--
-- As funções só devolvem booleano sobre o usuário informado
-- (security definer), igual a eh_membro_geral()/dispositivo_membro(),
-- que já têm grant para anon/authenticated. Liberar o execute não libera
-- dado nenhum: quem protege continua sendo a policy/RLS.
grant execute on function public.is_member(uuid)
  to anon, authenticated, service_role;
grant execute on function public.has_role(uuid, public.app_role)
  to anon, authenticated, service_role;
