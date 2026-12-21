import { describe, expect, it } from 'vitest';
import {
  COMPRIMENTO_BARRA_PADRAO,
  SECOES_MATERIAIS,
  TIPOS_CABO,
  agruparCabosPorTipo,
  agruparFaltasCompradasPorMes,
  comprimentoBarraDoMaterial,
  extrairMedida,
  faltasAtivas,
  filtrarMateriais,
  formatarComprimentoBarra,
  inferirTipoCabo,
  ordenarMateriais,
  precoBarraDoMaterial,
  secaoPorMetro,
  tipoCaboDoMaterial,
  type Falta,
  type Material,
} from './materiais';

function material(parcial: Partial<Material>): Material {
  return {
    id: parcial.id ?? parcial.nome ?? 'x',
    secao: parcial.secao ?? 'fios_cabos',
    grupo: parcial.grupo ?? '',
    nome: parcial.nome ?? 'Material',
    preco: parcial.preco ?? 1,
    quantidade: parcial.quantidade ?? '',
    tipo: parcial.tipo ?? '',
    comprimento_barra: parcial.comprimento_barra ?? COMPRIMENTO_BARRA_PADRAO,
    preco_barra: parcial.preco_barra ?? 0,
    criado_em: parcial.criado_em ?? '2026-12-01T12:00:00.000Z',
    atualizado_em: parcial.atualizado_em ?? '2026-12-01T12:00:00.000Z',
  };
}

function falta(parcial: Partial<Falta>): Falta {
  return {
    id: parcial.id ?? 'x',
    nome: parcial.nome ?? 'Item',
    observacao: parcial.observacao ?? '',
    comprado_em: parcial.comprado_em ?? null,
    criado_em: parcial.criado_em ?? '2026-12-01T12:00:00.000Z',
    atualizado_em: parcial.atualizado_em ?? '2026-12-01T12:00:00.000Z',
  };
}

