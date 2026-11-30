import { CriterioJulgamento, ModalidadeLicitacao, ModoDisputa, TipoContratacao } from '../licitacoes/entities/licitacao.entity';
import { FundamentoLegal } from '../licitacoes/fundamento-legal';
import { UnidadeMedida } from '../itens/entities/item-licitacao.entity';
import {
  criterioDoPncp, dispensaComLances, fundamentoDoPncp, itemParaCriar, lerNumeroControle, modalidadeDoPncp, modoDisputaDoPncp,
  numeroProcessoDoPncp, pecaDoDocumentoPncp, situacaoParaImportar, tipoContratacaoDoPncp, unidadeDoPncp, vencedorDoItem,
} from './mapa-pncp';

describe('migração de processos: tradução do PNCP', () => {
  it('modalidade: eletrônico e presencial caem na mesma; auxiliares não entram', () => {
    expect([6, 7, 8, 9, 4, 5, 3, 1, 13, 2].map(modalidadeDoPncp)).toEqual([
      'PREGAO_ELETRONICO', 'PREGAO_ELETRONICO', 'DISPENSA_ELETRONICA', 'INEXIGIBILIDADE', 'CONCORRENCIA', 'CONCORRENCIA', 'CONCURSO', 'LEILAO', 'LEILAO', 'DIALOGO_COMPETITIVO',
    ]);
    expect([12, 10, 11, 99, null].map(modalidadeDoPncp)).toEqual([null, null, null, null, null]);
  });

  it('critério de julgamento e modo de disputa pelo nome do PNCP', () => {
    expect(criterioDoPncp('Menor preço')).toBe(CriterioJulgamento.MENOR_PRECO);
    expect(criterioDoPncp('Técnica e preço')).toBe(CriterioJulgamento.TECNICA_E_PRECO);
    expect(criterioDoPncp('Melhor técnica ou conteúdo artístico')).toBe(CriterioJulgamento.MELHOR_TECNICA);
    expect(criterioDoPncp('Não se aplica')).toBeNull();
    expect(modoDisputaDoPncp('Aberto-Fechado')).toBe(ModoDisputa.ABERTO_FECHADO);
    expect(modoDisputaDoPncp('Dispensa Com Disputa')).toBeNull();
    expect(dispensaComLances(ModalidadeLicitacao.DISPENSA_ELETRONICA, 'Dispensa Com Disputa')).toBe(true);
    expect(dispensaComLances(ModalidadeLicitacao.DISPENSA_ELETRONICA, 'Dispensa Sem Disputa')).toBe(false);
    expect(dispensaComLances(ModalidadeLicitacao.PREGAO_ELETRONICO, 'Aberto')).toBeNull();
  });

  it('fundamento pelo código de amparo do PNCP, só se for da modalidade; senão o padrão', () => {
    expect(fundamentoDoPncp(ModalidadeLicitacao.PREGAO_ELETRONICO, 1, TipoContratacao.COMPRA)).toBe(FundamentoLegal.ART28_I);
    expect(fundamentoDoPncp(ModalidadeLicitacao.INEXIGIBILIDADE, 50, TipoContratacao.SERVICO)).toBe(FundamentoLegal.ART74_CAPUT);
    // amparo de pregão numa inexigibilidade: não vale, cai no padrão da inexigibilidade
    expect(fundamentoDoPncp(ModalidadeLicitacao.INEXIGIBILIDADE, 1, TipoContratacao.SERVICO)).toBe(FundamentoLegal.ART74_CAPUT);
    expect(fundamentoDoPncp(ModalidadeLicitacao.DISPENSA_ELETRONICA, 99999, TipoContratacao.COMPRA)).toBeTruthy();
  });

  it('natureza do objeto: material/serviço pelos itens; obra e locação pelo texto', () => {
    expect(tipoContratacaoDoPncp('Aquisição de papel', [{ materialOuServico: 'M' }, { materialOuServico: 'M' }])).toBe(TipoContratacao.COMPRA);
    expect(tipoContratacaoDoPncp('Limpeza predial', [{ materialOuServico: 'S' }])).toBe(TipoContratacao.SERVICO);
    expect(tipoContratacaoDoPncp('Reforma da escola municipal', [{ materialOuServico: 'S' }])).toBe(TipoContratacao.OBRA);
    expect(tipoContratacaoDoPncp('Locação de imóvel para o CRAS', [{ materialOuServico: 'S' }])).toBe(TipoContratacao.LOCACAO);
    expect(tipoContratacaoDoPncp('Locação de estruturas para eventos', [{ materialOuServico: 'S' }])).toBe(TipoContratacao.SERVICO);
  });

  it('unidade de medida: as abreviações comuns; a desconhecida vira Unidade e fica anotada no item', () => {
    expect(['UN', 'UNI', 'Cx', 'KG', 'M²', 'Mês', 'SV', 'VB'].map((u) => unidadeDoPncp(u).unidade)).toEqual([
      UnidadeMedida.UNIDADE, UnidadeMedida.UNIDADE, UnidadeMedida.CAIXA, UnidadeMedida.QUILOGRAMA, UnidadeMedida.METRO_QUADRADO, UnidadeMedida.MES, UnidadeMedida.SERVICO, UnidadeMedida.GLOBAL,
    ]);
    expect(unidadeDoPncp('FRASCO')).toEqual({ unidade: UnidadeMedida.UNIDADE, reconhecida: false });
    const r = itemParaCriar({ numeroItem: 3, descricao: 'Álcool  70%', quantidade: 10, unidadeMedida: 'FRASCO', valorUnitarioEstimado: 8.5, materialOuServico: 'M' }, null);
    expect(r).toEqual({ item: { numero_item: 3, descricao_resumida: 'Álcool 70% (unidade no PNCP: FRASCO)', quantidade: 10, unidade_medida: 'UNIDADE', valor_unitario_estimado: 8.5, tipo_item: 'MATERIAL' }, aviso: null });
  });

  it('item sem valor estimado (orçamento sigiloso) usa o homologado; sem nenhum, não entra', () => {
    const v = { numeroItem: 1, niFornecedor: '08071621000178', valorUnitarioHomologado: 29100 };
    const comHomologado = itemParaCriar({ numeroItem: 1, descricao: 'Lote 1', quantidade: 1, unidadeMedida: 'UNI', valorUnitarioEstimado: 0, materialOuServico: 'S' }, v);
    expect(comHomologado.item).toMatchObject({ valor_unitario_estimado: 29100, tipo_item: 'SERVICO' });
    expect(comHomologado.aviso).toMatch(/usado o valor homologado/);
    expect(itemParaCriar({ numeroItem: 2, descricao: 'x', quantidade: 1, valorUnitarioEstimado: 0 }, null)).toEqual({ item: null, aviso: 'Item 2: sem valor estimado nem homologado no PNCP.' });
    expect(itemParaCriar({ numeroItem: 4, descricao: 'x', quantidade: 0, valorUnitarioEstimado: 5 }, null).item).toBeNull();
  });

  it('vencedor do item: o melhor classificado não cancelado', () => {
    const r = vencedorDoItem([
      { numeroItem: 1, niFornecedor: '11111111000111', valorUnitarioHomologado: 10, ordemClassificacaoSrp: 2 },
      { numeroItem: 1, niFornecedor: '22222222000122', valorUnitarioHomologado: 9, ordemClassificacaoSrp: 1, motivoCancelamento: 'desistiu' },
      { numeroItem: 1, niFornecedor: '33333333000133', valorUnitarioHomologado: 9.5, ordemClassificacaoSrp: 1 },
    ]);
    expect(r?.niFornecedor).toBe('33333333000133');
    expect(vencedorDoItem([{ numeroItem: 1, niFornecedor: '', valorUnitarioHomologado: 5 }])).toBeNull();
    expect(vencedorDoItem([])).toBeNull();
  });

  it('documentos do PNCP viram peças dos autos', () => {
    expect(['Edital', 'Aviso de Contratação Direta', 'Termo de Referência', 'Estudo Técnico Preliminar', 'Minuta do Contrato', 'Mapa de Riscos', 'Projeto Básico', 'DFD', 'Outros Documentos'].map((t) => pecaDoDocumentoPncp(t)))
      .toEqual(['ME', 'ME', 'TR', 'ETP', 'MC', 'AR', 'PB', 'DFD', 'OUT']);
  });

  it('número do processo, número de controle e o que não se importa', () => {
    expect(numeroProcessoDoPncp({ processo: ' 035-2025 ', numeroCompra: '028', anoCompra: 2025 })).toBe('035-2025');
    expect(numeroProcessoDoPncp({ processo: '', numeroCompra: '028', anoCompra: 2025, modalidadeNome: 'Pregão - Eletrônico' })).toBe('Pregão 028/2025');
    expect(lerNumeroControle('13675491000112-1-000454/2025')).toEqual({ cnpj: '13675491000112', sequencial: 454, ano: 2025 });
    expect(lerNumeroControle('13675491000112-2-000001/2025')).toBeNull(); // contrato, não compra
    expect(situacaoParaImportar({ modalidadeId: 6, situacaoCompraNome: 'Divulgada no PNCP' })).toEqual({ importavel: true, motivo: null });
    expect(situacaoParaImportar({ modalidadeId: 12, situacaoCompraNome: 'Divulgada no PNCP' }).importavel).toBe(false);
    expect(situacaoParaImportar({ modalidadeId: 6, situacaoCompraNome: 'Revogada' }).motivo).toMatch(/revogada/);
  });

  it('número do processo sem o rótulo repetido', () => {
    expect(numeroProcessoDoPncp({ processo: 'PROCESSO ADMINISTRATIVO Nº 133/2026' })).toBe('133/2026');
    expect(numeroProcessoDoPncp({ processo: 'Processo Administrativo 041/2026' })).toBe('041/2026');
    expect(numeroProcessoDoPncp({ processo: 'PA 139/2026' })).toBe('139/2026');
    expect(numeroProcessoDoPncp({ processo: 'PROCESSO ADMINISTARTIVO Nº 490/2026' })).toBe('490/2026'); // com o erro de digitação de lá
    expect(numeroProcessoDoPncp({ processo: '2026.017' })).toBe('2026.017');
    expect(numeroProcessoDoPncp({ processo: 'PAD-12/2026' })).toBe('PAD-12/2026');
  });

  it('peça pelo título do arquivo quando o tipo do PNCP é genérico', () => {
    expect(pecaDoDocumentoPncp('Edital', 'EDITAL_DE_MEDICAMENTOS.pdf')).toBe('ME');
    expect(pecaDoDocumentoPncp('Edital', 'ANEXO_I-_TERMO_DE_REFER_NCIA.pdf')).toBe('TR');
    expect(pecaDoDocumentoPncp('Edital', 'ESTUDO_TECNICO_PRELIMINAR.pdf')).toBe('ETP');
    expect(pecaDoDocumentoPncp('Outros', 'MAPA_DE_RISCO.pdf')).toBe('AR');
    expect(pecaDoDocumentoPncp('Outros', 'Ata_Final_111122.pdf')).toBe('OUT');
    expect(pecaDoDocumentoPncp('Termo de Referência', 'anexo 2')).toBe('TR');
  });
});
