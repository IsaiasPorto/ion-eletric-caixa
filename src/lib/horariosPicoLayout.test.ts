import relatorios from '../Relatorios.tsx?raw';
import css from '../styles.css?raw';
import { describe, expect, it } from 'vitest';

describe('layout do gráfico de horários de pico', () => {
  it('usa colunas verticais compactas com eixo de clientes e horários curtos', () => {
    expect(relatorios).toContain('bi-horarios-colunas');
    expect(relatorios).toContain('bi-horarios-barra');
    expect(relatorios).toContain('{faixa.hora}h');
    expect(relatorios).not.toContain('bi-horarios-linha');
    expect(css).toContain('--bi-horarios-altura:190px');
    expect(css).toContain('--bi-horarios-altura:170px');
    expect(css).toContain('align-items:flex-end');
  });

  it('rola por dentro no celular sem espremer as faixas', () => {
    expect(css).toContain('.bi-horarios-rolagem { overflow-x:auto;');
    expect(css).toContain('overscroll-behavior-x:contain');
    expect(css).toContain('minmax(40px,1fr)');
    expect(css).toContain('var(--bi-horarios-colunas, 11) * 46px');
  });
});
