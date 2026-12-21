// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ativarContaDispositivo,
  contasDispositivo,
  encerrarDispositivoAtivo,
  podeApagarAcesso,
  revogacoesPendentes,
  tentarRevogacoesPendentes,
} from './dispositivo';
import dispositivoFonte from './dispositivo.ts?raw';
import appFonte from '../App.tsx?raw';
import migrationDispositivoFonte from '../../supabase/migrations/202612160910_auditoria_seguranca.sql?raw';
import migrationP0Fonte from '../../supabase/migrations/202612211600_identidade_admin_maximo_uuid.sql?raw';

function semearAparelhos() {
  window.localStorage.setItem('ion-eletric-dispositivos', JSON.stringify([
    { id: 'ativo', nome: 'Balcao', segredo: 'segredo-ativo' },
    { id: 'outro', nome: 'Estoque', segredo: 'segredo-outro' },
  ]));
  ativarContaDispositivo('ativo');
}

describe('apagar autorização encerrada da lista de acessos', () => {
  it('permite revogada, recusada e expirada', () => {
    expect(podeApagarAcesso('revogado')).toBe(true);
    expect(podeApagarAcesso('recusado')).toBe(true);
    expect(podeApagarAcesso('expirado')).toBe(true);
  });

  it('nunca permite ativa ou pendente', () => {
    expect(podeApagarAcesso('aprovado')).toBe(false);
    expect(podeApagarAcesso('pendente')).toBe(false);
  });
});

describe('sair/trocar/bloquear revoga o aparelho ativo no servidor', () => {
  beforeEach(() => {
    window.localStorage.clear();
    semearAparelhos();
  });

  it('revoga antes de limpar o local e não toca o outro aparelho conhecido', async () => {
    const revogar = vi.fn(async (segredo: string) => {
      void segredo;
      // No momento da revogação o segredo ainda existe localmente.
      expect(contasDispositivo().map((c) => c.id)).toContain('ativo');
      return true;
    });
    const resultado = await encerrarDispositivoAtivo({ revogar });
    expect(revogar).toHaveBeenCalledWith('segredo-ativo');
    expect(revogar).not.toHaveBeenCalledWith('segredo-outro');
    expect(resultado).toMatchObject({
      haviaAparelhoAtivo: true, revogadoNoServidor: true,
      revogacaoPendente: false, mensagem: null,
    });
    // Ativo saiu; o outro conhecido continua para entrar depois.
    expect(contasDispositivo().map((c) => c.id)).toEqual(['outro']);
    expect(window.localStorage.getItem('ion-eletric-dispositivo-ativo')).toBeNull();
    expect(revogacoesPendentes()).toBe(0);
  });

  it('sem aparelho ativo não chama o servidor', async () => {
    window.localStorage.removeItem('ion-eletric-dispositivo-ativo');
    const revogar = vi.fn(async () => true);
    const resultado = await encerrarDispositivoAtivo({ revogar });
    expect(revogar).not.toHaveBeenCalled();
    expect(resultado.haviaAparelhoAtivo).toBe(false);
  });

  it('servidor diz que já não estava ativo: não finge revogação', async () => {
    const resultado = await encerrarDispositivoAtivo({ revogar: async () => false });
    expect(resultado.revogadoNoServidor).toBe(false);
    expect(resultado.revogacaoPendente).toBe(false);
    expect(resultado.mensagem).toMatch(/já não estava ativo/);
    expect(contasDispositivo().map((c) => c.id)).toEqual(['outro']);
  });

  it('rede falha: não finge, remove local, fila pendente e aviso honesto', async () => {
    const resultado = await encerrarDispositivoAtivo({
      revogar: async () => { throw new Error('Failed to fetch'); },
    });
    expect(resultado.revogadoNoServidor).toBe(false);
    expect(resultado.revogacaoPendente).toBe(true);
    expect(resultado.mensagem).toMatch(/Não foi possível confirmar a revogação/);
    expect(resultado.mensagem).toMatch(/administrador/);
    expect(contasDispositivo().map((c) => c.id)).toEqual(['outro']);
    expect(revogacoesPendentes()).toBe(1);

    // Ao reabrir com rede, a fila conclui e some.
    const revogarDepois = vi.fn(async () => true);
    const fila = await tentarRevogacoesPendentes({ revogar: revogarDepois });
    expect(revogarDepois).toHaveBeenCalledWith('segredo-ativo');
    expect(fila).toEqual({ resolvidas: 1, restantes: 0 });
    expect(revogacoesPendentes()).toBe(0);
  });

  it('fila pendente que continua sem rede permanece para a próxima abertura', async () => {
    await encerrarDispositivoAtivo({ revogar: async () => { throw new Error('offline'); } });
    const fila = await tentarRevogacoesPendentes({
      revogar: async () => { throw new Error('offline'); },
    });
    expect(fila).toEqual({ resolvidas: 0, restantes: 1 });
    expect(revogacoesPendentes()).toBe(1);
  });

  it('timeout não prende o usuário na tela de saída', async () => {
    const resultado = await encerrarDispositivoAtivo({
      revogar: () => new Promise<boolean>(() => undefined),
      timeoutMs: 10,
    });
    expect(resultado.revogacaoPendente).toBe(true);
    expect(contasDispositivo().map((c) => c.id)).toEqual(['outro']);
  });
});

describe('reuso de aparelho revogado é negado no banco', () => {
  it('identidade do aparelho exige status aprovado, hash exato e sessão válida', () => {
    // Regra vigente de dispositivo_atual_id (migration de auditoria).
    expect(migrationDispositivoFonte).toContain("status = 'aprovado'");
    expect(migrationDispositivoFonte).toContain('sessao_expira_em > now()');
    expect(migrationDispositivoFonte).toContain('secret_hash = public.dispositivo_secret_hash()');
  });

  it('revogar o próprio retorna boolean e limpa papel/sessão', () => {
    expect(migrationP0Fonte).toContain('returns boolean');
    expect(migrationP0Fonte).toContain("status = 'revogado', papel = null, sessao_expira_em = null");
  });

  it('a tela encerra revogando e trocar para conhecido não revoga o outro', () => {
    expect(appFonte).toContain('encerrarDispositivoAtivo()');
    expect(appFonte).toContain('ativo.id !== c.id');
    expect(appFonte).toContain('tentarRevogacoesPendentes()');
    expect(dispositivoFonte).toContain('ion-eletric-revogacoes-pendentes');
  });
});
