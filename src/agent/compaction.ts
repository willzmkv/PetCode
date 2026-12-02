import type { HandoffAgentSummary } from '../contracts/events';
import type { ChatMessage, LlmProvider } from '../providers/types';

function formatMessageTranscript(messages: readonly ChatMessage[]): string {
  return messages
    .map((msg) => {
      if (msg.role === 'user') return `USER: ${msg.text}`;
      if (msg.role === 'assistant') {
        const calls = (msg.toolCalls ?? []).map((c) => `${c.name}(${JSON.stringify(c.arguments)})`).join(', ');
        return `ASSISTANT: ${msg.text}${calls ? ` [TOOLS: ${calls}]` : ''}`;
      }
      return `TOOL(${msg.name}): ${msg.output.slice(0, 300)}`;
    })
    .join('\n');
}

/** Split history cleanly so retained recent messages always start at a valid `user` turn boundary. */
export function splitMessagesForCompaction(
  messages: readonly ChatMessage[],
  retainRecentCount = 6
): { older: ChatMessage[]; recent: ChatMessage[] } {
  if (messages.length <= retainRecentCount) {
    return { older: [], recent: [...messages] };
  }

  let splitIdx = Math.max(0, messages.length - retainRecentCount);
  while (splitIdx > 0 && messages[splitIdx]?.role !== 'user') {
    splitIdx -= 1;
  }

  if (splitIdx === 0) {
    return { older: [], recent: [...messages] };
  }

  return {
    older: messages.slice(0, splitIdx),
    recent: messages.slice(splitIdx),
  };
}

