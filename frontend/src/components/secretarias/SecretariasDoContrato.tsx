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
  // Um tipo de limite por vez, para a tela ficar simples: nenhum, em reais ou por quantidade de cada item
  const [tipoLimite, setTipoLimite] = useState<"NENHUM" | "VALOR" | "ITEM">("NENHUM")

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
    setCotas(Object.fromEntries(cotasSalvas.map((c) => [`${c.item_contrato_id}|${c.unidade_id}`, String(c.quantidade).replace(".", ",")])))
    setTipoLimite(cotasSalvas.length ? "ITEM" : atendidas.some((a) => a.limite_valor != null) ? "VALOR" : "NENHUM")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto])

  // Quem aparece para receber limite: todas (contrato geral), a dona (só dela) ou as marcadas (lista)
  const linhas = useMemo(() => secretarias.filter((s) => (modo === "TODAS" ? true : modo === "DONA" ? s.id === dona : s.id === dona || marcadas.has(s.id))), [secretarias, modo, dona, marcadas])
  const somaLimites = linhas.reduce((t, s) => t + (Number(String(limites[s.id] ?? "").replace(",", ".")) || 0), 0)

  const somaDoItem = (itemId: string) => linhas.reduce((t, s) => t + (Number(String(cotas[`${itemId}|${s.id}`] ?? "").replace(",", ".")) || 0), 0)
  const itemEstoura = tipoLimite === "ITEM" && itens.some((i) => somaDoItem(i.id) > Number(i.quantidade_contratada ?? 0) + 0.00005)
  const valorEstoura = tipoLimite === "VALOR" && valor > 0 && somaLimites > valor + 0.005
  /** Divide o contratado de cada item em partes iguais entre as secretarias da grade (sobra fica com a primeira). */
  const dividirIgual = () => {
    const novo: Record<string, string> = {}
    for (const i of itens) {
      const total = Number(i.quantidade_contratada ?? 0); const n = linhas.length || 1
      const parte = Math.floor((total / n) * 100) / 100
      linhas.forEach((s, k) => { novo[`${i.id}|${s.id}`] = String(k === 0 ? Math.round((total - parte * (n - 1)) * 100) / 100 : parte).replace(".", ",") })
    }
    setCotas(novo)
  }

  if (!secretarias.length) return null

  const salvar = async (limpar = false) => {
    setSalvando(true)
    try {
      const corpo = limpar ? { unidade_id: null } : {
        unidade_id: dona, atende: modo,
        atendidas: linhas.map((s) => ({ unidade_id: s.id, limite_valor: tipoLimite === "VALOR" && String(limites[s.id] ?? "").trim() ? Number(String(limites[s.id]).replace(",", ".")) : null })),
        itens: tipoLimite !== "ITEM" ? [] : itens.flatMap((i) => linhas.map((s) => ({ item_contrato_id: i.id, unidade_id: s.id, quantidade: String(cotas[`${i.id}|${s.id}`] ?? "").trim() ? Number(String(cotas[`${i.id}|${s.id}`]).replace(",", ".")) : null }))),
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
                      <span className="block break-words font-medium">{i.descricao}</span>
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
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Secretarias do contrato</DialogTitle>
            <DialogDescription>Diga de quem é o contrato, quem pode usar e se há limite para cada secretaria. O pedido de fornecimento respeita o que for definido aqui.</DialogDescription>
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
                  <Label>Limite de cada secretaria</Label>
                  <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Tipo de limite">
                    {([["NENHUM", "Sem limite", "Cada uma pede até acabar o saldo do contrato"], ["VALOR", "Em reais", "Um orçamento para cada secretaria"], ["ITEM", "Por quantidade", "Quanto de cada item cada uma pode pedir"]] as const).map(([v, nome, texto]) => (
                      <button key={v} type="button" role="radio" aria-checked={tipoLimite === v} onClick={() => setTipoLimite(v)} disabled={v === "ITEM" && !itens.length}
                        className={`rounded-lg border px-3 py-2 text-left text-sm disabled:opacity-50 ${tipoLimite === v ? "border-blue-600 bg-blue-50" : "border-slate-200 hover:border-slate-300"}`}>
                        <span className="font-semibold">{nome}</span><span className="block text-xs text-muted-foreground">{texto}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {tipoLimite === "VALOR" && (
                  <div className="space-y-2 rounded-lg border bg-slate-50 p-3">
                    <p className="text-sm">Digite o orçamento de cada secretaria. Quem ficar em branco não tem limite próprio.</p>
                    <ul className="space-y-2">
                      {linhas.map((s) => (
                        <li key={s.id} className="flex items-center gap-3">
                          <span className="w-40 shrink-0 text-sm font-medium">{s.sigla || s.nome}</span>
                          <span className="text-sm text-muted-foreground">R$</span>
                          <Input inputMode="decimal" placeholder="Sem limite" className="bg-white" aria-label={`Limite de ${s.sigla || s.nome}`} value={limites[s.id] ?? ""} onChange={(e) => setLimites({ ...limites, [s.id]: e.target.value })} />
                        </li>
                      ))}
                    </ul>
                    <p className={`text-sm ${valorEstoura ? "font-semibold text-red-600" : "text-muted-foreground"}`}>
                      Distribuído: {brl(somaLimites)} de {brl(valor)}{valorEstoura ? " — passa do valor do contrato" : ""}
                    </p>
                  </div>
                )}

                {tipoLimite === "ITEM" && (
                  <div className="space-y-3 rounded-lg border bg-slate-50 p-3">
                    <div className="space-y-1 text-sm">
                      <p>Digite quanto de cada item cada secretaria pode pedir.</p>
                      <p className="text-muted-foreground">
                        A coluna <b>{nomeDe(dona)} (geral)</b> é a parte de uso comum: vale para a própria {nomeDe(dona)} e para toda secretaria que ficar em branco no item.
                        Se a geral também ficar em branco, quem não tem quantidade não consegue pedir aquele item.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="outline" size="sm" className="bg-white" onClick={dividirIgual}>Dividir igualmente</Button>
                      <Button type="button" variant="outline" size="sm" className="bg-white" onClick={() => setCotas({})}>Limpar tudo</Button>
                    </div>
                    <div className="max-h-[45vh] overflow-auto rounded border bg-white">
                      <table className="w-full text-sm">
                        <thead className="sticky top-0 bg-slate-100 text-xs">
                          <tr>
                            <th className="px-3 py-2 text-left font-semibold">Item</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Contratado</th>
                            {linhas.map((s) => <th key={s.id} className="whitespace-nowrap px-2 py-2 text-right font-semibold">{s.sigla || s.nome}{s.id === dona ? " (geral)" : ""}</th>)}
                            <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Falta distribuir</th>
                          </tr>
                        </thead>
                        <tbody>
                          {itens.map((i) => {
                            const total = Number(i.quantidade_contratada ?? 0)
                            const falta = Math.round((total - somaDoItem(i.id)) * 10000) / 10000
                            return (
                              <tr key={i.id} className="border-t align-top">
                                <td className="px-3 py-2">
                                  <span className="block break-words">{i.descricao}</span>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-right">{num(total)} <span className="text-xs text-muted-foreground">{String(i.unidade_medida ?? "").toLowerCase()}</span></td>
                                {linhas.map((s) => (
                                  <td key={s.id} className="px-1 py-1.5 text-right">
                                    <input inputMode="decimal" placeholder="—" aria-label={`${i.descricao} — ${s.sigla || s.nome}`} className="h-9 w-24 rounded border border-input px-2 text-right text-sm"
                                      value={cotas[`${i.id}|${s.id}`] ?? ""} onChange={(e) => setCotas({ ...cotas, [`${i.id}|${s.id}`]: e.target.value })} />
                                  </td>
                                ))}
                                <td className={`whitespace-nowrap px-3 py-2 text-right font-medium ${falta < -0.00005 ? "text-red-600" : falta > 0.00005 ? "text-amber-700" : "text-emerald-700"}`}>
                                  {falta < -0.00005 ? `${num(-falta)} a mais` : falta > 0.00005 ? num(falta) : "Tudo distribuído"}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    {itemEstoura && <p className="text-sm font-semibold text-red-600">Há item com mais quantidade distribuída do que o contratado.</p>}
                  </div>
                )}
              </>
            )}
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {contrato.unidade_id ? <Button variant="ghost" className="text-red-600" disabled={salvando} onClick={() => salvar(true)}>Remover secretaria</Button> : <span />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setAberto(false)}>Cancelar</Button>
              <Button onClick={() => salvar()} disabled={salvando || !dona || itemEstoura || valorEstoura}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
