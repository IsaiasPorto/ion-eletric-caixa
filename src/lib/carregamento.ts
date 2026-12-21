/**
 * Carregamento resiliente da tela principal.
 *
 * Lição de 2026-12-17: uma chamada secundária (valores anteriores) falhava
 * com "permission denied" para aparelho aprovado e, como tudo estava num
 * Promise.all só, o Caixa inteiro mostrava erro e não carregava nada.
 * Aqui o essencial (totais e lançamentos do dia) decide o erro da tela;
 * o secundário (cadastros, fechamentos, metas, valores anteriores) falha
 * sozinho, mantém o que já estava na tela e vira aviso específico.
 */
export interface ResultadoCarga<T> {
  valor: T | null;
  erro: unknown | null;
}

export async function tentarCarregar<T>(promessa: Promise<T>): Promise<ResultadoCarga<T>> {
  try {
    return { valor: await promessa, erro: null };
  } catch (erro) {
    return { valor: null, erro };
  }
}

/** Primeiro erro de uma lista de cargas secundárias, para aviso único. */
export function primeiroErro(...resultados: ResultadoCarga<unknown>[]): unknown | null {
  for (const r of resultados) if (r.erro) return r.erro;
  return null;
}
