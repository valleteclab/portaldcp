import { ErroSecretarias, cotaDoItem, limiteDaSecretaria, normalizarCotasItens, normalizarSecretarias, secretariaAtendida, sugerirSecretaria } from './secretarias-contrato';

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

  it('quantidade por item: quem ficou sem quantidade num item distribuído não pede; item sem linha é livre', () => {
    const itens = [{ id: 'note', quantidade_contratada: 60, descricao: 'Notebook' }, { id: 'monitor', quantidade_contratada: 40, descricao: 'Monitor' }, { id: 'mouse', quantidade_contratada: 100, descricao: 'Mouse' }];
    const cotas = normalizarCotasItens(
      [{ item_contrato_id: 'note', unidade_id: 'semsa', quantidade: 10 }, { item_contrato_id: 'note', unidade_id: 'semed', quantidade: '30' }, { item_contrato_id: 'note', unidade_id: 'pmi', quantidade: 20 },
       { item_contrato_id: 'monitor', unidade_id: 'semsa', quantidade: 10 }, { item_contrato_id: 'monitor', unidade_id: 'semed', quantidade: 20 }, { item_contrato_id: 'monitor', unidade_id: 'pmi', quantidade: '' }],
      U, itens);
    expect(cotas).toHaveLength(5);
    // a prefeitura (pmi) é a dona: a quantidade dela é a geral
    expect(cotaDoItem(cotas, 'note', 'semsa', 'pmi')).toMatchObject({ quantidade: 10, geral: false });
    expect(cotaDoItem(cotas, 'note', 'pmi', 'pmi')).toMatchObject({ quantidade: 20, geral: true, comLinha: ['semsa', 'semed'] });
    // secretaria sem linha usa a quantidade geral da prefeitura
    expect(cotaDoItem(cotas, 'note', 'secult', 'pmi')).toMatchObject({ quantidade: 20, geral: true });
    // monitor: a prefeitura ficou sem, então nem ela nem quem não tem linha pede
    expect(cotaDoItem(cotas, 'monitor', 'pmi', 'pmi')).toMatchObject({ quantidade: 0, geral: true });
    expect(cotaDoItem(cotas, 'monitor', 'secult', 'pmi')).toMatchObject({ quantidade: 0, geral: true });
    expect(cotaDoItem(cotas, 'monitor', 'semed', 'pmi')).toMatchObject({ quantidade: 20, geral: false });
    expect(cotaDoItem(cotas, 'mouse', 'pmi', 'pmi')).toBeNull(); // não distribuído: livre
    expect(() => normalizarCotasItens([{ item_contrato_id: 'note', unidade_id: 'semsa', quantidade: 40 }, { item_contrato_id: 'note', unidade_id: 'semed', quantidade: 30 }], U, itens)).toThrow(/passa do contratado/);
    expect(() => normalizarCotasItens([{ item_contrato_id: 'note', unidade_id: 'outra', quantidade: 1 }], U, itens)).toThrow(/não atende/);
    expect(() => normalizarCotasItens([{ item_contrato_id: 'x', unidade_id: 'semsa', quantidade: 1 }], U, itens)).toThrow(/não é deste contrato/);
    expect(normalizarCotasItens([], U, itens)).toBeNull();
  });
});
