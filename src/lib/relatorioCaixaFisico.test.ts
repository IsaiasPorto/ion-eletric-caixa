import { describe, expect, it } from 'vitest';
import { calcularBI, gerarCsvPowerBI, linhasPowerBI, periodoPreset } from './bi';
import { gerarCsv } from './caixa';
import { gerarPdfRelatorio, gerarXlsxPowerBI } from './exportacao';
import { resumoCaixaFisicoRelatorio, type SaldoCaixaFisico } from './caixaFisico';
import type { Lancamento, Meta } from './dados';
import relatoriosBruto from '../Relatorios.tsx?raw';
import estilosBrutos from '../styles2.css?raw';

const lancamentos: Lancamento[] = [
  {
    id: '1', client_id: 'a', data: '2026-12-14', tipo: 'entrada', valor: 500, forma: 'pix', parcelas: null,
    descricao: 'Venda balcão', categoria_id: 'venda', criado_por: 'isaias', criado_em: '2026-12-14T13:00:00Z',
    alterado_por: null, alterado_em: null,
  },
  {
    id: '2', client_id: 'b', data: '2026-12-15', tipo: 'saida', valor: 120, forma: 'dinheiro', parcelas: null,
    descricao: 'Fornecedor', categoria_id: 'fornecedor', criado_por: 'isaias', criado_em: '2026-12-15T15:00:00Z',
    alterado_por: null, alterado_em: null,
  },
];
const metas: Meta[] = [{ ano: 2026, mes: 12, valor: 2000, atualizado_por: null, atualizado_em: '2026-12-01T12:00:00Z' }];
const nomeCategoria = (id: string) => ({ venda: 'Venda', fornecedor: 'Fornecedor' })[id] ?? id;
const nomeAutor = () => 'Isaias';

const saldo: SaldoCaixaFisico = {
  contagem: { '20000': 0, '10000': 2, '5000': 3, '2000': 4, '1000': 5, '500': 6, '200': 7, '100': 8, '50': 9, '25': 10, '10': 67, '5': 105 },
  total: 200 + 150 + 80 + 50 + 30 + 14 + 8 + 4.5 + 2.5 + 6.7 + 5.25,
  semDetalhamentoQtd: 0,
  semDetalhamentoValor: 0,
  ultimoAjusteEm: '2026-12-16T19:20:00Z',
  ultimoAjustePor: 'Isaias',
};
const caixaFisico = resumoCaixaFisicoRelatorio(saldo);
const periodo = periodoPreset('mes', '2026-12-16');
const resumo = calcularBI(lancamentos, periodo, metas, nomeCategoria, nomeAutor);
const dados = {
  periodoTitulo: periodo.titulo,
  filtrosTexto: 'Período: dezembro de 2026 · Todas as formas de pagamento',
  geradoEm: new Date('2026-12-16T19:30:00Z'),
  resumo,
};

