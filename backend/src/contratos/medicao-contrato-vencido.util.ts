/**
 * Medição em contrato vencido/encerrado: o serviço prestado DENTRO da vigência
 * pode ser medido depois do vencimento (058/2023 P&F: vigência até 05/12/2026,
 * vencido automaticamente em 06/12, faltava medir 01–05/12). Período que passa
 * do fim da vigência continua recusado.
 */

/** 'AAAA-MM-DD' de uma data (string ou Date), sem fuso. */
function dia(valor: string | Date | null | undefined): string | null {
  if (!valor) return null;
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  const m = String(valor).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export type DecisaoMedicaoVencido =
  | { permitido: true }
  | { permitido: false; motivo: string };

export function medicaoPermitidaEmContratoVencido(
  contrato: { numero_contrato?: string; data_vigencia_fim?: string | Date | null },
  periodoFim: string | Date | null | undefined,
): DecisaoMedicaoVencido {
  const fimVigencia = dia(contrato.data_vigencia_fim);
  const fimPeriodo = dia(periodoFim);
  const brasil = (d: string) => d.split('-').reverse().join('/');
  if (!fimVigencia) {
    return { permitido: false, motivo: `Contrato ${contrato.numero_contrato || ''} vencido e sem data de fim de vigência.` };
  }
  if (!fimPeriodo) {
    return {
      permitido: false,
      motivo: `Contrato ${contrato.numero_contrato || ''} vencido em ${brasil(fimVigencia)}: informe o período da medição (até ${brasil(fimVigencia)}).`,
    };
  }
  if (fimPeriodo > fimVigencia) {
    return {
      permitido: false,
      motivo:
        `Contrato ${contrato.numero_contrato || ''} vencido em ${brasil(fimVigencia)}: o período da medição termina em ${brasil(fimPeriodo)}, ` +
        `depois da vigência. Só é possível medir serviço prestado até ${brasil(fimVigencia)}.`,
    };
  }
  return { permitido: true };
}
