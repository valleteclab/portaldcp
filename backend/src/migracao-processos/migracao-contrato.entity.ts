import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Contrato trazido do PNCP pela Migração de processos (um por órgão e número de controle). */
@Entity('migracao_contratos_importados')
@Index(['orgao_id', 'numero_controle_pncp'], { unique: true })
export class MigracaoContratoImportado {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  orgao_id: string;

  @Column({ type: 'varchar', length: 60 })
  numero_controle_pncp: string;

  @Column({ type: 'varchar' })
  contrato_id: string;

  @Column({ type: 'varchar', length: 120 })
  numero_contrato: string;

  @Column({ type: 'varchar', nullable: true })
  licitacao_id: string | null;

  @Column({ type: 'jsonb', nullable: true })
  resumo: Record<string, any> | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  importado_por: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  importado_em: Date;
}
