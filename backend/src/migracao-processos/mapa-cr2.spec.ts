import { categoriaPeloObjeto, itensLidosFecham, montarContratosCr2, slugDaEntidadeCr2 } from './mapa-cr2';

describe('migração: portal da transparência CR2', () => {
  it('endereço da entidade', () => {
    expect(slugDaEntidadeCr2('https://www.portalcr2.com.br/entidade/igarape-miri')).toBe('igarape-miri');
    expect(slugDaEntidadeCr2('https://www.portalcr2.com.br/entidade/igarape-miri/')).toBe('igarape-miri');
    expect(slugDaEntidadeCr2('Igarape-Miri')).toBe('igarape-miri');
    expect(slugDaEntidadeCr2('https://exemplo.com/outra coisa')).toBeNull();
    expect(slugDaEntidadeCr2('')).toBeNull();
  });

  const reg = (m: Record<string, unknown>) => ({ _id: 'c1', numero: '011/2025', ano: '2025', tipoContrato: 'Contrato', objeto: 'Obra', nomeRazaoSocial: 'J C LTDA', cpfCnpj: '17.345.335/0001-44', valor: 1000, dataVigenciaIN: '2025-04-14T10:00:00Z', dataVigenciaFIM: '2025-12-31T10:00:00Z', documento: '//cdn.bubble.io/f1/contrato.pdf', ...m }) as any;

  it('contrato com termos: a vigência de hoje considera as prorrogações', () => {
    const lista = montarContratosCr2(
      [
        reg({}),
        reg({ _id: 't2', tipoContrato: '2º aditivo de contrato', contratoOrigem: 'c1', dataVigenciaFIM: '2027-06-30T10:00:00Z', valor: 1250 }),
        reg({ _id: 't1', tipoContrato: '1º aditivo de contrato', contratoOrigem: 'c1', dataVigenciaFIM: '2026-12-31T10:00:00Z', valor_inalterado: true }),
        reg({ _id: 'ap', tipoContrato: 'Termo de Apostilamento', contratoOrigem: 'c1', dataVigenciaFIM: '2025-12-31T10:00:00Z', valor_inalterado: true }),
        reg({ _id: 'apagado', tipoContrato: '3º aditivo de contrato', contratoOrigem: 'c1', dataVigenciaFIM: '2030-01-01T10:00:00Z', deletado: true }),
        reg({ _id: 'c2', numero: '012/2025' }),
      ],
      '2026-11-30',
    );
    expect(lista.map((c) => c.id)).toEqual(['c1', 'c2']);
    const [c1, c2] = lista;
    expect(c1).toMatchObject({ numero: '011/2025', documento_contratado: '17345335000144', valor: 1000, vigencia_fim_original: '2025-12-31', vigencia_fim: '2027-06-30', vigente: true, pdf: 'https://cdn.bubble.io/f1/contrato.pdf' });
    expect(c1.termos.map((t) => [t.rotulo, t.tipo, t.valor])).toEqual([
      ['1º aditivo de contrato', 'ADITIVO_PRAZO', null],
      ['2º aditivo de contrato', 'ADITIVO_PRAZO_VALOR', 1250],
      ['Termo de Apostilamento', 'APOSTILAMENTO', null],
    ]);
    // sem termo, venceu pela data original
    expect(c2).toMatchObject({ vigencia_fim: '2025-12-31', vigente: false, termos: [] });
  });

  it('vigência indefinida conta como vigente; valor indefinido vira zero', () => {
    const [c] = montarContratosCr2([reg({ fim_vigencia_indefinido: true, valor_indefinido: true, valor: 99 })], '2026-11-30');
    expect(c).toMatchObject({ vigente: true, vigencia_fim: null, valor: 0 });
  });

  it('categoria pelo objeto e itens lidos do PDF', () => {
    expect(['Aquisição de pneus', 'Construção da creche', 'Prestação de serviços de limpeza', 'Locação de imóvel para a escola', 'Elaboração de projetos de engenharia'].map(categoriaPeloObjeto)).toEqual(['COMPRAS', 'OBRAS', 'SERVICOS', 'LOCACAO', 'SERVICOS_ENGENHARIA']);
    expect(itensLidosFecham([{ quantidade: 10, valor_unitario: 50 }, { quantidade: 1, valor_unitario: 495 }], 1000)).toBe(true);
    expect(itensLidosFecham([{ quantidade: 12, valor_unitario: 100, quantidade_meses: 1, valor_total: 1200 }], 1200)).toBe(true);
    expect(itensLidosFecham([{ quantidade: 10, valor_unitario: 50 }], 1000)).toBe(false);
    expect(itensLidosFecham([], 1000)).toBe(false);
  });
});
