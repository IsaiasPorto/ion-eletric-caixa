import { revogarDispositivoComSegredo, supabase } from './supabase';
import type { Papel } from './dados';

export type StatusDispositivo = 'pendente' | 'aprovado' | 'recusado' | 'revogado' | 'expirado';

export interface ContaDispositivo {
  id: string;
  nome: string;
  segredo: string;
}

export interface EstadoDispositivo {
  id: string;
  nome: string;
  status: StatusDispositivo;
  papel: Papel | null;
  existeAdmin: boolean;
  codigoConferencia: string;
  solicitadoEm: string;
  expiraEm: string | null;
  sessaoExpiraEm: string | null;
  nomeAlteradoEm: string | null;
}

export interface SolicitacaoDispositivo {
  id: string;
  nome: string;
  status: StatusDispositivo;
  papel: Papel | null;
  codigoConferencia: string;
  solicitadoEm: string;
  expiraEm: string | null;
  aprovadoEm: string | null;
  ultimoUsoEm: string | null;
  sessaoExpiraEm: string | null;
  nomeAlteradoEm: string | null;
}

const CHAVE_COLECAO = 'ion-eletric-dispositivos';
const CHAVE_ATIVO = 'ion-eletric-dispositivo-ativo';

function lerColecao(): ContaDispositivo[] {
  try {
    const bruto = window.localStorage.getItem(CHAVE_COLECAO);
    const lista = bruto ? (JSON.parse(bruto) as ContaDispositivo[]) : [];
    return Array.isArray(lista) ? lista.filter((c) => c?.id && c?.nome && c?.segredo) : [];
  } catch {
    return [];
  }
}

function salvarColecao(lista: ContaDispositivo[]) {
  window.localStorage.setItem(CHAVE_COLECAO, JSON.stringify(lista));
}

export function contasDispositivo(): ContaDispositivo[] {
  return lerColecao();
}

export function contaDispositivoAtiva(): ContaDispositivo | null {
  const id = window.localStorage.getItem(CHAVE_ATIVO);
  return lerColecao().find((c) => c.id === id) ?? null;
}


export function ativarContaDispositivo(id: string) {
  window.localStorage.setItem(CHAVE_ATIVO, id);
}

export function desativarContaDispositivo() {
  window.localStorage.removeItem(CHAVE_ATIVO);
}

export function removerContaDispositivo(id: string) {
  salvarColecao(lerColecao().filter((c) => c.id !== id));
  if (window.localStorage.getItem(CHAVE_ATIVO) === id) desativarContaDispositivo();
}

