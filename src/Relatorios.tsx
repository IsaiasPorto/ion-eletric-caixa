import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FORMAS,
  baixarArquivo,
  formatarBRL,
  formatarData,
  gerarCsv,
  hojeBahia,
  partesData,
  rotuloForma,
} from './lib/caixa';
import {
  calcularBI,
  gerarCsvPowerBI,
  linhasPowerBI,
  periodoPreset,
  type GrupoBI,
  type PeriodoBI,
  type PresetPeriodo,
} from './lib/bi';
import { baixarBlob, gerarPdfRelatorio, gerarXlsxPowerBI } from './lib/exportacao';
import { ValorAnimado, ValorBRL, ValorPercentual } from './lib/valorAnimado';
import { Carrossel } from './lib/Carrossel';
import {
  exportarLancamentos,
  listarMetas,
  listarVendasAnterioresPeriodo,
  paraCsv,
  type Categoria,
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
  avisar: (texto: string, erro?: boolean) => void;
}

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

export default function Relatorios({ categorias, pessoas, nomeCategoria, nomePessoa, avisar }: Props) {
  const hoje = hojeBahia();
  const [preset, setPreset] = useState<PresetPeriodo>('mes');
  const [referencia, setReferencia] = useState(hoje);
  const [inicioCustom, setInicioCustom] = useState(hoje.slice(0, 8) + '01');
  const [fimCustom, setFimCustom] = useState(hoje);
  const [forma, setForma] = useState('');
  const [categoria, setCategoria] = useState('');
  const [autor, setAutor] = useState('');
  // Snapshot do que está na tela: ao trocar período/filtro, o relatório
  // anterior continua visível (só esmaecido) até o novo chegar. Sem isso o
  // conteúdo colapsava para um "Preparando..." baixinho, a página encolhia
  // e o navegador puxava a rolagem para o topo (o glitch do vídeo).
  const [exibido, setExibido] = useState<{
    linhas: Lancamento[]; metas: Meta[]; vendasAnteriores: VendaAnterior[]; periodo: PeriodoBI; filtrosTexto: string; chave: string;
  } | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [exportando, setExportando] = useState('');
  const [erroCarga, setErroCarga] = useState(false);
  const cargaRef = useRef(0);

  const periodo: PeriodoBI = useMemo(() => {
    if (preset === 'personalizado') {
      const inicio = inicioCustom <= fimCustom ? inicioCustom : fimCustom;
      const fim = inicioCustom <= fimCustom ? fimCustom : inicioCustom;
      return { inicio, fim, titulo: `${formatarData(inicio)} a ${formatarData(fim)}` };
    }
    return periodoPreset(preset, referencia);
  }, [fimCustom, inicioCustom, preset, referencia]);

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
      const anoInicio = partesData(periodo.inicio).ano;
      const anoFim = partesData(periodo.fim).ano;
      const anos = Array.from({ length: anoFim - anoInicio + 1 }, (_, i) => anoInicio + i);
      const [dados, metasPorAno, vendasAnteriores] = await Promise.all([
        exportarLancamentos({
          inicio: periodo.inicio,
          fim: periodo.fim,
          ...(forma ? { forma } : {}),
          ...(categoria ? { categoria } : {}),
          ...(autor ? { autor } : {}),
        }),
        Promise.all(anos.map((ano) => listarMetas(ano))),
        // Com filtro de forma/categoria/autor, o valor manual não tem como
        // pertencer ao recorte; ele fica fora para não distorcer a leitura.
        forma || categoria || autor
          ? Promise.resolve([] as VendaAnterior[])
          : listarVendasAnterioresPeriodo(periodo.inicio, periodo.fim),
      ]);
      if (carga !== cargaRef.current) return;
      setErroCarga(false);
      const textoFiltros = [
        `Período: ${periodo.titulo}`,
        forma ? `Forma: ${rotuloForma(forma)}` : 'Todas as formas de pagamento',
        categoria ? `Categoria: ${nomeCategoria(categoria)}` : 'Todas as categorias',
        autor ? `Autor: ${nomePessoa(autor)}` : 'Todos os autores',
        forma || categoria || autor
          ? 'Valores anteriores fora deste recorte filtrado'
          : 'Valores anteriores separados quando configurados',
      ].join(' · ');
      setExibido({
        linhas: dados,
        metas: metasPorAno.flat(),
        vendasAnteriores,
        periodo,
        filtrosTexto: textoFiltros,
        chave: `${periodo.inicio}|${periodo.fim}|${forma}|${categoria}|${autor}`,
      });
    } catch {
      if (carga === cargaRef.current) { setErroCarga(true); avisar('Não foi possível carregar o relatório. Exportações bloqueadas até atualizar com sucesso.', true); }
    } finally {
      if (carga === cargaRef.current) setCarregando(false);
    }
  }, [autor, categoria, forma, periodo, nomeCategoria, nomePessoa, avisar]);

  useEffect(() => { void carregar(); }, [carregar]);

  const periodoExibido = exibido?.periodo ?? periodo;
  const linhas = exibido?.linhas ?? [];
  const resumo = useMemo(
    () => calcularBI(linhas, periodoExibido, exibido?.metas ?? [], nomeCategoria, nomePessoa, exibido?.vendasAnteriores ?? []),
    [linhas, periodoExibido, exibido, nomeCategoria, nomePessoa],
  );
  const filtrosTexto = exibido?.filtrosTexto ?? `Período: ${periodo.titulo}`;
  const nomeArquivo = `ion-eletric-relatorio-${periodoExibido.inicio}-a-${periodoExibido.fim}`;

  async function baixarPdf() {
    setExportando('pdf');
    try {
      const blob = gerarPdfRelatorio({ periodoTitulo: periodoExibido.titulo, filtrosTexto, geradoEm: new Date(), resumo });
      baixarBlob(`${nomeArquivo}.pdf`, blob);
      avisar('PDF do relatório baixado.');
    } catch {
      avisar('Não foi possível gerar o PDF.', true);
    } finally {
      setExportando('');
    }
  }

  async function exportarPowerBI() {
    setExportando('powerbi');
    try {
      // No XLSX os lançamentos ficam puros; o valor manual vai na aba
      // ValoresAnteriores e no Resumo, sem virar linha de lançamento.
      const dados = linhasPowerBI(linhas, nomeCategoria, nomePessoa);
      baixarBlob(`${nomeArquivo}-power-bi.xlsx`, gerarXlsxPowerBI(dados, resumo, periodoExibido.titulo, filtrosTexto));
      avisar('Arquivo para Power BI baixado em Excel (.xlsx).');
    } catch {
      avisar('Não foi possível gerar o arquivo do Power BI.', true);
    } finally {
      setExportando('');
    }
  }

  async function baixarCsvPowerBI() {
    setExportando('csv-powerbi');
    try {
      await new Promise((r) => setTimeout(r, 0));
      const dados = linhasPowerBI(linhas, nomeCategoria, nomePessoa, resumo.detalheAnteriores);
      baixarArquivo(`${nomeArquivo}-power-bi.csv`, gerarCsvPowerBI(dados));
      avisar('CSV estruturado para Power BI baixado.');
    } catch { avisar('Não foi possível gerar o CSV do Power BI.', true); }
    finally { setExportando(''); }
  }

  async function baixarCsvDetalhado() {
    setExportando('csv-detalhado');
    try {
      await new Promise((r) => setTimeout(r, 0));
      baixarArquivo(`${nomeArquivo}-detalhado.csv`, gerarCsv(paraCsv(linhas, nomeCategoria, nomePessoa), resumo.valoresAnteriores > 0 ? [{ rotulo: periodoExibido.titulo, valor: resumo.valoresAnteriores }] : []));
      avisar('CSV detalhado baixado.');
    } catch { avisar('Não foi possível gerar o CSV detalhado.', true); }
    finally { setExportando(''); }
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
          <button className="botao primario" disabled={carregando || erroCarga || exportando !== ''} onClick={() => void baixarPdf()}>
            {exportando === 'pdf' ? 'Gerando PDF…' : 'Baixar PDF'}
          </button>
          <button className="botao secundario" disabled={carregando || erroCarga || exportando !== ''} onClick={() => void exportarPowerBI()}>
            {exportando === 'powerbi' ? 'Gerando arquivo…' : 'Exportar para Power BI'}
          </button>
          <button className="botao fantasma pequeno" disabled={carregando || erroCarga || exportando !== ''} onClick={() => void baixarCsvPowerBI()}>CSV Power BI</button>
          <button className="botao fantasma pequeno" disabled={carregando || erroCarga || exportando !== ''} onClick={() => void baixarCsvDetalhado()}>CSV detalhado</button>
        </div>
      </div>

      <form className={`cartao bi-filtros${preset === 'personalizado' ? ' personalizado' : ''}`} onSubmit={(e) => { e.preventDefault(); void carregar(); }}>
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
      </form>

      <p className="bi-filtros-texto">{filtrosTexto}{carregando && exibido ? <span className="atualizando-rotulo" role="status"> · Atualizando…</span> : null}</p>

      {!exibido ? (
        <EsqueletoRelatorio />
      ) : (
        <div key={exibido.chave} className={`troca-conteudo${carregando ? ' conteudo-atualizando' : ''}`} aria-busy={carregando}>
          <div className={`bi-kpis${resumo.valoresAnteriores > 0 ? ' com-anteriores' : ''}`}>
            <Kpi rotulo="Entradas no site" numerico={resumo.entradasSite} detalhe={`${resumo.qtdEntradas} entrada(s) lançada(s)`} classe="entrada" />
            {resumo.valoresAnteriores > 0 && <>
              <Kpi rotulo="Valores anteriores" numerico={resumo.valoresAnteriores} detalhe="Fora do site; só p/ meta" classe="anteriores" />
              <Kpi rotulo="Considerado p/ meta" numerico={resumo.entradasConsideradas} detalhe="Site + anteriores" classe="considerado" />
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

          <div className="bi-grade-principal">
            <GraficoEvolucao resumo={resumo} />
            <GraficoFormas grupos={resumo.porForma} />
          </div>

          <div className="bi-grade">
            <BarrasGrupos
              titulo="Categorias"
              explicacao="Mostra quais tipos de movimento mais trouxeram entradas."
              grupos={resumo.porCategoria}
              limite={7}
            />
            <BarrasGrupos
              titulo="Dias da semana"
              explicacao="Ajuda a enxergar em quais dias a loja costuma vender mais."
              grupos={resumo.porDiaSemana}
              limite={7}
            />
            <BarrasGrupos
              titulo="Quem lançou"
              explicacao="Entradas registradas por pessoa. Serve para conferir ritmo e responsabilidade."
              grupos={resumo.porAutor}
              limite={7}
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
                  <tr><td>Valores anteriores</td><td className="numero valor anteriores"><ValorBRL valor={resumo.valoresAnteriores} /></td><td>Manual, fora do site; entra só na meta</td></tr>
                  <tr><td>Considerado p/ meta</td><td className="numero valor"><ValorBRL valor={resumo.entradasConsideradas} /></td><td>Site + valores anteriores</td></tr>
                  <tr><td>Saídas</td><td className="numero valor saida"><ValorBRL valor={resumo.saidas} /></td><td>{resumo.qtdSaidas} saída(s)</td></tr>
                  <tr><td>Saldo dos lançamentos</td><td className="numero valor"><ValorBRL valor={resumo.saldo} /></td><td>{resumo.saldo >= 0 ? 'Sobrou no período' : 'Saiu mais do que entrou'}</td></tr>
                  <tr><td>Ticket médio de entrada</td><td className="numero valor"><ValorBRL valor={resumo.ticketMedioEntrada} /></td><td>Média de cada entrada no site</td></tr>
                  <tr><td>Melhor dia</td><td className="numero valor">{resumo.melhorDia ? formatarData(resumo.melhorDia.data) : '—'}</td><td>{resumo.melhorDia ? formatarBRL(resumo.melhorDia.entradas) : 'Sem entradas'}</td></tr>
                  <tr><td>Meta</td><td className="numero valor">{resumo.meta ? formatarBRL(resumo.meta) : 'Sem meta'}</td><td>{resumo.meta ? `${resumo.metaPercentual.toFixed(1)}% · faltam ${formatarBRL(resumo.metaRestante)}` : 'Cadastre uma meta para acompanhar'}</td></tr>
                  {resumo.porForma.map((f) => (
                    <tr key={f.chave}><td>Entradas · {f.rotulo}</td><td className="numero valor"><ValorBRL valor={f.entradas} /></td><td>{f.participacaoEntradas.toFixed(1)}% das entradas</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="nota bi-nota-exportacao">
              {(forma || categoria || autor) && <>Com filtro de forma, categoria ou autor, os valores anteriores ficam fora deste recorte e a meta continua sendo a meta geral do período; compare com cuidado. </>}O PDF já sai visual, pronto para enviar ou imprimir. Para o Power BI, baixe o Excel (.xlsx) e importe a aba <strong>Lancamentos</strong>; valores anteriores vão separados na aba <strong>ValoresAnteriores</strong> e no <strong>Resumo</strong>. No CSV Power BI eles aparecem como linha agregada do tipo “Valores anteriores”, para filtrar ou somar só na meta.
            </p>
          </section>
        </div>
      )}
    </section>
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
        {Array.from({ length: 4 }).map((_, i) => <div key={i} className="esqueleto-bloco esqueleto-cartao" />)}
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

function GraficoEvolucao({ resumo }: { resumo: ReturnType<typeof calcularBI> }) {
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

function GraficoFormas({ grupos }: { grupos: GrupoBI[] }) {
  const totalConsiderado = grupos.reduce((acc, g) => acc + g.entradas, 0);
  let acumulado = 0;
  const fatias = grupos.map((g) => {
    const inicio = acumulado;
    acumulado += g.participacaoEntradas;
    return `${CORES_FORMA[g.chave] ?? '#f97316'} ${inicio}% ${acumulado}%`;
  });
  const fundo = acumulado > 0 ? `conic-gradient(${fatias.join(', ')})` : 'conic-gradient(#eadfc9 0 100%)';
  return (
    <section className="cartao bi-grafico" aria-labelledby="bi-formas-titulo">
      <p className="sobretitulo">Participação</p>
      <h2 id="bi-formas-titulo">Formas de pagamento</h2>
      <p className="subtitulo">De onde vieram as entradas do período. Valores anteriores aparecem separados, sem forma definida.</p>
      <div className="bi-donut-wrap">
        <div className="bi-donut" style={{ background: fundo }} role="img" aria-label={`Gráfico de participação por forma de pagamento. Total considerado: ${formatarBRL(totalConsiderado)}`}>
          <span className="bi-donut-centro">
            <small>Total considerado</small>
            <strong><ValorBRL valor={totalConsiderado} /></strong>
          </span>
        </div>
        <ul className="bi-legenda-formas">
          {grupos.map((g) => (
            <li key={g.chave}>
              <i style={{ background: CORES_FORMA[g.chave] ?? '#f97316' }} />
              <span>{g.rotulo}</span>
              <strong><ValorBRL valor={g.entradas} /></strong>
              <small><ValorPercentual valor={g.participacaoEntradas} /></small>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function BarrasGrupos({ titulo, explicacao, grupos, limite }: { titulo: string; explicacao: string; grupos: GrupoBI[]; limite: number }) {
  const itens = grupos.slice(0, limite);
  const max = Math.max(1, ...itens.map((g) => g.entradas));
  return (
    <section className="cartao bi-barras" aria-label={titulo}>
      <p className="sobretitulo">Entradas</p>
      <h2>{titulo}</h2>
      <p className="subtitulo">{explicacao}{grupos.length > limite ? ` Mostrando os ${limite} maiores de ${grupos.length}.` : ''}</p>
      <div className="bi-barras-lista">
        {itens.length ? itens.map((g, i) => (
          <div className="bi-barra-linha" key={g.chave}>
            <div><strong>{g.rotulo}</strong><span><ValorBRL valor={g.entradas} /> · <ValorPercentual valor={g.participacaoEntradas} casas={0} /></span></div>
            <div className="bi-barra-fundo"><span className={g.chave === 'valores-anteriores' ? 'anteriores' : ''} style={{ width: `${Math.max(2, (g.entradas / max) * 100)}%`, ...(g.chave === 'valores-anteriores' ? {} : { background: CORES_GRAFICO[i % CORES_GRAFICO.length] }) }} /></div>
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
            <span><i className="meta-ponto anteriores" aria-hidden="true" />Valores anteriores<strong><ValorBRL valor={resumo.valoresAnteriores} /></strong></span>
            <span>Total considerado<strong><ValorBRL valor={resumo.entradasConsideradas} /></strong></span>
          </div>
          <p>{resumo.metaAtingida ? <>Meta de {formatarBRL(resumo.meta)} atingida.</> : <>Faltam <ValorBRL valor={resumo.metaRestante} /> para a meta de {formatarBRL(resumo.meta)}.</>}</p>
          <p className="nota">A meta considera entradas brutas do site + valores anteriores, sem descontar saídas. Saldo e ticket continuam só dos lançamentos.</p>
        </>
      ) : (
        <>
          <strong className="bi-meta-percentual">Sem meta</strong>
          <p>Cadastre uma meta mensal ou anual em Configurações para acompanhar o progresso aqui e no PDF.</p>
        </>
      )}
    </section>
  );
}
