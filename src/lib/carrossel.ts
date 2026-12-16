import { useEffect, useRef } from 'react';

/**
 * Carrossel horizontal de seletores (mobile).
 *
 * No celular, seletores com muitos itens (navegação principal, filtros da
 * auditoria, presets dos Relatórios, dias da semana) viram uma faixa
 * deslizável em vez de espremer os botões até o texto sobrepor. Este hook:
 * - rola suavemente o item `.ativo` para o centro da faixa quando a
 *   seleção muda ou o seletor aparece;
 * - depois de uma pausa, desliza a faixa bem devagar, como vitrine,
 *   indo e voltando entre as bordas;
 * - pausa ao tocar/arrastar, passar o mouse, focar ou usar a roda, e só
 *   retoma alguns segundos depois da interação;
 * - marca com classes quando há mais itens escondidos à esquerda/direita,
 *   para o CSS desenhar o fade discreto nas bordas (sem barra de rolagem).
 *
 * A rolagem é só dentro da faixa (scrollLeft/scrollTo no contêiner), nunca
 * mexe na rolagem da página. No desktop e com prefers-reduced-motion não
 * há movimento automático.
 */

/** Velocidade da vitrine: lenta o bastante para ler os rótulos passando. */
export const VELOCIDADE_CARROSSEL_PX_S = 16;
/** Tempo parado depois de selecionar/interagir antes de retomar. */
export const PAUSA_CARROSSEL_MS = 4500;
/** Tempo parado em cada borda antes de voltar. */
export const PAUSA_BORDA_CARROSSEL_MS = 2600;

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

export interface PassoCarrossel {
  posicao: number;
  direcao: 1 | -1;
  chegouBorda: boolean;
}

/** Avança a vitrine um quadro; nas bordas inverte o sentido (vai e volta). */
export function avancarCarrossel(
  posicao: number,
  direcao: 1 | -1,
  deltaMs: number,
  rolagemMaxima: number,
  velocidadePxS: number = VELOCIDADE_CARROSSEL_PX_S,
): PassoCarrossel {
  const maxima = Math.max(0, rolagemMaxima);
  if (maxima === 0 || deltaMs <= 0) {
    return { posicao: Math.min(Math.max(0, posicao), maxima), direcao, chegouBorda: false };
  }
  const bruta = posicao + direcao * velocidadePxS * (Math.min(deltaMs, 50) / 1000);
  if (bruta >= maxima) return { posicao: maxima, direcao: -1, chegouBorda: direcao > 0 };
  if (bruta <= 0) return { posicao: 0, direcao: 1, chegouBorda: direcao < 0 };
  return { posicao: bruta, direcao, chegouBorda: false };
}

export interface EstadoMovimentoCarrossel {
  mobile: boolean;
  reduzirMovimento: boolean;
  abaOculta: boolean;
  visivelNaTela: boolean;
  interagindo: boolean;
  agora: number;
  retomarEm: number;
  rolagemMaxima: number;
}

export function podeMoverCarrossel(estado: EstadoMovimentoCarrossel): boolean {
  return (
    estado.mobile &&
    !estado.reduzirMovimento &&
    !estado.abaOculta &&
    estado.visivelNaTela &&
    !estado.interagindo &&
    estado.agora >= estado.retomarEm &&
    estado.rolagemMaxima > 8
  );
}

function atualizarFade(caixa: HTMLElement) {
  const maxima = caixa.scrollWidth - caixa.clientWidth;
  const { esquerda, direita } = ladosEscondidos(caixa.scrollLeft, maxima);
  caixa.classList.toggle('tem-mais-esquerda', esquerda);
  caixa.classList.toggle('tem-mais-direita', direita);
}

