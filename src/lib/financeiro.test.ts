import { describe, expect, it } from 'vitest';
import {
  BANDEIRAS,
  CONFIG_TAXAS_PADRAO,
  bandeiraValida,
  calcularLiquido,
  configBandeiraVazia,
  dataRecebimentoCartao,
  diferencaFechamento,
  liquidoDoDesconto,
  percentualDoDesconto,
  projecao30Dias,
  resumoPorBandeira,
  rotuloBandeira,
  saldoReal,
  taxaDaForma,
  type ConfigTaxas,
} from './financeiro';

const CONFIG: ConfigTaxas = {
  taxaDebito: 1.99,
  taxaCredito: 3.49,
  diasRecebimentoDebito: 1,
  diasRecebimentoCredito: 30,
  bandeiras: BANDEIRAS.map((b) => configBandeiraVazia(b.valor)),
};

const COM_BANDEIRAS: ConfigTaxas = {
  ...CONFIG,
  bandeiras: CONFIG.bandeiras.map((b) => {
    if (b.bandeira === 'visa') {
      return { ...b, taxaDebito: 1.49, taxaCredito: 2.99, taxaCreditoParcelado: 4.49, diasRecebimentoDebito: 0, diasRecebimentoCredito: 2 };
    }
    if (b.bandeira === 'elo') return { ...b, taxaCredito: 3.19 };
    return b;
  }),
};

describe('calcularLiquido', () => {
  it('desconta a taxa e arredonda em centavos', () => {
    expect(calcularLiquido(100, 1.99)).toBe(98.01);
    expect(calcularLiquido(250, 3.49)).toBe(241.28); // 241,275 -> 241,28
    expect(calcularLiquido(33.33, 10)).toBe(30); // 29,997 -> 30,00
  });

  it('taxa zero devolve o bruto e taxa 100 devolve zero', () => {
    expect(calcularLiquido(99.9, 0)).toBe(99.9);
    expect(calcularLiquido(99.9, 100)).toBe(0);
  });

  it('sem taxa informada devolve null, não um chute', () => {
    expect(calcularLiquido(100, null)).toBeNull();
    expect(calcularLiquido(100, undefined)).toBeNull();
  });

  it('rejeita valor negativo e taxa fora de 0-100', () => {
    expect(() => calcularLiquido(-1, 2)).toThrow(RangeError);
    expect(() => calcularLiquido(100, 100.01)).toThrow(RangeError);
    expect(() => calcularLiquido(100, -0.5)).toThrow(RangeError);
    expect(() => calcularLiquido(Number.NaN, 2)).toThrow(RangeError);
  });
});

describe('taxaDaForma e padrão de configuração', () => {
  it('pega a taxa da forma e null para pix/dinheiro', () => {
    expect(taxaDaForma('debito', CONFIG)).toBe(1.99);
    expect(taxaDaForma('credito', CONFIG)).toBe(3.49);
    expect(taxaDaForma('pix', CONFIG)).toBeNull();
    expect(taxaDaForma('dinheiro', CONFIG)).toBeNull();
  });

  it('padrão: taxas não configuradas, débito 1 dia e crédito 30 dias', () => {
    expect(CONFIG_TAXAS_PADRAO.taxaDebito).toBeNull();
    expect(CONFIG_TAXAS_PADRAO.taxaCredito).toBeNull();
    expect(CONFIG_TAXAS_PADRAO.diasRecebimentoDebito).toBe(1);
    expect(CONFIG_TAXAS_PADRAO.diasRecebimentoCredito).toBe(30);
    // Bandeiras começam vazias: nada de taxa chutada.
    expect(CONFIG_TAXAS_PADRAO.bandeiras.map((b) => b.bandeira))
      .toEqual(['visa', 'mastercard', 'elo', 'amex', 'hipercard', 'outra']);
    for (const b of CONFIG_TAXAS_PADRAO.bandeiras) {
      expect(b.taxaDebito).toBeNull();
      expect(b.taxaCredito).toBeNull();
      expect(b.taxaCreditoParcelado).toBeNull();
      expect(b.diasRecebimentoDebito).toBeNull();
      expect(b.diasRecebimentoCredito).toBeNull();
    }
  });
});

