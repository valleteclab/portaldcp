import { MigrationInterface, QueryRunner } from 'typeorm';

/** Frota: secretaria no acesso do solicitante e no pedido de combustível (vários contratos por secretaria). */
export class FrotaSecretarias1764800018000 implements MigrationInterface {
  name = 'FrotaSecretarias1764800018000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "frota_credenciais" ADD COLUMN IF NOT EXISTS "unidade_id" uuid`);
    await queryRunner.query(`ALTER TABLE "frota_requisicoes_abastecimento" ADD COLUMN IF NOT EXISTS "unidade_id" uuid`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "frota_requisicoes_abastecimento" DROP COLUMN IF EXISTS "unidade_id"`);
    await queryRunner.query(`ALTER TABLE "frota_credenciais" DROP COLUMN IF EXISTS "unidade_id"`);
  }
}
