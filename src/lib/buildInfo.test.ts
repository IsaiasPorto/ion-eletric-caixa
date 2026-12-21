import { describe, expect, it } from 'vitest';
import { rotuloBuildInfo, sanitizarBuildInfo } from './buildInfo';

describe('build-info sanitizado', () => {
  it('aceita versão, commit curto, ambiente e data válidos', () => {
    const info = sanitizarBuildInfo({
      versao: '1.2.3',
      commit: 'ABCDEF1234567890',
      ambiente: 'production',
      construidoEm: '2026-12-21T17:34:00.000Z',
    });
    expect(info).toEqual({
      versao: '1.2.3',
      commit: 'abcdef1',
      ambiente: 'production',
      construidoEm: '2026-12-21T17:34:00.000Z',
    });
    // 17:34 UTC = 14:34 na Bahia (UTC-3).
    expect(rotuloBuildInfo(info)).toBe('v1.2.3 · abcdef1 · 21/12/2026 14:34');
  });

  it('descarta campos extras e qualquer valor fora do formato', () => {
    const info = sanitizarBuildInfo({
      versao: '1.0.0; segredo',
      commit: 'nao-e-hexadecimal!',
      ambiente: 'producao-com-chave',
      construidoEm: 'ontem',
      chave: 'valor-que-nao-pode-aparecer',
      url: 'https://exemplo.invalid',
    });
    expect(info).toEqual({
      versao: '0.0.0',
      commit: 'local',
      ambiente: 'local',
      construidoEm: null,
    });
    expect(rotuloBuildInfo(info)).toBe('v0.0.0 · local');
    expect(JSON.stringify(info)).not.toContain('valor-que-nao-pode-aparecer');
  });

  it('entrada ausente ou inválida vira padrão local seguro', () => {
    expect(sanitizarBuildInfo(null).commit).toBe('local');
    expect(sanitizarBuildInfo('texto').ambiente).toBe('local');
    expect(sanitizarBuildInfo(undefined).versao).toBe('0.0.0');
  });
});
