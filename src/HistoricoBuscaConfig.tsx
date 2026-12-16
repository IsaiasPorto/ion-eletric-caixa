import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  FORMAS,
  VALORES_RAPIDOS_DINHEIRO,
  agruparNos,
  agruparPorPeriodo,
  baixarArquivo,
  diaDaSemanaCurto,
  diasSemanaAtual,
  diasDoMes,
  fimMes,
  formatarBRL,
  formatarData,
  formatarDataHora,
  formatarDataLonga,
  formatarHora,
  gerarCsv,
  hojeBahia,
  inicioMes,
  nomeMes,
  parseValor,
  dataFutura,
  podeLancarNaData,
  partesData,
  progressoMeta,
  progressoMetaComAnteriores,
  resumoTexto,
  somaAnterioresAno,
  valorAnterioresMes,
  rotuloForma,
  rotuloTipo,
  somar,
  somarDias,
  somarMeses,
  traduzirErro,
  validarLancamento,
  type Forma,
  type NoPeriodo,
  type Tipo,
  type Totais,
} from './lib/caixa';
import {
  buscarLancamentos,
  carregarEu,
  exportarLancamentos,
  listarCategorias,
  listarFechamentos,
  listarMetas,
  listarPessoas,
  listarVendasAnteriores,
  salvarVendaAnterior,
  alterarNomeUsuario,
  paraCsv,
  resumo,
  type Categoria,
  type Comprovante,
  type Eu,
  type Fechamento,
  type Filtros,
  type Lancamento,
  type Meta,
  type Papel,
  type Pessoa,
  type VendaAnterior,
} from './lib/dados';
import { supabase, supabaseConfigurado } from './lib/supabase';
import {
  ACEITE_COMPROVANTE,
  apagarObjetoComprovante,
  ehImagemComprovante,
  enviarComprovante,
  formatarTamanhoArquivo,
  prepararComprovante,
  removerComprovante,
  urlAssinadaComprovante,
  urlsAssinadasComprovantes,
  type ArquivoComprovante,
} from './lib/comprovante';
import { ValorBRL, ValorInteiro, ValorPercentual } from './lib/valorAnimado';
import { useCarrosselAtivo } from './lib/carrossel';
const Relatorios = lazy(() => import('./Relatorios'));
import {
  apagarAcessoDispositivo,
  ativarContaDispositivo,
  contaDispositivoAtiva,
  contasDispositivo,
  decidirAcessoDispositivo,
  desativarContaDispositivo,
  estadoDispositivoAtivo,
  listarSolicitacoesDispositivo,
  podeApagarAcesso,
  reivindicarPrimeiroAdminDispositivo,
  removerContaDispositivo,
  revogarProprioDispositivo,
  solicitarAcessoDispositivo,
  type EstadoDispositivo,
  type SolicitacaoDispositivo,
} from './lib/dispositivo';
import {
  emailValido,
  esquecerEmail,
  inicialDoEmail,
  lembrarEmail,
  lerEmailLembrado,
} from './lib/contaLembrada';
import {
  agruparAuditoriaPorDia,
  grupoDaAcao,
  listarAuditoria,
  registrarLoginUmaVez,
  rotuloAcao,
  type GrupoAuditoria,
  type RegistroAuditoria,
} from './lib/auditoria';

import { AvatarPessoa, ListaLancamentos, PainelTotais, TotaisNo, rotuloPapel } from './App';

