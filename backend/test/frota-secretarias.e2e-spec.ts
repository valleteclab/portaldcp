/**
 * FROTA COM SECRETARIAS — vários contratos de combustível vigentes ao mesmo
 * tempo (um por secretaria e por posto). Quem pede só usa contrato da sua
 * secretaria; o sistema escolhe o contrato pelo combustível; cada posto atende
 * todos os contratos do CNPJ dele. Caso real: Igarapé-Miri (11 contratos, 2 postos).
 */
import { AppE2E, OrgaoFixture, criarApp, criarFornecedor, criarOrgao, criarUsuarioOrgao } from './support';
import { ModuloSistema } from '../src/orgaos/enums/modulos.enum';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const MATRIZ = '02756655000110';
const FILIAL = '02756655000624';

describe('Frota: contratos por secretaria e posto por CNPJ', () => {
  let ctx: AppE2E;
  let O: OrgaoFixture;
  const U: Record<string, string> = {};
  const F: Record<string, string> = {}; // contratos de frota
  const tok: Record<string, string> = {};
  const slugPosto: Record<string, string> = {};
  const api = () => ctx.http();
  const org = () => bearer(O.token);

  beforeAll(async () => {
    ctx = await criarApp();
    O = await criarOrgao(ctx, { nome: 'Prefeitura Frota Secretarias', modulos: [ModuloSistema.FROTA, ModuloSistema.CONTRATOS] });
    for (const [sigla, nome] of [['PMI', 'Prefeitura'], ['SEMSA', 'Saúde'], ['SEMED', 'Educação'], ['SECULT', 'Cultura']]) {
      U[sigla] = (await api().post('/api/unidades').set(org()).send({ orgao_id: O.id, codigo_unidade: sigla, nome, sigla }).expect(201)).body.id;
    }
    const forn = await criarFornecedor(ctx);
    let seq = 0;
    const contrato = async (chave: string, numero: string, cnpj: string, dona: string, itens: Array<[string, number, number]>) => {
      seq += 1;
      const [c] = await ctx.dataSource.query(
        `INSERT INTO contratos (numero_contrato, ano, sequencial, orgao_id, fornecedor_id, fornecedor_cnpj, fornecedor_razao_social, tipo, categoria, modalidade_execucao, status, objeto, valor_inicial, valor_global, data_assinatura, data_vigencia_inicio, data_vigencia_fim)
         VALUES ($1, 2026, $2, $3, $4, $5, 'Posto E2E', 'CONTRATO', 'COMPRAS', 'ITEM_QUANTIDADE', 'VIGENTE', 'Combustíveis', 100000, 100000, '2026-01-01', '2026-01-01', '2099-12-31') RETURNING id::text AS id`,
        [numero, seq, O.id, forn.id, cnpj],
      );
      let n = 0;
      for (const [descricao, litros, preco] of itens) {
        n += 1;
        await ctx.dataSource.query(
          `INSERT INTO itens_contrato (contrato_id, numero_item, descricao, unidade_medida, quantidade_contratada, valor_unitario, valor_total, quantidade_empenhada, quantidade_entregue, saldo_disponivel)
           VALUES ($1, $2, $3, 'LITRO', $4, $5, $6, 0, 0, $4)`, [c.id, n, descricao, litros, preco, litros * preco]);
      }
      await api().put(`/api/contratos/${c.id}/secretarias`).set(org()).send({ unidade_id: U[dona], atende: dona === 'PMI' ? 'TODAS' : 'DONA' }).expect(200);
      const f = await api().post(`/api/frota/contratos/importar/${c.id}`).set(org()).send({});
      expect(f.status).toBe(201);
      F[chave] = f.body.id;
    };
    await contrato('pmiMatriz', '017.22-PMI', MATRIZ, 'PMI', [['GASOLINA ADITIVADA IPIMAX', 100, 7.63]]);
    await contrato('semsaMatriz', '044-SEMSA', MATRIZ, 'SEMSA', [['GASOLINA ADITIVADA', 20, 7.63], ['ÓLEO DIESEL S500 COMUM', 80, 8.14]]);
    await contrato('semsaFilial', '045-SEMSA', FILIAL, 'SEMSA', [['ÓLEO DIESEL S10 ADITIVADO - DIESEL S10 IPIMAX', 50, 8.47]]);
    await contrato('semedFilial', '017.25-SEMED', FILIAL, 'SEMED', [['GASOLINA COMUM - GASOLINA ORIGINAL', 60, 7.28]]);

    const cred = async (dados: Record<string, unknown>) => (await api().post('/api/frota/credenciais').set(org()).send({ senha: 'Segredo#123', ...dados }).expect(201)).body;
    const entrar = async (rota: string, slug: string) => (await api().post(`/api/frota-pub/${rota}/${slug}`).send({ senha: 'Segredo#123' })).body.token;
    const sSaude = await cred({ tipo: 'VEREADOR', nome: 'Motorista da Saúde', codigo_acesso: 'SAU1', unidade_id: U.SEMSA });
    const sEduc = await cred({ tipo: 'VEREADOR', nome: 'Motorista da Educação', codigo_acesso: 'EDU1', unidade_id: U.SEMED });
    const sCult = await cred({ tipo: 'VEREADOR', nome: 'Motorista da Cultura', codigo_acesso: 'CUL1', unidade_id: U.SECULT });
    const sSem = await cred({ tipo: 'VEREADOR', nome: 'Sem secretaria', codigo_acesso: 'SEM1' });
    const pMatriz = await cred({ tipo: 'POSTO', nome: 'Posto Matriz', codigo_acesso: 'PMAT', contrato_id: F.pmiMatriz });
    const pFilial = await cred({ tipo: 'POSTO', nome: 'Posto Filial', codigo_acesso: 'PFIL', contrato_id: F.semsaFilial });
    tok.saude = await entrar('auth-vereador', sSaude.url_slug); tok.educ = await entrar('auth-vereador', sEduc.url_slug);
    tok.cult = await entrar('auth-vereador', sCult.url_slug); tok.sem = await entrar('auth-vereador', sSem.url_slug);
    slugPosto.matriz = pMatriz.url_slug; slugPosto.filial = pFilial.url_slug;
    tok.matriz = await entrar('auth-posto', pMatriz.url_slug); tok.filial = await entrar('auth-posto', pFilial.url_slug);
    expect(Object.values(tok).every(Boolean)).toBe(true);
  });
  afterAll(async () => {
    await ctx?.fechar();
  });

  const pedir = (quem: string, combustivel: string, litros: number, mais: Record<string, unknown> = {}) =>
    api().post('/api/frota-pub/vereador/requisicao').set(bearer(tok[quem])).send({ veiculo_placa: 'PAR1T23', veiculo_modelo: 'Hilux', tipo_combustivel: combustivel, quantidade_autorizada: litros, finalidade: 'Serviço', ...mais });

  it('o pedido cai no contrato da secretaria de quem pede, pelo combustível', async () => {
    const a = await pedir('saude', 'GASOLINA_ADITIVADA', 10);
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ contrato_id: F.semsaMatriz, unidade_id: U.SEMSA });
    const d = await pedir('saude', 'DIESEL_S10_ADITIVADO', 10);
    expect(d.body.contrato_id).toBe(F.semsaFilial);
    const e = await pedir('educ', 'GASOLINA_COMUM', 10);
    expect(e.body).toMatchObject({ contrato_id: F.semedFilial, unidade_id: U.SEMED });
    // pedido antigo, que só diz "DIESEL": acha o diesel da secretaria
    expect((await pedir('saude', 'DIESEL', 5)).status).toBe(201);
  });

  it('quem pede só usa contrato da sua secretaria — ou o geral da prefeitura', async () => {
    // gasolina comum só existe no contrato da Educação
    const fora = await pedir('saude', 'GASOLINA_COMUM', 5);
    expect(fora.status).toBe(400);
    expect(fora.body.message).toMatch(/Nenhum contrato da sua secretaria tem gasolina comum/);
    // não adianta mandar outra secretaria no corpo: vale a do acesso
    const forcado = await pedir('saude', 'GASOLINA_COMUM', 5, { unidade_id: U.SEMED, contrato_id: F.semedFilial });
    expect(forcado.status).toBe(400);
    // o próprio da Saúde tem 20 L de aditivada: 25 L NÃO vão para o geral da prefeitura — sem soma
    const semSoma = await pedir('saude', 'GASOLINA_ADITIVADA', 25);
    expect(semSoma.status).toBe(400);
    expect(semSoma.body.message).toMatch(/Saldo insuficiente de gasolina aditivada no contrato da sua secretaria\. Disponível: 20 L/);
    // escolher o contrato geral à mão também não vale para quem tem contrato próprio daquele combustível
    const forcouGeral = await pedir('saude', 'GASOLINA_ADITIVADA', 5, { contrato_id: F.pmiMatriz });
    expect(forcouGeral.status).toBe(400);
    expect(forcouGeral.body.message).toMatch(/O contrato escolhido não vale para a sua secretaria em gasolina aditivada/);
    // escolhendo o posto/contrato que vale: aceita
    expect((await pedir('saude', 'GASOLINA_ADITIVADA', 5, { contrato_id: F.semsaMatriz })).body.contrato_id).toBe(F.semsaMatriz);
    // a Cultura não tem contrato próprio: usa o geral da prefeitura, e só o que ele tem
    expect((await pedir('cult', 'GASOLINA_ADITIVADA', 5)).body.contrato_id).toBe(F.pmiMatriz);
    expect((await pedir('cult', 'DIESEL_S500', 5)).body.message).toMatch(/Nenhum contrato da sua secretaria tem diesel s500/);
    const semSaldo = await pedir('educ', 'GASOLINA_COMUM', 500);
    expect(semSaldo.body.message).toMatch(/Saldo insuficiente de gasolina comum no contrato da sua secretaria\. Disponível: 60 L/);
    // acesso sem secretaria só alcança o contrato geral
    expect((await pedir('sem', 'GASOLINA_ADITIVADA', 1)).body.contrato_id).toBe(F.pmiMatriz);
    expect((await pedir('sem', 'DIESEL_S500', 1)).status).toBe(400);
  });

  it('as telas recebem os combustíveis que a secretaria pode pedir', async () => {
    const saude = await api().get('/api/frota-pub/vereador/combustiveis').set(bearer(tok.saude)).expect(200);
    expect(saude.body.map((c: any) => c.classe)).toEqual(['DIESEL_S10_ADITIVADO', 'DIESEL_S500', 'GASOLINA_ADITIVADA']);
    // cada combustível vem com o contrato e o posto que valem — o próprio da secretaria, sem o geral e sem soma
    const aditivada = saude.body.find((c: any) => c.classe === 'GASOLINA_ADITIVADA');
    expect(aditivada).toMatchObject({ saldo: 20, contratos: [{ id: F.semsaMatriz, numero: '044-SEMSA', posto: 'Posto E2E', saldo: 20, proprio: true }] });
    const cultura = await api().get('/api/frota-pub/vereador/combustiveis').set(bearer(tok.cult)).expect(200);
    expect(cultura.body.map((c: any) => c.classe)).toEqual(['GASOLINA_ADITIVADA']);
    const gestor = await api().get(`/api/frota/combustiveis?unidade_id=${U.SEMED}`).set(org()).expect(200);
    expect(gestor.body.map((c: any) => c.classe)).toEqual(['GASOLINA_ADITIVADA', 'GASOLINA_COMUM']);
  });

  it('cada posto atende os contratos do CNPJ dele, de qualquer secretaria — e só esses', async () => {
    const nova = async (quem: string, combustivel: string) => {
      const r = await pedir(quem, combustivel, 4);
      expect(r.status).toBe(201);
      const aut = await api().put(`/api/frota/requisicoes/${r.body.id}/autorizar`).set(org()).send({});
      expect(aut.status).toBe(200);
      return { id: r.body.id as string, codigo: aut.body.codigo_posto as string, contrato: r.body.contrato_id as string };
    };
    const daSaudeNaMatriz = await nova('saude', 'DIESEL_S500');       // contrato 044-SEMSA (matriz)
    const daCulturaNaMatriz = await nova('cult', 'GASOLINA_ADITIVADA'); // contrato 017.22-PMI (matriz)
    const daEducNaFilial = await nova('educ', 'GASOLINA_COMUM');     // contrato 017.25-SEMED (filial)
    expect([daSaudeNaMatriz.contrato, daCulturaNaMatriz.contrato, daEducNaFilial.contrato]).toEqual([F.semsaMatriz, F.pmiMatriz, F.semedFilial]);

    const verificar = (posto: string, codigo: string) => api().get(`/api/frota-pub/posto/verificar/${codigo}`).set(bearer(tok[posto]));
    // o acesso da matriz foi cadastrado no contrato da PMI, mas enxerga também o da Saúde (mesmo CNPJ)
    expect((await verificar('matriz', daSaudeNaMatriz.codigo)).status).toBe(200);
    expect((await verificar('matriz', daCulturaNaMatriz.codigo)).status).toBe(200);
    expect((await verificar('matriz', daEducNaFilial.codigo)).status).toBe(404);
    expect((await verificar('filial', daEducNaFilial.codigo)).status).toBe(200);
    expect((await verificar('filial', daSaudeNaMatriz.codigo)).status).toBe(404);

    // o QR Code da requisição leva ao portal do posto do contrato dela (mesmo CNPJ, ainda que o acesso seja de outro contrato)
    const pelaQr = async (id: string) => {
      const [{ token_acesso }] = await ctx.dataSource.query(`SELECT token_acesso FROM frota_requisicoes_abastecimento WHERE id = $1`, [id]);
      return (await api().get(`/api/frota-pub/req/${token_acesso}`).expect(200)).body.posto_slug;
    };
    expect(await pelaQr(daSaudeNaMatriz.id)).toBe(slugPosto.matriz);
    expect(await pelaQr(daCulturaNaMatriz.id)).toBe(slugPosto.matriz);
    expect(await pelaQr(daEducNaFilial.id)).toBe(slugPosto.filial);

    // abastecer baixa o item certo do contrato certo, pelo preço dele
    const conf = await api().put(`/api/frota-pub/posto/confirmar/${daSaudeNaMatriz.id}`).set(bearer(tok.matriz)).send({ quantidade_abastecida: 4, codigo_posto: daSaudeNaMatriz.codigo });
    expect(conf.status).toBe(200);
    expect(Number(conf.body.valor_total)).toBeCloseTo(4 * 8.14, 2);
    const [{ itens }] = await ctx.dataSource.query(`SELECT itens FROM frota_contratos_abastecimento WHERE id = $1`, [F.semsaMatriz]);
    expect(itens.map((i: any) => [i.descricao, Number(i.quantidade_consumida ?? 0)])).toEqual([['GASOLINA ADITIVADA', 0], ['ÓLEO DIESEL S500 COMUM', 4]]);
    const outro = await api().put(`/api/frota-pub/posto/confirmar/${daEducNaFilial.id}`).set(bearer(tok.matriz)).send({ quantidade_abastecida: 4, codigo_posto: daEducNaFilial.codigo });
    expect(outro.status).toBe(403);
  });

  it('no painel a secretaria vem do usuário; só quem tem acesso a todas escolhe', async () => {
    const setor = async (nome: string, sigla: string) => (await api().post(`/api/orgaos/${O.id}/setores`).set(org()).send({ nome, unidade_id: U[sigla] }).expect(201)).body;
    const daSaude = await criarUsuarioOrgao(ctx, O);
    const daPrefeitura = await criarUsuarioOrgao(ctx, O);
    await ctx.dataSource.query(`UPDATE usuarios SET setor_id = $2 WHERE id::text = $1`, [daSaude.id, (await setor('Transporte da Saúde', 'SEMSA')).id]);
    await ctx.dataSource.query(`UPDATE usuarios SET setor_id = $2 WHERE id::text = $1`, [daPrefeitura.id, (await setor('Gabinete', 'PMI')).id]);
    const corpo = (mais: Record<string, unknown>) => ({ solicitante_nome: 'Motorista', veiculo_placa: 'PAR1T23', veiculo_modelo: 'Hilux', quantidade_autorizada: 3, finalidade: 'Serviço', ...mais });

    const minha = await api().get('/api/frota/minha-secretaria').set(bearer(daSaude.token)).expect(200);
    expect(minha.body).toMatchObject({ todas: false, secretaria: { id: U.SEMSA, nome: 'SEMSA' } });
    expect((await api().get('/api/frota/minha-secretaria').set(bearer(daPrefeitura.token))).body.todas).toBe(true);
    expect((await api().get('/api/frota/minha-secretaria').set(org())).body.todas).toBe(true);

    // usuário da Saúde: o pedido é da Saúde mesmo que mande a Educação no corpo
    const tentou = await api().post('/api/frota/requisicoes').set(bearer(daSaude.token)).send(corpo({ tipo_combustivel: 'GASOLINA_COMUM', unidade_id: U.SEMED }));
    expect(tentou.status).toBe(400);
    expect(tentou.body.message).toMatch(/Nenhum contrato da sua secretaria tem gasolina comum/);
    const dele = await api().post('/api/frota/requisicoes').set(bearer(daSaude.token)).send(corpo({ tipo_combustivel: 'DIESEL_S500', unidade_id: U.SEMED }));
    expect(dele.status).toBe(201);
    expect(dele.body).toMatchObject({ unidade_id: U.SEMSA, contrato_id: F.semsaMatriz });
    // e só vê os combustíveis da secretaria dele, peça o que pedir
    const vistos = await api().get(`/api/frota/combustiveis?unidade_id=${U.SEMED}`).set(bearer(daSaude.token)).expect(200);
    expect(vistos.body.map((c: any) => c.classe)).toEqual(['DIESEL_S10_ADITIVADO', 'DIESEL_S500', 'GASOLINA_ADITIVADA']);

    // quem tem acesso a todas (prefeitura, login do órgão) escolhe a secretaria
    const escolheu = await api().post('/api/frota/requisicoes').set(bearer(daPrefeitura.token)).send(corpo({ tipo_combustivel: 'GASOLINA_COMUM', unidade_id: U.SEMED }));
    expect(escolheu.body).toMatchObject({ unidade_id: U.SEMED, contrato_id: F.semedFilial });
    const orgao = await api().post('/api/frota/requisicoes').set(org()).send(corpo({ tipo_combustivel: 'DIESEL_S10_ADITIVADO', unidade_id: U.SEMSA }));
    expect(orgao.body).toMatchObject({ unidade_id: U.SEMSA, contrato_id: F.semsaFilial });
  });
});