function buildDeterministicCompactionSummary(older: readonly ChatMessage[]): string {
  const userPrompts: string[] = [];
  const toolTargets: string[] = [];

  for (const msg of older) {
    if (msg.role === 'user' && msg.text.trim()) {
      userPrompts.push(msg.text.trim().slice(0, 120));
    }
    if (msg.role === 'assistant' && msg.toolCalls) {
      for (const call of msg.toolCalls) {
        const path = call.arguments.path ?? call.arguments.command;
        if (typeof path === 'string') {
          toolTargets.push(`${call.name}: ${path}`);
        }
      }
    }
  }

  return [
    '[Resumo Compactado Local]',
    userPrompts.length > 0
      ? `Pedidos anteriores: ${userPrompts.slice(-4).join(' | ')}`
      : 'Turnos anteriores compactados.',
    toolTargets.length > 0
      ? `Operações realizadas: ${[...new Set(toolTargets)].slice(-8).join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Compact older conversation turns via active LLM when available, keeping recent turns intact. */
export async function compactConversation(options: {
  messages: readonly ChatMessage[];
  retainRecentCount?: number;
  provider?: LlmProvider;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ nextMessages: ChatMessage[]; compacted: boolean; usedLlm: boolean; summaryText: string }> {
  const { older, recent } = splitMessagesForCompaction(
    options.messages,
    options.retainRecentCount ?? 6
  );

  if (older.length === 0) {
    return {
      nextMessages: [...options.messages],
      compacted: false,
      usedLlm: false,
      summaryText: 'Histórico recente pequeno demais para compactação.',
    };
  }

  const transcript = formatMessageTranscript(older).slice(-24_000);
  let summaryText = '';
  let usedLlm = false;

  if (options.provider && options.model) {
    try {
      const res = await options.provider.completeTurn({
        model: options.model,
        systemPrompt:
          'Você compacta contextos longos de sessão de código de forma fiel, curta e estruturada em português.',
        messages: [
          {
            role: 'user',
            text: `Resuma os turnos anteriores abaixo em até 10 linhas cobrindo: objetivo, arquivos modificados, decisões técnicas e pendências atuais.\n\n${transcript}`,
          },
        ],
        tools: [],
        maxTokens: 800,
        signal: options.signal,
      });
      if (res.text.trim()) {
        summaryText = `[Resumo Compactado]\n${res.text.trim()}`;
        usedLlm = true;
      }
    } catch {
      // Fall back safely to deterministic extraction when offline/rate-limited.
    }
  }

  if (!summaryText) {
    summaryText = buildDeterministicCompactionSummary(older);
  }

  const summaryMessage: ChatMessage = {
    role: 'user',
    text: summaryText,
  };

  return {
    nextMessages: [summaryMessage, ...recent],
    compacted: true,
    usedLlm,
    summaryText,
  };
}

function buildFallbackHandoffSummary(options: {
  messages: readonly ChatMessage[];
  recentEvents: readonly string[];
  touchedFiles: readonly string[];
  providerName?: string;
  model?: string;
  sessionId?: string;
}): HandoffAgentSummary {
  const userMsgs = options.messages
    .filter((m): m is Extract<ChatMessage, { role: 'user' }> => m.role === 'user')
    .map((m) => m.text.trim())
    .filter(Boolean);

  return {
    goal: userMsgs[0]?.slice(0, 160) ?? 'Continuar trabalho atual no workspace',
    completed: options.recentEvents.slice(-5),
    decisions:
      options.touchedFiles.length > 0
        ? [`Arquivos em foco: ${options.touchedFiles.slice(-6).join(', ')}`]
        : [],
    nextSteps: ['Revisar alterações atuais no workspace e prosseguir com a próxima tarefa'],
    ...(options.providerName ? { provider: options.providerName } : {}),
    ...(options.model ? { model: options.model } : {}),
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
    generatedBy: 'fallback',
  };
}

/** Ask active LLM to synthesize structured JSON continuity metadata for exhaustion `.md`, with offline fallback. */
export async function generateHandoffSummary(options: {
  messages: readonly ChatMessage[];
  reason: 'tokens' | 'energy';
  recentEvents: readonly string[];
  touchedFiles: readonly string[];
  provider?: LlmProvider;
  providerName?: string;
  model?: string;
  sessionId?: string;
  signal?: AbortSignal;
}): Promise<HandoffAgentSummary> {
  const fallback = buildFallbackHandoffSummary(options);
  if (!options.provider || !options.model || options.messages.length === 0) {
    return fallback;
  }

  const transcript = formatMessageTranscript(options.messages).slice(-24_000);
  const prompt = [
    '<!-- petcode-handoff-summary -->',
    `A sessão atingiu exaustão (${options.reason}).`,
    'Responda APENAS JSON válido no formato:',
    '{"goal":"...","completed":["..."],"decisions":["..."],"nextSteps":["..."]}',
    '',
    `Arquivos tocados: ${options.touchedFiles.join(', ') || 'nenhum'}`,
    '',
    transcript,
  ].join('\n');

  try {
    const res = await options.provider.completeTurn({
      model: options.model,
      systemPrompt:
        'Você gera relatórios objetivos de continuidade de sessão em JSON válido sem texto adicional.',
      messages: [{ role: 'user', text: prompt }],
      tools: [],
      maxTokens: 700,
      signal: options.signal,
    });

    const cleaned = res.text
      .trim()
      .replace(/^```(?:json)?\s*\n?/i, '')
      .replace(/\n?```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as Partial<HandoffAgentSummary>;

    return {
      goal: typeof parsed.goal === 'string' && parsed.goal.trim() ? parsed.goal.trim() : fallback.goal,
      completed: Array.isArray(parsed.completed) ? parsed.completed.map(String) : fallback.completed,
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions.map(String) : fallback.decisions,
      nextSteps: Array.isArray(parsed.nextSteps) ? parsed.nextSteps.map(String) : fallback.nextSteps,
      ...(options.providerName ? { provider: options.providerName } : {}),
      ...(options.model ? { model: options.model } : {}),
      ...(options.sessionId ? { sessionId: options.sessionId } : {}),
      generatedBy: 'llm',
    };
  } catch {
    return fallback;
  }
}
