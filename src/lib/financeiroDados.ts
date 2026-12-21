// Financeiro (Project M): todas as chamadas Supabase da tela Financeiro,
// mais o fallback local das regras puras.
//
// Regras puras vêm de `src/lib/financeiro.ts` (calcularLiquido,
// dataRecebimentoCartao, projecao30Dias, saldoReal, diferencaFechamento),
// as mesmas que a migration aplica no servidor.
//
// RESILIÊNCIA: cada leitura devolve { dados, erro, ausente }. Tabela/RPC
// ainda não criada (migration pendente) vira `ausente: true` com dados
// vazios/padrão — a tela mostra um aviso naquela seção e o resto funciona.
// Erros de permissão/rede viram mensagem em pt-BR na seção afetada.
//
// CONTRATO ESPERADO (migration em paralelo):
// - lancamentos: taxa_percentual, valor_liquido, data_recebimento (opcionais
//   aqui: sem elas, calcula pela taxa configurada)
// - contas_receber (id, cliente, descricao, valor, vencimento, recebido_em,
//   forma, criado_por, criado_em)
// - contas_fixas_recorrentes (id, nome, fornecedor, categoria, valor,
//   dia_vencimento, ativa) + RPC gerar_boletos_recorrentes(p_meses)
// - fechamentos_conferencia (data, esperado jsonb, contado jsonb, diferenca,
//   justificativa, fechado_por, fechado_em)
// - saldos_contas (id, nome, saldo, atualizado_em, atualizado_por)
// - config de taxas: config_taxas OU loja_configuracao com taxa_debito,
//   taxa_credito, dias_recebimento_debito, dias_recebimento_credito;
//   config_taxas_bandeiras (bandeira, taxa_debito, taxa_credito,
//   taxa_credito_parcelado, dias_*) por bandeira, e lancamentos.bandeira
// - boletos (existente; RLS atual só libera o administrador máximo, então
//   para admin comum a projeção pode vir sem boletos — a tela avisa)
// - gaveta: RPC caixa_fisico_saldo() via carregarSaldoCaixaFisico().
//   caixa_fisico_saldo_atual() existe, mas é só service_role (sem execute
//   para authenticated), por isso NÃO é chamada do navegador.
// - backup: RPC exportar_backup() + tabela backup_registros (opcional)

import { supabase } from './supabase';
import { carregarTodasPaginas, confirmarMutacao } from './paginacao';
import {
  FORMAS,
  fimMes,
  inicioMes,
  somarDias,
  traduzirErro,
  type Forma,
} from './caixa';
import { carregarSaldoCaixaFisico } from './caixaFisico';
import {
  limparChavesIdempotentes,
  obterChaveIdempotente,
} from './idempotencia';
import {
  BANDEIRAS,
  bandeiraValida,
  rotuloBandeira,
  calcularLiquido,
  configBandeiraVazia,
  dataRecebimentoCartao,
  diferencaFechamento,
  resumoPorBandeira,
  taxaDaForma,
  type Bandeira,
  type ConfigTaxaBandeira,
  type ConfigTaxas as ConfigTaxasBase,
  type ItemCartaoBandeira,
  type ResumoBandeira,
} from './financeiro';

export type { Bandeira, ConfigTaxaBandeira, ResumoBandeira };

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export interface Resultado<T> {
  dados: T;
  /** Mensagem em pt-BR para mostrar na seção; null quando está tudo bem. */
  erro: string | null;
  /** true quando a tabela/RPC/coluna ainda não existe no banco. */
  ausente: boolean;
}

const ok = <T,>(dados: T): Resultado<T> => ({ dados, erro: null, ausente: false });

export interface ConfigTaxas extends ConfigTaxasBase {
  fonte: 'config_taxas' | 'loja_configuracao' | 'padrao';
  /** true quando alguma taxa foi configurada (taxa null = não sei). */
  configurada: boolean;
}

export const CONFIG_TAXAS_PADRAO: ConfigTaxas = {
  taxaDebito: null,
  taxaCredito: null,
  diasRecebimentoDebito: 1,
  diasRecebimentoCredito: 30,
  bandeiras: BANDEIRAS.map((b) => configBandeiraVazia(b.valor)),
  fonte: 'padrao',
  configurada: false,
};

export interface ContaReceber {
  id: string;
  cliente: string;
  descricao: string;
  valor: number;
  vencimento: string; // AAAA-MM-DD
  recebidoEm: string | null;
  forma: string | null;
  criadoPor: string | null;
  criadoEm: string | null;
  /** Versão otimista de edição (null antes da migration A5). */
  versao?: number | null;
}

export interface ContaFixa {
  id: string;
  nome: string;
  fornecedor: string;
  categoria: string;
  valor: number;
  diaVencimento: number; // 1..28 (regra do banco)
  ativa: boolean;
  versao?: number | null;
}

export interface SaldoConta {
  id: string;
  nome: string;
  saldo: number;
  atualizadoEm: string | null;
  atualizadoPor: string | null;
  versao?: number | null;
}

