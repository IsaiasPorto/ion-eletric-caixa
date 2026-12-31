import {
  FORMAS,
  diaDaSemanaCurto,
  diasSemanaAtual,
  formatarBRL,
  formatarData,
  hojeBahia,
  partesData,
  progressoMetaComAnteriores,
  type Totais,
} from './lib/caixa';
import type { Eu, Fechamento } from './lib/dados';
import { ValorBRL, ValorInteiro, ValorPercentual } from './lib/valorAnimado';
import { Carrossel } from './lib/Carrossel';

export function SemanaAtual({ data, eu, fechamentos, abrirDia }: { data: string; eu: Eu; fechamentos: Fechamento[]; abrirDia: (d: string) => void }) {
  const hoje = hojeBahia();
  const dias = diasSemanaAtual(hoje);
  const fechados = new Set(fechamentos.map((f) => f.data));
  return <Carrossel as="section" dependencia={data} className="semana-atual" ariaLabel="Dias da semana atual">
    {dias.map((d) => {
      const futuro = d > hoje;
      const bloqueado = futuro;
      return <button key={d} type="button" disabled={bloqueado} className={`${d === data ? 'ativo' : ''}${futuro ? ' futuro' : ''}`.trim()} onClick={() => abrirDia(d)} title={futuro ? `${formatarData(d)} · dia futuro, ainda não chegou` : formatarData(d)} aria-label={futuro ? `${formatarData(d)}, dia futuro bloqueado` : formatarData(d)}>
        {diaDaSemanaCurto(d)} {partesData(d).dia}{d === hoje ? ' · hoje' : ''}{fechados.has(d) ? ' 🔒' : ''}
      </button>;
    })}
  </Carrossel>;
}

export function PainelTotais({ totais, atualizando }: { totais: Totais; atualizando?: boolean }) {
  const cartoes = [
    { rotulo: 'Entradas', valor: totais.entradas, classe: 'entrada', inteiro: false },
    { rotulo: 'Saídas', valor: totais.saidas, classe: 'saida', inteiro: false },
    { rotulo: 'Saldo', valor: totais.saldo, classe: totais.saldo >= 0 ? 'saldo positivo' : 'saldo negativo', inteiro: false },
    { rotulo: 'Lançamentos', valor: totais.qtd, classe: 'neutro', inteiro: true },
  ];
  return (
    <section aria-label="Totais do período" aria-busy={atualizando} className={atualizando ? 'conteudo-atualizando' : undefined}>
      <div className="grade-totais">
        {cartoes.map((c) => <article key={c.rotulo} className={`total ${c.classe}`}><span>{c.rotulo}</span><strong>{c.inteiro ? <ValorInteiro valor={c.valor} /> : <ValorBRL valor={c.valor} />}</strong></article>)}
      </div>
      <div className="grade-formas">
        {FORMAS.map((f) => {
          const v = totais.porForma[f.valor];
          return <article key={f.valor} className="forma-cartao"><span className={`ponto ${f.valor}`} aria-hidden="true" /><div><strong>{f.rotulo}</strong><small>Entrou <ValorBRL valor={v.entradas} />{v.saidas ? <> · Saiu <ValorBRL valor={v.saidas} /></> : null}</small></div><b><ValorBRL valor={v.entradas - v.saidas} /></b></article>;
        })}
      </div>
    </section>
  );
}

export function CartaoMeta({ titulo, entradasSite, valoresAnteriores, meta, descricao, admin, abrirConfig }: { titulo: string; entradasSite: number; valoresAnteriores: number; meta?: number | null; descricao?: string; admin: boolean; abrirConfig: () => void }) {
  const totalConsiderado = entradasSite + valoresAnteriores;
  const detalhe = (
    <div className="meta-detalhe" aria-label="Composição do total considerado para a meta">
      <span><i className="meta-ponto site" aria-hidden="true" />No site<strong><ValorBRL valor={entradasSite} /></strong></span>
      <span><i className="meta-ponto anteriores" aria-hidden="true" />Valores anteriores<strong><ValorBRL valor={valoresAnteriores} /></strong></span>
      <span>Total considerado<strong><ValorBRL valor={totalConsiderado} /></strong></span>
    </div>
  );
  if (!meta) return <section className="cartao meta"><div className="meta-cabecalho"><div><p className="sobretitulo">{titulo} · entradas brutas</p><h2><ValorBRL valor={totalConsiderado} /> <span>considerados</span></h2></div></div>{detalhe}<p>{descricao ?? 'Nenhuma meta cadastrada para este período.'}</p>{admin && <div className="acoes"><button className="botao secundario" onClick={abrirConfig}>Cadastrar meta ou valores anteriores</button></div>}</section>;
  const p = progressoMetaComAnteriores(entradasSite, valoresAnteriores, meta);
  const larguraSite = Math.min(100, (entradasSite / meta) * 100);
  const larguraAnteriores = Math.min(100 - larguraSite, (valoresAnteriores / meta) * 100);
  return <section className="cartao meta"><div className="meta-cabecalho"><div><p className="sobretitulo">{titulo} · entradas brutas</p><h2><ValorBRL valor={p.totalConsiderado} /> <span>de {formatarBRL(meta)}</span></h2></div><strong className={p.atingida ? 'meta-ok' : ''}><ValorPercentual valor={p.percentual} /></strong></div><div className="barra-progresso barra-progresso-segmentada" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(100, p.percentual))} aria-label={`Meta ${p.percentual.toFixed(1)} por cento: ${formatarBRL(entradasSite)} no site e ${formatarBRL(valoresAnteriores)} de valores anteriores`}><span className="segmento-site" style={{ width: `${larguraSite}%` }} /><span className="segmento-anteriores" style={{ width: `${larguraAnteriores}%` }} /></div>{detalhe}<p>{p.atingida ? 'Meta atingida. 🎉' : <>Faltam <ValorBRL valor={p.restante} /> para atingir a meta.</>}</p>{descricao && <p className="nota">{descricao}</p>}</section>;
}


