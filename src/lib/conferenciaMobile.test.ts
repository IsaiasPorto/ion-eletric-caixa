import { describe, expect, it } from 'vitest';
import cssParte1 from '../styles.css?raw';
import cssParte2 from '../styles2.css?raw';
import app from '../App.tsx?raw';
import relatorios from '../Relatorios.tsx?raw';
import indexHtml from '../../index.html?raw';

const css = (cssParte1 as string) + (cssParte2 as string);
const bloco = css.slice(css.indexOf('Conferência mobile 2026-12-21'));

describe('conferência mobile: navegação visível e contraste', () => {
  it('site declara tema claro único para o navegador não forçar escuro', () => {
    expect(indexHtml).toContain('<meta name="color-scheme" content="light only" />');
    expect(bloco).toContain('color-scheme: light only');
  });

  it('cabeçalho fixo opaco, sem fantasma do conteúdo ao rolar', () => {
    expect(bloco).toContain('.topo {');
    expect(bloco).toContain('background: #fbf7ee;');
    expect(bloco).toContain('backdrop-filter: none;');
  });

  it('navegação e segmentados com fundo sólido e texto de contraste explícito', () => {
    expect(bloco).toContain('.nav-principal { background: #fffdf8; }');
    expect(bloco).toContain('.nav-principal button { color: #3c4c48; }');
    expect(bloco).toContain('.nav-principal button.ativo { color: #fffaf0; }');
    expect(bloco).toContain('.segmentado { background: #fffdf8; }');
    expect(bloco).toContain('.cabecalho-periodo h1 { color: #123037; }');
  });

  it('respiro menor entre seletor de dias e novo lançamento no celular', () => {
    expect(bloco).toContain('.conteudo { padding-top: 14px; }');
    expect(bloco).toContain('.semana-atual, .semana-atual.carrossel { margin-bottom: 8px; }');
  });

  it('rótulo da taxa manual curto, sem reticências ao lado de Categoria', () => {
    expect(app).toContain('Taxa manual (R$)');
    expect(app).not.toContain('Taxa manual (R$ descontado)');
    expect(app).toContain('Desconto em R$ · em branco usa a bandeira');
  });
});

describe('glitch branco: falha transitória não troca a tela', () => {
  it('rechecagem de sessão tenta de novo antes de travar a área logada', () => {
    expect(app).toContain('await new Promise((resolve) => window.setTimeout(resolve, 1200));');
    expect(app).toContain('segunda falha: trava abaixo');
  });

  it('sessão igual à anterior não gera objeto novo nem re-renderiza tudo', () => {
    expect(app).toContain('if (!igual) setEu(novo);');
  });

  it('hora do servidor conhecida não zera em oscilação de rede', () => {
    expect(app).not.toContain('if (error || !data) { setBaseServidor(null); return; }');
    expect(app).toContain('if (error || !data) return;');
  });

  it('recarga silenciosa com falha mantém o período já exibido', () => {
    expect(app).toContain('if (!jaCarregouRef.current) setPeriodoCarregado(null);');
  });

  it('superfícies claras com texto escuro são sólidas nas outras telas', () => {
    expect(bloco).toContain('.cartao, .auth-cartao { background: #fffdf8; }');
    expect(bloco).toContain('.forma-cartao { background: #fffdf8; }');
    expect(bloco).toContain('.semana-atual button { background: #fffdf8; }');
    expect(bloco).toContain('.forma-cartao small { white-space: normal;');
  });
});

describe('conferência mobile: categorias e horários de pico', () => {
  it('barrinhas de categoria em trilhas separadas pela participação de cada tipo', () => {
    expect(relatorios).toContain('bi-barras-trilhas');
    expect(relatorios).toContain('Math.min(100, Math.max(2, g.participacaoEntradas))');
    expect(relatorios).toContain('Math.min(100, Math.max(2, g.participacaoSaidas))');
    // Escala única antiga (saída dividida pelo maior total) não volta.
    expect(relatorios).not.toContain('(g.saidas / max) * 100');
    expect(bloco).toContain('.bi-barras-trilhas { display: grid; gap: 4px; }');
  });

  it('horários de pico indicam rolagem quando há faixas escondidas', () => {
    expect(relatorios).toContain('temMaisHorarios');
    expect(relatorios).toContain('Deslize para ver os demais horários');
    expect(bloco).toContain('.bi-horarios-rolagem.tem-mais-direita');
    expect(bloco).toContain('grid-template-rows: 20px var(--bi-horarios-altura) 38px');
  });
});
