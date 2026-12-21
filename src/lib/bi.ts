import {
  FORMAS,
  fimMes,
  formatarData,
  inicioMes,
  indiceDiaSemanaLoja,
  inicioSemana,
  detalheAnterioresPeriodo,
  nomeMes,
  partesData,
  progressoMetaComAnteriores,
  rotuloForma,
  somarDias,
  type DetalheAnteriorPeriodo,
  type Forma,
  type VendaAnteriorLike,
} from './caixa';
import type { Lancamento, Meta } from './dados';
import type { ResumoCaixaFisicoRelatorio } from './caixaFisico';

export type PresetPeriodo = 'dia' | 'semana' | 'mes' | 'ano' | 'personalizado';

export interface PeriodoBI {
  inicio: string;
  fim: string;
  titulo: string;
}

export interface PontoEvolucao {
  chave: string;
  rotulo: string;
  entradas: number;
  /** Segmento separado: vendas anteriores/fora do site alocadas neste ponto. */
  anteriores: number;
  saidas: number;
  saldo: number;
  qtd: number;
}

export interface GrupoBI {
  chave: string;
  rotulo: string;
  entradas: number;
  saidas: number;
  saldo: number;
  qtd: number;
  participacaoEntradas: number;
  participacaoSaidas: number;
}

export interface ResumoBI {
  /** Entradas lançadas no site (sem valores anteriores). */
  entradas: number;
  entradasSite: number;
  /** Valor manual anterior/fora do site considerado no período. */
  valoresAnteriores: number;
  /** Site + anteriores: base da meta. Não é saldo nem ticket. */
  entradasConsideradas: number;
  detalheAnteriores: DetalheAnteriorPeriodo[];
  saidas: number;
  saldo: number;
  qtd: number;
  qtdEntradas: number;
  qtdSaidas: number;
  qtdSaidasComComprovante: number;
  qtdSaidasSemComprovante: number;
  ticketMedioEntrada: number;
  melhorDia: { data: string; entradas: number; saldo: number; qtd: number } | null;
  meta: number | null;
  metaPercentual: number;
  metaRestante: number;
  metaAtingida: boolean;
  evolucao: PontoEvolucao[];
  granularidade: 'dia' | 'semana' | 'mes';
  porForma: GrupoBI[];
  porCategoria: GrupoBI[];
  porDiaSemana: GrupoBI[];
  porAutor: GrupoBI[];
}

const centavos = (n: number) => Math.round(Number(n) * 100);
const reais = (n: number) => n / 100;

export function periodoPreset(preset: Exclude<PresetPeriodo, 'personalizado'>, referencia: string): PeriodoBI {
  const { ano, mes } = partesData(referencia);
  if (preset === 'dia') return { inicio: referencia, fim: referencia, titulo: formatarData(referencia) };
  if (preset === 'semana') {
    const inicio = inicioSemana(referencia);
    const fim = somarDias(inicio, 6);
    return { inicio, fim, titulo: `Semana de ${formatarData(inicio)} a ${formatarData(fim)}` };
  }
  if (preset === 'mes') {
    return { inicio: inicioMes(referencia), fim: fimMes(referencia), titulo: `${nomeMes(mes)} de ${ano}` };
  }
  return { inicio: `${ano}-01-01`, fim: `${ano}-12-31`, titulo: `Ano de ${ano}` };
}

