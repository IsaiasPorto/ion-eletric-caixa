/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import pacote from './package.json';

// Sem @types/node no projeto: declaração mínima do que o build usa.
declare const process: { env: Record<string, string | undefined> };

/**
 * Build-info (Pacote C3): só versão do package.json, commit curto,
 * ambiente de lista fixa e data de build. Nenhuma outra variável de
 * ambiente entra no bundle por aqui — em especial, nenhuma chave.
 * A sanitização final também roda no cliente (src/lib/buildInfo.ts).
 */
function buildInfo() {
  const versao =
    typeof pacote.version === 'string' && /^\d+\.\d+\.\d+$/.test(pacote.version)
      ? pacote.version
      : '0.0.0';

  const commitBruto = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || '';
  const commit = /^[0-9a-f]{7,40}$/i.test(commitBruto)
    ? commitBruto.slice(0, 7).toLowerCase()
    : 'local';

  const ambienteBruto =
    process.env.VERCEL_ENV || (process.env.GITHUB_ACTIONS ? 'ci' : 'local');
  const ambiente = ['production', 'preview', 'development', 'ci', 'local'].includes(
    ambienteBruto,
  )
    ? ambienteBruto
    : 'local';

  return { versao, commit, ambiente, construidoEm: new Date().toISOString() };
}

const INFO = buildInfo();

/** Meta discreta no HTML para conferir a versão com um simples curl. */
function metaBuildInfo(): Plugin {
  return {
    name: 'ion-build-info',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: {
            name: 'ion-build',
            content: `${INFO.versao}+${INFO.commit}.${INFO.ambiente} ${INFO.construidoEm}`,
          },
          injectTo: 'head' as const,
        },
      ];
    },
  };
}

export default defineConfig({
  plugins: [react(), metaBuildInfo()],
  define: {
    __ION_BUILD_INFO__: JSON.stringify(INFO),
  },
  build: {
    rolldownOptions: {
      output: {
        // Bibliotecas estáveis em arquivos independentes para cache e builds menores.
        codeSplitting: { groups: [
          { name: 'supabase', test: /node_modules[\/]@supabase[\/]/ },
          { name: 'react', test: /node_modules[\/](react|react-dom|scheduler)[\/]/ },
        ] },
      },
    },
  },
  test: {
    // O teste do carrossel lê o CSS real (?raw) para travar regressão
    // dos seletores espremidos no mobile.
    css: true,
  },
});
