/**
 * ============================================================================
 * GERAÇÃO DE PDF — BOLETIM DE MEDIÇÃO (jsPDF)
 * ============================================================================
 *
 * Replica o layout EXATO do frontend (pdf-medicao.ts) no servidor,
 * acrescentando QR Code de validação nas assinaturas.
 *
 * Dependências: jspdf, jspdf-autotable, qrcode
 * ============================================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as QRCode from 'qrcode';
import { textoPeriodoBoletim } from '../contratos/competencia-boletim.util';

// ---- Helpers (idênticos ao frontend) ----

/** Corta em 2 casas sem arredondar. +1e-6 centavo neutraliza ruído IEEE 754 (ex.: 1115.8499999999995). */
function truncarMoedaReais2Casas(v: number): number {
  const x = Number(v);
  if (!Number.isFinite(x)) return 0;
  return (x < 0 ? -1 : 1) * Math.floor(Math.abs(x) * 100 + 1e-6) / 100;
}

function produtoQuantidadeValorUnitarioCentavos(quantidade: number, valorUnitario: number): number {
  const qC = Math.round((Number(quantidade) || 0) * 100);
  const vuC = Math.round((Number(valorUnitario) || 0) * 100);
  return Math.floor((qC * vuC) / 100);
}

function centavosParaReaisTrunc2(centavos: number): number {
  return Number((centavos / 100).toFixed(2));
}

function diasFiscaisNoPeriodoPorValor(itens: any[] | undefined): number | null {
  const mensais = (itens || []).filter(
    (item: any) =>
      String(item?.unidade || '').trim().toUpperCase() === 'MENSAL',
  );
  if (mensais.length === 0) return null;

  let valorPeriodoCent = 0;
  let valorTotalCent = 0;
  for (const item of mensais) {
    const valorUnitario = Number(item.valor_unitario) || 0;
    valorPeriodoCent +=
      item.valor_no_periodo !== undefined && item.valor_no_periodo !== null
        ? Math.round(truncarMoedaReais2Casas(Number(item.valor_no_periodo)) * 100)
        : produtoQuantidadeValorUnitarioCentavos(
            item.quantidade_no_periodo,
            valorUnitario,
          );
    valorTotalCent +=
      item.valor_total_item !== undefined && item.valor_total_item !== null
        ? Math.round(truncarMoedaReais2Casas(Number(item.valor_total_item)) * 100)
        : produtoQuantidadeValorUnitarioCentavos(
            item.quantidade_total_contrato,
            valorUnitario,
          );
  }

  if (valorTotalCent <= 0) return null;
  return Math.min(
    360,
    Math.max(0, Math.round((valorPeriodoCent / valorTotalCent) * 360)),
  );
}

/** EXECUÇÃO FINANCEIRA: 2 casas; trunc (sem arredondar). */
function fmtExecFinanceira(v: number): string {
  const truncado = truncarMoedaReais2Casas(v);
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(truncado);
}

function fmtMoedaPdf(v: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(v) || 0);
}

