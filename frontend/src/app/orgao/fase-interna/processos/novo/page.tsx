"use client"

import { useState, useCallback, useEffect, useRef } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Check, Sparkles, Home, ChevronRight, Loader2, AlertCircle, Plus, Trash2, Save } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { API_URL, authFetch } from "@/lib/api"
import { toast } from "sonner"
import { CamposModalidadeEspecial, MODALIDADES_ESPECIAIS_WIZARD, salvarCamposModalidadeEspecial } from "@/components/modalidades/CamposModalidadeEspecial"
import { ItensTab } from "@/components/cadastro-licitacao/ItensTab"
import { type ItemLicitacao } from "@/components/cadastro-licitacao/types"
import {
  CRITERIOS_POR_MODALIDADE as CRITERIOS_POR_MODALIDADE_CODIGO,
  itemPreenchido,
  lembrarEscolhaModo,
  normalizarUnidade,
  rotaFaseInternaFeitaFora,
  valorDosItens,
} from "@/lib/fase-interna/criacao"
import { EscolhaModoFaseInterna } from "@/components/fase-interna/externa/EscolhaModoFaseInterna"
import { AvisoLimiteFundamento, CampoFundamentoLegal } from "@/components/fase-interna/CampoFundamentoLegal"
import { CampoNumeroProcesso } from "@/components/fase-interna/NumeroProcesso"
import { avisarTarefasAtualizadas } from "@/lib/tarefas"

function getOrgaoId(): string {
  if (typeof window === "undefined") return ""
  try {
    const orgao = JSON.parse(localStorage.getItem("orgao") || "{}")
    return orgao.id || ""
  } catch {
    return ""
  }
}

/** Usuário logado (servidor do órgão): id e setor — pré-preenchem a área demandante e o responsável do DFD. */
function usuarioLogado(): { id: string; setor_id: string | null } | null {
  if (typeof window === "undefined") return null
  try {
    const u = JSON.parse(localStorage.getItem("usuario") || "null")
    return u?.id ? { id: String(u.id), setor_id: u.setor_id ? String(u.setor_id) : null } : null
  } catch {
    return null
  }
}

interface SetorDoOrgao { id: string; nome: string; codigo?: string }

/** Valor digitado nos dados básicos: "R$ 1.500,50" (digitado) ou "1500.5" (vindo do backend). */
function valorDigitado(valor?: string): number {
  if (!valor) return 0
  const bruto = valor.replace(/[R$\s]/g, "")
  const limpo = bruto.includes(",") ? bruto.replace(/\./g, "").replace(",", ".") : bruto
  return parseFloat(limpo) || 0
}

function mapearModalidade(frontend: string): string {
  const map: Record<string, string> = {
    "Pregão Eletrônico":    "PREGAO_ELETRONICO",
    "Concorrência":         "CONCORRENCIA",
    "Concurso":             "CONCURSO",
    "Leilão":               "LEILAO",
    "Diálogo Competitivo":  "DIALOGO_COMPETITIVO",
    "Dispensa Eletrônica":  "DISPENSA_ELETRONICA",
    "Inexigibilidade":      "INEXIGIBILIDADE",
  }
  return map[frontend] || "PREGAO_ELETRONICO"
}

function mapearCategoria(frontend: string): string {
  const map: Record<string, string> = {
    "Compras / Aquisição de Bens":          "COMPRA",
    "Serviços Comuns":                       "SERVICO",
    "Serviços de Tecnologia da Informação": "SERVICO",
    "Obras de Construção Civil":             "OBRA",
    "Serviços de Engenharia":                "SERVICO_ENGENHARIA",
    "Locação de Imóveis":                    "LOCACAO",
    "Alienação de Bens":                     "ALIENACAO",
    // legado
    "Serviços de TI":   "SERVICO",
    "Bens de TI":       "COMPRA",
    "Outros Serviços":  "SERVICO",
    "Outros":           "SERVICO",
  }
  return map[frontend] || "SERVICO"
}

function mapearCriterio(frontend: string): string {
  const map: Record<string, string> = {
    "Menor preço":                  "MENOR_PRECO",
    "Maior desconto":               "MAIOR_DESCONTO",
    "Melhor técnica":               "MELHOR_TECNICA",
    "Técnica e preço":              "TECNICA_E_PRECO",
    "Maior lance":                  "MAIOR_LANCE",
    "Maior retorno econômico":      "MAIOR_RETORNO_ECONOMICO",
  }
  return map[frontend] || "MENOR_PRECO"
}

function mapearModoDisputa(frontend: string): string {
  const map: Record<string, string> = {
    "Aberto":           "ABERTO",
    "Aberto e Fechado": "ABERTO_FECHADO",
    "Fechado e Aberto": "FECHADO_ABERTO",
    "Fechado":          "FECHADO",
  }
  return map[frontend] || "ABERTO"
}

function desmapearModalidade(backend: string): string {
  const map: Record<string, string> = {
    PREGAO_ELETRONICO:   "Pregão Eletrônico",
    CONCORRENCIA:        "Concorrência",
    CONCURSO:            "Concurso",
    LEILAO:              "Leilão",
    DIALOGO_COMPETITIVO: "Diálogo Competitivo",
    DISPENSA_ELETRONICA: "Dispensa Eletrônica",
    INEXIGIBILIDADE:     "Inexigibilidade",
    // legado
    DISPENSA:            "Dispensa Eletrônica",
  }
  return map[backend] || backend || ""
}

function desmapearCategoria(backend: string): string {
  const map: Record<string, string> = {
    COMPRA:             "Compras / Aquisição de Bens",
    SERVICO:            "Serviços Comuns",
    OBRA:               "Obras de Construção Civil",
    SERVICO_ENGENHARIA: "Serviços de Engenharia",
    LOCACAO:            "Locação de Imóveis",
    ALIENACAO:          "Alienação de Bens",
  }
  return map[backend] || backend || ""
}

function desmapearCriterio(backend: string): string {
  const map: Record<string, string> = {
    MENOR_PRECO:             "Menor preço",
    MAIOR_DESCONTO:          "Maior desconto",
    MELHOR_TECNICA:          "Melhor técnica",
    TECNICA_E_PRECO:         "Técnica e preço",
    MAIOR_LANCE:             "Maior lance",
    MAIOR_RETORNO_ECONOMICO: "Maior retorno econômico",
  }
  return map[backend] || "Menor preço"
}

function desmapearModoDisputa(backend: string): string {
  const map: Record<string, string> = {
    ABERTO:         "Aberto",
    ABERTO_FECHADO: "Aberto e Fechado",
    FECHADO_ABERTO: "Fechado e Aberto",
    FECHADO:        "Fechado",
  }
  return map[backend] || "Aberto"
}

// Modalidades de contratação direta (sem licitação formal — sem minuta de edital)
const MODALIDADES_CONTRATACAO_DIRETA = ["Dispensa Eletrônica", "Inexigibilidade"]

/**
 * Contratação direta (art. 72): obrigatórios só DFD, estimativa de despesa
 * (pesquisa de preços) e autorização — além dos dados e dos itens. ETP,
 * riscos, TR, dotação, aviso e parecer são "se for o caso": a etapa pode ser
 * pulada, e os documentos da instrução podem ser marcados "não se aplica" com
 * justificativa (POST /fase-interna/:id/instrucao/:tipo/nao-se-aplica).
 */
const ETAPAS_OBRIGATORIAS_CONTRATACAO_DIRETA = ["dados", "itens", "dfd", "pesquisa", "autorizacao"]
/** Documento da instrução do art. 72 que cada etapa facultativa produz (marcação "não se aplica"). */
const TIPO_DOCUMENTO_DA_ETAPA: Record<string, { tipo: string; titulo: string }> = {
  etp:      { tipo: "ETP", titulo: "Estudo Técnico Preliminar (ETP)" },
  riscos:   { tipo: "AR",  titulo: "Análise de riscos" },
  tr:       { tipo: "TR",  titulo: "Termo de Referência (TR)" },
  dotacao:  { tipo: "DO",  titulo: "Compatibilidade orçamentária" },
  juridico: { tipo: "PJ",  titulo: "Parecer jurídico" },
}

// normalizarUnidade, itemPreenchido e valorDosItens: @/lib/fase-interna/criacao
// (os mesmos da entrada "fase interna feita fora")

// ─── Etapas do wizard ──────────────────────────────────────────────
const WIZARD_ETAPAS = [
  { id: "dados",      sigla: "INI", nome: "Dados básicos",           art: "Configuração inicial" },
  { id: "itens",      sigla: "IT",  nome: "Itens da contratação",    art: "Art. 18, IV · Art. 40" },
  { id: "dfd",        sigla: "DFD", nome: "Formalização da Demanda", art: "Art. 18, I" },
  { id: "etp",        sigla: "ETP", nome: "Estudo Técnico Preliminar",art: "Art. 18, §1º" },
  { id: "riscos",     sigla: "MR",  nome: "Análise de Riscos",       art: "Art. 18, X" },
  { id: "pesquisa",   sigla: "PP",  nome: "Pesquisa de Preços",      art: "Art. 23" },
  { id: "tr",         sigla: "TR",  nome: "Termo de Referência",     art: "Art. 6º, XXIII" },
  { id: "dotacao",    sigla: "DOT", nome: "Dotação Orçamentária",    art: "Art. 167 CF + LRF" },
  { id: "autorizacao",sigla: "AUT", nome: "Autorização",             art: "Art. 18, II" },
  { id: "edital",     sigla: "ED",  nome: "Edital / Aviso",          art: "Art. 25 / Art. 74-75" },
  { id: "juridico",   sigla: "PJ",  nome: "Parecer Jurídico",        art: "Art. 53" },
  { id: "concluido",  sigla: "OK",  nome: "Fase interna concluída",  art: "" },
]

