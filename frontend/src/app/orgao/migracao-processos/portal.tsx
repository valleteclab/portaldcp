"use client"

/**
 * Migração › Portal da transparência (CR2): os contratos VIGENTES do órgão, com
 * aditivos, apostilamentos e PDFs. Os itens e (quando falta) o CNPJ saem da
 * leitura do PDF pela IA. Aba de módulo próprio, ligado órgão a órgão pelo admin.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { AlertCircle, CheckCircle2, DownloadCloud, Loader2, Search, XCircle } from "lucide-react"
import { API_URL, authFetch } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Progress } from "@/components/ui/progress"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"

interface Linha {
  chave: string
  numero: string
  contratado: string
  documento_contratado: string
  objeto: string
  valor: number
  vigencia_inicio: string | null
  vigencia_fim: string | null
  vigente: boolean
  fiscal: string
  termos: number
  tem_pdf: boolean
  importavel: boolean
  motivo: string | null
  ja_importado: { contrato_id: string; numero_contrato: string } | null
  possivel_duplicado: { id: string; numero: string; motivo: string } | null
  releitura_pendente?: boolean
}
interface Busca { id: string; entidade: string; status: "EXECUTANDO" | "CONCLUIDA"; falha: string | null; total_no_portal: number; linhas: Linha[] }
interface Resumo { origem?: string; itens: number; itens_do_pdf: boolean; termos: number; termos_no_portal: number; anexos: number; avisos: string[] }
interface ItemImportacao { chave: string; status: "NA_FILA" | "IMPORTANDO" | "IMPORTADO" | "FALHOU"; mensagem: string | null; contrato_id: string | null; numero_contrato: string | null; resumo: Resumo | null }
interface Importacao { id: string; status: "EXECUTANDO" | "CONCLUIDA"; total: number; feitas: number; itens: ItemImportacao[] }

const brl = (v: number) => (v ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—")
const dataBr = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "indefinida")
const POR_VEZ = 20

async function pedir<T>(caminho: string, corpo?: unknown): Promise<T> {
  const r = await authFetch(`${API_URL}/api/migracao-processos/portal${caminho}`, corpo === undefined ? undefined : { method: "POST", body: JSON.stringify(corpo) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(Array.isArray(j?.message) ? j.message.join(" ") : j?.message || "Não foi possível concluir.")
  return j as T
}

export function AbaPortal() {
  const [entidade, setEntidade] = useState("")
  const [busca, setBusca] = useState<Busca | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [importacao, setImportacao] = useState<Importacao | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [confirmar, setConfirmar] = useState(false)
  const vivo = useRef(true)

  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])

  useEffect(() => {
    if (!busca || busca.status !== "EXECUTANDO") return
    const t = setTimeout(() => { pedir<Busca>(`/buscas/${busca.id}`).then((b) => vivo.current && setBusca(b)).catch((e) => { toast.error(e.message); setBusca(null) }) }, 2500)
    return () => clearTimeout(t)
  }, [busca])

  useEffect(() => {
    if (!importacao || importacao.status !== "EXECUTANDO") return
    const t = setTimeout(() => { pedir<Importacao>(`/importacoes/${importacao.id}`).then((i) => vivo.current && setImportacao(i)).catch((e) => toast.error(e.message)) }, 4000)
    return () => clearTimeout(t)
  }, [importacao])

  const buscar = async () => {
    setBuscando(true); setMarcadas(new Set()); setImportacao(null)
    try { setBusca(await pedir<Busca>("/buscas", { entidade })) } catch (e) { toast.error((e as Error).message) } finally { setBuscando(false) }
  }

  const estadoDe = useMemo(() => new Map((importacao?.itens ?? []).map((i) => [i.chave, i])), [importacao])
  const linhas = useMemo(() => (busca?.linhas ?? []).filter((l) => l.vigente), [busca])
  const importaveis = useMemo(() => linhas.filter((l) => l.importavel && estadoDe.get(l.chave)?.status !== "IMPORTADO"), [linhas, estadoDe])
  const importando = importacao?.status === "EXECUTANDO"
  const suspeitas = useMemo(() => linhas.filter((l) => marcadas.has(l.chave) && l.possivel_duplicado), [linhas, marcadas])
  const alternar = (n: string) => setMarcadas((m) => { const s = new Set(m); if (s.has(n)) s.delete(n); else s.add(n); return s })
  const marcarLote = () => setMarcadas(marcadas.size ? new Set() : new Set(importaveis.filter((l) => !l.possivel_duplicado).slice(0, POR_VEZ).map((l) => l.chave)))

  // modo: "duplicar" cria outro contrato; "termos" só junta os aditivos e apostilamentos ao contrato que já existe
  const importar = async (modo?: "duplicar" | "termos") => {
    if (suspeitas.length && !modo) { setConfirmar(true); return }
    setConfirmar(false); setEnviando(true)
    try {
      const chavesSuspeitas = suspeitas.map((l) => l.chave)
      setImportacao(await pedir<Importacao>("/importacoes", { busca_id: busca?.id, chaves: [...marcadas], confirmados: modo === "duplicar" ? chavesSuspeitas : [], complementar: modo === "termos" ? chavesSuspeitas : [] }))
      setMarcadas(new Set())
    } catch (e) { toast.error((e as Error).message) } finally { setEnviando(false) }
  }

  const pendentesDeLeitura = useMemo(() => (busca?.linhas ?? []).filter((l) => l.releitura_pendente && !estadoDe.get(l.chave)).length, [busca, estadoDe])
  const reler = async () => {
    setEnviando(true)
    try { setImportacao(await pedir<Importacao>("/releituras", { busca_id: busca?.id })) }
    catch (e) { toast.error((e as Error).message) } finally { setEnviando(false) }
  }

  return (
    <div className="space-y-6">
      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{suspeitas.length} contrato(s) parece(m) já estar cadastrado(s)</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-slate-600">
                <p>O mais seguro é só juntar ao contrato que já existe os termos aditivos e apostilamentos do portal, com os PDFs. Importar mesmo assim cria um registro em duplicidade.</p>
                <ul className="list-disc space-y-1 pl-5">{suspeitas.slice(0, 8).map((l) => <li key={l.chave}><b>{l.possivel_duplicado?.numero}</b> — {l.possivel_duplicado?.motivo}</li>)}</ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar e desmarcar</AlertDialogCancel>
            <Button variant="outline" onClick={() => importar("duplicar")}>Importar mesmo assim</Button>
            <AlertDialogAction onClick={() => importar("termos")}>Só juntar os termos</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="rounded-lg border bg-white p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[22rem] flex-1">
            <Label htmlFor="migp-entidade">Endereço do portal da transparência (CR2) do órgão</Label>
            <Input id="migp-entidade" value={entidade} onChange={(e) => setEntidade(e.target.value)} placeholder="https://www.portalcr2.com.br/entidade/nome-do-municipio" />
          </div>
          <Button onClick={buscar} disabled={buscando || busca?.status === "EXECUTANDO" || importando || !entidade.trim()}>
            {buscando || busca?.status === "EXECUTANDO" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
            Buscar contratos vigentes
          </Button>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Entram só os contratos vigentes hoje (já contando as prorrogações), com os aditivos, os apostilamentos e os PDFs. Os itens e, quando o portal não tem, o CNPJ do contratado são lidos do PDF pela IA — cada contrato leva de meio a dois minutos.
        </p>
        {busca?.falha && <div className="mt-3 flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><div>{busca.falha}</div></div>}
      </div>

      {importacao && (
        <div className="rounded-lg border bg-white p-4">
          <div className="flex items-center gap-3">
            <h2 className="font-semibold text-slate-900">{importando ? "Importando do portal…" : "Importação do portal concluída"}</h2>
            <Progress value={(importacao.feitas / Math.max(importacao.total, 1)) * 100} className="h-2 max-w-xs" />
            <span className="text-sm text-slate-600">{importacao.feitas} de {importacao.total}</span>
          </div>
          <ul className="mt-3 divide-y text-sm">
            {importacao.itens.map((i) => (
              <li key={i.chave} className="py-2">
                <div className="flex flex-wrap items-center gap-2">
                  {i.status === "IMPORTADO" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : i.status === "FALHOU" ? <XCircle className="h-4 w-4 text-red-600" /> : i.status === "IMPORTANDO" ? <Loader2 className="h-4 w-4 animate-spin text-blue-600" /> : <span className="h-4 w-4 rounded-full border" />}
                  {i.status === "IMPORTADO" && i.contrato_id ? (
                    <>
                      <Link href={`/orgao/contratos/${i.contrato_id}`} className="font-medium text-blue-700 hover:underline">Contrato {i.numero_contrato}</Link>
                      <span className="text-slate-600">
                        {i.resumo?.origem === "CR2_COMPLEMENTO" ? "contrato já existente:" : <>{i.resumo?.itens} item(ns) {i.resumo?.itens_do_pdf ? "lidos do PDF" : "(item único)"} ·</>} {i.resumo?.termos ?? 0} termo(s) · {i.resumo?.anexos ?? 0} PDF(s)
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-700">{linhas.find((l) => l.chave === i.chave)?.numero}</span>
                  )}
                  {i.status === "NA_FILA" && <span className="text-slate-500">na fila</span>}
                  {i.status === "IMPORTANDO" && <span className="text-slate-600">baixando e lendo o PDF…</span>}
                  {i.status === "FALHOU" && <span className="text-red-700">{i.mensagem}</span>}
                </div>
                {!!i.resumo?.avisos?.length && <ul className="ml-6 mt-1 list-disc text-xs text-amber-800">{i.resumo.avisos.map((a, k) => <li key={k}>{a}</li>)}</ul>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {busca && busca.status === "CONCLUIDA" && !busca.falha && (
        <div className="rounded-lg border bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <div className="text-sm text-slate-700">
              <b>{busca.total_no_portal}</b> contrato(s) no portal · <b>{linhas.length}</b> vigente(s) hoje · <b>{importaveis.length}</b> a importar
              {importaveis.some((l) => l.possivel_duplicado) ? ` · ${importaveis.filter((l) => l.possivel_duplicado).length} parece(m) já cadastrado(s)` : ""}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={marcarLote} disabled={!importaveis.length || importando}>{marcadas.size ? "Desmarcar" : `Marcar os próximos ${Math.min(POR_VEZ, importaveis.filter((l) => !l.possivel_duplicado).length)}`}</Button>
              {pendentesDeLeitura > 0 && (
                <Button variant="outline" size="sm" onClick={reler} disabled={enviando || importando} title="Contratos já importados cujo PDF não foi lido (IA fora do ar ou arquivo não baixado)">Reler {pendentesDeLeitura} PDF(s) pendente(s)</Button>
              )}
              <Button onClick={() => importar()} disabled={!marcadas.size || enviando || importando}>
                {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <DownloadCloud className="mr-2 h-4 w-4" />}
                Importar {marcadas.size || ""} contrato(s)
              </Button>
            </div>
          </div>
          {!linhas.length ? (
            <p className="p-6 text-sm text-slate-600">Nenhum contrato vigente publicado no portal desta entidade.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr><th className="w-10 p-3" /><th className="p-3">Contrato</th><th className="p-3">Contratado</th><th className="p-3">Objeto</th><th className="p-3 text-right">Valor</th><th className="p-3">Vigência</th></tr>
                </thead>
                <tbody className="divide-y">
                  {linhas.map((l) => {
                    const est = estadoDe.get(l.chave)
                    const feito = l.ja_importado ?? (est?.status === "IMPORTADO" && est.contrato_id ? { contrato_id: est.contrato_id, numero_contrato: est.numero_contrato || "" } : null)
                    return (
                      <tr key={l.chave} className={feito ? "bg-emerald-50/40" : !l.importavel ? "bg-slate-50 text-slate-500" : ""}>
                        <td className="p-3 align-top"><Checkbox aria-label={`Selecionar contrato ${l.numero}`} checked={marcadas.has(l.chave)} disabled={!l.importavel || !!feito || importando} onCheckedChange={() => alternar(l.chave)} /></td>
                        <td className="p-3 align-top">
                          <div className="font-medium text-slate-900">{l.numero || "—"}</div>
                          <div className="text-xs text-slate-500">{l.termos ? `${l.termos} termo(s)` : "sem termos"}{l.tem_pdf ? "" : " · sem PDF"}</div>
                          {l.fiscal && <div className="text-xs text-slate-500">Fiscal: {l.fiscal}</div>}
                          {feito ? (
                            <Link href={`/orgao/contratos/${feito.contrato_id}`} className="text-xs text-emerald-700 hover:underline">Já importado</Link>
                          ) : !l.importavel && l.motivo ? (
                            <div className="text-xs">{l.motivo}</div>
                          ) : l.possivel_duplicado ? (
                            <div className="mt-1 max-w-[16rem] rounded border border-amber-200 bg-amber-50 p-1.5 text-xs text-amber-900">
                              <b>Possível duplicado:</b> <Link href={`/orgao/contratos/${l.possivel_duplicado.id}`} target="_blank" className="underline">contrato {l.possivel_duplicado.numero}</Link>
                              <div>{l.possivel_duplicado.motivo}</div>
                            </div>
                          ) : null}
                        </td>
                        <td className="p-3 align-top">
                          <div>{l.contratado}</div>
                          <div className={`font-mono text-xs ${l.documento_contratado ? "text-slate-500" : "text-amber-700"}`}>{l.documento_contratado || "CNPJ será lido do PDF"}</div>
                        </td>
                        <td className="max-w-sm p-3 align-top"><div className="line-clamp-3">{l.objeto}</div></td>
                        <td className="p-3 text-right align-top tabular-nums">{brl(l.valor)}</td>
                        <td className="whitespace-nowrap p-3 align-top">{dataBr(l.vigencia_inicio)} a {dataBr(l.vigencia_fim)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
