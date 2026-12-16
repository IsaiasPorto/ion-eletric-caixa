import { useEffect, useRef } from 'react';

/**
 * Carrossel horizontal de seletores (mobile) em loop contínuo.
 *
 * No celular, seletores com muitos itens (navegação principal, filtros da
 * auditoria, presets dos Relatórios, dias da semana) viram uma faixa
 * deslizável em vez de espremer os botões até o texto sobrepor. O componente
 * Carrossel repete a sequência de itens (cópias aria-hidden, fora da ordem
 * de tabulação, mas clicáveis no toque) e este hook:
 * - mantém a rolagem na cópia do meio, normalizando a posição pelo tamanho
 *   de uma sequência: ao passar do fim, volta ao início sem salto visível,
 *   como letreiro/marquee infinito — sem ping-pong e sem pausa nas pontas;
 * - desliza devagar, em velocidade constante, depois de uma pausa inicial;
 * - pausa ao tocar/arrastar, passar o mouse, focar ou usar a roda, e só
 *   retoma alguns segundos depois da interação, de onde parou;
 * - rola o item `.ativo` para o centro quando a seleção muda, escolhendo a
 *   cópia mais perto da posição atual para não quebrar o loop;
 * - marca com classes quando há mais itens escondidos, para o CSS desenhar
 *   o fade discreto nas bordas (sem barra de rolagem).
 *
 * Se a sequência couber inteira na faixa, as cópias somem e não há loop.
 * A rolagem é só dentro da faixa (scrollLeft no contêiner), nunca mexe na
 * rolagem da página. No desktop e com prefers-reduced-motion não há
 * movimento automático nem cópias visíveis.
 */

/** Velocidade do letreiro: lenta o bastante para ler os rótulos passando. */
export const VELOCIDADE_CARROSSEL_PX_S = 16;
/** Tempo parado depois de selecionar/interagir antes de retomar. */
export const PAUSA_CARROSSEL_MS = 4500;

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

/**
 * Traz qualquer posição para a cópia do meio [sequencia, 2*sequencia).
 * Como as cópias são idênticas, a troca é invisível: é a emenda do loop.
 */
export function normalizarLoopCarrossel(posicao: number, sequencia: number): number {
  if (sequencia <= 0) return Math.max(0, posicao);
  const resto = ((posicao - sequencia) % sequencia + sequencia) % sequencia;
  return sequencia + resto;
}

/** Avança o letreiro um quadro, sempre no mesmo sentido, emendando no fim. */
export function avancarLoopCarrossel(
  posicao: number,
  deltaMs: number,
  sequencia: number,
  velocidadePxS: number = VELOCIDADE_CARROSSEL_PX_S,
): number {
  if (sequencia <= 0) return Math.max(0, posicao);
  if (deltaMs <= 0) return normalizarLoopCarrossel(posicao, sequencia);
  const passo = velocidadePxS * (Math.min(deltaMs, 50) / 1000);
  return normalizarLoopCarrossel(posicao + passo, sequencia);
}

/**
 * Destino para centrar o item ativo dentro do loop: pega o destino calculado
 * para uma cópia qualquer, traz para a cópia do meio e escolhe o caminho
 * mais curto a partir da posição atual, sem atravessar a emenda à toa.
 */
export function destinoLoopParaCentrar(destino: number, sequencia: number, posicaoAtual: number): number {
  if (sequencia <= 0) return Math.max(0, destino);
  const base = normalizarLoopCarrossel(destino, sequencia);
  const atual = normalizarLoopCarrossel(posicaoAtual, sequencia);
  const candidatos = [base - sequencia, base, base + sequencia];
  return candidatos.reduce((melhor, candidato) =>
    Math.abs(candidato - atual) < Math.abs(melhor - atual) ? candidato : melhor,
  );
}

