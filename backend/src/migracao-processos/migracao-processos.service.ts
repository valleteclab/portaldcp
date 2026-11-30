/**
 * MIGRAÇÃO DE PROCESSOS — traz para o sistema, em lote, as contratações que o
 * órgão já publicou no PNCP (feitas em papel ou em outra plataforma).
 *
 * De cada contratação vêm: os dados do processo, os itens, os arquivos
 * publicados (viram peças dos autos) e, quando há resultado, o vencedor e o
 * valor de cada item. O processo é criado pela MESMA entrada "fase interna
 * feita fora" e o resultado é registrado pelo MESMO ato "resultado externo" —
 * nenhuma regra nova de criação mora aqui. Homologar e gerar contrato continuam
 * sendo atos de alguém do órgão, na tela do processo.
 *
 * O processo importado fica marcado como seleção externa: a publicação dele no
 * PNCP é da plataforma de origem, e a nossa fila não o envia de novo.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { PDFDocument } from 'pdf-lib';
import type { Ator } from '../auth/acesso/ator';
import { FaseInternaExternaService } from '../fase-interna/externa/fase-interna-externa.service';
import { ANEXO_MAX_BYTES } from '../fase-interna/pecas-fase-interna.service';
import { LicitacoesService } from '../licitacoes/licitacoes.service';
import { atorTransicaoDe } from '../licitacoes/transicoes/transicoes.tipos';
import { FornecedoresService } from '../fornecedores/fornecedores.service';
import { MigracaoProcessoImportado } from './migracao-processo.entity';
import { ArquivoPncp, ContratacaoPncp, PncpConsultaClient } from './pncp-consulta.client';
import { gerarExtratoPncpPdf } from './extrato-pncp-pdf';
import { ProcessoExistente, Suspeita, processoParecido } from './duplicidade';
import { ehZip, pdfsDoZip } from './ler-zip';
import {
  ItemPncp, MODALIDADES_PNCP, ResultadoPncp, criterioDoPncp, dispensaComLances, fundamentoDoPncp, itemParaCriar, lerNumeroControle,
  modalidadeDoPncp, modoDisputaDoPncp, numeroProcessoDoPncp, pecaDoDocumentoPncp, situacaoParaImportar, tipoContratacaoDoPncp, vencedorDoItem,
} from './mapa-pncp';

export const MAX_IMPORTAR_POR_VEZ = 60;
/** O processo migrado tramitou todo fora: não nasce no fluxo de instrução (que abriria a etapa "Demanda" para alguém). */
const FORA_DO_FLUXO = { foraDoFluxo: true };
const MAX_ARQUIVOS_POR_PROCESSO = 20;
const VALIDADE_TRABALHO_MS = 6 * 3600_000;

export interface LinhaContratacao {
  numero_controle: string;
  modalidade_id: number;
  modalidade: string;
  numero_compra: string;
  ano: number;
  processo: string;
  /** Unidade compradora (prefeitura, fundo, secretaria): municípios publicam tudo num CNPJ só. */
  unidade: string;
  objeto: string;
  situacao: string;
  srp: boolean;
  valor_estimado: number;
  valor_homologado: number;
  publicacao: string | null;
  link: string;
  importavel: boolean;
  motivo: string | null;
  ja_importado: { licitacao_id: string; numero_processo: string } | null;
  /** Processo cadastrado à mão que parece ser este (só entra se a pessoa confirmar). */
  possivel_duplicado: Suspeita | null;
}

interface TrabalhoBusca {
  tipo: 'BUSCA';
  id: string;
  orgao_id: string;
  cnpj: string;
  ano: number;
  status: 'EXECUTANDO' | 'CONCLUIDA';
  total: number;
  feitas: number;
  falhas: string[];
  linhas: LinhaContratacao[];
  criado: number;
}

export interface ItemImportacao {
  numero_controle: string;
  status: 'NA_FILA' | 'IMPORTANDO' | 'IMPORTADO' | 'FALHOU';
  mensagem: string | null;
  licitacao_id: string | null;
  numero_processo: string | null;
  resumo: Record<string, any> | null;
}

interface TrabalhoImportacao {
  tipo: 'IMPORTACAO';
  id: string;
  orgao_id: string;
  status: 'EXECUTANDO' | 'CONCLUIDA';
  itens: ItemImportacao[];
  criado: number;
}

