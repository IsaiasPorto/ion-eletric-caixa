-- HISTÓRICO SANITIZADO (2026-12-21): esta migration originalmente criava um
-- trigger que confirmava automaticamente o e-mail de todo cadastro novo.
-- Isso foi removido por segurança (P0): cadastro novo precisa provar posse
-- da caixa postal no Supabase Auth e ainda ser aprovado pelo administrador.
-- Em produção, quem remove o trigger é
-- 202612211600_identidade_admin_maximo_uuid.sql; este arquivo, se reaplicado
-- num ambiente novo, apenas garante que o trigger NÃO exista. Contas
-- existentes não são alteradas.
drop trigger if exists confirmar_email_automatico on auth.users;
drop function if exists public.confirmar_email_automatico();
