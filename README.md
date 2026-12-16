# Ion Eletric — Caixa da Loja

Aplicativo web para substituir o caderno de caixa da loja: lançamentos diários de entradas e saídas, metas mensais e anuais, histórico agrupado, relatórios, fechamento do dia e exportações para Excel, CSV e PDF.

> Este repositório contém somente o código-fonte. Nenhum dado real do caixa, conta de usuário, senha ou chave secreta está incluído.

## Funcionalidades

- Lançamentos por dia, mês e ano, com débito, crédito, Pix e dinheiro.
- Dinheiro em múltiplos de R$ 50.
- Semana da loja de sábado a sexta-feira; dias futuros bloqueados.
- Metas com valores lançados no site e valores anteriores separados.
- Histórico agrupado por ano, mês e dia, busca e filtros.
- Relatórios com indicadores, gráficos em cores vibrantes e bem distintas por forma de pagamento e exportação em PDF, XLSX e CSV.
- Comprovante privado (foto ou arquivo) anexado às saídas.
- Acesso de administrador e funcionários, incluindo aparelhos aprovados sem PIN por período limitado.
- Acesso revogado fica sem nenhuma ação do caixa, somente **Sair** ou **Trocar de usuário**; o administrador pode apagar autorizações revogadas, recusadas ou expiradas da lista de acessos.
- Auditoria de acessos e alterações para administradores.
- Layout responsivo para computador e celular.

## Stack

- React, TypeScript e Vite
- Supabase (PostgreSQL, Auth, Row Level Security, Realtime e Storage privado)
- Vercel para hospedagem do frontend
- Vitest para testes

- No celular, navegação, filtros da auditoria, presets dos Relatórios e dias da semana são carrosséis em loop contínuo: deslizam devagar sempre no mesmo sentido e emendam o fim no início sem salto, pausando ao tocar/focar e respeitando `prefers-reduced-motion`.

## Como rodar localmente

Pré-requisitos: Node.js e npm.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Preencha o `.env.local` com os valores do seu projeto Supabase:

```dotenv
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

A chave *publishable* é a chave pública do frontend. Nunca coloque chave secreta, `service_role`, senha de banco ou token de acesso em variáveis `VITE_*`, no código ou neste repositório.

Outros comandos:

```bash
npm test
npm run typecheck
npm run build
npm run preview
```

## Supabase e migrations

As migrations incrementais ficam em `supabase/migrations/` e devem ser aplicadas em ordem cronológica pelo nome do arquivo, usando a CLI ou o SQL Editor do Supabase.

Elas cobrem, entre outros pontos, acesso por aparelho, auditoria, semana da loja, valores anteriores, regra de alteração de nome e comprovantes privados das saídas. As policies de Row Level Security e as funções RPC fazem parte da proteção: visitante e usuário não liberado não devem conseguir ler os dados do caixa.

Para uma instalação nova, revise as migrations antes de aplicar e configure também no Supabase:

- Auth e URLs de redirecionamento do ambiente publicado;
- bucket privado de comprovantes criado pela migration correspondente;
- primeiro administrador, pelo fluxo de acesso do próprio aplicativo;
- backups e exportações periódicas fora do banco.

## Segurança

- Dados reais ficam no Supabase, fora deste repositório.
- Comprovantes ficam em Storage privado, com acesso por links temporários assinados.
- Segredos de aparelho são guardados no navegador; no banco fica apenas o hash.
- Arquivos `.env*` reais, dependências, builds e registros locais de sincronização são ignorados pelo Git.
- Antes de publicar uma nova versão, revise o diff e rode testes, typecheck e build.

## Estrutura

```text
src/                    interface e regras do aplicativo
src/lib/                dados, cálculos, exportações e testes
supabase/migrations/    migrations incrementais do banco
public/                 logo e favicon
vercel.json             rewrites e cabeçalhos de segurança
```
- Exportações (PDF, Power BI .xlsx e CSVs) abrem uma folha de escolha de período: dia, semana, mês, ano, últimos meses (quantidade escolhível) ou personalizado, já pré-selecionando o recorte da tela e herdando os filtros; o arquivo é gerado com os dados do período escolhido e o nome indica as datas.
