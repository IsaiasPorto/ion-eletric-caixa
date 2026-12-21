// Aba Materiais (Project M / Ion Eletric) — balcão, todos os papéis.
// Sub-abas no topo, uma seção por vez: Fios e cabos, Tubos, Mangueiras,
// Cordas e arames e Pregos com preço por metro (Tubos mostram também
// o preço da barra inteira na frente, digitado à mão, sem cálculo);
// tipo e preço; Lista de faltas com quadradinho "comprado" — ao marcar,
// o item sai da lista ativa e entra no histórico agrupado por mês.
// Começa vazia: quem cadastra os materiais reais é a loja. A trava de
// verdade (membro aprovado, funcionário só no turno) é o RLS no banco.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { formatarBRL, formatarData, hojeBahia, parseValor, traduzirErro } from './lib/caixa';
import { Carrossel } from './lib/Carrossel';
import { supabase } from './lib/supabase';
import {
  COMPRIMENTO_BARRA_PADRAO,
  SECOES_MATERIAIS,
  TIPOS_CABO,
  agruparCabosPorTipo,
  agruparFaltasCompradasPorMes,
  comprimentoBarraDoMaterial,
  excluirFalta,
  excluirMaterial,
  faltasAtivas,
  filtrarMateriais,
  formatarComprimentoBarra,
  listarFaltas,
  listarMateriais,
  marcarFaltaComprada,
  ordenarMateriais,
  precoBarraDoMaterial,
  rotuloSecao,
  rotuloTipoCabo,
  salvarFalta,
  salvarMaterial,
  secaoPorMetro,
  tipoCaboDoMaterial,
  type Falta,
  type Material,
  type SecaoCadastro,
  type SecaoMateriais,
} from './lib/materiais';
import './materiais.css';

function mensagemErro(e: unknown): string {
  const msg = e && typeof e === 'object' && 'message' in e ? String(e.message) : '';
  if (msg.includes('materiais_loja_unico')) {
    return 'Esse material já está cadastrado nesta seção. Edite o cadastro que já existe.';
  }
  return traduzirErro(e);
}

