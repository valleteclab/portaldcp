/**
 * Duplicidade com o que o órgão cadastrou À MÃO antes de importar do PNCP.
 * Comparação tolerante: o mesmo processo ou contrato costuma estar escrito de
 * jeitos diferentes ("034.1/2025" × "CONTRATO Nº 034.1.2025-INEX-PMI").
 * Funções puras.
 */

/** Só os grupos de dígitos, sem zeros à esquerda: "PA nº 034.1/2025-INEX" → ["34","1","2025"]. */
export function gruposDoNumero(texto: string | null | undefined): string[] {
  return (String(texto ?? '').match(/\d+/g) ?? []).map((g) => g.replace(/^0+(?=\d)/, ''));
}

const ehAno = (g: string, ano?: number | null) => !!ano && (g === String(ano) || g === String(ano).slice(2));

/**
 * Dois números são "o mesmo" quando os grupos de dígitos batem — aceitando que
 * um dos lados tenha o ano no fim e o outro não ("133" × "133/2026").
 * Sem dígito nenhum não há o que comparar.
 */
export function numerosBatem(a: string | null | undefined, b: string | null | undefined, ano?: number | null): boolean {
  const ga = gruposDoNumero(a);
  const gb = gruposDoNumero(b);
  if (!ga.length || !gb.length) return false;
  const igual = (x: string[], y: string[]) => x.length === y.length && x.every((g, i) => g === y[i]);
  if (igual(ga, gb)) return true;
  const semAno = (x: string[]) => (x.length > 1 && ehAno(x[x.length - 1], ano) ? x.slice(0, -1) : null);
  const sa = semAno(ga);
  const sb = semAno(gb);
  return (!!sa && igual(sa, gb)) || (!!sb && igual(ga, sb));
}

export interface ProcessoExistente {
  id: string;
  numero_processo: string;
  numero_edital: string | null;
  modalidade: string | null;
  numero_controle_pncp: string | null;
}

export interface Suspeita {
  id: string;
  numero: string;
  motivo: string;
}

/** Processo já cadastrado que parece ser a contratação do PNCP (ou null). */
export function processoParecido(
  pncp: { numeroControle: string; processo: string | null; numeroCompra: string | null; ano: number; modalidade: string | null },
  existentes: ProcessoExistente[],
): Suspeita | null {
  // Publicado no PNCP pelo próprio sistema: o número de controle é exato
  const exato = existentes.find((e) => e.numero_controle_pncp && e.numero_controle_pncp === pncp.numeroControle);
  if (exato) return { id: exato.id, numero: exato.numero_processo, motivo: 'É este mesmo processo: foi publicado no PNCP pelo sistema.' };
  const mesmaModalidade = existentes.filter((e) => !pncp.modalidade || !e.modalidade || e.modalidade === pncp.modalidade);
  const porProcesso = mesmaModalidade.find((e) => numerosBatem(e.numero_processo, pncp.processo, pncp.ano));
  if (porProcesso) return { id: porProcesso.id, numero: porProcesso.numero_processo, motivo: 'Já existe um processo com este número e esta modalidade.' };
  const porEdital = mesmaModalidade.find((e) => e.modalidade && e.numero_edital && numerosBatem(e.numero_edital, `${pncp.numeroCompra ?? ''}/${pncp.ano}`, pncp.ano));
  if (porEdital) return { id: porEdital.id, numero: porEdital.numero_processo, motivo: `Já existe um processo desta modalidade com o nº ${porEdital.numero_edital}.` };
  return null;
}

export interface ContratoExistente {
  id: string;
  numero_contrato: string;
  fornecedor_documento: string;
  valor_inicial: number;
  data_assinatura: string | null;
  numero_controle_pncp: string | null;
}

/** Contrato já cadastrado que parece ser o do PNCP (ou null). Sempre com o MESMO contratado. */
export function contratoParecido(
  pncp: { numeroControle: string; numero: string; fornecedorDocumento: string; valor: number; assinatura: string | null; ano: number },
  existentes: ContratoExistente[],
): Suspeita | null {
  const exato = existentes.find((e) => e.numero_controle_pncp && e.numero_controle_pncp === pncp.numeroControle);
  if (exato) return { id: exato.id, numero: exato.numero_contrato, motivo: 'É este mesmo contrato: já está ligado a este registro do PNCP.' };
  const doc = pncp.fornecedorDocumento.replace(/\D/g, '');
  const doContratado = existentes.filter((e) => e.fornecedor_documento.replace(/\D/g, '') === doc);
  const porNumero = doContratado.find((e) => numerosBatem(e.numero_contrato, pncp.numero, pncp.ano));
  if (porNumero) return { id: porNumero.id, numero: porNumero.numero_contrato, motivo: 'Já existe um contrato com este número e este contratado.' };
  const porValorEData = doContratado.find((e) => !!pncp.assinatura && e.data_assinatura === pncp.assinatura && Math.abs(Number(e.valor_inicial) - pncp.valor) < 0.01);
  if (porValorEData) return { id: porValorEData.id, numero: porValorEData.numero_contrato, motivo: 'Já existe um contrato deste contratado com o mesmo valor e a mesma data de assinatura.' };
  return null;
}
