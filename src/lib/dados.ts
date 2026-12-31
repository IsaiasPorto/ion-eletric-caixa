import { supabase } from './supabase';
import { carregarTodasPaginas } from './paginacao';
import { estadoDispositivoAtivo, type StatusDispositivo } from './dispositivo';
import { dataValida, type Forma, type LinhaCsv, type LinhaSoma, type Tipo } from './caixa';
import { normalizarDetalhe, type DetalheDinheiro } from './caixaFisico';
import { bandeiraValida, type Bandeira } from './financeiro';

export type { Bandeira };

export type Papel = 'admin' | 'funcionario';

export interface Eu {
  id: string;
  email: string;
  nome: string;
  papel: Papel | null;
  existeAdmin: boolean;
  tipoAcesso: 'email' | 'dispositivo';
  /** Vencimento da autorização mensal do aparelho sem PIN (null p/ e-mail). */
  sessaoExpiraEm: string | null;
  /** Quando o usuário comum usou a única alteração própria de nome (null = chance disponível). */
  nomeAlteradoEm: string | null;
  /** Status do aparelho sem PIN (null p/ e-mail): revogado trava a tela. */
  statusDispositivo: StatusDispositivo | null;
  /** Conta da loja (administrador máximo por UUID imutável no banco),
   *  segundo a RPC eh_admin_maximo(). Aparelho sem PIN é sempre false.
   *  Nenhum e-mail/UUID real fica no código (bundle e repo são públicos). */
  adminMaximo: boolean;
}

export interface Pessoa {
  id: string;
  nome: string;
  email: string;
  papel: Papel | null;
  criadoEm: string;
  origem: 'email' | 'dispositivo';
  nomeAlteradoEm: string | null;
}

export interface Categoria {
  id: string;
  nome: string;
  ativa: boolean;
  ordem: number;
  created_at: string;
}

export interface Comprovante {
  lancamento_id: string;
  caminho: string;
  nome_original: string;
  tipo_mime: string;
  tamanho_bytes: number;
  criado_por: string;
  criado_em: string;
  atualizado_por: string;
  atualizado_em: string;
}

export interface Lancamento {
  id: string;
  client_id: string;
  data: string;
  tipo: Tipo;
  valor: number;
  forma: Forma;
  /** Bandeira do cartão (só entrada em débito/crédito); null = antiga/sem. */
  bandeira?: Bandeira | null;
  /** Taxa manual da venda: desconto real em R$ informado à mão. */
  taxa_manual?: boolean;
  taxa_desconto_valor?: number | null;
  taxa_percentual?: number | null;
  valor_liquido?: number | null;
  parcelas: number | null;
  descricao: string;
  categoria_id: string;
  criado_por: string;
  /** Funcionário escolhido no seletor do PC loja; null = autor é a conta. */
  autor_nome?: string | null;
  criado_em: string;
  /** Horário real da venda, quando conhecido; null = ambíguo/sem fonte. */
  horario_venda?: string | null;
  horario_venda_origem?: 'dav' | 'registro' | null;
  horario_venda_confianca?: 'alta' | 'media' | 'baixa' | null;
  horario_venda_referencia?: string | null;
  alterado_por: string | null;
  alterado_em: string | null;
  /** Versão otimista de edição (null antes da migration A5). */
  versao?: number | null;
  retroativo?: boolean;
  comprovante?: Comprovante | null;
  /** Detalhamento por denominação (Caixa físico); null em lançamento antigo. */
  dinheiro?: DetalheDinheiro | null;
  dinheiroSemDetalhamento?: boolean;
}

export interface Fechamento {
  data: string;
  fechado_por: string;
  fechado_em: string;
  resumo: string | null;
}

export interface Meta {
  ano: number;
  mes: number; // 0 = anual
  valor: number;
  atualizado_por: string | null;
  atualizado_em: string;
}

export interface VendaAnterior {
  ano: number;
  mes: number; // 1..12
  valor: number;
  atualizado_por: string | null;
  atualizado_em: string;
}

export interface Filtros {
  inicio: string;
  fim: string;
  texto?: string;
  tipo?: string;
  forma?: string;
  categoria?: string;
  autor?: string;
}

export type LinhaResumo = LinhaSoma & { periodo: string };

