import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { rotuloBuildInfo } from './lib/buildInfo';
import './styles.css';
import './styles2.css';

class LimiteErro extends React.Component<{ children: React.ReactNode }, { erro: boolean }> {
  state = { erro: false };
  static getDerivedStateFromError() { return { erro: true }; }
  componentDidCatch(erro: Error) {
    // Registro só no console deste aparelho (sem serviço externo e sem
    // dado da loja): a versão abaixo é o que a pessoa informa ao suporte.
    console.error(`[ion-eletric] erro de tela · versão ${rotuloBuildInfo()}`, erro);
  }
  render() {
    if (this.state.erro) {
      return <main className="centro"><section className="cartao estreito"><h1>Algo deu errado</h1><p>Recarregue a página. Se continuar, avise o administrador e informe a versão abaixo.</p><p className="build-info">Versão {rotuloBuildInfo()}</p><button className="botao primario" onClick={() => window.location.reload()}>Recarregar</button></section></main>;
    }
    return this.props.children;
  }
}

const raiz = document.getElementById('root');
if (!raiz) throw new Error('Elemento raiz não encontrado.');
createRoot(raiz).render(
  <React.StrictMode><LimiteErro><App /></LimiteErro></React.StrictMode>,
);