describe('aba Materiais', () => {
  it('tem as sete seções pedidas, nesta ordem', () => {
    expect(SECOES_MATERIAIS.map((s) => s.rotulo)).toEqual([
      'Fios e cabos',
      'Tubos',
      'Mangueiras',
      'Cordas e arames',
      'Pregos',
      'Lista de faltas',
      'Tintas',
    ]);
  });

  it('preço por metro nas cinco seções de metro, não em tintas/faltas', () => {
    for (const id of ['fios_cabos', 'tubos', 'mangueiras', 'cordas_arames', 'pregos'] as const) {
      expect(secaoPorMetro(id)).toBe(true);
    }
    expect(secaoPorMetro('tintas')).toBe(false);
    expect(secaoPorMetro('faltas')).toBe(false);
  });

  it('tubos: preço por barra é MANUAL, como digitado, sem cálculo', () => {
    expect(COMPRIMENTO_BARRA_PADRAO).toBe(6);
    // Valor digitado fica, mesmo diferente de preço/m × comprimento:
    // 10/m numa barra de 6 m NÃO vira 60 se ele digitou 55.
    expect(precoBarraDoMaterial({ preco: 10, comprimento_barra: 6, preco_barra: 55 })).toBe(55);
    expect(precoBarraDoMaterial({ preco: 10, comprimento_barra: 6, preco_barra: 72.9 })).toBe(72.9);
    expect(precoBarraDoMaterial({ preco: 7.5, comprimento_barra: 3, preco_barra: 0 })).toBe(0);
    // Cadastro antigo, sem valor gravado: mostra o que a tela calculava
    // antes (preço/m × comprimento) como ponto de partida.
    expect(precoBarraDoMaterial({ preco: 10, comprimento_barra: 6 })).toBe(60);
    expect(precoBarraDoMaterial({ preco: 10, comprimento_barra: 6, preco_barra: null })).toBe(60);
    expect(precoBarraDoMaterial({ preco: 3.33, comprimento_barra: 6 })).toBe(19.98);
    expect(comprimentoBarraDoMaterial({})).toBe(6);
    expect(comprimentoBarraDoMaterial({ comprimento_barra: 3 })).toBe(3);
    expect(formatarComprimentoBarra(6)).toBe('6 m');
    expect(formatarComprimentoBarra(3)).toBe('3 m');
    expect(formatarComprimentoBarra(2.5)).toBe('2,5 m');
    expect(formatarComprimentoBarra(null)).toBe('6 m');
  });

  it('busca ignora acento e caixa, e olha tipo/quantidade', () => {
    const itens = [
      { nome: 'Cabo flexível 2,5 mm' },
      { nome: 'Tinta acrílica', tipo: 'Fosca', quantidade: '3,6 L' },
    ];
    expect(filtrarMateriais(itens, 'flexivel')).toHaveLength(1);
    expect(filtrarMateriais(itens, 'FOSCA')).toHaveLength(1);
    expect(filtrarMateriais(itens, '3,6')).toHaveLength(1);
    expect(filtrarMateriais(itens, '')).toHaveLength(2);
  });

  it('lista ativa só tem o que ainda falta, na ordem em que foi anotado', () => {
    const faltas = [
      falta({ id: '2', criado_em: '2026-12-02T12:00:00.000Z' }),
      falta({ id: '1', criado_em: '2026-12-01T12:00:00.000Z' }),
      falta({ id: '3', comprado_em: '2026-12-03T12:00:00.000Z' }),
    ];
    expect(faltasAtivas(faltas).map((f) => f.id)).toEqual(['1', '2']);
  });

  it('histórico agrupa comprados por mês (Bahia), mês recente primeiro', () => {
    const faltas = [
      // 2026-12-01 01:30 UTC ainda é 30/11 22:30 na Bahia.
      falta({ id: 'nov', comprado_em: '2026-12-01T01:30:00.000Z' }),
      falta({ id: 'dez1', comprado_em: '2026-12-10T15:00:00.000Z' }),
      falta({ id: 'dez2', comprado_em: '2026-12-18T15:00:00.000Z' }),
      falta({ id: 'ativa' }),
    ];
    const grupos = agruparFaltasCompradasPorMes(faltas);
    expect(grupos.map((g) => g.chave)).toEqual(['2026-12', '2026-11']);
    expect(grupos[0].titulo).toBe('Dezembro de 2026');
    expect(grupos[0].itens.map((f) => f.id)).toEqual(['dez2', 'dez1']);
    expect(grupos[1].itens.map((f) => f.id)).toEqual(['nov']);
  });

  it('tipos de cabo são os cinco pedidos, nesta ordem', () => {
    expect(TIPOS_CABO.map((t) => t.rotulo)).toEqual([
      'Cabo de alumínio',
      'Cabo flexível',
      'Cabo semirrígido',
      'Cabo PP',
      'Cabo paralelo',
    ]);
  });

  it('ordena pela bitola crescente: 1,5 < 2,5 < 10 (o 10 não pula)', () => {
    const itens = [
      { nome: 'Cabo flexível 10 mm' },
      { nome: 'Cabo flexível 1,5 mm' },
      { nome: 'Cabo flexível 2,5 mm' },
      { nome: 'Cabo flexível 6 mm²' },
      { nome: 'Cabo flexível 4mm' },
      { nome: 'Cabo flexível 16' },
    ];
    expect(ordenarMateriais(itens).map((i) => i.nome)).toEqual([
      'Cabo flexível 1,5 mm',
      'Cabo flexível 2,5 mm',
      'Cabo flexível 4mm',
      'Cabo flexível 6 mm²',
      'Cabo flexível 10 mm',
      'Cabo flexível 16',
    ]);
  });

  it('medida aceita vírgula, mm², fração e ignora voltagem antes da bitola', () => {
    expect(extrairMedida('Cabo 2,5 mm')).toBe(2.5);
    expect(extrairMedida('Fio 750V 1,5mm²')).toBe(1.5);
    expect(extrairMedida('Mangueira 1/2')).toBe(0.5);
    expect(extrairMedida('Tubo 100 mm')).toBe(100);
    expect(extrairMedida('Prego sem medida')).toBeNull();
  });

  it('outras seções também ordenam pelo número, não pelo texto', () => {
    expect(ordenarMateriais([
      { nome: 'Tubo 100 mm' }, { nome: 'Tubo 25 mm' }, { nome: 'Tubo 50 mm' },
    ]).map((i) => i.nome)).toEqual(['Tubo 25 mm', 'Tubo 50 mm', 'Tubo 100 mm']);
    expect(ordenarMateriais([
      { nome: 'Mangueira 3/4' }, { nome: 'Mangueira 1/2' },
    ]).map((i) => i.nome)).toEqual(['Mangueira 1/2', 'Mangueira 3/4']);
  });

  it('infere o tipo pelo nome do cadastro antigo e respeita o grupo salvo', () => {
    expect(inferirTipoCabo('Cabo flexível 2,5')).toBe('flexivel');
    expect(inferirTipoCabo('cabo de aluminio 10')).toBe('aluminio');
    expect(inferirTipoCabo('Cabo semirrígido 4')).toBe('semirrigido');
    expect(inferirTipoCabo('Cabo PP 2x1,5')).toBe('pp');
    expect(inferirTipoCabo('Cabo paralelo 2x2,5')).toBe('paralelo');
    expect(inferirTipoCabo('Fio qualquer 2,5')).toBe('');
    expect(tipoCaboDoMaterial({ grupo: 'pp', nome: '2x1,5' })).toBe('pp');
    expect(tipoCaboDoMaterial({ grupo: '', nome: 'Cabo flexível 10' })).toBe('flexivel');
  });

  it('agrupa por tipo sem perder item: sem tipo vai para Outros, ordenado', () => {
    const grupos = agruparCabosPorTipo([
      material({ nome: 'Cabo flexível 10 mm' }),
      material({ nome: 'Cabo flexível 1,5 mm' }),
      material({ nome: 'Cabo flexível 2,5 mm' }),
      material({ nome: '2x1,5', grupo: 'pp' }),
      material({ nome: 'Fio solto 6' }),
    ]);
    expect(grupos.map((g) => g.rotulo)).toEqual([
      'Cabo de alumínio', 'Cabo flexível', 'Cabo semirrígido',
      'Cabo PP', 'Cabo paralelo', 'Outros / sem tipo',
    ]);
    const flexivel = grupos.find((g) => g.id === 'flexivel');
    expect(flexivel?.itens.map((i) => i.nome)).toEqual([
      'Cabo flexível 1,5 mm', 'Cabo flexível 2,5 mm', 'Cabo flexível 10 mm',
    ]);
    expect(grupos.find((g) => g.id === 'pp')?.itens).toHaveLength(1);
    expect(grupos.find((g) => g.id === 'outros')?.itens[0].nome).toBe('Fio solto 6');
    // Sem item solto, o bloco Outros não aparece.
    expect(agruparCabosPorTipo([material({ nome: 'Cabo PP 2x1,5' })])
      .some((g) => g.id === 'outros')).toBe(false);
  });
});