// ─── Templates dos documentos ──────────────────────────────────────
const TEMPLATES: Record<string, {
  titulo: string
  intro: string
  artigo: string
  secoes: { id: string; titulo: string; placeholder: string; rows?: number }[]
  buildPrompt: (ctx: any) => string
}> = {
  dfd: {
    titulo: "Documento de Formalização da Demanda (DFD)",
    intro: "Formaliza a necessidade da contratação. Deve identificar a demanda, justificar e vincular ao planejamento institucional.",
    artigo: "Art. 18, I · Lei 14.133/2021",
    secoes: [
      { id: "demanda",    titulo: "1. Descrição da necessidade",   placeholder: "Descreva o problema ou demanda institucional que justifica a contratação…" },
      { id: "quantidade", titulo: "2. Quantidade estimada",        placeholder: "Volume estimado, unidade de medida e justificativa do quantitativo…" },
      { id: "previsao",   titulo: "3. Previsão no PCA",            placeholder: "Vinculação ao Plano de Contratações Anual (Art. 12, §1º)…" },
      { id: "data",       titulo: "4. Data prevista de conclusão", placeholder: "Prazo estimado para conclusão da contratação…" },
    ],
    buildPrompt: (ctx) => `Você é técnico do setor público elaborando um DFD conforme Lei 14.133/2021.

Objeto: ${ctx.objeto}
Categoria: ${ctx.categoria}
Quantidade: ${ctx.quantidade || "a definir"}
Área demandante: ${ctx.area || "não informada"}

Gere as 4 seções do DFD em JSON. Seja conciso, formal, técnico, em português brasileiro. Cada seção: 2-4 frases. Cite artigos quando pertinente.

Responda APENAS com JSON válido:
{"demanda":"...","quantidade":"...","previsao":"...","data":"..."}`,
  },
  etp: {
    titulo: "Estudo Técnico Preliminar (ETP)",
    intro: "Analisa a viabilidade técnica e econômica da contratação. Os incisos I, IV, VI, VIII e XIII são de presença obrigatória (Art. 18, §2º). Os demais exigem justificativa quando ausentes.",
    artigo: "Art. 18, §1º (I–XIII) · Lei 14.133/2021",
    secoes: [
      // Inciso I — OBRIGATÓRIO (§2º)
      { id: "necessidade",      titulo: "1. Descrição da necessidade (inc. I) *",         placeholder: "Necessidade fundamentada em estudos que caracteriza o interesse público envolvido…" },
      // Inciso II
      { id: "previsao_pca",     titulo: "2. Previsão no PCA (inc. II)",                   placeholder: "Referência ao Plano de Contratações Anual (Art. 12, §1º). Se não constar, justificar…" },
      // Inciso III
      { id: "requisitos",       titulo: "3. Requisitos da contratação (inc. III)",        placeholder: "Requisitos técnicos, de sustentabilidade (Art. 5º, IV), qualidade e desempenho…" },
      // Inciso IV — OBRIGATÓRIO (§2º)
      { id: "estimativa",       titulo: "4. Estimativa de quantidades (inc. IV) *",       placeholder: "Memória de cálculo, parâmetros utilizados e documentos de suporte para as quantidades…" },
      // Inciso V
      { id: "levantamento",     titulo: "5. Levantamento de mercado (inc. V)",            placeholder: "Alternativas de mercado analisadas, solução escolhida e justificativa técnica/econômica…" },
      // Inciso VI — OBRIGATÓRIO (§2º)
      { id: "estimativa_valor", titulo: "6. Estimativa de valor referencial (inc. VI) *", placeholder: "Valor total estimado com metodologia, composição de preços e referências utilizadas (distinto da PP)…", rows: 4 },
      // Inciso VII
      { id: "solucao",          titulo: "7. Descrição da solução escolhida (inc. VII)",   placeholder: "Descrição detalhada da solução técnica adotada e justificativa da escolha…" },
      // Inciso VIII — OBRIGATÓRIO (§2º)
      { id: "parcelamento",     titulo: "8. Parcelamento ou não (inc. VIII) *",           placeholder: "Justificativa para parcelar ou não o objeto (Art. 40, §3º). Se não parcelado, razões técnicas/econômicas…" },
      // Inciso IX
      { id: "beneficios",       titulo: "9. Resultados e benefícios esperados (inc. IX)", placeholder: "Resultados pretendidos em termos quantitativos e qualitativos com a contratação…" },
      // Inciso X
      { id: "providencias",     titulo: "10. Providências prévias necessárias (inc. X)",  placeholder: "Licenças, autorizações, certificações ou ações administrativas a serem adotadas previamente…" },
      // Inciso XI
      { id: "correlatas",       titulo: "11. Contratações correlatas (inc. XI)",          placeholder: "Contratos vigentes ou a serem celebrados que guardem relação de interdependência com esta contratação…" },
      // Inciso XII
      { id: "sustentabilidade", titulo: "12. Impactos ambientais e sustentabilidade (inc. XII)", placeholder: "Critérios de sustentabilidade (Art. 5º, IV), impactos ambientais identificados e medidas mitigadoras…" },
      // Inciso XIII — OBRIGATÓRIO (§2º)
      { id: "viabilidade",      titulo: "13. Posicionamento conclusivo (inc. XIII) *",    placeholder: "Conclusão sobre a viabilidade técnica e econômica da contratação e recomendações…" },
    ],
    buildPrompt: (ctx) => `Você é analista técnico elaborando um ETP conforme Art. 18, §1º, incisos I a XIII, da Lei 14.133/2021.

Os incisos I, IV, VI, VIII e XIII são OBRIGATÓRIOS (§2º). Os demais requerem justificativa se ausentes.

Contexto:
- Objeto: ${ctx.objeto}
- Natureza: ${ctx.categoria || "não informada"}
- Modalidade: ${ctx.modalidade || "não informada"}
- Valor estimado: ${ctx.valor ? "R$ " + ctx.valor : "não informado"}
- Área demandante: ${ctx.area || "não informada"}

Gere todas as 13 seções em JSON. 2–3 frases técnicas por seção. Cite normas quando pertinente (LGPD, IN SEGES 65/2021, IN SGD 1/2019 para TI). Inciso XII deve mencionar critérios de sustentabilidade mesmo que não aplicáveis.

Responda APENAS com JSON válido:
{"necessidade":"...","previsao_pca":"...","requisitos":"...","estimativa":"...","levantamento":"...","estimativa_valor":"...","solucao":"...","parcelamento":"...","beneficios":"...","providencias":"...","correlatas":"...","sustentabilidade":"...","viabilidade":"..."}`,
  },
  tr: {
    titulo: "Termo de Referência (TR)",
    intro: "Consolida tudo o que foi estudado e define com precisão o objeto, requisitos, modelo de execução e fiscalização. Deve conter todos os elementos do Art. 6º, XXIII, alíneas a–j.",
    artigo: "Art. 6º, XXIII · Art. 40 · Lei 14.133/2021",
    secoes: [
      { id: "objeto",                  titulo: "1. Objeto (alínea a)",                            placeholder: "Descrição precisa do objeto da contratação…" },
      { id: "fundamentacao",           titulo: "2. Fundamentação e justificativa (alínea b)",      placeholder: "Base legal e justificativa da necessidade da contratação…" },
      { id: "descricao",               titulo: "3. Descrição da solução (alínea c)",               placeholder: "Solução técnica completa, incluindo os resultados esperados…" },
      { id: "requisitos",              titulo: "4. Requisitos da contratação (alínea d)",          placeholder: "Requisitos técnicos, qualidade, desempenho, sustentabilidade e outras condicionantes…" },
      { id: "modelo_execucao",         titulo: "5. Modelo de execução do objeto (alínea e)",      placeholder: "Prazos, locais de entrega/execução, dinâmica de execução e demais condições práticas…" },
      { id: "modelo_gestao",           titulo: "6. Modelo de gestão e fiscalização (alínea f)",   placeholder: "Estrutura de gestão, designação de fiscais, indicadores de desempenho e penalidades…" },
      { id: "pagamento",               titulo: "7. Critérios de medição e pagamento (alínea g)",  placeholder: "Forma, condições, prazos e critérios objetivos de medição e pagamento…" },
      { id: "selecao_habilitacao",     titulo: "8. Critérios de seleção e habilitação (alínea h)", placeholder: "Forma de seleção do fornecedor, modalidade, critério de julgamento, modo de disputa e requisitos de habilitação jurídica, fiscal, técnica e econômico-financeira…" },
      { id: "estimativa_valor_tr",     titulo: "9. Estimativa de valor e sigilo (alínea i)",      placeholder: "Estimativa do valor do objeto com metodologia utilizada. Se aplicável, indicar sigilo do orçamento (Art. 24, §1º) e fundamentar…", rows: 4 },
      { id: "dotacao_orcamentaria_tr", titulo: "10. Adequação orçamentária (alínea j)",           placeholder: "Elemento de despesa, fonte de recurso, programa/ação e dotação orçamentária. Indicar exercício e disponibilidade de crédito ou justificativa de dispensa (SRP/exercício subsequente)…" },
    ],
    buildPrompt: (ctx) => `Você elabora um Termo de Referência completo conforme Art. 6º, XXIII (alíneas a–j) e Art. 40 da Lei 14.133/2021.

Contexto:
- Objeto: ${ctx.objeto}
- Categoria: ${ctx.categoria}
- Quantidade: ${ctx.quantidade || "a definir"}
- Modalidade: ${ctx.modalidade || "não informada"}
- Critério de julgamento: ${ctx.criterio || "Menor preço"}
- Valor total estimado (itens / pesquisa de preços): R$ ${(ctx.valorItens || 0).toLocaleString("pt-BR")}
- ETP concluído: SIM

Gere as 10 seções do TR em JSON. 3-4 frases formais, técnicas, com citações legais. A seção 8 deve mencionar a modalidade e critério de julgamento. A seção 9 deve referenciar a pesquisa de preços realizada. A seção 10 deve indicar que a dotação orçamentária será indicada conforme disponibilidade no exercício financeiro vigente.

Responda APENAS com JSON válido:
{"objeto":"...","fundamentacao":"...","descricao":"...","requisitos":"...","modelo_execucao":"...","modelo_gestao":"...","pagamento":"...","selecao_habilitacao":"...","estimativa_valor_tr":"...","dotacao_orcamentaria_tr":"..."}`,
  },
  aviso: {
    titulo: "Aviso de Contratação Direta",
    intro: "Publicação obrigatória no PNCP e no Diário Oficial para contratações por dispensa eletrônica ou inexigibilidade. Substitui a minuta do edital nestes casos.",
    artigo: "Art. 74-75 · Art. 54, §1º · Lei 14.133/2021",
    secoes: [
      { id: "amparo_legal",       titulo: "1. Amparo legal",                                         placeholder: "Fundamento legal da contratação direta. Ex: Art. 75, I – valor abaixo do limite; Art. 74, III, d – notória especialização…" },
      { id: "objeto_contratacao", titulo: "2. Objeto da contratação",                                placeholder: "Descrição objetiva do bem, serviço ou obra objeto da contratação direta…" },
      { id: "justificativa",      titulo: "3. Justificativa da contratação direta",                  placeholder: "Razões fáticas e jurídicas que enquadram a contratação na hipótese de dispensa ou inexigibilidade…", rows: 4 },
      { id: "caracterizacao",     titulo: "4. Caracterização da situação e escolha do fornecedor",   placeholder: "Demonstração objetiva do enquadramento legal, cotações realizadas, análises técnicas ou pareceres que embasam a escolha do fornecedor…" },
    ],
    buildPrompt: (ctx) => `Você elabora um Aviso de Contratação Direta conforme Arts. 74-75 da Lei 14.133/2021.

Objeto: ${ctx.objeto}
Modalidade: ${ctx.modalidade || "Dispensa Eletrônica"}
Categoria: ${ctx.categoria || "não informada"}
Valor estimado: ${ctx.valor ? "R$ " + ctx.valor : "não informado"}

Gere as 4 seções em JSON. Seja objetivo e formal. Indique o amparo legal mais provável com base no objeto e modalidade. Para Dispensa Eletrônica use Art. 75; para Inexigibilidade use Art. 74.

Responda APENAS com JSON válido:
{"amparo_legal":"...","objeto_contratacao":"...","justificativa":"...","caracterizacao":"..."}`,
  },
  edital: {
    titulo: "Minuta do Edital",
    intro: "A minuta consolida as regras da licitação, vinculada ao TR e aos demais documentos da fase interna.",
    artigo: "Art. 25 · Lei 14.133/2021",
    secoes: [
      { id: "preambulo",     titulo: "1. Preâmbulo",                placeholder: "Identificação do órgão, objeto, modalidade…" },
      { id: "objeto_edital", titulo: "2. Do objeto",               placeholder: "Objeto da licitação…" },
      { id: "participacao",  titulo: "3. Da participação",         placeholder: "Quem pode participar e vedações…" },
      { id: "habilitacao",   titulo: "4. Da habilitação",          placeholder: "Documentação necessária para habilitação…" },
      { id: "julgamento",    titulo: "5. Critério de julgamento",  placeholder: "Critério aplicado e justificativa…" },
      { id: "recursos",      titulo: "6. Dos recursos",            placeholder: "Prazos e procedimentos recursais…" },
      { id: "contratacao",   titulo: "7. Da contratação",          placeholder: "Condições e prazos de contratação…" },
    ],
    buildPrompt: (ctx) => `Você redige trechos de minuta de Edital conforme Lei 14.133/2021, Art. 25.

Objeto: ${ctx.objeto}
Modalidade: ${ctx.modalidade || "não informada"}
Critério: ${ctx.criterio_julgamento || "não informado"}

Gere as 7 seções em JSON. 2-3 frases em linguagem editalícia formal.

Responda APENAS com JSON válido:
{"preambulo":"...","objeto_edital":"...","participacao":"...","habilitacao":"...","julgamento":"...","recursos":"...","contratacao":"..."}`,
  },
}

// ─── Helpers ───────────────────────────────────────────────────────
async function chamarIA(prompt: string, tipo: string): Promise<string> {
  const res = await authFetch(`${API_URL}/api/ia/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mensagens: [{ role: "user", content: prompt }],
      tipoDocumento: tipo,
    }),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  return data.resposta || ""
}

async function typewriterFill(
  text: string,
  setter: (v: string) => void,
  onDone?: () => void
) {
  let i = 0
  const step = Math.max(3, Math.round(text.length / 50))
  return new Promise<void>((resolve) => {
    const tick = setInterval(() => {
      i += step
      setter(text.slice(0, i))
      if (i >= text.length) {
        clearInterval(tick)
        setter(text)
        onDone?.()
        resolve()
      }
    }, 16)
  })
}

// ─── Sidebar ───────────────────────────────────────────────────────
function WizardSidebar({ etapas, current, completed, onJump, opcionais = [], rodape }: {
  etapas: typeof WIZARD_ETAPAS
  current: string
  completed: string[]
  onJump: (id: string) => void
  /** Etapas facultativas (contratação direta — art. 72, "se for o caso") */
  opcionais?: string[]
  /** Nota abaixo das etapas (criação: o que vem depois, na tela do processo). */
  rodape?: React.ReactNode
}) {
  const visivel = etapas.slice(0, -1)
  const progresso = (Math.min(completed.filter((c) => visivel.some((e) => e.id === c)).length, visivel.length) / visivel.length) * 100

  return (
    <div className="hidden md:flex w-[220px] shrink-0 border-r border-gray-100 bg-white flex-col">
      <div className="px-4 pt-5 pb-3">
        <div className="text-[10px] text-gray-400 font-semibold uppercase tracking-wider mb-2">
          {rodape ? "Novo processo" : "Fase interna"} · {Math.min(completed.filter((c) => visivel.some((e) => e.id === c)).length, visivel.length)}/{visivel.length}
        </div>
        <div className="h-1 bg-gray-100 rounded-full overflow-hidden">
          <div className="h-full bg-[#1351b4] rounded-full transition-all duration-500" style={{ width: `${progresso}%` }} />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto pb-4">
        {visivel.map((e) => {
          const isActive = e.id === current
          const isDone = completed.includes(e.id)
          return (
            <button
              key={e.id}
              onClick={() => (isDone || isActive) && onJump(e.id)}
              className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                isActive ? "bg-[#ecf3fc]" : isDone ? "hover:bg-gray-50 cursor-pointer" : "cursor-default opacity-50"
              }`}
            >
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                isDone ? "bg-[#168821] text-white" : isActive ? "bg-[#1351b4] text-white" : "bg-gray-100 text-gray-400"
              }`}>
                {isDone ? <Check className="w-3.5 h-3.5" /> : e.sigla}
              </div>
              <div className="min-w-0">
                <div className={`text-xs font-semibold leading-tight truncate ${isActive ? "text-[#1351b4]" : isDone ? "text-gray-700" : "text-gray-400"}`}>
                  {e.nome}
                </div>
                <div className="text-[10px] text-gray-400 mt-0.5">
                  {e.art}
                  {opcionais.includes(e.id) && <span className="ml-1 text-amber-600">· facultativa</span>}
                </div>
              </div>
            </button>
          )
        })}
        {rodape}
      </div>
    </div>
  )
}

/**
 * Criação (homologação 26/09/2026 — E7): o assistente só CRIA o processo
 * (dados básicos e itens). Ao salvar, abre a tela do processo com o quadro
 * "Fluxo da fase interna", onde cada etapa tem a sua tela (plano F2: "o
 * assistente fica só para criar: ao salvar ou sair, sempre abre processos/[id]").
 * Rascunhos antigos (?id=&step=) continuam no assistente completo.
 */
const ETAPAS_CRIACAO: typeof WIZARD_ETAPAS = [
  WIZARD_ETAPAS[0],
  WIZARD_ETAPAS[1],
  { id: "concluido", sigla: "OK", nome: "Processo criado", art: "" },
]
const DEPOIS_NA_TELA_DO_PROCESSO = ["DFD", "ETP e riscos", "TR", "Pesquisa de preços", "Reserva orçamentária", "Autorização", "Minutas e parecer", "Conformidade e publicação"]

function NotaDepoisDaCriacao() {
  return (
    <div className="mx-4 mt-3 p-3 rounded-lg bg-[#f6f9fd] border border-[#dbe8fb] text-[11px] text-gray-600 leading-relaxed">
      <p className="font-semibold text-[#1351b4] mb-1">Depois, na tela do processo</p>
      <p>Ao salvar, o processo abre com o quadro <b>Fluxo da fase interna</b>. Cada etapa tem a sua tela (fazer aqui ou anexar o PDF feito fora):</p>
      <ol className="list-decimal ml-4 mt-1 space-y-0.5">
        {DEPOIS_NA_TELA_DO_PROCESSO.map((e) => <li key={e}>{e}</li>)}
      </ol>
    </div>
  )
}

// Modalidades com licitação formal (critério + modo de disputa obrigatórios)
const MODALIDADES_LICITACAO = ["Pregão Eletrônico", "Concorrência", "Concurso", "Leilão", "Diálogo Competitivo"]
// Critérios compatíveis por modalidade (tabela única em códigos — @/lib/fase-interna/criacao —
// com os rótulos do assistente)
const CRITERIOS_POR_MODALIDADE: Record<string, string[]> = Object.fromEntries(
  Object.entries(CRITERIOS_POR_MODALIDADE_CODIGO).map(([m, cs]) => [desmapearModalidade(m), cs.map(desmapearCriterio)]),
)

// ─── Step: Dados básicos ───────────────────────────────────────────
function StepDados({ dados, onChange, onNext, processoNovo, setores }: { dados: any; onChange: (k: string, v: string) => void; onNext: () => void; processoNovo?: boolean; setores: SetorDoOrgao[] }) {
  const objetoOk = (dados.objeto || "").trim().length >= 10
  const ehLicitacaoFormal = MODALIDADES_LICITACAO.includes(dados.modalidade)
  const valido = dados.objeto && dados.categoria && dados.modalidade &&
    (!ehLicitacaoFormal || dados.criterio)

  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [animando, setAnimando] = useState<string | null>(null)

  // Natureza trocada com a dispensa por valor (art. 75, I/II) escolhida: volta ao padrão da natureza
  const handleCategoria = (v: string) => {
    onChange("categoria", v)
    if (["ART75_I", "ART75_II"].includes(dados.fundamento)) onChange("fundamento", "")
  }

  // Ao trocar modalidade: limpa critério incompatível e ajusta modo de disputa
  const handleModalidade = (v: string) => {
    onChange("modalidade", v)
    // O fundamento é da modalidade: volta ao padrão da nova
    onChange("fundamento", "")
    // Leilão é alienação de bens (art. 6º XL) — E7c
    if (v === "Leilão") onChange("categoria", "Alienação de Bens")
    const criteriosValidos = CRITERIOS_POR_MODALIDADE[v] || []
    if (!criteriosValidos.includes(dados.criterio)) {
      onChange("criterio", criteriosValidos[0] || "")
    }
    if (!MODALIDADES_LICITACAO.includes(v)) {
      onChange("modoDisputa", "")
    } else if (!dados.modoDisputa) {
      onChange("modoDisputa", "Aberto")
    }
  }

  const gerarComIA = async () => {
    if (!objetoOk) {
      setErro("Descreva o objeto da contratação (mínimo 10 caracteres) antes de usar a IA.")
      return
    }
    setBusy(true)
    setErro(null)
    try {
      const resposta = await chamarIA(
        `Você é especialista em fase interna de licitações conforme a Lei 14.133/2021.

