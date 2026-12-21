import cssParte1 from '../styles.css?raw';
import cssParte2 from '../styles2.css?raw';
const cssBruto = cssParte1 + cssParte2;
import indexBruto from '../../index.html?raw';
import { describe, expect, it } from 'vitest';

describe('tabela de lançamentos no celular (shrink-to-fit do Safari)', () => {
  const css = cssBruto as string;
  const bloco = css.slice(css.indexOf('Tabela de lançamentos no celular'));

  it('viewport desliga o encolhimento automático do Safari iOS', () => {
    expect(indexBruto as string).toContain('shrink-to-fit=no');
  });

  it('tabela vira cartões sem largura mínima nem rolagem lateral', () => {
    expect(bloco).toContain('table.tabela-lancamentos { min-width: 0; width: 100%; display: block; }');
    expect(bloco).toContain('table.tabela-lancamentos thead { display: none; }');
    expect(bloco).toContain('content: attr(data-rotulo)');
    expect(bloco).not.toContain('min-width: 720px');
  });

  it('tabela resumo dos Relatórios também cabe na tela', () => {
    expect(bloco).toContain('.bi-tabela table { min-width: 0; width: 100%; }');
  });
});
