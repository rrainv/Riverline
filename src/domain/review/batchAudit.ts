import type { SavedHandRecord } from '../storage';

export interface BatchAuditBleed {
  readonly objectId: string;
  readonly heroCards: string;
  readonly board: string;
  readonly street: 'preflop' | 'flop' | 'turn' | 'river';
  readonly potBb: number;
  readonly heroNetBb: number;
  readonly tier: 'exact' | 'estimated' | 'unavailable';
  readonly headline: string;
  readonly detail: string;
}

export interface BatchAuditReport {
  readonly scannedCount: number;
  readonly flaggedCount: number;
  readonly unavailableFlopCount: number;
  readonly topBleeds: readonly BatchAuditBleed[];
}

const PREMIUM_PREFLOP_CLASSES = new Set([
  'AA', 'KK', 'QQ', 'JJ', 'TT', 'AKs', 'AKo', 'AQs', 'AQo', 'AJs', 'KQs',
]);

function cardsToClass(cards: readonly string[]): string {
  if (cards.length < 2) return '';
  const order = 'AKQJT98765432';
  const r1 = cards[0]!.slice(0, -1).toUpperCase();
  const s1 = cards[0]!.slice(-1).toLowerCase();
  const r2 = cards[1]!.slice(0, -1).toUpperCase();
  const s2 = cards[1]!.slice(-1).toLowerCase();
  if (r1 === r2) return `${r1}${r2}`;
  const i1 = order.indexOf(r1);
  const i2 = order.indexOf(r2);
  const hi = i1 <= i2 ? r1 : r2;
  const lo = i1 <= i2 ? r2 : r1;
  return `${hi}${lo}${s1 === s2 ? 's' : 'o'}`;
}

export function runBatchSessionAudit(hands: readonly SavedHandRecord[]): BatchAuditReport {
  const bleeds: BatchAuditBleed[] = [];
  let unavailableFlopCount = 0;

  for (const h of hands) {
    const ps = h.payload.pokerState;
    const heroId = h.payload.heroPlayerId;
    const heroPl = ps.players.find((p) => p.playerId === heroId);
    if (!heroPl) continue;

    const potBb = Math.round((ps.potMilliBb / 1000) * 10) / 10;
    const startBb = heroPl.startingStackMilliBb / 1000;
    const endBb = heroPl.currentStackMilliBb / 1000;
    const heroNetBb = Math.round((endBb - startBb) * 10) / 10;
    const heroCardsStr = h.payload.heroCards.join(' ');
    const boardStr = ps.board.length > 0 ? ps.board.join(' ') : 'Preflop';
    const handClass = cardsToClass(h.payload.heroCards);

    // 1. Exact check: Hero folded a premium hand preflop
    const heroPreflopFold = ps.actionHistory.some(
      (a) => a.street === 'preflop' && a.playerId === heroId && a.submittedAction.type === 'fold',
    );
    if (heroPreflopFold && PREMIUM_PREFLOP_CLASSES.has(handClass)) {
      bleeds.push({
        objectId: h.objectId,
        heroCards: heroCardsStr || handClass,
        board: boardStr,
        street: 'preflop',
        potBb,
        heroNetBb,
        tier: 'exact',
        headline: `Folded ${handClass} preflop`,
        detail: `Premium holding ${handClass} folded preflop in a ${potBb} bb pot.`,
      });
      continue;
    }

    // 2. River / Turn big-pot loss (>= 5 bb lost)
    if (heroNetBb <= -5 && (ps.street === 'river' || ps.street === 'turn')) {
      bleeds.push({
        objectId: h.objectId,
        heroCards: heroCardsStr || '??',
        board: boardStr,
        street: ps.street,
        potBb,
        heroNetBb,
        tier: 'estimated',
        headline: `${ps.street === 'river' ? 'River' : 'Turn'} pot loss (${heroNetBb} bb)`,
        detail: `Lost ${Math.abs(heroNetBb).toFixed(1)} bb in a ${potBb} bb pot on ${boardStr}. Open in Review or solve exact ${ps.street} tree.`,
      });
      continue;
    }

    // 3. Flop big-pot loss: honestly mark flop solver unavailable until ship gate passes
    if (heroNetBb <= -5 && ps.street === 'flop') {
      unavailableFlopCount += 1;
      bleeds.push({
        objectId: h.objectId,
        heroCards: heroCardsStr || '??',
        board: boardStr,
        street: 'flop',
        potBb,
        heroNetBb,
        tier: 'unavailable',
        headline: `Flop spot (${heroNetBb} bb · solver unavailable)`,
        detail: `Lost ${Math.abs(heroNetBb).toFixed(1)} bb on ${boardStr}. Inspect pot odds & runouts in Review.`,
      });
    }
  }

  bleeds.sort((a, b) => Math.abs(b.heroNetBb) - Math.abs(a.heroNetBb) || b.potBb - a.potBb);

  return {
    scannedCount: hands.length,
    flaggedCount: bleeds.length,
    unavailableFlopCount,
    topBleeds: bleeds.slice(0, 5),
  };
}
