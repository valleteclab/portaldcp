/**
 * Itens pagos por medição em contrato por item e quantidade.
 *
 * Contrato que mistura fornecimento e serviço (017/2026, DM Serviços: aparelhos
 * de ar-condicionado + instalação): os aparelhos seguem pela ordem de
 * fornecimento e os itens de serviço marcados passam a ser pagos por medição.
 * O saldo do item fica num lugar só — ou na lista de itens do contrato (ordem),
 * ou no cronograma (medição) — nunca nos dois.
 *
 * Esta função só decide; quem grava é ItensPorMedicaoService.
 */

export const STATUS_ORDEM_QUE_PASSA = ['EMITIDA', 'ENVIADA', 'EM_ATENDIMENTO'];

export interface ItemCandidato {
  id: string;
  numero_item: number;
  descricao: string;
  unidade_medida: string;
  quantidade_contratada: number;
  quantidade_empenhada: number;
  quantidade_entregue: number;
  pagamento_por_medicao: boolean;
}

/** Requisição que reserva saldo de algum item selecionado. */
export interface ReservaDeRequisicao {
  requisicao_id: string;
  requisicao_numero: string;
  requisicao_status: string;
  itens: Array<{ item_contrato_id: string; quantidade: number }>;
  ordem: {
    id: string;
    numero: string;
    status: string;
    data_emissao: string | null;
    valor_total: number;
    tem_nota_fiscal: boolean;
    tem_recebimento: boolean;
  } | null;
}

export interface AvaliacaoItem {
  id: string;
  numero_item: number;
  descricao: string;
  /** Quantidade reservada nas ordens que passam junto. */
  quantidade_reservada: number;
  motivo: string | null;
}

export interface AvaliacaoOrdem {
  requisicao_id: string;
  requisicao_numero: string;
  ordem_id: string | null;
  ordem_numero: string | null;
  data_emissao: string | null;
  valor_total: number;
  itens_numeros: number[];
  motivo: string | null;
}

export interface AvaliacaoPassagem {
  pode: boolean;
  itens: AvaliacaoItem[];
  /** Ordens já emitidas que passam para medição junto com os itens. */
  ordens: AvaliacaoOrdem[];
}

const TOLERANCIA = 0.0001;

export function avaliarPassagemParaMedicao(
  selecionados: ItemCandidato[],
  reservas: ReservaDeRequisicao[],
): AvaliacaoPassagem {
  const idsSelecionados = new Set(selecionados.map((i) => i.id));
  const numeroPorId = new Map(selecionados.map((i) => [i.id, i.numero_item]));

  const ordens: AvaliacaoOrdem[] = reservas.map((r) => {
    const itensNumeros = r.itens
      .filter((i) => idsSelecionados.has(i.item_contrato_id))
      .map((i) => numeroPorId.get(i.item_contrato_id)!)
      .sort((a, b) => a - b);
    const base = {
      requisicao_id: r.requisicao_id,
      requisicao_numero: r.requisicao_numero,
      ordem_id: r.ordem?.id ?? null,
      ordem_numero: r.ordem?.numero ?? null,
      data_emissao: r.ordem?.data_emissao ?? null,
      valor_total: r.ordem?.valor_total ?? 0,
      itens_numeros: itensNumeros,
    };
    if (!r.ordem) {
      return {
        ...base,
        motivo:
          `A requisição ${r.requisicao_numero} (${r.requisicao_status}) reserva saldo destes itens e ainda não virou ordem. ` +
          'Conclua ou cancele a requisição antes.',
      };
    }
    const nomeOrdem = r.ordem.numero;
    if (!STATUS_ORDEM_QUE_PASSA.includes(r.ordem.status)) {
      return { ...base, motivo: `A ordem ${nomeOrdem} está ${r.ordem.status} e não pode passar para medição.` };
    }
    if (r.ordem.tem_nota_fiscal) {
      return { ...base, motivo: `A ordem ${nomeOrdem} já tem nota fiscal lançada; ela continua pela ordem.` };
    }
    if (r.ordem.tem_recebimento) {
      return { ...base, motivo: `A ordem ${nomeOrdem} já tem recebimento registrado; ela continua pela ordem.` };
    }
    const deFora = r.itens.filter((i) => !idsSelecionados.has(i.item_contrato_id));
    if (deFora.length > 0) {
      return {
        ...base,
        motivo:
          `A ordem ${nomeOrdem} também tem itens que não estão sendo passados para medição. ` +
          'Selecione todos os itens dela ou mantenha a ordem como está.',
      };
    }
    return { ...base, motivo: null };
  });

  const itens: AvaliacaoItem[] = selecionados.map((item) => {
    const reservado = reservas.reduce(
      (soma, r) =>
        soma +
        r.itens
          .filter((i) => i.item_contrato_id === item.id)
          .reduce((s, i) => s + Number(i.quantidade || 0), 0),
      0,
    );
    const base = {
      id: item.id,
      numero_item: item.numero_item,
      descricao: item.descricao,
      quantidade_reservada: reservado,
    };
    if (item.pagamento_por_medicao) {
      return { ...base, motivo: `O item ${item.numero_item} já é pago por medição.` };
    }
    if (String(item.unidade_medida).toUpperCase() !== 'SERVICO') {
      return {
        ...base,
        motivo: `O item ${item.numero_item} não tem unidade Serviço. Corrija a unidade do item antes.`,
      };
    }
    if (Number(item.quantidade_entregue) > TOLERANCIA) {
      return { ...base, motivo: `O item ${item.numero_item} já tem entrega registrada.` };
    }
    // O que está reservado no item tem que ser exatamente o das requisições
    // encontradas — senão sobraria (ou faltaria) reserva depois da passagem.
    if (Math.abs(Number(item.quantidade_empenhada) - reservado) > TOLERANCIA) {
      return {
        ...base,
        motivo:
          `O item ${item.numero_item} tem ${Number(item.quantidade_empenhada)} reservado, mas as requisições encontradas somam ${reservado}. ` +
          'Acione o suporte para conferir o saldo.',
      };
    }
    return { ...base, motivo: null };
  });

  const pode =
    selecionados.length > 0 &&
    itens.every((i) => i.motivo === null) &&
    ordens.every((o) => o.motivo === null);

  return { pode, itens, ordens };
}
