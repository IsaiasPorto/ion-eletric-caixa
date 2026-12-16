// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  emailValido,
  esquecerEmail,
  inicialDoEmail,
  lembrarEmail,
  lerEmailLembrado,
} from './contaLembrada';
import { grupoDaAcao, rotuloAcao } from './auditoria';

describe('e-mail lembrado neste aparelho', () => {
  beforeEach(() => window.localStorage.clear());

  it('guarda só o e-mail normalizado e lê de volta', () => {
    lembrarEmail('  Pessoa@Exemplo.com ');
    expect(lerEmailLembrado()).toBe('pessoa@exemplo.com');
    expect(window.localStorage.getItem('ion-eletric-email-lembrado')).toBe('pessoa@exemplo.com');
  });

  it('ignora e-mail inválido e esquece quando pedido', () => {
    lembrarEmail('sem-arroba');
    expect(lerEmailLembrado()).toBeNull();
    lembrarEmail('a@b.com');
    esquecerEmail();
    expect(lerEmailLembrado()).toBeNull();
  });

  it('valida formato e inicial do bonequinho', () => {
    expect(emailValido('a@b.com')).toBe(true);
    expect(emailValido('a@b')).toBe(false);
    expect(inicialDoEmail('pessoa@exemplo.com')).toBe('P');
    expect(inicialDoEmail('@exemplo.com')).toBe('?');
  });
});

describe('auditoria: grupos e rótulos', () => {
  it('classifica ações', () => {
    expect(grupoDaAcao('login')).toBe('logins');
    expect(grupoDaAcao('lancamento_criado')).toBe('lancamentos');
    expect(grupoDaAcao('acesso_aprovado')).toBe('acessos');
    expect(grupoDaAcao('papel_definido')).toBe('acessos');
    expect(grupoDaAcao('meta_alterada')).toBe('alteracoes');
    expect(grupoDaAcao('dia_fechado')).toBe('alteracoes');
  });

  it('rotula em pt-BR', () => {
    expect(rotuloAcao('login')).toBe('Login');
    expect(rotuloAcao('acesso_expirado')).toBe('Autorização vencida');
    expect(rotuloAcao('desconhecida')).toBe('Alteração');
  });
});
