import cssParte1 from '../styles.css?raw';
import cssParte2 from '../styles2.css?raw';
const cssBruto = cssParte1 + cssParte2;
import { describe, expect, it } from 'vitest';
import { destinoParaCentrar, ladosEscondidos } from './carrossel';
import carrosselTs from './carrossel.ts?raw';
import carrosselTsx from './Carrossel.tsx?raw';

describe('carrossel de seletores', () => {
  it('centra o item ativo dentro da faixa', () => {
    // Faixa de 360px começando em x=20; item de 110px em x=300, sem rolagem.
    // Centro da faixa = 200; centro do item = 355; rolar 155 centra.
    expect(destinoParaCentrar(0, 20, 360, 300, 110, 400)).toBe(155);
  });

  it('não rola para antes do início nem além do fim', () => {
    expect(destinoParaCentrar(0, 0, 360, 10, 80, 400)).toBe(0);
    expect(destinoParaCentrar(300, 0, 360, 330, 120, 400)).toBe(400);
    // Faixa sem rolagem (tudo cabe): destino sempre 0.
    expect(destinoParaCentrar(0, 0, 720, 500, 120, -10)).toBe(0);
  });

  it('fade só aparece no lado que ainda tem item escondido', () => {
    expect(ladosEscondidos(0, 200)).toEqual({ esquerda: false, direita: true });
    expect(ladosEscondidos(100, 200)).toEqual({ esquerda: true, direita: true });
    expect(ladosEscondidos(200, 200)).toEqual({ esquerda: true, direita: false });
    expect(ladosEscondidos(0, 0)).toEqual({ esquerda: false, direita: false });
  });
});

describe('CSS do carrossel mobile', () => {
  const css = cssBruto as string;
  const bloco = css.slice(css.indexOf('Seletores em carrossel no mobile'));

  it('carrossel desliza na mão, sem snap brigando com o arrastar e itens em largura natural', () => {
    expect(bloco).toContain('overflow-x: auto');
    expect(bloco).toContain('scroll-snap-type: none');
    expect(bloco).not.toContain('scroll-snap-type: x proximity');
    expect(bloco).toContain('scroll-behavior: auto');
    expect(bloco).toContain('flex: 0 0 auto');
    expect(bloco).not.toContain('flex: 1 0 auto');
    expect(bloco).toContain('white-space: nowrap');
    expect(bloco).toContain('scrollbar-width: none');
  });

  it('vem depois das regras que espremiam os seletores', () => {
    const aperto = css.lastIndexOf('.auditoria-controles .segmentado { overflow: hidden; }');
    expect(aperto).toBeGreaterThan(-1);
    expect(css.indexOf('Seletores em carrossel no mobile')).toBeGreaterThan(aperto);
  });

  it('auditoria vence o aperto por especificidade, não só por ordem', () => {
    // Regressão 2026-12-16: ".auditoria-controles .segmentado" (2 classes)
    // vencia ".carrossel" (1 classe) e os filtros sobrepunham no celular.
    const correcao = css.slice(css.indexOf('Correção final: carrossel da auditoria'));
    expect(correcao).toContain('.auditoria-controles .segmentado.carrossel');
    expect(correcao).toContain('.auditoria-controles .segmentado.carrossel > button');
    expect(correcao).toContain('min-width: max-content');
    expect(css.indexOf('Correção final: carrossel da auditoria'))
      .toBeGreaterThan(css.lastIndexOf('.auditoria-controles .segmentado { overflow: hidden; }'));
  });

  it('sem movimento automático: nada de letreiro, loop ou cópias', () => {
    // Avaliação 2026-12-17 item 15: a faixa só anda na mão da pessoa
    // (arrastar/rolar) ou para centrar o item ativo ao selecionar.
    const fonte = (carrosselTs as string) + (carrosselTsx as string);
    expect(fonte).not.toContain('requestAnimationFrame');
    expect(fonte).not.toContain('data-carrossel-copia');
    expect(fonte).not.toContain('loop-ativo');
    expect(fonte).not.toContain('cloneElement');
    expect(fonte).toContain('prefers-reduced-motion');
    expect(bloco).toContain('@media (min-width: 761px)');
    expect(bloco).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('fade nas bordas só quando há item escondido', () => {
    expect(bloco).toContain('.carrossel.tem-mais-direita');
    expect(bloco).toContain('.carrossel.tem-mais-esquerda');
    expect(bloco).toContain('mask-image: linear-gradient');
  });
});