A partir da descrição inicial abaixo, complete os dados básicos do processo licitatório com sugestões plausíveis, formais e objetivas.

Descrição inicial do objeto: ${dados.objeto}
Categoria atual: ${dados.categoria || "não informada"}
Modalidade atual: ${dados.modalidade || "não informada"}
Critério de julgamento atual: ${dados.criterio || "não informado"}
Área demandante atual: ${dados.area || "não informada"}
Valor estimado atual: ${dados.valor || "não informado"}

Regras (respeite rigorosamente):
- Linguagem formal e administrativa conforme Lei 14.133/2021;
- Categoria — escolha EXATAMENTE um dos valores: "Compras / Aquisição de Bens", "Serviços Comuns", "Serviços de Tecnologia da Informação", "Obras de Construção Civil", "Serviços de Engenharia", "Locação de Imóveis", "Alienação de Bens";
- Modalidade (Art. 28) — escolha EXATAMENTE um dos valores: "Pregão Eletrônico", "Concorrência", "Concurso", "Leilão", "Diálogo Competitivo", "Dispensa Eletrônica", "Inexigibilidade";
- Critério de julgamento (Art. 33) — escolha EXATAMENTE um dos valores: "Menor preço", "Maior desconto", "Melhor técnica", "Técnica e preço", "Maior lance", "Maior retorno econômico". Para Pregão use "Menor preço" ou "Maior desconto"; para Leilão use "Maior lance"; para Concurso use "Melhor técnica"; para Dispensa/Inexigibilidade retorne string vazia;
- Se não houver base para estimar valor, retorne string vazia em "valor";
- Responda APENAS com JSON válido, sem texto adicional.

