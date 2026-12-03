/**
 * MIGRAÇÃO DE CONTRATOS — traz do PNCP os contratos que o órgão já assinou.
 *
 * O contrato entra como o PNCP diz que ele está HOJE (vigente, encerrado ou
 * rescindido), com o PDF publicado, ligado ao processo de origem. Se o processo
 * ainda não foi importado, é importado junto. Os itens vêm do que o contratado
 * venceu na licitação — quando a soma fecha com o valor do contrato; senão
 * entra um item único com o objeto, para o órgão detalhar.
 *
 * Nada é enviado ao PNCP: o contrato já está lá, e fica marcado como enviado.
 * Aditivos publicados ajustam vigência e valor, mas não são cadastrados como
 * termos aditivos aqui (aviso na importação).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { Ator } from '../auth/acesso/ator';
import { Contrato } from '../contratos/entities/contrato.entity';
import { ItemContrato } from '../almoxarifado/entities/item-contrato.entity';
import { ItemCronograma } from '../contratos/entities/item-cronograma.entity';
import { ContratosService } from '../contratos/contratos.service';
import { TipoDocumentoContrato } from '../contratos/entities/documento-contrato.entity';
import { ResultadoService } from '../resultado/resultado.service';
import { ANEXO_MAX_BYTES } from '../fase-interna/pecas-fase-interna.service';
import { MigracaoContratoImportado } from './migracao-contrato.entity';
import { MAX_IMPORTAR_POR_VEZ, MigracaoProcessosService } from './migracao-processos.service';
import { camposDeSecretaria } from '../contratos/secretarias-contrato';
import { ContratoPncp, PncpConsultaClient, TermoContratoPncp } from './pncp-consulta.client';
import { ehZip, pdfsDoZip } from './ler-zip';
import { ContratoExistente, Suspeita, contratoParecido } from './duplicidade';
import { lerNumeroControle } from './mapa-pncp';
import {
  ItemDoContratoMigrado, ItemVencido, itensDoCronogramaMigrado, categoriaDoContratoPncp, contratoParaImportar, itensDoContratoMigrado, lerNumeroControleContrato, valorDoContratoPncp, modalidadeExecucaoDaCategoria,
  numeroDoContratoPncp, situacaoDoContrato, tipoDoContratoPncp, unidadeDoItemContrato,
} from './mapa-contrato-pncp';

export interface LinhaContrato {
  numero_controle: string;
  numero: string;
  tipo: string;
  categoria: string;
  unidade: string;
  fornecedor: string;
  fornecedor_documento: string;
  objeto: string;
  valor: number;
  assinatura: string | null;
  vigencia_inicio: string | null;
  vigencia_fim: string | null;
  vigente: boolean;
  /** O PNCP marca como contrato de receita (costuma ser erro de preenchimento do órgão). */
  receita: boolean;
  processo: string;
  numero_controle_compra: string | null;
  processo_importado: { licitacao_id: string; numero_processo: string } | null;
  link: string;
  importavel: boolean;
  motivo: string | null;
  ja_importado: { contrato_id: string; numero_contrato: string } | null;
  /** Contrato cadastrado à mão que parece ser este (só entra se a pessoa confirmar). */
  possivel_duplicado: Suspeita | null;
}

interface Busca {
  tipo: 'BUSCA';
  id: string;
  orgao_id: string;
  cnpj: string;
  ano: number;
  status: 'EXECUTANDO' | 'CONCLUIDA';
  lidos: number;
  falha: string | null;
  linhas: LinhaContrato[];
  criado: number;
}

interface ItemImportacao {
  numero_controle: string;
  status: 'NA_FILA' | 'IMPORTANDO' | 'IMPORTADO' | 'FALHOU';
  mensagem: string | null;
  contrato_id: string | null;
  numero_contrato: string | null;
  resumo: Record<string, any> | null;
}

interface Importacao {
  tipo: 'IMPORTACAO';
  id: string;
  orgao_id: string;
  status: 'EXECUTANDO' | 'CONCLUIDA';
  itens: ItemImportacao[];
  criado: number;
}

const soDigitos = (t: unknown) => String(t ?? '').replace(/\D/g, '');
const dia = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);
const linkContrato = (cnpj: string, ano: number, seq: number) => `https://pncp.gov.br/app/contratos/${cnpj}/${ano}/${seq}`;
const hojeBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const mensagemDe = (e: any): string => {
  const r = e?.getResponse?.();
  return String((Array.isArray(r?.message) ? r.message.join(' ') : r?.message) ?? e?.message ?? e);
};

