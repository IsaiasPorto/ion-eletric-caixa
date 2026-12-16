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
  ativarContaDispositivo,
  contaDispositivoAtiva,
  contasDispositivo,
  decidirAcessoDispositivo,
  desativarContaDispositivo,
  estadoDispositivoAtivo,
  listarSolicitacoesDispositivo,
  reivindicarPrimeiroAdminDispositivo,
  removerContaDispositivo,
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

import { Busca, Configuracoes, HistoricoAgrupado } from './HistoricoBuscaConfig';
type Modo = 'dia' | 'mes' | 'ano';
type Tela = 'caixa' | 'historico' | 'relatorios' | 'busca' | 'configuracoes';

export const rotuloPapel = (p: Papel | null) => (p === 'admin' ? 'Administrador' : p === 'funcionario' ? 'Funcionário' : 'Aguardando liberação');

function MarcaLogo({ compacta = false, tituloId }: { compacta?: boolean; tituloId?: string }) {
  return (
    <div className={compacta ? 'marca compacta' : 'marca'}>
      <h1 id={tituloId} className="sr-only">Íon Electric — Caixa da Loja</h1>
      <img
        className="marca-logo"
        src="/ion-electric-logo.webp"
        alt="Íon Electric — Materiais Elétricos, Hidráulicos e Ferramentas"
        width={780}
        height={218}
        decoding="async"
      />
      {!compacta && <p><strong>Caixa da Loja</strong> · Entradas, saídas e metas em um só lugar.</p>}
    </div>
  );
}

/** Bonequinho da conta lembrada / da auditoria: silhueta + inicial. */
export function AvatarPessoa({ rotulo, pequeno = false }: { rotulo: string; pequeno?: boolean }) {
  return (
    <span className={pequeno ? 'avatar-pessoa pequeno' : 'avatar-pessoa'} aria-hidden="true">
      <svg viewBox="0 0 48 48" role="presentation" focusable="false">
        <circle cx="24" cy="17" r="8" />
        <path d="M8 42c2.5-8 8.5-12 16-12s13.5 4 16 12" />
      </svg>
      <span className="avatar-inicial">{inicialDoEmail(rotulo)}</span>
    </span>
  );
}

function periodoDoModo(modo: Modo, data: string): { inicio: string; fim: string; titulo: string } {
  const { ano, mes } = partesData(data);
  if (modo === 'dia') return { inicio: data, fim: data, titulo: formatarDataLonga(data) };
  if (modo === 'mes') return { inicio: inicioMes(data), fim: fimMes(data), titulo: `${nomeMes(mes)} de ${ano}` };
  return { inicio: `${ano}-01-01`, fim: `${ano}-12-31`, titulo: `Ano de ${ano}` };
}

function mensagemAuth(e: unknown): string {
  const m = e instanceof Error ? e.message : '';
  if (/invalid login/i.test(m)) return 'E-mail ou senha incorretos.';
  if (/not confirmed/i.test(m)) return 'Confirme seu e-mail pelo link enviado antes de entrar.';
  if (/already registered|already exists/i.test(m)) return 'Este e-mail já tem conta. Use Entrar ou recupere a senha.';
  if (/password/i.test(m) && /least|short|weak/i.test(m)) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (/rate limit|too many/i.test(m)) return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  if (/failed to fetch|network|abort|timeout/i.test(m)) return 'Sem resposta do servidor do caixa. Verifique a internet e tente de novo; se continuar, pode ser instabilidade ou bloqueio da rede.';
  return 'Não foi possível concluir. Tente novamente.';
}

/** Encerra as sessões locais (e-mail + aparelho ativo) e volta à tela inicial.
 *  Não apaga dados da loja nem revoga a aprovação do aparelho: ele continua
 *  conhecido neste navegador e pode entrar de novo pela tela inicial. */
async function sairParaTelaInicial(bloquearAparelho = false) {
  const ativo = contaDispositivoAtiva();
  if (bloquearAparelho && ativo) removerContaDispositivo(ativo.id);
  else desativarContaDispositivo();
  try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* limpa mesmo assim */ }
  try {
    Object.keys(window.localStorage)
      .filter((k) => k.startsWith('sb-') && k.includes('auth-token'))
      .forEach((k) => window.localStorage.removeItem(k));
  } catch { /* navegador sem acesso ao storage */ }
  window.location.replace('/');
}

export default function App() {
  const [carregandoSessao, setCarregandoSessao] = useState(true);
  const [eu, setEu] = useState<Eu | null>(null);
  const [erroSessao, setErroSessao] = useState<string | null>(null);
  const [recuperandoSenha, setRecuperandoSenha] = useState(
    () => window.location.pathname.includes('redefinir-senha') || window.location.hash.includes('type=recovery'),
  );
  const [toast, setToast] = useState<{ texto: string; erro?: boolean } | null>(null);

  const toastTimer = useRef<number | undefined>(undefined);
  const avisar = useCallback((texto: string, erro = false) => {
    window.clearTimeout(toastTimer.current);
    setToast({ texto, erro });
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const euRef = useRef<Eu | null>(null);
  const seqEu = useRef(0);
  const recarregarEu = useCallback(async () => {
    const seq = ++seqEu.current;
    try {
      const novo = await carregarEu();
      if (seq !== seqEu.current) return;
      euRef.current = novo;
      setEu(novo);
      setErroSessao(null);
    } catch (e) {
      if (seq !== seqEu.current) return;
      if (!euRef.current) setEu(null);
      setErroSessao(traduzirErro(e));
    } finally {
      if (seq === seqEu.current) setCarregandoSessao(false);
    }
  }, []);

  useEffect(() => {
    void recarregarEu();
    const { data } = supabase.auth.onAuthStateChange((evento) => {
      if (evento === 'PASSWORD_RECOVERY') setRecuperandoSenha(true);
      if (evento === 'SIGNED_IN' || evento === 'SIGNED_OUT' || evento === 'USER_UPDATED') void recarregarEu();
    });
    return () => data.subscription.unsubscribe();
  }, [recarregarEu]);

  if (!supabaseConfigurado) {
    return <main className="centro"><section className="cartao estreito"><MarcaLogo /><p>Configuração do banco de dados ausente neste deploy.</p></section></main>;
  }
  if (carregandoSessao) return <main className="centro"><div className="carregando" role="status">Carregando o caixa…</div></main>;
  if (recuperandoSenha) return <><RedefinirSenha avisar={avisar} concluir={() => { setRecuperandoSenha(false); window.history.replaceState({}, '', '/'); void recarregarEu(); }} /><Toast toast={toast} /></>;
  if (!eu) return <>{erroSessao && <div className="aviso erro" role="alert" style={{ margin: 16 }}>{erroSessao} <button onClick={() => void recarregarEu()}>Tentar de novo</button></div>}<Auth avisar={avisar} /><Toast toast={toast} /></>;
  if (!eu.papel) return <><Aguardando eu={eu} recarregar={recarregarEu} avisar={avisar} /><Toast toast={toast} /></>;
  return <><AreaLogada eu={eu} recarregarEu={recarregarEu} avisar={avisar} /><Toast toast={toast} /></>;
}

function Toast({ toast }: { toast: { texto: string; erro?: boolean } | null }) {
  if (!toast) return null;
  return <div className={toast.erro ? 'toast erro' : 'toast'} role={toast.erro ? 'alert' : 'status'}>{toast.texto}</div>;
}

function Auth({ avisar }: { avisar: (t: string, erro?: boolean) => void }) {
  const [emailLembrado, setEmailLembrado] = useState<string | null>(() => lerEmailLembrado());
  const [modo, setModo] = useState<'solicitar' | 'entrar' | 'recuperar'>(
    () => (lerEmailLembrado() ? 'entrar' : 'solicitar'),
  );
  const [usarOutroEmail, setUsarOutroEmail] = useState(false);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [pendente, setPendente] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const contas = contasDispositivo();
  const mostrarBonequinho = modo === 'entrar' && emailLembrado !== null && !usarOutroEmail;

  async function solicitar(e: FormEvent) {
    e.preventDefault();
    if (pendente) return;
    if (!nome.trim()) return avisar('Informe seu nome.', true);
    setPendente(true); setAviso(null);
    try {
      await solicitarAcessoDispositivo(nome);
      try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* segue */ }
      // Recarrega para o cliente passar a enviar o segredo deste aparelho.
      window.location.reload();
    } catch (err) {
      avisar(traduzirErro(err), true);
      setPendente(false);
    }
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (pendente) return;
    const emailLimpo = (mostrarBonequinho ? emailLembrado : email).trim().toLowerCase();
    if (!emailValido(emailLimpo)) return avisar('Informe um e-mail válido.', true);
    if (modo !== 'recuperar' && senha.length < 8) return avisar('A senha precisa ter pelo menos 8 caracteres.', true);
    setPendente(true); setAviso(null);
    try {
      if (modo === 'recuperar') {
        const { error } = await supabase.auth.resetPasswordForEmail(emailLimpo, {
          redirectTo: `${window.location.origin}/redefinir-senha`,
        });
        if (error) throw error;
        setAviso('Se este e-mail tiver conta, enviaremos um link para redefinir a senha.');
      } else {
        desativarContaDispositivo();
        const { error } = await supabase.auth.signInWithPassword({ email: emailLimpo, password: senha });
        if (error) throw error;
        // Lembra só o e-mail neste aparelho (nunca a senha): da próxima vez
        // aparece o bonequinho com o e-mail e basta digitar a senha.
        lembrarEmail(emailLimpo);
        window.location.replace('/');
        return;
      }
    } catch (err) {
      avisar(mensagemAuth(err), true);
    } finally { setPendente(false); }
  }

  function trocarDeConta() {
    esquecerEmail();
    setEmailLembrado(null);
    setUsarOutroEmail(true);
    setEmail('');
    setSenha('');
  }

  return (
    <main className="auth-fundo">
      <section className="auth-cartao" aria-labelledby="titulo-auth">
        <MarcaLogo tituloId="titulo-auth" />
        {aviso && <p className="aviso sucesso" role="status">{aviso}</p>}
        {contas.length > 0 && modo === 'solicitar' && (
          <div className="formulario" style={{ marginBottom: 18 }}>
            <p className="nota" style={{ margin: 0 }}>Aparelho já conhecido neste navegador:</p>
            {contas.map((c) => (
              <button key={c.id} type="button" className="botao secundario grande" onClick={() => { void supabase.auth.signOut({ scope: 'local' }).catch(() => undefined).then(() => { ativarContaDispositivo(c.id); window.location.replace('/'); }); }}>
                Entrar como {c.nome}
              </button>
            ))}
          </div>
        )}
        {modo === 'solicitar' ? (
          <form onSubmit={solicitar} noValidate className="formulario">
            <label>Seu nome<input autoComplete="name" maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome de quem vai usar este aparelho" /></label>
            <button className="botao primario grande" disabled={pendente}>{pendente ? 'Aguarde…' : 'Solicitar aprovação'}</button>
            <p className="nota">Sem PIN e sem senha para decorar: o administrador aprova este aparelho por 1 mês. Depois, é preciso solicitar e aprovar de novo. Não solicite em aparelho de outra pessoa.</p>
          </form>
        ) : (
          <form onSubmit={enviar} noValidate className="formulario">
            {mostrarBonequinho ? (
              <div className="conta-lembrada">
                <AvatarPessoa rotulo={emailLembrado} />
                <p className="conta-lembrada-email">{emailLembrado}</p>
                <p className="nota">Conta lembrada neste aparelho. É só colocar a senha.</p>
              </div>
            ) : (
              <label>E-mail<input type="email" autoComplete="email" maxLength={255} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@exemplo.com" /></label>
            )}
            {modo !== 'recuperar' && <label>Senha<input type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Mínimo de 8 caracteres" autoFocus={mostrarBonequinho} /></label>}
            <button className="botao primario grande" disabled={pendente}>{pendente ? 'Aguarde…' : modo === 'recuperar' ? 'Enviar link de recuperação' : 'Entrar'}</button>
            {mostrarBonequinho && (
              <button type="button" className="botao fantasma" onClick={trocarDeConta}>Usar outro e-mail</button>
            )}
          </form>
        )}
        <div className="auth-links">
          {modo !== 'solicitar' && <button type="button" onClick={() => setModo('solicitar')}>Solicitar acesso sem PIN</button>}
          {modo === 'solicitar' && <button type="button" onClick={() => setModo('entrar')}>Já tenho conta antiga com e-mail</button>}
          {modo === 'entrar' && <button type="button" onClick={() => { setModo('recuperar'); if (emailLembrado && !email) setEmail(emailLembrado); }}>Esqueci minha senha</button>}
          {modo === 'recuperar' && <button type="button" onClick={() => setModo('entrar')}>Voltar para entrar</button>}
        </div>
        <p className="nota">Primeiro acesso da loja: se ainda não houver administrador, o chefe solicita neste aparelho e confirma a administração na tela seguinte.</p>
      </section>
    </main>
  );
}

function RedefinirSenha({ avisar, concluir }: { avisar: (t: string, erro?: boolean) => void; concluir: () => void }) {
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [pendente, setPendente] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (senha.length < 8) return avisar('A nova senha precisa ter pelo menos 8 caracteres.', true);
    if (new TextEncoder().encode(senha).length > 72) return avisar('A nova senha pode ter no máximo 72 bytes.', true);
    if (senha !== confirmacao) return avisar('As senhas não conferem.', true);
    setPendente(true);
    const { error } = await supabase.auth.updateUser({ password: senha });
    setPendente(false);
    if (error) return avisar(mensagemAuth(error), true);
    avisar('Senha redefinida.');
    concluir();
  }
  return <main className="auth-fundo"><section className="auth-cartao"><MarcaLogo /><h1>Nova senha</h1><p className="subtitulo">Defina uma nova senha para entrar no Ion Eletric.</p><form className="formulario" onSubmit={enviar}><label>Nova senha<input type="password" autoComplete="new-password" maxLength={72} value={senha} onChange={(e) => setSenha(e.target.value)} /></label><label>Confirmar senha<input type="password" autoComplete="new-password" maxLength={72} value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} /></label><button className="botao primario grande" disabled={pendente}>{pendente ? 'Salvando…' : 'Salvar nova senha'}</button></form><div className="auth-links"><button type="button" onClick={() => void sairParaTelaInicial()}>Voltar para entrar</button></div></section></main>;
}

