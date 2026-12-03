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
  /** Secretarias do contrato de origem (vazio = contrato do órgão inteiro). */
  unidade_id?: string | null;
  atende_todas?: boolean;
  secretarias_atendidas?: Array<{ unidade_id: string; limite_valor: number | null }> | null;
}

/**
 * Contrato para o pedido: só os que atendem a secretaria, têm o combustível e
 * saldo para os litros. Prefere o contrato PRÓPRIO da secretaria ao geral e,
 * entre iguais, o que vence primeiro (gasta antes o que expira antes).
 */
export function escolherContrato(
  candidatos: ContratoCandidato[],
  pedido: { unidadeId?: string | null; combustivel: unknown; litros: number },
): { contrato: ContratoCandidato | null; motivo: 'OK' | 'SEM_CONTRATO_DA_SECRETARIA' | 'SEM_O_COMBUSTIVEL' | 'SEM_SALDO'; maiorSaldo?: number } {
  const daSecretaria = candidatos.filter((c) => secretariaAtendida(c, pedido.unidadeId));
  if (!daSecretaria.length) return { contrato: null, motivo: 'SEM_CONTRATO_DA_SECRETARIA' };
  const comCombustivel = daSecretaria
    .map((c) => ({ c, idx: c.itens?.length ? indiceDoItem(c.itens, pedido.combustivel) : -2 }))
    .filter((x) => x.idx !== -1); // -2 = contrato sem itens (sem controle por combustível): serve a qualquer um
  if (!comCombustivel.length) return { contrato: null, motivo: 'SEM_O_COMBUSTIVEL' };
  const saldo = (x: { c: ContratoCandidato; idx: number }) => (x.idx === -2 ? Infinity : saldoDoItem(x.c.itens![x.idx]));
  const comSaldo = comCombustivel.filter((x) => saldo(x) + 0.0005 >= pedido.litros);
  if (!comSaldo.length) return { contrato: null, motivo: 'SEM_SALDO', maiorSaldo: Math.max(...comCombustivel.map(saldo)) };
  const proprio = (c: ContratoCandidato) => (c.unidade_id && c.unidade_id === pedido.unidadeId ? 0 : 1);
  const exato = (x: { c: ContratoCandidato; idx: number }) => (x.idx >= 0 && classeDoCombustivel(x.c.itens![x.idx].descricao) === classeDoCombustivel(pedido.combustivel) ? 0 : 1);
  comSaldo.sort((a, b) => exato(a) - exato(b) || proprio(a.c) - proprio(b.c) || a.c.fim.localeCompare(b.c.fim) || a.c.numero.localeCompare(b.c.numero));
  return { contrato: comSaldo[0].c, motivo: 'OK' };
}

/** Combustíveis que a secretaria pode pedir hoje, somando os contratos que a atendem. */
export function combustiveisDisponiveis(candidatos: ContratoCandidato[], unidadeId?: string | null): Array<{ classe: ClasseCombustivel; rotulo: string; saldo: number; preco_litro: number }> {
  const mapa = new Map<ClasseCombustivel, { saldo: number; preco: number }>();
  for (const c of candidatos.filter((x) => secretariaAtendida(x, unidadeId))) {
    for (const i of c.itens ?? []) {
      const classe = classeDoCombustivel(i.descricao);
      if (classe === 'OUTRO') continue;
      const a = mapa.get(classe) ?? { saldo: 0, preco: Number(i.preco_litro) || 0 };
      a.saldo += saldoDoItem(i);
      mapa.set(classe, a);
    }
  }
  return [...mapa].map(([classe, v]) => ({ classe, rotulo: ROTULO_COMBUSTIVEL[classe], saldo: Math.round(v.saldo * 1000) / 1000, preco_litro: v.preco })).sort((a, b) => a.rotulo.localeCompare(b.rotulo));
}
