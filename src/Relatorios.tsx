import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  FORMAS,
  diaDaSemanaCurto,
  formatarBRL,
  formatarData,
  hojeBahia,
  nomeMes,
  partesData,
  rotuloForma,
  somar,
  type Totais,
} from './lib/caixa';
import {
  calcularBI,
  linhasPowerBI,
  periodoPreset,
  type GrupoBI,
  type PeriodoBI,
  type PresetPeriodo,
} from './lib/bi';
import { baixarBlob, gerarPdfRelatorio, gerarXlsxPowerBI } from './lib/exportacao';
import {
  resolverPeriodoExportacao,
  sufixoArquivoPeriodo,
  type EscolhaPeriodoExportacao,
  type OpcaoPeriodoExportacao,
} from './lib/exportacaoPeriodo';
import { ValorAnimado, ValorBRL, ValorPercentual } from './lib/valorAnimado';
import {
  calcularHorariosPico,
  periodoHorariosPico,
  type EscopoHorariosPico,
} from './lib/horariosPico';
import { Carrossel } from './lib/Carrossel';
import { useTravarRolagemFundo } from './lib/rolagem';
import { ListaLancamentos, TotaisNo } from './App';
import {
  exportarLancamentos,
  listarFechamentos,
  listarMetas,
  listarVendasAnterioresPeriodo,
  type Categoria,
  type Eu,
  type Fechamento,
  type Lancamento,
  type Meta,
  type Pessoa,
  type VendaAnterior,
} from './lib/dados';

interface Props {
  categorias: Categoria[];
  pessoas: Pessoa[];
  nomeCategoria: (id: string) => string;
  nomePessoa: (id: string | null) => string;
  eu: Eu;
  avisar: (texto: string, erro?: boolean) => void;
  recarregar: () => Promise<void>;
}

type VisaoRelatorios = 'resumo' | 'agrupado' | 'lancamentos';

// Exports enxutos (avaliação 2026-12-17, item 7): só PDF para mostrar e
// planilha Excel (.xlsx) para o contador. Word, CSV Power BI e CSV
// detalhado saíram da tela; as funções internas de planilha/PDF ficam.
type FormatoRelatorio = 'pdf' | 'planilha';
const ROTULOS_FORMATO_RELATORIO: Record<FormatoRelatorio, string> = {
  pdf: 'PDF',
  planilha: 'Planilha Excel (.xlsx)',
};

/**
 * Aposentadoria dos "valores anteriores" (avaliação 2026-12-17, item 13):
 * eles foram um remendo para o mês em que o site começou no meio. A tela
 * de Relatórios mostra até 31/01/2027; depois disso some da tela (KPIs,
 * gráficos, meta e tabela), sem apagar os dados nem a tabela no banco —
 * o histórico continua exportável e o cadastro em Configurações segue lá
 * para conferência.
 */
export const DATA_FIM_VALORES_ANTERIORES_UI = '2027-01-31';
export function valoresAnterioresVisiveis(hoje: string): boolean {
  return hoje <= DATA_FIM_VALORES_ANTERIORES_UI;
}

const VISOES: { valor: VisaoRelatorios; rotulo: string }[] = [
  { valor: 'resumo', rotulo: 'Resumo' },
  { valor: 'agrupado', rotulo: 'Agrupado' },
  { valor: 'lancamentos', rotulo: 'Lançamentos' },
];

const PRESETS: { valor: PresetPeriodo; rotulo: string; rotuloCurto?: string }[] = [
  { valor: 'dia', rotulo: 'Dia' },
  { valor: 'semana', rotulo: 'Semana' },
  { valor: 'mes', rotulo: 'Mês' },
  { valor: 'ano', rotulo: 'Ano' },
  { valor: 'personalizado', rotulo: 'Personalizado', rotuloCurto: 'Personal.' },
];

// Paleta vibrante dos gráficos: cada forma com uma cor bem diferente da
// outra (laranja, ciano, verde, azul e roxo), sem tons de marrom parecidos.
const CORES_FORMA: Record<string, string> = {
  'valores-anteriores': '#f97316',
  pix: '#06b6d4',
  dinheiro: '#16a34a',
  debito: '#2563eb',
  credito: '#9333ea',
};
const CORES_GRAFICO = ['#f97316', '#06b6d4', '#16a34a', '#2563eb', '#9333ea', '#ec4899', '#eab308'];

