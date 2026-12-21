# Ion Eletric — Caixa da Loja (Project M)

Aplicativo web em pt-BR para substituir o caderno de controle financeiro da loja.

**URL publicada:** https://project-m-caixa.vercel.app

## Arquitetura

- **Frontend:** React + Vite + TypeScript, hospedado na Vercel.
- **Banco e login:** Supabase próprio `ion-eletric-caixa` (Free Plan, São Paulo/`gru1`), conectado ao projeto Vercel `project-m-caixa` pela integração oficial. O Lovable saiu do caminho de produção em 2026-12-16; o banco antigo foi mantido intacto como rollback até validação final e nova confirmação para desligar.
- **Segurança:** chave publishable no navegador (pública por desenho do Supabase) e policies RLS no banco. Visitante e usuário não liberado não leem lançamentos, metas, categorias ou fechamentos.
- **Atualização:** Supabase Realtime nas tabelas `lancamentos`, `fechamentos`, `metas`, `categorias` e `vendas_anteriores`, com recarga automática a cada 45 segundos como reserva.
- **Backup:** exportação CSV compatível com Excel; o arquivo pode ser guardado no SharePoint. Não há sincronização automática com SharePoint nesta versão.

## Funcionalidades

- Novas contas sem PIN: a pessoa solicita acesso no próprio aparelho e o administrador aprova/recusa/revoga em Configurações. O segredo do aparelho fica no navegador; no banco fica só o hash. Solicitação expira em 7 dias e a autorização aprovada vale por **1 mês (30 dias)**, sem renovação silenciosa por uso: vencida, a pessoa solicita de novo e o administrador aprova outra vez. Aparelhos aprovados antes da regra tiveram o vencimento limitado a 30 dias da aprovação (carência mínima de 7 dias na transição). A tela avisa quando faltam 3 dias ou menos.
- Contas por e-mail e senha continuam funcionando com recuperação de senha; conta nova confirma o e-mail pelo link e ainda aguarda aprovação do administrador. O administrador máximo é reconhecido pelo UUID imutável no banco, nunca pelo e-mail.
- Perfis administrador/chefe e funcionário; **Sair**, **Trocar usuário** e bloquear revogam a aprovação do aparelho ativo no servidor antes de limpar o navegador (exige nova aprovação para voltar; outro aparelho conhecido não é revogado), além da revogação pelo administrador. Se a rede falhar, a revogação fica pendente e é tentada ao reabrir, com aviso na tela.
- Visões por dia, mês e ano no fuso `America/Bahia`.
- Histórico agrupado Ano → Mês → Dia → Lançamentos, com totais por nível e filtros de texto, tipo, forma, categoria e autor mantendo o caminho visível.
- A semana da loja vai de **sábado a sexta** (o sábado seguinte abre um novo ciclo): botões rápidos do dia, regra de funcionário lançar do sábado da semana atual até hoje, período “Semana” dos Relatórios/BI, agrupamento semanal da evolução e ordem dos dias da semana seguem esse ciclo. A regra de funcionário é validada no banco e lançamento retroativo é marcado.
- **Dia futuro não recebe lançamento de ninguém, nem do administrador** (America/Bahia): botões rápidos, dias do mês e meses do ano futuros aparecem cinza/bloqueados, seta e campos de data/mês/ano não avançam além de hoje, edição não move para o futuro e o banco rejeita INSERT/UPDATE com data futura. O dia libera à meia-noite da Bahia.
- Linha fixa de lançamento no topo do dia, com OK/Enter, foco de volta ao valor e tabela abaixo.
- Entrada/saída; Débito, Crédito (com parcelas), Pix e Dinheiro separados.
- Dinheiro físico: valores formáveis com as notas e moedas da gaveta (múltiplos de R$ 0,05), com detalhamento por denominação, conferência de troco e validação no banco.
- Totais, gráficos, metas mensal/anual sobre entradas brutas, realizado/restante/percentual. O administrador pode configurar, por mês, **vendas anteriores ao site / fora do caixa**: valor manual somente do que ainda não está lançado, somado à meta e mostrado separado como “Valores anteriores” no Caixa Mês/Ano, Relatórios/BI, PDF, XLSX e CSVs. Não vira lançamento e não entra em saldo, ticket, melhor dia ou forma de pagamento; se uma venda externa depois for lançada, o valor externo deve ser reduzido na mesma quantia para não duplicar. Migration `202612161045_vendas_anteriores.sql` aplicada no Supabase próprio em 2026-12-16, com RLS de leitura para membros, escrita somente por RPC de administrador, auditoria e realtime.
- Editar/excluir com confirmação, autor e horário de criação/alteração.
- Busca/filtros, resumo copiável, exportação CSV, fechamento/reabertura do dia.
- Configurações de usuários, metas e categorias para o administrador.
- **Atividade e auditoria** em Configurações (somente administrador): quem entrou (e-mail ou aparelho sem PIN) e quem salvou/editou/excluiu lançamento, fechou/reabriu dia, mexeu em meta/categoria, aprovou/recusou/revogou aparelho ou alterou papel/perfil, com data e hora `America/Bahia`, filtros, paginação e **agrupamento por dia**: hoje aberto, dias passados recolhidos em seções expansíveis por data com contagem de registros. Gravado por triggers no banco a partir da ativação; histórico anterior não é reconstruído. Senhas e segredos nunca são registrados.
- **Conta lembrada por e-mail:** depois do primeiro login com e-mail naquele aparelho, a tela de entrar mostra o bonequinho com o e-mail embaixo e pede só a senha, com opção "Usar outro e-mail". Guarda somente o e-mail no navegador, nunca a senha. Funciona no computador e no celular.
- Estética clean inspirada na referência enviada: marfim/off-white quente, verde-petróleo, dourado discreto, títulos serifados elegantes (Fraunces), interface em Inter, cards claros de cantos generosos, botões em pílula e muito respiro, adaptada à leitura rápida do balcão.
- Aba **Relatórios** em formato BI: filtros por dia/semana/mês/ano/personalizado, forma, categoria e autor; KPIs de entradas, saídas, saldo, lançamentos, ticket médio, melhor dia e meta; gráficos de evolução, formas de pagamento, categorias, dias da semana, autores e progresso de meta; tabela-resumo didática.
- Campos de data/mês têm respiro simétrico para o ícone de calendário não cobrir o texto (ex.: “dezembro de 2026” inteiro) no PC e no celular. Seletores segmentados (Caixa Dia/Mês/Ano, navegação, Entrada/Saída, auditoria e Relatórios Dia/Semana/Mês/Ano/Personalizado) mantêm o item ativo com texto claro em hover/foco/toque e a cápsula contida dentro do trilho.
- Exportações do relatório: **Baixar PDF** visual direto no navegador, **Exportar para Power BI** em Excel `.xlsx` real com abas `Lancamentos`, `Resumo` e `Dicionario`, CSV estruturado para Power BI e CSV detalhado. Não gera `.pbix` nativo nem conecta automaticamente a uma conta/workspace do Power BI.

