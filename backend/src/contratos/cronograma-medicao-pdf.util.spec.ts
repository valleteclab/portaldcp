import { truncarMoedaReais2Casas } from './cronograma-medicao-pdf.util';

describe('truncarMoedaReais2Casas', () => {
  it('neutraliza ruído de ponto flutuante em saldos monetários', () => {
    const saldo = 744869.94 - 315593.61;

    expect(saldo).toBe(429276.32999999996);
    expect(truncarMoedaReais2Casas(saldo)).toBe(429276.33);
  });

  it('não tira centavo de saldo que veio de subtração (039/2023, 9ª medição)', () => {
    expect(truncarMoedaReais2Casas(1115.8499999999995)).toBe(1115.85);
    expect(truncarMoedaReais2Casas(6132.359999999997)).toBe(6132.36);
  });

  it('mantém o truncamento de frações reais além dos centavos', () => {
    expect(truncarMoedaReais2Casas(1.239)).toBe(1.23);
  });
});
