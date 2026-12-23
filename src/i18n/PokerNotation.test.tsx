import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PokerNotation, renderColorizedCards } from './PokerNotation';

describe('inline card colouring', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    render(null, host);
    host.remove();
  });

  it('wraps each card token, keeps the exact text, and marks the suit', () => {
    render(<PokerNotation>{'Board K♠ Q♦ 7♣ 2♥ 10♥ · pot'}</PokerNotation>, host);
    expect(host.textContent).toBe('Board K♠ Q♦ 7♣ 2♥ 10♥ · pot');
    const tokens = Array.from(host.querySelectorAll('bdi > bdi')).map((s) => s.textContent);
    expect(tokens).toEqual(['K♠', 'Q♦', '7♣', '2♥', '10♥']);
    const classes = Array.from(host.querySelectorAll('bdi > bdi')).map((s) => s.className.split(' ').length);
    // Spades carry only the token class; the other suits add a suit class.
    expect(classes).toEqual([1, 2, 2, 2, 2]);
  });

  it('leaves text without suit glyphs untouched', () => {
    expect(renderColorizedCards('AKs vs QQ')).toBe('AKs vs QQ');
  });

  it('reads right-to-left with Hebrew words inside and keeps each piece of notation whole', () => {
    const pieces = (text: string) => {
      render(<PokerNotation>{text}</PokerNotation>, host);
      expect(host.textContent).toBe(text);
      expect(host.querySelector('bdi')!.getAttribute('dir')).toBe('rtl');
      return Array.from(host.querySelectorAll('bdi > bdi[dir=ltr]'))
        .filter((el) => el.parentElement === host.firstElementChild)
        .map((el) => el.textContent);
    };
    expect(pieces('רייז 3 bb')).toEqual(['3 bb']);
    expect(pieces('מזל -51.2 bb')).toEqual(['-51.2 bb']);
    expect(pieces('BTN (הירו)')).toEqual(['BTN']);
    expect(pieces('מול 3-בט')).toEqual(['3']);
    expect(pieces('לוח A♥ K♥ 7♣ וקופה 200 bb · SPR 4.5')).toEqual(['A♥ K♥ 7♣', '200 bb · SPR 4.5']);
  });
});