export interface RecebivelCartao {
  lancamentoId: string;
  dataVenda: string;
  descricao: string;
  forma: 'debito' | 'credito';
  bandeira: Bandeira | null;
  parcelas: number;
  bruto: number;
  /** null = taxa ainda não configurada (líquido mostrado é o bruto). */
  taxaPercentual: number | null;
  /** Desconto informado manualmente para esta venda (sobrescreve o padrão). */
  taxaManual: boolean;
  /** Desconto manual em R$ gravado na venda; null fora do manual. */
  taxaDescontoValor: number | null;
  /** Taxa padrão atual da bandeira/geral para esta venda (comparação). */
  taxaPadrao: number | null;
  taxaValor: number;
  liquido: number;
  /** Crédito parcelado: data da ÚLTIMA parcela (decisão da lib/migration). */
  dataRecebimento: string;
  /** true quando taxa/líquido/data vieram gravados no lançamento. */
  doLancamento: boolean;
  /** Versão otimista do lançamento (null antes da migration A5). */
  versao?: number | null;
}

export interface CartaoResumo {
  /** Parcelas que ainda vão cair (dataRecebimento >= hoje), em ordem. */
  aCair: RecebivelCartao[];
  totalACair: number;
  /** Taxas das vendas de cartão feitas no mês atual (pela data da venda). */
  taxasMes: number;
  brutoMes: number;
  liquidoMes: number;
  qtdMes: number;
  /** Vendas do mês sem taxa configurada (líquido = bruto, estimativa). */
  semTaxaMes: number;
  /** Mês e a cair divididos por bandeira (sem bandeira por último). */
  porBandeira: ResumoBandeira[];
}

export interface BoletoProjecao {
  id: string;
  nome: string;
  valor: number;
  vencimento: string;
  pago: boolean;
}

export type ValoresPorForma = Record<Forma, number>;

export const valoresPorFormaVazios = (): ValoresPorForma => ({
  debito: 0, credito: 0, pix: 0, dinheiro: 0,
});

export interface FechamentoConferencia {
  data: string;
  esperado: ValoresPorForma;
  contado: ValoresPorForma;
  diferenca: number;
  justificativa: string;
  fechadoPor: string | null;
  fechadoEm: string | null;
}

export interface BackupRegistro {
  quando: string | null;
  detalhe: string;
  tamanhoBytes: number | null;
}

// ---------------------------------------------------------------------------
// Erros em pt-BR + detecção de "ainda não existe no banco"
// ---------------------------------------------------------------------------

interface ErroSupabaseLike { message?: string; code?: string }

