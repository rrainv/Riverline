import { describe, expect, it } from 'vitest';
import { encodeQrMatrix } from './QrCodeSvg';

describe('encodeQrMatrix', () => {
  it('encodes LAN Companion URLs into a valid square QR matrix with finder patterns', () => {
    const qr = encodeQrMatrix('http://192.168.1.42:49152');
    expect(qr).not.toBeNull();
    expect(qr!.size).toBe(25); // Version 2 (25x25) fits 27 bytes cleanly
    expect(qr!.modules.length).toBe(25 * 25);
    // Top-left finder pattern corner (0,0) and center (3,3) must be black
    expect(qr!.modules[0]).toBe(true);
    expect(qr!.modules[3 * 25 + 3]).toBe(true);
  });
});