Formato de resposta:
{"objeto":"...","categoria":"...","modalidade":"...","criterio":"...","area":"...","valor":"..."}`,
        "dados_basicos_fase_interna"
      )
      const jsonMatch = resposta.match(/\{[\s\S]*\}/)
      if (!jsonMatch) throw new Error("JSON não encontrado na resposta")
      const parsed = JSON.parse(jsonMatch[0])
      // A área demandante é escolhida na lista de setores (a IA não a sobrescreve)
      const campos = ["objeto", "categoria", "modalidade", "criterio", "valor"]
      for (const campo of campos) {
        if (typeof parsed[campo] === "string" && parsed[campo].trim()) {
          setAnimando(campo)
          await typewriterFill(parsed[campo].trim(), (v) => onChange(campo, v))
        }
      }
    } catch (e) {
      setErro("Erro ao gerar com IA. Você pode preencher manualmente.")
      console.error(e)
    } finally {
      setBusy(false)
      setAnimando(null)
    }
  }

  const criteriosDisponiveis = CRITERIOS_POR_MODALIDADE[dados.modalidade] ||
    ["Menor preço", "Maior desconto", "Melhor técnica", "Técnica e preço", "Maior lance", "Maior retorno econômico"]

  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto w-full">
      {/* Cabeçalho */}
      <div className="flex items-start justify-between mb-6">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Dados básicos do processo</h2>
          <p className="text-sm text-gray-500 mt-1">
            Informações iniciais que guiarão a elaboração de todos os documentos.
          </p>
          <span className="text-xs text-[#1351b4] font-medium">Configuração inicial · Lei 14.133/2021</span>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={gerarComIA}
          disabled={busy || !objetoOk}
          title={!objetoOk ? "Descreva o objeto primeiro (mín. 10 caracteres)" : "Completar campos com IA"}
          className="shrink-0 ml-4 text-[#1351b4] border-[#c5d4eb] hover:bg-[#ecf3fc] disabled:opacity-40"
        >
          {busy
            ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Gerando…</>
            : <><Sparkles className="w-3.5 h-3.5 mr-1.5" /> Gerar com IA</>
          }
        </Button>
      </div>

      {erro && (
        <div className="mb-4 flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          {erro}
        </div>
      )}

      <div className="space-y-5">
        {/* Nº do processo administrativo: em branco, o servidor gera (sequencial do órgão/ano) */}
        {processoNovo && <CampoNumeroProcesso value={dados.numero_processo || ""} onChange={(v) => onChange("numero_processo", v)} />}

        {/* Objeto */}
        <div>
          <Label className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5">
            Objeto da contratação *
            {animando === "objeto" && <Sparkles className="w-3 h-3 text-[#1351b4] animate-pulse" />}
          </Label>
          <Textarea
            value={dados.objeto || ""}
            onChange={(e) => onChange("objeto", e.target.value)}
            placeholder="Descreva o objeto de forma clara e objetiva conforme Art. 6º, XXIII da Lei 14.133/2021…"
            className="resize-none"
            rows={3}
          />
          <p className="mt-1.5 text-[11px] text-gray-400 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-[#1351b4]" />
            Descreva o objeto acima para habilitar o botão <strong>Gerar com IA</strong> e completar os demais campos automaticamente.
          </p>
        </div>

        {/* Categoria + Modalidade */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5">
              Natureza do objeto *
              {animando === "categoria" && <Sparkles className="w-3 h-3 text-[#1351b4] animate-pulse" />}
            </Label>
            <Select value={dados.categoria || ""} onValueChange={handleCategoria}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Selecione…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Compras / Aquisição de Bens">Compras / Aquisição de Bens</SelectItem>
                <SelectItem value="Serviços Comuns">Serviços Comuns</SelectItem>
                <SelectItem value="Serviços de Tecnologia da Informação">Serviços de Tecnologia da Informação</SelectItem>
                <SelectItem value="Obras de Construção Civil">Obras de Construção Civil</SelectItem>
                <SelectItem value="Serviços de Engenharia">Serviços de Engenharia</SelectItem>
                <SelectItem value="Locação de Imóveis">Locação de Imóveis</SelectItem>
                <SelectItem value="Alienação de Bens">Alienação de Bens</SelectItem>
              </SelectContent>
            </Select>
            <p className="mt-1 text-[10px] text-gray-400">Art. 6º, XIV, XXI e XXII</p>
          </div>
          <div>
            <Label className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5">
              Modalidade *
              {animando === "modalidade" && <Sparkles className="w-3 h-3 text-[#1351b4] animate-pulse" />}
            </Label>
            <Select value={dados.modalidade || ""} onValueChange={handleModalidade}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Selecione…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Pregão Eletrônico">Pregão Eletrônico</SelectItem>
                <SelectItem value="Concorrência">Concorrência</SelectItem>
                <SelectItem value="Concurso">Concurso</SelectItem>
                <SelectItem value="Leilão">Leilão</SelectItem>
                <SelectItem value="Diálogo Competitivo">Diálogo Competitivo</SelectItem>
                <SelectItem value="Dispensa Eletrônica">Dispensa Eletrônica</SelectItem>
                <SelectItem value="Inexigibilidade">Inexigibilidade</SelectItem>
              </SelectContent>
            </Select>
            <p className="mt-1 text-[10px] text-gray-400">Art. 28 (licitação) · Art. 74-75 (contratação direta)</p>
          </div>
        </div>

        {/* Fundamento legal (fonte única do backend): visível e alterável — na dispensa, o inciso do art. 75 */}
        {dados.modalidade && (
          <CampoFundamentoLegal
            id="assistente-fundamento"
            modalidade={mapearModalidade(dados.modalidade)}
            tipoContratacao={dados.categoria ? mapearCategoria(dados.categoria) : null}
            value={dados.fundamento || ""}
            onChange={(codigo) => onChange("fundamento", codigo)}
            valor={valorDigitado(dados.valor)}
          />
        )}

        {/* Critério de Julgamento + Modo de Disputa (só para licitação formal) */}
        {ehLicitacaoFormal && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5">
                Critério de julgamento *
                {animando === "criterio" && <Sparkles className="w-3 h-3 text-[#1351b4] animate-pulse" />}
              </Label>
              <Select value={dados.criterio || ""} onValueChange={(v) => onChange("criterio", v)}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Selecione…" /></SelectTrigger>
                <SelectContent>
                  {criteriosDisponiveis.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="mt-1 text-[10px] text-gray-400">Art. 33 · Lei 14.133/2021</p>
            </div>
            {(dados.modalidade === "Pregão Eletrônico" || dados.modalidade === "Concorrência" || dados.modalidade === "Diálogo Competitivo") && (
              <div>
                <Label className="text-xs font-semibold text-gray-700 mb-1.5">
                  Modo de disputa
                </Label>
                <Select value={dados.modoDisputa || "Aberto"} onValueChange={(v) => onChange("modoDisputa", v)}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Selecione…" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Aberto">Aberto</SelectItem>
                    <SelectItem value="Aberto e Fechado">Aberto e Fechado</SelectItem>
                    <SelectItem value="Fechado e Aberto">Fechado e Aberto</SelectItem>
                    <SelectItem value="Fechado">Fechado</SelectItem>
                  </SelectContent>
                </Select>
                <p className="mt-1 text-[10px] text-gray-400">Art. 56 · Lei 14.133/2021</p>
              </div>
            )}
          </div>
        )}

        {/* Leilão, concurso e diálogo competitivo (E7c): dados próprios da modalidade */}
        {MODALIDADES_ESPECIAIS_WIZARD.includes(dados.modalidade) && (
          <CamposModalidadeEspecial
            modalidade={dados.modalidade}
            valor={dados.especiais ?? {}}
            onChange={(v) => onChange("especiais", v as any)}
          />
        )}

        {/* Área demandante + Valor estimado */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="assistente-area" className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5">
              Área demandante *
            </Label>
            {setores.length > 0 && dados.areaLivre !== "1" ? (
              <Select
                value={dados.setorId || ""}
                onValueChange={(v) => {
                  if (v === "__outro__") {
                    onChange("areaLivre", "1")
                    onChange("setorId", "")
                    onChange("area", "")
                    return
                  }
                  const setor = setores.find((x) => x.id === v)
                  onChange("setorId", v)
                  onChange("area", setor?.nome || "")
                }}
              >
                <SelectTrigger id="assistente-area" className="w-full"><SelectValue placeholder="Selecione o setor…" /></SelectTrigger>
                <SelectContent>
                  {setores.map((x) => (
                    <SelectItem key={x.id} value={x.id}>{x.codigo ? `${x.codigo} - ` : ""}{x.nome}</SelectItem>
                  ))}
                  <SelectItem value="__outro__">Outro (digitar o nome)</SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <div className="flex gap-2">
                <Input
                  id="assistente-area"
                  value={dados.area || ""}
                  onChange={(e) => { onChange("area", e.target.value); onChange("setorId", "") }}
                  placeholder="Nome da unidade que pede"
                />
                {setores.length > 0 && (
                  <Button type="button" variant="outline" size="sm" className="shrink-0 h-9" onClick={() => { onChange("areaLivre", ""); onChange("area", "") }}>
                    Lista
                  </Button>
                )}
              </div>
            )}
            <p className="mt-1 text-[10px] text-gray-400">
              {dados.setorId || !setores.length
                ? "Unidade requisitante (Art. 18, §1º) — vai para o DFD da etapa 1"
                : "Setor fora da lista: o DFD pede um setor cadastrado (Configurações › Setores)"}
            </p>
          </div>
          <div>
            <Label className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center gap-1.5">
              Valor total estimado (R$)
              {animando === "valor" && <Sparkles className="w-3 h-3 text-[#1351b4] animate-pulse" />}
            </Label>
            <Input
              value={dados.valor || ""}
              onChange={(e) => onChange("valor", e.target.value)}
              placeholder="Ex: 150000.00"
            />
            <p className="mt-1 text-[10px] text-gray-400">Referência inicial — o valor do processo passa a ser o dos itens (e da pesquisa de preços)</p>
          </div>
        </div>
      </div>

      <div className="mt-8 flex justify-end">
        <Button onClick={onNext} disabled={!valido} className="bg-[#1351b4] hover:bg-[#0c326f]">
          Próxima etapa <ArrowRight className="w-4 h-4 ml-2" />
        </Button>
      </div>
    </div>
  )
}

// ─── PCA Selector Field ────────────────────────────────────────────
function PcaSelectorField({ value, onChange, onItemPca }: {
  value: string
  onChange: (v: string) => void
  /** Item do PCA escolhido — o assistente o inclui nos itens da contratação */
  onItemPca?: (item: any) => void
}) {
  // "selecionar" = vincular a item do PCA | "justificar" = não consta / justificar
  const [modo, setModo] = useState<"selecionar" | "justificar">(
    value && !value.startsWith("PCA") ? "justificar" : "selecionar"
  )
  const [pcas, setPcas] = useState<any[]>([])
  const [pcaSelecionado, setPcaSelecionado] = useState("")
  const [itens, setItens] = useState<any[]>([])
  const [carregandoPcas, setCarregandoPcas] = useState(false)
  const [carregandoItens, setCarregandoItens] = useState(false)
  const [itemSelecionadoId, setItemSelecionadoId] = useState("")

  // Carrega lista de PCAs do órgão
  useEffect(() => {
    let isMounted = true
    setCarregandoPcas(true)
    const orgaoId = getOrgaoId()
    if (!orgaoId) { setCarregandoPcas(false); return }
    authFetch(`${API_URL}/api/pca?orgaoId=${orgaoId}`)
      .then((r) => r.ok ? r.json() : [])
      .then((data) => {
        if (!isMounted) return
        const lista: any[] = Array.isArray(data) ? data : data.data || data.items || []
        // Ordena por ano desc — mais recente primeiro
        lista.sort((a, b) => (b.ano_exercicio || 0) - (a.ano_exercicio || 0))
        setPcas(lista)
        if (lista.length === 0) setModo("justificar")
      })
      .catch(() => { if (isMounted) setModo("justificar") })
      .finally(() => { if (isMounted) setCarregandoPcas(false) })
    return () => { isMounted = false }
  }, [])

  // Carrega itens do PCA selecionado
  useEffect(() => {
    if (!pcaSelecionado) { setItens([]); return }
    let isMounted = true
    setCarregandoItens(true)
    authFetch(`${API_URL}/api/pca/${pcaSelecionado}/itens`)
      .then((r) => r.ok ? r.json() : [])
      .then((data) => {
        if (!isMounted) return
        const lista: any[] = Array.isArray(data) ? data : data.data || data.items || []
        setItens(lista)
      })
      .catch(() => {})
      .finally(() => { if (isMounted) setCarregandoItens(false) })
    return () => { isMounted = false }
  }, [pcaSelecionado])

  const handleSelecionarItem = (itemId: string) => {
    setItemSelecionadoId(itemId)
    const item = itens.find((i) => i.id === itemId)
    const pca  = pcas.find((p) => p.id === pcaSelecionado)
    if (!item) return
    const partes: string[] = []
    partes.push(`${pca?.numero_pca || "PCA"} (${pca?.ano_exercicio || "—"}) · Item Nº ${item.numero_item || "?"}`)
    partes.push(`Objeto: ${item.descricao_objeto}`)
    if (item.valor_estimado)
      partes.push(`Valor estimado: R$ ${Number(item.valor_estimado).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`)
    if (item.trimestre_previsto)
      partes.push(`Previsão: ${item.trimestre_previsto}º trimestre`)
    else if (item.mes_previsto_contratacao)
      partes.push(`Previsão: mês ${item.mes_previsto_contratacao}`)
    if (item.modalidade_prevista)
      partes.push(`Modalidade prevista: ${item.modalidade_prevista.replace(/_/g, " ")}`)
    onChange(partes.join(". ") + ".")
    onItemPca?.(item)
  }

  const pcaAtual = pcas.find((p) => p.id === pcaSelecionado)

  return (
    <div className="space-y-3">
      {/* Toggle modo */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setModo("selecionar")}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
            modo === "selecionar"
              ? "bg-[#1351b4] text-white border-[#1351b4]"
              : "bg-white text-gray-600 border-gray-200 hover:border-[#1351b4] hover:text-[#1351b4]"
          }`}
        >
          Vincular item do PCA
        </button>
        <button
          type="button"
          onClick={() => { setModo("justificar"); setItemSelecionadoId("") }}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
            modo === "justificar"
              ? "bg-amber-500 text-white border-amber-500"
              : "bg-white text-gray-600 border-gray-200 hover:border-amber-400 hover:text-amber-600"
          }`}
        >
          Não consta no PCA — justificar
        </button>
      </div>

      {modo === "selecionar" && (
        <div className="space-y-2">
          {carregandoPcas ? (
            <div className="flex items-center gap-2 text-xs text-gray-400 py-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Carregando PCAs…
            </div>
          ) : pcas.length === 0 ? (
            <div className="text-xs text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200">
              Nenhum PCA encontrado para o órgão. Cadastre em <strong>/orgao/pca</strong> ou selecione "Não consta no PCA" para justificar.
            </div>
          ) : (
            <>
              {/* Selector de PCA */}
              <Select value={pcaSelecionado} onValueChange={(v) => { setPcaSelecionado(v); setItemSelecionadoId("") }}>
                <SelectTrigger className="text-xs h-8">
                  <SelectValue placeholder="Selecione o PCA…" />
                </SelectTrigger>
                <SelectContent>
                  {pcas.map((pca) => (
                    <SelectItem key={pca.id} value={pca.id}>
                      {pca.numero_pca || `PCA ${pca.ano_exercicio}`} — {pca.status?.replace(/_/g, " ")}
                      {pca.quantidade_itens ? ` (${pca.quantidade_itens} itens)` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Selector de Item */}
              {pcaSelecionado && (
                carregandoItens ? (
                  <div className="flex items-center gap-2 text-xs text-gray-400 py-1">
                    <Loader2 className="w-3 h-3 animate-spin" /> Carregando itens…
                  </div>
                ) : itens.length === 0 ? (
                  <div className="text-xs text-gray-400 py-1">Nenhum item encontrado neste PCA.</div>
                ) : (
                  <Select value={itemSelecionadoId} onValueChange={handleSelecionarItem}>
                    <SelectTrigger className="text-xs h-8">
                      <SelectValue placeholder="Selecione o item do PCA…" />
                    </SelectTrigger>
                    <SelectContent>
                      {itens.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          Item {item.numero_item} — {item.descricao_objeto?.slice(0, 60)}{(item.descricao_objeto?.length || 0) > 60 ? "…" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )
              )}
            </>
          )}

          {/* Preview do valor gerado */}
          {value && value.startsWith("PCA") && (
            <div className="p-2.5 bg-green-50 border border-green-200 rounded-lg text-xs text-green-800 flex items-start gap-2">
              <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-green-600" />
              <span>{value}</span>
            </div>
          )}
        </div>
      )}

      {modo === "justificar" && (
        <div className="space-y-1.5">
          <p className="text-[10px] text-amber-700 flex items-center gap-1">
            <AlertCircle className="w-3 h-3" />
            Art. 12, §1º — se não consta no PCA, justificar formalmente.
          </p>
          <Textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Justifique a ausência no Plano de Contratações Anual. Ex: contratação emergencial posterior à aprovação do PCA; objeto de baixo valor não previsto; demanda surgida após o encerramento do ciclo de planejamento…"
            rows={3}
            className="resize-none text-sm border-amber-200 bg-amber-50/40"
          />
        </div>
      )}
    </div>
  )
}

// ─── Step: Documento genérico (DFD / ETP / TR / Edital) ──────────
function StepDocumento({ stepKey, secoes, onChangeSec, onNext, onBack, ctx, customRenderers, opcional = false, rodape }: {
  stepKey: string
  secoes: Record<string, string>
  onChangeSec: (id: string, val: string) => void
  onNext: () => void
  onBack: () => void
  ctx: any
  customRenderers?: Record<string, (val: string, onChange: (v: string) => void, isAnimando: boolean) => React.ReactNode>
  /** Etapa facultativa (contratação direta): avança sem exigir todas as seções */
  opcional?: boolean
  /** Painel "não se aplica" (contratação direta) — acima da navegação */
  rodape?: React.ReactNode
}) {
  const tpl = TEMPLATES[stepKey]
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [animando, setAnimando] = useState<string | null>(null)

  const gerarComIA = async () => {
    setBusy(true)
    setErro(null)
    try {
      const resposta = await chamarIA(tpl.buildPrompt(ctx), stepKey)
      const jsonMatch = resposta.match(/\{[\s\S]*\}/)
      if (!jsonMatch) throw new Error("JSON não encontrado na resposta")
      const parsed = JSON.parse(jsonMatch[0])
      for (const sec of tpl.secoes) {
        if (parsed[sec.id]) {
          setAnimando(sec.id)
          await typewriterFill(parsed[sec.id], (v) => onChangeSec(sec.id, v))
        }
      }
      setAnimando(null)
    } catch (e: any) {
      setErro("Erro ao gerar com IA. Você pode preencher manualmente.")
      console.error(e)
    } finally {
      setBusy(false)
      setAnimando(null)
    }
  }

  const preenchidas = tpl.secoes.filter((s) => (secoes[s.id] || "").length > 10).length
  const todasPreenchidas = preenchidas === tpl.secoes.length

  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto w-full">
      {/* Header do documento */}
      <div className="flex items-start justify-between mb-6">
        <div>
          <h2 className="text-lg font-bold text-gray-900">{tpl.titulo}</h2>
          <p className="text-sm text-gray-500 mt-1">{tpl.intro}</p>
          <a className="text-xs text-[#1351b4] font-medium mt-1 inline-block">{tpl.artigo}</a>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={gerarComIA}
          disabled={busy}
          className="shrink-0 ml-4 text-[#1351b4] border-[#c5d4eb] hover:bg-[#ecf3fc]"
        >
          {busy
            ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Gerando…</>
            : <><Sparkles className="w-3.5 h-3.5 mr-1.5" /> Gerar com IA</>
          }
        </Button>
      </div>

      {/* Erro */}
      {erro && (
        <div className="mb-4 flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          {erro}
        </div>
      )}

      {/* Seções */}
      <div className="space-y-5">
        {tpl.secoes.map((sec) => {
          const val = secoes[sec.id] || ""
          const isAnimando = animando === sec.id
          const preenchida = val.length > 10
          return (
            <div
              key={sec.id}
              className={`rounded-xl p-4 border transition-all duration-300 ${
                isAnimando ? "bg-[#f0f5fe] border-[#1351b4]/30" : "bg-white border-gray-100"
              }`}
            >
              <label className="text-xs font-semibold text-gray-700 flex items-center gap-1.5 mb-2">
                {sec.titulo}
                {preenchida && !isAnimando && <Check className="w-3 h-3 text-[#168821]" />}
                {isAnimando && (
                  <span className="text-[10px] text-[#1351b4] font-bold flex items-center gap-1">
                    <Sparkles className="w-3 h-3 animate-pulse" /> escrevendo…
                  </span>
                )}
              </label>
              {customRenderers?.[sec.id]
                ? customRenderers[sec.id](val, (v) => onChangeSec(sec.id, v), isAnimando)
                : (
                  <Textarea
                    value={val}
                    onChange={(e) => onChangeSec(sec.id, e.target.value)}
                    placeholder={sec.placeholder}
                    rows={sec.rows || Math.max(2, val.split("\n").length + 1)}
                    className="resize-none text-sm bg-transparent border-gray-200"
                  />
                )
              }
            </div>
          )
        })}
      </div>

      {/* Conformidade */}
      <div className={`mt-5 p-3 rounded-xl border flex items-start gap-3 text-xs ${
        todasPreenchidas ? "bg-green-50 border-green-200" : "bg-[#f6f9fd] border-[#dbe8fb]"
      }`}>
        {todasPreenchidas
          ? <Check className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
          : <AlertCircle className="w-4 h-4 text-[#1351b4] shrink-0 mt-0.5" />
        }
        <div>
          <span className={`font-semibold ${todasPreenchidas ? "text-green-700" : "text-[#1351b4]"}`}>
            Conformidade: {preenchidas}/{tpl.secoes.length} seções preenchidas.
          </span>{" "}
          <span className="text-gray-500">Texto gerado por IA deve ser revisado pelo servidor responsável.</span>
        </div>
      </div>

      {rodape}

      {/* Navegação */}
      <div className="mt-6 flex items-center justify-between">
        <Button variant="ghost" onClick={onBack} className="text-gray-600">
          <ArrowLeft className="w-4 h-4 mr-1.5" /> Anterior
        </Button>
        <Button onClick={onNext} disabled={!todasPreenchidas && !opcional} className="bg-[#1351b4] hover:bg-[#0c326f]">
          {opcional && !todasPreenchidas ? "Pular etapa" : "Próxima etapa"} <ArrowRight className="w-4 h-4 ml-2" />
        </Button>
      </div>
    </div>
  )
}

// ─── Step: Riscos ──────────────────────────────────────────────────
function StepRiscos({ riscos, setRiscos, onNext, onBack, ctx, opcional = false, rodape }: any) {
  const [busy, setBusy] = useState(false)

  const NIVEL = (p: number, i: number) => {
    const s = p * i
    if (s >= 15) return { label: "Crítico", color: "text-red-600 bg-red-50" }
    if (s >= 8)  return { label: "Alto",    color: "text-orange-600 bg-orange-50" }
    if (s >= 4)  return { label: "Médio",   color: "text-yellow-700 bg-yellow-50" }
    return               { label: "Baixo",  color: "text-green-700 bg-green-50" }
  }

  const sugerirComIA = async () => {
    setBusy(true)
    try {
      const resposta = await chamarIA(
        `Sugira 4 riscos típicos para a seguinte contratação pública, conforme Art. 18, X da Lei 14.133/2021:
