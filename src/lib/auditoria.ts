import { supabase } from './supabase';
import { formatarDataLonga, hojeBahia } from './caixa';

// Trilha de auditoria de atividade (Configurações do administrador).
// O banco grava logins e alterações por triggers; aqui só lemos e
// avisamos o login uma vez por sessão do navegador.

export interface RegistroAuditoria {
  id: number;
  ocorridoEm: string;
  atorId: string | null;
  atorNome: string;
  atorTipo: 'email' | 'dispositivo' | 'sistema';
  acao: string;
  entidade: string;
  resumo: string;
}

export type GrupoAuditoria = 'todos' | 'logins' | 'lancamentos' | 'acessos' | 'alteracoes';

export function grupoDaAcao(acao: string): Exclude<GrupoAuditoria, 'todos'> {
  if (acao === 'login') return 'logins';
  if (acao.startsWith('lancamento_') || acao.startsWith('comprovante_') || acao.startsWith('caixa_fisico_')) return 'lancamentos';
  if (acao.startsWith('acesso_') || acao.startsWith('papel_')) return 'acessos';
  return 'alteracoes';
}

const ROTULOS: Record<string, string> = {
  login: 'Login',
  lancamento_criado: 'Lançamento salvo',
  lancamento_editado: 'Lançamento editado',
  lancamento_excluido: 'Lançamento excluído',
  comprovante_adicionado: 'Comprovante adicionado',
  comprovante_substituido: 'Comprovante substituído',
  comprovante_removido: 'Comprovante removido',
  dia_fechado: 'Dia fechado',
  dia_reaberto: 'Dia reaberto',
  fechamento_atualizado: 'Fechamento atualizado',
  meta_criada: 'Meta criada',
  meta_alterada: 'Meta alterada',
  meta_excluida: 'Meta excluída',
  categoria_criada: 'Categoria criada',
  categoria_alterada: 'Categoria alterada',
  categoria_excluida: 'Categoria excluída',
  papel_definido: 'Acesso definido',
  papel_removido: 'Acesso removido',
  perfil_alterado: 'Perfil alterado',
  vendas_anteriores_criado: 'Valores anteriores definidos',
  vendas_anteriores_alterado: 'Valores anteriores alterados',
  vendas_anteriores_excluido: 'Valores anteriores removidos',
  acesso_solicitado: 'Solicitação sem PIN',
  acesso_aprovado: 'Aparelho aprovado',
  acesso_renovado: 'Aparelho renovado',
  acesso_recusado: 'Solicitação recusada',
  acesso_revogado: 'Aparelho revogado',
  acesso_expirado: 'Autorização vencida',
  acesso_apagado: 'Autorização apagada da lista',
  caixa_fisico_entrada: 'Caixa físico · entrada',
  caixa_fisico_retirada: 'Caixa físico · retirada',
  caixa_fisico_troco: 'Caixa físico · troco',
  caixa_fisico_ajuste: 'Caixa físico · contagem ajustada',
  caixa_fisico_correcao: 'Caixa físico · correção',
  caixa_fisico_estorno: 'Caixa físico · estorno',
  boleto_criado: 'Boleto cadastrado',
  boleto_editado: 'Boleto editado',
  boleto_pago: 'Boleto pago',
  boleto_reaberto: 'Boleto reaberto',
  boleto_excluido: 'Boleto excluído',
  materiais_loja_criado: 'Material cadastrado',
  materiais_loja_alterado: 'Material alterado',
  materiais_loja_excluido: 'Material excluído',
  lista_faltas_criado: 'Falta anotada',
  lista_faltas_alterado: 'Falta alterada',
  lista_faltas_excluido: 'Falta excluída',
  falta_comprada: 'Falta comprada',
  falta_reaberta: 'Falta reaberta',
};

export function rotuloAcao(acao: string): string {
  return ROTULOS[acao] ?? 'Alteração';
}

export async function listarAuditoria(
  limite = 60,
  antes?: { ocorridoEm: string; id: number },
): Promise<RegistroAuditoria[]> {
  const { data, error } = await supabase.rpc('listar_auditoria', {
    p_limite: limite,
    ...(antes ? { p_antes: antes.ocorridoEm, p_antes_id: antes.id } : {}),
  });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((linha) => ({
    id: Number(linha.id),
    ocorridoEm: String(linha.ocorrido_em ?? ''),
    atorId: (linha.ator_id as string | null) ?? null,
    atorNome: String(linha.ator_nome ?? 'Sistema'),
    atorTipo: linha.ator_tipo === 'email' || linha.ator_tipo === 'dispositivo'
      ? linha.ator_tipo
      : 'sistema',
    acao: String(linha.acao ?? ''),
    entidade: String(linha.entidade ?? ''),
    resumo: String(linha.resumo ?? ''),
  }));
}

const CHAVE_LOGIN_REGISTRADO = 'ion-eletric-login-registrado';

/** Avisa o banco que esta pessoa entrou, uma vez por sessão do navegador.
 *  O banco também deduplica em 10 minutos. Falha aqui nunca trava o uso. */
export async function registrarLoginUmaVez(identidade: string): Promise<void> {
  try {
    if (window.sessionStorage.getItem(CHAVE_LOGIN_REGISTRADO) === identidade) return;
    const { error } = await supabase.rpc('registrar_login');
    if (!error) window.sessionStorage.setItem(CHAVE_LOGIN_REGISTRADO, identidade);
  } catch {
    /* auditoria indisponível não pode impedir o caixa de funcionar */
  }
}


export interface GrupoAuditoriaDia {
  /** Data AAAA-MM-DD no fuso America/Bahia. */
  data: string;
  titulo: string;
  registros: RegistroAuditoria[];
  /** Hoje nasce aberto; dias passados nascem recolhidos. */
  abertoInicial: boolean;
}

/** Dia (America/Bahia) em que um registro de auditoria aconteceu. */
export function diaAuditoria(ocorridoEm: string): string {
  const instante = new Date(ocorridoEm);
  return Number.isNaN(instante.getTime()) ? '' : hojeBahia(instante);
}

function tituloDiaAuditoria(data: string): string {
  const longo = formatarDataLonga(data);
  return longo.charAt(0).toUpperCase() + longo.slice(1);
}

/**
 * Agrupa a trilha por dia da Bahia, do mais recente para o mais antigo.
 * A ordem dentro do dia é a recebida (mais recente primeiro). Nenhum
 * registro é descartado: filtro e paginação acontecem antes, aqui só
 * organizamos o que já foi carregado.
 */
export function agruparAuditoriaPorDia(
  registros: RegistroAuditoria[],
  hoje: string = hojeBahia(),
): GrupoAuditoriaDia[] {
  const porDia = new Map<string, RegistroAuditoria[]>();
  for (const registro of registros) {
    const dia = diaAuditoria(registro.ocorridoEm) || hoje;
    const lista = porDia.get(dia);
    if (lista) lista.push(registro);
    else porDia.set(dia, [registro]);
  }
  return Array.from(porDia.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([data, lista]) => ({
      data,
      titulo: tituloDiaAuditoria(data),
      registros: lista,
      abertoInicial: data === hoje,
    }));
}
