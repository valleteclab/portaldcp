/**
 * SECRETARIAS (etapa 1, sem trava): setor ligado à secretaria; contrato com
 * secretaria dona, quem atende e limite por secretaria.
 */
import { AppE2E, OrgaoFixture, criarApp, criarFornecedor, criarOrgao } from './support';
import { ModuloSistema } from '../src/orgaos/enums/modulos.enum';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('Secretarias no setor e no contrato', () => {
  let ctx: AppE2E;
  let A: OrgaoFixture;
  let B: OrgaoFixture;
  const U: Record<string, string> = {};
  let contratoId: string;

  beforeAll(async () => {
    ctx = await criarApp();
    A = await criarOrgao(ctx, { nome: 'Prefeitura E2E Secretarias', modulos: [ModuloSistema.CONTRATOS] });
    B = await criarOrgao(ctx, { nome: 'Outro órgão E2E Secretarias', modulos: [ModuloSistema.CONTRATOS] });
    for (const [sigla, nome] of [['PMI', 'Prefeitura'], ['SEMSA', 'Saúde'], ['SEMED', 'Educação']]) {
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
});
