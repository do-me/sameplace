/* ==========================================================================
   sameplace — Places UI Controller
   Copy-button invoker commands, popover fallback, kappa colors,
   Horizontal / Vertical layout switch, draggable workspace splitter,
   and URL query-parameter state persistence.
   ========================================================================== */

(function () {
  'use strict';

  const DEFAULT_MATCH_COLOR = '#16a34a';
  const DEFAULT_MATCH_INK = '#166534';
  const DEFAULT_VERTICAL_SPLIT = 60;
  const MAX_LOOKUP_ACTIONS = 12;
  const MAX_ACTIONS_PARAM_LEN = 4096;
  const VALID_LAYOUTS = ['horizontal', 'vertical'];
  const URL_STATE_KEYS = [
    'view',
    'float',
    'split',
    'rect',
    'style',
    'thematic',
    'satellite',
    'hl',
    'hl_color',
    'pin',
    'actions',
  ];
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
        if (v !== null && v !== '') url.searchParams.set(k, v);
        else url.searchParams.delete(k);
      });
      return `${url.pathname}${url.search}${url.hash}`;
    },
  };
  window.SameplaceState = SameplaceState;

  let sharedCopyTip = null;
  let activeCopyButton = null;
  let copyHideTimer = null;
  let copyClearTimer = null;
  let copyRafId = null;
  let copyGeneration = 0;
  let lastCopyAnnouncement = '';

  function getSharedCopyTip() {
    if (sharedCopyTip && sharedCopyTip.isConnected) return sharedCopyTip;
    const existing = document.getElementById('sp-copy-tip');
    if (existing) {
      sharedCopyTip = existing;
      return sharedCopyTip;
    }
    sharedCopyTip = document.createElement('span');
    sharedCopyTip.id = 'sp-copy-tip';
    sharedCopyTip.className = 'copy-tip';
    sharedCopyTip.setAttribute('role', 'status');
    sharedCopyTip.setAttribute('aria-live', 'polite');
    document.body.appendChild(sharedCopyTip);
    return sharedCopyTip;
  }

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

  function dismissCopyTip(immediate) {
    copyGeneration += 1;
    if (copyRafId !== null) {
      cancelAnimationFrame(copyRafId);
      copyRafId = null;
    }
    clearTimeout(copyHideTimer);
    clearTimeout(copyClearTimer);
    copyHideTimer = null;
    copyClearTimer = null;
    if (activeCopyButton) {
      activeCopyButton.removeAttribute('data-copied');
      activeCopyButton.removeAttribute('data-failed');
      activeCopyButton = null;
    }
    if (!sharedCopyTip) return;
    sharedCopyTip.classList.remove('is-visible');
    if (immediate) {
      sharedCopyTip.textContent = '';
    } else {
      copyClearTimer = setTimeout(() => {
        if (sharedCopyTip && !sharedCopyTip.classList.contains('is-visible')) {
          sharedCopyTip.textContent = '';
        }
      }, 200);
    }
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
    dismissCopyTip(true);
    const tip = getSharedCopyTip();
    const gen = copyGeneration;
    let message = ok ? 'Copied' : 'Copy failed';
    if (message === lastCopyAnnouncement) message += '\u00A0';
    lastCopyAnnouncement = message;
    tip.textContent = '';
    void button.offsetWidth;
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    activeCopyButton = button;
    copyRafId = requestAnimationFrame(() => {
      copyRafId = null;
      if (gen !== copyGeneration || activeCopyButton !== button) return;
      tip.textContent = message;
      positionCopyTip(button, tip);
      void tip.offsetWidth;
      tip.classList.add('is-visible');
    });
    copyHideTimer = setTimeout(() => dismissCopyTip(false), 1800);
  }

  async function runCopyText(button, text) {
    const value = String(text ?? '').trim();
    if (!value) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else if (!legacyCopy(value)) {
        throw new Error('Copy failed');
      }
      reportCopy(button, true);
    } catch {
      try {
        if (legacyCopy(value)) {
          reportCopy(button, true);
          return;
        }
      } catch {
        // ignore
      }
      reportCopy(button, false);
    }
  }

  function runCopyTarget(button, target) {
    if (!target) return;
    const text = target.matches('input, textarea') ? target.value : target.innerText.trim();
    return runCopyText(button, text);
  }

  function initCopyButtons() {
    getSharedCopyTip();
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const cellBtn = event.target.closest('button[data-copy-text]');
      if (cellBtn) {
        runCopyText(cellBtn, cellBtn.dataset.copyText);
        return;
      }
      if (!('CommandEvent' in window)) {
        const cmdBtn = event.target.closest('button[command="--copy"]');
        if (!cmdBtn) return;
        const target = document.getElementById(cmdBtn.getAttribute('commandfor'));
        if (target) runCopyTarget(cmdBtn, target);
      }
    });

    if ('CommandEvent' in window) {
      document.addEventListener(
        'command',
        (event) => {
          if (event.command === '--copy') runCopyTarget(event.source, event.target);
        },
        true
      );
    }
    const dismissNow = () => dismissCopyTip(true);
    document.addEventListener('scroll', dismissNow, true);
    window.addEventListener('resize', dismissNow);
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

    let enabled = SameplaceState.getParam('hl') !== '0';
    let color = DEFAULT_MATCH_COLOR;
    const rawColor = (SameplaceState.getParam('hl_color') || '').trim().toLowerCase();
    if (/^[0-9a-f]{6}$/.test(rawColor)) {
      color = `#${rawColor}`;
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
        SameplaceState.setParams({
          hl_color: color === DEFAULT_MATCH_COLOR ? null : color.slice(1),
        });
      }
      syncControls();
    }

    function applyToggle(nextEnabled, persist) {
      enabled = Boolean(nextEnabled);
      if (enabled) delete root.dataset.highlightMatches;
      else root.dataset.highlightMatches = 'off';
      if (persist) {
        SameplaceState.setParams({ hl: enabled ? null : '0' });
      }
      syncControls();
    }

    applyColor(color, false);
    applyToggle(enabled, false);
    if (toggle) {
      if (SameplaceState.getParam('hl') !== null && enabled) {
        SameplaceState.setParams({ hl: null });
      }
      if (SameplaceState.getParam('hl_color') !== null) {
        SameplaceState.setParams({
          hl_color: color === DEFAULT_MATCH_COLOR ? null : color.slice(1),
        });
      }
    }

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

    let pinned = SameplaceState.getParam('pin') === '1';

    function apply(nextPinned, persist) {
      pinned = Boolean(nextPinned);
      if (pinned) root.dataset.pinLeaderboard = 'on';
      else delete root.dataset.pinLeaderboard;
      if (toggle) toggle.checked = pinned;
      if (persist) {
        SameplaceState.setParams({ pin: pinned ? '1' : null });
      }
    }

    apply(pinned, false);
    if (toggle && SameplaceState.getParam('pin') !== null && !pinned) {
      SameplaceState.setParams({ pin: null });
    }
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
    map: {
      name: 'Map',
      shapes: [
        ['polygon', { points: '3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21 3 6' }],
        ['line', { x1: '9', y1: '3', x2: '9', y2: '18' }],
        ['line', { x1: '15', y1: '6', x2: '15', y2: '21' }],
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
    store: {
      name: 'Store',
      shapes: [
        ['path', { d: 'M3 9l2-5h14l2 5' }],
        ['path', { d: 'M4 9v11h16V9' }],
        ['path', { d: 'M9 20v-6h6v6' }],
      ],
    },
    coffee: {
      name: 'Cafe',
      shapes: [
        ['path', { d: 'M17 8h1a4 4 0 0 1 0 8h-1' }],
        ['path', { d: 'M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z' }],
        ['line', { x1: '6', y1: '2', x2: '6', y2: '5' }],
        ['line', { x1: '10', y1: '2', x2: '10', y2: '5' }],
      ],
    },
    car: {
      name: 'Car',
      shapes: [
        ['path', { d: 'M5 11l2-5h10l2 5' }],
        ['rect', { x: '3', y: '11', width: '18', height: '6', rx: '2' }],
        ['circle', { cx: '7.5', cy: '17', r: '1.5' }],
        ['circle', { cx: '16.5', cy: '17', r: '1.5' }],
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
    camera: {
      name: 'Camera',
      shapes: [
        ['path', { d: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z' }],
        ['circle', { cx: '12', cy: '13', r: '4' }],
      ],
    },
    eye: {
      name: 'View',
      shapes: [
        ['path', { d: 'M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z' }],
        ['circle', { cx: '12', cy: '12', r: '3' }],
      ],
    },
    bookmark: {
      name: 'Bookmark',
      shapes: [
        ['path', { d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' }],
      ],
    },
    star: {
      name: 'Star',
      shapes: [
        ['polygon', { points: '12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2' }],
      ],
    },
    info: {
      name: 'Info',
      shapes: [
        ['circle', { cx: '12', cy: '12', r: '9' }],
        ['line', { x1: '12', y1: '16', x2: '12', y2: '12' }],
        ['line', { x1: '12', y1: '8', x2: '12.01', y2: '8' }],
      ],
    },
    flag: {
      name: 'Flag',
      shapes: [
        ['path', { d: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z' }],
        ['line', { x1: '4', y1: '22', x2: '4', y2: '15' }],
      ],
    },
  };

  const LOOKUP_EMOJI_GROUPS = [
    {
      group: 'Maps & Places',
      items: [
        ['🗺️', 'map world atlas'], ['📍', 'pin location place'], ['📌', 'pushpin pin marker'],
        ['🧭', 'compass navigate direction'], ['🌍', 'earth globe europe africa'], ['🌎', 'earth globe americas'],
        ['🌏', 'earth globe asia'], ['🛰️', 'satellite imagery'], ['🏔️', 'mountain nature'],
        ['🏖️', 'beach coast'], ['🏞️', 'park landscape'], ['🏙️', 'city skyline'],
        ['🏠', 'house home address'], ['🏢', 'office building'],
      ],
    },
    {
      group: 'Search & Tools',
      items: [
        ['🔍', 'search find magnifying glass'], ['🔎', 'search lookup zoom'], ['🌐', 'web globe internet'],
        ['🔗', 'link url chain'], ['📋', 'clipboard notes list'], ['🏷️', 'tag label category'],
        ['📖', 'book guide docs'], ['📚', 'books reference wiki'], ['📰', 'news article press'],
        ['💻', 'computer web'], ['📱', 'mobile phone app'], ['☎️', 'phone call telephone'],
        ['📧', 'email mail'], ['🛠️', 'tools settings'],
      ],
    },
    {
      group: 'Streets & Transit',
      items: [
        ['🚶', 'walk street view person'], ['🚗', 'car drive road'], ['🚕', 'taxi cab'],
        ['🚌', 'bus transit'], ['🚆', 'train station rail'], ['🚲', 'bike bicycle'],
        ['⛽', 'gas fuel station'], ['🔌', 'ev electric charger'], ['🅿️', 'parking lot'],
        ['✈️', 'airport flight'], ['🚢', 'ferry port ship'], ['🚦', 'traffic light'],
        ['🛣️', 'highway road'], ['🚧', 'construction closed'],
      ],
    },
    {
      group: 'Food & Shops',
      items: [
        ['☕', 'coffee cafe drink'], ['🍽️', 'restaurant dining food'], ['🍕', 'pizza food'],
        ['🍔', 'burger fast food'], ['🥐', 'bakery pastry bread'], ['🍺', 'bar pub beer'],
        ['🍷', 'wine restaurant'], ['🛒', 'grocery supermarket cart'], ['🛍️', 'shopping retail'],
        ['🏪', 'convenience store shop'], ['🏬', 'mall department store'], ['🏨', 'hotel lodging'],
        ['🏥', 'hospital clinic medical'], ['💊', 'pharmacy drugstore'], ['🏦', 'bank atm finance'],
        ['📮', 'post office mail'],
      ],
    },
    {
      group: 'Languages & Flags',
      items: [
        ['🗣️', 'translate speak language'], ['💬', 'chat translate text'], ['🔤', 'letters abc translate'],
        ['🇺🇸', 'usa us flag english'], ['🇬🇧', 'uk gb flag english'], ['🇩🇪', 'germany de flag german'],
        ['🇫🇷', 'france fr flag french'], ['🇪🇸', 'spain es flag spanish'], ['🇮🇹', 'italy it flag italian'],
        ['🇯🇵', 'japan jp flag japanese'], ['🇰🇷', 'korea kr flag korean'], ['🇨🇳', 'china cn flag chinese'],
        ['🇧🇷', 'brazil br flag portuguese'], ['🇪🇺', 'europe eu flag'],
      ],
    },
    {
      group: 'Symbols',
      items: [
        ['⭐', 'star favorite rating'], ['❤️', 'heart like'], ['✅', 'check match verified'],
        ['❓', 'question unsure help'], ['❗', 'alert important warning'], ['💡', 'idea tip'],
        ['👁️', 'eye view inspect'], ['📸', 'camera photo street'], ['🔖', 'bookmark save'],
        ['🚩', 'flag mark report'], ['🎯', 'target focus center'], ['⚡', 'fast quick bolt'],
      ],
    },
  ];

  const LOOKUP_PRESET_GROUPS = [
    {
      group: 'Maps',
      items: [
        { label: 'Google Maps', icon: 'pin', url: 'https://www.google.com/maps/search/?api=1&query={name} {address}' },
        { label: 'OpenStreetMap', icon: 'map', url: 'https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=18/{lat}/{lon}' },
        { label: 'Apple Maps', icon: 'pin', url: 'https://maps.apple.com/?ll={lat},{lon}&q={name} {address}' },
        { label: 'Bing Maps', icon: 'pin', url: 'https://www.bing.com/maps?cp={lat}~{lon}&lvl=18&q={name} {address}' },
      ],
    },
    {
      group: 'Web search',
      items: [
        { label: 'Google Search', icon: 'search', url: 'https://www.google.com/search?q={name} {address}' },
        { label: 'DuckDuckGo', icon: 'search', url: 'https://duckduckgo.com/?q={name} {address}' },
        { label: 'Bing Search', icon: 'search', url: 'https://www.bing.com/search?q={name} {address}' },
        { label: 'Brave Search', icon: 'search', url: 'https://search.brave.com/search?q={name} {address}' },
        { label: 'Startpage', icon: 'search', url: 'https://www.startpage.com/do/search?q={name} {address}' },
        { label: 'Qwant', icon: 'search', url: 'https://www.qwant.com/?q={name} {address}' },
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
        { label: 'Google Translate', icon: 'translate', url: 'https://translate.google.com/?sl=auto&tl=en&text={name}&op=translate' },
        { label: 'Bing Translator', icon: 'translate', url: 'https://www.bing.com/translator/?from=auto&to=en&text={name}' },
      ],
    },
  ];

  const LOOKUP_PLACEMENTS = [
    { id: 'record', label: 'Record' },
    { id: 'name', label: 'Name' },
    { id: 'address', label: 'Address' },
    { id: 'taxonomy', label: 'Taxonomy' },
    { id: 'phone', label: 'Phone' },
    { id: 'website', label: 'Website' },
    { id: 'socials', label: 'Socials' },
    { id: 'email', label: 'Email' },
    { id: 'brand', label: 'Brand' },
    { id: 'confidence', label: 'Confidence' },
    { id: 'operating_status', label: 'Status' },
    { id: 'provider', label: 'Provider' },
  ];
  const VALID_LOOKUP_PLACEMENTS = new Set(LOOKUP_PLACEMENTS.map((p) => p.id));

  const DEFAULT_LOOKUP_ACTIONS = [
    { ...LOOKUP_PRESET_GROUPS[0].items[0], place: 'record' },
    { ...LOOKUP_PRESET_GROUPS[1].items[0], label: 'Web Search', place: 'record' },
    { ...LOOKUP_PRESET_GROUPS[2].items[0], label: 'Street View', place: 'record' },
    { ...LOOKUP_PRESET_GROUPS[3].items[0], label: 'Translate', place: 'record' },
  ];

  const ALLOWED_LOOKUP_PLACEHOLDERS = new Set([
    'name', 'address', 'taxonomy', 'phone', 'website', 'socials',
    'email', 'brand', 'confidence', 'status', 'provider', 'lat', 'lon', 'id',
  ]);
  const LOOKUP_URL_CHARS_RE = /^https?:\/\/[^\s\u0000-\u001f\u007f]+$/i;
  const LOOKUP_TEMPLATE_DISALLOWED_RE = /[^\S ]|[\u0000-\u001f\u007f]/;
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
    if (!/^https?:\/\//i.test(trimmed) || LOOKUP_TEMPLATE_DISALLOWED_RE.test(trimmed)) {
      return { ok: false, error: 'URL template must start with https:// or http:// with no tabs or newlines.' };
    }
    const head = trimmed.replace(/^https?:\/\//i, '').split(/[?#]/, 1)[0];
    if (head.includes('\\')) {
      return { ok: false, error: 'Backslashes are not allowed in the URL host or path.' };
    }
    const authority = head.split('/', 1)[0];
    if (!authority || /[{} "\\]/.test(authority)) {
      return { ok: false, error: 'Enter a valid https:// or http:// URL with a fixed hostname (no spaces).' };
    }
    const tokenMatches = trimmed.matchAll(/\{([^}]*)\}/g);
    for (const match of tokenMatches) {
      const key = match[1].toLowerCase();
      if (!ALLOWED_LOOKUP_PLACEHOLDERS.has(key)) {
        return { ok: false, error: `Unknown placeholder {${match[1]}}.` };
      }
    }
    const probed = trimmed
      .replace(/\{([a-z_]+)\}/gi, (_, k) => {
        const key = k.toLowerCase();
        if (key === 'lat' || key === 'lon' || key === 'confidence') return '1.0';
        if (key === 'website' || key === 'socials') return 'https%3A%2F%2Fexample.com';
        return 'a%20b';
      })
      .replace(/ /g, '%20')
      .replace(/"/g, '%22');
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
    const place = VALID_LOOKUP_PLACEMENTS.has(raw.place) ? raw.place : 'record';
    const out = { label, icon, place, url };
    if (glyph) out.glyph = glyph;
    return out;
  }

  function serializeAction(action) {
    const out = { label: action.label, icon: action.icon };
    if (action.glyph) out.glyph = action.glyph;
    if (action.place && action.place !== 'record') out.place = action.place;
    out.url = action.url;
    return out;
  }

  function cloneDefaults() {
    return DEFAULT_LOOKUP_ACTIONS.map((a) => ({ ...a }));
  }

  function isDefaultActionList(actions) {
    if (actions.length !== DEFAULT_LOOKUP_ACTIONS.length) return false;
    return actions.every((a, i) => {
      const d = DEFAULT_LOOKUP_ACTIONS[i];
      return (
        a.label === d.label &&
        a.icon === d.icon &&
        a.url === d.url &&
        !a.glyph &&
        (a.place || 'record') === 'record'
      );
    });
  }

  function loadUrlLookupActions() {
    try {
      const raw = SameplaceState.getParam('actions');
      if (raw === null || raw.length > MAX_ACTIONS_PARAM_LEN) {
        return { actions: cloneDefaults(), hasCustom: false };
      }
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
    const head = rawHead
      .replace(/ {2,}/g, ' ')
      .replace(/ +(\/)/g, '$1')
      .replace(/(\/) +/g, '$1')
      .trimEnd();
    const tail = rawTail
      .replace(/ {2,}/g, ' ')
      .replace(/ +([?&#=])/g, '$1')
      .replace(/([?&#=]) +/g, '$1')
      .trim();
    resolved = `${head}${tail}`.replace(/ /g, '%20').replace(/"/g, '%22');
    if (!isSafeHttpUrl(resolved)) return null;
    return resolved;
  }

  function initLookupActions() {
    const listEl = document.getElementById('sp-lookup-list');
    const resetBtn = document.getElementById('sp-lookup-reset');
    const form = document.getElementById('sp-lookup-add-form');
    const presetSel = document.getElementById('sp-lookup-preset');
    const labelInput = document.getElementById('sp-lookup-label');
    const placeSel = document.getElementById('sp-lookup-place');
    const iconBtn = document.getElementById('sp-lookup-icon-btn');
    const iconPreview = document.getElementById('sp-lookup-icon-preview');
    const pickerEl = document.getElementById('sp-icon-picker');
    const tabIcons = document.getElementById('sp-picker-tab-icons');
    const tabEmoji = document.getElementById('sp-picker-tab-emoji');
    const panelIcons = document.getElementById('sp-picker-panel-icons');
    const panelEmoji = document.getElementById('sp-picker-panel-emoji');
    const iconsGrid = document.getElementById('sp-picker-icons-grid');
    const emojiInput = document.getElementById('sp-emoji-input');
    const emojiUseBtn = document.getElementById('sp-emoji-use-btn');
    const emojiGroupsEl = document.getElementById('sp-picker-emoji-groups');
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

    const loaded = loadUrlLookupActions();
    let actions = loaded.actions;
    let selectedIcon = 'link';
    let selectedGlyph = '';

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

    function syncIconPreview() {
      if (iconPreview) {
        iconPreview.textContent = '';
        iconPreview.appendChild(createActionGraphic({ icon: selectedIcon, glyph: selectedGlyph }));
      }
      if (iconsGrid) {
        iconsGrid.querySelectorAll('.sp-picker-item').forEach((btn) => {
          btn.setAttribute('aria-pressed', String(!selectedGlyph && btn.dataset.iconKey === selectedIcon));
        });
      }
      if (emojiGroupsEl) {
        emojiGroupsEl.querySelectorAll('.sp-picker-item').forEach((btn) => {
          btn.setAttribute('aria-pressed', String(Boolean(selectedGlyph) && btn.dataset.emoji === selectedGlyph));
        });
      }
    }

    function closePicker(restoreFocus) {
      if (!pickerEl || pickerEl.hidden) return;
      pickerEl.hidden = true;
      iconBtn?.setAttribute('aria-expanded', 'false');
      if (restoreFocus) iconBtn?.focus({ preventScroll: true });
    }

    function selectPickerTab(tab) {
      const isEmoji = tab === 'emoji';
      if (tabIcons) {
        tabIcons.setAttribute('aria-selected', String(!isEmoji));
        tabIcons.tabIndex = isEmoji ? -1 : 0;
      }
      if (tabEmoji) {
        tabEmoji.setAttribute('aria-selected', String(isEmoji));
        tabEmoji.tabIndex = isEmoji ? 0 : -1;
      }
      if (panelIcons) panelIcons.hidden = isEmoji;
      if (panelEmoji) panelEmoji.hidden = !isEmoji;
      if (isEmoji) {
        emojiInput?.focus({ preventScroll: true });
        pickerEl?.scrollIntoView({ block: 'nearest' });
      }
    }

    function renderEmojiGrid(query) {
      if (!emojiGroupsEl) return;
      const raw = String(query || '').trim();
      const q = raw.toLowerCase();
      emojiGroupsEl.textContent = '';
      let totalMatches = 0;

      LOOKUP_EMOJI_GROUPS.forEach(({ group, items }) => {
        const matched = q
          ? items.filter(([em, kw]) => em.includes(raw) || kw.includes(q))
          : items;
        if (!matched.length) return;
        totalMatches += matched.length;

        const section = document.createElement('div');
        const heading = document.createElement('div');
        heading.className = 'sp-emoji-group-title';
        heading.textContent = group;

        const grid = document.createElement('div');
        grid.className = 'sp-picker-grid';
        matched.forEach(([em, kw]) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sp-picker-item';
          btn.dataset.emoji = em;
          btn.textContent = em;
          btn.title = kw.split(' ')[0];
          btn.setAttribute('aria-label', `Select ${kw.split(' ')[0]} emoji`);
          btn.setAttribute('aria-pressed', String(selectedGlyph === em));
          btn.addEventListener('click', () => {
            selectedGlyph = sanitizeGlyph(em);
            syncIconPreview();
            closePicker(true);
          });
          grid.appendChild(btn);
        });

        section.append(heading, grid);
        emojiGroupsEl.appendChild(section);
      });

      if (!totalMatches) {
        const empty = document.createElement('div');
        empty.className = 'sp-emoji-empty';
        empty.textContent = 'No matching presets — paste any emoji above to use it.';
        emojiGroupsEl.appendChild(empty);
      }

      if (emojiUseBtn) {
        const customGlyph = sanitizeGlyph(raw);
        const isSymbolOrCustom = Boolean(customGlyph) && (!/^[a-z0-9\s-]+$/i.test(raw) || totalMatches === 0);
        if (isSymbolOrCustom) {
          emojiUseBtn.textContent = `Use ${customGlyph}`;
          emojiUseBtn.dataset.customGlyph = customGlyph;
          emojiUseBtn.hidden = false;
        } else {
          emojiUseBtn.hidden = true;
          delete emojiUseBtn.dataset.customGlyph;
        }
      }
    }

    if (iconsGrid) {
      iconsGrid.textContent = '';
      Object.entries(LOOKUP_ICONS).forEach(([key, spec]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sp-picker-item';
        btn.dataset.iconKey = key;
        btn.title = spec.name;
        btn.setAttribute('aria-label', spec.name);
        btn.setAttribute('aria-pressed', String(!selectedGlyph && key === selectedIcon));
        btn.appendChild(createActionGraphic({ icon: key }));
        btn.addEventListener('click', () => {
          selectedIcon = key;
          selectedGlyph = '';
          syncIconPreview();
          closePicker(true);
        });
        iconsGrid.appendChild(btn);
      });
    }

    renderEmojiGrid('');
    syncIconPreview();

    if (iconBtn && pickerEl) {
      iconBtn.addEventListener('click', () => {
        const willOpen = pickerEl.hidden;
        pickerEl.hidden = !willOpen;
        iconBtn.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) {
          selectPickerTab(selectedGlyph ? 'emoji' : 'icons');
          syncIconPreview();
          pickerEl.scrollIntoView({ block: 'nearest' });
        }
      });

      const tabs = [tabIcons, tabEmoji].filter(Boolean);
      tabs.forEach((tabEl, idx) => {
        tabEl.addEventListener('click', () => selectPickerTab(tabEl === tabEmoji ? 'emoji' : 'icons'));
        tabEl.addEventListener('keydown', (e) => {
          let next = null;
          if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
          else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
          else if (e.key === 'Home') next = 0;
          else if (e.key === 'End') next = tabs.length - 1;
          if (next !== null) {
            e.preventDefault();
            const target = tabs[next];
            selectPickerTab(target === tabEmoji ? 'emoji' : 'icons');
            target.focus({ preventScroll: true });
          }
        });
      });

      if (emojiInput) {
        emojiInput.addEventListener('input', () => renderEmojiGrid(emojiInput.value));
        emojiInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.isComposing || e.keyCode === 229) return;
            if (emojiUseBtn && !emojiUseBtn.hidden && emojiUseBtn.dataset.customGlyph) {
              selectedGlyph = emojiUseBtn.dataset.customGlyph;
              syncIconPreview();
              closePicker(true);
            } else {
              const firstBtn = emojiGroupsEl?.querySelector('.sp-picker-item');
              if (firstBtn?.dataset.emoji) {
                selectedGlyph = sanitizeGlyph(firstBtn.dataset.emoji);
                syncIconPreview();
                closePicker(true);
              }
            }
          }
        });
      }

      if (emojiUseBtn) {
        emojiUseBtn.addEventListener('click', () => {
          const customGlyph = emojiUseBtn.dataset.customGlyph;
          if (!customGlyph) return;
          selectedGlyph = customGlyph;
          syncIconPreview();
          closePicker(true);
        });
      }

      const settingsPopover = document.getElementById('places-settings-popover');
      if (settingsPopover) {
        settingsPopover.addEventListener('toggle', (e) => {
          if (e.newState === 'closed') closePicker(false);
        });
      }

      document.addEventListener('click', (e) => {
        if (pickerEl.hidden) return;
        const path = typeof e.composedPath === 'function' ? e.composedPath() : null;
        const inside = path
          ? path.includes(pickerEl) || path.includes(iconBtn)
          : pickerEl.contains(e.target) || iconBtn.contains(e.target);
        if (!inside) closePicker(false);
      });

      // Capture-phase Escape closes ONLY #sp-icon-picker without dismissing #places-settings-popover
      document.addEventListener(
        'keydown',
        (e) => {
          if (
            e.key === 'Escape' &&
            !pickerEl.hidden &&
            (!settingsPopover || getOpenPopover() === settingsPopover)
          ) {
            e.preventDefault();
            e.stopPropagation();
            closePicker(true);
          }
        },
        true
      );
    }

    function buildActionLink(action, letter, rec) {
      const href = resolveLookupUrl(action.url, rec);
      if (!href) return null;
      const a = document.createElement('a');
      a.className = 'sp-icon-link';
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      const desc = `${action.label} (Record ${letter})`;
      a.title = desc;
      a.setAttribute('aria-label', desc);
      a.appendChild(createActionGraphic(action));
      return a;
    }

    function renderRecordActions() {
      if (!records) return;
      const byPlace = new Map();
      actions.forEach((action) => {
        const place = action.place || 'record';
        if (!byPlace.has(place)) byPlace.set(place, []);
        byPlace.get(place).push(action);
      });

      const recordList = byPlace.get('record') || [];
      document.querySelectorAll('.sp-rec-actions[data-rec-letter]').forEach((container) => {
        const letter = container.dataset.recLetter;
        const rec = records[letter];
        if (!rec) return;
        const nodes = recordList.map((action) => buildActionLink(action, letter, rec)).filter(Boolean);
        container.replaceChildren(...nodes);
      });

      document.querySelectorAll('td[data-field][data-rec-letter]').forEach((td) => {
        const slot = td.querySelector('.sp-cell-actions');
        if (!slot) return;
        const field = td.dataset.field;
        const letter = td.dataset.recLetter;
        const rec = records[letter];
        const fieldList = byPlace.get(field) || [];
        if (!rec || !fieldList.length) {
          slot.replaceChildren();
          return;
        }
        const nodes = fieldList.map((action) => buildActionLink(action, letter, rec)).filter(Boolean);
        slot.replaceChildren(...nodes);
      });
    }

    function serializeActionsParam(list) {
      if (isDefaultActionList(list)) return null;
      return JSON.stringify(list.map(serializeAction));
    }

    function persistAndRender() {
      SameplaceState.setParams({ actions: serializeActionsParam(actions) });
      renderSettingsList();
      renderRecordActions();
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

    function restoreListFocus({ actionIdx = null, place = null, subIdx = 0, preferredRole = 'del' }) {
      if (!listEl) return;
      let row = null;
      if (actionIdx !== null) {
        row = listEl.querySelector(`.sp-lookup-item[data-action-idx="${actionIdx}"]`);
      }
      if (!row && place) {
        const groupRows = listEl.querySelectorAll(
          `.sp-lookup-group[data-lookup-place="${place}"] .sp-lookup-item`
        );
        if (groupRows.length) {
          row = groupRows[Math.max(0, Math.min(groupRows.length - 1, subIdx))];
        }
      }
      if (!row) {
        const allRows = listEl.querySelectorAll('.sp-lookup-item');
        if (allRows.length) row = allRows[0];
      }
      if (!row) {
        (presetSel || resetBtn)?.focus({ preventScroll: true });
        return;
      }
      const roleOrders = {
        place: ['place', 'up', 'down', 'del'],
        up: ['up', 'down', 'place', 'del'],
        down: ['down', 'up', 'place', 'del'],
        del: ['del', 'up', 'down', 'place'],
      };
      const order = roleOrders[preferredRole] || ['up', 'down', 'place', 'del'];
      for (const role of order) {
        const candidate = row.querySelector(`[data-btn-role="${role}"]:not(:disabled)`);
        if (candidate) {
          candidate.focus({ preventScroll: true });
          return;
        }
      }
    }

    function commitActionList(candidate, focusTarget) {
      const nextSerialized = serializeActionsParam(candidate);
      if (nextSerialized && nextSerialized.length > MAX_ACTIONS_PARAM_LEN) {
        showError(`Lookup buttons exceed URL limit (${MAX_ACTIONS_PARAM_LEN} characters).`);
        return false;
      }
      actions = candidate;
      showError('');
      persistAndRender();
      restoreListFocus(focusTarget);
      return true;
    }

    function makePlaceSelect(action, idx) {
      const sel = document.createElement('select');
      sel.className = 'sp-select sp-lookup-item-place';
      sel.dataset.btnRole = 'place';
      sel.setAttribute('aria-label', `Placement for ${action.label}`);
      sel.title = `Move ${action.label} to another column`;
      const currentPlace = action.place || 'record';
      LOOKUP_PLACEMENTS.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.label;
        opt.selected = p.id === currentPlace;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', () => {
        const nextPlace = sel.value;
        if (!VALID_LOOKUP_PLACEMENTS.has(nextPlace) || nextPlace === currentPlace) return;
        const candidate = actions.filter((_, i) => i !== idx);
        candidate.push({ ...action, place: nextPlace });
        if (!commitActionList(candidate, { actionIdx: candidate.length - 1, preferredRole: 'place' })) {
          sel.value = currentPlace;
        }
      });
      return sel;
    }

    function renderSettingsList() {
      if (!listEl) return;
      if (resetBtn) resetBtn.disabled = isDefaultActionList(actions);

      if (!actions.length) {
        const empty = document.createElement('p');
        empty.className = 'sp-lookup-empty';
        empty.textContent = 'No external lookup buttons. Add one below or reset defaults.';
        listEl.replaceChildren(empty);
        return;
      }

      const indicesByPlace = new Map();
      actions.forEach((action, idx) => {
        const place = action.place || 'record';
        if (!indicesByPlace.has(place)) indicesByPlace.set(place, []);
        indicesByPlace.get(place).push(idx);
      });

      const visibleGroups = LOOKUP_PLACEMENTS
        .map((p) => ({ ...p, indices: indicesByPlace.get(p.id) || [] }))
        .filter((g) => g.indices.length > 0);

      const groups = visibleGroups.map(({ id: placeId, label: placeLabel, indices: groupIndices }, pIdx) => {
        const prevGroup = pIdx > 0 ? visibleGroups[pIdx - 1] : null;
        const nextGroup = pIdx < visibleGroups.length - 1 ? visibleGroups[pIdx + 1] : null;

        const groupWrap = document.createElement('div');
        groupWrap.className = 'sp-lookup-group';
        groupWrap.dataset.lookupPlace = placeId;

        const heading = document.createElement('h4');
        heading.className = 'sp-lookup-group-head';
        heading.textContent = placeLabel;

        const ul = document.createElement('ul');
        ul.className = 'sp-lookup-group-items';
        ul.setAttribute('aria-label', `${placeLabel} lookup buttons`);

        groupIndices.forEach((idx, subIdx) => {
          const action = actions[idx];
          const li = document.createElement('li');
          li.className = 'sp-lookup-item';
          li.dataset.actionIdx = String(idx);

          const iconBox = document.createElement('span');
          iconBox.className = 'sp-lookup-item-icon';
          iconBox.appendChild(createActionGraphic(action));

          const info = document.createElement('div');
          info.className = 'sp-lookup-item-info';
          const lbl = document.createElement('span');
          lbl.className = 'sp-lookup-item-label';
          lbl.textContent = action.label;
          lbl.title = action.url;
          info.appendChild(lbl);

          const upDisabled = pIdx === 0 && subIdx === 0;
          const upCrosses = subIdx === 0 && prevGroup !== null;
          const upTitle = upCrosses ? `Move up to ${prevGroup.label}` : 'Move up';
          const upAria = upCrosses
            ? `Move ${action.label} up to ${prevGroup.label}`
            : `Move ${action.label} up`;

          const downDisabled = pIdx === visibleGroups.length - 1 && subIdx === groupIndices.length - 1;
          const downCrosses = subIdx === groupIndices.length - 1 && nextGroup !== null;
          const downTitle = downCrosses ? `Move down to ${nextGroup.label}` : 'Move down';
          const downAria = downCrosses
            ? `Move ${action.label} down to ${nextGroup.label}`
            : `Move ${action.label} down`;

          const ctrls = document.createElement('div');
          ctrls.className = 'sp-lookup-item-controls';
          ctrls.append(
            makePlaceSelect(action, idx),
            makeMiniBtn('↑', upTitle, upAria, 'up', upDisabled, () => {
              if (upDisabled) return;
              if (subIdx > 0) {
                const prevIdx = groupIndices[subIdx - 1];
                const candidate = actions.slice();
                [candidate[prevIdx], candidate[idx]] = [candidate[idx], candidate[prevIdx]];
                commitActionList(candidate, { actionIdx: prevIdx, preferredRole: 'up' });
              } else if (prevGroup) {
                const anchorOrigIdx = prevGroup.indices[prevGroup.indices.length - 1];
                const insertPos = anchorOrigIdx - (idx < anchorOrigIdx ? 1 : 0) + 1;
                const candidate = actions.filter((_, i) => i !== idx);
                candidate.splice(insertPos, 0, { ...action, place: prevGroup.id });
                commitActionList(candidate, { actionIdx: insertPos, preferredRole: 'up' });
              }
            }),
            makeMiniBtn('↓', downTitle, downAria, 'down', downDisabled, () => {
              if (downDisabled) return;
              if (subIdx < groupIndices.length - 1) {
                const nextIdx = groupIndices[subIdx + 1];
                const candidate = actions.slice();
                [candidate[idx], candidate[nextIdx]] = [candidate[nextIdx], candidate[idx]];
                commitActionList(candidate, { actionIdx: nextIdx, preferredRole: 'down' });
              } else if (nextGroup) {
                const anchorOrigIdx = nextGroup.indices[0];
                const insertPos = anchorOrigIdx - (idx < anchorOrigIdx ? 1 : 0);
                const candidate = actions.filter((_, i) => i !== idx);
                candidate.splice(insertPos, 0, { ...action, place: nextGroup.id });
                commitActionList(candidate, { actionIdx: insertPos, preferredRole: 'down' });
              }
            }),
            makeMiniBtn('×', 'Remove', `Remove ${action.label}`, 'del', false, () => {
              actions.splice(idx, 1);
              showError('');
              persistAndRender();
              restoreListFocus({ place: placeId, subIdx, preferredRole: 'del' });
            })
          );

          li.append(iconBox, info, ctrls);
          ul.appendChild(li);
        });

        groupWrap.append(heading, ul);
        return groupWrap;
      });

      listEl.replaceChildren(...groups);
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
        closePicker(false);
        const val = presetSel.value;
        if (!val) return;
        if (val === '__custom__') {
          if (labelInput) {
            labelInput.value = '';
            labelInput.focus();
          }
          selectedIcon = 'link';
          selectedGlyph = '';
          syncIconPreview();
          if (urlInput) urlInput.value = '';
          return;
        }
        const preset = presetLookup.get(val);
        if (!preset) return;
        if (labelInput) labelInput.value = preset.label;
        selectedIcon = preset.icon;
        selectedGlyph = '';
        syncIconPreview();
        if (urlInput) urlInput.value = preset.url;
      });
    }

    if (form && urlInput) {
      form.querySelectorAll('[data-insert-token]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const token = chip.dataset.insertToken;
          if (!token) return;
          const val = urlInput.value;
          const start = typeof urlInput.selectionStart === 'number' ? urlInput.selectionStart : val.length;
          const end = typeof urlInput.selectionEnd === 'number' ? urlInput.selectionEnd : val.length;
          const before = val.slice(0, start);
          const after = val.slice(end);
          const prevChar = before.slice(-1);
          const nextChar = after.slice(0, 1);
          const needsSpace = Boolean(prevChar) && /[}a-z0-9]/i.test(prevChar);
          const needsTrailingSpace = Boolean(nextChar) && /[{a-z0-9]/i.test(nextChar);
          const inserted = (needsSpace ? ' ' : '') + token + (needsTrailingSpace ? ' ' : '');
          urlInput.value = before + inserted + after;
          const caret = start + (needsSpace ? 1 : 0) + token.length;
          urlInput.focus({ preventScroll: true });
          urlInput.setSelectionRange(caret, caret);
          showError('');
        });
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
          icon: selectedIcon,
          glyph: selectedGlyph,
          place: placeSel?.value || 'record',
          url: urlCheck.url,
        });
        if (!entry) {
          showError('Invalid lookup button configuration.', urlInput);
          return;
        }
        const nextSerialized = serializeActionsParam([...actions, entry]);
        if (nextSerialized && nextSerialized.length > MAX_ACTIONS_PARAM_LEN) {
          showError(`Lookup buttons exceed URL limit (${MAX_ACTIONS_PARAM_LEN} characters).`, urlInput);
          return;
        }
        actions.push(entry);
        persistAndRender();
        closePicker(false);
        if (presetSel) presetSel.value = '';
        if (labelInput) labelInput.value = '';
        if (urlInput) urlInput.value = '';
        if (placeSel) placeSel.value = 'record';
        selectedIcon = 'link';
        selectedGlyph = '';
        if (emojiInput) {
          emojiInput.value = '';
          renderEmojiGrid('');
        }
        syncIconPreview();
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
      renderRecordActions();
    }
    delete document.documentElement.dataset.actionsPending;
    if (listEl && SameplaceState.getParam('actions') !== null) {
      SameplaceState.setParams({ actions: serializeActionsParam(actions) });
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
    const panel = workspace?.querySelector('.sp-panel');
    const splitter = document.getElementById('sp-splitter');
    const buttons = Array.from(document.querySelectorAll('[data-layout-mode]'));
    const floatBtn = document.querySelector('[data-float-toggle]');
    const dragHandles = Array.from(document.querySelectorAll('.sp-meta-bar, .sp-review-strip'));
    if (!workspace) return;

    const FLOAT_MARGIN = 8;
    const MIN_FLOAT_HEIGHT = 210;

    function minFloatWidth(layout) {
      return layout === 'horizontal' ? 420 : 320;
    }

    function parseRectParam(raw) {
      if (!raw || !/^\d{1,5},\d{1,5},\d{1,5},\d{1,5}$/.test(raw)) return null;
      const [left, top, width, height] = raw.split(',').map((v) => parseInt(v, 10));
      return { left, top, width, height };
    }

    function formatRectParam(rect) {
      if (!rect) return null;
      const vals = [rect.left, rect.top, rect.width, rect.height].map((v) =>
        Math.max(0, Math.min(99999, Math.round(v)))
      );
      return vals.join(',');
    }

    function clearPanelFloatStyles() {
      delete workspace.dataset.floatCustom;
      if (!panel) return;
      panel.style.removeProperty('left');
      panel.style.removeProperty('top');
      panel.style.removeProperty('width');
      panel.style.removeProperty('height');
    }

    function clampFloatRect(rect, layout) {
      const wsW = workspace.clientWidth;
      const wsH = workspace.clientHeight;
      if (wsW <= 0 || wsH <= 0) return rect;
      const maxW = Math.max(200, wsW - FLOAT_MARGIN * 2);
      const maxH = Math.max(160, wsH - FLOAT_MARGIN * 2);
      const minW = Math.min(minFloatWidth(layout), maxW);
      const minH = Math.min(MIN_FLOAT_HEIGHT, maxH);
      const width = Math.round(Math.max(minW, Math.min(maxW, rect.width)));
      const height = Math.round(Math.max(minH, Math.min(maxH, rect.height)));
      const left = Math.round(Math.max(FLOAT_MARGIN, Math.min(Math.max(FLOAT_MARGIN, wsW - FLOAT_MARGIN - width), rect.left)));
      const top = Math.round(Math.max(FLOAT_MARGIN, Math.min(Math.max(FLOAT_MARGIN, wsH - FLOAT_MARGIN - height), rect.top)));
      return { left, top, width, height };
    }

    function applyFloatRect(rect, layout) {
      if (!panel || window.innerWidth <= 860) return null;
      const clamped = clampFloatRect(rect, layout);
      workspace.dataset.floatCustom = 'true';
      panel.style.left = `${clamped.left}px`;
      panel.style.top = `${clamped.top}px`;
      panel.style.width = `${clamped.width}px`;
      panel.style.height = `${clamped.height}px`;
      return clamped;
    }

    function getUrlSplit() {
      const urlSplit = parseFloat(SameplaceState.getParam('split'));
      if (!Number.isNaN(urlSplit) && urlSplit >= 20 && urlSplit <= 82) return urlSplit;
      return null;
    }

    function applyWorkspaceState(nextMode, nextFloating, userTriggered, allowUrlState) {
      const clean = VALID_LAYOUTS.includes(nextMode) ? nextMode : 'horizontal';
      const floating = Boolean(nextFloating);
      const prevLayout = workspace.dataset.layout;
      const prevFloating = workspace.dataset.floating === 'true';

      workspace.dataset.layout = clean;
      if (floating) workspace.dataset.floating = 'true';
      else delete workspace.dataset.floating;

      let urlSplit = null;
      let urlRect = null;
      if (floating) {
        delete workspace.dataset.customSplit;
        workspace.style.removeProperty('--sp-split-size');
        const rawRect = allowUrlState ? SameplaceState.getParam('rect') : null;
        const parsedRect = parseRectParam(rawRect);
        if (parsedRect) {
          if (window.innerWidth > 860) {
            const clamped = applyFloatRect(parsedRect, clean);
            urlRect = formatRectParam(clamped);
          } else {
            clearPanelFloatStyles();
            urlRect = rawRect;
          }
        } else {
          clearPanelFloatStyles();
        }
      } else {
        clearPanelFloatStyles();
        const saved = allowUrlState ? getUrlSplit() : null;
        if (clean === 'horizontal') {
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
          const splitVal = saved !== null ? saved : DEFAULT_VERTICAL_SPLIT;
          workspace.style.setProperty('--sp-split-size', `${splitVal}%`);
          urlSplit = Math.abs(splitVal - DEFAULT_VERTICAL_SPLIT) < 0.5 ? null : Math.round(splitVal);
        }
      }

      buttons.forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.layoutMode === clean));
      });
      if (floatBtn) {
        floatBtn.setAttribute('aria-pressed', String(floating));
        floatBtn.title = floating ? 'Dock comparison panel' : 'Float comparison panel over fullscreen map';
      }
      SameplaceState.setParams({
        view: clean === 'horizontal' ? null : clean,
        float: floating ? '1' : null,
        split: urlSplit,
        rect: urlRect,
      });
      requestAnimationFrame(() => {
        window.SameplaceMap?.resize();
        if (userTriggered && (prevLayout !== clean || prevFloating !== floating)) {
          window.SameplaceMap?.recenter(false);
        }
      });
    }

    // Resolve initial orientation + floating state strictly from URL params
    const urlView = SameplaceState.getParam('view');
    const urlFloat = SameplaceState.getParam('float');
    let initialLayout = 'horizontal';
    let initialFloating = false;

    if (urlView === 'overlay') {
      initialLayout = 'vertical';
      initialFloating = true;
    } else {
      if (VALID_LAYOUTS.includes(urlView)) {
        initialLayout = urlView;
      }
      initialFloating = urlFloat === '1';
    }
    applyWorkspaceState(initialLayout, initialFloating, false, true);

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.layoutMode === workspace.dataset.layout) return;
        applyWorkspaceState(btn.dataset.layoutMode, workspace.dataset.floating === 'true', true, false);
      });
    });

    if (floatBtn) {
      floatBtn.addEventListener('click', () => {
        const curLayout = workspace.dataset.layout || 'horizontal';
        const nextFloating = workspace.dataset.floating !== 'true';
        applyWorkspaceState(curLayout, nextFloating, true, false);
      });
    }

    // Keep floating window clamped strictly inside workspace on resize
    window.addEventListener('resize', () => {
      if (workspace.dataset.floating !== 'true') return;
      if (window.innerWidth <= 860) {
        clearPanelFloatStyles();
        return;
      }
      if (workspace.dataset.floatCustom === 'true' && panel) {
        const wsRect = workspace.getBoundingClientRect();
        const pRect = panel.getBoundingClientRect();
        const clamped = applyFloatRect(
          {
            left: pRect.left - wsRect.left,
            top: pRect.top - wsRect.top,
            width: pRect.width,
            height: pRect.height,
          },
          workspace.dataset.layout || 'horizontal'
        );
        if (clamped) SameplaceState.setParams({ rect: formatRectParam(clamped) });
      }
    });

    const narrowMq = window.matchMedia('(max-width: 860px)');
    const onBreakpointChange = () => {
      const layout = workspace.dataset.layout || 'horizontal';
      const floating = workspace.dataset.floating === 'true';
      if (narrowMq.matches) {
        if (floating) clearPanelFloatStyles();
      } else if (layout === 'vertical' || floating) {
        applyWorkspaceState(layout, floating, false, true);
      }
      requestAnimationFrame(() => {
        window.SameplaceMap?.resize();
        if (floating) window.SameplaceMap?.recenter(false);
      });
    };
    if (typeof narrowMq.addEventListener === 'function') {
      narrowMq.addEventListener('change', onBreakpointChange);
    }

    function resetFloatRect() {
      if (workspace.dataset.floating !== 'true' || window.innerWidth <= 860) return;
      clearPanelFloatStyles();
      SameplaceState.setParams({ rect: null });
      requestAnimationFrame(() => window.SameplaceMap?.recenter(false));
    }

    // Floating drag-to-move via .sp-meta-bar (Label & Review) and .sp-review-strip (Review top bar)
    if (panel) {
      dragHandles.forEach((dragBar) => {
        let moving = false;
        let moveDragged = false;
        let startX = 0;
        let startY = 0;
        let startRect = null;
        let latestRect = null;

        dragBar.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          if (workspace.dataset.floating !== 'true' || window.innerWidth <= 860) return;
          if (e.target.closest('button, a, input, select, textarea, label')) return;
          const wsRect = workspace.getBoundingClientRect();
          const pRect = panel.getBoundingClientRect();
          moving = true;
          moveDragged = false;
          startX = e.clientX;
          startY = e.clientY;
          startRect = {
            left: pRect.left - wsRect.left,
            top: pRect.top - wsRect.top,
            width: pRect.width,
            height: pRect.height,
          };
          latestRect = startRect;
          workspace.classList.add('is-floating-dragging');
          dragBar.setPointerCapture(e.pointerId);
          e.preventDefault();
        });

        dragBar.addEventListener('pointermove', (e) => {
          if (!moving || !startRect) return;
          const dx = e.clientX - startX;
          const dy = e.clientY - startY;
          if (!moveDragged && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
          moveDragged = true;
          latestRect = applyFloatRect(
            {
              left: startRect.left + dx,
              top: startRect.top + dy,
              width: startRect.width,
              height: startRect.height,
            },
            workspace.dataset.layout || 'horizontal'
          );
        });

        function stopMove(e) {
          if (!moving) return;
          moving = false;
          workspace.classList.remove('is-floating-dragging');
          if (e?.pointerId != null && dragBar.hasPointerCapture(e.pointerId)) {
            dragBar.releasePointerCapture(e.pointerId);
          }
          if (moveDragged && latestRect) {
            SameplaceState.setParams({ rect: formatRectParam(latestRect) });
          }
          moveDragged = false;
          startRect = null;
          latestRect = null;
        }

        dragBar.addEventListener('pointerup', stopMove);
        dragBar.addEventListener('pointercancel', stopMove);
        dragBar.addEventListener('lostpointercapture', stopMove);
        dragBar.addEventListener('dblclick', (e) => {
          if (e.target.closest('button, a, input, select, textarea, label')) return;
          resetFloatRect();
        });
      });

      // Floating 8-way pointer-capture resizing
      panel.querySelectorAll('[data-resize-dir]').forEach((handle) => {
        const dir = handle.dataset.resizeDir || '';
        let resizing = false;
        let resizeMoved = false;
        let startX = 0;
        let startY = 0;
        let startRect = null;
        let latestRect = null;

        handle.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          if (workspace.dataset.floating !== 'true' || window.innerWidth <= 860) return;
          const wsRect = workspace.getBoundingClientRect();
          const pRect = panel.getBoundingClientRect();
          resizing = true;
          resizeMoved = false;
          startX = e.clientX;
          startY = e.clientY;
          startRect = {
            left: pRect.left - wsRect.left,
            top: pRect.top - wsRect.top,
            width: pRect.width,
            height: pRect.height,
          };
          latestRect = startRect;
          handle.setPointerCapture(e.pointerId);
          e.preventDefault();
          e.stopPropagation();
        });

        handle.addEventListener('pointermove', (e) => {
          if (!resizing || !startRect) return;
          const dx = e.clientX - startX;
          const dy = e.clientY - startY;
          resizeMoved = true;
          const layout = workspace.dataset.layout || 'horizontal';
          const wsW = workspace.clientWidth;
          const wsH = workspace.clientHeight;
          const minW = Math.min(minFloatWidth(layout), Math.max(200, wsW - FLOAT_MARGIN * 2));
          const minH = Math.min(MIN_FLOAT_HEIGHT, Math.max(160, wsH - FLOAT_MARGIN * 2));

          let { left, top, width, height } = startRect;
          const rightEdge = startRect.left + startRect.width;
          const bottomEdge = startRect.top + startRect.height;

          if (dir.includes('e')) {
            width = Math.max(minW, Math.min(wsW - FLOAT_MARGIN - left, startRect.width + dx));
          }
          if (dir.includes('w')) {
            left = Math.max(FLOAT_MARGIN, Math.min(rightEdge - minW, startRect.left + dx));
            width = rightEdge - left;
          }
          if (dir.includes('s')) {
            height = Math.max(minH, Math.min(wsH - FLOAT_MARGIN - top, startRect.height + dy));
          }
          if (dir.includes('n')) {
            top = Math.max(FLOAT_MARGIN, Math.min(bottomEdge - minH, startRect.top + dy));
            height = bottomEdge - top;
          }

          latestRect = applyFloatRect({ left, top, width, height }, layout);
        });

        function stopResize(e) {
          if (!resizing) return;
          resizing = false;
          if (e?.pointerId != null && handle.hasPointerCapture(e.pointerId)) {
            handle.releasePointerCapture(e.pointerId);
          }
          if (resizeMoved && latestRect) {
            SameplaceState.setParams({ rect: formatRectParam(latestRect) });
          }
          resizeMoved = false;
          startRect = null;
          latestRect = null;
        }

        handle.addEventListener('pointerup', stopResize);
        handle.addEventListener('pointercancel', stopResize);
        handle.addEventListener('lostpointercapture', stopResize);
      });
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
        const isVertical =
          workspace.dataset.layout === 'vertical' &&
          workspace.dataset.floating !== 'true' &&
          window.innerWidth > 860;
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
          const floating = workspace.dataset.floating === 'true';
          const isTransientNarrow = floating || (layout === 'vertical' && window.innerWidth <= 860);
          const current = parseFloat(workspace.style.getPropertyValue('--sp-split-size'));
          if (!isTransientNarrow && !Number.isNaN(current)) {
            const splitParam =
              layout === 'vertical' && Math.abs(current - DEFAULT_VERTICAL_SPLIT) < 0.5
                ? null
                : Math.round(current);
            SameplaceState.setParams({ split: splitParam });
          }
          window.SameplaceMap?.resize();
        }
        moved = false;
      }

      splitter.addEventListener('pointerup', stopDrag);
      splitter.addEventListener('pointercancel', stopDrag);
      splitter.addEventListener('lostpointercapture', stopDrag);
      splitter.addEventListener('dblclick', () => {
        const layout = workspace.dataset.layout || 'horizontal';
        const floating = workspace.dataset.floating === 'true';
        const isTransientNarrow = floating || (layout === 'vertical' && window.innerWidth <= 860);
        if (isTransientNarrow) {
          delete workspace.dataset.customSplit;
          workspace.style.removeProperty('--sp-split-size');
        } else if (layout === 'horizontal') {
          delete workspace.dataset.customSplit;
          workspace.style.removeProperty('--sp-split-size');
          SameplaceState.setParams({ split: null });
        } else {
          workspace.style.setProperty('--sp-split-size', `${DEFAULT_VERTICAL_SPLIT}%`);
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
        document.querySelector(`.${viewClass} [data-rec-num="${recordIndex}"] .sp-cell-actions a.sp-icon-link`) ||
        document.querySelector(`.sp-rec-actions[data-rec-num="${recordIndex}"] a.sp-icon-link`) ||
        document.querySelector(`[data-rec-num="${recordIndex}"] .sp-cell-actions a.sp-icon-link`);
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
    syncStateLinks();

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
