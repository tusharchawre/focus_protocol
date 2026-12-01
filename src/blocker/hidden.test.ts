import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';

import { hiddenCandidates, hiddenSite, sha256Hex } from './hidden';
import { parseUrl } from './model';

describe('private site fingerprints', () => {
  test('sha256 matches the standard', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    for (const text of ['', 'focus-protocol:youtube.com', 'x'.repeat(200), 'héllo.例え.jp']) {
      expect(sha256Hex(text)).toBe(createHash('sha256').update(text).digest('hex'));
    }
  });

  test('a fingerprint never contains the name', () => {
    const h = hiddenSite('example.com');
    expect(h).toMatch(/^#[0-9a-f]{32}$/);
    expect(h).not.toContain('example');
  });

  test('an address matches its host, parent domains and path prefixes', () => {
    const c = hiddenCandidates(parseUrl('https://m.example.com/watch/123?x=1')!);
    expect(c.has(hiddenSite('example.com'))).toBe(true);
    expect(c.has(hiddenSite('m.example.com'))).toBe(true);
    expect(c.has(hiddenSite('example.com/watch'))).toBe(true);
    expect(c.has(hiddenSite('example.com/watch/123'))).toBe(true);
    expect(c.has(hiddenSite('example.com/wat'))).toBe(false);
    expect(c.has(hiddenSite('other.com'))).toBe(false);
  });
});
