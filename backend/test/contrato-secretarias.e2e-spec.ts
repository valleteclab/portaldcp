/**
 * SECRETARIAS (etapa 1, sem trava): setor ligado à secretaria; contrato com
 * secretaria dona, quem atende e limite por secretaria.
 */
import { AppE2E, OrgaoFixture, criarApp, criarFornecedor, criarOrgao, criarUsuarioOrgao } from './support';
import { ModuloSistema } from '../src/orgaos/enums/modulos.enum';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('Secretarias no setor e no contrato', () => {
  let ctx: AppE2E;
  let A: OrgaoFixture;
  let B: OrgaoFixture;
  const U: Record<string, string> = {};
  let contratoId: string;
  let itemId: string;

  beforeAll(async () => {
    ctx = await criarApp();
    A = await criarOrgao(ctx, { nome: 'Prefeitura E2E Secretarias', modulos: [ModuloSistema.CONTRATOS, ModuloSistema.ALMOXARIFADO] });
    B = await criarOrgao(ctx, { nome: 'Outro órgão E2E Secretarias', modulos: [ModuloSistema.CONTRATOS] });
    for (const [sigla, nome] of [['PMI', 'Prefeitura'], ['SEMSA', 'Saúde'], ['SEMED', 'Educação'], ['SECULT', 'Cultura']]) {
      const r = await ctx.http().post('/api/unidades').set(bearer(A.token)).send({ orgao_id: A.id, codigo_unidade: sigla, nome, sigla });
      expect(r.status).toBe(201);
      U[sigla] = r.body.id;
    }
    const fora = await ctx.http().post('/api/unidades').set(bearer(B.token)).send({ orgao_id: B.id, codigo_unidade: 'X', nome: 'De outro órgão', sigla: 'X' });
    U.FORA = fora.body.id;
    const forn = await criarFornecedor(ctx);
    const [c] = await ctx.dataSource.query(
      `INSERT INTO contratos (numero_contrato, ano, sequencial, orgao_id, fornecedor_id, fornecedor_cnpj, fornecedor_razao_social, tipo, categoria, modalidade_execucao, status, objeto, valor_inicial, valor_global, data_assinatura, data_vigencia_inicio, data_vigencia_fim)
       VALUES ('1/2026', 2026, 1, $1, $2, '11222333000181', 'Fornecedor E2E', 'CONTRATO', 'COMPRAS', 'ITEM_QUANTIDADE', 'VIGENTE', 'Combustível', 1000, 1000, '2026-01-01', '2026-01-01', '2026-12-31') RETURNING id::text AS id`,
      [A.id, forn.id],
    );
    contratoId = c.id;
    const [i] = await ctx.dataSource.query(
      `INSERT INTO itens_contrato (contrato_id, numero_item, descricao, unidade_medida, quantidade_contratada, valor_unitario, valor_total, quantidade_empenhada, quantidade_entregue, saldo_disponivel)
       VALUES ($1, 1, 'Gasolina comum', 'LITRO', 100, 10, 1000, 0, 0, 100) RETURNING id::text AS id`,
      [contratoId],
    );
    itemId = i.id;
  });
  afterAll(async () => {
    await ctx?.fechar();
  });

  it('setor pertence a uma secretaria do próprio órgão', async () => {
    const s = await ctx.http().post(`/api/orgaos/${A.id}/setores`).set(bearer(A.token)).send({ nome: 'Compras da Saúde', unidade_id: U.SEMSA });
    expect(s.status).toBe(201);
    expect(s.body.unidade_id).toBe(U.SEMSA);
    const errado = await ctx.http().put(`/api/orgaos/${A.id}/setores/${s.body.id}`).set(bearer(A.token)).send({ unidade_id: U.FORA });
    expect(errado.status).toBe(400);
    const limpa = await ctx.http().put(`/api/orgaos/${A.id}/setores/${s.body.id}`).set(bearer(A.token)).send({ unidade_id: null });
    expect(limpa.body.unidade_id).toBeNull();
  });

  it('contrato nasce do órgão inteiro; ganha dona, quem atende e limites', async () => {
    const antes = await ctx.http().get(`/api/contratos/${contratoId}`).set(bearer(A.token)).expect(200);
    expect(antes.body).toMatchObject({ unidade_id: null, atende_todas: true });

    // contrato da prefeitura: atende todas, com orçamento para a Saúde
    const geral = await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: U.PMI, atende: 'TODAS', atendidas: [{ unidade_id: U.SEMSA, limite_valor: 400 }] });
    expect(geral.status).toBe(200);
    expect(geral.body).toMatchObject({ unidade_id: U.PMI, atende_todas: true, secretarias_atendidas: [{ unidade_id: U.SEMSA, limite_valor: 400 }] });

    // contrato só da Educação
    const so = await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: U.SEMED, atende: 'DONA' });
    expect(so.body).toMatchObject({ unidade_id: U.SEMED, atende_todas: false, secretarias_atendidas: [{ unidade_id: U.SEMED, limite_valor: null }] });

    // limites acima do valor do contrato e secretaria de outro órgão são recusados
    const estoura = await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: U.PMI, atende: 'TODAS', atendidas: [{ unidade_id: U.SEMSA, limite_valor: 700 }, { unidade_id: U.SEMED, limite_valor: 400 }] });
    expect(estoura.status).toBe(400);
    expect(estoura.body.message).toMatch(/passa do valor do contrato/);
    await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: U.FORA }).expect(400);
    // outro órgão não mexe
    const alheio = await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(B.token)).send({ unidade_id: U.FORA });
    expect([403, 404]).toContain(alheio.status);

    // voltar a ser do órgão inteiro
    const volta = await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: null });
    expect(volta.body).toMatchObject({ unidade_id: null, atende_todas: true, secretarias_atendidas: null });
  });

  it('pedido de fornecimento respeita quem o contrato atende e o limite da secretaria', async () => {
    const setor = async (nome: string, sigla: string) => (await ctx.http().post(`/api/orgaos/${A.id}/setores`).set(bearer(A.token)).send({ nome, unidade_id: U[sigla] }).expect(201)).body;
    const saude = await setor('Almoxarifado da Saúde', 'SEMSA');
    const educacao = await setor('Almoxarifado da Educação', 'SEMED');
    const pedir = (s: { nome: string; codigo: string } | null, litros: number) =>
      ctx.http().post('/api/almoxarifado/requisicoes').set(bearer(A.token)).send({
        contrato_id: contratoId, tipo: 'MATERIAL', setor_solicitante: s?.nome ?? 'Gabinete', codigo_setor: s?.codigo, justificativa: 'Abastecimento da frota',
        itens: [{ item_contrato_id: itemId, numero_item: 1, descricao: 'Gasolina comum', unidade_medida: 'LITRO', quantidade_solicitada: litros, valor_unitario: 10 }],
      });

    // contrato da prefeitura, R$ 1.000: atende todas; a Saúde tem limite de R$ 300
    await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: U.PMI, atende: 'TODAS', atendidas: [{ unidade_id: U.SEMSA, limite_valor: 300 }] }).expect(200);

    const p1 = await pedir(saude, 20); // R$ 200: cabe
    expect(p1.status).toBe(201);
    expect(p1.body.unidade_id).toBe(U.SEMSA);
    const p2 = await pedir(saude, 15); // + R$ 150 = R$ 350: passa do limite
    expect(p2.status).toBe(400);
    expect(p2.body.message).toMatch(/Limite da secretaria SEMSA neste contrato: R\$\s?300,00\. Já pedido: R\$\s?200,00\. Disponível: R\$\s?100,00/);
    const p3 = await pedir(saude, 10); // + R$ 100 = R$ 300: cabe exato
    expect(p3.status).toBe(201);
    // a Educação não tem limite próprio: usa o saldo do contrato
    const p4 = await pedir(educacao, 30);
    expect(p4.status).toBe(201);
    expect(p4.body.unidade_id).toBe(U.SEMED);
    // pedido cancelado devolve o limite
    await ctx.dataSource.query(`UPDATE requisicoes SET status = 'CANCELADA' WHERE id = $1`, [p3.body.id]);
    expect((await pedir(saude, 10)).status).toBe(201);

    // contrato só da Educação: a Saúde não consome, nem pedido sem secretaria
    await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: U.SEMED, atende: 'DONA' }).expect(200);
    const negado = await pedir(saude, 1);
    expect(negado.status).toBe(400);
    expect(negado.body.message).toMatch(/não atende a secretaria SEMSA/);
    const semSecretaria = await pedir(null, 1);
    expect(semSecretaria.status).toBe(400);
    expect(semSecretaria.body.message).toMatch(/controlado por secretaria e o pedido não tem secretaria/);
    expect((await pedir(educacao, 1)).status).toBe(201);

    // a tela pergunta ANTES de salvar: mesma resposta, já com o nome do setor
    const antes = (q: Record<string, string>) => ctx.http().get('/api/almoxarifado/requisicoes/secretaria-do-pedido').query({ contrato_id: contratoId, ...q }).set(bearer(A.token));
    const semSetor = await antes({ setor: 'Gabinete' }).expect(200);
    expect(semSetor.body).toMatchObject({ exige: true, secretaria: null, problema: 'SEM_SECRETARIA' });
    expect(semSetor.body.mensagem).toMatch(/setor "Gabinete" não está ligado a nenhuma/);
    const prevSaude = await antes({ setor: saude.nome, codigo_setor: saude.codigo }).expect(200);
    expect(prevSaude.body).toMatchObject({ exige: true, problema: 'NAO_ATENDE', secretaria: { id: U.SEMSA } });
    const prevEducacao = await antes({ setor: educacao.nome, codigo_setor: educacao.codigo }).expect(200);
    expect(prevEducacao.body).toMatchObject({ exige: true, problema: null, mensagem: null, secretaria: { id: U.SEMED } });
    // o login do órgão pode pedir por qualquer secretaria: recebe as atendidas e escolhe
    expect(semSetor.body).toMatchObject({ pode_escolher: true, secretarias: [{ id: U.SEMED }] });
    expect(semSetor.body.mensagem).toMatch(/Escolha abaixo de qual secretaria/);
    const escolhida = await antes({ setor: 'Gabinete', unidade_id: U.SEMED }).expect(200);
    expect(escolhida.body).toMatchObject({ problema: null, secretaria: { id: U.SEMED } });
    const pedidoEscolhido = await ctx.http().post('/api/almoxarifado/requisicoes').set(bearer(A.token)).send({
      contrato_id: contratoId, tipo: 'MATERIAL', setor_solicitante: 'Gabinete', unidade_id: U.SEMED, justificativa: 'Abastecimento da frota',
      itens: [{ item_contrato_id: itemId, numero_item: 1, descricao: 'Gasolina comum', unidade_medida: 'LITRO', quantidade_solicitada: 1, valor_unitario: 10 }],
    });
    expect(pedidoEscolhido.status).toBe(201);
    expect(pedidoEscolhido.body.unidade_id).toBe(U.SEMED);
    // contrato de outro órgão não é revelado
    const deOutroOrgao = await ctx.http().get('/api/almoxarifado/requisicoes/secretaria-do-pedido').query({ contrato_id: contratoId }).set(bearer(B.token));
    if (deOutroOrgao.status === 200) expect(deOutroOrgao.body).toMatchObject({ exige: false, contrato: null });

    // contrato geral também exige secretaria no pedido: o "geral" é o da prefeitura
    await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: U.PMI, atende: 'TODAS' }).expect(200);
    expect((await pedir(null, 1)).status).toBe(400);

    // QUANTIDADE POR ITEM: dos 100 litros, 40 para a Saúde e 5 para a Educação; a prefeitura ficou sem
    await ctx.dataSource.query(`UPDATE requisicoes SET status = 'CANCELADA' WHERE contrato_id::text = $1`, [contratoId]);
    await ctx.dataSource.query(`UPDATE itens_contrato SET saldo_disponivel = 100, quantidade_empenhada = 0 WHERE id::text = $1`, [itemId]); // o cancelamento direto no banco não devolve a reserva
    const cotas = await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({
      unidade_id: U.PMI, atende: 'TODAS',
      itens: [{ item_contrato_id: itemId, unidade_id: U.SEMSA, quantidade: 40 }, { item_contrato_id: itemId, unidade_id: U.SEMED, quantidade: 5 }],
    });
    expect(cotas.status).toBe(200);
    expect(cotas.body.secretarias_itens).toHaveLength(2);
    expect((await pedir(saude, 30)).status).toBe(201);
    const passou = await pedir(saude, 15);
    expect(passou.status).toBe(400);
    expect(passou.body.message).toMatch(/Item "Gasolina comum": a secretaria SEMSA tem 40 neste contrato\. Já pedido: 30\. Disponível: 10\. Este pedido: 15\./);
    expect((await pedir(educacao, 5)).status).toBe(201);
    const prefeitura = (await ctx.http().post(`/api/orgaos/${A.id}/setores`).set(bearer(A.token)).send({ nome: 'Gabinete', unidade_id: U.PMI }).expect(201)).body;
    const cultura = await setor('Almoxarifado da Cultura', 'SECULT');
    // a prefeitura (dona) ficou sem quantidade: nem ela nem quem não tem linha própria pede
    const zerado = await pedir(prefeitura, 1);
    expect(zerado.status).toBe(400);
    expect(zerado.body.message).toMatch(/O item "Gasolina comum" não tem quantidade geral neste contrato, e a secretaria PMI não tem quantidade própria nele\. Só com remanejamento/);
    expect((await pedir(cultura, 1)).body.message).toMatch(/não tem quantidade geral neste contrato, e a secretaria SECULT não tem quantidade própria/);
    // remanejamento: tira 10 da Saúde e passa para a prefeitura — vira a quantidade GERAL
    await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({
      unidade_id: U.PMI, atende: 'TODAS',
      itens: [{ item_contrato_id: itemId, unidade_id: U.SEMSA, quantidade: 30 }, { item_contrato_id: itemId, unidade_id: U.SEMED, quantidade: 5 }, { item_contrato_id: itemId, unidade_id: U.PMI, quantidade: 10 }],
    }).expect(200);
    expect((await pedir(prefeitura, 4)).status).toBe(201);
    // a Cultura não tem linha: pede da quantidade geral, junto com a prefeitura
    expect((await pedir(cultura, 5)).status).toBe(201);
    const geralEsgotou = await pedir(cultura, 2);
    expect(geralEsgotou.status).toBe(400);
    expect(geralEsgotou.body.message).toMatch(/Item "Gasolina comum": a quantidade geral do contrato, usada pela secretaria SECULT, é 10\. Já pedido: 9\. Disponível: 1\. Este pedido: 2\./);
    // quem tem linha própria não usa a geral: a Saúde já está no limite dela (30 de 30)
    expect((await pedir(saude, 1)).status).toBe(400);
    // a soma por item não passa do contratado
    const demais = await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: U.PMI, atende: 'TODAS', itens: [{ item_contrato_id: itemId, unidade_id: U.SEMSA, quantidade: 70 }, { item_contrato_id: itemId, unidade_id: U.SEMED, quantidade: 40 }] });
    expect(demais.status).toBe(400);
    const consumo = await ctx.http().get(`/api/contratos/${contratoId}/secretarias/consumo`).set(bearer(A.token)).expect(200);
    expect(consumo.body.itens.find((i: any) => i.unidade_id === U.SEMSA)).toMatchObject({ item_contrato_id: itemId, quantidade: 30 });

    // QUEM PEDE POR QUEM: usuário da Saúde não pede pela Educação; o da prefeitura e o administrador pedem por qualquer uma
    const daSaude = await criarUsuarioOrgao(ctx, A);
    const daPrefeitura = await criarUsuarioOrgao(ctx, A);
    await ctx.dataSource.query(`UPDATE usuarios SET setor_id = $2 WHERE id::text = $1`, [daSaude.id, saude.id]);
    await ctx.dataSource.query(`UPDATE usuarios SET setor_id = $2 WHERE id::text = $1`, [daPrefeitura.id, prefeitura.id]);
    const pedirComo = (token: string, s: { nome: string; codigo: string }) =>
      ctx.http().post('/api/almoxarifado/requisicoes').set(bearer(token)).send({
        contrato_id: contratoId, tipo: 'MATERIAL', setor_solicitante: s.nome, codigo_setor: s.codigo, justificativa: 'Teste',
        itens: [{ item_contrato_id: itemId, numero_item: 1, descricao: 'Gasolina comum', unidade_medida: 'LITRO', quantidade_solicitada: 0, valor_unitario: 10 }].map((i) => ({ ...i, quantidade_solicitada: 0.5 })),
      });
    await ctx.dataSource.query(`UPDATE requisicoes SET status = 'CANCELADA' WHERE contrato_id::text = $1`, [contratoId]);
    await ctx.dataSource.query(`UPDATE itens_contrato SET saldo_disponivel = 100, quantidade_empenhada = 0 WHERE id::text = $1`, [itemId]); // o cancelamento direto no banco não devolve a reserva
    const alheio = await pedirComo(daSaude.token, educacao);
    expect(alheio.status).toBe(400);
    expect(alheio.body.message).toMatch(/Você é da secretaria SEMSA e não pode fazer pedido pela secretaria SEMED/);
    expect((await pedirComo(daSaude.token, saude)).status).toBe(201);
    expect((await pedirComo(daPrefeitura.token, educacao)).status).toBe(201);
    expect((await pedir(educacao, 0.5)).status).toBe(201); // login do órgão

    // sem secretaria no contrato, tudo volta a ser do órgão inteiro
    await ctx.http().put(`/api/contratos/${contratoId}/secretarias`).set(bearer(A.token)).send({ unidade_id: null }).expect(200);
    expect((await pedir(null, 1)).status).toBe(201);
  });
});
