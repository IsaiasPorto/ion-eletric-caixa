# Longevidade gratuita e transferência para a loja — Project M

Plano de 21/12/2026. Objetivo: durar anos sem abrir painéis toda semana,
sem pagar nada e sem enfraquecer P0/A/B/D1. Não existe abandono total
seguro: existe manutenção real pequena e previsível.

## Verdade curta

- Uso diário real da loja mantém o Supabase ativo. Não usar keepalive
  artificial nem commits vazios para simular atividade.
- O relógio mais curto é o aparelho aprovado: 30 dias. A renovação
  antecipada preparada em 21/12/2026 permite ao administrador renovar nos
  últimos 7 dias, mantendo papel e segredo, com auditoria. Migration
  `202612211900_longevidade_aparelhos.sql` precisa ser aplicada com backup
  antes de publicar o frontend com o botão.
- Backup automático externo sem nenhuma credencial guardada não existe.
  O desenho seguro é semi-automático: lembrete, clique do administrador
  máximo, criptografia/checksum e cópia fora da VM. Service role em CI
  foi recusada.
- Vercel Hobby é tecnicamente ampla, mas os termos atuais limitam a uso
  pessoal/não comercial. Sistema real da loja é uso empresarial; portanto
  longevidade gratuita não tem garantia contratual na Hobby. Transferir
  para conta da loja resolve dono, não resolve essa cláusula.

## Tabela de riscos e relógios

| Risco | Prazo | Solução | Automação | Intervenção humana |
|---|---:|---|---|---|
| Supabase pausar por baixa atividade | ~7 dias | uso real diário e consulta leve automática `agora_servidor()` a cada 30 min pelo GitHub Actions; se ainda pausar, restaurar pelo painel em até 1 ano | aviso por e-mail da Supabase; uptime prova frontend e banco | conferir e-mail; restaurar se pausar |
| Aparelho vencer | 30 dias | aviso 7 dias + renovação antecipada por admin | selo/botão na tela; auditoria | admin renova; escalonar vencimentos |
| Backup envelhecer | semanal | D1 criptografado + cópia externa + senha fora da VM | aviso na tela após 8 dias; checksum/retenção | admin máximo exporta; guardar cópia |
| Workflows agendados desativarem | 60 dias sem atividade no repo | manutenção real a cada 30–45 dias | CI/CodeQL/Uptime/Dependabot | revisar/mergear PR ou commit real de manutenção |
| Dependabot pausar | 90 dias sem interação | revisar PRs mensalmente | PRs agrupados, cooldown 7 dias, sem auto-merge | merge só com CI verde e leitura |
| CodeQL default pausar | 180 dias sem push/PR | manter workflow próprio + manutenção real | scan semanal | conferir Security |
| Limites Vercel | mensal | site estático, sem funções próprias | notificações de uso | conferir Usage trimestralmente |
| Limites Supabase | mensal | polling reduzido, comprovantes enxutos | avisos de quota | conferir DB/egress/Storage trimestralmente |
| Perder conta/recuperação | qualquer dia | e-mail da loja, 2FA, códigos offline, segundo responsável | alertas por e-mail | testar recuperação anualmente |
| Vercel Hobby comercial | qualquer dia | aceitar risco, migrar host gratuito comercial ou pagar no futuro | nenhuma | decisão do dono |

Limites gratuitos relevantes em 21/12/2026: Vercel Hobby 100 GB de
transferência e 1 milhão de requisições CDN/mês; Supabase Free 500 MB de
banco, 5 GB egress não cacheado + 5 GB cacheado/mês, 1 GB Storage,
50 mil MAU e sem backup gerenciado; GitHub Actions em repo público com
runners padrão gratuitos. E-mail embutido do Supabase é fraco para
produção (limite baixo), então recuperação de senha não pode ser o único
caminho de entrada.

## Rotina mínima

### Semanal — 5 minutos

1. Administrador máximo baixa backup, guarda cópia criptografada fora da
   VM e confirma checksum.
2. Conferir aparelhos vencendo em 7 dias e renovar os legítimos.
3. Olhar e-mails de Supabase/Vercel/GitHub.

### Mensal — 20 a 30 minutos

