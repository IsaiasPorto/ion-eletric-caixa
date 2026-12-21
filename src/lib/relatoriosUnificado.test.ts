import app from '../App.tsx?raw';
import relatorios from '../Relatorios.tsx?raw';
import styles2 from '../styles2.css?raw';
import { describe, expect, it } from 'vitest';

describe('Relatórios unificado (Visão geral + Busca + Agrupado)', () => {
  it('barra principal não tem mais Agrupado nem Busca', () => {
    expect(app).not.toContain("trocarTela('historico')");
    expect(app).not.toContain("trocarTela('busca')");
    expect(app).toContain("trocarTela('relatorios')");
    expect(app).toContain("trocarTela('configuracoes')");
  });

  it('uma fonte só: mesmo filtro e mesmos dados nas três visões', () => {
    expect(relatorios).toContain("rotulo: 'Resumo'");
    expect(relatorios).toContain("rotulo: 'Agrupado'");
    expect(relatorios).toContain("rotulo: 'Lançamentos'");
    // Sem telas separadas de Busca/Agrupado nem filtro por seção.
    expect(relatorios).not.toContain('<Busca ');
    expect(relatorios).not.toContain('<HistoricoAgrupado ');
    expect(relatorios).not.toContain('FiltroPeriodoSecao');
    expect(relatorios).not.toContain('useResumoSecao');
    // Busca por texto e tipo vivem no filtro único.
    expect(relatorios).toContain('Buscar na descrição');
    expect(relatorios).toContain('linhasFiltradas'.replace('Filtradas', ''));
  });

  it('sub-abas são três quadradinhos simétricos', () => {
    expect(styles2).toContain('.subabas-relatorios');
    expect(styles2).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))');
  });
});

import historico from '../HistoricoBuscaConfig.tsx?raw';
import { DATA_FIM_VALORES_ANTERIORES_UI, valoresAnterioresVisiveis } from '../Relatorios';

describe('cortes da avaliação 2026-12-17 (itens 7, 8, 9, 13)', () => {
  it('gráficos: evolução, formas e categorias; sem autor nem dia da semana', () => {
    expect(relatorios).toContain('GraficoEvolucao');
    expect(relatorios).toContain('GraficoFormas');
    expect(relatorios).toContain('titulo="Categorias"');
    expect(relatorios).not.toContain('titulo="Dias da semana"');
    expect(relatorios).not.toContain('titulo="Quem lançou"');
    // Filtro de autor continua no filtro único.
    expect(relatorios).toContain('<span>Autor</span>');
  });

  it('valores anteriores somem da tela depois de 31/01/2027, sem apagar dados', () => {
    expect(DATA_FIM_VALORES_ANTERIORES_UI).toBe('2027-01-31');
    expect(valoresAnterioresVisiveis('2026-12-17')).toBe(true);
    expect(valoresAnterioresVisiveis('2027-01-31')).toBe(true);
    expect(valoresAnterioresVisiveis('2027-02-01')).toBe(false);
    // Vocabulário claro no lugar de "total considerado".
    expect(relatorios).toContain('Total p/ meta');
    expect(relatorios).not.toContain('Total considerado');
    expect(relatorios).not.toContain('Considerado p/ meta');
  });

  it('histórico único em Configurações com filtro de tipo, sem perder fontes', () => {
    const tela = historico as string;
    expect(tela).toContain('Histórico da loja');
    expect(tela).toContain("['gaveta', 'Gaveta']");
    expect(tela).toContain('listarAuditoria');
    expect(tela).toContain('listarMovimentosCaixaFisico');
    expect(tela).not.toContain('<SecaoMovimentosCaixaFisico');
    expect(tela).not.toContain('<AuditoriaAtividade');
  });
});
