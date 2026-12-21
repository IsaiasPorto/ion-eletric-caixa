import { describe, expect, it } from 'vitest';
import {
  DENOMINACOES,
  contagemVazia,
  erroEstoqueGaveta,
  normalizarContagem,
  resumirContagem,
  totalCentavos,
  totalReais,
} from './caixaFisico';

describe('caixa físico: denominações', () => {
  it('cobre notas de 200 a 2 e moedas de 1 a 0,05', () => {
    expect(DENOMINACOES.map((d) => d.centavos)).toEqual(
      [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 25, 10, 5],
    );
  });

  it('soma exata em centavos, sem erro de ponto flutuante', () => {
    const contagem = { ...contagemVazia(), '1000': 1, '200': 1, '10': 1, '5': 1 };
    expect(totalCentavos(contagem)).toBe(1215);
    expect(totalReais(contagem)).toBe(12.15);
    // recebido 50 − troco 12,15 = venda de 37,85
    expect(totalCentavos({ '5000': 1 }) - totalCentavos(contagem)).toBe(3785);
  });

  it('normaliza lixo e ignora denominação desconhecida', () => {
    const contagem = normalizarContagem({ '5000': 2.9, '999': 5, '200': -3, '100': 'x' });
    expect(contagem['5000']).toBe(2);
    expect(contagem['200']).toBe(-3); // sinal preservado: movimentos são deltas
    expect(contagem['100']).toBe(0);
    expect(totalCentavos(contagem)).toBe(10000 - 600);
  });

  it('resume só o que tem quantidade, da maior para a menor', () => {
    expect(resumirContagem({ '200': 1, '5000': 2, '5': 0 })).toBe('2× R$ 50 · 1× R$ 2');
    expect(resumirContagem(contagemVazia())).toBe('');
  });
});

describe('caixa físico: estoque da gaveta', () => {
  const gaveta = { ...contagemVazia(), '5000': 1, '1000': 2, '200': 5 };

  it('permite retirar o que há', () => {
    expect(erroEstoqueGaveta(gaveta, {}, { '2000': 0, '1000': 2 })).toBeNull();
  });

  it('barra retirar denominação além do que há, com aviso claro', () => {
    const erro = erroEstoqueGaveta(gaveta, {}, { '20000': 1 });
    expect(erro).toContain('R$ 200');
    expect(erro).toContain('há 0');
  });

  it('o recebido conta antes do troco sair', () => {
    // gaveta sem nota de 50 livre? há 1; recebe outra e devolve 2 de troco: fecha.
    expect(erroEstoqueGaveta(gaveta, { '5000': 1 }, { '5000': 2 })).toBeNull();
    expect(erroEstoqueGaveta(gaveta, {}, { '5000': 2 })).toContain('R$ 50');
  });
});

import migrationCaixaFisico from '../../supabase/migrations/202612161600_caixa_fisico.sql?raw';
import migrationPermissao from '../../supabase/migrations/202612161615_caixa_fisico_permissao.sql?raw';

describe('caixa físico: permissão da policy de leitura', () => {
  it('eh_membro_geral tem execute para anon/authenticated (policy roda como quem consulta)', () => {
    for (const sql of [migrationCaixaFisico, migrationPermissao] as string[]) {
      expect(sql).toContain(
        'grant execute on function public.eh_membro_geral() to anon, authenticated, service_role;',
      );
      expect(sql).not.toContain(
        'revoke execute on function public.eh_membro_geral() from public, anon, authenticated;',
      );
    }
  });
});
