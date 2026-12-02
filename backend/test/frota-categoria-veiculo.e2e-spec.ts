/**
 * FROTA — categoria do veículo na requisição de combustível: FROTA (veículo do
 * cadastro do órgão) ou AVULSO (de fora dele). Pedido de cliente em 01/12/2026.
 */
import { AppE2E, OrgaoFixture, criarApp, criarOrgao } from './support';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('Frota: veículo da frota ou avulso na requisição', () => {
  let ctx: AppE2E;
  let A: OrgaoFixture;
  let veiculoId: string;
  const pedir = (mais: Record<string, unknown>) =>
    ctx.http().post('/api/frota/requisicoes').set(bearer(A.token)).send({ solicitante_nome: 'Motorista Teste', tipo_combustivel: 'DIESEL', quantidade_autorizada: 20, finalidade: 'Transporte de pacientes', ...mais });

  beforeAll(async () => {
    ctx = await criarApp();
    A = await criarOrgao(ctx, { nome: 'Prefeitura Frota Categoria' });
    const v = await ctx.http().post('/api/frota/veiculos').set(bearer(A.token)).send({ placa: 'QRS-1A23', modelo: 'Ambulância Sprinter', marca: 'Mercedes', ano: 2023, tipo: 'OUTRO', tipo_combustivel: 'DIESEL' });
    expect(v.status).toBe(201);
    veiculoId = v.body.id;
  });
  afterAll(async () => {
    await ctx?.fechar();
  });

  it('frota: escolhido da lista, ou reconhecido pela placa', async () => {
    const r = await pedir({ veiculo_categoria: 'FROTA', veiculo_id: veiculoId });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ veiculo_categoria: 'FROTA', veiculo_id: veiculoId, veiculo_placa: 'QRS-1A23' });
    // app antigo: manda só a placa, sem a categoria
    const antigo = await pedir({ veiculo_placa: 'qrs1a23' });
    expect(antigo.body).toMatchObject({ veiculo_categoria: 'FROTA', veiculo_id: veiculoId });
  });

  it('frota não aceita placa fora do cadastro', async () => {
    const r = await pedir({ veiculo_categoria: 'FROTA', veiculo_placa: 'ZZZ9Z99' });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/não cadastrado na frota/);
  });

  it('avulso: placa e modelo obrigatórios, e não pode ser uma placa da frota', async () => {
    const semModelo = await pedir({ veiculo_categoria: 'AVULSO', veiculo_placa: 'PAR1T23' });
    expect(semModelo.status).toBe(400);
    expect(semModelo.body.message).toMatch(/modelo do veículo avulso/);
    const daFrota = await pedir({ veiculo_categoria: 'AVULSO', veiculo_placa: 'QRS1A23', veiculo_modelo: 'Sprinter' });
    expect(daFrota.status).toBe(400);
    expect(daFrota.body.message).toMatch(/é de um veículo da frota/);
    const ok = await pedir({ veiculo_categoria: 'AVULSO', veiculo_placa: 'PAR1T23', veiculo_modelo: 'Hilux (particular)' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ veiculo_categoria: 'AVULSO', veiculo_placa: 'PAR1T23', veiculo_modelo: 'Hilux (particular)' });
    expect(ok.body.veiculo_id ?? null).toBeNull();
    // app antigo, placa desconhecida: entra como avulso
    const antigo = await pedir({ veiculo_placa: 'OUT4R56' });
    expect(antigo.body).toMatchObject({ veiculo_categoria: 'AVULSO' });
  });
});
