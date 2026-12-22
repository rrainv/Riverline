import { describe, expect, it } from 'vitest';
import {
  evaluateClaimGate,
  parseSpotFromText,
  realizeExplanationCard,
  realizeHandStory,
  type DecisionFacts,
  type NarrativeLocale,
  type NarrativeVoice,
} from '../narrative';

describe('Wave B Natural Language Engine (NL-F1..F6)', () => {
  it('Claim Gate refuses directional preference when within measured error or insufficient samples', () => {
    const withinErr = evaluateClaimGate({
      street: 'flop',
      heroHand: 'Ah Kh',
      potBb: 12,
      chosenAction: 'Check',
      bestAction: 'Bet 33%',
      evGapBb: 0.08,
      measuredErrorBb: 0.12,
      tier: 'verified',
    });
    expect(withinErr.allowedToStatePreference).toBe(false);
    expect(withinErr.strength).toBe('close');
    expect(withinErr.reasonCode).toBe('within_error_band');

    const lowN = evaluateClaimGate({
      street: 'river',
      heroHand: 'Qs Qd',
      potBb: 20,
      chosenAction: 'Call',
      bestAction: 'Fold',
      evGapBb: 3.5,
      measuredErrorBb: 0.01,
      tier: 'verified',
      sampleSize: 6,
      minSamples: 20,
    });
    expect(lowN.allowedToStatePreference).toBe(false);
    expect(lowN.strength).toBe('insufficient');
    expect(lowN.reasonCode).toBe('insufficient_samples');
  });

  it('realizes identical numbers across blunt & gentle voices in EN, RU, HE with bidi isolation and zero em/en dashes', () => {
    const facts: DecisionFacts = {
      street: 'river',
      heroHand: 'A♠ Q♦',
      potBb: 18,
      chosenAction: 'Check',
      bestAction: 'Bet 75%',
      evGapBb: 2.45,
      measuredErrorBb: 0.05,
      tier: 'exact',
      heroEquityPct: 68.4,
      requiredEquityPct: 33.3,
      rangeAdvantageNote: 'hero',
      nutAdvantageNote: 'hero',
      bestActionFreqPct: 84,
      blockerExample: 'Holding A♠ blocks the nut flush.',
    };

    const locales: NarrativeLocale[] = ['en', 'ru', 'he'];
    const voices: NarrativeVoice[] = ['blunt', 'gentle'];

    for (const locale of locales) {
      const outputs = voices.map((voice) =>
        realizeExplanationCard(facts, { locale, voice, depth: 'deep' }),
      );
      for (const card of outputs) {
        expect(card.strength).toBe('costly');
        expect(card.layer1Rule).toContain('2.45 bb');
        expect(card.layer1Rule).toContain('\u2066A♠ Q♦\u2069');
        expect(card.layer2Why).toContain('68.4%');
        expect(card.layer2Why).toContain('33.3%');
        expect(card.layer3Example).toContain('A♠');
        expect(card.layer1Rule).not.toMatch(/[—–]/);
        expect(card.layer2Why).not.toMatch(/[—–]/);
      }
      // Blunt & gentle produce distinct phrasing while keeping exact numbers identical
      expect(outputs[0]!.layer1Rule).not.toBe(outputs[1]!.layer1Rule);
    }
  });

  it('narrates a full hand street by street in EN, RU, HE with bidi-isolated board cards', () => {
    const storyFacts = {
      heroPosition: 'BTN',
      heroCards: ['Ah', 'Kh'] as const,
      board: ['Qh', '7c', '2h', '4s'] as const,
      potBb: 24,
      actions: [
        { street: 'preflop' as const, actor: 'BTN', isHero: true, action: 'raise' as const, amountBb: 2.5 },
        { street: 'preflop' as const, actor: 'BB', isHero: false, action: 'call' as const },
        { street: 'flop' as const, actor: 'BB', isHero: false, action: 'check' as const },
        { street: 'flop' as const, actor: 'BTN', isHero: true, action: 'bet' as const, amountBb: 4 },
        { street: 'flop' as const, actor: 'BB', isHero: false, action: 'call' as const },
      ],
    };

    const en = realizeHandStory(storyFacts, 'en');
    const ru = realizeHandStory(storyFacts, 'ru');
    const he = realizeHandStory(storyFacts, 'he');
    expect(en).toContain('\u2066Q♥ 7♣ 2♥\u2069');
    expect(ru).toContain('\u2066Q♥ 7♣ 2♥\u2069');
    expect(he).toContain('\u2066Q♥ 7♣ 2♥\u2069');
    expect(en).toContain('on the \u2066BTN\u2069');
    expect(en).toContain('You raised');
    expect(en).toContain(', you bet');
    expect(ru).toContain('заколлил');
    expect(he).toContain('אתה בעמדת');
    expect(he).toContain('אתה העלית');
    expect(he).toContain('אתה הימרת');
  });

  it('parses deterministic Spot-from-Text queries for Equity, Multiway, and Push/Fold', () => {
    const eq = parseSpotFromText('AK vs QQ on Qh7c2h');
    expect(eq?.kind).toBe('equity_matchup');
    if (eq?.kind === 'equity_matchup') {
      expect(eq.hero).toBe('AK');
      expect(eq.villains).toEqual(['QQ']);
      expect(eq.board).toEqual(['Qh', '7c', '2h']);
    }

    const mw = parseSpotFromText('AhKh vs QsQd vs JcTc on Qh7h2c');
    expect(mw?.kind).toBe('multiway_spot');
    if (mw?.kind === 'multiway_spot') {
      expect(mw.opponents).toEqual(['QsQd', 'JcTc']);
      expect(mw.board).toEqual(['Qh', '7h', '2c']);
    }

    const pf = parseSpotFromText('push 10bb BTN K8s');
    expect(pf?.kind).toBe('pushfold_spot');
    if (pf?.kind === 'pushfold_spot') {
      expect(pf.stackBb).toBe(10);
      expect(pf.position).toBe('BTN');
      expect(pf.hand).toBe('K8s');
    }

    const ruEq = parseSpotFromText('AK против QQ на Qh7c2h');
    expect(ruEq?.kind).toBe('equity_matchup');
    if (ruEq?.kind === 'equity_matchup') {
      expect(ruEq.hero).toBe('AK');
      expect(ruEq.villains).toEqual(['QQ']);
      expect(ruEq.board).toEqual(['Qh', '7c', '2h']);
    }

    const heEq = parseSpotFromText('AK מול QQ על Qh7c2h');
    expect(heEq?.kind).toBe('equity_matchup');

    const ruPush = parseSpotFromText('пуш 12бб SB A5s');
    expect(ruPush?.kind).toBe('pushfold_spot');
    if (ruPush?.kind === 'pushfold_spot') {
      expect(ruPush.stackBb).toBe(12);
      expect(ruPush.position).toBe('SB');
      expect(ruPush.hand).toBe('A5s');
    }

    const solverEn = parseSpotFromText('solve BTN vs BB on Ks7d2c 40bb');
    expect(solverEn?.kind).toBe('solver_spot');
    if (solverEn?.kind === 'solver_spot') {
      expect(solverEn.board).toEqual(['Ks', '7d', '2c']);
      expect(solverEn.stackBb).toBe(40);
    }

    const solverRu = parseSpotFromText('посчитай Ks7d2c 50бб');
    expect(solverRu?.kind).toBe('solver_spot');
  });
});

describe('explanation cards without a comparison', () => {
  const base = { street: 'river', heroHand: '7h 2s', potBb: 40, chosenAction: 'call', measuredErrorBb: 0, tier: 'exact' } as const;

  it('never calls an uncompared decision close, costly or correct', () => {
    for (const locale of ['en', 'ru', 'he'] as const) {
      const card = realizeExplanationCard(
        { ...base, heroEquityPct: 4, requiredEquityPct: 33 },
        { locale, voice: 'blunt', depth: 'deep' },
      );
      expect(card.strength).toBe('insufficient');
      expect(card.layer1Rule).not.toMatch(/0\.00|call and call/);
      expect(card.layer2Why).toContain('33.0%');
    }
  });

  it('states the baseline frequency when there is one, without a verdict', () => {
    const card = realizeExplanationCard(
      { ...base, bestAction: 'Bet 75%', bestActionFreqPct: 100, tier: 'verified' },
      { locale: 'en', voice: 'blunt', depth: 'concise' },
    );
    expect(card.layer1Rule).toMatch(/most often takes Bet 75% \(.*100%.*\)/);
    expect(evaluateClaimGate({ ...base, bestAction: 'Bet 75%' }).reasonCode).toBe('no_comparison');
  });
});