@Injectable()
export class MigracaoContratosService {
  private readonly logger = new Logger(MigracaoContratosService.name);
  private readonly trabalhos = new Map<string, Busca | Importacao>();

  constructor(
    private readonly ds: DataSource,
    @InjectRepository(MigracaoContratoImportado) private readonly repo: Repository<MigracaoContratoImportado>,
    @InjectRepository(Contrato) private readonly contratos: Repository<Contrato>,
    @InjectRepository(ItemContrato) private readonly itens: Repository<ItemContrato>,
    @InjectRepository(ItemCronograma) private readonly cronograma: Repository<ItemCronograma>,
    private readonly pncp: PncpConsultaClient,
    private readonly processos: MigracaoProcessosService,
    private readonly contratosService: ContratosService,
    private readonly resultado: ResultadoService,
  ) {}

  private trabalho<T extends 'BUSCA' | 'IMPORTACAO'>(id: string, orgaoId: string, tipo: T) {
    const t = this.trabalhos.get(id);
    if (!t || t.orgao_id !== orgaoId || t.tipo !== tipo) throw new NotFoundException('Trabalho não encontrado (pode ter expirado). Comece de novo.');
    return t as T extends 'BUSCA' ? Busca : Importacao;
  }

  private limpar() {
    const agora = Date.now();
    for (const [id, t] of this.trabalhos) if (agora - t.criado > 6 * 3600_000) this.trabalhos.delete(id);
  }

  /** Já importados neste órgão (contrato excluído depois deixa de contar). */
  private async importados(orgaoId: string, controles: string[]) {
    if (!controles.length) return new Map<string, MigracaoContratoImportado>();
    const lista = await this.repo.find({ where: { orgao_id: orgaoId, numero_controle_pncp: In(controles) } });
    const vivos: Array<{ id: string }> = lista.length ? await this.ds.query(`SELECT id::text AS id FROM contratos WHERE id::text = ANY($1::text[])`, [lista.map((l) => l.contrato_id)]) : [];
    const ok = new Set(vivos.map((v) => v.id));
    const mortos = lista.filter((l) => !ok.has(l.contrato_id));
    if (mortos.length) await this.repo.remove(mortos);
    return new Map(lista.filter((l) => ok.has(l.contrato_id)).map((l) => [l.numero_controle_pncp, l]));
  }

  /** Contratos do órgão que NÃO vieram da migração. */
  private async contratosCadastrados(orgaoId: string): Promise<ContratoExistente[]> {
    return (
      await this.ds.query(
        `SELECT c.id::text AS id, c.numero_contrato, c.fornecedor_cnpj AS fornecedor_documento, c.valor_inicial, c.data_assinatura::text AS data_assinatura, c.numero_controle_pncp
           FROM contratos c
          WHERE c.orgao_id::text = $1 AND c.status::text <> 'CANCELADO'
            AND NOT EXISTS (SELECT 1 FROM migracao_contratos_importados m WHERE m.contrato_id = c.id::text)`,
        [orgaoId],
      )
    ).map((c: any) => ({ ...c, fornecedor_documento: String(c.fornecedor_documento ?? ''), valor_inicial: Number(c.valor_inicial), data_assinatura: dia(c.data_assinatura) }));
  }

  private suspeita(c: ContratoPncp, existentes: ContratoExistente[]): Suspeita | null {
    return contratoParecido(
      { numeroControle: c.numeroControlePNCP, numero: numeroDoContratoPncp(c), fornecedorDocumento: soDigitos(c.niFornecedor), valor: valorDoContratoPncp(c), assinatura: dia(c.dataAssinatura), ano: Number(c.anoContrato) },
      existentes,
    );
  }

  // ── Busca ─────────────────────────────────────────────────────────────

  async iniciarBusca(orgaoId: string, corpo: { cnpj?: string; ano?: number | string }) {
    this.limpar();
    const cnpj = soDigitos(corpo?.cnpj) || (await this.processos.cnpjDoOrgao(orgaoId)).cnpj;
    if (cnpj.length !== 14) throw new BadRequestException('Informe o CNPJ do órgão (14 dígitos).');
    const ano = Number(corpo?.ano);
    const anoAtual = new Date().getFullYear();
    if (!Number.isInteger(ano) || ano < 2021 || ano > anoAtual + 1) throw new BadRequestException(`Informe o ano (de 2021 a ${anoAtual + 1}).`);
    const t: Busca = { tipo: 'BUSCA', id: randomUUID(), orgao_id: orgaoId, cnpj, ano, status: 'EXECUTANDO', lidos: 0, falha: null, linhas: [], criado: Date.now() };
    this.trabalhos.set(t.id, t);
    void (async () => {
      try {
        const lista = await this.pncp.contratosDoAno(cnpj, ano, (n) => (t.lidos = n));
        const ja = await this.importados(orgaoId, lista.map((c) => c.numeroControlePNCP));
        const hoje = hojeBr();
        const existentes = await this.contratosCadastrados(orgaoId);
        const linhas: LinhaContrato[] = [];
        for (const c of lista) linhas.push(await this.linha(orgaoId, c, ja, hoje, existentes));
        t.linhas = linhas.sort((a, b) => String(b.assinatura ?? '').localeCompare(String(a.assinatura ?? '')));
      } catch (e) {
        t.falha = mensagemDe(e);
      }
      t.status = 'CONCLUIDA';
    })();
    return this.estadoBusca(t);
  }

