import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { cotaDoItem, limiteDaSecretaria, secretariaAtendida } from '../contratos/secretarias-contrato';

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * De qual secretaria é o pedido: a informada; senão a do setor solicitante
 * (pelo código ou pelo nome do setor); senão a do setor do usuário.
 */
export async function secretariaDoPedido(
  manager: EntityManager,
  p: { orgaoId: string; unidadeIdInformada?: string | null; codigoSetor?: string | null; setorNome?: string | null; usuarioId?: string | null },
): Promise<{ id: string; nome: string } | null> {
  const unidade = async (id: string | null | undefined) => {
    if (!id) return null;
    const [u] = await manager.query(`SELECT id::text AS id, COALESCE(NULLIF(sigla, ''), nome) AS nome FROM unidades_orgao WHERE id::text = $1 AND orgao_id::text = $2`, [id, p.orgaoId]);
    return u ?? null;
  };
  if (p.unidadeIdInformada) {
    const u = await unidade(p.unidadeIdInformada);
    if (!u) throw new BadRequestException('A secretaria informada não é deste órgão.');
    return u;
  }
  if (p.codigoSetor || p.setorNome) {
    const [s] = await manager.query(
      `SELECT unidade_id::text AS unidade_id FROM setores
        WHERE orgao_id::text = $1 AND unidade_id IS NOT NULL AND (codigo = $2 OR lower(nome) = lower($3)) ORDER BY (codigo = $2) DESC LIMIT 1`,
      [p.orgaoId, p.codigoSetor ?? '', p.setorNome ?? ''],
    );
    if (s?.unidade_id) return unidade(s.unidade_id);
  }
  if (p.usuarioId) {
    const [s] = await manager.query(
      `SELECT s.unidade_id::text AS unidade_id FROM usuarios u JOIN setores s ON s.id::text = u.setor_id::text WHERE u.id::text = $1 AND s.unidade_id IS NOT NULL`,
      [p.usuarioId],
    ).catch(() => []);
    if (s?.unidade_id) return unidade(s.unidade_id);
  }
  return null;
}

/**
 * Quem pode pedir por qual secretaria. Usuário de uma secretaria só pede por
 * ela. Pede por qualquer uma: o login do órgão, o administrador e quem é da
 * secretaria principal (a prefeitura) ou não tem secretaria (setores gerais).
 */
async function podePedirPela(manager: EntityManager, usuarioId: string | null | undefined, secretariaId: string): Promise<{ pode: boolean; dele?: string }> {
  if (!usuarioId) return { pode: true };
  const [u] = await manager
    .query(
      `SELECT u.role::text AS role, s.unidade_id::text AS unidade_id, un.principal, COALESCE(NULLIF(un.sigla, ''), un.nome) AS nome
         FROM usuarios u LEFT JOIN setores s ON s.id::text = u.setor_id::text LEFT JOIN unidades_orgao un ON un.id = s.unidade_id
        WHERE u.id::text = $1`,
      [usuarioId],
    )
    .catch(() => []);
  if (!u || u.role === 'ADMIN' || !u.unidade_id || u.principal || u.unidade_id === secretariaId) return { pode: true };
  return { pode: false, dele: u.nome };
}

/**
 * A secretaria vem do USUÁRIO. Quem é de uma secretaria fica preso a ela;
 * `todas` = pode escolher (login do órgão, administrador, quem é da prefeitura
 * — a secretaria principal — ou de setor sem secretaria).
 */
export async function secretariaDoUsuario(manager: EntityManager, usuarioId: string | null | undefined): Promise<{ todas: boolean; secretaria: { id: string; nome: string } | null }> {
  if (!usuarioId) return { todas: true, secretaria: null };
  const [u] = await manager
    .query(
      `SELECT u.role::text AS role, s.unidade_id::text AS unidade_id, un.principal, COALESCE(NULLIF(un.sigla, ''), un.nome) AS nome
         FROM usuarios u LEFT JOIN setores s ON s.id::text = u.setor_id::text LEFT JOIN unidades_orgao un ON un.id = s.unidade_id
        WHERE u.id::text = $1`,
      [usuarioId],
    )
    .catch(() => []);
  const dele = u?.unidade_id ? { id: u.unidade_id as string, nome: u.nome as string } : null;
  if (!u || u.role === 'ADMIN' || !u.unidade_id || u.principal) return { todas: true, secretaria: dele };
  return { todas: false, secretaria: dele };
}

export type SituacaoSecretaria = {
  /** O contrato é controlado por secretaria? */
  exige: boolean;
  contrato: string | null;
  secretaria: { id: string; nome: string } | null;
  /** Quem pode pedir por qualquer secretaria (administrador, login do órgão, prefeitura) escolhe na tela. */
  pode_escolher: boolean;
  /** As secretarias que este contrato atende — as opções de quem pode escolher. */
  secretarias: Array<{ id: string; nome: string }>;
  problema: 'SEM_SECRETARIA' | 'NAO_ATENDE' | 'OUTRA_SECRETARIA' | null;
  mensagem: string | null;
};

