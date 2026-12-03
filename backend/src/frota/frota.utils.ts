/** Retorna o último instante do mês atual em horário de Brasília (America/Sao_Paulo) */
export function fimDoMesBrasil(): Date {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const y = parseInt(parts.year!, 10);
  const m = parseInt(parts.month!, 10); // 1..12
  // 31/03 23:59:59.999 BRT = 01/04 02:59:59.999 UTC
  return new Date(Date.UTC(y, m, 1, 2, 59, 59, 999));
}

/** Mês atual no formato 'YYYY-MM' em horário de Brasília (America/Sao_Paulo) */
export function mesAtualBrasil(): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}`;
}

/**
 * Primeiro e último dia de um mês 'YYYY-MM' como 'YYYY-MM-DD'.
 * Nunca usar "-31" fixo: setembro/abril/junho/novembro têm 30 dias e o
 * Postgres rejeita "2026-09-31" — a listagem de requisições ficava vazia.
 */
export function intervaloDoMes(mes: string): { inicio: string; fim: string } {
  const [anoStr, mesStr] = String(mes || '').split('-');
  const ano = parseInt(anoStr, 10);
  const m = parseInt(mesStr, 10);
  const ultimoDia = new Date(Date.UTC(ano, m, 0)).getUTCDate(); // dia 0 do mês seguinte
  const mm = String(m).padStart(2, '0');
  return { inicio: `${ano}-${mm}-01`, fim: `${ano}-${mm}-${String(ultimoDia).padStart(2, '0')}` };
}

/** Hoje ('YYYY-MM-DD') em horário de Brasília. `toISOString()` dá o dia de UTC: depois das 21h já é "amanhã". */
export function hojeBrasil(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Litros informados por alguém: número finito e maior que zero, senão null. */
export function litrosValidos(valor: unknown): number | null {
  const n = typeof valor === 'string' ? Number(valor.replace(',', '.')) : Number(valor);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * O que o SOLICITANTE pode informar no pedido feito pelo celular. Tudo o mais
 * (data, contrato, código do posto, token, litros abastecidos, status…) é do
 * sistema: aceitar o corpo inteiro deixava o pedido escolher a própria data
 * (e sair da cota do mês) ou nascer com litros negativos (e aumentar a cota).
 */
export function dadosDoPedidoDoSolicitante(body: any): Record<string, unknown> {
  const texto = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const km = Number(body?.km_hodometro);
  return {
    veiculo_id: texto(body?.veiculo_id, 40),
    // o solicitante pode escolher o posto: o serviço confere se o contrato vale para a secretaria dele
    contrato_id: texto(body?.contrato_id, 40),
    veiculo_placa: texto(body?.veiculo_placa, 12)?.toUpperCase(),
    veiculo_modelo: texto(body?.veiculo_modelo, 120),
    veiculo_categoria: body?.veiculo_categoria === 'AVULSO' || body?.veiculo_categoria === 'FROTA' ? body.veiculo_categoria : undefined,
    tipo_combustivel: texto(body?.tipo_combustivel, 30),
    quantidade_autorizada: body?.quantidade_autorizada,
    finalidade: texto(body?.finalidade, 300),
    observacoes: texto(body?.observacoes, 500),
    km_hodometro: Number.isFinite(km) && km > 0 ? km : undefined,
  };
}

/** Campos que o gestor pode corrigir num pedido ainda pendente. */
export const CAMPOS_EDITAVEIS_REQUISICAO = [
  'solicitante_nome', 'solicitante_cargo', 'unidade_id', 'veiculo_id', 'veiculo_placa', 'veiculo_modelo', 'veiculo_chassi',
  'veiculo_renavam', 'tipo_combustivel', 'quantidade_autorizada', 'finalidade', 'observacoes', 'km_hodometro',
] as const;

/**
 * Litros que o gestor libera ao autorizar: o que foi pedido, ou menos.
 * Nunca mais — para aumentar, o solicitante faz outro pedido (e passa pela cota).
 */
export function litrosLiberados(pedido: number, informado: unknown): { litros: number } | { erro: string } {
  if (informado === undefined || informado === null || informado === '') return { litros: pedido };
  const n = litrosValidos(informado);
  if (n === null) return { erro: 'Informe os litros liberados (maior que zero).' };
  if (n > pedido + 0.0005) return { erro: `Não é possível liberar mais do que foi pedido (${pedido.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} L).` };
  return { litros: n };
}

export type CategoriaVeiculo = 'FROTA' | 'AVULSO';

/** Categoria do veículo de um pedido; nos antigos (sem o campo), frota é quem tem veículo cadastrado vinculado. */
export function categoriaDoVeiculo(r: { veiculo_categoria?: string | null; veiculo_id?: string | null }): CategoriaVeiculo {
  if (r.veiculo_categoria === 'FROTA' || r.veiculo_categoria === 'AVULSO') return r.veiculo_categoria;
  return r.veiculo_id ? 'FROTA' : 'AVULSO';
}
