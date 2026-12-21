import { dataValida, fimMes, formatarData, inicioMes, nomeMes, partesData } from './caixa';
import { periodoPreset, type PeriodoBI } from './bi';

export type FormatoExportacao = 'pdf' | 'word' | 'powerbi' | 'csv-powerbi' | 'csv-detalhado';
export type OpcaoPeriodoExportacao = 'dia' | 'semana' | 'mes' | 'ano' | 'ultimos-meses' | 'personalizado';

export interface EscolhaPeriodoExportacao {
  opcao: OpcaoPeriodoExportacao;
  /** Data de referência para dia/semana; mês final (AAAA-MM-01) p/ últimos meses. */
  referencia: string;
  /** Quantidade de meses quando opcao = 'ultimos-meses'. */
  meses: number;
  inicioCustom: string;
  fimCustom: string;
}

export const ROTULOS_FORMATO: Record<FormatoExportacao, string> = {
  pdf: 'PDF',
  word: 'Word (.docx)',
  powerbi: 'Power BI (.xlsx)',
  'csv-powerbi': 'CSV Power BI',
  'csv-detalhado': 'CSV detalhado',
};

export const MAX_MESES_EXPORTACAO = 60;

function somarMesesData(data: string, n: number): string {
  const { ano, mes, dia } = partesData(data);
  const total = ano * 12 + (mes - 1) + n;
  const novoAno = Math.floor(total / 12);
  const novoMes = (total % 12) + 1;
  const ultimoDia = partesData(fimMes(`${novoAno}-${String(novoMes).padStart(2, '0')}-01`)).dia;
  return `${novoAno}-${String(novoMes).padStart(2, '0')}-${String(Math.min(dia, ultimoDia)).padStart(2, '0')}`;
}

/**
 * Resolve a escolha da folha de exportação para um período concreto.
 * Retorna { periodo } ou { erro } com mensagem pronta para a tela.
 * `hoje` é a data atual em America/Bahia (AAAA-MM-DD).
 */
export function resolverPeriodoExportacao(
  escolha: EscolhaPeriodoExportacao,
  hoje: string,
): { periodo: PeriodoBI; erro?: undefined } | { periodo?: undefined; erro: string } {
  const { opcao, referencia, meses, inicioCustom, fimCustom } = escolha;

  if (opcao === 'personalizado') {
    if (!dataValida(inicioCustom) || !dataValida(fimCustom)) {
      return { erro: 'Escolha as datas inicial e final do período personalizado.' };
    }
    if (inicioCustom > fimCustom) {
      return { erro: 'A data inicial precisa ser anterior ou igual à data final.' };
    }
    if (fimCustom > hoje) {
      return { erro: 'O período não pode terminar no futuro. Escolha uma data final até hoje.' };
    }
    return {
      periodo: {
        inicio: inicioCustom,
        fim: fimCustom,
        titulo: `${formatarData(inicioCustom)} a ${formatarData(fimCustom)}`,
      },
    };
  }

  if (opcao === 'ultimos-meses') {
    if (!Number.isInteger(meses) || meses < 1 || meses > MAX_MESES_EXPORTACAO) {
      return { erro: `Escolha uma quantidade de meses entre 1 e ${MAX_MESES_EXPORTACAO}.` };
    }
    if (!dataValida(referencia)) return { erro: 'Escolha o mês final dos últimos meses.' };
    const mesFinal = inicioMes(referencia);
    if (mesFinal > inicioMes(hoje)) {
      return { erro: 'O mês final não pode estar no futuro.' };
    }
    const inicio = somarMesesData(mesFinal, -(meses - 1));
    // Se o mês final é o atual, vai até hoje; meses fechados vão até o fim do mês.
    const fim = mesFinal === inicioMes(hoje) ? hoje : fimMes(mesFinal);
    const pIni = partesData(inicio);
    const pFim = partesData(fim);
    const titulo = meses === 1
      ? `${nomeMes(pFim.mes)} de ${pFim.ano}`
      : `Últimos ${meses} meses (${nomeMes(pIni.mes, true)}/${pIni.ano} a ${nomeMes(pFim.mes, true)}/${pFim.ano})`;
    return { periodo: { inicio, fim, titulo } };
  }

  if (!dataValida(referencia)) return { erro: 'Escolha uma data de referência válida.' };
  if (referencia > hoje && opcao !== 'mes' && opcao !== 'ano') {
    return { erro: 'A data de referência não pode estar no futuro.' };
  }
  const periodo = periodoPreset(opcao, referencia);
  if (periodo.inicio > hoje) {
    return { erro: 'Esse período ainda não começou. Escolha um período até hoje.' };
  }
  // Semana/mês/ano corrente mantêm a definição do período (igual à tela de
  // Relatórios, inclusive meta do mês/ano); só há lançamentos até hoje.
  return { periodo };
}

/** Trecho do nome do arquivo que identifica o período salvo. */
export function sufixoArquivoPeriodo(periodo: PeriodoBI): string {
  return periodo.inicio === periodo.fim
    ? periodo.inicio
    : `${periodo.inicio}-a-${periodo.fim}`;
}

export function diasDoPeriodo(periodo: PeriodoBI): number {
  const ms = Date.parse(`${periodo.fim}T00:00:00Z`) - Date.parse(`${periodo.inicio}T00:00:00Z`);
  return Math.round(ms / 86_400_000) + 1;
}

