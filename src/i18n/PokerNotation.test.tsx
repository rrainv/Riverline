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
});
