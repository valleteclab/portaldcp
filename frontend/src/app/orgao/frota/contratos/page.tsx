'use client'

import { useState, useEffect, useCallback } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { FileText, Plus, Pencil, Trash2, Loader2, CheckCircle, Download, TrendingUp } from 'lucide-react'
import { API_URL, authFetch } from '@/lib/api'
import { toast } from "sonner"
import { confirmarAcao } from "@/components/DialogoGlobal"

interface PrecoAnp {
  produto: string
  unidade_medida: string
  preco_medio_revenda: number
  preco_minimo_revenda: number
  preco_maximo_revenda: number
  numero_postos: number
  data_inicial: string
  data_final: string
}

interface PrecosBarreirasResponse {
  municipio: string
  estado: string
  data_inicial: string
  data_final: string
  precos: PrecoAnp[]
  url_planilha?: string
}

interface PrecosBarreirasMultiploResponse {
  semanas: PrecosBarreirasResponse[]
}

interface Contrato {
  id: string
  numero_contrato: string
  fornecedor_nome: string
  fornecedor_cnpj?: string
  preco_litro: number
  limite_litros_mensal?: number
  data_inicio: string
  data_fim: string
  observacoes?: string
  ativo: boolean
  itens?: { descricao: string; preco_litro: number; quantidade_contratada: number; quantidade_consumida?: number; valor_total: number }[]
  // saldo calculado pelo backend
  litros_consumidos?: number
  valor_consumido?: number
  saldo_inicial_litros?: number | null
  valor_total_contrato?: number | null
  saldo_litros?: number | null
  saldo_valor?: number | null
  secretaria_sigla?: string | null
  secretaria_nome?: string | null
}

interface ItemContratoPrincipal {
  descricao: string
  unidade_medida?: string
  valor_unitario?: number
  quantidade_contratada?: number
  valor_total?: number
}

interface ContratoPrincipal {
  id: string
  numero_contrato: string
  fornecedor_razao_social: string
  fornecedor_cnpj: string
  data_vigencia_inicio: string
  data_vigencia_fim: string
  objeto?: string
  itens?: ItemContratoPrincipal[]
}

const fmt = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0)
const fmtData = (d: string) => d ? d.split('T')[0].split('-').reverse().join('/') : '-'
const fmtCnpj = (c: string) => { const d = (c || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : c }
const fmtPreco = (v: number) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })

const vazio = {
  numero_contrato: '', fornecedor_nome: '', fornecedor_cnpj: '',
  preco_litro: '', limite_litros_mensal: '', data_inicio: '', data_fim: '', observacoes: '', ativo: true,
}

