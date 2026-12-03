"use client"

/**
 * Secretarias do contrato: a dona, quem ele atende e o limite (orçamento) de
 * cada secretaria. Etapa 1: só registra — ainda não trava consumo. Não aparece
 * em órgão sem secretarias cadastradas.
 */
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { API_URL, authFetch } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Landmark, Loader2 } from "lucide-react"
import { useSecretarias } from "./SecretariasCard"

type Modo = "TODAS" | "DONA" | "LISTA"
interface Atendida { unidade_id: string; limite_valor: number | null }
interface CotaItem { item_contrato_id: string; unidade_id: string; quantidade: number }
interface ItemDoContrato { id: string; descricao?: string; unidade_medida?: string; quantidade_contratada?: number | string }
export interface ContratoComSecretarias { id: string; orgao_id?: string; valor_global?: number | string; unidade_id?: string | null; atende_todas?: boolean; secretarias_atendidas?: Atendida[] | null; secretarias_itens?: CotaItem[] | null; itens?: ItemDoContrato[] | null }
const num = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 4 })

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const MODOS: Array<{ valor: Modo; nome: string; texto: string }> = [
  { valor: "TODAS", nome: "Todas as secretarias", texto: "Contrato geral, no CNPJ da prefeitura" },
  { valor: "DONA", nome: "Só a secretaria dona", texto: "Contrato de uma secretaria ou fundo" },
  { valor: "LISTA", nome: "Algumas secretarias", texto: "A dona e as que você marcar" },
]

