// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Eu } from './lib/dados';
import { hojeBahia, somarDias } from './lib/caixa';
import App from './App';
import { Financeiro } from './Financeiro';
import { CONFIG_TAXAS_PADRAO, carregarFinanceiro, type DadosFinanceiro } from './lib/financeiroDados';
import { salvarLancamentoDinheiro } from './lib/caixaFisico';
import { supabase } from './lib/supabase';

const mocks = vi.hoisted(() => ({
  eu: vi.fn(), resumo: vi.fn(), buscar: vi.fn(), finance: vi.fn(),
  rpc: vi.fn(async (_nome: string, _argumentos?: unknown) => ({data: null as unknown,error:null})),
}));

vi.mock('./lib/supabase', () => {
  const canal = { on: () => canal, subscribe: () => canal };
  return {
    supabaseConfigurado: true,
    supabase: {
      rpc: mocks.rpc,
      auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
      channel: () => canal,
      removeChannel: async () => {},
      from: () => ({ select: async () => ({data:[],error:null}) }),
    },
  };
});
vi.mock('./lib/dados', async (importOriginal) => {
  const original = await importOriginal<typeof import('./lib/dados')>();
  return {
    ...original,
    carregarEu: mocks.eu,
    resumo: mocks.resumo,
    buscarLancamentos: mocks.buscar,
    listarCategorias: async () => [{id:'categoria',nome:'Venda',ativa:true,ordem:1,created_at:'2026-12-21'}],
    listarPessoas: async () => [],
    listarMetas: async () => [],
    listarFechamentos: async () => [],
    listarVendasAnteriores: async () => [],
  };
});
vi.mock('./lib/auditoria', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/auditoria')>()),
  registrarLoginUmaVez: async () => {},
}));
vi.mock('./lib/financeiroDados', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/financeiroDados')>()),
  carregarFinanceiro: mocks.finance,
}));

const eu: Eu = {
  id:'admin-teste',email:'',nome:'Admin teste',papel:'admin',existeAdmin:true,
  tipoAcesso:'dispositivo',sessaoExpiraEm:null,nomeAlteradoEm:null,statusDispositivo:'aprovado',adminMaximo:false,
};
const ok = <T,>(dados:T) => ({dados,erro:null,ausente:false});
function fixtureFinanceiro(): DadosFinanceiro {
  return {
    config:ok(CONFIG_TAXAS_PADRAO), gaveta:ok(200),
    saldosContas:ok([{id:'b',nome:'Banco',saldo:800,atualizadoEm:null,atualizadoPor:null}]),
    contasReceber:ok([{id:'c',cliente:'Cliente',descricao:'',valor:150,vencimento:'2026-12-21',recebidoEm:null,forma:null,criadoPor:null,criadoEm:null}]),
    cartao:ok({aCair:[],totalACair:0,taxasMes:0,brutoMes:0,liquidoMes:0,qtdMes:0,semTaxaMes:0,porBandeira:[]}),
    boletos:{dados:[],erro:'Acesso aos boletos reservado ao administrador máximo.',ausente:false},
    contasFixas:ok([]),ultimoBackup:ok(null),
  };
}
let container:HTMLDivElement,root:Root;
const esperar = () => new Promise<void>(r=>setTimeout(r,0));
async function atualizar(fn:()=>void=()=>{}) { await act(async()=>{fn();await esperar();}); }
const botao=(nome:string)=>Array.from(container.querySelectorAll('button')).find(b=>b.textContent?.trim()===nome);
beforeEach(()=>{
  vi.clearAllMocks();
  (globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});
  vi.stubGlobal('matchMedia',vi.fn(()=>({matches:false,addEventListener(){},removeEventListener(){}})));
  vi.stubGlobal('scrollTo',vi.fn());
  HTMLElement.prototype.scrollIntoView=vi.fn();
  mocks.eu.mockResolvedValue(eu);
  mocks.rpc.mockImplementation(async (nome)=>({data:nome==='agora_servidor'?new Date().toISOString():null,error:null}));
  mocks.finance.mockResolvedValue(fixtureFinanceiro());
  mocks.resumo.mockResolvedValue([]);
  mocks.buscar.mockResolvedValue({linhas:[],total:0});
  container=document.createElement('div'); document.body.append(container); root=createRoot(container);
});
afterEach(async()=>{
  await act(async()=>root.unmount());
  container.remove();vi.unstubAllGlobals();
});

