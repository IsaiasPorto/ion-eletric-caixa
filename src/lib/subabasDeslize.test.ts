import cssParte2 from '../styles2.css?raw';
import app from '../App.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('alternância Caixa / Caixa físico desliza', () => {
  const css = cssParte2 as string;
  const bloco = css.slice(css.indexOf('Alternância Caixa / Caixa físico'));

  it('cápsula desliza com transform e transição contínua', () => {
    expect(bloco).toContain('.subabas-capsula');
    expect(bloco).toContain('transition: transform .38s');
    expect(bloco).toContain('.subabas-caixa[data-visao="fisico"] .subabas-capsula { transform: translateX(100%); }');
    expect(bloco).toContain('grid-template-columns: 1fr 1fr');
  });

  it('botão ativo não pinta fundo próprio (quem pinta é a cápsula)', () => {
    expect(bloco).toContain('.subabas-caixa button.ativo');
    expect(bloco).toContain('background: transparent');
  });

  it('conteúdo troca com fade e respeita movimento reduzido', () => {
    expect(bloco).toContain('@keyframes subaba-fade');
    expect(bloco).toContain('@media (prefers-reduced-motion: reduce)');
    expect(bloco).toContain('.subabas-capsula { transition: none; }');
    expect(app as string).toContain('data-visao={visaoCaixa}');
    expect(app as string).toContain('className="subabas-capsula"');
    expect(app as string).toContain('className="subaba-conteudo"');
  });

  it('aviso de lançamentos antigos sem detalhamento saiu da tela', async () => {
    const caixaFisico = (await import('../CaixaFisico.tsx?raw')).default as string;
    expect(caixaFisico).not.toContain('lançamento(s) antigo(s) em dinheiro sem detalhamento');
  });
});
