import { supabase } from './supabase';
import {
  limparChavesIdempotentes,
  obterChavesIdempotentes,
} from './idempotencia';
import { carregarTodasPaginas, confirmarMutacao } from './paginacao';
import { dataValida, fimMes, hojeBahia, nomeMes, partesData } from './caixa';

// Administrador máximo da loja: somente a conta da loja (UUID imutável no banco) enxerga
// a Área do Administrador (boletos) e ela não pode ser removida nem
// rebaixada. Quem é essa conta é definido só no banco: a tela pergunta via
// RPC eh_admin_maximo() (ver carregarEu em dados.ts) e nenhum e-mail real
// fica escrito no código — este arquivo vai para o bundle público do site
// e para o repositório público. A trava de verdade está no banco
// (migration 202612211600_identidade_admin_maximo_uuid.sql).

export interface Boleto {
  id: string;
  nome: string;
  material: string;
  grupo_id: string | null;
  parcela_numero: number | null;
  parcela_total: number | null;
  fornecedor: string;
  categoria: string;
  valor: number;
  vencimento: string; // AAAA-MM-DD
  pago_em: string | null; // AAAA-MM-DD
  observacao: string;
  criado_em: string;
  atualizado_em: string;
  /** Versão otimista de edição (null antes da migration A5). */
  versao?: number | null;
}

export type StatusBoleto = 'atrasado' | 'vencendo' | 'em_dia' | 'pago';

/** Janela do amarelo: vence hoje ou nos próximos 3 dias. */
export const DIAS_VENCENDO = 3;

function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);
}

export function statusBoleto(b: Pick<Boleto, 'vencimento' | 'pago_em'>, hoje: string = hojeBahia()): StatusBoleto {
  if (b.pago_em) return 'pago';
  const dias = diasEntre(hoje, b.vencimento);
  if (dias < 0) return 'atrasado';
  if (dias <= DIAS_VENCENDO) return 'vencendo';
  return 'em_dia';
}

export const ROTULO_STATUS: Record<StatusBoleto, string> = {
  atrasado: 'Atrasado',
  vencendo: 'Vencendo',
  em_dia: 'Em dia',
  pago: 'Pago',
};

export function textoPrazo(b: Pick<Boleto, 'vencimento' | 'pago_em'>, hoje: string = hojeBahia()): string {
  if (b.pago_em) return 'pago';
  const dias = diasEntre(hoje, b.vencimento);
  if (dias < 0) return `venceu há ${-dias} dia${dias === -1 ? '' : 's'}`;
  if (dias === 0) return 'vence hoje';
  if (dias === 1) return 'vence amanhã';
  return `vence em ${dias} dias`;
}

/** Atrasados e próximos primeiro; pagos por último (mais recentes antes). */
export function ordenarBoletos(boletos: Boleto[]): Boleto[] {
  return [...boletos].sort((a, b) => {
    const aPago = a.pago_em ? 1 : 0;
    const bPago = b.pago_em ? 1 : 0;
    if (aPago !== bPago) return aPago - bPago;
    if (!aPago) return a.vencimento.localeCompare(b.vencimento) || b.valor - a.valor;
    return (b.pago_em as string).localeCompare(a.pago_em as string) || b.vencimento.localeCompare(a.vencimento);
  });
}

export interface ResumoBoletos {
  totalPago: number;
  qtdPaga: number;
  totalAPagar: number;
  qtdAPagar: number;
  totalAtrasado: number;
  qtdAtrasada: number;
  totalVencendo: number;
  qtdVencendo: number;
  totalEmDia: number;
  qtdEmDia: number;
  /** A vencer nos próximos 7 dias (inclui hoje), sem contar atrasados. */
  totalProximos7: number;
  qtdProximos7: number;
  proximoVencimento: Boleto | null;
}

export function resumirBoletos(boletos: Boleto[], hoje: string = hojeBahia()): ResumoBoletos {
  const r: ResumoBoletos = {
    totalPago: 0, qtdPaga: 0, totalAPagar: 0, qtdAPagar: 0,
    totalAtrasado: 0, qtdAtrasada: 0, totalVencendo: 0, qtdVencendo: 0,
    totalEmDia: 0, qtdEmDia: 0,
    totalProximos7: 0, qtdProximos7: 0, proximoVencimento: null,
  };
  for (const b of ordenarBoletos(boletos)) {
    const status = statusBoleto(b, hoje);
    if (status === 'pago') { r.totalPago += b.valor; r.qtdPaga += 1; continue; }
    r.totalAPagar += b.valor; r.qtdAPagar += 1;
    if (!r.proximoVencimento) r.proximoVencimento = b;
    if (status === 'atrasado') { r.totalAtrasado += b.valor; r.qtdAtrasada += 1; }
    if (status === 'vencendo') { r.totalVencendo += b.valor; r.qtdVencendo += 1; }
    if (status === 'em_dia') { r.totalEmDia += b.valor; r.qtdEmDia += 1; }
    const dias = diasEntre(hoje, b.vencimento);
    if (dias >= 0 && dias <= 7) { r.totalProximos7 += b.valor; r.qtdProximos7 += 1; }
  }
  return r;
}