## Primeiro acesso

1. Cada pessoa abre o link no próprio aparelho, informa o nome e toca em **Solicitar aprovação**.
2. Ela mostra ao chefe o código de conferência exibido na tela.
3. O chefe aprova como funcionário ou chefe em **Configurações → Solicitações de acesso sem PIN**.
4. Depois da aprovação, aquele aparelho entra sem PIN. Se for perdido, o chefe revoga o acesso.
5. Contas antigas podem continuar entrando por e-mail/senha pelo link na tela inicial.

Não aprove aparelho de outra pessoa: cada lançamento guarda quem fez e o aparelho aprovado funciona como a chave da conta.

## Desenvolvimento

```bash
npm install
cp .env.example .env.local
npm run dev
npm test
npm run test:db
npm run build
```

Variáveis necessárias (valores ficam no provedor de deploy, nunca em commit):

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

## Revisão de integridade — 21/12/2026

Veja [REVISAO_2026-12-21.md](REVISAO_2026-12-21.md) para as correções, os testes e o roteiro de implantação. A migration nova é incremental: aplique-a **antes** da nova versão do frontend, em homologação primeiro. Não reaplique automaticamente migrations antigas; este ZIP não contém o esquema base completo nem as credenciais reais.

## Deploy

Projeto Vite estático. Na Vercel, configure as duas variáveis acima para Production/Preview e publique. O `vercel.json` já define build, pasta `dist`, rewrite da SPA e cabeçalhos de segurança básicos.

## Observação sobre e-mails de autenticação

Os links de confirmação e recuperação são gerados pelo Supabase Auth. O app pede retorno para a origem publicada (`/redefinir-senha` na recuperação). No Supabase próprio, as URLs foram configuradas em Authentication → URL Configuration: Site URL `https://project-m-caixa.vercel.app` e Redirect URL `https://project-m-caixa.vercel.app/redefinir-senha`.

## Migration de 2026-12-16

A migration `supabase/migrations/202612160822_ion_eletric_dispositivo_semana.sql` foi aplicada diretamente no banco Supabase/Lovable Cloud. Ela não está registrada nas migrations Drizzle do projeto Lovable; se uma migration futura do Lovable falhar por objeto já existente, será preciso reconciliar esse registro com o suporte/Lovable.

## Auditoria de 2026-12-16

A migration `supabase/migrations/202612160910_auditoria_seguranca.sql` foi testada em transação/rollback e **aplicada em produção em 2026-12-16**, já incluindo autorização mensal de aparelho sem PIN e a trilha de auditoria de atividade. O SQL é PostgreSQL/Supabase padrão e portável para o Supabase próprio (sem recursos exclusivos do Lovable); na migração, aplicar as migrations de `supabase/migrations/` na ordem dos nomes antes de importar os dados, ou importar dados e aplicar em seguida conferindo triggers/RPCs. Como as migrations foram aplicadas diretamente no banco, elas não estão registradas nas migrations Drizzle do projeto Lovable.

## Correção de conexão e saída do Lovable

A auditoria reforçou a CSP, mas inicialmente liberou apenas `*.supabase.co`; como o banco atual responde em um host exato `*.lovable.cloud`, o navegador bloqueou as chamadas e o app mostrou “Sem conexão com o servidor”. A CSP publicada foi corrigida para permitir somente esse host exato em HTTPS/WSS, além de `*.supabase.co` para o banco futuro.

A migração para Supabase próprio foi executada em 2026-12-16 e está registrada em `MIGRACAO-SUPABASE-PROPRIO.md`. A CSP de produção permite somente `https://*.supabase.co`/`wss://*.supabase.co`; o host do Lovable foi removido depois do corte verificado. Os três deployments preview temporários usados como ponte de migração foram excluídos. O banco antigo permanece intacto como rollback até validação expressa do usuário e não deve ser apagado sem nova confirmação.

## Intermitência de conexão investigada em 2026-12-16

Relato: às vezes o app funcionava e às vezes mostrava “Sem conexão”, mesmo após login testado com sucesso. Leitura do fluxo e testes repetidos mostraram:

