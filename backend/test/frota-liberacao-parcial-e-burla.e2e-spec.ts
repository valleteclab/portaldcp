/**
 * FROTA / COMBUSTÍVEL — liberação parcial e brechas de burla.
 *
 * 1. O gestor pode liberar MENOS litros do que foi pedido (nunca mais). O que
 *    não foi liberado volta para a cota; e a cota consome o que o posto pôs no
 *    tanque, não o que foi autorizado.
 * 2. O pedido do solicitante não escolhe a própria data, não aceita litros
 *    negativos nem placa fora dos veículos vinculados ao acesso.
 * 3. O posto não recebe as autorizações ainda não usadas (com elas registrava
 *    um abastecimento sem o motorista aparecer), não confirma pelo número
 *    interno sem o código, não mexe em autorização de outro contrato e para de
 *    operar quando o gestor desativa o acesso.
 */
import { AppE2E, OrgaoFixture, criarApp, criarOrgao } from './support';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const hojeBrasil = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

describe('Frota: liberação parcial e brechas de burla', () => {
  let ctx: AppE2E;
  let O: OrgaoFixture;
  let v1: string;
  let c1: string;
  let c2: string;
  let solicitante: { token: string; id: string };
  let posto1: { token: string; id: string };
  let posto2: { token: string };

  const org = () => bearer(O.token);
  const api = () => ctx.http();
  const pedir = (corpo: Record<string, unknown>) =>
    api().post('/api/frota-pub/vereador/requisicao').set(bearer(solicitante.token)).send({
      veiculo_placa: 'AAA1A11', tipo_combustivel: 'DIESEL', quantidade_autorizada: 40, finalidade: 'Transporte de pacientes', ...corpo,
    });
  const cota = async () => (await api().get('/api/frota-pub/vereador/me').set(bearer(solicitante.token))).body;
  const autorizar = (id: string, corpo?: Record<string, unknown>) => api().put(`/api/frota/requisicoes/${id}/autorizar`).set(org()).send(corpo ?? {});

  beforeAll(async () => {
    ctx = await criarApp();
    O = await criarOrgao(ctx, { nome: 'Prefeitura Combustível' });
    const veic = async (placa: string) => { const r = await api().post('/api/frota/veiculos').set(org()).send({ placa, modelo: 'Hilux', marca: 'Toyota', ano: 2024, tipo: 'CAMINHONETE', tipo_combustivel: 'DIESEL' }); if (!r.body.id) throw new Error('veículo: ' + r.status + ' ' + JSON.stringify(r.body)); return r.body.id; };
    v1 = await veic('AAA1A11');
    await veic('BBB2B22');
    const contrato = async (numero: string, inicio: string) =>
      (await api().post('/api/frota/contratos').set(org()).send({ numero_contrato: numero, fornecedor_nome: `Posto ${numero}`, preco_litro: 6, data_inicio: inicio, data_fim: '2099-12-31' })).body.id;
    c2 = await contrato('C2', '2020-01-01');
    c1 = await contrato('C1', '2021-01-01'); // o mais recente é o contrato ativo
    const cred = async (dados: Record<string, unknown>) => (await api().post('/api/frota/credenciais').set(org()).send({ senha: 'Segredo#123', ...dados })).body;
    const s = await cred({ tipo: 'VEREADOR', nome: 'Marcos Motorista', codigo_acesso: 'MOT1', cota_mensal_litros: 100, veiculo_ids: [v1] });
    const p1 = await cred({ tipo: 'POSTO', nome: 'Posto Um', codigo_acesso: 'POSTO1', contrato_id: c1 });
    const p2 = await cred({ tipo: 'POSTO', nome: 'Posto Dois', codigo_acesso: 'POSTO2', contrato_id: c2 });
    const entrar = async (rota: string, slug: string) => (await api().post(`/api/frota-pub/${rota}/${slug}`).send({ senha: 'Segredo#123' })).body.token;
    solicitante = { token: await entrar('auth-vereador', s.url_slug), id: s.id };
    posto1 = { token: await entrar('auth-posto', p1.url_slug), id: p1.id };
    posto2 = { token: await entrar('auth-posto', p2.url_slug) };
    expect([solicitante.token, posto1.token, posto2.token].every(Boolean)).toBe(true);
  });
  afterAll(async () => {
    await ctx?.fechar();
  });

  describe('liberação parcial', () => {
    let id: string;
    let codigoPosto: string;
    let tokenQr: string;

    it('pedido de 40 L compromete 40 L da cota', async () => {
      const r = await pedir({});
      expect(r.status).toBe(201);
      id = r.body.id;
      expect({ pedido: Number(r.body.quantidade_solicitada), vale: Number(r.body.quantidade_autorizada), data: r.body.data_requisicao })
        .toEqual({ pedido: 40, vale: 40, data: hojeBrasil() });
      const c = await cota();
      expect({ comprometidos: c.litros_comprometidos, disponiveis: c.litros_disponiveis }).toEqual({ comprometidos: 40, disponiveis: 60 });
    });

    it('gestor não libera mais do que foi pedido, nem zero', async () => {
      expect((await autorizar(id, { quantidade_autorizada: 41 })).status).toBe(400);
      expect((await autorizar(id, { quantidade_autorizada: 0 })).status).toBe(400);
      expect((await autorizar(id, { quantidade_autorizada: -5 })).status).toBe(400);
    });

    it('gestor libera 30 L: o pedido original fica guardado e 10 L voltam para a cota', async () => {
      const r = await autorizar(id, { quantidade_autorizada: 30 });
      expect(r.status).toBe(200);
      expect({ pedido: Number(r.body.quantidade_solicitada), liberado: Number(r.body.quantidade_autorizada), status: r.body.status })
        .toEqual({ pedido: 40, liberado: 30, status: 'AUTORIZADO' });
      codigoPosto = r.body.codigo_posto;
      tokenQr = r.body.token_acesso;
      const c = await cota();
      expect({ comprometidos: c.litros_comprometidos, disponiveis: c.litros_disponiveis }).toEqual({ comprometidos: 30, disponiveis: 70 });
    });

    it('posto vê 30 L autorizados e não abastece acima disso', async () => {
      const v = await api().get(`/api/frota-pub/posto/verificar/${codigoPosto}`).set(bearer(posto1.token));
      expect({ status: v.status, litros: Number(v.body.quantidade_autorizada) }).toEqual({ status: 200, litros: 30 });
      const acima = await api().put(`/api/frota-pub/req/${tokenQr}/confirmar`).set(bearer(posto1.token)).send({ quantidade_abastecida: 40 });
      expect(acima.status).toBe(400);
    });

    it('posto abastece 25 L: a cota consome 25 L (o que entrou no tanque) e a autorização se encerra', async () => {
      const r = await api().put(`/api/frota-pub/req/${tokenQr}/confirmar`).set(bearer(posto1.token)).send({ quantidade_abastecida: 25, km_hodometro: 1000 });
      expect({ status: r.status, st: r.body.status, litros: Number(r.body.quantidade_abastecida), valor: Number(r.body.valor_total) })
        .toEqual({ status: 200, st: 'ABASTECIDO', litros: 25, valor: 150 });
      const c = await cota();
      expect({ usados: c.litros_usados, comprometidos: c.litros_comprometidos, disponiveis: c.litros_disponiveis }).toEqual({ usados: 25, comprometidos: 0, disponiveis: 75 });
      const denovo = await api().put(`/api/frota-pub/req/${tokenQr}/confirmar`).set(bearer(posto1.token)).send({ quantidade_abastecida: 5 });
      expect(denovo.status).toBe(400);
    });

    it('sem informar litros, o gestor libera o que foi pedido (como sempre foi)', async () => {
      const p = await pedir({ quantidade_autorizada: 10 });
      const r = await autorizar(p.body.id);
      expect({ status: r.status, pedido: Number(r.body.quantidade_solicitada), liberado: Number(r.body.quantidade_autorizada) }).toEqual({ status: 200, pedido: 10, liberado: 10 });
      await api().put(`/api/frota/requisicoes/${p.body.id}/cancelar`).set(org());
    });
  });

  describe('pedido do solicitante', () => {
    it('não escolhe a data (pedido "do mês passado" não escapa da cota), nem código, token ou litros abastecidos', async () => {
      const r = await pedir({
        quantidade_autorizada: 20, data_requisicao: '2020-01-15', token_acesso: 'a'.repeat(64), codigo_posto: 'AAAAAA',
        quantidade_abastecida: 999, valor_total: 1, autorizado_por: 'Eu mesmo', contrato_id: c2, solicitante_nome: 'Outro',
      });
      expect(r.status).toBe(201);
      const [linha] = await ctx.dataSource.query(`SELECT * FROM frota_requisicoes_abastecimento WHERE id = $1`, [r.body.id]);
      expect({
        data: new Intl.DateTimeFormat('en-CA').format(new Date(linha.data_requisicao)).length, token: linha.token_acesso, codigo: linha.codigo_posto,
        abastecida: linha.quantidade_abastecida, valor: linha.valor_total, por: linha.autorizado_por, contrato: linha.contrato_id, nome: linha.solicitante_nome, status: linha.status,
      }).toEqual({ data: 10, token: null, codigo: null, abastecida: null, valor: null, por: null, contrato: c1, nome: 'Marcos Motorista', status: 'PENDENTE' });
      expect(r.body.data_requisicao).toBe(hojeBrasil());
      expect((await cota()).litros_disponiveis).toBe(55); // 100 − 25 abastecidos − 20 deste pedido
      await api().put(`/api/frota-pub/vereador/requisicao/${r.body.id}/cancelar`).set(bearer(solicitante.token));
    });

    it('litros negativos, zero ou texto são recusados (negativo aumentava a cota)', async () => {
      for (const q of [-50, 0, 'abc', null]) expect((await pedir({ quantidade_autorizada: q })).status).toBe(400);
      expect((await cota()).litros_disponiveis).toBe(75);
    });

    it('com veículos vinculados ao acesso, outra placa é recusada', async () => {
      expect((await pedir({ veiculo_placa: 'BBB2B22', quantidade_autorizada: 5 })).status).toBe(400); // do órgão, mas não vinculada
      expect((await pedir({ veiculo_placa: 'ZZZ9Z99', quantidade_autorizada: 5 })).status).toBe(400); // carro que nem é do órgão
    });

    it('não passa da cota do mês', async () => {
      expect((await pedir({ quantidade_autorizada: 76 })).status).toBe(400);
    });
  });

  describe('posto', () => {
    let req: { id: string; codigo_posto: string; token_acesso: string };

    beforeAll(async () => {
      const p = await pedir({ quantidade_autorizada: 15 });
      req = (await autorizar(p.body.id)).body;
    });

    it('o painel do posto não traz autorização ainda não usada (nem código, nem token)', async () => {
      const d = await api().get('/api/frota-pub/posto/dashboard').set(bearer(posto1.token));
      expect(d.status).toBe(200);
      expect(d.body.total_autorizacoes_pendentes).toBe(1);
      expect(d.body.requisicoes.map((r: any) => r.status)).toEqual(['ABASTECIDO']);
      const texto = JSON.stringify(d.body);
      expect([texto.includes(req.token_acesso), texto.includes(req.codigo_posto), texto.includes(req.id), texto.includes('token_acesso'), texto.includes('codigo_posto')])
        .toEqual([false, false, false, false, false]);
    });

    it('pelo número interno, só confirma informando o código que o motorista apresenta', async () => {
      const sem = await api().put(`/api/frota-pub/posto/confirmar/${req.id}`).set(bearer(posto1.token)).send({ quantidade_abastecida: 15 });
      const errado = await api().put(`/api/frota-pub/posto/confirmar/${req.id}`).set(bearer(posto1.token)).send({ quantidade_abastecida: 15, codigo_posto: 'ZZZZZZ' });
      expect([sem.status, errado.status]).toEqual([403, 403]);
    });

    it('posto de outro contrato não acha o código nem confirma', async () => {
      const v = await api().get(`/api/frota-pub/posto/verificar/${req.codigo_posto}`).set(bearer(posto2.token));
      const c = await api().put(`/api/frota-pub/req/${req.token_acesso}/confirmar`).set(bearer(posto2.token)).send({ quantidade_abastecida: 15 });
      const d = await api().get('/api/frota-pub/posto/dashboard').set(bearer(posto2.token));
      expect([v.status, c.status]).toEqual([404, 403]);
      expect({ litros: d.body.total_litros, requisicoes: d.body.requisicoes.length }).toEqual({ litros: 0, requisicoes: 0 });
    });

    it('posto desativado pelo gestor para de operar na hora (o token valia 30 dias)', async () => {
      await api().put(`/api/frota/credenciais/${posto1.id}`).set(org()).send({ ativo: false });
      const v = await api().get(`/api/frota-pub/posto/verificar/${req.codigo_posto}`).set(bearer(posto1.token));
      const c = await api().put(`/api/frota-pub/req/${req.token_acesso}/confirmar`).set(bearer(posto1.token)).send({ quantidade_abastecida: 15 });
      expect([v.status, c.status]).toEqual([401, 401]);
      await api().put(`/api/frota/credenciais/${posto1.id}`).set(org()).send({ ativo: true });
      const ok = await api().put(`/api/frota-pub/posto/confirmar/${req.id}`).set(bearer(posto1.token)).send({ quantidade_abastecida: 15, codigo_posto: req.codigo_posto });
      expect({ status: ok.status, st: ok.body.status }).toEqual({ status: 200, st: 'ABASTECIDO' });
    });
  });

  describe('relatório do mês', () => {
    it('gestor: pedido × liberado × abastecido de cada requisição, com totais', async () => {
      const r = await api().get('/api/frota/relatorio/abastecimentos').set(org());
      expect(r.status).toBe(200);
      const parcial = r.body.linhas.find((l: any) => l.pedido === 40 && l.situacao === 'ABASTECIDO');
      expect(parcial).toMatchObject({ pedido: 40, liberado: 30, abastecido: 25, diferenca: 5, preco_litro: 6, valor: 150, solicitante: 'Marcos Motorista', placa: 'AAA1A11', km: 1000 });
      expect(r.body.totais).toMatchObject({ abastecimentos: 2, pedido: 55, liberado: 45, abastecido: 40, diferenca: 5, valor: 240 });
      expect(r.body.por_solicitante).toEqual([{ nome: 'Marcos Motorista', abastecimentos: 2, pedido: 55, liberado: 45, abastecido: 40, valor: 240 }]);
      expect(r.body.orgao_nome).toBe('Prefeitura Combustível');
    });

    it('gestor: planilha com as três colunas de litros', async () => {
      const r = await api().get('/api/frota/relatorio/abastecimentos?formato=csv').set(org());
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toContain('text/csv');
      expect(r.text).toContain('Pedido (L);Liberado (L);Abastecido (L);Diferença (L)');
      expect(r.text).toContain('40,000;30,000;25,000;5,000;6,0000;150,00');
    });

    it('posto: só o que ele abasteceu, sem código nem token; o outro posto vê vazio', async () => {
      const novo = await pedir({ quantidade_autorizada: 5 });
      const aberta = (await autorizar(novo.body.id)).body; // autorizada e ainda não usada
      const p1 = await api().get('/api/frota-pub/posto/relatorio/abastecimentos').set(bearer(posto1.token));
      const p2 = await api().get('/api/frota-pub/posto/relatorio/abastecimentos').set(bearer(posto2.token));
      expect(p1.status).toBe(200);
      expect(p1.body.linhas.map((l: any) => l.situacao)).toEqual(['ABASTECIDO', 'ABASTECIDO']);
      expect(p1.body.totais).toMatchObject({ abastecimentos: 2, aguardando: 0, abastecido: 40, valor: 240 });
      const texto = JSON.stringify(p1.body);
      expect([texto.includes(aberta.codigo_posto), texto.includes(aberta.token_acesso), texto.includes(aberta.codigo)]).toEqual([false, false, false]);
      expect(p2.body.linhas).toEqual([]);
      const semToken = await api().get('/api/frota-pub/posto/relatorio/abastecimentos');
      expect(semToken.status).toBe(401);
      await api().put(`/api/frota/requisicoes/${novo.body.id}/cancelar`).set(org());
    });
  });

  describe('gestor', () => {
    it('editar um pedido pendente não muda status, litros abastecidos, valor nem órgão', async () => {
      const p = await api().post('/api/frota/requisicoes').set(org()).send({ solicitante_nome: 'Servidor', veiculo_placa: 'AAA1A11', tipo_combustivel: 'DIESEL', quantidade_autorizada: 12, finalidade: 'Vistoria' });
      const r = await api().put(`/api/frota/requisicoes/${p.body.id}`).set(org())
        .send({ status: 'ABASTECIDO', quantidade_abastecida: 500, valor_total: 9999, orgao_id: '00000000-0000-0000-0000-000000000000', token_acesso: 'b'.repeat(64), finalidade: 'Vistoria de obra', quantidade_autorizada: 8 });
      expect(r.status).toBe(200);
      const [linha] = await ctx.dataSource.query(`SELECT * FROM frota_requisicoes_abastecimento WHERE id = $1`, [p.body.id]);
      expect({ status: linha.status, abastecida: linha.quantidade_abastecida, valor: linha.valor_total, orgao: linha.orgao_id, token: linha.token_acesso, finalidade: linha.finalidade, litros: Number(linha.quantidade_autorizada), pedido: Number(linha.quantidade_solicitada) })
        .toEqual({ status: 'PENDENTE', abastecida: null, valor: null, orgao: O.id, token: null, finalidade: 'Vistoria de obra', litros: 8, pedido: 8 });
    });

    it('requisição do gestor não aceita contrato de outro órgão nem litros inválidos', async () => {
      const outro = await criarOrgao(ctx, { nome: 'Outro órgão' });
      const base = { solicitante_nome: 'Servidor', veiculo_placa: 'AAA1A11', tipo_combustivel: 'DIESEL', finalidade: 'Vistoria' };
      const alheio = await api().post('/api/frota/requisicoes').set(bearer(outro.token)).send({ ...base, quantidade_autorizada: 5, contrato_id: c1 });
      const negativo = await api().post('/api/frota/requisicoes').set(org()).send({ ...base, quantidade_autorizada: -5 });
      expect([alheio.status, negativo.status]).toEqual([400, 400]);
    });
  });
});
