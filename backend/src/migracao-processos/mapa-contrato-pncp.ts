/**
 * Tradução de um CONTRATO publicado no PNCP para o contrato do sistema.
 * Funções puras (sem banco, sem rede) — a regra fica testável.
 */
import type { ContratoPncp, TermoContratoPncp } from './pncp-consulta.client';

const semAcento = (t: unknown) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

/** "05191333000169-2-000023/2026" → { cnpj, ano, sequencial } (o "-2-" é contrato; "-1-" é compra). */
export function lerNumeroControleContrato(controle: string | null | undefined): { cnpj: string; ano: number; sequencial: number } | null {
  const m = String(controle ?? '').trim().match(/^(\d{14})-2-(\d+)\/(\d{4})$/);
  return m ? { cnpj: m[1], sequencial: Number(m[2]), ano: Number(m[3]) } : null;
}

export type CategoriaContratoMigrado = 'COMPRAS' | 'SERVICOS' | 'OBRAS' | 'SERVICOS_ENGENHARIA' | 'LOCACAO' | 'ALIENACAO';
export function categoriaDoContratoPncp(nome: string | null | undefined): CategoriaContratoMigrado {
  const n = semAcento(nome);
  if (n.includes('engenharia')) return 'SERVICOS_ENGENHARIA';
  if (n.includes('obra')) return 'OBRAS';
  if (n.includes('locacao')) return 'LOCACAO';
  if (n.includes('alienacao') || n.includes('cessao') || n.includes('permissao')) return 'ALIENACAO';
  if (n.includes('servico') || n.includes('informatica') || n.includes('mao de obra') || n.includes('internacional')) return 'SERVICOS';
  return 'COMPRAS';
}

/** Compra se executa por item e quantidade (ordem de fornecimento); locação é mensal; o resto, por medição. */
export function modalidadeExecucaoDaCategoria(categoria: CategoriaContratoMigrado): 'ITEM_QUANTIDADE' | 'MEDICAO' | 'CONTINUADO' {
  if (categoria === 'COMPRAS' || categoria === 'ALIENACAO') return 'ITEM_QUANTIDADE';
  if (categoria === 'LOCACAO') return 'CONTINUADO';
  return 'MEDICAO';
}

export function tipoDoContratoPncp(nome: string | null | undefined): 'CONTRATO' | 'NOTA_EMPENHO' | 'ORDEM_SERVICO' | 'ORDEM_FORNECIMENTO' | 'CARTA_CONTRATO' | 'TERMO_ADESAO' {
  const n = semAcento(nome);
  if (n.includes('empenho')) return 'NOTA_EMPENHO';
  if (n.includes('carta')) return 'CARTA_CONTRATO';
  if (n.includes('ordem') && n.includes('servico')) return 'ORDEM_SERVICO';
  if (n.includes('ordem') && (n.includes('fornecimento') || n.includes('compra'))) return 'ORDEM_FORNECIMENTO';
  if (n.includes('adesao')) return 'TERMO_ADESAO';
  return 'CONTRATO';
}

const dia = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);

export interface SituacaoDoContrato {
  status: 'VIGENTE' | 'ENCERRADO' | 'RESCINDIDO';
  vigencia_fim: string;
  valor_acrescimos: number;
  valor_supressoes: number;
  /** Termos lidos, para o aviso de quem importa (não viram termo aditivo aqui). */
  termos: Array<{ tipo: string; numero: string; data: string | null }>;
}

/**
 * Situação de hoje do contrato, já com o que os termos publicados mudaram:
 * rescisão encerra; aditivo de prazo estende a vigência; acréscimo/supressão
 * entra no valor. Os termos em si NÃO são cadastrados como aditivos aqui.
 */