export function ehAusente(e: unknown): boolean {
  const erro = (e ?? {}) as ErroSupabaseLike;
  const codigo = String(erro.code ?? '');
  const msg = String(erro.message ?? e ?? '');
  if (['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(codigo)) return true;
  return /does not exist|schema cache|could not find the (table|column|function)|relation .* does not exist/i.test(msg);
}

export function traduzirErroFinanceiro(e: unknown, contexto: string): string {
  if (ehAusente(e)) {
    return `${contexto} ainda não está disponível no banco (migration pendente). O restante do Financeiro continua funcionando.`;
  }
  const base = traduzirErro(e);
  return base === 'Não foi possível concluir. Tente novamente.'
    ? `${contexto}: não foi possível concluir. Tente novamente.`
    : base;
}

function falha<T>(e: unknown, contexto: string, vazio: T): Resultado<T> {
  return { dados: vazio, erro: traduzirErroFinanceiro(e, contexto), ausente: ehAusente(e) };
}

const numero = (v: unknown, padrao = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : padrao;
};
const texto = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const textoOuNull = (v: unknown): string | null => (v ? String(v) : null);
const centavos = (v: number): number => Math.round(v * 100);
const deCentavos = (c: number): number => c / 100;

// ---------------------------------------------------------------------------
// Configuração das taxas da maquininha
// ---------------------------------------------------------------------------

function configDaLinha(linha: Record<string, unknown> | null, fonte: ConfigTaxas['fonte']): ConfigTaxas | null {
  if (!linha) return null;
  const taxaOuNull = (v: unknown) => (v === null || v === undefined ? null : numero(v));
  const taxaDebito = taxaOuNull(linha.taxa_debito);
  const taxaCredito = taxaOuNull(linha.taxa_credito);
  return {
    taxaDebito,
    taxaCredito,
    diasRecebimentoDebito: Math.max(0, Math.round(numero(linha.dias_recebimento_debito, 1))),
    diasRecebimentoCredito: Math.max(0, Math.round(numero(linha.dias_recebimento_credito, 30))),
    bandeiras: BANDEIRAS.map((b) => configBandeiraVazia(b.valor)),
    fonte,
    configurada: taxaDebito !== null || taxaCredito !== null,
  };
}

/** Linhas de config_taxas_bandeiras -> padrão na ordem fixa + criadas pela loja. */
function bandeirasDasLinhas(linhas: Record<string, unknown>[]): ConfigTaxaBandeira[] {
  const taxaOuNull = (v: unknown) => (v === null || v === undefined ? null : numero(v));
  const diasOuNull = (v: unknown) => (v === null || v === undefined
    ? null : Math.max(0, Math.round(numero(v))));
  const daLinha = (linha: Record<string, unknown>, valor: string, rotuloPadrao: string): ConfigTaxaBandeira => ({
    bandeira: valor,
    rotulo: texto(linha.rotulo) || rotuloPadrao,
    taxaDebito: taxaOuNull(linha.taxa_debito),
    taxaCredito: taxaOuNull(linha.taxa_credito),
    taxaCreditoParcelado: taxaOuNull(linha.taxa_credito_parcelado),
    diasRecebimentoDebito: diasOuNull(linha.dias_recebimento_debito),
    diasRecebimentoCredito: diasOuNull(linha.dias_recebimento_credito),
  });
  const padrao = BANDEIRAS.map(({ valor, rotulo }) => {
    const linha = linhas.find((l) => bandeiraValida(l.bandeira) === valor);
    return linha ? daLinha(linha, valor, rotulo) : configBandeiraVazia(valor);
  });
  const extras = linhas
    .filter((l) => {
      const v = bandeiraValida(l.bandeira);
      return v !== null && !BANDEIRAS.some((b) => b.valor === v);
    })
    .sort((a, b) => String(a.rotulo ?? a.bandeira).localeCompare(String(b.rotulo ?? b.bandeira), 'pt-BR'))
    .map((linha) => daLinha(linha, bandeiraValida(linha.bandeira) as string, rotuloBandeira(bandeiraValida(linha.bandeira))));
  return [...padrao, ...extras];
}

const algumaTaxaBandeira = (bandeiras: ConfigTaxaBandeira[]): boolean => bandeiras.some(
  (b) => b.taxaDebito !== null || b.taxaCredito !== null || b.taxaCreditoParcelado !== null,
);

export async function carregarConfigTaxas(): Promise<Resultado<ConfigTaxas>> {
  let geral: ConfigTaxas | null = null;
  // 1) config_taxas (tabela dedicada, se a migration a criou)
  try {
    const { data, error } = await supabase.from('config_taxas').select('*').limit(1);
    if (!error) {
      geral = configDaLinha((data?.[0] as Record<string, unknown>) ?? null, 'config_taxas')
        ?? { ...CONFIG_TAXAS_PADRAO, fonte: 'config_taxas' as const };
    } else if (!ehAusente(error)) {
      return falha(error, 'Configuração das taxas', CONFIG_TAXAS_PADRAO);
    }
  } catch (e) {
    if (!ehAusente(e)) return falha(e, 'Configuração das taxas', CONFIG_TAXAS_PADRAO);
  }
  // 2) loja_configuracao (colunas novas na tabela que já existe)
  if (!geral) {
    try {
      const { data, error } = await supabase
        .from('loja_configuracao')
        .select('taxa_debito,taxa_credito,dias_recebimento_debito,dias_recebimento_credito')
        .limit(1);
      if (!error) {
        geral = configDaLinha((data?.[0] as Record<string, unknown>) ?? null, 'loja_configuracao');
      }
    } catch { /* cai para o padrão abaixo */ }
  }
  if (!geral) {
    // Sem config no banco: padrão honesto (taxas vazias até configurar).
    return {
      dados: CONFIG_TAXAS_PADRAO,
      erro: 'Taxas da maquininha ainda não disponíveis no banco (migration pendente): líquido estimado pelo bruto, débito em 1 dia e crédito em 30.',
      ausente: true,
    };
  }
  // 3) Taxas por bandeira (tabela própria; ausente = só a geral vale).
  try {
    const { data, error } = await supabase.from('config_taxas_bandeiras').select('*');
    if (!error) {
      geral = { ...geral, bandeiras: bandeirasDasLinhas((data ?? []) as Record<string, unknown>[]) };
    } else if (!ehAusente(error)) {
      return falha(error, 'Taxas por bandeira', geral);
    }
  } catch (e) {
    if (!ehAusente(e)) return falha(e, 'Taxas por bandeira', geral);
  }
  const configurada = geral.configurada || algumaTaxaBandeira(geral.bandeiras);
  const cfg = { ...geral, configurada };
  return configurada ? ok(cfg) : {
    dados: cfg,
    erro: 'Taxas da maquininha ainda não configuradas: o líquido do cartão está sendo estimado pelo bruto. Configure abaixo, por bandeira ou na taxa geral.',
    ausente: false,
  };
}

export async function salvarConfigTaxas(
  cfg: ConfigTaxasBase,
  atualizadoPor?: string,
): Promise<void> {
  const valores = {
    taxa_debito: cfg.taxaDebito,
    taxa_credito: cfg.taxaCredito,
    dias_recebimento_debito: cfg.diasRecebimentoDebito,
    dias_recebimento_credito: cfg.diasRecebimentoCredito,
    ...(atualizadoPor ? { atualizado_por: atualizadoPor } : {}),
    atualizado_em: new Date().toISOString(),
  };
  const linhasBandeiras = cfg.bandeiras.map((b) => ({
    bandeira: b.bandeira,
    rotulo: b.rotulo,
    taxa_debito: b.taxaDebito,
    taxa_credito: b.taxaCredito,
    taxa_credito_parcelado: b.taxaCreditoParcelado,
    dias_recebimento_debito: b.diasRecebimentoDebito,
    dias_recebimento_credito: b.diasRecebimentoCredito,
    ...(atualizadoPor ? { atualizado_por: atualizadoPor } : {}),
    atualizado_em: new Date().toISOString(),
  }));
  const { error } = await supabase.rpc('salvar_taxas_atomico', {
    p_geral: valores, p_bandeiras: linhasBandeiras,
  });
  if (error) {
    if (ehAusente(error)) throw new Error('Atualize o banco com a migration de integridade de 21/12 antes de salvar taxas. Nenhuma taxa foi alterada.');
    throw new Error(traduzirErroFinanceiro(error, 'Salvar as taxas'));
  }
}

// ---------------------------------------------------------------------------
// Gaveta (caixa físico) e saldos em banco
// ---------------------------------------------------------------------------

export async function carregarGaveta(): Promise<Resultado<number>> {
  try {
    const saldo = await carregarSaldoCaixaFisico();
    return ok(saldo.total);
  } catch (e) {
    return falha(e, 'Saldo da gaveta', 0);
  }
}

export async function carregarSaldosContas(): Promise<Resultado<SaldoConta[]>> {
  try {
    const data = await carregarTodasPaginas((de, ate) => supabase.from('saldos_contas').select('*', { count: 'exact' }).order('nome').order('id').range(de, ate));
    return ok(((data ?? []) as Record<string, unknown>[]).map((l) => ({
      id: texto(l.id),
      nome: texto(l.nome) || 'Conta',
      saldo: numero(l.saldo),
      atualizadoEm: textoOuNull(l.atualizado_em),
      atualizadoPor: textoOuNull(l.atualizado_por),
      versao: l.versao == null ? null : numero(l.versao),
    })));
  } catch (e) {
    return falha(e, 'Saldos em banco', []);
  }
}

export async function salvarSaldoConta(args: {
  id?: string | null; nome: string; saldo: number; atualizadoPor: string;
  versaoEsperada?: number | null;
}): Promise<void> {
  const nome = args.nome.trim();
  const saldo = deCentavos(centavos(args.saldo));
  if (args.id) {
    const { error } = await supabase.rpc('atualizar_saldo_conta_conflito', {
      p_id: args.id, p_versao_esperada: args.versaoEsperada ?? null,
      p_nome: nome, p_saldo: saldo,
    });
    if (!error) return;
    if (!ehAusente(error)) throw new Error(traduzirErroFinanceiro(error, 'Atualizar o saldo'));
    confirmarMutacao(await supabase.from('saldos_contas').update({
      nome, saldo,
      atualizado_em: new Date().toISOString(),
      atualizado_por: args.atualizadoPor,
    }).eq('id', args.id).select('id'));
    return;
  }
  // Idempotente (A4): repetir após timeout devolve a conta original.
  const { error } = await supabase.rpc('criar_saldo_conta_idempotente', {
    p_client_id: obterChaveIdempotente('saldo-conta'),
    p_nome: nome, p_saldo: saldo,
  });
  if (error) {
    if (!ehAusente(error)) throw new Error(traduzirErroFinanceiro(error, 'Cadastrar a conta'));
    confirmarMutacao(await supabase.from('saldos_contas').insert({
      nome, saldo,
      atualizado_em: new Date().toISOString(),
      atualizado_por: args.atualizadoPor,
    }).select('id'));
  }
  limparChavesIdempotentes('saldo-conta');
}

export async function excluirSaldoConta(
  id: string,
  versaoEsperada?: number | null,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('excluir_registro_financeiro_conflito', {
      p_tabela: 'saldos_contas', p_id: id,
      p_versao_esperada: versaoEsperada ?? null,
    });
    if (!error) return;
    if (!ehAusente(error)) throw error;
    confirmarMutacao(await supabase.from('saldos_contas').delete().eq('id', id).select('id'));
  } catch (e) { if (e instanceof Error) throw e; throw new Error(traduzirErroFinanceiro(e, 'Excluir a conta')); }
}

// ---------------------------------------------------------------------------
// Contas a receber
// ---------------------------------------------------------------------------

function normalizarContaReceber(l: Record<string, unknown>): ContaReceber {
  return {
    id: texto(l.id),
    cliente: texto(l.cliente),
    descricao: texto(l.descricao),
    valor: numero(l.valor),
    vencimento: texto(l.vencimento),
    recebidoEm: textoOuNull(l.recebido_em),
    forma: textoOuNull(l.forma),
    criadoPor: textoOuNull(l.criado_por),
    criadoEm: textoOuNull(l.criado_em),
    versao: l.versao == null ? null : numero(l.versao),
  };
}

export async function carregarContasReceber(): Promise<Resultado<ContaReceber[]>> {
  try {
    const data = await carregarTodasPaginas((de, ate) => supabase
      .from('contas_receber').select('*', { count: 'exact' })
      .order('recebido_em', { ascending: true, nullsFirst: true })
      .order('vencimento', { ascending: true }).order('id').range(de, ate));
    return ok(((data ?? []) as Record<string, unknown>[]).map(normalizarContaReceber));
  } catch (e) {
    return falha(e, 'Contas a receber', []);
  }
}

export async function criarContaReceber(args: {
  cliente: string; descricao: string; valor: number; vencimento: string; criadoPor: string;
}): Promise<void> {
  // Idempotente (A4): a chave pendente só limpa após confirmação.
  const { error } = await supabase.rpc('criar_conta_receber_idempotente', {
    p_client_id: obterChaveIdempotente('conta-receber'),
    p_cliente: args.cliente.trim(),
    p_descricao: args.descricao.trim(),
    p_valor: deCentavos(centavos(args.valor)),
    p_vencimento: args.vencimento,
  });
  if (error) {
    if (!ehAusente(error)) throw new Error(traduzirErroFinanceiro(error, 'Cadastrar a conta a receber'));
    const direto = await supabase.from('contas_receber').insert({
      cliente: args.cliente.trim(),
      descricao: args.descricao.trim(),
      valor: deCentavos(centavos(args.valor)),
      vencimento: args.vencimento,
      criado_por: args.criadoPor,
    });
    if (direto.error) throw new Error(traduzirErroFinanceiro(direto.error, 'Cadastrar a conta a receber'));
  }
  limparChavesIdempotentes('conta-receber');
}

export async function marcarContaRecebida(
  id: string, forma: string, hoje: string, versaoEsperada?: number | null,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('definir_recebimento_conta_conflito', {
      p_id: id, p_versao_esperada: versaoEsperada ?? null,
      p_recebido_em: hoje, p_forma: forma,
    });
    if (!error) return;
    if (!ehAusente(error)) throw error;
    confirmarMutacao(await supabase.from('contas_receber').update({ recebido_em: hoje, forma })
      .eq('id', id).select('id'));
  } catch (e) { if (e instanceof Error) throw e; throw new Error(traduzirErroFinanceiro(e, 'Marcar como recebido')); }
}