1. Revisar PRs do Dependabot; mergear minor/patch só com CI verde.
   Major é leitura separada. Nunca auto-merge em produção.
2. Testar login por e-mail do administrador máximo e do admin comum.
3. Conferir Actions ativos, CodeQL, Uptime e alertas de segurança.
4. Conferir uso Supabase/Vercel e tamanho do Storage/comprovantes.
5. Fazer manutenção real no repositório se não houve push: dependência,
   documentação conferida ou teste de restauração registrado.

### Trimestral

1. Drill de restauração isolado a partir da cópia externa.
2. Reconciliar comprovantes órfãos e uso do bucket.
3. Revisar quem tem acesso a GitHub, Vercel, Supabase e ao app.
4. Confirmar que senha do backup e códigos de recuperação abrem.

### Anual

1. Testar recuperação de contas sem trocar senhas à toa.
2. Revisar termos/limites gratuitos e dono de cada conta.
3. Atualizar este runbook com nomes, e-mails da loja e responsáveis.
4. Decidir de novo sobre Vercel Hobby versus host comercial gratuito/pago.

## Backup: menor intervenção segura

1. Lembrete semanal para o administrador máximo.
2. No app: Financeiro → Backup completo → baixar.
3. Criptografar com a senha D1, gerar checksum e guardar em dois lugares,
   pelo menos um fora da VM e um fora da loja.
4. Senha guardada em gerenciador de senhas e cópia offline lacrada.
5. Retenção: 8 semanais + primeiro do mês por 6 meses.
6. RPO honesto: até 7 dias. RTO: horas de trabalho manual.
7. Não volta do backup: senhas/sessões Auth, binários de comprovantes,
   pareamento de aparelhos e configurações de painel.

Automação total exigiria credencial permanente capaz de ler a loja.
Isso troca risco de esquecimento por risco de vazamento. Só reconsiderar
com identidade de backup escopada, expirável e exportação já criptografada
com chave pública, se a rotina manual falhar repetidamente.

## Se pausar ou ninguém conseguir entrar

1. Não apagar projeto, não desinstalar integração e não restaurar sobre
   produção sem decisão expressa.
2. Supabase pausado: dono entra no painel e restaura o projeto; depois
   testar login, lançamentos do dia, gaveta e Materiais.
3. Aparelhos vencidos: entrar com e-mail de administrador, aprovar de
   novo conferindo código e papel. Se e-mail falhar, usar recuperação de
   senha; último recurso é dono do Supabase pelo painel/SQL com backup.
4. Frontend fora e banco vivo: republicar o último commit bom na Vercel;
   não mexer no banco por causa de erro de página.
5. Banco perdido/corrompido: criar projeto novo descartável, restaurar
   backup lá, conferir contagens/totais e só então virar produção.

## Transferência para conta da loja — janela janeiro/2027

Decisão registrada em 21/12/2026: em janeiro/2027, ao finalizar os
testes, transferir Project M para contas da loja. Não transferir antes
de validar por perfil e de ter backup externo conferido.

### Checklist pré-transferência

- [ ] Testes por perfil aprovados: admin máximo Ionilson, admin comum,
      funcionário dentro/fora do turno, aparelho aprovado/revogado,
      caixa, caixa físico, Materiais/Tubos, Financeiro, boletos só máximo.
- [ ] Migration de longevidade aplicada com backup ou decisão explícita
      de deixar para depois da transferência.
- [ ] Backup D1 novo, checksum conferido, cópia fora da VM e senha fora
      da VM testada.
- [ ] Inventário sem segredos: repo, branch, workflows, Dependabot,
      projeto Vercel, domínios, env vars por nome/ambiente, integrações,
      organização/projeto Supabase, Auth redirects, bucket e responsáveis.
- [ ] E-mail da loja criado/controlado pelo dono, com 2FA e códigos de
      recuperação offline. Não usar e-mail pessoal de funcionário.
- [ ] Janela de baixo movimento escolhida; equipe avisada; ninguém lança
      durante a virada curta de integrações.
- [ ] Rollback combinado: manter acesso pessoal antigo por 7–14 dias,
      sem apagar projeto/repo/integração antiga até validar tudo.

