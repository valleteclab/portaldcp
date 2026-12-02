import { ErroSecretarias, limiteDaSecretaria, normalizarSecretarias, secretariaAtendida, sugerirSecretaria } from './secretarias-contrato';

const U = ['pmi', 'semsa', 'semed'];

describe('secretarias do contrato', () => {
  it('sem dona: contrato do órgão inteiro, como antes', () => {
    expect(normalizarSecretarias({}, U, 1000)).toEqual({ unidade_id: null, atende_todas: true, secretarias_atendidas: null });
    expect(secretariaAtendida({ unidade_id: null }, 'semsa')).toBe(true);
  });

  it('contrato da prefeitura atende todas, com orçamento por secretaria', () => {
    const c = normalizarSecretarias({ unidade_id: 'pmi', atende: 'TODAS', atendidas: [{ unidade_id: 'semsa', limite_valor: 400 }, { unidade_id: 'semed', limite_valor: null }] }, U, 1000);
    expect(c).toEqual({ unidade_id: 'pmi', atende_todas: true, secretarias_atendidas: [{ unidade_id: 'semsa', limite_valor: 400 }] });
    expect(secretariaAtendida(c, 'semed')).toBe(true);
    expect(limiteDaSecretaria(c, 'semsa')).toBe(400);
    expect(limiteDaSecretaria(c, 'semed')).toBeNull();
  });

  it('contrato de uma secretaria atende só a ela', () => {
    const c = normalizarSecretarias({ unidade_id: 'semed', atendidas: [{ unidade_id: 'semsa' }] }, U, 1000);
    expect(c).toEqual({ unidade_id: 'semed', atende_todas: false, secretarias_atendidas: [{ unidade_id: 'semed', limite_valor: null }] });
    expect(secretariaAtendida(c, 'semed')).toBe(true);
    expect(secretariaAtendida(c, 'semsa')).toBe(false);
    expect(secretariaAtendida(c, null)).toBe(false);
  });

  it('lista: a dona entra sozinha, e os limites não passam do valor do contrato', () => {
    const c = normalizarSecretarias({ unidade_id: 'semed', atende: 'LISTA', atendidas: [{ unidade_id: 'semsa', limite_valor: '300' }] }, U, 1000);
    expect(c.secretarias_atendidas).toEqual([{ unidade_id: 'semsa', limite_valor: 300 }, { unidade_id: 'semed', limite_valor: null }]);
    expect(() => normalizarSecretarias({ unidade_id: 'pmi', atende: 'TODAS', atendidas: [{ unidade_id: 'semsa', limite_valor: 700 }, { unidade_id: 'semed', limite_valor: 400 }] }, U, 1000)).toThrow(/passa do valor do contrato/);
    expect(() => normalizarSecretarias({ unidade_id: 'outra' }, U, 1000)).toThrow(ErroSecretarias);
    expect(() => normalizarSecretarias({ unidade_id: 'pmi', atende: 'LISTA', atendidas: [{ unidade_id: 'outra' }] }, U, 1000)).toThrow(/não é deste órgão/);
  });

  it('sugere a secretaria do contrato importado pela sigla do número ou pelo nome da unidade', () => {
    const unidades = [
      { id: 'pmi', sigla: 'PMI', nome: 'Prefeitura Municipal de Igarapé-Miri', principal: true },
      { id: 'semsa', sigla: 'SEMSA', nome: 'Fundo Municipal de Saúde' },
      { id: 'semed', sigla: 'SEMED', nome: 'Secretaria Municipal de Educação' },
    ];
    expect(sugerirSecretaria({ numero: '044/2026-SEMSA' }, unidades)).toEqual({ unidade_id: 'semsa', atende_todas: false });
    expect(sugerirSecretaria({ numero: '017.22.2024/2026-PMI' }, unidades)).toEqual({ unidade_id: 'pmi', atende_todas: true });
    expect(sugerirSecretaria({ numero: '12/2026', unidade_nome: 'FUNDO MUNICIPAL DE SAUDE' }, unidades)).toEqual({ unidade_id: 'semsa', atende_todas: false });
    // duas siglas no número, ou nenhum sinal: não chuta
    expect(sugerirSecretaria({ numero: '005.1/2025-PMI/SEMED-INEX' }, unidades)).toBeNull();
    expect(sugerirSecretaria({ numero: '12/2026' }, unidades)).toBeNull();
  });
});
