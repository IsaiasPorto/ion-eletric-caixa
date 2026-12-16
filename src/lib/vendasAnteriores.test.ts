import { describe, expect, it } from 'vitest';
import sql from '../../supabase/migrations/202612161045_vendas_anteriores.sql?raw';

// Permissão é garantida no banco; este teste trava as regras da migration
// para ninguém afrouxar sem perceber numa edição futura.

describe('migration de valores anteriores', () => {
  it('valor maior ou igual a zero e mês válido', () => {
    expect(sql).toContain('valor numeric(14,2) not null check (valor >= 0');
    expect(sql).toContain('mes integer not null check (mes between 1 and 12)');
    expect(sql).toContain('primary key (ano, mes)');
  });

  it('somente administrador escreve, via RPC; membro só lê', () => {
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('for select to anon, authenticated');
    expect(sql).not.toMatch(/for (insert|update|delete) to (anon|authenticated)/);
    expect(sql).toContain('if not public.eh_admin_geral() then');
    expect(sql).toContain('Apenas o administrador pode alterar os valores anteriores.');
  });

  it('auditoria e realtime ligados', () => {
    expect(sql).toContain('auditoria_vendas_anteriores');
    expect(sql).toContain('vendas_anteriores_alterado');
    expect(sql).toContain('alter publication supabase_realtime add table public.vendas_anteriores');
  });
});