export async function desfazerContaRecebida(
  id: string, versaoEsperada?: number | null,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('definir_recebimento_conta_conflito', {
      p_id: id, p_versao_esperada: versaoEsperada ?? null,
      p_recebido_em: null, p_forma: null,
    });
    if (!error) return;
    if (!ehAusente(error)) throw error;
    confirmarMutacao(await supabase.from('contas_receber').update({ recebido_em: null, forma: null })
      .eq('id', id).select('id'));
  } catch (e) { if (e instanceof Error) throw e; throw new Error(traduzirErroFinanceiro(e, 'Reabrir a conta')); }
}

export async function excluirContaReceber(
  id: string, versaoEsperada?: number | null,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('excluir_registro_financeiro_conflito', {
      p_tabela: 'contas_receber', p_id: id,
      p_versao_esperada: versaoEsperada ?? null,
    });
    if (!error) return;
    if (!ehAusente(error)) throw error;
    confirmarMutacao(await supabase.from('contas_receber').delete().eq('id', id).select('id'));
  } catch (e) { if (e instanceof Error) throw e; throw new Error(traduzirErroFinanceiro(e, 'Excluir a conta a receber')); }
}

// ---------------------------------------------------------------------------
// Cartão a cair (a partir dos lançamentos de débito/crédito)
// ---------------------------------------------------------------------------

