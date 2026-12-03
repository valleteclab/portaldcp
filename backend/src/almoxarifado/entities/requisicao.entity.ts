/**
 * ============================================================================
 * ENTIDADE: REQUISIÇÃO INTERNA
 * ============================================================================
 * 
 * Representa uma solicitação de materiais/serviços de um setor interno.
 * 
 * Fluxo de Status:
 * RASCUNHO → AGUARDANDO_AUTORIZACAO → AUTORIZADA → ORDEM_GERADA → ATENDIDA
 *                                   ↘ NEGADA
 *                                   ↘ CANCELADA
 * 
 * Controle de Saldo:
 * - Ao AUTORIZAR: Reserva saldo do contrato (quantidade_empenhada += quantidade)
 * - Ao NEGAR/CANCELAR: Libera saldo (quantidade_empenhada -= quantidade)
 * - Ao RECEBER: Baixa definitiva (quantidade_entregue += quantidade, empenhada -= quantidade)
 * 
 * ============================================================================
 */

import { 
  Entity, 
  PrimaryGeneratedColumn, 
  Column, 
  CreateDateColumn, 
  UpdateDateColumn, 
  ManyToOne, 
  JoinColumn,
  OneToMany 
} from 'typeorm';
import { Orgao } from '../../orgaos/entities/orgao.entity';
import { Contrato } from '../../contratos/entities/contrato.entity';
import { ItemRequisicao } from './item-requisicao.entity';
import { RequisicaoItemOS } from './requisicao-item-os.entity';
import { RequisicaoEtapaOS } from './requisicao-etapa-os.entity';

export enum StatusRequisicao {
  RASCUNHO = 'RASCUNHO',                           // Ainda não enviada para aprovação
  AGUARDANDO_AUTORIZACAO = 'AGUARDANDO_AUTORIZACAO', // Aguardando aprovação do gestor
  AUTORIZADA = 'AUTORIZADA',                        // Aprovada - saldo reservado
  NEGADA = 'NEGADA',                                // Negada - saldo liberado (se tinha reserva)
  DEVOLVIDA = 'DEVOLVIDA',                          // Devolvida para revisão pelo solicitante
  CANCELADA = 'CANCELADA',                          // Cancelada pelo solicitante
  ORDEM_GERADA = 'ORDEM_GERADA',                    // Ordem de fornecimento gerada
  ATENDIDA_PARCIAL = 'ATENDIDA_PARCIAL',            // Parcialmente recebida
  ATENDIDA = 'ATENDIDA',                            // Totalmente recebida
}

export enum PrioridadeRequisicao {
  BAIXA = 'BAIXA',
  NORMAL = 'NORMAL',
  ALTA = 'ALTA',
  URGENTE = 'URGENTE',
}

export enum TipoRequisicao {
  MATERIAL = 'MATERIAL',           // Requisição de materiais de consumo
  SERVICO = 'SERVICO',             // Requisição de serviços
  PERMANENTE = 'PERMANENTE',       // Requisição de bens permanentes
  ORDEM_SERVICO = 'ORDEM_SERVICO', // Ordem de Serviço (contratos de medição/obras)
}

@Entity('requisicoes')
export class Requisicao {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // ============================================================================
  // RELACIONAMENTOS
  // ============================================================================

  @ManyToOne(() => Orgao)
  @JoinColumn({ name: 'orgao_id' })
  orgao: Orgao;

  @Column()
  orgao_id: string;

  /**
   * Contrato vinculado (obrigatório para requisições que consomem contrato)
   * Se não tiver contrato, é requisição de estoque existente
   */
  @ManyToOne(() => Contrato, { nullable: true })
  @JoinColumn({ name: 'contrato_id' })
  contrato: Contrato;

  @Column({ type: 'varchar', nullable: true })
  contrato_id: string | null;

  /**
   * Itens da requisição
   */
  @OneToMany(() => ItemRequisicao, item => item.requisicao, { cascade: true })
  itens: ItemRequisicao[];

  /** Itens da OS (ItemCronograma) quando modo_os = ORDEM_GLOBAL ou ORDEM_DEMANDA */
  @OneToMany(() => RequisicaoItemOS, rio => rio.requisicao, { cascade: true })
  itensOS: RequisicaoItemOS[];

  /** Etapas da OS (EtapaCronograma) quando modo_os = ORDEM_DEMANDA e contrato usa etapas */
  @OneToMany(() => RequisicaoEtapaOS, reo => reo.requisicao, { cascade: true })
  etapasOS: RequisicaoEtapaOS[];

  // ============================================================================
  // IDENTIFICAÇÃO
  // ============================================================================

  @Column()
  numero: string; // Ex: "REQ-001/2026"

  @Column({ type: 'int' })
  ano: number;

  @Column({ type: 'int' })
  sequencial: number;

  @Column({
    type: 'enum',
    enum: TipoRequisicao,
    default: TipoRequisicao.MATERIAL
  })
  tipo: TipoRequisicao;

  // ============================================================================
  // SETOR SOLICITANTE
  // ============================================================================

  @Column()
  setor_solicitante: string; // Nome do setor

  @Column({ type: 'varchar', nullable: true })
  codigo_setor: string | null; // Código do centro de custo

  /** Secretaria (unidade do órgão) do pedido: é contra ela que o contrato confere quem atende e o limite. */
  @Column({ type: 'uuid', nullable: true })
  unidade_id: string | null;

  @Column({ type: 'varchar', nullable: true })
  local_entrega: string | null; // Onde entregar os materiais

  // ============================================================================
  // SOLICITAÇÃO
  // ============================================================================