- Site na Vercel saudável (deployment READY, sem erros runtime), HTML com `max-age=0, must-revalidate`, assets com hash imutáveis e nenhum service worker: cache antigo só persiste se a aba aberta antes da correção de CSP não for recarregada.
- Banco atual atrás do Cloudflare do Lovable Cloud: com headers de navegador, Auth/REST/CORS responderam 200/204 repetidamente; com user-agent de script (Python-urllib), o Cloudflare devolveu 403 `error code: 1010` sem cabeçalhos CORS. Num navegador, um 403 assim vira `Failed to fetch`, que o app traduzia como “Sem conexão” já na primeira falha, sem retry nem timeout próprios.
- O polling de reserva a cada 20s disparava cerca de 11 consultas por aba aberta, aumentando a pressão e a chance de bloqueio anti-bot/rate limit no host compartilhado, sobretudo com várias abas/aparelhos no mesmo IP da loja.

Correções publicadas no frontend: fetch com timeout de 15s e repetição curta (3 tentativas, espera crescente) somente para leituras e RPCs somente-leitura; escritas, login e refresh de token nunca são repetidos. Polling de reserva passou para 45s, pausa com a aba oculta e retoma ao voltar; realtime continua sendo o caminho principal. Mensagem de erro passou a dizer “Sem resposta do servidor do caixa…” em vez de culpar só a internet.

A causa estrutural era o banco dentro do Lovable Cloud/Cloudflare compartilhado. O corte para Supabase próprio foi concluído em 2026-12-16 (`MIGRACAO-SUPABASE-PROPRIO.md`); o banco antigo segue apenas como rollback temporário.

## Varredura estética mobile em 2026-12-16

Ajustes só de frontend/CSS, publicados em produção (deployment `deploy`, READY):

- Cabeçalhos de página centrados no mobile (Caixa Dia/Mês/Ano, Agrupado, Relatórios, Busca e Configurações), com filete dourado simétrico dos dois lados do sobretítulo.
- Campos `date`/`month` não vazam mais do cartão no iPhone: `min-width: 0`, `max-width: 100%`, `appearance: none` no mobile e filhos de grid com `min-width: 0` (Relatórios, Busca De/Até e semelhantes).
- Navegação de período em flex: setas redondas de 44px ao lado do campo, sem sobreposição em Dia/Mês/Ano e no Agrupado.
- Seletor de período dos Relatórios cabe inteiro sem rolagem horizontal; “Personalizado” vira “Personal.” no mobile. Navegação principal e filtros da auditoria também cabem inteiros.
- Rótulo “Lançar nesta semana:”/“Semana atual:” removido; dias da semana quebram em linhas centradas.
- Dia selecionado da semana não fica mais branco: o `:hover` preso do toque sobrescrevia o fundo escuro do estado ativo; ativo agora vence em hover/active/focus.
- Extras de centralização: login/nova senha (logo, título e links), lançamento rápido (título, data e valores rápidos), totais/formas/KPIs, meta e resumo/backup, cabeçalhos de seção dos gráficos com legenda, títulos das Configurações, meta dos Relatórios, título do modal e textos de apoio. Tabelas, listas e formulários continuam alinhados à esquerda para leitura.
- Cabeçalho/semana/futuro/ano centrado (deployment `deploy`, READY, produção): sobretítulo, título/data e “Atualizado às…” centrados nas três visões, título de uma linha centrado verticalmente na altura reservada (sem buraco nem pulo entre Dia/Mês/Ano); semana da loja sábado→sexta em botões rápidos, regra de funcionário, Relatórios/BI e ordem dos dias; dia futuro cinza/bloqueado para todos, inclusive administrador, na interface e no banco (migration `202612161030_semana_sabado.sql` aplicada e verificada no Supabase próprio em 2026-12-16: sábado/domingo/sexta do ciclo → 2026-12-12, virada → 2026-12-19, trava de dia futuro presente na função); campo do ano entre setas (Agrupado e visão Ano) com número centrado no desktop/mobile, sem setinhas internas, e campos de data/mês/ano semelhantes centrados. Quatro deployments preview temporários de ponte desta migration foram excluídos: `deploy`, `deploy`, `deploy`, `deploy`.
- Refinos seguintes (deployment `deploy`, READY): atalho “Hoje” da navegação de período escondido no mobile (continua no desktop; o “· hoje” do botão do dia atual permanece); selects de filtro de Relatórios/Busca/Agrupado com valor e rótulo centrados no mobile; título do cabeçalho de período com altura reservada de duas linhas, para Dia/Mês/Ano não pularem de tamanho ao trocar de visão.
- Transições suaves sem glitch (deployment `deploy`, READY, produção): trocar período/filtro em Relatórios, Dia/Mês/Ano no Caixa, ano/filtros no Agrupado, Busca e auditoria mantém o conteúdo anterior visível, só esmaecido, até o novo chegar (snapshot do exibido), sem colapso de altura nem salto de rolagem; primeira carga usa esqueleto com altura do conteúdo real. Abas visitadas ficam montadas e a rolagem de cada aba é restaurada. Fade curto em troca de aba/período, modal com entrada/saída, expansão Ano→Mês→Dia com seta girando, gráficos e barras animados, tudo respeitando `prefers-reduced-motion`. Números (totais, formas, meta, KPIs, grupos e tabela do BI) deslizam do valor anterior ao novo em ~420ms via `src/lib/valorAnimado.tsx`, sem zerar; valor final vai no `aria-label`. Dois deployments preview temporários de upload foram excluídos: `deploy` e `deploy`.

## Valores anteriores, auditoria por dia e seletores (2026-12-16)

