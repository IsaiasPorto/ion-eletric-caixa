import app from '../App.tsx?raw';
import financeiro from '../Financeiro.tsx?raw';
import dados from './financeiroDados.ts?raw';
import styles from '../styles.css?raw';
import styles2 from '../styles2.css?raw';
import financeiroCss from '../financeiro.css?raw';
import migration from '../../supabase/migrations/202612171545_taxas_bandeiras.sql?raw';
import { describe, expect, it } from 'vitest';

describe('taxas por bandeira (tela + banco)', () => {
  it('novo lançamento pede a bandeira na venda no cartão', () => {
    expect(app).toContain('campo-bandeira');
    expect(app).toContain('Escolha a bandeira do cartão');
    expect(app).toContain('bandeira: vendaCartao ? bandeira : null');
  });

  it('edição permite bandeira e venda antiga pode ficar sem (taxa geral)', () => {
    expect(app).toContain('Sem bandeira (taxa geral)');
    expect(app).toContain('rotuloBandeira(l.bandeira)');
  });

  it('taxa manual no próprio lançamento e na edição (R$ manda, % exibido)', () => {
    expect(app).toContain('Taxa manual (R$)');
    expect(app).toContain('Desconto em R$ · em branco usa a bandeira');
    expect(app).toContain('taxa_manual: desconto !== null');
    expect(app).toContain('taxa_desconto_valor: desconto');
    // Novo lançamento e edição usam o mesmo campo.
    expect(app.match(/<CampoTaxaManual/g)).toHaveLength(2);
    // Edição pré-preenche a taxa manual existente e limpar volta ao padrão.
    expect(app).toContain('lancamento.taxa_manual && lancamento.taxa_desconto_valor != null');
    expect(app).toContain('aplicarTaxa');
  });

  it('Financeiro configura por bandeira e divide agenda/mês por bandeira', () => {
    expect(financeiro).toContain('Taxas por bandeira');
    expect(financeiro).toContain('Crédito parcelado 2x+ (%)');
    expect(financeiro).toContain('Taxa geral (reserva)');
    expect(financeiro).toContain('cartao.porBandeira');
    expect(financeiro).toContain('<th>Bandeira</th>');
    expect(dados).toContain("from('config_taxas_bandeiras')");
    expect(dados).toContain('resumoPorBandeira(itensBandeira)');
  });

  it('migration cria tabela vazia, coluna, trigger e backup com bandeiras', () => {
    expect(migration).toContain('create table if not exists public.config_taxas_bandeiras');
    expect(migration).toContain('taxa_credito_parcelado');
    expect(migration).toContain('add column if not exists bandeira text');
    expect(migration).toContain('v_bandeira.taxa_credito_parcelado');
    expect(migration).toContain("'config_taxas_bandeiras'");
    expect(migration).toContain('p_bandeira');
    // Nenhuma taxa chutada no seed.
    expect(migration).not.toMatch(/insert into public\.config_taxas_bandeiras \(bandeira, taxa/);
  });

  it('taxa manual por venda na agenda, com volta ao padrão', () => {
    expect(financeiro).toContain('Ajustar desconto');
    expect(financeiro).toContain('Desconto da máquina (R$)');
    expect(financeiro).toContain('desconto informado nesta venda');
    expect(financeiro).toContain('Voltar ao padrão');
    expect(dados).toContain('atualizarTaxaLancamento');
    expect(dados).toContain('taxa_desconto_valor: descontoValor');
    expect(migration).toContain('taxa_manual boolean not null default false');
    expect(migration).toContain('not new.taxa_manual');
    expect(migration).toContain('taxa_desconto_valor numeric(12,2)');
    expect(migration).toContain('new.valor - new.taxa_desconto_valor');
  });

  it('bandeiras em acordeão fechado e taxa salva em tempo real', () => {
    // Nasce tudo fechado, só o nome; clicar abre uma por vez.
    expect(financeiro).toContain('useState<Bandeira | null>(null)');
    expect(financeiro).toContain('fin-bandeira-cabecalho');
    expect(financeiro).toContain('aria-expanded={aberta}');
    expect(financeiroCss).toContain('.fin-bandeira-corpo');
    expect(financeiroCss).toContain('@keyframes fin-bandeira-abre');
    // Editou, salva sozinho (debounce) e reflete nos cálculos, sem botão.
    expect(financeiro).toContain('Salvamento automático');
    expect(financeiro).toContain('já refletindo nos cálculos');
    expect(financeiro).not.toContain('Salvar taxas');
  });

  it('adicionar bandeira nova e quadradinhos nivelados', () => {
    expect(financeiro).toContain('Adicionar cartão/bandeira');
    expect(financeiro).toContain('slugBandeira');
    expect(financeiro).toContain('listaBandeiras.map');
    expect(app).toContain('useBandeiras');
    expect(financeiroCss).toContain('grid-auto-rows: 1fr');
    expect(financeiroCss).toContain('grid-template-rows: minmax(2.5em, auto) 44px');
  });

  it('grade do novo lançamento acomoda a bandeira sem espremer no mobile', () => {
    expect(styles).toContain('.linha-lancamento:has(.campo-bandeira)');
    expect(styles2).toContain('.linha-lancamento:has(.campo-bandeira):has(.campo-parcelas)');
    expect(financeiroCss).toContain('.fin-bandeiras-grade');
    expect(financeiroCss).toContain('@media (max-width: 640px)');
    // Taxa manual integrada à segunda fileira da grade de 12 colunas,
    // sem ocupar uma linha sozinha nem deixar vazio no card.
    expect(styles).toContain('grid-template-columns: repeat(12, minmax(0, 1fr))');
    expect(styles).toContain('.linha-lancamento:has(.campo-taxa-manual) .campo-descricao');
    expect(styles).toContain('.linha-lancamento .campo-taxa-manual');
    expect(styles2).toContain('.linha-lancamento:has(.campo-taxa-manual) .botao.ok');
  });
});
