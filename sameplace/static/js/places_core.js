/* ==========================================================================
   sameplace — Shared Pure Helpers & Constants for Places UI and Map Modules
   DOM-independent (except el()) so Node unit tests can import directly.
   ========================================================================== */

export const URL_STATE_KEYS = [
  'view', 'float', 'split', 'rect', 'style',
  'thematic', 'satellite', 'styles', 'hl', 'hl_color', 'pin', 'actions',
];

export const STYLE_ID_RE = /^[a-z0-9-]{1,64}$/;
export const MAX_PARAM_LEN = 4096;
export const DEFAULT_MATCH_COLOR = '#16a34a';
export const DEFAULT_MATCH_INK = '#166534';

export const ALLOWED_LOOKUP_PLACEHOLDERS = new Set([
  'name', 'address', 'taxonomy', 'phone', 'website', 'socials', 'email', 'brand', 'lat', 'lon',
]);

export const LOOKUP_PLACEMENTS = [
  ['record', 'Record'], ['name', 'Name'], ['address', 'Address'], ['taxonomy', 'Taxonomy'],
  ['phone', 'Phone'], ['website', 'Website'], ['socials', 'Socials'], ['email', 'Email'],
  ['brand', 'Brand'], ['confidence', 'Confidence'], ['operating_status', 'Status'], ['provider', 'Provider'],
].map(([id, label]) => ({ id, label }));

export const RESERVED_LOOKUP_KEYS = new Set(['g', 'n', 's', 'c', 'r', 'm', 'u']);

const LOCAL_HTTP_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const SHORTCUT_KEY_RE = /^[a-z0-9]$/;
const TEMPLATE_DISALLOWED_RE = /[^\S ]|[\u0000-\u001f\u007f]/;
const RECT_RE = /^\d{1,5},\d{1,5},\d{1,5},\d{1,5}$/;
const HEX_COLOR_RE = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

const glyphSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else if (k === 'disabled' || k === 'selected' || k === 'hidden') node[k] = Boolean(v);
      else node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  children.flat().forEach((c) => {
    if (c !== null && c !== undefined && c !== false) node.append(c);
  });
  return node;
}

export function isSafeCustomUrl(raw, maxLen = 2048) {
  if (
    typeof raw !== 'string' ||
    !raw ||
    raw.length > maxLen ||
    !/^https?:\/\/[^/]/i.test(raw) ||
    raw.includes('\\') ||
    /[\s\u0000-\u001f\u007f]/.test(raw)
  ) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (!host) return false;
    if (parsed.protocol === 'https:') return true;
    return parsed.protocol === 'http:' && LOCAL_HTTP_HOSTS.has(host);
  } catch {
    return false;
  }
}