  private async linha(orgaoId: string, c: ContratoPncp, ja: Map<string, MigracaoContratoImportado>, hoje: string, existentes: ContratoExistente[]): Promise<LinhaContrato> {
    const ref = lerNumeroControleContrato(c.numeroControlePNCP);
    const s = contratoParaImportar(c);
    const feito = ja.get(c.numeroControlePNCP);
    const compra = c.numeroControlePncpCompra && lerNumeroControle(c.numeroControlePncpCompra) ? String(c.numeroControlePncpCompra) : null;
    return {
      numero_controle: c.numeroControlePNCP,
      numero: numeroDoContratoPncp(c),
      tipo: String(c.tipoContrato?.nome ?? ''),
      categoria: String(c.categoriaProcesso?.nome ?? ''),
      unidade: String(c.unidadeOrgao?.nomeUnidade ?? ''),
      fornecedor: String(c.nomeRazaoSocialFornecedor ?? ''),
      fornecedor_documento: soDigitos(c.niFornecedor),
      objeto: String(c.objetoContrato ?? ''),
      valor: valorDoContratoPncp(c),
      assinatura: dia(c.dataAssinatura),
      vigencia_inicio: dia(c.dataVigenciaInicio),
      vigencia_fim: dia(c.dataVigenciaFim),
      vigente: (dia(c.dataVigenciaFim) ?? '') >= hoje,
      receita: !!c.receita,
      processo: String(c.processo ?? ''),
      numero_controle_compra: compra,
      processo_importado: compra ? await this.processos.processoImportado(orgaoId, compra) : null,
      link: ref ? linkContrato(ref.cnpj, ref.ano, ref.sequencial) : '',
      importavel: s.importavel && !!ref && !feito,
      motivo: feito ? 'Já importado.' : !ref ? 'Número de controle fora do padrão.' : s.motivo,
      ja_importado: feito ? { contrato_id: feito.contrato_id, numero_contrato: feito.numero_contrato } : null,
      possivel_duplicado: feito ? null : this.suspeita(c, existentes),
    };
  }

  private estadoBusca(t: Busca) {
    return { id: t.id, cnpj: t.cnpj, ano: t.ano, status: t.status, lidos: t.lidos, falha: t.falha, linhas: t.linhas };
  }

  busca(id: string, orgaoId: string) {
    return this.estadoBusca(this.trabalho(id, orgaoId, 'BUSCA'));
  }

  // ── Importação ────────────────────────────────────────────────────────

  async iniciarImportacao(ator: Ator, orgaoId: string, nomeDeQuem: string, controles: unknown, confirmados?: unknown) {
    const liberados = new Set((Array.isArray(confirmados) ? confirmados : []).map((c) => String(c ?? '').trim()));
    this.limpar();
    const lista = [...new Set((Array.isArray(controles) ? controles : []).map((c) => String(c ?? '').trim()).filter(Boolean))];
    if (!lista.length) throw new BadRequestException('Escolha ao menos um contrato para importar.');
    if (lista.length > MAX_IMPORTAR_POR_VEZ) throw new BadRequestException(`No máximo ${MAX_IMPORTAR_POR_VEZ} contratos por vez.`);
    const invalido = lista.find((c) => !lerNumeroControleContrato(c));
    if (invalido) throw new BadRequestException(`Número de controle de contrato inválido: ${invalido}`);
    if ([...this.trabalhos.values()].some((x) => x.tipo === 'IMPORTACAO' && x.orgao_id === orgaoId && x.status === 'EXECUTANDO')) {
      throw new BadRequestException('Já existe uma importação de contratos em andamento neste órgão. Aguarde terminar.');
    }
    const t: Importacao = {
      tipo: 'IMPORTACAO', id: randomUUID(), orgao_id: orgaoId, status: 'EXECUTANDO', criado: Date.now(),
      itens: lista.map((numero_controle) => ({ numero_controle, status: 'NA_FILA', mensagem: null, contrato_id: null, numero_contrato: null, resumo: null })),
    };
    this.trabalhos.set(t.id, t);
    void (async () => {
      for (const item of t.itens) {
        item.status = 'IMPORTANDO';
        try {
          const r = await this.importarUm(ator, orgaoId, nomeDeQuem, item.numero_controle, { permitirDuplicado: liberados.has(item.numero_controle) });
          Object.assign(item, { status: 'IMPORTADO', contrato_id: r.contrato_id, numero_contrato: r.numero_contrato, resumo: r.resumo });
        } catch (e) {
          item.status = 'FALHOU';
          item.mensagem = mensagemDe(e).slice(0, 600);
          this.logger.warn(`Contrato ${item.numero_controle}: ${item.mensagem}`);
        }
      }
      t.status = 'CONCLUIDA';
    })();
    return this.estadoImportacao(t);
  }

