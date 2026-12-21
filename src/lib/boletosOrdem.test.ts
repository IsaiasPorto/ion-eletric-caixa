import area from '../AreaAdministrador.tsx?raw';
import app from '../App.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('ordem da Área do Administrador', () => {
  const fonte = area as string;

  it('tabela de boletos fica na frente, antes de cadastro, gráficos e PDF', () => {
    const status = fonte.indexOf('boletos-status-topo');
    const tabela = fonte.indexOf('id="boletos-lista"');
    const cadastro = fonte.indexOf('boletos-cadastro');
    const graficos = fonte.indexOf('boletos-grade');
    const pdf = fonte.indexOf('<MontadorPdf');
    expect(status).toBeGreaterThan(-1);
    expect(tabela).toBeGreaterThan(status);
    expect(cadastro).toBeGreaterThan(tabela);
    expect(graficos).toBeGreaterThan(cadastro);
    expect(pdf).toBeGreaterThan(graficos);
  });
});

describe('carência e aviso de atrasados', () => {
  it('primeiro pagamento fica óbvio, com atalhos de 1 e 2 meses', () => {
    const fonte = area as string;
    expect(fonte).toContain('Quando começa a pagar? Primeiro pagamento');
    expect(fonte).toContain('Teve carência do fornecedor?');
    expect(fonte).toContain('Daqui a 1 mês');
    expect(fonte).toContain('Daqui a 2 meses');
    expect(fonte).toContain('somarMesesPreservandoDia(hoje, 2)');
  });

  it('aba da área mostra bolinha com a quantidade de atrasados', () => {
    const fonte = app as string;
    expect(fonte).toContain('contarBoletosAtrasados');
    expect(fonte).toContain('nav-admin-badge');
    expect(fonte).toContain('boletosAtrasados > 0');
  });
});
