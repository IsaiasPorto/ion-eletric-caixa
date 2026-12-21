import { describe, expect, it } from 'vitest';
import { agruparAuditoriaPorDia, diaAuditoria, type RegistroAuditoria } from './auditoria';

const registro = (id: number, ocorridoEm: string): RegistroAuditoria => ({
  id,
  ocorridoEm,
  atorId: null,
  atorNome: 'Isaias',
  atorTipo: 'email',
  acao: 'login',
  entidade: 'sessao',
  resumo: 'Entrou.',
});

describe('auditoria agrupada por dia', () => {
  it('usa o dia da Bahia, hoje aberto e dias passados recolhidos', () => {
    // 02:30 UTC = 23:30 do dia anterior na Bahia.
    expect(diaAuditoria('2026-12-16T02:30:00Z')).toBe('2026-12-15');
    const grupos = agruparAuditoriaPorDia([
      registro(3, '2026-12-16T15:00:00Z'),
      registro(2, '2026-12-16T02:30:00Z'),
      registro(1, '2026-12-15T14:00:00Z'),
    ], '2026-12-16');
    expect(grupos.map((g) => [g.data, g.registros.length, g.abertoInicial])).toEqual([
      ['2026-12-16', 1, true],
      ['2026-12-15', 2, false],
    ]);
    expect(grupos[1].titulo).toBe('Terça-feira, 15 de dezembro de 2026');
  });

  it('não descarta registros ao agrupar', () => {
    const registros = Array.from({ length: 25 }, (_, i) =>
      registro(i + 1, `2026-12-${String(10 + (i % 5)).padStart(2, '0')}T12:00:00Z`));
    const grupos = agruparAuditoriaPorDia(registros, '2026-12-16');
    expect(grupos.reduce((a, g) => a + g.registros.length, 0)).toBe(25);
  });
});