  private estadoImportacao(t: Importacao) {
    return { id: t.id, status: t.status, total: t.itens.length, feitas: t.itens.filter((i) => i.status === 'IMPORTADO' || i.status === 'FALHOU').length, itens: t.itens };
  }

  importacao(id: string, orgaoId: string) {
    return this.estadoImportacao(this.trabalho(id, orgaoId, 'IMPORTACAO'));
  }

  historico(orgaoId: string) {
    return this.repo.find({ where: { orgao_id: orgaoId }, order: { importado_em: 'DESC' }, take: 300 });
  }

  /** PDF do contrato publicado (o primeiro que abrir; .zip é aberto). */
  private async pdfDoContrato(ref: { cnpj: string; ano: number; sequencial: number }, avisos: string[]): Promise<Array<{ nome: string; buffer: Buffer }>> {
    const pdfs: Array<{ nome: string; buffer: Buffer }> = [];
    try {
      for (const a of (await this.pncp.arquivosContrato(ref.cnpj, ref.ano, ref.sequencial)).slice(0, 6)) {
        const nome = String(a.titulo || a.tipoDocumentoNome || 'Contrato').trim();
        const buffer = a.url || a.uri ? await this.pncp.baixar(String(a.url || a.uri)).catch(() => null) : null;
        if (!buffer?.length || buffer.length > ANEXO_MAX_BYTES) {
          avisos.push(`Arquivo "${nome}" não foi baixado do PNCP.`);
          continue;
        }
        const achados = ehZip(buffer) ? pdfsDoZip(buffer, { maxBytes: ANEXO_MAX_BYTES }) : buffer.subarray(0, 5).toString('latin1') === '%PDF-' ? [{ nome, buffer }] : [];
        if (!achados.length) avisos.push(`Arquivo "${nome}" não é PDF e ficou de fora.`);
        pdfs.push(...achados);
      }
    } catch (e) {
      avisos.push(`Não foi possível listar os arquivos do contrato no PNCP (${mensagemDe(e)}).`);
    }
    return pdfs;
  }

