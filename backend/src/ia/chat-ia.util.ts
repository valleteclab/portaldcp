import Anthropic from '@anthropic-ai/sdk';

/**
 * Porta única das chamadas de IA em formato "chat completions" (OpenAI).
 *
 * O provedor é escolhido no Admin → Configurações de IA:
 * - OPENROUTER: o pedido vai como está para o OpenRouter (comportamento antigo);
 * - ANTHROPIC: o pedido é convertido para a API Messages da Anthropic e a
 *   resposta volta no mesmo formato OpenAI, para quem chama não mudar nada.
 *
 * Quem chama recebe um `Response` comum: `ok`, `status`, `json()`, `text()`.
 */

export type ProvedorIa = 'OPENROUTER' | 'ANTHROPIC';

export interface ConfigChatIa {
  provedor: ProvedorIa;
  /** Chave do OpenRouter (Admin ou OPENROUTER_API_KEY) */
  openRouterApiKey: string | null;
  /** Chave da Anthropic (Admin ou ANTHROPIC_API_KEY) */
  anthropicApiKey: string | null;
  /** Modelo usado quando o provedor é a Anthropic (o `model` do pedido é do OpenRouter) */
  anthropicModelo: string;
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

/** Pedido no formato chat completions (só o que o sistema usa) */
export interface PedidoChat {
  model?: string;
  messages: Array<{
    role: 'system' | 'user' | 'assistant' | 'tool' | string;
    content: any;
    tool_calls?: Array<{ id: string; type?: string; function: { name: string; arguments: string } }>;
    tool_call_id?: string;
    name?: string;
  }>;
  tools?: Array<{ type: string; function: { name: string; description?: string; parameters?: Record<string, unknown> } }>;
  tool_choice?: 'auto' | 'none' | 'required' | { type: string; function: { name: string } };
  temperature?: number;
  max_tokens?: number;
  [outros: string]: unknown;
}

/** Converte uma parte de conteúdo OpenAI em bloco da Anthropic (null = descartar) */
function blocoAnthropic(parte: any): any | null {
  if (parte == null) return null;
  if (typeof parte === 'string') return parte.trim() ? { type: 'text', text: parte } : null;
  if (parte.type === 'text') {
    if (!String(parte.text ?? '').trim()) return null;
    return { type: 'text', text: String(parte.text), ...(parte.cache_control ? { cache_control: parte.cache_control } : {}) };
  }
  if (parte.type === 'image_url') {
    const url: string = typeof parte.image_url === 'string' ? parte.image_url : parte.image_url?.url;
    const m = /^data:([^;]+);base64,(.*)$/s.exec(url || '');
    if (m) return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
    return url ? { type: 'image', source: { type: 'url', url } } : null;
  }
  // 'document' (PDF), 'image' e demais blocos já no formato da Anthropic
  return parte;
}

function blocosDoConteudo(conteudo: any): any[] {
  if (conteudo == null) return [];
  if (Array.isArray(conteudo)) return conteudo.map(blocoAnthropic).filter(Boolean);
  const b = blocoAnthropic(conteudo);
  return b ? [b] : [];
}

function converterToolChoice(tc: PedidoChat['tool_choice']): any {
  if (!tc) return undefined;
  if (tc === 'auto') return { type: 'auto' };
  if (tc === 'none') return { type: 'none' };
  if (tc === 'required') return { type: 'any' };
  if (typeof tc === 'object' && tc.function?.name) return { type: 'tool', name: tc.function.name };
  return undefined;
}

/**
 * Pedido chat completions → parâmetros da API Messages.
 * A temperatura não vai: os modelos novos da Anthropic recusam ou ignoram o
 * ajuste, e o padrão deles já serve para extração e redação.
 */
export function pedidoParaAnthropic(pedido: PedidoChat, modelo: string): Record<string, any> {
  const system: any[] = [];
  const messages: Array<{ role: 'user' | 'assistant'; content: any[] }> = [];

  const empilhar = (role: 'user' | 'assistant', blocos: any[]) => {
    if (blocos.length === 0) return;
    const ultima = messages[messages.length - 1];
    // A API exige alternância user/assistant: mensagens seguidas do mesmo papel viram uma só
    if (ultima && ultima.role === role) ultima.content.push(...blocos);
    else messages.push({ role, content: [...blocos] });
  };

  for (const msg of pedido.messages || []) {
    if (msg.role === 'system') {
      system.push(...blocosDoConteudo(msg.content));
    } else if (msg.role === 'tool') {
      const texto = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? '');
      empilhar('user', [{ type: 'tool_result', tool_use_id: msg.tool_call_id, content: texto || '(vazio)' }]);
    } else if (msg.role === 'assistant') {
      const blocos = blocosDoConteudo(msg.content);
      for (const tc of msg.tool_calls || []) {
        let input: unknown = {};
        try {
          input = JSON.parse(tc.function?.arguments || '{}');
        } catch {
          input = {};
        }
        blocos.push({ type: 'tool_use', id: tc.id, name: tc.function?.name, input });
      }
      empilhar('assistant', blocos);
    } else {
      empilhar('user', blocosDoConteudo(msg.content));
    }
  }

