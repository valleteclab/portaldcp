/**
 * MIGRAÇÃO DE PROCESSOS — tradução do que o PNCP devolve para os nossos
 * cadastros. Funções puras: a mesma regra serve à listagem (o que dá para
 * importar), à importação e aos testes.
 */
import { CriterioJulgamento, ModalidadeLicitacao, ModoDisputa, TipoContratacao } from '../licitacoes/entities/licitacao.entity';
import { FUNDAMENTOS_LEGAIS, FundamentoLegal, fundamentoPadrao, fundamentosDaModalidade } from '../licitacoes/fundamento-legal';
import { UnidadeMedida } from '../itens/entities/item-licitacao.entity';

/** Modalidades do PNCP (GET /pncp/v1/modalidades) que a consulta por publicação exige uma a uma. */
export const MODALIDADES_PNCP: ReadonlyArray<{ id: number; nome: string; nossa: ModalidadeLicitacao | null }> = [
  { id: 6, nome: 'Pregão eletrônico', nossa: ModalidadeLicitacao.PREGAO_ELETRONICO },
  { id: 7, nome: 'Pregão presencial', nossa: ModalidadeLicitacao.PREGAO_ELETRONICO },
  { id: 8, nome: 'Dispensa de licitação', nossa: ModalidadeLicitacao.DISPENSA_ELETRONICA },
  { id: 9, nome: 'Inexigibilidade', nossa: ModalidadeLicitacao.INEXIGIBILIDADE },
  { id: 4, nome: 'Concorrência eletrônica', nossa: ModalidadeLicitacao.CONCORRENCIA },
  { id: 5, nome: 'Concorrência presencial', nossa: ModalidadeLicitacao.CONCORRENCIA },
  { id: 3, nome: 'Concurso', nossa: ModalidadeLicitacao.CONCURSO },
  { id: 1, nome: 'Leilão eletrônico', nossa: ModalidadeLicitacao.LEILAO },
  { id: 13, nome: 'Leilão presencial', nossa: ModalidadeLicitacao.LEILAO },
  { id: 2, nome: 'Diálogo competitivo', nossa: ModalidadeLicitacao.DIALOGO_COMPETITIVO },
  // Procedimentos auxiliares: têm cadastro próprio (credenciamento) ou não são contratação
  { id: 12, nome: 'Credenciamento', nossa: null },
  { id: 10, nome: 'Manifestação de interesse', nossa: null },
  { id: 11, nome: 'Pré-qualificação', nossa: null },
];

export function modalidadeDoPncp(id: number | string | null | undefined): ModalidadeLicitacao | null {
  return MODALIDADES_PNCP.find((m) => m.id === Number(id))?.nossa ?? null;
}

const semAcento = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export function criterioDoPncp(nome: string | null | undefined): CriterioJulgamento | null {
  const n = semAcento(nome);
  if (!n || n.includes('nao se aplica')) return null;
  if (n.includes('tecnica e preco')) return CriterioJulgamento.TECNICA_E_PRECO;
  if (n.includes('menor preco')) return CriterioJulgamento.MENOR_PRECO;
  if (n.includes('maior desconto')) return CriterioJulgamento.MAIOR_DESCONTO;
  if (n.includes('melhor tecnica') || n.includes('conteudo artistico')) return CriterioJulgamento.MELHOR_TECNICA;
  if (n.includes('maior lance')) return CriterioJulgamento.MAIOR_LANCE;
  if (n.includes('maior retorno')) return CriterioJulgamento.MAIOR_RETORNO_ECONOMICO;
  return null;
}

export function modoDisputaDoPncp(nome: string | null | undefined): ModoDisputa | null {
  const n = semAcento(nome).replace(/\s+/g, '');
  if (n === 'aberto') return ModoDisputa.ABERTO;
  if (n === 'fechado') return ModoDisputa.FECHADO;
  if (n === 'aberto-fechado') return ModoDisputa.ABERTO_FECHADO;
  if (n === 'fechado-aberto') return ModoDisputa.FECHADO_ABERTO;
  return null;
}

