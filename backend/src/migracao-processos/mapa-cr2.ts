/**
 * Portal da transparência CR2 (portalcr2.com.br) → contratos do sistema.
 * No portal, contrato, aditivo e apostilamento são registros do mesmo tipo; o
 * termo aponta para o contrato de origem. Funções puras.
 */
export interface RegistroCr2 {
  _id: string;
  Slug?: string;
  numero?: string | null;
  ano?: string | null;
  objeto?: string | null;
  tipoContrato?: string | null;
  contratoOrigem?: string | null;
  licitacaoOrigem?: string | null;
  nomeRazaoSocial?: string | null;
  cpfCnpj?: string | null;
  fiscalContrato?: string | null;
  valor?: number | null;
  valor_inalterado?: boolean | null;
  valor_indefinido?: boolean | null;
  dataVigenciaIN?: string | null;
  dataVigenciaFIM?: string | null;
  fim_vigencia_indefinido?: boolean | null;
  documento?: string | null;
  deletado?: boolean | null;
  'Created Date'?: string | null;
}

const dia = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);
const semAcento = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** "https://www.portalcr2.com.br/entidade/igarape-miri" ou "igarape-miri" → "igarape-miri". */
export function slugDaEntidadeCr2(entrada: string | null | undefined): string | null {
  const t = String(entrada ?? '').trim().toLowerCase();
  const m = t.match(/portalcr2\.com\.br\/[a-z-]+\/(?:[a-z-]+?-)??([a-z0-9]+(?:-[a-z0-9]+)*)\/?(?:[?#].*)?$/);
  const slug = t.includes('/') ? (t.match(/\/entidade\/([a-z0-9-]+)/)?.[1] ?? m?.[1] ?? null) : t;
  return slug && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? slug : null;
}

export type TipoTermoMigrado = 'ADITIVO_PRAZO' | 'ADITIVO_VALOR' | 'ADITIVO_PRAZO_VALOR' | 'APOSTILAMENTO';

export interface TermoCr2 {
  id: string;
  rotulo: string;
  ordem: number;
  tipo: TipoTermoMigrado;
  vigencia_inicio: string | null;
  vigencia_fim: string | null;
  /** Valor publicado no termo, quando há (o portal não diz se é acréscimo ou novo total). */
  valor: number | null;
  documento: string | null;
}

export interface ContratoCr2 {
  id: string;
  numero: string;
  ano: number | null;
  objeto: string;
  contratado: string;
  documento_contratado: string;
  fiscal: string;
  valor: number;
  vigencia_inicio: string | null;
  vigencia_fim_original: string | null;
  /** Fim da vigência já com as prorrogações dos termos. */
  vigencia_fim: string | null;
  vigente: boolean;
  pdf: string | null;
  licitacao_id: string | null;
  termos: TermoCr2[];
}

const ehTermo = (r: RegistroCr2) => !!r.contratoOrigem || /aditivo|apostilamento/i.test(String(r.tipoContrato ?? ''));
const ordinal = (rotulo: string) => Number(rotulo.match(/(\d+)\s*[ºo°]/)?.[1] ?? 0);
const urlDoArquivo = (u: string | null | undefined) => (u ? (String(u).startsWith('//') ? `https:${u}` : String(u)) : null);

/** Junta cada contrato com os seus termos e calcula a vigência de hoje. */
export function montarContratosCr2(registros: RegistroCr2[], hoje: string): ContratoCr2[] {
  const vivos = registros.filter((r) => !r.deletado);
  const termosDe = new Map<string, RegistroCr2[]>();
  for (const r of vivos) if (ehTermo(r) && r.contratoOrigem) termosDe.set(r.contratoOrigem, [...(termosDe.get(r.contratoOrigem) ?? []), r]);
  return vivos
    .filter((r) => !ehTermo(r))
    .map((c) => {
      const fimOriginal = c.fim_vigencia_indefinido ? null : dia(c.dataVigenciaFIM);
      let fim = fimOriginal;
      const termos: TermoCr2[] = (termosDe.get(c._id) ?? [])
        .map((t) => ({ t, rotulo: String(t.tipoContrato ?? 'Termo').trim(), criado: String(t['Created Date'] ?? '') }))
        .sort((a, b) => Number(/apostil/i.test(a.rotulo)) - Number(/apostil/i.test(b.rotulo)) || ordinal(a.rotulo) - ordinal(b.rotulo) || a.criado.localeCompare(b.criado))
        .map(({ t, rotulo }, i) => {
          const novoFim = dia(t.dataVigenciaFIM);
          const prorroga = !!novoFim && !!fim && novoFim > fim;
          if (prorroga) fim = novoFim;
          const temValor = !t.valor_inalterado && !t.valor_indefinido && Number(t.valor) > 0 && Math.abs(Number(t.valor) - Number(c.valor)) > 0.005;
          const tipo: TipoTermoMigrado = /apostil/i.test(rotulo) ? 'APOSTILAMENTO' : prorroga && temValor ? 'ADITIVO_PRAZO_VALOR' : temValor ? 'ADITIVO_VALOR' : 'ADITIVO_PRAZO';
          return { id: t._id, rotulo, ordem: i + 1, tipo, vigencia_inicio: dia(t.dataVigenciaIN), vigencia_fim: novoFim, valor: temValor ? Number(t.valor) : null, documento: urlDoArquivo(t.documento) };
        });
      return {
        id: c._id,
        numero: String(c.numero ?? '').trim(),
        ano: Number(c.ano) >= 2000 ? Number(c.ano) : null,
        objeto: String(c.objeto ?? '').replace(/\s+/g, ' ').trim(),
        contratado: String(c.nomeRazaoSocial ?? '').replace(/\s+/g, ' ').trim(),
        documento_contratado: String(c.cpfCnpj ?? '').replace(/\D/g, ''),
        fiscal: String(c.fiscalContrato ?? '').replace(/\s+/g, ' ').trim(),
        valor: c.valor_indefinido ? 0 : Number(c.valor) || 0,
        vigencia_inicio: dia(c.dataVigenciaIN),
        vigencia_fim_original: fimOriginal,
        vigencia_fim: fim,
        vigente: c.fim_vigencia_indefinido ? true : !!fim && fim >= hoje,
        pdf: urlDoArquivo(c.documento),
        licitacao_id: c.licitacaoOrigem ?? null,
        termos,
      };
    });
}

/** Categoria pelo objeto, para quando a leitura do PDF não disser. */
export function categoriaPeloObjeto(objeto: string | null | undefined): 'COMPRAS' | 'SERVICOS' | 'OBRAS' | 'SERVICOS_ENGENHARIA' | 'LOCACAO' {
  const n = semAcento(objeto);
  if (/\b(obra|construcao|reforma|pavimentacao|ampliacao|edificacao)\b/.test(n)) return 'OBRAS';
  if (/\b(projeto|servico)s?\b.*\bengenharia\b/.test(n)) return 'SERVICOS_ENGENHARIA';
  if (/\blocacao de (imovel|imoveis|predio)\b/.test(n)) return 'LOCACAO';
  if (/\b(aquisicao|fornecimento|compra|registro de precos?)\b/.test(n) && !/\b(prestacao de servico|locacao)\b/.test(n)) return 'COMPRAS';
  return 'SERVICOS';
}

/** Os itens lidos do PDF só valem quando a soma fecha com o valor do contrato (tolerância de 2 %). */
export function itensLidosFecham(itens: Array<{ quantidade: number; valor_unitario: number; valor_total?: number; quantidade_meses?: number | null }>, valor: number): boolean {
  if (!itens.length || !(valor > 0)) return false;
  const soma = itens.reduce((s, i) => s + (Number(i.valor_total) > 0 ? Number(i.valor_total) : Number(i.quantidade) * Number(i.valor_unitario) * (Number(i.quantidade_meses) || 1)), 0);
  return Math.abs(soma - valor) <= Math.max(1, valor * 0.02);
}