describe('dataRecebimentoCartao', () => {
  it('débito cai no dia seguinte por padrão', () => {
    expect(dataRecebimentoCartao('2026-12-17', 'debito', CONFIG)).toBe('2026-12-18');
  });

  it('crédito à vista cai em 30 dias, virando o ano', () => {
    expect(dataRecebimentoCartao('2026-12-17', 'credito', CONFIG)).toBe('2027-01-16');
    expect(dataRecebimentoCartao('2026-12-17', 'credito', CONFIG, 1)).toBe('2027-01-16');
    expect(dataRecebimentoCartao('2026-12-17', 'credito', CONFIG, null)).toBe('2027-01-16');
  });

  it('crédito parcelado guarda a data da última parcela', () => {
    // 3x: 30 dias da 1ª + 2 meses de 30 = 90 dias.
    expect(dataRecebimentoCartao('2026-12-17', 'credito', CONFIG, 3)).toBe('2027-03-17');
    expect(dataRecebimentoCartao('2026-01-31', 'credito', CONFIG, 2)).toBe('2026-04-01');
  });

  it('respeita dias configurados (antecipação)', () => {
    const antecipado: ConfigTaxas = { ...CONFIG, diasRecebimentoDebito: 0, diasRecebimentoCredito: 2 };
    expect(dataRecebimentoCartao('2026-12-17', 'debito', antecipado)).toBe('2026-12-17');
    expect(dataRecebimentoCartao('2026-12-17', 'credito', antecipado, 2)).toBe('2027-01-18');
  });

  it('pix e dinheiro não têm data de recebimento', () => {
    expect(dataRecebimentoCartao('2026-12-17', 'pix', CONFIG)).toBeNull();
    expect(dataRecebimentoCartao('2026-12-17', 'dinheiro', CONFIG)).toBeNull();
  });

  it('rejeita data inexistente e parcelas inválidas', () => {
    expect(() => dataRecebimentoCartao('2026-02-30', 'debito', CONFIG)).toThrow(RangeError);
    expect(() => dataRecebimentoCartao('17/12/2026', 'debito', CONFIG)).toThrow(RangeError);
    expect(() => dataRecebimentoCartao('2026-12-17', 'credito', CONFIG, 0)).toThrow(RangeError);
  });
});

describe('projecao30Dias', () => {
  const hoje = '2026-12-17';

  it('monta a série de hoje até hoje+30 com saldo dia a dia', () => {
    const p = projecao30Dias(
      1000,
      [{ data: '2026-12-20', valor: 500 }],
      [{ data: '2026-12-18', valor: 300 }],
      hoje,
    );
    expect(p.serie).toHaveLength(31);
    expect(p.serie[0]).toEqual({ data: hoje, entradas: 0, saidas: 0, saldo: 1000 });
    expect(p.serie[1]).toEqual({ data: '2026-12-18', entradas: 0, saidas: 300, saldo: 700 });
    expect(p.serie[3]).toEqual({ data: '2026-12-20', entradas: 500, saidas: 0, saldo: 1200 });
    expect(p.serie[30].data).toBe('2027-01-16');
    expect(p.saldoFinal).toBe(1200);
    expect(p.saldoMinimo).toBe(700);
    expect(p.dataSaldoMinimo).toBe('2026-12-18');
  });

  it('vencido entra em hoje e item depois da janela fica fora', () => {
    const p = projecao30Dias(
      0,
      [
        { data: '2026-12-01', valor: 200 }, // fiado vencido: conta hoje
        { data: '2027-02-01', valor: 999 }, // fora dos 30 dias
      ],
      [{ data: '2026-12-10', valor: 50 }], // boleto vencido: conta hoje
      hoje,
    );
    expect(p.serie[0]).toEqual({ data: hoje, entradas: 200, saidas: 50, saldo: 150 });
    expect(p.saldoFinal).toBe(150);
  });

  it('soma vários itens no mesmo dia e acha o mínimo negativo', () => {
    const p = projecao30Dias(
      100,
      [
        { data: '2026-12-25', valor: 40.1 },
        { data: '2026-12-25', valor: 0.2 },
      ],
      [{ data: '2026-12-19', valor: 250 }],
      hoje,
    );
    expect(p.saldoMinimo).toBe(-150);
    expect(p.dataSaldoMinimo).toBe('2026-12-19');
    expect(p.serie[8].entradas).toBe(40.3);
    expect(p.saldoFinal).toBe(-109.7);
  });

  it('sem itens, o saldo fica parado e o mínimo é hoje', () => {
    const p = projecao30Dias(394.1, [], [], hoje);
    expect(p.saldoFinal).toBe(394.1);
    expect(p.saldoMinimo).toBe(394.1);
    expect(p.dataSaldoMinimo).toBe(hoje);
  });
});

