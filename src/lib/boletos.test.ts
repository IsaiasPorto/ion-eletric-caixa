import { describe, expect, it } from 'vitest';
import {
  agruparBoletos,
  ordenarBoletos,
  previsaoBoletos,
  resumirBoletos,
  dividirValorParcelas,
  gerarParcelas,
  gerarVencimentosParcelas,
  statusBoleto,
  textoPrazo,
  validarBoleto,
  validarParcelas,
  type Boleto,
} from './boletos';
import boletosFonte from './boletos.ts?raw';
import dadosFonte from './dados.ts?raw';
import appFonte from '../App.tsx?raw';
import configFonte from '../HistoricoBuscaConfig.tsx?raw';
import migrationFonte from '../../supabase/migrations/202612171000_area_administrador_boletos.sql?raw';
import migrationSecundarioFonte from '../../supabase/migrations/202612171100_admin_secundario.sql?raw';
import migrationIonilsonFonte from '../../supabase/migrations/202612171300_admin_maximo_ionilson.sql?raw';
import migrationEmailFonte from '../../supabase/migrations/202612161500_email_sem_confirmacao.sql?raw';
import migrationP0Fonte from '../../supabase/migrations/202612211600_identidade_admin_maximo_uuid.sql?raw';
import configTomlFonte from '../../supabase/config.toml?raw';

const HOJE = '2026-12-17';
function boleto(parcial: Partial<Boleto>): Boleto {
  return {
    id: parcial.id ?? Math.random().toString(36),
    nome: 'Cimento', material: 'Cimento', grupo_id: null, parcela_numero: null, parcela_total: null,
    fornecedor: 'Fornecedor Tal', categoria: 'Material',
    valor: 100, vencimento: HOJE, pago_em: null, observacao: '',
    criado_em: '', atualizado_em: '', ...parcial,
  };
}

describe('administrador máximo sem e-mail no código', () => {
  it('nenhum arquivo da tela nem a migration guardam e-mail real da loja', () => {
    for (const fonte of [boletosFonte, dadosFonte, appFonte, configFonte, migrationFonte]) {
      expect(fonte).not.toMatch(/[a-z0-9._%+-]+@(gmail|googlemail)\.com/i);
    }
  });
  it('a tela pergunta ao banco quem é o administrador máximo', () => {
    expect(dadosFonte).toContain("supabase.rpc('eh_admin_maximo')");
    expect(dadosFonte).toContain("supabase.rpc('eh_usuario_admin_maximo'");
    expect(appFonte).toContain('eu.adminMaximo');
    expect(configFonte).toContain('idsAdminMaximo.has(p.id)');
  });
  it('migrations históricas sanitizadas não concedem por e-mail nem usam placeholder', () => {
    for (const fonte of [migrationFonte, migrationSecundarioFonte, migrationIonilsonFonte]) {
      expect(fonte).not.toContain('@exemplo.com');
      expect(fonte).not.toContain('normalizar_email_admin');
      expect(fonte).toContain('select false');
    }
    expect(migrationIonilsonFonte).toContain('proteger_nome_admin_maximo');
    expect(configFonte).toContain('idsAdminMaximo.has(p.id) && p.id !== eu.id');
  });
  it('P0: máximo é UUID imutável semeado uma vez, nunca e-mail', () => {
    expect(migrationP0Fonte).toContain('create table if not exists public.identidade_admin_maximo');
    expect(migrationP0Fonte).toContain('enable row level security');
    expect(migrationP0Fonte).toContain('revoke all on public.identidade_admin_maximo from public, anon, authenticated');
    expect(migrationP0Fonte).toContain('i.user_id = p_user');
    expect(migrationP0Fonte).not.toMatch(/normalizar_email_admin\(u\.email\)\s*=/);
    expect(migrationP0Fonte).not.toContain('profiles p\n       where p.id = p_user\n         and public.normalizar_email_admin');
    expect(migrationP0Fonte).toContain('exatamente 1');
    expect(migrationP0Fonte).toContain('drop trigger if exists confirmar_email_automatico on auth.users');
    expect(migrationP0Fonte).not.toMatch(/[a-z0-9._%+-]+@(gmail|googlemail)\.com/i);
  });
  it('cadastro novo não nasce confirmado: sem trigger e config exige confirmação', () => {
    expect(migrationEmailFonte).toContain('drop trigger if exists confirmar_email_automatico on auth.users');
    expect(migrationEmailFonte).not.toContain('create trigger confirmar_email_automatico');
    expect(migrationEmailFonte).not.toContain('email_confirmed_at :=');
    expect(configTomlFonte).toContain('enable_confirmations = true');
    expect(appFonte).toContain('Confirme seu e-mail pelo link');
    expect(appFonte).not.toContain('Sem link de confirmação');
  });
});

