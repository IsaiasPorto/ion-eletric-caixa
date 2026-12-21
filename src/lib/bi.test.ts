import { describe, expect, it } from 'vitest';
import { calcularBI, gerarCsvPowerBI, linhasPowerBI, periodoPreset } from './bi';
import { gerarPdfRelatorio, gerarXlsxPowerBI } from './exportacao';
import type { Lancamento, Meta } from './dados';

const lancamentos: Lancamento[] = [
  {
    id: '1', client_id: 'a', data: '2026-12-14', tipo: 'entrada', valor: 500, forma: 'pix', parcelas: null,
    descricao: 'Venda balcão', categoria_id: 'venda', criado_por: 'isaias', criado_em: '2026-12-14T13:00:00Z',
    alterado_por: null, alterado_em: null,
  },
  {
    id: '2', client_id: 'b', data: '2026-12-15', tipo: 'entrada', valor: 300, forma: 'credito', parcelas: 3,
    descricao: 'Venda crédito', categoria_id: 'venda', criado_por: 'funcionaria', criado_em: '2026-12-15T14:00:00Z',
    alterado_por: null, alterado_em: null, retroativo: true,
  },
  {
    id: '3', client_id: 'c', data: '2026-12-15', tipo: 'saida', valor: 120, forma: 'dinheiro', parcelas: null,
    descricao: 'Fornecedor', categoria_id: 'fornecedor', criado_por: 'isaias', criado_em: '2026-12-15T15:00:00Z',
    alterado_por: null, alterado_em: null,
  },
  {
    id: '4', client_id: 'd', data: '2026-12-16', tipo: 'entrada', valor: 200, forma: 'debito', parcelas: null,
    descricao: 'Serviço', categoria_id: 'servico', criado_por: 'isaias', criado_em: '2026-12-16T12:00:00Z',
    alterado_por: null, alterado_em: null,
  },
];

const metas: Meta[] = [{
  ano: 2026, mes: 12, valor: 2000, atualizado_por: null, atualizado_em: '2026-12-01T12:00:00Z',
}];

const nomeCategoria = (id: string) => ({ venda: 'Venda', fornecedor: 'Fornecedor', servico: 'Serviço' })[id] ?? id;
const nomeAutor = (id: string | null) => ({ isaias: 'Isaias', funcionaria: 'Funcionária' })[id ?? ''] ?? '—';

