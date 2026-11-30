import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, In, Not } from 'typeorm';
import { Contrato, ModalidadeExecucao } from './entities/contrato.entity';
import { ItemCronograma } from './entities/item-cronograma.entity';
import { EtapaCronograma } from './entities/etapa-cronograma.entity';
import { ItemMedicaoItem } from './entities/item-medicao-item.entity';
import { HistoricoContrato, TipoAcaoContrato } from './entities/historico-contrato.entity';
import { ItemContrato } from '../almoxarifado/entities/item-contrato.entity';
import { ItemRequisicao } from '../almoxarifado/entities/item-requisicao.entity';
import { Requisicao, StatusRequisicao, TipoRequisicao } from '../almoxarifado/entities/requisicao.entity';
import { RequisicaoItemOS } from '../almoxarifado/entities/requisicao-item-os.entity';
import { OrdemFornecimento } from '../almoxarifado/entities/ordem-fornecimento.entity';
import { NotaFiscalFornecedor } from '../almoxarifado/entities/nota-fiscal-fornecedor.entity';
import { Recebimento } from '../almoxarifado/entities/recebimento.entity';
import { HistoricoRequisicao } from '../almoxarifado/entities/historico-requisicao.entity';
import {
  avaliarPassagemParaMedicao,
  AvaliacaoPassagem,
  ItemCandidato,
  ReservaDeRequisicao,
} from './itens-por-medicao.util';

/** Requisições que ainda seguram saldo no item do contrato. */
const STATUS_SEM_RESERVA = [StatusRequisicao.CANCELADA, StatusRequisicao.NEGADA, StatusRequisicao.ATENDIDA];

const arred2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Itens pagos por medição em contrato por item e quantidade (ver
 * itens-por-medicao.util). Passa itens de serviço da lista de itens do
 * contrato para o cronograma e, junto, as ordens de serviço já emitidas para
 * eles — o documento continua valendo, a nota passa a ir pela medição.
 */
@Injectable()
export class ItensPorMedicaoService {
  private readonly logger = new Logger(ItensPorMedicaoService.name);

  constructor(private readonly dataSource: DataSource) {}

  /** Contrato por item e quantidade com algum item pago por medição. */
  static async contratoTemItensPorMedicao(manager: EntityManager, contratoId: string): Promise<boolean> {
    const linhas = await manager.query(
      'SELECT 1 FROM itens_contrato WHERE contrato_id = $1 AND pagamento_por_medicao = true LIMIT 1',
      [contratoId],
    );
    return linhas.length > 0;
  }

  async previa(contratoId: string, orgaoId: string, itemIds: string[]): Promise<AvaliacaoPassagem> {
    const manager = this.dataSource.manager;
    const contrato = await this.carregarContrato(manager, contratoId, orgaoId);
    const { avaliacao } = await this.avaliar(manager, contrato, itemIds, false);
    return avaliacao;
  }