export function useCarrosselAtivo<T extends HTMLElement>(dependencia: unknown) {
  const ref = useRef<T | null>(null);
  const retomarEmRef = useRef(0);
  const direcaoRef = useRef<1 | -1>(1);
  const posicaoRef = useRef<number | null>(null);

  // Fade das bordas + vitrine automática lenta.
  useEffect(() => {
    const caixa = ref.current;
    if (!caixa) return;

    const mobile = window.matchMedia('(max-width: 760px)');
    const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mouseFino = window.matchMedia('(hover: hover) and (pointer: fine)');

    let tocando = false;
    let mouseEmCima = false;
    let focado = false;
    let visivelNaTela = true;
    let quadro = 0;
    let ultimoInstante = 0;

    // Começa parado: o item ativo aparece centrado antes de a vitrine andar.
    retomarEmRef.current = Math.max(retomarEmRef.current, performance.now() + PAUSA_CARROSSEL_MS);
    posicaoRef.current = caixa.scrollLeft;

    const aoRolar = () => atualizarFade(caixa);
    aoRolar();
    caixa.addEventListener('scroll', aoRolar, { passive: true });
    const observadorTamanho = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(aoRolar) : null;
    observadorTamanho?.observe(caixa);
    const observadorVisibilidade =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entradas) => {
              visivelNaTela = entradas.some((entrada) => entrada.isIntersecting);
              if (visivelNaTela) {
                posicaoRef.current = caixa.scrollLeft;
                retomarEmRef.current = Math.max(retomarEmRef.current, performance.now() + 1200);
              }
            },
            { threshold: 0.01 },
          )
        : null;
    observadorVisibilidade?.observe(caixa);

    const pausarDepois = () => {
      retomarEmRef.current = performance.now() + PAUSA_CARROSSEL_MS;
      posicaoRef.current = caixa.scrollLeft;
    };
    const comecarToque = () => {
      tocando = true;
      posicaoRef.current = caixa.scrollLeft;
    };
    const terminarToque = () => {
      if (!tocando) return;
      tocando = false;
      pausarDepois();
    };
    const mouseEntrou = () => {
      if (mouseFino.matches) mouseEmCima = true;
    };
    const mouseSaiu = () => {
      if (!mouseEmCima) return;
      mouseEmCima = false;
      pausarDepois();
    };
    const focoEntrou = (evento: FocusEvent) => {
      // Só pausa por foco de teclado (:focus-visible). O foco que fica no
      // botão depois de um toque/clique não pode travar a vitrine para sempre.
      const alvo = evento.target;
      focado = alvo instanceof HTMLElement && alvo.matches(':focus-visible');
    };
    const focoSaiu = (evento: FocusEvent) => {
      if (evento.relatedTarget instanceof Node && caixa.contains(evento.relatedTarget)) return;
      focado = false;
      pausarDepois();
    };
    const aoUsarRoda = () => pausarDepois();
    const aoTeclar = () => pausarDepois();
    const aoMudarVisibilidade = () => {
      if (!document.hidden) {
        posicaoRef.current = caixa.scrollLeft;
        retomarEmRef.current = Math.max(retomarEmRef.current, performance.now() + 1200);
      }
    };
    const aoMudarMidia = () => {
      posicaoRef.current = caixa.scrollLeft;
      retomarEmRef.current = Math.max(retomarEmRef.current, performance.now() + 1200);
      atualizarFade(caixa);
    };

    caixa.addEventListener('pointerdown', comecarToque, { passive: true });
    window.addEventListener('pointerup', terminarToque, { passive: true });
    window.addEventListener('pointercancel', terminarToque, { passive: true });
    caixa.addEventListener('touchstart', comecarToque, { passive: true });
    caixa.addEventListener('touchend', terminarToque, { passive: true });
    caixa.addEventListener('touchcancel', terminarToque, { passive: true });
    caixa.addEventListener('mouseenter', mouseEntrou);
    caixa.addEventListener('mouseleave', mouseSaiu);
    caixa.addEventListener('focusin', focoEntrou);
    caixa.addEventListener('focusout', focoSaiu);
    caixa.addEventListener('wheel', aoUsarRoda, { passive: true });
    caixa.addEventListener('keydown', aoTeclar);
    document.addEventListener('visibilitychange', aoMudarVisibilidade);
    mobile.addEventListener?.('change', aoMudarMidia);
    reduzir.addEventListener?.('change', aoMudarMidia);

    const mover = (agora: number) => {
      const maxima = caixa.scrollWidth - caixa.clientWidth;
      const pode = podeMoverCarrossel({
        mobile: mobile.matches,
        reduzirMovimento: reduzir.matches,
        abaOculta: document.hidden,
        visivelNaTela,
        interagindo: tocando || mouseEmCima || focado,
        agora,
        retomarEm: retomarEmRef.current,
        rolagemMaxima: maxima,
      });
      if (pode && ultimoInstante > 0) {
        // Se a rolagem manual mudou a faixa, parte de onde o usuário deixou.
        const posicaoAtual = posicaoRef.current ?? caixa.scrollLeft;
        const base = Math.abs(caixa.scrollLeft - posicaoAtual) > 2 ? caixa.scrollLeft : posicaoAtual;
        const passo = avancarCarrossel(base, direcaoRef.current, agora - ultimoInstante, maxima);
        posicaoRef.current = passo.posicao;
        direcaoRef.current = passo.direcao;
        caixa.scrollLeft = passo.posicao;
        if (passo.chegouBorda) retomarEmRef.current = agora + PAUSA_BORDA_CARROSSEL_MS;
      } else {
        posicaoRef.current = caixa.scrollLeft;
      }
      ultimoInstante = agora;
      quadro = window.requestAnimationFrame(mover);
    };
    quadro = window.requestAnimationFrame(mover);

    return () => {
      window.cancelAnimationFrame(quadro);
      caixa.removeEventListener('scroll', aoRolar);
      observadorTamanho?.disconnect();
      observadorVisibilidade?.disconnect();
      caixa.removeEventListener('pointerdown', comecarToque);
      window.removeEventListener('pointerup', terminarToque);
      window.removeEventListener('pointercancel', terminarToque);
      caixa.removeEventListener('touchstart', comecarToque);
      caixa.removeEventListener('touchend', terminarToque);
      caixa.removeEventListener('touchcancel', terminarToque);
      caixa.removeEventListener('mouseenter', mouseEntrou);
      caixa.removeEventListener('mouseleave', mouseSaiu);
      caixa.removeEventListener('focusin', focoEntrou);
      caixa.removeEventListener('focusout', focoSaiu);
      caixa.removeEventListener('wheel', aoUsarRoda);
      caixa.removeEventListener('keydown', aoTeclar);
      document.removeEventListener('visibilitychange', aoMudarVisibilidade);
      mobile.removeEventListener?.('change', aoMudarMidia);
      reduzir.removeEventListener?.('change', aoMudarMidia);
    };
  }, []);

  // Item selecionado sempre visível e centrado; a vitrine espera antes de andar.
  useEffect(() => {
    const caixa = ref.current;
    if (!caixa || caixa.clientWidth === 0) return;
    const ativo = caixa.querySelector<HTMLElement>('.ativo');
    if (!ativo) return;
    const caixaRect = caixa.getBoundingClientRect();
    const ativoRect = ativo.getBoundingClientRect();
    const maxima = caixa.scrollWidth - caixa.clientWidth;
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
    posicaoRef.current = destino;
    direcaoRef.current = destino >= maxima - 4 && maxima > 8 ? -1 : 1;
    retomarEmRef.current = performance.now() + PAUSA_CARROSSEL_MS;
    atualizarFade(caixa);
  }, [dependencia]);

  return ref;
}
