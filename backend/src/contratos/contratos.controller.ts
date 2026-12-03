import type { EntradaSecretarias } from './secretarias-contrato';
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  Req,
  Res,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { existsSync, mkdirSync } from 'fs';
import type { Response } from 'express';
import { HttpStatus } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProcessoService } from '../processo/processo.service';
import { ContratosService } from './contratos.service';
import { Contrato, StatusContrato, TipoContrato } from './entities/contrato.entity';
import { TermoAditivo } from './entities/termo-aditivo.entity';
import { TipoDocumentoContrato } from './entities/documento-contrato.entity';
import { AnexoMedicao, TipoAnexoMedicao } from './entities/anexo-medicao.entity';
import { Medicao } from './entities/medicao.entity';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { UploadService } from '../upload/upload.service';
import { Public } from '../auth/public.decorator';
import { RequireModule } from '../auth/require-module.decorator';
import { ModuloSistema } from '../orgaos/enums/modulos.enum';
import { JwtPayload, UserType } from '../auth/auth.service';
import { AcessoContratoDoOrgao, AcessoLicitacaoService, AtorAtual, FornecedorNaRotaDoOrgao, ParametrosContrato } from '../auth/acesso';
import type { Ator } from '../auth/acesso';

const uploadDir = process.env.UPLOAD_DIR || join(process.cwd(), 'uploads');
const ALLOWED_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg'];
const ALLOWED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];

@Controller('contratos')
@RequireModule(ModuloSistema.CONTRATOS)
// Dono: :id/:contratoId/:medicaoId/:termoId/:docId/:anexoId conferidos contra o
// órgão do token (outro órgão: 404 leitura / 403 escrita); fornecedor → 403.
@AcessoContratoDoOrgao()
export class ContratosController {
  constructor(
    private readonly contratosService: ContratosService,
    private readonly acesso: AcessoLicitacaoService,
    private readonly processos: ProcessoService,
    private readonly uploadService: UploadService,
    @InjectRepository(Usuario)
    private readonly usuarioRepository: Repository<Usuario>,
    @InjectRepository(AnexoMedicao)
    private readonly anexoRepository: Repository<AnexoMedicao>,
    @InjectRepository(Medicao)
    private readonly medicaoRepository: Repository<Medicao>,
  ) {}

  // ============ CRUD CONTRATOS ============

  @Post()
  async criar(@Body() dados: Partial<Contrato>, @AtorAtual() ator: Ator) {
    // Órgão do contrato = órgão do token (admin da plataforma escolhe)
    const orgaoId = this.acesso.orgaoParaCriacao(ator, dados?.orgao_id);
    return this.contratosService.criar({ ...dados, orgao_id: orgaoId });
  }

  @Post('importar')
  async importarContratos(
    @Req() request: { user: JwtPayload },
    @Body() body: { orgaoId?: string; contratos: any[] }
  ) {
    const orgaoId = request.user.type === UserType.ADMIN ? (body.orgaoId || '') : this.getOrgaoId(request.user);
    if (!orgaoId || !body.contratos || !Array.isArray(body.contratos)) {
      throw new BadRequestException('Dados inválidos. Envie contratos (array).');
    }
    return this.contratosService.importarContratos(orgaoId, body.contratos);
  }

  @Post('licitacao/:licitacaoId')
  async criarAPartirDaLicitacao(
    @Param('licitacaoId') licitacaoId: string,
    @Body() dados: Partial<Contrato>
  ) {
    return this.contratosService.criarAPartirDaLicitacao(licitacaoId, dados);
  }

  @Get()
  @FornecedorNaRotaDoOrgao() // fornecedor: lista só os contratos dele (id do token)
  async findAll(
    @Req() request: { user: JwtPayload },
    @Query('orgaoId') orgaoIdParam?: string,
    @Query('fornecedorId') fornecedorIdParam?: string,
    @Query('status') status?: StatusContrato,
    @Query('tipo') tipo?: TipoContrato,
    @Query('ano') ano?: string,
    @Query('vigentes') vigentes?: string,
    @Query('busca') busca?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string
  ) {
    // Fornecedor: lista apenas seus contratos (fornecedorId = sub do JWT)
    if (request.user.type === UserType.FORNECEDOR) {
      const fornecedorId = request.user.sub;
      return this.contratosService.findAll({
        fornecedorId,
        status,
        tipo,
        ano: ano ? parseInt(ano) : undefined,
        vigentes: vigentes === 'true',
        busca: busca?.trim() || undefined,
        page: page ? parseInt(page) : undefined,
        limit: limit ? parseInt(limit) : undefined
      });
    }
    const orgaoId = request.user.type === UserType.ADMIN ? (orgaoIdParam || '') : this.getOrgaoId(request.user);
    return this.contratosService.findAll({
      orgaoId,
      fornecedorId: fornecedorIdParam,
      status,
      tipo,
      ano: ano ? parseInt(ano) : undefined,
      vigentes: vigentes === 'true',
      busca: busca?.trim() || undefined,
      page: page ? parseInt(page) : undefined,
      limit: limit ? parseInt(limit) : undefined
    });
  }

