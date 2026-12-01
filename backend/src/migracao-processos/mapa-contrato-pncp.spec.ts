import {
  itensDoCronogramaMigrado,
  categoriaDoContratoPncp, contratoParaImportar, itensDoContratoMigrado, lerNumeroControleContrato, modalidadeExecucaoDaCategoria,
  numeroDoContratoPncp, situacaoDoContrato, tipoDoContratoPncp, unidadeDoItemContrato, valorDoContratoPncp,
} from './mapa-contrato-pncp';

const base: any = { numeroControlePNCP: '05191333000169-2-000023/2026', anoContrato: 2026, sequencialContrato: 23, niFornecedor: '07595701000160', dataVigenciaInicio: '2026-01-01', dataVigenciaFim: '2026-12-31', valorInicial: 1000, valorGlobal: 1000 };

describe('migração de contratos: tradução do PNCP', () => {
  it('número de controle: contrato é "-2-"; compra não serve', () => {
    expect(lerNumeroControleContrato('05191333000169-2-000023/2026')).toEqual({ cnpj: '05191333000169', sequencial: 23, ano: 2026 });
    expect(lerNumeroControleContrato('05191333000169-1-000023/2026')).toBeNull();
    expect(lerNumeroControleContrato('lixo')).toBeNull();
  });

  it('categoria, forma de execução e tipo', () => {
    expect(['Compras', 'Serviços', 'Obras', 'Serviços de Engenharia', 'Locação Imóveis', 'Informática (TIC)'].map((n) => categoriaDoContratoPncp(n)))
      .toEqual(['COMPRAS', 'SERVICOS', 'OBRAS', 'SERVICOS_ENGENHARIA', 'LOCACAO', 'SERVICOS']);
    expect((['COMPRAS', 'SERVICOS', 'OBRAS', 'LOCACAO'] as const).map(modalidadeExecucaoDaCategoria)).toEqual(['ITEM_QUANTIDADE', 'MEDICAO', 'MEDICAO', 'CONTINUADO']);
    expect(['Contrato (termo inicial)', 'Empenho', 'Carta Contrato', 'Outros'].map((n) => tipoDoContratoPncp(n))).toEqual(['CONTRATO', 'NOTA_EMPENHO', 'CARTA_CONTRATO', 'CONTRATO']);
  });

  it('situação de hoje: vigente, encerrado, rescindido, e o que os termos mudam', () => {
    expect(situacaoDoContrato(base, [], '2026-11-30')).toMatchObject({ status: 'VIGENTE', vigencia_fim: '2026-12-31', valor_acrescimos: 0 });
    expect(situacaoDoContrato(base, [], '2027-01-01').status).toBe('ENCERRADO');
    // aditivo de prazo e de valor
    const aditado = situacaoDoContrato(base, [{ sequencialTermoContrato: 1, tipoTermoContratoNome: 'Termo Aditivo', dataVigenciaFim: '2027-06-30', valorAcrescido: 250 }], '2027-01-01');
    expect(aditado).toMatchObject({ status: 'VIGENTE', vigencia_fim: '2027-06-30', valor_acrescimos: 250, valor_supressoes: 0 });
    expect(aditado.termos).toHaveLength(1);
    // rescisão vale mais que a data
    expect(situacaoDoContrato(base, [{ sequencialTermoContrato: 1, tipoTermoContratoNome: 'Termo de Rescisão', dataVigenciaFim: '2027-11-03' }], '2026-11-30'))
      .toMatchObject({ status: 'RESCINDIDO', vigencia_fim: '2026-12-31' });
  });

  it('o que não se importa', () => {
    expect(contratoParaImportar(base).importavel).toBe(true);
    // "receita" no PNCP costuma ser erro de preenchimento: importa (com aviso), não bloqueia
    expect(contratoParaImportar({ ...base, receita: true }).importavel).toBe(true);
    expect(contratoParaImportar({ ...base, niFornecedor: '' }).importavel).toBe(false);
    expect(contratoParaImportar({ ...base, dataVigenciaFim: null }).importavel).toBe(false);
    expect(contratoParaImportar({ ...base, valorInicial: 0, valorGlobal: 0 }).importavel).toBe(false);
  });

  it('número do contrato sem o rótulo repetido', () => {
    expect(numeroDoContratoPncp({ ...base, numeroContratoEmpenho: 'CONTRATO Nº 034.1.2025-INEX-PMI' })).toBe('034.1.2025-INEX-PMI');
    expect(numeroDoContratoPncp({ ...base, numeroContratoEmpenho: '005.1' })).toBe('005.1');
    expect(numeroDoContratoPncp({ ...base, numeroContratoEmpenho: '' })).toBe('PNCP 23/2026');
  });

  it('itens: os da licitação só quando a soma fecha com o contrato', () => {
    const vencidos = [
      { item_licitacao_id: 'a', numero_item: 1, descricao: 'Papel', unidade: 'Resma', quantidade: 60, valor_unitario: 10 },
      { item_licitacao_id: 'b', numero_item: 2, descricao: 'Caneta', unidade: 'UN', quantidade: 400, valor_unitario: 1 },
    ];
    const fecha = itensDoContratoMigrado(base, vencidos);
    expect(fecha.daLicitacao).toBe(true);
    expect(fecha.itens.map((i) => [i.item_licitacao_id, i.valor_total])).toEqual([['a', 600], ['b', 400]]);
    // não fecha (contratou parte): item único com o objeto
    const naoFecha = itensDoContratoMigrado({ ...base, valorInicial: 700, valorGlobal: 700, objetoContrato: 'Material de expediente' }, vencidos);
    expect(naoFecha).toEqual({ daLicitacao: false, itens: [{ item_licitacao_id: null, descricao: 'Material de expediente', unidade: 'GLOBAL', quantidade: 1, valor_unitario: 700, valor_total: 700 }] });
    // sem itens vencidos e com parcelas mensais que fecham: item mensal
    const mensal = itensDoContratoMigrado({ ...base, valorInicial: 1200, valorGlobal: 1200, numeroParcelas: 12, valorParcela: 100, objetoContrato: 'Locação de imóvel' }, []);
    expect(mensal.itens[0]).toMatchObject({ unidade: 'MES', quantidade: 12, valor_unitario: 100, valor_total: 1200 });
  });

  it('valor do contrato: o inicial — menos quando o órgão pôs ali a parcela', () => {
    expect(valorDoContratoPncp({ ...base, valorInicial: 8000, valorParcela: 8000, numeroParcelas: 12, valorGlobal: 96000 })).toBe(96000);
    // aditivo de valor aumenta o global: o contrato assinado segue valendo o inicial
    expect(valorDoContratoPncp({ ...base, valorInicial: 1000, valorParcela: 1000, numeroParcelas: 1, valorGlobal: 1250 })).toBe(1000);
    // global digitado errado (100 vezes menor) não substitui o inicial
    expect(valorDoContratoPncp({ ...base, valorInicial: 4354653.01, valorParcela: 4354653.01, numeroParcelas: 1, valorGlobal: 43546.53 })).toBe(4354653.01);
    expect(valorDoContratoPncp({ ...base, valorInicial: 0, valorGlobal: 500 })).toBe(500);
    const mensal = itensDoContratoMigrado({ ...base, valorInicial: 8000, valorParcela: 8000, numeroParcelas: 12, valorGlobal: 96000, objetoContrato: 'Locação' }, []);
    expect(mensal.itens[0]).toMatchObject({ unidade: 'MES', quantidade: 12, valor_unitario: 8000, valor_total: 96000 });
  });

  it('unidade do item', () => {
    expect(['UN', 'Resma', 'M²', 'kg', 'HORA', 'Mês', 'Serviço', 'LITRO'].map((u) => unidadeDoItemContrato(u))).toEqual(['UNIDADE', 'UNIDADE', 'METRO_QUADRADO', 'QUILOGRAMA', 'HORA', 'MES', 'SERVICO', 'LITRO']);
  });

  it('cronograma: valor unitário de milhão vira item em percentual', () => {
    const pequeno = [{ item_licitacao_id: 'a', descricao: 'Serviço', unidade: 'UN', quantidade: 2, valor_unitario: 500000, valor_total: 1000000 }];
    expect(itensDoCronogramaMigrado(base, pequeno)).toEqual({ itens: pequeno, emPercentual: false });
    const obra = itensDoCronogramaMigrado({ ...base, objetoContrato: 'Construção da creche' }, [{ item_licitacao_id: null, descricao: 'x', unidade: 'GLOBAL', quantidade: 1, valor_unitario: 5083175.55, valor_total: 5083175.55 }]);
    expect(obra.emPercentual).toBe(true);
    expect(obra.itens).toHaveLength(1);
    expect(obra.itens[0]).toMatchObject({ descricao: 'Construção da creche', unidade: '%', quantidade: 100, valor_total: 5083175.55 });
    expect(obra.itens[0].valor_unitario).toBeCloseTo(50831.7555, 4);
  });
});