export default function ContratosPage() {
  const [contratos, setContratos] = useState<Contrato[]>([])
  const [contratosDisponiveis, setContratosDisponiveis] = useState<ContratoPrincipal[]>([])
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [modalImportarOpen, setModalImportarOpen] = useState(false)
  const [editando, setEditando] = useState<Contrato | null>(null)
  const [form, setForm] = useState(vazio)
  const [modoImportar, setModoImportar] = useState(false)
  const [contratoImportarId, setContratoImportarId] = useState<string>('')
  const [precoLitroImportar, setPrecoLitroImportar] = useState('')
  const [limiteLitrosImportar, setLimiteLitrosImportar] = useState('')
  const [precosAnp, setPrecosAnp] = useState<PrecosBarreirasMultiploResponse | null>(null)
  const [loadingPrecosAnp, setLoadingPrecosAnp] = useState(false)
  const [erroPrecosAnp, setErroPrecosAnp] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const res = await authFetch(`${API_URL}/api/frota/contratos`)
    if (res.ok) setContratos(await res.json())
    setLoading(false)
  }, [])

  const carregarContratosParaImportar = useCallback(async () => {
    const res = await authFetch(`${API_URL}/api/contratos?vigentes=true&limit=200`)
    if (res.ok) {
      const data = await res.json()
      setContratosDisponiveis(data.data || [])
    }
  }, [])

  useEffect(() => { carregar() }, [carregar])

  useEffect(() => {
    if (contratoImportarId && contratosDisponiveis.length > 0) {
      const c = contratosDisponiveis.find(x => x.id === contratoImportarId)
      const itensLitros = (c?.itens || []).filter((i: ItemContratoPrincipal) => i.unidade_medida === 'LITRO')
      if (itensLitros.length > 0 && !precoLitroImportar) {
        setPrecoLitroImportar(String(Number(itensLitros[0].valor_unitario) || ''))
      }
    }
  }, [contratoImportarId, contratosDisponiveis])

  const abrir = (c?: Contrato) => {
    setModoImportar(false)
    setModalImportarOpen(false)
    if (c) {
      setEditando(c)
      setForm({
        numero_contrato: c.numero_contrato, fornecedor_nome: c.fornecedor_nome,
        fornecedor_cnpj: c.fornecedor_cnpj || '', preco_litro: c.preco_litro?.toString() || '',
        limite_litros_mensal: c.limite_litros_mensal?.toString() || '',
        data_inicio: c.data_inicio?.split('T')[0] || '', data_fim: c.data_fim?.split('T')[0] || '',
        observacoes: c.observacoes || '', ativo: c.ativo,
      })
    } else {
      setEditando(null); setForm(vazio)
    }
    setModalOpen(true)
  }

  const abrirImportar = () => {
    setModoImportar(true)
    setModalOpen(false)
    setModalImportarOpen(true)
    setContratoImportarId('')
    setPrecoLitroImportar('')
    setLimiteLitrosImportar('')
    carregarContratosParaImportar()
  }

  const salvar = async () => {
    setActionLoading(true)
    try {
      const payload = {
        ...form,
        preco_litro: parseFloat(form.preco_litro) || 0,
        limite_litros_mensal: form.limite_litros_mensal ? parseFloat(form.limite_litros_mensal) : undefined,
      }
      const url = editando ? `${API_URL}/api/frota/contratos/${editando.id}` : `${API_URL}/api/frota/contratos`
      const res = await authFetch(url, { method: editando ? 'PUT' : 'POST', body: JSON.stringify(payload) })
      if (!res.ok) { const e = await res.json().catch(() => ({})); toast.error(e.message || 'Erro ao salvar'); return }
      setModalOpen(false); carregar()
    } finally { setActionLoading(false) }
  }

  const importarContrato = async () => {
    if (!contratoImportarId) { toast.warning('Selecione um contrato'); return }
    const itensLitros = (contratoSelecionado?.itens || []).filter((i: ItemContratoPrincipal) => i.unidade_medida === 'LITRO')
    const preco = parseFloat(precoLitroImportar)
    if (itensLitros.length === 0 && (!preco || preco <= 0)) {
      toast.warning('Informe o preço por litro ou selecione um contrato com itens em LITRO')
      return
    }
    setActionLoading(true)
    try {
      const res = await authFetch(`${API_URL}/api/frota/contratos/importar/${contratoImportarId}`, {
        method: 'POST',
        body: JSON.stringify({
          preco_litro: itensLitros.length > 0 ? undefined : preco,
          limite_litros_mensal: limiteLitrosImportar ? parseFloat(limiteLitrosImportar) : undefined,
        }),
      })
      if (!res.ok) { const e = await res.json().catch(() => ({})); toast.error(e.message || 'Erro ao importar'); return }
      setModalImportarOpen(false); carregar()
    } finally { setActionLoading(false) }
  }

  const excluir = async (id: string, numero: string) => {
    if (!(await confirmarAcao({ titulo: 'Confirmação', mensagem: `Excluir o contrato ${numero}?`, destrutivo: true }))) return
    await authFetch(`${API_URL}/api/frota/contratos/${id}`, { method: 'DELETE' })
    carregar()
  }

  const buscarPrecosAnp = async () => {
    setLoadingPrecosAnp(true)
    setErroPrecosAnp(null)
    try {
      const res = await authFetch(`${API_URL}/api/anp/precos/barreiras-ba`)
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.message || 'Erro ao buscar preços da ANP')
      }
      const data: PrecosBarreirasMultiploResponse = await res.json()
      setPrecosAnp(data)
    } catch (e) {
      setErroPrecosAnp(e instanceof Error ? e.message : 'Não foi possível buscar os preços. Tente o upload manual.')
      setPrecosAnp(null)
    } finally {
      setLoadingPrecosAnp(false)
    }
  }

  const hoje = new Date().toISOString().split('T')[0]
  const isAtivo = (c: Contrato) => c.ativo && c.data_inicio <= hoje && c.data_fim >= hoje
  const contratoSelecionado = contratosDisponiveis.find(c => c.id === contratoImportarId)

  if (loading) return <div className="flex justify-center py-24"><Loader2 className="w-8 h-8 animate-spin text-blue-500" /></div>

  return (
    <div className="space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <FileText className="w-5 h-5 text-blue-600" />Contratos de Combustível
        </h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={buscarPrecosAnp} disabled={loadingPrecosAnp}>
            {loadingPrecosAnp ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <TrendingUp className="w-4 h-4 mr-2" />}
            Buscar Preço ANP
          </Button>
          <Button variant="outline" onClick={abrirImportar}>
            <Download className="w-4 h-4 mr-2" />Importar do Cadastro
          </Button>
          <Button onClick={() => abrir()}>
            <Plus className="w-4 h-4 mr-2" />Novo Contrato
          </Button>
        </div>
      </div>

      {precosAnp && precosAnp.semanas.length > 0 && (
        <Card className="border-blue-200 bg-blue-50/30">
          <CardContent className="p-4">
            <h2 className="font-semibold text-slate-800 flex items-center gap-2 mb-4">
              <TrendingUp className="w-4 h-4 text-blue-600" />
              Preços ANP — {precosAnp.semanas[0].municipio}-{precosAnp.semanas[0].estado}
            </h2>
            <div className="space-y-6">
              {precosAnp.semanas.map((semana, sIdx) => (
                <div key={sIdx} className={sIdx > 0 ? 'pt-4 border-t border-blue-200/60' : ''}>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-medium text-slate-500">
                      Semana: {fmtData(semana.data_inicial)} a {fmtData(semana.data_final)}
                    </p>
                    {semana.url_planilha && (
                      <a
                        href={semana.url_planilha}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-blue-600 hover:text-blue-800 hover:underline flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Baixar planilha
                      </a>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                    {semana.precos.map((p, i) => (
                      <div key={i} className="rounded-lg border bg-white p-3 text-sm">
                        <p className="font-medium text-slate-700 truncate" title={p.produto}>{p.produto}</p>
                        <p className="text-lg font-bold text-blue-700 mt-1">
                          {p.unidade_medida === 'R$/l'
                            ? `R$ ${fmtPreco(p.preco_medio_revenda)}`
                            : fmt(p.preco_medio_revenda)}
                          <span className="text-xs font-normal text-slate-500 ml-1">{p.unidade_medida}</span>
                        </p>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {p.numero_postos} postos | min {p.unidade_medida === 'R$/l' ? `R$ ${fmtPreco(p.preco_minimo_revenda)}` : fmt(p.preco_minimo_revenda)} — max {p.unidade_medida === 'R$/l' ? `R$ ${fmtPreco(p.preco_maximo_revenda)}` : fmt(p.preco_maximo_revenda)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {erroPrecosAnp && (
        <Card className="border-amber-200 bg-amber-50/50">
          <CardContent className="p-4">
            <p className="text-sm text-amber-800">{erroPrecosAnp}</p>
            <p className="text-xs text-amber-600 mt-1">Baixe a planilha no site da ANP e use o upload manual se necessário.</p>
          </CardContent>
        </Card>
      )}

      {contratos.length === 0 && (
        <Card><CardContent className="py-10 text-center text-gray-400">Nenhum contrato cadastrado</CardContent></Card>
      )}

      <div className="space-y-4">
        {contratos.map(c => {
          const itens = c.itens || []
          const litros = (v: number) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} L`
          return (
            <Card key={c.id} className={isAtivo(c) ? 'border-l-4 border-l-green-500' : 'border-l-4 border-l-slate-300'}>
              <CardContent className="space-y-3 pt-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold break-words">Contrato {c.numero_contrato}</h2>
                      {isAtivo(c)
                        ? <Badge className="bg-green-100 text-green-800 border-green-300 flex items-center gap-1"><CheckCircle className="w-3 h-3" />Vigente</Badge>
                        : <Badge variant="secondary">{!c.ativo ? 'Inativo' : c.data_fim < hoje ? 'Vencido' : 'Futuro'}</Badge>}
                    </div>
                    <p className="text-sm">
                      <span className="text-muted-foreground">Secretaria: </span>
                      {c.secretaria_nome
                        ? <span className="font-medium">{c.secretaria_sigla ? `${c.secretaria_sigla} — ` : ''}{c.secretaria_nome}</span>
                        : <span className="text-amber-700">não definida</span>}
                    </p>
                    <p className="text-sm break-words">
                      <span className="text-muted-foreground">Posto: </span>
                      <span className="font-medium">{c.fornecedor_nome}</span>
                      {c.fornecedor_cnpj && <span className="text-muted-foreground"> · CNPJ {fmtCnpj(c.fornecedor_cnpj)}</span>}
                    </p>
                    <p className="text-sm"><span className="text-muted-foreground">Vigência: </span>{fmtData(c.data_inicio)} a {fmtData(c.data_fim)}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => abrir(c)}><Pencil className="w-3.5 h-3.5 mr-1" />Editar</Button>
                    <Button size="sm" variant="outline" className="text-red-600" onClick={() => excluir(c.id, c.numero_contrato)}><Trash2 className="w-3.5 h-3.5 mr-1" />Excluir</Button>
                  </div>
                </div>

                {itens.length > 0 ? (
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Combustível</TableHead>
                          <TableHead className="text-right">Preço do litro</TableHead>
                          <TableHead className="text-right">Contratado</TableHead>
                          <TableHead className="text-right">Consumido</TableHead>
                          <TableHead className="text-right">Saldo</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {itens.map((item, i) => {
                          const contratado = Number(item.quantidade_contratada) || 0
                          const consumido = Number(item.quantidade_consumida ?? 0) || 0
                          const saldo = Math.max(0, contratado - consumido)
                          return (
                            <TableRow key={i}>
                              <TableCell className="whitespace-normal break-words">{item.descricao}</TableCell>
                              <TableCell className="text-right whitespace-nowrap">R$ {fmtPreco(item.preco_litro)}</TableCell>
                              <TableCell className="text-right whitespace-nowrap">{litros(contratado)}</TableCell>
                              <TableCell className={`text-right whitespace-nowrap ${consumido > 0 ? 'text-orange-600 font-medium' : 'text-slate-400'}`}>{consumido > 0 ? litros(consumido) : '—'}</TableCell>
                              <TableCell className={`text-right whitespace-nowrap font-semibold ${saldo <= 0 ? 'text-red-600' : saldo < contratado * 0.1 ? 'text-amber-600' : 'text-green-700'}`}>{litros(saldo)}</TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <p className="text-sm">
                    <span className="text-muted-foreground">Preço do litro: </span><span className="font-mono">R$ {fmtPreco(c.preco_litro ?? 0)}</span>
                    {c.limite_litros_mensal ? <span className="text-muted-foreground"> · limite de {litros(Number(c.limite_litros_mensal))} por mês</span> : null}
                  </p>
                )}

                {c.saldo_inicial_litros != null && (
                  <div className="flex flex-wrap gap-x-8 gap-y-1 text-sm">
                    <span><span className="text-muted-foreground">Total contratado: </span><span className="font-medium">{litros(Number(c.saldo_inicial_litros))}</span>{c.valor_total_contrato != null && <span className="text-muted-foreground"> · {fmt(c.valor_total_contrato)}</span>}</span>
                    <span><span className="text-muted-foreground">Consumido: </span><span className="font-medium">{litros(Number(c.litros_consumidos ?? 0))}</span><span className="text-muted-foreground"> · {fmt(c.valor_consumido ?? 0)}</span></span>
                    {c.saldo_litros != null && <span><span className="text-muted-foreground">Saldo: </span><span className="font-semibold text-green-700">{litros(Number(c.saldo_litros))}</span>{c.saldo_valor != null && <span className="text-muted-foreground"> · {fmt(c.saldo_valor)}</span>}</span>}
                  </div>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Modal: Novo/Editar manual */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editando ? 'Editar Contrato' : 'Novo Contrato de Combustível'}</DialogTitle>
            <DialogDescription>Preencha os dados do contrato com o fornecedor (posto)</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Nº do Contrato *</Label>
              <Input placeholder="031/2025" value={form.numero_contrato}
                onChange={e => setForm({ ...form, numero_contrato: e.target.value })} />
            </div>
            <div className="space-y-1.5 col-span-2">
              <Label>Fornecedor (Posto) *</Label>
              <Input placeholder="Nome do posto / empresa" value={form.fornecedor_nome}
                onChange={e => setForm({ ...form, fornecedor_nome: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>CNPJ do Fornecedor</Label>
              <Input placeholder="00.000.000/0001-00" value={form.fornecedor_cnpj}
                onChange={e => setForm({ ...form, fornecedor_cnpj: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Preço por Litro (R$) *</Label>
              <Input type="number" step="0.0001" min="0" placeholder="7,5000"
                value={form.preco_litro}
                onChange={e => setForm({ ...form, preco_litro: e.target.value })} />
              <p className="text-xs text-gray-400">4 casas decimais (ex: 7,5000)</p>
            </div>
            <div className="space-y-1.5">
              <Label>Limite Mensal (litros)</Label>
              <Input type="number" step="0.001" min="0" placeholder="1500,000"
                value={form.limite_litros_mensal}
                onChange={e => setForm({ ...form, limite_litros_mensal: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Data Início *</Label>
              <Input type="date" value={form.data_inicio}
                onChange={e => setForm({ ...form, data_inicio: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Data Fim *</Label>
              <Input type="date" value={form.data_fim}
                onChange={e => setForm({ ...form, data_fim: e.target.value })} />
            </div>
            <div className="space-y-1.5 col-span-2">
              <Label>Observações</Label>
              <Textarea rows={2} value={form.observacoes}
                onChange={e => setForm({ ...form, observacoes: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancelar</Button>
            <Button onClick={salvar} disabled={actionLoading || !form.numero_contrato || !form.fornecedor_nome || !form.preco_litro || !form.data_inicio || !form.data_fim}>
              {actionLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {editando ? 'Salvar' : 'Cadastrar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal: Importar do cadastro de contratos */}
      <Dialog open={modalImportarOpen} onOpenChange={setModalImportarOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Importar Contrato do Cadastro</DialogTitle>
            <DialogDescription>
              Selecione um contrato vigente. Itens, quantidades e valores em LITRO serão importados. Informe o preço por litro e o limite mensal (opcional).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Contrato *</Label>
              <Select value={contratoImportarId} onValueChange={setContratoImportarId}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione o contrato de combustível" />
                </SelectTrigger>
                <SelectContent>
                  {contratosDisponiveis.length === 0 && (
                    <SelectItem value="_empty" disabled>Nenhum contrato vigente encontrado</SelectItem>
                  )}
                  {contratosDisponiveis.map(c => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.numero_contrato} — {c.fornecedor_razao_social}
                      {c.data_vigencia_inicio && ` (${fmtData(c.data_vigencia_inicio)} a ${fmtData(c.data_vigencia_fim)})`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {contratoSelecionado && (
              <div className="rounded-lg border bg-muted/50 p-3 text-sm">
                <p className="font-medium">{contratoSelecionado.numero_contrato} — {contratoSelecionado.fornecedor_razao_social}</p>
                <p className="text-muted-foreground">CNPJ: {contratoSelecionado.fornecedor_cnpj}</p>
                <p className="text-muted-foreground">Vigência: {fmtData(contratoSelecionado.data_vigencia_inicio)} a {fmtData(contratoSelecionado.data_vigencia_fim)}</p>
                {contratoSelecionado.objeto && (
                  <p className="text-muted-foreground mt-1 whitespace-pre-wrap break-words">{contratoSelecionado.objeto}</p>
                )}
                {(contratoSelecionado.itens || []).filter((i: ItemContratoPrincipal) => i.unidade_medida === 'LITRO').length > 0 && (
                  <div className="mt-2 pt-2 border-t border-border/50">
                    <p className="text-xs font-medium text-muted-foreground mb-1">Itens em LITRO (serão importados):</p>
                    <ul className="text-xs text-muted-foreground space-y-1">
                      {(contratoSelecionado.itens || []).filter((i: ItemContratoPrincipal) => i.unidade_medida === 'LITRO').map((item: ItemContratoPrincipal, idx: number) => (
                        <li key={idx} className="whitespace-pre-wrap break-words">
                          • {item.descricao} — {Number(item.quantidade_contratada || 0).toLocaleString('pt-BR', { minimumFractionDigits: 3 })} L × R$ {Number(item.valor_unitario || 0).toLocaleString('pt-BR', { minimumFractionDigits: 4 })} = {fmt(Number(item.valor_total || 0))}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              {(contratoSelecionado?.itens || []).filter((i: ItemContratoPrincipal) => i.unidade_medida === 'LITRO').length === 0 ? (
              <div className="space-y-1.5">
                <Label>Preço por Litro (R$) *</Label>
                <Input type="number" step="0.0001" min="0" placeholder="7,5000"
                  value={precoLitroImportar}
                  onChange={e => setPrecoLitroImportar(e.target.value)} />
                <p className="text-xs text-gray-400">Obrigatório quando o contrato não tem itens em LITRO</p>
              </div>
              ) : (
              <div className="space-y-1.5 col-span-2">
                <p className="text-sm text-muted-foreground">Todos os itens em LITRO serão importados com descrição, quantidade, preço e valor.</p>
              </div>
              )}
              <div className="space-y-1.5">
                <Label>Limite Mensal (litros)</Label>
                <Input type="number" step="0.001" min="0" placeholder="1500,000"
                  value={limiteLitrosImportar}
                  onChange={e => setLimiteLitrosImportar(e.target.value)} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalImportarOpen(false)}>Cancelar</Button>
            <Button onClick={importarContrato} disabled={actionLoading || !contratoImportarId || ((contratoSelecionado?.itens || []).filter((i: ItemContratoPrincipal) => i.unidade_medida === 'LITRO').length === 0 && (!precoLitroImportar || parseFloat(precoLitroImportar) <= 0))}>
              {actionLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Importar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
