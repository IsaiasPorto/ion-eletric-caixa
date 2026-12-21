// Regras e formatação do caixa. Tudo aqui é puro (sem rede), para poder ser testado.

export const FUSO = "America/Bahia";

export type Tipo = "entrada" | "saida";
export type Forma = "debito" | "credito" | "pix" | "dinheiro";

export const FORMAS: { valor: Forma; rotulo: string }[] = [
  { valor: "debito", rotulo: "Débito" },
  { valor: "credito", rotulo: "Crédito" },
  { valor: "pix", rotulo: "Pix" },
  { valor: "dinheiro", rotulo: "Dinheiro" },
];

export const MAX_PARCELAS = 24;

export function ehForma(v: string): v is Forma {
  return FORMAS.some((f) => f.valor === v);
}

export function rotuloForma(v: string): string {
  return FORMAS.find((f) => f.valor === v)?.rotulo ?? v;
}

export function rotuloTipo(v: string): string {
  return v === "entrada" ? "Entrada" : "Saída";
}

// ---------- Datas (sempre como texto AAAA-MM-DD, no fuso da loja) ----------

export function hojeBahia(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

export function dataValida(d: string | undefined): d is string {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const dt = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === d;
}

export function partesData(d: string): { ano: number; mes: number; dia: number } {
  const p = d.split("-").map(Number);
  return { ano: p[0] ?? 2000, mes: p[1] ?? 1, dia: p[2] ?? 1 };
}

function paraIso(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

function utc(ano: number, mes: number, dia: number): Date {
  return new Date(Date.UTC(ano, mes - 1, dia));
}

export function somarDias(d: string, n: number): string {
  const { ano, mes, dia } = partesData(d);
  return paraIso(utc(ano, mes, dia + n));
}

export function somarMeses(d: string, n: number): string {
  const { ano, mes } = partesData(d);
  return paraIso(utc(ano, mes + n, 1));
}

/**
 * Sábado que abre a semana da loja (sábado a sexta) que contém a data.
 * O sábado seguinte já pertence ao próximo ciclo semanal.
 */
export function inicioSemana(d: string): string {
  const { ano, mes, dia } = partesData(d);
  const dt = utc(ano, mes, dia);
  const desdeSabado = (dt.getUTCDay() + 1) % 7;
  return somarDias(d, -desdeSabado);
}

/** Posição do dia no ciclo da loja: sábado=0, domingo=1, ..., sexta=6. */
export function indiceDiaSemanaLoja(d: string): number {
  const { ano, mes, dia } = partesData(d);
  return (utc(ano, mes, dia).getUTCDay() + 1) % 7;
}

export function diasSemanaAtual(hoje: string = hojeBahia()): string[] {
  const ini = inicioSemana(hoje);
  return Array.from({ length: 7 }, (_, i) => somarDias(ini, i));
}

/** Dia futuro (America/Bahia) nunca recebe lançamento, nem do administrador. */
export function dataFutura(data: string, hoje: string = hojeBahia()): boolean {
  return data > hoje;
}

/**
 * Funcionário lança do sábado da semana atual da loja até hoje.
 * Administrador pode lançar em dias passados, mas nunca em dia futuro.
 * O fechamento do dia é tratado à parte.
 */
export function podeLancarNaData(data: string, papel: string | null, hoje: string = hojeBahia()): boolean {
  if (!dataValida(data) || !dataValida(hoje) || dataFutura(data, hoje)) return false;
  if (papel === "admin") return true;
  if (papel !== "funcionario") return false;
  return data >= inicioSemana(hoje) && data <= hoje;
}

export function inicioMes(d: string): string {
  const { ano, mes } = partesData(d);
  return paraIso(utc(ano, mes, 1));
}

export function fimMes(d: string): string {
  const { ano, mes } = partesData(d);
  return paraIso(utc(ano, mes + 1, 0));
}

export function diasDoMes(d: string): string[] {
  const fim = partesData(fimMes(d)).dia;
  const ini = inicioMes(d);
  return Array.from({ length: fim }, (_, i) => somarDias(ini, i));
}

export function formatarData(d: string): string {
  const { ano, mes, dia } = partesData(d);
  return `${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}/${ano}`;
}

export function formatarDataLonga(d: string): string {
  const { ano, mes, dia } = partesData(d);
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(utc(ano, mes, dia));
}

export function diaDaSemanaCurto(d: string): string {
  const { ano, mes, dia } = partesData(d);
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short" })
    .format(utc(ano, mes, dia))
    .replace(".", "");
}

export function nomeMes(mes: number, curto = false): string {
  const nome = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC",
    month: curto ? "short" : "long",
  })
    .format(utc(2024, mes, 1))
    .replace(".", "");
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

export function formatarHora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatarDataHora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

// ---------- Dinheiro ----------

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function formatarBRL(n: number): string {
  return brl.format(n);
}

export function formatarNumero(n: number): string {
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Lê "1.234,56", "1234,5", "50" ou "12.50" e devolve o número; null se não for um valor válido. */
export function parseValor(texto: string): number | null {
  let t = texto.replace(/R\$/gi, "").replace(/\s/g, "");
  if (t === "") return null;
  if (t.includes(",")) {
    // Se houver ponto de milhar, ele deve separar grupos de três.
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(t)) return null;
    t = t.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, "");
  }
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * Dinheiro agora é exato, tintim por tintim (Caixa físico): o valor precisa
 * ser formável com as denominações da gaveta, ou seja, múltiplo de R$ 0,05.
 * A regra antiga (só múltiplos de R$ 50) caiu em 2026-12-16 a pedido do
 * usuário; quem manda é o detalhamento por denominação.
 */
export function dinheiroValido(valor: number): boolean {
  const centavos = Math.round(valor * 100);
  return centavos > 0 && centavos % 5 === 0;
}

export const MSG_DINHEIRO =
  "Valor em dinheiro precisa ser formável com notas e moedas da gaveta (múltiplo de R$ 0,05). Confira o detalhamento por denominação.";

export interface RascunhoLancamento {
  tipo: Tipo;
  forma: Forma;
  valor: number | null;
  parcelas: number | null;
  descricao: string;
}

/** Devolve a mensagem de erro, ou null quando o lançamento pode ser salvo. */
export function validarLancamento(r: RascunhoLancamento): string | null {
  if (r.valor === null || !Number.isFinite(r.valor)) return "Informe um valor válido, por exemplo 125,90.";
  if (r.valor <= 0) return "O valor precisa ser maior que zero.";
  if (r.valor > 99_999_999) return "Valor alto demais.";
  if (r.forma === "dinheiro" && !dinheiroValido(r.valor)) {
    return MSG_DINHEIRO;
  }
  if (r.parcelas !== null) {
    if (r.forma !== "credito") return "Parcelas só valem para crédito.";
    if (!Number.isInteger(r.parcelas) || r.parcelas < 1 || r.parcelas > MAX_PARCELAS) {
      return `Parcelas devem ser um número de 1 a ${MAX_PARCELAS}.`;
    }
  }
  if (r.descricao.length > 200) return "Descrição com no máximo 200 caracteres.";
  return null;
}

// ---------- Totais ----------

export interface LinhaSoma {
  tipo: string;
  forma: string;
  total: number;
  qtd: number;
}

export interface Totais {
  entradas: number;
  saidas: number;
  saldo: number;
  qtd: number;
  porForma: Record<Forma, { entradas: number; saidas: number }>;
}

export function somar(linhas: LinhaSoma[]): Totais {
  const c = {
    entradas: 0,
    saidas: 0,
    qtd: 0,
    porForma: {
      debito: { entradas: 0, saidas: 0 },
      credito: { entradas: 0, saidas: 0 },
      pix: { entradas: 0, saidas: 0 },
      dinheiro: { entradas: 0, saidas: 0 },
    } satisfies Record<Forma, { entradas: number; saidas: number }>,
  };
  for (const l of linhas) {
    const centavos = Math.round(Number(l.total) * 100);
    const chave = l.tipo === "entrada" ? "entradas" : "saidas";
    c[chave] += centavos;
    c.qtd += l.qtd;
    if (ehForma(l.forma)) c.porForma[l.forma][chave] += centavos;
  }
  const r = (n: number) => n / 100;
  return {
    entradas: r(c.entradas),
    saidas: r(c.saidas),
    saldo: r(c.entradas - c.saidas),
    qtd: c.qtd,
    porForma: {
      debito: { entradas: r(c.porForma.debito.entradas), saidas: r(c.porForma.debito.saidas) },
      credito: { entradas: r(c.porForma.credito.entradas), saidas: r(c.porForma.credito.saidas) },
      pix: { entradas: r(c.porForma.pix.entradas), saidas: r(c.porForma.pix.saidas) },
      dinheiro: {
        entradas: r(c.porForma.dinheiro.entradas),
        saidas: r(c.porForma.dinheiro.saidas),
      },
    },
  };
}

export function agruparPorPeriodo(linhas: (LinhaSoma & { periodo: string })[]): Map<string, Totais> {
  const grupos = new Map<string, LinhaSoma[]>();
  for (const l of linhas) {
    const g = grupos.get(l.periodo);
    if (g) g.push(l);
    else grupos.set(l.periodo, [l]);
  }
  const out = new Map<string, Totais>();
  for (const [k, v] of grupos) out.set(k, somar(v));
  return out;
}

/** Metas consideram as entradas brutas (sem descontar saídas). */
export function progressoMeta(entradasBrutas: number, meta: number) {
  const percentual = meta > 0 ? (entradasBrutas / meta) * 100 : 0;
  return {
    percentual,
    restante: Math.max(0, Math.round((meta - entradasBrutas) * 100) / 100),
    atingida: meta > 0 && entradasBrutas >= meta,
  };
}

// ---------- Vendas anteriores ao site / fora do caixa ----------
// Valor manual mensal, configurado pelo administrador, para vendas que ainda
// NÃO estão lançadas no site. Ele entra na leitura da meta e aparece separado
// como "Valores anteriores"; nunca vira lançamento, saldo, ticket ou forma de
// pagamento. A regra contra dupla contagem é: só entra aqui o que ainda não
// está no site. Se uma venda externa depois for lançada, o administrador
// reduz este valor na mesma quantia.

export interface VendaAnteriorLike {
  ano: number;
  mes: number; // 1..12
  valor: number;
}

const centavosNaoNegativos = (n: number) => Math.max(0, Math.round((Number.isFinite(n) ? n : 0) * 100));

export function valorAnterioresMes(vendas: VendaAnteriorLike[], ano: number, mes: number): number {
  const item = vendas.find((v) => v.ano === ano && v.mes === mes);
  return item ? centavosNaoNegativos(item.valor) / 100 : 0;
}

export function somaAnterioresAno(vendas: VendaAnteriorLike[], ano: number): number {
  return vendas
    .filter((v) => v.ano === ano && v.mes >= 1 && v.mes <= 12)
    .reduce((acc, v) => acc + centavosNaoNegativos(v.valor), 0) / 100;
}

export interface DetalheAnteriorPeriodo {
  ano: number;
  mes: number;
  valorConfigurado: number;
  valorConsiderado: number;
  parcial: boolean;
}

/**
 * Quanto dos valores anteriores pertence ao período. Mês/ano exatos entram
 * inteiros. Num recorte parcial (semana/personalizado), rateia pelos dias do
 * mês cobertos, do mesmo jeito que a meta parcial já é rateada no BI; assim
 * uma semana não recebe o mês externo inteiro.
 */
export function detalheAnterioresPeriodo(
  vendas: VendaAnteriorLike[],
  inicio: string,
  fim: string,
): DetalheAnteriorPeriodo[] {
  if (!dataValida(inicio) || !dataValida(fim) || inicio > fim) return [];
  const detalhes: DetalheAnteriorPeriodo[] = [];
  let cursor = inicioMes(inicio);
  while (cursor <= fim) {
    const { ano, mes } = partesData(cursor);
    const configuradoC = centavosNaoNegativos(valorAnterioresMes(vendas, ano, mes));
    if (configuradoC > 0) {
      const iniMes = inicioMes(cursor);
      const fimDoMes = fimMes(cursor);
      const ini = inicio > iniMes ? inicio : iniMes;
      const fimTrecho = fim < fimDoMes ? fim : fimDoMes;
      const diasTrecho = Math.round((Date.parse(`${fimTrecho}T00:00:00Z`) - Date.parse(`${ini}T00:00:00Z`)) / 86_400_000) + 1;
      const diasMes = partesData(fimDoMes).dia;
      const consideradoC = Math.round(configuradoC * (diasTrecho / diasMes));
      detalhes.push({
        ano,
        mes,
        valorConfigurado: configuradoC / 100,
        valorConsiderado: consideradoC / 100,
        parcial: diasTrecho < diasMes,
      });
    }
    cursor = somarDias(fimMes(cursor), 1);
  }
  return detalhes;
}

export function valorAnterioresPeriodo(vendas: VendaAnteriorLike[], inicio: string, fim: string): number {
  return detalheAnterioresPeriodo(vendas, inicio, fim)
    .reduce((acc, d) => acc + Math.round(d.valorConsiderado * 100), 0) / 100;
}

/** Progresso da meta separando site, valores anteriores e total considerado. */
export function progressoMetaComAnteriores(entradasSite: number, valoresAnteriores: number, meta: number) {
  const siteC = centavosNaoNegativos(entradasSite);
  const anterioresC = centavosNaoNegativos(valoresAnteriores);
  const totalC = siteC + anterioresC;
  const base = progressoMeta(totalC / 100, meta);
  return {
    entradasSite: siteC / 100,
    valoresAnteriores: anterioresC / 100,
    totalConsiderado: totalC / 100,
    percentual: base.percentual,
    restante: base.restante,
    atingida: base.atingida,
  };
}

// ---------- Resumo em texto e CSV ----------

export function resumoTexto(titulo: string, t: Totais, rodape?: string, valoresAnteriores = 0): string {
  const linhas = [
    titulo,
    "",
    `Entradas no site: ${formatarBRL(t.entradas)}`,
    ...(valoresAnteriores > 0
      ? [
          `Valores anteriores (fora do site): ${formatarBRL(valoresAnteriores)}`,
          `Entradas consideradas p/ meta: ${formatarBRL(t.entradas + valoresAnteriores)}`,
        ]
      : []),
    `Saídas: ${formatarBRL(t.saidas)}`,
    `Saldo dos lançamentos: ${formatarBRL(t.saldo)}`,
    "",
    "Entradas por forma de pagamento",
    ...FORMAS.map((f) => `- ${f.rotulo}: ${formatarBRL(t.porForma[f.valor].entradas)}`),
  ];
  const saidas = FORMAS.filter((f) => t.porForma[f.valor].saidas > 0);
  if (saidas.length > 0) {
    linhas.push("", "Saídas por forma de pagamento");
    for (const f of saidas) linhas.push(`- ${f.rotulo}: ${formatarBRL(t.porForma[f.valor].saidas)}`);
  }
  linhas.push("", `Lançamentos: ${t.qtd}`);
  if (rodape) linhas.push(rodape);
  return linhas.join("\n");
}

export interface LinhaCsv {
  data: string;
  criado_em: string;
  tipo: string;
  valor: number;
  forma: string;
  parcelas: number | null;
  descricao: string;
  categoria: string;
  autor: string;
  alterado_em: string | null;
  retroativo?: boolean;
  comprovante?: string;
  comprovante_nome?: string;
}

function celula(v: string): string {
  // Evita que o Excel interprete o texto como fórmula.
  const seguro = /^[\s\u0000-\u001F]*[=+\-@|%]/.test(v) ? `'${v}` : v;
  return `"${seguro.replace(/"/g, '""')}"`;
}

export interface ResumoCsvAnteriores {
  rotulo: string;
  valor: number;
}

export interface ResumoCsvCaixaFisico {
  total: number;
  totalNotas: number;
  totalMoedas: number;
  itens: { rotulo: string; tipo: string; quantidade: number; subtotal: number }[];
}

export function gerarCsv(
  linhas: LinhaCsv[],
  anteriores: ResumoCsvAnteriores[] = [],
  caixaFisico?: ResumoCsvCaixaFisico | null,
): string {
  const cab = [
    "Data",
    "Hora",
    "Tipo",
    "Valor",
    "Forma",
    "Parcelas",
    "Descrição",
    "Categoria",
    "Lançado por",
    "Alterado em",
    "Retroativo",
    "Comprovante",
    "Nome do comprovante",
  ];
  const corpo = linhas.map((l) =>
    [
      formatarData(l.data),
      formatarHora(l.criado_em),
      rotuloTipo(l.tipo),
      formatarNumero(Number(l.valor)),
      rotuloForma(l.forma),
      l.parcelas ? String(l.parcelas) : "",
      celula(l.descricao),
      celula(l.categoria),
      celula(l.autor),
      l.alterado_em ? formatarDataHora(l.alterado_em) : "",
      l.retroativo ? "Sim" : "Não",
      l.comprovante ?? "Não",
      celula(l.comprovante_nome ?? ""),
    ].join(";"),
  );
  const resumoAnteriores = anteriores
    .filter((a) => a.valor > 0)
    .flatMap((a) => [
      "",
      ["Resumo separado — não é lançamento", "", "", "", "", "", celula(a.rotulo), "", "", "", "", "", ""].join(";"),
      ["Valores anteriores", "", "Entrada considerada p/ meta", formatarNumero(a.valor), "Fora do site", "", celula("Valor manual configurado pelo administrador; não duplicar com lançamentos"), "", "", "", "", "", ""].join(";"),
    ]);
  const resumoCaixaFisico = caixaFisico
    ? [
        "",
        ["Caixa físico — gaveta agora (valor à parte, não é lançamento do período)", "", "", "", "", "", celula("Dinheiro físico atual na gaveta; não entra nem sai do saldo do período"), "", "", "", "", "", ""].join(";"),
        ...caixaFisico.itens
          .filter((i) => i.quantidade > 0)
          .map((i) => [`${i.tipo === 'nota' ? 'Nota' : 'Moeda'} de ${i.rotulo}`, "", `${i.quantidade}×`, formatarNumero(i.subtotal), "Dinheiro físico na gaveta", "", celula("Quantidade atual na gaveta"), "", "", "", "", "", ""].join(";")),
        ["Total em notas", "", "", formatarNumero(caixaFisico.totalNotas), "Dinheiro físico na gaveta", "", "", "", "", "", "", "", ""].join(";"),
        ["Total em moedas", "", "", formatarNumero(caixaFisico.totalMoedas), "Dinheiro físico na gaveta", "", "", "", "", "", "", "", ""].join(";"),
        ["Total na gaveta", "", "", formatarNumero(caixaFisico.total), "Dinheiro físico na gaveta", "", celula("Não somar com os lançamentos do período"), "", "", "", "", "", ""].join(";"),
      ]
    : [];
  return "\uFEFF" + [cab.join(";"), ...corpo, ...resumoAnteriores, ...resumoCaixaFisico].join("\r\n");
}

export function baixarArquivo(nome: string, conteudo: string, tipo = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function traduzirErro(e: unknown): string {
  const msg =
    e && typeof e === "object" && "message" in e && typeof e.message === "string" ? e.message : "";
  if (/^Nenhum registro foi alterado\.|^Os registros mudaram durante o carregamento\.|^O banco ainda não tem todas as colunas de Materiais\.|^Muitos registros para carregar\./.test(msg)) return msg;
  if (msg.includes("dinheiro_multiplo_de_50")) return MSG_DINHEIRO;
  if (msg.includes("Este dia está fechado")) {
    return "Este dia está fechado. Só o administrador pode alterar.";
  }
  if (msg.includes("dia futuro")) {
    return "Não é possível lançar em dia futuro. Espere o dia chegar.";
  }
  if (msg.includes("semana atual")) {
    return "Funcionário só pode lançar do sábado da semana atual até hoje.";
  }
  if (msg.includes("Acesso não liberado")) {
    return "Seu acesso ainda não foi liberado. Se a conta acabou de ser criada, aguarde o administrador aprovar; funcionário também só entra no horário do turno (segunda a sexta, 07:00–17:30; sábado, 07:00–12:30).";
  }
  if (msg.includes("Fora do horário de acesso")) return msg;
  const funcaoSemPermissao = msg.match(/permission denied for function ([a-z0-9_]+)/i);
  if (funcaoSemPermissao) {
    return `Faltou uma permissão interna do sistema (${funcaoSemPermissao[1]}). Isso é erro de configuração, não da sua conta: avise o administrador. O restante do caixa continua disponível.`;
  }
  if (/permission denied for table ([a-z0-9_]+)/i.test(msg)) {
    const tabela = msg.match(/permission denied for table ([a-z0-9_]+)/i)?.[1];
    return `Faltou uma permissão interna do sistema na tabela ${tabela}. Isso é erro de configuração, não da sua conta: avise o administrador.`;
  }
  if (/row-level security/i.test(msg)) {
    return "O banco recusou esta ação para o seu tipo de acesso. Confira se você está no horário do turno e se a ação é permitida para o seu papel; se estiver tudo certo, avise o administrador.";
  }
  if (/permission denied/i.test(msg)) {
    return "O banco recusou esta ação por falta de permissão interna. Avise o administrador informando o que você estava fazendo.";
  }
  if (msg.startsWith("Este lançamento já foi registrado com dados diferentes")) return msg;
  if (/^Conflito de edição:|já foi cadastrad[oa] com dados diferentes|Bandeira não cadastrada|Bandeira inválida|Desconto manual inválido|Taxa do cartão inválida|Parcelas devem ser|Data de recebimento inválida|Só o administrador pode ajustar a data|Horário da venda|Muitas solicitações deste aparelho/.test(msg)) return msg;
  if (msg.includes("client_id")) return "Este lançamento já foi registrado.";
  if (msg.includes("categorias_nome_key")) return "Já existe uma categoria com esse nome.";
  if (msg.includes("fechamentos_pkey")) return "Este dia já está fechado.";
  if (/violates check constraint/i.test(msg)) return "Algum campo tem um valor inválido.";
  if (/failed to fetch|network|abort|timeout/i.test(msg)) return "Sem resposta do servidor do caixa. Verifique a internet e tente de novo; se continuar, pode ser instabilidade ou bloqueio da rede.";
  if (/comprovante|Remova o comprovante|arquivo recebido|envio do comprovante/i.test(msg)) return msg;
  if (/gaveta|denomina|Caixa físico|contagem/i.test(msg)) return msg;
  if (/vendas anteriores|Valor anterior|Mês de referência/i.test(msg)) return msg;
  if (/administrador|Perfil inválido|Usuário não encontrado|É preciso estar logado|Informe seu nome|Solicitação inválida|Muitas solicitações|Solicite o acesso|Acesso não liberado|Aparelho não aprovado/.test(msg)) {
    return msg;
  }
  return "Não foi possível concluir. Tente novamente.";
}

export interface NoPeriodo {
  chave: string;
  total: Totais;
}

/** Agrupa linhas de resumo em nós ordenados (meses ou dias) para a lista hierárquica. */
export function agruparNos(linhas: (LinhaSoma & { periodo: string })[]): NoPeriodo[] {
  return Array.from(agruparPorPeriodo(linhas).entries())
    .map(([chave, total]) => ({ chave, total }))
    .sort((a, b) => a.chave.localeCompare(b.chave));
}