  @Column({ type: 'text' })
  justificativa: string;

  @Column({
    type: 'enum',
    enum: PrioridadeRequisicao,
    default: PrioridadeRequisicao.NORMAL
  })
  prioridade: PrioridadeRequisicao;

  @Column({ type: 'date', nullable: true })
  data_necessidade: Date | null; // Data em que precisa do material

  // ============================================================================
  // SOLICITANTE
  // ============================================================================

  @Column()
  usuario_solicitante_id: string;

  @Column()
  usuario_solicitante_nome: string;

  @Column({ type: 'varchar', nullable: true })
  usuario_solicitante_email: string | null;

  @Column({ type: 'timestamp' })
  data_solicitacao: Date;

  // ============================================================================
  // AUTORIZAÇÃO
  // ============================================================================

  @Column({
    type: 'enum',
    enum: StatusRequisicao,
    default: StatusRequisicao.RASCUNHO
  })
  status: StatusRequisicao;

  @Column({ type: 'varchar', nullable: true })
  usuario_autorizador_id: string | null;

  @Column({ type: 'varchar', nullable: true })
  usuario_autorizador_nome: string | null;

  @Column({ type: 'timestamp', nullable: true })
  data_autorizacao: Date | null;

  @Column({ type: 'text', nullable: true })
  observacao_autorizador: string | null; // Justificativa em caso de negativa

  @Column({ 
    type: 'enum', 
    enum: StatusRequisicao, 
    nullable: true 
  })
  status_anterior_cancelamento: StatusRequisicao | null; // Status antes de ser cancelada (para reativação)

  // ============================================================================
  // VALORES (calculados a partir dos itens)
  // ============================================================================

  @Column({ type: 'decimal', precision: 15, scale: 2, default: 0 })
  valor_total_estimado: number;

  // ============================================================================
  // RASTREAMENTO
  // ============================================================================

  /**
   * Indica se os saldos já foram reservados no contrato
   * True quando status mudou para AUTORIZADA
   * Usado para evitar dupla reserva/liberação
   */
  @Column({ default: false })
  saldo_reservado: boolean;

  @Column({ type: 'varchar', nullable: true })
  ordem_fornecimento_id: string | null; // FK para OrdemFornecimento quando gerada

  // ============================================================================
  // OBSERVAÇÕES
  // ============================================================================

  @Column({ type: 'text', nullable: true })
  observacoes: string | null;

  // ============================================================================
  // CAMPOS ESPECÍFICOS DE ORDEM DE SERVIÇO (tipo = ORDEM_SERVICO)
  // ============================================================================

  @Column({ type: 'varchar', length: 20, nullable: true })
  modo_os: string | null; // ORDEM_GLOBAL | ORDEM_DEMANDA (quando usa ItemCronograma)

  /**
   * Número da ordem emitida que esta OS passou a representar na medição
   * (ex.: "OS-0060/2026"); é o número que o fornecedor tem no documento.
   */
  @Column({ type: 'varchar', length: 30, nullable: true })
  ordem_origem_numero: string | null;

  @Column({ type: 'text', nullable: true })
  descricao_os: string | null; // Objeto/descrição da OS

  @Column({ type: 'text', nullable: true })
  local_execucao: string | null; // Local da obra/serviço

  @Column({ type: 'date', nullable: true })
  data_inicio_prevista: Date | null;

  @Column({ type: 'date', nullable: true })
  data_fim_prevista: Date | null;

  @Column({ type: 'int', nullable: true })
  prazo_execucao_dias: number | null;

  @Column({ type: 'varchar', nullable: true })
  responsavel_tecnico: string | null; // Engenheiro/responsável do fornecedor

  @Column({ type: 'varchar', nullable: true })
  fiscal_contrato_id: string | null;

  @Column({ type: 'varchar', nullable: true })
  fiscal_contrato_nome: string | null;

  /** Números dos empenhos vinculados (Portal Fator Transparência) — JSON array de strings */
  @Column({ type: 'text', nullable: true })
  numeros_empenhos: string | null;

  /** Pré-OS de publicidade que originou esta OS (aprovação prévia do fornecedor) */
  @Column({ type: 'uuid', nullable: true })
  pre_os_id: string | null;

  // ============================================================================
  // ASSINATURA DIGITAL
  // ============================================================================

  @Column({ type: 'varchar', length: 23, nullable: true })
  codigo_validacao: string | null;

  @Column({ type: 'text', nullable: true })
  pdf_assinado_url: string | null;

  @Column({ type: 'boolean', default: false })
  enviado_ao_fornecedor: boolean;

  @Column({ type: 'timestamp', nullable: true })
  data_envio_fornecedor: Date | null;

  /**
   * Quando a OS foi marcada como "atendida fora do sistema" (paga sem medição).
   * Serve de marcador para o cálculo de saldo por CICLO: em contrato com renovação
   * de ciclo o consumo é somado das medições APROVADAS do ciclo, então a OS paga por
   * fora precisa ser somada explicitamente — senão ela apenas deixa de ser
   * "comprometida" (status vira ATENDIDA) e o saldo é liberado em vez de consumido.
   */
  @Column({ type: 'timestamp', nullable: true })
  consumo_fora_sistema_em: Date | null;

  /**
   * OS de regularização em contrato por etapas: medições já aprovadas que ela
   * cobre. Não reserva saldo (o consumo já está nessas medições) e conta como
   * OS com medição para o selo "aguardando medição".
   */
  @Column({ type: 'jsonb', nullable: true, default: null })
  medicoes_regularizadas_ids: string[] | null;

  // ============================================================================
  // AUDITORIA
  // ============================================================================

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
