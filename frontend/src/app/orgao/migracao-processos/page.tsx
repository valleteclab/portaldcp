"use client"

/**
 * Migração de processos: busca no PNCP as contratações que o órgão já publicou
 * e importa as escolhidas, em lote. Cada uma vira um processo com os dados, os
 * itens, os documentos publicados e — quando já há — o vencedor de cada item.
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AbaContratos } from "./contratos"
import { AbaPortal } from "./portal"
import { ModuloSistema, useModulosOrgao } from "@/hooks/useModulosOrgao"

interface Modalidade { id: number; nome: string; importavel: boolean }
interface Linha {
  numero_controle: string
  modalidade_id: number
  modalidade: string
  numero_compra: string
  ano: number
  processo: string
  unidade: string
  objeto: string
  situacao: string
  srp: boolean
  valor_estimado: number
  valor_homologado: number
  publicacao: string | null
  link: string
  importavel: boolean
  motivo: string | null
  possivel_duplicado: { id: string; numero: string; motivo: string } | null
  ja_importado: { licitacao_id: string; numero_processo: string } | null
}
interface Busca { id: string; cnpj: string; ano: number; status: "EXECUTANDO" | "CONCLUIDA"; total: number; feitas: number; falhas: string[]; linhas: Linha[] }
interface Resumo { itens: number; itens_no_pncp: number; itens_com_vencedor: number; documentos: number; documentos_no_pncp: number; arquivos_aproveitados?: number; avisos: string[] }
interface ItemImportacao { numero_controle: string; status: "NA_FILA" | "IMPORTANDO" | "IMPORTADO" | "FALHOU"; mensagem: string | null; licitacao_id: string | null; numero_processo: string | null; resumo: Resumo | null }
interface Importacao { id: string; status: "EXECUTANDO" | "CONCLUIDA"; total: number; feitas: number; itens: ItemImportacao[] }
interface Historico { id: string; numero_controle_pncp: string; licitacao_id: string; numero_processo: string; importado_por: string | null; importado_em: string; resumo: (Resumo & { modalidade?: string }) | null }

const brl = (v: number) => (v ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—")
const dataBr = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—")
const cnpjBr = (c: string) => c.replace(/\D/g, "").replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2}).*$/, "$1.$2.$3/$4-$5")

async function pedir<T>(caminho: string, corpo?: unknown): Promise<T> {
  const r = await authFetch(`${API_URL}/api/migracao-processos${caminho}`, corpo === undefined ? undefined : { method: "POST", body: JSON.stringify(corpo) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(Array.isArray(j?.message) ? j.message.join(" ") : j?.message || "Não foi possível concluir.")
  return j as T
}

function AbaProcessos() {
  const [modalidades, setModalidades] = useState<Modalidade[]>([])
  const [maxPorVez, setMaxPorVez] = useState(60)
  const [cnpj, setCnpj] = useState("")
  const [ano, setAno] = useState(String(new Date().getFullYear()))
  const [escolhidasMod, setEscolhidasMod] = useState<number[]>([])
  const [busca, setBusca] = useState<Busca | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [importacao, setImportacao] = useState<Importacao | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [confirmar, setConfirmar] = useState(false)
  const [historico, setHistorico] = useState<Historico[]>([])
  const [unidade, setUnidade] = useState("")
  const vivo = useRef(true)

  const carregarHistorico = useCallback(() => pedir<Historico[]>("/historico").then(setHistorico).catch(() => undefined), [])

  useEffect(() => {
    vivo.current = true
    pedir<{ modalidades: Modalidade[]; max_por_vez: number; orgao: { cnpj: string } }>("/opcoes")
      .then((o) => {
        const lista = o.modalidades.filter((m) => m.importavel)
        setModalidades(lista)
        setEscolhidasMod(lista.map((m) => m.id))
        setMaxPorVez(o.max_por_vez)
        setCnpj(cnpjBr(o.orgao?.cnpj || ""))
      })
      .catch((e) => toast.error(e.message))
    void carregarHistorico()
    return () => { vivo.current = false }
  }, [carregarHistorico])

  // Acompanha a busca (o PNCP leva de um a alguns minutos)
  useEffect(() => {
    if (!busca || busca.status !== "EXECUTANDO") return
    const t = setTimeout(() => {
      pedir<Busca>(`/buscas/${busca.id}`).then((b) => vivo.current && setBusca(b)).catch((e) => { toast.error(e.message); setBusca(null) })
    }, 3000)
    return () => clearTimeout(t)
  }, [busca])

  useEffect(() => {
    if (!importacao || importacao.status !== "EXECUTANDO") return
    const t = setTimeout(() => {
      pedir<Importacao>(`/importacoes/${importacao.id}`)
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
      setBusca(await pedir<Busca>("/buscas", { cnpj, ano: Number(ano), modalidades: escolhidasMod }))
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBuscando(false)
    }
  }

  const todas = useMemo(() => busca?.linhas ?? [], [busca])
  // Município publica tudo num CNPJ só: a unidade (fundo, secretaria) separa o que é de cada um
  const unidades = useMemo(() => [...new Set(todas.map((l) => l.unidade).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [todas])
  const linhas = useMemo(() => (unidade ? todas.filter((l) => l.unidade === unidade) : todas), [todas, unidade])
  const importaveis = useMemo(() => linhas.filter((l) => l.importavel), [linhas])
  const importando = importacao?.status === "EXECUTANDO"
  const estadoDe = useMemo(() => new Map((importacao?.itens ?? []).map((i) => [i.numero_controle, i])), [importacao])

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
      setImportacao(await pedir<Importacao>("/importacoes", { numeros_controle: [...marcadas], confirmados: suspeitas.map((l) => l.numero_controle) }))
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
            <AlertDialogTitle>{suspeitas.length} contratação(ões) parece(m) já estar cadastrado(s)</AlertDialogTitle>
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
        <div className="grid gap-4 md:grid-cols-[220px_120px_1fr]">
          <div>
            <Label htmlFor="mig-cnpj">CNPJ do órgão</Label>
            <Input id="mig-cnpj" value={cnpj} onChange={(e) => setCnpj(e.target.value)} placeholder="00.000.000/0000-00" />
          </div>
          <div>
            <Label htmlFor="mig-ano">Ano</Label>
            <Input id="mig-ano" type="number" value={ano} onChange={(e) => setAno(e.target.value)} />
          </div>
          <div>
            <Label>Modalidades</Label>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
              {modalidades.map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm text-slate-700">
                  <Checkbox checked={escolhidasMod.includes(m.id)} onCheckedChange={(v) => setEscolhidasMod((a) => (v ? [...a, m.id] : a.filter((x) => x !== m.id)))} />
                  {m.nome}
                </label>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Button onClick={buscar} disabled={buscando || busca?.status === "EXECUTANDO" || importando || !escolhidasMod.length}>
            {buscando || busca?.status === "EXECUTANDO" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
            Buscar no PNCP
          </Button>
          {busca?.status === "EXECUTANDO" && (
            <div className="flex flex-1 items-center gap-3 text-sm text-slate-600">
              <Progress value={(busca.feitas / Math.max(busca.total, 1)) * 100} className="h-2 max-w-xs" />
              Consultando o PNCP ({busca.feitas} de {busca.total} modalidades) — costuma levar de um a três minutos.
            </div>
          )}
        </div>
        {!!busca?.falhas.length && (
          <div className="mt-3 flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>O PNCP não respondeu para: {busca.falhas.join("; ")}. Busque de novo só essas modalidades.</div>
          </div>
        )}
      </div>

      {importacao && (
        <div className="rounded-lg border bg-white p-4">
          <div className="flex items-center gap-3">
            <h2 className="font-semibold text-slate-900">{importando ? "Importando…" : "Importação concluída"}</h2>
            <Progress value={(importacao.feitas / Math.max(importacao.total, 1)) * 100} className="h-2 max-w-xs" />
            <span className="text-sm text-slate-600">{importacao.feitas} de {importacao.total}</span>
          </div>
          <ul className="mt-3 divide-y text-sm">
            {importacao.itens.map((i) => (
              <li key={i.numero_controle} className="py-2">
                <div className="flex flex-wrap items-center gap-2">
                  {i.status === "IMPORTADO" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : i.status === "FALHOU" ? <XCircle className="h-4 w-4 text-red-600" /> : i.status === "IMPORTANDO" ? <Loader2 className="h-4 w-4 animate-spin text-blue-600" /> : <span className="h-4 w-4 rounded-full border" />}
                  <span className="font-mono text-xs text-slate-500">{i.numero_controle}</span>
                  {i.status === "IMPORTADO" && i.licitacao_id && (
                    <>
                      <Link href={`/orgao/licitacoes/${i.licitacao_id}`} className="font-medium text-blue-700 hover:underline">Processo {i.numero_processo}</Link>
                      <span className="text-slate-600">
                        {i.resumo?.itens} item(ns){i.resumo?.itens_com_vencedor ? `, ${i.resumo.itens_com_vencedor} com vencedor` : ", sem resultado ainda"} · {i.resumo?.arquivos_aproveitados ?? 0} PDF(s) do PNCP em {i.resumo?.documentos} peça(s) dos autos
                      </span>
                    </>
                  )}
                  {i.status === "NA_FILA" && <span className="text-slate-500">na fila</span>}
                  {i.status === "IMPORTANDO" && <span className="text-slate-600">baixando dados e documentos…</span>}
                  {i.status === "FALHOU" && <span className="text-red-700">{i.mensagem}</span>}
                </div>
                {!!i.resumo?.avisos?.length && (
                  <ul className="ml-6 mt-1 list-disc text-xs text-amber-800">{i.resumo.avisos.map((a, k) => <li key={k}>{a}</li>)}</ul>
                )}
              </li>
            ))}
          </ul>
          {!importando && importacao.itens.some((i) => i.status === "IMPORTADO") && (
            <p className="mt-3 text-sm text-slate-600">
              Os processos com vencedor entraram na adjudicação. Para fechar, abra cada um e use <b>Homologar</b> — é a homologação que gera os contratos.
            </p>
          )}
        </div>
      )}

      {busca && busca.status === "CONCLUIDA" && (
        <div className="rounded-lg border bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <div className="text-sm text-slate-700">
              <b>{linhas.length}</b> contratação(ões) de {busca.ano} no PNCP para {cnpjBr(busca.cnpj)} · <b>{importaveis.length}</b> podem ser importadas{importaveis.some((l) => l.possivel_duplicado) ? ` · ${importaveis.filter((l) => l.possivel_duplicado).length} parece(m) já cadastrada(s)` : ""}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {unidades.length > 1 && (
                <select
                  aria-label="Filtrar por unidade"
                  value={unidade}
                  onChange={(e) => { setUnidade(e.target.value); setMarcadas(new Set()) }}
                  className="h-9 max-w-xs rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-700"
                >
                  <option value="">Todas as unidades ({todas.length})</option>
                  {unidades.map((u) => <option key={u} value={u}>{u} ({todas.filter((l) => l.unidade === u).length})</option>)}
                </select>
              )}
              <Button variant="outline" size="sm" onClick={marcarTodas} disabled={!importaveis.length || importando}>{marcadas.size ? "Desmarcar todas" : "Marcar todas"}</Button>
              <Button onClick={() => importar()} disabled={!marcadas.size || marcadas.size > maxPorVez || enviando || importando}>
                {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <DownloadCloud className="mr-2 h-4 w-4" />}
                Importar {marcadas.size || ""} selecionada(s)
              </Button>
            </div>
          </div>
          {marcadas.size > maxPorVez && <p className="px-4 pt-3 text-sm text-red-700">No máximo {maxPorVez} por vez.</p>}
          {!linhas.length ? (
            <div className="p-6 text-sm text-slate-600">
              <p>Nenhuma contratação encontrada no PNCP para este CNPJ, ano e modalidades.</p>
              <p className="mt-1">Fundos e secretarias costumam publicar pelo <b>CNPJ da prefeitura</b> (o do município). Tente com ele — a lista deixa filtrar por unidade.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr>
                    <th className="w-10 p-3" />
                    <th className="p-3">Contratação</th>
                    <th className="p-3">Objeto</th>
                    <th className="p-3">Situação no PNCP</th>
                    <th className="p-3 text-right">Estimado</th>
                    <th className="p-3 text-right">Homologado</th>
                    <th className="p-3">Publicação</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {linhas.map((l) => {
                    const est = estadoDe.get(l.numero_controle)
                    const feito = l.ja_importado ?? (est?.status === "IMPORTADO" && est.licitacao_id ? { licitacao_id: est.licitacao_id, numero_processo: est.numero_processo || "" } : null)
                    return (
                      <tr key={l.numero_controle} className={feito ? "bg-emerald-50/40" : !l.importavel ? "bg-slate-50 text-slate-500" : ""}>
                        <td className="p-3 align-top">
                          <Checkbox aria-label={`Selecionar ${l.modalidade} ${l.numero_compra}/${l.ano}`} checked={marcadas.has(l.numero_controle)} disabled={!l.importavel || !!feito || importando} onCheckedChange={() => alternar(l.numero_controle)} />
                        </td>
                        <td className="p-3 align-top">
                          <div className="font-medium text-slate-900">{l.modalidade} {l.numero_compra}/{l.ano}</div>
                          <div className="text-xs text-slate-500">Processo {l.processo || "—"}{l.srp ? " · Registro de preços" : ""}</div>
                          {unidades.length > 1 && l.unidade && <div className="text-xs text-slate-500">{l.unidade}</div>}
                          {l.link && <a href={l.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">ver no PNCP <ExternalLink className="h-3 w-3" /></a>}
                        </td>
                        <td className="max-w-md p-3 align-top"><div className="line-clamp-3">{l.objeto}</div></td>
                        <td className="p-3 align-top">
                          <Badge variant="outline">{l.situacao || "—"}</Badge>
                          {feito ? (
                            <div className="mt-1 text-xs"><Link href={`/orgao/licitacoes/${feito.licitacao_id}`} className="text-emerald-700 hover:underline">Já importada: processo {feito.numero_processo}</Link></div>
                          ) : !l.importavel && l.motivo ? (
                            <div className="mt-1 text-xs text-slate-500">{l.motivo}</div>
                          ) : l.possivel_duplicado ? (
                            <div className="mt-1 rounded border border-amber-200 bg-amber-50 p-1.5 text-xs text-amber-900">
                              <b>Possível duplicado:</b>{" "}
                              <Link href={`/orgao/licitacoes/${l.possivel_duplicado.id}`} target="_blank" className="underline">processo {l.possivel_duplicado.numero}</Link>
                              <div>{l.possivel_duplicado.motivo}</div>
                            </div>
                          ) : null}
                        </td>
                        <td className="p-3 text-right align-top tabular-nums">{brl(l.valor_estimado)}</td>
                        <td className="p-3 text-right align-top tabular-nums">{brl(l.valor_homologado)}</td>
                        <td className="p-3 align-top">{dataBr(l.publicacao)}</td>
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
          <h2 className="font-semibold text-slate-900">Já importados ({historico.length})</h2>
          <ul className="mt-2 divide-y text-sm">
            {historico.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <Link href={`/orgao/licitacoes/${h.licitacao_id}`} className="font-medium text-blue-700 hover:underline">Processo {h.numero_processo}</Link>
                <span className="text-slate-600">{h.resumo?.modalidade}</span>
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

export default function MigracaoProcessosPage() {
  // O portal da transparência é módulo à parte: só aparece no órgão em que o admin ligou
  const { temAcesso } = useModulosOrgao()
  const comPortal = temAcesso(ModuloSistema.MIGRACAO_PORTAL_CR2)
  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><DownloadCloud className="h-6 w-6 text-blue-600" /> Migração de processos</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Traga para o sistema, de uma vez, o que o órgão já publicou no PNCP — feito em papel ou em outra plataforma: os processos
          (dados, itens, documentos e resultado) e os contratos já assinados. Nada é publicado de novo no PNCP.
        </p>
      </div>
      <Tabs defaultValue="processos">
        <TabsList>
          <TabsTrigger value="processos">Processos</TabsTrigger>
          <TabsTrigger value="contratos">Contratos</TabsTrigger>
          {comPortal && <TabsTrigger value="portal">Portal da transparência</TabsTrigger>}
        </TabsList>
        <TabsContent value="processos" className="mt-4"><AbaProcessos /></TabsContent>
        <TabsContent value="contratos" className="mt-4"><AbaContratos /></TabsContent>
        {comPortal && <TabsContent value="portal" className="mt-4"><AbaPortal /></TabsContent>}
      </Tabs>
    </div>
  )
}
