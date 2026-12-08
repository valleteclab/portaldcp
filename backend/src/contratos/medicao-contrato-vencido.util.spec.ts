import { medicaoPermitidaEmContratoVencido } from './medicao-contrato-vencido.util';

// 058/2023 2ªAD (P&F): vigência até 05/12/2026
const contrato = { numero_contrato: '058/2023 2ªAD', data_vigencia_fim: '2026-12-05' };

describe('medicaoPermitidaEmContratoVencido', () => {
  it('permite medir serviço prestado até o fim da vigência', () => {
    expect(medicaoPermitidaEmContratoVencido(contrato, '2026-12-05')).toEqual({ permitido: true });
    expect(medicaoPermitidaEmContratoVencido(contrato, '2026-11-30')).toEqual({ permitido: true });
  });

  it('aceita data com hora e Date', () => {
    expect(medicaoPermitidaEmContratoVencido(contrato, '2026-12-05T00:00:00.000Z').permitido).toBe(true);
    expect(medicaoPermitidaEmContratoVencido({ ...contrato, data_vigencia_fim: new Date('2026-12-05') }, '2026-12-05').permitido).toBe(true);
  });

  it('recusa período que passa do fim da vigência, com a data na mensagem', () => {
    const r = medicaoPermitidaEmContratoVencido(contrato, '2026-12-06');
    expect(r.permitido).toBe(false);
    if (!r.permitido) expect(r.motivo).toMatch(/05\/12\/2026/);
  });

  it('recusa sem período ou sem fim de vigência', () => {
    expect(medicaoPermitidaEmContratoVencido(contrato, null).permitido).toBe(false);
    expect(medicaoPermitidaEmContratoVencido({ numero_contrato: 'x', data_vigencia_fim: null }, '2026-12-01').permitido).toBe(false);
  });
});
