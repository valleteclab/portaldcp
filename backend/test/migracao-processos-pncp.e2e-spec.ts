/**
 * MIGRAÇÃO DE PROCESSOS — importar em lote, do PNCP, o que o órgão já publicou.
 *
 * O PNCP é um servidor de mentira nesta máquina (PNCP_CONSULTA_URL). Prova:
 *  A. a busca lista as contratações do ano e diz o que pode ser importado;
 *  B. importar cria o processo com dados, itens, peças (PDFs do PNCP + extrato)
 *     e o resultado (vencedor e valor por item), marcado como seleção externa;
 *  C. não importa duas vezes; outro órgão não enxerga o trabalho; sem o módulo, 403.
 */
import { createServer, Server } from 'http';
import type { AddressInfo } from 'net';
import { AppE2E, OrgaoFixture, criarApp, criarOrgao, pdfDeTeste } from './support';
import { ModuloSistema } from '../src/orgaos/enums/modulos.enum';
import { ImportarContratoIaService } from '../src/contratos/importar-contrato-ia.service';

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const CNPJ = '13927801000149';
const CTRL = (seq: number) => `${CNPJ}-1-${String(seq).padStart(6, '0')}/2025`;
const FORNECEDOR_A = '11222333000181';
const FORNECEDOR_B = '45997418000153';

