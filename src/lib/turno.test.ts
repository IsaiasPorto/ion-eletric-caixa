import { describe, expect, it } from 'vitest';
import { proximaAberturaTurno, turnoFuncionarioAberto } from './turno';

// America/Bahia é UTC-3 o ano todo: hora da Bahia + 3 = UTC.
const bahia = (data: string, hora: string) => new Date(`${data}T${hora}:00-03:00`);

describe('turno do funcionário', () => {
  it('quarta-feira: 06:59 fechado, 07:00 aberto, 17:30 aberto, 17:31 fechado', () => {
    expect(turnoFuncionarioAberto(bahia('2026-12-16', '06:59'))).toBe(false);
    expect(turnoFuncionarioAberto(bahia('2026-12-16', '07:00'))).toBe(true);
    expect(turnoFuncionarioAberto(bahia('2026-12-16', '17:30'))).toBe(true);
    expect(turnoFuncionarioAberto(bahia('2026-12-16', '17:31'))).toBe(false);
    expect(turnoFuncionarioAberto(bahia('2026-12-16', '00:00'))).toBe(false);
  });

  it('sábado: 12:30 aberto, 12:31 fechado', () => {
    expect(turnoFuncionarioAberto(bahia('2026-12-19', '07:00'))).toBe(true);
    expect(turnoFuncionarioAberto(bahia('2026-12-19', '12:30'))).toBe(true);
    expect(turnoFuncionarioAberto(bahia('2026-12-19', '12:31'))).toBe(false);
  });

  it('domingo fechado o dia todo; segunda 07:00 abre', () => {
    expect(turnoFuncionarioAberto(bahia('2026-12-20', '10:00'))).toBe(false);
    expect(turnoFuncionarioAberto(bahia('2026-12-21', '07:00'))).toBe(true);
  });

  it('próxima abertura', () => {
    expect(proximaAberturaTurno(bahia('2026-12-16', '06:00'))).toBe('hoje às 07:00');
    expect(proximaAberturaTurno(bahia('2026-12-16', '18:00'))).toBe('amanhã às 07:00');
    expect(proximaAberturaTurno(bahia('2026-12-19', '13:00'))).toBe('segunda-feira às 07:00');
    expect(proximaAberturaTurno(bahia('2026-12-20', '10:00'))).toBe('amanhã às 07:00');
  });
});
