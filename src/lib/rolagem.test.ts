// @vitest-environment jsdom
import cssParte1 from '../styles.css?raw';
import cssParte2 from '../styles2.css?raw';
import cssMateriais from '../materiais.css?raw';
import appFonte from '../App.tsx?raw';
import materiaisFonte from '../Materiais.tsx?raw';
import { describe, expect, it, vi } from 'vitest';
import {
  campoPrendeRodinha,
  deslocamentoRodinha,
  instalarRodinhaLivre,
  travarRolagemFundo,
} from './rolagem';

describe('rolagem no computador (tela que às vezes não sobe)', () => {
  it('sem scroll-behavior smooth global: rodinha não briga com animação', () => {
    const css = (cssParte1 as string) + (cssParte2 as string);
    expect(css).not.toContain('html { scroll-behavior: smooth; }');
    expect(css).toContain('html { scroll-behavior: auto; }');
  });

  it('modal não deixa a rodinha vazar para a página atrás', () => {
    const css = cssParte1 as string;
    expect(css).toContain('.modal-fundo { overscroll-behavior: contain; }');
    expect(css).toContain('.modal { overscroll-behavior: contain; }');
  });

  it('contêineres horizontais não viram rolagem vertical escondida', () => {
    const css = (cssParte1 as string) + (cssParte2 as string);
    const bloco = css.slice(css.indexOf('Rolagem no computador'));
    expect(bloco).toContain('.tabela-rolagem, .grafico, .boletos-tabela-rolagem');
    expect(bloco).toContain('overflow-y: hidden;');
  });

  it('formulário de edição para abaixo do cabeçalho fixo', () => {
    expect(cssMateriais as string).toContain('scroll-margin-top: 92px');
    const css = (cssParte1 as string) + (cssParte2 as string);
    const bloco = css.slice(css.indexOf('Rolagem no computador'));
    expect(bloco).toContain('.boletos-form, #boletos-lista { scroll-margin-top: 92px; }');
  });

  it('trava do fundo conta modais aninhados e restaura ao fechar', () => {
    document.body.style.overflow = '';
    const soltar1 = travarRolagemFundo();
    const soltar2 = travarRolagemFundo();
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overflow).toBe('hidden');
    soltar1();
    expect(document.body.style.overflow).toBe('hidden');
    soltar2();
    expect(document.body.style.overflow).toBe('');
    expect(document.documentElement.style.overflow).toBe('');
    soltar2(); // soltar duas vezes não quebra a contagem
    const soltar3 = travarRolagemFundo();
    expect(document.body.style.overflow).toBe('hidden');
    soltar3();
    expect(document.body.style.overflow).toBe('');
  });

  it('reconhece os campos que prendem a rodinha', () => {
    const numero = document.createElement('input');
    numero.type = 'number';
    const data = document.createElement('input');
    data.type = 'date';
    const texto = document.createElement('input');
    texto.type = 'text';
    expect(campoPrendeRodinha(numero)).toBe(true);
    expect(campoPrendeRodinha(data)).toBe(true);
    expect(campoPrendeRodinha(texto)).toBe(false);
    expect(campoPrendeRodinha(document.body)).toBe(false);
    expect(campoPrendeRodinha(null)).toBe(false);
  });

  it('converte delta de linha/página para pixels', () => {
    expect(deslocamentoRodinha(120, 0, 800)).toBe(120);
    expect(deslocamentoRodinha(3, 1, 800)).toBe(99);
    expect(deslocamentoRodinha(1, 2, 800)).toBe(800);
    expect(deslocamentoRodinha(-120, 0, 800)).toBe(-120);
  });

  it('rodinha sobre campo number focado rola a página e solta o foco', () => {
    const campo = document.createElement('input');
    campo.type = 'number';
    campo.value = '3';
    document.body.appendChild(campo);
    campo.focus();
    const rolar = vi.fn();
    const original = window.scrollBy;
    window.scrollBy = rolar as typeof window.scrollBy;
    const desinstalar = instalarRodinhaLivre();
    try {
      const evento = new WheelEvent('wheel', { deltaY: -600, bubbles: true, cancelable: true });
      campo.dispatchEvent(evento);
      expect(evento.defaultPrevented).toBe(true);
      expect(rolar).toHaveBeenCalledWith(expect.objectContaining({ top: -600 }));
      expect(document.activeElement).not.toBe(campo);
      expect(campo.value).toBe('3');
    } finally {
      desinstalar();
      window.scrollBy = original;
      campo.remove();
    }
  });

  it('trocar de aba e voltar reabre no topo, sem restaurar rolagem', () => {
    const app = appFonte as string;
    expect(app).not.toContain('rolagemPorTela');
    expect(app).toContain("window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });");
    // Reset só em trocarTela: o efeito de topo depende só da aba, então
    // polling/realtime dentro da aba não joga a tela para cima.
    expect(app).toContain('}, [tela]);');
  });

  it('cada aba remonta na seção inicial ao reentrar', () => {
    const app = appFonte as string;
    for (const aba of ['materiais', 'relatorios', 'financeiro', 'configuracoes', 'administrador']) {
      expect(app).toContain(`key={\`${aba}-\${ativacoes.${aba} ?? 0}\`}`);
    }
    // Caixa volta para lançamentos do dia de hoje.
    expect(app).toContain("setVisaoCaixa('lancamentos');");
    expect(app).toContain("setModo('dia');");
    expect(app).toContain('setData(hojeBahia());');
    // Materiais nasce em Fios e cabos, a primeira seção.
    expect(materiaisFonte as string).toContain("useState<SecaoMateriais>('fios_cabos')");
  });

  it('rodinha sobre campo de texto comum não é interceptada', () => {
    const campo = document.createElement('input');
    campo.type = 'text';
    document.body.appendChild(campo);
    campo.focus();
    const desinstalar = instalarRodinhaLivre();
    try {
      const evento = new WheelEvent('wheel', { deltaY: -600, bubbles: true, cancelable: true });
      campo.dispatchEvent(evento);
      expect(evento.defaultPrevented).toBe(false);
    } finally {
      desinstalar();
      campo.remove();
    }
  });
});
