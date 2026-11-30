import { chaveDeAcessoDoXml, chaveDeAcessoValida, conferirPares, itensPendentes, parecenca, relacionarItensDaNota } from './relacionar-itens-nota';

const item = (id: string, descricao: string, pendente: number, valor: number, tipo = 'CONSUMO') =>
  ({ item_contrato_id: id, descricao, unidade_medida: 'UN', tipo_item: tipo, pendente, valor_unitario: valor });
const prod = (xProd: string, qCom: number, vUnCom: number) => ({ xProd, qCom, vUnCom, uCom: 'UN', vProd: qCom * vUnCom });

describe('recebimento simples: relacionar itens da nota aos da ordem', () => {
  it('só entram os itens da ordem com saldo a entregar', () => {
    const p = itensPendentes([
      { item_contrato_id: 'a', descricao: 'Gás', quantidade: 10, quantidade_entregue: 4, valor_unitario: 140 },
      { item_contrato_id: 'b', descricao: 'Água', quantidade: 5, quantidade_entregue: 5, valor_unitario: 10 },
    ]);
    expect(p).toEqual([{ item_contrato_id: 'a', descricao: 'Gás', unidade_medida: '', tipo_item: 'CONSUMO', pendente: 6, valor_unitario: 140 }]);
  });

  it('descrição igual (nota enviada só em PDF copia a da ordem)', () => {
    const r = relacionarItensDaNota([prod('Água mineral 20L', 10, 12), prod('Gás GLP 13kg', 6, 140)], [item('g', 'GÁS GLP 13KG', 6, 140), item('a', 'Água Mineral 20 L', 10, 12)]);
    expect(r.map((x) => [x.item_contrato_id, x.criterio])).toEqual([['a', 'PRECO'], ['g', 'DESCRICAO']]);
  });

  it('nota e ordem com um item só: liga mesmo com nomes diferentes', () => {
    const r = relacionarItensDaNota([prod('GLP ENVASADO EM BOTIJAO 13KG', 6, 140)], [item('g', 'Recarga de gás de cozinha', 6, 139.5)]);
    expect(r[0]).toMatchObject({ item_contrato_id: 'g', criterio: 'UNICO', quantidade: 6, valor_total: 840 });
  });

  it('pelo preço unitário, quando só um item tem aquele preço e comporta a quantidade', () => {
    const r = relacionarItensDaNota([prod('BOTIJAO P13', 6, 140), prod('GALAO 20L', 10, 12)], [item('a', 'Água mineral', 10, 12), item('g', 'Gás de cozinha', 6, 140)]);
    expect(r.map((x) => x.item_contrato_id)).toEqual(['g', 'a']);
  });

  it('preço empatado não decide: fica para a pessoa escolher', () => {
    const r = relacionarItensDaNota([prod('CANETA AZ', 10, 2), prod('CANETA PT', 10, 2)], [item('1', 'Esferográfica cor 1', 10, 2), item('2', 'Esferográfica cor 2', 10, 2)]);
    expect(r.map((x) => x.item_contrato_id)).toEqual([null, null]);
  });

  it('descrição parecida e sem empate', () => {
    const r = relacionarItensDaNota([prod('PAPEL SULFITE A4 75G RESMA', 20, 25), prod('TONER HP 85A', 2, 90)], [item('t', 'Toner para impressora HP 85A', 2, 95), item('p', 'Resma de papel sulfite A4', 20, 24)]);
    expect(r.map((x) => [x.item_contrato_id, x.criterio])).toEqual([['p', 'PARECIDO'], ['t', 'PARECIDO']]);
    expect(parecenca('Água mineral', 'Gás de cozinha')).toBe(0);
  });

  it('um item da ordem não serve a dois produtos da nota', () => {
    const r = relacionarItensDaNota([prod('Gás GLP 13kg', 3, 140), prod('Gás GLP 13kg', 3, 140)], [item('g', 'Gás GLP 13kg', 6, 140)]);
    expect(r.map((x) => x.item_contrato_id)).toEqual(['g', null]);
  });
});

describe('recebimento simples: conferência dos pares', () => {
  const pend = [item('g', 'Gás', 6, 140), item('m', 'Mesa', 2, 500, 'PERMANENTE')];
  const prods = relacionarItensDaNota([prod('Gás', 6, 140)], [pend[0]]);
  it('tudo certo', () => expect(conferirPares(prods, pend, [{ produto_nf_index: 1, item_contrato_id: 'g' }])).toBeNull());
  it('produto sem par', () => expect(conferirPares(prods, pend, [])).toMatch(/Indique a qual item/));
  it('item que não é desta ordem', () => expect(conferirPares(prods, pend, [{ produto_nf_index: 1, item_contrato_id: 'x' }])).toMatch(/não está pendente/));
  it('bem permanente vai para Recebimentos', () => expect(conferirPares(prods, pend, [{ produto_nf_index: 1, item_contrato_id: 'm' }])).toMatch(/patrimônio/));
  it('nota com mais do que falta entregar', () => {
    const muito = relacionarItensDaNota([prod('Gás', 7, 140)], [pend[0]]);
    expect(conferirPares(muito, pend, [{ produto_nf_index: 1, item_contrato_id: 'g' }])).toMatch(/só tem 6 a entregar/);
  });
  it('mesmo item em dois produtos', () => {
    const dois = relacionarItensDaNota([prod('Gás', 3, 140), prod('Gás P13', 3, 140)], [pend[0]]);
    expect(conferirPares(dois, pend, [{ produto_nf_index: 1, item_contrato_id: 'g' }, { produto_nf_index: 2, item_contrato_id: 'g' }])).toMatch(/mais de um produto/);
  });
  it('nota sem itens', () => expect(conferirPares([], pend, [])).toMatch(/não tem itens/));
});

describe('chave de acesso da NF-e', () => {
  const chave = '29261055536970001234550020000003141000003140';
  it('44 dígitos valem; notação científica não', () => {
    expect(chaveDeAcessoValida(chave)).toBe(chave);
    expect(chaveDeAcessoValida('2.926105553697e+43')).toBeNull();
    expect(chaveDeAcessoValida(null)).toBeNull();
  });
  it('recupera do XML pelo protocolo ou pelo Id', () => {
    expect(chaveDeAcessoDoXml(`<protNFe><infProt><chNFe>${chave}</chNFe></infProt></protNFe>`)).toBe(chave);
    expect(chaveDeAcessoDoXml(`<infNFe versao="4.00" Id="NFe${chave}">`)).toBe(chave);
    expect(chaveDeAcessoDoXml('<x/>')).toBeNull();
  });
});
