/**
 * Relatório mensal de abastecimentos (pedido × liberado × abastecido): tipos do
 * que a API devolve e a folha de impressão — usada pelo gestor e pelo posto.
 * A impressão abre uma janela só com o relatório; "Salvar como PDF" é do navegador.
 */

export interface LinhaRelatorioAbastecimento {
  codigo: string
  situacao: 'ABASTECIDO' | 'AGUARDANDO'
  data: string | null
  hora: string | null
  solicitante: string
  cargo: string
  placa: string
  veiculo: string
  combustivel: string
  pedido: number
  liberado: number
  abastecido: number
  diferenca: number
  preco_litro: number
  valor: number
  atendente: string
  km: number | null
  autorizado_por: string
}

export interface SubtotalRelatorio { nome: string; abastecimentos: number; pedido: number; liberado: number; abastecido: number; valor: number }

export interface RelatorioAbastecimentos {
  mes: string
  orgao_nome?: string
  posto_nome?: string
  linhas: LinhaRelatorioAbastecimento[]
  por_solicitante: SubtotalRelatorio[]
  por_veiculo: SubtotalRelatorio[]
  totais: { abastecimentos: number; aguardando: number; pedido: number; liberado: number; abastecido: number; diferenca: number; valor: number }
}

/** Mês corrente ('AAAA-MM') em Brasília — `toISOString()` daria o de UTC. */
export function mesAtualBrasil(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7)
}

export const litrosBR = (n: number, casas = 3) => `${(Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}`
export const reaisBR = (n: number) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const diaBR = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '')
export const mesPorExtenso = (mes: string) => {
  const [ano, m] = mes.split('-')
  const nomes = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  return `${nomes[Number(m) - 1] ?? m} de ${ano}`
}