  async aplicar(
    contratoId: string,
    orgaoId: string,
    itemIds: string[],
    usuario: { id: string; nome: string },
  ): Promise<{ itens: number; ordens: string[] }> {
    return this.dataSource.transaction(async (manager) => {
      const contrato = await this.carregarContrato(manager, contratoId, orgaoId);
      const { avaliacao, itens, reservas } = await this.avaliar(manager, contrato, itemIds, true);
      if (!avaliacao.pode) {
        const motivos = [
          ...avaliacao.ordens.map((o) => o.motivo),
          ...avaliacao.itens.map((i) => i.motivo),
        ].filter(Boolean);
        throw new BadRequestException(motivos.join(' '));
      }

      const etapas = await manager.getRepository(EtapaCronograma).count({ where: { contrato_id: contratoId } });
      if (etapas > 0) {
        throw new BadRequestException('O contrato tem etapas no cronograma; itens por medição usam itens, não etapas.');
      }

      const repoCronograma = manager.getRepository(ItemCronograma);
      const existentes = await repoCronograma.find({ where: { contrato_id: contratoId } });
      const valorGlobal = Number(contrato.valor_global) || Number(contrato.valor_inicial) || 0;
      const somaExistente = existentes.reduce((s, i) => s + Number(i.valor_total || 0), 0);
      const somaNovos = itens.reduce((s, i) => s + this.valorTotalItem(i), 0);
      if (valorGlobal > 0 && somaExistente + somaNovos > valorGlobal + 0.01) {
        throw new BadRequestException(
          `O cronograma passaria de R$ ${arred2(somaExistente + somaNovos).toFixed(2)}, acima do valor do contrato (R$ ${valorGlobal.toFixed(2)}).`,
        );
      }
      const numerosUsados = new Set(existentes.map((i) => Number(i.numero_item)));
      let proximo = existentes.length ? Math.max(...numerosUsados) + 1 : 1;

      // 1. Espelho de cada item no cronograma
      const cronogramaPorItem = new Map<string, ItemCronograma>();
      for (const item of [...itens].sort((a, b) => a.numero_item - b.numero_item)) {
        let numero = Number(item.numero_item);
        if (numerosUsados.has(numero)) numero = proximo++;
        numerosUsados.add(numero);
        const total = this.valorTotalItem(item);
        const criado = await repoCronograma.save(
          repoCronograma.create({
            contrato_id: contratoId,
            numero_item: numero,
            lote_numero: item.lote_numero ?? null,
            lote_descricao: item.lote_descricao ?? null,
            descricao: item.descricao,
            unidade_medida: 'SERVICO',
            quantidade: Number(item.quantidade_contratada),
            valor_unitario: Number(item.valor_unitario),
            quantidade_meses: null,
            numero_execucoes: null,
            valor_mensal: total,
            valor_total: total,
            item_contrato_id: item.id,
          } as Partial<ItemCronograma>),
        );
        cronogramaPorItem.set(item.id, criado);
      }

      // 2. Ordens já emitidas passam junto: a reserva sai da lista de itens
      //    uma vez só e a requisição vira a OS da medição.
      const reservadoPorItem = new Map<string, number>();
      const ordensPassadas: string[] = [];
      for (const reserva of reservas) {
        for (const i of reserva.itens) {
          reservadoPorItem.set(i.item_contrato_id, (reservadoPorItem.get(i.item_contrato_id) || 0) + Number(i.quantidade));
        }
        await manager.getRepository(Requisicao).update(reserva.requisicao_id, {
          tipo: TipoRequisicao.ORDEM_SERVICO,
          modo_os: 'ORDEM_GLOBAL',
          saldo_reservado: false,
          ordem_origem_numero: reserva.ordem!.numero,
        } as Partial<Requisicao>);
        const repoItemOs = manager.getRepository(RequisicaoItemOS);
        for (const i of reserva.itens) {
          await repoItemOs.save(
            repoItemOs.create({
              requisicao_id: reserva.requisicao_id,
              item_cronograma_id: cronogramaPorItem.get(i.item_contrato_id)!.id,
              quantidade_solicitada: Number(i.quantidade),
            }),
          );
        }
        await manager.getRepository(OrdemFornecimento).update(reserva.ordem!.id, {
          passada_para_medicao_em: new Date(),
        } as Partial<OrdemFornecimento>);
        await manager.getRepository(HistoricoRequisicao).save({
          requisicao_id: reserva.requisicao_id,
          tipo_acao: 'PASSADA_PARA_MEDICAO',
          descricao: `Ordem ${reserva.ordem!.numero} passada para medição: a nota fiscal vai pela medição`,
          detalhes: `Itens ${reserva.itens.length}; documento, assinatura e data da ordem mantidos.`,
          usuario_id: usuario.id,
          usuario_nome: usuario.nome,
          data_evento: new Date(),
        });
        ordensPassadas.push(reserva.ordem!.numero);
      }

      // 3. Itens do contrato: marcados e sem reserva (o saldo agora é do cronograma)
      const repoItem = manager.getRepository(ItemContrato);
      for (const item of itens) {
        const empenhada = Math.max(0, Number(item.quantidade_empenhada) - (reservadoPorItem.get(item.id) || 0));
        await repoItem.update(item.id, {
          pagamento_por_medicao: true,
          quantidade_empenhada: empenhada,
          saldo_disponivel: Number(item.quantidade_contratada) - empenhada - Number(item.quantidade_entregue || 0),
        });
      }

      // 4. Boletim por quantidade (instalação não anda com o calendário)
      await manager.getRepository(Contrato).update(contratoId, { boletim_por_quantidade: true } as Partial<Contrato>);

      const numeros = itens.map((i) => i.numero_item).sort((a, b) => a - b).join(', ');
      await manager.getRepository(HistoricoContrato).save({
        contrato_id: contratoId,
        tipo_acao: TipoAcaoContrato.ITEM_ALTERADO,
        descricao:
          `Itens ${numeros} passaram a ser pagos por medição` +
          (ordensPassadas.length ? ` (ordens passadas para medição: ${ordensPassadas.join(', ')})` : ''),
        usuario_id: usuario.id,
        usuario_nome: usuario.nome,
      });
      this.logger.log(
        `[itens-por-medicao] Contrato ${contrato.numero_contrato}: itens ${numeros}; ordens ${ordensPassadas.join(', ') || '-'} (por ${usuario.nome})`,
      );
      return { itens: itens.length, ordens: ordensPassadas };
    });
  }

