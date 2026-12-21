import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  formatarBRL,
  formatarData,
  hojeBahia,
  inicioMes,
  fimMes,
  nomeMes,
  parseValor,
  partesData,
  somar,
  traduzirErro,
} from './lib/caixa';
import { resumo } from './lib/dados';
import { supabase } from './lib/supabase';
import { MontadorPdf } from './MontadorPdf';
import {
  ROTULO_STATUS,
  agruparBoletos,
  atualizarBoleto,
  criarBoletoParcelado,
  gerarParcelas,
  somarMesesPreservandoDia,
  validarParcelas,
  definirPagamentoBoleto,
  excluirBoleto,
  listarBoletos,
  previsaoBoletos,
  resumirBoletos,
  statusBoleto,
  textoPrazo,
  validarBoleto,
  type Boleto,
  type StatusBoleto,
} from './lib/boletos';

type Filtro = 'todos' | StatusBoleto;

const FILTROS: { valor: Filtro; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'atrasado', rotulo: 'Atrasados' },
  { valor: 'vencendo', rotulo: 'Vencendo' },
  { valor: 'em_dia', rotulo: 'Em dia' },
  { valor: 'pago', rotulo: 'Pagos' },
];

interface Formulario {
  material: string;
  fornecedor: string;
  categoria: string;
  valor: string;
  parcelas: number;
  primeiroVencimento: string;
  ultimoVencimento: string;
  observacao: string;
  pago: boolean;
  pagoEm: string;
}

const formularioVazio = (): Formulario => ({
  material: '', fornecedor: '', categoria: '', valor: '', parcelas: 1,
  primeiroVencimento: hojeBahia(), ultimoVencimento: hojeBahia(),
  observacao: '', pago: false, pagoEm: hojeBahia(),
});

