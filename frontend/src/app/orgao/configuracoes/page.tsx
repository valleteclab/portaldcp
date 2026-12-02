"use client"

import { useState, useEffect, useRef } from "react"
import { SecretariasCard, useSecretarias } from "@/components/secretarias/SecretariasCard"
import { useModulosOrgao, ModuloSistema } from "@/hooks/useModulosOrgao"
import { useSearchParams, useRouter } from "next/navigation"
import { toast } from "sonner"
import { 
  Settings,
  User,
  Building2,
  Bell,
  Shield,
  Save,
  Upload,
  Users,
  Globe,
  CheckCircle,
  XCircle,
  AlertCircle,
  Loader2,
  FolderTree,
  GitBranch,
  Plus,
  Pencil,
  Trash2,
  CalendarDays,
  ListChecks, Landmark, Tv } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

import { API_URL, authFetch, getAssetUrl } from '@/lib/api'
import { confirmarAcao } from "@/components/DialogoGlobal"
import { PainelTvConfig } from "@/components/painel-tv/PainelTvConfig"

interface Setor {
  id: string
  codigo: string
  nome: string
  /** Chefe do setor (opcional): avisado de todo processo que chega ao setor. */
  chefe_usuario_id?: string | null
  /** Secretaria (unidade do órgão) a que o setor pertence. */
  unidade_id?: string | null
}

/** MunicÃ­pio nÃ£o informado (vazio ou o "A definir" do cadastro) â€” sai nos documentos (local e data, autos). */
function municipioPendente(cidade: string | null | undefined): boolean {
  const c = String(cidade ?? '').trim()
  return !c || /^a\s*definir$/i.test(c)
}

