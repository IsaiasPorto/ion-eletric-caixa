import relatoriosBruto from '../Relatorios.tsx?raw';
import cssParte1 from '../styles.css?raw';
import cssParte2 from '../styles2.css?raw';
const cssBruto = cssParte1 + cssParte2;
import exportacaoBruta from './exportacao.ts?raw';
import { describe, expect, it } from 'vitest';

describe('gráficos dos Relatórios: centro da rosca e cores vibrantes', () => {
  const relatorios = relatoriosBruto as string;
  const css = cssBruto as string;
  const exportacao = exportacaoBruta as string;

  it('centro da rosca mostra Total de entradas + valor, sem palavra gigante solta', () => {
    expect(relatorios).toContain('bi-donut-centro');
    expect(relatorios).toContain('<small>Total de entradas</small>');
    expect(relatorios).toContain('<ValorBRL valor={totalEntradas} />');
    expect(relatorios).not.toContain('<span>Considerado</span>');
    expect(css).toContain('.bi-donut-centro {');
    expect(css).toContain('flex-direction:column');
    expect(css).toContain('justify-content:center');
    expect(css).toContain('text-align:center');
  });

  it('cada forma de pagamento tem cor vibrante e bem diferente', () => {
    for (const cor of ['#f97316', '#06b6d4', '#16a34a', '#2563eb', '#9333ea']) {
      expect(relatorios).toContain(cor);
    }
    // Tons marrons/parecidos antigos fora da rosca.
    expect(relatorios).not.toContain("'valores-anteriores': '#8a6d3b'");
    expect(relatorios).not.toContain("dinheiro: '#b9975b'");
  });

  it('PDF acompanha a mesma paleta', () => {
    expect(exportacao).toContain('CORES_FORMA_PDF');
    expect(exportacao).toContain('#f97316');
    expect(exportacao).toContain('#06b6d4');
    expect(exportacao).toContain('#9333ea');
  });
});