export interface GrupoBoletos {
  rotulo: string;
  pago: number;
  aPagar: number;
  total: number;
  qtd: number;
}

/** Gasto por categoria (ou fornecedor, quando categoria vazia). */
export function agruparBoletos(boletos: Boleto[]): GrupoBoletos[] {
  const mapa = new Map<string, GrupoBoletos>();
  for (const b of boletos) {
    const rotulo = b.categoria.trim() || b.fornecedor.trim() || 'Sem categoria';
    const g = mapa.get(rotulo) ?? { rotulo, pago: 0, aPagar: 0, total: 0, qtd: 0 };
    if (b.pago_em) g.pago += b.valor; else g.aPagar += b.valor;
    g.total += b.valor; g.qtd += 1;
    mapa.set(rotulo, g);
  }
  return [...mapa.values()].sort((a, b) => b.total - a.total);
}

export interface PrevisaoMes {
  rotulo: string;
  valor: number;
  qtd: number;
  atrasado?: boolean;
}

/** Previsão: atrasados somados + a pagar por mês de vencimento (6 meses). */
export function previsaoBoletos(boletos: Boleto[], hoje: string = hojeBahia(), meses = 6): PrevisaoMes[] {
  const { ano, mes } = partesData(hoje);
  const lista: PrevisaoMes[] = [{ rotulo: 'Atrasado', valor: 0, qtd: 0, atrasado: true }];
  for (let i = 0; i < meses; i += 1) {
    const total = (mes - 1) + i;
    const a = ano + Math.floor(total / 12);
    const m = (total % 12) + 1;
    lista.push({ rotulo: `${nomeMes(m, true)}/${String(a).slice(2)}`, valor: 0, qtd: 0 });
  }
  for (const b of boletos) {
    if (b.pago_em) continue;
    if (b.vencimento < hoje) { lista[0].valor += b.valor; lista[0].qtd += 1; continue; }
    const p = partesData(b.vencimento);
    const indice = (p.ano - ano) * 12 + (p.mes - mes);
    if (indice >= 0 && indice < meses) {
      lista[indice + 1].valor += b.valor;
      lista[indice + 1].qtd += 1;
    }
  }
  return lista;
}

export interface RascunhoBoleto {
  nome: string;
  material?: string;
  grupoId?: string | null;
  parcelaNumero?: number | null;
  parcelaTotal?: number | null;
  fornecedor: string;
  categoria: string;
  valor: number | null;
  vencimento: string;
  pagoEm: string | null;
  observacao: string;
}

export function validarBoleto(r: RascunhoBoleto): string | null {
  if (!r.nome.trim() && !r.material?.trim()) return 'Informe o material do boleto (ex.: cimento).';
  if (r.nome.trim().length > 120) return 'Nome do boleto muito longo.';
  if (r.fornecedor.trim().length > 120) return 'Fornecedor muito longo.';
  if (r.categoria.trim().length > 80) return 'Categoria muito longa.';
  if (r.observacao.trim().length > 300) return 'Observação muito longa.';
  if (r.valor === null || !Number.isFinite(r.valor) || r.valor <= 0) return 'Informe um valor maior que zero.';
  if (r.valor > 99_999_999) return 'Valor alto demais; confira se digitou certo.';
  if (!dataValida(r.vencimento)) return 'Informe a data de vencimento.';
  if (r.pagoEm !== null && !dataValida(r.pagoEm)) return 'Data de pagamento inválida.';
  return null;
}

/** Divide o total em parcelas iguais; os centavos que sobram vão na última. */
export function dividirValorParcelas(total: number, quantidade: number): number[] {
  const centavos = Math.round(total * 100);
  const base = Math.floor(centavos / quantidade);
  const resto = centavos - base * quantidade;
  return Array.from({ length: quantidade }, (_, i) =>
    (base + (i === quantidade - 1 ? resto : 0)) / 100);
}