const soDigitos = (t: unknown) => String(t ?? '').replace(/\D/g, '');
const linkPncp = (cnpj: string, ano: number, seq: number) => `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}`;

function mensagemDe(e: unknown): string {
  if (e instanceof HttpException) {
    const r: any = e.getResponse();
    const erros = Array.isArray(r?.erros) ? r.erros.map((x: any) => x?.mensagem).filter(Boolean) : [];
    if (erros.length) return erros.slice(0, 4).join(' ');
    return Array.isArray(r?.message) ? r.message.join(' ') : String(r?.message ?? e.message);
  }
  return e instanceof Error ? e.message : String(e);
}

@Injectable()
export class MigracaoProcessosService {
  private readonly logger = new Logger(MigracaoProcessosService.name);
  /** Buscas e importações em andamento (a consulta ao PNCP leva minutos; a tela acompanha). */
  private readonly trabalhos = new Map<string, TrabalhoBusca | TrabalhoImportacao>();

  constructor(
    private readonly ds: DataSource,
    @InjectRepository(MigracaoProcessoImportado) private readonly repo: Repository<MigracaoProcessoImportado>,
    private readonly pncp: PncpConsultaClient,
    private readonly externa: FaseInternaExternaService,
    private readonly licitacoes: LicitacoesService,
    private readonly fornecedores: FornecedoresService,
  ) {}

  private limpar() {
    const agora = Date.now();
    for (const [id, t] of this.trabalhos) if (agora - t.criado > VALIDADE_TRABALHO_MS) this.trabalhos.delete(id);
  }

  private trabalhoDoOrgao<T extends 'BUSCA' | 'IMPORTACAO'>(id: string, orgaoId: string, tipo: T) {
    const t = this.trabalhos.get(id);
    // De outro órgão (ou de outro tipo) é como se não existisse
    if (!t || t.orgao_id !== orgaoId || t.tipo !== tipo) throw new NotFoundException('Trabalho não encontrado (pode ter expirado). Comece de novo.');
    return t as T extends 'BUSCA' ? TrabalhoBusca : TrabalhoImportacao;
  }

  async cnpjDoOrgao(orgaoId: string): Promise<{ cnpj: string; nome: string }> {
    const [o] = await this.ds.query(`SELECT cnpj, nome FROM orgaos WHERE id::text = $1`, [orgaoId]);
    return { cnpj: soDigitos(o?.cnpj), nome: String(o?.nome ?? '') };
  }

  opcoes() {
    return { modalidades: MODALIDADES_PNCP.map((m) => ({ id: m.id, nome: m.nome, importavel: !!m.nossa })), max_por_vez: MAX_IMPORTAR_POR_VEZ };
  }

  /** Já importadas neste órgão, por número de controle. */
  private async importadas(orgaoId: string, controles: string[]) {
    if (!controles.length) return new Map<string, MigracaoProcessoImportado>();
    const lista = await this.repo.find({ where: { orgao_id: orgaoId, numero_controle_pncp: In(controles) } });
    // processo excluído depois de importado deixa de contar (pode importar de novo)
    const vivos: Array<{ id: string }> = lista.length
      ? await this.ds.query(`SELECT id::text AS id FROM licitacoes WHERE id::text = ANY($1::text[])`, [lista.map((l) => l.licitacao_id)])
      : [];
    const ok = new Set(vivos.map((v) => v.id));
    const mortos = lista.filter((l) => !ok.has(l.licitacao_id));
    if (mortos.length) await this.repo.remove(mortos);
    return new Map(lista.filter((l) => ok.has(l.licitacao_id)).map((l) => [l.numero_controle_pncp, l]));
  }

  /** Processos do órgão que NÃO vieram da migração (cadastrados à mão ou feitos no sistema). */
  private async processosCadastrados(orgaoId: string): Promise<ProcessoExistente[]> {
    return this.ds.query(
      `SELECT l.id::text AS id, l.numero_processo, l.numero_edital, l.modalidade::text AS modalidade, l.numero_controle_pncp
         FROM licitacoes l
        WHERE l.orgao_id::text = $1
          AND NOT EXISTS (SELECT 1 FROM migracao_processos_importados m WHERE m.licitacao_id::text = l.id::text)`,
      [orgaoId],
    );
  }

  private suspeita(c: ContratacaoPncp, existentes: ProcessoExistente[]): Suspeita | null {
    return processoParecido(
      { numeroControle: c.numeroControlePNCP, processo: c.processo ?? null, numeroCompra: c.numeroCompra ?? null, ano: Number(c.anoCompra), modalidade: modalidadeDoPncp(c.modalidadeId) },
      existentes,
    );
  }

