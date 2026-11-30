import { contratoParecido, gruposDoNumero, numerosBatem, processoParecido } from './duplicidade';

describe('migração: duplicidade com cadastro manual', () => {
  it('números escritos de jeitos diferentes batem; números diferentes não', () => {
    expect(gruposDoNumero('PA nº 034.1/2025-INEX')).toEqual(['34', '1', '2025']);
    expect(numerosBatem('034.1/2025', 'CONTRATO Nº 034.1.2025-INEX-PMI')).toBe(true);
    expect(numerosBatem('133/2026', 'PROCESSO ADMINISTRATIVO Nº 133/2026')).toBe(true);
    expect(numerosBatem('133', '133/2026', 2026)).toBe(true); // um lado sem o ano
    expect(numerosBatem('133/26', '133', 2026)).toBe(true);
    expect(numerosBatem('133', '133/2025', 2026)).toBe(false); // ano de outro exercício
    expect(numerosBatem('133/2026', '134/2026')).toBe(false);
    expect(numerosBatem('2026', '133/2026', 2026)).toBe(false);
    expect(numerosBatem('sem número', 'S/N')).toBe(false);
    expect(numerosBatem('', '133')).toBe(false);
  });

  const processos = [
    { id: 'p1', numero_processo: '133/2026', numero_edital: '90003/2026', modalidade: 'PREGAO_ELETRONICO', numero_controle_pncp: null },
    { id: 'p2', numero_processo: '2026/00050', numero_edital: '17/2026', modalidade: 'INEXIGIBILIDADE', numero_controle_pncp: '05191333000169-1-000099/2026' },
  ];
  const pncp = (m: Record<string, unknown>) => ({ numeroControle: 'x-1-000001/2026', processo: null, numeroCompra: null, ano: 2026, modalidade: 'PREGAO_ELETRONICO', ...m }) as any;

  it('processo: pelo número de controle, pelo número do processo ou pelo número do edital — na mesma modalidade', () => {
    expect(processoParecido(pncp({ numeroControle: '05191333000169-1-000099/2026', modalidade: 'DISPENSA_ELETRONICA' }), processos)).toMatchObject({ id: 'p2' });
    expect(processoParecido(pncp({ processo: 'PROCESSO ADMINISTRATIVO Nº 133/2026' }), processos)).toMatchObject({ id: 'p1', numero: '133/2026' });
    expect(processoParecido(pncp({ processo: '999', numeroCompra: '90003' }), processos)).toMatchObject({ id: 'p1' });
    // mesmo número em OUTRA modalidade não é o mesmo processo
    expect(processoParecido(pncp({ processo: '133/2026', modalidade: 'INEXIGIBILIDADE' }), processos)).toBeNull();
    expect(processoParecido(pncp({ processo: '500/2026', numeroCompra: '1' }), processos)).toBeNull();
  });

  const contratos = [
    { id: 'c1', numero_contrato: '034.1/2025', fornecedor_documento: '07.595.701/0001-60', valor_inicial: 13800, data_assinatura: '2026-01-01', numero_controle_pncp: null },
    { id: 'c2', numero_contrato: 'S/N', fornecedor_documento: '11222333000181', valor_inicial: 5000, data_assinatura: '2026-03-10', numero_controle_pncp: null },
  ];
  const ct = (m: Record<string, unknown>) => ({ numeroControle: 'x-2-000001/2026', numero: '1', fornecedorDocumento: '07595701000160', valor: 1, assinatura: null, ano: 2026, ...m }) as any;

  it('contrato: mesmo contratado com número parecido, ou com mesmo valor e mesma assinatura', () => {
    expect(contratoParecido(ct({ numero: '034.1.2025-INEX-PMI' }), contratos)).toMatchObject({ id: 'c1' });
    expect(contratoParecido(ct({ fornecedorDocumento: '11222333000181', numero: '77/2026', valor: 5000, assinatura: '2026-03-10' }), contratos)).toMatchObject({ id: 'c2' });
    // mesmo número com OUTRO contratado não é o mesmo contrato
    expect(contratoParecido(ct({ numero: '034.1/2025', fornecedorDocumento: '99999999000199' }), contratos)).toBeNull();
    // mesmo contratado, mesmo valor, outra data
    expect(contratoParecido(ct({ fornecedorDocumento: '11222333000181', numero: '77/2026', valor: 5000, assinatura: '2026-04-10' }), contratos)).toBeNull();
  });
});