describe('saldoReal', () => {
  it('soma gaveta + banco + a cair', () => {
    expect(saldoReal(394.1, 2500, 800.25)).toBe(3694.35);
    expect(saldoReal(0, 0, 0)).toBe(0);
  });

  it('aceita banco negativo sem quebrar os centavos', () => {
    expect(saldoReal(100.1, -50.2, 0.1)).toBe(50);
  });
});

describe('diferencaFechamento', () => {
  it('confere por forma e no total', () => {
    const d = diferencaFechamento(
      { dinheiro: 320.5, pix: 150, debito: 80, credito: 200 },
      { dinheiro: 318.5, pix: 150, debito: 80, credito: 200 },
    );
    expect(d.porForma).toEqual({ credito: 0, debito: 0, dinheiro: -2, pix: 0 });
    expect(d.totalEsperado).toBe(750.5);
    expect(d.totalContado).toBe(748.5);
    expect(d.diferenca).toBe(-2);
  });

  it('forma que só existe de um lado entra com zero do outro', () => {
    const d = diferencaFechamento({ dinheiro: 100 }, { dinheiro: 100, pix: 25 });
    expect(d.porForma).toEqual({ dinheiro: 0, pix: 25 });
    expect(d.diferenca).toBe(25);
  });

  it('fechamento exato dá diferença zero', () => {
    const d = diferencaFechamento({ dinheiro: 394.1 }, { dinheiro: 394.1 });
    expect(d.diferenca).toBe(0);
  });
});


