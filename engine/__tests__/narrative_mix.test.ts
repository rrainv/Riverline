import { describe, expect, it } from 'vitest';
import { evaluateClaimGate, realizeExplanationCard, type BaselineMixFact, type DecisionFacts } from '../narrative';

const mix: BaselineMixFact = {
  played: { kind: 'call' },
  playedPct: 4,
  band: 'far',
  top: { kind: 'fold' },
  topPct: 92,
  source: 'preflop_tables',
};
const facts = (patch: Partial<DecisionFacts> = {}, mixPatch: Partial<BaselineMixFact> = {}): DecisionFacts => ({
  street: 'preflop',
  heroHand: 'Ah 9c',
  potBb: 6,
  chosenAction: 'call',
  measuredErrorBb: 0,
  tier: 'estimated',
  mix: { ...mix, ...mixPatch },
  ...patch,
});
const card = (f: DecisionFacts, locale: 'en' | 'ru' | 'he' = 'en') =>
  realizeExplanationCard(f, { locale, voice: 'blunt', depth: 'deep' });
/** Drop the bidi isolates so sentences compare as plain text. */
const plain = (s: string | null) => (s ?? '').replace(/[\u2066\u2069]/g, '');

describe('frequency-only verdicts', () => {
  it('states a mix comparison without claiming a preference', () => {
    const claim = evaluateClaimGate(facts());
    expect(claim.reasonCode).toBe('mix_band');
    expect(claim.allowedToStatePreference).toBe(false);
    expect(plain(card(facts()).layer1Rule)).toBe(
      "Your action: call. The baseline does this 4% of the time with your hand, far from its mix. Most often it chooses fold (92%).",
    );
  });

  it('says so when the played action is the most frequent one', () => {
    const f = facts({}, { played: { kind: 'fold' }, playedPct: 92, band: 'close' });
    expect(plain(card(f).layer1Rule)).toBe('Your action: fold. It is what the baseline does most often with your hand (92%).');
  });

  it('gives price against equity first, only for a call or fold', () => {
    const priced = { heroEquityPct: 24.3, requiredEquityPct: 31 };
    expect(plain(card(facts(priced, { outsideRange: {} })).layer2Why)).toBe(
      'Against the opponent range you assumed, your hand has 24.3% equity and calling needs 31.0%. Equity is not EV.',
    );
    const raised = facts(priced, { played: { kind: 'raise', amountBb: 9 }, outsideRange: {} });
    expect(plain(card(raised).layer2Why)).toContain('outside the range');
  });

  it('gives the outside-range, size and close-mix reasons in that order, or none', () => {
    expect(plain(card(facts({}, { outsideRange: { since: 'flop' }, sizeRead: { observedBb: 7, treeBb: 6.5 } })).layer2Why)).toBe(
      'The baseline never plays your hand the way you did on the flop, so treat the comparison with care.',
    );
    expect(plain(card(facts({}, { sizeRead: { observedBb: 7, treeBb: 6.5 }, topPct: 40 })).layer2Why)).toBe(
      'Your size of 7.0 bb is not in the solved tree, so it was compared as 6.5 bb.',
    );
    expect(plain(card(facts({}, { topPct: 48 })).layer2Why)).toBe(
      'No single action dominates here: the most frequent one is only 48%.',
    );
    expect(card(facts()).layer2Why).toBeNull();
  });

  it('adds the EV difference only for a turn or river solve', () => {
    const solved = facts({ street: 'turn', evGapBb: 0.8 }, { source: 'street_solve' });
    expect(plain(card(solved).layer1Rule)).toContain("In the baseline's model that is worth about 0.8 bb less than its best option.");
    expect(plain(card(facts({ evGapBb: 0.8 })).layer1Rule)).not.toContain('worth about');
  });

  it('says how sure it is, per source, in three languages with no mistake wording or dashes', () => {
    expect(plain(card(facts({}, { callersIgnored: 1 })).layer3Example)).toBe(
      'Estimated, from the solved preflop tables. Players who called before you are ignored.',
    );
    for (const source of ['preflop_tables', 'flop_model', 'street_solve'] as const) {
      for (const locale of ['en', 'ru', 'he'] as const) {
        const c = card(facts({ heroEquityPct: 20, requiredEquityPct: 30 }, { source }), locale);
        const all = [c.layer1Rule, c.layer2Why, c.layer3Example].join(' ');
        expect(all).not.toMatch(/[\u2013\u2014]|mistake|ошибк|טעות/i);
        expect(all).not.toMatch(/undefined|NaN/);
        expect(c.layer3Example).not.toBeNull();
      }
    }
  });

  it('leaves the band out when the screen already has its own verdict', () => {
    const f = facts({}, { band: undefined });
    expect(plain(card(f).layer1Rule)).toBe(
      'Your action: call. The baseline does this 4% of the time with your hand. Most often it chooses fold (92%).',
    );
  });
});
