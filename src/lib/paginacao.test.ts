import { describe, expect, it, vi } from 'vitest';
import { carregarTodasPaginas, confirmarMutacao } from './paginacao';
import { parseValor, podeLancarNaData, traduzirErro } from './caixa';
import { extrairMedida } from './materiais';

describe('paginação e integridade de gravação', () => {
  it('busca 1.250 registros mesmo com limite real de 200 por resposta', async () => {
    const itens = Array.from({ length: 1250 }, (_, i) => i);
    const servidor = vi.fn(async (inicio: number, fim: number) => ({
      data: itens.slice(inicio, Math.min(fim + 1, inicio + 200)), error: null, count: itens.length,
    }));
    expect(await carregarTodasPaginas(servidor)).toEqual(itens);
    expect(servidor).toHaveBeenCalledTimes(7);
    expect(servidor.mock.calls[1]).toEqual([200, 699]);
  });
  it('não solicita um range além do total quando é múltiplo exato do limite', async () => {
    const servidor = vi.fn(async () => ({ data: [1, 2], error: null, count: 2 }));
    expect(await carregarTodasPaginas(servidor, 2)).toEqual([1, 2]);
    expect(servidor).toHaveBeenCalledTimes(1);
  });
  it('funciona sem count e não para na primeira página curta', async () => {
    const servidor = vi.fn(async (inicio: number) => ({ data: inicio < 3 ? [inicio] : [], error: null }));
    expect(await carregarTodasPaginas(servidor, 500)).toEqual([0, 1, 2]);
  });
  it('não devolve dados parciais como se fossem completos após erro', async () => {
    const erro = new Error('Falha do servidor');
    const servidor = async (inicio: number) => inicio === 0
      ? { data: [1, 2], error: null } : { data: null, error: erro };
    await expect(carregarTodasPaginas(servidor, 2)).rejects.toThrow('Falha do servidor');
  });
  it('rejeita a leitura se o total mudar entre páginas', async () => {
    const servidor = async (inicio: number) => ({ data: [inicio], error: null, count: inicio === 0 ? 3 : 4 });
    await expect(carregarTodasPaginas(servidor)).rejects.toThrow('Os registros mudaram');
  });
  it('limita volumes excessivos sem devolver total incompleto', async () => {
    await expect(carregarTodasPaginas(async () => ({ data: [1, 2], error: null }), 2, 3)).rejects.toThrow('Muitos registros');
  });
  it('não aceita modificação de zero linhas', () => {
    expect(() => confirmarMutacao({ data: [], error: null })).toThrow('Nenhum registro');
    expect(() => confirmarMutacao({ data: null, error: null })).toThrow('Nenhum registro');
    expect(() => confirmarMutacao({ data: [{ id: 'x' }], error: null })).not.toThrow();
    expect(() => confirmarMutacao({ data: [], error: new Error('Negado') })).toThrow('Negado');
  });
  it('preserva mensagem de gravação sem efeito', () => {
    try { confirmarMutacao({ data: [], error: null }); }
    catch (e) { expect(traduzirErro(e)).toContain('Nenhum registro foi alterado'); }
  });
});

describe('entradas numéricas e datas', () => {
  it.each(['1.2,30', '12.34,56', '1..234,00', '2,345', '1,2,3'])('rejeita valor monetário ambíguo %s', (v) => expect(parseValor(v)).toBeNull());
  it.each([['1.234,56', 1234.56], ['1234,56', 1234.56], ['1.234.567,89', 1234567.89], ['12.50', 12.5]])('mantém formato válido %s', (v, n) => expect(parseValor(v)).toBe(n));
  it('não permite data inexistente mesmo para admin', () => {
    expect(podeLancarNaData('2026-02-30', 'admin', '2026-12-21')).toBe(false);
    expect(podeLancarNaData('', 'admin', '2026-12-21')).toBe(false);
  });
  it('ignora divisão por zero em medida de material', () => expect(extrairMedida('Tubo 1/0')).toBeNull());
});
