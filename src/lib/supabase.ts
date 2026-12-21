import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabaseConfigurado = Boolean(url && publishableKey);

// Segredo do aparelho aprovado (fluxo sem PIN). Ele fica só neste navegador;
// no banco fica apenas o hash. As policies RLS conferem o hash a cada pedido.
function segredoDispositivo(): string | null {
  try {
    const ativo = window.localStorage.getItem('ion-eletric-dispositivo-ativo');
    const bruto = window.localStorage.getItem('ion-eletric-dispositivos');
    if (!ativo || !bruto) return null;
    const lista = JSON.parse(bruto) as { id: string; segredo: string }[];
    return lista.find((c) => c.id === ativo)?.segredo ?? null;
  } catch {
    return null;
  }
}

const segredo = typeof window !== 'undefined' ? segredoDispositivo() : null;

// Leituras que podem ser repetidas sem risco de duplicar nada. Escritas
// (login, refresh de token, insert/update/delete e RPCs que alteram estado)
// nunca são repetidas automaticamente.
const RPCS_SOMENTE_LEITURA = [
  '/rest/v1/rpc/resumo_lancamentos',
  '/rest/v1/rpc/existe_admin',
  '/rest/v1/rpc/eh_admin_maximo',
  '/rest/v1/rpc/eh_usuario_admin_maximo',
  '/rest/v1/rpc/status_acesso_dispositivo',
  '/rest/v1/rpc/listar_pessoas_dispositivo',
  '/rest/v1/rpc/listar_acessos_dispositivo',
  '/rest/v1/rpc/listar_auditoria',
];

function podeRepetir(endereco: string, metodo: string): boolean {
  if (metodo === 'GET' || metodo === 'HEAD') return true;
  return metodo === 'POST' && RPCS_SOMENTE_LEITURA.some((trecho) => endereco.includes(trecho));
}

const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetch com timeout e repetição curta apenas para leituras.
 *
 * Motivo (2026-12-16): o banco antigo ficava atrás do Cloudflare do Lovable
 * Cloud. Uma falha transitória de rede, um 502/503 ou um bloqueio anti-bot
 * momentâneo faz o navegador lançar "Failed to fetch" e o app mostrava
 * "Sem conexão" na primeira falha, mesmo com a internet funcionando.
 * Repetir a leitura 2 vezes com espera crescente absorve a oscilação sem
 * duplicar lançamentos nem mexer em login/refresh.
 */
async function fetchResiliente(entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const endereco = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
  const metodo = (init?.method ?? (entrada instanceof Request ? entrada.method : 'GET')).toUpperCase();
  const repetir = podeRepetir(endereco, metodo);
  const tentativas = repetir ? 3 : 1;
  let ultimoErro: unknown = null;

  for (let tentativa = 1; tentativa <= tentativas; tentativa += 1) {
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), 15_000);
    const sinalOriginal = init?.signal;
    const aoAbortarOriginal = () => controle.abort();
    if (sinalOriginal) {
      if (sinalOriginal.aborted) controle.abort();
      else sinalOriginal.addEventListener('abort', aoAbortarOriginal, { once: true });
    }
    try {
      const resposta = await fetch(entrada, { ...init, signal: controle.signal });
      const statusRepetivel = [429, 502, 503, 504].includes(resposta.status);
      if (!statusRepetivel || tentativa === tentativas) return resposta;
      ultimoErro = new Error(`HTTP ${resposta.status}`);
    } catch (e) {
      ultimoErro = e;
      if (sinalOriginal?.aborted || tentativa === tentativas) throw e;
    } finally {
      clearTimeout(relogio);
      sinalOriginal?.removeEventListener('abort', aoAbortarOriginal);
    }
    await esperar(tentativa === 1 ? 700 : 1_800);
  }
  throw ultimoErro instanceof Error ? ultimoErro : new Error('Failed to fetch');
}

// A chave publishable é pública por desenho do Supabase. Quem protege os dados
// financeiros são as policies RLS: visitante e usuário não liberado não leem o caixa.
export const supabase = createClient(url ?? 'https://invalid.supabase.co', publishableKey ?? 'invalid', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  global: {
    ...(segredo ? { headers: { 'x-ion-device-secret': segredo } } : {}),
    fetch: fetchResiliente,
  },
});
