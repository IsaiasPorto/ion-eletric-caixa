#!/usr/bin/env node
/**
 * Guard de segredos do CI (Pacote C2) — rede de segurança local, gratuita.
 *
 * Varre os arquivos versionáveis do repositório procurando formatos de
 * segredo conhecidos e arquivos que nunca devem ir ao GitHub público
 * (.env real, chave privada). Não substitui o secret scanning nativo do
 * GitHub (painel do repo); complementa, rodando também antes do push.
 *
 * Uso: node scripts/verificar-sem-segredos.mjs [diretorio]
 * Sai com código 1 e lista arquivo:linha (sem imprimir o valor) se achar algo.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const argumentos = process.argv.slice(2).filter((a) => a !== '--estrito');
// No CI (ou com --estrito, ex.: conferindo a cópia de staging) a simples
// presença de .env real/chave é bloqueio: significa que foi commitado.
// No PC de desenvolvimento o .env.local é legítimo e vira só aviso.
const estrito = process.argv.includes('--estrito') || Boolean(process.env.CI);
const raiz = argumentos[0] || process.cwd();

const PASTAS_IGNORADAS = new Set(['node_modules', 'dist', '.git', 'coverage', '.vercel']);
const EXTENSOES_BINARIAS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.pdf', '.zip',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.mp4', '.mov',
]);
// Este arquivo contém os padrões (não segredos) e é excluído da varredura.
const ARQUIVOS_IGNORADOS = new Set(['scripts/verificar-sem-segredos.mjs']);

// Formatos de segredo. O nome do papel service_role em SQL é legítimo;
// o que é proibido é o VALOR de uma chave.
const PADROES = [
  ['chave privada PEM', /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['token pessoal Supabase', /\bsbp_[0-9a-f]{20,}\b/],
  ['chave secreta Supabase', /\bsb_secret_[A-Za-z0-9_-]{10,}\b/],
  ['JWT completo', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['token GitHub', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['chave AWS', /\bAKIA[0-9A-Z]{16}\b/],
  [
    'valor de chave privilegiada',
    /(?:service[_-]?role|SUPABASE_SERVICE|VERCEL_TOKEN|DATABASE_URL)\s*[:=]\s*['"]?(?!['"\s]|invalid\b|exemplo\b|<|\$\{)[A-Za-z0-9._\-/+=:]{16,}/i,
  ],
];

function arquivoProibido(nome) {
  if (nome === '.env.example') return false;
  if (nome === '.env' || nome.startsWith('.env.')) return true;
  return /\.(pem|key|p12|pfx)$/i.test(nome);
}

const achados = [];
const avisos = [];

function varrer(pasta) {
  for (const entrada of readdirSync(pasta, { withFileTypes: true })) {
    const caminho = join(pasta, entrada.name);
    const rel = relative(raiz, caminho).split(sep).join('/');
    if (entrada.isDirectory()) {
      if (!PASTAS_IGNORADAS.has(entrada.name)) varrer(caminho);
      continue;
    }
    if (!entrada.isFile()) continue;
    if (arquivoProibido(entrada.name)) {
      const mensagem = `${rel}: arquivo que nunca deve ser versionado`;
      if (estrito) achados.push(mensagem);
      else avisos.push(`${mensagem} (presente só neste PC; confira que segue no .gitignore)`);
      continue;
    }
    if (ARQUIVOS_IGNORADOS.has(rel)) continue;
    const ponto = entrada.name.lastIndexOf('.');
    if (ponto >= 0 && EXTENSOES_BINARIAS.has(entrada.name.slice(ponto).toLowerCase())) continue;
    if (statSync(caminho).size > 2_000_000) continue;

    const texto = readFileSync(caminho, 'utf8');
    const linhas = texto.split('\n');
    for (let i = 0; i < linhas.length; i += 1) {
      for (const [rotulo, padrao] of PADROES) {
        if (padrao.test(linhas[i])) {
          // Nunca imprime o valor encontrado, só onde está.
          achados.push(`${rel}:${i + 1}: possível ${rotulo}`);
        }
      }
    }
  }
}

varrer(raiz);

if (achados.length > 0) {
  console.error('Guard de segredos: BLOQUEADO. Remova/rotacione antes de publicar:');
  for (const achado of achados) console.error(`  - ${achado}`);
  process.exit(1);
}

for (const aviso of avisos) console.warn(`  aviso: ${aviso}`);
console.log('Guard de segredos: nenhum formato de segredo encontrado nos arquivos versionáveis.');
