'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Send,
  ArrowLeft,
  CheckCircle,
  Package,
  Building,
  Building2,
  Calendar,
  Loader2,
  FileText,
  Upload,
  FileCode,
  AlertTriangle,
  History,
  Download,
} from 'lucide-react'
import { API_URL, authFetch, formatarDataBR } from '@/lib/api'
import { abrirArquivoAutenticado } from '@/lib/arquivo-autenticado'

const getFileUrl = (caminho: string | null) => {
  if (!caminho) return null
  const filename = caminho.split(/[/\\]/).pop()
  return `${API_URL}/api/uploads/notas-fiscais/${filename}`
}

const STATUS_ORDEM: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  EMITIDA: { label: 'Emitida', variant: 'secondary' },
  ENVIADA: { label: 'Enviada', variant: 'default' },
  EM_ATENDIMENTO: { label: 'Em Atendimento', variant: 'default' },
  ATENDIDA_PARCIAL: { label: 'Parcialmente Atendida', variant: 'secondary' },
  ATENDIDA: { label: 'Atendida', variant: 'outline' },
}

interface Ordem {
  id: string
  numero: string
  status: string
  tipo: string
  descricao: string | null
  valor_total: number
  valor_entregue: number
  data_emissao: string
  data_entrega_prevista: string | null
  data_entrega_realizada: string | null
  local_entrega: string | null
  observacao_fornecedor: string | null
  data_aceite_fornecedor: string | null
  orgao?: { id: string; nome: string; cidade?: string; uf?: string }
  contrato?: { numero_contrato: string }
  contrato_id?: string | null
  /** Ordem de serviço passada para medição: a nota vai pela medição do contrato */
  passada_para_medicao_em?: string | null
  itens: Array<{
    numero_item: number
    descricao: string
    unidade_medida: string
    tipo_item?: string
    quantidade: number
    quantidade_entregue: number
    valor_unitario: number
    valor_total: number
  }>
  modo_envio_nf?: 'CONJUNTA' | 'SEPARADA' | null
}