Publicado em produção no deployment `deploy` (READY), domínio `https://project-m-caixa.vercel.app` HTTP 200, bundle com “Valores anteriores”, auditoria agrupada e CSS dos seletores, contendo host `supabase.co` e sem `lovable.cloud`. Testes: 37 aprovados; typecheck e build aprovados (só aviso de chunk grande).

- Calendário: inputs `date`/`month` com respiro simétrico de `2.75rem`, ícone no canto sem cobrir o fim do texto e largura mínima para “dezembro de 2026” no desktop; no mobile o campo continua dentro do cartão e centrado.
- Auditoria: registros agrupados por dia `America/Bahia`; hoje aberto, dias passados recolhidos por data com contagem, mantendo filtros, paginação e horários. Nenhum registro foi apagado.
- Valores anteriores: migration `supabase/migrations/202612161045_vendas_anteriores.sql` testada em rollback (RLS ligada, única policy SELECT para membros, RPC bloqueando não-admin, trigger gerando 3 auditorias fictícias, realtime ligado) e aplicada em produção com a tabela vazia e os 14 lançamentos existentes intactos. Configuração somente do administrador, por mês/ano, valor `>= 0`, salvar 0 remove, alteração auditada. Meta mensal/anual soma site + anteriores e mostra os três valores separados; visão do Dia não soma o valor mensal. Relatórios/BI mostram segmento/grupo dourado distinto em evolução, formas, categorias e autor, sem entrar em saldo/ticket/melhor dia/dia da semana; recorte parcial (semana/personalizado) rateia o valor mensal pelos dias cobertos e filtro de forma/categoria/autor deixa o valor manual fora do recorte. PDF e tabela registram separado; XLSX traz aba `ValoresAnteriores` e Resumo sem misturar nos lançamentos; CSV Power BI traz linha agregada identificada e CSV detalhado traz resumo separado.
- Seletores: item ativo de Relatórios, Caixa Dia/Mês/Ano, navegação principal, Entrada/Saída, auditoria e semana mantém texto claro em hover/foco/toque; cápsula com sombra contida, altura/alinhamento ajustados e trilho sem vazamento no PC e mobile.

Deployments preview temporários da ponte de migration foram excluídos: `deploy` e `deploy`.


## Carrossel mobile, nome uma vez, comprovante de saída e overflow (2026-12-16)

Publicado em produção no deployment `deploy` (READY), domínio `https://project-m-caixa.vercel.app` HTTP 200, título Ion Eletric, bundle com carrossel, `nome_alterado_em`, `comprovantes-saidas` e `overflow-x:clip`, contendo `supabase.co` e sem `lovable.cloud`. Testes: 54 aprovados; typecheck e build aprovados (só aviso de chunk grande). Project C não foi alterado.

- Carrossel mobile: navegação principal, filtros da auditoria, presets dos Relatórios e dias da semana deslizam na horizontal com itens em largura natural, scroll-snap, item ativo centrado ao abrir/trocar e fade discreto no lado que ainda esconde itens, sem barra de rolagem. Desktop continua centrado, sem carrossel. Dia/Mês/Ano, Entrada/Saída, formas de pagamento e valores rápidos couberam e foram mantidos.
- Overflow horizontal mobile: grades/flex com trilhas `1fr` de mínimo automático, tabelas/gráficos largos e cabeçalho logo+botões podiam empurrar o documento além da viewport, e o `overflow-x:hidden` antigo nem sempre segurava o arrasto no iOS. Contêineres das cinco abas ganharam `min-width:0`/`max-width:100%`, trilhas `minmax(0,1fr)`, textos longos quebram e só tabela, gráfico e carrosséis rolam por dentro; `overflow-x:clip` em `html/body/#root/.app` é a proteção final, sem criar scroll container nem quebrar sticky/modais.
- Relatórios desktop: a grade antiga somava mínimos maiores que o conteúdo em desktop comum e empurrava “Atualizar” para fora do cartão. Mínimos menores, filhos com `min-width:0`, botão em coluna própria e, antes de apertar, presets em linha própria com campos/botão alinhados dentro do cartão (inclusive Personalizado). Busca/Agrupado/Configurações receberam a mesma contenção.
- Nome uma vez: migration `supabase/migrations/202612161250_nome_uma_vez.sql` aplicada. Usuário comum (e-mail ou aparelho sem PIN) muda o próprio nome uma única vez, com aviso e confirmação antes; depois o campo fica bloqueado e só administrador altera, sem consumir/devolver a chance do usuário. Administrador muda o próprio nome quantas vezes quiser. Nomes atuais preservados e mudanças passadas não foram contadas: todos começaram com a chance disponível. Alterações entram na auditoria com ator real.
- Comprovante de saída: migration `supabase/migrations/202612161255_comprovantes_saidas.sql` aplicada. Criar/editar saída permite tirar foto ou importar imagem/PDF (JPEG/PNG/WebP/HEIC/HEIF/PDF, até 10 MB; foto grande é reduzida com legibilidade; tipo conferido pela assinatura do arquivo). Bucket privado `comprovantes-saidas`, tabelas `comprovantes_lancamentos`/`comprovantes_uploads_pendentes` com RLS, upload só com autorização temporária da RPC, leitura só de membros por URL assinada temporária, trocar/remover só por quem pode editar aquela saída (dia fechado trava funcionário e libera admin), auditoria de adicionar/substituir/remover e exportações indicando Sim/Não + nome do arquivo, sem link permanente. Se o upload falhar, o lançamento já salvo permanece e a tela oferece tentar de novo ou deixar para depois. Entradas não têm comprovante.
- Validação das migrations: teste completo em transação com rollback (visitante, e-mail sem liberação, funcionário, outro funcionário, admin, aparelho funcionário e aparelho admin; nome uma vez, upload/leitura/troca/remoção, dia fechado e auditoria) antes de aplicar. Ao aplicar, contagens permaneceram 15 lançamentos, 2 perfis, 3 dispositivos e 17 auditorias; bucket nasceu privado, vazio, limite de 10 MB e MIME permitidos conferidos. Nenhuma conta, aprovação ou lançamento real foi criado.
- Agrupado/Busca/auditoria/Configurações foram movidos para `src/HistoricoBuscaConfig.tsx` para o `App.tsx` não virar um arquivo gigante.

