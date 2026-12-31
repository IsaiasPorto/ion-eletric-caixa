import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatarBRL,
  formatarData,
  formatarDataHora,
  formatarDataLonga,
  hojeBahia,
  nomeMes,
  parseValor,
  traduzirErro,
} from './lib/caixa';
import {
  listarFuncionariosLoja,
  listarMetas,
  listarVendasAnteriores,
  salvarVendaAnterior,
  adminsMaximosEntre,
  alterarNomeUsuario,
  resumo,
  type Categoria,
  type Eu,
  type FuncionarioLoja,
  type Meta,
  type Papel,
  type Pessoa,
  type VendaAnterior,
} from './lib/dados';
import { supabase } from './lib/supabase';
import { mesesMetaConfigurados, projecaoMetaMes, somaMetasMensais } from './lib/metas';
import { ValorBRL } from './lib/valorAnimado';
import { Carrossel } from './lib/Carrossel';
import {
  apagarAcessoDispositivo,
  decidirAcessoDispositivo,
  listarSolicitacoesDispositivo,
  podeApagarAcesso,
  type SolicitacaoDispositivo,
} from './lib/dispositivo';
import {
  diaAuditoria,
  grupoDaAcao,
  listarAuditoria,
  rotuloAcao,
  type RegistroAuditoria,
} from './lib/auditoria';
import {
  DENOMINACOES,
  ROTULOS_MOVIMENTO,
  listarMovimentosCaixaFisico,
  type MovimentoCaixaFisico,
} from './lib/caixaFisico';

import { AvatarPessoa, rotuloPapel } from './App';
import { TabelaContagemCaixaFisico } from './CaixaFisico';

// Auditoria e Configurações moram aqui para o App.tsx não virar um
// arquivo gigante; os componentes compartilhados vêm do App. Busca e
// Agrupado foram fundidos em Relatórios (fonte única de filtros/dados).
type TipoHistorico = 'todos' | 'logins' | 'lancamentos' | 'gaveta' | 'acessos' | 'alteracoes';

type ItemHistorico =
  | { fonte: 'auditoria'; quando: string; registro: RegistroAuditoria }
  | { fonte: 'gaveta'; quando: string; movimento: MovimentoCaixaFisico };

/**
 * Histórico único de Configurações (avaliação 2026-12-17, item 9):
 * auditoria (quem entrou/alterou) e movimentos da gaveta contam a mesma
 * história, então moram numa seção só, misturados por data/hora, com
 * filtro de tipo. Nenhum registro some: as duas fontes paginam juntas em
 * "Mostrar registros mais antigos". As linhas de auditoria
 * caixa_fisico_* não repetem aqui porque o movimento da gaveta é o mesmo
 * fato, com denominações e valor — a trilha completa segue no banco.
 */
