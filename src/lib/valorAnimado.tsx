import { useEffect, useRef, useState } from 'react';
import { formatarBRL } from './caixa';

// Contagem animada discreta para valores que mudam ao trocar dia/período:
// o número desliza do valor anterior ao novo em ~420ms, sem piscar, sem
// zerar e sem atrasar a leitura (o valor final fica no aria-label).
// Primeira exibição e prefers-reduced-motion mostram o valor direto.
export function useValorAnimado(valor: number, duracao = 420): number {
  const [exibido, setExibido] = useState(valor);
  const exibidoRef = useRef(valor);
  const quadroRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const de = exibidoRef.current;
    if (de === valor) return;
    const reduzido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduzido || document.visibilityState !== 'visible') {
      exibidoRef.current = valor;
      setExibido(valor);
      return;
    }
    const inicio = performance.now();
    const passo = (agora: number) => {
      const t = Math.min(1, (agora - inicio) / duracao);
      const suave = 1 - Math.pow(1 - t, 3);
      const atual = de + (valor - de) * suave;
      exibidoRef.current = atual;
      setExibido(atual);
      if (t < 1) quadroRef.current = requestAnimationFrame(passo);
    };
    quadroRef.current = requestAnimationFrame(passo);
    return () => { if (quadroRef.current) cancelAnimationFrame(quadroRef.current); };
  }, [valor, duracao]);

  return exibido;
}

export function ValorAnimado({ valor, formatar }: { valor: number; formatar: (v: number) => string }) {
  const exibido = useValorAnimado(valor);
  return (
    <span className="valor-animado" aria-label={formatar(valor)}>
      <span aria-hidden="true">{formatar(exibido)}</span>
    </span>
  );
}

export function ValorBRL({ valor }: { valor: number }) {
  return <ValorAnimado valor={valor} formatar={formatarBRL} />;
}

export function ValorInteiro({ valor }: { valor: number }) {
  return <ValorAnimado valor={valor} formatar={(v) => String(Math.round(v))} />;
}

export function ValorPercentual({ valor, casas = 1 }: { valor: number; casas?: number }) {
  return (
    <ValorAnimado
      valor={valor}
      formatar={(v) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`}
    />
  );
}
