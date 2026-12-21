// Caixa físico: quanto dinheiro há na gaveta, denominação por denominação.
// Valores em centavos para nunca errar centavo em conta de ponto flutuante.
import { supabase } from './supabase';
import { formatarBRL } from './caixa';

export interface Denominacao {
  centavos: number;
  rotulo: string;
  tipo: 'nota' | 'moeda';
}

export const DENOMINACOES: Denominacao[] = [
  { centavos: 20000, rotulo: 'R$ 200', tipo: 'nota' },
  { centavos: 10000, rotulo: 'R$ 100', tipo: 'nota' },
  { centavos: 5000, rotulo: 'R$ 50', tipo: 'nota' },
  { centavos: 2000, rotulo: 'R$ 20', tipo: 'nota' },
  { centavos: 1000, rotulo: 'R$ 10', tipo: 'nota' },
  { centavos: 500, rotulo: 'R$ 5', tipo: 'nota' },
  { centavos: 200, rotulo: 'R$ 2', tipo: 'nota' },
  { centavos: 100, rotulo: 'R$ 1', tipo: 'moeda' },
  { centavos: 50, rotulo: 'R$ 0,50', tipo: 'moeda' },
  { centavos: 25, rotulo: 'R$ 0,25', tipo: 'moeda' },
  { centavos: 10, rotulo: 'R$ 0,10', tipo: 'moeda' },
  { centavos: 5, rotulo: 'R$ 0,05', tipo: 'moeda' },
];

/** Quantidades por denominação: chave = centavos (texto), valor = quantidade. */
export type Contagem = Record<string, number>;

export function contagemVazia(): Contagem {
  return Object.fromEntries(DENOMINACOES.map((d) => [String(d.centavos), 0]));
}

export function normalizarContagem(bruto: unknown): Contagem {
  const base = contagemVazia();
  if (!bruto || typeof bruto !== 'object') return base;
  for (const d of DENOMINACOES) {
    const v = Number((bruto as Record<string, unknown>)[String(d.centavos)]);
    if (Number.isFinite(v)) base[String(d.centavos)] = Math.trunc(v);
  }
  return base;
}

/** Só as denominações com quantidade diferente de zero (para gravar). */
export function contagemCompacta(c: Contagem): Contagem {
  return Object.fromEntries(Object.entries(c).filter(([, q]) => q !== 0));
}

export function totalCentavos(c: Contagem): number {
  return DENOMINACOES.reduce((soma, d) => soma + d.centavos * (c[String(d.centavos)] ?? 0), 0);
}

export function totalReais(c: Contagem): number {
  return totalCentavos(c) / 100;
}

/** "2× R$ 50 · 1× R$ 20 · 3× R$ 0,50" — vazio quando não há nada. */
export function resumirContagem(c: Contagem): string {
  return DENOMINACOES
    .filter((d) => (c[String(d.centavos)] ?? 0) !== 0)
    .map((d) => `${c[String(d.centavos)]}× ${d.rotulo}`)
    .join(' · ');
}

export interface SaldoCaixaFisico {
  contagem: Contagem;
  total: number;
  /** Lançamentos antigos em dinheiro, sem detalhamento por denominação. */
  semDetalhamentoQtd: number;
  semDetalhamentoValor: number;
  ultimoAjusteEm: string | null;
  ultimoAjustePor: string | null;
}

export async function carregarSaldoCaixaFisico(): Promise<SaldoCaixaFisico> {
  const { data, error } = await supabase.rpc('caixa_fisico_saldo');
  if (error) throw error;
  const linha = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  const contagem = normalizarContagem(linha?.denominacoes);
  return {
    contagem,
    total: totalReais(contagem),
    semDetalhamentoQtd: Number(linha?.sem_detalhamento_qtd ?? 0),
    semDetalhamentoValor: Number(linha?.sem_detalhamento_valor ?? 0),
    ultimoAjusteEm: (linha?.ultimo_ajuste_em as string | null) ?? null,
    ultimoAjustePor: (linha?.ultimo_ajuste_por as string | null) ?? null,
  };
}

