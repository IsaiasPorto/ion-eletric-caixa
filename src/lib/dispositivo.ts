import { supabase } from './supabase';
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

export async function revogarProprioDispositivo(): Promise<void> {
  const { error } = await supabase.rpc('revogar_proprio_dispositivo');
  if (error) throw error;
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
  acao: 'aprovar' | 'recusar' | 'revogar' | 'reativar',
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
