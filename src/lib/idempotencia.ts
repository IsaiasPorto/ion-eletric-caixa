// Chaves idempotentes pendentes (Pacote A4): uma chave por cadastro em
// andamento, guardada na aba (sessionStorage) para sobreviver a timeout
// e recarregamento. Repetir o mesmo cadastro com a mesma chave devolve
// o registro original no servidor em vez de duplicar; a chave só é
// limpa depois do sucesso confirmado, então cadastrar outro item igual
// em seguida ganha chave nova. Se os dados mudarem depois de um timeout
// em que o servidor gravou, o servidor recusa com mensagem clara em
// vez de sobrescrever — mesmo comportamento dos lançamentos.

const memoria = new Map<string, string[]>();

function chaveStorage(escopo: string): string {
  return `ion-eletric-idempotente-${escopo}`;
}

function ler(escopo: string): string[] {
  try {
    if (typeof window === 'undefined') return memoria.get(escopo) ?? [];
    const bruto = window.sessionStorage.getItem(chaveStorage(escopo));
    if (bruto) {
      const lista = JSON.parse(bruto) as unknown;
      if (Array.isArray(lista) && lista.every((v) => typeof v === 'string')) {
        return lista as string[];
      }
    }
  } catch { /* sem storage: usa a memória da aba */ }
  return memoria.get(escopo) ?? [];
}

function gravar(escopo: string, lista: string[]): void {
  memoria.set(escopo, lista);
  try {
    if (typeof window === 'undefined') return;
    window.sessionStorage.setItem(chaveStorage(escopo), JSON.stringify(lista));
  } catch { /* memória já guarda nesta aba */ }
}

/** Devolve `quantidade` chaves estáveis para o cadastro pendente. */
export function obterChavesIdempotentes(escopo: string, quantidade = 1): string[] {
  const lista = ler(escopo);
  while (lista.length < quantidade) lista.push(crypto.randomUUID());
  gravar(escopo, lista);
  return lista.slice(0, quantidade);
}

export function obterChaveIdempotente(escopo: string): string {
  return obterChavesIdempotentes(escopo, 1)[0];
}

/** Chamar só após o servidor confirmar o cadastro. */
export function limparChavesIdempotentes(escopo: string): void {
  memoria.delete(escopo);
  try {
    if (typeof window === 'undefined') return;
    window.sessionStorage.removeItem(chaveStorage(escopo));
  } catch { /* nada a limpar */ }
}