export default function OrdemDetalheFornecedorPage() {
  const params = useParams()
  const router = useRouter()
  const id = params.id as string
  const [ordem, setOrdem] = useState<Ordem | null>(null)
  const [loading, setLoading] = useState(true)
  const [acao, setAcao] = useState<'ciencia-recebimento' | 'ciencia-entrega' | null>(null)
  const [observacao, setObservacao] = useState('')
  const [dataEntrega, setDataEntrega] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [nfsEnviadas, setNfsEnviadas] = useState<any[]>([])
  const [uploadingNf, setUploadingNf] = useState(false)
  const [erroNf, setErroNf] = useState<string | null>(null)
  const [avisoNf, setAvisoNf] = useState<string | null>(null)

  useEffect(() => {
    carregarOrdem()
    carregarNfs()
  }, [id])

  const carregarNfs = async () => {
    try {
      const res = await authFetch(`${API_URL}/api/fornecedor/ordens/${id}/notas-fiscais`)
      if (res.ok) {
        const data = await res.json()
        setNfsEnviadas(Array.isArray(data) ? data : [])
      }
    } catch {
      setNfsEnviadas([])
    }
  }

  const [xmlFile, setXmlFile] = useState<File | null>(null)
  const [pdfFile, setPdfFile] = useState<File | null>(null)
  const [outrosFiles, setOutrosFiles] = useState<File[]>([])

  // Sem XML, o fornecedor informa o número e o valor da nota
  const [nfNumero, setNfNumero] = useState('')
  const [nfValor, setNfValor] = useState('')
  const [nfEmissao, setNfEmissao] = useState('')

  const handleEnviarNf = async () => {
    if (!pdfFile) { setErroNf('Arquivo PDF da nota fiscal é obrigatório'); return }
    if (!xmlFile && !nfNumero.trim()) { setErroNf('Informe o número da nota fiscal'); return }
    if (!xmlFile && !nfValor.trim()) { setErroNf('Informe o valor da nota fiscal'); return }

    setUploadingNf(true)
    setErroNf(null)
    setAvisoNf(null)
    try {
      const formData = new FormData()
      // campos de texto antes dos arquivos (o servidor lê o corpo na ordem em que chega)
      if (!xmlFile) {
        formData.append('numero', nfNumero.trim())
        formData.append('valor_total', nfValor.trim())
        if (nfEmissao) formData.append('data_emissao', nfEmissao)
      } else {
        formData.append('arquivos', xmlFile)
      }
      formData.append('arquivos', pdfFile)
      outrosFiles.forEach(f => formData.append('arquivos', f))

      const res = await authFetch(`${API_URL}/api/fornecedor/ordens/${id}/nota-fiscal`, {
        method: 'POST',
        body: formData,
        headers: {},
      })

      if (res.ok) {
        const data = await res.json()
        setNfsEnviadas(prev => [...prev, data])
        setXmlFile(null)
        setPdfFile(null)
        setOutrosFiles([])
        setNfNumero(''); setNfValor(''); setNfEmissao('')
        await carregarOrdem()
        if (Number(data.valor_total) < (Number(ordem?.valor_total) || 0) - 0.01) {
          setAvisoNf('A OF ficará aberta para envio do restante. Envie novas notas fiscais até atingir o valor da ordem.')
        }
      } else {
        const data = await res.json().catch(() => ({}))
        setErroNf(data.message || 'Erro ao enviar nota fiscal')
      }
    } catch {
      setErroNf('Erro ao enviar nota fiscal')
    } finally {
      setUploadingNf(false)
    }
  }

  const carregarOrdem = async () => {
    setLoading(true)
    try {
      const res = await authFetch(`${API_URL}/api/fornecedor/ordens/${id}`)
      if (res.ok) {
        setOrdem(await res.json())
      } else {
        setOrdem(null)
      }
    } catch (error) {
      console.error('Erro ao carregar ordem:', error)
      setOrdem(null)
    } finally {
      setLoading(false)
    }
  }

  const formatarMoeda = (valor: number | string | null | undefined) =>
    (Number(valor) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

  const handleCienciaRecebimento = async () => {
    setSubmitting(true)
    setErro(null)
    try {
      const res = await authFetch(`${API_URL}/api/fornecedor/ordens/${id}/ciencia-recebimento`, {
        method: 'POST',
        body: JSON.stringify({ observacao: observacao || undefined }),
      })
      if (res.ok) {
        setAcao(null)
        setObservacao('')
        await carregarOrdem()
      } else {
        const data = await res.json().catch(() => ({}))
        setErro(data.message || 'Erro ao registrar ciência')
      }
    } catch (error) {
      setErro('Erro ao registrar ciência de recebimento')
    } finally {
      setSubmitting(false)
    }
  }

  const handleCienciaEntrega = async () => {
    if (!dataEntrega) {
      setErro('Informe a data de entrega')
      return
    }
    setSubmitting(true)
    setErro(null)
    try {
      const res = await authFetch(`${API_URL}/api/fornecedor/ordens/${id}/ciencia-entrega`, {
        method: 'POST',
        body: JSON.stringify({
          data_entrega: dataEntrega,
          observacao: observacao || undefined,
        }),
      })
      if (res.ok) {
        setAcao(null)
        setObservacao('')
        setDataEntrega('')
        await carregarOrdem()
      } else {
        const data = await res.json().catch(() => ({}))
        setErro(data.message || 'Erro ao registrar entrega')
      }
    } catch (error) {
      setErro('Erro ao registrar ciência de entrega')
    } finally {
      setSubmitting(false)
    }
  }

  const podeCienciaRecebimento = ordem?.status === 'ENVIADA'
  const podeCienciaEntrega = ['ENVIADA', 'EM_ATENDIMENTO', 'ATENDIDA_PARCIAL'].includes(
    ordem?.status || ''
  )

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    )
  }

  if (!ordem) {
    return (
      <div className="p-8 text-center">
        <p className="text-gray-600">Ordem não encontrada.</p>
        <Button asChild className="mt-4">
          <Link href="/fornecedor/ordens">
            <ArrowLeft className="h-4 w-4 mr-2" />
            Voltar
          </Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" asChild>
            <Link href="/fornecedor/ordens">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <FileText className="h-7 w-7 text-blue-600" />
              {ordem.numero}
            </h1>
            <p className="text-gray-600">
              {ordem.orgao?.nome || '-'} • {ordem.tipo}
            </p>
          </div>
        </div>
        <Badge variant={STATUS_ORDEM[ordem.status]?.variant || 'secondary'} className="text-sm">
          {STATUS_ORDEM[ordem.status]?.label || ordem.status}
        </Badge>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Informações</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <p className="text-sm text-gray-500">Órgão</p>
              <p className="font-medium">{ordem.orgao?.nome || '-'}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Contrato</p>
              <p className="font-medium">{ordem.contrato?.numero_contrato || '-'}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Data de Emissão</p>
              <p className="font-medium">{formatarDataBR(ordem.data_emissao)}</p>
            </div>
            {ordem.data_entrega_prevista && (
              <div>
                <p className="text-sm text-gray-500">Entrega Prevista</p>
                <p className="font-medium">{formatarDataBR(ordem.data_entrega_prevista)}</p>
              </div>
            )}
            {ordem.local_entrega && (
              <div>
                <p className="text-sm text-gray-500">Local de Entrega</p>
                <p className="font-medium">{ordem.local_entrega}</p>
              </div>
            )}
            <div>
              <p className="text-sm text-gray-500">Valor Total</p>
              <p className="font-bold text-lg">{formatarMoeda(ordem.valor_total)}</p>
            </div>
            {Number(ordem.valor_entregue) > 0 && (
              <div>
                <p className="text-sm text-gray-500">Valor Entregue</p>
                <p className="font-medium text-green-600">{formatarMoeda(ordem.valor_entregue)}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Ações</CardTitle>
            <CardDescription>
              Dê ciência de recebimento ou informe a data de entrega
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {podeCienciaRecebimento && (
              <Button
                className="w-full"
                onClick={() => {
                  setAcao('ciencia-recebimento')
                  setObservacao('')
                  setErro(null)
                }}
              >
                <CheckCircle className="h-4 w-4 mr-2" />
                Dar Ciência de Recebimento
              </Button>
            )}
            {podeCienciaEntrega && (
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  setAcao('ciencia-entrega')
                  setDataEntrega(new Date().toISOString().split('T')[0])
                  setObservacao('')
                  setErro(null)
                }}
              >
                <Package className="h-4 w-4 mr-2" />
                Informar Data de Entrega
              </Button>
            )}
            {!podeCienciaRecebimento && !podeCienciaEntrega && (
              <p className="text-sm text-gray-500">
                Nenhuma ação disponível para o status atual.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {ordem.passada_para_medicao_em && (
        <Card className="border-blue-200 bg-blue-50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-blue-900">
              <FileCode className="h-5 w-5" />
              Nota fiscal pela medição
            </CardTitle>
            <CardDescription className="text-blue-900">
              Esta ordem de serviço passou a ser paga por medição. Ela continua valendo, mas a nota fiscal é
              enviada na medição do contrato, informando as quantidades executadas.
            </CardDescription>
          </CardHeader>
          {ordem.contrato_id && (
            <CardContent>
              <Button asChild>
                <Link href={`/fornecedor/contratos/${ordem.contrato_id}?tab=medicoes&acao=nova`}>Fazer a medição</Link>
              </Button>
            </CardContent>
          )}
        </Card>
      )}

      {/* Upload Nota Fiscal - pré-análise no backend: valor NF > OF bloqueia; valor < OF permite com aviso */}
      {!ordem.passada_para_medicao_em &&
        (['ENVIADA', 'EM_ATENDIMENTO', 'ATENDIDA_PARCIAL'].includes(ordem.status) ||
        nfsEnviadas.some((n: any) => n.status === 'RECUSADA')) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileCode className="h-5 w-5 text-green-600" />
              Nota Fiscal
            </CardTitle>
            <CardDescription>
              Envie o PDF da nota fiscal. O XML é opcional: com ele o sistema lê o número, o valor e os itens; sem ele, informe o número e o valor. Nota com valor maior que o da ordem não é aceita.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {avisoNf && (
              <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
                {avisoNf}
              </div>
            )}
            {nfsEnviadas.some((n: any) => n.status === 'RECUSADA') ? (
              <div className="space-y-4">
                {nfsEnviadas.filter((n: any) => n.status === 'RECUSADA').map((nfRec: any) => (
                  <div key={nfRec.id} className="bg-red-50 border border-red-200 rounded-lg p-4">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="h-5 w-5 text-red-600 mt-0.5 flex-shrink-0" />
                      <div className="flex-1">
                        <h4 className="font-bold text-red-800">Nota Fiscal Recusada</h4>
                        <p className="text-sm text-red-700 mt-1">
                          NF nº <strong>{nfRec.numero || 'S/N'}</strong> (Série {nfRec.serie || '-'}) foi recusada pelo órgão.
                        </p>
                        {nfRec.motivo_recusa && (
                          <div className="bg-white border border-red-200 rounded-lg p-3 mt-2">
                            <p className="text-xs text-gray-500">Motivo:</p>
                            <p className="text-sm font-medium text-red-800">{nfRec.motivo_recusa}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}

                {nfsEnviadas.find((n: any) => n.status === 'RECUSADA')?.historico?.length > 0 && (
                  <div className="border rounded-lg p-4">
                    <h4 className="font-medium text-sm flex items-center gap-2 mb-3">
                      <History className="h-4 w-4 text-gray-500" />
                      Histórico
                    </h4>
                    <div className="space-y-2">
                      {nfsEnviadas.find((n: any) => n.status === 'RECUSADA')?.historico?.map((h: any, i: number) => (
                        <div key={i} className="flex items-start gap-2 text-sm border-b border-gray-100 pb-2 last:border-0">
                          <Badge variant="destructive" className="text-[10px] flex-shrink-0">{h.tipo}</Badge>
                          <div>
                            <p className="text-gray-700">{h.descricao}</p>
                            <p className="text-xs text-gray-400">{new Date(h.data).toLocaleString('pt-BR')}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <p className="text-sm text-blue-800 font-medium mb-3">Envie uma nova Nota Fiscal corrigida abaixo.</p>
              </div>
            ) : nfsEnviadas.filter((n: any) => n.status !== 'RECUSADA').length > 0 ? (
              <div className="space-y-4">
                {nfsEnviadas.filter((n: any) => n.status !== 'RECUSADA').map((nf: any) => (
                  <div key={nf.id} className="p-4 bg-gray-50 rounded-lg border text-sm">
                    <div className="flex items-center gap-2 text-green-600 mb-2">
                      <CheckCircle className="h-4 w-4" />
                      <span className="font-medium">NF {nf.numero || '-'}/{nf.serie || '-'}</span>
                      <Badge variant={nf.status === 'ERRO' ? 'destructive' : 'default'} className="text-[10px]">{nf.status}</Badge>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div><span className="text-gray-500">Valor:</span> {formatarMoeda(nf.valor_total || 0)}</div>
                      <div><span className="text-gray-500">Emitente:</span> {nf.razao_social_emitente || '-'}</div>
                    </div>
                    <div className="flex gap-2 mt-2">
                      {nf.caminho_xml && (
                        <a href={getFileUrl(nf.caminho_xml) || '#'} onClick={(e) => { const u = getFileUrl(nf.caminho_xml); if (u) { e.preventDefault(); abrirArquivoAutenticado(u) } }} target="_blank" rel="noopener noreferrer"
                          className="flex items-center gap-1 text-blue-600 hover:underline text-xs">
                          <FileCode className="h-3 w-3" /> XML
                        </a>
                      )}
                      {nf.caminho_pdf && (
                        <a href={getFileUrl(nf.caminho_pdf) || '#'} onClick={(e) => { const u = getFileUrl(nf.caminho_pdf); if (u) { e.preventDefault(); abrirArquivoAutenticado(u) } }} target="_blank" rel="noopener noreferrer"
                          className="flex items-center gap-1 text-blue-600 hover:underline text-xs">
                          <FileText className="h-3 w-3" /> PDF
                        </a>
                      )}
                    </div>
                  </div>
                ))}
                {/* Só pede outra nota quando o que já foi entregue ou está em análise não cobre a ordem */}
                {Math.max(
                  Number(ordem?.valor_entregue) || 0,
                  nfsEnviadas.filter((n: any) => !['RECUSADA', 'ERRO'].includes(n.status)).reduce((s: number, n: any) => s + (Number(n.valor_total) || 0), 0),
                ) < (Number(ordem?.valor_total) || 0) - 0.01 && (
                  <p className="text-xs text-amber-700 bg-amber-50 p-2 rounded">
                    OF aberta — envie novas notas até atingir o valor da ordem.
                  </p>
                )}
                <div className="border-t pt-3">
                  <p className="text-sm font-medium mb-2">Enviar outra Nota Fiscal</p>
                </div>
              </div>
            ) : null}
            {/* Formulário de upload - sempre visível quando card está aberto */}
            <div className="space-y-4 mt-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className={`border-2 border-dashed rounded-lg p-4 text-center ${xmlFile ? 'border-green-400 bg-green-50' : 'border-gray-300'}`}>
                  <FileCode className={`h-6 w-6 mx-auto mb-1 ${xmlFile ? 'text-green-600' : 'text-gray-400'}`} />
                  <p className="text-xs font-medium mb-2">{xmlFile ? xmlFile.name : 'XML da NF-e (opcional)'}</p>
                  <label className="cursor-pointer">
                    <input type="file" accept=".xml" onChange={(e) => { setXmlFile(e.target.files?.[0] || null); e.target.value = '' }} className="hidden" />
                    <Button variant="outline" size="sm" asChild><span><Upload className="h-3 w-3 mr-1" />{xmlFile ? 'Trocar' : 'Selecionar XML'}</span></Button>
                  </label>
                </div>
                <div className={`border-2 border-dashed rounded-lg p-4 text-center ${pdfFile ? 'border-green-400 bg-green-50' : 'border-gray-300'}`}>
                  <FileText className={`h-6 w-6 mx-auto mb-1 ${pdfFile ? 'text-green-600' : 'text-gray-400'}`} />
                  <p className="text-xs font-medium mb-2">{pdfFile ? pdfFile.name : 'PDF da Nota Fiscal *'}</p>
                  <label className="cursor-pointer">
                    <input type="file" accept=".pdf" onChange={(e) => { setPdfFile(e.target.files?.[0] || null); e.target.value = '' }} className="hidden" />
                    <Button variant={pdfFile ? 'outline' : 'default'} size="sm" asChild><span><Upload className="h-3 w-3 mr-1" />{pdfFile ? 'Trocar' : 'Selecionar PDF'}</span></Button>
                  </label>
                </div>
              </div>
              {!xmlFile && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 rounded-lg border border-gray-200 p-3">
                  <div className="space-y-1">
                    <label htmlFor="nf-numero" className="text-xs font-medium">Número da nota *</label>
                    <input id="nf-numero" className="w-full h-9 rounded-md border border-gray-300 px-3 text-sm" value={nfNumero} onChange={(e) => setNfNumero(e.target.value)} placeholder="Ex.: 4501" />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="nf-valor" className="text-xs font-medium">Valor da nota (R$) *</label>
                    <input id="nf-valor" inputMode="decimal" className="w-full h-9 rounded-md border border-gray-300 px-3 text-sm" value={nfValor} onChange={(e) => setNfValor(e.target.value)} placeholder="Ex.: 2.580,00" />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="nf-emissao" className="text-xs font-medium">Data de emissão</label>
                    <input id="nf-emissao" type="date" className="w-full h-9 rounded-md border border-gray-300 px-3 text-sm" value={nfEmissao} onChange={(e) => setNfEmissao(e.target.value)} />
                  </div>
                  <p className="md:col-span-3 text-xs text-gray-500">Sem o XML, informe o número e o valor como estão na nota. Se preferir, anexe o XML e o sistema preenche sozinho.</p>
                </div>
              )}
              <div className={`border-2 border-dashed rounded-lg p-4 text-center ${outrosFiles.length > 0 ? 'border-blue-300 bg-blue-50' : 'border-gray-200'}`}>
                <p className="text-xs text-gray-500 mb-2">Outros documentos (opcional)</p>
                {outrosFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1 justify-center mb-2">
                    {outrosFiles.map((f, i) => (
                      <Badge key={i} variant="secondary" className="text-xs">
                        {f.name}
                        <button className="ml-1 text-red-500" onClick={() => setOutrosFiles(prev => prev.filter((_, idx) => idx !== i))}>×</button>
                      </Badge>
                    ))}
                  </div>
                )}
                <label className="cursor-pointer">
                  <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => { if (e.target.files) setOutrosFiles(prev => [...prev, ...Array.from(e.target.files!)]); e.target.value = '' }} className="hidden" />
                  <Button variant="outline" size="sm" asChild><span><Upload className="h-3 w-3 mr-1" />Anexar Documento</span></Button>
                </label>
              </div>
              <Button onClick={() => handleEnviarNf()} disabled={uploadingNf || !pdfFile} className="w-full" size="lg">
                {uploadingNf ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />}
                {uploadingNf ? 'Enviando...' : 'Enviar Nota Fiscal'}
              </Button>
              {erroNf && <p className="text-sm text-red-600">{erroNf}</p>}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Itens da Ordem</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-2">Item</th>
                  <th className="text-left py-2">Descrição</th>
                  <th className="text-right py-2">Qtd</th>
                  <th className="text-right py-2">Entregue</th>
                  <th className="text-right py-2">Valor Unit.</th>
                  <th className="text-right py-2">Total</th>
                </tr>
              </thead>
              <tbody>
                {ordem.itens?.map((item, idx) => (
                  <tr key={idx} className="border-b">
                    <td className="py-2">{item.numero_item}</td>
                    <td className="py-2">{item.descricao}</td>
                    <td className="text-right py-2">
                      {item.quantidade} {item.unidade_medida}
                    </td>
                    <td className="text-right py-2">{item.quantidade_entregue}</td>
                    <td className="text-right py-2">{formatarMoeda(item.valor_unitario)}</td>
                    <td className="text-right py-2">{formatarMoeda(item.valor_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!acao} onOpenChange={() => !submitting && setAcao(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {acao === 'ciencia-recebimento' ? 'Ciência de Recebimento' : 'Informar Data de Entrega'}
            </DialogTitle>
            <DialogDescription>
              {acao === 'ciencia-recebimento'
                ? 'Confirme que recebeu a ordem e está em condições de atendê-la.'
                : 'Informe a data em que a entrega foi ou será realizada.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {acao === 'ciencia-entrega' && (
              <div>
                <Label htmlFor="dataEntrega">Data de Entrega *</Label>
                <Input
                  id="dataEntrega"
                  type="date"
                  value={dataEntrega}
                  onChange={(e) => setDataEntrega(e.target.value)}
                  className="mt-1"
                />
              </div>
            )}
            <div>
              <Label htmlFor="observacao">Observação (opcional)</Label>
              <Textarea
                id="observacao"
                value={observacao}
                onChange={(e) => setObservacao(e.target.value)}
                placeholder="Observações adicionais..."
                className="mt-1"
                rows={3}
              />
            </div>
            {erro && <p className="text-sm text-red-600">{erro}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAcao(null)} disabled={submitting}>
              Cancelar
            </Button>
            <Button
              onClick={acao === 'ciencia-recebimento' ? handleCienciaRecebimento : handleCienciaEntrega}
              disabled={submitting}
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <CheckCircle className="h-4 w-4 mr-2" />
              )}
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
