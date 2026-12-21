import { beforeEach, describe, expect, it } from 'vitest';
import {
  limparChavesIdempotentes,
  obterChaveIdempotente,
  obterChavesIdempotentes,
} from './idempotencia';

describe('chaves idempotentes pendentes', () => {
  beforeEach(() => {
    limparChavesIdempotentes('boleto');
    limparChavesIdempotentes('parcelas');
  });

  it('repete a mesma chave até o sucesso confirmado', () => {
    const primeira = obterChaveIdempotente('boleto');
    expect(obterChaveIdempotente('boleto')).toBe(primeira);
    limparChavesIdempotentes('boleto');
    expect(obterChaveIdempotente('boleto')).not.toBe(primeira);
  });

  it('mantém chaves estáveis por parcela e amplia sem trocar as anteriores', () => {
    const duas = obterChavesIdempotentes('parcelas', 2);
    const tres = obterChavesIdempotentes('parcelas', 3);
    expect(tres.slice(0, 2)).toEqual(duas);
    expect(new Set(tres).size).toBe(3);
  });

  it('escopos diferentes não compartilham chave', () => {
    expect(obterChaveIdempotente('boleto')).not.toBe(obterChaveIdempotente('parcelas'));
  });
});