### Ordem segura, sem downtime planejado

1. **Contas da loja primeiro.** Criar GitHub da loja/organização, Vercel
   da loja e Supabase da loja com e-mail da loja, 2FA e recuperação.
   Adicionar Isaias temporariamente onde a plataforma permitir.
2. **GitHub.** Transferir o repositório para a organização/conta da loja.
   Links antigos redirecionam; não criar repo novo no endereço antigo.
   Conferir workflows CI/CodeQL/Uptime, Dependabot, secret scanning,
   push protection, branch protection/rulesets, Actions permissions,
   secrets/variables/environments e webhooks. Hoje os workflows não
   precisam de segredo; se um dia precisarem, recriar e rotacionar.
3. **Vercel.** Preferir Transfer Project se o destino permitir; entre
   duas contas Hobby de donos diferentes pode não haver transferência
   direta nem colaboração. Nesse caso, recriar projeto na conta da loja,
   conectar o repo já transferido, recriar env vars por ambiente
   (produção separada de preview), Deployment Protection só preview,
   domínio/URL e integrações. Testar preview protegido antes da virada.
   Não apagar o projeto antigo até produção nova responder e o login
   funcionar.
4. **Supabase.** Projeto pertence à organização. Se estiver em
   organização gerenciada pela Vercel Marketplace, transferir o projeto
   para organização Supabase da loja; isso remove o recurso ligado e
   invalida tokens emitidos pela Vercel. Depois reconectar a integração
   Vercel na organização destino e conferir env vars. **Nunca desinstalar
   a integração Marketplace antes de transferir todos os projetos que
   devem viver** — desinstalar pode apagar projetos ainda nela.
5. **Auth e URLs.** Conferir Site URL e redirects exatos de produção,
   confirmação de e-mail, rate limits, sessões e recuperação de senha.
   Se a URL pública mudar, atualizar redirects antes de divulgar a nova.
6. **Validação por perfil antes/depois.** Repetir o checklist de perfis,
   lançar venda teste controlada e estornar/apagar conforme regra,
   conferir gaveta, Materiais, Financeiro, boletos, backup e aparelho.
7. **Rotação.** Trocar senhas das contas da loja se foram compartilhadas,
   revogar tokens pessoais antigos, rotacionar segredos de integração e
   senha do banco se exposta no processo. Rotacionar JWT/API keys só com
   plano, porque pode derrubar sessões e exigir novo deploy das env vars.
8. **Remoção do acesso pessoal.** Após 7–14 dias estáveis, remover Isaias
   de GitHub/Vercel/Supabase ou reduzir ao papel combinado por escrito.
   Confirmar que dono da loja entra sozinho em tudo e recebe alertas.
9. **Fechamento.** Atualizar este documento com novos donos/URLs, guardar
   códigos de recuperação e registrar data da transferência.

### Validações de aceite

- Produção HTTP 200, build-info esperado e preview protegido.
- Admin máximo vê boletos/backup; admin comum não vê boletos.
- Funcionário só entra no turno e só vê o escopo enxuto + Materiais.
- Aparelho aprovado lança; revogado/expirado não entra.
- Totais, gaveta, Materiais e histórico iguais antes/depois.
- CI verde, CodeQL presente, Uptime agendado, Dependabot ativo.
- Backup novo baixado pela conta da loja e cópia externa guardada.
- Alertas chegam no e-mail da loja, não só no pessoal.

## Estimativa honesta

Com uso diário, backup semanal e manutenção mensal real: **anos** de
operação tecnicamente viável nos planos gratuitos. Sem nenhuma
intervenção: aparelho vence em 30 dias, backup envelhece na primeira
semana, workflows agendados podem parar em 60 dias e Supabase pode
pausar após cerca de 7 dias de baixa atividade. O risco contratual da
Vercel Hobby permanece até trocar de plano/host.

Fontes oficiais consultadas em 21/12/2026: Vercel Hobby/Terms/Limits,
Supabase Pricing/Free Project Pausing/Backups/Project Transfer/Vercel
Marketplace, GitHub Actions billing, disabling workflows, Dependabot e
repository transfer. Recheck antes da transferência em janeiro/2027.
