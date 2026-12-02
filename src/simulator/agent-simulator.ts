import { DEFAULT_CONFIG } from '../contracts/config';
import type { AgentEvent } from '../contracts/events';

/** Canonical list of supported `/sim` subcommands. */
export const SIM_SUBCOMMANDS = [
  'thinking',
  'idea',
  'read',
  'write',
  'exec',
  'error',
  'done',
  'tokens',
  'energy',
  'workflow',
] as const;

const MIN_TOKEN_BUDGET = 1000;

/** Execution callbacks and settings injected into the Subproject 1 agent event simulator. */
export interface SimContext {
  emitEvent: (event: AgentEvent) => void;
  log: (message: string) => void;
  tokenBudget: number;
  setEnergyPct?: (pct: number) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });

function parseOptionalPct(raw: string | undefined, defaultPct: number): number | null {
  if (raw === undefined) return defaultPct;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.min(100, parsed));
}

async function runWorkflow(
  ctx: SimContext,
  delay: (ms: number, signal?: AbortSignal) => Promise<void>
): Promise<void> {
  const steps: Array<{ event: AgentEvent; delayAfterMs?: number }> = [
    { event: { type: 'thinking_start' }, delayAfterMs: 1200 },
    { event: { type: 'tool_read', target: 'src/contracts/pet.ts' }, delayAfterMs: 1200 },
    { event: { type: 'tool_write', target: 'src/pet-engine/pet-engine.ts' }, delayAfterMs: 1200 },
    { event: { type: 'tool_exec', command: 'bun test' }, delayAfterMs: 1000 },
    { event: { type: 'task_done', success: true } },
  ];

  if (ctx.signal?.aborted) return;
  ctx.log('[sim] Iniciando fluxo completo simulado...');

  for (const step of steps) {
    if (ctx.signal?.aborted) return;
    ctx.emitEvent(step.event);

    if (step.delayAfterMs !== undefined) {
      if (ctx.signal?.aborted) return;
      try {
        await delay(step.delayAfterMs, ctx.signal);
      } catch (err) {
        if (ctx.signal?.aborted) return;
        throw err;
      }
      if (ctx.signal?.aborted) return;
    }
  }

  if (ctx.signal?.aborted) return;
  ctx.log('[sim] Fluxo completo finalizado!');
}

/**
 * Execute a `/sim <subcommand>` instruction, emitting deterministic `AgentEvent` payloads
 * and readable status logs for local Subproject 1 testing without a live LLM session.
 */
export async function runSimCommand(
  subcommand: string,
  args: string[],
  ctx: SimContext
): Promise<void> {
  if (ctx.signal?.aborted) return;

  const cmd = subcommand.trim().toLowerCase();

  switch (cmd) {
    case 'thinking': {
      const detail = args.join(' ').trim() || 'Analisando codebase...';
      ctx.emitEvent({ type: 'thinking_start', detail });
      ctx.log('[sim] Agente entrou em thinking (nuvem ...)');
      break;
    }
    case 'idea':
      ctx.emitEvent({ type: 'thinking_idea' });
      ctx.log('[sim] Ideia encontrada!');
      break;
    case 'read': {
      const target = args[0]?.trim() || 'src/index.ts';
      ctx.emitEvent({ type: 'tool_read', target });
      ctx.log(`[sim] Lendo ${target}`);
      break;
    }
    case 'write': {
      const target = args[0]?.trim() || 'src/app.ts';
      ctx.emitEvent({ type: 'tool_write', target });
      ctx.log(`[sim] Escrevendo em ${target}`);
      break;
    }
    case 'exec': {
      const command = args.join(' ').trim() || 'bun test';
      ctx.emitEvent({ type: 'tool_exec', command });
      ctx.log(`[sim] Executando: ${command}`);
      break;
    }
    case 'error': {
      const summary = args.join(' ').trim() || 'Falha simulada';
      ctx.emitEvent({ type: 'tool_result', ok: false, summary });
      ctx.log('[sim] Erro de ferramenta simulado (3 seguidos -> doente)');
      break;
    }
    case 'done': {
      const isFail = args[0]?.trim().toLowerCase() === 'fail';
      const success = !isFail;
      const summaryArgs = isFail ? args.slice(1) : args;
      const summary =
        summaryArgs.join(' ').trim() || (success ? 'Tarefa concluída!' : 'Tarefa falhou!');
      ctx.emitEvent({ type: 'task_done', success, summary });
      ctx.log(
        success
          ? '[sim] Tarefa finalizada com sucesso.'
          : '[sim] Tarefa finalizada com falha.'
      );
      break;
    }
    case 'tokens': {
      const pct = parseOptionalPct(args[0], 85);
      if (pct === null) {
        ctx.log(`[sim] Percentual de tokens inválido: "${args[0]}". Use um número entre 0 e 100.`);
        return;
      }
      const safeBudget = Math.max(
        MIN_TOKEN_BUDGET,
        Number.isFinite(ctx.tokenBudget) ? Math.round(ctx.tokenBudget) : DEFAULT_CONFIG.tokenBudget
      );
      const used = Math.round((pct / 100) * safeBudget);
      ctx.emitEvent({ type: 'token_usage', tokensUsed: used });
      ctx.log(`[sim] Tokens ajustados para ${pct}% (${used}/${safeBudget})`);
      break;
    }
    case 'energy': {
      const pct = parseOptionalPct(args[0], 0);
      if (pct === null) {
        ctx.log(`[sim] Percentual de energia inválido: "${args[0]}". Use um número entre 0 e 100.`);
        return;
      }
      if (!ctx.setEnergyPct) {
        ctx.log('[sim] Ajuste de energia indisponível neste contexto.');
        return;
      }
      ctx.setEnergyPct(pct);
      ctx.log(`[sim] Energia ajustada para ${pct}%`);
      break;
    }
    case 'workflow':
      await runWorkflow(ctx, ctx.sleep ?? wait);
      break;
    default:
      ctx.log(`[sim] Subcomando desconhecido: ${subcommand}`);
  }
}