  async importarUm(ator: Ator, orgaoId: string, nomeDeQuem: string, numeroControle: string, opcoes: { permitirDuplicado?: boolean } = {}) {
    const ref = lerNumeroControleContrato(numeroControle);
    if (!ref) throw new BadRequestException('Número de controle de contrato inválido.');
    if ((await this.importados(orgaoId, [numeroControle])).has(numeroControle)) throw new BadRequestException('Este contrato já foi importado neste órgão.');
    const c = await this.pncp.contratoPncp(ref.cnpj, ref.ano, ref.sequencial);
    if (!c) throw new NotFoundException('Contrato não encontrado no PNCP.');
    const pode = contratoParaImportar(c);
    if (!pode.importavel) throw new BadRequestException(pode.motivo || 'Contrato não importável.');

    const avisos: string[] = [];
    if (c.receita) avisos.push('O PNCP marca este contrato como de RECEITA (o órgão recebe). Costuma ser erro de preenchimento; confira se é mesmo uma contratação.');
    const numero = numeroDoContratoPncp(c);
    const doc = soDigitos(c.niFornecedor);
    // Já cadastrado à mão? Só entra de novo se quem importa confirmou
    const parecido = this.suspeita(c, await this.contratosCadastrados(orgaoId));
    if (parecido && !opcoes.permitirDuplicado) {
      throw new BadRequestException(`Parece já estar cadastrado: contrato ${parecido.numero}. ${parecido.motivo} Para importar mesmo assim, marque e confirme.`);
    }

    // Processo de origem: o já importado, ou importa agora
    let licitacaoId: string | null = null;
    let numeroProcesso: string | null = null;
    let processoDoOrgao = false; // cadastrado à mão: o órgão conduz; a migração não pratica ato nele
    const compra = c.numeroControlePncpCompra && lerNumeroControle(c.numeroControlePncpCompra) ? String(c.numeroControlePncpCompra) : null;
    if (compra) {
      let p = await this.processos.processoImportado(orgaoId, compra);
      if (!p) {
        try {
          // O processo pode ter sido cadastrado à mão: liga a ele em vez de importar outro
          const refCompra = lerNumeroControle(compra)!;
          const contratacao = await this.pncp.contratacao(refCompra.cnpj, refCompra.ano, refCompra.sequencial);
          const existente = contratacao ? await this.processos.processoExistenteParecido(orgaoId, contratacao) : null;
          if (existente) {
            p = { licitacao_id: existente.id, numero_processo: existente.numero };
            processoDoOrgao = true;
            avisos.push(`O processo de origem não foi importado de novo: o contrato foi ligado ao processo ${existente.numero}, já cadastrado. ${existente.motivo}`);
          } else {
            const r = await this.processos.importarUma(ator, orgaoId, nomeDeQuem, compra);
            p = { licitacao_id: r.licitacao_id, numero_processo: r.numero_processo };
          }
        } catch (e) {
          avisos.push(`O processo de origem (${compra}) não foi importado: ${mensagemDe(e).slice(0, 200)} O contrato entrou sem vínculo com processo.`);
        }
      }
      licitacaoId = p?.licitacao_id ?? null;
      numeroProcesso = p?.numero_processo ?? null;
    } else {
      avisos.push('O PNCP não informa a contratação de origem; o contrato entrou sem vínculo com processo.');
    }

    let termos: TermoContratoPncp[] = [];
    try {
      termos = await this.pncp.termosContrato(ref.cnpj, ref.ano, ref.sequencial);
    } catch (e) {
      avisos.push(`Os termos (aditivos, rescisão) não foram consultados (${mensagemDe(e)}); confira a vigência.`);
    }
    const hoje = hojeBr();
    const situacao = situacaoDoContrato(c, termos, hoje);
    if (situacao.termos.length) {
      avisos.push(
        `O PNCP tem ${situacao.termos.length} termo(s) deste contrato (${situacao.termos.map((t) => t.tipo).join(', ')}). Vigência, valor e situação já consideram os termos, mas eles não foram cadastrados como aditivos — cadastre em Aditivos se precisar do histórico.`,
      );
    }

    const fornecedorId = await this.processos.fornecedorDoDocumento(doc, c.nomeRazaoSocialFornecedor);
    const categoria = categoriaDoContratoPncp(c.categoriaProcesso?.nome);
    const execucao = modalidadeExecucaoDaCategoria(categoria);
    const valorInicial = valorDoContratoPncp(c);
    const inicio = dia(c.dataVigenciaInicio)!;
    const anoContrato = Number(String(dia(c.dataAssinatura) ?? inicio).slice(0, 4)) || ref.ano;
    const [{ proximo }] = await this.ds.query(`SELECT COALESCE(MAX(sequencial), 0) + 1 AS proximo FROM contratos WHERE orgao_id::text = $1 AND ano = $2`, [orgaoId, anoContrato]);
    const lic = licitacaoId ? (await this.ds.query(`SELECT modalidade::text AS modalidade, fundamento_legal::text AS fundamento, fase::text AS fase FROM licitacoes WHERE id = $1`, [licitacaoId]))[0] : null;

    const contrato = await this.contratos.save(
      this.contratos.create({
        numero_contrato: numero,
        ano: anoContrato,
        sequencial: Number(proximo),
        orgao_id: orgaoId,
        licitacao_id: licitacaoId,
        fornecedor_id: fornecedorId,
        fornecedor_cnpj: doc,
        fornecedor_razao_social: String(c.nomeRazaoSocialFornecedor || `Fornecedor ${doc}`).slice(0, 250),
        tipo: tipoDoContratoPncp(c.tipoContrato?.nome),
        categoria,
        modalidade_execucao: execucao,
        status: situacao.status,
        objeto: String(c.objetoContrato ?? '').replace(/\s+/g, ' ').trim() || 'Objeto não informado no PNCP',
        valor_inicial: valorInicial,
        valor_global: Math.round((valorInicial + situacao.valor_acrescimos - situacao.valor_supressoes) * 100) / 100,
        valor_acrescimos: situacao.valor_acrescimos,
        valor_supressoes: situacao.valor_supressoes,
        data_assinatura: dia(c.dataAssinatura) ?? inicio,
        data_publicacao: dia(c.dataPublicacaoPncp),
        data_vigencia_inicio: inicio,
        data_vigencia_fim: situacao.vigencia_fim,
        numero_processo: numeroProcesso ?? (String(c.processo ?? '').slice(0, 100) || null),
        modalidade_licitacao: lic?.modalidade ?? null,
        numero_controle_pncp: c.numeroControlePNCP,
        ano_pncp: ref.ano,
        sequencial_pncp: ref.sequencial,
        enviado_pncp: true, // já está lá: a fila não envia de novo
        data_envio_pncp: c.dataPublicacaoPncp ? new Date(c.dataPublicacaoPncp) : null,
        usuario_cadastro_nome: nomeDeQuem,
        liberado_por_nome: nomeDeQuem,
        liberado_em: new Date(),
        ...(await camposDeSecretaria(this.ds, orgaoId, { numero, unidade_nome: c.unidadeOrgao?.nomeUnidade })),
        observacoes: `Importado do PNCP (${c.numeroControlePNCP}) em ${hoje.split('-').reverse().join('/')}. ${linkContrato(ref.cnpj, ref.ano, ref.sequencial)}`,
      } as any) as unknown as Contrato,
    );

    let itens: ItemDoContratoMigrado[] = [];
    let daLicitacao = false;
    try {
      ({ itens, daLicitacao } = await this.gravarItens(contrato.id, c, execucao, licitacaoId, fornecedorId, avisos));
    } catch (e) {
      // contrato sem itens não serve: desfaz e devolve o erro
      await this.contratos.delete(contrato.id).catch(() => undefined);
      throw e;
    }

    // PDF do contrato: o primeiro é "o contrato"; os demais entram como anexos
    const pdfs = await this.pdfDoContrato(ref, avisos);
    let anexos = 0;
    for (const [n, pdf] of pdfs.entries()) {
      try {
        if (n === 0) {
          const raiz = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
          const relativo = path.join('contratos', contrato.id, 'contrato-pncp.pdf');
          fs.mkdirSync(path.dirname(path.join(raiz, relativo)), { recursive: true });
          fs.writeFileSync(path.join(raiz, relativo), pdf.buffer);
          await this.contratos.update(contrato.id, { arquivo_contrato: relativo.split(path.sep).join('/') } as any);
        }
        await this.contratosService.uploadDocumentoContrato(
          contrato.id,
          { buffer: pdf.buffer, originalname: `${pdf.nome.replace(/\.pdf$/i, '').slice(0, 120)}.pdf`, mimetype: 'application/pdf', size: pdf.buffer.length } as any,
          { titulo: n === 0 ? `Contrato nº ${numero} (publicado no PNCP)` : pdf.nome.slice(0, 200), tipo: n === 0 ? TipoDocumentoContrato.CONTRATO : TipoDocumentoContrato.ANEXO, descricao: 'Importado do PNCP.' },
        );
        anexos += 1;
      } catch (e) {
        avisos.push(`Arquivo "${pdf.nome}" não foi anexado (${mensagemDe(e)}).`);
      }
    }
    if (!pdfs.length) avisos.push('Nenhum PDF do contrato no PNCP; anexe o contrato assinado.');

    // Contrato assinado = processo homologado. Com o contrato já ligado, a homologação não gera outro.
    let faseProcesso: string | null = lic?.fase ?? null;
    if (licitacaoId && !processoDoOrgao && lic?.fase === 'ADJUDICACAO') {
      try {
        await this.resultado.homologar(licitacaoId, ator, { usuarioNome: nomeDeQuem, motivo: 'Processo migrado: contrato já assinado e publicado no PNCP.' });
      } catch (e) {
        avisos.push(`O processo não foi homologado automaticamente (${mensagemDe(e).slice(0, 200)}). Homologue na tela do processo — não será gerado outro contrato.`);
      }
      faseProcesso = (await this.ds.query(`SELECT fase::text AS fase FROM licitacoes WHERE id = $1`, [licitacaoId]))[0]?.fase ?? faseProcesso;
    }

    if (licitacaoId && !processoDoOrgao && faseProcesso && !['ADJUDICACAO', 'HOMOLOGACAO'].includes(faseProcesso)) {
      avisos.push('O PNCP não tem o resultado (vencedor por item) desta licitação; o processo de origem ficou sem resultado. Registre em Mais ações › Registrar resultado externo, se quiser fechá-lo.');
    }

    const resumo = {
      situacao: situacao.status, categoria, execucao, valor: Number(contrato.valor_global), vigencia_fim: situacao.vigencia_fim, itens: itens.length, itens_da_licitacao: daLicitacao,
      anexos, termos: situacao.termos.length, licitacao_id: licitacaoId, numero_processo: numeroProcesso, fase_processo: faseProcesso, link: linkContrato(ref.cnpj, ref.ano, ref.sequencial), avisos,
    };
    await this.repo.save(this.repo.create({ orgao_id: orgaoId, numero_controle_pncp: numeroControle, contrato_id: contrato.id, numero_contrato: numero, licitacao_id: licitacaoId, resumo, importado_por: nomeDeQuem }));
    this.logger.log(`Contrato PNCP ${numeroControle} importado como ${numero} (${situacao.status}, ${itens.length} itens, ${anexos} anexos)`);
    return { contrato_id: contrato.id, numero_contrato: numero, resumo };
  }