export async function carregarCartao(hoje: string, config: ConfigTaxas): Promise<Resultado<CartaoResumo>> {
  const vazio: CartaoResumo = {
    aCair: [], totalACair: 0, taxasMes: 0, brutoMes: 0, liquidoMes: 0, qtdMes: 0,
    semTaxaMes: 0, porBandeira: [],
  };
  // Janela larga: crédito parcelado pode cair muitos meses depois da venda.
  const desde = somarDias(hoje, -(90 + (24 - 1) * 30));
  const colunasBandeira = 'id,data,valor,forma,parcelas,descricao,bandeira,taxa_percentual,taxa_manual,taxa_desconto_valor,valor_liquido,data_recebimento,versao';
  const colunasNovas = 'id,data,valor,forma,parcelas,descricao,taxa_percentual,valor_liquido,data_recebimento';
  const colunasBase = 'id,data,valor,forma,parcelas,descricao';
  try {
    const consultar = (colunas: string) => carregarTodasPaginas((de, ate) => {
      const q = supabase.from('lancamentos').select(colunas, { count: 'exact' })
        .eq('tipo', 'entrada').in('forma', ['debito', 'credito']).lte('data', hoje);
      // Recebimento manual futuro também entra, ainda que a venda seja antiga.
      const filtrada = colunas.includes('data_recebimento')
        ? q.or(`data.gte.${desde},data_recebimento.gte.${hoje}`)
        : q.gte('data', desde);
      return filtrada.order('data', { ascending: false }).order('id').range(de, ate);
    });
    let registros;
    try {
      registros = await consultar(colunasBandeira);
    } catch (e) {
      if (!ehAusente(e)) throw e;
      try { registros = await consultar(colunasNovas); }
      catch (e2) {
        if (!ehAusente(e2)) throw e2;
        registros = await consultar(colunasBase);
      }
    }

    const iniMes = inicioMes(hoje);
    const fimDoMes = fimMes(hoje);
    const aCair: RecebivelCartao[] = [];
    const itensBandeira: ItemCartaoBandeira[] = [];
    let taxasMesC = 0; let brutoMesC = 0; let liquidoMesC = 0; let qtdMes = 0; let semTaxaMes = 0;

    for (const linha of registros as unknown as Record<string, unknown>[]) {
      const forma = texto(linha.forma) as 'debito' | 'credito';
      const dataVenda = texto(linha.data);
      const bruto = numero(linha.valor);
      if (bruto <= 0 || !dataVenda) continue;
      const parcelas = forma === 'credito'
        ? Math.max(1, Math.min(24, Math.round(numero(linha.parcelas, 1)) || 1))
        : 1;
      const taxaGravada = linha.taxa_percentual === null || linha.taxa_percentual === undefined
        ? null : numero(linha.taxa_percentual);
      const liquidoGravado = linha.valor_liquido === null || linha.valor_liquido === undefined
        ? null : numero(linha.valor_liquido);
      const dataGravada = textoOuNull(linha.data_recebimento);
      const bandeira = bandeiraValida(linha.bandeira);
      const taxaPadrao = taxaDaForma(forma, config, bandeira, parcelas);
      const taxa = taxaGravada ?? taxaPadrao;
      // Sem taxa configurada o líquido é desconhecido (lib devolve null);
      // para a agenda/projeção usa-se o bruto como estimativa sinalizada.
      const liquido = liquidoGravado ?? calcularLiquido(bruto, taxa) ?? bruto;
      const dataRecebimento = dataGravada
        ?? dataRecebimentoCartao(dataVenda, forma, config, parcelas, bandeira)
        ?? dataVenda;

      if (dataVenda >= iniMes && dataVenda <= fimDoMes) {
        qtdMes += 1;
        brutoMesC += centavos(bruto);
        liquidoMesC += centavos(liquido);
        taxasMesC += centavos(bruto) - centavos(liquido);
        if (taxa === null && liquidoGravado === null) semTaxaMes += 1;
      }
      itensBandeira.push({
        bandeira, bruto, liquido,
        noMes: dataVenda >= iniMes && dataVenda <= fimDoMes,
        aCair: dataRecebimento >= hoje,
      });
      if (dataRecebimento < hoje) continue; // já caiu: não é mais "a cair"
      aCair.push({
        lancamentoId: texto(linha.id),
        dataVenda,
        descricao: texto(linha.descricao),
        forma,
        bandeira,
        parcelas,
        bruto,
        taxaPercentual: taxa,
        taxaManual: linha.taxa_manual === true && taxaGravada !== null,
        taxaDescontoValor: linha.taxa_desconto_valor === null
          || linha.taxa_desconto_valor === undefined
          ? null : numero(linha.taxa_desconto_valor),
        taxaPadrao,
        taxaValor: deCentavos(centavos(bruto) - centavos(liquido)),
        liquido,
        dataRecebimento,
        doLancamento: taxaGravada !== null || liquidoGravado !== null || dataGravada !== null,
        versao: linha.versao == null ? null : numero(linha.versao),
      });
    }
    aCair.sort((a, b) =>
      a.dataRecebimento.localeCompare(b.dataRecebimento) || b.liquido - a.liquido);
    return ok({
      aCair,
      totalACair: deCentavos(aCair.reduce((soma, r) => soma + centavos(r.liquido), 0)),
      taxasMes: deCentavos(taxasMesC),
      brutoMes: deCentavos(brutoMesC),
      liquidoMes: deCentavos(liquidoMesC),
      qtdMes,
      semTaxaMes,
      porBandeira: resumoPorBandeira(itensBandeira),
    });
  } catch (e) {
    return falha(e, 'Cartão a cair', vazio);
  }
}

