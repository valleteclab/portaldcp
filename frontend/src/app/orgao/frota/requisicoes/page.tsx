'use client'

import { useSecretarias } from "@/components/secretarias/SecretariasCard"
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
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  ClipboardList, Plus, CheckCircle, XCircle, Loader2, Search,
  Copy, Trash2, QrCode, Share2,
} from 'lucide-react'
import { API_URL, authFetch } from '@/lib/api'
import { toast } from "sonner"
import { abrirRelatorioAbastecimentos, baixarArquivo, type RelatorioAbastecimentos } from '@/lib/frota/relatorio-abastecimentos'
import { confirmarAcao } from "@/components/DialogoGlobal"

interface Veiculo { id: string; placa: string; modelo: string; marca: string; tipo_combustivel: string; chassi?: string; renavam?: string; ativo?: boolean }
interface Contrato { id: string; numero_contrato: string; fornecedor_nome: string; preco_litro: number; limite_litros_mensal?: number; itens?: { descricao: string; preco_litro: number; quantidade_contratada: number; quantidade_consumida?: number; valor_total: number }[] }

interface Requisicao {
  id: string; codigo: string; codigo_posto?: string; solicitante_nome: string; solicitante_cargo?: string
  veiculo_placa: string; veiculo_modelo?: string; veiculo_categoria?: 'FROTA' | 'AVULSO' | null; veiculo_id?: string | null; tipo_combustivel: string
  quantidade_autorizada: number; quantidade_solicitada?: number | null; quantidade_abastecida?: number; finalidade: string
  status: string; data_requisicao: string; data_autorizacao?: string
  autorizado_por?: string; motivo_negacao?: string; data_abastecimento?: string
  valor_total?: number; contrato?: Contrato; token_acesso?: string
  cota_solicitante?: { cota_mensal: number; cota_extra: number; cota_total: number; usados: number; abertos: number; disponivel: number | null }
}

const TIPOS_COMBUSTIVEL = ['GASOLINA', 'ETANOL', 'DIESEL', 'FLEX', 'GNV', 'ELETRICO']
const LABEL_COMB: Record<string, string> = { GASOLINA: 'Gasolina', ETANOL: 'Etanol', DIESEL: 'Diesel', FLEX: 'Flex', GNV: 'GNV', ELETRICO: 'Elétrico', GASOLINA_COMUM: 'Gasolina comum', GASOLINA_ADITIVADA: 'Gasolina aditivada', DIESEL_S10: 'Diesel S10', DIESEL_S10_ADITIVADO: 'Diesel S10 aditivado', DIESEL_S500: 'Diesel S500', ARLA: 'Arla 32' }
interface ContratoDoCombustivel { id: string; numero: string; posto: string; saldo: number; preco_litro: number; proprio: boolean }
interface CombustivelDisponivel { classe: string; rotulo: string; saldo: number; preco_litro: number; contratos?: ContratoDoCombustivel[] }

const fmt = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0)
const fmtLitros = (v: number, dec = 3) => `${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec })} L`
const fmtData = (d: string) => {
  if (!d) return '—'
  const dt = new Date(d)
  const isTimestamp = d.includes('T')
  if (isTimestamp) return `${String(dt.getDate()).padStart(2,'0')}/${String(dt.getMonth()+1).padStart(2,'0')} · ${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`
  return d.split('-').reverse().join('/')
}

const statusBadge = (s: string) => {
  switch (s) {
    case 'ABASTECIDO': return <Badge className="bg-green-100 text-green-800 border-green-200">✓ Abastecido</Badge>
    case 'AUTORIZADO': return <Badge className="bg-yellow-100 text-yellow-800 border-yellow-200">⏳ Autorizado</Badge>
    case 'PENDENTE': return <Badge className="bg-blue-100 text-blue-800 border-blue-200">🔵 Pendente</Badge>
    case 'NEGADO': return <Badge className="bg-red-100 text-red-800 border-red-200">✗ Negado</Badge>
    case 'CANCELADO': return <Badge variant="secondary">Cancelado</Badge>
    default: return <Badge>{s}</Badge>
  }
}

