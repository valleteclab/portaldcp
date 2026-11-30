/**
 * MIGRAÇÃO PELO PORTAL DA TRANSPARÊNCIA (CR2) — os contratos vigentes do órgão,
 * com os termos (aditivos e apostilamentos) e os PDFs publicados.
 *
 * O portal traz número, objeto, contratado, valor, vigência, fiscal e o PDF —
 * mas NÃO os itens, e nem sempre o CNPJ. Esses dois saem da leitura do PDF pela
 * IA (a mesma da importação de contrato por documento). Os itens lidos só valem
 * quando a soma fecha com o valor publicado; senão entra um item único.
 *
 * O contrato entra vigente, com o fim da vigência já prorrogado pelos termos.
 * O valor do contrato NÃO é alterado pelos termos: o portal não diz se o valor
 * do aditivo é acréscimo ou novo total — fica anotado no termo, para conferir.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Contrato } from '../contratos/entities/contrato.entity';
import { ItemContrato } from '../almoxarifado/entities/item-contrato.entity';
import { ItemCronograma } from '../contratos/entities/item-cronograma.entity';
import { StatusTermoAditivo, TermoAditivo } from '../contratos/entities/termo-aditivo.entity';
import { TipoDocumentoContrato } from '../contratos/entities/documento-contrato.entity';
import { ContratosService } from '../contratos/contratos.service';
import { ImportarContratoIaService } from '../contratos/importar-contrato-ia.service';
import { ANEXO_MAX_BYTES } from '../fase-interna/pecas-fase-interna.service';
import { MigracaoContratoImportado } from './migracao-contrato.entity';
import { MAX_IMPORTAR_POR_VEZ, MigracaoProcessosService } from './migracao-processos.service';
import { Cr2Client } from './cr2.client';
import { ContratoCr2, categoriaPeloObjeto, itensLidosFecham, montarContratosCr2, slugDaEntidadeCr2 } from './mapa-cr2';
import { Suspeita, numerosBatem } from './duplicidade';
import { ItemDoContratoMigrado, itensDoCronogramaMigrado, modalidadeExecucaoDaCategoria, unidadeDoItemContrato } from './mapa-contrato-pncp';

export const chaveCr2 = (id: string) => `cr2:${id}`;
const hojeBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const soDigitos = (t: unknown) => String(t ?? '').replace(/\D/g, '');
const nomeChave = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 14);
const mensagemDe = (e: any): string => {
  const r = e?.getResponse?.();
  return String((Array.isArray(r?.message) ? r.message.join(' ') : r?.message) ?? e?.message ?? e);
};
const CATEGORIAS = ['COMPRAS', 'SERVICOS', 'OBRAS', 'SERVICOS_ENGENHARIA', 'LOCACAO', 'ALIENACAO'];

export interface LinhaCr2 {
  chave: string;
  numero: string;
  contratado: string;
  documento_contratado: string;
  objeto: string;
  valor: number;
  vigencia_inicio: string | null;
  vigencia_fim: string | null;
  vigente: boolean;
  fiscal: string;
  termos: number;
  tem_pdf: boolean;
  importavel: boolean;
  motivo: string | null;
  ja_importado: { contrato_id: string; numero_contrato: string } | null;
  possivel_duplicado: Suspeita | null;
}

interface Busca {
  tipo: 'BUSCA';
  id: string;
  orgao_id: string;
  slug: string;
  status: 'EXECUTANDO' | 'CONCLUIDA';
  falha: string | null;
  total_no_portal: number;
  linhas: LinhaCr2[];
  /** Guardado para a importação não consultar o portal de novo a cada contrato. */
  contratos: Map<string, ContratoCr2>;
  criado: number;
}

interface ItemImportacao {
  chave: string;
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

@Injectable()
export class MigracaoCr2Service {
  private readonly logger = new Logger(MigracaoCr2Service.name);
  private readonly trabalhos = new Map<string, Busca | Importacao>();

  constructor(
    private readonly ds: DataSource,
    @InjectRepository(MigracaoContratoImportado) private readonly repo: Repository<MigracaoContratoImportado>,
    @InjectRepository(Contrato) private readonly contratos: Repository<Contrato>,
    @InjectRepository(ItemContrato) private readonly itens: Repository<ItemContrato>,
    @InjectRepository(ItemCronograma) private readonly cronograma: Repository<ItemCronograma>,
    @InjectRepository(TermoAditivo) private readonly termos: Repository<TermoAditivo>,
    private readonly cr2: Cr2Client,
    private readonly processos: MigracaoProcessosService,
    private readonly contratosService: ContratosService,
    private readonly leitorIa: ImportarContratoIaService,
  ) {}