/** Dispensa "com disputa" no PNCP = com lances; "sem disputa" = só propostas. Outra modalidade: não se aplica. */
export function dispensaComLances(modalidade: ModalidadeLicitacao | null, modoNome: string | null | undefined): boolean | null {
  if (modalidade !== ModalidadeLicitacao.DISPENSA_ELETRONICA) return null;
  const n = semAcento(modoNome);
  if (n.includes('com disputa')) return true;
  if (n.includes('sem disputa')) return false;
  return null;
}

/**
 * Fundamento legal pelo código de amparo do PNCP — o mesmo número que enviamos
 * ao publicar. Só vale se for um fundamento da modalidade; senão, o padrão dela.
 */
export function fundamentoDoPncp(modalidade: ModalidadeLicitacao, amparoCodigo: number | null | undefined, tipo: TipoContratacao): FundamentoLegal | null {
  const daModalidade = new Set(fundamentosDaModalidade(modalidade).map((f) => f.codigo));
  const achado = FUNDAMENTOS_LEGAIS.find((f) => f.amparoPncp === Number(amparoCodigo) && daModalidade.has(f.codigo));
  return achado?.codigo ?? fundamentoPadrao(modalidade, tipo);
}

/**
 * Natureza do objeto: o PNCP só diz, por item, se é material ou serviço. Obra,
 * engenharia e locação saem do texto do objeto.
 */
export function tipoContratacaoDoPncp(objeto: string | null | undefined, itens: Array<{ materialOuServico?: string | null }>): TipoContratacao {
  const o = semAcento(objeto);
  if (/\blocacao de (im|um im|imovel|imoveis|sala|predio|galpao)/.test(o) || /\baluguel de im/.test(o)) return TipoContratacao.LOCACAO;
  if (/\b(alienacao|leilao de bens|venda de bens)\b/.test(o)) return TipoContratacao.ALIENACAO;
  if (/\b(construcao|reforma|ampliacao|pavimentacao|execucao de obra|obra de|obras de)\b/.test(o)) return TipoContratacao.OBRA;
  if (/\bservicos? de engenharia\b/.test(o)) return TipoContratacao.SERVICO_ENGENHARIA;
  const servicos = itens.filter((i) => String(i.materialOuServico ?? '').toUpperCase() === 'S').length;
  return servicos > itens.length / 2 ? TipoContratacao.SERVICO : TipoContratacao.COMPRA;
}

const UNIDADES: Array<[RegExp, UnidadeMedida]> = [
  [/^(un|und|uni|unid|unidade|unidades|ud)$/, UnidadeMedida.UNIDADE],
  [/^(pc|pca|pcs|peca|pecas)$/, UnidadeMedida.PECA],
  [/^(cx|caixa|caixas)$/, UnidadeMedida.CAIXA],
  [/^(pct|pcte|pacote|pacotes)$/, UnidadeMedida.PACOTE],
  [/^(m2|m²|metro quadrado|metros quadrados)$/, UnidadeMedida.METRO_QUADRADO],
  [/^(m3|m³|metro cubico|metros cubicos)$/, UnidadeMedida.METRO_CUBICO],
  [/^(m|mt|metro|metros)$/, UnidadeMedida.METRO],
  [/^(l|lt|lts|litro|litros)$/, UnidadeMedida.LITRO],
  [/^(kg|kgs|quilo|quilos|quilograma|quilogramas)$/, UnidadeMedida.QUILOGRAMA],
  [/^(t|ton|tonelada|toneladas)$/, UnidadeMedida.TONELADA],
  [/^(h|hr|hrs|hora|horas)$/, UnidadeMedida.HORA],
  [/^(diaria|diarias|dia|dias)$/, UnidadeMedida.DIARIA],
  [/^(mes|meses|mensal|mensalidade)$/, UnidadeMedida.MES],
  [/^(ano|anos|anual)$/, UnidadeMedida.ANO],
  [/^(sv|serv|servico|servicos)$/, UnidadeMedida.SERVICO],
  [/^(gl|global|vb|verba|lote)$/, UnidadeMedida.GLOBAL],
];

