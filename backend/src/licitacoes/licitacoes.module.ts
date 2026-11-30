import { WorkflowModule } from '../workflow/workflow.module';
import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Licitacao } from './entities/licitacao.entity';
import { LicitacoesService } from './licitacoes.service';
import { LicitacoesController } from './licitacoes.controller';
import { FaseInternaExternaController } from '../fase-interna/externa/fase-interna-externa.controller';
import { FaseInternaExternaService } from '../fase-interna/externa/fase-interna-externa.service';
import { LicitacoesSchedulerService } from './licitacoes-scheduler.service';
import { ItemLicitacao } from '../itens/entities/item-licitacao.entity';
import { LoteLicitacao } from '../lotes/entities/lote-licitacao.entity';
import { Demanda } from '../demandas/entities/demanda.entity';
import { DispensaLance } from './entities/dispensa-lance.entity';
import { DispensaMensagem } from './entities/dispensa-mensagem.entity';
import { DisputaModule } from '../disputa/disputa.module';
import { ContratosModule } from '../contratos/contratos.module';
import { PncpModule } from '../pncp/pncp.module';
import { FaseInternaModule } from '../fase-interna/fase-interna.module';
import { NotificacoesModule } from '../notificacoes/notificacoes.module';
import { ProcessoPdfService } from './processo-pdf.service';
import { IntegracaoPlataformaLicitacao } from './entities/integracao-plataforma.entity';
import { BllIntegracaoService } from './bll-integracao.service';
import { BllIntegracaoController } from './bll-integracao.controller';
import { FornecedoresModule } from '../fornecedores/fornecedores.module';
import { TransicoesModule } from './transicoes/transicoes.module';
import { ResultadoModule } from '../resultado/resultado.module';
import { PortalFornecedorController } from './portal-fornecedor.controller';
import { PortalFornecedorService } from './portal-fornecedor.service';
import { MigracaoLegadoE9BootService } from './migracao-legado-e9-boot.service';
import { MigracaoFundamentoLegalBootService } from './migracao-fundamento-legal-boot.service';

import { DfdModule } from '../demandas/dfd/dfd.module';
import { NumeroProcessoModule } from '../numero-processo/numero-processo.module';
import { ProcessoModule } from '../processo/processo.module';
import { LimpezaMotorAntigoBootService } from './limpeza-motor-antigo-boot.service';
import { ExclusaoItemDispensa, HabilitacaoDispensa, NegociacaoDispensa } from './dispensa/pos-julgamento.entities';
import { DispensaPosJulgamentoService } from './dispensa/pos-julgamento.service';
import { DispensaPosJulgamentoController } from './dispensa/pos-julgamento.controller';
import { AreaTrabalhoController } from './area-trabalho/area-trabalho.controller';
import { AreaTrabalhoService } from './area-trabalho/area-trabalho.service';

@Module({
  imports: [
    // DispensaLance/DispensaMensagem: @deprecated — só para o synchronize manter as tabelas legadas (migração E2; ninguém escreve)
    TypeOrmModule.forFeature([Licitacao, ItemLicitacao, LoteLicitacao, Demanda, DispensaLance, DispensaMensagem, IntegracaoPlataformaLicitacao, ExclusaoItemDispensa, HabilitacaoDispensa, NegociacaoDispensa]),
    forwardRef(() => ContratosModule),
    PncpModule,
    FaseInternaModule,
    NotificacoesModule,
    FornecedoresModule,
    TransicoesModule,
    // Sala da dispensa (janela de lances, chat, tempo real) = motor único (E2 item 7)
    DisputaModule,
    // Resultado único (E6): julgamento da dispensa e resultado externo gravam por ele
    ResultadoModule,
    // DFD consolidado (unidade de planejamento): o processo nasce do DFD
    DfdModule,
    // Gerador único do nº do processo administrativo (por órgão/ano)
    NumeroProcessoModule,
    WorkflowModule,
    ProcessoModule,
  ],
  // FaseInternaExternaController: entrada "fase interna feita fora" (cria o processo pelo LicitacoesService)
  controllers: [LicitacoesController, BllIntegracaoController, PortalFornecedorController, FaseInternaExternaController, DispensaPosJulgamentoController, AreaTrabalhoController],
  providers: [AreaTrabalhoService, LicitacoesService, LicitacoesSchedulerService, ProcessoPdfService, BllIntegracaoService, PortalFornecedorService, MigracaoLegadoE9BootService, MigracaoFundamentoLegalBootService, FaseInternaExternaService, LimpezaMotorAntigoBootService, DispensaPosJulgamentoService],
  // FaseInternaExternaService: a Migração de processos cria o processo pela mesma entrada "fase interna feita fora"
  exports: [TypeOrmModule, LicitacoesService, LicitacoesSchedulerService, TransicoesModule, FaseInternaExternaService],
})
export class LicitacoesModule {}
