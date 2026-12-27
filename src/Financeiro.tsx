// Tela Financeiro (Project M / Ion Eletric) — somente administrador.
//
// COMO INTEGRAR NO App.tsx (agente principal):
//   import { Financeiro } from './Financeiro';
//   // navegação: aba própria "Financeiro" só quando eu.papel === 'admin'
//   // (recomendado: é tela de gestão, não relatório; funcionário nem vê o
//   // botão). Alternativa: sub-aba dentro de Relatórios, também só admin.
//   {tela === 'financeiro' && eu.papel === 'admin' && (
//     <Financeiro eu={eu} hoje={hojeBahia()} avisar={avisar} />
//   )}
// Props: `eu` (de lib/dados; usa papel, id, nome, adminMaximo), `hoje`
// opcional (AAAA-MM-DD America/Bahia; padrão hojeBahia()) e `avisar`
// opcional (toast do App; sem ele, a tela mostra o próprio aviso).
// O CSS é importado aqui mesmo (financeiro.css, prefixo fin-), então o
// App não precisa importar nada além do componente.
//
// O componente também se protege: papel !== 'admin' não carrega dado
// nenhum e mostra só o aviso de acesso restrito. Backup completo só
// aparece para eu.adminMaximo (a trava de verdade é a RPC no banco).
//
// Regras puras (líquido, data de recebimento, projeção, saldo real,
// diferença de fechamento) vêm de lib/financeiro.ts; as chamadas Supabase,
// de lib/financeiroDados.ts. Crédito parcelado: líquido é o total e a data
// de recebimento é a da última parcela (decisão da lib/migration), então a
// agenda e a projeção são conservadoras para parcelado.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  FORMAS,
  baixarArquivo,
  dataValida,
  diaDaSemanaCurto,
  formatarBRL,
  formatarData,
  formatarDataHora,
  hojeBahia,
  parseValor,
  rotuloForma,
  somarDias,
  type Forma,
} from './lib/caixa';
import type { Eu } from './lib/dados';
import {
  alternarContaFixa,
  atualizarTaxaLancamento,
  carregarEsperadoDia,
  carregarFechamentoConferencia,
  carregarFinanceiro,
  criarContaFixa,
  criarContaReceber,
  desfazerContaRecebida,
  excluirContaFixa,
  excluirContaReceber,
  excluirSaldoConta,
  exportarBackup,
  gerarBoletosRecorrentes,
  marcarContaRecebida,
  salvarConfigTaxas,
  salvarFechamentoConferencia,
  salvarSaldoConta,
  valoresPorFormaVazios,
  type ConfigTaxas,
  type ContaFixa,
  type RecebivelCartao,
  type ContaReceber,
  type DadosFinanceiro,
  type ValoresPorForma,
} from './lib/financeiroDados';
import {
  diferencaFechamento,
  liquidoDoDesconto,
  percentualDoDesconto,
  projecao30Dias,
  rotuloBandeira,
  saldoReal,
  slugBandeira,
  type Bandeira,
  type ConfigTaxaBandeira,
} from './lib/financeiro';
import './financeiro.css';

export interface FinanceiroProps {
  eu: Eu;
  hoje?: string;
  ativo?: boolean;
  avisar?: (texto: string, erro?: boolean) => void;
}

// ---------------------------------------------------------------------------
// Utilidades locais da tela
// ---------------------------------------------------------------------------

function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);
}

type StatusReceber = 'atrasado' | 'vencendo' | 'em_dia' | 'recebido';

function statusReceber(c: ContaReceber, hoje: string): StatusReceber {
  if (c.recebidoEm) return 'recebido';
  const dias = diasEntre(hoje, c.vencimento);
  if (dias < 0) return 'atrasado';
  if (dias <= 3) return 'vencendo';
  return 'em_dia';
}

const ROTULO_RECEBER: Record<StatusReceber, string> = {
  atrasado: 'Atrasado', vencendo: 'Vencendo', em_dia: 'Em dia', recebido: 'Recebido',
};

function textoPrazo(vencimento: string, hoje: string): string {
  const dias = diasEntre(hoje, vencimento);
  if (dias < 0) return `venceu há ${-dias} dia${dias === -1 ? '' : 's'}`;
  if (dias === 0) return 'vence hoje';
  if (dias === 1) return 'vence amanhã';
  return `vence em ${dias} dias`;
}

