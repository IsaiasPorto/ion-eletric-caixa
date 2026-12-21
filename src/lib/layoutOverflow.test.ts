import cssParte1 from '../styles.css?raw';
import cssParte2 from '../styles2.css?raw';
const cssBruto = cssParte1 + cssParte2;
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

  it('desktop também contido: donut/legenda e gráfico encolhem', () => {
    const correcao = css.slice(css.indexOf('Correção final: carrossel da auditoria'));
    expect(correcao).toContain('html, body, #root, .app');
    expect(correcao).toContain('.bi-donut-wrap { grid-template-columns: minmax(0, 190px) minmax(0, 1fr); }');
    expect(correcao).toContain('.bi-grade-principal { grid-template-columns: minmax(0, 1.65fr) minmax(0, .85fr); }');
    expect(correcao).toContain('.tela[hidden] { display: none !important; }');
    expect(correcao).toContain('@media (max-width: 1320px) and (min-width: 761px)');
  });

  it('formas de pagamento rearranja pelo cartão, sem amassar a legenda', () => {
    const redesenho = css.slice(css.indexOf('Formas de pagamento redesenhado'));
    expect(redesenho).toContain('.bi-formas-cartao { container-type: inline-size; }');
    expect(redesenho).toContain('@container (max-width: 330px)');
    expect(redesenho).toContain('@container (min-width: 600px)');
    expect(redesenho).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(redesenho).not.toContain('overflow-wrap: anywhere');
    expect(redesenho).not.toContain('overflow-wrap:anywhere');
  });

  it('cabeçalho estreito não empurra a página', () => {
    expect(bloco).toContain('grid-template-columns: minmax(0, 1fr) auto');
    expect(bloco).toContain('width: min(122px, 34vw)');
    expect(bloco).toContain('.toast { width: calc(100% - 24px)');
  });
});