  /** Processo já cadastrado à mão que parece ser esta contratação do PNCP (ou null). */
  async processoExistenteParecido(orgaoId: string, c: ContratacaoPncp): Promise<Suspeita | null> {
    return this.suspeita(c, await this.processosCadastrados(orgaoId));
  }

  // ── Busca ─────────────────────────────────────────────────────────────

  /** Começa a busca das contratações do ano (uma consulta por modalidade) e devolve o trabalho para acompanhar. */
  async iniciarBusca(orgaoId: string, corpo: { cnpj?: string; ano?: number | string; modalidades?: unknown }) {
    this.limpar();
    const cnpj = soDigitos(corpo?.cnpj) || (await this.cnpjDoOrgao(orgaoId)).cnpj;
    if (cnpj.length !== 14) throw new BadRequestException('Informe o CNPJ do órgão (14 dígitos).');
    const ano = Number(corpo?.ano);
    const anoAtual = new Date().getFullYear();
    if (!Number.isInteger(ano) || ano < 2021 || ano > anoAtual + 1) throw new BadRequestException(`Informe o ano (de 2021 a ${anoAtual + 1}).`);
    const pedidas = Array.isArray(corpo?.modalidades) ? corpo.modalidades.map(Number) : [];
    const modalidades = MODALIDADES_PNCP.filter((m) => m.nossa && (!pedidas.length || pedidas.includes(m.id)));
    if (!modalidades.length) throw new BadRequestException('Escolha ao menos uma modalidade.');

    const t: TrabalhoBusca = { tipo: 'BUSCA', id: randomUUID(), orgao_id: orgaoId, cnpj, ano, status: 'EXECUTANDO', total: modalidades.length, feitas: 0, falhas: [], linhas: [], criado: Date.now() };
    this.trabalhos.set(t.id, t);
    void this.executarBusca(t, modalidades).catch((e) => this.logger.error(`Busca ${t.id}: ${e?.message}`));
    return this.estadoBusca(t);
  }

  private async executarBusca(t: TrabalhoBusca, modalidades: Array<{ id: number; nome: string }>) {
    const fila = [...modalidades];
    const existentes = await this.processosCadastrados(t.orgao_id);
    const operario = async () => {
      for (let m = fila.shift(); m; m = fila.shift()) {
        try {
          const lista = await this.pncp.contratacoesDoAno(t.cnpj, t.ano, m.id);
          const ja = await this.importadas(t.orgao_id, lista.map((c) => c.numeroControlePNCP));
          t.linhas.push(...lista.map((c) => this.linha(c, ja, existentes)));
        } catch (e) {
          t.falhas.push(`${m.nome}: ${mensagemDe(e)}`);
        }
        t.feitas += 1;
      }
    };
    await Promise.all([operario(), operario()]); // duas modalidades por vez: o PNCP é lento e recusa rajadas
    t.linhas.sort((a, b) => String(b.publicacao ?? '').localeCompare(String(a.publicacao ?? '')));
    t.status = 'CONCLUIDA';
  }

  private linha(c: ContratacaoPncp, ja: Map<string, MigracaoProcessoImportado>, existentes: ProcessoExistente[]): LinhaContratacao {
    const ref = lerNumeroControle(c.numeroControlePNCP);
    const s = situacaoParaImportar(c);
    const feito = ja.get(c.numeroControlePNCP);
    return {
      numero_controle: c.numeroControlePNCP,
      modalidade_id: Number(c.modalidadeId),
      modalidade: String(c.modalidadeNome ?? ''),
      numero_compra: String(c.numeroCompra ?? ''),
      ano: Number(c.anoCompra),
      processo: String(c.processo ?? ''),
      unidade: String(c.unidadeOrgao?.nomeUnidade ?? ''),
      objeto: String(c.objetoCompra ?? ''),
      situacao: String(c.situacaoCompraNome ?? ''),
      srp: !!c.srp,
      valor_estimado: Number(c.valorTotalEstimado) || 0,
      valor_homologado: Number(c.valorTotalHomologado) || 0,
      publicacao: c.dataPublicacaoPncp ? String(c.dataPublicacaoPncp).slice(0, 10) : null,
      link: ref ? linkPncp(ref.cnpj, ref.ano, ref.sequencial) : '',
      importavel: s.importavel && !!ref && !feito,
      motivo: feito ? 'Já importada.' : !ref ? 'Número de controle fora do padrão.' : s.motivo,
      ja_importado: feito ? { licitacao_id: feito.licitacao_id, numero_processo: feito.numero_processo } : null,
      possivel_duplicado: feito ? null : this.suspeita(c, existentes),
    };
  }

