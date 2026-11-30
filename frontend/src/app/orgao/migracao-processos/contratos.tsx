"use client"

/**
 * Migração › Contratos: busca no PNCP os contratos que o órgão já assinou e
 * importa os escolhidos. Cada um entra na situação de hoje (vigente, encerrado
 * ou rescindido), com o PDF publicado e ligado ao processo de origem — que é
 * importado junto quando ainda não está no sistema.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { AlertCircle, CheckCircle2, DownloadCloud, ExternalLink, Loader2, Search, XCircle } from "lucide-react"
import { API_URL, authFetch } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"

interface Linha {
  numero_controle: string
  numero: string
  tipo: string
  categoria: string
  unidade: string
  fornecedor: string
  fornecedor_documento: string
  objeto: string
  valor: number
  assinatura: string | null
  vigencia_inicio: string | null
  vigencia_fim: string | null
  vigente: boolean
  receita: boolean
  processo: string
  numero_controle_compra: string | null
  processo_importado: { licitacao_id: string; numero_processo: string } | null
  link: string
  importavel: boolean
  motivo: string | null
  possivel_duplicado: { id: string; numero: string; motivo: string } | null
  ja_importado: { contrato_id: string; numero_contrato: string } | null
}
interface Busca { id: string; cnpj: string; ano: number; status: "EXECUTANDO" | "CONCLUIDA"; lidos: number; falha: string | null; linhas: Linha[] }
interface Resumo { situacao: string; itens: number; itens_da_licitacao: boolean; anexos: number; termos: number; licitacao_id: string | null; numero_processo: string | null; fase_processo: string | null; avisos: string[] }
interface ItemImportacao { numero_controle: string; status: "NA_FILA" | "IMPORTANDO" | "IMPORTADO" | "FALHOU"; mensagem: string | null; contrato_id: string | null; numero_contrato: string | null; resumo: Resumo | null }
interface Importacao { id: string; status: "EXECUTANDO" | "CONCLUIDA"; total: number; feitas: number; itens: ItemImportacao[] }
interface Historico { id: string; numero_controle_pncp: string; contrato_id: string; numero_contrato: string; importado_por: string | null; importado_em: string; resumo: Resumo | null }

const brl = (v: number) => (v ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—")
const dataBr = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—")
const cnpjBr = (c: string) => c.replace(/\D/g, "").replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2}).*$/, "$1.$2.$3/$4-$5")
const SITUACAO: Record<string, string> = { VIGENTE: "vigente", ENCERRADO: "encerrado", RESCINDIDO: "rescindido" }
type Filtro = "TODOS" | "VIGENTES"

async function pedir<T>(caminho: string, corpo?: unknown): Promise<T> {
  const r = await authFetch(`${API_URL}/api/migracao-processos${caminho}`, corpo === undefined ? undefined : { method: "POST", body: JSON.stringify(corpo) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(Array.isArray(j?.message) ? j.message.join(" ") : j?.message || "Não foi possível concluir.")
  return j as T
}

export function AbaContratos() {
  const [maxPorVez, setMaxPorVez] = useState(60)
  const [cnpj, setCnpj] = useState("")
  const [ano, setAno] = useState(String(new Date().getFullYear()))
  const [busca, setBusca] = useState<Busca | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [importacao, setImportacao] = useState<Importacao | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [confirmar, setConfirmar] = useState(false)
  const [historico, setHistorico] = useState<Historico[]>([])
  const [unidade, setUnidade] = useState("")
  const [filtro, setFiltro] = useState<Filtro>("VIGENTES")
  const vivo = useRef(true)

  const carregarHistorico = useCallback(() => pedir<Historico[]>("/contratos/historico").then(setHistorico).catch(() => undefined), [])

  useEffect(() => {
    vivo.current = true
    pedir<{ max_por_vez: number; orgao: { cnpj: string } }>("/opcoes")
      .then((o) => { setMaxPorVez(o.max_por_vez); setCnpj(cnpjBr(o.orgao?.cnpj || "")) })
      .catch((e) => toast.error(e.message))
    void carregarHistorico()
    return () => { vivo.current = false }
  }, [carregarHistorico])

  useEffect(() => {
    if (!busca || busca.status !== "EXECUTANDO") return
    const t = setTimeout(() => {
      pedir<Busca>(`/contratos/buscas/${busca.id}`).then((b) => vivo.current && setBusca(b)).catch((e) => { toast.error(e.message); setBusca(null) })
    }, 2500)
    return () => clearTimeout(t)
  }, [busca])

  useEffect(() => {
    if (!importacao || importacao.status !== "EXECUTANDO") return
    const t = setTimeout(() => {
      pedir<Importacao>(`/contratos/importacoes/${importacao.id}`)
        .then((i) => { if (!vivo.current) return; setImportacao(i); if (i.status === "CONCLUIDA") void carregarHistorico() })
        .catch((e) => toast.error(e.message))
    }, 3000)
    return () => clearTimeout(t)
  }, [importacao, carregarHistorico])

  const buscar = async () => {
    setBuscando(true)
    setMarcadas(new Set())
    setImportacao(null)
    setUnidade("")
    try {
      setBusca(await pedir<Busca>("/contratos/buscas", { cnpj, ano: Number(ano) }))
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBuscando(false)
    }
  }

  const todas = useMemo(() => busca?.linhas ?? [], [busca])
  const unidades = useMemo(() => [...new Set(todas.map((l) => l.unidade).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [todas])
  const linhas = useMemo(() => todas.filter((l) => (!unidade || l.unidade === unidade) && (filtro === "TODOS" || l.vigente)), [todas, unidade, filtro])
  const importaveis = useMemo(() => linhas.filter((l) => l.importavel), [linhas])
  const importando = importacao?.status === "EXECUTANDO"
  const estadoDe = useMemo(() => new Map((importacao?.itens ?? []).map((i) => [i.numero_controle, i])), [importacao])
  const vigentes = useMemo(() => todas.filter((l) => l.vigente).length, [todas])

  const alternar = (n: string) => setMarcadas((m) => { const s = new Set(m); if (s.has(n)) s.delete(n); else s.add(n); return s })
  const marcarTodas = () => setMarcadas(marcadas.size ? new Set() : new Set(importaveis.filter((l) => !l.possivel_duplicado).slice(0, maxPorVez).map((l) => l.numero_controle)))

  // Marcados que parecem já estar cadastrados à mão: só entram com confirmação
  const suspeitas = useMemo(() => linhas.filter((l) => marcadas.has(l.numero_controle) && l.possivel_duplicado), [linhas, marcadas])

  const importar = async (confirmado = false) => {
    if (suspeitas.length && !confirmado) {
      setConfirmar(true)
      return
    }
    setConfirmar(false)
    setEnviando(true)
    try {
      setImportacao(await pedir<Importacao>("/contratos/importacoes", { numeros_controle: [...marcadas], confirmados: suspeitas.map((l) => l.numero_controle) }))
      setMarcadas(new Set())
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="space-y-6">
      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{suspeitas.length} contrato(s) parece(m) já estar cadastrado(s)</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-slate-600">
                <p>Importar mesmo assim cria um registro em duplicidade. Confira antes:</p>
                <ul className="list-disc space-y-1 pl-5">
                  {suspeitas.slice(0, 8).map((l) => (
                    <li key={l.numero_controle}><b>{l.possivel_duplicado?.numero}</b> — {l.possivel_duplicado?.motivo}</li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar e desmarcar</AlertDialogCancel>
            <AlertDialogAction onClick={() => importar(true)}>Importar mesmo assim</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="rounded-lg border bg-white p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-56">
            <Label htmlFor="migc-cnpj">CNPJ do órgão</Label>
            <Input id="migc-cnpj" value={cnpj} onChange={(e) => setCnpj(e.target.value)} placeholder="00.000.000/0000-00" />
          </div>
          <div className="w-28">
            <Label htmlFor="migc-ano">Ano</Label>
            <Input id="migc-ano" type="number" value={ano} onChange={(e) => setAno(e.target.value)} />
          </div>
          <Button onClick={buscar} disabled={buscando || busca?.status === "EXECUTANDO" || importando}>
            {buscando || busca?.status === "EXECUTANDO" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
            Buscar contratos no PNCP
          </Button>
          {busca?.status === "EXECUTANDO" && <span className="text-sm text-slate-600">Lendo os contratos publicados… {busca.lidos} até agora.</span>}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          O ano é o da publicação do contrato no PNCP. Contrato assinado num ano e ainda vigente aparece no ano em que foi publicado — busque também os anos anteriores.
        </p>
        {busca?.falha && (
          <div className="mt-3 flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>{busca.falha}</div>
          </div>
        )}
      </div>

      {importacao && (
        <div className="rounded-lg border bg-white p-4">
          <div className="flex items-center gap-3">
            <h2 className="font-semibold text-slate-900">{importando ? "Importando contratos…" : "Importação de contratos concluída"}</h2>
            <Progress value={(importacao.feitas / Math.max(importacao.total, 1)) * 100} className="h-2 max-w-xs" />
            <span className="text-sm text-slate-600">{importacao.feitas} de {importacao.total}</span>
          </div>
          <ul className="mt-3 divide-y text-sm">
            {importacao.itens.map((i) => (
              <li key={i.numero_controle} className="py-2">
                <div className="flex flex-wrap items-center gap-2">
                  {i.status === "IMPORTADO" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : i.status === "FALHOU" ? <XCircle className="h-4 w-4 text-red-600" /> : i.status === "IMPORTANDO" ? <Loader2 className="h-4 w-4 animate-spin text-blue-600" /> : <span className="h-4 w-4 rounded-full border" />}
                  <span className="font-mono text-xs text-slate-500">{i.numero_controle}</span>
                  {i.status === "IMPORTADO" && i.contrato_id && (
                    <>
                      <Link href={`/orgao/contratos/${i.contrato_id}`} className="font-medium text-blue-700 hover:underline">Contrato {i.numero_contrato}</Link>
                      <span className="text-slate-600">
                        {SITUACAO[i.resumo?.situacao || ""] || i.resumo?.situacao} · {i.resumo?.itens} item(ns) · {i.resumo?.anexos ? "PDF anexado" : "sem PDF"}
                      </span>
                      {i.resumo?.licitacao_id && (
                        <Link href={`/orgao/licitacoes/${i.resumo.licitacao_id}`} className="text-slate-600 hover:underline">· processo {i.resumo.numero_processo}</Link>
                      )}
                    </>
                  )}
                  {i.status === "NA_FILA" && <span className="text-slate-500">na fila</span>}
                  {i.status === "IMPORTANDO" && <span className="text-slate-600">baixando contrato e processo de origem…</span>}
                  {i.status === "FALHOU" && <span className="text-red-700">{i.mensagem}</span>}
                </div>
                {!!i.resumo?.avisos?.length && (
                  <ul className="ml-6 mt-1 list-disc text-xs text-amber-800">{i.resumo.avisos.map((a, k) => <li key={k}>{a}</li>)}</ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {busca && busca.status === "CONCLUIDA" && !busca.falha && (
        <div className="rounded-lg border bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <div className="text-sm text-slate-700">
              <b>{todas.length}</b> contrato(s) publicados em {busca.ano} para {cnpjBr(busca.cnpj)} · <b>{vigentes}</b> vigente(s) hoje
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Filtrar por situação" value={filtro} onChange={(e) => { setFiltro(e.target.value as Filtro); setMarcadas(new Set()) }} className="h-9 rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-700">
                <option value="VIGENTES">Só os vigentes ({vigentes})</option>
                <option value="TODOS">Todos ({todas.length})</option>
              </select>
              {unidades.length > 1 && (
                <select aria-label="Filtrar contratos por unidade" value={unidade} onChange={(e) => { setUnidade(e.target.value); setMarcadas(new Set()) }} className="h-9 max-w-xs rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-700">
                  <option value="">Todas as unidades</option>
                  {unidades.map((u) => <option key={u} value={u}>{u} ({todas.filter((l) => l.unidade === u).length})</option>)}
                </select>
              )}
              <Button variant="outline" size="sm" onClick={marcarTodas} disabled={!importaveis.length || importando}>{marcadas.size ? "Desmarcar todos" : "Marcar todos"}</Button>
              <Button onClick={() => importar()} disabled={!marcadas.size || marcadas.size > maxPorVez || enviando || importando}>
                {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <DownloadCloud className="mr-2 h-4 w-4" />}
                Importar {marcadas.size || ""} contrato(s)
              </Button>
            </div>
          </div>
          {marcadas.size > maxPorVez && <p className="px-4 pt-3 text-sm text-red-700">No máximo {maxPorVez} por vez.</p>}
          {!linhas.length ? (
            <div className="p-6 text-sm text-slate-600">
              <p>Nenhum contrato {todas.length ? "com este filtro" : "publicado no PNCP para este CNPJ e ano"}.</p>
              {!todas.length && <p className="mt-1">Fundos e secretarias costumam publicar pelo <b>CNPJ da prefeitura</b> (o do município).</p>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr>
                    <th className="w-10 p-3" />
                    <th className="p-3">Contrato</th>
                    <th className="p-3">Contratado</th>
                    <th className="p-3">Objeto</th>
                    <th className="p-3 text-right">Valor</th>
                    <th className="p-3">Vigência</th>
                    <th className="p-3">Processo de origem</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {linhas.map((l) => {
                    const est = estadoDe.get(l.numero_controle)
                    const feito = l.ja_importado ?? (est?.status === "IMPORTADO" && est.contrato_id ? { contrato_id: est.contrato_id, numero_contrato: est.numero_contrato || "" } : null)
                    return (
                      <tr key={l.numero_controle} className={feito ? "bg-emerald-50/40" : !l.importavel ? "bg-slate-50 text-slate-500" : ""}>
                        <td className="p-3 align-top">
                          <Checkbox aria-label={`Selecionar contrato ${l.numero}`} checked={marcadas.has(l.numero_controle)} disabled={!l.importavel || !!feito || importando} onCheckedChange={() => alternar(l.numero_controle)} />
                        </td>
                        <td className="p-3 align-top">
                          <div className="font-medium text-slate-900">{l.numero}</div>
                          <div className="text-xs text-slate-500">{l.categoria}{l.tipo && !/contrato/i.test(l.tipo) ? ` · ${l.tipo}` : ""}</div>
                          {unidades.length > 1 && l.unidade && <div className="text-xs text-slate-500">{l.unidade}</div>}
                          {l.link && <a href={l.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">ver no PNCP <ExternalLink className="h-3 w-3" /></a>}
                          {/* na primeira coluna: a última some em tela estreita, e este aviso não pode sumir */}
                          {l.possivel_duplicado && !feito && (
                            <div className="mt-1 max-w-[16rem] rounded border border-amber-200 bg-amber-50 p-1.5 text-xs text-amber-900">
                              <b>Possível duplicado:</b>{" "}
                              <Link href={`/orgao/contratos/${l.possivel_duplicado.id}`} target="_blank" className="underline">contrato {l.possivel_duplicado.numero}</Link>
                              <div>{l.possivel_duplicado.motivo}</div>
                            </div>
                          )}
                        </td>
                        <td className="p-3 align-top">
                          <div>{l.fornecedor}</div>
                          <div className="font-mono text-xs text-slate-500">{l.fornecedor_documento}</div>
                        </td>
                        <td className="max-w-sm p-3 align-top"><div className="line-clamp-3">{l.objeto}</div></td>
                        <td className="p-3 text-right align-top tabular-nums">{brl(l.valor)}</td>
                        <td className="p-3 align-top">
                          <div className="whitespace-nowrap">{dataBr(l.vigencia_inicio)} a {dataBr(l.vigencia_fim)}</div>
                          <Badge variant="outline" className={l.vigente ? "border-emerald-300 text-emerald-700" : "text-slate-500"}>{l.vigente ? "vigente" : "encerrado"}</Badge>
                          {l.receita && <div className="mt-1 text-xs text-amber-700">marcado como receita no PNCP</div>}
                        </td>
                        <td className="p-3 align-top text-xs">
                          {feito ? (
                            <Link href={`/orgao/contratos/${feito.contrato_id}`} className="text-emerald-700 hover:underline">Já importado: contrato {feito.numero_contrato}</Link>
                          ) : !l.importavel && l.motivo ? (
                            <span className="text-slate-500">{l.motivo}</span>
                          ) : l.processo_importado ? (
                            <Link href={`/orgao/licitacoes/${l.processo_importado.licitacao_id}`} className="text-blue-700 hover:underline">Processo {l.processo_importado.numero_processo} (já no sistema)</Link>
                          ) : l.numero_controle_compra ? (
                            <span className="text-slate-600">{l.processo || "—"} · será importado junto</span>
                          ) : (
                            <span className="text-slate-500">sem vínculo no PNCP</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {!!historico.length && (
        <div className="rounded-lg border bg-white p-4">
          <h2 className="font-semibold text-slate-900">Contratos já importados ({historico.length})</h2>
          <ul className="mt-2 divide-y text-sm">
            {historico.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <Link href={`/orgao/contratos/${h.contrato_id}`} className="font-medium text-blue-700 hover:underline">Contrato {h.numero_contrato}</Link>
                <span className="text-slate-600">{SITUACAO[h.resumo?.situacao || ""] || ""}</span>
                <span className="font-mono text-xs text-slate-500">{h.numero_controle_pncp}</span>
                <span className="text-xs text-slate-500">{dataBr(h.importado_em)}{h.importado_por ? ` · ${h.importado_por}` : ""}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
