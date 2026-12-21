import { useMemo, useState } from 'react';
import { formatarData, hojeBahia, partesData, traduzirErro } from './lib/caixa';
import { calcularBI } from './lib/bi';
import {
  exportarLancamentos,
  listarMetas,
  listarVendasAnterioresPeriodo,
} from './lib/dados';
import { carregarSaldoCaixaFisico, resumoCaixaFisicoRelatorio } from './lib/caixaFisico';
import {
  baixarBlob,
  gerarPdfAdministrador,
  type SecoesPdfAdministrador,
} from './lib/exportacao';
import {
  resolverPeriodoExportacao,
  sufixoArquivoPeriodo,
  type OpcaoPeriodoExportacao,
} from './lib/exportacaoPeriodo';
import type { Boleto } from './lib/boletos';

const OPCOES_SECAO: { chave: keyof SecoesPdfAdministrador; rotulo: string; detalhe: string }[] = [
  { chave: 'caixa', rotulo: 'Caixa', detalhe: 'Entradas, saídas, saldo, formas de pagamento e categorias do período.' },
  { chave: 'entradasSaidas', rotulo: 'Entradas e saídas', detalhe: 'Lista detalhada de cada lançamento, com data, descrição e valor.' },
  { chave: 'boletos', rotulo: 'Boletos', detalhe: 'Fornecedor, categoria, vencimento, situação e totais pago e a pagar.' },
  { chave: 'caixaFisico', rotulo: 'Caixa físico', detalhe: 'Dinheiro na gaveta agora, denominação por denominação.' },
];

const OPCOES_PERIODO: { valor: OpcaoPeriodoExportacao; rotulo: string }[] = [
  { valor: 'dia', rotulo: 'Dia' },
  { valor: 'semana', rotulo: 'Semana' },
  { valor: 'mes', rotulo: 'Mês' },
  { valor: 'ano', rotulo: 'Ano' },
  { valor: 'ultimos-meses', rotulo: 'Últimos meses' },
  { valor: 'personalizado', rotulo: 'Personalizado' },
];