/** Soma meses mantendo o dia (31 em mês curto cai no último dia). */
export function somarMesesPreservandoDia(data: string, meses: number): string {
  const base = partesData(data);
  const total = base.ano * 12 + (base.mes - 1) + meses;
  const ano = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const ultimoDia = partesData(fimMes(`${ano}-${String(mes).padStart(2, '0')}-01`)).dia;
  const dia = Math.min(base.dia, ultimoDia);
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/**
 * Vencimento de cada parcela: mensal a partir do primeiro, com o último
 * vencimento exatamente na data final informada.
 */
export function gerarVencimentosParcelas(
  primeiro: string,
  ultimo: string,
  quantidade: number,
): string[] {
  if (quantidade <= 1) return [primeiro];
  const somarMes = (n: number): string => somarMesesPreservandoDia(primeiro, n);
  return Array.from({ length: quantidade }, (_, i) =>
    i === quantidade - 1 ? ultimo : somarMes(i));
}

export interface ParcelaGerada {
  numero: number;
  total: number;
  valor: number;
  vencimento: string;
}

export function gerarParcelas(
  valorTotal: number,
  quantidade: number,
  primeiroVencimento: string,
  ultimoVencimento: string,
): ParcelaGerada[] {
  const valores = dividirValorParcelas(valorTotal, quantidade);
  const vencimentos = gerarVencimentosParcelas(primeiroVencimento, ultimoVencimento, quantidade);
  return valores.map((valor, i) => ({
    numero: i + 1, total: quantidade, valor, vencimento: vencimentos[i],
  }));
}

export function validarParcelas(
  quantidade: number,
  primeiro: string,
  ultimo: string,
): string | null {
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 60) {
    return 'Informe o número de parcelas entre 1 e 60.';
  }
  if (!dataValida(primeiro)) return 'Informe o primeiro vencimento.';
  if (quantidade > 1) {
    if (!dataValida(ultimo)) return 'Informe o último vencimento.';
    if (ultimo < primeiro) return 'O último vencimento precisa ser depois do primeiro.';
    const geradas = gerarVencimentosParcelas(primeiro, ultimo, quantidade);
    for (let i = 1; i < geradas.length; i += 1) {
      if (geradas[i] <= geradas[i - 1]) {
        return 'As datas não cabem nesse número de parcelas mensais. Ajuste o primeiro ou o último vencimento.';
      }
    }
  }
  return null;
}

// ---- Acesso aos dados (RLS no banco só libera o administrador máximo) ----

function normalizarBoleto(linha: Record<string, unknown>): Boleto {
  return {
    id: String(linha.id),
    nome: String(linha.nome ?? ''),
    material: String(linha.material ?? linha.nome ?? ''),
    grupo_id: linha.grupo_id ? String(linha.grupo_id) : null,
    parcela_numero: linha.parcela_numero ? Number(linha.parcela_numero) : null,
    parcela_total: linha.parcela_total ? Number(linha.parcela_total) : null,
    fornecedor: String(linha.fornecedor ?? ''),
    categoria: String(linha.categoria ?? ''),
    valor: Number(linha.valor),
    vencimento: String(linha.vencimento),
    pago_em: linha.pago_em ? String(linha.pago_em) : null,
    observacao: String(linha.observacao ?? ''),
    criado_em: String(linha.criado_em ?? ''),
    atualizado_em: String(linha.atualizado_em ?? ''),
    versao: linha.versao == null ? null : Number(linha.versao),
  };
}

export async function contarBoletosAtrasados(hoje: string = hojeBahia()): Promise<number> {
  const { count, error } = await supabase
    .from('boletos')
    .select('id', { count: 'exact', head: true })
    .is('pago_em', null)
    .lt('vencimento', hoje);
  if (error) throw error;
  return count ?? 0;
}

function rpcAusente(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  return ['42883', 'PGRST202', 'PGRST204', '42703'].includes(String(e.code ?? ''))
    || /does not exist|schema cache|could not find the (function|column)/i.test(String(e.message ?? ''));
}

export async function listarBoletos(): Promise<Boleto[]> {
  const consultar = (colunas: string) => carregarTodasPaginas((de, ate) => supabase
    .from('boletos')
    .select(colunas, { count: 'exact' })
    .order('vencimento', { ascending: true }).order('id').range(de, ate));
  let data;
  try {
    data = await consultar('id,nome,material,grupo_id,parcela_numero,parcela_total,fornecedor,categoria,valor,vencimento,pago_em,observacao,criado_em,atualizado_em,versao');
  } catch (e) {
    if (!rpcAusente(e)) throw e;
    data = await consultar('id,nome,material,grupo_id,parcela_numero,parcela_total,fornecedor,categoria,valor,vencimento,pago_em,observacao,criado_em,atualizado_em');
  }
  return ordenarBoletos(((data ?? []) as unknown as Record<string, unknown>[]).map(normalizarBoleto));
}

