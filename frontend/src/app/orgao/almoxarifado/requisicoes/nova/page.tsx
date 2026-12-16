'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { 
  ArrowLeft, 
  ArrowRight,
  Check,
  Trash2, 
  Search,
  Loader2,
  Save,
  Send,
  Package,
  FileText,
  Building2,
  CheckCircle2,
  AlertCircle,
  LayoutGrid,
  List,
  RotateCcw,
  Calendar,
  DollarSign,
  Filter,
  Clock,
  Wallet,
  ChevronDown,
  AlertTriangle,
  Plus,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import AdicionarServicoPublicidadeModal from '@/components/contratos/AdicionarServicoPublicidadeModal';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ModuleGuard } from '@/components/ModuleGuard';
import { ModuloSistema } from '@/hooks/useModulosOrgao';
import { API_URL, authFetch } from '@/lib/api';
import {
  gerarSugestaoPedido,
  gerarSugestaoPedidoExata,
} from '@/lib/pedido-simulator';
import { cn } from '@/lib/utils';
import { toast } from "sonner"
import { confirmarAcao } from "@/components/DialogoGlobal"

// Chave para localStorage
const RASCUNHO_KEY = 'requisicao_rascunho';

// Medição já aprovada do contrato que esta OS pode regularizar
interface MedicaoAprovada {
  id: string;
  numero_medicao?: number | string;
  status?: string;
  periodo_inicio?: string;
  periodo_fim?: string;
  valor_medido?: number | string;
  nota_fiscal_numero?: string | null;
  requisicao_id?: string | null;
  itens?: MedicaoItemMedido[];
  itens_cronograma?: MedicaoItemMedido[];
}

// Item medido dentro de uma medição (itens de etapa vêm com item_cronograma_id nulo)
interface MedicaoItemMedido {
  item_cronograma_id?: string | null;
  quantidade_medida?: number | string | null;
  // itens de etapa (itens_medicao)
  etapa_id?: string | null;
  valor_medido?: number | string | null;
}

interface Contrato {
  id: string;
  numero_contrato: string;
  objeto: string;
  tipo: string;
  categoria: string;
  valor_inicial: number;
  valor_global: number;
  saldo_total_em_valor?: number;
  data_assinatura: string;
  data_vigencia_inicio: string;
  data_vigencia_fim: string;
  // Compat: campos antigos mapeados
  data_inicio?: string;
  data_fim?: string;
  status: string;
  fornecedor_razao_social?: string;
  fornecedor_cnpj?: string;
  fornecedor?: {
    razao_social: string;
    cpf_cnpj?: string;
  };
  ciclo_ativo?: {
    valor_global?: number;
    saldo_disponivel?: number;
    data_renovacao?: string;
  };
  total_itens?: number;
  modalidade_execucao?: string;
  arredondar_calculo?: boolean;
  exige_relacao_funcionarios?: boolean;
  lote_relacao_funcionarios?: number | null;
  tabela_referencia_id?: string | null;
  remuneracao_publicidade?: {
    desconto_tabela_pct?: number;
    honorario_producao_pct?: number;
    honorario_pesquisa_pct?: number;
    honorario_terceiros_pct?: number;
    honorario_reutilizacao_pct?: number;
    desconto_agencia_pct?: number;
  } | null;
}

const CATEGORIA_LABELS: Record<string, { label: string; cor: string }> = {
  COMPRAS: { label: 'Compras', cor: 'bg-blue-100 text-blue-800' },
  SERVICOS: { label: 'Serviços', cor: 'bg-purple-100 text-purple-800' },
  OBRAS: { label: 'Obras', cor: 'bg-orange-100 text-orange-800' },
  LOCACAO: { label: 'Locação', cor: 'bg-teal-100 text-teal-800' },
  OUTROS: { label: 'Outros', cor: 'bg-gray-100 text-gray-800' },
};

const MODELOS_JUSTIFICATIVA_REQUISICAO = [
  {
    titulo: 'Reposição de estoque',
    texto: 'Solicita-se o fornecimento dos itens selecionados para recomposição do estoque do setor, garantindo a continuidade das atividades administrativas e evitando interrupção no atendimento das demandas rotineiras.',
  },
  {
    titulo: 'Demanda do setor',
    texto: 'Os itens solicitados são necessários para atender demanda operacional do setor solicitante, com uso previsto no local informado e consumo compatível com as atividades desempenhadas.',
  },
  {
    titulo: 'Higiene e funcionamento',
    texto: 'A requisição visa manter as condições adequadas de funcionamento, higiene e organização das dependências, prevenindo desabastecimento e prejuízo às rotinas internas.',
  },
];

const MODELOS_JUSTIFICATIVA_OS = [
  {
    titulo: 'Execução contratual',
    texto: 'Solicita-se a emissão da Ordem de Serviço para autorizar a execução do objeto contratado, conforme condições, prazos e quantitativos previstos no contrato e no cronograma vigente.',
  },
  {
    titulo: 'Continuidade do serviço',
    texto: 'A emissão da Ordem de Serviço é necessária para atender demanda do setor solicitante, garantindo a continuidade do serviço público e o cumprimento das obrigações pactuadas.',
  },
  {
    titulo: 'Início de etapa',
    texto: 'A Ordem de Serviço visa autorizar o início da etapa ou atividade prevista, possibilitando acompanhamento fiscal, medição e controle da execução contratual.',
  },
];

const MODELOS_JUSTIFICATIVA_OBRA = [
  {
    titulo: 'Autorização de início',
    texto: 'Solicita-se a emissão da Ordem de Serviço para início da execução, conforme projeto, termo de referência e contrato, permitindo o acompanhamento da fiscalização desde o início dos serviços.',
  },
  {
    titulo: 'Necessidade técnica',
    texto: 'A autorização é necessária para atendimento de necessidade técnica previamente identificada, assegurando a execução organizada dos serviços e o cumprimento do cronograma contratado.',
  },
  {
    titulo: 'Continuidade da obra',
    texto: 'A Ordem de Serviço visa garantir a continuidade da execução da obra ou serviço de engenharia, com controle formal dos prazos, etapas e responsabilidades contratuais.',
  },
];

interface ItemContrato {
  id: string;
  numero_item: number;
  descricao: string;
  unidade_medida: string;
  valor_unitario: number;
  quantidade_contratada: number;
  quantidade_empenhada: number;
  quantidade_entregue: number;
  saldo_disponivel: number;
  /** Pago por medição: o saldo está no cronograma, não vale para requisição */
  pagamento_por_medicao?: boolean;
}

interface ItemRequisicao {
  item_contrato_id: string;
  numero_item: number;
  descricao: string;
  unidade_medida: string;
  quantidade_solicitada: number;
  valor_unitario: number;
  valor_total: number;
  saldo_disponivel: number;
}

/** Item do cronograma (medição por itens) - usado em contratos MEDICAO/SERVICOS */
interface ItemCronograma {
  id: string;
  numero_item: number;
  descricao: string;
  unidade_medida: string;
  quantidade: number;
  valor_unitario: number;
  quantidade_meses?: number | null;
  valor_mensal?: number;
  valor_total: number;
  quantidade_medida: number;
  lote_numero?: number | null;
  lote_descricao?: string | null;
  observacoes?: string;
}

interface ComprometimentoOSDetalhe {
  requisicao_id: string;
  numero: string;
  status: string;
  quantidade: number;
}

interface Setor {
  id: string;
  codigo: string;
  nome: string;
}

interface EmpenhoFator {
  numero_liquidacao: string;
  numero_empenho: string;
  data: string;
  fase: string;
  fase_tipo: 'EMPENHO' | 'LIQUIDACAO' | 'PAGAMENTO' | 'OUTRO';
  credor: string;
  cnpj: string;
  valor: number;
  valor_formatado: string;
  bem_servico: string;
  numero_contrato: string;
  numero_processo: string;
  modalidade: string;
  elemento_despesa: string;
}

interface EmpenhoComposto {
  numero_empenho: string;
  empenho: EmpenhoFator | null;
  acrescimos: EmpenhoFator[];
  anulacoes: EmpenhoFator[];
  liquidacoes: EmpenhoFator[];
  pagamentos: EmpenhoFator[];
  total_empenhado_bruto: number;
  total_acrescimos: number;
  total_anulado: number;
  total_empenhado_liquido: number;
  total_liquidado: number;
  total_pago: number;
  saldo_a_liquidar: number;
  saldo_a_pagar: number;
  comprometido?: number;
  saldo_virtual?: number;
  ano_exercicio?: number;
}

interface RascunhoRequisicao {
  etapa: number;
  contratoId: string | null;
  itensRequisicao: ItemRequisicao[];
  tipo: string;
  setorSolicitante: string;
  codigoSetor: string;
  localEntrega: string;
  justificativa: string;
  prioridade: string;
  dataNecessidade: string;
  observacoes: string;
  savedAt: string;
}

// Componente de Progresso das Etapas
function StepProgress({ currentStep, steps }: { currentStep: number; steps: string[] }) {
  return (
    <div className="flex items-center justify-center mb-8">
      {steps.map((step, index) => (
        <div key={index} className="flex items-center">
          <div className="flex flex-col items-center gap-1">
            <div className={cn(
              'flex items-center justify-center w-9 h-9 rounded-full font-semibold text-sm transition-all',
              index < currentStep
                ? 'bg-green-500 text-white shadow-sm'
                : index === currentStep
                  ? 'bg-blue-600 text-white ring-4 ring-blue-200 shadow-md'
                  : 'bg-muted text-muted-foreground',
            )}>
              {index < currentStep ? <Check className="h-4 w-4" /> : index + 1}
            </div>
            <span className={cn(
              'text-[10px] font-medium hidden sm:block whitespace-nowrap',
              index === currentStep ? 'text-blue-600' : 'text-muted-foreground',
            )}>
              {step}
            </span>
          </div>
          {index < steps.length - 1 && (
            <div className={cn(
              'h-0.5 w-12 sm:w-16 mx-2 rounded-full mb-4',
              index < currentStep ? 'bg-green-500' : 'bg-border',
            )} />
          )}
        </div>
      ))}
    </div>
  );
}