  private trabalho<T extends 'BUSCA' | 'IMPORTACAO'>(id: string, orgaoId: string, tipo: T) {
    const t = this.trabalhos.get(id);
    if (!t || t.orgao_id !== orgaoId || t.tipo !== tipo) throw new NotFoundException('Trabalho não encontrado (pode ter expirado). Comece de novo.');
    return t as T extends 'BUSCA' ? Busca : Importacao;
  }

  private async importados(orgaoId: string, chaves: string[]) {
    if (!chaves.length) return new Map<string, MigracaoContratoImportado>();
    const lista = await this.repo.find({ where: { orgao_id: orgaoId, numero_controle_pncp: In(chaves) } });
    const vivos: Array<{ id: string }> = lista.length ? await this.ds.query(`SELECT id::text AS id FROM contratos WHERE id::text = ANY($1::text[])`, [lista.map((l) => l.contrato_id)]) : [];
    const ok = new Set(vivos.map((v) => v.id));
    const mortos = lista.filter((l) => !ok.has(l.contrato_id));
    if (mortos.length) await this.repo.remove(mortos);
    return new Map(lista.filter((l) => ok.has(l.contrato_id)).map((l) => [l.numero_controle_pncp, l]));
  }

  /** Contratos do órgão que não vieram DESTE portal (cadastrados à mão ou trazidos do PNCP). */
  private async jaNoSistema(orgaoId: string): Promise<Array<{ id: string; numero: string; documento: string; nome: string; origem_pncp: boolean }>> {
    return (
      await this.ds.query(
        `SELECT c.id::text AS id, c.numero_contrato AS numero, c.fornecedor_cnpj AS documento, c.fornecedor_razao_social AS nome, c.numero_controle_pncp IS NOT NULL AS origem_pncp
           FROM contratos c
          WHERE c.orgao_id::text = $1 AND c.status::text <> 'CANCELADO'
            AND NOT EXISTS (SELECT 1 FROM migracao_contratos_importados m WHERE m.contrato_id = c.id::text AND m.numero_controle_pncp LIKE 'cr2:%')`,
        [orgaoId],
      )
    ).map((c: any) => ({ ...c, documento: soDigitos(c.documento) }));
  }

  /** Mesmo número (tolerante) com o mesmo contratado — pelo CNPJ, ou pelo nome quando o portal não tem o CNPJ. */
  private suspeita(c: ContratoCr2, existentes: Awaited<ReturnType<MigracaoCr2Service['jaNoSistema']>>): Suspeita | null {
    const achado = existentes.find(
      (e) => numerosBatem(e.numero, c.numero, c.ano) && (c.documento_contratado ? e.documento === c.documento_contratado : nomeChave(e.nome) === nomeChave(c.contratado)),
    );
    return achado ? { id: achado.id, numero: achado.numero, motivo: achado.origem_pncp ? 'Este contrato já veio do PNCP.' : 'Já existe um contrato com este número e este contratado.' } : null;
  }

  // ── Busca ─────────────────────────────────────────────────────────────

