import { classeDoCombustivel, combustiveisDisponiveis, combustivelCasa, escolherContrato, indiceDoItem, ContratoCandidato } from './combustivel';

const item = (descricao: string, contratada: number, consumida = 0, preco = 7) => ({ descricao, preco_litro: preco, quantidade_contratada: contratada, quantidade_consumida: consumida });

describe('frota: combustível e escolha do contrato', () => {
  it('reconhece os cinco combustíveis de Igarapé-Miri pela descrição do item', () => {
    expect(classeDoCombustivel('GASOLINA ADITIVADA IPIMAX IPIRANGA')).toBe('GASOLINA_ADITIVADA');
    expect(classeDoCombustivel('GASOLINA COMUM - GASOLINA ORIGINAL IPIRANGA')).toBe('GASOLINA_COMUM');
    expect(classeDoCombustivel('ÓLEO DIESEL S10 ADITIVADO - DIESEL S10 IPIMAX')).toBe('DIESEL_S10_ADITIVADO');
    expect(classeDoCombustivel('ÓLEO DIESEL S10 COMUM - DIESEL S10 ORIGINAL')).toBe('DIESEL_S10');
    expect(classeDoCombustivel('ÓLEO DIESEL S500 COMUM - DIESEL BS500 ORIGINAL COMUM')).toBe('DIESEL_S500');
    expect(classeDoCombustivel('OLEO DIESEL BS500 COMUM ORIGINAL IPIRANGA')).toBe('DIESEL_S500');
    expect(classeDoCombustivel('GASOLINA')).toBe('GASOLINA');
    expect(classeDoCombustivel('Etanol hidratado')).toBe('ETANOL');
  });

  it('pedido específico só casa com o item da mesma classe; o genérico casa com a família', () => {
    expect(combustivelCasa('GASOLINA_COMUM', 'GASOLINA ADITIVADA IPIMAX')).toBe(false);
    expect(combustivelCasa('GASOLINA_ADITIVADA', 'GASOLINA ADITIVADA IPIMAX')).toBe(true);
    expect(combustivelCasa('GASOLINA', 'GASOLINA ADITIVADA IPIMAX')).toBe(true); // app antigo
    expect(combustivelCasa('DIESEL', 'ÓLEO DIESEL S500 COMUM')).toBe(true);
    expect(combustivelCasa('DIESEL_S10', 'ÓLEO DIESEL S10 ADITIVADO')).toBe(false);
    expect(combustivelCasa('DIESEL', 'GASOLINA COMUM')).toBe(false);
    const itens = [item('GASOLINA COMUM', 10), item('GASOLINA ADITIVADA', 10)];
    expect(indiceDoItem(itens, 'GASOLINA_ADITIVADA')).toBe(1);
    expect(indiceDoItem(itens, 'GASOLINA')).toBe(0);
    expect(indiceDoItem(itens, 'DIESEL')).toBe(-1);
  });

  const C: ContratoCandidato[] = [
    { id: 'pmi-matriz', numero: '017.22-PMI', fim: '2027-07-13', unidade_id: 'pmi', atende_todas: true, itens: [item('GASOLINA ADITIVADA', 100)] },
    { id: 'pmi-filial', numero: '017.18-PMI', fim: '2026-12-31', unidade_id: 'pmi', atende_todas: true, itens: [item('ÓLEO DIESEL S10 ADITIVADO', 100)] },
    { id: 'semsa-matriz', numero: '044-SEMSA', fim: '2027-06-15', unidade_id: 'semsa', atende_todas: false, secretarias_atendidas: [{ unidade_id: 'semsa', limite_valor: null }], itens: [item('GASOLINA ADITIVADA', 50, 45), item('ÓLEO DIESEL S500 COMUM', 80)] },
    { id: 'semed-filial', numero: '017.25-SEMED', fim: '2027-08-26', unidade_id: 'semed', atende_todas: false, secretarias_atendidas: [{ unidade_id: 'semed', limite_valor: null }], itens: [item('GASOLINA COMUM', 60)] },
  ];

  it('a preferência é o contrato próprio da secretaria, sem somar com o geral', () => {
    // a Saúde tem contrato próprio de gasolina aditivada: é ele
    expect(escolherContrato(C, { unidadeId: 'semsa', combustivel: 'GASOLINA_ADITIVADA', litros: 5 }).contrato?.id).toBe('semsa-matriz');
    // o próprio só tem 5 L: 20 L NÃO vão para o geral da prefeitura — falta saldo
    expect(escolherContrato(C, { unidadeId: 'semsa', combustivel: 'GASOLINA_ADITIVADA', litros: 20 })).toMatchObject({ contrato: null, motivo: 'SEM_SALDO', maiorSaldo: 5 });
    // diesel S10 aditivado a Saúde não tem próprio: aí usa o geral
    expect(escolherContrato(C, { unidadeId: 'semsa', combustivel: 'DIESEL_S10_ADITIVADO', litros: 20 }).contrato?.id).toBe('pmi-filial');
    // gasolina comum só existe no contrato da Educação: a Saúde não alcança
    expect(escolherContrato(C, { unidadeId: 'semsa', combustivel: 'GASOLINA_COMUM', litros: 5 })).toMatchObject({ contrato: null, motivo: 'SEM_O_COMBUSTIVEL' });
    expect(escolherContrato(C, { unidadeId: 'semed', combustivel: 'GASOLINA_COMUM', litros: 5 }).contrato?.id).toBe('semed-filial');
    expect(escolherContrato(C, { unidadeId: 'semed', combustivel: 'GASOLINA_COMUM', litros: 500 })).toMatchObject({ contrato: null, motivo: 'SEM_SALDO', maiorSaldo: 60 });
    expect(escolherContrato(C.filter((c) => !c.atende_todas), { unidadeId: 'secult', combustivel: 'GASOLINA', litros: 1 })).toMatchObject({ contrato: null, motivo: 'SEM_CONTRATO_DA_SECRETARIA' });
  });

  it('quem escolhe o posto escolhe entre os contratos que valem para a secretaria', () => {
    const dois: ContratoCandidato[] = [...C, { id: 'semsa-matriz-2', numero: '093-SEMSA', fim: '2026-12-31', unidade_id: 'semsa', atende_todas: false, secretarias_atendidas: [{ unidade_id: 'semsa', limite_valor: null }], fornecedor_nome: 'Posto Matriz', itens: [item('GASOLINA ADITIVADA', 75)] }];
    // sem escolher: o que vence primeiro
    expect(escolherContrato(dois, { unidadeId: 'semsa', combustivel: 'GASOLINA_ADITIVADA', litros: 5 }).contrato?.id).toBe('semsa-matriz-2');
    // escolhendo o outro contrato próprio: vale
    expect(escolherContrato(dois, { unidadeId: 'semsa', combustivel: 'GASOLINA_ADITIVADA', litros: 5, contratoId: 'semsa-matriz' }).contrato?.id).toBe('semsa-matriz');
    // o geral e o de outra secretaria não valem para quem tem próprio
    expect(escolherContrato(dois, { unidadeId: 'semsa', combustivel: 'GASOLINA_ADITIVADA', litros: 5, contratoId: 'pmi-matriz' })).toMatchObject({ contrato: null, motivo: 'CONTRATO_NAO_VALE' });
    expect(escolherContrato(dois, { unidadeId: 'semsa', combustivel: 'GASOLINA_COMUM', litros: 5, contratoId: 'semed-filial' })).toMatchObject({ contrato: null });
    const op = combustiveisDisponiveis(dois, 'semsa').find((o) => o.classe === 'GASOLINA_ADITIVADA')!;
    expect(op.contratos.map((c) => [c.numero, c.saldo, c.proprio])).toEqual([['093-SEMSA', 75, true], ['044-SEMSA', 5, true]]);
    expect(op.saldo).toBe(75); // o do contrato preferido, não a soma
  });

  it('órgão sem secretarias e contrato sem itens seguem como antes', () => {
    const antigos: ContratoCandidato[] = [{ id: 'unico', numero: '1/2026', fim: '2026-12-31', itens: null }];
    expect(escolherContrato(antigos, { unidadeId: null, combustivel: 'GASOLINA', litros: 999 }).contrato?.id).toBe('unico');
  });

  it('lista os combustíveis da secretaria com o saldo do contrato dela, sem somar o geral', () => {
    expect(combustiveisDisponiveis(C, 'semsa').map((c) => [c.classe, c.saldo, c.contratos.map((k) => k.numero)])).toEqual([
      ['DIESEL_S10_ADITIVADO', 100, ['017.18-PMI']], // não tem próprio: o geral
      ['DIESEL_S500', 80, ['044-SEMSA']],
      ['GASOLINA_ADITIVADA', 5, ['044-SEMSA']], // tem próprio: só ele (5 L), sem os 100 do geral
    ]);
    expect(combustiveisDisponiveis(C, 'semed').map((c) => c.classe)).toEqual(['DIESEL_S10_ADITIVADO', 'GASOLINA_ADITIVADA', 'GASOLINA_COMUM']);
  });
});