  @Get('estatisticas/status')
  async estatisticasPorStatus(
    @Req() request: { user: JwtPayload },
    @Query('orgaoId') orgaoIdParam?: string,
  ) {
    const orgaoId = request.user.type === UserType.ADMIN ? (orgaoIdParam || '') : this.getOrgaoId(request.user);
    return this.contratosService.contarPorStatus(orgaoId);
  }

  @Get('estatisticas/a-vencer')
  async contratosAVencer(
    @Req() request: { user: JwtPayload },
    @Query('orgaoId') orgaoIdParam?: string,
    @Query('dias') dias?: string
  ) {
    const orgaoId = request.user.type === UserType.ADMIN ? (orgaoIdParam || '') : this.getOrgaoId(request.user);
    return this.contratosService.contratosAVencer(orgaoId, dias ? parseInt(dias) : 30);
  }

  @Get('estatisticas/valor-total')
  async valorTotal(
    @Req() request: { user: JwtPayload },
    @Query('orgaoId') orgaoIdParam?: string,
    @Query('ano') ano?: string
  ) {
    const orgaoId = request.user.type === UserType.ADMIN ? (orgaoIdParam || '') : this.getOrgaoId(request.user);
    const valor = await this.contratosService.valorTotalContratado(
      orgaoId,
      ano ? parseInt(ano) : undefined
    );
    return { valor_total: valor };
  }

  @Get('estatisticas/valores')
  async estatisticasValores(
    @Req() request: { user: JwtPayload },
    @Query('orgaoId') orgaoIdParam?: string,
  ) {
    const orgaoId = request.user.type === UserType.ADMIN ? (orgaoIdParam || '') : this.getOrgaoId(request.user);
    if (!orgaoId) {
      throw new BadRequestException('orgaoId é obrigatório para usuários admin');
    }
    return this.contratosService.getEstatisticasValores(orgaoId);
  }

  /**
   * Lista fornecedores distintos com contratos no órgão logado,
   * com flag de cadastro no sistema e dados de contato.
   * GET /api/contratos/fornecedores-do-orgao
   */
  @Get('fornecedores-do-orgao')
  async getFornecedoresDoOrgao(@Req() request: { user: JwtPayload }) {
    const orgaoId = this.getOrgaoId(request.user);
    return this.contratosService.getFornecedoresDoOrgao(orgaoId);
  }

  /** Anos com contratos no escopo do usuário (todos do órgão / do fornecedor) */
  @Get('filtros/anos')
  async filtrosAnos(
    @Req() request: { user: JwtPayload },
    @Query('orgaoId') orgaoIdParam?: string,
  ) {
    if (request.user.type === UserType.FORNECEDOR) {
      const anos = await this.contratosService.findAnosDistintos({
        fornecedorId: request.user.sub,
      });
      return { anos };
    }
    const orgaoId =
      request.user.type === UserType.ADMIN ? (orgaoIdParam || '') : this.getOrgaoId(request.user);
    const anos = await this.contratosService.findAnosDistintos({ orgaoId });
    return { anos };
  }

  @Get(':id')
  async findOne(
    @Param('id') id: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return contrato;
  }

  @Get('numero/:numero')
  async findByNumero(
    @Param('numero') numero: string,
    @Req() request: { user: JwtPayload },
    @Query('orgaoId') orgaoIdParam?: string,
  ) {
    const orgaoId = request.user.type === UserType.ADMIN ? (orgaoIdParam || '') : this.getOrgaoId(request.user);
    return this.contratosService.findByNumero(numero, orgaoId);
  }

