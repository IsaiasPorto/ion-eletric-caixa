import { supabase } from './supabase';

// Comprovante de saída/retirada: foto da câmera ou arquivo do aparelho.
// O bucket é privado; a tela só recebe URL assinada temporária.

export const BUCKET_COMPROVANTES = 'comprovantes-saidas';
export const TAMANHO_MAXIMO_COMPROVANTE = 10 * 1024 * 1024;
export const TAMANHO_MAXIMO_ORIGINAL = 25 * 1024 * 1024;
export const ACEITE_COMPROVANTE = 'image/*,.heic,.heif,application/pdf';

export type TipoMimeComprovante =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'image/heic'
  | 'image/heif'
  | 'application/pdf';

export interface ArquivoComprovante {
  blob: Blob;
  nomeOriginal: string;
  tipoMime: TipoMimeComprovante;
  tamanhoBytes: number;
  /** true quando a foto grande foi reduzida para caber/legível. */
  comprimido: boolean;
}

const EXTENSOES: Record<TipoMimeComprovante, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'application/pdf': 'pdf',
};

export function extensaoComprovante(tipo: TipoMimeComprovante): string {
  return EXTENSOES[tipo];
}

export function ehImagemComprovante(tipo: string): boolean {
  return tipo.startsWith('image/');
}

export function formatarTamanhoArquivo(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/** Confere a assinatura real do arquivo; extensão/MIME declarado não bastam. */
export function detectarTipoComprovante(bytes: Uint8Array): TipoMimeComprovante | null {
  const texto = (inicio: number, fim: number) =>
    String.fromCharCode(...bytes.slice(inicio, fim));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 12 && texto(0, 4) === 'RIFF' && texto(8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 5 && texto(0, 5) === '%PDF-') {
    return 'application/pdf';
  }
  if (bytes.length >= 12 && texto(4, 8) === 'ftyp') {
    const marca = texto(8, 12).toLowerCase();
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(marca)) return 'image/heic';
    if (['mif1', 'mif2', 'msf1', 'heif'].includes(marca)) return 'image/heif';
  }
  return null;
}

/** Reduz mantendo proporção; nunca amplia. */
export function dimensoesAlvo(
  largura: number,
  altura: number,
  maximo: number,
): { largura: number; altura: number } {
  const maior = Math.max(largura, altura);
  if (!Number.isFinite(maior) || maior <= 0) return { largura: 0, altura: 0 };
  if (maior <= maximo) return { largura, altura };
  const escala = maximo / maior;
  return {
    largura: Math.max(1, Math.round(largura * escala)),
    altura: Math.max(1, Math.round(altura * escala)),
  };
}

async function cabecalho(arquivo: Blob, quantidade = 32): Promise<Uint8Array> {
  return new Uint8Array(await arquivo.slice(0, quantidade).arrayBuffer());
}

async function pdfPareceIntegro(arquivo: Blob): Promise<boolean> {
  const inicio = Math.max(0, arquivo.size - 4096);
  const fim = new Uint8Array(await arquivo.slice(inicio).arrayBuffer());
  return new TextDecoder('latin1').decode(fim).includes('%%EOF');
}

async function decodificarImagem(arquivo: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ('createImageBitmap' in window) {
    try {
      return await window.createImageBitmap(arquivo, { imageOrientation: 'from-image' });
    } catch {
      // Safari antigo/HEIC pode falhar aqui e ainda abrir pelo <img>.
    }
  }
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('imagem inválida'));
      img.src = url;
    });
    return img;
  } finally {
    // A imagem já foi decodificada; o canvas usa os pixels em memória.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function canvasParaBlob(canvas: HTMLCanvasElement, tipo: string, qualidade?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Não foi possível preparar a foto.'))),
      tipo,
      qualidade,
    );
  });
}