export function AreaAdministrador({ avisar, abrirRelatorios, nomeCategoria, nomePessoa }: {
  avisar: (t: string, erro?: boolean) => void;
  abrirRelatorios: () => void;
  nomeCategoria: (id: string) => string;
  nomePessoa: (id: string | null) => string;
}) {
  const hoje = hojeBahia();
  const [boletos, setBoletos] = useState<Boleto[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [busca, setBusca] = useState('');
  const [form, setForm] = useState<Formulario>(formularioVazio);
  const [editando, setEditando] = useState<Boleto | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [pendente, setPendente] = useState<string | null>(null);
  const [cadastroMobileAberto, setCadastroMobileAberto] = useState(false);
  const [mesResumo, setMesResumo] = useState<{ entradas: number; saidas: number; saldo: number } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const seqRef = useRef(0);

  const carregar = useCallback(async (silencioso = false) => {
    const seq = ++seqRef.current;
    if (!silencioso) setCarregando(true);
    try {
      const lista = await listarBoletos();
      if (seq !== seqRef.current) return;
      setBoletos(lista);
      setErro(null);
    } catch (e) {
      if (seq !== seqRef.current) return;
      setErro(traduzirErro(e));
    } finally {
      if (seq === seqRef.current) setCarregando(false);
    }
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);

  // Resumo rápido do mês (só um cartão; o detalhe fica em Relatórios).
  useEffect(() => {
    let ativo = true;
    resumo({ inicio: inicioMes(hoje), fim: fimMes(hoje) }, 'total')
      .then((linhas) => { if (ativo) setMesResumo(somar(linhas)); })
      .catch(() => { /* cartão opcional: sem ele, a área continua */ });
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const canal = supabase.channel(`boletos-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'boletos' }, () => void carregar(true))
      .subscribe();
    return () => { void supabase.removeChannel(canal); };
  }, [carregar]);

  const resumoB = useMemo(() => resumirBoletos(boletos, hoje), [boletos, hoje]);
  const grupos = useMemo(() => agruparBoletos(boletos), [boletos]);
  const previsao = useMemo(() => previsaoBoletos(boletos, hoje), [boletos, hoje]);
  const categoriasSugeridas = useMemo(
    () => [...new Set(boletos.map((b) => b.categoria.trim()).filter(Boolean))].sort(),
    [boletos],
  );
  const fornecedoresSugeridos = useMemo(
    () => [...new Set(boletos.map((b) => b.fornecedor.trim()).filter(Boolean))].sort(),
    [boletos],
  );

  const visiveis = boletos.filter((b) => {
    if (filtro !== 'todos' && statusBoleto(b, hoje) !== filtro) return false;
    const texto = busca.trim().toLowerCase();
    if (!texto) return true;
    return [b.nome, b.material, b.fornecedor, b.categoria, b.observacao]
      .some((campo) => campo.toLowerCase().includes(texto));
  });

  function limparFormulario() {
    setForm(formularioVazio());
    setEditando(null);
  }

  function editar(b: Boleto) {
    setEditando(b);
    setForm({
      material: b.material || b.nome,
      fornecedor: b.fornecedor,
      categoria: b.categoria,
      valor: String(b.valor).replace('.', ','),
      parcelas: 1,
      primeiroVencimento: b.vencimento,
      ultimoVencimento: b.vencimento,
      observacao: b.observacao,
      pago: Boolean(b.pago_em),
      pagoEm: b.pago_em ?? hoje,
    });
    setCadastroMobileAberto(true);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const valor = parseValor(form.valor);
    if (editando) {
      const rascunho = {
        nome: form.material,
        material: form.material,
        fornecedor: form.fornecedor,
        categoria: form.categoria,
        valor,
        vencimento: form.primeiroVencimento,
        pagoEm: form.pago ? form.pagoEm : null,
        observacao: form.observacao,
        grupoId: editando.grupo_id,
        parcelaNumero: editando.parcela_numero,
        parcelaTotal: editando.parcela_total,
      };
      const problema = validarBoleto(rascunho);
      if (problema) return avisar(problema, true);
      setSalvando(true);
      try {
        await atualizarBoleto(editando.id, rascunho, editando.versao ?? null);
        avisar(editando.parcela_total
          ? `Parcela ${editando.parcela_numero}/${editando.parcela_total} atualizada.`
          : 'Boleto atualizado.');
        limparFormulario();
        await carregar(true);
      } catch (err) {
        avisar(traduzirErro(err), true);
      } finally {
        setSalvando(false);
      }
      return;
    }
    const problemaParcelas = validarParcelas(form.parcelas, form.primeiroVencimento, form.ultimoVencimento);
    if (problemaParcelas) return avisar(problemaParcelas, true);
    const rascunho = {
      nome: form.material,
      material: form.material,
      fornecedor: form.fornecedor,
      categoria: form.categoria,
      valor,
      vencimento: form.primeiroVencimento,
      pagoEm: form.parcelas === 1 && form.pago ? form.pagoEm : null,
      observacao: form.observacao,
    };
    const problema = validarBoleto(rascunho);
    if (problema) return avisar(problema, true);
    setSalvando(true);
    try {
      const parcelas = gerarParcelas(
        valor as number, form.parcelas, form.primeiroVencimento, form.ultimoVencimento,
      );
      await criarBoletoParcelado(rascunho, parcelas);
      avisar(form.parcelas > 1
        ? `${form.parcelas} parcelas cadastradas, de ${parcelas[0].numero}/${form.parcelas} a ${form.parcelas}/${form.parcelas}.`
        : 'Boleto cadastrado.');
      limparFormulario();
      await carregar(true);
    } catch (err) {
      avisar(traduzirErro(err), true);
    } finally {
      setSalvando(false);
    }
  }

  // Ao mudar parcelas ou primeiro vencimento, sugere o último vencimento
  // mensal; ele pode ajustar a data final na mão depois.
  function mudarParcelas(parcelas: number, primeiroVencimento: string) {
    const qtd = Math.max(1, Math.min(60, Math.floor(parcelas) || 1));
    setForm((atual) => ({
      ...atual,
      parcelas: qtd,
      primeiroVencimento,
      ultimoVencimento: somarMesesPreservandoDia(primeiroVencimento, qtd - 1),
    }));
  }

  async function alternarPagamento(b: Boleto) {
    setPendente(b.id);
    try {
      if (b.pago_em) {
        if (!window.confirm(`Reabrir o boleto "${b.nome}"? Ele volta para a pagar.`)) return;
        await definirPagamentoBoleto(b.id, null, b.versao ?? null);
        avisar('Boleto reaberto: voltou para a pagar.');
      } else {
        await definirPagamentoBoleto(b.id, hoje, b.versao ?? null);
        avisar(`Boleto "${b.nome}" marcado como pago hoje.`);
      }
      await carregar(true);
    } catch (err) {
      avisar(traduzirErro(err), true);
    } finally {
      setPendente(null);
    }
  }

  async function excluir(b: Boleto) {
    if (!window.confirm(`Excluir o boleto "${b.nome}" de ${formatarBRL(b.valor)}? Isso não apaga lançamentos do caixa.`)) return;
    setPendente(b.id);
    try {
      await excluirBoleto(b.id, b.versao ?? null);
      if (editando?.id === b.id) limparFormulario();
      avisar('Boleto excluído.');
      await carregar(true);
    } catch (err) {
      avisar(traduzirErro(err), true);
    } finally {
      setPendente(null);
    }
  }

  const totalGrafico = resumoB.totalPago + resumoB.totalAPagar;
  const pctPago = totalGrafico > 0 ? (resumoB.totalPago / totalGrafico) * 100 : 0;
  const maiorGrupo = Math.max(1, ...grupos.map((g) => g.total));
  const maiorPrevisao = Math.max(1, ...previsao.map((p) => p.valor));
  const { mes } = partesData(hoje);

  return (
    <section className="area-admin">
      <div className="area-admin-cabecalho">
        <h1><em>Área do Administrador</em></h1>
        <p>Somente as contas máximas · boletos, avisos e resumo da loja</p>
      </div>

      {erro && (
        <div className="aviso erro" role="alert">
          Não foi possível carregar os boletos: {erro}{' '}
          <button onClick={() => void carregar()}>Tentar de novo</button>
        </div>
      )}


      <section className="boletos-status-topo" aria-label="Situação dos boletos agora">
        <div className="boletos-status-cabecalho">
          <p>
            Total a pagar <strong>{formatarBRL(resumoB.totalAPagar)}</strong> · {resumoB.qtdAPagar} em aberto
            {resumoB.proximoVencimento && (
              <> · próximo: {resumoB.proximoVencimento.nome} {formatarBRL(resumoB.proximoVencimento.valor)} ({textoPrazo(resumoB.proximoVencimento, hoje)})</>
            )}
            {' '}· toque num cartão para filtrar a tabela
          </p>
        </div>
        <div className="boletos-kpis">
          <button type="button" className={`boletos-kpi atrasado${filtro === 'atrasado' ? ' selecionado' : ''}`}
            aria-pressed={filtro === 'atrasado'} onClick={() => { setFiltro('atrasado'); document.getElementById('boletos-lista')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
            <span><i className="boletos-cor atrasado" /> Atrasado</span>
            <strong>{formatarBRL(resumoB.totalAtrasado)}</strong>
            <small>{resumoB.qtdAtrasada} boleto{resumoB.qtdAtrasada === 1 ? '' : 's'}</small>
          </button>
          <button type="button" className={`boletos-kpi vencendo${filtro === 'vencendo' ? ' selecionado' : ''}`}
            aria-pressed={filtro === 'vencendo'} onClick={() => { setFiltro('vencendo'); document.getElementById('boletos-lista')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
            <span><i className="boletos-cor vencendo" /> Vencendo em até 3 dias</span>
            <strong>{formatarBRL(resumoB.totalVencendo)}</strong>
            <small>{resumoB.qtdVencendo} boleto{resumoB.qtdVencendo === 1 ? '' : 's'}</small>
          </button>
          <button type="button" className={`boletos-kpi em-dia${filtro === 'em_dia' ? ' selecionado' : ''}`}
            aria-pressed={filtro === 'em_dia'} onClick={() => { setFiltro('em_dia'); document.getElementById('boletos-lista')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
            <span><i className="boletos-cor em_dia" /> Em dia</span>
            <strong>{formatarBRL(resumoB.totalEmDia)}</strong>
            <small>{resumoB.qtdEmDia} boleto{resumoB.qtdEmDia === 1 ? '' : 's'} a pagar</small>
          </button>
          <button type="button" className={`boletos-kpi pago${filtro === 'pago' ? ' selecionado' : ''}`}
            aria-pressed={filtro === 'pago'} onClick={() => { setFiltro('pago'); document.getElementById('boletos-lista')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
            <span><i className="boletos-cor pago" /> Pago</span>
            <strong>{formatarBRL(resumoB.totalPago)}</strong>
            <small>{resumoB.qtdPaga} boleto{resumoB.qtdPaga === 1 ? '' : 's'} pago{resumoB.qtdPaga === 1 ? '' : 's'}</small>
          </button>
        </div>
      </section>

      <section id="boletos-lista" className="cartao boletos-lista-cartao" aria-label="Tabela de boletos">
        <div className="boletos-lista-cabecalho">
          <div>
            <h2>Boletos</h2>
            <p className="subtitulo">
              <span className="boletos-cor atrasado" /> atrasado ·{' '}
              <span className="boletos-cor vencendo" /> vence em até 3 dias ·{' '}
              <span className="boletos-cor em_dia" /> em dia ·{' '}
              <span className="boletos-cor pago" /> pago
            </p>
          </div>
          <label className="boletos-busca">Buscar
            <input placeholder="Nome, fornecedor ou categoria" value={busca}
              onChange={(e) => setBusca(e.target.value)} />
          </label>
        </div>

        <div className="segmentado boletos-filtros" role="tablist" aria-label="Filtrar boletos">
          {FILTROS.map((f) => (
            <button key={f.valor} type="button" role="tab" aria-selected={filtro === f.valor}
              className={filtro === f.valor ? 'ativo' : ''} onClick={() => setFiltro(f.valor)}>
              {f.rotulo}
            </button>
          ))}
        </div>

        {carregando ? (
          <div className="esqueleto-bloco esqueleto-lista" role="status" aria-label="Carregando boletos" />
        ) : visiveis.length === 0 ? (
          <p className="nota boletos-vazio">
            {boletos.length === 0
              ? 'Nenhum boleto cadastrado ainda. Use o formulário abaixo para cadastrar o primeiro.'
              : 'Nenhum boleto neste filtro.'}
          </p>
        ) : (
          <div className="boletos-tabela-rolagem">
            <table className="boletos-tabela">
              <thead>
                <tr>
                  <th>Status</th><th>Boleto</th><th>Fornecedor / categoria</th>
                  <th>Vencimento</th><th className="numero">Valor</th><th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((b) => {
                  const status = statusBoleto(b, hoje);
                  return (
                    <tr key={b.id} className={`boleto-linha ${status}`}>
                      <td data-rotulo="Status">
                        <span className={`etiqueta boleto-status ${status}`}>{ROTULO_STATUS[status]}</span>
                      </td>
                      <td data-rotulo="Boleto">
                        <span className="boletos-celula-conteudo">
                          <strong>{b.material || b.nome}</strong>
                          {b.parcela_total && (
                            <small>Parcela {b.parcela_numero}/{b.parcela_total}</small>
                          )}
                          {b.observacao && <small>{b.observacao}</small>}
                        </span>
                      </td>
                      <td data-rotulo="Fornecedor / categoria">
                        <span className="boletos-celula-conteudo">
                          {[b.fornecedor, b.categoria].filter(Boolean).join(' · ') || '—'}
                        </span>
                      </td>
                      <td data-rotulo="Vencimento">
                        <span className="boletos-celula-conteudo">
                          <strong>{formatarData(b.vencimento)}</strong>
                          <small>{b.pago_em ? `pago em ${formatarData(b.pago_em)}` : textoPrazo(b, hoje)}</small>
                        </span>
                      </td>
                      <td data-rotulo="Valor" className="numero"><strong>{formatarBRL(b.valor)}</strong></td>
                      <td data-rotulo="Ações">
                        <div className="acoes boletos-acoes">
                          <button type="button" className={`botao pequeno ${b.pago_em ? 'secundario' : 'primario'}`}
                            disabled={pendente === b.id} onClick={() => void alternarPagamento(b)}>
                            {b.pago_em ? 'Reabrir' : 'Marcar pago'}
                          </button>
                          <button type="button" className="botao secundario pequeno"
                            disabled={pendente === b.id} onClick={() => editar(b)}>Editar</button>
                          <button type="button" className="botao fantasma pequeno perigo-texto"
                            disabled={pendente === b.id} onClick={() => void excluir(b)}>Excluir</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className={`cartao boletos-cadastro${cadastroMobileAberto ? ' mobile-aberto' : ''}`} aria-label="Cadastrar boleto">
        <h2>{editando
          ? `Editar ${editando.parcela_total ? `parcela ${editando.parcela_numero}/${editando.parcela_total}` : 'boleto'} · ${editando.material || editando.nome}`
          : 'Cadastrar boleto'}</h2>
        <p className="subtitulo">
          {editando
            ? 'A edição vale só para esta parcela. As outras parcelas ficam como estão.'
            : 'Material, fornecedor e parcelas em cima; embaixo o sistema monta cada parcela com valor e vencimento.'}
        </p>
        <button type="button" className="botao secundario boletos-cadastro-toggle-mobile"
          aria-expanded={cadastroMobileAberto}
          onClick={() => setCadastroMobileAberto(!cadastroMobileAberto)}>
          {cadastroMobileAberto ? 'Fechar cadastro' : '+ Cadastrar boleto'}
        </button>
        <form ref={formRef} className="formulario grade-form boletos-form" onSubmit={enviar}>
          <label>Material
            <input maxLength={120} placeholder="Ex.: cimento" value={form.material}
              onChange={(e) => setForm({ ...form, material: e.target.value })} />
          </label>
          <label>Fornecedor
            <input maxLength={120} placeholder="Ex.: fornecedor tal" value={form.fornecedor} list="boletos-fornecedores"
              onChange={(e) => setForm({ ...form, fornecedor: e.target.value })} />
            <datalist id="boletos-fornecedores">
              {fornecedoresSugeridos.map((f) => <option key={f} value={f} />)}
            </datalist>
          </label>
          <label>Categoria
            <input maxLength={80} placeholder="Ex.: material, aluguel, energia" value={form.categoria} list="boletos-categorias"
              onChange={(e) => setForm({ ...form, categoria: e.target.value })} />
            <datalist id="boletos-categorias">
              {categoriasSugeridas.map((c) => <option key={c} value={c} />)}
            </datalist>
          </label>
          <label>{!editando && form.parcelas > 1 ? 'Valor total (R$)' : 'Valor (R$)'}
            <input inputMode="decimal" placeholder="Ex.: 1.250,00" value={form.valor}
              onChange={(e) => setForm({ ...form, valor: e.target.value })} />
          </label>
          {!editando && (
            <label>Parcelas
              <input type="number" min={1} max={60} value={form.parcelas}
                onChange={(e) => mudarParcelas(Number(e.target.value), form.primeiroVencimento)} />
            </label>
          )}
          <div className="boletos-primeiro-pagamento">
            <label>{editando ? 'Vencimento' : 'Quando começa a pagar? Primeiro pagamento'}
              <input type="date" value={form.primeiroVencimento}
                onChange={(e) => editando
                  ? setForm({ ...form, primeiroVencimento: e.target.value })
                  : mudarParcelas(form.parcelas, e.target.value)} />
            </label>
            {!editando && (
              <>
                <p>Teve carência do fornecedor? Escolha qualquer data futura: as parcelas são geradas a partir dela.</p>
                <div className="boletos-carencia-atalhos" aria-label="Atalhos para o primeiro pagamento">
                  <button type="button" onClick={() => mudarParcelas(form.parcelas, hoje)}>Começar hoje</button>
                  <button type="button" onClick={() => mudarParcelas(form.parcelas, somarMesesPreservandoDia(hoje, 1))}>Daqui a 1 mês</button>
                  <button type="button" onClick={() => mudarParcelas(form.parcelas, somarMesesPreservandoDia(hoje, 2))}>Daqui a 2 meses</button>
                </div>
              </>
            )}
          </div>
          {!editando && form.parcelas > 1 && (
            <label>Último vencimento
              <input type="date" value={form.ultimoVencimento} min={form.primeiroVencimento}
                onChange={(e) => setForm({ ...form, ultimoVencimento: e.target.value })} />
            </label>
          )}
          <label>Observação (opcional)
            <input maxLength={300} placeholder="Ex.: nota fiscal 123" value={form.observacao}
              onChange={(e) => setForm({ ...form, observacao: e.target.value })} />
          </label>
          {(editando || form.parcelas === 1) && (
            <label className="boletos-pago-check">
              <input type="checkbox" checked={form.pago}
                onChange={(e) => setForm({ ...form, pago: e.target.checked })} />
              <span>Já foi pago</span>
            </label>
          )}
          {(editando || form.parcelas === 1) && form.pago && (
            <label>Data do pagamento
              <input type="date" value={form.pagoEm} max={hoje}
                onChange={(e) => setForm({ ...form, pagoEm: e.target.value })} />
            </label>
          )}

          {!editando && form.parcelas > 1 && (() => {
            const valorTotal = parseValor(form.valor);
            const problema = validarParcelas(form.parcelas, form.primeiroVencimento, form.ultimoVencimento);
            const previa = valorTotal && valorTotal > 0 && !problema
              ? gerarParcelas(valorTotal, form.parcelas, form.primeiroVencimento, form.ultimoVencimento)
              : [];
            return (
              <div className="boletos-previa" aria-label="Prévia das parcelas">
                <strong>Parcelas geradas</strong>
                {problema
                  ? <p className="nota">{problema}</p>
                  : !previa.length
                    ? <p className="nota">Informe o valor total para ver cada parcela.</p>
                    : (
                      <ol>
                        {previa.map((parcela) => {
                          const status = statusBoleto(
                            { vencimento: parcela.vencimento, pago_em: null }, hoje,
                          );
                          return (
                            <li key={parcela.numero} className={status}>
                              <span className={`etiqueta boleto-status ${status}`}>
                                {parcela.numero}/{parcela.total}
                              </span>
                              <span>{formatarData(parcela.vencimento)}</span>
                              <strong>{formatarBRL(parcela.valor)}</strong>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                <small>O valor total é dividido igualmente; os centavos que sobram vão na última parcela. Cada parcela poderá ser marcada paga separadamente.</small>
              </div>
            );
          })()}

          <div className="acoes boletos-form-acoes">
            <button type="submit" className="botao primario" disabled={salvando}>
              {salvando
                ? 'Salvando…'
                : editando
                  ? 'Salvar alterações'
                  : form.parcelas > 1
                    ? `Cadastrar ${form.parcelas} parcelas`
                    : 'Cadastrar boleto'}
            </button>
            {editando && (
              <button type="button" className="botao secundario" onClick={limparFormulario}>Cancelar edição</button>
            )}
          </div>
        </form>
      </section>

      <div className="boletos-grade">
        <section className="cartao boletos-grafico" aria-label="Gráfico pago versus a pagar">
          <h2>Pago × a pagar</h2>
          {totalGrafico > 0 ? (
            <>
              <div className="boletos-donut" role="img" aria-label={`Pago ${formatarBRL(resumoB.totalPago)}, a pagar ${formatarBRL(resumoB.totalAPagar)}`}>
                <svg viewBox="0 0 120 120" aria-hidden="true">
                  <circle cx="60" cy="60" r="48" className="boletos-donut-fundo" />
                  <circle
                    cx="60" cy="60" r="48" className="boletos-donut-pago"
                    strokeDasharray={`${(pctPago / 100) * 301.6} 301.6`}
                  />
                </svg>
                <div className="boletos-donut-centro">
                  <small>PAGO</small>
                  <strong>{pctPago.toFixed(0)}%</strong>
                </div>
              </div>
              <ul className="boletos-legenda">
                <li><i className="ponto pago" /> Pago <strong>{formatarBRL(resumoB.totalPago)}</strong></li>
                <li><i className="ponto a-pagar" /> A pagar <strong>{formatarBRL(resumoB.totalAPagar)}</strong></li>
              </ul>
            </>
          ) : <p className="nota">Cadastre o primeiro boleto para ver o gráfico.</p>}
        </section>

        <section className="cartao boletos-grafico" aria-label="Previsão de vencimentos">
          <h2>Previsão de vencimentos</h2>
          <p className="subtitulo">Quanto vence em cada mês, somando os boletos em aberto.</p>
          <div className="boletos-barras">
            {previsao.map((p) => (
              <div className="boletos-barra-linha" key={p.rotulo}>
                <div><strong>{p.rotulo}</strong><span>{formatarBRL(p.valor)}{p.qtd ? ` · ${p.qtd}` : ''}</span></div>
                <div className="boletos-barra-fundo">
                  <span className={p.atrasado ? 'atrasado' : ''} style={{ width: `${Math.max(p.valor ? 3 : 0, (p.valor / maiorPrevisao) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="cartao boletos-grafico" aria-label="Gasto por categoria">
          <h2>Gasto por categoria</h2>
          <p className="subtitulo">Verde já foi pago; dourado ainda falta pagar.</p>
          {grupos.length ? (
            <div className="boletos-barras">
              {grupos.map((g) => (
                <div className="boletos-barra-linha" key={g.rotulo}>
                  <div><strong>{g.rotulo}</strong><span>{formatarBRL(g.total)} · {g.qtd} boleto{g.qtd === 1 ? '' : 's'}</span></div>
                  <div className="boletos-barra-fundo empilhada">
                    <span className="pago" style={{ width: `${(g.pago / maiorGrupo) * 100}%` }} />
                    <span className="a-pagar" style={{ width: `${(g.aPagar / maiorGrupo) * 100}%` }} />
                  </div>
                  <small>Pago {formatarBRL(g.pago)} · a pagar {formatarBRL(g.aPagar)}</small>
                </div>
              ))}
            </div>
          ) : <p className="nota">Nenhum boleto cadastrado ainda.</p>}
        </section>

        <section className="cartao boletos-grafico boletos-relatorios" aria-label="Resumo do mês e relatórios">
          <h2>Loja em {nomeMes(mes)}</h2>
          {mesResumo ? (
            <ul className="boletos-resumo-mes">
              <li><span>Entradas do mês</span><strong>{formatarBRL(mesResumo.entradas)}</strong></li>
              <li><span>Saídas do mês</span><strong>{formatarBRL(mesResumo.saidas)}</strong></li>
              <li><span>Saldo do mês</span><strong>{formatarBRL(mesResumo.saldo)}</strong></li>
              <li><span>Boletos a pagar</span><strong>{formatarBRL(resumoB.totalAPagar)}</strong></li>
            </ul>
          ) : <p className="nota">Resumo do mês indisponível agora.</p>}
          <button type="button" className="botao primario grande" onClick={abrirRelatorios}>
            Abrir Relatórios
          </button>
          <p className="nota">Gráficos completos, metas, caixa físico e exportações ficam na aba Relatórios.</p>
        </section>
      </div>

      <MontadorPdf boletos={boletos} avisar={avisar} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} />

    </section>
  );
}
