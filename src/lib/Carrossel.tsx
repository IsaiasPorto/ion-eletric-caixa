import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { useCarrosselAtivo } from './carrossel';

/**
 * Faixa de seletores em loop contínuo (mobile).
 *
 * Renderiza a sequência de itens três vezes: os originais e duas cópias.
 * As cópias ficam escondidas no desktop, com prefers-reduced-motion e
 * quando a sequência cabe inteira na faixa; no mobile com loop ativo elas
 * emendam o fim no início sem salto, como letreiro infinito. Cópias são
 * aria-hidden e fora da ordem de tabulação, mas continuam clicáveis no
 * toque, e o item selecionado aparece destacado em todas as cópias.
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
  const itens = Children.toArray(children);
  const copias = [1, 2].flatMap((volta) =>
    itens.map((item, indice) =>
      isValidElement(item)
        ? cloneElement(item as ReactElement<Record<string, unknown>>, {
            key: `copia-${volta}-${item.key ?? indice}`,
            'aria-hidden': true,
            tabIndex: -1,
            'data-carrossel-copia': volta,
          })
        : item,
    ),
  );
  return (
    <Tag ref={ref as never} className={`${className} carrossel`} aria-label={ariaLabel}>
      {itens}
      {copias}
    </Tag>
  );
}