/**
 * A mesma conferência de secretaria que o pedido sofre ao ser salvo, só que
 * ANTES: a tela chama ao escolher o contrato e o setor, para a pessoa não
 * preencher tudo e descobrir no fim. Não confere limite nem quantidade (dependem
 * dos itens); isso continua em `conferirSecretariaNoContrato`.
 */
export async function situacaoSecretariaNoContrato(
  manager: EntityManager,
  p: { orgaoId: string; contratoId: string; unidadeIdInformada?: string | null; codigoSetor?: string | null; setorNome?: string | null; usuarioId?: string | null },
): Promise<SituacaoSecretaria> {
  const [c] = await manager.query(
    `SELECT numero_contrato, unidade_id::text AS unidade_id, atende_todas, secretarias_atendidas FROM contratos WHERE id::text = $1 AND orgao_id::text = $2`,
    [p.contratoId, p.orgaoId],
  );
  if (!c?.unidade_id) return { exige: false, contrato: c?.numero_contrato ?? null, secretaria: null, pode_escolher: false, secretarias: [], problema: null, mensagem: null };
  const secretaria = await secretariaDoPedido(manager, { orgaoId: p.orgaoId, unidadeIdInformada: p.unidadeIdInformada, codigoSetor: p.codigoSetor, setorNome: p.setorNome, usuarioId: p.usuarioId });
  const pode_escolher = (await secretariaDoUsuario(manager, p.usuarioId)).todas;
  const todas: Array<{ id: string; nome: string }> = pode_escolher
    ? await manager.query(`SELECT id::text AS id, COALESCE(NULLIF(sigla, ''), nome) AS nome FROM unidades_orgao WHERE orgao_id::text = $1 ORDER BY 2`, [p.orgaoId])
    : [];
  const base = { exige: true, contrato: c.numero_contrato as string, secretaria, pode_escolher, secretarias: todas.filter((u) => secretariaAtendida(c, u.id)) };
  if (!secretaria) {
    const setor = (p.setorNome ?? '').trim();
    const oQueFazer = pode_escolher
      ? 'Escolha abaixo de qual secretaria é este pedido.'
      : 'Escolha um setor de uma secretaria ou peça ao administrador para ligar este setor à secretaria dele (Configurações > Setores).';
    return {
      ...base,
      problema: 'SEM_SECRETARIA',
      mensagem: setor
        ? `O contrato ${c.numero_contrato} é controlado por secretaria, e o setor "${setor}" não está ligado a nenhuma. ${oQueFazer}`
        : `O contrato ${c.numero_contrato} é controlado por secretaria. ${pode_escolher ? oQueFazer : 'Escolha um setor ligado a uma secretaria.'}`,
    };
  }
  if (!secretariaAtendida(c, secretaria.id)) {
    return { ...base, problema: 'NAO_ATENDE', mensagem: `O contrato ${c.numero_contrato} não atende a secretaria ${secretaria.nome}. ${pode_escolher ? 'Escolha uma das secretarias atendidas.' : 'Escolha outro contrato ou um setor de uma secretaria atendida.'}` };
  }
  const quem = await podePedirPela(manager, p.usuarioId, secretaria.id);
  if (!quem.pode) {
    return { ...base, problema: 'OUTRA_SECRETARIA', mensagem: `Você é da secretaria ${quem.dele} e não pode fazer pedido pela secretaria ${secretaria.nome}.` };
  }
  return { ...base, problema: null, mensagem: null };
}

const qtd = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });

/**
 * O contrato atende a secretaria do pedido, o pedido cabe no limite dela e
 * cada item cabe na quantidade que ela tem? Contrato sem secretaria dona não é
 * conferido (segue do órgão inteiro). Conta todo pedido não negado nem cancelado.
 */
