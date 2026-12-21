// Financeiro da loja (Project M/Ion Eletric): funções puras, sem banco
// e sem tela. A migration 202612171400_financeiro_completo.sql aplica as
// mesmas regras no servidor (taxa/líquido/data de recebimento); aqui é a
// conta que a tela usa para mostrar antes de salvar e para projetar.
//
// Decisões (iguais no banco):
// - Taxa/líquido/data de recebimento só valem para ENTRADA em débito ou
//   crédito. Pix e dinheiro caem na hora; saída não tem taxa de venda.
// - Crédito parcelado: o líquido é o total da venda e a data de
//   recebimento guardada é a da ÚLTIMA parcela
//   (data + dias_credito + (parcelas - 1) * 30). Não há agenda parcela a
//   parcela nesta etapa; a projeção recebe o total nessa data, ou seja,
//   ela é conservadora (não antecipa as parcelas do meio).
// - Sem taxa informada/configurada, o líquido é null ("não sei"), nunca
//   um chute: a tela decide se mostra o bruto como estimativa.
// - Bandeira (2026-12-17): cada bandeira tem taxa/dias próprios de débito
//   e crédito; crédito parcelado (2x+) tem taxa própria opcional. Campo
//   da bandeira em branco cai para a configuração geral (config_taxas),
//   que também é o fallback de venda antiga sem bandeira. Parcelado sem
//   taxa própria usa a taxa de crédito da bandeira (e depois a geral).

export type FormaFinanceiro = 'debito' | 'credito' | 'pix' | 'dinheiro';

/** Slug da bandeira: padrão (visa…) ou criada pela loja (cabal…). */
export type Bandeira = string;

export const BANDEIRAS: { valor: Bandeira; rotulo: string }[] = [
  { valor: 'visa', rotulo: 'Visa' },
  { valor: 'mastercard', rotulo: 'Mastercard' },
  { valor: 'elo', rotulo: 'Elo' },
  { valor: 'amex', rotulo: 'Amex' },
  { valor: 'hipercard', rotulo: 'Hipercard' },
  { valor: 'outra', rotulo: 'Outra' },
];

const SLUG_BANDEIRA = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function bandeiraValida(v: unknown): Bandeira | null {
  return typeof v === 'string' && v.length <= 40 && SLUG_BANDEIRA.test(v) ? v : null;
}

/** "Alelo Refeição" -> "alelo-refeicao" (chave estável da bandeira nova). */
export function slugBandeira(nome: string): Bandeira | null {
  const slug = nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return bandeiraValida(slug);
}

export function rotuloBandeira(
  bandeira: Bandeira | null | undefined,
  rotulos?: Record<string, string>,
): string {
  if (!bandeira) return 'Sem bandeira';
  return BANDEIRAS.find((b) => b.valor === bandeira)?.rotulo
    ?? rotulos?.[bandeira]
    ?? bandeira.split('-').map((parte) => parte.charAt(0).toUpperCase() + parte.slice(1)).join(' ');
}

/** Taxas/dias de uma bandeira; null = usa a configuração geral. */
export interface ConfigTaxaBandeira {
  bandeira: Bandeira;
  /** Nome de exibição (bandeira criada pela loja guarda o nome digitado). */
  rotulo: string;
  taxaDebito: number | null;
  taxaCredito: number | null;
  /** Crédito em 2x ou mais; null = usa a taxa de crédito da bandeira. */
  taxaCreditoParcelado: number | null;
  diasRecebimentoDebito: number | null;
  diasRecebimentoCredito: number | null;
}

export const configBandeiraVazia = (bandeira: Bandeira, rotulo?: string): ConfigTaxaBandeira => ({
  bandeira,
  rotulo: rotulo ?? rotuloBandeira(bandeira),
  taxaDebito: null,
  taxaCredito: null,
  taxaCreditoParcelado: null,
  diasRecebimentoDebito: null,
  diasRecebimentoCredito: null,
});

export interface ConfigTaxas {
  /** % geral da maquininha no débito; null = ainda não configurada. */
  taxaDebito: number | null;
  /** % geral da maquininha no crédito; null = ainda não configurada. */
  taxaCredito: number | null;
  /** Dias corridos até o débito cair (padrão 1). */
  diasRecebimentoDebito: number;
  /** Dias corridos até a 1ª parcela do crédito cair (padrão 30). */
  diasRecebimentoCredito: number;
  /** Uma entrada por bandeira, na ordem de BANDEIRAS (vazia = geral). */
  bandeiras: ConfigTaxaBandeira[];
}