// Relatórios é a casa única dos números: um só filtro (período, texto,
// tipo, forma, categoria, autor) e um só conjunto de dados alimentam três
// jeitos de olhar — Resumo (números e gráficos), Agrupado (mês → dia, só
// totais) e Lançamentos (a lista da busca). Nada se repete em três telas.
export default function Relatorios({ categorias, pessoas, nomeCategoria, nomePessoa, eu, avisar, recarregar }: Props) {
  const hoje = hojeBahia();
  const [preset, setPreset] = useState<PresetPeriodo>('mes');
  const [referencia, setReferencia] = useState(hoje);
  const [inicioCustom, setInicioCustom] = useState(hoje.slice(0, 8) + '01');
  const [fimCustom, setFimCustom] = useState(hoje);
  const [forma, setForma] = useState('');
  const [categoria, setCategoria] = useState('');
  const [autor, setAutor] = useState('');
  const [texto, setTexto] = useState('');
  const [tipo, setTipo] = useState('');
  const [visao, setVisao] = useState<VisaoRelatorios>('resumo');
  const [diaFoco, setDiaFoco] = useState<string | null>(null);
  const [pagina, setPagina] = useState(1);
  const [mesesAbertos, setMesesAbertos] = useState<Set<string> | null>(null);
  // Snapshot do que está na tela: ao trocar período/filtro, o relatório
  // anterior continua visível (só esmaecido) até o novo chegar. Sem isso o
  // conteúdo colapsava para um "Preparando..." baixinho, a página encolhia
  // e o navegador puxava a rolagem para o topo (o glitch do vídeo).
  const [exibido, setExibido] = useState<{
    linhas: Lancamento[]; metas: Meta[]; vendasAnteriores: VendaAnterior[]; periodo: PeriodoBI; filtrosTexto: string; chave: string;
    fechamentos: Fechamento[];
  } | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [exportando, setExportando] = useState('');
  const [folhaExportacao, setFolhaExportacao] = useState<{ formato: FormatoRelatorio; escolha: EscolhaPeriodoExportacao } | null>(null);
  const gatilhoExportacaoRef = useRef<HTMLElement | null>(null);
  const [erroCarga, setErroCarga] = useState(false);
  const cargaRef = useRef(0);
  const [escopoHorarios, setEscopoHorarios] = useState<EscopoHorariosPico>('semana');
  const [horarios, setHorarios] = useState<{
    periodo: ReturnType<typeof periodoHorariosPico>;
    linhas: Lancamento[];
    chave: string;
  } | null>(null);
  const [carregandoHorarios, setCarregandoHorarios] = useState(true);
  const [erroHorarios, setErroHorarios] = useState(false);
  const cargaHorariosRef = useRef(0);

  const periodo: PeriodoBI = useMemo(() => {
    if (preset === 'personalizado') {
      const inicio = inicioCustom <= fimCustom ? inicioCustom : fimCustom;
      const fim = inicioCustom <= fimCustom ? fimCustom : inicioCustom;
      return { inicio, fim, titulo: `${formatarData(inicio)} a ${formatarData(fim)}` };
    }
    return periodoPreset(preset, referencia);
  }, [fimCustom, inicioCustom, preset, referencia]);

  const buscarDados = useCallback(async (periodoAlvo: PeriodoBI) => {
    const anoInicio = partesData(periodoAlvo.inicio).ano;
    const anoFim = partesData(periodoAlvo.fim).ano;
    const anos = Array.from({ length: anoFim - anoInicio + 1 }, (_, i) => anoInicio + i);
    const [dados, metasPorAno, vendasAnteriores, fechamentos] = await Promise.all([
      exportarLancamentos({
        inicio: periodoAlvo.inicio,
        fim: periodoAlvo.fim,
        ...(forma ? { forma } : {}),
        ...(categoria ? { categoria } : {}),
        ...(autor ? { autor } : {}),
      }),
      Promise.all(anos.map((ano) => listarMetas(ano))),
      // Com filtro de forma/categoria/autor, o valor manual não tem como
      // pertencer ao recorte; ele fica fora para não distorcer a leitura.
      forma || categoria || autor
        ? Promise.resolve([] as VendaAnterior[])
        : listarVendasAnterioresPeriodo(periodoAlvo.inicio, periodoAlvo.fim),
      // Caixa físico não mora mais em Relatórios (item 9): fica na
      // sub-aba Caixa → Caixa físico e no PDF do montador do administrador.
      listarFechamentos(periodoAlvo.inicio, periodoAlvo.fim).catch(() => [] as Fechamento[]),
    ]);
    const textoFiltros = [
      `Período: ${periodoAlvo.titulo}`,
      forma ? `Forma: ${rotuloForma(forma)}` : 'Todas as formas de pagamento',
      categoria ? `Categoria: ${nomeCategoria(categoria)}` : 'Todas as categorias',
      autor ? `Autor: ${nomePessoa(autor)}` : 'Todos os autores',
      ...(valoresAnterioresVisiveis(hojeBahia())
        ? [forma || categoria || autor
          ? 'Valores anteriores fora deste recorte filtrado'
          : 'Valores anteriores separados quando configurados']
        : []),
    ].join(' · ');
    return { linhas: dados, metas: metasPorAno.flat(), vendasAnteriores, filtrosTexto: textoFiltros, fechamentos };
  }, [autor, categoria, forma, nomeCategoria, nomePessoa]);

  const carregar = useCallback(async () => {
    const carga = ++cargaRef.current;
    const dias = (Date.parse(`${periodo.fim}T00:00:00Z`) - Date.parse(`${periodo.inicio}T00:00:00Z`)) / 86_400_000;
    if (!Number.isFinite(dias) || dias < 0 || dias > 366 * 5) {
      setCarregando(false); setErroCarga(true);
      avisar('Escolha um período válido de no máximo 5 anos para o relatório.', true);
      return;
    }
    setCarregando(true);
    try {
      const dados = await buscarDados(periodo);
      if (carga !== cargaRef.current) return;
      setErroCarga(false);
      setExibido({
        ...dados,
        periodo,
        chave: `${periodo.inicio}|${periodo.fim}|${forma}|${categoria}|${autor}`,
      });
    } catch {
      if (carga === cargaRef.current) { setErroCarga(true); avisar('Não foi possível carregar o relatório. Exportações bloqueadas até atualizar com sucesso.', true); }
    } finally {
      if (carga === cargaRef.current) setCarregando(false);
    }
  }, [autor, buscarDados, categoria, forma, periodo, avisar]);

  useEffect(() => { void carregar(); }, [carregar]);

  // Horários de pico têm período próprio (semana atual da loja ou mês
  // atual), para a leitura não depender do período escolhido acima.
  // Forma, categoria, autor e busca do filtro superior continuam valendo;
  // tipo não, porque o gráfico conta somente entradas/vendas.
  useEffect(() => {
    const carga = ++cargaHorariosRef.current;
    const periodoHorarios = periodoHorariosPico(escopoHorarios, hoje);
    const chave = `${escopoHorarios}|${periodoHorarios.inicio}|${periodoHorarios.fim}|${forma}|${categoria}|${autor}|${texto.trim().toLowerCase()}`;
    setCarregandoHorarios(true);
    const temporizador = window.setTimeout(() => {
      void exportarLancamentos({
        inicio: periodoHorarios.inicio,
        fim: periodoHorarios.fim,
        tipo: 'entrada',
        ...(forma ? { forma } : {}),
        ...(categoria ? { categoria } : {}),
        ...(autor ? { autor } : {}),
        ...(texto.trim() ? { texto: texto.trim() } : {}),
      }).then((linhasHorarios) => {
        if (carga !== cargaHorariosRef.current) return;
        setErroHorarios(false);
        setHorarios({ periodo: periodoHorarios, linhas: linhasHorarios, chave });
      }).catch(() => {
        if (carga === cargaHorariosRef.current) setErroHorarios(true);
      }).finally(() => {
        if (carga === cargaHorariosRef.current) setCarregandoHorarios(false);
      });
    }, texto.trim() ? 300 : 0);
    return () => window.clearTimeout(temporizador);
  }, [autor, categoria, escopoHorarios, forma, hoje, texto]);

  const periodoExibido = exibido?.periodo ?? periodo;
  const linhas = useMemo(() => {
    const termo = texto.trim().toLowerCase();
    return (exibido?.linhas ?? []).filter((l) =>
      (!tipo || l.tipo === tipo) &&
      (!termo || l.descricao.toLowerCase().includes(termo)));
  }, [exibido, texto, tipo]);
  const mostrarAnteriores = valoresAnterioresVisiveis(hoje);
  const resumo = useMemo(
    () => calcularBI(linhas, periodoExibido, exibido?.metas ?? [], nomeCategoria, nomePessoa,
      texto.trim() || tipo || !mostrarAnteriores ? [] : exibido?.vendasAnteriores ?? []),
    [linhas, periodoExibido, exibido, nomeCategoria, nomePessoa, texto, tipo, mostrarAnteriores],
  );
  const filtrosTexto = (exibido?.filtrosTexto ?? `Período: ${periodo.titulo}`)
    + (texto.trim() ? ` · Texto: “${texto.trim()}”` : '')
    + (tipo ? ` · Tipo: ${tipo === 'entrada' ? 'Entradas' : 'Saídas'}` : '');

  // Agrupado: mês → dia, só totais, derivados das mesmas linhas filtradas.
  const agrupado = useMemo(() => {
    const porMes = new Map<string, Map<string, Lancamento[]>>();
    for (const l of linhas) {
      const mesChave = l.data.slice(0, 7);
      if (!porMes.has(mesChave)) porMes.set(mesChave, new Map());
      const dias = porMes.get(mesChave)!;
      if (!dias.has(l.data)) dias.set(l.data, []);
      dias.get(l.data)!.push(l);
    }
    const totalDe = (ls: Lancamento[]): Totais =>
      somar(ls.map((l) => ({ tipo: l.tipo, forma: l.forma, total: l.valor, qtd: 1 })));
    return [...porMes.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([mesChave, dias]) => {
        const todas = [...dias.values()].flat();
        return {
          mesChave,
          total: totalDe(todas),
          dias: [...dias.entries()]
            .sort((a, b) => b[0].localeCompare(a[0]))
            .map(([dia, ls]) => ({ dia, total: totalDe(ls) })),
        };
      });
  }, [linhas]);
  const mesesVisiveis = mesesAbertos ?? new Set(agrupado[0] ? [agrupado[0].mesChave] : []);

  const linhasLista = useMemo(
    () => (diaFoco ? linhas.filter((l) => l.data === diaFoco) : linhas),
    [linhas, diaFoco],
  );
  const totalPaginas = Math.max(1, Math.ceil(linhasLista.length / 50));
  const paginaAtual = Math.min(pagina, totalPaginas);
  const linhasPagina = linhasLista.slice((paginaAtual - 1) * 50, paginaAtual * 50);
  const diasFechados = useMemo(
    () => new Set((exibido?.fechamentos ?? []).map((f) => f.data)),
    [exibido],
  );

  function abrirDia(dia: string) {
    setDiaFoco(dia);
    setPagina(1);
    setVisao('lancamentos');
  }

  function abrirExportacao(formato: FormatoRelatorio, gatilho: HTMLElement) {
    gatilhoExportacaoRef.current = gatilho;
    setFolhaExportacao({
      formato,
      escolha: {
        opcao: preset,
        referencia,
        meses: 3,
        inicioCustom,
        fimCustom,
      },
    });
  }

  function fecharExportacao() {
    if (exportando) return;
    setFolhaExportacao(null);
    requestAnimationFrame(() => gatilhoExportacaoRef.current?.focus());
  }

  async function confirmarExportacao() {
    if (!folhaExportacao || exportando) return;
    const resolvido = resolverPeriodoExportacao(folhaExportacao.escolha, hoje);
    if (!resolvido.periodo) {
      avisar(resolvido.erro, true);
      return;
    }
    const periodoExportacao = resolvido.periodo;
    const formato = folhaExportacao.formato;
    setExportando(formato);
    try {
      // Busca de novo no período escolhido: a tela pode estar em outro
      // recorte, e o arquivo precisa respeitar a escolha da folha.
      const dadosBrutos = await buscarDados(periodoExportacao);
      const termo = texto.trim().toLowerCase();
      const dados = {
        ...dadosBrutos,
        linhas: dadosBrutos.linhas.filter((l) =>
          (!tipo || l.tipo === tipo) && (!termo || l.descricao.toLowerCase().includes(termo))),
        vendasAnteriores: texto.trim() || tipo ? [] : dadosBrutos.vendasAnteriores,
      };
      const resumoExportacao = calcularBI(
        dados.linhas, periodoExportacao, dados.metas, nomeCategoria, nomePessoa, dados.vendasAnteriores,
      );
      const baseNome = `ion-eletric-relatorio-${sufixoArquivoPeriodo(periodoExportacao)}`;
      if (formato === 'pdf') {
        baixarBlob(`${baseNome}.pdf`, gerarPdfRelatorio({
          periodoTitulo: periodoExportacao.titulo,
          filtrosTexto: dados.filtrosTexto,
          geradoEm: new Date(),
          resumo: resumoExportacao,
        }));
        avisar(`PDF de ${periodoExportacao.titulo} baixado.`);
      } else {
        const linhasPlanilha = linhasPowerBI(dados.linhas, nomeCategoria, nomePessoa);
        baixarBlob(
          `${baseNome}-planilha.xlsx`,
          gerarXlsxPowerBI(linhasPlanilha, resumoExportacao, periodoExportacao.titulo, dados.filtrosTexto),
        );
        avisar(`Planilha de ${periodoExportacao.titulo} baixada em Excel (.xlsx).`);
      }
      setFolhaExportacao(null);
      requestAnimationFrame(() => gatilhoExportacaoRef.current?.focus());
    } catch {
      avisar('Não foi possível gerar a exportação. Confira a conexão e tente de novo.', true);
    } finally {
      setExportando('');
    }
  }

  return (
    <section className="bi" aria-labelledby="bi-titulo">
      <div className="cabecalho-periodo bi-cabecalho">
        <div>
          <p className="sobretitulo">Relatórios · BI da loja</p>
          <h1 id="bi-titulo">Números que <em>contam</em></h1>
          <p className="atualizado">Uma leitura simples do caixa: o que entrou, o que saiu, de onde veio e como está a meta.</p>
        </div>
        <div className="bi-exportacoes" aria-label="Exportar relatório">
          <button className="botao primario" disabled={carregando || erroCarga || exportando !== ''} onClick={(e) => abrirExportacao('pdf', e.currentTarget)}>
            {exportando === 'pdf' ? 'Gerando PDF…' : 'Baixar PDF'}
          </button>
          <button className="botao secundario" disabled={carregando || erroCarga || exportando !== ''} onClick={(e) => abrirExportacao('planilha', e.currentTarget)}>
            {exportando === 'planilha' ? 'Gerando planilha…' : 'Baixar planilha Excel'}
          </button>
        </div>
      </div>

      <form className={`cartao bi-filtros${preset === 'personalizado' ? ' personalizado' : ''}`} onSubmit={(e) => { e.preventDefault(); void carregar(); }}>

        {preset === 'personalizado' ? (
          <>
            <label><span>De</span><input type="date" value={inicioCustom} max={hoje} onChange={(e) => { if (e.target.value && e.target.value <= hoje) setInicioCustom(e.target.value); }} /></label>
            <label><span>Até</span><input type="date" value={fimCustom} max={hoje} onChange={(e) => { if (e.target.value && e.target.value <= hoje) setFimCustom(e.target.value); }} /></label>
          </>
        ) : (
          <label>
            <span>{preset === 'ano' ? 'Ano' : preset === 'mes' ? 'Mês' : 'Data de referência'}</span>
            <input
              type={preset === 'ano' ? 'number' : preset === 'mes' ? 'month' : 'date'}
              min={preset === 'ano' ? 2000 : undefined}
              max={preset === 'ano' ? partesData(hoje).ano : preset === 'mes' ? hoje.slice(0, 7) : hoje}
              value={preset === 'ano' ? partesData(referencia).ano : preset === 'mes' ? referencia.slice(0, 7) : referencia}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                if (preset === 'ano' && !/^\d{4}$/.test(v)) return;
                const anoNum = Number(v);
                if (preset === 'ano' && (anoNum < 2000 || anoNum > partesData(hoje).ano)) return;
                const nova = preset === 'ano' ? `${v}-01-01` : preset === 'mes' ? `${v}-01` : v;
                if (nova <= hoje) setReferencia(nova);
              }}
            />
          </label>
        )}

        <label className="bi-filtro-texto">
          <span>Buscar na descrição</span>
          <input value={texto} onChange={(e) => { setTexto(e.target.value); setPagina(1); }} placeholder="Ex.: venda, fornecedor…" />
        </label>
        <label>
          <span>Tipo</span>
          <select value={tipo} onChange={(e) => { setTipo(e.target.value); setPagina(1); }}>
            <option value="">Todos</option>
            <option value="entrada">Entradas</option>
            <option value="saida">Saídas</option>
          </select>
        </label>
        <label>
          <span>Forma de pagamento</span>
          <select value={forma} onChange={(e) => setForma(e.target.value)}>
            <option value="">Todas</option>
            {FORMAS.map((f) => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}
          </select>
        </label>
        <label>
          <span>Categoria</span>
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="">Todas</option>
            {categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}{c.ativa ? '' : ' (inativa)'}</option>)}
          </select>
        </label>
        <label>
          <span>Autor</span>
          <select value={autor} onChange={(e) => setAutor(e.target.value)}>
            <option value="">Todos</option>
            {pessoas.filter((p) => p.papel).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </label>
        <button className="botao primario bi-atualizar" disabled={carregando}>{carregando ? 'Atualizando…' : 'Atualizar'}</button>

        <Carrossel dependencia={preset} className="bi-presets" ariaLabel="Período do relatório">
          {PRESETS.map((p) => (
            <button
              key={p.valor}
              type="button"
              aria-pressed={preset === p.valor}
              className={preset === p.valor ? 'ativo' : ''}
              onClick={() => setPreset(p.valor)}
            >
              {p.rotuloCurto ? <><span className="rotulo-longo">{p.rotulo}</span><span className="rotulo-curto">{p.rotuloCurto}</span></> : p.rotulo}
            </button>
          ))}
        </Carrossel>
      </form>

      <p className="bi-filtros-texto">{filtrosTexto}{carregando && exibido ? <span className="atualizando-rotulo" role="status"> · Atualizando…</span> : null}</p>

      <div className="segmentado subabas-relatorios" role="tablist" aria-label="Jeito de olhar os relatórios">
        {VISOES.map((item) => (
          <button
            key={item.valor}
            type="button"
            role="tab"
            aria-selected={visao === item.valor}
            className={visao === item.valor ? 'ativo' : ''}
            onClick={() => setVisao(item.valor)}
          >
            {item.rotulo}
          </button>
        ))}
      </div>

      {!exibido ? (
        <EsqueletoRelatorio />
      ) : visao === 'agrupado' ? (
        <section className={`cartao hierarquia troca-conteudo${carregando ? ' conteudo-atualizando' : ''}`} aria-busy={carregando} aria-label="Lançamentos agrupados por mês e dia">
          {agrupado.length === 0 ? (
            <div className="vazio"><strong>Nenhum lançamento neste recorte</strong><p>Nada combina com esses filtros. Ajuste o período ou limpe a busca no filtro acima.</p></div>
          ) : agrupado.map((mes) => {
            const aberto = mesesVisiveis.has(mes.mesChave);
            const { ano: anoMes, mes: numeroMes } = partesData(`${mes.mesChave}-01`);
            return (
              <div key={mes.mesChave} className="no-mes">
                <button
                  type="button"
                  className="no-cabecalho"
                  aria-expanded={aberto}
                  onClick={() => setMesesAbertos((atual) => {
                    const novo = new Set(atual ?? mesesVisiveis);
                    if (novo.has(mes.mesChave)) novo.delete(mes.mesChave); else novo.add(mes.mesChave);
                    return novo;
                  })}
                >
                  <span className="no-seta" aria-hidden="true">{'▸'}</span>
                  <span className="no-titulo"><strong>{nomeMes(numeroMes)} de {anoMes}</strong><small>{mes.total.qtd} lançamento(s)</small></span>
                  <TotaisNo total={mes.total} />
                </button>
                {aberto && (
                  <div className="no-dias">
                    {mes.dias.map(({ dia, total }) => (
                      <div key={dia} className="no-dia">
                        <button type="button" className="no-cabecalho dia" onClick={() => abrirDia(dia)} title="Ver os lançamentos deste dia">
                          <span className="no-seta" aria-hidden="true">{'›'}</span>
                          <span className="no-titulo"><strong>{formatarData(dia)}</strong><small>{diaDaSemanaCurto(dia)}{diasFechados.has(dia) ? ' · fechado 🔒' : ''} · {total.qtd} lançamento(s)</small></span>
                          <TotaisNo total={total} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ) : visao === 'lancamentos' ? (
        <section className={`troca-conteudo${carregando ? ' conteudo-atualizando' : ''}`} aria-busy={carregando} aria-label="Lançamentos encontrados">
          <div className="relatorios-lista-topo">
            <p className="resultado-busca">
              {linhasLista.length} lançamento(s){diaFoco ? <> em <strong>{formatarData(diaFoco)}</strong></> : ' neste recorte'}
              {totalPaginas > 1 ? ` · página ${paginaAtual} de ${totalPaginas}` : ''}
            </p>
            <div className="acoes">
              {diaFoco && <button type="button" className="botao secundario pequeno" onClick={() => { setDiaFoco(null); setPagina(1); }}>Ver o período todo</button>}
            </div>
          </div>
          <ListaLancamentos
            linhas={linhasPagina}
            nomeCategoria={nomeCategoria}
            nomePessoa={nomePessoa}
            eu={eu}
            diasFechados={diasFechados}
            categorias={categorias}
            avisar={avisar}
            recarregar={async () => { await recarregar(); await carregar(); }}
            vazio="Nenhum lançamento combina com esses filtros."
            mostrarData
          />
          {totalPaginas > 1 && (
            <div className="paginacao">
              <button className="botao secundario" disabled={paginaAtual <= 1} onClick={() => setPagina(paginaAtual - 1)}>Anterior</button>
              <span>Página {paginaAtual}</span>
              <button className="botao secundario" disabled={paginaAtual >= totalPaginas} onClick={() => setPagina(paginaAtual + 1)}>Próxima</button>
            </div>
          )}
        </section>
      ) : (
        <div key={exibido.chave} className={`troca-conteudo${carregando ? ' conteudo-atualizando' : ''}`} aria-busy={carregando}>
          <div className={`bi-kpis${resumo.valoresAnteriores > 0 ? ' com-anteriores' : ''}`}>
            <Kpi rotulo="Entradas no site" numerico={resumo.entradasSite} detalhe={`${resumo.qtdEntradas} entrada(s) lançada(s)`} classe="entrada" />
            {resumo.valoresAnteriores > 0 && <>
              <Kpi rotulo="Valores anteriores" numerico={resumo.valoresAnteriores} detalhe="Fora do site; só p/ meta" classe="anteriores" />
              <Kpi rotulo="Total p/ meta" numerico={resumo.entradasConsideradas} detalhe="Site + anteriores" classe="considerado" />
            </>}
            <Kpi rotulo="Saídas" numerico={resumo.saidas} detalhe={`${resumo.qtdSaidas} saída(s)`} classe="saida" />
            <Kpi rotulo="Saldo lançamentos" numerico={resumo.saldo} detalhe="Entradas do site menos saídas" classe="saldo" />
            <Kpi rotulo="Lançamentos" numerico={resumo.qtd} inteiro detalhe="Registros no recorte" />
            <Kpi rotulo="Ticket médio" numerico={resumo.ticketMedioEntrada} detalhe="Média por entrada no site" />
            <Kpi
              rotulo="Melhor dia"
              valor={resumo.melhorDia ? formatarData(resumo.melhorDia.data) : '—'}
              detalhe={resumo.melhorDia ? `${formatarBRL(resumo.melhorDia.entradas)} em entradas` : 'Sem entradas no período'}
            />
          </div>

          <CartaoHorariosPico
            escopo={escopoHorarios}
            aoMudarEscopo={setEscopoHorarios}
            dados={horarios}
            carregando={carregandoHorarios}
            erro={erroHorarios}
            hoje={hoje}
          />

          <div className="bi-grade-principal">
            <GraficoEvolucao resumo={resumo} periodoTitulo={periodoExibido.titulo} />
            <GraficoFormas grupos={resumo.porForma} periodoTitulo={periodoExibido.titulo} />
          </div>

          {/* Gráficos enxutos (item 8): evolução + formas acima e
              categorias aqui. Barras de autor e de dia da semana saíram
              por repetirem o mesmo recorte sem mudar decisão; o filtro
              de autor continua no filtro único do topo. */}
          <div className="bi-grade">
            <BarrasGrupos
              titulo="Categorias"
              explicacao="Entradas sobre o total de entradas; saídas sobre o total de saídas."
              grupos={resumo.porCategoria}
              limite={7}
              periodoTitulo={periodoExibido.titulo}
            />
            <CartaoMetaBI resumo={resumo} />
          </div>

          <section className="cartao bi-tabela" aria-labelledby="bi-tabela-titulo">
            <div className="secao-cabecalho">
              <div>
                <p className="sobretitulo">Resumo</p>
                <h2 id="bi-tabela-titulo">Tabela do período</h2>
              </div>
              <p>{periodoExibido.titulo}</p>
            </div>
            <div className="tabela-rolagem">
              <table>
                <thead><tr><th scope="col">Indicador</th><th scope="col" className="numero">Valor</th><th scope="col">Como ler</th></tr></thead>
                <tbody>
                  <tr><td>Entradas no site</td><td className="numero valor entrada"><ValorBRL valor={resumo.entradasSite} /></td><td>{resumo.qtdEntradas} entrada(s) lançada(s)</td></tr>
                  {resumo.valoresAnteriores > 0 && <>
                    <tr><td>Valores anteriores</td><td className="numero valor anteriores"><ValorBRL valor={resumo.valoresAnteriores} /></td><td>Manual, fora do site; entra só na meta</td></tr>
                    <tr><td>Total p/ meta</td><td className="numero valor"><ValorBRL valor={resumo.entradasConsideradas} /></td><td>Site + valores anteriores</td></tr>
                  </>}
                  <tr><td>Saídas</td><td className="numero valor saida"><ValorBRL valor={resumo.saidas} /></td><td>{resumo.qtdSaidas} saída(s)</td></tr>
                  <tr><td>Saldo dos lançamentos</td><td className="numero valor"><ValorBRL valor={resumo.saldo} /></td><td>{resumo.saldo >= 0 ? 'Sobrou no período' : 'Saiu mais do que entrou'}</td></tr>
                  <tr><td>Ticket médio de entrada</td><td className="numero valor"><ValorBRL valor={resumo.ticketMedioEntrada} /></td><td>Média de cada entrada no site</td></tr>
                  <tr><td>Melhor dia</td><td className="numero valor">{resumo.melhorDia ? formatarData(resumo.melhorDia.data) : '—'}</td><td>{resumo.melhorDia ? formatarBRL(resumo.melhorDia.entradas) : 'Sem entradas'}</td></tr>
                  <tr><td>Meta</td><td className="numero valor">{resumo.meta ? formatarBRL(resumo.meta) : 'Sem meta'}</td><td>{resumo.meta ? `${resumo.metaPercentual.toFixed(1)}% · faltam ${formatarBRL(resumo.metaRestante)} · ${resumo.metaDescricao}` : resumo.metaDescricao}</td></tr>
                  {resumo.porForma.map((f) => (
                    <tr key={f.chave}><td>Entradas · {f.rotulo}</td><td className="numero valor"><ValorBRL valor={f.entradas} /></td><td>{f.participacaoEntradas.toFixed(1)}% das entradas</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="nota bi-nota-exportacao">
              {(forma || categoria || autor) && <>Com filtro de forma, categoria ou autor, os valores anteriores ficam fora deste recorte e a meta continua sendo a meta geral do período; compare com cuidado. </>}O PDF sai pronto para enviar ou imprimir. A planilha Excel (.xlsx) traz os lançamentos na aba <strong>Lancamentos</strong> e o resumo na aba <strong>Resumo</strong>, para o contador conferir.
            </p>
          </section>
        </div>
      )}
      {folhaExportacao && (
        <FolhaExportacao
          formato={folhaExportacao.formato}
          escolha={folhaExportacao.escolha}
          hoje={hoje}
          filtrosResumo={[
            forma ? `Forma: ${rotuloForma(forma)}` : 'Todas as formas de pagamento',
            categoria ? `Categoria: ${nomeCategoria(categoria)}` : 'Todas as categorias',
            autor ? `Autor: ${nomePessoa(autor)}` : 'Todos os autores',
          ].join(' · ')}
          exportando={exportando !== ''}
          aoMudar={(escolha) => setFolhaExportacao((atual) => atual ? { ...atual, escolha } : atual)}
          aoFechar={fecharExportacao}
          aoConfirmar={() => void confirmarExportacao()}
        />
      )}
    </section>
  );
}


const OPCOES_EXPORTACAO: { valor: OpcaoPeriodoExportacao; rotulo: string; detalhe: string }[] = [
  { valor: 'dia', rotulo: 'Dia', detalhe: 'Um dia só' },
  { valor: 'semana', rotulo: 'Semana', detalhe: 'Sábado a sexta' },
  { valor: 'mes', rotulo: 'Mês', detalhe: 'Um mês inteiro' },
  { valor: 'ano', rotulo: 'Ano', detalhe: 'Um ano inteiro' },
  { valor: 'ultimos-meses', rotulo: 'Últimos meses', detalhe: 'Quantos você quiser' },
  { valor: 'personalizado', rotulo: 'Personalizado', detalhe: 'De uma data até outra' },
];

function FolhaExportacao({
  formato, escolha, hoje, filtrosResumo, exportando, aoMudar, aoFechar, aoConfirmar,
}: {
  formato: FormatoRelatorio;
  escolha: EscolhaPeriodoExportacao;
  hoje: string;
  filtrosResumo: string;
  exportando: boolean;
  aoMudar: (escolha: EscolhaPeriodoExportacao) => void;
  aoFechar: () => void;
  aoConfirmar: () => void;
}) {
  useTravarRolagemFundo();
  const folhaRef = useRef<HTMLElement>(null);
  const resolvido = resolverPeriodoExportacao(escolha, hoje);
  const periodo = resolvido.periodo;

  useEffect(() => {
    folhaRef.current?.querySelector<HTMLElement>('.exportacao-opcao.ativa')?.focus();
    function aoTeclar(ev: KeyboardEvent) {
      if (ev.key === 'Escape') { ev.preventDefault(); aoFechar(); return; }
      if (ev.key !== 'Tab' || !folhaRef.current) return;
      const focaveis = Array.from(
        folhaRef.current.querySelectorAll<HTMLElement>('button, input, select, [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => !el.hasAttribute('disabled'));
      if (!focaveis.length) return;
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      if (ev.shiftKey && document.activeElement === primeiro) { ev.preventDefault(); ultimo.focus(); }
      else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primeiro.focus(); }
    }
    document.addEventListener('keydown', aoTeclar);
    return () => document.removeEventListener('keydown', aoTeclar);
  }, [aoFechar]);

  const mudar = (parte: Partial<EscolhaPeriodoExportacao>) => aoMudar({ ...escolha, ...parte });

  return (
    <div
      className="modal-fundo exportacao-fundo"
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}
    >
      <section
        ref={folhaRef}
        className="modal folha-exportacao"
        role="dialog"
        aria-modal="true"
        aria-labelledby="exportacao-titulo"
        aria-describedby="exportacao-resumo"
      >
        <div className="modal-cabecalho">
          <div>
            <p className="sobretitulo">Exportar · {ROTULOS_FORMATO_RELATORIO[formato]}</p>
            <h2 id="exportacao-titulo">Que período você quer salvar?</h2>
          </div>
          <button type="button" className="botao fantasma" onClick={aoFechar} disabled={exportando} aria-label="Fechar exportação">✕</button>
        </div>

        <div className="exportacao-opcoes" role="group" aria-label="Período da exportação">
          {OPCOES_EXPORTACAO.map((opcao) => (
            <button
              key={opcao.valor}
              type="button"
              aria-pressed={escolha.opcao === opcao.valor}
              className={`exportacao-opcao${escolha.opcao === opcao.valor ? ' ativa' : ''}`}
              onClick={() => mudar({ opcao: opcao.valor })}
              disabled={exportando}
            >
              <strong>{opcao.rotulo}</strong>
              <small>{opcao.detalhe}</small>
            </button>
          ))}
        </div>

        <div className="exportacao-campos">
          {(escolha.opcao === 'dia' || escolha.opcao === 'semana') && (
            <label>
              <span>{escolha.opcao === 'dia' ? 'Dia' : 'Um dia da semana'}</span>
              <input
                type="date"
                value={escolha.referencia}
                max={hoje}
                disabled={exportando}
                onChange={(e) => e.target.value && mudar({ referencia: e.target.value })}
              />
            </label>
          )}
          {escolha.opcao === 'mes' && (
            <label>
              <span>Mês</span>
              <input
                type="month"
                value={escolha.referencia.slice(0, 7)}
                max={hoje.slice(0, 7)}
                disabled={exportando}
                onChange={(e) => e.target.value && mudar({ referencia: `${e.target.value}-01` })}
              />
            </label>
          )}
          {escolha.opcao === 'ano' && (
            <label>
              <span>Ano</span>
              <input
                type="number"
                inputMode="numeric"
                min={2000}
                max={partesData(hoje).ano}
                value={partesData(escolha.referencia).ano}
                disabled={exportando}
                onChange={(e) => {
                  const ano = Number(e.target.value);
                  if (Number.isInteger(ano) && ano >= 2000 && ano <= partesData(hoje).ano) {
                    mudar({ referencia: `${ano}-01-01` });
                  }
                }}
              />
            </label>
          )}
          {escolha.opcao === 'ultimos-meses' && (
            <>
              <div className="exportacao-meses-rapidos" role="group" aria-label="Quantidade rápida de meses">
                {[2, 3, 6, 12].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={escolha.meses === n}
                    className={escolha.meses === n ? 'ativo' : ''}
                    disabled={exportando}
                    onClick={() => mudar({ meses: n })}
                  >
                    {n} meses
                  </button>
                ))}
              </div>
              <label>
                <span>Quantidade de meses</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={60}
                  value={escolha.meses}
                  disabled={exportando}
                  onChange={(e) => mudar({ meses: Number(e.target.value) })}
                />
              </label>
              <label>
                <span>Até o mês</span>
                <input
                  type="month"
                  value={escolha.referencia.slice(0, 7)}
                  max={hoje.slice(0, 7)}
                  disabled={exportando}
                  onChange={(e) => e.target.value && mudar({ referencia: `${e.target.value}-01` })}
                />
              </label>
            </>
          )}
          {escolha.opcao === 'personalizado' && (
            <>
              <label>
                <span>De</span>
                <input
                  type="date"
                  value={escolha.inicioCustom}
                  max={hoje}
                  disabled={exportando}
                  onChange={(e) => e.target.value && mudar({ inicioCustom: e.target.value })}
                />
              </label>
              <label>
                <span>Até</span>
                <input
                  type="date"
                  value={escolha.fimCustom}
                  max={hoje}
                  disabled={exportando}
                  onChange={(e) => e.target.value && mudar({ fimCustom: e.target.value })}
                />
              </label>
            </>
          )}
        </div>

        <div id="exportacao-resumo" className="exportacao-resumo" aria-live="polite">
          {periodo ? (
            <>
              <strong>{periodo.titulo}</strong>
              <span>{formatarData(periodo.inicio)} a {formatarData(periodo.fim)} · {ROTULOS_FORMATO_RELATORIO[formato]}</span>
              <small>{filtrosResumo}</small>
            </>
          ) : (
            <strong className="exportacao-erro" role="alert">{resolvido.erro}</strong>
          )}
        </div>

        <div className="exportacao-acoes">
          <button type="button" className="botao secundario" onClick={aoFechar} disabled={exportando}>
            Cancelar
          </button>
          <button
            type="button"
            className="botao primario"
            onClick={aoConfirmar}
            disabled={exportando || !periodo}
          >
            {exportando ? 'Gerando arquivo…' : `Salvar ${ROTULOS_FORMATO_RELATORIO[formato]}`}
          </button>
        </div>
      </section>
    </div>
  );
}

function EsqueletoRelatorio() {
  return (
    <div className="esqueleto-bi" role="status" aria-label="Preparando o relatório">
      <div className="bi-kpis" aria-hidden="true">
        {Array.from({ length: 6 }).map((_, i) => <div key={i} className="esqueleto-bloco esqueleto-kpi" />)}
      </div>
      <div className="bi-grade-principal" aria-hidden="true">
        <div className="esqueleto-bloco esqueleto-grafico" />
        <div className="esqueleto-bloco esqueleto-grafico" />
      </div>
      <div className="bi-grade" aria-hidden="true">
        {Array.from({ length: 2 }).map((_, i) => <div key={i} className="esqueleto-bloco esqueleto-cartao" />)}
      </div>
      <span className="sr-only">Preparando o relatório…</span>
    </div>
  );
}

function Kpi({ rotulo, valor, numerico, inteiro, detalhe, classe = '' }: { rotulo: string; valor?: string; numerico?: number; inteiro?: boolean; detalhe: string; classe?: string }) {
  return (
    <article className={`bi-kpi ${classe}`}>
      <span>{rotulo}</span>
      <strong>{numerico !== undefined
        ? <ValorAnimado valor={numerico} formatar={inteiro ? (v) => String(Math.round(v)) : formatarBRL} />
        : <span key={valor} className="titulo-troca">{valor}</span>}</strong>
      <small>{detalhe}</small>
    </article>
  );
}

function CartaoHorariosPico({ escopo, aoMudarEscopo, dados, carregando, erro, hoje }: {
  escopo: EscopoHorariosPico;
  aoMudarEscopo: (escopo: EscopoHorariosPico) => void;
  dados: { periodo: ReturnType<typeof periodoHorariosPico>; linhas: Lancamento[]; chave: string } | null;
  carregando: boolean;
  erro: boolean;
  hoje: string;
}) {
  const periodoAtual = periodoHorariosPico(escopo, hoje);
  const periodo = dados?.periodo ?? periodoAtual;
  const resumo = useMemo(
    () => calcularHorariosPico(dados?.linhas ?? [], periodo),
    [dados, periodo],
  );
  const [horaSelecionada, setHoraSelecionada] = useState<number | null>(null);
  // Dica discreta de rolagem: só aparece quando há faixas escondidas à
  // direita da área rolável (celular) e some ao chegar no fim.
  const rolagemHorariosRef = useRef<HTMLDivElement>(null);
  const [temMaisHorarios, setTemMaisHorarios] = useState(false);
  useEffect(() => {
    const caixa = rolagemHorariosRef.current;
    if (!caixa) return;
    const atualizar = () => setTemMaisHorarios(caixa.scrollWidth - caixa.clientWidth - caixa.scrollLeft > 8);
    atualizar();
    caixa.addEventListener('scroll', atualizar, { passive: true });
    const observador = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(atualizar) : null;
    observador?.observe(caixa);
    return () => { caixa.removeEventListener('scroll', atualizar); observador?.disconnect(); };
  }, [resumo.faixas.length, resumo.totalVendas]);
  const selecionada = resumo.faixas.find((f) => f.hora === horaSelecionada)
    ?? resumo.pico
    ?? resumo.faixas[0];
  const max = Math.max(1, ...resumo.faixas.map((f) => f.qtd));
  const marcasEixo = [...new Set([max, Math.ceil(max * 0.75), Math.ceil(max * 0.5), Math.ceil(max * 0.25), 0])];

  return (
    <section className="cartao bi-horarios" aria-labelledby="bi-horarios-titulo" aria-busy={carregando}>
      <div className="secao-cabecalho bi-horarios-cabecalho">
        <div>
          <p className="sobretitulo">Movimento da loja</p>
          <h2 id="bi-horarios-titulo">Horários de pico</h2>
          <p>Quantidade de clientes/atendimentos por faixa de uma hora. Cada venda conta como 1 atendimento, pelo horário real da venda quando ele é conhecido.</p>
          <p className="secao-periodo-atual">Mostrando: <strong>{periodo.titulo}</strong></p>
        </div>
        <div className="segmentado bi-horarios-alternancia" role="group" aria-label="Período dos horários de pico">
          <button type="button" aria-pressed={escopo === 'semana'} className={escopo === 'semana' ? 'ativo' : ''} onClick={() => aoMudarEscopo('semana')}>Semana</button>
          <button type="button" aria-pressed={escopo === 'mes'} className={escopo === 'mes' ? 'ativo' : ''} onClick={() => aoMudarEscopo('mes')}>Mês</button>
        </div>
      </div>

      {erro && !dados ? (
        <div className="vazio"><strong>Não foi possível carregar os horários</strong><p>Confira a conexão e toque em Atualizar no filtro acima.</p></div>
      ) : !dados && carregando ? (
        <div className="vazio" role="status"><strong>Preparando os horários…</strong><p>Buscando os atendimentos do período.</p></div>
      ) : resumo.totalVendas === 0 ? (
        <div className="vazio">
          <strong>Ainda não há atendimentos com horário neste período</strong>
          <p>Conforme as vendas forem lançadas no caixa, cada uma conta como 1 cliente/atendimento e as faixas de pico aparecem aqui.</p>
          {resumo.retroativosFora > 0 && <p>{resumo.retroativosFora} lançamento(s) retroativo(s) ficaram fora, porque o horário deles é o do registro tardio.</p>}
        </div>
      ) : (
        <>
          <div className="bi-horarios-resumo bi-horarios-resumo-geral" aria-label="Resumo dos horários de pico">
            <article>
              <span>Faixa de pico</span>
              <strong>{resumo.pico?.rotulo}</strong>
              <small>{resumo.pico?.qtd} cliente(s)/atendimento(s) · {resumo.pico?.participacao.toFixed(1)}% do período</small>
            </article>
            <article>
              <span>Clientes no período</span>
              <strong>{resumo.totalVendas}</strong>
              <small>base: {resumo.comHorario} de {resumo.totalEntradasPeriodo} entradas ({resumo.coberturaPercentual.toFixed(1)}%)</small>
            </article>
          </div>

          <div className={`bi-horarios-rolagem${temMaisHorarios ? ' tem-mais-direita' : ''}`} ref={rolagemHorariosRef}>
            <div
              className="bi-horarios-grafico"
              role="group"
              aria-label="Clientes e atendimentos por faixa de horário"
              style={{ '--bi-horarios-colunas': resumo.faixas.length } as CSSProperties}
            >
              <div className="bi-horarios-eixo" aria-hidden="true">
                {marcasEixo.map((marca) => (
                  <span key={marca} style={{ bottom: `${(marca / max) * 100}%` }}>{marca}</span>
                ))}
              </div>
              <div className="bi-horarios-colunas">
                {resumo.faixas.map((faixa) => {
                  const ehPico = resumo.pico?.hora === faixa.hora && faixa.qtd > 0;
                  const ativa = selecionada.hora === faixa.hora;
                  return (
                    <button
                      key={faixa.hora}
                      type="button"
                      className={`bi-horarios-coluna${ehPico ? ' pico' : ''}${ativa ? ' ativa' : ''}`}
                      aria-pressed={ativa}
                      aria-label={`${faixa.rotulo}: ${faixa.qtd} cliente(s)/atendimento(s), ${faixa.participacao.toFixed(1)}% do período${ehPico ? ', faixa de pico' : ''}`}
                      title={`${faixa.rotulo}: ${faixa.qtd} cliente(s)/atendimento(s) · ${faixa.participacao.toFixed(1)}%`}
                      onClick={() => setHoraSelecionada(faixa.hora)}
                    >
                      <span className="bi-horarios-valor" aria-hidden="true">{faixa.qtd || ''}</span>
                      <span className="bi-horarios-area" aria-hidden="true">
                        <span
                          className="bi-horarios-barra"
                          style={{ height: `${faixa.qtd ? Math.max(3, (faixa.qtd / max) * 100) : 0}%` }}
                        />
                      </span>
                      <span className="bi-horarios-hora" aria-hidden="true">
                        {faixa.hora}h
                        {ehPico && <small>pico</small>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {temMaisHorarios && <p className="bi-horarios-dica" aria-hidden="true">Deslize para ver os demais horários →</p>}
          <p className="bi-horarios-detalhe" aria-live="polite">
            <strong>{selecionada.rotulo}:</strong> {selecionada.qtd} cliente(s)/atendimento(s) · {selecionada.participacao.toFixed(1)}% dos atendimentos do período · valor vendido na faixa: {formatarBRL(selecionada.valor)}.
          </p>
        </>
      )}

      <p className="nota bi-horarios-nota">
        Período próprio deste card; forma, categoria, autor e busca do filtro acima continuam valendo. Base do gráfico: {resumo.comHorario} de {resumo.totalEntradasPeriodo} entradas ({resumo.coberturaPercentual.toFixed(1)}%) — {resumo.fontes.dav} com horário do sistema de vendas (DAV) e {resumo.fontes.registro} pelo registro no ato.
        {resumo.semHorarioConfiavel > 0 && <> {resumo.semHorarioConfiavel} entrada(s) sem horário confiável ficaram fora para não inventar pico.</>}
        {carregando && dados ? <> Atualizando…</> : null}
        {erro && dados ? <> Não foi possível atualizar agora; mostrando a última leitura.</> : null}
      </p>
    </section>
  );
}

function GraficoEvolucao({ resumo, periodoTitulo }: { resumo: ReturnType<typeof calcularBI>; periodoTitulo?: string }) {
  const max = Math.max(1, ...resumo.evolucao.flatMap((p) => [p.entradas + p.anteriores, p.saidas, Math.abs(p.saldo)]));
  const largura = 720;
  const altura = 250;
  const margem = { topo: 18, direita: 18, baixo: 34, esquerda: 18 };
  const gw = largura - margem.esquerda - margem.direita;
  const gh = altura - margem.topo - margem.baixo;
  const passo = gw / Math.max(1, resumo.evolucao.length);
  const larguraBarra = Math.max(2, Math.min(16, passo * 0.28));
  const yZero = margem.topo + gh / 2;
  const yValor = (v: number) => yZero - (v / max) * (gh / 2);
  const ySaldo = yValor;
  const pontos = resumo.evolucao.map((p, i) => `${margem.esquerda + passo * i + passo / 2},${ySaldo(p.saldo)}`).join(' ');

  return (
    <section className="cartao bi-grafico" aria-labelledby="bi-evolucao-titulo">
      <div className="secao-cabecalho">
        <div>
          <p className="sobretitulo">Evolução</p>
          <h2 id="bi-evolucao-titulo">Entradas, saídas e saldo</h2>
          <p>Verde é entrada no site; laranja sobre a barra é valor anterior/fora do site; vermelho sai; a linha mostra o saldo dos lançamentos.</p>
          {periodoTitulo && <p className="secao-periodo-atual">Mostrando: <strong>{periodoTitulo}</strong></p>}
        </div>
        <div className="legenda"><span><i className="entrada" />No site</span>{resumo.valoresAnteriores > 0 && <span><i className="anteriores" />Valores anteriores</span>}<span><i className="saida" />Saídas (para baixo)</span><span>— Saldo lançamentos</span></div>
      </div>
      <svg className="bi-svg" viewBox={`0 0 ${largura} ${altura}`} role="img" aria-label="Gráfico de evolução de entradas, saídas e saldo">
        {[0, 1, 2, 3].map((i) => {
          const y = margem.topo + (gh / 3) * i;
          return <line key={i} x1={margem.esquerda} x2={largura - margem.direita} y1={y} y2={y} className="bi-grade-linha" />;
        })}
        {resumo.evolucao.map((p, i) => {
          const centro = margem.esquerda + passo * i + passo / 2;
          const base = yZero;
          const he = (p.entradas / max) * (gh / 2);
          const ha = (p.anteriores / max) * (gh / 2);
          const hs = (p.saidas / max) * (gh / 2);
          const mostrarRotulo = resumo.evolucao.length <= 16 || i % Math.ceil(resumo.evolucao.length / 12) === 0;
          return (
            <g key={p.chave}>
              <title>{`${p.rotulo}: entradas no site ${formatarBRL(p.entradas)}${p.anteriores ? `; valores anteriores ${formatarBRL(p.anteriores)} (segmento mensal, não é venda deste ponto)` : ''}, saídas ${formatarBRL(p.saidas)}, saldo dos lançamentos ${formatarBRL(p.saldo)}`}</title>
              {he > 0 && <rect x={centro - larguraBarra - 1} y={base - he} width={larguraBarra} height={he} rx="4" className="bi-barra-entrada" />}
              {ha > 0 && <rect x={centro - larguraBarra - 1} y={base - he - ha} width={larguraBarra} height={ha} rx="4" className="bi-barra-anteriores" />}
              {hs > 0 && <rect x={centro + 1} y={base} width={larguraBarra} height={hs} rx="4" className="bi-barra-saida" />}
              {mostrarRotulo && <text x={centro} y={altura - 10} textAnchor="middle" className="bi-svg-rotulo">{p.rotulo}</text>}
            </g>
          );
        })}
        {resumo.evolucao.length > 1 && <polyline points={pontos} className="bi-linha-saldo" />}
        {resumo.evolucao.map((p, i) => (
          <circle key={`saldo-${p.chave}`} cx={margem.esquerda + passo * i + passo / 2} cy={ySaldo(p.saldo)} r="3" className="bi-ponto-saldo" />
        ))}
      </svg>
    </section>
  );
}

function GraficoFormas({ grupos, periodoTitulo }: { grupos: GrupoBI[]; periodoTitulo?: string }) {
  const totalEntradas = grupos.reduce((acc, g) => acc + g.entradas, 0);
  let acumulado = 0;
  const fatias = grupos.map((g) => {
    const inicio = acumulado;
    acumulado += g.participacaoEntradas;
    return `${CORES_FORMA[g.chave] ?? '#f97316'} ${inicio}% ${acumulado}%`;
  });
  const fundo = acumulado > 0 ? `conic-gradient(${fatias.join(', ')})` : 'conic-gradient(#eadfc9 0 100%)';
  return (
    <section className="cartao bi-grafico bi-formas-cartao" aria-labelledby="bi-formas-titulo">
      <p className="sobretitulo">Participação</p>
      <h2 id="bi-formas-titulo">Formas de pagamento</h2>
      <p className="subtitulo">De onde vieram as entradas do período. Valores anteriores aparecem separados, sem forma definida.</p>
      {periodoTitulo && <p className="secao-periodo-atual">Mostrando: <strong>{periodoTitulo}</strong></p>}
      <div className="bi-donut-wrap">
        <div className="bi-donut" style={{ background: fundo }} role="img" aria-label={`Gráfico de participação por forma de pagamento. Total de entradas: ${formatarBRL(totalEntradas)}`}>
          <span className="bi-donut-centro">
            <small>Total de entradas</small>
            <strong><ValorBRL valor={totalEntradas} /></strong>
          </span>
        </div>
        <ul className="bi-legenda-formas">
          {grupos.map((g) => (
            <li key={g.chave}>
              <i style={{ background: CORES_FORMA[g.chave] ?? '#f97316' }} aria-hidden="true" />
              <div className="bi-legenda-texto">
                <span>{g.rotulo}</span>
                <small><ValorPercentual valor={g.participacaoEntradas} /></small>
              </div>
              <strong><ValorBRL valor={g.entradas} /></strong>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function percentualParticipacao(valor: number): string {
  if (valor > 0 && valor < 0.1) return '<0,1%';
  return `${valor.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

function BarrasGrupos({ titulo, explicacao, grupos, limite, periodoTitulo }: { titulo: string; explicacao: string; grupos: GrupoBI[]; limite: number; periodoTitulo?: string }) {
  const itens = grupos.slice(0, limite);
  return (
    <section className="cartao bi-barras" aria-label={titulo}>
      <p className="sobretitulo">Participação</p>
      <h2>{titulo}</h2>
      <p className="subtitulo">{explicacao}{grupos.length > limite ? ` Mostrando os ${limite} maiores de ${grupos.length}.` : ''}</p>
      {periodoTitulo && <p className="secao-periodo-atual">Mostrando: <strong>{periodoTitulo}</strong></p>}
      <div className="bi-barras-lista">
        {itens.length ? itens.map((g, i) => (
          <div className="bi-barra-linha" key={g.chave}>
            <div>
              <strong>{g.rotulo}</strong>
              <span className="bi-categoria-valores">
                {g.entradas > 0 && <span>Entradas <ValorBRL valor={g.entradas} /> · {percentualParticipacao(g.participacaoEntradas)}</span>}
                {g.saidas > 0 && <span>Saídas <ValorBRL valor={g.saidas} /> · {percentualParticipacao(g.participacaoSaidas)}</span>}
                {g.entradas === 0 && g.saidas === 0 && <span>Sem movimento · 0,0%</span>}
              </span>
            </div>
            {/* Trilhas separadas, cada uma na escala da sua participação:
                entradas sobre o total de entradas, saídas sobre o total de
                saídas. Na escala única antiga, a saída de uma categoria
                pequena sumia perto das entradas da maior categoria. */}
            <div className="bi-barras-trilhas" role="img" aria-label={`${g.rotulo}: entradas ${formatarBRL(g.entradas)} (${percentualParticipacao(g.participacaoEntradas)} das entradas); saídas ${formatarBRL(g.saidas)} (${percentualParticipacao(g.participacaoSaidas)} das saídas)`}>
              {g.entradas > 0 && (
                <div className="bi-barra-fundo">
                  <span className={g.chave === 'valores-anteriores' ? 'anteriores' : ''} style={{ width: `${Math.min(100, Math.max(2, g.participacaoEntradas))}%`, ...(g.chave === 'valores-anteriores' ? {} : { background: CORES_GRAFICO[i % CORES_GRAFICO.length] }) }} />
                </div>
              )}
              {g.saidas > 0 && (
                <div className="bi-barra-fundo">
                  <span className="saida" style={{ width: `${Math.min(100, Math.max(2, g.participacaoSaidas))}%` }} />
                </div>
              )}
              {g.entradas === 0 && g.saidas === 0 && <div className="bi-barra-fundo" />}
            </div>
            <small>{g.chave === 'valores-anteriores' ? 'Valor mensal manual fora do site; sem lançamento individual' : <>Saldo <ValorBRL valor={g.saldo} /> · {g.qtd} lançamento(s)</>}</small>
          </div>
        )) : <p className="nota">Sem dados neste recorte.</p>}
      </div>
    </section>
  );
}

function CartaoMetaBI({ resumo }: { resumo: ReturnType<typeof calcularBI> }) {
  return (
    <section className="cartao bi-meta" aria-labelledby="bi-meta-titulo">
      <p className="sobretitulo">Meta</p>
      <h2 id="bi-meta-titulo">Progresso do período</h2>
      {resumo.meta ? (
        <>
          <strong className="bi-meta-percentual"><ValorPercentual valor={Math.min(999, resumo.metaPercentual)} /></strong>
          <div className="barra-progresso barra-progresso-segmentada" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(100, resumo.metaPercentual))} aria-label={`Meta ${resumo.metaPercentual.toFixed(1)} por cento`}>
            <span className="segmento-site" style={{ width: `${Math.min(100, (resumo.entradasSite / resumo.meta) * 100)}%` }} />
            <span className="segmento-anteriores" style={{ width: `${Math.min(100 - Math.min(100, (resumo.entradasSite / resumo.meta) * 100), (resumo.valoresAnteriores / resumo.meta) * 100)}%` }} />
          </div>
          <div className="meta-detalhe meta-detalhe-escuro">
            <span><i className="meta-ponto site" aria-hidden="true" />No site<strong><ValorBRL valor={resumo.entradasSite} /></strong></span>
            {resumo.valoresAnteriores > 0 && <span><i className="meta-ponto anteriores" aria-hidden="true" />Valores anteriores<strong><ValorBRL valor={resumo.valoresAnteriores} /></strong></span>}
            <span>Total p/ meta<strong><ValorBRL valor={resumo.entradasConsideradas} /></strong></span>
          </div>
          <p>{resumo.metaAtingida ? <>Meta de {formatarBRL(resumo.meta)} atingida.</> : <>Faltam <ValorBRL valor={resumo.metaRestante} /> para a meta de {formatarBRL(resumo.meta)}.</>}</p>
          <p className="nota">{resumo.metaDescricao} A meta soma as entradas brutas do site{resumo.valoresAnteriores > 0 ? ' + valores anteriores' : ''}, sem descontar saídas. Saldo e ticket continuam só dos lançamentos.</p>
        </>
      ) : (
        <>
          <strong className="bi-meta-percentual">Sem meta</strong>
          <p>{resumo.metaDescricao} Cadastre as metas mensais em Configurações: diária e semanal são projetadas da meta do mês, e a anual é a soma dos 12 meses.</p>
        </>
      )}
    </section>
  );
}