// Componente de Input de Quantidade melhorado
function QuantidadeInput({
  value,
  max,
  onChange,
  disabled = false,
  allowZero = false,
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  allowZero?: boolean;
}) {
  const [inputValue, setInputValue] = useState(String(value));

  useEffect(() => {
    setInputValue(String(value));
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    // Permite campo vazio, ponto ou vírgula decimal
    if (val === '' || /^\d*([\.,]\d*)?$/.test(val)) {
      setInputValue(val);
    }
  };

  const handleBlur = () => {
    const valorNormalizado = inputValue.replace(',', '.');
    let numValue = parseFloat(valorNormalizado) || 0;
    // Garante mínimo (0 se allowZero, senão 0.01) e máximo = saldo
    numValue = Math.max(allowZero ? 0 : 0.01, Math.min(numValue, max));
    setInputValue(String(numValue));
    onChange(numValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleBlur();
    }
  };

  return (
    <Input
      type="text"
      inputMode="decimal"
      value={inputValue}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      disabled={disabled}
      className="w-24 text-center"
    />
  );
}

// Input inteiro de meses para OS Parcial
function MesesInput({
  value,
  maxMeses,
  onChange,
  disabled = false,
}: {
  value?: number;
  maxMeses: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const [inputValue, setInputValue] = useState(value != null ? String(value) : '');

  useEffect(() => {
    setInputValue(value != null ? String(value) : '');
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val === '' || /^\d+$/.test(val)) setInputValue(val);
  };

  const handleBlur = () => {
    const n = parseInt(inputValue) || 0;
    const clamped = Math.max(0, Math.min(n, maxMeses));
    setInputValue(clamped === 0 ? '' : String(clamped));
    onChange(clamped);
  };

  return (
    <Input
      type="text"
      inputMode="numeric"
      value={inputValue}
      placeholder="0"
      onChange={handleChange}
      onBlur={handleBlur}
      disabled={disabled}
      className="w-16 text-center"
    />
  );
}

// Input de valor monetário para etapas (min=0, aceita decimais)
function ValorInput({
  value,
  max,
  onChange,
  disabled = false,
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const [inputValue, setInputValue] = useState(
    value > 0 ? value.toFixed(2) : '',
  );
  useEffect(() => {
    setInputValue(value > 0 ? value.toFixed(2) : '');
  }, [value]);
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val === '' || /^\d*([.,]\d*)?$/.test(val)) setInputValue(val);
  };
  const handleBlur = () => {
    let numValue = parseFloat(inputValue.replace(',', '.')) || 0;
    numValue = Math.max(0, Math.min(numValue, max));
    setInputValue(numValue > 0 ? numValue.toFixed(2) : '');
    onChange(numValue);
  };
  return (
    <Input
      type="text"
      inputMode="decimal"
      value={inputValue}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={(e) => e.key === 'Enter' && handleBlur()}
      disabled={disabled}
      className="w-28 text-right"
    />
  );
}

function NovaRequisicaoForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const contratoIdUrl = searchParams.get('contrato');
  const tipoUrl = searchParams.get('tipo');
  const editarId = searchParams.get('editar');
  
  // Dados da OS carregada para edição (itens/etapas aplicados após cronograma carregar)
  const [requisicaoEdicao, setRequisicaoEdicao] = useState<{
    modo_os?: string | null;
    itensOS?: Array<{ item_cronograma_id: string; quantidade_solicitada: number }>;
    etapasOS?: Array<{ etapa_id: string; valor_solicitado?: number; percentual_solicitado?: number }>;
  } | null>(null);
  
  // Etapa atual (0 = Contrato, 1 = Itens, 2 = Dados, 3 = Resumo)
  const [etapa, setEtapa] = useState(0);
  const [loading, setLoading] = useState(true);
  const [salvando, setSalvando] = useState(false);
  
  // Modal de recuperação de rascunho
  const [showRecuperarRascunho, setShowRecuperarRascunho] = useState(false);
  const [rascunhoSalvo, setRascunhoSalvo] = useState<RascunhoRequisicao | null>(null);
  
  // Visualização de contratos (cards ou lista)
  const [visualizacaoContratos, setVisualizacaoContratos] = useState<'cards' | 'lista'>('cards');
  
  // Etapa 1: Contrato
  const [contratos, setContratos] = useState<Contrato[]>([]);
  const [contratoSelecionado, setContratoSelecionado] = useState<Contrato | null>(null);
  const [buscaContrato, setBuscaContrato] = useState('');
  const [filtroCategoria, setFiltroCategoria] = useState<string>('TODOS');
  
  // Etapa 2: Itens
  const [itensContrato, setItensContrato] = useState<ItemContrato[]>([]);
  const [itensRequisicao, setItensRequisicao] = useState<ItemRequisicao[]>([]);
  const [carregandoItens, setCarregandoItens] = useState(false);
  const [buscaItem, setBuscaItem] = useState('');
  
  // Setores (para select)
  const [orgaoId, setOrgaoId] = useState<string | null>(null);
  const [setores, setSetores] = useState<Setor[]>([]);
  const [setorId, setSetorId] = useState<string>('OUTRO'); // 'OUTRO' = digitação manual

  // Etapa 3: Dados da Requisição
  const [tipo, setTipo] = useState('MATERIAL');
  const [setorSolicitante, setSetorSolicitante] = useState('');
  // Secretaria do pedido neste contrato (conferida antes de salvar)
  const [situacaoSecretaria, setSituacaoSecretaria] = useState<{ exige: boolean; contrato: string | null; secretaria: { id: string; nome: string } | null; pode_escolher: boolean; secretarias: Array<{ id: string; nome: string }>; problema: string | null; mensagem: string | null } | null>(null);
  // Escolhida por quem pode pedir por qualquer secretaria; vazio = a do setor
  const [secretariaEscolhida, setSecretariaEscolhida] = useState('');
  const [codigoSetor, setCodigoSetor] = useState('');
  const [localEntrega, setLocalEntrega] = useState('');
  const [justificativa, setJustificativa] = useState('');
  const [prioridade, setPrioridade] = useState('NORMAL');
  const [dataNecessidade, setDataNecessidade] = useState('');
  const [observacoes, setObservacoes] = useState('');

  // Campos específicos de OS
  const [descricaoOS, setDescricaoOS] = useState('');
  const [localExecucao, setLocalExecucao] = useState('');
  const [dataInicioPrevista, setDataInicioPrevista] = useState('');
  const [dataFimPrevista, setDataFimPrevista] = useState('');
  const [prazoExecucaoDias, setPrazoExecucaoDias] = useState('');
  const [responsavelTecnico, setResponsavelTecnico] = useState('');
  const [fiscalNome, setFiscalNome] = useState('');

  // Empenho vinculado à OS (Portal Fator Transparência) — múltiplos
  const [empenhosSelecionados, setEmpenhosSelecionados] = useState<Set<string>>(new Set());
  const [empenhosOS, setEmpenhosOS] = useState<EmpenhoFator[]>([]);
  const [empenhosCompostos, setEmpenhosCompostos] = useState<EmpenhoComposto[]>([]);
  const [loadingEmpenhosOS, setLoadingEmpenhosOS] = useState(false);
  const [mensagemSugestaoRestos, setMensagemSugestaoRestos] = useState<string | null>(null);

  // Confirmação de empenho ao salvar/enviar
  const [confirmacaoEmpenho, setConfirmacaoEmpenho] = useState<{
    aberto: boolean;
    mensagens: string[];
    enviarParaAutorizacao: boolean;
  }>({ aberto: false, mensagens: [], enviarParaAutorizacao: false });
  const pularVerificacaoEmpenho = useRef(false);

  // OS com ItemCronograma (medição por itens): Ordem Global vs OS Parcial
  const [itensCronograma, setItensCronograma] = useState<ItemCronograma[]>([]);
  // Quantidade já comprometida por item (OS parciais ativas) — para o saldo exibido bater com a validação
  const [comprometidoMap, setComprometidoMap] = useState<Record<string, number>>({});
  const [comprometidoDetalhes, setComprometidoDetalhes] = useState<
    Record<string, ComprometimentoOSDetalhe[]>
  >({});
  const [alertaConciliacaoItens, setAlertaConciliacaoItens] = useState<{
    valor_global: number;
    total_itens: number;
    diferenca: number;
    possui_itens: boolean;
    termos_pendentes: Array<{ id: string; numero_termo: string }>;
  } | null>(null);
  const [etapasOS, setEtapasOS] = useState<any[]>([]);
  const [carregandoCronograma, setCarregandoCronograma] = useState(false);
  const [modoOS, setModoOS] = useState<'ORDEM_GLOBAL' | 'ORDEM_DEMANDA' | null>(null);
  const [itensOSDemanda, setItensOSDemanda] = useState<{ item_cronograma_id: string; quantidade_solicitada: number; meses_solicitados?: number }[]>([]);
  const [etapasOSDemanda, setEtapasOSDemanda] = useState<{ etapa_id: string; percentual_solicitado?: number; valor_solicitado?: number }[]>([]);
  // Regularização: OS emitida depois de uma medição já aprovada (o saldo consumido volta para esta OS)
  const [medicoesAprovadas, setMedicoesAprovadas] = useState<MedicaoAprovada[]>([]);
  const [regularizarMedicao, setRegularizarMedicao] = useState(false);
  const [medicaoRegularizadaId, setMedicaoRegularizadaId] = useState<string>('');
  // Contrato por etapas: a OS pode regularizar mais de uma medição (006/2026)
  const [medicoesRegularizadasIds, setMedicoesRegularizadasIds] = useState<string[]>([]);
  // Publicidade (Lei 12.232): modal para gerar linhas SINAPRO/terceiros/mídia como itens do contrato
  const [modalPublicidade, setModalPublicidade] = useState(false);

  // Ref para controlar auto-save
  const autoSaveTimeout = useRef<NodeJS.Timeout | null>(null);
  const [ultimoSalvamento, setUltimoSalvamento] = useState<Date | null>(null);

  const isOS = tipo === 'ORDEM_SERVICO';
  const usarItensCronograma = isOS && itensCronograma.length > 0;
  const usarEtapasCronograma = isOS && etapasOS.length > 0 && itensCronograma.length === 0;
  const itemControladoPorFuncionarios = (item: ItemCronograma) =>
    Boolean(contratoSelecionado?.exige_relacao_funcionarios) &&
    (contratoSelecionado?.lote_relacao_funcionarios == null ||
      Number(item.lote_numero) === Number(contratoSelecionado.lote_relacao_funcionarios));
  const temItensControladosPorFuncionarios = itensCronograma.some(
    itemControladoPorFuncionarios,
  );

  useEffect(() => {
    if (!contratoSelecionado?.id) {
      setAlertaConciliacaoItens(null);
      return;
    }
    authFetch(`${API_URL}/api/contratos/${contratoSelecionado.id}/conciliacao-itens`)
      .then(async res => setAlertaConciliacaoItens(res.ok ? await res.json() : null))
      .catch(() => setAlertaConciliacaoItens(null));
  }, [contratoSelecionado?.id]);
  const STEPS = isOS ? ['Contrato', 'Dados da OS', 'Resumo'] : ['Contrato', 'Itens', 'Dados', 'Resumo'];
  const anoAtual = new Date().getFullYear();

  const restosAPagarComSaldo = useMemo(
    () =>
      empenhosCompostos.filter((comp) => {
        const saldoDisponivel = Number(comp.saldo_virtual ?? comp.saldo_a_liquidar ?? 0);
        return Number(comp.ano_exercicio) > 0 && Number(comp.ano_exercicio) < anoAtual && saldoDisponivel > 0.01;
      }),
    [anoAtual, empenhosCompostos],
  );

  const saldoRestosAPagar = useMemo(
    () =>
      restosAPagarComSaldo.reduce(
        (total, comp) => total + Number(comp.saldo_virtual ?? comp.saldo_a_liquidar ?? 0),
        0,
      ),
    [restosAPagarComSaldo],
  );

  const valorTotalItensDisponiveis = useMemo(
    () =>
      itensContrato.reduce(
        (total, item) => total + Number(item.saldo_disponivel || 0) * Number(item.valor_unitario || 0),
        0,
      ),
    [itensContrato],
  );

  const alvoSugestaoRestos = Math.min(saldoRestosAPagar, valorTotalItensDisponiveis);

  useEffect(() => {
    if (restosAPagarComSaldo.length === 0) {
      setMensagemSugestaoRestos(null);
    }
  }, [restosAPagarComSaldo.length]);

  // Contrato controlado por secretaria: confere já na escolha do contrato e do setor
  const contratoIdSecretaria = contratoSelecionado?.id;
  useEffect(() => {
    if (!contratoIdSecretaria) { setSituacaoSecretaria(null); return; }
    let vivo = true;
    const t = setTimeout(() => {
      const q = new URLSearchParams({ contrato_id: contratoIdSecretaria });
      if (codigoSetor) q.set('codigo_setor', codigoSetor);
      if (setorSolicitante) q.set('setor', setorSolicitante);
      if (secretariaEscolhida) q.set('unidade_id', secretariaEscolhida);
      authFetch(`${API_URL}/api/almoxarifado/requisicoes/secretaria-do-pedido?${q}`)
        .then(async (r) => { if (vivo) setSituacaoSecretaria(r.ok ? await r.json() : null); })
        .catch(() => { if (vivo) setSituacaoSecretaria(null); });
    }, 300);
    return () => { vivo = false; clearTimeout(t); };
  }, [contratoIdSecretaria, codigoSetor, setorSolicitante, secretariaEscolhida]);

  // Trocou de contrato: a escolha anterior pode não valer para o novo
  const contratoAnteriorSecretaria = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (contratoAnteriorSecretaria.current && contratoAnteriorSecretaria.current !== contratoIdSecretaria) setSecretariaEscolhida('');
    contratoAnteriorSecretaria.current = contratoIdSecretaria;
  }, [contratoIdSecretaria]);

  // Sem setor escolhido ainda, a falta de secretaria é só um lembrete; com setor, impede de seguir
  const secretariaImpede = !!situacaoSecretaria?.problema && (situacaoSecretaria.problema !== 'SEM_SECRETARIA' || !!setorSolicitante.trim());

  const renderAvisoSecretaria = () => {
    const sit = situacaoSecretaria;
    if (!sit?.exige) return null;
    const escolher = sit.pode_escolher && sit.secretarias.length > 0;
    return (
      <div className="space-y-3">
        {sit.problema && (
          <div className={`flex items-start gap-2 rounded-md border p-3 text-sm ${secretariaImpede ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{sit.mensagem}</span>
          </div>
        )}
        {escolher ? (
          <div>
            <Label>Secretaria do pedido *</Label>
            <Select value={secretariaEscolhida || sit.secretaria?.id || ''} onValueChange={setSecretariaEscolhida}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Selecione a secretaria" />
              </SelectTrigger>
              <SelectContent>
                {sit.secretarias.map((u) => (
                  <SelectItem key={u.id} value={u.id}>{u.nome}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1 text-xs text-gray-500">O contrato {sit.contrato} é controlado por secretaria: o pedido desconta do saldo da secretaria escolhida.</p>
          </div>
        ) : (
          !sit.problema && (
            <p className="text-sm text-gray-600">
              Este pedido será da secretaria <strong>{sit.secretaria?.nome}</strong>.
            </p>
          )
        )}
      </div>
    );
  };

  const handleSetorChange = (value: string) => {
    setSetorId(value);
    if (value === 'OUTRO') {
      // Mantém valores atuais ou limpa
      if (!setorSolicitante && !codigoSetor) {
        setSetorSolicitante('');
        setCodigoSetor('');
      }
    } else {
      const s = setores.find((x) => x.id === value);
      if (s) {
        setSetorSolicitante(s.nome);
        setCodigoSetor(s.codigo);
      }
    }
  };

  const renderSetorFields = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {situacaoSecretaria?.exige && <div className="md:col-span-2">{renderAvisoSecretaria()}</div>}
      {setores.length > 0 ? (
        <>
          <div className="md:col-span-2">
            <Label>Setor Solicitante *</Label>
            <Select value={setorId} onValueChange={handleSetorChange}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Selecione o setor" />
              </SelectTrigger>
              <SelectContent>
                {setores.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.codigo} — {s.nome}
                  </SelectItem>
                ))}
                <SelectItem value="OUTRO">Outro (digitar manualmente)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {setorId === 'OUTRO' && (
            <>
              <div>
                <Label>Nome do Setor *</Label>
                <Input
                  value={setorSolicitante}
                  onChange={(e) => setSetorSolicitante(e.target.value)}
                  placeholder="Ex: Departamento de Compras"
                />
              </div>
              <div>
                <Label>Código do Setor</Label>
                <Input
                  value={codigoSetor}
                  onChange={(e) => setCodigoSetor(e.target.value)}
                  placeholder="Ex: DCOMP-001"
                />
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <div>
            <Label>Setor Solicitante *</Label>
            <Input
              value={setorSolicitante}
              onChange={(e) => setSetorSolicitante(e.target.value)}
              placeholder="Ex: Departamento de Compras"
            />
          </div>
          <div>
            <Label>Código do Setor</Label>
            <Input
              value={codigoSetor}
              onChange={(e) => setCodigoSetor(e.target.value)}
              placeholder="Ex: DCOMP-001"
            />
          </div>
        </>
      )}
    </div>
  );

  const aplicarModeloJustificativa = (texto: string) => {
    setJustificativa((atual) => {
      const atualLimpo = atual.trim();
      if (!atualLimpo) return texto;
      if (atualLimpo === texto) return atual;
      return `${atualLimpo}\n\n${texto}`;
    });
  };

  const renderJustificativaField = ({
    placeholder,
    rows = 3,
    modelos = MODELOS_JUSTIFICATIVA_REQUISICAO,
  }: {
    placeholder: string;
    rows?: number;
    modelos?: Array<{ titulo: string; texto: string }>;
  }) => (
    <div className="space-y-2">
      <Label>Justificativa *</Label>
      <Textarea
        value={justificativa}
        onChange={(e) => setJustificativa(e.target.value)}
        placeholder={placeholder}
        rows={rows}
      />
      <div className="rounded-md border border-dashed border-slate-200 bg-slate-50/70 p-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-600">
          <FileText className="h-3.5 w-3.5" />
          Exemplos de justificativa
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {modelos.map((modelo) => (
            <Button
              key={modelo.titulo}
              type="button"
              variant="outline"
              size="sm"
              className="h-auto min-h-10 items-start justify-start whitespace-normal text-left leading-snug"
              onClick={() => aplicarModeloJustificativa(modelo.texto)}
              title="Inserir exemplo"
            >
              <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words">{modelo.titulo}</span>
            </Button>
          ))}
        </div>
      </div>
    </div>
  );

  // =========================================================================
  // AUTO-SAVE LOCAL
  // =========================================================================

  const salvarRascunhoLocal = useCallback(() => {
    // Só salva se tiver itens selecionados OU dados preenchidos
    // Não salva apenas por selecionar contrato (é muito rápido refazer)
    const temItens = itensRequisicao.length > 0;
    const temDados = setorSolicitante.trim() || justificativa.trim();
    
    if (!temItens && !temDados) {
      return; // Não salva se só selecionou contrato
    }

    const rascunho: RascunhoRequisicao = {
      etapa,
      contratoId: contratoSelecionado?.id || null,
      itensRequisicao,
      tipo,
      setorSolicitante,
      codigoSetor,
      localEntrega,
      justificativa,
      prioridade,
      dataNecessidade,
      observacoes,
      savedAt: new Date().toISOString(),
    };

    localStorage.setItem(RASCUNHO_KEY, JSON.stringify(rascunho));
    setUltimoSalvamento(new Date());
  }, [etapa, contratoSelecionado, itensRequisicao, tipo, setorSolicitante, codigoSetor, localEntrega, justificativa, prioridade, dataNecessidade, observacoes]);

  const limparRascunhoLocal = () => {
    localStorage.removeItem(RASCUNHO_KEY);
    setUltimoSalvamento(null);
  };

  const carregarRascunhoLocal = (): RascunhoRequisicao | null => {
    const saved = localStorage.getItem(RASCUNHO_KEY);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return null;
      }
    }
    return null;
  };

  const aplicarRascunho = (rascunho: RascunhoRequisicao) => {
    setEtapa(rascunho.etapa);
    setItensRequisicao(rascunho.itensRequisicao);
    setTipo(rascunho.tipo);
    setSetorSolicitante(rascunho.setorSolicitante);
    setCodigoSetor(rascunho.codigoSetor);
    setLocalEntrega(rascunho.localEntrega);
    setJustificativa(rascunho.justificativa);
    setPrioridade(rascunho.prioridade);
    setDataNecessidade(rascunho.dataNecessidade);
    setObservacoes(rascunho.observacoes);
    setShowRecuperarRascunho(false);
  };

  // Auto-save com debounce
  useEffect(() => {
    if (autoSaveTimeout.current) {
      clearTimeout(autoSaveTimeout.current);
    }

    autoSaveTimeout.current = setTimeout(() => {
      salvarRascunhoLocal();
    }, 2000); // Salva após 2 segundos de inatividade

    return () => {
      if (autoSaveTimeout.current) {
        clearTimeout(autoSaveTimeout.current);
      }
    };
  }, [salvarRascunhoLocal]);

  // Verificar rascunho ao carregar (não mostrar se estiver editando)
  useEffect(() => {
    const rascunho = carregarRascunhoLocal();
    if (rascunho && !contratoIdUrl && !editarId) {
      setRascunhoSalvo(rascunho);
      setShowRecuperarRascunho(true);
    }
  }, [contratoIdUrl, editarId]);

  // =========================================================================
  // CARREGAR DADOS
  // =========================================================================

  useEffect(() => {
    carregarContratos();
  }, []);

  // Carregar orgao e setores
  useEffect(() => {
    const init = async () => {
      const orgaoStr = localStorage.getItem('orgao');
      const usuarioStr = localStorage.getItem('usuario');
      let id: string | null = null;
      if (orgaoStr) {
        const orgao = JSON.parse(orgaoStr);
        id = orgao?.id || null;
      } else if (usuarioStr) {
        const usuario = JSON.parse(usuarioStr);
        id = usuario?.orgao_id || null;
      }
      if (!id) {
        const res = await authFetch(`${API_URL}/api/orgaos/me`);
        if (res.ok) {
          const orgao = await res.json();
          id = orgao?.id || null;
        }
      }
      setOrgaoId(id);
      if (id) {
        const res = await authFetch(`${API_URL}/api/orgaos/${id}/setores`);
        if (res.ok) setSetores(await res.json());
      }
    };
    init();
  }, []);

  // Sincronizar setorId quando setorSolicitante/codigoSetor mudam (rascunho, edição)
  useEffect(() => {
    if (setores.length === 0) return;
    const match = setores.find(
      (s) => s.codigo === codigoSetor || (s.nome === setorSolicitante && setorSolicitante)
    );
    if (match && (setorSolicitante || codigoSetor)) {
      setSetorId(match.id);
    } else if (setorSolicitante || codigoSetor) {
      setSetorId('OUTRO');
    }
  }, [setores, setorSolicitante, codigoSetor]);

  // Carregar OS para edição (rascunho)
  useEffect(() => {
    if (!editarId || contratos.length === 0) return;
    setLoading(true);
    const carregarParaEdicao = async () => {
      try {
        const res = await authFetch(`${API_URL}/api/almoxarifado/requisicoes/${editarId}`);
        if (!res.ok) {
          toast('Requisição não encontrada ou sem permissão.');
          router.push('/orgao/almoxarifado/requisicoes');
          return;
        }
        const req = await res.json();
        if (req.status !== 'RASCUNHO' || req.tipo !== 'ORDEM_SERVICO') {
          toast('Apenas OS em rascunho podem ser editadas.');
          router.push('/orgao/almoxarifado/requisicoes');
          return;
        }
        const contrato = req.contrato;
        if (!contrato) {
          toast('Contrato da OS não encontrado.');
          router.push('/orgao/almoxarifado/requisicoes');
          return;
        }
        setContratoSelecionado(contrato);
        setTipo('ORDEM_SERVICO');
        setSetorSolicitante(req.setor_solicitante || '');
        setCodigoSetor(req.codigo_setor || '');
        setSecretariaEscolhida(req.unidade_id || '');
        setLocalEntrega(req.local_entrega || '');
        setJustificativa(req.justificativa || '');
        setPrioridade(req.prioridade || 'NORMAL');
        setDataNecessidade(req.data_necessidade ? req.data_necessidade.split('T')[0] : '');
        setObservacoes(req.observacoes || '');
        setDescricaoOS(req.descricao_os || '');
        setLocalExecucao(req.local_execucao || '');
        setDataInicioPrevista(req.data_inicio_prevista ? req.data_inicio_prevista.split('T')[0] : '');
        setDataFimPrevista(req.data_fim_prevista ? req.data_fim_prevista.split('T')[0] : '');
        setPrazoExecucaoDias(req.prazo_execucao_dias ? String(req.prazo_execucao_dias) : '');
        setResponsavelTecnico(req.responsavel_tecnico || '');
        setFiscalNome(req.fiscal_contrato_nome || '');
        setModoOS(req.modo_os || 'ORDEM_GLOBAL');
        // Restaurar empenhos selecionados
        if (req.numeros_empenhos) {
          try {
            const nums = typeof req.numeros_empenhos === 'string' ? JSON.parse(req.numeros_empenhos) : req.numeros_empenhos;
            if (Array.isArray(nums)) setEmpenhosSelecionados(new Set(nums));
          } catch {}
        }
        if (req.itensOS?.length) {
          setRequisicaoEdicao({
            modo_os: req.modo_os || 'ORDEM_DEMANDA',
            itensOS: req.itensOS.map((io: any) => ({
              item_cronograma_id: io.item_cronograma_id || io.itemCronograma?.id,
              quantidade_solicitada: Number(io.quantidade_solicitada || 0),
            })),
          });
        } else if (req.etapasOS?.length) {
          setRequisicaoEdicao({
            etapasOS: req.etapasOS.map((eo: any) => ({
              etapa_id: eo.etapa_id || eo.etapa?.id,
              valor_solicitado: Number(eo.valor_solicitado || 0),
              percentual_solicitado: Number(eo.percentual_solicitado || 0),
            })),
          });
        }
        setEtapa(1);
        limparRascunhoLocal();
      } catch (e) {
        console.error('Erro ao carregar OS para edição:', e);
        toast.error('Erro ao carregar OS para edição.');
        router.push('/orgao/almoxarifado/requisicoes');
      } finally {
        setLoading(false);
      }
    };
    carregarParaEdicao();
  }, [editarId, contratos.length]);

  // Aplicar itens/etapas da OS carregada para edição após cronograma estar pronto.
  // IMPORTANTE: só consome requisicaoEdicao quando o cronograma JÁ CARREGOU —
  // carregandoCronograma começa false antes do fetch iniciar, e aplicar cedo
  // demais perdia as quantidades e o modo (bug da OS criada pela pré-OS).
  useEffect(() => {
    if (!requisicaoEdicao || carregandoCronograma) return;
    if (requisicaoEdicao.itensOS?.length) {
      if (itensCronograma.length === 0) return; // aguarda o cronograma
      const byId = new Map(requisicaoEdicao.itensOS!.map(i => [i.item_cronograma_id, i.quantidade_solicitada]));
      // Reconstrói do cronograma: itens da OS com suas quantidades; demais zerados
      setItensOSDemanda(itensCronograma.map(p => ({
        item_cronograma_id: p.id,
        quantidade_solicitada: byId.get(p.id) ?? 0,
      })));
      setModoOS((requisicaoEdicao.modo_os as 'ORDEM_GLOBAL' | 'ORDEM_DEMANDA') || 'ORDEM_DEMANDA');
    }
    if (requisicaoEdicao.etapasOS?.length) {
      if (etapasOS.length === 0) return; // aguarda as etapas
      const byId = new Map(requisicaoEdicao.etapasOS!.map(e => [e.etapa_id, e.valor_solicitado ?? 0]));
      setEtapasOSDemanda(etapasOS.map((e: any) => ({
        etapa_id: e.id,
        valor_solicitado: byId.get(e.id) ?? 0,
      })));
      setModoOS((requisicaoEdicao.modo_os as 'ORDEM_GLOBAL' | 'ORDEM_DEMANDA') || 'ORDEM_DEMANDA');
    }
    setRequisicaoEdicao(null);
  }, [requisicaoEdicao, carregandoCronograma, itensCronograma, etapasOS]);

  // Se veio com contrato na URL, pula para etapa 2
  useEffect(() => {
    if (contratoIdUrl && contratos.length > 0) {
      const contrato = contratos.find(c => c.id === contratoIdUrl);
      if (contrato) {
        setContratoSelecionado(contrato);
        // Tipo da URL tem prioridade; senão deriva da modalidade/categoria
        if (tipoUrl === 'ORDEM_SERVICO' || tipoUrl === 'MATERIAL' || tipoUrl === 'SERVICO') {
          setTipo(tipoUrl);
        } else if (contrato.modalidade_execucao === 'MEDICAO' || contrato.modalidade_execucao === 'ORDEM_SERVICO' || contrato.categoria === 'OBRAS') {
          setTipo('ORDEM_SERVICO');
        } else if (contrato.categoria === 'SERVICOS') {
          setTipo('SERVICO');
        } else if (contrato.categoria === 'COMPRAS') {
          setTipo('MATERIAL');
        }
        setEtapa(1);
        limparRascunhoLocal(); // Limpa rascunho se veio da URL
      }
    }
  }, [contratoIdUrl, tipoUrl, contratos]);

  // Carrega itens quando seleciona contrato
  useEffect(() => {
    if (contratoSelecionado) {
      carregarItensContrato();
    }
  }, [contratoSelecionado]);

  // Carrega itens-cronograma e etapas quando OS + contrato selecionado (para detectar medição por itens vs obras)
  useEffect(() => {
    if (!contratoSelecionado || tipo !== 'ORDEM_SERVICO') {
      setItensCronograma([]);
      setComprometidoMap({});
      setComprometidoDetalhes({});
      setEtapasOS([]);
      setModoOS(null);
      setItensOSDemanda([]);
      return;
    }
    const carregarCronograma = async () => {
      setCarregandoCronograma(true);
      try {
        const queryExclusao = editarId
          ? `?excluirRequisicaoId=${encodeURIComponent(editarId)}`
          : '';
        const [resItens, resEtapas, resComp, resCompDetalhes] = await Promise.all([
          authFetch(`${API_URL}/api/contratos/${contratoSelecionado.id}/itens-cronograma`),
          authFetch(`${API_URL}/api/contratos/${contratoSelecionado.id}/etapas`),
          authFetch(`${API_URL}/api/almoxarifado/requisicoes/comprometido-os/${contratoSelecionado.id}${queryExclusao}`),
          authFetch(`${API_URL}/api/almoxarifado/requisicoes/comprometido-os-detalhes/${contratoSelecionado.id}${queryExclusao}`),
        ]);
        const itens: ItemCronograma[] = resItens.ok ? await resItens.json() : [];
        const etapas: any[] = resEtapas.ok ? await resEtapas.json() : [];
        const comp: Record<string, number> = resComp.ok ? await resComp.json() : {};
        const detalhes: Record<string, ComprometimentoOSDetalhe[]> =
          resCompDetalhes.ok ? await resCompDetalhes.json() : {};
        setItensCronograma(itens);
        setEtapasOS(etapas);
        setComprometidoMap(comp);
        setComprometidoDetalhes(detalhes);
        if (itens.length > 0) {
          setModoOS('ORDEM_GLOBAL');
          setItensOSDemanda(itens.map(i => ({
            item_cronograma_id: i.id,
            quantidade_solicitada: Math.max(0, Number(i.quantidade) * (i.quantidade_meses ?? 1) - Number(i.quantidade_medida) - Number(comp[i.id] || 0)),
          })));
          setEtapasOSDemanda([]);
        } else if (etapas.length > 0) {
          setModoOS('ORDEM_GLOBAL');
          setEtapasOSDemanda(etapas.map((e: any) => ({
            etapa_id: e.id,
            valor_solicitado: Number(e.valor_previsto || 0) - Number(e.valor_executado || 0),
          })));
        } else {
          setModoOS(null);
          setItensOSDemanda([]);
          setEtapasOSDemanda([]);
        }
      } catch (e) {
        console.error('Erro ao carregar cronograma:', e);
        setItensCronograma([]);
        setComprometidoMap({});
        setComprometidoDetalhes({});
        setEtapasOS([]);
        setModoOS(null);
        setItensOSDemanda([]);
        setEtapasOSDemanda([]);
      } finally {
        setCarregandoCronograma(false);
      }
    };
    carregarCronograma();
  }, [contratoSelecionado?.id, tipo, editarId]);

  // Medições aprovadas do contrato — candidatas a serem regularizadas por esta OS
  useEffect(() => {
    if (!isOS || (!usarItensCronograma && !usarEtapasCronograma) || !contratoSelecionado?.id) {
      setMedicoesAprovadas([]);
      setRegularizarMedicao(false);
      setMedicaoRegularizadaId('');
      setMedicoesRegularizadasIds([]);
      return;
    }
    let cancelado = false;
    authFetch(`${API_URL}/api/contratos/${contratoSelecionado.id}/medicoes`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Falha ao carregar medições do contrato');
        const data = await res.json();
        const lista: MedicaoAprovada[] = Array.isArray(data)
          ? data
          : (data?.medicoes ?? data?.data ?? []);
        if (cancelado) return;
        setMedicoesAprovadas(
          (Array.isArray(lista) ? lista : []).filter((m) => m?.status === 'APROVADA'),
        );
      })
      .catch(() => {
        // Lista indisponível: o bloco de regularização simplesmente não aparece
        if (!cancelado) setMedicoesAprovadas([]);
      });
    return () => {
      cancelado = true;
    };
  }, [isOS, usarItensCronograma, usarEtapasCronograma, contratoSelecionado?.id]);

  // Preencher descricaoOS com objeto do contrato sempre que for OS e tiver contrato selecionado
  useEffect(() => {
    if (isOS && contratoSelecionado?.objeto && !descricaoOS) {
      setDescricaoOS(contratoSelecionado.objeto);
    }
  }, [isOS, contratoSelecionado?.objeto]);

  // Carregar empenhos do Portal Fator quando um contrato for selecionado
  useEffect(() => {
    if (!contratoSelecionado?.id) {
      setEmpenhosOS([]);
      setEmpenhosCompostos([]);
      setEmpenhosSelecionados(new Set());
      return;
    }
    const carregar = async () => {
      setLoadingEmpenhosOS(true);
      try {
        const res = await authFetch(`${API_URL}/api/contratos/${contratoSelecionado.id}/empenhos`);
        if (res.ok) {
          const data = await res.json();
          setEmpenhosOS(data.empenhos ?? data);
          // Extrair empenhos_compostos dos grupos_exercicio
          const grupos: any[] = data.grupos_exercicio ?? [];
          const compostos: EmpenhoComposto[] = [];
          for (const g of grupos) {
            if (g.empenhos_compostos?.length) {
              compostos.push(...g.empenhos_compostos);
            }
          }
          setEmpenhosCompostos(compostos);
          // Auto-sugerir empenhos com saldo
          if (compostos.length > 0) {
            const comSaldo = compostos.filter(c => c.saldo_a_liquidar > 0.01);
            if (comSaldo.length > 0) {
              setEmpenhosSelecionados(new Set(comSaldo.map(c => c.numero_empenho || c.empenho?.numero_liquidacao || '')));
            }
          }
        }
        else {
          setEmpenhosOS([]);
          setEmpenhosCompostos([]);
        }
      } catch {
        setEmpenhosOS([]);
        setEmpenhosCompostos([]);
      }
      setLoadingEmpenhosOS(false);
    };
    carregar();
  }, [contratoSelecionado?.id]);

  // Aplicar contrato do rascunho após carregar contratos
  useEffect(() => {
    if (rascunhoSalvo?.contratoId && contratos.length > 0 && !showRecuperarRascunho) {
      const contrato = contratos.find(c => c.id === rascunhoSalvo.contratoId);
      if (contrato) {
        setContratoSelecionado(contrato);
      }
    }
  }, [rascunhoSalvo, contratos, showRecuperarRascunho]);

  const carregarContratos = async () => {
    try {
      setLoading(true);
      const response = await authFetch(`${API_URL}/api/contratos?limit=500`);
      if (response.ok) {
        const json = await response.json();
        const lista: Contrato[] = Array.isArray(json) ? json : (json.data || []);
        // Filtra contratos ativos
        const contratosAtivos = lista.filter((c: Contrato) => 
          c.status === 'ATIVO' || c.status === 'VIGENTE'
        );
        setContratos(contratosAtivos);
      }
    } catch (error) {
      console.error('Erro ao carregar contratos:', error);
    } finally {
      setLoading(false);
    }
  };

  const carregarItensContrato = async () => {
    if (!contratoSelecionado) return;
    
    setCarregandoItens(true);
    try {
      const response = await authFetch(
        `${API_URL}/api/almoxarifado/contratos/${contratoSelecionado.id}/itens`
      );
      if (response.ok) {
        const data: ItemContrato[] = await response.json();
        // Item pago por medição sai pela Ordem de Serviço da aba Medição:
        // aqui ele aparece travado, sem saldo
        setItensContrato(
          (data || []).map((item) =>
            item.pagamento_por_medicao ? { ...item, saldo_disponivel: 0 } : item,
          ),
        );
      }
    } catch (error) {
      console.error('Erro ao carregar itens:', error);
    } finally {
      setCarregandoItens(false);
    }
  };

  // =========================================================================
  // HELPERS
  // =========================================================================

  const formatarMoeda = (valor: number) => {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(valor || 0);
  };

  const formatarData = (data: string) => {
    if (!data) return '-';
    return new Date(data).toLocaleDateString('pt-BR');
  };

  // Datas puras (YYYY-MM-DD) não devem passar por new Date(), que desloca um dia (UTC)
  const formatarDataSimples = (data?: string) => {
    if (!data) return '-';
    const somenteData = String(data).slice(0, 10);
    const [ano, mes, dia] = somenteData.split('-');
    if (!ano || !mes || !dia) return formatarData(data);
    return `${dia}/${mes}/${ano}`;
  };

  const formatarDataHora = (data: string) => {
    if (!data) return '-';
    return new Date(data).toLocaleString('pt-BR');
  };

  // Filtrar contratos
  const contratosFiltrados = contratos.filter(c => {
    // Filtro por categoria
    if (filtroCategoria !== 'TODOS' && c.categoria !== filtroCategoria) return false;
    // Filtro por busca
    if (buscaContrato) {
      const busca = buscaContrato.toLowerCase();
      const matchNumero = c.numero_contrato?.toLowerCase().includes(busca);
      const matchObjeto = c.objeto?.toLowerCase().includes(busca);
      const matchFornecedor = (c.fornecedor?.razao_social || c.fornecedor_razao_social || '').toLowerCase().includes(busca);
      if (!matchNumero && !matchObjeto && !matchFornecedor) return false;
    }
    return true;
  });

  // Helper: nome do fornecedor
  const getNomeFornecedor = (c: Contrato) => c.fornecedor?.razao_social || c.fornecedor_razao_social || 'Não informado';

  // Helper: vigência formatada
  const getVigencia = (c: Contrato) => ({
    inicio: c.data_vigencia_inicio || c.data_inicio || '',
    fim: c.data_vigencia_fim || c.data_fim || '',
  });

  const getValorBaseContrato = (c: Contrato) => (
    c.ciclo_ativo?.valor_global ?? c.valor_global ?? c.valor_inicial ?? 0
  );

  const getLabelValorContrato = (c?: Contrato | null) => (
    c?.ciclo_ativo?.valor_global != null ? 'Valor do Ciclo' : 'Valor Global'
  );

  // Helper: saldo do contrato
  const getSaldo = (c: Contrato) => c.ciclo_ativo?.saldo_disponivel ?? c.saldo_total_em_valor ?? getValorBaseContrato(c);

  // Helper: percentual consumido
  const getPercentualConsumido = (c: Contrato) => {
    const valorTotal = Number(getValorBaseContrato(c));
    const saldo = Number(getSaldo(c));
    if (valorTotal <= 0) return 0;
    return Math.max(0, Math.min(100, ((valorTotal - saldo) / valorTotal) * 100));
  };

  // Helper: dias restantes de vigência
  const getDiasRestantes = (c: Contrato) => {
    const fim = getVigencia(c).fim;
    if (!fim) return null;
    const diff = new Date(fim).getTime() - new Date().getTime();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  };

  // Filtrar itens
  const itensFiltrados = itensContrato.filter(i =>
    i.descricao.toLowerCase().includes(buscaItem.toLowerCase()) ||
    String(i.numero_item).includes(buscaItem)
  );

  // =========================================================================
  // HANDLERS
  // =========================================================================

  const handleSelecionarContrato = (contrato: Contrato) => {
    setContratoSelecionado(contrato);
    setItensRequisicao([]); // Limpa itens ao mudar contrato
    setMensagemSugestaoRestos(null);
    // Auto-preencher tipo baseado na modalidade/categoria do contrato
    // Contratos de MEDICAO (obras) e ORDEM_SERVICO (ex.: publicidade) usam fluxo de OS
    if (
      contrato.modalidade_execucao === 'MEDICAO' ||
      contrato.modalidade_execucao === 'ORDEM_SERVICO' ||
      contrato.categoria === 'OBRAS'
    ) {
      setTipo('ORDEM_SERVICO');
    } else if (contrato.categoria === 'SERVICOS') {
      setTipo('SERVICO');
    } else if (contrato.categoria === 'COMPRAS') {
      setTipo('MATERIAL');
    }
    setEtapa(1);
  };

  const handleToggleItem = (item: ItemContrato) => {
    const jaAdicionado = itensRequisicao.find(i => i.item_contrato_id === item.id);
    
    if (jaAdicionado) {
      // Remove
      setItensRequisicao(prev => prev.filter(i => i.item_contrato_id !== item.id));
    } else {
      // Adiciona com quantidade 1
      setItensRequisicao(prev => [
        ...prev,
        {
          item_contrato_id: item.id,
          numero_item: item.numero_item,
          descricao: item.descricao,
          unidade_medida: item.unidade_medida,
          quantidade_solicitada: 1,
          valor_unitario: Number(item.valor_unitario),
          valor_total: Number(item.valor_unitario),
          saldo_disponivel: Number(item.saldo_disponivel),
        }
      ]);
    }
  };

  const handleAlterarQuantidade = (itemContratoId: string, quantidade: number) => {
    setItensRequisicao(prev => prev.map(item => {
      if (item.item_contrato_id === itemContratoId) {
        const qtd = Math.max(0.01, Math.min(quantidade, item.saldo_disponivel));
        return {
          ...item,
          quantidade_solicitada: qtd,
          valor_total: qtd * item.valor_unitario,
        };
      }
      return item;
    }));
  };

  const handleSolicitarTodosItens = () => {
    const itensDisponiveis = itensFiltrados.filter(item => Number(item.saldo_disponivel) > 0);

    setItensRequisicao(itensDisponiveis.map(item => ({
      item_contrato_id: item.id,
      numero_item: item.numero_item,
      descricao: item.descricao,
      unidade_medida: item.unidade_medida,
      quantidade_solicitada: Number(item.saldo_disponivel),
      valor_unitario: Number(item.valor_unitario),
      valor_total: Number(item.saldo_disponivel) * Number(item.valor_unitario),
      saldo_disponivel: Number(item.saldo_disponivel),
    })));
  };

  const handleLimparSelecaoItens = () => {
    setItensRequisicao([]);
  };

  const handleAplicarSugestaoRestosAPagar = async () => {
    if (itensRequisicao.length > 0) {
      const confirmar = (await confirmarAcao({ titulo: 'Confirmação', mensagem: 'Aplicar a sugestão de restos a pagar vai substituir os itens já selecionados. Deseja continuar?' }));
      if (!confirmar) return;
    }

    if (restosAPagarComSaldo.length === 0 || alvoSugestaoRestos <= 0) {
      setMensagemSugestaoRestos('Não há restos a pagar com saldo disponível para sugerir neste contrato.');
      return;
    }

    const itensDisponiveis = itensContrato.filter(item => Number(item.saldo_disponivel) > 0);
    if (itensDisponiveis.length === 0) {
      setMensagemSugestaoRestos('Não há itens com saldo disponível para montar a sugestão de restos a pagar.');
      return;
    }

    const sugestao =
      gerarSugestaoPedidoExata(itensDisponiveis, alvoSugestaoRestos) ??
      gerarSugestaoPedido(itensDisponiveis, alvoSugestaoRestos);

    const itensSugeridos = itensDisponiveis
      .map(item => {
        const selecao = sugestao[item.id];
        const quantidade = selecao?.checked ? Number(selecao.qty || 0) : 0;
        if (quantidade <= 0) return null;

        return {
          item_contrato_id: item.id,
          numero_item: item.numero_item,
          descricao: item.descricao,
          unidade_medida: item.unidade_medida,
          quantidade_solicitada: quantidade,
          valor_unitario: Number(item.valor_unitario),
          valor_total: quantidade * Number(item.valor_unitario),
          saldo_disponivel: Number(item.saldo_disponivel),
        };
      })
      .filter((item): item is ItemRequisicao => item !== null);

    const numerosEmpenho = restosAPagarComSaldo
      .map(comp => comp.numero_empenho || comp.empenho?.numero_liquidacao || '')
      .filter(Boolean);

    setItensRequisicao(itensSugeridos);
    setEmpenhosSelecionados(new Set(numerosEmpenho));

    const totalSugerido = itensSugeridos.reduce((total, item) => total + Number(item.valor_total || 0), 0);
    const houveFechamentoExato = Math.abs(totalSugerido - alvoSugestaoRestos) < 0.01;

    setMensagemSugestaoRestos(
      houveFechamentoExato
        ? `Sugestão aplicada com base nos restos a pagar (${formatarMoeda(totalSugerido)}). Os empenhos de exercícios anteriores foram vinculados automaticamente.`
        : `Sugestão aplicada usando restos a pagar. O sistema montou a melhor combinação sem ultrapassar ${formatarMoeda(alvoSugestaoRestos)}.`,
    );
  };

  // Quantidade que a medição regularizada consumiu deste item — o backend a devolve
  // ao saldo, então ela entra no limite editável da OS.
  const quantidadeDevolvidaPelaMedicao = (itemCronogramaId: string) => {
    if (!regularizarMedicao || !medicaoRegularizadaId) return 0;
    const medicao = medicoesAprovadas.find(m => m.id === medicaoRegularizadaId);
    return (medicao?.itens ?? [])
      .filter(i => i?.item_cronograma_id === itemCronogramaId)
      .reduce((total, i) => total + (Number(i.quantidade_medida) || 0), 0);
  };

  const handleAlterarQuantidadeOSDemanda = (itemCronogramaId: string, quantidade: number) => {
    setItensOSDemanda(prev => prev.map(item => {
      if (item.item_cronograma_id === itemCronogramaId) {
        const itemCron = itensCronograma.find(i => i.id === itemCronogramaId);
        const saldo = itemCron
          ? Number(itemCron.quantidade) * (itemCron.quantidade_meses ?? 1) -
            Number(itemCron.quantidade_medida) -
            Number(comprometidoMap[itemCron.id] || 0) +
            quantidadeDevolvidaPelaMedicao(itemCronogramaId)
          : 0;
        const qtd = Math.max(0, Math.min(quantidade, saldo));
        return { ...item, quantidade_solicitada: qtd, meses_solicitados: undefined };
      }
      return item;
    }));
  };

  const handleAlterarValorOSDemanda = (itemCronogramaId: string, valor: number) => {
    const itemCron = itensCronograma.find(item => item.id === itemCronogramaId);
    if (!itemCron) return;
    const valorUnitario = Number(itemCron.valor_unitario) || 0;
    const saldo =
      Number(itemCron.quantidade) * (itemCron.quantidade_meses ?? 1) -
      Number(itemCron.quantidade_medida) -
      Number(comprometidoMap[itemCron.id] || 0) +
      quantidadeDevolvidaPelaMedicao(itemCronogramaId);
    const valorLimitado = Math.max(0, Math.min(valor, Math.max(0, saldo * valorUnitario)));
    const quantidade = valorUnitario > 0
      ? Math.round((valorLimitado / valorUnitario) * 1e12) / 1e12
      : 0;
    setItensOSDemanda(prev => prev.map(item =>
      item.item_cronograma_id === itemCronogramaId
        ? { ...item, quantidade_solicitada: quantidade, meses_solicitados: undefined }
        : item,
    ));
  };

  // Quantidades da OS a partir de uma medição já aprovada (regularização).
  // Sem medição, devolve tudo zerado — que é o estado normal da OS Parcial.
  const montarItensDemandaDaMedicao = (medicaoId: string | null) => {
    const medicao = medicaoId
      ? medicoesAprovadas.find(m => m.id === medicaoId)
      : undefined;
    const medidoPorItem = new Map<string, number>();
    // itens_cronograma traz a quantidade medida por item do cronograma;
    // `itens` é a lista de etapas e não serve aqui.
    for (const itemMedido of medicao?.itens_cronograma ?? medicao?.itens ?? []) {
      const itemCronogramaId = itemMedido?.item_cronograma_id;
      if (!itemCronogramaId) continue; // itens de etapa não têm item de cronograma
      const quantidade = Number(itemMedido.quantidade_medida || 0);
      if (!Number.isFinite(quantidade) || quantidade <= 0) continue;
      medidoPorItem.set(
        itemCronogramaId,
        (medidoPorItem.get(itemCronogramaId) || 0) + quantidade,
      );
    }
    return itensCronograma.map(item => {
      const quantidade = medidoPorItem.get(item.id) || 0;
      // Itens por tempo: a página trabalha com quantidade = meses × quantidade do período
      const quantidadePeriodo = Number(item.quantidade) || 0;
      const meses =
        item.quantidade_meses != null && quantidadePeriodo > 0
          ? quantidade / quantidadePeriodo
          : null;
      // O campo de meses só aceita número inteiro; frações ficam apenas na quantidade
      const mesesInteiros =
        meses != null && meses > 0 && Number.isInteger(Math.round(meses * 1e6) / 1e6)
          ? Math.round(meses)
          : undefined;
      return {
        item_cronograma_id: item.id,
        quantidade_solicitada: quantidade,
        meses_solicitados: mesesInteiros,
      };
    });
  };

  const handleSelecionarMedicaoRegularizada = (medicaoId: string | null) => {
    setMedicaoRegularizadaId(medicaoId || '');
    setItensOSDemanda(montarItensDemandaDaMedicao(medicaoId));
  };

  const handleAlterarModoOS = (novoModo: 'ORDEM_GLOBAL' | 'ORDEM_DEMANDA') => {
    if (novoModo === 'ORDEM_DEMANDA' && modoOS !== 'ORDEM_DEMANDA') {
      setItensOSDemanda(
        regularizarMedicao && medicaoRegularizadaId
          ? montarItensDemandaDaMedicao(medicaoRegularizadaId)
          : itensCronograma.map(item => ({
              item_cronograma_id: item.id,
              quantidade_solicitada: 0,
            })),
      );
      setEtapasOSDemanda(etapasOS.map((etapa: any) => ({
        etapa_id: etapa.id,
        valor_solicitado: 0,
      })));
    }
    setModoOS(novoModo);
  };

  const handleAlterarMesesOSDemanda = (itemCronogramaId: string, meses: number) => {
    setItensOSDemanda(prev => prev.map(item => {
      if (item.item_cronograma_id === itemCronogramaId) {
        const itemCron = itensCronograma.find(i => i.id === itemCronogramaId);
        if (!itemCron || !itemCron.quantidade_meses) return item;
        const saldo =
          Number(itemCron.quantidade) * (itemCron.quantidade_meses ?? 1) -
          Number(itemCron.quantidade_medida) -
          Number(comprometidoMap[itemCron.id] || 0) +
          quantidadeDevolvidaPelaMedicao(itemCronogramaId);
        // quantidade já é a qtd por período; multiplicar direto pelo nº de meses
        const qtd = Math.min(meses * Number(itemCron.quantidade), saldo);
        return { ...item, quantidade_solicitada: qtd, meses_solicitados: meses > 0 ? meses : undefined };
      }
      return item;
    }));
  };

  // Valor que as medições regularizadas mediram desta etapa — o backend o
  // devolve ao saldo, então entra no limite editável da OS.
  const valorDevolvidoPelasMedicoes = (etapaId: string, ids: string[] = medicoesRegularizadasIds) => {
    if (!regularizarMedicao && ids === medicoesRegularizadasIds) return 0;
    return medicoesAprovadas
      .filter(m => ids.includes(m.id))
      .flatMap(m => m.itens ?? [])
      .filter(i => i?.etapa_id === etapaId)
      .reduce((total, i) => total + (Number(i.valor_medido) || 0), 0);
  };

  const handleAlterarMedicoesRegularizadas = (ids: string[]) => {
    setMedicoesRegularizadasIds(ids);
    // As etapas da OS vêm do que essas medições mediram; ajuste se necessário
    setEtapasOSDemanda(etapasOS.map((etapa: any) => ({
      etapa_id: etapa.id,
      valor_solicitado: Math.round(valorDevolvidoPelasMedicoes(etapa.id, ids) * 100) / 100,
    })));
    if (ids.length > 0) setModoOS('ORDEM_DEMANDA');
  };

  const handleAlterarValorEtapaOSDemanda = (etapaId: string, valor: number) => {
    setEtapasOSDemanda(prev => prev.map(item => {
      if (item.etapa_id === etapaId) {
        const etapa = etapasOS.find((e: any) => e.id === etapaId);
        const saldo = etapa
          ? Number(etapa.valor_previsto || 0) - Number(etapa.valor_executado || 0) + valorDevolvidoPelasMedicoes(etapaId)
          : 0;
        const v = Math.max(0, Math.min(valor, saldo));
        return { ...item, valor_solicitado: v };
      }
      return item;
    }));
  };

  const calcularTotal = () => {
    return itensRequisicao.reduce((total, item) => total + item.valor_total, 0);
  };

  // Calcula valor total da requisição para qualquer tipo (OS com itens/etapas ou normal)
  const calcularValorTotalRequisicao = (): number => {
    if (isOS) {
      if (usarItensCronograma && modoOS) {
        if (modoOS === 'ORDEM_GLOBAL') {
          return itensCronograma.reduce((s, i) => s + (Number(i.quantidade) * (Number(i.quantidade_meses) || 1) - Number(i.quantidade_medida || 0)) * Number(i.valor_unitario || 0), 0);
        }
        return itensOSDemanda.reduce((s, d) => s + d.quantidade_solicitada * Number(itensCronograma.find(i => i.id === d.item_cronograma_id)?.valor_unitario || 0), 0);
      }
      if (usarEtapasCronograma && modoOS) {
        return etapasOS.reduce((s, etapa) => {
          const demanda = etapasOSDemanda.find(d => d.etapa_id === etapa.id);
          // OS parcial: a tela informa o valor da etapa
          if (modoOS === 'ORDEM_DEMANDA') return s + Number(demanda?.valor_solicitado ?? 0);
          return s + Number(etapa.valor_previsto ?? 0);
        }, 0);
      }
      return 0;
    }
    return calcularTotal();
  };

  const validarEtapa = (): string | null => {
    if (isOS) {
      // Fluxo OS: Etapa 0 = Contrato, Etapa 1 = Dados OS, Etapa 2 = Resumo
      switch (etapa) {
        case 0:
          if (!contratoSelecionado) return 'Selecione um contrato';
          break;
        case 1:
          if (!setorSolicitante.trim()) return 'Informe o setor solicitante';
          if (secretariaImpede) return situacaoSecretaria?.mensagem || 'Escolha um setor ligado a uma secretaria';
          if (!justificativa.trim()) return 'Informe a justificativa';
          if (usarItensCronograma) {
            if (!modoOS) return 'Selecione o tipo de ordem (Global ou Parcial)';
            if (modoOS === 'ORDEM_DEMANDA') {
              const temAlgum = itensOSDemanda.some(d => d.quantidade_solicitada > 0);
              if (!temAlgum) return 'Informe a quantidade de pelo menos um item na OS Parcial';
            }
          } else if (usarEtapasCronograma) {
            if (!modoOS) return 'Selecione o tipo de ordem (Global ou Parcial)';
            if (regularizarMedicao && medicoesRegularizadasIds.length === 0) {
              return 'Marque as medições que esta OS regulariza';
            }
            if (modoOS === 'ORDEM_DEMANDA') {
              const temAlgum = etapasOSDemanda.some(d => (d.valor_solicitado ?? 0) > 0);
              if (!temAlgum) return 'Informe o valor de pelo menos uma etapa na OS Parcial';
            }
          } else {
            if (!descricaoOS.trim()) return 'Informe a descrição/objeto da OS';
          }
          break;
      }
    } else {
      // Fluxo normal: Etapa 0 = Contrato, Etapa 1 = Itens, Etapa 2 = Dados, Etapa 3 = Resumo
      switch (etapa) {
        case 0:
          if (!contratoSelecionado) return 'Selecione um contrato';
          break;
        case 1:
          if (itensRequisicao.length === 0) return 'Selecione pelo menos um item';
          for (const item of itensRequisicao) {
            if (item.quantidade_solicitada > item.saldo_disponivel) {
              return `Item "${item.descricao}" excede o saldo disponível`;
            }
          }
          break;
        case 2:
          if (!setorSolicitante.trim()) return 'Informe o setor solicitante';
          if (secretariaImpede) return situacaoSecretaria?.mensagem || 'Escolha um setor ligado a uma secretaria';
          if (!justificativa.trim()) return 'Informe a justificativa';
          break;
      }
    }
    return null;
  };

  const handleProximaEtapa = () => {
    const erro = validarEtapa();
    if (erro) {
      toast.error(erro);
      return;
    }
    setEtapa(prev => Math.min(prev + 1, STEPS.length - 1));
  };

  const handleEtapaAnterior = () => {
    setEtapa(prev => Math.max(prev - 1, 0));
  };

  const handleSalvar = async (enviarParaAutorizacao: boolean = false) => {
    // Verificar alertas de empenho antes de salvar (pula se confirmado)
    if (!pularVerificacaoEmpenho.current && contratoSelecionado?.id && !loadingEmpenhosOS) {
      const mensagens: string[] = [];
      const empenhosComSaldo = empenhosCompostos.filter(c => (c.saldo_virtual ?? c.saldo_a_liquidar) > 0.01);
      const empenhosSemSaldo = empenhosCompostos.filter(c => (c.saldo_virtual ?? c.saldo_a_liquidar) <= 0.01);

      if (empenhosCompostos.length === 0) {
        mensagens.push('Nenhum empenho encontrado para este contrato no Portal da Transparência.');
      } else if (empenhosComSaldo.length === 0) {
        mensagens.push('Todos os empenhos deste contrato estão com saldo insuficiente (saldo a liquidar = R$ 0,00).');
      }

      if (empenhosSelecionados.size === 0 && empenhosCompostos.length > 0) {
        mensagens.push('Nenhum empenho foi selecionado para vincular à requisição.');
      }

      const algumSemSaldo = Array.from(empenhosSelecionados).some(num =>
        empenhosSemSaldo.some(c => (c.numero_empenho || c.empenho?.numero_liquidacao) === num)
      );
      if (algumSemSaldo) {
        mensagens.push('Um ou mais empenhos selecionados estão com saldo insuficiente.');
      }

      // Verificar se saldo dos empenhos selecionados cobre o valor da requisição
      if (empenhosSelecionados.size > 0 && empenhosCompostos.length > 0) {
        const valorRequisicao = calcularValorTotalRequisicao();
        const saldoEmpenhos = empenhosCompostos
          .filter(c => empenhosSelecionados.has(c.numero_empenho || c.empenho?.numero_liquidacao || ''))
          .reduce((s, c) => s + (c.saldo_virtual ?? c.saldo_a_liquidar), 0);
        if (valorRequisicao > 0 && saldoEmpenhos < valorRequisicao) {
          mensagens.push(
            `O valor da requisição (${formatarMoeda(valorRequisicao)}) excede o saldo total dos empenhos selecionados (${formatarMoeda(saldoEmpenhos)}). Faltam ${formatarMoeda(valorRequisicao - saldoEmpenhos)}.`
          );
        }
      }

      if (mensagens.length > 0) {
        setConfirmacaoEmpenho({ aberto: true, mensagens, enviarParaAutorizacao });
        return;
      }
    }

    pularVerificacaoEmpenho.current = false;
    setSalvando(true);
    try {
      const dados: any = {
        contrato_id: contratoSelecionado?.id,
        tipo,
        setor_solicitante: setorSolicitante,
        codigo_setor: codigoSetor || undefined,
        unidade_id: (situacaoSecretaria?.exige && secretariaEscolhida) || undefined,
        local_entrega: localEntrega || undefined,
        justificativa,
        prioridade,
        data_necessidade: dataNecessidade || undefined,
        observacoes: observacoes || undefined,
      };

      if (isOS) {
        // Campos específicos de OS
        if (usarItensCronograma && modoOS) {
          dados.modo_os = modoOS;
          dados.itens_os = modoOS === 'ORDEM_GLOBAL'
            ? itensCronograma.map(i => ({
                item_cronograma_id: i.id,
                quantidade_solicitada: Number(i.quantidade) * (i.quantidade_meses ?? 1) - Number(i.quantidade_medida),
              }))
            : itensOSDemanda.filter(d => d.quantidade_solicitada > 0).map(d => ({
                item_cronograma_id: d.item_cronograma_id,
                quantidade_solicitada: d.quantidade_solicitada,
                ...(d.meses_solicitados != null ? { meses_solicitados: d.meses_solicitados } : {}),
              }));
          dados.descricao_os = modoOS === 'ORDEM_GLOBAL'
            ? 'Ordem Global - todos os itens do cronograma'
            : 'OS Parcial - itens selecionados';
          if (regularizarMedicao && medicaoRegularizadaId) {
            dados.medicao_regularizada_id = medicaoRegularizadaId;
          }
        } else if (usarEtapasCronograma && modoOS) {
          dados.modo_os = modoOS;
          dados.etapas_os = modoOS === 'ORDEM_GLOBAL'
            ? etapasOS.map((e: any) => ({
                etapa_id: e.id,
                valor_solicitado: Number(e.valor_previsto || 0) - Number(e.valor_executado || 0),
              }))
            : etapasOSDemanda.filter(d => (d.valor_solicitado ?? 0) > 0).map(d => ({
                etapa_id: d.etapa_id,
                valor_solicitado: d.valor_solicitado ?? 0,
              }));
          if (regularizarMedicao && medicoesRegularizadasIds.length > 0) {
            dados.medicoes_regularizadas_ids = medicoesRegularizadasIds;
          }
          dados.descricao_os = descricaoOS || contratoSelecionado?.objeto || (modoOS === 'ORDEM_GLOBAL' ? 'Ordem Global - todas as etapas' : 'OS Parcial - etapas selecionadas');
        } else {
          dados.descricao_os = descricaoOS;
          dados.local_execucao = localExecucao || undefined;
          dados.data_inicio_prevista = dataInicioPrevista || undefined;
          dados.data_fim_prevista = dataFimPrevista || undefined;
          dados.prazo_execucao_dias = prazoExecucaoDias ? parseInt(prazoExecucaoDias) : undefined;
          dados.responsavel_tecnico = responsavelTecnico || undefined;
          dados.fiscal_contrato_nome = fiscalNome || undefined;
        }
      } else {
        // Itens da requisição normal
        dados.itens = itensRequisicao.map((item, index) => ({
          item_contrato_id: item.item_contrato_id,
          numero_item: index + 1,
          descricao: item.descricao,
          unidade_medida: item.unidade_medida,
          quantidade_solicitada: Number(item.quantidade_solicitada),
          valor_unitario: Number(item.valor_unitario),
        }));
      }
      // Empenho disponível para todos os tipos (OS, MATERIAL, SERVICO, etc.)
      // Salva empenhos no formato "numero-ano" (ex: "303-2025") usando ano_exercicio do empenho composto
      dados.numeros_empenhos = empenhosSelecionados.size > 0
        ? Array.from(empenhosSelecionados).map(num => {
            const comp = empenhosCompostos.find(c =>
              (c.numero_empenho || c.empenho?.numero_liquidacao || '') === num
            );
            if (comp?.ano_exercicio) return `${num}-${comp.ano_exercicio}`;
            return num;
          })
        : undefined;

      const isEdicao = !!editarId;
      const url = isEdicao
        ? `${API_URL}/api/almoxarifado/requisicoes/${editarId}`
        : `${API_URL}/api/almoxarifado/requisicoes`;
      const response = await authFetch(url, {
        method: isEdicao ? 'PUT' : 'POST',
        body: JSON.stringify(isEdicao ? { ...dados, contrato_id: undefined, tipo: undefined } : dados),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || (isEdicao ? 'Erro ao atualizar requisição' : 'Erro ao criar requisição'));
      }

      const requisicao = await response.json();
      const reqId = requisicao.id || editarId;

      // Limpa rascunho local após salvar com sucesso
      limparRascunhoLocal();

      if (enviarParaAutorizacao) {
        const responseEnviar = await authFetch(
          `${API_URL}/api/almoxarifado/requisicoes/${reqId}/enviar`,
          { method: 'POST' }
        );

        if (!responseEnviar.ok) {
          toast.error(isOS ? 'OS criada, mas erro ao enviar para autorização.' : 'Requisição criada, mas erro ao enviar para autorização.');
        } else {
          toast.success(isOS 
            ? '✅ Ordem de Serviço criada e enviada para autorização!' 
            : '✅ Requisição criada e enviada para autorização!\n\nSaldo reservado no contrato.', { className: 'whitespace-pre-line' });
        }
      } else {
        toast.success(isOS 
          ? '✅ Ordem de Serviço salva como rascunho!' 
          : '✅ Requisição salva como rascunho!\n\nSaldo reservado no contrato.', { className: 'whitespace-pre-line' });
      }

      router.push('/orgao/almoxarifado/requisicoes');
    } catch (error: any) {
      console.error('Erro ao salvar:', error);
      toast.error(error.message || 'Erro ao salvar requisição');
    } finally {
      setSalvando(false);
    }
  };

  // =========================================================================
  // SELETOR DE EMPENHO COM SALDO
  // =========================================================================

  const renderEmpenhoSelector = () => {
    if (loadingEmpenhosOS) {
      return (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Wallet className="h-4 w-4" />
              Empenhos
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="w-4 h-4 animate-spin" />Buscando empenhos...
            </div>
          </CardContent>
        </Card>
      );
    }

    // Sem empenhos compostos — fallback para input manual
    if (empenhosCompostos.length === 0 && empenhosOS.filter(e => e.fase_tipo === 'EMPENHO').length === 0) {
      return (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Wallet className="h-4 w-4" />
              Empenhos
            </CardTitle>
            <CardDescription>Nenhum empenho encontrado no portal</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Nenhum empenho encontrado para este contrato no Portal da Transparência. Você pode informar o número manualmente ou prosseguir sem empenho.</span>
            </div>
            <Input
              placeholder="Número do empenho (opcional)"
              value={empenhosSelecionados.size === 1 ? Array.from(empenhosSelecionados)[0] : ''}
              onChange={e => setEmpenhosSelecionados(e.target.value ? new Set([e.target.value]) : new Set())}
            />
          </CardContent>
        </Card>
      );
    }

    const empenhosComSaldo = empenhosCompostos.filter(c => (c.saldo_virtual ?? c.saldo_a_liquidar) > 0.01);
    const empenhosSemSaldo = empenhosCompostos.filter(c => (c.saldo_virtual ?? c.saldo_a_liquidar) <= 0.01);
    const algumSemSaldoSelecionado = empenhosSelecionados.size > 0 && Array.from(empenhosSelecionados).some(num =>
      empenhosSemSaldo.some(c => (c.numero_empenho || c.empenho?.numero_liquidacao) === num)
    );

    const toggleEmpenho = (num: string) => {
      setEmpenhosSelecionados(prev => {
        const novos = new Set(prev);
        if (novos.has(num)) novos.delete(num); else novos.add(num);
        return novos;
      });
    };

    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Wallet className="h-4 w-4" />
            Empenhos
          </CardTitle>
          <CardDescription>
            Selecione os empenhos para débito desta requisição (permite múltiplos)
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Aviso: todos sem saldo */}
          {empenhosComSaldo.length === 0 && empenhosSemSaldo.length > 0 && (
            <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Todos os empenhos deste contrato estão com saldo insuficiente (saldo a liquidar = R$ 0,00). A requisição pode ser criada, mas pode haver impedimento na liquidação.</span>
            </div>
          )}

          {/* Aviso: empenho sem saldo selecionado */}
          {algumSemSaldoSelecionado && (
            <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Um ou mais empenhos selecionados estão com saldo insuficiente. A requisição pode ser criada, mas pode haver impedimento na liquidação.</span>
            </div>
          )}

          {/* Aviso: nenhum empenho selecionado */}
          {empenhosSelecionados.size === 0 && empenhosComSaldo.length > 0 && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setEmpenhosSelecionados(new Set(empenhosComSaldo.map(c => c.numero_empenho || c.empenho?.numero_liquidacao || '')))}
                className="text-xs text-blue-600 hover:text-blue-800 underline"
              >
                Selecionar todos com saldo
              </button>
              <button
                type="button"
                onClick={() => setEmpenhosSelecionados(new Set())}
                className="text-xs text-gray-500 hover:text-gray-700 underline"
              >
                Limpar seleção
              </button>
              {empenhosSelecionados.size > 0 && (
                <span className="text-xs text-gray-500 ml-auto">
                  {empenhosSelecionados.size} selecionado{empenhosSelecionados.size > 1 ? 's' : ''}
                </span>
              )}
            </div>
          )}

          {/* Empenhos com saldo — checkboxes para selecionar múltiplos */}
          {empenhosComSaldo.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-green-700 uppercase tracking-wide">Disponíveis</p>
              {empenhosComSaldo.map((c, i) => {
                const num = c.numero_empenho || c.empenho?.numero_liquidacao || `empenho_${i}`;
                const isSelected = empenhosSelecionados.has(num);
                const saldoVirtual = c.saldo_virtual ?? c.saldo_a_liquidar;
                const comprometido = c.comprometido ?? 0;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => toggleEmpenho(num)}
                    className={`w-full text-left rounded-lg border-2 transition-all ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50 shadow-sm'
                        : 'border-gray-200 hover:border-blue-300 hover:bg-blue-50/50'
                    }`}
                  >
                    {/* Header do card */}
                    <div className={`px-3 py-2 flex items-center justify-between rounded-t-md ${
                      isSelected ? 'bg-blue-100' : 'bg-gray-50'
                    }`}>
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {}}
                          className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span className="text-sm font-semibold text-gray-800">
                          Empenho #{c.numero_empenho || 's/n'}{c.ano_exercicio ? `-${c.ano_exercicio}` : ''}
                        </span>
                        {c.empenho && (
                          <span className="text-xs text-gray-500">
                            {c.empenho.data} — {c.empenho.credor}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <span className="text-blue-700">Emp. líq. {formatarMoeda(c.total_empenhado_liquido)}</span>
                        <span className="text-green-700">Pago {formatarMoeda(c.total_pago)}</span>
                        {comprometido > 0.01 && (
                          <span className="text-orange-600">Comprometido {formatarMoeda(comprometido)}</span>
                        )}
                        <span className={`font-bold ${saldoVirtual > 0.01 ? 'text-amber-700' : 'text-green-700'}`}>
                          Disponível {formatarMoeda(saldoVirtual)}
                        </span>
                      </div>
                    </div>
                    {/* Detalhes quando selecionado */}
                    {isSelected && (
                      <div className="px-3 py-3 border-t border-blue-200 bg-blue-50/30">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
                          {[
                            { label: 'Bruto', value: formatarMoeda(c.total_empenhado_bruto), color: 'text-foreground' },
                            { label: 'Anulado', value: `−${formatarMoeda(c.total_anulado)}`, color: 'text-red-600' },
                            { label: 'Liquidado', value: formatarMoeda(c.total_liquidado), color: 'text-foreground' },
                            { label: 'Pago', value: formatarMoeda(c.total_pago), color: 'text-foreground' },
                          ].map(m => (
                            <div key={m.label} className="bg-muted/50 rounded-md p-2">
                              <p className="text-[10px] text-muted-foreground uppercase tracking-wide">{m.label}</p>
                              <p className={cn('text-xs font-semibold mt-0.5', m.color)}>{m.value}</p>
                            </div>
                          ))}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div className="bg-green-50 rounded-md p-2">
                            <p className="text-[10px] text-green-700 uppercase tracking-wide">Saldo portal</p>
                            <p className="text-xs font-bold text-green-700 mt-0.5">{formatarMoeda(c.saldo_a_liquidar)}</p>
                          </div>
                          {comprometido > 0.01 && (
                            <div className="bg-orange-50 rounded-md p-2">
                              <p className="text-[10px] text-orange-700 uppercase tracking-wide">Comprometido</p>
                              <p className="text-xs font-bold text-orange-600 mt-0.5">−{formatarMoeda(comprometido)}</p>
                            </div>
                          )}
                          <div className={cn('rounded-md p-2', saldoVirtual > 0.01 ? 'bg-blue-50' : 'bg-red-50')}>
                            <p className={cn('text-[10px] uppercase tracking-wide', saldoVirtual > 0.01 ? 'text-blue-700' : 'text-red-700')}>Disponível</p>
                            <p className={cn('text-xs font-bold mt-0.5', saldoVirtual > 0.01 ? 'text-blue-700' : 'text-red-600')}>{formatarMoeda(saldoVirtual)}</p>
                          </div>
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Empenhos sem saldo — histórico com checkbox opcional */}
          {empenhosSemSaldo.length > 0 && (
            <details className="group">
              <summary className="text-xs font-medium text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-700 flex items-center gap-1">
                <RotateCcw className="w-3 h-3" />
                Histórico ({empenhosSemSaldo.length} empenho{empenhosSemSaldo.length > 1 ? 's' : ''} sem saldo)
                <ChevronDown className="w-3 h-3 ml-1 transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-2 space-y-1">
                {empenhosSemSaldo.map((c, i) => {
                  const num = c.numero_empenho || c.empenho?.numero_liquidacao || `empenho_hist_${i}`;
                  const isSelected = empenhosSelecionados.has(num);
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => toggleEmpenho(num)}
                      className={`w-full text-left rounded border transition-all ${isSelected ? 'border-amber-300 bg-amber-50' : 'bg-gray-50 opacity-70 hover:opacity-100'}`}
                    >
                      <div className="px-3 py-1.5 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {}}
                            className="h-3.5 w-3.5 rounded border-gray-300 text-amber-600 focus:ring-amber-500"
                          />
                          <Badge variant="outline" className="text-[10px] bg-gray-100 text-gray-600 border-gray-200">
                            Encerrado
                          </Badge>
                          <span className="text-xs font-semibold text-gray-600">
                            Empenho #{c.numero_empenho || 's/n'}{c.ano_exercicio ? `-${c.ano_exercicio}` : ''}
                          </span>
                          {c.empenho && (
                            <span className="text-[10px] text-gray-400">
                              {c.empenho.data} — {c.empenho.credor}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-[10px]">
                          <span className="text-gray-500">Emp. líq. {formatarMoeda(c.total_empenhado_liquido)}</span>
                          <span className="text-gray-500">Pago {formatarMoeda(c.total_pago)}</span>
                          <span className="text-green-600 font-medium">Saldo R$ 0,00</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </details>
          )}
        </CardContent>
      </Card>
    );
  };

  // =========================================================================
  // RENDERIZAÇÃO DAS ETAPAS
  // =========================================================================

  const renderEtapa0Contrato = () => (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-blue-600" />
                Selecione o Contrato
              </CardTitle>
              <CardDescription>
                Escolha o contrato de onde serão solicitados os itens
              </CardDescription>
            </div>
            <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-lg">
              <Button
                variant={visualizacaoContratos === 'cards' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setVisualizacaoContratos('cards')}
                title="Visualização em cards"
              >
                <LayoutGrid className="h-4 w-4" />
              </Button>
              <Button
                variant={visualizacaoContratos === 'lista' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setVisualizacaoContratos('lista')}
                title="Visualização em lista"
              >
                <List className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {/* Busca + Filtros */}
          <div className="space-y-3 mb-6">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                placeholder="Buscar por número, objeto ou fornecedor..."
                value={buscaContrato}
                onChange={(e) => setBuscaContrato(e.target.value)}
                className="pl-10"
              />
            </div>

            {/* Filtro por Categoria */}
            <div className="flex items-center gap-2 flex-wrap">
              <Filter className="h-4 w-4 text-gray-400" />
              {[
                { key: 'TODOS', label: 'Todos' },
                { key: 'COMPRAS', label: 'Compras' },
                { key: 'SERVICOS', label: 'Serviços' },
                { key: 'OBRAS', label: 'Obras' },
                { key: 'LOCACAO', label: 'Locação' },
              ].map(cat => (
                <Button
                  key={cat.key}
                  variant={filtroCategoria === cat.key ? 'default' : 'outline'}
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => setFiltroCategoria(cat.key)}
                >
                  {cat.label}
                  {cat.key !== 'TODOS' && (
                    <span className="ml-1 opacity-70">
                      ({contratos.filter(c => c.categoria === cat.key).length})
                    </span>
                  )}
                </Button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
            </div>
          ) : contratosFiltrados.length === 0 ? (
            <div className="text-center py-12 text-gray-500">
              <FileText className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>Nenhum contrato ativo encontrado</p>
            </div>
          ) : visualizacaoContratos === 'cards' ? (
            // VISUALIZAÇÃO EM CARDS
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-h-[600px] overflow-y-auto pr-1">
              {contratosFiltrados.map((contrato) => {
                const vigencia = getVigencia(contrato);
                const saldo = getSaldo(contrato);
                const percentual = getPercentualConsumido(contrato);
                const diasRestantes = getDiasRestantes(contrato);
                const catInfo = CATEGORIA_LABELS[contrato.categoria] || CATEGORIA_LABELS.OUTROS;

                return (
                  <Card
                    key={contrato.id}
                    className={cn(
                      'cursor-pointer transition-shadow shadow-sm hover:shadow-md',
                      contratoSelecionado?.id === contrato.id
                        ? 'ring-2 ring-blue-500 bg-blue-50/50'
                        : 'hover:bg-muted/30',
                    )}
                    onClick={() => handleSelecionarContrato(contrato)}
                  >
                    <CardContent className="p-4">
                      {/* Header: Número + Categoria + Check */}
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="outline" className="font-mono text-xs">
                            {contrato.numero_contrato}
                          </Badge>
                          <Badge className={`${catInfo.cor} text-xs`}>
                            {catInfo.label}
                          </Badge>
                        </div>
                        {contratoSelecionado?.id === contrato.id && (
                          <CheckCircle2 className="h-5 w-5 text-blue-600 shrink-0" />
                        )}
                      </div>

                      {/* Objeto */}
                      <p className="text-sm text-gray-700 line-clamp-2 mb-2">
                        {contrato.objeto || 'Sem objeto definido'}
                      </p>

                      {/* Fornecedor */}
                      <div className="flex items-center gap-2 text-sm text-gray-600 mb-3">
                        <Building2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="min-w-0 whitespace-normal break-words font-medium">{getNomeFornecedor(contrato)}</span>
                      </div>

                      {/* Valores: Inicial + Saldo */}
                      <div className="grid grid-cols-2 gap-2 mb-3">
                        <div className="bg-gray-50 rounded-md p-2">
                          <p className="text-[10px] text-gray-500 uppercase tracking-wide">{getLabelValorContrato(contrato)}</p>
                          <p className="text-sm font-bold text-gray-800">
                            {formatarMoeda(getValorBaseContrato(contrato))}
                          </p>
                        </div>
                        <div className="bg-green-50 rounded-md p-2">
                          <p className="text-[10px] text-green-600 uppercase tracking-wide">Saldo Disponível</p>
                          <p className="text-sm font-bold text-green-700">
                            {formatarMoeda(saldo)}
                          </p>
                        </div>
                      </div>

                      {/* Barra de consumo */}
                      <div className="mb-3">
                        <div className="flex justify-between text-[10px] text-gray-500 mb-1">
                          <span>Consumido</span>
                          <span>{percentual.toFixed(0)}%</span>
                        </div>
                        <div className="w-full bg-gray-200 rounded-full h-1.5">
                          <div
                            className={`h-1.5 rounded-full transition-all ${
                              percentual > 90 ? 'bg-red-500' : percentual > 70 ? 'bg-yellow-500' : 'bg-blue-500'
                            }`}
                            style={{ width: `${percentual}%` }}
                          />
                        </div>
                      </div>

                      {/* Vigência + Dias restantes */}
                      <div className="flex items-center justify-between text-xs text-gray-500 pt-2 border-t">
                        <div className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          <span>{formatarData(vigencia.inicio)} a {formatarData(vigencia.fim)}</span>
                        </div>
                        {diasRestantes !== null && (
                          <Badge
                            variant="outline"
                            className={cn('text-[10px]',
                              diasRestantes <= 0 ? 'border-red-300 text-red-600 bg-red-50' :
                              diasRestantes <= 30 ? 'border-red-300 text-red-600' :
                              diasRestantes <= 60 ? 'border-amber-300 text-amber-700' :
                              'border-green-300 text-green-700',
                            )}
                          >
                            <Clock className="h-2.5 w-2.5 mr-0.5" />
                            {diasRestantes > 0 ? `${diasRestantes}d restantes` : 'Vencido'}
                          </Badge>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          ) : (
            // VISUALIZAÇÃO EM LISTA (TABELA)
            <div className="max-h-[600px] overflow-y-auto border rounded-lg">
              <Table className="table-fixed">
                <TableHeader className="sticky top-0 bg-white z-10">
                  <TableRow>
                    <TableHead className="w-10"></TableHead>
                    <TableHead>Número</TableHead>
                    <TableHead>Categoria</TableHead>
                    <TableHead className="max-w-[200px]">Objeto</TableHead>
                    <TableHead>Fornecedor</TableHead>
                    <TableHead>Vigência</TableHead>
                    <TableHead className="text-right">Valor Atual</TableHead>
                    <TableHead className="text-right">Saldo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contratosFiltrados.map((contrato) => {
                    const vigencia = getVigencia(contrato);
                    const saldo = getSaldo(contrato);
                    const diasRestantes = getDiasRestantes(contrato);
                    const catInfo = CATEGORIA_LABELS[contrato.categoria] || CATEGORIA_LABELS.OUTROS;

                    return (
                      <TableRow
                        key={contrato.id}
                        className={`cursor-pointer ${
                          contratoSelecionado?.id === contrato.id ? 'bg-blue-50' : 'hover:bg-gray-50'
                        }`}
                        onClick={() => handleSelecionarContrato(contrato)}
                      >
                        <TableCell>
                          <input
                            type="radio"
                            checked={contratoSelecionado?.id === contrato.id}
                            onChange={() => handleSelecionarContrato(contrato)}
                            className="h-4 w-4"
                          />
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-xs">
                            {contrato.numero_contrato}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge className={`${catInfo.cor} text-xs`}>{catInfo.label}</Badge>
                        </TableCell>
                        <TableCell>
                          <span className="line-clamp-2 text-sm">{contrato.objeto || '-'}</span>
                        </TableCell>
                        <TableCell>
                          <span className="text-sm">{getNomeFornecedor(contrato)}</span>
                        </TableCell>
                        <TableCell className="text-xs text-gray-500 whitespace-nowrap">
                          <div>{formatarData(vigencia.inicio)} - {formatarData(vigencia.fim)}</div>
                          {diasRestantes !== null && diasRestantes <= 90 && (
                            <span className={`text-[10px] ${diasRestantes <= 30 ? 'text-red-500' : 'text-yellow-600'}`}>
                              {diasRestantes > 0 ? `${diasRestantes}d restantes` : 'Vencido'}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-medium text-gray-700 whitespace-nowrap">
                          {formatarMoeda(getValorBaseContrato(contrato))}
                        </TableCell>
                        <TableCell className="text-right font-medium text-green-600 whitespace-nowrap">
                          {formatarMoeda(saldo)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {/* Info de quantidade */}
          <div className="mt-4 text-sm text-gray-500 text-center">
            {contratosFiltrados.length} contrato(s) encontrado(s)
          </div>
        </CardContent>
      </Card>
    </div>
  );

  const renderEtapa1Itens = () => {
    const vigenciaContrato = contratoSelecionado ? getVigencia(contratoSelecionado) : { inicio: '', fim: '' };
    const saldoContrato = contratoSelecionado ? getSaldo(contratoSelecionado) : 0;
    const diasRestantesContrato = contratoSelecionado ? getDiasRestantes(contratoSelecionado) : null;

    return (
    <div className="space-y-6">
      {/* Card do contrato selecionado */}
      <Card className="overflow-hidden shadow-sm">
        {/* Header escuro */}
        <div className="bg-gradient-to-r from-slate-800 to-slate-900 px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
              <Building2 className="h-5 w-5 text-white/80" />
            </div>
            <div className="min-w-0">
              <p className="text-white font-semibold text-sm whitespace-normal break-words">
                {contratoSelecionado ? getNomeFornecedor(contratoSelecionado) : '-'}
              </p>
              <p className="text-white/50 text-xs">
                {contratoSelecionado?.fornecedor_cnpj && `CNPJ ${contratoSelecionado.fornecedor_cnpj} · `}
                Contrato nº {contratoSelecionado?.numero_contrato}
                {contratoSelecionado?.categoria && (
                  <span className="ml-2 opacity-70">
                    · {(CATEGORIA_LABELS[contratoSelecionado.categoria] || CATEGORIA_LABELS.OUTROS).label}
                  </span>
                )}
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => setEtapa(0)}
            className="shrink-0 ml-3 bg-white/10 border-white/20 text-white hover:bg-white/20 hover:text-white">
            Trocar
          </Button>
        </div>

        {/* Métricas em grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-border border-b">
          {[
            { label: getLabelValorContrato(contratoSelecionado), value: formatarMoeda(contratoSelecionado ? getValorBaseContrato(contratoSelecionado) : 0) },
            { label: 'Saldo Disponível', value: formatarMoeda(saldoContrato), highlight: 'text-green-600' },
            { label: 'Vigência', value: `${formatarData(vigenciaContrato.inicio)} – ${formatarData(vigenciaContrato.fim)}`, small: true },
            {
              label: 'Prazo',
              value: diasRestantesContrato !== null ? (diasRestantesContrato > 0 ? `${diasRestantesContrato} dias` : 'Vencido') : '—',
              highlight: diasRestantesContrato !== null && diasRestantesContrato <= 30 ? 'text-red-600' : diasRestantesContrato !== null && diasRestantesContrato <= 90 ? 'text-amber-600' : undefined,
            },
          ].map(f => (
            <div key={f.label} className="px-4 py-3">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">{f.label}</p>
              <p className={cn('font-bold mt-0.5', f.small ? 'text-xs' : 'text-sm', f.highlight ?? 'text-foreground')}>{f.value}</p>
            </div>
          ))}
        </div>

        {/* Barra de consumo */}
        {contratoSelecionado && (() => {
          const pct = getPercentualConsumido(contratoSelecionado);
          return (
            <div className="px-5 py-2.5 flex items-center gap-3 bg-muted/30">
              <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                <div
                  className={cn('h-full rounded-full transition-all', pct > 90 ? 'bg-red-500' : pct > 70 ? 'bg-orange-500' : 'bg-blue-500')}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="text-xs text-muted-foreground whitespace-nowrap">{pct.toFixed(1)}% consumido</span>
            </div>
          );
        })()}
      </Card>

      {/* Seleção de Itens */}
      <Card className="overflow-hidden shadow-sm">
        {/* Header compacto */}
        <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/30">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-muted-foreground" />
            <span className="font-semibold text-sm">Selecionar Itens</span>
            {itensRequisicao.length > 0 && (
              <Badge variant="secondary">
                {itensRequisicao.length} selecionado{itensRequisicao.length > 1 ? 's' : ''}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Buscar item..."
                value={buscaItem}
                onChange={(e) => setBuscaItem(e.target.value)}
                className="pl-9 h-8 text-sm w-48"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleLimparSelecaoItens}
              disabled={itensRequisicao.length === 0}
              className="h-8 px-2"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSolicitarTodosItens}
              disabled={itensFiltrados.filter(item => Number(item.saldo_disponivel) > 0).length === 0}
              className="h-8"
            >
              <Package className="h-3.5 w-3.5 mr-1.5" />
              Pedir tudo
            </Button>
          </div>
        </div>

        {!isOS && restosAPagarComSaldo.length > 0 && (
          <div className="border-b bg-amber-50/60 px-4 py-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-amber-800">
                  <AlertTriangle className="h-4 w-4" />
                  <span className="text-sm font-semibold">
                    Há empenhos de exercícios anteriores com saldo disponível
                  </span>
                </div>
                <p className="text-sm text-amber-900">
                  Encontramos {restosAPagarComSaldo.length} empenho{restosAPagarComSaldo.length > 1 ? 's' : ''} de restos a pagar,
                  somando {formatarMoeda(saldoRestosAPagar)}. Podemos sugerir um pré-preenchimento dos itens usando esse saldo.
                </p>
                <p className="text-xs text-amber-700">
                  A sugestão seleciona automaticamente os empenhos antigos com saldo e você ainda pode ajustar os itens antes de salvar.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleAplicarSugestaoRestosAPagar}
                  className="border-amber-300 bg-white text-amber-800 hover:bg-amber-100"
                >
                  Aplicar sugestão de restos a pagar
                </Button>
              </div>
            </div>
            {mensagemSugestaoRestos && (
              <div className="mt-3 rounded-md border border-amber-200 bg-white/80 px-3 py-2 text-xs text-amber-900">
                {mensagemSugestaoRestos}
              </div>
            )}
          </div>
        )}

        {carregandoItens ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          </div>
        ) : itensFiltrados.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <Package className="h-10 w-10 mx-auto mb-3 opacity-40" />
            <p className="text-sm">Nenhum item encontrado neste contrato</p>
          </div>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <Table className="table-fixed">
              <TableHeader>
                <TableRow className="bg-muted/20">
                  <TableHead className="w-12"></TableHead>
                  <TableHead className="w-14">#</TableHead>
                  <TableHead>Descrição</TableHead>
                  <TableHead className="w-20">Unid.</TableHead>
                  <TableHead className="w-28 text-right">Saldo</TableHead>
                  <TableHead className="w-28 text-right">Valor Unit.</TableHead>
                  <TableHead className="w-32">Quantidade</TableHead>
                  <TableHead className="w-28 text-right">Subtotal</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {itensFiltrados.map((item) => {
                  const itemReq = itensRequisicao.find(i => i.item_contrato_id === item.id);
                  const selecionado = !!itemReq;
                  const semSaldo = Number(item.saldo_disponivel) <= 0;
                  const saldoBaixo = !semSaldo && Number(item.saldo_disponivel) <= 5;

                  return (
                    <TableRow
                      key={item.id}
                      className={cn(
                        'transition-colors',
                        selecionado ? 'bg-blue-50 hover:bg-blue-50/80' : semSaldo ? 'opacity-50' : 'hover:bg-muted/50',
                        !semSaldo && 'cursor-pointer',
                      )}
                      onClick={() => !semSaldo && handleToggleItem(item)}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selecionado}
                          disabled={semSaldo}
                          onChange={() => handleToggleItem(item)}
                          className="h-4 w-4 rounded"
                        />
                      </TableCell>
                      <TableCell className="font-mono text-sm text-muted-foreground">
                        {item.numero_item}
                      </TableCell>
                      <TableCell className="max-w-[300px]">
                        <span className="whitespace-normal break-words text-sm">{item.descricao}</span>
                        {item.pagamento_por_medicao && (
                          <Badge variant="outline" className="ml-2 border-blue-200 bg-blue-50 text-blue-700 text-[10px]">
                            Pago por medição
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{item.unidade_medida}</TableCell>
                      <TableCell className="text-right">
                        <Badge
                          variant={semSaldo ? 'destructive' : 'outline'}
                          className={cn(
                            !semSaldo && (saldoBaixo
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-secondary text-secondary-foreground'),
                          )}
                        >
                          {Number(item.saldo_disponivel).toFixed(2)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {formatarMoeda(item.valor_unitario)}
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        {selecionado ? (
                          <QuantidadeInput
                            value={itemReq?.quantidade_solicitada || 1}
                            max={Number(item.saldo_disponivel)}
                            onChange={(val) => handleAlterarQuantidade(item.id, val)}
                          />
                        ) : (
                          <span className="text-muted-foreground/50">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {selecionado ? formatarMoeda(itemReq?.valor_total || 0) : <span className="text-muted-foreground/50">—</span>}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              {itensRequisicao.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-border bg-muted/20">
                    <td colSpan={7} className="px-4 py-3 text-right text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      Total da Requisição
                    </td>
                    <td className="px-4 py-3 text-right text-base font-bold text-blue-600">
                      {formatarMoeda(calcularTotal())}
                    </td>
                  </tr>
                </tfoot>
              )}
            </Table>
          </div>
        )}
      </Card>

      {renderEmpenhoSelector()}
    </div>
  );
  };

  const renderEtapa2Dados = () => (
    <div className="space-y-6">
      {/* Resumo do que foi selecionado */}
      <Card className="bg-blue-50 border-blue-200">
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-600">
                <strong>{itensRequisicao.length}</strong> itens do contrato{' '}
                <strong>{contratoSelecionado?.numero_contrato}</strong>
              </p>
              <p className="text-lg font-bold text-blue-600">
                {formatarMoeda(calcularTotal())}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setEtapa(1)}>
              Editar Itens
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Formulário de Dados */}
      <Card>
        <CardHeader>
          <CardTitle>Dados da Requisição</CardTitle>
          <CardDescription>
            Preencha as informações complementares
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label>Tipo *</Label>
              <Select value={tipo} onValueChange={setTipo}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MATERIAL">Material de Consumo</SelectItem>
                  <SelectItem value="SERVICO">Serviço</SelectItem>
                  <SelectItem value="PERMANENTE">Bem Permanente</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Prioridade</Label>
              <Select value={prioridade} onValueChange={setPrioridade}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="BAIXA">Baixa</SelectItem>
                  <SelectItem value="NORMAL">Normal</SelectItem>
                  <SelectItem value="ALTA">Alta</SelectItem>
                  <SelectItem value="URGENTE">Urgente</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {renderSetorFields()}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label>Local de Entrega</Label>
              <Input
                value={localEntrega}
                onChange={(e) => setLocalEntrega(e.target.value)}
                placeholder="Ex: Sala 101, Bloco A"
              />
            </div>
            <div>
              <Label>Data de Necessidade</Label>
              <Input
                type="date"
                value={dataNecessidade}
                onChange={(e) => setDataNecessidade(e.target.value)}
              />
            </div>
          </div>

          {renderJustificativaField({
            placeholder: 'Descreva a necessidade e o motivo da solicitação...',
            rows: 3,
            modelos: MODELOS_JUSTIFICATIVA_REQUISICAO,
          })}

          <div>
            <Label>Observações</Label>
            <Textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              placeholder="Observações adicionais (opcional)"
              rows={2}
            />
          </div>
        </CardContent>
      </Card>

      {renderEmpenhoSelector()}
    </div>
  );

  // =========================================================================
  // ETAPA OS: Dados da Ordem de Serviço (substitui Itens + Dados para OS)
  // =========================================================================
  const renderEtapaOSDados = () => (
    <div className="space-y-6">
      <Card className="bg-indigo-50 border-indigo-200">
        <CardContent className="p-4">
          <div className="flex items-center gap-3">
            <Badge className="bg-indigo-100 text-indigo-800">Ordem de Serviço</Badge>
            <p className="text-sm text-indigo-700">
              Contrato <strong>{contratoSelecionado?.numero_contrato}</strong> — {contratoSelecionado ? getNomeFornecedor(contratoSelecionado) : ''}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Publicidade (Lei 12.232): gerar serviços SINAPRO/terceiros/mídia como itens da OS */}
      {contratoSelecionado?.remuneracao_publicidade && (
        <Card className="border-amber-200 bg-amber-50/40">
          <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
            <div className="text-sm">
              <p className="font-medium text-amber-900">Contrato de agência de publicidade</p>
              <p className="text-amber-800 mt-0.5">
                Adicione os serviços desta OS: SINAPRO (−{contratoSelecionado.remuneracao_publicidade.desconto_tabela_pct ?? 34}%),
                terceiros (+honorário) ou mídia (−{contratoSelecionado.remuneracao_publicidade.desconto_agencia_pct ?? 20}%).
                Os valores são calculados automaticamente.
              </p>
            </div>
            <Button type="button" onClick={() => setModalPublicidade(true)} className="bg-amber-600 hover:bg-amber-700">
              <Plus className="w-4 h-4 mr-2" /> Adicionar serviço de publicidade
            </Button>
          </CardContent>
        </Card>
      )}

      {contratoSelecionado?.remuneracao_publicidade && (
        <AdicionarServicoPublicidadeModal
          contratoId={contratoSelecionado.id}
          tabelaId={contratoSelecionado.tabela_referencia_id}
          remuneracao={contratoSelecionado.remuneracao_publicidade}
          open={modalPublicidade}
          onOpenChange={setModalPublicidade}
          onCreated={(novos) => {
            if (!novos?.length) return
            setItensCronograma((prev) => [...prev, ...novos])
            setModoOS('ORDEM_DEMANDA')
            setItensOSDemanda((prev) => [
              ...prev,
              ...novos.map((n: any) => ({ item_cronograma_id: n.id, quantidade_solicitada: Number(n.quantidade) || 1 })),
            ])
          }}
        />
      )}

      {alertaConciliacaoItens &&
        alertaConciliacaoItens.possui_itens &&
        (Math.abs(Number(alertaConciliacaoItens.diferenca || 0)) > 0.01 ||
          alertaConciliacaoItens.termos_pendentes?.length > 0) && (
          <div className="rounded-lg border-2 border-red-300 bg-red-50 p-4 text-red-900">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-5 w-5" />
              Atenção: valor global diferente da soma dos itens
            </div>
            <p className="mt-1 text-sm">
              Global: {formatarMoeda(alertaConciliacaoItens.valor_global)} · Itens:{' '}
              {formatarMoeda(alertaConciliacaoItens.total_itens)} · Diferença:{' '}
              {formatarMoeda(alertaConciliacaoItens.diferenca)}. Confirme o
              reajuste do aditivo antes de emitir o pedido ou a OS.
            </p>
            <Link
              href={`/orgao/contratos/${contratoSelecionado?.id}?tab=termos`}
              className="mt-2 inline-block text-sm font-medium underline"
            >
              Abrir conciliação do aditivo
            </Link>
          </div>
        )}

      {carregandoCronograma ? (
        <Card>
          <CardContent className="p-8 flex items-center justify-center gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Carregando itens do cronograma...</span>
          </CardContent>
        </Card>
      ) : usarItensCronograma ? (
        /* Fluxo com ItemCronograma: Ordem Global vs OS Parcial */
        <Card>
          <CardHeader>
            <CardTitle>Dados da Ordem de Serviço</CardTitle>
            <CardDescription>
              Contrato com medição por itens. Escolha o tipo de ordem e confira os itens.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>Tipo de Ordem *</Label>
              <div className="flex gap-6 mt-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="modoOS"
                    checked={modoOS === 'ORDEM_GLOBAL'}
                    onChange={() => handleAlterarModoOS('ORDEM_GLOBAL')}
                    className="h-4 w-4"
                  />
                  <span>Ordem Global</span>
                  <span className="text-sm text-gray-500">— Autoriza todos os itens conforme contrato</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="modoOS"
                    checked={modoOS === 'ORDEM_DEMANDA'}
                    onChange={() => handleAlterarModoOS('ORDEM_DEMANDA')}
                    className="h-4 w-4"
                  />
                  <span>OS Parcial</span>
                  <span className="text-sm text-gray-500">— Formaliza itens específicos do contrato</span>
                </label>
              </div>
            </div>

            {medicoesAprovadas.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={regularizarMedicao}
                    onChange={(e) => {
                      const marcado = e.target.checked;
                      setRegularizarMedicao(marcado);
                      if (!marcado) handleSelecionarMedicaoRegularizada(null);
                    }}
                  />
                  <span>
                    <span className="font-medium text-amber-900">
                      Esta OS regulariza uma medição já aprovada
                    </span>
                    <span className="block text-sm text-amber-800">
                      Use quando o fornecedor mediu antes da OS ser emitida: o saldo consumido por essa
                      medição volta a ficar disponível para esta OS.
                    </span>
                  </span>
                </label>
                {regularizarMedicao && (
                  <div className="mt-3">
                    <Label>Medição regularizada *</Label>
                    <Select
                      value={medicaoRegularizadaId}
                      onValueChange={handleSelecionarMedicaoRegularizada}
                    >
                      <SelectTrigger className="mt-1 bg-white">
                        <SelectValue placeholder="Selecione a medição aprovada" />
                      </SelectTrigger>
                      <SelectContent>
                        {medicoesAprovadas.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            {`Nº ${m.numero_medicao ?? '—'} · ${formatarDataSimples(m.periodo_inicio)} a ${formatarDataSimples(m.periodo_fim)} · ${formatarMoeda(Number(m.valor_medido || 0))}${m.nota_fiscal_numero ? ` · NF ${m.nota_fiscal_numero}` : ''}`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {!medicaoRegularizadaId && (
                      <p className="mt-1 text-sm text-amber-800">
                        Escolha a medição para liberar o saldo correspondente.
                      </p>
                    )}
                    {medicaoRegularizadaId && (
                      <p className="mt-2 text-sm text-amber-800">
                        As quantidades dos itens abaixo foram trazidas dessa medição — ajuste se
                        necessário. A coluna “Saldo” continua mostrando o saldo atual do contrato:
                        o que essa medição consumiu é devolvido ao salvar esta OS.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div>
              <Label>Itens do Contrato</Label>
              {modoOS === 'ORDEM_DEMANDA' && temItensControladosPorFuncionarios && (
                <div className="mt-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
                  Nos itens de mão de obra, informe o valor desejado. O sistema converte automaticamente
                  o valor em fração mensal e em dias-posto, considerando 30 dias por mês.
                </div>
              )}
              <div className="border rounded-lg overflow-hidden mt-2">
                <Table className="table-fixed">
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead className="w-20">Lote</TableHead>
                      <TableHead>Descrição</TableHead>
                      <TableHead className="w-24 text-right">Unidade</TableHead>
                      <TableHead className="w-28 text-right">Qtd contratada</TableHead>
                      <TableHead className="w-28 text-right">Qtd medida</TableHead>
                      <TableHead className="w-24 text-right">Saldo</TableHead>
                      <TableHead className="w-20 text-right">Meses</TableHead>
                      <TableHead className="w-28 text-right">Val. Mensal</TableHead>
                      <TableHead className="w-28 text-right">Valor unit.</TableHead>
                      {modoOS === 'ORDEM_DEMANDA' && itensCronograma.some(i => i.quantidade_meses != null) && (
                        <TableHead className="text-right">Meses sol.</TableHead>
                      )}
                      {modoOS === 'ORDEM_DEMANDA' && (
                        <TableHead className="text-right">Qtd solicitada</TableHead>
                      )}
                      {modoOS === 'ORDEM_DEMANDA' && temItensControladosPorFuncionarios && (
                        <TableHead className="w-36 text-right">Valor solicitado</TableHead>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {itensCronograma.map((item) => {
                      const comprometido = Number(comprometidoMap[item.id] || 0);
                      const saldo = Math.max(0, Number(item.quantidade) * (item.quantidade_meses ?? 1) - Number(item.quantidade_medida) - comprometido);
                      // Saldo editável: na regularização, o consumido pela medição volta a caber nesta OS
                      const saldoEditavel = saldo + quantidadeDevolvidaPelaMedicao(item.id);
                      const qtdContratada = item.quantidade_meses
                        ? Number(item.quantidade) * item.quantidade_meses
                        : Number(item.quantidade);
                      const demanda = itensOSDemanda.find(d => d.item_cronograma_id === item.id);
                      const qtdSolicitada = demanda?.quantidade_solicitada ?? saldo;
                      const controladoPorFuncionarios = itemControladoPorFuncionarios(item);
                      const valorSolicitado = qtdSolicitada * Number(item.valor_unitario);
                      const diasPosto = qtdSolicitada * 30;
                      const reservas = comprometidoDetalhes[item.id] || [];
                      return (
                        <TableRow key={item.id}>
                          <TableCell>{item.numero_item}</TableCell>
                          <TableCell>
                            {item.lote_numero != null
                              ? <Badge variant="outline">Lote {item.lote_numero}</Badge>
                              : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell className="max-w-[280px]">
                            <span className="whitespace-normal break-words text-sm">{item.descricao}</span>
                            {reservas.length > 0 && (
                              <div className="mt-1 text-xs text-amber-700">
                                Reservado em{' '}
                                {reservas.map((reserva, indice) => (
                                  <span key={reserva.requisicao_id}>
                                    {indice > 0 ? ', ' : ''}
                                    <Link
                                      className="underline"
                                      href={`/orgao/almoxarifado/requisicoes/nova?editar=${reserva.requisicao_id}`}
                                    >
                                      {reserva.numero}
                                    </Link>
                                  </span>
                                ))}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right">{item.unidade_medida}</TableCell>
                          <TableCell className="text-right">{qtdContratada}</TableCell>
                          <TableCell className="text-right">{Number(item.quantidade_medida)}</TableCell>
                          <TableCell className="text-right font-medium">{saldo}</TableCell>
                          <TableCell className="text-right">{item.quantidade_meses != null ? item.quantidade_meses : '-'}</TableCell>
                          <TableCell className="text-right">{formatarMoeda(item.valor_mensal ?? (() => { const ar = contratoSelecionado?.arredondar_calculo ?? true; const v = Number(item.quantidade) * Number(item.valor_unitario); return ar ? Math.round(v * 100) / 100 : Math.floor(v * 100) / 100; })())}</TableCell>
                          <TableCell className="text-right">{formatarMoeda(Number(item.valor_unitario))}</TableCell>
                          {modoOS === 'ORDEM_DEMANDA' && itensCronograma.some(i => i.quantidade_meses != null) ? (
                            <TableCell className="text-right">
                              {controladoPorFuncionarios ? (
                                <span className="text-xs text-muted-foreground">Por valor</span>
                              ) : item.quantidade_meses != null ? (() => {
                                const maxMeses = Number(item.quantidade) > 0 ? Math.floor(saldoEditavel / Number(item.quantidade)) : 0;
                                return (
                                  <MesesInput
                                    value={demanda?.meses_solicitados}
                                    maxMeses={maxMeses}
                                    onChange={(v) => handleAlterarMesesOSDemanda(item.id, v)}
                                  />
                                );
                              })() : <span className="text-muted-foreground text-sm">—</span>}
                            </TableCell>
                          ) : null}
                          {modoOS === 'ORDEM_DEMANDA' ? (
                            <TableCell className="text-right">
                              <QuantidadeInput
                                value={qtdSolicitada}
                                max={saldoEditavel}
                                onChange={(v) => handleAlterarQuantidadeOSDemanda(item.id, v)}
                                allowZero={true}
                              />
                              {controladoPorFuncionarios && qtdSolicitada > 0 && (
                                <div className="mt-1 whitespace-nowrap text-xs text-blue-700">
                                  {diasPosto.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} dias-posto
                                </div>
                              )}
                            </TableCell>
                          ) : null}
                          {modoOS === 'ORDEM_DEMANDA' && temItensControladosPorFuncionarios ? (
                            <TableCell className="text-right">
                              {controladoPorFuncionarios ? (
                                <ValorInput
                                  value={valorSolicitado}
                                  max={saldoEditavel * Number(item.valor_unitario)}
                                  onChange={(valor) => handleAlterarValorOSDemanda(item.id, valor)}
                                />
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                          ) : null}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>

            {renderSetorFields()}

            {renderJustificativaField({
              placeholder: 'Justificativa para emissão da OS...',
              rows: 2,
              modelos: MODELOS_JUSTIFICATIVA_OS,
            })}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label>Prioridade</Label>
                <Select value={prioridade} onValueChange={setPrioridade}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BAIXA">Baixa</SelectItem>
                    <SelectItem value="NORMAL">Normal</SelectItem>
                    <SelectItem value="ALTA">Alta</SelectItem>
                    <SelectItem value="URGENTE">Urgente</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label>Observações</Label>
              <Textarea
                value={observacoes}
                onChange={(e) => setObservacoes(e.target.value)}
                placeholder="Observações adicionais (opcional)"
                rows={2}
              />
            </div>
          </CardContent>
        </Card>
      ) : usarEtapasCronograma ? (
        /* Fluxo EtapaCronograma: Ordem Global vs OS Parcial */
        <Card>
          <CardHeader>
            <CardTitle>Dados da Ordem de Serviço</CardTitle>
            <CardDescription>
              Contrato com medição por etapas. Escolha o tipo de ordem e confira as etapas.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>Descrição / Objeto da OS *</Label>
              <Textarea
                value={descricaoOS}
                onChange={(e) => setDescricaoOS(e.target.value)}
                placeholder="Objeto do contrato (preenchido automaticamente)"
                rows={2}
              />
            </div>
            <div>
              <Label>Tipo de Ordem *</Label>
              <div className="flex gap-6 mt-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="modoOSEtapas"
                    checked={modoOS === 'ORDEM_GLOBAL'}
                    onChange={() => setModoOS('ORDEM_GLOBAL')}
                    className="h-4 w-4"
                  />
                  <span>Ordem Global</span>
                  <span className="text-sm text-gray-500">— Autoriza todas as etapas conforme contrato</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="modoOSEtapas"
                    checked={modoOS === 'ORDEM_DEMANDA'}
                    onChange={() => setModoOS('ORDEM_DEMANDA')}
                    className="h-4 w-4"
                  />
                  <span>OS Parcial</span>
                  <span className="text-sm text-gray-500">— Formaliza etapas específicas do contrato</span>
                </label>
              </div>
            </div>
            {medicoesAprovadas.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={regularizarMedicao}
                    onChange={(e) => {
                      const marcado = e.target.checked;
                      setRegularizarMedicao(marcado);
                      if (!marcado) handleAlterarMedicoesRegularizadas([]);
                    }}
                  />
                  <span>
                    <span className="font-medium text-amber-900">
                      Esta OS regulariza medição já aprovada
                    </span>
                    <span className="block text-sm text-amber-800">
                      Use quando as etapas foram medidas antes da OS ser emitida: o valor medido
                      nessas medições volta a ficar disponível para esta OS. As medições continuam
                      ligadas à OS que já tinham.
                    </span>
                  </span>
                </label>
                {regularizarMedicao && (
                  <div className="mt-3 space-y-1">
                    <Label>Medições regularizadas *</Label>
                    {medicoesAprovadas.map((m) => {
                      const marcada = medicoesRegularizadasIds.includes(m.id);
                      return (
                        <label key={m.id} className="flex items-center gap-2 text-sm cursor-pointer">
                          <input
                            type="checkbox"
                            className="h-4 w-4"
                            checked={marcada}
                            onChange={() =>
                              handleAlterarMedicoesRegularizadas(
                                marcada
                                  ? medicoesRegularizadasIds.filter((id) => id !== m.id)
                                  : [...medicoesRegularizadasIds, m.id],
                              )
                            }
                          />
                          <span>
                            {`Nº ${m.numero_medicao ?? '—'} · ${formatarDataSimples(m.periodo_inicio)} a ${formatarDataSimples(m.periodo_fim)} · ${formatarMoeda(Number(m.valor_medido || 0))}${m.nota_fiscal_numero ? ` · NF ${m.nota_fiscal_numero}` : ''}`}
                          </span>
                        </label>
                      );
                    })}
                    {medicoesRegularizadasIds.length === 0 ? (
                      <p className="text-sm text-amber-800">
                        Marque as medições em que as etapas desta OS foram medidas.
                      </p>
                    ) : (
                      <p className="pt-1 text-sm text-amber-800">
                        Os valores das etapas abaixo foram trazidos dessas medições — zere as etapas
                        que não fazem parte desta OS. A coluna “Saldo” mostra o saldo atual do
                        contrato: o que essas medições mediram é devolvido ao salvar esta OS.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
            <div>
              <Label>Etapas do Contrato</Label>
              <div className="border rounded-lg overflow-hidden mt-2">
                <Table className="table-fixed">
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>Descrição</TableHead>
                      <TableHead className="w-32 text-right">Valor previsto</TableHead>
                      <TableHead className="w-32 text-right">Valor executado</TableHead>
                      <TableHead className="w-28 text-right">Saldo</TableHead>
                      {modoOS === 'ORDEM_DEMANDA' && (
                        <TableHead className="text-right">Valor solicitado</TableHead>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {etapasOS.map((etapa: any) => {
                      const valorPrevisto = Number(etapa.valor_previsto || 0);
                      const valorExecutado = Number(etapa.valor_executado || 0);
                      const saldo = valorPrevisto - valorExecutado;
                      const limite = saldo + valorDevolvidoPelasMedicoes(etapa.id);
                      const demanda = etapasOSDemanda.find(d => d.etapa_id === etapa.id);
                      const valorSolicitado = demanda?.valor_solicitado ?? saldo;
                      return (
                        <TableRow key={etapa.id}>
                          <TableCell>{etapa.numero_etapa ?? etapa.ordem ?? '-'}</TableCell>
                          <TableCell className="max-w-[280px]">
                            <span className="whitespace-normal break-words text-sm">{etapa.descricao}</span>
                          </TableCell>
                          <TableCell className="text-right">{formatarMoeda(valorPrevisto)}</TableCell>
                          <TableCell className="text-right">{formatarMoeda(valorExecutado)}</TableCell>
                          <TableCell className="text-right font-medium">{formatarMoeda(saldo)}</TableCell>
                          {modoOS === 'ORDEM_DEMANDA' ? (
                            <TableCell className="text-right">
                              <Input
                                type="number"
                                min={0}
                                max={limite}
                                step={0.01}
                                value={valorSolicitado}
                                onChange={(e) => handleAlterarValorEtapaOSDemanda(etapa.id, parseFloat(e.target.value) || 0)}
                                className="w-28 text-right"
                              />
                            </TableCell>
                          ) : null}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
            {renderSetorFields()}
            {renderJustificativaField({
              placeholder: 'Justificativa para emissão da OS...',
              rows: 2,
              modelos: MODELOS_JUSTIFICATIVA_OS,
            })}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label>Prioridade</Label>
                <Select value={prioridade} onValueChange={setPrioridade}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BAIXA">Baixa</SelectItem>
                    <SelectItem value="NORMAL">Normal</SelectItem>
                    <SelectItem value="ALTA">Alta</SelectItem>
                    <SelectItem value="URGENTE">Urgente</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label>Observações</Label>
              <Textarea
                value={observacoes}
                onChange={(e) => setObservacoes(e.target.value)}
                placeholder="Observações adicionais (opcional)"
                rows={2}
              />
            </div>
          </CardContent>
        </Card>
      ) : (
        /* Fluxo obras: formulário tradicional */
        <Card>
          <CardHeader>
            <CardTitle>Dados da Ordem de Serviço</CardTitle>
            <CardDescription>
              Preencha as informações da OS que autoriza o início da execução da obra/serviço
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>Descrição / Objeto da OS *</Label>
              <Textarea
                value={descricaoOS}
                onChange={(e) => setDescricaoOS(e.target.value)}
                placeholder="Ex: Execução da obra de reforma do prédio sede conforme projeto básico"
                rows={3}
              />
            </div>

            {renderSetorFields()}

            {renderJustificativaField({
              placeholder: 'Justificativa para emissão da OS...',
              rows: 2,
              modelos: MODELOS_JUSTIFICATIVA_OBRA,
            })}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label>Local de Execução</Label>
                <Input
                  value={localExecucao}
                  onChange={(e) => setLocalExecucao(e.target.value)}
                  placeholder="Endereço ou local da obra"
                />
              </div>
              <div>
                <Label>Prioridade</Label>
                <Select value={prioridade} onValueChange={setPrioridade}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BAIXA">Baixa</SelectItem>
                    <SelectItem value="NORMAL">Normal</SelectItem>
                    <SelectItem value="ALTA">Alta</SelectItem>
                    <SelectItem value="URGENTE">Urgente</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label>Fiscal do Contrato</Label>
              <Input
                value={fiscalNome}
                onChange={(e) => setFiscalNome(e.target.value)}
                placeholder="Nome do fiscal"
              />
            </div>

            <div>
              <Label>Observações</Label>
              <Textarea
                value={observacoes}
                onChange={(e) => setObservacoes(e.target.value)}
                placeholder="Observações adicionais (opcional)"
                rows={2}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {renderEmpenhoSelector()}
    </div>
  );

  const renderEtapa3Resumo = () => (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-green-600" />
            Resumo da Requisição
          </CardTitle>
          <CardDescription>
            Confira os dados antes de finalizar
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Contrato */}
          <div className="p-4 bg-gray-50 rounded-lg">
            <h4 className="font-medium mb-2">Contrato</h4>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <span className="text-gray-500">Número:</span>{' '}
                <strong>{contratoSelecionado?.numero_contrato}</strong>
              </div>
              <div>
                <span className="text-gray-500">Fornecedor:</span>{' '}
                <strong>{contratoSelecionado ? getNomeFornecedor(contratoSelecionado) : '-'}</strong>
              </div>
              <div>
                <span className="text-gray-500">{getLabelValorContrato(contratoSelecionado)}:</span>{' '}
                <strong>{formatarMoeda(contratoSelecionado ? getValorBaseContrato(contratoSelecionado) : 0)}</strong>
              </div>
              <div>
                <span className="text-gray-500">Saldo Disponível:</span>{' '}
                <strong className="text-green-600">{contratoSelecionado ? formatarMoeda(getSaldo(contratoSelecionado)) : '-'}</strong>
              </div>
            </div>
          </div>

          {/* Dados */}
          <div className="p-4 bg-gray-50 rounded-lg">
            <h4 className="font-medium mb-2">{isOS ? 'Dados da OS' : 'Dados'}</h4>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <span className="text-gray-500">Tipo:</span>{' '}
                <Badge className={isOS ? 'bg-indigo-100 text-indigo-800' : ''}>
                  {isOS ? 'Ordem de Serviço' : tipo === 'MATERIAL' ? 'Material' : tipo === 'SERVICO' ? 'Serviço' : tipo}
                </Badge>
              </div>
              <div>
                <span className="text-gray-500">Setor:</span>{' '}
                <strong>{setorSolicitante}</strong>
              </div>
              <div>
                <span className="text-gray-500">Prioridade:</span>{' '}
                <Badge className={
                  prioridade === 'URGENTE' ? 'bg-red-100 text-red-600' :
                  prioridade === 'ALTA' ? 'bg-orange-100 text-orange-600' :
                  prioridade === 'NORMAL' ? 'bg-blue-100 text-blue-600' :
                  'bg-gray-100 text-gray-600'
                }>
                  {prioridade}
                </Badge>
              </div>
              {isOS && usarItensCronograma && modoOS && (
                <div className="col-span-2">
                  <span className="text-gray-500">Tipo de Ordem:</span>{' '}
                  <strong>{modoOS === 'ORDEM_GLOBAL' ? 'Ordem Global' : 'OS Parcial'}</strong>
                </div>
              )}
              {isOS && !usarItensCronograma && descricaoOS && (
                <div className="col-span-2">
                  <span className="text-gray-500">Objeto da OS:</span>{' '}
                  <strong>{descricaoOS}</strong>
                </div>
              )}
              {isOS && localExecucao && (
                <div className="col-span-2">
                  <span className="text-gray-500">Local de Execução:</span>{' '}
                  <strong>{localExecucao}</strong>
                </div>
              )}
              {isOS && (dataInicioPrevista || dataFimPrevista || prazoExecucaoDias) && (
                <div className="col-span-2 flex gap-4">
                  {dataInicioPrevista && <span><span className="text-gray-500">Início:</span> <strong>{formatarData(dataInicioPrevista)}</strong></span>}
                  {dataFimPrevista && <span><span className="text-gray-500">Fim:</span> <strong>{formatarData(dataFimPrevista)}</strong></span>}
                  {prazoExecucaoDias && <span><span className="text-gray-500">Prazo:</span> <strong>{prazoExecucaoDias} dias</strong></span>}
                </div>
              )}
              {isOS && (responsavelTecnico || fiscalNome) && (
                <div className="col-span-2 flex gap-4">
                  {responsavelTecnico && <span><span className="text-gray-500">Resp. Técnico:</span> <strong>{responsavelTecnico}</strong></span>}
                  {fiscalNome && <span><span className="text-gray-500">Fiscal:</span> <strong>{fiscalNome}</strong></span>}
                </div>
              )}
              {empenhosSelecionados.size > 0 && (
                <div className="col-span-2">
                  <span className="text-gray-500">Empenho{empenhosSelecionados.size > 1 ? 's' : ''}:</span>{' '}
                  <strong>{Array.from(empenhosSelecionados).join(', ')}</strong>
                </div>
              )}
              {!isOS && localEntrega && (
                <div className="col-span-2">
                  <span className="text-gray-500">Local de Entrega:</span>{' '}
                  <strong>{localEntrega}</strong>
                </div>
              )}
              <div className="col-span-2">
                <span className="text-gray-500">Justificativa:</span>{' '}
                <strong>{justificativa}</strong>
              </div>
            </div>
          </div>

          {/* Itens da OS (quando usarItensCronograma) */}
          {isOS && usarItensCronograma && itensCronograma.length > 0 && (() => {
            const itensResumo = modoOS === 'ORDEM_DEMANDA'
              ? itensCronograma.filter(item => {
                  const d = itensOSDemanda.find(d => d.item_cronograma_id === item.id);
                  return (d?.quantidade_solicitada ?? 0) > 0;
                })
              : itensCronograma;
            return (
            <div>
              <h4 className="font-medium mb-2">Itens da OS ({itensResumo.length})</h4>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Descrição</TableHead>
                    <TableHead className="text-right">Unidade</TableHead>
                    <TableHead className="text-right">Qtd solicitada</TableHead>
                    <TableHead className="text-right">Meses</TableHead>
                    <TableHead className="text-right">Val. Mensal</TableHead>
                    <TableHead className="text-right">Valor unit.</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {itensResumo.map((item) => {
                    const saldo = Number(item.quantidade) * (item.quantidade_meses ?? 1) - Number(item.quantidade_medida);
                    const demanda = itensOSDemanda.find(d => d.item_cronograma_id === item.id);
                    const qtd = modoOS === 'ORDEM_GLOBAL' ? saldo : (demanda?.quantidade_solicitada ?? 0);
                    const _ar = contratoSelecionado?.arredondar_calculo ?? true;
                    const _apR = (v: number) => _ar ? Math.round(v * 100) / 100 : Math.floor(v * 100) / 100;
                    const vlMensal = item.valor_mensal ?? _apR(Number(item.quantidade) * Number(item.valor_unitario));
                    const total = modoOS === 'ORDEM_DEMANDA'
                      ? _apR(qtd * Number(item.valor_unitario))
                      : (item.quantidade_meses ? _apR(vlMensal * item.quantidade_meses) : _apR(qtd * Number(item.valor_unitario)));
                    return (
                      <TableRow key={item.id}>
                        <TableCell>{item.numero_item}</TableCell>
                        <TableCell className="whitespace-normal break-words">
                          {item.descricao}
                          {/^(SINAPRO|Terceiros|Mídia)/.test((item as any).observacoes || '') && (
                            <p className="text-xs text-gray-500 mt-0.5">{(item as any).observacoes}</p>
                          )}
                        </TableCell>
                        <TableCell className="text-right">{item.unidade_medida}</TableCell>
                        <TableCell className="text-right">
                          {String(item.unidade_medida || '').toUpperCase() === 'MENSAL' && qtd > 0 && Math.abs(qtd - Math.round(qtd)) > 0.0001
                            ? `${Math.round(qtd * 30)} dias`
                            : qtd.toLocaleString('pt-BR')}
                        </TableCell>
                        <TableCell className="text-right">
                          {modoOS === 'ORDEM_DEMANDA'
                            ? (demanda?.meses_solicitados ?? '-')
                            : (item.quantidade_meses != null ? item.quantidade_meses : '-')}
                        </TableCell>
                        <TableCell className="text-right">{formatarMoeda(vlMensal)}</TableCell>
                        <TableCell className="text-right">{formatarMoeda(Number(item.valor_unitario))}</TableCell>
                        <TableCell className="text-right font-medium">{formatarMoeda(total)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <div className="mt-2 p-3 bg-indigo-50 rounded-lg text-sm text-indigo-800">
                <strong>Total estimado:</strong>{' '}
                {formatarMoeda(itensResumo.reduce((s, i) => {
                  const saldo = Number(i.quantidade) * (i.quantidade_meses ?? 1) - Number(i.quantidade_medida);
                  const d = itensOSDemanda.find(x => x.item_cronograma_id === i.id);
                  const q = modoOS === 'ORDEM_GLOBAL' ? saldo : (d?.quantidade_solicitada ?? 0);
                  const _ar2 = contratoSelecionado?.arredondar_calculo ?? true;
                  const _ap2 = (v: number) => _ar2 ? Math.round(v * 100) / 100 : Math.floor(v * 100) / 100;
                  const vlMensal = i.valor_mensal ?? _ap2(Number(i.quantidade) * Number(i.valor_unitario));
                  return s + (modoOS === 'ORDEM_DEMANDA'
                    ? _ap2(q * Number(i.valor_unitario))
                    : (i.quantidade_meses ? _ap2(vlMensal * i.quantidade_meses) : _ap2(q * Number(i.valor_unitario))));
                }, 0))}
              </div>
            </div>
            );
          })()}

          {/* Etapas do cronograma (OS com etapas) */}
          {isOS && usarEtapasCronograma && etapasOS.length > 0 && (
            <div>
              <h4 className="font-medium mb-2">
                Etapas Autorizadas ({etapasOS.length}) — {modoOS === 'ORDEM_GLOBAL' ? 'Ordem Global (100%)' : 'OS Parcial'}
              </h4>
              <Table className="table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Descrição</TableHead>
                    <TableHead className="text-right">%</TableHead>
                    <TableHead className="text-right">Valor Previsto</TableHead>
                    <TableHead className="text-right">Total Autorizado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {etapasOS
                    // OS parcial: só as etapas pedidas, com o valor informado na tela
                    .filter(etapa => modoOS === 'ORDEM_GLOBAL' || Number(etapasOSDemanda.find(d => d.etapa_id === etapa.id)?.valor_solicitado ?? 0) > 0)
                    .map((etapa, idx) => {
                    const demanda = etapasOSDemanda.find(d => d.etapa_id === etapa.id);
                    const valorPrevisto = Number(etapa.valor_previsto ?? 0);
                    const total = modoOS === 'ORDEM_GLOBAL' ? valorPrevisto : Number(demanda?.valor_solicitado ?? 0);
                    const perc = modoOS === 'ORDEM_GLOBAL'
                      ? 100
                      : valorPrevisto > 0 ? Math.round((total / valorPrevisto) * 10000) / 100 : 0;
                    return (
                      <TableRow key={etapa.id}>
                        <TableCell>{etapa.numero_etapa ?? idx + 1}</TableCell>
                        <TableCell className="whitespace-normal break-words">{etapa.descricao}</TableCell>
                        <TableCell className="text-right">{perc}%</TableCell>
                        <TableCell className="text-right">{formatarMoeda(valorPrevisto)}</TableCell>
                        <TableCell className="text-right font-medium">{formatarMoeda(total)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <div className="mt-2 p-3 bg-indigo-50 rounded-lg text-sm text-indigo-800">
                <strong>Total autorizado:</strong>{' '}
                {formatarMoeda(etapasOS.reduce((s, etapa) => {
                  const demanda = etapasOSDemanda.find(d => d.etapa_id === etapa.id);
                  if (modoOS === 'ORDEM_DEMANDA') return s + Number(demanda?.valor_solicitado ?? 0);
                  return s + Number(etapa.valor_previsto ?? 0);
                }, 0))}
              </div>
            </div>
          )}

          {/* Itens (apenas para requisição normal) */}
          {!isOS && (
            <>
              <div>
                <h4 className="font-medium mb-2">Itens ({itensRequisicao.length})</h4>
                <Table className="table-fixed">
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>Descrição</TableHead>
                      <TableHead className="text-right">Qtd</TableHead>
                      <TableHead className="text-right">Valor Unit.</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {itensRequisicao.map((item, index) => (
                      <TableRow key={item.item_contrato_id}>
                        <TableCell>{index + 1}</TableCell>
                        <TableCell className="whitespace-normal break-words">
                          {item.descricao}
                        </TableCell>
                        <TableCell className="text-right">
                          {item.quantidade_solicitada} {item.unidade_medida}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatarMoeda(item.valor_unitario)}
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {formatarMoeda(item.valor_total)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Total */}
              <div className="p-4 bg-green-50 rounded-lg flex items-center justify-between">
                <span className="text-lg font-medium">Valor Total da Requisição</span>
                <span className="text-2xl font-bold text-green-700">
                  {formatarMoeda(calcularTotal())}
                </span>
              </div>

              {/* Alerta sobre saldo */}
              <div className="p-4 bg-yellow-50 border border-yellow-200 rounded-lg flex items-start gap-3">
                <AlertCircle className="h-5 w-5 text-yellow-600 mt-0.5" />
                <div className="text-sm text-yellow-800">
                  <strong>Importante:</strong> Ao criar a requisição, o saldo será{' '}
                  <strong>reservado imediatamente</strong> no contrato.
                </div>
              </div>
            </>
          )}

          {/* Alerta OS */}
          {isOS && (
            <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-lg flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-indigo-600 mt-0.5" />
              <div className="text-sm text-indigo-800">
                <strong>Ordem de Serviço:</strong> Após enviar para autorização, a OS será analisada pelo gestor.
                Uma vez autorizada, as medições poderão ser registradas no contrato.
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Modal de Recuperação de Rascunho */}
      <Dialog open={showRecuperarRascunho} onOpenChange={setShowRecuperarRascunho}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RotateCcw className="h-5 w-5 text-blue-600" />
              Rascunho Encontrado
            </DialogTitle>
            <DialogDescription>
              Encontramos um rascunho de requisição não finalizado.
            </DialogDescription>
          </DialogHeader>
          
          {rascunhoSalvo && (
            <div className="bg-blue-50 p-4 rounded-lg space-y-2">
              <p className="text-sm">
                <strong>Salvo em:</strong> {formatarDataHora(rascunhoSalvo.savedAt)}
              </p>
              {rascunhoSalvo.contratoId && (() => {
                const contrato = contratos.find(c => c.id === rascunhoSalvo.contratoId);
                return (
                  <p className="text-sm">
                    <strong>Contrato:</strong>{' '}
                    {contrato 
                      ? `${contrato.numero_contrato} - ${getNomeFornecedor(contrato)}`
                      : 'Carregando...'}
                  </p>
                );
              })()}
              {rascunhoSalvo.itensRequisicao.length > 0 && (
                <>
                  <p className="text-sm">
                    <strong>Itens:</strong> {rascunhoSalvo.itensRequisicao.length}
                  </p>
                  <p className="text-sm font-medium text-blue-700">
                    <strong>Valor Total:</strong>{' '}
                    {formatarMoeda(rascunhoSalvo.itensRequisicao.reduce((total, item) => total + (item.valor_total || 0), 0))}
                  </p>
                </>
              )}
              {rascunhoSalvo.setorSolicitante && (
                <p className="text-sm">
                  <strong>Setor:</strong> {rascunhoSalvo.setorSolicitante}
                </p>
              )}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => {
                limparRascunhoLocal();
                setShowRecuperarRascunho(false);
              }}
            >
              <Trash2 className="h-4 w-4 mr-2" />
              Descartar
            </Button>
            <Button
              onClick={() => rascunhoSalvo && aplicarRascunho(rascunhoSalvo)}
            >
              <RotateCcw className="h-4 w-4 mr-2" />
              Continuar Rascunho
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/orgao/almoxarifado/requisicoes">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Voltar
            </Link>
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">
              {isOS ? 'Nova Autorização de Início (OS)' : 'Nova Requisição'}
            </h1>
            <p className="text-gray-500 mt-1">
              {isOS 
                ? 'Emita uma Ordem de Serviço para autorizar o início de obras ou serviços por medição.'
                : 'Preencha os dados abaixo para solicitar materiais ou serviços do almoxarifado/contrato.'}
            </p>
          </div>
        </div>
        {ultimoSalvamento && (
          <div className="text-sm text-gray-500 flex items-center">
            <Save className="h-4 w-4 mr-2" />
            Salvo localmente às {ultimoSalvamento.toLocaleTimeString('pt-BR')}
          </div>
        )}
      </div>

      {/* Progress Steps */}
      <StepProgress currentStep={etapa} steps={STEPS} />

      {/* Conteúdo da Etapa */}
      {etapa === 0 && renderEtapa0Contrato()}
      {isOS ? (
        <>
          {etapa === 1 && renderEtapaOSDados()}
          {etapa === 2 && renderEtapa3Resumo()}
        </>
      ) : (
        <>
          {etapa === 1 && renderEtapa1Itens()}
          {etapa === 2 && renderEtapa2Dados()}
          {etapa === 3 && renderEtapa3Resumo()}
        </>
      )}

      {/* Navegação */}
      <div className="flex items-center justify-between pt-4 border-t">
        <Button
          variant="outline"
          onClick={handleEtapaAnterior}
          disabled={etapa === 0}
          className="transition-all"
        >
          <ArrowLeft className="h-4 w-4 mr-2" />
          Voltar
        </Button>

        <div className="flex items-center gap-4">
          {/* Totais rápidos quando há itens selecionados */}
          {!isOS && itensRequisicao.length > 0 && (
            <div className="flex items-center gap-4 mr-2">
              <div className="text-right">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Itens</p>
                <p className="text-base font-bold leading-none">{itensRequisicao.length}</p>
              </div>
              <div className="w-px h-8 bg-border" />
              <div className="text-right">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide font-medium">Total</p>
                <p className="text-base font-bold text-orange-600 leading-none">{formatarMoeda(calcularTotal())}</p>
              </div>
            </div>
          )}

          {etapa < STEPS.length - 1 ? (
            <Button size="lg" onClick={handleProximaEtapa} className="transition-all">
              Próximo
              <ArrowRight className="h-4 w-4 ml-2" />
            </Button>
          ) : (
            <>
              <Button 
                variant="outline"
                onClick={() => handleSalvar(false)}
                disabled={salvando}
              >
                {salvando ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Save className="h-4 w-4 mr-2" />
                )}
                Salvar Rascunho
              </Button>
              <Button 
                onClick={() => handleSalvar(true)}
                disabled={salvando}
              >
                {salvando ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Send className="h-4 w-4 mr-2" />
                )}
                Enviar para Autorização
              </Button>
            </>
          )}
        </div>
      </div>


      {/* Diálogo de confirmação de alertas de empenho */}
      <Dialog open={confirmacaoEmpenho.aberto} onOpenChange={(open) => {
        if (!open) setConfirmacaoEmpenho({ aberto: false, mensagens: [], enviarParaAutorizacao: false });
      }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Conferência com o Portal da Transparência
            </DialogTitle>
            <DialogDescription>
              É só um aviso, o pedido não está bloqueado. O sistema consultou os empenhos publicados pelo órgão e encontrou o seguinte:
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            {confirmacaoEmpenho.mensagens.map((msg, i) => (
              <div key={i} className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{msg}</span>
              </div>
            ))}
            <p className="text-xs text-gray-500 mt-2">
              Você pode prosseguir normalmente: o pedido é criado sem empenho vinculado, e o vínculo pode ser feito depois. Para informar o número agora, clique em Voltar.
            </p>
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setConfirmacaoEmpenho({ aberto: false, mensagens: [], enviarParaAutorizacao: false })}
            >
              Voltar
            </Button>
            <Button
              onClick={() => {
                const enviar = confirmacaoEmpenho.enviarParaAutorizacao;
                setConfirmacaoEmpenho({ aberto: false, mensagens: [], enviarParaAutorizacao: false });
                pularVerificacaoEmpenho.current = true;
                handleSalvar(enviar);
              }}
            >
              {confirmacaoEmpenho.enviarParaAutorizacao ? 'Prosseguir e Enviar' : 'Prosseguir e Salvar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function NovaRequisicaoPage() {
  return (
    <ModuleGuard modulo={ModuloSistema.ALMOXARIFADO}>
      <NovaRequisicaoForm />
    </ModuleGuard>
  );
}
