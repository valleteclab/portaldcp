import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';

/**
 * Registro de cada contratação trazida do PNCP: de onde veio, em que processo
 * virou e o que ficou de fora. Impede importar a mesma contratação duas vezes
 * no mesmo órgão.
 */
@Entity('migracao_processos_importados')
@Unique('uq_migracao_processo_orgao_controle', ['orgao_id', 'numero_controle_pncp'])
export class MigracaoProcessoImportado {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  orgao_id: string;

  @Column({ type: 'varchar', length: 60 })
  numero_controle_pncp: string;

  @Column({ type: 'uuid' })
  licitacao_id: string;

  @Column({ type: 'varchar', length: 80 })
  numero_processo: string;

  /** O que entrou: itens, vencedores, documentos, avisos (para a tela e para auditoria). */
  @Column({ type: 'jsonb', nullable: true })
  resumo: Record<string, any> | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  importado_por: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  importado_em: Date;
}
