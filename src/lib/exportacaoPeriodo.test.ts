import { describe, expect, it } from 'vitest';
import { resolverPeriodoExportacao, sufixoArquivoPeriodo, type EscolhaPeriodoExportacao } from './exportacaoPeriodo';

const hoje = '2026-12-16';
const base: EscolhaPeriodoExportacao = {
  opcao: 'mes', referencia: hoje, meses: 3, inicioCustom: '2026-12-01', fimCustom: hoje,
};

describe('período de exportação', () => {
  it('dia, semana, mês e ano resolvem como os presets da tela', () => {
    expect(resolverPeriodoExportacao({ ...base, opcao: 'dia' }, hoje).periodo)
      .toMatchObject({ inicio: '2026-12-16', fim: '2026-12-16' });
    // Semana da loja começa no sábado: 12/12/2026 (sáb) a 18/12 (sex).
    expect(resolverPeriodoExportacao({ ...base, opcao: 'semana' }, hoje).periodo)
      .toMatchObject({ inicio: '2026-12-12', fim: '2026-12-18' });
    expect(resolverPeriodoExportacao({ ...base, opcao: 'mes' }, hoje).periodo)
      .toMatchObject({ inicio: '2026-12-01', fim: '2026-12-31', titulo: 'Dezembro de 2026' });
    expect(resolverPeriodoExportacao({ ...base, opcao: 'ano' }, hoje).periodo)
      .toMatchObject({ inicio: '2026-01-01', fim: '2026-12-31' });
  });

  it('últimos meses inclui o mês atual até hoje e atravessa o ano', () => {
    expect(resolverPeriodoExportacao({ ...base, opcao: 'ultimos-meses', meses: 3 }, hoje).periodo)
      .toMatchObject({ inicio: '2026-10-01', fim: '2026-12-16' });
    expect(resolverPeriodoExportacao({ ...base, opcao: 'ultimos-meses', meses: 12 }, hoje).periodo)
      .toMatchObject({ inicio: '2026-01-01', fim: '2026-12-16' });
    // Mês final fechado vai até o fim daquele mês.
    expect(resolverPeriodoExportacao(
      { ...base, opcao: 'ultimos-meses', meses: 2, referencia: '2026-11-01' }, hoje,
    ).periodo).toMatchObject({ inicio: '2026-10-01', fim: '2026-11-30' });
  });

  it('personalizado válido e bloqueios de futuro/inversão/quantidade', () => {
    expect(resolverPeriodoExportacao({ ...base, opcao: 'personalizado' }, hoje).periodo)
      .toMatchObject({ inicio: '2026-12-01', fim: '2026-12-16' });
    expect(resolverPeriodoExportacao(
      { ...base, opcao: 'personalizado', inicioCustom: '2026-12-10', fimCustom: '2026-12-01' }, hoje,
    ).erro).toContain('anterior');
    expect(resolverPeriodoExportacao(
      { ...base, opcao: 'personalizado', fimCustom: '2026-12-31' }, hoje,
    ).erro).toContain('futuro');
    expect(resolverPeriodoExportacao({ ...base, opcao: 'dia', referencia: '2026-12-17' }, hoje).erro)
      .toContain('futuro');
    expect(resolverPeriodoExportacao({ ...base, opcao: 'ultimos-meses', meses: 0 }, hoje).erro)
      .toContain('entre 1 e 60');
    expect(resolverPeriodoExportacao({ ...base, opcao: 'ultimos-meses', meses: 61 }, hoje).erro)
      .toContain('entre 1 e 60');
    expect(resolverPeriodoExportacao(
      { ...base, opcao: 'ultimos-meses', referencia: '2027-01-01' }, hoje,
    ).erro).toContain('futuro');
  });

  it('nome do arquivo indica o período', () => {
    expect(sufixoArquivoPeriodo({ inicio: '2026-12-16', fim: '2026-12-16', titulo: '' }))
      .toBe('2026-12-16');
    expect(sufixoArquivoPeriodo({ inicio: '2026-10-01', fim: '2026-12-16', titulo: '' }))
      .toBe('2026-10-01-a-2026-12-16');
  });
});