export function situacaoDoContrato(c: ContratoPncp, termos: TermoContratoPncp[] | null | undefined, hoje: string): SituacaoDoContrato {
  let fim = dia(c.dataVigenciaFim) ?? hoje;
  let acrescimos = 0;
  let supressoes = 0;
  let rescindido = false;
  const lidos: SituacaoDoContrato['termos'] = [];
  for (const t of [...(termos ?? [])].sort((a, b) => Number(a.sequencialTermoContrato) - Number(b.sequencialTermoContrato))) {
    const tipo = String(t.tipoTermoContratoNome ?? 'Termo');
    lidos.push({ tipo, numero: String(t.numeroTermoContrato ?? '').trim(), data: dia(t.dataAssinatura) });
    if (semAcento(tipo).includes('rescis')) {
      rescindido = true;
      continue;
    }
    const novoFim = dia(t.dataVigenciaFim);
    if (novoFim && novoFim > fim) fim = novoFim;
    const v = Number(t.valorAcrescido) || 0;
    if (v > 0) acrescimos += v;
    if (v < 0) supressoes += -v;
  }
  return {
    status: rescindido ? 'RESCINDIDO' : fim < hoje ? 'ENCERRADO' : 'VIGENTE',
    vigencia_fim: fim,
    valor_acrescimos: Math.round(acrescimos * 100) / 100,
    valor_supressoes: Math.round(supressoes * 100) / 100,
    termos: lidos,
  };
}

/** O que a tela mostra antes de importar. */
export function contratoParaImportar(c: ContratoPncp): { importavel: boolean; motivo: string | null } {
  if (String(c.niFornecedor ?? '').replace(/\D/g, '').length < 11) return { importavel: false, motivo: 'Sem CNPJ/CPF do contratado no PNCP.' };
  if (!dia(c.dataVigenciaInicio) || !dia(c.dataVigenciaFim)) return { importavel: false, motivo: 'Sem datas de vigência no PNCP.' };
  if (!(Number(c.valorGlobal) > 0 || Number(c.valorInicial) > 0)) return { importavel: false, motivo: 'Sem valor no PNCP.' };
  return { importavel: true, motivo: null };
}

/** Número do contrato como o órgão escreveu, sem o rótulo repetido ("CONTRATO Nº 034.1/2025" → "034.1/2025"). */
export function numeroDoContratoPncp(c: ContratoPncp): string {
  const n = String(c.numeroContratoEmpenho ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*contrato(\s+administrativo)?\s*(n[ºo°.]*\s*)?(?=\d)/i, '')
    .trim();
  return (n || `PNCP ${c.sequencialContrato}/${c.anoContrato}`).slice(0, 100);
}

export interface ItemVencido {
  item_licitacao_id: string;
  numero_item: number;
  descricao: string;
  unidade: string;
  quantidade: number;
  valor_unitario: number;
}

export interface ItemDoContratoMigrado {
  item_licitacao_id: string | null;
  descricao: string;
  unidade: string;
  quantidade: number;
  valor_unitario: number;
  valor_total: number;
}

const centavos = (v: number) => Math.round(v * 100) / 100;

/**
 * Valor do contrato como foi assinado (antes de aditivos). É o "valor inicial"
 * do PNCP — menos quando o órgão preencheu ali a PARCELA mensal (inicial =
 * parcela, e parcelas × parcela = global): aí o contrato vale o global, senão
 * um aluguel de R$ 8.000 por 12 meses entraria como contrato de R$ 8.000.
 */
export function valorDoContratoPncp(c: ContratoPncp): number {
  const inicial = Number(c.valorInicial) || 0;
  const global = Number(c.valorGlobal) || 0;
  const parcelas = Number(c.numeroParcelas) || 0;
  const parcela = Number(c.valorParcela) || 0;
  if (inicial > 0 && parcelas > 1 && Math.abs(inicial - parcela) <= 0.01 && Math.abs(centavos(parcelas * parcela) - global) <= 1) return global;
  return inicial > 0 ? inicial : global;
}

/**
 * Itens do contrato. O PNCP só traz o valor global; os itens vêm do que o
 * contratado venceu na licitação — mas só quando a soma FECHA com o valor do
 * contrato. Quando não fecha (o mesmo vencedor assinou mais de um contrato, ou
 * contratou parte), entra um item único com o objeto, para o órgão detalhar.
 */
