/**
 * Relatório mensal de abastecimentos, linha a linha: o que foi PEDIDO, o que o
 * gestor LIBEROU e o que o posto de fato ABASTECEU — os três números lado a lado.
 * Função pura (sem banco) para a mesma conta servir à tela, à planilha e aos testes.
 */

export interface RequisicaoDoRelatorio {
  codigo: string;
  status: string;
  data_requisicao: string;
  data_abastecimento?: Date | string | null;
  solicitante_nome: string;
  solicitante_cargo?: string | null;
  veiculo_placa: string;
  veiculo_modelo?: string | null;
  tipo_combustivel: string;
  quantidade_solicitada?: number | string | null;
  quantidade_autorizada: number | string;
  quantidade_abastecida?: number | string | null;
  valor_total?: number | string | null;
  atendente_nome?: string | null;
  km_hodometro?: number | string | null;
  autorizado_por?: string | null;
}

export interface LinhaRelatorioAbastecimento {
  codigo: string;
  situacao: 'ABASTECIDO' | 'AGUARDANDO';
  data: string | null; // dia do abastecimento (Brasília) ou, se ainda não abasteceu, do pedido
  hora: string | null;
  solicitante: string;
  cargo: string;
  placa: string;
  veiculo: string;
  combustivel: string;
  pedido: number;
  liberado: number;
  abastecido: number;
  /** liberado − abastecido: o que foi autorizado e não entrou no tanque (volta ao saldo). */
  diferenca: number;
  preco_litro: number;
  valor: number;
  atendente: string;
  km: number | null;
  autorizado_por: string;
}

export interface Subtotal { nome: string; abastecimentos: number; pedido: number; liberado: number; abastecido: number; valor: number }

export interface RelatorioAbastecimentos {
  mes: string;
  linhas: LinhaRelatorioAbastecimento[];
  por_solicitante: Subtotal[];
  por_veiculo: Subtotal[];
  totais: { abastecimentos: number; aguardando: number; pedido: number; liberado: number; abastecido: number; diferenca: number; valor: number };
}

const n = (v: unknown) => Number(v) || 0;
const arred = (v: number, casas: number) => Math.round(v * 10 ** casas) / 10 ** casas;

function diaEHoraBrasil(d: Date | string | null | undefined): { data: string | null; hora: string | null } {
  if (!d) return { data: null, hora: null };
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return { data: null, hora: null };
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(dt).map((x) => [x.type, x.value]),
  );
  return { data: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
}

/**
 * `soAbastecidos`: versão do POSTO — só o que ele já abasteceu. A do gestor traz
 * também as autorizações ainda não usadas (situação "aguardando"), que não entram
 * nos totais de litros abastecidos nem no valor.
 */
export function montarRelatorioAbastecimentos(mes: string, requisicoes: RequisicaoDoRelatorio[], soAbastecidos = false): RelatorioAbastecimentos {
  const linhas: LinhaRelatorioAbastecimento[] = [];
  for (const r of requisicoes) {
    const abastecida = r.status === 'ABASTECIDO';
    if (!abastecida && (soAbastecidos || r.status !== 'AUTORIZADO')) continue;
    const liberado = n(r.quantidade_autorizada);
    const abastecido = abastecida ? n(r.quantidade_abastecida) : 0;
    const valor = abastecida ? n(r.valor_total) : 0;
    const quando = abastecida ? diaEHoraBrasil(r.data_abastecimento) : { data: null, hora: null };
    linhas.push({
      codigo: r.codigo,
      situacao: abastecida ? 'ABASTECIDO' : 'AGUARDANDO',
      data: quando.data ?? String(r.data_requisicao).slice(0, 10),
      hora: quando.hora,
      solicitante: r.solicitante_nome,
      cargo: r.solicitante_cargo || '',
      placa: r.veiculo_placa,
      veiculo: r.veiculo_modelo || '',
      combustivel: r.tipo_combustivel,
      pedido: n(r.quantidade_solicitada ?? r.quantidade_autorizada),
      liberado,
      abastecido,
      diferenca: abastecida ? arred(liberado - abastecido, 3) : 0,
      preco_litro: abastecido > 0 ? arred(valor / abastecido, 4) : 0,
      valor: arred(valor, 2),
      atendente: r.atendente_nome || '',
      km: r.km_hodometro != null && n(r.km_hodometro) > 0 ? n(r.km_hodometro) : null,
      autorizado_por: r.autorizado_por || '',
    });
  }
  // Por dia e hora; as que ainda aguardam abastecimento ficam no fim do dia do pedido
  const ordem = (l: LinhaRelatorioAbastecimento) => `${l.data ?? ''} ${l.hora ?? '99:99'} ${l.codigo}`;
  linhas.sort((a, b) => ordem(a).localeCompare(ordem(b)));

  const abastecidas = linhas.filter((l) => l.situacao === 'ABASTECIDO');
  const agrupar = (chave: (l: LinhaRelatorioAbastecimento) => string): Subtotal[] => {
    const mapa = new Map<string, Subtotal>();
    for (const l of abastecidas) {
      const k = chave(l);
      const s = mapa.get(k) ?? { nome: k, abastecimentos: 0, pedido: 0, liberado: 0, abastecido: 0, valor: 0 };
      s.abastecimentos += 1; s.pedido += l.pedido; s.liberado += l.liberado; s.abastecido += l.abastecido; s.valor += l.valor;
      mapa.set(k, s);
    }
    return [...mapa.values()]
      .map((s) => ({ ...s, pedido: arred(s.pedido, 3), liberado: arred(s.liberado, 3), abastecido: arred(s.abastecido, 3), valor: arred(s.valor, 2) }))
      .sort((a, b) => b.abastecido - a.abastecido || a.nome.localeCompare(b.nome));
  };
  const soma = (campo: 'pedido' | 'liberado' | 'abastecido' | 'diferenca' | 'valor') => abastecidas.reduce((s, l) => s + l[campo], 0);

  return {
    mes,
    linhas,
    por_solicitante: agrupar((l) => l.solicitante),
    por_veiculo: agrupar((l) => l.placa),
    totais: {
      abastecimentos: abastecidas.length,
      aguardando: linhas.length - abastecidas.length,
      pedido: arred(soma('pedido'), 3),
      liberado: arred(soma('liberado'), 3),
      abastecido: arred(soma('abastecido'), 3),
      diferenca: arred(soma('diferenca'), 3),
      valor: arred(soma('valor'), 2),
    },
  };
}

