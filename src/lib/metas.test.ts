import { describe, expect, it } from 'vitest';
import type { Meta } from './dados';
import { descricaoMetaPeriodo, diasFuncionamentoMes, metaDoPeriodo, projecaoMetaMes } from './metas';

const meta = (ano: number, mes: number, valor: number): Meta => ({
  ano, mes, valor, atualizado_por: null, atualizado_em: '',
});

describe('projeção de metas mensais', () => {
  it('janeiro de 2027 tem 26 dias de funcionamento (segunda a sábado)', () => {
    expect(diasFuncionamentoMes(2027, 1)).toBe(26);
  });

  it('divide a meta mensal em diária e semana cheia', () => {
    const p = projecaoMetaMes(26000, 2027, 1);
    expect(p.diaria).toBe(1000);
    expect(p.semanal).toBe(6000);
    expect(p.mensal).toBe(26000);
  });

  it('relatório diário usa a meta diária projetada', () => {
    const metas = [meta(2027, 1, 26000)];
    // 2027-01-04 é segunda-feira.
    expect(metaDoPeriodo('2027-01-04', '2027-01-04', metas)).toBe(1000);
    // Domingo não tem meta diária.
    expect(metaDoPeriodo('2027-01-03', '2027-01-03', metas)).toBeNull();
  });

  it('relatório semanal soma os dias de funcionamento da semana da loja', () => {
    const metas = [meta(2027, 1, 26000)];
    // Semana da loja de sábado 02/01 a sexta 08/01: 6 dias de funcionamento.
    expect(metaDoPeriodo('2027-01-02', '2027-01-08', metas)).toBe(6000);
  });

  it('semana que cruza o mês rateia cada mês pela sua meta', () => {
    const metas = [meta(2026, 12, 27000), meta(2027, 1, 26000)];
    // Dez/2026: 27 dias de funcionamento -> diária 1000.
    // Semana sábado 26/12/2026 a sexta 01/01/2027: 5 dias em dezembro
    // (26, 28, 29, 30, 31) + 1 dia em janeiro (01/01, diária 1000).
    expect(metaDoPeriodo('2026-12-26', '2027-01-01', metas)).toBe(6000);
  });

  it('relatório mensal usa a meta exata do mês, inclusive futuro', () => {
    const metas = [meta(2027, 1, 26000)];
    expect(metaDoPeriodo('2027-01-01', '2027-01-31', metas)).toBe(26000);
  });

  it('relatório anual soma as 12 metas mensais', () => {
    const metas = Array.from({ length: 12 }, (_, i) => meta(2027, i + 1, 1000 * (i + 1)));
    expect(metaDoPeriodo('2027-01-01', '2027-12-31', metas)).toBe(78000);
    expect(descricaoMetaPeriodo('2027-01-01', '2027-12-31', metas)).toContain('soma das 12 metas mensais');
  });

  it('anual incompleta não inventa total e explica quantos meses faltam', () => {
    const metas = [meta(2027, 1, 26000)];
    expect(metaDoPeriodo('2027-01-01', '2027-12-31', metas)).toBeNull();
    expect(descricaoMetaPeriodo('2027-01-01', '2027-12-31', metas)).toContain('1 de 12 meses');
  });

  it('meta anual antiga continua valendo enquanto não há os 12 meses', () => {
    const metas = [meta(2027, 0, 24000)];
    expect(metaDoPeriodo('2027-01-01', '2027-12-31', metas)).toBe(24000);
    expect(metaDoPeriodo('2027-01-01', '2027-01-31', metas)).toBe(2000);
  });

  it('período sem meta de algum mês retorna null', () => {
    const metas = [meta(2027, 1, 26000)];
    expect(metaDoPeriodo('2027-02-01', '2027-02-28', metas)).toBeNull();
    expect(metaDoPeriodo('2027-01-30', '2027-02-05', metas)).toBeNull();
  });
});
