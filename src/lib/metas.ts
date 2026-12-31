import { fimMes, inicioMes, nomeMes, partesData, somarDias } from './caixa';
import type { Meta } from './dados';

/**
 * Projeção de metas a partir da meta mensal.
 *
 * A loja funciona de segunda a sábado. Por isso a meta diária é a meta do
 * mês dividida pelos dias de funcionamento daquele mês, e a meta de uma
 * semana é a soma das metas diárias dos dias de funcionamento dentro dela.
 * Assim diária, semanal e mensal fecham entre si, e a anual é a soma das
 * 12 metas mensais.
 */

const arredondarCentavos = (valor: number) => Math.round(valor * 100) / 100;

function diaFuncionamento(data: string): boolean {
  const { ano, mes, dia } = partesData(data);
  // Domingo é o único dia sem funcionamento.
  return new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() !== 0;
}

export function diasFuncionamentoMes(ano: number, mes: number): number {
  const inicio = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const fim = fimMes(inicio);
  let total = 0;
  for (let data = inicio; data <= fim; data = somarDias(data, 1)) {
    if (diaFuncionamento(data)) total += 1;
  }
  return total;
}

function diasFuncionamentoEntre(inicio: string, fim: string): number {
  let total = 0;
  for (let data = inicio; data <= fim; data = somarDias(data, 1)) {
    if (diaFuncionamento(data)) total += 1;
  }
  return total;
}

export interface ProjecaoMetaMes {
  mensal: number;
  diaria: number;
  /** Semana cheia da loja: 6 dias de funcionamento (segunda a sábado). */
  semanal: number;
  diasFuncionamento: number;
}

export function projecaoMetaMes(valorMensal: number, ano: number, mes: number): ProjecaoMetaMes {
  const dias = diasFuncionamentoMes(ano, mes);
  const diaria = dias > 0 ? valorMensal / dias : 0;
  return {
    mensal: arredondarCentavos(valorMensal),
    diaria: arredondarCentavos(diaria),
    semanal: arredondarCentavos(diaria * 6),
    diasFuncionamento: dias,
  };
}

function metaMensalBase(metas: Meta[], ano: number, mes: number): number | undefined {
  const mensal = metas.find((m) => m.ano === ano && m.mes === mes)?.valor;
  if (mensal !== undefined) return mensal;
  // Compatibilidade: meta anual antiga (mes = 0) vale como 1/12 por mês
  // enquanto as metas mensais não forem configuradas.
  const anual = metas.find((m) => m.ano === ano && m.mes === 0)?.valor;
  return anual !== undefined ? anual / 12 : undefined;
}

export function mesesMetaConfigurados(metas: Meta[], ano: number): number {
  return metas.filter((m) => m.ano === ano && m.mes >= 1 && m.mes <= 12).length;
}

export function somaMetasMensais(metas: Meta[], ano: number): number {
  return arredondarCentavos(
    metas.filter((m) => m.ano === ano && m.mes >= 1 && m.mes <= 12)
      .reduce((total, m) => total + m.valor, 0),
  );
}

/**
 * Meta correspondente ao período:
 * - mês exato: meta mensal daquele mês;
 * - ano exato: soma das 12 metas mensais (ou meta anual antiga);
 * - dia, semana ou período personalizado: soma das metas diárias dos dias
 *   de funcionamento dentro do período, rateando cada mês pela sua meta.
 * Retorna null quando algum mês do período não tem meta configurada.
 */
export function metaDoPeriodo(inicio: string, fim: string, metas: Meta[]): number | null {
  const pi = partesData(inicio);
  const pf = partesData(fim);

  const mensalExata = inicio === inicioMes(inicio) && fim === fimMes(inicio) && pi.ano === pf.ano && pi.mes === pf.mes;
  if (mensalExata) {
    const base = metaMensalBase(metas, pi.ano, pi.mes);
    return base === undefined ? null : arredondarCentavos(base);
  }

  const anualExata = inicio === `${pi.ano}-01-01` && fim === `${pi.ano}-12-31`;
  if (anualExata) {
    if (mesesMetaConfigurados(metas, pi.ano) === 12) return somaMetasMensais(metas, pi.ano);
    const anualAntiga = metas.find((m) => m.ano === pi.ano && m.mes === 0)?.valor;
    return anualAntiga === undefined ? null : arredondarCentavos(anualAntiga);
  }

  let total = 0;
  let cursor = inicioMes(inicio);
  while (cursor <= fim) {
    const p = partesData(cursor);
    const base = metaMensalBase(metas, p.ano, p.mes);
    if (base === undefined) return null;
    const iniMes = inicioMes(cursor);
    const fimDoMes = fimMes(cursor);
    const ini = inicio > iniMes ? inicio : iniMes;
    const fimTrecho = fim < fimDoMes ? fim : fimDoMes;
    const diasTrecho = diasFuncionamentoEntre(ini, fimTrecho);
    const diasMes = diasFuncionamentoMes(p.ano, p.mes);
    total += diasMes > 0 ? base * (diasTrecho / diasMes) : 0;
    cursor = somarDias(fimDoMes, 1);
  }
  const resultado = arredondarCentavos(total);
  // Domingo isolado tem meta zero: sem meta para acompanhar naquele dia.
  return resultado > 0 ? resultado : null;
}

/** Explicação curta de como a meta do período foi projetada. */
export function descricaoMetaPeriodo(inicio: string, fim: string, metas: Meta[]): string {
  const pi = partesData(inicio);
  const pf = partesData(fim);
  const mensalExata = inicio === inicioMes(inicio) && fim === fimMes(inicio) && pi.ano === pf.ano && pi.mes === pf.mes;
  if (mensalExata) {
    return metas.some((m) => m.ano === pi.ano && m.mes === pi.mes)
      ? `Meta mensal de ${nomeMes(pi.mes).toLowerCase()} de ${pi.ano}.`
      : `Meta mensal projetada da meta anual antiga de ${pi.ano} (1/12).`;
  }
  const anualExata = inicio === `${pi.ano}-01-01` && fim === `${pi.ano}-12-31`;
  if (anualExata) {
    const configurados = mesesMetaConfigurados(metas, pi.ano);
    if (configurados === 12) return `Meta anual: soma das 12 metas mensais de ${pi.ano}.`;
    if (metas.some((m) => m.ano === pi.ano && m.mes === 0)) return `Meta anual antiga de ${pi.ano}; configure os 12 meses para a anual virar a soma das mensais.`;
    return `Meta anual incompleta: ${configurados} de 12 meses configurados em ${pi.ano}.`;
  }
  if (inicio === fim) {
    const dias = diasFuncionamentoMes(pi.ano, pi.mes);
    return `Meta diária projetada: meta de ${nomeMes(pi.mes).toLowerCase()} dividida por ${dias} dias de funcionamento (segunda a sábado).`;
  }
  return 'Meta do período projetada pelas metas diárias dos dias de funcionamento (segunda a sábado).';
}