/** Unidade de medida do item; `reconhecida: false` = texto livre do PNCP que não temos (vira Unidade e fica anotado). */
export function unidadeDoPncp(texto: string | null | undefined): { unidade: UnidadeMedida; reconhecida: boolean } {
  const t = semAcento(texto).replace(/\./g, '');
  const achada = UNIDADES.find(([re]) => re.test(t));
  return achada ? { unidade: achada[1], reconhecida: true } : { unidade: UnidadeMedida.UNIDADE, reconhecida: false };
}

function pecaPeloNome(texto: string | null | undefined): string | null {
  const n = semAcento(texto).replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ');
  if (n.includes('termo de refer')) return 'TR';
  if (n.includes('estudo tecnico') || /\betp\b/.test(n)) return 'ETP';
  if (n.includes('mapa de risco') || n.includes('analise de risco') || n.includes('matriz de risco')) return 'AR';
  if (n.includes('minuta') && n.includes('contrato')) return 'MC';
  if (n.includes('projeto basico') || n.includes('anteprojeto') || n.includes('projeto executivo')) return 'PB';
  if (/\bdfd\b/.test(n) || n.includes('formalizacao da demanda') || n.includes('formalizacao de demanda')) return 'DFD';
  return null;
}

/**
 * Peça dos autos de um arquivo publicado no PNCP. O título do arquivo vale mais
 * que o tipo de lá: é comum o órgão publicar ETP, TR e mapa de riscos todos
 * como "Edital".
 */
export function pecaDoDocumentoPncp(tipoNome: string | null | undefined, titulo?: string | null): string {
  const peloTitulo = pecaPeloNome(titulo);
  if (peloTitulo) return peloTitulo;
  const peloTipo = pecaPeloNome(tipoNome);
  if (peloTipo) return peloTipo;
  const n = semAcento(tipoNome);
  if (n.includes('edital') || n.includes('aviso de contratacao')) return 'ME';
  return 'OUT';
}

export interface ItemPncp {
  numeroItem: number;
  descricao?: string | null;
  materialOuServico?: string | null;
  quantidade?: number | null;
  unidadeMedida?: string | null;
  valorUnitarioEstimado?: number | null;
  valorTotal?: number | null;
  criterioJulgamentoNome?: string | null;
  situacaoCompraItemNome?: string | null;
  temResultado?: boolean | null;
  orcamentoSigiloso?: boolean | null;
}

export interface ResultadoPncp {
  numeroItem: number;
  niFornecedor?: string | null;
  nomeRazaoSocialFornecedor?: string | null;
  quantidadeHomologada?: number | null;
  valorUnitarioHomologado?: number | null;
  valorTotalHomologado?: number | null;
  ordemClassificacaoSrp?: number | null;
  dataCancelamento?: string | null;
  motivoCancelamento?: string | null;
  situacaoCompraItemResultadoNome?: string | null;
}

/**
 * Vencedor que vale de um item: o resultado não cancelado de melhor
 * classificação (no registro de preços o PNCP traz os demais classificados).
 */
export function vencedorDoItem(resultados: ResultadoPncp[] | null | undefined): ResultadoPncp | null {
  const validos = (resultados ?? []).filter((r) => {
    const cancelado = !!r.motivoCancelamento || /cancel/i.test(String(r.situacaoCompraItemResultadoNome ?? ''));
    return !cancelado && String(r.niFornecedor ?? '').replace(/\D/g, '').length >= 11 && Number(r.valorUnitarioHomologado) > 0;
  });
  if (!validos.length) return null;
  return [...validos].sort((a, b) => (Number(a.ordemClassificacaoSrp) || 1) - (Number(b.ordemClassificacaoSrp) || 1))[0];
}

export interface ItemParaCriar {
  numero_item: number;
  descricao_resumida: string;
  quantidade: number;
  unidade_medida: UnidadeMedida;
  valor_unitario_estimado: number;
  tipo_item: 'MATERIAL' | 'SERVICO';
}

