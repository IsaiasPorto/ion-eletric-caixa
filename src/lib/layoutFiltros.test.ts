import cssParte1 from '../styles.css?raw';
import cssParte2 from '../styles2.css?raw';
const cssBruto = cssParte1 + cssParte2;
import { describe, expect, it } from 'vitest';

describe('filtros sem vazamento do cartão', () => {
  const css = cssBruto as string;
  const bloco = css.slice(css.indexOf('Filtros sem vazamento do cartão'));

  it('grade dos Relatórios usa mínimos que cabem no desktop comum', () => {
    expect(bloco).toContain('minmax(300px, 1.35fr)');
    expect(bloco).toContain('repeat(3, minmax(128px, .75fr))');
    expect(bloco).toContain('minmax(112px, auto)');
    expect(bloco).not.toContain('minmax(360px, 1.5fr)');
    expect(bloco).toContain('.bi-atualizar');
    expect(bloco).toContain('width: 100%');
  });

  it('antes de apertar, presets sobem e Atualizar fica dentro do cartão', () => {
    expect(bloco).toContain('@media (max-width: 1320px) and (min-width: 761px)');
    expect(bloco).toContain('.bi-filtros .bi-presets { grid-column: 1 / -1; }');
    expect(bloco).toContain('@media (max-width: 980px) and (min-width: 761px)');
    expect(bloco).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))');
  });

  it('Personalizado no mobile é uma coluna só, sem herdar a grade do desktop', () => {
    const mobile = css.slice(css.indexOf('Relatórios Personalizado no mobile'));
    expect(mobile).toContain('.bi-filtros.personalizado');
    expect(mobile).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(mobile).toContain('grid-column: 1 / -1');
    expect(mobile).toContain('.bi-filtros.personalizado .bi-atualizar');
    expect(mobile).toContain('justify-self: stretch');
    // A correção precisa vir depois da grade desktop de 7 colunas.
    expect(css.indexOf('Relatórios Personalizado no mobile'))
      .toBeGreaterThan(css.indexOf('.bi-filtros.personalizado {\n  grid-template-columns:'));
  });

  it('Busca/Agrupado/Configurações também podem encolher sem vazar', () => {
    expect(bloco).toContain('.filtros { grid-template-columns: repeat(4, minmax(0, 1fr)); }');
    expect(bloco).toContain('.campo-com-botao input { flex: 1 1 0; min-width: 0; }');
    expect(bloco).toContain('.usuario-linha > *');
    expect(bloco).toContain('.solicitacao-linha > *');
  });
});
