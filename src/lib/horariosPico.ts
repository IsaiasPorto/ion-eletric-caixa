import {
  FUSO,
  fimMes,
  formatarData,
  hojeBahia,
  inicioMes,
  inicioSemana,
  nomeMes,
  partesData,
  somarDias,
} from './caixa';
import type { Lancamento } from './dados';

export type EscopoHorariosPico = 'semana' | 'mes';

export interface PeriodoHorariosPico {
  escopo: EscopoHorariosPico;
  inicio: string;
  fim: string;
  titulo: string;
}

export interface FaixaHorarioPico {
  hora: number;
  rotulo: string;
  qtd: number;
  valor: number;
  participacao: number;
}

export interface ResumoHorariosPico {
  faixas: FaixaHorarioPico[];
  totalVendas: number;
  totalValor: number;
  pico: FaixaHorarioPico | null;
  retroativosFora: number;
  /** Todas as entradas do período, tenham horário confiável ou não. */
  totalEntradasPeriodo: number;
  /** Entradas efetivamente usadas no gráfico. */
  comHorario: number;
  semHorarioConfiavel: number;
  coberturaPercentual: number;
  fontes: { dav: number; registro: number };
}

const centavos = (n: number) => Math.round(Number(n) * 100);
const reais = (n: number) => n / 100;

export function periodoHorariosPico(
  escopo: EscopoHorariosPico,
  hoje: string = hojeBahia(),
): PeriodoHorariosPico {
  if (escopo === 'semana') {
    const inicio = inicioSemana(hoje);
    const sexta = somarDias(inicio, 6);
    const fim = hoje < sexta ? hoje : sexta;
    return {
      escopo,
      inicio,
      fim,
      titulo: `Semana atual da loja · ${formatarData(inicio)} a ${formatarData(fim)}`,
    };
  }
  const { ano, mes } = partesData(hoje);
  const fimMesAtual = fimMes(hoje);
  return {
    escopo,
    inicio: inicioMes(hoje),
    fim: hoje < fimMesAtual ? hoje : fimMesAtual,
    titulo: `${nomeMes(mes)} de ${ano} · até ${formatarData(hoje)}`,
  };
}

function partesHorarioBahia(iso: string): { data: string; hora: number; minuto: number } | null {
  const instante = new Date(iso);
  if (Number.isNaN(instante.getTime())) return null;
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instante);
  const hora = Number(partes.find((p) => p.type === 'hour')?.value);
  const minuto = Number(partes.find((p) => p.type === 'minute')?.value);
  if (!Number.isInteger(hora) || !Number.isInteger(minuto)) return null;
  return { data: hojeBahia(instante), hora: hora % 24, minuto };
}

export function rotuloFaixaHora(hora: number): string {
  const fim = (hora + 1) % 24;
  return `${String(hora).padStart(2, '0')}h–${String(fim).padStart(2, '0')}h`;
}

/**
 * Agrupa somente entradas pelo horário real da venda quando ele existe com
 * confiança alta (`horario_venda`, ex.: pareamento DAV). Sem esse campo,
 * mantém a regra antiga: usa `criado_em` somente quando o lançamento foi
 * feito no mesmo dia da venda. Retroativo sem horário confiável fica fora,
 * porque o horário dele é o do registro tardio, não o da compra.
 */
export function calcularHorariosPico(
  lancamentos: Lancamento[],
  periodo: Pick<PeriodoHorariosPico, 'inicio' | 'fim'>,
): ResumoHorariosPico {
  const porHora = new Map<number, { qtd: number; valorC: number }>();
  let totalVendas = 0;
  let totalValorC = 0;
  let retroativosFora = 0;
  let totalEntradasPeriodo = 0;
  const fontes = { dav: 0, registro: 0 };

  for (const l of lancamentos) {
    if (l.tipo !== 'entrada' || l.data < periodo.inicio || l.data > periodo.fim) continue;
    if (!Number.isFinite(l.valor) || l.valor <= 0) continue;
    totalEntradasPeriodo += 1;

    const horarioVenda = l.horario_venda && l.horario_venda_confianca === 'alta'
      ? partesHorarioBahia(l.horario_venda)
      : null;
    let horario = horarioVenda && horarioVenda.data === l.data ? horarioVenda : null;
    let fonte: 'dav' | 'registro' | null = horario
      ? (l.horario_venda_origem === 'dav' ? 'dav' : 'registro')
      : null;

    if (!horario) {
      const horarioRegistro = partesHorarioBahia(l.criado_em);
      if (horarioRegistro && horarioRegistro.data === l.data) {
        horario = horarioRegistro;
        fonte = 'registro';
      }
    }

    if (!horario || !fonte) {
      retroativosFora += 1;
      continue;
    }
    fontes[fonte] += 1;
    const valorC = centavos(l.valor);
    const faixa = porHora.get(horario.hora) ?? { qtd: 0, valorC: 0 };
    faixa.qtd += 1;
    faixa.valorC += valorC;
    porHora.set(horario.hora, faixa);
    totalVendas += 1;
    totalValorC += valorC;
  }

  const horasObservadas = [...porHora.keys()];
  const horaMin = Math.min(7, ...horasObservadas);
  const horaMax = Math.max(17, ...horasObservadas);
  const faixas: FaixaHorarioPico[] = [];
  for (let hora = horaMin; hora <= horaMax; hora += 1) {
    const faixa = porHora.get(hora) ?? { qtd: 0, valorC: 0 };
    faixas.push({
      hora,
      rotulo: rotuloFaixaHora(hora),
      qtd: faixa.qtd,
      valor: reais(faixa.valorC),
      participacao: totalVendas > 0 ? (faixa.qtd / totalVendas) * 100 : 0,
    });
  }

  const pico = totalVendas > 0
    ? faixas.reduce((maior, faixa) => (faixa.qtd > maior.qtd ? faixa : maior), faixas[0])
    : null;
  return {
    faixas,
    totalVendas,
    totalValor: reais(totalValorC),
    pico,
    retroativosFora,
    totalEntradasPeriodo,
    comHorario: totalVendas,
    semHorarioConfiavel: retroativosFora,
    coberturaPercentual: totalEntradasPeriodo > 0
      ? (totalVendas / totalEntradasPeriodo) * 100
      : 0,
    fontes,
  };
}
