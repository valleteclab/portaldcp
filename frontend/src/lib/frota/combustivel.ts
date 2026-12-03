/** Nome legível do combustível: o pedido guarda a classe (ex.: DIESEL_S10_ADITIVADO), a tela mostra o nome. */
const ROTULOS: Record<string, string> = {
  GASOLINA: 'Gasolina', GASOLINA_COMUM: 'Gasolina comum', GASOLINA_ADITIVADA: 'Gasolina aditivada', ETANOL: 'Etanol',
  DIESEL: 'Diesel', DIESEL_S10: 'Diesel S10', DIESEL_S10_ADITIVADO: 'Diesel S10 aditivado', DIESEL_S500: 'Diesel S500',
  FLEX: 'Flex', GNV: 'GNV', ELETRICO: 'Elétrico', ARLA: 'Arla 32',
}

export function rotuloCombustivel(tipo: string | null | undefined): string {
  const t = String(tipo ?? '').trim()
  if (!t) return '—'
  return ROTULOS[t.toUpperCase()] ?? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase().replace(/_/g, ' ')
}