describe('status do boleto', () => {
  it('vermelho atrasado, amarelo até 3 dias, verde depois, pago próprio', () => {
    expect(statusBoleto(boleto({ vencimento: '2026-12-16' }), HOJE)).toBe('atrasado');
    expect(statusBoleto(boleto({ vencimento: HOJE }), HOJE)).toBe('vencendo');
    expect(statusBoleto(boleto({ vencimento: '2026-12-20' }), HOJE)).toBe('vencendo');
    expect(statusBoleto(boleto({ vencimento: '2026-12-21' }), HOJE)).toBe('em_dia');
    expect(statusBoleto(boleto({ vencimento: '2026-12-01', pago_em: '2026-12-02' }), HOJE)).toBe('pago');
  });
  it('texto do prazo em linguagem simples', () => {
    expect(textoPrazo(boleto({ vencimento: '2026-12-15' }), HOJE)).toBe('venceu há 2 dias');
    expect(textoPrazo(boleto({ vencimento: HOJE }), HOJE)).toBe('vence hoje');
    expect(textoPrazo(boleto({ vencimento: '2026-12-18' }), HOJE)).toBe('vence amanhã');
    expect(textoPrazo(boleto({ vencimento: '2026-12-27' }), HOJE)).toBe('vence em 10 dias');
  });
  it('ordena atrasados primeiro e pagos por último', () => {
    const lista = ordenarBoletos([
      boleto({ id: 'pago', vencimento: '2026-12-01', pago_em: '2026-12-16' }),
      boleto({ id: 'futuro', vencimento: '2027-01-10' }),
      boleto({ id: 'atrasado', vencimento: '2026-12-10' }),
      boleto({ id: 'hoje', vencimento: HOJE }),
    ]);
    expect(lista.map((b) => b.id)).toEqual(['atrasado', 'hoje', 'futuro', 'pago']);
  });
});

describe('resumo, grupos e previsão', () => {
  const lista = [
    boleto({ id: '1', valor: 500, vencimento: '2026-12-10' }), // atrasado
    boleto({ id: '2', valor: 300, vencimento: '2026-12-19' }), // vencendo
    boleto({ id: '3', valor: 200, vencimento: '2027-01-05', categoria: 'Aluguel', fornecedor: '' }),
    boleto({ id: '4', valor: 1000, vencimento: '2026-12-05', pago_em: '2026-12-04' }),
  ];
  it('soma pago, a pagar, atrasado, vencendo e próximos 7 dias', () => {
    const r = resumirBoletos(lista, HOJE);
    expect(r.totalPago).toBe(1000);
    expect(r.totalAPagar).toBe(1000);
    expect(r.totalAtrasado).toBe(500);
    expect(r.qtdAtrasada).toBe(1);
    expect(r.totalVencendo).toBe(300);
    expect(r.totalEmDia).toBe(200);
    expect(r.qtdEmDia).toBe(1);
    expect(r.totalProximos7).toBe(300);
    expect(r.proximoVencimento?.id).toBe('1');
  });
  it('agrupa por categoria com pago e a pagar', () => {
    const g = agruparBoletos(lista);
    expect(g[0]).toMatchObject({ rotulo: 'Material', pago: 1000, aPagar: 800, total: 1800 });
    expect(g[1]).toMatchObject({ rotulo: 'Aluguel', aPagar: 200 });
  });
  it('previsão separa atrasado e soma por mês', () => {
    const p = previsaoBoletos(lista, HOJE);
    expect(p[0]).toMatchObject({ rotulo: 'Atrasado', valor: 500, qtd: 1 });
    expect(p[1].valor).toBe(300); // dezembro/26
    expect(p[2].valor).toBe(200); // janeiro/27
    expect(p).toHaveLength(7);
  });
});

describe('validação', () => {
  const base = { nome: 'Cimento', fornecedor: 'Tal', categoria: 'Material', valor: 250.5, vencimento: HOJE, pagoEm: null, observacao: '' };
  it('aceita boleto válido e barra os inválidos', () => {
    expect(validarBoleto(base)).toBeNull();
    expect(validarBoleto({ ...base, nome: ' ' })).toMatch(/material/);
    expect(validarBoleto({ ...base, valor: 0 })).toMatch(/valor/);
    expect(validarBoleto({ ...base, valor: Number.NaN })).toMatch(/valor/);
    expect(validarBoleto({ ...base, vencimento: '' })).toMatch(/vencimento/);
    expect(validarBoleto({ ...base, pagoEm: 'ontem' })).toMatch(/pagamento/);
  });
});

describe('parcelas', () => {
  it('divide o total com ajuste de centavos na última', () => {
    expect(dividirValorParcelas(100, 3)).toEqual([33.33, 33.33, 33.34]);
    expect(dividirValorParcelas(600, 6)).toEqual([100, 100, 100, 100, 100, 100]);
    const soma = dividirValorParcelas(999.99, 7).reduce((a, b) => a + b, 0);
    expect(Math.round(soma * 100)).toBe(99999);
  });
  it('gera vencimentos mensais do primeiro ao último', () => {
    expect(gerarVencimentosParcelas('2027-01-10', '2027-06-10', 6)).toEqual([
      '2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10', '2027-05-10', '2027-06-10',
    ]);
    // dia 31 em mês curto cai no último dia do mês
    expect(gerarVencimentosParcelas('2027-01-31', '2027-03-31', 3)).toEqual([
      '2027-01-31', '2027-02-28', '2027-03-31',
    ]);
    expect(gerarVencimentosParcelas('2027-01-10', '2027-01-10', 1)).toEqual(['2027-01-10']);
  });
  it('monta as parcelas numeradas 1/6, 2/6...', () => {
    const p = gerarParcelas(1000, 6, '2027-01-15', '2027-06-15');
    expect(p.map((x) => `${x.numero}/${x.total}`)).toEqual(['1/6', '2/6', '3/6', '4/6', '5/6', '6/6']);
    expect(p[5].valor).toBe(166.7);
  });
  it('valida quantidade e datas', () => {
    expect(validarParcelas(6, '2027-01-10', '2027-06-10')).toBeNull();
    expect(validarParcelas(1, '2027-01-10', '')).toBeNull();
    expect(validarParcelas(0, '2027-01-10', '2027-06-10')).toMatch(/parcelas/);
    expect(validarParcelas(6, '2027-06-10', '2027-01-10')).toMatch(/último/);
    expect(validarParcelas(6, '2027-01-10', '2027-02-10')).toMatch(/não cabem/);
  });
});
