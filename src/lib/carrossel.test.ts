import cssBruto from '../styles.css?raw';
import { describe, expect, it } from 'vitest';
import {
  avancarLoopCarrossel,
  destinoLoopParaCentrar,
  destinoParaCentrar,
  ladosEscondidos,
  normalizarLoopCarrossel,
  podeMoverCarrossel,
} from './carrossel';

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

  it('letreiro avança devagar sempre no mesmo sentido e emenda no fim', () => {
    // Sequência de 500px, cópia do meio em [500, 1000). 16px/s, quadro
    // limitado a 50ms: cada passo anda 0,8px, sem inverter nunca.
    expect(avancarLoopCarrossel(500, 1000, 500)).toBeCloseTo(500.8);
    expect(avancarLoopCarrossel(700, 50, 500)).toBeCloseTo(700.8);
    // Perto do fim da cópia do meio, emenda direto para o início dela:
    // 999,9 + 0,8 passa de 1000 e volta para 500,7 (mesma imagem, sem salto).
    expect(avancarLoopCarrossel(999.9, 50, 500)).toBeCloseTo(500.7);
    expect(avancarLoopCarrossel(500, 50, 0)).toBe(500);
  });

  it('normalização traz qualquer posição para a cópia do meio', () => {
    expect(normalizarLoopCarrossel(0, 500)).toBe(500);
    expect(normalizarLoopCarrossel(250, 500)).toBe(750);
    expect(normalizarLoopCarrossel(750, 500)).toBe(750);
    expect(normalizarLoopCarrossel(1250, 500)).toBe(750);
    expect(normalizarLoopCarrossel(-100, 500)).toBe(900);
    expect(normalizarLoopCarrossel(10, 0)).toBe(10);
  });

  it('centrar no loop escolhe a cópia mais perto da posição atual', () => {
    // Destino 620 na cópia do meio, posição 700: fica em 620.
    expect(destinoLoopParaCentrar(620, 500, 700)).toBe(620);
    // Destino 980 com posição 520: a cópia anterior (480) está mais perto
    // do que andar a faixa inteira até 980.
    expect(destinoLoopParaCentrar(980, 500, 520)).toBe(480);
    // Destino calculado numa cópia qualquer é normalizado antes.
    expect(destinoLoopParaCentrar(120, 500, 700)).toBe(620);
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

  it('carrossel desliza sem snap brigando com o letreiro e itens em largura natural', () => {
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

  it('cópias do loop só aparecem no mobile com loop ativo', () => {
    expect(bloco).toContain('.carrossel > [data-carrossel-copia] { display: none; }');
    expect(bloco).toContain('.carrossel.loop-ativo > [data-carrossel-copia] { display: block; }');
    expect(bloco).toContain('@media (min-width: 761px)');
    expect(bloco).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('fade nas bordas só quando há item escondido', () => {
    expect(bloco).toContain('.carrossel.tem-mais-direita');
    expect(bloco).toContain('.carrossel.tem-mais-esquerda');
    expect(bloco).toContain('mask-image: linear-gradient');
  });
});
