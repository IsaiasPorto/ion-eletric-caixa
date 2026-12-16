import { describe, expect, it } from 'vitest';
import {
  detectarTipoComprovante,
  dimensoesAlvo,
  formatarTamanhoArquivo,
  prepararComprovante,
} from './comprovante';

describe('comprovante de saída', () => {
  it('reconhece tipo pela assinatura, não pela extensão', () => {
    expect(detectarTipoComprovante(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(detectarTipoComprovante(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(detectarTipoComprovante(new TextEncoder().encode('RIFFxxxxWEBP'))).toBe('image/webp');
    expect(detectarTipoComprovante(new TextEncoder().encode('%PDF-1.7'))).toBe('application/pdf');
    const heic = new Uint8Array(12);
    heic.set(new TextEncoder().encode('ftypheic'), 4);
    expect(detectarTipoComprovante(heic)).toBe('image/heic');
    expect(detectarTipoComprovante(new TextEncoder().encode('MZ executável'))).toBeNull();
  });

  it('reduz foto grande mantendo proporção e sem ampliar', () => {
    expect(dimensoesAlvo(4000, 3000, 2200)).toEqual({ largura: 2200, altura: 1650 });
    expect(dimensoesAlvo(1200, 900, 2200)).toEqual({ largura: 1200, altura: 900 });
  });

  it('formata tamanho para a tela', () => {
    expect(formatarTamanhoArquivo(512)).toBe('512 B');
    expect(formatarTamanhoArquivo(1536)).toBe('1,5 KB');
    expect(formatarTamanhoArquivo(2.5 * 1024 * 1024)).toBe('2,5 MB');
  });

  it('aceita PDF íntegro e recusa PDF disfarçado ou incompleto', async () => {
    const pdf = new File(['%PDF-1.7\nconteúdo\n%%EOF'], 'recibo.pdf', { type: 'application/pdf' });
    await expect(prepararComprovante(pdf)).resolves.toMatchObject({
      tipoMime: 'application/pdf',
      nomeOriginal: 'recibo.pdf',
    });

    const disfarcado = new File(['não é pdf'], 'recibo.pdf', { type: 'application/pdf' });
    await expect(prepararComprovante(disfarcado)).rejects.toThrow('Tipo não aceito');

    const incompleto = new File(['%PDF-1.7\nsem fim'], 'recibo.pdf', { type: 'application/pdf' });
    await expect(prepararComprovante(incompleto)).rejects.toThrow('incompleto ou corrompido');
  });
});
