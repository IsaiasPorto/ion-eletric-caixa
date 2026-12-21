import { formatarBRL, formatarData, formatarDataHora, nomeMes } from './caixa';
import type { GrupoBI, LinhaPowerBI, ResumoBI } from './bi';
import type { ResumoCaixaFisicoRelatorio } from './caixaFisico';
import { LOGO_PDF_ALTURA, LOGO_PDF_JPEG_BASE64, LOGO_PDF_LARGURA } from './logoPdf';

export function baixarBlob(nome: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- XLSX mínimo, sem biblioteca externa ----------

type CelulaPlanilha = string | number;
interface Planilha {
  nome: string;
  linhas: CelulaPlanilha[][];
  larguras: number[];
}

const encoder = new TextEncoder();

function xmlEscape(v: string): string {
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function colunaLetra(indice: number): string {
  let n = indice + 1;
  let s = '';
  while (n > 0) {
    const resto = (n - 1) % 26;
    s = String.fromCharCode(65 + resto) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function planilhaXml(planilha: Planilha): string {
  const cols = planilha.larguras
    .map((largura, i) => `<col min="${i + 1}" max="${i + 1}" width="${largura}" customWidth="1"/>`)
    .join('');
  const rows = planilha.linhas.map((linha, r) => {
    const cells = linha.map((valor, c) => {
      const ref = `${colunaLetra(c)}${r + 1}`;
      const estilo = r === 0 ? ' s="1"' : '';
      if (typeof valor === 'number') return `<c r="${ref}"${estilo}><v>${Number.isFinite(valor) ? valor : 0}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${estilo}><is><t xml:space="preserve">${xmlEscape(String(valor))}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');
  const ultimaColuna = colunaLetra(Math.max(0, planilha.larguras.length - 1));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${cols}</cols><sheetData>${rows}</sheetData>
<autoFilter ref="A1:${ultimaColuna}${Math.max(1, planilha.linhas.length)}"/>
</worksheet>`;
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(arquivos: { nome: string; dados: Uint8Array }[]): Blob {
  const partes: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const agora = new Date();
  const dosTime = (agora.getHours() << 11) | (agora.getMinutes() << 5) | Math.floor(agora.getSeconds() / 2);
  const dosDate = ((Math.max(1980, agora.getFullYear()) - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate();

  for (const arquivo of arquivos) {
    const nome = encoder.encode(arquivo.nome);
    const crc = crc32(arquivo.dados);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, arquivo.dados.length, true);
    local.setUint32(22, arquivo.dados.length, true);
    local.setUint16(26, nome.length, true);
    partes.push(new Uint8Array(local.buffer), nome, arquivo.dados);

    const centralHeader = new DataView(new ArrayBuffer(46));
    centralHeader.setUint32(0, 0x02014b50, true);
    centralHeader.setUint16(4, 20, true);
    centralHeader.setUint16(6, 20, true);
    centralHeader.setUint16(8, 0x0800, true);
    centralHeader.setUint16(10, 0, true);
    centralHeader.setUint16(12, dosTime, true);
    centralHeader.setUint16(14, dosDate, true);
    centralHeader.setUint32(16, crc, true);
    centralHeader.setUint32(20, arquivo.dados.length, true);
    centralHeader.setUint32(24, arquivo.dados.length, true);
    centralHeader.setUint16(28, nome.length, true);
    centralHeader.setUint32(42, offset, true);
    central.push(new Uint8Array(centralHeader.buffer), nome);
    offset += 30 + nome.length + arquivo.dados.length;
  }

  const centralSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, arquivos.length, true);
  end.setUint16(10, arquivos.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...partes, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function gerarXlsxPowerBI(
  linhas: LinhaPowerBI[],
  resumo: ResumoBI,
  periodoTitulo: string,
  filtrosTexto: string,
): Blob {
  const cabecalhos = [
    'data', 'ano', 'mes', 'mes_nome', 'dia', 'dia_semana', 'tipo', 'valor', 'valor_assinado',
    'entradas', 'saidas', 'forma_pagamento', 'parcelas', 'descricao', 'categoria', 'autor',
    'retroativo', 'criado_em', 'alterado_em', 'comprovante', 'comprovante_nome',
  ] as const;
  const planilhas: Planilha[] = [
    {
      nome: 'Lancamentos',
      larguras: [13, 9, 9, 14, 8, 16, 11, 14, 16, 14, 14, 18, 11, 34, 20, 20, 12, 24, 24, 14, 30],
      linhas: [
        [...cabecalhos],
        ...linhas.map((l) => cabecalhos.map((c) => l[c])),
      ],
    },
    ...(resumo.detalheAnteriores.length ? [{
      nome: 'ValoresAnteriores',
      larguras: [16, 14, 24, 24, 58],
      linhas: [
        ['Mes_referencia', 'Ano', 'Valor_configurado', 'Valor_no_periodo', 'Como ler'],
        ...resumo.detalheAnteriores.map((d) => [
          `${nomeMes(d.mes)} de ${d.ano}`,
          d.ano,
          d.valorConfigurado,
          d.valorConsiderado,
          d.parcial
            ? 'Valor manual anterior/fora do site, rateado para o recorte do relatório. Não é lançamento; não duplicar.'
            : 'Valor manual anterior/fora do site do mês. Não é lançamento; não duplicar.',
        ]),
      ],
    }] : []),
    {
      nome: 'Resumo',
      larguras: [34, 24, 54],
      linhas: [
        ['Indicador', 'Valor', 'Como ler'],
        ['Período', periodoTitulo, filtrosTexto],
        ['Entradas no site', resumo.entradasSite, 'Lançamentos de entrada registrados no site.'],
        ['Valores anteriores', resumo.valoresAnteriores, 'Valor manual anterior/fora do site neste período. Não é lançamento.'],
        ['Total p/ meta', resumo.entradasConsideradas, 'Entradas no site + valores anteriores.'],
        ['Entradas (lançamentos)', resumo.entradas, 'Mesmo total das entradas no site, para compatibilidade.'],
        ['Saídas', resumo.saidas, 'Total que saiu no período filtrado.'],
        ['Saídas com comprovante', resumo.qtdSaidasComComprovante, 'Quantidade de saídas com foto/PDF anexado no site. O arquivo fica privado; esta exportação não traz link.'],
        ['Saídas sem comprovante', resumo.qtdSaidasSemComprovante, 'Quantidade de saídas ainda sem foto/PDF anexado.'],
        ['Saldo', resumo.saldo, 'Entradas menos saídas.'],
        ['Lançamentos', resumo.qtd, 'Quantidade de registros no período.'],
        ['Ticket médio de entrada', resumo.ticketMedioEntrada, 'Entradas divididas pela quantidade de entradas.'],
        ['Melhor dia em entradas', resumo.melhorDia ? formatarData(resumo.melhorDia.data) : '—', resumo.melhorDia ? formatarBRL(resumo.melhorDia.entradas) : 'Sem entradas no período.'],
        ['Meta do período', resumo.meta ?? 'Sem meta', resumo.meta ? `${resumo.metaPercentual.toFixed(1)}% atingido; faltam ${formatarBRL(resumo.metaRestante)}.` : 'Cadastre uma meta para acompanhar.'],
        ...resumo.porForma.map((f) => [`Entradas · ${f.rotulo}`, f.entradas, `${f.participacaoEntradas.toFixed(1)}% das entradas.`]),
      ],
    },
    {
      nome: 'Dicionario',
      larguras: [24, 72],
      linhas: [
        ['Coluna', 'Significado'],
        ['data', 'Data do lançamento em AAAA-MM-DD, pronta para filtrar e somar na planilha.'],
        ['valor', 'Valor sempre positivo do lançamento.'],
        ['valor_assinado', 'Entrada positiva e saída negativa; somar esta coluna dá o saldo.'],
        ['entradas / saidas', 'Colunas separadas para somar entradas e saídas direto na planilha.'],
        ['forma_pagamento', 'Débito, Crédito, Pix ou Dinheiro.'],
        ['categoria / autor', 'Dimensões para filtros e gráficos.'],
        ['retroativo', 'Indica lançamento feito para um dia anterior da semana.'],
        ['comprovante', 'Sim/Não: saída com foto ou PDF anexado no site. O arquivo é privado e não vai link nesta exportação.'],
        ['comprovante_nome', 'Nome original do arquivo do comprovante, quando houver.'],
        ['tipo = Valores anteriores', 'Linha agregada mensal configurada pelo administrador para vendas ainda não lançadas no site. Filtre este tipo para separar da operação diária; some junto só para meta.'],
        ['ValoresAnteriores (aba)', 'Detalhe mensal do valor manual, com valor configurado e valor que entra neste período (rateado quando parcial).'],
      ],
    },
  ];

  const workbookSheets = planilhas
    .map((p, i) => `<sheet name="${xmlEscape(p.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');
  const workbookRels = planilhas
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('');
  const contentTypes = planilhas
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('');

  const arquivos = [
    {
      nome: '[Content_Types].xml',
      dados: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${contentTypes}</Types>`),
    },
    {
      nome: '_rels/.rels',
      dados: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    },
    {
      nome: 'xl/workbook.xml',
      dados: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheets}</sheets></workbook>`),
    },
    {
      nome: 'xl/_rels/workbook.xml.rels',
      dados: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${workbookRels}<Relationship Id="rId${planilhas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    },
    {
      nome: 'xl/styles.xml',
      dados: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFAF0"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF15363C"/><bgColor rgb="FF15363C"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>`),
    },
    ...planilhas.map((p, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, dados: encoder.encode(planilhaXml(p)) })),
  ];
  return zipStore(arquivos);
}

// ---------- PDF visual mínimo, sem biblioteca externa ----------

export interface DadosPdfRelatorio {
  periodoTitulo: string;
  filtrosTexto: string;
  geradoEm: Date;
  resumo: ResumoBI;
}

type Cor = [number, number, number];
const PETROLEO: Cor = [0.082, 0.212, 0.235];
const PETROLEO2: Cor = [0.114, 0.29, 0.314];
const DOURADO: Cor = [0.725, 0.592, 0.357];
const DOURADO_ESCURO: Cor = [0.541, 0.427, 0.231];
const MARFIM: Cor = [0.984, 0.969, 0.933];
const BEGE: Cor = [0.953, 0.918, 0.851];
const TEXTO: Cor = [0.129, 0.22, 0.239];
const MUTED: Cor = [0.408, 0.451, 0.435];
const VERDE: Cor = [0.086, 0.639, 0.29]; // #16a34a
const VERMELHO: Cor = [0.937, 0.267, 0.267]; // #ef4444
const BRANCO: Cor = [1, 0.992, 0.973];
// Mesma paleta vibrante dos gráficos da tela.
const LARANJA: Cor = [0.976, 0.451, 0.086]; // #f97316 valores anteriores
const CIANO: Cor = [0.024, 0.714, 0.831]; // #06b6d4 Pix
const AZUL: Cor = [0.145, 0.388, 0.922]; // #2563eb Débito/saldo
const ROXO: Cor = [0.576, 0.2, 0.918]; // #9333ea Crédito
const ROSA: Cor = [0.925, 0.282, 0.6]; // #ec4899
const AMARELO: Cor = [0.918, 0.702, 0.031]; // #eab308
const CORES_GRAFICO_PDF: Cor[] = [LARANJA, CIANO, VERDE, AZUL, ROXO, ROSA, AMARELO];
const CORES_FORMA_PDF: Record<string, Cor> = {
  'valores-anteriores': LARANJA,
  pix: CIANO,
  dinheiro: VERDE,
  debito: AZUL,
  credito: ROXO,
};

function pdfTexto(v: string): string {
  const mapa: Record<string, string> = {
    '€': '\x80', '‚': '\x82', '„': '\x84', '…': '\x85', '†': '\x86', '‡': '\x87',
    'ˆ': '\x88', '‰': '\x89', 'Š': '\x8a', '‹': '\x8b', 'Œ': '\x8c', 'Ž': '\x8e',
    '‘': '\x91', '’': '\x92', '“': '\x93', '”': '\x94', '•': '\x95', '–': '\x96',
    '—': '\x97', '˜': '\x98', '™': '\x99', 'š': '\x9a', '›': '\x9b', 'œ': '\x9c', 'ž': '\x9e', 'Ÿ': '\x9f',
  };
  return Array.from(v).map((ch) => {
    if (mapa[ch]) return mapa[ch];
    const code = ch.codePointAt(0) ?? 63;
    return code <= 255 ? ch : '?';
  }).join('').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function base64ParaBinario(base64: string): string {
  if (typeof atob === 'function') return atob(base64);
  const bufferGlobal = (globalThis as { Buffer?: { from: (v: string, enc: string) => { toString: (enc: string) => string } } }).Buffer;
  if (!bufferGlobal) throw new Error('Não foi possível carregar o logotipo do PDF.');
  return bufferGlobal.from(base64, 'base64').toString('binary');
}

class Pdf {
  paginas: string[] = [];
  atual: string[] = [];
  largura = 842;
  altura = 595;

  novaPagina() {
    if (this.atual.length) this.paginas.push(this.atual.join('\n'));
    this.atual = [];
    this.retangulo(0, 0, this.largura, this.altura, MARFIM);
  }
  finalizar(): Blob {
    if (this.atual.length) this.paginas.push(this.atual.join('\n'));
    const objetos: string[] = [];
    const fontes = '<< /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >>';
    objetos[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    const kids = this.paginas.map((_, i) => `${8 + i * 2} 0 R`).join(' ');
    objetos[2] = `<< /Type /Pages /Kids [${kids}] /Count ${this.paginas.length} >>`;
    objetos[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objetos[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    objetos[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>';
    objetos[6] = '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic /Encoding /WinAnsiEncoding >>';
    const logoJpeg = base64ParaBinario(LOGO_PDF_JPEG_BASE64);
    objetos[7] = `<< /Type /XObject /Subtype /Image /Width ${LOGO_PDF_LARGURA} /Height ${LOGO_PDF_ALTURA} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logoJpeg.length} >>\nstream\n${logoJpeg}\nendstream`;
    this.paginas.forEach((conteudo, i) => {
      const paginaId = 8 + i * 2;
      const conteudoId = paginaId + 1;
      objetos[paginaId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.largura} ${this.altura}] /Resources << /Font ${fontes} /XObject << /Logo 7 0 R >> >> /Contents ${conteudoId} 0 R >>`;
      objetos[conteudoId] = `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`;
    });

    let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets: number[] = [0];
    for (let i = 1; i < objetos.length; i++) {
      offsets[i] = pdf.length;
      pdf += `${i} 0 obj\n${objetos[i]}\nendobj\n`;
    }
    const xref = pdf.length;
    pdf += `xref\n0 ${objetos.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < objetos.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objetos.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const bytes = Uint8Array.from(Array.from(pdf).map((ch) => (ch.codePointAt(0) ?? 63) & 0xff));
    return new Blob([bytes as BlobPart], { type: 'application/pdf' });
  }
  cor(c: Cor, traco = false) {
    this.atual.push(`${c.map((n) => n.toFixed(3)).join(' ')} ${traco ? 'RG' : 'rg'}`);
  }
  retangulo(x: number, yTopo: number, w: number, h: number, preenchimento?: Cor, borda?: Cor, larguraBorda = 0.7) {
    const y = this.altura - yTopo - h;
    if (preenchimento) this.cor(preenchimento);
    if (borda) { this.cor(borda, true); this.atual.push(`${larguraBorda} w`); }
    this.atual.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re ${preenchimento && borda ? 'B' : preenchimento ? 'f' : 'S'}`);
  }
  linha(x1: number, y1Topo: number, x2: number, y2Topo: number, cor: Cor, largura = 0.8) {
    this.cor(cor, true);
    this.atual.push(`${largura} w ${x1} ${this.altura - y1Topo} m ${x2} ${this.altura - y2Topo} l S`);
  }
  circulo(cx: number, cyTopo: number, r: number, preenchimento: Cor, borda?: Cor) {
    const cy = this.altura - cyTopo;
    const k = 0.5523 * r;
    this.cor(preenchimento);
    if (borda) { this.cor(borda, true); this.atual.push('0.8 w'); }
    this.atual.push(`${cx + r} ${cy} m ${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r} c ${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy} c ${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r} c ${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} c ${borda ? 'B' : 'f'}`);
  }
  /** Fatia de pizza: ângulos em radianos a partir do topo, sentido horário. */
  fatia(cx: number, cyTopo: number, r: number, inicio: number, fim: number, preenchimento: Cor) {
    const cy = this.altura - cyTopo;
    const ponto = (a: number): [number, number] => [cx + r * Math.sin(a), cy + r * Math.cos(a)];
    this.cor(preenchimento);
    this.cor(BRANCO, true);
    this.atual.push('1.6 w');
    const [x0, y0] = ponto(inicio);
    let caminho = `${cx.toFixed(1)} ${cy.toFixed(1)} m ${x0.toFixed(1)} ${y0.toFixed(1)} l`;
    const passos = Math.max(2, Math.ceil(Math.abs(fim - inicio) / 0.12));
    for (let i = 1; i <= passos; i++) {
      const [px, py] = ponto(inicio + ((fim - inicio) * i) / passos);
      caminho += ` ${px.toFixed(1)} ${py.toFixed(1)} l`;
    }
    this.atual.push(`${caminho} h B`);
  }
  imagemLogo(x: number, yTopo: number, w: number, h: number) {
    const y = this.altura - yTopo - h;
    this.atual.push(`q ${w.toFixed(1)} 0 0 ${h.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)} cm /Logo Do Q`);
  }
  texto(texto: string, x: number, yTopo: number, tamanho = 10, fonte: 'F1' | 'F2' | 'F3' | 'F4' = 'F1', cor: Cor = TEXTO, alinhamento: 'esquerda' | 'centro' | 'direita' = 'esquerda') {
    const larguraAprox = texto.length * tamanho * (fonte.startsWith('F3') || fonte === 'F4' ? 0.46 : 0.52);
    const xx = alinhamento === 'centro' ? x - larguraAprox / 2 : alinhamento === 'direita' ? x - larguraAprox : x;
    this.cor(cor);
    this.atual.push(`BT /${fonte} ${tamanho} Tf ${xx.toFixed(1)} ${(this.altura - yTopo).toFixed(1)} Td (${pdfTexto(texto)}) Tj ET`);
  }
  textoQuebrado(texto: string, x: number, yTopo: number, largura: number, tamanho = 9, fonte: 'F1' | 'F2' | 'F3' | 'F4' = 'F1', cor: Cor = MUTED, alturaLinha = 13): number {
    const max = Math.max(12, Math.floor(largura / (tamanho * 0.52)));
    const palavras = texto.replace(/[\u0000-\u001F\u007F]+/g, ' ').split(/\s+/).flatMap((palavra) => palavra.length > max ? palavra.match(new RegExp(`.{1,${max}}`, 'g')) ?? [] : [palavra]);
    const linhas: string[] = [];
    let atual = '';
    for (const palavra of palavras) {
      if ((atual + ' ' + palavra).trim().length > max && atual) {
        linhas.push(atual);
        atual = palavra;
      } else atual = (atual + ' ' + palavra).trim();
    }
    if (atual) linhas.push(atual);
    linhas.forEach((linha, i) => this.texto(linha, x, yTopo + i * alturaLinha, tamanho, fonte, cor));
    return linhas.length * alturaLinha;
  }
}

function cabecalhoPdf(pdf: Pdf, dados: DadosPdfRelatorio, pagina: number) {
  pdf.retangulo(0, 0, pdf.largura, 82, PETROLEO);
  pdf.imagemLogo(30, 8, 238, 66);
  pdf.texto('RELATÓRIO FINANCEIRO · CAIXA DA LOJA', 286, 58, 7.5, 'F2', [0.851, 0.788, 0.655]);
  pdf.texto(dados.periodoTitulo, 800, 35, 15, 'F3', BRANCO, 'direita');
  pdf.texto(`Gerado em ${formatarDataHora(dados.geradoEm.toISOString())}`, 800, 56, 8.5, 'F1', [0.851, 0.788, 0.655], 'direita');
  pdf.texto(`Página ${pagina}`, 800, 574, 8, 'F1', MUTED, 'direita');
  pdf.texto('Íon Electric · Relatório de BI', 42, 574, 8, 'F1', MUTED);
}

function cartaoKpi(pdf: Pdf, x: number, y: number, w: number, rotulo: string, valor: string, detalhe: string, corValor: Cor = PETROLEO, fundo: Cor = BRANCO) {
  pdf.retangulo(x, y, w, 88, fundo, [0.894, 0.843, 0.749]);
  pdf.linha(x + 16, y + 1, x + w - 16, y + 1, DOURADO, 1.2);
  pdf.texto(rotulo.toUpperCase(), x + 16, y + 24, 7.2, 'F2', DOURADO_ESCURO);
  pdf.texto(valor, x + 16, y + 52, valor.length > 14 ? 17 : 21, 'F3', corValor);
  pdf.textoQuebrado(detalhe, x + 16, y + 70, w - 30, 7.8, 'F1', MUTED, 10);
}

function graficoEvolucaoPdf(pdf: Pdf, dados: DadosPdfRelatorio, x: number, y: number, w: number, h: number) {
  const r = dados.resumo;
  pdf.retangulo(x, y, w, h, BRANCO, [0.894, 0.843, 0.749]);
  pdf.texto('Evolução do período', x + 18, y + 28, 17, 'F3', PETROLEO);
  pdf.textoQuebrado('Verde entra no site, laranja sobre a barra é valor anterior, vermelho sai. É o mesmo gráfico da tela de Relatórios.', x + 18, y + 47, w - 36, 8.2, 'F1', MUTED, 11);
  const pontos = r.evolucao;
  const max = Math.max(1, ...pontos.flatMap((p) => [p.entradas + p.anteriores, p.saidas]));
  const gx = x + 18;
  const gw = w - 36;
  const topo = y + 84;
  const base = y + h - 52;
  const alturaMax = (base - topo) / 2;
  const zero = topo + alturaMax;
  pdf.linha(gx, zero, gx + gw, zero, [0.894, 0.843, 0.749], 0.8);
  if (!pontos.length) {
    pdf.texto('Sem movimento neste recorte.', gx, zero - 8, 9, 'F1', MUTED);
    return;
  }
  const passo = gw / pontos.length;
  const larguraBarra = Math.max(1.5, Math.min(14, passo * 0.3));
  pontos.forEach((p, i) => {
    const centro = gx + passo * i + passo / 2;
    const he = (p.entradas / max) * alturaMax;
    const ha = (p.anteriores / max) * alturaMax;
    const hs = (p.saidas / max) * alturaMax;
    if (he > 0) pdf.retangulo(centro - larguraBarra - 0.5, zero - he, larguraBarra, he, VERDE);
    if (ha > 0) pdf.retangulo(centro - larguraBarra - 0.5, zero - he - ha, larguraBarra, ha, LARANJA);
    if (hs > 0) pdf.retangulo(centro + 0.5, zero, larguraBarra, hs, VERMELHO);
    const mostrar = pontos.length <= 16 || i % Math.ceil(pontos.length / 12) === 0;
    if (mostrar) pdf.texto(p.rotulo, centro, base + 16, 7, 'F1', MUTED, 'centro');
  });
  pdf.textoQuebrado('Saldo dos lançamentos: ' + formatarBRL(r.saldo) + (r.saldo >= 0 ? ' (sobrou no período).' : ' (saiu mais do que entrou).'), gx, y + h - 16, gw, 8.5, 'F1', MUTED, 11);
}

function barrasHorizontais(pdf: Pdf, titulo: string, explicacao: string, grupos: GrupoBI[], x: number, y: number, w: number, h: number, limite = 6, categorias = false) {
  pdf.retangulo(x, y, w, h, BRANCO, [0.894, 0.843, 0.749]);
  pdf.texto(titulo, x + 18, y + 28, 16, 'F3', PETROLEO);
  pdf.textoQuebrado(explicacao, x + 18, y + 47, w - 36, 8.2, 'F1', MUTED, 11);
  const itens = grupos.slice(0, limite);
  const max = Math.max(1, ...itens.map((g) => categorias ? g.entradas + g.saidas : g.entradas));
  const inicio = y + 82;
  const alturaLinha = Math.min(34, (h - 96) / Math.max(1, itens.length));
  const percentual = (valor: number) => valor > 0 && valor < 0.1 ? '<0,1%' : `${valor.toFixed(1).replace('.', ',')}%`;
  itens.forEach((g, i) => {
    const yy = inicio + i * alturaLinha;
    pdf.texto(g.rotulo.slice(0, 24), x + 18, yy + 10, 8.5, 'F2', PETROLEO);
    const larguraUtil = categorias ? w - 300 : w - 126;
    pdf.retangulo(x + 18, yy + 15, larguraUtil, 7, BEGE);
    if (g.entradas > 0) {
      pdf.retangulo(x + 18, yy + 15, Math.max(2, (larguraUtil * g.entradas) / max), 7, CORES_FORMA_PDF[g.chave] ?? CORES_GRAFICO_PDF[i % CORES_GRAFICO_PDF.length]);
    }
    if (categorias && g.saidas > 0) {
      const inicioSaida = x + 18 + (larguraUtil * g.entradas) / max;
      pdf.retangulo(inicioSaida, yy + 15, Math.max(2, (larguraUtil * g.saidas) / max), 7, VERMELHO);
    }
    const texto = categorias
      ? [
          g.entradas > 0 ? `Entradas ${formatarBRL(g.entradas)} · ${percentual(g.participacaoEntradas)}` : '',
          g.saidas > 0 ? `Saídas ${formatarBRL(g.saidas)} · ${percentual(g.participacaoSaidas)}` : '',
        ].filter(Boolean).join('  |  ') || 'Sem movimento · 0,0%'
      : `${formatarBRL(g.entradas)} · ${percentual(g.participacaoEntradas)}`;
    pdf.texto(texto, x + w - 18, yy + 12, 7.8, 'F1', MUTED, 'direita');
  });
  if (!itens.length) pdf.texto('Sem dados neste recorte.', x + 18, inicio + 14, 9, 'F1', MUTED);
}

function tabelaResumoPdf(pdf: Pdf, dados: DadosPdfRelatorio, x: number, y: number, w: number) {
  const r = dados.resumo;
  pdf.retangulo(x, y, w, 178, BRANCO, [0.894, 0.843, 0.749]);
  pdf.texto('Tabela-resumo', x + 18, y + 28, 16, 'F3', PETROLEO);
  const linhas: [string, string, string][] = [
    ['Indicador', 'Valor', 'Leitura rápida'],
    ['Entradas no site', formatarBRL(r.entradasSite), `${r.qtdEntradas} entrada(s) lançada(s)`],
    ['Valores anteriores', formatarBRL(r.valoresAnteriores), 'Fora do site; entra só na meta'],
    ['Total p/ meta', formatarBRL(r.entradasConsideradas), 'Site + valores anteriores'],
    ['Saídas', formatarBRL(r.saidas), `${r.qtdSaidas} saída(s) · ${r.qtdSaidasComComprovante} com comprovante`],
    ['Saldo lançamentos', formatarBRL(r.saldo), r.saldo >= 0 ? 'Sobrou no período' : 'Saiu mais do que entrou'],
    ['Ticket médio', formatarBRL(r.ticketMedioEntrada), 'Média por entrada no site'],
    ['Meta', r.meta ? formatarBRL(r.meta) : 'Sem meta', r.meta ? `${r.metaPercentual.toFixed(1)}% · faltam ${formatarBRL(r.metaRestante)}` : 'Cadastre para acompanhar'],
  ];
  const colunas = [150, 130, w - 316];
  linhas.forEach((linha, i) => {
    const yy = y + 46 + i * 16.5;
    if (i === 0) pdf.retangulo(x + 14, yy - 13, w - 28, 20, BEGE);
    let xx = x + 20;
    linha.forEach((celula, c) => {
      pdf.texto(celula, xx, yy, i === 0 ? 7.2 : 8.6, i === 0 ? 'F2' : c === 1 ? 'F2' : 'F1', i === 0 ? DOURADO_ESCURO : PETROLEO);
      xx += colunas[c];
    });
    if (i > 0) pdf.linha(x + 14, yy + 6, x + w - 14, yy + 6, [0.941, 0.898, 0.824], 0.5);
  });
}

export function gerarPdfRelatorio(dados: DadosPdfRelatorio): Blob {
  const pdf = new Pdf();
  const r = dados.resumo;

  pdf.novaPagina();
  cabecalhoPdf(pdf, dados, 1);
  pdf.texto('Visão geral', 42, 122, 25, 'F3', PETROLEO);
  pdf.texto('do caixa', 178, 122, 25, 'F4', DOURADO_ESCURO);
  pdf.textoQuebrado(dados.filtrosTexto.length > 300 ? `${dados.filtrosTexto.slice(0, 297)}…` : dados.filtrosTexto, 42, 143, 720, 9, 'F1', MUTED, 12);

  const yKpi = 168;
  const wKpi = 142;
  const passoKpi = wKpi + 12;
  cartaoKpi(pdf, 42, yKpi, wKpi, 'Entradas no site', formatarBRL(r.entradasSite), r.valoresAnteriores > 0 ? `+ ${formatarBRL(r.valoresAnteriores)} anteriores p/ meta` : `${r.qtdEntradas} entrada(s)`, VERDE);
  cartaoKpi(pdf, 42 + passoKpi, yKpi, wKpi, 'Saídas', formatarBRL(r.saidas), `${r.qtdSaidas} saída(s) · ${r.qtdSaidasComComprovante} c/ comprovante`, VERMELHO);
  cartaoKpi(pdf, 42 + passoKpi * 2, yKpi, wKpi, 'Saldo', formatarBRL(r.saldo), r.saldo >= 0 ? 'Entradas menos saídas' : 'Atenção: saldo negativo', BRANCO, PETROLEO);
  cartaoKpi(pdf, 42 + passoKpi * 3, yKpi, wKpi, 'Lançamentos', String(r.qtd), `${r.qtdEntradas} entrada(s) · ${r.qtdSaidas} saída(s)`, PETROLEO);
  cartaoKpi(pdf, 42 + passoKpi * 4, yKpi, wKpi + 4, 'Ticket médio', formatarBRL(r.ticketMedioEntrada), 'Média por entrada no site', PETROLEO);

  graficoEvolucaoPdf(pdf, dados, 42, 272, 500, 278);
  barrasHorizontais(
    pdf,
    'Formas de pagamento',
    'Cada forma com sua cor; valores anteriores em laranja, sem forma definida.',
    r.porForma,
    558,
    272,
    242,
    278,
    5,
  );

  pdf.novaPagina();
  cabecalhoPdf(pdf, dados, 2);
  pdf.texto('Detalhes que ajudam', 42, 122, 25, 'F3', PETROLEO);
  pdf.texto('a decidir', 286, 122, 25, 'F4', DOURADO_ESCURO);
  pdf.textoQuebrado('Categoria mostra entradas e saídas com percentuais calculados em bases separadas.', 42, 143, 730, 9, 'F1', MUTED, 12);

  barrasHorizontais(pdf, 'Categorias', 'Entradas sobre o total de entradas; saídas sobre o total de saídas.', r.porCategoria, 42, 174, 758, 218, 6, true);
  tabelaResumoPdf(pdf, dados, 42, 410, 500);

  pdf.retangulo(558, 410, 242, 178, PETROLEO, DOURADO);
  pdf.texto('META DO PERÍODO', 578, 438, 7.5, 'F2', [0.851, 0.788, 0.655]);
  if (r.meta) {
    pdf.texto(`${Math.min(999, r.metaPercentual).toFixed(1)}%`, 578, 478, 34, 'F3', BRANCO);
    pdf.retangulo(578, 496, 202, 9, [0.18, 0.34, 0.36]);
    const larguraSiteMeta = 202 * Math.min(1, r.entradasSite / r.meta);
    const larguraAnterioresMeta = Math.min(202 - larguraSiteMeta, 202 * (r.valoresAnteriores / r.meta));
    if (larguraSiteMeta > 0) pdf.retangulo(578, 496, Math.max(3, larguraSiteMeta), 9, VERDE);
    if (larguraAnterioresMeta > 0) pdf.retangulo(578 + larguraSiteMeta, 496, larguraAnterioresMeta, 9, LARANJA);
    pdf.textoQuebrado(
      `${formatarBRL(r.entradasSite)} no site + ${formatarBRL(r.valoresAnteriores)} anteriores = ${formatarBRL(r.entradasConsideradas)}. ` +
      (r.metaAtingida
        ? `Meta de ${formatarBRL(r.meta)} atingida.`
        : `Faltam ${formatarBRL(r.metaRestante)} para a meta de ${formatarBRL(r.meta)}.`),
      578,
      528,
      202,
      9,
      'F1',
      [0.941, 0.898, 0.824],
      12,
    );
  } else {
    pdf.texto('Sem meta', 578, 478, 30, 'F3', BRANCO);
    pdf.textoQuebrado('Cadastre uma meta mensal ou anual para acompanhar o progresso aqui.', 578, 510, 202, 9, 'F1', [0.941, 0.898, 0.824], 12);
  }
  pdf.textoQuebrado('Melhor dia em entradas: ' + (r.melhorDia ? `${formatarData(r.melhorDia.data)} · ${formatarBRL(r.melhorDia.entradas)}` : 'sem entradas no período.'), 578, 570, 202, 8.5, 'F1', [0.941, 0.898, 0.824], 11);

  return pdf.finalizar();
}

// ---------- PDF administrativo montável (Área do Administrador) ----------
// Relatório formal, no padrão visual da casa, só com as seções escolhidas:
// Caixa, Entradas e saídas (detalhe), Boletos e Caixa físico.

import {
  ROTULO_STATUS,
  resumirBoletos,
  statusBoleto,
  type Boleto,
} from './boletos';
import { hojeBahia, rotuloForma } from './caixa';

export interface SecoesPdfAdministrador {
  caixa: boolean;
  entradasSaidas: boolean;
  boletos: boolean;
  caixaFisico: boolean;
}

export interface LinhaLancamentoPdf {
  data: string;
  descricao: string;
  categoria: string;
  forma: string;
  tipo: 'entrada' | 'saida';
  valor: number;
  autor: string;
}

export interface DadosPdfAdministrador {
  periodoTitulo: string;
  periodoInicio: string;
  periodoFim: string;
  geradoEm: Date;
  secoes: SecoesPdfAdministrador;
  resumo?: ResumoBI | null;
  lancamentos?: LinhaLancamentoPdf[];
  boletos?: Boleto[];
  /** true: lista todos os boletos; false: só vencimento/pagamento no período. */
  boletosTodos?: boolean;
  caixaFisico?: ResumoCaixaFisicoRelatorio | null;
}

const AMARELO_ESCURO: Cor = [0.706, 0.325, 0.035];
const CINZA_STATUS: Cor = [0.392, 0.455, 0.545];

function cortarTexto(texto: string, max: number): string {
  const limpo = texto.replace(/\s+/g, ' ').trim();
  return limpo.length > max ? `${limpo.slice(0, Math.max(1, max - 1))}…` : limpo;
}

export function gerarPdfAdministrador(dados: DadosPdfAdministrador): Blob {
  const pdf = new Pdf();
  const hoje = hojeBahia(dados.geradoEm);
  let pagina = 0;
  let y = 0;

  const cabecalho = () => {
    pagina += 1;
    pdf.novaPagina();
    pdf.retangulo(0, 0, pdf.largura, 82, PETROLEO);
    pdf.imagemLogo(30, 8, 238, 66);
    pdf.texto('RELATÓRIO ADMINISTRATIVO · ÍON ELECTRIC', 286, 58, 7.5, 'F2', [0.851, 0.788, 0.655]);
    pdf.texto(cortarTexto(dados.periodoTitulo, 42), 800, 35, 15, 'F3', BRANCO, 'direita');
    pdf.texto(`Gerado em ${formatarDataHora(dados.geradoEm.toISOString())}`, 800, 56, 8.5, 'F1', [0.851, 0.788, 0.655], 'direita');
    pdf.texto(`Página ${pagina}`, 800, 574, 8, 'F1', MUTED, 'direita');
    pdf.texto('Íon Electric · Materiais Elétricos, Hidráulicos e Ferramentas', 42, 574, 8, 'F1', MUTED);
    y = 116;
  };
  const garantir = (altura: number) => {
    if (y + altura > 548) cabecalho();
  };
  const tituloSecao = (numero: number, titulo: string, explicacao: string) => {
    garantir(124);
    pdf.texto(`${numero}. ${titulo}`, 42, y + 22, 21, 'F3', PETROLEO);
    pdf.linha(42, y + 32, 800, y + 32, DOURADO, 1.1);
    const usado = pdf.textoQuebrado(explicacao, 42, y + 48, 758, 8.6, 'F1', MUTED, 11);
    y += 52 + usado;
  };
  // Tabela formal paginada: cabeçalho petróleo, linhas alternadas, totais.
  const tabela = (
    cabecalhos: string[],
    larguras: number[],
    linhas: { celulas: string[]; cor?: Cor; negrito?: boolean }[],
    alinhamentos: ('esquerda' | 'centro' | 'direita')[],
  ) => {
    const x0 = 42;
    const desenharCabecalho = () => {
      garantir(30);
      pdf.retangulo(x0, y, 758, 22, PETROLEO);
      let x = x0;
      cabecalhos.forEach((h, i) => {
        const ax = alinhamentos[i] === 'direita' ? x + larguras[i] - 14 : alinhamentos[i] === 'centro' ? x + larguras[i] / 2 : x + 8;
        pdf.texto(h.toUpperCase(), ax, y + 15, 6.8, 'F2', BRANCO, alinhamentos[i]);
        x += larguras[i];
      });
      y += 22;
    };
    desenharCabecalho();
    if (!linhas.length) {
      garantir(24);
      pdf.retangulo(x0, y, 758, 24, BRANCO, [0.894, 0.843, 0.749]);
      pdf.texto('Sem registros neste recorte.', x0 + 10, y + 16, 9, 'F1', MUTED);
      y += 32;
      return;
    }
    linhas.forEach((linha, indice) => {
      if (y + 21 > 548) {
        cabecalho();
        desenharCabecalho();
      }
      const fundo = linha.negrito ? BEGE : indice % 2 === 1 ? [0.976, 0.953, 0.894] as Cor : BRANCO;
      pdf.retangulo(x0, y, 758, 21, fundo, [0.925, 0.882, 0.788], 0.4);
      let x = x0;
      linha.celulas.forEach((celula, i) => {
        const ax = alinhamentos[i] === 'direita' ? x + larguras[i] - 14 : alinhamentos[i] === 'centro' ? x + larguras[i] / 2 : x + 8;
        pdf.texto(celula, ax, y + 14.5, 8.6, linha.negrito ? 'F2' : 'F1', linha.cor ?? TEXTO, alinhamentos[i]);
        x += larguras[i];
      });
      y += 21;
    });
    y += 10;
  };

  const incluidas: string[] = [];
  if (dados.secoes.caixa) incluidas.push('Caixa');
  if (dados.secoes.entradasSaidas) incluidas.push('Entradas e saídas');
  if (dados.secoes.boletos) incluidas.push('Boletos');
  if (dados.secoes.caixaFisico) incluidas.push('Caixa físico');

  // Capa/resumo formal
  cabecalho();
  pdf.texto('Relatório administrativo', 42, y + 30, 30, 'F3', PETROLEO);
  pdf.textoQuebrado(
    `Íon Electric · Caixa da Loja. Período de ${formatarData(dados.periodoInicio)} a ${formatarData(dados.periodoFim)} (${dados.periodoTitulo}). ` +
    `Seções incluídas: ${incluidas.join(', ') || 'nenhuma'}. Documento gerado pelo sistema da loja para conferência administrativa e contábil.`,
    42, y + 56, 758, 10, 'F1', MUTED, 14,
  );
  y += 104;

  const r = dados.resumo ?? null;
  const boletosLista = (dados.boletos ?? []).filter((b) => dados.boletosTodos !== false
    || (b.vencimento >= dados.periodoInicio && b.vencimento <= dados.periodoFim)
    || (b.pago_em !== null && b.pago_em >= dados.periodoInicio && b.pago_em <= dados.periodoFim));
  const resumoB = resumirBoletos(boletosLista, hoje);

  const linhasResumo: { celulas: string[]; negrito?: boolean }[] = [];
  if (dados.secoes.caixa && r) {
    linhasResumo.push(
      { celulas: ['Entradas no site', formatarBRL(r.entradasSite), `${r.qtdEntradas} entrada(s)`] },
      ...(r.valoresAnteriores > 0
        ? [{ celulas: ['Valores anteriores (fora do site)', formatarBRL(r.valoresAnteriores), 'Entram só na meta'] }]
        : []),
      { celulas: ['Saídas', formatarBRL(r.saidas), `${r.qtdSaidas} saída(s) · ${r.qtdSaidasComComprovante} com comprovante`] },
      { celulas: ['Saldo do período', formatarBRL(r.saldo), r.saldo >= 0 ? 'Entradas menos saídas' : 'Saiu mais do que entrou'], negrito: true },
    );
  }
  if (dados.secoes.boletos) {
    linhasResumo.push(
      { celulas: ['Boletos já pagos', formatarBRL(resumoB.totalPago), `${resumoB.qtdPaga} boleto(s)`] },
      { celulas: ['Boletos a pagar', formatarBRL(resumoB.totalAPagar), `${resumoB.qtdAPagar} em aberto · ${formatarBRL(resumoB.totalAtrasado)} atrasado`], negrito: true },
    );
  }
  if (dados.secoes.caixaFisico && dados.caixaFisico) {
    linhasResumo.push({
      celulas: ['Caixa físico (gaveta agora)', formatarBRL(dados.caixaFisico.total), 'Valor à parte, fora do saldo do período'],
    });
  }
  if (linhasResumo.length) {
    pdf.texto('Resumo executivo', 42, y + 18, 17, 'F3', PETROLEO);
    y += 30;
    tabela(['Indicador', 'Valor', 'Observação'], [330, 170, 258], linhasResumo, ['esquerda', 'direita', 'esquerda']);
  }

  let numero = 0;

  if (dados.secoes.caixa) {
    numero += 1;
    tituloSecao(numero, 'Caixa', 'Entradas, saídas e saldo dos lançamentos do período, com a participação de cada forma de pagamento e categoria.');
    if (r) {
      const wKpi = 182;
      garantir(100);
      cartaoKpi(pdf, 42, y, wKpi, 'Entradas no site', formatarBRL(r.entradasSite), `${r.qtdEntradas} entrada(s)`, VERDE);
      cartaoKpi(pdf, 42 + (wKpi + 10), y, wKpi, 'Saídas', formatarBRL(r.saidas), `${r.qtdSaidas} saída(s)`, VERMELHO);
      cartaoKpi(pdf, 42 + (wKpi + 10) * 2, y, wKpi, 'Saldo', formatarBRL(r.saldo), 'Entradas menos saídas', BRANCO, PETROLEO);
      cartaoKpi(pdf, 42 + (wKpi + 10) * 3, y, wKpi - 8, 'Ticket médio', formatarBRL(r.ticketMedioEntrada), 'Média por entrada', PETROLEO);
      y += 102;
      pdf.texto('Por forma de pagamento', 42, y + 16, 14, 'F3', PETROLEO);
      y += 26;
      tabela(
        ['Forma', 'Entradas', 'Saídas', 'Saldo', 'Lançamentos'],
        [220, 150, 150, 150, 88],
        r.porForma.filter((g) => g.qtd > 0 || g.entradas > 0).map((g) => ({
          celulas: [cortarTexto(g.rotulo, 34), formatarBRL(g.entradas), formatarBRL(g.saidas), formatarBRL(g.saldo), String(g.qtd)],
        })),
        ['esquerda', 'direita', 'direita', 'direita', 'centro'],
      );
      pdf.texto('Por categoria', 42, y + 16, 14, 'F3', PETROLEO);
      y += 26;
      tabela(
        ['Categoria', 'Entradas', 'Saídas', 'Saldo', 'Lançamentos'],
        [220, 150, 150, 150, 88],
        r.porCategoria.map((g) => ({
          celulas: [cortarTexto(g.rotulo, 34), formatarBRL(g.entradas), formatarBRL(g.saidas), formatarBRL(g.saldo), String(g.qtd)],
        })),
        ['esquerda', 'direita', 'direita', 'direita', 'centro'],
      );
      if (r.meta) {
        garantir(30);
        pdf.textoQuebrado(
          `Meta do período: ${formatarBRL(r.meta)} · total p/ meta ${formatarBRL(r.entradasConsideradas)} (${r.metaPercentual.toFixed(1).replace('.', ',')}%) · ` +
          (r.metaAtingida ? 'meta atingida.' : `faltam ${formatarBRL(r.metaRestante)}.`),
          42, y + 12, 758, 9.5, 'F2', PETROLEO, 13,
        );
        y += 30;
      }
    } else {
      garantir(24);
      pdf.texto('Sem dados de caixa neste período.', 42, y + 14, 9.5, 'F1', MUTED);
      y += 28;
    }
  }

  if (dados.secoes.entradasSaidas) {
    numero += 1;
    const lancamentos = [...(dados.lancamentos ?? [])].sort((a, b) => a.data.localeCompare(b.data));
    const totalEntradas = lancamentos.filter((l) => l.tipo === 'entrada').reduce((s, l) => s + l.valor, 0);
    const totalSaidas = lancamentos.filter((l) => l.tipo === 'saida').reduce((s, l) => s + l.valor, 0);
    tituloSecao(
      numero,
      'Entradas e saídas',
      `Detalhe de ${lancamentos.length} lançamento(s) do período, em ordem de data, para conferência com a contabilidade.`,
    );
    tabela(
      ['Data', 'Descrição', 'Categoria', 'Forma', 'Tipo', 'Valor'],
      [82, 262, 140, 92, 72, 110],
      [
        ...lancamentos.map((l) => ({
          celulas: [
            formatarData(l.data),
            cortarTexto(l.descricao || '—', 46),
            cortarTexto(l.categoria, 24),
            rotuloForma(l.forma),
            l.tipo === 'entrada' ? 'Entrada' : 'Saída',
            `${l.tipo === 'entrada' ? '+' : '-'} ${formatarBRL(l.valor)}`,
          ],
          cor: l.tipo === 'entrada' ? VERDE : VERMELHO,
        })),
        { celulas: ['', 'Total de entradas', '', '', '', formatarBRL(totalEntradas)], negrito: true },
        { celulas: ['', 'Total de saídas', '', '', '', formatarBRL(totalSaidas)], negrito: true },
        { celulas: ['', 'Saldo (entradas - saídas)', '', '', '', formatarBRL(totalEntradas - totalSaidas)], negrito: true },
      ],
      ['centro', 'esquerda', 'esquerda', 'centro', 'centro', 'direita'],
    );
  }

  if (dados.secoes.boletos) {
    numero += 1;
    tituloSecao(
      numero,
      'Boletos',
      dados.boletosTodos === false
        ? 'Boletos com vencimento ou pagamento dentro do período, com fornecedor, categoria, vencimento e situação.'
        : 'Todos os boletos cadastrados, com fornecedor, categoria, vencimento e situação na data de geração.',
    );
    const corStatus = (b: Boleto): Cor => {
      const s = statusBoleto(b, hoje);
      return s === 'atrasado' ? VERMELHO : s === 'vencendo' ? AMARELO_ESCURO : s === 'pago' ? CINZA_STATUS : VERDE;
    };
    tabela(
      ['Boleto', 'Fornecedor', 'Categoria', 'Vencimento', 'Situação', 'Valor'],
      [190, 170, 130, 92, 86, 90],
      [
        ...boletosLista.map((b) => ({
          celulas: [
            cortarTexto(
              `${b.material || b.nome}${b.parcela_total ? ` (${b.parcela_numero}/${b.parcela_total})` : ''}`,
              32,
            ),
            cortarTexto(b.fornecedor || '—', 28),
            cortarTexto(b.categoria || '—', 20),
            formatarData(b.vencimento),
            b.pago_em ? `Pago ${formatarData(b.pago_em).slice(0, 5)}` : ROTULO_STATUS[statusBoleto(b, hoje)],
            formatarBRL(b.valor),
          ],
          cor: corStatus(b),
        })),
        { celulas: ['Total já pago', '', '', '', `${resumoB.qtdPaga} boleto(s)`, formatarBRL(resumoB.totalPago)], negrito: true },
        { celulas: ['Total a pagar', '', '', '', `${resumoB.qtdAPagar} em aberto`, formatarBRL(resumoB.totalAPagar)], negrito: true },
        ...(resumoB.qtdAtrasada > 0
          ? [{ celulas: ['Do qual atrasado', '', '', '', `${resumoB.qtdAtrasada} boleto(s)`, formatarBRL(resumoB.totalAtrasado)], negrito: true }]
          : []),
      ],
      ['esquerda', 'esquerda', 'esquerda', 'centro', 'centro', 'direita'],
    );
  }

  if (dados.secoes.caixaFisico) {
    numero += 1;
    tituloSecao(numero, 'Caixa físico', 'Dinheiro físico na gaveta no momento da geração, denominação por denominação. Valor à parte do saldo do período.');
    const cf = dados.caixaFisico;
    if (cf) {
      tabela(
        ['Denominação', 'Tipo', 'Quantidade', 'Subtotal'],
        [300, 150, 140, 168],
        [
          ...cf.itens.filter((i) => i.quantidade > 0).map((i) => ({
            celulas: [i.rotulo, i.tipo === 'nota' ? 'Nota' : 'Moeda', String(i.quantidade), formatarBRL(i.subtotal)],
          })),
          { celulas: ['Total em notas', '', '', formatarBRL(cf.totalNotas)], negrito: true },
          { celulas: ['Total em moedas', '', '', formatarBRL(cf.totalMoedas)], negrito: true },
          { celulas: ['Total na gaveta', '', '', formatarBRL(cf.total)], negrito: true },
        ],
        ['esquerda', 'centro', 'centro', 'direita'],
      );
      garantir(24);
      pdf.textoQuebrado(
        cf.ultimoAjusteEm
          ? `Última contagem: ${formatarDataHora(cf.ultimoAjusteEm)}${cf.ultimoAjustePor ? ` · ${cf.ultimoAjustePor}` : ''}.`
          : 'Ainda sem contagem de abertura registrada.',
        42, y + 10, 758, 8.6, 'F1', MUTED, 11,
      );
      y += 24;
    } else {
      garantir(24);
      pdf.texto('Não foi possível ler o caixa físico agora.', 42, y + 14, 9.5, 'F1', MUTED);
      y += 28;
    }
  }

  garantir(36);
  pdf.linha(42, y + 8, 800, y + 8, DOURADO, 0.8);
  pdf.textoQuebrado(
    'Documento gerado automaticamente pelo sistema Caixa da Loja da Íon Electric. Confira os valores com os lançamentos e comprovantes antes de usar para fins contábeis ou fiscais.',
    42, y + 24, 758, 8, 'F4', MUTED, 10,
  );

  return pdf.finalizar();
}
