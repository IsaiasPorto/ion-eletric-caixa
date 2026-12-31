import { useCallback, useEffect, useState } from 'react';
import { formatarBRL, formatarDataHora, traduzirErro } from './lib/caixa';
import {
  DENOMINACOES,
  ROTULOS_MOVIMENTO,
  ajustarContagemCaixaFisico,
  carregarSaldoCaixaFisico,
  contagemVazia,
  listarMovimentosCaixaFisico,
  totalReais,
  type Contagem,
  type ItemCaixaFisicoRelatorio,
  type MovimentoCaixaFisico,
  type SaldoCaixaFisico,
} from './lib/caixaFisico';
import type { Eu } from './lib/dados';

/** Selo visual discreto: retângulo para nota, círculo para moeda. */
function SeloDenominacao({ tipo }: { tipo: 'nota' | 'moeda' }) {
  return <span className={`selo-denominacao ${tipo}`} aria-hidden="true">R$</span>;
}

/**
 * Tabelinha única da contagem da gaveta, usada nos Relatórios e na
 * sub-aba Caixa físico: denominação, quantidade e subtotal, com notas e
 * moedas agrupadas e o total geral no rodapé.
 */
export function TabelaContagemCaixaFisico({
  itens,
  total,
  totalNotas,
  totalMoedas,
  compacta = false,
}: {
  itens: ItemCaixaFisicoRelatorio[];
  total: number;
  totalNotas: number;
  totalMoedas: number;
  compacta?: boolean;
}) {
  const grupos: { rotulo: string; tipo: 'nota' | 'moeda'; subtotal: number }[] = [
    { rotulo: 'Notas', tipo: 'nota', subtotal: totalNotas },
    { rotulo: 'Moedas', tipo: 'moeda', subtotal: totalMoedas },
  ];
  return (
    <div className={`tabela-gaveta-wrap${compacta ? ' compacta' : ''}`}>
      <table className="tabela-gaveta">
        <caption className="sr-only">Contagem do caixa físico por denominação</caption>
        <thead>
          <tr>
            <th scope="col">Denominação</th>
            <th scope="col" className="tabela-gaveta-qtd-cabecalho">Quantidade</th>
            <th scope="col" className="tabela-gaveta-numero">Subtotal</th>
          </tr>
        </thead>
        {grupos
          .filter((grupo) => !compacta || itens.some((item) => item.tipo === grupo.tipo))
          .map((grupo) => (
          <tbody key={grupo.tipo}>
            <tr className="tabela-gaveta-grupo">
              <th scope="rowgroup" colSpan={2}>{grupo.rotulo}</th>
              <td className="tabela-gaveta-numero">{grupo.subtotal < 0 ? '− ' : ''}{formatarBRL(Math.abs(grupo.subtotal))}</td>
            </tr>
            {itens.filter((item) => item.tipo === grupo.tipo).map((item) => (
              <tr key={`${item.tipo}-${item.rotulo}`} className={item.quantidade === 0 ? 'zerada' : 'com-valor'}>
                <th scope="row" className="tabela-gaveta-denom">
                  <span className="tabela-gaveta-denom-conteudo">
                    <SeloDenominacao tipo={item.tipo} />
                    <span>{item.rotulo}</span>
                  </span>
                </th>
                <td className="tabela-gaveta-qtd">
                  <span className="tabela-gaveta-qtd-selo">{item.quantidade < 0 ? `−${Math.abs(item.quantidade)}` : item.quantidade}</span>
                </td>
                <td className="tabela-gaveta-numero tabela-gaveta-subtotal">{item.subtotal < 0 ? '− ' : ''}{formatarBRL(Math.abs(item.subtotal))}</td>
              </tr>
            ))}
          </tbody>
          ))}
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>{compacta ? 'Total do movimento' : 'Total na gaveta'}</th>
            <td className="tabela-gaveta-numero">{total < 0 ? '− ' : ''}{formatarBRL(Math.abs(total))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Grade de notas/moedas com − quantidade + e subtotal por denominação. */
export function SeletorDenominacoes({
  titulo,
  descricao,
  contagem,
  aoMudar,
  disabled,
  disponivel,
}: {
  titulo: string;
  descricao?: string;
  contagem: Contagem;
  aoMudar: (c: Contagem) => void;
  disabled?: boolean;
  /** Saldo da gaveta: mostra "há X" e trava passar do que existe. */
  disponivel?: Contagem | null;
}) {
  function definir(centavos: number, qtd: number) {
    const limite = disponivel ? (disponivel[String(centavos)] ?? 0) : 100000;
    const segura = Math.max(0, Math.min(limite, Math.trunc(Number.isFinite(qtd) ? qtd : 0)));
    aoMudar({ ...contagem, [String(centavos)]: segura });
  }
  const grupos: { rotulo: string; tipo: 'nota' | 'moeda' }[] = [
    { rotulo: 'Notas', tipo: 'nota' },
    { rotulo: 'Moedas', tipo: 'moeda' },
  ];
  return (
    <fieldset className="seletor-denominacoes" disabled={disabled}>
      <legend>{titulo}</legend>
      {descricao && <p className="nota">{descricao}</p>}
      {grupos.map((grupo) => (
        <div key={grupo.tipo} className="denominacoes-grupo">
          <h3>{grupo.rotulo}</h3>
          <div className="denominacoes-grade">
            {DENOMINACOES.filter((d) => d.tipo === grupo.tipo).map((d) => {
              const qtd = contagem[String(d.centavos)] ?? 0;
              const ha = disponivel ? (disponivel[String(d.centavos)] ?? 0) : null;
              return (
                <div key={d.centavos} className={`denominacao${qtd > 0 ? ' com-valor' : ''}`}>
                  <span className="denominacao-rotulo">{d.rotulo}</span>
                  {ha !== null && <small className="denominacao-ha">há {ha} na gaveta</small>}
                  <span className="denominacao-controle">
                    <button type="button" aria-label={`Tirar uma de ${d.rotulo}`}
                      disabled={disabled || qtd <= 0}
                      onClick={() => definir(d.centavos, qtd - 1)}>−</button>
                    <input
                      inputMode="numeric"
                      aria-label={`Quantidade de ${d.rotulo}`}
                      value={qtd === 0 ? '' : qtd}
                      placeholder="0"
                      disabled={disabled}
                      onChange={(e) => definir(d.centavos, Number(e.target.value.replace(/\D/g, '')) || 0)}
                    />
                    <button type="button" aria-label={`Adicionar uma de ${d.rotulo}`}
                      disabled={disabled || (ha !== null && qtd >= ha)}
                      onClick={() => definir(d.centavos, qtd + 1)}>+</button>
                  </span>
                  <strong className="denominacao-subtotal">
                    {qtd > 0 ? formatarBRL((d.centavos * qtd) / 100) : '—'}
                  </strong>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <p className="denominacoes-total">
        Total selecionado: <strong>{formatarBRL(totalReais(contagem))}</strong>
      </p>
    </fieldset>
  );
}

/** Sub-aba Caixa físico: saldo da gaveta por denominação + ajuste de quem está no PC da loja. */
export function PainelCaixaFisico({ eu, avisar }: { eu: Eu; avisar: (t: string, erro?: boolean) => void }) {
  const [saldo, setSaldo] = useState<SaldoCaixaFisico | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [ajustando, setAjustando] = useState(false);
  const [contagemAjuste, setContagemAjuste] = useState<Contagem>(contagemVazia());
  const [motivo, setMotivo] = useState('');
  const [salvando, setSalvando] = useState(false);
  const admin = eu.papel === 'admin';
  const podeAjustar = admin || eu.papel === 'funcionario';

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      setSaldo(await carregarSaldoCaixaFisico());
      setErro(null);
    } catch (e) {
      setErro(traduzirErro(e));
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);

  async function salvarAjuste() {
    if (salvando) return;
    setSalvando(true);
    try {
      await ajustarContagemCaixaFisico(contagemAjuste, motivo);
      avisar(`Contagem do caixa físico salva: ${formatarBRL(totalReais(contagemAjuste))} na gaveta.`);
      setAjustando(false);
      setMotivo('');
      await carregar();
    } catch (e) {
      avisar(traduzirErro(e), true);
    } finally {
      setSalvando(false);
    }
  }

  const notas = DENOMINACOES.filter((d) => d.tipo === 'nota');
  const moedas = DENOMINACOES.filter((d) => d.tipo === 'moeda');
  const linha = (d: (typeof DENOMINACOES)[number]) => {
    const qtd = saldo?.contagem[String(d.centavos)] ?? 0;
    return (
      <li key={d.centavos} className={qtd === 0 ? 'zerada' : ''}>
        <span className="gaveta-denom">{d.rotulo.replace(',00', '')}</span>
        <span className="gaveta-qtd">{qtd} {d.tipo === 'nota' ? (qtd === 1 ? 'nota' : 'notas') : (qtd === 1 ? 'moeda' : 'moedas')}</span>
        <strong>{formatarBRL((d.centavos * qtd) / 100)}</strong>
      </li>
    );
  };

  return (
    <section className="caixa-fisico" aria-labelledby="caixa-fisico-titulo">
      <div className="cabecalho-periodo cabecalho-centrado">
        <div>
          <p className="sobretitulo">Gaveta da loja</p>
          <h1 id="caixa-fisico-titulo">Caixa <em>físico</em></h1>
          <p className="atualizado">
            A contagem das cédulas e moedas fica aqui: o lançamento em dinheiro não pede denominação.
          </p>
        </div>
      </div>

      {erro && <div className="aviso erro" role="alert">{erro} <button onClick={() => void carregar()}>Tentar de novo</button></div>}

      <div className="cartao gaveta-total-cartao">
        <span>Total na gaveta agora</span>
        <strong>{saldo ? formatarBRL(saldo.total) : '—'}</strong>
        <small>
          {saldo?.ultimoAjusteEm
            ? `Última contagem ajustada por ${saldo.ultimoAjustePor ?? 'administrador'} em ${formatarDataHora(saldo.ultimoAjusteEm)} · horário da Bahia`
            : 'Nenhuma contagem de abertura ainda: conte a gaveta e ajuste aqui para começar certo.'}
        </small>
        <div className="acoes">
          <button type="button" className="botao secundario pequeno" disabled={carregando} onClick={() => void carregar()}>
            {carregando ? 'Atualizando…' : 'Atualizar'}
          </button>
          {podeAjustar && !ajustando && (
            <button type="button" className="botao primario pequeno"
              onClick={() => { setContagemAjuste(saldo ? { ...saldo.contagem } : contagemVazia()); setAjustando(true); }}>
              Ajustar contagem da gaveta
            </button>
          )}
        </div>
      </div>

      {ajustando && podeAjustar && (
        <div className="cartao gaveta-ajuste">
          <h2>Contar a gaveta agora</h2>
          <p className="subtitulo">
            Conte nota por nota e moeda por moeda e informe a quantidade real de cada uma.
            Ao salvar, o saldo passa a ser exatamente esta contagem, com registro de quem ajustou e quando.
          </p>
          <SeletorDenominacoes
            titulo="Quantidade real na gaveta"
            contagem={contagemAjuste}
            aoMudar={setContagemAjuste}
            disabled={salvando}
          />
          <label>Motivo (opcional)
            <input maxLength={200} placeholder="Ex.: contagem de abertura, conferência de sexta…"
              value={motivo} disabled={salvando} onChange={(e) => setMotivo(e.target.value)} />
          </label>
          <div className="acoes">
            <button type="button" className="botao secundario" disabled={salvando} onClick={() => setAjustando(false)}>Cancelar</button>
            <button type="button" className="botao primario" disabled={salvando} onClick={() => void salvarAjuste()}>
              {salvando ? 'Salvando…' : `Salvar contagem · ${formatarBRL(totalReais(contagemAjuste))}`}
            </button>
          </div>
        </div>
      )}

      <div className="gaveta-grades">
        <section className="cartao gaveta-cartao" aria-label="Notas na gaveta">
          <h2>Notas</h2>
          <ul className="gaveta-lista">{notas.map(linha)}</ul>
          <p className="gaveta-subtotal">
            Subtotal em notas:{' '}
            <strong>{formatarBRL(notas.reduce((s, d) => s + (d.centavos * (saldo?.contagem[String(d.centavos)] ?? 0)) / 100, 0))}</strong>
          </p>
        </section>
        <section className="cartao gaveta-cartao" aria-label="Moedas na gaveta">
          <h2>Moedas</h2>
          <ul className="gaveta-lista">{moedas.map(linha)}</ul>
          <p className="gaveta-subtotal">
            Subtotal em moedas:{' '}
            <strong>{formatarBRL(moedas.reduce((s, d) => s + (d.centavos * (saldo?.contagem[String(d.centavos)] ?? 0)) / 100, 0))}</strong>
          </p>
        </section>
      </div>

      <p className="nota gaveta-nota">
        Lançamento em dinheiro não mexe nesta contagem: quem manda é a contagem real da gaveta,
        ajustada aqui no PC da loja. Compare o total contado com as entradas e saídas em
        dinheiro dos relatórios para conferir se fechou.
        {admin ? ' Quem mexeu, como e quando fica em Configurações → Caixa físico.' : ''}
      </p>
    </section>
  );
}

/** Configurações (admin): movimentos da gaveta, começando recolhido. */
export function SecaoMovimentosCaixaFisico() {
  const [aberta, setAberta] = useState(false);
  const [movimentos, setMovimentos] = useState<MovimentoCaixaFisico[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [temMais, setTemMais] = useState(false);
  const [jaCarregou, setJaCarregou] = useState(false);

  const carregar = useCallback(async (antes?: { criadoEm: string; id: number }) => {
    setCarregando(true);
    try {
      const pagina = await listarMovimentosCaixaFisico(60, antes);
      setMovimentos((atuais) => (antes ? [...atuais, ...pagina] : pagina));
      setTemMais(pagina.length === 60);
      setErro(null);
      setJaCarregou(true);
    } catch (e) {
      setErro(traduzirErro(e));
    } finally {
      setCarregando(false);
    }
  }, []);

  function alternar() {
    const nova = !aberta;
    setAberta(nova);
    if (nova && !jaCarregou) void carregar();
  }

  const ultimo = movimentos[movimentos.length - 1];
  return (
    <section className="cartao config-cartao largo-config secao-recolhivel" aria-labelledby="titulo-caixa-fisico-config">
      <button type="button" className="secao-recolhivel-cabecalho" aria-expanded={aberta} onClick={alternar}>
        <span>
          <strong id="titulo-caixa-fisico-config">Caixa físico · movimentos da gaveta</strong>
          <small>Quem colocou, retirou, deu troco ou ajustou a contagem, com denominações e horário da Bahia.</small>
        </span>
        <span className="auditoria-dia-acao">{aberta ? 'Recolher' : 'Expandir'}</span>
      </button>
      {aberta && (
        <div className="secao-recolhivel-corpo">
          <div className="acoes">
            <button type="button" className="botao secundario pequeno" disabled={carregando} onClick={() => void carregar()}>
              {carregando ? 'Atualizando…' : 'Atualizar'}
            </button>
          </div>
          {erro && <p className="aviso erro" role="alert">{erro}</p>}
          {carregando && movimentos.length === 0 ? (
            <div className="esqueleto-linhas" role="status" aria-label="Carregando movimentos"><span /><span /><span /></div>
          ) : movimentos.length ? (
            <div className="lista-movimentos-gaveta">
              {movimentos.map((m) => {
                const itens = DENOMINACOES
                  .map((d) => {
                    const quantidade = m.denominacoes[String(d.centavos)] ?? 0;
                    return {
                      rotulo: d.rotulo,
                      tipo: d.tipo,
                      quantidade,
                      subtotal: (d.centavos * quantidade) / 100,
                    };
                  })
                  .filter((item) => item.quantidade !== 0);
                const totalNotas = itens.filter((i) => i.tipo === 'nota').reduce((soma, i) => soma + i.subtotal, 0);
                const totalMoedas = itens.filter((i) => i.tipo === 'moeda').reduce((soma, i) => soma + i.subtotal, 0);
                const motivo = m.tipo === 'ajuste' ? m.resumo.match(/ — (.+)\.$/)?.[1] : null;
                return (
                  <article key={m.id} className="movimento-gaveta">
                    <header className="movimento-gaveta-cabecalho">
                      <div className="movimento-gaveta-quem">
                        <strong>{m.atorNome}</strong>
                        <span className="etiqueta papel-pendente">{ROTULOS_MOVIMENTO[m.tipo] ?? m.tipo}</span>
                      </div>
                      <strong className={`movimento-gaveta-valor ${m.valor < 0 ? 'texto-saida' : 'texto-entrada'}`}>
                        {m.valor < 0 ? '− ' : '+ '}{formatarBRL(Math.abs(m.valor))}
                      </strong>
                    </header>
                    <p className="movimento-gaveta-quando">
                      {formatarDataHora(m.criadoEm)} · horário da Bahia
                      {m.atorTipo === 'dispositivo' ? ' · aparelho sem PIN' : m.atorTipo === 'email' ? ' · conta com e-mail' : ''}
                    </p>
                    {motivo && <p className="movimento-gaveta-motivo">Motivo: {motivo}</p>}
                    {itens.length > 0 && (
                      <TabelaContagemCaixaFisico
                        itens={itens}
                        total={m.valor}
                        totalNotas={totalNotas}
                        totalMoedas={totalMoedas}
                        compacta
                      />
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="nota">Nenhum movimento na gaveta ainda. A contagem de abertura e os lançamentos em dinheiro passam a aparecer aqui.</p>
          )}
          {temMais && ultimo && (
            <div className="acoes">
              <button type="button" className="botao secundario pequeno" disabled={carregando}
                onClick={() => void carregar({ criadoEm: ultimo.criadoEm, id: ultimo.id })}>
                {carregando ? 'Carregando…' : 'Mostrar movimentos mais antigos'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