describe('relatórios enxutos: caixa físico fora, só PDF + planilha', () => {
  it('resume notas e moedas à parte', () => {
    expect(caixaFisico.totalNotas).toBe(524);
    expect(caixaFisico.totalMoedas).toBeCloseTo(26.95, 2);
    expect(caixaFisico.itens).toHaveLength(12);
  });

  it('PDF tem evolução e formas, sem pizza nem caixa físico', async () => {
    const pdf = gerarPdfRelatorio(dados);
    const texto = new TextDecoder('latin1').decode(new Uint8Array(await pdf.arrayBuffer()));
    expect(texto).toContain('Evolu');
    expect(texto).toContain('Formas de pagamento');
    expect(texto).toContain('Categorias');
    expect(texto).not.toContain('Pizza do movimento');
    expect(texto).not.toContain('gaveta agora');
    expect(texto).not.toContain('Dias da semana');
    expect(texto).not.toContain('Quem lan');
  });


  it('planilha XLSX sem caixa físico; CSVs internos seguem existindo fora da tela', async () => {
    const linhas = linhasPowerBI(lancamentos, nomeCategoria, nomeAutor);
    const xlsx = gerarXlsxPowerBI(linhas, resumo, periodo.titulo, 'Teste');
    const xlsxTexto = new TextDecoder().decode(new Uint8Array(await xlsx.arrayBuffer()));
    expect(xlsxTexto).toContain('Lancamentos');
    expect(xlsxTexto).toContain('Resumo');
    expect(xlsxTexto).not.toContain('CaixaFisico');
    expect(xlsxTexto).not.toContain('Total na gaveta');

    // Funções internas de CSV continuam (bi.ts/caixa.ts), só saíram da UI.
    const csvPower = gerarCsvPowerBI(linhas, caixaFisico);
    expect(csvPower).toContain('Caixa físico (gaveta atual)');
    const csvDetalhado = gerarCsv([], [], caixaFisico);
    expect(csvDetalhado).toContain('Total na gaveta');
  });

  it('tela sem cartão do caixa físico e só com PDF + planilha', () => {
    const tela = relatoriosBruto as string;
    const estilos = estilosBrutos as string;
    expect(tela).not.toContain('CartaoCaixaFisicoBI');
    expect(tela).toContain('Baixar PDF');
    expect(tela).toContain('Baixar planilha Excel');
    expect(tela).not.toContain("abrirExportacao('word'");
    expect(tela).not.toContain("abrirExportacao('csv-powerbi'");
    expect(tela).not.toContain("abrirExportacao('csv-detalhado'");
    expect(tela).not.toContain('Exportar CSV');
    expect(estilos).toContain('.bi-filtros input[type="month"]::-webkit-calendar-picker-indicator');
    expect(estilos).toContain('display: none');
    expect(estilos).toContain('text-align-last: center');
    expect(estilos).toContain('repeat(4, minmax(0, 1fr))');
  });

  it('seletor de período embaixo dos campos e filtro único (sem filtro por seção)', () => {
    const tela = relatoriosBruto as string;
    const estilos = estilosBrutos as string;
    // Campos primeiro, seletor redondo depois do botão Atualizar.
    expect(tela.indexOf('bi-atualizar')).toBeLessThan(tela.indexOf('<Carrossel dependencia={preset}'));
    // Fusão 2026-12-17: um filtro só alimenta Resumo/Agrupado/Lançamentos;
    // filtro próprio por seção era redundância e foi removido.
    expect(tela).not.toContain('FiltroPeriodoSecao');
    expect(tela).toContain('GraficoEvolucao');
    expect(tela).toContain('GraficoFormas');
    expect(estilos).toContain('.bi-filtros .bi-presets');
  });
});

import caixaFisicoBruto from '../CaixaFisico.tsx?raw';
import historicoBruto from '../HistoricoBuscaConfig.tsx?raw';

describe('tabelinha clara do caixa físico', () => {
  it('histórico único e sub-aba usam denominação, quantidade e subtotal agrupados', () => {
    const relatorios = relatoriosBruto as string;
    const caixa = caixaFisicoBruto as string;
    const estilos = estilosBrutos as string;
    expect(relatorios).not.toContain('<TabelaContagemCaixaFisico');
    expect(historicoBruto as string).toContain('<TabelaContagemCaixaFisico');
    expect(caixa).toContain('export function TabelaContagemCaixaFisico');
    expect(caixa).toContain('<th scope="col">Denominação</th>');
    expect(caixa).toContain('Quantidade');
    expect(caixa).toContain('Subtotal');
    expect(caixa).toContain("rotulo: 'Notas'");
    expect(caixa).toContain("rotulo: 'Moedas'");
    expect(caixa).toContain('<tfoot>');
    expect(caixa).toContain('Total na gaveta');
    expect(caixa).toContain('lista-movimentos-gaveta');
    expect(caixa).toContain('movimento-gaveta-cabecalho');
    expect(caixa).not.toContain('Denominações:');
    expect(caixa).not.toContain('auditoria-resumo');
    expect(caixa).toContain('gaveta-grades');
    expect(estilos).toContain('.tabela-gaveta {');
    expect(estilos).toContain('table-layout: fixed');
    expect(estilos).toContain('.lista-movimentos-gaveta');
    expect(estilos).toContain('.tabela-gaveta-wrap.compacta');
  });
});
