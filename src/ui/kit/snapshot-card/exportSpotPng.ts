export interface SpotSnapshotActionBar {
  readonly label: string;
  readonly pct: number;
  readonly tone?: 'raise' | 'bet' | 'check' | 'fold';
}

export interface SpotSnapshotInput {
  readonly title: string;
  readonly subtitle: string;
  readonly tierLabel: string;
  readonly board: readonly string[];
  readonly heroHand?: string;
  readonly potLabel?: string;
  readonly caption: string;
  readonly actions?: readonly SpotSnapshotActionBar[];
  readonly hideAmounts?: boolean;
  readonly fileName?: string;
}

const SUIT_GLYPH: Record<string, { glyph: string; token: string }> = {
  s: { glyph: '♠', token: '--suit-s' },
  h: { glyph: '♥', token: '--suit-h' },
  d: { glyph: '♦', token: '--suit-d' },
  c: { glyph: '♣', token: '--suit-c' },
};

function cssToken(style: CSSStyleDeclaration, name: string, fallback = 'currentColor'): string {
  const val = style.getPropertyValue(name).trim();
  return val || fallback;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function exportSpotSnapshotPng(input: SpotSnapshotInput): Promise<boolean> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const width = 1200;
  const height = 630;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const rootStyle = window.getComputedStyle(document.documentElement);
  const bgDeep = cssToken(rootStyle, '--bg', 'black');
  const bgFelt = cssToken(rootStyle, '--felt', bgDeep);
  const panelBg = cssToken(rootStyle, '--panel-bg', bgDeep);
  const brass = cssToken(rootStyle, '--brass', 'gold');
  const textMain = cssToken(rootStyle, '--text', 'white');
  const textMuted = cssToken(rootStyle, '--text2', textMain);
  const textFaint = cssToken(rootStyle, '--text3', textMuted);
  const cardFace = cssToken(rootStyle, '--card-bg', 'ivory');
  const cardLine = cssToken(rootStyle, '--line2', 'gray');
  const danger = cssToken(rootStyle, '--danger', 'crimson');
  const okColor = cssToken(rootStyle, '--ok', 'seagreen');
  const wellColor = cssToken(rootStyle, '--well', bgDeep);

  // Theme-synced studio gradient background
  const bg = ctx.createRadialGradient(width * 0.5, height * 0.35, 60, width * 0.5, height * 0.5, 760);
  bg.addColorStop(0, bgFelt);
  bg.addColorStop(1, bgDeep);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Brass frame
  drawRoundedRect(ctx, 28, 28, width - 56, height - 56, 24);
  ctx.strokeStyle = brass;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Header brand + tier pill
  ctx.fillStyle = brass;
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  ctx.fillText('♠ RIVERLINE', 64, 82);

  // Tier pill top-right
  ctx.font = '600 18px Inter, system-ui, sans-serif';
  const tierW = Math.max(150, ctx.measureText(input.tierLabel).width + 36);
  drawRoundedRect(ctx, width - 64 - tierW, 54, tierW, 38, 19);
  ctx.fillStyle = panelBg;
  ctx.fill();
  ctx.strokeStyle = brass;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = textMain;
  ctx.fillText(input.tierLabel, width - 64 - tierW + 18, 79);

  // Title & subtitle
  ctx.fillStyle = textMain;
  ctx.font = '700 40px Inter, system-ui, sans-serif';
  ctx.fillText(input.title, 64, 150);

  ctx.fillStyle = textMuted;
  ctx.font = '500 22px Inter, system-ui, sans-serif';
  const sub = input.hideAmounts
    ? input.subtitle.replace(/\d+(\.\d+)?\s*bb/gi, '•• bb')
    : input.subtitle;
  ctx.fillText(sub, 64, 188);

  // Board cards
  let cx = 64;
  const cy = 224;
  for (const card of input.board.slice(0, 5)) {
    const rank = card.slice(0, -1).toUpperCase();
    const suit = card.slice(-1).toLowerCase();
    const suitInfo = SUIT_GLYPH[suit] ?? { glyph: suit, token: '--suit-s' };
    const suitColor = cssToken(rootStyle, suitInfo.token, bgDeep);

    drawRoundedRect(ctx, cx, cy, 88, 122, 12);
    ctx.fillStyle = cardFace;
    ctx.fill();
    ctx.strokeStyle = cardLine;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = suitColor;
    ctx.font = '700 32px Inter, system-ui, sans-serif';
    ctx.fillText(rank, cx + 14, cy + 42);
    ctx.font = '700 44px Inter, system-ui, sans-serif';
    ctx.fillText(suitInfo.glyph, cx + 26, cy + 98);
    cx += 104;
  }

  // Hero hand & pot pill on right of board
  if (input.heroHand || (input.potLabel && !input.hideAmounts)) {
    const infoX = Math.max(cx + 28, 620);
    ctx.fillStyle = panelBg;
    drawRoundedRect(ctx, infoX, cy, width - 64 - infoX, 122, 14);
    ctx.fill();
    ctx.strokeStyle = cardLine;
    ctx.stroke();

    ctx.fillStyle = brass;
    ctx.font = '600 16px Inter, system-ui, sans-serif';
    ctx.fillText('SPOT CONTEXT', infoX + 24, cy + 36);

    ctx.fillStyle = textMain;
    ctx.font = '700 28px Inter, system-ui, sans-serif';
    const line1 = input.heroHand ? `Hero: ${input.heroHand}` : (input.potLabel ?? '');
    ctx.fillText(line1, infoX + 24, cy + 74);

    if (input.heroHand && input.potLabel && !input.hideAmounts) {
      ctx.fillStyle = textMuted;
      ctx.font = '500 20px Inter, system-ui, sans-serif';
      ctx.fillText(input.potLabel, infoX + 24, cy + 104);
    }
  }

  // Action frequency bar (if provided)
  let nextY = 392;
  if (input.actions && input.actions.length > 0) {
    const barW = width - 128;
    const barH = 34;
    let curX = 64;
    const toneColor: Record<string, string> = {
      raise: danger,
      bet: brass,
      check: okColor,
      fold: wellColor,
    };
    ctx.save();
    drawRoundedRect(ctx, 64, nextY, barW, barH, 10);
    ctx.clip();
    for (const act of input.actions) {
      const segW = (Math.max(0, act.pct) / 100) * barW;
      ctx.fillStyle = toneColor[act.tone ?? 'check'] ?? okColor;
      ctx.fillRect(curX, nextY, segW, barH);
      curX += segW;
    }
    ctx.restore();

    // Legend below bar
    let lx = 64;
    ctx.font = '600 18px Inter, system-ui, sans-serif';
    for (const act of input.actions.slice(0, 5)) {
      ctx.fillStyle = toneColor[act.tone ?? 'check'] ?? okColor;
      ctx.beginPath();
      ctx.arc(lx + 7, nextY + 56, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = textMain;
      const txt = `${act.label} ${Math.round(act.pct)}%`;
      ctx.fillText(txt, lx + 20, nextY + 62);
      lx += ctx.measureText(txt).width + 44;
    }
    nextY += 96;
  }

  // Natural-language caption
  ctx.fillStyle = textMain;
  ctx.font = '500 22px Inter, system-ui, sans-serif';
  const safeCaption = input.caption.length > 105 ? `${input.caption.slice(0, 102)}...` : input.caption;
  ctx.fillText(safeCaption, 64, Math.min(nextY + 26, height - 88));

  // Watermark footer
  ctx.fillStyle = textFaint;
  ctx.font = '500 16px Inter, system-ui, sans-serif';
  ctx.fillText('Generated offline in Riverline Poker Studio', 64, height - 48);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return false;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = input.fileName ?? 'riverline-spot.png';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