export const CONFIG_TAXAS_PADRAO: ConfigTaxas = {
  taxaDebito: null,
  taxaCredito: null,
  diasRecebimentoDebito: 1,
  diasRecebimentoCredito: 30,
  bandeiras: BANDEIRAS.map((b) => configBandeiraVazia(b.valor)),
};

export function configDaBandeira(
  config: ConfigTaxas,
  bandeira: Bandeira | null | undefined,
): ConfigTaxaBandeira | null {
  if (!bandeira) return null;
  return config.bandeiras.find((b) => b.bandeira === bandeira) ?? configBandeiraVazia(bandeira);
}

/** Arredonda para centavos (meio para cima), sem o erro clássico de float. */
function arredondar2(valor: number): number {
  const sinal = valor < 0 ? -1 : 1;
  return (sinal * Math.round(Math.abs(valor) * 100 + 1e-9)) / 100;
}

function exigirValorValido(valor: number, nome: string): void {
  if (!Number.isFinite(valor)) throw new RangeError(`${nome} inválido.`);
}

/**
 * Taxa da venda: bandeira primeiro (parcelado 2x+ usa a taxa própria,
 * se houver), depois a configuração geral. Null para pix/dinheiro ou
 * quando nada foi configurado (sem chute).
 */
export function taxaDaForma(
  forma: FormaFinanceiro,
  config: ConfigTaxas,
  bandeira: Bandeira | null = null,
  parcelas: number | null = 1,
): number | null {
  const daBandeira = configDaBandeira(config, bandeira);
  if (forma === 'debito') return daBandeira?.taxaDebito ?? config.taxaDebito;
  if (forma === 'credito') {
    const parcelado = (parcelas ?? 1) >= 2;
    if (parcelado && daBandeira?.taxaCreditoParcelado !== null
      && daBandeira?.taxaCreditoParcelado !== undefined) {
      return daBandeira.taxaCreditoParcelado;
    }
    return daBandeira?.taxaCredito ?? config.taxaCredito;
  }
  return null;
}

/** Dias até cair: bandeira primeiro, depois a configuração geral. */
export function diasDaForma(
  forma: FormaFinanceiro,
  config: ConfigTaxas,
  bandeira: Bandeira | null = null,
): number | null {
  const daBandeira = configDaBandeira(config, bandeira);
  if (forma === 'debito') {
    return daBandeira?.diasRecebimentoDebito ?? config.diasRecebimentoDebito;
  }
  if (forma === 'credito') {
    return daBandeira?.diasRecebimentoCredito ?? config.diasRecebimentoCredito;
  }
  return null;
}

/**
 * Líquido de uma venda no cartão: valor * (1 - taxa/100), 2 casas.
 * Taxa null/undefined (não informada) devolve null.
 */
export function calcularLiquido(valor: number, taxa: number | null | undefined): number | null {
  exigirValorValido(valor, 'Valor');
  if (valor < 0) throw new RangeError('Valor não pode ser negativo.');
  if (taxa === null || taxa === undefined) return null;
  exigirValorValido(taxa, 'Taxa');
  if (taxa < 0 || taxa > 100) throw new RangeError('Taxa precisa estar entre 0 e 100%.');
  return arredondar2(valor * (1 - taxa / 100));
}

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;

