import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  FORMAS,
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
  dataValida,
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
import { descricaoMetaPeriodo, metaDoPeriodo } from './lib/metas';
import { confirmarMutacao } from './lib/paginacao';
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
import { BANDEIRAS, liquidoDoDesconto, percentualDoDesconto, rotuloBandeira, type Bandeira } from './lib/financeiro';
import { Carrossel } from './lib/Carrossel';
import { useRodinhaLivre, useTravarRolagemFundo } from './lib/rolagem';

/** Bandeiras padrão + criadas pela loja em Financeiro > Taxas por bandeira. */
let bandeirasCache: { valor: Bandeira; rotulo: string }[] | null = null;
function useBandeiras(): { valor: Bandeira; rotulo: string }[] {
  const [lista, setLista] = useState(bandeirasCache ?? BANDEIRAS);
  useEffect(() => {
    let vivo = true;
    void supabase.from('config_taxas_bandeiras').select('bandeira,rotulo').then(({ data, error }) => {
      if (!vivo || error || !data) return;
      const extras = (data as { bandeira: string; rotulo: string | null }[])
        .filter((l) => !BANDEIRAS.some((b) => b.valor === l.bandeira))
        .map((l) => ({ valor: l.bandeira, rotulo: l.rotulo || rotuloBandeira(l.bandeira) }))
        .sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
      bandeirasCache = [...BANDEIRAS, ...extras];
      setLista(bandeirasCache);
    });
    return () => { vivo = false; };
  }, []);
  return lista;
}

/**
 * Taxa manual da venda, no próprio lançamento: valor descontado em R$
 * (padrão do Cartão a cair; o R$ manda e o % equivalente é exibido).
 * Em branco = taxa da bandeira/geral. Mostra o líquido ao vivo.
 */
function CampoTaxaManual({ valorVenda, texto, aoMudar, disabled }: {
  valorVenda: number | null;
  texto: string;
  aoMudar: (t: string) => void;
  disabled?: boolean;
}) {
  const desconto = texto.trim() === '' ? null : parseValor(texto);
  const valido = desconto !== null && valorVenda !== null && valorVenda > 0
    && desconto >= 0 && desconto <= valorVenda;
  const dica = texto.trim() === ''
    ? 'Desconto em R$ · em branco usa a bandeira'
    : valido
      ? `${percentualDoDesconto(valorVenda, desconto).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}% · líquido ${formatarBRL(liquidoDoDesconto(valorVenda, desconto))}`
      : 'Informe de R$ 0 até o valor da venda';
  return (
    <label className="campo-taxa-manual">
      <span>Taxa manual (R$)</span>
      <input inputMode="decimal" autoComplete="off" placeholder="Opcional"
        value={texto} disabled={disabled} onChange={(e) => aoMudar(e.target.value)} />
      <small className="nota-taxa-manual">{dica}</small>
    </label>
  );
}

/** Valida o texto da taxa manual; retorna desconto em R$ ou null (padrão). */
function descontoManual(texto: string, valorVenda: number): number | null | 'invalido' {
  if (texto.trim() === '') return null;
  const desconto = parseValor(texto);
  if (desconto === null || desconto < 0 || desconto > valorVenda) return 'invalido';
  return desconto;
}

const Relatorios = lazy(() => import('./Relatorios'));
const Financeiro = lazy(() => import('./Financeiro').then((m) => ({ default: m.Financeiro })));
const Materiais = lazy(() => import('./Materiais').then((m) => ({ default: m.Materiais })));
import {
  ativarContaDispositivo,
  contaDispositivoAtiva,
  contasDispositivo,
  decidirAcessoDispositivo,
  encerrarDispositivoAtivo,
  estadoDispositivoAtivo,
  listarSolicitacoesDispositivo,
  reivindicarPrimeiroAdminDispositivo,
  solicitarAcessoDispositivo,
  tentarRevogacoesPendentes,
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

import { HORARIO_TURNO_TEXTO, proximaAberturaTurno, turnoFuncionarioAberto } from './lib/turno';
import { rotuloBuildInfo } from './lib/buildInfo';
import { primeiroErro, tentarCarregar } from './lib/carregamento';
import { Configuracoes } from './HistoricoBuscaConfig';
import { PainelCaixaFisico, SeletorDenominacoes } from './CaixaFisico';
import { AreaAdministrador } from './AreaAdministrador';
import { contarBoletosAtrasados } from './lib/boletos';
import { CartaoMeta, PainelTotais, SemanaAtual } from './Painel';
export { PainelTotais } from './Painel';
import {
  atualizarLancamentoRemovendoDinheiro,
  carregarSaldoCaixaFisico,
  contagemVazia,
  resumirContagem,
  salvarLancamentoDinheiro,
  totalCentavos,
  type Contagem,
  type SaldoCaixaFisico,
} from './lib/caixaFisico';
type Modo = 'dia' | 'mes' | 'ano';
type Tela = 'caixa' | 'materiais' | 'relatorios' | 'financeiro' | 'configuracoes' | 'administrador';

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
  if (/not confirmed/i.test(m)) return 'Confirme seu e-mail pelo link que enviamos e depois aguarde a liberação do administrador.';
  if (/already registered|already exists/i.test(m)) return 'Este e-mail já tem conta. Use Entrar ou recupere a senha.';
  if (/password/i.test(m) && /least|short|weak/i.test(m)) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (/rate limit|too many/i.test(m)) return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  if (/failed to fetch|network|abort|timeout/i.test(m)) return 'Sem resposta do servidor do caixa. Verifique a internet e tente de novo; se continuar, pode ser instabilidade ou bloqueio da rede.';
  return 'Não foi possível concluir. Tente novamente.';
}

/** Sai/troca de usuário/bloqueia: revoga a aprovação do aparelho ATIVO no
 *  servidor antes de limpar o segredo local e encerra a sessão de e-mail.
 *  Outros aparelhos conhecidos neste navegador não são revogados. Se a rede
 *  falhar, a revogação fica pendente (tentada ao reabrir) e o aviso abaixo
 *  aparece na tela inicial — nunca fingimos que revogou. Para voltar neste
 *  aparelho, é preciso solicitar aprovação de novo. */
const TEXTO_CONFIRMAR_SAIDA_APARELHO = 'Sair revoga a aprovação deste aparelho no servidor. Para voltar, será preciso solicitar aprovação de novo. Continuar?';
async function sairParaTelaInicial() {
  const encerramento = await encerrarDispositivoAtivo();
  if (encerramento.mensagem) {
    try { window.sessionStorage.setItem('ion-eletric-aviso-saida', encerramento.mensagem); } catch { /* segue */ }
  }
  try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* limpa mesmo assim */ }
  try {
    Object.keys(window.localStorage)
      .filter((k) => k.startsWith('sb-') && k.includes('auth-token'))
      .forEach((k) => window.localStorage.removeItem(k));
  } catch { /* navegador sem acesso ao storage */ }
  window.location.replace('/');
}

