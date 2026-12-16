import { describe, expect, it } from 'vitest';
import { podeApagarAcesso } from './dispositivo';

describe('apagar autorização encerrada da lista de acessos', () => {
  it('permite revogada, recusada e expirada', () => {
    expect(podeApagarAcesso('revogado')).toBe(true);
    expect(podeApagarAcesso('recusado')).toBe(true);
    expect(podeApagarAcesso('expirado')).toBe(true);
  });

  it('nunca permite ativa ou pendente', () => {
    expect(podeApagarAcesso('aprovado')).toBe(false);
    expect(podeApagarAcesso('pendente')).toBe(false);
  });
});