function payload(r: RascunhoBoleto) {
  const material = (r.material ?? r.nome).trim();
  return {
    nome: material,
    material,
    grupo_id: r.grupoId ?? null,
    parcela_numero: r.parcelaNumero ?? null,
    parcela_total: r.parcelaTotal ?? null,
    fornecedor: r.fornecedor.trim(),
    categoria: r.categoria.trim(),
    valor: Math.round((r.valor as number) * 100) / 100,
    vencimento: r.vencimento,
    pago_em: r.pagoEm,
    observacao: r.observacao.trim(),
  };
}

export async function criarBoleto(r: RascunhoBoleto): Promise<void> {
  await criarBoletoParcelado(r, [{
    numero: 1, total: 1, valor: r.valor as number, vencimento: r.vencimento,
  }]);
}

export async function atualizarBoleto(
  id: string,
  r: RascunhoBoleto,
  versaoEsperada?: number | null,
): Promise<void> {
  const dados = payload(r);
  const { error } = await supabase.rpc('atualizar_boleto_conflito', {
    p_id: id,
    p_versao_esperada: versaoEsperada ?? null,
    p_nome: dados.nome,
    p_material: dados.material,
    p_grupo_id: dados.grupo_id,
    p_parcela_numero: dados.parcela_numero,
    p_parcela_total: dados.parcela_total,
    p_fornecedor: dados.fornecedor,
    p_categoria: dados.categoria,
    p_valor: dados.valor,
    p_vencimento: dados.vencimento,
    p_pago_em: dados.pago_em,
    p_observacao: dados.observacao,
  });
  if (!error) return;
  if (!rpcAusente(error)) throw error;
  // Migration A5 ainda não aplicada: caminho antigo, sem trava.
  confirmarMutacao(await supabase.from('boletos').update(dados).eq('id', id).select('id'));
}

export async function definirPagamentoBoleto(
  id: string,
  pagoEm: string | null,
  versaoEsperada?: number | null,
): Promise<void> {
  const { error } = await supabase.rpc('definir_pagamento_boleto_conflito', {
    p_id: id, p_versao_esperada: versaoEsperada ?? null, p_pago_em: pagoEm,
  });
  if (!error) return;
  if (!rpcAusente(error)) throw error;
  confirmarMutacao(await supabase.from('boletos').update({ pago_em: pagoEm }).eq('id', id).select('id'));
}

export async function excluirBoleto(
  id: string,
  versaoEsperada?: number | null,
): Promise<void> {
  const { error } = await supabase.rpc('excluir_boleto_conflito', {
    p_id: id, p_versao_esperada: versaoEsperada ?? null,
  });
  if (!error) return;
  if (!rpcAusente(error)) throw error;
  confirmarMutacao(await supabase.from('boletos').delete().eq('id', id).select('id'));
}

/**
 * Cadastra todas as parcelas de uma vez, ligadas pelo mesmo grupo.
 * Idempotente (A4): as chaves pendentes só são limpas após o servidor
 * confirmar; repetir após timeout devolve as parcelas originais.
 */
export async function criarBoletoParcelado(
  base: RascunhoBoleto,
  parcelas: ParcelaGerada[],
): Promise<void> {
  const grupoId = parcelas.length > 1
    ? obterChavesIdempotentes('boleto-grupo', 1)[0]
    : null;
  const chaves = obterChavesIdempotentes('boleto-parcelas', parcelas.length);
  const linhas = parcelas.map((parcela, i) => ({
    ...payload({
      ...base,
      valor: parcela.valor,
      vencimento: parcela.vencimento,
      pagoEm: parcelas.length === 1 ? base.pagoEm : null,
      grupoId,
      parcelaNumero: parcelas.length > 1 ? parcela.numero : null,
      parcelaTotal: parcelas.length > 1 ? parcela.total : null,
    }),
    client_id: chaves[i],
  }));
  const { error } = await supabase.rpc('criar_boletos_idempotente', {
    p_linhas: linhas,
  });
  if (error) {
    if (!rpcAusente(error)) throw error;
    // Migration A4 ainda não aplicada: insert direto antigo (sem
    // client_id, que a tabela ainda não tem).
    const semChave = linhas.map(({ client_id: _chave, ...resto }) => resto);
    const direto = await supabase.from('boletos').insert(semChave);
    if (direto.error) throw direto.error;
  }
  limparChavesIdempotentes('boleto-parcelas');
  limparChavesIdempotentes('boleto-grupo');
}