Objeto: ${ctx.objeto}
Categoria: ${ctx.categoria}

Retorne APENAS JSON: [{"descricao":"...","categoria":"...","probabilidade":1-5,"impacto":1-5,"mitigacao":"..."}]`,
        "mapa_riscos"
      )
      const m = resposta.match(/\[[\s\S]*\]/)
      if (m) {
        const novos = JSON.parse(m[0])
        setRiscos((prev: any[]) => [...prev, ...novos.map((r: any, i: number) => ({
          id: `ia-${Date.now()}-${i}`,
          ...r,
          probabilidade: Math.min(5, Math.max(1, r.probabilidade || 3)),
          impacto: Math.min(5, Math.max(1, r.impacto || 3)),
        }))])
      }
    } catch (e) { console.error(e) }
    finally { setBusy(false) }
  }

  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto w-full">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Análise de Riscos</h2>
          <p className="text-sm text-gray-500 mt-1">Identifique e avalie os riscos da contratação.</p>
          <span className="text-xs text-[#1351b4] font-medium">Art. 18, X · Lei 14.133/2021</span>
        </div>
        <Button variant="outline" size="sm" onClick={sugerirComIA} disabled={busy} className="text-[#1351b4] border-[#c5d4eb] hover:bg-[#ecf3fc] shrink-0 ml-4">
          {busy ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Gerando…</> : <><Sparkles className="w-3.5 h-3.5 mr-1.5" /> Sugerir com IA</>}
        </Button>
      </div>

      <div className="space-y-3 mb-4">
        {riscos.map((r: any) => {
          const n = NIVEL(r.probabilidade, r.impacto)
          return (
            <div key={r.id} className="border border-gray-100 rounded-xl p-4 bg-white">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${n.color}`}>{n.label}</span>
                    <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{r.categoria}</span>
                    <span className="text-[10px] text-gray-400">P{r.probabilidade}×I{r.impacto}</span>
                  </div>
                  <p className="text-sm text-gray-800 font-medium">{r.descricao}</p>
                  <p className="text-xs text-gray-500 mt-1">{r.mitigacao}</p>
                </div>
                <button onClick={() => setRiscos((p: any[]) => p.filter((x: any) => x.id !== r.id))} className="text-gray-300 hover:text-red-400 shrink-0">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <Button variant="outline" size="sm" onClick={() => setRiscos((p: any[]) => [...p, { id: `m-${Date.now()}`, descricao: "", categoria: "Geral", probabilidade: 3, impacto: 3, mitigacao: "" }])} className="w-full border-dashed border-gray-300 text-gray-500 h-9">
        <Plus className="w-4 h-4 mr-2" /> Adicionar risco manualmente
      </Button>

      {rodape}

      <div className="mt-6 flex items-center justify-between">
        <Button variant="ghost" onClick={onBack} className="text-gray-600"><ArrowLeft className="w-4 h-4 mr-1.5" /> Anterior</Button>
        <Button onClick={onNext} disabled={riscos.length === 0 && !opcional} className="bg-[#1351b4] hover:bg-[#0c326f]">{opcional && riscos.length === 0 ? "Pular etapa" : "Próxima etapa"} <ArrowRight className="w-4 h-4 ml-2" /></Button>
      </div>
    </div>
  )
}

// ─── Step: Itens da contratação ────────────────────────────────────
/**
 * Itens da contratação (itens_licitacao) — sem eles a compra não vai ao PNCP
 * e o processo não conclui a fase interna nem publica. Reusa o editor de
 * itens do cadastro (catálogo CATMAT/CATSER, vínculo com o PCA, CSV). O valor
 * unitário pode ficar para a pesquisa de preços (etapa PP), que o preenche.
 * "Salvar e continuar" grava o rascunho — a pesquisa de preços trabalha sobre
 * os itens gravados.
 */
function StepItens({ itens, setItens, modalidade, categoria, fundamento, onNext, onBack, salvando, rotuloAvancar = "Salvar e continuar" }: {
  itens: ItemLicitacao[]
  setItens: (i: ItemLicitacao[]) => void
  modalidade: string
  /** Rótulo da natureza (para o limite do art. 75, I/II). */
  categoria?: string
  /** Fundamento escolhido nos dados básicos (vazio = padrão). */
  fundamento?: string
  onNext: () => void
  onBack: () => void
  salvando: boolean
  rotuloAvancar?: string
}) {
  const preenchidos = itens.filter(itemPreenchido)
  const incompletos = itens.length - preenchidos.length
  const semValor = preenchidos.filter((i) => !(Number(i.valor_unitario) > 0)).length
  const total = valorDosItens(preenchidos)
  const dica =
    modalidade === "Leilão"
      ? "No leilão cada item é um bem (ou conjunto de bens): o valor unitário é o preço mínimo de arrematação — avaliação e dados do bem ficam no painel do leilão."
      : modalidade === "Concurso"
        ? "No concurso o item é o prêmio (ou a remuneração) — o valor unitário é o valor do prêmio."
        : "Descreva cada item com quantidade e unidade. O valor unitário estimado pode vir da pesquisa de preços (etapa PP), que o preenche ao gerar o documento."
  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 max-w-4xl mx-auto w-full">
      <div className="mb-4">
        <h2 className="text-lg font-bold text-gray-900">Itens da contratação</h2>
        <p className="text-sm text-gray-500 mt-1">{dica}</p>
        <span className="text-xs text-[#1351b4] font-medium">Art. 18, IV (quantidades) · Art. 40 · Art. 23 (valor estimado)</span>
      </div>

      <ItensTab itens={itens} onChange={setItens} orgaoId={getOrgaoId()} modoVinculacaoPca="POR_ITEM" />

      <div className={`mt-4 p-3 rounded-xl border text-xs flex items-start gap-2 ${
        preenchidos.length > 0 && incompletos === 0 ? "bg-green-50 border-green-200 text-green-800" : "bg-[#f6f9fd] border-[#dbe8fb] text-[#1351b4]"
      }`}>
        {preenchidos.length > 0 && incompletos === 0 ? <Check className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
        <span>
          {preenchidos.length} item(ns) pronto(s)
          {incompletos > 0 && ` · ${incompletos} sem descrição ou quantidade (não serão gravados)`}
          {semValor > 0 && ` · ${semValor} sem valor unitário — defina na pesquisa de preços antes de concluir a fase interna`}
          {total > 0 && ` · total estimado ${total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`}
          . Lotes: em Editar dados → Lotes, no processo.
        </span>
      </div>
      {total > 0 && (
        <AvisoLimiteFundamento
          modalidade={mapearModalidade(modalidade)}
          tipoContratacao={categoria ? mapearCategoria(categoria) : null}
          fundamento={fundamento}
          valor={total}
        />
      )}

      <div className="mt-6 flex items-center justify-between gap-2 flex-wrap">
        <Button variant="ghost" onClick={onBack} className="text-gray-600"><ArrowLeft className="w-4 h-4 mr-1.5" /> Anterior</Button>
        <Button onClick={onNext} disabled={preenchidos.length === 0 || salvando} className="bg-[#1351b4] hover:bg-[#0c326f]">
          {salvando ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Salvando…</> : <>{rotuloAvancar} <ArrowRight className="w-4 h-4 ml-2" /></>}
        </Button>
      </div>
    </div>
  )
}

// ─── Painel "não se aplica" (contratação direta — art. 72) ─────────
/**
 * Etapa facultativa da contratação direta: registra nos autos que o documento
 * "não se aplica", com justificativa (a instrução do art. 72 aceita), e segue.
 * Sem processo gravado ainda, só pula (o assistente grava nos Itens).
 */
function PainelNaoSeAplica({ processoId, etapa, marcado, onMarcado, onPular }: {
  processoId: string | null
  etapa: string
  marcado?: string
  onMarcado: (justificativa: string | null) => void
  onPular: () => void
}) {
  const doc = TIPO_DOCUMENTO_DA_ETAPA[etapa]
  const [aberto, setAberto] = useState(false)
  const [texto, setTexto] = useState("")
  const [enviando, setEnviando] = useState(false)

  const registrar = async (desfazer = false) => {
    if (!doc || !processoId) return
    if (!desfazer && texto.trim().length < 10) {
      toast.error("Justifique em pelo menos 10 caracteres — a justificativa fica nos autos")
      return
    }
    setEnviando(true)
    try {
      const res = await authFetch(`${API_URL}/api/fase-interna/${processoId}/instrucao/${doc.tipo}/nao-se-aplica`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // No assistente de criação, desfazer = elaborar a peça (o motivo vai para o histórico)
        body: JSON.stringify(desfazer ? { desfazer: true, motivo: "Desfeito no assistente de criação do processo: a peça será elaborada." } : { justificativa: texto.trim() }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.message || `HTTP ${res.status}`)
      }
      if (desfazer) {
        onMarcado(null)
        toast.success("Marcação desfeita — preencha o documento")
      } else {
        onMarcado(texto.trim())
        toast.success(`${doc.titulo}: "não se aplica" registrado`)
        onPular()
      }
    } catch (e: any) {
      toast.error(e.message || "Não foi possível registrar")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="mt-5 p-3 rounded-xl border border-amber-200 bg-amber-50/60 text-xs space-y-2">
      <div className="flex items-start gap-2 text-amber-800">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          <strong>Etapa facultativa na contratação direta</strong> (art. 72, I — &quot;se for o caso&quot;). Preencha se o caso exigir,
          pule, ou registre que <strong>não se aplica</strong> com a justificativa.
        </span>
      </div>
      {marcado ? (
        <div className="flex items-start justify-between gap-2">
          <span className="text-gray-700"><strong>Não se aplica:</strong> {marcado}</span>
          <Button variant="ghost" size="sm" onClick={() => registrar(true)} disabled={enviando} className="h-7 text-amber-800">Desfazer</Button>
        </div>
      ) : doc && processoId ? (
        aberto ? (
          <div className="space-y-2">
            <Textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={2} className="resize-none bg-white text-sm"
              placeholder={`Por que ${doc.titulo} não se aplica a esta contratação…`} />
            <div className="flex gap-2 justify-end">
              <Button variant="ghost" size="sm" onClick={() => setAberto(false)} className="h-7">Cancelar</Button>
              <Button size="sm" onClick={() => registrar(false)} disabled={enviando} className="h-7 bg-amber-600 hover:bg-amber-700">
                {enviando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Registrar e seguir"}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setAberto(true)} className="h-7 border-amber-300 text-amber-800 bg-white">
            Não se aplica — justificar
          </Button>
        )
      ) : null}
    </div>
  )
}

// ─── Step: Dotação Orçamentária ───────────────────────────────────
function StepDotacao({ dotacao, setDotacao, onNext, onBack, opcional = false, rodape }: any) {
  const isSRP = dotacao.srp === "true"
  const isExercicioSeguinte = dotacao.exercicio_seguinte === "true"
  const dispensada = isSRP || isExercicioSeguinte

  const valido = dispensada || (
    dotacao.elemento_despesa &&
    dotacao.fonte_recurso &&
    dotacao.dotacao &&
    dotacao.exercicio
  )

  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto w-full">
      <div className="mb-6">
        <h2 className="text-lg font-bold text-gray-900">Dotação Orçamentária</h2>
        <p className="text-sm text-gray-500 mt-1">
          Registre os dados orçamentários do processo. A reserva de dotação é obrigação do órgão (Art. 167 CF + Art. 16 LRF).
          O sistema registra as informações — a reserva efetiva é realizada diretamente no sistema contábil do órgão.
        </p>
        <span className="text-xs text-[#1351b4] font-medium">Art. 167 CF/88 · Art. 16 LRF · Art. 82, §1º e Art. 105 · Lei 14.133/2021</span>
      </div>

      {/* Casos de dispensa de dotação prévia */}
      <div className="mb-5 p-4 bg-[#f6f9fd] rounded-xl border border-[#dbe8fb] space-y-3">
        <p className="text-xs font-semibold text-gray-700 mb-1">Dotação prévia dispensada em:</p>
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={isSRP}
            onChange={(e) => setDotacao((p: any) => ({ ...p, srp: String(e.target.checked) }))}
            className="mt-0.5"
          />
          <div>
            <span className="text-xs font-medium text-gray-800">Sistema de Registro de Preços (SRP)</span>
            <p className="text-[10px] text-gray-500 mt-0.5">Art. 82, §1º, I — a dotação é exigida somente na emissão da Nota de Empenho.</p>
          </div>
        </label>
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={isExercicioSeguinte}
            onChange={(e) => setDotacao((p: any) => ({ ...p, exercicio_seguinte: String(e.target.checked) }))}
            className="mt-0.5"
          />
          <div>
            <span className="text-xs font-medium text-gray-800">Contrato para exercício financeiro subsequente</span>
            <p className="text-[10px] text-gray-500 mt-0.5">Art. 105 — dotação a indicar quando do exercício em que ocorrer a despesa.</p>
          </div>
        </label>
      </div>

      {/* Campos de dotação */}
      {!dispensada && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs font-semibold text-gray-700 mb-1.5">Elemento de despesa *</Label>
              <Input
                value={dotacao.elemento_despesa || ""}
                onChange={(e) => setDotacao((p: any) => ({ ...p, elemento_despesa: e.target.value }))}
                placeholder="Ex: 339039 – Outros Serviços de PJ"
              />
              <p className="mt-1 text-[10px] text-gray-400">Classificação da despesa pública</p>
            </div>
            <div>
              <Label className="text-xs font-semibold text-gray-700 mb-1.5">Fonte de recurso *</Label>
              <Input
                value={dotacao.fonte_recurso || ""}
                onChange={(e) => setDotacao((p: any) => ({ ...p, fonte_recurso: e.target.value }))}
                placeholder="Ex: 0100 – Recursos Ordinários"
              />
            </div>
          </div>
          <div>
            <Label className="text-xs font-semibold text-gray-700 mb-1.5">Dotação orçamentária *</Label>
            <Input
              value={dotacao.dotacao || ""}
              onChange={(e) => setDotacao((p: any) => ({ ...p, dotacao: e.target.value }))}
              placeholder="Ex: 20.122.0000.2272.0001 – Programa/Ação/Sub-ação"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs font-semibold text-gray-700 mb-1.5">Valor disponível (R$)</Label>
              <Input
                value={dotacao.valor_dotacao || ""}
                onChange={(e) => setDotacao((p: any) => ({ ...p, valor_dotacao: e.target.value }))}
                placeholder="Ex: 150000.00"
                type="number"
              />
            </div>
            <div>
              <Label className="text-xs font-semibold text-gray-700 mb-1.5">Exercício financeiro *</Label>
              <Input
                value={dotacao.exercicio || ""}
                onChange={(e) => setDotacao((p: any) => ({ ...p, exercicio: e.target.value }))}
                placeholder={String(new Date().getFullYear())}
                maxLength={4}
              />
            </div>
          </div>
        </div>
      )}

      {dispensada && (
        <div className="p-3 bg-yellow-50 border border-yellow-200 rounded-xl text-xs text-yellow-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          Dotação prévia dispensada. Os dados orçamentários serão indicados no momento da solicitação/empenho.
        </div>
      )}

      <div className="mt-4">
        <Label className="text-xs font-semibold text-gray-700 mb-1.5">Observações</Label>
        <Textarea
          value={dotacao.observacoes || ""}
          onChange={(e) => setDotacao((p: any) => ({ ...p, observacoes: e.target.value }))}
          placeholder="Informações adicionais: ofício de reserva, certificação do setor financeiro, número do processo orçamentário…"
          rows={3}
          className="resize-none"
        />
      </div>

      {rodape}

      <div className="mt-6 flex items-center justify-between">
        <Button variant="ghost" onClick={onBack} className="text-gray-600"><ArrowLeft className="w-4 h-4 mr-1.5" /> Anterior</Button>
        <Button onClick={onNext} disabled={!valido && !opcional} className="bg-[#1351b4] hover:bg-[#0c326f]">{opcional && !valido ? "Pular etapa" : "Próxima etapa"} <ArrowRight className="w-4 h-4 ml-2" /></Button>
      </div>
    </div>
  )
}

