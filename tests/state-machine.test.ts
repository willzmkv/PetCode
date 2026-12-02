import { describe, expect, it } from 'bun:test';
import { INITIAL_NEEDS } from '../src/pet-engine/needs-manager';
import { PetStateMachine } from '../src/pet-engine/state-machine';

describe('PetStateMachine', () => {
  it('enforces priority P1 (sick/sleeping/startled) over P2 (agent) and P3 (care)', () => {
    const sm = new PetStateMachine(10);
    sm.handleAgentEvent({ type: 'thinking_start' }, 1000);
    const thinking = sm.tick(1250, INITIAL_NEEDS, false);
    expect(thinking.state).toBe('thinking');

    const sick = sm.tick(1500, { ...INITIAL_NEEDS, health: 40 }, false);
    expect(sick.state).toBe('sick');

    const exhausted = sm.tick(1750, { ...INITIAL_NEEDS, energy: 0 }, true);
    expect(exhausted.state).toBe('sleeping');

    // Startled (P1) also holds precedence over subsequent P2/P3 actions while active
    const smStartled = new PetStateMachine(10, 1000);
    smStartled.handleAgentEvent({ type: 'critical_error', message: 'boom' }, 1000);
    smStartled.handleAgentEvent({ type: 'thinking_start' }, 1500);
    expect(smStartled.tick(2000, INITIAL_NEEDS, false).state).toBe('startled');
    smStartled.handleCareAction({ type: 'feed' }, 2200);
    expect(smStartled.tick(2500, INITIAL_NEEDS, false).state).toBe('startled');

    // Sleeping (P1) beats startled
    expect(smStartled.tick(2750, { ...INITIAL_NEEDS, energy: 0 }, false).state).toBe('sleeping');
  });

  it('transitions through autonomous idle/walk states after autonomyIdleSeconds', () => {
    const sm = new PetStateMachine(10);
    const seen = new Set<string>();
    const walkOffsets: number[] = [];
    for (let t = 0; t <= 40_000; t += 1000) {
      const snap = sm.tick(t, INITIAL_NEEDS, false);
      seen.add(snap.state);
      if (snap.state === 'walk_right' || snap.state === 'walk_left') {
        walkOffsets.push(snap.walkOffsetX);
      }
    }
    expect(seen.has('idle')).toBe(true);
    expect(seen.has('walk_right') || seen.has('walk_left')).toBe(true);
    expect(walkOffsets.every((x) => x >= 1 && x <= 15)).toBe(true);
  });

  it('returns timed startled state back to idle after 3 seconds', () => {
    const sm = new PetStateMachine(10);
    sm.handleAgentEvent({ type: 'critical_error', message: 'boom' }, 1000);
    expect(sm.tick(2000, INITIAL_NEEDS, false).state).toBe('startled');
    expect(sm.tick(4500, INITIAL_NEEDS, false).state).toBe('idle');
  });

  it('keeps evaluate() pure without mutating tickCount or walkOffsetX', () => {
    const sm = new PetStateMachine(10, 0);
    const evalBefore = sm.evaluate(15_000, INITIAL_NEEDS, false);
    const evalRepeat = sm.evaluate(15_000, INITIAL_NEEDS, false);
    expect(evalBefore).toEqual(evalRepeat);
    expect(evalBefore.tickCount).toBe(0);
    expect(evalBefore.walkOffsetX).toBe(8);
    expect(evalBefore.state).toBe('walk_right');

    const ticked = sm.tick(15_000, INITIAL_NEEDS, false);
    expect(ticked.tickCount).toBe(1);
    expect(ticked.walkOffsetX).toBe(9);
    expect(sm.evaluate(15_000, INITIAL_NEEDS, false)).toEqual(ticked);
  });

  it('handles thinking_idea (1.5s idea subMode), session_start, tool states, and task_done', () => {
    const sm = new PetStateMachine(10, 1000);

    sm.handleAgentEvent({ type: 'session_start' }, 1000);
    expect(sm.evaluate(1500, INITIAL_NEEDS, false)).toMatchObject({ state: 'waking', subMode: 'none' });
    expect(sm.evaluate(3100, INITIAL_NEEDS, false).state).toBe('idle');

    sm.handleAgentEvent({ type: 'thinking_start' }, 4000);
    expect(sm.evaluate(4100, INITIAL_NEEDS, false)).toMatchObject({ state: 'thinking', subMode: 'dots' });

    sm.handleAgentEvent({ type: 'thinking_idea' }, 5000);
    expect(sm.evaluate(5500, INITIAL_NEEDS, false)).toMatchObject({ state: 'thinking', subMode: 'idea' });
    // After 1.5s idea expires, returns to ongoing thinking dots
    expect(sm.evaluate(6600, INITIAL_NEEDS, false)).toMatchObject({ state: 'thinking', subMode: 'dots' });

    sm.handleAgentEvent({ type: 'tool_read', target: 'a.ts' }, 7000);
    expect(sm.evaluate(7100, INITIAL_NEEDS, false).state).toBe('reading');

    sm.handleAgentEvent({ type: 'tool_write', target: 'b.ts' }, 8000);
    expect(sm.evaluate(8100, INITIAL_NEEDS, false).state).toBe('writing');

    sm.handleAgentEvent({ type: 'tool_exec', command: 'bun test' }, 9000);
    expect(sm.evaluate(9100, INITIAL_NEEDS, false).state).toBe('exercising');

    sm.handleAgentEvent({ type: 'task_done', success: true }, 10_000);
    expect(sm.evaluate(11_000, INITIAL_NEEDS, false).state).toBe('happy');
    expect(sm.evaluate(13_100, INITIAL_NEEDS, false).state).toBe('idle');

    sm.handleAgentEvent({ type: 'task_done', success: false }, 14_000);
    expect(sm.evaluate(15_000, INITIAL_NEEDS, false).state).toBe('sad');
    // New P2 event supersedes previous task_done timed state immediately
    sm.handleAgentEvent({ type: 'thinking_start' }, 15_500);
    expect(sm.evaluate(15_600, INITIAL_NEEDS, false).state).toBe('thinking');
  });

  it('handles P3 care actions (feed/water/bath/play/pet/sleep/wake/heal) and preserves manualSleep on token_usage', () => {
    const sm = new PetStateMachine(10, 0);

    sm.handleCareAction({ type: 'feed' }, 1000);
    expect(sm.evaluate(2000, INITIAL_NEEDS, false).state).toBe('eating');
    expect(sm.evaluate(4100, INITIAL_NEEDS, false).state).toBe('idle');

    sm.handleCareAction({ type: 'water' }, 5000);
    expect(sm.evaluate(6000, INITIAL_NEEDS, false).state).toBe('drinking');
    expect(sm.evaluate(8100, INITIAL_NEEDS, false).state).toBe('idle');

    sm.handleCareAction({ type: 'bath' }, 9000);
    expect(sm.evaluate(10_000, INITIAL_NEEDS, false).state).toBe('bathing');
    expect(sm.evaluate(12_100, INITIAL_NEEDS, false).state).toBe('idle');

    sm.handleCareAction({ type: 'play' }, 13_000);
    expect(sm.evaluate(16_500, INITIAL_NEEDS, false).state).toBe('playing');
    expect(sm.evaluate(17_100, INITIAL_NEEDS, false).state).toBe('idle');

    sm.handleCareAction({ type: 'pet' }, 18_000);
    expect(sm.evaluate(19_000, INITIAL_NEEDS, false).state).toBe('interacting');
    expect(sm.evaluate(21_100, INITIAL_NEEDS, false).state).toBe('idle');

    sm.handleCareAction({ type: 'sleep' }, 22_000);
    expect(sm.evaluate(25_000, INITIAL_NEEDS, false).state).toBe('sleeping');

    // Passive token_usage must not wake a manually sleeping pet
    sm.handleAgentEvent({ type: 'token_usage', tokensUsed: 150_000 }, 26_000);
    expect(sm.evaluate(27_000, INITIAL_NEEDS, false).state).toBe('sleeping');

    sm.handleCareAction({ type: 'wake' }, 28_000);
    expect(sm.evaluate(29_000, INITIAL_NEEDS, false)).toMatchObject({ state: 'waking', subMode: 'none' });
    expect(sm.evaluate(30_100, INITIAL_NEEDS, false).state).toBe('idle');

    sm.handleCareAction({ type: 'heal' }, 31_000);
    expect(sm.evaluate(32_000, INITIAL_NEEDS, false).state).toBe('happy');
    expect(sm.evaluate(33_100, INITIAL_NEEDS, false).state).toBe('idle');
  });

  it('shows autonomous sad when needs are below 25% and exercising when mood >= 75', () => {
    const sm = new PetStateMachine(10, 0);

    // Cycle 3 starts at idleElapsed = 10 + 12 = 22s (t = 22_000)
    const hungry = { ...INITIAL_NEEDS, hunger: 20 };
    expect(sm.tick(22_500, hungry, false).state).toBe('sad');

    const thirsty = { ...INITIAL_NEEDS, hydration: 20 };
    expect(sm.tick(22_750, thirsty, false).state).toBe('sad');

    const gloomy = { ...INITIAL_NEEDS, mood: 20 };
    expect(sm.tick(23_000, gloomy, false).state).toBe('sad');

    const joyful = { ...INITIAL_NEEDS, mood: 80 };
    expect(sm.tick(23_250, joyful, false).state).toBe('exercising');

    const neutral = { ...INITIAL_NEEDS, mood: 50 };
    expect(sm.tick(23_500, neutral, false).state).toBe('idle');
  });

  it('uses initialNowMs to avoid triggering autonomy immediately with epoch timestamps', () => {
    const epochStart = 1_764_633_600_000;
    const sm = new PetStateMachine(10, epochStart);

    // 5s after initialization should still be idle, not walking
    expect(sm.tick(epochStart + 5000, INITIAL_NEEDS, false).state).toBe('idle');
    // At 14s (cycle 1), autonomous walking activates
    expect(sm.tick(epochStart + 14_000, INITIAL_NEEDS, false).state).toBe('walk_right');
  });
});