  /** Grava os itens do contrato migrado (por quantidade ou no cronograma de medição). */
  private async gravarItens(contratoId: string, c: ContratoPncp, execucao: string, licitacaoId: string | null, fornecedorId: string, avisos: string[]): Promise<{ itens: ItemDoContratoMigrado[]; daLicitacao: boolean }> {
    // Itens: o que o contratado venceu na licitação, se a soma fechar com o contrato
      const vencidos: ItemVencido[] = licitacaoId
        ? (
            await this.ds.query(
              `SELECT id::text AS id, numero_item, descricao_resumida, unidade_medida, quantidade, valor_unitario_homologado
                 FROM itens_licitacao WHERE licitacao_id = $1 AND fornecedor_vencedor_id::text = $2 AND valor_unitario_homologado > 0 ORDER BY numero_item`,
              [licitacaoId, fornecedorId],
            )
          ).map((i: any) => ({ item_licitacao_id: i.id, numero_item: Number(i.numero_item), descricao: String(i.descricao_resumida ?? ''), unidade: String(i.unidade_medida ?? ''), quantidade: Number(i.quantidade), valor_unitario: Number(i.valor_unitario_homologado) }))
        : [];
      const { itens, daLicitacao } = itensDoContratoMigrado(c, vencidos);
      if (!daLicitacao) avisos.push('Os itens da licitação não fecham com o valor deste contrato; entrou um item único com o objeto. Detalhe os itens no contrato antes de emitir ordens.');
      if (execucao === 'ITEM_QUANTIDADE') {
        await this.itens.save(
          itens.map((i, n) =>
            this.itens.create({
              contrato_id: contratoId, numero_item: n + 1, descricao: i.descricao.slice(0, 250) || 'Item', descricao_detalhada: i.descricao, unidade_medida: unidadeDoItemContrato(i.unidade),
              quantidade_contratada: i.quantidade, valor_unitario: i.valor_unitario, valor_total: i.valor_total, quantidade_empenhada: 0, quantidade_entregue: 0, saldo_disponivel: i.quantidade, item_licitacao_id: i.item_licitacao_id,
            } as any) as unknown as ItemContrato,
          ),
        );
      } else {
        const crono = itensDoCronogramaMigrado(c, itens);
        if (crono.emPercentual) avisos.push('O valor unitário não cabe no item de medição; o cronograma entrou como um item em percentual (100 % = valor do contrato).');
        await this.cronograma.save(
          crono.itens.map((i, n) =>
            this.cronograma.create({
              contrato_id: contratoId, numero_item: n + 1, descricao: i.descricao || 'Item', unidade_medida: (i.unidade === 'MES' ? 'MENSAL' : i.unidade || 'UN').slice(0, 20),
              quantidade: i.quantidade, valor_unitario: i.valor_unitario, valor_total: i.valor_total, valor_mensal: i.unidade === 'MES' ? i.valor_unitario : 0, quantidade_medida: 0,
            } as any) as unknown as ItemCronograma,
          ),
        );
      }
      return { itens, daLicitacao };
  }

