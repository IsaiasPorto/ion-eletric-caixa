import { useEffect, useRef } from 'react';

/**
 * Faixa horizontal de seletores (mobile) com movimento só manual.
 *
 * No celular, seletores com muitos itens (navegação principal, filtros do
 * histórico, presets dos Relatórios, dias da semana) viram uma faixa
 * deslizável em vez de espremer os botões até o texto sobrepor. A faixa
 * NÃO anda sozinha (sem letreiro/marquee, sem loop e sem cópias dos
 * itens — avaliação 2026-12-17, item 15): ela só se move quando a pessoa
 * arrasta/rola, ou para centrar o item `.ativo` quando a seleção muda.
 * Classes de fade nas bordas indicam quando há item escondido de cada
 * lado (sem barra de rolagem). A rolagem é só dentro da faixa
 * (scrollLeft no contêiner), nunca mexe na rolagem da página, e com
 * prefers-reduced-motion o centramento é instantâneo, sem deslize.
 */

export function destinoParaCentrar(
  rolagemAtual: number,
  esquerdaCaixa: number,
  larguraCaixa: number,
  esquerdaItem: number,
  larguraItem: number,
  rolagemMaxima: number,
): number {
  const destino = rolagemAtual + (esquerdaItem - esquerdaCaixa) - (larguraCaixa - larguraItem) / 2;
  return Math.min(Math.max(0, destino), Math.max(0, rolagemMaxima));
}

export function ladosEscondidos(rolagem: number, rolagemMaxima: number): { esquerda: boolean; direita: boolean } {
  return {
    esquerda: rolagem > 4,
    direita: rolagem < rolagemMaxima - 4,
  };
}

export function useCarrosselAtivo<T extends HTMLElement>(dependencia: unknown) {
  const ref = useRef<T | null>(null);

  // Fade das bordas conforme a posição manual da rolagem.
  useEffect(() => {
    const caixa = ref.current;
    if (!caixa) return;
    const atualizarFade = () => {
      const maxima = caixa.scrollWidth - caixa.clientWidth;
      const { esquerda, direita } = ladosEscondidos(caixa.scrollLeft, maxima);
      caixa.classList.toggle('tem-mais-esquerda', esquerda);
      caixa.classList.toggle('tem-mais-direita', direita);
    };
    atualizarFade();
    caixa.addEventListener('scroll', atualizarFade, { passive: true });
    const observador = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(atualizarFade) : null;
    observador?.observe(caixa);
    Array.from(caixa.children).forEach((filho) => {
      if (filho instanceof HTMLElement) observador?.observe(filho);
    });
    return () => {
      caixa.removeEventListener('scroll', atualizarFade);
      observador?.disconnect();
    };
  }, []);

  // Item selecionado sempre visível e centrado quando a seleção muda.
  // É o único movimento que a faixa faz por conta própria, e só em
  // resposta direta à escolha da pessoa.
  useEffect(() => {
    const caixa = ref.current;
    if (!caixa || caixa.clientWidth === 0) return;
    const ativo = caixa.querySelector<HTMLElement>('.ativo');
    if (!ativo) return;
    const caixaRect = caixa.getBoundingClientRect();
    const ativoRect = ativo.getBoundingClientRect();
    const maxima = caixa.scrollWidth - caixa.clientWidth;
    if (maxima <= 0) return;
    const destino = destinoParaCentrar(
      caixa.scrollLeft,
      caixaRect.left,
      caixa.clientWidth,
      ativoRect.left,
      ativoRect.width,
      maxima,
    );
    const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    caixa.scrollTo({ left: destino, behavior: reduzir ? 'auto' : 'smooth' });
  }, [dependencia]);

  return ref;
}
