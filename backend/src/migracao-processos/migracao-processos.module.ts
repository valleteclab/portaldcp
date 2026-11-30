import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { LicitacoesModule } from '../licitacoes/licitacoes.module';
import { FornecedoresModule } from '../fornecedores/fornecedores.module';
import { MigracaoProcessoImportado } from './migracao-processo.entity';
import { MigracaoProcessosController } from './migracao-processos.controller';
import { MigracaoProcessosService } from './migracao-processos.service';
import { PncpConsultaClient } from './pncp-consulta.client';

/** Migração de processos: importação em lote das contratações publicadas no PNCP. */
@Module({
  imports: [TypeOrmModule.forFeature([MigracaoProcessoImportado, Usuario]), LicitacoesModule, FornecedoresModule],
  controllers: [MigracaoProcessosController],
  providers: [MigracaoProcessosService, PncpConsultaClient],
})
export class MigracaoProcessosModule {}