function base64Url(bytes: Uint8Array): string {
  let binario = '';
  bytes.forEach((b) => { binario += String.fromCharCode(b); });
  return window.btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function hashSegredo(segredo: string): Promise<string> {
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(segredo));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function normalizarEstado(linha: Record<string, unknown> | null): EstadoDispositivo | null {
  if (!linha) return null;
  return {
    id: String(linha.id),
    nome: String(linha.nome ?? ''),
    status: (['pendente', 'aprovado', 'recusado', 'revogado', 'expirado'].includes(String(linha.status)) ? linha.status : 'expirado') as StatusDispositivo,
    papel: linha.papel === 'admin' || linha.papel === 'funcionario' ? linha.papel : null,
    existeAdmin: linha.existe_admin === true,
    codigoConferencia: String(linha.codigo_conferencia ?? ''),
    solicitadoEm: String(linha.solicitado_em ?? ''),
    expiraEm: (linha.expira_em as string | null) ?? null,
    sessaoExpiraEm: (linha.sessao_expira_em as string | null) ?? null,
    nomeAlteradoEm: (linha.nome_alterado_em as string | null) ?? null,
  };
}

export async function solicitarAcessoDispositivo(nome: string): Promise<EstadoDispositivo> {
  const teste = `${CHAVE_COLECAO}-teste`;
  window.localStorage.setItem(teste, '1');
  window.localStorage.removeItem(teste);
  const segredo = base64Url(window.crypto.getRandomValues(new Uint8Array(32)));
  const hash = await hashSegredo(segredo);
  const { data, error } = await supabase.rpc('solicitar_acesso_dispositivo', {
    p_nome: nome.trim().slice(0, 80),
    p_secret_hash: hash,
  });
  if (error) throw error;
  const estado = normalizarEstado(Array.isArray(data) ? data[0] : data);
  if (!estado) throw new Error('Não foi possível solicitar o acesso.');
  const lista = lerColecao().filter((c) => c.id !== estado.id);
  lista.push({ id: estado.id, nome: estado.nome, segredo });
  salvarColecao(lista);
  ativarContaDispositivo(estado.id);
  return estado;
}

export async function estadoDispositivoAtivo(): Promise<EstadoDispositivo | null> {
  if (!contaDispositivoAtiva()) return null;
  const { data, error } = await supabase.rpc('status_acesso_dispositivo');
  if (error) throw error;
  return normalizarEstado(Array.isArray(data) ? data[0] : data);
}

export async function reivindicarPrimeiroAdminDispositivo(): Promise<void> {
  const { error } = await supabase.rpc('reivindicar_primeiro_admin_dispositivo');
  if (error) throw error;
}

export async function revogarProprioDispositivo(): Promise<boolean> {
  const ativo = contaDispositivoAtiva();
  if (!ativo) return false;
  return revogarDispositivoComSegredo(ativo.segredo);
}

const CHAVE_REVOGACOES_PENDENTES = 'ion-eletric-revogacoes-pendentes';

interface RevogacaoPendente {
  id: string;
  nome: string;
  segredo: string;
  desde: string;
}

function lerRevogacoesPendentes(): RevogacaoPendente[] {
  try {
    const bruto = window.localStorage.getItem(CHAVE_REVOGACOES_PENDENTES);
    const lista = bruto ? (JSON.parse(bruto) as RevogacaoPendente[]) : [];
    return Array.isArray(lista) ? lista.filter((r) => r?.id && r?.segredo) : [];
  } catch {
    return [];
  }
}

function salvarRevogacoesPendentes(lista: RevogacaoPendente[]) {
  if (lista.length === 0) window.localStorage.removeItem(CHAVE_REVOGACOES_PENDENTES);
  else window.localStorage.setItem(CHAVE_REVOGACOES_PENDENTES, JSON.stringify(lista));
}

export function revogacoesPendentes(): number {
  return lerRevogacoesPendentes().length;
}

export interface ResultadoEncerramentoDispositivo {
  haviaAparelhoAtivo: boolean;
  /** true somente com confirmação do servidor de que revogou agora. */
  revogadoNoServidor: boolean;
  /** Rede falhou: segredo saiu da sessão, mas a revogação ficou na fila. */
  revogacaoPendente: boolean;
  mensagem: string | null;
}

const esperarTimeout = (ms: number) => new Promise<never>((_, reject) => {
  window.setTimeout(() => reject(new Error('Tempo esgotado ao revogar o aparelho.')), ms);
});

/**
 * Encerra a sessão do aparelho ATIVO revogando a aprovação no servidor
 * ANTES de limpar o segredo local (sair, trocar de usuário ou bloquear).
 * Outros aparelhos conhecidos neste navegador não são tocados: trocar para
 * um deles depois não revoga o outro, só a sessão ativa que está saindo.
 *
 * Se a rede falhar, não finge revogação: o segredo sai da coleção ativa
 * (este navegador não entra mais com ele) e vai para uma fila local de
 * revogação pendente, tentada de novo a cada abertura do app; a mensagem
 * avisa para pedir a revogação ao administrador se ela não concluir.
 * O usuário nunca fica preso esperando a rede (timeout curto).
 */
export async function encerrarDispositivoAtivo(opcoes: {
  revogar?: (segredo: string) => Promise<boolean>;
  timeoutMs?: number;
} = {}): Promise<ResultadoEncerramentoDispositivo> {
  const ativo = contaDispositivoAtiva();
  if (!ativo) {
    return { haviaAparelhoAtivo: false, revogadoNoServidor: false, revogacaoPendente: false, mensagem: null };
  }
  const revogar = opcoes.revogar ?? revogarDispositivoComSegredo;
  try {
    const revogou = await Promise.race([revogar(ativo.segredo), esperarTimeout(opcoes.timeoutMs ?? 8_000)]);
    removerContaDispositivo(ativo.id);
    return {
      haviaAparelhoAtivo: true,
      revogadoNoServidor: revogou,
      revogacaoPendente: false,
      mensagem: revogou
        ? null
        : 'Este aparelho já não estava ativo no servidor (revogado, recusado ou vencido); o acesso local foi removido.',
    };
  } catch {
    const fila = lerRevogacoesPendentes().filter((r) => r.id !== ativo.id);
    fila.push({ id: ativo.id, nome: ativo.nome, segredo: ativo.segredo, desde: new Date().toISOString() });
    salvarRevogacoesPendentes(fila);
    removerContaDispositivo(ativo.id);
    return {
      haviaAparelhoAtivo: true,
      revogadoNoServidor: false,
      revogacaoPendente: true,
      mensagem: 'Não foi possível confirmar a revogação deste aparelho no servidor. O acesso foi removido deste navegador e a revogação será tentada de novo ao abrir o site; se continuar, peça ao administrador para revogar este aparelho em Configurações.',
    };
  }
}

/**
 * Tenta concluir revogações que ficaram pendentes por falha de rede.
 * Resposta do servidor (revogou agora ou já não estava ativo) encerra o
 * item da fila; falha de rede mantém o item para a próxima abertura.
 */
export async function tentarRevogacoesPendentes(opcoes: {
  revogar?: (segredo: string) => Promise<boolean>;
} = {}): Promise<{ resolvidas: number; restantes: number }> {
  const revogar = opcoes.revogar ?? revogarDispositivoComSegredo;
  const fila = lerRevogacoesPendentes();
  if (fila.length === 0) return { resolvidas: 0, restantes: 0 };
  const restantes: RevogacaoPendente[] = [];
  let resolvidas = 0;
  for (const item of fila) {
    try {
      await revogar(item.segredo);
      resolvidas += 1;
    } catch {
      restantes.push(item);
    }
  }
  salvarRevogacoesPendentes(restantes);
  return { resolvidas, restantes: restantes.length };
}

export async function listarSolicitacoesDispositivo(): Promise<SolicitacaoDispositivo[]> {
  const { data, error } = await supabase.rpc('listar_acessos_dispositivo');
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((linha) => ({
    id: String(linha.id),
    nome: String(linha.nome ?? ''),
    status: (['pendente', 'aprovado', 'recusado', 'revogado', 'expirado'].includes(String(linha.status)) ? linha.status : 'expirado') as StatusDispositivo,
    papel: linha.papel === 'admin' || linha.papel === 'funcionario' ? linha.papel : null,
    codigoConferencia: String(linha.codigo_conferencia ?? ''),
    solicitadoEm: String(linha.solicitado_em ?? ''),
    expiraEm: (linha.expira_em as string | null) ?? null,
    aprovadoEm: (linha.aprovado_em as string | null) ?? null,
    ultimoUsoEm: (linha.ultimo_uso_em as string | null) ?? null,
    sessaoExpiraEm: (linha.sessao_expira_em as string | null) ?? null,
    nomeAlteradoEm: (linha.nome_alterado_em as string | null) ?? null,
  }));
}

export async function decidirAcessoDispositivo(
  id: string,
  acao: 'aprovar' | 'recusar' | 'revogar' | 'reativar' | 'renovar',
  papel: Papel | null = null,
): Promise<void> {
  const { error } = await supabase.rpc('decidir_acesso_dispositivo', {
    p_id: id,
    p_acao: acao,
    p_papel: papel,
  });
  if (error) throw error;
}

/** Autorizações encerradas podem sair da lista de acessos. Ativa ou
 *  pendente nunca pode ser apagada por essa via (o banco confere também). */
export function podeApagarAcesso(status: StatusDispositivo): boolean {
  return status === 'revogado' || status === 'recusado' || status === 'expirado';
}

export async function apagarAcessoDispositivo(id: string): Promise<void> {
  const { error } = await supabase.rpc('apagar_acesso_dispositivo', { p_id: id });
  if (error) throw error;
}