function fmtData(d: string): string {
  if (!d) return '-';
  const p = d.split('T')[0].split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function fmtCnpj(cnpj: string): string {
  if (!cnpj) return '-';
  const c = cnpj.replace(/\D/g, '');
  if (c.length !== 14) return cnpj;
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}

function textoSeguro(valor: unknown, fallback = '-'): string {
  if (valor === null || valor === undefined) return fallback;
  const texto = String(valor);
  return texto.trim() ? texto : fallback;
}

function textoItensEtapa(etapa: any): string {
  const itensCadastrados = Array.isArray(etapa?.itens)
    ? etapa.itens.filter((item: any) => String(item?.descricao || '').trim())
    : [];
  if (itensCadastrados.length > 0) {
    return itensCadastrados
      .map((item: any) => {
        const partes = [
          item.descricao,
          item.quantidade ? `${Number(item.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 4 })} ${item.unidade || ''}`.trim() : '',
          item.valor_unitario ? `V.Unit ${fmtMoedaPdf(item.valor_unitario)}` : '',
          item.valor_total ? `Total ${fmtMoedaPdf(item.valor_total)}` : '',
          item.marca ? `Marca ${item.marca}` : '',
          item.modelo ? `Modelo ${item.modelo}` : '',
        ].filter(Boolean);
        return `- ${partes.join(' - ')}`;
      })
      .join('\n');
  }
  const itens = Array.isArray(etapa?.itens_detalhados)
    ? etapa.itens_detalhados.filter((item: any) => String(item || '').trim())
    : [];
  if (itens.length > 0) {
    return itens.map((item: any) => `- ${String(item).trim()}`).join('\n');
  }
  const texto = String(etapa?.detalhamento || '').replace(/\r\n/g, '\n');
  const linhas = texto
    .split('\n')
    .map((linha) => linha.trim())
    .filter(Boolean);
  const indiceDetalhamento = linhas.findIndex((linha) =>
    /^detalhamento\s*:/i.test(linha),
  );
  const linhasItens =
    indiceDetalhamento >= 0 ? linhas.slice(indiceDetalhamento + 1) : linhas;
  const extraidos = linhasItens
    .filter((linha) => /^[-•]/.test(linha))
    .map((linha) => linha.replace(/^[-•]\s*/, '').trim())
    .filter(Boolean);
  return extraidos.map((item) => `- ${item}`).join('\n');
}

function descricaoComItensEtapa(etapa: any): string {
  const itens = textoItensEtapa(etapa);
  return itens ? `${etapa.descricao}\nItens da etapa:\n${itens}` : etapa.descricao;
}

/** Diferença em dias usando ANO COMERCIAL (360 dias = 12 meses x 30 dias).
 *  Regra: dia 31 (e fev 29/28) = dia 30 no calendário comercial.
 *  Clip em dia2 ANTES de subtrair — garante 20/03→31/03 = 11, não 12. */
function diaFimComercialUtc(ano: number, mes: number, dia: number): number {
  const ultimoDiaDoMes = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return dia === ultimoDiaDoMes ? 30 : Math.min(dia, 30);
}

function diasEntreDatasComercial(data1: string, data2: string, _dataFimContrato?: string): number {
  const d1 = new Date(data1);
  const d2 = new Date(data2);

  const ano1 = d1.getUTCFullYear();
  const mes1 = d1.getUTCMonth();
  const dia1 = d1.getUTCDate();

  const ano2 = d2.getUTCFullYear();
  const mes2 = d2.getUTCMonth();
  const dia2 = d2.getUTCDate();

  // No calendário comercial o mês tem sempre 30 dias: clipa dia2 a 30
  const dia2Com = diaFimComercialUtc(ano2, mes2, dia2);

  let dias = 0;

  if (ano1 === ano2 && mes1 === mes2) {
    dias = dia2Com - dia1 + 1;
  } else {
    const diasPrimeiroMes = Math.min(30 - dia1 + 1, 30);

    let mesesCompletos = 0;
    if (ano2 > ano1 || mes2 > mes1 + 1) {
      mesesCompletos = (ano2 - ano1) * 12 + (mes2 - mes1 - 1);
    }

    dias = diasPrimeiroMes + (mesesCompletos * 30) + dia2Com;
  }

  return Math.max(0, Math.min(dias, 360));
}

/** Formata dias como "X mês/meses [e Y dia/dias]" */
function fmtTempo(dias: number): string {
  if (dias <= 0) return '0 dias';
  const m = Math.floor(dias / 30);
  const d = dias % 30;
  const pM = m === 1 ? '1 mês' : m > 1 ? `${m} meses` : '';
  const pD = d === 1 ? '1 dia' : d > 1 ? `${d} dias` : '';
  if (pM && pD) return `${pM} e ${pD}`;
  return pM || pD || '0 dias';
}

/** Formata quantidade com unidade (ex: 100 h, 50 un, 1 mês) */
function fmtQuantidade(valor: number, unidade: string): string {
  const u = (unidade || 'UN').toUpperCase();
  const suf = u === 'HORA' || u === 'H' ? ' h'
    : u === 'METROS' || u === 'M' ? ' m'
    : u === 'LITROS' || u === 'L' ? ' l'
    : u === 'MENSAL' ? (valor === 1 ? ' mês' : ' meses')
    : u === 'UN' || u === 'UNIDADE' ? ' un'
    : ` ${(unidade || 'un').toLowerCase()}`;
  return `${Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 4 })}${suf}`;
}

/** Colunas EXECUÇÃO FISCAL (por quantidade): no máx. 2 decimais */
function fmtQuantidadeExecucaoFiscal(valor: number, unidade: string): string {
  const u = (unidade || 'UN').toUpperCase();
  const suf = u === 'HORA' || u === 'H' ? ' h'
    : u === 'METROS' || u === 'M' ? ' m'
    : u === 'LITROS' || u === 'L' ? ' l'
    : u === 'MENSAL' ? (valor === 1 ? ' mês' : ' meses')
    : u === 'UN' || u === 'UNIDADE' ? ' un'
    : ` ${(unidade || 'un').toLowerCase()}`;
  return `${Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}${suf}`;
}

/** Deriva "FEVEREIRO/2026" a partir de uma data ISO */
function derivarCompetencia(periodoInicio: string): string {
  if (!periodoInicio) return '';
  const d = new Date(periodoInicio + 'T00:00:00');
  const meses = ['JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO',
                 'JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
  return `${meses[d.getMonth()]}/${d.getFullYear()}`;
}

// ---- Quadro de Assinaturas (idêntico ao frontend + QR Code) ----

/** Declaração do signatário dentro da caixa: tamanho da fonte (pt) e entrelinha (mm). */
const DECLARACAO_FONTE = 6.8;

/** Termo do fiscal e do engenheiro: dão ciência e atestam para pagamento. */
export const DECLARACAO_CIENCIA =
  'Declaro ciência da execução dos serviços descritos neste documento e atesto o seu recebimento para fins de pagamento.';
const DECLARACAO_ENTRELINHA = 3.2;

/** Exportada também para o boletim de obra modelo 2 (mesmo quadro, mesmas regras). */
export function desenharQuadroAssinaturas(
  doc: jsPDF,
  y: number,
  mX: number,
  W: number,
  assinaturas: Array<{
    titulo: string;
    cor: [number, number, number];
    nome: string;
    identificacao: string;
    cargo: string;
    dataHora: string;
    pendente: boolean;
    codigoValidacao?: string;
    /** Linha extra sob a identificação (ex.: portaria ou contrato de designação). */
    complemento?: string;
    /** Termo que o signatário declara ao assinar (impresso dentro da caixa). */
    declaracao?: string;
  }>,
  urlValidacao?: string,
  qrDataUrl?: string,
): number {
  const contentW = W - 2 * mX;
  let dy = 0;

  // ── Linha separadora ────────────────────────────────────────────────────────
  doc.setDrawColor(107, 114, 128);
  doc.setLineWidth(0.6);
  doc.line(mX, y + dy, W - mX, y + dy);
  dy += 3.5;

  // ── Título do quadro ──────────────────────────────────────────────────
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(30, 64, 175);
  doc.text('QUADRO DE ASSINATURAS ELETRÔNICAS', W / 2, y + dy, { align: 'center' });
  dy += 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  doc.setTextColor(55, 65, 81);
  doc.text(
    'Este documento foi assinado eletronicamente em conformidade com a Lei nº 14.063/2020.',
    W / 2, y + dy, { align: 'center' },
  );
  dy += 4.5;

  // ── Caixas por assinante: até 3 lado a lado; com 4 ou mais (ex.: dois
  // fiscais), linhas de 2 caixas ─────────────────────────────────────────────
  const porLinha = assinaturas.length <= 3 ? Math.max(1, assinaturas.length) : 2;
  for (let inicioLinha = 0; inicioLinha < Math.max(1, assinaturas.length); inicioLinha += porLinha) {
  const assinantesArr = assinaturas.slice(inicioLinha, inicioLinha + porLinha);
  const nBoxes = porLinha;
  const gapBox = nBoxes >= 3 ? 3 : 4;
  const boxW = (contentW - gapBox * (nBoxes - 1)) / nBoxes;

  let maxBoxH = 0;
  const boxesInfo: { x: number; boxH: number }[] = [];

  for (let i = 0; i < assinantesArr.length; i++) {
    const a = assinantesArr[i];
    const bx = mX + i * (boxW + gapBox);

    let boxH: number;
    if (a.pendente) {
      boxH = 18;
    } else {
      const linhasNome = doc.splitTextToSize(a.nome, boxW - 5);
      const numLinhasNome = Math.min(linhasNome.length, 2);
      doc.setFontSize(DECLARACAO_FONTE);
      const linhasDeclaracao = a.declaracao
        ? doc.splitTextToSize(a.declaracao, boxW - 6)
        : [];
      boxH = 5 + 3.5
        + numLinhasNome * 3.1
        + (a.cargo ? 2.8 : 0)
        + (a.identificacao ? 2.8 : 0)
        + (a.complemento ? 2.8 : 0)
        + (a.dataHora ? 2.8 : 0)   // data/hora (omitida quando vazia)
        + 2.8   // assinatura válida
        + (linhasDeclaracao.length ? 1.5 + linhasDeclaracao.length * DECLARACAO_ENTRELINHA : 0)
        + 2.5;  // padding inferior
    }
    maxBoxH = Math.max(maxBoxH, boxH);
    boxesInfo.push({ x: bx, boxH });

    // Fundo + borda
    doc.setFillColor(249, 250, 251);
    doc.setDrawColor(a.cor[0], a.cor[1], a.cor[2]);
    doc.setLineWidth(0.4);
    doc.rect(bx, y + dy, boxW, boxH, 'FD');

    // Header colorido
    doc.setFillColor(a.cor[0], a.cor[1], a.cor[2]);
    doc.rect(bx, y + dy, boxW, 5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.5);
    doc.setTextColor(255, 255, 255);
    doc.text(a.titulo, bx + boxW / 2, y + dy + 3.4, { align: 'center' });

    if (a.pendente) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(6);
      doc.setTextColor(156, 163, 175);
      doc.text('Pendente de assinatura', bx + boxW / 2, y + dy + 11.5, { align: 'center' });
    } else {
      let ly = y + dy + 8.5;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(17, 24, 39);
      const linhasNome = doc.splitTextToSize(a.nome, boxW - 5);
      doc.text(linhasNome.slice(0, 2), bx + 3, ly);
      ly += linhasNome.slice(0, 2).length * 3.1;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.8);
      doc.setTextColor(55, 65, 81);
      if (a.cargo) { doc.text(a.cargo, bx + 3, ly); ly += 2.8; }
      if (a.identificacao) { doc.text(a.identificacao, bx + 3, ly); ly += 2.8; }
      if (a.complemento) { doc.text(a.complemento, bx + 3, ly); ly += 2.8; }
      if (a.dataHora) { doc.text(`Data/Hora: ${a.dataHora}`, bx + 3, ly); ly += 2.8; }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.5);
      doc.setTextColor(22, 163, 74);
      doc.text('✓  Assinatura eletrônica válida', bx + 3, ly);
      ly += 2.8;

      // Termo declarado por quem assina — o que o fornecedor/fiscal atesta ao
      // aplicar a assinatura eletrônica neste boletim.
      if (a.declaracao) {
        ly += 1.5;
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(DECLARACAO_FONTE);
        doc.setTextColor(55, 65, 81);
        const linhas = doc.splitTextToSize(a.declaracao, boxW - 6);
        doc.text(linhas, bx + 3, ly, { lineHeightFactor: DECLARACAO_ENTRELINHA / (DECLARACAO_FONTE * 0.3528) });
      }
    }
  }
  dy += maxBoxH + 3;
  }

  // ── Rodapé: URL de verificação + código + QR Code ─────────────────────────
  doc.setDrawColor(156, 163, 175);
  doc.setLineWidth(0.4);
  doc.line(mX, y + dy, W - mX, y + dy);
  dy += 3;

  const baseUrl = urlValidacao || 'portaldcp.com.br/validar-documento';

  // Se temos QR Code, layout lado a lado (texto à esquerda, QR à direita)
  const qrSize = 22; // mm
  const textAreaW = qrDataUrl ? contentW - qrSize - 4 : contentW;
  const textStartDy = dy;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(17, 24, 39);
  doc.text('VERIFICAR AUTENTICIDADE:', mX, y + dy);
  dy += 3.2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.8);
  doc.setTextColor(55, 65, 81);
  doc.text(`Acesse: ${baseUrl}`, mX, y + dy);
  dy += 3.2;

  // Códigos dos assinantes
  const codigosValidos = assinaturas.filter(a => !a.pendente && a.codigoValidacao);
  if (codigosValidos.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.1);
    doc.setTextColor(37, 99, 235);
    for (const a of codigosValidos) {
      doc.text(`Código (${a.titulo.split('—')[1]?.trim() || a.titulo}): ${a.codigoValidacao}`, mX, y + dy);
      dy += 3.2;
    }
  }

  // QR Code à direita
  if (qrDataUrl) {
    const qrX = W - mX - qrSize;
    const qrY = y + textStartDy - 1;
    try {
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
    } catch (_e) {
      // Se falhar, apenas ignora o QR
    }
    dy = Math.max(dy, textStartDy + qrSize + 1);
  }

  return dy;
}

