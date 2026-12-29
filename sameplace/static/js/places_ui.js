/* ==========================================================================
   sameplace — Places UI Controller
   Copy-button invoker commands, popover fallback, kappa colors,
   Horizontal / Vertical layout switch, draggable workspace splitter,
   and URL query-parameter state persistence.
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_LAYOUT_KEY = 'sameplace.places.layoutMode';
  const STORAGE_SPLIT_H_KEY = 'sameplace.places.splitHorizontalPct';
  const STORAGE_SPLIT_V_KEY = 'sameplace.places.splitVerticalPct';
  const STORAGE_HIGHLIGHT_KEY = 'sameplace.places.highlightMatches';
  const STORAGE_MATCH_COLOR_KEY = 'sameplace.places.matchColor';
  const STORAGE_PIN_LEADERBOARD_KEY = 'sameplace.places.pinLeaderboard';
  const STORAGE_LOOKUP_ACTIONS_KEY = 'sameplace.places.lookupActions';
  const DEFAULT_MATCH_COLOR = '#16a34a';
  const DEFAULT_MATCH_INK = '#166534';
  const DEFAULT_VERTICAL_SPLIT = 60;
  const MAX_LOOKUP_ACTIONS = 12;
  const VALID_LAYOUTS = ['horizontal', 'vertical', 'overlay'];
  const URL_STATE_KEYS = ['view', 'style', 'split'];
  const DEFAULT_GUIDE_URL = 'https://docs.overturemaps.org/guides/places/labeling-guide/';

  /* ---------- URL Query Param State Sync ---------- */
  function syncStateLinks() {
    document.querySelectorAll('a[data-preserve-state]').forEach((link) => {
      const base = link.dataset.baseHref || link.getAttribute('href').split('?')[0];
      link.dataset.baseHref = base;
      link.setAttribute('href', SameplaceState.withState(base));
    });
  }

  const SameplaceState = {
    getParam(name) {
      return new URLSearchParams(window.location.search).get(name);
    },
    setParams(updates) {
      const url = new URL(window.location.href);
      Object.entries(updates).forEach(([k, v]) => {
        if (!URL_STATE_KEYS.includes(k)) return;
        if (v === null || v === undefined || v === '') url.searchParams.delete(k);
        else url.searchParams.set(k, String(v));
      });
      const nextHref = `${url.pathname}${url.search}${url.hash}`;
      if (nextHref !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(null, '', nextHref);
      }
      syncStateLinks();
    },
    withState(rawUrl) {
      const url = new URL(rawUrl, window.location.href);
      const current = new URLSearchParams(window.location.search);
      URL_STATE_KEYS.forEach((k) => {
        const v = current.get(k);
        if (v) url.searchParams.set(k, v);
        else url.searchParams.delete(k);
      });
      return `${url.pathname}${url.search}${url.hash}`;
    },
  };
  window.SameplaceState = SameplaceState;

  const copyTimers = new WeakMap();
  const activeCopyButtons = new Set();
  let lastCopyAnnouncement = '';

  function legacyCopy(text) {
    const previousFocus = document.activeElement;
    const field = Object.assign(document.createElement('textarea'), { value: text });
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } finally {
      field.remove();
      previousFocus?.focus?.({ preventScroll: true });
    }
  }

  function clearCopyTimers(button) {
    const timers = copyTimers.get(button);
    if (!timers) return;
    clearTimeout(timers.hide);
    clearTimeout(timers.clear);
    copyTimers.delete(button);
  }

  function dismissCopyTip(button, immediate) {
    const tip = button.nextElementSibling;
    clearCopyTimers(button);
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    activeCopyButtons.delete(button);
    if (!tip) return;
    if (immediate) {
      tip.textContent = '';
    } else {
      const clearId = setTimeout(() => {
        if (!button.hasAttribute('data-copied') && !button.hasAttribute('data-failed')) {
          tip.textContent = '';
        }
      }, 200);
      copyTimers.set(button, { hide: null, clear: clearId });
    }
  }

  function dismissActiveCopyTips() {
    if (!activeCopyButtons.size) return;
    Array.from(activeCopyButtons).forEach((btn) => dismissCopyTip(btn, true));
  }

  function positionCopyTip(button, tip) {
    const btnRect = button.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const gap = 6;
    const topbar = document.querySelector('.sp-topbar');
    const panelScroll = button.closest('.sp-panel-scroll');
    const minTop = Math.max(
      8,
      topbar ? Math.ceil(topbar.getBoundingClientRect().bottom) + 4 : 8,
      panelScroll ? Math.ceil(panelScroll.getBoundingClientRect().top) + 4 : 8
    );
    const topAbove = btnRect.top - tipRect.height - gap;
    const top =
      topAbove >= minTop
        ? topAbove
        : Math.min(window.innerHeight - tipRect.height - 8, btnRect.bottom + gap);
    const centeredLeft = btnRect.left + (btnRect.width - tipRect.width) / 2;
    const left = Math.max(8, Math.min(window.innerWidth - tipRect.width - 8, centeredLeft));
    tip.style.top = `${Math.round(top)}px`;
    tip.style.left = `${Math.round(left)}px`;
  }

  function reportCopy(button, ok) {
    const tip = button.nextElementSibling;
    clearCopyTimers(button);
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    let message = ok ? 'Copied' : 'Copy failed';
    if (message === lastCopyAnnouncement) message += '\u00A0';
    lastCopyAnnouncement = message;
    if (tip) {
      tip.textContent = message;
      positionCopyTip(button, tip);
      void tip.offsetWidth;
    } else {
      void button.offsetWidth;
    }
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    activeCopyButtons.add(button);
    const hideId = setTimeout(() => dismissCopyTip(button, false), 1800);
    copyTimers.set(button, { hide: hideId, clear: null });
  }

  async function runCopy(button, target) {
    if (!target) return;
    const text = target.matches('input, textarea') ? target.value : target.innerText.trim();
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else if (!legacyCopy(text)) {
        throw new Error('Copy failed');
      }
      reportCopy(button, true);
    } catch {
      try {
        if (legacyCopy(text)) {
          reportCopy(button, true);
          return;
        }
      } catch {
        // ignore
      }
      reportCopy(button, false);
    }
  }

  function initCopyButtons() {
    if ('CommandEvent' in window) {
      document.addEventListener(
        'command',
        (event) => {
          if (event.command === '--copy') runCopy(event.source, event.target);
        },
        true
      );
    } else {
      document.addEventListener('click', (event) => {
        if (event.defaultPrevented) return;
        const button = event.target.closest('button[command="--copy"]');
        if (!button) return;
        const target = document.getElementById(button.getAttribute('commandfor'));
        if (target) runCopy(button, target);
      });
    }
    document.addEventListener('scroll', dismissActiveCopyTips, true);
    window.addEventListener('resize', dismissActiveCopyTips);
  }

  function getOpenPopover() {
    if (Object.hasOwn(HTMLElement.prototype, 'popover')) {
      return document.querySelector('[popover].sp-popover:popover-open');
    }
    return document.querySelector('[popover].sp-popover.\\:popover-open');
  }

  function positionPopoverFallback(trigger, target) {
    if (!trigger || !target || window.CSS?.supports?.('position-area', 'block-end')) return;
    const r = trigger.getBoundingClientRect();
    target.style.top = `${Math.round(r.bottom + 6)}px`;
    target.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    target.style.left = 'auto';
    target.style.bottom = 'auto';
  }

  function initPopoverFallback() {
    const hasNativePopover = Object.hasOwn(HTMLElement.prototype, 'popover');
    const hasAnchorPos = Boolean(window.CSS?.supports?.('position-area', 'block-end'));
    const pairs = [];
    document.querySelectorAll('[popovertarget]').forEach((trigger) => {
      const target = document.getElementById(trigger.getAttribute('popovertarget'));
      if (target) pairs.push({ trigger, target });
    });
    if (!pairs.length) return;

    if (!hasAnchorPos) {
      const syncOpenPosition = () => {
        const open = getOpenPopover();
        if (!open) return;
        const match = pairs.find((p) => p.target === open);
        if (match) positionPopoverFallback(match.trigger, match.target);
      };
      window.addEventListener('resize', syncOpenPosition);
      if (hasNativePopover) {
        pairs.forEach(({ trigger, target }) => {
          target.addEventListener('beforetoggle', (e) => {
            if (e.newState === 'open') positionPopoverFallback(trigger, target);
          });
        });
      }
    }

    if (hasNativePopover) return;

    pairs.forEach(({ trigger, target }) => {
      trigger.addEventListener('click', () => {
        const willOpen = !target.classList.contains(':popover-open');
        pairs.forEach((p) => {
          if (p.target !== target) p.target.classList.remove(':popover-open');
        });
        target.classList.toggle(':popover-open', willOpen);
        if (willOpen) positionPopoverFallback(trigger, target);
      });
    });

    document.addEventListener('click', (e) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : null;
      pairs.forEach(({ trigger, target }) => {
        const inside = path
          ? path.includes(target) || path.includes(trigger)
          : target.contains(e.target) || trigger.contains(e.target);
        if (!inside) {
          target.classList.remove(':popover-open');
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const open = pairs.find((p) => p.target.classList.contains(':popover-open'));
      if (!open) return;
      open.target.classList.remove(':popover-open');
      open.trigger.focus({ preventScroll: true });
    });
  }

  function applySwitchFallback(input) {
    if (input && !('switch' in HTMLInputElement.prototype)) {
      input.setAttribute('role', 'switch');
      input.classList.add('is-switch-fallback');
    }
  }

  function computeMatchInk(hex) {
    return typeof window.__sameplaceMatchInk === 'function'
      ? window.__sameplaceMatchInk(hex)
      : DEFAULT_MATCH_INK;
  }

  function initHighlightMatches() {
    const root = document.documentElement;
    const toggle = document.getElementById('sp-setting-highlight-matches');
    const colorRow = document.getElementById('sp-setting-color-row');
    const colorInput = document.getElementById('sp-setting-match-color');
    const colorHex = document.getElementById('sp-setting-match-color-hex');
    const resetBtn = document.getElementById('sp-setting-match-color-reset');
    applySwitchFallback(toggle);

    let enabled = true;
    let color = DEFAULT_MATCH_COLOR;
    try {
      const raw = localStorage.getItem(STORAGE_HIGHLIGHT_KEY);
      if (raw === 'false' || raw === '0' || raw === 'off') enabled = false;
      const savedColor = localStorage.getItem(STORAGE_MATCH_COLOR_KEY);
      if (savedColor && /^#[0-9a-f]{6}$/i.test(savedColor)) {
        color = savedColor.toLowerCase();
      }
    } catch {
      // ignore
    }

    function syncControls() {
      const isDefault = color === DEFAULT_MATCH_COLOR;
      if (toggle) toggle.checked = enabled;
      if (colorInput) {
        colorInput.value = color;
        colorInput.disabled = !enabled;
      }
      if (colorHex) colorHex.textContent = color;
      if (resetBtn) resetBtn.disabled = !enabled || isDefault;
      if (colorRow) colorRow.classList.toggle('is-disabled', !enabled);
    }

    function applyColor(nextColor, persist) {
      if (!/^#[0-9a-f]{6}$/i.test(nextColor)) return;
      color = nextColor.toLowerCase();
      if (color === DEFAULT_MATCH_COLOR) {
        root.style.removeProperty('--sp-same-color');
        root.style.removeProperty('--sp-same-ink');
      } else {
        root.style.setProperty('--sp-same-color', color);
        root.style.setProperty('--sp-same-ink', computeMatchInk(color));
      }
      if (persist) {
        try {
          if (color === DEFAULT_MATCH_COLOR) localStorage.removeItem(STORAGE_MATCH_COLOR_KEY);
          else localStorage.setItem(STORAGE_MATCH_COLOR_KEY, color);
        } catch {
          // ignore
        }
      }
      syncControls();
    }

    function applyToggle(nextEnabled, persist) {
      enabled = Boolean(nextEnabled);
      if (enabled) delete root.dataset.highlightMatches;
      else root.dataset.highlightMatches = 'off';
      if (persist) {
        try {
          localStorage.setItem(STORAGE_HIGHLIGHT_KEY, String(enabled));
        } catch {
          // ignore
        }
      }
      syncControls();
    }

    applyColor(color, false);
    applyToggle(enabled, false);

    if (toggle) {
      toggle.addEventListener('change', () => applyToggle(toggle.checked, true));
    }
    if (colorInput) {
      const onColor = () => applyColor(colorInput.value, true);
      colorInput.addEventListener('input', onColor);
      colorInput.addEventListener('change', onColor);
    }
    if (resetBtn) {
      resetBtn.addEventListener('click', () => applyColor(DEFAULT_MATCH_COLOR, true));
    }
  }

  function initPinLeaderboard() {
    const root = document.documentElement;
    const toggle = document.getElementById('sp-setting-pin-leaderboard');
    const unpinBtn = document.getElementById('sp-unpin-leaderboard');
    applySwitchFallback(toggle);

    let pinned = false;
    try {
      pinned = localStorage.getItem(STORAGE_PIN_LEADERBOARD_KEY) === 'true';
    } catch {
      // ignore
    }

    function apply(nextPinned, persist) {
      pinned = Boolean(nextPinned);
      if (pinned) root.dataset.pinLeaderboard = 'on';
      else delete root.dataset.pinLeaderboard;
      if (toggle) toggle.checked = pinned;
      if (persist) {
        try {
          if (pinned) localStorage.setItem(STORAGE_PIN_LEADERBOARD_KEY, 'true');
          else localStorage.removeItem(STORAGE_PIN_LEADERBOARD_KEY);
        } catch {
          // ignore
        }
      }
    }

    apply(pinned, false);
    if (toggle) {
      toggle.addEventListener('change', () => apply(toggle.checked, true));
    }
    if (unpinBtn) {
      unpinBtn.addEventListener('click', () => apply(false, true));
    }
  }

  /* ---------- User-Definable Lookup Buttons ---------- */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const LOOKUP_ICONS = {
    pin: {
      name: 'Map pin',
      shapes: [
        ['path', { d: 'M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z' }],
        ['circle', { cx: '12', cy: '10', r: '3' }],
      ],
    },
    search: {
      name: 'Search',
      shapes: [
        ['circle', { cx: '11', cy: '11', r: '7' }],
        ['line', { x1: '21', y1: '21', x2: '16.65', y2: '16.65' }],
      ],
    },
    streetview: {
      name: 'Street View',
      shapes: [
        ['circle', { cx: '12', cy: '5', r: '2.5' }],
        ['path', { d: 'M9 17v-5a3 3 0 0 1 6 0v5' }],
        ['path', { d: 'M5 19.5c2 1.2 4.5 1.8 7 1.8s5-.6 7-1.8' }],
      ],
    },
    translate: {
      name: 'Translate',
      shapes: [
        ['path', { d: 'M5 8l6 6' }],
        ['path', { d: 'M4 14l6-6 2-3' }],
        ['path', { d: 'M2 5h12' }],
        ['path', { d: 'M7 2h1' }],
        ['path', { d: 'M22 22l-5-10-5 10' }],
        ['path', { d: 'M14 18h6' }],
      ],
    },
    globe: {
      name: 'Globe',
      shapes: [
        ['circle', { cx: '12', cy: '12', r: '9' }],
        ['line', { x1: '3', y1: '12', x2: '21', y2: '12' }],
        ['path', { d: 'M12 3a13.5 13.5 0 0 1 0 18a13.5 13.5 0 0 1 0-18z' }],
      ],
    },
    compass: {
      name: 'Compass',
      shapes: [
        ['circle', { cx: '12', cy: '12', r: '9' }],
        ['polygon', { points: '16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9 16.2 7.8' }],
      ],
    },
    link: {
      name: 'Link',
      shapes: [
        ['path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }],
        ['path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' }],
      ],
    },
    building: {
      name: 'Building',
      shapes: [
        ['rect', { x: '4', y: '3', width: '16', height: '18', rx: '2' }],
        ['path', { d: 'M9 21v-4h6v4' }],
        ['path', { d: 'M8 7h2M14 7h2M8 11h2M14 11h2' }],
      ],
    },
    phone: {
      name: 'Phone',
      shapes: [
        ['path', { d: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z' }],
      ],
    },
    mail: {
      name: 'Mail',
      shapes: [
        ['rect', { x: '3', y: '5', width: '18', height: '14', rx: '2' }],
        ['polyline', { points: '3 7 12 13 21 7' }],
      ],
    },
    star: {
      name: 'Star',
      shapes: [
        ['polygon', { points: '12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2' }],
      ],
    },
  };

  const LOOKUP_PRESET_GROUPS = [
    {
      group: 'Maps',
      items: [
        { label: 'Google Maps', icon: 'pin', url: 'https://www.google.com/maps/search/?api=1&query={query}' },
        { label: 'OpenStreetMap', icon: 'pin', url: 'https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=18/{lat}/{lon}' },
        { label: 'Apple Maps', icon: 'pin', url: 'https://maps.apple.com/?ll={lat},{lon}&q={query}' },
        { label: 'Bing Maps', icon: 'pin', url: 'https://www.bing.com/maps?cp={lat}~{lon}&lvl=18&q={query}' },
      ],
    },
    {
      group: 'Web search',
      items: [
        { label: 'Google Search', icon: 'search', url: 'https://www.google.com/search?q={web_query}' },
        { label: 'DuckDuckGo', icon: 'search', url: 'https://duckduckgo.com/?q={web_query}' },
        { label: 'Bing Search', icon: 'search', url: 'https://www.bing.com/search?q={web_query}' },
        { label: 'Kagi', icon: 'search', url: 'https://kagi.com/search?q={web_query}' },
        { label: 'Startpage', icon: 'search', url: 'https://www.startpage.com/do/search?q={web_query}' },
      ],
    },
    {
      group: 'Street imagery',
      items: [
        { label: 'Google Street View', icon: 'streetview', url: 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={lat},{lon}' },
        { label: 'Mapillary', icon: 'streetview', url: 'https://www.mapillary.com/app/?lat={lat}&lng={lon}&z=18' },
        { label: 'Panoramax', icon: 'streetview', url: 'https://api.panoramax.xyz/#focus=map&map=18/{lat}/{lon}' },
      ],
    },
    {
      group: 'Translate',
      items: [
        { label: 'Google Translate', icon: 'translate', url: 'https://translate.google.com/?sl=auto&tl=en&text={name}' },
        { label: 'DeepL', icon: 'translate', url: 'https://www.deepl.com/translator#auto/en/{name}' },
      ],
    },
  ];

  const DEFAULT_LOOKUP_ACTIONS = [
    LOOKUP_PRESET_GROUPS[0].items[0],
    { ...LOOKUP_PRESET_GROUPS[1].items[0], label: 'Web Search' },
    { ...LOOKUP_PRESET_GROUPS[2].items[0], label: 'Street View' },
    { ...LOOKUP_PRESET_GROUPS[3].items[0], label: 'Translate' },
  ];

  const ALLOWED_LOOKUP_PLACEHOLDERS = new Set([
    'name', 'address', 'query', 'web_query', 'lat', 'lon',
    'phone', 'email', 'website', 'brand', 'provider', 'id',
  ]);
  const REQUIRED_LOOKUP_PLACEHOLDERS = new Set(['name', 'web_query', 'phone', 'email', 'website', 'brand']);
  const LOOKUP_URL_CHARS_RE = /^https?:\/\/[^\s\u0000-\u001f\u007f]+$/i;
  const glyphSegmenter =
    typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
      : null;

  function sanitizeGlyph(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    if (glyphSegmenter) {
      return Array.from(glyphSegmenter.segment(trimmed), (s) => s.segment).slice(0, 2).join('');
    }
    return Array.from(trimmed).slice(0, 2).join('');
  }

  function isSafeHttpUrl(raw) {
    if (!LOOKUP_URL_CHARS_RE.test(raw)) return false;
    try {
      const parsed = new URL(raw);
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }

  function validateLookupUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (!LOOKUP_URL_CHARS_RE.test(trimmed)) {
      return { ok: false, error: 'URL template must start with https:// or http:// with no spaces.' };
    }
    const authority = trimmed.replace(/^https?:\/\//i, '').split(/[/?#\\]/, 1)[0];
    if (!authority || /[{}]/.test(authority)) {
      return { ok: false, error: 'Enter a valid https:// or http:// URL with a fixed hostname.' };
    }
    const tokenMatches = trimmed.matchAll(/\{([^}]*)\}/g);
    for (const match of tokenMatches) {
      const key = match[1].toLowerCase();
      if (!ALLOWED_LOOKUP_PLACEHOLDERS.has(key)) {
        return { ok: false, error: `Unknown placeholder {${match[1]}}.` };
      }
    }
    const probed = trimmed.replace(/\{([a-z_]+)\}/gi, (_, k) => {
      const key = k.toLowerCase();
      if (key === 'lat' || key === 'lon') return '1.0';
      if (key === 'website') return 'https%3A%2F%2Fexample.com';
      return 'a%20b';
    });
    if (/[{}]/.test(probed)) {
      return { ok: false, error: 'Unmatched brace in URL template.' };
    }
    if (!isSafeHttpUrl(probed)) {
      return { ok: false, error: 'Enter a valid https:// or http:// URL with a fixed hostname.' };
    }
    return { ok: true, url: trimmed };
  }

  function isValidLookupUrl(raw) {
    return validateLookupUrl(raw).ok;
  }

  function sanitizeAction(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const label = String(raw.label || '').trim().slice(0, 40);
    const url = String(raw.url || '').trim();
    if (!label || !isValidLookupUrl(url)) return null;
    const icon = Object.prototype.hasOwnProperty.call(LOOKUP_ICONS, raw.icon) ? raw.icon : 'link';
    const glyph = sanitizeGlyph(raw.glyph);
    return glyph ? { label, icon, glyph, url } : { label, icon, url };
  }

  function cloneDefaults() {
    return DEFAULT_LOOKUP_ACTIONS.map((a) => ({ ...a }));
  }

  function isDefaultActionList(actions) {
    if (actions.length !== DEFAULT_LOOKUP_ACTIONS.length) return false;
    return actions.every((a, i) => {
      const d = DEFAULT_LOOKUP_ACTIONS[i];
      return a.label === d.label && a.icon === d.icon && a.url === d.url && !a.glyph;
    });
  }

  function loadStoredLookupActions() {
    try {
      const raw = localStorage.getItem(STORAGE_LOOKUP_ACTIONS_KEY);
      if (raw === null) return { actions: cloneDefaults(), hasCustom: false };
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { actions: cloneDefaults(), hasCustom: false };
      const valid = parsed.map(sanitizeAction).filter(Boolean).slice(0, MAX_LOOKUP_ACTIONS);
      if (parsed.length > 0 && valid.length === 0) {
        return { actions: cloneDefaults(), hasCustom: false };
      }
      return { actions: valid, hasCustom: true };
    } catch {
      return { actions: cloneDefaults(), hasCustom: false };
    }
  }

  function createActionGraphic(action) {
    if (action.glyph) {
      const span = document.createElement('span');
      span.className = 'sp-icon-glyph';
      span.setAttribute('aria-hidden', 'true');
      span.textContent = action.glyph;
      return span;
    }
    const spec = LOOKUP_ICONS[action.icon] || LOOKUP_ICONS.link;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    spec.shapes.forEach(([tag, attrs]) => {
      const node = document.createElementNS(SVG_NS, tag);
      Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
      svg.appendChild(node);
    });
    return svg;
  }

  function resolveLookupUrl(template, rec) {
    if (!rec) return null;
    let missingRequired = false;
    const resolved = template.replace(/\{([a-z_]+)\}/gi, (match, rawKey) => {
      const key = rawKey.toLowerCase();
      if (!ALLOWED_LOOKUP_PLACEHOLDERS.has(key)) return match;
      const val = rec[key];
      if (REQUIRED_LOOKUP_PLACEHOLDERS.has(key) && !val) {
        missingRequired = true;
        return '';
      }
      return encodeURIComponent(String(val ?? ''));
    });
    if (missingRequired || !isSafeHttpUrl(resolved)) return null;
    return resolved;
  }

  function initLookupActions() {
    const listEl = document.getElementById('sp-lookup-list');
    const resetBtn = document.getElementById('sp-lookup-reset');
    const form = document.getElementById('sp-lookup-add-form');
    const presetSel = document.getElementById('sp-lookup-preset');
    const labelInput = document.getElementById('sp-lookup-label');
    const iconSel = document.getElementById('sp-lookup-icon');
    const glyphInput = document.getElementById('sp-lookup-glyph');
    const urlInput = document.getElementById('sp-lookup-url');
    const errorEl = document.getElementById('sp-lookup-error');
    const compRoot = document.querySelector('.sp-comparison[data-lookup-records]');

    let records = null;
    if (compRoot) {
      try {
        records = JSON.parse(compRoot.dataset.lookupRecords || '{}');
      } catch {
        records = null;
      }
    }

    const loaded = loadStoredLookupActions();
    let actions = loaded.actions;

    function showError(msg, badInput) {
      if (labelInput) labelInput.removeAttribute('aria-invalid');
      if (urlInput) urlInput.removeAttribute('aria-invalid');
      if (!errorEl) return;
      if (msg) {
        errorEl.textContent = msg;
        errorEl.hidden = false;
        if (badInput) badInput.setAttribute('aria-invalid', 'true');
      } else {
        errorEl.textContent = '';
        errorEl.hidden = true;
      }
    }

    function renderRecordButtons() {
      if (!records) return;
      document.querySelectorAll('.sp-rec-actions[data-rec-letter]').forEach((container) => {
        const letter = container.dataset.recLetter;
        const rec = records[letter];
        if (!rec) return;
        const copyWrap = container.querySelector('.copy-wrap');
        if (copyWrap) copyWrap.remove();
        container.textContent = '';

        actions.forEach((action) => {
          const href = resolveLookupUrl(action.url, rec);
          if (!href) return;
          const a = document.createElement('a');
          a.className = 'sp-icon-link';
          a.href = href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          const desc = `${action.label} (Record ${letter})`;
          a.title = desc;
          a.setAttribute('aria-label', desc);
          a.appendChild(createActionGraphic(action));
          container.appendChild(a);
        });

        if (copyWrap) container.appendChild(copyWrap);
      });
    }

    function persistAndRender() {
      try {
        if (isDefaultActionList(actions)) {
          localStorage.removeItem(STORAGE_LOOKUP_ACTIONS_KEY);
        } else {
          localStorage.setItem(STORAGE_LOOKUP_ACTIONS_KEY, JSON.stringify(actions));
        }
      } catch {
        // ignore
      }
      renderSettingsList();
      renderRecordButtons();
    }

    function makeMiniBtn(text, title, ariaLabel, role, disabled, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-mini-btn';
      btn.dataset.btnRole = role;
      btn.textContent = text;
      btn.disabled = disabled;
      btn.title = title;
      btn.setAttribute('aria-label', ariaLabel);
      btn.addEventListener('click', onClick);
      return btn;
    }

    function restoreListFocus(targetIdx, preferredRole) {
      if (!listEl) return;
      const rows = listEl.querySelectorAll('.sp-lookup-item');
      if (!rows.length) {
        (presetSel || resetBtn)?.focus({ preventScroll: true });
        return;
      }
      const row = rows[Math.max(0, Math.min(rows.length - 1, targetIdx))];
      const order = [preferredRole, 'up', 'down', 'del'];
      for (const role of order) {
        const candidate = row.querySelector(`button[data-btn-role="${role}"]:not(:disabled)`);
        if (candidate) {
          candidate.focus({ preventScroll: true });
          return;
        }
      }
    }

    function renderSettingsList() {
      if (!listEl) return;
      listEl.textContent = '';
      if (resetBtn) resetBtn.disabled = isDefaultActionList(actions);

      if (!actions.length) {
        const empty = document.createElement('li');
        empty.className = 'sp-lookup-empty';
        empty.textContent = 'No external lookup buttons. Add one below or reset defaults.';
        listEl.appendChild(empty);
        return;
      }

      actions.forEach((action, idx) => {
        const li = document.createElement('li');
        li.className = 'sp-lookup-item';

        const iconBox = document.createElement('span');
        iconBox.className = 'sp-lookup-item-icon';
        iconBox.appendChild(createActionGraphic(action));

        const info = document.createElement('div');
        info.className = 'sp-lookup-item-info';
        const lbl = document.createElement('span');
        lbl.className = 'sp-lookup-item-label';
        lbl.textContent = action.label;
        const urlSpan = document.createElement('span');
        urlSpan.className = 'sp-lookup-item-url';
        urlSpan.textContent = action.url;
        urlSpan.title = action.url;
        info.append(lbl, urlSpan);

        const ctrls = document.createElement('div');
        ctrls.className = 'sp-lookup-item-controls';
        ctrls.append(
          makeMiniBtn('↑', 'Move up', `Move ${action.label} up`, 'up', idx === 0, () => {
            if (idx === 0) return;
            [actions[idx - 1], actions[idx]] = [actions[idx], actions[idx - 1]];
            persistAndRender();
            restoreListFocus(idx - 1, 'up');
          }),
          makeMiniBtn('↓', 'Move down', `Move ${action.label} down`, 'down', idx === actions.length - 1, () => {
            if (idx >= actions.length - 1) return;
            [actions[idx + 1], actions[idx]] = [actions[idx], actions[idx + 1]];
            persistAndRender();
            restoreListFocus(idx + 1, 'down');
          }),
          makeMiniBtn('×', 'Remove', `Remove ${action.label}`, 'del', false, () => {
            actions.splice(idx, 1);
            showError('');
            persistAndRender();
            restoreListFocus(idx, 'del');
          })
        );

        li.append(iconBox, info, ctrls);
        listEl.appendChild(li);
      });
    }

    if (iconSel) {
      iconSel.textContent = '';
      Object.entries(LOOKUP_ICONS).forEach(([key, spec]) => {
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = spec.name;
        iconSel.appendChild(opt);
      });
    }

    const presetLookup = new Map();
    if (presetSel) {
      presetSel.textContent = '';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Choose a preset or enter custom…';
      presetSel.appendChild(placeholder);

      LOOKUP_PRESET_GROUPS.forEach(({ group, items }, gi) => {
        const og = document.createElement('optgroup');
        og.label = group;
        items.forEach((item, ii) => {
          const id = `${gi}:${ii}`;
          presetLookup.set(id, item);
          const opt = document.createElement('option');
          opt.value = id;
          opt.textContent = item.label;
          og.appendChild(opt);
        });
        presetSel.appendChild(og);
      });

      const customOpt = document.createElement('option');
      customOpt.value = '__custom__';
      customOpt.textContent = 'Custom URL…';
      presetSel.appendChild(customOpt);

      presetSel.addEventListener('change', () => {
        showError('');
        const val = presetSel.value;
        if (!val) return;
        if (val === '__custom__') {
          if (labelInput) {
            labelInput.value = '';
            labelInput.focus();
          }
          if (iconSel) iconSel.value = 'link';
          if (glyphInput) glyphInput.value = '';
          if (urlInput) urlInput.value = '';
          return;
        }
        const preset = presetLookup.get(val);
        if (!preset) return;
        if (labelInput) labelInput.value = preset.label;
        if (iconSel) iconSel.value = preset.icon;
        if (glyphInput) glyphInput.value = '';
        if (urlInput) urlInput.value = preset.url;
      });
    }

    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        showError('');
        if (actions.length >= MAX_LOOKUP_ACTIONS) {
          showError(`Maximum of ${MAX_LOOKUP_ACTIONS} lookup buttons reached.`);
          return;
        }
        const label = (labelInput?.value || '').trim();
        const url = (urlInput?.value || '').trim();
        if (!label) {
          showError('Enter a button label.', labelInput);
          labelInput?.focus();
          return;
        }
        const urlCheck = validateLookupUrl(url);
        if (!urlCheck.ok) {
          showError(urlCheck.error, urlInput);
          urlInput?.focus();
          return;
        }
        const entry = sanitizeAction({
          label,
          icon: iconSel?.value || 'link',
          glyph: glyphInput?.value || '',
          url: urlCheck.url,
        });
        if (!entry) {
          showError('Invalid lookup button configuration.', urlInput);
          return;
        }
        actions.push(entry);
        persistAndRender();
        if (presetSel) presetSel.value = '';
        if (labelInput) labelInput.value = '';
        if (glyphInput) glyphInput.value = '';
        if (urlInput) urlInput.value = '';
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        actions = cloneDefaults();
        showError('');
        persistAndRender();
        presetSel?.focus({ preventScroll: true });
      });
    }

    renderSettingsList();
    if (loaded.hasCustom) {
      renderRecordButtons();
    }
  }

  function initKappaColors() {
    document.querySelectorAll('.sp-kappa[data-kappa]').forEach((el) => {
      const kappa = parseFloat(el.dataset.kappa);
      if (Number.isNaN(kappa)) return;
      if (kappa >= 0.8) el.classList.add('kappa-excellent');
      else if (kappa >= 0.6) el.classList.add('kappa-high');
      else if (kappa >= 0.4) el.classList.add('kappa-medium');
      else el.classList.add('kappa-low');
    });
  }

  function initWorkspaceLayout() {
    const workspace = document.getElementById('sp-workspace');
    const splitter = document.getElementById('sp-splitter');
    const buttons = Array.from(document.querySelectorAll('[data-layout-mode]'));
    if (!workspace) return;

    function getSavedSplit(mode, allowUrl) {
      if (mode === 'overlay') return null;
      if (allowUrl) {
        const urlSplit = parseFloat(SameplaceState.getParam('split'));
        if (!Number.isNaN(urlSplit) && urlSplit >= 20 && urlSplit <= 82) return urlSplit;
      }
      try {
        const raw = localStorage.getItem(mode === 'vertical' ? STORAGE_SPLIT_V_KEY : STORAGE_SPLIT_H_KEY);
        const val = parseFloat(raw);
        if (!Number.isNaN(val) && val >= 20 && val <= 82) return val;
      } catch {
        // ignore
      }
      return null;
    }

    function applyLayout(mode, persist, allowUrlSplit) {
      const clean = VALID_LAYOUTS.includes(mode) ? mode : 'horizontal';
      const prev = workspace.dataset.layout;
      workspace.dataset.layout = clean;

      let urlSplit = null;
      if (clean === 'overlay') {
        delete workspace.dataset.customSplit;
        workspace.style.removeProperty('--sp-split-size');
      } else if (clean === 'horizontal') {
        const saved = getSavedSplit('horizontal', allowUrlSplit);
        if (saved !== null) {
          workspace.dataset.customSplit = 'true';
          workspace.style.setProperty('--sp-split-size', `${saved}%`);
          urlSplit = Math.round(saved);
        } else {
          delete workspace.dataset.customSplit;
          workspace.style.removeProperty('--sp-split-size');
        }
      } else {
        delete workspace.dataset.customSplit;
        const saved = getSavedSplit('vertical', allowUrlSplit);
        const splitVal = saved !== null ? saved : DEFAULT_VERTICAL_SPLIT;
        workspace.style.setProperty('--sp-split-size', `${splitVal}%`);
        urlSplit = Math.abs(splitVal - DEFAULT_VERTICAL_SPLIT) < 0.5 ? null : Math.round(splitVal);
      }

      buttons.forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.layoutMode === clean));
      });
      if (persist) {
        try {
          localStorage.setItem(STORAGE_LAYOUT_KEY, clean);
        } catch {
          // ignore
        }
      }
      SameplaceState.setParams({ view: clean, split: urlSplit });
      requestAnimationFrame(() => {
        window.SameplaceMap?.resize();
        if (persist && prev !== clean) {
          window.SameplaceMap?.recenter(false);
        }
      });
    }

    const urlView = SameplaceState.getParam('view');
    let initial = 'horizontal';
    if (VALID_LAYOUTS.includes(urlView)) {
      initial = urlView;
    } else {
      try {
        const stored = localStorage.getItem(STORAGE_LAYOUT_KEY);
        if (VALID_LAYOUTS.includes(stored)) initial = stored;
      } catch {
        // ignore
      }
    }
    applyLayout(initial, false, true);

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => applyLayout(btn.dataset.layoutMode, true, false));
    });

    const narrowMq = window.matchMedia('(max-width: 860px)');
    const onBreakpointChange = () => {
      const layout = workspace.dataset.layout || 'horizontal';
      if (!narrowMq.matches && (layout === 'vertical' || layout === 'overlay')) {
        applyLayout(layout, false, true);
      }
      requestAnimationFrame(() => {
        window.SameplaceMap?.resize();
        if (layout === 'overlay') window.SameplaceMap?.recenter(false);
      });
    };
    if (typeof narrowMq.addEventListener === 'function') {
      narrowMq.addEventListener('change', onBreakpointChange);
    }

    if (splitter) {
      let dragging = false;
      let moved = false;

      splitter.addEventListener('pointerdown', (e) => {
        dragging = true;
        moved = false;
        splitter.classList.add('is-dragging');
        splitter.setPointerCapture(e.pointerId);
        e.preventDefault();
      });

      splitter.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        moved = true;
        const rect = workspace.getBoundingClientRect();
        const isVertical = workspace.dataset.layout === 'vertical' && window.innerWidth > 860;
        const ratio = isVertical
          ? ((e.clientX - rect.left) / rect.width) * 100
          : ((e.clientY - rect.top) / rect.height) * 100;
        const clamped = Math.max(20, Math.min(82, ratio));
        if (!isVertical) workspace.dataset.customSplit = 'true';
        workspace.style.setProperty('--sp-split-size', `${clamped.toFixed(1)}%`);
        window.SameplaceMap?.resize();
      });

      function stopDrag(e) {
        if (!dragging) return;
        dragging = false;
        splitter.classList.remove('is-dragging');
        if (e?.pointerId != null && splitter.hasPointerCapture(e.pointerId)) {
          splitter.releasePointerCapture(e.pointerId);
        }
        if (moved) {
          const layout = workspace.dataset.layout || 'horizontal';
          const isTransientNarrow = layout === 'overlay' || (layout === 'vertical' && window.innerWidth <= 860);
          const current = parseFloat(workspace.style.getPropertyValue('--sp-split-size'));
          if (!isTransientNarrow && !Number.isNaN(current)) {
            const key = layout === 'vertical' ? STORAGE_SPLIT_V_KEY : STORAGE_SPLIT_H_KEY;
            try {
              localStorage.setItem(key, current.toFixed(1));
            } catch {
              // ignore
            }
            SameplaceState.setParams({ split: Math.round(current) });
          }
          window.SameplaceMap?.resize();
        }
        moved = false;
      }

      splitter.addEventListener('pointerup', stopDrag);
      splitter.addEventListener('pointercancel', stopDrag);
      splitter.addEventListener('dblclick', () => {
        const layout = workspace.dataset.layout || 'horizontal';
        const isTransientNarrow = layout === 'overlay' || (layout === 'vertical' && window.innerWidth <= 860);
        if (isTransientNarrow) {
          delete workspace.dataset.customSplit;
          workspace.style.removeProperty('--sp-split-size');
        } else if (layout === 'horizontal') {
          delete workspace.dataset.customSplit;
          workspace.style.removeProperty('--sp-split-size');
          try {
            localStorage.removeItem(STORAGE_SPLIT_H_KEY);
          } catch {
            // ignore
          }
          SameplaceState.setParams({ split: null });
        } else {
          workspace.style.setProperty('--sp-split-size', `${DEFAULT_VERTICAL_SPLIT}%`);
          try {
            localStorage.removeItem(STORAGE_SPLIT_V_KEY);
          } catch {
            // ignore
          }
          SameplaceState.setParams({ split: null });
        }
        requestAnimationFrame(() => window.SameplaceMap?.resize());
      });
    }
  }

  function initPinHoverSync() {
    document.querySelectorAll('[data-pin-hover]').forEach((el) => {
      const pin = el.dataset.pinHover;
      el.addEventListener('mouseenter', () => window.SameplaceMap?.highlightPin(pin));
      el.addEventListener('mouseleave', () => window.SameplaceMap?.highlightPin(null));
    });
  }

  window.SameplaceUI = {
    hasOpenPopover() {
      return Boolean(getOpenPopover() || document.querySelector('#sp-ml-layers-panel:not([hidden])'));
    },
    openGuide() {
      const link = document.querySelector('[data-guide-link]');
      window.open(link?.href || DEFAULT_GUIDE_URL, '_blank', 'noopener,noreferrer');
    },
    toggleSatellite() {
      window.SameplaceMap?.toggleSatellite();
    },
    recenterMap(animate = true) {
      window.SameplaceMap?.recenter(animate);
    },
    openMapsFor(recordIndex) {
      const layout = document.getElementById('sp-workspace')?.dataset.layout || 'horizontal';
      const viewClass = layout === 'horizontal' ? 'sp-view-horizontal' : 'sp-view-vertical';
      const link =
        document.querySelector(`.${viewClass} .sp-rec-actions[data-rec-num="${recordIndex}"] a.sp-icon-link`) ||
        document.querySelector(`.sp-rec-actions[data-rec-num="${recordIndex}"] a.sp-icon-link`);
      if (link?.href) window.open(link.href, '_blank', 'noopener,noreferrer');
    },
    focusNotes() {
      const notes = document.getElementById('label-notes');
      if (notes) notes.focus();
    },
  };

  document.addEventListener('DOMContentLoaded', () => {
    initCopyButtons();
    initPopoverFallback();
    initKappaColors();
    initHighlightMatches();
    initPinLeaderboard();
    initLookupActions();
    initWorkspaceLayout();
    initPinHoverSync();

    const notes = document.getElementById('label-notes');
    if (notes) {
      notes.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          notes.blur();
        }
      });
    }
  });
})();