export function itensDoContratoMigrado(c: ContratoPncp, vencidos: ItemVencido[]): { itens: ItemDoContratoMigrado[]; daLicitacao: boolean } {
  const valor = valorDoContratoPncp(c);
  const soma = centavos(vencidos.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0));
  if (vencidos.length && Math.abs(soma - valor) <= Math.max(1, valor * 0.005)) {
    return {
      daLicitacao: true,
      itens: vencidos.map((i) => ({
        item_licitacao_id: i.item_licitacao_id,
        descricao: i.descricao,
        unidade: i.unidade,
        quantidade: i.quantidade,
        valor_unitario: i.valor_unitario,
        valor_total: centavos(i.quantidade * i.valor_unitario),
      })),
    };
  }
  const objeto = String(c.objetoContrato ?? 'Objeto do contrato').replace(/\s+/g, ' ').trim().slice(0, 250);
  const parcelas = Number(c.numeroParcelas) || 0;
  const parcela = Number(c.valorParcela) || 0;
  // Parcelas mensais que fecham com o valor: item mensal (locação, serviço continuado)
  if (parcelas > 1 && parcela > 0 && Math.abs(centavos(parcelas * parcela) - valor) <= 1) {
    return { daLicitacao: false, itens: [{ item_licitacao_id: null, descricao: objeto, unidade: 'MES', quantidade: parcelas, valor_unitario: parcela, valor_total: valor }] };
  }
  return { daLicitacao: false, itens: [{ item_licitacao_id: null, descricao: objeto, unidade: 'GLOBAL', quantidade: 1, valor_unitario: valor, valor_total: valor }] };
}

/** Maior valor unitário que cabe no item do cronograma de medição (6 dígitos inteiros). */
export const TETO_UNITARIO_CRONOGRAMA = 999_999.99;

/**
 * Itens do cronograma de medição. Valor unitário de milhão não cabe no item;
 * obra e serviço de grande vulto entram como um item medido em PERCENTUAL
 * (100 % = o valor do contrato), que é como a obra é medida.
 */
export function itensDoCronogramaMigrado(c: ContratoPncp, itens: ItemDoContratoMigrado[]): { itens: ItemDoContratoMigrado[]; emPercentual: boolean } {
  if (itens.every((i) => i.valor_unitario <= TETO_UNITARIO_CRONOGRAMA)) return { itens, emPercentual: false };
  const valor = centavos(itens.reduce((s, i) => s + i.valor_total, 0));
  const objeto = String(c.objetoContrato ?? 'Objeto do contrato').replace(/\s+/g, ' ').trim().slice(0, 250);
  let partes = 100;
  while (valor / partes > TETO_UNITARIO_CRONOGRAMA) partes *= 100;
  return { emPercentual: true, itens: [{ item_licitacao_id: null, descricao: objeto, unidade: partes === 100 ? '%' : `1/${partes}`, quantidade: partes, valor_unitario: valor / partes, valor_total: valor }] };
}

/** Unidade do item do contrato (enum fechado) a partir do texto livre da licitação. */
export function unidadeDoItemContrato(u: string | null | undefined): string {
  const n = semAcento(u).replace(/²/g, '2').replace(/³/g, '3').replace(/[^a-z0-9 ]/g, '');
  const mapa: Array<[RegExp, string]> = [
    [/^(m2|metro quadrado|metros quadrados)$/, 'METRO_QUADRADO'],
    [/^(m3|metro cubico|metros cubicos)$/, 'METRO_CUBICO'],
    [/^(m|metro|metros)$/, 'METRO'],
    [/^(l|lt|litro|litros)$/, 'LITRO'],
    [/^(kg|quilo|quilograma|quilogramas)$/, 'QUILOGRAMA'],
    [/^(t|ton|tonelada|toneladas)$/, 'TONELADA'],
    [/^(h|hr|hora|horas)$/, 'HORA'],
    [/^(diaria|diarias|dia|dias)$/, 'DIARIA'],
    [/^(mes|meses|mensal)$/, 'MES'],
    [/^(ano|anos|anual)$/, 'ANO'],
    [/^(cx|caixa|caixas)$/, 'CAIXA'],
    [/^(pct|pacote|pacotes)$/, 'PACOTE'],
    [/^(pc|peca|pecas)$/, 'PECA'],
    [/^(sv|serv|servico|servicos)$/, 'SERVICO'],
    [/^(global|gl|vb|verba)$/, 'GLOBAL'],
  ];
  return mapa.find(([r]) => r.test(n))?.[1] ?? 'UNIDADE';
}