describe('taxas por bandeira', () => {
  it('bandeira manda na taxa; campo vazio cai para a geral', () => {
    expect(taxaDaForma('debito', COM_BANDEIRAS, 'visa')).toBe(1.49);
    expect(taxaDaForma('credito', COM_BANDEIRAS, 'visa', 1)).toBe(2.99);
    // Elo só tem crédito: débito dela usa a geral.
    expect(taxaDaForma('debito', COM_BANDEIRAS, 'elo')).toBe(1.99);
    expect(taxaDaForma('credito', COM_BANDEIRAS, 'elo', 1)).toBe(3.19);
    // Bandeira sem nada configurado usa a geral inteira.
    expect(taxaDaForma('debito', COM_BANDEIRAS, 'amex')).toBe(1.99);
    expect(taxaDaForma('credito', COM_BANDEIRAS, 'hipercard', 3)).toBe(3.49);
  });

  it('parcelado 2x+ usa a taxa própria; sem ela, a de crédito da bandeira', () => {
    expect(taxaDaForma('credito', COM_BANDEIRAS, 'visa', 2)).toBe(4.49);
    expect(taxaDaForma('credito', COM_BANDEIRAS, 'visa', 12)).toBe(4.49);
    expect(taxaDaForma('credito', COM_BANDEIRAS, 'elo', 6)).toBe(3.19);
  });

  it('venda antiga sem bandeira continua na configuração geral', () => {
    expect(taxaDaForma('debito', COM_BANDEIRAS, null)).toBe(1.99);
    expect(taxaDaForma('credito', COM_BANDEIRAS, null, 4)).toBe(3.49);
    expect(dataRecebimentoCartao('2026-12-17', 'debito', COM_BANDEIRAS, 1, null))
      .toBe('2026-12-18');
  });

  it('dias da bandeira mandam na data de queda', () => {
    expect(dataRecebimentoCartao('2026-12-17', 'debito', COM_BANDEIRAS, 1, 'visa'))
      .toBe('2026-12-17');
    expect(dataRecebimentoCartao('2026-12-17', 'credito', COM_BANDEIRAS, 1, 'visa'))
      .toBe('2026-12-19');
    expect(dataRecebimentoCartao('2026-12-17', 'credito', COM_BANDEIRAS, 3, 'visa'))
      .toBe('2027-02-17');
    // Elo sem dias próprios: geral (30 dias).
    expect(dataRecebimentoCartao('2026-12-17', 'credito', COM_BANDEIRAS, 1, 'elo'))
      .toBe('2027-01-16');
  });

  it('sem taxa nenhuma configurada continua null, mesmo com bandeira', () => {
    expect(taxaDaForma('debito', CONFIG_TAXAS_PADRAO, 'visa')).toBeNull();
    expect(taxaDaForma('credito', CONFIG_TAXAS_PADRAO, 'mastercard', 3)).toBeNull();
  });

  it('valida e rotula bandeira', () => {
    expect(bandeiraValida('visa')).toBe('visa');
    // Bandeira criada pela loja: slug livre válido, lixo não.
    expect(bandeiraValida('diners')).toBe('diners');
    expect(bandeiraValida('Diners Club')).toBeNull();
    expect(bandeiraValida(null)).toBeNull();
    expect(rotuloBandeira('mastercard')).toBe('Mastercard');
    expect(rotuloBandeira('cabal')).toBe('Cabal');
    expect(rotuloBandeira(null)).toBe('Sem bandeira');
  });
});

describe('resumoPorBandeira', () => {
  it('divide mês e a cair por bandeira, sem bandeira por último', () => {
    const resumo = resumoPorBandeira([
      { bandeira: 'visa', bruto: 100, liquido: 98.51, noMes: true, aCair: true },
      { bandeira: 'visa', bruto: 200, liquido: 194.02, noMes: true, aCair: false },
      { bandeira: 'elo', bruto: 50, liquido: 48.4, noMes: false, aCair: true },
      { bandeira: null, bruto: 80, liquido: 78.4, noMes: true, aCair: true },
      { bandeira: 'amex', bruto: 999, liquido: 900, noMes: false, aCair: false },
    ]);
    expect(resumo.map((r) => r.rotulo)).toEqual(['Visa', 'Elo', 'Sem bandeira']);
    expect(resumo[0]).toMatchObject({
      qtdMes: 2, brutoMes: 300, liquidoMes: 292.53, taxasMes: 7.47,
      qtdACair: 1, totalACair: 98.51,
    });
    expect(resumo[1]).toMatchObject({ qtdMes: 0, brutoMes: 0, totalACair: 48.4 });
    expect(resumo[2]).toMatchObject({ qtdMes: 1, taxasMes: 1.6, totalACair: 78.4 });
  });

  it('sem movimento devolve lista vazia', () => {
    expect(resumoPorBandeira([])).toEqual([]);
  });
});


describe('desconto manual em reais', () => {
  it('percentual equivalente e líquido são do desconto informado', () => {
    expect(percentualDoDesconto(500, 12.5)).toBe(2.5);
    expect(liquidoDoDesconto(500, 12.5)).toBe(487.5);
    expect(percentualDoDesconto(250, 6.25)).toBe(2.5);
    expect(percentualDoDesconto(333.33, 10)).toBe(3);
    expect(liquidoDoDesconto(100, 0)).toBe(100);
    expect(liquidoDoDesconto(100, 100)).toBe(0);
  });

  it('rejeita desconto fora do valor da venda', () => {
    expect(() => percentualDoDesconto(100, 100.01)).toThrow(RangeError);
    expect(() => percentualDoDesconto(100, -1)).toThrow(RangeError);
    expect(() => liquidoDoDesconto(0, 0)).toThrow(RangeError);
  });
});
