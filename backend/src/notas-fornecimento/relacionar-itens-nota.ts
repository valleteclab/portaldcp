/**
 * Recebimento simples (pela tela das Medições): relaciona cada produto da nota
 * fiscal a um item ainda pendente da ordem de fornecimento, sem IA — só quando
 * a ligação é inequívoca. O que sobrar em dúvida a pessoa escolhe na tela.
 */

export interface ProdutoDaNota { nItem?: number; xProd?: string; qCom?: number | string; uCom?: string; vUnCom?: number | string; vProd?: number | string }

export interface ItemPendenteDaOrdem {
  item_contrato_id: string;
  descricao: string;
  unidade_medida: string;
  tipo_item: string; // CONSUMO | PERMANENTE
  pendente: number;
  valor_unitario: number;
}

export interface ProdutoRelacionado {
  /** posição do produto na nota, a partir de 1 (o `produto_nf_index` do recebimento) */
  indice: number;
  descricao: string;
  unidade: string;
  quantidade: number;
  valor_unitario: number;
  valor_total: number;
  /** item da ordem sugerido; null = a pessoa escolhe */
  item_contrato_id: string | null;
  /** como chegamos à sugestão (para a tela dizer "confira") */
  criterio: 'DESCRICAO' | 'PRECO' | 'UNICO' | 'PARECIDO' | null;
}

const n = (v: unknown) => Number(v) || 0;
const SEM_PESO = new Set(['de', 'da', 'do', 'das', 'dos', 'em', 'com', 'para', 'e', 'a', 'o', 'un', 'und', 'kg', 'lt', 'l']);