/**
 * Item do PNCP → item do processo. O valor estimado é obrigatório aqui; quando
 * o PNCP não traz (orçamento sigiloso), vale o homologado. Sem nenhum dos dois,
 * o item não entra e o motivo volta para a tela.
 */
export function itemParaCriar(item: ItemPncp, vencedor: ResultadoPncp | null): { item: ItemParaCriar | null; aviso: string | null } {
  const quantidade = Number(item.quantidade);
  if (!(quantidade > 0)) return { item: null, aviso: `Item ${item.numeroItem}: sem quantidade no PNCP.` };
  const estimado = Number(item.valorUnitarioEstimado);
  const homologado = Number(vencedor?.valorUnitarioHomologado);
  const valor = estimado > 0 ? estimado : homologado > 0 ? homologado : 0;
  if (!(valor > 0)) return { item: null, aviso: `Item ${item.numeroItem}: sem valor estimado nem homologado no PNCP.` };
  const u = unidadeDoPncp(item.unidadeMedida);
  const descricao = String(item.descricao ?? '').replace(/\s+/g, ' ').trim() || `Item ${item.numeroItem}`;
  const sufixo = !u.reconhecida && String(item.unidadeMedida ?? '').trim() ? ` (unidade no PNCP: ${String(item.unidadeMedida).trim()})` : '';
  return {
    item: {
      numero_item: Number(item.numeroItem),
      descricao_resumida: (descricao + sufixo).slice(0, 2000),
      quantidade,
      unidade_medida: u.unidade,
      valor_unitario_estimado: valor,
      tipo_item: String(item.materialOuServico ?? '').toUpperCase() === 'S' ? 'SERVICO' : 'MATERIAL',
    },
    aviso: estimado > 0 ? null : `Item ${item.numeroItem}: valor estimado não publicado; usado o valor homologado.`,
  };
}

/** Nº do processo administrativo: o do PNCP; sem ele, o nº da compra com a modalidade (tem que ser único no órgão). */
export function numeroProcessoDoPncp(c: { processo?: string | null; numeroCompra?: string | null; anoCompra?: number | null; modalidadeNome?: string | null }): string {
  // "PROCESSO ADMINISTRATIVO Nº 133/2026" → "133/2026" (o rótulo a tela já põe)
  const processo = String(c.processo ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*(processo(\s+administrativo)?|p\.?\s?a\.?)\s*(n[ºo°.]*\s*)?(?=\d)/i, '')
    .trim();
  if (processo) return processo.slice(0, 60);
  return `${String(c.modalidadeNome ?? 'Compra').split(' - ')[0]} ${String(c.numeroCompra ?? '').trim()}/${c.anoCompra ?? ''}`.trim().slice(0, 60);
}

/** "13675491000112-1-000454/2025" → { cnpj, ano, sequencial } */
export function lerNumeroControle(controle: string | null | undefined): { cnpj: string; ano: number; sequencial: number } | null {
  const m = String(controle ?? '').trim().match(/^(\d{14})-1-(\d+)\/(\d{4})$/);
  return m ? { cnpj: m[1], sequencial: Number(m[2]), ano: Number(m[3]) } : null;
}

/** O que a tela mostra de cada contratação antes de importar. */
export function situacaoParaImportar(c: { modalidadeId?: number | null; situacaoCompraNome?: string | null }): { importavel: boolean; motivo: string | null } {
  if (!modalidadeDoPncp(c.modalidadeId)) return { importavel: false, motivo: 'Modalidade sem cadastro de processo aqui (credenciamento, pré-qualificação ou manifestação de interesse).' };
  const s = semAcento(c.situacaoCompraNome);
  if (s.includes('revogad') || s.includes('anulad')) return { importavel: false, motivo: `Contratação ${String(c.situacaoCompraNome).toLowerCase()} no PNCP.` };
  return { importavel: true, motivo: null };
}