function normalizarComprovante(bruto: unknown): Comprovante | null {
  const item = Array.isArray(bruto) ? bruto[0] : bruto;
  if (!item || typeof item !== 'object') return null;
  const c = item as Record<string, unknown>;
  const caminho = String(c.caminho ?? '');
  const tipoMime = String(c.tipo_mime ?? '');
  const tamanho = Number(c.tamanho_bytes);
  if (
    !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|heic|heif|pdf)$/.test(caminho) ||
    !['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'].includes(tipoMime) ||
    !Number.isFinite(tamanho) || tamanho <= 0 || tamanho > 10 * 1024 * 1024
  ) return null;
  return {
    lancamento_id: String(c.lancamento_id ?? ''),
    caminho,
    nome_original: String(c.nome_original ?? 'comprovante'),
    tipo_mime: tipoMime,
    tamanho_bytes: tamanho,
    criado_por: String(c.criado_por ?? ''),
    criado_em: String(c.criado_em ?? ''),
    atualizado_por: String(c.atualizado_por ?? ''),
    atualizado_em: String(c.atualizado_em ?? ''),
  };
}

function normalizarLancamento(l: Record<string, unknown>): Lancamento {
  const valor = Number(l.valor);
  if (!Number.isFinite(valor) || valor <= 0) throw new Error('Lançamento com valor inválido recebido do servidor.');
  if (l.tipo !== 'entrada' && l.tipo !== 'saida') throw new Error('Lançamento com tipo inválido recebido do servidor.');
  if (!['debito', 'credito', 'pix', 'dinheiro'].includes(String(l.forma))) throw new Error('Lançamento com forma inválida recebida do servidor.');
  return {
    ...(l as unknown as Lancamento),
    valor,
    bandeira: bandeiraValida(l.bandeira),
    taxa_manual: l.taxa_manual === true,
    taxa_desconto_valor: l.taxa_desconto_valor == null ? null : Number(l.taxa_desconto_valor),
    taxa_percentual: l.taxa_percentual == null ? null : Number(l.taxa_percentual),
    valor_liquido: l.valor_liquido == null ? null : Number(l.valor_liquido),
    horario_venda: typeof l.horario_venda === 'string' ? l.horario_venda : null,
    horario_venda_origem: l.horario_venda_origem === 'dav' || l.horario_venda_origem === 'registro'
      ? l.horario_venda_origem : null,
    horario_venda_confianca: l.horario_venda_confianca === 'alta'
      || l.horario_venda_confianca === 'media'
      || l.horario_venda_confianca === 'baixa'
      ? l.horario_venda_confianca : null,
    horario_venda_referencia: typeof l.horario_venda_referencia === 'string'
      ? l.horario_venda_referencia : null,
    comprovante: l.tipo === 'saida' ? normalizarComprovante(l.comprovante) : null,
    dinheiro: l.forma === 'dinheiro' ? normalizarDetalhe(l.dinheiro) : null,
    dinheiroSemDetalhamento: l.dinheiro_sem_detalhamento === true,
    versao: l.versao == null ? null : Number(l.versao),
  };
}

function papelValido(v: unknown): Papel | null {
  return v === 'admin' || v === 'funcionario' ? v : null;
}

export async function carregarEu(): Promise<Eu | null> {
  // getSession: sem sessão de e-mail retorna null sem erro, permitindo
  // cair para o acesso por aparelho aprovado (ou para a tela inicial).
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const user = data.session?.user ?? null;
  if (!user) {
    const dispositivo = await estadoDispositivoAtivo();
    if (!dispositivo) return null;
    return {
      id: dispositivo.id,
      email: '',
      nome: dispositivo.nome,
      papel: dispositivo.status === 'aprovado' ? papelValido(dispositivo.papel) : null,
      existeAdmin: dispositivo.existeAdmin,
      tipoAcesso: 'dispositivo',
      sessaoExpiraEm: dispositivo.sessaoExpiraEm,
      nomeAlteradoEm: dispositivo.nomeAlteradoEm,
      statusDispositivo: dispositivo.status,
      // Aparelho sem PIN consulta como anon e nunca é administrador
      // máximo; nem chama a RPC (anon não tem execute nela).
      adminMaximo: false,
    };
  }
  const [perfil, papel, admin, adminMaximo] = await Promise.all([
    supabase.from('profiles').select('nome,email,nome_alterado_em').eq('id', user.id).maybeSingle(),
    supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle(),
    supabase.rpc('existe_admin'),
    // Falha aqui não pode quebrar a sessão: sem resposta, não é máximo
    // (a Área do Administrador some da tela, o banco continua travando).
    (async () => {
      try {
        const { data, error } = await supabase.rpc('eh_admin_maximo');
        return !error && data === true;
      } catch { return false; }
    })(),
  ]);
  if (perfil.error) throw perfil.error;
  if (papel.error) throw papel.error;
  if (admin.error) throw admin.error;
  return {
    id: user.id,
    email: user.email ?? perfil.data?.email ?? '',
    nome: perfil.data?.nome || (user.email ?? '').split('@')[0] || 'Usuário',
    papel: papelValido(papel.data?.role),
    existeAdmin: admin.data === true,
    tipoAcesso: 'email',
    sessaoExpiraEm: null,
    nomeAlteradoEm: (perfil.data?.nome_alterado_em as string | null) ?? null,
    statusDispositivo: null,
    adminMaximo,
  };
}

