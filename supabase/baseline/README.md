# Baseline do schema — pendência de captura de produção

**Estado: baseline completo NÃO capturado.** As migrations de
`../migrations/` são incrementais e pressupõem objetos criados antes delas
(tabelas iniciais como `profiles`, `user_roles`, `lancamentos`,
`categorias`, `metas`, `fechamentos`; enum `app_role`; funções como
`has_role`, `is_member`, `admin_caixa`; trigger de criação de perfil no
Auth; policies e grants iniciais). Sem o baseline, um ambiente novo não é
reconstruível só a partir deste repositório — esta é a pendência, não um
detalhe escondido.

## Como capturar (operador, com acesso ao projeto Supabase)

1. Com a CLI do Supabase logada e o projeto linkado (ou com `DATABASE_URL`
   de leitura no ambiente, nunca gravada no repo), rode:
   `scripts/dump-baseline-sanitizado.sh`
2. O script gera, **fora do repositório** por padrão:
   - `baseline-bruto.sql` — dump de schema (public + objetos de auth/storage
     relevantes), **sem dados**;
   - `baseline-sanitizado.sql` — cópia com e-mails e UUIDs redigidos.
3. Revise o sanitizado linha a linha antes de qualquer commit: procure
   e-mail real, UUID real, nome de pessoa, chave, URL com token. Redação
   automática é rede de segurança, não revisão.
4. Só depois da revisão, copie para `supabase/baseline/baseline.sql`,
   teste a restauração num projeto descartável (baseline → migrations →
   bootstrap do UUID do máximo → smoke test por papel) e registre o
   resultado em `../MIGRATIONS.md`.

## O que o baseline precisa conter

- Tabelas/enum/constraints/índices iniciais e RLS + policies + grants.
- Funções/triggers iniciais, incluindo criação de perfil a partir do Auth.
- Bucket `comprovantes-saidas` e policies de `storage.objects`.
- Publicação `supabase_realtime` com as tabelas do caixa.
- Nada de dados, hashes de senha, segredos de aparelho ou identidade real:
  o UUID do administrador máximo entra só pelo bootstrap fora do repo.

Enquanto a captura não acontece, trate qualquer "staging fiel" como não
comprovado e não reaplique migrations históricas em produção.
