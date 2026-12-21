-- Conta por e-mail sem confirmação por link (2026-12-16).
-- O usuário determinou: nada de confirmar link; quem libera é o outro
-- administrador, aprovando em Configurações → Contas com e-mail.
-- A configuração "Confirm email" do Supabase Auth (mailer_autoconfirm)
-- só muda pelo dashboard/Management API com token pessoal, que não está
-- disponível neste ambiente. Este trigger produz o mesmo efeito prático:
-- toda conta nova já nasce com o e-mail confirmado e consegue entrar,
-- ficando na tela "Aguardando aprovação" até um admin definir o papel.
-- Se um dia o toggle do dashboard for desligado, o trigger vira redundante
-- e inofensivo. Aplicada em produção em 2026-12-16 via ponte temporária;
-- a conta da loja que estava travada sem confirmação foi confirmada
-- manualmente no mesmo dia (sem aprovar papel nenhum).
create or replace function public.confirmar_email_automatico()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is null then
    new.email_confirmed_at := now();
    new.confirmation_token := '';
    new.confirmation_sent_at := null;
  end if;
  return new;
end;
$$;

revoke execute on function public.confirmar_email_automatico() from public, anon, authenticated;

drop trigger if exists confirmar_email_automatico on auth.users;
create trigger confirmar_email_automatico
  before insert on auth.users
  for each row execute function public.confirmar_email_automatico();