async function comprimirImagem(
  arquivo: File,
  tipoOriginal: TipoMimeComprovante,
): Promise<ArquivoComprovante> {
  let imagem: ImageBitmap | HTMLImageElement;
  try {
    imagem = await decodificarImagem(arquivo);
  } catch {
    if (tipoOriginal === 'image/heic' || tipoOriginal === 'image/heif') {
      throw new Error(
        'Este aparelho não conseguiu abrir a foto HEIC/HEIF. Tire outra foto ou envie a imagem em JPG/PDF.',
      );
    }
    throw new Error('Não foi possível abrir esta imagem. Confira se o arquivo não está corrompido.');
  }

  const larguraOriginal = 'naturalWidth' in imagem ? imagem.naturalWidth : imagem.width;
  const alturaOriginal = 'naturalHeight' in imagem ? imagem.naturalHeight : imagem.height;
  try {
    if (
      !larguraOriginal || !alturaOriginal ||
      larguraOriginal > 16000 || alturaOriginal > 16000 ||
      larguraOriginal * alturaOriginal > 90_000_000
    ) {
      throw new Error('Imagem grande demais para preparar com segurança.');
    }

    const precisaConverterHeic = tipoOriginal === 'image/heic' || tipoOriginal === 'image/heif';
    const jaEstaBoa =
      !precisaConverterHeic &&
      arquivo.size <= 2.5 * 1024 * 1024 &&
      Math.max(larguraOriginal, alturaOriginal) <= 2600;
    if (jaEstaBoa) {
      return {
        blob: arquivo,
        nomeOriginal: arquivo.name || `comprovante.${extensaoComprovante(tipoOriginal)}`,
        tipoMime: tipoOriginal,
        tamanhoBytes: arquivo.size,
        comprimido: false,
      };
    }

    // Foto de comprovante precisa continuar legível: teto generoso de
    // 2200 px e qualidade alta; só desce se ainda ficar pesada.
    const tentativas: { maximo: number; qualidade: number }[] = [
      { maximo: 2200, qualidade: 0.88 },
      { maximo: 2200, qualidade: 0.8 },
      { maximo: 2000, qualidade: 0.76 },
      { maximo: 1800, qualidade: 0.72 },
      { maximo: 1600, qualidade: 0.68 },
    ];
    let melhor: Blob | null = null;
    for (const tentativa of tentativas) {
      const alvo = dimensoesAlvo(larguraOriginal, alturaOriginal, tentativa.maximo);
      const canvas = document.createElement('canvas');
      canvas.width = alvo.largura;
      canvas.height = alvo.altura;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Não foi possível preparar a foto neste aparelho.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(imagem, 0, 0, canvas.width, canvas.height);
      const blob = await canvasParaBlob(canvas, 'image/jpeg', tentativa.qualidade);
      melhor = blob;
      if (blob.size <= 2.5 * 1024 * 1024) break;
    }
    if (!melhor || melhor.size > TAMANHO_MAXIMO_COMPROVANTE) {
      throw new Error('A foto continua grande demais depois da compressão. Envie uma imagem menor ou PDF de até 10 MB.');
    }
    return {
      blob: melhor,
      nomeOriginal: arquivo.name || 'comprovante.jpg',
      tipoMime: 'image/jpeg',
      tamanhoBytes: melhor.size,
      comprimido: true,
    };
  } finally {
    if ('close' in imagem) imagem.close();
  }
}

/**
 * Valida tipo pela assinatura, limita tamanho e comprime foto grande.
 * PDF não é recomprimido; acima de 10 MB ele é recusado com explicação.
 */
export async function prepararComprovante(arquivo: File): Promise<ArquivoComprovante> {
  if (!arquivo || arquivo.size <= 0) throw new Error('Escolha uma foto ou arquivo válido.');
  if (arquivo.size > TAMANHO_MAXIMO_ORIGINAL) {
    throw new Error('Arquivo grande demais. Envie foto de até 25 MB ou PDF de até 10 MB.');
  }
  const tipo = detectarTipoComprovante(await cabecalho(arquivo));
  if (!tipo) {
    throw new Error('Tipo não aceito. Envie foto JPG, PNG, WebP, HEIC/HEIF ou PDF.');
  }
  if (tipo === 'application/pdf') {
    if (arquivo.size > TAMANHO_MAXIMO_COMPROVANTE) {
      throw new Error('O PDF precisa ter no máximo 10 MB.');
    }
    if (!(await pdfPareceIntegro(arquivo))) {
      throw new Error('Este PDF parece incompleto ou corrompido.');
    }
    return {
      blob: arquivo,
      nomeOriginal: arquivo.name || 'comprovante.pdf',
      tipoMime: tipo,
      tamanhoBytes: arquivo.size,
      comprimido: false,
    };
  }
  return comprimirImagem(arquivo, tipo);
}

interface RespostaPreparar {
  caminho: string;
  expira_em: string;
}

interface RespostaConfirmar {
  caminho_anterior: string | null;
  caminho: string;
}

export interface ResultadoEnvioComprovante {
  caminho: string;
  caminhoAnterior: string | null;
  /** Arquivo antigo substituído não pôde ser apagado; ficou sem vínculo/inacessível. */
  limpezaAnteriorFalhou: boolean;
}