  // A conversa precisa começar pelo usuário
  if (messages.length > 0 && messages[0].role === 'assistant') {
    messages.unshift({ role: 'user', content: [{ type: 'text', text: '(início da conversa)' }] });
  }

  const params: Record<string, any> = {
    model: modelo,
    max_tokens: pedido.max_tokens ?? 4000,
    messages,
  };
  if (system.length > 0) params.system = system;
  if (pedido.tools?.length) {
    params.tools = pedido.tools.map((t) => ({
      name: t.function.name,
      description: t.function.description || '',
      input_schema: t.function.parameters || { type: 'object', properties: {} },
    }));
    const tc = converterToolChoice(pedido.tool_choice);
    if (tc) params.tool_choice = tc;
  }
  return params;
}

const FIM_PARA_OPENAI: Record<string, string> = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  max_tokens: 'length',
  tool_use: 'tool_calls',
  refusal: 'content_filter',
};

/** Resposta da API Messages → resposta chat completions */
export function respostaAnthropicParaOpenAi(msg: any): Record<string, any> {
  const blocos: any[] = Array.isArray(msg?.content) ? msg.content : [];
  const texto = blocos.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const toolCalls = blocos
    .filter((b) => b.type === 'tool_use')
    .map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
  return {
    id: msg?.id,
    model: msg?.model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: texto || (toolCalls.length ? null : ''),
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: FIM_PARA_OPENAI[msg?.stop_reason] || msg?.stop_reason || 'stop',
      },
    ],
    usage: {
      prompt_tokens: msg?.usage?.input_tokens ?? 0,
      completion_tokens: msg?.usage?.output_tokens ?? 0,
    },
  };
}

function respostaJson(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });
}

/**
 * Envia o pedido ao provedor escolhido e devolve um `Response` no formato do OpenRouter.
 * Sem chave do provedor escolhido, lança erro (como antes, sem a chave do OpenRouter).
 */
export async function chamarChatIa(
  cfg: ConfigChatIa,
  pedido: PedidoChat,
  opcoes: { sinal?: AbortSignal; titulo?: string } = {},
): Promise<Response> {
  if (cfg.provedor === 'ANTHROPIC') {
    if (!cfg.anthropicApiKey) {
      throw new Error('API Key da Anthropic não configurada. Configure em Admin → Configurações de IA.');
    }
    const client = new Anthropic({ apiKey: cfg.anthropicApiKey });
    try {
      const msg = await client.messages
        .stream(pedidoParaAnthropic(pedido, cfg.anthropicModelo) as any, { signal: opcoes.sinal })
        .finalMessage();
      return respostaJson(respostaAnthropicParaOpenAi(msg));
    } catch (error: any) {
      if (error instanceof Anthropic.APIError) {
        return new Response(`Anthropic: ${error.message}`, { status: error.status || 500 });
      }
      throw error;
    }
  }

  if (!cfg.openRouterApiKey) {
    throw new Error('API Key de IA não configurada. Configure em Admin → Configurações de IA.');
  }
  return fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.openRouterApiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://portaldcp.com.br',
      'X-Title': opcoes.titulo || 'Portal DCP',
      'anthropic-beta': 'prompt-caching-1',
    },
    body: JSON.stringify(pedido),
    ...(opcoes.sinal ? { signal: opcoes.sinal } : {}),
  });
}
