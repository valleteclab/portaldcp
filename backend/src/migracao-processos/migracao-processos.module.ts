import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { LicitacoesModule } from '../licitacoes/licitacoes.module';
import { FornecedoresModule } from '../fornecedores/fornecedores.module';
import { MigracaoProcessoImportado } from './migracao-processo.entity';
import { MigracaoProcessosController } from './migracao-processos.controller';
import { MigracaoProcessosService } from './migracao-processos.service';
import { PncpConsultaClient } from './pncp-consulta.client';
import { MigracaoContratoImportado } from './migracao-contrato.entity';
import { MigracaoContratosService } from './migracao-contratos.service';
import { MigracaoCr2Service } from './migracao-cr2.service';
import { MigracaoPortalController } from './migracao-portal.controller';
import { Cr2Client } from './cr2.client';
import { TermoAditivo } from '../contratos/entities/termo-aditivo.entity';
import { Contrato } from '../contratos/entities/contrato.entity';
import { ItemContrato } from '../almoxarifado/entities/item-contrato.entity';
import { ItemCronograma } from '../contratos/entities/item-cronograma.entity';
import { ContratosModule } from '../contratos/contratos.module';
import { ResultadoModule } from '../resultado/resultado.module';

/** Migração de processos: importação em lote das contratações publicadas no PNCP. */
@Module({
  imports: [TypeOrmModule.forFeature([MigracaoProcessoImportado, MigracaoContratoImportado, Usuario, Contrato, ItemContrato, ItemCronograma, TermoAditivo]), LicitacoesModule, FornecedoresModule, ContratosModule, ResultadoModule],
  controllers: [MigracaoProcessosController, MigracaoPortalController],
  providers: [MigracaoProcessosService, MigracaoContratosService, MigracaoCr2Service, PncpConsultaClient, Cr2Client],
})
export class MigracaoProcessosModule {}