/**
 * Sobe e vincula o comprovante. Se confirmar falhar, tenta apagar o objeto
 * recém-subido para não deixar arquivo solto. O lançamento nunca é apagado
 * aqui: quem chama decide como avisar e permite tentar de novo.
 */
export async function enviarComprovante(
  lancamentoId: string,
  arquivo: ArquivoComprovante,
): Promise<ResultadoEnvioComprovante> {
  const { data: preparo, error: erroPreparo } = await supabase.rpc(
    'preparar_upload_comprovante',
    {
      p_lancamento_id: lancamentoId,
      p_tipo_mime: arquivo.tipoMime,
      p_tamanho_bytes: arquivo.tamanhoBytes,
    },
  );
  if (erroPreparo) throw erroPreparo;
  const linha = (Array.isArray(preparo) ? preparo[0] : preparo) as RespostaPreparar | null;
  if (!linha?.caminho) throw new Error('Não foi possível autorizar o envio do comprovante.');

  const { error: erroUpload } = await supabase.storage
    .from(BUCKET_COMPROVANTES)
    .upload(linha.caminho, arquivo.blob, {
      contentType: arquivo.tipoMime,
      cacheControl: '0',
      upsert: false,
    });
  if (erroUpload) throw erroUpload;

  const { data: confirmacao, error: erroConfirmacao } = await supabase.rpc(
    'confirmar_comprovante',
    {
      p_lancamento_id: lancamentoId,
      p_caminho: linha.caminho,
      p_nome_original: arquivo.nomeOriginal,
      p_tipo_mime: arquivo.tipoMime,
      p_tamanho_bytes: arquivo.tamanhoBytes,
    },
  );
  if (erroConfirmacao) {
    await supabase.storage.from(BUCKET_COMPROVANTES).remove([linha.caminho]).catch(() => undefined);
    throw erroConfirmacao;
  }
  const confirmado = (Array.isArray(confirmacao) ? confirmacao[0] : confirmacao) as RespostaConfirmar | null;
  const caminhoAnterior = confirmado?.caminho_anterior ?? null;
  let limpezaAnteriorFalhou = false;
  if (caminhoAnterior && caminhoAnterior !== linha.caminho) {
    const { error } = await supabase.storage
      .from(BUCKET_COMPROVANTES)
      .remove([caminhoAnterior]);
    limpezaAnteriorFalhou = Boolean(error);
  }
  return { caminho: linha.caminho, caminhoAnterior, limpezaAnteriorFalhou };
}

export interface ResultadoRemocaoComprovante {
  caminho: string;
  /** Vínculo removido, mas objeto não apagado; sem vínculo ele fica inacessível. */
  limpezaFalhou: boolean;
}

export async function removerComprovante(
  lancamentoId: string,
): Promise<ResultadoRemocaoComprovante> {
  const { data, error } = await supabase.rpc('remover_comprovante', {
    p_lancamento_id: lancamentoId,
  });
  if (error) throw error;
  const linha = (Array.isArray(data) ? data[0] : data) as { caminho: string } | null;
  if (!linha?.caminho) throw new Error('Não foi possível remover o comprovante.');
  const { error: erroLimpeza } = await supabase.storage
    .from(BUCKET_COMPROVANTES)
    .remove([linha.caminho]);
  return { caminho: linha.caminho, limpezaFalhou: Boolean(erroLimpeza) };
}

/** URL temporária para ver/baixar. Nunca gerar URL pública permanente. */
export async function urlAssinadaComprovante(
  caminho: string,
  segundos = 300,
  baixarComo?: string,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(BUCKET_COMPROVANTES)
    .createSignedUrl(caminho, segundos, baixarComo ? { download: baixarComo } : undefined);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error('Não foi possível abrir o comprovante.');
  return data.signedUrl;
}

export async function urlsAssinadasComprovantes(
  caminhos: string[],
  segundos = 600,
): Promise<Map<string, string>> {
  const unicos = [...new Set(caminhos)];
  if (!unicos.length) return new Map();
  const { data, error } = await supabase.storage
    .from(BUCKET_COMPROVANTES)
    .createSignedUrls(unicos, segundos);
  if (error) throw error;
  const mapa = new Map<string, string>();
  for (const item of data ?? []) {
    if (item.path && item.signedUrl && !item.error) mapa.set(item.path, item.signedUrl);
  }
  return mapa;
}


/** Apaga objeto já sem vínculo (ex.: depois de excluir o lançamento). */
export async function apagarObjetoComprovante(caminho: string): Promise<boolean> {
  const { error } = await supabase.storage.from(BUCKET_COMPROVANTES).remove([caminho]);
  return !error;
}
