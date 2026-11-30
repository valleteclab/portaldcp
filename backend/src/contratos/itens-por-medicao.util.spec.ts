import { avaliarPassagemParaMedicao, ItemCandidato, ReservaDeRequisicao } from './itens-por-medicao.util';

// Caso real: 017/2026 DM Serviços — instalações (itens 7 a 12) na OS-0060/2026
const item = (n: number, qtd: number, extra: Partial<ItemCandidato> = {}): ItemCandidato => ({
  id: `item-${n}`,
  numero_item: n,
  descricao: `Instalação ${n}`,
  unidade_medida: 'SERVICO',
  quantidade_contratada: qtd,
  quantidade_empenhada: qtd,
  quantidade_entregue: 0,
  pagamento_por_medicao: false,
  ...extra,
});
const instalacoes = [item(7, 22), item(8, 13), item(9, 2), item(10, 1), item(11, 1), item(12, 8)];

const os0060 = (extra: Partial<NonNullable<ReservaDeRequisicao['ordem']>> = {}): ReservaDeRequisicao => ({
  requisicao_id: 'req-0289',
  requisicao_numero: 'REQ-0289/2026',
  requisicao_status: 'ORDEM_GERADA',
  itens: instalacoes.map((i) => ({ item_contrato_id: i.id, quantidade: i.quantidade_contratada })),
  ordem: {
    id: 'ordem-0060',
    numero: 'OS-0060/2026',
    status: 'ENVIADA',
    data_emissao: '2026-09-30',
    valor_total: 60950,
    tem_nota_fiscal: false,
    tem_recebimento: false,
    ...extra,
  },
});

describe('avaliarPassagemParaMedicao', () => {
  it('passa os itens 7 a 12 junto com a OS-0060 que os reserva', () => {
    const r = avaliarPassagemParaMedicao(instalacoes, [os0060()]);
    expect(r.pode).toBe(true);
    expect(r.ordens).toHaveLength(1);
    expect(r.ordens[0]).toMatchObject({ ordem_numero: 'OS-0060/2026', motivo: null, itens_numeros: [7, 8, 9, 10, 11, 12] });
    expect(r.itens.map((i) => i.quantidade_reservada)).toEqual([22, 13, 2, 1, 1, 8]);
  });

  it('item sem reserva passa sozinho', () => {
    const livre = item(7, 22, { quantidade_empenhada: 0 });
    const r = avaliarPassagemParaMedicao([livre], []);
    expect(r.pode).toBe(true);
    expect(r.ordens).toEqual([]);
  });

  it('não passa ordem com nota fiscal lançada', () => {
    const r = avaliarPassagemParaMedicao(instalacoes, [os0060({ tem_nota_fiscal: true })]);
    expect(r.pode).toBe(false);
    expect(r.ordens[0].motivo).toMatch(/nota fiscal/);
  });

  it('não passa ordem com recebimento ou já atendida', () => {
    expect(avaliarPassagemParaMedicao(instalacoes, [os0060({ tem_recebimento: true })]).pode).toBe(false);
    expect(avaliarPassagemParaMedicao(instalacoes, [os0060({ status: 'ATENDIDA_PARCIAL' })]).pode).toBe(false);
  });

  it('não passa ordem que mistura itens que ficam por fornecimento', () => {
    const r = avaliarPassagemParaMedicao(instalacoes.slice(0, 4), [os0060()]);
    expect(r.pode).toBe(false);
    expect(r.ordens[0].motivo).toMatch(/também tem itens/);
  });

  it('não passa requisição que ainda não virou ordem', () => {
    const pendente = { ...os0060(), requisicao_status: 'AGUARDANDO_AUTORIZACAO', ordem: null };
    const r = avaliarPassagemParaMedicao(instalacoes, [pendente]);
    expect(r.pode).toBe(false);
    expect(r.ordens[0].motivo).toMatch(/ainda não virou ordem/);
  });

  it('exige unidade Serviço, sem entrega e sem já ser medido', () => {
    expect(avaliarPassagemParaMedicao([item(7, 22, { unidade_medida: 'UNIDADE', quantidade_empenhada: 0 })], []).itens[0].motivo).toMatch(/unidade Serviço/);
    expect(avaliarPassagemParaMedicao([item(7, 22, { quantidade_entregue: 1, quantidade_empenhada: 0 })], []).itens[0].motivo).toMatch(/entrega/);
    expect(avaliarPassagemParaMedicao([item(7, 22, { pagamento_por_medicao: true, quantidade_empenhada: 0 })], []).itens[0].motivo).toMatch(/já é pago/);
  });

  it('recusa quando o reservado no item não bate com as requisições encontradas', () => {
    const r = avaliarPassagemParaMedicao([item(7, 22, { quantidade_empenhada: 30 })], []);
    expect(r.pode).toBe(false);
    expect(r.itens[0].motivo).toMatch(/suporte/);
  });

  it('nada selecionado não passa', () => {
    expect(avaliarPassagemParaMedicao([], []).pode).toBe(false);
  });
});