export function validateLookupUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!/^https?:\/\//i.test(trimmed) || TEMPLATE_DISALLOWED_RE.test(trimmed)) {
    return { ok: false, error: 'URL template must start with https:// (or http://localhost) with no tabs or newlines.' };
  }
  const head = trimmed.replace(/^https?:\/\//i, '').split(/[?#]/, 1)[0];
  if (head.includes('\\')) return { ok: false, error: 'Backslashes are not allowed in the URL host or path.' };
  const authority = head.split('/', 1)[0];
  if (!authority || /[{} "\\]/.test(authority)) {
    return { ok: false, error: 'Enter a valid https:// URL with a fixed hostname (no spaces).' };
  }
  for (const match of trimmed.matchAll(/\{([^}]*)\}/g)) {
    if (!ALLOWED_LOOKUP_PLACEHOLDERS.has(match[1].toLowerCase())) {
      return { ok: false, error: `Unknown placeholder {${match[1]}}.` };
    }
  }
  const probed = trimmed
    .replace(/\{([a-z_]+)\}/gi, (_, k) => {
      const key = k.toLowerCase();
      if (key === 'lat' || key === 'lon') return '1.0';
      return key === 'website' || key === 'socials' ? 'https%3A%2F%2Fexample.com' : 'a%20b';
    })
    .replace(/ /g, '%20')
    .replace(/"/g, '%22');
  if (/[{}]/.test(probed)) return { ok: false, error: 'Unmatched brace in URL template.' };
  if (!isSafeCustomUrl(probed)) {
    if (/^http:\/\//i.test(trimmed)) {
      return { ok: false, error: 'Use an https:// URL (http:// is allowed only for localhost).' };
    }
    return { ok: false, error: 'Enter a valid https:// URL with a fixed hostname.' };
  }
  return { ok: true, url: trimmed };
}

export function resolveLookupUrl(template, rec) {
  if (!rec || typeof template !== 'string') return null;
  let totalTokens = 0;
  let nonEmptyTokens = 0;
  let resolved = template.replace(/\{([a-z_]+)\}/gi, (match, rawKey) => {
    const key = rawKey.toLowerCase();
    if (!ALLOWED_LOOKUP_PLACEHOLDERS.has(key)) return match;
    totalTokens += 1;
    const val = String(rec[key] ?? '').trim();
    if (!val) return '\u0000';
    nonEmptyTokens += 1;
    return encodeURIComponent(val);
  });
  if (totalTokens > 0 && nonEmptyTokens === 0) return null;
  if (resolved.includes('\u0000')) {
    resolved = resolved
      .replace(/"([^"]*)"/g, (match, inner) => {
        if (!inner.includes('\u0000')) return match;
        const cleaned = inner.replace(/\u0000/g, '').replace(/ {2,}/g, ' ').trim();
        return cleaned ? `"${cleaned}"` : '';
      })
      .replace(/\u0000/g, '');
  }
  const splitIdx = resolved.search(/[?#]/);
  const rawHead = splitIdx === -1 ? resolved : resolved.slice(0, splitIdx);
  const rawTail = splitIdx === -1 ? '' : resolved.slice(splitIdx);
  const head = rawHead.replace(/ {2,}/g, ' ').replace(/ +(\/)/g, '$1').replace(/(\/) +/g, '$1').trimEnd();
  const tail = rawTail.replace(/ {2,}/g, ' ').replace(/ +([?&#=])/g, '$1').replace(/([?&#=]) +/g, '$1').trim();
  resolved = `${head}${tail}`.replace(/ /g, '%20').replace(/"/g, '%22');
  return isSafeCustomUrl(resolved) ? resolved : null;
}

export function sanitizeGlyph(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const chars = glyphSegmenter
    ? Array.from(glyphSegmenter.segment(trimmed), (s) => s.segment)
    : Array.from(trimmed);
  return chars.slice(0, 2).join('');
}

export function sanitizeKey(raw) {
  const val = String(raw || '').trim().toLowerCase();
  return SHORTCUT_KEY_RE.test(val) && !RESERVED_LOOKUP_KEYS.has(val) ? val : '';
}

export function computeMatchInk(hex) {
  const m = HEX_COLOR_RE.exec(String(hex || ''));
  if (!m) return DEFAULT_MATCH_INK;
  if (hex.toLowerCase() === DEFAULT_MATCH_COLOR) return DEFAULT_MATCH_INK;
  const r = parseInt(m[1], 16);
  const g = parseInt(m[2], 16);
  const b = parseInt(m[3], 16);
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = (t) => 0.2126 * lin(r * t) + 0.7152 * lin(g * t) + 0.0722 * lin(b * t);
  const maxL = (0.9301 + 0.05) / 4.8 - 0.05;
  let lo = 0;
  let hi = 1;
  if (lum(1) > maxL) {
    for (let i = 0; i < 16; i += 1) {
      const mid = (lo + hi) / 2;
      if (lum(mid) > maxL) hi = mid;
      else lo = mid;
    }
  } else {
    lo = 1;
  }
  const ch = (c) => Math.max(0, Math.min(255, Math.floor(c * lo))).toString(16).padStart(2, '0');
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

export function parseRectParam(raw) {
  if (!raw || !RECT_RE.test(raw)) return null;
  const [left, top, width, height] = raw.split(',').map((v) => parseInt(v, 10));
  return { left, top, width, height };
}

export function formatRectParam(rect) {
  if (!rect) return null;
  return [rect.left, rect.top, rect.width, rect.height]
    .map((v) => Math.max(0, Math.min(99999, Math.round(v))))
    .join(',');
}

export const minFloatWidth = (layout) => (layout === 'horizontal' ? 420 : 320);

export function clampFloatRect(rect, layout, wsW, wsH, { margin = 8, minHeight = 210 } = {}) {
  if (wsW <= 0 || wsH <= 0) return rect;
  const minW = minFloatWidth(layout);
  const maxW = Math.max(200, wsW - margin * 2);
  const maxH = Math.max(160, wsH - margin * 2);
  const width = Math.round(Math.max(Math.min(minW, maxW), Math.min(maxW, rect.width)));
  const height = Math.round(Math.max(Math.min(minHeight, maxH), Math.min(maxH, rect.height)));
  const left = Math.round(Math.max(margin, Math.min(Math.max(margin, wsW - margin - width), rect.left)));
  const top = Math.round(Math.max(margin, Math.min(Math.max(margin, wsH - margin - height), rect.top)));
  return { left, top, width, height };
}