export default function App() {
  // Rodinha sobre campo number/data focado volta a rolar a página.
  useRodinhaLivre();
  const [carregandoSessao, setCarregandoSessao] = useState(true);
  const [eu, setEu] = useState<Eu | null>(null);
  const [erroSessao, setErroSessao] = useState<string | null>(null);
  const [recuperandoSenha, setRecuperandoSenha] = useState(
    () => window.location.pathname.includes('redefinir-senha') || window.location.hash.includes('type=recovery'),
  );
  const [toast, setToast] = useState<{ texto: string; erro?: boolean } | null>(null);
  // Relógio do turno: vale a hora do SERVIDOR (America/Bahia), nunca a do
  // aparelho, para ninguém furar mudando o relógio do celular/PC. Busca a
  // hora oficial, avança pelo tempo decorrido e reconfere a cada minuto.
  // Sem hora do servidor, funcionário não entra (fecha por segurança);
  // administrador nunca é barrado.
  const [baseServidor, setBaseServidor] = useState<{ epoch: number; mono: number } | null>(null);
  const [, setRelogioTurno] = useState(0);
  useEffect(() => {
    if (!supabaseConfigurado) return;
    let ativo = true;
    const buscar = async () => {
      const { data, error } = await supabase.rpc('agora_servidor');
      if (!ativo) return;
      // Falha transitória na reconferência mantém a última hora oficial
      // conhecida (ela continua avançando pelo relógio monotônico):
      // zerar aqui jogava o funcionário para a tela "fora do horário"
      // por um instante a cada oscilação de rede. Sem nenhuma leitura
      // ainda, continua fechado por segurança.
      if (error || !data) return;
      const epoch = Date.parse(String(data));
      if (Number.isFinite(epoch)) setBaseServidor({ epoch, mono: performance.now() });
    };
    void buscar();
    const idBusca = window.setInterval(() => { if (document.visibilityState === 'visible') void buscar(); }, 60000);
    const idTick = window.setInterval(() => setRelogioTurno((n) => n + 1), 10000);
    const aoFocar = () => void buscar();
    window.addEventListener('focus', aoFocar);
    return () => { ativo = false; window.clearInterval(idBusca); window.clearInterval(idTick); window.removeEventListener('focus', aoFocar); };
  }, []);
  const agoraServidor = baseServidor
    ? new Date(baseServidor.epoch + (performance.now() - baseServidor.mono))
    : null;

  const toastTimer = useRef<number | undefined>(undefined);
  const avisar = useCallback((texto: string, erro = false) => {
    window.clearTimeout(toastTimer.current);
    setToast({ texto, erro });
    toastTimer.current = window.setTimeout(() => setToast(null), 4500);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  useEffect(() => {
    try {
      const aviso = window.sessionStorage.getItem('ion-eletric-aviso-saida');
      if (aviso) {
        window.sessionStorage.removeItem('ion-eletric-aviso-saida');
        avisar(aviso, true);
      }
    } catch { /* navegador sem acesso ao storage */ }
    void tentarRevogacoesPendentes().then(({ resolvidas, restantes }) => {
      if (resolvidas > 0 && restantes === 0) avisar('Revogação pendente deste aparelho concluída no servidor.');
    }).catch(() => undefined);
    // Só na abertura: conclui revogação que a rede impediu na saída anterior.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const euRef = useRef<Eu | null>(null);
  const seqEu = useRef(0);
  const cargaEu = useRef<Promise<void> | null>(null);
  const recarregarEu = useCallback((forcar = false): Promise<void> => {
    if (cargaEu.current && !forcar) return cargaEu.current;
    const seq = ++seqEu.current;
    const tarefa = (async () => {
      // A rechecagem roda a cada 30s. Uma falha transitória de rede não
      // pode trocar a área logada pela tela de erro por um instante
      // (glitch branco relatado em 2026-12-21): com sessão já aberta,
      // tenta uma segunda vez antes de travar. Revogação de verdade
      // continua travando, só ~1s depois. Sessão igual à anterior não
      // gera objeto novo, para não re-renderizar o site inteiro à toa.
      const aplicar = (novo: Eu | null) => {
        const anterior = euRef.current;
        const igual = anterior !== null && novo !== null
          && anterior.id === novo.id && anterior.email === novo.email
          && anterior.nome === novo.nome && anterior.papel === novo.papel
          && anterior.existeAdmin === novo.existeAdmin
          && anterior.tipoAcesso === novo.tipoAcesso
          && anterior.sessaoExpiraEm === novo.sessaoExpiraEm
          && anterior.nomeAlteradoEm === novo.nomeAlteradoEm
          && anterior.statusDispositivo === novo.statusDispositivo
          && anterior.adminMaximo === novo.adminMaximo;
        euRef.current = novo;
        if (!igual) setEu(novo);
        setErroSessao(null);
      };
      try {
        const novo = await carregarEu();
        if (seq !== seqEu.current) return;
        aplicar(novo);
      } catch (e) {
        if (seq !== seqEu.current) return;
        if (euRef.current) {
          await new Promise((resolve) => window.setTimeout(resolve, 1200));
          if (seq !== seqEu.current) return;
          try {
            const novo = await carregarEu();
            if (seq !== seqEu.current) return;
            aplicar(novo);
            return;
          } catch { /* segunda falha: trava abaixo */ }
          if (seq !== seqEu.current) return;
        }
        if (!euRef.current) setEu(null);
        setErroSessao(traduzirErro(e));
      } finally {
        if (seq === seqEu.current) { setCarregandoSessao(false); cargaEu.current = null; }
      }
    })();
    cargaEu.current = tarefa;
    return tarefa;
  }, []);

  useEffect(() => {
    if (!supabaseConfigurado) return;
    void recarregarEu();
    let timer: number | undefined;
    const { data } = supabase.auth.onAuthStateChange((evento, sessao) => {
      if (evento === 'PASSWORD_RECOVERY') setRecuperandoSenha(true);
      if (evento === 'SIGNED_IN' || evento === 'SIGNED_OUT' || evento === 'USER_UPDATED') {
        // Não manter a área de uma conta aberta durante a troca de identidade.
        if (evento === 'SIGNED_OUT' || (sessao?.user.id && euRef.current?.id !== sessao.user.id)) {
          ++seqEu.current;
          cargaEu.current = null;
          euRef.current = null;
          setEu(null);
          setCarregandoSessao(true);
        }
        // Fora da callback de Auth (evita reentrada enquanto a sessão está sendo atualizada).
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void recarregarEu(true), 0);
      }
    });
    const conferir = () => { if (document.visibilityState === 'visible') void recarregarEu(); };
    const intervalo = window.setInterval(conferir, 30000);
    const aoMudarConta = (ev: StorageEvent) => {
      if (ev.key === 'ion-eletric-dispositivo-ativo' || ev.key === 'ion-eletric-dispositivos' || ev.key === null) {
        window.location.reload();
      }
    };
    window.addEventListener('storage', aoMudarConta);
    window.addEventListener('focus', conferir);
    document.addEventListener('visibilitychange', conferir);
    return () => {
      ++seqEu.current;
      cargaEu.current = null;
      data.subscription.unsubscribe();
      window.clearTimeout(timer);
      window.clearInterval(intervalo);
      window.removeEventListener('storage', aoMudarConta);
      window.removeEventListener('focus', conferir);
      document.removeEventListener('visibilitychange', conferir);
    };
  }, [recarregarEu]);

  if (!supabaseConfigurado) {
    return <main className="centro"><section className="cartao estreito"><MarcaLogo /><p>Configuração do banco de dados ausente neste deploy.</p></section></main>;
  }
  if (carregandoSessao) return <main className="centro"><div className="carregando" role="status">Carregando o caixa…</div></main>;
  if (recuperandoSenha) return <><RedefinirSenha avisar={avisar} concluir={() => { setRecuperandoSenha(false); window.history.replaceState({}, '', '/'); void recarregarEu(); }} /><Toast toast={toast} /></>;
  if (!eu) return <>{erroSessao && <div className="aviso erro" role="alert" style={{ margin: 16 }}>{erroSessao} <button onClick={() => void recarregarEu()}>Tentar de novo</button></div>}<Auth avisar={avisar} /><Toast toast={toast} /></>;
  if (erroSessao) return <><main className="centro"><section className="cartao estreito"><MarcaLogo /><h1>Não foi possível verificar seu acesso</h1><p role="alert">{erroSessao}</p><p>Os dados do caixa ficam protegidos até a conexão ser restabelecida.</p><div className="acoes"><button className="botao primario" onClick={() => void recarregarEu()}>Tentar novamente</button><button className="botao secundario" onClick={() => void sairParaTelaInicial()}>Trocar usuário</button></div></section></main><Toast toast={toast} /></>;
  if (!eu.papel) return <><Aguardando eu={eu} recarregar={recarregarEu} avisar={avisar} /><Toast toast={toast} /></>;
  if (eu.papel === 'funcionario' && (!agoraServidor || !turnoFuncionarioAberto(agoraServidor))) {
    return <><ForaDoHorario eu={eu} agoraServidor={agoraServidor} /><Toast toast={toast} /></>;
  }
  return <><AreaLogada key={`${eu.tipoAcesso}:${eu.id}:${eu.papel}:${eu.adminMaximo}`} eu={eu} recarregarEu={recarregarEu} avisar={avisar} /><Toast toast={toast} /></>;
}

function Toast({ toast }: { toast: { texto: string; erro?: boolean } | null }) {
  if (!toast) return null;
  return <div className={toast.erro ? 'toast erro' : 'toast'} role={toast.erro ? 'alert' : 'status'}>{toast.texto}</div>;
}

function Auth({ avisar }: { avisar: (t: string, erro?: boolean) => void }) {
  const [emailLembrado, setEmailLembrado] = useState<string | null>(() => lerEmailLembrado());
  const [modo, setModo] = useState<'solicitar' | 'entrar' | 'criar' | 'recuperar'>(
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
      await encerrarDispositivoAtivo();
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
    if (modo === 'criar' && !nome.trim()) return avisar('Informe seu nome.', true);
    if (modo !== 'recuperar' && senha.length < 8) return avisar('A senha precisa ter pelo menos 8 caracteres.', true);
    setPendente(true); setAviso(null);
    try {
      if (modo === 'criar') {
        // Cadastro novo confirma o e-mail pelo link (prova de posse da caixa
        // postal) e ainda aguarda a aprovação do administrador, que libera
        // em Configurações → Contas com e-mail. Nada nasce confirmado.
        await encerrarDispositivoAtivo();
        const { data, error } = await supabase.auth.signUp({
          email: emailLimpo,
          password: senha,
          options: {
            data: { nome: nome.trim() },
            emailRedirectTo: `${window.location.origin}/`,
          },
        });
        if (error) throw error;
        lembrarEmail(emailLimpo);
        if (!data.session) {
          setAviso('Conta criada. Confirme seu e-mail pelo link que enviamos (veja também o spam) e aguarde o administrador aprovar seu acesso; depois, entre com seu e-mail e senha.');
          setModo('entrar');
          return;
        }
        window.location.replace('/');
        return;
      }
      if (modo === 'recuperar') {
        const { error } = await supabase.auth.resetPasswordForEmail(emailLimpo, {
          redirectTo: `${window.location.origin}/redefinir-senha`,
        });
        if (error) throw error;
        setAviso('Se este e-mail tiver conta, enviaremos um link para redefinir a senha.');
      } else {
        await encerrarDispositivoAtivo();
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
              <button key={c.id} type="button" className="botao secundario grande" onClick={() => { void (async () => { const ativo = contaDispositivoAtiva(); if (ativo && ativo.id !== c.id) await encerrarDispositivoAtivo(); await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined); ativarContaDispositivo(c.id); window.location.replace('/'); })(); }}>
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
            {modo === 'criar' && <label>Seu nome<input autoComplete="name" maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome de quem vai usar a conta" /></label>}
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
            <button className="botao primario grande" disabled={pendente}>{pendente ? 'Aguarde…' : modo === 'recuperar' ? 'Enviar link de recuperação' : modo === 'criar' ? 'Criar conta e aguardar aprovação' : 'Entrar'}</button>
            {modo === 'criar' && <p className="nota">Você confirma o e-mail pelo link que enviamos e depois o administrador aprova seu acesso.</p>}
            {mostrarBonequinho && (
              <button type="button" className="botao fantasma" onClick={trocarDeConta}>Usar outro e-mail</button>
            )}
          </form>
        )}
        <div className="auth-links">
          {modo !== 'solicitar' && <button type="button" onClick={() => setModo('solicitar')}>Solicitar acesso sem PIN</button>}
          {modo === 'solicitar' && <button type="button" onClick={() => setModo('entrar')}>Já tenho conta com e-mail</button>}
          {modo === 'solicitar' && <button type="button" onClick={() => setModo('criar')}>Criar conta com e-mail</button>}
          {modo === 'entrar' && <button type="button" onClick={() => setModo('criar')}>Criar conta com e-mail</button>}
          {modo === 'criar' && <button type="button" onClick={() => setModo('entrar')}>Já tenho conta com e-mail</button>}
          {modo === 'entrar' && <button type="button" onClick={() => { setModo('recuperar'); if (emailLembrado && !email) setEmail(emailLembrado); }}>Esqueci minha senha</button>}
          {modo === 'entrar' && <button type="button" onClick={() => { const alvo = (mostrarBonequinho ? emailLembrado : email).trim().toLowerCase(); if (!emailValido(alvo)) { avisar('Informe seu e-mail para reenviar a confirmação.', true); return; } void supabase.auth.resend({ type: 'signup', email: alvo, options: { emailRedirectTo: `${window.location.origin}/` } }).then(({ error }) => { if (error) avisar(mensagemAuth(error), true); else setAviso('Se este e-mail tiver cadastro aguardando confirmação, reenviamos o link.'); }); }}>Reenviar confirmação de e-mail</button>}
          {modo === 'recuperar' && <button type="button" onClick={() => setModo('entrar')}>Voltar para entrar</button>}
        </div>
        <p className="nota">Primeiro acesso da loja: se ainda não houver administrador, o chefe solicita neste aparelho e confirma a administração na tela seguinte.</p>
        <p className="build-info">Versão {rotuloBuildInfo()}</p>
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
    if (error) { setPendente(false); return avisar(mensagemAuth(error), true); }
    // B4: trocar a senha derruba as sessões de e-mail em todos os
    // aparelhos (logout global). Aparelho aprovado sem PIN não é
    // afetado. Se o logout global falhar, a senha já mudou: avisa
    // sem fingir que derrubou.
    const { error: erroLogout } = await supabase.auth.signOut({ scope: 'global' });
    setPendente(false);
    avisar(erroLogout
      ? 'Senha redefinida, mas não foi possível encerrar as outras sessões agora. Saia manualmente nos outros aparelhos.'
      : 'Senha redefinida. As sessões de e-mail foram encerradas em todos os aparelhos; entre de novo com a nova senha.');
    concluir();
  }
  return <main className="auth-fundo"><section className="auth-cartao"><MarcaLogo /><h1>Nova senha</h1><p className="subtitulo">Defina uma nova senha para entrar no Ion Eletric.</p><form className="formulario" onSubmit={enviar}><label>Nova senha<input type="password" autoComplete="new-password" maxLength={72} value={senha} onChange={(e) => setSenha(e.target.value)} /></label><label>Confirmar senha<input type="password" autoComplete="new-password" maxLength={72} value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} /></label><button className="botao primario grande" disabled={pendente}>{pendente ? 'Salvando…' : 'Salvar nova senha'}</button></form><div className="auth-links"><button type="button" onClick={() => void sairParaTelaInicial()}>Voltar para entrar</button></div></section></main>;
}

function ForaDoHorario({ eu, agoraServidor }: { eu: Eu; agoraServidor: Date | null }) {
  const horaServidor = agoraServidor
    ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia', weekday: 'long', hour: '2-digit', minute: '2-digit' }).format(agoraServidor)
    : null;
  return (
    <main className="auth-fundo">
      <section className="auth-cartao">
        <MarcaLogo />
        <h1>Fora do horário de acesso</h1>
        <p className="subtitulo">
          Olá, {eu.nome}. O acesso de funcionário ao caixa é de {HORARIO_TURNO_TEXTO},
          horário da Bahia. Agora o sistema está fechado para funcionário e nenhum
          dado da loja fica visível.
        </p>
        <p className="nota">
          {horaServidor
            ? <>Horário do servidor agora: <strong>{horaServidor}</strong> (Bahia). O acesso abre {proximaAberturaTurno(agoraServidor ?? undefined)} e esta tela entra sozinha.</>
            : 'Conferindo o horário do servidor…'}
          {' '}O administrador pode acessar a qualquer hora.
        </p>
        <div className="auth-links">
          <button type="button" onClick={() => { if (eu.tipoAcesso !== 'dispositivo' || window.confirm(TEXTO_CONFIRMAR_SAIDA_APARELHO)) void sairParaTelaInicial(); }}>Trocar de usuário</button>
          <button type="button" onClick={() => { if (eu.tipoAcesso !== 'dispositivo' || window.confirm(TEXTO_CONFIRMAR_SAIDA_APARELHO)) void sairParaTelaInicial(); }}>Sair</button>
        </div>
      </section>
    </main>
  );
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
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') void carregarEstado(); }, 10000);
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
  // Aparelho revogado/recusado: tela travada, só Sair ou Trocar de usuário.
  // Conta de e-mail sem papel está aguardando a aprovação do administrador
  // (após confirmar o e-mail); também não vê nada do caixa até ser liberada.
  const bloqueado = eu.existeAdmin && eu.tipoAcesso === 'dispositivo'
    && (statusAparelho === 'revogado' || statusAparelho === 'recusado');
  if (bloqueado) {
    return (
      <main className="centro"><section className="cartao estreito">
        <MarcaLogo />
        <p className="sobretitulo">Olá, {eu.nome}</p>
        <h1>Acesso revogado</h1>
        <p>Seu acesso ao caixa foi revogado pelo administrador. Você não pode ver nem alterar lançamentos, relatórios ou configurações. Fale com o administrador se isso foi um engano.</p>
        <div className="acoes">
          <button className="botao secundario" onClick={() => void sairParaTelaInicial()}>Trocar de usuário</button>
          <button className="botao primario" onClick={() => void sairParaTelaInicial()}>Sair</button>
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
      : eu.tipoAcesso === 'email' ? <><h1>Aguardando aprovação</h1><p>Seu e-mail está confirmado e sua conta está aguardando o administrador aprovar seu acesso em <strong>Configurações → Contas com e-mail</strong>. Esta tela atualiza sozinha quando ele aprovar.</p></>
      : <><h1>Aguardando aprovação</h1><p>Peça ao administrador para aprovar este aparelho em <strong>Configurações → Solicitações de acesso</strong>. A aprovação vale por 1 mês. Esta tela atualiza sozinha.</p>
        {estado?.codigoConferencia && <p className="aviso sucesso">Código de conferência deste aparelho: <strong>{estado.codigoConferencia}</strong><br /><small>Mostre ao chefe para ele confirmar que está aprovando a pessoa certa.</small></p>}
        {estado?.expiraEm && <p className="nota">Solicitação válida até {formatarDataHora(estado.expiraEm)}.</p>}</>}
      <div className="acoes">
        <button className="botao secundario" onClick={() => { void recarregar(); void carregarEstado(); }}>Verificar novamente</button>
        {eu.tipoAcesso === 'dispositivo' ? <>
          <button className="botao fantasma" onClick={() => { if (window.confirm(TEXTO_CONFIRMAR_SAIDA_APARELHO)) void sairParaTelaInicial(); }}>Trocar usuário</button>
          <button className="botao fantasma" onClick={() => { if (window.confirm(TEXTO_CONFIRMAR_SAIDA_APARELHO)) void sairParaTelaInicial(); }}>Sair</button>
        </> : <><button className="botao fantasma" onClick={() => void sairParaTelaInicial()}>Trocar de usuário</button><button className="botao fantasma" onClick={() => void sairParaTelaInicial()}>Sair</button></>}
      </div>
    </section></main>
  );
}

function AreaLogada({ eu, recarregarEu, avisar }: { eu: Eu; recarregarEu: () => Promise<void>; avisar: (t: string, erro?: boolean) => void }) {
  const [tela, setTela] = useState<Tela>('caixa');
  const [visaoCaixa, setVisaoCaixa] = useState<'lancamentos' | 'fisico'>('lancamentos');
  const [modo, setModo] = useState<Modo>('dia');
  const [data, setData] = useState(hojeBahia());
  // Saiu da aba e voltou, ela reabre no topo e na seção inicial
  // (pedido de 2026-12-18, contrário à restauração de rolagem de
  // 2026-12-16): a chave de cada aba muda a cada entrada, remontando o
  // conteúdo no estado inicial (Materiais em Fios e cabos, Relatórios
  // no Resumo, etc.) e a página volta para cima. Atualização
  // automática/polling dentro da aba não mexe em nada disso: a chave
  // só muda em trocarTela.
  const [visitadas, setVisitadas] = useState<Set<Tela>>(() => new Set<Tela>(['caixa']));
  const [ativacoes, setAtivacoes] = useState<Partial<Record<Tela, number>>>({});
  function trocarTela(nova: Tela) {
    if (nova === tela) return;
    setVisitadas((atual) => new Set(atual).add(nova));
    setAtivacoes((atual) => ({ ...atual, [nova]: (atual[nova] ?? 0) + 1 }));
    if (nova === 'caixa') {
      setVisaoCaixa('lancamentos');
      setModo('dia');
      setData(hojeBahia());
    }
    setTela(nova);
  }
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [tela]);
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
  const [boletosAtrasados, setBoletosAtrasados] = useState(0);
  const seqCarga = useRef(0);
  const periodo = useMemo(() => periodoDoModo(modo, data), [modo, data]);
  const chavePeriodo = `${modo}:${periodo.inicio}:${periodo.fim}`;
  const [periodoCarregado, setPeriodoCarregado] = useState<string | null>(null);
  const [fechamentosProntos, setFechamentosProntos] = useState(false);
  const [anterioresProntos, setAnterioresProntos] = useState(false);
  const [metasProntas, setMetasProntas] = useState(false);
  const periodoPronto = periodoCarregado === chavePeriodo;
  const resumoPronto = periodoPronto && (modo === 'dia' || anterioresProntos);
  const ano = partesData(data).ano;
  const mes = partesData(data).mes;

  const nomeCategoria = useCallback((id: string) => categorias.find((c) => c.id === id)?.nome ?? '—', [categorias]);
  const nomePessoa = useCallback((id: string | null) => (id ? pessoas.find((p) => p.id === id)?.nome ?? 'Usuário removido' : '—'), [pessoas]);

  // Cadastros são secundários: se falharem, o Caixa continua com o que já
  // estava na tela e o erro vira aviso, sem bloquear lançamentos/totais.
  const carregarCadastros = useCallback(async (seq: number) => {
    const [cats, pes] = await Promise.all([
      tentarCarregar(listarCategorias()),
      tentarCarregar(listarPessoas()),
    ]);
    if (seq !== seqCarga.current) return null;
    if (cats.valor) setCategorias(cats.valor);
    if (pes.valor) setPessoas(pes.valor);
    return primeiroErro(cats, pes);
  }, []);

  const carregarPeriodo = useCallback(async (seq: number) => {
    const filtros: Filtros = { inicio: periodo.inicio, fim: periodo.fim };
    // Essencial: totais e lançamentos do dia. Secundário: fechamentos,
    // metas e valores anteriores — falha neles não derruba o Caixa
    // (foi o que aconteceu em 2026-12-17 com aparelho aprovado).
    const buscarFechamentos = async () => {
      if (modo !== 'dia') return listarFechamentos(periodo.inicio, periodo.fim);
      const hoje = hojeBahia();
      const semana = diasSemanaAtual(hoje);
      // A faixa dos dias da semana precisa saber quais dias estão fechados,
      // mesmo quando o usuário está consultando apenas um dia.
      if (periodo.inicio >= semana[0] && periodo.inicio <= hoje) return listarFechamentos(semana[0], hoje);
      const [dia, atual] = await Promise.all([listarFechamentos(periodo.inicio, periodo.fim), listarFechamentos(semana[0], hoje)]);
      return [...dia, ...atual];
    };
    const [resumoTotal, resumoGrupo, fechs, mets, anteriores, dia] = await Promise.all([
      tentarCarregar(resumo(filtros, 'total')),
      tentarCarregar(modo === 'dia' ? Promise.resolve([]) : resumo(filtros, modo === 'mes' ? 'dia' : 'mes')),
      tentarCarregar(buscarFechamentos()),
      tentarCarregar(listarMetas(ano)),
      tentarCarregar(listarVendasAnteriores(ano)),
      tentarCarregar(modo === 'dia' ? buscarLancamentos(filtros, 1, 1000) : Promise.resolve({ linhas: [] as Lancamento[], total: 0 })),
    ]);
    if (seq !== seqCarga.current) return null;
    const erroEssencial = primeiroErro(resumoTotal, dia, resumoGrupo);
    if (erroEssencial) throw erroEssencial;
    if (resumoTotal.valor) setTotais(somar(resumoTotal.valor));
    if (resumoGrupo.valor) setPorPeriodo(agruparPorPeriodo(resumoGrupo.valor));
    setFechamentos(fechs.valor ?? []);
    setFechamentosProntos(!fechs.erro);
    setAnterioresProntos(!anteriores.erro);
    setMetas(mets.valor ?? []);
    setMetasProntas(!mets.erro);
    setVendasAnteriores(anteriores.valor ?? []);
    if (dia.valor) { setLinhasDia(dia.valor.linhas); setTotalDia(dia.valor.total); }
    setPeriodoCarregado(chavePeriodo);
    setAtualizadoEm(new Date());
    return primeiroErro(resumoGrupo, fechs, mets, anteriores);
  }, [ano, modo, periodo.fim, periodo.inicio, chavePeriodo]);

  const recarregarTudo = useCallback(async (mostrarCarga = false, silencioso = false) => {
    // Trocar Dia/Mês/Ano não desmonta a lista: os dados anteriores ficam
    // visíveis, só esmaecidos, até os novos chegarem. Colapsar para um
    // "Carregando..." encolhia a página e puxava a rolagem para o topo.
    if (mostrarCarga && !jaCarregouRef.current) setCarregando(true);
    else if (!silencioso) setAtualizando(true);
    const seq = ++seqCarga.current;
    try {
      setErro(null);
      const [erroCadastros, erroPeriodo] = await Promise.all([carregarCadastros(seq), carregarPeriodo(seq)]);
      if (seq === seqCarga.current) {
        jaCarregouRef.current = true;
        const aviso = erroPeriodo ?? erroCadastros;
        if (aviso) setErro(`Parte das informações não carregou: ${traduzirErro(aviso)}`);
      }
    }
    catch (e) {
      if (seq === seqCarga.current) {
        // Falha transitória em recarga silenciosa (polling/realtime) não
        // apaga o período que já está na tela: mantém dados e mostra o
        // aviso. Só volta ao esqueleto se nada carregou ainda.
        if (!jaCarregouRef.current) setPeriodoCarregado(null);
        setErro(traduzirErro(e));
      }
    }
    finally { if (seq === seqCarga.current) { setCarregando(false); setAtualizando(false); } }
  }, [carregarCadastros, carregarPeriodo]);

  useEffect(() => { void recarregarTudo(true); }, [recarregarTudo]);

  // Auditoria: registra a entrada uma vez por sessão do navegador.
  // Conta de e-mail também fica lembrada neste aparelho (só o e-mail).
  useEffect(() => {
    void registrarLoginUmaVez(`${eu.tipoAcesso}:${eu.id}`);
    if (eu.tipoAcesso === 'email' && eu.email) lembrarEmail(eu.email);
  }, [eu.id, eu.tipoAcesso, eu.email]);

  // Bolinha de aviso na aba da Área do Administrador: só a conta máxima
  // consulta os boletos; atualiza por realtime e conferência periódica,
  // sem precisar abrir a área.
  useEffect(() => {
    if (!eu.adminMaximo) { setBoletosAtrasados(0); return; }
    let ativo = true;
    const conferir = () => {
      contarBoletosAtrasados()
        .then((qtd) => { if (ativo) setBoletosAtrasados(qtd); })
        .catch(() => { /* aviso opcional: mantém o último número */ });
    };
    conferir();
    const canal = supabase.channel(`boletos-aviso-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'boletos' }, conferir)
      .subscribe();
    const intervalo = window.setInterval(() => {
      if (document.visibilityState === 'visible') conferir();
    }, 60000);
    const aoFocar = () => conferir();
    window.addEventListener('focus', aoFocar);
    return () => {
      ativo = false;
      window.clearInterval(intervalo);
      window.removeEventListener('focus', aoFocar);
      void supabase.removeChannel(canal);
    };
  }, [eu.adminMaximo, eu.id]);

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
      void recarregarTudo(false, true);
    }, 45000);
    const aoVoltar = () => { if (document.visibilityState === 'visible') void recarregarTudo(false, true); };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => { window.clearTimeout(timer); window.clearInterval(intervalo); document.removeEventListener('visibilitychange', aoVoltar); void supabase.removeChannel(canal); };
  }, [recarregarTudo]);

  const hoje = hojeBahia();
  const noLimiteFuturo = modo === 'dia' ? data >= hoje : modo === 'mes' ? data.slice(0, 7) >= hoje.slice(0, 7) : ano >= partesData(hoje).ano;
  function definirData(nova: string) {
    if (!dataValida(nova) || partesData(nova).ano < 2000) { avisar('Informe uma data válida a partir de 2000.', true); return; }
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
    if (exportando || !resumoPronto) return;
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
    if (!resumoPronto) return;
    const texto = resumoTexto(`Ion Eletric · Caixa da Loja — ${periodo.titulo}`, totais, atualizadoEm ? `Atualizado em ${formatarDataHora(atualizadoEm.toISOString())}` : undefined, valoresAnterioresAtual);
    try { await navigator.clipboard.writeText(texto); avisar('Resumo copiado.'); }
    catch { avisar('Não foi possível copiar automaticamente.', true); }
  }

  const fechamentoDia = periodoPronto ? fechamentos.find((f) => f.data === data) : undefined;
  const metaAtual = metaDoPeriodo(periodo.inicio, periodo.fim, metas);
  const metaDescricaoAtual = descricaoMetaPeriodo(periodo.inicio, periodo.fim, metas);

  return (
    <div className="app">
      <header className="topo">
        <div className="topo-interno">
          <MarcaLogo compacta />
          <Carrossel as="nav" dependencia={tela} className="nav-principal" ariaLabel="Principal">
            <button className={tela === 'caixa' ? 'ativo' : ''} onClick={() => trocarTela('caixa')}>Caixa</button>
            <button className={tela === 'materiais' ? 'ativo' : ''} onClick={() => trocarTela('materiais')}>Materiais</button>
            {eu.papel === 'admin' && <button className={tela === 'relatorios' ? 'ativo' : ''} onClick={() => trocarTela('relatorios')}>Relatórios</button>}
            {eu.papel === 'admin' && <button className={tela === 'financeiro' ? 'ativo' : ''} onClick={() => trocarTela('financeiro')}>Financeiro</button>}
            <button className={tela === 'configuracoes' ? 'ativo' : ''} onClick={() => trocarTela('configuracoes')}>Configurações</button>
            {eu.adminMaximo && (
              <button className={`nav-admin${tela === 'administrador' ? ' ativo' : ''}`}
                aria-label={boletosAtrasados > 0 ? `Área do Administrador, ${boletosAtrasados} boleto${boletosAtrasados === 1 ? '' : 's'} atrasado${boletosAtrasados === 1 ? '' : 's'}` : 'Área do Administrador'}
                onClick={() => trocarTela('administrador')}>
                Área do Administrador
                {boletosAtrasados > 0 && <span className="nav-admin-badge" aria-hidden="true">{boletosAtrasados > 99 ? '99+' : boletosAtrasados}</span>}
              </button>
            )}
          </Carrossel>
          <div className="usuario"><span><strong>{eu.nome}</strong><small>{eu.adminMaximo ? 'Administrador máximo' : rotuloPapel(eu.papel)}</small></span><button className="botao secundario pequeno" onClick={() => { if (eu.tipoAcesso !== 'dispositivo' || window.confirm(TEXTO_CONFIRMAR_SAIDA_APARELHO)) void sairParaTelaInicial(); }}>Trocar usuário</button><button className="botao primario pequeno" onClick={() => { if (eu.tipoAcesso !== 'dispositivo' || window.confirm(TEXTO_CONFIRMAR_SAIDA_APARELHO)) void sairParaTelaInicial(); }}>Sair</button></div>
        </div>
      </header>

      <main className="conteudo">
        {erro && <div className="aviso erro" role="alert">{erro} <button onClick={() => void recarregarTudo(true)}>Tentar de novo</button></div>}
        {eu.tipoAcesso === 'dispositivo' && eu.sessaoExpiraEm && (() => {
          const dias = Math.ceil((Date.parse(eu.sessaoExpiraEm) - Date.now()) / 86_400_000);
          return dias <= 7 ? (
            <div className="aviso alerta" role="status">
              {dias <= 0
                ? 'Sua autorização sem PIN vence hoje. '
                : `Sua autorização sem PIN vence em ${dias} dia${dias === 1 ? '' : 's'} (${formatarDataHora(eu.sessaoExpiraEm)}). `}
              Peça ao administrador para renovar em Configurações antes do vencimento; depois dele será preciso solicitar e aprovar de novo.
            </div>
          ) : null;
        })()}
        {visitadas.has('materiais') && <div className="tela" hidden={tela !== 'materiais'}><Suspense fallback={<div className="esqueleto-bloco esqueleto-tela" role="status" aria-label="Carregando materiais" />}><Materiais key={`materiais-${ativacoes.materiais ?? 0}`} ativo={tela === 'materiais'} avisar={avisar} /></Suspense></div>}
        {eu.papel === 'admin' && visitadas.has('relatorios') && <div className="tela" hidden={tela !== 'relatorios'}><Suspense fallback={<div className="esqueleto-bloco esqueleto-tela" role="status" aria-label="Carregando relatórios" />}><Relatorios key={`relatorios-${ativacoes.relatorios ?? 0}`} categorias={categorias} pessoas={pessoas} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} eu={eu} avisar={avisar} recarregar={() => recarregarTudo(false)} /></Suspense></div>}
        {eu.papel === 'admin' && visitadas.has('financeiro') && <div className="tela" hidden={tela !== 'financeiro'}><Suspense fallback={<div className="esqueleto-bloco esqueleto-tela" role="status" aria-label="Carregando financeiro" />}><Financeiro key={`financeiro-${ativacoes.financeiro ?? 0}`} ativo={tela === 'financeiro'} eu={eu} hoje={hojeBahia()} avisar={avisar} /></Suspense></div>}
        {visitadas.has('configuracoes') && <div className="tela" hidden={tela !== 'configuracoes'}><Configuracoes key={`configuracoes-${ativacoes.configuracoes ?? 0}`} eu={eu} categorias={categorias} pessoas={pessoas} metas={metas} vendasAnteriores={vendasAnteriores} ano={ano} mes={mes} avisar={avisar} recarregar={() => recarregarTudo(false)} recarregarEu={recarregarEu} /></div>}
        {eu.adminMaximo && visitadas.has('administrador') && <div className="tela" hidden={tela !== 'administrador'}><AreaAdministrador key={`administrador-${ativacoes.administrador ?? 0}`} avisar={avisar} abrirRelatorios={() => trocarTela('relatorios')} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} /></div>}
        <div className="tela" hidden={tela !== 'caixa'}>
          <div className="segmentado subabas-caixa" role="tablist" aria-label="Caixa ou Caixa físico" data-visao={visaoCaixa}>
            <span className="subabas-capsula" aria-hidden="true" />
            <button type="button" role="tab" aria-selected={visaoCaixa === 'lancamentos'}
              className={visaoCaixa === 'lancamentos' ? 'ativo' : ''}
              onClick={() => setVisaoCaixa('lancamentos')}>Caixa</button>
            {eu.papel === 'admin' && <button type="button" role="tab" aria-selected={visaoCaixa === 'fisico'}
              className={visaoCaixa === 'fisico' ? 'ativo' : ''}
              onClick={() => setVisaoCaixa('fisico')}>Caixa físico</button>}
          </div>
          <div key={visaoCaixa} className="subaba-conteudo">
          {visaoCaixa === 'fisico' && eu.papel === 'admin' ? (
            <PainelCaixaFisico eu={eu} avisar={avisar} />
          ) : (
          <>
            <section className="cabecalho-periodo cabecalho-centrado cabecalho-visao">
              <div>
                <p className="sobretitulo">Visão {modo === 'dia' ? 'do dia' : modo === 'mes' ? 'do mês' : 'do ano'}</p>
                <h1><span key={periodo.titulo} className="titulo-troca">{periodo.titulo}</span></h1>
                <p className={`atualizado${atualizando ? ' atualizando' : ''}`}>{periodoPronto && atualizadoEm ? `Atualizado às ${formatarHora(atualizadoEm.toISOString())} · horário da Bahia` : 'Atualizando…'}</p>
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

            {modo === 'dia' && <><SemanaAtual data={data} eu={eu} fechamentos={fechamentos} abrirDia={setData} /><NovoLancamento euId={eu.id} data={data} categorias={categorias.filter((c) => c.ativa)} aguardandoDados={!periodoPronto || (!fechamentosProntos && eu.papel !== 'admin')} bloqueado={!periodoPronto || (!fechamentosProntos && eu.papel !== 'admin') || (Boolean(fechamentoDia) && eu.papel !== 'admin') || !podeLancarNaData(data, eu.papel)} fechado={Boolean(fechamentoDia)} futuro={dataFutura(data)} foraDaSemana={!podeLancarNaData(data, eu.papel)} avisar={avisar} recarregar={() => recarregarTudo(false)} /></>}
            {periodoPronto ? <PainelTotais totais={totais} atualizando={atualizando} /> : erro ? <p className="aviso alerta" role="status">Totais indisponíveis para este período. Tente atualizar.</p> : <div className="esqueleto-bloco esqueleto-lista" role="status" aria-label="Aguardando dados do período" />}
            {resumoPronto && metasProntas && eu.papel === 'admin' && <CartaoMeta titulo={modo === 'dia' ? 'Meta do dia' : modo === 'mes' ? `Meta de ${nomeMes(mes)}` : `Meta de ${ano}`} entradasSite={totais.entradas} valoresAnteriores={valoresAnterioresAtual} meta={metaAtual} descricao={metaDescricaoAtual} admin={eu.papel === 'admin'} abrirConfig={() => trocarTela('configuracoes')} />}

            <section className="barra-acoes cartao">
              <div><strong>Resumo e backup</strong><span>Exporte para Excel/CSV e guarde no SharePoint.</span></div>
              <div className="acoes">
                <button className="botao secundario" disabled={!resumoPronto} onClick={() => void copiarResumo()}>Copiar resumo</button>
                {eu.papel === 'admin' && <button className="botao secundario" disabled={exportando || !resumoPronto} onClick={() => void exportarPeriodo()}>{exportando ? 'Exportando…' : 'Exportar planilha'}</button>}
                {periodoPronto && fechamentosProntos && modo === 'dia' && eu.papel === 'admin' && <FechamentoDia euId={eu.id} data={data} fechamento={fechamentoDia} totais={totais} titulo={periodo.titulo} avisar={avisar} recarregar={() => recarregarTudo(false)} />}
              </div>
            </section>

            {carregando || !periodoPronto ? (erro ? <p className="nota">Os lançamentos serão exibidos após a confirmação do período.</p> : <div className="esqueleto-bloco esqueleto-lista" role="status" aria-label="Carregando lançamentos" />) : (
            <div key={`${modo}-${data}`} className={`troca-conteudo${atualizando ? ' conteudo-atualizando' : ''}`} aria-busy={atualizando}>
            {modo === 'dia' ? (
              <>{totalDia > linhasDia.length && <p className="aviso" role="status">Mostrando {linhasDia.length} de {totalDia} lançamentos deste dia. Use Relatórios → Busca para ver todos; os totais acima já consideram todos.</p>}<ListaLancamentos linhas={linhasDia} nomeCategoria={nomeCategoria} nomePessoa={nomePessoa} eu={eu} diasFechados={new Set(fechamentoDia ? [data] : [])} categorias={categorias} avisar={avisar} recarregar={() => recarregarTudo(false)} vazio="Nenhum lançamento neste dia. Use a linha de lançamento acima para registrar o primeiro." /></>
            ) : modo === 'mes' ? (
              <VisaoMes data={data} porPeriodo={porPeriodo} fechamentos={fechamentos} valoresAnteriores={valoresAnterioresAtual} abrirDia={(d) => { if (dataFutura(d)) return; setData(d); setModo('dia'); }} />
            ) : (
              <VisaoAno ano={ano} porPeriodo={porPeriodo} metas={metas} vendasAnteriores={vendasAnteriores} abrirMes={(m) => { const nova = `${ano}-${String(m).padStart(2, '0')}-01`; if (dataFutura(nova)) return; setData(nova); setModo('mes'); }} />
            )}
            </div>
            )}
          </>
          )}
          </div>
        </div>
      </main>
      <footer><img className="footer-logo" src="/ion-electric-logo.webp" alt="Íon Electric" width={780} height={218} loading="lazy" decoding="async" /><span>Dados salvos em banco na nuvem · Exportação CSV para backup no SharePoint/Excel</span><small className="build-info">Versão {rotuloBuildInfo()}</small></footer>
    </div>
  );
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
  useTravarRolagemFundo();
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

function NovoLancamento({ euId, data, categorias, bloqueado, aguardandoDados, fechado, futuro, foraDaSemana, avisar, recarregar }: { euId: string; data: string; categorias: Categoria[]; bloqueado: boolean; aguardandoDados?: boolean; fechado: boolean; futuro?: boolean; foraDaSemana?: boolean; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void> }) {
  const [tipo, setTipo] = useState<Tipo>('entrada');
  const [valor, setValor] = useState('');
  const [forma, setForma] = useState<Forma>('pix');
  const [descricao, setDescricao] = useState('');
  const [categoriaId, setCategoriaId] = useState('');
  const [parcelas, setParcelas] = useState('1');
  const [bandeira, setBandeira] = useState<Bandeira | ''>('');
  const [taxaManual, setTaxaManual] = useState('');
  const bandeirasOpcoes = useBandeiras();
  const [salvando, setSalvando] = useState(false);
  const salvandoRef = useRef(false);
  const [arquivoComprovante, setArquivoComprovante] = useState<ArquivoComprovante | null>(null);
  const [pendenteEnvio, setPendenteEnvio] = useState<{ lancamentoId: string; arquivo: ArquivoComprovante; valor: number } | null>(null);
  const [entrouDinheiro, setEntrouDinheiro] = useState<Contagem>(contagemVazia());
  const [saiuDinheiro, setSaiuDinheiro] = useState<Contagem>(contagemVazia());
  const [saldoGaveta, setSaldoGaveta] = useState<SaldoCaixaFisico | null>(null);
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

  // Atualiza a contagem da gaveta quando outro aparelho movimenta dinheiro;
  // a transação no banco continua sendo a autoridade final.
  useEffect(() => {
    if (forma !== 'dinheiro') { setSaldoGaveta(null); return; }
    let ativo = true;
    let seq = 0;
    const atualizar = async () => {
      const pedido = ++seq;
      try {
        const saldo = await carregarSaldoCaixaFisico();
        if (ativo && pedido === seq) setSaldoGaveta(saldo);
      } catch { if (ativo && pedido === seq) setSaldoGaveta(null); }
    };
    void atualizar();
    const canal = supabase.channel(`gaveta-lancamento-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'caixa_fisico_movimentos' }, atualizar).subscribe();
    const intervalo = window.setInterval(() => { if (document.visibilityState === 'visible') void atualizar(); }, 15000);
    return () => { ativo = false; window.clearInterval(intervalo); void supabase.removeChannel(canal); };
  }, [forma, data]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (salvandoRef.current || salvando || bloqueado) return;
    const numero = parseValor(valor);
    const qtdParcelas = forma === 'credito' ? Number(parcelas) : null;
    const erro = validarLancamento({ tipo, forma, valor: numero, parcelas: qtdParcelas, descricao });
    if (erro) return avisar(erro, true);
    const vendaCartao = tipo === 'entrada' && (forma === 'debito' || forma === 'credito');
    if (vendaCartao && !bandeira) return avisar('Escolha a bandeira do cartão (Visa, Mastercard, Elo…). A taxa e a data de queda são dela.', true);
    const desconto = vendaCartao ? descontoManual(taxaManual, numero ?? 0) : null;
    if (desconto === 'invalido') return avisar('Taxa manual inválida: informe o valor descontado em reais, de R$ 0 até o valor da venda, ou deixe em branco para usar a taxa da bandeira.', true);
    if (!categoriaId || !categorias.some((c) => c.id === categoriaId)) return avisar('Escolha uma categoria ativa.', true);
    if (forma === 'dinheiro') {
      const valorCentavos = Math.round((numero ?? 0) * 100);
      const entrouCentavos = totalCentavos(entrouDinheiro);
      const saiuCentavos = totalCentavos(saiuDinheiro);
      if (tipo === 'entrada') {
        if (entrouCentavos < valorCentavos) {
          return avisar(`Informe as notas/moedas recebidas: selecionado ${formatarBRL(entrouCentavos / 100)} para uma venda de ${formatarBRL(numero ?? 0)}.`, true);
        }
        if (entrouCentavos - saiuCentavos !== valorCentavos) {
          return avisar(`O troco precisa fechar a conta: recebido ${formatarBRL(entrouCentavos / 100)} − troco ${formatarBRL(saiuCentavos / 100)} = ${formatarBRL((entrouCentavos - saiuCentavos) / 100)}, mas a venda é ${formatarBRL(numero ?? 0)}. Ajuste o troco para ${formatarBRL((entrouCentavos - valorCentavos) / 100)}.`, true);
        }
      } else if (saiuCentavos !== valorCentavos) {
        return avisar(`Informe exatamente quais notas/moedas saíram: selecionado ${formatarBRL(saiuCentavos / 100)} para uma saída de ${formatarBRL(numero ?? 0)}.`, true);
      }
    }
    salvandoRef.current = true;
    setSalvando(true);
    // A gaveta é conferida pelo banco, na mesma transação. Não bloquear
    // uma tentativa por contagem local que pode ter mudado em outro aparelho
    // (nem impedir a confirmação de uma venda já salva após perder a resposta).
    let lancamentoId: string | null = null;
    let error: unknown = null;
    try {
      if (forma === 'dinheiro') {
        lancamentoId = await salvarLancamentoDinheiro({
          clientId: clientIdRef.current,
          data, tipo, valor: numero ?? 0,
          descricao: descricao.trim(), categoriaId,
          entrou: tipo === 'entrada' ? entrouDinheiro : {},
          saiu: saiuDinheiro,
        });
      } else {
        const campos = {
          client_id: clientIdRef.current,
          data, tipo, valor: numero, forma,
          parcelas: forma === 'credito' ? qtdParcelas : null,
          bandeira: vendaCartao ? bandeira : null,
          taxa_manual: desconto !== null,
          taxa_desconto_valor: desconto,
          descricao: descricao.trim(), categoria_id: categoriaId, criado_por: euId,
        };
        const resultado = await supabase.from('lancamentos').insert(campos).select('id').single();
        error = resultado.error;
        lancamentoId = (resultado.data as { id?: string } | null)?.id ?? null;
        if (error || !lancamentoId) {
          // Se a escrita completou e a resposta se perdeu, consultar a
          // chave idempotente confirma o original, sem inserir outra venda.
          try {
            const anterior = await supabase.from('lancamentos')
              .select('id,data,tipo,valor,forma,parcelas,bandeira,taxa_manual,taxa_desconto_valor,descricao,categoria_id,criado_por')
              .eq('client_id', campos.client_id).eq('criado_por', euId).maybeSingle();
            if (!anterior.error && anterior.data) {
              const l = anterior.data;
              const iguais = l.data === campos.data && l.tipo === campos.tipo
                && Number(l.valor) === campos.valor && l.forma === campos.forma
                && (l.parcelas ?? null) === campos.parcelas && (l.bandeira ?? null) === campos.bandeira
                && Boolean(l.taxa_manual) === campos.taxa_manual
                && (l.taxa_desconto_valor == null ? null : Number(l.taxa_desconto_valor)) === campos.taxa_desconto_valor
                && l.descricao === campos.descricao && l.categoria_id === campos.categoria_id;
              if (iguais) { lancamentoId = String(l.id); error = null; }
              else error = new Error('Este lançamento já foi registrado com dados diferentes. Confira o histórico antes de criar outro.');
            }
          } catch { /* mantém a falha original; não confirma uma venda incerta */ }
        }
      }
    } catch (e) { error = e; }
    if (error || !lancamentoId) {
      salvandoRef.current = false; setSalvando(false);
      return avisar(error ? traduzirErro(error) : 'Não foi possível confirmar o lançamento salvo.', true);
    }

    clientIdRef.current = crypto.randomUUID();
    const arquivoParaEnviar = tipo === 'saida' ? arquivoComprovante : null;
    setValor(''); setDescricao(''); setParcelas('1'); setTaxaManual(''); setArquivoComprovante(null);
    setEntrouDinheiro(contagemVazia()); setSaiuDinheiro(contagemVazia());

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
    if (forma === 'dinheiro') {
      try { setSaldoGaveta(await carregarSaldoCaixaFisico()); } catch { setSaldoGaveta(null); }
    }
    salvandoRef.current = false;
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
        <label className="campo-forma"><span>Forma</span><select value={forma} disabled={bloqueado} onChange={(e) => setForma(e.target.value as Forma)}>{FORMAS.map((f) => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}</select></label>
        {tipo === 'entrada' && (forma === 'debito' || forma === 'credito') && <label className="campo-bandeira"><span>Bandeira</span><select value={bandeira} disabled={bloqueado} onChange={(e) => setBandeira(e.target.value as Bandeira | '')}><option value="">Escolha…</option>{bandeirasOpcoes.map((b) => <option key={b.valor} value={b.valor}>{b.rotulo}</option>)}</select></label>}
        {forma === 'credito' && <label className="campo-parcelas"><span>Parcelas</span><input type="number" min="1" max="24" value={parcelas} disabled={bloqueado} onChange={(e) => setParcelas(e.target.value)} /></label>}
        <label className="campo-descricao"><span>Descrição</span><input maxLength={200} placeholder="Ex.: venda balcão, fornecedor…" value={descricao} disabled={bloqueado} onChange={(e) => setDescricao(e.target.value)} /></label>
        <label className="campo-categoria"><span>Categoria</span><select value={categoriaId} disabled={bloqueado} onChange={(e) => { categoriaManualRef.current = true; setCategoriaId(e.target.value); }}>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
        {tipo === 'entrada' && (forma === 'debito' || forma === 'credito') && <CampoTaxaManual valorVenda={parseValor(valor)} texto={taxaManual} aoMudar={setTaxaManual} disabled={bloqueado} />}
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
      {forma === 'dinheiro' && (
        <div className="dinheiro-detalhe">
          {tipo === 'entrada' ? (
            <>
              <SeletorDenominacoes
                titulo="Notas e moedas recebidas do cliente"
                descricao="Informe exatamente o que entrou na gaveta. Se recebeu a mais, detalhe o troco abaixo."
                contagem={entrouDinheiro}
                aoMudar={setEntrouDinheiro}
                disabled={bloqueado || salvando}
              />
              <SeletorDenominacoes
                titulo="Troco devolvido (se houver)"
                descricao="O que saiu da gaveta de volta para o cliente. Recebido − troco precisa ser o valor da venda."
                contagem={saiuDinheiro}
                aoMudar={setSaiuDinheiro}
                disabled={bloqueado || salvando}
                disponivel={saldoGaveta ? Object.fromEntries(
                  Object.keys({ ...saldoGaveta.contagem, ...entrouDinheiro }).map((k) => [
                    k, (saldoGaveta.contagem[k] ?? 0) + (entrouDinheiro[k] ?? 0),
                  ]),
                ) : null}
              />
              <p className="dinheiro-resumo" role="status">
                Recebido <strong>{formatarBRL(totalCentavos(entrouDinheiro) / 100)}</strong>
                {' · '}Troco <strong>{formatarBRL(totalCentavos(saiuDinheiro) / 100)}</strong>
                {' · '}Fica na gaveta <strong>{formatarBRL((totalCentavos(entrouDinheiro) - totalCentavos(saiuDinheiro)) / 100)}</strong>
                {parseValor(valor) !== null && <> · Venda <strong>{formatarBRL(parseValor(valor) ?? 0)}</strong></>}
              </p>
            </>
          ) : (
            <>
              <SeletorDenominacoes
                titulo="Notas e moedas que saíram da gaveta"
                descricao="Informe exatamente o que foi retirado. Não dá para tirar denominação além do que há na gaveta."
                contagem={saiuDinheiro}
                aoMudar={setSaiuDinheiro}
                disabled={bloqueado || salvando}
                disponivel={saldoGaveta?.contagem ?? null}
              />
              <p className="dinheiro-resumo" role="status">
                Retirando <strong>{formatarBRL(totalCentavos(saiuDinheiro) / 100)}</strong>
                {parseValor(valor) !== null && <> · Saída <strong>{formatarBRL(parseValor(valor) ?? 0)}</strong></>}
              </p>
            </>
          )}
        </div>
      )}
      {bloqueado && <p className="nota">{aguardandoDados ? 'Aguarde a confirmação dos dados deste período para lançar.' : futuro ? 'Dia futuro: o lançamento libera quando o dia chegar.' : foraDaSemana ? 'Funcionário só pode lançar do sábado da semana atual até hoje.' : 'Este dia está fechado. Só o administrador pode lançar ou alterar.'}</p>}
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
      let exclusao = supabase.from('lancamentos').delete().eq('id', l.id);
      if (l.versao != null) exclusao = exclusao.eq('versao', l.versao);
      try {
        confirmarMutacao(await exclusao.select('id'));
      } catch (e) {
        if (l.versao != null && e instanceof Error
            && e.message.startsWith('Nenhum registro foi alterado')) {
          throw new Error('Conflito de edição: este lançamento foi alterado em outro aparelho. Atualize a tela, confira os valores atuais e tente de novo.');
        }
        throw e;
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
      <div className="tabela-rolagem"><table className="tabela-lancamentos">
        <thead><tr><th>{mostrarData ? 'Data e hora' : 'Hora'}</th><th>Tipo</th><th className="numero">Valor</th><th>Forma</th><th>Descrição</th><th>Comprovante</th><th>Categoria</th><th>Quem lançou</th><th><span className="sr-only">Ações</span></th></tr></thead>
        <tbody>{linhas.map((l) => {
          const podeAlterar = eu.papel === 'admin' || (l.criado_por === eu.id && !diasFechados.has(l.data) && podeLancarNaData(l.data, eu.papel));
          const comprovante = l.tipo === 'saida' ? l.comprovante : null;
          const miniatura = comprovante ? miniaturas.get(comprovante.caminho) : undefined;
          return <tr key={l.id}>
            <td className="hora" data-rotulo="Hora">{mostrarData ? `${formatarData(l.data)} · ` : ''}{formatarHora(l.criado_em)}{l.retroativo && <small>retroativo</small>}{l.alterado_em && <small>editado {formatarDataHora(l.alterado_em)}</small>}</td>
            <td data-rotulo="Tipo"><span className={`etiqueta ${l.tipo}`}>{rotuloTipo(l.tipo)}</span></td>
            <td className={`numero valor ${l.tipo}`} data-rotulo="Valor">{l.tipo === 'saida' ? '− ' : '+ '}{formatarBRL(l.valor)}</td>
            <td data-rotulo="Forma">{rotuloForma(l.forma)}{l.bandeira ? <small>{rotuloBandeira(l.bandeira)}</small> : null}{l.parcelas && l.parcelas > 1 ? <small>{l.parcelas}x</small> : null}
              {l.forma === 'dinheiro' && (l.dinheiro
                ? <small className="detalhe-dinheiro">{l.tipo === 'entrada'
                    ? <>recebido {resumirContagem(l.dinheiro.entrou) || '—'}{resumirContagem(l.dinheiro.saiu) ? <> · troco {resumirContagem(l.dinheiro.saiu)}</> : null}</>
                    : <>saiu {resumirContagem(l.dinheiro.saiu) || '—'}</>}</small>
                : <small className="detalhe-dinheiro sem">sem detalhamento</small>)}
            </td>
            <td className="descricao" data-rotulo="Descrição">{l.descricao || '—'}</td>
            <td className="celula-comprovante" data-rotulo="Comprovante">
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
            <td data-rotulo="Categoria">{nomeCategoria(l.categoria_id)}</td>
            <td data-rotulo="Quem lançou">{nomePessoa(l.criado_por)}{l.alterado_por && <small>por {nomePessoa(l.alterado_por)}</small>}</td>
            <td className="acoes-linha" data-rotulo="Ações">{podeAlterar && <><button onClick={() => setEditando(l)}>Editar</button><button className="perigo" onClick={() => void excluir(l)}>Excluir</button></>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {editando && <EditarLancamento lancamento={editando} eu={eu} diasFechados={diasFechados} categorias={categorias.filter((c) => c.ativa || c.id === editando.categoria_id)} nomePessoa={nomePessoa} fechar={() => setEditando(null)} avisar={avisar} recarregar={recarregar} />}
      {visualizando && <VisualizadorComprovante lancamento={visualizando} nomePessoa={nomePessoa} fechar={() => setVisualizando(null)} avisar={avisar} />}
    </section>
  );
}

function EditarLancamento({ lancamento, eu, diasFechados, categorias, nomePessoa, fechar, avisar, recarregar }: { lancamento: Lancamento; eu: Eu; diasFechados: Set<string>; categorias: Categoria[]; nomePessoa: (id: string | null) => string; fechar: () => void; avisar: (t: string, erro?: boolean) => void; recarregar: () => Promise<void> }) {
  useTravarRolagemFundo();
  const [data, setData] = useState(lancamento.data);
  const [tipo, setTipo] = useState<Tipo>(lancamento.tipo);
  const [valor, setValor] = useState(String(lancamento.valor).replace('.', ','));
  const [forma, setForma] = useState<Forma>(lancamento.forma);
  const [parcelas, setParcelas] = useState(String(lancamento.parcelas ?? 1));
  const [bandeira, setBandeira] = useState<Bandeira | ''>(lancamento.bandeira ?? '');
  const [taxaManual, setTaxaManual] = useState(
    lancamento.taxa_manual && lancamento.taxa_desconto_valor != null
      ? String(lancamento.taxa_desconto_valor).replace('.', ',') : '',
  );
  const bandeirasOpcoes = useBandeiras();
  const [descricao, setDescricao] = useState(lancamento.descricao);
  const [categoriaId, setCategoriaId] = useState(lancamento.categoria_id);
  const [salvando, setSalvando] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const [arquivoNovo, setArquivoNovo] = useState<ArquivoComprovante | null>(null);
  const [removerExistente, setRemoverExistente] = useState(false);
  const [comprovanteJaRemovido, setComprovanteJaRemovido] = useState(false);
  const [visualizando, setVisualizando] = useState(false);
  const [erroParcial, setErroParcial] = useState<string | null>(null);
  const [entrouDinheiro, setEntrouDinheiro] = useState<Contagem>(lancamento.dinheiro?.entrou ?? contagemVazia());
  const [saiuDinheiro, setSaiuDinheiro] = useState<Contagem>(lancamento.dinheiro?.saiu ?? contagemVazia());
  const [manterSemDetalhe, setManterSemDetalhe] = useState(
    lancamento.forma === 'dinheiro' && !lancamento.dinheiro,
  );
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
    const vendaCartao = tipo === 'entrada' && (forma === 'debito' || forma === 'credito');
    const desconto = vendaCartao ? descontoManual(taxaManual, numero) : null;
    if (desconto === 'invalido') {
      throw new Error('Taxa manual inválida: informe o valor descontado em reais, de R$ 0 até o valor da venda, ou deixe em branco para usar a taxa da bandeira.');
    }
    // Sem taxa manual: limpa e zera o percentual para o banco voltar
    // à taxa da bandeira/geral. Com manual: o desconto em R$ manda.
    const aplicarTaxa = vendaCartao && (desconto !== null || lancamento.taxa_manual === true);
    const camposTaxa = {
      taxa_manual: desconto !== null,
      taxa_desconto_valor: desconto,
      taxa_percentual: null,
    };
    if (forma === 'dinheiro' && !manterSemDetalhe) {
      await salvarLancamentoDinheiro({
        id: lancamento.id,
        versaoEsperada: lancamento.versao ?? null,
        data, tipo, valor: numero,
        descricao: descricao.trim(), categoriaId,
        entrou: tipo === 'entrada' ? entrouDinheiro : {},
        saiu: saiuDinheiro,
      });
      return;
    }
    if (lancamento.forma === 'dinheiro' && lancamento.dinheiro && forma !== 'dinheiro') {
      await atualizarLancamentoRemovendoDinheiro({
        id: lancamento.id,
        data, tipo, valor: numero, forma,
        bandeira: tipo === 'entrada' && (forma === 'debito' || forma === 'credito') && bandeira ? bandeira : null,
        descontoValor: desconto,
        parcelas: forma === 'credito' ? Number(parcelas) : 1,
        descricao: descricao.trim(), categoriaId,
        versaoEsperada: lancamento.versao ?? null,
      });
      return;
    }
    let atualizacao = supabase.from('lancamentos').update({
      data,
      tipo,
      valor: numero,
      forma,
      parcelas: forma === 'credito' ? Number(parcelas) : null,
      bandeira: tipo === 'entrada' && (forma === 'debito' || forma === 'credito') && bandeira ? bandeira : null,
      ...(aplicarTaxa ? camposTaxa : {}),
      descricao: descricao.trim(),
      categoria_id: categoriaId,
    }).eq('id', lancamento.id);
    if (lancamento.versao != null) atualizacao = atualizacao.eq('versao', lancamento.versao);
    try {
      confirmarMutacao(await atualizacao.select('id'));
    } catch (e) {
      if (lancamento.versao != null && e instanceof Error
          && e.message.startsWith('Nenhum registro foi alterado')) {
        throw new Error('Conflito de edição: este lançamento foi alterado em outro aparelho. Atualize a tela, confira os valores atuais e tente de novo.');
      }
      throw e;
    }
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (salvando) return;
    if (!dataValida(data)) return avisar('Informe uma data válida.', true);
    if (dataFutura(data)) return avisar('Não é possível mover o lançamento para dia futuro. Espere o dia chegar.', true);
    if (eu.papel !== 'admin' && (!podeLancarNaData(data, eu.papel) || diasFechados.has(data))) return avisar('Funcionário só pode mover para dia aberto da semana atual.', true);
    if (tipo === 'entrada' && (forma === 'debito' || forma === 'credito') && !bandeira
      && (lancamento.tipo !== 'entrada' || lancamento.forma !== forma || Boolean(lancamento.bandeira))) {
      return avisar('Escolha a bandeira do cartão.', true);
    }
    if (existente && tipo !== 'saida' && !removerExistente) {
      return avisar('Remova o comprovante antes de transformar esta saída em entrada.', true);
    }
    const numero = parseValor(valor);
    const erro = validarLancamento({ tipo, forma, valor: numero, parcelas: forma === 'credito' ? Number(parcelas) : null, descricao });
    if (erro) return avisar(erro, true);
    if (forma === 'dinheiro' && !manterSemDetalhe) {
      const valorCentavos = Math.round((numero ?? 0) * 100);
      const entrouCentavos = totalCentavos(entrouDinheiro);
      const saiuCentavos = totalCentavos(saiuDinheiro);
      if (tipo === 'entrada' && entrouCentavos - saiuCentavos !== valorCentavos) {
        return avisar(`O detalhamento precisa fechar: recebido ${formatarBRL(entrouCentavos / 100)} − troco ${formatarBRL(saiuCentavos / 100)} = ${formatarBRL((entrouCentavos - saiuCentavos) / 100)}, mas o valor é ${formatarBRL(numero ?? 0)}.`, true);
      }
      if (tipo === 'saida' && saiuCentavos !== valorCentavos) {
        return avisar(`Informe exatamente quais notas/moedas saíram: selecionado ${formatarBRL(saiuCentavos / 100)} para uma saída de ${formatarBRL(numero ?? 0)}.`, true);
      }
    }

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
    {tipo === 'entrada' && (forma === 'debito' || forma === 'credito') && <label>Bandeira<select value={bandeira} onChange={(e) => setBandeira(e.target.value as Bandeira | '')}><option value="">Sem bandeira (taxa geral)</option>{bandeirasOpcoes.map((b) => <option key={b.valor} value={b.valor}>{b.rotulo}</option>)}</select></label>}
    {forma === 'credito' && <label>Parcelas<input type="number" min="1" max="24" value={parcelas} onChange={(e) => setParcelas(e.target.value)} /></label>}
    {tipo === 'entrada' && (forma === 'debito' || forma === 'credito') && <CampoTaxaManual valorVenda={parseValor(valor)} texto={taxaManual} aoMudar={setTaxaManual} />}
    <label>Categoria<select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
    <label className="largo">Descrição<input maxLength={200} value={descricao} onChange={(e) => setDescricao(e.target.value)} /></label>
    {forma === 'dinheiro' && lancamento.forma === 'dinheiro' && !lancamento.dinheiro && (
      <div className="largo dinheiro-legado">
        <p className="nota">
          Lançamento antigo em dinheiro, <strong>sem detalhamento</strong> de denominações
          (de antes do Caixa físico). Ele não mexe na gaveta.
        </p>
        <label className="alternancia">
          <input type="checkbox" checked={manterSemDetalhe} onChange={(e) => setManterSemDetalhe(e.target.checked)} />
          <span>Manter sem detalhamento (o administrador concilia pela contagem da gaveta)</span>
        </label>
        {!manterSemDetalhe && <p className="nota">Desmarcado: informe abaixo as denominações para este lançamento passar a movimentar a gaveta.</p>}
      </div>
    )}
    {forma === 'dinheiro' && !manterSemDetalhe && (
      <div className="largo dinheiro-detalhe">
        {tipo === 'entrada' ? (
          <>
            <SeletorDenominacoes
              titulo="Notas e moedas recebidas do cliente"
              contagem={entrouDinheiro}
              aoMudar={setEntrouDinheiro}
              disabled={salvando}
            />
            <SeletorDenominacoes
              titulo="Troco devolvido (se houver)"
              descricao="Recebido − troco precisa ser o valor do lançamento. Ao salvar, a gaveta é corrigida pela diferença."
              contagem={saiuDinheiro}
              aoMudar={setSaiuDinheiro}
              disabled={salvando}
            />
          </>
        ) : (
          <SeletorDenominacoes
            titulo="Notas e moedas que saíram da gaveta"
            descricao="Ao salvar, a gaveta é corrigida pela diferença para o detalhamento anterior."
            contagem={saiuDinheiro}
            aoMudar={setSaiuDinheiro}
            disabled={salvando}
          />
        )}
        <p className="dinheiro-resumo" role="status">
          {tipo === 'entrada'
            ? <>Recebido <strong>{formatarBRL(totalCentavos(entrouDinheiro) / 100)}</strong> · Troco <strong>{formatarBRL(totalCentavos(saiuDinheiro) / 100)}</strong> · Fica <strong>{formatarBRL((totalCentavos(entrouDinheiro) - totalCentavos(saiuDinheiro)) / 100)}</strong></>
            : <>Retirado <strong>{formatarBRL(totalCentavos(saiuDinheiro) / 100)}</strong></>}
          {parseValor(valor) !== null && <> · Valor <strong>{formatarBRL(parseValor(valor) ?? 0)}</strong></>}
        </p>
      </div>
    )}
    {lancamento.forma === 'dinheiro' && lancamento.dinheiro && forma !== 'dinheiro' && (
      <p className="nota largo">Ao salvar, o detalhamento em dinheiro será estornado da gaveta.</p>
    )}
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
      : await (async () => {
          confirmarMutacao(await supabase.from('fechamentos').delete().eq('data', data).select('data'));
          return { error: null };
        })();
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