export interface EstadoMovimentoCarrossel {
  mobile: boolean;
  reduzirMovimento: boolean;
  abaOculta: boolean;
  visivelNaTela: boolean;
  interagindo: boolean;
  agora: number;
  retomarEm: number;
  /** Quanto a sequência passa da largura da faixa; <= 8 significa que cabe. */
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

/** Largura de uma sequência de itens (originais + o vão até a próxima cópia). */
function medirSequencia(caixa: HTMLElement): number {
  const originais = Array.from(caixa.children).filter(
    (filho): filho is HTMLElement =>
      filho instanceof HTMLElement && !filho.hasAttribute('data-carrossel-copia'),
  );
  if (originais.length === 0) return 0;
  const primeiro = originais[0];
  const ultimo = originais[originais.length - 1];
  const estilo = window.getComputedStyle(caixa);
  const vao = Number.parseFloat(estilo.columnGap || estilo.gap || '0') || 0;
  return ultimo.offsetLeft + ultimo.offsetWidth - primeiro.offsetLeft + vao;
}

export function useCarrosselAtivo<T extends HTMLElement>(dependencia: unknown) {
  const ref = useRef<T | null>(null);
  const retomarEmRef = useRef(0);
  const posicaoRef = useRef<number | null>(null);
  const sequenciaRef = useRef(0);
  const loopRef = useRef(false);
  const tocandoRef = useRef(false);

  // Loop contínuo + fade das bordas + letreiro automático lento.
  useEffect(() => {
    const caixa = ref.current;
    if (!caixa) return;

    const mobile = window.matchMedia('(max-width: 760px)');
    const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mouseFino = window.matchMedia('(hover: hover) and (pointer: fine)');

    let mouseEmCima = false;
    let focado = false;
    let visivelNaTela = true;
    let quadro = 0;
    let ultimoInstante = 0;

    const atualizarFade = () => {
      if (loopRef.current) {
        caixa.classList.add('tem-mais-esquerda', 'tem-mais-direita');
        return;
      }
      const maxima = caixa.scrollWidth - caixa.clientWidth;
      const { esquerda, direita } = ladosEscondidos(caixa.scrollLeft, maxima);
      caixa.classList.toggle('tem-mais-esquerda', esquerda);
      caixa.classList.toggle('tem-mais-direita', direita);
    };

    const normalizar = () => {
      if (!loopRef.current || sequenciaRef.current <= 0) return;
      const normalizada = normalizarLoopCarrossel(caixa.scrollLeft, sequenciaRef.current);
      if (Math.abs(normalizada - caixa.scrollLeft) > 0.5) caixa.scrollLeft = normalizada;
      posicaoRef.current = caixa.scrollLeft;
    };

    const atualizarLoop = () => {
      const sequencia = medirSequencia(caixa);
      sequenciaRef.current = sequencia;
      const deveLoopar = mobile.matches && !reduzir.matches && sequencia > caixa.clientWidth + 8;
      const estavaLoopando = loopRef.current;
      loopRef.current = deveLoopar;
      caixa.classList.toggle('loop-ativo', deveLoopar);
      if (deveLoopar) {
        if (!estavaLoopando) {
          caixa.scrollLeft = normalizarLoopCarrossel(caixa.scrollLeft, sequencia);
          posicaoRef.current = caixa.scrollLeft;
        } else if (!tocandoRef.current) {
          normalizar();
        }
      } else if (estavaLoopando) {
        caixa.scrollLeft = 0;
        posicaoRef.current = 0;
      }
      atualizarFade();
    };

    retomarEmRef.current = Math.max(retomarEmRef.current, performance.now() + PAUSA_CARROSSEL_MS);
    atualizarLoop();
    posicaoRef.current = caixa.scrollLeft;

    const aoRolar = () => {
      if (!tocandoRef.current) normalizar();
      atualizarFade();
    };
    caixa.addEventListener('scroll', aoRolar, { passive: true });
    const observadorTamanho = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(atualizarLoop) : null;
    observadorTamanho?.observe(caixa);
    Array.from(caixa.children).forEach((filho) => {
      if (filho instanceof HTMLElement && !filho.hasAttribute('data-carrossel-copia')) {
        observadorTamanho?.observe(filho);
      }
    });
    const observadorVisibilidade =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entradas) => {
              visivelNaTela = entradas.some((entrada) => entrada.isIntersecting);
              if (visivelNaTela) {
                atualizarLoop();
                posicaoRef.current = caixa.scrollLeft;
                retomarEmRef.current = Math.max(retomarEmRef.current, performance.now() + 1200);
              }
            },
            { threshold: 0.01 },
          )
        : null;
    observadorVisibilidade?.observe(caixa);

    const pausarDepois = () => {
      normalizar();
      retomarEmRef.current = performance.now() + PAUSA_CARROSSEL_MS;
      posicaoRef.current = caixa.scrollLeft;
    };
    const comecarToque = () => {
      tocandoRef.current = true;
      posicaoRef.current = caixa.scrollLeft;
    };
    const terminarToque = () => {
      if (!tocandoRef.current) return;
      tocandoRef.current = false;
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
        atualizarLoop();
        posicaoRef.current = caixa.scrollLeft;
        retomarEmRef.current = Math.max(retomarEmRef.current, performance.now() + 1200);
      }
    };
    const aoMudarMidia = () => {
      atualizarLoop();
      posicaoRef.current = caixa.scrollLeft;
      retomarEmRef.current = Math.max(retomarEmRef.current, performance.now() + 1200);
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
      const sequencia = sequenciaRef.current;
      const pode = podeMoverCarrossel({
        mobile: mobile.matches,
        reduzirMovimento: reduzir.matches,
        abaOculta: document.hidden,
        visivelNaTela,
        interagindo: tocandoRef.current || mouseEmCima || focado,
        agora,
        retomarEm: retomarEmRef.current,
        rolagemMaxima: loopRef.current ? sequencia - caixa.clientWidth : 0,
      });
      if (pode && ultimoInstante > 0) {
        const posicaoAtual = posicaoRef.current ?? caixa.scrollLeft;
        const base = Math.abs(caixa.scrollLeft - posicaoAtual) > 2 ? caixa.scrollLeft : posicaoAtual;
        const proxima = avancarLoopCarrossel(base, agora - ultimoInstante, sequencia);
        posicaoRef.current = proxima;
        caixa.scrollLeft = proxima;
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

  // Item selecionado sempre visível e centrado; o letreiro espera antes de andar.
  useEffect(() => {
    const caixa = ref.current;
    if (!caixa || caixa.clientWidth === 0) return;
    const ativos = Array.from(caixa.querySelectorAll<HTMLElement>('.ativo'));
    if (ativos.length === 0) return;
    const sequencia = medirSequencia(caixa);
    sequenciaRef.current = sequencia;
    const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mobile = window.matchMedia('(max-width: 760px)').matches;
    const loop = mobile && !reduzir && sequencia > caixa.clientWidth + 8;
    loopRef.current = loop;
    caixa.classList.toggle('loop-ativo', loop);

    const caixaRect = caixa.getBoundingClientRect();
    let destino: number;
    if (loop) {
      const atual = normalizarLoopCarrossel(caixa.scrollLeft, sequencia);
      destino = ativos
        .map((ativo) => {
          const ativoRect = ativo.getBoundingClientRect();
          const bruto = caixa.scrollLeft + (ativoRect.left - caixaRect.left) - (caixa.clientWidth - ativoRect.width) / 2;
          return destinoLoopParaCentrar(bruto, sequencia, atual);
        })
        .reduce((melhor, candidato) =>
          Math.abs(candidato - atual) < Math.abs(melhor - atual) ? candidato : melhor,
        );
    } else {
      const ativo = ativos.find((item) => !item.hasAttribute('data-carrossel-copia')) ?? ativos[0];
      const ativoRect = ativo.getBoundingClientRect();
      const maxima = caixa.scrollWidth - caixa.clientWidth;
      destino = destinoParaCentrar(
        caixa.scrollLeft,
        caixaRect.left,
        caixa.clientWidth,
        ativoRect.left,
        ativoRect.width,
        maxima,
      );
    }
    caixa.scrollTo({ left: destino, behavior: reduzir ? 'auto' : 'smooth' });
    posicaoRef.current = destino;
    retomarEmRef.current = performance.now() + PAUSA_CARROSSEL_MS;
  }, [dependencia]);

  return ref;
}
