import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { limiteDaSecretaria, secretariaAtendida } from '../contratos/secretarias-contrato';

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
 * O contrato atende a secretaria do pedido e o pedido cabe no limite dela?
 * Contrato sem secretaria dona não é conferido (segue do órgão inteiro).
 * Conta no limite todo pedido que não foi negado nem cancelado.
 */
export async function conferirSecretariaNoContrato(
  manager: EntityManager,
  p: { contratoId: string; secretaria: { id: string; nome: string } | null; valor: number; excluirRequisicaoId?: string | null },
): Promise<void> {
  const [c] = await manager.query(`SELECT numero_contrato, unidade_id::text AS unidade_id, atende_todas, secretarias_atendidas FROM contratos WHERE id::text = $1`, [p.contratoId]);
  if (!c?.unidade_id) return;
  if (!secretariaAtendida(c, p.secretaria?.id)) {
    throw new BadRequestException(
      p.secretaria
        ? `O contrato ${c.numero_contrato} não atende a secretaria ${p.secretaria.nome}.`
        : `O contrato ${c.numero_contrato} é restrito a algumas secretarias e o pedido não tem secretaria. Escolha um setor ligado a uma secretaria.`,
    );
  }
  const limite = limiteDaSecretaria(c, p.secretaria?.id);
  if (limite === null || !p.secretaria) return;
  const [{ usado }] = await manager.query(
    `SELECT COALESCE(SUM(valor_total_estimado), 0) AS usado FROM requisicoes
      WHERE contrato_id::text = $1 AND unidade_id::text = $2 AND status::text NOT IN ('NEGADA', 'CANCELADA') AND ($3::text IS NULL OR id::text <> $3)`,
    [p.contratoId, p.secretaria.id, p.excluirRequisicaoId ?? null],
  );
  const disponivel = Math.round((limite - Number(usado)) * 100) / 100;
  if (p.valor > disponivel + 0.005) {
    throw new BadRequestException(
      `Limite da secretaria ${p.secretaria.nome} neste contrato: ${brl(limite)}. Já pedido: ${brl(Number(usado))}. Disponível: ${brl(Math.max(0, disponivel))}. Este pedido: ${brl(p.valor)}.`,
    );
  }
}