function diasEntre(inicio: string, fim: string): number {
  const a = Date.parse(`${inicio}T00:00:00Z`);
  const b = Date.parse(`${fim}T00:00:00Z`);
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function listaDatas(inicio: string, fim: string): string[] {
  const total = diasEntre(inicio, fim);
  return Array.from({ length: total + 1 }, (_, i) => somarDias(inicio, i));
}

function grupoVazio(chave: string, rotulo: string): GrupoBI & { entradasC: number; saidasC: number } {
  return {
    chave,
    rotulo,
    entradas: 0,
    saidas: 0,
    saldo: 0,
    qtd: 0,
    participacaoEntradas: 0,
    participacaoSaidas: 0,
    entradasC: 0,
    saidasC: 0,
  };
}

function finalizarGrupos(
  grupos: (GrupoBI & { entradasC: number; saidasC: number })[],
  entradasTotalC: number,
  saidasTotalC: number,
): GrupoBI[] {
  return grupos.map((g) => ({
    chave: g.chave,
    rotulo: g.rotulo,
    entradas: reais(g.entradasC),
    saidas: reais(g.saidasC),
    saldo: reais(g.entradasC - g.saidasC),
    qtd: g.qtd,
    participacaoEntradas: entradasTotalC > 0 ? (g.entradasC / entradasTotalC) * 100 : 0,
    participacaoSaidas: saidasTotalC > 0 ? (g.saidasC / saidasTotalC) * 100 : 0,
  }));
}

function somarGrupo(g: GrupoBI & { entradasC: number; saidasC: number }, l: Lancamento) {
  if (l.tipo === 'entrada') g.entradasC += centavos(l.valor);
  else g.saidasC += centavos(l.valor);
  g.qtd += 1;
}

function metaDoPeriodo(inicio: string, fim: string, metas: Meta[]): number | null {
  const pi = partesData(inicio);
  const pf = partesData(fim);
  const mensalExata = inicio === inicioMes(inicio) && fim === fimMes(inicio) && pi.ano === pf.ano && pi.mes === pf.mes;
  if (mensalExata) {
    const mensal = metas.find((m) => m.ano === pi.ano && m.mes === pi.mes)?.valor;
    if (mensal !== undefined) return mensal;
    const anual = metas.find((m) => m.ano === pi.ano && m.mes === 0)?.valor;
    return anual !== undefined ? Math.round((anual / 12) * 100) / 100 : null;
  }
  const anualExata = inicio === `${pi.ano}-01-01` && fim === `${pi.ano}-12-31`;
  if (anualExata) {
    const anual = metas.find((m) => m.ano === pi.ano && m.mes === 0)?.valor;
    if (anual !== undefined) return anual;
    const mensais = metas.filter((m) => m.ano === pi.ano && m.mes >= 1 && m.mes <= 12);
    return mensais.length === 12 ? Math.round(mensais.reduce((a, m) => a + m.valor, 0) * 100) / 100 : null;
  }

  let total = 0;
  let mesesCobertos = 0;
  let mesesTotal = 0;
  let cursor = inicioMes(inicio);
  while (cursor <= fim) {
    const p = partesData(cursor);
    const metaMes = metas.find((m) => m.ano === p.ano && m.mes === p.mes)?.valor;
    const metaAno = metas.find((m) => m.ano === p.ano && m.mes === 0)?.valor;
    const base = metaMes ?? (metaAno ? metaAno / 12 : undefined);
    mesesTotal += 1;
    if (base !== undefined) {
      mesesCobertos += 1;
      const iniMes = inicioMes(cursor);
      const fimDoMes = fimMes(cursor);
      const ini = inicio > iniMes ? inicio : iniMes;
      const fimTrecho = fim < fimDoMes ? fim : fimDoMes;
      const diasTrecho = diasEntre(ini, fimTrecho) + 1;
      const diasMes = diasEntre(iniMes, fimDoMes) + 1;
      total += base * (diasTrecho / diasMes);
    }
    cursor = somarDias(fimMes(cursor), 1);
  }
  return mesesTotal > 0 && mesesCobertos === mesesTotal ? Math.round(total * 100) / 100 : null;
}

export function calcularBI(
  lancamentos: Lancamento[],
  periodo: PeriodoBI,
  metas: Meta[],
  nomeCategoria: (id: string) => string,
  nomeAutor: (id: string | null) => string,
  vendasAnteriores: VendaAnteriorLike[] = [],
): ResumoBI {
  let entradasC = 0;
  let saidasC = 0;
  let qtdEntradas = 0;
  let qtdSaidas = 0;
  let qtdSaidasComComprovante = 0;

  const formas = new Map<Forma, ReturnType<typeof grupoVazio>>(
    FORMAS.map((f) => [f.valor, grupoVazio(f.valor, f.rotulo)]),
  );
  const categorias = new Map<string, ReturnType<typeof grupoVazio>>();
  const autores = new Map<string, ReturnType<typeof grupoVazio>>();
  const nomesSemana = ['Sábado', 'Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta'];
  const semana = nomesSemana.map((nome, i) => grupoVazio(String(i), nome));
  const porDia = new Map<string, { entradasC: number; saidasC: number; qtd: number }>();

  const validos = lancamentos.filter((l) => l.data >= periodo.inicio && l.data <= periodo.fim && Number.isFinite(l.valor) && l.valor > 0 && (l.tipo === 'entrada' || l.tipo === 'saida'));
  for (const l of validos) {
    const valorC = centavos(l.valor);
    if (l.tipo === 'entrada') {
      entradasC += valorC;
      qtdEntradas += 1;
    } else {
      saidasC += valorC;
      qtdSaidas += 1;
      if (l.comprovante) qtdSaidasComComprovante += 1;
    }

    const forma = formas.get(l.forma);
    if (forma) somarGrupo(forma, l);

    if (!categorias.has(l.categoria_id)) categorias.set(l.categoria_id, grupoVazio(l.categoria_id, nomeCategoria(l.categoria_id)));
    somarGrupo(categorias.get(l.categoria_id)!, l);

    const autorId = l.criado_por || 'sem-autor';
    if (!autores.has(autorId)) autores.set(autorId, grupoVazio(autorId, nomeAutor(l.criado_por)));
    somarGrupo(autores.get(autorId)!, l);

    const indiceSemana = indiceDiaSemanaLoja(l.data);
    somarGrupo(semana[indiceSemana], l);

    const diaAtual = porDia.get(l.data) ?? { entradasC: 0, saidasC: 0, qtd: 0 };
    if (l.tipo === 'entrada') diaAtual.entradasC += valorC;
    else diaAtual.saidasC += valorC;
    diaAtual.qtd += 1;
    porDia.set(l.data, diaAtual);
  }

  const totalDias = diasEntre(periodo.inicio, periodo.fim) + 1;
  const granularidade: ResumoBI['granularidade'] = totalDias <= 62 ? 'dia' : totalDias <= 180 ? 'semana' : 'mes';
  const pontos = new Map<string, { rotulo: string; entradasC: number; anterioresC: number; saidasC: number; qtd: number }>();

  if (granularidade === 'dia') {
    for (const data of listaDatas(periodo.inicio, periodo.fim)) {
      const p = partesData(data);
      pontos.set(data, {
        rotulo: `${String(p.dia).padStart(2, '0')}/${String(p.mes).padStart(2, '0')}`,
        entradasC: 0,
        anterioresC: 0,
        saidasC: 0,
        qtd: 0,
      });
    }
  } else if (granularidade === 'semana') {
    let cursor = inicioSemana(periodo.inicio);
    while (cursor <= periodo.fim) {
      const p = partesData(cursor);
      pontos.set(cursor, {
        rotulo: `${String(p.dia).padStart(2, '0')}/${String(p.mes).padStart(2, '0')}`,
        entradasC: 0,
        anterioresC: 0,
        saidasC: 0,
        qtd: 0,
      });
      cursor = somarDias(cursor, 7);
    }
  } else {
    let cursor = inicioMes(periodo.inicio);
    while (cursor <= periodo.fim) {
      const p = partesData(cursor);
      pontos.set(cursor, { rotulo: nomeMes(p.mes, true), entradasC: 0, anterioresC: 0, saidasC: 0, qtd: 0 });
      cursor = somarDias(fimMes(cursor), 1);
    }
  }

  for (const l of validos) {
    const chave = granularidade === 'dia' ? l.data : granularidade === 'semana' ? inicioSemana(l.data) : inicioMes(l.data);
    const ponto = pontos.get(chave);
    if (!ponto) continue;
    if (l.tipo === 'entrada') ponto.entradasC += centavos(l.valor);
    else ponto.saidasC += centavos(l.valor);
    ponto.qtd += 1;
  }

  // Valores anteriores: segmento próprio, alocado no início do trecho do mês
  // dentro do período (mês exato = dia 1; recorte parcial = primeiro dia do
  // recorte naquele mês). O tooltip/legenda deixam claro que não é venda
  // daquele dia. Saldo e ticket continuam só dos lançamentos do site.
  const detalheAnteriores = detalheAnterioresPeriodo(vendasAnteriores, periodo.inicio, periodo.fim);
  let anterioresC = 0;
  for (const detalhe of detalheAnteriores) {
    const valorC = centavos(detalhe.valorConsiderado);
    anterioresC += valorC;
    const inicioMesDetalhe = `${detalhe.ano}-${String(detalhe.mes).padStart(2, '0')}-01`;
    const referencia = periodo.inicio > inicioMesDetalhe ? periodo.inicio : inicioMesDetalhe;
    const chave = granularidade === 'dia' ? referencia : granularidade === 'semana' ? inicioSemana(referencia) : inicioMes(referencia);
    const ponto = pontos.get(chave) ?? pontos.values().next().value;
    if (ponto) ponto.anterioresC += valorC;
  }
  const entradasConsideradasC = entradasC + anterioresC;

  const evolucao = Array.from(pontos.entries()).map(([chave, p]) => ({
    chave,
    rotulo: p.rotulo,
    entradas: reais(p.entradasC),
    anteriores: reais(p.anterioresC),
    saidas: reais(p.saidasC),
    saldo: reais(p.entradasC - p.saidasC),
    qtd: p.qtd,
  }));

  const melhor = Array.from(porDia.entries())
    .map(([data, d]) => ({ data, entradas: reais(d.entradasC), saldo: reais(d.entradasC - d.saidasC), qtd: d.qtd }))
    .filter((d) => d.entradas > 0)
    .sort((a, b) => b.entradas - a.entradas || b.saldo - a.saldo)[0] ?? null;

  const meta = metaDoPeriodo(periodo.inicio, periodo.fim, metas);
  const progresso = meta ? progressoMetaComAnteriores(reais(entradasC), reais(anterioresC), meta) : { percentual: 0, restante: 0, atingida: false };

  const ordenar = (grupos: GrupoBI[]) =>
    grupos.sort((a, b) => b.entradas - a.entradas || b.saidas - a.saidas || a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
  const ordenarCategorias = (grupos: GrupoBI[]) =>
    grupos.sort((a, b) => (b.entradas + b.saidas) - (a.entradas + a.saidas) || b.entradas - a.entradas || a.rotulo.localeCompare(b.rotulo, 'pt-BR'));

  // Grupo separado nas leituras de participação. Não entra em dia da semana
  // nem em melhor dia/ticket, porque não tem dia nem lançamento individual.
  const grupoAnteriores = (): GrupoBI[] => anterioresC > 0 ? [{
    chave: 'valores-anteriores',
    rotulo: 'Valores anteriores',
    entradas: reais(anterioresC),
    saidas: 0,
    saldo: reais(anterioresC),
    qtd: 0,
    participacaoEntradas: entradasConsideradasC > 0 ? (anterioresC / entradasConsideradasC) * 100 : 0,
    participacaoSaidas: 0,
  }] : [];

  return {
    entradas: reais(entradasC),
    entradasSite: reais(entradasC),
    valoresAnteriores: reais(anterioresC),
    entradasConsideradas: reais(entradasConsideradasC),
    detalheAnteriores,
    saidas: reais(saidasC),
    saldo: reais(entradasC - saidasC),
    qtd: validos.length,
    qtdEntradas,
    qtdSaidas,
    qtdSaidasComComprovante,
    qtdSaidasSemComprovante: qtdSaidas - qtdSaidasComComprovante,
    ticketMedioEntrada: qtdEntradas ? reais(Math.round(entradasC / qtdEntradas)) : 0,
    melhorDia: melhor,
    meta,
    metaPercentual: progresso.percentual,
    metaRestante: progresso.restante,
    metaAtingida: progresso.atingida,
    evolucao,
    granularidade,
    porForma: ordenar([...finalizarGrupos(Array.from(formas.values()), entradasConsideradasC, saidasC), ...grupoAnteriores()]),
    porCategoria: ordenarCategorias([...finalizarGrupos(Array.from(categorias.values()), entradasConsideradasC, saidasC), ...grupoAnteriores()]),
    porDiaSemana: finalizarGrupos(semana, entradasC, saidasC),
    porAutor: ordenar([...finalizarGrupos(Array.from(autores.values()), entradasConsideradasC, saidasC), ...grupoAnteriores()]),
  };
}

export interface LinhaPowerBI {
  id: string;
  data: string;
  ano: number;
  mes: number;
  mes_nome: string;
  dia: number;
  dia_semana: string;
  tipo: string;
  valor: number;
  valor_assinado: number;
  entradas: number;
  saidas: number;
  forma_pagamento: string;
  parcelas: number | '';
  descricao: string;
  categoria: string;
  autor: string;
  retroativo: string;
  criado_em: string;
  alterado_em: string;
  comprovante: string;
  comprovante_nome: string;
}

export function linhasPowerBI(
  lancamentos: Lancamento[],
  nomeCategoria: (id: string) => string,
  nomeAutor: (id: string | null) => string,
  detalheAnteriores: DetalheAnteriorPeriodo[] = [],
): LinhaPowerBI[] {
  const nomes = ['sábado', 'domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira'];
  const linhasLancamentos: LinhaPowerBI[] = [...lancamentos]
    .sort((a, b) => a.data.localeCompare(b.data) || a.criado_em.localeCompare(b.criado_em))
    .map((l) => {
      const p = partesData(l.data);
      const indice = indiceDiaSemanaLoja(l.data);
      const valor = reais(centavos(l.valor));
      return {
        id: l.id,
        data: l.data,
        ano: p.ano,
        mes: p.mes,
        mes_nome: nomeMes(p.mes),
        dia: p.dia,
        dia_semana: nomes[indice],
        tipo: l.tipo === 'entrada' ? 'Entrada' : 'Saída',
        valor,
        valor_assinado: l.tipo === 'entrada' ? valor : -valor,
        entradas: l.tipo === 'entrada' ? valor : 0,
        saidas: l.tipo === 'saida' ? valor : 0,
        forma_pagamento: rotuloForma(l.forma),
        parcelas: l.parcelas ?? '',
        descricao: l.descricao,
        categoria: nomeCategoria(l.categoria_id),
        autor: nomeAutor(l.criado_por),
        retroativo: l.retroativo ? 'Sim' : 'Não',
        criado_em: l.criado_em,
        alterado_em: l.alterado_em ?? '',
        comprovante: l.tipo === 'saida' && l.comprovante ? 'Sim' : 'Não',
        comprovante_nome: l.tipo === 'saida' ? (l.comprovante?.nome_original ?? '') : '',
      };
    });
  // Linha agregada e identificada, separada dos lançamentos: permite somar a
  // meta no Power BI sem fingir que houve uma venda individual naquele dia.
  const linhasAnteriores: LinhaPowerBI[] = detalheAnteriores
    .filter((d) => d.valorConsiderado > 0)
    .map((d) => ({
      id: `valores-anteriores-${d.ano}-${String(d.mes).padStart(2, '0')}`,
      data: `${d.ano}-${String(d.mes).padStart(2, '0')}-01`,
      ano: d.ano,
      mes: d.mes,
      mes_nome: nomeMes(d.mes),
      dia: 1,
      dia_semana: 'sem dia (valor mensal)',
      tipo: 'Valores anteriores',
      valor: d.valorConsiderado,
      valor_assinado: d.valorConsiderado,
      entradas: d.valorConsiderado,
      saidas: 0,
      forma_pagamento: 'Fora do site',
      parcelas: '' as const,
      descricao: d.parcial
        ? `Valor manual anterior/fora do site rateado para o período (configurado no mês: ${d.valorConfigurado.toFixed(2).replace('.', ',')}). Não duplicar com lançamentos.`
        : 'Valor manual anterior/fora do site do mês. Não duplicar com lançamentos.',
      categoria: 'Valores anteriores',
      autor: 'Administrador',
      retroativo: 'Não',
      criado_em: '',
      alterado_em: '',
      comprovante: 'Não',
      comprovante_nome: '',
    }));
  return [...linhasAnteriores, ...linhasLancamentos];
}

export function gerarCsvPowerBI(linhas: LinhaPowerBI[], caixaFisico?: ResumoCaixaFisicoRelatorio | null): string {
  // Caixa físico entra identificado e com valor_assinado/entradas/saidas
  // zerados: é a gaveta atual, à parte — somar o CSV não pode inflar o saldo.
  const linhasCaixa: LinhaPowerBI[] = caixaFisico
    ? [
        ...caixaFisico.itens.filter((i) => i.quantidade > 0).map((i) => ({
          id: `caixa-fisico-${i.tipo}-${i.rotulo}`,
          data: '', ano: 0, mes: 0, mes_nome: '', dia: 0, dia_semana: 'sem dia (gaveta atual)',
          tipo: 'Caixa físico (gaveta atual)',
          valor: i.subtotal, valor_assinado: 0, entradas: 0, saidas: 0,
          forma_pagamento: 'Dinheiro físico na gaveta', parcelas: '' as const,
          descricao: `${i.quantidade}× ${i.tipo} de ${i.rotulo} na gaveta agora. Valor à parte: não é lançamento do período.`,
          categoria: 'Caixa físico', autor: 'Sistema', retroativo: 'Não',
          criado_em: '', alterado_em: '', comprovante: 'Não', comprovante_nome: '',
        })),
        {
          id: 'caixa-fisico-total',
          data: '', ano: 0, mes: 0, mes_nome: '', dia: 0, dia_semana: 'sem dia (gaveta atual)',
          tipo: 'Caixa físico (gaveta atual)',
          valor: caixaFisico.total, valor_assinado: 0, entradas: 0, saidas: 0,
          forma_pagamento: 'Dinheiro físico na gaveta', parcelas: '' as const,
          descricao: `Total na gaveta agora (notas ${caixaFisico.totalNotas.toFixed(2).replace('.', ',')} + moedas ${caixaFisico.totalMoedas.toFixed(2).replace('.', ',')}). Não somar com os lançamentos do período.`,
          categoria: 'Caixa físico', autor: 'Sistema', retroativo: 'Não',
          criado_em: '', alterado_em: '', comprovante: 'Não', comprovante_nome: '',
        },
      ]
    : [];
  linhas = [...linhas, ...linhasCaixa];
  const cabecalhos = Object.keys(linhas[0] ?? {
    id: '', data: '', ano: '', mes: '', mes_nome: '', dia: '', dia_semana: '', tipo: '', valor: '',
    valor_assinado: '', entradas: '', saidas: '', forma_pagamento: '', parcelas: '', descricao: '',
    categoria: '', autor: '', retroativo: '', criado_em: '', alterado_em: '',
    comprovante: '', comprovante_nome: '',
  });
  const celula = (v: unknown, coluna = '') => {
    let texto = typeof v === 'number' ? (['ano', 'mes', 'dia', 'parcelas'].includes(coluna) ? String(Math.trunc(v)) : v.toFixed(2).replace('.', ',')) : String(v ?? '');
    if (/^[\s\u0000-\u001F]*[=+\-@|%]/.test(texto) && typeof v !== 'number') texto = `'${texto}`;
    return `"${texto.replace(/"/g, '""')}"`;
  };
  const corpo = linhas.map((l) => cabecalhos.map((c) => celula(l[c as keyof LinhaPowerBI], c)).join(';'));
  return '\uFEFF' + [cabecalhos.join(';'), ...corpo].join('\r\n');
}