  private estadoBusca(t: TrabalhoBusca) {
    return { id: t.id, cnpj: t.cnpj, ano: t.ano, status: t.status, total: t.total, feitas: t.feitas, falhas: t.falhas, linhas: t.linhas };
  }

  busca(id: string, orgaoId: string) {
    return this.estadoBusca(this.trabalhoDoOrgao(id, orgaoId, 'BUSCA'));
  }

  // ── Importação ────────────────────────────────────────────────────────

  async iniciarImportacao(ator: Ator, orgaoId: string, nomeDeQuem: string, controles: unknown, confirmados?: unknown) {
    const liberados = new Set((Array.isArray(confirmados) ? confirmados : []).map((c) => String(c ?? '').trim()));
    this.limpar();
    const lista = [...new Set((Array.isArray(controles) ? controles : []).map((c) => String(c ?? '').trim()).filter(Boolean))];
    if (!lista.length) throw new BadRequestException('Escolha ao menos uma contratação para importar.');
    if (lista.length > MAX_IMPORTAR_POR_VEZ) throw new BadRequestException(`No máximo ${MAX_IMPORTAR_POR_VEZ} contratações por vez.`);
    const invalido = lista.find((c) => !lerNumeroControle(c));
    if (invalido) throw new BadRequestException(`Número de controle inválido: ${invalido}`);
    const emCurso = [...this.trabalhos.values()].some((x) => x.tipo === 'IMPORTACAO' && x.orgao_id === orgaoId && x.status === 'EXECUTANDO');
    if (emCurso) throw new BadRequestException('Já existe uma importação em andamento neste órgão. Aguarde terminar.');

    const t: TrabalhoImportacao = {
      tipo: 'IMPORTACAO', id: randomUUID(), orgao_id: orgaoId, status: 'EXECUTANDO', criado: Date.now(),
      itens: lista.map((numero_controle) => ({ numero_controle, status: 'NA_FILA', mensagem: null, licitacao_id: null, numero_processo: null, resumo: null })),
    };
    this.trabalhos.set(t.id, t);
    void (async () => {
      for (const item of t.itens) {
        item.status = 'IMPORTANDO';
        try {
          const r = await this.importarUma(ator, orgaoId, nomeDeQuem, item.numero_controle, { permitirDuplicado: liberados.has(item.numero_controle) });
          Object.assign(item, { status: 'IMPORTADO', licitacao_id: r.licitacao_id, numero_processo: r.numero_processo, resumo: r.resumo, mensagem: null });
        } catch (e) {
          item.status = 'FALHOU';
          item.mensagem = mensagemDe(e).slice(0, 600);
          this.logger.warn(`Importação ${item.numero_controle}: ${item.mensagem}`);
        }
      }
      t.status = 'CONCLUIDA';
    })();
    return this.estadoImportacao(t);
  }

  private estadoImportacao(t: TrabalhoImportacao) {
    return { id: t.id, status: t.status, total: t.itens.length, feitas: t.itens.filter((i) => i.status === 'IMPORTADO' || i.status === 'FALHOU').length, itens: t.itens };
  }

  importacao(id: string, orgaoId: string) {
    return this.estadoImportacao(this.trabalhoDoOrgao(id, orgaoId, 'IMPORTACAO'));
  }

  historico(orgaoId: string) {
    return this.repo.find({ where: { orgao_id: orgaoId }, order: { importado_em: 'DESC' }, take: 300 });
  }

  /** Junta vários PDFs num só (um arquivo por peça). O que não abrir fica de fora, com aviso. */
  private async unir(pdfs: Array<{ nome: string; buffer: Buffer }>, avisos: string[]): Promise<Buffer | null> {
    if (pdfs.length === 1) return pdfs[0].buffer;
    const saida = await PDFDocument.create();
    let paginas = 0;
    for (const p of pdfs) {
      try {
        const origem = await PDFDocument.load(p.buffer, { ignoreEncryption: true });
        for (const pg of await saida.copyPages(origem, origem.getPageIndices())) {
          saida.addPage(pg);
          paginas += 1;
        }
      } catch {
        avisos.push(`Documento "${p.nome}" não pôde ser lido como PDF e ficou de fora.`);
      }
    }
    return paginas ? Buffer.from(await saida.save()) : null;
  }

