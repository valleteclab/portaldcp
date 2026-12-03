import { MigrationInterface, QueryRunner } from 'typeorm';

/** Secretarias: setor ligado à secretaria (unidade do órgão); contrato com secretaria dona, quem atende e limites. */
export class SecretariasDoContrato1764700017000 implements MigrationInterface {
  name = 'SecretariasDoContrato1764700017000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "setores" ADD COLUMN IF NOT EXISTS "unidade_id" uuid`);
    await queryRunner.query(`ALTER TABLE "contratos" ADD COLUMN IF NOT EXISTS "unidade_id" uuid`);
    await queryRunner.query(`ALTER TABLE "contratos" ADD COLUMN IF NOT EXISTS "atende_todas" boolean NOT NULL DEFAULT true`);
    await queryRunner.query(`ALTER TABLE "contratos" ADD COLUMN IF NOT EXISTS "secretarias_atendidas" jsonb`);
    await queryRunner.query(`ALTER TABLE "contratos" ADD COLUMN IF NOT EXISTS "secretarias_itens" jsonb`);
    await queryRunner.query(`ALTER TABLE "requisicoes" ADD COLUMN IF NOT EXISTS "unidade_id" uuid`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "requisicoes" DROP COLUMN IF EXISTS "unidade_id"`);
    await queryRunner.query(`ALTER TABLE "contratos" DROP COLUMN IF EXISTS "secretarias_itens"`);
    await queryRunner.query(`ALTER TABLE "contratos" DROP COLUMN IF EXISTS "secretarias_atendidas"`);
    await queryRunner.query(`ALTER TABLE "contratos" DROP COLUMN IF EXISTS "atende_todas"`);
    await queryRunner.query(`ALTER TABLE "contratos" DROP COLUMN IF EXISTS "unidade_id"`);
    await queryRunner.query(`ALTER TABLE "setores" DROP COLUMN IF EXISTS "unidade_id"`);
  }
}