export async function listarPessoas(): Promise<Pessoa[]> {
  const [perfis, papeis, dispositivos] = await Promise.all([
    supabase.from('profiles').select('id,nome,email,created_at,nome_alterado_em').order('created_at'),
    supabase.from('user_roles').select('user_id,role'),
    supabase.rpc('listar_pessoas_dispositivo'),
  ]);
  if (perfis.error) throw perfis.error;
  if (papeis.error) throw papeis.error;
  const mapa = new Map((papeis.data ?? []).map((p) => [p.user_id, papelValido(p.role)]));
  const antigas = (perfis.data ?? []).map((p) => ({
    id: p.id,
    nome: p.nome || String(p.email ?? '').split('@')[0] || 'Usuário',
    email: String(p.email ?? ''),
    papel: mapa.get(p.id) ?? null,
    criadoEm: p.created_at,
    origem: 'email' as const,
    nomeAlteradoEm: (p.nome_alterado_em as string | null) ?? null,
  }));
  if (dispositivos.error) throw dispositivos.error;
  const porAparelho = ((dispositivos.data ?? []) as Record<string, unknown>[]).map((p) => ({
        id: String(p.id),
        nome: String(p.nome ?? 'Usuário'),
        email: 'Acesso por aparelho aprovado',
        papel: papelValido(p.papel),
        criadoEm: String(p.criado_em ?? ''),
        origem: 'dispositivo' as const,
        nomeAlteradoEm: (p.nome_alterado_em as string | null) ?? null,
      }));
  return [...antigas, ...porAparelho];
}

export interface FuncionarioLoja {
  id: string;
  nome: string;
  ativo: boolean;
  ordem: number;
}

/** Funcionários que aparecem no seletor do lançamento do PC loja. */
export async function listarFuncionariosLoja(): Promise<FuncionarioLoja[]> {
  const { data, error } = await supabase
    .from('funcionarios_loja')
    .select('id,nome,ativo,ordem')
    .order('ordem')
    .order('nome');
  if (error) throw error;
  return (data ?? []) as FuncionarioLoja[];
}

export async function listarCategorias(): Promise<Categoria[]> {
  const data = await carregarTodasPaginas((de, ate) => supabase.from('categorias').select('*', { count: 'exact' }).order('ordem').order('nome').order('id').range(de, ate));
  return (data ?? []) as Categoria[];
}

function validarFiltros(f: Filtros) {
  if (!dataValida(f.inicio) || !dataValida(f.fim) || f.inicio > f.fim) throw new Error('Período inválido.');
  const dias = (Date.parse(`${f.fim}T00:00:00Z`) - Date.parse(`${f.inicio}T00:00:00Z`)) / 86_400_000;
  if (dias > 366 * 10) throw new Error('Período muito longo. Escolha no máximo 10 anos por vez.');
}

function consultaLancamentos(f: Filtros) {
  validarFiltros(f);
  let q = supabase
    .from('lancamentos')
    .select('*, comprovante:comprovantes_lancamentos(lancamento_id,caminho,nome_original,tipo_mime,tamanho_bytes,criado_por,criado_em,atualizado_por,atualizado_em), dinheiro:lancamentos_dinheiro(entrou,saiu)', { count: 'exact' })
    .gte('data', f.inicio)
    .lte('data', f.fim);
  if (f.tipo) q = q.eq('tipo', f.tipo);
  if (f.forma) q = q.eq('forma', f.forma);
  if (f.categoria) q = q.eq('categoria_id', f.categoria);
  if (f.autor) q = q.eq('criado_por', f.autor);
  if (f.texto?.trim()) q = q.ilike('descricao', `%${f.texto.trim().slice(0, 200).replace(/[%_\\]/g, '\\$&')}%`);
  return q.order('data', { ascending: false }).order('criado_em', { ascending: false }).order('id');
}

export async function buscarLancamentos(f: Filtros, pagina = 1, porPagina = 100) {
  const de = (pagina - 1) * porPagina;
  const { data, error, count } = await consultaLancamentos(f).range(de, de + porPagina - 1);
  if (error) throw error;
  return {
    linhas: (data ?? []).map((l) => normalizarLancamento(l as Record<string, unknown>)),
    total: count ?? data?.length ?? 0,
  };
}

export async function exportarLancamentos(f: Filtros): Promise<Lancamento[]> {
  const linhas = await carregarTodasPaginas((de, ate) => consultaLancamentos(f).range(de, ate));
  return linhas.map((l) => normalizarLancamento(l as Record<string, unknown>));
}

