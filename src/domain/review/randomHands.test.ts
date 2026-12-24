/**
 * Thousands of dealt hands with random legal preflop action, each decision put through what Review
 * asks for: the verdict, the teacher's sorting and its sentences. Seeded, so a failure repeats.
 */
import { describe, expect, it } from 'vitest';
import { judgementLine, teacherText } from '../../../engine/narrative/judge';
import { createEngineClient } from '../../engine-api';
import { createInitialDealtHandState } from '../hand/shorthandCompiler';
import type { SavedHandPayload } from '../storage';
import { preflopJudgementForDecision, preflopVerdictForDecision } from './preflopBaseline';

const HANDS = 3000;
const RANKS = '23456789TJQKA';
const STACKS = [10, 13, 17, 25, 35, 55, 100, 200];

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('random hands through Review', () => {
  it('answers every preflop decision with a sound verdict', () => {
    const engine = createEngineClient({ mode: 'inline' });
    const random = seeded(20261224);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const card = () => pick([...RANKS]) + pick(['s', 'h', 'd', 'c']);
    const faults: string[] = [];
    const reasons = new Map<string, number>();
    let decisions = 0;
    let answered = 0;

    for (let hand = 0; hand < HANDS; hand++) {
      const seatCount = pick([6, 8] as const);
      const startingStackBb = pick(STACKS);
      let state = createInitialDealtHandState(engine, {
        handId: `random-${hand}`,
        seatCount,
        startingStackBb,
        heroSeatIndex: Math.floor(random() * seatCount),
        heroCards: ['As', 'Kd'],
      });
      const recorded: SavedHandPayload['recordedActions'][number][] = [];
      while (state.street === 'preflop' && !state.terminal.isTerminal) {
        const res = engine.sync.legalActions(state);
        if (!res.ok) break;
        const legal = res.data;
        const actor = state.players.find((p) => p.playerId === legal.playerId)!;
        const roll = random();
        let type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in';
        let amount: number | null = null;
        if (roll > 0.97 && legal.allIn.available) type = 'all_in';
        else if (roll > 0.8 && legal.raise.available) {
          type = 'raise';
          const times = pick([2.2, 2.5, 3, 4]);
          const size = Math.max(Math.round((state.currentBetMilliBb * times) / 100) * 100, legal.raise.minToMilliBb ?? 0);
          amount = Math.min(size, legal.allIn.amountToMilliBb ?? size);
          if (amount === legal.allIn.amountToMilliBb) {
            type = 'all_in';
            amount = null;
          }
        } else if (roll > 0.6 && legal.call.available) type = 'call';
        else type = legal.check.available ? 'check' : 'fold';
        const next = engine.sync.applyAction(state, {
          schemaVersion: 'poker-action/v1',
          playerId: legal.playerId,
          type,
          amountToMilliBb: amount,
        });
        if (!next.ok) break;
        recorded.push({
          seq: recorded.length,
          street: 'preflop',
          positionLabel: actor.position,
          type,
          ...(amount !== null ? { amountMilliBb: amount } : {}),
        } as SavedHandPayload['recordedActions'][number]);
        state = next.data;
      }

      // Every decision is judged with its own hand: premiums often, or they would hardly appear.
      for (const action of recorded) {
        const first = card();
        let second = card();
        while (second === first) second = card();
        const heroCards: readonly [string, string] =
          random() < 0.2 ? pick([['As', 'Ah'], ['Kd', 'Kc'], ['7s', '2d']] as const) : [first, second];
        const payload = { seatCount, startingStackBb, heroCards, tablePreset: 'cash-standard', recordedActions: recorded } as unknown as SavedHandPayload;
        const where = () =>
          `#${hand} ${seatCount}-max ${startingStackBb}bb ${heroCards.join('')} ` +
          recorded.slice(0, action.seq + 1).map((a) => `${a.positionLabel}:${a.type}`).join(' ');
        decisions++;
        const verdict = preflopVerdictForDecision(payload, action.seq);
        if (!verdict || verdict.status !== 'ready') {
          const reason = verdict?.reason ?? 'none';
          reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
          if (reason === 'bad_input' || reason === 'none') faults.push(`${reason}: ${where()}`);
          continue;
        }
        answered++;
        const { fold, call, raise } = verdict.mix;
        if (![fold, call, raise].every((v) => v >= -0.01 && v <= 1.01) || Math.abs(fold + call + raise - 1) > 0.03) {
          faults.push(`mix ${fold}/${call}/${raise}: ${where()}`);
        }
        const premium = verdict.handClass === 'AA' || (verdict.handClass === 'KK' && verdict.spotClass === 'preflop_rfi');
        if (premium && fold > 0.05) faults.push(`folds ${verdict.handClass} ${fold.toFixed(2)}: ${where()}`);
        const judgement = preflopJudgementForDecision(payload, action.seq);
        if (!judgement) continue;
        for (const locale of ['en', 'ru', 'he'] as const) {
          const text = `${teacherText(judgement, locale)} ${judgementLine(judgement, locale) ?? ''}`;
          if (/undefined|NaN|null|\[object|\{\w+\}/.test(text)) faults.push(`text ${locale} "${text}": ${where()}`);
        }
      }
    }

    console.log(`${HANDS} hands, ${decisions} decisions, ${answered} answered; not answered:`, Object.fromEntries(reasons));
    expect(faults.length, faults.slice(0, 15).join('\n')).toBe(0);
  }, 120_000);
});