describe('BI do caixa', () => {
  it('monta períodos de dia, semana, mês e ano', () => {
    expect(periodoPreset('semana', '2026-12-16')).toMatchObject({ inicio: '2026-12-12', fim: '2026-12-18' }); // sábado a sexta
    expect(periodoPreset('semana', '2026-12-19')).toMatchObject({ inicio: '2026-12-19', fim: '2026-12-25' }); // virada no sábado
    expect(periodoPreset('mes', '2026-12-16')).toMatchObject({ inicio: '2026-12-01', fim: '2026-12-31' });
    expect(periodoPreset('ano', '2026-12-16')).toMatchObject({ inicio: '2026-01-01', fim: '2026-12-31' });
  });

  it('calcula KPIs, melhor dia, meta e agrupamentos', () => {
    const periodo = periodoPreset('mes', '2026-12-16');
    const r = calcularBI(lancamentos, periodo, metas, nomeCategoria, nomeAutor);
    expect(r.entradas).toBe(1000);
    expect(r.saidas).toBe(120);
    expect(r.saldo).toBe(880);
    expect(r.qtd).toBe(4);
    expect(r.ticketMedioEntrada).toBe(333.33);
    expect(r.melhorDia).toMatchObject({ data: '2026-12-14', entradas: 500 });
    expect(r.meta).toBe(2000);
    expect(r.metaPercentual).toBe(50);
    expect(r.metaRestante).toBe(1000);
    expect(r.porForma.find((f) => f.chave === 'pix')?.participacaoEntradas).toBe(50);
    expect(r.porCategoria[0]).toMatchObject({ rotulo: 'Venda', entradas: 800, participacaoEntradas: 80, participacaoSaidas: 0 });
    expect(r.porCategoria.find((g) => g.rotulo === 'Fornecedor')).toMatchObject({
      entradas: 0,
      saidas: 120,
      participacaoEntradas: 0,
      participacaoSaidas: 100,
    });
    expect(r.porDiaSemana.map((g) => g.rotulo)).toEqual(['Sábado', 'Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta']);
    expect(r.porDiaSemana[2].entradas).toBe(500); // segunda, terceira posição do ciclo da loja
    expect(r.evolucao).toHaveLength(31);
  });

  it('calcula participação de categorias em bases separadas de entradas e saídas', () => {
    const periodo = periodoPreset('mes', '2026-12-16');
    const extras: Lancamento[] = [
      {
        id: '5', client_id: 'e', data: '2026-12-16', tipo: 'saida', valor: 80, forma: 'dinheiro', parcelas: null,
        descricao: 'Retirada', categoria_id: 'retirada', criado_por: 'isaias', criado_em: '2026-12-16T13:00:00Z',
        alterado_por: null, alterado_em: null,
      },
      {
        id: '6', client_id: 'f', data: '2026-12-16', tipo: 'saida', valor: 0.01, forma: 'pix', parcelas: null,
        descricao: 'Ajuste pequeno', categoria_id: 'ajuste', criado_por: 'isaias', criado_em: '2026-12-16T14:00:00Z',
        alterado_por: null, alterado_em: null,
      },
    ];
    const nomes = (id: string) => ({ ...Object.fromEntries(['venda', 'fornecedor', 'servico'].map((k) => [k, nomeCategoria(k)])), retirada: 'Retirada', ajuste: 'Ajuste' })[id] ?? id;
    const r = calcularBI([...lancamentos, ...extras], periodo, metas, nomes, nomeAutor);

    expect(r.porCategoria.find((g) => g.rotulo === 'Fornecedor')?.participacaoSaidas).toBeCloseTo(59.997, 3);
    expect(r.porCategoria.find((g) => g.rotulo === 'Retirada')?.participacaoSaidas).toBeCloseTo(39.998, 3);
    expect(r.porCategoria.find((g) => g.rotulo === 'Ajuste')?.participacaoSaidas).toBeGreaterThan(0);
    expect(r.porCategoria.find((g) => g.rotulo === 'Ajuste')?.participacaoSaidas).toBeLessThan(0.1);
    expect(calcularBI([], periodo, metas, nomes, nomeAutor).porCategoria).toEqual([]);
  });

  it('agrupa evolução semanal em ciclos de sábado a sexta', () => {
    const periodo = { inicio: '2026-10-01', fim: '2026-12-31', titulo: 'Trimestre' };
    const r = calcularBI(lancamentos, periodo, metas, nomeCategoria, nomeAutor);
    expect(r.granularidade).toBe('semana');
    expect(r.evolucao.find((p) => p.chave === '2026-12-12')).toMatchObject({ rotulo: '12/12', entradas: 1000, saidas: 120, qtd: 4 });
  });

  it('gera linhas e CSV estruturados para Power BI', () => {
    const linhas = linhasPowerBI(lancamentos, nomeCategoria, nomeAutor);
    expect(linhas[2]).toMatchObject({
      data: '2026-12-15', ano: 2026, mes: 12, mes_nome: 'Dezembro', dia_semana: 'terça-feira',
      tipo: 'Saída', valor: 120, valor_assinado: -120, entradas: 0, saidas: 120,
    });
    const csv = gerarCsvPowerBI(linhas);
    expect(csv).toContain('data;ano;mes;mes_nome');
    expect(csv).toContain('valor_assinado');
    expect(csv).toContain('-120,00');
    expect(csv).toContain('"2026";"12"');
    expect(csv).not.toContain('2026,00');
  });

  it('gera XLSX e PDF reais a partir de dados simulados', async () => {
    const periodo = periodoPreset('mes', '2026-12-16');
    const resumo = calcularBI(lancamentos, periodo, metas, nomeCategoria, nomeAutor);
    const linhas = linhasPowerBI(lancamentos, nomeCategoria, nomeAutor);

    const xlsx = gerarXlsxPowerBI(linhas, resumo, periodo.titulo, 'Período de teste');
    const xlsxBytes = new Uint8Array(await xlsx.arrayBuffer());
    expect(xlsx.type).toContain('spreadsheetml');
    expect(String.fromCharCode(...xlsxBytes.slice(0, 2))).toBe('PK');
    expect(new TextDecoder().decode(xlsxBytes)).toContain('Lancamentos');

    const pdf = gerarPdfRelatorio({
      periodoTitulo: periodo.titulo,
      filtrosTexto: 'Período de teste · Todas as formas · Todas as categorias',
      geradoEm: new Date('2026-12-16T11:00:00Z'),
      resumo,
    });
    const pdfBytes = new Uint8Array(await pdf.arrayBuffer());
    expect(pdf.type).toBe('application/pdf');
    expect(new TextDecoder().decode(pdfBytes.slice(0, 8))).toContain('%PDF-1.4');
    expect(pdfBytes.length).toBeGreaterThan(20000);
    expect(new TextDecoder('latin1').decode(pdfBytes)).toContain('/Subtype /Image');
    expect(new TextDecoder('latin1').decode(pdfBytes)).toContain('/Logo Do');
  });
});