function Aguardando({ eu, recarregar, avisar }: { eu: Eu; recarregar: () => Promise<void>; avisar: (t: string, erro?: boolean) => void }) {
  const [pendente, setPendente] = useState(false);
  const [estado, setEstado] = useState<EstadoDispositivo | null>(null);
  const carregarEstado = useCallback(async () => {
    if (eu.tipoAcesso !== 'dispositivo') return;
    try { setEstado(await estadoDispositivoAtivo()); } catch { /* mantém a tela */ }
  }, [eu.tipoAcesso]);
  useEffect(() => {
    void carregarEstado();
    const id = window.setInterval(() => { void recarregar(); void carregarEstado(); }, 10000);
    return () => window.clearInterval(id);
  }, [carregarEstado, recarregar]);
  async function virarAdmin() {
    if (!window.confirm('Confirmar que você é o chefe/administrador desta loja? Isso só pode ser feito uma vez.')) return;
    setPendente(true);
    try {
      if (eu.tipoAcesso === 'dispositivo') await reivindicarPrimeiroAdminDispositivo();
      else {
        const { error } = await supabase.rpc('reivindicar_primeiro_admin');
        if (error) throw error;
      }
      avisar('Você agora é o administrador.');
      await recarregar();
    } catch (e) { avisar(traduzirErro(e), true); }
    finally { setPendente(false); }
  }
  async function solicitarNovamente() {
    setPendente(true);
    try {
      await solicitarAcessoDispositivo(eu.nome);
      window.location.reload();
    } catch (e) { avisar(traduzirErro(e), true); setPendente(false); }
  }
  const statusAparelho = estado?.status ?? eu.statusDispositivo;
  const recusado = statusAparelho === 'recusado' || statusAparelho === 'revogado' || statusAparelho === 'expirado';
  const autorizacaoVencida = statusAparelho === 'expirado' && Boolean(estado?.sessaoExpiraEm ?? eu.sessaoExpiraEm);
  // Revogado (aparelho) ou conta de e-mail sem liberação: tela travada.
  // Nenhuma navegação nem ação do caixa; só Sair ou Trocar de usuário.
  // Os dados já carregados somem porque a área logada é desmontada.
  const bloqueado = eu.existeAdmin && (eu.tipoAcesso === 'email'
    || statusAparelho === 'revogado' || statusAparelho === 'recusado');
  if (bloqueado) {
    return (
      <main className="centro"><section className="cartao estreito">
        <MarcaLogo />
        <p className="sobretitulo">Olá, {eu.nome}</p>
        <h1>Acesso revogado</h1>
        <p>Seu acesso ao caixa foi revogado{eu.tipoAcesso === 'email' ? ' ou ainda não foi liberado' : ''} pelo administrador. Você não pode ver nem alterar lançamentos, relatórios ou configurações. Fale com o administrador se isso foi um engano.</p>
        <div className="acoes">
          <button className="botao secundario" onClick={() => void sairParaTelaInicial()}>Trocar de usuário</button>
          <button className="botao primario" onClick={() => void sairParaTelaInicial(eu.tipoAcesso === 'dispositivo')}>Sair</button>
        </div>
      </section></main>
    );
  }
  return (
    <main className="centro"><section className="cartao estreito">
      <MarcaLogo />
      <p className="sobretitulo">Olá, {eu.nome}</p>
      {autorizacaoVencida ? <><h1>Autorização vencida</h1><p>O acesso sem PIN deste aparelho vale por 1 mês e venceu{estado?.sessaoExpiraEm ? <> em <strong>{formatarDataHora(estado.sessaoExpiraEm)}</strong></> : ''}. Solicite de novo abaixo e peça ao administrador para aprovar outra vez.</p><button className="botao primario grande" disabled={pendente} onClick={() => void solicitarNovamente()}>{pendente ? 'Aguarde…' : 'Solicitar nova autorização'}</button></>
      : recusado ? <><h1>Acesso não liberado</h1><p>Esta solicitação foi {statusAparelho === 'expirado' ? 'expirada' : statusAparelho}. Fale com o administrador ou solicite novamente neste aparelho.</p>{statusAparelho === 'expirado' && <button className="botao primario grande" disabled={pendente} onClick={() => void solicitarNovamente()}>{pendente ? 'Aguarde…' : 'Solicitar novamente'}</button>}</>
      : !eu.existeAdmin ? <><h1>Configuração inicial</h1><p>Esta loja ainda não tem administrador. O chefe deve confirmar abaixo para assumir a administração. Depois disso, novos aparelhos dependerão da aprovação dele.</p><button className="botao primario" disabled={pendente} onClick={() => void virarAdmin()}>{pendente ? 'Aguarde…' : 'Sou o chefe — tornar-me administrador'}</button></>
      : <><h1>Aguardando aprovação</h1><p>Peça ao administrador para aprovar este aparelho em <strong>Configurações → Solicitações de acesso</strong>. A aprovação vale por 1 mês. Esta tela atualiza sozinha.</p>
        {estado?.codigoConferencia && <p className="aviso sucesso">Código de conferência deste aparelho: <strong>{estado.codigoConferencia}</strong><br /><small>Mostre ao chefe para ele confirmar que está aprovando a pessoa certa.</small></p>}
        {estado?.expiraEm && <p className="nota">Solicitação válida até {formatarDataHora(estado.expiraEm)}.</p>}</>}
      <div className="acoes">
        <button className="botao secundario" onClick={() => { void recarregar(); void carregarEstado(); }}>Verificar novamente</button>
        {eu.tipoAcesso === 'dispositivo' ? <>
          <button className="botao fantasma" onClick={() => void sairParaTelaInicial()}>Trocar usuário</button>
          <button className="botao fantasma" onClick={() => { if (window.confirm('Sair e bloquear este aparelho? Para voltar, será preciso solicitar aprovação de novo.')) void sairParaTelaInicial(true); }}>Sair</button>
        </> : <><button className="botao fantasma" onClick={() => void sairParaTelaInicial()}>Trocar de usuário</button><button className="botao fantasma" onClick={() => void sairParaTelaInicial()}>Sair</button></>}
      </div>
    </section></main>
  );
}

