// O PostgREST pode limitar a resposta a menos linhas que o range solicitado.
// Avançar pelo tamanho recebido, com ordem estável definida pelo chamador,
// evita perder registros (inclusive em servidores com max_rows < 1000).
type Pagina<T> = { data: T[] | null; error: unknown; count?: number | null };
export async function carregarTodasPaginas<T>(
  buscar: (inicio: number, fim: number) => PromiseLike<Pagina<T>>,
  tamanho = 500,
  maximo = 200_000,
): Promise<T[]> {
  if (!Number.isSafeInteger(tamanho) || tamanho < 1 || !Number.isSafeInteger(maximo) || maximo < 1) {
    throw new Error('Limite de paginação inválido.');
  }
  const registros: T[] = [];
  let totalEsperado: number | null = null;
  while (true) {
    const { data, error, count } = await buscar(registros.length, registros.length + tamanho - 1);
    if (error) throw error;
    if (count != null) {
      if (totalEsperado != null && count !== totalEsperado) {
        throw new Error('Os registros mudaram durante o carregamento. Atualize para obter os totais completos.');
      }
      totalEsperado = count;
    }
    if (!data?.length) {
      if (totalEsperado != null && registros.length < totalEsperado) {
        throw new Error('Os registros mudaram durante o carregamento. Atualize para obter os totais completos.');
      }
      return registros;
    }
    if (registros.length + data.length > maximo) {
      throw new Error('Muitos registros para carregar. Reduza o período ou consulte o administrador.');
    }
    registros.push(...data);
    if (count != null && registros.length >= count) return registros;
  }
}

// UPDATE/DELETE sem RETURNING pode devolver sucesso com zero linhas (RLS,
// registro apagado em outro aparelho). Confirma a linha antes do aviso de OK.
export function confirmarMutacao(resultado: { error: unknown; data: unknown }): void {
  if (resultado.error) throw resultado.error;
  if (!resultado.data || (Array.isArray(resultado.data) && resultado.data.length === 0)) {
    throw new Error('Nenhum registro foi alterado. O item pode ter sido removido em outro aparelho ou seu acesso mudou. Atualize e tente novamente.');
  }
}
