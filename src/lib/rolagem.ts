// Rolagem no computador (2026-12-18): o Isa relatou que, ao rolar no PC
// editando, "às vezes a tela não sobe". Reproduzido em Chromium com o CSS
// real do site, três causas se somavam:
// 1) html { scroll-behavior: smooth } global: toda rolagem programática
//    (foco ao abrir edição, scrollIntoView) virava animação; a rodinha
//    durante a animação era ignorada e a página seguia para o destino.
//    Corrigido no CSS (auto); quem quer suavidade pede behavior:'smooth'.
// 2) Rodinha sobre campo number/date/month focado não rola a página
//    (o navegador prende o gesto no campo). Aqui o gesto volta a rolar.
// 3) Modal aberto não travava o fundo: a rodinha rolava a página atrás
//    do modal em vez do conteúdo dele. Trava com contagem (modal dentro
//    de modal, ex.: comprovante dentro de editar lançamento).

import { useEffect } from 'react';

let travas = 0;
let overflowAnterior = '';
let overflowHtmlAnterior = '';

/** Trava a rolagem da página atrás do modal; devolve a função de soltar. */
export function travarRolagemFundo(): () => void {
  if (travas === 0) {
    // Travar só o body não basta: quem rola é o elemento raiz, e a
    // rodinha continuava movendo a página atrás do modal (testado em
    // Chromium). Trava os dois e restaura os dois.
    overflowAnterior = document.body.style.overflow;
    overflowHtmlAnterior = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  travas += 1;
  let liberado = false;
  return () => {
    if (liberado) return;
    liberado = true;
    travas = Math.max(0, travas - 1);
    if (travas === 0) {
      document.body.style.overflow = overflowAnterior;
      document.documentElement.style.overflow = overflowHtmlAnterior;
    }
  };
}

/** Enquanto o componente (modal) estiver montado, o fundo não rola. */
export function useTravarRolagemFundo(): void {
  useEffect(() => travarRolagemFundo(), []);
}

const TIPOS_QUE_PREDEM_RODINHA = new Set(['number', 'date', 'month', 'time', 'week']);

/** Campo que, focado, engole a rodinha do mouse em vez de rolar a página. */
export function campoPrendeRodinha(alvo: EventTarget | null): alvo is HTMLInputElement {
  return alvo instanceof HTMLInputElement && TIPOS_QUE_PREDEM_RODINHA.has(alvo.type);
}

/** Converte o delta da rodinha para pixels (linha/página viram px). */
export function deslocamentoRodinha(deltaY: number, deltaMode: number, alturaJanela: number): number {
  if (deltaMode === 1) return deltaY * 33;
  if (deltaMode === 2) return deltaY * alturaJanela;
  return deltaY;
}

/**
 * Rodinha sobre campo number/date/month focado rola a página (ou o modal
 * onde o campo está) em vez de ficar presa no campo / mexer no valor.
 * O campo perde o foco, como aconteceria ao clicar fora para rolar.
 */
export function instalarRodinhaLivre(): () => void {
  const aoRodar = (ev: WheelEvent) => {
    const campo = ev.target;
    if (!campoPrendeRodinha(campo)) return;
    if (document.activeElement !== campo || ev.deltaY === 0) return;
    ev.preventDefault();
    const deslocamento = deslocamentoRodinha(ev.deltaY, ev.deltaMode, window.innerHeight);
    const modal = campo.closest('.modal');
    campo.blur();
    if (modal instanceof HTMLElement) {
      modal.scrollBy({ top: deslocamento, behavior: 'instant' as ScrollBehavior });
    } else {
      window.scrollBy({ top: deslocamento, behavior: 'instant' as ScrollBehavior });
    }
  };
  document.addEventListener('wheel', aoRodar, { passive: false });
  return () => document.removeEventListener('wheel', aoRodar);
}

/** Liga a rodinha livre enquanto o app estiver montado. */
export function useRodinhaLivre(): void {
  useEffect(() => instalarRodinhaLivre(), []);
}