const esc = (t: unknown) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/** HTML completo da folha (A4 paisagem). `doPosto`: sem a coluna "pedido" e sem as que aguardam. */
export function htmlRelatorioAbastecimentos(rel: RelatorioAbastecimentos, doPosto = false): string {
  const t = rel.totais
  const linhas = rel.linhas.map((l) => {
    const ab = l.situacao === 'ABASTECIDO'
    return `<tr${ab ? '' : ' class="aguarda"'}>
<td>${diaBR(l.data)}${l.hora ? `<br><small>${l.hora}</small>` : ''}</td><td>${esc(l.codigo)}</td>
<td>${esc(l.solicitante)}${l.cargo ? `<br><small>${esc(l.cargo)}</small>` : ''}</td>
<td>${esc(l.placa)}${l.veiculo ? `<br><small>${esc(l.veiculo)}</small>` : ''}</td><td>${esc(l.combustivel)}</td>
${doPosto ? '' : `<td class="n">${litrosBR(l.pedido)}</td>`}<td class="n">${litrosBR(l.liberado)}</td>
<td class="n b">${ab ? litrosBR(l.abastecido) : '<small>aguardando</small>'}</td><td class="n${ab && l.diferenca > 0.0005 ? ' dif' : ''}">${ab ? litrosBR(l.diferenca) : ''}</td>
<td class="n">${l.preco_litro ? (Number(l.preco_litro)).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : ''}</td><td class="n b">${ab ? reaisBR(l.valor) : ''}</td>
<td>${esc(l.atendente)}</td><td class="n">${l.km != null ? Number(l.km).toLocaleString('pt-BR') : ''}</td></tr>`
  }).join('\n')
  const bloco = (titulo: string, itens: SubtotalRelatorio[]) => `<div class="bloco"><h2>${titulo}</h2><table><thead><tr><th>${titulo === 'Por veículo' ? 'Veículo' : 'Solicitante'}</th><th class="n">Abast.</th>${doPosto ? '' : '<th class="n">Pedido (L)</th>'}<th class="n">Liberado (L)</th><th class="n">Abastecido (L)</th><th class="n">Valor</th></tr></thead><tbody>
${itens.map((s) => `<tr><td>${esc(s.nome)}</td><td class="n">${s.abastecimentos}</td>${doPosto ? '' : `<td class="n">${litrosBR(s.pedido)}</td>`}<td class="n">${litrosBR(s.liberado)}</td><td class="n b">${litrosBR(s.abastecido)}</td><td class="n b">${reaisBR(s.valor)}</td></tr>`).join('')}
</tbody></table></div>`
  const colsAntes = 5
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Abastecimentos ${esc(rel.mes)}</title>
<style>
@page{size:A4 landscape;margin:12mm}
*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#111;font-size:11px;margin:0;padding:16px}
h1{font-size:17px;margin:0}h2{font-size:12px;margin:0 0 4px}.sub{color:#444;margin:2px 0 10px}
.resumo{display:flex;gap:8px;margin:0 0 10px;flex-wrap:wrap}.resumo div{border:1px solid #bbb;border-radius:6px;padding:6px 10px;min-width:120px}
.resumo span{display:block;color:#555;font-size:10px}.resumo b{font-size:14px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:3px 5px;text-align:left;vertical-align:top}
th{background:#eee;font-size:10px}td.n,th.n{text-align:right;white-space:nowrap}.b{font-weight:700}small{color:#555;font-size:9px}
tr.aguarda td{color:#666;font-style:italic}td.dif{color:#b45309;font-weight:700}tfoot td{background:#f3f3f3;font-weight:700}
.blocos{display:flex;gap:14px;margin-top:12px;align-items:flex-start}.bloco{flex:1}
.rodape{margin-top:10px;color:#555;font-size:9px}thead{display:table-header-group}tr{page-break-inside:avoid}
@media print{body{padding:0}.nao-imprime{display:none}}
.nao-imprime{margin:0 0 10px}button{font-size:13px;padding:6px 14px;cursor:pointer}
</style></head><body>
<div class="nao-imprime"><button onclick="window.print()">Imprimir ou salvar em PDF</button></div>
<h1>Relatório de abastecimentos — ${esc(mesPorExtenso(rel.mes))}</h1>
<p class="sub">${esc(rel.orgao_nome || '')}${rel.posto_nome ? ` · ${esc(rel.posto_nome)}` : ''}</p>
<div class="resumo">
<div><span>Abastecimentos</span><b>${t.abastecimentos}</b></div>
${doPosto ? '' : `<div><span>Pedido</span><b>${litrosBR(t.pedido)} L</b></div>`}
<div><span>Liberado</span><b>${litrosBR(t.liberado)} L</b></div>
<div><span>Abastecido</span><b>${litrosBR(t.abastecido)} L</b></div>
<div><span>Liberado e não abastecido</span><b>${litrosBR(t.diferenca)} L</b></div>
<div><span>Valor</span><b>${reaisBR(t.valor)}</b></div>
${!doPosto && t.aguardando ? `<div><span>Aguardando abastecimento</span><b>${t.aguardando}</b></div>` : ''}
</div>
<table><thead><tr><th>Data</th><th>Requisição</th><th>Solicitante</th><th>Veículo</th><th>Combustível</th>${doPosto ? '' : '<th class="n">Pedido (L)</th>'}<th class="n">Liberado (L)</th><th class="n">Abastecido (L)</th><th class="n">Diferença (L)</th><th class="n">Preço/L</th><th class="n">Valor</th><th>Atendente</th><th class="n">Km</th></tr></thead>
<tbody>${linhas || `<tr><td colspan="${doPosto ? 12 : 13}">Nenhum abastecimento neste mês.</td></tr>`}</tbody>
<tfoot><tr><td colspan="${colsAntes}">Total abastecido</td>${doPosto ? '' : `<td class="n">${litrosBR(t.pedido)}</td>`}<td class="n">${litrosBR(t.liberado)}</td><td class="n">${litrosBR(t.abastecido)}</td><td class="n">${litrosBR(t.diferenca)}</td><td></td><td class="n">${reaisBR(t.valor)}</td><td colspan="2"></td></tr></tfoot></table>
<div class="blocos">${bloco('Por solicitante', rel.por_solicitante)}${bloco('Por veículo', rel.por_veiculo)}</div>
<p class="rodape">Diferença = litros liberados que não entraram no tanque; voltam ao saldo do solicitante e do contrato. Mês de referência: o do pedido. Emitido em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.</p>
</body></html>`
}

/**
 * Mostra o relatório numa janela própria, pronto para imprimir. Passe a `janela`
 * aberta ainda no clique (antes de esperar a rede) — aberta depois, o navegador
 * a bloqueia como pop-up. Devolve false se não havia janela.
 */
export function abrirRelatorioAbastecimentos(rel: RelatorioAbastecimentos, doPosto = false, janela: Window | null = window.open('', '_blank')): boolean {
  const w = janela
  if (!w) return false
  w.document.open()
  w.document.write(htmlRelatorioAbastecimentos(rel, doPosto))
  w.document.close()
  return true
}

/** Salva a planilha que a API devolveu. */
export function baixarArquivo(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
