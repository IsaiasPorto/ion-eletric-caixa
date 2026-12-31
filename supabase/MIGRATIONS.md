# Registro de migrations — Project M / Ion Eletric

Ordem de aplicação é a ordem dos nomes. **Não reaplique migrations
históricas em produção**: elas foram aplicadas direto no banco (fora do
registro da CLI) e quatro arquivos foram sanitizados depois (ver abaixo),
então o conteúdo do repo não é byte a byte o que rodou em produção.

| Migration | Produção | Observação |
|---|---|---|
| 202612160822_ion_eletric_dispositivo_semana.sql | aplicada | aparelho sem PIN, semana |
| 202612160850_corrigir_solicitacao_dispositivo.sql | aplicada | |
| 202612160910_auditoria_seguranca.sql | aplicada | auditoria, expiração mensal |
| 202612161030_semana_sabado.sql | aplicada | |
| 202612161045_vendas_anteriores.sql | aplicada | |
| 202612161250_nome_uma_vez.sql | aplicada | |
| 202612161255_comprovantes_saidas.sql | aplicada | bucket privado |
| 202612161325_apagar_acesso_encerrado.sql | aplicada | |
| 202612161500_email_sem_confirmacao.sql | aplicada (versão original) | **arquivo sanitizado em 2026-12-21**: hoje só remove o trigger de auto-confirmação; a versão aplicada criava o trigger |
| 202612161600_caixa_fisico.sql | aplicada | |
| 202612161615_caixa_fisico_permissao.sql | aplicada | |
| 202612161700_turno_funcionario.sql | aplicada | |
| 202612170815_is_member_anon.sql | aplicada | |
| 202612171000_area_administrador_boletos.sql | aplicada (com e-mail real fora do repo) | **arquivo sanitizado**: identidade nasce negando todos (fail-closed) |
| 202612171100_admin_secundario.sql | aplicada (com e-mails reais fora do repo) | **arquivo sanitizado**: idem; caminho secundário encerrado depois |
| 202612171300_admin_maximo_ionilson.sql | aplicada (com e-mail real fora do repo) | **arquivo sanitizado**: idem; sem conceder nome/papel por e-mail |
| 202612171400_financeiro_completo.sql | aplicada | |
| 202612171545_taxas_bandeiras.sql | aplicada | |
| 202612171620_bandeiras_personalizadas.sql | aplicada | |
| 202612181430_materiais_faltas.sql | aplicada | |
| 202612181530_materiais_tipos_cabo.sql | aplicada | |
| 202612181600_tubos_preco_barra.sql | aplicada | |
| 202612181700_tubos_preco_barra_manual.sql | aplicada | |
| 202612211000_integridade_e_backup.sql | aplicada em 2026-12-21 | backup verificado antes |
| 202612211430_horario_venda_dav.sql | aplicada | confirmada no banco em 2026-12-21 (coluna e trigger presentes) antes da P0 |
| 202612211600_identidade_admin_maximo_uuid.sql | aplicada em 2026-12-21 | P0: UUID imutável semeado pela regra antiga (1 candidato), auto-confirmação removida, revogação explícita; backup verificado antes, contagens/totais preservados, frontend novo publicado em seguida |
| 202612211800_pacotes_a_b_gratis.sql | aplicada em 2026-12-21 | Pacotes A+B grátis: DAV não forjável, validações de cartão no servidor, idempotência boletos/contas/saldos, versão otimista de edição, rate limit por origem na solicitação de aparelho. Testada em PGlite (`tests/pacotes-a-b-db.mjs`, 138 verificações, aplicada 2× sobre dados). Aplicada em transação única após backup verificável (contagens/totais/gaveta preservados; sondas revertidas DAV/cartão/idempotência/conflito/rate-limit aprovadas), antes da publicação única do frontend. Rollback planejado e testado em PGlite (fora do repo) |

| 202612211900_longevidade_aparelhos.sql | **pendente** | Renovação antecipada de aparelho nos últimos 7 dias, só por administrador, +30 dias do vencimento atual e com auditoria. Testada em PGlite (`tests/longevidade-db.mjs`, 6 verificações, aplicada 2×). **Aplicar com backup antes de publicar o frontend que mostra o botão Renovar**; frontend novo sem esta migration mostra erro ao renovar. |

| 202612311100_dinheiro_sem_cedulas_no_lancamento.sql | aplicada em 2026-12-31 | Lançamento em dinheiro sem contagem de cédulas (só no Caixa físico); editar lançamento antigo detalhado mantendo dinheiro estorna o detalhamento. SQL Editor: "Success. No rows returned". Frontend publicado em seguida. |
| 202612311130_funcionarios_loja.sql | aplicada em 2026-12-31 | Funcionários da loja (seletor Quem está vendendo no PC loja, seed Isaias/Ionilson), lancamentos.autor_nome, saldo do Caixa físico para usuário aprovado, dados de materiais_loja apagados de vez (fica só Lista de faltas). SQL Editor: "Success. No rows returned". Frontend publicado em seguida. |
| 202612311140_pc_loja_ajusta_caixa_fisico.sql | aplicada em 2026-12-31 | PC loja (funcionário aprovado) ajusta a contagem do Caixa físico em tempo real; ajuste registrado no histórico das Configurações. Frontend publicado em seguida. |

## Regras

- Migration nova entra no fim, idempotente quando possível, testada em
  PGlite (`npm run test:db`) e, em produção, aplicada uma única vez com
  backup prévio e verificação posterior registrada aqui.
- Nenhum e-mail real, UUID real, senha ou chave entra neste repositório
  (ele é público). Identidade do administrador máximo mora só no banco.
- Ambiente novo: baseline (ver `supabase/baseline/README.md`) → migrations
  em ordem → bootstrap do UUID do máximo na última migration
  (`set_config('app.admin_maximo_uuid', ...)`, fora do repo).