describe('Migração de processos (PNCP em lote)', () => {
  let ctx: AppE2E;
  let A: OrgaoFixture;
  let B: OrgaoFixture;
  let semModulo: OrgaoFixture;
  let pncp: Server;
  let origem: string;
  const http = () => ctx.http();

  const compra = (seq: number, mais: Record<string, unknown> = {}) => ({
    numeroControlePNCP: CTRL(seq), anoCompra: 2025, sequencialCompra: seq, numeroCompra: String(seq), processo: `PA ${seq}/2025`,
    modalidadeId: 6, modalidadeNome: 'Pregão - Eletrônico', modoDisputaNome: 'Aberto', situacaoCompraNome: 'Divulgada no PNCP', srp: false,
    objetoCompra: `Aquisição de material de expediente para a Câmara (compra ${seq})`, valorTotalEstimado: 1500, valorTotalHomologado: 1290,
    dataPublicacaoPncp: '2025-03-10T10:00:00', amparoLegal: { codigo: 1, nome: 'Lei 14.133/2021, Art. 28, I' },
    orgaoEntidade: { cnpj: CNPJ, razaoSocial: 'Câmara E2E' }, unidadeOrgao: { nomeUnidade: 'Setor de Compras' }, linkSistemaOrigem: 'https://www.plataforma-exemplo.com.br/pregao/7',
    ...mais,
  });

  beforeAll(async () => {
    const pdf = await pdfDeTeste();
    pncp = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const json = (corpo: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(corpo)); };
      const p = url.pathname;
      if (p.endsWith('/contratacoes/publicacao')) {
        const mod = Number(url.searchParams.get('codigoModalidadeContratacao'));
        if (mod === 6) return json({ data: [compra(7), compra(8, { situacaoCompraNome: 'Revogada' })], totalPaginas: 1 });
        if (mod === 12) return json({ data: [compra(9, { modalidadeId: 12, modalidadeNome: 'Credenciamento' })], totalPaginas: 1 });
        res.statusCode = 204; return res.end();
      }
      // ── portal da transparência CR2 (interface de dados do Bubble) ──
      if (p === '/api/1.1/obj/modulo') return json({ response: { results: /contratos-cidade-teste/.test(url.searchParams.get('constraints') ?? '') ? [{ _id: 'mod1', entidadeModulo: 'ent1' }] : [], remaining: 0 } });
      if (p === '/api/1.1/obj/contrato') {
        const r = (m: Record<string, unknown>) => ({ ano: '2025', tipoContrato: 'Contrato', modulo: 'mod1', nomeRazaoSocial: 'Papelaria Alfa Ltda', fiscalContrato: 'Maria Fiscal', dataVigenciaIN: '2025-04-01T12:00:00Z', dataVigenciaFIM: '2025-12-31T12:00:00Z', documento: `${origem}/cr2/contrato.pdf`, ...m });
        return json({ response: { remaining: 0, results: [
          r({ _id: 'k1', numero: '020/2025', objeto: 'Aquisição de material de expediente', cpfCnpj: '', valor: 1000 }),
          r({ _id: 'k1a', tipoContrato: '1º aditivo de contrato', contratoOrigem: 'k1', numero: '020/2025', dataVigenciaFIM: '2099-06-30T12:00:00Z', valor_inalterado: true, documento: `${origem}/cr2/aditivo.pdf` }),
          r({ _id: 'k2', numero: '021/2025', objeto: 'Serviço de limpeza', cpfCnpj: '45.997.418/0001-53', nomeRazaoSocial: 'Comercial Beta ME', valor: 500 }), // venceu, sem aditivo
          r({ _id: 'k3', numero: '12/2025', objeto: 'Papel sulfite', cpfCnpj: FORNECEDOR_A, valor: 1050, dataVigenciaFIM: '2099-03-31T12:00:00Z' }), // já veio do PNCP
          r({ _id: 'k3a', tipoContrato: '1º aditivo de contrato', contratoOrigem: 'k3', numero: '12/2025', cpfCnpj: FORNECEDOR_A, dataVigenciaFIM: '2099-09-30T12:00:00Z', valor_inalterado: true, documento: `${origem}/cr2/aditivo.pdf` }),
          r({ _id: 'k4', numero: '030/2025', objeto: 'Serviço de vigilância', cpfCnpj: '', nomeRazaoSocial: 'Sem Documento Ltda', valor: 700, dataVigenciaFIM: '2099-03-31T12:00:00Z', documento: `${origem}/cr2/sem-cnpj.pdf` }),
        ] } });
      }
      if (p.startsWith('/cr2/')) { res.setHeader('Content-Type', 'application/pdf'); return res.end(pdf); }
      // ── contratos ──
      const contrato = (seq: number, mais: Record<string, unknown>) => ({
        numeroControlePNCP: `${CNPJ}-2-${String(seq).padStart(6, '0')}/2025`, numeroControlePncpCompra: CTRL(7), anoContrato: 2025, sequencialContrato: seq,
        processo: 'PA 7/2025', tipoContrato: { id: 1, nome: 'Contrato (termo inicial)' }, categoriaProcesso: { id: 2, nome: 'Compras' }, receita: false,
        dataAssinatura: '2025-04-01', dataVigenciaInicio: '2025-04-01', dataVigenciaFim: '2099-03-31', dataPublicacaoPncp: '2025-04-02T09:00:00', numeroParcelas: 1,
        unidadeOrgao: { nomeUnidade: 'Setor de Compras' }, orgaoEntidade: { cnpj: CNPJ, razaoSocial: 'Câmara E2E' }, ...mais,
      });
      // contrato de 2024 em que o órgão pôs a PARCELA no "valor inicial"; a compra dele (10) não tem resultado no PNCP
      if (/\/contratos\/2024\/1\/(arquivos|termos)$/.test(p)) { res.statusCode = 204; return res.end(); }
      if (/\/contratos\/2024\/1$/.test(p)) return json({ ...contrato(1, { numeroContratoEmpenho: '40/2024', niFornecedor: FORNECEDOR_A, nomeRazaoSocialFornecedor: 'Papelaria Alfa Ltda', objetoContrato: 'Locação de impressoras', valorInicial: 100, valorParcela: 100, numeroParcelas: 12, valorGlobal: 1200 }), numeroControlePNCP: `${CNPJ}-2-000001/2024`, anoContrato: 2024, numeroControlePncpCompra: CTRL(10), processo: 'PA 10/2025' });
      if (/\/compras\/2025\/10$/.test(p)) return json(compra(10, { valorTotalHomologado: null, dataAberturaProposta: '2025-03-11T08:00:00', dataEncerramentoProposta: '2025-03-20T09:00:00' }));
      if (/\/compras\/2025\/10\/itens$/.test(p)) return json([{ numeroItem: 1, descricao: 'Locação de impressoras', materialOuServico: 'S', quantidade: 12, unidadeMedida: 'Mês', valorUnitarioEstimado: 110, valorTotal: 1320, criterioJulgamentoNome: 'Menor preço', temResultado: false }]);
      if (/\/compras\/2025\/10\/arquivos$/.test(p)) return json([]);
      const mc = p.match(/\/contratos\/2025\/(\d+)(\/(arquivos|termos))?$/);
      if (mc) {
        const seq = Number(mc[1]);
        if (seq > 2) { res.statusCode = 404; return res.end(); }
        if (mc[3] === 'arquivos') return json(seq === 1 ? [{ sequencialDocumento: 1, titulo: 'Contrato 12-2025.pdf', tipoDocumentoNome: 'Contrato', url: `${origem}/pncp/v1/orgaos/${CNPJ}/compras/2025/7/arquivos/1`, statusAtivo: true }] : []);
        if (mc[3] === 'termos') return seq === 2 ? json([{ sequencialTermoContrato: 1, tipoTermoContratoNome: 'Termo de Rescisão', numeroTermoContrato: 'Rescisão 1', dataAssinatura: '2025-08-01' }]) : (res.statusCode = 204, res.end());
        return json(seq === 1
          ? contrato(1, { numeroContratoEmpenho: 'CONTRATO Nº 12/2025', niFornecedor: FORNECEDOR_A, nomeRazaoSocialFornecedor: 'Papelaria Alfa Ltda', objetoContrato: 'Papel sulfite', valorInicial: 1050, valorGlobal: 1050 })
          : contrato(2, { numeroContratoEmpenho: '13/2025', niFornecedor: FORNECEDOR_B, nomeRazaoSocialFornecedor: 'Comercial Beta ME', objetoContrato: 'Canetas (parte)', valorInicial: 100, valorGlobal: 100, receita: true }));
      }
      if (/\/compras\/2025\/7$/.test(p)) return json(compra(7));
      if (/\/compras\/2025\/7\/itens$/.test(p)) return json([
        { numeroItem: 1, descricao: 'Papel sulfite A4, resma com 500 folhas', materialOuServico: 'M', quantidade: 100, unidadeMedida: 'Resma', valorUnitarioEstimado: 12, valorTotal: 1200, criterioJulgamentoNome: 'Menor preço', temResultado: true },
        { numeroItem: 2, descricao: 'Caneta esferográfica azul', materialOuServico: 'M', quantidade: 300, unidadeMedida: 'Unidade', valorUnitarioEstimado: 1, valorTotal: 300, criterioJulgamentoNome: 'Menor preço', temResultado: true },
      ]);
      if (/\/itens\/1\/resultados$/.test(p)) return json([{ numeroItem: 1, niFornecedor: FORNECEDOR_A, nomeRazaoSocialFornecedor: 'Papelaria Alfa Ltda', quantidadeHomologada: 100, valorUnitarioHomologado: 10.5, valorTotalHomologado: 1050 }]);
      if (/\/itens\/2\/resultados$/.test(p)) return json([{ numeroItem: 2, niFornecedor: FORNECEDOR_B, nomeRazaoSocialFornecedor: 'Comercial Beta ME', quantidadeHomologada: 300, valorUnitarioHomologado: 0.8, valorTotalHomologado: 240 }]);
      if (/\/compras\/2025\/7\/arquivos$/.test(p)) return json([
        { sequencialDocumento: 1, titulo: 'Edital 7-2025', tipoDocumentoNome: 'Edital', url: `${origem}/pncp/v1/orgaos/${CNPJ}/compras/2025/7/arquivos/1`, statusAtivo: true, dataPublicacaoPncp: '2025-03-10T10:00:00' },
        { sequencialDocumento: 2, titulo: 'Termo de referência', tipoDocumentoNome: 'Termo de Referência', url: `${origem}/pncp/v1/orgaos/${CNPJ}/compras/2025/7/arquivos/2`, statusAtivo: true, dataPublicacaoPncp: '2025-03-10T10:00:00' },
        { sequencialDocumento: 3, titulo: 'Planilha', tipoDocumentoNome: 'Outros', url: `${origem}/pncp/v1/orgaos/${CNPJ}/compras/2025/7/arquivos/3`, statusAtivo: true },
        { sequencialDocumento: 4, titulo: 'De fora', tipoDocumentoNome: 'Outros', url: 'http://outro-servidor.exemplo/arquivo.pdf', statusAtivo: true },
      ]);
      if (/\/arquivos\/[12]$/.test(p)) { res.setHeader('Content-Type', 'application/pdf'); return res.end(pdf); }
      if (/\/arquivos\/3$/.test(p)) return res.end(Buffer.from('PK\x03\x04 planilha zipada'));
      res.statusCode = 404; res.end();
    });
    await new Promise<void>((ok) => pncp.listen(0, '127.0.0.1', ok));
    origem = `http://127.0.0.1:${(pncp.address() as AddressInfo).port}`;
    process.env.PNCP_CONSULTA_URL = origem;
    process.env.CR2_URL = origem;

    ctx = await criarApp();
    const modulos = [ModuloSistema.LICITACOES, ModuloSistema.CONTRATOS, ModuloSistema.FORNECEDORES, ModuloSistema.MIGRACAO_PROCESSOS];
    A = await criarOrgao(ctx, { nome: 'Câmara E2E Migração', modulos });
    B = await criarOrgao(ctx, { nome: 'Outro órgão E2E', modulos });
    semModulo = await criarOrgao(ctx, { nome: 'Órgão sem migração', modulos: [ModuloSistema.LICITACOES] });
  }, 120_000);

  afterAll(async () => {
    delete process.env.PNCP_CONSULTA_URL;
    delete process.env.CR2_URL;
    await ctx?.fechar?.();
    await new Promise((ok) => pncp.close(ok));
  });

  async function ate<T extends { status: string }>(caminho: string, token: string): Promise<T> {
    for (let i = 0; i < 120; i++) {
      const r = await http().get(caminho).set(bearer(token)).expect(200);
      if (r.body.status === 'CONCLUIDA') return r.body;
      await new Promise((ok) => setTimeout(ok, 250));
    }
    throw new Error(`não concluiu: ${caminho}`);
  }

  it('sem o módulo contratado, a rota recusa', async () => {
    await http().get('/api/migracao-processos/opcoes').set(bearer(semModulo.token)).expect(403);
    await http().post('/api/migracao-processos/buscas').set(bearer(semModulo.token)).send({ cnpj: CNPJ, ano: 2025 }).expect(403);
  });

  let buscaId: string;
  it('A. busca as contratações do ano e diz o que pode ser importado', async () => {
    await http().post('/api/migracao-processos/buscas').set(bearer(A.token)).send({ cnpj: '123', ano: 2025 }).expect(400);
    await http().post('/api/migracao-processos/buscas').set(bearer(A.token)).send({ cnpj: CNPJ, ano: 1999 }).expect(400);
    const r = await http().post('/api/migracao-processos/buscas').set(bearer(A.token)).send({ cnpj: CNPJ, ano: 2025 }).expect(201);
    buscaId = r.body.id;
    const b: any = await ate(`/api/migracao-processos/buscas/${buscaId}`, A.token);
    expect(b.falhas).toEqual([]);
    const porControle = new Map<string, any>(b.linhas.map((l: any) => [l.numero_controle, l]));
    expect(porControle.get(CTRL(7))).toMatchObject({ importavel: true, modalidade: 'Pregão - Eletrônico', ja_importado: null });
    expect(porControle.get(CTRL(8))).toMatchObject({ importavel: false });
    expect(porControle.get(CTRL(8)).motivo).toMatch(/revogada/i);
    // credenciamento não é buscado (não há como cadastrar aqui)
    expect(porControle.has(CTRL(9))).toBe(false);
    // a busca de um órgão não existe para o outro
    await http().get(`/api/migracao-processos/buscas/${buscaId}`).set(bearer(B.token)).expect(404);
  }, 60_000);

  let licitacaoId: string;
  it('B. importa: processo, itens, peças e resultado', async () => {
    await http().post('/api/migracao-processos/importacoes').set(bearer(A.token)).send({ numeros_controle: [] }).expect(400);
    await http().post('/api/migracao-processos/importacoes').set(bearer(A.token)).send({ numeros_controle: ['qualquer coisa'] }).expect(400);
    const r = await http().post('/api/migracao-processos/importacoes').set(bearer(A.token)).send({ numeros_controle: [CTRL(7)] }).expect(201);
    await http().get(`/api/migracao-processos/importacoes/${r.body.id}`).set(bearer(B.token)).expect(404);
    const imp: any = await ate(`/api/migracao-processos/importacoes/${r.body.id}`, A.token);
    const [item] = imp.itens;
    expect(item.mensagem).toBeNull();
    expect(item.status).toBe('IMPORTADO');
    expect(item.resumo).toMatchObject({ itens: 2, itens_com_vencedor: 2, documentos_no_pncp: 4 });
    // planilha (não é PDF) e arquivo de fora do PNCP ficam de fora, com aviso
    expect(item.resumo.avisos.join(' ')).toMatch(/Planilha.*não é PDF/);
    expect(item.resumo.avisos.join(' ')).toMatch(/De fora.*não foi baixado/);
    licitacaoId = item.licitacao_id;

    const [l] = await ctx.dataSource.query(
      `SELECT orgao_id::text AS orgao_id, numero_processo, modalidade, fase, selecao_externa, plataforma_externa, link_pncp, objeto FROM licitacoes WHERE id = $1`, [licitacaoId]);
    expect(l).toMatchObject({ orgao_id: A.id, numero_processo: '7/2025', modalidade: 'PREGAO_ELETRONICO', selecao_externa: true, plataforma_externa: 'plataforma-exemplo.com.br' });
    expect(l.link_pncp).toBe(`https://pncp.gov.br/app/editais/${CNPJ}/2025/7`);
    expect(l.fase).toBe('ADJUDICACAO');
    // na tramitação o processo migrado segue ABERTO, fora do fluxo de instrução, e aparece pela fase da licitação
    const [proc] = await ctx.dataSource.query(`SELECT id::text AS id, situacao::text AS situacao FROM processos WHERE referencia_id::text = $1`, [licitacaoId]);
    expect(proc.situacao).toBe('ABERTO');
    const [{ n: instancias }] = await ctx.dataSource.query(`SELECT COUNT(*)::int AS n FROM workflow_instancias WHERE vinculo_id::text = $1`, [proc.id]);
    expect(instancias).toBe(0);
    // nem tarefa de fluxo, nem envio a setor: nada fica pendente com ninguém
    const [{ n: envios }] = await ctx.dataSource.query(`SELECT COUNT(*)::int AS n FROM tramitacoes_processo WHERE licitacao_id::text = $1`, [licitacaoId]);
    expect(envios).toBe(0);
    const detalhe = await http().get(`/api/processos/${proc.id}`).set(bearer(A.token)).expect(200);
    expect(detalhe.body.etapa).toMatchObject({ rotulo: 'Adjudicada · aguardando homologação', tom: 'resultado', licitacao_id: licitacaoId });

    const itens = await ctx.dataSource.query(
      `SELECT i.numero_item, i.quantidade, i.valor_unitario_estimado, i.valor_unitario_homologado, f.cpf_cnpj
         FROM itens_licitacao i LEFT JOIN fornecedores f ON f.id::text = i.fornecedor_vencedor_id::text WHERE i.licitacao_id = $1 ORDER BY i.numero_item`, [licitacaoId]);
    expect(itens).toHaveLength(2);
    expect(Number(itens[0].quantidade)).toBe(100);
    expect(Number(itens[0].valor_unitario_estimado)).toBe(12);
    expect(Number(itens[0].valor_unitario_homologado)).toBe(10.5);
    expect(String(itens[0].cpf_cnpj).replace(/\D/g, '')).toBe(FORNECEDOR_A);
    expect(Number(itens[1].valor_unitario_homologado)).toBe(0.8);
    expect(String(itens[1].cpf_cnpj).replace(/\D/g, '')).toBe(FORNECEDOR_B);

    // peças dos autos: edital, TR e o extrato (OUT)
    expect(item.resumo.documentos).toBe(3);
    const hist = await http().get('/api/migracao-processos/historico').set(bearer(A.token)).expect(200);
    expect(hist.body.map((h: any) => h.numero_controle_pncp)).toEqual([CTRL(7)]);
    expect((await http().get('/api/migracao-processos/historico').set(bearer(B.token)).expect(200)).body).toEqual([]);
  }, 120_000);

  it('C. não importa duas vezes; a busca passa a mostrar "já importada"', async () => {
    const r = await http().post('/api/migracao-processos/importacoes').set(bearer(A.token)).send({ numeros_controle: [CTRL(7)] }).expect(201);
    const imp: any = await ate(`/api/migracao-processos/importacoes/${r.body.id}`, A.token);
    expect(imp.itens[0]).toMatchObject({ status: 'FALHOU' });
    expect(imp.itens[0].mensagem).toMatch(/já foi importada/);
    const [{ n }] = await ctx.dataSource.query(`SELECT COUNT(*)::int AS n FROM licitacoes WHERE orgao_id::text = $1`, [A.id]);
    expect(n).toBe(1);

    const b = await http().post('/api/migracao-processos/buscas').set(bearer(A.token)).send({ cnpj: CNPJ, ano: 2025, modalidades: [6] }).expect(201);
    const busca: any = await ate(`/api/migracao-processos/buscas/${b.body.id}`, A.token);
    const linha = busca.linhas.find((x: any) => x.numero_controle === CTRL(7));
    expect(linha).toMatchObject({ importavel: false, ja_importado: { licitacao_id: licitacaoId, numero_processo: '7/2025' } });
    // o outro órgão ainda pode importar a mesma contratação para si
    const outro = await http().post('/api/migracao-processos/buscas').set(bearer(B.token)).send({ cnpj: CNPJ, ano: 2025, modalidades: [6] }).expect(201);
    const buscaB: any = await ate(`/api/migracao-processos/buscas/${outro.body.id}`, B.token);
    expect(buscaB.linhas.find((x: any) => x.numero_controle === CTRL(7))).toMatchObject({ importavel: true, ja_importado: null });
  }, 120_000);

  it('D. contratos: busca, importa na situação de hoje, liga ao processo e homologa sem duplicar', async () => {
    const C = (seq: number) => `${CNPJ}-2-${String(seq).padStart(6, '0')}/2025`;
    await http().post('/api/migracao-processos/contratos/buscas').set(bearer(semModulo.token)).send({ cnpj: CNPJ, ano: 2025 }).expect(403);
    const b = await http().post('/api/migracao-processos/contratos/buscas').set(bearer(A.token)).send({ cnpj: CNPJ, ano: 2025 }).expect(201);
    await http().get(`/api/migracao-processos/contratos/buscas/${b.body.id}`).set(bearer(B.token)).expect(404);
    const busca: any = await ate(`/api/migracao-processos/contratos/buscas/${b.body.id}`, A.token);
    expect(busca.falha).toBeNull();
    expect(busca.linhas.map((l: any) => l.numero).sort()).toEqual(['12/2025', '13/2025']);
    const l1 = busca.linhas.find((l: any) => l.numero === '12/2025');
    expect(l1).toMatchObject({ importavel: true, vigente: true, valor: 1050, processo_importado: { licitacao_id: licitacaoId }, ja_importado: null });

    await http().post('/api/migracao-processos/contratos/importacoes').set(bearer(A.token)).send({ numeros_controle: [CTRL(7)] }).expect(400); // compra não é contrato
    const r = await http().post('/api/migracao-processos/contratos/importacoes').set(bearer(A.token)).send({ numeros_controle: [C(1), C(2)] }).expect(201);
    const imp: any = await ate(`/api/migracao-processos/contratos/importacoes/${r.body.id}`, A.token);
    const [um, dois] = imp.itens;
    expect(um.mensagem).toBeNull();
    expect(um).toMatchObject({ status: 'IMPORTADO', numero_contrato: '12/2025' });
    expect(um.resumo).toMatchObject({ situacao: 'VIGENTE', itens: 1, itens_da_licitacao: true, anexos: 1, licitacao_id: licitacaoId, fase_processo: 'HOMOLOGACAO' });
    expect(dois).toMatchObject({ status: 'IMPORTADO', numero_contrato: '13/2025' });
    // rescisão publicada, item que não fecha com a licitação e a marca de "receita": tudo avisado
    expect(dois.resumo).toMatchObject({ situacao: 'RESCINDIDO', itens: 1, itens_da_licitacao: false, anexos: 0, termos: 1 });
    expect(dois.resumo.avisos.join(' ')).toMatch(/RECEITA/);
    expect(dois.resumo.avisos.join(' ')).toMatch(/não fecham/);

    const contratos = await ctx.dataSource.query(
      `SELECT numero_contrato, status::text AS status, categoria::text AS categoria, modalidade_execucao::text AS execucao, valor_global, licitacao_id::text AS licitacao_id, enviado_pncp, numero_controle_pncp, arquivo_contrato
         FROM contratos WHERE orgao_id::text = $1 ORDER BY numero_contrato`, [A.id]);
    // só os dois importados: a homologação automática NÃO gerou contrato novo
    expect(contratos).toHaveLength(2);
    expect(contratos[0]).toMatchObject({ numero_contrato: '12/2025', status: 'VIGENTE', categoria: 'COMPRAS', execucao: 'ITEM_QUANTIDADE', licitacao_id: licitacaoId, enviado_pncp: true, numero_controle_pncp: C(1) });
    expect(contratos[0].arquivo_contrato).toMatch(/^contratos\/.+\/contrato-pncp\.pdf$/);
    expect(contratos[1]).toMatchObject({ numero_contrato: '13/2025', status: 'RESCINDIDO' });
    const itens = await ctx.dataSource.query(
      `SELECT i.descricao, i.quantidade_contratada, i.valor_unitario, i.saldo_disponivel, i.item_licitacao_id IS NOT NULL AS da_licitacao
         FROM itens_contrato i JOIN contratos c ON c.id = i.contrato_id WHERE c.orgao_id::text = $1 ORDER BY c.numero_contrato`, [A.id]);
    expect(itens).toHaveLength(2);
    expect(Number(itens[0].quantidade_contratada)).toBe(100);
    expect(Number(itens[0].valor_unitario)).toBe(10.5);
    expect(Number(itens[0].saldo_disponivel)).toBe(100);
    expect(itens[0].da_licitacao).toBe(true);
    expect(itens[1]).toMatchObject({ da_licitacao: false });
    const [{ fase }] = await ctx.dataSource.query(`SELECT fase::text AS fase FROM licitacoes WHERE id = $1`, [licitacaoId]);
    expect(fase).toBe('HOMOLOGACAO');
    // nada foi para a fila do PNCP
    const [{ n }] = await ctx.dataSource.query(`SELECT COUNT(*)::int AS n FROM pncp_sync WHERE licitacao_id::text = $1`, [licitacaoId]).catch(() => [{ n: 0 }]);
    expect(n).toBe(0);

    // não importa duas vezes
    const de_novo = await http().post('/api/migracao-processos/contratos/importacoes').set(bearer(A.token)).send({ numeros_controle: [C(1)] }).expect(201);
    const imp2: any = await ate(`/api/migracao-processos/contratos/importacoes/${de_novo.body.id}`, A.token);
    expect(imp2.itens[0].mensagem).toMatch(/já foi importado/);
    expect((await http().get('/api/migracao-processos/contratos/historico').set(bearer(A.token)).expect(200)).body).toHaveLength(2);
    expect((await http().get('/api/migracao-processos/contratos/historico').set(bearer(B.token)).expect(200)).body).toEqual([]);
  }, 180_000);

  it('E. duplicidade com cadastro manual: avisa na lista, só importa confirmando, e o contrato liga ao processo que já existe', async () => {
    const C = (seq: number) => `${CNPJ}-2-${String(seq).padStart(6, '0')}/2025`;
    // Órgão B cadastrou à mão o mesmo pregão (número escrito de outro jeito) e o contrato 13
    const proc = await ctx.dataSource.query(`SELECT * FROM licitacoes WHERE id = $1`, [licitacaoId]);
    const colunas = Object.keys(proc[0]).filter((k) => !['id', 'orgao_id', 'numero_processo', 'created_at', 'updated_at'].includes(k) && proc[0][k] !== null && typeof proc[0][k] !== 'object');
    const [manual] = await ctx.dataSource.query(
      `INSERT INTO licitacoes (orgao_id, numero_processo, ${colunas.join(', ')}) SELECT $1, 'Proc. Adm. nº 007/2025', ${colunas.join(', ')} FROM licitacoes WHERE id = $2 RETURNING id::text AS id`,
      [B.id, licitacaoId],
    );
    await ctx.dataSource.query(`UPDATE licitacoes SET selecao_externa = false, fase = 'PLANEJAMENTO' WHERE id = $1`, [manual.id]);
    const [forn] = await ctx.dataSource.query(`SELECT id::text AS id FROM fornecedores WHERE regexp_replace(cpf_cnpj, '\\D', '', 'g') = $1`, [FORNECEDOR_B]);
    await ctx.dataSource.query(
      `INSERT INTO contratos (numero_contrato, ano, sequencial, orgao_id, fornecedor_id, fornecedor_cnpj, fornecedor_razao_social, objeto, valor_inicial, valor_global, data_vigencia_inicio, data_vigencia_fim, status)
       VALUES ('Contrato 013/2025', 2025, 1, $1, $2, $3, 'Comercial Beta ME', 'Canetas', 100, 100, '2025-04-01', '2099-03-31', 'VIGENTE')`,
      [B.id, forn.id, FORNECEDOR_B],
    );

    // a lista avisa antes de importar
    const bp = await http().post('/api/migracao-processos/buscas').set(bearer(B.token)).send({ cnpj: CNPJ, ano: 2025, modalidades: [6] }).expect(201);
    const buscaP: any = await ate(`/api/migracao-processos/buscas/${bp.body.id}`, B.token);
    const lp = buscaP.linhas.find((x: any) => x.numero_controle === CTRL(7));
    expect(lp).toMatchObject({ importavel: true, possivel_duplicado: { id: manual.id, numero: 'Proc. Adm. nº 007/2025' } });
    const bc = await http().post('/api/migracao-processos/contratos/buscas').set(bearer(B.token)).send({ cnpj: CNPJ, ano: 2025 }).expect(201);
    const buscaC: any = await ate(`/api/migracao-processos/contratos/buscas/${bc.body.id}`, B.token);
    expect(buscaC.linhas.find((l: any) => l.numero === '13/2025').possivel_duplicado).toMatchObject({ numero: 'Contrato 013/2025' });
    expect(buscaC.linhas.find((l: any) => l.numero === '12/2025').possivel_duplicado).toBeNull();

    // sem confirmar: recusa, e nada é criado
    const antes = async () => (await ctx.dataSource.query(`SELECT (SELECT COUNT(*)::int FROM licitacoes WHERE orgao_id::text = $1) AS l, (SELECT COUNT(*)::int FROM contratos WHERE orgao_id::text = $1) AS c`, [B.id]))[0];
    expect(await antes()).toEqual({ l: 1, c: 1 });
    const r1 = await http().post('/api/migracao-processos/importacoes').set(bearer(B.token)).send({ numeros_controle: [CTRL(7)] }).expect(201);
    const i1: any = await ate(`/api/migracao-processos/importacoes/${r1.body.id}`, B.token);
    expect(i1.itens[0]).toMatchObject({ status: 'FALHOU' });
    expect(i1.itens[0].mensagem).toMatch(/Parece já estar cadastrado: processo Proc\. Adm\. nº 007\/2025/);
    const r2 = await http().post('/api/migracao-processos/contratos/importacoes').set(bearer(B.token)).send({ numeros_controle: [C(2)] }).expect(201);
    const i2: any = await ate(`/api/migracao-processos/contratos/importacoes/${r2.body.id}`, B.token);
    expect(i2.itens[0].mensagem).toMatch(/Parece já estar cadastrado: contrato Contrato 013\/2025/);
    expect(await antes()).toEqual({ l: 1, c: 1 });

    // o contrato 12 não é duplicado: entra e se liga ao processo cadastrado à mão, sem importar outro nem homologar por conta própria
    const r3 = await http().post('/api/migracao-processos/contratos/importacoes').set(bearer(B.token)).send({ numeros_controle: [C(1)] }).expect(201);
    const i3: any = await ate(`/api/migracao-processos/contratos/importacoes/${r3.body.id}`, B.token);
    expect(i3.itens[0].mensagem).toBeNull();
    expect(i3.itens[0].resumo).toMatchObject({ licitacao_id: manual.id, numero_processo: 'Proc. Adm. nº 007/2025' });
    expect(i3.itens[0].resumo.avisos.join(' ')).toMatch(/ligado ao processo Proc\. Adm\. nº 007\/2025, já cadastrado/);
    expect(await antes()).toEqual({ l: 1, c: 2 });
    expect((await ctx.dataSource.query(`SELECT fase::text AS fase FROM licitacoes WHERE id = $1`, [manual.id]))[0].fase).toBe('PLANEJAMENTO');

    // confirmando, o duplicado entra
    const r4 = await http().post('/api/migracao-processos/contratos/importacoes').set(bearer(B.token)).send({ numeros_controle: [C(2)], confirmados: [C(2)] }).expect(201);
    const i4: any = await ate(`/api/migracao-processos/contratos/importacoes/${r4.body.id}`, B.token);
    expect(i4.itens[0]).toMatchObject({ status: 'IMPORTADO' });
    expect(await antes()).toEqual({ l: 1, c: 3 });
  }, 180_000);

  it('F. portal da transparência (CR2): módulo próprio; só vigentes; itens e CNPJ lidos do PDF; aditivo vira termo', async () => {
    const corpo = { entidade: 'https://www.portalcr2.com.br/entidade/cidade-teste' };
    // o órgão A tem a Migração, mas NÃO o módulo do portal: a rota recusa
    await http().post('/api/migracao-processos/portal/buscas').set(bearer(A.token)).send(corpo).expect(403);
    const P = await criarOrgao(ctx, { nome: 'Prefeitura com portal CR2', modulos: [ModuloSistema.LICITACOES, ModuloSistema.CONTRATOS, ModuloSistema.FORNECEDORES, ModuloSistema.MIGRACAO_PROCESSOS, ModuloSistema.MIGRACAO_PORTAL_CR2] });
    await http().post('/api/migracao-processos/portal/buscas').set(bearer(P.token)).send({ entidade: 'isto não é endereço' }).expect(400);

    // a leitura por IA é simulada: o que importa aqui é o que o sistema faz com ela
    const ia = ctx.app.get(ImportarContratoIaService);
    const leitura = jest.spyOn(ia, 'extrairDadosContrato').mockImplementation(async (arquivo: any) =>
      /020/.test(arquivo.originalname)
        ? ({ fornecedor_cnpj: '11.222.333/0001-81', categoria: 'COMPRAS', data_assinatura: '2025-03-28', objeto: 'x', itens: [
            { descricao: 'Papel sulfite A4', unidade_medida: 'RESMA', quantidade: 60, valor_unitario: 10, valor_total: 600 },
            { descricao: 'Caneta azul', unidade_medida: 'UN', quantidade: 400, valor_unitario: 1, valor_total: 400 },
          ] } as any)
        : ({ fornecedor_cnpj: null, itens: [] } as any),
    );
    try {
      const b = await http().post('/api/migracao-processos/portal/buscas').set(bearer(P.token)).send(corpo).expect(201);
      await http().get(`/api/migracao-processos/portal/buscas/${b.body.id}`).set(bearer(A.token)).expect(403);
      const busca: any = await ate(`/api/migracao-processos/portal/buscas/${b.body.id}`, P.token);
      expect(busca.falha).toBeNull();
      expect(busca.total_no_portal).toBe(4);
      const linha = (n: string) => busca.linhas.find((l: any) => l.numero === n);
      // prorrogado pelo aditivo: vigente; o outro venceu
      expect(linha('020/2025')).toMatchObject({ vigente: true, importavel: true, vigencia_fim: '2099-06-30', termos: 1, documento_contratado: '' });
      expect(linha('021/2025')).toMatchObject({ vigente: false, importavel: false, motivo: 'Vigência encerrada.' });

      const r = await http().post('/api/migracao-processos/portal/importacoes').set(bearer(P.token)).send({ busca_id: b.body.id, chaves: [linha('020/2025').chave, linha('030/2025').chave, linha('021/2025').chave] }).expect(201);
      const imp: any = await ate(`/api/migracao-processos/portal/importacoes/${r.body.id}`, P.token);
      const [ok, semCnpj, vencido] = imp.itens;
      expect(ok.mensagem).toBeNull();
      expect(ok.resumo).toMatchObject({ itens: 2, itens_do_pdf: true, termos: 1, anexos: 2, cnpj_do_pdf: true, categoria: 'COMPRAS' });
      expect(semCnpj).toMatchObject({ status: 'FALHOU' });
      expect(semCnpj.mensagem).toMatch(/Sem CNPJ\/CPF do contratado/);
      expect(vencido.mensagem).toMatch(/Vigência encerrada/);

      const contratos = await ctx.dataSource.query(
        `SELECT id::text AS id, numero_contrato, status::text AS status, fornecedor_cnpj, valor_global, data_assinatura::text AS assinatura, data_vigencia_fim::text AS fim, fiscal_nome, arquivo_contrato FROM contratos WHERE orgao_id::text = $1`, [P.id]);
      expect(contratos).toHaveLength(1);
      expect(contratos[0]).toMatchObject({ numero_contrato: '020/2025', status: 'VIGENTE', fornecedor_cnpj: FORNECEDOR_A, assinatura: '2025-03-28', fim: '2099-06-30', fiscal_nome: 'Maria Fiscal' });
      expect(Number(contratos[0].valor_global)).toBe(1000);
      expect(contratos[0].arquivo_contrato).toMatch(/contrato-portal\.pdf$/);
      const itens = await ctx.dataSource.query(`SELECT descricao, quantidade_contratada, saldo_disponivel FROM itens_contrato WHERE contrato_id::text = $1 ORDER BY numero_item`, [contratos[0].id]);
      expect(itens.map((i: any) => [i.descricao, Number(i.quantidade_contratada), Number(i.saldo_disponivel)])).toEqual([['Papel sulfite A4', 60, 60], ['Caneta azul', 400, 400]]);
      const termos = await ctx.dataSource.query(`SELECT numero_termo, tipo::text AS tipo, nova_data_vigencia_fim::text AS novo_fim, prazo_acrescimo_dias FROM termos_aditivos WHERE contrato_id::text = $1`, [contratos[0].id]);
      expect(termos).toEqual([expect.objectContaining({ numero_termo: '1º aditivo de contrato', tipo: 'ADITIVO_PRAZO', novo_fim: '2099-06-30' })]);
      expect(Number(termos[0].prazo_acrescimo_dias)).toBeGreaterThan(1000);

      // não importa duas vezes
      const b2 = await http().post('/api/migracao-processos/portal/buscas').set(bearer(P.token)).send(corpo).expect(201);
      const busca2: any = await ate(`/api/migracao-processos/portal/buscas/${b2.body.id}`, P.token);
      expect(busca2.linhas.find((l: any) => l.numero === '020/2025')).toMatchObject({ importavel: false, ja_importado: { contrato_id: contratos[0].id } });
    } finally {
      leitura.mockRestore();
    }

    // no órgão A, o contrato 12/2025 já veio do PNCP: o portal avisa em vez de duplicar
    await http().put(`/api/orgaos/${A.id}/modulos`).set(bearer(ctx.tokenAdmin())).send({ modulos: [ModuloSistema.LICITACOES, ModuloSistema.CONTRATOS, ModuloSistema.FORNECEDORES, ModuloSistema.MIGRACAO_PROCESSOS, ModuloSistema.MIGRACAO_PORTAL_CR2] }).expect(200);
    const ba = await http().post('/api/migracao-processos/portal/buscas').set(bearer(A.token)).send(corpo).expect(201);
    const buscaA: any = await ate(`/api/migracao-processos/portal/buscas/${ba.body.id}`, A.token);
    expect(buscaA.linhas.find((l: any) => l.numero === '12/2025').possivel_duplicado).toMatchObject({ numero: '12/2025', motivo: 'Este contrato já veio do PNCP.' });
  }, 180_000);

  it('G. o que já está divulgado entra como "Edital publicado"; parcela no valor inicial vira o valor total; a reconferência corrige o que entrou antes', async () => {
    const K = `${CNPJ}-2-000001/2024`;
    const r = await http().post('/api/migracao-processos/contratos/importacoes').set(bearer(A.token)).send({ numeros_controle: [K] }).expect(201);
    const imp: any = await ate(`/api/migracao-processos/contratos/importacoes/${r.body.id}`, A.token);
    expect(imp.itens[0].mensagem).toBeNull();
    expect(imp.itens[0].resumo).toMatchObject({ valor: 1200, fase_processo: 'PUBLICADO' });
    const ler = async () => {
      const [c] = await ctx.dataSource.query(`SELECT id::text AS id, valor_inicial, valor_global, licitacao_id::text AS licitacao_id FROM contratos WHERE numero_controle_pncp = $1 AND orgao_id::text = $2`, [K, A.id]);
      const itens = await ctx.dataSource.query(`SELECT quantidade_contratada AS q, valor_unitario AS u, valor_total AS t FROM itens_contrato WHERE contrato_id = $1`, [c.id]);
      const [l] = await ctx.dataSource.query(`SELECT fase::text AS fase, selecao_externa, fase_interna_concluida, data_publicacao_edital, meio_divulgacao_oficial, referencia_divulgacao_oficial FROM licitacoes WHERE id = $1`, [c.licitacao_id]);
      return { c, itens, l };
    };
    const antes = await ler();
    expect(Number(antes.c.valor_inicial)).toBe(1200);
    expect(Number(antes.c.valor_global)).toBe(1200);
    expect(antes.itens.map((i: any) => [Number(i.q), Number(i.u), Number(i.t)])).toEqual([[12, 100, 1200]]);
    expect(antes.l).toMatchObject({ fase: 'PUBLICADO', selecao_externa: true, fase_interna_concluida: true, meio_divulgacao_oficial: 'PNCP', referencia_divulgacao_oficial: CTRL(10) });
    expect(new Date(antes.l.data_publicacao_edital).toISOString().slice(0, 10)).toBe('2025-03-10');
    // na tramitação aparece pela fase em que está, e não como fase interna
    const [proc] = await ctx.dataSource.query(`SELECT id::text AS id FROM processos WHERE referencia_id::text = $1`, [antes.c.licitacao_id]);
    const det = await http().get(`/api/processos/${proc.id}`).set(bearer(A.token)).expect(200);
    expect(det.body.etapa).toMatchObject({ rotulo: 'Edital publicado', tom: 'externa' });

    // como ficou quem importou antes desta regra: fase interna e contrato pelo valor da parcela
    await ctx.dataSource.query(`UPDATE licitacoes SET fase = 'PLANEJAMENTO' WHERE id = $1`, [antes.c.licitacao_id]);
    await ctx.dataSource.query(`UPDATE contratos SET valor_inicial = 100, valor_global = 100 WHERE id = $1`, [antes.c.id]);
    await ctx.dataSource.query(`UPDATE itens_contrato SET quantidade_contratada = 1, valor_total = 100, saldo_disponivel = 1 WHERE contrato_id = $1`, [antes.c.id]);
    await http().post('/api/migracao-processos/reconferencia').set(bearer(semModulo.token)).expect(403);
    await http().post('/api/migracao-processos/reconferencia').set(bearer(A.token)).expect(201);
    let estado: any;
    for (let i = 0; i < 120; i++) {
      estado = (await http().get('/api/migracao-processos/reconferencia').set(bearer(A.token)).expect(200)).body;
      if (!estado.em_andamento) break;
      await new Promise((ok) => setTimeout(ok, 250));
    }
    expect(estado.nao_corrigidos).toEqual([]);
    expect(estado.processos_publicados).toBe(1);
    expect(estado.contratos_corrigidos).toEqual(['40/2024: 100.00 → 1200.00']);
    const depois = await ler();
    expect(depois.l.fase).toBe('PUBLICADO');
    expect(Number(depois.c.valor_global)).toBe(1200);
    expect(depois.itens.map((i: any) => [Number(i.q), Number(i.u), Number(i.t)])).toEqual([[12, 100, 1200]]);
    // o que já estava certo (contratos 12 e 13, processo homologado) não foi tocado
    const [{ fase }] = await ctx.dataSource.query(`SELECT fase::text AS fase FROM licitacoes WHERE id = $1`, [licitacaoId]);
    expect(fase).toBe('HOMOLOGACAO');
  }, 120_000);

  it('H. portal CR2: junta os aditivos ao contrato que já veio do PNCP, e relê o PDF de quem entrou sem leitura', async () => {
    const corpo = { entidade: 'https://www.portalcr2.com.br/entidade/cidade-teste' };
    const ia = ctx.app.get(ImportarContratoIaService);
    // ── A: o 12/2025 veio do PNCP; o portal só acrescenta o aditivo ──
    const antes = await ctx.dataSource.query(`SELECT id::text AS id, valor_global, data_vigencia_fim::text AS fim FROM contratos WHERE orgao_id::text = $1 AND numero_contrato = '12/2025'`, [A.id]);
    const [{ n: total }] = await ctx.dataSource.query(`SELECT COUNT(*)::int AS n FROM contratos WHERE orgao_id::text = $1`, [A.id]);
    const ba = await http().post('/api/migracao-processos/portal/buscas').set(bearer(A.token)).send(corpo).expect(201);
    const buscaA: any = await ate(`/api/migracao-processos/portal/buscas/${ba.body.id}`, A.token);
    const k3 = buscaA.linhas.find((l: any) => l.numero === '12/2025');
    expect(k3).toMatchObject({ termos: 1, possivel_duplicado: { id: antes[0].id } });
    const r = await http().post('/api/migracao-processos/portal/importacoes').set(bearer(A.token)).send({ busca_id: ba.body.id, chaves: [k3.chave], complementar: [k3.chave] }).expect(201);
    const imp: any = await ate(`/api/migracao-processos/portal/importacoes/${r.body.id}`, A.token);
    expect(imp.itens[0].mensagem).toBeNull();
    expect(imp.itens[0]).toMatchObject({ status: 'IMPORTADO', contrato_id: antes[0].id, resumo: { origem: 'CR2_COMPLEMENTO', termos: 1, anexos: 1 } });
    expect((await ctx.dataSource.query(`SELECT COUNT(*)::int AS n FROM contratos WHERE orgao_id::text = $1`, [A.id]))[0].n).toBe(total);
    const depois = await ctx.dataSource.query(`SELECT valor_global, data_vigencia_fim::text AS fim, fiscal_nome FROM contratos WHERE id = $1`, [antes[0].id]);
    expect(depois[0]).toMatchObject({ valor_global: antes[0].valor_global, fim: antes[0].fim, fiscal_nome: 'Maria Fiscal' });
    expect(await ctx.dataSource.query(`SELECT numero_termo FROM termos_aditivos WHERE contrato_id::text = $1`, [antes[0].id])).toEqual([{ numero_termo: '1º aditivo de contrato' }]);
    // a busca seguinte já não oferece de novo
    const ba2 = await http().post('/api/migracao-processos/portal/buscas').set(bearer(A.token)).send(corpo).expect(201);
    const buscaA2: any = await ate(`/api/migracao-processos/portal/buscas/${ba2.body.id}`, A.token);
    expect(buscaA2.linhas.find((l: any) => l.numero === '12/2025')).toMatchObject({ importavel: false, ja_importado: { contrato_id: antes[0].id }, releitura_pendente: false });

    // ── B: entrou com a IA fora do ar (item único); depois relê e troca os itens ──
    const R = await criarOrgao(ctx, { nome: 'Órgão E2E releitura', modulos: [ModuloSistema.CONTRATOS, ModuloSistema.FORNECEDORES, ModuloSistema.MIGRACAO_PROCESSOS, ModuloSistema.MIGRACAO_PORTAL_CR2] });
    const leitura = jest.spyOn(ia, 'extrairDadosContrato').mockRejectedValue(new Error('A IA de importação de contratos está indisponível'));
    try {
      const bb = await http().post('/api/migracao-processos/portal/buscas').set(bearer(R.token)).send(corpo).expect(201);
      const buscaB: any = await ate(`/api/migracao-processos/portal/buscas/${bb.body.id}`, R.token);
      await http().post('/api/migracao-processos/portal/releituras').set(bearer(R.token)).send({ busca_id: bb.body.id }).expect(400); // nada pendente ainda
      const rb = await http().post('/api/migracao-processos/portal/importacoes').set(bearer(R.token)).send({ busca_id: bb.body.id, chaves: [buscaB.linhas.find((l: any) => l.numero === '12/2025').chave] }).expect(201);
      const impB: any = await ate(`/api/migracao-processos/portal/importacoes/${rb.body.id}`, R.token);
      expect(impB.itens[0].mensagem).toBeNull();
      expect(impB.itens[0].resumo).toMatchObject({ itens: 1, itens_do_pdf: false });
      const contratoId = impB.itens[0].contrato_id;

      leitura.mockResolvedValue({ fornecedor_cnpj: FORNECEDOR_A, categoria: 'COMPRAS', data_assinatura: '2025-03-30', numero_processo: 'PA 7/2025', itens: [{ descricao: 'Papel sulfite A4', unidade_medida: 'RESMA', quantidade: 100, valor_unitario: 10.5, valor_total: 1050 }] } as any);
      const bb2 = await http().post('/api/migracao-processos/portal/buscas').set(bearer(R.token)).send(corpo).expect(201);
      const buscaB2: any = await ate(`/api/migracao-processos/portal/buscas/${bb2.body.id}`, R.token);
      expect(buscaB2.linhas.find((l: any) => l.numero === '12/2025')).toMatchObject({ releitura_pendente: true });
      const rl = await http().post('/api/migracao-processos/portal/releituras').set(bearer(R.token)).send({ busca_id: bb2.body.id }).expect(201);
      const rel: any = await ate(`/api/migracao-processos/portal/importacoes/${rl.body.id}`, R.token);
      expect(rel.itens).toHaveLength(1);
      expect(rel.itens[0].mensagem).toBeNull();
      expect(rel.itens[0].resumo).toMatchObject({ itens: 1, itens_do_pdf: true, relido: true });
      const itens = await ctx.dataSource.query(`SELECT descricao, quantidade_contratada AS q, valor_unitario AS u FROM itens_contrato WHERE contrato_id::text = $1`, [contratoId]);
      expect(itens.map((i: any) => [i.descricao, Number(i.q), Number(i.u)])).toEqual([['Papel sulfite A4', 100, 10.5]]);
      const [c] = await ctx.dataSource.query(`SELECT data_assinatura::text AS assinatura, numero_processo FROM contratos WHERE id = $1`, [contratoId]);
      expect(c).toMatchObject({ assinatura: '2025-03-30', numero_processo: 'PA 7/2025' });
      // relido: sai da lista de pendentes
      const bb3 = await http().post('/api/migracao-processos/portal/buscas').set(bearer(R.token)).send(corpo).expect(201);
      const buscaB3: any = await ate(`/api/migracao-processos/portal/buscas/${bb3.body.id}`, R.token);
      expect(buscaB3.linhas.find((l: any) => l.numero === '12/2025')).toMatchObject({ releitura_pendente: false });
    } finally {
      leitura.mockRestore();
    }
  }, 120_000);
});
