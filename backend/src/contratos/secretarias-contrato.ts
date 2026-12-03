import { DataSource } from 'typeorm';

/**
 * SECRETARIAS DO CONTRATO — regras puras (sem banco), para a tela, a importação
 * e os testes usarem a mesma conta.
 *
 *  - TODAS: o contrato serve a todas as secretarias (regra do contrato no CNPJ
 *    da prefeitura). Pode ter limite (orçamento) para algumas.
 *  - DONA: só a secretaria dona consome (contrato da Educação).
 *  - LISTA: a dona e as demais indicadas, cada uma com o seu limite, se houver.
 */
export type ModoAtendimento = 'TODAS' | 'DONA' | 'LISTA';

export interface EntradaSecretarias {
  unidade_id?: string | null;
  atende?: ModoAtendimento;
  atendidas?: Array<{ unidade_id?: string; limite_valor?: number | string | null }>;
  /** Quantidade por item e por secretaria (opcional). */
  itens?: Array<{ item_contrato_id?: string; unidade_id?: string; quantidade?: number | string | null }>;
}

export interface SecretariasDoContrato {
  unidade_id: string | null;
  atende_todas: boolean;
  secretarias_atendidas: Array<{ unidade_id: string; limite_valor: number | null }> | null;
}

export class ErroSecretarias extends Error {}

export function normalizarSecretarias(entrada: EntradaSecretarias, unidadesDoOrgao: string[], valorGlobal: number): SecretariasDoContrato {
  const validas = new Set(unidadesDoOrgao);
  const dona = entrada.unidade_id || null;
  if (!dona) return { unidade_id: null, atende_todas: true, secretarias_atendidas: null };
  if (!validas.has(dona)) throw new ErroSecretarias('A secretaria dona não é deste órgão.');
  const modo: ModoAtendimento = entrada.atende ?? 'DONA';

  const lista = new Map<string, number | null>();
  for (const a of entrada.atendidas ?? []) {
    if (!a?.unidade_id) continue;
    if (!validas.has(a.unidade_id)) throw new ErroSecretarias('Há secretaria na lista que não é deste órgão.');
    const bruto = a.limite_valor === '' || a.limite_valor == null ? null : Number(a.limite_valor);
    if (bruto !== null && !(bruto >= 0)) throw new ErroSecretarias('O limite da secretaria deve ser um valor maior ou igual a zero.');
    lista.set(a.unidade_id, bruto === null ? null : Math.round(bruto * 100) / 100);
  }
  if (modo === 'DONA') {
    for (const k of [...lista.keys()]) if (k !== dona) lista.delete(k);
  }
  if (modo !== 'TODAS' && !lista.has(dona)) lista.set(dona, null);
  // No contrato que atende todas, a lista só guarda quem tem limite
  if (modo === 'TODAS') for (const [k, v] of [...lista]) if (v === null) lista.delete(k);

  const soma = [...lista.values()].reduce<number>((s, v) => s + (v ?? 0), 0);
  if (valorGlobal > 0 && soma > valorGlobal + 0.005) {
    throw new ErroSecretarias(`A soma dos limites das secretarias (R$ ${soma.toFixed(2)}) passa do valor do contrato (R$ ${valorGlobal.toFixed(2)}).`);
  }
  const atendidas = [...lista].map(([unidade_id, limite_valor]) => ({ unidade_id, limite_valor }));
  return { unidade_id: dona, atende_todas: modo === 'TODAS', secretarias_atendidas: atendidas.length ? atendidas : null };
}

export interface CotaItem { item_contrato_id: string; unidade_id: string; quantidade: number }

/**
 * QUANTIDADE POR ITEM E POR SECRETARIA (a distribuição da ata). Item que tem
 * quantidade para alguma secretaria é "distribuído": a secretaria com linha usa
 * a dela; as demais usam a quantidade da dona (a prefeitura). Se a dona não tem
 * quantidade naquele item, as demais não pedem — só mexendo no contrato
 * (remanejamento). Item sem linha nenhuma segue livre, limitado pelo saldo do
 * contrato e pelo limite em valor.
 */
export function normalizarCotasItens(
  entrada: Array<{ item_contrato_id?: string; unidade_id?: string; quantidade?: number | string | null }> | null | undefined,
  secretarias: string[],
  itens: Array<{ id: string; quantidade_contratada: number; descricao?: string }>,
): CotaItem[] | null {
  const validas = new Set(secretarias);
  const porItem = new Map(itens.map((i) => [i.id, i]));
  const cotas = new Map<string, CotaItem>();
  for (const e of entrada ?? []) {
    if (!e?.item_contrato_id || !e.unidade_id || e.quantidade === '' || e.quantidade == null) continue;
    if (!porItem.has(e.item_contrato_id)) throw new ErroSecretarias('Há item na distribuição que não é deste contrato.');
    if (!validas.has(e.unidade_id)) throw new ErroSecretarias('Há secretaria na distribuição que este contrato não atende.');
    const q = Number(e.quantidade);
    if (!(q >= 0)) throw new ErroSecretarias('A quantidade por secretaria deve ser maior ou igual a zero.');
    cotas.set(`${e.item_contrato_id}|${e.unidade_id}`, { item_contrato_id: e.item_contrato_id, unidade_id: e.unidade_id, quantidade: Math.round(q * 10000) / 10000 });
  }
  const lista = [...cotas.values()];
  for (const i of itens) {
    const soma = lista.filter((c) => c.item_contrato_id === i.id).reduce((t, c) => t + c.quantidade, 0);
    if (soma > Number(i.quantidade_contratada) + 0.00005) {
      throw new ErroSecretarias(`A soma das quantidades do item "${String(i.descricao ?? '').slice(0, 60)}" (${soma}) passa do contratado (${Number(i.quantidade_contratada)}).`);
    }
  }
  return lista.length ? lista : null;
}