export function MontadorPdf({ boletos, avisar, nomeCategoria, nomePessoa }: {
  boletos: Boleto[];
  avisar: (t: string, erro?: boolean) => void;
  nomeCategoria: (id: string) => string;
  nomePessoa: (id: string | null) => string;
}) {
  const hoje = hojeBahia();
  const [secoes, setSecoes] = useState<SecoesPdfAdministrador>({
    caixa: true, entradasSaidas: true, boletos: true, caixaFisico: false,
  });
  const [opcao, setOpcao] = useState<OpcaoPeriodoExportacao>('mes');
  const [referencia, setReferencia] = useState(hoje);
  const [meses, setMeses] = useState(3);
  const [inicioCustom, setInicioCustom] = useState(hoje.slice(0, 8) + '01');
  const [fimCustom, setFimCustom] = useState(hoje);
  const [boletosTodos, setBoletosTodos] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [aberto, setAberto] = useState(false);

  const algumaSecao = Object.values(secoes).some(Boolean);
  const resolvido = useMemo(
    () => resolverPeriodoExportacao(
      { opcao, referencia, meses, inicioCustom, fimCustom },
      hoje,
    ),
    [opcao, referencia, meses, inicioCustom, fimCustom, hoje],
  );

  async function gerar() {
    if (!algumaSecao) return avisar('Marque pelo menos uma seção para o PDF.', true);
    if (resolvido.erro || !resolvido.periodo) return avisar(resolvido.erro ?? 'Período inválido.', true);
    const periodo = resolvido.periodo;
    setGerando(true);
    try {
      const precisaLancamentos = secoes.caixa || secoes.entradasSaidas;
      const anoInicio = partesData(periodo.inicio).ano;
      const anoFim = partesData(periodo.fim).ano;
      const anos = Array.from({ length: anoFim - anoInicio + 1 }, (_, i) => anoInicio + i);
      const [lancamentos, metas, vendasAnteriores, caixaFisico] = await Promise.all([
        precisaLancamentos
          ? exportarLancamentos({ inicio: periodo.inicio, fim: periodo.fim })
          : Promise.resolve([]),
        secoes.caixa ? Promise.all(anos.map((ano) => listarMetas(ano))).then((l) => l.flat()) : Promise.resolve([]),
        secoes.caixa ? listarVendasAnterioresPeriodo(periodo.inicio, periodo.fim) : Promise.resolve([]),
        secoes.caixaFisico
          ? carregarSaldoCaixaFisico().then(resumoCaixaFisicoRelatorio).catch(() => null)
          : Promise.resolve(null),
      ]);
      const blob = gerarPdfAdministrador({
        periodoTitulo: periodo.titulo,
        periodoInicio: periodo.inicio,
        periodoFim: periodo.fim,
        geradoEm: new Date(),
        secoes,
        resumo: secoes.caixa
          ? calcularBI(lancamentos, periodo, metas, nomeCategoria, nomePessoa, vendasAnteriores)
          : null,
        lancamentos: lancamentos.map((l) => ({
          data: l.data,
          descricao: l.descricao,
          categoria: nomeCategoria(l.categoria_id),
          forma: l.forma,
          tipo: l.tipo,
          valor: l.valor,
          autor: nomePessoa(l.criado_por),
        })),
        boletos,
        boletosTodos,
        caixaFisico,
      });
      baixarBlob(`ion-eletric-relatorio-administrativo-${sufixoArquivoPeriodo(periodo)}.pdf`, blob);
      avisar('PDF gerado com as seções escolhidas.');
    } catch (e) {
      avisar(traduzirErro(e), true);
    } finally {
      setGerando(false);
    }
  }

  return (
    <section className={`cartao montador-pdf${aberto ? ' aberto' : ' recolhido'}`} aria-label="Montar relatório em PDF">
      <button type="button" className="montador-cabecalho" aria-expanded={aberto}
        onClick={() => setAberto(!aberto)}>
        <span>
          <strong>Montar relatório em PDF</strong>
          <small>Caixa, entradas e saídas, boletos ou caixa físico — você escolhe o que entra.</small>
        </span>
        <span className="montador-seta" aria-hidden="true">{aberto ? '−' : '+'}</span>
      </button>
      {aberto && (<>
      <p className="subtitulo">
        Marque o que entra no PDF — uma seção, várias ou só boletos — escolha o período e clique em Gerar.
        Sai um relatório formal, com cabeçalho da loja, totais e tabelas, pronto para a contabilidade.
      </p>

      <div className="montador-secoes" role="group" aria-label="Seções do PDF">
        {OPCOES_SECAO.map((o) => (
          <label key={o.chave} className={`montador-secao${secoes[o.chave] ? ' marcada' : ''}`}>
            <input
              type="checkbox"
              checked={secoes[o.chave]}
              onChange={(e) => setSecoes({ ...secoes, [o.chave]: e.target.checked })}
            />
            <span>
              <strong>{o.rotulo}</strong>
              <small>{o.detalhe}</small>
            </span>
          </label>
        ))}
      </div>

      {secoes.boletos && (
        <label className="montador-boletos-todos">
          <input type="checkbox" checked={boletosTodos} onChange={(e) => setBoletosTodos(e.target.checked)} />
          <span>
            Incluir <strong>todos os boletos</strong> (desmarcado: só os com vencimento ou pagamento no período escolhido)
          </span>
        </label>
      )}

      <div className="segmentado montador-periodos" role="tablist" aria-label="Período do relatório">
        {OPCOES_PERIODO.map((o) => (
          <button key={o.valor} type="button" role="tab" aria-selected={opcao === o.valor}
            className={opcao === o.valor ? 'ativo' : ''} onClick={() => setOpcao(o.valor)}>
            {o.rotulo}
          </button>
        ))}
      </div>

      <div className="formulario grade-form montador-periodo-campos">
        {(opcao === 'dia' || opcao === 'semana') && (
          <label>{opcao === 'dia' ? 'Dia' : 'Dia da semana (sábado a sexta)'}
            <input type="date" value={referencia} max={hoje} onChange={(e) => setReferencia(e.target.value)} />
          </label>
        )}
        {opcao === 'mes' && (
          <label>Mês
            <input type="month" value={referencia.slice(0, 7)} max={hoje.slice(0, 7)}
              onChange={(e) => e.target.value && setReferencia(`${e.target.value}-01`)} />
          </label>
        )}
        {opcao === 'ano' && (
          <label>Ano
            <input type="number" min={2000} max={partesData(hoje).ano} value={partesData(referencia).ano}
              onChange={(e) => setReferencia(`${e.target.value || partesData(hoje).ano}-01-01`)} />
          </label>
        )}
        {opcao === 'ultimos-meses' && (
          <>
            <label>Quantidade de meses
              <input type="number" min={1} max={60} value={meses}
                onChange={(e) => setMeses(Number(e.target.value))} />
            </label>
            <label>Mês final
              <input type="month" value={referencia.slice(0, 7)} max={hoje.slice(0, 7)}
                onChange={(e) => e.target.value && setReferencia(`${e.target.value}-01`)} />
            </label>
          </>
        )}
        {opcao === 'personalizado' && (
          <>
            <label>De
              <input type="date" value={inicioCustom} max={hoje} onChange={(e) => setInicioCustom(e.target.value)} />
            </label>
            <label>Até
              <input type="date" value={fimCustom} max={hoje} onChange={(e) => setFimCustom(e.target.value)} />
            </label>
          </>
        )}
      </div>

      <div className="montador-rodape">
        <p className="nota" role="status">
          {resolvido.periodo
            ? <>Período: <strong>{resolvido.periodo.titulo}</strong> ({formatarData(resolvido.periodo.inicio)} a {formatarData(resolvido.periodo.fim)})</>
            : resolvido.erro}
          {!algumaSecao && ' Marque pelo menos uma seção.'}
        </p>
        <button type="button" className="botao primario" disabled={gerando || !algumaSecao || Boolean(resolvido.erro)}
          onClick={() => void gerar()}>
          {gerando ? 'Gerando PDF…' : 'Gerar PDF'}
        </button>
      </div>
      </>)}
    </section>
  );
}
