import { randomInt } from 'crypto';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, Not, DataSource, EntityManager } from 'typeorm';
import {
  Contrato,
  ModalidadeExecucao,
  StatusContrato,
} from './entities/contrato.entity';
import {
  EtapaCronograma,
  StatusEtapaCronograma,
} from './entities/etapa-cronograma.entity';
import { EtapaCronogramaItem } from './entities/etapa-cronograma-item.entity';
import { ItemCronograma } from './entities/item-cronograma.entity';
import { LinkAssinaturaFiscal } from './entities/link-assinatura-fiscal.entity';
import {
  DocumentoContrato,
  TipoDocumentoContrato,
} from './entities/documento-contrato.entity';
import { ItemMedicaoItem } from './entities/item-medicao-item.entity';
import { Medicao, StatusMedicao } from './entities/medicao.entity';
import { AnexoMedicao } from './entities/anexo-medicao.entity';
import { ItemMedicao } from './entities/item-medicao.entity';
import { MensagemSolicitacaoMedicao } from './entities/mensagem-solicitacao-medicao.entity';
import { medicaoPermitidaEmContratoVencido } from './medicao-contrato-vencido.util';
import { ItensPorMedicaoService } from './itens-por-medicao.service';
import { conferirDiscriminacaoFechaNota } from './discriminacao-fecha-nota.util';
import { DiscriminacaoDespesaMedicao } from './entities/discriminacao-despesa-medicao.entity';
import { ItemContrato } from '../almoxarifado/entities/item-contrato.entity';
import { TermoAditivo } from './entities/termo-aditivo.entity';
import {
  Requisicao,
  StatusRequisicao,
  TipoRequisicao,
} from '../almoxarifado/entities/requisicao.entity';
import { RequisicaoItemOS } from '../almoxarifado/entities/requisicao-item-os.entity';
import { somarQuantidadeComprometidaPorItemOS } from '../almoxarifado/comprometido-os-item.util';
import {
  OrdemServicoContrato,
  StatusOrdemServico,
} from './entities/ordem-servico-contrato.entity';
import { Usuario, RoleUsuario } from '../usuarios/entities/usuario.entity';
import { Fornecedor } from '../fornecedores/entities/fornecedor.entity';
import { NotificacoesService } from '../notificacoes/notificacoes.service';
import {
  TipoNotificacao,
  PrioridadeNotificacao,
} from '../notificacoes/entities/notificacao.entity';
import { Orgao } from '../orgaos/entities/orgao.entity';
import { ModuloSistema } from '../orgaos/enums/modulos.enum';
import { AssinaturasService } from '../assinaturas/assinaturas.service';
import { GeradorPdfService } from '../assinaturas/gerador-pdf.service';
import {
  EntidadeTipo,
  PapelAssinante,
} from '../assinaturas/entities/assinatura-digital.entity';
import { AssinaturaDigital } from '../assinaturas/entities/assinatura-digital.entity';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import QRCode from 'qrcode';
import {
  centavosParaReaisTrunc2,
  produtoQuantidadeValorUnitarioCentavos,
  quantidadeFisicaTotalContratada,
  textoUnidadeCronogramaPdf,
  textoFrequenciaCronogramaPdf,
  truncarMoedaReais2Casas,
  valorPorFrequenciaItemCronograma,
} from './cronograma-medicao-pdf.util';
import {
  agruparConsumoForaSistema,
  resolverConsumoItem,
  somarMapasConsumo,
  type LinhaItemOsForaSistema,
} from './consumo-ciclo.util';
import {
  avisoPeriodoForaDoCiclo,
  calcularItensMedicaoRetroativa,
  normalizarDataPura,
  sugerirPeriodoDaOrdem,
  validarMotivoRetroativo,
  validarOsMedicaoRetroativa,
  type PeriodoSugerido,
} from './medicao-retroativa.util';
import {
  HistoricoContrato,
  TipoAcaoContrato,
} from './entities/historico-contrato.entity';

import { gerarBoletimObraV2Pdf } from '../assinaturas/boletim-obra-v2-pdf';
import { situacaoEtapas, AnteriorPorEtapa } from './boletim-obra-v2.util';
import { literalDataAssinatura } from './data-assinatura.util';
import { competenciaDoPeriodo, textoPeriodoBoletim } from './competencia-boletim.util';
import { mensagemSemOsAutorizada } from './mensagem-sem-os.util';
import { incluirEmAnaliseNoAcumulado } from './em-analise-acumulado.util';
import {
  cotaDaMedicao,
  ehItemRecorrenteMensal,
  mesesDoPeriodo,
  resumoRecorrente,
  textoColunasFiscal,
  textoLinhaUnidades,
  textoMesesFiscal,
  textoObservacaoNaoEntregue,
} from './item-recorrente-mensal.util';
import { renumerarPorCompetencia } from './ordem-medicoes.util';
import { retratoDeCicloAnteriorCongelado } from './retrato-ciclo-anterior.util';
@Injectable()
export class MedicaoService {
  private readonly logger = new Logger(MedicaoService.name);
  private readonly uploadDir =
    process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');

  constructor(
    @InjectRepository(Contrato)
    private contratoRepository: Repository<Contrato>,
    @InjectRepository(Orgao)
    private orgaoRepository: Repository<Orgao>,
    @InjectRepository(EtapaCronograma)
    private etapaRepository: Repository<EtapaCronograma>,
    @InjectRepository(EtapaCronogramaItem)
    private etapaItemRepository: Repository<EtapaCronogramaItem>,
    @InjectRepository(ItemCronograma)
    private itemCronogramaRepository: Repository<ItemCronograma>,
    @InjectRepository(ItemMedicaoItem)
    private itemMedicaoItemRepository: Repository<ItemMedicaoItem>,
    @InjectRepository(Medicao)
    private medicaoRepository: Repository<Medicao>,
    @InjectRepository(ItemMedicao)
    private itemMedicaoRepository: Repository<ItemMedicao>,
    @InjectRepository(MensagemSolicitacaoMedicao)
    private mensagemSolicitacaoRepository: Repository<MensagemSolicitacaoMedicao>,
    @InjectRepository(DiscriminacaoDespesaMedicao)
    private discriminacaoRepository: Repository<DiscriminacaoDespesaMedicao>,
    @InjectRepository(ItemContrato)
    private itemContratoRepository: Repository<ItemContrato>,
    @InjectRepository(Requisicao)
    private requisicaoRepository: Repository<Requisicao>,
    @InjectRepository(OrdemServicoContrato)
    private ordemServicoRepository: Repository<OrdemServicoContrato>,
    @InjectRepository(Usuario)
    private usuarioRepository: Repository<Usuario>,
    @InjectRepository(Fornecedor)
    private fornecedorRepository: Repository<Fornecedor>,
    @InjectRepository(AssinaturaDigital)
    private assinaturaDigitalRepository: Repository<AssinaturaDigital>,
    @InjectRepository(AnexoMedicao)
    private anexoMedicaoRepository: Repository<AnexoMedicao>,
    @InjectRepository(LinkAssinaturaFiscal)
    private linkAssinaturaRepository: Repository<LinkAssinaturaFiscal>,
    @InjectRepository(DocumentoContrato)
    private documentoContratoRepository: Repository<DocumentoContrato>,
    @InjectRepository(TermoAditivo)
    private termoAditivoRepository: Repository<TermoAditivo>,
    @InjectRepository(HistoricoContrato)
    private historicoContratoRepository: Repository<HistoricoContrato>,
    @InjectRepository(RequisicaoItemOS)
    private requisicaoItemOSRepository: Repository<RequisicaoItemOS>,
    private dataSource: DataSource,
    private notificacoesService: NotificacoesService,
    private assinaturasService: AssinaturasService,
    private geradorPdfService: GeradorPdfService,
  ) {}

  private aplicarRegraArredondamentoContrato(
    contrato: Contrato,
    valor: number,
  ): number {
    const numero = Number(valor);
    if (!Number.isFinite(numero)) return 0;
    const arredondar = contrato.arredondar_calculo ?? true;
    return arredondar
      ? Math.round(numero * 100) / 100
      : truncarMoedaReais2Casas(numero);
  }

  private ajustarTotalMensalAoSaldoContrato(
    valorCalculado: number,
    valorGlobal: number,
    valorJaAlocado: number,
  ): number {
    const calculado = Number(valorCalculado) || 0;
    const saldo = Math.round((Number(valorGlobal || 0) - Number(valorJaAlocado || 0)) * 100) / 100;
    if (saldo <= 0) return calculado;

    // Contratos mensais podem ter valor unitário recorrente com dízima periódica
    // (ex.: 30.388 / 12 = 2.532,3333...), enquanto as NFs vêm em centavos.
    // Se a diferença anual for apenas centavos de arredondamento, preserva o total jurídico.
    return Math.abs(saldo - calculado) <= 0.05 ? saldo : calculado;
  }

  private valorTotalCronogramaComAjusteManual(
    dados: Partial<ItemCronograma>,
    valorCalculado: number,
    valorGlobal: number,
    valorJaAlocado: number,
  ): number {
    const dadosComAjuste = dados as Partial<ItemCronograma> & {
      preservar_valor_total?: boolean;
      valor_total?: number | string;
    };
    const preservarTotal = dadosComAjuste.preservar_valor_total === true;
    const valorManual = Number(dadosComAjuste.valor_total);
    if (!preservarTotal || !Number.isFinite(valorManual) || valorManual <= 0) {
      return valorCalculado;
    }

    const saldo =
      Math.round(
        (Number(valorGlobal || 0) - Number(valorJaAlocado || 0)) * 100,
      ) / 100;
    if (saldo <= 0 || Math.abs(valorManual - saldo) > 0.01) {
      return valorCalculado;
    }

    // Alguns contratos continuados recebem NF mensal em centavos fixos, mas o total
    // juridico do item precisa fechar no valor do contrato/ciclo.
    return valorManual;
  }

  private calcularValorItemCronogramaMedicao(
    contrato: Contrato,
    itemCron: ItemCronograma,
    quantidadeMedida: number,
    valorOverride?: number,
  ): number {
    if (Number.isFinite(valorOverride) && Number(valorOverride) > 0) {
      return this.aplicarRegraArredondamentoContrato(
        contrato,
        Number(valorOverride),
      );
    }

    const valorUnitario = Number(itemCron.valor_unitario) || 0;
    const quantidade = Number(quantidadeMedida) || 0;
    const unidade = String(itemCron.unidade_medida || '').toUpperCase();
    const quantidadeInteira = Math.round(quantidade);

    if (
      unidade === 'MENSAL' &&
      quantidade > 0 &&
      Math.abs(quantidade - quantidadeInteira) > 0.0001
    ) {
      const diasComerciais = Math.max(0, Math.round(quantidade * 30));
      if (diasComerciais > 0) {
        return this.aplicarRegraArredondamentoContrato(
          contrato,
          (valorUnitario / 30) * diasComerciais,
        );
      }
    }

    return this.aplicarRegraArredondamentoContrato(
      contrato,
      quantidade * valorUnitario,
    );
  }

  // ============================================================================
  // ORDEM DE SERVIÇO — Dual source: Requisicao ou OrdemServicoContrato conforme fluxo_os
  // ============================================================================

  /**
   * Retorna o fluxo efetivo de OS para o contrato.
   * Se ORDENS_SERVICO não está habilitado no órgão → REQUISICAO.
   * Caso contrário → fluxo_os do órgão (REQUISICAO ou MODULO_OS).
   */
  private async getFluxoOsEfetivo(
    contratoId: string,
  ): Promise<'REQUISICAO' | 'MODULO_OS'> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato?.orgao_id) return 'REQUISICAO';

    const orgao = await this.orgaoRepository.findOne({
      where: { id: contrato.orgao_id },
    });
    if (!orgao) return 'REQUISICAO';

    const modulos = orgao.modulos_habilitados || [];
    if (!modulos.includes(ModuloSistema.ORDENS_SERVICO)) return 'REQUISICAO';

    return (orgao.fluxo_os === 'MODULO_OS' ? 'MODULO_OS' : 'REQUISICAO') as
      | 'REQUISICAO'
      | 'MODULO_OS';
  }

  /**
   * Normaliza Requisicao para formato compatível com o frontend (numero_os, data_aprovacao, aprovador_nome).
   */
  private normalizarOSRequisicao(req: Requisicao): any {
    return {
      ...req,
      numero_os: req.ordem_origem_numero || req.numero,
      descricao: req.descricao_os,
      data_aprovacao: req.data_autorizacao,
      aprovador_nome: req.usuario_autorizador_nome,
    };
  }

  async getOSAtiva(contratoId: string): Promise<any | null> {
    const fluxo = await this.getFluxoOsEfetivo(contratoId);

    if (fluxo === 'REQUISICAO') {
      const req = await this.requisicaoRepository
        .createQueryBuilder('r')
        .where('r.contrato_id = :contratoId', { contratoId })
        .andWhere('r.tipo = :tipo', { tipo: TipoRequisicao.ORDEM_SERVICO })
        .andWhere('r.status IN (:...status)', {
          status: [
            StatusRequisicao.AUTORIZADA,
            StatusRequisicao.ORDEM_GERADA,
          ],
        })
        // OS por demanda (parcial) já vinculada a uma medição não pode receber
        // outra — só a ORDEM_GLOBAL cobre várias medições.
        .andWhere(
          `(r.modo_os = 'ORDEM_GLOBAL' OR NOT EXISTS (
            SELECT 1 FROM medicoes m
             WHERE m.requisicao_id = r.id AND m.status <> 'REJEITADA'
          ))`,
        )
        .orderBy(
          `CASE WHEN r.status = '${StatusRequisicao.AUTORIZADA}' THEN 0 ELSE 1 END`,
          'ASC',
        )
        .addOrderBy('r.created_at', 'DESC')
        .getOne();
      return req ? this.normalizarOSRequisicao(req) : null;
    }

    const os = await this.ordemServicoRepository.findOne({
      where: {
        contrato_id: contratoId,
        status: In([
          StatusOrdemServico.AUTORIZADA,
          StatusOrdemServico.EM_EXECUCAO,
        ]),
      },
    });
    return os;
  }

  async listarOS(contratoId: string): Promise<any[]> {
    const fluxo = await this.getFluxoOsEfetivo(contratoId);

    if (fluxo === 'REQUISICAO') {
      const list = await this.requisicaoRepository.find({
        where: { contrato_id: contratoId, tipo: TipoRequisicao.ORDEM_SERVICO },
        order: { sequencial: 'DESC' },
      });
      return list.map((r) => this.normalizarOSRequisicao(r));
    }

    return this.ordemServicoRepository.find({
      where: { contrato_id: contratoId },
      order: { sequencial: 'DESC' },
    });
  }

  // ============================================================================
  // ETAPAS DO CRONOGRAMA
  // ============================================================================

  private extrairItensEtapaDeDetalhamento(
    texto?: string | null,
  ): Partial<EtapaCronogramaItem>[] {
    if (!texto) return [];
    const linhas = String(texto)
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((linha) => linha.trim())
      .filter(Boolean);
    const indiceDetalhamento = linhas.findIndex((linha) =>
      /^detalhamento\s*:/i.test(linha),
    );
    const linhasItens =
      indiceDetalhamento >= 0 ? linhas.slice(indiceDetalhamento + 1) : linhas;

    return linhasItens
      .filter((linha) => /^[-•]/.test(linha))
      .map((linha, idx) => {
        const textoItem = linha.replace(/^[-•]\s*/, '').trim();
        const partes = textoItem
          .split(/\s+-\s+/)
          .map((parte) => parte.trim())
          .filter(Boolean);
        const qtdMatch = partes.find((parte) =>
          /^[\d.,]+\s+[A-Za-zÀ-ÿ0-9/²³]+$/.test(parte),
        );
        const valorUnitarioMatch = textoItem.match(/V\.?Unit\s+R\$\s*([\d.,]+)/i);
        const valorTotalMatch = textoItem.match(/Total\s+R\$\s*([\d.,]+)/i);
        const marcaMatch = textoItem.match(/Marca\s+(.+?)(?:\s+-\s+Modelo|$)/i);
        const modeloMatch = textoItem.match(/Modelo\s+(.+)$/i);
        const qtdPartes = qtdMatch?.split(/\s+/) || [];
        const descricao =
          partes.find(
            (parte) =>
              parte !== qtdMatch &&
              !/^V\.?Unit/i.test(parte) &&
              !/^Total\s+R\$/i.test(parte) &&
              !/^Marca\s+/i.test(parte) &&
              !/^Modelo\s+/i.test(parte),
          ) || textoItem;
        const parseMoeda = (valor?: string) =>
          valor
            ? Number(valor.replace(/\./g, '').replace(',', '.')) || 0
            : 0;

        return {
          numero_item: idx + 1,
          descricao,
          unidade: qtdPartes.slice(1).join(' ') || undefined,
          quantidade: qtdPartes[0]
            ? Number(qtdPartes[0].replace(/\./g, '').replace(',', '.')) || 0
            : 0,
          valor_unitario: parseMoeda(valorUnitarioMatch?.[1]),
          valor_total: parseMoeda(valorTotalMatch?.[1]),
          marca: marcaMatch?.[1]?.trim() || undefined,
          modelo: modeloMatch?.[1]?.trim() || undefined,
        };
      })
      .filter((item) => item.descricao);
  }

  private normalizarItensEtapa(
    itens: any[] | undefined,
    contratoId: string,
    etapaId: string,
  ): Partial<EtapaCronogramaItem>[] {
    if (!Array.isArray(itens)) return [];
    return itens
      .map((item, idx) => {
        const quantidade = Number(item.quantidade || 0);
        const valorUnitario = Number(item.valor_unitario || 0);
        const valorTotalInformado = Number(item.valor_total || 0);
        const valorTotal =
          valorTotalInformado > 0
            ? truncarMoedaReais2Casas(valorTotalInformado)
            : truncarMoedaReais2Casas(quantidade * valorUnitario);

        return {
          contrato_id: contratoId,
          etapa_id: etapaId,
          numero_item: Number(item.numero_item || idx + 1),
          descricao: String(item.descricao || '').trim(),
          unidade: item.unidade ? String(item.unidade).trim() : undefined,
          quantidade,
          valor_unitario: valorUnitario,
          valor_total: valorTotal,
          marca: item.marca ? String(item.marca).trim() : undefined,
          modelo: item.modelo ? String(item.modelo).trim() : undefined,
          observacoes: item.observacoes
            ? String(item.observacoes).trim()
            : undefined,
        };
      })
      .filter((item) => item.descricao);
  }

  private async salvarItensEtapa(
    etapa: EtapaCronograma,
    itens: any[] | undefined,
  ): Promise<void> {
    if (!Array.isArray(itens)) return;

    await this.etapaItemRepository.delete({ etapa_id: etapa.id });
    const itensNormalizados = this.normalizarItensEtapa(
      itens,
      etapa.contrato_id,
      etapa.id,
    );
    if (itensNormalizados.length === 0) return;

    await this.etapaItemRepository.save(
      itensNormalizados.map((item) => this.etapaItemRepository.create(item)),
    );
  }

  private async anexarItensEtapas<T extends EtapaCronograma>(
    etapas: T[],
  ): Promise<(T & { itens: EtapaCronogramaItem[] })[]> {
    if (etapas.length === 0) return [] as any;
    const itens = await this.etapaItemRepository.find({
      where: { etapa_id: In(etapas.map((etapa) => etapa.id)) },
      order: { numero_item: 'ASC' },
    });
    const itensPorEtapa = new Map<string, EtapaCronogramaItem[]>();
    for (const item of itens) {
      const lista = itensPorEtapa.get(item.etapa_id) || [];
      lista.push(item);
      itensPorEtapa.set(item.etapa_id, lista);
    }
    return etapas.map((etapa) => {
      const itensCadastrados = itensPorEtapa.get(etapa.id) || [];
      const itensFallback =
        itensCadastrados.length > 0
          ? []
          : this.extrairItensEtapaDeDetalhamento(etapa.descricao_detalhada).map(
              (item) =>
                this.etapaItemRepository.create({
                  ...item,
                  id: `${etapa.id}-${item.numero_item}`,
                  contrato_id: etapa.contrato_id,
                  etapa_id: etapa.id,
                }),
            );
      return Object.assign(etapa, {
        itens: itensCadastrados.length > 0 ? itensCadastrados : itensFallback,
      });
    });
  }

  async criarEtapa(
    contratoId: string,
    dados: Partial<EtapaCronograma>,
  ): Promise<EtapaCronograma & { itens?: EtapaCronogramaItem[] }> {
    const contrato = await this.validarContratoMedicao(contratoId);

    const itensNoCronograma = await this.itemCronogramaRepository.count({
      where: { contrato_id: contratoId },
    });
    if (itensNoCronograma > 0) {
      throw new BadRequestException(
        'Contrato já possui itens no cronograma (medição por quantidade). Exclua os itens antes de cadastrar etapas.',
      );
    }

    // Validar que a soma dos valores das etapas não ultrapassa o valor global do contrato
    const etapasExistentes = await this.etapaRepository.find({
      where: { contrato_id: contratoId },
    });
    const valorGlobal =
      Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
    const somaValorExistente = etapasExistentes.reduce(
      (sum, e) => sum + Number(e.valor_previsto),
      0,
    );
    const novoValor = Number(dados.valor_previsto) || 0;

    if (somaValorExistente + novoValor > valorGlobal + 0.01) {
      const saldoDisponivel = Math.max(0, valorGlobal - somaValorExistente);
      throw new BadRequestException(
        `O valor da etapa (R$ ${novoValor.toFixed(2)}) excede o saldo disponível para etapas. ` +
          `Valor do contrato: R$ ${valorGlobal.toFixed(2)}, já alocado em etapas: R$ ${somaValorExistente.toFixed(2)}, ` +
          `disponível: R$ ${saldoDisponivel.toFixed(2)}.`,
      );
    }

    // Validar que a soma dos percentuais não ultrapassa 100%
    const somaPercentualExistente = etapasExistentes.reduce(
      (sum, e) => sum + Number(e.percentual_fisico),
      0,
    );
    const novoPercentual = Number(dados.percentual_fisico) || 0;

    if (somaPercentualExistente + novoPercentual > 100.01) {
      const percentualDisponivel = Math.max(0, 100 - somaPercentualExistente);
      throw new BadRequestException(
        `O percentual da etapa (${novoPercentual.toFixed(2)}%) excede o percentual disponível. ` +
          `Já alocado: ${somaPercentualExistente.toFixed(2)}%, disponível: ${percentualDisponivel.toFixed(2)}%.`,
      );
    }

    const ultimaEtapa = await this.etapaRepository.findOne({
      where: { contrato_id: contratoId },
      order: { numero_etapa: 'DESC' },
    });
    const numeroEtapa = ultimaEtapa ? ultimaEtapa.numero_etapa + 1 : 1;

    const { itens, ...dadosEtapa } = dados as any;
    const etapa = Object.assign(new EtapaCronograma(), {
      ...dadosEtapa,
      contrato_id: contratoId,
      numero_etapa: numeroEtapa,
    });

    const etapaSalva = await this.etapaRepository.save(etapa);
    await this.salvarItensEtapa(etapaSalva, itens);
    const [etapaComItens] = await this.anexarItensEtapas([etapaSalva]);
    return etapaComItens;
  }

  async listarEtapas(
    contratoId: string,
  ): Promise<(EtapaCronograma & { itens: EtapaCronogramaItem[] })[]> {
    const etapas = await this.etapaRepository.find({
      where: { contrato_id: contratoId },
      order: { numero_etapa: 'ASC' },
    });
    return this.anexarItensEtapas(etapas);
  }

  async atualizarEtapa(
    etapaId: string,
    dados: Partial<EtapaCronograma>,
  ): Promise<EtapaCronograma & { itens?: EtapaCronogramaItem[] }> {
    const etapa = await this.etapaRepository.findOne({
      where: { id: etapaId },
    });
    if (!etapa) throw new NotFoundException('Etapa não encontrada');

    if (etapa.status === StatusEtapaCronograma.CONCLUIDA) {
      throw new BadRequestException('Etapa já concluída não pode ser alterada');
    }

    // Validar valor previsto se foi alterado
    if (dados.valor_previsto !== undefined) {
      const contrato = await this.contratoRepository.findOne({
        where: { id: etapa.contrato_id },
      });
      if (contrato) {
        const valorGlobal =
          Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
        const etapasExistentes = await this.etapaRepository.find({
          where: { contrato_id: etapa.contrato_id },
        });
        const somaValorOutras = etapasExistentes
          .filter((e) => e.id !== etapaId)
          .reduce((sum, e) => sum + Number(e.valor_previsto), 0);
        const novoValor = Number(dados.valor_previsto) || 0;

        if (somaValorOutras + novoValor > valorGlobal + 0.01) {
          const saldoDisponivel = Math.max(0, valorGlobal - somaValorOutras);
          throw new BadRequestException(
            `O valor da etapa (R$ ${novoValor.toFixed(2)}) excede o saldo disponível para etapas. ` +
              `Valor do contrato: R$ ${valorGlobal.toFixed(2)}, já alocado em outras etapas: R$ ${somaValorOutras.toFixed(2)}, ` +
              `disponível: R$ ${saldoDisponivel.toFixed(2)}.`,
          );
        }
      }
    }

    // Validar percentual físico se foi alterado
    if (dados.percentual_fisico !== undefined) {
      const etapasExistentes = await this.etapaRepository.find({
        where: { contrato_id: etapa.contrato_id },
      });
      const somaPercentualOutras = etapasExistentes
        .filter((e) => e.id !== etapaId)
        .reduce((sum, e) => sum + Number(e.percentual_fisico), 0);
      const novoPercentual = Number(dados.percentual_fisico) || 0;

      if (somaPercentualOutras + novoPercentual > 100.01) {
        const percentualDisponivel = Math.max(0, 100 - somaPercentualOutras);
        throw new BadRequestException(
          `O percentual da etapa (${novoPercentual.toFixed(2)}%) excede o percentual disponível. ` +
            `Já alocado em outras etapas: ${somaPercentualOutras.toFixed(2)}%, disponível: ${percentualDisponivel.toFixed(2)}%.`,
        );
      }
    }

    const { itens, ...dadosEtapa } = dados as any;
    Object.assign(etapa, dadosEtapa);
    const etapaSalva = await this.etapaRepository.save(etapa);
    await this.salvarItensEtapa(etapaSalva, itens);
    const [etapaComItens] = await this.anexarItensEtapas([etapaSalva]);
    return etapaComItens;
  }

  async excluirEtapa(etapaId: string): Promise<void> {
    const etapa = await this.etapaRepository.findOne({
      where: { id: etapaId },
    });
    if (!etapa) throw new NotFoundException('Etapa não encontrada');

    if (etapa.status !== StatusEtapaCronograma.PENDENTE) {
      throw new BadRequestException('Só é possível excluir etapas pendentes');
    }

    await this.etapaRepository.remove(etapa);
  }

  // ============================================================================
  // ITENS DO CRONOGRAMA (Serviços por quantidade)
  // ============================================================================

  /** Retorna true se o contrato usa itens do cronograma (não etapas) */
  async usarItensCronograma(contratoId: string): Promise<boolean> {
    const count = await this.itemCronogramaRepository.count({
      where: { contrato_id: contratoId },
    });
    return count > 0;
  }

  /**
   * Listagem é leitura: não aplica as travas de escrita de medição. Contratos na
   * modalidade ORDEM_SERVICO (e os com status bloqueado) têm itens de cronograma
   * e precisam exibi-los — validarContratoMedicao devolvia 400 e a tela ficava
   * vazia sem explicação. As travas continuam valendo para criar/editar/excluir.
   */
  async listarItensCronograma(contratoId: string): Promise<ItemCronograma[]> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    const itens = await this.itemCronogramaRepository.find({
      where: { contrato_id: contratoId },
      order: { lote_numero: 'ASC', numero_item: 'ASC' },
    });

    // OS de origem de cada item (contratos de publicidade/OS: itens nascem por
    // OS autorizada — permite à tela de medição agrupar as linhas por OS).
    // Um mesmo item pode ter várias OS (serviço por demanda executado mais de
    // uma vez, ex.: 028/2025 com OS-0007/0235/0240 no mesmo item): os_vinculadas
    // traz todas; os_* traz a OS "principal" — a primeira autorizada ainda não
    // consumida por medição (ou a primeira, se todas já foram consumidas).
    // Antes só a primeira OS era exposta e, consumida, o item sumia da seleção.
    type OsDoItem = { os_id: string; os_numero: string; os_status: string; os_consumida: boolean };
    const osPorItem = new Map<string, OsDoItem[]>();
    try {
      const rows: Array<{ item_id: string } & OsDoItem> = await this.itemCronogramaRepository.manager.query(
        `SELECT rio.item_cronograma_id AS item_id, r.id AS os_id,
                COALESCE(r.ordem_origem_numero, r.numero) AS os_numero, r.status AS os_status,
                (COALESCE(r.modo_os, '') <> 'ORDEM_GLOBAL' AND EXISTS (
                   SELECT 1 FROM medicoes m
                    WHERE m.requisicao_id = r.id AND m.status <> 'REJEITADA'
                 )) AS os_consumida
         FROM requisicao_itens_os rio
         JOIN requisicoes r ON r.id = rio.requisicao_id
         WHERE r.contrato_id = $1 AND r.tipo = 'ORDEM_SERVICO'
         ORDER BY r.data_solicitacao ASC`,
        [contratoId],
      );
      for (const row of rows) {
        const lista = osPorItem.get(row.item_id) || [];
        lista.push({
          os_id: row.os_id,
          os_numero: row.os_numero,
          os_status: row.os_status,
          os_consumida: !!row.os_consumida,
        });
        osPorItem.set(row.item_id, lista);
      }
    } catch (e) {
      this.logger.warn(`OS por item indisponível: ${e.message}`);
    }
    const anexarOs = (item: ItemCronograma): ItemCronograma => {
      const lista = osPorItem.get(item.id);
      if (!lista?.length) return item;
      const principal =
        lista.find((o) => ['AUTORIZADA', 'ORDEM_GERADA'].includes(o.os_status) && !o.os_consumida) || lista[0];
      return { ...item, ...principal, os_vinculadas: lista } as ItemCronograma;
    };

    const dataRenovacao = this.obterDataRenovacaoCiclo(contrato);
    if (!dataRenovacao) return itens.map(anexarOs);

    const quantidadesCiclo =
      await this.calcularQuantidadeAprovadaPorItem(contratoId, dataRenovacao);

    // O baseline do item (quantidade_medida / valor_migracao_reais) é zerado na
    // renovação de ciclo, então o que estiver gravado pertence ao ciclo corrente:
    // é migração (executado fora do sistema) + aprovações deste ciclo.
    // Zerar esses campos aqui escondia do usuário a migração que ele acabou de
    // cadastrar — o item aparecia sem nada medido enquanto o ciclo não tivesse
    // medições. Mantemos o maior entre o gravado e o aprovado no ciclo: assim a
    // migração aparece e um baseline defasado nunca reduz o que já foi aprovado.
    return itens.map((item) => {
      const aprovadoCiclo = quantidadesCiclo.get(item.id) || 0;
      const baseline = Number(item.quantidade_medida) || 0;
      return anexarOs({
        ...item,
        quantidade_medida: Math.max(baseline, aprovadoCiclo),
      } as ItemCronograma);
    });
  }

  async criarItemCronograma(
    contratoId: string,
    dados: Partial<ItemCronograma>,
  ): Promise<ItemCronograma> {
    const contrato = await this.validarContratoMedicao(contratoId);

    // Contrato deve ter só etapas OU só itens
    const etapasExistentes = await this.etapaRepository.count({
      where: { contrato_id: contratoId },
    });
    if (etapasExistentes > 0) {
      throw new BadRequestException(
        'Contrato já possui etapas. Use etapas ou itens, não ambos.',
      );
    }

    const valorGlobal =
      Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
    const itensExistentes = await this.itemCronogramaRepository.find({
      where: { contrato_id: contratoId },
    });
    const somaValorExistente = itensExistentes.reduce(
      (sum, i) => sum + Number(i.valor_total),
      0,
    );
    const quantidade = Number(dados.quantidade) || 0;
    const valorUnitario = Number(dados.valor_unitario) || 0;
    const unidade = (dados as any).unidade_medida as string | undefined;
    // Para itens MENSAL: Quantidade = meses, Valor Unitário = preço/mês.
    // Valor Mensal = Valor Unitário (custo mensal fixo), Valor Total = Qtd × Valor Unitário.
    // Qtd. Meses é ignorado para MENSAL (seria redundante / causaria dupla contagem).
    const isMensal = unidade === 'MENSAL';
    const quantidadeMeses = isMensal
      ? null
      : dados.quantidade_meses
        ? Number(dados.quantidade_meses)
        : null;
    const rawMensal = isMensal ? valorUnitario : quantidade * valorUnitario;
    const rawTotal = isMensal
      ? quantidade * valorUnitario
      : quantidadeMeses
        ? quantidade * valorUnitario * quantidadeMeses
        : rawMensal;
    const valorMensal = this.aplicarRegraArredondamentoContrato(
      contrato,
      isMensal ? valorUnitario : rawMensal,
    );
    let valorTotal = this.aplicarRegraArredondamentoContrato(
      contrato,
      rawTotal,
    );
    if (isMensal) {
      valorTotal = this.ajustarTotalMensalAoSaldoContrato(
        valorTotal,
        valorGlobal,
        somaValorExistente,
      );
    }
    valorTotal = this.valorTotalCronogramaComAjusteManual(
      dados,
      valorTotal,
      valorGlobal,
      somaValorExistente,
    );

    if (somaValorExistente + valorTotal > valorGlobal + 0.01) {
      const saldoDisponivel = Math.max(0, valorGlobal - somaValorExistente);
      throw new BadRequestException(
        `O valor total do item (R$ ${valorTotal.toFixed(2)}) excede o saldo disponível. ` +
          `Valor do contrato: R$ ${valorGlobal.toFixed(2)}, já alocado: R$ ${somaValorExistente.toFixed(2)}, ` +
          `disponível: R$ ${saldoDisponivel.toFixed(2)}.`,
      );
    }

    const proximoNumero =
      itensExistentes.length > 0
        ? Math.max(...itensExistentes.map((i) => i.numero_item)) + 1
        : 1;
    const numeroItem =
      (dados as any).numero_item > 0
        ? (dados as any).numero_item
        : proximoNumero;

    const freq = (dados as any).frequencia_execucao as
      | string
      | null
      | undefined;
    const numRaw = (dados as any).numero_execucoes;
    let numExec: number | null = null;
    if (numRaw !== undefined && numRaw !== null && numRaw !== '') {
      const n = Number(numRaw);
      numExec = Number.isFinite(n) ? n : null;
    } else if (!isMensal && quantidadeMeses != null) {
      numExec = quantidadeMeses;
    }

    const item = this.itemCronogramaRepository.create({
      contrato_id: contratoId,
      numero_item: numeroItem,
      lote_numero:
        dados.lote_numero !== undefined &&
        dados.lote_numero !== null &&
        Number.isFinite(Number(dados.lote_numero)) &&
        Number(dados.lote_numero) > 0
          ? Math.trunc(Number(dados.lote_numero))
          : null,
      lote_descricao: dados.lote_descricao?.trim() || null,
      descricao: dados.descricao || '',
      // Unidade sem espaço nas pontas: " MENSAL" deixava de contar dias (020/2026)
      unidade_medida: String(dados.unidade_medida || 'UNIDADE').trim() || 'UNIDADE',
      rotulo_unidade: this.normalizarRotuloUnidade((dados as any).rotulo_unidade),
      quantidade,
      valor_unitario: valorUnitario,
      quantidade_meses: quantidadeMeses,
      frequencia_execucao:
        freq != null && freq !== '' ? String(freq).slice(0, 20) : null,
      numero_execucoes: numExec,
      valor_mensal: valorMensal,
      valor_total: valorTotal,
      observacoes: dados.observacoes,
    });
    const saved = await this.itemCronogramaRepository.save(item);
    return Array.isArray(saved) ? saved[0] : saved;
  }

  async atualizarItemCronograma(
    itemId: string,
    dados: Partial<ItemCronograma>,
  ): Promise<ItemCronograma> {
    const item = await this.itemCronogramaRepository.findOne({
      where: { id: itemId },
      relations: ['contrato'],
    });
    if (!item) throw new NotFoundException('Item do cronograma não encontrado');

    const valorGlobal = await this.obterValorGlobalEfetivoCronograma(
      item.contrato,
    );
    const quantidadeMedida = Number(item.quantidade_medida) || 0;
    const quantidade =
      dados.quantidade !== undefined
        ? Number(dados.quantidade)
        : Number(item.quantidade);
    const valorUnitario =
      dados.valor_unitario !== undefined
        ? Number(dados.valor_unitario)
        : Number(item.valor_unitario);

    const unidade =
      (dados as any).unidade_medida !== undefined
        ? (dados as any).unidade_medida
        : item.unidade_medida;
    const isMensal = unidade === 'MENSAL';
    const quantidadeMeses = isMensal
      ? null
      : dados.quantidade_meses !== undefined
        ? dados.quantidade_meses
          ? Number(dados.quantidade_meses)
          : null
        : item.quantidade_meses;

    // O contratado é quantidade × nº de execuções, e é ele que se compara com o
    // medido. Comparar só a quantidade impedia editar item recorrente: em POSTO
    // com 12 meses, `quantidade` são os postos (1) e `quantidade_medida` são
    // postos × meses (5), então um reajuste era recusado com "Quantidade (1) não
    // pode ser menor que a já medida (5.00)" mesmo havendo 12 contratados.
    const quantidadeTotalContratada = quantidade * (Number(quantidadeMeses) || 1);

    if (quantidadeTotalContratada < quantidadeMedida - 0.0001) {
      throw new BadRequestException(
        `A quantidade total do item (${quantidadeTotalContratada.toFixed(2)}) não pode ser menor que a já medida (${quantidadeMedida.toFixed(2)})`,
      );
    }
    // MENSAL: Valor Mensal = preço/mês (Valor Unitário), Valor Total = Qtd(meses) × Valor Unitário
    // OUTROS: Valor Mensal = Qtd × Valor Unitário, Valor Total = Valor Mensal × Qtd. Meses
    const rawMensal = isMensal ? valorUnitario : quantidade * valorUnitario;
    const rawTotal = isMensal
      ? quantidade * valorUnitario
      : quantidadeMeses
        ? quantidade * valorUnitario * quantidadeMeses
        : rawMensal;
    const valorMensal = this.aplicarRegraArredondamentoContrato(
      item.contrato,
      isMensal ? valorUnitario : rawMensal,
    );
    let valorTotal = this.aplicarRegraArredondamentoContrato(
      item.contrato,
      rawTotal,
    );
    const itensExistentes = await this.itemCronogramaRepository.find({
      where: { contrato_id: item.contrato_id },
    });
    const somaValorOutros = itensExistentes
      .filter((i) => i.id !== item.id)
      .reduce((sum, i) => sum + Number(i.valor_total), 0);
    if (isMensal) {
      valorTotal = this.ajustarTotalMensalAoSaldoContrato(
        valorTotal,
        valorGlobal,
        somaValorOutros,
      );
    }
    valorTotal = this.valorTotalCronogramaComAjusteManual(
      dados,
      valorTotal,
      valorGlobal,
      somaValorOutros,
    );
    if (somaValorOutros + valorTotal > valorGlobal + 0.01) {
      const saldoDisponivel = Math.max(0, valorGlobal - somaValorOutros);
      throw new BadRequestException(
        `O valor total do item (R$ ${valorTotal.toFixed(2)}) excede o saldo disponÃ­vel. ` +
          `Valor base: R$ ${valorGlobal.toFixed(2)}, jÃ¡ alocado: R$ ${somaValorOutros.toFixed(2)}, ` +
          `disponÃ­vel: R$ ${saldoDisponivel.toFixed(2)}.`,
      );
    }
    const raw = dados as Record<string, unknown>;
    const {
      frequencia_execucao: feRaw,
      numero_execucoes: neRaw,
      lote_numero: loteNumeroRaw,
      lote_descricao: loteDescricaoRaw,
      valor_total: _valorTotalRaw,
      preservar_valor_total: _preservarValorTotalRaw,
      ...dadosSemFreq
    } = raw as any;
    Object.assign(item, {
      ...dadosSemFreq,
      quantidade,
      valor_unitario: valorUnitario,
      quantidade_meses: quantidadeMeses,
      valor_mensal: valorMensal,
      valor_total: valorTotal,
    });
    if (Object.prototype.hasOwnProperty.call(raw, 'frequencia_execucao')) {
      item.frequencia_execucao =
        feRaw != null && feRaw !== '' ? String(feRaw).slice(0, 20) : null;
    }
    if (Object.prototype.hasOwnProperty.call(raw, 'numero_execucoes')) {
      item.numero_execucoes =
        neRaw !== null && neRaw !== '' && Number.isFinite(Number(neRaw))
          ? Number(neRaw)
          : null;
    } else if (!isMensal) {
      item.numero_execucoes = quantidadeMeses;
    }
    if (Object.prototype.hasOwnProperty.call(raw, 'lote_numero')) {
      const loteNumero = Number(loteNumeroRaw);
      item.lote_numero =
        Number.isFinite(loteNumero) && loteNumero > 0
          ? Math.trunc(loteNumero)
          : null;
    }
    if (Object.prototype.hasOwnProperty.call(raw, 'lote_descricao')) {
      item.lote_descricao =
        loteDescricaoRaw != null && String(loteDescricaoRaw).trim()
          ? String(loteDescricaoRaw).trim().slice(0, 255)
          : null;
    }
    if (Object.prototype.hasOwnProperty.call(raw, 'unidade_medida')) {
      item.unidade_medida = String(item.unidade_medida || '').trim() || 'UNIDADE';
    }
    if (Object.prototype.hasOwnProperty.call(raw, 'rotulo_unidade')) {
      item.rotulo_unidade = this.normalizarRotuloUnidade((raw as any).rotulo_unidade);
    }
    return this.itemCronogramaRepository.save(item);
  }

  /** Texto da unidade no boletim: vazio vira null (vale o nome da unidade). */
  private normalizarRotuloUnidade(valor: unknown): string | null {
    const texto = valor == null ? '' : String(valor).trim();
    return texto ? texto.slice(0, 40) : null;
  }

  async excluirItemCronograma(itemId: string): Promise<void> {
    const item = await this.itemCronogramaRepository.findOne({
      where: { id: itemId },
    });
    if (!item) throw new NotFoundException('Item do cronograma não encontrado');

    const quantidadeMedida = Number(item.quantidade_medida) || 0;
    if (quantidadeMedida > 0) {
      throw new BadRequestException(
        `Não é possível excluir item com quantidade já medida (${quantidadeMedida}). ` +
          'Exclua as medições aprovadas primeiro.',
      );
    }

    await this.itemMedicaoItemRepository.delete({ item_cronograma_id: itemId });
    await this.itemCronogramaRepository.remove(item);
  }

  private async obterValorGlobalEfetivoCronograma(
    contrato: Contrato,
  ): Promise<number> {
    const valorGlobal =
      Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
    const dataRenovacao = contrato.data_renovacao_ciclo
      ? new Date(contrato.data_renovacao_ciclo)
      : null;
    if (!dataRenovacao) return valorGlobal;

    const termosCiclo = await this.termoAditivoRepository.find({
      where: { contrato_id: contrato.id, renovacao_ciclo: true },
      order: { sequencial: 'ASC' },
    });
    const termosAtivos = termosCiclo.filter((t) => t.status !== 'CANCELADO');
    const termoAtual = termosAtivos[termosAtivos.length - 1];
    const valorInicialCiclo = termoAtual
      ? Number(termoAtual.valor_ciclo) ||
        Number(termoAtual.valor_acrescimo) ||
        valorGlobal
      : valorGlobal;

    let acrescimosCiclo = 0;
    let supressoesCiclo = 0;
    if (termoAtual) {
      const todosTermos = await this.termoAditivoRepository.find({
        where: { contrato_id: contrato.id },
        order: { sequencial: 'ASC' },
      });
      for (const termo of todosTermos) {
        if (termo.status === 'CANCELADO') continue;
        if (
          termo.sequencial > termoAtual.sequencial &&
          !termo.renovacao_ciclo
        ) {
          if (Number(termo.valor_acrescimo) > 0)
            acrescimosCiclo += Number(termo.valor_acrescimo);
          if (Number(termo.valor_supressao) > 0)
            supressoesCiclo += Number(termo.valor_supressao);
        }
      }
    }

    return valorInicialCiclo + acrescimosCiclo - supressoesCiclo;
  }

  /**
   * Atualiza quantidade_medida do item do cronograma (ajuste de migração).
   * Apenas administradores. Usado para informar quantidade já consumida antes da implantação do sistema.
   */
  private obterDataRenovacaoCiclo(contrato: Contrato): Date | null {
    if (!contrato.data_renovacao_ciclo) return null;
    const dataRenovacao = new Date(contrato.data_renovacao_ciclo);
    return Number.isNaN(dataRenovacao.getTime()) ? null : dataRenovacao;
  }

  private obterDataCorteCicloAtual(
    contrato: Contrato,
    periodoInicioReferencia?: string | Date | null,
  ): Date | null {
    const dataRenovacao = this.obterDataRenovacaoCiclo(contrato);
    if (!dataRenovacao) return null;
    if (!periodoInicioReferencia) return dataRenovacao;

    const periodoInicio = new Date(periodoInicioReferencia);
    if (Number.isNaN(periodoInicio.getTime())) return dataRenovacao;
    return periodoInicio >= dataRenovacao ? dataRenovacao : null;
  }

  private filtrarMedicoesPorCiclo<
    T extends { periodo_inicio?: string | Date | null },
  >(medicoes: T[], dataCorteCiclo: Date | null): T[] {
    if (!dataCorteCiclo) return medicoes;

    return medicoes.filter((medicao) => {
      if (!medicao?.periodo_inicio) return true;
      const periodoInicio = new Date(medicao.periodo_inicio);
      if (Number.isNaN(periodoInicio.getTime())) return true;
      return periodoInicio >= dataCorteCiclo;
    });
  }

  private normalizarDataPeriodo(valor?: string | Date | null): string | null {
    if (!valor) return null;
    if (valor instanceof Date) {
      return valor.toISOString().substring(0, 10);
    }
    const texto = String(valor).trim();
    const match = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return `${match[1]}-${match[2]}-${match[3]}`;
    const data = new Date(texto);
    if (Number.isNaN(data.getTime())) return null;
    return data.toISOString().substring(0, 10);
  }

  private formatarDataPeriodoBR(valor?: string | Date | null): string {
    const iso = this.normalizarDataPeriodo(valor);
    if (!iso) return String(valor || '');
    const [ano, mes, dia] = iso.split('-');
    return `${dia}/${mes}/${ano}`;
  }

  private normalizarItemCronogramaIds(
    valores?: Array<string | null | undefined> | null,
  ): string[] {
    return Array.from(
      new Set(
        (valores || [])
          .map((valor) => String(valor || '').trim())
          .filter(Boolean),
      ),
    );
  }

  private extrairItemCronogramaIdsPayload(
    itens?: Array<{ item_cronograma_id?: string | null }> | null,
  ): string[] {
    return this.normalizarItemCronogramaIds(
      (itens || []).map((item) => item?.item_cronograma_id),
    );
  }

  private async obterItemCronogramaIdsMedicao(
    medicaoId: string,
  ): Promise<string[]> {
    const itens = await this.itemMedicaoItemRepository.find({
      where: { medicao_id: medicaoId },
      select: ['item_cronograma_id'],
    });
    return this.normalizarItemCronogramaIds(
      itens.map((item) => item.item_cronograma_id),
    );
  }

  /**
   * Consulta quais itens do cronograma possuem medição aprovada com período sobreposto.
   * Retorna lista de itens bloqueados (com dados da medição conflitante) sem lançar erro.
   * Para serviço continuado, retorna bloqueio global do contrato.
   */
  async consultarItensBloqueadosPorPeriodo(
    contratoId: string,
    periodoInicio: string | Date,
    periodoFim: string | Date,
    medicaoIdIgnorado?: string | null,
  ): Promise<
    | { bloqueioGlobal: true; medicaoConflitante: { numero: number; periodoInicio: string; periodoFim: string } }
    | { bloqueioGlobal: false; itensBloqueados: Array<{ itemCronogramaId: string; numeroItem: number; descricao: string; medicaoNumero: number; medicaoPeriodoInicio: string; medicaoPeriodoFim: string }> }
  > {
    const inicio = this.normalizarDataPeriodo(periodoInicio);
    const fim = this.normalizarDataPeriodo(periodoFim);
    if (!inicio || !fim || inicio > fim) {
      return { bloqueioGlobal: false, itensBloqueados: [] };
    }

    const servicoContinuado = await this.contratoRepository
      .findOne({ where: { id: contratoId } })
      .then((c) => (c ? this.isServicoContinuado(c) : false));

    if (servicoContinuado) {
      const query = this.medicaoRepository
        .createQueryBuilder('m')
        .where('m.contrato_id = :contratoId', { contratoId })
        .andWhere('m.status = :status', { status: StatusMedicao.APROVADA })
        .andWhere('m.periodo_inicio <= :fim', { fim })
        .andWhere('m.periodo_fim >= :inicio', { inicio })
        .orderBy('m.periodo_inicio', 'DESC');
      if (medicaoIdIgnorado) {
        query.andWhere('m.id <> :medicaoIdIgnorado', { medicaoIdIgnorado });
      }
      const existente = await query.getOne();
      if (existente) {
        return {
          bloqueioGlobal: true,
          medicaoConflitante: {
            numero: existente.numero_medicao,
            periodoInicio: this.formatarDataPeriodoBR(existente.periodo_inicio),
            periodoFim: this.formatarDataPeriodoBR(existente.periodo_fim),
          },
        };
      }
      return { bloqueioGlobal: false, itensBloqueados: [] };
    }

    // Contrato com itens de cronograma: buscar quais itens têm medição aprovada no período
    const usarItens = await this.usarItensCronograma(contratoId);
    if (!usarItens) {
      // Etapas: bloqueio global como antes
      const query = this.medicaoRepository
        .createQueryBuilder('m')
        .where('m.contrato_id = :contratoId', { contratoId })
        .andWhere('m.status = :status', { status: StatusMedicao.APROVADA })
        .andWhere('m.periodo_inicio <= :fim', { fim })
        .andWhere('m.periodo_fim >= :inicio', { inicio });
      if (medicaoIdIgnorado) {
        query.andWhere('m.id <> :medicaoIdIgnorado', { medicaoIdIgnorado });
      }
      const existente = await query.getOne();
      if (existente) {
        return {
          bloqueioGlobal: true,
          medicaoConflitante: {
            numero: existente.numero_medicao,
            periodoInicio: this.formatarDataPeriodoBR(existente.periodo_inicio),
            periodoFim: this.formatarDataPeriodoBR(existente.periodo_fim),
          },
        };
      }
      return { bloqueioGlobal: false, itensBloqueados: [] };
    }

    // Buscar itens do cronograma com medição aprovada no período
    const qbItens = this.itemMedicaoItemRepository
      .createQueryBuilder('imi')
      .innerJoin(Medicao, 'm', 'm.id = imi.medicao_id')
      .innerJoin(ItemCronograma, 'ic', 'ic.id = imi.item_cronograma_id')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status = :status', { status: StatusMedicao.APROVADA })
      .andWhere('m.periodo_inicio <= :fim', { fim })
      .andWhere('m.periodo_fim >= :inicio', { inicio })
      .andWhere('ic.contrato_id = :contratoId', { contratoId })
      // Só item medido por tempo bloqueia o período. Item por quantidade pode
      // aparecer em duas medições do mesmo mês (dois eventos, duas notas).
      .andWhere('UPPER(ic.unidade_medida) IN (:...unidadesTempo)', {
        unidadesTempo: this.UNIDADES_MEDIDAS_POR_TEMPO,
      });

    if (medicaoIdIgnorado) {
      qbItens.andWhere('m.id <> :medicaoIdIgnorado', { medicaoIdIgnorado });
    }

    const itensBloqueadosRaw = await qbItens
      .select([
        'imi.item_cronograma_id AS item_cronograma_id',
        'ic.numero_item AS numero_item',
        'ic.descricao AS descricao',
        'm.numero_medicao AS medicao_numero',
        'm.periodo_inicio AS medicao_periodo_inicio',
        'm.periodo_fim AS medicao_periodo_fim',
      ])
      .getRawMany();

    const itensBloqueados = itensBloqueadosRaw.map((row) => ({
      itemCronogramaId: row.item_cronograma_id,
      numeroItem: Number(row.numero_item),
      descricao: row.descricao,
      medicaoNumero: Number(row.medicao_numero),
      medicaoPeriodoInicio: this.formatarDataPeriodoBR(row.medicao_periodo_inicio),
      medicaoPeriodoFim: this.formatarDataPeriodoBR(row.medicao_periodo_fim),
    }));

    return { bloqueioGlobal: false, itensBloqueados };
  }

  async validarPeriodoSemMedicaoAprovada(
    contratoId: string,
    periodoInicio: string | Date,
    periodoFim: string | Date,
    medicaoIdIgnorado?: string | null,
    escopo?: { itemCronogramaIds?: string[] | null },
  ): Promise<void> {
    const inicio = this.normalizarDataPeriodo(periodoInicio);
    const fim = this.normalizarDataPeriodo(periodoFim);

    if (!inicio || !fim) {
      throw new BadRequestException('Período de medição inválido');
    }
    if (inicio > fim) {
      throw new BadRequestException(
        'A data final do período não pode ser anterior à data inicial',
      );
    }

    const escopoItemInformado =
      escopo &&
      Object.prototype.hasOwnProperty.call(escopo, 'itemCronogramaIds');
    const itemCronogramaIdsInformados = escopoItemInformado
      ? this.normalizarItemCronogramaIds(escopo.itemCronogramaIds)
      : medicaoIdIgnorado
        ? await this.obterItemCronogramaIdsMedicao(medicaoIdIgnorado)
        : [];

    // A trava de período só faz sentido onde o período É a medida. Em contrato
    // por demanda (coffee break, eventos) o mesmo mês pode ter duas execuções e
    // duas notas; o que limita é o saldo de quantidade, checado à parte.
    const itemCronogramaIds = await this.filtrarItensMedidosPorTempo(
      contratoId,
      itemCronogramaIdsInformados,
    );
    if (
      itemCronogramaIdsInformados.length > 0 &&
      itemCronogramaIds.length === 0
    ) {
      return;
    }
    if (
      itemCronogramaIdsInformados.length === 0 &&
      (await this.usarItensCronograma(contratoId)) &&
      !(await this.contratoTemItemMedidoPorTempo(contratoId))
    ) {
      return;
    }

    const query = this.medicaoRepository
      .createQueryBuilder('m')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status = :status', { status: StatusMedicao.APROVADA })
      .andWhere('m.periodo_inicio <= :fim', { fim })
      .andWhere('m.periodo_fim >= :inicio', { inicio })
      .orderBy('m.periodo_inicio', 'DESC');

    if (medicaoIdIgnorado) {
      query.andWhere('m.id <> :medicaoIdIgnorado', { medicaoIdIgnorado });
    }

    if (itemCronogramaIds.length > 0) {
      query.innerJoin(
        ItemMedicaoItem,
        'imi_periodo',
        'imi_periodo.medicao_id = m.id AND imi_periodo.item_cronograma_id IN (:...itemCronogramaIds)',
        { itemCronogramaIds },
      );
    }

    const existente = await query.getOne();
    if (!existente) return;

    const escopoTexto =
      itemCronogramaIds.length > 0
        ? 'para um dos itens selecionados deste contrato'
        : 'para este contrato';
    const complemento =
      itemCronogramaIds.length > 0 ? ' para o mesmo item' : '';

    throw new BadRequestException(
      `Já existe uma medição aprovada ${escopoTexto} no período ` +
        `${this.formatarDataPeriodoBR(existente.periodo_inicio)} a ${this.formatarDataPeriodoBR(existente.periodo_fim)} ` +
        `(medição #${existente.numero_medicao}). Não é possível criar ou atualizar outra medição com período sobreposto${complemento}.`,
    );
  }

  async atualizarQuantidadeMedidaMigracao(
    contratoId: string,
    itemId: string,
    quantidadeMedida: number,
    valorMigracaoReais?: number | null,
    mesesSemServico?: number | null,
  ): Promise<ItemCronograma> {
    const item = await this.itemCronogramaRepository.findOne({
      where: { id: itemId, contrato_id: contratoId },
    });
    if (!item) throw new NotFoundException('Item do cronograma não encontrado');

    const qtd = Number(quantidadeMedida) || 0;
    // Total contratado = quantidade × nº de execuções/meses (itens recorrentes)
    const quantidadeTotal =
      (Number(item.quantidade) || 0) * (Number(item.quantidade_meses) || 1);
    if (qtd < 0)
      throw new BadRequestException('Quantidade medida não pode ser negativa');
    if (qtd > quantidadeTotal + 0.0001) {
      throw new BadRequestException(
        `Quantidade medida (${qtd.toFixed(2)}) não pode exceder a quantidade total do item (${quantidadeTotal.toFixed(2)})`,
      );
    }

    const valorMigracaoValido =
      valorMigracaoReais != null && Number.isFinite(Number(valorMigracaoReais))
        ? truncarMoedaReais2Casas(Number(valorMigracaoReais))
        : null;
    item.quantidade_medida = qtd;
    if (item.unidade_medida === 'MENSAL') {
      item.valor_migracao_reais = valorMigracaoValido;
    } else if (valorMigracaoReais !== undefined) {
      // Item não mensal: a tela não informa migração em R$, então só muda
      // quando vier no corpo — salvar o item não apaga a migração declarada
      item.valor_migracao_reais = valorMigracaoValido;
    }

    if (mesesSemServico !== undefined) {
      const semServico = Number(mesesSemServico) || 0;
      if (semServico < 0) {
        throw new BadRequestException('Meses sem serviço não pode ser negativo');
      }
      if (qtd + semServico > quantidadeTotal + 0.0001) {
        throw new BadRequestException(
          `Quantidade já utilizada (${qtd.toFixed(2)}) + meses sem serviço (${semServico.toFixed(2)}) passam da quantidade total do item (${quantidadeTotal.toFixed(2)})`,
        );
      }
      item.meses_sem_servico = semServico > 0 ? semServico : null;
    }
    return this.itemCronogramaRepository.save(item);
  }

  // ============================================================================
  // MEDIÇÕES — Criação (pelo fornecedor ou fiscal)
  // ============================================================================

  /**
   * Cria uma medição. Pode ser chamado pelo fornecedor (via portal) ou pelo fiscal (órgão).
   * A medição é criada com status RASCUNHO.
   */
  /**
   * % físico da medição dentro do limite do campo NUMERIC(5,2).
   * Em contratos de publicidade (itens nascem por OS, tabela de referência)
   * a soma por item explode — o % correto é sobre o teto (valor_global).
   */
  private normalizarPercentualFisico(
    contrato: Contrato,
    percentualCalculado: number,
    valorMedido: number,
  ): number {
    let percentual = percentualCalculado;
    if ((contrato as any).tabela_referencia_id) {
      const teto = Number(contrato.valor_global) || 0;
      percentual = teto > 0 ? (valorMedido / teto) * 100 : 0;
    }
    if (!Number.isFinite(percentual) || percentual < 0) return 0;
    return Math.min(999.99, Math.round(percentual * 100) / 100);
  }

  async criarMedicao(
    contratoId: string,
    dados: {
      periodo_inicio: string;
      periodo_fim: string;
      competencia?: string;
      valor_medido?: number;
      fornecedor_id?: string;
      fornecedor_nome?: string;
      fornecedor_observacoes?: string;
      nota_fiscal_numero?: string;
      nota_fiscal_valor?: number;
      nota_fiscal_data?: string;
      fiscal_id?: string;
      fiscal_nome?: string;
      observacoes?: string;
      usuario_cadastro_id?: string;
      usuario_cadastro_nome?: string;
      /** OS específica escolhida para esta medição (medição por OS — publicidade) */
      requisicao_id?: string;
      itens?: Array<
        | {
            etapa_id: string;
            percentual_executado_atual?: number;
            valor_executado_atual?: number;
          }
        | { item_cronograma_id: string; quantidade_medida: number }
      >;
    },
    opcoes?: { skipOSCheck?: boolean },
  ): Promise<Medicao> {
    if (!dados.periodo_inicio || !dados.periodo_fim) {
      throw new BadRequestException('Período de início e fim são obrigatórios');
    }

    // Sanitizar campos opcionais: strings vazias viram undefined para evitar erro em colunas date/numeric
    if (
      dados.nota_fiscal_data !== undefined &&
      dados.nota_fiscal_data.toString().trim() === ''
    ) {
      dados.nota_fiscal_data = undefined;
    }
    if (
      dados.nota_fiscal_numero !== undefined &&
      dados.nota_fiscal_numero.toString().trim() === ''
    ) {
      dados.nota_fiscal_numero = undefined;
    }
    if (
      dados.nota_fiscal_valor !== undefined &&
      dados.nota_fiscal_valor !== null
    ) {
      const nfVal = Number(dados.nota_fiscal_valor);
      dados.nota_fiscal_valor = isNaN(nfVal) ? undefined : nfVal;
    }

    const contrato = await this.validarContratoMedicao(contratoId, {
      periodoFim: dados.periodo_fim,
    });
    const servicoContinuado = this.isServicoContinuado(contrato);
    const usaItensCronogramaContrato =
      !servicoContinuado && (await this.usarItensCronograma(contratoId));

    // Validar que período da medição não ultrapassa a data de vigência fim do contrato
    if (contrato.data_vigencia_fim) {
      const dataFimPeriodo = new Date(dados.periodo_fim);
      const dataVigenciaFim = new Date(contrato.data_vigencia_fim);
      if (dataFimPeriodo > dataVigenciaFim) {
        // Formatador de data no padrão brasileiro
        const formatarDataBR = (dataStr: string | Date) => {
          const data =
            typeof dataStr === 'string' ? new Date(dataStr) : dataStr;
          return data.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
        };
        throw new BadRequestException(
          `O período de medição não pode ultrapassar a data de vigência do contrato. ` +
            `Período informado: ${formatarDataBR(dados.periodo_fim)}, Vigência do contrato: ${formatarDataBR(contrato.data_vigencia_fim)}`,
        );
      }
    }

    if (!usaItensCronogramaContrato) {
      await this.validarPeriodoSemMedicaoAprovada(
        contratoId,
        dados.periodo_inicio,
        dados.periodo_fim,
      );
    }

    let osVinculada: OrdemServicoContrato | null = null;
    const fluxoOs = await this.getFluxoOsEfetivo(contratoId);

    if (!servicoContinuado) {
      if (
        !dados.itens ||
        !Array.isArray(dados.itens) ||
        dados.itens.length === 0
      ) {
        throw new BadRequestException('Informe pelo menos um item de medição');
      }
    }

    // Verificar OS autorizada (para todos os tipos de contrato, a menos que skipOSCheck)
    if (!opcoes?.skipOSCheck) {
      // Medição por OS: fornecedor escolhe a OS autorizada que está medindo
      if (dados.requisicao_id && fluxoOs === 'REQUISICAO') {
        const reqEscolhida = await this.requisicaoRepository.findOne({
          where: {
            id: dados.requisicao_id,
            contrato_id: contratoId,
            tipo: TipoRequisicao.ORDEM_SERVICO,
          },
        });
        if (!reqEscolhida) {
          throw new BadRequestException(
            'Ordem de Serviço informada não encontrada neste contrato',
          );
        }
        const st = String(reqEscolhida.status);
        if (
          st !== String(StatusRequisicao.AUTORIZADA) &&
          st !== String(StatusRequisicao.ORDEM_GERADA)
        ) {
          throw new BadRequestException(
            `A OS ${reqEscolhida.numero} ainda não está autorizada — apenas OS autorizadas podem ser medidas`,
          );
        }
        // OS por demanda (parcial) aceita UMA medição; só a ORDEM_GLOBAL
        // (liberação geral) cobre várias medições.
        if (String(reqEscolhida.modo_os || '') !== 'ORDEM_GLOBAL') {
          const medicaoExistente = await this.medicaoRepository.findOne({
            where: {
              requisicao_id: reqEscolhida.id,
              status: Not(StatusMedicao.REJEITADA),
            } as any,
            select: ['id', 'numero_medicao', 'status'] as any,
          });
          if (medicaoExistente) {
            throw new BadRequestException(
              `A OS ${reqEscolhida.numero} já está vinculada à medição #${medicaoExistente.numero_medicao} ` +
                `(${medicaoExistente.status}). OS por demanda aceita apenas uma medição — ` +
                `solicite uma nova OS ao órgão para medir outra execução.`,
            );
          }
        }
        osVinculada = this.normalizarOSRequisicao(reqEscolhida);
      } else {
        osVinculada = await this.getOSAtiva(contratoId);
      }
      if (!osVinculada) {
        // Diz ao fornecedor se a OS já existe e só falta o órgão autorizar
        const pendentes = await this.requisicaoRepository.find({
          where: {
            contrato_id: contratoId,
            tipo: TipoRequisicao.ORDEM_SERVICO,
            status: In([
              StatusRequisicao.AGUARDANDO_AUTORIZACAO,
              StatusRequisicao.RASCUNHO,
            ]),
          } as any,
          select: ['numero', 'status'] as any,
          order: { created_at: 'DESC' } as any,
          take: 3,
        });
        throw new BadRequestException(
          mensagemSemOsAutorizada(
            pendentes.map((p) => ({ numero: p.numero, status: String(p.status) })),
          ),
        );
      }

      const statusAtual = String(osVinculada.status);
      if (
        statusAtual === StatusOrdemServico.AUTORIZADA ||
        statusAtual === 'AUTORIZADA'
      ) {
        if (fluxoOs === 'REQUISICAO') {
          await this.requisicaoRepository.update(osVinculada.id, {
            status: StatusRequisicao.ORDEM_GERADA,
          });
          this.logger.log(
            `Requisição OS ${osVinculada.numero_os} atualizada para ORDEM_GERADA ao criar medição`,
          );
        } else {
          osVinculada.status = StatusOrdemServico.EM_EXECUCAO;
          await this.ordemServicoRepository.save(osVinculada);
          this.logger.log(
            `OS ${osVinculada.numero_os} movida para EM_EXECUCAO ao criar medição`,
          );
        }
      }
    }

    // Gerar número da medição
    const ultimaMedicao = await this.medicaoRepository.findOne({
      where: { contrato_id: contratoId },
      order: { numero_medicao: 'DESC' },
    });
    const numeroMedicao = ultimaMedicao ? ultimaMedicao.numero_medicao + 1 : 1;

    // Calcular valor acumulado anterior (soma das medições aprovadas)
    const medicoesAprovadas = await this.medicaoRepository.find({
      where: { contrato_id: contratoId, status: StatusMedicao.APROVADA },
    });
    const dataCorteCiclo = this.obterDataCorteCicloAtual(
      contrato,
      dados.periodo_inicio,
    );
    const medicoesAprovadasDoCiclo = this.filtrarMedicoesPorCiclo(
      medicoesAprovadas,
      dataCorteCiclo,
    );
    const valorAcumuladoAnterior = medicoesAprovadasDoCiclo.reduce(
      (sum, m) => sum + Number(m.valor_medido),
      0,
    );
    const percentualAcumuladoAnterior = medicoesAprovadasDoCiclo.reduce(
      (sum, m) => sum + Number(m.percentual_fisico_medido),
      0,
    );

    let valorMedido = 0;
    let percentualFisicoMedido = 0;
    const itensParaSalvar: Partial<ItemMedicao>[] = [];
    const itensItemParaSalvar: Array<{
      item_cronograma_id: string;
      quantidade_medida: number;
      valor_medido: number;
    }> = [];

    if (servicoContinuado) {
      // Fluxo simplificado: valor direto informado pelo usuário
      valorMedido = Number(dados.valor_medido) || 0;
      if (valorMedido <= 0) {
        throw new BadRequestException('Informe o valor medido');
      }

      // Validar saldo
      const dataRenovacao = contrato.data_renovacao_ciclo
        ? new Date(contrato.data_renovacao_ciclo)
        : null;
      let valorContrato =
        Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
      let valorExecAnterior = Number(contrato.valor_executado_anterior) || 0;

      // Se há renovação de ciclo, usar valor_ciclo como base e ignorar exec_anterior
      if (dataRenovacao) {
        const termosCiclo = await this.termoAditivoRepository.find({
          where: { contrato_id: contratoId, renovacao_ciclo: true },
          order: { sequencial: 'DESC' },
        });
        const termoCicloAtivo = termosCiclo.find(
          (t) => t.status !== 'CANCELADO',
        );
        if (termoCicloAtivo) {
          const valorCiclo =
            Number(termoCicloAtivo.valor_ciclo) ||
            Number(termoCicloAtivo.valor_acrescimo) ||
            null;
          if (valorCiclo) valorContrato = valorCiclo;
        }
        valorExecAnterior = 0;
      }

      const valorComprometido = dataRenovacao
        ? await this.somarValorMedicoesComprometidasCiclo(
            contratoId,
            dataRenovacao,
          )
        : await this.somarValorMedicoesComprometidas(contratoId);
      const saldoDisponivel =
        valorContrato - valorExecAnterior - valorComprometido;
      if (valorMedido > saldoDisponivel + 0.01) {
        throw new BadRequestException(
          `O valor da medição (R$ ${valorMedido.toFixed(2)}) excede o saldo disponível do contrato (R$ ${saldoDisponivel.toFixed(2)}). ` +
            `Valor do contrato: R$ ${valorContrato.toFixed(2)}, já comprometido: R$ ${valorComprometido.toFixed(2)}${valorExecAnterior > 0 ? `, ajuste migração: R$ ${valorExecAnterior.toFixed(2)}` : ''}.`,
        );
      }

      // Calcular percentual proporcional ao valor global
      const valorGlobal = valorContrato || 1;
      percentualFisicoMedido = (valorMedido / valorGlobal) * 100;
    } else if (usaItensCronogramaContrato) {
      // Fluxo por itens do cronograma (quantidade medida)
      const itensPayload = (dados.itens || []) as Array<{
        item_cronograma_id?: string;
        quantidade_medida?: number;
      }>;
      const itensComItemCronograma = itensPayload.filter(
        (i) => i.item_cronograma_id,
      );

      if (itensComItemCronograma.length === 0) {
        throw new BadRequestException(
          'Informe pelo menos um item com quantidade medida',
        );
      }

      await this.validarPeriodoSemMedicaoAprovada(
        contratoId,
        dados.periodo_inicio,
        dados.periodo_fim,
        null,
        {
          itemCronogramaIds:
            this.extrairItemCronogramaIdsPayload(itensComItemCronograma),
        },
      );

      const quantidadeEmTransitoPorItem =
        await this.calcularQuantidadeComprometidaPorItem(
          contratoId,
          undefined,
          dataCorteCiclo,
        );
      const quantidadeAprovadaCicloPorItem = dataCorteCiclo
        ? await this.calcularQuantidadeAprovadaPorItem(
            contratoId,
            dataCorteCiclo,
          )
        : null;

      const unidadesAtivas: string[] = []; // para validar homogeneidade no final

      for (const item of itensComItemCronograma) {
        const itemCron = await this.itemCronogramaRepository.findOne({
          where: { id: item.item_cronograma_id! },
        });
        if (!itemCron)
          throw new NotFoundException(
            `Item do cronograma ${item.item_cronograma_id} não encontrado`,
          );

        const qtdMedida = Number(item.quantidade_medida) || 0;
        if (qtdMedida <= 0) continue;

        unidadesAtivas.push(itemCron.unidade_medida);

        // Total contratado = quantidade × nº de execuções/meses (itens recorrentes,
        // ex.: limpeza TRIMESTRAL 4×: cada execução mede a quantidade cheia).
        const quantidadeTotal =
          Number(itemCron.quantidade) * (Number(itemCron.quantidade_meses) || 1);
        const quantidadeAprovada = quantidadeAprovadaCicloPorItem
          ? quantidadeAprovadaCicloPorItem.get(itemCron.id) || 0
          : Number(itemCron.quantidade_medida) || 0;
        const quantidadeEmTransito =
          quantidadeEmTransitoPorItem.get(item.item_cronograma_id!) || 0;
        const saldoDisponivel =
          quantidadeTotal - quantidadeAprovada - quantidadeEmTransito;

        // Item "unidades por mês": no máximo a cota do período (20 × 1 mês).
        // Sem isso o veículo não entregue em setembro seria "recuperado" em outubro.
        if (ehItemRecorrenteMensal(itemCron)) {
          const cota = cotaDaMedicao(
            Number(itemCron.quantidade) || 0,
            mesesDoPeriodo(dados.periodo_inicio, dados.periodo_fim),
          );
          if (qtdMedida > cota + 0.0001) {
            throw new BadRequestException(
              `Item "${itemCron.descricao}": quantidade medida (${qtdMedida}) excede a cota do período (${cota.toFixed(2)} ${itemCron.unidade_medida}). ` +
                `O que não foi entregue em mês anterior não pode ser medido depois.`,
            );
          }
        }
        if (qtdMedida > saldoDisponivel + 0.0001) {
          throw new BadRequestException(
            `Item "${itemCron.descricao}": quantidade medida (${qtdMedida}) excede o saldo disponível (${saldoDisponivel.toFixed(2)}). ` +
              `Total: ${quantidadeTotal}, já aprovado: ${quantidadeAprovada}, em análise: ${quantidadeEmTransito}.`,
          );
        }

        // Para itens MENSAL com proporcional: o frontend pode enviar valor_medido_override
        // calculado via aritmética inteira (dias × vu_centavos / 30), mais preciso que qtd × vu.
        const overrideRaw = Number((item as any).valor_medido_override);
        const valorItem = this.calcularValorItemCronogramaMedicao(
          contrato,
          itemCron,
          qtdMedida,
          overrideRaw,
        );
        valorMedido += valorItem;

        const valorTotalItem = Number(itemCron.valor_total) || 1;
        const percentualItem = (valorItem / valorTotalItem) * 100;
        percentualFisicoMedido += percentualItem;

        itensItemParaSalvar.push({
          item_cronograma_id: item.item_cronograma_id!,
          quantidade_medida: qtdMedida,
          valor_medido: valorItem,
        });
      }

      if (valorMedido <= 0) {
        throw new BadRequestException(
          'A medição deve ter pelo menos um item com quantidade > 0',
        );
      }

      // Validar que não há mistura de itens mensais com itens por quantidade
      const temMensal = unidadesAtivas.some((u) => u === 'MENSAL');
      const temQuantidade = unidadesAtivas.some((u) => u !== 'MENSAL');
      if (temMensal && temQuantidade) {
        throw new BadRequestException(
          'Não é possível misturar itens mensais com itens medidos por quantidade na mesma medição. ' +
            'Crie uma medição separada para os itens de cada tipo.',
        );
      }
    } else {
      // Fluxo completo com etapas (obras/engenharia)
      const percentuaisEmTransito =
        await this.calcularPercentualComprometidoPorEtapa(contratoId);
      const valoresEmTransito =
        await this.calcularValorComprometidoPorEtapa(contratoId);
      const itensEtapaComprometidos =
        await this.calcularItensEtapaMedidosComprometidos(
          contratoId,
          undefined,
          dataCorteCiclo,
        );

      for (const item of dados.itens || []) {
        const itemEtapa = item as {
          etapa_id: string;
          percentual_executado_atual?: number;
          valor_executado_atual?: number;
          itens_etapa_medidos?: string[];
        };
        const etapa = await this.etapaRepository.findOne({
          where: { id: itemEtapa.etapa_id },
        });
        if (!etapa)
          throw new NotFoundException(
            `Etapa ${itemEtapa.etapa_id} não encontrada`,
          );

        const idsItensJaMedidos =
          itensEtapaComprometidos.get(itemEtapa.etapa_id) || new Set<string>();
        const idsRepetidos = (itemEtapa.itens_etapa_medidos || []).filter(
          (id) => idsItensJaMedidos.has(id),
        );
        if (idsRepetidos.length > 0) {
          throw new BadRequestException(
            `Etapa "${etapa.descricao}": ha subitens ja medidos nesta etapa. Atualize a selecao e tente novamente.`,
          );
        }

        const valorExecutadoAtual = Number(itemEtapa.valor_executado_atual || 0);
        let percentualExecAtual = itemEtapa.percentual_executado_atual || 0;
        if (
          valorExecutadoAtual > 0 &&
          Number(etapa.valor_previsto) > 0
        ) {
          percentualExecAtual =
            (valorExecutadoAtual / Number(etapa.valor_previsto)) *
            100;
        }

        if (percentualExecAtual <= 0) continue;

        const valorItem =
          valorExecutadoAtual > 0
            ? valorExecutadoAtual
            : (percentualExecAtual / 100) * Number(etapa.valor_previsto);
        const percentualAprovado = Number(etapa.percentual_executado);
        const percentualEmTransito =
          percentuaisEmTransito.get(itemEtapa.etapa_id) || 0;
        const valorAprovado = Number(etapa.valor_executado) || 0;
        const valorEmTransito =
          valoresEmTransito.get(itemEtapa.etapa_id) || 0;
        const valorDisponivel =
          Number(etapa.valor_previsto) - valorAprovado - valorEmTransito;
        const percentualAcumuladoComNovo =
          percentualAprovado + percentualEmTransito + percentualExecAtual;

        if (valorItem > valorDisponivel + 0.01) {
          throw new BadRequestException(
            `Etapa "${etapa.descricao}": valor medido (R$ ${valorItem.toFixed(2)}) excede o saldo disponivel da etapa (R$ ${valorDisponivel.toFixed(2)}).`,
          );
        }

        if (percentualAcumuladoComNovo > 100.01) {
          throw new BadRequestException(
            `Etapa "${etapa.descricao}": percentual acumulado (${percentualAcumuladoComNovo.toFixed(1)}%) excede 100%. ` +
              `Aprovado: ${percentualAprovado.toFixed(1)}%, em análise: ${percentualEmTransito.toFixed(1)}%, ` +
              `novo: ${percentualExecAtual.toFixed(1)}%.`,
          );
        }

        valorMedido += valorItem;
        percentualFisicoMedido +=
          (percentualExecAtual / 100) * Number(etapa.percentual_fisico);

        itensParaSalvar.push({
          etapa_id: itemEtapa.etapa_id,
          percentual_executado_anterior: percentualAprovado,
          percentual_executado_atual: percentualExecAtual,
          percentual_executado_acumulado:
            percentualAprovado + percentualExecAtual,
          valor_medido: valorItem,
          observacoes:
            itemEtapa.itens_etapa_medidos?.length
              ? JSON.stringify({
                  itens_etapa_medidos: itemEtapa.itens_etapa_medidos,
                })
              : undefined,
        });
      }

      if (valorMedido <= 0) {
        throw new BadRequestException(
          'A medição deve ter pelo menos um item com valor > 0',
        );
      }
    }

    percentualFisicoMedido = this.normalizarPercentualFisico(
      contrato,
      percentualFisicoMedido,
      valorMedido,
    );
    const medicao = this.medicaoRepository.create({
      contrato_id: contratoId,
      ordem_servico_id:
        fluxoOs === 'REQUISICAO' ? null : osVinculada?.id || null,
      requisicao_id: fluxoOs === 'REQUISICAO' ? osVinculada?.id || null : null,
      numero_medicao: numeroMedicao,
      periodo_inicio: dados.periodo_inicio,
      periodo_fim: dados.periodo_fim,
      competencia: dados.competencia || null,
      valor_medido: valorMedido,
      valor_acumulado_anterior: valorAcumuladoAnterior,
      valor_acumulado_atual: valorAcumuladoAnterior + valorMedido,
      percentual_fisico_medido: percentualFisicoMedido,
      percentual_fisico_acumulado: Math.min(
        999.99,
        percentualAcumuladoAnterior + percentualFisicoMedido,
      ),
      fornecedor_id: dados.fornecedor_id,
      fornecedor_nome: dados.fornecedor_nome,
      fornecedor_observacoes: dados.fornecedor_observacoes,
      nota_fiscal_numero: dados.nota_fiscal_numero || null,
      nota_fiscal_valor: dados.nota_fiscal_valor || null,
      nota_fiscal_data: dados.nota_fiscal_data || null,
      fiscal_id: dados.fiscal_id,
      fiscal_nome: dados.fiscal_nome,
      observacoes: dados.observacoes,
      usuario_cadastro_id: dados.usuario_cadastro_id,
      usuario_cadastro_nome: dados.usuario_cadastro_nome,
      status: StatusMedicao.RASCUNHO,
    } as any);

    const medicaoSalva = (await this.medicaoRepository.save(
      medicao,
    )) as unknown as Medicao;


    // Salvar itens da medição (obras/etapas)
    for (const item of itensParaSalvar) {
      const itemMedicao = this.itemMedicaoRepository.create({
        ...item,
        medicao_id: medicaoSalva.id,
      } as any);
      await this.itemMedicaoRepository.save(itemMedicao);
    }

    // Salvar itens da medição (item_cronograma)
    for (const item of itensItemParaSalvar) {
      const itemMedicaoItem = this.itemMedicaoItemRepository.create({
        medicao_id: medicaoSalva.id,
        item_cronograma_id: item.item_cronograma_id,
        quantidade_medida: item.quantidade_medida,
        valor_medido: item.valor_medido,
      } as any);
      await this.itemMedicaoItemRepository.save(itemMedicaoItem);
    }

    try {
      const execucaoFinanceira =
        await this.calcularExecucaoFinanceiraFornecedor(
          contratoId,
          medicaoSalva.id,
        );
      if (execucaoFinanceira) {
        await this.medicaoRepository.update(medicaoSalva.id, {
          execucao_fiscal: execucaoFinanceira.execucao_fiscal,
          execucao_financeira:
            this.montarSnapshotExecucaoFinanceira(execucaoFinanceira),
        });
        this.logger.log(
          `Execucao fiscal/financeira calculada e salva para medicao ${medicaoSalva.id}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Erro ao calcular execucao fiscal/financeira para medicao ${medicaoSalva.id}: ${error.message}`,
      );
    }

    return this.buscarMedicaoCompleta(medicaoSalva.id);
  }

  async atualizarRascunhoAssistido(
    medicaoId: string,
    dados: {
      periodo_inicio: string;
      periodo_fim: string;
      competencia?: string;
      valor_medido?: number;
      fornecedor_id?: string;
      fornecedor_nome?: string;
      fornecedor_observacoes?: string;
      nota_fiscal_numero?: string;
      nota_fiscal_valor?: number;
      nota_fiscal_data?: string;
      observacoes?: string;
      itens?: Array<
        | {
            etapa_id: string;
            percentual_executado_atual?: number;
            valor_executado_atual?: number;
          }
        | { item_cronograma_id: string; quantidade_medida: number }
      >;
    },
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if (
      medicao.status !== StatusMedicao.RASCUNHO &&
      medicao.status !== StatusMedicao.DEVOLVIDA
    ) {
      throw new BadRequestException(
        'Apenas medições em rascunho ou devolvidas podem ser atualizadas pelo chat',
      );
    }

    const contrato = await this.validarContratoMedicao(medicao.contrato_id, {
      periodoFim: (dados as any)?.periodo_fim ?? medicao.periodo_fim,
    });
    const servicoContinuado = this.isServicoContinuado(contrato);
    const usaItensCronogramaContrato =
      !servicoContinuado &&
      (await this.usarItensCronograma(medicao.contrato_id));

    if (!dados.periodo_inicio || !dados.periodo_fim) {
      throw new BadRequestException('Período de início e fim são obrigatórios');
    }

    if (
      dados.nota_fiscal_data !== undefined &&
      dados.nota_fiscal_data?.toString().trim() === ''
    ) {
      dados.nota_fiscal_data = undefined;
    }
    if (
      dados.nota_fiscal_numero !== undefined &&
      dados.nota_fiscal_numero?.toString().trim() === ''
    ) {
      dados.nota_fiscal_numero = undefined;
    }
    if (
      dados.nota_fiscal_valor !== undefined &&
      dados.nota_fiscal_valor !== null
    ) {
      const nfVal = Number(dados.nota_fiscal_valor);
      dados.nota_fiscal_valor = isNaN(nfVal) ? undefined : nfVal;
    }

    if (contrato.data_vigencia_fim) {
      const dataFimPeriodo = new Date(dados.periodo_fim);
      const dataVigenciaFim = new Date(contrato.data_vigencia_fim);
      if (dataFimPeriodo > dataVigenciaFim) {
        const formatarDataBR = (dataStr: string | Date) => {
          const data =
            typeof dataStr === 'string' ? new Date(dataStr) : dataStr;
          return data.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
        };
        throw new BadRequestException(
          `O período de medição não pode ultrapassar a data de vigência do contrato. ` +
            `Período informado: ${formatarDataBR(dados.periodo_fim)}, Vigência do contrato: ${formatarDataBR(contrato.data_vigencia_fim)}`,
        );
      }
    }

    if (!usaItensCronogramaContrato) {
      await this.validarPeriodoSemMedicaoAprovada(
        medicao.contrato_id,
        dados.periodo_inicio,
        dados.periodo_fim,
        medicao.id,
      );
    }

    const dataCorteCiclo = this.obterDataCorteCicloAtual(
      contrato,
      dados.periodo_inicio,
    );
    const medicoesAprovadas = this.filtrarMedicoesPorCiclo(
      await this.medicaoRepository.find({
        where: {
          contrato_id: medicao.contrato_id,
          status: StatusMedicao.APROVADA,
        },
      }),
      dataCorteCiclo,
    );
    const valorAcumuladoAnterior = medicoesAprovadas.reduce(
      (sum, item) => sum + Number(item.valor_medido),
      0,
    );
    const percentualAcumuladoAnterior = medicoesAprovadas.reduce(
      (sum, item) => sum + Number(item.percentual_fisico_medido),
      0,
    );

    let valorMedido = 0;
    let percentualFisicoMedido = 0;
    const itensParaSalvar: Partial<ItemMedicao>[] = [];
    const itensItemParaSalvar: Array<{
      item_cronograma_id: string;
      quantidade_medida: number;
      valor_medido: number;
    }> = [];

    if (servicoContinuado) {
      valorMedido = Number(dados.valor_medido) || 0;
      if (valorMedido <= 0) {
        throw new BadRequestException('Informe o valor medido');
      }

      const dataRenovacao = contrato.data_renovacao_ciclo
        ? new Date(contrato.data_renovacao_ciclo)
        : null;
      let valorContrato =
        Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
      let valorExecAnterior = Number(contrato.valor_executado_anterior) || 0;

      if (dataRenovacao) {
        const termosCiclo = await this.termoAditivoRepository.find({
          where: { contrato_id: medicao.contrato_id, renovacao_ciclo: true },
          order: { sequencial: 'DESC' },
        });
        const termoCicloAtivo = termosCiclo.find(
          (t) => t.status !== 'CANCELADO',
        );
        if (termoCicloAtivo) {
          const valorCiclo =
            Number(termoCicloAtivo.valor_ciclo) ||
            Number(termoCicloAtivo.valor_acrescimo) ||
            null;
          if (valorCiclo) valorContrato = valorCiclo;
        }
        valorExecAnterior = 0;
      }

      const valorComprometido = dataRenovacao
        ? await this.somarValorMedicoesComprometidasCiclo(
            medicao.contrato_id,
            dataRenovacao,
            medicao.id,
          )
        : await this.somarValorMedicoesComprometidas(
            medicao.contrato_id,
            medicao.id,
          );
      const saldoDisponivel =
        valorContrato - valorExecAnterior - valorComprometido;
      if (valorMedido > saldoDisponivel + 0.01) {
        throw new BadRequestException(
          `O valor da medição (R$ ${valorMedido.toFixed(2)}) excede o saldo disponível do contrato (R$ ${saldoDisponivel.toFixed(2)}).`,
        );
      }

      const valorGlobal = valorContrato || 1;
      percentualFisicoMedido = (valorMedido / valorGlobal) * 100;
    } else if (usaItensCronogramaContrato) {
      const itensPayload = (dados.itens || []) as Array<{
        item_cronograma_id?: string;
        quantidade_medida?: number;
        valor_medido_override?: number;
      }>;
      const itensComItemCronograma = itensPayload.filter(
        (item) => item.item_cronograma_id,
      );
      if (itensComItemCronograma.length === 0) {
        throw new BadRequestException(
          'Informe pelo menos um item com quantidade medida',
        );
      }

      await this.validarPeriodoSemMedicaoAprovada(
        medicao.contrato_id,
        dados.periodo_inicio,
        dados.periodo_fim,
        medicao.id,
        {
          itemCronogramaIds:
            this.extrairItemCronogramaIdsPayload(itensComItemCronograma),
        },
      );

      const quantidadeEmTransitoPorItem =
        await this.calcularQuantidadeComprometidaPorItem(
          medicao.contrato_id,
          medicao.id,
          dataCorteCiclo,
        );
      const quantidadeAprovadaCicloPorItem = dataCorteCiclo
        ? await this.calcularQuantidadeAprovadaPorItem(
            medicao.contrato_id,
            dataCorteCiclo,
          )
        : null;
      const unidadesAtivas: string[] = [];

      for (const item of itensComItemCronograma) {
        const itemCron = await this.itemCronogramaRepository.findOne({
          where: { id: item.item_cronograma_id! },
        });
        if (!itemCron) {
          throw new NotFoundException(
            `Item do cronograma ${item.item_cronograma_id} não encontrado`,
          );
        }

        const qtdMedida = Number(item.quantidade_medida) || 0;
        if (qtdMedida <= 0) continue;
        unidadesAtivas.push(itemCron.unidade_medida);

        // Total contratado = quantidade × nº de execuções/meses (itens recorrentes)
        const quantidadeTotal =
          Number(itemCron.quantidade) * (Number(itemCron.quantidade_meses) || 1);
        const quantidadeAprovada = quantidadeAprovadaCicloPorItem
          ? quantidadeAprovadaCicloPorItem.get(itemCron.id) || 0
          : Number(itemCron.quantidade_medida) || 0;
        const quantidadeEmTransito =
          quantidadeEmTransitoPorItem.get(item.item_cronograma_id!) || 0;
        const saldoDisponivel =
          quantidadeTotal - quantidadeAprovada - quantidadeEmTransito;

        if (ehItemRecorrenteMensal(itemCron)) {
          const cota = cotaDaMedicao(
            Number(itemCron.quantidade) || 0,
            mesesDoPeriodo(medicao.periodo_inicio, medicao.periodo_fim),
          );
          if (qtdMedida > cota + 0.0001) {
            throw new BadRequestException(
              `Item "${itemCron.descricao}": quantidade medida (${qtdMedida}) excede a cota do período (${cota.toFixed(2)} ${itemCron.unidade_medida}). ` +
                `O que não foi entregue em mês anterior não pode ser medido depois.`,
            );
          }
        }
        if (qtdMedida > saldoDisponivel + 0.0001) {
          throw new BadRequestException(
            `Item "${itemCron.descricao}": quantidade medida (${qtdMedida}) excede o saldo disponível (${saldoDisponivel.toFixed(2)}).`,
          );
        }

        const overrideRaw = Number((item as any).valor_medido_override);
        const valorItem = this.calcularValorItemCronogramaMedicao(
          contrato,
          itemCron,
          qtdMedida,
          overrideRaw,
        );

        valorMedido += valorItem;
        const valorTotalItem = Number(itemCron.valor_total) || 1;
        percentualFisicoMedido += (valorItem / valorTotalItem) * 100;

        itensItemParaSalvar.push({
          item_cronograma_id: item.item_cronograma_id!,
          quantidade_medida: qtdMedida,
          valor_medido: valorItem,
        });
      }

      if (valorMedido <= 0) {
        throw new BadRequestException(
          'A medição deve ter pelo menos um item com quantidade > 0',
        );
      }

      const temMensal = unidadesAtivas.some((u) => u === 'MENSAL');
      const temQuantidade = unidadesAtivas.some((u) => u !== 'MENSAL');
      if (temMensal && temQuantidade) {
        throw new BadRequestException(
          'Não é possível misturar itens mensais com itens medidos por quantidade na mesma medição.',
        );
      }
    } else {
      const percentuaisEmTransito =
        await this.calcularPercentualComprometidoPorEtapa(
          medicao.contrato_id,
          medicao.id,
        );
      const valoresEmTransito = await this.calcularValorComprometidoPorEtapa(
        medicao.contrato_id,
        medicao.id,
      );
      const itensEtapaComprometidos =
        await this.calcularItensEtapaMedidosComprometidos(
          medicao.contrato_id,
          medicao.id,
          dataCorteCiclo,
        );

      for (const item of dados.itens || []) {
        const itemEtapa = item as {
          etapa_id: string;
          percentual_executado_atual?: number;
          valor_executado_atual?: number;
          itens_etapa_medidos?: string[];
        };
        const etapa = await this.etapaRepository.findOne({
          where: { id: itemEtapa.etapa_id },
        });
        if (!etapa) {
          throw new NotFoundException(
            `Etapa ${itemEtapa.etapa_id} não encontrada`,
          );
        }

        const idsItensJaMedidos =
          itensEtapaComprometidos.get(itemEtapa.etapa_id) || new Set<string>();
        const idsRepetidos = (itemEtapa.itens_etapa_medidos || []).filter(
          (id) => idsItensJaMedidos.has(id),
        );
        if (idsRepetidos.length > 0) {
          throw new BadRequestException(
            `Etapa "${etapa.descricao}": ha subitens ja medidos nesta etapa. Atualize a selecao e tente novamente.`,
          );
        }

        const valorExecutadoAtual = Number(itemEtapa.valor_executado_atual || 0);
        let percentualExecAtual = itemEtapa.percentual_executado_atual || 0;
        if (
          valorExecutadoAtual > 0 &&
          Number(etapa.valor_previsto) > 0
        ) {
          percentualExecAtual =
            (valorExecutadoAtual / Number(etapa.valor_previsto)) *
            100;
        }
        if (percentualExecAtual <= 0) continue;

        const valorItem =
          valorExecutadoAtual > 0
            ? valorExecutadoAtual
            : (percentualExecAtual / 100) * Number(etapa.valor_previsto);
        const percentualAprovado = Number(etapa.percentual_executado);
        const percentualEmTransito =
          percentuaisEmTransito.get(itemEtapa.etapa_id) || 0;
        const valorAprovado = Number(etapa.valor_executado) || 0;
        const valorEmTransito =
          valoresEmTransito.get(itemEtapa.etapa_id) || 0;
        const valorDisponivel =
          Number(etapa.valor_previsto) - valorAprovado - valorEmTransito;
        const percentualAcumuladoComNovo =
          percentualAprovado + percentualEmTransito + percentualExecAtual;

        if (valorItem > valorDisponivel + 0.01) {
          throw new BadRequestException(
            `Etapa "${etapa.descricao}": valor medido (R$ ${valorItem.toFixed(2)}) excede o saldo disponivel da etapa (R$ ${valorDisponivel.toFixed(2)}).`,
          );
        }

        if (percentualAcumuladoComNovo > 100.01) {
          throw new BadRequestException(
            `Etapa "${etapa.descricao}": percentual acumulado (${percentualAcumuladoComNovo.toFixed(1)}%) excede 100%.`,
          );
        }

        valorMedido += valorItem;
        percentualFisicoMedido +=
          (percentualExecAtual / 100) * Number(etapa.percentual_fisico);

        itensParaSalvar.push({
          etapa_id: itemEtapa.etapa_id,
          percentual_executado_anterior: percentualAprovado,
          percentual_executado_atual: percentualExecAtual,
          percentual_executado_acumulado:
            percentualAprovado + percentualExecAtual,
          valor_medido: valorItem,
          observacoes:
            itemEtapa.itens_etapa_medidos?.length
              ? JSON.stringify({
                  itens_etapa_medidos: itemEtapa.itens_etapa_medidos,
                })
              : undefined,
        });
      }

      if (valorMedido <= 0) {
        throw new BadRequestException(
          'A medição deve ter pelo menos um item com valor > 0',
        );
      }
    }

    await this.itemMedicaoRepository.delete({ medicao_id: medicao.id });
    await this.itemMedicaoItemRepository.delete({ medicao_id: medicao.id });

    medicao.periodo_inicio = dados.periodo_inicio as any;
    medicao.periodo_fim = dados.periodo_fim as any;
    medicao.competencia = dados.competencia || null;
    medicao.valor_medido = valorMedido as any;
    medicao.valor_acumulado_anterior = valorAcumuladoAnterior as any;
    medicao.valor_acumulado_atual =
      (valorAcumuladoAnterior + valorMedido) as any;
    percentualFisicoMedido = this.normalizarPercentualFisico(
      contrato,
      percentualFisicoMedido,
      valorMedido,
    );
    medicao.percentual_fisico_medido = percentualFisicoMedido as any;
    medicao.percentual_fisico_acumulado = Math.min(
      999.99,
      percentualAcumuladoAnterior + percentualFisicoMedido,
    ) as any;
    medicao.fornecedor_id = dados.fornecedor_id || medicao.fornecedor_id;
    medicao.fornecedor_nome = dados.fornecedor_nome || medicao.fornecedor_nome;
    medicao.fornecedor_observacoes =
      dados.fornecedor_observacoes || dados.observacoes || null;
    medicao.observacoes = dados.observacoes || null;
    if (dados.nota_fiscal_numero !== undefined) {
      medicao.nota_fiscal_numero = dados.nota_fiscal_numero || null;
    }
    if (dados.nota_fiscal_valor !== undefined) {
      medicao.nota_fiscal_valor = (dados.nota_fiscal_valor as any) || null;
    }
    if (dados.nota_fiscal_data !== undefined) {
      medicao.nota_fiscal_data = (dados.nota_fiscal_data as any) || null;
    }
    medicao.boletim_pdf_url = null as any;

    const medicaoSalva = await this.medicaoRepository.save(medicao);

    try {
      const execucaoFinanceira = await this.calcularExecucaoFinanceira(
        medicao.contrato_id,
        '',
        medicaoSalva.id,
      );
      if (execucaoFinanceira) {
        await this.medicaoRepository.update(medicaoSalva.id, {
          execucao_fiscal: execucaoFinanceira.execucao_fiscal,
          execucao_financeira:
            this.montarSnapshotExecucaoFinanceira(execucaoFinanceira),
        });
      }
    } catch (error) {
      this.logger.warn(
        `Erro ao recalcular execução fiscal/financeira para medição assistida ${medicaoSalva.id}: ${error.message}`,
      );
    }

    for (const item of itensParaSalvar) {
      const itemMedicao = this.itemMedicaoRepository.create({
        ...item,
        medicao_id: medicaoSalva.id,
      } as any);
      await this.itemMedicaoRepository.save(itemMedicao);
    }

    for (const item of itensItemParaSalvar) {
      const itemMedicaoItem = this.itemMedicaoItemRepository.create({
        medicao_id: medicaoSalva.id,
        item_cronograma_id: item.item_cronograma_id,
        quantidade_medida: item.quantidade_medida,
        valor_medido: item.valor_medido,
      } as any);
      await this.itemMedicaoItemRepository.save(itemMedicaoItem);
    }

    return this.buscarMedicaoCompleta(medicaoSalva.id);
  }

  // ============================================================================
  // MEDIÇÕES — Exclusão
  // ============================================================================

  /**
   * Exclui uma medição e seus itens.
   * - RASCUNHO / DEVOLVIDA: qualquer um pode excluir (fornecedor ou órgão)
   * - APROVADA: apenas admin pode excluir (reverte saldo das etapas)
   * - Outros status: não podem ser excluídos
   */
  async excluirMedicao(
    medicaoId: string,
    solicitanteId?: string,
    opcoes?: { isAdmin?: boolean },
  ): Promise<{ message: string }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    const statusPermitidosSemAdmin = [
      StatusMedicao.RASCUNHO,
      StatusMedicao.DEVOLVIDA,
    ];
    const statusPermitidosAdmin = [
      ...statusPermitidosSemAdmin,
      StatusMedicao.APROVADA,
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.AGUARDANDO_APROVACAO,
      StatusMedicao.REJEITADA,
    ];

    const isAdmin = opcoes?.isAdmin === true;

    if (isAdmin) {
      if (!statusPermitidosAdmin.includes(medicao.status)) {
        throw new BadRequestException(
          `Não é possível excluir medição com status ${medicao.status}`,
        );
      }
    } else {
      if (!statusPermitidosSemAdmin.includes(medicao.status)) {
        throw new BadRequestException(
          `Apenas medições em Rascunho ou Devolvida podem ser excluídas. Status atual: ${medicao.status}`,
        );
      }
    }

    // Se solicitanteId informado (fornecedor), verificar se é o fornecedor do contrato
    if (
      solicitanteId &&
      medicao.contrato &&
      medicao.contrato.fornecedor_id !== solicitanteId
    ) {
      throw new ForbiddenException(
        'Você não tem permissão para excluir esta medição',
      );
    }

    // Se medição APROVADA, reverter os valores das etapas ou itens do cronograma
    if (medicao.status === StatusMedicao.APROVADA) {
      const usarItens = await this.usarItensCronograma(medicao.contrato_id);
      if (usarItens) {
        const itensItem = await this.itemMedicaoItemRepository.find({
          where: { medicao_id: medicaoId },
          relations: ['itemCronograma'],
        });
        for (const imi of itensItem) {
          const ic = imi.itemCronograma;
          if (ic) {
            ic.quantidade_medida = Math.max(
              0,
              Number(ic.quantidade_medida) - Number(imi.quantidade_medida),
            );
            await this.itemCronogramaRepository.save(ic);
          }
        }
      } else {
        const itensMedicao = await this.itemMedicaoRepository.find({
          where: { medicao_id: medicaoId },
        });

        for (const item of itensMedicao) {
          const etapa = await this.etapaRepository.findOne({
            where: { id: item.etapa_id },
          });
          if (etapa) {
            etapa.percentual_executado = Math.max(
              0,
              Number(etapa.percentual_executado) -
                Number(item.percentual_executado_atual),
            );
            etapa.valor_executado = Math.max(
              0,
              Number(etapa.valor_executado) - Number(item.valor_medido),
            );

            if (Number(etapa.percentual_executado) >= 100) {
              etapa.status = StatusEtapaCronograma.CONCLUIDA;
            } else if (Number(etapa.percentual_executado) > 0) {
              etapa.status = StatusEtapaCronograma.MEDIDA_PARCIAL;
            } else {
              etapa.status = StatusEtapaCronograma.PENDENTE;
              etapa.data_fim_real = null as any;
            }

            await this.etapaRepository.save(etapa);
          }
        }
      }

      this.logger.warn(
        `ADMIN: Medição APROVADA #${medicao.numero_medicao} excluída. ` +
          `Valor revertido: R$ ${Number(medicao.valor_medido).toFixed(2)} do contrato ${medicao.contrato_id}`,
      );
    }

    // Excluir itens da medição primeiro
    await this.itemMedicaoRepository.delete({ medicao_id: medicaoId });
    await this.itemMedicaoItemRepository.delete({ medicao_id: medicaoId });

    // Excluir a medição
    await this.medicaoRepository.remove(medicao);
    if (medicao.status === StatusMedicao.APROVADA) {
      await this.recalcularAcumuladosMedicoesAprovadas(medicao.contrato_id);
    }

    this.logger.log(
      `Medição #${medicao.numero_medicao} (${medicao.status}) excluída por ${solicitanteId || 'órgão/admin'}`,
    );
    return {
      message: `Medição #${medicao.numero_medicao} excluída com sucesso`,
    };
  }

  // ============================================================================
  // MEDIÇÕES — Submissão pelo fornecedor
  // ============================================================================

  /**
   * Fornecedor submete a medição para análise do fiscal.
   * Status: RASCUNHO → SUBMETIDA
   */
  async submeterMedicao(
    medicaoId: string,
    fornecedorId: string,
    dados?: {
      fornecedor_observacoes?: string;
      nota_fiscal_numero?: string;
      nota_fiscal_valor?: number;
      nota_fiscal_data?: string;
    },
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    // Verificar se é o fornecedor correto
    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
    });
    if (contrato && contrato.fornecedor_id !== fornecedorId) {
      throw new ForbiddenException(
        'Você não tem permissão para submeter esta medição',
      );
    }

    if (
      medicao.status !== StatusMedicao.RASCUNHO &&
      medicao.status !== StatusMedicao.DEVOLVIDA
    ) {
      throw new BadRequestException(
        'Apenas medições em rascunho ou devolvidas podem ser submetidas',
      );
    }

    await this.validarPeriodoSemMedicaoAprovada(
      medicao.contrato_id,
      medicao.periodo_inicio,
      medicao.periodo_fim,
      medicao.id,
    );

    // A discriminação das despesas tem que fechar com o valor da nota fiscal
    // (vale para o portal, o chat, o WhatsApp e a API: todos submetem por aqui).
    await this.exigirDiscriminacaoFechandoNota(medicao, dados?.nota_fiscal_valor);

    if (contrato) {
      const servicoContinuado = this.isServicoContinuado(contrato);

      // Validação por etapa (apenas para obras com etapas)
      if (!servicoContinuado) {
        const itensMedicao = await this.itemMedicaoRepository.find({
          where: { medicao_id: medicao.id },
        });
        const percentuaisEmTransito =
          await this.calcularPercentualComprometidoPorEtapa(
            medicao.contrato_id,
            medicao.id,
          );

        for (const itemMed of itensMedicao) {
          const etapa = await this.etapaRepository.findOne({
            where: { id: itemMed.etapa_id },
          });
          if (!etapa) continue;

          const percentualAprovado = Number(etapa.percentual_executado);
          const percentualEmTransito =
            percentuaisEmTransito.get(itemMed.etapa_id) || 0;
          const percentualAtual = Number(itemMed.percentual_executado_atual);
          const totalAcumulado =
            percentualAprovado + percentualEmTransito + percentualAtual;

          if (totalAcumulado > 100.01) {
            throw new BadRequestException(
              `Não é possível submeter: a etapa "${etapa.descricao}" excede 100%. ` +
                `Aprovado: ${percentualAprovado.toFixed(1)}%, em análise: ${percentualEmTransito.toFixed(1)}%, ` +
                `esta medição: ${percentualAtual.toFixed(1)}%, total: ${totalAcumulado.toFixed(1)}%.`,
            );
          }
        }
      }

      // Validação global de saldo (para todas as modalidades)
      const dataRenovacaoSub = contrato.data_renovacao_ciclo
        ? new Date(contrato.data_renovacao_ciclo)
        : null;
      let valorContratoSub =
        Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
      let valorExecAnteriorSub = Number(contrato.valor_executado_anterior) || 0;

      if (dataRenovacaoSub) {
        const termosCicloSub = await this.termoAditivoRepository.find({
          where: { contrato_id: medicao.contrato_id, renovacao_ciclo: true },
          order: { sequencial: 'DESC' },
        });
        const termoCicloAtivoSub = termosCicloSub.find(
          (t) => t.status !== 'CANCELADO',
        );
        if (termoCicloAtivoSub) {
          const vcSub =
            Number(termoCicloAtivoSub.valor_ciclo) ||
            Number(termoCicloAtivoSub.valor_acrescimo) ||
            null;
          if (vcSub) valorContratoSub = vcSub;
        }
        valorExecAnteriorSub = 0;
      }

      const valorComprometido = dataRenovacaoSub
        ? await this.somarValorMedicoesComprometidasCiclo(
            medicao.contrato_id,
            dataRenovacaoSub,
            medicao.id,
          )
        : await this.somarValorMedicoesComprometidas(
            medicao.contrato_id,
            medicao.id,
          );
      const saldoDisponivel =
        valorContratoSub - valorExecAnteriorSub - valorComprometido;
      const valorMedicao = Number(medicao.valor_medido) || 0;

      if (valorMedicao > saldoDisponivel + 0.01) {
        throw new BadRequestException(
          `Não é possível submeter: o valor desta medição (R$ ${valorMedicao.toFixed(2)}) excede o saldo disponível do contrato (R$ ${saldoDisponivel.toFixed(2)}). ` +
            `Valor do contrato: R$ ${valorContratoSub.toFixed(2)}, já comprometido (aprovadas + em análise): R$ ${valorComprometido.toFixed(2)}${valorExecAnteriorSub > 0 ? `, ajuste migração: R$ ${valorExecAnteriorSub.toFixed(2)}` : ''}.`,
        );
      }
    }

    medicao.status = StatusMedicao.SUBMETIDA;
    medicao.data_submissao = new Date() as any;
    medicao.fornecedor_id = fornecedorId;

    if (dados) {
      if (dados.fornecedor_observacoes)
        medicao.fornecedor_observacoes = dados.fornecedor_observacoes;
      if (dados.nota_fiscal_numero)
        medicao.nota_fiscal_numero = dados.nota_fiscal_numero;
      if (dados.nota_fiscal_valor)
        medicao.nota_fiscal_valor = dados.nota_fiscal_valor;
      if (dados.nota_fiscal_data)
        medicao.nota_fiscal_data = dados.nota_fiscal_data as any;
    }

    // Limpar dados de devolução anterior
    medicao.motivo_devolucao = null as any;
    medicao.data_devolucao = null as any;

    try {
      const execucaoFinanceira =
        await this.calcularExecucaoFinanceiraFornecedor(
          medicao.contrato_id,
          medicao.id,
        );
      medicao.execucao_fiscal =
        execucaoFinanceira?.execucao_fiscal || (null as any);
      medicao.execucao_financeira = execucaoFinanceira
        ? (this.montarSnapshotExecucaoFinanceira(execucaoFinanceira) as any)
        : (null as any);
    } catch (error) {
      this.logger.warn(
        `Erro ao persistir snapshot de execução da medição ${medicao.id} na submissão: ${error.message}`,
      );
    }

    await this.medicaoRepository.save(medicao);
    this.logger.log(
      `Medição #${medicao.numero_medicao} submetida pelo fornecedor ${fornecedorId}`,
    );

    // Notificar usuários do órgão (fiscal e gestores)
    this.notificarSubmissaoMedicao(medicao, contrato).catch((e) =>
      this.logger.error(
        `Erro ao enviar notificações de submissão: ${e.message}`,
      ),
    );

    return this.buscarMedicaoCompleta(medicaoId);
  }

  /**
   * Fiscal submete medição criada internamente para análise (fluxo igual ao fornecedor).
   * Status: RASCUNHO → SUBMETIDA (depois fiscal atesta → AGUARDANDO_APROVACAO)
   */
  async submeterMedicaoFiscal(
    medicaoId: string,
    fiscalId: string,
    fiscalNome: string,
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (
      medicao.status !== StatusMedicao.RASCUNHO &&
      medicao.status !== StatusMedicao.DEVOLVIDA
    ) {
      throw new BadRequestException(
        'Apenas medições em rascunho ou devolvidas podem ser submetidas',
      );
    }

    await this.validarPeriodoSemMedicaoAprovada(
      medicao.contrato_id,
      medicao.periodo_inicio,
      medicao.periodo_fim,
      medicao.id,
    );

    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
    });
    if (contrato) {
      const dataRenovacaoFiscal = contrato.data_renovacao_ciclo
        ? new Date(contrato.data_renovacao_ciclo)
        : null;
      let valorContratoFiscal =
        Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
      let valorExecAnteriorFiscal =
        Number(contrato.valor_executado_anterior) || 0;

      if (dataRenovacaoFiscal) {
        const termosCicloFiscal = await this.termoAditivoRepository.find({
          where: { contrato_id: medicao.contrato_id, renovacao_ciclo: true },
          order: { sequencial: 'DESC' },
        });
        const termoCicloAtivoFiscal = termosCicloFiscal.find(
          (t) => t.status !== 'CANCELADO',
        );
        if (termoCicloAtivoFiscal) {
          const vcf =
            Number(termoCicloAtivoFiscal.valor_ciclo) ||
            Number(termoCicloAtivoFiscal.valor_acrescimo) ||
            null;
          if (vcf) valorContratoFiscal = vcf;
        }
        valorExecAnteriorFiscal = 0;
      }

      const valorComprometido = dataRenovacaoFiscal
        ? await this.somarValorMedicoesComprometidasCiclo(
            medicao.contrato_id,
            dataRenovacaoFiscal,
            medicao.id,
          )
        : await this.somarValorMedicoesComprometidas(
            medicao.contrato_id,
            medicao.id,
          );
      const saldoDisponivel =
        valorContratoFiscal - valorExecAnteriorFiscal - valorComprometido;
      const valorMedicao = Number(medicao.valor_medido) || 0;
      if (valorMedicao > saldoDisponivel + 0.01) {
        throw new BadRequestException(
          `O valor desta medição (R$ ${valorMedicao.toFixed(2)}) excede o saldo disponível (R$ ${saldoDisponivel.toFixed(2)}).`,
        );
      }
    }

    medicao.status = StatusMedicao.SUBMETIDA;
    medicao.data_submissao = new Date() as any;
    medicao.fiscal_id = fiscalId;
    medicao.fiscal_nome = fiscalNome;
    medicao.motivo_devolucao = null as any;
    medicao.data_devolucao = null as any;

    try {
      const execucaoFinanceira =
        await this.calcularExecucaoFinanceiraFornecedor(
          medicao.contrato_id,
          medicao.id,
        );
      medicao.execucao_fiscal =
        execucaoFinanceira?.execucao_fiscal || (null as any);
      medicao.execucao_financeira = execucaoFinanceira
        ? (this.montarSnapshotExecucaoFinanceira(execucaoFinanceira) as any)
        : (null as any);
    } catch (error) {
      this.logger.warn(
        `Erro ao persistir snapshot da medição ${medicao.id}: ${error.message}`,
      );
    }

    await this.medicaoRepository.save(medicao);
    this.logger.log(
      `Medição #${medicao.numero_medicao} submetida pelo fiscal ${fiscalNome}`,
    );
    const contratoNotif =
      contrato ||
      (await this.contratoRepository.findOne({
        where: { id: medicao.contrato_id },
      }));
    if (contratoNotif) {
      this.notificarSubmissaoMedicao(medicao, contratoNotif).catch((e) =>
        this.logger.error(
          `Erro ao enviar notificações de submissão: ${e.message}`,
        ),
      );
    }
    return this.buscarMedicaoCompleta(medicaoId);
  }

  /**
   * Fornecedor atualiza os itens (percentuais/valores) de uma medição DEVOLVIDA.
   * Permite corrigir os itens pendentes de ateste antes de reenviar.
   */
  async atualizarItensMedicao(
    medicaoId: string,
    fornecedorId: string,
    dados: {
      itens: Array<{
        item_id: string;
        percentual_executado_atual?: number;
        valor_executado_atual?: number;
      }>;
    },
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    const contrato = medicao.contrato;
    if (contrato && contrato.fornecedor_id !== fornecedorId) {
      throw new ForbiddenException(
        'Você não tem permissão para editar esta medição',
      );
    }

    if (
      medicao.status !== StatusMedicao.DEVOLVIDA &&
      medicao.status !== StatusMedicao.RASCUNHO
    ) {
      throw new BadRequestException(
        'Apenas medições devolvidas ou em rascunho podem ter itens alterados',
      );
    }

    const todosItens = await this.itemMedicaoRepository.find({
      where: { medicao_id: medicaoId },
      relations: ['etapa'],
    });

    const percentuaisEmTransito =
      await this.calcularPercentualComprometidoPorEtapa(
        medicao.contrato_id,
        medicaoId,
      );

    for (const upd of dados.itens) {
      const item = todosItens.find((i) => i.id === upd.item_id);
      if (!item || !item.etapa) continue;

      const etapa = item.etapa;
      let percentualAtual = upd.percentual_executado_atual;
      if (
        percentualAtual === undefined &&
        upd.valor_executado_atual !== undefined &&
        Number(etapa.valor_previsto) > 0
      ) {
        percentualAtual =
          (upd.valor_executado_atual / Number(etapa.valor_previsto)) * 100;
      }
      if (percentualAtual === undefined) continue;

      const percentualAnterior = Number(item.percentual_executado_anterior);
      const percentualEmTransito =
        percentuaisEmTransito.get(item.etapa_id) || 0;
      const percentualAprovado = Number(etapa.percentual_executado);
      const totalComNovo =
        percentualAprovado + percentualEmTransito + percentualAtual;
      if (totalComNovo > 100.01) {
        throw new BadRequestException(
          `Etapa "${etapa.descricao}": percentual acumulado (${totalComNovo.toFixed(1)}%) excede 100%`,
        );
      }

      const percentualAcumulado = percentualAnterior + percentualAtual;
      const valorItem = (percentualAtual / 100) * Number(etapa.valor_previsto);

      item.percentual_executado_atual = percentualAtual;
      item.percentual_executado_acumulado = percentualAcumulado;
      item.valor_medido = valorItem;
      item.atestado = false;
      item.ateste_observacoes = null as any;
      item.ateste_fiscal_nome = null as any;
      item.ateste_data = null as any;
    }

    await this.itemMedicaoRepository.save(todosItens);

    let valorMedidoTotal = 0;
    let percentualFisicoTotal = 0;
    for (const item of todosItens) {
      const etapa = item.etapa;
      if (!etapa) continue;
      valorMedidoTotal += Number(item.valor_medido);
      percentualFisicoTotal +=
        (Number(item.percentual_executado_atual) / 100) *
        Number(etapa.percentual_fisico);
    }

    const percentualAnterior = Number(medicao.percentual_fisico_medido) || 0;
    medicao.valor_medido = valorMedidoTotal;
    medicao.percentual_fisico_medido = percentualFisicoTotal;
    medicao.valor_acumulado_atual =
      Number(medicao.valor_acumulado_anterior) + valorMedidoTotal;
    medicao.percentual_fisico_acumulado =
      Number(medicao.percentual_fisico_acumulado) -
      percentualAnterior +
      percentualFisicoTotal;
    await this.medicaoRepository.save(medicao);

    this.logger.log(
      `Medição #${medicao.numero_medicao} itens atualizados pelo fornecedor ${fornecedorId}`,
    );
    return this.buscarMedicaoCompleta(medicaoId);
  }

  // ============================================================================
  // MEDIÇÕES — Ateste do Fiscal (órgão)
  // ============================================================================

  /**
   * Fiscal do órgão faz o ateste técnico da medição (atalho: atesta TODOS os itens de uma vez).
   * Status: SUBMETIDA ou PARCIALMENTE_ATESTADA → AGUARDANDO_APROVACAO
   */
  async atestarMedicao(
    medicaoId: string,
    fiscalId: string,
    fiscalNome: string,
    dados?: {
      observacoes?: string;
      verificado_in_loco?: boolean;
    },
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (
      medicao.status !== StatusMedicao.SUBMETIDA &&
      medicao.status !== StatusMedicao.PARCIALMENTE_ATESTADA
    ) {
      throw new BadRequestException(
        'Apenas medições submetidas ou parcialmente atestadas podem receber ateste',
      );
    }

    await this.validarPeriodoSemMedicaoAprovada(
      medicao.contrato_id,
      medicao.periodo_inicio,
      medicao.periodo_fim,
      medicao.id,
    );

    // Atestar todos os itens da medição (etapas + itens de quantidade)
    const [itensEtapa, itensQuantidade] = await Promise.all([
      this.itemMedicaoRepository.find({ where: { medicao_id: medicaoId } }),
      this.itemMedicaoItemRepository.find({ where: { medicao_id: medicaoId } }),
    ]);

    for (const item of itensEtapa) {
      if (!item.atestado) {
        item.atestado = true;
        item.ateste_fiscal_nome = fiscalNome;
        item.ateste_data = new Date() as any;
      }
    }

    for (const item of itensQuantidade) {
      if (!item.atestado) {
        item.atestado = true;
        item.ateste_fiscal_nome = fiscalNome;
        item.ateste_data = new Date() as any;
      }
    }

    if (itensEtapa.length > 0) {
      await this.itemMedicaoRepository.save(itensEtapa);
    }
    if (itensQuantidade.length > 0) {
      await this.itemMedicaoItemRepository.save(itensQuantidade);
    }

    medicao.status = StatusMedicao.AGUARDANDO_APROVACAO;
    medicao.ateste_fiscal_id = fiscalId;
    medicao.ateste_fiscal_nome = fiscalNome;
    medicao.ateste_data = new Date() as any;
    medicao.ateste_observacoes = dados?.observacoes || (null as any);
    medicao.ateste_verificado_in_loco = dados?.verificado_in_loco || false;

    await this.medicaoRepository.save(medicao);
    const totalItens = itensEtapa.length + itensQuantidade.length;
    this.logger.log(
      `Medição #${medicao.numero_medicao} atestada (todos os itens: ${totalItens}) pelo fiscal ${fiscalNome}`,
    );

    // Notificar gestores/aprovadores que há medição aguardando aprovação
    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
    });
    if (contrato) {
      this.notificarAtesteMedicao(medicao, contrato, fiscalNome).catch((e) =>
        this.logger.error(
          `Erro ao enviar notificações de ateste: ${e.message}`,
        ),
      );
    }

    return this.buscarMedicaoCompleta(medicaoId);
  }

  /**
   * Fiscal do órgão faz o ateste PARCIAL — atesta itens específicos da medição.
   * Se todos os itens ficarem atestados → AGUARDANDO_APROVACAO
   * Se ainda faltam itens → PARCIALMENTE_ATESTADA
   */
  async atestarItensMedicao(
    medicaoId: string,
    fiscalId: string,
    fiscalNome: string,
    dados: {
      itens: Array<{ item_id: string; observacoes?: string }>;
      itens_cancelar_ateste?: string[]; // IDs dos itens cujo ateste deve ser cancelado (quando ainda não enviado para aprovação)
      observacoes_gerais?: string;
      verificado_in_loco?: boolean;
      motivo_devolucao?: string; // Quando ateste parcial: motivo para devolver ao fornecedor (obrigatório)
    },
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (
      medicao.status !== StatusMedicao.SUBMETIDA &&
      medicao.status !== StatusMedicao.PARCIALMENTE_ATESTADA
    ) {
      throw new BadRequestException(
        'Apenas medições submetidas ou parcialmente atestadas podem receber ateste',
      );
    }

    const temItensAtestar = dados.itens && dados.itens.length > 0;
    const temItensCancelar =
      dados.itens_cancelar_ateste && dados.itens_cancelar_ateste.length > 0;
    if (!temItensAtestar && !temItensCancelar) {
      throw new BadRequestException(
        'Selecione itens para atestar ou desmarque itens para cancelar o ateste',
      );
    }

    // Buscar todos os itens da medição
    const todosItens = await this.itemMedicaoRepository.find({
      where: { medicao_id: medicaoId },
    });

    // Cancelar atestes dos itens desmarcados pelo fiscal (quando ainda não enviado para aprovação)
    if (temItensCancelar) {
      for (const itemId of dados.itens_cancelar_ateste!) {
        const item = todosItens.find((i) => i.id === itemId);
        if (item && item.atestado) {
          item.atestado = false;
          item.ateste_fiscal_nome = null as any;
          item.ateste_data = null as any;
          item.ateste_observacoes = null as any;
          this.logger.log(
            `Ateste do item ${itemId} cancelado pelo fiscal ${fiscalNome}`,
          );
        }
      }
      await this.itemMedicaoRepository.save(todosItens);
    }

    // Atestar os itens selecionados
    const agora = new Date();
    for (const itemAteste of dados.itens || []) {
      const item = todosItens.find((i) => i.id === itemAteste.item_id);
      if (!item) {
        this.logger.warn(
          `Item ${itemAteste.item_id} não encontrado na medição ${medicaoId}`,
        );
        continue;
      }
      if (item.atestado) {
        continue; // Já atestado, pular
      }
      item.atestado = true;
      item.ateste_fiscal_nome = fiscalNome;
      item.ateste_data = agora as any;
      item.ateste_observacoes = itemAteste.observacoes || (null as any);
    }

    await this.itemMedicaoRepository.save(todosItens);

    // Verificar se TODOS os itens estão atestados
    const todosAtestados = todosItens.every((i) => i.atestado);

    if (todosAtestados) {
      // Ateste completo → enviar para aprovação
      medicao.status = StatusMedicao.AGUARDANDO_APROVACAO;
      medicao.ateste_fiscal_id = fiscalId;
      medicao.ateste_fiscal_nome = fiscalNome;
      medicao.ateste_data = agora as any;
      medicao.ateste_observacoes = dados.observacoes_gerais || (null as any);
      medicao.ateste_verificado_in_loco = dados.verificado_in_loco || false;
      this.logger.log(
        `Medição #${medicao.numero_medicao} totalmente atestada (${todosItens.length} itens) pelo fiscal ${fiscalNome}`,
      );
    } else {
      // Ateste parcial
      const motivoDevolucao = dados.motivo_devolucao?.trim();
      if (motivoDevolucao) {
        // Atestar itens selecionados e devolver em um único passo (agilidade do fiscal)
        medicao.status = StatusMedicao.DEVOLVIDA;
        medicao.motivo_devolucao = motivoDevolucao;
        medicao.data_devolucao = new Date() as any;
        medicao.ateste_fiscal_id = fiscalId;
        medicao.ateste_fiscal_nome = fiscalNome;
        const atestados = todosItens.filter((i) => i.atestado).length;
        this.logger.log(
          `Medição #${medicao.numero_medicao} parcialmente atestada e devolvida (${atestados}/${todosItens.length} itens) pelo fiscal ${fiscalNome}`,
        );
      } else {
        const atestados = todosItens.filter((i) => i.atestado).length;
        medicao.status =
          atestados === 0
            ? StatusMedicao.SUBMETIDA
            : StatusMedicao.PARCIALMENTE_ATESTADA;
        medicao.ateste_fiscal_id = fiscalId;
        medicao.ateste_fiscal_nome = fiscalNome;
        this.logger.log(
          `Medição #${medicao.numero_medicao} ${atestados === 0 ? 'atestes cancelados' : `parcialmente atestada (${atestados}/${todosItens.length} itens)`} pelo fiscal ${fiscalNome}`,
        );
      }
    }

    await this.medicaoRepository.save(medicao);

    // Notificações baseadas no resultado do ateste
    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
    });
    if (contrato) {
      if (todosAtestados) {
        // Notificar gestores sobre medição pronta para aprovação
        this.notificarAtesteMedicao(medicao, contrato, fiscalNome).catch((e) =>
          this.logger.error(
            `Erro ao enviar notificações de ateste completo: ${e.message}`,
          ),
        );
      } else {
        const motivoDevolucao = dados.motivo_devolucao?.trim();
        if (motivoDevolucao) {
          // Notificar fornecedor sobre devolução (itens não atestados)
          this.notificarDevolucaoMedicao(
            medicao,
            contrato,
            fiscalNome,
            motivoDevolucao,
          ).catch((e) =>
            this.logger.error(
              `Erro ao enviar notificações de devolução: ${e.message}`,
            ),
          );
        } else if (todosItens.filter((i) => i.atestado).length > 0) {
          // Notificar fornecedor sobre ateste parcial (sem devolução) — só se ainda houver itens atestados
          this.notificarAtesteParcialMedicao(
            medicao,
            contrato,
            fiscalNome,
          ).catch((e) =>
            this.logger.error(
              `Erro ao enviar notificações de ateste parcial: ${e.message}`,
            ),
          );
        }
      }
    }

    return this.buscarMedicaoCompleta(medicaoId);
  }

  /**
   * Fiscal devolve a medição ao fornecedor para correção.
   * Status: SUBMETIDA ou PARCIALMENTE_ATESTADA → DEVOLVIDA
   */
  async devolverMedicao(
    medicaoId: string,
    fiscalId: string,
    fiscalNome: string,
    motivo: string,
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (
      medicao.status !== StatusMedicao.SUBMETIDA &&
      medicao.status !== StatusMedicao.PARCIALMENTE_ATESTADA
    ) {
      throw new BadRequestException(
        'Apenas medições submetidas ou parcialmente atestadas podem ser devolvidas',
      );
    }

    if (!motivo || !motivo.trim()) {
      throw new BadRequestException('Motivo da devolução é obrigatório');
    }

    medicao.status = StatusMedicao.DEVOLVIDA;
    medicao.motivo_devolucao = motivo;
    medicao.data_devolucao = new Date() as any;
    medicao.ateste_fiscal_id = fiscalId;
    medicao.ateste_fiscal_nome = fiscalNome;

    await this.medicaoRepository.save(medicao);
    this.logger.log(
      `Medição #${medicao.numero_medicao} devolvida pelo fiscal ${fiscalNome}: ${motivo}`,
    );

    // Notificar fornecedor sobre devolução
    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
    });
    if (contrato) {
      this.notificarDevolucaoMedicao(
        medicao,
        contrato,
        fiscalNome,
        motivo,
      ).catch((e) =>
        this.logger.error(
          `Erro ao enviar notificações de devolução: ${e.message}`,
        ),
      );
    }

    return this.buscarMedicaoCompleta(medicaoId);
  }

  // ============================================================================
  // MEDIÇÕES — Envio direto para aprovação (fluxo legado / fiscal cria e envia)
  // ============================================================================

  /**
   * Fiscal envia medição diretamente para aprovação (sem passar pelo fornecedor).
   * Usado quando o fiscal cria a medição internamente.
   * Status: RASCUNHO → AGUARDANDO_APROVACAO
   */
  async enviarParaAprovacao(
    medicaoId: string,
    fiscalId: string,
    fiscalNome: string,
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (medicao.status !== StatusMedicao.RASCUNHO) {
      throw new BadRequestException(
        'Apenas medições em rascunho podem ser enviadas para aprovação',
      );
    }

    await this.validarPeriodoSemMedicaoAprovada(
      medicao.contrato_id,
      medicao.periodo_inicio,
      medicao.periodo_fim,
      medicao.id,
    );

    medicao.status = StatusMedicao.AGUARDANDO_APROVACAO;
    medicao.fiscal_id = fiscalId;
    medicao.fiscal_nome = fiscalNome;
    medicao.ateste_fiscal_id = fiscalId;
    medicao.ateste_fiscal_nome = fiscalNome;
    medicao.ateste_data = new Date() as any;
    medicao.ateste_verificado_in_loco = true;
    medicao.data_medicao = new Date() as any;

    await this.medicaoRepository.save(medicao);
    return this.buscarMedicaoCompleta(medicaoId);
  }

  // ============================================================================
  // MEDIÇÕES — Aprovação do Gestor (Central de Aprovações)
  // ============================================================================

  /**
   * Aplica no cronograma o CONSUMO DE SALDO de uma medição que passou a valer
   * como aprovada. É a única fonte da regra: usada tanto pela aprovação normal
   * (`aprovarMedicao`) quanto pelo lançamento retroativo do suporte
   * (`registrarMedicaoRetroativa`). Duplicar isso já causou saldo divergente.
   *
   * - Contrato com itens de cronograma: soma `quantidade_medida` do item com
   *   teto `quantidade × quantidade_meses` (itens recorrentes medem a quantidade
   *   cheia a cada execução — caso TOYOLEM 001/2026).
   * - Contrato com etapas: acumula percentual/valor executado e move o status.
   * - Serviço continuado: não há cronograma a consumir.
   *
   * `manager` permite rodar dentro de uma transação já aberta.
   */
  private async aplicarConsumoSaldoMedicaoAprovada(
    medicaoId: string,
    contratoId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const contratoRepo = manager
      ? manager.getRepository(Contrato)
      : this.contratoRepository;
    const itemMedicaoItemRepo = manager
      ? manager.getRepository(ItemMedicaoItem)
      : this.itemMedicaoItemRepository;
    const itemCronogramaRepo = manager
      ? manager.getRepository(ItemCronograma)
      : this.itemCronogramaRepository;
    const itemMedicaoRepo = manager
      ? manager.getRepository(ItemMedicao)
      : this.itemMedicaoRepository;
    const etapaRepo = manager
      ? manager.getRepository(EtapaCronograma)
      : this.etapaRepository;

    const contrato = await contratoRepo.findOne({ where: { id: contratoId } });
    const servicoContinuado = contrato
      ? this.isServicoContinuado(contrato)
      : false;

    // Atualizar etapas do cronograma (apenas para obras, serviços continuados não têm etapas)
    if (servicoContinuado) return;

    const usarItens = await this.usarItensCronograma(contratoId);
    if (usarItens) {
      const itensItem = await itemMedicaoItemRepo.find({
        where: { medicao_id: medicaoId },
        relations: ['itemCronograma'],
      });
      for (const imi of itensItem) {
        const ic = imi.itemCronograma;
        if (ic) {
          const qtdNova =
            Number(ic.quantidade_medida) + Number(imi.quantidade_medida);
          // Teto = quantidade × nº de execuções/meses. Usar só ic.quantidade
          // decepava itens recorrentes para UMA execução a cada aprovação,
          // engolindo inclusive migração registrada (caso TOYOLEM 001/2026:
          // 5.662,8 + 2.831,4 virava 2.831,4).
          const quantidadeTotal =
            (Number(ic.quantidade) || 0) * (Number(ic.quantidade_meses) || 1);
          if (qtdNova > quantidadeTotal + 0.0001) {
            this.logger.warn(
              `Aprovação da medição ${medicaoId}: quantidade_medida do item ${ic.numero_item} ` +
                `(${qtdNova.toFixed(4)}) excede o total contratado (${quantidadeTotal.toFixed(4)}) — aparado no teto`,
            );
          }
          ic.quantidade_medida = Math.min(qtdNova, quantidadeTotal);
          await itemCronogramaRepo.save(ic);
        }
      }
      return;
    }

    const itensMedicao = await itemMedicaoRepo.find({
      where: { medicao_id: medicaoId },
    });

    for (const item of itensMedicao) {
      const etapa = await etapaRepo.findOne({ where: { id: item.etapa_id } });
      if (etapa) {
        etapa.percentual_executado = Number(item.percentual_executado_acumulado);
        etapa.valor_executado =
          Number(etapa.valor_executado) + Number(item.valor_medido);

        if (Number(etapa.percentual_executado) >= 100) {
          etapa.status = StatusEtapaCronograma.CONCLUIDA;
          etapa.data_fim_real = new Date() as any;
        } else if (Number(etapa.percentual_executado) > 0) {
          etapa.status = StatusEtapaCronograma.MEDIDA_PARCIAL;
        }

        await etapaRepo.save(etapa);
      }
    }
  }

  async aprovarMedicao(
    medicaoId: string,
    aprovadorId: string,
    aprovadorNome: string,
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (medicao.status !== StatusMedicao.AGUARDANDO_APROVACAO) {
      throw new BadRequestException(
        'Apenas medições aguardando aprovação podem ser aprovadas',
      );
    }

    await this.validarPeriodoSemMedicaoAprovada(
      medicao.contrato_id,
      medicao.periodo_inicio,
      medicao.periodo_fim,
      medicao.id,
    );

    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
    });

    // Consumo de saldo: mesma rotina usada pelo lançamento retroativo.
    await this.aplicarConsumoSaldoMedicaoAprovada(medicaoId, medicao.contrato_id);

    if (contrato) {
      this.logger.log(
        `Medição #${medicao.numero_medicao} aprovada: R$ ${medicao.valor_medido} consumido do contrato ${contrato.numero_contrato}`,
      );
    }

    // Aprovar
    medicao.status = StatusMedicao.APROVADA;
    medicao.aprovador_id = aprovadorId;
    medicao.aprovador_nome = aprovadorNome;
    medicao.data_aprovacao = new Date() as any;

    await this.medicaoRepository.save(medicao);
    await this.recalcularAcumuladosMedicoesAprovadas(medicao.contrato_id);

    // Notificar fiscal e fornecedor sobre aprovação
    if (contrato) {
      this.notificarAprovacaoMedicao(medicao, contrato, aprovadorNome).catch(
        (e) =>
          this.logger.error(
            `Erro ao enviar notificações de aprovação: ${e.message}`,
          ),
      );
    }

    return this.buscarMedicaoCompleta(medicaoId);
  }

  async rejeitarMedicao(
    medicaoId: string,
    aprovadorId: string,
    aprovadorNome: string,
    observacao: string,
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (medicao.status !== StatusMedicao.AGUARDANDO_APROVACAO) {
      throw new BadRequestException(
        'Apenas medições aguardando aprovação podem ser rejeitadas',
      );
    }

    medicao.status = StatusMedicao.REJEITADA;
    medicao.aprovador_id = aprovadorId;
    medicao.aprovador_nome = aprovadorNome;
    medicao.data_aprovacao = new Date() as any;
    medicao.observacao_aprovador = observacao;

    await this.medicaoRepository.save(medicao);

    // Notificar fiscal e fornecedor sobre rejeição
    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
    });
    if (contrato) {
      this.notificarRejeicaoMedicao(
        medicao,
        contrato,
        aprovadorNome,
        observacao,
      ).catch((e) =>
        this.logger.error(
          `Erro ao enviar notificações de rejeição: ${e.message}`,
        ),
      );
    }

    return this.buscarMedicaoCompleta(medicaoId);
  }

  // ============================================================================
  // MEDIÇÕES — Consultas
  // ============================================================================

  async listarMedicoes(contratoId: string): Promise<Medicao[]> {
    const medicoes = await this.medicaoRepository.find({
      where: { contrato_id: contratoId },
      order: { numero_medicao: 'ASC' },
    });

    // Enriquecer cada medição com seus itens e dados das etapas
    for (const medicao of medicoes) {
      // `itens` são os itens de ETAPA (itens_medicao). Os itens de CRONOGRAMA
      // ficam em outra tabela e vão em `itens_cronograma`: sem eles, quem
      // precisa da quantidade medida por item (ex.: a OS que regulariza uma
      // medição aprovada) recebia a medição sem quantidade nenhuma.
      const itensCronograma = await this.itemMedicaoItemRepository.find({
        where: { medicao_id: medicao.id },
      });
      (medicao as any).itens_cronograma = itensCronograma.map((i) => ({
        id: i.id,
        item_cronograma_id: i.item_cronograma_id,
        quantidade_medida: Number(i.quantidade_medida || 0),
        valor_medido: Number(i.valor_medido || 0),
      }));
      const itens = await this.itemMedicaoRepository.find({
        where: { medicao_id: medicao.id },
        relations: ['etapa'],
      });
      (medicao as any).itens = itens.map((item) => ({
        ...item,
        etapa_descricao: item.etapa?.descricao || '',
        etapa_numero: item.etapa?.numero_etapa || 0,
        etapa_valor_previsto: item.etapa
          ? Number(item.etapa.valor_previsto)
          : 0,
        etapa_percentual_fisico: item.etapa
          ? Number(item.etapa.percentual_fisico)
          : 0,
      }));
    }

    return medicoes;
  }

  async buscarMedicao(medicaoId: string): Promise<Medicao> {
    return this.buscarMedicaoCompleta(medicaoId);
  }

  private getBoletinsDir(): string {
    return path.join(this.uploadDir, 'boletins');
  }

  private getBoletimPdfFilename(medicaoId: string): string {
    return `boletim_${medicaoId}.pdf`;
  }

  private getBoletimPdfPath(medicaoId: string): string {
    return path.join(
      this.getBoletinsDir(),
      this.getBoletimPdfFilename(medicaoId),
    );
  }

  private getBoletimPdfUrl(medicaoId: string): string {
    return `/api/uploads/boletins/${this.getBoletimPdfFilename(medicaoId)}`;
  }

  /**
   * URL do boletim com a versão do arquivo (`?v=<mtime>`): o PDF é regerado com
   * o MESMO nome, e navegador/CDN devolviam o antigo (19/10/2026, BRFIBRA
   * 050/2023 — discriminação corrigida e o download "não mudava"). O banco
   * guarda a URL sem versão; só a resposta da API leva o `?v`.
   */
  private urlDoBoletimComVersao(medicaoId: string, base?: string): string {
    const url = base ?? this.getBoletimPdfUrl(medicaoId);
    try {
      const st = fs.statSync(this.getBoletimPdfPath(medicaoId));
      return `${url}${url.includes('?') ? '&' : '?'}v=${Math.floor(st.mtimeMs)}`;
    } catch {
      return url;
    }
  }

  private unidadeExecucaoFiscalPdf(
    itemCronograma: Partial<ItemCronograma> | null | undefined,
    unidadePadrao: string,
  ): string {
    const unidade = String(unidadePadrao || '').toUpperCase();
    if (unidade !== 'SERVICO') return unidadePadrao;

    const observacoes = String(itemCronograma?.observacoes || '').toLowerCase();
    if (
      observacoes.includes('unidade_execucao_fiscal=m2') ||
      observacoes.includes('unidade_execucao_fiscal=m²') ||
      observacoes.includes('execução fiscal: m2') ||
      observacoes.includes('execução fiscal: m²') ||
      observacoes.includes('execucao fiscal: m2') ||
      observacoes.includes('execucao fiscal: m²')
    ) {
      return 'm²';
    }
    if (
      observacoes.includes('unidade_execucao_fiscal=litro') ||
      observacoes.includes('unidade_execucao_fiscal=l') ||
      observacoes.includes('execução fiscal: litro') ||
      observacoes.includes('execucao fiscal: litro')
    ) {
      return 'l';
    }

    return unidadePadrao;
  }

  private normalizarBoletimPdfUrl(
    pdfUrl: string | null | undefined,
    medicaoId: string,
  ): string {
    if (!pdfUrl) {
      return this.getBoletimPdfUrl(medicaoId);
    }

    if (pdfUrl.startsWith('/uploads/')) {
      return `/api${pdfUrl}`;
    }

    return pdfUrl;
  }

  private async registrarAssinaturaMedicaoSeAusente(
    medicaoId: string,
    dados: {
      orgao_id?: string;
      papel: 'FORNECEDOR' | 'FISCAL' | 'GESTOR' | 'ENGENHEIRO';
      usuario_id?: string;
      usuario_nome: string;
      usuario_cpf_cnpj: string;
      usuario_cargo?: string;
      ip_address?: string;
      user_agent?: string;
    },
  ): Promise<void> {
    const papelMap: Record<string, PapelAssinante> = {
      FORNECEDOR: PapelAssinante.FORNECEDOR,
      FISCAL: PapelAssinante.FISCAL,
      GESTOR: PapelAssinante.GESTOR,
      ENGENHEIRO: PapelAssinante.ENGENHEIRO,
    };

    const assinaturaExistente = await this.assinaturaDigitalRepository.findOne({
      where: {
        entidade_tipo: EntidadeTipo.MEDICAO,
        entidade_id: medicaoId,
        papel_assinante: papelMap[dados.papel] || PapelAssinante.FORNECEDOR,
      },
      order: { data_assinatura: 'ASC' },
    });

    if (!assinaturaExistente) {
      await this.registrarAssinaturaMedicao(medicaoId, dados);
    }
  }

  private async montarDadosPdfOficialMedicao(medicaoId: string): Promise<any> {
    const medicao = await this.buscarMedicaoCompleta(medicaoId);
    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
      relations: ['orgao'],
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');

    const fornecedor = contrato.fornecedor_id
      ? await this.fornecedorRepository.findOne({
          where: { id: contrato.fornecedor_id },
        })
      : null;

    const discriminacoes = await this.listarDiscriminacoes(medicaoId);

    return {
      orgao: contrato.orgao || null,
      contrato,
      numero_medicao: medicao.numero_medicao,
      periodo_inicio: medicao.periodo_inicio,
      periodo_fim: medicao.periodo_fim,
      valor_medido: Number(
        medicao.execucao_financeira?.totais?.no_periodo ??
          medicao.valor_medido ??
          0,
      ),
      percentual_fisico_medido: Number(medicao.percentual_fisico_medido || 0),
      execucao_financeira: medicao.execucao_financeira || null,
      discriminacoes,
      fornecedor: fornecedor
        ? {
            razao_social: fornecedor.razao_social,
            cpf_cnpj: fornecedor.cpf_cnpj,
          }
        : null,
    };
  }

  /**
   * Monta dados no formato DadosMedicaoPdf (compatível com a lib jsPDF do frontend)
   * incluindo assinaturas já registradas, para o frontend regenerar o PDF com o layout correto.
   */
  async montarDadosPdfFrontend(medicaoId: string): Promise<any> {
    const medicao = await this.buscarMedicaoCompleta(medicaoId);
    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
      relations: ['orgao'],
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');

    const fornecedor = contrato.fornecedor_id
      ? await this.fornecedorRepository.findOne({
          where: { id: contrato.fornecedor_id },
        })
      : null;

    const discriminacoes = await this.listarDiscriminacoes(medicaoId);
    const execucaoFinanceiraSnapshot = medicao.execucao_financeira as any;
    const usarSnapshotExecucao =
      medicao.status === StatusMedicao.APROVADA &&
      Array.isArray(execucaoFinanceiraSnapshot?.itens) &&
      execucaoFinanceiraSnapshot.itens.length > 0;
    const execucaoFinanceiraAtual = usarSnapshotExecucao
      ? execucaoFinanceiraSnapshot
      : await this.calcularExecucaoFinanceiraFornecedor(
          medicao.contrato_id,
          medicaoId,
        );

    const assinaturas = await this.assinaturaDigitalRepository.find({
      where: { entidade_tipo: EntidadeTipo.MEDICAO, entidade_id: medicaoId },
      order: { data_assinatura: 'ASC' },
    });
    const asFornecedor = assinaturas.find(
      (a) => a.papel_assinante === PapelAssinante.FORNECEDOR,
    );
    const asFiscal = assinaturas.find(
      (a) => a.papel_assinante === PapelAssinante.FISCAL,
    );
    const asEngenheiro = assinaturas.find(
      (a) => a.papel_assinante === PapelAssinante.ENGENHEIRO,
    );

    const fmtCodigo = (c: string) => c?.match(/.{1,4}/g)?.join('-') ?? c;

    // CREA de quem assinou como fiscal (engenheiro contratado para fiscalizar)
    const idsFiscais = assinaturas
      .filter((a) => a.papel_assinante === PapelAssinante.FISCAL && a.usuario_id)
      .map((a) => a.usuario_id as string);
    const creaPorUsuario = new Map<string, string>();
    const contratoDesignacaoPorUsuario = new Map<string, string>();
    const cargoPorUsuario = new Map<string, string>();
    // Matrícula do cadastro atual, como o cargo (carimbo do fiscal)
    const matriculaPorUsuario = new Map<string, string>();
    if (idsFiscais.length) {
      const usuariosFiscais = await this.usuarioRepository.find({
        where: { id: In(idsFiscais) },
        select: ['id', 'crea', 'contrato_designacao', 'cargo', 'matricula'] as any,
      });
      for (const u of usuariosFiscais) {
        if ((u as any).crea) creaPorUsuario.set(u.id, String((u as any).crea));
        if ((u as any).contrato_designacao) {
          contratoDesignacaoPorUsuario.set(u.id, String((u as any).contrato_designacao));
        }
        if ((u as any).cargo) cargoPorUsuario.set(u.id, String((u as any).cargo));
        if ((u as any).matricula) matriculaPorUsuario.set(u.id, String((u as any).matricula));
      }
    }
    // timestamp without time zone: o driver pg interpreta o valor do banco
    // como horário LOCAL do processo Node.js. Para obter o UTC real (valor
    // armazenado pelo PostgreSQL), desfazemos o offset local e depois
    // convertemos para BRT (UTC-3). Funciona tanto em servidor UTC quanto BRT.
    const fmtDataBR = (date: Date) => {
      const d = date instanceof Date ? date : new Date(date as any);
      // Node e Postgres rodam no MESMO fuso (TZ do compose): o Date parseado
      // já é o instante real da assinatura — basta formatar em Brasília.
      // A aritmética manual anterior assumia coluna gravada em UTC e imprimia
      // as assinaturas 3h a menos (10:54 virava 07:54).
      const s = d.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });
      const [data, hora] = s.split(' ');
      const [yyyy, mm, dd] = data.split('-');
      return `${dd}/${mm}/${yyyy}, ${hora}`;
    };

    // Itens da medição (para bloco EXECUÇÃO FISCAL / FINANCEIRA)
    // Usa o snapshot execucao_financeira salvo na submissão do fornecedor.
    // Para itens MENSAL com migração via /quantidade-migracao, o snapshot não
    // inclui ic.quantidade_medida no ate_periodo. Aplicamos Math.max igual ao frontend.
    const efItens: any[] =
      execucaoFinanceiraAtual?.itens ||
      execucaoFinanceiraSnapshot?.itens ||
      [];
    const efItemMap = new Map<string, any>();
    for (const ef of efItens) {
      if (ef.etapa_id) efItemMap.set(ef.etapa_id, ef);
    }

    // Carregar itens do cronograma para obter quantidade_medida (migração por item)
    const icMigracao = await this.itemCronogramaRepository.find({
      where: { contrato_id: contrato.id },
      order: { numero_item: 'ASC' } as any,
    });
    const icMigracaoMap = new Map<string, any>();
    for (const ic of icMigracao) {
      icMigracaoMap.set(ic.id, ic);
    }

    const etapasCronograma = await this.listarEtapas(contrato.id);
    const etapasCronogramaMap = new Map(
      etapasCronograma.map((etapa: any) => [etapa.id, etapa]),
    );
    const fmtDataIso = (data: any) => {
      if (!data) return undefined;
      if (data instanceof Date) return data.toISOString().slice(0, 10);
      return String(data).split('T')[0];
    };
    const extrairItensDetalhamentoEtapa = (texto?: string | null) => {
      if (!texto) return [];
      const linhas = String(texto)
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((linha) => linha.trim())
        .filter(Boolean);
      const indiceDetalhamento = linhas.findIndex((linha) =>
        /^detalhamento\s*:/i.test(linha),
      );
      const linhasItens =
        indiceDetalhamento >= 0 ? linhas.slice(indiceDetalhamento + 1) : linhas;

      return linhasItens
        .filter((linha) => /^[-•]/.test(linha))
        .map((linha) => linha.replace(/^[-•]\s*/, '').trim())
        .filter(Boolean);
    };
    const itensEtapaParaPdf = (itens?: any[], idsSelecionados?: string[]) =>
      Array.isArray(itens)
        ? itens
            .filter(
              (item) =>
                !idsSelecionados?.length || idsSelecionados.includes(item.id),
            )
            .sort(
              (a, b) =>
                (Number(a.numero_item) || 0) - (Number(b.numero_item) || 0),
            )
            .map((item) => ({
              numero: Number(item.numero_item || 0),
              descricao: item.descricao || '',
              unidade: item.unidade || '',
              quantidade: Number(item.quantidade || 0),
              valor_unitario: Number(item.valor_unitario || 0),
              valor_total: Number(item.valor_total || 0),
              marca: item.marca || '',
              modelo: item.modelo || '',
            }))
        : [];
    const idsItensMedidosEtapa = (observacoes?: string | null): string[] => {
      if (!observacoes) return [];
      try {
        const parsed = JSON.parse(observacoes);
        return Array.isArray(parsed?.itens_etapa_medidos)
          ? parsed.itens_etapa_medidos.filter(Boolean)
          : [];
      } catch {
        return [];
      }
    };

    const itensParaPdf = ((medicao as any).itens || [])
      .filter((i: any) => i.tipo_item === 'item_cronograma')
      .sort(
        (a: any, b: any) =>
          (Number(a.item_numero) || 0) - (Number(b.item_numero) || 0),
      )
      .map((item: any) => {
        const vlrUnitario = Number(item.item_valor_unitario || 0);
        const qtdMedida = Number(item.quantidade_medida || 0);
        const icPdf = icMigracaoMap.get(item.item_cronograma_id || '');
        const qtdTotal = icPdf
          ? quantidadeFisicaTotalContratada(icPdf)
          : Number(item.item_quantidade_total || 0);

        const efItem = efItemMap.get(item.item_cronograma_id || '');
        const ic = icMigracaoMap.get(item.item_cronograma_id || '');
        const valorNoPeriodoArmazenado = Number(item.valor_medido || 0);
        const arContrato = (contrato as any).arredondar_calculo ?? true;
        // NO PERÍODO: converte para centavos sem truncar quando arredondar_calculo=true,
        // pois o valor já foi salvo arredondado (ex.: 4164,10 não pode virar 4164,09).
        const centNo =
          Number.isFinite(valorNoPeriodoArmazenado) &&
          valorNoPeriodoArmazenado > 0
            ? arContrato
              ? Math.round(valorNoPeriodoArmazenado * 100)
              : Math.round(truncarMoedaReais2Casas(valorNoPeriodoArmazenado) * 100)
            : produtoQuantidadeValorUnitarioCentavos(qtdMedida, vlrUnitario);

        const centSnap = efItem
          ? Math.round(
              truncarMoedaReais2Casas(
                Number(efItem.ate_periodo_global ?? efItem.ate_periodo ?? 0),
              ) * 100,
            )
          : null;
        // centMigracao: caminho principal para medições não aprovadas; para medições aprovadas
        // é o fallback quando não há snapshot. Usa ic.quantidade_medida (histórico acumulado de
        // aprovações + migração) somado ao valor do período atual. Correto apenas enquanto a
        // medição não está aprovada, pois nesse estado ic.quantidade_medida ainda NÃO inclui a
        // quantidade atual (sem dupla contagem).
        const centMigracao = ic
          ? ic.unidade_medida === 'MENSAL' &&
            Number(ic.valor_migracao_reais || 0) > 0
            ? Math.round(Number(ic.valor_migracao_reais || 0) * 100) + centNo
            : produtoQuantidadeValorUnitarioCentavos(
                Number(ic.quantidade_medida || 0),
                vlrUnitario,
              ) + centNo
          : centNo;
        const centAte =
          centSnap !== null ? centSnap : Math.max(centNo, centMigracao);
        const centAcum = centAte - centNo;

        const centTotal = efItem
          ? Math.round(
              truncarMoedaReais2Casas(Number(efItem.valor_previsto || 0)) * 100,
            )
          : produtoQuantidadeValorUnitarioCentavos(qtdTotal, vlrUnitario);
        // Com snapshot (medição aprovada) usa o a_executar já calculado — senão a
        // fórmula por quantidade dupla-contava o período em itens aprovados, pois
        // ic.quantidade_medida já inclui a quantidade da própria medição.
        // Sem snapshot e não-MENSAL: usa qtd_restante×vu (evita floor(total)-floor(ate) ≠ floor(total-ate)).
        const centAExecutar = efItem
          ? Math.round(
              truncarMoedaReais2Casas(
                Number(efItem.a_executar_global ?? efItem.a_executar ?? 0),
              ) * 100,
            )
          : (item.item_unidade || '') === 'MENSAL'
            ? Math.max(0, centTotal - centAte)
            : produtoQuantidadeValorUnitarioCentavos(
                Math.max(
                  0,
                  qtdTotal - (Number(ic?.quantidade_medida ?? 0) + qtdMedida),
                ),
                vlrUnitario,
              );

        const vlrNoPeriodo = centavosParaReaisTrunc2(centNo);
        const vlrAcumAnterior = centavosParaReaisTrunc2(centAcum);
        const vlrAtePeriodo = centavosParaReaisTrunc2(centAte);
        const vlrTotal = centavosParaReaisTrunc2(centTotal);
        const vlrAExecutar = centavosParaReaisTrunc2(centAExecutar);

        // Para MENSAL com boletim_por_quantidade: cada mês = 1 unidade inteira (arredonda imprecisão de migração)
        const isMensalComFlag =
          (item.item_unidade || '') === 'MENSAL' &&
          !!(contrato as any).boletim_por_quantidade;
        const qtdAcumuladaRaw =
          efItem?.quantidade_ate_periodo != null &&
          efItem?.quantidade_no_periodo != null
            ? Number(efItem.quantidade_ate_periodo) -
              Number(efItem.quantidade_no_periodo)
            : vlrUnitario > 0
              ? vlrAcumAnterior / vlrUnitario
              : Number(item.item_quantidade_acumulada || 0);
        const qtdAcumulada = isMensalComFlag
          ? Math.round(qtdAcumuladaRaw)
          : Math.round(Number(qtdAcumuladaRaw) * 100) / 100;
        const qtdAtePeriodo =
          efItem?.quantidade_ate_periodo != null
            ? Number(efItem.quantidade_ate_periodo)
            : qtdAcumulada + qtdMedida;
        const qtdAExecutar =
          efItem?.quantidade_a_executar != null
            ? Number(efItem.quantidade_a_executar)
            : Math.max(0, qtdTotal - qtdAtePeriodo);
        // Memorial de cálculo da publicidade sob a descrição (mesmo padrão do PDF da OS)
        const memorialPublicidade =
          typeof item.item_observacoes === 'string' &&
          /^(SINAPRO|Terceiros|Mídia)/.test(item.item_observacoes.trim())
            ? item.item_observacoes.trim()
            : '';
        const base: any = {
          recorrente: efItem?.recorrente ?? undefined,
          numero: Number(item.etapa_numero || item.item_numero || 0),
          descricao:
            (item.item_descricao || item.etapa_descricao || '') +
            (memorialPublicidade ? `\n${memorialPublicidade}` : ''),
          unidade: this.unidadeExecucaoFiscalPdf(
            icPdf,
            item.item_unidade || '',
          ),
          quantidade_no_periodo: qtdMedida,
          quantidade_acumulada_aprovada: qtdAcumulada,
          quantidade_total_contrato: qtdTotal,
          valor_no_periodo: vlrNoPeriodo,
          valor_unitario: vlrUnitario,
          valor_acumulado_anterior: vlrAcumAnterior,
          valor_total_item: vlrTotal,
          /** Valor a executar já truncado (PDF / consistência com coluna A EXECUTAR) */
          valor_a_executar: vlrAExecutar,
        };
        // Execução física no PDF: até 2 casas (evita lixo de ponto flutuante na coluna fiscal)
        base.quantidade_ate_periodo = Math.round(qtdAtePeriodo * 100) / 100;
        base.quantidade_a_executar = Math.round(qtdAExecutar * 100) / 100;

        // Item fisicamente concluído: zera o resíduo financeiro de truncamento
        // (ex.: total 39.299,83 vs 2× execuções truncadas 19.649,91 → sobrava 0,01).
        // Mesmo critério do fix de etapas concluídas (resíduo ≤ 0,02).
        if (
          base.quantidade_a_executar <= 0.005 &&
          base.valor_a_executar > 0 &&
          base.valor_a_executar <= 0.02
        ) {
          base.valor_a_executar = 0;
        }

        // Aplicar overrides manuais de execução fiscal (corrigirExecucaoFiscal)
        const efOverrides: any[] =
          (medicao.execucao_fiscal as any)?.item_overrides || [];
        const override = efOverrides.find(
          (o: any) => o.item_cronograma_id === (item.item_cronograma_id || ''),
        );
        if (override) {
          if (override.no_periodo != null)
            base.quantidade_no_periodo = Number(override.no_periodo);
          if (override.ate_periodo != null)
            base.quantidade_ate_periodo = Number(override.ate_periodo);
          if (override.a_executar != null)
            base.quantidade_a_executar = Number(override.a_executar);
          if (override.descricao) base.descricao = String(override.descricao);
          if (override.unidade) base.unidade = String(override.unidade);
          // Aplicar overrides financeiros manuais (fin_*): sobrescrevem os valores calculados
          if (override.fin_no_periodo != null) {
            base.valor_no_periodo = Number(override.fin_no_periodo);
          }
          if (override.fin_ate_periodo != null) {
            const finNo =
              override.fin_no_periodo != null
                ? Number(override.fin_no_periodo)
                : base.valor_no_periodo;
            base.valor_acumulado_anterior =
              Number(override.fin_ate_periodo) - finNo;
          }
          if (override.fin_a_executar != null) {
            base.valor_a_executar = Number(override.fin_a_executar);
          }
        }

        return base;
      });

    // Recalcular totais a partir de valor_no_periodo e valor_acumulado_anterior (já com overrides
    // financeiros aplicados). Usar valor_no_periodo em vez de qtd×vu garante que overrides fin_*
    // sejam refletidos nos totais sem recalcular a partir das quantidades físicas.
    const totalNoCent = itensParaPdf.reduce(
      (s: number, i: any) =>
        s + Math.round((Number(i.valor_no_periodo) || 0) * 100),
      0,
    );
    const totalAteCent = itensParaPdf.reduce((s: number, i: any) => {
      const cNo = Math.round((Number(i.valor_no_periodo) || 0) * 100);
      const cAcum = Math.round((Number(i.valor_acumulado_anterior) || 0) * 100);
      return s + cNo + cAcum;
    }, 0);
    const totalAExecCent = itensParaPdf.reduce(
      (s: number, i: any) =>
        s + Math.round((Number(i.valor_a_executar) || 0) * 100),
      0,
    );
    const totalNoPeriodoPdf = centavosParaReaisTrunc2(totalNoCent);
    const totalAtePeriodoPdf = centavosParaReaisTrunc2(totalAteCent);
    const totalAExecutarPdf = centavosParaReaisTrunc2(totalAExecCent);
    // Publicidade (tabela de referência): itens nascem por OS e a soma dos itens
    // não representa o contrato — o que rege é o TETO (valor_global)
    const tetoPublicidade =
      (contrato as any).tabela_referencia_id && itensParaPdf.length > 0
        ? Number(contrato.valor_global || 0)
        : 0;
    // O saldo do teto desconta o acumulado do CONTRATO, não a soma dos itens
    // impressos neste boletim. Em publicidade os itens nascem por OS, então cada
    // medição imprime apenas os itens da sua própria OS — com acumulado
    // individual zero. Somando só esses itens, o saldo ignorava tudo o que foi
    // medido nas OS anteriores e chegava a SUBIR de uma medição para a seguinte
    // (012/2026: a 2ª medição mostrava saldo maior que a 1ª).
    const acumuladoContratoPdf = Number(
      execucaoFinanceiraAtual?.totais?.ate_periodo ?? totalAtePeriodoPdf,
    );
    const saldoTetoPublicidade =
      tetoPublicidade > 0
        ? truncarMoedaReais2Casas(
            Math.max(0, tetoPublicidade - acumuladoContratoPdf),
          )
        : undefined;
    // A numeração do boletim é a do cronograma do contrato, inclusive em
    // publicidade. Recomeçar em 1 deixava o boletim mais limpo, mas impedia
    // conferir item por item contra o contrato: o "Conceito e tema da campanha"
    // é o item 19 no contrato e saía como 1 no PDF.
    const totalPrevistoCent = itensParaPdf.reduce((s: number, i: any) => {
      const vu = Number(i.valor_unitario) || 0;
      const ct =
        i.valor_total_item != null && i.valor_total_item !== undefined
          ? Math.round(
              truncarMoedaReais2Casas(Number(i.valor_total_item)) * 100,
            )
          : produtoQuantidadeValorUnitarioCentavos(
              i.quantidade_total_contrato,
              vu,
            );
      return s + ct;
    }, 0);

    const execucaoFinanceiraTotaisCorrigidos =
      execucaoFinanceiraAtual?.totais
        ? {
            no_periodo: truncarMoedaReais2Casas(
              Number(execucaoFinanceiraAtual.totais.no_periodo) || 0,
            ),
            ate_periodo: truncarMoedaReais2Casas(
              Number(execucaoFinanceiraAtual.totais.ate_periodo) || 0,
            ),
            a_executar: truncarMoedaReais2Casas(
              Number(execucaoFinanceiraAtual.totais.a_executar) || 0,
            ),
            valor_previsto: truncarMoedaReais2Casas(
              Number(execucaoFinanceiraAtual.totais.valor_previsto) || 0,
            ),
          }
        : itensParaPdf.length > 0
        ? {
            no_periodo: totalNoPeriodoPdf,
            ate_periodo: totalAtePeriodoPdf,
            a_executar: totalAExecutarPdf,
            valor_previsto: centavosParaReaisTrunc2(totalPrevistoCent),
          }
        : (medicao.execucao_financeira as any)?.totais || undefined;

    const totaisFinanceirosOverride =
      (medicao.execucao_fiscal as any)?.totais_financeiros || {};
    if (execucaoFinanceiraTotaisCorrigidos) {
      if (totaisFinanceirosOverride.no_periodo != null) {
        execucaoFinanceiraTotaisCorrigidos.no_periodo =
          truncarMoedaReais2Casas(Number(totaisFinanceirosOverride.no_periodo));
      }
      if (totaisFinanceirosOverride.ate_periodo != null) {
        execucaoFinanceiraTotaisCorrigidos.ate_periodo =
          truncarMoedaReais2Casas(Number(totaisFinanceirosOverride.ate_periodo));
      }
      if (totaisFinanceirosOverride.a_executar != null) {
        execucaoFinanceiraTotaisCorrigidos.a_executar =
          truncarMoedaReais2Casas(Number(totaisFinanceirosOverride.a_executar));
      }
    }

    // Itens contratados (para bloco ITENS CONTRATADOS) — espelho do cronograma na UI
    // Publicidade: a lista traz apenas os itens da OS que está sendo medida,
    // mantendo a numeração do cronograma para permitir a conferência com o
    // contrato (o numero_item é contador global de todas as OS).
    const publicidadeListaPorOs = !!(contrato as any).tabela_referencia_id;
    let icParaContratados = icMigracao;
    if (publicidadeListaPorOs && (medicao as any).requisicao_id) {
      try {
        const rowsOsMedida: Array<{ item_cronograma_id: string }> =
          await this.itemCronogramaRepository.manager.query(
            `SELECT item_cronograma_id FROM requisicao_itens_os WHERE requisicao_id = $1`,
            [(medicao as any).requisicao_id],
          );
        const idsOsMedida = new Set(
          rowsOsMedida.map((r) => r.item_cronograma_id),
        );
        if (idsOsMedida.size > 0) {
          icParaContratados = icMigracao.filter((ic) =>
            idsOsMedida.has(ic.id),
          );
        }
      } catch (e) {
        this.logger.warn(`Itens da OS medida indisponíveis: ${e.message}`);
      }
    }
    // Meses da vigência (dias ÷ 30,44): 31/08/2026–29/08/2027 = 12; 5 anos = 60.
    const mesesVigenciaContrato =
      contrato.data_vigencia_inicio && contrato.data_vigencia_fim
        ? Math.round(
            (new Date(contrato.data_vigencia_fim as any).getTime() -
              new Date(contrato.data_vigencia_inicio as any).getTime()) /
              86400000 /
              30.4375,
          )
        : 0;
    const itensContratados = icParaContratados.map((ic, idx) => ({
      numero: ic.numero_item || idx + 1,
      descricao: ic.descricao || '',
      unidade: ic.unidade_medida || '',
      unidade_exibicao: ic.rotulo_unidade?.trim() || textoUnidadeCronogramaPdf(ic.unidade_medida),
      // Item "unidades por mês × meses" (20 veículos × 12) não tem frequência
      // cadastrada, mas é mensal: sem isso o boletim esconde Nº exec. e o valor
      // mensal, e Qtd × Vl. Unit. não fecha com o Vl. Total (051/2023). Só é
      // mensal quando as execuções cobrem os meses da vigência — 4 inspeções
      // num ano (030/2025) ou 5 pacotes de horas em 5 anos (022/2025) não são.
      frequencia_exibicao:
        !ic.frequencia_execucao &&
        ehItemRecorrenteMensal(ic) &&
        mesesVigenciaContrato > 0 &&
        Number(ic.quantidade_meses) === mesesVigenciaContrato
          ? textoFrequenciaCronogramaPdf('MENSAL')
          : textoFrequenciaCronogramaPdf(ic.frequencia_execucao),
      numero_execucoes:
        ic.quantidade_meses != null ? Number(ic.quantidade_meses) : null,
      quantidade: Number(ic.quantidade || 0),
      valor_unitario: Number(ic.valor_unitario || 0),
      valor_por_frequencia: valorPorFrequenciaItemCronograma(ic),
      valor_total: Number(ic.valor_total || 0),
    }));

    const etapasContratadas = etapasCronograma.map((etapa) => ({
      numero: Number(etapa.numero_etapa || 0),
      descricao: etapa.descricao || '',
      detalhamento: etapa.descricao_detalhada || '',
      itens: itensEtapaParaPdf((etapa as any).itens),
      itens_detalhados:
        (etapa as any).itens?.length > 0
          ? []
          : extrairItensDetalhamentoEtapa(etapa.descricao_detalhada),
      percentual_fisico: Number(etapa.percentual_fisico || 0),
      data_inicio_prevista: fmtDataIso(etapa.data_inicio_prevista),
      data_fim_prevista: fmtDataIso(etapa.data_fim_prevista),
      valor_previsto: Number(etapa.valor_previsto || 0),
      percentual_executado: Number(etapa.percentual_executado || 0),
      valor_executado: Number(etapa.valor_executado || 0),
      status: etapa.status || '',
    }));

    const etapasParaPdf = ((medicao as any).itens || [])
      .filter((i: any) => i.tipo_item === 'etapa')
      .sort(
        (a: any, b: any) =>
          (Number(a.etapa_numero) || 0) - (Number(b.etapa_numero) || 0),
      )
      .map((item: any) => {
        const percentualAnterior = Number(
          item.percentual_executado_anterior || 0,
        );
        const percentualPeriodo = Number(
          item.percentual_executado_atual || 0,
        );
        const percentualAcumulado = Number(
          item.percentual_executado_acumulado ||
            percentualAnterior + percentualPeriodo ||
            0,
        );
        const valorPrevisto = Number(item.etapa_valor_previsto || 0);
        const valorPeriodo = Number(item.valor_medido || 0);
        const valorExecutadoEtapa = Number(item.etapa_valor_executado || 0);
        const valorAtePeriodoBase =
          medicao.status === StatusMedicao.APROVADA
            ? valorExecutadoEtapa
            : valorExecutadoEtapa + valorPeriodo;
        const etapaCronograma = etapasCronogramaMap.get(item.etapa_id);
        const idsItensMedidos = idsItensMedidosEtapa(item.observacoes);
        let valorAtePeriodo =
          valorAtePeriodoBase > 0
            ? truncarMoedaReais2Casas(valorAtePeriodoBase)
            : truncarMoedaReais2Casas(
                (valorPrevisto * percentualAcumulado) / 100,
              );
        const valorAnterior = truncarMoedaReais2Casas(
          Math.max(0, valorAtePeriodo - valorPeriodo),
        );
        let valorMedidoFinanceiro = truncarMoedaReais2Casas(valorPeriodo);
        let valorAExecutarFinanceiro = truncarMoedaReais2Casas(
          Math.max(0, valorPrevisto - valorAtePeriodo),
        );
        const etapaFisicamenteConcluida =
          percentualAcumulado >= 99.99 ||
          Math.max(0, 100 - percentualAcumulado) <= 0.01;

        if (
          etapaFisicamenteConcluida &&
          valorAExecutarFinanceiro > 0 &&
          valorAExecutarFinanceiro <= 0.02
        ) {
          valorAtePeriodo = truncarMoedaReais2Casas(valorPrevisto);
          valorMedidoFinanceiro = truncarMoedaReais2Casas(
            Math.max(0, valorAtePeriodo - valorAnterior),
          );
          valorAExecutarFinanceiro = 0;
        }

        return {
          numero: Number(item.etapa_numero || 0),
          descricao: item.etapa_descricao || '',
          detalhamento: item.etapa_descricao_detalhada || '',
          itens: itensEtapaParaPdf(
            (etapaCronograma as any)?.itens,
            idsItensMedidos,
          ),
          itens_detalhados:
            (etapaCronograma as any)?.itens?.length > 0
              ? []
              : extrairItensDetalhamentoEtapa(item.etapa_descricao_detalhada),
          percentual_fisico: Number(item.etapa_percentual_fisico || 0),
          percentual_executado_anterior: percentualAnterior,
          percentual_executado_atual: percentualPeriodo,
          percentual_executado_acumulado: percentualAcumulado,
          percentual_a_executar: Math.max(0, 100 - percentualAcumulado),
          valor_previsto: valorPrevisto,
          valor_acumulado_anterior: valorAnterior,
          valor_medido: valorMedidoFinanceiro,
          valor_ate_periodo: valorAtePeriodo,
          valor_a_executar: valorAExecutarFinanceiro,
        };
      });

    // Avanço físico global (contratos por etapas): % desta medição + acumulado
    // real do ciclo (o snapshot da medição só traz as etapas medidas nela, então
    // o acumulado ponderado da tabela não cobre a obra inteira)
    let percentualFisicoPeriodo: number | undefined;
    let percentualFisicoAcumulado: number | undefined;
    if (etapasParaPdf.length > 0) {
      percentualFisicoPeriodo = Number(medicao.percentual_fisico_medido || 0);
      const aprovadasContrato = await this.medicaoRepository.find({
        where: { contrato_id: contrato.id, status: StatusMedicao.APROVADA },
      });
      const dataCorteCicloPdf = this.obterDataCorteCicloAtual(
        contrato,
        medicao.periodo_inicio,
      );
      const anterioresDoCiclo = this.filtrarMedicoesPorCiclo(
        aprovadasContrato,
        dataCorteCicloPdf,
      ).filter(
        (m) => Number(m.numero_medicao) < Number(medicao.numero_medicao),
      );
      percentualFisicoAcumulado =
        anterioresDoCiclo.reduce(
          (s, m) => s + Number(m.percentual_fisico_medido || 0),
          0,
        ) + percentualFisicoPeriodo;
    }

    return {
      orgao: contrato.orgao || null,
      orgao_nome: contrato.orgao?.nome || '',
      contrato_id: contrato.id,
      // Número do contrato DA ÉPOCA da medição, quando o retrato o guarda (ciclo
      // anterior a uma renovação: "050/2023 3º AD"); senão, o número atual.
      contrato_numero:
        String((medicao.execucao_financeira as any)?.contrato_numero ?? '').trim() ||
        contrato.numero_contrato ||
        '',
      tipo_instrumento: contrato.tipo || 'CONTRATO',
      arredondar_calculo: contrato.arredondar_calculo ?? true,
      contrato_objeto:
        (medicao as any).objeto_contrato || contrato.objeto || undefined,
      fornecedor_nome:
        medicao.fornecedor_nome || fornecedor?.razao_social || '',
      fornecedor_cnpj: fornecedor?.cpf_cnpj || '',
      valor_total_contrato: Number(contrato.valor_global || 0) || undefined,
      data_vigencia_inicio: contrato.data_vigencia_inicio || undefined,
      data_vigencia_fim: contrato.data_vigencia_fim || undefined,
      numero_medicao: medicao.numero_medicao || 1,
      periodo_inicio: medicao.periodo_inicio || '',
      periodo_fim: medicao.periodo_fim || '',
      competencia: (medicao as any).competencia || undefined,
      // Quando true (flag do contrato), o campo "Período" do boletim mostra a competência gravada
      boletim_periodo_competencia: !!(contrato as any)
        .boletim_periodo_competencia,
      // Texto pronto do campo Período: o mês sai do período da medição, não do
      // campo digitado pelo fornecedor (que já veio com mês trocado).
      // Notas automáticas (ex.: unidade não entregue no mês), impressas sob a execução
      observacoes_boletim: itensParaPdf
        .map((i: any) => i?.recorrente?.observacao)
        .filter((t: unknown): t is string => typeof t === 'string' && t.length > 0),
      periodo_texto: textoPeriodoBoletim(
        !!(contrato as any).boletim_periodo_competencia,
        medicao.periodo_inicio,
        medicao.periodo_fim,
        medicao.competencia,
        (d) => {
          const t = String(d ?? '').slice(0, 10);
          const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
          return m ? `${m[3]}/${m[2]}/${m[1]}` : '-';
        },
      ),
      boletim_data_emissao: medicao.boletim_data_emissao || undefined,
      // Usa o total recomputado dos itens (produtoQuantidadeValorUnitarioCentavos) quando há itens,
      // evitando que o DECIMAL(15,2) do banco (que arredonda) apareça errado no PDF.
      valor_medido:
        itensParaPdf.length > 0
          ? totalNoPeriodoPdf
          : Number(medicao.valor_medido || 0),
      execucao_financeira_totais: execucaoFinanceiraTotaisCorrigidos,
      nota_fiscal_numero: medicao.nota_fiscal_numero || undefined,
      nota_fiscal_valor: medicao.nota_fiscal_valor
        ? Number(medicao.nota_fiscal_valor)
        : undefined,
      execucao_fiscal:
        medicao.execucao_fiscal ||
        execucaoFinanceiraAtual?.execucao_fiscal ||
        undefined,
      // Usa quantidade se o contrato tem a flag OU se qualquer item tem unidade não-MENSAL
      // (espelha a lógica do frontend: tipoMedicaoAtual = 'quantidade' quando unidade != 'MENSAL')
      execucao_fiscal_por_quantidade:
        !!execucaoFinanceiraAtual?.execucao_fiscal_por_quantidade ||
        !!(contrato as any).boletim_por_quantidade ||
        itensParaPdf.some((i: any) => i.unidade && i.unidade !== 'MENSAL'),
      itens: itensParaPdf.length > 0 ? itensParaPdf : undefined,
      etapas: etapasParaPdf.length > 0 ? etapasParaPdf : undefined,
      percentual_fisico_periodo: percentualFisicoPeriodo,
      percentual_fisico_acumulado: percentualFisicoAcumulado,
      teto_contratual: tetoPublicidade > 0 ? tetoPublicidade : undefined,
      saldo_teto: saldoTetoPublicidade,
      etapas_contratadas:
        etapasContratadas.length > 0 ? etapasContratadas : undefined,
      itens_contratados:
        itensContratados.length > 0 ? itensContratados : undefined,
      discriminacoes:
        discriminacoes?.map((d: any, idx: number) => ({
          numero: d.numero_item || idx + 1,
          descricao: d.descricao || d.tipo_despesa || '',
          valor: Number(d.valor || 0),
          percentual: Number(d.percentual || 0),
        })) || undefined,
      assinatura_fornecedor: asFornecedor
        ? {
            nome: asFornecedor.usuario_nome,
            cnpj: asFornecedor.usuario_cpf_cnpj,
            cargo: asFornecedor.usuario_cargo || 'Fornecedor / Contratado',
            data_hora: fmtDataBR(asFornecedor.data_assinatura),
            codigo_validacao: fmtCodigo(asFornecedor.codigo_validacao),
          }
        : undefined,
      assinatura_fiscal: asFiscal
        ? {
            nome: asFiscal.usuario_nome,
            cpf: asFiscal.usuario_cpf_cnpj,
            cargo:
              cargoPorUsuario.get(asFiscal.usuario_id || '') ||
              asFiscal.usuario_cargo ||
              'Fiscal de Contrato',
            matricula:
              matriculaPorUsuario.get(asFiscal.usuario_id || '') ||
              asFiscal.usuario_matricula ||
              undefined,
            portaria: asFiscal.usuario_portaria || undefined,
            crea: creaPorUsuario.get(asFiscal.usuario_id || '') || undefined,
            contrato_designacao: contratoDesignacaoPorUsuario.get(asFiscal.usuario_id || '') || undefined,
            data_hora: fmtDataBR(asFiscal.data_assinatura),
            codigo_validacao: fmtCodigo(asFiscal.codigo_validacao),
          }
        : undefined,
      // Fiscais que assinaram depois do primeiro (o boletim mantém todos)
      assinaturas_fiscais_adicionais: assinaturas
        .filter((a) => a.papel_assinante === PapelAssinante.FISCAL && a !== asFiscal)
        .map((a) => ({
          nome: a.usuario_nome,
          cpf: a.usuario_cpf_cnpj,
          cargo: cargoPorUsuario.get(a.usuario_id || '') || a.usuario_cargo || 'Fiscal de Contrato',
          matricula: matriculaPorUsuario.get(a.usuario_id || '') || a.usuario_matricula || undefined,
          portaria: a.usuario_portaria || undefined,
          crea: creaPorUsuario.get(a.usuario_id || '') || undefined,
          contrato_designacao: contratoDesignacaoPorUsuario.get(a.usuario_id || '') || undefined,
          data_hora: fmtDataBR(a.data_assinatura),
          codigo_validacao: fmtCodigo(a.codigo_validacao),
        })),
      assinatura_engenheiro: asEngenheiro
        ? {
            nome: asEngenheiro.usuario_nome,
            cpf: asEngenheiro.usuario_cpf_cnpj,
            crea: asEngenheiro.usuario_matricula || undefined,
            cargo: asEngenheiro.usuario_cargo || 'Engenheiro Responsável Técnico',
            data_hora: fmtDataBR(asEngenheiro.data_assinatura),
            codigo_validacao: fmtCodigo(asEngenheiro.codigo_validacao),
          }
        : undefined,
      url_validacao: `${process.env.APP_URL || 'https://portaldcp.com.br'}/validar-documento`,
      qr_code_data_url: await (async () => {
        const primeiroCodigoValido = (asFiscal || asFornecedor)
          ?.codigo_validacao;
        if (!primeiroCodigoValido) return undefined;
        const appUrl = process.env.APP_URL || 'https://portaldcp.com.br';
        try {
          return await QRCode.toDataURL(
            `${appUrl}/validar-documento/${primeiroCodigoValido}`,
            {
              width: 80,
              margin: 1,
              color: { dark: '#000000', light: '#ffffff' },
            },
          );
        } catch {
          return undefined;
        }
      })(),
    };
  }

  async gerarPdfOficialMedicao(
    medicaoId: string,
  ): Promise<{ pdf_url: string; filename: string }> {
    const dadosMedicao = await this.montarDadosPdfFrontend(medicaoId);
    const assinaturas = await this.assinaturaDigitalRepository.find({
      where: {
        entidade_tipo: EntidadeTipo.MEDICAO,
        entidade_id: medicaoId,
      },
      order: { data_assinatura: 'ASC' },
    });

    const boletinsDir = this.getBoletinsDir();
    if (!fs.existsSync(boletinsDir)) {
      fs.mkdirSync(boletinsDir, { recursive: true });
    }

    const filePath = this.getBoletimPdfPath(medicaoId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    await this.geradorPdfService.gerarPdfMedicao(
      dadosMedicao,
      assinaturas,
      `${process.env.APP_URL || 'http://localhost:3000'}/validar-documento`,
      filePath,
    );

    // Calcular SHA-256 do PDF gerado e gravar nas assinaturas
    try {
      const pdfBuffer = fs.readFileSync(filePath);
      const documentoHash = createHash('sha256')
        .update(pdfBuffer)
        .digest('hex');
      await this.assinaturaDigitalRepository.update(
        { entidade_id: medicaoId, entidade_tipo: EntidadeTipo.MEDICAO },
        { documento_hash: documentoHash } as any,
      );
      this.logger.log(
        `Hash SHA-256 gravado (gerador oficial) para medição ${medicaoId}: ${documentoHash.slice(0, 16)}...`,
      );
    } catch (e) {
      this.logger.warn(
        `Erro ao gravar hash do boletim oficial ${medicaoId}: ${e.message}`,
      );
    }

    const pdfUrl = this.getBoletimPdfUrl(medicaoId);
    await this.medicaoRepository.update(medicaoId, { boletim_pdf_url: pdfUrl });

    return {
      pdf_url: this.urlDoBoletimComVersao(medicaoId, pdfUrl),
      filename: this.getBoletimPdfFilename(medicaoId),
    };
  }

  async obterOuGerarPdfOficialMedicao(
    medicaoId: string,
  ): Promise<{ pdf_url: string; filename: string }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    const filePath = this.getBoletimPdfPath(medicaoId);
    if (medicao.boletim_pdf_url && fs.existsSync(filePath)) {
      const pdfUrl = this.normalizarBoletimPdfUrl(
        medicao.boletim_pdf_url,
        medicaoId,
      );
      if (pdfUrl !== medicao.boletim_pdf_url) {
        await this.medicaoRepository.update(medicaoId, {
          boletim_pdf_url: pdfUrl,
        });
      }

      return {
        pdf_url: this.urlDoBoletimComVersao(medicaoId, pdfUrl),
        filename: this.getBoletimPdfFilename(medicaoId),
      };
    }

    return this.gerarPdfOficialMedicao(medicaoId);
  }

  /**
   * Boletim de medição de OBRA no modelo 2 (leitura): resumo do contrato,
   * situação de todas as etapas, itens medidos por quantidade, valor a pagar,
   * assinaturas e anexo com a composição das etapas. Gerado na hora a partir
   * dos mesmos dados do boletim oficial, que continua sendo o documento
   * persistido e assinado.
   */
  async gerarBoletimObraV2(medicaoId: string): Promise<{ buffer: Buffer; filename: string }> {
    const dados = await this.montarDadosPdfFrontend(medicaoId);
    if (!dados.etapas_contratadas?.length) {
      throw new BadRequestException(
        'O modelo novo de boletim é para contratos de obra, com etapas de cronograma',
      );
    }
    const medicao = await this.medicaoRepository.findOne({ where: { id: medicaoId } });
    const contrato = await this.contratoRepository.findOne({ where: { id: dados.contrato_id } });
    if (!medicao || !contrato) throw new NotFoundException('Medição não encontrada');

    // Acumulado de cada etapa nas medições APROVADAS anteriores a esta (mesmo ciclo)
    const aprovadas = await this.medicaoRepository.find({
      where: { contrato_id: contrato.id, status: StatusMedicao.APROVADA },
    });
    const anterioresIds = this.filtrarMedicoesPorCiclo(
      aprovadas,
      this.obterDataCorteCicloAtual(contrato, medicao.periodo_inicio),
    )
      .filter((m) => Number(m.numero_medicao) < Number(medicao.numero_medicao))
      .map((m) => m.id);
    const etapas = await this.etapaRepository.find({ where: { contrato_id: contrato.id } });
    const numeroPorEtapa = new Map(etapas.map((e) => [e.id, Number(e.numero_etapa || 0)]));
    const anteriores = new Map<number, AnteriorPorEtapa>();
    if (anterioresIds.length) {
      const itens = await this.itemMedicaoRepository.find({ where: { medicao_id: In(anterioresIds) } });
      for (const it of itens) {
        const numero = numeroPorEtapa.get(it.etapa_id);
        if (numero == null) continue;
        const atual = anteriores.get(numero) || { percentual: 0, valor: 0 };
        atual.percentual += Number(it.percentual_executado_atual || 0);
        atual.valor += Number(it.valor_medido || 0);
        anteriores.set(numero, atual);
      }
    }

    const linhas = situacaoEtapas(dados.etapas_contratadas, dados.etapas || [], anteriores);
    const buffer = await gerarBoletimObraV2Pdf({ dados, linhas });
    return {
      buffer,
      filename: `boletim_obra_medicao_${String(dados.numero_medicao).padStart(3, '0')}.pdf`,
    };
  }

  /** Retorna o caminho absoluto do arquivo PDF do boletim, ou null se não existir. */
  getBoletimPdfFilePath(medicaoId: string): string | null {
    const filePath = this.getBoletimPdfPath(medicaoId);
    return fs.existsSync(filePath) ? filePath : null;
  }

  async listarPendentesAteste(orgaoId: string): Promise<any[]> {
    const medicoes = await this.medicaoRepository
      .createQueryBuilder('m')
      .innerJoinAndSelect('m.contrato', 'c')
      .where('c.orgao_id = :orgaoId', { orgaoId })
      .andWhere('m.status IN (:...statuses)', {
        statuses: [
          StatusMedicao.SUBMETIDA,
          StatusMedicao.PARCIALMENTE_ATESTADA,
        ],
      })
      .orderBy('m.data_submissao', 'ASC')
      .getMany();

    const pares = medicoes.map((med) => {
      const inicio =
        med.periodo_inicio instanceof Date
          ? med.periodo_inicio
          : new Date(med.periodo_inicio as any);
      const mesRef = `${inicio.getFullYear()}-${String(inicio.getMonth() + 1).padStart(2, '0')}`;
      return { contrato_id: med.contrato_id, mes_referencia: mesRef };
    });
    const contratoIds = [...new Set(pares.map((p) => p.contrato_id))];
    const mesRefs = [...new Set(pares.map((p) => p.mes_referencia))];
    const solicitacoes =
      contratoIds.length && mesRefs.length
        ? await this.mensagemSolicitacaoRepository
            .createQueryBuilder('msg')
            .select('msg.contrato_id', 'contrato_id')
            .addSelect('msg.mes_referencia', 'mes_referencia')
            .addSelect('MAX(msg.created_at)', 'created_at')
            .where('msg.orgao_id = :orgaoId', { orgaoId })
            .andWhere('msg.contrato_id IN (:...contratoIds)', { contratoIds })
            .andWhere('msg.mes_referencia IN (:...mesRefs)', { mesRefs })
            .groupBy('msg.contrato_id')
            .addGroupBy('msg.mes_referencia')
            .getRawMany()
        : [];
    const dataSolicitacaoMap = new Map<string, Date>();
    for (const s of solicitacoes) {
      const key = `${s.contrato_id}|${s.mes_referencia}`;
      const dt =
        s.created_at instanceof Date ? s.created_at : new Date(s.created_at);
      const existing = dataSolicitacaoMap.get(key);
      if (!existing || dt > existing) dataSolicitacaoMap.set(key, dt);
    }

    const result = [];
    for (const med of medicoes) {
      const inicio =
        med.periodo_inicio instanceof Date
          ? med.periodo_inicio
          : new Date(med.periodo_inicio as any);
      const mesRef = `${inicio.getFullYear()}-${String(inicio.getMonth() + 1).padStart(2, '0')}`;
      const dataSolicitacao =
        dataSolicitacaoMap.get(`${med.contrato_id}|${mesRef}`) || null;

      const itens = await this.itemMedicaoRepository.find({
        where: { medicao_id: med.id },
      });
      const contrato = (med as any).contrato;
      result.push({
        id: med.id,
        contrato_id: med.contrato_id,
        numero_medicao: med.numero_medicao,
        status: med.status,
        periodo_inicio: med.periodo_inicio,
        periodo_fim: med.periodo_fim,
        valor_medido: med.valor_medido,
        percentual_fisico_medido: med.percentual_fisico_medido,
        data_submissao: med.data_submissao,
        data_solicitacao: dataSolicitacao,
        fornecedor_nome:
          med.fornecedor_nome ||
          contrato?.fornecedor_razao_social ||
          contrato?.fornecedor_nome,
        nota_fiscal_numero: med.nota_fiscal_numero,
        numero_contrato: contrato?.numero_contrato,
        objeto_contrato: contrato?.objeto,
        fiscal_nome: contrato?.fiscal_nome,
        total_itens: itens.length,
        itens_atestados: itens.filter((i) => i.atestado).length,
      });
    }

    return result;
  }

  /**
   * Lista medições atestadas pelo fiscal, pendentes de aprovação do gestor.
   * Retorna dados enriquecidos para o Painel de Medições.
   */
  async listarPendentesAprovacao(orgaoId: string): Promise<any[]> {
    const medicoes = await this.medicaoRepository
      .createQueryBuilder('m')
      .innerJoinAndSelect('m.contrato', 'c')
      .leftJoinAndSelect('c.fornecedor', 'f')
      .where('c.orgao_id = :orgaoId', { orgaoId })
      .andWhere('m.status = :status', {
        status: StatusMedicao.AGUARDANDO_APROVACAO,
      })
      .orderBy('m.ateste_data', 'ASC')
      .getMany();

    return medicoes.map((med) => {
      const contrato = (med as any).contrato;
      return {
        id: med.id,
        contrato_id: med.contrato_id,
        numero_medicao: med.numero_medicao,
        status: med.status,
        periodo_inicio: med.periodo_inicio,
        periodo_fim: med.periodo_fim,
        valor_medido: med.valor_medido,
        percentual_fisico_medido: med.percentual_fisico_medido,
        ateste_fiscal_nome: med.ateste_fiscal_nome,
        ateste_data: med.ateste_data,
        fornecedor_nome:
          med.fornecedor_nome ||
          contrato?.fornecedor_razao_social ||
          contrato?.fornecedor_nome,
        numero_contrato: contrato?.numero_contrato,
        objeto_contrato: contrato?.objeto,
      };
    });
  }

  /**
   * Lista medições devolvidas ao fornecedor (status DEVOLVIDA).
   * Para controle do fiscal no Painel de Medições.
   */
  async listarDevolvidas(orgaoId: string): Promise<any[]> {
    const medicoes = await this.medicaoRepository
      .createQueryBuilder('m')
      .innerJoinAndSelect('m.contrato', 'c')
      .where('c.orgao_id = :orgaoId', { orgaoId })
      .andWhere('m.status = :status', { status: StatusMedicao.DEVOLVIDA })
      .orderBy('m.data_devolucao', 'DESC')
      .getMany();

    return medicoes.map((med) => {
      const contrato = (med as any).contrato;
      return {
        id: med.id,
        contrato_id: med.contrato_id,
        numero_medicao: med.numero_medicao,
        status: med.status,
        periodo_inicio: med.periodo_inicio,
        periodo_fim: med.periodo_fim,
        valor_medido: med.valor_medido,
        percentual_fisico_medido: med.percentual_fisico_medido,
        data_submissao: med.data_submissao,
        motivo_devolucao: med.motivo_devolucao,
        data_devolucao: med.data_devolucao,
        fornecedor_nome:
          med.fornecedor_nome ||
          contrato?.fornecedor_razao_social ||
          contrato?.fornecedor_nome,
        numero_contrato: contrato?.numero_contrato,
        objeto_contrato: contrato?.objeto,
      };
    });
  }

  // ============================================================================
  // MEDIÇÕES APROVADAS — Listagem, contabilidade e ZIP
  // ============================================================================

  async listarAprovadas(orgaoId: string): Promise<any[]> {
    const medicoes = await this.medicaoRepository
      .createQueryBuilder('m')
      .innerJoinAndSelect('m.contrato', 'c')
      .innerJoin('c.orgao', 'o')
      .where('o.id = :orgaoId', { orgaoId })
      .andWhere('m.status = :status', { status: StatusMedicao.APROVADA })
      .orderBy('m.data_aprovacao', 'DESC')
      .getMany();

    if (medicoes.length === 0) return [];

    const ids = medicoes.map((m) => m.id);
    const counts = await this.anexoMedicaoRepository
      .createQueryBuilder('a')
      .select('a.medicao_id', 'medicao_id')
      .addSelect('COUNT(a.id)', 'total')
      .where('a.medicao_id IN (:...ids)', { ids })
      .groupBy('a.medicao_id')
      .getRawMany();

    const countMap = Object.fromEntries(
      counts.map((c) => [c.medicao_id, Number(c.total)]),
    );

    return medicoes.map((m) => {
      const contrato = (m as any).contrato;
      return {
        id: m.id,
        numero_medicao: m.numero_medicao,
        contrato_id: m.contrato_id,
        periodo_inicio: m.periodo_inicio,
        periodo_fim: m.periodo_fim,
        valor_medido: m.valor_medido,
        boletim_pdf_url: m.boletim_pdf_url,
        data_aprovacao: m.data_aprovacao,
        fornecedor_nome:
          m.fornecedor_nome ||
          contrato?.fornecedor_razao_social ||
          contrato?.fornecedor_nome,
        competencia: m.competencia,
        enviado_contabilidade: m.enviado_contabilidade,
        data_envio_contabilidade: m.data_envio_contabilidade,
        enviado_contabilidade_por_nome: m.enviado_contabilidade_por_nome,
        contrato: {
          numero_contrato: contrato?.numero_contrato,
          objeto_contrato: contrato?.objeto,
          modalidade_execucao: contrato?.modalidade_execucao,
        },
        total_anexos: countMap[m.id] || 0,
      };
    });
  }

  async marcarEnviadoContabilidade(
    medicaoId: string,
    orgaoId: string,
    usuarioNome: string,
  ): Promise<{
    enviado_contabilidade: boolean;
    data_envio_contabilidade: Date | null;
  }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato', 'contrato.orgao'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if ((medicao as any).contrato?.orgao?.id !== orgaoId)
      throw new ForbiddenException('Acesso negado');

    const novoEstado = !medicao.enviado_contabilidade;
    medicao.enviado_contabilidade = novoEstado;
    medicao.data_envio_contabilidade = novoEstado ? new Date() : null;
    medicao.enviado_contabilidade_por_nome = novoEstado ? usuarioNome : null;
    await this.medicaoRepository.save(medicao);

    return {
      enviado_contabilidade: medicao.enviado_contabilidade,
      data_envio_contabilidade: medicao.data_envio_contabilidade,
    };
  }

  async gerarZipMedicao(medicaoId: string, orgaoId: string): Promise<Buffer> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato', 'contrato.orgao'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if ((medicao as any).contrato?.orgao?.id !== orgaoId)
      throw new ForbiddenException('Acesso negado');

    const anexos = await this.anexoMedicaoRepository.find({
      where: { medicao_id: medicaoId },
    });

    // Documentos do contrato: tipo CONTRATO e último TERMO_ADITIVO
    const docContrato = await this.documentoContratoRepository.findOne({
      where: {
        contrato_id: (medicao as any).contrato?.id,
        tipo: TipoDocumentoContrato.CONTRATO,
      },
      order: { created_at: 'ASC' },
    });
    const docsAditivos = await this.documentoContratoRepository.find({
      where: {
        contrato_id: (medicao as any).contrato?.id,
        tipo: TipoDocumentoContrato.TERMO_ADITIVO,
      },
      order: { created_at: 'DESC' },
    });
    const ultimoAditivo = docsAditivos.length > 0 ? docsAditivos[0] : null;

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const archiver = require('archiver');
    const chunks: Buffer[] = [];
    const archive = archiver('zip', { zlib: { level: 9 } });

    await new Promise<void>((resolve, reject) => {
      archive.on('data', (chunk: Buffer) => chunks.push(chunk));
      archive.on('end', resolve);
      archive.on('error', reject);

      // 1. Boletim PDF assinado
      if (medicao.boletim_pdf_url) {
        const pdfPath = path.join(
          process.cwd(),
          medicao.boletim_pdf_url.replace(/^\/api/, ''),
        );
        if (fs.existsSync(pdfPath)) {
          archive.file(pdfPath, {
            name: `boletim_medicao_${medicao.numero_medicao}.pdf`,
          });
        }
      }

      // 2. Documento do contrato (tipo CONTRATO)
      if (docContrato) {
        const filePath = path.join(process.cwd(), docContrato.caminho_arquivo);
        if (fs.existsSync(filePath)) {
          archive.file(filePath, {
            name: `contrato_${docContrato.nome_original}`,
          });
        }
      }

      // 3. Último termo aditivo (se houver)
      if (ultimoAditivo) {
        const filePath = path.join(
          process.cwd(),
          ultimoAditivo.caminho_arquivo,
        );
        if (fs.existsSync(filePath)) {
          archive.file(filePath, {
            name: `ultimo_aditivo_${ultimoAditivo.nome_original}`,
          });
        }
      }

      // 4. Todos os anexos da medição (FOTO, DOCUMENTO — inclui nota fiscal se enviada como anexo)
      for (const anexo of anexos) {
        const filePath = path.join(
          process.cwd(),
          anexo.url.replace(/^\/api/, ''),
        );
        if (fs.existsSync(filePath)) {
          const prefix = anexo.tipo === 'FOTO' ? 'foto' : 'doc';
          archive.file(filePath, { name: `${prefix}_${anexo.nome_original}` });
        }
      }

      archive.finalize();
    });

    return Buffer.concat(chunks);
  }

  /**
   * Lista medições de um fornecedor específico em um contrato.
   */
  async listarMedicoesFornecedor(
    contratoId: string,
    fornecedorId: string,
  ): Promise<Medicao[]> {
    // Verificar que o fornecedor é dono do contrato
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (contrato.fornecedor_id !== fornecedorId) {
      throw new ForbiddenException('Você não tem acesso a este contrato');
    }

    return this.medicaoRepository.find({
      where: { contrato_id: contratoId },
      order: { numero_medicao: 'ASC' },
    });
  }

  // ============================================================================
  // MEDIÇÕES — Resumo
  // ============================================================================

  async resumoMedicoes(contratoId: string) {
    const contrato = await this.validarContratoMedicao(contratoId, { somenteLeitura: true });
    const etapas = await this.listarEtapas(contratoId);
    const medicoes = await this.listarMedicoes(contratoId);

    // Se o contrato tem renovação de ciclo, filtrar apenas medições do ciclo atual
    const dataRenovacao = contrato.data_renovacao_ciclo
      ? new Date(contrato.data_renovacao_ciclo)
      : null;
    const medicoesDoCiclo = dataRenovacao
      ? medicoes.filter(
          (m) =>
            m.periodo_inicio && new Date(m.periodo_inicio) >= dataRenovacao,
        )
      : medicoes;

    const statusComprometidos = [
      'SUBMETIDA',
      'AGUARDANDO_ATESTE',
      'PARCIALMENTE_ATESTADA',
      'AGUARDANDO_APROVACAO',
      'APROVADA',
    ];

    const medicoesAprovadas = medicoesDoCiclo.filter(
      (m) => m.status === StatusMedicao.APROVADA,
    );
    const valorMedidoTotal = medicoesAprovadas.reduce(
      (sum, m) => sum + Number(m.valor_medido),
      0,
    );
    const percentualFisicoTotal = medicoesAprovadas.reduce(
      (sum, m) => sum + Number(m.percentual_fisico_medido),
      0,
    );

    // Comprometido do ciclo atual (para renovação) ou total histórico
    const valorComprometido = dataRenovacao
      ? medicoesDoCiclo
          .filter((m) => statusComprometidos.includes(m.status))
          .reduce((sum, m) => sum + Number(m.valor_medido), 0)
      : await this.somarValorMedicoesComprometidas(contratoId);
    const valorEmAnalise = Math.max(0, valorComprometido - valorMedidoTotal);

    // Percentuais comprometidos POR ETAPA (em trânsito, para validação no frontend)
    const percentuaisEmTransito =
      await this.calcularPercentualComprometidoPorEtapa(contratoId);
    const etapasComprometidas: Record<string, number> = {};
    for (const [etapaId, perc] of percentuaisEmTransito.entries()) {
      etapasComprometidas[etapaId] = perc;
    }
    const itensEtapaMedidosMap =
      await this.calcularItensEtapaMedidosComprometidos(
        contratoId,
        undefined,
        dataRenovacao,
      );
    const itensEtapaMedidos: Record<string, string[]> = {};
    for (const [etapaId, ids] of itensEtapaMedidosMap.entries()) {
      itensEtapaMedidos[etapaId] = Array.from(ids);
    }

    const pendentesAteste = medicoesDoCiclo.filter(
      (m) => m.status === StatusMedicao.SUBMETIDA,
    ).length;
    const pendentesAprovacao = medicoesDoCiclo.filter(
      (m) => m.status === StatusMedicao.AGUARDANDO_APROVACAO,
    ).length;

    const fluxoOs = await this.getFluxoOsEfetivo(contratoId);
    const osAtiva = await this.getOSAtiva(contratoId);
    const todasOS = await this.listarOS(contratoId);

    const valorGlobal = Number(contrato.valor_global);
    const valorExecAnterior = Number(contrato.valor_executado_anterior) || 0;

    // Se há renovação de ciclo, buscar o valor_ciclo do termo aditivo mais recente com renovacao_ciclo
    let valorCiclo: number | null = null;
    if (dataRenovacao) {
      const termosCiclo = await this.termoAditivoRepository.find({
        where: { contrato_id: contratoId, renovacao_ciclo: true },
        order: { sequencial: 'DESC' },
      });
      const termoCicloAtivo = termosCiclo.find((t) => t.status !== 'CANCELADO');
      if (termoCicloAtivo) {
        // valor_ciclo é informativo; se não definido, usar valor_acrescimo do termo
        valorCiclo =
          Number(termoCicloAtivo.valor_ciclo) ||
          Number(termoCicloAtivo.valor_acrescimo) ||
          null;
      }
    }

    const usarItens = await this.usarItensCronograma(contratoId);
    let itensComprometidos: Record<string, number> = {};
    if (usarItens) {
      const mapa = await this.calcularQuantidadeComprometidaPorItem(
        contratoId,
        undefined,
        dataRenovacao,
      );
      mapa.forEach((qtd, itemId) => {
        itensComprometidos[itemId] = qtd;
      });
    }

    let valorMigracaoPorItem = 0;
    if (usarItens) {
      const itensCronograma = await this.itemCronogramaRepository.find({
        where: { contrato_id: contratoId },
      });
      const medicaoIdsAprovadas = medicoesAprovadas.map((m) => m.id);
      const valoresAprovadosPorItem = new Map<string, number>();

      if (medicaoIdsAprovadas.length > 0) {
        const itensAprovados = await this.itemMedicaoItemRepository.find({
          where: { medicao_id: In(medicaoIdsAprovadas) },
          select: ['item_cronograma_id', 'valor_medido'],
        } as any);
        for (const item of itensAprovados) {
          const atual =
            valoresAprovadosPorItem.get(item.item_cronograma_id) || 0;
          valoresAprovadosPorItem.set(
            item.item_cronograma_id,
            atual + Number(item.valor_medido || 0),
          );
        }
      }

      valorMigracaoPorItem = dataRenovacao
        ? 0
        : itensCronograma.reduce((sum, ic) => {
            if (
              ic.unidade_medida === 'MENSAL' &&
              Number(ic.valor_migracao_reais || 0) > 0
            ) {
              return sum + Number(ic.valor_migracao_reais || 0);
            }

            const valorAcumuladoItem =
              Number(ic.quantidade_medida || 0) *
              Number(ic.valor_unitario || 0);
            const valorAprovadoItem = valoresAprovadosPorItem.get(ic.id) || 0;
            return sum + Math.max(0, valorAcumuladoItem - valorAprovadoItem);
          }, 0);
    }

    const valorMedidoTotalExibicao = valorMedidoTotal + valorMigracaoPorItem;
    // Saldo: ciclo renovado usa valor_ciclo como base (se definido), mas deve considerar migração por item
    const valorGlobalEfetivo =
      dataRenovacao && valorCiclo ? valorCiclo : valorGlobal;
    const saldoDisponivel = dataRenovacao
      ? Math.max(
          0,
          valorGlobalEfetivo - valorComprometido - valorMigracaoPorItem,
        )
      : Math.max(
          0,
          valorGlobal -
            valorExecAnterior -
            valorComprometido -
            valorMigracaoPorItem,
        );

    return {
      contrato_id: contratoId,
      fluxo_os: fluxoOs,
      valor_global: valorGlobalEfetivo,
      valor_global_contrato: valorGlobal,
      valor_ciclo: valorCiclo,
      valor_executado_anterior: dataRenovacao ? 0 : valorExecAnterior,
      valor_medido_total: valorMedidoTotalExibicao,
      valor_comprometido_total: valorComprometido,
      valor_em_analise: valorEmAnalise,
      saldo_disponivel: saldoDisponivel,
      percentual_fisico_total: Math.min(percentualFisicoTotal, 100),
      etapas_comprometidas: etapasComprometidas,
      itens_etapa_medidos: itensEtapaMedidos,
      itens_comprometidos: itensComprometidos,
      total_etapas: etapas.length,
      etapas_concluidas: etapas.filter(
        (e) => e.status === StatusEtapaCronograma.CONCLUIDA,
      ).length,
      total_medicoes: medicoes.length,
      medicoes_aprovadas: medicoesAprovadas.length,
      pendentes_ateste: pendentesAteste,
      pendentes_aprovacao: pendentesAprovacao,
      os_ativa: osAtiva,
      total_os: todasOS.length,
    };
  }

  // ============================================================================
  // RESUMO FISCAL — Painel do Fiscal
  // ============================================================================

  /**
   * Retorna contratos com modalidades que suportam medição do órgão,
   * com contagem de medições por status para o painel do fiscal.
   */
  async resumoFiscalPorContrato(orgaoId: string): Promise<any[]> {
    const contratos = await this.contratoRepository
      .createQueryBuilder('c')
      .where('c.orgao_id = :orgaoId', { orgaoId })
      .andWhere(this.FILTRO_CONTRATO_COM_MEDICAO, {
        modalidades: this.MODALIDADES_COM_MEDICAO,
      })
      .orderBy('c.created_at', 'DESC')
      .getMany();

    const resultado = [];
    for (const contrato of contratos) {
      const medicoes = await this.medicaoRepository.find({
        where: { contrato_id: contrato.id },
      });

      const submetidas = medicoes.filter(
        (m) => m.status === StatusMedicao.SUBMETIDA,
      ).length;
      const parcialmenteAtestadas = medicoes.filter(
        (m) => m.status === StatusMedicao.PARCIALMENTE_ATESTADA,
      ).length;
      const aguardandoAprovacao = medicoes.filter(
        (m) => m.status === StatusMedicao.AGUARDANDO_APROVACAO,
      ).length;
      const aprovadas = medicoes.filter(
        (m) => m.status === StatusMedicao.APROVADA,
      ).length;
      const total = medicoes.length;

      resultado.push({
        id: contrato.id,
        numero_contrato: contrato.numero_contrato,
        objeto: contrato.objeto,
        modalidade_execucao: contrato.modalidade_execucao,
        fornecedor_nome: contrato.fornecedor_razao_social,
        fornecedor_cnpj: contrato.fornecedor_cnpj,
        valor_global: Number(contrato.valor_global),
        fiscal_nome: contrato.fiscal_nome,
        status: contrato.status,
        total_medicoes: total,
        submetidas,
        parcialmente_atestadas: parcialmenteAtestadas,
        aguardando_aprovacao: aguardandoAprovacao,
        aprovadas,
        pendentes_ateste: submetidas + parcialmenteAtestadas,
      });
    }

    return resultado;
  }

  /**
   * Resumo fiscal por contrato com indicador de "enviou medição no mês".
   * Mesmo retorno de resumoFiscalPorContrato + enviou_mes (e opcionalmente medicao_id/numero_medicao).
   * mesReferencia no formato YYYY-MM.
   * Inclui apenas contratos cuja vigência (data_vigencia_inicio a data_vigencia_fim) contém o mês selecionado.
   */
  async resumoFiscalPorContratoComMes(
    orgaoId: string,
    mesReferencia: string,
  ): Promise<any[]> {
    const [anoStr, mesStr] = mesReferencia.split('-');
    const ano = parseInt(anoStr || '0', 10);
    const mes = parseInt(mesStr || '0', 10);
    if (!ano || !mes || mes < 1 || mes > 12) {
      throw new BadRequestException(
        'mes_referencia deve ser no formato YYYY-MM',
      );
    }
    const primeiroDia = new Date(ano, mes - 1, 1);
    const ultimoDia = new Date(ano, mes, 0);

    // Contratos com solicitação enviada para este mês (para solicitou_mes)
    const solicitacoesMes = await this.mensagemSolicitacaoRepository.find({
      where: { orgao_id: orgaoId, mes_referencia: mesReferencia },
      select: ['contrato_id'],
    });
    const contratosSolicitados = new Set(
      solicitacoesMes.map((s) => s.contrato_id),
    );

    const contratos = await this.contratoRepository
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.fornecedor', 'f')
      .where('c.orgao_id = :orgaoId', { orgaoId })
      .andWhere(this.FILTRO_CONTRATO_COM_MEDICAO, {
        modalidades: this.MODALIDADES_COM_MEDICAO,
      })
      .orderBy('c.created_at', 'DESC')
      .getMany();

    const resultado = [];
    for (const contrato of contratos) {
      // Só incluir contratos cuja vigência contém o mês de referência
      const vigenciaInicio =
        contrato.data_vigencia_inicio instanceof Date
          ? contrato.data_vigencia_inicio
          : new Date(contrato.data_vigencia_inicio as any);
      const vigenciaFim =
        contrato.data_vigencia_fim instanceof Date
          ? contrato.data_vigencia_fim
          : new Date(contrato.data_vigencia_fim as any);
      if (vigenciaInicio > ultimoDia || vigenciaFim < primeiroDia) {
        continue; // mês fora da vigência do contrato
      }
      const medicoes = await this.medicaoRepository.find({
        where: { contrato_id: contrato.id },
      });

      const submetidas = medicoes.filter(
        (m) => m.status === StatusMedicao.SUBMETIDA,
      ).length;
      const parcialmenteAtestadas = medicoes.filter(
        (m) => m.status === StatusMedicao.PARCIALMENTE_ATESTADA,
      ).length;
      const aguardandoAprovacao = medicoes.filter(
        (m) => m.status === StatusMedicao.AGUARDANDO_APROVACAO,
      ).length;
      const aprovadas = medicoes.filter(
        (m) => m.status === StatusMedicao.APROVADA,
      ).length;
      const total = medicoes.length;

      let enviou_mes = false;
      let medicao_id: string | null = null;
      let numero_medicao: number | null = null;
      const numero_medicoes_mes: number[] = [];
      let valor_medicoes_mes = 0;

      for (const m of medicoes) {
        const inicio =
          m.periodo_inicio instanceof Date
            ? m.periodo_inicio
            : new Date(m.periodo_inicio as any);
        const fim =
          m.periodo_fim instanceof Date
            ? m.periodo_fim
            : new Date(m.periodo_fim as any);
        if (inicio <= ultimoDia && fim >= primeiroDia) {
          enviou_mes = true;
          if (!medicao_id) {
            medicao_id = m.id;
            numero_medicao = m.numero_medicao;
          }
          numero_medicoes_mes.push(m.numero_medicao);
          valor_medicoes_mes += Number(m.valor_medido) || 0;
        }
      }

      const fornecedor = (contrato as any).fornecedor;
      const fornecedor_telefone =
        fornecedor?.representante_telefone || fornecedor?.telefone || null;

      resultado.push({
        id: contrato.id,
        numero_contrato: contrato.numero_contrato,
        objeto: contrato.objeto,
        modalidade_execucao: contrato.modalidade_execucao,
        fornecedor_nome: contrato.fornecedor_razao_social,
        fornecedor_cnpj: contrato.fornecedor_cnpj,
        fornecedor_telefone,
        valor_global: Number(contrato.valor_global),
        fiscal_nome: contrato.fiscal_nome,
        status: contrato.status,
        total_medicoes: total,
        submetidas,
        parcialmente_atestadas: parcialmenteAtestadas,
        aguardando_aprovacao: aguardandoAprovacao,
        aprovadas,
        pendentes_ateste: submetidas + parcialmenteAtestadas,
        enviou_mes,
        solicitou_mes: contratosSolicitados.has(contrato.id),
        medicao_id,
        numero_medicao,
        numero_medicoes_mes,
        valor_medicoes_mes,
      });
    }

    return resultado;
  }

  /**
   * Dispara notificação ao fornecedor e persiste mensagem (histórico + caixa de entrada).
   * Chamado após o controller validar que o contrato pertence ao órgão e é MEDICAO.
   */
  async solicitarMedicao(
    contratoId: string,
    mesReferencia: string,
    fiscalNome: string,
    solicitadoPorId: string,
    mensagem?: string,
    enviarWhatsapp?: boolean,
    telefoneOverride?: string,
  ): Promise<{
    message: string;
    whatsapp_tentado?: boolean;
    whatsapp_telefone?: string | null;
  }> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (!(await this.contratoAceitaMedicao(contrato))) {
      throw new BadRequestException('Contrato não suporta medições');
    }

    const destinatarios = await this.getFornecedorDestinatario(contrato);
    if (destinatarios.length === 0) {
      throw new BadRequestException(
        'Contrato sem fornecedor vinculado para notificação',
      );
    }

    const [ano, mes] = mesReferencia.split('-');
    const mesAnoLabel = mes && ano ? `${mes}/${ano}` : mesReferencia;
    const textoPadrao = `Solicitamos o envio da medição referente a ${mesAnoLabel}.`;
    const mensagemCompleta = mensagem?.trim()
      ? `${textoPadrao}\n\nMensagem do fiscal: ${mensagem.trim()}`
      : textoPadrao;
    const titulo = `Solicitação de medição – ${contrato.numero_contrato}`;

    // Persistir mensagem (histórico órgão + caixa de entrada fornecedor)
    const msg = this.mensagemSolicitacaoRepository.create({
      contrato_id: contratoId,
      orgao_id: contrato.orgao_id,
      fornecedor_id: contrato.fornecedor_id,
      mes_referencia: mesReferencia,
      titulo,
      mensagem: mensagemCompleta,
      solicitado_por: solicitadoPorId,
      solicitado_por_nome: fiscalNome,
    });
    await this.mensagemSolicitacaoRepository.save(msg);

    const destinatariosComOverride = telefoneOverride?.trim()
      ? destinatarios.map((d) => ({ ...d, telefone: telefoneOverride.trim() }))
      : destinatarios;

    const telefoneWhatsapp = destinatariosComOverride[0]?.telefone || null;

    await this.notificacoesService.notificarSolicitacaoMedicao(
      contrato.orgao_id,
      contrato.numero_contrato,
      contrato.id,
      mesReferencia,
      fiscalNome,
      mensagem?.trim() || undefined,
      destinatariosComOverride,
      enviarWhatsapp,
      undefined,
      contrato.fornecedor_razao_social,
    );

    this.logger.log(
      `Solicitação de medição enviada: contrato ${contrato.numero_contrato}, mês ${mesReferencia}`,
    );
    return {
      message: 'Solicitação enviada ao fornecedor com sucesso',
      whatsapp_tentado: !!enviarWhatsapp,
      whatsapp_telefone: enviarWhatsapp ? telefoneWhatsapp : null,
    };
  }

  /**
   * Lista histórico de solicitações enviadas pelo órgão (para o painel do fiscal).
   */
  async listarSolicitacoesEnviadas(
    orgaoId: string,
    contratoId?: string,
  ): Promise<any[]> {
    const qb = this.mensagemSolicitacaoRepository
      .createQueryBuilder('m')
      .leftJoinAndSelect('m.contrato', 'c')
      .where('m.orgao_id = :orgaoId', { orgaoId })
      .orderBy('m.created_at', 'DESC');

    if (contratoId) {
      qb.andWhere('m.contrato_id = :contratoId', { contratoId });
    }

    const list = await qb.getMany();
    return list.map((m) => ({
      id: m.id,
      contrato_id: m.contrato_id,
      numero_contrato: (m as any).contrato?.numero_contrato,
      fornecedor_nome: (m as any).contrato?.fornecedor_razao_social,
      mes_referencia: m.mes_referencia,
      titulo: m.titulo,
      mensagem: m.mensagem,
      solicitado_por_nome: m.solicitado_por_nome,
      created_at:
        m.created_at instanceof Date
          ? m.created_at.toISOString()
          : m.created_at,
      lida: m.lida,
      lida_em: m.lida_em,
    }));
  }

  /**
   * Lista mensagens de solicitação de medição recebidas pelo fornecedor (caixa de entrada).
   */
  async listarMensagensRecebidas(fornecedorId: string): Promise<any[]> {
    const mensagens = await this.mensagemSolicitacaoRepository.find({
      where: { fornecedor_id: fornecedorId },
      relations: ['contrato', 'contrato.orgao'],
      order: { created_at: 'DESC' },
    });
    return mensagens.map((m) => ({
      id: m.id,
      contrato_id: m.contrato_id,
      numero_contrato: (m as any).contrato?.numero_contrato,
      orgao_nome: (m as any).contrato?.orgao?.nome,
      mes_referencia: m.mes_referencia,
      titulo: m.titulo,
      mensagem: m.mensagem,
      solicitado_por_nome: m.solicitado_por_nome,
      created_at:
        m.created_at instanceof Date
          ? m.created_at.toISOString()
          : m.created_at,
      lida: m.lida,
      lida_em: m.lida_em,
    }));
  }

  /**
   * Busca uma mensagem e marca como lida (para o fornecedor).
   */
  async buscarMensagemEMarcarComoLida(
    mensagemId: string,
    fornecedorId: string,
  ): Promise<any> {
    const m = await this.mensagemSolicitacaoRepository.findOne({
      where: { id: mensagemId },
      relations: ['contrato', 'contrato.orgao'],
    });
    if (!m) throw new NotFoundException('Mensagem não encontrada');
    if (m.fornecedor_id !== fornecedorId) {
      throw new ForbiddenException('Você não tem acesso a esta mensagem');
    }
    if (!m.lida) {
      m.lida = true;
      m.lida_em = new Date();
      await this.mensagemSolicitacaoRepository.save(m);
    }
    return {
      id: m.id,
      contrato_id: m.contrato_id,
      numero_contrato: m.contrato?.numero_contrato,
      orgao_nome: (m.contrato as any)?.orgao?.nome,
      mes_referencia: m.mes_referencia,
      titulo: m.titulo,
      mensagem: m.mensagem,
      solicitado_por_nome: m.solicitado_por_nome,
      created_at: m.created_at,
      lida: m.lida,
      lida_em: m.lida_em,
    };
  }

  /**
   * Renumera as medições do contrato na ordem da competência. Necessário
   * depois de lançamentos retroativos: eles entram com o próximo número livre,
   * e a medição mais recente acaba como nº 1. Com `simular`, só mostra o que
   * mudaria. Os boletins são apagados para sair com a numeração nova.
   */
  async reordenarMedicoesPorCompetencia(
    contratoId: string,
    orgaoId: string,
    usuarioNome: string,
    simular = false,
  ): Promise<{
    alteracoes: Array<{
      id: string;
      numero_atual: number;
      numero_novo: number;
      competencia: string | null;
      periodo_inicio: string | null;
      status: string;
      valor_medido: number;
    }>;
    total_medicoes: number;
    aplicado: boolean;
  }> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException('Você não tem acesso a este contrato');
    }

    const medicoes = await this.medicaoRepository.find({
      where: { contrato_id: contratoId },
      order: { numero_medicao: 'ASC' },
    });
    const novas = renumerarPorCompetencia(
      medicoes.map((m) => ({
        id: m.id,
        numero_medicao: Number(m.numero_medicao),
        periodo_inicio: m.periodo_inicio as any,
        competencia: (m as any).competencia,
        created_at: m.created_at as any,
      })),
    );
    const porId = new Map(medicoes.map((m) => [m.id, m]));
    const alteracoes = novas.map((n) => {
      const m = porId.get(n.id)!;
      return {
        ...n,
        competencia: ((m as any).competencia as string) || null,
        periodo_inicio: m.periodo_inicio ? String(m.periodo_inicio).slice(0, 10) : null,
        status: String(m.status),
        valor_medido: Number(m.valor_medido || 0),
      };
    });

    if (simular || alteracoes.length === 0) {
      return { alteracoes, total_medicoes: medicoes.length, aplicado: false };
    }

    await this.medicaoRepository.manager.transaction(async (manager) => {
      const repo = manager.getRepository(Medicao);
      // Passo 1: números temporários (negativos) para não colidir no caminho
      for (const n of novas) {
        await repo.update(n.id, { numero_medicao: -n.numero_novo } as any);
      }
      // Passo 2: número definitivo + boletim a regerar
      for (const n of novas) {
        await repo.update(n.id, {
          numero_medicao: n.numero_novo,
          boletim_pdf_url: null,
        } as any);
      }
    });

    await this.recalcularAcumuladosMedicoesAprovadas(contratoId);

    const resumo = alteracoes
      .map((a) => `${a.numero_atual}ª → ${a.numero_novo}ª (${a.competencia || a.periodo_inicio || '-'})`)
      .join('; ');
    await this.historicoContratoRepository.save(
      this.historicoContratoRepository.create({
        contrato_id: contratoId,
        tipo_acao: 'MEDICAO_REORDENADA',
        descricao: `Medições renumeradas pela competência por ${usuarioNome}: ${resumo}`,
        usuario_nome: usuarioNome,
      } as any),
    );
    this.logger.log(
      `[reordenar-medicoes] Contrato ${contrato.numero_contrato}: ${resumo} (por ${usuarioNome})`,
    );

    return { alteracoes, total_medicoes: medicoes.length, aplicado: true };
  }

  /**
   * Ação de suporte: refaz o retrato congelado (execução fiscal/financeira) de
   * TODAS as medições aprovadas do contrato com as regras atuais, e zera os
   * PDFs para serem gerados de novo. Caso 051/2023 4ºAD: a 9ª foi aprovada em
   * 22/09 com o cálculo antigo (221 un / R$ 1.136.569,85); a regra mudou no
   * dia seguinte e "Regenerar PDF" só redesenhava o retrato velho.
   */
  async recalcularRetratosAprovados(
    contratoId: string,
    orgaoId: string,
    usuarioNome: string,
  ): Promise<{ recalculadas: number; numeros: number[] }> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException('Contrato de outro órgão');
    }

    const aprovadas = await this.medicaoRepository.find({
      where: { contrato_id: contratoId, status: StatusMedicao.APROVADA },
      order: { numero_medicao: 'ASC' },
      select: ['id', 'numero_medicao'],
    });
    if (aprovadas.length === 0) return { recalculadas: 0, numeros: [] };

    await this.recalcularAcumuladosMedicoesAprovadas(contratoId);

    // PDF antigo fora: o próximo "abrir boletim" gera com o retrato novo
    for (const m of aprovadas) {
      const caminho = this.getBoletimPdfPath(m.id);
      try {
        if (fs.existsSync(caminho)) fs.unlinkSync(caminho);
      } catch (e) {
        this.logger.warn(`Não foi possível apagar o PDF da medição ${m.id}: ${(e as any).message}`);
      }
    }
    await this.medicaoRepository.update(
      { contrato_id: contratoId, status: StatusMedicao.APROVADA },
      { boletim_pdf_url: null } as any,
    );

    const numeros = aprovadas.map((m) => Number(m.numero_medicao));
    await this.historicoContratoRepository.save(
      this.historicoContratoRepository.create({
        contrato_id: contratoId,
        tipo_acao: 'EDITADO',
        descricao:
          `Retratos das medições aprovadas (${numeros.join(', ')}) recalculados pelo suporte ` +
          `com as regras atuais, por ${usuarioNome}; boletins serão gerados de novo`,
        usuario_nome: usuarioNome,
      } as any),
    );
    this.logger.log(
      `[recalcular-retratos] Contrato ${contrato.numero_contrato}: ${aprovadas.length} medição(ões) (por ${usuarioNome})`,
    );
    return { recalculadas: aprovadas.length, numeros };
  }

  private async recalcularAcumuladosMedicoesAprovadas(
    contratoId: string,
  ): Promise<void> {
    const medicoesAprovadas = await this.medicaoRepository.find({
      where: { contrato_id: contratoId, status: StatusMedicao.APROVADA },
      order: { numero_medicao: 'ASC' },
    });
    // Renovação de ciclo: o retrato de medição do ciclo anterior não muda com
    // aprovações do ciclo novo (ver retrato-ciclo-anterior.util)
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
      select: ['id', 'data_renovacao_ciclo'],
    });

    let acumuladoCentavos = 0;
    for (const medicao of medicoesAprovadas) {
      const valorMedicaoCentavos = Math.round(
        (Number(medicao.valor_medido) || 0) * 100,
      );

      medicao.valor_acumulado_anterior =
        centavosParaReaisTrunc2(acumuladoCentavos) as any;
      medicao.valor_acumulado_atual = centavosParaReaisTrunc2(
        acumuladoCentavos + valorMedicaoCentavos,
      ) as any;

      const congelado = retratoDeCicloAnteriorCongelado(
        medicao.periodo_inicio as any,
        (contrato as any)?.data_renovacao_ciclo,
        Array.isArray((medicao.execucao_financeira as any)?.itens) &&
          (medicao.execucao_financeira as any).itens.length > 0,
      );
      if (!congelado) {
        try {
          const execucaoFinanceira =
            await this.calcularExecucaoFinanceiraFornecedor(
              contratoId,
              medicao.id,
            );
          medicao.execucao_fiscal =
            execucaoFinanceira?.execucao_fiscal || (null as any);
          medicao.execucao_financeira = execucaoFinanceira
            ? (this.montarSnapshotExecucaoFinanceira(execucaoFinanceira) as any)
            : (null as any);
        } catch (error) {
          this.logger.warn(
            `Erro ao recalcular acumulados da medicao ${medicao.id}: ${(error as any).message}`,
          );
        }
      }

      await this.medicaoRepository.save(medicao);
      acumuladoCentavos += valorMedicaoCentavos;
    }
  }
  // ============================================================================
  // HELPERS
  // ============================================================================

  /**
   * Soma valor_medido de todas as medições que "comprometem" o saldo do contrato.
   * Inclui: SUBMETIDA, AGUARDANDO_ATESTE, PARCIALMENTE_ATESTADA, AGUARDANDO_APROVACAO, APROVADA.
   * Exclui: RASCUNHO, DEVOLVIDA, REJEITADA (essas não comprometem saldo).
   * Se excludeMedicaoId for informado, exclui essa medição (para validar resubmissão).
   */
  private async somarValorMedicoesComprometidas(
    contratoId: string,
    excludeMedicaoId?: string,
  ): Promise<number> {
    const statusComprometidos = [
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.PARCIALMENTE_ATESTADA,
      StatusMedicao.AGUARDANDO_APROVACAO,
      StatusMedicao.APROVADA,
    ];

    const qb = this.medicaoRepository
      .createQueryBuilder('m')
      .select('COALESCE(SUM(m.valor_medido), 0)', 'total')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status IN (:...status)', { status: statusComprometidos });

    if (excludeMedicaoId) {
      qb.andWhere('m.id != :excludeId', { excludeId: excludeMedicaoId });
    }

    const result = await qb.getRawOne<{ total: string }>();
    return Number(result?.total ?? 0);
  }

  /**
   * Soma valor_medido das medições comprometidas do ciclo atual (a partir de dataRenovacao).
   * Se excludeMedicaoId for informado, exclui essa medição.
   */
  private async somarValorMedicoesComprometidasCiclo(
    contratoId: string,
    dataRenovacao: Date,
    excludeMedicaoId?: string,
  ): Promise<number> {
    const statusComprometidos = [
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.PARCIALMENTE_ATESTADA,
      StatusMedicao.AGUARDANDO_APROVACAO,
      StatusMedicao.APROVADA,
    ];

    const qb = this.medicaoRepository
      .createQueryBuilder('m')
      .select('COALESCE(SUM(m.valor_medido), 0)', 'total')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status IN (:...status)', { status: statusComprometidos })
      .andWhere('m.periodo_inicio >= :dataRenovacao', { dataRenovacao });

    if (excludeMedicaoId) {
      qb.andWhere('m.id != :excludeId', { excludeId: excludeMedicaoId });
    }

    const result = await qb.getRawOne<{ total: string }>();
    return Number(result?.total ?? 0);
  }

  /**
   * Calcula o percentual comprometido POR ETAPA, considerando medições em trânsito.
   * Retorna um Map<etapa_id, percentual_comprometido_em_transito>.
   * Isso é necessário porque etapa.percentual_executado só reflete medições APROVADAS.
   * Se excludeMedicaoId for informado, exclui essa medição (para validar resubmissão).
   */
  private async calcularPercentualComprometidoPorEtapa(
    contratoId: string,
    excludeMedicaoId?: string,
  ): Promise<Map<string, number>> {
    const statusEmTransito = [
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.PARCIALMENTE_ATESTADA,
      StatusMedicao.AGUARDANDO_APROVACAO,
    ];

    const qb = this.itemMedicaoRepository
      .createQueryBuilder('im')
      .select('im.etapa_id', 'etapa_id')
      .addSelect(
        'COALESCE(SUM(im.percentual_executado_atual), 0)',
        'total_percentual',
      )
      .innerJoin('im.medicao', 'm')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status IN (:...status)', { status: statusEmTransito })
      .groupBy('im.etapa_id');

    if (excludeMedicaoId) {
      qb.andWhere('m.id != :excludeId', { excludeId: excludeMedicaoId });
    }

    const results = await qb.getRawMany<{
      etapa_id: string;
      total_percentual: string;
    }>();

    const mapa = new Map<string, number>();
    for (const row of results) {
      mapa.set(row.etapa_id, Number(row.total_percentual));
    }
    return mapa;
  }

  /**
   * Calcula o valor comprometido POR ETAPA em medicoes em transito.
   * Usado para validar saldo financeiro sem depender de percentual arredondado.
   */
  private async calcularValorComprometidoPorEtapa(
    contratoId: string,
    excludeMedicaoId?: string,
  ): Promise<Map<string, number>> {
    const statusEmTransito = [
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.PARCIALMENTE_ATESTADA,
      StatusMedicao.AGUARDANDO_APROVACAO,
    ];

    const qb = this.itemMedicaoRepository
      .createQueryBuilder('im')
      .select('im.etapa_id', 'etapa_id')
      .addSelect('COALESCE(SUM(im.valor_medido), 0)', 'total_valor')
      .innerJoin('im.medicao', 'm')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status IN (:...status)', { status: statusEmTransito })
      .groupBy('im.etapa_id');

    if (excludeMedicaoId) {
      qb.andWhere('m.id != :excludeId', { excludeId: excludeMedicaoId });
    }

    const results = await qb.getRawMany<{
      etapa_id: string;
      total_valor: string;
    }>();

    const mapa = new Map<string, number>();
    for (const row of results) {
      mapa.set(row.etapa_id, Number(row.total_valor));
    }
    return mapa;
  }

  private extrairItensEtapaMedidosObservacoes(
    observacoes?: string | null,
  ): string[] {
    if (!observacoes) return [];
    try {
      const parsed = JSON.parse(observacoes);
      return Array.isArray(parsed?.itens_etapa_medidos)
        ? parsed.itens_etapa_medidos.filter(Boolean)
        : [];
    } catch {
      return [];
    }
  }

  private async calcularItensEtapaMedidosComprometidos(
    contratoId: string,
    excludeMedicaoId?: string,
    dataCorteCiclo?: Date | null,
  ): Promise<Map<string, Set<string>>> {
    const statusComprometidos = [
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.PARCIALMENTE_ATESTADA,
      StatusMedicao.AGUARDANDO_APROVACAO,
      StatusMedicao.APROVADA,
    ];

    const qb = this.itemMedicaoRepository
      .createQueryBuilder('im')
      .select('im.etapa_id', 'etapa_id')
      .addSelect('im.observacoes', 'observacoes')
      .innerJoin('im.medicao', 'm')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status IN (:...status)', { status: statusComprometidos });

    if (excludeMedicaoId) {
      qb.andWhere('m.id != :excludeId', { excludeId: excludeMedicaoId });
    }
    if (dataCorteCiclo) {
      qb.andWhere('m.periodo_inicio >= :dataCorteCiclo', { dataCorteCiclo });
    }

    const results = await qb.getRawMany<{
      etapa_id: string;
      observacoes: string | null;
    }>();

    const mapa = new Map<string, Set<string>>();
    for (const row of results) {
      const ids = this.extrairItensEtapaMedidosObservacoes(row.observacoes);
      if (ids.length === 0) continue;
      const set = mapa.get(row.etapa_id) || new Set<string>();
      ids.forEach((id) => set.add(id));
      mapa.set(row.etapa_id, set);
    }
    return mapa;
  }

  /** Quantidade comprometida por item do cronograma em medicoes em transito. */
  private async calcularQuantidadeComprometidaPorItem(
    contratoId: string,
    excludeMedicaoId?: string,
    dataCorteCiclo?: Date | null,
  ): Promise<Map<string, number>> {
    const statusEmTransito = [
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.PARCIALMENTE_ATESTADA,
      StatusMedicao.AGUARDANDO_APROVACAO,
    ];

    const qb = this.itemMedicaoItemRepository
      .createQueryBuilder('imi')
      .select('imi.item_cronograma_id', 'item_cronograma_id')
      .addSelect('COALESCE(SUM(imi.quantidade_medida), 0)', 'total_quantidade')
      .innerJoin('imi.medicao', 'm')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status IN (:...status)', { status: statusEmTransito })
      .groupBy('imi.item_cronograma_id');

    if (excludeMedicaoId) {
      qb.andWhere('m.id != :excludeId', { excludeId: excludeMedicaoId });
    }
    if (dataCorteCiclo) {
      // Comparar como data 'YYYY-MM-DD' (UTC). Passar o objeto Date direto fazia
      // o driver aplicar o fuso (-3h), recuando o corte em 1 dia e incluindo
      // medições do dia anterior no ciclo (ex.: corte 02/06 incluía a de 01/06).
      const corteIso = dataCorteCiclo.toISOString().slice(0, 10);
      qb.andWhere('m.periodo_inicio >= :dataCorteCiclo', {
        dataCorteCiclo: corteIso,
      });
    }

    const results = await qb.getRawMany<{
      item_cronograma_id: string;
      total_quantidade: string;
    }>();

    const mapa = new Map<string, number>();
    for (const row of results) {
      mapa.set(row.item_cronograma_id, Number(row.total_quantidade));
    }
    return mapa;
  }

  /**
   * Quantidades consumidas por OS marcadas como ATENDIDAS FORA DO SISTEMA
   * (paga sem medição) dentro do ciclo vigente — ver `consumo-ciclo.util.ts`.
   * Só faz sentido quando há corte de ciclo: sem ciclo, o consumo dessas OS já
   * está em `itens_cronograma.quantidade_medida`.
   */
  private async calcularQuantidadeForaSistemaPorItem(
    contratoId: string,
    dataCorteCiclo: Date,
  ): Promise<Map<string, number>> {
    const corteIso = dataCorteCiclo.toISOString().slice(0, 10);
    const linhas: LinhaItemOsForaSistema[] = await this.requisicaoRepository.manager.query(
      `SELECT rio.item_cronograma_id,
              rio.quantidade_solicitada,
              rio.meses_solicitados,
              ic.unidade_medida
         FROM requisicao_itens_os rio
         JOIN requisicoes r ON r.id = rio.requisicao_id
         JOIN itens_cronograma ic ON ic.id = rio.item_cronograma_id
        WHERE r.contrato_id = $1
          AND r.tipo = 'ORDEM_SERVICO'
          AND r.consumo_fora_sistema_em IS NOT NULL
          AND r.status = 'ATENDIDA'
          AND rio.item_cronograma_id IS NOT NULL
          AND r.data_solicitacao >= $2`,
      [contratoId, corteIso],
    );
    return agruparConsumoForaSistema(linhas);
  }

  private async calcularQuantidadeAprovadaPorItem(
    contratoId: string,
    dataCorteCiclo?: Date | null,
  ): Promise<Map<string, number>> {
    const qb = this.itemMedicaoItemRepository
      .createQueryBuilder('imi')
      .select('imi.item_cronograma_id', 'item_cronograma_id')
      .addSelect('COALESCE(SUM(imi.quantidade_medida), 0)', 'total_quantidade')
      .innerJoin('imi.medicao', 'm')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status = :status', { status: StatusMedicao.APROVADA })
      .groupBy('imi.item_cronograma_id');

    if (dataCorteCiclo) {
      // Comparar como data 'YYYY-MM-DD' (UTC). Passar o objeto Date direto fazia
      // o driver aplicar o fuso (-3h), recuando o corte em 1 dia e incluindo
      // medições do dia anterior no ciclo (ex.: corte 02/06 incluía a de 01/06).
      const corteIso = dataCorteCiclo.toISOString().slice(0, 10);
      qb.andWhere('m.periodo_inicio >= :dataCorteCiclo', {
        dataCorteCiclo: corteIso,
      });
    }

    const results = await qb.getRawMany<{
      item_cronograma_id: string;
      total_quantidade: string;
    }>();

    const mapa = new Map<string, number>();
    for (const row of results) {
      mapa.set(row.item_cronograma_id, Number(row.total_quantidade));
    }

    // Dentro de um ciclo, as OS pagas por fora (atendidas fora do sistema) também
    // consomem saldo: elas não geram itens_medicao_item e deixam de ser
    // "comprometidas" ao virar ATENDIDA, então precisam ser somadas aqui.
    // Sem dupla contagem: uma OS com medição ativa não pode ser marcada como
    // atendida fora do sistema (validado em RequisicaoService.atenderForaDoSistema).
    if (dataCorteCiclo) {
      const foraSistema = await this.calcularQuantidadeForaSistemaPorItem(
        contratoId,
        dataCorteCiclo,
      );
      return somarMapasConsumo(mapa, foraSistema);
    }
    return mapa;
  }

  /** Valor medido APROVADO por etapa (opcionalmente filtrado pelo ciclo atual via dataCorteCiclo). */
  private async calcularValorAprovadoPorEtapa(
    contratoId: string,
    dataCorteCiclo?: Date | null,
  ): Promise<Map<string, number>> {
    const qb = this.itemMedicaoRepository
      .createQueryBuilder('im')
      .select('im.etapa_id', 'etapa_id')
      .addSelect('COALESCE(SUM(im.valor_medido), 0)', 'total_valor')
      .innerJoin('im.medicao', 'm')
      .where('m.contrato_id = :contratoId', { contratoId })
      .andWhere('m.status = :status', { status: StatusMedicao.APROVADA })
      .groupBy('im.etapa_id');

    if (dataCorteCiclo) {
      // Comparar como data 'YYYY-MM-DD' (UTC). Passar o objeto Date direto fazia
      // o driver aplicar o fuso (-3h), recuando o corte em 1 dia e incluindo
      // medições do dia anterior no ciclo (ex.: corte 02/06 incluía a de 01/06).
      const corteIso = dataCorteCiclo.toISOString().slice(0, 10);
      qb.andWhere('m.periodo_inicio >= :dataCorteCiclo', {
        dataCorteCiclo: corteIso,
      });
    }

    const results = await qb.getRawMany<{ etapa_id: string; total_valor: string }>();
    const mapa = new Map<string, number>();
    for (const row of results) {
      mapa.set(row.etapa_id, Number(row.total_valor));
    }
    return mapa;
  }

  /**
   * Consumo (quantidade medida APROVADA) por item do cronograma considerando o
   * CICLO ATUAL do contrato (reseta no novo período via data_renovacao_ciclo).
   * Retorna null quando o contrato NÃO tem renovação de ciclo — nesse caso o
   * chamador deve usar o quantidade_medida acumulado (padrão, sem regressão).
   */
  async getConsumoCicloPorItem(
    contratoId: string,
  ): Promise<Map<string, number> | null> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    const dataRenovacao = contrato
      ? this.obterDataRenovacaoCiclo(contrato)
      : null;
    if (!dataRenovacao) return null;
    return this.calcularQuantidadeAprovadaPorItem(contratoId, dataRenovacao);
  }

  /**
   * Consumo (valor medido APROVADO) por etapa do cronograma considerando o
   * CICLO ATUAL do contrato. Retorna null quando não há renovação de ciclo.
   */
  async getConsumoCicloPorEtapa(
    contratoId: string,
  ): Promise<Map<string, number> | null> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    const dataRenovacao = contrato
      ? this.obterDataRenovacaoCiclo(contrato)
      : null;
    if (!dataRenovacao) return null;
    return this.calcularValorAprovadoPorEtapa(contratoId, dataRenovacao);
  }

  private async carregarValoresEmAnalisePorReferencia(
    contratoId: string,
    dataCorteCiclo: Date | null,
    medicaoAtual?: Pick<
      Medicao,
      'id' | 'numero_medicao' | 'periodo_inicio' | 'periodo_fim'
    > | null,
  ): Promise<{
    valoresPorEtapa: Map<string, number>;
    valoresPorItem: Map<string, number>;
    quantidadesPorItem: Map<string, number>;
    /** Meses cobertos pelas medições em análise, por item (itens recorrentes). */
    mesesPorItem: Map<string, number>;
  }> {
    const statusEmAnalise = [
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.PARCIALMENTE_ATESTADA,
      StatusMedicao.AGUARDANDO_APROVACAO,
    ];

    let medicoesEmAnalise = await this.medicaoRepository.find({
      where: { contrato_id: contratoId, status: In(statusEmAnalise) },
      select: ['id', 'numero_medicao', 'periodo_inicio', 'periodo_fim'],
      order: { numero_medicao: 'ASC' },
    });

    medicoesEmAnalise = this.filtrarMedicoesPorCiclo(
      medicoesEmAnalise,
      dataCorteCiclo,
    ).filter(
      (medicao) =>
        medicao.id !== medicaoAtual?.id &&
        this.medicaoAteReferencia(medicao, medicaoAtual),
    );

    if (medicoesEmAnalise.length === 0) {
      return {
        valoresPorEtapa: new Map(),
        valoresPorItem: new Map(),
        quantidadesPorItem: new Map(),
        mesesPorItem: new Map(),
      };
    }

    const medicaoIds = medicoesEmAnalise.map((medicao) => medicao.id);
    const medicoesPorId = new Map(
      medicoesEmAnalise.map((medicao) => [medicao.id, medicao] as const),
    );
    const [itensEtapa, itensCronograma] = await Promise.all([
      this.itemMedicaoRepository.find({
        where: { medicao_id: In(medicaoIds) },
        select: ['etapa_id', 'valor_medido'],
      }),
      this.itemMedicaoItemRepository.find({
        where: { medicao_id: In(medicaoIds) },
        relations: ['itemCronograma'],
      } as any),
    ]);

    const valoresPorEtapa = new Map<string, number>();
    for (const item of itensEtapa) {
      const etapaId = item.etapa_id;
      if (!etapaId) continue;
      valoresPorEtapa.set(
        etapaId,
        (valoresPorEtapa.get(etapaId) || 0) + Number(item.valor_medido || 0),
      );
    }

    const valoresPorItem = new Map<string, number>();
    const quantidadesPorItem = new Map<string, number>();
    const mesesPorItem = new Map<string, number>();
    for (const item of itensCronograma) {
      const itemId = (item as any).item_cronograma_id as string | undefined;
      if (!itemId) continue;
      const itemCronograma = (item as any).itemCronograma as
        | ItemCronograma
        | undefined;
      const medicao = medicoesPorId.get((item as any).medicao_id as string);
      const valorArmazenado = Number((item as any).valor_medido);
      const valorCalculadoMensal =
        Number.isFinite(valorArmazenado) && valorArmazenado > 0
          ? valorArmazenado
          : this.calcularValorMensalProporcionalExato(
              itemCronograma,
              Number((item as any).quantidade_medida || 0),
              medicao?.periodo_inicio,
              medicao?.periodo_fim,
            ) ?? 0;
      valoresPorItem.set(
        itemId,
        (valoresPorItem.get(itemId) || 0) + valorCalculadoMensal,
      );
      quantidadesPorItem.set(
        itemId,
        (quantidadesPorItem.get(itemId) || 0) +
          Number((item as any).quantidade_medida || 0),
      );
      if (Number((item as any).quantidade_medida || 0) > 0) {
        mesesPorItem.set(
          itemId,
          (mesesPorItem.get(itemId) || 0) +
            mesesDoPeriodo(medicao?.periodo_inicio, medicao?.periodo_fim),
        );
      }
    }

    return { valoresPorEtapa, valoresPorItem, quantidadesPorItem, mesesPorItem };
  }

  private medicaoAteReferencia(
    medicao: Pick<Medicao, 'numero_medicao' | 'periodo_fim'>,
    referencia?: Pick<Medicao, 'numero_medicao' | 'periodo_fim'> | null,
  ): boolean {
    if (!referencia) return true;

    const numeroMedicao = Number(medicao.numero_medicao);
    const numeroReferencia = Number(referencia.numero_medicao);
    if (Number.isFinite(numeroMedicao) && Number.isFinite(numeroReferencia)) {
      return numeroMedicao <= numeroReferencia;
    }

    if (medicao.periodo_fim && referencia.periodo_fim) {
      return new Date(medicao.periodo_fim) <= new Date(referencia.periodo_fim);
    }

    return true;
  }

  private diaFimComercialUtc(ano: number, mes: number, dia: number): number {
    const ultimoDiaDoMes = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
    return dia === ultimoDiaDoMes ? 30 : Math.min(dia, 30);
  }

  private calcularDiasComercialPeriodo(
    dataInicio: string,
    dataFim: string,
  ): number {
    const inicio = new Date(dataInicio);
    const fim = new Date(dataFim);

    const ano1 = inicio.getUTCFullYear();
    const mes1 = inicio.getUTCMonth();
    const dia1 = inicio.getUTCDate();
    const ano2 = fim.getUTCFullYear();
    const mes2 = fim.getUTCMonth();
    const dia2 = fim.getUTCDate();
    const dia2Com = this.diaFimComercialUtc(ano2, mes2, dia2);

    let dias = 0;
    if (ano1 === ano2 && mes1 === mes2) {
      dias = dia2Com - dia1 + 1;
    } else {
      const diasPrimeiroMes = Math.min(30 - dia1 + 1, 30);
      let mesesCompletos = 0;
      if (ano2 > ano1 || mes2 > mes1 + 1) {
        mesesCompletos = (ano2 - ano1) * 12 + (mes2 - mes1 - 1);
      }
      dias = diasPrimeiroMes + mesesCompletos * 30 + dia2Com;
    }

    return Math.max(0, Math.min(dias, 360));
  }

  private calcularValorMensalProporcionalExato(
    itemCronograma: ItemCronograma | undefined,
    quantidadeMedida: number,
    periodoInicio: Date | string | undefined,
    periodoFim: Date | string | undefined,
  ): number | null {
    const valorUnitario = Number(itemCronograma?.valor_unitario || 0);
    if (
      itemCronograma?.unidade_medida !== 'MENSAL' ||
      valorUnitario <= 0 ||
      !periodoInicio ||
      !periodoFim
    ) {
      return null;
    }

    const diasComerciais = this.calcularDiasComercialPeriodo(
      String(periodoInicio),
      String(periodoFim),
    );
    const quantidadeComercialExata = Math.min(diasComerciais, 30) / 30;
    const quantidadeComercial = Number(quantidadeComercialExata.toFixed(4));
    const quantidadeComercial3 = Number(quantidadeComercialExata.toFixed(3));
    const quantidadeComercial2 = Number(quantidadeComercialExata.toFixed(2));

    const quantidadeSalva = Number(quantidadeMedida || 0);
    const coincideComProporcionalAntigo =
      Math.abs(quantidadeSalva - quantidadeComercial) <= 0.00011 ||
      Math.abs(quantidadeSalva - quantidadeComercial3) <= 0.00011 ||
      Math.abs(quantidadeSalva - quantidadeComercial2) <= 0.00011;

    // Corrige proporcionais gerados automaticamente com 2, 3 ou 4 casas.
    // Entradas manuais realmente diferentes do período continuam preservadas.
    if (!coincideComProporcionalAntigo) {
      return null;
    }

    return truncarMoedaReais2Casas((valorUnitario / 30) * diasComerciais);
  }

  private async corrigirValoresMensaisProporcionaisPersistidos(
    medicao: Medicao,
  ): Promise<Medicao> {
    const statusCorrigiveis = [
      StatusMedicao.RASCUNHO,
      StatusMedicao.DEVOLVIDA,
      StatusMedicao.SUBMETIDA,
      StatusMedicao.AGUARDANDO_ATESTE,
      StatusMedicao.PARCIALMENTE_ATESTADA,
      StatusMedicao.AGUARDANDO_APROVACAO,
    ];

    if (!statusCorrigiveis.includes(medicao.status)) {
      return medicao;
    }

    const itensCronograma = await this.itemMedicaoItemRepository.find({
      where: { medicao_id: medicao.id },
      relations: ['itemCronograma'],
    });

    if (itensCronograma.length === 0) {
      return medicao;
    }

    let houveCorrecao = false;
    for (const item of itensCronograma) {
      const valorCorrigido = this.calcularValorMensalProporcionalExato(
        item.itemCronograma,
        Number(item.quantidade_medida || 0),
        medicao.periodo_inicio,
        medicao.periodo_fim,
      );
      if (valorCorrigido == null) continue;

      const valorAtual = Number(item.valor_medido || 0);
      if (Math.abs(valorAtual - valorCorrigido) <= 0.011) continue;

      item.valor_medido = valorCorrigido as any;
      houveCorrecao = true;
    }

    if (!houveCorrecao) {
      return medicao;
    }

    await this.itemMedicaoItemRepository.save(itensCronograma);

    const itensEtapa = await this.itemMedicaoRepository.find({
      where: { medicao_id: medicao.id },
      select: ['valor_medido'],
    });

    const totalItensCronograma = itensCronograma.reduce(
      (soma, item) => soma + Number(item.valor_medido || 0),
      0,
    );
    const totalItensEtapa = itensEtapa.reduce(
      (soma, item) => soma + Number(item.valor_medido || 0),
      0,
    );
    const novoValorMedido = truncarMoedaReais2Casas(
      totalItensCronograma + totalItensEtapa,
    );

    const updates: Partial<Medicao> = {
      valor_medido: novoValorMedido as any,
      valor_acumulado_atual: truncarMoedaReais2Casas(
        Number(medicao.valor_acumulado_anterior || 0) + novoValorMedido,
      ) as any,
      boletim_pdf_url: null as any,
    };

    const discriminacoes = await this.discriminacaoRepository.find({
      where: { medicao_id: medicao.id },
      order: { numero_item: 'ASC' },
    });

    if (discriminacoes.length > 0 && !(Number(medicao.nota_fiscal_valor) > 0)) {
      const valoresNormalizados = this.normalizarValoresDiscriminacoes(
        discriminacoes.map((disc) => ({
          descricao: disc.descricao,
          valor: Number(disc.valor || 0),
          percentual: Number(disc.percentual || 0),
        })),
        novoValorMedido,
      );

      for (let i = 0; i < discriminacoes.length; i++) {
        discriminacoes[i].valor = valoresNormalizados[i] as any;
      }
      await this.discriminacaoRepository.save(discriminacoes);
    }

    try {
      const execucaoFinanceira =
        await this.calcularExecucaoFinanceiraFornecedor(
          medicao.contrato_id,
          medicao.id,
        );
      updates.execucao_fiscal =
        execucaoFinanceira?.execucao_fiscal || (null as any);
      updates.execucao_financeira = execucaoFinanceira
        ? (this.montarSnapshotExecucaoFinanceira(execucaoFinanceira) as any)
        : (null as any);
    } catch (error) {
      this.logger.warn(
        `Erro ao recalcular snapshot da medição ${medicao.id} durante correção proporcional: ${error.message}`,
      );
    }

    await this.medicaoRepository.update(medicao.id, updates);
    Object.assign(medicao, updates);

    return medicao;
  }

  private readonly MODALIDADES_COM_MEDICAO = [
    ModalidadeExecucao.MEDICAO,
    ModalidadeExecucao.CONTINUADO,
    ModalidadeExecucao.LICENCA,
  ];

  isServicoContinuado(contrato: Contrato): boolean {
    return [ModalidadeExecucao.CONTINUADO, ModalidadeExecucao.LICENCA].includes(
      contrato.modalidade_execucao,
    );
  }

  /**
   * Unidades em que a própria unidade medida é um período — medir o mesmo mês
   * duas vezes duplicaria a execução. Em item cobrado por quantidade (PESSOA,
   * UN, HORA...) quem limita é o saldo de quantidade, não o calendário: um
   * contrato de coffee break pode ter dois eventos e duas notas no mesmo mês.
   */
  private readonly UNIDADES_MEDIDAS_POR_TEMPO = [
    'MENSAL',
    'MES',
    'MÊS',
    'POSTO',
  ];

  private ehUnidadeMedidaPorTempo(unidade?: string | null): boolean {
    if (!unidade) return false;
    const normalizada = unidade.trim().toUpperCase();
    return this.UNIDADES_MEDIDAS_POR_TEMPO.includes(normalizada);
  }

  /** Dos ids informados, devolve só os que são medidos por tempo. */
  private async filtrarItensMedidosPorTempo(
    contratoId: string,
    itemCronogramaIds: string[],
  ): Promise<string[]> {
    if (itemCronogramaIds.length === 0) return [];
    const itens = await this.itemCronogramaRepository.find({
      where: { contrato_id: contratoId, id: In(itemCronogramaIds) },
      select: ['id', 'unidade_medida'],
    });
    return itens
      .filter((item) => this.ehUnidadeMedidaPorTempo(item.unidade_medida))
      .map((item) => item.id);
  }

  private async contratoTemItemMedidoPorTempo(
    contratoId: string,
  ): Promise<boolean> {
    const itens = await this.itemCronogramaRepository.find({
      where: { contrato_id: contratoId },
      select: ['id', 'unidade_medida'],
    });
    return itens.some((item) =>
      this.ehUnidadeMedidaPorTempo(item.unidade_medida),
    );
  }

  private async validarContratoMedicao(
    contratoId: string,
    opcoes: { periodoFim?: string | Date | null; somenteLeitura?: boolean } = {},
  ): Promise<Contrato> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');

    // Vencido/encerrado: consultar sempre pode; medir, só serviço prestado até
    // o fim da vigência (medicao-contrato-vencido.util)
    const POR_VIGENCIA: StatusContrato[] = [StatusContrato.VENCIDO, StatusContrato.ENCERRADO];
    if (POR_VIGENCIA.includes(contrato.status)) {
      if (!opcoes.somenteLeitura) {
        const decisao = medicaoPermitidaEmContratoVencido(contrato, opcoes.periodoFim);
        if (!decisao.permitido) throw new BadRequestException(decisao.motivo);
      }
    }

    const STATUS_BLOQUEADOS: StatusContrato[] = [
      StatusContrato.RESCINDIDO,
      StatusContrato.CANCELADO,
      StatusContrato.SUSPENSO,
    ];
    if (STATUS_BLOQUEADOS.includes(contrato.status)) {
      throw new BadRequestException(
        `Contrato ${contrato.numero_contrato} está com status ${contrato.status}. Não é possível criar ou editar medições.`,
      );
    }

    if (!(await this.contratoAceitaMedicao(contrato))) {
      throw new BadRequestException(
        `Contrato ${contrato.numero_contrato} não suporta medições (modalidade: ${contrato.modalidade_execucao})`,
      );
    }

    return contrato;
  }

  /**
   * Medição vale para as modalidades de medição e, em contrato por item e
   * quantidade, quando há itens pagos por medição (itens-por-medicao.util).
   */
  private async contratoAceitaMedicao(contrato: Contrato): Promise<boolean> {
    if (this.MODALIDADES_COM_MEDICAO.includes(contrato.modalidade_execucao)) return true;
    return (
      contrato.modalidade_execucao === ModalidadeExecucao.ITEM_QUANTIDADE &&
      ItensPorMedicaoService.contratoTemItensPorMedicao(this.contratoRepository.manager, contrato.id)
    );
  }

  /** Filtro SQL dos contratos com medição (alias `c`), para as listas. */
  private readonly FILTRO_CONTRATO_COM_MEDICAO =
    '(c.modalidade_execucao IN (:...modalidades) OR EXISTS (SELECT 1 FROM itens_contrato icm WHERE icm.contrato_id = c.id AND icm.pagamento_por_medicao = true))';

  private async buscarMedicaoCompleta(medicaoId: string): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    await this.corrigirValoresMensaisProporcionaisPersistidos(medicao);

    // Buscar itens baseados em etapa (obras/engenharia)
    const itensEtapa = await this.itemMedicaoRepository.find({
      where: { medicao_id: medicaoId },
      relations: ['etapa'],
    });
    const itensEtapaEnriquecidos = itensEtapa.map((item) => ({
      ...item,
      tipo_item: 'etapa',
      etapa_descricao: item.etapa?.descricao || '',
      etapa_descricao_detalhada: item.etapa?.descricao_detalhada || '',
      etapa_observacoes: item.etapa?.observacoes || '',
      etapa_numero: item.etapa?.numero_etapa || 0,
      etapa_valor_previsto: item.etapa ? Number(item.etapa.valor_previsto) : 0,
      etapa_valor_executado: item.etapa ? Number(item.etapa.valor_executado) : 0,
      etapa_percentual_fisico: item.etapa
        ? Number(item.etapa.percentual_fisico)
        : 0,
    }));

    // Buscar itens baseados em item_cronograma (serviços por quantidade)
    const itensItem = await this.itemMedicaoItemRepository.find({
      where: { medicao_id: medicaoId },
      relations: ['itemCronograma'],
    });
    const itensItemEnriquecidos = itensItem.map((item) => ({
      ...item,
      tipo_item: 'item_cronograma',
      // memorial de cálculo (publicidade: "SINAPRO 3p — tabela R$ X − 34% = R$ Y")
      item_observacoes: item.itemCronograma?.observacoes || '',
      // campos compatíveis com o padrão do frontend (etapa_*)
      etapa_descricao: item.itemCronograma?.descricao || '',
      etapa_numero: item.itemCronograma?.numero_item || 0,
      etapa_valor_previsto: item.itemCronograma
        ? Number(item.itemCronograma.valor_total)
        : 0,
      etapa_percentual_fisico: 0,
      // campos extras para exibição
      item_descricao: item.itemCronograma?.descricao || '',
      item_numero: item.itemCronograma?.numero_item || 0,
      item_unidade: item.itemCronograma?.unidade_medida || '',
      item_valor_unitario: item.itemCronograma
        ? Number(item.itemCronograma.valor_unitario)
        : 0,
      item_quantidade_total: item.itemCronograma
        ? quantidadeFisicaTotalContratada(item.itemCronograma)
        : 0,
      item_quantidade_acumulada: item.itemCronograma
        ? Number(item.itemCronograma.quantidade_medida)
        : 0,
    }));

    const itens = [...itensEtapaEnriquecidos, ...itensItemEnriquecidos];

    return { ...medicao, itens } as any;
  }

  private montarSnapshotExecucaoFinanceira(execucaoFinanceira: any) {
    const itens: Array<{
      valor_previsto?: number;
      no_periodo?: number;
      ate_periodo?: number;
      a_executar?: number;
      no_periodo_item?: number;
      ate_periodo_item?: number;
      a_executar_item?: number;
      no_periodo_global?: number;
      ate_periodo_global?: number;
      a_executar_global?: number;
    }> = Array.isArray(execucaoFinanceira?.itens)
      ? execucaoFinanceira.itens
      : [];
    const totalPrevisto = Number(execucaoFinanceira?.totais?.valor_previsto);
    const totalNoPeriodo = Number(execucaoFinanceira?.totais?.no_periodo);
    const totalAtePeriodo = Number(execucaoFinanceira?.totais?.ate_periodo);
    const totalAExecutar = Number(execucaoFinanceira?.totais?.a_executar);

    // Somar em centavos para evitar drift de ponto flutuante
    const somaCentavos = (arr: any[], campo: string) =>
      arr.reduce(
        (s: number, item: any) =>
          s + Math.round((Number(item[campo]) || 0) * 100),
        0,
      );
    return {
      itens,
      totais: {
        valor_previsto: Number.isFinite(totalPrevisto)
          ? truncarMoedaReais2Casas(totalPrevisto)
          : centavosParaReaisTrunc2(somaCentavos(itens, 'valor_previsto')),
        no_periodo: Number.isFinite(totalNoPeriodo)
          ? truncarMoedaReais2Casas(totalNoPeriodo)
          : centavosParaReaisTrunc2(somaCentavos(itens, 'no_periodo')),
        ate_periodo: Number.isFinite(totalAtePeriodo)
          ? truncarMoedaReais2Casas(totalAtePeriodo)
          : centavosParaReaisTrunc2(somaCentavos(itens, 'ate_periodo')),
        a_executar: Number.isFinite(totalAExecutar)
          ? truncarMoedaReais2Casas(totalAExecutar)
          : centavosParaReaisTrunc2(somaCentavos(itens, 'a_executar')),
      },
      ajuste_migracao: truncarMoedaReais2Casas(
        Number(execucaoFinanceira?.ajuste_migracao) || 0,
      ),
    };
  }

  // ============================================================================
  // HELPERS — Notificações de Medição
  // ============================================================================

  /**
   * Busca usuários do órgão para enviar notificações.
   * Retorna todos os usuários ativos do órgão.
   */
  private async buscarUsuariosOrgao(
    orgaoId: string,
  ): Promise<{ id: string; email?: string; telefone?: string }[]> {
    try {
      const usuarios = await this.usuarioRepository.find({
        where: { orgao_id: orgaoId, ativo: true },
        select: ['id', 'email', 'telefone'],
      });
      return usuarios.map((u) => ({
        id: u.id,
        email: u.email,
        telefone: u.telefone,
      }));
    } catch (e) {
      this.logger.warn(
        `Não foi possível buscar usuários do órgão ${orgaoId}: ${(e as any).message}`,
      );
      return [];
    }
  }

  /**
   * Busca usuários que podem aprovar (gestor/aprovador) para central de aprovações.
   * Prioriza usuários com permissão explícita e admins; faz fallback para todos ativos.
   */
  private async buscarAprovadoresOrgao(
    orgaoId: string,
  ): Promise<{ id: string; email?: string; telefone?: string }[]> {
    try {
      const aprovadores = await this.usuarioRepository
        .createQueryBuilder('u')
        .select(['u.id', 'u.email', 'u.telefone'])
        .where('u.orgao_id = :orgaoId', { orgaoId })
        .andWhere('u.ativo = true')
        .andWhere(
          '(u.pode_aprovar_requisicoes = true OR u.role = :adminRole)',
          {
            adminRole: RoleUsuario.ADMIN,
          },
        )
        .getMany();

      if (aprovadores.length > 0) {
        return aprovadores.map((u) => ({
          id: u.id,
          email: u.email,
          telefone: u.telefone,
        }));
      }

      return this.buscarUsuariosOrgao(orgaoId);
    } catch (e) {
      this.logger.warn(
        `Não foi possível buscar aprovadores do órgão ${orgaoId}: ${(e as any).message}`,
      );
      return this.buscarUsuariosOrgao(orgaoId);
    }
  }

  /**
   * Busca o fornecedor (user login) para enviar notificações.
   * Usa o fornecedor_id do contrato como usuario_id (pois fornecedores logam com seu ID).
   */
  private async getFornecedorDestinatario(
    contrato: Contrato,
  ): Promise<{ id: string; email?: string; telefone?: string }[]> {
    if (!contrato.fornecedor_id) return [];
    const fornecedor = await this.fornecedorRepository.findOne({
      where: { id: contrato.fornecedor_id },
      select: ['id', 'email', 'representante_telefone', 'telefone'],
    });
    if (!fornecedor) return [{ id: contrato.fornecedor_id }];
    const telefone = fornecedor.representante_telefone || fornecedor.telefone;
    return [
      {
        id: fornecedor.id,
        email: fornecedor.email,
        telefone: telefone || undefined,
      },
    ];
  }

  private async notificarSubmissaoMedicao(
    medicao: Medicao,
    contrato: Contrato | null,
  ): Promise<void> {
    if (!contrato) return;
    const destinatarios = await this.buscarUsuariosOrgao(contrato.orgao_id);
    if (destinatarios.length === 0) return;

    await this.notificacoesService.notificarMedicaoSubmetida(
      contrato.orgao_id,
      medicao.numero_medicao,
      medicao.id,
      contrato.numero_contrato,
      contrato.id,
      contrato.fornecedor_razao_social || 'Fornecedor',
      Number(medicao.valor_medido),
      destinatarios,
    );
  }

  private async notificarAtesteMedicao(
    medicao: Medicao,
    contrato: Contrato,
    fiscalNome: string,
  ): Promise<void> {
    // Notificar gestores/aprovadores do órgão
    const destinatarios = await this.buscarAprovadoresOrgao(contrato.orgao_id);
    if (destinatarios.length === 0) return;

    await this.notificacoesService.notificarMedicaoAtestada(
      contrato.orgao_id,
      medicao.numero_medicao,
      medicao.id,
      contrato.numero_contrato,
      contrato.id,
      fiscalNome,
      Number(medicao.valor_medido),
      destinatarios,
    );
  }

  private async notificarAtesteParcialMedicao(
    medicao: Medicao,
    contrato: Contrato,
    fiscalNome: string,
  ): Promise<void> {
    // Notificar fornecedor sobre ateste parcial (itens devolvidos)
    const fornecedorDest = await this.getFornecedorDestinatario(contrato);
    if (fornecedorDest.length === 0) return;

    await this.notificacoesService.notificarMedicaoParcialmenteAtestada(
      contrato.orgao_id,
      medicao.numero_medicao,
      medicao.id,
      contrato.numero_contrato,
      contrato.id,
      fiscalNome,
      fornecedorDest,
    );
  }

  private async notificarAprovacaoMedicao(
    medicao: Medicao,
    contrato: Contrato,
    aprovadorNome: string,
  ): Promise<void> {
    const orgaoDestinatarios = await this.buscarUsuariosOrgao(
      contrato.orgao_id,
    );
    const fornecedorDest = await this.getFornecedorDestinatario(contrato);
    if (orgaoDestinatarios.length === 0 && fornecedorDest.length === 0) return;

    await this.notificacoesService.notificarMedicaoAprovada(
      contrato.orgao_id,
      medicao.numero_medicao,
      medicao.id,
      contrato.numero_contrato,
      contrato.id,
      aprovadorNome,
      Number(medicao.valor_medido),
      orgaoDestinatarios,
      fornecedorDest,
    );
  }

  private async notificarRejeicaoMedicao(
    medicao: Medicao,
    contrato: Contrato,
    aprovadorNome: string,
    observacao: string,
  ): Promise<void> {
    const orgaoDestinatarios = await this.buscarUsuariosOrgao(
      contrato.orgao_id,
    );
    const fornecedorDest = await this.getFornecedorDestinatario(contrato);
    if (orgaoDestinatarios.length === 0 && fornecedorDest.length === 0) return;

    await this.notificacoesService.notificarMedicaoRejeitada(
      contrato.orgao_id,
      medicao.numero_medicao,
      medicao.id,
      contrato.numero_contrato,
      contrato.id,
      aprovadorNome,
      observacao,
      orgaoDestinatarios,
      fornecedorDest,
    );
  }

  private async notificarDevolucaoMedicao(
    medicao: Medicao,
    contrato: Contrato,
    fiscalNome: string,
    motivo: string,
  ): Promise<void> {
    const fornecedorDest = await this.getFornecedorDestinatario(contrato);
    if (fornecedorDest.length === 0) return;

    await this.notificacoesService.notificarMedicaoDevolvida(
      contrato.orgao_id,
      medicao.numero_medicao,
      medicao.id,
      contrato.numero_contrato,
      contrato.id,
      fiscalNome,
      motivo,
      fornecedorDest,
    );
  }

  // ============================================================================
  // DISCRIMINAÇÃO DE DESPESAS DA MEDIÇÃO
  // ============================================================================

  /**
   * Salva (substitui) as discriminações de despesa de uma medição.
   * O fornecedor envia um array; o sistema faz delete+insert em transação.
   * Valida: propriedade da medição, status RASCUNHO ou DEVOLVIDA.
   */
  async salvarDiscriminacoes(
    medicaoId: string,
    fornecedorId: string,
    itens: { descricao: string; valor: number; percentual: number }[],
  ): Promise<DiscriminacaoDespesaMedicao[]> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    // Verificar propriedade
    if (medicao.contrato && medicao.contrato.fornecedor_id !== fornecedorId) {
      throw new ForbiddenException(
        'Você não tem permissão para alterar esta medição',
      );
    }

    // Verificar status
    if (
      medicao.status !== StatusMedicao.RASCUNHO &&
      medicao.status !== StatusMedicao.DEVOLVIDA
    ) {
      throw new BadRequestException(
        'Discriminações só podem ser alteradas em medições em rascunho ou devolvidas',
      );
    }

    // Deletar anteriores
    await this.discriminacaoRepository.delete({ medicao_id: medicaoId });

    // Filtrar itens válidos
    const itensValidos = itens.filter(
      (i) => i.descricao && i.descricao.trim() !== '',
    );
    const valorBaseDiscriminacao =
      this.escolherValorBaseDiscriminacao(medicao, itensValidos);
    const valoresFinais = this.normalizarValoresDiscriminacoes(
      itensValidos,
      valorBaseDiscriminacao,
    );

    // Inserir novas
    const novas: DiscriminacaoDespesaMedicao[] = [];
    for (let i = 0; i < itensValidos.length; i++) {
      const item = itensValidos[i];
      const disc = this.discriminacaoRepository.create({
        medicao_id: medicaoId,
        numero_item: i + 1,
        descricao: item.descricao.trim(),
        valor: valoresFinais[i],
        percentual: this.percentualDiscriminacao(
          item.percentual,
          valoresFinais[i],
          valorBaseDiscriminacao,
        ),
      });
      novas.push(await this.discriminacaoRepository.save(disc));
    }

    this.logger.log(
      `Discriminações salvas para medição ${medicaoId}: ${novas.length} itens`,
    );
    return novas;
  }

  /**
   * Lista discriminações de despesa de uma medição.
   */
  async listarDiscriminacoes(
    medicaoId: string,
  ): Promise<DiscriminacaoDespesaMedicao[]> {
    return this.discriminacaoRepository.find({
      where: { medicao_id: medicaoId },
      order: { numero_item: 'ASC' },
    });
  }

  /**
   * Lista assinaturas digitais registradas para uma medição.
   */
  async listarAssinaturasMedicao(medicaoId: string): Promise<any[]> {
    return this.assinaturaDigitalRepository.find({
      where: { entidade_tipo: EntidadeTipo.MEDICAO, entidade_id: medicaoId },
      order: { data_assinatura: 'ASC' },
    });
  }

  /**
   * Retorna as discriminações da última medição não-rascunho do mesmo contrato,
   * para pré-preencher o formulário do fornecedor (sugestão).
   */
  async sugerirDiscriminacoes(
    contratoId: string,
    ignorarMedicaoId?: string,
  ): Promise<{ descricao: string; valor: number; percentual: number }[]> {
    // Rascunhos podem ser criados pelo assistente; não devem virar referência histórica.
    const medicoesReferencia = await this.medicaoRepository.find({
      where: {
        contrato_id: contratoId,
        status: In([
          StatusMedicao.SUBMETIDA,
          StatusMedicao.AGUARDANDO_ATESTE,
          StatusMedicao.PARCIALMENTE_ATESTADA,
          StatusMedicao.AGUARDANDO_APROVACAO,
          StatusMedicao.APROVADA,
          StatusMedicao.REJEITADA,
          StatusMedicao.DEVOLVIDA,
        ]),
      },
      order: { numero_medicao: 'DESC' },
    });

    for (const medicao of medicoesReferencia) {
      if (ignorarMedicaoId && medicao.id === ignorarMedicaoId) continue;

      const discriminacoes = await this.discriminacaoRepository.find({
        where: { medicao_id: medicao.id },
        order: { numero_item: 'ASC' },
      });

      if (discriminacoes.length === 0) continue;

      // Retorna apenas os campos necessarios (sem IDs) para sugestao.
      return discriminacoes.map((d) => ({
        descricao: d.descricao,
        valor: Number(d.valor),
        percentual: Number(d.percentual),
      }));
    }

    return [];
  }

  /**
   * Fiscal corrige um item de discriminação.
   * Registra quem corrigiu e notifica o fornecedor.
   */
  async corrigirDiscriminacao(
    medicaoId: string,
    discriminacaoId: string,
    dados: {
      descricao?: string;
      valor?: number;
      percentual?: number;
      motivo_correcao: string;
    },
    fiscalId: string,
    fiscalNome: string,
    orgaoId: string,
  ): Promise<DiscriminacaoDespesaMedicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    // Validar que o contrato pertence ao órgão
    if (medicao.contrato && medicao.contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException(
        'Você não tem permissão para corrigir esta medição',
      );
    }

    const disc = await this.discriminacaoRepository.findOne({
      where: { id: discriminacaoId, medicao_id: medicaoId },
    });
    if (!disc) throw new NotFoundException('Discriminação não encontrada');

    if (!dados.motivo_correcao || !dados.motivo_correcao.trim()) {
      throw new BadRequestException('Motivo da correção é obrigatório');
    }

    // Aplicar correções
    if (dados.descricao !== undefined) disc.descricao = dados.descricao.trim();
    if (dados.valor !== undefined) disc.valor = Number(dados.valor);
    if (dados.percentual !== undefined)
      disc.percentual = Number(dados.percentual);
    disc.corrigido_por_id = fiscalId;
    disc.corrigido_por_nome = fiscalNome;
    disc.corrigido_em = new Date();
    disc.motivo_correcao = dados.motivo_correcao.trim();

    await this.discriminacaoRepository.save(disc);
    // A discriminação sai no boletim: o PDF guardado fica velho → regera no próximo acesso
    await this.medicaoRepository.update(medicaoId, { boletim_pdf_url: null } as any);

    // Notificar fornecedor
    this.notificarCorrecaoDiscriminacao(
      medicao,
      fiscalNome,
      dados.motivo_correcao,
    ).catch((e) =>
      this.logger.error(
        `Erro ao notificar correção de discriminação: ${e.message}`,
      ),
    );

    this.logger.log(
      `Discriminação ${discriminacaoId} corrigida por ${fiscalNome} na medição ${medicaoId}`,
    );
    return disc;
  }

  /**
   * Fiscal substitui todas as discriminações de uma medição (correção em massa).
   */
  async corrigirTodasDiscriminacoes(
    medicaoId: string,
    itens: { descricao: string; valor: number; percentual: number }[],
    motivo_correcao: string,
    fiscalId: string,
    fiscalNome: string,
    orgaoId: string,
  ): Promise<DiscriminacaoDespesaMedicao[]> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (medicao.contrato && medicao.contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException(
        'Você não tem permissão para corrigir esta medição',
      );
    }

    if (!motivo_correcao || !motivo_correcao.trim()) {
      throw new BadRequestException('Motivo da correção é obrigatório');
    }

    // Deletar anteriores
    await this.discriminacaoRepository.delete({ medicao_id: medicaoId });

    const itensValidos = itens.filter(
      (i) => i.descricao && i.descricao.trim() !== '',
    );
    const valorBaseDiscriminacao =
      this.escolherValorBaseDiscriminacao(medicao, itensValidos);
    const valoresFinais = this.normalizarValoresDiscriminacoes(
      itensValidos,
      valorBaseDiscriminacao,
    );

    // Inserir novas com registro de correção
    const novas: DiscriminacaoDespesaMedicao[] = [];
    for (let i = 0; i < itensValidos.length; i++) {
      const item = itensValidos[i];
      const disc = this.discriminacaoRepository.create({
        medicao_id: medicaoId,
        numero_item: i + 1,
        descricao: item.descricao.trim(),
        valor: valoresFinais[i],
        percentual: this.percentualDiscriminacao(
          item.percentual,
          valoresFinais[i],
          valorBaseDiscriminacao,
        ),
        corrigido_por_id: fiscalId,
        corrigido_por_nome: fiscalNome,
        corrigido_em: new Date(),
        motivo_correcao: motivo_correcao.trim(),
      });
      novas.push(await this.discriminacaoRepository.save(disc));
    }
    // A discriminação sai no boletim: o PDF guardado fica velho → regera no próximo acesso
    await this.medicaoRepository.update(medicaoId, { boletim_pdf_url: null } as any);

    // Notificar fornecedor
    this.notificarCorrecaoDiscriminacao(
      medicao,
      fiscalNome,
      motivo_correcao,
    ).catch((e) =>
      this.logger.error(
        `Erro ao notificar correção de discriminação: ${e.message}`,
      ),
    );

    this.logger.log(
      `Todas discriminações corrigidas por ${fiscalNome} na medição ${medicaoId}: ${novas.length} itens`,
    );
    return novas;
  }

  /**
   * A discriminação das despesas tem que fechar com o valor da nota fiscal.
   * Só vale para medição que ainda vai ser enviada (rascunho ou devolvida).
   */
  private async exigirDiscriminacaoFechandoNota(
    medicao: Medicao,
    valorNotaInformado?: number | null,
  ): Promise<void> {
    if (medicao.status !== StatusMedicao.RASCUNHO && medicao.status !== StatusMedicao.DEVOLVIDA) return;
    const conferencia = conferirDiscriminacaoFechaNota(
      await this.discriminacaoRepository.find({ where: { medicao_id: medicao.id } }),
      Number(valorNotaInformado) > 0 ? valorNotaInformado : medicao.nota_fiscal_valor,
      medicao.valor_medido,
    );
    if (!conferencia.ok) {
      throw new BadRequestException(`Não é possível enviar a medição. ${conferencia.mensagem}`);
    }
  }

  private normalizarValoresDiscriminacoes(
    itens: { descricao: string; valor: number; percentual: number }[],
    valorBruto: number,
  ): number[] {
    const somaPercentuais = itens.reduce(
      (s, i) => s + (Number(i.percentual) || 0),
      0,
    );
    const somaValores = itens.reduce((s, i) => s + (Number(i.valor) || 0), 0);
    const percentuaisSomam100 = Math.abs(somaPercentuais - 100) < 0.05;

    // Valores informados prevalecem SEMPRE: a discriminação deve espelhar a
    // nota fiscal exatamente como digitada, mesmo que a soma não bata com a
    // base ou com os percentuais. Percentual só deriva valor em linha que
    // veio sem valor.
    if (somaValores > 0) {
      return itens.map((i) => {
        const v = Number(i.valor) || 0;
        if (v > 0) return Math.round(v * 100) / 100;
        const perc = Number(i.percentual) || 0;
        if (perc > 0 && valorBruto > 0) {
          return Math.round((perc / 100) * valorBruto * 100) / 100;
        }
        return 0;
      });
    }

    const valorAlvo =
      percentuaisSomam100 && valorBruto > 0
        ? valorBruto
        : Math.round(somaValores * 100) / 100;

    const exatos = itens.map((i) => {
      const perc = Number(i.percentual) || 0;
      return (perc / 100) * valorAlvo;
    });

    const floorsCentavos = exatos.map((v) => Math.floor(v * 100));
    const restos = exatos.map((v, i) => ({
      idx: i,
      resto: v * 100 - Math.floor(v * 100),
    }));
    const somaFloorsCentavos = floorsCentavos.reduce((s, v) => s + v, 0);
    const alvoCentavos = Math.round(valorAlvo * 100);
    const centavosExtra = Math.max(0, alvoCentavos - somaFloorsCentavos);

    restos.sort((a, b) => b.resto - a.resto);
    const valoresCentavos = [...floorsCentavos];
    for (let k = 0; k < centavosExtra && k < restos.length; k++) {
      valoresCentavos[restos[k].idx] += 1;
    }

    return valoresCentavos.map((v) => v / 100);
  }

  /**
   * Percentual da discriminação: mantém o digitado; quando ausente, deriva do
   * valor final sobre a base (apenas informativo — o valor nunca é recalculado
   * a partir dele).
   */
  private percentualDiscriminacao(
    percentualInformado: number,
    valorFinal: number,
    valorBase: number,
  ): number {
    const perc = Number(percentualInformado) || 0;
    if (perc > 0) return perc;
    if (valorFinal > 0 && valorBase > 0) {
      return Math.round((valorFinal / valorBase) * 10000) / 100;
    }
    return 0;
  }

  private escolherValorBaseDiscriminacao(
    medicao: Medicao,
    itens: { descricao: string; valor: number; percentual: number }[],
  ): number {
    const valorNf = Number(medicao.nota_fiscal_valor) || 0;
    const valorMedido = Number(medicao.valor_medido) || 0;
    const somaItens = Math.round(
      itens.reduce((soma, item) => soma + (Number(item.valor) || 0), 0) * 100,
    ) / 100;
    const candidatos = [valorNf, valorMedido, somaItens].filter(
      (valor) => valor > 0,
    );
    if (candidatos.length === 0) return 0;

    const referencia = valorMedido > 0 ? valorMedido : somaItens;
    if (referencia > 0) {
      const coerente = candidatos.find(
        (valor) => valor >= referencia / 10 && valor <= referencia * 10,
      );
      if (coerente) return coerente;
      return referencia;
    }

    return candidatos[0];
  }

  /**
   * Corrige campos do cabeçalho da medição (competência, período, nota fiscal).
   * Limpa boletim_pdf_url para forçar regeneração do PDF na próxima consulta.
   */
  async corrigirCabecalho(
    medicaoId: string,
    dados: {
      competencia?: string;
      periodo_inicio?: string;
      periodo_fim?: string;
      valor_medido?: number | null;
      nota_fiscal_numero?: string;
      nota_fiscal_valor?: number | null;
      nota_fiscal_data?: string | null;
      data_emissao?: string | null;
      objeto_contrato?: string;
    },
    fiscalId: string,
    fiscalNome: string,
    orgaoId: string,
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if (medicao.contrato && medicao.contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException(
        'Você não tem permissão para corrigir esta medição',
      );
    }

    if (
      dados.periodo_inicio !== undefined ||
      dados.periodo_fim !== undefined
    ) {
      await this.validarPeriodoSemMedicaoAprovada(
        medicao.contrato_id,
        dados.periodo_inicio || medicao.periodo_inicio,
        dados.periodo_fim || medicao.periodo_fim,
        medicao.id,
      );
    }

    const updates: Partial<Medicao> = {};
    if (dados.competencia !== undefined)
      updates.competencia = dados.competencia.trim() || null;
    if (dados.periodo_inicio !== undefined)
      updates.periodo_inicio = dados.periodo_inicio.slice(0, 10) as any;
    if (dados.periodo_fim !== undefined)
      updates.periodo_fim = dados.periodo_fim.slice(0, 10) as any;
    if (dados.valor_medido !== undefined)
      updates.valor_medido = dados.valor_medido as any;
    if (dados.nota_fiscal_numero !== undefined)
      updates.nota_fiscal_numero = dados.nota_fiscal_numero || null;
    if (dados.nota_fiscal_valor !== undefined)
      updates.nota_fiscal_valor = dados.nota_fiscal_valor as any;
    if (dados.nota_fiscal_data !== undefined)
      updates.nota_fiscal_data = dados.nota_fiscal_data
        ? (dados.nota_fiscal_data.slice(0, 10) as any)
        : null;
    if (dados.data_emissao !== undefined)
      updates.boletim_data_emissao = dados.data_emissao
        ? (dados.data_emissao.slice(0, 10) as any)
        : null;
    // Limpa o PDF para forçar regeneração
    updates.boletim_pdf_url = null;

    // Atualiza objeto do contrato se fornecido
    if (dados.objeto_contrato !== undefined && medicao.contrato) {
      await this.contratoRepository.update(medicao.contrato.id, {
        objeto: dados.objeto_contrato,
      });
    }

    await this.medicaoRepository.update(medicaoId, updates);
    this.logger.log(
      `Cabeçalho corrigido por ${fiscalNome} na medição ${medicaoId}`,
    );
    return this.medicaoRepository.findOne({ where: { id: medicaoId } });
  }

  /**
   * Lista as OS (requisições tipo ORDEM_SERVICO) do contrato para o seletor de
   * troca de OS da medição, indicando quais já têm medição ativa vinculada.
   */
  async listarOrdensServicoDoContrato(
    contratoId: string,
    orgaoId: string,
  ): Promise<
    Array<{
      id: string;
      numero: string;
      data_solicitacao: Date | null;
      valor_total_estimado: number | null;
      status: string;
      medicao_vinculada: { id: string; numero_medicao: number | null; status: string } | null;
    }>
  > {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException('Você não tem acesso a este contrato');
    }

    const ordens = await this.requisicaoRepository.find({
      where: { contrato_id: contratoId, tipo: TipoRequisicao.ORDEM_SERVICO },
      order: { data_solicitacao: 'DESC', created_at: 'DESC' },
    });
    if (ordens.length === 0) return [];

    const medicoes = await this.medicaoRepository.find({
      where: {
        contrato_id: contratoId,
        requisicao_id: In(ordens.map((o) => o.id)),
        status: Not(StatusMedicao.REJEITADA),
      },
      select: ['id', 'numero_medicao', 'status', 'requisicao_id'],
    });
    const porRequisicao = new Map(medicoes.map((m) => [m.requisicao_id, m]));

    return ordens.map((os) => {
      const medicao = porRequisicao.get(os.id);
      return {
        id: os.id,
        numero: os.numero,
        data_solicitacao: os.data_solicitacao ?? null,
        valor_total_estimado:
          os.valor_total_estimado != null ? Number(os.valor_total_estimado) : null,
        status: os.status,
        medicao_vinculada: medicao
          ? {
              id: medicao.id,
              numero_medicao: medicao.numero_medicao ?? null,
              status: medicao.status,
            }
          : null,
      };
    });
  }

  /**
   * Troca (ou desvincula) a ORDEM DE SERVIÇO consumida por uma medição.
   *
   * Por que existe: `medicoes.requisicao_id` é gravado na criação da medição e não
   * havia tela para corrigi-lo. Quando ficava errado, a OS correta continuava
   * contada como COMPROMETIDA e travava o saldo do item (ata 001/2025 prendeu
   * 1.020 de 3.300 unidades; antes disso, contrato 028/2025). Corrigir aqui
   * recoloca o consumo na OS certa e libera o saldo da OS errada.
   *
   * Passar `requisicaoId = null` desvincula a medição de qualquer OS.
   */
  async trocarOrdemServico(
    medicaoId: string,
    requisicaoId: string | null,
    motivo: string,
    usuarioId: string,
    usuarioNome: string,
    orgaoId: string,
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if (!medicao.contrato || medicao.contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException(
        'Você não tem permissão para corrigir esta medição',
      );
    }
    if (!motivo || motivo.trim().length < 10) {
      throw new BadRequestException(
        'Informe o motivo da troca (mínimo 10 caracteres).',
      );
    }

    const novaOsId = requisicaoId ? requisicaoId.trim() : null;
    const antigaOsId = medicao.requisicao_id || null;
    if (novaOsId === antigaOsId) {
      throw new BadRequestException(
        'A ordem de serviço informada já é a vinculada a esta medição.',
      );
    }

    let novaOs: Requisicao | null = null;
    if (novaOsId) {
      novaOs = await this.requisicaoRepository.findOne({
        where: { id: novaOsId },
      });
      if (!novaOs) throw new NotFoundException('Ordem de serviço não encontrada');
      if (novaOs.contrato_id !== medicao.contrato_id) {
        throw new BadRequestException(
          'A ordem de serviço escolhida pertence a outro contrato.',
        );
      }
      if (novaOs.tipo !== TipoRequisicao.ORDEM_SERVICO) {
        throw new BadRequestException(
          'A requisição escolhida não é uma ordem de serviço.',
        );
      }
      // Uma OS só pode sustentar uma medição ativa: medição REJEITADA não conta.
      const jaVinculada = await this.medicaoRepository.findOne({
        where: {
          requisicao_id: novaOs.id,
          status: Not(StatusMedicao.REJEITADA),
          id: Not(medicaoId),
        },
        select: ['id', 'numero_medicao'],
      });
      if (jaVinculada) {
        throw new BadRequestException(
          `A OS ${novaOs.numero} já está vinculada à ${jaVinculada.numero_medicao || '?'}ª medição. ` +
            'Desvincule aquela medição antes de reaproveitar esta OS.',
        );
      }
    }

    let antigaOs: Requisicao | null = null;
    if (antigaOsId) {
      antigaOs = await this.requisicaoRepository.findOne({
        where: { id: antigaOsId },
      });
    }

    await this.medicaoRepository.update(medicaoId, {
      requisicao_id: novaOsId as any,
      // O boletim imprime a OS: força regeneração do PDF.
      boletim_pdf_url: null,
    } as any);

    const de = antigaOs?.numero || (antigaOsId ? antigaOsId : 'nenhuma');
    const para = novaOs?.numero || 'nenhuma (desvinculada)';
    const rotuloMedicao = medicao.numero_medicao
      ? `Medição ${medicao.numero_medicao}`
      : `Medição ${medicaoId}`;

    await this.historicoContratoRepository.save(
      this.historicoContratoRepository.create({
        contrato_id: medicao.contrato_id,
        tipo_acao: TipoAcaoContrato.EDITADO,
        descricao: `${rotuloMedicao}: OS trocada de ${de} para ${para} — motivo: ${motivo.trim()}`,
        detalhes: JSON.stringify({
          medicao_id: medicaoId,
          requisicao_anterior_id: antigaOsId,
          requisicao_nova_id: novaOsId,
          motivo: motivo.trim(),
        }),
        usuario_id: usuarioId,
        usuario_nome: usuarioNome,
      }),
    );

    this.logger.log(
      `[troca-os] ${rotuloMedicao} (${medicaoId}): OS ${de} -> ${para} por ${usuarioNome}. Motivo: ${motivo.trim()}`,
    );

    return (await this.medicaoRepository.findOne({ where: { id: medicaoId } }))!;
  }

  // ============================================================================
  // LANÇAMENTO RETROATIVO DE MEDIÇÃO (suporte)
  // ============================================================================

  /**
   * Dados que a tela de lançamento retroativo precisa: itens do cronograma com o
   * saldo disponível (mesma regra do saldo do sistema: total contratado − consumo
   * do ciclo − comprometido em OS abertas) e as OS que ainda não têm medição.
   */
  async getContextoMedicaoRetroativa(
    contratoId: string,
    orgaoId: string,
  ): Promise<{
    usa_itens_cronograma: boolean;
    itens: Array<{
      id: string;
      numero_item: number;
      descricao: string;
      unidade_medida: string;
      quantidade: number;
      valor_unitario: number;
      saldo_disponivel: number;
    }>;
    ordens_sem_medicao: Array<{
      id: string;
      numero: string;
      data_solicitacao: Date | null;
      valor_total_estimado: number | null;
      /** Período sugerido (1º ao último dia do mês da OS) — evita digitar período de outro mês/ciclo. */
      periodo_sugerido: PeriodoSugerido | null;
      itens: Array<{ item_cronograma_id: string; quantidade_solicitada: number }>;
    }>;
    /** Corte do ciclo vigente: medição com periodo_inicio anterior não consome o saldo do ciclo. */
    ciclo: { tem_renovacao: boolean; data_corte: string | null };
    proximo_numero_medicao: number;
  }> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException('Você não tem acesso a este contrato');
    }

    const usaItensCronograma = await this.usarItensCronograma(contratoId);

    let itens: Array<{
      id: string;
      numero_item: number;
      descricao: string;
      unidade_medida: string;
      quantidade: number;
      valor_unitario: number;
      saldo_disponivel: number;
    }> = [];

    if (usaItensCronograma) {
      const itensCronograma = await this.itemCronogramaRepository.find({
        where: { contrato_id: contratoId },
        order: { lote_numero: 'ASC', numero_item: 'ASC' },
      });
      // Mesma regra do saldo já existente: consumo do ciclo (ou acumulado do
      // cronograma, quando não há ciclo) + o comprometido das OS abertas.
      const consumoCiclo = await this.getConsumoCicloPorItem(contratoId);
      const comprometidoPorItem = await somarQuantidadeComprometidaPorItemOS(
        this.requisicaoItemOSRepository,
        contratoId,
        {
          inicio: this.obterDataRenovacaoCiclo(contrato),
          modalidade: contrato.modalidade_execucao ?? null,
        },
      );

      itens = itensCronograma.map((item) => {
        const quantidadeTotal =
          (Number(item.quantidade) || 0) * (Number(item.quantidade_meses) || 1);
        const consumido = resolverConsumoItem(
          item.id,
          item.quantidade_medida,
          consumoCiclo,
        );
        const comprometido = comprometidoPorItem.get(item.id) || 0;
        return {
          id: item.id,
          numero_item: Number(item.numero_item) || 0,
          descricao: item.descricao,
          unidade_medida: item.unidade_medida,
          quantidade: Number(item.quantidade) || 0,
          valor_unitario: Number(item.valor_unitario) || 0,
          saldo_disponivel: Math.max(
            0,
            quantidadeTotal - consumido - comprometido,
          ),
        };
      });
    }

    // OS do contrato que ainda não têm medição ativa — as candidatas ao lançamento.
    const ordens = await this.requisicaoRepository.find({
      where: {
        contrato_id: contratoId,
        tipo: TipoRequisicao.ORDEM_SERVICO,
        status: Not(
          In([
            StatusRequisicao.CANCELADA,
            StatusRequisicao.NEGADA,
            StatusRequisicao.DEVOLVIDA,
          ]),
        ),
      } as any,
      order: { data_solicitacao: 'DESC', created_at: 'DESC' },
    });

    let ordensSemMedicao: Array<{
      id: string;
      numero: string;
      data_solicitacao: Date | null;
      valor_total_estimado: number | null;
      periodo_sugerido: PeriodoSugerido | null;
      itens: Array<{ item_cronograma_id: string; quantidade_solicitada: number }>;
    }> = [];

    if (ordens.length > 0) {
      const medicoesVinculadas = await this.medicaoRepository.find({
        where: {
          contrato_id: contratoId,
          requisicao_id: In(ordens.map((o) => o.id)),
          status: Not(StatusMedicao.REJEITADA),
        },
        select: ['id', 'requisicao_id'],
      });
      const comMedicao = new Set(medicoesVinculadas.map((m) => m.requisicao_id));
      const candidatas = ordens.filter((o) => !comMedicao.has(o.id));

      const itensOs = candidatas.length
        ? await this.requisicaoItemOSRepository.find({
            where: { requisicao_id: In(candidatas.map((o) => o.id)) },
          })
        : [];
      const itensPorOs = new Map<
        string,
        Array<{ item_cronograma_id: string; quantidade_solicitada: number }>
      >();
      for (const item of itensOs) {
        if (!item.item_cronograma_id) continue;
        const lista = itensPorOs.get(item.requisicao_id) || [];
        lista.push({
          item_cronograma_id: item.item_cronograma_id,
          quantidade_solicitada: Number(item.quantidade_solicitada) || 0,
        });
        itensPorOs.set(item.requisicao_id, lista);
      }

      ordensSemMedicao = candidatas.map((os) => ({
        id: os.id,
        numero: os.numero,
        data_solicitacao: os.data_solicitacao ?? null,
        valor_total_estimado:
          os.valor_total_estimado != null
            ? Number(os.valor_total_estimado)
            : null,
        // Sugestão pelo mês da OS. Se a OS for anterior ao corte do ciclo,
        // sugere assim mesmo — é informação para o suporte, não regra.
        periodo_sugerido: sugerirPeriodoDaOrdem(os.data_solicitacao ?? null),
        itens: itensPorOs.get(os.id) || [],
      }));
    }

    const ultimaMedicao = await this.medicaoRepository.findOne({
      where: { contrato_id: contratoId },
      order: { numero_medicao: 'DESC' },
    });

    // Mesma normalização do corte usada em calcularQuantidadeAprovadaPorItem:
    // data pura 'YYYY-MM-DD', para não recuar um dia por fuso.
    const dataRenovacaoCiclo = this.obterDataRenovacaoCiclo(contrato);

    return {
      usa_itens_cronograma: usaItensCronograma,
      itens,
      ordens_sem_medicao: ordensSemMedicao,
      ciclo: {
        tem_renovacao: !!dataRenovacaoCiclo,
        data_corte: normalizarDataPura(dataRenovacaoCiclo),
      },
      proximo_numero_medicao: ultimaMedicao
        ? Number(ultimaMedicao.numero_medicao) + 1
        : 1,
    };
  }

  /**
   * Registra uma medição JÁ APROVADA, sem submissão/ateste/aprovação e sem
   * assinatura. Porta de SUPORTE (exige `pode_cancelar_estornar` no controller).
   *
   * Por que existe: na Ata de Registro de Preços 001/2025 a OS-0116/2026 foi
   * liquidada e PAGA na contabilidade (NF 14, R$ 11.280,00, 240 unidades) sem
   * nunca ter medição no sistema. Sem este registro o saldo do item continua
   * "disponível" e o histórico não bate com a contabilidade. Não é atalho do
   * fluxo normal: fica marcado como lançamento retroativo, com motivo e autoria.
   */
  async registrarMedicaoRetroativa(
    contratoId: string,
    dto: {
      requisicao_id?: string | null;
      periodo_inicio: string;
      periodo_fim: string;
      competencia?: string;
      nota_fiscal_numero?: string;
      nota_fiscal_valor?: number | null;
      nota_fiscal_data?: string | null;
      valor_medido?: number;
      itens?: Array<{ item_cronograma_id: string; quantidade_medida: number }>;
      motivo: string;
    },
    usuarioId: string,
    usuarioNome: string,
    orgaoId: string,
  ): Promise<Medicao & { aviso?: string }> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException('Você não tem acesso a este contrato');
    }

    const motivo = validarMotivoRetroativo(dto?.motivo);

    if (!dto?.periodo_inicio || !dto?.periodo_fim) {
      throw new BadRequestException('Informe o período da medição');
    }

    // Não pode colidir com outra medição aprovada do mesmo período.
    await this.validarPeriodoSemMedicaoAprovada(
      contratoId,
      dto.periodo_inicio,
      dto.periodo_fim,
      null,
      {
        itemCronogramaIds: (dto.itens || [])
          .map((i) => i?.item_cronograma_id)
          .filter(Boolean) as string[],
      },
    );

    // OS opcional: se informada, tem de ser deste contrato e ainda sem medição.
    let osVinculada: Requisicao | null = null;
    const requisicaoId = dto.requisicao_id
      ? String(dto.requisicao_id).trim()
      : null;
    if (requisicaoId) {
      osVinculada = await this.requisicaoRepository.findOne({
        where: { id: requisicaoId },
      });
      const medicaoAtiva = osVinculada
        ? await this.medicaoRepository.findOne({
            where: {
              requisicao_id: osVinculada.id,
              status: Not(StatusMedicao.REJEITADA),
            } as any,
            select: ['id', 'numero_medicao', 'status'] as any,
          })
        : null;
      validarOsMedicaoRetroativa(
        osVinculada
          ? {
              id: osVinculada.id,
              numero: osVinculada.numero,
              contrato_id: String(osVinculada.contrato_id || ''),
              tipo: String(osVinculada.tipo),
              medicao_ativa: medicaoAtiva
                ? {
                    numero_medicao: medicaoAtiva.numero_medicao,
                    status: String(medicaoAtiva.status),
                  }
                : null,
            }
          : null,
        contratoId,
        String(TipoRequisicao.ORDEM_SERVICO),
      );
    }

    const usaItensCronograma = await this.usarItensCronograma(contratoId);

    let valorMedido = 0;
    let percentualFisicoMedido = 0;
    let itensParaSalvar: Array<{
      item_cronograma_id: string;
      quantidade_medida: number;
      valor_medido: number;
    }> = [];

    if (usaItensCronograma) {
      const itensCronograma = await this.itemCronogramaRepository.find({
        where: { contrato_id: contratoId },
      });
      const porId = new Map(itensCronograma.map((i) => [i.id, i]));
      const calculado = calcularItensMedicaoRetroativa(
        dto.itens,
        (id) => porId.get(id) ?? null,
        (item, quantidade) =>
          this.calcularValorItemCronogramaMedicao(
            contrato,
            item as ItemCronograma,
            quantidade,
          ),
      );
      itensParaSalvar = calculado.itens;
      valorMedido = calculado.valor_medido;
      percentualFisicoMedido = calculado.percentual_fisico_medido;
    } else {
      valorMedido = Number(dto.valor_medido) || 0;
      if (valorMedido <= 0) {
        throw new BadRequestException(
          'Informe o valor medido do lançamento retroativo.',
        );
      }
      const valorGlobal =
        Number(contrato.valor_global) || Number(contrato.valor_inicial) || 1;
      percentualFisicoMedido = (valorMedido / valorGlobal) * 100;
    }

    // Numeração e acumulados seguem a convenção das demais medições do contrato.
    const ultimaMedicao = await this.medicaoRepository.findOne({
      where: { contrato_id: contratoId },
      order: { numero_medicao: 'DESC' },
    });
    const numeroMedicao = ultimaMedicao
      ? Number(ultimaMedicao.numero_medicao) + 1
      : 1;

    const medicoesAprovadas = await this.medicaoRepository.find({
      where: { contrato_id: contratoId, status: StatusMedicao.APROVADA },
    });
    const dataCorteCiclo = this.obterDataCorteCicloAtual(
      contrato,
      dto.periodo_inicio,
    );
    const aprovadasDoCiclo = this.filtrarMedicoesPorCiclo(
      medicoesAprovadas,
      dataCorteCiclo,
    );
    const valorAcumuladoAnterior = aprovadasDoCiclo.reduce(
      (soma, m) => soma + (Number(m.valor_medido) || 0),
      0,
    );
    const percentualAcumuladoAnterior = aprovadasDoCiclo.reduce(
      (soma, m) => soma + (Number(m.percentual_fisico_medido) || 0),
      0,
    );

    // Período anterior ao corte do ciclo NÃO bloqueia (pode ser regularização do
    // ciclo anterior), mas precisa avisar: nesse caso a medição não entra no
    // consumo do ciclo vigente e o saldo do item não cai (caso Ata 001/2025).
    const avisoForaDoCiclo = avisoPeriodoForaDoCiclo(
      dto.periodo_inicio,
      this.obterDataRenovacaoCiclo(contrato),
    );
    if (avisoForaDoCiclo) {
      this.logger.warn(
        `[medicao-retroativa] Contrato ${contrato.numero_contrato}: ${avisoForaDoCiclo}`,
      );
    }

    const agora = new Date();
    const notaFiscalNumero = String(dto.nota_fiscal_numero || '').trim() || null;
    const notaFiscalData = String(dto.nota_fiscal_data || '').trim() || null;
    const notaFiscalValor =
      dto.nota_fiscal_valor !== undefined && dto.nota_fiscal_valor !== null
        ? Number(dto.nota_fiscal_valor)
        : null;

    const medicaoId = await this.dataSource.transaction(async (manager) => {
      const repoMedicao = manager.getRepository(Medicao);
      const medicao = repoMedicao.create({
        contrato_id: contratoId,
        requisicao_id: requisicaoId as any,
        numero_medicao: numeroMedicao,
        periodo_inicio: dto.periodo_inicio as any,
        periodo_fim: dto.periodo_fim as any,
        competencia: dto.competencia || undefined,
        valor_medido: valorMedido as any,
        valor_acumulado_anterior: valorAcumuladoAnterior as any,
        valor_acumulado_atual: (valorAcumuladoAnterior + valorMedido) as any,
        percentual_fisico_medido: percentualFisicoMedido as any,
        percentual_fisico_acumulado: (percentualAcumuladoAnterior +
          percentualFisicoMedido) as any,
        nota_fiscal_numero: notaFiscalNumero as any,
        nota_fiscal_valor: notaFiscalValor as any,
        nota_fiscal_data: notaFiscalData as any,
        status: StatusMedicao.APROVADA,
        aprovador_id: usuarioId,
        aprovador_nome: `${usuarioNome} (lançamento retroativo pelo suporte)`,
        data_aprovacao: agora as any,
        data_medicao: dto.periodo_fim as any,
        observacao_aprovador: `Lançamento retroativo pelo suporte — ${motivo}`,
        usuario_cadastro_id: usuarioId,
        usuario_cadastro_nome: usuarioNome,
        fornecedor_id: contrato.fornecedor_id || undefined,
        lancamento_retroativo: true,
        retroativo_motivo: motivo,
        retroativo_por_id: usuarioId,
        retroativo_por_nome: usuarioNome,
        retroativo_em: agora,
      });
      const salva = await repoMedicao.save(medicao);

      if (itensParaSalvar.length > 0) {
        const repoItens = manager.getRepository(ItemMedicaoItem);
        const novosItens: ItemMedicaoItem[] = itensParaSalvar.map((item) =>
          repoItens.create({
            medicao_id: salva.id,
            item_cronograma_id: item.item_cronograma_id,
            quantidade_medida: item.quantidade_medida,
            valor_medido: item.valor_medido,
            // Já nasce aprovada: o ateste é o próprio ato do suporte.
            atestado: true,
            ateste_fiscal_nome: `${usuarioNome} (lançamento retroativo)`,
            ateste_data: agora,
          }),
        );
        await repoItens.save(novosItens);
      }

      // MESMA rotina de consumo da aprovação normal.
      await this.aplicarConsumoSaldoMedicaoAprovada(
        salva.id,
        contratoId,
        manager,
      );

      const repoHistorico = manager.getRepository(HistoricoContrato);
      await repoHistorico.save(
        repoHistorico.create({
          contrato_id: contratoId,
          tipo_acao: TipoAcaoContrato.EDITADO,
          descricao:
            `Medição ${numeroMedicao} registrada retroativamente pelo suporte (já aprovada): ` +
            `período ${this.formatarDataPeriodoBR(dto.periodo_inicio)} a ${this.formatarDataPeriodoBR(dto.periodo_fim)}, ` +
            `valor R$ ${valorMedido.toFixed(2)}, ` +
            `OS ${osVinculada?.numero || 'nenhuma'}` +
            (notaFiscalNumero ? `, NF ${notaFiscalNumero}` : '') +
            ` — motivo: ${motivo}` +
            (avisoForaDoCiclo ? ` — ATENÇÃO: ${avisoForaDoCiclo}` : ''),
          detalhes: JSON.stringify({
            medicao_id: salva.id,
            numero_medicao: numeroMedicao,
            requisicao_id: requisicaoId,
            periodo_inicio: dto.periodo_inicio,
            periodo_fim: dto.periodo_fim,
            valor_medido: valorMedido,
            nota_fiscal_numero: notaFiscalNumero,
            itens: itensParaSalvar,
            motivo,
            aviso_fora_do_ciclo: avisoForaDoCiclo,
          }),
          usuario_id: usuarioId,
          usuario_nome: usuarioNome,
        }),
      );

      return salva.id;
    });

    await this.recalcularAcumuladosMedicoesAprovadas(contratoId);

    this.logger.log(
      `[medicao-retroativa] Contrato ${contrato.numero_contrato}: medição ${numeroMedicao} (${medicaoId}) ` +
        `criada já APROVADA por ${usuarioNome}. Motivo: ${motivo}`,
    );

    const completa = await this.buscarMedicaoCompleta(medicaoId);
    if (avisoForaDoCiclo) {
      return Object.assign(completa, { aviso: avisoForaDoCiclo });
    }
    return completa;
  }

  /**
   * Corrige as DATAS das assinaturas digitais do boletim (ex.: assinatura
   * registrada no sistema num dia, mas formalizada em outro). Altera somente
   * data_assinatura — nome, papel e código de validação ficam intactos.
   * Motivo obrigatório (fica no log); limpa o PDF para forçar regeneração
   * com as novas datas.
   */
  /** 'AAAA-MM-DD HH:MM:SS' (ou Date) como 'DD/MM/AAAA HH:MM', para o histórico. */
  private formatarDataHoraBr(valor: Date | string | null | undefined): string {
    const texto = String(valor ?? '');
    const m = texto.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
    return texto || '-';
  }

  async corrigirDatasAssinaturas(
    medicaoId: string,
    dados: {
      assinaturas: Array<{ id: string; data_assinatura: string }>;
      motivo?: string;
    },
    fiscalNome: string,
    orgaoId: string,
  ): Promise<any[]> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if (medicao.contrato && medicao.contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException(
        'Você não tem permissão para corrigir esta medição',
      );
    }
    if (!Array.isArray(dados.assinaturas) || dados.assinaturas.length === 0) {
      throw new BadRequestException('Informe ao menos uma assinatura para corrigir');
    }
    if (!dados.motivo || dados.motivo.trim().length < 5) {
      throw new BadRequestException('Informe o motivo da correção das datas');
    }

    const mudancas: string[] = [];
    for (const item of dados.assinaturas) {
      const assinatura = await this.assinaturaDigitalRepository.findOne({
        where: {
          id: item.id,
          entidade_tipo: EntidadeTipo.MEDICAO,
          entidade_id: medicaoId,
        },
      });
      if (!assinatura) {
        throw new NotFoundException(
          'Assinatura não encontrada nesta medição',
        );
      }
      // Literal de texto: com Date, o TypeORM grava convertido para UTC e a
      // assinatura corrigida aparece 3 horas adiantada no boletim.
      const novaData = literalDataAssinatura(item.data_assinatura);
      if (!novaData) {
        throw new BadRequestException(
          `Data inválida para a assinatura de ${assinatura.usuario_nome}`,
        );
      }
      await this.assinaturaDigitalRepository.update(assinatura.id, {
        data_assinatura: novaData as any,
      });
      const anterior = this.formatarDataHoraBr(assinatura.data_assinatura);
      mudancas.push(
        `${assinatura.usuario_nome} (${assinatura.papel_assinante}): ${anterior} → ${this.formatarDataHoraBr(novaData)}`,
      );
      this.logger.log(
        `Data da assinatura ${assinatura.papel_assinante} (${assinatura.usuario_nome}) da medição ${medicaoId} ` +
          `alterada de ${assinatura.data_assinatura} para ${novaData} ` +
          `por ${fiscalNome}. Motivo: ${dados.motivo.trim()}`,
      );
    }

    // Rastro no histórico do contrato: até aqui a correção só existia no log do
    // servidor, que some a cada reinício — não dava para saber quem mudou o quê.
    if (medicao.contrato_id && mudancas.length > 0) {
      await this.historicoContratoRepository.save(
        this.historicoContratoRepository.create({
          contrato_id: medicao.contrato_id,
          tipo_acao: 'EDITADO',
          descricao:
            `Medição ${medicao.numero_medicao}: data(s) de assinatura corrigida(s) por ${fiscalNome} — ` +
            `${mudancas.join('; ')} — motivo: ${dados.motivo.trim()}`,
          detalhes: JSON.stringify({ medicao_id: medicaoId, alteracoes: mudancas }),
          usuario_nome: fiscalNome,
        } as any),
      );
    }

    // Boletim precisa ser regenerado para imprimir as novas datas
    await this.medicaoRepository.update(medicaoId, {
      boletim_pdf_url: null,
    } as any);
    return this.listarAssinaturasMedicao(medicaoId);
  }

  /**
   * Remove uma assinatura do boletim (ex.: trocar a fiscal que assinou por
   * outra). A do fornecedor não sai por aqui. O registro completo da
   * assinatura removida fica no histórico do contrato (o código de validação
   * dela deixa de valer) e o PDF guardado é apagado para sair de novo.
   */
  async removerAssinaturaMedicao(
    medicaoId: string,
    assinaturaId: string,
    motivo: string,
    usuarioNome: string,
    orgaoId: string,
  ): Promise<any[]> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if (medicao.contrato && medicao.contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException('Você não tem permissão para alterar esta medição');
    }
    const motivoLimpo = String(motivo || '').trim();
    if (motivoLimpo.length < 10) {
      throw new BadRequestException('Informe o motivo da remoção (mínimo 10 caracteres)');
    }
    const assinatura = await this.assinaturaDigitalRepository.findOne({
      where: { id: assinaturaId, entidade_tipo: EntidadeTipo.MEDICAO, entidade_id: medicaoId },
    });
    if (!assinatura) throw new NotFoundException('Assinatura não encontrada nesta medição');
    if (assinatura.papel_assinante === PapelAssinante.FORNECEDOR) {
      throw new BadRequestException(
        'A assinatura do fornecedor não pode ser removida por aqui. Para o fornecedor assinar de novo, devolva a medição.',
      );
    }

    await this.assinaturaDigitalRepository.delete(assinatura.id);

    if (medicao.contrato_id) {
      await this.historicoContratoRepository.save(
        this.historicoContratoRepository.create({
          contrato_id: medicao.contrato_id,
          tipo_acao: 'EDITADO',
          descricao:
            `Medição ${medicao.numero_medicao}: assinatura de ${assinatura.usuario_nome} (${assinatura.papel_assinante}) ` +
            `de ${this.formatarDataHoraBr(assinatura.data_assinatura)} removida por ${usuarioNome} — motivo: ${motivoLimpo}`,
          // Registro inteiro, para conferência: o código de validação deixa de valer
          detalhes: JSON.stringify({
            medicao_id: medicaoId,
            assinatura_removida: {
              id: assinatura.id,
              papel: assinatura.papel_assinante,
              nome: assinatura.usuario_nome,
              cpf_cnpj: assinatura.usuario_cpf_cnpj,
              cargo: assinatura.usuario_cargo,
              usuario_id: assinatura.usuario_id,
              data_assinatura: assinatura.data_assinatura,
              codigo_validacao: assinatura.codigo_validacao,
              documento_hash: assinatura.documento_hash,
            },
            motivo: motivoLimpo,
          }),
          usuario_nome: usuarioNome,
        } as any),
      );
    }
    this.logger.log(
      `Assinatura ${assinatura.papel_assinante} de ${assinatura.usuario_nome} (código ${assinatura.codigo_validacao}) ` +
        `removida da medição ${medicaoId} por ${usuarioNome}. Motivo: ${motivoLimpo}`,
    );

    // Boletim sai de novo sem a assinatura removida
    const caminho = this.getBoletimPdfPath(medicaoId);
    try {
      if (fs.existsSync(caminho)) fs.unlinkSync(caminho);
    } catch (e) {
      this.logger.warn(`Não foi possível apagar o PDF da medição ${medicaoId}: ${(e as any).message}`);
    }
    await this.medicaoRepository.update(medicaoId, { boletim_pdf_url: null } as any);
    return this.listarAssinaturasMedicao(medicaoId);
  }

  /**
   * Atualiza o JSON execucao_fiscal de uma medição (corrige vigência e dias calculados).
   */
  async corrigirExecucaoFiscal(
    medicaoId: string,
    dados: {
      vigencia_inicio?: string;
      vigencia_fim?: string;
      dias_executados?: number;
      dias_restantes?: number;
      meses_executados?: number;
      dias_executados_extra?: number;
      meses_restantes?: number;
      dias_restantes_extra?: number;
      totais_financeiros?: {
        no_periodo?: number | null;
        ate_periodo?: number | null;
        a_executar?: number | null;
      };
      item_overrides?: Array<{
        item_cronograma_id: string;
        no_periodo?: number;
        ate_periodo?: number;
        a_executar?: number;
        descricao?: string;
        unidade?: string;
      }>;
    },
    orgaoId: string,
  ): Promise<Medicao> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if (medicao.contrato && medicao.contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException(
        'Você não tem permissão para corrigir esta medição',
      );
    }

    const efAtual: any = medicao.execucao_fiscal || {};
    const efNovo: any = {
      ...efAtual,
      ...(dados.vigencia_inicio !== undefined
        ? { vigencia_inicio: dados.vigencia_inicio }
        : {}),
      ...(dados.vigencia_fim !== undefined
        ? { vigencia_fim: dados.vigencia_fim }
        : {}),
      ...(dados.dias_executados !== undefined
        ? { dias_executados: dados.dias_executados }
        : {}),
      ...(dados.dias_restantes !== undefined
        ? { dias_restantes: dados.dias_restantes }
        : {}),
      ...(dados.meses_executados !== undefined
        ? { meses_executados: dados.meses_executados }
        : {}),
      ...(dados.dias_executados_extra !== undefined
        ? { dias_executados_extra: dados.dias_executados_extra }
        : {}),
      ...(dados.meses_restantes !== undefined
        ? { meses_restantes: dados.meses_restantes }
        : {}),
      ...(dados.dias_restantes_extra !== undefined
        ? { dias_restantes_extra: dados.dias_restantes_extra }
        : {}),
    };
    if (dados.totais_financeiros !== undefined) {
      const totaisFinanceirosAtuais = {
        ...(efAtual?.totais_financeiros || {}),
      };
      if (dados.totais_financeiros?.no_periodo === null) {
        delete totaisFinanceirosAtuais.no_periodo;
      } else if (dados.totais_financeiros?.no_periodo !== undefined) {
        totaisFinanceirosAtuais.no_periodo = dados.totais_financeiros.no_periodo;
      }
      if (dados.totais_financeiros?.ate_periodo === null) {
        delete totaisFinanceirosAtuais.ate_periodo;
      } else if (dados.totais_financeiros?.ate_periodo !== undefined) {
        totaisFinanceirosAtuais.ate_periodo = dados.totais_financeiros.ate_periodo;
      }
      if (dados.totais_financeiros?.a_executar === null) {
        delete totaisFinanceirosAtuais.a_executar;
      } else if (dados.totais_financeiros?.a_executar !== undefined) {
        totaisFinanceirosAtuais.a_executar = dados.totais_financeiros.a_executar;
      }
      efNovo.totais_financeiros = totaisFinanceirosAtuais;
    }
    if (dados.item_overrides !== undefined) {
      efNovo.item_overrides = dados.item_overrides;
    }

    await this.medicaoRepository.update(medicaoId, {
      execucao_fiscal: efNovo,
      boletim_pdf_url: null,
    });
    this.logger.log(
      `Execução fiscal corrigida manualmente na medição ${medicaoId}`,
    );
    return this.medicaoRepository.findOne({ where: { id: medicaoId } });
  }

  /**
   * Força a regeneração do boletim PDF, descartando o arquivo anterior.
   */
  async regenerarBoletim(
    medicaoId: string,
    orgaoId: string,
  ): Promise<{ pdf_url: string; filename: string }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if (medicao.contrato && medicao.contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException(
        'Você não tem permissão para regenerar o boletim desta medição',
      );
    }

    // Apaga PDF antigo do disco e limpa URL no banco
    const filePath = this.getBoletimPdfPath(medicaoId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    await this.medicaoRepository.update(medicaoId, { boletim_pdf_url: null });

    return this.gerarPdfOficialMedicao(medicaoId);
  }

  /**
   * Detecta um "buraco" (gap) entre o fim da última medição válida (ou o início
   * da vigência, na primeira) e o início do novo período. Como o físico por
   * tempo deriva do MEDIDO, um intervalo sem medição NÃO é contado como
   * executado — o operador/fornecedor precisa estar ciente. Retorna a mensagem
   * de aviso (markdown) ou null quando não há gap relevante (> 2 dias).
   */
  async detectarGapMedicao(
    contratoId: string,
    periodoInicio: string | Date,
    ignorarMedicaoId?: string | null,
  ): Promise<string | null> {
    if (!periodoInicio) return null;
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) return null;
    const toUtc = (s: string | Date) =>
      new Date(String(s).slice(0, 10) + 'T00:00:00Z');
    const inicio = toUtc(periodoInicio);
    const statusInvalidos = ['REJEITADA', 'REPROVADA', 'CANCELADA', 'RASCUNHO'];
    const medicoes = await this.medicaoRepository.find({
      where: { contrato_id: contratoId },
    });
    const fins = medicoes
      .filter(
        (m) =>
          m.id !== ignorarMedicaoId &&
          m.periodo_fim &&
          !statusInvalidos.includes(String(m.status || '').toUpperCase()),
      )
      .map((m) => toUtc(m.periodo_fim as any).getTime());
    let referencia: Date | null = null;
    if (fins.length > 0) {
      referencia = new Date(Math.max(...fins));
      referencia.setUTCDate(referencia.getUTCDate() + 1);
    } else if (contrato.data_vigencia_inicio) {
      referencia = toUtc(contrato.data_vigencia_inicio as any);
    }
    if (!referencia) return null;
    const diffDias = Math.round(
      (inicio.getTime() - referencia.getTime()) / 86400000,
    );
    if (diffDias <= 2) return null;
    const fmt = (d: Date) =>
      `${String(d.getUTCDate()).padStart(2, '0')}/${String(
        d.getUTCMonth() + 1,
      ).padStart(2, '0')}/${d.getUTCFullYear()}`;
    return (
      `⚠️ **Atenção:** existe um intervalo SEM medição entre ${fmt(referencia)} e ` +
      `${fmt(inicio)} (${diffDias} dias). Esse período NÃO será contado como ` +
      `executado no boletim. Confirme que o serviço realmente não foi prestado nesse intervalo.`
    );
  }

  /**
   * Notifica o fornecedor quando o fiscal corrige uma discriminação.
   */
  private async notificarCorrecaoDiscriminacao(
    medicao: Medicao,
    fiscalNome: string,
    motivo: string,
  ): Promise<void> {
    const contrato =
      medicao.contrato ||
      (await this.contratoRepository.findOne({
        where: { id: medicao.contrato_id },
      }));
    if (!contrato) return;

    const fornecedorDest = await this.getFornecedorDestinatario(contrato);
    if (fornecedorDest.length === 0) return;

    try {
      await this.notificacoesService.criarParaMultiplos(fornecedorDest, {
        orgao_id: contrato.orgao_id,
        tipo: TipoNotificacao.CORRECAO_DISCRIMINACAO_MEDICAO,
        titulo: `Correção na discriminação – Medição #${medicao.numero_medicao}`,
        mensagem: `O fiscal ${fiscalNome} realizou uma correção na discriminação de despesas da medição #${medicao.numero_medicao} do contrato ${contrato.numero_contrato}. Motivo: ${motivo}`,
        prioridade: PrioridadeNotificacao.NORMAL,
        entidade_tipo: 'medicao',
        entidade_id: medicao.id,
        link: `/fornecedor/contratos/${contrato.id}`,
        metadata: {
          medicao_numero: medicao.numero_medicao,
          contrato_numero: contrato.numero_contrato,
          fiscal: fiscalNome,
          motivo_correcao: motivo,
        },
      });
    } catch (error) {
      this.logger.error(
        `Erro ao criar notificação de correção discriminação: ${(error as Error).message}`,
      );
    }
  }

  // ============================================================================
  // EXECUÇÃO FISCAL/FINANCEIRA (auto-calculada)
  // ============================================================================

  /**
   * Calcula o resumo de execução fiscal/financeira por item contratado (EtapaCronograma).
   * Para cada etapa/item:
   *   - no_periodo: valor medido na medição informada (ou na medição mais recente)
   *   - ate_periodo: soma de todas medições aprovadas anteriores
   *   - a_executar: valor_previsto - ate_periodo - no_periodo
   *   - execução temporal baseada nas datas de vigência do contrato
   */
  /**
   * Calcula execução financeira para o FORNECEDOR (sem validar orgaoId).
   * Retorna valores por item e totais.
   *
   * Estrutura de retorno:
   * {
   *   contrato_id: string,
   *   itens: [{
   *     etapa_id: string,
   *     no_periodo: number,
   *     ate_periodo: number,
   *     a_executar: number
   *   }],
   *   totais: {
   *     valor_previsto: number,
   *     no_periodo: number,
   *     ate_periodo: number,
   *     a_executar: number
   *   },
   *   execucao_fiscal: {...}
   * }
   */
  async calcularExecucaoFinanceiraFornecedor(
    contratoId: string,
    medicaoId?: string,
  ): Promise<any> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');

    const usarItensCronograma = await this.usarItensCronograma(contratoId);

    const etapas = usarItensCronograma
      ? []
      : await this.etapaRepository.find({
          where: { contrato_id: contratoId },
          order: { numero_etapa: 'ASC' },
        });

    const itensCronograma = usarItensCronograma
      ? await this.itemCronogramaRepository.find({
          where: { contrato_id: contratoId },
          order: { numero_item: 'ASC' },
        })
      : [];

    // Buscar todas as medições aprovadas
    let medicoesAprovadas = await this.medicaoRepository.find({
      where: { contrato_id: contratoId, status: StatusMedicao.APROVADA },
      order: { numero_medicao: 'ASC' },
    });

    // Buscar a medição atual (se informada)
    let medicaoAtual: Medicao | null = null;
    if (medicaoId) {
      medicaoAtual = await this.medicaoRepository.findOne({
        where: { id: medicaoId },
      });
    }

    const dataCorteCiclo = this.obterDataCorteCicloAtual(
      contrato,
      medicaoAtual?.periodo_inicio,
    );
    medicoesAprovadas = this.filtrarMedicoesPorCiclo(
      medicoesAprovadas,
      dataCorteCiclo,
    );
    if (!medicaoAtual && medicoesAprovadas.length > 0) {
      medicaoAtual = medicoesAprovadas[medicoesAprovadas.length - 1];
    }
    const possuiMedicaoAprovadaPosteriorReferencia =
      !!medicaoAtual &&
      medicoesAprovadas.some(
        (m) =>
          m.id !== medicaoAtual?.id &&
          !this.medicaoAteReferencia(m, medicaoAtual),
      );
    if (medicaoAtual) {
      medicoesAprovadas = medicoesAprovadas.filter((m) =>
        this.medicaoAteReferencia(m, medicaoAtual),
      );
    }
    // Medição ainda em análise soma as pendentes anteriores a ela (a 10ª
    // submetida enxerga a 9ª submetida); aprovada mantém o retrato congelado
    // só com o aprovado — ver em-analise-acumulado.util.
    const emAnalise = incluirEmAnaliseNoAcumulado(medicaoAtual)
      ? await this.carregarValoresEmAnalisePorReferencia(
          contratoId,
          dataCorteCiclo,
          medicaoAtual,
        )
      : {
          valoresPorEtapa: new Map<string, number>(),
          valoresPorItem: new Map<string, number>(),
          quantidadesPorItem: new Map<string, number>(),
          mesesPorItem: new Map<string, number>(),
        };
    const possuiMedicaoAnteriorNoCiclo =
      !!medicaoAtual &&
      (medicoesAprovadas.some((m) => m.id !== medicaoAtual?.id) ||
        emAnalise.valoresPorEtapa.size > 0 ||
        emAnalise.valoresPorItem.size > 0);

    const itensPorMedicao: Record<string, any[]> = {};
    for (const m of medicoesAprovadas) {
      const itens = usarItensCronograma
        ? await this.itemMedicaoItemRepository.find({
            where: { medicao_id: m.id },
            relations: ['itemCronograma'],
          })
        : await this.itemMedicaoRepository.find({
            where: { medicao_id: m.id },
          });
      itensPorMedicao[m.id] = itens;
    }

    let itensMedicaoAtual: any[] = [];
    if (medicaoAtual && medicaoAtual.status !== StatusMedicao.APROVADA) {
      itensMedicaoAtual = usarItensCronograma
        ? await this.itemMedicaoItemRepository.find({
            where: { medicao_id: medicaoAtual.id },
            relations: ['itemCronograma'],
          })
        : await this.itemMedicaoRepository.find({
            where: { medicao_id: medicaoAtual.id },
          });
    }

    const boletimPorQuantidade =
      !!(contrato as any).boletim_por_quantidade && usarItensCronograma;

    const obterQuantidadeItemMedicao = (itemMedicao: any): number =>
      Number(itemMedicao?.quantidade_medida) || 0;

    // Calcular execução por etapa/item
    const resultado = usarItensCronograma
      ? itensCronograma.map((item) => {
          const valorPrevisto =
            Number(item.valor_total) ||
            Number(item.valor_unitario) * Number(item.quantidade) ||
            0;
          const quantidadeTotal = quantidadeFisicaTotalContratada(item);
          const unidadeMedida = (item as any).unidade_medida || 'UNIDADE';

          const obterValorBrutoItemMedicao = (
            itemMedicao: any,
            medicaoReferencia?: Medicao | null,
          ): number => {
            // O valor salvo no item e autoridade: no proporcional mensal com varios
            // itens, os centavos sao distribuidos para fechar o total do boletim.

            const valorSalvoItem = Number(itemMedicao?.valor_medido);
            if (Number.isFinite(valorSalvoItem) && valorSalvoItem > 0) {
              return valorSalvoItem;
            }

            const valorMensalCorrigido = this.calcularValorMensalProporcionalExato(
              itemMedicao?.itemCronograma,
              Number(itemMedicao?.quantidade_medida || 0),
              medicaoReferencia?.periodo_inicio,
              medicaoReferencia?.periodo_fim,
            );
            if (
              valorMensalCorrigido != null &&
              Number.isFinite(valorMensalCorrigido) &&
              valorMensalCorrigido > 0
            ) {
              return valorMensalCorrigido;
            }
            // Prioriza o valor_medido armazenado no item (calculado na criação com precisão correta).
            // Isso garante que execucao_financeira.no_periodo seja idêntico ao valor_medido da medição,
            // independente de arredondamentos de quantidade_medida (ex.: itens MENSAL com fator 11/30).
            const valorArmazenado = Number(itemMedicao?.valor_medido);
            if (Number.isFinite(valorArmazenado) && valorArmazenado > 0) {
              return valorArmazenado;
            }
            // Fallback para itens sem valor_medido: usa truncarMoedaReais2Casas (igual à criação)
            const quantidadeMedida =
              Number(itemMedicao?.quantidade_medida) || 0;
            const valorUnitario =
              Number(
                itemMedicao?.itemCronograma?.valor_unitario ??
                  item.valor_unitario,
              ) || 0;
            if (quantidadeMedida > 0 && valorUnitario > 0) {
              return truncarMoedaReais2Casas(quantidadeMedida * valorUnitario);
            }
            return 0;
          };

          // Acumular em centavos para evitar drift de ponto flutuante ao somar medições
          let centAnterior = 0;
          let centAprovadoHistorico = 0;
          let quantidadeAprovadaHistorica = 0;
          for (const m of medicoesAprovadas) {
            const itensM = itensPorMedicao[m.id] || [];
            const itemMedicao = itensM.find(
              (i) => (i as any).item_cronograma_id === item.id,
            );
            if (itemMedicao) {
              const valorHistorico = Math.round(
                obterValorBrutoItemMedicao(itemMedicao, m) * 100,
              );
              centAprovadoHistorico += valorHistorico;
              quantidadeAprovadaHistorica +=
                obterQuantidadeItemMedicao(itemMedicao);
            }
            if (medicaoAtual && m.id === medicaoAtual.id) continue;
            if (itemMedicao) {
              centAnterior += Math.round(
                obterValorBrutoItemMedicao(itemMedicao, m) * 100,
              );
            }
          }

          let centNoPeriodo = 0;
          let quantidadeNoPeriodo = 0;
          if (medicaoAtual) {
            const itensFonte =
              medicaoAtual.status === StatusMedicao.APROVADA
                ? itensPorMedicao[medicaoAtual.id] || []
                : itensMedicaoAtual;
            const itemMedicao = itensFonte.find(
              (i: any) => i.item_cronograma_id === item.id,
            );
            if (itemMedicao) {
              centNoPeriodo = Math.round(
                obterValorBrutoItemMedicao(itemMedicao, medicaoAtual) * 100,
              );
              quantidadeNoPeriodo = obterQuantidadeItemMedicao(itemMedicao);
            }
          }

          // Em ciclo renovado, item MENSAL só possui migração quando ela foi
          // declarada em valor_migracao_reais. A diferença entre
          // item.quantidade_medida e as medições aprovadas pode conter
          // arredondamento de período parcial (ex.: 7/30) e não é baseline.
          // A migração declarada em R$ vale para qualquer unidade e entra em
          // TODAS as medições (é anterior ao sistema). Sem ela, item não mensal
          // só enxerga a migração na medição mais recente — 002/2026: a
          // implantação paga em março sumia dos retratos de abril a setembro.
          const valorMigracaoDeclarada = Number(
            (item as any).valor_migracao_reais || 0,
          );
          const temMigracaoDeclarada = valorMigracaoDeclarada > 0;
          const quantidadeMigracao = temMigracaoDeclarada
            ? (Number(item.valor_unitario) || 0) > 0
              ? valorMigracaoDeclarada / Number(item.valor_unitario)
              : 0
            : unidadeMedida === 'MENSAL' && dataCorteCiclo
              ? 0
              : possuiMedicaoAprovadaPosteriorReferencia
                ? 0
                : Math.max(
                    0,
                    (Number(item.quantidade_medida) || 0) -
                      quantidadeAprovadaHistorica,
                  );
          const centMigracao = temMigracaoDeclarada
            ? Math.round(valorMigracaoDeclarada * 100)
            : produtoQuantidadeValorUnitarioCentavos(
                quantidadeMigracao,
                Number(item.valor_unitario),
              );

          const centEmAnaliseOutras = Math.round(
            (emAnalise.valoresPorItem.get(item.id) || 0) * 100,
          );
          const centAtePeriodo =
            centAnterior + centNoPeriodo + centMigracao + centEmAnaliseOutras;
          const noPeriodo = centavosParaReaisTrunc2(centNoPeriodo);
          const atePeriodo = centavosParaReaisTrunc2(centAtePeriodo);
          const quantidadeEmAnaliseOutras =
            emAnalise.quantidadesPorItem.get(item.id) || 0;
          const quantidadeAtePeriodo =
            quantidadeMigracao +
            quantidadeAprovadaHistorica +
            quantidadeEmAnaliseOutras -
            (medicaoAtual?.status === StatusMedicao.APROVADA
              ? quantidadeNoPeriodo
              : 0) +
            quantidadeNoPeriodo;
          // Mês que passou sem serviço não volta: sai do a executar sem entrar
          // no até o período (002/2026: fevereiro sem sustentação).
          const quantidadeSemServico = Math.max(
            0,
            Number((item as any).meses_sem_servico) || 0,
          );
          const centSemServico = produtoQuantidadeValorUnitarioCentavos(
            quantidadeSemServico,
            Number(item.valor_unitario),
          );
          const quantidadeAExecutar = Math.max(
            0,
            quantidadeTotal - quantidadeAtePeriodo - quantidadeSemServico,
          );
          // Para não-MENSAL: computa via qtd×vu (evita floor(total)-floor(ate) ≠ floor(total-ate))
          // Para MENSAL: usa aritmética monetária pois qtd é fracionária (meses proporcionais)
          const aExecutar =
            unidadeMedida === 'MENSAL'
              ? centSemServico > 0
                ? centavosParaReaisTrunc2(
                    Math.max(
                      0,
                      Math.round(valorPrevisto * 100) -
                        centAtePeriodo -
                        centSemServico,
                    ),
                  )
                : truncarMoedaReais2Casas(Math.max(0, valorPrevisto - atePeriodo))
              : centavosParaReaisTrunc2(
                  produtoQuantidadeValorUnitarioCentavos(
                    quantidadeAExecutar,
                    Number(item.valor_unitario),
                  ),
                );

          const base: any = {
            etapa_id: item.id,
            numero_etapa: item.numero_item,
            descricao: item.descricao,
            valor_previsto: truncarMoedaReais2Casas(valorPrevisto),
            percentual_fisico: 0,
            no_periodo: noPeriodo,
            ate_periodo: atePeriodo,
            a_executar: aExecutar,
            unidade_medida: unidadeMedida,
          };
          if (centSemServico > 0) {
            base.quantidade_sem_servico = quantidadeSemServico;
            base.valor_sem_servico = centavosParaReaisTrunc2(centSemServico);
          }
          if (boletimPorQuantidade) {
            base.quantidade_no_periodo =
              Math.round(quantidadeNoPeriodo * 100) / 100;
            base.quantidade_ate_periodo =
              Math.round(quantidadeAtePeriodo * 100) / 100;
            base.quantidade_a_executar =
              Math.round(quantidadeAExecutar * 100) / 100;
          }
          // Item "unidades por mês × meses" (20 veículos × 12): o saldo segue em
          // unidade-mês, mas o boletim lê por mês e mostra as unidades à parte.
          if (ehItemRecorrenteMensal(item as any)) {
            const anteriores: Array<{ meses: number; unidades: number }> = [];
            for (const m of medicoesAprovadas) {
              if (medicaoAtual && m.id === medicaoAtual.id) continue;
              const itemMedicao = (itensPorMedicao[m.id] || []).find(
                (i) => (i as any).item_cronograma_id === item.id,
              );
              const unidades = itemMedicao ? obterQuantidadeItemMedicao(itemMedicao) : 0;
              if (unidades > 0) {
                anteriores.push({
                  meses: mesesDoPeriodo(m.periodo_inicio, m.periodo_fim),
                  unidades,
                });
              }
            }
            if (quantidadeEmAnaliseOutras > 0) {
              anteriores.push({
                meses: emAnalise.mesesPorItem.get(item.id) || 0,
                unidades: quantidadeEmAnaliseOutras,
              });
            }
            const atual = medicaoAtual
              ? {
                  meses:
                    quantidadeNoPeriodo > 0
                      ? mesesDoPeriodo(medicaoAtual.periodo_inicio, medicaoAtual.periodo_fim)
                      : 0,
                  unidades: quantidadeNoPeriodo,
                }
              : null;
            const resumo = resumoRecorrente(
              Number(item.quantidade) || 0,
              Number((item as any).quantidade_meses) || 1,
              anteriores,
              atual,
            );
            base.recorrente = {
              ...resumo,
              texto_fiscal: textoMesesFiscal(resumo),
              // colunas do boletim: meses em cima, unidades embaixo, cada uma na sua
              texto_colunas: textoColunasFiscal(resumo, unidadeMedida),
              texto_unidades: textoLinhaUnidades(resumo, unidadeMedida),
            };
            // O veículo não entregue num mês fechado não vai "para frente":
            // sai do a executar (unidades e valor). O órgão paga só o entregue.
            const centNaoUtilizado = produtoQuantidadeValorUnitarioCentavos(
              resumo.unidades_nao_utilizadas,
              Number(item.valor_unitario),
            );
            base.recorrente.valor_nao_utilizado = centavosParaReaisTrunc2(centNaoUtilizado);
            // Nota do boletim: registra no histórico que o mês teve unidade não entregue
            base.recorrente.observacao = textoObservacaoNaoEntregue(
              resumo,
              unidadeMedida,
              competenciaDoPeriodo(medicaoAtual?.periodo_inicio),
              item.numero_item,
              Number(item.valor_unitario) || 0,
            );
            base.a_executar = centavosParaReaisTrunc2(
              Math.max(0, Math.round(valorPrevisto * 100) - centAtePeriodo - centNaoUtilizado),
            );
            if (boletimPorQuantidade) {
              base.quantidade_a_executar = resumo.unidades_a_executar;
            }
          }
          // Item fisicamente concluído: zera resíduo financeiro de truncamento (≤ 0,02)
          if (
            Math.round(quantidadeAExecutar * 100) / 100 <= 0.005 &&
            base.a_executar > 0 &&
            base.a_executar <= 0.02
          ) {
            base.a_executar = 0;
          }
          return base;
        })
      : etapas.map((etapa) => {
          const valorPrevisto = Number(etapa.valor_previsto) || 0;

          let valorAnterior = 0;
          for (const m of medicoesAprovadas) {
            if (medicaoAtual && m.id === medicaoAtual.id) continue;
            const itensM = itensPorMedicao[m.id] || [];
            const itemEtapa = itensM.find((i) => i.etapa_id === etapa.id);
            if (itemEtapa) {
              valorAnterior += Number(itemEtapa.valor_medido) || 0;
            }
          }

          let noPeriodo = 0;
          if (medicaoAtual) {
            if (medicaoAtual.status === StatusMedicao.APROVADA) {
              const itensM = itensPorMedicao[medicaoAtual.id] || [];
              const itemEtapa = itensM.find((i) => i.etapa_id === etapa.id);
              if (itemEtapa) {
                noPeriodo = Number(itemEtapa.valor_medido) || 0;
              }
            } else {
              const itemEtapa = itensMedicaoAtual.find(
                (i) => i.etapa_id === etapa.id,
              );
              if (itemEtapa) {
                noPeriodo = Number(itemEtapa.valor_medido) || 0;
              }
            }
          }

          const atePeriodo =
            valorAnterior +
            noPeriodo +
            (emAnalise.valoresPorEtapa.get(etapa.id) || 0);
          const aExecutar = Math.max(0, valorPrevisto - atePeriodo);

          return {
            etapa_id: etapa.id,
            numero_etapa: etapa.numero_etapa,
            descricao: etapa.descricao,
            valor_previsto: truncarMoedaReais2Casas(valorPrevisto),
            percentual_fisico: Number(etapa.percentual_fisico) || 0,
            no_periodo: truncarMoedaReais2Casas(noPeriodo),
            ate_periodo: truncarMoedaReais2Casas(atePeriodo),
            a_executar: truncarMoedaReais2Casas(aExecutar),
          };
        });

    // Aplicar overrides financeiros manuais armazenados em execucao_fiscal.item_overrides (campos fin_*)
    if (medicaoAtual) {
      const efFiscal: any = (medicaoAtual as any).execucao_fiscal || {};
      const finOverrides: any[] = efFiscal.item_overrides || [];
      for (const ov of finOverrides) {
        const item = resultado.find(
          (r: any) => r.etapa_id === ov.item_cronograma_id,
        );
        if (item) {
          if (ov.fin_no_periodo != null)
            item.no_periodo = Number(ov.fin_no_periodo);
          if (ov.fin_ate_periodo != null)
            item.ate_periodo = Number(ov.fin_ate_periodo);
          if (ov.fin_a_executar != null)
            item.a_executar = Number(ov.fin_a_executar);
        }
      }
    }

    // Calcular execução temporal (fiscal) - usando ano comercial de 360 dias (12 meses x 30 dias)
    // Quando boletim_por_quantidade, não calcular execução em dias
    const vigenciaInicio = contrato.data_vigencia_inicio
      ? new Date(contrato.data_vigencia_inicio as any)
      : null;
    const vigenciaFim = contrato.data_vigencia_fim
      ? new Date(contrato.data_vigencia_fim as any)
      : null;

    let execucaoFiscal: any = null;
    if (!boletimPorQuantidade && vigenciaInicio && vigenciaFim) {
      // Para execução temporal, usar data final da medição atual se existir, senão data atual
      // Para ano comercial: total sempre 360 dias para contratos anuais
      const totalDias = 360;

      // Físico por TEMPO reflete o MEDIDO (soma das medições + migração), não o
      // calendário corrido entre vigência e período. Caso contrário um mês
      // "pulado" (sem medição) infla o executado (ex.: 004/2025 — maio sem
      // medição mostrava 4m19d em vez de 3m19d). O financeiro (ate_periodo) já
      // soma apenas as medições reais do ciclo e inclui a migração, então
      // derivamos os dias da fração executada do financeiro (executado/previsto).
      // Base do tempo: apenas os itens MENSAIS quando existirem — itens de
      // valor fixo/unidade (laudos, exames) não andam com o calendário e
      // distorciam a fração (058/2023: julho saía 6m17d em vez de 7m26d).
      const linhasTempoFiscal = resultado.filter(
        (r: any) => String((r as any).unidade_medida || '') === 'MENSAL',
      );
      const baseTempoFiscal =
        linhasTempoFiscal.length > 0 ? linhasTempoFiscal : resultado;
      const totalAteCentFiscal = baseTempoFiscal.reduce(
        (s: any, r: any) => s + Math.round((Number(r.ate_periodo) || 0) * 100),
        0,
      );
      const totalPrevCentFiscal = baseTempoFiscal.reduce(
        (s: any, r: any) =>
          s + Math.round((Number(r.valor_previsto) || 0) * 100),
        0,
      );
      const fracaoExecutada =
        totalPrevCentFiscal > 0 ? totalAteCentFiscal / totalPrevCentFiscal : 0;
      const diasExecutados = Math.min(
        360,
        Math.max(0, Math.round(fracaoExecutada * 360)),
      );
      // Mês sem serviço também não volta no tempo restante
      const totalSemServicoCentFiscal = baseTempoFiscal.reduce(
        (s: any, r: any) =>
          s + Math.round((Number(r.valor_sem_servico) || 0) * 100),
        0,
      );
      const diasSemServico =
        totalPrevCentFiscal > 0
          ? Math.round((totalSemServicoCentFiscal / totalPrevCentFiscal) * 360)
          : 0;
      const diasRestantes = Math.max(
        0,
        totalDias - diasExecutados - diasSemServico,
      );

      // Usar ano comercial: 12 meses de 30 dias = 360 dias
      execucaoFiscal = {
        vigencia_inicio: vigenciaInicio.toISOString().split('T')[0],
        vigencia_fim: vigenciaFim.toISOString().split('T')[0],
        total_dias: totalDias,
        dias_executados: diasExecutados,
        dias_restantes: diasRestantes,
        meses_executados: Math.floor(diasExecutados / 30),
        dias_executados_extra: diasExecutados % 30,
        meses_restantes: Math.floor(diasRestantes / 30),
        dias_restantes_extra: diasRestantes % 30,
        ano_comercial: true, // Flag para indicar uso de ano comercial
      };
    }

    // Totais
    const totalNoPeriodoCent = resultado.reduce(
      (s, r) => s + Math.round((Number(r.no_periodo) || 0) * 100),
      0,
    );
    const totalAtePeriodoCent = resultado.reduce(
      (s, r) => s + Math.round((Number(r.ate_periodo) || 0) * 100),
      0,
    );
    const totalPrevistoCent = resultado.reduce(
      (s, r) => s + Math.round((Number(r.valor_previsto) || 0) * 100),
      0,
    );
    const totalNoPeriodo = centavosParaReaisTrunc2(totalNoPeriodoCent);
    const totalAtePeriodo = centavosParaReaisTrunc2(totalAtePeriodoCent);
    const totalPrevisto = centavosParaReaisTrunc2(totalPrevistoCent);
    const ajusteMigracao = Number(contrato.valor_executado_anterior) || 0;
    const totalAtePeriodoComAjuste = totalAtePeriodo + ajusteMigracao;
    // Fora do saldo: não utilizado de item recorrente + mês sem serviço
    const valorForaDoSaldo = (r: any): number =>
      (Number(r?.recorrente?.valor_nao_utilizado) || 0) +
      (Number(r?.valor_sem_servico) || 0);
    const totalNaoUtilizado =
      resultado.reduce(
        (s, r) => s + Math.round(valorForaDoSaldo(r) * 100),
        0,
      ) / 100;
    const totalAExecutar = Math.max(
      0,
      totalPrevisto - totalAtePeriodoComAjuste - totalNaoUtilizado,
    );
    const totalAtePeriodoGlobalExibicao = Math.min(
      totalPrevisto,
      totalAtePeriodoComAjuste,
    );
    const ajusteGlobalParaDistribuir =
      totalAtePeriodoGlobalExibicao - totalAtePeriodo;

    const baseRateio = resultado.map((item) => ({
      valor_previsto: Number(item.valor_previsto) || 0,
    }));
    const totalBaseRateio = baseRateio.reduce(
      (s, item) => s + item.valor_previsto,
      0,
    );
    let ajusteRateadoAcumulado = 0;

    const resultadoComVisoes = resultado.map((item, index) => {
      const valorPrevistoItem = Number(item.valor_previsto) || 0;
      const proporcao =
        totalBaseRateio > 0 ? valorPrevistoItem / totalBaseRateio : 0;
      const ajusteRateado =
        index === resultado.length - 1
          ? ajusteGlobalParaDistribuir - ajusteRateadoAcumulado
          : Math.round(ajusteGlobalParaDistribuir * proporcao * 100) / 100;
      ajusteRateadoAcumulado += ajusteRateado;

      const noPeriodoItem = Number(item.no_periodo) || 0;
      const atePeriodoItem = Number(item.ate_periodo) || 0;
      const aExecutarItem = Number(item.a_executar) || 0;
      const atePeriodoGlobal = atePeriodoItem + ajusteRateado;
      // Item recorrente: o nao utilizado em mes fechado sai do a executar
      // tambem na visao global (o PDF prefere a_executar_global). O mesmo
      // vale para o mês sem serviço.
      const naoUtilizadoItem = valorForaDoSaldo(item);
      const aExecutarGlobal = Math.max(
        0,
        valorPrevistoItem - atePeriodoGlobal - naoUtilizadoItem,
      );

      return {
        ...item,
        no_periodo: noPeriodoItem,
        ate_periodo: atePeriodoItem,
        a_executar: aExecutarItem,
        no_periodo_item: noPeriodoItem,
        ate_periodo_item: atePeriodoItem,
        a_executar_item: aExecutarItem,
        no_periodo_global: noPeriodoItem,
        ate_periodo_global: atePeriodoGlobal,
        a_executar_global: aExecutarGlobal,
      };
    });

    return {
      contrato_id: contratoId,
      itens: resultadoComVisoes,
      totais: {
        valor_previsto: totalPrevisto,
        no_periodo: totalNoPeriodo,
        ate_periodo: totalAtePeriodoGlobalExibicao,
        a_executar: Math.max(
          0,
          totalPrevisto - totalAtePeriodoGlobalExibicao - totalNaoUtilizado,
        ),
      },
      ajuste_migracao: Math.round(ajusteMigracao * 100) / 100,
      execucao_fiscal: execucaoFiscal,
      execucao_fiscal_por_quantidade: boletimPorQuantidade,
      medicao_referencia: medicaoAtual
        ? {
            id: medicaoAtual.id,
            numero_medicao: medicaoAtual.numero_medicao,
            periodo_inicio: medicaoAtual.periodo_inicio,
            periodo_fim: medicaoAtual.periodo_fim,
          }
        : null,
    };
  }

  async calcularExecucaoFinanceira(
    contratoId: string,
    orgaoId: string,
    medicaoId?: string,
  ): Promise<any> {
    const contrato = await this.contratoRepository.findOne({
      where: { id: contratoId },
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');

    if (contrato.orgao_id !== orgaoId) {
      throw new ForbiddenException('Você não tem acesso a este contrato');
    }

    const etapas = await this.etapaRepository.find({
      where: { contrato_id: contratoId },
      order: { numero_etapa: 'ASC' },
    });

    // Buscar todas as medições aprovadas
    let medicoesAprovadas = await this.medicaoRepository.find({
      where: { contrato_id: contratoId, status: StatusMedicao.APROVADA },
      order: { numero_medicao: 'ASC' },
    });

    // Buscar a medição atual (se informada)
    let medicaoAtual: Medicao | null = null;
    if (medicaoId) {
      medicaoAtual = await this.medicaoRepository.findOne({
        where: { id: medicaoId },
      });
    }

    // Buscar itens de cada medição aprovada
    const dataCorteCiclo = this.obterDataCorteCicloAtual(
      contrato,
      medicaoAtual?.periodo_inicio,
    );
    medicoesAprovadas = this.filtrarMedicoesPorCiclo(
      medicoesAprovadas,
      dataCorteCiclo,
    );
    if (!medicaoAtual && medicoesAprovadas.length > 0) {
      medicaoAtual = medicoesAprovadas[medicoesAprovadas.length - 1];
    }
    if (medicaoAtual) {
      medicoesAprovadas = medicoesAprovadas.filter((m) =>
        this.medicaoAteReferencia(m, medicaoAtual),
      );
    }
    const emAnalise = await this.carregarValoresEmAnalisePorReferencia(
      contratoId,
      dataCorteCiclo,
      medicaoAtual,
    );
    const possuiMedicaoAnteriorNoCiclo =
      !!medicaoAtual &&
      (medicoesAprovadas.some((m) => m.id !== medicaoAtual?.id) ||
        emAnalise.valoresPorEtapa.size > 0 ||
        emAnalise.valoresPorItem.size > 0);

    const itensPorMedicao: Record<string, ItemMedicao[]> = {};
    for (const m of medicoesAprovadas) {
      itensPorMedicao[m.id] = await this.itemMedicaoRepository.find({
        where: { medicao_id: m.id },
      });
    }

    // Se temos uma medição atual não aprovada, buscar itens dela
    let itensMedicaoAtual: ItemMedicao[] = [];
    if (medicaoAtual && medicaoAtual.status !== StatusMedicao.APROVADA) {
      itensMedicaoAtual = await this.itemMedicaoRepository.find({
        where: { medicao_id: medicaoAtual.id },
      });
    }

    // Calcular execução por etapa
    const resultado = etapas.map((etapa) => {
      const valorPrevisto = Number(etapa.valor_previsto) || 0;

      // Somar valores aprovados para esta etapa
      let atePeríodo = 0;
      for (const m of medicoesAprovadas) {
        // Se a medição atual é aprovada, tratar no_periodo separado
        if (medicaoAtual && m.id === medicaoAtual.id) continue;
        const itensM = itensPorMedicao[m.id] || [];
        const itemEtapa = itensM.find((i) => i.etapa_id === etapa.id);
        if (itemEtapa) {
          atePeríodo += Number(itemEtapa.valor_medido) || 0;
        }
      }
      atePeríodo += emAnalise.valoresPorEtapa.get(etapa.id) || 0;

      // Valor no período (medição atual)
      let noPeriodo = 0;
      if (medicaoAtual) {
        if (medicaoAtual.status === StatusMedicao.APROVADA) {
          // Se aprovada, buscar dos itens aprovados
          const itensM = itensPorMedicao[medicaoAtual.id] || [];
          const itemEtapa = itensM.find((i) => i.etapa_id === etapa.id);
          if (itemEtapa) {
            noPeriodo = Number(itemEtapa.valor_medido) || 0;
          }
        } else {
          // Se não aprovada, buscar dos itens da medição atual
          const itemEtapa = itensMedicaoAtual.find(
            (i) => i.etapa_id === etapa.id,
          );
          if (itemEtapa) {
            noPeriodo = Number(itemEtapa.valor_medido) || 0;
          }
        }
      }

      const aExecutar = Math.max(0, valorPrevisto - atePeríodo - noPeriodo);

      return {
        etapa_id: etapa.id,
        numero_etapa: etapa.numero_etapa,
        descricao: etapa.descricao,
        valor_previsto: truncarMoedaReais2Casas(valorPrevisto),
        percentual_fisico: Number(etapa.percentual_fisico) || 0,
        // Execução financeira — truncar em 2 casas (não arredondar)
        no_periodo: truncarMoedaReais2Casas(noPeriodo),
        ate_periodo: truncarMoedaReais2Casas(atePeríodo),
        a_executar: truncarMoedaReais2Casas(aExecutar),
      };
    });

    // Aplicar overrides financeiros manuais armazenados em execucao_fiscal.item_overrides (campos fin_*)
    if (medicaoAtual) {
      const efFiscal: any = (medicaoAtual as any).execucao_fiscal || {};
      const finOverrides: any[] = efFiscal.item_overrides || [];
      for (const ov of finOverrides) {
        const item = resultado.find(
          (r: any) => r.etapa_id === ov.item_cronograma_id,
        );
        if (item) {
          if (ov.fin_no_periodo != null)
            item.no_periodo = Number(ov.fin_no_periodo);
          if (ov.fin_ate_periodo != null)
            item.ate_periodo = Number(ov.fin_ate_periodo);
          if (ov.fin_a_executar != null)
            item.a_executar = Number(ov.fin_a_executar);
        }
      }
    }

    // Calcular execução temporal (fiscal) - usando ano comercial de 360 dias (12 meses x 30 dias)
    const vigenciaInicio = contrato.data_vigencia_inicio
      ? new Date(contrato.data_vigencia_inicio as any)
      : null;
    const vigenciaFim = contrato.data_vigencia_fim
      ? new Date(contrato.data_vigencia_fim as any)
      : null;

    let execucaoFiscal: any = null;
    if (vigenciaInicio && vigenciaFim) {
      // Para execução temporal, usar data final da medição atual se existir, senão data atual
      // Para ano comercial: total sempre 360 dias para contratos anuais
      const totalDias = 360;

      // Físico por TEMPO reflete o MEDIDO (financeiro), não o calendário corrido,
      // para que um mês "pulado" (sem medição) não infle o executado. Mesma regra
      // da gêmea calcularExecucaoFinanceiraFornecedor.
      // Base do tempo: apenas os itens MENSAIS quando existirem — itens de
      // valor fixo/unidade (laudos, exames) não andam com o calendário e
      // distorciam a fração (058/2023: julho saía 6m17d em vez de 7m26d).
      const linhasTempoFiscal = resultado.filter(
        (r: any) => String((r as any).unidade_medida || '') === 'MENSAL',
      );
      const baseTempoFiscal =
        linhasTempoFiscal.length > 0 ? linhasTempoFiscal : resultado;
      const totalAteCentFiscal = baseTempoFiscal.reduce(
        (s: any, r: any) => s + Math.round((Number(r.ate_periodo) || 0) * 100),
        0,
      );
      const totalPrevCentFiscal = baseTempoFiscal.reduce(
        (s: any, r: any) =>
          s + Math.round((Number(r.valor_previsto) || 0) * 100),
        0,
      );
      const fracaoExecutada =
        totalPrevCentFiscal > 0 ? totalAteCentFiscal / totalPrevCentFiscal : 0;
      const diasExecutados = Math.min(
        360,
        Math.max(0, Math.round(fracaoExecutada * 360)),
      );
      const diasRestantes = Math.max(0, totalDias - diasExecutados);

      // Usar ano comercial: 12 meses de 30 dias = 360 dias
      execucaoFiscal = {
        vigencia_inicio: vigenciaInicio.toISOString().split('T')[0],
        vigencia_fim: vigenciaFim.toISOString().split('T')[0],
        total_dias: totalDias,
        dias_executados: diasExecutados,
        dias_restantes: diasRestantes,
        meses_executados: Math.floor(diasExecutados / 30),
        dias_executados_extra: diasExecutados % 30,
        meses_restantes: Math.floor(diasRestantes / 30),
        dias_restantes_extra: diasRestantes % 30,
        ano_comercial: true, // Flag para indicar uso de ano comercial
      };
    }

    // Totais
    const totalNoPeriodo = resultado.reduce((s, r) => s + r.no_periodo, 0);
    const totalAtePeriodo = resultado.reduce((s, r) => s + r.ate_periodo, 0);
    const totalAExecutar = resultado.reduce((s, r) => s + r.a_executar, 0);
    const totalPrevisto = resultado.reduce((s, r) => s + r.valor_previsto, 0);

    return {
      contrato_id: contratoId,
      itens: resultado,
      totais: {
        valor_previsto: Math.round(totalPrevisto * 100) / 100,
        no_periodo: Math.round(totalNoPeriodo * 100) / 100,
        ate_periodo: Math.round(totalAtePeriodo * 100) / 100,
        a_executar: Math.round(totalAExecutar * 100) / 100,
      },
      execucao_fiscal: execucaoFiscal,
      medicao_referencia: medicaoAtual
        ? {
            id: medicaoAtual.id,
            numero_medicao: medicaoAtual.numero_medicao,
            status: medicaoAtual.status,
          }
        : null,
    };
  }

  // ============================================================================
  // ASSINATURA DIGITAL DO BOLETIM DE MEDIÇÃO
  // ============================================================================

  /**
   * Registra uma assinatura digital para o Boletim de Medição.
   * Retorna o código de validação para inclusão no PDF.
   * Usa o mesmo módulo de assinaturas das OS/OF.
   */
  async registrarAssinaturaMedicao(
    medicaoId: string,
    dados: {
      orgao_id?: string;
      papel: 'FORNECEDOR' | 'FISCAL' | 'GESTOR' | 'ENGENHEIRO';
      usuario_id?: string;
      usuario_nome: string;
      usuario_cpf_cnpj: string;
      usuario_cargo?: string;
      usuario_matricula?: string;
      usuario_portaria?: string;
      ip_address?: string;
      user_agent?: string;
    },
  ): Promise<{
    codigo_validacao: string;
    codigo_formatado: string;
    data_assinatura: Date;
  }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    // Resolve orgao_id from the medição's contract when not provided (e.g. fornecedor users)
    const orgaoId = dados.orgao_id || (medicao as any).contrato?.orgao_id || '';

    const papelMap: Record<string, PapelAssinante> = {
      FORNECEDOR: PapelAssinante.FORNECEDOR,
      FISCAL: PapelAssinante.FISCAL,
      GESTOR: PapelAssinante.GESTOR,
      ENGENHEIRO: PapelAssinante.ENGENHEIRO,
    };

    const assinatura = await this.assinaturasService.registrarAssinatura({
      orgao_id: orgaoId,
      entidade_tipo: EntidadeTipo.MEDICAO,
      entidade_id: medicaoId,
      papel_assinante: papelMap[dados.papel] || PapelAssinante.FORNECEDOR,
      usuario_id: dados.usuario_id,
      usuario_nome: dados.usuario_nome,
      usuario_cpf_cnpj: dados.usuario_cpf_cnpj,
      usuario_cargo: dados.usuario_cargo,
      usuario_matricula: dados.usuario_matricula,
      usuario_portaria: dados.usuario_portaria,
      ip_address: dados.ip_address,
      user_agent: dados.user_agent,
    });

    this.logger.log(
      `Assinatura registrada para medição ${medicaoId} — código: ${assinatura.codigo_validacao}`,
    );

    return {
      codigo_validacao: assinatura.codigo_validacao,
      codigo_formatado: this.assinaturasService.formatarCodigoValidacao(
        assinatura.codigo_validacao,
      ),
      data_assinatura: assinatura.data_assinatura,
    };
  }

  // =========================================================
  // OTP — Assinatura Digital para Boletim de Medição
  // =========================================================

  /**
   * Solicita envio de OTP para o fornecedor via WhatsApp e/ou email.
   * Retorna os canais utilizados e dados mascarados.
   */
  async solicitarOtpAssinaturaMedicao(
    medicaoId: string,
    fornecedorId: string,
  ): Promise<{
    canais_enviados: string[];
    telefone_mascarado?: string;
    email_mascarado?: string;
  }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    // Antes de pedir ou conferir o código: não deixa o fornecedor assinar uma
    // medição que não vai poder ser enviada (discriminação ≠ valor da nota).
    await this.exigirDiscriminacaoFechandoNota(medicao);

    const contrato =
      medicao.contrato ||
      (await this.contratoRepository.findOne({
        where: { id: medicao.contrato_id },
      }));
    if (!contrato) throw new NotFoundException('Contrato não encontrado');

    if (contrato.fornecedor_id !== fornecedorId) {
      throw new ForbiddenException(
        'Você não tem permissão para assinar esta medição',
      );
    }

    const fornecedor = await this.fornecedorRepository.findOne({
      where: { id: fornecedorId },
    });
    if (!fornecedor) throw new NotFoundException('Fornecedor não encontrado');

    const orgaoId = contrato.orgao_id || '';
    const usuarioNome =
      fornecedor.razao_social || fornecedor.nome_fantasia || '';

    // Gerar código OTP único para ambos os canais
    const codigo = randomInt(100000, 1000000).toString();

    const canaisEnviados: string[] = [];
    let telefoneMascarado: string | undefined;
    let emailMascarado: string | undefined;

    // Enviar via WhatsApp
    const telefone =
      fornecedor.representante_whatsapp ||
      fornecedor.representante_telefone ||
      fornecedor.telefone ||
      '';
    if (telefone && telefone.replace(/\D/g, '').length >= 10) {
      try {
        const telefoneLimpo = telefone.replace(/\D/g, '');

        // Salvar no cache de WhatsApp
        (this.assinaturasService as any).otpCache?.set(
          `otp_${orgaoId}_${telefoneLimpo}`,
          {
            codigo,
            expiracao: Date.now() + 5 * 60 * 1000,
            tentativas: 0,
          },
        );

        // Enviar via WhatsApp
        const mensagem = `Olá, *${usuarioNome}*.\n\nSeu código de confirmação para *Assinatura do Boletim de Medição* no Portal DCP é: *${codigo}*\n\nEste código expira em 5 minutos. Não o compartilhe com ninguém.`;
        const whatsappEnviado = await (
          this.assinaturasService as any
        ).whatsappService.enviar(orgaoId, {
          to: telefoneLimpo,
          mensagem,
        });

        if (whatsappEnviado) {
          canaisEnviados.push('whatsapp');
          telefoneMascarado = telefoneLimpo.replace(
            /^(.{2})(.*)(.{4})$/,
            '$1***$3',
          );
          this.logger.log(
            `OTP WhatsApp enviado para medição ${medicaoId}: ${telefoneMascarado}`,
          );
        } else {
          (this.assinaturasService as any).otpCache?.delete(
            `otp_${orgaoId}_${telefoneLimpo}`,
          );
          this.logger.warn(
            `WhatsApp configurado mas não confirmou envio do OTP para medição ${medicaoId}`,
          );
        }
      } catch (err) {
        this.logger.warn(
          `Falha ao enviar OTP WhatsApp para medição ${medicaoId}: ${err.message}`,
        );
      }
    }

    // Enviar via Email
    const email = fornecedor.representante_email || fornecedor.email || '';
    if (email && email.includes('@')) {
      try {
        await this.assinaturasService.solicitarOtpEmail(
          orgaoId,
          email,
          usuarioNome,
          codigo,
        );
        canaisEnviados.push('email');
        emailMascarado = email.replace(/^(.)(.*)(@.*)$/, '$1***$3');
      } catch (err) {
        this.logger.warn(
          `Falha ao enviar OTP email para medição ${medicaoId}: ${err.message}`,
        );
      }
    }

    if (canaisEnviados.length === 0) {
      throw new BadRequestException(
        'Não foi possível enviar o código de verificação. Verifique se o fornecedor possui email ou WhatsApp cadastrado.',
      );
    }

    // Também salvar no cache genérico por medicaoId (para validação flexível)
    (this.assinaturasService as any).otpCache?.set(`otp_medicao_${medicaoId}`, {
      codigo,
      expiracao: Date.now() + 5 * 60 * 1000,
      tentativas: 0,
    });

    this.logger.log(
      `OTP enviado para medição ${medicaoId} via: ${canaisEnviados.join(', ')}`,
    );

    return {
      canais_enviados: canaisEnviados,
      telefone_mascarado: telefoneMascarado,
      email_mascarado: emailMascarado,
    };
  }

  /**
   * Valida OTP, registra assinatura digital e submete a medição.
   */
  async validarOtpAssinaturaMedicao(
    medicaoId: string,
    fornecedorId: string,
    codigoOtp: string,
  ): Promise<{
    sucesso: boolean;
    codigo_validacao: string;
    codigo_formatado: string;
    pdf_url: string;
  }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    // Antes de pedir ou conferir o código: não deixa o fornecedor assinar uma
    // medição que não vai poder ser enviada (discriminação ≠ valor da nota).
    await this.exigirDiscriminacaoFechandoNota(medicao);

    const contrato =
      medicao.contrato ||
      (await this.contratoRepository.findOne({
        where: { id: medicao.contrato_id },
      }));
    if (contrato && contrato.fornecedor_id !== fornecedorId) {
      throw new ForbiddenException(
        'Você não tem permissão para assinar esta medição',
      );
    }

    const fornecedor = await this.fornecedorRepository.findOne({
      where: { id: fornecedorId },
    });
    if (!fornecedor) throw new NotFoundException('Fornecedor não encontrado');

    // Tentar validar pelo cache genérico por medicaoId
    const cacheKeyMedicao = `otp_medicao_${medicaoId}`;
    const otpMedicao = (this.assinaturasService as any).otpCache?.get(
      cacheKeyMedicao,
    );

    let otpValido = false;
    if (
      otpMedicao &&
      otpMedicao.expiracao > Date.now() &&
      otpMedicao.codigo === codigoOtp
    ) {
      otpValido = true;
      (this.assinaturasService as any).otpCache?.delete(cacheKeyMedicao);
    }

    if (!otpValido) {
      // Tentar validar via email ou WhatsApp
      const orgaoId = contrato?.orgao_id || '';
      const email = fornecedor.representante_email || fornecedor.email || '';
      const telefone = (
        fornecedor.representante_whatsapp ||
        fornecedor.representante_telefone ||
        fornecedor.telefone ||
        ''
      ).replace(/\D/g, '');

      try {
        if (email)
          await this.assinaturasService.validarOtpEmail(
            orgaoId,
            email,
            codigoOtp,
          );
        otpValido = true;
      } catch {
        try {
          if (telefone)
            await this.assinaturasService.validarOtp(
              orgaoId,
              telefone,
              codigoOtp,
            );
          otpValido = true;
        } catch {
          /* nenhum canal validou */
        }
      }
    }

    if (!otpValido) {
      throw new BadRequestException(
        'Código incorreto ou expirado. Solicite um novo código.',
      );
    }

    // Registrar assinatura digital
    const assinatura = await this.registrarAssinaturaMedicao(medicaoId, {
      orgao_id: contrato?.orgao_id || '',
      papel: 'FORNECEDOR',
      usuario_nome: fornecedor.razao_social || fornecedor.nome_fantasia || '',
      usuario_cpf_cnpj: fornecedor.cpf_cnpj || '',
      usuario_cargo: 'Fornecedor / Contratado',
    });

    // Submeter a medição (se ainda não submetida)
    if (
      medicao.status === StatusMedicao.RASCUNHO ||
      medicao.status === StatusMedicao.DEVOLVIDA
    ) {
      try {
        await this.submeterMedicao(medicaoId, fornecedorId);
      } catch (err) {
        this.logger.warn(
          `Assinatura OK mas falha ao submeter medição ${medicaoId}: ${err.message}`,
        );
        throw err;
      }
    }

    const medicaoAtualizada = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });

    this.logger.log(
      `Medição ${medicaoId} assinada e submetida com OTP pelo fornecedor ${fornecedorId}`,
    );

    return {
      sucesso: true,
      codigo_validacao: assinatura.codigo_validacao,
      codigo_formatado: assinatura.codigo_formatado,
      pdf_url: medicaoAtualizada?.boletim_pdf_url || '',
    };
  }

  // =========================================================
  // OTP — Assinatura Digital do Fiscal via WhatsApp
  // =========================================================

  /**
   * Envia OTP via WhatsApp para um número informado pelo usuário.
   * Usado pelo fiscal para assinar digitalmente o boletim.
   */
  async solicitarOtpAssinaturaFiscal(
    medicaoId: string,
    telefone: string,
  ): Promise<{ telefone_mascarado: string }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    const contrato =
      medicao.contrato ||
      (await this.contratoRepository.findOne({
        where: { id: medicao.contrato_id },
      }));

    const orgaoId = contrato?.orgao_id || '';
    const telefoneLimpo = telefone.replace(/\D/g, '');

    if (telefoneLimpo.length < 10) {
      throw new BadRequestException('Número de WhatsApp inválido.');
    }

    const codigo = randomInt(100000, 1000000).toString();
    const cacheKey = `otp_fiscal_${medicaoId}`;

    (this.assinaturasService as any).otpCache?.set(cacheKey, {
      codigo,
      telefone: telefoneLimpo,
      expiracao: Date.now() + 5 * 60 * 1000,
      tentativas: 0,
    });

    // Também registrar no cache por telefone para compatibilidade com validarOtp
    (this.assinaturasService as any).otpCache?.set(
      `otp_${orgaoId}_${telefoneLimpo}`,
      {
        codigo,
        expiracao: Date.now() + 5 * 60 * 1000,
        tentativas: 0,
      },
    );

    const mensagem = `Seu código de confirmação para *Assinatura do Boletim de Medição* no Portal DCP é: *${codigo}*\n\nEste código expira em 5 minutos. Não o compartilhe com ninguém.`;

    try {
      await (this.assinaturasService as any).whatsappService.enviar(orgaoId, {
        to: telefoneLimpo,
        mensagem,
      });
    } catch (err) {
      this.logger.warn(
        `Falha ao enviar OTP fiscal via WhatsApp para medição ${medicaoId}: ${err.message}`,
      );
      throw new BadRequestException(
        'Não foi possível enviar o código. Verifique o número de WhatsApp.',
      );
    }

    const telefoneMascarado = telefoneLimpo.replace(
      /^(.{2})(.*)(.{4})$/,
      '$1***$3',
    );
    this.logger.log(
      `OTP fiscal enviado para medição ${medicaoId}: ${telefoneMascarado}`,
    );

    return { telefone_mascarado: telefoneMascarado };
  }

  /**
   * Envia OTP via WhatsApp para o telefone do fornecedor do contrato.
   * Usado quando o órgão cria a medição (caso excepcional): a assinatura deve ser do fornecedor.
   */
  async solicitarOtpAssinaturaFornecedor(
    medicaoId: string,
  ): Promise<{ telefone_mascarado: string; fornecedor_nome: string }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato', 'contrato.fornecedor'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    // Antes de pedir ou conferir o código: não deixa o fornecedor assinar uma
    // medição que não vai poder ser enviada (discriminação ≠ valor da nota).
    await this.exigirDiscriminacaoFechandoNota(medicao);

    const contrato =
      medicao.contrato ||
      (await this.contratoRepository.findOne({
        where: { id: medicao.contrato_id },
        relations: ['fornecedor'],
      }));
    if (!contrato?.fornecedor_id)
      throw new BadRequestException('Contrato sem fornecedor cadastrado');

    const fornecedor =
      (contrato as any).fornecedor ||
      (await this.fornecedorRepository.findOne({
        where: { id: contrato.fornecedor_id },
      }));
    if (!fornecedor) throw new NotFoundException('Fornecedor não encontrado');

    const telefone = (
      fornecedor.representante_whatsapp ||
      fornecedor.representante_telefone ||
      fornecedor.telefone ||
      ''
    ).replace(/\D/g, '');
    if (telefone.length < 10) {
      throw new BadRequestException(
        'Fornecedor não possui telefone/WhatsApp cadastrado para envio do código.',
      );
    }

    const orgaoId = contrato.orgao_id || '';
    const codigo = randomInt(100000, 1000000).toString();
    const cacheKey = `otp_fornecedor_${medicaoId}`;

    (this.assinaturasService as any).otpCache?.set(cacheKey, {
      codigo,
      telefone,
      expiracao: Date.now() + 5 * 60 * 1000,
      tentativas: 0,
    });

    (this.assinaturasService as any).otpCache?.set(
      `otp_${orgaoId}_${telefone}`,
      {
        codigo,
        expiracao: Date.now() + 5 * 60 * 1000,
        tentativas: 0,
      },
    );

    const mensagem = `Seu código de confirmação para *Assinatura do Boletim de Medição* no Portal DCP é: *${codigo}*\n\nEste código expira em 5 minutos. Não o compartilhe com ninguém.`;

    try {
      await (this.assinaturasService as any).whatsappService.enviar(orgaoId, {
        to: telefone,
        mensagem,
      });
    } catch (err) {
      this.logger.warn(
        `Falha ao enviar OTP fornecedor via WhatsApp para medição ${medicaoId}: ${err.message}`,
      );
      throw new BadRequestException(
        'Não foi possível enviar o código para o telefone do fornecedor. Verifique a configuração de WhatsApp do órgão.',
      );
    }

    const telefoneMascarado = telefone.replace(/^(.{2})(.*)(.{4})$/, '$1***$3');
    const fornecedorNome =
      fornecedor.razao_social || fornecedor.nome_fantasia || 'Fornecedor';
    this.logger.log(
      `OTP fornecedor enviado para medição ${medicaoId}: ${fornecedorNome} — ${telefoneMascarado}`,
    );

    return {
      telefone_mascarado: telefoneMascarado,
      fornecedor_nome: fornecedorNome,
    };
  }

  /**
   * Valida OTP do fornecedor, registra assinatura digital como FORNECEDOR e submete a medição.
   * Usado quando o órgão cria a medição: a assinatura é do fornecedor (campo FORNECEDOR no boletim).
   */
  async validarOtpAssinaturaFornecedor(
    medicaoId: string,
    codigoOtp: string,
  ): Promise<{
    sucesso: boolean;
    codigo_validacao: string;
    codigo_formatado: string;
    pdf_url?: string;
  }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato', 'contrato.fornecedor'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    // Antes de pedir ou conferir o código: não deixa o fornecedor assinar uma
    // medição que não vai poder ser enviada (discriminação ≠ valor da nota).
    await this.exigirDiscriminacaoFechandoNota(medicao);

    const contrato =
      medicao.contrato ||
      (await this.contratoRepository.findOne({
        where: { id: medicao.contrato_id },
        relations: ['fornecedor'],
      }));
    if (!contrato?.fornecedor_id)
      throw new BadRequestException('Contrato sem fornecedor cadastrado');

    const fornecedor =
      (contrato as any).fornecedor ||
      (await this.fornecedorRepository.findOne({
        where: { id: contrato.fornecedor_id },
      }));
    if (!fornecedor) throw new NotFoundException('Fornecedor não encontrado');

    const cacheKey = `otp_fornecedor_${medicaoId}`;
    const otpEntry = (this.assinaturasService as any).otpCache?.get(cacheKey);

    if (
      !otpEntry ||
      otpEntry.expiracao <= Date.now() ||
      otpEntry.codigo !== codigoOtp
    ) {
      // Cada erro conta; no 5º o código é descartado (sem isso caía por tentativa e erro)
      if (otpEntry && otpEntry.expiracao > Date.now()) this.assinaturasService.contarErroOtp(cacheKey);
      throw new BadRequestException(
        'Código incorreto ou expirado. Solicite um novo código.',
      );
    }

    (this.assinaturasService as any).otpCache?.delete(cacheKey);
    if (otpEntry.telefone) {
      const orgaoId = contrato.orgao_id || '';
      (this.assinaturasService as any).otpCache?.delete(
        `otp_${orgaoId}_${otpEntry.telefone}`,
      );
    }

    const assinatura = await this.registrarAssinaturaMedicao(medicaoId, {
      orgao_id: contrato.orgao_id || '',
      papel: 'FORNECEDOR',
      usuario_nome: fornecedor.razao_social || fornecedor.nome_fantasia || '',
      usuario_cpf_cnpj: fornecedor.cpf_cnpj || '',
      usuario_cargo: 'Fornecedor / Contratado',
    });

    if (
      medicao.status === StatusMedicao.RASCUNHO ||
      medicao.status === StatusMedicao.DEVOLVIDA
    ) {
      try {
        await this.submeterMedicao(medicaoId, contrato.fornecedor_id);
      } catch (err) {
        this.logger.warn(
          `Assinatura OK mas falha ao submeter medição ${medicaoId}: ${err.message}`,
        );
        throw err;
      }
    }

    try {
      await this.gerarPdfOficialMedicao(medicaoId);
      this.logger.log(
        `PDF do boletim regenerado com assinatura do fornecedor para medição ${medicaoId}`,
      );
    } catch (err) {
      this.logger.warn(
        `Não foi possível regenerar PDF após assinatura fornecedor: ${err.message}`,
      );
    }

    const medicaoAtualizada = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    this.logger.log(
      `Medição ${medicaoId} assinada e submetida com OTP pelo fornecedor (orgão criou)`,
    );

    return {
      sucesso: true,
      codigo_validacao: assinatura.codigo_validacao,
      codigo_formatado: assinatura.codigo_formatado,
      pdf_url: medicaoAtualizada?.boletim_pdf_url || '',
    };
  }

  /**
   * Valida OTP do fiscal e registra assinatura digital como FISCAL.
   */
  async validarOtpAssinaturaFiscal(
    medicaoId: string,
    codigoOtp: string,
    dadosFiscal: {
      usuario_id?: string;
      usuario_nome: string;
      usuario_cpf_cnpj: string;
      usuario_cargo?: string;
      orgao_id?: string;
    },
  ): Promise<{
    sucesso: boolean;
    codigo_validacao: string;
    codigo_formatado: string;
  }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    const cacheKey = `otp_fiscal_${medicaoId}`;
    const otpEntry = (this.assinaturasService as any).otpCache?.get(cacheKey);

    if (
      !otpEntry ||
      otpEntry.expiracao <= Date.now() ||
      otpEntry.codigo !== codigoOtp
    ) {
      // Cada erro conta; no 5º o código é descartado (sem isso caía por tentativa e erro)
      if (otpEntry && otpEntry.expiracao > Date.now()) this.assinaturasService.contarErroOtp(cacheKey);
      throw new BadRequestException(
        'Código incorreto ou expirado. Solicite um novo código.',
      );
    }

    (this.assinaturasService as any).otpCache?.delete(cacheKey);
    if (otpEntry.telefone) {
      const contrato = await this.contratoRepository.findOne({
        where: { id: medicao.contrato_id },
      });
      const orgaoId = dadosFiscal.orgao_id || contrato?.orgao_id || '';
      (this.assinaturasService as any).otpCache?.delete(
        `otp_${orgaoId}_${otpEntry.telefone}`,
      );
    }

    // Buscar dados completos do usuário (matricula, portaria_fiscal)
    const fiscalUserOtp = dadosFiscal.usuario_id
      ? await this.usuarioRepository.findOne({
          where: { id: dadosFiscal.usuario_id },
        })
      : null;
    const assinatura = await this.registrarAssinaturaMedicao(medicaoId, {
      orgao_id: dadosFiscal.orgao_id || '',
      papel: 'FISCAL',
      usuario_id: dadosFiscal.usuario_id,
      usuario_nome: dadosFiscal.usuario_nome,
      usuario_cpf_cnpj: dadosFiscal.usuario_cpf_cnpj,
      usuario_cargo:
        dadosFiscal.usuario_cargo || fiscalUserOtp?.cargo || 'Fiscal',
      usuario_matricula: fiscalUserOtp?.matricula || undefined,
      usuario_portaria: fiscalUserOtp?.portaria_fiscal || undefined,
    });

    this.logger.log(
      `Medição ${medicaoId} assinada digitalmente pelo fiscal ${dadosFiscal.usuario_nome}`,
    );

    // Regenerar PDF oficial no servidor com a assinatura do fiscal incluída
    try {
      await this.gerarPdfOficialMedicao(medicaoId);
      this.logger.log(
        `PDF do boletim regenerado com assinatura fiscal para medição ${medicaoId}`,
      );
    } catch (err) {
      this.logger.warn(
        `Não foi possível regenerar PDF após assinatura fiscal: ${err.message}`,
      );
    }

    return {
      sucesso: true,
      codigo_validacao: assinatura.codigo_validacao,
      codigo_formatado: assinatura.codigo_formatado,
    };
  }

  /**
   * Salva arquivo PDF do boletim em disco e atualiza a URL na medição.
   */
  async salvarBoletimPdf(
    medicaoId: string,
    pdfBuffer: Buffer,
  ): Promise<string> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    // Criar diretório se não existir
    const uploadsDir = this.getBoletinsDir();
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const filepath = this.getBoletimPdfPath(medicaoId);

    if (fs.existsSync(filepath)) {
      fs.unlinkSync(filepath);
    }

    // Salvar arquivo
    fs.writeFileSync(filepath, pdfBuffer);

    // Calcular SHA-256 e gravar nas assinaturas digitais desta medição
    try {
      const documentoHash = createHash('sha256')
        .update(pdfBuffer)
        .digest('hex');
      await this.assinaturaDigitalRepository.update(
        { entidade_id: medicaoId, entidade_tipo: EntidadeTipo.MEDICAO },
        { documento_hash: documentoHash } as any,
      );
      this.logger.log(
        `Hash SHA-256 gravado para medição ${medicaoId}: ${documentoHash.slice(0, 16)}...`,
      );
    } catch (e) {
      this.logger.warn(
        `Erro ao gravar hash do boletim ${medicaoId}: ${e.message}`,
      );
    }

    // URL relativa para acesso
    const pdfUrl = this.getBoletimPdfUrl(medicaoId);

    // Atualizar medição
    await this.medicaoRepository.update(medicaoId, { boletim_pdf_url: pdfUrl });

    this.logger.log(`Boletim PDF salvo para medição ${medicaoId}: ${pdfUrl}`);
    return pdfUrl;
  }

  // ============================================================================
  // FLUXO DE ASSINATURA FISCAL VIA LINK WHATSAPP
  // ============================================================================

  /**
   * Retorna usuários do órgão com eh_fiscal_contrato = true.
   */
  async listarFiscaisOrgao(orgaoId: string): Promise<any[]> {
    return this.usuarioRepository.find({
      where: {
        orgao_id: orgaoId,
        eh_fiscal_contrato: true,
        ativo: true,
      } as any,
      select: ['id', 'nome', 'cpf', 'cargo', 'telefone'],
      order: { nome: 'ASC' } as any,
    });
  }

  private async listarIdsItensMedicao(medicaoId: string): Promise<string[]> {
    const [itensEtapa, itensQuantidade] = await Promise.all([
      this.itemMedicaoRepository.find({
        where: { medicao_id: medicaoId },
        select: ['id'],
      } as any),
      this.itemMedicaoItemRepository.find({
        where: { medicao_id: medicaoId },
        select: ['id'],
      } as any),
    ]);

    return [
      ...itensEtapa.map((item) => item.id),
      ...itensQuantidade.map((item) => item.id),
    ];
  }

  private async validarAutoEncaminhamentoAssinatura(
    medicaoId: string,
    itensSelecionadosIds?: string[],
  ): Promise<{
    habilitado: boolean;
    itensSelecionadosValidos: string[];
    totalItensMedicao: number;
    itensSelecionadosTotal: number;
  }> {
    if (
      !Array.isArray(itensSelecionadosIds) ||
      itensSelecionadosIds.length === 0
    ) {
      return {
        habilitado: false,
        itensSelecionadosValidos: [],
        totalItensMedicao: 0,
        itensSelecionadosTotal: 0,
      };
    }

    const itensDisponiveis = await this.listarIdsItensMedicao(medicaoId);
    if (itensDisponiveis.length === 0) {
      throw new BadRequestException(
        'Não foi possível habilitar autoencaminhamento: medição sem itens para ateste.',
      );
    }

    const itensSelecionados = [
      ...new Set(itensSelecionadosIds.filter(Boolean)),
    ];
    const itensDisponiveisSet = new Set(itensDisponiveis);
    const possuiItemInvalido = itensSelecionados.some(
      (itemId) => !itensDisponiveisSet.has(itemId),
    );
    if (possuiItemInvalido) {
      throw new BadRequestException(
        'Seleção inválida de itens para assinatura fiscal. Atualize a tela e tente novamente.',
      );
    }

    const selecionouTodos =
      itensSelecionados.length === itensDisponiveis.length &&
      itensDisponiveis.every((itemId) => itensSelecionados.includes(itemId));

    if (!selecionouTodos) {
      throw new BadRequestException(
        'Autoencaminhamento só é permitido quando 100% dos itens estão selecionados.',
      );
    }

    return {
      habilitado: true,
      itensSelecionadosValidos: itensSelecionados,
      totalItensMedicao: itensDisponiveis.length,
      itensSelecionadosTotal: itensSelecionados.length,
    };
  }

  /**
   * Cria um link temporário e envia WhatsApp para o fiscal assinar.
   */
  async solicitarAssinaturaFiscalWhatsApp(
    medicaoId: string,
    fiscalUsuarioId: string,
    solicitadoPorId: string,
    opcoes?: { itensSelecionadosIds?: string[] },
  ): Promise<{
    link_enviado: boolean;
    fiscal_nome: string;
    expira_em: Date;
    auto_enviar_aprovacao: boolean;
    link_url: string;
  }> {
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    const fiscal = await this.usuarioRepository.findOne({
      where: { id: fiscalUsuarioId },
    });
    if (!fiscal) throw new NotFoundException('Fiscal não encontrado');

    const solicitante = await this.usuarioRepository.findOne({
      where: { id: solicitadoPorId },
    });

    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
      relations: ['orgao'],
    });

    const autoEncaminhamento = await this.validarAutoEncaminhamentoAssinatura(
      medicaoId,
      opcoes?.itensSelecionadosIds,
    );

    // Invalidar links anteriores pendentes do FISCAL para esta medição
    // (filtra por papel para não derrubar um link pendente do engenheiro)
    await this.linkAssinaturaRepository.update(
      { medicao_id: medicaoId, status: 'pendente', papel: 'FISCAL' },
      { status: 'expirado' } as any,
    );

    const { randomUUID } = await import('crypto');
    const token = randomUUID();
    const expira_em = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48h

    const link = await this.linkAssinaturaRepository.save({
      token,
      medicao_id: medicaoId,
      fiscal_usuario_id: fiscal.id,
      fiscal_nome: fiscal.nome,
      fiscal_telefone: fiscal.telefone || '',
      solicitado_por_id: solicitadoPorId,
      solicitado_por_nome: solicitante?.nome || '',
      solicitado_por_telefone: solicitante?.telefone || '',
      status: 'pendente',
      expira_em,
      auto_enviar_aprovacao: autoEncaminhamento.habilitado,
      itens_total_medicao: autoEncaminhamento.totalItensMedicao || null,
      itens_selecionados_total:
        autoEncaminhamento.itensSelecionadosTotal || null,
      itens_selecionados_ids:
        autoEncaminhamento.itensSelecionadosValidos.length > 0
          ? autoEncaminhamento.itensSelecionadosValidos
          : null,
    });

    // Montar mensagem WhatsApp
    const appUrl =
      process.env.APP_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      'https://portaldcp.com.br';
    const linkUrl = `${appUrl}/assinar-medicao/${token}`;
    const orgaoNome = contrato?.orgao?.nome || 'Órgão';
    const numContrato = contrato?.numero_contrato || '';
    const numMedicao = String(medicao.numero_medicao || '').padStart(3, '0');
    const periodoInicio = medicao.periodo_inicio
      ? new Date(medicao.periodo_inicio).toLocaleDateString('pt-BR', {
          timeZone: 'UTC',
        })
      : '';
    const periodoFim = medicao.periodo_fim
      ? new Date(medicao.periodo_fim).toLocaleDateString('pt-BR', {
          timeZone: 'UTC',
        })
      : '';

    const mensagem =
      `Olá, *${fiscal.nome}*! 👋\n\n` +
      `Você recebeu uma solicitação de *assinatura de boletim de medição*.\n\n` +
      `🏛️ *Órgão:* ${orgaoNome}\n` +
      `📋 *Contrato:* ${numContrato}\n` +
      `🔢 *Medição Nº:* ${numMedicao}\n` +
      `🗓️ *Período:* ${periodoInicio} a ${periodoFim}\n\n` +
      `Acesse o link abaixo para revisar os documentos e assinar digitalmente:\n` +
      `🔗 ${linkUrl}\n\n` +
      `⏳ Este link expira em *48 horas*.`;

    if (fiscal.telefone) {
      try {
        await (this.assinaturasService as any).whatsappService?.enviar(
          contrato?.orgao_id || '',
          { to: fiscal.telefone, mensagem },
        );
      } catch (err) {
        this.logger.warn(
          `Não foi possível enviar WhatsApp para fiscal ${fiscal.nome}: ${err.message}`,
        );
      }
    }

    return {
      link_enviado: !!fiscal.telefone,
      fiscal_nome: fiscal.nome,
      expira_em,
      auto_enviar_aprovacao: autoEncaminhamento.habilitado,
      link_url: linkUrl,
    };
  }

  /**
   * Solicita a assinatura do ENGENHEIRO do projeto (link WhatsApp + OTP), análogo ao fiscal.
   * Só permite se o contrato tiver `exigir_assinatura_engenheiro_medicao` e dados do engenheiro.
   * É independente do fiscal (não aciona auto-encaminhamento de aprovação).
   */
  async solicitarAssinaturaEngenheiroWhatsApp(
    medicaoId: string,
    solicitadoPorId: string,
  ): Promise<{ link_enviado: boolean; engenheiro_nome: string; expira_em: Date; link_url: string }> {
    const medicao = await this.medicaoRepository.findOne({ where: { id: medicaoId } });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
      relations: ['orgao'],
    });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (!contrato.exigir_assinatura_engenheiro_medicao) {
      throw new BadRequestException('Assinatura do engenheiro não está habilitada para este contrato.');
    }
    if (!contrato.engenheiro_nome || !contrato.engenheiro_whatsapp) {
      throw new BadRequestException('Dados do engenheiro (nome e WhatsApp) não preenchidos no contrato.');
    }

    const solicitante = await this.usuarioRepository.findOne({ where: { id: solicitadoPorId } });

    // Invalida links pendentes do ENGENHEIRO (não toca no link do fiscal)
    await this.linkAssinaturaRepository.update(
      { medicao_id: medicaoId, status: 'pendente', papel: 'ENGENHEIRO' },
      { status: 'expirado' } as any,
    );

    const { randomUUID } = await import('crypto');
    const token = randomUUID();
    const expira_em = new Date(Date.now() + 48 * 60 * 60 * 1000);

    await this.linkAssinaturaRepository.save({
      token,
      medicao_id: medicaoId,
      papel: 'ENGENHEIRO',
      fiscal_usuario_id: null as any,
      fiscal_nome: contrato.engenheiro_nome,
      fiscal_telefone: contrato.engenheiro_whatsapp,
      assinante_cpf: contrato.engenheiro_cpf || null,
      assinante_crea: contrato.engenheiro_crea || null,
      solicitado_por_id: solicitadoPorId,
      solicitado_por_nome: solicitante?.nome || '',
      solicitado_por_telefone: solicitante?.telefone || '',
      status: 'pendente',
      expira_em,
      auto_enviar_aprovacao: false,
    } as any);

    const appUrl =
      process.env.APP_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      'https://portaldcp.com.br';
    const linkUrl = `${appUrl}/assinar-medicao/${token}`;
    const orgaoNome = contrato?.orgao?.nome || 'Órgão';
    const numContrato = contrato?.numero_contrato || '';
    const numMedicao = String(medicao.numero_medicao || '').padStart(3, '0');

    const mensagem =
      `Olá, *${contrato.engenheiro_nome}*! 👋\n\n` +
      `Você recebeu uma solicitação de *assinatura (Engenheiro Responsável Técnico)* de boletim de medição.\n\n` +
      `🏛️ *Órgão:* ${orgaoNome}\n` +
      `📋 *Contrato:* ${numContrato}\n` +
      `🔢 *Medição Nº:* ${numMedicao}\n\n` +
      `Acesse o link abaixo para revisar e assinar digitalmente:\n` +
      `🔗 ${linkUrl}\n\n` +
      `⏳ Este link expira em *48 horas*.`;

    if (contrato.engenheiro_whatsapp) {
      try {
        await (this.assinaturasService as any).whatsappService?.enviar(
          contrato?.orgao_id || '',
          { to: contrato.engenheiro_whatsapp, mensagem },
        );
      } catch (err) {
        this.logger.warn(
          `Não foi possível enviar WhatsApp para engenheiro ${contrato.engenheiro_nome}: ${err.message}`,
        );
      }
    }

    return {
      link_enviado: !!contrato.engenheiro_whatsapp,
      engenheiro_nome: contrato.engenheiro_nome,
      expira_em,
      link_url: linkUrl,
    };
  }

  /** Status do link de assinatura do ENGENHEIRO para a medição. */
  async statusAssinaturaEngenheiro(medicaoId: string): Promise<any> {
    const link = await this.linkAssinaturaRepository.findOne({
      where: { medicao_id: medicaoId, papel: 'ENGENHEIRO' },
      order: { criado_em: 'DESC' } as any,
    });
    return {
      status: link?.status || 'sem_solicitacao',
      engenheiro_nome: link?.fiscal_nome || null,
      atualizado_em: link?.atualizado_em || null,
    };
  }

  /**
   * Retorna o status do link de assinatura mais recente para a medição.
   */
  async statusAssinaturaFiscal(medicaoId: string): Promise<any> {
    const link = await this.linkAssinaturaRepository.findOne({
      where: { medicao_id: medicaoId, papel: 'FISCAL' },
      order: { criado_em: 'DESC' } as any,
    });
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      select: ['id', 'status'],
    } as any);

    const autoEncaminhada =
      !!link?.auto_enviar_aprovacao &&
      link?.status === 'assinado' &&
      medicao?.status === StatusMedicao.AGUARDANDO_APROVACAO;

    return {
      status: link?.status || 'sem_solicitacao',
      fiscal_nome: link?.fiscal_nome || null,
      atualizado_em: link?.atualizado_em || null,
      auto_enviar_aprovacao: !!link?.auto_enviar_aprovacao,
      auto_encaminhada: autoEncaminhada,
      medicao_status: medicao?.status || null,
    };
  }

  /**
   * Retorna dados da medição para a página pública de assinatura.
   * Valida que o token existe, não expirou e está pendente.
   */
  async obterDadosLinkPublico(token: string): Promise<any> {
    const link = await this.linkAssinaturaRepository.findOne({
      where: { token },
    });
    if (!link) throw new NotFoundException('Link inválido');
    if (link.status !== 'pendente')
      throw new BadRequestException('Este link já foi utilizado ou expirou');
    if (new Date() > link.expira_em) {
      await this.linkAssinaturaRepository.update(link.id, {
        status: 'expirado',
      } as any);
      throw new BadRequestException('Este link expirou');
    }

    const medicao = await this.buscarMedicaoCompleta(link.medicao_id);
    const contrato = await this.contratoRepository.findOne({
      where: { id: medicao.contrato_id },
      relations: ['orgao'],
    });
    const anexos = await this.anexoMedicaoRepository.find({
      where: { medicao_id: link.medicao_id },
    });

    return {
      medicao_id: link.medicao_id,
      papel: link.papel || 'FISCAL',
      fiscal_nome: link.fiscal_nome,
      numero_medicao: medicao.numero_medicao,
      periodo_inicio: medicao.periodo_inicio,
      periodo_fim: medicao.periodo_fim,
      valor_medido: medicao.valor_medido,
      orgao_nome: contrato?.orgao?.nome || '',
      numero_contrato: contrato?.numero_contrato || '',
      fornecedor_nome: medicao.fornecedor_nome || '',
      boletim_pdf_url: medicao.boletim_pdf_url || null,
      anexos: anexos.map((a) => ({
        id: a.id,
        url: a.url,
        nome_original: a.nome_original,
        tipo: a.tipo,
        tamanho_bytes: a.tamanho_bytes,
      })),
    };
  }

  /**
   * Envia OTP via WhatsApp para o fiscal assinar via link público.
   */
  async solicitarOtpLinkPublico(token: string): Promise<{ enviado: boolean }> {
    const link = await this.linkAssinaturaRepository.findOne({
      where: { token },
    });
    if (!link || link.status !== 'pendente')
      throw new BadRequestException('Link inválido ou já utilizado');
    if (new Date() > link.expira_em)
      throw new BadRequestException('Link expirado');
    if (!link.fiscal_telefone)
      throw new BadRequestException('Fiscal não possui telefone cadastrado');

    const contrato = await this.contratoRepository.findOne({
      where: {
        id:
          (
            await this.medicaoRepository.findOne({
              where: { id: link.medicao_id },
            })
          )?.contrato_id || '',
      },
    });
    const orgaoId = contrato?.orgao_id || '';

    const codigo = String(randomInt(100000, 1000000));
    const cacheKey = `otp_link_${token}`;
    (this.assinaturasService as any).otpCache?.set(cacheKey, {
      codigo,
      expiracao: Date.now() + 5 * 60 * 1000,
      tentativas: 0,
    });

    const mensagem =
      `Olá, *${link.fiscal_nome}*!\n\n` +
      `Seu código de verificação para *assinar o boletim de medição* é:\n\n` +
      `*${codigo}*\n\n` +
      `Este código expira em *5 minutos*. Não o compartilhe.`;

    try {
      await (this.assinaturasService as any).whatsappService?.enviar(orgaoId, {
        to: link.fiscal_telefone,
        mensagem,
      });
      return { enviado: true };
    } catch (err) {
      this.logger.warn(`Erro ao enviar OTP para link ${token}: ${err.message}`);
      return { enviado: false };
    }
  }

  private async autoEncaminharAssinaturaFiscal(
    link: LinkAssinaturaFiscal,
  ): Promise<boolean> {
    if (!link.auto_enviar_aprovacao) return false;

    const medicao = await this.medicaoRepository.findOne({
      where: { id: link.medicao_id },
    });
    if (!medicao) {
      this.logger.warn(
        `Autoencaminhamento ignorado: medição ${link.medicao_id} não encontrada.`,
      );
      return false;
    }

    if (
      medicao.status === StatusMedicao.AGUARDANDO_APROVACAO ||
      medicao.status === StatusMedicao.APROVADA
    ) {
      return true;
    }

    if (
      medicao.status !== StatusMedicao.SUBMETIDA &&
      medicao.status !== StatusMedicao.PARCIALMENTE_ATESTADA
    ) {
      this.logger.warn(
        `Autoencaminhamento ignorado: medição ${medicao.id} em status ${medicao.status}.`,
      );
      return false;
    }

    await this.atestarMedicao(
      medicao.id,
      link.fiscal_usuario_id,
      link.fiscal_nome || 'Fiscal',
      {
        observacoes: 'Ateste automático após assinatura digital do fiscal.',
        verificado_in_loco: false,
      },
    );
    this.logger.log(
      `Medição ${medicao.id} autoencaminhada para aprovação após assinatura fiscal.`,
    );
    return true;
  }

  /**
   * Valida OTP e registra a assinatura do fiscal via link público.
   * Retorna dados_pdf para o frontend regenerar o PDF com o layout correto.
   */
  async assinarViaLinkPublico(
    token: string,
    codigoOtp: string,
  ): Promise<{
    sucesso: boolean;
    codigo_validacao: string;
    codigo_formatado: string;
    dados_pdf: any;
    medicao_id: string;
    auto_encaminhada_aprovacao: boolean;
    medicao_status: StatusMedicao | null;
  }> {
    const link = await this.linkAssinaturaRepository.findOne({
      where: { token },
    });
    if (!link || link.status !== 'pendente')
      throw new BadRequestException('Link inválido ou já utilizado');
    if (new Date() > link.expira_em)
      throw new BadRequestException('Link expirado');

    // Validar OTP
    const cacheKey = `otp_link_${token}`;
    const otpEntry = (this.assinaturasService as any).otpCache?.get(cacheKey);
    if (
      !otpEntry ||
      otpEntry.expiracao <= Date.now() ||
      otpEntry.codigo !== codigoOtp
    ) {
      // Cada erro conta; no 5º o código é descartado (sem isso caía por tentativa e erro)
      if (otpEntry && otpEntry.expiracao > Date.now()) this.assinaturasService.contarErroOtp(cacheKey);
      throw new BadRequestException(
        'Código incorreto ou expirado. Solicite um novo código.',
      );
    }
    (this.assinaturasService as any).otpCache?.delete(cacheKey);

    // Registrar assinatura conforme o papel do link (FISCAL ou ENGENHEIRO)
    const ehEngenheiro = (link.papel || 'FISCAL') === 'ENGENHEIRO';
    const fiscalUser = ehEngenheiro
      ? null
      : await this.usuarioRepository.findOne({ where: { id: link.fiscal_usuario_id } });
    const assinatura = await this.registrarAssinaturaMedicao(
      link.medicao_id,
      ehEngenheiro
        ? {
            orgao_id: '',
            papel: 'ENGENHEIRO',
            usuario_id: undefined,
            usuario_nome: link.fiscal_nome,
            usuario_cpf_cnpj: link.assinante_cpf || '',
            usuario_cargo: 'Engenheiro Responsável Técnico',
            usuario_matricula: link.assinante_crea || undefined,
          }
        : {
            orgao_id: '',
            papel: 'FISCAL',
            usuario_id: link.fiscal_usuario_id,
            usuario_nome: link.fiscal_nome,
            usuario_cpf_cnpj: fiscalUser?.cpf || '',
            usuario_cargo: fiscalUser?.cargo || 'Fiscal de Contrato',
            usuario_matricula: fiscalUser?.matricula || undefined,
            usuario_portaria: fiscalUser?.portaria_fiscal || undefined,
          },
    );

    // Montar dados para o frontend gerar o PDF
    let dados_pdf: any = null;
    try {
      dados_pdf = await this.montarDadosPdfFrontend(link.medicao_id);
    } catch (err) {
      this.logger.warn(
        `Erro ao montar dados PDF após assinatura por link: ${err.message}`,
      );
    }

    // Regenerar PDF oficial no servidor com a assinatura do fiscal incluída
    try {
      await this.gerarPdfOficialMedicao(link.medicao_id);
      this.logger.log(
        `PDF do boletim regenerado com assinatura fiscal para medição ${link.medicao_id}`,
      );
    } catch (err) {
      this.logger.warn(
        `Não foi possível regenerar PDF após assinatura fiscal por link: ${err.message}`,
      );
    }

    // Atualizar status do link
    await this.linkAssinaturaRepository.update(link.id, {
      status: 'assinado',
    } as any);

    let autoEncaminhadaAprovacao = false;
    // Auto-encaminhamento só se aplica à assinatura do FISCAL (engenheiro é independente)
    if (!ehEngenheiro) {
      try {
        autoEncaminhadaAprovacao =
          await this.autoEncaminharAssinaturaFiscal(link);
      } catch (err) {
        this.logger.warn(
          `Falha no autoencaminhamento pós-assinatura: ${err.message}`,
        );
      }
    }

    const medicaoAtualizada = await this.medicaoRepository.findOne({
      where: { id: link.medicao_id },
      select: ['id', 'status'],
    } as any);

    // Notificar solicitante via WhatsApp
    if (link.solicitado_por_telefone) {
      const medicao = await this.medicaoRepository.findOne({
        where: { id: link.medicao_id },
      });
      const contrato = await this.contratoRepository.findOne({
        where: { id: medicao?.contrato_id || '' },
      });
      const orgaoId = contrato?.orgao_id || '';
      const numMedicao = String(medicao?.numero_medicao || '').padStart(3, '0');
      const mensagemNotif = autoEncaminhadaAprovacao
        ? `✅ *${link.fiscal_nome}* assinou digitalmente o boletim da *Medição Nº ${numMedicao}*.\n\n` +
          `A medição foi enviada automaticamente para *aprovação do gestor*.`
        : `✅ *${link.fiscal_nome}* assinou digitalmente o boletim da *Medição Nº ${numMedicao}*.\n\n` +
          `O boletim assinado já está disponível para download.`;
      try {
        await (this.assinaturasService as any).whatsappService?.enviar(
          orgaoId,
          {
            to: link.solicitado_por_telefone,
            mensagem: mensagemNotif,
          },
        );
      } catch (err) {
        this.logger.warn(`Erro ao notificar solicitante: ${err.message}`);
      }
    }

    return {
      sucesso: true,
      codigo_validacao: assinatura.codigo_validacao,
      codigo_formatado: assinatura.codigo_formatado,
      dados_pdf,
      medicao_id: link.medicao_id,
      auto_encaminhada_aprovacao: autoEncaminhadaAprovacao,
      medicao_status: (medicaoAtualizada?.status as StatusMedicao) || null,
    };
  }

  /**
   * Recusa a assinatura via link público.
   */
  async recusarViaLinkPublico(
    token: string,
    motivo?: string,
  ): Promise<{ sucesso: boolean }> {
    const link = await this.linkAssinaturaRepository.findOne({
      where: { token },
    });
    if (!link || link.status !== 'pendente')
      throw new BadRequestException('Link inválido ou já utilizado');
    if (new Date() > link.expira_em)
      throw new BadRequestException('Link expirado');

    await this.linkAssinaturaRepository.update(link.id, {
      status: 'recusado',
      motivo_recusa: motivo || null,
    } as any);

    // Notificar solicitante
    if (link.solicitado_por_telefone) {
      const medicao = await this.medicaoRepository.findOne({
        where: { id: link.medicao_id },
      });
      const contrato = await this.contratoRepository.findOne({
        where: { id: medicao?.contrato_id || '' },
      });
      const orgaoId = contrato?.orgao_id || '';
      const numMedicao = String(medicao?.numero_medicao || '').padStart(3, '0');
      const motivoTxt = motivo ? `\n\nMotivo: _${motivo}_` : '';
      const mensagem = `❌ *${link.fiscal_nome}* recusou a assinatura do boletim da *Medição Nº ${numMedicao}*.${motivoTxt}`;
      try {
        await (this.assinaturasService as any).whatsappService?.enviar(
          orgaoId,
          {
            to: link.solicitado_por_telefone,
            mensagem,
          },
        );
      } catch (err) {
        this.logger.warn(
          `Erro ao notificar solicitante de recusa: ${err.message}`,
        );
      }
    }

    return { sucesso: true };
  }
}