function paraDataUtc(data: string): Date {
  if (!RE_DATA.test(data)) throw new RangeError(`Data inválida: ${data}`);
  const d = new Date(`${data}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== data) {
    throw new RangeError(`Data inválida: ${data}`);
  }
  return d;
}

function somarDias(data: string, dias: number): string {
  const d = paraDataUtc(data);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Quando o dinheiro do cartão cai. Débito: data + dias de débito.
 * Crédito: data da última parcela (ver decisão no topo). Pix/dinheiro
 * devolvem null (já estão na mão).
 */
export function dataRecebimentoCartao(
  data: string,
  forma: FormaFinanceiro,
  config: ConfigTaxas,
  parcelas: number | null = 1,
  bandeira: Bandeira | null = null,
): string | null {
  paraDataUtc(data); // valida mesmo quando a forma não tem recebimento
  if (forma === 'debito') {
    return somarDias(data, Math.max(0, Math.trunc(diasDaForma(forma, config, bandeira) ?? 1)));
  }
  if (forma === 'credito') {
    const n = parcelas === null ? 1 : Math.trunc(parcelas);
    if (!Number.isFinite(n) || n < 1) throw new RangeError('Parcelas precisa ser pelo menos 1.');
    const dias = Math.max(0, Math.trunc(diasDaForma(forma, config, bandeira) ?? 30)) + (n - 1) * 30;
    return somarDias(data, dias);
  }
  return null;
}

export interface ItemProjecao {
  /** 'YYYY-MM-DD' do vencimento/recebimento. */
  data: string;
  valor: number;
}

export interface DiaProjecao {
  data: string;
  /** Recebíveis que caem neste dia (vencidos entram no dia de hoje). */
  entradas: number;
  /** Pagamentos que vencem neste dia (vencidos entram no dia de hoje). */
  saidas: number;
  /** Saldo ao fim do dia. */
  saldo: number;
}

export interface Projecao30Dias {
  /** Hoje até hoje+30, inclusive: 31 dias. */
  serie: DiaProjecao[];
  saldoFinal: number;
  saldoMinimo: number;
  /** Primeiro dia em que o saldo mínimo acontece. */
  dataSaldoMinimo: string;
}

/**
 * Projeção de caixa dos próximos 30 dias: saldo atual + recebíveis
 * (contas a receber e cartão a cair) - pagamentos (boletos/contas).
 * Item vencido (data < hoje) é lançado em hoje, porque continua
 * devendo/caindo; item depois de hoje+30 fica fora da janela.
 */
export function projecao30Dias(
  saldoAtual: number,
  recebiveis: ItemProjecao[],
  pagamentos: ItemProjecao[],
  hoje: string,
): Projecao30Dias {
  exigirValorValido(saldoAtual, 'Saldo atual');
  paraDataUtc(hoje);
  const fim = somarDias(hoje, 30);

  const entradasPorDia = new Map<string, number>();
  const saidasPorDia = new Map<string, number>();
  const acumular = (mapa: Map<string, number>, itens: ItemProjecao[]) => {
    for (const item of itens) {
      paraDataUtc(item.data);
      exigirValorValido(item.valor, 'Valor da projeção');
      if (item.data > fim) continue;
      const dia = item.data < hoje ? hoje : item.data;
      mapa.set(dia, arredondar2((mapa.get(dia) ?? 0) + item.valor));
    }
  };
  acumular(entradasPorDia, recebiveis);
  acumular(saidasPorDia, pagamentos);

  const serie: DiaProjecao[] = [];
  let saldo = arredondar2(saldoAtual);
  let saldoMinimo = Number.POSITIVE_INFINITY;
  let dataSaldoMinimo = hoje;
  for (let i = 0; i <= 30; i += 1) {
    const data = somarDias(hoje, i);
    const entradas = entradasPorDia.get(data) ?? 0;
    const saidas = saidasPorDia.get(data) ?? 0;
    saldo = arredondar2(saldo + entradas - saidas);
    serie.push({ data, entradas, saidas, saldo });
    if (saldo < saldoMinimo) {
      saldoMinimo = saldo;
      dataSaldoMinimo = data;
    }
  }
  return { serie, saldoFinal: saldo, saldoMinimo, dataSaldoMinimo };
}

/**
 * Saldo real consolidado: gaveta (caixa físico) + banco (saldos_contas)
 * + a cair (cartão/contas a receber ainda não recebidos). Banco pode
 * vir negativo; o total é arredondado em centavos.
 */
export function saldoReal(gaveta: number, banco: number, aCair: number): number {
  exigirValorValido(gaveta, 'Gaveta');
  exigirValorValido(banco, 'Banco');
  exigirValorValido(aCair, 'A cair');
  return arredondar2(gaveta + banco + aCair);
}

export interface DiferencaFechamento {
  /** contado - esperado por forma (união das chaves dos dois lados). */
  porForma: Record<string, number>;
  totalEsperado: number;
  totalContado: number;
  /** totalContado - totalEsperado: negativo = faltou, positivo = sobrou. */
  diferenca: number;
}

/**
 * Conferência do fechamento: esperado × contado por forma de pagamento
 * (ex.: { dinheiro: 320.5, pix: 150, debito: 80, credito: 200 }).
 * Sem chave de total: o total é a soma das formas.
 */
export function diferencaFechamento(
  esperado: Record<string, number>,
  contado: Record<string, number>,
): DiferencaFechamento {
  const chaves = [...new Set([...Object.keys(esperado), ...Object.keys(contado)])].sort();
  const porForma: Record<string, number> = {};
  let totalEsperado = 0;
  let totalContado = 0;
  for (const chave of chaves) {
    const e = esperado[chave] ?? 0;
    const c = contado[chave] ?? 0;
    exigirValorValido(e, `Esperado em ${chave}`);
    exigirValorValido(c, `Contado em ${chave}`);
    porForma[chave] = arredondar2(c - e);
    totalEsperado = arredondar2(totalEsperado + e);
    totalContado = arredondar2(totalContado + c);
  }
  return {
    porForma,
    totalEsperado,
    totalContado,
    diferenca: arredondar2(totalContado - totalEsperado),
  };
}

export interface ItemCartaoBandeira {
  bandeira: Bandeira | null;
  bruto: number;
  liquido: number;
  /** Venda feita no mês atual (entra nos totais do mês). */
  noMes: boolean;
  /** Ainda vai cair (entra no total a cair). */
  aCair: boolean;
}

export interface ResumoBandeira {
  bandeira: Bandeira | null;
  rotulo: string;
  qtdMes: number;
  brutoMes: number;
  taxasMes: number;
  liquidoMes: number;
  qtdACair: number;
  totalACair: number;
}

/**
 * Totais do cartão divididos por bandeira (venda antiga sem bandeira
 * entra em "Sem bandeira", por último). Só bandeira com movimento no
 * mês ou valor a cair aparece, na ordem de BANDEIRAS.
 */
export function resumoPorBandeira(itens: ItemCartaoBandeira[]): ResumoBandeira[] {
  const extras = [...new Set(itens.map((i) => i.bandeira).filter(
    (b): b is Bandeira => b !== null && !BANDEIRAS.some((p) => p.valor === b),
  ))].sort();
  const ordem: (Bandeira | null)[] = [...BANDEIRAS.map((b) => b.valor), ...extras, null];
  const resultado: ResumoBandeira[] = [];
  for (const bandeira of ordem) {
    const doGrupo = itens.filter((i) => i.bandeira === bandeira && (i.noMes || i.aCair));
    if (doGrupo.length === 0) continue;
    const doMes = doGrupo.filter((i) => i.noMes);
    const aCair = doGrupo.filter((i) => i.aCair);
    const brutoMes = arredondar2(doMes.reduce((s, i) => s + i.bruto, 0));
    const liquidoMes = arredondar2(doMes.reduce((s, i) => s + i.liquido, 0));
    resultado.push({
      bandeira,
      rotulo: rotuloBandeira(bandeira),
      qtdMes: doMes.length,
      brutoMes,
      taxasMes: arredondar2(brutoMes - liquidoMes),
      liquidoMes,
      qtdACair: aCair.length,
      totalACair: arredondar2(aCair.reduce((s, i) => s + i.liquido, 0)),
    });
  }
  return resultado;
}


/**
 * Taxa manual informada em REAIS descontados (a maquininha muda a taxa
 * conforme volume/meta do mês; o desconto real da venda manda).
 * Percentual equivalente = desconto / bruto * 100 (3 casas, como o banco).
 */
export function percentualDoDesconto(bruto: number, desconto: number): number {
  exigirValorValido(bruto, 'Valor');
  exigirValorValido(desconto, 'Desconto');
  if (bruto <= 0) throw new RangeError('Valor precisa ser maior que zero.');
  if (desconto < 0 || desconto > bruto) {
    throw new RangeError('Desconto precisa estar entre zero e o valor da venda.');
  }
  return Math.round((desconto / bruto) * 100 * 1000) / 1000;
}

/** Líquido quando o desconto real em R$ é informado: bruto - desconto. */
export function liquidoDoDesconto(bruto: number, desconto: number): number {
  percentualDoDesconto(bruto, desconto); // valida os dois
  return arredondar2(bruto - desconto);
}