  /** Volta o item para ordem de fornecimento — só se nada foi feito com ele no cronograma. */
  async reverter(
    contratoId: string,
    orgaoId: string,
    itemContratoId: string,
    usuario: { id: string; nome: string },
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await this.carregarContrato(manager, contratoId, orgaoId);
      const item = await manager.getRepository(ItemContrato).findOne({
        where: { id: itemContratoId, contrato_id: contratoId },
      });
      if (!item) throw new NotFoundException('Item não encontrado neste contrato');
      if (!item.pagamento_por_medicao) throw new BadRequestException('O item já é pago por ordem de fornecimento.');

      const espelho = await manager.getRepository(ItemCronograma).findOne({
        where: { contrato_id: contratoId, item_contrato_id: itemContratoId },
      });
      if (espelho) {
        const emOs = await manager.getRepository(RequisicaoItemOS).count({ where: { item_cronograma_id: espelho.id } });
        const medido = await manager.getRepository(ItemMedicaoItem).count({ where: { item_cronograma_id: espelho.id } });
        if (emOs > 0 || medido > 0 || Number(espelho.quantidade_medida || 0) > 0) {
          throw new BadRequestException(
            `O item ${item.numero_item} já está em ordem de serviço ou medição e não pode voltar para ordem de fornecimento.`,
          );
        }
        await manager.getRepository(ItemCronograma).delete(espelho.id);
      }
      await manager.getRepository(ItemContrato).update(item.id, { pagamento_por_medicao: false });
      await manager.getRepository(HistoricoContrato).save({
        contrato_id: contratoId,
        tipo_acao: TipoAcaoContrato.ITEM_ALTERADO,
        descricao: `Item ${item.numero_item} voltou a ser pago por ordem de fornecimento`,
        usuario_id: usuario.id,
        usuario_nome: usuario.nome,
      });
    });
  }

  // ──────────────────────────────────────────────────────────────────────────

  private async carregarContrato(manager: EntityManager, contratoId: string, orgaoId: string): Promise<Contrato> {
    const contrato = await manager.getRepository(Contrato).findOne({ where: { id: contratoId } });
    if (!contrato) throw new NotFoundException('Contrato não encontrado');
    if (contrato.orgao_id !== orgaoId) throw new ForbiddenException('Contrato de outro órgão');
    if (contrato.modalidade_execucao !== ModalidadeExecucao.ITEM_QUANTIDADE) {
      throw new BadRequestException('Só contrato por item e quantidade tem itens pagos por medição.');
    }
    return contrato;
  }

  private valorTotalItem(item: ItemContrato): number {
    const total = Number(item.valor_total);
    return total > 0 ? arred2(total) : arred2(Number(item.quantidade_contratada) * Number(item.valor_unitario));
  }

  private async avaliar(
    manager: EntityManager,
    contrato: Contrato,
    itemIds: string[],
    travar: boolean,
  ): Promise<{ avaliacao: AvaliacaoPassagem; itens: ItemContrato[]; reservas: ReservaDeRequisicao[] }> {
    const ids = Array.from(new Set((itemIds || []).filter(Boolean)));
    if (ids.length === 0) throw new BadRequestException('Selecione ao menos um item.');

    const qb = manager
      .getRepository(ItemContrato)
      .createQueryBuilder('i')
      .where('i.contrato_id = :contratoId', { contratoId: contrato.id })
      .andWhere('i.id IN (:...ids)', { ids });
    if (travar) qb.setLock('pessimistic_write');
    const itens = await qb.getMany();
    if (itens.length !== ids.length) throw new BadRequestException('Algum item não pertence a este contrato.');

    // Requisições que ainda reservam saldo destes itens
    const linhas = await manager.getRepository(ItemRequisicao).find({
      where: { item_contrato_id: In(ids) },
      select: ['requisicao_id'],
    });
    const requisicaoIds = Array.from(new Set(linhas.map((l) => l.requisicao_id)));
    const requisicoes = requisicaoIds.length
      ? await manager.getRepository(Requisicao).find({
          where: {
            id: In(requisicaoIds),
            contrato_id: contrato.id,
            saldo_reservado: true,
            status: Not(In(STATUS_SEM_RESERVA)),
          },
        })
      : [];

    const reservas: ReservaDeRequisicao[] = [];
    for (const req of requisicoes) {
      const itensReq = await manager.getRepository(ItemRequisicao).find({ where: { requisicao_id: req.id } });
      const ordem = await manager.getRepository(OrdemFornecimento).findOne({
        where: { requisicao_id: req.id, status: Not('CANCELADA' as any) },
        order: { created_at: 'DESC' } as any,
      });
      let temNota = false;
      let temRecebimento = false;
      if (ordem) {
        temNota = (await manager.getRepository(NotaFiscalFornecedor).count({ where: { ordem_fornecimento_id: ordem.id } })) > 0;
        temRecebimento = (await manager.getRepository(Recebimento).count({ where: { ordem_fornecimento_id: ordem.id } })) > 0;
      }
      reservas.push({
        requisicao_id: req.id,
        requisicao_numero: req.numero,
        requisicao_status: req.status,
        itens: itensReq
          .filter((i) => i.item_contrato_id)
          .map((i) => ({
            item_contrato_id: i.item_contrato_id,
            quantidade: Number(i.quantidade_autorizada ?? i.quantidade_solicitada ?? 0),
          })),
        ordem: ordem
          ? {
              id: ordem.id,
              numero: ordem.numero,
              status: ordem.status,
              data_emissao: ordem.data_emissao
                ? ordem.data_emissao instanceof Date
                  ? ordem.data_emissao.toISOString().slice(0, 10)
                  : String(ordem.data_emissao).slice(0, 10)
                : null,
              valor_total: Number(ordem.valor_total || 0),
              tem_nota_fiscal: temNota,
              tem_recebimento: temRecebimento,
            }
          : null,
      });
    }

    const candidatos: ItemCandidato[] = itens.map((i) => ({
      id: i.id,
      numero_item: Number(i.numero_item),
      descricao: i.descricao,
      unidade_medida: String(i.unidade_medida),
      quantidade_contratada: Number(i.quantidade_contratada),
      quantidade_empenhada: Number(i.quantidade_empenhada || 0),
      quantidade_entregue: Number(i.quantidade_entregue || 0),
      pagamento_por_medicao: !!i.pagamento_por_medicao,
    }));
    return { avaliacao: avaliarPassagemParaMedicao(candidatos, reservas), itens, reservas };
  }
}
