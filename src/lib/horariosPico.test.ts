import { describe, expect, it } from 'vitest';
import { calcularHorariosPico, periodoHorariosPico } from './horariosPico';
import type { Lancamento } from './dados';

function venda(parcial: Partial<Lancamento>): Lancamento {
  return {
    id: Math.random().toString(36),
    client_id: 'teste',
    data: '2026-12-21',
    tipo: 'entrada',
    valor: 100,
    forma: 'pix',
    parcelas: null,
    descricao: 'Venda',
    categoria_id: 'venda',
    criado_por: 'admin',
    // 15:15Z = 12:15 em America/Bahia.
    criado_em: '2026-12-21T15:15:00Z',
    alterado_por: null,
    alterado_em: null,
    ...parcial,
  };
}

describe('horários de pico', () => {
  it('define semana atual sábado–sexta e mês atual até hoje', () => {
    expect(periodoHorariosPico('semana', '2026-12-21')).toMatchObject({
      inicio: '2026-12-19',
      fim: '2026-12-21',
    });
    expect(periodoHorariosPico('mes', '2026-12-21')).toMatchObject({
      inicio: '2026-12-01',
      fim: '2026-12-21',
    });
  });

  it('agrupa entradas por hora em America/Bahia e identifica o pico por clientes', () => {
    const periodo = periodoHorariosPico('semana', '2026-12-21');
    const r = calcularHorariosPico([
      venda({ valor: 100 }),
      venda({ valor: 50, criado_em: '2026-12-21T15:45:00Z' }),
      venda({ valor: 200, criado_em: '2026-12-21T12:10:00Z' }), // 09:10 Bahia
      venda({ tipo: 'saida', valor: 999 }),
    ], periodo);

    expect(r.totalVendas).toBe(3);
    expect(r.totalValor).toBe(350);
    expect(r.pico).toMatchObject({ hora: 12, qtd: 2, valor: 150 });
    expect(r.pico?.participacao).toBeCloseTo(66.666, 2);
    expect(r.faixas[0]).toMatchObject({ hora: 7, rotulo: '07h–08h' });
    expect(r.faixas.at(-1)).toMatchObject({ hora: 17, rotulo: '17h–18h' });
  });

  it('exclui registro retroativo e preserva venda fora do horário-base', () => {
    const periodo = periodoHorariosPico('mes', '2026-12-21');
    const r = calcularHorariosPico([
      venda({ data: '2026-12-20', criado_em: '2026-12-21T15:15:00Z', retroativo: true }),
      venda({ criado_em: '2026-12-22T01:30:00Z' }), // 21/12 22:30 Bahia
      venda({ criado_em: '2026-12-21T20:30:00Z' }), // 17:30 Bahia
    ], periodo);

    expect(r.retroativosFora).toBe(1);
    expect(r.totalVendas).toBe(2);
    expect(r.faixas.at(-1)).toMatchObject({ hora: 22, qtd: 1 });
  });

  it('usa horário DAV confiável em lançamento retroativo sem usar criado_em', () => {
    const periodo = periodoHorariosPico('mes', '2026-12-21');
    const r = calcularHorariosPico([
      venda({
        data: '2026-12-03',
        criado_em: '2026-12-21T16:19:26Z',
        retroativo: true,
        horario_venda: '2026-12-03T16:36:43Z', // 13:36 Bahia
        horario_venda_origem: 'dav',
        horario_venda_confianca: 'alta',
        horario_venda_referencia: 'dav:0000006292',
      }),
      venda({
        data: '2026-12-03',
        criado_em: '2026-12-21T16:19:26Z',
        retroativo: true,
        horario_venda: '2026-12-03T11:00:00Z',
        horario_venda_origem: 'dav',
        horario_venda_confianca: 'media',
      }),
      venda({ data: '2026-12-03', criado_em: '2026-12-21T16:19:26Z', retroativo: true }),
    ], periodo);

    expect(r.totalEntradasPeriodo).toBe(3);
    expect(r.comHorario).toBe(1);
    expect(r.semHorarioConfiavel).toBe(2);
    expect(r.coberturaPercentual).toBeCloseTo(33.333, 2);
    expect(r.fontes).toEqual({ dav: 1, registro: 0 });
    expect(r.pico).toMatchObject({ hora: 13, qtd: 1 });
  });

  it('estado vazio não inventa pico', () => {
    const r = calcularHorariosPico([], periodoHorariosPico('semana', '2026-12-21'));
    expect(r.totalVendas).toBe(0);
    expect(r.pico).toBeNull();
  });
});