// Agrupado, Busca, auditoria e Configurações moram aqui para o App.tsx
// não virar um arquivo gigante; os componentes compartilhados vêm do App.
export function HistoricoAgrupado({ categorias, pessoas, nomeCategoria, nomePessoa, eu, avisar, recarregar }: {
  categorias: Categoria[]; pessoas: Pessoa[];
  nomeCategoria: (id: string) => string; nomePessoa: (id: string | null) => string;
  eu: Eu; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void>;
}) {
  const hoje = hojeBahia();
  const [ano, setAno] = useState(partesData(hoje).ano);
  const [texto, setTexto] = useState('');
  const [tipo, setTipo] = useState('');
  const [forma, setForma] = useState('');
  const [categoria, setCategoria] = useState('');
  const [autor, setAutor] = useState('');
  const [aplicados, setAplicados] = useState<Filtros>({ inicio: '', fim: '' });
  const [meses, setMeses] = useState<NoPeriodo[]>([]);
  const [diasPorMes, setDiasPorMes] = useState<Map<string, NoPeriodo[]>>(new Map());
  const [linhasPorDia, setLinhasPorDia] = useState<Map<string, Lancamento[]>>(new Map());
  const [fechamentosAno, setFechamentosAno] = useState<Fechamento[]>([]);
  const [mesesAbertos, setMesesAbertos] = useState<Set<string>>(new Set());
  const [diasAbertos, setDiasAbertos] = useState<Set<string>>(new Set());
  const [carregando, setCarregando] = useState(true);
  const [carregandoNo, setCarregandoNo] = useState<string | null>(null);
  // Ano/filtro do que está na tela: trocar ano ou pesquisar mantém a
  // hierarquia anterior visível até a nova chegar (sem colapsar a página).
  const [anoExibido, setAnoExibido] = useState(ano);
  const [filtroExibido, setFiltroExibido] = useState(false);
  const temFiltro = Boolean(aplicados.texto || aplicados.tipo || aplicados.forma || aplicados.categoria || aplicados.autor);
  const seqHistorico = useRef(0);
  const abertosRef = useRef<{ meses: Set<string>; dias: Set<string> }>({ meses: new Set(), dias: new Set() });
  abertosRef.current = { meses: mesesAbertos, dias: diasAbertos };

  const filtrosAno = useCallback((): Filtros => ({
    ...aplicados, inicio: `${ano}-01-01`, fim: `${ano}-12-31`,
  }), [ano, aplicados]);

  const carregarDias = useCallback(async (chaveMes: string, filtrosBase: Filtros, aplicar = true) => {
    const inicio = inicioMes(chaveMes);
    const fim = fimMes(chaveMes);
    const linhas = await resumo({ ...filtrosBase, inicio, fim }, 'dia');
    const dias = agruparNos(linhas).reverse();
    if (aplicar) setDiasPorMes((atual) => new Map(atual).set(chaveMes, dias));
    return dias;
  }, []);

  const carregarMeses = useCallback(async (preservarAbertos = false) => {
    const seq = ++seqHistorico.current;
    setCarregando(true);
    try {
      const filtros = filtrosAno();
      const [linhas, fechs] = await Promise.all([
        resumo(filtros, 'mes'),
        listarFechamentos(filtros.inicio, filtros.fim),
      ]);
      if (seq !== seqHistorico.current) return;
      const nos = agruparNos(linhas).reverse();
      const filtroAtivo = Boolean(filtros.texto || filtros.tipo || filtros.forma || filtros.categoria || filtros.autor);
      let mesesParaAbrir: string[];
      let diasParaAbrir: string[] = [];
      if (preservarAbertos) {
        mesesParaAbrir = [...abertosRef.current.meses].filter((m) => nos.some((n) => n.chave === m));
        diasParaAbrir = [...abertosRef.current.dias];
      } else if (filtroAtivo) {
        mesesParaAbrir = nos.map((n) => n.chave);
      } else {
        const mesAtual = `${ano}-${String(partesData(hoje).mes).padStart(2, '0')}-01`;
        const abrir = ano === partesData(hoje).ano && nos.some((n) => n.chave === mesAtual)
          ? mesAtual
          : nos[0]?.chave;
        mesesParaAbrir = abrir ? [abrir] : [];
      }
      // Dias/lançamentos abertos são buscados antes da troca: a hierarquia
      // nova entra completa, sem flash de "nenhum dia" nem mudança de altura
      // em duas etapas.
      const [diasListas, linhasListas] = await Promise.all([
        Promise.all(mesesParaAbrir.map(async (m) => [m, await carregarDias(m, filtros, false)] as const)),
        Promise.all(diasParaAbrir.map(async (dia) => {
          const resultado = await buscarLancamentos({ ...filtros, inicio: dia, fim: dia }, 1, 1000);
          return [dia, resultado.linhas] as const;
        })),
      ]);
      if (seq !== seqHistorico.current) return;
      setMeses(nos);
      setFechamentosAno(fechs);
      setDiasPorMes(new Map(diasListas));
      setLinhasPorDia(new Map(linhasListas));
      setMesesAbertos(new Set(mesesParaAbrir));
      if (!preservarAbertos) setDiasAbertos(new Set());
      setAnoExibido(ano);
      setFiltroExibido(filtroAtivo);
    } catch (e) {
      if (seq === seqHistorico.current) avisar(traduzirErro(e), true);
    } finally {
      if (seq === seqHistorico.current) setCarregando(false);
    }
  }, [ano, avisar, carregarDias, filtrosAno, hoje]);

  useEffect(() => { void carregarMeses(); }, [carregarMeses]);

  async function alternarMes(chave: string) {
    const aberto = mesesAbertos.has(chave);
    setMesesAbertos((atual) => {
      const novo = new Set(atual);
      if (aberto) novo.delete(chave); else novo.add(chave);
      return novo;
    });
    if (!aberto && !diasPorMes.has(chave)) {
      const seq = seqHistorico.current;
      setCarregandoNo(chave);
      try { await carregarDias(chave, filtrosAno()); }
      catch (e) { if (seq === seqHistorico.current) avisar(traduzirErro(e), true); }
      finally { if (seq === seqHistorico.current) setCarregandoNo(null); }
    }
  }

  async function alternarDia(dia: string) {
    const aberto = diasAbertos.has(dia);
    setDiasAbertos((atual) => {
      const novo = new Set(atual);
      if (aberto) novo.delete(dia); else novo.add(dia);
      return novo;
    });
    if (!aberto && !linhasPorDia.has(dia)) {
      const seq = seqHistorico.current;
      setCarregandoNo(dia);
      try {
        const resultado = await buscarLancamentos({ ...filtrosAno(), inicio: dia, fim: dia }, 1, 1000);
        if (seq === seqHistorico.current) setLinhasPorDia((atual) => new Map(atual).set(dia, resultado.linhas));
      } catch (e) { if (seq === seqHistorico.current) avisar(traduzirErro(e), true); }
      finally { if (seq === seqHistorico.current) setCarregandoNo(null); }
    }
  }

  function aplicar(e: FormEvent) {
    e.preventDefault();
    setAplicados({ inicio: '', fim: '', texto: texto.trim() || undefined, tipo: tipo || undefined, forma: forma || undefined, categoria: categoria || undefined, autor: autor || undefined });
  }

  function limpar() {
    setTexto(''); setTipo(''); setForma(''); setCategoria(''); setAutor('');
    setAplicados({ inicio: '', fim: '' });
  }

  const totalAno = somar(meses.flatMap((m) => FORMAS.flatMap((f) => [
    { tipo: 'entrada', forma: f.valor, total: m.total.porForma[f.valor].entradas, qtd: 0 },
    { tipo: 'saida', forma: f.valor, total: m.total.porForma[f.valor].saidas, qtd: 0 },
  ])));
  totalAno.qtd = meses.reduce((acc, m) => acc + m.total.qtd, 0);

  return <section>
    <div className="cabecalho-periodo cabecalho-centrado">
      <div>
        <p className="sobretitulo">Histórico agrupado</p>
        <h1>Ano → Mês → <em>Dia</em></h1>
        <p className="atualizado">Clique em um mês, como dezembro, para ver os dias. Clique em um dia para ver os lançamentos.</p>
      </div>
      <div className="navegacao-data">
        <button className="botao secundario pequeno" onClick={() => setAno(ano - 1)} aria-label="Ano anterior">←</button>
        <input type="number" min="2000" max={partesData(hoje).ano} value={ano} onChange={(e) => { const v = Number(e.target.value); if (v >= 2000 && v <= partesData(hoje).ano) setAno(v); }} aria-label="Ano do histórico" />
        <button className="botao secundario pequeno" disabled={ano >= partesData(hoje).ano} onClick={() => setAno(ano + 1)} aria-label="Próximo ano" title={ano >= partesData(hoje).ano ? 'Ano futuro ainda não chegou' : undefined}>→</button>
      </div>
    </div>

    <form className="cartao filtros" onSubmit={aplicar}>
      <label className="filtro-texto">Pesquisar na descrição<input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ex.: venda, fornecedor…" /></label>
      <label>Tipo<select value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="">Todos</option><option value="entrada">Entradas</option><option value="saida">Saídas</option></select></label>
      <label>Forma<select value={forma} onChange={(e) => setForma(e.target.value)}><option value="">Todas</option>{FORMAS.map((f) => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}</select></label>
      <label>Categoria<select value={categoria} onChange={(e) => setCategoria(e.target.value)}><option value="">Todas</option>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
      <label>Quem lançou<select value={autor} onChange={(e) => setAutor(e.target.value)}><option value="">Todos</option>{pessoas.filter((p) => p.papel).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
      <div className="acoes filtros-acoes">
        <button className="botao primario" disabled={carregando}>{carregando ? 'Buscando…' : 'Pesquisar'}</button>
        {temFiltro && <button type="button" className="botao secundario" onClick={limpar}>Limpar filtros</button>}
      </div>
    </form>

    {filtroExibido && <p className="resultado-busca">Filtro ativo: mostrando só meses e dias com resultado em {anoExibido}. O caminho ano → mês → dia continua visível.</p>}
    <PainelTotais totais={totalAno} atualizando={carregando && meses.length > 0} />

    {carregando && meses.length === 0 ? <div className="esqueleto-bloco esqueleto-lista" role="status" aria-label="Carregando histórico" />
    : meses.length === 0 ? <section className="cartao vazio troca-conteudo"><strong>Nenhum lançamento em {anoExibido}</strong><p>{filtroExibido ? 'Nada combina com esses filtros neste ano. Limpe os filtros ou troque o ano.' : 'Quando houver lançamentos, eles aparecem aqui agrupados por mês e dia.'}</p></section>
    : <section key={`${anoExibido}-${filtroExibido ? 'filtro' : 'tudo'}`} className={`cartao hierarquia troca-conteudo${carregando ? ' conteudo-atualizando' : ''}`} aria-busy={carregando} aria-label={`Meses de ${anoExibido}`}>
        {meses.map((mesNo) => {
          const mesAberto = mesesAbertos.has(mesNo.chave);
          const dias = diasPorMes.get(mesNo.chave) ?? [];
          return <div key={mesNo.chave} className="no-mes">
            <button type="button" className="no-cabecalho" aria-expanded={mesAberto} onClick={() => void alternarMes(mesNo.chave)}>
              <span className="no-seta" aria-hidden="true">{'▸'}</span>
              <span className="no-titulo"><strong>{nomeMes(partesData(mesNo.chave).mes)} de {anoExibido}</strong><small>{mesNo.total.qtd} lançamento(s)</small></span>
              <TotaisNo total={mesNo.total} />
            </button>
            {mesAberto && <div className="no-dias">
              {carregandoNo === mesNo.chave ? <div className="esqueleto-linhas" role="status" aria-label="Carregando dias"><span /><span /><span /></div>
              : dias.length === 0 ? <p className="nota">Nenhum dia com movimentação neste mês.</p>
              : dias.map((diaNo) => {
                  const diaAberto = diasAbertos.has(diaNo.chave);
                  const linhas = linhasPorDia.get(diaNo.chave) ?? [];
                  const fechado = fechamentosAno.some((f) => f.data === diaNo.chave);
                  return <div key={diaNo.chave} className="no-dia">
                    <button type="button" className="no-cabecalho dia" aria-expanded={diaAberto} onClick={() => void alternarDia(diaNo.chave)}>
                      <span className="no-seta" aria-hidden="true">{'▸'}</span>
                      <span className="no-titulo"><strong>{formatarData(diaNo.chave)}</strong><small>{diaDaSemanaCurto(diaNo.chave)}{fechado ? ' · fechado 🔒' : ''} · {diaNo.total.qtd} lançamento(s)</small></span>
                      <TotaisNo total={diaNo.total} />
                    </button>
                    {diaAberto && <div className="no-lancamentos">
                      {carregandoNo === diaNo.chave ? <div className="esqueleto-linhas" role="status" aria-label="Carregando lançamentos"><span /><span /></div>
                      : <ListaLancamentos linhas={linhas} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} eu={eu}
                          diasFechados={new Set(fechamentosAno.map((f) => f.data))} categorias={categorias}
                          avisar={avisar} recarregar={async () => { await recarregar(); await carregarMeses(true); }}
                          vazio="Nenhum lançamento neste dia com os filtros atuais." />}
                    </div>}
                  </div>;
                })}
            </div>}
          </div>;
        })}
      </section>}
  </section>;
}

export function Busca({ categorias, pessoas, nomeCategoria, nomePessoa, eu, avisar, recarregar }: { categorias: Categoria[]; pessoas: Pessoa[]; nomeCategoria: (id: string) => string; nomePessoa: (id: string | null) => string; eu: Eu; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void> }) {
  const hoje = hojeBahia();
  const [inicio, setInicio] = useState(inicioMes(hoje));
  const [fim, setFim] = useState(hoje);
  const [texto, setTexto] = useState('');
  const [tipo, setTipo] = useState('');
  const [forma, setForma] = useState('');
  const [categoria, setCategoria] = useState('');
  const [autor, setAutor] = useState('');
  const [pagina, setPagina] = useState(1);
  const [linhas, setLinhas] = useState<Lancamento[]>([]);
  const [total, setTotal] = useState(0);
  const [totais, setTotais] = useState<Totais>(() => somar([]));
  const [carregando, setCarregando] = useState(false);
  const [fechamentosBusca, setFechamentosBusca] = useState<Fechamento[]>([]);
  const [textoDebounced, setTextoDebounced] = useState('');
  const seqBusca = useRef(0);
  useEffect(() => { const id = window.setTimeout(() => setTextoDebounced(texto), 350); return () => window.clearTimeout(id); }, [texto]);
  useEffect(() => { setPagina(1); }, [inicio, fim, textoDebounced, tipo, forma, categoria, autor]);
  const filtros = useMemo<Filtros>(() => ({ inicio, fim, texto: textoDebounced, tipo, forma, categoria, autor }), [inicio, fim, textoDebounced, tipo, forma, categoria, autor]);

  const buscar = useCallback(async () => {
    if (inicio > fim) { avisar('A data inicial precisa ser anterior à final.', true); return; }
    const seq = ++seqBusca.current;
    setCarregando(true);
    try {
      const [resultado, res, fechs] = await Promise.all([buscarLancamentos(filtros, pagina, 50), resumo(filtros, 'total'), listarFechamentos(inicio, fim)]);
      if (seq !== seqBusca.current) return;
      setLinhas(resultado.linhas); setTotal(resultado.total); setTotais(somar(res)); setFechamentosBusca(fechs);
    } catch (e) { if (seq === seqBusca.current) avisar(traduzirErro(e), true); }
    finally { if (seq === seqBusca.current) setCarregando(false); }
  }, [avisar, filtros, fim, inicio, pagina]);

  useEffect(() => { void buscar(); }, [buscar]);

  async function exportar() {
    try {
      const todas = await exportarLancamentos(filtros);
      baixarArquivo(`ion-eletric-busca-${inicio}-a-${fim}.csv`, gerarCsv(paraCsv(todas, nomeCategoria, nomePessoa)));
      avisar(`Exportação pronta: ${todas.length} lançamento(s).`);
    } catch (e) { avisar(traduzirErro(e), true); }
  }

  return <section>
    <div className="cabecalho-periodo"><div><p className="sobretitulo">Histórico</p><h1>Busca e <em>filtros</em></h1><p className="atualizado">Encontre lançamentos e exporte o resultado para Excel/SharePoint.</p></div></div>
    <form className="cartao filtros" onSubmit={(e) => { e.preventDefault(); if (pagina !== 1) setPagina(1); else void buscar(); }}>
      <label>De<input type="date" value={inicio} max={hojeBahia()} onChange={(e) => { if (!dataFutura(e.target.value)) setInicio(e.target.value); }} /></label>
      <label>Até<input type="date" value={fim} max={hojeBahia()} onChange={(e) => { if (!dataFutura(e.target.value)) setFim(e.target.value); }} /></label>
      <label className="filtro-texto">Texto na descrição<input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar…" /></label>
      <label>Tipo<select value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="">Todos</option><option value="entrada">Entradas</option><option value="saida">Saídas</option></select></label>
      <label>Forma<select value={forma} onChange={(e) => setForma(e.target.value)}><option value="">Todas</option>{FORMAS.map((f) => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}</select></label>
      <label>Categoria<select value={categoria} onChange={(e) => setCategoria(e.target.value)}><option value="">Todas</option>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
      <label>Quem lançou<select value={autor} onChange={(e) => setAutor(e.target.value)}><option value="">Todos</option>{pessoas.filter((p) => p.papel).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
      <div className="acoes filtros-acoes"><button className="botao primario" disabled={carregando}>{carregando ? 'Buscando…' : 'Buscar'}</button><button type="button" className="botao secundario" onClick={() => void exportar()}>Exportar CSV</button></div>
    </form>
    <PainelTotais totais={totais} atualizando={carregando} />
    <p className="resultado-busca">{total} lançamento(s) encontrado(s){total > 50 ? ` · página ${pagina} de ${Math.ceil(total / 50)}` : ''}{carregando ? <span className="atualizando-rotulo" role="status"> · Atualizando…</span> : null}</p>
    <div key={pagina} className={`troca-conteudo${carregando ? ' conteudo-atualizando' : ''}`} aria-busy={carregando}>
      <ListaLancamentos linhas={linhas} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} eu={eu} diasFechados={new Set(fechamentosBusca.map((f) => f.data))} categorias={categorias} avisar={avisar} recarregar={async () => { await recarregar(); await buscar(); }} vazio="Nenhum lançamento combina com esses filtros." mostrarData />
    </div>
    {total > 50 && <div className="paginacao"><button className="botao secundario" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Anterior</button><span>Página {pagina}</span><button className="botao secundario" disabled={pagina >= Math.ceil(total / 50)} onClick={() => setPagina(pagina + 1)}>Próxima</button></div>}
  </section>;
}

function AuditoriaAtividade() {
  const [registros, setRegistros] = useState<RegistroAuditoria[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erroAuditoria, setErroAuditoria] = useState<string | null>(null);
  const [grupo, setGrupo] = useState<GrupoAuditoria>('todos');
  const filtrosRef = useCarrosselAtivo<HTMLDivElement>(grupo);
  const [temMais, setTemMais] = useState(false);
  // Hoje nasce aberto e dias passados recolhidos; o toque do admin manda.
  const [diasAbertosManual, setDiasAbertosManual] = useState<Set<string>>(new Set());
  const [diasFechadosManual, setDiasFechadosManual] = useState<Set<string>>(new Set());
  const seqRef = useRef(0);

  const carregar = useCallback(async (antes?: { ocorridoEm: string; id: number }) => {
    const seq = ++seqRef.current;
    setCarregando(true);
    try {
      const pagina = await listarAuditoria(60, antes);
      if (seq !== seqRef.current) return;
      setRegistros((atuais) => (antes ? [...atuais, ...pagina] : pagina));
      setTemMais(pagina.length === 60);
      setErroAuditoria(null);
    } catch (e) {
      if (seq !== seqRef.current) return;
      const msg = e instanceof Error ? e.message : '';
      setErroAuditoria(/listar_auditoria|function|schema cache/i.test(msg)
        ? 'A auditoria ainda não foi ativada no banco de dados.'
        : traduzirErro(e));
    } finally {
      if (seq === seqRef.current) setCarregando(false);
    }
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);

  const visiveis = grupo === 'todos' ? registros : registros.filter((r) => grupoDaAcao(r.acao) === grupo);
  const gruposPorDia = agruparAuditoriaPorDia(visiveis);
  const ultimo = registros[registros.length - 1];
  const diaAberto = (data: string, abertoInicial: boolean) =>
    diasAbertosManual.has(data) || (abertoInicial && !diasFechadosManual.has(data));
  function alternarDiaAuditoria(data: string, abertoInicial: boolean) {
    const aberto = diaAberto(data, abertoInicial);
    setDiasAbertosManual((atual) => { const novo = new Set(atual); if (aberto) novo.delete(data); else novo.add(data); return novo; });
    setDiasFechadosManual((atual) => { const novo = new Set(atual); if (aberto) novo.add(data); else novo.delete(data); return novo; });
  }

  return (
    <section className="cartao config-cartao largo-config" aria-labelledby="titulo-auditoria">
      <h2 id="titulo-auditoria">Atividade e auditoria</h2>
      <p className="subtitulo">Quem entrou e quem salvou ou alterou algo, com data e hora da Bahia. Somente o administrador vê esta lista. Os registros começam a partir da ativação da auditoria; o que aconteceu antes não é reconstruído.</p>
      <div className="auditoria-controles">
        <div ref={filtrosRef} className="segmentado carrossel" aria-label="Filtrar atividade">
          {([
            ['todos', 'Tudo'],
            ['logins', 'Logins'],
            ['lancamentos', 'Lançamentos'],
            ['acessos', 'Acessos'],
            ['alteracoes', 'Alterações'],
          ] as [GrupoAuditoria, string][]).map(([valor, rotulo]) => (
            <button key={valor} type="button" aria-pressed={grupo === valor}
              className={grupo === valor ? 'ativo' : ''} onClick={() => setGrupo(valor)}>
              {rotulo}
            </button>
          ))}
        </div>
        <button type="button" className="botao secundario pequeno" disabled={carregando}
          onClick={() => void carregar()}>
          {carregando ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>
      {erroAuditoria && <p className="aviso erro" role="alert">{erroAuditoria}</p>}
      {carregando && registros.length === 0 ? (
        <div className="esqueleto-linhas" role="status" aria-label="Carregando atividade"><span /><span /><span /></div>
      ) : visiveis.length ? (
        <div key={grupo} className={`lista-auditoria troca-conteudo${carregando ? ' conteudo-atualizando' : ''}`} aria-busy={carregando}>
          {gruposPorDia.map((grupoDia) => {
            const aberto = diaAberto(grupoDia.data, grupoDia.abertoInicial);
            const qtd = grupoDia.registros.length;
            return (
              <section key={grupoDia.data} className="auditoria-dia">
                <button
                  type="button"
                  className="auditoria-dia-cabecalho"
                  aria-expanded={aberto}
                  onClick={() => alternarDiaAuditoria(grupoDia.data, grupoDia.abertoInicial)}
                >
                  <span className="no-seta" aria-hidden="true">{'▸'}</span>
                  <span><strong>{grupoDia.abertoInicial ? `Hoje · ${grupoDia.titulo}` : grupoDia.titulo}</strong><small>{qtd} registro{qtd === 1 ? '' : 's'}{grupo === 'todos' ? '' : ' neste filtro'}</small></span>
                  <span className="auditoria-dia-acao">{aberto ? 'Recolher' : 'Expandir'}</span>
                </button>
                {aberto && (
                  <div className="auditoria-dia-registros">
                    {grupoDia.registros.map((r) => (
                      <article key={r.id} className="auditoria-linha">
                        <AvatarPessoa rotulo={r.atorNome} pequeno />
                        <div className="auditoria-texto">
                          <p><strong>{r.atorNome}</strong> <span className="etiqueta papel-pendente">{rotuloAcao(r.acao)}</span></p>
                          <p className="auditoria-resumo">{r.resumo}</p>
                          <small>{formatarDataHora(r.ocorridoEm)} · horário da Bahia{r.atorTipo === 'dispositivo' ? ' · aparelho sem PIN' : r.atorTipo === 'email' ? ' · conta com e-mail' : ''}</small>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <p className="nota">{grupo === 'todos'
          ? 'Nenhuma atividade registrada ainda. Entradas e alterações passam a aparecer aqui.'
          : 'Nada neste filtro nos registros carregados.'}</p>
      )}
      {temMais && ultimo && (
        <div className="acoes">
          <button type="button" className="botao secundario pequeno" disabled={carregando}
            onClick={() => void carregar({ ocorridoEm: ultimo.ocorridoEm, id: ultimo.id })}>
            {carregando ? 'Carregando…' : 'Mostrar registros mais antigos'}
          </button>
        </div>
      )}
    </section>
  );
}

export function Configuracoes({ eu, categorias, pessoas, metas, vendasAnteriores, ano, mes, avisar, recarregar, recarregarEu }: { eu: Eu; categorias: Categoria[]; pessoas: Pessoa[]; metas: Meta[]; vendasAnteriores: VendaAnterior[]; ano: number; mes: number; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void>; recarregarEu: () => Promise<void> }) {
  const admin = eu.papel === 'admin';
  const [nome, setNome] = useState(eu.nome);
  useEffect(() => { setNome(eu.nome); }, [eu.nome]);
  const [metaMes, setMetaMes] = useState('');
  const [metaAno, setMetaAno] = useState('');
  const [referenciaAnterior, setReferenciaAnterior] = useState(`${ano}-${String(mes).padStart(2, '0')}`);
  const [valorAnterior, setValorAnterior] = useState('');
  const [listaAnteriores, setListaAnteriores] = useState<VendaAnterior[]>(vendasAnteriores);
  const anteriorSujoRef = useRef(false);
  const [novaCategoria, setNovaCategoria] = useState('');
  const [pendente, setPendente] = useState<string | null>(null);
  const [solicitacoes, setSolicitacoes] = useState<SolicitacaoDispositivo[]>([]);
  const [erroSolicitacoes, setErroSolicitacoes] = useState<string | null>(null);
  const metaSujoRef = useRef<{ mes: boolean; ano: boolean }>({ mes: false, ano: false });
  const carregarSolicitacoes = useCallback(async () => {
    if (!admin) return;
    try { setSolicitacoes(await listarSolicitacoesDispositivo()); setErroSolicitacoes(null); }
    catch (e) { setErroSolicitacoes(traduzirErro(e)); }
  }, [admin]);
  useEffect(() => {
    void carregarSolicitacoes();
    const id = window.setInterval(() => void carregarSolicitacoes(), 15000);
    return () => window.clearInterval(id);
  }, [carregarSolicitacoes]);

  useEffect(() => {
    const mm = metas.find((m) => m.mes === mes);
    const ma = metas.find((m) => m.mes === 0);
    if (!metaSujoRef.current.mes) setMetaMes(mm ? String(mm.valor).replace('.', ',') : '');
    if (!metaSujoRef.current.ano) setMetaAno(ma ? String(ma.valor).replace('.', ',') : '');
  }, [metas, mes]);

  // Referência segue o mês aberto no Caixa até o admin escolher outra.
  useEffect(() => {
    if (!anteriorSujoRef.current) setReferenciaAnterior(`${ano}-${String(mes).padStart(2, '0')}`);
  }, [ano, mes]);

  const anoAnterior = Number(referenciaAnterior.slice(0, 4));
  const mesAnterior = Number(referenciaAnterior.slice(5, 7));
  useEffect(() => {
    let ativo = true;
    if (anoAnterior === ano) { setListaAnteriores(vendasAnteriores); return; }
    listarVendasAnteriores(anoAnterior)
      .then((lista) => { if (ativo) setListaAnteriores(lista); })
      .catch((e) => { if (ativo) avisar(traduzirErro(e), true); });
    return () => { ativo = false; };
  }, [ano, anoAnterior, avisar, vendasAnteriores]);

  useEffect(() => {
    if (anteriorSujoRef.current) return;
    const atual = listaAnteriores.find((v) => v.ano === anoAnterior && v.mes === mesAnterior);
    setValorAnterior(atual ? String(atual.valor).replace('.', ',') : '');
  }, [anoAnterior, listaAnteriores, mesAnterior]);

  async function acao(chave: string, fn: () => PromiseLike<{ error: unknown }>, sucesso: string) {
    setPendente(chave);
    let error: unknown = null;
    try { ({ error } = await fn()); } catch (e) { error = e; }
    setPendente(null);
    if (error) avisar(traduzirErro(error), true);
    else { avisar(sucesso); await recarregar(); }
  }

  async function salvarMeta(mesMeta: number, texto: string) {
    const valor = parseValor(texto);
    if (!valor || valor <= 0) return avisar('Informe uma meta maior que zero.', true);
    metaSujoRef.current[mesMeta === 0 ? 'ano' : 'mes'] = false;
    await acao(`meta-${mesMeta}`, () => supabase.from('metas').upsert({ ano, mes: mesMeta, valor, atualizado_por: eu.id, atualizado_em: new Date().toISOString() }, { onConflict: 'ano,mes' }), 'Meta salva.');
  }

  async function excluirMeta(mesMeta: number) {
    if (!window.confirm('Excluir esta meta?')) return;
    await acao(`meta-excluir-${mesMeta}`, () => supabase.from('metas').delete().eq('ano', ano).eq('mes', mesMeta), 'Meta excluída.');
  }

  async function salvarAnterior() {
    const valor = parseValor(valorAnterior);
    if (valor === null || valor < 0) return avisar('Informe um valor de vendas anteriores maior ou igual a zero.', true);
    if (!anoAnterior || mesAnterior < 1 || mesAnterior > 12) return avisar('Escolha o mês de referência.', true);
    if (referenciaAnterior > hojeBahia().slice(0, 7)) return avisar('O mês de referência não pode ser futuro.', true);
    anteriorSujoRef.current = false;
    setPendente('vendas-anteriores');
    try {
      await salvarVendaAnterior(anoAnterior, mesAnterior, valor);
      avisar(valor > 0
        ? `Valores anteriores de ${nomeMes(mesAnterior)} salvos: ${formatarBRL(valor)} fora do site.`
        : `Valores anteriores de ${nomeMes(mesAnterior)} removidos.`);
      const lista = await listarVendasAnteriores(anoAnterior).catch(() => listaAnteriores);
      setListaAnteriores(lista);
      await recarregar();
    } catch (e) { avisar(traduzirErro(e), true); }
    finally { setPendente(null); }
  }

  const jaAlterouNome = !admin && eu.nomeAlteradoEm !== null;
  async function salvarMeuNome() {
    const novo = nome.trim();
    if (!novo) return avisar('Informe seu nome.', true);
    if (novo === eu.nome) return avisar('O nome já é esse; nada foi alterado.');
    if (!admin && !window.confirm(`Alterar seu nome para "${novo}"? Você só pode mudar o próprio nome uma vez. Depois disso, só o administrador poderá alterar.`)) return;
    await acao('perfil', () => eu.tipoAcesso === 'dispositivo'
      ? supabase.rpc('atualizar_nome_dispositivo', { p_nome: novo })
      : supabase.from('profiles').update({ nome: novo }).eq('id', eu.id), 'Nome atualizado.');
    await recarregarEu();
  }

  async function alterarNomeAdmin(id: string, nomeAtual: string, origem: 'email' | 'dispositivo') {
    const novo = window.prompt(`Novo nome exibido para ${nomeAtual}:`, nomeAtual)?.trim();
    if (!novo || novo === nomeAtual) return;
    if (novo.length > 80) return avisar('Nome muito longo.', true);
    setPendente(`nome-${id}`);
    try {
      await alterarNomeUsuario(id, novo, origem);
      avisar('Nome atualizado.');
      await Promise.all([carregarSolicitacoes(), recarregar()]);
      if (id === eu.id) await recarregarEu();
    } catch (e) { avisar(traduzirErro(e), true); }
    finally { setPendente(null); }
  }

  async function definirPapel(pessoa: Pessoa, papel: Papel | null) {
    const texto = papel ? `Liberar ${pessoa.nome} como ${rotuloPapel(papel).toLowerCase()}?` : `Remover o acesso de ${pessoa.nome}?`;
    if (!window.confirm(texto)) return;
    await acao(`papel-${pessoa.id}`, () => supabase.rpc('definir_papel', { p_user: pessoa.id, p_role: papel }), papel ? 'Acesso atualizado.' : 'Acesso removido.');
    if (pessoa.id === eu.id) await recarregarEu();
  }

  async function decidir(sol: SolicitacaoDispositivo, acao: 'aprovar' | 'recusar' | 'revogar' | 'reativar', papel: Papel | null = null) {
    const texto = acao === 'aprovar' ? `Aprovar ${sol.nome} (código ${sol.codigoConferencia}) como ${papel === 'admin' ? 'administrador' : 'funcionário'} neste aparelho por 1 mês?`
      : acao === 'recusar' ? `Recusar a solicitação de ${sol.nome}?`
      : acao === 'revogar' ? `Revogar o acesso de ${sol.nome} neste aparelho?`
      : `Reativar o acesso de ${sol.nome} neste aparelho?`;
    if (!window.confirm(texto)) return;
    setPendente(`dispositivo-${sol.id}`);
    try {
      await decidirAcessoDispositivo(sol.id, acao, papel);
      avisar('Acesso atualizado.');
      await Promise.all([carregarSolicitacoes(), recarregar()]);
    } catch (e) { avisar(traduzirErro(e), true); }
    finally { setPendente(null); }
  }

  async function apagarSolicitacao(sol: SolicitacaoDispositivo) {
    const rotulo = sol.status === 'revogado' ? 'revogada' : sol.status === 'recusado' ? 'recusada' : 'expirada';
    if (!window.confirm(`Apagar a autorização ${rotulo} de ${sol.nome} da lista de acessos? Ela some do histórico de solicitações. Os lançamentos e dados do caixa não são apagados. Se a pessoa voltar, precisará solicitar acesso de novo.`)) return;
    setPendente(`dispositivo-${sol.id}`);
    try {
      await apagarAcessoDispositivo(sol.id);
      avisar('Autorização apagada da lista de acessos.');
      await Promise.all([carregarSolicitacoes(), recarregar()]);
    } catch (e) { avisar(traduzirErro(e), true); }
    finally { setPendente(null); }
  }

  return <section>
    <div className="cabecalho-periodo"><div><p className="sobretitulo">{admin ? 'Administrador' : 'Minha conta'}</p><h1><em>Configurações</em></h1><p className="atualizado">{admin ? 'Usuários, metas, valores anteriores e categorias da loja.' : 'Seu nome exibido nos lançamentos.'}</p></div></div>
    <div className="grade-config">
      {admin && <>
      <section className="cartao config-cartao largo-config">
        <h2>Solicitações de acesso sem PIN</h2>
        <p className="subtitulo">Confira o código mostrado no aparelho da pessoa antes de aprovar. A aprovação vale por <strong>1 mês</strong>; depois a pessoa solicita de novo e você aprova outra vez. Revogue se o aparelho for perdido ou trocado. Autorização revogada, recusada ou expirada pode ser apagada da lista; os lançamentos da pessoa permanecem.</p>
        <div className="acoes"><button type="button" className="botao secundario pequeno" onClick={() => void carregarSolicitacoes()}>Atualizar solicitações</button></div>
        {erroSolicitacoes && <p className="aviso erro" role="alert">Não foi possível carregar as solicitações: {erroSolicitacoes}</p>}
        <div className="solicitacoes">{solicitacoes.length ? solicitacoes.map((sol) => <article key={sol.id} className="solicitacao-linha">
          <div><strong>{sol.nome}</strong><small>código {sol.codigoConferencia} · solicitado em {sol.solicitadoEm ? formatarDataHora(sol.solicitadoEm) : '—'}{sol.expiraEm && sol.status === 'pendente' ? ` · solicitação expira em ${formatarDataHora(sol.expiraEm)}` : ''}{sol.status === 'aprovado' && sol.sessaoExpiraEm ? ` · autorização válida até ${formatarDataHora(sol.sessaoExpiraEm)}` : ''}{sol.status === 'expirado' && sol.sessaoExpiraEm ? ` · autorização venceu em ${formatarDataHora(sol.sessaoExpiraEm)}` : ''}{sol.ultimoUsoEm ? ` · último uso em ${formatarDataHora(sol.ultimoUsoEm)}` : ''}{sol.nomeAlteradoEm ? ' · já usou a alteração própria de nome' : ''}</small></div>
          <span className={`etiqueta ${sol.status === 'aprovado' ? 'papel-funcionario' : 'papel-pendente'}`}>{sol.status === 'aprovado' ? rotuloPapel(sol.papel) : sol.status}</span>
          <div className="acoes">
            {sol.status === 'pendente' && <><button className="botao primario pequeno" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'aprovar', 'funcionario')}>Aprovar funcionário</button><button className="botao secundario pequeno" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'aprovar', 'admin')}>Aprovar chefe</button><button className="botao fantasma pequeno perigo-texto" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'recusar')}>Recusar</button></>}
            {(sol.status === 'aprovado' || sol.status === 'pendente') && <button className="botao secundario pequeno" disabled={pendente === `nome-${sol.id}`} onClick={() => void alterarNomeAdmin(sol.id, sol.nome, 'dispositivo')}>Alterar nome</button>}
            {sol.status === 'aprovado' && <button className="botao fantasma pequeno perigo-texto" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'revogar')}>Revogar aparelho</button>}
            {(sol.status === 'revogado' || sol.status === 'recusado') && <button className="botao secundario pequeno" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'reativar', sol.papel ?? 'funcionario')}>Reativar por 1 mês</button>}
            {sol.status === 'expirado' && <span className="nota">Aguardando nova solicitação da pessoa</span>}
            {podeApagarAcesso(sol.status) && <button className="botao fantasma pequeno perigo-texto" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void apagarSolicitacao(sol)}>Apagar</button>}
          </div>
        </article>) : <p className="nota">Nenhuma solicitação de aparelho ainda.</p>}</div>
      </section>

      <AuditoriaAtividade />

      <section className="cartao config-cartao largo-config">
        <h2>Contas antigas com e-mail</h2>
        <p className="subtitulo">Contas criadas antes pelo e-mail/senha. Novas contas usam a solicitação sem PIN acima. Ninguém sem liberação vê os valores.</p>
        <div className="lista-usuarios">{pessoas.filter((p) => p.email.includes('@')).map((p) => <article key={p.id} className="usuario-linha"><div><strong>{p.nome}{p.id === eu.id ? ' (você)' : ''}</strong><small>{p.email} · cadastro em {formatarData(p.criadoEm.slice(0, 10))}{p.nomeAlteradoEm ? ' · já usou a alteração própria de nome' : ''}</small></div><span className={`etiqueta papel-${p.papel ?? 'pendente'}`}>{rotuloPapel(p.papel)}</span><div className="acoes">
          <button className="botao secundario pequeno" disabled={pendente === `nome-${p.id}`} onClick={() => void alterarNomeAdmin(p.id, p.nome, 'email')}>Alterar nome</button>
          {p.papel !== 'funcionario' && <button className="botao secundario pequeno" disabled={pendente === `papel-${p.id}`} onClick={() => void definirPapel(p, 'funcionario')}>Funcionário</button>}
          {p.papel !== 'admin' && <button className="botao secundario pequeno" disabled={pendente === `papel-${p.id}`} onClick={() => void definirPapel(p, 'admin')}>Administrador</button>}
          {p.papel && <button className="botao fantasma pequeno perigo-texto" disabled={pendente === `papel-${p.id}`} onClick={() => void definirPapel(p, null)}>Remover acesso</button>}
        </div></article>)}</div>
      </section>

      <section className="cartao config-cartao largo-config vendas-anteriores-card">
        <h2>Vendas anteriores ao site / fora do caixa</h2>
        <p className="subtitulo">Use quando o mês já tinha vendas antes de começar no site, ou vendas que ficaram fora do caixa. Esse valor entra na <strong>meta</strong> e aparece separado como <strong>“Valores anteriores”</strong> nos gráficos e relatórios.</p>
        <div className="aviso alerta vendas-anteriores-aviso" role="note">
          <strong>Para não contar duas vezes:</strong> informe só o valor que <strong>ainda não está lançado no site</strong>. Exemplo: venderam R$ 5.000 no mês e R$ 812 já estão lançados aqui; informe <strong>R$ 4.188</strong>. Se atualizar toda semana, ajuste este valor externo conforme os lançamentos forem entrando: venda que passar a estar no site sai daqui.
        </div>
        <div className="vendas-anteriores-form">
          <label>Mês de referência<input type="month" value={referenciaAnterior} max={hojeBahia().slice(0, 7)} onChange={(e) => { if (!e.target.value) return; anteriorSujoRef.current = false; setReferenciaAnterior(e.target.value); }} /></label>
          <label>Valor fora do site (R$)<div className="campo-com-botao"><input inputMode="decimal" placeholder="Ex.: 5.000,00" value={valorAnterior} onChange={(e) => { anteriorSujoRef.current = true; setValorAnterior(e.target.value); }} /><button className="botao primario" disabled={pendente === 'vendas-anteriores'} onClick={() => void salvarAnterior()}>{pendente === 'vendas-anteriores' ? 'Salvando…' : 'Salvar'}</button></div></label>
        </div>
        <p className="nota">Salvar <strong>0</strong> remove o valor daquele mês. Ele não vira lançamento, não entra no saldo, no ticket médio nem em forma de pagamento; serve para a meta mostrar o percentual real do mês. Somente administrador altera, e a mudança fica na auditoria.</p>
        <div className="metas-resumo">{listaAnteriores.length ? listaAnteriores.map((v) => <p key={`${v.ano}-${v.mes}`}><span>{nomeMes(v.mes)} de {v.ano}</span><strong>{formatarBRL(v.valor)}</strong></p>) : <p>Nenhum valor anterior configurado para {anoAnterior}.</p>}</div>
      </section>

      <section className="cartao config-cartao">
        <h2>Metas de {ano}</h2>
        <p className="subtitulo">Calculadas sobre as <strong>entradas brutas</strong>, sem descontar saídas.</p>
        <div className="formulario">
          <label>Meta de {nomeMes(mes)}<div className="campo-com-botao"><input inputMode="decimal" placeholder="Ex.: 80.000,00" value={metaMes} onChange={(e) => { metaSujoRef.current.mes = true; setMetaMes(e.target.value); }} /><button className="botao primario" onClick={() => void salvarMeta(mes, metaMes)}>Salvar</button></div></label>
          {metas.some((m) => m.mes === mes) && <button className="botao fantasma perigo-texto alinhar-esquerda" onClick={() => void excluirMeta(mes)}>Excluir meta do mês</button>}
          <label>Meta anual<div className="campo-com-botao"><input inputMode="decimal" placeholder="Ex.: 900.000,00" value={metaAno} onChange={(e) => { metaSujoRef.current.ano = true; setMetaAno(e.target.value); }} /><button className="botao primario" onClick={() => void salvarMeta(0, metaAno)}>Salvar</button></div></label>
          {metas.some((m) => m.mes === 0) && <button className="botao fantasma perigo-texto alinhar-esquerda" onClick={() => void excluirMeta(0)}>Excluir meta anual</button>}
        </div>
        <div className="metas-resumo">{metas.length ? metas.map((m) => <p key={m.mes}><span>{m.mes === 0 ? 'Ano' : nomeMes(m.mes)}</span><strong>{formatarBRL(m.valor)}</strong></p>) : <p>Nenhuma meta cadastrada para {ano}.</p>}</div>
      </section>

      <section className="cartao config-cartao">
        <h2>Categorias</h2>
        <p className="subtitulo">Desative categorias que não devem aparecer em novos lançamentos. O histórico permanece.</p>
        <form className="campo-com-botao" onSubmit={(e) => { e.preventDefault(); const nomeCat = novaCategoria.trim(); if (!nomeCat) return; void acao('categoria-nova', () => supabase.from('categorias').insert({ nome: nomeCat, ordem: Math.max(0, ...categorias.map((c) => c.ordem)) + 10 }), 'Categoria criada.').then(() => setNovaCategoria('')); }}>
          <input maxLength={40} placeholder="Nova categoria" value={novaCategoria} onChange={(e) => setNovaCategoria(e.target.value)} />
          <button className="botao primario">Adicionar</button>
        </form>
        <div className="lista-categorias">{categorias.map((c) => <div key={c.id} className="categoria-linha"><span className={c.ativa ? '' : 'inativa'}>{c.nome}</span><button className="botao fantasma pequeno" onClick={() => void acao(`categoria-${c.id}`, () => supabase.from('categorias').update({ ativa: !c.ativa }).eq('id', c.id), c.ativa ? 'Categoria desativada.' : 'Categoria ativada.')}>{c.ativa ? 'Desativar' : 'Ativar'}</button></div>)}</div>
      </section>

      </>}
      <section className="cartao config-cartao">
        <h2>Meu perfil</h2>
        <div className="formulario">
          {!admin && !jaAlterouNome && <div className="aviso alerta" role="note"><strong>Atenção:</strong> você pode alterar seu nome <strong>apenas uma vez</strong>. Confira a escrita antes de salvar; depois disso, só o administrador poderá alterar.</div>}
          {jaAlterouNome && <div className="aviso" role="note">Você já usou sua alteração de nome{eu.nomeAlteradoEm ? ` em ${formatarDataHora(eu.nomeAlteradoEm)}` : ''}. Agora só o administrador pode alterar seu nome.</div>}
          <label>Nome exibido nos lançamentos<div className="campo-com-botao"><input maxLength={80} value={nome} disabled={jaAlterouNome} onChange={(e) => setNome(e.target.value)} /><button className="botao primario" disabled={jaAlterouNome || pendente === 'perfil'} onClick={() => void salvarMeuNome()}>{pendente === 'perfil' ? 'Salvando…' : 'Salvar'}</button></div></label>
          <p className="nota">{admin ? 'Como administrador, você pode alterar seu nome quando quiser.' : eu.tipoAcesso === 'dispositivo' ? 'Acesso por aparelho aprovado, sem PIN.' : `E-mail: ${eu.email}`}</p>
        </div>
      </section>
    </div>
  </section>;
}
