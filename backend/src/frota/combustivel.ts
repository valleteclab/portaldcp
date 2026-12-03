/**
 * COMBUSTÍVEL E ESCOLHA DO CONTRATO — regras puras (sem banco).
 *
 * Um município costuma ter vários contratos de combustível vigentes ao mesmo
 * tempo: um por secretaria e por posto, cada um com os seus combustíveis e o
 * seu saldo (visto em Igarapé-Miri: 11 contratos, 2 postos, 5 combustíveis).
 * O pedido informa a secretaria e o combustível; o sistema acha o contrato.
 */
import { secretariaAtendida } from '../contratos/secretarias-contrato';

export type ClasseCombustivel =
  | 'GASOLINA_COMUM' | 'GASOLINA_ADITIVADA' | 'ETANOL' | 'DIESEL_S10' | 'DIESEL_S10_ADITIVADO' | 'DIESEL_S500' | 'GNV' | 'ARLA'
  | 'GASOLINA' | 'DIESEL' // genéricos: pedido antigo que não diz qual
  | 'OUTRO';

export const ROTULO_COMBUSTIVEL: Record<ClasseCombustivel, string> = {
  GASOLINA_COMUM: 'Gasolina comum', GASOLINA_ADITIVADA: 'Gasolina aditivada', ETANOL: 'Etanol',
  DIESEL_S10: 'Diesel S10', DIESEL_S10_ADITIVADO: 'Diesel S10 aditivado', DIESEL_S500: 'Diesel S500',
  GNV: 'GNV', ARLA: 'Arla 32', GASOLINA: 'Gasolina', DIESEL: 'Diesel', OUTRO: 'Outro',
};

const limpo = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** Classe do combustível a partir de um texto livre: o tipo do pedido ou a descrição do item do contrato. */
export function classeDoCombustivel(texto: unknown): ClasseCombustivel {
  const t = limpo(texto);
  if (!t) return 'OUTRO';
  if (/\bARLA\b/.test(t)) return 'ARLA';
  if (/\bGNV\b|GAS NATURAL/.test(t)) return 'GNV';
  if (/ETANOL|ALCOOL/.test(t)) return 'ETANOL';
  if (/GASOLINA/.test(t)) return /ADITIVAD/.test(t) ? 'GASOLINA_ADITIVADA' : /COMUM|ORIGINAL|\bC\b/.test(t) ? 'GASOLINA_COMUM' : 'GASOLINA';
  if (/DIESEL/.test(t)) {
    if (/S\s?500|BS\s?500|B\s?S500/.test(t)) return 'DIESEL_S500';
    if (/S\s?10\b|BS\s?10\b/.test(t)) return /ADITIVAD/.test(t) ? 'DIESEL_S10_ADITIVADO' : 'DIESEL_S10';
    return 'DIESEL';
  }
  return 'OUTRO';
}

const FAMILIA: Partial<Record<ClasseCombustivel, ClasseCombustivel>> = {
  GASOLINA_COMUM: 'GASOLINA', GASOLINA_ADITIVADA: 'GASOLINA', DIESEL_S10: 'DIESEL', DIESEL_S10_ADITIVADO: 'DIESEL', DIESEL_S500: 'DIESEL',
};

/**
 * O item do contrato serve ao combustível pedido? Igual pela classe; pedido
 * genérico ("GASOLINA", "DIESEL") serve a qualquer item da família; e, sem
 * classe reconhecida, vale a regra antiga (um texto contém o outro).
 */
export function combustivelCasa(pedido: unknown, descricaoDoItem: unknown): boolean {
  const p = classeDoCombustivel(pedido);
  const i = classeDoCombustivel(descricaoDoItem);
  if (p !== 'OUTRO' && i !== 'OUTRO') {
    if (p === i) return true;
    if (p === 'GASOLINA' || p === 'DIESEL') return FAMILIA[i] === p || i === p;
    if (i === 'GASOLINA' || i === 'DIESEL') return FAMILIA[p] === i;
    return false;
  }
  const a = limpo(pedido);
  const b = limpo(descricaoDoItem);
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
}

export interface ItemCombustivel { descricao: string; preco_litro: number; quantidade_contratada: number; quantidade_consumida?: number }

/** Posição do item do contrato para o combustível pedido: o de classe idêntica primeiro; senão o primeiro que serve. */
export function indiceDoItem(itens: ItemCombustivel[] | null | undefined, pedido: unknown): number {
  const lista = itens ?? [];
  const classe = classeDoCombustivel(pedido);
  const exato = lista.findIndex((i) => classe !== 'OUTRO' && classeDoCombustivel(i.descricao) === classe);
  return exato >= 0 ? exato : lista.findIndex((i) => combustivelCasa(pedido, i.descricao));
}

export const saldoDoItem = (i: ItemCombustivel) => Math.max(0, (Number(i.quantidade_contratada) || 0) - (Number(i.quantidade_consumida ?? 0) || 0));

export interface ContratoCandidato {
  id: string;
  numero: string;
  fim: string; // YYYY-MM-DD
  itens: ItemCombustivel[] | null;
  /** Posto (fornecedor) do contrato. */
  fornecedor_nome?: string | null;
  fornecedor_cnpj?: string | null;
  /** Secretarias do contrato de origem (vazio = contrato do órgão inteiro). */
  unidade_id?: string | null;
  atende_todas?: boolean;
  secretarias_atendidas?: Array<{ unidade_id: string; limite_valor: number | null }> | null;
}

