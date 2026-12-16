import { secretariaDoUsuario } from '../almoxarifado/secretaria-requisicao';
import { ContratoCandidato, ROTULO_COMBUSTIVEL, classeDoCombustivel, combustiveisDisponiveis, escolherContrato, indiceDoItem } from './combustivel';
import { secretariaAtendida } from '../contratos/secretarias-contrato';
import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, ILike, Like, Or, DataSource, In } from 'typeorm';
import * as crypto from 'crypto';
import { Veiculo } from './entities/veiculo.entity';
import { Abastecimento } from './entities/abastecimento.entity';
import { Manutencao } from './entities/manutencao.entity';
import { FrotaContrato } from './entities/frota-contrato.entity';
import { FrotaRequisicao, StatusRequisicaoFrota } from './entities/frota-requisicao.entity';
import { ContratosService } from '../contratos/contratos.service';
import { UnidadeMedidaContrato } from '../almoxarifado/entities/item-contrato.entity';
import { fimDoMesBrasil, mesAtualBrasil, intervaloDoMes, hojeBrasil, litrosValidos, litrosLiberados, CAMPOS_EDITAVEIS_REQUISICAO } from './frota.utils';
import { FrotaCredencial } from './entities/frota-credencial.entity';
import { FrotaNotificacaoService } from './frota-notificacao.service';
import { montarRelatorioAbastecimentos, RelatorioAbastecimentos } from './relatorio-abastecimentos';

@Injectable()
export class FrotaService {
  constructor(
    @InjectRepository(Veiculo)
    private veiculoRepository: Repository<Veiculo>,
    @InjectRepository(Abastecimento)
    private abastecimentoRepository: Repository<Abastecimento>,
    @InjectRepository(Manutencao)
    private manutencaoRepository: Repository<Manutencao>,
    @InjectRepository(FrotaContrato)
    private contratoRepository: Repository<FrotaContrato>,
    @InjectRepository(FrotaRequisicao)
    private requisicaoRepository: Repository<FrotaRequisicao>,
    private contratosService: ContratosService,
    private dataSource: DataSource,
    private notificacao: FrotaNotificacaoService,
    @InjectRepository(FrotaCredencial)
    private credencialRepository: Repository<FrotaCredencial>,
  ) {}

  // ============================================================
  // VEÍCULOS
  // ============================================================

  async listarVeiculos(orgaoId: string, search?: string) {
    if (search) {
      return this.veiculoRepository.find({
        where: [
          { orgao_id: orgaoId, placa: ILike(`%${search}%`) },
          { orgao_id: orgaoId, modelo: ILike(`%${search}%`) },
          { orgao_id: orgaoId, marca: ILike(`%${search}%`) },
        ],
        order: { created_at: 'DESC' },
      });
    }
    return this.veiculoRepository.find({
      where: { orgao_id: orgaoId },
      order: { created_at: 'DESC' },
    });
  }

  async criarVeiculo(orgaoId: string, dados: Partial<Veiculo>) {
    const placaExistente = await this.veiculoRepository.findOne({
      where: { placa: dados.placa, orgao_id: orgaoId },
    });
    if (placaExistente) {
      throw new BadRequestException(`Já existe um veículo com a placa ${dados.placa}`);
    }
    const veiculo = this.veiculoRepository.create({ ...dados, orgao_id: orgaoId });
    return this.veiculoRepository.save(veiculo);
  }

