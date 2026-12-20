import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomErrorBoundary } from './RoomErrorBoundary';

function Boom(): never {
  throw new Error('room exploded');
}

describe('RoomErrorBoundary', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    render(null, host);
    host.remove();
    vi.restoreAllMocks();
  });

  it('shows the crash card for the failing room and clears it when the room changes', () => {
    act(() => {
      render(
        <RoomErrorBoundary roomKey="equity">
          <Boom />
        </RoomErrorBoundary>,
        host,
      );
    });
    expect(host.querySelector('[role="alert"]')).not.toBeNull();

    act(() => {
      render(
        <RoomErrorBoundary roomKey="review">
          <p>review room</p>
        </RoomErrorBoundary>,
        host,
      );
    });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('review room');
  });

  it('keeps the crash card while the same room re-renders', () => {
    act(() => {
      render(
        <RoomErrorBoundary roomKey="equity">
          <Boom />
        </RoomErrorBoundary>,
        host,
      );
    });
    act(() => {
      render(
        <RoomErrorBoundary roomKey="equity">
          <p>healthy</p>
        </RoomErrorBoundary>,
        host,
      );
    });
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });
});