/** Linha extra do fiscal: contrato que o designou ou a portaria de designação. */
export function complementoFiscal(a: any): string {
  if (!a) return '';
  if (a.contrato_designacao) return `Contrato: ${a.contrato_designacao}`;
  if (a.portaria) return `Portaria: ${a.portaria}`;
  return '';
}

// ---- Função principal ----

export async function gerarBoletimMedicaoPdf(
  dados: any,
  codigoValidacaoRaw?: string,
  urlValidacaoBase?: string,
): Promise<Buffer> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const mX = 7;
  let y = 8;

  // Formata valor monetário respeitando a flag arredondar_calculo do contrato.
  // Quando true (padrão): arredonda para 2 casas. Quando false: trunca.
  const ar = dados.arredondar_calculo ?? true;
  const fmtAr = (v: number): string => {
    const x = Number(v);
    const val = ar
      ? Math.round(x * 100) / 100
      : truncarMoedaReais2Casas(x);
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(val);
  };

  const competencia = dados.competencia || derivarCompetencia(dados.periodo_inicio);

  // Gerar QR Code se temos código de validação
  let qrDataUrl: string | undefined;
  const validacaoUrl = urlValidacaoBase || dados.url_validacao || '';
  if (validacaoUrl && codigoValidacaoRaw) {
    try {
      const urlCompleta = `${validacaoUrl}/${codigoValidacaoRaw}`;
      qrDataUrl = await QRCode.toDataURL(urlCompleta, { width: 200, margin: 1 });
    } catch (_e) {
      // ignora erro de QR
    }
  }

  // =========================================================
  // CABEÇALHO
  // =========================================================
  const hCab = 20;
  doc.setFillColor(22, 60, 100);
  doc.rect(mX, y, W - 2 * mX, hCab, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('BOLETIM DE MEDIÇÃO', W / 2, y + 6, { align: 'center' });
  doc.setFontSize(7.5);
  doc.text('RELATÓRIO DE ATIVIDADES / MEDIÇÃO DE EXECUÇÃO DE SERVIÇOS PRESTADOS', W / 2, y + 12, { align: 'center' });
  doc.setFontSize(8);
  doc.text(`Nº ${String(dados.numero_medicao).padStart(3, '0')}`, W / 2, y + 18, { align: 'center' });
  y += hCab + 5;

  // =========================================================
  // INFORMAÇÕES DO CONTRATO
  // =========================================================
  const contratoNumero = textoSeguro(dados.numero_contrato ?? dados.contrato_numero).trim();
  const tipoInstrumento = textoSeguro(
    dados.tipo_instrumento ?? dados.contrato_tipo,
    'CONTRATO',
  ).toUpperCase();
  const rotuloInstrumento =
    tipoInstrumento === 'ATA_REGISTRO_PRECO'
      ? 'ATA REGISTRO DE PREÇO'
      : 'CONTRATO';
  const rotuloInstrumentoTitulo =
    tipoInstrumento === 'ATA_REGISTRO_PRECO'
      ? 'Ata Registro de Preço'
      : 'Contrato';
  const infoX2 = mX + (rotuloInstrumento === 'CONTRATO' ? 22 : 45);
  const textoPretoPdf: [number, number, number] = [0, 0, 0];
  const textoCorpoTabelaPdf = {
    textColor: textoPretoPdf,
    fontStyle: 'bold' as const,
  };
  const usarRotuloLote =
    textoSeguro((dados as any).contrato_id) === '167a043f-3788-40ba-9c7e-9ef4faaa6a2c';
  const rotuloItemContrato = usarRotuloLote ? 'LOTE' : 'Nº';
  const rotuloItemExecucao = usarRotuloLote ? 'LOTE' : 'ITEM\nNº';
  doc.setTextColor(0, 0, 0);
  doc.setFontSize(8);

  const linhaInfo = (label: string, valor: string) => {
    doc.setFont('helvetica', 'bold');
    doc.text(`${label}:`, mX, y);
    doc.setFont('helvetica', 'bold');
    doc.text(textoSeguro(valor), infoX2, y);
    y += 5;
  };

  linhaInfo('ÓRGÃO', textoSeguro(dados.orgao_nome));
  linhaInfo(
    rotuloInstrumento,
    textoSeguro(dados.numero_contrato ?? dados.contrato_numero),
  );

  // Objeto pode ser longo — quebrar em até 3 linhas
  doc.setFont('helvetica', 'bold');
  doc.text('OBJETO:', mX, y);
  doc.setFont('helvetica', 'bold');
  const linhasObj = doc.splitTextToSize(textoSeguro(dados.objeto_contrato ?? dados.contrato_objeto), W - mX - infoX2 - 2);
  doc.text(linhasObj, infoX2, y);
  y += linhasObj.length * 4.5 + 1;

  linhaInfo('FORNECEDOR', `${textoSeguro(dados.fornecedor_nome)}  —  CNPJ: ${fmtCnpj(dados.fornecedor_cnpj)}`);

  // Período + NF na mesma linha
  doc.setFont('helvetica', 'bold');
  doc.text('PERÍODO:', mX, y);
  doc.setFont('helvetica', 'bold');
  // Com a opção do contrato ligada, o campo Período sai como mês (AGOSTO/2026),
  // derivado do período da medição — ver competencia-boletim.util.
  const textoPeriodo = textoSeguro(
    dados.periodo_texto ||
      textoPeriodoBoletim(
        !!dados.boletim_periodo_competencia,
        dados.periodo_inicio,
        dados.periodo_fim,
        dados.competencia,
        (d) => fmtData(d as any),
      ),
  );
  doc.text(textoPeriodo, infoX2, y);
  const nfX = W / 2;
  doc.setFont('helvetica', 'bold');
  doc.text('Nº NF:', nfX, y);
  doc.setFont('helvetica', 'bold');
  doc.text(dados.nota_fiscal_numero ? textoSeguro(dados.nota_fiscal_numero) : '-', nfX + 12, y);
  y += 5;

  // Data de emissão = override corrigido (boletim_data_emissao) ou, por padrão, a data
  // em que o FORNECEDOR assinou (quadro de assinaturas). '-' se ainda não assinado.
  // O rótulo é mais largo que o infoX2 padrão; posiciona o valor após a largura do rótulo + 2mm.
  const dataEmissaoBoletim = dados.boletim_data_emissao
    ? fmtData(String(dados.boletim_data_emissao).slice(0, 10))
    : (textoSeguro(dados.assinatura_fornecedor?.data_hora).match(/\d{2}\/\d{2}\/\d{4}/) || ['-'])[0];
  doc.setFont('helvetica', 'bold');
  doc.text('DATA DE EMISSÃO:', mX, y);
  doc.text(dataEmissaoBoletim, mX + doc.getTextWidth('DATA DE EMISSÃO:') + 2, y);
  y += 5;

  // Valor Bruto (= valor da medição)
  linhaInfo('VALOR BRUTO', fmtAr(dados.valor_medido));

  // Competência
  if (competencia) {
    doc.setFont('helvetica', 'bold');
    doc.text('COMPETÊNCIA:', mX, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(22, 60, 100);
    doc.text(competencia, infoX2, y);
    doc.setTextColor(0, 0, 0);
    y += 5;
  }
  y += 3;

  // =========================================================
  // DISCRIMINAÇÃO DAS DESPESAS
  // =========================================================
  if (dados.discriminacoes && dados.discriminacoes.length > 0) {
    doc.setFillColor(22, 60, 100);
    doc.rect(mX, y, W - 2 * mX, 6, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('DISCRIMINAÇÃO DAS DESPESAS', W / 2, y + 4, { align: 'center' });
    y += 6;
    doc.setTextColor(0, 0, 0);

    const totalDisc = dados.discriminacoes.reduce((s: number, d: any) => s + d.valor, 0);
    const totalDiscPerc = dados.discriminacoes.reduce(
      (s: number, d: any) => s + Number(d.percentual || 0),
      0,
    );

    autoTable(doc, {
      startY: y,
      head: [[
        { content: 'Item', styles: { halign: 'center' as const, fontStyle: 'bold' as const } },
        { content: 'Discriminação', styles: { fontStyle: 'bold' as const } },
        { content: 'Valor R$', styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
        { content: '%', styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
      ]],
      body: [
        ...dados.discriminacoes.map((d: any) => [
          { content: d.numero, styles: { halign: 'center' as const } },
          d.descricao,
          { content: fmtAr(d.valor), styles: { halign: 'right' as const } },
          { content: `${Number(d.percentual || 0).toFixed(2)}%`, styles: { halign: 'right' as const } },
        ]),
        [
          { content: 'TOTAL', colSpan: 2, styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [230, 230, 230] as [number,number,number] } },
          { content: fmtAr(totalDisc), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [230, 230, 230] as [number,number,number] } },
          { content: `${totalDiscPerc.toFixed(2)}%`, styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [230, 230, 230] as [number,number,number] } },
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 1.5, lineWidth: 0.2, lineColor: [200, 200, 200] as [number,number,number], ...textoCorpoTabelaPdf },
      headStyles: { fillColor: [22, 60, 100] as [number,number,number], textColor: [255, 255, 255] as [number,number,number] },
      columnStyles: { 0: { cellWidth: 12 }, 2: { cellWidth: 30 }, 3: { cellWidth: 18 } },
      margin: { left: mX, right: mX },
    });
    y = (doc as any).lastAutoTable.finalY + 4;

    const fornecedorCnpj = String(dados.fornecedor_cnpj || '').replace(/\D/g, '');
    const observacaoDmnewsFevereiro =
      contratoNumero === '002/2026' && fornecedorCnpj === '13772522000153'
        ? 'Não houve sustentação de software no mês de fevereiro de 2026.'
        : '';

    if (observacaoDmnewsFevereiro) {
      const linhasObs = doc.splitTextToSize(observacaoDmnewsFevereiro, W - 2 * mX - 8);
      const hObs = Math.max(12, linhasObs.length * 4 + 8);
      if (y + hObs > H - 30) {
        doc.addPage();
        y = 12;
      }
      doc.setDrawColor(190, 190, 190);
      doc.setFillColor(245, 248, 252);
      doc.rect(mX, y, W - 2 * mX, hObs, 'FD');
      doc.setTextColor(22, 60, 100);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.text('OBSERVAÇÃO', mX + 4, y + 4.5);
      doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.text(linhasObs, mX + 4, y + 9);
      y += hObs + 4;
    }
  }

  // =========================================================
  // ITENS CONTRATADOS (planilha completa)
  // =========================================================
  if (dados.itens_contratados && dados.itens_contratados.length > 0) {
    doc.setFillColor(22, 60, 100);
    doc.rect(mX, y, W - 2 * mX, 6, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(
      dados.teto_contratual != null
        ? 'ITENS DA ORDEM DE SERVIÇO MEDIDA'
        : 'ITENS CONTRATADOS',
      W / 2,
      y + 4,
      { align: 'center' },
    );
    y += 6;
    doc.setTextColor(0, 0, 0);

    const totalItens = dados.itens_contratados.reduce((s: number, ic: any) => s + ic.valor_total, 0);
    const exibirColunasFrequencia = dados.itens_contratados.some(
      (ic: any) => !!ic.frequencia_exibicao && ic.frequencia_exibicao !== '—'
    );
    // Todos mensais: o valor por frequência é o valor mensal
    const rotuloValorFrequencia = dados.itens_contratados
      .filter((ic: any) => !!ic.frequencia_exibicao && ic.frequencia_exibicao !== '—')
      .every((ic: any) => ic.frequencia_exibicao === 'Mensal')
      ? 'Vl. Mensal'
      : 'Vl./freq.';
    const fmtNExecIc = (ic: any) =>
      ic.numero_execucoes != null && ic.numero_execucoes !== undefined ? String(ic.numero_execucoes) : '—';
    // Item por verba (R$ 1,00 por unidade, ex.: peças): quantidade e valor
    // unitário não dizem nada — o boletim mostra só o valor total
    const ehVerbaIc = (ic: any) => Math.round(Number(ic.valor_unitario) * 100) === 100;
    const vlFreqIc = (ic: any) => {
      const vpf = Number(ic.valor_por_frequencia);
      if (Number.isFinite(vpf) && vpf > 0) return fmtAr(vpf);
      return fmtAr(Number(ic.quantidade) * Number(ic.valor_unitario));
    };

    autoTable(doc, {
      startY: y,
      head: [[
        { content: rotuloItemContrato, styles: { halign: 'center' as const, fontStyle: 'bold' as const } },
        { content: 'Descrição', styles: { fontStyle: 'bold' as const } },
        { content: 'Unidade', styles: { halign: 'center' as const, fontStyle: 'bold' as const } },
        ...(exibirColunasFrequencia
          ? [{ content: 'Freq.', styles: { halign: 'center' as const, fontStyle: 'bold' as const } }]
          : []),
        { content: 'Qtd.', styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
        { content: 'Vl. Unit.', styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
        ...(exibirColunasFrequencia
          ? [{ content: 'Nº exec.', styles: { halign: 'right' as const, fontStyle: 'bold' as const } }]
          : []),
        ...(exibirColunasFrequencia
          ? [{ content: rotuloValorFrequencia, styles: { halign: 'right' as const, fontStyle: 'bold' as const } }]
          : []),
        { content: 'Vl. Total', styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
      ]],
      body: [
        ...dados.itens_contratados.map((ic: any) => [
          { content: ic.numero, styles: { halign: 'center' as const } },
          ic.descricao,
          { content: ic.unidade_exibicao || ic.unidade, styles: { halign: 'center' as const, fontSize: 5.5 } },
          ...(exibirColunasFrequencia
            ? [{ content: ic.frequencia_exibicao ?? '—', styles: { halign: 'center' as const, fontSize: 5.5 } }]
            : []),
          { content: ehVerbaIc(ic) ? '-' : Number(ic.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 4 }), styles: { halign: 'right' as const } },
          { content: ehVerbaIc(ic) ? '-' : fmtAr(ic.valor_unitario), styles: { halign: 'right' as const } },
          ...(exibirColunasFrequencia
            ? [{ content: fmtNExecIc(ic), styles: { halign: 'right' as const } }]
            : []),
          ...(exibirColunasFrequencia
            ? [{ content: vlFreqIc(ic), styles: { halign: 'right' as const } }]
            : []),
          { content: fmtAr(ic.valor_total), styles: { halign: 'right' as const } },
        ]),
        [
          { content: dados.teto_contratual != null ? 'TOTAL DA OS MEDIDA' : 'TOTAL', colSpan: exibirColunasFrequencia ? 8 : 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [230, 230, 230] as [number,number,number] } },
          { content: fmtAr(totalItens), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [230, 230, 230] as [number,number,number] } },
        ],
        ...(dados.teto_contratual != null
          ? [[
              { content: tipoInstrumento === 'ATA_REGISTRO_PRECO' ? 'VALOR GLOBAL DA ATA (TETO)' : 'VALOR GLOBAL DO CONTRATO (TETO)', colSpan: exibirColunasFrequencia ? 8 : 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [255, 235, 200] as [number, number, number] } },
              { content: fmtAr(dados.teto_contratual), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [255, 235, 200] as [number, number, number] } },
            ]]
          : []),
      ],
      theme: 'grid',
      styles: { fontSize: 6, cellPadding: 0.9, lineWidth: 0.2, lineColor: [200, 200, 200] as [number,number,number], overflow: 'linebreak' as const, ...textoCorpoTabelaPdf },
      headStyles: { fillColor: [22, 60, 100] as [number,number,number], textColor: [255, 255, 255] as [number,number,number] },
      columnStyles: {
        0: { cellWidth: 8 },
        ...(exibirColunasFrequencia
          ? {
              1: { cellWidth: 62 },
              2: { cellWidth: 22 },
              3: { cellWidth: 16 },
              4: { cellWidth: 16 },
              5: { cellWidth: 18 },
              6: { cellWidth: 12 },
              7: { cellWidth: 20 },
              8: { cellWidth: 22 },
            }
          : {
              1: { cellWidth: 82 },
              2: { cellWidth: 26 },
              3: { cellWidth: 24 },
              4: { cellWidth: 26 },
              5: { cellWidth: 30 },
            }),
      },
      margin: { left: mX, right: mX },
    });
    y = (doc as any).lastAutoTable.finalY + 4;
  }

  // =========================================================
  // ETAPAS DO CRONOGRAMA (planilha completa)
  // =========================================================
  if (dados.etapas_contratadas && dados.etapas_contratadas.length > 0) {
    doc.setFillColor(22, 60, 100);
    doc.rect(mX, y, W - 2 * mX, 6, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('ETAPAS DO CRONOGRAMA', W / 2, y + 4, { align: 'center' });
    y += 6;
    doc.setTextColor(0, 0, 0);

    const totalEtapasContratadas = dados.etapas_contratadas.reduce(
      (s: number, etapa: any) => s + Number(etapa.valor_previsto || 0),
      0,
    );
    const totalPercentualEtapas = dados.etapas_contratadas.reduce(
      (s: number, etapa: any) => s + Number(etapa.percentual_fisico || 0),
      0,
    );

    autoTable(doc, {
      startY: y,
      head: [[
        { content: 'Nº', styles: { halign: 'center' as const, fontStyle: 'bold' as const } },
        { content: 'Descrição', styles: { fontStyle: 'bold' as const } },
        { content: '% Físico', styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
        { content: 'Vl. Previsto', styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
      ]],
      body: [
        ...dados.etapas_contratadas.map((etapa: any) => [
          { content: etapa.numero, styles: { halign: 'center' as const } },
          {
            content: descricaoComItensEtapa(etapa),
            styles: { fontSize: textoItensEtapa(etapa) ? 5.3 : 6 },
          },
          {
            content: `${Number(etapa.percentual_fisico || 0).toLocaleString('pt-BR', {
              minimumFractionDigits: 1,
              maximumFractionDigits: 2,
            })}%`,
            styles: { halign: 'right' as const },
          },
          { content: fmtAr(etapa.valor_previsto || 0), styles: { halign: 'right' as const } },
        ]),
        [
          { content: 'TOTAL', colSpan: 2, styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [230, 230, 230] as [number,number,number] } },
          {
            content: `${totalPercentualEtapas.toLocaleString('pt-BR', {
              minimumFractionDigits: 1,
              maximumFractionDigits: 2,
            })}%`,
            styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [230, 230, 230] as [number,number,number] },
          },
          { content: fmtAr(totalEtapasContratadas), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fillColor: [230, 230, 230] as [number,number,number] } },
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 5.8, cellPadding: 0.9, lineWidth: 0.2, lineColor: [200, 200, 200] as [number,number,number], overflow: 'linebreak' as const, ...textoCorpoTabelaPdf },
      headStyles: { fillColor: [22, 60, 100] as [number,number,number], textColor: [255, 255, 255] as [number,number,number] },
      columnStyles: {
        0: { cellWidth: 8 },
        1: { cellWidth: 136 },
        2: { cellWidth: 20 },
        3: { cellWidth: 34 },
      },
      margin: { left: mX, right: mX },
    });
    y = (doc as any).lastAutoTable.finalY + 4;
  }

  // =========================================================
  // EXECUÇÃO FISCAL / FINANCEIRA (item_cronograma)
  // =========================================================
  if (dados.itens && dados.itens.length > 0) {
    doc.setFillColor(22, 60, 100);
    doc.rect(mX, y, W - 2 * mX, 6, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('EXECUÇÃO FISCAL / FINANCEIRA', W / 2, y + 4, { align: 'center' });
    y += 6;
    doc.setTextColor(0, 0, 0);

    const fCor: [number,number,number]    = [0, 70, 140];
    const fCorSub: [number,number,number] = [60, 120, 185];
    const fCor2: [number,number,number]    = [0, 110, 55];
    const fCor2Sub: [number,number,number] = [50, 150, 85];

    const head: any[] = [
      [
        { content: rotuloItemExecucao, rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const, fontStyle: 'bold' as const, fontSize: 6 } },
        { content: 'DESCRIÇÃO', rowSpan: 2, styles: { halign: 'left' as const, valign: 'middle' as const, fontStyle: 'bold' as const, fontSize: 6 } },
        { content: 'EXECUÇÃO FISCAL', colSpan: 3, styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6, fillColor: fCor, textColor: [255, 255, 255] as [number,number,number] } },
        { content: 'EXECUÇÃO FINANCEIRA', colSpan: 3, styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6, fillColor: fCor2, textColor: [255, 255, 255] as [number,number,number] } },
      ],
      [
        { content: 'NO PERÍODO', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.5, fillColor: fCorSub, textColor: [255, 255, 255] as [number,number,number] } },
        { content: 'ATÉ O PERÍODO', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.5, fillColor: fCorSub, textColor: [255, 255, 255] as [number,number,number] } },
        { content: 'A EXECUTAR', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.5, fillColor: fCorSub, textColor: [255, 255, 255] as [number,number,number] } },
        { content: 'NO PERÍODO', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.5, fillColor: fCor2Sub, textColor: [255, 255, 255] as [number,number,number] } },
        { content: 'ATÉ O PERÍODO', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.5, fillColor: fCor2Sub, textColor: [255, 255, 255] as [number,number,number] } },
        { content: 'A EXECUTAR', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.5, fillColor: fCor2Sub, textColor: [255, 255, 255] as [number,number,number] } },
      ],
    ];

    const porQuantidade = !!(dados as any).execucao_fiscal_por_quantidade;

    let txtFiscalNoPeriodo: string, txtFiscalAtePeriodo: string, txtFiscalAExecutar: string;
    if (porQuantidade) {
      txtFiscalNoPeriodo = txtFiscalAtePeriodo = txtFiscalAExecutar = '';
    } else {
      const diasPeriodoPorValor = diasFiscaisNoPeriodoPorValor(dados.itens);
      const diasPeriodo = diasPeriodoPorValor !== null
        ? Math.max(1, diasPeriodoPorValor)
        : Math.max(1, diasEntreDatasComercial(dados.periodo_inicio, dados.periodo_fim, dados.data_vigencia_fim));
      txtFiscalNoPeriodo = fmtTempo(diasPeriodo);
      if (dados.execucao_fiscal) {
        txtFiscalAtePeriodo = fmtTempo(dados.execucao_fiscal.dias_executados);
        txtFiscalAExecutar = fmtTempo(dados.execucao_fiscal.dias_restantes);
      } else if (dados.data_vigencia_inicio && dados.data_vigencia_fim) {
        const diasAte = Math.max(0, diasEntreDatasComercial(dados.data_vigencia_inicio, dados.periodo_fim, dados.data_vigencia_fim));
        txtFiscalAtePeriodo = fmtTempo(diasAte);
        txtFiscalAExecutar = fmtTempo(Math.max(0, 360 - diasAte));
      } else {
        txtFiscalAtePeriodo = txtFiscalAExecutar = '-';
      }
    }

    let totalNoCent = 0;
    let totalAteCent = 0;
    let totalAExecCent = 0;

    const body: any[][] = dados.itens.map((item: any) => {
      const vu = Number(item.valor_unitario) || 0;
      const cNo =
        item.valor_no_periodo !== undefined && item.valor_no_periodo !== null
          ? Math.round(
              truncarMoedaReais2Casas(Number(item.valor_no_periodo)) * 100,
            )
          : produtoQuantidadeValorUnitarioCentavos(
              item.quantidade_no_periodo,
              vu,
            );
      const cAcum =
        item.valor_acumulado_anterior !== undefined && item.valor_acumulado_anterior !== null
          ? Math.round(truncarMoedaReais2Casas(Number(item.valor_acumulado_anterior)) * 100)
          : produtoQuantidadeValorUnitarioCentavos(item.quantidade_acumulada_aprovada, vu);
      const cAte = cNo + cAcum;
      const cTotal =
        item.valor_total_item !== undefined && item.valor_total_item !== null
          ? Math.round(truncarMoedaReais2Casas(Number(item.valor_total_item)) * 100)
          : produtoQuantidadeValorUnitarioCentavos(item.quantidade_total_contrato, vu);
      const cAExec =
        item.valor_a_executar !== undefined && item.valor_a_executar !== null
          ? Math.round(truncarMoedaReais2Casas(Number(item.valor_a_executar)) * 100)
          : Math.max(0, cTotal - cAte);

      const vlrNoPeriodo = centavosParaReaisTrunc2(cNo);
      const vlrAtePeriodo = centavosParaReaisTrunc2(cAte);
      const vlrAExecutar = centavosParaReaisTrunc2(cAExec);

      totalNoCent += cNo;
      totalAteCent += cAte;
      totalAExecCent += cAExec;

      const un = item.unidade || 'UNIDADE';
      // Item por verba (R$ 1,00 por unidade, ex.: peças): a quantidade é o próprio
      // valor em reais — sai só o número, sem "peca"
      const qtdFiscal = (v: number) =>
        Math.round(vu * 100) === 100
          ? Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : fmtQuantidadeExecucaoFiscal(v, un);
      const fiscalNo = porQuantidade ? qtdFiscal(item.quantidade_no_periodo) : txtFiscalNoPeriodo;
      const fiscalAte = porQuantidade ? qtdFiscal(item.quantidade_ate_periodo ?? (item.quantidade_acumulada_aprovada + item.quantidade_no_periodo)) : txtFiscalAtePeriodo;
      const fiscalExec = porQuantidade ? qtdFiscal(item.quantidade_a_executar ?? Math.max(0, item.quantidade_total_contrato - (item.quantidade_ate_periodo ?? item.quantidade_acumulada_aprovada + item.quantidade_no_periodo))) : txtFiscalAExecutar;

      // Item recorrente (unidades/mês × meses): cada coluna fiscal com meses em cima e unidades embaixo
      const rec = item.recorrente?.texto_colunas;
      return [
        { content: item.numero, styles: { halign: 'center' as const, fontSize: 6 } },
        { content: item.descricao, styles: { fontSize: 6 } },
        { content: rec?.no_periodo ?? fiscalNo, styles: { halign: 'center' as const, fontSize: 6 } },
        { content: rec?.ate_periodo ?? fiscalAte, styles: { halign: 'center' as const, fontSize: 6 } },
        { content: rec?.a_executar ?? fiscalExec, styles: { halign: 'center' as const, fontSize: 6 } },
        { content: fmtExecFinanceira(vlrNoPeriodo), styles: { halign: 'right' as const, fontSize: 6 } },
        { content: fmtExecFinanceira(vlrAtePeriodo), styles: { halign: 'right' as const, fontSize: 6 } },
        { content: fmtExecFinanceira(vlrAExecutar), styles: { halign: 'right' as const, fontSize: 6 } },
      ];
    });

    const temItensExibidos = Array.isArray(dados.itens) && dados.itens.length > 0;
    const totalNoPeriodoExibicao = temItensExibidos
      ? centavosParaReaisTrunc2(totalNoCent)
      : dados.valor_medido ?? dados.execucao_financeira_totais?.no_periodo ?? centavosParaReaisTrunc2(totalNoCent);
    const totalAtePeriodoExibicao = temItensExibidos
      ? centavosParaReaisTrunc2(totalAteCent)
      : dados.execucao_financeira_totais?.ate_periodo ?? centavosParaReaisTrunc2(totalAteCent);
    const totalAExecutarExibicao = temItensExibidos
      ? centavosParaReaisTrunc2(totalAExecCent)
      : dados.execucao_financeira_totais?.a_executar ?? centavosParaReaisTrunc2(totalAExecCent);

    body.push([
      { content: 'TOTAL', colSpan: 5, styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.5, fillColor: [230, 230, 230] as [number,number,number] } },
      { content: fmtExecFinanceira(totalNoPeriodoExibicao), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.5, fillColor: [230, 230, 230] as [number,number,number] } },
      { content: fmtExecFinanceira(totalAtePeriodoExibicao), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.5, fillColor: [230, 230, 230] as [number,number,number] } },
      { content: fmtExecFinanceira(totalAExecutarExibicao), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.5, fillColor: [230, 230, 230] as [number,number,number] } },
    ]);

    autoTable(doc, {
      startY: y,
      head,
      body,
      theme: 'grid',
      styles: { fontSize: 5.8, cellPadding: 1.1, lineWidth: 0.2, lineColor: [190, 190, 190] as [number,number,number], overflow: 'linebreak' as const, ...textoCorpoTabelaPdf },
      headStyles: { fillColor: [22, 60, 100] as [number,number,number], textColor: [255, 255, 255] as [number,number,number] },
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 66 },
        2: { cellWidth: 19 },
        3: { cellWidth: 19 },
        4: { cellWidth: 18 },
        5: { cellWidth: 19 },
        6: { cellWidth: 23 },
        7: { cellWidth: 22 },
      },
      margin: { left: mX, right: mX },
    });
    y = (doc as any).lastAutoTable.finalY + 4;
  }

  // Observações automáticas (ex.: unidade não entregue no mês) — ficam no histórico
  const observacoesBoletim: string[] = Array.isArray((dados as any).observacoes_boletim)
    ? (dados as any).observacoes_boletim.filter((t: unknown) => typeof t === 'string' && t)
    : [];
  if (observacoesBoletim.length > 0) {
    const linhasObs = doc.splitTextToSize(observacoesBoletim.map((t) => `• ${t}`).join('\n'), W - 2 * mX - 8);
    const hObs = Math.max(12, linhasObs.length * 3.6 + 9);
    if (y + hObs > H - 30) {
      doc.addPage();
      y = 12;
    }
    doc.setDrawColor(190, 190, 190);
    doc.setFillColor(245, 248, 252);
    doc.rect(mX, y, W - 2 * mX, hObs, 'FD');
    doc.setTextColor(22, 60, 100);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text('OBSERVAÇÃO', mX + 4, y + 4.5);
    doc.setTextColor(0, 0, 0);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(linhasObs, mX + 4, y + 9);
    y += hObs + 4;
  }

  // =========================================================
  // ETAPAS DE OBRA
  // =========================================================
  if (dados.etapas && dados.etapas.length > 0) {
    doc.setFillColor(22, 60, 100);
    doc.rect(mX, y, W - 2 * mX, 6, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('EVOLUCAO FISICA / FINANCEIRA - ETAPAS', W / 2, y + 4, { align: 'center' });
    y += 6;
    doc.setTextColor(0, 0, 0);

    const fmtPct = (valor: number) =>
      `${Number(valor || 0).toLocaleString('pt-BR', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 2,
      })}%`;
    const etapaHeadFisica: [number, number, number] = [0, 70, 140];
    const etapaHeadFisicaSub: [number, number, number] = [60, 120, 185];
    const etapaHeadFinanceira: [number, number, number] = [0, 110, 55];
    const etapaHeadFinanceiraSub: [number, number, number] = [50, 150, 85];
    const totalEtapasPeriodo = dados.etapas.reduce(
      (s: number, e: any) => s + Number(e.valor_medido || 0),
      0,
    );
    const totalEtapasAte = dados.etapas.reduce(
      (s: number, e: any) =>
        s + Number(e.valor_ate_periodo || e.valor_medido || 0),
      0,
    );
    const totalEtapasAExecutar = dados.etapas.reduce(
      (s: number, e: any) => s + Number(e.valor_a_executar || 0),
      0,
    );
    const totalPercentualEtapasGlobal = dados.etapas.reduce(
      (s: number, e: any) => s + Number(e.percentual_fisico || 0),
      0,
    );
    // Avanço físico GLOBAL ponderado = soma de (peso da etapa × % executado)
    const globalPonderado = (campo: string) =>
      dados.etapas.reduce(
        (s: number, e: any) =>
          s + (Number(e.percentual_fisico || 0) * Number(e[campo] || 0)) / 100,
        0,
      );
    const totalGlobalAnt = globalPonderado('percentual_executado_anterior');
    const totalGlobalPer = globalPonderado('percentual_executado_atual');
    const totalGlobalAcum = globalPonderado('percentual_executado_acumulado');
    const totalGlobalSaldo = globalPonderado('percentual_a_executar');
    const totalFinAnterior = dados.etapas.reduce(
      (s: number, e: any) => s + Number(e.valor_acumulado_anterior || 0),
      0,
    );

    autoTable(doc, {
      startY: y,
      head: [
        [
          { content: 'ITEM\nNº', rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const, fontStyle: 'bold' as const, fontSize: 6 } },
          { content: 'DESCRICAO', rowSpan: 2, styles: { fontStyle: 'bold' as const, valign: 'middle' as const, fontSize: 6 } },
          { content: 'EVOLUCAO FISICA (%)', colSpan: 6, styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6, fillColor: etapaHeadFisica, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'EVOLUCAO FINANCEIRA', colSpan: 4, styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6, fillColor: etapaHeadFinanceira, textColor: [255, 255, 255] as [number, number, number] } },
        ],
        [
          { content: 'ANT.', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFisicaSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'PER.', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFisicaSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'ACUM.', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFisicaSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'SALDO', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFisicaSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: '% CONTR.', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFisicaSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'GLOB. ACUM.', styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFisicaSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'ANT.', styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFinanceiraSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'PER.', styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFinanceiraSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'ACUM.', styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFinanceiraSub, textColor: [255, 255, 255] as [number, number, number] } },
          { content: 'SALDO', styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 5.4, fillColor: etapaHeadFinanceiraSub, textColor: [255, 255, 255] as [number, number, number] } },
        ],
      ],
      body: [
        ...dados.etapas.map((e: any) => [
          { content: e.numero, styles: { halign: 'center' as const, fontSize: 5.8 } },
          {
            content: descricaoComItensEtapa(e),
            styles: { fontSize: textoItensEtapa(e) ? 5.3 : 6.2 },
          },
          { content: fmtPct(e.percentual_executado_anterior), styles: { halign: 'center' as const, fontSize: 5.8 } },
          { content: fmtPct(e.percentual_executado_atual), styles: { halign: 'center' as const, fontSize: 5.8 } },
          { content: fmtPct(e.percentual_executado_acumulado), styles: { halign: 'center' as const, fontSize: 5.8 } },
          { content: fmtPct(e.percentual_a_executar), styles: { halign: 'center' as const, fontSize: 5.8 } },
          { content: fmtPct(e.percentual_fisico), styles: { halign: 'center' as const, fontSize: 5.8 } },
          { content: fmtPct((Number(e.percentual_fisico || 0) * Number(e.percentual_executado_acumulado || 0)) / 100), styles: { halign: 'center' as const, fontSize: 5.8, fontStyle: 'bold' as const } },
          { content: fmtAr(e.valor_acumulado_anterior || 0), styles: { halign: 'right' as const, fontSize: 5.8 } },
          { content: fmtAr(e.valor_medido || 0), styles: { halign: 'right' as const, fontSize: 5.8 } },
          { content: fmtAr(e.valor_ate_periodo || e.valor_medido || 0), styles: { halign: 'right' as const, fontSize: 5.8 } },
          { content: fmtAr(e.valor_a_executar || 0), styles: { halign: 'right' as const, fontSize: 5.8 } },
        ]),
        [
          { content: 'TOTAL (ETAPAS DESTA MEDIÇÃO)', colSpan: 2, styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
          { content: fmtPct(totalGlobalAnt), styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
          { content: fmtPct(totalGlobalPer), styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [255, 235, 200] as [number, number, number] } },
          { content: fmtPct(totalGlobalAcum), styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
          { content: fmtPct(totalGlobalSaldo), styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
          { content: fmtPct(totalPercentualEtapasGlobal), styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
          { content: fmtPct(totalGlobalAcum), styles: { halign: 'center' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [255, 235, 200] as [number, number, number] } },
          { content: fmtAr(totalFinAnterior), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
          { content: fmtAr(totalEtapasPeriodo), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
          { content: fmtAr(totalEtapasAte), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
          { content: fmtAr(totalEtapasAExecutar), styles: { halign: 'right' as const, fontStyle: 'bold' as const, fontSize: 6.2, fillColor: [230, 230, 230] as [number, number, number] } },
        ],
      ],
      theme: 'grid',
      styles: { fontSize: 5.6, cellPadding: 1, overflow: 'linebreak' as const, ...textoCorpoTabelaPdf },
      headStyles: { fillColor: [22, 60, 100] as [number,number,number], textColor: [255, 255, 255] as [number,number,number] },
      columnStyles: {
        0: { cellWidth: 7 },
        1: { cellWidth: 38 },
        2: { cellWidth: 11 },
        3: { cellWidth: 11 },
        4: { cellWidth: 11 },
        5: { cellWidth: 11 },
        6: { cellWidth: 12 },
        7: { cellWidth: 13 },
        8: { cellWidth: 18 },
        9: { cellWidth: 18 },
        10: { cellWidth: 18 },
        11: { cellWidth: 18 },
      },
      margin: { left: mX, right: mX },
    });
    y = (doc as any).lastAutoTable.finalY + 3;

    // Nota explicativa: a tabela cobre apenas as etapas medidas neste período
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6);
    doc.setTextColor(90, 90, 90);
    const notaEtapas =
      dados.percentual_fisico_periodo != null &&
      dados.percentual_fisico_acumulado != null
        ? `* Os totais acima referem-se apenas às etapas medidas neste período. Avanço físico global da obra: ${fmtPct(Number(dados.percentual_fisico_periodo))} nesta medição e ${fmtPct(Number(dados.percentual_fisico_acumulado))} acumulado (todas as medições).`
        : '* Os totais acima referem-se apenas às etapas medidas neste período.';
    doc.text(notaEtapas, mX, y + 2, { maxWidth: W - 2 * mX });
    doc.setTextColor(0, 0, 0);
    y += 7;
  }

  // =========================================================
  // RESUMO — VALOR DA MEDIÇÃO
  // =========================================================
  if (y + 14 > H - 24) { doc.addPage(); y = 10; }

  doc.setFillColor(235, 245, 255);
  doc.setDrawColor(22, 60, 100);
  doc.setLineWidth(0.4);
  doc.rect(mX, y, W - 2 * mX, 14, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(0, 0, 0);
  doc.text('VALOR DA MEDIÇÃO:', mX + 4, y + 5.5);
  doc.setFontSize(13);
  doc.setTextColor(22, 60, 100);
  doc.text(fmtAr(dados.valor_medido), mX + 4, y + 12);
  if (dados.saldo_teto != null && dados.teto_contratual != null) {
    // Publicidade: o número que rege o contrato é o saldo do teto
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(0, 0, 0);
    doc.text('SALDO DO TETO CONTRATUAL:', W - mX - 4, y + 5.5, { align: 'right' });
    doc.setFontSize(10);
    doc.setTextColor(22, 60, 100);
    doc.text(
      `${fmtAr(dados.saldo_teto)}  (teto ${fmtAr(dados.teto_contratual)})`,
      W - mX - 4,
      y + 12,
      { align: 'right' },
    );
  } else if (dados.etapas && dados.etapas.length > 0) {
    const pesoVezes = (campo: string) =>
      dados.etapas.reduce(
        (s: number, e: any) =>
          s + (Number(e.percentual_fisico || 0) * Number(e[campo] || 0)) / 100,
        0,
      );
    const pctPeriodo =
      dados.percentual_fisico_periodo != null
        ? Number(dados.percentual_fisico_periodo)
        : pesoVezes('percentual_executado_atual');
    const pctAcum =
      dados.percentual_fisico_acumulado != null
        ? Number(dados.percentual_fisico_acumulado)
        : pesoVezes('percentual_executado_acumulado');
    const fmtP = (v: number) =>
      `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(0, 0, 0);
    doc.text('AVANÇO FÍSICO:', W - mX - 4, y + 5.5, { align: 'right' });
    doc.setFontSize(10);
    doc.setTextColor(22, 60, 100);
    doc.text(
      `nesta medição ${fmtP(pctPeriodo)}  |  acumulado ${fmtP(pctAcum)}`,
      W - mX - 4,
      y + 12,
      { align: 'right' },
    );
  }
  y += 16;

  // =========================================================
  // ASSINATURAS (estilo OS/OF — Lei 14.063/2020)
  // =========================================================
  if (y + 52 > H - 8) { doc.addPage(); y = 10; }

  const aForn = dados.assinatura_fornecedor;
  const aFisc = dados.assinatura_fiscal;
  const aEng = dados.assinatura_engenheiro;

  const assinaturasArr = [
    {
      titulo: 'FORNECEDOR',
      cor: [22, 60, 100] as [number, number, number],
      nome: aForn?.nome || '',
      identificacao: aForn ? `CNPJ: ${fmtCnpj(aForn.cnpj)}` : '',
      cargo: aForn?.cargo || '',
      dataHora: aForn?.data_hora || '',
      pendente: !aForn,
      codigoValidacao: aForn?.codigo_validacao,
      declaracao:
        'Declaro para os devidos fins de direito a veracidade das informações constantes neste documento.',
    },
    ...(aEng
      ? [{
          titulo: 'ENGENHEIRO RESPONSÁVEL TÉCNICO',
          cor: [124, 58, 173] as [number, number, number],
          nome: aEng?.nome || '',
          identificacao: aEng?.cpf ? `CPF: ${aEng.cpf}` : '',
          cargo: aEng?.crea ? `CREA: ${aEng.crea}` : (aEng?.cargo || ''),
          dataHora: '', // assinatura do engenheiro exibida sem data/hora
          pendente: !aEng,
          codigoValidacao: aEng?.codigo_validacao,
          declaracao: DECLARACAO_CIENCIA,
        }]
      : []),
    // Fiscais juntos, lado a lado: o primeiro que assinou e os demais
    {
      titulo: 'FISCAL DE CONTRATO',
      cor: [0, 100, 50] as [number, number, number],
      nome: aFisc?.nome || '',
      identificacao: [
        aFisc?.cpf ? `CPF: ${aFisc.cpf}` : '',
        aFisc?.matricula ? `Matrícula: ${aFisc.matricula}` : '',
        aFisc?.crea ? `CREA: ${aFisc.crea}` : '',
      ]
        .filter(Boolean)
        .join('   '),
      complemento: complementoFiscal(aFisc),
      cargo: aFisc?.cargo || '',
      dataHora: aFisc?.data_hora || '',
      pendente: !aFisc,
      codigoValidacao: aFisc?.codigo_validacao,
      declaracao: DECLARACAO_CIENCIA,
    },
    ...((dados.assinaturas_fiscais_adicionais || []) as any[]).map((f: any) => ({
      titulo: 'FISCAL DE CONTRATO',
      cor: [0, 100, 50] as [number, number, number],
      nome: f.nome || '',
      identificacao: [
        f.cpf ? `CPF: ${f.cpf}` : '',
        f.matricula ? `Matrícula: ${f.matricula}` : '',
        f.crea ? `CREA: ${f.crea}` : '',
      ].filter(Boolean).join('   '),
      complemento: complementoFiscal(f),
      cargo: f.cargo || '',
      dataHora: f.data_hora || '',
      pendente: false,
      codigoValidacao: f.codigo_validacao,
      declaracao: DECLARACAO_CIENCIA,
    })),
  ];

  const altQuadro = desenharQuadroAssinaturas(doc, y, mX, W, assinaturasArr, dados.url_validacao, qrDataUrl);
  y += altQuadro + 4;

  // =========================================================
  // PÁGINA EXCLUSIVA DE ASSINATURAS
  // =========================================================
  doc.addPage('a4', 'portrait');
  let yPA = 20;
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(22, 60, 100);
  doc.text(
    `BOLETIM DE MEDIÇÃO Nº ${String(dados.numero_medicao).padStart(3, '0')}`,
    W / 2, yPA, { align: 'center' },
  );
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(55, 65, 81);
  if (dados.orgao_nome) doc.text(dados.orgao_nome, W / 2, yPA + 6, { align: 'center' });
  doc.text(`${rotuloInstrumentoTitulo}: ${textoSeguro(dados.numero_contrato ?? dados.contrato_numero)}`, W / 2, yPA + 11, { align: 'center' });
  yPA += 20;
  desenharQuadroAssinaturas(doc, yPA, mX, W, assinaturasArr, dados.url_validacao, qrDataUrl);

  // =========================================================
  // RODAPÉ em todas as páginas
  // =========================================================
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(5.5);
    doc.setTextColor(160, 160, 160);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Portal DCP  |  Boletim de Medição Nº ${dados.numero_medicao}  |  ${rotuloInstrumentoTitulo}: ${textoSeguro(dados.numero_contrato ?? dados.contrato_numero)}  |  Competência: ${competencia}  |  Página ${i}/${pages}`,
      W / 2, H - 5, { align: 'center' },
    );
  }

  // Retornar como Buffer
  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer);
}