Deployments preview temporários das pontes de verificação/migration aguardam exclusão pelo painel da Vercel (o conector não expõe exclusão): `deploy`, `deploy`, `deploy`, `deploy`, `deploy`, `deploy`, `deploy`.

## Correção Relatórios Personalizado no mobile (2026-12-16)

Publicado em produção no deployment `deploy` (READY), domínio `https://project-m-caixa.vercel.app` com título Ion Eletric e bundle sem `lovable.cloud`. Causa do bug: a regra desktop `.bi-filtros.personalizado` (duas classes) vencia a regra mobile `.bi-filtros` (uma classe), mantendo a grade de 7 colunas do desktop no celular — carrossel com "Dia" esticado, De/Até vazando do cartão e "Atualizar" fora da tela como faixa escura sem texto. Correção: bloco mobile final com especificidade igual/maior forçando uma coluna só (`minmax(0,1fr)`), filhos em `grid-column:1/-1`, De/Até empilhados inteiros com labels centradas e Atualizar dentro do cartão com texto visível. Itens de carrossel passaram a `flex:0 0 auto` (largura natural, sem esticar) na navegação principal, auditoria, presets e semana. Testes: 55 aprovados; typecheck e build aprovados (só aviso de chunk grande). Nenhum preview temporário foi criado nesta correção; Project C e dados não foram alterados.

## Carrosséis automáticos lentos (2026-12-16)

Publicado em produção no deployment `deploy` (READY), domínio `https://project-m-caixa.vercel.app` HTTP 200, título Ion Eletric, bundle com `supabase.co` e sem `lovable.cloud`. Nenhum preview temporário foi criado.

No mobile, navegação principal, filtros da auditoria, presets dos Relatórios e dias da semana deslizam sozinhos bem devagar (16px/s), como vitrine, indo e voltando entre as bordas com pausa em cada ponta. Ao abrir/trocar a seleção, o item ativo é centrado e a faixa espera 4,5s antes de andar, para não escondê-lo de imediato. Tocar/arrastar, passar o mouse (mouse fino), foco de teclado, roda ou tecla pausam; a retomada acontece 4,5s depois da interação. Aba oculta, carrossel fora da tela, desktop e `prefers-reduced-motion` não têm movimento automático. O scroll-snap foi removido dos carrosséis porque brigava com o deslize contínuo; itens seguem em largura natural, sem overflow da página. Testes: 57 aprovados; typecheck e build aprovados (só aviso de chunk grande). Project C e dados não foram alterados.

## Autorizações revogadas e limpeza da lista (2026-12-16)

Publicado em produção no deployment `deploy` (READY), domínio `https://project-m-caixa.vercel.app` com título Ion Eletric, bundle com `apagar_acesso_dispositivo`, “Acesso revogado”, `supabase.co` e sem `lovable.cloud`. Testes: 59 aprovados; typecheck e build aprovados (só aviso de chunk grande). Project C e dados reais não foram alterados.