  @Put(':id')
  async atualizar(
    @Param('id') id: string,
    @Body() dados: Partial<Contrato>,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);
    const userName = await this.resolveUserName(request.user);
    return this.contratosService.atualizar(id, dados, request.user.sub, userName);
  }

  @Get(':id/secretarias/consumo')
  async consumoPorSecretaria(@Param('id') id: string, @Req() request: { user: JwtPayload }) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.consumoPorSecretaria(id);
  }

  /** Secretaria dona, quem o contrato atende e o limite de cada secretaria. */
  @Put(':id/secretarias')
  async definirSecretarias(
    @Param('id') id: string,
    @Body() dados: EntradaSecretarias,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);
    const userName = await this.resolveUserName(request.user);
    return this.contratosService.definirSecretarias(id, dados, request.user.sub, userName);
  }

  @Patch(':id/status')
  async alterarStatus(
    @Param('id') id: string,
    @Body('status') status: StatusContrato,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);
    const userName = await this.resolveUserName(request.user);
    return this.contratosService.alterarStatus(id, status, request.user.sub, userName);
  }

  @Delete(':id')
  async excluirContrato(
    @Param('id') id: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);

    // Verifica permissão: apenas usuários com pode_excluir_contratos podem excluir
    if (request.user.type === UserType.USUARIO) {
      const usuario = await this.usuarioRepository.findOne({ where: { id: request.user.sub } });
      if (!usuario?.pode_excluir_contratos) {
        throw new ForbiddenException('Você não tem permissão para excluir contratos');
      }
    }

    const userName = await this.resolveUserName(request.user);
    await this.contratosService.excluirContrato(id, request.user.sub, userName);
    return { message: 'Contrato excluído com sucesso' };
  }

  // ============ ASSINATURA ELETRÔNICA DO TERMO ============

  /**
   * Gera o TERMO DE CONTRATO em PDF e solicita a assinatura de todas as
   * partes pelo assinador do sistema. Dados do responsável do órgão vêm no
   * body (nome/cpf/email/telefone — pré-preenchidos no cockpit).
   */
  @Post(':id/solicitar-assinaturas')
  async solicitarAssinaturas(
    @Param('id') id: string,
    @Body()
    body: {
      usuario?: { nome?: string; cpf?: string; email?: string; telefone?: string };
      signatarios_extra?: Array<{ nome: string; cpf_cnpj?: string; email?: string; telefone?: string; is_orgao_user?: boolean }>;
    },
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.solicitarAssinaturasContrato(
      id,
      { id: request.user.sub, ...(body?.usuario || {}) },
      body?.signatarios_extra,
    );
  }

  // ============ LIBERAÇÃO DE CONTRATOS ============

  @Post(':id/liberar')
  async liberarContrato(
    @Param('id') id: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);

    // Verifica permissão: órgão (login direto) pode liberar, ou usuário com permissão
    if (request.user.type === UserType.USUARIO) {
      const usuario = await this.usuarioRepository.findOne({ where: { id: request.user.sub } });
      if (!usuario?.pode_liberar_contratos) {
        throw new ForbiddenException('Você não tem permissão para liberar contratos');
      }
      return this.contratosService.liberarContrato(id, usuario.id, usuario.nome);
    }

    // Órgão ou Admin podem liberar diretamente
    const nome = request.user.type === UserType.ADMIN ? 'Administrador' : 'Órgão';
    return this.contratosService.liberarContrato(id, request.user.sub, nome);
  }

  @Post(':id/rejeitar-liberacao')
  async rejeitarLiberacao(
    @Param('id') id: string,
    @Body('motivo') motivo: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);

    // Mesma verificação de permissão
    if (request.user.type === UserType.USUARIO) {
      const usuario = await this.usuarioRepository.findOne({ where: { id: request.user.sub } });
      if (!usuario?.pode_liberar_contratos) {
        throw new ForbiddenException('Você não tem permissão para rejeitar liberação de contratos');
      }
    }

    const userName = await this.resolveUserName(request.user);
    return this.contratosService.rejeitarLiberacao(id, motivo, request.user.sub, userName);
  }

  // ============ HISTÓRICO ============

  @Get(':id/historico')
  async listarHistorico(
    @Param('id') id: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.listarHistorico(id);
  }

  // ============ AJUSTE DE MIGRAÇÃO ============

  @Patch(':id/ajuste-migracao')
  async ajusteMigracao(
    @Param('id') id: string,
    @Body() body: { valor_executado_anterior?: number; valor_empenhado?: number; observacao_ajuste: string },
    @Req() request: { user: JwtPayload },
  ) {
    if (request.user.type === UserType.USUARIO) {
      const usuario = await this.usuarioRepository.findOne({ where: { id: request.user.sub } });
      if (!usuario?.pode_liberar_contratos) {
        throw new ForbiddenException('Você não tem permissão para realizar ajustes de migração');
      }
    } else if (request.user.type !== UserType.ADMIN && request.user.type !== UserType.ORGAO) {
      throw new ForbiddenException('Apenas administradores podem realizar ajustes de migração');
    }
    const contrato = await this.contratosService.findOne(id);
    this.validarPropriedade(request.user, contrato.orgao_id);
    const usuarioId = request.user.sub;
    const usuarioNome = request.user.type === UserType.ADMIN ? 'Administrador' : request.user.email || request.user.sub;
    return this.contratosService.ajusteMigracao(id, body, usuarioId, usuarioNome);
  }

  // ============ TERMOS ADITIVOS ============

  @Post(':contratoId/termos')
  async criarTermoAditivo(
    @Param('contratoId') contratoId: string,
    @Body() dados: Partial<TermoAditivo> & { processo_id?: string },
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    // Processo de aditivo (opcional): validado ANTES de cadastrar; o termo vira o resultado do processo.
    const { processo_id: processoId, ...dadosTermo } = dados ?? ({} as typeof dados);
    if (processoId) await this.processos.validarVinculoTermo(contrato.orgao_id, String(processoId), contratoId, (dadosTermo as any).renovacao_ciclo);
    const termo = await this.contratosService.criarTermoAditivo(contratoId, dadosTermo);
    if (processoId) await this.processos.vincularTermo(String(processoId), termo.id);
    return termo;
  }

  @Get(':contratoId/termos')
  async findTermosAditivos(
    @Param('contratoId') contratoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.findTermosAditivos(contratoId);
  }

  @Get(':contratoId/conciliacao-itens')
  async obterConciliacaoItens(
    @Param('contratoId') contratoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.obterConciliacaoItens(contratoId);
  }

  @Patch(':contratoId/termos/:termoId/ajuste-itens')
  async conciliarItensTermo(
    @Param('contratoId') contratoId: string,
    @Param('termoId') termoId: string,
    @Body() ajuste: any,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.conciliarItensTermo(contratoId, termoId, ajuste);
  }

  @Patch(':contratoId/termos/:termoId/reabrir-ajuste-itens')
  async reabrirAjusteItensTermo(
    @Param('contratoId') contratoId: string,
    @Param('termoId') termoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.reabrirAjusteItensTermo(contratoId, termoId);
  }

  @Get('termos/:id')
  @ParametrosContrato({ id: 'termo' })
  async findTermoAditivo(@Param('id') id: string) {
    return this.contratosService.findTermoAditivo(id);
  }

  @Patch(':contratoId/termos/:termoId')
  async atualizarTermoAditivo(
    @Param('contratoId') contratoId: string,
    @Param('termoId') termoId: string,
    @Body() dados: Partial<TermoAditivo>,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.atualizarTermoAditivo(contratoId, termoId, dados);
  }

  @Patch(':contratoId/termos/:termoId/cancelar')
  async cancelarTermoAditivo(
    @Param('contratoId') contratoId: string,
    @Param('termoId') termoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.cancelarTermoAditivo(contratoId, termoId);
  }

  @Delete(':contratoId/termos/:termoId')
  async excluirTermoAditivo(
    @Param('contratoId') contratoId: string,
    @Param('termoId') termoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    const resultado = await this.contratosService.excluirTermoAditivo(contratoId, termoId);
    await this.processos.desvincularTermo(termoId);
    return resultado;
  }

  // ============ DOCUMENTOS DO CONTRATO ============

  @Post(':contratoId/documentos')
  @UseInterceptors(FileInterceptor('arquivo'))
  async uploadDocumento(
    @Param('contratoId') contratoId: string,
    @UploadedFile() arquivo: Express.Multer.File,
    @Body() body: { titulo: string; tipo?: TipoDocumentoContrato; descricao?: string; termo_aditivo_id?: string },
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.uploadDocumentoContrato(contratoId, arquivo, {
      titulo: body.titulo,
      tipo: body.tipo,
      descricao: body.descricao,
      termo_aditivo_id: body.termo_aditivo_id,
    });
  }

  @Get(':contratoId/documentos')
  async listarDocumentos(
    @Param('contratoId') contratoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.listarDocumentosContrato(contratoId);
  }

  @Get(':contratoId/documentos/:docId/download')
  async downloadDocumento(
    @Param('contratoId') contratoId: string,
    @Param('docId') docId: string,
    @Res() res: Response,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    const { buffer, documento } = await this.contratosService.getDocumentoContratoArquivo(docId);
    if (documento.contrato_id !== contratoId) {
      throw new NotFoundException('Documento não pertence a este contrato');
    }
    res.set({
      'Content-Type': documento.mime_type,
      'Content-Disposition': `attachment; filename="${documento.nome_original}"`,
      'Content-Length': buffer.length,
    });
    res.status(HttpStatus.OK).send(buffer);
  }

  @Delete(':contratoId/documentos/:docId')
  async excluirDocumento(
    @Param('contratoId') contratoId: string,
    @Param('docId') docId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    const docs = await this.contratosService.listarDocumentosContrato(contratoId);
    const doc = docs.find((d) => d.id === docId);
    if (!doc) throw new NotFoundException('Documento não encontrado');
    await this.contratosService.deleteDocumentoContrato(docId);
    return { message: 'Documento excluído com sucesso' };
  }

  // ============ ITENS DUPLICADOS ============

  @Get(':contratoId/itens-duplicados')
  async detectarItensDuplicados(
    @Param('contratoId') contratoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.detectarItensDuplicados(contratoId);
  }

  @Delete(':contratoId/itens-duplicados')
  async removerItensDuplicados(
    @Param('contratoId') contratoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const contrato = await this.contratosService.findOne(contratoId);
    this.validarPropriedade(request.user, contrato.orgao_id);
    return this.contratosService.removerItensDuplicados(contratoId);
  }

  // ============ HELPERS ============

  private async resolveUserName(user: JwtPayload): Promise<string> {
    if (user.type === UserType.ADMIN) return 'Administrador';
    if (user.type === UserType.ORGAO) return 'Órgão';
    if (user.type === UserType.USUARIO) {
      const usuario = await this.usuarioRepository.findOne({ where: { id: user.sub } });
      return usuario?.nome || 'Usuário';
    }
    return 'Sistema';
  }

  private getOrgaoId(user: JwtPayload): string {
    if (user.type === UserType.ORGAO) return user.sub;
    if (user.type === UserType.ADMIN) return ''; // Admin acessa tudo
    const orgaoId = user.orgaoId || (user as any).orgao_id;
    if (orgaoId) return orgaoId;
    throw new ForbiddenException('Órgão não identificado');
  }

  private validarPropriedade(user: JwtPayload, orgaoIdRecurso: string): void {
    if (user.type === UserType.ADMIN) return; // Admin acessa tudo
    const orgaoId = this.getOrgaoId(user);
    if (orgaoId !== orgaoIdRecurso) {
      throw new ForbiddenException('Você não tem permissão para acessar este recurso');
    }
  }

  /**
   * Valida que uma medição pertence a um contrato do órgão do usuário logado.
   */
  private async validarPropriedadeMedicao(user: JwtPayload, medicaoId: string): Promise<void> {
    if (user.type === UserType.ADMIN) return;
    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');
    if (medicao.contrato?.orgao_id) {
      this.validarPropriedade(user, medicao.contrato.orgao_id);
    }
  }

  // ============ ENDPOINTS PÚBLICOS ============

  // ============ ANEXOS DE MEDIÇÃO ============

  /**
   * Órgão (fiscal) envia anexo (foto ou documento) para uma medição.
   * POST /api/contratos/medicoes/:medicaoId/anexos
   */
  @Post('medicoes/:medicaoId/anexos')
  @UseInterceptors(FileInterceptor('file', {
    storage: diskStorage({
      destination: (req: any, file, cb) => {
        const medicaoId = req.params.medicaoId;
        const dir = join(uploadDir, 'medicoes', medicaoId);
        try {
          if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
          cb(null, dir);
        } catch (e) {
          cb(e as Error, dir);
        }
      },
      filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = extname(file.originalname).toLowerCase();
        cb(null, `${uniqueSuffix}${ext}`);
      },
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb: any) => {
      if (!ALLOWED_MIMES.includes(file.mimetype)) {
        return cb(new BadRequestException('Tipo de arquivo não permitido. Use PDF, JPG ou PNG.'), false);
      }
      const ext = extname(file.originalname).toLowerCase();
      if (!ALLOWED_EXTENSIONS.includes(ext)) {
        return cb(new BadRequestException(`Extensão ${ext} não permitida.`), false);
      }
      cb(null, true);
    },
  }))
  async uploadAnexoMedicao(
    @Param('medicaoId') medicaoId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('tipo') tipo: string,
    @Body('descricao') descricao: string,
    @Req() request: { user: JwtPayload },
  ) {
    if (!file) throw new BadRequestException('Nenhum arquivo enviado');

    await this.validarPropriedadeMedicao(request.user, medicaoId);

    const medicao = await this.medicaoRepository.findOne({
      where: { id: medicaoId },
      relations: ['contrato'],
    });
    if (!medicao) throw new NotFoundException('Medição não encontrada');

    if (!['RASCUNHO', 'DEVOLVIDA', 'PARCIALMENTE_ATESTADA'].includes(medicao.status)) {
      if (file.path) {
        const fs = await import('fs');
        if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      }
      throw new BadRequestException('Só é possível enviar anexos em medições com status Rascunho, Devolvida ou Parcialmente Atestada.');
    }

    const usuario = await this.usuarioRepository.findOne({ where: { id: request.user.sub } });
    const tipoAnexo = tipo === 'DOCUMENTO' ? TipoAnexoMedicao.DOCUMENTO : TipoAnexoMedicao.FOTO;
    const pastaUpload = `medicoes/${medicaoId}`;
    const fileUrl = this.uploadService.getFileUrl(pastaUpload, file.filename);

    const anexo = this.anexoRepository.create({
      medicao_id: medicaoId,
      tipo: tipoAnexo,
      nome_original: file.originalname,
      nome_arquivo: file.filename,
      mime_type: file.mimetype,
      tamanho_bytes: file.size,
      url: fileUrl,
      descricao: descricao || undefined,
      enviado_por_id: request.user.sub,
      enviado_por_nome: usuario?.nome || 'Fiscal',
      origem: 'fiscal',
    });

    return this.anexoRepository.save(anexo);
  }

  /**
   * Lista anexos (fotos/documentos) de uma medição.
   * Valida que a medição pertence a um contrato do órgão do usuário.
   * GET /api/contratos/medicoes/:medicaoId/anexos
   */
  @Get('medicoes/:medicaoId/anexos')
  async listarAnexosMedicao(
    @Param('medicaoId') medicaoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    // Validar que a medição pertence ao órgão do usuário
    await this.validarPropriedadeMedicao(request.user, medicaoId);

    return this.anexoRepository.find({
      where: { medicao_id: medicaoId },
      order: { created_at: 'DESC' },
    });
  }

  /**
   * Órgão exclui um anexo de medição (qualquer status).
   * Valida propriedade via órgão do contrato.
   * DELETE /api/contratos/medicoes/anexos/:anexoId
   */
  @Delete('medicoes/anexos/:anexoId')
  async excluirAnexoMedicao(
    @Param('anexoId') anexoId: string,
    @Req() request: { user: JwtPayload },
  ) {
    const anexo = await this.anexoRepository.findOne({
      where: { id: anexoId },
      relations: ['medicao', 'medicao.contrato'],
    });
    if (!anexo) throw new NotFoundException('Anexo não encontrado');

    // Validar que o anexo pertence ao órgão do usuário
    if (anexo.medicao?.contrato?.orgao_id) {
      this.validarPropriedade(request.user, anexo.medicao.contrato.orgao_id);
    }

    // Excluir arquivo físico
    const pastaUpload = `medicoes/${anexo.medicao_id}`;
    this.uploadService.deleteFile(pastaUpload, anexo.nome_arquivo);

    // Excluir registro
    await this.anexoRepository.remove(anexo);
    return { success: true, message: 'Anexo excluído pelo órgão' };
  }

  // ============ ROTAS PÚBLICAS ============

  @Public()
  @Get('publicos/lista')
  async listarPublicos(
    @Query('orgaoId') orgaoId?: string,
    @Query('fornecedorCnpj') fornecedorCnpj?: string,
    @Query('ano') ano?: string,
    @Query('vigentes') vigentes?: string
  ) {
    return this.contratosService.findPublicos({
      orgaoId,
      fornecedorCnpj,
      ano: ano ? parseInt(ano) : undefined,
      vigentes: vigentes === 'true'
    });
  }

  @Public()
  @Get('publicos/:id/termos')
  async findTermosAditivosPublicos(@Param('id') id: string) {
    await this.contratosService.findPublicoById(id);
    return this.contratosService.findTermosAditivosPublicos(id);
  }

  @Public()
  @Get('publicos/:id')
  async findPublicoById(@Param('id') id: string) {
    return this.contratosService.findPublicoById(id);
  }

}
