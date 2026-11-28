import { montarRelatorioAbastecimentos, relatorioAbastecimentosCsv, RequisicaoDoRelatorio } from './relatorio-abastecimentos';

const req = (o: Partial<RequisicaoDoRelatorio>): RequisicaoDoRelatorio => ({
  codigo: 'REQ-2026-0001', status: 'ABASTECIDO', data_requisicao: '2026-11-10', data_abastecimento: '2026-11-10T15:00:00Z',
  solicitante_nome: 'Marcos', veiculo_placa: 'AAA1A11', tipo_combustivel: 'DIESEL', quantidade_autorizada: 40, ...o,
});

describe('relatório de abastecimentos', () => {
  it('mostra pedido, liberado e abastecido lado a lado, com a diferença e o preço por litro', () => {
    const r = montarRelatorioAbastecimentos('2026-11', [req({ quantidade_solicitada: 50, quantidade_autorizada: 40, quantidade_abastecida: 38.5, valor_total: 238.315 })]);
    expect(r.linhas[0]).toMatchObject({ pedido: 50, liberado: 40, abastecido: 38.5, diferenca: 1.5, preco_litro: 6.19, valor: 238.32, data: '2026-11-10', hora: '12:00' });
    expect(r.totais).toEqual({ abastecimentos: 1, aguardando: 0, pedido: 50, liberado: 40, abastecido: 38.5, diferenca: 1.5, valor: 238.32 });
  });

  it('pedido antigo (sem quantidade_solicitada) vale o autorizado como pedido', () => {
    const r = montarRelatorioAbastecimentos('2026-11', [req({ quantidade_abastecida: 40, valor_total: 240 })]);
    expect(r.linhas[0]).toMatchObject({ pedido: 40, liberado: 40, abastecido: 40, diferenca: 0 });
  });

  it('gestor vê as autorizações ainda não usadas, fora dos totais; o posto não vê', () => {
    const lista = [
      req({ quantidade_abastecida: 30, valor_total: 180 }),
      req({ codigo: 'REQ-2026-0002', status: 'AUTORIZADO', data_abastecimento: null, quantidade_autorizada: 20 }),
      req({ codigo: 'REQ-2026-0003', status: 'PENDENTE', data_abastecimento: null }),
      req({ codigo: 'REQ-2026-0004', status: 'CANCELADO', data_abastecimento: null }),
    ];
    const gestor = montarRelatorioAbastecimentos('2026-11', lista);
    expect(gestor.linhas.map((l) => [l.codigo, l.situacao])).toEqual([['REQ-2026-0001', 'ABASTECIDO'], ['REQ-2026-0002', 'AGUARDANDO']]);
    expect(gestor.totais).toMatchObject({ abastecimentos: 1, aguardando: 1, liberado: 40, abastecido: 30, valor: 180 });
    const posto = montarRelatorioAbastecimentos('2026-11', lista, true);
    expect(posto.linhas.map((l) => l.codigo)).toEqual(['REQ-2026-0001']);
    expect(posto.totais.aguardando).toBe(0);
  });

  it('subtotais por solicitante e por veículo, do maior consumo para o menor', () => {
    const r = montarRelatorioAbastecimentos('2026-11', [
      req({ quantidade_abastecida: 10, valor_total: 60 }),
      req({ codigo: 'B', solicitante_nome: 'Ana', veiculo_placa: 'BBB2B22', quantidade_abastecida: 35, valor_total: 210 }),
      req({ codigo: 'C', quantidade_abastecida: 5.5, valor_total: 33 }),
    ]);
    expect(r.por_solicitante.map((s) => [s.nome, s.abastecimentos, s.abastecido, s.valor])).toEqual([['Ana', 1, 35, 210], ['Marcos', 2, 15.5, 93]]);
    expect(r.por_veiculo.map((s) => [s.nome, s.abastecido])).toEqual([['BBB2B22', 35], ['AAA1A11', 15.5]]);
  });

  it('abastecimento às 22h de Brasília fica no dia certo (não no dia seguinte de UTC)', () => {
    const r = montarRelatorioAbastecimentos('2026-11', [req({ data_abastecimento: '2026-11-11T01:30:00Z', quantidade_abastecida: 10, valor_total: 60 })]);
    expect(r.linhas[0]).toMatchObject({ data: '2026-11-10', hora: '22:30' });
  });

  it('planilha: vírgula decimal, total e texto que parece fórmula não vira fórmula', () => {
    const r = montarRelatorioAbastecimentos('2026-11', [req({ solicitante_nome: '=SOMA(A1)', atendente_nome: 'João; "Zé"', quantidade_abastecida: 38.5, valor_total: 238.32 })]);
    const csv = relatorioAbastecimentosCsv(r, 'Prefeitura de Teste');
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain("'=SOMA(A1)");
    expect(csv).toContain('"João; ""Zé"""');
    expect(csv).toContain('40,000;40,000;38,500;1,500;6,1901;238,32');
    expect(csv).toContain('TOTAL ABASTECIDO');
  });
});