/**
 * Quantidade que vale para a secretaria no item:
 *  - null: item não distribuído (livre);
 *  - própria: ela tem linha no item e usa só a dela;
 *  - geral: ela não tem linha e usa a quantidade da secretaria DONA (a
 *    prefeitura), dividida com as outras que também não têm linha. Se a dona não
 *    tem quantidade no item, é zero: só com remanejamento.
 */
export function cotaDoItem(
  cotas: CotaItem[] | null | undefined,
  itemContratoId: string,
  unidadeId: string | null | undefined,
  donaId?: string | null,
): { quantidade: number; geral: boolean; comLinha: string[] } | null {
  const doItem = (cotas ?? []).filter((c) => c.item_contrato_id === itemContratoId);
  if (!doItem.length) return null;
  const propria = doItem.find((c) => c.unidade_id === unidadeId);
  // quem tem linha própria fica fora da conta da quantidade geral (a dona é a própria geral)
  const comLinha = doItem.filter((c) => c.unidade_id !== donaId).map((c) => c.unidade_id);
  if (propria && unidadeId !== donaId) return { quantidade: propria.quantidade, geral: false, comLinha };
  return { quantidade: doItem.find((c) => c.unidade_id === donaId)?.quantidade ?? 0, geral: true, comLinha };
}

/** A secretaria pode consumir este contrato? Contrato sem dona é do órgão inteiro. */
export function secretariaAtendida(c: Partial<SecretariasDoContrato>, unidadeId: string | null | undefined): boolean {
  if (!c.unidade_id || c.atende_todas) return true;
  if (!unidadeId) return false;
  return unidadeId === c.unidade_id || !!c.secretarias_atendidas?.some((a) => a.unidade_id === unidadeId);
}

/** Limite (orçamento) da secretaria neste contrato; null = sem limite próprio. */
export function limiteDaSecretaria(c: Partial<SecretariasDoContrato>, unidadeId: string | null | undefined): number | null {
  return c.secretarias_atendidas?.find((a) => a.unidade_id === unidadeId)?.limite_valor ?? null;
}

const SEM_ACENTO = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/**
 * Sugere a secretaria dona de um contrato importado: pela sigla que vem no
 * número ("044/2026-SEMSA") ou pelo nome da unidade compradora. Sem sinal claro,
 * não sugere — é melhor vazio do que errado.
 */
export function sugerirSecretaria(
  contrato: { numero?: string | null; unidade_nome?: string | null },
  unidades: Array<{ id: string; sigla?: string | null; nome?: string | null; principal?: boolean }>,
): { unidade_id: string; atende_todas: boolean } | null {
  const partes = new Set(SEM_ACENTO(contrato.numero).match(/[A-Z]{2,}/g) ?? []);
  const comSigla = unidades.filter((u) => u.sigla && partes.has(SEM_ACENTO(u.sigla)));
  let achada = comSigla.length === 1 ? comSigla[0] : null;
  if (!achada && contrato.unidade_nome) {
    const nome = SEM_ACENTO(contrato.unidade_nome).replace(/[^A-Z0-9]/g, '');
    const porNome = unidades.filter((u) => u.nome && SEM_ACENTO(u.nome).replace(/[^A-Z0-9]/g, '') === nome);
    if (porNome.length === 1) achada = porNome[0];
  }
  // contrato da unidade principal (a prefeitura) serve a todas; o de uma secretaria, só a ela
  return achada ? { unidade_id: achada.id, atende_todas: !!achada.principal } : null;
}

/** Secretaria sugerida para um contrato importado (pela sigla do número ou pelo nome da unidade compradora). */
export async function camposDeSecretaria(ds: DataSource, orgaoId: string, contrato: { numero?: string | null; unidade_nome?: string | null }): Promise<Record<string, unknown>> {
  const unidades = await ds.query(`SELECT id::text AS id, sigla, nome, principal FROM unidades_orgao WHERE orgao_id::text = $1 AND ativo = true`, [orgaoId]);
  const s = sugerirSecretaria(contrato, unidades);
  if (!s) return {};
  return { unidade_id: s.unidade_id, atende_todas: s.atende_todas, secretarias_atendidas: s.atende_todas ? null : [{ unidade_id: s.unidade_id, limite_valor: null }] };
}
