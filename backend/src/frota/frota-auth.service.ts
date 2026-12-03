import {
  Injectable, UnauthorizedException, NotFoundException, BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { FrotaCredencial, TipoCredencialFrota } from './entities/frota-credencial.entity';
import { FrotaAcessoLog, AcaoFrotaLog } from './entities/frota-acesso-log.entity';
import { FrotaRequisicao, StatusRequisicaoFrota } from './entities/frota-requisicao.entity';
import { Orgao } from '../orgaos/entities/orgao.entity';
import { fimDoMesBrasil, mesAtualBrasil, intervaloDoMes } from './frota.utils';
import { FrotaNotificacaoService } from './frota-notificacao.service';

export interface FrotaJwtPayload {
  sub: string;         // credencial_id
  type: 'FROTA_POSTO' | 'FROTA_VEREADOR';
  orgaoId: string;
  nome: string;
}

@Injectable()
export class FrotaAuthService {
  constructor(
    @InjectRepository(FrotaCredencial)
    private credencialRepo: Repository<FrotaCredencial>,
    @InjectRepository(FrotaAcessoLog)
    private logRepo: Repository<FrotaAcessoLog>,
    @InjectRepository(FrotaRequisicao)
    private requisicaoRepo: Repository<FrotaRequisicao>,
    @InjectRepository(Orgao)
    private orgaoRepo: Repository<Orgao>,
    private jwtService: JwtService,
    private notificacao: FrotaNotificacaoService,
  ) {}

  // ================================================================
  // GESTÃO DE CREDENCIAIS (acesso pelo gestor do órgão)
  // ================================================================

  async listarCredenciais(orgaoId: string) {
    return this.credencialRepo.find({
      where: { orgao_id: orgaoId },
      order: { tipo: 'ASC', nome: 'ASC' },
      select: ['id', 'tipo', 'nome', 'codigo_acesso', 'solicitante_cargo',
               'cota_mensal_litros', 'veiculo_ids', 'url_slug', 'ativo', 'ultimo_acesso', 'created_at',
               'contrato_id', 'unidade_id', 'telefone_whatsapp', 'cota_extra_litros', 'cota_extra_mes',
               'cota_extra_motivo', 'cota_extra_liberada_por', 'cota_extra_liberada_em'],
      relations: { contrato: true },
    });
  }

  async criarCredencial(orgaoId: string, dados: any) {
    const isPortal = dados.tipo === TipoCredencialFrota.VEREADOR_PORTAL;
    if (!isPortal) {
      const existing = await this.credencialRepo.findOne({
        where: { orgao_id: orgaoId, codigo_acesso: dados.codigo_acesso?.toUpperCase() },
      });
      if (existing) throw new BadRequestException('Código de acesso já cadastrado neste órgão');
    }

    if (!dados.senha && !isPortal) throw new BadRequestException('Senha obrigatória');

    const senha_hash = isPortal
      ? await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10)
      : await bcrypt.hash(dados.senha, 10);
    let url_slug = dados.url_slug;

    if (!url_slug && (dados.tipo === TipoCredencialFrota.POSTO || dados.tipo === TipoCredencialFrota.VEREADOR)) {
      const prefix = dados.tipo === TipoCredencialFrota.VEREADOR ? 'v-' : '';
      url_slug = await this.gerarSlugUnico(dados.nome, orgaoId, prefix);
    }
    if (isPortal && !url_slug) {
      url_slug = await this.gerarSlugUnico('vereadores', orgaoId, 'portal-');
    }

    const credencial = this.credencialRepo.create({
      tipo: dados.tipo,
      nome: dados.nome || (isPortal ? 'Portal Vereadores' : ''),
      codigo_acesso: isPortal ? 'PORTAL' : dados.codigo_acesso?.toUpperCase(),
      senha_hash,
      solicitante_cargo: dados.solicitante_cargo,
      cota_mensal_litros: dados.cota_mensal_litros,
      telefone_whatsapp: String(dados.telefone_whatsapp || '').replace(/\D/g, '') || null,
      veiculo_ids: dados.veiculo_ids,
      url_slug,
      ativo: dados.ativo ?? true,
      orgao_id: orgaoId,
      // O contrato escolhido no cadastro era ignorado: o posto nascia "sem
      // contrato vinculado" e só a edição gravava o vínculo.
      contrato_id: await this.contratoDoOrgao(dados.contrato_id, orgaoId),
      unidade_id: await this.secretariaDoOrgao(dados.unidade_id, orgaoId),
    });
    return this.credencialRepo.save(credencial);
  }

  async atualizarCredencial(id: string, orgaoId: string, dados: any) {
    const credencial = await this.credencialRepo.findOne({ where: { id, orgao_id: orgaoId } });
    if (!credencial) throw new NotFoundException('Credencial não encontrada');

    if (dados.senha) {
      dados.senha_hash = await bcrypt.hash(dados.senha, 10);
      delete dados.senha;
    }
    if (dados.codigo_acesso) dados.codigo_acesso = dados.codigo_acesso.toUpperCase();
    if (dados.telefone_whatsapp !== undefined) {
      dados.telefone_whatsapp = String(dados.telefone_whatsapp || '').replace(/\D/g, '') || null;
    }
    // Liberação extra só pelo endpoint próprio (auditado); órgão nunca muda por aqui.
    for (const k of ['cota_extra_litros', 'cota_extra_mes', 'cota_extra_motivo',
                     'cota_extra_liberada_por', 'cota_extra_liberada_em', 'orgao_id', 'id']) {
      delete dados[k];
    }

    if (dados.contrato_id !== undefined) dados.contrato_id = await this.contratoDoOrgao(dados.contrato_id, orgaoId);
    if (dados.unidade_id !== undefined) dados.unidade_id = await this.secretariaDoOrgao(dados.unidade_id, orgaoId);

    Object.assign(credencial, dados);
    return this.credencialRepo.save(credencial);
  }

  /** Contrato de combustível a vincular: tem que ser do mesmo órgão (vazio = sem vínculo). */
  /** Secretaria só entra se for do mesmo órgão (vazio → sem secretaria). */
  private async secretariaDoOrgao(unidadeId: unknown, orgaoId: string): Promise<string | null> {
    if (!unidadeId) return null;
    const [u] = await this.credencialRepo.manager.query(`SELECT id::text AS id FROM unidades_orgao WHERE id::text = $1 AND orgao_id::text = $2`, [String(unidadeId), orgaoId]);
    if (!u) throw new BadRequestException('A secretaria informada não é deste órgão.');
    return u.id;
  }

  async secretariaDaCredencial(credencialId: string, orgaoId: string): Promise<string | null> {
    const c = await this.credencialRepo.findOne({ where: { id: credencialId, orgao_id: orgaoId }, select: ['id', 'unidade_id'] });
    return c?.unidade_id ?? null;
  }

  private async contratoDoOrgao(contratoId: unknown, orgaoId: string): Promise<string | null> {
    if (!contratoId) return null;
    const r = await this.credencialRepo.manager.query(
      `SELECT id FROM frota_contratos_abastecimento WHERE id::text = $1 AND orgao_id::text = $2`,
      [String(contratoId), orgaoId],
    );
    if (!r.length) throw new BadRequestException('Contrato de combustível não encontrado neste órgão');
    return r[0].id;
  }

  async excluirCredencial(id: string, orgaoId: string) {
    const credencial = await this.credencialRepo.findOne({ where: { id, orgao_id: orgaoId } });
    if (!credencial) throw new NotFoundException('Credencial não encontrada');
    await this.credencialRepo.remove(credencial);
  }

  private async gerarSlugUnico(nome: string, orgaoId: string, prefix = ''): Promise<string> {
    const base = nome.toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
    const suffix = orgaoId.slice(0, 6);
    let slug = `${prefix}${base}-${suffix}`;
    let i = 0;
    while (await this.credencialRepo.findOne({ where: { url_slug: slug } })) {
      slug = `${prefix}${base}-${suffix}-${++i}`;
    }
    return slug;
  }

  // ================================================================
  // AUTENTICAÇÃO
  // ================================================================

  async login(orgaoId: string, codigoAcesso: string, senha: string, ip: string, userAgent: string) {
    // Resolve orgaoId: aceita UUID direto ou o campo `codigo` do órgão (código UASG)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgaoId);
    if (!isUuid) {
      const orgao = await this.orgaoRepo.findOne({ where: { codigo: orgaoId } });
      if (orgao) orgaoId = orgao.id;
    }

    const credencial = await this.credencialRepo.findOne({
      where: { orgao_id: orgaoId, codigo_acesso: codigoAcesso.toUpperCase(), ativo: true },
      relations: ['orgao'],
    });

    const senhaValida = credencial && await bcrypt.compare(senha, credencial.senha_hash);

    if (!credencial || !senhaValida) {
      await this.log(null, orgaoId, ip, userAgent, AcaoFrotaLog.FALHA_LOGIN, { codigo: codigoAcesso }, false);
      throw new UnauthorizedException('Código de acesso ou senha incorretos');
    }

    await this.log(credencial.id, orgaoId, ip, userAgent, AcaoFrotaLog.LOGIN, {}, true);
    credencial.ultimo_acesso = new Date();
    await this.credencialRepo.save(credencial);

    const payload: FrotaJwtPayload = {
      sub: credencial.id,
      type: `FROTA_${credencial.tipo}` as any,
      orgaoId,
      nome: credencial.nome,
    };
    const token = this.jwtService.sign(payload, { expiresIn: '30d' });

    return {
      token,
      credencial: {
        id: credencial.id,
        tipo: credencial.tipo,
        nome: credencial.nome,
        cargo: credencial.solicitante_cargo,
        orgao_nome: credencial.orgao?.nome,
        orgao_id: orgaoId,
        url_slug: credencial.url_slug,
        cota_mensal_litros: credencial.cota_mensal_litros,
        veiculo_ids: credencial.veiculo_ids,
      },
    };
  }

  async loginPorSlug(slug: string, senha: string, ip: string, userAgent: string) {
    const credencial = await this.credencialRepo.findOne({
      where: { url_slug: slug, tipo: TipoCredencialFrota.POSTO, ativo: true },
    });
    if (!credencial) throw new UnauthorizedException('Posto não encontrado ou inativo');
    return this.login(credencial.orgao_id, credencial.codigo_acesso, senha, ip, userAgent);
  }

  async obterInfoPosto(slug: string) {
    const credencial = await this.credencialRepo.findOne({
      where: { url_slug: slug, tipo: TipoCredencialFrota.POSTO, ativo: true },
      relations: ['orgao'],
    });
    if (!credencial) throw new NotFoundException('Posto não encontrado');
    return { nome: credencial.nome, orgao_nome: credencial.orgao?.nome, orgao_id: credencial.orgao_id };
  }

  async obterInfoVereador(slug: string) {
    const credencial = await this.credencialRepo.findOne({
      where: { url_slug: slug, tipo: TipoCredencialFrota.VEREADOR, ativo: true },
      relations: ['orgao'],
    });
    if (!credencial) throw new NotFoundException('Vereador não encontrado');
    return {
      tipo: 'VEREADOR' as const,
      nome: credencial.nome,
      cargo: credencial.solicitante_cargo,
      orgao_nome: credencial.orgao?.nome,
      orgao_id: credencial.orgao_id,
      logo_url: credencial.orgao?.logo_url,
    };
  }

  async obterInfoVereadorPortal(slug: string) {
    const credencial = await this.credencialRepo.findOne({
      where: { url_slug: slug, tipo: TipoCredencialFrota.VEREADOR_PORTAL, ativo: true },
      relations: ['orgao'],
    });
    if (!credencial) throw new NotFoundException('Portal de vereadores não encontrado');
    return {
      tipo: 'VEREADOR_PORTAL' as const,
      nome: credencial.nome || 'Portal Vereadores',
      orgao_nome: credencial.orgao?.nome,
      orgao_id: credencial.orgao_id,
      logo_url: credencial.orgao?.logo_url,
    };
  }

  async loginPorSlugVereador(slug: string, senha: string, ip: string, userAgent: string) {
    const credencial = await this.credencialRepo.findOne({
      where: { url_slug: slug, tipo: TipoCredencialFrota.VEREADOR, ativo: true },
    });
    if (!credencial) throw new UnauthorizedException('Link de acesso inválido');
    return this.login(credencial.orgao_id, credencial.codigo_acesso, senha, ip, userAgent);
  }

  async loginVereadorPortal(slug: string, codigoAcesso: string, senha: string, ip: string, userAgent: string) {
    const portal = await this.credencialRepo.findOne({
      where: { url_slug: slug, tipo: TipoCredencialFrota.VEREADOR_PORTAL, ativo: true },
    });
    if (!portal) throw new UnauthorizedException('Portal de vereadores não encontrado');
    const vereador = await this.credencialRepo.findOne({
      where: { orgao_id: portal.orgao_id, codigo_acesso: codigoAcesso.toUpperCase(), tipo: TipoCredencialFrota.VEREADOR, ativo: true },
      relations: ['orgao'],
    });
    if (!vereador) {
      await this.log(null, portal.orgao_id, ip, userAgent, AcaoFrotaLog.FALHA_LOGIN, { codigo: codigoAcesso }, false);
      throw new UnauthorizedException('Código de acesso ou senha incorretos');
    }
    return this.login(portal.orgao_id, vereador.codigo_acesso, senha, ip, userAgent);
  }

  async alterarSenha(credencialId: string, orgaoId: string, senhaAtual: string, novaSenha: string, ip: string, userAgent: string) {
    const credencial = await this.credencialRepo.findOne({ where: { id: credencialId, orgao_id: orgaoId } });
    if (!credencial) throw new NotFoundException('Credencial não encontrada');
    if (!(await bcrypt.compare(senhaAtual, credencial.senha_hash))) {
      await this.log(credencialId, orgaoId, ip, userAgent, AcaoFrotaLog.ALTERAR_SENHA, {}, false);
      throw new BadRequestException('Senha atual incorreta');
    }
    if (novaSenha.length < 6) throw new BadRequestException('Nova senha deve ter ao menos 6 caracteres');
    credencial.senha_hash = await bcrypt.hash(novaSenha, 10);
    await this.credencialRepo.save(credencial);
    await this.log(credencialId, orgaoId, ip, userAgent, AcaoFrotaLog.ALTERAR_SENHA, {}, true);
    return { message: 'Senha alterada com sucesso' };
  }

  /**
   * A credencial do token ainda existe e está ativa? O token vale 30 dias: sem
   * esta checagem, um posto ou solicitante desativado (ou excluído) pelo gestor
   * continuava operando até o token vencer.
   */
  async credencialVigente(payload: FrotaJwtPayload): Promise<FrotaCredencial> {
    const cred = await this.credencialRepo.findOne({ where: { id: payload.sub, orgao_id: payload.orgaoId, ativo: true } });
    if (!cred) throw new UnauthorizedException('Acesso desativado. Fale com o gestor da frota.');
    return cred;
  }

  validateFrotaToken(token: string): FrotaJwtPayload {
    try {
      const payload = this.jwtService.verify<FrotaJwtPayload>(token);
      if (!payload.type?.startsWith('FROTA_')) throw new Error('Tipo inválido');
      return payload;
    } catch {
      throw new UnauthorizedException('Token de acesso inválido ou expirado');
    }
  }

  // ================================================================
  // TOKEN QR (gerado na autorização, verificado pelo posto)
  // ================================================================

  gerarTokenAcesso(): { token: string; expiry: Date } {
    const token = crypto.randomBytes(32).toString('hex');
    const expiry = fimDoMesBrasil();
    return { token, expiry };
  }

  async verificarTokenAcesso(token: string): Promise<FrotaRequisicao & { orgao_nome?: string; orgao_logo?: string }> {
    const req = await this.requisicaoRepo.findOne({
      where: { token_acesso: token },
      relations: ['contrato', 'orgao'],
    });
    if (!req) throw new NotFoundException('QR Code inválido ou não encontrado');
    if (req.token_expiry && new Date() > req.token_expiry) {
      throw new BadRequestException('QR Code expirado');
    }
    if (req.status !== StatusRequisicaoFrota.AUTORIZADO) {
      const msgs: Record<string, string> = {
        ABASTECIDO: 'Esta autorização já foi utilizada',
        CANCELADO: 'Esta autorização foi cancelada',
        NEGADO: 'Esta autorização foi negada',
        PENDENTE: 'Esta autorização ainda está pendente de aprovação',
      };
      throw new BadRequestException(msgs[req.status] || `Status: ${req.status}`);
    }
    const result = req as FrotaRequisicao & { orgao_nome?: string; orgao_logo?: string };
    result.orgao_nome = (req as any).orgao?.nome;
    result.orgao_logo = (req as any).orgao?.logo_url;
    return result;
  }

  // ================================================================
  // DADOS DO VEREADOR
  // ================================================================

  async obterDadosVereador(credencialId: string, orgaoId: string) {
    const credencial = await this.credencialRepo.findOne({
      where: { id: credencialId, orgao_id: orgaoId },
      relations: ['orgao'],
    });
    if (!credencial) throw new NotFoundException('Credencial não encontrada');

    const mes = mesAtualBrasil();

    const todasRequisicoes = await this.requisicaoRepo.find({
      where: { orgao_id: orgaoId, credencial_solicitante_id: credencialId },
      relations: ['contrato'],
      order: { created_at: 'DESC' },
      take: 50,
    });

    const doMes = todasRequisicoes.filter(r =>
      r.data_requisicao >= intervaloDoMes(mes).inicio && r.data_requisicao <= intervaloDoMes(mes).fim,
    );

    const litrosUsados = doMes
      .filter(r => r.status === StatusRequisicaoFrota.ABASTECIDO)
      .reduce((s, r) => s + Number(r.quantidade_abastecida || 0), 0);

    // Pedidos abertos (pendentes/autorizados) também contam contra a cota — senão
    // o vereador empilha pedidos até o gestor aprovar.
    const litrosComprometidos = doMes
      .filter(r => r.status === StatusRequisicaoFrota.PENDENTE || r.status === StatusRequisicaoFrota.AUTORIZADO)
      .reduce((s, r) => s + Number(r.quantidade_autorizada || 0), 0);
    const cotaMensal = Number(credencial.cota_mensal_litros || 0);
    const cotaExtra = credencial.cota_extra_mes === mes ? Number(credencial.cota_extra_litros || 0) : 0;
    const cotaTotal = cotaMensal + cotaExtra;
    const litrosDisponiveis = cotaMensal > 0 ? Math.max(0, cotaTotal - litrosUsados - litrosComprometidos) : null;

    const autorizacaoAtiva = todasRequisicoes.find(r => r.status === StatusRequisicaoFrota.AUTORIZADO) || null;

    return {
      credencial: {
        id: credencial.id,
        nome: credencial.nome,
        cargo: credencial.solicitante_cargo,
        orgao_nome: credencial.orgao?.nome,
        cota_mensal_litros: Number(credencial.cota_mensal_litros || 0),
        veiculo_ids: credencial.veiculo_ids || [],
      },
      mes,
      cota_mensal: cotaMensal,
      cota_extra: cotaExtra,
      cota_extra_motivo: cotaExtra > 0 ? credencial.cota_extra_motivo : null,
      cota_total: cotaTotal,
      litros_comprometidos: litrosComprometidos,
      /** null = sem limite configurado */
      litros_disponiveis: litrosDisponiveis,
      litros_usados: litrosUsados,
      autorizacao_ativa: autorizacaoAtiva,
      requisicoes: todasRequisicoes,
    };
  }

  // ================================================================
  // COTA EXTRA (gestor libera litros a mais no mês corrente)
  // ================================================================

  async liberarCotaExtra(credencialId: string, orgaoId: string, litros: number, motivo: string, liberadoPor: string) {
    const credencial = await this.credencialRepo.findOne({ where: { id: credencialId, orgao_id: orgaoId } });
    if (!credencial) throw new NotFoundException('Credencial não encontrada');
    if (credencial.tipo !== TipoCredencialFrota.VEREADOR) {
      throw new BadRequestException('Cota extra só se aplica a credencial de vereador');
    }
    if (!Number.isFinite(litros) || litros <= 0) {
      throw new BadRequestException('Informe a quantidade de litros a liberar (maior que zero)');
    }
    if (!motivo || motivo.trim().length < 5) {
      throw new BadRequestException('Informe o motivo da liberação (mínimo 5 caracteres)');
    }
    const mes = mesAtualBrasil();
    // Extra acumula dentro do mês; virou o mês, começa do zero.
    const anterior = credencial.cota_extra_mes === mes ? Number(credencial.cota_extra_litros || 0) : 0;
    credencial.cota_extra_litros = anterior + litros;
    credencial.cota_extra_mes = mes;
    credencial.cota_extra_motivo = motivo.trim();
    credencial.cota_extra_liberada_por = liberadoPor;
    credencial.cota_extra_liberada_em = new Date();
    const salva = await this.credencialRepo.save(credencial);

    await this.log(credencial.id, orgaoId, 'painel', liberadoPor, AcaoFrotaLog.LIBERAR_COTA_EXTRA,
      { litros, motivo: motivo.trim(), mes, total_extra_mes: salva.cota_extra_litros }, true);
    void this.notificacao.cotaExtraLiberada(salva, litros, motivo.trim(), liberadoPor);

    const { senha_hash, ...publica } = salva as any;
    return publica;
  }

  /** Vereador pede litros a mais ao gestor (vai por WhatsApp; a liberação continua sendo do gestor). */
  async solicitarCotaExtra(credencialId: string, orgaoId: string, litros: number, motivo: string) {
    const credencial = await this.credencialRepo.findOne({ where: { id: credencialId, orgao_id: orgaoId } });
    if (!credencial) throw new NotFoundException('Credencial não encontrada');
    if (!Number.isFinite(litros) || litros <= 0) {
      throw new BadRequestException('Informe quantos litros a mais você precisa');
    }
    if (!motivo || motivo.trim().length < 5) {
      throw new BadRequestException('Explique o motivo em poucas palavras (mínimo 5 caracteres)');
    }
    const dados = await this.obterDadosVereador(credencialId, orgaoId);
    const resumo = {
      cota_total: Number(dados.cota_total || 0),
      litros_disponiveis: dados.litros_disponiveis,
      litros_usados: Number(dados.litros_usados || 0),
      litros_comprometidos: Number(dados.litros_comprometidos || 0),
    };
    const gestorAvisado = await this.notificacao.solicitacaoCotaExtraParaGestor(credencial, litros, motivo.trim(), resumo);
    return { ok: true, gestor_avisado: gestorAvisado };
  }

  // ================================================================
  // LOGS
  // ================================================================

  async log(credencialId: string | null, orgaoId: string, ip: string, userAgent: string, acao: AcaoFrotaLog, detalhes: object, sucesso: boolean) {
    const entry = this.logRepo.create({
      credencial_id: credencialId,
      orgao_id: orgaoId,
      ip: (ip || 'unknown').slice(0, 50),
      user_agent: (userAgent || '').slice(0, 500),
      acao,
      detalhes: JSON.stringify(detalhes),
      sucesso,
    });
    await this.logRepo.save(entry).catch(() => {/* nunca falhar por causa de log */});
  }

  async listarLogs(orgaoId: string, credencialId?: string, limit = 200) {
    const where: any = { orgao_id: orgaoId };
    if (credencialId) where.credencial_id = credencialId;
    return this.logRepo.find({
      where,
      relations: ['credencial'],
      order: { created_at: 'DESC' },
      take: limit,
    });
  }
}