const vazio = {
  solicitante_nome: '', solicitante_cargo: '', veiculo_categoria: 'FROTA' as 'FROTA' | 'AVULSO', veiculo_id: '', veiculo_placa: '',
  veiculo_modelo: '', tipo_combustivel: 'GASOLINA', unidade_id: '', contrato_id: '', quantidade_autorizada: '',
  finalidade: '', data_requisicao: new Date().toISOString().split('T')[0], observacoes: '',
}

export default function RequisicoesPage() {
  const [requisicoes, setRequisicoes] = useState<Requisicao[]>([])
  const [veiculos, setVeiculos] = useState<Veiculo[]>([])
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [mes, setMes] = useState(new Date().toISOString().slice(0, 7))
  const [filtroStatus, setFiltroStatus] = useState('TODOS')
  const [search, setSearch] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState(vazio)
  // Secretarias: o pedido é de uma secretaria e só usa os contratos de combustível dela
  const orgaoId = typeof window === 'undefined' ? null : (() => { try { return JSON.parse(localStorage.getItem('orgao') || '{}').id || null } catch { return null } })()
  const { secretarias } = useSecretarias(orgaoId)
  const [combustiveis, setCombustiveis] = useState<CombustivelDisponivel[]>([])
  // Contratos (postos) que valem para a secretaria e o combustível escolhidos; o primeiro é o preferido
  const contratosDoTipo = combustiveis.find((c) => c.classe === form.tipo_combustivel)?.contratos ?? []
  const contratoEscolhido = contratosDoTipo.find((c) => c.id === form.contrato_id) ?? contratosDoTipo[0] ?? null
  useEffect(() => {
    // trocou a secretaria ou o combustível: volta para o contrato preferido
    setForm((f) => (contratosDoTipo.some((c) => c.id === f.contrato_id) ? f : { ...f, contrato_id: contratosDoTipo[0]?.id ?? '' }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.tipo_combustivel, form.unidade_id, combustiveis])

  // A secretaria vem do usuário: quem é de uma secretaria fica nela; só quem tem acesso a todas escolhe
  const [acesso, setAcesso] = useState<{ todas: boolean; secretaria: { id: string; nome: string } | null }>({ todas: true, secretaria: null })
  useEffect(() => {
    authFetch(`${API_URL}/api/frota/minha-secretaria`).then(async (r) => { if (r.ok) setAcesso(await r.json()) }).catch(() => undefined)
  }, [])
  useEffect(() => {
    if (modalOpen && !acesso.todas && acesso.secretaria) setForm((f) => (f.unidade_id === acesso.secretaria!.id ? f : { ...f, unidade_id: acesso.secretaria!.id }))
  }, [modalOpen, acesso])
  useEffect(() => {
    if (!modalOpen) return
    authFetch(`${API_URL}/api/frota/combustiveis${form.unidade_id ? `?unidade_id=${form.unidade_id}` : ''}`)
      .then(async (r) => {
        const lista: CombustivelDisponivel[] = r.ok ? await r.json() : []
        setCombustiveis(lista)
        // com contratos por combustível, o tipo passa a ser um dos que a secretaria tem
        if (lista.length) setForm((f) => (lista.some((c) => c.classe === f.tipo_combustivel) ? f : { ...f, tipo_combustivel: lista[0].classe }))
      })
      .catch(() => setCombustiveis([]))
  }, [modalOpen, form.unidade_id])

  const [modalNegar, setModalNegar] = useState(false)
  const [reqSelecionada, setReqSelecionada] = useState<Requisicao | null>(null)
  const [motivoNegacao, setMotivoNegacao] = useState('')
  // Autorizar: o gestor confirma os litros e pode liberar menos do que foi pedido
  const [reqAutorizar, setReqAutorizar] = useState<Requisicao | null>(null)
  const [litrosLiberar, setLitrosLiberar] = useState('')
  const [contratoAtivo, setContratoAtivo] = useState<Contrato | null>(null)
  const [erroSaldo, setErroSaldo] = useState<string | null>(null)
  const [podeExcluirRequisicao, setPodeExcluirRequisicao] = useState(false)

  const carregarContratoAtivo = useCallback(async () => {
    const res = await authFetch(`${API_URL}/api/frota/contratos/ativo`)
    if (res.ok) {
      const data = await res.json()
      setContratoAtivo(data)
    } else {
      setContratoAtivo(null)
    }
  }, [])

  const carregar = useCallback(async () => {
    const params = new URLSearchParams({ mes })
    if (filtroStatus !== 'TODOS') params.set('status', filtroStatus)
    const [resReq, resVeic, resPodeExcluir] = await Promise.all([
      authFetch(`${API_URL}/api/frota/requisicoes?${params}`),
      authFetch(`${API_URL}/api/frota/veiculos`),
      authFetch(`${API_URL}/api/frota/requisicoes/posso-excluir`),
    ])
    if (resReq.ok) setRequisicoes(await resReq.json())
    if (resVeic.ok) setVeiculos(await resVeic.json())
    if (resPodeExcluir.ok) {
      const { pode } = await resPodeExcluir.json()
      setPodeExcluirRequisicao(!!pode)
    }
    setLoading(false)
  }, [mes, filtroStatus])

  useEffect(() => { carregar() }, [carregar])

  const abrirModal = () => {
    setForm(vazio)
    setErroSaldo(null)
    setModalOpen(true)
    carregarContratoAtivo()
  }

  const onVeiculoChange = (id: string) => {
    const v = veiculos.find(v => v.id === id)
    setForm(f => ({
      ...f, veiculo_id: id,
      veiculo_placa: v?.placa || '', veiculo_modelo: v ? `${v.modelo} (${v.marca})` : '',
      tipo_combustivel: v?.tipo_combustivel || f.tipo_combustivel,
    }))
  }

  const salvar = async () => {
    setActionLoading(true)
    setErroSaldo(null)
    try {
      const payload = {
        ...form,
        quantidade_autorizada: parseFloat(form.quantidade_autorizada as any) || 0,
        veiculo_id: form.veiculo_id || undefined,
        unidade_id: form.unidade_id || undefined,
        contrato_id: contratoEscolhido?.id || undefined,
      }
      const res = await authFetch(`${API_URL}/api/frota/requisicoes`, { method: 'POST', body: JSON.stringify(payload) })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        const msg = e.message || 'Erro ao criar requisição'
        setErroSaldo(msg)
        return
      }
      setModalOpen(false)
      carregar()
    } finally { setActionLoading(false) }
  }

  const getSaldoParaTipo = (tipo: string): number | null => {
    if (!contratoAtivo?.itens?.length) return null
    const tipoNorm = String(tipo || '').toLowerCase()
    const item = contratoAtivo.itens.find((i) => {
      const desc = String(i.descricao || '').toLowerCase()
      return desc.includes(tipoNorm) || tipoNorm.includes(desc) || desc === tipoNorm
    })
    if (!item) return null
    const qtdContratada = Number(item.quantidade_contratada) || 0
    const qtdConsumida = Number(item.quantidade_consumida ?? 0) || 0
    return Math.max(0, qtdContratada - qtdConsumida)
  }

  // Relatório do mês (pedido × liberado × abastecido): folha para imprimir/PDF ou planilha
  const [gerandoRelatorio, setGerandoRelatorio] = useState(false)
  const relatorioDoMes = async (formato: 'imprimir' | 'csv') => {
    setGerandoRelatorio(true)
    // A janela abre já no clique: depois da espera da rede o navegador a bloquearia como pop-up.
    const janela = formato === 'imprimir' ? window.open('', '_blank') : null
    try {
      const res = await authFetch(`${API_URL}/api/frota/relatorio/abastecimentos?mes=${mes}${formato === 'csv' ? '&formato=csv' : ''}`)
      if (!res.ok) { janela?.close(); toast.error('Não foi possível gerar o relatório.'); return }
      if (formato === 'csv') { baixarArquivo(await res.blob(), `abastecimentos_${mes}.csv`); return }
      const rel: RelatorioAbastecimentos = await res.json()
      if (!abrirRelatorioAbastecimentos(rel, false, janela)) toast.error('O navegador bloqueou a janela do relatório. Permita pop-ups para este site.')
    } catch { janela?.close(); toast.error('Não foi possível gerar o relatório.') } finally { setGerandoRelatorio(false) }
  }

  const litrosPedidos = (r: Requisicao) => Number(r.quantidade_solicitada ?? r.quantidade_autorizada) || 0
  const abrirAutorizar = (req: Requisicao) => { setReqAutorizar(req); setLitrosLiberar(String(litrosPedidos(req))) }
  const litrosLiberarNum = Number(String(litrosLiberar).replace(',', '.'))
  const liberarInvalido = !reqAutorizar || !Number.isFinite(litrosLiberarNum) || litrosLiberarNum <= 0 || litrosLiberarNum > litrosPedidos(reqAutorizar) + 0.0005

  const autorizar = async () => {
    const req = reqAutorizar
    if (!req || liberarInvalido) return
    setActionLoading(true)
    try {
      const res = await authFetch(`${API_URL}/api/frota/requisicoes/${req.id}/autorizar`, {
        method: 'PUT', body: JSON.stringify({ quantidade_autorizada: litrosLiberarNum }),
      })
      if (!res.ok) { const e = await res.json().catch(() => ({})); toast.error(e.message || 'Erro'); return }
      const atualizada: Requisicao = await res.json()
      setReqAutorizar(null)
      carregar()
      if (atualizada.token_acesso) {
        window.open(`/frota/req/${atualizada.token_acesso}`, '_blank')
      }
    } finally { setActionLoading(false) }
  }

  const confirmarNegar = async () => {
    if (!reqSelecionada) return
    setActionLoading(true)
    try {
      const res = await authFetch(`${API_URL}/api/frota/requisicoes/${reqSelecionada.id}/negar`, {
        method: 'PUT', body: JSON.stringify({ motivo: motivoNegacao }),
      })
      if (!res.ok) { const e = await res.json().catch(() => ({})); toast.error(e.message || 'Erro'); return }
      setModalNegar(false); setReqSelecionada(null); setMotivoNegacao(''); carregar()
    } finally { setActionLoading(false) }
  }

  const cancelar = async (req: Requisicao) => {
    if (!(await confirmarAcao({ titulo: 'Confirmação', mensagem: `Cancelar a requisição ${req.codigo}?`, destrutivo: true }))) return
    await authFetch(`${API_URL}/api/frota/requisicoes/${req.id}/cancelar`, { method: 'PUT' })
    carregar()
  }

  const excluir = async (req: Requisicao) => {
    if (!(await confirmarAcao({ titulo: 'Confirmação', mensagem: 'Excluir esta requisição? O saldo do contrato será restaurado.', destrutivo: true }))) return
    setActionLoading(true)
    try {
      const res = await authFetch(`${API_URL}/api/frota/requisicoes/${req.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        toast.error(e.message || 'Erro ao excluir')
        return
      }
      carregar()
    } finally { setActionLoading(false) }
  }

  const copiarCodigo = (codigo: string) => {
    navigator.clipboard?.writeText(codigo).catch(() => {})
  }

  const compartilharWhatsApp = (token: string) => {
    const url = `${window.location.origin}/frota/req/${token}`
    const texto = `📋 Ordem de Fornecimento de Combustível\n\nAcesse o link para ver a autorização e QR Code:\n${url}`
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank')
  }

  const filtradas = requisicoes.filter(r => {
    if (!search) return true
    return [r.codigo, r.solicitante_nome, r.veiculo_placa].some(v => v?.toLowerCase().includes(search.toLowerCase()))
  })

  if (loading) return <div className="flex justify-center py-24"><Loader2 className="w-8 h-8 animate-spin text-blue-500" /></div>

  return (
    <div className="space-y-4 p-6">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <ClipboardList className="w-5 h-5 text-blue-600" />Requisições de Abastecimento
        </h1>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={() => relatorioDoMes('imprimir')} disabled={gerandoRelatorio} title="Pedido, liberado e abastecido de cada requisição do mês selecionado">
            {gerandoRelatorio ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ClipboardList className="w-4 h-4 mr-2" />}Relatório do mês
          </Button>
          <Button variant="outline" onClick={() => relatorioDoMes('csv')} disabled={gerandoRelatorio}>Planilha</Button>
          <Button onClick={abrirModal}><Plus className="w-4 h-4 mr-2" />Nova Requisição</Button>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex gap-2 flex-wrap">
        <Input type="month" className="w-36" value={mes} onChange={e => setMes(e.target.value)} />
        <select
          className="border rounded-md px-2 py-1.5 text-sm text-gray-700"
          value={filtroStatus}
          onChange={e => setFiltroStatus(e.target.value)}
        >
          <option value="TODOS">Todos os status</option>
          <option value="PENDENTE">Pendente</option>
          <option value="AUTORIZADO">Autorizado</option>
          <option value="ABASTECIDO">Abastecido</option>
          <option value="NEGADO">Negado</option>
          <option value="CANCELADO">Cancelado</option>
        </select>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <Input className="pl-8 w-52 text-sm" placeholder="Buscar código, solicitante, placa..."
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="text-xs uppercase text-gray-500">
                <TableHead>Código</TableHead>
                <TableHead>Solicitante</TableHead>
                <TableHead>Placa / Veículo</TableHead>
                <TableHead>Combustível</TableHead>
                <TableHead className="text-right">Qtd. Auth.</TableHead>
                <TableHead className="text-right">Abastecido</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead>Data</TableHead>
                <TableHead>Status</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtradas.length === 0 && (
                <TableRow><TableCell colSpan={10} className="text-center py-10 text-gray-400">Nenhuma requisição encontrada</TableCell></TableRow>
              )}
              {filtradas.map(r => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <span className="font-mono text-blue-600 font-medium text-sm">{r.codigo}</span>
                      <button onClick={() => copiarCodigo(r.codigo)} className="text-gray-300 hover:text-gray-500">
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                    {r.codigo_posto && (
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className="font-mono text-orange-600 font-semibold text-xs tracking-wider">{r.codigo_posto}</span>
                        <span className="text-xs text-gray-400">posto</span>
                      </div>
                    )}
                    <p className="text-xs text-gray-400">{fmtData(r.data_requisicao)}</p>
                  </TableCell>
                  <TableCell>
                    <p className="text-sm font-medium">{r.solicitante_nome}</p>
                    {r.solicitante_cargo && <p className="text-xs text-gray-400">{r.solicitante_cargo}</p>}
                    {r.cota_solicitante && r.cota_solicitante.disponivel != null && (
                      <p className={`text-xs mt-0.5 ${r.status === 'PENDENTE' && r.cota_solicitante.disponivel + 0.0005 < Number(r.quantidade_autorizada) ? 'text-amber-600 font-medium' : 'text-gray-400'}`}
                        title={`Cota ${fmtLitros(r.cota_solicitante.cota_mensal)}${r.cota_solicitante.cota_extra > 0 ? ` + ${fmtLitros(r.cota_solicitante.cota_extra)} extra` : ''} · usados ${fmtLitros(r.cota_solicitante.usados)} · em aberto ${fmtLitros(r.cota_solicitante.abertos)}`}>
                        Cota: {fmtLitros(r.cota_solicitante.disponivel, 1)} disp. · {fmtLitros(r.cota_solicitante.abertos, 1)} em aberto
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <p className="font-mono font-semibold text-sm">
                      {r.veiculo_placa}
                      {(r.veiculo_categoria ?? (r.veiculo_id ? 'FROTA' : 'AVULSO')) === 'AVULSO' && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase text-amber-800">Avulso</span>}
                    </p>
                    {r.veiculo_modelo && <p className="text-xs text-gray-400">{r.veiculo_modelo}</p>}
                  </TableCell>
                  <TableCell className="text-sm">{LABEL_COMB[r.tipo_combustivel] || r.tipo_combustivel}</TableCell>
                  <TableCell className="text-right font-semibold text-orange-600">
                    {fmtLitros(r.quantidade_autorizada)}
                    {r.status !== 'PENDENTE' && litrosPedidos(r) > Number(r.quantidade_autorizada) + 0.0005 && (
                      <p className="text-xs font-normal text-gray-400">pediu {fmtLitros(litrosPedidos(r))}</p>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {r.status === 'ABASTECIDO' ? <span className="text-green-700 font-semibold">{fmtLitros(r.quantidade_abastecida || 0)}</span> : '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    {r.status === 'ABASTECIDO' ? fmt(r.valor_total || 0) : '—'}
                  </TableCell>
                  <TableCell className="text-xs text-gray-500">{fmtData(r.data_requisicao)}</TableCell>
                  <TableCell>{statusBadge(r.status)}</TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      {r.status === 'PENDENTE' && (
                        <>
                          <Button size="sm" variant="ghost" className="text-green-600 hover:text-green-800 text-xs px-2" onClick={() => abrirAutorizar(r)}>
                            <CheckCircle className="w-3.5 h-3.5 mr-1" />Auth.
                          </Button>
                          <Button size="sm" variant="ghost" className="text-red-500 hover:text-red-700 text-xs px-2"
                            onClick={() => { setReqSelecionada(r); setMotivoNegacao(''); setModalNegar(true) }}>
                            <XCircle className="w-3.5 h-3.5 mr-1" />Negar
                          </Button>
                        </>
                      )}
                      {r.status === 'AUTORIZADO' && r.token_acesso && (
                        <>
                          <Button size="sm" variant="ghost" className="text-blue-500 hover:text-blue-700 text-xs px-2"
                            title="Ver autorização / QR Code"
                            onClick={() => window.open(`/frota/req/${r.token_acesso}`, '_blank')}>
                            <QrCode className="w-3.5 h-3.5" />
                          </Button>
                          <Button size="sm" variant="ghost" className="text-green-600 hover:text-green-800 text-xs px-2"
                            title="Compartilhar via WhatsApp"
                            onClick={() => compartilharWhatsApp(r.token_acesso!)}>
                            <Share2 className="w-3.5 h-3.5" />
                          </Button>
                        </>
                      )}
                      {['PENDENTE', 'AUTORIZADO'].includes(r.status) && (
                        <Button size="sm" variant="ghost" className="text-gray-400 hover:text-gray-600" title="Cancelar" onClick={() => cancelar(r)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      {podeExcluirRequisicao && (
                        <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-800 hover:bg-red-50" title="Excluir (restaura saldo do contrato)" onClick={() => excluir(r)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {filtradas.filter(r => r.status === 'ABASTECIDO').length > 0 && (
            <div className="flex justify-end gap-6 text-sm font-semibold text-gray-700 border-t px-4 py-2">
              <span>TOTAL DO MÊS:&nbsp;
                <span className="text-orange-600">{fmtLitros(filtradas.filter(r => r.status === 'ABASTECIDO').reduce((s, r) => s + Number(r.quantidade_abastecida || 0), 0), 3)}</span>
              </span>
              <span className="text-green-700">{fmt(filtradas.filter(r => r.status === 'ABASTECIDO').reduce((s, r) => s + Number(r.valor_total || 0), 0))}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modal Nova Requisição */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Nova Requisição de Abastecimento</DialogTitle>
            <DialogDescription>Preencha os dados da solicitação</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5 col-span-2">
              <Label>Solicitante *</Label>
              <Input placeholder="Nome completo do solicitante"
                value={form.solicitante_nome} onChange={e => setForm({ ...form, solicitante_nome: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Cargo</Label>
              <Input placeholder="Ex: Vereador, Presidente..."
                value={form.solicitante_cargo} onChange={e => setForm({ ...form, solicitante_cargo: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Data da Requisição *</Label>
              <Input type="date" value={form.data_requisicao}
                onChange={e => setForm({ ...form, data_requisicao: e.target.value })} />
            </div>
            <div className="space-y-1.5 col-span-2">
              <Label>Veículo *</Label>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Categoria do veículo">
                {([['FROTA', 'Da frota', 'Veículo oficial, cadastrado'], ['AVULSO', 'Avulso', 'De fora do cadastro (particular, cedido)']] as const).map(([valor, nome, texto]) => (
                  <button key={valor} type="button" role="radio" aria-checked={form.veiculo_categoria === valor}
                    onClick={() => setForm(f => ({ ...f, veiculo_categoria: valor, veiculo_id: '', veiculo_placa: '', veiculo_modelo: '' }))}
                    className={`rounded-lg border px-3 py-2 text-left text-sm ${form.veiculo_categoria === valor ? 'border-blue-600 bg-blue-50' : 'border-slate-200 hover:border-slate-300'}`}>
                    <span className="font-semibold">{nome}</span>
                    <span className="block text-xs text-muted-foreground">{texto}</span>
                  </button>
                ))}
              </div>
            </div>
            {form.veiculo_categoria === 'FROTA' ? (
              <div className="space-y-1.5 col-span-2">
                <Select value={form.veiculo_id || undefined} onValueChange={v => onVeiculoChange(v)}>
                  <SelectTrigger><SelectValue placeholder="Selecione o veículo da frota" /></SelectTrigger>
                  <SelectContent>
                    {veiculos.filter(v => v.ativo !== false).map(v => (
                      <SelectItem key={v.id} value={v.id}>{v.placa} — {v.modelo} ({v.marca})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!veiculos.some(v => v.ativo !== false) && <p className="text-xs text-amber-700">Nenhum veículo cadastrado na frota. Cadastre em Frota e Combustível, ou marque o veículo como avulso.</p>}
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label>Placa *</Label>
                  <Input placeholder="ABC-1234" value={form.veiculo_placa}
                    onChange={e => setForm({ ...form, veiculo_placa: e.target.value.toUpperCase() })} />
                </div>
                <div className="space-y-1.5">
                  <Label>Modelo do veículo *</Label>
                  <Input placeholder="Ex: Hilux (Toyota)"
                    value={form.veiculo_modelo} onChange={e => setForm({ ...form, veiculo_modelo: e.target.value })} />
                </div>
              </>
            )}
            {secretarias.length > 0 && !acesso.todas && acesso.secretaria && (
              <div className="col-span-2 rounded-lg border bg-slate-50 px-3 py-2 text-sm">
                Pedido da secretaria <b>{acesso.secretaria.nome}</b>, a sua. Ele usa os contratos de combustível dela (ou o geral da prefeitura).
              </div>
            )}
            {secretarias.length > 0 && acesso.todas && (
              <div className="space-y-1.5 col-span-2">
                <Label>Secretaria *</Label>
                <Select value={form.unidade_id || undefined} onValueChange={v => setForm({ ...form, unidade_id: v })}>
                  <SelectTrigger><SelectValue placeholder="De qual secretaria é o pedido" /></SelectTrigger>
                  <SelectContent>
                    {secretarias.map(u => <SelectItem key={u.id} value={u.id}>{u.sigla ? `${u.sigla} — ` : ''}{u.nome}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">Você tem acesso a todas as secretarias: escolha de qual é este pedido.</p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Tipo Combustível *</Label>
              <Select value={form.tipo_combustivel} onValueChange={v => setForm({ ...form, tipo_combustivel: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {combustiveis.length > 0
                    ? combustiveis.map(c => <SelectItem key={c.classe} value={c.classe}>{c.rotulo}</SelectItem>)
                    : TIPOS_COMBUSTIVEL.map(t => <SelectItem key={t} value={t}>{LABEL_COMB[t] || t}</SelectItem>)}
                </SelectContent>
              </Select>
              {secretarias.length > 0 && form.unidade_id && combustiveis.length === 0 && <p className="text-xs text-amber-700">Esta secretaria não tem contrato de combustível vigente.</p>}
            </div>
            {contratoEscolhido && (
              <div className="space-y-1.5 col-span-2">
                <Label>Posto e contrato</Label>
                {contratosDoTipo.length > 1 ? (
                  <Select value={contratoEscolhido.id} onValueChange={v => setForm({ ...form, contrato_id: v })}>
                    <SelectTrigger className="h-auto min-h-9 whitespace-normal text-left [&>span]:line-clamp-none"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {contratosDoTipo.map(c => <SelectItem key={c.id} value={c.id}>Contrato {c.numero} · saldo {fmtLitros(c.saldo, 0)} · {c.posto}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="rounded-md border bg-slate-50 px-3 py-2 text-sm">{contratoEscolhido.posto} · contrato {contratoEscolhido.numero}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {contratoEscolhido.proprio ? 'Contrato da própria secretaria.' : 'A secretaria não tem contrato próprio deste combustível: vale o contrato geral da prefeitura.'}
                  {contratosDoTipo.length > 1 ? ' Há mais de um contrato: escolha em qual posto abastecer.' : ''}
                </p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Quantidade Autorizada (litros) *</Label>
              <Input type="number" step="0.001" min="0" placeholder="0,000"
                value={form.quantidade_autorizada}
                onChange={e => setForm({ ...form, quantidade_autorizada: e.target.value })} />
              {(() => {
                const saldo = contratoEscolhido ? contratoEscolhido.saldo : getSaldoParaTipo(form.tipo_combustivel)
                return saldo === null ? null : (
                  <p className="text-xs text-muted-foreground">
                    Saldo disponível: {fmtLitros(saldo, 3)} de {(LABEL_COMB[form.tipo_combustivel] || form.tipo_combustivel).toLowerCase()}{contratoEscolhido ? ` no contrato ${contratoEscolhido.numero}` : ''}
                  </p>
                )
              })()}
            </div>
            <div className="space-y-1.5 col-span-2">
              <Label>Finalidade *</Label>
              <Input placeholder="Ex: Fiscalização obras — Bairro Cohab"
                value={form.finalidade} onChange={e => setForm({ ...form, finalidade: e.target.value })} />
            </div>
            <div className="space-y-1.5 col-span-2">
              <Label>Observações</Label>
              <Textarea rows={2} value={form.observacoes}
                onChange={e => setForm({ ...form, observacoes: e.target.value })} />
            </div>
            {erroSaldo && (
              <div className="col-span-2 rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-700">
                {erroSaldo}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancelar</Button>
            <Button onClick={salvar} disabled={actionLoading || !form.solicitante_nome || (secretarias.length > 0 && !form.unidade_id) || !form.veiculo_placa || (form.veiculo_categoria === 'AVULSO' && !form.veiculo_modelo.trim()) || !form.finalidade || !form.quantidade_autorizada}>
              {actionLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Criar Requisição
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Negar */}
      <Dialog open={!!reqAutorizar} onOpenChange={(aberto) => { if (!aberto) setReqAutorizar(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-green-700">
              <CheckCircle className="w-5 h-5" />Autorizar requisição
            </DialogTitle>
            <DialogDescription>{reqAutorizar?.codigo} — {reqAutorizar?.solicitante_nome} · {reqAutorizar?.veiculo_placa}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="litros-liberar">Litros liberados</Label>
            <Input id="litros-liberar" type="number" min="0.001" step="0.001" inputMode="decimal"
              value={litrosLiberar} onChange={e => setLitrosLiberar(e.target.value)} />
            <p className="text-xs text-gray-500">
              Pedido: {reqAutorizar ? fmtLitros(litrosPedidos(reqAutorizar)) : ''}. Você pode liberar menos; o que não for liberado volta para a cota do solicitante.
            </p>
            {reqAutorizar && litrosLiberarNum > litrosPedidos(reqAutorizar) + 0.0005 && (
              <p className="text-xs text-red-600">Não é possível liberar mais do que foi pedido.</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReqAutorizar(null)}>Cancelar</Button>
            <Button className="bg-green-600 hover:bg-green-700" onClick={autorizar} disabled={actionLoading || liberarInvalido}>
              {actionLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {reqAutorizar && litrosLiberarNum < litrosPedidos(reqAutorizar) - 0.0005 ? 'Autorizar em parte' : 'Autorizar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={modalNegar} onOpenChange={setModalNegar}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <XCircle className="w-5 h-5" />Negar Requisição
            </DialogTitle>
            <DialogDescription>{reqSelecionada?.codigo} — {reqSelecionada?.solicitante_nome}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Motivo da negação</Label>
            <Textarea rows={3} placeholder="Informe o motivo (opcional)"
              value={motivoNegacao} onChange={e => setMotivoNegacao(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalNegar(false)}>Cancelar</Button>
            <Button variant="destructive" onClick={confirmarNegar} disabled={actionLoading}>
              {actionLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Negar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
