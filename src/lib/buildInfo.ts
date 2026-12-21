/**
 * Build-info discreto (Pacote C3): versão, commit curto, ambiente e data
 * de build, injetados pelo Vite em tempo de compilação (vite.config.ts).
 *
 * Privacidade: só entram valores de uma lista fechada e sanitizados —
 * versão semver, commit hexadecimal curto (ou "local"), ambiente de uma
 * lista fixa e data ISO. Nenhuma variável de ambiente, chave, URL do
 * banco ou dado da loja passa por aqui; qualquer campo fora do formato
 * é descartado e substituído por um padrão seguro.
 */

export interface BuildInfo {
  versao: string;
  commit: string;
  ambiente: 'production' | 'preview' | 'development' | 'ci' | 'local';
  construidoEm: string | null;
}

declare const __ION_BUILD_INFO__: unknown;

const AMBIENTES: readonly BuildInfo['ambiente'][] = [
  'production',
  'preview',
  'development',
  'ci',
  'local',
];

const PADRAO: BuildInfo = {
  versao: '0.0.0',
  commit: 'local',
  ambiente: 'local',
  construidoEm: null,
};

/** Aceita só os campos conhecidos, cada um no formato esperado. */
export function sanitizarBuildInfo(bruto: unknown): BuildInfo {
  if (!bruto || typeof bruto !== 'object') return { ...PADRAO };
  const dados = bruto as Record<string, unknown>;

  const versao =
    typeof dados.versao === 'string' && /^\d+\.\d+\.\d+$/.test(dados.versao)
      ? dados.versao
      : PADRAO.versao;

  const commit =
    typeof dados.commit === 'string' && /^[0-9a-f]{7,40}$/i.test(dados.commit)
      ? dados.commit.slice(0, 7).toLowerCase()
      : PADRAO.commit;

  const ambiente = AMBIENTES.includes(dados.ambiente as BuildInfo['ambiente'])
    ? (dados.ambiente as BuildInfo['ambiente'])
    : PADRAO.ambiente;

  let construidoEm: string | null = null;
  if (typeof dados.construidoEm === 'string') {
    const data = new Date(dados.construidoEm);
    if (!Number.isNaN(data.getTime())) construidoEm = data.toISOString();
  }

  return { versao, commit, ambiente, construidoEm };
}

export const BUILD_INFO: BuildInfo = sanitizarBuildInfo(
  typeof __ION_BUILD_INFO__ !== 'undefined' ? __ION_BUILD_INFO__ : null,
);

/** Rótulo curto para rodapé/login/erro, ex.: "v1.0.0 · a1b2c3d · 21/12/2026 14:34". */
export function rotuloBuildInfo(info: BuildInfo = BUILD_INFO): string {
  const partes = [`v${info.versao}`, info.commit];
  if (info.construidoEm) {
    const quando = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Bahia',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(info.construidoEm));
    partes.push(quando.replace(', ', ' '));
  }
  return partes.join(' · ');
}