export default function ConfiguracoesPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tabParam = searchParams.get("tab")
  const validTabs = ["orgao", "setores", "usuarios", "notificacoes", "pncp", "transparencia", "painel-tv", "seguranca"]
  // Atalhos de licitação e processo: só para quem contratou (as rotas recusam os demais)
  const { temAcesso } = useModulosOrgao()
  const temLicitacaoOuProcesso = [ModuloSistema.LICITACOES, ModuloSistema.PROCESSOS, ModuloSistema.DEMANDAS, ModuloSistema.CREDENCIAMENTO].some(temAcesso)
  const [activeTab, setActiveTab] = useState(validTabs.includes(tabParam || "") ? tabParam! : "orgao")

  // Restringe acesso a usuários com role ADMIN.
  // Login direto do órgão (sem usuario individual) sempre tem acesso.
  useEffect(() => {
    try {
      const usuarioStr = localStorage.getItem('usuario')
      if (usuarioStr) {
        const usuario = JSON.parse(usuarioStr)
        if (usuario.role && usuario.role !== 'ADMIN') {
          router.replace('/orgao')
        }
      }
    } catch (e) {
      console.error('Erro ao verificar role para configurações:', e)
    }
  }, [router])

  useEffect(() => {
    if (tabParam && validTabs.includes(tabParam) && tabParam !== activeTab) {
      setActiveTab(tabParam)
    }
  }, [tabParam])

  const handleTabChange = (value: string) => {
    setActiveTab(value)
    const url = new URL(window.location.href)
    if (value === "orgao") url.searchParams.delete("tab")
    else url.searchParams.set("tab", value)
    router.replace(url.pathname + url.search)
  }

  const [orgao, setOrgao] = useState({
    id: '',
    nome: '',
    cnpj: '',
    logradouro: '',
    cidade: '',
    uf: '',
    cep: '',
    telefone: '',
    email: '',
    site: '',
    whatsapp_responsavel_medicoes: '' as string | null,
    destino_nota_fornecimento: 'ALMOXARIFADO' as 'ALMOXARIFADO' | 'MEDICOES' | 'AMBOS',
    whatsapp_responsavel_frota: '' as string | null,
    logo_url: '' as string | null,
    pecas_papel_timbrado: false,
  })
  const [loading, setLoading] = useState(true)
  // MunicÃ­pio como estÃ¡ GRAVADO (o aviso some ao salvar, nÃ£o ao digitar)
  const [cidadeGravada, setCidadeGravada] = useState<string | null>(null)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const carregarOrgao = async () => {
    try {
      const response = await authFetch(`${API_URL}/api/orgaos/me`)
      if (response.ok) {
        const dados = await response.json()
        const orgaoAtual = {
          id: dados.id || '',
          nome: dados.nome || '',
          cnpj: dados.cnpj || '',
          logradouro: dados.logradouro || '',
          cidade: dados.cidade || '',
          uf: dados.uf || '',
          cep: dados.cep || '',
          telefone: dados.telefone || '',
          email: dados.email || dados.email_login || '',
          site: dados.site || '',
          whatsapp_responsavel_medicoes: dados.whatsapp_responsavel_medicoes || '',
          destino_nota_fornecimento: dados.destino_nota_fornecimento || 'ALMOXARIFADO',
          whatsapp_responsavel_frota: dados.whatsapp_responsavel_frota || '',
          logo_url: dados.logo_url || null,
          pecas_papel_timbrado: !!dados.pecas_papel_timbrado,
        }
        setOrgao(orgaoAtual)
        setCidadeGravada(orgaoAtual.cidade)
        const atual = localStorage.getItem('orgao') ? JSON.parse(localStorage.getItem('orgao')!) : {}
        localStorage.setItem('orgao', JSON.stringify({ ...atual, ...dados }))
      }
    } catch (e) {
      console.error('Erro ao carregar órgão:', e)
      const orgaoSalvo = localStorage.getItem('orgao')
      if (orgaoSalvo) {
        const dados = JSON.parse(orgaoSalvo)
        setOrgao({
          id: dados.id || '',
          nome: dados.nome || '',
          cnpj: dados.cnpj || '',
          logradouro: dados.logradouro || '',
          cidade: dados.cidade || '',
          uf: dados.uf || '',
          cep: dados.cep || '',
          telefone: dados.telefone || '',
          email: dados.email || dados.email_login || '',
          site: dados.site || '',
          whatsapp_responsavel_medicoes: dados.whatsapp_responsavel_medicoes || '',
          destino_nota_fornecimento: dados.destino_nota_fornecimento || 'ALMOXARIFADO',
          whatsapp_responsavel_frota: dados.whatsapp_responsavel_frota || '',
          logo_url: dados.logo_url || null,
          pecas_papel_timbrado: !!dados.pecas_papel_timbrado,
        })
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    carregarOrgao()
  }, [])

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !orgao.id) return
    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(file.type)) {
      toast('Use apenas PNG ou JPG')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.warning('Arquivo deve ter no máximo 2MB')
      return
    }
    setUploadingLogo(true)
    try {
      const formData = new FormData()
      formData.append('logo', file)
      const token = localStorage.getItem('access_token') || localStorage.getItem('orgao_token')
      const response = await fetch(`${API_URL}/api/orgaos/${orgao.id}/logo`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      })
      if (response.ok) {
        const data = await response.json()
        setOrgao(prev => ({ ...prev, logo_url: data.logo_url }))
        const orgaoAtual = JSON.parse(localStorage.getItem('orgao') || '{}')
        orgaoAtual.logo_url = data.logo_url
        localStorage.setItem('orgao', JSON.stringify(orgaoAtual))
        toast.success('Logo enviada com sucesso!')
      } else {
        const err = await response.json()
        toast.error(err.message || 'Erro ao enviar logo')
      }
    } catch (error) {
      console.error('Erro ao enviar logo:', error)
      toast.error('Erro ao enviar logo')
    } finally {
      setUploadingLogo(false)
      e.target.value = ''
    }
  }

  const [notificacoes, setNotificacoes] = useState({
    emailNovaLicitacao: true,
    emailProposta: true,
    emailDisputa: true,
    emailResultado: true,
    pushNovaLicitacao: false,
    pushDisputa: true,
  })

  const [pncpStatus, setPncpStatus] = useState({
    configurado: false,
    ambiente: '',
    cnpjOrgao: '',
    loginConfigurado: false,
  })
  const [testingConnection, setTestingConnection] = useState(false)

  // Fator Transparência
  const [fatorId, setFatorId] = useState('')
  const [loadingFator, setLoadingFator] = useState(false)

  const carregarFatorId = async () => {
    try {
      const res = await authFetch(`${API_URL}/api/system-config/FATOR_TRANSPARENCIA_ID`)
      if (res.ok) {
        const data = await res.json()
        setFatorId(data.value || '')
      }
    } catch { /* não configurado ainda */ }
  }

  const salvarFatorId = async () => {
    if (!fatorId.trim()) { toast.error('Informe o ID do órgão'); return }
    setLoadingFator(true)
    try {
      const res = await authFetch(`${API_URL}/api/system-config/FATOR_TRANSPARENCIA_ID`, {
        method: 'PUT',
        body: JSON.stringify({
          key: 'FATOR_TRANSPARENCIA_ID',
          value: fatorId.trim(),
          description: 'ID do órgão no Portal Fator Transparência (ex: cmlem)',
        }),
      })
      if (res.ok) toast.success('ID do Portal Fator salvo com sucesso!')
      else toast.error('Erro ao salvar')
    } catch { toast.error('Erro ao salvar') }
    setLoadingFator(false)
  }

  // Setores
  const [setores, setSetores] = useState<Setor[]>([])
  const { secretarias, carregando: carregandoSecretarias, recarregar: recarregarSecretarias } = useSecretarias(orgao.id)
  const [loadingSetores, setLoadingSetores] = useState(false)
  const [modalSetorOpen, setModalSetorOpen] = useState(false)
  const [editingSetor, setEditingSetor] = useState<Setor | null>(null)
  const [formSetor, setFormSetor] = useState({ codigo: '', nome: '', chefe_usuario_id: '', unidade_id: '' })
  const [usuariosOrgao, setUsuariosOrgao] = useState<{ id: string; nome: string; ativo?: boolean }[]>([])
  const [savingSetor, setSavingSetor] = useState(false)
  const [savingOrgao, setSavingOrgao] = useState(false)

  // ── Chaves de integração (MCP / agentes de IA) ─────────────────────────
  const [mcpKeys, setMcpKeys] = useState<{ id: string; nome: string; prefixo: string; criado_por?: string | null; ultimo_uso?: string | null; revogada_em?: string | null; created_at: string }[]>([])
  const [mcpNome, setMcpNome] = useState('')
  const [mcpGerando, setMcpGerando] = useState(false)
  const [mcpChaveNova, setMcpChaveNova] = useState<string | null>(null)

  const carregarMcpKeys = async (orgaoId: string) => {
    try {
      const res = await authFetch(`${API_URL}/api/orgaos/${orgaoId}/mcp-keys`)
      if (res.ok) setMcpKeys(await res.json())
    } catch { /* ignore */ }
  }
  useEffect(() => { if (orgao.id) carregarMcpKeys(orgao.id) }, [orgao.id])

  const gerarMcpKey = async () => {
    if (!orgao.id) return
    setMcpGerando(true)
    try {
      const res = await authFetch(`${API_URL}/api/orgaos/${orgao.id}/mcp-keys`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: mcpNome.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.message || 'Erro ao gerar chave'); return }
      setMcpChaveNova(json.api_key)
      setMcpNome('')
      carregarMcpKeys(orgao.id)
    } finally { setMcpGerando(false) }
  }

  const revogarMcpKey = async (id: string) => {
    if (!orgao.id || !(await confirmarAcao({ titulo: 'Confirmação', mensagem: 'Revogar esta chave? Quem a usa perde o acesso na hora.', destrutivo: true }))) return
    const res = await authFetch(`${API_URL}/api/orgaos/${orgao.id}/mcp-keys/${id}`, { method: 'DELETE' })
    if (res.ok) { toast.success('Chave revogada'); carregarMcpKeys(orgao.id) } else toast.error('Erro ao revogar')
  }

  const mcpConfigSnippet = (chave: string) => JSON.stringify({
    servers: { portaldcp: { type: 'http', url: `${typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp/orgao`, headers: { Authorization: `Bearer ${chave}` } } },
  }, null, 2)

  const [salvandoTimbrado, setSalvandoTimbrado] = useState(false)
  const salvarPapelTimbrado = async (ligado: boolean) => {
    if (!orgao.id) return
    setSalvandoTimbrado(true)
    try {
      const res = await authFetch(`${API_URL}/api/orgaos/${orgao.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pecas_papel_timbrado: ligado }),
      })
      if (!res.ok) throw new Error("Não foi possível salvar")
      setOrgao((prev) => ({ ...prev, pecas_papel_timbrado: ligado }))
      toast.success(ligado ? "Peças sairão sem cabeçalho, para papel timbrado" : "Peças sairão com a logo e o nome do órgão")
    } catch {
      toast.error("Não foi possível salvar a opção de papel timbrado")
    } finally {
      setSalvandoTimbrado(false)
    }
  }

  const salvarDadosOrgao = async () => {
    if (!orgao.id) return
    setSavingOrgao(true)
    try {
      const res = await authFetch(`${API_URL}/api/orgaos/${orgao.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: orgao.nome,
          cnpj: orgao.cnpj,
          logradouro: orgao.logradouro,
          cidade: orgao.cidade,
          uf: orgao.uf,
          cep: orgao.cep,
          telefone: orgao.telefone,
          email: orgao.email,
          site: orgao.site,
          whatsapp_responsavel_medicoes: orgao.whatsapp_responsavel_medicoes || null,
          destino_nota_fornecimento: orgao.destino_nota_fornecimento || 'ALMOXARIFADO',
          whatsapp_responsavel_frota: orgao.whatsapp_responsavel_frota || null,
        }),
      })
      if (res.ok) {
        const dados = await res.json()
        setOrgao((prev) => ({ ...prev, ...dados }))
        setCidadeGravada(dados?.cidade ?? orgao.cidade)
        const atual = localStorage.getItem("orgao") ? JSON.parse(localStorage.getItem("orgao")!) : {}
        localStorage.setItem("orgao", JSON.stringify({ ...atual, ...dados }))
        toast.success("Dados do órgão salvos com sucesso!")
      } else {
        const err = await res.json()
        toast.error(err.message || "Erro ao salvar dados do órgão")
      }
    } catch (e) {
      console.error("Erro ao salvar dados do órgão:", e)
      toast.error("Erro ao salvar dados do órgão")
    } finally {
      setSavingOrgao(false)
    }
  }

  const carregarSetores = async () => {
    if (!orgao.id) return
    setLoadingSetores(true)
    try {
      const res = await authFetch(`${API_URL}/api/orgaos/${orgao.id}/setores`)
      if (res.ok) {
        const data = await res.json()
        setSetores(data)
      }
    } catch (e) {
      console.error('Erro ao carregar setores:', e)
    } finally {
      setLoadingSetores(false)
    }
  }

  useEffect(() => {
    if (orgao.id) carregarSetores()
  }, [orgao.id])

  // Usuários do órgão (para escolher o chefe do setor)
  useEffect(() => {
    if (!orgao.id) return
    authFetch(`${API_URL}/api/usuarios`)
      .then((r) => (r.ok ? r.json() : []))
      .then((lista) => setUsuariosOrgao(Array.isArray(lista) ? lista.filter((u: any) => u.ativo !== false) : []))
      .catch(() => setUsuariosOrgao([]))
  }, [orgao.id])

  const abrirModalSetor = (setor?: Setor) => {
    if (setor) {
      setEditingSetor(setor)
      setFormSetor({ codigo: setor.codigo, nome: setor.nome, chefe_usuario_id: setor.chefe_usuario_id || '', unidade_id: setor.unidade_id || '' })
    } else {
      setEditingSetor(null)
      setFormSetor({ codigo: '', nome: '', chefe_usuario_id: '', unidade_id: '' })
    }
    setModalSetorOpen(true)
  }

  const salvarSetor = async () => {
    if (!orgao.id || !formSetor.nome.trim()) return
    setSavingSetor(true)
    try {
      const url = editingSetor
        ? `${API_URL}/api/orgaos/${orgao.id}/setores/${editingSetor.id}`
        : `${API_URL}/api/orgaos/${orgao.id}/setores`
      const chefe = formSetor.chefe_usuario_id || null
      const body = editingSetor
        ? { codigo: formSetor.codigo, nome: formSetor.nome, chefe_usuario_id: chefe, unidade_id: formSetor.unidade_id || null }
        : { nome: formSetor.nome, ...(chefe ? { chefe_usuario_id: chefe } : {}), ...(formSetor.unidade_id ? { unidade_id: formSetor.unidade_id } : {}) }
      const res = await authFetch(url, {
        method: editingSetor ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.ok) {
        setModalSetorOpen(false)
        carregarSetores()
        toast.success(editingSetor ? "Setor atualizado com sucesso!" : "Setor cadastrado com sucesso!")
      } else {
        const err = await res.json()
        toast.error(err.message || "Erro ao salvar setor")
      }
    } catch (e) {
      console.error("Erro ao salvar setor:", e)
      toast.error("Erro ao salvar setor")
    } finally {
      setSavingSetor(false)
    }
  }

  const excluirSetor = async (id: string) => {
    if (!orgao.id) return
    if (!(await confirmarAcao({ titulo: 'Confirmação', mensagem: "Tem certeza que deseja excluir este setor? Esta ação não pode ser desfeita.", destrutivo: true }))) return
    try {
      const res = await authFetch(`${API_URL}/api/orgaos/${orgao.id}/setores/${id}`, { method: "DELETE" })
      if (res.ok) {
        carregarSetores()
        toast.success("Setor excluído com sucesso!")
      } else {
        const err = await res.json()
        toast.error(err.message || "Erro ao excluir setor")
      }
    } catch (e) {
      console.error("Erro ao excluir setor:", e)
      toast.error("Erro ao excluir setor")
    }
  }

  // Carregar status atual da configuração PNCP
  const carregarStatusPNCP = async () => {
    try {
      const token = localStorage.getItem('orgao_token')
      const response = await authFetch(`${API_URL}/api/pncp/config/status`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      })
      if (response.ok) {
        const data = await response.json()
        setPncpStatus(data)
      }
    } catch (error) {
      console.error('Erro ao carregar status PNCP:', error)
    }
  }

  // Testar conexão com PNCP
  const testarConexaoPNCP = async () => {
    setTestingConnection(true)
    try {
      const token = localStorage.getItem('orgao_token')
      const response = await authFetch(`${API_URL}/api/pncp/config/testar-conexao`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`
        }
      })
      const data = await response.json()
      if (response.ok) {
        toast.success('Conexão com PNCP estabelecida com sucesso!')
      } else {
        toast.error(`Erro na conexão: ${data.message || 'Falha ao conectar'}`)
      }
    } catch (error) {
      toast.error('Erro ao testar conexão com PNCP')
      console.error(error)
    } finally {
      setTestingConnection(false)
    }
  }

  useEffect(() => {
    carregarStatusPNCP()
    carregarFatorId()
  }, [])

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Configuracoes</h1>
          <p className="text-muted-foreground">Gerencie as configuracoes do orgao</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {temLicitacaoOuProcesso && (<>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => router.push('/orgao/configuracoes/modelos-documento')}
          >
            <FolderTree className="h-4 w-4" />
            Modelos de documento
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => router.push('/orgao/configuracoes/parametros-licitacao')}
          >
            <Settings className="h-4 w-4" />
            Parâmetros de licitação
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => router.push('/orgao/configuracoes/fase-interna')}
            title="Modo simples ou por setor, controle interno, prazos por etapa e papéis dos usuários"
          >
            <ListChecks className="h-4 w-4" />
            Fase interna e tarefas
          </Button>
          </>)}
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => router.push('/orgao/configuracoes/fluxos')}
            title="Crie e ajuste fluxos de trabalho em três passos, sem precisar conhecer BPMN"
          >
            <GitBranch className="h-4 w-4" />
            Fluxos de trabalho
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => router.push('/orgao/configuracoes/orcamento')}
            title="Dotações orçamentárias por exercício e leis (LDO, LOA, PPA) — listas usadas na reserva orçamentária"
          >
            <Landmark className="h-4 w-4" />
            Orçamento
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => router.push('/orgao/configuracoes/feriados')}
            title="Dias sem expediente usados na contagem dos prazos em dias úteis (art. 183, III)"
          >
            <CalendarDays className="h-4 w-4" />
            Feriados
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => handleTabChange('painel-tv')}
            title="Link da TV do setor de licitaÃ§Ã£o (sem login): processos em andamento, prazos e sessÃµes do dia"
          >
            <Tv className="h-4 w-4" />
            Painel para TV
          </Button>
        </div>
      </div>

      {/* MunicÃ­pio em branco / "A definir": aparece nos documentos (local e data) */}
      {cidadeGravada !== null && municipioPendente(cidadeGravada) && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 flex items-start gap-2 flex-wrap">
          <span className="flex-1 min-w-[220px]">
            <b>Preencha o municÃ­pio do Ã³rgÃ£o</b> â€” ele aparece nos documentos (local e data das peÃ§as e dos autos).
            {cidadeGravada ? <> Hoje estÃ¡ &quot;{cidadeGravada}&quot;.</> : null}
          </span>
          {activeTab !== 'orgao' && (
            <Button size="sm" variant="outline" className="bg-white" onClick={() => handleTabChange('orgao')}>Preencher agora</Button>
          )}
        </div>
      )}

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList>
          <TabsTrigger value="orgao">
            <Building2 className="h-4 w-4 mr-2" /> Dados do Orgao
          </TabsTrigger>
          <TabsTrigger value="setores">
            <FolderTree className="h-4 w-4 mr-2" /> Secretarias e setores
          </TabsTrigger>
          <TabsTrigger value="usuarios">
            <User className="h-4 w-4 mr-2" /> Usuarios
          </TabsTrigger>
          <TabsTrigger value="notificacoes">
            <Bell className="h-4 w-4 mr-2" /> Notificacoes
          </TabsTrigger>
          <TabsTrigger value="pncp">
            <Globe className="h-4 w-4 mr-2" /> PNCP
          </TabsTrigger>
          <TabsTrigger value="transparencia">
            <Globe className="h-4 w-4 mr-2" /> Transparência
          </TabsTrigger>
          <TabsTrigger value="painel-tv" title="Link da TV do setor de licitaÃ§Ã£o: processos, prazos e sessÃµes do dia">
            <Tv className="h-4 w-4 mr-2" /> Painel para TV
          </TabsTrigger>
          <TabsTrigger value="seguranca">
            <Shield className="h-4 w-4 mr-2" /> Seguranca
          </TabsTrigger>
        </TabsList>

        <TabsContent value="orgao" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Informacoes do Orgao</CardTitle>
              <CardDescription>Dados cadastrais do orgao licitante</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Nome do Orgao</Label>
                  <Input 
                    value={orgao.nome}
                    onChange={(e) => setOrgao({...orgao, nome: e.target.value})}
                  />
                </div>
                <div className="space-y-2">
                  <Label>CNPJ</Label>
                  <Input 
                    value={orgao.cnpj}
                    onChange={(e) => setOrgao({...orgao, cnpj: e.target.value})}
                  />
                </div>
                <div className="col-span-2 space-y-2">
                  <Label>Endereço</Label>
                  <Input 
                    value={orgao.logradouro}
                    onChange={(e) => setOrgao({...orgao, logradouro: e.target.value})}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="orgao-cidade">Cidade (município)</Label>
                  <Input
                    id="orgao-cidade"
                    value={orgao.cidade}
                    onChange={(e) => setOrgao({...orgao, cidade: e.target.value})}
                    aria-invalid={municipioPendente(orgao.cidade) || undefined}
                    className={municipioPendente(orgao.cidade) ? 'border-amber-400 bg-amber-50' : undefined}
                    placeholder="Ex.: Luís Eduardo Magalhães"
                  />
                  {municipioPendente(orgao.cidade) && (
                    <p className="text-xs text-amber-800">Preencha o município — aparece nos documentos.</p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>UF</Label>
                    <Input 
                      value={orgao.uf}
                      onChange={(e) => setOrgao({...orgao, uf: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>CEP</Label>
                    <Input 
                      value={orgao.cep}
                      onChange={(e) => setOrgao({...orgao, cep: e.target.value})}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Telefone</Label>
                  <Input 
                    value={orgao.telefone}
                    onChange={(e) => setOrgao({...orgao, telefone: e.target.value})}
                  />
                </div>
                <div className="space-y-2">
                  <Label>E-mail</Label>
                  <Input 
                    value={orgao.email}
                    onChange={(e) => setOrgao({...orgao, email: e.target.value})}
                  />
                </div>
                <div className="col-span-2 space-y-2">
                  <Label>Site</Label>
                  <Input
                    value={orgao.site}
                    onChange={(e) => setOrgao({...orgao, site: e.target.value})}
                  />
                </div>
                <div className="col-span-2 space-y-2">
                  <Label>WhatsApp do responsável por medições</Label>
                  <Input
                    placeholder="Ex.: 77999990000 (DDD + número)"
                    value={orgao.whatsapp_responsavel_medicoes || ''}
                    onChange={(e) => setOrgao({...orgao, whatsapp_responsavel_medicoes: e.target.value})}
                  />
                  <p className="text-xs text-muted-foreground">
                    Recebe alerta quando uma medição aprovada há mais de 15 dias ainda não constar liquidada no portal da transparência (processo de pagamento possivelmente não encaminhado à contabilidade).
                  </p>
                </div>
                <div className="col-span-2 space-y-2">
                  <Label htmlFor="destino-nota-fornecimento">Nota fiscal das ordens de fornecimento vai para</Label>
                  <select
                    id="destino-nota-fornecimento"
                    className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
                    value={orgao.destino_nota_fornecimento || 'ALMOXARIFADO'}
                    onChange={(e) => setOrgao({...orgao, destino_nota_fornecimento: e.target.value as 'ALMOXARIFADO' | 'MEDICOES' | 'AMBOS'})}
                  >
                    <option value="ALMOXARIFADO">Almoxarifado e patrimônio (tela Recebimentos)</option>
                    <option value="AMBOS">Almoxarifado/patrimônio e também quem cuida das medições</option>
                    <option value="MEDICOES">Só quem cuida das medições</option>
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Define quem é avisado quando o fornecedor envia a nota e em que tela ela aparece. Com as medições no destino, a tela Medições ganha a aba Notas de fornecimento, para imprimir a nota, colher assinaturas e encaminhar à contabilidade. A conferência e o aceite do material continuam na tela Recebimentos.
                  </p>
                </div>
                <div className="col-span-2 space-y-2">
                  <Label>WhatsApp do responsável pela frota</Label>
                  <Input
                    placeholder="Ex.: 77999990000 (DDD + número)"
                    value={orgao.whatsapp_responsavel_frota || ''}
                    onChange={(e) => setOrgao({...orgao, whatsapp_responsavel_frota: e.target.value})}
                  />
                  <p className="text-xs text-muted-foreground">
                    Recebe no WhatsApp cada pedido de combustível feito por vereador, com o link para aprovar ou negar.
                  </p>
                </div>
              </div>
              <div className="flex justify-end">
                <Button onClick={salvarDadosOrgao} disabled={savingOrgao || !orgao.id}>
                  {savingOrgao ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Salvar Alteracoes
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Logo do Orgao</CardTitle>
              <CardDescription>Imagem que aparecera nos documentos e portal</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-6">
                <div className="w-24 h-24 bg-slate-100 rounded-lg flex items-center justify-center overflow-hidden relative">
                  {orgao.logo_url && (
                    <img
                      src={`${getAssetUrl(orgao.logo_url)}?t=${orgao.logo_url.split('/').pop() || Date.now()}`}
                      alt="Logo do órgão"
                      className="w-full h-full object-contain absolute inset-0"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                        const ph = e.currentTarget.parentElement?.querySelector('.logo-placeholder');
                        if (ph) ph.classList.remove('hidden');
                      }}
                    />
                  )}
                  <div className={`logo-placeholder w-full h-full flex items-center justify-center ${orgao.logo_url ? 'hidden' : ''}`}>
                    <Building2 className="h-12 w-12 text-slate-400" />
                  </div>
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/jpg"
                    className="hidden"
                    onChange={handleUploadLogo}
                  />
                  <Button
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingLogo || !orgao.id}
                  >
                    {uploadingLogo ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="mr-2 h-4 w-4" />
                    )}
                    Enviar Logo
                  </Button>
                  <p className="text-xs text-muted-foreground mt-2">PNG ou JPG, max 2MB</p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 mt-6 pt-4 border-t">
                <div>
                  <p className="font-medium">Peças do processo em papel timbrado</p>
                  <p className="text-sm text-muted-foreground">
                    Ligado: o PDF das peças sai sem logo e sem o nome do órgão no topo, com espaço para o timbre impresso. Desligado: a logo e o nome vão no cabeçalho (uso 100% digital).
                  </p>
                </div>
                <Switch
                  checked={orgao.pecas_papel_timbrado}
                  disabled={!orgao.id || salvandoTimbrado}
                  onCheckedChange={salvarPapelTimbrado}
                />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Integração com IA (MCP)</CardTitle>
              <CardDescription>
                Chaves para agentes (Copilot, Claude, etc.) consultarem a carteira de contratos do órgão — vigências, saldos, medições, aditivos. Somente leitura.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-2">
                <Input placeholder='Nome da chave — ex.: "Copilot da Secretaria"' value={mcpNome} onChange={(e) => setMcpNome(e.target.value)} />
                <Button onClick={gerarMcpKey} disabled={mcpGerando || mcpNome.trim().length < 3 || !orgao.id}>
                  {mcpGerando ? 'Gerando...' : 'Gerar chave'}
                </Button>
              </div>

              {mcpChaveNova && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3">
                  <p className="text-sm font-semibold text-amber-900">Copie agora — a chave não será mostrada de novo.</p>
                  <div className="flex gap-2 items-center">
                    <code className="flex-1 break-all text-xs bg-white border rounded px-2 py-1">{mcpChaveNova}</code>
                    <Button variant="outline" size="sm" onClick={() => { navigator.clipboard.writeText(mcpChaveNova); toast.success('Chave copiada') }}>Copiar</Button>
                  </div>
                  <p className="text-xs text-amber-900">Configuração pronta para o VS Code / Copilot Chat (<code>.vscode/mcp.json</code>):</p>
                  <div className="flex gap-2 items-start">
                    <pre className="flex-1 overflow-x-auto text-xs bg-white border rounded p-2">{mcpConfigSnippet(mcpChaveNova)}</pre>
                    <Button variant="outline" size="sm" onClick={() => { navigator.clipboard.writeText(mcpConfigSnippet(mcpChaveNova)); toast.success('Configuração copiada') }}>Copiar</Button>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setMcpChaveNova(null)}>Já copiei, fechar</Button>
                </div>
              )}

              {mcpKeys.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma chave gerada.</p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {mcpKeys.map((k) => (
                    <div key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                      <div>
                        <span className="font-medium">{k.nome}</span>{' '}
                        <code className="text-xs text-muted-foreground">{k.prefixo}…</code>
                        <p className="text-xs text-muted-foreground">
                          criada em {new Date(k.created_at).toLocaleDateString('pt-BR')}{k.criado_por ? ` por ${k.criado_por}` : ''}
                          {k.ultimo_uso ? ` · último uso ${new Date(k.ultimo_uso).toLocaleString('pt-BR')}` : ' · nunca usada'}
                        </p>
                      </div>
                      {k.revogada_em
                        ? <span className="text-xs text-red-600">revogada em {new Date(k.revogada_em).toLocaleDateString('pt-BR')}</span>
                        : <Button variant="outline" size="sm" onClick={() => revogarMcpKey(k.id)}>Revogar</Button>}
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Endpoint: <code>{typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp/orgao</code> · autenticação por header <code>Authorization: Bearer &lt;chave&gt;</code> · ferramentas: listar_contratos, contrato, contratos_vencendo, medicoes, resumo.
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="setores" className="space-y-4">

          {orgao.id && <SecretariasCard orgaoId={orgao.id} secretarias={secretarias} carregando={carregandoSecretarias} onMudou={recarregarSecretarias} />}

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Setores / Departamentos</CardTitle>
                  <CardDescription>Cadastre os setores para uso em requisições e ordens de serviço</CardDescription>
                </div>
                <Button onClick={() => abrirModalSetor()} disabled={!orgao.id}>
                  <Plus className="h-4 w-4 mr-2" /> Novo Setor
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {loadingSetores ? (
                <div className="flex items-center justify-center py-8 gap-2 text-muted-foreground">
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Carregando...
                </div>
              ) : setores.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <FolderTree className="h-12 w-12 mx-auto mb-4 opacity-20" />
                  <p>Nenhum setor cadastrado</p>
                  <p className="text-sm">Clique em &quot;Novo Setor&quot; para cadastrar</p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Código</TableHead>
                      <TableHead>Nome</TableHead>
                      {secretarias.length > 0 && <TableHead>Secretaria</TableHead>}
                      <TableHead>Chefe</TableHead>
                      <TableHead className="w-24">Ações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {setores.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-mono">{s.codigo}</TableCell>
                        <TableCell>{s.nome}</TableCell>
                        {secretarias.length > 0 && <TableCell className="text-sm">{secretarias.find((u) => u.id === s.unidade_id)?.sigla || secretarias.find((u) => u.id === s.unidade_id)?.nome || '—'}</TableCell>}
                        <TableCell className="text-sm text-muted-foreground">
                          {s.chefe_usuario_id ? usuariosOrgao.find((u) => u.id === s.chefe_usuario_id)?.nome || '—' : '—'}
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-2">
                            <Button variant="ghost" size="sm" onClick={() => abrirModalSetor(s)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => excluirSetor(s.id)}>
                              <Trash2 className="h-4 w-4 text-red-600" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Dialog open={modalSetorOpen} onOpenChange={setModalSetorOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{editingSetor ? 'Editar Setor' : 'Novo Setor'}</DialogTitle>
                <DialogDescription>
                  {editingSetor ? 'Altere o nome do setor.' : 'O código será gerado automaticamente (ex: SET-001).'}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-4">
                {editingSetor && (
                  <div className="space-y-2">
                    <Label>Código</Label>
                    <Input value={formSetor.codigo} readOnly className="bg-muted" />
                  </div>
                )}
                <div className="space-y-2">
                  <Label>Nome</Label>
                  <Input
                    value={formSetor.nome}
                    onChange={(e) => setFormSetor({ ...formSetor, nome: e.target.value })}
                    placeholder="Ex: Departamento de Compras"
                  />
                </div>
                {secretarias.length > 0 && (
                  <div className="space-y-2">
                    <Label htmlFor="secretaria-setor">Secretaria</Label>
                    <select
                      id="secretaria-setor"
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                      value={formSetor.unidade_id}
                      onChange={(e) => setFormSetor({ ...formSetor, unidade_id: e.target.value })}
                    >
                      <option value="">Sem secretaria (setor geral)</option>
                      {secretarias.map((u) => (
                        <option key={u.id} value={u.id}>{u.sigla ? `${u.sigla} — ` : ''}{u.nome}</option>
                      ))}
                    </select>
                    <p className="text-xs text-muted-foreground">Os usuários do setor passam a ser desta secretaria.</p>
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="chefe-setor">Chefe do setor (opcional)</Label>
                  <select
                    id="chefe-setor"
                    className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                    value={formSetor.chefe_usuario_id}
                    onChange={(e) => setFormSetor({ ...formSetor, chefe_usuario_id: e.target.value })}
                  >
                    <option value="">Sem chefe</option>
                    {usuariosOrgao.map((u) => (
                      <option key={u.id} value={u.id}>{u.nome}</option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    O chefe é avisado (e-mail e WhatsApp) de todo processo tramitado para o setor e pode recebê-lo.
                  </p>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setModalSetorOpen(false)}>Cancelar</Button>
                <Button onClick={salvarSetor} disabled={savingSetor || !formSetor.nome.trim()}>
                  {savingSetor ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                  Salvar
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="usuarios" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Pregoeiros</CardTitle>
                  <CardDescription>Usuários autorizados a conduzir sessões</CardDescription>
                </div>
                <Button>Adicionar Pregoeiro</Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-center py-8 text-muted-foreground">
                <Users className="h-12 w-12 mx-auto mb-4 opacity-20" />
                <p>Nenhum pregoeiro cadastrado</p>
                <p className="text-sm">Clique em "Adicionar Pregoeiro" para cadastrar</p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="notificacoes" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Notificacoes por E-mail</CardTitle>
              <CardDescription>Configure quais eventos geram notificacoes</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Nova licitacao publicada</p>
                  <p className="text-sm text-muted-foreground">Receber e-mail quando uma licitacao for publicada</p>
                </div>
                <Switch 
                  checked={notificacoes.emailNovaLicitacao}
                  onCheckedChange={(v) => setNotificacoes({...notificacoes, emailNovaLicitacao: v})}
                />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Nova proposta recebida</p>
                  <p className="text-sm text-muted-foreground">Receber e-mail quando um fornecedor enviar proposta</p>
                </div>
                <Switch 
                  checked={notificacoes.emailProposta}
                  onCheckedChange={(v) => setNotificacoes({...notificacoes, emailProposta: v})}
                />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Inicio de disputa</p>
                  <p className="text-sm text-muted-foreground">Receber e-mail quando uma sessao de disputa iniciar</p>
                </div>
                <Switch 
                  checked={notificacoes.emailDisputa}
                  onCheckedChange={(v) => setNotificacoes({...notificacoes, emailDisputa: v})}
                />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Resultado da licitacao</p>
                  <p className="text-sm text-muted-foreground">Receber e-mail com o resultado final</p>
                </div>
                <Switch 
                  checked={notificacoes.emailResultado}
                  onCheckedChange={(v) => setNotificacoes({...notificacoes, emailResultado: v})}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="pncp" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Configuração PNCP</CardTitle>
                  <CardDescription>Configure a conexão com o Portal Nacional de Contratações Públicas</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {pncpStatus.configurado ? (
                    <div className="flex items-center gap-2 text-green-600">
                      <CheckCircle className="h-5 w-5" />
                      <span className="text-sm font-medium">Conectado</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-red-600">
                      <XCircle className="h-5 w-5" />
                      <span className="text-sm font-medium">Não Configurado</span>
                    </div>
                  )}
                  <Button 
                    variant="outline" 
                    onClick={testarConexaoPNCP}
                    disabled={testingConnection || !pncpStatus.configurado}
                  >
                    {testingConnection ? (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <Globe className="h-4 w-4 mr-2" />
                    )}
                    Testar Conexão
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Status da Configuração</Label>
                  <div className="p-4 bg-slate-50 rounded-lg">
                    <div className="space-y-2">
                      <div className="flex justify-between">
                        <span className="text-sm">Ambiente:</span>
                        <span className="text-sm font-medium">{pncpStatus.ambiente || 'Não identificado'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-sm">Login Configurado:</span>
                        <span className="text-sm font-medium">{pncpStatus.loginConfigurado ? 'Sim' : 'Não'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-sm">CNPJ do Órgão:</span>
                        <span className="text-sm font-medium">{pncpStatus.cnpjOrgao || 'Não configurado'}</span>
                      </div>
                    </div>
                  </div>
                </div>
                
                <div className="space-y-2">
                  <Label>Ambientes PNCP</Label>
                  <div className="p-4 bg-slate-50 rounded-lg space-y-2">
                    <div className="flex items-center gap-2 text-blue-600">
                      <Globe className="h-4 w-4" />
                      <span className="text-sm font-medium">Treinamento</span>
                    </div>
                    <p className="text-xs text-muted-foreground ml-6">
                      https://treina.pncp.gov.br/api/pncp/v1
                    </p>
                    <div className="flex items-center gap-2 text-green-600">
                      <Globe className="h-4 w-4" />
                      <span className="text-sm font-medium">Produção</span>
                    </div>
                    <p className="text-xs text-muted-foreground ml-6">
                      https://pncp.gov.br/api/pncp/v1
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-xs text-muted-foreground border-t pt-4">
                A credencial da plataforma no PNCP e o CNPJ do órgão no PNCP são definidos pelo administrador da plataforma.
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="transparencia" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Portal Fator Transparência</CardTitle>
              <CardDescription>
                ID do órgão usado para buscar empenhos ao criar OS/OF. Encontre em
                transparencia.fatorsistemas.com.br/dados/despesa.php?id=<strong>cmlem</strong>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>ID do Órgão (FATOR_TRANSPARENCIA_ID)</Label>
                <div className="flex gap-2">
                  <Input
                    placeholder="Ex: cmlem"
                    value={fatorId}
                    onChange={e => setFatorId(e.target.value)}
                    className="max-w-xs"
                  />
                  <Button onClick={salvarFatorId} disabled={loadingFator}>
                    {loadingFator ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
                    Salvar
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Para o município de Luís Eduardo Magalhães o ID é <code className="bg-gray-100 px-1 rounded">cmlem</code>.
                </p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="painel-tv" className="space-y-4">
          {activeTab === "painel-tv" && <PainelTvConfig />}
        </TabsContent>

        <TabsContent value="seguranca" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Alterar Senha</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Senha Atual</Label>
                <Input type="password" />
              </div>
              <div className="space-y-2">
                <Label>Nova Senha</Label>
                <Input type="password" />
              </div>
              <div className="space-y-2">
                <Label>Confirmar Nova Senha</Label>
                <Input type="password" />
              </div>
              <Button>Alterar Senha</Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Autenticacao em Dois Fatores</CardTitle>
              <CardDescription>Adicione uma camada extra de seguranca</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">2FA via Aplicativo</p>
                  <p className="text-sm text-muted-foreground">Use Google Authenticator ou similar</p>
                </div>
                <Button variant="outline">Configurar</Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