- Quem for revogado/recusado/expirado (aparelho sem PIN) ou estiver sem liberação por e-mail vê somente a mensagem de acesso revogado e os botões **Sair**/**Trocar de usuário**; navegação e ações do caixa somem da tela e o banco já não reconhece o aparelho revogado como membro/admin.
- Administrador pode apagar da lista de acessos uma autorização revogada, recusada ou expirada, com confirmação. A migration `supabase/migrations/202612161325_apagar_acesso_encerrado.sql` foi validada antes em transação com rollback completo usando identidades fictícias: revogado/visitante/funcionário não apagam nem listam, admin não apaga aprovado/pendente/inexistente, admin apaga revogado/recusado/expirado, auditoria mínima `acesso_apagado` é registrada e lançamentos permanecem. Depois do rollback, função inexistente e contagens intactas (15 lançamentos, 4 acessos, 25 auditorias); ao aplicar, as mesmas contagens permaneceram.
- Deployments preview temporários de ponte desta etapa aguardam exclusão pelo painel da Vercel: `deploy` (erro de build) e `deploy` (READY). Também seguem na fila os previews anteriores listados acima e as pontes já existentes `deploy`, `deploy`, `deploy`, `deploy` e `deploy`.

## Carrosséis em loop contínuo (2026-12-16)

A pedido do usuário, a vitrine que ia e voltava entre as bordas virou loop contínuo tipo letreiro: navegação principal, filtros da auditoria, presets dos Relatórios e dias da semana deslizam devagar (16px/s) sempre no mesmo sentido e emendam o fim direto no início, sem ping-pong e sem pausa nas pontas. O componente `src/lib/Carrossel.tsx` repete a sequência em duas cópias `aria-hidden` fora da ordem de tabulação (clicáveis no toque, com o item ativo destacado em todas); o hook mantém a rolagem na cópia do meio normalizando a posição pelo tamanho da sequência, pausa ao tocar/arrastar/hover/foco e retoma de onde parou, e centra o item selecionado pela cópia mais perto. Sequência que cabe inteira na faixa, desktop e `prefers-reduced-motion` ficam sem cópias e sem movimento automático. Publicado em produção no deployment `deploy` (READY, domínio `https://project-m-caixa.vercel.app` HTTP 200, título Ion Eletric, bundle com `loop-ativo`/`data-carrossel-copia`, `supabase.co` e sem `lovable.cloud`). Testes: 62 aprovados; typecheck e build aprovados (só aviso de chunk grande). GitHub público atualizado no commit `0d94c0d243f0b4ce706eda7079333bb5191d5b0f` (46 arquivos texto; logo/favicon binários preservados). Nenhum preview temporário foi criado; Project C e dados não foram alterados.

## Gráficos vibrantes e centro da rosca (2026-12-16)

A pedido do usuário, o centro da rosca de Formas de pagamento deixou de mostrar só “Considerado” gigante encostando nas bordas: agora mostra “TOTAL CONSIDERADO” pequeno em caixa alta + valor total animado, centralizado com respiro (rosca mobile 180px, centro 108px). Cores dos gráficos ficaram vibrantes e bem distintas: Valores anteriores laranja `#f97316`, Pix ciano `#06b6d4`, Dinheiro verde `#16a34a`, Débito azul `#2563eb`, Crédito roxo `#9333ea`; evolução com entrada verde, anteriores laranja, saída vermelha e linha de saldo azul; categorias/dias/autores com paleta vibrante em ciclo; meta com site verde/ciano e anteriores laranja listrado. PDF acompanha a mesma paleta, inclusive meta segmentada. Testes: 65 aprovados (3 novos em `graficosCores.test.ts`); typecheck e build aprovados (só aviso de chunk grande). Publicado via GitHub público commit `c3b392db92909ed8c5c4e84ed1238f51f304c353` (47 arquivos texto) com deploy automático da Vercel verificado no domínio (HTTP 200, título Ion Eletric, bundle com `bi-donut-centro`/cores novas, `supabase.co` e sem `lovable.cloud`). Nenhum preview temporário criado; Project C e dados não foram alterados.
- Exportações (PDF, Power BI .xlsx e CSVs) abrem uma folha de escolha de período: dia, semana, mês, ano, últimos meses (quantidade escolhível) ou personalizado, já pré-selecionando o recorte da tela e herdando os filtros; o arquivo é gerado com os dados do período escolhido e o nome indica as datas.

## Conta por e-mail sem confirmação por link (2026-12-16)

A pedido do usuário, conta por e-mail não confirma link: nasce aguardando a aprovação do outro administrador em Configurações → Contas com e-mail. Frontend ganhou "Criar conta com e-mail" (nome/e-mail/senha) e a tela "Aguardando aprovação" para conta sem papel; recuperação de senha mantida. No banco, migration `202612161500_email_sem_confirmacao.sql` (trigger `confirmar_email_automatico` em `auth.users`) aplicada em produção, porque o toggle "Confirm email" do Supabase Auth (`mailer_autoconfirm`, ainda `false` em `/auth/v1/settings`) só muda pelo dashboard/Management API com token pessoal indisponível aqui; o trigger produz o mesmo efeito e vira redundante se o toggle for desligado depois. A conta da loja que estava travada sem confirmação foi confirmada manualmente (sem definir papel; aprovação continua do admin) e uma conta descartável de teste confirmou cadastro+login sem link e foi apagada. Testes: 69 aprovados; typecheck/build aprovados. Publicado só na Vercel, produção `deploy` READY, domínio HTTP 200, título Ion Eletric, bundle com "Criar conta e aguardar aprovação", sem a mensagem do link e sem `lovable.cloud`. GitHub não atualizado nesta etapa (envio semanal aos domingos); staging local atualizada. Previews temporários de ponte desta etapa aguardam exclusão pelo painel: `deploy` e `deploy` (erro de build), `deploy`, `deploy` e `deploy` (READY).

## Taxas por bandeira e desconto real por venda (2026-12-17)

Publicado só na Vercel, produção `deploy` READY, domínio `https://project-m-caixa.vercel.app` HTTP 200, título Ion Eletric, bundle com bandeiras/desconto e sem `lovable.cloud`/e-mails. GitHub não atualizado (envio semanal aos domingos); staging local sincronizada. Project C não foi alterado.

- Migration `supabase/migrations/202612171545_taxas_bandeiras.sql` testada em transação com rollback (Visa 3x pela taxa parcelado da bandeira, Elo/sem bandeira/Amex pela geral, desconto manual em R$ com percentual equivalente, limpar voltando ao padrão, troca de bandeira/forma, saída limpando, bandeira inválida barrada, RLS/policies/backup) e aplicada no Supabase próprio via ponte preview temporária protegida por token (token invalidado por rotação; previews da ponte aguardam exclusão pelo painel: `deploy`, `deploy`, `deploy`, `deploy`). Pós-aplicação: 6 bandeiras semeadas vazias, taxa geral vazia, 30 lançamentos intactos, nenhum com bandeira ainda.
- `config_taxas_bandeiras`: Visa/Mastercard/Elo/Amex/Hipercard/Outra, débito e crédito separados, crédito parcelado 2x+ opcional, dias até cair por bandeira; campo em branco usa a taxa geral (`config_taxas`), que segue como reserva para venda antiga sem bandeira. Nada foi chutado: taxas começam vazias para o administrador preencher em Financeiro → Taxas, avisos e backup.
- Novo lançamento de venda no cartão pede a bandeira; edição permite informar/trocar (antiga pode ficar sem, na taxa geral). Trigger calcula taxa/líquido/data pela bandeira (parcelado usa a taxa própria, se houver).
- Como a taxa muda com volume/meta do mês, na agenda Cartão a cair cada linha tem "Ajustar desconto": informa o valor real descontado em R$, a tela mostra o percentual equivalente e o líquido (bruto − desconto), grava `taxa_desconto_valor` + `taxa_manual` + percentual equivalente no lançamento, recalcula líquido/totais por bandeira e do mês, mantém a data de queda e permite "Voltar ao padrão". A linha indica se é desconto informado, padrão da bandeira, taxa geral ou gravada na venda.
- Agenda e totais do mês divididos por bandeira (sem bandeira por último); backup JSON (versão 2) inclui `config_taxas_bandeiras` e a bandeira/desconto dos lançamentos.
- Testes: 162 aprovados; typecheck e build aprovados. Simulação visual em navegador real não foi possível neste ambiente (Chrome bloqueado para o subagente); grades novas usam colunas simétricas `minmax(0,1fr)` e tabelas com rolagem interna — conferir no celular/PC ao preencher as taxas.

## Aba Materiais (2026-12-18)

Nova aba **Materiais**, visível para funcionário, administrador e administrador máximo (funcionário só dentro do turno; trava no RLS). Sub-abas no topo, uma seção por vez: **Fios e cabos**, **Tubos**, **Mangueiras**, **Cordas e arames** e **Pregos** com cadastro de material e preço por metro (R$/m); **Tintas** com quantidade, tipo e preço; **Lista de faltas** com quadradinho "comprado" — ao marcar, o item sai da lista ativa e entra no histórico agrupado pelo mês da compra (desmarcar devolve). Cadastrar/editar/excluir e busca em cada seção; alterações entram no Histórico da loja. Migration `202612181430_materiais_faltas.sql` testada em rollback (RLS nas 2 tabelas, 8 policies, inserts/auditoria de teste, lançamentos intactos) e aplicada em produção; as tabelas começam vazias para a loja cadastrar os materiais reais. Testes: 170 aprovados (5 novos em `materiais.test.ts`); typecheck/build aprovados; visual conferido em 360/390/430/1280 sem rolagem horizontal da página. GitHub não atualizado nesta etapa (envio semanal aos domingos); staging local sincronizada. Project C não foi alterado. Previews temporários de ponte desta etapa aguardam exclusão pelo painel da Vercel: `deploy`, `deploy`, `deploy`, `deploy`, `deploy`.

## Fios e cabos por tipo e ordem numérica (2026-12-18)

A pedido do balcão, a seção **Fios e cabos** da aba Materiais separa os cabos em blocos fechados que abrem no clique: **Cabo de alumínio**, **Cabo flexível**, **Cabo semirrígido**, **Cabo PP** e **Cabo paralelo** (bloco "Outros / sem tipo" só aparece se houver item sem tipo). Cadastro/editar em Fios e cabos pede o "Tipo de cabo". Migration `202612181530_materiais_tipos_cabo.sql` testada em rollback e aplicada em produção: coluna `grupo` com check dos cinco tipos, backfill classificando o cadastro existente pelo nome sem tocar nome/preço/datas (14 cabos classificados), índice único incluindo o grupo, trigger limpando grupo fora de Fios e cabos, RLS/policies intactas, lançamentos do caixa 30 antes e 30 depois, 18 materiais preservados. Ordenação numérica pela bitola em todas as seções (1,5 → 2,5 → 4,0 → 6,0 → 10, sem o 10 pular para a segunda casa). Testes: 176 aprovados; typecheck/build aprovados. Publicado só na Vercel, produção `deploy` READY, domínio HTTP 200, título Ion Eletric, bundle com os tipos de cabo, sem `lovable.cloud` e sem e-mails reais. GitHub não atualizado nesta etapa (envio semanal aos domingos); staging local sincronizada. Project C não foi alterado. Previews temporários de ponte desta etapa aguardam exclusão pelo painel da Vercel: `deploy` e `deploy` (READY), `deploy` e `deploy` (erro de build).

## Tubos: preço por metro e por barra (2026-12-18)

A pedido do balcão, a seção **Tubos** da aba Materiais mostra os dois preços lado a lado, em quadradinhos do mesmo tamanho: **por metro** (R$/m) e **barra** (preço da barra inteira). Cadastra-se o preço por metro e o **comprimento da barra** (padrão **6 m**, editável para barras de 3 m etc.); o preço por barra é calculado (preço/m × comprimento, centavos fechados) e aparece ao vivo no formulário e na lista, com o comprimento indicado ("barra 6 m"). Migration `202612181600_tubos_preco_barra.sql` testada em rollback (padrão 6 m, barra de 3 m, limpeza fora de Tubos, comprimento zero barrado pela constraint, RLS/policies intactas) e aplicada em produção: lançamentos do caixa 30 antes e 30 depois, 18 materiais preservados com nome/preço/datas (ainda não havia tubo cadastrado; tubo antigo ganharia 6 m pelo backfill). Testes: 177 aprovados (1 novo do cálculo); typecheck/build aprovados. Publicado só na Vercel, produção `deploy` READY, domínio HTTP 200, título Ion Eletric, bundle com "Comprimento da barra"/"Preço por barra", sem `lovable.cloud` e sem e-mails reais. GitHub não atualizado nesta etapa (envio semanal aos domingos); staging local sincronizada. Project C não foi alterado. Preview temporário de ponte desta etapa aguarda exclusão pelo painel da Vercel: `deploy`.

## Tubos: preço por barra manual (2026-12-18)

Correção do balcão: o preço por barra deixou de ser calculado. Em **Tubos**, preço por metro e preço por barra são dois campos manuais independentes no cadastro/edição — o que for digitado é o que fica e aparece na lista, sem o sistema recalcular nem sobrescrever um a partir do outro (o comprimento da barra, padrão 6 m, continua só como informação "barra 6 m"). Migration `202612181700_tubos_preco_barra_manual.sql` testada em rollback (manual 55 numa barra de 6 m a R$ 10/m fica 55 mesmo mudando o preço/metro depois; tubo antigo sem valor entra com o que aparecia calculado; outra seção limpa a coluna; negativo barrado; RLS/policies intactas) e aplicada em produção: lançamentos do caixa 30 antes e 30 depois, 18 materiais preservados (ainda não havia tubo cadastrado). Testes: 177 aprovados; typecheck/build aprovados. Publicado só na Vercel, produção `deploy` READY, domínio HTTP 200, título Ion Eletric, bundle com "Preço por barra"/`preco_barra` e sem "calculado", sem `lovable.cloud` e sem e-mails reais. GitHub não atualizado nesta etapa (envio semanal aos domingos); staging local sincronizada. Project C não foi alterado. Preview temporário de ponte desta etapa aguarda exclusão pelo painel da Vercel: `deploy`.

## Rolagem no computador + aba reabre no topo (2026-12-18)

Correções de rolagem no desktop (rodinha livre sobre campos number/date/month, fundo do modal travado, formulário de Materiais trazido à vista ao cadastrar/editar) e, ao sair de uma aba e voltar, ela reabre no topo e na seção inicial. Testes e build aprovados.

## P0 de segurança: identidade por UUID e revogação na saída (2026-12-21, local, aguardando aplicação)

Correções preparadas localmente, **sem aplicar migration nem publicar** (outro agente faz backup/aplicação/publicação depois, seguindo o roteiro em `supabase/README.md`):

- Migration `202612211600_identidade_admin_maximo_uuid.sql`: cria `public.identidade_admin_maximo` (RLS sem policies, sem grant para `anon`/`authenticated`, linha imutável), semeia o UUID do administrador máximo uma única vez a partir da regra antiga vigente — abortando a transação inteira se não houver exatamente um candidato — e redefine `eh_usuario_conta_loja`/`eh_admin_maximo`/proteções para usar só o UUID. Remove o trigger de auto-confirmação de e-mail (contas existentes intactas) e faz `revogar_proprio_dispositivo()` retornar boolean explícito. Isaias segue administrador comum; Ionilson segue máximo; boletos/backup seguem só do máximo.
- Frontend: sair/trocar/bloquear revoga o aparelho ativo no servidor antes de limpar o local; falha de rede gera fila de revogação pendente tentada ao reabrir e aviso honesto, sem prender o usuário. Trocar para outro aparelho conhecido não revoga esse outro. Cadastro por e-mail agora confirma pelo link (com reenvio) e depois aguarda aprovação.
- Versionamento sanitizado: `supabase/config.toml`, `supabase/README.md`, `supabase/MIGRATIONS.md`, `supabase/baseline/README.md` e `scripts/dump-baseline-sanitizado.sh`. Migrations históricas de identidade/e-mail foram sanitizadas para nunca conceder por e-mail nem travar replay por placeholder. Baseline completo continua pendente de captura de produção (procedimento documentado); nenhum e-mail/UUID real no repositório.
- Testes: `tests/identidade-admin-maximo-db.mjs` (PGlite: UUID certo/errado, mesmo e-mail com UUID diferente negado, admin comum não máximo, deslogado negado, signup não auto-confirmado, logout revoga e reuso negado, aborto com zero/múltiplos candidatos, bootstrap, idempotência) ligado ao `npm run test:db`, além de testes unitários de revogação/fila pendente em `src/lib/dispositivo.test.ts`.

## Pacote C gratuito: CI, vigias, build-info e uptime (2026-12-21, aguardando lote)

Preparado localmente, **sem push** (o lote semanal leva junto com os demais pacotes aprovados; nada pago, nenhuma conta externa, nenhum segredo nos workflows). Detalhe e passos de ativação no painel em `docs/ci-seguranca-uptime.md`:

- CI gratuita (`.github/workflows/ci.yml`): push na `main`/PR roda `npm ci`, guard de segredos, typecheck, testes, `test:db` isolado, build sem variáveis reais e `npm audit` (alta/crítica em produção barra). Node fixado na linha 26. Localmente, `npm run check` repete o roteiro antes de publicar.
- Dependabot (`.github/dependabot.yml`): PRs semanais de npm e GitHub Actions para revisão humana, sem merge automático. CodeQL (`.github/workflows/codeql.yml`, `security-extended`) em push/PR/semanal. Secret scanning, push protection e alertas do Dependabot são interruptores do painel do GitHub (passo a passo no documento acima); o guard local `scripts/verificar-sem-segredos.mjs` complementa sem imprimir valor achado.
- Build-info discreto no login, rodapé e tela de erro (`Versão vX.Y.Z · commit · data`) e meta `ion-build` no HTML, só com valores sanitizados (versão, commit curto, ambiente de lista fixa, data) — nenhuma chave ou dado da loja.
- Uptime sem conta externa (`.github/workflows/uptime.yml`): a cada 30 min o GitHub confere HTTP 200 + título do site público; alerta por e-mail do GitHub para quem acompanha o repositório. Não faz login nem prova o Supabase — limite registrado no documento.