/**
 * Desconto manual de uma venda específica (agenda de cartão a cair):
 * o administrador informa o valor REAL descontado pela maquininha, em
 * R$ (a taxa muda com volume/meta do mês). Grava taxa_desconto_valor +
 * taxa_manual; o trigger do banco faz líquido = bruto - desconto,
 * grava o percentual equivalente e mantém a data de recebimento.
 * desconto null limpa o manual e volta ao padrão da bandeira/geral.
 */
export async function atualizarTaxaLancamento(
  lancamentoId: string,
  descontoValor: number | null,
  versaoEsperada?: number | null,
): Promise<void> {
  const valores = descontoValor === null
    ? { taxa_desconto_valor: null, taxa_percentual: null, taxa_manual: false }
    : { taxa_desconto_valor: descontoValor, taxa_manual: true };
  try {
    let consulta = supabase.from('lancamentos').update(valores).eq('id', lancamentoId);
    if (versaoEsperada != null) consulta = consulta.eq('versao', versaoEsperada);
    confirmarMutacao(await consulta.select('id'));
  } catch (e) {
    if (versaoEsperada != null && e instanceof Error
        && e.message.startsWith('Nenhum registro foi alterado')) {
      throw new Error('Conflito de edição: esta venda foi alterada em outro aparelho. Atualize a tela, confira os valores atuais e tente de novo.');
    }
    if (e instanceof Error) throw e;
    throw new Error(traduzirErroFinanceiro(e, 'Ajustar o desconto da venda'));
  }
}

// ---------------------------------------------------------------------------
// Boletos para a projeção (tabela existente)
// ---------------------------------------------------------------------------

export async function carregarBoletosProjecao(): Promise<Resultado<BoletoProjecao[]>> {
  try {
    const data = await carregarTodasPaginas((de, ate) => supabase.from('boletos')
      .select('id,nome,material,valor,vencimento,pago_em', { count: 'exact' })
      .is('pago_em', null)
      .order('vencimento', { ascending: true }).order('id').range(de, ate));
    return ok(((data ?? []) as Record<string, unknown>[]).map((l) => ({
      id: texto(l.id),
      nome: texto(l.material) || texto(l.nome) || 'Boleto',
      valor: numero(l.valor),
      vencimento: texto(l.vencimento),
      pago: Boolean(l.pago_em),
    })));
  } catch (e) {
    // RLS de boletos hoje só libera o administrador máximo: para admin
    // comum isto pode voltar vazio/negado e a projeção avisa.
    return falha(e, 'Boletos da projeção', []);
  }
}

// ---------------------------------------------------------------------------
// Fechamento conferido
// ---------------------------------------------------------------------------