/** "1,99" / "1.99" / "2" -> número; null se inválido. */
function parsePercentual(texto: string): number | null {
  const t = texto.trim().replace('%', '').replace(',', '.');
  if (!/^\d+(\.\d{1,4})?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

const CHAVE_AVISOS = 'ion-eletric-avisos-financeiro';

/** Como parseValor, mas aceita sinal (conta no vermelho). */
function parseSaldo(texto: string): number | null {
  const t = texto.trim();
  if (t.startsWith('-')) {
    const v = parseValor(t.slice(1));
    return v === null ? null : -v;
  }
  return parseValor(t);
}

function AvisoSecao({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return <p className="fin-aviso" role="status">{texto}</p>;
}

function CabecalhoSecao({ sobretitulo, titulo, children }: {
  sobretitulo: string; titulo: string; children?: React.ReactNode;
}) {
  return (
    <div className="fin-cabecalho">
      <div>
        <p className="sobretitulo">{sobretitulo}</p>
        <h2>{titulo}</h2>
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Componente
// ---------------------------------------------------------------------------

export function Financeiro({ eu, hoje: hojeProp, avisar, ativo = true }: FinanceiroProps) {
  const hoje = hojeProp && dataValida(hojeProp) ? hojeProp : hojeBahia();
  const admin = eu.papel === 'admin';

  const [dados, setDados] = useState<DadosFinanceiro | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const ocupadoRef = useRef(false);
  const [recado, setRecado] = useState<{ texto: string; erro: boolean } | null>(null);
  const seqRef = useRef(0);

  const notificar = useCallback((texto: string, erro = false) => {
    if (avisar) avisar(texto, erro);
    else setRecado({ texto, erro });
  }, [avisar]);

  const carregar = useCallback(async (silencioso = false) => {
    if (!admin) { setCarregando(false); return; }
    const seq = ++seqRef.current;
    if (!silencioso) setCarregando(true);
    try {
      const resultado = await carregarFinanceiro(hoje, eu.adminMaximo);
      if (seq !== seqRef.current) return;
      setDados(resultado);
    } catch {
      if (seq === seqRef.current) notificar('Não foi possível carregar o Financeiro. Verifique a internet e tente de novo.', true);
    } finally {
      if (seq === seqRef.current) setCarregando(false);
    }
  }, [admin, hoje, eu.adminMaximo, notificar]);

  useEffect(() => { void carregar(); return () => { ++seqRef.current; }; }, [carregar]);
  useEffect(() => {
    if (!ativo || !admin) return;
    const conferir = () => {
      if (!ocupadoRef.current && document.visibilityState === 'visible') void carregar(true);
    };
    const intervalo = window.setInterval(conferir, 45000);
    document.addEventListener('visibilitychange', conferir);
    return () => { window.clearInterval(intervalo); document.removeEventListener('visibilitychange', conferir); };
  }, [ativo, admin, carregar]);

  /** Executa uma escrita, avisa e recarrega (silencioso). */
  const executar = useCallback(async (chave: string, acao: () => Promise<string>) => {
    if (ocupadoRef.current) return false;
    ocupadoRef.current = true;
    setOcupado(chave);
    try {
      const mensagem = await acao();
      notificar(mensagem);
      await carregar(true);
      return true;
    } catch (e) {
      notificar(e instanceof Error ? e.message : 'Não foi possível concluir. Tente novamente.', true);
      return false;
    } finally {
      ocupadoRef.current = false;
      setOcupado(null);
    }
  }, [carregar, notificar]);

  // ---- derivados -----------------------------------------------------------
  const config: ConfigTaxas | null = dados?.config.dados ?? null;
  const contasAbertas = useMemo(
    () => (dados?.contasReceber.dados ?? []).filter((c) => !c.recebidoEm),
    [dados],
  );
  const totalReceber = contasAbertas.reduce((s, c) => s + c.valor, 0);
  const totalBanco = (dados?.saldosContas.dados ?? []).reduce((s, c) => s + c.saldo, 0);
  const gaveta = dados?.gaveta.dados ?? 0;
  const aCairCartao = dados?.cartao.dados.totalACair ?? 0;
  const aCair = aCairCartao + totalReceber;
  const saldoTotal = saldoReal(gaveta, totalBanco, aCair);

  const projecao = useMemo(() => {
    if (!dados) return null;
    // Saldo de partida: o que já é dinheiro (gaveta + banco). O "a cair"
    // entra como entrada prevista nas datas certas, sem contar duas vezes.
    const resultado = projecao30Dias(
      gaveta + totalBanco,
      [
        ...dados.cartao.dados.aCair.map((r) => ({ data: r.dataRecebimento, valor: r.liquido })),
        ...contasAbertas.map((c) => ({ data: c.vencimento, valor: c.valor })),
      ],
      dados.boletos.dados
        .filter((b) => !b.pago)
        .map((b) => ({ data: b.vencimento, valor: b.valor })),
      hoje,
    );
    return {
      ...resultado,
      saldoInicial: gaveta + totalBanco,
      totalEntradas: resultado.serie.reduce((soma, d) => soma + d.entradas, 0),
      totalSaidas: resultado.serie.reduce((soma, d) => soma + d.saidas, 0),
    };
    // gaveta/totalBanco derivam de dados; deps enxutas de propósito.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dados, hoje, contasAbertas]);

  // ---- avisos de vencimento (Notification API, sem servidor push) ----------
  const [permissaoAvisos, setPermissaoAvisos] = useState<string>(() =>
    typeof Notification === 'undefined' ? 'indisponivel' : Notification.permission);

  const vencendoLogo = useMemo(() => {
    if (!dados) return [] as { chave: string; texto: string }[];
    const amanha = somarDias(hoje, 1);
    const itens: { chave: string; texto: string }[] = [];
    for (const b of dados.boletos.dados) {
      if (b.pago || b.vencimento > amanha) continue;
      itens.push({
        chave: `boleto-${b.id}-${b.vencimento}`,
        texto: `Boleto ${b.nome} (${formatarBRL(b.valor)}) ${textoPrazo(b.vencimento, hoje)}.`,
      });
    }
    for (const c of contasAbertas) {
      if (c.vencimento > amanha) continue;
      itens.push({
        chave: `receber-${c.id}-${c.vencimento}`,
        texto: `Conta a receber de ${c.cliente} (${formatarBRL(c.valor)}) ${textoPrazo(c.vencimento, hoje)}.`,
      });
    }
    return itens;
  }, [dados, contasAbertas, hoje]);

  // Ao abrir a tela com permissão concedida, avisa uma vez por item/dia.
  useEffect(() => {
    if (permissaoAvisos !== 'granted' || vencendoLogo.length === 0) return;
    let jaAvisados: string[] = [];
    try {
      const bruto = window.localStorage.getItem(CHAVE_AVISOS);
      const parsed = bruto ? JSON.parse(bruto) as { dia?: string; chaves?: string[] } : null;
      if (parsed?.dia === hoje && Array.isArray(parsed.chaves)) jaAvisados = parsed.chaves;
    } catch { /* localStorage indisponível: avisa mesmo assim */ }
    const novos = vencendoLogo.filter((i) => !jaAvisados.includes(i.chave));
    for (const item of novos.slice(0, 5)) {
      try {
        new Notification('Ion Eletric — vencimento próximo', { body: item.texto, tag: item.chave });
      } catch { /* navegador recusou: a lista na tela continua valendo */ }
    }
    if (novos.length > 0) {
      try {
        window.localStorage.setItem(CHAVE_AVISOS, JSON.stringify({
          dia: hoje, chaves: [...jaAvisados, ...novos.map((i) => i.chave)],
        }));
      } catch { /* sem persistência, pode repetir na próxima abertura */ }
    }
  }, [permissaoAvisos, vencendoLogo, hoje]);

  async function ativarAvisos() {
    if (typeof Notification === 'undefined') {
      notificar('Este navegador não suporta notificações.', true);
      return;
    }
    try {
      const resultado = await Notification.requestPermission();
      setPermissaoAvisos(resultado);
      notificar(resultado === 'granted'
        ? 'Avisos ativados neste aparelho.'
        : 'O navegador não liberou as notificações. Você pode liberar nas configurações do site.', resultado !== 'granted');
    } catch {
      notificar('Não foi possível ativar os avisos neste aparelho.', true);
    }
  }

  // ---- proteção de papel ---------------------------------------------------
  if (!admin) {
    return (
      <section className="cartao fin-restrito" aria-label="Financeiro">
        <p className="sobretitulo">Financeiro</p>
        <h2>Acesso restrito</h2>
        <p className="nota">Esta área é só do administrador. Se você precisa de alguma informação daqui, peça ao administrador da loja.</p>
      </section>
    );
  }

  if (carregando && !dados) {
    return <p className="carregando">Carregando o Financeiro…</p>;
  }
  if (!dados || !config) {
    return (
      <section className="cartao fin-restrito">
        <h2>Financeiro</h2>
        <p className="nota">Não foi possível carregar agora.</p>
        <button className="botao primario pequeno" onClick={() => void carregar()}>Tentar de novo</button>
      </section>
    );
  }

  const cartao = dados.cartao.dados;
  const saldoDisponivelOk = !dados.gaveta.erro && !dados.saldosContas.erro;
  const recebiveisOk = !dados.cartao.erro && !dados.contasReceber.erro;
  const saldoCompleto = saldoDisponivelOk && recebiveisOk;
  const projecaoCompleta = saldoCompleto && !dados.boletos.erro;
  const cartaoEstimado = cartao.aCair.some((item) => item.taxaPercentual === null);
  const valorOuIndisponivel = (valor: number, disponivel: boolean) => disponivel ? formatarBRL(valor) : 'Indisponível';
  const agendaCartao = cartao.aCair.slice(0, 40);

  return (
    <div className="fin">
      {recado && (
        <p className={`aviso ${recado.erro ? 'erro' : 'sucesso'} fin-recado`} role="status">
          {recado.texto}{' '}
          <button type="button" onClick={() => setRecado(null)}>Fechar</button>
        </p>
      )}

      <div className="fin-topo">
        <div>
          <p className="sobretitulo">Gestão da loja</p>
          <h2 className="fin-titulo">Financeiro</h2>
          <p className="nota fin-subtitulo">
            Saldo disponível, recebíveis, vencimentos e conferência do dia — {formatarData(hoje)}.
          </p>
        </div>
        <button
          className="botao secundario pequeno"
          onClick={() => void carregar()}
          disabled={carregando}
        >
          {carregando ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>

      {vencendoLogo.length > 0 && (
        <section className="fin-alerta" aria-label="Vencimentos próximos">
          <strong>Vencendo hoje/amanhã ou atrasado ({vencendoLogo.length})</strong>
          <ul>
            {vencendoLogo.slice(0, 6).map((i) => <li key={i.chave}>{i.texto}</li>)}
            {vencendoLogo.length > 6 && <li>…e mais {vencendoLogo.length - 6} item(ns) nas listas abaixo.</li>}
          </ul>
        </section>
      )}

      {/* 1. Saldo real consolidado */}
      <section className="cartao fin-secao fin-saldo" aria-label="Saldo real consolidado">
        <CabecalhoSecao sobretitulo="Posição financeira" titulo="Disponível e a receber" />
        <AvisoSecao texto={!saldoCompleto ? 'Dados incompletos; os valores indisponíveis não foram tratados como zero. Atualize para conferir a posição financeira.' : null} />
        <AvisoSecao texto={dados.gaveta.erro ?? dados.saldosContas.erro} />
        <AvisoSecao texto={cartaoEstimado ? 'Há recebíveis de cartão sem taxa confirmada; os valores a cair são estimativas até a configuração.' : null} />
        <div className="fin-saldo-grade">
          <article className="fin-saldo-cartao">
            <span>Gaveta</span>
            <strong>{valorOuIndisponivel(gaveta, !dados.gaveta.erro)}</strong>
            <small>Dinheiro físico contado</small>
          </article>
          <article className="fin-saldo-cartao">
            <span>Banco</span>
            <strong>{valorOuIndisponivel(totalBanco, !dados.saldosContas.erro)}</strong>
            <small>{dados.saldosContas.erro ? 'Não foi possível consultar' : dados.saldosContas.dados.length === 0
              ? 'Nenhuma conta cadastrada'
              : dados.saldosContas.dados.map((c) => c.nome).join(' · ')}</small>
          </article>
          <article className="fin-saldo-cartao">
            <span>A cair</span>
            <strong>{valorOuIndisponivel(aCair, recebiveisOk)}</strong>
            <small>Cartão {valorOuIndisponivel(aCairCartao, !dados.cartao.erro)} · A receber {valorOuIndisponivel(totalReceber, !dados.contasReceber.erro)}</small>
          </article>
          <article className="fin-saldo-cartao fin-saldo-total">
            <span>Disponível agora</span>
            <strong>{valorOuIndisponivel(gaveta + totalBanco, saldoDisponivelOk)}</strong>
            <small>Gaveta + banco, sem recebíveis</small>
          </article>
          <article className="fin-saldo-cartao">
            <span>Disponível + a receber</span>
            <strong>{valorOuIndisponivel(saldoTotal, saldoCompleto)}</strong>
            <small>Antes dos pagamentos futuros</small>
          </article>
        </div>
        <SaldosBanco
          dados={dados}
          ocupado={ocupado}
          executar={executar}
          euId={eu.id}
          notificar={notificar}
        />
      </section>

      <div className="fin-grade">
        {/* 2. Contas a receber */}
        <section className="cartao fin-secao" aria-label="Contas a receber">
          <CabecalhoSecao sobretitulo="Clientes" titulo="Contas a receber">
            <span className="fin-selo">{formatarBRL(totalReceber)} em aberto</span>
          </CabecalhoSecao>
          <AvisoSecao texto={dados.contasReceber.erro} />
          <FormularioReceber
            hoje={hoje}
            ocupado={ocupado === 'receber-novo'}
            aoSalvar={(valores) => executar('receber-novo', async () => {
              await criarContaReceber({ ...valores, criadoPor: eu.id });
              return 'Conta a receber cadastrada.';
            })}
            notificar={notificar}
          />
          {dados.contasReceber.dados.length === 0 ? (
            <p className="nota">Nenhuma conta a receber cadastrada.</p>
          ) : (
            <ul className="fin-lista">
              {dados.contasReceber.dados.map((c) => {
                const status = statusReceber(c, hoje);
                return (
                  <li key={c.id} className={`fin-item fin-status-${status}`}>
                    <div className="fin-item-texto">
                      <strong>{c.cliente}</strong>
                      <small>
                        {c.descricao ? `${c.descricao} · ` : ''}
                        {c.recebidoEm
                          ? `recebido em ${formatarData(c.recebidoEm)}${c.forma ? ` (${rotuloForma(c.forma)})` : ''}`
                          : `${textoPrazo(c.vencimento, hoje)} (${formatarData(c.vencimento)})`}
                      </small>
                    </div>
                    <span className={`fin-chip fin-chip-${status}`}>{ROTULO_RECEBER[status]}</span>
                    <strong className="fin-item-valor">{formatarBRL(c.valor)}</strong>
                    <div className="fin-item-acoes">
                      {!c.recebidoEm ? (
                        <ReceberBotao
                          ocupado={ocupado === `receber-${c.id}`}
                          aoConfirmar={(forma) => executar(`receber-${c.id}`, async () => {
                            await marcarContaRecebida(c.id, forma, hoje, c.versao ?? null);
                            return `Recebido de ${c.cliente} registrado.`;
                          })}
                        />
                      ) : (
                        <button
                          className="botao fantasma pequeno"
                          disabled={ocupado !== null}
                          onClick={() => void executar(`receber-${c.id}`, async () => {
                            await desfazerContaRecebida(c.id, c.versao ?? null);
                            return 'Conta reaberta.';
                          })}
                        >
                          Reabrir
                        </button>
                      )}
                      <button
                        className="botao fantasma pequeno fin-excluir"
                        disabled={ocupado !== null}
                        onClick={() => {
                          if (!window.confirm(`Excluir a conta de ${c.cliente} (${formatarBRL(c.valor)})?`)) return;
                          void executar(`receber-excluir-${c.id}`, async () => {
                            await excluirContaReceber(c.id, c.versao ?? null);
                            return 'Conta excluída.';
                          });
                        }}
                      >
                        Excluir
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* 4. Projeção 30 dias (antes do cartão no mobile: decisão primeiro) */}
        <section className="cartao fin-secao" aria-label="Projeção de 30 dias">
          <CabecalhoSecao sobretitulo="Próximos 30 dias" titulo="Projeção do saldo" />
          <AvisoSecao texto={dados.boletos.erro} />
          <AvisoSecao texto={!saldoCompleto ? 'Não foi possível calcular uma projeção confiável: saldos ou recebíveis indisponíveis.' : null} />
          {projecao && saldoCompleto && (

            <>
              <div className="fin-resumo-linha">
                <span>Hoje <strong>{formatarBRL(projecao.saldoInicial)}</strong></span>
                <span>Entradas <strong className="fin-positivo">+{formatarBRL(projecao.totalEntradas)}</strong></span>
                <span>Boletos <strong className="fin-negativo">{projecaoCompleta ? `−${formatarBRL(projecao.totalSaidas)}` : 'Não incluídos'}</strong></span>
                <span>{projecaoCompleta ? 'Em 30 dias' : 'Em 30 dias (parcial)'} <strong>{formatarBRL(projecao.saldoFinal)}</strong></span>
              </div>
              <p className={projecao.saldoMinimo < 0 ? 'fin-minimo fin-negativo' : 'fin-minimo'}>
                {projecaoCompleta ? 'Saldo mínimo:' : 'Saldo mínimo parcial:'} <strong>{formatarBRL(projecao.saldoMinimo)}</strong> em{' '}
                {formatarData(projecao.dataSaldoMinimo)} ({diaDaSemanaCurto(projecao.dataSaldoMinimo)})
                {projecaoCompleta && projecao.saldoMinimo < 0 ? ' — nesse dia faltaria dinheiro; antecipe recebimentos ou renegocie vencimentos.' : '.'}
              </p>
              <GraficoProjecao dias={projecao.serie} hoje={hoje} />
              <p className="nota fin-legenda">
                Parte da gaveta + banco de hoje, soma cartão líquido e contas a receber nas datas
                previstas e desconta os boletos em aberto no vencimento. Vencido entra em hoje.
                Vendas futuras ainda não lançadas não entram.
              </p>
            </>
          )}
        </section>

        {/* 3. Cartão a cair */}
        <section className="cartao fin-secao" aria-label="Cartão a cair">
          <CabecalhoSecao sobretitulo="Maquininha" titulo="Cartão a cair">
            <span className="fin-selo">{formatarBRL(cartao.totalACair)} líquido</span>
          </CabecalhoSecao>
          <AvisoSecao texto={dados.cartao.erro} />
          <div className="fin-resumo-linha">
            <span>Vendas no mês <strong>{formatarBRL(cartao.brutoMes)}</strong> ({cartao.qtdMes})</span>
            <span>Taxas no mês <strong className="fin-negativo">−{formatarBRL(cartao.taxasMes)}</strong></span>
            <span>Líquido no mês <strong>{formatarBRL(cartao.liquidoMes)}</strong></span>
          </div>
          <p className="nota">
            Taxa e data de queda são da bandeira de cada venda; bandeira sem
            configuração usa a taxa geral (débito{' '}
            {config.taxaDebito === null ? 'sem taxa' : `${config.taxaDebito.toLocaleString('pt-BR')}%`},
            cai em {config.diasRecebimentoDebito} dia(s); crédito{' '}
            {config.taxaCredito === null ? 'sem taxa' : `${config.taxaCredito.toLocaleString('pt-BR')}%`},
            cai em {config.diasRecebimentoCredito} dia(s))
            {cartao.semTaxaMes > 0
              ? ` — ${cartao.semTaxaMes} venda(s) do mês sem taxa: líquido estimado pelo bruto.`
              : '.'}
            {' '}No crédito parcelado, a data é a da última parcela e o líquido é o total.
            {' '}Como a taxa muda com o volume/meta do mês, se uma venda teve desconto
            diferente toque em “Ajustar desconto” na linha dela e informe o valor
            descontado em R$: vale só para aquela venda e o líquido/totais recalculam.
          </p>
          {cartao.porBandeira.length > 0 && (
            <div className="fin-tabela-envolve fin-bandeiras-resumo">
              <table className="fin-tabela">
                <thead>
                  <tr>
                    <th>Bandeira</th><th className="fin-num">Vendas no mês</th>
                    <th className="fin-num">Taxas no mês</th><th className="fin-num">A cair</th>
                  </tr>
                </thead>
                <tbody>
                  {cartao.porBandeira.map((b) => (
                    <tr key={b.bandeira ?? 'sem-bandeira'}>
                      <td><strong>{b.rotulo}</strong></td>
                      <td className="fin-num">{formatarBRL(b.brutoMes)}<small>{b.qtdMes} venda(s)</small></td>
                      <td className="fin-num fin-negativo">−{formatarBRL(b.taxasMes)}</td>
                      <td className="fin-num"><strong>{formatarBRL(b.totalACair)}</strong><small>{b.qtdACair} a cair</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {agendaCartao.length === 0 ? (
            <p className="nota">Nenhum recebível de cartão a cair.</p>
          ) : (
            <div className="fin-tabela-envolve">
              <table className="fin-tabela">
                <thead>
                  <tr>
                    <th>Cai em</th><th>Venda</th><th>Forma</th><th>Bandeira</th>
                    <th className="fin-num">Bruto</th><th className="fin-num">Taxa</th><th className="fin-num">Líquido</th>
                  </tr>
                </thead>
                <tbody>
                  {agendaCartao.map((r, i) => (
                    <tr key={`${r.lancamentoId}-${i}`}>
                      <td>{formatarData(r.dataRecebimento)}<small>{diaDaSemanaCurto(r.dataRecebimento)}</small></td>
                      <td>{formatarData(r.dataVenda)}{r.descricao ? <small>{r.descricao}</small> : null}</td>
                      <td>{rotuloForma(r.forma)}{r.parcelas > 1 ? <small>{r.parcelas}x</small> : null}</td>
                      <td>{rotuloBandeira(r.bandeira)}</td>
                      <td className="fin-num">{formatarBRL(r.bruto)}</td>
                      <td className="fin-num">
                        <TaxaVenda
                          recebivel={r}
                          ocupado={ocupado === `taxa-${r.lancamentoId}`}
                          executar={executar}
                          notificar={notificar}
                        />
                      </td>
                      <td className="fin-num"><strong>{formatarBRL(r.liquido)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {cartao.aCair.length > agendaCartao.length && (
                <p className="nota">Mostrando os próximos {agendaCartao.length} de {cartao.aCair.length} recebíveis.</p>
              )}
            </div>
          )}
        </section>

        {/* 5. Fechamento conferido */}
        <FechamentoConferido
          hoje={hoje}
          euId={eu.id}
          ocupado={ocupado}
          executar={executar}
          notificar={notificar}
        />

        {/* 6. Contas fixas recorrentes */}
        <section className="cartao fin-secao" aria-label="Contas fixas recorrentes">
          <CabecalhoSecao sobretitulo="Todo mês" titulo="Contas fixas recorrentes" />
          <AvisoSecao texto={dados.contasFixas.erro} />
          <FormularioFixa
            ocupado={ocupado === 'fixa-nova'}
            aoSalvar={(valores) => executar('fixa-nova', async () => {
              await criarContaFixa(valores);
              return 'Conta fixa cadastrada.';
            })}
            notificar={notificar}
          />
          {dados.contasFixas.dados.length === 0 ? (
            <p className="nota">Nenhuma conta fixa cadastrada (aluguel, energia, internet…).</p>
          ) : (
            <ul className="fin-lista">
              {dados.contasFixas.dados.map((f) => (
                <li key={f.id} className={`fin-item${f.ativa ? '' : ' fin-item-pausada'}`}>
                  <div className="fin-item-texto">
                    <strong>{f.nome}</strong>
                    <small>
                      {[f.fornecedor, f.categoria].filter(Boolean).join(' · ')}
                      {[f.fornecedor, f.categoria].some(Boolean) ? ' · ' : ''}
                      vence dia {f.diaVencimento}{f.ativa ? '' : ' · pausada'}
                    </small>
                  </div>
                  <strong className="fin-item-valor">{formatarBRL(f.valor)}</strong>
                  <div className="fin-item-acoes">
                    <button
                      className="botao fantasma pequeno"
                      disabled={ocupado !== null}
                      onClick={() => void executar(`fixa-${f.id}`, async () => {
                        await alternarContaFixa(f.id, !f.ativa, f.versao ?? null);
                        return f.ativa ? `“${f.nome}” pausada.` : `“${f.nome}” reativada.`;
                      })}
                    >
                      {f.ativa ? 'Pausar' : 'Reativar'}
                    </button>
                    <button
                      className="botao fantasma pequeno fin-excluir"
                      disabled={ocupado !== null}
                      onClick={() => {
                        if (!window.confirm(`Excluir a conta fixa “${f.nome}”? Os boletos já gerados continuam.`)) return;
                        void executar(`fixa-excluir-${f.id}`, async () => {
                          await excluirContaFixa(f.id, f.versao ?? null);
                          return 'Conta fixa excluída.';
                        });
                      }}
                    >
                      Excluir
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <GerarBoletos
            ocupado={ocupado === 'gerar-boletos'}
            temAtiva={dados.contasFixas.dados.some((f) => f.ativa)}
            aoGerar={(meses) => executar('gerar-boletos', async () => {
              const qtd = await gerarBoletosRecorrentes(meses);
              return qtd === null
                ? `Boletos dos próximos ${meses} mês(es) gerados. Confira na Área do Administrador.`
                : `${qtd} boleto(s) gerado(s) para os próximos ${meses} mês(es). Confira na Área do Administrador.`;
            })}
          />
        </section>

        {/* Taxas + avisos + backup */}
        <section className="cartao fin-secao" aria-label="Configurações do Financeiro">
          <CabecalhoSecao sobretitulo="Ajustes" titulo="Taxas, avisos e backup" />
          <AvisoSecao texto={dados.config.erro} />
          <FormularioTaxas
            config={config}
            ocupado={ocupado === 'taxas'}
            aoSalvar={async (valores) => {
              // Salvamento em tempo real: sem toast a cada tecla; recarrega
              // silencioso para os cálculos refletirem na hora.
              try {
                await salvarConfigTaxas(valores, eu.id);
                await carregar(true);
                return true;
              } catch (e) {
                notificar(e instanceof Error ? e.message : 'Não foi possível salvar a taxa. Tente novamente.', true);
                return false;
              }
            }}
            notificar={notificar}
          />

          <div className="fin-bloco">
            <h3>Avisos de vencimento</h3>
            <p className="nota">
              Avisa neste aparelho sobre boletos e contas a receber vencendo hoje ou amanhã.
              Limite honesto: sem servidor de push, o aviso aparece quando o site está
              aberto ou ao abrir — com o site fechado, nada chega.
            </p>
            {permissaoAvisos === 'granted' ? (
              <p className="nota"><strong>Avisos ativados neste aparelho.</strong></p>
            ) : permissaoAvisos === 'indisponivel' ? (
              <p className="nota">Este navegador não suporta notificações.</p>
            ) : (
              <button className="botao secundario pequeno" onClick={() => void ativarAvisos()}>
                Ativar avisos neste aparelho
              </button>
            )}
            {permissaoAvisos === 'denied' && (
              <p className="nota">As notificações estão bloqueadas para este site; libere nas configurações do navegador para ativar.</p>
            )}
          </div>

          {eu.adminMaximo && (
            <div className="fin-bloco">
              <h3>Backup completo</h3>
              <AvisoSecao texto={dados.ultimoBackup.erro} />
              <p className="nota">
                {dados.ultimoBackup.dados?.quando
                  ? `Último backup registrado: ${formatarDataHora(dados.ultimoBackup.dados.quando)}${dados.ultimoBackup.dados.tamanhoBytes ? ` (${Math.max(1, Math.round(dados.ultimoBackup.dados.tamanhoBytes / 1024))} KB)` : ''}${dados.ultimoBackup.dados.detalhe ? ` (${dados.ultimoBackup.dados.detalhe})` : ''}.`
                  : 'Nenhum backup registrado ainda.'}
              </p>
              {(!dados.ultimoBackup.dados?.quando || Date.now() - Date.parse(dados.ultimoBackup.dados.quando) > 8 * 86_400_000) && (
                <p className="aviso alerta" role="status"><strong>Backup vencido:</strong> baixe um novo, criptografe/guarde fora deste aparelho e confira a cópia. A rotina segura é semanal.</p>
              )}
              <button
                className="botao primario pequeno"
                disabled={ocupado !== null}
                onClick={() => void executar('backup', async () => {
                  const conteudo = await exportarBackup();
                  baixarArquivo(
                    `backup-ion-eletric-${hoje}.json`,
                    JSON.stringify(conteudo, null, 2),
                    'application/json;charset=utf-8',
                  );
                  return 'Backup baixado. Guarde o arquivo em lugar seguro.';
                })}
              >
                {ocupado === 'backup' ? 'Gerando…' : 'Baixar backup completo'}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Subcomponentes
// ---------------------------------------------------------------------------

type Executar = (chave: string, acao: () => Promise<string>) => Promise<boolean>;
type Notificar = (texto: string, erro?: boolean) => void;

/** Desconto da venda na agenda: padrão da bandeira ou valor real em R$. */
function TaxaVenda({ recebivel: r, ocupado, executar, notificar }: {
  recebivel: RecebivelCartao;
  ocupado: boolean;
  executar: Executar;
  notificar: Notificar;
}) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState('');
  const origem = r.taxaManual
    ? 'desconto informado nesta venda'
    : r.taxaPercentual === null
      ? 'sem taxa'
      : r.taxaPadrao !== null && r.taxaPercentual !== r.taxaPadrao
        ? 'gravada na venda'
        : r.bandeira ? 'padrão da bandeira' : 'taxa geral';

  if (!editando) {
    return (
      <span className="fin-taxa-venda">
        {r.taxaPercentual === null ? '—' : `${r.taxaPercentual.toLocaleString('pt-BR')}%`}
        <small>{r.taxaPercentual === null ? origem : `−${formatarBRL(r.taxaValor)} · ${origem}`}</small>
        <button
          type="button" className="botao fantasma pequeno fin-taxa-ajustar"
          disabled={ocupado}
          onClick={() => {
            const atual = r.taxaDescontoValor ?? r.taxaValor;
            setTexto(atual > 0 ? String(atual).replace('.', ',') : '');
            setEditando(true);
          }}
        >
          Ajustar desconto
        </button>
      </span>
    );
  }

  const desconto = parseValor(texto);
  const descontoValido = desconto !== null && desconto >= 0 && desconto <= r.bruto;
  const equivalente = descontoValido ? percentualDoDesconto(r.bruto, desconto) : null;
  const liquidoNovo = descontoValido ? liquidoDoDesconto(r.bruto, desconto) : null;

  return (
    <span className="fin-taxa-editor">
      <label>
        <span>Desconto da máquina (R$)</span>
        <input
          inputMode="decimal" value={texto} autoFocus placeholder="Ex.: 12,50"
          aria-label="Valor descontado pela maquininha nesta venda, em reais"
          onChange={(e) => setTexto(e.target.value)}
        />
      </label>
      <small>
        {descontoValido
          ? <>Equivale a <strong>{equivalente?.toLocaleString('pt-BR')}%</strong> de {formatarBRL(r.bruto)} ·
              líquido <strong>{formatarBRL(liquidoNovo ?? 0)}</strong>.</>
          : <>Informe quanto a maquininha descontou desta venda de {formatarBRL(r.bruto)}.</>}
        {' '}{r.taxaPadrao === null
          ? 'Sem taxa padrão configurada para esta bandeira/forma.'
          : `Padrão da ${r.bandeira ? rotuloBandeira(r.bandeira) : 'geral'}: ${r.taxaPadrao.toLocaleString('pt-BR')}% (sugestão inicial).`}
        {' '}A data de queda não muda.
      </small>
      <span className="fin-taxa-acoes">
        <button
          type="button" className="botao primario pequeno" disabled={ocupado}
          onClick={() => {
            if (!descontoValido) {
              return notificar(`Informe o desconto em R$, entre zero e ${formatarBRL(r.bruto)}.`, true);
            }
            void executar(`taxa-${r.lancamentoId}`, async () => {
              await atualizarTaxaLancamento(r.lancamentoId, desconto, r.versao ?? null);
              return `Desconto de ${formatarBRL(desconto)} aplicado só nesta venda (${equivalente?.toLocaleString('pt-BR')}%). Líquido e totais recalculados.`;
            }).then((ok) => { if (ok) setEditando(false); });
          }}
        >
          {ocupado ? 'Salvando…' : 'Salvar desconto'}
        </button>
        {(r.taxaManual || origem === 'gravada na venda') && (
          <button
            type="button" className="botao secundario pequeno" disabled={ocupado}
            onClick={() => void executar(`taxa-${r.lancamentoId}`, async () => {
              await atualizarTaxaLancamento(r.lancamentoId, null, r.versao ?? null);
              return 'Desconto manual removido: esta venda voltou ao padrão da bandeira.';
            }).then((ok) => { if (ok) setEditando(false); })}
          >
            Voltar ao padrão
          </button>
        )}
        <button
          type="button" className="botao fantasma pequeno" disabled={ocupado}
          onClick={() => setEditando(false)}
        >
          Cancelar
        </button>
      </span>
    </span>
  );
}

function SaldosBanco({ dados, ocupado, executar, euId, notificar }: {
  dados: DadosFinanceiro;
  ocupado: string | null;
  executar: Executar;
  euId: string;
  notificar: Notificar;
}) {
  const [nome, setNome] = useState('');
  const [valor, setValor] = useState('');
  const [editando, setEditando] = useState<string | null>(null);
  const [valorEditado, setValorEditado] = useState('');

  async function adicionar(e: FormEvent) {
    e.preventDefault();
    const saldo = parseSaldo(valor);
    if (!nome.trim()) return notificar('Informe o nome da conta (ex.: Caixa, Nubank da loja).', true);
    if (saldo === null) return notificar('Informe o saldo da conta, por exemplo 1.250,00.', true);
    const ok = await executar('saldo-novo', async () => {
      await salvarSaldoConta({ nome, saldo, atualizadoPor: euId });
      return `Conta “${nome.trim()}” cadastrada.`;
    });
    if (ok) { setNome(''); setValor(''); }
  }

  return (
    <div className="fin-banco">
      {dados.saldosContas.dados.length > 0 && (
        <ul className="fin-lista fin-lista-compacta">
          {dados.saldosContas.dados.map((conta) => (
            <li key={conta.id} className="fin-item">
              <div className="fin-item-texto">
                <strong>{conta.nome}</strong>
                <small>{conta.atualizadoEm
                  ? `atualizado em ${formatarDataHora(conta.atualizadoEm)}`
                  : 'sem registro de atualização'}</small>
              </div>
              {editando === conta.id ? (
                <form
                  className="fin-inline"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const saldo = parseSaldo(valorEditado);
                    if (saldo === null) return notificar('Informe um saldo válido.', true);
                    void executar(`saldo-${conta.id}`, async () => {
                      await salvarSaldoConta({ id: conta.id, nome: conta.nome, saldo, atualizadoPor: euId, versaoEsperada: conta.versao ?? null });
                      return `Saldo de “${conta.nome}” atualizado.`;
                    }).then((ok) => { if (ok) setEditando(null); });
                  }}
                >
                  <input
                    inputMode="decimal" aria-label={`Novo saldo de ${conta.nome}`}
                    value={valorEditado} onChange={(e) => setValorEditado(e.target.value)}
                    placeholder="0,00" autoFocus
                  />
                  <button className="botao primario pequeno" disabled={ocupado !== null}>Salvar</button>
                  <button type="button" className="botao fantasma pequeno" onClick={() => setEditando(null)}>Cancelar</button>
                </form>
              ) : (
                <>
                  <strong className="fin-item-valor">{formatarBRL(conta.saldo)}</strong>
                  <div className="fin-item-acoes">
                    <button
                      className="botao fantasma pequeno" disabled={ocupado !== null}
                      onClick={() => { setEditando(conta.id); setValorEditado(String(conta.saldo).replace('.', ',')); }}
                    >
                      Atualizar saldo
                    </button>
                    <button
                      className="botao fantasma pequeno fin-excluir" disabled={ocupado !== null}
                      onClick={() => {
                        if (!window.confirm(`Excluir a conta “${conta.nome}” do saldo consolidado?`)) return;
                        void executar(`saldo-excluir-${conta.id}`, async () => {
                          await excluirSaldoConta(conta.id, conta.versao ?? null);
                          return 'Conta excluída.';
                        });
                      }}
                    >
                      Excluir
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="fin-form fin-form-banco" onSubmit={adicionar}>
        <label><span>Conta no banco</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Caixa" maxLength={60} />
        </label>
        <label><span>Saldo atual (R$)</span>
          <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" />
        </label>
        <button className="botao secundario pequeno fin-form-botao" disabled={ocupado !== null}>
          Adicionar conta
        </button>
      </form>
      <p className="nota">O saldo do banco é digitado aqui (confira no aplicativo do banco); ele não entra sozinho.</p>
    </div>
  );
}

function FormularioReceber({ hoje, ocupado, aoSalvar, notificar }: {
  hoje: string;
  ocupado: boolean;
  aoSalvar: (v: { cliente: string; descricao: string; valor: number; vencimento: string }) => Promise<boolean>;
  notificar: Notificar;
}) {
  const [cliente, setCliente] = useState('');
  const [descricao, setDescricao] = useState('');
  const [valor, setValor] = useState('');
  const [vencimento, setVencimento] = useState(hoje);
  return (
    <form
      className="fin-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const v = parseValor(valor);
        if (!cliente.trim()) return notificar('Informe o cliente.', true);
        if (v === null || v <= 0) return notificar('Informe um valor maior que zero.', true);
        if (!dataValida(vencimento)) return notificar('Informe o vencimento.', true);
        const ok = await aoSalvar({ cliente, descricao, valor: v, vencimento });
        if (ok) { setCliente(''); setDescricao(''); setValor(''); setVencimento(hoje); }
      }}
    >
      <label><span>Cliente</span>
        <input value={cliente} onChange={(e) => setCliente(e.target.value)} placeholder="Nome do cliente" maxLength={120} />
      </label>
      <label><span>Descrição</span>
        <input value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: fiado da semana" maxLength={200} />
      </label>
      <label><span>Valor (R$)</span>
        <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" />
      </label>
      <label><span>Vencimento</span>
        <input type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
      </label>
      <button className="botao primario pequeno fin-form-botao" disabled={ocupado}>
        {ocupado ? 'Salvando…' : 'Cadastrar'}
      </button>
    </form>
  );
}

/** Botão "Recebido" com escolha da forma, sem sair da lista. */
function ReceberBotao({ ocupado, aoConfirmar }: {
  ocupado: boolean;
  aoConfirmar: (forma: Forma) => Promise<boolean>;
}) {
  const [aberto, setAberto] = useState(false);
  if (!aberto) {
    return (
      <button className="botao secundario pequeno" disabled={ocupado} onClick={() => setAberto(true)}>
        Recebido
      </button>
    );
  }
  return (
    <span className="fin-receber-formas">
      {FORMAS.map((f) => (
        <button
          key={f.valor} className="botao fantasma pequeno" disabled={ocupado}
          onClick={() => void aoConfirmar(f.valor).then((ok) => { if (ok) setAberto(false); })}
        >
          {f.rotulo}
        </button>
      ))}
      <button className="botao fantasma pequeno" onClick={() => setAberto(false)}>Voltar</button>
    </span>
  );
}

function GraficoProjecao({ dias, hoje }: {
  dias: { data: string; entradas: number; saidas: number; saldo: number }[];
  hoje: string;
}) {
  const maximo = Math.max(1, ...dias.map((d) => Math.abs(d.saldo)));
  return (
    <div className="fin-grafico" role="img"
      aria-label={`Gráfico do saldo projetado de ${formatarData(dias[0]?.data ?? hoje)} a ${formatarData(dias[dias.length - 1]?.data ?? hoje)}`}>
      {dias.map((d, i) => {
        const altura = Math.max(3, Math.round((Math.abs(d.saldo) / maximo) * 100));
        return (
          <div
            key={d.data}
            className={`fin-barra${d.saldo < 0 ? ' fin-barra-negativa' : ''}${d.data === hoje ? ' fin-barra-hoje' : ''}`}
            title={`${formatarData(d.data)}: saldo ${formatarBRL(d.saldo)} (entra ${formatarBRL(d.entradas)}, sai ${formatarBRL(d.saidas)})`}
          >
            <span className="fin-barra-preenche" style={{ height: `${altura}%` }} />
            <small>{i % 5 === 0 || i === dias.length - 1 ? d.data.slice(8) : ''}</small>
          </div>
        );
      })}
    </div>
  );
}

function FechamentoConferido({ hoje, euId, ocupado, executar, notificar }: {
  hoje: string;
  euId: string;
  ocupado: string | null;
  executar: Executar;
  notificar: Notificar;
}) {
  const [data, setData] = useState(hoje);
  const [esperado, setEsperado] = useState<ValoresPorForma>(valoresPorFormaVazios());
  const [contadoTexto, setContadoTexto] = useState<Record<Forma, string>>({
    debito: '', credito: '', pix: '', dinheiro: '',
  });
  const [justificativa, setJustificativa] = useState('');
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [salvoEm, setSalvoEm] = useState<string | null>(null);
  const seqRef = useRef(0);

  const carregarDia = useCallback(async (dia: string) => {
    const seq = ++seqRef.current;
    const [esp, conf] = await Promise.all([
      carregarEsperadoDia(dia),
      carregarFechamentoConferencia(dia),
    ]);
    if (seq !== seqRef.current) return;
    setEsperado(esp.dados);
    setErroCarga(esp.erro ?? conf.erro);
    if (conf.dados) {
      setContadoTexto({
        debito: String(conf.dados.contado.debito).replace('.', ','),
        credito: String(conf.dados.contado.credito).replace('.', ','),
        pix: String(conf.dados.contado.pix).replace('.', ','),
        dinheiro: String(conf.dados.contado.dinheiro).replace('.', ','),
      });
      setJustificativa(conf.dados.justificativa);
      setSalvoEm(conf.dados.fechadoEm);
    } else {
      setContadoTexto({ debito: '', credito: '', pix: '', dinheiro: '' });
      setJustificativa('');
      setSalvoEm(null);
    }
  }, []);

  useEffect(() => { void carregarDia(data); }, [data, carregarDia]);

  const contado: ValoresPorForma = {
    debito: parseValor(contadoTexto.debito) ?? 0,
    credito: parseValor(contadoTexto.credito) ?? 0,
    pix: parseValor(contadoTexto.pix) ?? 0,
    dinheiro: parseValor(contadoTexto.dinheiro) ?? 0,
  };
  const algumContado = FORMAS.some((f) => contadoTexto[f.valor].trim() !== '');
  const diferenca = diferencaFechamento(esperado, contado);

  return (
    <section className="cartao fin-secao" aria-label="Fechamento conferido">
      <CabecalhoSecao sobretitulo="Conferência" titulo="Fechamento conferido">
        <label className="fin-data-dia">
          <span>Dia</span>
          <input type="date" value={data} max={hoje}
            onChange={(e) => { if (dataValida(e.target.value)) setData(e.target.value); }} />
        </label>
      </CabecalhoSecao>
      <AvisoSecao texto={erroCarga} />
      <p className="nota">
        Esperado = entradas − saídas lançadas no dia, por forma. Conte a gaveta e confira
        maquininha/extrato, digite o contado e explique a diferença, se houver.
        {salvoEm ? ` Conferência já salva em ${formatarDataHora(salvoEm)}; salvar de novo atualiza.` : ''}
      </p>
      <div className="fin-tabela-envolve">
        <table className="fin-tabela fin-tabela-fechamento">
          <thead>
            <tr><th>Forma</th><th className="fin-num">Esperado</th><th className="fin-num">Contado (R$)</th><th className="fin-num">Diferença</th></tr>
          </thead>
          <tbody>
            {FORMAS.map((f) => (
              <tr key={f.valor}>
                <td>{f.rotulo}</td>
                <td className="fin-num">{formatarBRL(esperado[f.valor])}</td>
                <td className="fin-num">
                  <input
                    className="fin-contado" inputMode="decimal" placeholder="0,00"
                    aria-label={`Contado em ${f.rotulo}`}
                    value={contadoTexto[f.valor]}
                    onChange={(e) => setContadoTexto((atual) => ({ ...atual, [f.valor]: e.target.value }))}
                  />
                </td>
                <td className={`fin-num${(diferenca.porForma[f.valor] ?? 0) < 0 ? ' fin-negativo' : (diferenca.porForma[f.valor] ?? 0) > 0 ? ' fin-positivo' : ''}`}>
                  {algumContado ? formatarBRL((diferenca.porForma[f.valor] ?? 0)) : '—'}
                </td>
              </tr>
            ))}
            <tr className="fin-total-linha">
              <td>Total</td>
              <td className="fin-num">{formatarBRL(diferenca.totalEsperado)}</td>
              <td className="fin-num">{algumContado ? formatarBRL(diferenca.totalContado) : '—'}</td>
              <td className={`fin-num${diferenca.diferenca < 0 ? ' fin-negativo' : diferenca.diferenca > 0 ? ' fin-positivo' : ''}`}>
                {algumContado ? formatarBRL(diferenca.diferenca) : '—'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <label className="fin-justificativa">
        <span>Justificativa {algumContado && diferenca.diferenca !== 0 ? '(necessária com diferença)' : ''}</span>
        <textarea
          value={justificativa} maxLength={500} rows={2}
          onChange={(e) => setJustificativa(e.target.value)}
          placeholder="Ex.: faltou R$ 20 da gaveta, troco dado a mais no fim da tarde"
        />
      </label>
      <button
        className="botao primario pequeno"
        disabled={ocupado !== null || !algumContado}
        onClick={() => {
          if (diferenca.diferenca !== 0 && !justificativa.trim()) {
            return notificar('Há diferença no fechamento: escreva a justificativa antes de salvar.', true);
          }
          void executar('fechamento', async () => {
            await salvarFechamentoConferencia({
              data, esperado, contado, justificativa, fechadoPor: euId,
            });
            setSalvoEm(new Date().toISOString());
            return `Fechamento de ${formatarData(data)} conferido e salvo (diferença ${formatarBRL(diferenca.diferenca)}).`;
          });
        }}
      >
        {ocupado === 'fechamento' ? 'Salvando…' : 'Salvar conferência'}
      </button>
    </section>
  );
}

function FormularioFixa({ ocupado, aoSalvar, notificar }: {
  ocupado: boolean;
  aoSalvar: (v: { nome: string; fornecedor: string; categoria: string; valor: number; diaVencimento: number }) => Promise<boolean>;
  notificar: Notificar;
}) {
  const [nome, setNome] = useState('');
  const [fornecedor, setFornecedor] = useState('');
  const [categoria, setCategoria] = useState('');
  const [valor, setValor] = useState('');
  const [dia, setDia] = useState('10');
  return (
    <form
      className="fin-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const v = parseValor(valor);
        const diaN = Number(dia);
        if (!nome.trim()) return notificar('Informe o nome da conta fixa (ex.: Aluguel).', true);
        if (v === null || v <= 0) return notificar('Informe um valor maior que zero.', true);
        if (!Number.isInteger(diaN) || diaN < 1 || diaN > 28) return notificar('O dia de vencimento vai de 1 a 28 (para cair em todo mês, inclusive fevereiro).', true);
        const ok = await aoSalvar({ nome, fornecedor, categoria, valor: v, diaVencimento: diaN });
        if (ok) { setNome(''); setFornecedor(''); setCategoria(''); setValor(''); }
      }}
    >
      <label><span>Nome</span>
        <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Aluguel" maxLength={120} />
      </label>
      <label><span>Fornecedor</span>
        <input value={fornecedor} onChange={(e) => setFornecedor(e.target.value)} placeholder="Opcional" maxLength={120} />
      </label>
      <label><span>Categoria</span>
        <input value={categoria} onChange={(e) => setCategoria(e.target.value)} placeholder="Opcional" maxLength={80} />
      </label>
      <label><span>Valor (R$)</span>
        <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" />
      </label>
      <label><span>Vence dia (1–28)</span>
        <input inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value)} placeholder="10" />
      </label>
      <button className="botao primario pequeno fin-form-botao" disabled={ocupado}>
        {ocupado ? 'Salvando…' : 'Cadastrar'}
      </button>
    </form>
  );
}

function GerarBoletos({ ocupado, temAtiva, aoGerar }: {
  ocupado: boolean;
  temAtiva: boolean;
  aoGerar: (meses: number) => Promise<boolean>;
}) {
  const [meses, setMeses] = useState(3);
  return (
    <div className="fin-gerar">
      <label>
        <span>Gerar boletos dos próximos</span>
        <select value={meses} onChange={(e) => setMeses(Number(e.target.value))}>
          {[1, 2, 3, 6, 12].map((m) => (
            <option key={m} value={m}>{m} mês{m > 1 ? 'es' : ''}</option>
          ))}
        </select>
      </label>
      <button
        className="botao secundario pequeno" disabled={ocupado || !temAtiva}
        onClick={() => void aoGerar(meses)}
      >
        {ocupado ? 'Gerando…' : 'Gerar boletos'}
      </button>
      {!temAtiva && <small className="nota">Cadastre/ative uma conta fixa para gerar.</small>}
    </div>
  );
}

type CamposBandeira = {
  taxaDebito: string; taxaCredito: string; taxaCreditoParcelado: string;
  diasDebito: string; diasCredito: string;
};

const camposDaBandeira = (b: ConfigTaxaBandeira): CamposBandeira => {
  const taxa = (t: number | null) => (t === null ? '' : String(t).replace('.', ','));
  const dias = (d: number | null) => (d === null ? '' : String(d));
  return {
    taxaDebito: taxa(b.taxaDebito),
    taxaCredito: taxa(b.taxaCredito),
    taxaCreditoParcelado: taxa(b.taxaCreditoParcelado),
    diasDebito: dias(b.diasRecebimentoDebito),
    diasCredito: dias(b.diasRecebimentoCredito),
  };
};

function FormularioTaxas({ config, aoSalvar }: {
  config: ConfigTaxas;
  ocupado: boolean;
  aoSalvar: (v: ConfigTaxas) => Promise<boolean>;
  notificar: Notificar;
}) {
  const textoTaxa = (t: number | null) => (t === null ? '' : String(t).replace('.', ','));
  const [taxaDebito, setTaxaDebito] = useState(textoTaxa(config.taxaDebito));
  const [taxaCredito, setTaxaCredito] = useState(textoTaxa(config.taxaCredito));
  const [diasDebito, setDiasDebito] = useState(String(config.diasRecebimentoDebito));
  const [diasCredito, setDiasCredito] = useState(String(config.diasRecebimentoCredito));
  const [bandeiras, setBandeiras] = useState<Record<Bandeira, CamposBandeira>>(() =>
    Object.fromEntries(config.bandeiras.map((b) => [b.bandeira, camposDaBandeira(b)])) as Record<Bandeira, CamposBandeira>);
  const [listaBandeiras, setListaBandeiras] = useState<{ valor: Bandeira; rotulo: string }[]>(() =>
    config.bandeiras.map((b) => ({ valor: b.bandeira, rotulo: b.rotulo })));
  const [novaBandeira, setNovaBandeira] = useState('');
  const [adicionando, setAdicionando] = useState(false);
  const [erroNova, setErroNova] = useState('');

  // Acordeão: todas as bandeiras nascem fechadas (só o nome); clicar abre
  // uma por vez. Informação demais aberta de uma vez agonia.
  const [bandeiraAberta, setBandeiraAberta] = useState<Bandeira | null>(null);
  // Tempo real: editou, salva sozinho e os cálculos refletem na hora.
  const [estadoSalvar, setEstadoSalvar] = useState<'parado' | 'salvando' | 'salvo' | 'invalido'>('parado');
  const ultimaSalvaRef = useRef<string | null>(null);

  // Recarrega os campos quando a configuração muda no banco — menos quando
  // a mudança foi o nosso próprio salvamento em tempo real (não atropela
  // o que a pessoa está digitando).
  const assinaturaConfig = JSON.stringify({
    td: config.taxaDebito, tc: config.taxaCredito,
    dd: config.diasRecebimentoDebito, dc: config.diasRecebimentoCredito,
    bandeiras: config.bandeiras,
  });
  useEffect(() => {
    if (assinaturaConfig === ultimaSalvaRef.current) return;
    setTaxaDebito(textoTaxa(config.taxaDebito));
    setTaxaCredito(textoTaxa(config.taxaCredito));
    setDiasDebito(String(config.diasRecebimentoDebito));
    setDiasCredito(String(config.diasRecebimentoCredito));
    setBandeiras(Object.fromEntries(
      config.bandeiras.map((b) => [b.bandeira, camposDaBandeira(b)]),
    ) as Record<Bandeira, CamposBandeira>);
    setListaBandeiras(config.bandeiras.map((b) => ({ valor: b.bandeira, rotulo: b.rotulo })));
    // textoTaxa é estável o bastante; deps pela assinatura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assinaturaConfig]);

  const mudarBandeira = (bandeira: Bandeira, campo: keyof CamposBandeira, valor: string) =>
    setBandeiras((atual) => ({ ...atual, [bandeira]: { ...atual[bandeira], [campo]: valor } }));

  // Monta a configuração a partir dos campos; null = algum valor inválido
  // (ainda digitando). Campo vazio = não configurado, nunca chute de 0%.
  const montar = (): ConfigTaxas | null => {
    const taxa = (texto: string) => (texto.trim() === '' ? null : parsePercentual(texto));
    const td = taxa(taxaDebito);
    const tc = taxa(taxaCredito);
    const dd = Number(diasDebito);
    const dc = Number(diasCredito);
    if ((taxaDebito.trim() !== '' && td === null) || (taxaCredito.trim() !== '' && tc === null)) return null;
    if (!Number.isInteger(dd) || dd < 0 || dd > 90 || !Number.isInteger(dc) || dc < 0 || dc > 90) return null;
    const bandeirasSalvar: ConfigTaxaBandeira[] = [];
    for (const { valor, rotulo } of listaBandeiras) {
      const c = bandeiras[valor];
      const valores = {
        taxaDebito: taxa(c.taxaDebito),
        taxaCredito: taxa(c.taxaCredito),
        taxaCreditoParcelado: taxa(c.taxaCreditoParcelado),
      };
      if ((c.taxaDebito.trim() !== '' && valores.taxaDebito === null)
        || (c.taxaCredito.trim() !== '' && valores.taxaCredito === null)
        || (c.taxaCreditoParcelado.trim() !== '' && valores.taxaCreditoParcelado === null)) return null;
      const dias = (texto: string) => (texto.trim() === '' ? null : Number(texto));
      const diasD = dias(c.diasDebito);
      const diasC = dias(c.diasCredito);
      if ((diasD !== null && (!Number.isInteger(diasD) || diasD < 0 || diasD > 90))
        || (diasC !== null && (!Number.isInteger(diasC) || diasC < 0 || diasC > 90))) return null;
      bandeirasSalvar.push({
        bandeira: valor, rotulo, ...valores,
        diasRecebimentoDebito: diasD, diasRecebimentoCredito: diasC,
      });
    }
    return {
      ...config, taxaDebito: td, taxaCredito: tc,
      diasRecebimentoDebito: dd, diasRecebimentoCredito: dc,
      bandeiras: bandeirasSalvar,
    };
  };

  const assinaturaDe = (v: ConfigTaxas) => JSON.stringify({
    td: v.taxaDebito, tc: v.taxaCredito,
    dd: v.diasRecebimentoDebito, dc: v.diasRecebimentoCredito,
    bandeiras: v.bandeiras,
  });

  // Salvamento automático: 700ms depois da última tecla, se mudou e está
  // válido. O recarregamento silencioso faz saldo/projeção/cartão a cair
  // refletirem a taxa nova sem apertar botão nenhum.
  useEffect(() => {
    const valores = montar();
    if (!valores) { setEstadoSalvar('invalido'); return; }
    if (assinaturaDe(valores) === assinaturaConfig) {
      setEstadoSalvar((e) => (e === 'salvando' ? e : 'parado'));
      return;
    }
    const timer = setTimeout(() => {
      setEstadoSalvar('salvando');
      ultimaSalvaRef.current = assinaturaDe(valores);
      void aoSalvar(valores).then((ok) => setEstadoSalvar(ok ? 'salvo' : 'parado'));
    }, 700);
    return () => clearTimeout(timer);
    // montar/aoSalvar leem o estado atual; deps pelos campos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taxaDebito, taxaCredito, diasDebito, diasCredito, bandeiras, listaBandeiras, assinaturaConfig]);

  const criarBandeira = () => {
    const nome = novaBandeira.trim();
    const slug = slugBandeira(nome);
    if (!nome || !slug) { setErroNova('Digite o nome da bandeira, por exemplo Cabal.'); return; }
    if (listaBandeiras.some((b) => b.valor === slug)) {
      setErroNova('Essa bandeira já está na lista.'); return;
    }
    setListaBandeiras((atual) => [...atual, { valor: slug, rotulo: nome }]);
    setBandeiras((atual) => ({
      ...atual,
      [slug]: { taxaDebito: '', taxaCredito: '', taxaCreditoParcelado: '', diasDebito: '', diasCredito: '' },
    }));
    setBandeiraAberta(slug);
    setNovaBandeira('');
    setAdicionando(false);
    setErroNova('');
  };

  return (
    <form className="fin-taxas" onSubmit={(e) => e.preventDefault()}>
      <h3 className="fin-taxas-titulo">Taxas por bandeira</h3>
      <p className="nota fin-taxas-nota">
        Toque numa bandeira para abrir e editar. Salvou sozinho, em tempo real:
        editou a taxa, os cálculos já refletem. Campo em branco usa a taxa geral abaixo.
      </p>
      <div className="fin-bandeiras-grade">
        {listaBandeiras.map(({ valor, rotulo }) => {
          const aberta = bandeiraAberta === valor;
          return (
            <div key={valor} className={`fin-bandeira-cartao${aberta ? ' aberta' : ''}`}>
              <button
                type="button" className="fin-bandeira-cabecalho"
                aria-expanded={aberta}
                onClick={() => setBandeiraAberta(aberta ? null : valor)}
              >
                <span>{rotulo}</span>
                <span className="fin-bandeira-seta" aria-hidden="true">▾</span>
              </button>
              {aberta && (
                <div className="fin-bandeira-corpo">
                  <label><span>Débito (%)</span>
                    <input inputMode="decimal" value={bandeiras[valor].taxaDebito}
                      onChange={(e) => mudarBandeira(valor, 'taxaDebito', e.target.value)} placeholder="geral" />
                  </label>
                  <label><span>Crédito à vista (%)</span>
                    <input inputMode="decimal" value={bandeiras[valor].taxaCredito}
                      onChange={(e) => mudarBandeira(valor, 'taxaCredito', e.target.value)} placeholder="geral" />
                  </label>
                  <label><span>Crédito parcelado 2x+ (%)</span>
                    <input inputMode="decimal" value={bandeiras[valor].taxaCreditoParcelado}
                      onChange={(e) => mudarBandeira(valor, 'taxaCreditoParcelado', e.target.value)} placeholder="à vista" />
                  </label>
                  <label><span>Débito cai em (dias)</span>
                    <input inputMode="numeric" value={bandeiras[valor].diasDebito}
                      onChange={(e) => mudarBandeira(valor, 'diasDebito', e.target.value)} placeholder="geral" />
                  </label>
                  <label><span>Crédito cai em (dias)</span>
                    <input inputMode="numeric" value={bandeiras[valor].diasCredito}
                      onChange={(e) => mudarBandeira(valor, 'diasCredito', e.target.value)} placeholder="geral" />
                  </label>
                  <p className="fin-bandeira-dica">Campo em branco usa a taxa geral.</p>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {adicionando ? (
        <div className="fin-nova-bandeira">
          <label><span>Nome do cartão/bandeira</span>
            <input value={novaBandeira} autoFocus placeholder="Ex.: Cabal"
              onChange={(e) => { setNovaBandeira(e.target.value); setErroNova(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); criarBandeira(); } }} />
          </label>
          <button type="button" className="botao primario pequeno" onClick={criarBandeira}>Criar</button>
          <button type="button" className="botao secundario pequeno"
            onClick={() => { setAdicionando(false); setNovaBandeira(''); setErroNova(''); }}>Cancelar</button>
          {erroNova && <small className="fin-nova-erro" role="alert">{erroNova}</small>}
        </div>
      ) : (
        <button type="button" className="botao secundario pequeno fin-adicionar-bandeira"
          onClick={() => setAdicionando(true)}>
          ＋ Adicionar cartão/bandeira
        </button>
      )}
      <h3 className="fin-taxas-titulo">Taxa geral (reserva)</h3>
      <p className="nota fin-taxas-nota">
        Vale para venda antiga sem bandeira e para campo de bandeira em branco.
      </p>
      <div className="fin-form fin-form-taxas">
        <label><span>Taxa débito (%)</span>
          <input inputMode="decimal" value={taxaDebito} onChange={(e) => setTaxaDebito(e.target.value)} placeholder="1,99" />
        </label>
        <label><span>Débito cai em (dias)</span>
          <input inputMode="numeric" value={diasDebito} onChange={(e) => setDiasDebito(e.target.value)} />
        </label>
        <label><span>Taxa crédito (%)</span>
          <input inputMode="decimal" value={taxaCredito} onChange={(e) => setTaxaCredito(e.target.value)} placeholder="3,49" />
        </label>
        <label><span>Crédito cai em (dias)</span>
          <input inputMode="numeric" value={diasCredito} onChange={(e) => setDiasCredito(e.target.value)} />
        </label>
      </div>
      <p className="nota fin-taxas-estado" role="status" aria-live="polite">
        {estadoSalvar === 'salvando' && 'Salvando…'}
        {estadoSalvar === 'salvo' && '✓ Salvo — já refletindo nos cálculos.'}
        {estadoSalvar === 'invalido' && 'Valor ainda inválido: confira a taxa em % (ex.: 1,99) ou deixe em branco. Nada foi salvo.'}
      </p>
      <p className="nota fin-form-nota">
        Vale para estimar líquido e data de queda do cartão. Lançamento com taxa gravada
        usa a taxa dele; editar a bandeira recalcula pela bandeira nova. Taxa em branco =
        ainda não configurada (o líquido aparece estimado pelo bruto).
      </p>
    </form>
  );
}

// Reexporta o tipo para o App não precisar conhecer financeiroDados.
export type { ContaFixa, ContaReceber };