  async iniciarBusca(orgaoId: string, corpo: { entidade?: string }) {
    const slug = slugDaEntidadeCr2(corpo?.entidade);
    if (!slug) throw new BadRequestException('Informe o endereço do portal da entidade (ex.: https://www.portalcr2.com.br/entidade/nome-do-municipio).');
    const t: Busca = { tipo: 'BUSCA', id: randomUUID(), orgao_id: orgaoId, slug, status: 'EXECUTANDO', falha: null, total_no_portal: 0, linhas: [], contratos: new Map(), criado: Date.now() };
    this.trabalhos.set(t.id, t);
    void (async () => {
      try {
        const modulo = await this.cr2.moduloDeContratos(slug);
        if (!modulo) throw new Error('Entidade não encontrada no portal CR2, ou sem a seção de contratos.');
        const lista = montarContratosCr2(await this.cr2.contratos(modulo.id), hojeBr());
        t.total_no_portal = lista.length;
        const ja = await this.importados(orgaoId, lista.map((c) => chaveCr2(c.id)));
        const existentes = await this.jaNoSistema(orgaoId);
        t.linhas = lista
          .map((c) => {
            const feito = ja.get(chaveCr2(c.id));
            const motivo = !c.vigente ? 'Vigência encerrada.' : !c.pdf ? 'Sem PDF publicado no portal.' : !c.vigencia_inicio ? 'Sem data de início da vigência.' : !c.numero ? 'Sem número.' : null;
            t.contratos.set(chaveCr2(c.id), c);
            return {
              chave: chaveCr2(c.id), numero: c.numero, contratado: c.contratado, documento_contratado: c.documento_contratado, objeto: c.objeto, valor: c.valor,
              vigencia_inicio: c.vigencia_inicio, vigencia_fim: c.vigencia_fim, vigente: c.vigente, fiscal: c.fiscal, termos: c.termos.length, tem_pdf: !!c.pdf,
              importavel: !motivo && !feito, motivo: feito ? 'Já importado.' : motivo,
              ja_importado: feito ? { contrato_id: feito.contrato_id, numero_contrato: feito.numero_contrato } : null,
              possivel_duplicado: feito ? null : this.suspeita(c, existentes),
            };
          })
          .sort((a, b) => Number(b.vigente) - Number(a.vigente) || String(b.vigencia_inicio ?? '').localeCompare(String(a.vigencia_inicio ?? '')));
      } catch (e) {
        t.falha = mensagemDe(e);
      }
      t.status = 'CONCLUIDA';
    })();
    return this.estadoBusca(t);
  }

  private estadoBusca(t: Busca) {
    return { id: t.id, entidade: t.slug, status: t.status, falha: t.falha, total_no_portal: t.total_no_portal, linhas: t.linhas };
  }

  busca(id: string, orgaoId: string) {
    return this.estadoBusca(this.trabalho(id, orgaoId, 'BUSCA'));
  }

  // ── Importação ────────────────────────────────────────────────────────

