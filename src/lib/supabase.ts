import { createClient } from '@supabase/supabase-js';

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim();

function urlValida(valor: string | undefined): boolean {
  try { return Boolean(valor && ['https:', 'http:'].includes(new URL(valor).protocol)); }
  catch { return false; }
}
export const supabaseConfigurado = Boolean(urlValida(url) && publishableKey);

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
  '/rest/v1/rpc/listar_pessoas_dispositivo',
  '/rest/v1/rpc/listar_auditoria',
  '/rest/v1/rpc/agora_servidor',
];

function podeRepetir(endereco: string, metodo: string): boolean {
  if (metodo === 'GET' || metodo === 'HEAD') return true;
  if (metodo !== 'POST') return false;
  try { return RPCS_SOMENTE_LEITURA.includes(new URL(endereco).pathname); } catch { return false; }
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
    const sinalOriginal = init?.signal ?? (entrada instanceof Request ? entrada.signal : null);
    const aoAbortarOriginal = () => controle.abort();
    if (sinalOriginal) {
      if (sinalOriginal.aborted) controle.abort();
      else sinalOriginal.addEventListener('abort', aoAbortarOriginal, { once: true });
    }
    try {
      const resposta = await fetch(entrada, { ...init, signal: controle.signal });
      const statusRepetivel = [429, 502, 503, 504].includes(resposta.status);
      if (!statusRepetivel || tentativa === tentativas) return resposta;
      // B1: 429 com Retry-After longo não é repetido na hora (respeita
      // o limite do servidor em vez de pressionar de novo).
      if (resposta.status === 429) {
        const retryAfter = Number(resposta.headers.get('retry-after'));
        if (Number.isFinite(retryAfter) && retryAfter > 5) return resposta;
      }
      ultimoErro = new Error(`HTTP ${resposta.status}`);
      await resposta.body?.cancel().catch(() => undefined);
    } catch (e) {
      ultimoErro = e;
      if (sinalOriginal?.aborted || tentativa === tentativas) throw e;
    } finally {
      clearTimeout(relogio);
      sinalOriginal?.removeEventListener('abort', aoAbortarOriginal);
    }
    if (sinalOriginal?.aborted) throw sinalOriginal.reason ?? new DOMException('Cancelado', 'AbortError');
    await esperar(tentativa === 1 ? 700 : 1_800);
    if (sinalOriginal?.aborted) throw sinalOriginal.reason ?? new DOMException('Cancelado', 'AbortError');
  }
  throw ultimoErro instanceof Error ? ultimoErro : new Error('Failed to fetch');
}

// A chave publishable é pública por desenho do Supabase. Quem protege os dados
// financeiros são as policies RLS: visitante e usuário não liberado não leem o caixa.
export const supabase = createClient(supabaseConfigurado ? url! : 'https://invalid.supabase.co', supabaseConfigurado ? publishableKey! : 'invalid', {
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

/**
 * Revoga um aparelho pelo segredo dele, mesmo que ele não seja o aparelho
 * ativo deste carregamento (o cabeçalho do cliente Supabase é fixado na
 * abertura da página). Usado ao sair/trocar de usuário e para concluir
 * revogações que ficaram pendentes por falha de rede. Retorna true só
 * quando o servidor confirma que revogou agora; false quando aquele
 * segredo já não correspondia a aparelho ativo. Lança em falha de rede/HTTP
 * para a tela não fingir que revogou.
 */
export async function revogarDispositivoComSegredo(segredo: string): Promise<boolean> {
  if (!supabaseConfigurado) throw new Error('Banco de dados não configurado.');
  const resposta = await fetchResiliente(`${url}/rest/v1/rpc/revogar_proprio_dispositivo`, {
    method: 'POST',
    headers: {
      apikey: publishableKey!,
      Authorization: `Bearer ${publishableKey}`,
      'Content-Type': 'application/json',
      'x-ion-device-secret': segredo,
    },
    body: '{}',
  });
  if (!resposta.ok) {
    throw new Error(`Não foi possível revogar o aparelho (HTTP ${resposta.status}).`);
  }
  const dados = await resposta.json().catch(() => null) as unknown;
  return dados === true;
}