/** Esperado do dia por forma: entradas − saídas lançadas naquela data. */
export async function carregarEsperadoDia(data: string): Promise<Resultado<ValoresPorForma>> {
  try {
    const { data: linhas, error } = await supabase.rpc('resumo_lancamentos', {
      p_inicio: data, p_fim: data, p_grupo: 'total',
    });
    if (error) throw error;
    const esperadoC = { debito: 0, credito: 0, pix: 0, dinheiro: 0 };
    for (const l of (linhas ?? []) as Record<string, unknown>[]) {
      const forma = texto(l.forma) as Forma;
      if (!(forma in esperadoC)) continue;
      esperadoC[forma] += (texto(l.tipo) === 'entrada' ? 1 : -1) * centavos(numero(l.total));
    }
    return ok({
      debito: deCentavos(esperadoC.debito),
      credito: deCentavos(esperadoC.credito),
      pix: deCentavos(esperadoC.pix),
      dinheiro: deCentavos(esperadoC.dinheiro),
    });
  } catch (e) {
    return falha(e, 'Esperado do dia', valoresPorFormaVazios());
  }
}

function normalizarValoresPorForma(bruto: unknown): ValoresPorForma {
  const base = valoresPorFormaVazios();
  if (!bruto || typeof bruto !== 'object') return base;
  const obj = bruto as Record<string, unknown>;
  for (const { valor: forma } of FORMAS) base[forma] = numero(obj[forma]);
  return base;
}

export async function carregarFechamentoConferencia(
  data: string,
): Promise<Resultado<FechamentoConferencia | null>> {
  try {
    const { data: linha, error } = await supabase.from('fechamentos_conferencia')
      .select('*').eq('data', data).maybeSingle();
    if (error) throw error;
    if (!linha) return ok(null);
    const l = linha as Record<string, unknown>;
    return ok({
      data: texto(l.data),
      esperado: normalizarValoresPorForma(l.esperado),
      contado: normalizarValoresPorForma(l.contado),
      diferenca: numero(l.diferenca),
      justificativa: texto(l.justificativa),
      fechadoPor: textoOuNull(l.fechado_por),
      fechadoEm: textoOuNull(l.fechado_em),
    });
  } catch (e) {
    return falha(e, 'Fechamento conferido', null);
  }
}

export async function salvarFechamentoConferencia(args: {
  data: string;
  esperado: ValoresPorForma;
  contado: ValoresPorForma;
  justificativa: string;
  fechadoPor: string;
}): Promise<void> {
  const diferenca = diferencaFechamento(args.esperado, args.contado).diferenca;
  const valores = {
    data: args.data,
    esperado: args.esperado,
    contado: args.contado,
    diferenca,
    justificativa: args.justificativa.trim(),
    fechado_por: args.fechadoPor,
    fechado_em: new Date().toISOString(),
  };
  // Upsert por data; se a tabela não tiver unique em data, cai para
  // update/insert manual.
  const upsert = await supabase.from('fechamentos_conferencia')
    .upsert(valores, { onConflict: 'data' });
  if (!upsert.error) return;
  if (ehAusente(upsert.error)) {
    throw new Error(traduzirErroFinanceiro(upsert.error, 'Salvar o fechamento conferido'));
  }
  const atualizado = await supabase.from('fechamentos_conferencia')
    .update(valores).eq('data', args.data).select('data');
  if (!atualizado.error && (atualizado.data?.length ?? 0) > 0) return;
  const { error } = await supabase.from('fechamentos_conferencia').insert(valores);
  if (error) throw new Error(traduzirErroFinanceiro(error, 'Salvar o fechamento conferido'));
}

// ---------------------------------------------------------------------------
// Contas fixas recorrentes
// ---------------------------------------------------------------------------

export async function carregarContasFixas(): Promise<Resultado<ContaFixa[]>> {
  try {
    const data = await carregarTodasPaginas((de, ate) => supabase.from('contas_fixas_recorrentes')
      .select('*', { count: 'exact' }).order('dia_vencimento').order('nome').order('id').range(de, ate));
    return ok(((data ?? []) as Record<string, unknown>[]).map((l) => ({
      id: texto(l.id),
      nome: texto(l.nome),
      fornecedor: texto(l.fornecedor),
      categoria: texto(l.categoria),
      valor: numero(l.valor),
      diaVencimento: Math.max(1, Math.min(28, Math.round(numero(l.dia_vencimento, 1)))),
      ativa: l.ativa !== false,
      versao: l.versao == null ? null : numero(l.versao),
    })));
  } catch (e) {
    return falha(e, 'Contas fixas recorrentes', []);
  }
}

export async function criarContaFixa(args: {
  nome: string; fornecedor: string; categoria: string; valor: number; diaVencimento: number;
}): Promise<void> {
  const { error } = await supabase.rpc('criar_conta_fixa_idempotente', {
    p_client_id: obterChaveIdempotente('conta-fixa'),
    p_nome: args.nome.trim(),
    p_fornecedor: args.fornecedor.trim(),
    p_categoria: args.categoria.trim(),
    p_valor: deCentavos(centavos(args.valor)),
    p_dia_vencimento: args.diaVencimento,
  });
  if (error) {
    if (!ehAusente(error)) throw new Error(traduzirErroFinanceiro(error, 'Cadastrar a conta fixa'));
    const direto = await supabase.from('contas_fixas_recorrentes').insert({
      nome: args.nome.trim(),
      fornecedor: args.fornecedor.trim(),
      categoria: args.categoria.trim(),
      valor: deCentavos(centavos(args.valor)),
      dia_vencimento: args.diaVencimento,
      ativa: true,
    });
    if (direto.error) throw new Error(traduzirErroFinanceiro(direto.error, 'Cadastrar a conta fixa'));
  }
  limparChavesIdempotentes('conta-fixa');
}

