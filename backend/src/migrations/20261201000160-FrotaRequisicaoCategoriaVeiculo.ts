import { MigrationInterface, QueryRunner } from 'typeorm';

/** Requisição de combustível: veículo da frota (cadastrado) ou avulso (de fora do cadastro). */
export class FrotaRequisicaoCategoriaVeiculo1764600016000 implements MigrationInterface {
  name = 'FrotaRequisicaoCategoriaVeiculo1764600016000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "frota_requisicoes_abastecimento" ADD COLUMN IF NOT EXISTS "veiculo_categoria" character varying(10)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "frota_requisicoes_abastecimento" DROP COLUMN IF EXISTS "veiculo_categoria"`);
  }
}