export function normalizar(texto: unknown): string {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
const palavras = (t: unknown) => new Set(normalizar(t).split(' ').filter((p) => p.length > 1 && !SEM_PESO.has(p)));

/** Parecença entre duas descrições: palavras em comum sobre a menor das duas (0 a 1). */
export function parecenca(a: unknown, b: unknown): number {
  const A = palavras(a);
  const B = palavras(b);
  if (!A.size || !B.size) return 0;
  let comuns = 0;
  for (const p of A) if (B.has(p)) comuns++;
  return comuns / Math.min(A.size, B.size);
}

/** Itens da ordem que ainda têm saldo a entregar. */
export function itensPendentes(itensDaOrdem: any[] | null | undefined): ItemPendenteDaOrdem[] {
  return (itensDaOrdem ?? [])
    .map((i) => ({
      item_contrato_id: String(i.item_contrato_id ?? ''),
      descricao: String(i.descricao ?? ''),
      unidade_medida: String(i.unidade_medida ?? ''),
      tipo_item: String(i.tipo_item || 'CONSUMO'),
      pendente: Math.max(0, n(i.quantidade) - n(i.quantidade_entregue)),
      valor_unitario: n(i.valor_unitario),
    }))
    .filter((i) => i.item_contrato_id && i.pendente > 0);
}

/**
 * Sugere o item da ordem de cada produto da nota. Um item da ordem serve a um
 * produto só. Critérios, do mais seguro ao menos: descrição igual; único item
 * com o mesmo preço unitário que comporta a quantidade; nota e ordem com um
 * item só; descrição bem parecida e sem empate.
 */
export function relacionarItensDaNota(produtos: ProdutoDaNota[] | null | undefined, pendentes: ItemPendenteDaOrdem[]): ProdutoRelacionado[] {
  const lista: ProdutoRelacionado[] = (produtos ?? []).map((p, i) => ({
    indice: i + 1,
    descricao: String(p.xProd ?? ''),
    unidade: String(p.uCom ?? ''),
    quantidade: n(p.qCom),
    valor_unitario: n(p.vUnCom),
    valor_total: n(p.vProd) || Math.round(n(p.qCom) * n(p.vUnCom) * 100) / 100,
    item_contrato_id: null,
    criterio: null,
  }));
  const usados = new Set<string>();
  const livres = () => pendentes.filter((i) => !usados.has(i.item_contrato_id));
  const cabe = (p: ProdutoRelacionado, i: ItemPendenteDaOrdem) => p.quantidade <= i.pendente + 0.0005;
  const ligar = (p: ProdutoRelacionado, i: ItemPendenteDaOrdem, criterio: ProdutoRelacionado['criterio']) => {
    p.item_contrato_id = i.item_contrato_id;
    p.criterio = criterio;
    usados.add(i.item_contrato_id);
  };
  const semItem = () => lista.filter((p) => !p.item_contrato_id);

  for (const p of semItem()) {
    const iguais = livres().filter((i) => normalizar(i.descricao) === normalizar(p.descricao) && normalizar(p.descricao) !== '');
    if (iguais.length === 1) ligar(p, iguais[0], 'DESCRICAO');
  }
  for (const p of semItem()) {
    if (p.valor_unitario <= 0) continue;
    const mesmoPreco = livres().filter((i) => Math.abs(i.valor_unitario - p.valor_unitario) <= 0.01 && cabe(p, i));
    // preço igual em mais de um item (ou em mais de um produto) não decide nada
    const outrosComEstePreco = semItem().filter((o) => o !== p && Math.abs(o.valor_unitario - p.valor_unitario) <= 0.01).length;
    if (mesmoPreco.length === 1 && outrosComEstePreco === 0) ligar(p, mesmoPreco[0], 'PRECO');
  }
  if (lista.length === 1 && pendentes.length === 1 && !lista[0].item_contrato_id) ligar(lista[0], pendentes[0], 'UNICO');
  for (const p of semItem()) {
    const notas = livres().map((i) => ({ i, nota: parecenca(p.descricao, i.descricao) })).sort((a, b) => b.nota - a.nota);
    if (notas[0] && notas[0].nota >= 0.6 && (!notas[1] || notas[0].nota - notas[1].nota >= 0.2)) ligar(p, notas[0].i, 'PARECIDO');
  }
  return lista;
}

export interface ParDoRecebimento { produto_nf_index: number; item_contrato_id: string }

/**
 * Confere os pares (produto da nota → item da ordem) que vão virar recebimento.
 * Devolve a primeira razão pela qual o recebimento simples não pode seguir, ou null.
 */
export function conferirPares(produtos: ProdutoRelacionado[], pendentes: ItemPendenteDaOrdem[], pares: ParDoRecebimento[]): string | null {
  if (!produtos.length) return 'A nota não tem itens para receber.';
  const porItem = new Map(pendentes.map((i) => [i.item_contrato_id, i]));
  const vistos = new Set<string>();
  for (const p of produtos) {
    const par = pares.find((x) => Number(x.produto_nf_index) === p.indice);
    if (!par?.item_contrato_id) return `Indique a qual item da ordem corresponde "${p.descricao}".`;
    const item = porItem.get(par.item_contrato_id);
    if (!item) return `"${p.descricao}" foi ligado a um item que não está pendente nesta ordem.`;
    if (vistos.has(item.item_contrato_id)) return `O item "${item.descricao}" da ordem foi usado em mais de um produto da nota.`;
    vistos.add(item.item_contrato_id);
    if (item.tipo_item === 'PERMANENTE') return `"${item.descricao}" é bem permanente (patrimônio): o aceite é feito na tela Recebimentos.`;
    if (p.quantidade <= 0) return `"${p.descricao}" está sem quantidade na nota.`;
    if (p.quantidade > item.pendente + 0.0005) {
      return `A nota traz ${p.quantidade} de "${p.descricao}", mas a ordem só tem ${item.pendente} a entregar. Devolva a nota ao fornecedor.`;
    }
  }
  return null;
}

/** Chave de acesso da NF-e: 44 dígitos. O XML lido como número virava "2.9e+43". */
export function chaveDeAcessoValida(chave: unknown): string | null {
  const so = String(chave ?? '').replace(/\D/g, '');
  return /^\d{44}$/.test(String(chave ?? '').trim()) || (so.length === 44 && !/e\+/i.test(String(chave))) ? so : null;
}

/** Procura a chave de 44 dígitos no texto do XML (protocolo ou Id da infNFe). */
export function chaveDeAcessoDoXml(xml: string | null | undefined): string | null {
  const m = String(xml ?? '').match(/<chNFe>\s*(\d{44})\s*<\/chNFe>/) ?? String(xml ?? '').match(/Id\s*=\s*["']NFe(\d{44})["']/);
  return m ? m[1] : null;
}
