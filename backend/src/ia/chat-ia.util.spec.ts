import { chamarChatIa, pedidoParaAnthropic, respostaAnthropicParaOpenAi } from './chat-ia.util';

describe('pedidoParaAnthropic', () => {
  it('leva o system para fora das mensagens e mantém o cache_control', () => {
    const p = pedidoParaAnthropic(
      {
        model: 'anthropic/claude-haiku-4-5',
        messages: [
          { role: 'system', content: [{ type: 'text', text: 'Regras', cache_control: { type: 'ephemeral' } }] },
          { role: 'user', content: 'Oi' },
        ],
        temperature: 0.3,
        max_tokens: 900,
      },
      'claude-haiku-5-5',
    );
    expect(p.model).toBe('claude-haiku-5-5');
    expect(p.max_tokens).toBe(900);
    expect(p.temperature).toBeUndefined();
    expect(p.system).toEqual([{ type: 'text', text: 'Regras', cache_control: { type: 'ephemeral' } }]);
    expect(p.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Oi' }] }]);
  });

  it('converte imagem em data URL e junta mensagens seguidas do mesmo papel', () => {
    const p = pedidoParaAnthropic(
      {
        messages: [
          { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }] },
          { role: 'user', content: 'Leia a página' },
        ],
      },
      'm',
    );
    expect(p.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } },
          { type: 'text', text: 'Leia a página' },
        ],
      },
    ]);
  });

  it('converte ferramentas, escolha forçada e o vai e volta de tool_calls', () => {
    const p = pedidoParaAnthropic(
      {
        messages: [
          { role: 'user', content: 'Quantas OS?' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'listar_os', arguments: '{"status":"ABERTA"}' } }],
          },
          { role: 'tool', tool_call_id: 'call_1', content: '3 OS', name: 'listar_os' },
        ],
        tools: [{ type: 'function', function: { name: 'listar_os', description: 'Lista', parameters: { type: 'object', properties: {} } } }],
        tool_choice: { type: 'function', function: { name: 'listar_os' } },
      },
      'm',
    );
    expect(p.tools).toEqual([{ name: 'listar_os', description: 'Lista', input_schema: { type: 'object', properties: {} } }]);
    expect(p.tool_choice).toEqual({ type: 'tool', name: 'listar_os' });
    expect(p.messages[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'call_1', name: 'listar_os', input: { status: 'ABERTA' } }],
    });
    expect(p.messages[2]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '3 OS' }],
    });
  });

  it('conversa que começa pelo assistente ganha uma abertura do usuário', () => {
    const p = pedidoParaAnthropic({ messages: [{ role: 'assistant', content: 'Olá!' }, { role: 'user', content: 'Oi' }] }, 'm');
    expect(p.messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('PDF já no formato document passa direto', () => {
    const doc = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' } };
    const p = pedidoParaAnthropic({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Extraia' }, doc] }] }, 'm');
    expect(p.messages[0].content[1]).toEqual(doc);
  });
});

describe('respostaAnthropicParaOpenAi', () => {
  it('texto e motivo de parada', () => {
    const r = respostaAnthropicParaOpenAi({
      id: 'msg_1',
      model: 'claude-haiku-5-5',
      content: [{ type: 'text', text: 'OK' }],
      stop_reason: 'max_tokens',
      usage: { input_tokens: 10, output_tokens: 2 },
    });
    expect(r.model).toBe('claude-haiku-5-5');
    expect(r.choices[0].message.content).toBe('OK');
    expect(r.choices[0].finish_reason).toBe('length');
    expect(r.usage).toEqual({ prompt_tokens: 10, completion_tokens: 2 });
  });

  it('tool_use vira tool_calls com argumentos em texto JSON', () => {
    const r = respostaAnthropicParaOpenAi({
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'planejar_acoes', input: { acoes: [] } }],
      stop_reason: 'tool_use',
    });
    expect(r.choices[0].finish_reason).toBe('tool_calls');
    expect(r.choices[0].message.content).toBeNull();
    expect(r.choices[0].message.tool_calls).toEqual([
      { id: 'toolu_1', type: 'function', function: { name: 'planejar_acoes', arguments: '{"acoes":[]}' } },
    ]);
  });
});

describe('chamarChatIa', () => {
  it('sem chave do provedor escolhido, recusa antes de chamar', async () => {
    await expect(
      chamarChatIa(
        { provedor: 'ANTHROPIC', anthropicApiKey: null, openRouterApiKey: 'x', anthropicModelo: 'm' },
        { messages: [{ role: 'user', content: 'Oi' }] },
      ),
    ).rejects.toThrow('Anthropic');
    await expect(
      chamarChatIa(
        { provedor: 'OPENROUTER', anthropicApiKey: 'x', openRouterApiKey: null, anthropicModelo: 'm' },
        { messages: [{ role: 'user', content: 'Oi' }] },
      ),
    ).rejects.toThrow('não configurada');
  });
});
