import { supabase } from './supabase';
import { hojeBahia, nomeMes } from './caixa';

/** Seções da aba Materiais, na ordem dos botões no topo. */
export const SECOES_MATERIAIS = [
  { id: 'fios_cabos', rotulo: 'Fios e cabos', porMetro: true },
  { id: 'tubos', rotulo: 'Tubos', porMetro: true },
  { id: 'mangueiras', rotulo: 'Mangueiras', porMetro: true },
  { id: 'cordas_arames', rotulo: 'Cordas e arames', porMetro: true },
  { id: 'pregos', rotulo: 'Pregos', porMetro: true },
  { id: 'faltas', rotulo: 'Lista de faltas', porMetro: false },
  { id: 'tintas', rotulo: 'Tintas', porMetro: false },
] as const;

export type SecaoMateriais = (typeof SECOES_MATERIAIS)[number]['id'];
export type SecaoCadastro = Exclude<SecaoMateriais, 'faltas'>;

export interface Material {
  id: string;
  secao: SecaoCadastro;
  /** Só Fios e cabos: tipo do cabo (ver TIPOS_CABO); '' = sem tipo. */
  grupo: string;
  nome: string;
  /** Preço por metro (seções de metro) ou da embalagem (tintas). */
  preco: number;
  quantidade: string;
  tipo: string;
  /** Só Tubos: comprimento da barra em metros (padrão 6). */
  comprimento_barra: number;
  /** Só Tubos: preço da barra inteira, MANUAL — quem cadastra digita,
   *  o sistema não calcula nem sobrescreve a partir do preço/metro. */
  preco_barra: number;
  criado_em: string;
  atualizado_em: string;
}

export interface Falta {
  id: string;
  nome: string;
  observacao: string;
  /** Null = ainda faltando; preenchido = comprado (histórico mensal). */
  comprado_em: string | null;
  criado_em: string;
  atualizado_em: string;
}

export function rotuloSecao(secao: SecaoMateriais): string {
  return SECOES_MATERIAIS.find((s) => s.id === secao)?.rotulo ?? secao;
}

export function secaoPorMetro(secao: SecaoMateriais): boolean {
  return SECOES_MATERIAIS.find((s) => s.id === secao)?.porMetro ?? false;
}

/** Barra de tubo padrão da loja: 6 m (há barras de 3 m, editável). */
export const COMPRIMENTO_BARRA_PADRAO = 6;

/** Comprimento válido da barra; cadastro antigo/sem valor usa 6 m. */
export function comprimentoBarraValido(valor: unknown): number {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : COMPRIMENTO_BARRA_PADRAO;
}

export function comprimentoBarraDoMaterial(
  material: { comprimento_barra?: number | null },
): number {
  return comprimentoBarraValido(material.comprimento_barra);
}

/**
 * Preço por barra do tubo: valor MANUAL gravado, exatamente como foi
 * digitado — independente do preço por metro e do comprimento, sem
 * cálculo por cima. Só cadastro antigo (antes da coluna preco_barra,
 * quando a barra era calculada na tela) sem valor gravado mostra o
 * valor que aparecia antes (preço/m × comprimento) como ponto de
 * partida; ao editar/salvar, o que estiver no campo é o que fica.
 */
export function precoBarraDoMaterial(material: {
  preco: number;
  comprimento_barra?: number | null;
  preco_barra?: number | null;
}): number {
  const manual = Number(material.preco_barra);
  if (material.preco_barra !== null && material.preco_barra !== undefined
      && Number.isFinite(manual) && manual >= 0) {
    return manual;
  }
  return Math.round(material.preco * comprimentoBarraValido(material.comprimento_barra) * 100) / 100;
}