describe('integração DOM — caixa e financeiro',()=>{
  it('impede copiar/fechar ou ver os dados do dia anterior enquanto o novo período carrega',async()=>{
    const hoje=hojeBahia();
    mocks.buscar.mockImplementation(async (f:{inicio:string})=>({linhas:f.inicio===hoje?[{
      id:'l',client_id:'c',data:hoje,tipo:'entrada',forma:'pix',valor:320,parcelas:null,
      descricao:'Venda de teste',categoria_id:'categoria',criado_por:'admin-teste',criado_em:new Date().toISOString(),
      alterado_por:null,alterado_em:null,
    }]:[],total:f.inicio===hoje?1:0}));
    let concluir:()=>void=()=>{};
    mocks.resumo.mockImplementation((f:{inicio:string})=>f.inicio===hoje
      ? Promise.resolve([{periodo:hoje,tipo:'entrada',forma:'pix',total:320,qtd:1}])
      : new Promise(resolve=>{concluir=()=>resolve([]);}));
    await atualizar(()=>root.render(<App/>));
    await vi.waitFor(()=>expect(container.textContent).toContain('Venda de teste'));
    expect(botao('Copiar resumo')?.disabled).toBe(false);
    await atualizar(()=>container.querySelector<HTMLButtonElement>('[aria-label="Período anterior"]')!.click());
    expect(container.textContent).not.toContain('Venda de teste');
    expect(botao('Copiar resumo')?.disabled).toBe(true);
    expect(botao('Fechar dia')).toBeUndefined();
    expect(botao('OK')?.disabled).toBe(true);
    await atualizar(concluir);
    expect(botao('Copiar resumo')?.disabled).toBe(false);
    expect(container.textContent).not.toContain('Venda de teste');
  });

  it('remove a área logada quando o servidor revoga um aparelho', async () => {
    await atualizar(()=>root.render(<App/>));
    await vi.waitFor(()=>expect(botao('Financeiro')).toBeDefined());
    mocks.eu.mockResolvedValue({...eu,papel:null,statusDispositivo:'revogado'});
    await atualizar(()=>window.dispatchEvent(new Event('focus')));
    expect(container.textContent).toContain('Acesso revogado');
    expect(botao('Financeiro')).toBeUndefined();
    expect(botao('Copiar resumo')).toBeUndefined();
  });

  it('separa disponível de recebíveis, rotula projeção incompleta e não trata erro como zero',async()=>{
    const dados=fixtureFinanceiro();
    await atualizar(()=>root.render(<Financeiro eu={eu} hoje="2026-12-21"/>));
    await vi.waitFor(()=>expect(container.textContent).toContain('Disponível agora'));
    const cards=Array.from(container.querySelectorAll('.fin-saldo-cartao'));
    expect(cards.find(c=>c.textContent?.includes('Disponível agora'))?.textContent).toMatch(/1\.000,00/);
    expect(cards.find(c=>c.textContent?.includes('Disponível + a receber'))?.textContent).toMatch(/1\.150,00/);
    expect(container.textContent).toContain('Em 30 dias (parcial)');
    expect(container.textContent).toContain('Não incluídos');
    mocks.finance.mockResolvedValue({...dados,gaveta:{dados:0,erro:'Offline',ausente:false}});
    await atualizar(()=>botao('Atualizar')!.click());
    expect(container.textContent).toContain('Indisponível');
    expect(container.textContent).toContain('Não foi possível calcular uma projeção confiável');
    expect(container.textContent).not.toContain('Em 30 dias (parcial)');
  });

  it('envia argumentos nulos explícitos à RPC de dinheiro para cadastrar e editar',async()=>{
    mocks.rpc.mockResolvedValue({data:'l',error:null});
    const base={data:somarDias(hojeBahia(),-1),tipo:'entrada' as const,valor:100,descricao:'Venda',categoriaId:'c',entrou:{'10000':1},saiu:{}};
    await salvarLancamentoDinheiro({...base,clientId:'novo'});
    expect(supabase.rpc).toHaveBeenLastCalledWith('salvar_lancamento_dinheiro_v3',expect.objectContaining({p_id:null,p_client_id:'novo',p_versao_esperada:null}));
    await salvarLancamentoDinheiro({...base,id:'existente'});
    expect(supabase.rpc).toHaveBeenLastCalledWith('salvar_lancamento_dinheiro_v3',expect.objectContaining({p_id:'existente',p_client_id:null,p_versao_esperada:null}));
  });
});