export type TipoMovimentoCaixaFisico =
  | 'entrada' | 'retirada' | 'troco' | 'ajuste' | 'estorno' | 'correcao';

export const ROTULOS_MOVIMENTO: Record<string, string> = {
  entrada: 'Entrada na gaveta',
  retirada: 'Retirada da gaveta',
  troco: 'Troco devolvido',
  ajuste: 'Ajuste de contagem',
  estorno: 'Estorno',
  correcao: 'Correção de lançamento',
};

export interface MovimentoCaixaFisico {
  id: number;
  tipo: TipoMovimentoCaixaFisico;
  lancamentoId: string | null;
  denominacoes: Contagem;
  valor: number;
  atorNome: string;
  atorTipo: string;
  resumo: string;
  criadoEm: string;
}

export async function listarMovimentosCaixaFisico(
  limite = 60,
  antes?: { criadoEm: string; id: number },
): Promise<MovimentoCaixaFisico[]> {
  const { data, error } = await supabase.rpc('listar_movimentos_caixa_fisico', {
    p_limite: limite,
    ...(antes ? { p_antes: antes.criadoEm, p_antes_id: antes.id } : {}),
  });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((l) => ({
    id: Number(l.id),
    tipo: String(l.tipo) as TipoMovimentoCaixaFisico,
    lancamentoId: (l.lancamento_id as string | null) ?? null,
    denominacoes: normalizarContagem(l.denominacoes),
    valor: Number(l.valor ?? 0),
    atorNome: String(l.ator_nome ?? 'Sistema'),
    atorTipo: String(l.ator_tipo ?? 'sistema'),
    resumo: String(l.resumo ?? ''),
    criadoEm: String(l.criado_em ?? ''),
  }));
}

/** Administrador define a contagem real da gaveta (abertura/conciliação). */
export async function ajustarContagemCaixaFisico(contagem: Contagem, motivo: string): Promise<void> {
  const { error } = await supabase.rpc('ajustar_contagem_caixa_fisico', {
    p_denominacoes: contagemCompacta(contagem),
    p_motivo: motivo.trim() || null,
  });
  if (error) throw error;
}

export interface DetalheDinheiro {
  entrou: Contagem;
  saiu: Contagem;
}

export function normalizarDetalhe(bruto: unknown): DetalheDinheiro | null {
  const item = Array.isArray(bruto) ? bruto[0] : bruto;
  if (!item || typeof item !== 'object') return null;
  const d = item as Record<string, unknown>;
  return { entrou: normalizarContagem(d.entrou), saiu: normalizarContagem(d.saiu) };
}

export interface DadosLancamentoDinheiro {
  id?: string | null;
  clientId?: string | null;
  /** Versão otimista esperada na edição (A5); null = sem trava. */
  versaoEsperada?: number | null;
  data: string;
  tipo: 'entrada' | 'saida';
  valor: number;
  descricao: string;
  categoriaId: string;
  entrou: Contagem;
  saiu: Contagem;
}

/**
 * Salva lançamento em dinheiro + detalhamento por denominação numa
 * transação só (RPC): ou grava tudo, ou nada. Devolve o id do lançamento.
 */
function rpcAusente(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  return ['42883', 'PGRST202'].includes(String(e.code ?? ''))
    || /does not exist|schema cache|could not find the function/i.test(String(e.message ?? ''));
}

export async function salvarLancamentoDinheiro(d: DadosLancamentoDinheiro): Promise<string> {
  const parametros = {
    p_id: d.id ?? null,
    p_client_id: d.clientId ?? null,
    p_data: d.data,
    p_tipo: d.tipo,
    p_valor: d.valor,
    p_descricao: d.descricao,
    p_categoria_id: d.categoriaId,
    p_entrou: contagemCompacta(d.entrou),
    p_saiu: contagemCompacta(d.saiu),
  };
  let { data, error } = await supabase.rpc('salvar_lancamento_dinheiro_v3', {
    ...parametros,
    p_versao_esperada: d.versaoEsperada ?? null,
  });
  if (error && rpcAusente(error)) {
    // Migration A5 ainda não aplicada: RPC anterior, sem trava.
    ({ data, error } = await supabase.rpc('salvar_lancamento_dinheiro', parametros));
  }
  if (error) throw error;
  const id = Array.isArray(data) ? data[0] : data;
  if (!id) throw new Error('Não foi possível confirmar o lançamento salvo.');
  return String(id);
}

