# Pacote C gratuito — CI, vigias, build-info e uptime

Tudo aqui é gratuito no repositório público
`IsaiasPorto/ion-eletric-caixa`. Nada pago, nenhuma conta externa nova,
nenhum segredo nos workflows. O push continua no lote semanal; estes
arquivos só passam a valer quando o lote com eles for enviado.

## O que foi preparado

| Peça | Arquivo | O que faz |
| --- | --- | --- |
| CI | `.github/workflows/ci.yml` | Em push na `main`, PR e botão manual: `npm ci`, guard de segredos, typecheck, testes, `test:db` (PGlite isolado), build sem variáveis reais e `npm audit` (alta/crítica em produção barra; completa é informativa). Node fixado na linha 26, mesma do build de produção. Permissão só de leitura; não publica nem faz deploy. |
| Guard de segredos | `scripts/verificar-sem-segredos.mjs` | Varre os arquivos versionáveis por formatos de segredo (chave privada, token Supabase/GitHub/AWS, JWT completo, valor de chave privilegiada) e por `.env` real/chave commitados. Nunca imprime o valor achado. Local: `npm run check:segredos`. |
| Pré-publicação local | `npm run check` | O mesmo roteiro do CI (menos o audit, que depende do registro npm) para rodar antes de publicar. |
| Dependabot | `.github/dependabot.yml` | PRs semanais (segunda 09:00, Bahia) de npm e GitHub Actions; minor/patch agrupados, major separado, no máximo 5 PRs abertos. Nada mergeia sozinho: cada PR passa pelo CI e espera aprovação. |
| CodeQL | `.github/workflows/codeql.yml` | Análise estática de segurança JS/TS (`security-extended`) em push/PR, semanal e manual. Gratuito em repo público. |
| Uptime | `.github/workflows/uptime.yml` | A cada 30 min o GitHub visita `https://project-m-caixa.vercel.app/`, exige HTTP 200 + título `Ion Eletric` (3 tentativas), registra a meta `ion-build` e chama a RPC pública `agora_servidor()` no Supabase (só devolve a hora do servidor; sem login, sem ler lançamentos e sem alterar dados). A atividade regular no banco evita a pausa por baixa atividade do plano gratuito. A chave publishable é pública por desenho; nenhum segredo é usado. |
| Build-info | `src/lib/buildInfo.ts`, `vite.config.ts` | Versão + commit curto + ambiente + data/hora de build, discretos no login, no rodapé e na tela de erro, e na meta `ion-build` do HTML. Só valores sanitizados de lista fechada; nenhuma chave, URL do banco ou dado da loja. Build local mostra `local` no lugar do commit. |

## Ativação no painel do GitHub (uma vez, depois do push do lote)

Os workflows e o Dependabot de versões ligam sozinhos com o push.
Estes interruptores só existem no painel — nenhum workflow os liga:

1. Abra o repositório → **Settings** → **Security** (em contas antigas:
   **Code security and analysis**).
2. **Dependabot alerts**: **Enable**.
3. **Dependabot security updates**: **Enable** (PR automático só para
   corrigir vulnerabilidade conhecida; continua exigindo merge humano).
4. **Secret scanning**: **Enable** — gratuito em repositório público.
5. **Push protection** (dentro de Secret scanning): **Enable** — barra
   o push que contenha segredo reconhecido, antes de ele virar público.
6. **Code scanning / CodeQL**: como o repositório já leva o workflow
   `codeql.yml` (advanced setup), **não** ligue também o *default setup*
   do CodeQL, senão as análises duplicam. Se o painel mostrar CodeQL
   como "Not configured" mesmo com o workflow rodando, confira em
   **Security → Code scanning** se os resultados do workflow aparecem;
   só considere o default setup se decidir apagar o `codeql.yml`.
7. Opcional e gratuito: **Private vulnerability reporting** → **Enable**,
   para receber relato de falha sem exposição pública.

## Alerta do uptime (configurar para o e-mail chegar)

Falha de workflow agendado só avisa quem acompanha o repositório:

1. No repositório, **Watch → Custom** e marque **Actions** (ou
   **All activity**), ou confira em **Settings → Notifications** da
   conta se e-mails de falha de Actions estão ligados.
2. Teste com **Actions → Uptime → Run workflow** depois do push.

Limites honestos do uptime: confere o site estático e uma consulta leve
ao banco (não faz login nem lê dados da loja), o GitHub pode atrasar o
agendamento, desativa
agendamentos após cerca de 60 dias sem atividade no repositório (o lote
semanal evita) e o alerta é e-mail do GitHub — sem SMS/WhatsApp e sem
serviço pago. Se um dia isso deixar de bastar, a alternativa gratuita
seguinte seria uma conta free de monitor externo, decisão separada.

## Como ler o build-info

- Na tela: `Versão v1.0.0 · a1b2c3d · 21/12/2026 14:34` (login, rodapé
  e tela de erro). É esse texto que a loja informa ao pedir ajuda.
- Sem abrir o site: `curl -s https://project-m-caixa.vercel.app/ | grep ion-build`
  mostra versão, commit, ambiente e data do build no ar.
- O commit é o do deploy (Vercel) ou do CI (GitHub); fora disso, `local`.
  Commit e data não são segredo: o repositório já é público.

## Se algo der errado

- **CI vermelho no lote**: abrir **Actions → CI**, ver o passo que
  falhou; corrigir e incluir no próximo lote. Nada foi publicado pelo CI.
- **PR do Dependabot quebrando**: fechar o PR e esperar a próxima
  versão; não mergear com CI vermelho.
- **Alerta de secret scanning**: tratar como vazamento real — rotacionar
  a chave no serviço de origem primeiro, depois limpar o histórico.
  Fechar o alerta sem rotacionar não resolve.
- **Desligar qualquer peça**: **Actions → (workflow) → ⋯ → Disable
  workflow**, ou remover o arquivo num lote seguinte. O site da loja
  não depende de nenhum destes workflows para funcionar.