function AreaLogada({ eu, recarregarEu, avisar }: { eu: Eu; recarregarEu: () => Promise<void>; avisar: (t: string, erro?: boolean) => void }) {
  const [tela, setTela] = useState<Tela>('caixa');
  // Abas já visitadas continuam montadas (escondidas): voltar não recarrega,
  // não colapsa a altura nem perde o estado. A rolagem de cada aba é
  // guardada e restaurada, sem salto para o topo.
  const [visitadas, setVisitadas] = useState<Set<Tela>>(() => new Set<Tela>(['caixa']));
  const navRef = useCarrosselAtivo<HTMLElement>(tela);
  const rolagemPorTela = useRef<Partial<Record<Tela, number>>>({});
  function trocarTela(nova: Tela) {
    if (nova === tela) return;
    rolagemPorTela.current[tela] = window.scrollY;
    setVisitadas((atual) => new Set(atual).add(nova));
    setTela(nova);
  }
  useLayoutEffect(() => {
    window.scrollTo({ top: rolagemPorTela.current[tela] ?? 0, behavior: 'instant' as ScrollBehavior });
  }, [tela]);
  const [modo, setModo] = useState<Modo>('dia');
  const [data, setData] = useState(hojeBahia());
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [linhasDia, setLinhasDia] = useState<Lancamento[]>([]);
  const [totais, setTotais] = useState<Totais>(() => somar([]));
  const [porPeriodo, setPorPeriodo] = useState<Map<string, Totais>>(new Map());
  const [fechamentos, setFechamentos] = useState<Fechamento[]>([]);
  const [metas, setMetas] = useState<Meta[]>([]);
  const [vendasAnteriores, setVendasAnteriores] = useState<VendaAnterior[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [atualizando, setAtualizando] = useState(false);
  const jaCarregouRef = useRef(false);
  const [erro, setErro] = useState<string | null>(null);
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null);
  const [totalDia, setTotalDia] = useState(0);
  const [exportando, setExportando] = useState(false);
  const seqCarga = useRef(0);
  const periodo = useMemo(() => periodoDoModo(modo, data), [modo, data]);
  const ano = partesData(data).ano;
  const mes = partesData(data).mes;

  const nomeCategoria = useCallback((id: string) => categorias.find((c) => c.id === id)?.nome ?? '—', [categorias]);
  const nomePessoa = useCallback((id: string | null) => (id ? pessoas.find((p) => p.id === id)?.nome ?? 'Usuário removido' : '—'), [pessoas]);

  const carregarCadastros = useCallback(async (seq: number) => {
    const [cats, pes] = await Promise.all([listarCategorias(), listarPessoas()]);
    if (seq !== seqCarga.current) return;
    setCategorias(cats); setPessoas(pes);
  }, []);

  const carregarPeriodo = useCallback(async (seq: number) => {
    const filtros: Filtros = { inicio: periodo.inicio, fim: periodo.fim };
    const [resumoTotal, resumoGrupo, fechs, mets, anteriores, dia] = await Promise.all([
      resumo(filtros, 'total'),
      modo === 'dia' ? Promise.resolve([]) : resumo(filtros, modo === 'mes' ? 'dia' : 'mes'),
      listarFechamentos(periodo.inicio, periodo.fim),
      listarMetas(ano),
      listarVendasAnteriores(ano),
      modo === 'dia' ? buscarLancamentos(filtros, 1, 1000) : Promise.resolve({ linhas: [] as Lancamento[], total: 0 }),
    ]);
    if (seq !== seqCarga.current) return;
    setTotais(somar(resumoTotal));
    setPorPeriodo(agruparPorPeriodo(resumoGrupo));
    setFechamentos(fechs); setMetas(mets); setVendasAnteriores(anteriores); setLinhasDia(dia.linhas); setTotalDia(dia.total);
    setAtualizadoEm(new Date());
  }, [ano, modo, periodo.fim, periodo.inicio]);

  const recarregarTudo = useCallback(async (mostrarCarga = false, silencioso = false) => {
    // Trocar Dia/Mês/Ano não desmonta a lista: os dados anteriores ficam
    // visíveis, só esmaecidos, até os novos chegarem. Colapsar para um
    // "Carregando..." encolhia a página e puxava a rolagem para o topo.
    if (mostrarCarga && !jaCarregouRef.current) setCarregando(true);
    else if (!silencioso) setAtualizando(true);
    const seq = ++seqCarga.current;
    try {
      setErro(null);
      await Promise.all([carregarCadastros(seq), carregarPeriodo(seq)]);
      if (seq === seqCarga.current) jaCarregouRef.current = true;
    }
    catch (e) { if (seq === seqCarga.current) setErro(traduzirErro(e)); }
    finally { if (seq === seqCarga.current) { setCarregando(false); setAtualizando(false); } }
  }, [carregarCadastros, carregarPeriodo]);

  useEffect(() => { void recarregarTudo(true); }, [recarregarTudo]);

  // Auditoria: registra a entrada uma vez por sessão do navegador.
  // Conta de e-mail também fica lembrada neste aparelho (só o e-mail).
  useEffect(() => {
    void registrarLoginUmaVez(`${eu.tipoAcesso}:${eu.id}`);
    if (eu.tipoAcesso === 'email' && eu.email) lembrarEmail(eu.email);
  }, [eu.id, eu.tipoAcesso, eu.email]);

  useEffect(() => {
    let timer: number | undefined;
    const tocar = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void recarregarTudo(false, true), 300); };
    const canal = supabase.channel(`caixa-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'lancamentos' }, tocar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fechamentos' }, tocar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'metas' }, tocar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'vendas_anteriores' }, tocar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categorias' }, tocar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'comprovantes_lancamentos' }, tocar)
      .subscribe();
    // Realtime é o caminho principal; o polling é só reserva. 45s e pausa com
    // a aba oculta reduzem a pressão sobre o banco (e o risco de bloqueio
    // anti-bot/rate limit no host atual) sem deixar a tela velha.
    const intervalo = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void recarregarTudo(false, true); void recarregarEu();
    }, 45000);
    // Revogação precisa derrubar a tela rápido: confere o papel a cada 10s.
    // Ao perder o papel, a área logada desmonta e os dados somem da tela.
    const intervaloPapel = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void recarregarEu();
    }, 10000);
    const aoFocar = () => { void recarregarEu(); };
    const aoVoltar = () => { if (document.visibilityState === 'visible') { void recarregarTudo(false, true); void recarregarEu(); } };
    window.addEventListener('focus', aoFocar);
    document.addEventListener('visibilitychange', aoVoltar);
    return () => { window.clearTimeout(timer); window.clearInterval(intervalo); window.clearInterval(intervaloPapel); window.removeEventListener('focus', aoFocar); document.removeEventListener('visibilitychange', aoVoltar); void supabase.removeChannel(canal); };
  }, [recarregarEu, recarregarTudo]);

  const hoje = hojeBahia();
  const noLimiteFuturo = modo === 'dia' ? data >= hoje : modo === 'mes' ? data.slice(0, 7) >= hoje.slice(0, 7) : ano >= partesData(hoje).ano;
  function definirData(nova: string) {
    if (dataFutura(nova, hoje)) {
      avisar('Dia futuro ainda não pode ser aberto para lançamento. Espere o dia chegar.', true);
      return;
    }
    setData(nova);
  }
  function navegar(n: number) {
    const nova = modo === 'dia' ? somarDias(data, n) : modo === 'mes' ? somarMeses(data, n) : `${ano + n}-${String(mes).padStart(2, '0')}-01`;
    // Mês/ano futuros começam depois de hoje; definirData barra a virada.
    definirData(nova);
  }

  const valoresAnterioresAtual = modo === 'mes'
    ? valorAnterioresMes(vendasAnteriores, ano, mes)
    : modo === 'ano'
      ? somaAnterioresAno(vendasAnteriores, ano)
      : 0;

  async function exportarPeriodo() {
    if (exportando) return;
    setExportando(true);
    try {
      const linhas = await exportarLancamentos({ inicio: periodo.inicio, fim: periodo.fim });
      baixarArquivo(`ion-eletric-${periodo.inicio}-a-${periodo.fim}.csv`, gerarCsv(
        paraCsv(linhas, nomeCategoria, nomePessoa),
        valoresAnterioresAtual > 0 ? [{ rotulo: periodo.titulo, valor: valoresAnterioresAtual }] : [],
      ));
      avisar(`Exportação pronta: ${linhas.length} lançamento(s). Guarde o arquivo no SharePoint para backup.`);
    } catch (e) { avisar(traduzirErro(e), true); }
    finally { setExportando(false); }
  }

  async function copiarResumo() {
    const texto = resumoTexto(`Ion Eletric · Caixa da Loja — ${periodo.titulo}`, totais, atualizadoEm ? `Atualizado em ${formatarDataHora(atualizadoEm.toISOString())}` : undefined, valoresAnterioresAtual);
    try { await navigator.clipboard.writeText(texto); avisar('Resumo copiado.'); }
    catch { avisar('Não foi possível copiar automaticamente.', true); }
  }

  const fechamentoDia = fechamentos.find((f) => f.data === data);
  const metaAtual = metas.find((m) => m.mes === (modo === 'ano' ? 0 : mes));

  return (
    <div className="app">
      <header className="topo">
        <div className="topo-interno">
          <MarcaLogo compacta />
          <nav ref={navRef} className="nav-principal carrossel" aria-label="Principal">
            <button className={tela === 'caixa' ? 'ativo' : ''} onClick={() => trocarTela('caixa')}>Caixa</button>
            <button className={tela === 'historico' ? 'ativo' : ''} onClick={() => trocarTela('historico')}>Agrupado</button>
            <button className={tela === 'relatorios' ? 'ativo' : ''} onClick={() => trocarTela('relatorios')}>Relatórios</button>
            <button className={tela === 'busca' ? 'ativo' : ''} onClick={() => trocarTela('busca')}>Busca</button>
            <button className={tela === 'configuracoes' ? 'ativo' : ''} onClick={() => trocarTela('configuracoes')}>Configurações</button>
          </nav>
          <div className="usuario"><span><strong>{eu.nome}</strong><small>{rotuloPapel(eu.papel)}</small></span><button className="botao secundario pequeno" onClick={() => void sairParaTelaInicial()}>Trocar usuário</button><button className="botao primario pequeno" onClick={() => { if (eu.tipoAcesso !== 'dispositivo' || window.confirm('Sair e bloquear este aparelho? Para voltar, será preciso solicitar aprovação de novo.')) void sairParaTelaInicial(eu.tipoAcesso === 'dispositivo'); }}>Sair</button></div>
        </div>
      </header>

      <main className="conteudo">
        {erro && <div className="aviso erro" role="alert">{erro} <button onClick={() => void recarregarTudo(true)}>Tentar de novo</button></div>}
        {eu.tipoAcesso === 'dispositivo' && eu.sessaoExpiraEm && (() => {
          const dias = Math.ceil((Date.parse(eu.sessaoExpiraEm) - Date.now()) / 86_400_000);
          return dias <= 3 ? (
            <div className="aviso alerta" role="status">
              {dias <= 0
                ? 'Sua autorização sem PIN vence hoje. '
                : `Sua autorização sem PIN vence em ${dias} dia${dias === 1 ? '' : 's'} (${formatarDataHora(eu.sessaoExpiraEm)}). `}
              Depois do vencimento será preciso solicitar e o administrador aprovar de novo.
            </div>
          ) : null;
        })()}
        {visitadas.has('historico') && <div className="tela" hidden={tela !== 'historico'}><HistoricoAgrupado categorias={categorias} pessoas={pessoas} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} eu={eu} avisar={avisar} recarregar={() => recarregarTudo(false)} /></div>}
        {visitadas.has('relatorios') && <div className="tela" hidden={tela !== 'relatorios'}><Suspense fallback={<div className="esqueleto-bloco esqueleto-tela" role="status" aria-label="Carregando relatórios" />}><Relatorios categorias={categorias} pessoas={pessoas} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} avisar={avisar} /></Suspense></div>}
        {visitadas.has('busca') && <div className="tela" hidden={tela !== 'busca'}><Busca categorias={categorias} pessoas={pessoas} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} eu={eu} avisar={avisar} recarregar={() => recarregarTudo(false)} /></div>}
        {visitadas.has('configuracoes') && <div className="tela" hidden={tela !== 'configuracoes'}><Configuracoes eu={eu} categorias={categorias} pessoas={pessoas} metas={metas} vendasAnteriores={vendasAnteriores} ano={ano} mes={mes} avisar={avisar} recarregar={() => recarregarTudo(false)} recarregarEu={recarregarEu} /></div>}
        <div className="tela" hidden={tela !== 'caixa'}>
          <>
            <section className="cabecalho-periodo cabecalho-centrado cabecalho-visao">
              <div>
                <p className="sobretitulo">Visão {modo === 'dia' ? 'do dia' : modo === 'mes' ? 'do mês' : 'do ano'}</p>
                <h1><span key={periodo.titulo} className="titulo-troca">{periodo.titulo}</span></h1>
                <p className={`atualizado${atualizando ? ' atualizando' : ''}`}>{atualizadoEm ? `Atualizado às ${formatarHora(atualizadoEm.toISOString())} · horário da Bahia` : 'Atualizando…'}</p>
              </div>
              <div className="controles-periodo">
                <div className="segmentado" aria-label="Período">
                  {(['dia', 'mes', 'ano'] as Modo[]).map((m) => <button key={m} aria-pressed={modo === m} className={modo === m ? 'ativo' : ''} onClick={() => setModo(m)}>{m === 'dia' ? 'Dia' : m === 'mes' ? 'Mês' : 'Ano'}</button>)}
                </div>
                <div className="navegacao-data">
                  <button className="botao secundario pequeno" onClick={() => navegar(-1)} aria-label="Período anterior">←</button>
                  <input type={modo === 'ano' ? 'number' : modo === 'mes' ? 'month' : 'date'} value={modo === 'ano' ? ano : modo === 'mes' ? data.slice(0, 7) : data} min={modo === 'ano' ? 2000 : undefined} max={modo === 'ano' ? partesData(hoje).ano : modo === 'mes' ? hoje.slice(0, 7) : hoje} onChange={(e) => { const v = e.target.value; if (!v) return; definirData(modo === 'ano' ? `${v}-${String(mes).padStart(2, '0')}-01` : modo === 'mes' ? `${v}-01` : v); }} aria-label="Escolher período" />
                  <button className="botao secundario pequeno" disabled={noLimiteFuturo} onClick={() => navegar(1)} aria-label="Próximo período" title={noLimiteFuturo ? 'Dia futuro ainda não chegou' : undefined}>→</button>
                  <button className="botao fantasma pequeno botao-hoje" onClick={() => { setData(hojeBahia()); setModo('dia'); }}>Hoje</button>
                </div>
              </div>
            </section>

            {modo === 'dia' && <><SemanaAtual data={data} eu={eu} fechamentos={fechamentos} abrirDia={setData} /><NovoLancamento euId={eu.id} data={data} categorias={categorias.filter((c) => c.ativa)} bloqueado={(Boolean(fechamentoDia) && eu.papel !== 'admin') || !podeLancarNaData(data, eu.papel)} fechado={Boolean(fechamentoDia)} futuro={dataFutura(data)} foraDaSemana={!podeLancarNaData(data, eu.papel)} avisar={avisar} recarregar={() => recarregarTudo(false)} /></>}
            <PainelTotais totais={totais} atualizando={atualizando} />
            {modo !== 'dia' && <CartaoMeta titulo={modo === 'mes' ? `Meta de ${nomeMes(mes)}` : `Meta de ${ano}`} entradasSite={totais.entradas} valoresAnteriores={valoresAnterioresAtual} meta={metaAtual?.valor} admin={eu.papel === 'admin'} abrirConfig={() => trocarTela('configuracoes')} />}

            <section className="barra-acoes cartao">
              <div><strong>Resumo e backup</strong><span>Exporte para Excel/CSV e guarde no SharePoint.</span></div>
              <div className="acoes">
                <button className="botao secundario" onClick={() => void copiarResumo()}>Copiar resumo</button>
                <button className="botao secundario" disabled={exportando} onClick={() => void exportarPeriodo()}>{exportando ? 'Exportando…' : 'Exportar CSV'}</button>
                {modo === 'dia' && eu.papel === 'admin' && <FechamentoDia euId={eu.id} data={data} fechamento={fechamentoDia} totais={totais} titulo={periodo.titulo} avisar={avisar} recarregar={() => recarregarTudo(false)} />}
              </div>
            </section>

            {carregando ? <div className="esqueleto-bloco esqueleto-lista" role="status" aria-label="Carregando lançamentos" /> : (
            <div key={`${modo}-${data}`} className={`troca-conteudo${atualizando ? ' conteudo-atualizando' : ''}`} aria-busy={atualizando}>
            {modo === 'dia' ? (
              <>{totalDia > linhasDia.length && <p className="aviso" role="status">Mostrando {linhasDia.length} de {totalDia} lançamentos deste dia. Use a Busca para ver todos; os totais acima já consideram todos.</p>}<ListaLancamentos linhas={linhasDia} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} eu={eu} diasFechados={new Set(fechamentoDia ? [data] : [])} categorias={categorias} avisar={avisar} recarregar={() => recarregarTudo(false)} vazio="Nenhum lançamento neste dia. Use a linha de lançamento acima para registrar o primeiro." /></>
            ) : modo === 'mes' ? (
              <VisaoMes data={data} porPeriodo={porPeriodo} fechamentos={fechamentos} valoresAnteriores={valoresAnterioresAtual} abrirDia={(d) => { if (dataFutura(d)) return; setData(d); setModo('dia'); }} />
            ) : (
              <VisaoAno ano={ano} porPeriodo={porPeriodo} metas={metas} vendasAnteriores={vendasAnteriores} abrirMes={(m) => { const nova = `${ano}-${String(m).padStart(2, '0')}-01`; if (dataFutura(nova)) return; setData(nova); setModo('mes'); }} />
            )}
            </div>
            )}
          </>
        </div>
      </main>
      <footer><img className="footer-logo" src="/ion-electric-logo.webp" alt="Íon Electric" width={780} height={218} loading="lazy" decoding="async" /><span>Dados salvos em banco na nuvem · Exportação CSV para backup no SharePoint/Excel</span></footer>
    </div>
  );
}

function SemanaAtual({ data, eu, fechamentos, abrirDia }: { data: string; eu: Eu; fechamentos: Fechamento[]; abrirDia: (d: string) => void }) {
  const hoje = hojeBahia();
  const dias = diasSemanaAtual(hoje);
  const fechados = new Set(fechamentos.map((f) => f.data));
  const semanaRef = useCarrosselAtivo<HTMLElement>(data);
  return <section ref={semanaRef} className="semana-atual carrossel" aria-label="Dias da semana atual">
    {dias.map((d) => {
      const futuro = d > hoje;
      const bloqueado = futuro;
      return <button key={d} type="button" disabled={bloqueado} className={`${d === data ? 'ativo' : ''}${futuro ? ' futuro' : ''}`.trim()} onClick={() => abrirDia(d)} title={futuro ? `${formatarData(d)} · dia futuro, ainda não chegou` : formatarData(d)} aria-label={futuro ? `${formatarData(d)}, dia futuro bloqueado` : formatarData(d)}>
        {diaDaSemanaCurto(d)} {partesData(d).dia}{d === hoje ? ' · hoje' : ''}{fechados.has(d) ? ' 🔒' : ''}
      </button>;
    })}
  </section>;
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

function CartaoMeta({ titulo, entradasSite, valoresAnteriores, meta, admin, abrirConfig }: { titulo: string; entradasSite: number; valoresAnteriores: number; meta?: number; admin: boolean; abrirConfig: () => void }) {
  const totalConsiderado = entradasSite + valoresAnteriores;
  const detalhe = (
    <div className="meta-detalhe" aria-label="Composição do total considerado para a meta">
      <span><i className="meta-ponto site" aria-hidden="true" />No site<strong><ValorBRL valor={entradasSite} /></strong></span>
      <span><i className="meta-ponto anteriores" aria-hidden="true" />Valores anteriores<strong><ValorBRL valor={valoresAnteriores} /></strong></span>
      <span>Total considerado<strong><ValorBRL valor={totalConsiderado} /></strong></span>
    </div>
  );
  if (!meta) return <section className="cartao meta"><div className="meta-cabecalho"><div><p className="sobretitulo">{titulo} · entradas brutas</p><h2><ValorBRL valor={totalConsiderado} /> <span>considerados</span></h2></div></div>{detalhe}<p>Nenhuma meta cadastrada para este período.</p>{admin && <div className="acoes"><button className="botao secundario" onClick={abrirConfig}>Cadastrar meta ou valores anteriores</button></div>}</section>;
  const p = progressoMetaComAnteriores(entradasSite, valoresAnteriores, meta);
  const larguraSite = Math.min(100, (entradasSite / meta) * 100);
  const larguraAnteriores = Math.min(100 - larguraSite, (valoresAnteriores / meta) * 100);
  return <section className="cartao meta"><div className="meta-cabecalho"><div><p className="sobretitulo">{titulo} · entradas brutas</p><h2><ValorBRL valor={p.totalConsiderado} /> <span>de {formatarBRL(meta)}</span></h2></div><strong className={p.atingida ? 'meta-ok' : ''}><ValorPercentual valor={p.percentual} /></strong></div><div className="barra-progresso barra-progresso-segmentada" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(100, p.percentual))} aria-label={`Meta ${p.percentual.toFixed(1)} por cento: ${formatarBRL(entradasSite)} no site e ${formatarBRL(valoresAnteriores)} de valores anteriores`}><span className="segmento-site" style={{ width: `${larguraSite}%` }} /><span className="segmento-anteriores" style={{ width: `${larguraAnteriores}%` }} /></div>{detalhe}<p>{p.atingida ? 'Meta atingida. 🎉' : <>Faltam <ValorBRL valor={p.restante} /> para atingir a meta.</>}</p></section>;
}


function SeletorComprovante({ arquivo, aoMudar, disabled, avisar, titulo = 'Comprovante da saída (opcional)' }: {
  arquivo: ArquivoComprovante | null;
  aoMudar: (arquivo: ArquivoComprovante | null) => void;
  disabled?: boolean;
  avisar: (t: string, erro?: boolean) => void;
  titulo?: string;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const arquivoRef = useRef<HTMLInputElement>(null);
  const [preparando, setPreparando] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!arquivo || !ehImagemComprovante(arquivo.tipoMime)) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(arquivo.blob);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [arquivo]);

  async function escolher(file: File | undefined) {
    if (!file) return;
    setPreparando(true);
    try {
      const preparado = await prepararComprovante(file);
      aoMudar(preparado);
      avisar(preparado.comprimido
        ? `Foto preparada e reduzida para ${formatarTamanhoArquivo(preparado.tamanhoBytes)}, mantendo a leitura.`
        : 'Comprovante pronto para enviar.');
    } catch (e) {
      avisar(e instanceof Error ? e.message : traduzirErro(e), true);
    } finally {
      setPreparando(false);
      if (cameraRef.current) cameraRef.current.value = '';
      if (arquivoRef.current) arquivoRef.current.value = '';
    }
  }

  return (
    <div className="seletor-comprovante">
      <div className="seletor-comprovante-cabecalho">
        <strong>{titulo}</strong>
        <span>Foto ou PDF de até 10 MB. Foto grande é reduzida sem perder a leitura.</span>
      </div>
      <input
        ref={cameraRef}
        className="sr-only"
        type="file"
        accept="image/*"
        capture="environment"
        disabled={disabled || preparando}
        onChange={(e) => void escolher(e.target.files?.[0])}
        aria-label="Tirar foto do comprovante"
      />
      <input
        ref={arquivoRef}
        className="sr-only"
        type="file"
        accept={ACEITE_COMPROVANTE}
        disabled={disabled || preparando}
        onChange={(e) => void escolher(e.target.files?.[0])}
        aria-label="Importar comprovante do aparelho"
      />
      {arquivo ? (
        <div className="comprovante-selecionado">
          {preview
            ? <img src={preview} alt="Prévia do comprovante selecionado" />
            : <span className="comprovante-icone" aria-hidden="true">{arquivo.tipoMime === 'application/pdf' ? 'PDF' : 'IMG'}</span>}
          <span className="comprovante-selecionado-texto">
            <strong>{arquivo.nomeOriginal}</strong>
            <small>{formatarTamanhoArquivo(arquivo.tamanhoBytes)}{arquivo.comprimido ? ' · foto reduzida' : ''}</small>
          </span>
          <span className="acoes">
            <button type="button" className="botao secundario pequeno" disabled={disabled || preparando} onClick={() => arquivoRef.current?.click()}>Trocar</button>
            <button type="button" className="botao fantasma pequeno perigo-texto" disabled={disabled || preparando} onClick={() => aoMudar(null)}>Remover seleção</button>
          </span>
        </div>
      ) : (
        <div className="acoes seletor-comprovante-acoes">
          <button type="button" className="botao secundario" disabled={disabled || preparando} onClick={() => cameraRef.current?.click()}>
            {preparando ? 'Preparando…' : '📷 Tirar foto'}
          </button>
          <button type="button" className="botao secundario" disabled={disabled || preparando} onClick={() => arquivoRef.current?.click()}>
            Importar arquivo
          </button>
        </div>
      )}
    </div>
  );
}

function VisualizadorComprovante({ lancamento, nomePessoa, fechar, avisar }: {
  lancamento: Lancamento;
  nomePessoa: (id: string | null) => string;
  fechar: () => void;
  avisar: (t: string, erro?: boolean) => void;
}) {
  const comprovante = lancamento.comprovante;
  const [url, setUrl] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [previewFalhou, setPreviewFalhou] = useState(false);

  const carregar = useCallback(async () => {
    if (!comprovante) return;
    setCarregando(true);
    setErro(null);
    setPreviewFalhou(false);
    try {
      setUrl(await urlAssinadaComprovante(comprovante.caminho, 300));
    } catch (e) {
      setErro(traduzirErro(e));
    } finally {
      setCarregando(false);
    }
  }, [comprovante]);

  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => {
    const tecla = (ev: KeyboardEvent) => { if (ev.key === 'Escape') fechar(); };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [fechar]);

  if (!comprovante) return null;

  async function abrirNovaAba() {
    try {
      const nova = await urlAssinadaComprovante(comprovante!.caminho, 300);
      const janela = window.open(nova, '_blank', 'noopener,noreferrer');
      if (!janela) avisar('O navegador bloqueou a nova aba. Use o botão Baixar ou permita pop-ups para este site.', true);
    } catch (e) {
      avisar(traduzirErro(e), true);
    }
  }

  async function baixar() {
    try {
      const nova = await urlAssinadaComprovante(comprovante!.caminho, 300, comprovante!.nome_original);
      const janela = window.open(nova, '_blank', 'noopener,noreferrer');
      if (!janela) window.location.assign(nova);
    } catch (e) {
      avisar(traduzirErro(e), true);
    }
  }

  return (
    <div className="modal-fundo visualizador-fundo" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) fechar(); }}>
      <section className="modal visualizador-comprovante" role="dialog" aria-modal="true" aria-labelledby="comprovante-titulo">
        <div className="modal-cabecalho">
          <div>
            <h2 id="comprovante-titulo">Comprovante da saída</h2>
            <p className="nota">{formatarBRL(lancamento.valor)} · {formatarData(lancamento.data)}{lancamento.descricao ? ` · ${lancamento.descricao}` : ''}</p>
          </div>
          <button className="botao fantasma" onClick={fechar} aria-label="Fechar comprovante">✕</button>
        </div>
        <div className="visualizador-area">
          {carregando && <p className="carregando">Abrindo comprovante…</p>}
          {!carregando && erro && (
            <div className="aviso erro" role="alert">
              {erro} <button onClick={() => void carregar()}>Tentar de novo</button>
            </div>
          )}
          {!carregando && !erro && url && comprovante.tipo_mime === 'application/pdf' && (
            <iframe className="visualizador-pdf" src={url} title={`PDF do comprovante ${comprovante.nome_original}`} />
          )}
          {!carregando && !erro && url && ehImagemComprovante(comprovante.tipo_mime) && !previewFalhou && (
            <img className="visualizador-imagem" src={url} alt={`Comprovante ${comprovante.nome_original}`} onError={() => setPreviewFalhou(true)} />
          )}
          {!carregando && !erro && previewFalhou && (
            <div className="visualizador-sem-preview">
              <span className="comprovante-icone grande" aria-hidden="true">IMG</span>
              <p>Este aparelho não mostrou a prévia desta imagem. Abra em nova aba ou baixe o arquivo.</p>
            </div>
          )}
        </div>
        <dl className="comprovante-detalhes">
          <div><dt>Arquivo</dt><dd>{comprovante.nome_original}</dd></div>
          <div><dt>Tamanho</dt><dd>{formatarTamanhoArquivo(comprovante.tamanho_bytes)}</dd></div>
          <div><dt>Enviado por</dt><dd>{nomePessoa(comprovante.atualizado_por)}</dd></div>
          <div><dt>Atualizado em</dt><dd>{comprovante.atualizado_em ? formatarDataHora(comprovante.atualizado_em) : '—'}</dd></div>
        </dl>
        <p className="nota">Arquivo privado: o link de abertura é temporário e expira em poucos minutos.</p>
        <div className="acoes visualizador-acoes">
          <button type="button" className="botao secundario" onClick={() => void carregar()}>Atualizar link</button>
          <button type="button" className="botao secundario" onClick={() => void baixar()}>Baixar</button>
          <button type="button" className="botao primario" onClick={() => void abrirNovaAba()}>Abrir em nova aba</button>
        </div>
      </section>
    </div>
  );
}

function NovoLancamento({ euId, data, categorias, bloqueado, fechado, futuro, foraDaSemana, avisar, recarregar }: { euId: string; data: string; categorias: Categoria[]; bloqueado: boolean; fechado: boolean; futuro?: boolean; foraDaSemana?: boolean; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void> }) {
  const [tipo, setTipo] = useState<Tipo>('entrada');
  const [valor, setValor] = useState('');
  const [forma, setForma] = useState<Forma>('pix');
  const [descricao, setDescricao] = useState('');
  const [categoriaId, setCategoriaId] = useState('');
  const [parcelas, setParcelas] = useState('1');
  const [salvando, setSalvando] = useState(false);
  const [arquivoComprovante, setArquivoComprovante] = useState<ArquivoComprovante | null>(null);
  const [pendenteEnvio, setPendenteEnvio] = useState<{ lancamentoId: string; arquivo: ArquivoComprovante; valor: number } | null>(null);
  const [reenviando, setReenviando] = useState(false);
  const valorRef = useRef<HTMLInputElement>(null);
  const clientIdRef = useRef(crypto.randomUUID());
  const categoriaManualRef = useRef(false);

  useEffect(() => {
    if (categorias.length && (!categoriaId || !categorias.some((c) => c.id === categoriaId) || !categoriaManualRef.current)) {
      const preferida = categorias.find((c) => c.nome === (tipo === 'entrada' ? 'Venda' : 'Despesa operacional')) ?? categorias[0];
      setCategoriaId(preferida.id);
    }
  }, [categorias, categoriaId, tipo]);

  useEffect(() => { if (window.matchMedia('(pointer: fine)').matches) valorRef.current?.focus(); }, [data]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (salvando || bloqueado) return;
    const numero = parseValor(valor);
    const qtdParcelas = forma === 'credito' ? Number(parcelas) : null;
    const erro = validarLancamento({ tipo, forma, valor: numero, parcelas: qtdParcelas, descricao });
    if (erro) return avisar(erro, true);
    if (!categoriaId || !categorias.some((c) => c.id === categoriaId)) return avisar('Escolha uma categoria ativa.', true);
    setSalvando(true);
    let lancamentoId: string | null = null;
    let error: unknown = null;
    try {
      const resultado = await supabase.from('lancamentos').insert({
        client_id: clientIdRef.current,
        data, tipo, valor: numero, forma,
        parcelas: forma === 'credito' ? qtdParcelas : null,
        descricao: descricao.trim(), categoria_id: categoriaId, criado_por: euId,
      }).select('id').single();
      error = resultado.error;
      lancamentoId = (resultado.data as { id?: string } | null)?.id ?? null;
    } catch (e) { error = e; }
    if (error || !lancamentoId) {
      setSalvando(false);
      return avisar(error ? traduzirErro(error) : 'Não foi possível confirmar o lançamento salvo.', true);
    }

    clientIdRef.current = crypto.randomUUID();
    const arquivoParaEnviar = tipo === 'saida' ? arquivoComprovante : null;
    setValor(''); setDescricao(''); setParcelas('1'); setArquivoComprovante(null);

    if (arquivoParaEnviar) {
      try {
        await enviarComprovante(lancamentoId, arquivoParaEnviar);
        avisar(`Saída de ${formatarBRL(numero ?? 0)} registrada com comprovante.`);
      } catch (e) {
        // O lançamento já está salvo; o comprovante fica pendente para
        // tentar de novo sem redigitar a saída.
        setPendenteEnvio({ lancamentoId, arquivo: arquivoParaEnviar, valor: numero ?? 0 });
        avisar(`Saída de ${formatarBRL(numero ?? 0)} salva, mas o comprovante não subiu: ${traduzirErro(e)} Toque em “Tentar enviar comprovante”.`, true);
      }
    } else {
      avisar(`${rotuloTipo(tipo)} de ${formatarBRL(numero ?? 0)} registrada.`);
    }
    setSalvando(false);
    await recarregar();
    valorRef.current?.focus();
  }

  async function reenviarComprovante() {
    if (!pendenteEnvio || reenviando) return;
    setReenviando(true);
    try {
      await enviarComprovante(pendenteEnvio.lancamentoId, pendenteEnvio.arquivo);
      avisar(`Comprovante da saída de ${formatarBRL(pendenteEnvio.valor)} enviado.`);
      setPendenteEnvio(null);
      await recarregar();
    } catch (e) {
      avisar(`O comprovante ainda não subiu: ${traduzirErro(e)} A saída continua salva; você também pode anexar depois em Editar.`, true);
    } finally {
      setReenviando(false);
    }
  }

  return (
    <section className="novo-lancamento" aria-labelledby="novo-lancamento-titulo">
      <div className="novo-cabecalho"><h2 id="novo-lancamento-titulo">Novo lançamento</h2><span>{fechado ? (bloqueado ? 'Dia fechado' : 'Dia fechado · administrador pode lançar') : formatarData(data)}</span></div>
      <form onSubmit={enviar} className="linha-lancamento">
        <div className="segmentado tipo" aria-label="Tipo do lançamento">
          <button type="button" className={tipo === 'entrada' ? 'ativo entrada' : ''} onClick={() => { categoriaManualRef.current = false; setTipo('entrada'); setArquivoComprovante(null); }} aria-pressed={tipo === 'entrada'}>Entrada</button>
          <button type="button" className={tipo === 'saida' ? 'ativo saida' : ''} onClick={() => { categoriaManualRef.current = false; setTipo('saida'); }} aria-pressed={tipo === 'saida'}>Saída</button>
        </div>
        <label className="campo-valor"><span>Valor</span><input ref={valorRef} inputMode="decimal" autoComplete="off" placeholder="0,00" value={valor} disabled={bloqueado} onChange={(e) => setValor(e.target.value)} /></label>
        <label><span>Forma</span><select value={forma} disabled={bloqueado} onChange={(e) => setForma(e.target.value as Forma)}>{FORMAS.map((f) => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}</select></label>
        {forma === 'credito' && <label className="campo-parcelas"><span>Parcelas</span><input type="number" min="1" max="24" value={parcelas} disabled={bloqueado} onChange={(e) => setParcelas(e.target.value)} /></label>}
        <label className="campo-descricao"><span>Descrição</span><input maxLength={200} placeholder="Ex.: venda balcão, fornecedor…" value={descricao} disabled={bloqueado} onChange={(e) => setDescricao(e.target.value)} /></label>
        <label><span>Categoria</span><select value={categoriaId} disabled={bloqueado} onChange={(e) => { categoriaManualRef.current = true; setCategoriaId(e.target.value); }}>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
        <button className="botao primario ok" disabled={salvando || bloqueado}>{salvando ? '…' : 'OK'}</button>
      </form>
      {tipo === 'saida' && (
        <SeletorComprovante
          arquivo={arquivoComprovante}
          aoMudar={setArquivoComprovante}
          disabled={bloqueado || salvando}
          avisar={avisar}
        />
      )}
      {pendenteEnvio && (
        <div className="comprovante-pendente" role="alert">
          <span>
            <strong>Saída salva sem comprovante.</strong>
            <small>{pendenteEnvio.arquivo.nomeOriginal} · {formatarTamanhoArquivo(pendenteEnvio.arquivo.tamanhoBytes)}</small>
          </span>
          <span className="acoes">
            <button type="button" className="botao primario pequeno" disabled={reenviando} onClick={() => void reenviarComprovante()}>
              {reenviando ? 'Enviando…' : 'Tentar enviar comprovante'}
            </button>
            <button type="button" className="botao fantasma pequeno" disabled={reenviando} onClick={() => setPendenteEnvio(null)}>Deixar para depois</button>
          </span>
        </div>
      )}
      {tipo === 'entrada' && forma === 'dinheiro' && <div className="valores-rapidos"><span>Dinheiro: múltiplos de R$ 50</span>{VALORES_RAPIDOS_DINHEIRO.map((v) => <button key={v} type="button" onClick={() => { setValor(String(v)); valorRef.current?.focus(); }}>{formatarBRL(v)}</button>)}</div>}
      {bloqueado && <p className="nota">{futuro ? 'Dia futuro: o lançamento libera quando o dia chegar.' : foraDaSemana ? 'Funcionário só pode lançar do sábado da semana atual até hoje.' : 'Este dia está fechado. Só o administrador pode lançar ou alterar.'}</p>}
    </section>
  );
}

export function ListaLancamentos({ linhas, nomeCategoria, nomePessoa, eu, diasFechados, categorias, avisar, recarregar, vazio, mostrarData = false }: { linhas: Lancamento[]; nomeCategoria: (id: string) => string; nomePessoa: (id: string | null) => string; eu: Eu; diasFechados: Set<string>; categorias: Categoria[]; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void>; vazio: string; mostrarData?: boolean }) {
  const [editando, setEditando] = useState<Lancamento | null>(null);
  const [visualizando, setVisualizando] = useState<Lancamento | null>(null);
  const [miniaturas, setMiniaturas] = useState<Map<string, string>>(new Map());

  const caminhosMiniatura = linhas
    .filter((l) => l.tipo === 'saida' && l.comprovante && ['image/jpeg', 'image/png', 'image/webp'].includes(l.comprovante.tipo_mime))
    .map((l) => l.comprovante!.caminho);
  const chaveMiniaturas = caminhosMiniatura.join('|');

  useEffect(() => {
    let ativo = true;
    if (!caminhosMiniatura.length) {
      setMiniaturas(new Map());
      return;
    }
    urlsAssinadasComprovantes(caminhosMiniatura, 600)
      .then((mapa) => { if (ativo) setMiniaturas(mapa); })
      .catch(() => { if (ativo) setMiniaturas(new Map()); });
    return () => { ativo = false; };
    // chaveMiniaturas resume os caminhos; linhas muda a cada recarga.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveMiniaturas]);

  async function excluir(l: Lancamento) {
    const temComprovante = l.tipo === 'saida' && Boolean(l.comprovante);
    if (!window.confirm(`Excluir ${rotuloTipo(l.tipo).toLowerCase()} de ${formatarBRL(l.valor)} (${rotuloForma(l.forma)})${temComprovante ? ' e o comprovante anexado' : ''}?`)) return;
    try {
      const { error } = await supabase.from('lancamentos').delete().eq('id', l.id);
      if (error) {
        avisar(traduzirErro(error), true);
        return;
      }
      let limpezaFalhou = false;
      if (temComprovante && l.comprovante) {
        limpezaFalhou = !(await apagarObjetoComprovante(l.comprovante.caminho));
      }
      avisar(limpezaFalhou
        ? 'Lançamento excluído. O arquivo do comprovante ficou sem vínculo e inacessível.'
        : 'Lançamento excluído.');
      await recarregar();
    } catch (e) { avisar(traduzirErro(e), true); }
  }
  if (!linhas.length) return <section className="cartao vazio"><strong>Nada por aqui ainda</strong><p>{vazio}</p></section>;
  return (
    <section className="cartao tabela-cartao" aria-label="Lançamentos">
      <div className="tabela-rolagem"><table>
        <thead><tr><th>{mostrarData ? 'Data e hora' : 'Hora'}</th><th>Tipo</th><th className="numero">Valor</th><th>Forma</th><th>Descrição</th><th>Comprovante</th><th>Categoria</th><th>Quem lançou</th><th><span className="sr-only">Ações</span></th></tr></thead>
        <tbody>{linhas.map((l) => {
          const podeAlterar = eu.papel === 'admin' || (l.criado_por === eu.id && !diasFechados.has(l.data) && podeLancarNaData(l.data, eu.papel));
          const comprovante = l.tipo === 'saida' ? l.comprovante : null;
          const miniatura = comprovante ? miniaturas.get(comprovante.caminho) : undefined;
          return <tr key={l.id}>
            <td className="hora">{mostrarData ? `${formatarData(l.data)} · ` : ''}{formatarHora(l.criado_em)}{l.retroativo && <small>retroativo</small>}{l.alterado_em && <small>editado {formatarDataHora(l.alterado_em)}</small>}</td>
            <td><span className={`etiqueta ${l.tipo}`}>{rotuloTipo(l.tipo)}</span></td>
            <td className={`numero valor ${l.tipo}`}>{l.tipo === 'saida' ? '− ' : '+ '}{formatarBRL(l.valor)}</td>
            <td>{rotuloForma(l.forma)}{l.parcelas && l.parcelas > 1 ? <small>{l.parcelas}x</small> : null}</td>
            <td className="descricao">{l.descricao || '—'}</td>
            <td className="celula-comprovante">
              {l.tipo !== 'saida' ? <span className="sem-comprovante">—</span> : comprovante ? (
                <button
                  type="button"
                  className="botao-comprovante"
                  onClick={() => setVisualizando(l)}
                  aria-label={`Ver comprovante ${comprovante.nome_original}`}
                  title={comprovante.nome_original}
                >
                  {miniatura
                    ? <img src={miniatura} alt="" loading="lazy" />
                    : <span className="comprovante-icone" aria-hidden="true">{comprovante.tipo_mime === 'application/pdf' ? 'PDF' : 'IMG'}</span>}
                  <span><strong>Ver</strong><small>{formatarTamanhoArquivo(comprovante.tamanho_bytes)}</small></span>
                </button>
              ) : (
                <span className="sem-comprovante">
                  Sem comprovante
                  {podeAlterar && <button type="button" onClick={() => setEditando(l)}>Adicionar</button>}
                </span>
              )}
            </td>
            <td>{nomeCategoria(l.categoria_id)}</td>
            <td>{nomePessoa(l.criado_por)}{l.alterado_por && <small>por {nomePessoa(l.alterado_por)}</small>}</td>
            <td className="acoes-linha">{podeAlterar && <><button onClick={() => setEditando(l)}>Editar</button><button className="perigo" onClick={() => void excluir(l)}>Excluir</button></>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {editando && <EditarLancamento lancamento={editando} eu={eu} diasFechados={diasFechados} categorias={categorias.filter((c) => c.ativa || c.id === editando.categoria_id)} nomePessoa={nomePessoa} fechar={() => setEditando(null)} avisar={avisar} recarregar={recarregar} />}
      {visualizando && <VisualizadorComprovante lancamento={visualizando} nomePessoa={nomePessoa} fechar={() => setVisualizando(null)} avisar={avisar} />}
    </section>
  );
}

function EditarLancamento({ lancamento, eu, diasFechados, categorias, nomePessoa, fechar, avisar, recarregar }: { lancamento: Lancamento; eu: Eu; diasFechados: Set<string>; categorias: Categoria[]; nomePessoa: (id: string | null) => string; fechar: () => void; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void> }) {
  const [data, setData] = useState(lancamento.data);
  const [tipo, setTipo] = useState<Tipo>(lancamento.tipo);
  const [valor, setValor] = useState(String(lancamento.valor).replace('.', ','));
  const [forma, setForma] = useState<Forma>(lancamento.forma);
  const [parcelas, setParcelas] = useState(String(lancamento.parcelas ?? 1));
  const [descricao, setDescricao] = useState(lancamento.descricao);
  const [categoriaId, setCategoriaId] = useState(lancamento.categoria_id);
  const [salvando, setSalvando] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const [arquivoNovo, setArquivoNovo] = useState<ArquivoComprovante | null>(null);
  const [removerExistente, setRemoverExistente] = useState(false);
  const [comprovanteJaRemovido, setComprovanteJaRemovido] = useState(false);
  const [visualizando, setVisualizando] = useState(false);
  const [erroParcial, setErroParcial] = useState<string | null>(null);
  const modalRef = useRef<HTMLElement>(null);
  const existente: Comprovante | null = comprovanteJaRemovido ? null : (lancamento.comprovante ?? null);
  const fecharSuave = useCallback(() => {
    if (saindo) return;
    const reduzido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduzido) { fechar(); return; }
    setSaindo(true);
    window.setTimeout(fechar, 170);
  }, [fechar, saindo]);
  const fecharSuaveRef = useRef(fecharSuave);
  fecharSuaveRef.current = fecharSuave;
  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    modalRef.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') fecharSuaveRef.current();
      if (ev.key === 'Tab' && modalRef.current) {
        const focaveis = Array.from(modalRef.current.querySelectorAll<HTMLElement>('button, input, select, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled'));
        if (!focaveis.length) return;
        const primeiro = focaveis[0]; const ultimo = focaveis[focaveis.length - 1];
        if (ev.shiftKey && document.activeElement === primeiro) { ev.preventDefault(); ultimo.focus(); }
        else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primeiro.focus(); }
      }
    };
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('keydown', tecla); anterior?.focus?.(); };
    // Só na abertura: fechar muda a cada render do pai e refocaria o campo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function atualizarLancamento(numero: number): Promise<void> {
    const { error } = await supabase.from('lancamentos').update({
      data,
      tipo,
      valor: numero,
      forma,
      parcelas: forma === 'credito' ? Number(parcelas) : null,
      descricao: descricao.trim(),
      categoria_id: categoriaId,
    }).eq('id', lancamento.id);
    if (error) throw error;
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (salvando) return;
    if (!data) return avisar('Informe a data.', true);
    if (dataFutura(data)) return avisar('Não é possível mover o lançamento para dia futuro. Espere o dia chegar.', true);
    if (eu.papel !== 'admin' && (!podeLancarNaData(data, eu.papel) || diasFechados.has(data))) return avisar('Funcionário só pode mover para dia aberto da semana atual.', true);
    if (existente && tipo !== 'saida' && !removerExistente) {
      return avisar('Remova o comprovante antes de transformar esta saída em entrada.', true);
    }
    const numero = parseValor(valor);
    const erro = validarLancamento({ tipo, forma, valor: numero, parcelas: forma === 'credito' ? Number(parcelas) : null, descricao });
    if (erro) return avisar(erro, true);

    setSalvando(true);
    setErroParcial(null);
    try {
      // Virar entrada exige remover antes (o banco bloqueia entrada com
      // comprovante). Nos outros casos, salva a saída primeiro: se o
      // arquivo falhar, o lançamento continua e dá para tentar de novo.
      if (existente && removerExistente && tipo !== 'saida' && !arquivoNovo) {
        const remocao = await removerComprovante(lancamento.id);
        setComprovanteJaRemovido(true);
        setRemoverExistente(false);
        try {
          await atualizarLancamento(numero ?? 0);
        } catch (erroAtualizacao) {
          const mensagem = `O comprovante foi removido, mas o lançamento não mudou: ${traduzirErro(erroAtualizacao)}`;
          setErroParcial(mensagem);
          avisar(mensagem, true);
          await recarregar();
          return;
        }
        avisar(remocao.limpezaFalhou
          ? 'Lançamento atualizado e comprovante desvinculado. O arquivo antigo ficou inacessível.'
          : 'Lançamento atualizado e comprovante removido.');
        fecharSuave();
        await recarregar();
        return;
      }

      await atualizarLancamento(numero ?? 0);

      if (tipo === 'saida' && arquivoNovo) {
        try {
          const envio = await enviarComprovante(lancamento.id, arquivoNovo);
          avisar(envio.limpezaAnteriorFalhou
            ? 'Lançamento e comprovante atualizados. O arquivo antigo ficou sem vínculo e inacessível.'
            : existente ? 'Lançamento atualizado e comprovante substituído.' : 'Lançamento atualizado com comprovante.');
        } catch (erroEnvio) {
          const mensagem = `O lançamento foi salvo, mas o comprovante não subiu: ${traduzirErro(erroEnvio)} Tente salvar de novo ou anexe depois.`;
          setErroParcial(mensagem);
          avisar(mensagem, true);
          await recarregar();
          return;
        }
      } else if (existente && removerExistente) {
        try {
          const remocao = await removerComprovante(lancamento.id);
          setComprovanteJaRemovido(true);
          setRemoverExistente(false);
          avisar(remocao.limpezaFalhou
            ? 'Lançamento atualizado e comprovante desvinculado. O arquivo antigo ficou inacessível.'
            : 'Lançamento atualizado e comprovante removido.');
        } catch (erroRemocao) {
          const mensagem = `O lançamento foi salvo, mas o comprovante não foi removido: ${traduzirErro(erroRemocao)}`;
          setErroParcial(mensagem);
          avisar(mensagem, true);
          await recarregar();
          return;
        }
      } else {
        avisar('Lançamento atualizado.');
      }
      fecharSuave();
      await recarregar();
    } catch (erroGeral) {
      avisar(traduzirErro(erroGeral), true);
    } finally {
      setSalvando(false);
    }
  }

  return <div className={`modal-fundo${saindo ? ' saindo' : ''}`} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) fecharSuave(); }}><section ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="editar-titulo"><div className="modal-cabecalho"><h2 id="editar-titulo">Editar lançamento</h2><button className="botao fantasma" onClick={fecharSuave} aria-label="Fechar">✕</button></div><form className="formulario grade-form" onSubmit={enviar}>
    <label>Data<input type="date" value={data} max={hojeBahia()} onChange={(e) => setData(e.target.value)} /></label>
    <label>Tipo<select value={tipo} onChange={(e) => setTipo(e.target.value as Tipo)}><option value="entrada" disabled={Boolean(existente && !removerExistente)}>Entrada</option><option value="saida">Saída</option></select>{existente && !removerExistente && <small className="nota">Para virar entrada, remova o comprovante primeiro.</small>}</label>
    <label>Valor<input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></label>
    <label>Forma<select value={forma} onChange={(e) => setForma(e.target.value as Forma)}>{FORMAS.map((f) => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}</select></label>
    {forma === 'credito' && <label>Parcelas<input type="number" min="1" max="24" value={parcelas} onChange={(e) => setParcelas(e.target.value)} /></label>}
    <label>Categoria<select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
    <label className="largo">Descrição<input maxLength={200} value={descricao} onChange={(e) => setDescricao(e.target.value)} /></label>
    {(tipo === 'saida' || existente) && (
      <div className="largo comprovante-edicao">
        {existente && (
          <div className={`comprovante-atual${removerExistente && !arquivoNovo ? ' removendo' : ''}`}>
            <span className="comprovante-icone" aria-hidden="true">{existente.tipo_mime === 'application/pdf' ? 'PDF' : 'IMG'}</span>
            <span className="comprovante-selecionado-texto">
              <strong>{removerExistente && !arquivoNovo ? 'Comprovante será removido ao salvar' : 'Comprovante atual'}</strong>
              <small>{existente.nome_original} · {formatarTamanhoArquivo(existente.tamanho_bytes)} · por {nomePessoa(existente.atualizado_por)}</small>
            </span>
            <span className="acoes">
              <button type="button" className="botao secundario pequeno" disabled={salvando} onClick={() => setVisualizando(true)}>Ver</button>
              {removerExistente && !arquivoNovo
                ? <button type="button" className="botao secundario pequeno" disabled={salvando} onClick={() => setRemoverExistente(false)}>Desfazer remoção</button>
                : <button type="button" className="botao fantasma pequeno perigo-texto" disabled={salvando} onClick={() => { setRemoverExistente(true); setArquivoNovo(null); }}>Remover comprovante</button>}
            </span>
          </div>
        )}
        {tipo === 'saida' && (
          <SeletorComprovante
            arquivo={arquivoNovo}
            aoMudar={(arquivo) => { setArquivoNovo(arquivo); if (arquivo) setRemoverExistente(false); }}
            disabled={salvando}
            avisar={avisar}
            titulo={existente ? 'Trocar comprovante' : 'Adicionar comprovante (opcional)'}
          />
        )}
        {tipo !== 'saida' && existente && removerExistente && (
          <p className="nota">Ao salvar, o comprovante será removido e o lançamento virará entrada.</p>
        )}
      </div>
    )}
    {erroParcial && <div className="aviso erro largo" role="alert">{erroParcial}</div>}
    <div className="acoes largo"><button type="button" className="botao secundario" onClick={fecharSuave}>Cancelar</button><button className="botao primario" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar alterações'}</button></div>
  </form>
  {visualizando && existente && <VisualizadorComprovante lancamento={{ ...lancamento, comprovante: existente }} nomePessoa={nomePessoa} fechar={() => setVisualizando(false)} avisar={avisar} />}
  </section></div>;
}

function FechamentoDia({ euId, data, fechamento, totais, titulo, avisar, recarregar }: { euId: string; data: string; fechamento?: Fechamento; totais: Totais; titulo: string; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void> }) {
  const [pendente, setPendente] = useState(false);
  async function alternar() {
    const fechar = !fechamento;
    if (!window.confirm(fechar ? `Fechar o caixa de ${formatarData(data)}? Funcionários não poderão lançar nem alterar este dia.` : `Reabrir o caixa de ${formatarData(data)}?`)) return;
    setPendente(true);
    let resultado: { error: unknown };
    try {
    resultado = fechar
      ? await supabase.from('fechamentos').insert({ data, fechado_por: euId, resumo: resumoTexto(`Ion Eletric · Caixa da Loja — ${titulo}`, totais) })
      : await supabase.from('fechamentos').delete().eq('data', data);
    } catch (e) { resultado = { error: e }; }
    setPendente(false);
    if (resultado.error) avisar(traduzirErro(resultado.error), true);
    else { avisar(fechar ? 'Dia fechado.' : 'Dia reaberto.'); await recarregar(); }
  }
  return <button className={fechamento ? 'botao secundario' : 'botao primario'} disabled={pendente} onClick={() => void alternar()}>{pendente ? 'Aguarde…' : fechamento ? 'Reabrir dia' : 'Fechar dia'}</button>;
}

function GraficoBarras({ itens }: { itens: { rotulo: string; entradas: number; anteriores?: number; saidas: number; titulo: string }[] }) {
  const max = Math.max(1, ...itens.flatMap((i) => [i.entradas + (i.anteriores ?? 0), i.saidas]));
  return <div className="grafico" role="img" aria-label="Gráfico de entradas e saídas do período">{itens.map((i) => <div className="grafico-item" key={i.rotulo} title={i.titulo}><div className="barras"><span className="barra-pilha"><span className="barra anteriores" style={{ height: `${Math.max(i.anteriores ? 2 : 0, ((i.anteriores ?? 0) / max) * 100)}%` }} /><span className="barra entrada" style={{ height: `${Math.max(2, (i.entradas / max) * 100)}%` }} /></span><span className="barra saida" style={{ height: `${Math.max(2, (i.saidas / max) * 100)}%` }} /></div><small>{i.rotulo}</small></div>)}</div>;
}

function VisaoMes({ data, porPeriodo, fechamentos, valoresAnteriores, abrirDia }: { data: string; porPeriodo: Map<string, Totais>; fechamentos: Fechamento[]; valoresAnteriores: number; abrirDia: (d: string) => void }) {
  const dias = diasDoMes(data);
  const fechados = new Set(fechamentos.map((f) => f.data));
  const itens = dias.map((d, indice) => { const t = porPeriodo.get(d); const anteriores = indice === 0 ? valoresAnteriores : 0; return { rotulo: String(partesData(d).dia), entradas: t?.entradas ?? 0, anteriores, saidas: t?.saidas ?? 0, titulo: `${formatarData(d)}: entradas no site ${formatarBRL(t?.entradas ?? 0)}${anteriores ? `; valores anteriores do mês ${formatarBRL(anteriores)} (segmento dourado, não é venda deste dia)` : ''}, saídas ${formatarBRL(t?.saidas ?? 0)}` }; });
  return <section className="cartao"><div className="secao-cabecalho"><div><h2>Dias do mês</h2><p>Toque em um dia para ver e lançar. Dias futuros ficam cinza até chegarem.{valoresAnteriores > 0 ? <> O segmento dourado no dia 1 representa <strong>{formatarBRL(valoresAnteriores)} de valores anteriores do mês</strong>, sem fingir que foi venda daquele dia.</> : null}</p></div><LegendaGrafico anteriores={valoresAnteriores > 0} /></div><GraficoBarras itens={itens} /><div className="lista-periodos">{dias.map((d) => { const t = porPeriodo.get(d); const futuro = dataFutura(d); return <button key={d} disabled={futuro} className={`periodo-linha${futuro ? ' futuro' : ''}`} onClick={() => abrirDia(d)} title={futuro ? 'Dia futuro, ainda não chegou' : undefined}><span className="periodo-data"><strong>{partesData(d).dia}</strong><small>{diaDaSemanaCurto(d)}{futuro ? ' · futuro' : fechados.has(d) ? ' · fechado' : ''}</small></span><span>Entradas<strong className="texto-entrada"><ValorBRL valor={t?.entradas ?? 0} /></strong></span><span>Saídas<strong className="texto-saida"><ValorBRL valor={t?.saidas ?? 0} /></strong></span><span>Saldo<strong><ValorBRL valor={t?.saldo ?? 0} /></strong></span><span className="seta">›</span></button>; })}</div></section>;
}

function VisaoAno({ ano, porPeriodo, metas, vendasAnteriores, abrirMes }: { ano: number; porPeriodo: Map<string, Totais>; metas: Meta[]; vendasAnteriores: VendaAnterior[]; abrirMes: (m: number) => void }) {
  const meses = Array.from({ length: 12 }, (_, i) => i + 1);
  const itens = meses.map((m) => { const chave = `${ano}-${String(m).padStart(2, '0')}-01`; const t = porPeriodo.get(chave); const anteriores = valorAnterioresMes(vendasAnteriores, ano, m); return { rotulo: nomeMes(m, true), entradas: t?.entradas ?? 0, anteriores, saidas: t?.saidas ?? 0, titulo: `${nomeMes(m)}: entradas no site ${formatarBRL(t?.entradas ?? 0)}${anteriores ? `; valores anteriores ${formatarBRL(anteriores)}` : ''}, saídas ${formatarBRL(t?.saidas ?? 0)}` }; });
  return <section className="cartao"><div className="secao-cabecalho"><div><h2>Meses de {ano}</h2><p>Toque em um mês para abrir a visão mensal. Segmento dourado é valor anterior/fora do site.</p></div><LegendaGrafico anteriores={vendasAnteriores.some((v) => v.valor > 0)} /></div><GraficoBarras itens={itens} /><div className="lista-periodos">{meses.map((m) => { const chave = `${ano}-${String(m).padStart(2, '0')}-01`; const t = porPeriodo.get(chave); const meta = metas.find((x) => x.mes === m); const anterioresMes = valorAnterioresMes(vendasAnteriores, ano, m); const p = meta ? progressoMetaComAnteriores(t?.entradas ?? 0, anterioresMes, meta.valor) : null; const futuro = dataFutura(chave); return <button key={m} disabled={futuro} className={`periodo-linha${futuro ? ' futuro' : ''}`} onClick={() => abrirMes(m)} title={futuro ? 'Mês futuro, ainda não chegou' : undefined}><span className="periodo-data"><strong>{nomeMes(m)}</strong><small>{futuro ? 'futuro' : meta ? `meta ${formatarBRL(meta.valor)} · ${p?.percentual.toFixed(0)}%${anterioresMes ? ` · anteriores ${formatarBRL(anterioresMes)}` : ''}` : anterioresMes ? `anteriores ${formatarBRL(anterioresMes)} · sem meta` : 'sem meta'}</small></span><span>Entradas<strong className="texto-entrada"><ValorBRL valor={t?.entradas ?? 0} /></strong></span><span>Saídas<strong className="texto-saida"><ValorBRL valor={t?.saidas ?? 0} /></strong></span><span>Saldo<strong><ValorBRL valor={t?.saldo ?? 0} /></strong></span><span className="seta">›</span></button>; })}</div></section>;
}

function LegendaGrafico({ anteriores = false }: { anteriores?: boolean }) { return <div className="legenda"><span><i className="entrada" />Entradas no site</span>{anteriores && <span><i className="anteriores" />Valores anteriores</span>}<span><i className="saida" />Saídas</span></div>; }

export function TotaisNo({ total }: { total: Totais }) {
  return <span className="no-totais">
    <span>Entradas<strong className="texto-entrada"><ValorBRL valor={total.entradas} /></strong></span>
    <span>Saídas<strong className="texto-saida"><ValorBRL valor={total.saidas} /></strong></span>
    <span>Saldo<strong><ValorBRL valor={total.saldo} /></strong></span>
    <span>Lançamentos<strong><ValorInteiro valor={total.qtd} /></strong></span>
    <small className="no-formas">{FORMAS.map((f) => `${f.rotulo} ${formatarBRL(total.porForma[f.valor].entradas - total.porForma[f.valor].saidas)}`).join(' · ')}</small>
  </span>;
}