export async function alternarContaFixa(
  id: string, ativa: boolean, versaoEsperada?: number | null,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('alternar_conta_fixa_conflito', {
      p_id: id, p_versao_esperada: versaoEsperada ?? null, p_ativa: ativa,
    });
    if (!error) return;
    if (!ehAusente(error)) throw error;
    confirmarMutacao(await supabase.from('contas_fixas_recorrentes').update({ ativa }).eq('id', id).select('id'));
  } catch (e) { if (e instanceof Error) throw e; throw new Error(traduzirErroFinanceiro(e, ativa ? 'Reativar a conta fixa' : 'Pausar a conta fixa')); }
}

export async function excluirContaFixa(
  id: string, versaoEsperada?: number | null,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('excluir_registro_financeiro_conflito', {
      p_tabela: 'contas_fixas_recorrentes', p_id: id,
      p_versao_esperada: versaoEsperada ?? null,
    });
    if (!error) return;
    if (!ehAusente(error)) throw error;
    confirmarMutacao(await supabase.from('contas_fixas_recorrentes').delete().eq('id', id).select('id'));
  } catch (e) { if (e instanceof Error) throw e; throw new Error(traduzirErroFinanceiro(e, 'Excluir a conta fixa')); }
}

/** Gera os boletos das contas fixas ativas; devolve quantos foram criados (se a RPC informar). */
export async function gerarBoletosRecorrentes(meses: number): Promise<number | null> {
  const { data, error } = await supabase.rpc('gerar_boletos_recorrentes', { p_meses: meses });
  if (error) throw new Error(traduzirErroFinanceiro(error, 'Gerar os boletos recorrentes'));
  if (typeof data === 'number') return data;
  if (data && typeof data === 'object') {
    const obj = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    const n = Number(obj?.gerados ?? obj?.quantidade ?? obj?.total);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Backup completo (administrador máximo)
// ---------------------------------------------------------------------------

export async function carregarUltimoBackup(): Promise<Resultado<BackupRegistro | null>> {
  try {
    let consulta = await supabase.from('backup_registros')
      .select('*').order('criado_em', { ascending: false }).limit(1);
    if (consulta.error && ehAusente(consulta.error)) {
      // Coluna de data com outro nome: tenta sem ordenar.
      consulta = await supabase.from('backup_registros').select('*').limit(50) as typeof consulta;
    }
    if (consulta.error) throw consulta.error;
    const linhas = (consulta.data ?? []) as unknown as Record<string, unknown>[];
    if (linhas.length === 0) return ok(null);
    const quandoDe = (l: Record<string, unknown>) =>
      textoOuNull(l.criado_em) ?? textoOuNull(l.gerado_em) ?? textoOuNull(l.data) ?? textoOuNull(l.quando);
    const ordenadas = [...linhas].sort((a, b) =>
      String(quandoDe(b) ?? '').localeCompare(String(quandoDe(a) ?? '')));
    const ultima = ordenadas[0];
    const detalhe = texto(ultima.detalhe) || texto(ultima.observacao) || texto(ultima.tipo);
    const tamanho = ultima.tamanho_bytes === null || ultima.tamanho_bytes === undefined
      ? null : numero(ultima.tamanho_bytes);
    return ok({ quando: quandoDe(ultima), detalhe, tamanhoBytes: tamanho });
  } catch (e) {
    return falha(e, 'Registro de backups', null);
  }
}

/** Chama exportar_backup() e devolve o JSON pronto para baixar. */
export async function exportarBackup(): Promise<unknown> {
  const { data, error } = await supabase.rpc('exportar_backup');
  if (error) throw new Error(traduzirErroFinanceiro(error, 'Exportar o backup'));
  if (data === null || data === undefined) {
    throw new Error('O servidor não devolveu o backup. Tente novamente.');
  }
  return data;
}

// ---------------------------------------------------------------------------
// Carga completa da tela (cada seção falha sozinha)
// ---------------------------------------------------------------------------

export interface DadosFinanceiro {
  config: Resultado<ConfigTaxas>;
  gaveta: Resultado<number>;
  saldosContas: Resultado<SaldoConta[]>;
  contasReceber: Resultado<ContaReceber[]>;
  cartao: Resultado<CartaoResumo>;
  boletos: Resultado<BoletoProjecao[]>;
  contasFixas: Resultado<ContaFixa[]>;
  ultimoBackup: Resultado<BackupRegistro | null>;
}

export async function carregarFinanceiro(hoje: string, adminMaximo: boolean): Promise<DadosFinanceiro> {
  const config = await carregarConfigTaxas();
  const [gaveta, saldosContas, contasReceber, cartao, boletos, contasFixas, ultimoBackup] =
    await Promise.all([
      carregarGaveta(),
      carregarSaldosContas(),
      carregarContasReceber(),
      carregarCartao(hoje, config.dados),
      adminMaximo ? carregarBoletosProjecao() : Promise.resolve({
        dados: [] as BoletoProjecao[], erro: 'Somente o administrador máximo pode consultar os boletos. Projeção parcial, sem esses pagamentos.', ausente: false,
      }),
      carregarContasFixas(),
      adminMaximo
        ? carregarUltimoBackup()
        : Promise.resolve(ok<BackupRegistro | null>(null)),
    ]);
  return { config, gaveta, saldosContas, contasReceber, cartao, boletos, contasFixas, ultimoBackup };
}