export async function conferirSecretariaNoContrato(
  manager: EntityManager,
  p: {
    contratoId: string;
    secretaria: { id: string; nome: string } | null;
    valor: number;
    usuarioId?: string | null;
    itens?: Array<{ item_contrato_id?: string | null; quantidade: number; descricao?: string }>;
    excluirRequisicaoId?: string | null;
  },
): Promise<void> {
  const [c] = await manager.query(`SELECT numero_contrato, unidade_id::text AS unidade_id, atende_todas, secretarias_atendidas, secretarias_itens FROM contratos WHERE id::text = $1`, [p.contratoId]);
  if (!c?.unidade_id) return;
  // Contrato com secretarias: todo pedido é de uma secretaria (o "geral" é o da prefeitura, a principal)
  if (!p.secretaria) {
    throw new BadRequestException(`O contrato ${c.numero_contrato} é controlado por secretaria e o pedido não tem secretaria. Escolha um setor ligado a uma secretaria.`);
  }
  if (!secretariaAtendida(c, p.secretaria.id)) {
    throw new BadRequestException(`O contrato ${c.numero_contrato} não atende a secretaria ${p.secretaria.nome}.`);
  }
  const quem = await podePedirPela(manager, p.usuarioId, p.secretaria.id);
  if (!quem.pode) {
    throw new BadRequestException(`Você é da secretaria ${quem.dele} e não pode fazer pedido pela secretaria ${p.secretaria.nome}.`);
  }

  const fora = [p.contratoId, p.secretaria.id, p.excluirRequisicaoId ?? null];
  // Quantidade por item (a distribuição do contrato entre as secretarias)
  const porItem = new Map<string, { quantidade: number; descricao: string }>();
  for (const i of p.itens ?? []) {
    if (!i.item_contrato_id) continue;
    const a = porItem.get(i.item_contrato_id) ?? { quantidade: 0, descricao: String(i.descricao ?? '') };
    a.quantidade += Number(i.quantidade) || 0;
    porItem.set(i.item_contrato_id, a);
  }
  for (const [itemId, pedido] of porItem) {
    const cota = cotaDoItem(c.secretarias_itens, itemId, p.secretaria.id, c.unidade_id);
    if (cota === null) continue;
    const nome = pedido.descricao.slice(0, 60) || 'este item';
    if (cota.quantidade <= 0) {
      throw new BadRequestException(
        cota.geral
          ? `O item "${nome}" não tem quantidade geral neste contrato, e a secretaria ${p.secretaria.nome} não tem quantidade própria nele. Só com remanejamento no contrato.`
          : `A secretaria ${p.secretaria.nome} está com quantidade zero do item "${nome}" neste contrato. Só com remanejamento no contrato.`,
      );
    }
    // Própria: só os pedidos dela. Geral: os de todas as secretarias sem linha neste item (a dona incluída).
    const [{ usado }] = cota.geral
      ? await manager.query(
          `SELECT COALESCE(SUM(i.quantidade_solicitada), 0) AS usado FROM itens_requisicao i JOIN requisicoes r ON r.id = i.requisicao_id
            WHERE r.contrato_id::text = $1 AND r.status::text NOT IN ('NEGADA', 'CANCELADA') AND ($2::text IS NULL OR r.id::text <> $2) AND i.item_contrato_id::text = $3
              AND (r.unidade_id IS NULL OR NOT (r.unidade_id::text = ANY($4::text[])))`,
          [p.contratoId, p.excluirRequisicaoId ?? null, itemId, cota.comLinha],
        )
      : await manager.query(
          `SELECT COALESCE(SUM(i.quantidade_solicitada), 0) AS usado FROM itens_requisicao i JOIN requisicoes r ON r.id = i.requisicao_id
            WHERE r.contrato_id::text = $1 AND r.unidade_id::text = $2 AND r.status::text NOT IN ('NEGADA', 'CANCELADA') AND ($3::text IS NULL OR r.id::text <> $3) AND i.item_contrato_id::text = $4`,
          [...fora, itemId],
        );
    const resta = Math.round((cota.quantidade - Number(usado)) * 10000) / 10000;
    if (pedido.quantidade > resta + 0.00005) {
      const de = cota.geral ? `a quantidade geral do contrato, usada pela secretaria ${p.secretaria.nome}, é ${qtd(cota.quantidade)}` : `a secretaria ${p.secretaria.nome} tem ${qtd(cota.quantidade)} neste contrato`;
      throw new BadRequestException(`Item "${nome}": ${de}. Já pedido: ${qtd(Number(usado))}. Disponível: ${qtd(Math.max(0, resta))}. Este pedido: ${qtd(pedido.quantidade)}.`);
    }
  }

  const limite = limiteDaSecretaria(c, p.secretaria.id);
  if (limite === null) return;
  const [{ usado }] = await manager.query(
    `SELECT COALESCE(SUM(valor_total_estimado), 0) AS usado FROM requisicoes
      WHERE contrato_id::text = $1 AND unidade_id::text = $2 AND status::text NOT IN ('NEGADA', 'CANCELADA') AND ($3::text IS NULL OR id::text <> $3)`,
    fora,
  );
  const disponivel = Math.round((limite - Number(usado)) * 100) / 100;
  if (p.valor > disponivel + 0.005) {
    throw new BadRequestException(
      `Limite da secretaria ${p.secretaria.nome} neste contrato: ${brl(limite)}. Já pedido: ${brl(Number(usado))}. Disponível: ${brl(Math.max(0, disponivel))}. Este pedido: ${brl(p.valor)}.`,
    );
  }
}
