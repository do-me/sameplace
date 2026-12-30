import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_MATCH_COLOR,
  DEFAULT_MATCH_INK,
  LOOKUP_PLACEMENTS,
  clampFloatRect,
  computeMatchInk,
  formatRectParam,
  isSafeCustomUrl,
  minFloatWidth,
  parseRectParam,
  resolveLookupUrl,
  sanitizeGlyph,
  sanitizeKey,
  validateLookupUrl,
} from '../sameplace/static/js/places_core.js';

function relativeLuminance(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  assert.ok(m, `expected hex color, got ${hex}`);
  const lin = (c) => {
    const s = parseInt(c, 16) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(m[1]) + 0.7152 * lin(m[2]) + 0.0722 * lin(m[3]);
}

test('isSafeCustomUrl enforces HTTPS except local dev hosts', () => {
  assert.equal(isSafeCustomUrl('https://tiles.openfreemap.org/styles/bright'), true);
  assert.equal(isSafeCustomUrl('http://localhost:8080/style.json'), true);
  assert.equal(isSafeCustomUrl('http://127.0.0.1:5000/style.json'), true);
  assert.equal(isSafeCustomUrl('http://[::1]:5000/style.json'), true);

  assert.equal(isSafeCustomUrl('http://example.com/style.json'), false);
  assert.equal(isSafeCustomUrl('http://localhost.evil.com/style.json'), false);
  assert.equal(isSafeCustomUrl('http://evil.com\\@localhost/style.json'), false);
  assert.equal(isSafeCustomUrl('http://localhost:badport/style.json'), false);
  assert.equal(isSafeCustomUrl('https://example.com:99999/style.json'), false);
  assert.equal(isSafeCustomUrl('https:example.com/style.json'), false);
  assert.equal(isSafeCustomUrl('http:localhost:8080/style.json'), false);
  assert.equal(isSafeCustomUrl('https:///example.com/style.json'), false);
  assert.equal(isSafeCustomUrl('http:///localhost:8080/style.json'), false);
  assert.equal(isSafeCustomUrl('javascript:alert(1)'), false);
  assert.equal(isSafeCustomUrl('data:text/html,hi'), false);
  assert.equal(isSafeCustomUrl('https://example.com/a b'), false);
  assert.equal(isSafeCustomUrl('https://example.com/\n'), false);
  assert.equal(isSafeCustomUrl('https://'), false);
  assert.equal(isSafeCustomUrl(`https://example.com/${'a'.repeat(500)}`, 500), false);
});

test('validateLookupUrl validates scheme, fixed host, and placeholders', () => {
  assert.equal(validateLookupUrl('https://www.google.com/search?q={name} {address}').ok, true);
  assert.equal(validateLookupUrl('http://localhost:8080/search?q={name}').ok, true);
  assert.equal(validateLookupUrl('http://[::1]:8080/?q={name}').ok, true);

  assert.equal(validateLookupUrl('http://example.com/?q={name}').ok, false);
  assert.equal(validateLookupUrl('https://{name}.example.com/').ok, false);
  assert.equal(validateLookupUrl('https://example.com/?q={bogus}').ok, false);
  assert.equal(validateLookupUrl('https://example.com/?q={name').ok, false);
  assert.equal(validateLookupUrl('https://example.com\\path/?q={name}').ok, false);
  assert.equal(validateLookupUrl('https://example.com/?q={name}\t{address}').ok, false);
});

test('resolveLookupUrl handles spaces, path slashes, sentinel quotes, and empty tokens', () => {
  const full = { name: 'Cafe Sol', address: '10 Main St', lat: '35.0', lon: '-82.0' };
  const noAddr = { name: 'Cafe Sol', address: '', lat: '35.0', lon: '-82.0' };
  const empty = { name: '', address: '' };

  assert.equal(
    resolveLookupUrl('https://example.com/?q={name} {address}', full),
    'https://example.com/?q=Cafe%20Sol%2010%20Main%20St'
  );
  assert.equal(
    resolveLookupUrl('https://example.com/?q="{name}" "{address}"', noAddr),
    'https://example.com/?q=%22Cafe%20Sol%22'
  );
  assert.equal(
    resolveLookupUrl('https://example.com/places/{name} / {address}', noAddr),
    'https://example.com/places/Cafe%20Sol/'
  );
  assert.equal(resolveLookupUrl('https://example.com/?q={name} {address}', empty), null);
  assert.equal(resolveLookupUrl('http://evil.example.com/?q={name}', full), null);
});

test('sanitizeGlyph preserves multi-code-unit emojis up to 2 graphemes', () => {
  assert.equal(sanitizeGlyph('🗺️'), '🗺️');
  assert.equal(sanitizeGlyph('🇺🇸'), '🇺🇸');
  assert.equal(sanitizeGlyph('👨‍👩‍👧‍👦📍🔍'), '👨‍👩‍👧‍👦📍');
  assert.equal(sanitizeGlyph('   '), '');
});

test('sanitizeKey normalizes alphanumeric keys and blocks reserved shortcuts', () => {
  assert.equal(sanitizeKey('1'), '1');
  assert.equal(sanitizeKey(' Q '), 'q');
  for (const reserved of ['g', 'G', 'n', 's', 'c', 'r', 'm', 'u']) {
    assert.equal(sanitizeKey(reserved), '');
  }
  assert.equal(sanitizeKey('12'), '');
  assert.equal(sanitizeKey('?'), '');
});

test('computeMatchInk guarantees WCAG AA contrast >= 4.8 against tinted surface', () => {
  assert.equal(computeMatchInk(DEFAULT_MATCH_COLOR), DEFAULT_MATCH_INK);
  assert.equal(computeMatchInk('not-a-hex'), DEFAULT_MATCH_INK);

  for (const hex of ['#ffff00', '#00ffff', '#ffffff', '#000000', '#3b82f6', '#ef4444', '#f59e0b', '#a3e635']) {
    const ink = computeMatchInk(hex);
    const contrast = (0.9301 + 0.05) / (relativeLuminance(ink) + 0.05);
    assert.ok(contrast >= 4.8, `expected contrast >= 4.8 for ${hex} -> ${ink}, got ${contrast.toFixed(2)}`);
  }
});

test('rect parsing, formatting, minFloatWidth, and clampFloatRect keep floating panel inside workspace', () => {
  assert.equal(minFloatWidth('horizontal'), 420);
  assert.equal(minFloatWidth('vertical'), 320);
  assert.ok(LOOKUP_PLACEMENTS.some((p) => p.id === 'address' && p.label === 'Address'));
  assert.ok(LOOKUP_PLACEMENTS.some((p) => p.id === 'operating_status' && p.label === 'Status'));
  assert.deepEqual(parseRectParam('12,34,500,320'), { left: 12, top: 34, width: 500, height: 320 });
  assert.equal(parseRectParam('-1,0,500,300'), null);
  assert.equal(parseRectParam('bad'), null);
  assert.equal(formatRectParam({ left: -5, top: 10.6, width: 420.2, height: 999999 }), '0,11,420,99999');

  assert.deepEqual(
    clampFloatRect({ left: -50, top: 900, width: 200, height: 100 }, 'horizontal', 1200, 700),
    { left: 8, top: 482, width: 420, height: 210 }
  );
  assert.deepEqual(
    clampFloatRect({ left: 1100, top: 0, width: 100, height: 900 }, 'vertical', 1200, 700),
    { left: 872, top: 8, width: 320, height: 684 }
  );
  assert.deepEqual(
    clampFloatRect({ left: 5, top: 5, width: 400, height: 300 }, 'horizontal', 0, 0),
    { left: 5, top: 5, width: 400, height: 300 }
  );
});