function HistoricoUnico() {
  const [registros, setRegistros] = useState<RegistroAuditoria[]>([]);
  const [movimentos, setMovimentos] = useState<MovimentoCaixaFisico[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [tipo, setTipo] = useState<TipoHistorico>('todos');
  const [temMaisAuditoria, setTemMaisAuditoria] = useState(false);
  const [temMaisGaveta, setTemMaisGaveta] = useState(false);
  // Hoje nasce aberto e dias passados recolhidos; o toque do admin manda.
  const [diasAbertosManual, setDiasAbertosManual] = useState<Set<string>>(new Set());
  const [diasFechadosManual, setDiasFechadosManual] = useState<Set<string>>(new Set());
  // A seção inteira começa recolhida para não poluir Configurações.
  const [secaoAberta, setSecaoAberta] = useState(false);
  const [jaCarregou, setJaCarregou] = useState(false);
  const seqRef = useRef(0);

  const carregar = useCallback(async (maisAntigos = false) => {
    const seq = ++seqRef.current;
    setCarregando(true);
    try {
      const ultimoRegistro = registros[registros.length - 1];
      const ultimoMovimento = movimentos[movimentos.length - 1];
      const [paginaAuditoria, paginaGaveta] = await Promise.all([
        !maisAntigos || temMaisAuditoria
          ? listarAuditoria(60, maisAntigos && ultimoRegistro
            ? { ocorridoEm: ultimoRegistro.ocorridoEm, id: ultimoRegistro.id } : undefined)
          : Promise.resolve(null),
        !maisAntigos || temMaisGaveta
          ? listarMovimentosCaixaFisico(60, maisAntigos && ultimoMovimento
            ? { criadoEm: ultimoMovimento.criadoEm, id: ultimoMovimento.id } : undefined)
          : Promise.resolve(null),
      ]);
      if (seq !== seqRef.current) return;
      if (paginaAuditoria) {
        setRegistros((atuais) => (maisAntigos ? [...atuais, ...paginaAuditoria] : paginaAuditoria));
        setTemMaisAuditoria(paginaAuditoria.length === 60);
      }
      if (paginaGaveta) {
        setMovimentos((atuais) => (maisAntigos ? [...atuais, ...paginaGaveta] : paginaGaveta));
        setTemMaisGaveta(paginaGaveta.length === 60);
      }
      setErro(null);
    } catch (e) {
      if (seq !== seqRef.current) return;
      const msg = e instanceof Error ? e.message : '';
      setErro(/listar_auditoria|listar_movimentos|function|schema cache/i.test(msg)
        ? 'O histórico ainda não foi ativado no banco de dados.'
        : traduzirErro(e));
    } finally {
      if (seq === seqRef.current) setCarregando(false);
    }
  }, [movimentos, registros, temMaisAuditoria, temMaisGaveta]);

  function alternarSecao() {
    const nova = !secaoAberta;
    setSecaoAberta(nova);
    if (nova && !jaCarregou) { setJaCarregou(true); void carregar(); }
  }

  const itens: ItemHistorico[] = [
    ...registros
      .filter((r) => !r.acao.startsWith('caixa_fisico_'))
      .map((registro): ItemHistorico => ({ fonte: 'auditoria', quando: registro.ocorridoEm, registro })),
    ...movimentos.map((movimento): ItemHistorico => ({ fonte: 'gaveta', quando: movimento.criadoEm, movimento })),
  ].sort((a, b) => b.quando.localeCompare(a.quando));

  const visiveis = itens.filter((item) => {
    if (tipo === 'todos') return true;
    if (tipo === 'gaveta') return item.fonte === 'gaveta';
    return item.fonte === 'auditoria' && grupoDaAcao(item.registro.acao) === tipo;
  });

  const hoje = hojeBahia();
  const porDia = new Map<string, ItemHistorico[]>();
  for (const item of visiveis) {
    const dia = diaAuditoria(item.quando) || hoje;
    const lista = porDia.get(dia);
    if (lista) lista.push(item); else porDia.set(dia, [item]);
  }
  const gruposPorDia = Array.from(porDia.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([data, lista]) => {
      const longo = formatarDataLonga(data);
      return {
        data,
        titulo: longo.charAt(0).toUpperCase() + longo.slice(1),
        itens: lista,
        abertoInicial: data === hoje,
      };
    });

  const diaAberto = (data: string, abertoInicial: boolean) =>
    diasAbertosManual.has(data) || (abertoInicial && !diasFechadosManual.has(data));
  function alternarDia(data: string, abertoInicial: boolean) {
    const aberto = diaAberto(data, abertoInicial);
    setDiasAbertosManual((atual) => { const novo = new Set(atual); if (aberto) novo.delete(data); else novo.add(data); return novo; });
    setDiasFechadosManual((atual) => { const novo = new Set(atual); if (aberto) novo.add(data); else novo.delete(data); return novo; });
  }

  const temMais = temMaisAuditoria || temMaisGaveta;
  const vazio = registros.length === 0 && movimentos.length === 0;

  return (
    <section className="cartao config-cartao largo-config secao-recolhivel" aria-labelledby="titulo-historico">
      <button type="button" className="secao-recolhivel-cabecalho" aria-expanded={secaoAberta} onClick={alternarSecao}>
        <span>
          <strong id="titulo-historico">Histórico da loja</strong>
          <small>Quem entrou, quem salvou ou alterou algo e cada movimento da gaveta, com data e hora da Bahia. Somente o administrador vê esta lista.</small>
        </span>
        <span className="auditoria-dia-acao">{secaoAberta ? 'Recolher' : 'Expandir'}</span>
      </button>
      {secaoAberta && (<div className="secao-recolhivel-corpo">
      <p className="subtitulo">Os registros começam a partir da ativação da auditoria; o que aconteceu antes não é reconstruído.</p>
      <div className="auditoria-controles">
        <Carrossel dependencia={tipo} className="segmentado" ariaLabel="Filtrar histórico">
          {([
            ['todos', 'Tudo'],
            ['logins', 'Logins'],
            ['lancamentos', 'Lançamentos'],
            ['gaveta', 'Gaveta'],
            ['acessos', 'Acessos'],
            ['alteracoes', 'Alterações'],
          ] as [TipoHistorico, string][]).map(([valor, rotulo]) => (
            <button key={valor} type="button" aria-pressed={tipo === valor}
              className={tipo === valor ? 'ativo' : ''} onClick={() => setTipo(valor)}>
              {rotulo}
            </button>
          ))}
        </Carrossel>
        <button type="button" className="botao secundario pequeno" disabled={carregando}
          onClick={() => void carregar()}>
          {carregando ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>
      {erro && <p className="aviso erro" role="alert">{erro}</p>}
      {carregando && vazio ? (
        <div className="esqueleto-linhas" role="status" aria-label="Carregando histórico"><span /><span /><span /></div>
      ) : visiveis.length ? (
        <div key={tipo} className={`lista-auditoria troca-conteudo${carregando ? ' conteudo-atualizando' : ''}`} aria-busy={carregando}>
          {gruposPorDia.map((grupoDia) => {
            const aberto = diaAberto(grupoDia.data, grupoDia.abertoInicial);
            const qtd = grupoDia.itens.length;
            return (
              <section key={grupoDia.data} className="auditoria-dia">
                <button
                  type="button"
                  className="auditoria-dia-cabecalho"
                  aria-expanded={aberto}
                  onClick={() => alternarDia(grupoDia.data, grupoDia.abertoInicial)}
                >
                  <span className="no-seta" aria-hidden="true">{'▸'}</span>
                  <span><strong>{grupoDia.abertoInicial ? `Hoje · ${grupoDia.titulo}` : grupoDia.titulo}</strong><small>{qtd} registro{qtd === 1 ? '' : 's'}{tipo === 'todos' ? '' : ' neste filtro'}</small></span>
                  <span className="auditoria-dia-acao">{aberto ? 'Recolher' : 'Expandir'}</span>
                </button>
                {aberto && (
                  <div className="auditoria-dia-registros">
                    {grupoDia.itens.map((item) => item.fonte === 'auditoria' ? (
                      <article key={`auditoria-${item.registro.id}`} className="auditoria-linha">
                        <AvatarPessoa rotulo={item.registro.atorNome} pequeno />
                        <div className="auditoria-texto">
                          <p><strong>{item.registro.atorNome}</strong> <span className="etiqueta papel-pendente">{rotuloAcao(item.registro.acao)}</span></p>
                          <p className="auditoria-resumo">{item.registro.resumo}</p>
                          <small>{formatarDataHora(item.registro.ocorridoEm)} · horário da Bahia{item.registro.atorTipo === 'dispositivo' ? ' · aparelho sem PIN' : item.registro.atorTipo === 'email' ? ' · conta com e-mail' : ''}</small>
                        </div>
                      </article>
                    ) : (
                      <MovimentoGavetaHistorico key={`gaveta-${item.movimento.id}`} movimento={item.movimento} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <p className="nota">{tipo === 'todos'
          ? 'Nenhum registro ainda. Entradas, alterações e movimentos da gaveta passam a aparecer aqui.'
          : 'Nada neste filtro nos registros carregados.'}</p>
      )}
      {temMais && (
        <div className="acoes">
          <button type="button" className="botao secundario pequeno" disabled={carregando}
            onClick={() => void carregar(true)}>
            {carregando ? 'Carregando…' : 'Mostrar registros mais antigos'}
          </button>
        </div>
      )}
      </div>)}
    </section>
  );
}

/** Movimento da gaveta dentro do histórico único, com a tabelinha de denominações. */
function MovimentoGavetaHistorico({ movimento: m }: { movimento: MovimentoCaixaFisico }) {
  const itens = DENOMINACOES
    .map((d) => {
      const quantidade = m.denominacoes[String(d.centavos)] ?? 0;
      return { rotulo: d.rotulo, tipo: d.tipo, quantidade, subtotal: (d.centavos * quantidade) / 100 };
    })
    .filter((item) => item.quantidade !== 0);
  const totalNotas = itens.filter((i) => i.tipo === 'nota').reduce((soma, i) => soma + i.subtotal, 0);
  const totalMoedas = itens.filter((i) => i.tipo === 'moeda').reduce((soma, i) => soma + i.subtotal, 0);
  const motivo = m.tipo === 'ajuste' ? m.resumo.match(/ — (.+)\.$/)?.[1] : null;
  return (
    <article className="movimento-gaveta">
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
}

export function Configuracoes({ eu, categorias, pessoas, metas, vendasAnteriores, ano, mes, avisar, recarregar, recarregarEu }: { eu: Eu; categorias: Categoria[]; pessoas: Pessoa[]; metas: Meta[]; vendasAnteriores: VendaAnterior[]; ano: number; mes: number; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void>; recarregarEu: () => Promise<void> }) {
  const admin = eu.papel === 'admin';
  const [nome, setNome] = useState(eu.nome);
  useEffect(() => { setNome(eu.nome); }, [eu.nome]);
  // Metas por mês, inclusive meses futuros: em dezembro já abre no ano
  // seguinte para deixar janeiro configurado antes da virada.
  const [anoMetas, setAnoMetas] = useState(mes === 12 ? ano + 1 : ano);
  const [metasAnoLista, setMetasAnoLista] = useState<Meta[]>([]);
  const [valoresMetas, setValoresMetas] = useState<Record<number, string>>({});
  const [carregandoMetasAno, setCarregandoMetasAno] = useState(false);
  const [referenciaAnterior, setReferenciaAnterior] = useState(`${ano}-${String(mes).padStart(2, '0')}`);
  const [valorAnterior, setValorAnterior] = useState('');
  const [listaAnteriores, setListaAnteriores] = useState<VendaAnterior[]>(vendasAnteriores);
  const anteriorSujoRef = useRef(false);
  const [novaCategoria, setNovaCategoria] = useState('');
  const [funcionariosLoja, setFuncionariosLoja] = useState<FuncionarioLoja[]>([]);
  const [novoFuncionario, setNovoFuncionario] = useState('');
  const [pendente, setPendente] = useState<string | null>(null);
  const [solicitacoes, setSolicitacoes] = useState<SolicitacaoDispositivo[]>([]);
  // Quem é o administrador máximo, segundo o banco (por id, sem e-mail
  // no código). Se a consulta falhar, fica vazio e a trava do banco vale.
  const [idsAdminMaximo, setIdsAdminMaximo] = useState<Set<string>>(
    () => new Set(eu.adminMaximo ? [eu.id] : []));
  const [erroSolicitacoes, setErroSolicitacoes] = useState<string | null>(null);
  const metasEditadasRef = useRef<Set<number>>(new Set());
  const carregarSolicitacoes = useCallback(async () => {
    if (!admin) return;
    try { setSolicitacoes(await listarSolicitacoesDispositivo()); setErroSolicitacoes(null); }
    catch (e) { setErroSolicitacoes(traduzirErro(e)); }
  }, [admin]);
  const idsContasEmail = pessoas.filter((p) => p.email.includes('@')).map((p) => p.id).join(',');
  useEffect(() => {
    let ativo = true;
    // Aparelho sem PIN consulta como anon, sem execute na RPC: nem chama.
    if (!admin || eu.tipoAcesso !== 'email' || !idsContasEmail) {
      setIdsAdminMaximo(new Set(eu.adminMaximo ? [eu.id] : []));
      return;
    }
    adminsMaximosEntre(idsContasEmail.split(','))
      .then((ids) => { if (ativo) setIdsAdminMaximo(ids); })
      .catch(() => { if (ativo) setIdsAdminMaximo(new Set(eu.adminMaximo ? [eu.id] : [])); });
    return () => { ativo = false; };
  }, [admin, eu.tipoAcesso, eu.adminMaximo, eu.id, idsContasEmail]);

  useEffect(() => {
    if (!admin) return;
    let ativo = true;
    listarFuncionariosLoja()
      .then((lista) => { if (ativo) setFuncionariosLoja(lista); })
      .catch((e) => { if (ativo) avisar(traduzirErro(e), true); });
    return () => { ativo = false; };
  }, [admin, avisar]);

  useEffect(() => {
    void carregarSolicitacoes();
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') void carregarSolicitacoes(); }, 30000);
    return () => window.clearInterval(id);
  }, [carregarSolicitacoes]);

  useEffect(() => {
    let ativo = true;
    if (anoMetas === ano) { setMetasAnoLista(metas); return; }
    setCarregandoMetasAno(true);
    listarMetas(anoMetas)
      .then((lista) => { if (ativo) setMetasAnoLista(lista); })
      .catch((e) => { if (ativo) avisar(traduzirErro(e), true); })
      .finally(() => { if (ativo) setCarregandoMetasAno(false); });
    return () => { ativo = false; };
  }, [ano, anoMetas, avisar, metas]);

  useEffect(() => {
    setValoresMetas((anteriores) => {
      const proximos: Record<number, string> = {};
      for (let m = 1; m <= 12; m += 1) {
        if (metasEditadasRef.current.has(m) && anteriores[m] !== undefined) {
          proximos[m] = anteriores[m];
        } else {
          const existente = metasAnoLista.find((x) => x.ano === anoMetas && x.mes === m);
          proximos[m] = existente ? String(existente.valor).replace('.', ',') : '';
        }
      }
      return proximos;
    });
  }, [anoMetas, metasAnoLista]);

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

  async function recarregarMetasAno() {
    if (anoMetas !== ano) {
      const lista = await listarMetas(anoMetas).catch(() => metasAnoLista);
      setMetasAnoLista(lista);
    }
    await recarregar();
  }

  async function salvarMetasAno() {
    const preenchidas: { mes: number; valor: number }[] = [];
    const apagar: number[] = [];
    for (let m = 1; m <= 12; m += 1) {
      const texto = (valoresMetas[m] ?? '').trim();
      if (!texto) {
        if (metasAnoLista.some((x) => x.ano === anoMetas && x.mes === m)) apagar.push(m);
        continue;
      }
      const valor = parseValor(texto);
      if (!valor || valor <= 0) return avisar(`Meta de ${nomeMes(m)}: informe um valor maior que zero ou deixe em branco.`, true);
      preenchidas.push({ mes: m, valor });
    }
    setPendente('metas-ano');
    try {
      if (preenchidas.length) {
        const { error } = await supabase.from('metas').upsert(
          preenchidas.map(({ mes: m, valor }) => ({
            ano: anoMetas, mes: m, valor,
            atualizado_por: eu.id, atualizado_em: new Date().toISOString(),
          })),
          { onConflict: 'ano,mes' },
        );
        if (error) throw error;
      }
      if (apagar.length) {
        const { error } = await supabase.from('metas').delete().eq('ano', anoMetas).in('mes', apagar);
        if (error) throw error;
      }
      metasEditadasRef.current.clear();
      await recarregarMetasAno();
      avisar(`Metas de ${anoMetas} salvas. Diária e semanal projetadas da meta de cada mês; anual é a soma dos 12 meses.`);
    } catch (e) {
      avisar(traduzirErro(e), true);
    } finally {
      setPendente(null);
    }
  }

  async function excluirMetaAnualAntiga() {
    if (!window.confirm(`Excluir a meta anual antiga de ${anoMetas}? As metas mensais não são apagadas.`)) return;
    setPendente('meta-anual-antiga');
    try {
      const { error } = await supabase.from('metas').delete().eq('ano', anoMetas).eq('mes', 0);
      if (error) throw error;
      await recarregarMetasAno();
      avisar('Meta anual antiga excluída.');
    } catch (e) {
      avisar(traduzirErro(e), true);
    } finally {
      setPendente(null);
    }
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

  async function decidir(sol: SolicitacaoDispositivo, acao: 'aprovar' | 'recusar' | 'revogar' | 'reativar' | 'renovar', papel: Papel | null = null) {
    const texto = acao === 'aprovar' ? `Aprovar ${sol.nome} (código ${sol.codigoConferencia}) como ${papel === 'admin' ? 'administrador' : 'funcionário'} neste aparelho por 1 mês?`
      : acao === 'recusar' ? `Recusar a solicitação de ${sol.nome}?`
      : acao === 'revogar' ? `Revogar o acesso de ${sol.nome} neste aparelho?`
      : acao === 'renovar' ? `Renovar o acesso de ${sol.nome} neste aparelho por mais 1 mês, mantendo o mesmo perfil?`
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
        <p className="subtitulo">Confira o código mostrado no aparelho da pessoa antes de aprovar. A aprovação vale por <strong>1 mês</strong>. Nos últimos 7 dias, renove aqui sem interromper o aparelho; depois do vencimento, a pessoa solicita de novo e você aprova outra vez. Revogue se o aparelho for perdido ou trocado. Autorização revogada, recusada ou expirada pode ser apagada da lista; os lançamentos da pessoa permanecem.</p>
        <div className="acoes"><button type="button" className="botao secundario pequeno" onClick={() => void carregarSolicitacoes()}>Atualizar solicitações</button></div>
        {erroSolicitacoes && <p className="aviso erro" role="alert">Não foi possível carregar as solicitações: {erroSolicitacoes}</p>}
        <div className="solicitacoes">{solicitacoes.length ? solicitacoes.map((sol) => <article key={sol.id} className="solicitacao-linha">
          <div><strong>{sol.nome}</strong><small>código {sol.codigoConferencia} · solicitado em {sol.solicitadoEm ? formatarDataHora(sol.solicitadoEm) : '—'}{sol.expiraEm && sol.status === 'pendente' ? ` · solicitação expira em ${formatarDataHora(sol.expiraEm)}` : ''}{sol.status === 'aprovado' && sol.sessaoExpiraEm ? ` · autorização válida até ${formatarDataHora(sol.sessaoExpiraEm)}` : ''}{sol.status === 'expirado' && sol.sessaoExpiraEm ? ` · autorização venceu em ${formatarDataHora(sol.sessaoExpiraEm)}` : ''}{sol.ultimoUsoEm ? ` · último uso em ${formatarDataHora(sol.ultimoUsoEm)}` : ''}{sol.nomeAlteradoEm ? ' · já usou a alteração própria de nome' : ''}</small></div>
          <span className={`etiqueta ${sol.status === 'aprovado' ? 'papel-funcionario' : 'papel-pendente'}`}>{sol.status === 'aprovado' ? rotuloPapel(sol.papel) : sol.status}</span>
          <div className="acoes">
            {sol.status === 'pendente' && <><button className="botao primario pequeno" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'aprovar', 'funcionario')}>Aprovar funcionário</button><button className="botao secundario pequeno" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'aprovar', 'admin')}>Aprovar chefe</button><button className="botao fantasma pequeno perigo-texto" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'recusar')}>Recusar</button></>}
            {(sol.status === 'aprovado' || sol.status === 'pendente') && <button className="botao secundario pequeno" disabled={pendente === `nome-${sol.id}`} onClick={() => void alterarNomeAdmin(sol.id, sol.nome, 'dispositivo')}>Alterar nome</button>}
            {sol.status === 'aprovado' && sol.sessaoExpiraEm && (() => { const dias = Math.ceil((Date.parse(sol.sessaoExpiraEm) - Date.now()) / 86_400_000); return dias <= 7 && dias > 0 ? <><span className="etiqueta papel-pendente">vence em {dias} dia{dias === 1 ? '' : 's'}</span><button className="botao primario pequeno" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'renovar')}>Renovar por 1 mês</button></> : null; })()}
            {sol.status === 'aprovado' && <button className="botao fantasma pequeno perigo-texto" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'revogar')}>Revogar aparelho</button>}
            {(sol.status === 'revogado' || sol.status === 'recusado') && <button className="botao secundario pequeno" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void decidir(sol, 'reativar', sol.papel ?? 'funcionario')}>Reativar por 1 mês</button>}
            {sol.status === 'expirado' && <span className="nota">Aguardando nova solicitação da pessoa</span>}
            {podeApagarAcesso(sol.status) && <button className="botao fantasma pequeno perigo-texto" disabled={pendente === `dispositivo-${sol.id}`} onClick={() => void apagarSolicitacao(sol)}>Apagar</button>}
          </div>
        </article>) : <p className="nota">Nenhuma solicitação de aparelho ainda.</p>}</div>
      </section>

      <HistoricoUnico />

      <section className="cartao config-cartao largo-config">
        <h2>Contas com e-mail</h2>
        <p className="subtitulo">Quem cria conta com e-mail/senha fica aguardando aqui, sem confirmar link nenhum: aprove como Funcionário ou Administrador para liberar. Ninguém sem liberação vê os valores.</p>
        <div className="lista-usuarios">{pessoas.filter((p) => p.email.includes('@')).map((p) => <article key={p.id} className="usuario-linha"><div><strong>{p.nome}{p.id === eu.id ? ' (você)' : ''}</strong><small>{p.email} · cadastro em {formatarData(p.criadoEm.slice(0, 10))}{p.nomeAlteradoEm ? ' · já usou a alteração própria de nome' : ''}</small></div><span className={`etiqueta papel-${p.papel ?? 'pendente'}`}>{idsAdminMaximo.has(p.id) ? 'Administrador máximo' : rotuloPapel(p.papel)}</span><div className="acoes">
          {!(idsAdminMaximo.has(p.id) && p.id !== eu.id) && <button className="botao secundario pequeno" disabled={pendente === `nome-${p.id}`} onClick={() => void alterarNomeAdmin(p.id, p.nome, 'email')}>Alterar nome</button>}
          {idsAdminMaximo.has(p.id)
            ? <span className="nota">Conta da loja: acesso protegido, não pode ser removido, rebaixado nem ter o nome alterado por outra pessoa.</span>
            : <>
              {p.papel !== 'funcionario' && <button className="botao secundario pequeno" disabled={pendente === `papel-${p.id}`} onClick={() => void definirPapel(p, 'funcionario')}>Funcionário</button>}
              {p.papel !== 'admin' && <button className="botao secundario pequeno" disabled={pendente === `papel-${p.id}`} onClick={() => void definirPapel(p, 'admin')}>Administrador</button>}
              {p.papel && <button className="botao fantasma pequeno perigo-texto" disabled={pendente === `papel-${p.id}`} onClick={() => void definirPapel(p, null)}>Remover acesso</button>}
            </>}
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

      <section className="cartao config-cartao largo-config metas-card">
        <h2>Metas mensais e projeção</h2>
        <p className="subtitulo">Configure a meta de cada mês, inclusive meses futuros como janeiro do ano que vem. A <strong>meta diária</strong> é a meta do mês dividida pelos dias de funcionamento (segunda a sábado), a <strong>semanal</strong> soma as metas diárias da semana da loja, a <strong>mensal</strong> é o valor do mês e a <strong>anual</strong> é a soma dos 12 meses. Tudo sobre as <strong>entradas brutas</strong>, sem descontar saídas.</p>
        <div className="metas-ano-seletor">
          <label>Ano das metas
            <select value={anoMetas} onChange={(e) => { metasEditadasRef.current.clear(); setAnoMetas(Number(e.target.value)); }} aria-label="Ano das metas">
              {Array.from(new Set([ano - 1, ano, ano + 1, ano + 2, anoMetas])).sort((a, b) => a - b).map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          {carregandoMetasAno && <span className="nota">Carregando metas de {anoMetas}…</span>}
        </div>
        <div className="metas-meses">
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
            const texto = valoresMetas[m] ?? '';
            const valor = parseValor(texto);
            const projecao = valor && valor > 0 ? projecaoMetaMes(valor, anoMetas, m) : null;
            return (
              <label key={m} className="meta-mes-tile">
                <span>{nomeMes(m)} de {anoMetas}</span>
                <input inputMode="decimal" placeholder="Meta do mês (R$)" value={texto}
                  aria-label={`Meta de ${nomeMes(m)} de ${anoMetas}`}
                  onChange={(e) => { metasEditadasRef.current.add(m); setValoresMetas((v) => ({ ...v, [m]: e.target.value })); }} />
                <small>{projecao
                  ? <>Dia <strong>{formatarBRL(projecao.diaria)}</strong> · Semana cheia <strong>{formatarBRL(projecao.semanal)}</strong> · {projecao.diasFuncionamento} dias de funcionamento</>
                  : 'Sem meta neste mês'}</small>
              </label>
            );
          })}
        </div>
        <div className="acoes metas-acoes">
          <button className="botao primario" disabled={pendente === 'metas-ano' || carregandoMetasAno} onClick={() => void salvarMetasAno()}>
            {pendente === 'metas-ano' ? 'Salvando…' : `Salvar metas de ${anoMetas}`}
          </button>
          <span className="nota">Mês em branco fica sem meta; apagar o valor e salvar remove a meta daquele mês.</span>
        </div>
        {(() => {
          const configurados = mesesMetaConfigurados(metasAnoLista, anoMetas);
          const soma = somaMetasMensais(metasAnoLista, anoMetas);
          const anualAntiga = metasAnoLista.find((m) => m.ano === anoMetas && m.mes === 0);
          return (
            <div className="metas-resumo">
              <p><span>Meses configurados em {anoMetas}</span><strong>{configurados} de 12</strong></p>
              <p><span>{configurados === 12 ? `Meta anual de ${anoMetas} (soma dos 12 meses)` : `Soma dos meses configurados de ${anoMetas}`}</span><strong>{formatarBRL(soma)}</strong></p>
              {configurados < 12 && <p><span>Meta anual completa</span><strong>faltam {12 - configurados} {12 - configurados === 1 ? 'mês' : 'meses'}</strong></p>}
              {anualAntiga && (
                <p>
                  <span>Meta anual antiga de {anoMetas} (vale só enquanto os 12 meses não estiverem configurados)</span>
                  <strong>{formatarBRL(anualAntiga.valor)}</strong>
                  <button className="botao fantasma pequeno perigo-texto" disabled={pendente === 'meta-anual-antiga'} onClick={() => void excluirMetaAnualAntiga()}>Excluir</button>
                </p>
              )}
            </div>
          );
        })()}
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

      <section className="cartao config-cartao">
        <h2>Funcionários da loja</h2>
        <p className="subtitulo">Estes nomes aparecem no seletor “Quem está vendendo” do Novo lançamento quando a conta do PC da loja está logada. O lançamento fica registrado no nome escolhido.</p>
        <form className="campo-com-botao" onSubmit={(e) => { e.preventDefault(); const nomeFunc = novoFuncionario.trim(); if (!nomeFunc) return; void acao('funcionario-novo', () => supabase.from('funcionarios_loja').insert({ nome: nomeFunc, ordem: Math.max(0, ...funcionariosLoja.map((f) => f.ordem)) + 1 }), 'Funcionário adicionado.').then(async () => { setNovoFuncionario(''); setFuncionariosLoja(await listarFuncionariosLoja().catch(() => funcionariosLoja)); }); }}>
          <input maxLength={60} placeholder="Nome do funcionário" value={novoFuncionario} onChange={(e) => setNovoFuncionario(e.target.value)} />
          <button className="botao primario">Adicionar</button>
        </form>
        <div className="lista-categorias">{funcionariosLoja.length ? funcionariosLoja.map((f) => (
          <div key={f.id} className="categoria-linha">
            <span className={f.ativo ? '' : 'inativa'}>{f.nome}</span>
            <span className="acoes">
              <button className="botao fantasma pequeno" onClick={() => void acao(`funcionario-${f.id}`, () => supabase.from('funcionarios_loja').update({ ativo: !f.ativo }).eq('id', f.id), f.ativo ? 'Funcionário desativado.' : 'Funcionário ativado.').then(async () => setFuncionariosLoja(await listarFuncionariosLoja().catch(() => funcionariosLoja)))}>{f.ativo ? 'Desativar' : 'Ativar'}</button>
              <button className="botao fantasma pequeno perigo-texto" onClick={() => { if (window.confirm(`Excluir ${f.nome} da lista de funcionários? Lançamentos já feitos mantêm o nome.`)) void acao(`funcionario-excluir-${f.id}`, () => supabase.from('funcionarios_loja').delete().eq('id', f.id), 'Funcionário excluído.').then(async () => setFuncionariosLoja(await listarFuncionariosLoja().catch(() => funcionariosLoja))); }}>Excluir</button>
            </span>
          </div>
        )) : <p className="nota">Nenhum funcionário cadastrado ainda.</p>}</div>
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