  async atualizarVeiculo(id: string, orgaoId: string, dados: Partial<Veiculo>) {
    const veiculo = await this.veiculoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!veiculo) throw new NotFoundException('Veículo não encontrado');
    if (dados.placa && dados.placa !== veiculo.placa) {
      const placaExistente = await this.veiculoRepository.findOne({
        where: { placa: dados.placa, orgao_id: orgaoId },
      });
      if (placaExistente) throw new BadRequestException(`Já existe um veículo com a placa ${dados.placa}`);
    }
    Object.assign(veiculo, dados);
    return this.veiculoRepository.save(veiculo);
  }

  async excluirVeiculo(id: string, orgaoId: string) {
    const veiculo = await this.veiculoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!veiculo) throw new NotFoundException('Veículo não encontrado');
    await this.veiculoRepository.remove(veiculo);
  }

  // ============================================================
  // ABASTECIMENTOS (registro livre — legado)
  // ============================================================

  async listarAbastecimentos(orgaoId: string, veiculoId?: string, dataInicio?: string, dataFim?: string) {
    const where: any = { orgao_id: orgaoId };
    if (veiculoId) where.veiculo_id = veiculoId;
    if (dataInicio && dataFim) where.data = Between(dataInicio, dataFim);
    return this.abastecimentoRepository.find({
      where,
      relations: ['veiculo'],
      order: { data: 'DESC', created_at: 'DESC' },
    });
  }

  async criarAbastecimento(orgaoId: string, dados: Partial<Abastecimento>) {
    const veiculo = await this.veiculoRepository.findOne({
      where: { id: dados.veiculo_id, orgao_id: orgaoId },
    });
    if (!veiculo) throw new NotFoundException('Veículo não encontrado');
    const valorTotal = dados.valor_total ?? Number(dados.quantidade_litros) * Number(dados.valor_litro);
    const abastecimento = this.abastecimentoRepository.create({ ...dados, valor_total: valorTotal, orgao_id: orgaoId });
    const salvo = await this.abastecimentoRepository.save(abastecimento);
    if (dados.km_hodometro && Number(dados.km_hodometro) > Number(veiculo.km_atual || 0)) {
      veiculo.km_atual = dados.km_hodometro;
      await this.veiculoRepository.save(veiculo);
    }
    return salvo;
  }

  async atualizarAbastecimento(id: string, orgaoId: string, dados: Partial<Abastecimento>) {
    const abastecimento = await this.abastecimentoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!abastecimento) throw new NotFoundException('Abastecimento não encontrado');
    if (dados.quantidade_litros !== undefined || dados.valor_litro !== undefined) {
      const qtd = Number(dados.quantidade_litros ?? abastecimento.quantidade_litros);
      const vlr = Number(dados.valor_litro ?? abastecimento.valor_litro);
      dados.valor_total = dados.valor_total ?? qtd * vlr;
    }
    Object.assign(abastecimento, dados);
    return this.abastecimentoRepository.save(abastecimento);
  }

  async excluirAbastecimento(id: string, orgaoId: string) {
    const abastecimento = await this.abastecimentoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!abastecimento) throw new NotFoundException('Abastecimento não encontrado');
    await this.abastecimentoRepository.remove(abastecimento);
  }

  // ============================================================
  // MANUTENÇÕES
  // ============================================================

  async listarManutencoes(orgaoId: string, veiculoId?: string, dataInicio?: string, dataFim?: string) {
    const where: any = { orgao_id: orgaoId };
    if (veiculoId) where.veiculo_id = veiculoId;
    if (dataInicio && dataFim) where.data = Between(dataInicio, dataFim);
    return this.manutencaoRepository.find({
      where,
      relations: ['veiculo'],
      order: { data: 'DESC', created_at: 'DESC' },
    });
  }

  async criarManutencao(orgaoId: string, dados: Partial<Manutencao>) {
    const veiculo = await this.veiculoRepository.findOne({ where: { id: dados.veiculo_id, orgao_id: orgaoId } });
    if (!veiculo) throw new NotFoundException('Veículo não encontrado');
    const manutencao = this.manutencaoRepository.create({ ...dados, orgao_id: orgaoId });
    const salvo = await this.manutencaoRepository.save(manutencao);
    if (dados.km_hodometro && Number(dados.km_hodometro) > Number(veiculo.km_atual || 0)) {
      veiculo.km_atual = dados.km_hodometro;
      await this.veiculoRepository.save(veiculo);
    }
    return salvo;
  }

  async atualizarManutencao(id: string, orgaoId: string, dados: Partial<Manutencao>) {
    const manutencao = await this.manutencaoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!manutencao) throw new NotFoundException('Manutenção não encontrada');
    Object.assign(manutencao, dados);
    return this.manutencaoRepository.save(manutencao);
  }

  async excluirManutencao(id: string, orgaoId: string) {
    const manutencao = await this.manutencaoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!manutencao) throw new NotFoundException('Manutenção não encontrada');
    await this.manutencaoRepository.remove(manutencao);
  }

  // ============================================================
  // CONTRATOS DE ABASTECIMENTO
  // ============================================================

  async listarContratos(orgaoId: string) {
    const contratos = await this.contratoRepository.find({
      where: { orgao_id: orgaoId },
      order: { data_inicio: 'DESC' },
    });

    // Enriquecer com dados de consumo calculados a partir das requisições
    const consumo = await this.requisicaoRepository
      .createQueryBuilder('r')
      .select('r.contrato_id', 'contrato_id')
      .addSelect('SUM(r.quantidade_abastecida)', 'litros_consumidos')
      .addSelect('SUM(r.valor_total)', 'valor_consumido')
      .where('r.orgao_id = :orgaoId', { orgaoId })
      .andWhere('r.status = :status', { status: StatusRequisicaoFrota.ABASTECIDO })
      .andWhere('r.contrato_id IS NOT NULL')
      .groupBy('r.contrato_id')
      .getRawMany();

    const consumoMap = new Map(consumo.map(c => [c.contrato_id, c]));
    const secretarias = await this.secretariasDosContratos(orgaoId);

    return contratos.map(c => {
      const cons = consumoMap.get(c.id);
      const litros_consumidos = parseFloat(cons?.litros_consumidos || '0');
      const valor_consumido = parseFloat(cons?.valor_consumido || '0');

      // saldo inicial: da soma dos itens importados, ou nulo se só tem limite mensal
      const itens = c.itens || [];
      const saldo_inicial_litros = itens.length > 0
        ? itens.reduce((s, i) => s + Number(i.quantidade_contratada || 0), 0)
        : null;
      const valor_total_contrato = itens.length > 0
        ? itens.reduce((s, i) => s + Number(i.valor_total || 0), 0)
        : null;

      return {
        ...c,
        ...(secretarias.get(c.id) ?? { secretaria_sigla: null, secretaria_nome: null }),
        litros_consumidos,
        valor_consumido,
        saldo_inicial_litros,
        valor_total_contrato,
        saldo_litros: saldo_inicial_litros !== null ? saldo_inicial_litros - litros_consumidos : null,
        saldo_valor: valor_total_contrato !== null ? valor_total_contrato - valor_consumido : null,
      };
    });
  }

  /** Secretaria dona de cada contrato de combustível (vem do contrato de origem). */
  private async secretariasDosContratos(orgaoId: string) {
    const linhas: Array<{ id: string; sigla: string | null; nome: string | null }> = await this.dataSource.query(
      `SELECT f.id::text AS id, u.sigla, u.nome
         FROM frota_contratos_abastecimento f
         JOIN contratos c ON c.id::text = f.contrato_id::text
         JOIN unidades_orgao u ON u.id::text = c.unidade_id::text
        WHERE f.orgao_id::text = $1`,
      [orgaoId],
    );
    return new Map(linhas.map((l) => [l.id, { secretaria_sigla: l.sigla, secretaria_nome: l.nome }]));
  }

  async obterContratoAtivo(orgaoId: string): Promise<FrotaContrato | null> {
    const hoje = new Date().toISOString().split('T')[0];
    const contratos = await this.contratoRepository.find({
      where: { orgao_id: orgaoId, ativo: true },
      order: { data_inicio: 'DESC' },
    });
    return contratos.find(c => c.data_inicio <= hoje && c.data_fim >= hoje) || null;
  }

  async criarContrato(orgaoId: string, dados: Partial<FrotaContrato>) {
    const contrato = this.contratoRepository.create({ ...dados, orgao_id: orgaoId });
    return this.contratoRepository.save(contrato);
  }

  async atualizarContrato(id: string, orgaoId: string, dados: Partial<FrotaContrato>) {
    const contrato = await this.contratoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    Object.assign(contrato, dados);
    return this.contratoRepository.save(contrato);
  }

  async excluirContrato(id: string, orgaoId: string) {
    const contrato = await this.contratoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    await this.contratoRepository.remove(contrato);
  }

  /**
   * Importa um contrato do cadastro de contratos para o módulo de frota.
   * Preenche automaticamente: número, fornecedor, datas de vigência.
   * Se o contrato tiver itens em LITRO, tenta usar o valor_unitario como preço/litro.
   */
  async importarDeContrato(
    orgaoId: string,
    contratoId: string,
    dados: { preco_litro?: number; limite_litros_mensal?: number },
  ): Promise<FrotaContrato> {
    const contrato = await this.contratosService.findOne(contratoId);
    if (contrato.orgao_id !== orgaoId) {
      throw new BadRequestException('Contrato não pertence a este órgão');
    }

    const jaImportado = await this.contratoRepository.findOne({
      where: { contrato_id: contratoId, orgao_id: orgaoId },
    });
    if (jaImportado) {
      throw new BadRequestException(
        `Este contrato já foi importado (Frota: ${jaImportado.numero_contrato})`,
      );
    }

    const itensContrato = (contrato as any).itens || [];
    const itensLitros = itensContrato.filter(
      (i: any) => i.unidade_medida === UnidadeMedidaContrato.LITRO,
    );

    const itensImportados = itensLitros.map((i: any) => {
      const qtdContratada = Number(i.quantidade_contratada) || 0;
      const saldoDisp = Number(i.saldo_disponivel) ?? (
        qtdContratada - Number(i.quantidade_entregue ?? 0) - Number(i.quantidade_empenhada ?? 0)
      );
      const qtdConsumida = Math.max(0, qtdContratada - saldoDisp);
      return {
        descricao: i.descricao || '',
        unidade_medida: i.unidade_medida || 'LITRO',
        preco_litro: Number(i.valor_unitario) || 0,
        quantidade_contratada: qtdContratada,
        quantidade_consumida: qtdConsumida,
        valor_total: Number(i.valor_total) || 0,
        item_contrato_id: i.id,
      };
    });

    let precoLitro: number | null = null;
    if (itensImportados.length > 0) {
      precoLitro = itensImportados[0].preco_litro;
    } else {
      precoLitro = Number(dados.preco_litro) || 0;
      if (precoLitro <= 0) {
        throw new BadRequestException(
          'Informe o preço por litro ou cadastre itens em LITRO no contrato',
        );
      }
    }

    const dataInicio =
      contrato.data_vigencia_inicio instanceof Date
        ? contrato.data_vigencia_inicio.toISOString().split('T')[0]
        : String(contrato.data_vigencia_inicio).split('T')[0];
    const dataFim =
      contrato.data_vigencia_fim instanceof Date
        ? contrato.data_vigencia_fim.toISOString().split('T')[0]
        : String(contrato.data_vigencia_fim).split('T')[0];

    const frotaContrato = this.contratoRepository.create({
      orgao_id: orgaoId,
      contrato_id: contratoId,
      numero_contrato: contrato.numero_contrato,
      fornecedor_nome: contrato.fornecedor_razao_social,
      fornecedor_cnpj: contrato.fornecedor_cnpj || null,
      preco_litro: precoLitro,
      limite_litros_mensal: dados.limite_litros_mensal
        ? Number(dados.limite_litros_mensal)
        : null,
      data_inicio: dataInicio,
      data_fim: dataFim,
      observacoes: contrato.observacoes || null,
      ativo: true,
      itens: itensImportados.length > 0 ? itensImportados : null,
    });

    return this.contratoRepository.save(frotaContrato);
  }

  // ============================================================
  // REQUISIÇÕES DE ABASTECIMENTO
  // ============================================================

  /**
   * Obtém o preço por litro do contrato para um tipo de combustível.
   * Se o contrato tiver itens, busca o item cuja descrição corresponda ao tipo (ex: DIESEL, GASOLINA).
   * Caso contrário, usa preco_litro do contrato (retrocompatibilidade).
   */
  private getPrecoLitroContrato(
    contrato: FrotaContrato | null | undefined,
    tipoCombustivel: string,
  ): number {
    if (!contrato) return 0;
    const itens = contrato.itens;
    if (Array.isArray(itens) && itens.length > 0) {
      const tipo = String(tipoCombustivel || '').toLowerCase();
      const item = itens[indiceDoItem(itens as any, tipoCombustivel)];
      if (item && item.preco_litro != null) return Number(item.preco_litro);
    }
    return Number(contrato.preco_litro || 0);
  }

  /**
   * Obtém o saldo disponível em litros do contrato para um tipo de combustível.
   * Retorna Infinity quando o contrato não tem itens (sem controle de saldo).
   */
  private getSaldoDisponivelContrato(
    contrato: FrotaContrato | null | undefined,
    tipoCombustivel: string,
  ): number {
    if (!contrato) return Infinity;
    const itens = contrato.itens;
    if (Array.isArray(itens) && itens.length > 0) {
      const tipo = String(tipoCombustivel || '').toLowerCase();
      const item = itens[indiceDoItem(itens as any, tipoCombustivel)];
      if (item) {
        const qtdContratada = Number(item.quantidade_contratada) || 0;
        const qtdConsumida = Number(item.quantidade_consumida ?? 0) || 0;
        return Math.max(0, qtdContratada - qtdConsumida);
      }
    }
    return Infinity;
  }

  private async gerarCodigoRequisicao(orgaoId: string): Promise<string> {
    const ano = new Date().getFullYear();
    // Próximo número = maior já usado + 1 (contar as linhas repetia o número
    // quando uma requisição do ano tinha sido excluída).
    const ultima = await this.requisicaoRepository.findOne({
      where: { orgao_id: orgaoId, codigo: Like(`REQ-${ano}-%`) },
      order: { codigo: 'DESC' },
      select: ['id', 'codigo'],
    });
    const anterior = Number(String(ultima?.codigo ?? '').split('-').pop()) || 0;
    return `REQ-${ano}-${String(anterior + 1).padStart(4, '0')}`;
  }

  async listarRequisicoes(orgaoId: string, mes?: string, status?: string) {
    const where: any = { orgao_id: orgaoId };
    if (status && status !== 'TODOS') where.status = status;
    if (mes) {
      const { inicio, fim } = intervaloDoMes(mes);
      where.data_requisicao = Between(inicio, fim);
    }
    const lista = await this.requisicaoRepository.find({
      where,
      relations: ['contrato'],
      order: { created_at: 'DESC' },
    });
    // Contexto para o gestor decidir: cota do vereador no mês corrente
    // (usados, em pedidos abertos, disponível) ao lado de cada pedido dele.
    const credIds = Array.from(new Set(lista.map((r) => r.credencial_solicitante_id).filter(Boolean))) as string[];
    if (credIds.length > 0) {
      const resumo = await this.resumoCotaPorCredencial(credIds, mesAtualBrasil());
      for (const r of lista) {
        const c = r.credencial_solicitante_id ? resumo.get(r.credencial_solicitante_id) : undefined;
        if (c) (r as any).cota_solicitante = c;
      }
    }
    return lista;
  }

  /**
   * Cota do mês por credencial de vereador: cota + extra (do mês), litros já
   * abastecidos, litros em pedidos abertos (pendentes/autorizados) e disponível.
   * disponivel = null quando a credencial não tem cota configurada.
   */
  async resumoCotaPorCredencial(credencialIds: string[], mes: string) {
    const mapa = new Map<string, {
      cota_mensal: number; cota_extra: number; cota_total: number;
      usados: number; abertos: number; disponivel: number | null;
    }>();
    if (credencialIds.length === 0) return mapa;
    const creds = await this.credencialRepository.find({
      where: { id: In(credencialIds) },
      select: ['id', 'cota_mensal_litros', 'cota_extra_litros', 'cota_extra_mes'],
    });
    const somas: Array<{ cid: string; usados: string; abertos: string }> = await this.requisicaoRepository
      .createQueryBuilder('r')
      .select('r.credencial_solicitante_id', 'cid')
      .addSelect("COALESCE(SUM(CASE WHEN r.status = 'ABASTECIDO' THEN r.quantidade_abastecida ELSE 0 END), 0)", 'usados')
      .addSelect("COALESCE(SUM(CASE WHEN r.status IN ('PENDENTE', 'AUTORIZADO') THEN r.quantidade_autorizada ELSE 0 END), 0)", 'abertos')
      .where('r.credencial_solicitante_id IN (:...ids)', { ids: credencialIds })
      .andWhere("to_char(r.data_requisicao, 'YYYY-MM') = :mes", { mes })
      .groupBy('r.credencial_solicitante_id')
      .getRawMany();
    const porCred = new Map(somas.map((x) => [x.cid, x]));
    for (const c of creds) {
      const cotaMensal = Number(c.cota_mensal_litros || 0);
      const extra = c.cota_extra_mes === mes ? Number(c.cota_extra_litros || 0) : 0;
      const usados = Number(porCred.get(c.id)?.usados || 0);
      const abertos = Number(porCred.get(c.id)?.abertos || 0);
      const total = cotaMensal + extra;
      mapa.set(c.id, {
        cota_mensal: cotaMensal, cota_extra: extra, cota_total: total, usados, abertos,
        disponivel: cotaMensal > 0 ? Math.max(0, total - usados - abertos) : null,
      });
    }
    return mapa;
  }

  /** Vereador desiste de um pedido seu ainda pendente — libera a cota comprometida na hora. */
  async cancelarRequisicaoDoVereador(id: string, orgaoId: string, credencialId: string) {
    const req = await this.requisicaoRepository.findOne({
      where: { id, orgao_id: orgaoId, credencial_solicitante_id: credencialId },
    });
    if (!req) throw new NotFoundException('Pedido não encontrado');
    if (req.status !== StatusRequisicaoFrota.PENDENTE) {
      throw new BadRequestException(
        req.status === StatusRequisicaoFrota.AUTORIZADO
          ? 'Este pedido já foi autorizado — peça ao gestor para cancelar.'
          : 'Só é possível cancelar pedidos ainda pendentes.',
      );
    }
    req.status = StatusRequisicaoFrota.CANCELADO;
    return this.requisicaoRepository.save(req);
  }

  /** Veículos que o vereador pode escolher: os vinculados à credencial ou, sem vínculo, todos os ativos do órgão. */
  async listarVeiculosParaVereador(orgaoId: string, credencialId: string) {
    const cred = await this.credencialRepository.findOne({
      where: { id: credencialId, orgao_id: orgaoId },
      select: ['id', 'veiculo_ids'],
    });
    const vinculados = (cred?.veiculo_ids || []).filter(Boolean);
    const where: any = { orgao_id: orgaoId, ativo: true };
    if (vinculados.length > 0) where.id = In(vinculados);
    const lista = await this.veiculoRepository.find({ where, order: { placa: 'ASC' } });
    return lista.map((v) => ({
      id: v.id, placa: v.placa, modelo: v.modelo, marca: v.marca,
      tipo_combustivel: v.tipo_combustivel, km_atual: v.km_atual,
    }));
  }

  /** Contratos de combustível vigentes hoje, com as secretarias do contrato de origem. */
  async contratosCandidatos(orgaoId: string): Promise<ContratoCandidato[]> {
    const hoje = hojeBrasil();
    const linhas = await this.dataSource.query(
      `SELECT f.id::text AS id, f.numero_contrato AS numero, f.data_fim::text AS fim, f.itens, f.fornecedor_cnpj, f.fornecedor_nome,
              c.unidade_id::text AS unidade_id, COALESCE(c.atende_todas, true) AS atende_todas, c.secretarias_atendidas
         FROM frota_contratos_abastecimento f LEFT JOIN contratos c ON c.id::text = f.contrato_id::text
        WHERE f.orgao_id::text = $1 AND f.ativo = true AND f.data_inicio <= $2 AND f.data_fim >= $2`,
      [orgaoId, hoje],
    );
    return linhas.map((l: any) => ({ ...l, fim: String(l.fim).slice(0, 10), itens: Array.isArray(l.itens) && l.itens.length ? l.itens : null }));
  }

  secretariaDoUsuario(usuarioId: string | null) {
    return secretariaDoUsuario(this.dataSource.manager, usuarioId);
  }

  /** Combustíveis que a secretaria pode pedir hoje (para as telas de pedido). */
  async combustiveisDaSecretaria(orgaoId: string, unidadeId?: string | null) {
    return combustiveisDisponiveis(await this.contratosCandidatos(orgaoId), unidadeId ?? null);
  }

  /** Contratos que um posto atende: todos os vigentes do mesmo CNPJ do contrato do acesso dele. */
  /**
   * Endereço (slug) do portal do posto que atende o contrato da requisição —
   * a página pública do QR Code usa para levar o frentista ao login certo.
   * Primeiro o acesso do próprio contrato; senão o de outro contrato do mesmo CNPJ.
   */
  async slugDoPostoDoContrato(orgaoId: string, contratoId: string | null): Promise<string | null> {
    if (!contratoId) return null;
    const [l]: Array<{ url_slug: string }> = await this.dataSource.query(
      `SELECT c.url_slug FROM frota_credenciais c
         JOIN frota_contratos_abastecimento f ON f.id = c.contrato_id AND f.orgao_id = c.orgao_id
         JOIN frota_contratos_abastecimento x ON x.id::text = $2 AND x.orgao_id::text = $1
        WHERE c.orgao_id::text = $1 AND c.tipo::text = 'POSTO' AND c.ativo AND c.url_slug IS NOT NULL
          AND (f.id = x.id OR (regexp_replace(COALESCE(x.fornecedor_cnpj, ''), '\\D', '', 'g') <> ''
               AND regexp_replace(COALESCE(f.fornecedor_cnpj, ''), '\\D', '', 'g') = regexp_replace(COALESCE(x.fornecedor_cnpj, ''), '\\D', '', 'g')))
        ORDER BY (f.id = x.id) DESC, c.created_at LIMIT 1`,
      [orgaoId, contratoId],
    ).catch(() => []);
    return l?.url_slug ?? null;
  }

  async contratosDoPosto(orgaoId: string, contratoIdDoAcesso: string | null): Promise<string[] | null> {
    if (!contratoIdDoAcesso) return null;
    const linhas: Array<{ id: string }> = await this.dataSource.query(
      `SELECT f.id::text AS id FROM frota_contratos_abastecimento f
        WHERE f.orgao_id::text = $1 AND regexp_replace(COALESCE(f.fornecedor_cnpj, ''), '\\D', '', 'g') <> ''
          AND regexp_replace(COALESCE(f.fornecedor_cnpj, ''), '\\D', '', 'g') =
              (SELECT regexp_replace(COALESCE(x.fornecedor_cnpj, ''), '\\D', '', 'g') FROM frota_contratos_abastecimento x WHERE x.id::text = $2 AND x.orgao_id::text = $1)`,
      [orgaoId, contratoIdDoAcesso],
    );
    const ids = new Set(linhas.map((l) => l.id));
    ids.add(contratoIdDoAcesso);
    return [...ids];
  }

  async criarRequisicao(orgaoId: string, dados: any, ator: { usuarioId?: string | null } = {}) {
    // Litros: número de verdade e maior que zero. Pedido negativo somava ao
    // contrário na cota (aumentava o disponível) e zero virava autorização vazia.
    const litrosPedidos = litrosValidos(dados.quantidade_autorizada);
    if (litrosPedidos === null) throw new BadRequestException('Informe a quantidade em litros (maior que zero).');
    dados.quantidade_autorizada = litrosPedidos;
    dados.quantidade_solicitada = litrosPedidos;

    const codigo = await this.gerarCodigoRequisicao(orgaoId);

    // Pedido do app vem só com a placa: acha o veículo cadastrado (ignora hífen,
    // espaço e caixa) para vincular — sem isso o km nunca chegava ao cadastro.
    if (!dados.veiculo_id && dados.veiculo_placa) {
      const placaNorm = String(dados.veiculo_placa).toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (placaNorm) {
        const v = await this.veiculoRepository
          .createQueryBuilder('v')
          .where('v.orgao_id = :orgaoId', { orgaoId })
          .andWhere("regexp_replace(upper(v.placa), '[^A-Z0-9]', '', 'g') = :placa", { placa: placaNorm })
          .getOne();
        if (v) dados.veiculo_id = v.id;
      }
    }

    // Se informou veiculo_id, preenche dados do veículo automaticamente
    if (dados.veiculo_id) {
      const veiculo = await this.veiculoRepository.findOne({
        where: { id: dados.veiculo_id, orgao_id: orgaoId },
      });
      // Veículo de outro órgão (ou inexistente) não entra no pedido.
      if (!veiculo) dados.veiculo_id = null;
      if (veiculo) {
        dados.veiculo_placa = dados.veiculo_placa || veiculo.placa;
        dados.veiculo_modelo = dados.veiculo_modelo || `${veiculo.modelo} (${veiculo.marca})`;
        dados.veiculo_chassi = dados.veiculo_chassi || veiculo.chassi;
        dados.veiculo_renavam = dados.veiculo_renavam || veiculo.renavam;
        dados.tipo_combustivel = dados.tipo_combustivel || veiculo.tipo_combustivel;
      }
    }

    // Categoria do veículo (01/12/2026): FROTA exige veículo do cadastro; AVULSO é o
    // de fora dele e não pode ser uma placa da frota. Sem o campo (app antigo), vale o que a placa mostrar.
    const pedida = String(dados.veiculo_categoria ?? '').toUpperCase();
    if (pedida === 'FROTA' && !dados.veiculo_id) {
      throw new BadRequestException('Veículo não cadastrado na frota. Escolha um veículo da lista ou marque como avulso.');
    }
    if (pedida === 'AVULSO') {
      if (dados.veiculo_id) throw new BadRequestException('Esta placa é de um veículo da frota. Escolha-o na lista de veículos.');
      if (!String(dados.veiculo_placa ?? '').trim()) throw new BadRequestException('Informe a placa do veículo avulso.');
      if (!String(dados.veiculo_modelo ?? '').trim()) throw new BadRequestException('Informe o modelo do veículo avulso.');
    }
    dados.veiculo_categoria = dados.veiculo_id ? 'FROTA' : 'AVULSO';

    // Solicitante com veículos vinculados só pede para eles: sem isto, a lista da
    // tela era só sugestão e qualquer placa digitada passava.
    if (dados.credencial_solicitante_id) {
      const cred = await this.credencialRepository.findOne({
        where: { id: dados.credencial_solicitante_id, orgao_id: orgaoId },
        select: ['id', 'veiculo_ids'],
      });
      const vinculados = (cred?.veiculo_ids || []).filter(Boolean);
      if (vinculados.length > 0 && !vinculados.includes(dados.veiculo_id)) {
        throw new BadRequestException(dados.veiculo_id ? 'Este veículo não está vinculado ao seu acesso. Escolha um da lista ou fale com o gestor.' : 'O seu acesso só permite pedir para os veículos vinculados a ele; veículo avulso não é aceito. Fale com o gestor.');
      }
    }

    // SECRETARIA DO PEDIDO: vem de quem pede — do acesso do solicitante ou do usuário do painel
    if (dados.credencial_solicitante_id) {
      const [cr] = await this.dataSource.query(`SELECT unidade_id::text AS unidade_id FROM frota_credenciais WHERE id::text = $1 AND orgao_id::text = $2`, [dados.credencial_solicitante_id, orgaoId]);
      dados.unidade_id = cr?.unidade_id ?? null; // quem pede só usa contrato da sua secretaria: não vale o que vier no corpo
    } else {
      // Painel: a secretaria vem do usuário. Só quem tem acesso a todas escolhe.
      const acesso = await secretariaDoUsuario(this.dataSource.manager, ator.usuarioId);
      if (!acesso.todas) {
        dados.unidade_id = acesso.secretaria!.id;
      } else if (dados.unidade_id) {
        const [un] = await this.dataSource.query(`SELECT id::text AS id FROM unidades_orgao WHERE id::text = $1 AND orgao_id::text = $2`, [dados.unidade_id, orgaoId]);
        if (!un) throw new BadRequestException('A secretaria informada não é deste órgão.');
      } else {
        dados.unidade_id = null;
      }
    }

    // CONTRATO: entre os vigentes, o que atende a secretaria e tem o combustível com saldo
    const candidatos = await this.contratosCandidatos(orgaoId);
    const controlado = candidatos.some((c) => c.unidade_id || c.itens?.length);
    // Sem contratos por secretaria/combustível, o solicitante não escolhe contrato (como sempre foi)
    if (!controlado && dados.credencial_solicitante_id) dados.contrato_id = undefined;
    if (controlado) {
      // Com contrato escolhido (quem pede escolheu o posto), confere se ele vale para a secretaria e o combustível
      const r = escolherContrato(candidatos, { unidadeId: dados.unidade_id, combustivel: dados.tipo_combustivel, litros: Number(dados.quantidade_autorizada) || 0, contratoId: dados.contrato_id || null });
      if (!r.contrato) {
        const nome = ROTULO_COMBUSTIVEL[classeDoCombustivel(dados.tipo_combustivel)] ?? String(dados.tipo_combustivel || 'este combustível');
        throw new BadRequestException(
          r.motivo === 'SEM_CONTRATO_DA_SECRETARIA'
            ? (dados.unidade_id ? 'Não há contrato de combustível vigente que atenda a sua secretaria.' : 'Os contratos de combustível são por secretaria e o pedido não tem secretaria. Peça ao gestor para definir a secretaria do seu acesso.')
            : r.motivo === 'SEM_O_COMBUSTIVEL'
              ? `Nenhum contrato da sua secretaria tem ${nome.toLowerCase()}.`
              : r.motivo === 'CONTRATO_NAO_VALE'
                ? `O contrato escolhido não vale para a sua secretaria em ${nome.toLowerCase()}.`
                : `Saldo insuficiente de ${nome.toLowerCase()} no contrato da sua secretaria. Disponível: ${(r.maiorSaldo ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} L.`,
        );
      }
      dados.contrato_id = r.contrato.id;
    } else if (!dados.contrato_id) {
      // Órgão de contrato único, sem itens nem secretaria: o contrato ativo, como sempre foi
      const contratoAtivo = await this.obterContratoAtivo(orgaoId);
      if (contratoAtivo) dados.contrato_id = contratoAtivo.id;
    }

    // Validar saldo disponível
    if (dados.contrato_id) {
      const contrato = await this.contratoRepository.findOne({ where: { id: dados.contrato_id, orgao_id: orgaoId } });
      if (!contrato) throw new BadRequestException('Contrato de combustível não encontrado neste órgão.');
      const qtdAutorizada = Number(dados.quantidade_autorizada) || 0;
      const saldo = this.getSaldoDisponivelContrato(contrato, dados.tipo_combustivel || '');
      if (saldo !== Infinity && qtdAutorizada > saldo) {
        throw new BadRequestException(
          `Saldo insuficiente. Disponível: ${saldo.toLocaleString('pt-BR', { minimumFractionDigits: 3 })} L para ${dados.tipo_combustivel || 'este combustível'}. Solicitado: ${qtdAutorizada.toLocaleString('pt-BR', { minimumFractionDigits: 3 })} L.`,
        );
      }
    }

    const data_requisicao = dados.data_requisicao || hojeBrasil();
    const credencialId: string | undefined = dados.credencial_solicitante_id;

    const salvo = await this.dataSource.transaction(async (manager) => {
      // Cota mensal do vereador: bloqueia acima do limite (cota + extra liberada pelo
      // gestor no mês), contando o que já abasteceu E os pedidos ainda abertos.
      // Lock na credencial: dois pedidos simultâneos do mesmo vereador não passam juntos.
      if (credencialId) {
        const cred = await manager.findOne(FrotaCredencial, {
          where: { id: credencialId, orgao_id: orgaoId },
          lock: { mode: 'pessimistic_write' },
        });
        const cotaMensal = Number(cred?.cota_mensal_litros || 0);
        if (cred && cotaMensal > 0) {
          const mes = mesAtualBrasil();
          const row = await manager
            .createQueryBuilder(FrotaRequisicao, 'r')
            .select(
              "COALESCE(SUM(CASE WHEN r.status = 'ABASTECIDO' THEN r.quantidade_abastecida ELSE r.quantidade_autorizada END), 0)",
              'total',
            )
            .where('r.credencial_solicitante_id = :cid', { cid: credencialId })
            .andWhere("r.status IN ('PENDENTE', 'AUTORIZADO', 'ABASTECIDO')")
            .andWhere("to_char(r.data_requisicao, 'YYYY-MM') = :mes", { mes })
            .getRawOne<{ total: string }>();
          const usado = Number(row?.total || 0);
          const extra = cred.cota_extra_mes === mes ? Number(cred.cota_extra_litros || 0) : 0;
          const limite = cotaMensal + extra;
          const disponivel = Math.max(0, limite - usado);
          const pedido = Number(dados.quantidade_autorizada) || 0;
          const fmt = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 3 });
          if (pedido > disponivel + 0.0005) {
            throw new BadRequestException(
              `Cota do mês esgotada: você ainda tem ${fmt(disponivel)} L disponíveis de ${fmt(limite)} L ` +
              `(${fmt(usado)} L já abastecidos ou em pedidos abertos). Reduza a quantidade ou peça ao gestor uma liberação extra.`,
            );
          }
        }
      }

      // O código é sequencial por contagem: dois pedidos no mesmo instante podem
      // calcular o mesmo número. O índice único barra o segundo — recalcula e tenta de novo.
      let codigoAtual = codigo;
      for (let tentativa = 0; ; tentativa++) {
        const requisicao = manager.create(FrotaRequisicao, {
          ...dados,
          codigo: codigoAtual,
          data_requisicao,
          status: StatusRequisicaoFrota.PENDENTE,
          orgao_id: orgaoId,
        });
        try {
          // Em transação aninhada (SAVEPOINT): se o código colidir, só este
          // trecho é desfeito e a tentativa seguinte ainda roda — sem isso o
          // Postgres abortava a transação inteira e a nova tentativa dava erro 500.
          const criado = await manager.transaction((m) => m.save(FrotaRequisicao, requisicao));
          // Leitura do hodômetro informada no pedido vale como km atual do veículo
          // (se for maior que a registrada) — a confirmação no posto atualiza de novo.
          const kmPedido = Number(dados.km_hodometro) || 0;
          if (criado.veiculo_id && kmPedido > 0) {
            const veic = await manager.findOne(Veiculo, { where: { id: criado.veiculo_id } });
            if (veic && kmPedido > Number(veic.km_atual || 0)) {
              await manager.update(Veiculo, veic.id, { km_atual: kmPedido });
            }
          }
          return criado;
        } catch (err: any) {
          const colisao = err?.code === '23505' && /codigo\)/.test(String(err?.detail || '')) && !/codigo_posto/.test(String(err?.detail || ''));
          if (!colisao || tentativa >= 4) throw err;
          codigoAtual = await this.gerarCodigoRequisicao(orgaoId);
        }
      }
    });

    if (credencialId) void this.notificacao.novoPedidoParaGestor(salvo);
    return salvo;
  }

  async atualizarRequisicao(id: string, orgaoId: string, dados: any) {
    const req = await this.requisicaoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!req) throw new NotFoundException('Requisição não encontrada');
    if (req.status !== StatusRequisicaoFrota.PENDENTE) {
      throw new BadRequestException('Apenas requisições pendentes podem ser editadas');
    }
    // Só os campos do pedido: status, litros abastecidos, valor, token e órgão
    // não se alteram por aqui (cada um tem a sua ação, com as suas regras).
    for (const campo of CAMPOS_EDITAVEIS_REQUISICAO) {
      if (dados?.[campo] !== undefined) (req as any)[campo] = dados[campo];
    }
    if (dados?.quantidade_autorizada !== undefined) {
      const litros = litrosValidos(dados.quantidade_autorizada);
      if (litros === null) throw new BadRequestException('Informe a quantidade em litros (maior que zero).');
      req.quantidade_autorizada = litros;
      req.quantidade_solicitada = litros;
    }
    return this.requisicaoRepository.save(req);
  }

  /**
   * Autoriza o pedido. `litrosInformados` permite liberar MENOS do que foi pedido
   * (liberação parcial): o pedido original fica em `quantidade_solicitada` e o
   * que vale no posto e na cota é `quantidade_autorizada`.
   */
  async autorizarRequisicao(id: string, orgaoId: string, autorizadoPor: string, litrosInformados?: unknown) {
    // Lock na requisição (evita autorizar duas vezes) e no contrato (evita duas
    // autorizações simultâneas passarem na checagem de saldo com o mesmo saldo).
    return this.dataSource.transaction(async (manager) => {
      const req = await manager.findOne(FrotaRequisicao, {
        where: { id, orgao_id: orgaoId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!req) throw new NotFoundException('Requisição não encontrada');
      if (req.status !== StatusRequisicaoFrota.PENDENTE) {
        throw new BadRequestException('Apenas requisições pendentes podem ser autorizadas');
      }
      const pedido = Number(req.quantidade_solicitada ?? req.quantidade_autorizada) || 0;
      const liberado = litrosLiberados(pedido, litrosInformados);
      if ('erro' in liberado) throw new BadRequestException(liberado.erro);
      req.quantidade_solicitada = pedido;
      req.quantidade_autorizada = liberado.litros;
      const contrato = req.contrato_id
        ? await manager.findOne(FrotaContrato, {
            where: { id: req.contrato_id, orgao_id: orgaoId },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      if (contrato) {
        const saldo = this.getSaldoDisponivelContrato(contrato, req.tipo_combustivel || '');
        const qtdAutorizada = Number(req.quantidade_autorizada) || 0;
        if (saldo !== Infinity && qtdAutorizada > saldo) {
          throw new BadRequestException(
            `Saldo insuficiente. Disponível: ${saldo.toLocaleString('pt-BR', { minimumFractionDigits: 3 })} L para ${req.tipo_combustivel || 'este combustível'}. Solicitado: ${qtdAutorizada.toLocaleString('pt-BR', { minimumFractionDigits: 3 })} L.`,
          );
        }
      }
      req.status = StatusRequisicaoFrota.AUTORIZADO;
      req.data_autorizacao = new Date();
      req.autorizado_por = autorizadoPor;
      // Código curto aleatório para o posto (6 chars, sem caracteres confusos)
      const CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
      req.codigo_posto = Array.from(crypto.randomBytes(6))
        .map(b => CHARS[b % CHARS.length])
        .join('');
      // Gera token seguro para QR Code (32 bytes aleatórios = 64 hex chars)
      req.token_acesso = crypto.randomBytes(32).toString('hex');
      // Validade: até o fim do mês da autorização em horário Brasil (regra: usar dentro do mês)
      req.token_expiry = fimDoMesBrasil();
      return manager.save(FrotaRequisicao, req);
    }).then((salvo) => {
      void this.notificacao.pedidoAutorizado(salvo);
      return salvo;
    });
  }

  async negarRequisicao(id: string, orgaoId: string, motivoNegacao: string) {
    const req = await this.requisicaoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!req) throw new NotFoundException('Requisição não encontrada');
    if (req.status !== StatusRequisicaoFrota.PENDENTE) {
      throw new BadRequestException('Apenas requisições pendentes podem ser negadas');
    }
    req.status = StatusRequisicaoFrota.NEGADO;
    req.motivo_negacao = motivoNegacao;
    const salvo = await this.requisicaoRepository.save(req);
    void this.notificacao.pedidoNegado(salvo);
    return salvo;
  }

  async cancelarRequisicao(id: string, orgaoId: string) {
    const req = await this.requisicaoRepository.findOne({ where: { id, orgao_id: orgaoId } });
    if (!req) throw new NotFoundException('Requisição não encontrada');
    if ([StatusRequisicaoFrota.ABASTECIDO].includes(req.status)) {
      throw new BadRequestException('Não é possível cancelar uma requisição já abastecida');
    }
    req.status = StatusRequisicaoFrota.CANCELADO;
    return this.requisicaoRepository.save(req);
  }

  async excluirRequisicao(id: string, orgaoId: string) {
    const req = await this.requisicaoRepository.findOne({
      where: { id, orgao_id: orgaoId },
      relations: ['contrato'],
    });
    if (!req) throw new NotFoundException('Requisição não encontrada');

    if (req.status === StatusRequisicaoFrota.ABASTECIDO && req.contrato_id && req.contrato?.itens) {
      const qtd = Number(req.quantidade_abastecida ?? req.quantidade_autorizada ?? 0);
      if (qtd > 0) {
        const tipo = String(req.tipo_combustivel || '').toLowerCase();
        const itens = [...req.contrato.itens];
        const idx = indiceDoItem(itens as any, tipo);
        if (idx >= 0) {
          itens[idx].quantidade_consumida = Math.max(0, (itens[idx].quantidade_consumida ?? 0) - qtd);
          await this.contratoRepository.update(req.contrato_id, { itens });
        }
      }
    }

    await this.requisicaoRepository.remove(req);
  }

  /**
   * Verificar código. No painel público do posto vale SÓ o código de 6 letras
   * (aleatório): o número interno REQ-AAAA-NNNN é sequencial e permitiria ao
   * posto enumerar autorizações que o vereador não apresentou. O gestor, no
   * próprio painel, pode usar os dois.
   */
  async verificarCodigo(codigo: string, orgaoId: string, permitirCodigoInterno = false) {
    const upper = codigo.trim().toUpperCase();
    const where: any[] = [{ codigo_posto: upper, orgao_id: orgaoId }];
    if (permitirCodigoInterno) where.push({ codigo: upper, orgao_id: orgaoId });
    const req = await this.requisicaoRepository.findOne({ where, relations: ['contrato'] });
    if (!req) throw new NotFoundException('Código não encontrado');
    return req;
  }

  // Painel do posto: confirmar abastecimento
  async confirmarAbastecimento(id: string, orgaoId: string, dados: {
    quantidade_abastecida: number;
    atendente_nome?: string;
    km_hodometro?: number;
    observacoes?: string;
  }, doPosto?: { contratoIds: string[] | null; codigoPosto?: string }) {
    const qtd = Number(dados.quantidade_abastecida);
    if (!Number.isFinite(qtd) || qtd <= 0) {
      throw new BadRequestException('Informe a quantidade abastecida em litros.');
    }
    // Tudo dentro de UMA transação com lock: dois atendentes confirmando a mesma
    // autorização ao mesmo tempo (ou duas confirmações no mesmo contrato) não
    // podem baixar o consumo duas vezes nem abastecer uma requisição já usada.
    return this.dataSource.transaction(async (manager) => {
      const req = await manager.findOne(FrotaRequisicao, {
        where: { id, orgao_id: orgaoId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!req) throw new NotFoundException('Requisição não encontrada');
      if (req.status !== StatusRequisicaoFrota.AUTORIZADO) {
        throw new BadRequestException('Apenas requisições autorizadas podem ser confirmadas');
      }
      if (doPosto) {
        // Posto só confirma o que é do contrato dele, dentro da validade e — quando
        // confirma pelo número interno — mostrando o código que o motorista apresentou.
        if (doPosto.contratoIds && req.contrato_id && !doPosto.contratoIds.includes(req.contrato_id)) {
          throw new ForbiddenException('Esta autorização é de um contrato de outro posto.');
        }
        if (req.token_expiry && new Date() > req.token_expiry) {
          throw new BadRequestException('Autorização vencida. Peça ao gestor uma nova.');
        }
        if (doPosto.codigoPosto !== undefined && String(doPosto.codigoPosto || '').trim().toUpperCase() !== String(req.codigo_posto || '')) {
          throw new ForbiddenException('Informe o código da autorização apresentado pelo motorista.');
        }
      }
      // Tolerância de 2% sobre o autorizado (a bomba pode passar alguns centilitros)
      const autorizada = Number(req.quantidade_autorizada) || 0;
      if (autorizada > 0 && qtd > autorizada * 1.02 + 0.0005) {
        throw new BadRequestException(
          `Quantidade abastecida (${qtd.toLocaleString('pt-BR', { minimumFractionDigits: 3 })} L) excede a autorizada (${autorizada.toLocaleString('pt-BR', { minimumFractionDigits: 3 })} L).`,
        );
      }

      const contrato = req.contrato_id
        ? await manager.findOne(FrotaContrato, {
            where: { id: req.contrato_id },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      const precoLitro = this.getPrecoLitroContrato(contrato, req.tipo_combustivel);

      req.status = StatusRequisicaoFrota.ABASTECIDO;
      req.data_abastecimento = new Date();
      req.quantidade_abastecida = qtd;
      req.valor_total = qtd * precoLitro;
      req.atendente_nome = dados.atendente_nome as any;
      req.km_hodometro = dados.km_hodometro as any;
      req.observacoes = dados.observacoes ?? req.observacoes;
      const salvo = await manager.save(FrotaRequisicao, req);

      // Atualiza quantidade_consumida no contrato (já bloqueado acima)
      if (contrato && Array.isArray(contrato.itens)) {
        const tipo = String(req.tipo_combustivel || '').toLowerCase();
        const itens = [...contrato.itens];
        const idx = indiceDoItem(itens as any, tipo);
        if (idx >= 0) {
          itens[idx].quantidade_consumida = (itens[idx].quantidade_consumida ?? 0) + qtd;
          await manager.update(FrotaContrato, contrato.id, { itens });
        }
      }

      // Atualiza KM do veículo se informado
      if (req.veiculo_id && dados.km_hodometro) {
        const veiculo = await manager.findOne(Veiculo, { where: { id: req.veiculo_id } });
        if (veiculo && dados.km_hodometro > Number(veiculo.km_atual || 0)) {
          veiculo.km_atual = dados.km_hodometro;
          await manager.save(Veiculo, veiculo);
        }
      }
      return salvo;
    }).then((salvo) => {
      void this.notificacao.abastecimentoConfirmado(salvo);
      return salvo;
    });
  }

  // ============================================================
  // DASHBOARD DO POSTO
  // ============================================================

  /**
   * `paraOPosto`: versão que vai para o painel público do posto. Ele vê só o que
   * JÁ abasteceu (e do contrato dele). As autorizações ainda não usadas não vão —
   * com o código e o token delas o posto podia registrar um abastecimento sem o
   * motorista nunca ter aparecido.
   */
  async obterDashboardPosto(orgaoId: string, mes?: string, paraOPosto?: { contratoIds: string[] | null }) {
    const mesAtual = mes || mesAtualBrasil();
    const { inicio: dataInicio, fim: dataFim } = intervaloDoMes(mesAtual);

    const contratoAtivo = await this.obterContratoAtivo(orgaoId);

    // Requisições do mês
    const todasDoMes = await this.requisicaoRepository.find({
      where: { orgao_id: orgaoId, data_requisicao: Between(dataInicio, dataFim) },
      relations: ['contrato'],
      order: { created_at: 'DESC' },
    });
    const requisicoes = paraOPosto?.contratoIds
      ? todasDoMes.filter((r) => !r.contrato_id || paraOPosto.contratoIds!.includes(r.contrato_id))
      : todasDoMes;

    const abastecidas = requisicoes.filter(r => r.status === StatusRequisicaoFrota.ABASTECIDO);
    const autorizadas = requisicoes.filter(r => r.status === StatusRequisicaoFrota.AUTORIZADO);

    const totalLitros = abastecidas.reduce((s, r) => s + Number(r.quantidade_abastecida || 0), 0);
    const totalValor = abastecidas.reduce((s, r) => s + Number(r.valor_total || 0), 0);
    const precoLitro = contratoAtivo
      ? (contratoAtivo.itens?.[0]?.preco_litro != null
          ? Number(contratoAtivo.itens[0].preco_litro)
          : Number(contratoAtivo.preco_litro || 0))
      : 0;
    const limiteMensal = contratoAtivo ? Number(contratoAtivo.limite_litros_mensal || 0) : 0;
    const percentualUsado = limiteMensal > 0 ? (totalLitros / limiteMensal) * 100 : 0;
    const litrosRestantes = limiteMensal > 0 ? limiteMensal - totalLitros : 0;

    // Consumo por solicitante
    const porSolicitante: Record<string, { litros: number; valor: number }> = {};
    for (const r of abastecidas) {
      const nome = r.solicitante_nome;
      if (!porSolicitante[nome]) porSolicitante[nome] = { litros: 0, valor: 0 };
      porSolicitante[nome].litros += Number(r.quantidade_abastecida || 0);
      porSolicitante[nome].valor += Number(r.valor_total || 0);
    }
    const rankingSolicitantes = Object.entries(porSolicitante)
      .map(([nome, dados]) => ({ nome, ...dados }))
      .sort((a, b) => b.litros - a.litros);

    // Resumo por contrato: com vários contratos vigentes não existe "o" contrato do mês.
    const hoje = hojeBrasil();
    const secretarias = await this.secretariasDosContratos(orgaoId);
    const vigentes = (await this.contratoRepository.find({ where: { orgao_id: orgaoId, ativo: true }, order: { numero_contrato: 'ASC' } }))
      .filter((c) => String(c.data_inicio).slice(0, 10) <= hoje && String(c.data_fim).slice(0, 10) >= hoje)
      .filter((c) => !paraOPosto?.contratoIds || paraOPosto.contratoIds.includes(c.id));
    const porContrato = vigentes.map((c) => {
      const doContrato = requisicoes.filter((r) => r.contrato_id === c.id);
      const feitas = doContrato.filter((r) => r.status === StatusRequisicaoFrota.ABASTECIDO);
      return {
        id: c.id,
        numero_contrato: c.numero_contrato,
        posto: c.fornecedor_nome,
        posto_cnpj: (c.fornecedor_cnpj || '').replace(/\D/g, '') || null,
        ...(secretarias.get(c.id) ?? { secretaria_sigla: null, secretaria_nome: null }),
        litros: feitas.reduce((s, r) => s + Number(r.quantidade_abastecida || 0), 0),
        valor: feitas.reduce((s, r) => s + Number(r.valor_total || 0), 0),
        abastecimentos: feitas.length,
        autorizados: doContrato.filter((r) => r.status === StatusRequisicaoFrota.AUTORIZADO).length,
      };
    });

    return {
      mes: mesAtual,
      contrato: contratoAtivo,
      por_contrato: porContrato,
      total_litros: totalLitros,
      total_valor: totalValor,
      total_autorizacoes_atendidas: abastecidas.length,
      total_autorizacoes_pendentes: autorizadas.length,
      preco_litro: precoLitro,
      limite_mensal: limiteMensal,
      percentual_usado: percentualUsado,
      litros_restantes: litrosRestantes,
      por_solicitante: rankingSolicitantes,
      requisicoes: paraOPosto
        ? abastecidas.map(({ token_acesso, token_expiry, codigo_posto, ...resto }) => resto)
        : requisicoes,
    };
  }

  // ============================================================
  // RELATÓRIO SIGA (dados para exportação)
  // ============================================================

  /** Nome do órgão para o cabeçalho dos relatórios. */
  async nomeDoOrgao(orgaoId: string): Promise<string> {
    const [o] = await this.dataSource.query(`SELECT nome FROM orgaos WHERE id = $1`, [orgaoId]);
    return o?.nome || '';
  }

  /**
   * Relatório mensal de abastecimentos (pedido × liberado × abastecido), pelo mês
   * do pedido — o mesmo critério do painel e do arquivo do SIGA, para os totais
   * baterem. `paraOPosto`: só o que já abasteceu, e do contrato dele.
   */
  async relatorioAbastecimentos(orgaoId: string, mes?: string, paraOPosto?: { contratoIds: string[] | null }): Promise<RelatorioAbastecimentos> {
    const mesRef = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes || '')) ? String(mes) : mesAtualBrasil();
    const { inicio, fim } = intervaloDoMes(mesRef);
    const where: any = { orgao_id: orgaoId, data_requisicao: Between(inicio, fim) };
    if (paraOPosto) where.status = StatusRequisicaoFrota.ABASTECIDO;
    let lista = await this.requisicaoRepository.find({ where });
    if (paraOPosto?.contratoIds) lista = lista.filter((r) => !r.contrato_id || paraOPosto.contratoIds!.includes(r.contrato_id));
    return montarRelatorioAbastecimentos(mesRef, lista as any, !!paraOPosto);
  }

  async gerarDadosRelatorioSiga(orgaoId: string, mes: string) {
    const { inicio: dataInicio, fim: dataFim } = intervaloDoMes(mes);

    const contratoAtivo = await this.obterContratoAtivo(orgaoId);
    const requisicoes = await this.requisicaoRepository.find({
      where: {
        orgao_id: orgaoId,
        status: StatusRequisicaoFrota.ABASTECIDO,
        data_requisicao: Between(dataInicio, dataFim),
      },
      order: { veiculo_placa: 'ASC', data_abastecimento: 'ASC' },
    });

    // Agrupa por veículo (usa valor_total real das requisições para suportar múltiplos combustíveis)
    const porVeiculo: Record<string, {
      modelo: string; placa: string; chassi: string; renavam: string;
      tipo: string; litros: number; valor_total: number;
    }> = {};

    for (const r of requisicoes) {
      const placa = r.veiculo_placa;
      if (!porVeiculo[placa]) {
        porVeiculo[placa] = {
          modelo: r.veiculo_modelo || '',
          placa,
          chassi: r.veiculo_chassi || '',
          renavam: r.veiculo_renavam || '',
          tipo: r.tipo_combustivel,
          litros: 0,
          valor_total: 0,
        };
      }
      porVeiculo[placa].litros += Number(r.quantidade_abastecida || 0);
      porVeiculo[placa].valor_total += Number(r.valor_total || 0);
    }

    const linhas = Object.values(porVeiculo).map(v => {
      const valorCupom = v.litros > 0 ? v.valor_total / v.litros : 0;
      return {
        ...v,
        valor_cupom: valorCupom,
        acrescimo: 0,
        total_pagar: v.valor_total,
      };
    });

    const subtotal = linhas.reduce((s, l) => s + l.litros, 0);
    const totalValor = linhas.reduce((s, l) => s + l.valor_total, 0);

    return {
      mes,
      orgao_id: orgaoId,
      contrato: contratoAtivo,
      linhas,
      subtotal_litros: subtotal,
      subtotal_valor: totalValor,
      total_geral: totalValor,
    };
  }

  // ============================================================
  // RESUMO GERAL (dashboard principal)
  // ============================================================

  async obterResumo(orgaoId: string, mes?: string) {
    const veiculos = await this.veiculoRepository.count({ where: { orgao_id: orgaoId, ativo: true } });
    const lastDayOfMonth = (y: string, m: string) => {
      const d = new Date(parseInt(y, 10), parseInt(m, 10), 0);
      return String(d.getDate()).padStart(2, '0');
    };
    let filtroData: any = {};
    if (mes) {
      const [ano, m2] = mes.split('-');
      const lastDay = lastDayOfMonth(ano, m2);
      filtroData = { orgao_id: orgaoId, data: Between(`${ano}-${m2}-01`, `${ano}-${m2}-${lastDay}`) };
    } else {
      filtroData = { orgao_id: orgaoId };
    }
    const abastecimentos = await this.abastecimentoRepository.find({ where: filtroData });
    const manutencoes = await this.manutencaoRepository.find({ where: filtroData });

    const reqsAll = await this.requisicaoRepository.find({
      where: { orgao_id: orgaoId, status: StatusRequisicaoFrota.ABASTECIDO },
    });
    const reqsFiltered = mes
      ? reqsAll.filter((r) => {
          const dt = r.data_abastecimento
            ? new Date(r.data_abastecimento).toISOString().slice(0, 7)
            : (r.data_requisicao || '').slice(0, 7);
          return dt === mes;
        })
      : reqsAll;

    const totalLitrosReq = reqsFiltered.reduce((s, r) => s + Number(r.quantidade_abastecida ?? r.quantidade_autorizada ?? 0), 0);
    const totalValorReq = reqsFiltered.reduce((s, r) => s + Number(r.valor_total ?? 0), 0);

    const totalAbastecimentosValor = abastecimentos.reduce((s, a) => s + Number(a.valor_total), 0);
    const totalLitrosManual = abastecimentos.reduce((s, a) => s + Number(a.quantidade_litros), 0);
    const totalManutencoes = manutencoes.reduce((s, m) => s + Number(m.valor), 0);

    return {
      total_veiculos: veiculos,
      total_abastecimentos: abastecimentos.length + reqsFiltered.length,
      total_litros: totalLitrosManual + totalLitrosReq,
      valor_abastecimentos: totalAbastecimentosValor + totalValorReq,
      valor_manutencoes: totalManutencoes,
      valor_total: totalAbastecimentosValor + totalValorReq + totalManutencoes,
    };
  }
}
