"use client"

/**
 * Secretarias do órgão (unidades): quem é dona de contratos e atas. O setor
 * (departamento da tramitação) pertence a uma secretaria; a Câmara e os órgãos
 * de unidade única podem ficar sem nenhuma — o sistema segue como antes.
 */
import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { API_URL, authFetch } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Loader2, Pencil, Plus, Star, Trash2 } from "lucide-react"

export interface Secretaria { id: string; codigo_unidade: string; nome: string; sigla?: string | null; cnpj?: string | null; principal?: boolean }

export function useSecretarias(orgaoId: string | null | undefined) {
  const [secretarias, setSecretarias] = useState<Secretaria[]>([])
  const [carregando, setCarregando] = useState(false)
  const carregar = useCallback(async () => {
    if (!orgaoId) return
    setCarregando(true)
    try {
      const r = await authFetch(`${API_URL}/api/unidades/orgao/${orgaoId}`)
      setSecretarias(r.ok ? await r.json() : [])
    } catch {
      setSecretarias([])
    } finally {
      setCarregando(false)
    }
  }, [orgaoId])
  useEffect(() => { carregar() }, [carregar])
  return { secretarias, carregando, recarregar: carregar }
}

const VAZIO = { sigla: "", nome: "", cnpj: "" }

export function SecretariasCard({ orgaoId, secretarias, carregando, onMudou }: { orgaoId: string; secretarias: Secretaria[]; carregando: boolean; onMudou: () => void }) {
  const [aberto, setAberto] = useState(false)
  const [editando, setEditando] = useState<Secretaria | null>(null)
  const [form, setForm] = useState(VAZIO)
  const [salvando, setSalvando] = useState(false)

  const abrir = (s?: Secretaria) => {
    setEditando(s ?? null)
    setForm(s ? { sigla: s.sigla ?? "", nome: s.nome, cnpj: s.cnpj ?? "" } : VAZIO)
    setAberto(true)
  }

  const pedir = async (url: string, method: string, corpo?: unknown) => {
    const r = await authFetch(`${API_URL}/api/unidades${url}`, { method, headers: { "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined })
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.message || "Não foi possível salvar a secretaria.")
  }

  const salvar = async () => {
    const sigla = form.sigla.trim().toUpperCase()
    if (!form.nome.trim() || !sigla) return
    setSalvando(true)
    try {
      const corpo = { sigla, nome: form.nome.trim(), cnpj: form.cnpj.replace(/\D/g, "") || null }
      if (editando) await pedir(`/${editando.id}`, "PUT", corpo)
      else await pedir("", "POST", { ...corpo, orgao_id: orgaoId, codigo_unidade: sigla })
      setAberto(false)
      onMudou()
      toast.success(editando ? "Secretaria atualizada." : "Secretaria cadastrada.")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvando(false)
    }
  }

  const acao = async (fn: () => Promise<void>, ok: string) => {
    try { await fn(); onMudou(); toast.success(ok) } catch (e) { toast.error((e as Error).message) }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <div>
            <CardTitle>Secretarias</CardTitle>
            <CardDescription>
              Quem é dona de contratos e atas (secretarias e fundos). A principal é a prefeitura: os contratos dela atendem todas as secretarias.
              Órgão de unidade única, como uma câmara, pode deixar em branco.
            </CardDescription>
          </div>
          <Button onClick={() => abrir()}><Plus className="mr-2 h-4 w-4" /> Nova secretaria</Button>
        </div>
      </CardHeader>
      <CardContent>
        {carregando ? (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando...</p>
        ) : secretarias.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">Nenhuma secretaria cadastrada. Os contratos continuam sendo do órgão inteiro.</p>
        ) : (
          <ul className="divide-y">
            {secretarias.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2">
                <span className="w-24 shrink-0 font-mono text-sm font-semibold">{s.sigla || s.codigo_unidade}</span>
                <span className="min-w-0 flex-1 truncate">{s.nome}</span>
                {s.principal ? (
                  <span className="rounded bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">Principal</span>
                ) : (
                  <Button variant="ghost" size="sm" title="Marcar como principal (a prefeitura)" onClick={() => acao(() => pedir(`/${s.id}/principal`, "PUT"), "Secretaria principal definida.")}><Star className="h-4 w-4" /></Button>
                )}
                <Button variant="ghost" size="sm" aria-label={`Editar ${s.nome}`} onClick={() => abrir(s)}><Pencil className="h-4 w-4" /></Button>
                {!s.principal && (
                  <Button variant="ghost" size="sm" aria-label={`Excluir ${s.nome}`} className="text-red-600" onClick={() => { if (window.confirm(`Excluir a secretaria ${s.nome}?`)) acao(() => pedir(`/${s.id}`, "DELETE"), "Secretaria excluída.") }}><Trash2 className="h-4 w-4" /></Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editando ? "Editar secretaria" : "Nova secretaria"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="sec-sigla">Sigla *</Label>
              <Input id="sec-sigla" value={form.sigla} onChange={(e) => setForm({ ...form, sigla: e.target.value.toUpperCase() })} placeholder="Ex: SEMSA" maxLength={20} />
              <p className="text-xs text-muted-foreground">É a sigla que aparece no número dos contratos (ex.: 044/2026-SEMSA). A importação usa ela para sugerir a secretaria.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="sec-nome">Nome *</Label>
              <Input id="sec-nome" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex: Secretaria Municipal de Saúde" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sec-cnpj">CNPJ (se for fundo com CNPJ próprio)</Label>
              <Input id="sec-cnpj" value={form.cnpj} onChange={(e) => setForm({ ...form, cnpj: e.target.value })} placeholder="00.000.000/0000-00" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAberto(false)}>Cancelar</Button>
            <Button onClick={salvar} disabled={salvando || !form.nome.trim() || !form.sigla.trim()}>{salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