describe('valores anteriores no BI', () => {
  const anteriores = [{ ano: 2026, mes: 12, valor: 4000 }];

  it('meta soma site + anteriores, sem mexer em saldo/ticket/melhor dia', () => {
    const r = calcularBI(lancamentos, periodoPreset('mes', '2026-12-16'), metas, nomeCategoria, nomeAutor, anteriores);
    expect(r.entradasSite).toBe(1000);
    expect(r.valoresAnteriores).toBe(4000);
    expect(r.entradasConsideradas).toBe(5000);
    expect(r.metaPercentual).toBe(250);
    expect(r.metaAtingida).toBe(true);
    expect(r.saldo).toBe(880);
    expect(r.ticketMedioEntrada).toBe(333.33);
    expect(r.melhorDia).toMatchObject({ data: '2026-12-14', entradas: 500 });
    expect(r.qtd).toBe(4);
  });

  it('aparece como segmento/grupo separado em evolução, formas, categorias e autor', () => {
    const r = calcularBI(lancamentos, periodoPreset('mes', '2026-12-16'), metas, nomeCategoria, nomeAutor, anteriores);
    expect(r.evolucao[0]).toMatchObject({ chave: '2026-12-01', entradas: 0, anteriores: 4000 });
    expect(r.porForma[0]).toMatchObject({ chave: 'valores-anteriores', rotulo: 'Valores anteriores', entradas: 4000, participacaoEntradas: 80 });
    expect(r.porCategoria.some((g) => g.chave === 'valores-anteriores')).toBe(true);
    expect(r.porAutor.some((g) => g.chave === 'valores-anteriores')).toBe(true);
    // Dia da semana continua só com lançamentos reais.
    expect(r.porDiaSemana).toHaveLength(7);
    expect(r.porDiaSemana.reduce((a, g) => a + g.entradas, 0)).toBe(1000);
  });

  it('semana rateia o valor mensal e ano soma os meses', () => {
    const semana = calcularBI(lancamentos, periodoPreset('semana', '2026-12-16'), metas, nomeCategoria, nomeAutor, anteriores);
    expect(semana.valoresAnteriores).toBe(903.23); // 7/31 de 4000
    const ano = calcularBI(lancamentos, periodoPreset('ano', '2026-12-16'), metas, nomeCategoria, nomeAutor, [
      { ano: 2026, mes: 11, valor: 1000 },
      { ano: 2026, mes: 12, valor: 4000 },
    ]);
    expect(ano.valoresAnteriores).toBe(5000);
    expect(ano.evolucao.find((p) => p.chave === '2026-12-01')?.anteriores).toBe(4000);
  });

  it('exports registram anteriores separados dos lançamentos', async () => {
    const periodo = periodoPreset('mes', '2026-12-16');
    const r = calcularBI(lancamentos, periodo, metas, nomeCategoria, nomeAutor, anteriores);
    const linhasCsv = linhasPowerBI(lancamentos, nomeCategoria, nomeAutor, r.detalheAnteriores);
    expect(linhasCsv[0]).toMatchObject({ tipo: 'Valores anteriores', forma_pagamento: 'Fora do site', entradas: 4000 });
    expect(gerarCsvPowerBI(linhasCsv)).toContain('Valores anteriores');

    const xlsx = gerarXlsxPowerBI(linhasPowerBI(lancamentos, nomeCategoria, nomeAutor), r, periodo.titulo, 'Teste');
    const textoXlsx = new TextDecoder().decode(new Uint8Array(await xlsx.arrayBuffer()));
    expect(textoXlsx).toContain('ValoresAnteriores');
    expect(textoXlsx).toContain('Total p/ meta');

    const pdf = gerarPdfRelatorio({ periodoTitulo: periodo.titulo, filtrosTexto: 'Teste', geradoEm: new Date(), resumo: r });
    const textoPdf = new TextDecoder('latin1').decode(new Uint8Array(await pdf.arrayBuffer()));
    expect(textoPdf).toContain('Valores anteriores');
    expect(textoPdf).toContain('Total p/ meta');
  });
});