const num = (v: number, casas: number) => v.toFixed(casas).replace('.', ',');
/** Célula de CSV: aspas quando preciso e sem fórmula (texto começando por = + - @ vira texto). */
const celula = (v: string | number | null) => {
  let t = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t) && typeof v === 'string') t = `'${t}`;
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const dataBR = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

/** Planilha (CSV com ';' e BOM, abre direto no Excel em português). */
export function relatorioAbastecimentosCsv(rel: RelatorioAbastecimentos, titulo: string): string {
  const L: string[] = [];
  const [ano, m] = rel.mes.split('-');
  L.push(celula(titulo));
  L.push(`Abastecimentos de combustível;${m}/${ano}`);
  L.push('');
  L.push(['Data', 'Hora', 'Requisição', 'Situação', 'Solicitante', 'Cargo', 'Placa', 'Veículo', 'Combustível', 'Pedido (L)', 'Liberado (L)', 'Abastecido (L)', 'Diferença (L)', 'Preço/L', 'Valor (R$)', 'Atendente', 'Km', 'Autorizado por'].join(';'));
  for (const l of rel.linhas) {
    L.push([
      dataBR(l.data), l.hora ?? '', l.codigo, l.situacao === 'ABASTECIDO' ? 'Abastecido' : 'Aguardando abastecimento', l.solicitante, l.cargo, l.placa, l.veiculo, l.combustivel,
      num(l.pedido, 3), num(l.liberado, 3), l.situacao === 'ABASTECIDO' ? num(l.abastecido, 3) : '', l.situacao === 'ABASTECIDO' ? num(l.diferenca, 3) : '',
      l.preco_litro ? num(l.preco_litro, 4) : '', l.situacao === 'ABASTECIDO' ? num(l.valor, 2) : '', l.atendente, l.km ?? '', l.autorizado_por,
    ].map(celula).join(';'));
  }
  const t = rel.totais;
  L.push(['TOTAL ABASTECIDO', '', `${t.abastecimentos} abastecimento(s)`, '', '', '', '', '', '', num(t.pedido, 3), num(t.liberado, 3), num(t.abastecido, 3), num(t.diferenca, 3), '', num(t.valor, 2), '', '', ''].join(';'));
  const bloco = (nome: string, itens: Subtotal[]) => {
    L.push('');
    L.push([nome, 'Abastecimentos', 'Pedido (L)', 'Liberado (L)', 'Abastecido (L)', 'Valor (R$)'].join(';'));
    for (const s of itens) L.push([celula(s.nome), s.abastecimentos, num(s.pedido, 3), num(s.liberado, 3), num(s.abastecido, 3), num(s.valor, 2)].join(';'));
  };
  bloco('Por solicitante', rel.por_solicitante);
  bloco('Por veículo', rel.por_veiculo);
  return '﻿' + L.join('\n');
}