// ─── Step: Autorização ────────────────────────────────────────────
function StepAutorizacao({ autorizacao, setAutorizacao, onNext, onBack, ctx }: any) {
  const [busy, setBusy] = useState(false)

  const gerarComIA = async () => {
    setBusy(true)
    try {
      const r = await chamarIA(
        `Redija um parágrafo de autorização para início da fase externa de uma licitação conforme Art. 18, II da Lei 14.133/2021.\n\nObjeto: ${ctx.objeto}\nModalidade: ${ctx.modalidade || "não informada"}\n\nSeja formal, conciso, em primeira pessoa do plural.`,
        "autorizacao"
      )
      setAutorizacao(r.replace(/^["']|["']$/g, ""))
    } catch (e) { console.error(e) }
    finally { setBusy(false) }
  }

  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto w-full">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Autorização da Autoridade Competente</h2>
          <p className="text-sm text-gray-500 mt-1">A autoridade competente autoriza o início do processo licitatório.</p>
          <span className="text-xs text-[#1351b4] font-medium">Art. 18, II · Lei 14.133/2021</span>
        </div>
        <Button variant="outline" size="sm" onClick={gerarComIA} disabled={busy} className="text-[#1351b4] border-[#c5d4eb] hover:bg-[#ecf3fc] shrink-0 ml-4">
          {busy ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Gerando…</> : <><Sparkles className="w-3.5 h-3.5 mr-1.5" /> Gerar rascunho</>}
        </Button>
      </div>
      <Textarea value={autorizacao} onChange={(e) => setAutorizacao(e.target.value)} placeholder="Rascunho da autorização…" rows={8} className="resize-none" />
      <div className="mt-6 flex items-center justify-between">
        <Button variant="ghost" onClick={onBack} className="text-gray-600"><ArrowLeft className="w-4 h-4 mr-1.5" /> Anterior</Button>
        <Button onClick={onNext} disabled={!autorizacao} className="bg-[#1351b4] hover:bg-[#0c326f]">Próxima etapa <ArrowRight className="w-4 h-4 ml-2" /></Button>
      </div>
    </div>
  )
}

// ─── Step: Parecer Jurídico ────────────────────────────────────────
function StepJuridico({ parecer, setParecer, onNext, onBack, ctx, opcional = false, rodape }: any) {
  const [busy, setBusy] = useState(false)

  const gerarComIA = async () => {
    setBusy(true)
    try {
      const r = await chamarIA(
        `Redija um parecer jurídico favorável para a fase interna de uma licitação, conforme Art. 53 da Lei 14.133/2021.\n\nObjeto: ${ctx.objeto}\nModalidade: ${ctx.modalidade || "não informada"}\n\nIncluir: análise formal, material, verificação dos documentos (DFD, ETP, MR, PP, TR) e conclusão. Linguagem jurídica formal.`,
        "parecer_juridico"
      )
      setParecer(r.replace(/^["']|["']$/g, ""))
    } catch (e) { console.error(e) }
    finally { setBusy(false) }
  }

  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto w-full">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Parecer Jurídico</h2>
          <p className="text-sm text-gray-500 mt-1">A Procuradoria emite parecer sobre a regularidade formal e material dos documentos.</p>
          <span className="text-xs text-[#1351b4] font-medium">Art. 53 · Lei 14.133/2021</span>
        </div>
        <Button variant="outline" size="sm" onClick={gerarComIA} disabled={busy} className="text-[#1351b4] border-[#c5d4eb] hover:bg-[#ecf3fc] shrink-0 ml-4">
          {busy ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Gerando…</> : <><Sparkles className="w-3.5 h-3.5 mr-1.5" /> Gerar minuta</>}
        </Button>
      </div>
      <Textarea value={parecer} onChange={(e) => setParecer(e.target.value)} placeholder="Minuta do parecer jurídico…" rows={10} className="resize-none" />
      {rodape}
      <div className="mt-6 flex items-center justify-between">
        <Button variant="ghost" onClick={onBack} className="text-gray-600"><ArrowLeft className="w-4 h-4 mr-1.5" /> Anterior</Button>
        <Button onClick={onNext} disabled={!parecer && !opcional} className="bg-[#1351b4] hover:bg-[#0c326f]">Concluir fase interna <ArrowRight className="w-4 h-4 ml-2" /></Button>
      </div>
    </div>
  )
}

// ─── Step: Conclusão ───────────────────────────────────────────────
function StepConcluido({ ctx, onCriar, criando, dispensados = [] }: { ctx: any; onCriar: () => void; criando: boolean; dispensados?: string[] }) {
  const isContratacaoDireta = MODALIDADES_CONTRATACAO_DIRETA.includes(ctx.modalidade)
  const docs = [
    "Itens da contratação",
    "DFD",
    "ETP",
    "Mapa de Riscos",
    "Pesquisa de Preços",
    "Termo de Referência",
    "Dotação Orçamentária",
    "Autorização",
    isContratacaoDireta ? "Aviso de Contratação Direta" : "Minuta do Edital",
    "Parecer Jurídico",
  ]
  return (
    <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto w-full flex flex-col items-center justify-center text-center">
      <div className="w-16 h-16 rounded-full bg-green-50 flex items-center justify-center mb-6">
        <Check className="w-8 h-8 text-green-600" />
      </div>
      <h2 className="text-xl font-bold text-gray-900 mb-2">Rascunhos da fase interna prontos</h2>
      <p className="text-sm text-gray-500 mb-6 max-w-md">
        No dossiê do processo você revisa as peças (Lei 14.133/2021, art. 18), envia para aprovação e, com tudo
        aprovado, segue para o processo: cronograma e publicação.
        {isContratacaoDireta && " Contratação direta (art. 72): obrigatórios DFD, estimativa de despesa e autorização; os demais, se for o caso."}
      </p>
      <div className="grid grid-cols-2 gap-3 text-xs mb-8 text-left w-full max-w-sm">
        {docs.map((doc) => {
          const dispensado = dispensados.includes(doc)
          return (
            <div key={doc} className={`flex items-center gap-2 ${dispensado ? "text-gray-400" : "text-green-700"}`}>
              {dispensado ? <span className="w-3.5 text-center">–</span> : <Check className="w-3.5 h-3.5 text-green-500 shrink-0" />} {doc}
              {dispensado && <span className="text-[10px]">(não se aplica / pulado)</span>}
            </div>
          )
        })}
      </div>
      <Button onClick={onCriar} disabled={criando} className="bg-[#1351b4] hover:bg-[#0c326f] px-8">
        {criando ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Salvando…</> : "Salvar e abrir o dossiê →"}
      </Button>
    </div>
  )
}

/** Itens gravados (GET /api/itens/licitacao/:id) → formato do editor de itens. */
function itensDoBackend(lista: any[]): ItemLicitacao[] {
  return (lista || [])
    .filter((i) => String(i.status ?? "ATIVO") !== "CANCELADO")
    .sort((a, b) => Number(a.numero_item) - Number(b.numero_item))
    .map((item) => ({
      id: item.id,
      numero: Number(item.numero_item),
      descricao: item.descricao_resumida || "",
      quantidade: parseFloat(item.quantidade) || 1,
      unidade: item.unidade_medida || "UNIDADE",
      valor_unitario: parseFloat(item.valor_unitario_estimado) || 0,
      tipo_item: item.tipo_item || undefined,
      codigo_catalogo: item.codigo_catalogo || undefined,
      classe_catalogo: item.classe_catalogo || undefined,
      codigo_catmat: item.codigo_catmat || undefined,
      codigo_catser: item.codigo_catser || undefined,
      lote_id: item.lote_id || undefined,
      lote_numero: item.numero_lote || undefined,
      item_pca_id: item.item_pca_id || undefined,
      sem_pca: item.sem_pca || false,
      justificativa_sem_pca: item.justificativa_sem_pca || undefined,
      tipo_participacao: item.tipo_participacao || "AMPLA",
    }))
}

// ─── Página principal ──────────────────────────────────────────────
export default function NovoProcessoPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const processoId = searchParams.get("id")
  const stepParam = searchParams.get("step")
  // Pergunta inicial (processo novo): guiado aqui ou fase interna já feita fora
  const [modoGuiado, setModoGuiado] = useState(searchParams.get("modo") === "guiado")
  // Processo novo: só dados e itens (a criação termina na tela do processo)
  const [step, setStep] = useState(processoId ? stepParam || "dados" : stepParam === "itens" ? "itens" : "dados")
  const [completed, setCompleted] = useState<string[]>([])
  const [criando, setCriando] = useState(false)
  const [salvandoRascunho, setSalvandoRascunho] = useState(false)
  const [salvandoItens, setSalvandoItens] = useState(false)
  // O DFD da etapa 1 é pré-preenchido UMA vez (na criação) — depois quem manda é a tela do DFD
  const dfdPreenchido = useRef(false)

  const [dados, setDados] = useState<Record<string, string>>({})
  // Setores do órgão (área demandante = setor; o DFD da etapa 1 já nasce com ele)
  const [setores, setSetores] = useState<SetorDoOrgao[]>([])
  useEffect(() => {
    const orgaoId = getOrgaoId()
    if (!orgaoId) return
    authFetch(`${API_URL}/api/orgaos/${orgaoId}/setores`)
      .then(async (r) => (r.ok ? r.json() : []))
      .then((lista) => {
        const s: SetorDoOrgao[] = Array.isArray(lista) ? lista : []
        setSetores(s)
        // processo novo: já vem com o setor de quem está logado (editável)
        const eu = usuarioLogado()
        const meu = eu?.setor_id ? s.find((x) => x.id === eu.setor_id) : null
        if (meu && !processoId) setDados((p) => (p.setorId || p.area ? p : { ...p, setorId: meu.id, area: meu.nome }))
      })
      .catch(() => { /* sem setores: área em texto livre */ })
  }, [processoId])
  const [itens, setItens] = useState<ItemLicitacao[]>([])
  const [docs, setDocs] = useState<Record<string, Record<string, string>>>({
    dfd: {}, etp: {}, tr: {}, edital: {}, aviso: {}
  })
  const [dotacao, setDotacao] = useState<Record<string, string>>({})
  const [riscos, setRiscos] = useState<any[]>([])
  const [autorizacao, setAutorizacao] = useState("")
  const [parecer, setParecer] = useState("")
  /** Etapas marcadas "não se aplica" (contratação direta): etapa → justificativa */
  const [naoSeAplica, setNaoSeAplica] = useState<Record<string, string>>({})

  // Pré-seleção da modalidade pela URL (?modalidade=DISPENSA_ELETRONICA, LEILAO...).
  // Credenciamento tem cadastro próprio (hipótese, regra, vigência) — E7b.
  const modalidadeParam = searchParams.get("modalidade")
  useEffect(() => {
    if (processoId || !modalidadeParam) return
    if (modalidadeParam === "CREDENCIAMENTO") {
      router.replace("/orgao/credenciamentos")
      return
    }
    const rotulo = desmapearModalidade(modalidadeParam)
    if (!rotulo || !mapearModalidade(rotulo) || mapearModalidade(rotulo) !== modalidadeParam) return
    const criterios = CRITERIOS_POR_MODALIDADE[rotulo] || []
    setDados((p) => ({
      ...p,
      modalidade: rotulo,
      ...(rotulo === "Leilão" ? { categoria: "Alienação de Bens" } : {}),
      criterio: criterios[0] || "",
      modoDisputa: MODALIDADES_LICITACAO.includes(rotulo) ? "Aberto" : "",
    }))
  }, [processoId, modalidadeParam, router])

  const carregarItens = useCallback(async (id: string) => {
    const res = await authFetch(`${API_URL}/api/itens/licitacao/${id}`)
    if (!res.ok) return null
    const lista = itensDoBackend(await res.json())
    setItens(lista)
    return lista
  }, [])

  useEffect(() => {
    if (!processoId) return

    const aplicarTextoNasSecoes = (stepKey: string, texto?: string) => {
      if (!texto) return {}
      const secoes = TEMPLATES[stepKey]?.secoes || []
      const partes = texto.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
      return Object.fromEntries(secoes.map((secao, index) => [secao.id, partes[index] || ""]))
    }

    const aplicarDocumentoNasSecoes = (stepKey: string, documento?: any) => {
      // Documento marcado "não se aplica": nada a preencher nas seções
      if (documento?.dados_estruturados?.nao_se_aplica) return {}
      const estruturado = documento?.dados_estruturados
      const secoes = TEMPLATES[stepKey]?.secoes || []
      const temChavesDoFormulario = estruturado && secoes.some((secao) => typeof estruturado[secao.id] === "string")
      return temChavesDoFormulario ? estruturado : aplicarTextoNasSecoes(stepKey, documento?.descricao)
    }

    const carregarRascunho = async () => {
      try {
        const [licitacaoRes, documentosRes] = await Promise.all([
          authFetch(`${API_URL}/api/licitacoes/${processoId}`),
          authFetch(`${API_URL}/api/fase-interna/${processoId}/documentos`),
        ])

        if (licitacaoRes.ok) {
          const licitacao = await licitacaoRes.json()
          setDados((p) => ({
            ...p,
            objeto: licitacao.objeto || "",
            modalidade: desmapearModalidade(licitacao.modalidade),
            categoria: desmapearCategoria(licitacao.tipo_contratacao),
            criterio: desmapearCriterio(licitacao.criterio_julgamento),
            modoDisputa: desmapearModoDisputa(licitacao.modo_disputa),
            valor: licitacao.valor_total_estimado ? String(licitacao.valor_total_estimado) : "",
            fundamento: licitacao.fundamento_legal || "",
          }))
        }
        await carregarItens(processoId)

        if (documentosRes.ok) {
          const documentos = await documentosRes.json()
          const porTipo = Object.fromEntries(documentos.map((doc: any) => [doc.tipo, doc]))

          setDocs((prev) => ({
            ...prev,
            dfd: aplicarDocumentoNasSecoes("dfd", porTipo.DFD),
            etp: aplicarDocumentoNasSecoes("etp", porTipo.ETP),
            tr: aplicarDocumentoNasSecoes("tr", porTipo.TR),
            edital: aplicarDocumentoNasSecoes("edital", porTipo.ME),
            aviso: aplicarDocumentoNasSecoes("aviso", porTipo.AVISO),
          }))
          const naoAplica = (d: any): string | null =>
            d?.dados_estruturados?.nao_se_aplica ? d.dados_estruturados.justificativa_nao_se_aplica || d.descricao || "" : null
          setAutorizacao(porTipo.AA?.descricao || "")
          setParecer(naoAplica(porTipo.PJ) !== null ? "" : porTipo.PJ?.descricao || "")
          try {
            const r = porTipo.AR && naoAplica(porTipo.AR) === null ? JSON.parse(porTipo.AR.descricao || "[]") : []
            if (Array.isArray(r)) setRiscos(r)
          } catch { /* texto livre antigo */ }
          if (porTipo.DO?.dados_estruturados && naoAplica(porTipo.DO) === null) setDotacao(porTipo.DO.dados_estruturados)
          const marcados: Record<string, string> = {}
          for (const [etapa, { tipo }] of Object.entries(TIPO_DOCUMENTO_DA_ETAPA)) {
            const j = naoAplica(porTipo[tipo])
            if (j !== null) marcados[etapa] = j
          }
          setNaoSeAplica(marcados)
        }
      } catch (e) {
        console.error("Erro ao carregar rascunho:", e)
      }
    }

    // Só ao abrir o rascunho (troca de etapa não recarrega — não perde o que foi digitado)
    carregarRascunho()
  }, [processoId, carregarItens])

  useEffect(() => {
    if (!processoId) return
    const alvo = stepParam || "dfd"
    setStep(alvo)
    // Voltando ao assistente (ex.: da pesquisa de preços): etapas anteriores contam como vistas
    const idx = WIZARD_ETAPAS.findIndex((e) => e.id === alvo)
    if (idx > 0) setCompleted((prev) => Array.from(new Set([...prev, ...WIZARD_ETAPAS.slice(0, idx).map((e) => e.id)])))
  }, [processoId, stepParam])

  const itensProntos = itens.filter(itemPreenchido)
  const ctx = {
    ...dados,
    // Quantidades e valor vêm dos itens (e da pesquisa de preços, que preenche o valor)
    quantidade: itensProntos.length
      ? itensProntos.map((i) => `${i.quantidade} ${i.unidade} — ${i.descricao}`).join("; ")
      : dados.quantidade,
    valorItens: valorDosItens(itensProntos),
  }

  const isContratacaoDireta = MODALIDADES_CONTRATACAO_DIRETA.includes(dados.modalidade)
  const etapasOpcionais = isContratacaoDireta
    ? WIZARD_ETAPAS.map((e) => e.id).filter((id) => id !== "concluido" && !ETAPAS_OBRIGATORIAS_CONTRATACAO_DIRETA.includes(id))
    : []

  const buildWizardPayload = () => {
    const temTexto = (o: Record<string, string>) => Object.values(o || {}).some((v) => (v || "").trim())
    const juntar = (o: Record<string, string>) => Object.values(o || {}).filter((v) => (v || "").trim()).join("\n\n")
    const dotacaoPreenchida = Object.values(dotacao).some((v) => v && v !== "false")
    // Só vai o que tem conteúdo e não foi marcado "não se aplica" (não cria documento vazio)
    return {
      ...(temTexto(docs.dfd) ? { dfd: juntar(docs.dfd) } : {}),
      ...(temTexto(docs.etp) && !naoSeAplica.etp ? { etp: docs.etp, etp_necessidade: juntar(docs.etp) } : {}),
      ...(riscos.length && !naoSeAplica.riscos ? { riscos: JSON.stringify(riscos) } : {}),
      ...(temTexto(docs.tr) && !naoSeAplica.tr ? { tr: docs.tr, tr_requisitos: juntar(docs.tr) } : {}),
      ...(dotacaoPreenchida && !naoSeAplica.dotacao ? { dotacao: JSON.stringify(dotacao) } : {}),
      ...(autorizacao.trim() ? { autorizacao_autoridade: autorizacao } : {}),
      ...(temTexto(docs.edital) ? { edital_notas: juntar(docs.edital) } : {}),
      ...(temTexto(docs.aviso) ? { aviso_notas: juntar(docs.aviso) } : {}),
      ...(parecer.trim() && !naoSeAplica.juridico ? { juridico_obs: parecer } : {}),
    }
  }

  /**
   * Grava os itens do assistente pela API de itens (órgão dono — E1a):
   * existentes → PUT /itens/:id; novos → POST /itens/licitacao/:id/batch;
   * removidos no editor → DELETE /itens/:id. Recarrega do servidor (ids) para
   * a próxima gravação não duplicar.
   */
  const sincronizarItens = async (licitacaoId: string) => {
    const tipoPadrao = mapearCategoria(dados.categoria) === "COMPRA" || dados.modalidade === "Leilão" ? "MATERIAL" : "SERVICO"
    const prontos = itens.filter(itemPreenchido).map((i, idx) => ({ ...i, numero: idx + 1 }))
    const resAtuais = await authFetch(`${API_URL}/api/itens/licitacao/${licitacaoId}`)
    const atuais: any[] = resAtuais.ok ? await resAtuais.json() : []
    const ativo = (a: any) => String(a.status ?? "ATIVO") === "ATIVO"
    const idsMantidos = new Set(prontos.map((i) => i.id).filter(Boolean))
    const tipoDo = (i: ItemLicitacao) => i.tipo_item || (i.codigo_catser ? "SERVICO" : i.codigo_catmat ? "MATERIAL" : tipoPadrao)
    const corpo = (i: ItemLicitacao) => ({
      numero_item: i.numero,
      descricao_resumida: i.descricao.trim(),
      quantidade: Number(i.quantidade),
      unidade_medida: normalizarUnidade(i.unidade),
      valor_unitario_estimado: Number(i.valor_unitario) || 0,
      tipo_item: tipoDo(i),
      codigo_catalogo: i.codigo_catalogo || i.codigo_catmat || i.codigo_catser || undefined,
      classe_catalogo: i.classe_catalogo || undefined,
      codigo_catmat: i.codigo_catmat || undefined,
      codigo_catser: i.codigo_catser || undefined,
    })

    for (const a of atuais) {
      if (!idsMantidos.has(a.id) && ativo(a)) {
        const r = await authFetch(`${API_URL}/api/itens/${a.id}`, { method: "DELETE" })
        if (!r.ok) throw new Error(`Não foi possível remover o item ${a.numero_item}`)
      }
    }
    for (const i of prontos.filter((x) => x.id && atuais.some((a) => a.id === x.id && ativo(a)))) {
      const r = await authFetch(`${API_URL}/api/itens/${i.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpo(i)),
      })
      if (!r.ok) {
        const err = await r.json().catch(() => ({}))
        throw new Error(err.message || `Erro ao atualizar o item ${i.numero}`)
      }
    }
    const novos = prontos.filter((x) => !x.id || !atuais.some((a) => a.id === x.id))
    if (novos.length) {
      const r = await authFetch(`${API_URL}/api/itens/licitacao/${licitacaoId}/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(novos.map((i) => ({
          ...corpo(i),
          licitacao_id: licitacaoId,
          ...(i.item_pca_id ? { item_pca_id: i.item_pca_id } : { sem_pca: true, justificativa_sem_pca: i.justificativa_sem_pca || undefined }),
          tipo_participacao: i.tipo_participacao || undefined,
        }))),
      })
      if (!r.ok) {
        const err = await r.json().catch(() => ({}))
        throw new Error(err.message || "Erro ao gravar os itens")
      }
    }
    return (await carregarItens(licitacaoId)) ?? []
  }

  /**
   * Grava o processo (cria na primeira vez; depois atualiza) + campos da
   * modalidade especial + itens + peças do wizard. Um caminho só para "Salvar
   * rascunho", para os Itens e para a conclusão do assistente. Devolve o id.
   */
  const persistirProcesso = async (): Promise<string> => {
    if (!dados.objeto || !dados.modalidade || !dados.categoria) {
      throw new Error("Preencha os dados básicos primeiro (objeto, modalidade e categoria)")
    }
    const orgaoId = getOrgaoId()
    if (!orgaoId) throw new Error("Órgão não identificado. Faça login novamente.")

    let valorEstimado = valorDosItens(itens.filter(itemPreenchido))
    if (!(valorEstimado > 0) && dados.valor) valorEstimado = valorDigitado(dados.valor)

    const payloadLicitacao = {
      // Nº do processo administrativo: digitado (o órgão já tem um) ou, em branco, gerado pelo servidor
      ...(!processoId && dados.numero_processo?.trim() ? { numero_processo: dados.numero_processo.trim() } : {}),
      orgao_id: orgaoId,
      objeto: dados.objeto,
      modalidade: mapearModalidade(dados.modalidade),
      tipo_contratacao: mapearCategoria(dados.categoria),
      // Fundamento escolhido no assistente (vazio = o padrão da modalidade, gravado pelo servidor)
      ...(dados.fundamento ? { fundamento_legal: dados.fundamento } : {}),
      criterio_julgamento: mapearCriterio(dados.criterio || "Menor preço"),
      modo_disputa: mapearModoDisputa(dados.modoDisputa || "Aberto"),
      valor_total_estimado: valorEstimado > 0 ? Math.round(valorEstimado * 100) / 100 : undefined,
    }
    const res = await authFetch(
      processoId ? `${API_URL}/api/licitacoes/${processoId}` : `${API_URL}/api/licitacoes`,
      {
        method: processoId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadLicitacao),
      }
    )
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.message || err.errors?.[0]?.message || "Erro ao gravar o processo")
    }
    const licitacao = await res.json()
    const licitacaoId = processoId || licitacao.id
    // Leilão/concurso/diálogo (E7c): campos próprios — o que faltar vira pendência no cockpit
    const erroEspeciais = await salvarCamposModalidadeEspecial(licitacaoId, dados.modalidade, (dados as any).especiais)
    if (erroEspeciais) toast.warning(`Dados da modalidade pendentes: ${erroEspeciais}`)
    // Itens da contratação (sem eles não há publicação nem PNCP)
    if (itens.length > 0) await sincronizarItens(licitacaoId)
    const payloadDocs = buildWizardPayload()
    if (Object.keys(payloadDocs).length) {
      const wizardRes = await authFetch(`${API_URL}/api/fase-interna/${licitacaoId}/wizard`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadDocs),
      })
      if (!wizardRes.ok) {
        const err = await wizardRes.json().catch(() => ({}))
        throw new Error(err.message || "Erro ao salvar os documentos do processo")
      }
    }
    // Processo novo: o DFD da etapa 1 já nasce com o que o assistente sabe — unidade
    // requisitante (setor escolhido) e responsável (quem está criando). O objeto e os
    // itens o DFD lê do próprio processo. Falha aqui não impede a criação.
    if (!processoId && !dfdPreenchido.current) {
      const eu = usuarioLogado()
      const corpoDfd: Record<string, string> = {}
      if (dados.setorId) corpoDfd.unidade_requisitante_id = dados.setorId
      if (eu?.id) corpoDfd.responsavel_id = eu.id
      if (Object.keys(corpoDfd).length) {
        try {
          const r = await authFetch(`${API_URL}/api/fase-interna/${licitacaoId}/dfd`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(corpoDfd),
          })
          if (r.ok) dfdPreenchido.current = true
        } catch { /* o usuário completa na tela do DFD */ }
      }
    }
    return licitacaoId
  }

  const urlDoAssistente = (id: string, etapa: string) => `/orgao/fase-interna/processos/novo?id=${id}&step=${etapa}`
  /** Pesquisa de preços = módulo real (por item, agente, curadoria, documento PP). */
  const urlDaPesquisa = (id: string) => `/orgao/processos/${id}/fase-interna/pesquisa?assistente=1`

  const goToStep = async (nextStep: string) => {
    if (nextStep === "pesquisa") {
      // A pesquisa é outra tela: grava o rascunho (itens e peças já redigidas) antes de sair
      try {
        const id = await persistirProcesso()
        if (!processoId) window.dispatchEvent(new Event("processos-updated"))
        router.push(urlDaPesquisa(id))
      } catch (e: any) {
        toast.error(e.message || "Grave o processo antes da pesquisa de preços")
      }
      return
    }
    setStep(nextStep)
    if (processoId) {
      router.replace(urlDoAssistente(processoId, nextStep), { scroll: false })
    }
  }

  useEffect(() => {
    if (stepParam === "pesquisa" && processoId) {
      router.replace(`/orgao/processos/${processoId}/fase-interna/pesquisa?assistente=1`)
    }
  }, [processoId, router, stepParam])

  const advance = () => {
    setCompleted((prev) => prev.includes(step) ? prev : [...prev, step])
    const idx = WIZARD_ETAPAS.findIndex((e) => e.id === step)
    if (idx < WIZARD_ETAPAS.length - 1) goToStep(WIZARD_ETAPAS[idx + 1].id)
  }

  const back = () => {
    const idx = WIZARD_ETAPAS.findIndex((e) => e.id === step)
    if (idx > 0) goToStep(WIZARD_ETAPAS[idx - 1].id)
  }

  const jump = (id: string) => goToStep(id)

  /** Tela do processo (quadro "Fluxo da fase interna") — destino de toda criação. */
  const abrirProcessoCriado = (id: string) => {
    window.dispatchEvent(new Event("processos-updated"))
    avisarTarefasAtualizadas()
    toast.success("Processo criado. Continue pelas etapas no quadro \"Fluxo da fase interna\".")
    router.push(`/orgao/processos/${id}`)
  }

  /**
   * Itens: grava o processo e os itens. Processo NOVO → abre a tela do
   * processo (E7 da homologação). Rascunho antigo do assistente → segue no DFD.
   */
  const salvarItensEContinuar = async () => {
    setSalvandoItens(true)
    try {
      const id = await persistirProcesso()
      setCompleted((prev) => Array.from(new Set([...prev, "dados", "itens"])))
      if (!processoId) {
        abrirProcessoCriado(id)
      } else {
        toast.success("Itens salvos")
        goToStep("dfd")
      }
    } catch (e: any) {
      console.error(e)
      toast.error(e.message || "Erro ao salvar os itens")
    } finally {
      setSalvandoItens(false)
    }
  }

  const updateDoc = (docKey: string, secId: string, val: string) => {
    setDocs((prev) => ({ ...prev, [docKey]: { ...prev[docKey], [secId]: val } }))
  }

  const criarProcesso = async () => {
    setCriando(true)
    try {
      const licitacaoId = await persistirProcesso()
      window.dispatchEvent(new Event("processos-updated"))
      router.push(`/orgao/processos/${licitacaoId}`)
    } catch (e: any) {
      console.error(e)
      toast.error(e.message || "Erro ao gravar o processo")
    } finally {
      setCriando(false)
    }
  }

  const salvarRascunho = async () => {
    setSalvandoRascunho(true)
    try {
      const licitacaoId = await persistirProcesso()
      // Processo novo: salvar = criar → a tela do processo (itens e peças seguem por lá)
      if (!processoId) return abrirProcessoCriado(licitacaoId)
      toast.success("Rascunho salvo")
      router.push(urlDoAssistente(licitacaoId, step))
    } catch (e: any) {
      console.error(e)
      toast.error(e.message || "Erro ao salvar rascunho")
    } finally {
      setSalvandoRascunho(false)
    }
  }

  /** Item do PCA escolhido no DFD/ETP entra nos itens da contratação (se ainda não estiver). */
  const adicionarItemDoPca = (itemPca: any) => {
    if (!itemPca?.id || itens.some((i) => i.item_pca_id === itemPca.id)) return
    const qtd = Number(itemPca.quantidade_estimada) || 1
    const valorUnit = Number(itemPca.valor_unitario_estimado) || (Number(itemPca.valor_estimado) ? Number(itemPca.valor_estimado) / qtd : 0)
    const classificacao = itemPca.classificacao_catalogo
    setItens((prev) => [
      ...prev,
      {
        numero: prev.length + 1,
        descricao: itemPca.descricao_item_catalogo || itemPca.descricao_objeto || "",
        quantidade: qtd,
        unidade: normalizarUnidade(itemPca.unidade_medida),
        valor_unitario: Math.round(valorUnit * 100) / 100,
        tipo_item: classificacao === "SERVICO" ? "SERVICO" : classificacao === "MATERIAL" ? "MATERIAL" : undefined,
        codigo_catalogo: itemPca.codigo_item_catalogo || undefined,
        codigo_catmat: classificacao === "MATERIAL" ? itemPca.codigo_item_catalogo || undefined : undefined,
        codigo_catser: classificacao === "SERVICO" ? itemPca.codigo_item_catalogo || undefined : undefined,
        item_pca_id: itemPca.id,
        item_pca_descricao: itemPca.descricao_objeto,
      },
    ])
    toast.success("Item do PCA incluído nos itens da contratação — revise na etapa Itens e salve o rascunho")
  }

  const etapaAtual = WIZARD_ETAPAS.find((e) => e.id === step)
  const idxAtual = WIZARD_ETAPAS.findIndex((e) => e.id === step)

  /** Painel "não se aplica" das etapas facultativas (só na contratação direta). */
  const rodapeOpcional = (etapa: string) =>
    isContratacaoDireta ? (
      <PainelNaoSeAplica
        processoId={processoId}
        etapa={etapa}
        marcado={naoSeAplica[etapa]}
        onMarcado={(j) => setNaoSeAplica((p) => {
          const n = { ...p }
          if (j === null) delete n[etapa]
          else n[etapa] = j
          return n
        })}
        onPular={advance}
      />
    ) : undefined
  const opcional = (etapa: string) => etapasOpcionais.includes(etapa)
  const semTexto = (o: Record<string, string>) => !Object.values(o || {}).some((v) => (v || "").trim())

  let content: React.ReactNode
  if (step === "dados")       content = <StepDados dados={dados} setores={setores} onChange={(k, v) => setDados((p) => ({ ...p, [k]: v }))} onNext={advance} processoNovo={!processoId} />
  else if (step === "itens")  content = <StepItens itens={itens} setItens={setItens} modalidade={dados.modalidade} categoria={dados.categoria} fundamento={dados.fundamento}
    onNext={salvarItensEContinuar} onBack={back} salvando={salvandoItens} rotuloAvancar={processoId ? "Salvar e continuar" : "Salvar e abrir o processo"} />
  else if (step === "dfd")    content = <StepDocumento
    stepKey="dfd"
    secoes={docs.dfd}
    onChangeSec={(s, v) => updateDoc("dfd", s, v)}
    onNext={advance}
    onBack={back}
    ctx={ctx}
    customRenderers={{
      previsao: (val, onChange) => <PcaSelectorField value={val} onChange={onChange} onItemPca={adicionarItemDoPca} />,
    }}
  />
  else if (step === "etp")    content = <StepDocumento
    stepKey="etp"
    secoes={docs.etp}
    onChangeSec={(s, v) => updateDoc("etp", s, v)}
    onNext={advance}
    onBack={back}
    ctx={ctx}
    opcional={opcional("etp")}
    rodape={rodapeOpcional("etp")}
    customRenderers={{
      previsao_pca: (val, onChange) => <PcaSelectorField value={val} onChange={onChange} onItemPca={adicionarItemDoPca} />,
    }}
  />
  else if (step === "riscos") content = <StepRiscos riscos={riscos} setRiscos={setRiscos} onNext={advance} onBack={back} ctx={ctx} opcional={opcional("riscos")} rodape={rodapeOpcional("riscos")} />
  else if (step === "pesquisa") content = (
    <div className="flex-1 flex items-center justify-center p-8 text-sm text-gray-500">
      <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Abrindo a pesquisa de preços…
    </div>
  )
  else if (step === "tr")     content = <StepDocumento stepKey="tr" secoes={docs.tr} onChangeSec={(s, v) => updateDoc("tr", s, v)} onNext={advance} onBack={back} ctx={ctx} opcional={opcional("tr")} rodape={rodapeOpcional("tr")} />
  else if (step === "dotacao") content = <StepDotacao dotacao={dotacao} setDotacao={setDotacao} onNext={advance} onBack={back} opcional={opcional("dotacao")} rodape={rodapeOpcional("dotacao")} />
  else if (step === "autorizacao") content = <StepAutorizacao autorizacao={autorizacao} setAutorizacao={setAutorizacao} onNext={advance} onBack={back} ctx={ctx} />
  else if (step === "edital") content = isContratacaoDireta
    ? <StepDocumento stepKey="aviso" secoes={docs.aviso} onChangeSec={(s, v) => updateDoc("aviso", s, v)} onNext={advance} onBack={back} ctx={ctx} opcional
        rodape={<p className="mt-4 text-[11px] text-gray-500">Facultativo: sem este texto, o aviso de contratação direta é gerado dos dados do processo (objeto, itens e prazos) na divulgação.</p>} />
    : <StepDocumento stepKey="edital" secoes={docs.edital} onChangeSec={(s, v) => updateDoc("edital", s, v)} onNext={advance} onBack={back} ctx={ctx} />
  else if (step === "juridico") content = <StepJuridico parecer={parecer} setParecer={setParecer} onNext={advance} onBack={back} ctx={ctx} opcional={opcional("juridico")} rodape={rodapeOpcional("juridico")} />
  else content = <StepConcluido ctx={ctx} onCriar={criarProcesso} criando={criando}
    dispensados={[
      ...(naoSeAplica.etp || (isContratacaoDireta && semTexto(docs.etp)) ? ["ETP"] : []),
      ...(naoSeAplica.riscos || (isContratacaoDireta && riscos.length === 0) ? ["Mapa de Riscos"] : []),
      ...(naoSeAplica.tr || (isContratacaoDireta && semTexto(docs.tr)) ? ["Termo de Referência"] : []),
      ...(naoSeAplica.dotacao ? ["Dotação Orçamentária"] : []),
      ...(isContratacaoDireta && semTexto(docs.aviso) ? ["Aviso de Contratação Direta"] : []),
      ...(naoSeAplica.juridico || (isContratacaoDireta && !parecer.trim()) ? ["Parecer Jurídico"] : []),
    ]} />

  // Antes do passo 1: "Como a fase interna deste processo foi feita?" (toda
  // modalidade; destaque na dispensa). Guiado → este assistente; feita fora →
  // o fluxo curto de 3 passos (dados, itens, documentos).
  if (!processoId && !modoGuiado) {
    return (
      <EscolhaModoFaseInterna
        modalidade={modalidadeParam}
        onEscolher={(modo) => {
          lembrarEscolhaModo(modo)
          if (modo === "FORA") router.push(rotaFaseInternaFeitaFora({ modalidade: modalidadeParam }))
          else setModoGuiado(true)
        }}
      />
    )
  }

  return (
    <div className="h-full flex flex-col">
      {/* Breadcrumb */}
      <div className="flex items-center gap-1.5 text-xs text-gray-500 px-6 py-3 border-b border-gray-100 shrink-0">
        <Home className="w-3.5 h-3.5" />
        <ChevronRight className="w-3 h-3" />
        <Link href="/orgao/fase-interna" className="hover:text-[#1351b4]">Fase Interna</Link>
        <ChevronRight className="w-3 h-3" />
        <Link href="/orgao/processo?tipo=CONTRATACAO" className="hover:text-[#1351b4]">Processos</Link>
        <ChevronRight className="w-3 h-3" />
        <span className="text-[#1351b4] font-medium">Novo processo</span>
      </div>

      {/* Header da etapa */}
      {step !== "concluido" && (
        <div className="px-4 sm:px-6 py-2.5 border-b border-gray-100 bg-[#f6f9fd] shrink-0 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-x-3 gap-y-1 flex-wrap min-w-0">
            <span className="text-xs font-bold bg-[#1351b4] text-white px-2.5 py-1 rounded-full whitespace-nowrap">
              {processoId ? `Fase interna · ${idxAtual + 1} de ${WIZARD_ETAPAS.length - 1}` : `Novo processo · ${idxAtual + 1} de ${ETAPAS_CRIACAO.length - 1}`}
            </span>
            <span className="text-xs font-bold text-gray-800">{etapaAtual?.nome}</span>
            {etapaAtual?.art && <span className="text-xs text-gray-400">{etapaAtual.art}</span>}
            {opcional(step) && <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full">facultativa (art. 72)</span>}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={salvarRascunho}
            disabled={salvandoRascunho}
            className="text-[#1351b4] border-[#c5d4eb] hover:bg-[#f6f9fd]"
          >
            {salvandoRascunho ? (
              <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> Salvando...</>
            ) : processoId ? (
              <><Save className="w-3.5 h-3.5 mr-1.5" /> Salvar rascunho</>
            ) : (
              <><Save className="w-3.5 h-3.5 mr-1.5" /> Salvar e abrir o processo</>
            )}
          </Button>
        </div>
      )}

      {/* Corpo: sidebar + conteúdo */}
      <div className="flex flex-1 min-h-0 min-w-0">
        {step !== "concluido" && (
          processoId
            ? <WizardSidebar etapas={WIZARD_ETAPAS} current={step} completed={completed} onJump={jump} opcionais={etapasOpcionais} />
            : <WizardSidebar etapas={ETAPAS_CRIACAO} current={step} completed={completed} onJump={jump} rodape={<NotaDepoisDaCriacao />} />
        )}
        {content}
      </div>
    </div>
  )
}
