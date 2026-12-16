import cssBruto from '../styles.css?raw';
import { describe, expect, it } from 'vitest';
import { avancarCarrossel, destinoParaCentrar, ladosEscondidos, podeMoverCarrossel } from './carrossel';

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

  it('vitrine avança devagar e inverte nas bordas', () => {
    // 16px/s: em 1s anda 16px; quadros longos são limitados a 50ms.
    expect(avancarCarrossel(0, 1, 1000, 200).posicao).toBeCloseTo(0.8);
    expect(avancarCarrossel(100, 1, 50, 200)).toEqual({ posicao: 100.8, direcao: 1, chegouBorda: false });
    expect(avancarCarrossel(199.9, 1, 50, 200)).toEqual({ posicao: 200, direcao: -1, chegouBorda: true });
    expect(avancarCarrossel(0.1, -1, 50, 200)).toEqual({ posicao: 0, direcao: 1, chegouBorda: true });
    expect(avancarCarrossel(0, 1, 50, 0)).toEqual({ posicao: 0, direcao: 1, chegouBorda: false });
  });

  it('só move no mobile, visível, sem interação e depois da pausa', () => {
    const base = {
      mobile: true,
      reduzirMovimento: false,
      abaOculta: false,
      visivelNaTela: true,
      interagindo: false,
      agora: 10_000,
      retomarEm: 9_000,
      rolagemMaxima: 200,
    };
    expect(podeMoverCarrossel(base)).toBe(true);
    expect(podeMoverCarrossel({ ...base, mobile: false })).toBe(false);
    expect(podeMoverCarrossel({ ...base, reduzirMovimento: true })).toBe(false);
    expect(podeMoverCarrossel({ ...base, abaOculta: true })).toBe(false);
    expect(podeMoverCarrossel({ ...base, visivelNaTela: false })).toBe(false);
    expect(podeMoverCarrossel({ ...base, interagindo: true })).toBe(false);
    expect(podeMoverCarrossel({ ...base, retomarEm: 11_000 })).toBe(false);
    expect(podeMoverCarrossel({ ...base, rolagemMaxima: 0 })).toBe(false);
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

  it('carrossel desliza sem snap brigando com a vitrine e itens em largura natural', () => {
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

  it('fade nas bordas só quando há item escondido', () => {
    expect(bloco).toContain('.carrossel.tem-mais-direita');
    expect(bloco).toContain('.carrossel.tem-mais-esquerda');
    expect(bloco).toContain('mask-image: linear-gradient');
  });
});