/** "6 m", "3 m", "2,5 m" — sem zero à toa. */
export function formatarComprimentoBarra(comprimentoBarra: unknown): string {
  const n = comprimentoBarraValido(comprimentoBarra);
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} m`;
}

/** Tipos de cabo dentro de Fios e cabos, na ordem dos blocos na tela. */
export const TIPOS_CABO = [
  { id: 'aluminio', rotulo: 'Cabo de alumínio' },
  { id: 'flexivel', rotulo: 'Cabo flexível' },
  { id: 'semirrigido', rotulo: 'Cabo semirrígido' },
  { id: 'pp', rotulo: 'Cabo PP' },
  { id: 'paralelo', rotulo: 'Cabo paralelo' },
] as const;

export type TipoCabo = (typeof TIPOS_CABO)[number]['id'];

export function rotuloTipoCabo(tipo: string): string {
  return TIPOS_CABO.find((t) => t.id === tipo)?.rotulo ?? 'Outros / sem tipo';
}

/**
 * Tipo pelo nome, para cadastro antigo (antes da coluna grupo) não
 * sumir da tela: "cabo flexível 2,5" cai no bloco do flexível.
 */
export function inferirTipoCabo(nome: string): TipoCabo | '' {
  const n = normalizar(nome);
  if (n.includes('aluminio')) return 'aluminio';
  if (n.includes('semirrigido') || n.includes('semi rigido')) return 'semirrigido';
  if (n.includes('paralelo')) return 'paralelo';
  if (/\bpp\b/.test(n)) return 'pp';
  if (n.includes('flexivel')) return 'flexivel';
  return '';
}

export function tipoCaboDoMaterial(material: { grupo?: string; nome: string }): TipoCabo | '' {
  const grupo = material.grupo ?? '';
  if (TIPOS_CABO.some((t) => t.id === grupo)) return grupo as TipoCabo;
  return inferirTipoCabo(material.nome);
}

export interface GrupoCabos {
  id: TipoCabo | 'outros';
  rotulo: string;
  itens: Material[];
}

/** Fios e cabos separados por tipo; "Outros" só aparece se tiver item. */
export function agruparCabosPorTipo(materiais: Material[]): GrupoCabos[] {
  const grupos: GrupoCabos[] = TIPOS_CABO.map((t) => ({
    id: t.id,
    rotulo: t.rotulo,
    itens: ordenarMateriais(materiais.filter((m) => tipoCaboDoMaterial(m) === t.id)),
  }));
  const outros = ordenarMateriais(materiais.filter((m) => tipoCaboDoMaterial(m) === ''));
  if (outros.length > 0) grupos.push({ id: 'outros', rotulo: 'Outros / sem tipo', itens: outros });
  return grupos;
}

/**
 * Medida principal do nome (bitola/diâmetro): número junto de mm, mm²,
 * pol ou ", senão a primeira fração (1/2, 3/4), senão o primeiro número.
 * Aceita vírgula decimal: "2,5 mm" -> 2.5.
 */
export function extrairMedida(nome: string): number | null {
  const texto = normalizar(nome).replace(/²/g, '2');
  const numeros: { valor: number; indice: number; fim: number }[] = [];
  const padrao = /(\d+)\s*\/\s*(\d+)|(\d+(?:[.,]\d+)?)/g;
  let achado: RegExpExecArray | null;
  while ((achado = padrao.exec(texto)) !== null) {
    const valor = achado[1] !== undefined
      ? Number(achado[1]) / Number(achado[2])
      : Number(achado[3].replace(',', '.'));
    numeros.push({ valor, indice: achado.index, fim: achado.index + achado[0].length });
  }
  if (numeros.length === 0) return null;
  const comUnidade = numeros.find((n) =>
    /^\s*(mm2|mm|pol|polegadas?|")/.test(texto.slice(n.fim)),
  );
  return (comUnidade ?? numeros[0]).valor;
}

/** Comparação natural: pedaços de número comparam como número. */
function compararNatural(a: string, b: string): number {
  const pedacos = (t: string) => normalizar(t).split(/(\d+(?:[.,]\d+)?)/).filter(Boolean);
  const pa = pedacos(a);
  const pb = pedacos(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? '';
    const y = pb[i] ?? '';
    if (x === y) continue;
    const nx = /^\d/.test(x) ? Number(x.replace(',', '.')) : null;
    const ny = /^\d/.test(y) ? Number(y.replace(',', '.')) : null;
    if (nx !== null && ny !== null) return nx - ny;
    return x.localeCompare(y, 'pt-BR');
  }
  return 0;
}

/**
 * Ordem de balcão: pela medida crescente (1,5 < 2,5 < 4 < 6 < 10),
 * nunca como texto (onde o 10 pulava para a segunda casa). Sem número
 * no nome vai para o fim, em ordem alfabética.
 */
export function compararMateriais(a: { nome: string }, b: { nome: string }): number {
  const ma = extrairMedida(a.nome);
  const mb = extrairMedida(b.nome);
  if (ma !== null && mb !== null && ma !== mb) return ma - mb;
  if (ma !== null && mb === null) return -1;
  if (ma === null && mb !== null) return 1;
  return compararNatural(a.nome, b.nome);
}

export function ordenarMateriais<T extends { nome: string }>(itens: T[]): T[] {
  return [...itens].sort(compararMateriais);
}

/** Busca de balcão: sem acento/caixa, em nome, tipo e quantidade. */
export function filtrarMateriais<T extends { nome: string; tipo?: string; quantidade?: string; observacao?: string; grupo?: string }>(
  itens: T[],
  busca: string,
): T[] {
  const termo = normalizar(busca);
  if (!termo) return itens;
  return itens.filter((i) =>
    normalizar(`${i.nome} ${i.tipo ?? ''} ${i.quantidade ?? ''} ${i.observacao ?? ''} ${i.grupo ? rotuloTipoCabo(i.grupo) : ''}`).includes(termo),
  );
}

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export interface GrupoFaltasMes {
  /** AAAA-MM no fuso America/Bahia. */
  chave: string;
  titulo: string;
  itens: Falta[];
}

/**
 * Histórico da lista de faltas: só os comprados, agrupados pelo mês em
 * que foram comprados (America/Bahia), mês mais recente primeiro e,
 * dentro do mês, compra mais recente primeiro.
 */
export function agruparFaltasCompradasPorMes(faltas: Falta[]): GrupoFaltasMes[] {
  const grupos = new Map<string, Falta[]>();
  for (const falta of faltas) {
    if (!falta.comprado_em) continue;
    const chave = hojeBahia(new Date(falta.comprado_em)).slice(0, 7);
    const lista = grupos.get(chave) ?? [];
    lista.push(falta);
    grupos.set(chave, lista);
  }
  return [...grupos.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([chave, itens]) => {
      const [ano, mes] = chave.split('-').map(Number);
      return {
        chave,
        titulo: `${nomeMes(mes)} de ${ano}`,
        itens: [...itens].sort((a, b) =>
          String(b.comprado_em).localeCompare(String(a.comprado_em)),
        ),
      };
    });
}

export function faltasAtivas(faltas: Falta[]): Falta[] {
  return faltas
    .filter((f) => !f.comprado_em)
    .sort((a, b) => a.criado_em.localeCompare(b.criado_em));
}

// ===== Banco (RLS: membro aprovado; funcionário só no turno) =====

export async function listarMateriais(): Promise<Material[]> {
  const consultar = (colunas: string) => supabase
    .from('materiais_loja')
    .select(colunas)
    .order('nome');
  let { data, error } = await consultar(
    'id,secao,grupo,nome,preco,quantidade,tipo,comprimento_barra,preco_barra,criado_em,atualizado_em',
  );
  // Banco ainda sem alguma coluna nova (migration não aplicada): lê sem
  // ela — tipo inferido pelo nome, barra no padrão de 6 m e preço da
  // barra no valor que a tela calculava antes — sem derrubar a aba.
  if (error && String(error.message).includes('preco_barra')) {
    ({ data, error } = await consultar(
      'id,secao,grupo,nome,preco,quantidade,tipo,comprimento_barra,criado_em,atualizado_em',
    ));
  }
  if (error && String(error.message).includes('comprimento_barra')) {
    ({ data, error } = await consultar(
      'id,secao,grupo,nome,preco,quantidade,tipo,criado_em,atualizado_em',
    ));
  }
  if (error && String(error.message).includes('grupo')) {
    ({ data, error } = await consultar(
      'id,secao,nome,preco,quantidade,tipo,criado_em,atualizado_em',
    ));
  }
  if (error) throw error;
  return ((data ?? []) as unknown as Record<string, unknown>[]).map((m) => ({
    id: String(m.id),
    secao: m.secao as SecaoCadastro,
    grupo: String(m.grupo ?? ''),
    nome: String(m.nome ?? ''),
    preco: Number(m.preco),
    quantidade: String(m.quantidade ?? ''),
    tipo: String(m.tipo ?? ''),
    comprimento_barra: comprimentoBarraValido(m.comprimento_barra),
    preco_barra: precoBarraDoMaterial({
      preco: Number(m.preco),
      comprimento_barra: m.comprimento_barra as number | null,
      preco_barra: m.preco_barra as number | null,
    }),
    criado_em: String(m.criado_em ?? ''),
    atualizado_em: String(m.atualizado_em ?? ''),
  }));
}

export async function salvarMaterial(material: {
  id?: string;
  secao: SecaoCadastro;
  nome: string;
  preco: number;
  quantidade?: string;
  tipo?: string;
  grupo?: string;
  comprimento_barra?: number;
  preco_barra?: number;
}): Promise<void> {
  const campos: Record<string, unknown> = {
    secao: material.secao,
    nome: material.nome.trim(),
    preco: material.preco,
    quantidade: material.secao === 'tintas' ? (material.quantidade ?? '').trim() : '',
    tipo: material.secao === 'tintas' ? (material.tipo ?? '').trim() : '',
    grupo: material.secao === 'fios_cabos' ? (material.grupo ?? '') : '',
    comprimento_barra: material.secao === 'tubos'
      ? comprimentoBarraValido(material.comprimento_barra)
      : null,
    // Manual: grava exatamente o digitado, sem derivar do preço/metro.
    preco_barra: material.secao === 'tubos'
      ? (material.preco_barra ?? null)
      : null,
  };
  const gravar = (c: Record<string, unknown>) => material.id
    ? supabase.from('materiais_loja').update(c).eq('id', material.id)
    : supabase.from('materiais_loja').insert(c);
  let { error } = await gravar(campos);
  if (error && String(error.message).includes('preco_barra')) {
    const { preco_barra: _precoBarra, ...semPrecoBarra } = campos;
    ({ error } = await gravar(semPrecoBarra));
  }
  if (error && String(error.message).includes('comprimento_barra')) {
    const { comprimento_barra: _barra, preco_barra: _precoBarra, ...semBarra } = campos;
    ({ error } = await gravar(semBarra));
  }
  if (error && String(error.message).includes('grupo')) {
    const { grupo: _grupo, comprimento_barra: _barra, preco_barra: _precoBarra, ...semGrupo } = campos;
    ({ error } = await gravar(semGrupo));
  }
  if (error) throw error;
}

export async function excluirMaterial(id: string): Promise<void> {
  const { error } = await supabase.from('materiais_loja').delete().eq('id', id);
  if (error) throw error;
}

export async function listarFaltas(): Promise<Falta[]> {
  const { data, error } = await supabase
    .from('lista_faltas')
    .select('id,nome,observacao,comprado_em,criado_em,atualizado_em')
    .order('criado_em');
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((f) => ({
    id: String(f.id),
    nome: String(f.nome ?? ''),
    observacao: String(f.observacao ?? ''),
    comprado_em: (f.comprado_em as string | null) ?? null,
    criado_em: String(f.criado_em ?? ''),
    atualizado_em: String(f.atualizado_em ?? ''),
  }));
}

export async function salvarFalta(falta: {
  id?: string;
  nome: string;
  observacao?: string;
}): Promise<void> {
  const campos = { nome: falta.nome.trim(), observacao: (falta.observacao ?? '').trim() };
  const { error } = falta.id
    ? await supabase.from('lista_faltas').update(campos).eq('id', falta.id)
    : await supabase.from('lista_faltas').insert(campos);
  if (error) throw error;
}

/** Quadradinho "comprado": marcar manda para o histórico do mês;
 *  desmarcar (no histórico) devolve para a lista ativa. */
export async function marcarFaltaComprada(id: string, comprado: boolean): Promise<void> {
  const { error } = await supabase
    .from('lista_faltas')
    .update({ comprado_em: comprado ? new Date().toISOString() : null })
    .eq('id', id);
  if (error) throw error;
}

export async function excluirFalta(id: string): Promise<void> {
  const { error } = await supabase.from('lista_faltas').delete().eq('id', id);
  if (error) throw error;
}