  /** Arquivos publicados → um PDF por tipo de peça, com a classificação que a entrada "feita fora" espera. */
  private async pecasDoPncp(ref: { cnpj: string; ano: number; sequencial: number }, extrato: Buffer, hoje: string, avisos: string[]) {
    let publicados: ArquivoPncp[] = [];
    try {
      publicados = await this.pncp.arquivos(ref.cnpj, ref.ano, ref.sequencial);
    } catch (e) {
      avisos.push(`Não foi possível listar os arquivos no PNCP (${mensagemDe(e)}).`);
    }
    const noPncp = publicados.length;
    if (publicados.length > MAX_ARQUIVOS_POR_PROCESSO) {
      avisos.push(`O PNCP tem ${publicados.length} arquivos; entraram os ${MAX_ARQUIVOS_POR_PROCESSO} primeiros.`);
      publicados = publicados.slice(0, MAX_ARQUIVOS_POR_PROCESSO);
    }
    const grupos = new Map<string, Array<{ nome: string; buffer: Buffer; data: string }>>();
    grupos.set('OUT', [{ nome: 'Extrato do PNCP', buffer: extrato, data: hoje }]);
    for (const a of publicados) {
      const nome = String(a.titulo || a.tipoDocumentoNome || `documento ${a.sequencialDocumento ?? ''}`).trim();
      let buffer: Buffer | null = null;
      try {
        buffer = a.url || a.uri ? await this.pncp.baixar(String(a.url || a.uri)) : null;
      } catch (e) {
        avisos.push(`Documento "${nome}" não foi baixado (${mensagemDe(e)}).`);
        continue;
      }
      if (!buffer?.length) { avisos.push(`Documento "${nome}" não foi baixado.`); continue; }
      if (buffer.length > ANEXO_MAX_BYTES) { avisos.push(`Documento "${nome}" passa do tamanho máximo e ficou de fora.`); continue; }
      const tipoDoArquivo = pecaDoDocumentoPncp(a.tipoDocumentoNome, nome);
      const data = a.dataPublicacaoPncp && String(a.dataPublicacaoPncp).slice(0, 10) <= hoje ? String(a.dataPublicacaoPncp).slice(0, 10) : hoje;
      // Atas e contratos costumam vir zipados: aproveita os PDFs de dentro
      const pdfs = ehZip(buffer) ? pdfsDoZip(buffer, { maxBytes: ANEXO_MAX_BYTES }) : buffer.subarray(0, 5).toString('latin1') === '%PDF-' ? [{ nome, buffer }] : [];
      if (!pdfs.length) { avisos.push(`Documento "${nome}" não é PDF e ficou de fora (baixe no PNCP e junte ao processo, se precisar).`); continue; }
      // dentro de um zip, cada PDF é classificado pelo próprio nome
      for (const x of pdfs) {
        const tipo = pdfs.length > 1 || x.nome !== nome ? pecaDoDocumentoPncp(a.tipoDocumentoNome, x.nome) : tipoDoArquivo;
        grupos.set(tipo, [...(grupos.get(tipo) ?? []), { nome: x.nome, buffer: x.buffer, data }]);
      }
    }
    const aproveitados = [...grupos.values()].reduce((n, l) => n + l.length, 0) - 1; // sem contar o extrato
    const arquivos: Array<{ buffer: Buffer; originalname: string; mimetype: string; size: number }> = [];
    const pecas: Array<Record<string, unknown>> = [];
    for (const [tipo, lista] of grupos) {
      let unido = await this.unir(lista, avisos);
      if (unido && unido.length > ANEXO_MAX_BYTES) {
        avisos.push(`Os documentos ${lista.map((l) => `"${l.nome}"`).join(', ').slice(0, 200)} juntos passam do tamanho máximo; entrou só o primeiro.`);
        unido = lista[0].buffer;
      }
      if (!unido) continue;
      pecas.push({
        arquivo: arquivos.length,
        tipo,
        numero_peca: lista.map((l) => l.nome).join(' + ').slice(0, 120),
        data_documento: lista[0].data,
        observacao: tipo === 'OUT' && lista.length > 1 ? `Importado do PNCP: extrato da contratação e ${lista.length - 1} outro(s) documento(s) publicado(s).` : 'Importado do PNCP.',
      });
      arquivos.push({ buffer: unido, originalname: `${tipo}-pncp.pdf`, mimetype: 'application/pdf', size: unido.length });
    }
    return { arquivos, pecas, publicados: noPncp, aproveitados };
  }