/**
 * Contratos que a secretaria pode usar para um combustível, na ordem de
 * preferência. REGRA (dono, 03/12/2026): a preferência é o contrato PRÓPRIO da
 * secretaria, sem somar com o geral. Se ela tem contrato próprio com aquele
 * combustível, só ele vale — o geral da prefeitura não completa o saldo. O
 * geral só entra para a secretaria que não tem contrato próprio daquele
 * combustível. Entre os que valem, primeiro o que vence antes.
 */
export function contratosDoCombustivel(candidatos: ContratoCandidato[], unidadeId: string | null | undefined, combustivel: unknown): Array<{ contrato: ContratoCandidato; idx: number; saldo: number }> {
  const classe = classeDoCombustivel(combustivel);
  const servem = candidatos
    .filter((c) => secretariaAtendida(c, unidadeId))
    .map((c) => ({ contrato: c, idx: c.itens?.length ? indiceDoItem(c.itens, combustivel) : -2 })) // -2 = contrato sem itens: serve a qualquer combustível
    .filter((x) => x.idx !== -1)
    .map((x) => ({ ...x, saldo: x.idx === -2 ? Infinity : saldoDoItem(x.contrato.itens![x.idx]) }));
  const proprios = servem.filter((x) => !!x.contrato.unidade_id && x.contrato.unidade_id === unidadeId);
  const valem = proprios.length ? proprios : servem;
  const exato = (x: { contrato: ContratoCandidato; idx: number }) => (x.idx >= 0 && classeDoCombustivel(x.contrato.itens![x.idx].descricao) === classe ? 0 : 1);
  return valem.sort((a, b) => exato(a) - exato(b) || a.contrato.fim.localeCompare(b.contrato.fim) || a.contrato.numero.localeCompare(b.contrato.numero));
}

/**
 * Contrato para o pedido. Com `contratoId`, confere se é um dos que valem para a
 * secretaria e o combustível (quem escolhe o posto escolhe entre eles); sem,
 * pega o primeiro da preferência que tenha saldo.
 */
export function escolherContrato(
  candidatos: ContratoCandidato[],
  pedido: { unidadeId?: string | null; combustivel: unknown; litros: number; contratoId?: string | null },
): { contrato: ContratoCandidato | null; motivo: 'OK' | 'SEM_CONTRATO_DA_SECRETARIA' | 'SEM_O_COMBUSTIVEL' | 'SEM_SALDO' | 'CONTRATO_NAO_VALE'; maiorSaldo?: number } {
  if (!candidatos.some((c) => secretariaAtendida(c, pedido.unidadeId))) return { contrato: null, motivo: 'SEM_CONTRATO_DA_SECRETARIA' };
  const valem = contratosDoCombustivel(candidatos, pedido.unidadeId, pedido.combustivel);
  if (!valem.length) return { contrato: null, motivo: 'SEM_O_COMBUSTIVEL' };
  const alvo = pedido.contratoId ? valem.filter((x) => x.contrato.id === pedido.contratoId) : valem;
  if (!alvo.length) return { contrato: null, motivo: 'CONTRATO_NAO_VALE' };
  const comSaldo = alvo.find((x) => x.saldo + 0.0005 >= pedido.litros);
  if (!comSaldo) return { contrato: null, motivo: 'SEM_SALDO', maiorSaldo: Math.max(...alvo.map((x) => x.saldo)) };
  return { contrato: comSaldo.contrato, motivo: 'OK' };
}

export interface OpcaoCombustivel {
  classe: ClasseCombustivel;
  rotulo: string;
  /** Saldo do contrato preferido (o primeiro da lista) — nunca a soma. */
  saldo: number;
  preco_litro: number;
  /** Contratos entre os quais o pedido pode escolher o posto, na ordem de preferência. */
  contratos: Array<{ id: string; numero: string; posto: string; saldo: number; preco_litro: number; proprio: boolean }>;
}

/** Combustíveis que a secretaria pode pedir hoje, cada um com os contratos (e postos) que valem para ela. */
export function combustiveisDisponiveis(candidatos: ContratoCandidato[], unidadeId?: string | null): OpcaoCombustivel[] {
  const classes = new Set<ClasseCombustivel>();
  for (const c of candidatos.filter((x) => secretariaAtendida(x, unidadeId))) for (const i of c.itens ?? []) { const k = classeDoCombustivel(i.descricao); if (k !== 'OUTRO') classes.add(k); }
  const opcoes: OpcaoCombustivel[] = [];
  for (const classe of classes) {
    const valem = contratosDoCombustivel(candidatos, unidadeId, classe).filter((x) => x.idx >= 0 && classeDoCombustivel(x.contrato.itens![x.idx].descricao) === classe);
    if (!valem.length) continue;
    const contratos = valem.map((x) => ({
      id: x.contrato.id, numero: x.contrato.numero, posto: String(x.contrato.fornecedor_nome ?? '').trim() || 'Posto',
      saldo: Math.round(x.saldo * 1000) / 1000, preco_litro: Number(x.contrato.itens![x.idx].preco_litro) || 0, proprio: !!x.contrato.unidade_id && x.contrato.unidade_id === unidadeId,
    }));
    opcoes.push({ classe, rotulo: ROTULO_COMBUSTIVEL[classe], saldo: contratos[0].saldo, preco_litro: contratos[0].preco_litro, contratos });
  }
  return opcoes.sort((a, b) => a.rotulo.localeCompare(b.rotulo));
}
