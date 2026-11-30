import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ContratacaoPncp } from './pncp-consulta.client';
import type { ItemPncp, ResultadoPncp } from './mapa-pncp';

const moeda = (v: unknown) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dia = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');

/**
 * Extrato da contratação como estava no PNCP no momento da importação. Vai
 * para os autos: registra de onde vieram os dados e o que o PNCP dizia
 * (objeto, itens, vencedores e valores) — e garante ao menos uma peça.
 */
export function gerarExtratoPncpPdf(dados: {
  orgao: string;
  contratacao: ContratacaoPncp;
  itens: ItemPncp[];
  vencedores: Map<number, ResultadoPncp>;
  importadoPor: string;
  link: string;
}): Buffer {
  const { contratacao: c } = dados;
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const largura = pdf.internal.pageSize.getWidth() - 80;
  pdf.setFont('helvetica', 'bold').setFontSize(13).text('Extrato da contratação no PNCP', 40, 50);
  pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90);
  pdf.text(`${dados.orgao} · importado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} por ${dados.importadoPor}`, 40, 66);
  pdf.setTextColor(0).setFontSize(10);
  let y = 90;
  const linha = (rotulo: string, valor: string) => {
    pdf.setFont('helvetica', 'bold').text(`${rotulo}:`, 40, y);
    const partes = pdf.setFont('helvetica', 'normal').splitTextToSize(valor || '—', largura - 130);
    pdf.text(partes, 170, y);
    y += 14 * Math.max(1, partes.length);
  };
  linha('Nº de controle PNCP', c.numeroControlePNCP);
  linha('Modalidade', `${c.modalidadeNome ?? ''}${c.modoDisputaNome ? ` · ${c.modoDisputaNome}` : ''}`);
  linha('Nº da compra', `${c.numeroCompra ?? '—'}/${c.anoCompra}`);
  linha('Processo', String(c.processo ?? '—'));
  linha('Amparo legal', String(c.amparoLegal?.nome ?? '—'));
  linha('Situação no PNCP', String(c.situacaoCompraNome ?? '—'));
  linha('Publicação', dia(c.dataPublicacaoPncp));
  linha('Valor estimado', moeda(c.valorTotalEstimado));
  linha('Valor homologado', c.valorTotalHomologado ? moeda(c.valorTotalHomologado) : '—');
  linha('Objeto', String(c.objetoCompra ?? '—'));
  linha('Endereço no PNCP', dados.link);

  autoTable(pdf, {
    startY: y + 8,
    margin: { left: 40, right: 40 },
    styles: { fontSize: 8, cellPadding: 3 },
    headStyles: { fillColor: [30, 58, 138] },
    head: [['Item', 'Descrição', 'Qtd.', 'Un.', 'Estimado (un.)', 'Vencedor', 'Homologado (un.)']],
    body: dados.itens.map((i) => {
      const v = dados.vencedores.get(Number(i.numeroItem));
      return [
        String(i.numeroItem),
        String(i.descricao ?? '').slice(0, 300),
        String(i.quantidade ?? ''),
        String(i.unidadeMedida ?? ''),
        Number(i.valorUnitarioEstimado) > 0 ? moeda(i.valorUnitarioEstimado) : 'sigiloso',
        v ? `${v.nomeRazaoSocialFornecedor ?? ''} (${v.niFornecedor ?? ''})` : String(i.situacaoCompraItemNome ?? '—'),
        v ? moeda(v.valorUnitarioHomologado) : '—',
      ];
    }),
    columnStyles: { 0: { cellWidth: 28 }, 2: { cellWidth: 36, halign: 'right' }, 3: { cellWidth: 30 }, 4: { cellWidth: 62, halign: 'right' }, 6: { cellWidth: 66, halign: 'right' } },
  });
  return Buffer.from(pdf.output('arraybuffer'));
}