/**
 * Confere, antes de salvar, se a gaveta tem as denominações que vão sair.
 * Devolve a mensagem de erro ou null. `saldo` é a contagem atual;
 * `entrou` soma antes do troco sair (recebeu, depois devolveu).
 */
export function erroEstoqueGaveta(saldo: Contagem, entrou: Contagem, saiu: Contagem): string | null {
  for (const d of DENOMINACOES) {
    const chave = String(d.centavos);
    const disponivel = (saldo[chave] ?? 0) + (entrou[chave] ?? 0);
    const pedido = saiu[chave] ?? 0;
    if (pedido > disponivel) {
      return `Não há ${d.tipo === 'nota' ? 'notas' : 'moedas'} de ${d.rotulo} suficientes na gaveta: ` +
        `há ${disponivel} e você marcou ${pedido} para sair. Confira a contagem no Caixa físico.`;
    }
  }
  return null;
}

export function rotuloTotal(c: Contagem): string {
  return formatarBRL(totalReais(c));
}

/** Resumo do caixa físico para Relatórios e exportações (valor à parte). */
export interface ItemCaixaFisicoRelatorio {
  rotulo: string;
  tipo: 'nota' | 'moeda';
  quantidade: number;
  subtotal: number;
}

export interface ResumoCaixaFisicoRelatorio {
  total: number;
  totalNotas: number;
  totalMoedas: number;
  itens: ItemCaixaFisicoRelatorio[];
  ultimoAjusteEm: string | null;
  ultimoAjustePor: string | null;
  semDetalhamentoQtd: number;
  semDetalhamentoValor: number;
}

export function resumoCaixaFisicoRelatorio(saldo: SaldoCaixaFisico): ResumoCaixaFisicoRelatorio {
  const itens = DENOMINACOES.map((d) => {
    const quantidade = saldo.contagem[String(d.centavos)] ?? 0;
    return {
      rotulo: d.rotulo,
      tipo: d.tipo,
      quantidade,
      subtotal: (d.centavos * quantidade) / 100,
    };
  });
  return {
    total: saldo.total,
    totalNotas: itens.filter((i) => i.tipo === 'nota').reduce((s, i) => s + i.subtotal, 0),
    totalMoedas: itens.filter((i) => i.tipo === 'moeda').reduce((s, i) => s + i.subtotal, 0),
    itens,
    ultimoAjusteEm: saldo.ultimoAjusteEm,
    ultimoAjustePor: saldo.ultimoAjustePor,
    semDetalhamentoQtd: saldo.semDetalhamentoQtd,
    semDetalhamentoValor: saldo.semDetalhamentoValor,
  };
}

export async function atualizarLancamentoRemovendoDinheiro(args: {
  id: string;
  data: string;
  tipo: string;
  valor: number;
  forma: string;
  bandeira?: string | null;
  descontoValor?: number | null;
  parcelas: number;
  descricao: string;
  categoriaId: string;
  versaoEsperada?: number | null;
}): Promise<string> {
  const parametros = {
    p_id: args.id,
    p_data: args.data,
    p_tipo: args.tipo,
    p_valor: args.valor,
    p_forma: args.forma,
    p_bandeira: args.bandeira ?? null,
    p_taxa_desconto_valor: args.descontoValor ?? null,
    p_parcelas: args.parcelas,
    p_descricao: args.descricao,
    p_categoria_id: args.categoriaId,
  };
  let { data, error } = await supabase.rpc('atualizar_lancamento_removendo_dinheiro_v3', {
    ...parametros,
    p_versao_esperada: args.versaoEsperada ?? null,
  });
  if (error && rpcAusente(error)) {
    ({ data, error } = await supabase.rpc('atualizar_lancamento_removendo_dinheiro_v2', parametros));
  }
  if (error) throw error;
  if (!data) throw new Error('Não foi possível confirmar a atualização do lançamento.');
  return String(data);
}
