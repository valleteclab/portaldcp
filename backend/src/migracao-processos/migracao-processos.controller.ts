/**
 * Migração de processos: importar em lote, do PNCP, as contratações que o órgão
 * já publicou. Só usuários do órgão, e só com o módulo contratado.
 */
import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RequireModule } from '../auth/require-module.decorator';
import { AtorAtual, SomenteOrgao } from '../auth/acesso/acesso.decorators';
import type { Ator } from '../auth/acesso/ator';
import { ModuloSistema } from '../orgaos/enums/modulos.enum';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { MigracaoProcessosService } from './migracao-processos.service';
import { MigracaoContratosService } from './migracao-contratos.service';

@Controller('migracao-processos')
@RequireModule(ModuloSistema.MIGRACAO_PROCESSOS)
@SomenteOrgao()
export class MigracaoProcessosController {
  constructor(
    private readonly servico: MigracaoProcessosService,
    private readonly contratos: MigracaoContratosService,
    @InjectRepository(Usuario) private readonly usuarios: Repository<Usuario>,
  ) {}

  private orgao(ator: Ator): string {
    if (!ator?.orgaoId) throw new ForbiddenException('Não foi possível identificar o órgão do usuário');
    return ator.orgaoId;
  }

  @Get('opcoes')
  async opcoes(@AtorAtual() ator: Ator) {
    return { ...this.servico.opcoes(), orgao: await this.servico.cnpjDoOrgao(this.orgao(ator)) };
  }

  @Get('historico')
  historico(@AtorAtual() ator: Ator) {
    return this.servico.historico(this.orgao(ator));
  }

  @Post('buscas')
  iniciarBusca(@AtorAtual() ator: Ator, @Body() corpo: { cnpj?: string; ano?: number; modalidades?: number[] }) {
    return this.servico.iniciarBusca(this.orgao(ator), corpo ?? {});
  }

  @Get('buscas/:id')
  busca(@Param('id', ParseUUIDPipe) id: string, @AtorAtual() ator: Ator) {
    return this.servico.busca(id, this.orgao(ator));
  }

  @Post('importacoes')
  async iniciarImportacao(@AtorAtual() ator: Ator, @Body() corpo: { numeros_controle?: string[]; confirmados?: string[] }) {
    const orgaoId = this.orgao(ator);
    const u = ator.usuarioId ? await this.usuarios.findOne({ where: { id: ator.usuarioId } }) : null;
    return this.servico.iniciarImportacao(ator, orgaoId, u?.nome || 'Conta do órgão', corpo?.numeros_controle, corpo?.confirmados);
  }

  @Get('importacoes/:id')
  importacao(@Param('id', ParseUUIDPipe) id: string, @AtorAtual() ator: Ator) {
    return this.servico.importacao(id, this.orgao(ator));
  }

  // ── Contratos ───────────────────────────────────────────────────────

  @Get('contratos/historico')
  historicoContratos(@AtorAtual() ator: Ator) {
    return this.contratos.historico(this.orgao(ator));
  }

  @Post('contratos/buscas')
  iniciarBuscaContratos(@AtorAtual() ator: Ator, @Body() corpo: { cnpj?: string; ano?: number }) {
    return this.contratos.iniciarBusca(this.orgao(ator), corpo ?? {});
  }

  @Get('contratos/buscas/:id')
  buscaContratos(@Param('id', ParseUUIDPipe) id: string, @AtorAtual() ator: Ator) {
    return this.contratos.busca(id, this.orgao(ator));
  }

  @Post('contratos/importacoes')
  async iniciarImportacaoContratos(@AtorAtual() ator: Ator, @Body() corpo: { numeros_controle?: string[]; confirmados?: string[] }) {
    const orgaoId = this.orgao(ator);
    const u = ator.usuarioId ? await this.usuarios.findOne({ where: { id: ator.usuarioId } }) : null;
    return this.contratos.iniciarImportacao(ator, orgaoId, u?.nome || 'Conta do órgão', corpo?.numeros_controle, corpo?.confirmados);
  }

  @Get('contratos/importacoes/:id')
  importacaoContratos(@Param('id', ParseUUIDPipe) id: string, @AtorAtual() ator: Ator) {
    return this.contratos.importacao(id, this.orgao(ator));
  }

  /** Reconfere com o PNCP o que o órgão já importou (fase dos processos divulgados e valor dos contratos). */
  @Post('reconferencia')
  reconferir(@AtorAtual() ator: Ator) {
    return this.contratos.iniciarReconferencia(this.orgao(ator));
  }

  @Get('reconferencia')
  reconferencia(@AtorAtual() ator: Ator) {
    return this.contratos.estadoReconferencia(this.orgao(ator));
  }
}