export async function resumo(f: Filtros, grupo: 'total' | 'dia' | 'mes'): Promise<LinhaResumo[]> {
  validarFiltros(f);
  const { data, error } = await supabase.rpc('resumo_lancamentos', {
    p_inicio: f.inicio,
    p_fim: f.fim,
    p_grupo: grupo,
    ...(f.texto?.trim() ? { p_texto: f.texto.trim() } : {}),
    ...(f.tipo ? { p_tipo: f.tipo } : {}),
    ...(f.forma ? { p_forma: f.forma } : {}),
    ...(f.categoria ? { p_categoria: f.categoria } : {}),
    ...(f.autor ? { p_autor: f.autor } : {}),
  });
  if (error) throw error;
  return ((data ?? []) as LinhaResumo[]).map((l) => ({ ...l, total: Number(l.total) }));
}

export async function listarFechamentos(inicio: string, fim: string): Promise<Fechamento[]> {
  validarFiltros({ inicio, fim });
  const data = await carregarTodasPaginas((de, ate) => supabase
    .from('fechamentos')
    .select('*', { count: 'exact' })
    .gte('data', inicio)
    .lte('data', fim)
    .order('data').range(de, ate));
  return (data ?? []) as Fechamento[];
}

export async function listarMetas(ano: number): Promise<Meta[]> {
  const { data, error } = await supabase.from('metas').select('*').eq('ano', ano).order('mes');
  if (error) throw error;
  return ((data ?? []) as Meta[]).map((m) => ({ ...m, valor: Number(m.valor) }));
}

export async function listarVendasAnteriores(ano: number): Promise<VendaAnterior[]> {
  const { data, error } = await supabase
    .from('vendas_anteriores')
    .select('*')
    .eq('ano', ano)
    .order('mes');
  if (error) throw error;
  return ((data ?? []) as VendaAnterior[]).map((v) => ({ ...v, valor: Number(v.valor) }));
}

export async function listarVendasAnterioresPeriodo(inicio: string, fim: string): Promise<VendaAnterior[]> {
  validarFiltros({ inicio, fim });
  const anoInicio = Number(inicio.slice(0, 4));
  const anoFim = Number(fim.slice(0, 4));
  const anos = Array.from({ length: anoFim - anoInicio + 1 }, (_, i) => anoInicio + i);
  const listas = await Promise.all(anos.map((ano) => listarVendasAnteriores(ano)));
  return listas.flat();
}

/** Somente administrador no banco (RPC). Valor 0 limpa o mês. */
export async function salvarVendaAnterior(ano: number, mes: number, valor: number): Promise<void> {
  const { error } = await supabase.rpc('definir_vendas_anteriores', {
    p_ano: ano,
    p_mes: mes,
    p_valor: valor,
  });
  if (error) throw error;
}

export function paraCsv(
  linhas: Lancamento[],
  nomeCategoria: (id: string) => string,
  nomePessoa: (id: string | null) => string,
): LinhaCsv[] {
  return linhas.map((l) => ({
    data: l.data,
    criado_em: l.criado_em,
    tipo: l.tipo,
    valor: Number(l.valor),
    forma: l.forma,
    parcelas: l.parcelas,
    descricao: l.descricao,
    categoria: nomeCategoria(l.categoria_id),
    autor: nomePessoa(l.criado_por),
    alterado_em: l.alterado_em,
    retroativo: l.retroativo,
    comprovante: l.tipo === 'saida' && l.comprovante ? 'Sim' : 'Não',
    comprovante_nome: l.tipo === 'saida' ? (l.comprovante?.nome_original ?? '') : '',
  }));
}

/** Administrador altera o nome de qualquer pessoa, sem consumir a chance dela. */
export async function alterarNomeUsuario(id: string, nome: string, origem: 'email' | 'dispositivo'): Promise<void> {
  const { error } = await supabase.rpc('alterar_nome_usuario', {
    p_id: id,
    p_nome: nome.trim(),
    p_origem: origem,
  });
  if (error) throw error;
}

/** Este usuário é a conta da loja (administrador máximo)? Pergunta ao
 *  banco por id, sem e-mail no código. Erro vira false: a tela só deixa
 *  de marcar/proteger, e a trava do banco continua valendo. */
export async function ehUsuarioAdminMaximo(id: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('eh_usuario_admin_maximo', { p_user: id });
    return !error && data === true;
  } catch { return false; }
}

/** Ids, entre os informados, que são o administrador máximo. */
export async function adminsMaximosEntre(ids: string[]): Promise<Set<string>> {
  const unicos = [...new Set(ids)];
  const respostas = await Promise.all(unicos.map((id) => ehUsuarioAdminMaximo(id)));
  return new Set(unicos.filter((_, i) => respostas[i]));
}