  /** Fornecedor pelo CNPJ/CPF: o do cadastro, ou um cadastro rápido com o nome que veio do PNCP. */
  async fornecedorDoDocumento(documento: string, nome: string | null | undefined): Promise<string> {
    const doc = soDigitos(documento);
    const existente = await this.fornecedores.verificarCnpjExistente(doc, undefined, true).catch(() => null);
    if (existente?.existe && existente.fornecedor?.id) return String(existente.fornecedor.id);
    return String((await this.fornecedores.cadastroRapidoOrgao(doc, String(nome || `Fornecedor ${doc}`))).id);
  }

  /** Processo já importado deste órgão para a contratação do PNCP (ou null). */
  async processoImportado(orgaoId: string, numeroControleCompra: string): Promise<{ licitacao_id: string; numero_processo: string } | null> {
    const r = (await this.importadas(orgaoId, [numeroControleCompra])).get(numeroControleCompra);
    return r ? { licitacao_id: r.licitacao_id, numero_processo: r.numero_processo } : null;
  }

  /**
   * O que veio do PNCP JÁ FOI divulgado: o processo entra em "Edital publicado"
   * (a fase em que a seleção externa fica enquanto corre na plataforma de
   * origem), com a data de divulgação do PNCP — e não na fase interna. Sem
   * resultado ainda, é ali que ele espera o "Registrar resultado externo".
   */
  async marcarPublicado(licitacaoId: string, c: ContratacaoPncp): Promise<boolean> {
    const data = (v?: string | null) => (v && !isNaN(new Date(v).getTime()) ? new Date(v) : null);
    const r = await this.ds.query(
      `UPDATE licitacoes
          SET fase_anterior = fase, fase = 'PUBLICADO', fase_interna_concluida = true,
              data_publicacao_edital = COALESCE($2, data_publicacao_edital, now()),
              data_divulgacao_oficial = COALESCE($2, data_divulgacao_oficial, now()),
              meio_divulgacao_oficial = 'PNCP', referencia_divulgacao_oficial = $3,
              data_inicio_acolhimento = COALESCE($4, data_inicio_acolhimento),
              data_fim_acolhimento = COALESCE($5, data_fim_acolhimento)
        WHERE id = $1 AND selecao_externa = true
          AND fase IN ('PLANEJAMENTO','TERMO_REFERENCIA','PESQUISA_PRECOS','ANALISE_JURIDICA','APROVACAO_INTERNA')
        RETURNING id`,
      [licitacaoId, data(c.dataPublicacaoPncp), String(c.numeroControlePNCP ?? '').slice(0, 500) || null, data(c.dataAberturaProposta), data(c.dataEncerramentoProposta)],
    );
    return (r?.[0]?.length ?? r?.length ?? 0) > 0;
  }