export function Materiais({ avisar, ativo = true }: { ativo?: boolean; avisar: (t: string, erro?: boolean) => void }) {
  const [secao, setSecao] = useState<SecaoMateriais>('fios_cabos');
  const [materiais, setMateriais] = useState<Material[]>([]);
  const [faltas, setFaltas] = useState<Falta[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [formAberto, setFormAberto] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [nome, setNome] = useState('');
  const [precoTexto, setPrecoTexto] = useState('');
  const [quantidade, setQuantidade] = useState('');
  const [tipo, setTipo] = useState('');
  const [observacao, setObservacao] = useState('');
  const [grupoCabo, setGrupoCabo] = useState('');
  const [comprimentoBarraTexto, setComprimentoBarraTexto] = useState(String(COMPRIMENTO_BARRA_PADRAO));
  const [precoBarraTexto, setPrecoBarraTexto] = useState('');
  // Bloco de tipo de cabo aberto (um por vez); null = todos fechados.
  const [grupoAberto, setGrupoAberto] = useState<string | null>(null);
  const grupoInicial = useRef(false);
  const [salvando, setSalvando] = useState(false);
  const jaCarregou = useRef(false);
  const seqCarga = useRef(0);
  const formularioRef = useRef<HTMLFormElement>(null);
  const nomeRef = useRef<HTMLInputElement>(null);

  // O formulário fica no topo da seção e o botão Editar pode estar lá
  // embaixo na lista: trazer o formulário à vista TODA vez que abrir
  // para cadastrar/editar. Antes só o autoFocus fazia isso, e só na
  // primeira abertura — com o formulário já aberto, clicar Editar em
  // outro item não subia a tela ("às vezes não sobe", 2026-12-18).
  function mostrarFormulario() {
    requestAnimationFrame(() => {
      formularioRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
      nomeRef.current?.focus({ preventScroll: true });
    });
  }

  const carregar = useCallback(async (silencioso = false) => {
    const seq = ++seqCarga.current;
    if (!silencioso && !jaCarregou.current) setCarregando(true);
    try {
      const [mats, falts] = await Promise.all([listarMateriais(), listarFaltas()]);
      if (seq !== seqCarga.current) return;
      setMateriais(mats);
      setFaltas(falts);
      setErro(null);
      jaCarregou.current = true;
    } catch (e) {
      if (seq === seqCarga.current) setErro(mensagemErro(e));
    } finally {
      if (seq === seqCarga.current) setCarregando(false);
    }
  }, []);

  useEffect(() => { void carregar(); return () => { ++seqCarga.current; }; }, [carregar]);

  // Ao abrir Fios e cabos, o primeiro tipo com material já vem aberto
  // (o resto fechado, só o nome); depois quem manda é o clique.
  useEffect(() => {
    if (grupoInicial.current || carregando) return;
    const primeiro = agruparCabosPorTipo(materiais.filter((m) => m.secao === 'fios_cabos'))
      .find((g) => g.itens.length > 0);
    if (primeiro) setGrupoAberto(primeiro.id);
    grupoInicial.current = true;
  }, [carregando, materiais]);

  // Outro aparelho cadastrou/marcou comprado: atualiza sem recarregar.
  useEffect(() => {
    if (!ativo) return;
    let timer: number | undefined;
    const tocar = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void carregar(true), 300);
    };
    const canal = supabase.channel(`materiais-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'materiais_loja' }, tocar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lista_faltas' }, tocar)
      .subscribe();
    const aoVoltar = () => { if (document.visibilityState === 'visible') tocar(); };
    document.addEventListener('visibilitychange', aoVoltar);
    const intervalo = window.setInterval(aoVoltar, 45000);
    return () => { window.clearTimeout(timer); window.clearInterval(intervalo); document.removeEventListener('visibilitychange', aoVoltar); void supabase.removeChannel(canal); };
  }, [carregar, ativo]);

  function trocarSecao(nova: SecaoMateriais) {
    setSecao(nova);
    setBusca('');
    fecharFormulario();
  }

  function fecharFormulario() {
    setFormAberto(false);
    setEditandoId(null);
    setNome('');
    setPrecoTexto('');
    setQuantidade('');
    setTipo('');
    setObservacao('');
    setGrupoCabo('');
    setComprimentoBarraTexto(String(COMPRIMENTO_BARRA_PADRAO));
    setPrecoBarraTexto('');
  }

  function abrirCadastro(grupo = '') {
    fecharFormulario();
    setGrupoCabo(grupo);
    setFormAberto(true);
    mostrarFormulario();
  }

  function editarMaterial(m: Material) {
    setEditandoId(m.id);
    setNome(m.nome);
    setPrecoTexto(m.preco.toLocaleString('pt-BR', { minimumFractionDigits: 2 }));
    setQuantidade(m.quantidade);
    setTipo(m.tipo);
    setGrupoCabo(m.secao === 'fios_cabos' ? tipoCaboDoMaterial(m) : '');
    setComprimentoBarraTexto(
      comprimentoBarraDoMaterial(m).toLocaleString('pt-BR', { maximumFractionDigits: 2 }),
    );
    setPrecoBarraTexto(
      precoBarraDoMaterial(m).toLocaleString('pt-BR', { minimumFractionDigits: 2 }),
    );
    setFormAberto(true);
    mostrarFormulario();
  }

  function editarFalta(f: Falta) {
    setEditandoId(f.id);
    setNome(f.nome);
    setObservacao(f.observacao);
    setFormAberto(true);
    mostrarFormulario();
  }

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (salvando) return;
    if (!nome.trim()) { avisar('Informe o nome do material.', true); return; }
    setSalvando(true);
    try {
      if (secao === 'faltas') {
        await salvarFalta({ id: editandoId ?? undefined, nome, observacao });
        avisar(editandoId ? 'Falta atualizada.' : 'Item anotado na lista de faltas.');
      } else {
        const preco = parseValor(precoTexto);
        if (preco === null || preco < 0) {
          avisar(secaoPorMetro(secao) ? 'Informe o preço por metro.' : 'Informe o preço.', true);
          return;
        }
        const comprimentoBarra = secao === 'tubos' ? parseValor(comprimentoBarraTexto) : null;
        if (secao === 'tubos' && (comprimentoBarra === null || comprimentoBarra <= 0)) {
          avisar('Informe o comprimento da barra em metros (ex.: 6).', true);
          return;
        }
        const precoBarra = secao === 'tubos' ? parseValor(precoBarraTexto) : null;
        if (secao === 'tubos' && (precoBarra === null || precoBarra < 0)) {
          avisar('Informe o preço por barra.', true);
          return;
        }
        if (secao === 'tintas' && (!quantidade.trim() || !tipo.trim())) {
          avisar('Informe a quantidade e o tipo da tinta.', true);
          return;
        }
        await salvarMaterial({
          id: editandoId ?? undefined,
          secao: secao as SecaoCadastro,
          nome,
          preco,
          quantidade,
          tipo,
          grupo: grupoCabo,
          comprimento_barra: comprimentoBarra ?? undefined,
          preco_barra: precoBarra ?? undefined,
        });
        if (secao === 'fios_cabos') setGrupoAberto(grupoCabo || 'outros');
        avisar(editandoId ? 'Material atualizado.' : 'Material cadastrado.');
      }
      fecharFormulario();
      await carregar(true);
    } catch (e) {
      avisar(mensagemErro(e), true);
    } finally {
      setSalvando(false);
    }
  }

  async function excluir(item: Material | Falta) {
    const rotulo = secao === 'faltas' ? 'da lista de faltas' : `de ${rotuloSecao(secao)}`;
    if (!window.confirm(`Excluir "${item.nome}" ${rotulo}?`)) return;
    try {
      if (secao === 'faltas') await excluirFalta(item.id);
      else await excluirMaterial(item.id);
      if (editandoId === item.id) fecharFormulario();
      avisar('Excluído.');
      await carregar(true);
    } catch (e) {
      avisar(mensagemErro(e), true);
    }
  }

  async function alternarComprado(falta: Falta, comprado: boolean) {
    // Otimista: o quadradinho responde na hora; se o banco recusar,
    // recarrega e volta ao estado real.
    setFaltas((atual) => atual.map((f) =>
      f.id === falta.id
        ? { ...f, comprado_em: comprado ? new Date().toISOString() : null }
        : f,
    ));
    try {
      await marcarFaltaComprada(falta.id, comprado);
      avisar(comprado
        ? `"${falta.nome}" comprado — foi para o histórico do mês.`
        : `"${falta.nome}" voltou para a lista de faltas.`);
      await carregar(true);
    } catch (e) {
      setFaltas((atual) => atual.map((f) => f.id === falta.id ? { ...f, comprado_em: falta.comprado_em } : f));
      avisar(mensagemErro(e), true);
      await carregar(true);
    }
  }

  const itensSecao = useMemo(
    () => ordenarMateriais(filtrarMateriais(materiais.filter((m) => m.secao === secao), busca)),
    [materiais, secao, busca],
  );
  const gruposCabos = useMemo(
    () => agruparCabosPorTipo(itensSecao),
    [itensSecao],
  );
  const ativas = useMemo(() => filtrarMateriais(faltasAtivas(faltas), busca), [faltas, busca]);
  const historico = useMemo(
    () => agruparFaltasCompradasPorMes(filtrarMateriais(faltas, busca)),
    [faltas, busca],
  );
  const totalSecao = secao === 'faltas'
    ? faltasAtivas(faltas).length
    : materiais.filter((m) => m.secao === secao).length;

  const comprimentoForm = parseValor(comprimentoBarraTexto);

  function itemMaterial(m: Material) {
    return (
      <li key={m.id} className="mat-item">
        <div className="mat-item-texto">
          <strong>{m.nome}</strong>
          {secao === 'tintas' && (
            <small>{[m.tipo, m.quantidade].filter(Boolean).join(' · ')}</small>
          )}
        </div>
        {secao === 'tubos' ? (
          <div className="mat-item-precos" aria-label={`Preço por metro ${formatarBRL(m.preco)}, preço da barra de ${formatarComprimentoBarra(m.comprimento_barra)} ${formatarBRL(precoBarraDoMaterial(m))}`}>
            <span className="mat-item-preco-tile">
              <small>por metro</small>
              <strong>{formatarBRL(m.preco)}<small>/m</small></strong>
            </span>
            <span className="mat-item-preco-tile barra">
              <small>barra {formatarComprimentoBarra(m.comprimento_barra)}</small>
              <strong>{formatarBRL(precoBarraDoMaterial(m))}</strong>
            </span>
          </div>
        ) : (
          <strong className="mat-item-preco">
            {formatarBRL(m.preco)}
            {secaoPorMetro(secao) && <small>/m</small>}
          </strong>
        )}
        <div className="mat-item-acoes">
          <button type="button" className="botao fantasma pequeno" onClick={() => editarMaterial(m)}>Editar</button>
          <button type="button" className="botao fantasma pequeno mat-excluir" onClick={() => void excluir(m)}>Excluir</button>
        </div>
      </li>
    );
  }

  return (
    <div className="mat">
      <header className="mat-topo">
        <p className="sobretitulo">Balcão da loja</p>
        <h2 className="mat-titulo">Materiais</h2>
        <p className="nota mat-subtitulo">
          Preço por metro, tintas e lista de faltas — todo mundo aprovado vê e cadastra.
        </p>
      </header>

      <Carrossel dependencia={secao} className="mat-subabas" ariaLabel="Seções de materiais">
        {SECOES_MATERIAIS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={secao === s.id}
            className={secao === s.id ? 'ativo' : ''}
            onClick={() => trocarSecao(s.id)}
          >
            {s.rotulo}
          </button>
        ))}
      </Carrossel>

      {erro && (
        <div className="aviso erro" role="alert">
          {erro} <button onClick={() => void carregar()}>Tentar de novo</button>
        </div>
      )}

      <section className="cartao mat-secao" aria-label={rotuloSecao(secao)}>
        <div className="mat-secao-topo">
          <div>
            <h3>{rotuloSecao(secao)}</h3>
            <p className="nota">
              {secao === 'faltas'
                ? `${totalSecao} ${totalSecao === 1 ? 'item faltando' : 'itens faltando'}`
                : secaoPorMetro(secao)
                  ? secao === 'fios_cabos'
                    ? `${totalSecao} ${totalSecao === 1 ? 'material' : 'materiais'} · separado por tipo de cabo · preço por metro`
                    : secao === 'tubos'
                      ? `${totalSecao} ${totalSecao === 1 ? 'material' : 'materiais'} · preço por metro e por barra`
                      : `${totalSecao} ${totalSecao === 1 ? 'material' : 'materiais'} · preço por metro`
                  : `${totalSecao} ${totalSecao === 1 ? 'tinta' : 'tintas'} · quantidade, tipo e preço`}
            </p>
          </div>
          <button
            type="button"
            className="botao primario pequeno mat-cadastrar"
            onClick={() => (formAberto && !editandoId
              ? fecharFormulario()
              : abrirCadastro(secao === 'fios_cabos' && grupoAberto && grupoAberto !== 'outros' ? grupoAberto : ''))}
          >
            {formAberto && !editandoId ? 'Fechar' : secao === 'faltas' ? '+ Anotar falta' : '+ Cadastrar'}
          </button>
        </div>

        <label className="mat-busca">
          <span>Buscar</span>
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder={secao === 'faltas' ? 'Buscar na lista e no histórico…' : `Buscar em ${rotuloSecao(secao)}…`}
            autoComplete="off"
          />
        </label>

        {formAberto && (
          <form ref={formularioRef} className="mat-formulario" onSubmit={(e) => void salvar(e)}>
            <label className="mat-campo-nome">
              <span>{secao === 'faltas' ? 'O que está faltando' : 'Material'}</span>
              <input ref={nomeRef} value={nome} onChange={(e) => setNome(e.target.value)}
                placeholder={secao === 'faltas' ? 'Ex.: disjuntor 20A' : secao === 'tubos' ? 'Ex.: tubo esgoto 100 mm' : 'Ex.: cabo flexível 2,5 mm'} />
            </label>
            {secao === 'fios_cabos' && (
              <label>
                <span>Tipo de cabo</span>
                <select value={grupoCabo} onChange={(e) => setGrupoCabo(e.target.value)}>
                  {TIPOS_CABO.map((t) => (
                    <option key={t.id} value={t.id}>{t.rotulo}</option>
                  ))}
                  <option value="">Outro / sem tipo</option>
                </select>
              </label>
            )}
            {secao === 'faltas' && (
              <label>
                <span>Observação (opcional)</span>
                <input value={observacao} onChange={(e) => setObservacao(e.target.value)}
                  placeholder="Ex.: cliente esperando" />
              </label>
            )}
            {secao === 'tintas' && (
              <>
                <label>
                  <span>Quantidade</span>
                  <input value={quantidade} onChange={(e) => setQuantidade(e.target.value)}
                    placeholder="Ex.: 3,6 L" />
                </label>
                <label>
                  <span>Tipo</span>
                  <input value={tipo} onChange={(e) => setTipo(e.target.value)}
                    placeholder="Ex.: acrílica fosca" />
                </label>
              </>
            )}
            {secao !== 'faltas' && (
              <label>
                <span>{secaoPorMetro(secao) ? 'Preço por metro (R$/m)' : 'Preço (R$)'}</span>
                <input value={precoTexto} onChange={(e) => setPrecoTexto(e.target.value)}
                  inputMode="decimal" autoComplete="off" placeholder="0,00" />
              </label>
            )}
            {secao === 'tubos' && (
              <>
                <label>
                  <span>Comprimento da barra (m)</span>
                  <input value={comprimentoBarraTexto}
                    onChange={(e) => setComprimentoBarraTexto(e.target.value)}
                    inputMode="decimal" autoComplete="off" placeholder="6" />
                </label>
                <label>
                  <span>Preço por barra{comprimentoForm !== null && comprimentoForm > 0
                    ? ` (${formatarComprimentoBarra(comprimentoForm)})` : ''} (R$)</span>
                  <input value={precoBarraTexto}
                    onChange={(e) => setPrecoBarraTexto(e.target.value)}
                    inputMode="decimal" autoComplete="off" placeholder="0,00" />
                </label>
              </>
            )}
            <div className="mat-formulario-acoes">
              <button type="submit" className="botao primario" disabled={salvando}>
                {salvando ? 'Salvando…' : editandoId ? 'Salvar alteração' : 'Cadastrar'}
              </button>
              <button type="button" className="botao secundario" onClick={fecharFormulario}>
                Cancelar
              </button>
            </div>
          </form>
        )}

        {carregando ? (
          <p className="nota mat-vazio">Carregando…</p>
        ) : secao === 'faltas' ? (
          <>
            {ativas.length === 0 ? (
              <p className="nota mat-vazio">
                {busca ? 'Nada faltando com essa busca.' : 'Nada faltando por aqui. 🎉'}
              </p>
            ) : (
              <ul className="mat-lista">
                {ativas.map((f) => (
                  <li key={f.id} className="mat-item mat-falta">
                    <label className="mat-check">
                      <input
                        type="checkbox"
                        checked={false}
                        onChange={(e) => void alternarComprado(f, e.target.checked)}
                        aria-label={`Marcar "${f.nome}" como comprado`}
                      />
                      <span className="mat-check-caixa" aria-hidden="true" />
                    </label>
                    <div className="mat-item-texto">
                      <strong>{f.nome}</strong>
                      {f.observacao && <small>{f.observacao}</small>}
                    </div>
                    <span className="mat-comprado-rotulo">Comprado</span>
                    <div className="mat-item-acoes">
                      <button type="button" className="botao fantasma pequeno" onClick={() => editarFalta(f)}>Editar</button>
                      <button type="button" className="botao fantasma pequeno mat-excluir" onClick={() => void excluir(f)}>Excluir</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="mat-historico">
              <h4>Histórico de comprados</h4>
              {historico.length === 0 ? (
                <p className="nota mat-vazio">
                  {busca
                    ? 'Nada comprado com essa busca.'
                    : 'Quando marcar um item como comprado, ele aparece aqui, separado por mês.'}
                </p>
              ) : historico.map((grupo) => (
                <div key={grupo.chave} className="mat-historico-mes">
                  <h5>
                    {grupo.titulo}
                    <span>{grupo.itens.length} {grupo.itens.length === 1 ? 'item' : 'itens'}</span>
                  </h5>
                  <ul className="mat-lista">
                    {grupo.itens.map((f) => (
                      <li key={f.id} className="mat-item mat-falta comprada">
                        <label className="mat-check">
                          <input
                            type="checkbox"
                            checked
                            onChange={(e) => void alternarComprado(f, e.target.checked)}
                            aria-label={`Desmarcar "${f.nome}" e voltar para a lista de faltas`}
                          />
                          <span className="mat-check-caixa" aria-hidden="true" />
                        </label>
                        <div className="mat-item-texto">
                          <strong>{f.nome}</strong>
                          <small>
                            Comprado em {formatarData(hojeBahia(new Date(f.comprado_em as string)))}
                            {f.observacao ? ` · ${f.observacao}` : ''}
                          </small>
                        </div>
                        <div className="mat-item-acoes">
                          <button type="button" className="botao fantasma pequeno mat-excluir" onClick={() => void excluir(f)}>Excluir</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </>
        ) : secao === 'fios_cabos' ? (
          <div className="mat-grupos">
            {gruposCabos.map((grupo) => {
              const aberto = busca.trim() ? grupo.itens.length > 0 : grupoAberto === grupo.id;
              return (
                <div key={grupo.id} className={`mat-grupo${aberto ? ' aberto' : ''}`}>
                  <button
                    type="button"
                    className="mat-grupo-topo"
                    aria-expanded={aberto}
                    onClick={() => setGrupoAberto(aberto && !busca.trim() ? null : grupo.id)}
                  >
                    <strong>{grupo.rotulo}</strong>
                    <span className="mat-grupo-contagem">
                      {grupo.itens.length} {grupo.itens.length === 1 ? 'material' : 'materiais'}
                    </span>
                    <span className="mat-grupo-seta" aria-hidden="true">›</span>
                  </button>
                  {aberto && (
                    <div className="mat-grupo-corpo">
                      {grupo.itens.length === 0 ? (
                        <p className="nota mat-vazio">
                          {busca ? 'Nada aqui com essa busca.' : `Nenhum ${rotuloTipoCabo(grupo.id).toLowerCase()} cadastrado ainda.`}
                        </p>
                      ) : (
                        <ul className="mat-lista">
                          {grupo.itens.map((m) => itemMaterial(m))}
                        </ul>
                      )}
                      <button
                        type="button"
                        className="botao secundario pequeno mat-grupo-cadastrar"
                        onClick={() => abrirCadastro(grupo.id === 'outros' ? '' : grupo.id)}
                      >
                        + Cadastrar em {grupo.rotulo}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : itensSecao.length === 0 ? (
          <p className="nota mat-vazio">
            {busca
              ? `Nada em ${rotuloSecao(secao)} com essa busca.`
              : `Nenhum material cadastrado em ${rotuloSecao(secao)} ainda. Toque em "+ Cadastrar" para começar.`}
          </p>
        ) : (
          <ul className="mat-lista">
            {itensSecao.map((m) => itemMaterial(m))}
          </ul>
        )}
      </section>
    </div>
  );
}
