# Supabase — Project M / Ion Eletric

Produção: projeto Supabase próprio `ion-eletric-caixa` (Free, São Paulo),
frontend em https://project-m-caixa.vercel.app. Este diretório versiona o
que dá para versionar sem segredo; o que só existe no painel está marcado
como **conferir no painel**.

## Arquivos

- `config.toml` — configuração reproduzível (Auth URLs, confirmação de
  e-mail, senha mínima, rate limits, bucket). Sem segredos.
- `migrations/` — migrations incrementais em ordem de nome.
- `MIGRATIONS.md` — registro do que já foi aplicado e do que está pendente.
- `baseline/README.md` — estado do schema base e procedimento de captura.
- `../scripts/dump-baseline-sanitizado.sh` — dump de schema + sanitização.

## Identidade e papéis (P0, 2026-12-21)

- **Administrador máximo** = conta da loja (Ionilson), reconhecida somente
  pelo UUID gravado em `public.identidade_admin_maximo` (tabela sem acesso
  para `anon`/`authenticated`, RLS ligada sem policies, linha imutável por
  trigger). E-mail — de `auth.users` ou de `profiles` — não concede nem
  retira poder máximo. Cadastrar outra conta com o mesmo e-mail nasce sem
  papel e sem poder.
- **Administrador comum** (Isaias) = `user_roles.role = 'admin'`. Administra
  o caixa, mas não vê boletos/backup/financeiro restrito e não remove nem
  rebaixa o máximo (trigger + `definir_papel` conferem pelo UUID).
- **Aparelho sem PIN** nunca é máximo (`auth.uid()` nulo). Sair, trocar de
  usuário ou bloquear revoga a aprovação do aparelho ativo no servidor
  antes de limpar o segredo local; se a rede falhar, a revogação fica
  pendente no navegador e é tentada ao reabrir, com aviso honesto na tela.
  Trocar para outro aparelho conhecido não revoga esse outro.
- **Cadastro por e-mail** confirma o e-mail pelo link (prova de posse) e
  ainda aguarda aprovação do administrador. O trigger que confirmava
  automaticamente foi removido na migration `202612211600`; contas
  existentes não foram alteradas.

## Auth — intenção versionada x conferir no painel

Versionado em `config.toml`: Site URL de produção, redirect de
`/redefinir-senha`, confirmação de e-mail ligada, signup ligado, senha
mínima de 8, rotação de refresh token, captcha desligado, TOTP
disponível. Pacote B grátis (2026-12-21): rate limits por IP apertados
(login/cadastro 15, refresh 60, verificação 15 por janela; e-mail
2/hora e no máximo 1 a cada 60s), `secure_password_change` ligado,
sessão de e-mail com teto de 7 dias e inatividade de 72h
(`[auth.sessions]`), e logout global ao trocar a senha na tela de
redefinição. Aparelho aprovado sem PIN não usa sessão de e-mail.
Solicitação de aparelho tem limite no banco por origem (hash do IP,
nunca IP em claro): 5/hora, 20/dia, 10 pendentes no total, pendente
expira em 48h (migration `202612211800`). Sem MFA e sem SMTP pago por
decisão do Isaias; captcha gratuito (Turnstile/hCaptcha) continua
pendente de chaves no painel + ajuste do frontend.

**Conferir/aplicar no painel antes de confiar** (não verificável a
partir do repo; `config.toml` não altera o projeto hospedado sozinho):
`mailer_autoconfirm = false` ("Confirm email" ligado), rate limits e
sessões do Pacote B acima, redirects exatos (só produção; remover
localhost se não for usado), SMTP próprio e limites de envio, captcha,
MFA obrigatório para admins, versão maior do Postgres, backup/PITR do
plano, e se Preview da Vercel aponta para banco separado do de
produção.

## Aplicar a migration P0 (202612211600) — roteiro do operador

1. Backup verificável do banco (e registrar onde ficou).
2. Conferir que `202612211430` já está aplicada (ver `MIGRATIONS.md`).
3. Aplicar **somente** `202612211600_identidade_admin_maximo_uuid.sql`, em
   transação única. Ela semeia o UUID pela regra antiga vigente; se não
   houver exatamente um candidato, aborta sem alterar nada — nesse caso,
   investigar a conta da loja antes de tentar de novo, nunca forçar.
4. Verificar (SQL somente leitura):
   - `select count(*) from public.identidade_admin_maximo;` → 1
   - logado como Ionilson: `select public.eh_admin_maximo();` → true;
     como Isaias (admin comum) → false; deslogado/aparelho → false
   - `select tgname from pg_trigger where tgname = 'confirmar_email_automatico';` → vazio
   - `select proname from pg_proc where proname in ('confirmar_email_automatico','normalizar_email_admin');` → vazio
   - grants: `anon`/`authenticated` sem acesso a `identidade_admin_maximo`
5. Só então publicar o frontend novo (ele espera `revogar_proprio_dispositivo`
   retornando boolean e os textos de confirmação de e-mail).
6. Testar na tela: Ionilson vê Área do Administrador/boletos/backup;
   Isaias não vê; sair num aparelho aprovado revoga (reuso exige nova
   aprovação); cadastro novo pede confirmação de e-mail.
7. Atualizar `MIGRATIONS.md` com data/resultado.

## Ambiente novo / staging

Baseline primeiro (`baseline/README.md`), depois as migrations em ordem.
As migrations históricas sanitizadas negam identidade máxima
(fail-closed) e não auto-confirmam e-mail, então o replay não concede
poder por e-mail nem trava por placeholder. Na última migration, informe
o UUID da conta da loja já criada e confirmada, na mesma sessão SQL e
fora do repositório:

```sql
select set_config('app.admin_maximo_uuid', '<uuid-da-conta-da-loja>', false);
-- aplicar 202612211600_identidade_admin_maximo_uuid.sql em seguida
```

Sem esse bootstrap e sem candidato pela regra antiga, a migration aborta
com erro claro e nada é concedido — basta informar o UUID e reaplicar.
