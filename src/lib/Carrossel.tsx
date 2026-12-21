import type { ReactNode } from 'react';
import { useCarrosselAtivo } from './carrossel';

/**
 * Faixa de seletores com rolagem manual (mobile).
 *
 * Sem letreiro automático e sem cópias dos itens: a faixa só anda quando a
 * pessoa arrasta/rola, ou para centrar o item ativo quando a seleção muda
 * (ver useCarrosselAtivo). No desktop os itens cabem e nada rola.
 */
export function Carrossel({
  as: Tag = 'div',
  className,
  ariaLabel,
  dependencia,
  children,
}: {
  as?: 'div' | 'nav' | 'section';
  className: string;
  ariaLabel: string;
  dependencia: unknown;
  children: ReactNode;
}) {
  const ref = useCarrosselAtivo<HTMLElement>(dependencia);
  return (
    <Tag ref={ref as never} className={`${className} carrossel`} aria-label={ariaLabel}>
      {children}
    </Tag>
  );
}
