import { describe, expect, it } from 'vitest';
import { gerarPdfAdministrador } from './exportacao';
import type { Boleto } from './boletos';

const boleto: Boleto = {
  id: 'b1', nome: 'Cimento', material: 'Cimento', grupo_id: 'g1',
  parcela_numero: 1, parcela_total: 6, fornecedor: 'Distribuidora Tal',
  categoria: 'Material', valor: 925, vencimento: '2026-12-14',
  pago_em: null, observacao: '', criado_em: '', atualizado_em: '',
};

async function textoPdf(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return Array.from(bytes).map((b) => String.fromCharCode(b)).join('');
}

describe('PDF administrativo montável', () => {
  it('só boletos: inclui boletos e não inclui caixa nem lançamentos', async () => {
    const blob = gerarPdfAdministrador({
      periodoTitulo: 'dezembro de 2026',
      periodoInicio: '2026-12-01',
      periodoFim: '2026-12-31',
      geradoEm: new Date('2026-12-17T12:00:00-03:00'),
      secoes: { caixa: false, entradasSaidas: false, boletos: true, caixaFisico: false },
      boletos: [boleto],
      boletosTodos: true,
    });
    const texto = await textoPdf(blob);
    expect(texto.startsWith('%PDF-1.4')).toBe(true);
    expect(texto).toContain('RELATÓRIO ADMINISTRATIVO');
    expect(texto).toContain('Cimento \\(1/6\\)');
    expect(texto).toContain('Distribuidora Tal');
    expect(texto).toContain('Total a pagar');
    expect(texto).not.toContain('Por forma de pagamento');
    expect(texto).not.toContain('Detalhe de');
  });

  it('boletos só do período filtra vencimento fora do recorte', async () => {
    const fora = { ...boleto, id: 'b2', material: 'Areia', nome: 'Areia', vencimento: '2027-03-10' };
    const blob = gerarPdfAdministrador({
      periodoTitulo: 'dezembro de 2026',
      periodoInicio: '2026-12-01',
      periodoFim: '2026-12-31',
      geradoEm: new Date('2026-12-17T12:00:00-03:00'),
      secoes: { caixa: false, entradasSaidas: false, boletos: true, caixaFisico: false },
      boletos: [boleto, fora],
      boletosTodos: false,
    });
    const texto = await textoPdf(blob);
    expect(texto).toContain('Cimento');
    expect(texto).not.toContain('Areia');
  });
});
