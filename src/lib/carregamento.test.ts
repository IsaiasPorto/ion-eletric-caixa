import { describe, expect, it } from 'vitest';
import { primeiroErro, tentarCarregar } from './carregamento';
import { traduzirErro } from './caixa';

describe('carregamento resiliente (conta nova/aparelho aprovado)', () => {
  it('falha secundária não derruba o essencial', async () => {
    const essencial = await tentarCarregar(Promise.resolve(['lançamento']));
    const secundario = await tentarCarregar(
      Promise.reject(new Error('permission denied for function is_member')),
    );
    expect(essencial.valor).toEqual(['lançamento']);
    expect(essencial.erro).toBeNull();
    expect(secundario.valor).toBeNull();
    expect(primeiroErro(secundario)).toBeInstanceOf(Error);
  });

  it('mensagem específica para função sem permissão interna', () => {
    const msg = traduzirErro(new Error('permission denied for function is_member'));
    expect(msg).toContain('is_member');
    expect(msg).toContain('erro de configuração');
    expect(msg).not.toBe('Você não tem permissão para fazer isso.');
  });

  it('mensagem específica para conta aguardando aprovação', () => {
    expect(traduzirErro(new Error('Acesso não liberado.'))).toContain('aguarde o administrador aprovar');
  });

  it('mensagem específica para fora do horário', () => {
    const original = 'Fora do horário de acesso do funcionário. O acesso é de segunda a sexta, das 07:00 às 17:30, e sábado, das 07:00 às 12:30. Administrador pode acessar a qualquer hora.';
    expect(traduzirErro(new Error(original))).toBe(original);
  });

  it('mensagem específica para recusa de RLS', () => {
    expect(traduzirErro(new Error('new row violates row-level security policy'))).toContain('horário do turno');
  });
});
