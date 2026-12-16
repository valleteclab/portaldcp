import {
  Controller, Get, Post, Put, Body, Param, Headers, Req, Res, Query,
  UnauthorizedException, BadRequestException, NotFoundException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../auth/public.decorator';
import { FrotaAuthService, FrotaJwtPayload } from './frota-auth.service';
import { FrotaService } from './frota.service';
import { AcaoFrotaLog } from './entities/frota-acesso-log.entity';
import { dadosDoPedidoDoSolicitante } from './frota.utils';
import { relatorioAbastecimentosCsv } from './relatorio-abastecimentos';

function getIp(req: Request): string {
  return (req.headers['x-forwarded-for'] as string || req.ip || 'unknown').split(',')[0].trim().slice(0, 50);
}

function getUserAgent(req: Request): string {
  return (req.headers['user-agent'] || '').slice(0, 500);
}

function getPostoPayload(token: string, frotaAuth: FrotaAuthService): FrotaJwtPayload {
  const payload = frotaAuth.validateFrotaToken(token);
  if (payload.type !== 'FROTA_POSTO') throw new UnauthorizedException('Apenas postos podem usar este endpoint');
  return payload;
}

function getVereadorPayload(token: string, frotaAuth: FrotaAuthService): FrotaJwtPayload {
  const payload = frotaAuth.validateFrotaToken(token);
  if (payload.type !== 'FROTA_VEREADOR') throw new UnauthorizedException('Apenas vereadores podem usar este endpoint');
  return payload;
}

/** O que o posto informa ao confirmar: litros, km, atendente e observação — nada além. */
function dadosDaConfirmacao(body: any, nomePosto: string) {
  const km = Number(body?.km_hodometro);
  return {
    quantidade_abastecida: Number(body?.quantidade_abastecida),
    km_hodometro: Number.isFinite(km) && km > 0 ? km : undefined,
    atendente_nome: (typeof body?.atendente_nome === 'string' && body.atendente_nome.trim().slice(0, 120)) || nomePosto,
    observacoes: typeof body?.observacoes === 'string' ? body.observacoes.slice(0, 500) : undefined,
  };
}

function bearerToken(authHeader: string): string {
  if (!authHeader) throw new UnauthorizedException('Token necessário');
  return authHeader.replace('Bearer ', '').trim();
}

@Controller('frota-pub')
@Public()
export class FrotaPublicController {
  constructor(
    private readonly frotaAuth: FrotaAuthService,
    private readonly frotaService: FrotaService,
  ) {}

  /** Token de posto válido E credencial ainda ativa. Devolve também o contrato do posto. */
  private async posto(auth: string) {
    const payload = getPostoPayload(bearerToken(auth), this.frotaAuth);
    const cred = await this.frotaAuth.credencialVigente(payload);
    // O posto atende todos os contratos vigentes do CNPJ dele (um por secretaria), não só o do cadastro
    const contratoIds = await this.frotaService.contratosDoPosto(payload.orgaoId, cred.contrato_id ?? null);
    return { payload, contratoIds };
  }

  /** Token de solicitante válido E credencial ainda ativa. */
  private async solicitante(auth: string) {
    const payload = getVereadorPayload(bearerToken(auth), this.frotaAuth);
    await this.frotaAuth.credencialVigente(payload);
    return payload;
  }

  // ================================================================
  // INFO PÚBLICA DO POSTO (para exibir na tela de login)
  // ================================================================

  @Get('posto/:slug/info')
  async infoPosto(@Param('slug') slug: string) {
    return this.frotaAuth.obterInfoPosto(slug);
  }

  @Get('vereador-link/:slug/info')
  async infoVereador(@Param('slug') slug: string) {
    try {
      return await this.frotaAuth.obterInfoVereador(slug);
    } catch {
      return await this.frotaAuth.obterInfoVereadorPortal(slug);
    }
  }

  @Get('vereador-portal/:slug/info')
  async infoVereadorPortal(@Param('slug') slug: string) {
    return this.frotaAuth.obterInfoVereadorPortal(slug);
  }

  /** Login: limite por IP contra força bruta (senha do vereador/posto) */
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('auth-vereador/:slug')
  async loginVereador(@Param('slug') slug: string, @Body() body: any, @Req() req: Request) {
    return this.frotaAuth.loginPorSlugVereador(slug, body.senha, getIp(req), getUserAgent(req));
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('auth-vereador-portal/:slug')
  async loginVereadorPortal(@Param('slug') slug: string, @Body() body: any, @Req() req: Request) {
    return this.frotaAuth.loginVereadorPortal(
      slug,
      body.codigo_acesso || body.codigoAcesso,
      body.senha,
      getIp(req),
      getUserAgent(req),
    );
  }

  // ================================================================
  // AUTENTICAÇÃO
  // ================================================================

  /** Login genérico: orgaoId + codigoAcesso + senha */
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('auth')
  async login(@Body() body: any, @Req() req: Request) {
    return this.frotaAuth.login(body.orgaoId, body.codigoAcesso, body.senha, getIp(req), getUserAgent(req));
  }

  /** Login do posto pelo slug da URL */
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('auth-posto/:slug')
  async loginPosto(@Param('slug') slug: string, @Body() body: any, @Req() req: Request) {
    return this.frotaAuth.loginPorSlug(slug, body.senha, getIp(req), getUserAgent(req));
  }

  // ================================================================
  // QR CODE — VERIFICAÇÃO PÚBLICA (para quando o motorista mostra o QR)
  // ================================================================

  /**
   * Retorna dados da requisição pelo token do QR (sem autenticação, apenas com o token).
   * Só o que a tela da autorização mostra — sem contrato (preço/fornecedor),
   * sem ids internos do órgão e sem o token de novo.
   */
  @Get('req/:token')
  async verificarToken(@Param('token') token: string) {
    const r = await this.frotaAuth.verificarTokenAcesso(token);
    return {
      id: r.id,
      codigo: r.codigo,
      codigo_posto: r.codigo_posto,
      status: r.status,
      solicitante_nome: r.solicitante_nome,
      solicitante_cargo: r.solicitante_cargo,
      veiculo_placa: r.veiculo_placa,
      veiculo_modelo: r.veiculo_modelo,
      veiculo_chassi: r.veiculo_chassi,
      veiculo_renavam: r.veiculo_renavam,
      tipo_combustivel: r.tipo_combustivel,
      quantidade_autorizada: r.quantidade_autorizada,
      finalidade: r.finalidade,
      data_requisicao: r.data_requisicao,
      data_autorizacao: r.data_autorizacao,
      autorizado_por: r.autorizado_por,
      token_expiry: r.token_expiry,
      orgao_nome: r.orgao_nome,
      orgao_logo: r.orgao_logo,
      // Para a página do QR levar o frentista ao portal do posto deste contrato
      posto_slug: await this.frotaService.slugDoPostoDoContrato(r.orgao_id, r.contrato_id),
    };
  }

  /** Confirmação de abastecimento via QR — requer token de posto válido */
  @Put('req/:token/confirmar')
  async confirmarViaToken(
    @Param('token') token: string,
    @Body() body: any,
    @Headers('authorization') auth: string,
    @Req() req: Request,
  ) {
    const { payload, contratoIds } = await this.posto(auth);
    const requisicao = await this.frotaAuth.verificarTokenAcesso(token);
    if (payload.orgaoId !== requisicao.orgao_id) {
      throw new UnauthorizedException('Este posto não pode confirmar requisições de outro órgão');
    }
    const result = await this.frotaService.confirmarAbastecimento(
      requisicao.id,
      requisicao.orgao_id,
      dadosDaConfirmacao(body, payload.nome),
      { contratoIds },
    );
    await this.frotaAuth.log(payload.sub, requisicao.orgao_id, getIp(req), getUserAgent(req),
      AcaoFrotaLog.CONFIRMAR_ABASTECIMENTO, { codigo: requisicao.codigo, token }, true);
    return result;
  }

  // ================================================================
  // POSTO — verificação por código manual
  // ================================================================

  /** Rate limit mais restrito para mitigar brute-force em codigo_posto (6 chars) */
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @Get('posto/verificar/:codigo')
  async postoVerificarCodigo(
    @Param('codigo') codigo: string,
    @Headers('authorization') auth: string,
    @Req() req: Request,
  ) {
    const { payload, contratoIds } = await this.posto(auth);
    const result = await this.frotaService.verificarCodigo(codigo, payload.orgaoId);
    // Autorização de outro contrato (outro posto do mesmo órgão): para este posto, não existe.
    if (contratoIds && result.contrato_id && !contratoIds.includes(result.contrato_id)) throw new NotFoundException('Código não encontrado');
    if (result.status !== 'AUTORIZADO') throw new BadRequestException(`Autorização não disponível (status: ${result.status})`);
    await this.frotaAuth.log(payload.sub, payload.orgaoId, getIp(req), getUserAgent(req),
      AcaoFrotaLog.VERIFICAR_REQ, { codigo }, true);
    return result;
  }

  @Put('posto/confirmar/:id')
  async postoConfirmar(
    @Param('id') id: string,
    @Body() body: any,
    @Headers('authorization') auth: string,
    @Req() req: Request,
  ) {
    const { payload, contratoIds } = await this.posto(auth);
    // Pelo número interno, o posto prova que o motorista apareceu informando o código dele.
    const result = await this.frotaService.confirmarAbastecimento(
      id, payload.orgaoId, dadosDaConfirmacao(body, payload.nome),
      { contratoIds, codigoPosto: String(body?.codigo_posto ?? '') },
    );
    await this.frotaAuth.log(payload.sub, payload.orgaoId, getIp(req), getUserAgent(req),
      AcaoFrotaLog.CONFIRMAR_ABASTECIMENTO, { id }, true);
    return result;
  }

  @Put('posto/senha')
  async postoAlterarSenha(@Body() body: any, @Headers('authorization') auth: string, @Req() req: Request) {
    const { payload } = await this.posto(auth);
    return this.frotaAuth.alterarSenha(payload.sub, payload.orgaoId, body.senhaAtual, body.novaSenha, getIp(req), getUserAgent(req));
  }

  @Get('posto/dashboard')
  async postoDashboard(@Headers('authorization') auth: string, @Query('mes') mes?: string) {
    const { payload, contratoIds } = await this.posto(auth);
    return this.frotaService.obterDashboardPosto(payload.orgaoId, mes, { contratoIds });
  }

  /** Relatório do mês para o posto conferir a fatura: só o que ele abasteceu. `formato=csv` baixa a planilha. */
  @Get('posto/relatorio/abastecimentos')
  async postoRelatorioAbastecimentos(
    @Headers('authorization') auth: string,
    @Res() res: Response,
    @Query('mes') mes?: string,
    @Query('formato') formato?: string,
  ) {
    const { payload, contratoIds } = await this.posto(auth);
    const rel = await this.frotaService.relatorioAbastecimentos(payload.orgaoId, mes, { contratoIds });
    const orgao = await this.frotaService.nomeDoOrgao(payload.orgaoId);
    if (formato !== 'csv') return res.json({ ...rel, orgao_nome: orgao, posto_nome: payload.nome });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="abastecimentos_${rel.mes}.csv"`);
    res.send(relatorioAbastecimentosCsv(rel, `${orgao} — ${payload.nome}`));
  }

  @Get('posto/relatorio/siga')
  async postoRelatorioSiga(
    @Headers('authorization') auth: string,
    @Query('mes') mes: string,
    @Res() res: Response,
  ) {
    const { payload } = await this.posto(auth);
    const orgaoId = payload.orgaoId;
    const mesAtual = mes || new Date().toISOString().slice(0, 7);
    const dados = await this.frotaService.gerarDadosRelatorioSiga(orgaoId, mesAtual);

    const [ano, m] = mesAtual.split('-');
    const nomeMes = new Date(`${mesAtual}-15`).toLocaleString('pt-BR', { month: 'long', timeZone: 'America/Sao_Paulo' }).toUpperCase();

    const linhas: string[] = [];
    linhas.push('CONSUMO DE COMBUSTIVEL - FROTA SIGA');
    linhas.push(`CONSUMO MES ${nomeMes} - ${ano}`);
    linhas.push('');
    linhas.push('Modelo/Marca;Placa;Chassi;Renavam;Tipo;Litros;Valor cupom;Valor total dos produtos;Acrescimo Contratual;Total Acrescimo;Total a pagar');

    for (const l of dados.linhas) {
      const valorTotal = (l.litros * l.valor_cupom).toFixed(4).replace('.', ',');
      linhas.push([
        l.modelo, l.placa, l.chassi, l.renavam, l.tipo,
        l.litros.toFixed(3).replace('.', ','),
        l.valor_cupom.toFixed(4).replace('.', ','),
        valorTotal, 'R$ -', 'R$ -', valorTotal,
      ].join(';'));
    }

    linhas.push('');
    linhas.push(`Subtotal;;;;;;${dados.subtotal_litros.toFixed(3).replace('.', ',')};;R$ ${dados.subtotal_valor.toFixed(3).replace('.', ',')};;;R$ ${dados.subtotal_valor.toFixed(3).replace('.', ',')}`);
    linhas.push('');
    linhas.push(`TOTAL GERAL;;;;;;;;;;;;;R$ ${dados.total_geral.toFixed(2).replace('.', ',')}`);

    const csv = '\uFEFF' + linhas.join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="SIGA_COMBUSTIVEL_${nomeMes}_${ano}.csv"`);
    res.send(csv);
  }

  // ================================================================
  // VEREADOR
  // ================================================================

  @Get('vereador/me')
  async vereadorMe(@Headers('authorization') auth: string) {
    const payload = await this.solicitante(auth);
    return this.frotaAuth.obterDadosVereador(payload.sub, payload.orgaoId);
  }

  @Post('vereador/requisicao')
  async vereadorCriarRequisicao(
    @Body() body: any,
    @Headers('authorization') auth: string,
    @Req() req: Request,
  ) {
    const payload = await this.solicitante(auth);
    // Só o que o solicitante pode informar; data, contrato, códigos e status são do sistema.
    const dados = {
      ...dadosDoPedidoDoSolicitante(body),
      solicitante_nome: payload.nome,
      credencial_solicitante_id: payload.sub,
    };
    const result = await this.frotaService.criarRequisicao(payload.orgaoId, dados);
    await this.frotaAuth.log(payload.sub, payload.orgaoId, getIp(req), getUserAgent(req),
      AcaoFrotaLog.CRIAR_REQUISICAO, { codigo: result.codigo }, true);
    return result;
  }

  /** Veículos que o vereador pode escolher no pedido */
  /** Combustíveis que o solicitante pode pedir: os dos contratos da secretaria dele. */
  @Get('vereador/combustiveis')
  async vereadorCombustiveis(@Headers('authorization') auth: string) {
    const payload = await this.solicitante(auth);
    const unidadeId = await this.frotaAuth.secretariaDaCredencial(payload.sub, payload.orgaoId);
    return this.frotaService.combustiveisDaSecretaria(payload.orgaoId, unidadeId);
  }

  @Get('vereador/veiculos')
  async vereadorVeiculos(@Headers('authorization') auth: string) {
    const payload = await this.solicitante(auth);
    return this.frotaService.listarVeiculosParaVereador(payload.orgaoId, payload.sub);
  }

  /** Vereador cancela um pedido seu ainda pendente (libera a cota) */
  @Put('vereador/requisicao/:id/cancelar')
  async vereadorCancelarRequisicao(
    @Param('id') id: string,
    @Headers('authorization') auth: string,
    @Req() req: Request,
  ) {
    const payload = await this.solicitante(auth);
    const result = await this.frotaService.cancelarRequisicaoDoVereador(id, payload.orgaoId, payload.sub);
    await this.frotaAuth.log(payload.sub, payload.orgaoId, getIp(req), getUserAgent(req),
      AcaoFrotaLog.CANCELAR_REQUISICAO, { codigo: result.codigo }, true);
    return result;
  }

  /** Vereador pede litros a mais ao gestor (WhatsApp). Limitado para não virar spam. */
  @Throttle({ default: { limit: 3, ttl: 600000 } })
  @Post('vereador/solicitar-cota-extra')
  async vereadorSolicitarCotaExtra(
    @Body() body: { litros: number; motivo?: string },
    @Headers('authorization') auth: string,
    @Req() req: Request,
  ) {
    const payload = await this.solicitante(auth);
    const result = await this.frotaAuth.solicitarCotaExtra(payload.sub, payload.orgaoId, Number(body?.litros), body?.motivo || '');
    await this.frotaAuth.log(payload.sub, payload.orgaoId, getIp(req), getUserAgent(req),
      AcaoFrotaLog.SOLICITAR_COTA_EXTRA, { litros: Number(body?.litros), motivo: body?.motivo || '', gestor_avisado: result.gestor_avisado }, true);
    return result;
  }

  @Put('vereador/senha')
  async vereadorAlterarSenha(@Body() body: any, @Headers('authorization') auth: string, @Req() req: Request) {
    const payload = await this.solicitante(auth);
    return this.frotaAuth.alterarSenha(payload.sub, payload.orgaoId, body.senhaAtual, body.novaSenha, getIp(req), getUserAgent(req));
  }
}
