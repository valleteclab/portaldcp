/**
 * Migração pelo portal da transparência (CR2). Módulo PRÓPRIO, desligado por
 * padrão: só responde para o órgão em que o administrador da plataforma ligar.
 */
import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RequireModule } from '../auth/require-module.decorator';
import { AtorAtual, SomenteOrgao } from '../auth/acesso/acesso.decorators';
import type { Ator } from '../auth/acesso/ator';
import { ModuloSistema } from '../orgaos/enums/modulos.enum';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { MigracaoCr2Service } from './migracao-cr2.service';

@Controller('migracao-processos')
@RequireModule(ModuloSistema.MIGRACAO_PORTAL_CR2)
@SomenteOrgao()
export class MigracaoPortalController {
  constructor(
    private readonly cr2: MigracaoCr2Service,
    @InjectRepository(Usuario) private readonly usuarios: Repository<Usuario>,
  ) {}

  private orgao(ator: Ator): string {
    if (!ator?.orgaoId) throw new ForbiddenException('Não foi possível identificar o órgão do usuário');
    return ator.orgaoId;
  }

  @Post('portal/buscas')
  iniciarBuscaPortal(@AtorAtual() ator: Ator, @Body() corpo: { entidade?: string }) {
    return this.cr2.iniciarBusca(this.orgao(ator), corpo ?? {});
  }

  @Get('portal/buscas/:id')
  buscaPortal(@Param('id', ParseUUIDPipe) id: string, @AtorAtual() ator: Ator) {
    return this.cr2.busca(id, this.orgao(ator));
  }

  @Post('portal/importacoes')
  async iniciarImportacaoPortal(@AtorAtual() ator: Ator, @Body() corpo: { busca_id?: string; chaves?: string[]; confirmados?: string[]; complementar?: string[] }) {
    const orgaoId = this.orgao(ator);
    const u = ator.usuarioId ? await this.usuarios.findOne({ where: { id: ator.usuarioId } }) : null;
    return this.cr2.iniciarImportacao(orgaoId, u?.nome || 'Conta do órgão', String(corpo?.busca_id ?? ''), corpo?.chaves, corpo?.confirmados, corpo?.complementar);
  }

  @Get('portal/importacoes/:id')
  importacaoPortal(@Param('id', ParseUUIDPipe) id: string, @AtorAtual() ator: Ator) {
    return this.cr2.importacao(id, this.orgao(ator));
  }

  /** Relê os PDFs dos contratos já importados deste portal que entraram sem leitura. Acompanha-se em portal/importacoes/:id. */
  @Post('portal/releituras')
  async iniciarReleituraPortal(@AtorAtual() ator: Ator, @Body() corpo: { busca_id?: string }) {
    const orgaoId = this.orgao(ator);
    const u = ator.usuarioId ? await this.usuarios.findOne({ where: { id: ator.usuarioId } }) : null;
    return this.cr2.iniciarReleitura(orgaoId, u?.nome || 'Conta do órgão', String(corpo?.busca_id ?? ''));
  }
}
