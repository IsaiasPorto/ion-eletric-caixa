import cssBruto from '../styles.css?raw';
import { describe, expect, it } from 'vitest';

describe('overflow horizontal mobile', () => {
  const css = cssBruto as string;
  const bloco = css.slice(css.indexOf('Overflow horizontal mobile'));

  it('página contida com clip final, sem depender só de hidden', () => {
    expect(bloco).toContain('html, body, #root, .app');
    expect(bloco).toContain('overflow-x: clip');
    expect(bloco).toContain('overscroll-behavior-x: none');
  });

  it('grades das cinco abas usam trilhas que podem encolher', () => {
    expect(bloco).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(bloco).toContain('.filtros, .bi-filtros, .grade-config, .grade-form');
    expect(bloco).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(bloco).toContain('.no-totais { grid-template-columns: repeat(2, minmax(0, 1fr)); }');
  });

  it('só tabela, gráfico e carrosséis rolam por dentro', () => {
    expect(bloco).toContain('.grafico, .tabela-rolagem, .carrossel');
    expect(bloco).toContain('overflow-x: auto');
    expect(bloco).toContain('overscroll-behavior-x: contain');
    expect(bloco).toContain('.tabela-cartao { max-width: 100%; overflow: hidden; }');
  });

  it('cabeçalho estreito não empurra a página', () => {
    expect(bloco).toContain('grid-template-columns: minmax(0, 1fr) auto');
    expect(bloco).toContain('width: min(122px, 34vw)');
    expect(bloco).toContain('.toast { width: calc(100% - 24px)');
  });
});