  private reconferencias = new Map<string, { em_andamento: boolean; iniciada_em: string; processos_publicados: number; contratos_corrigidos: string[]; nao_corrigidos: string[] }>();

  estadoReconferencia(orgaoId: string) {
    return this.reconferencias.get(orgaoId) ?? null;
  }

  /**
   * Reconfere com o PNCP o que este órgão JÁ importou e corrige o que entrou
   * por regra antiga: processo divulgado que ficou na fase interna e contrato
   * que entrou pelo valor da parcela. Contrato já executado não é mexido.
   */
  iniciarReconferencia(orgaoId: string) {
    const atual = this.reconferencias.get(orgaoId);
    if (atual?.em_andamento) return atual;
    const t = { em_andamento: true, iniciada_em: new Date().toISOString(), processos_publicados: 0, contratos_corrigidos: [] as string[], nao_corrigidos: [] as string[] };
    this.reconferencias.set(orgaoId, t);
    void this.reconferir(orgaoId, t)
      .catch((e) => t.nao_corrigidos.push(`Interrompida: ${e?.message ?? e}`))
      .finally(() => (t.em_andamento = false));
    return t;
  }

  private async reconferir(orgaoId: string, t: { processos_publicados: number; contratos_corrigidos: string[]; nao_corrigidos: string[] }) {
    const processos: Array<{ controle: string; licitacao_id: string }> = await this.ds.query(
      `SELECT m.numero_controle_pncp AS controle, l.id::text AS licitacao_id
         FROM migracao_processos_importados m JOIN licitacoes l ON l.id::text = m.licitacao_id::text
        WHERE m.orgao_id::text = $1 AND l.selecao_externa = true
          AND l.fase IN ('PLANEJAMENTO','TERMO_REFERENCIA','PESQUISA_PRECOS','ANALISE_JURIDICA','APROVACAO_INTERNA')`,
      [orgaoId],
    );
    for (const p of processos) {
      try {
        const ref = lerNumeroControle(p.controle);
        const c = ref ? await this.pncp.contratacao(ref.cnpj, ref.ano, ref.sequencial) : null;
        if (c && (await this.processos.marcarPublicado(p.licitacao_id, c))) t.processos_publicados += 1;
      } catch (e: any) {
        t.nao_corrigidos.push(`Processo ${p.controle}: ${e?.message ?? e}`);
      }
    }
    const contratos: Array<{ controle: string; id: string; numero: string; valor_inicial: string; acrescimos: string; supressoes: string; execucao: string; licitacao_id: string | null; fornecedor_id: string }> = await this.ds.query(
      `SELECT m.numero_controle_pncp AS controle, c.id::text AS id, c.numero_contrato AS numero, c.valor_inicial, c.valor_acrescimos AS acrescimos, c.valor_supressoes AS supressoes,
              c.modalidade_execucao::text AS execucao, c.licitacao_id::text AS licitacao_id, c.fornecedor_id::text AS fornecedor_id
         FROM migracao_contratos_importados m JOIN contratos c ON c.id::text = m.contrato_id::text
        WHERE m.orgao_id::text = $1 AND m.numero_controle_pncp NOT LIKE 'cr2:%'`,
      [orgaoId],
    );
    for (const k of contratos) {
      try {
        const ref = lerNumeroControleContrato(k.controle);
        const c = ref ? await this.pncp.contratoPncp(ref.cnpj, ref.ano, ref.sequencial) : null;
        if (!c) continue;
        const valor = valorDoContratoPncp(c);
        if (!(valor > 0) || Math.abs(valor - Number(k.valor_inicial)) <= 0.01) continue;
        const [{ usado }] = await this.ds.query(
          `SELECT (SELECT COUNT(*) FROM itens_contrato WHERE contrato_id = $1 AND (quantidade_entregue > 0 OR quantidade_empenhada > 0))
                + (SELECT COUNT(*) FROM itens_cronograma WHERE contrato_id = $1 AND quantidade_medida > 0) AS usado`,
          [k.id],
        );
        if (Number(usado) > 0) {
          t.nao_corrigidos.push(`Contrato ${k.numero}: o PNCP indica ${valor.toFixed(2)}, mas o contrato já tem execução; ajuste por aditivo ou apostilamento.`);
          continue;
        }
        await this.ds.transaction(async (m) => {
          await m.query(`DELETE FROM itens_contrato WHERE contrato_id = $1`, [k.id]);
          await m.query(`DELETE FROM itens_cronograma WHERE contrato_id = $1`, [k.id]);
          await m.query(`UPDATE contratos SET valor_inicial = $2, valor_global = $3 WHERE id = $1`, [k.id, valor, Math.round((valor + Number(k.acrescimos || 0) - Number(k.supressoes || 0)) * 100) / 100]);
        });
        await this.gravarItens(k.id, c, k.execucao, k.licitacao_id, k.fornecedor_id, []);
        t.contratos_corrigidos.push(`${k.numero}: ${Number(k.valor_inicial).toFixed(2)} → ${valor.toFixed(2)}`);
      } catch (e: any) {
        t.nao_corrigidos.push(`Contrato ${k.numero}: ${e?.message ?? e}`);
      }
    }
  }
}