  /** Importa UMA contratação. Erro aqui = nada foi criado (ou o processo foi criado e o resto vira aviso). */
  async importarUma(ator: Ator, orgaoId: string, nomeDeQuem: string, numeroControle: string, opcoes: { permitirDuplicado?: boolean } = {}) {
    const ref = lerNumeroControle(numeroControle);
    if (!ref) throw new BadRequestException('Número de controle do PNCP inválido.');
    if ((await this.importadas(orgaoId, [numeroControle])).has(numeroControle)) throw new BadRequestException('Esta contratação já foi importada neste órgão.');

    const c = await this.pncp.contratacao(ref.cnpj, ref.ano, ref.sequencial);
    if (!c) throw new NotFoundException('Contratação não encontrada no PNCP.');
    const s = situacaoParaImportar(c);
    const modalidade = modalidadeDoPncp(c.modalidadeId);
    if (!s.importavel || !modalidade) throw new BadRequestException(s.motivo || 'Contratação não importável.');

    // Já cadastrado à mão? Só entra de novo se quem importa confirmou
    const parecido = await this.processoExistenteParecido(orgaoId, c);
    if (parecido && !opcoes.permitirDuplicado) {
      throw new BadRequestException(`Parece já estar cadastrado: processo ${parecido.numero}. ${parecido.motivo} Para importar mesmo assim, marque e confirme.`);
    }

    const itensPncp = await this.pncp.itens(ref.cnpj, ref.ano, ref.sequencial);
    if (!itensPncp.length) throw new BadRequestException('A contratação não tem itens publicados no PNCP.');

    // Vencedores: uma consulta por item com resultado (quatro por vez)
    const avisos: string[] = [];
    const vencedores = new Map<number, ResultadoPncp>();
    const comResultado = itensPncp.filter((i) => i.temResultado);
    const fila = [...comResultado];
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let i = fila.shift(); i; i = fila.shift()) {
          try {
            const v = vencedorDoItem(await this.pncp.resultados(ref.cnpj, ref.ano, ref.sequencial, Number(i.numeroItem)));
            if (v) vencedores.set(Number(i.numeroItem), v);
          } catch (e) {
            avisos.push(`Item ${i.numeroItem}: resultado não consultado (${mensagemDe(e)}).`);
          }
        }
      }),
    );

    // Itens (a ordem da lista é o número do item no processo)
    const itens: Array<Record<string, unknown>> = [];
    const numeroPncpDaPosicao: number[] = [];
    for (const i of [...itensPncp].sort((a, b) => Number(a.numeroItem) - Number(b.numeroItem))) {
      const r = itemParaCriar(i as ItemPncp, vencedores.get(Number(i.numeroItem)) ?? null);
      if (r.aviso) avisos.push(r.aviso);
      if (!r.item) continue;
      itens.push({ ...r.item, descricao: r.item.descricao_resumida.slice(0, 500) });
      numeroPncpDaPosicao.push(Number(i.numeroItem));
    }
    if (!itens.length) throw new BadRequestException(`Nenhum item pôde ser importado. ${avisos.slice(0, 3).join(' ')}`);

    const tipo = tipoContratacaoDoPncp(c.objetoCompra, itensPncp);
    let numeroProcesso = numeroProcessoDoPncp(c);
    const [repetido] = await this.ds.query(`SELECT 1 FROM licitacoes WHERE numero_processo = $1 AND orgao_id::text = $2 LIMIT 1`, [numeroProcesso, orgaoId]);
    if (repetido) {
      numeroProcesso = `${numeroProcesso} (PNCP ${ref.sequencial}/${ref.ano})`.slice(0, 60);
      avisos.push(`Já havia um processo com este número no órgão; importado como "${numeroProcesso}".`);
    }

    const { nome: orgaoNome } = await this.cnpjDoOrgao(orgaoId);
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const link = linkPncp(ref.cnpj, ref.ano, ref.sequencial);
    const extrato = gerarExtratoPncpPdf({ orgao: String(c.orgaoEntidade?.razaoSocial || orgaoNome), contratacao: c, itens: itensPncp, vencedores, importadoPor: nomeDeQuem, link });
    const { arquivos, pecas, publicados, aproveitados } = await this.pecasDoPncp(ref, extrato, hoje, avisos);

    const criterio = criterioDoPncp(itensPncp[0]?.criterioJulgamentoNome);
    const dados = (comCriterio: boolean) => ({
      modalidade,
      tipo_contratacao: tipo,
      fundamento_legal: fundamentoDoPncp(modalidade, c.amparoLegal?.codigo, tipo),
      criterio_julgamento: comCriterio ? criterio : null,
      modo_disputa: comCriterio ? modoDisputaDoPncp(c.modoDisputaNome) : null,
      dispensa_com_lances: dispensaComLances(modalidade, c.modoDisputaNome) ?? undefined,
      objeto: String(c.objetoCompra ?? '').replace(/\s+/g, ' ').trim().slice(0, 4000),
      numero_processo: numeroProcesso,
      numero_edital: `${String(c.numeroCompra ?? '').trim()}/${c.anoCompra}`.slice(0, 60),
      area_demandante: String(c.unidadeOrgao?.nomeUnidade ?? '').slice(0, 200) || null,
      itens,
      classificacao: { pecas },
    });
    let criado;
    try {
      criado = await this.externa.criarProcesso(ator, { dados: dados(true) }, arquivos, FORA_DO_FLUXO);
    } catch (e) {
      // Critério/modo de disputa do PNCP que a nossa regra não aceita para a modalidade: cai no padrão dela
      if (!(e instanceof HttpException) || e.getStatus() !== 400 || (!criterio && !modoDisputaDoPncp(c.modoDisputaNome))) throw e;
      criado = await this.externa.criarProcesso(ator, { dados: dados(false) }, arquivos, FORA_DO_FLUXO);
      avisos.push('Critério de julgamento ou modo de disputa do PNCP não se aplica aqui a esta modalidade; ficou o padrão.');
    }
    const licitacaoId = criado.licitacao_id;
    for (const p of criado.pendencias ?? []) avisos.push(`Documento não juntado: ${(p as any).titulo ?? (p as any).tipo} (${(p as any).erro ?? 'erro'}).`);

    // Seleção externa: a compra já está no PNCP pela plataforma de origem — a nossa fila não publica de novo
    const plataforma = (() => {
      try {
        return c.linkSistemaOrigem ? new URL(c.linkSistemaOrigem).hostname.replace(/^www\./, '') : 'outra plataforma (importado do PNCP)';
      } catch {
        return 'outra plataforma (importado do PNCP)';
      }
    })();
    await this.ds.query(
      `UPDATE licitacoes SET selecao_externa = true, plataforma_externa = $2, numero_processo_externo = $3, url_externa = $4, link_pncp = $5 WHERE id = $1`,
      [licitacaoId, plataforma.slice(0, 120), `${String(c.numeroCompra ?? '').trim()}/${c.anoCompra}`.slice(0, 60), (c.linkSistemaOrigem || link).slice(0, 300), link],
    );
    await this.marcarPublicado(licitacaoId, c);

    // Resultado: vencedor e valor de cada item que já tem
    let comVencedor = 0;
    if (vencedores.size) {
      try {
        const nossos: Array<{ id: string; numero_item: number }> = await this.ds.query(`SELECT id::text AS id, numero_item FROM itens_licitacao WHERE licitacao_id = $1`, [licitacaoId]);
        const idDoNumero = new Map(nossos.map((n) => [Number(n.numero_item), n.id]));
        const fornecedorDoDoc = new Map<string, string>();
        const linhas: Array<{ item_id: string; fornecedor_id: string; valor_unitario: number }> = [];
        for (const [posicao, numeroPncp] of numeroPncpDaPosicao.entries()) {
          const v = vencedores.get(numeroPncp);
          const itemId = idDoNumero.get(posicao + 1);
          if (!v || !itemId) continue;
          const doc = soDigitos(v.niFornecedor);
          let fornecedorId = fornecedorDoDoc.get(doc);
          if (!fornecedorId) {
            fornecedorId = await this.fornecedorDoDocumento(doc, v.nomeRazaoSocialFornecedor);
            fornecedorDoDoc.set(doc, fornecedorId);
          }
          linhas.push({ item_id: itemId, fornecedor_id: fornecedorId, valor_unitario: Number(v.valorUnitarioHomologado) });
        }
        if (linhas.length) {
          await this.licitacoes.registrarResultadoExterno(
            licitacaoId,
            { plataforma_externa: plataforma.slice(0, 120), numero_processo_externo: `${String(c.numeroCompra ?? '').trim()}/${c.anoCompra}`.slice(0, 60), url_externa: (c.linkSistemaOrigem || link).slice(0, 300), itens: linhas },
            atorTransicaoDe(ator),
          );
          comVencedor = linhas.length;
        }
      } catch (e) {
        avisos.push(`O resultado não foi registrado (${mensagemDe(e)}). Registre em Mais ações › Registrar resultado externo.`);
      }
    }

    const resumo = {
      modalidade: c.modalidadeNome, situacao_pncp: c.situacaoCompraNome, itens: itens.length, itens_no_pncp: itensPncp.length, itens_com_vencedor: comVencedor,
      documentos: criado.juntadas?.length ?? 0, documentos_no_pncp: publicados, arquivos_aproveitados: aproveitados, valor_estimado: Number(c.valorTotalEstimado) || 0, valor_homologado: Number(c.valorTotalHomologado) || 0, link, avisos,
    };
    await this.repo.save(this.repo.create({ orgao_id: orgaoId, numero_controle_pncp: numeroControle, licitacao_id: licitacaoId, numero_processo: criado.numero_processo || numeroProcesso, resumo, importado_por: nomeDeQuem }));
    this.logger.log(`PNCP ${numeroControle} importado como ${criado.numero_processo} (${itens.length} itens, ${comVencedor} com vencedor, ${resumo.documentos} peças)`);
    return { licitacao_id: licitacaoId, numero_processo: criado.numero_processo || numeroProcesso, resumo };
  }
}
