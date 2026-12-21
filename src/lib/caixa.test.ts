import { describe, expect, it } from 'vitest';
import {
  agruparNos,
  dinheiroValido,
  fimMes,
  diasSemanaAtual,
  hojeBahia,
  indiceDiaSemanaLoja,
  inicioSemana,
  parseValor,
  dataFutura,
  podeLancarNaData,
  gerarCsv,
  progressoMeta,
  progressoMetaComAnteriores,
  somaAnterioresAno,
  somar,
  valorAnterioresMes,
  valorAnterioresPeriodo,
  validarLancamento,
} from './caixa';

describe('regras do caixa', () => {
  it('dinheiro é exato por denominação: múltiplo de R$ 0,05, sem a regra antiga dos R$ 50', () => {
    expect(dinheiroValido(50)).toBe(true);
    expect(dinheiroValido(75)).toBe(true);
    expect(dinheiroValido(37.85)).toBe(true);
    expect(dinheiroValido(0.05)).toBe(true);
    expect(dinheiroValido(37.83)).toBe(false);
    expect(dinheiroValido(0)).toBe(false);
    expect(validarLancamento({ tipo: 'entrada', forma: 'dinheiro', valor: 37.85, parcelas: null, descricao: '' })).toBeNull();
    expect(validarLancamento({ tipo: 'saida', forma: 'dinheiro', valor: 20.03, parcelas: null, descricao: '' })).toMatch(/denominação/);
  });

  it('interpreta valores em pt-BR', () => {
    expect(parseValor('1.234,56')).toBe(1234.56);
    expect(parseValor('50')).toBe(50);
    expect(parseValor('12.50')).toBe(12.5);
    expect(parseValor('abc')).toBeNull();
  });

  it('separa débito, crédito, Pix e dinheiro nos totais', () => {
    const t = somar([
      { tipo: 'entrada', forma: 'debito', total: 100, qtd: 1 },
      { tipo: 'entrada', forma: 'credito', total: 200, qtd: 1 },
      { tipo: 'entrada', forma: 'pix', total: 50, qtd: 1 },
      { tipo: 'saida', forma: 'dinheiro', total: 30, qtd: 1 },
    ]);
    expect(t.entradas).toBe(350);
    expect(t.saidas).toBe(30);
    expect(t.saldo).toBe(320);
    expect(t.porForma.debito.entradas).toBe(100);
    expect(t.porForma.credito.entradas).toBe(200);
  });

  it('calcula meta sobre entradas brutas', () => {
    expect(progressoMeta(750, 1000)).toEqual({ percentual: 75, restante: 250, atingida: false });
    expect(progressoMeta(1200, 1000).atingida).toBe(true);
  });

  it('meta com e sem valores anteriores, separando site e fora do site', () => {
    expect(progressoMetaComAnteriores(812, 0, 22000)).toMatchObject({
      entradasSite: 812, valoresAnteriores: 0, totalConsiderado: 812, restante: 21188,
    });
    const com = progressoMetaComAnteriores(812, 4188, 22000);
    expect(com.totalConsiderado).toBe(5000);
    expect(com.percentual).toBeCloseTo(22.727, 3);
    expect(com.restante).toBe(17000);
    expect(progressoMetaComAnteriores(900, 100, 1000).atingida).toBe(true);
  });

  it('troca de mês e ano somando meses dos valores anteriores', () => {
    const vendas = [
      { ano: 2026, mes: 11, valor: 1000 },
      { ano: 2026, mes: 12, valor: 4188 },
      { ano: 2027, mes: 1, valor: 500 },
    ];
    expect(valorAnterioresMes(vendas, 2026, 12)).toBe(4188);
    expect(valorAnterioresMes(vendas, 2026, 10)).toBe(0);
    expect(somaAnterioresAno(vendas, 2026)).toBe(5188);
    expect(valorAnterioresPeriodo(vendas, '2026-12-01', '2026-12-31')).toBe(4188);
    expect(valorAnterioresPeriodo(vendas, '2026-01-01', '2026-12-31')).toBe(5188);
    // Recorte parcial rateia: 7 de 31 dias de dezembro.
    expect(valorAnterioresPeriodo(vendas, '2026-12-12', '2026-12-18')).toBe(945.68);
  });

  it('não duplica: venda que entra no site sai do valor externo', () => {
    // Antes: R$ 812 no site + R$ 4.188 fora = R$ 5.000 considerados.
    expect(progressoMetaComAnteriores(812, 4188, 22000).totalConsiderado).toBe(5000);
    // Depois lançar mais R$ 500 no site, o admin reduz o externo p/ 3.688:
    // o total continua R$ 5.000, sem contar a mesma venda duas vezes.
    expect(progressoMetaComAnteriores(1312, 3688, 22000).totalConsiderado).toBe(5000);
  });

  it('CSV detalhado registra anteriores separados, sem virar lançamento', () => {
    const csv = gerarCsv([], [{ rotulo: 'Dezembro de 2026', valor: 4188 }]);
    expect(csv).toContain('Resumo separado — não é lançamento');
    expect(csv).toContain('Valores anteriores');
    expect(csv).toContain('4.188,00');
  });

  it('usa o dia da Bahia e fecha meses corretamente', () => {
    expect(hojeBahia(new Date('2026-12-16T02:30:00Z'))).toBe('2026-12-15');
    expect(fimMes('2028-02-10')).toBe('2028-02-29');
  });

  it('semana da loja vai de sábado a sexta e funcionário lança do sábado até hoje', () => {
    // 2026-12-12 é sábado, 13 domingo, 16 quarta, 18 sexta e 19 abre outro ciclo.
    expect(inicioSemana('2026-12-12')).toBe('2026-12-12'); // sábado
    expect(inicioSemana('2026-12-13')).toBe('2026-12-12'); // domingo
    expect(inicioSemana('2026-12-16')).toBe('2026-12-12'); // quarta
    expect(inicioSemana('2026-12-18')).toBe('2026-12-12'); // sexta
    expect(inicioSemana('2026-12-19')).toBe('2026-12-19'); // virada: novo sábado
    expect(diasSemanaAtual('2026-12-16')).toEqual([
      '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15',
      '2026-12-16', '2026-12-17', '2026-12-18',
    ]);
    expect(indiceDiaSemanaLoja('2026-12-12')).toBe(0);
    expect(indiceDiaSemanaLoja('2026-12-13')).toBe(1);
    expect(indiceDiaSemanaLoja('2026-12-18')).toBe(6);
    expect(podeLancarNaData('2026-12-15', 'funcionario', '2026-12-16')).toBe(true); // ontem
    expect(podeLancarNaData('2026-12-12', 'funcionario', '2026-12-16')).toBe(true); // sábado atual
    expect(podeLancarNaData('2026-12-11', 'funcionario', '2026-12-16')).toBe(false); // sexta do ciclo anterior
    expect(podeLancarNaData('2026-12-18', 'funcionario', '2026-12-19')).toBe(false); // sexta anterior à virada
    expect(podeLancarNaData('2026-12-19', 'funcionario', '2026-12-19')).toBe(true); // novo sábado
    expect(podeLancarNaData('2026-12-17', 'funcionario', '2026-12-16')).toBe(false); // futuro
    expect(podeLancarNaData('2026-12-11', 'admin', '2026-12-16')).toBe(true);
    expect(podeLancarNaData('2026-12-16', 'admin', '2026-12-16')).toBe(true); // hoje
    expect(podeLancarNaData('2026-12-17', 'admin', '2026-12-16')).toBe(false); // amanhã, nem admin
    expect(dataFutura('2026-12-16', '2026-12-16')).toBe(false);
    expect(dataFutura('2026-12-17', '2026-12-16')).toBe(true);
    expect(podeLancarNaData('2026-12-16', null, '2026-12-16')).toBe(false);
  });

  it('agrupa meses e dias para a navegação hierárquica', () => {
    const nos = agruparNos([
      { periodo: '2026-12-01', tipo: 'entrada', forma: 'pix', total: 100, qtd: 1 },
      { periodo: '2026-12-01', tipo: 'entrada', forma: 'debito', total: 50, qtd: 1 },
      { periodo: '2026-11-01', tipo: 'saida', forma: 'dinheiro', total: 30, qtd: 1 },
    ]);
    expect(nos.map((n) => n.chave)).toEqual(['2026-11-01', '2026-12-01']);
    expect(nos[1].total.entradas).toBe(150);
    expect(nos[1].total.qtd).toBe(2);
    expect(nos[1].total.porForma.pix.entradas).toBe(100);
  });

  it('gera CSV seguro para Excel', () => {
    const csv = gerarCsv([{ data: '2026-12-16', criado_em: '2026-12-16T13:00:00Z', tipo: 'entrada', valor: 100, forma: 'pix', parcelas: null, descricao: ' \t=1+1', categoria: 'Venda', autor: 'Isaias', alterado_em: null }]);
    expect(csv).toContain('"\' \t=1+1"');
    expect(csv).toContain('16/12/2026');
  });
});

describe('virada de dia em America/Bahia', () => {
  it('antes da meia-noite da Bahia ainda é o dia anterior', () => {
    // 02:59 UTC = 23:59 do dia anterior em UTC-3.
    expect(hojeBahia(new Date('2026-12-17T02:59:00Z'))).toBe('2026-12-16');
  });
  it('à meia-noite da Bahia o dia seguinte libera', () => {
    expect(hojeBahia(new Date('2026-12-17T03:00:00Z'))).toBe('2026-12-17');
    expect(podeLancarNaData('2026-12-17', 'admin', hojeBahia(new Date('2026-12-17T02:59:00Z')))).toBe(false);
    expect(podeLancarNaData('2026-12-17', 'admin', hojeBahia(new Date('2026-12-17T03:00:00Z')))).toBe(true);
  });
});