describe('regressões de auditoria', () => {
  it('não elege melhor dia quando só houve saídas', () => {
    const periodo = periodoPreset('mes', '2026-12-16');
    const r = calcularBI([lancamentos[2]], periodo, metas, nomeCategoria, nomeAutor);
    expect(r.melhorDia).toBeNull();
  });

  it('mantém offsets e tamanhos do PDF em bytes WinAnsi', async () => {
    const periodo = periodoPreset('mes', '2026-12-16');
    const resumo = calcularBI(lancamentos, periodo, metas, nomeCategoria, nomeAutor);
    const pdf = gerarPdfRelatorio({ periodoTitulo: 'Dezembro · ção', filtrosTexto: 'Acentuação · Íon Electric', geradoEm: new Date(), resumo });
    const texto = new TextDecoder('latin1').decode(new Uint8Array(await pdf.arrayBuffer()));
    const xref = Number(texto.match(/startxref\n(\d+)/)?.[1]);
    expect(texto.slice(xref, xref + 4)).toBe('xref');
    for (const m of texto.matchAll(/^(\d{10}) 00000 n $/gm)) {
      const offset = Number(m[1]);
      expect(texto.slice(offset)).toMatch(/^\d+ 0 obj/);
    }
    for (const m of texto.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
      const inicio = (m.index ?? 0) + m[0].length;
      expect(texto.slice(inicio + Number(m[1]), inicio + Number(m[1]) + 10)).toBe('\nendstream');
    }
  });

  it('usa meta anual no mês, soma mensais no ano e rejeita meta parcial', () => {
    const anual: Meta[] = [{ ano: 2026, mes: 0, valor: 24000, atualizado_por: null, atualizado_em: '' }];
    expect(calcularBI([], periodoPreset('mes', '2026-12-16'), anual, nomeCategoria, nomeAutor).meta).toBe(2000);
    const mensais: Meta[] = Array.from({ length: 12 }, (_, i) => ({ ano: 2026, mes: i + 1, valor: 1000, atualizado_por: null, atualizado_em: '' }));
    expect(calcularBI([], periodoPreset('ano', '2026-12-16'), mensais, nomeCategoria, nomeAutor).meta).toBe(12000);
    const parcial = calcularBI([], { inicio: '2026-01-01', fim: '2026-03-31', titulo: 'Tri' }, [mensais[0]], nomeCategoria, nomeAutor);
    expect(parcial.meta).toBeNull();
  });

  it('remove caracteres de controle inválidos do XLSX', async () => {
    const periodo = periodoPreset('mes', '2026-12-16');
    const resumo = calcularBI(lancamentos, periodo, metas, nomeCategoria, nomeAutor);
    const linhas = linhasPowerBI([{ ...lancamentos[0], descricao: 'Venda\u0001\u0000' }], nomeCategoria, nomeAutor);
    const xlsx = gerarXlsxPowerBI(linhas, resumo, periodo.titulo, 'Teste');
    const texto = new TextDecoder().decode(new Uint8Array(await xlsx.arrayBuffer()));
    expect(texto).toContain('>Venda</t>');
    expect(texto).not.toContain('Venda\u0001');
  });
});