  async iniciarImportacao(orgaoId: string, nomeDeQuem: string, buscaId: string, chaves: unknown, confirmados?: unknown) {
    const b = this.trabalho(String(buscaId ?? ''), orgaoId, 'BUSCA');
    const lista = [...new Set((Array.isArray(chaves) ? chaves : []).map((c) => String(c ?? '').trim()).filter(Boolean))];
    if (!lista.length) throw new BadRequestException('Escolha ao menos um contrato para importar.');
    if (lista.length > MAX_IMPORTAR_POR_VEZ) throw new BadRequestException(`No máximo ${MAX_IMPORTAR_POR_VEZ} contratos por vez.`);
    const fora = lista.find((c) => !b.contratos.has(c));
    if (fora) throw new BadRequestException('Contrato fora da busca. Busque de novo.');
    if ([...this.trabalhos.values()].some((x) => x.tipo === 'IMPORTACAO' && x.orgao_id === orgaoId && x.status === 'EXECUTANDO')) {
      throw new BadRequestException('Já existe uma importação do portal em andamento neste órgão. Aguarde terminar.');
    }
    const liberados = new Set((Array.isArray(confirmados) ? confirmados : []).map((c) => String(c ?? '').trim()));
    const t: Importacao = {
      tipo: 'IMPORTACAO', id: randomUUID(), orgao_id: orgaoId, status: 'EXECUTANDO', criado: Date.now(),
      itens: lista.map((chave) => ({ chave, status: 'NA_FILA', mensagem: null, contrato_id: null, numero_contrato: null, resumo: null })),
    };
    this.trabalhos.set(t.id, t);
    void (async () => {
      for (const item of t.itens) {
        item.status = 'IMPORTANDO';
        try {
          const r = await this.importarUm(orgaoId, nomeDeQuem, b.contratos.get(item.chave)!, { permitirDuplicado: liberados.has(item.chave) });
          Object.assign(item, { status: 'IMPORTADO', contrato_id: r.contrato_id, numero_contrato: r.numero_contrato, resumo: r.resumo });
        } catch (e) {
          item.status = 'FALHOU';
          item.mensagem = mensagemDe(e).slice(0, 600);
          this.logger.warn(`CR2 ${item.chave}: ${item.mensagem}`);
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

  private async pdf(url: string | null, nome: string, avisos: string[]): Promise<Buffer | null> {
    if (!url) return null;
    try {
      const b = await this.cr2.baixar(url);
      if (!b?.length) avisos.push(`${nome}: o arquivo não foi baixado do portal.`);
      else if (b.length > ANEXO_MAX_BYTES) avisos.push(`${nome}: o arquivo passa do tamanho máximo e ficou de fora.`);
      else if (b.subarray(0, 5).toString('latin1') !== '%PDF-') avisos.push(`${nome}: o arquivo publicado não é PDF e ficou de fora.`);
      else return b;
    } catch (e) {
      avisos.push(`${nome}: o arquivo não foi baixado (${mensagemDe(e)}).`);
    }
    return null;
  }

  async importarUm(orgaoId: string, nomeDeQuem: string, c: ContratoCr2, opcoes: { permitirDuplicado?: boolean } = {}) {
    const chave = chaveCr2(c.id);
    if ((await this.importados(orgaoId, [chave])).has(chave)) throw new BadRequestException('Este contrato já foi importado neste órgão.');
    if (!c.vigente) throw new BadRequestException('Vigência encerrada.');
    const parecido = this.suspeita(c, await this.jaNoSistema(orgaoId));
    if (parecido && !opcoes.permitirDuplicado) throw new BadRequestException(`Parece já estar cadastrado: contrato ${parecido.numero}. ${parecido.motivo} Para importar mesmo assim, marque e confirme.`);

    const avisos: string[] = [];
    const arquivo = await this.pdf(c.pdf, 'Contrato', avisos);

    // Leitura do PDF pela IA: CNPJ, itens, categoria e data de assinatura
    let lido: any = null;
    if (arquivo) {
      try {
        lido = await this.leitorIa.extrairDadosContrato({ buffer: arquivo, mimetype: 'application/pdf', originalname: `contrato-${c.numero}.pdf`, size: arquivo.length } as any, orgaoId);
      } catch (e) {
        avisos.push(`O PDF não foi lido pela IA (${mensagemDe(e).slice(0, 160)}); entraram só os dados do portal.`);
      }
    }
    const doc = c.documento_contratado || soDigitos(lido?.fornecedor_cnpj);
    if (doc.length !== 14 && doc.length !== 11) throw new BadRequestException('Sem CNPJ/CPF do contratado: o portal não informa e a leitura do PDF não encontrou. Cadastre este contrato à mão.');
    if (!c.documento_contratado) avisos.push(`O CNPJ/CPF do contratado (${doc}) veio da leitura do PDF, não do portal — confira.`);
    const valor = c.valor > 0 ? c.valor : Number(lido?.valor_global) || Number(lido?.valor_inicial) || 0;
    if (!(valor > 0)) throw new BadRequestException('Sem valor: o portal não informa e a leitura do PDF não encontrou.');
    if (!(c.valor > 0)) avisos.push('O valor do contrato veio da leitura do PDF, não do portal — confira.');

    const fornecedorId = await this.processos.fornecedorDoDocumento(doc, c.contratado || lido?.fornecedor_razao_social);
    const categoria = CATEGORIAS.includes(String(lido?.categoria)) ? String(lido.categoria) : categoriaPeloObjeto(c.objeto);
    const execucao = modalidadeExecucaoDaCategoria(categoria as any);
    const inicio = c.vigencia_inicio!;
    const assinatura = /^\d{4}-\d{2}-\d{2}/.test(String(lido?.data_assinatura ?? '')) && String(lido.data_assinatura).slice(0, 10) <= hojeBr() ? String(lido.data_assinatura).slice(0, 10) : inicio;
    const fim = c.vigencia_fim ?? `${Number(inicio.slice(0, 4)) + 5}${inicio.slice(4)}`;
    if (!c.vigencia_fim) avisos.push('O portal marca a vigência como indefinida; o fim ficou em cinco anos do início — ajuste.');
    const ano = Number(assinatura.slice(0, 4));
    const [{ proximo }] = await this.ds.query(`SELECT COALESCE(MAX(sequencial), 0) + 1 AS proximo FROM contratos WHERE orgao_id::text = $1 AND ano = $2`, [orgaoId, ano]);

    const contrato = await this.contratos.save(
      this.contratos.create({
        numero_contrato: c.numero.slice(0, 100), ano, sequencial: Number(proximo), orgao_id: orgaoId, fornecedor_id: fornecedorId, fornecedor_cnpj: doc,
        fornecedor_razao_social: (c.contratado || String(lido?.fornecedor_razao_social ?? `Fornecedor ${doc}`)).slice(0, 250),
        tipo: 'CONTRATO', categoria, modalidade_execucao: execucao, status: 'VIGENTE', objeto: c.objeto || String(lido?.objeto ?? 'Objeto não informado'),
        valor_inicial: valor, valor_global: valor, data_assinatura: assinatura, data_vigencia_inicio: inicio, data_vigencia_fim: fim,
        fiscal_nome: c.fiscal ? c.fiscal.slice(0, 200) : null, numero_processo: lido?.numero_processo ? String(lido.numero_processo).slice(0, 100) : null,
        amparo_legal: lido?.amparo_legal ? String(lido.amparo_legal).slice(0, 250) : null,
        usuario_cadastro_nome: nomeDeQuem, liberado_por_nome: nomeDeQuem, liberado_em: new Date(),
        observacoes: `Importado do portal da transparência (CR2) em ${hojeBr().split('-').reverse().join('/')}.`,
      } as any) as unknown as Contrato,
    );

    let itensGravados = 0;
    let itensDoPdf = false;
    let termosGravados = 0;
    let anexos = 0;
    try {
      // Itens: os lidos do PDF, se a soma fechar com o valor; senão um item único
      const lidos: any[] = Array.isArray(lido?.itens) ? lido.itens.filter((i: any) => i?.descricao && Number(i.quantidade) > 0 && Number(i.valor_unitario) > 0) : [];
      itensDoPdf = itensLidosFecham(lidos, valor);
      let itens: ItemDoContratoMigrado[] = itensDoPdf
        ? lidos.map((i) => {
            const meses = Number(i.quantidade_meses) || 1;
            const total = Number(i.valor_total) > 0 ? Number(i.valor_total) : Number(i.quantidade) * Number(i.valor_unitario) * meses;
            return { item_licitacao_id: null, descricao: String(i.descricao).replace(/\s+/g, ' ').trim(), unidade: String(i.unidade_medida ?? ''), quantidade: Number(i.quantidade) * meses, valor_unitario: Number(i.valor_unitario), valor_total: Math.round(total * 100) / 100 };
          })
        : [{ item_licitacao_id: null, descricao: c.objeto.slice(0, 250) || 'Objeto do contrato', unidade: 'GLOBAL', quantidade: 1, valor_unitario: valor, valor_total: valor }];
      if (!itensDoPdf) avisos.push(lidos.length ? `A leitura do PDF achou ${lidos.length} item(ns), mas a soma não fecha com o valor do contrato; entrou um item único. Detalhe os itens antes de emitir ordens.` : 'Os itens não foram lidos do PDF; entrou um item único com o objeto. Detalhe os itens antes de emitir ordens.');
      if (execucao === 'ITEM_QUANTIDADE') {
        await this.itens.save(itens.map((i, n) => this.itens.create({
          contrato_id: contrato.id, numero_item: n + 1, descricao: i.descricao.slice(0, 250) || 'Item', descricao_detalhada: i.descricao, unidade_medida: unidadeDoItemContrato(i.unidade),
          quantidade_contratada: i.quantidade, valor_unitario: i.valor_unitario, valor_total: i.valor_total, quantidade_empenhada: 0, quantidade_entregue: 0, saldo_disponivel: i.quantidade,
        } as any) as unknown as ItemContrato));
      } else {
        const crono = itensDoCronogramaMigrado({ objetoContrato: c.objeto } as any, itens);
        if (crono.emPercentual) avisos.push('O valor unitário não cabe no item de medição; o cronograma entrou como um item em percentual (100 % = valor do contrato).');
        itens = crono.itens;
        await this.cronograma.save(itens.map((i, n) => this.cronograma.create({
          contrato_id: contrato.id, numero_item: n + 1, descricao: i.descricao || 'Item', unidade_medida: (i.unidade || 'UN').slice(0, 20),
          quantidade: i.quantidade, valor_unitario: i.valor_unitario, valor_total: i.valor_total, valor_mensal: 0, quantidade_medida: 0,
        } as any) as unknown as ItemCronograma));
      }
      itensGravados = itens.length;
    } catch (e) {
      await this.contratos.delete(contrato.id).catch(() => undefined);
      throw e;
    }

    const anexar = async (buffer: Buffer, titulo: string, tipo: TipoDocumentoContrato, termoId?: string) => {
      try {
        await this.contratosService.uploadDocumentoContrato(contrato.id, { buffer, originalname: `${titulo.replace(/[^\w .-]+/g, '_').slice(0, 100)}.pdf`, mimetype: 'application/pdf', size: buffer.length } as any, { titulo, tipo, descricao: 'Importado do portal da transparência.', termo_aditivo_id: termoId });
        anexos += 1;
      } catch (e) {
        avisos.push(`"${titulo}" não foi anexado (${mensagemDe(e)}).`);
      }
    };
    if (arquivo) {
      try {
        const raiz = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
        const relativo = path.join('contratos', contrato.id, 'contrato-portal.pdf');
        fs.mkdirSync(path.dirname(path.join(raiz, relativo)), { recursive: true });
        fs.writeFileSync(path.join(raiz, relativo), arquivo);
        await this.contratos.update(contrato.id, { arquivo_contrato: relativo.split(path.sep).join('/') } as any);
      } catch (e) {
        avisos.push(`O PDF do contrato não foi gravado (${mensagemDe(e)}).`);
      }
      await anexar(arquivo, `Contrato nº ${c.numero}`, TipoDocumentoContrato.CONTRATO);
    } else {
      avisos.push('O contrato entrou sem o PDF; anexe o contrato assinado.');
    }

    // Termos: aditivos e apostilamentos, na ordem, cada um com o seu PDF
    let fimAnterior = c.vigencia_fim_original;
    for (const t of c.termos) {
      try {
        const prorroga = !!t.vigencia_fim && !!fimAnterior && t.vigencia_fim > fimAnterior;
        const dias = prorroga ? Math.round((Date.parse(t.vigencia_fim!) - Date.parse(fimAnterior!)) / 86400000) : null;
        const termo = await this.termos.save(this.termos.create({
          contrato_id: contrato.id, numero_termo: t.rotulo.slice(0, 100), sequencial: t.ordem, tipo: t.tipo, status: StatusTermoAditivo.VIGENTE,
          objeto: `${t.rotulo} — importado do portal da transparência.`, prazo_acrescimo_dias: dias, nova_data_vigencia_fim: prorroga ? t.vigencia_fim : null,
          data_assinatura: t.vigencia_inicio ?? inicio, data_vigencia_inicio: t.vigencia_inicio, data_vigencia_fim: t.vigencia_fim,
          observacoes: t.valor ? `Valor publicado no termo: R$ ${t.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}. O portal não diz se é acréscimo ou novo total — o valor do contrato NÃO foi alterado; confira no documento.` : null,
          usuario_cadastro_nome: nomeDeQuem,
        } as any) as unknown as TermoAditivo);
        if (prorroga) fimAnterior = t.vigencia_fim;
        termosGravados += 1;
        const pdfTermo = await this.pdf(t.documento, t.rotulo, avisos);
        if (pdfTermo) await anexar(pdfTermo, t.rotulo, t.tipo === 'APOSTILAMENTO' ? TipoDocumentoContrato.APOSTILAMENTO : TipoDocumentoContrato.TERMO_ADITIVO, termo.id);
      } catch (e) {
        avisos.push(`${t.rotulo} não foi cadastrado (${mensagemDe(e).slice(0, 160)}).`);
      }
    }
    if (c.termos.some((t) => t.valor)) avisos.push('Há termo(s) com valor publicado. O valor do contrato não foi alterado: confira cada termo e ajuste o valor, se for o caso.');

    const resumo = { origem: 'CR2', categoria, execucao, valor, vigencia_fim: fim, itens: itensGravados, itens_do_pdf: itensDoPdf, termos: termosGravados, termos_no_portal: c.termos.length, anexos, cnpj_do_pdf: !c.documento_contratado, avisos };
    await this.repo.save(this.repo.create({ orgao_id: orgaoId, numero_controle_pncp: chave, contrato_id: contrato.id, numero_contrato: c.numero.slice(0, 120), licitacao_id: null, resumo, importado_por: nomeDeQuem }));
    this.logger.log(`CR2 ${c.numero} importado (${itensGravados} itens${itensDoPdf ? ' do PDF' : ''}, ${termosGravados} termos, ${anexos} anexos)`);
    return { contrato_id: contrato.id, numero_contrato: c.numero, resumo };
  }
}