export function SecretariasDoContrato({ contrato, orgaoId, onSalvo }: { contrato: ContratoComSecretarias; orgaoId: string | null | undefined; onSalvo: () => void }) {
  const { secretarias } = useSecretarias(orgaoId)
  const [aberto, setAberto] = useState(false)
  const [dona, setDona] = useState("")
  const [modo, setModo] = useState<Modo>("DONA")
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [limites, setLimites] = useState<Record<string, string>>({})
  const [salvando, setSalvando] = useState(false)

  // Quanto cada secretaria já pediu neste contrato
  const [consumo, setConsumo] = useState<Array<{ unidade_id: string | null; pedidos: number; valor: number }>>([])
  const [consumoItens, setConsumoItens] = useState<Array<{ item_contrato_id: string; unidade_id: string | null; quantidade: number }>>([])
  const [cotas, setCotas] = useState<Record<string, string>>({})
  const itens = contrato.itens ?? []
  const cotasSalvas = contrato.secretarias_itens ?? []
  useEffect(() => {
    if (!contrato.unidade_id) { setConsumo([]); setConsumoItens([]); return }
    authFetch(`${API_URL}/api/contratos/${contrato.id}/secretarias/consumo`)
      .then(async (r) => { const j = r.ok ? await r.json() : null; setConsumo(j?.valores ?? []); setConsumoItens(j?.itens ?? []) })
      .catch(() => { setConsumo([]); setConsumoItens([]) })
  }, [contrato.id, contrato.unidade_id, contrato.secretarias_atendidas, contrato.secretarias_itens])
  const pedidoDe = (id: string) => consumo.find((c) => c.unidade_id === id)?.valor ?? 0

  const nomeDe = (id?: string | null) => { const s = secretarias.find((x) => x.id === id); return s ? s.sigla || s.nome : "—" }
  const atendidas = contrato.secretarias_atendidas ?? []
  const valor = Number(contrato.valor_global) || 0

  useEffect(() => {
    if (!aberto) return
    const d = contrato.unidade_id || ""
    setDona(d)
    setModo(!d ? (secretarias.find((s) => s.principal) ? "TODAS" : "DONA") : contrato.atende_todas ? "TODAS" : atendidas.length > 1 ? "LISTA" : "DONA")
    setMarcadas(new Set(atendidas.map((a) => a.unidade_id)))
    setLimites(Object.fromEntries(atendidas.filter((a) => a.limite_valor != null).map((a) => [a.unidade_id, String(a.limite_valor)])))
    setCotas(Object.fromEntries(cotasSalvas.map((c) => [`${c.item_contrato_id}|${c.unidade_id}`, String(c.quantidade)])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto])

  // Quem aparece para receber limite: todas (contrato geral), a dona (só dela) ou as marcadas (lista)
  const linhas = useMemo(() => secretarias.filter((s) => (modo === "TODAS" ? true : modo === "DONA" ? s.id === dona : s.id === dona || marcadas.has(s.id))), [secretarias, modo, dona, marcadas])
  const somaLimites = linhas.reduce((t, s) => t + (Number(String(limites[s.id] ?? "").replace(",", ".")) || 0), 0)

  const somaDoItem = (itemId: string) => linhas.reduce((t, s) => t + (Number(String(cotas[`${itemId}|${s.id}`] ?? "").replace(",", ".")) || 0), 0)
  const itemEstoura = itens.some((i) => somaDoItem(i.id) > Number(i.quantidade_contratada ?? 0) + 0.00005)

  if (!secretarias.length) return null

  const salvar = async (limpar = false) => {
    setSalvando(true)
    try {
      const corpo = limpar ? { unidade_id: null } : {
        unidade_id: dona, atende: modo,
        atendidas: linhas.map((s) => ({ unidade_id: s.id, limite_valor: String(limites[s.id] ?? "").trim() ? Number(String(limites[s.id]).replace(",", ".")) : null })),
        itens: itens.flatMap((i) => linhas.map((s) => ({ item_contrato_id: i.id, unidade_id: s.id, quantidade: String(cotas[`${i.id}|${s.id}`] ?? "").trim() ? Number(String(cotas[`${i.id}|${s.id}`]).replace(",", ".")) : null }))),
      }
      const r = await authFetch(`${API_URL}/api/contratos/${contrato.id}/secretarias`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) })
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.message || "Não foi possível salvar.")
      setAberto(false); onSalvo(); toast.success("Secretarias do contrato atualizadas.")
    } catch (e) { toast.error((e as Error).message) } finally { setSalvando(false) }
  }

  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Landmark className="h-5 w-5" />Secretarias</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {!contrato.unidade_id ? (
          <p className="text-sm text-gray-500">Sem secretaria definida: o contrato é do órgão inteiro.</p>
        ) : (
          <>
            <div><p className="text-sm text-gray-500">Secretaria dona</p><p className="font-medium">{nomeDe(contrato.unidade_id)}</p></div>
            <div>
              <p className="text-sm text-gray-500">Atende</p>
              <p className="font-medium">{contrato.atende_todas ? "Todas as secretarias" : atendidas.map((a) => nomeDe(a.unidade_id)).join(", ") || nomeDe(contrato.unidade_id)}</p>
            </div>
            {(atendidas.some((a) => a.limite_valor != null) || consumo.some((c) => c.unidade_id)) && (
              <div>
                <p className="text-sm text-gray-500">Pedido por secretaria</p>
                <ul className="space-y-1 text-sm">
                  {secretarias.filter((s) => pedidoDe(s.id) > 0 || atendidas.some((a) => a.unidade_id === s.id && a.limite_valor != null)).map((s) => {
                    const limite = atendidas.find((a) => a.unidade_id === s.id)?.limite_valor ?? null
                    const usado = pedidoDe(s.id)
                    return (
                      <li key={s.id}>
                        <span className="font-medium">{s.sigla || s.nome}:</span> {brl(usado)}{limite != null ? <> de <b>{brl(Number(limite))}</b> <span className={usado >= Number(limite) ? "text-red-600" : "text-gray-500"}>(restam {brl(Math.max(0, Number(limite) - usado))})</span></> : <span className="text-gray-500"> · sem limite próprio</span>}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {cotasSalvas.length > 0 && (
              <div>
                <p className="text-sm text-gray-500">Quantidade por item</p>
                <ul className="space-y-1 text-sm">
                  {itens.filter((i) => cotasSalvas.some((c) => c.item_contrato_id === i.id)).map((i) => (
                    <li key={i.id}>
                      <span className="font-medium">{String(i.descricao ?? "").slice(0, 40)}:</span>{" "}
                      {cotasSalvas.filter((c) => c.item_contrato_id === i.id).map((c) => {
                        const geral = c.unidade_id === contrato.unidade_id
                        // a quantidade da dona é a geral: conta os pedidos de todas as secretarias sem linha própria no item
                        const comLinha = new Set(cotasSalvas.filter((x) => x.item_contrato_id === i.id && x.unidade_id !== contrato.unidade_id).map((x) => x.unidade_id))
                        const usado = consumoItens.filter((x) => x.item_contrato_id === i.id && (geral ? !x.unidade_id || !comLinha.has(x.unidade_id) : x.unidade_id === c.unidade_id)).reduce((t, x) => t + x.quantidade, 0)
                        return `${geral ? "Geral" : nomeDe(c.unidade_id)} ${num(usado)} de ${num(c.quantidade)}`
                      }).join(" · ")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        <Button variant="outline" size="sm" aria-label="Definir as secretarias do contrato" onClick={() => setAberto(true)}>{contrato.unidade_id ? "Alterar" : "Definir secretaria"}</Button>
      </CardContent>

      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Secretarias do contrato</DialogTitle>
            <DialogDescription>Quem é a dona, quem pode consumir e, se quiser, o limite de cada secretaria. O pedido de fornecimento confere as duas coisas: se o contrato atende a secretaria e se cabe no limite dela.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ctr-dona">Secretaria dona *</Label>
              <select id="ctr-dona" className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm" value={dona}
                onChange={(e) => { const id = e.target.value; setDona(id); setModo(secretarias.find((s) => s.id === id)?.principal ? "TODAS" : "DONA") }}>
                <option value="">Selecione...</option>
                {secretarias.map((s) => <option key={s.id} value={s.id}>{s.sigla ? `${s.sigla} — ` : ""}{s.nome}{s.principal ? " (principal)" : ""}</option>)}
              </select>
            </div>
            {dona && (
              <>
                <div className="space-y-2">
                  <Label>Atende</Label>
                  <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Quem o contrato atende">
                    {MODOS.map((m) => (
                      <button key={m.valor} type="button" role="radio" aria-checked={modo === m.valor} onClick={() => setModo(m.valor)}
                        className={`rounded-lg border px-3 py-2 text-left text-sm ${modo === m.valor ? "border-blue-600 bg-blue-50" : "border-slate-200 hover:border-slate-300"}`}>
                        <span className="font-semibold">{m.nome}</span><span className="block text-xs text-muted-foreground">{m.texto}</span>
                      </button>
                    ))}
                  </div>
                </div>
                {modo === "LISTA" && (
                  <div className="space-y-1">
                    <Label>Quais secretarias, além da dona</Label>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {secretarias.filter((s) => s.id !== dona).map((s) => (
                        <label key={s.id} className="flex items-center gap-2 text-sm">
                          <input type="checkbox" checked={marcadas.has(s.id)} onChange={() => setMarcadas((m) => { const n = new Set(m); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n })} />
                          {s.sigla || s.nome}
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  <Label>Limite por secretaria (opcional)</Label>
                  <p className="text-xs text-muted-foreground">O orçamento de cada uma dentro deste contrato de {brl(valor)}. Em branco = sem limite próprio.</p>
                  <ul className="space-y-1">
                    {linhas.map((s) => (
                      <li key={s.id} className="flex items-center gap-3">
                        <span className="w-28 shrink-0 truncate text-sm font-medium">{s.sigla || s.nome}</span>
                        <Input inputMode="decimal" placeholder="Sem limite" aria-label={`Limite de ${s.sigla || s.nome}`} value={limites[s.id] ?? ""} onChange={(e) => setLimites({ ...limites, [s.id]: e.target.value })} />
                      </li>
                    ))}
                  </ul>
                  {somaLimites > 0 && <p className={`text-xs ${valor > 0 && somaLimites > valor + 0.005 ? "text-red-600" : "text-muted-foreground"}`}>Soma dos limites: {brl(somaLimites)}{valor > 0 && somaLimites > valor + 0.005 ? " — passa do valor do contrato" : ""}</p>}
                </div>
                {itens.length > 0 && (
                  <div className="space-y-2">
                    <Label>Quantidade por item (opcional)</Label>
                    <p className="text-xs text-muted-foreground">A secretaria com quantidade usa só a dela. As que ficarem em branco usam a quantidade da secretaria dona (a geral). Se a dona também estiver em branco naquele item, elas não pedem — só mudando aqui (remanejamento). Item todo em branco fica livre.</p>
                    <div className="max-h-64 overflow-auto rounded border">
                      <table className="w-full text-sm">
                        <thead className="sticky top-0 bg-slate-50 text-xs">
                          <tr>
                            <th className="px-2 py-1 text-left font-semibold">Item</th>
                            <th className="px-2 py-1 text-right font-semibold">Contratado</th>
                            {linhas.map((s) => <th key={s.id} className="px-2 py-1 text-right font-semibold">{s.sigla || s.nome}{s.id === dona ? " (geral)" : ""}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {itens.map((i) => {
                            const estoura = somaDoItem(i.id) > Number(i.quantidade_contratada ?? 0) + 0.00005
                            return (
                              <tr key={i.id} className="border-t">
                                <td className="max-w-[180px] truncate px-2 py-1" title={i.descricao}>{i.descricao}</td>
                                <td className={`whitespace-nowrap px-2 py-1 text-right ${estoura ? "font-semibold text-red-600" : ""}`}>{num(Number(i.quantidade_contratada ?? 0))}</td>
                                {linhas.map((s) => (
                                  <td key={s.id} className="px-1 py-1">
                                    <input inputMode="decimal" aria-label={`${i.descricao} — ${s.sigla || s.nome}`} className="h-8 w-20 rounded border border-input px-2 text-right text-sm"
                                      value={cotas[`${i.id}|${s.id}`] ?? ""} onChange={(e) => setCotas({ ...cotas, [`${i.id}|${s.id}`]: e.target.value })} />
                                  </td>
                                ))}
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    {itemEstoura && <p className="text-xs text-red-600">Há item com soma maior que o contratado.</p>}
                  </div>
                )}
              </>
            )}
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {contrato.unidade_id ? <Button variant="ghost" className="text-red-600" disabled={salvando} onClick={() => salvar(true)}>Remover secretaria</Button> : <span />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setAberto(false)}>Cancelar</Button>
              <Button onClick={() => salvar()} disabled={salvando || !dona || itemEstoura || (valor > 0 && somaLimites > valor + 0.005)}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
