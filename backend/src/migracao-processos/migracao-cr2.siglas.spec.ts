import { siglasDoNumero } from './migracao-cr2.service';

describe('portal CR2: siglas do número do contrato', () => {
  it('separa a secretaria das marcas de modalidade', () => {
    expect([...siglasDoNumero('014.02/2026-SECULT')]).toEqual(['SECULT']);
    expect([...siglasDoNumero('014.2-PMI')]).toEqual(['PMI']);
    expect([...siglasDoNumero('034.2.2025/2026-INEX-SEMED')]).toEqual(['SEMED']);
    expect(siglasDoNumero('12/2025').size).toBe(0);
    expect(siglasDoNumero('CONTRATO ADMINISTRATIVO Nº 03.6/2025').size).toBe(0);
  });
});
