/* ==========================================================================
   sameplace — Places UI Controller
   URL query-parameter state sync, shared copy tip, popover fallback,
   highlight/pin settings, customizable lookup buttons + icon/emoji picker,
   Horizontal/Vertical layout, floating drag/resize, and workspace splitter.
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
    'view', 'float', 'split', 'rect', 'style',
    'thematic', 'satellite', 'styles', 'hl', 'hl_color', 'pin', 'actions',
  ];
  const DEFAULT_GUIDE_URL = 'https://docs.overturemaps.org/guides/places/labeling-guide/';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  /* ---------- Reusable DOM, Event & Pointer Helpers ---------- */
  function el(tag, attrs, ...children) {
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

  function eventHitsAny(e, ...targets) {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : null;
    return targets.some((t) => t && (path ? path.includes(t) : t.contains(e.target)));
  }

  function bindPointerDrag(target, { canStart, onStart, onMove, onEnd, stopPropagation = false }) {
    let state = null;
    let moved = false;

    target.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (canStart && !canStart(e))) return;
      state = onStart ? onStart(e) : {};
      moved = false;
      target.setPointerCapture(e.pointerId);
      e.preventDefault();
      if (stopPropagation) e.stopPropagation();
    });

    target.addEventListener('pointermove', (e) => {
      if (state && onMove(e, state, moved) !== false) moved = true;
    });

    const stop = (e) => {
      if (!state) return;
      const prev = state;
      const wasMoved = moved;
      state = null;
      moved = false;
      if (e?.pointerId != null && target.hasPointerCapture(e.pointerId)) {
        target.releasePointerCapture(e.pointerId);
      }
      onEnd?.(e, prev, wasMoved);
    };

    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((evt) => target.addEventListener(evt, stop));
  }

  /* ---------- URL Query Param State Sync ---------- */
  function syncStateLinks() {
    document.querySelectorAll('a[data-preserve-state]').forEach((link) => {
      const base = link.dataset.baseHref || link.getAttribute('href').split('?')[0];
      link.dataset.baseHref = base;
      link.setAttribute('href', SameplaceState.withState(base));
    });
  }

  const SameplaceState = {
    getParam: (name) => new URLSearchParams(window.location.search).get(name),
    setParams(updates) {
      const url = new URL(window.location.href);
      for (const [k, v] of Object.entries(updates)) {
        if (!URL_STATE_KEYS.includes(k)) continue;
        if (v === null || v === undefined || v === '') url.searchParams.delete(k);
        else url.searchParams.set(k, String(v));
      }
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

  /* ---------- Shared Root Copy Tooltip & Clipboard Invoker ---------- */
  let sharedCopyTip = null;
  let activeCopyButton = null;
  let copyHideTimer = null;
  let copyClearTimer = null;
  let copyRafId = null;
  let copyGeneration = 0;
  let lastCopyAnnouncement = '';

  function getSharedCopyTip() {
    if (sharedCopyTip?.isConnected) return sharedCopyTip;
    sharedCopyTip =
      document.getElementById('sp-copy-tip') ||
      document.body.appendChild(el('span', { id: 'sp-copy-tip', class: 'copy-tip', role: 'status', 'aria-live': 'polite' }));
    return sharedCopyTip;
  }

  function legacyCopy(text) {
    const prev = document.activeElement;
    const field = el('textarea', { readonly: '' });
    field.value = text;
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } finally {
      field.remove();
      prev?.focus?.({ preventScroll: true });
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
    copyHideTimer = copyClearTimer = null;
    if (activeCopyButton) {
      activeCopyButton.removeAttribute('data-copied');
      activeCopyButton.removeAttribute('data-failed');
      activeCopyButton = null;
    }
    if (!sharedCopyTip) return;
    sharedCopyTip.classList.remove('is-visible');
    if (immediate) sharedCopyTip.textContent = '';
    else {
      copyClearTimer = setTimeout(() => {
        if (sharedCopyTip && !sharedCopyTip.classList.contains('is-visible')) sharedCopyTip.textContent = '';
      }, 200);
    }
  }

  function positionCopyTip(button, tip) {
    const b = button.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const topbar = document.querySelector('.sp-topbar');
    const scroll = button.closest('.sp-panel-scroll');
    const minTop = Math.max(
      8,
      topbar ? Math.ceil(topbar.getBoundingClientRect().bottom) + 4 : 8,
      scroll ? Math.ceil(scroll.getBoundingClientRect().top) + 4 : 8
    );
    const above = b.top - t.height - 6;
    const top = above >= minTop ? above : Math.min(window.innerHeight - t.height - 8, b.bottom + 6);
    const left = Math.max(8, Math.min(window.innerWidth - t.width - 8, b.left + (b.width - t.width) / 2));
    tip.style.top = `${Math.round(top)}px`;
    tip.style.left = `${Math.round(left)}px`;
  }

  function reportCopy(button, ok) {
    dismissCopyTip(true);
    const tip = getSharedCopyTip();
    const gen = copyGeneration;
    let msg = ok ? 'Copied' : 'Copy failed';
    if (msg === lastCopyAnnouncement) msg += '\u00A0';
    lastCopyAnnouncement = msg;
    tip.textContent = '';
    void button.offsetWidth;
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    activeCopyButton = button;
    copyRafId = requestAnimationFrame(() => {
      copyRafId = null;
      if (gen !== copyGeneration || activeCopyButton !== button) return;
      tip.textContent = msg;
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
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else if (!legacyCopy(value)) throw new Error('Copy failed');
      reportCopy(button, true);
    } catch {
      try {
        if (legacyCopy(value)) return reportCopy(button, true);
      } catch {
        // ignore
      }
      reportCopy(button, false);
    }
  }

  function runCopyTarget(button, target) {
    if (target) return runCopyText(button, target.matches('input, textarea') ? target.value : target.innerText.trim());
  }

  function initCopyButtons() {
    getSharedCopyTip();
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented) return;
      const cellBtn = e.target.closest('button[data-copy-text]');
      if (cellBtn) return runCopyText(cellBtn, cellBtn.dataset.copyText);
      if (!('CommandEvent' in window)) {
        const cmdBtn = e.target.closest('button[command="--copy"]');
        if (cmdBtn) runCopyTarget(cmdBtn, document.getElementById(cmdBtn.getAttribute('commandfor')));
      }
    });
    if ('CommandEvent' in window) {
      document.addEventListener('command', (e) => e.command === '--copy' && runCopyTarget(e.source, e.target), true);
    }
    const dismissNow = () => dismissCopyTip(true);
    document.addEventListener('scroll', dismissNow, true);
    window.addEventListener('resize', dismissNow);
  }

  /* ---------- Popover & Switch Fallbacks ---------- */
  const popoverToggleHandlers = new Map();

  function getOpenPopover() {
    const sel = Object.hasOwn(HTMLElement.prototype, 'popover') ? ':popover-open' : '.\\:popover-open';
    return document.querySelector(`[popover].sp-popover${sel}`);
  }

  function positionPopoverFallback(trigger, target) {
    if (!trigger || !target || window.CSS?.supports?.('position-area', 'block-end')) return;
    const r = trigger.getBoundingClientRect();
    Object.assign(target.style, {
      top: `${Math.round(r.bottom + 6)}px`,
      right: `${Math.max(8, Math.round(window.innerWidth - r.right))}px`,
      left: 'auto',
      bottom: 'auto',
    });
  }

  function initPopoverFallback() {
    const hasNative = Object.hasOwn(HTMLElement.prototype, 'popover');
    const hasAnchor = Boolean(window.CSS?.supports?.('position-area', 'block-end'));
    const pairs = Array.from(document.querySelectorAll('[popovertarget]'))
      .map((trigger) => ({ trigger, target: document.getElementById(trigger.getAttribute('popovertarget')) }))
      .filter((p) => p.target);
    if (!pairs.length) return;

    if (!hasAnchor) {
      window.addEventListener('resize', () => {
        const m = pairs.find((p) => p.target === getOpenPopover());
        if (m) positionPopoverFallback(m.trigger, m.target);
      });
      if (hasNative) {
        pairs.forEach(({ trigger, target }) =>
          target.addEventListener('beforetoggle', (e) => e.newState === 'open' && positionPopoverFallback(trigger, target))
        );
      }
    }
    if (hasNative) return;

    const setOpen = (popover, open) => {
      const wasOpen = popover.classList.contains(':popover-open');
      if (wasOpen === open) return;
      popover.classList.toggle(':popover-open', open);
      popover.dispatchEvent(Object.assign(new Event('toggle'), { newState: open ? 'open' : 'closed' }));
    };

    const toggleFallback = (trigger, target) => {
      const willOpen = !target.classList.contains(':popover-open');
      pairs.forEach((p) => p.target !== target && setOpen(p.target, false));
      setOpen(target, willOpen);
      if (willOpen) positionPopoverFallback(trigger, target);
    };

    pairs.forEach(({ trigger, target }) => {
      popoverToggleHandlers.set(target.id, () => toggleFallback(trigger, target));
      trigger.addEventListener('click', () => toggleFallback(trigger, target));
    });

    document.addEventListener('click', (e) => {
      pairs.forEach(({ trigger, target }) => {
        if (!eventHitsAny(e, target, trigger)) setOpen(target, false);
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const open = pairs.find((p) => p.target.classList.contains(':popover-open'));
      if (!open) return;
      setOpen(open.target, false);
      open.trigger.focus({ preventScroll: true });
    });
  }

  function applySwitchFallback(input) {
    if (input && !('switch' in HTMLInputElement.prototype)) {
      input.setAttribute('role', 'switch');
      input.classList.add('is-switch-fallback');
    }
  }

  /* ---------- Highlight Matching Fields & Pinned Leaderboard ---------- */
  function initHighlightMatches() {
    const root = document.documentElement;
    const toggle = document.getElementById('sp-setting-highlight-matches');
    const colorRow = document.getElementById('sp-setting-color-row');
    const colorInput = document.getElementById('sp-setting-match-color');
    const colorHex = document.getElementById('sp-setting-match-color-hex');
    const resetBtn = document.getElementById('sp-setting-match-color-reset');
    applySwitchFallback(toggle);

    let enabled = SameplaceState.getParam('hl') !== '0';
    const rawColor = (SameplaceState.getParam('hl_color') || '').trim().toLowerCase();
    let color = /^[0-9a-f]{6}$/.test(rawColor) ? `#${rawColor}` : DEFAULT_MATCH_COLOR;

    const syncControls = () => {
      if (toggle) toggle.checked = enabled;
      if (colorInput) {
        colorInput.value = color;
        colorInput.disabled = !enabled;
      }
      if (colorHex) colorHex.textContent = color;
      if (resetBtn) resetBtn.disabled = !enabled || color === DEFAULT_MATCH_COLOR;
      colorRow?.classList.toggle('is-disabled', !enabled);
    };

    const applyColor = (nextColor, persist) => {
      if (!/^#[0-9a-f]{6}$/i.test(nextColor)) return;
      color = nextColor.toLowerCase();
      if (color === DEFAULT_MATCH_COLOR) {
        root.style.removeProperty('--sp-same-color');
        root.style.removeProperty('--sp-same-ink');
      } else {
        const ink = typeof window.__sameplaceMatchInk === 'function' ? window.__sameplaceMatchInk(color) : DEFAULT_MATCH_INK;
        root.style.setProperty('--sp-same-color', color);
        root.style.setProperty('--sp-same-ink', ink);
      }
      if (persist) SameplaceState.setParams({ hl_color: color === DEFAULT_MATCH_COLOR ? null : color.slice(1) });
      syncControls();
    };

    const applyToggle = (nextEnabled, persist) => {
      enabled = Boolean(nextEnabled);
      if (enabled) delete root.dataset.highlightMatches;
      else root.dataset.highlightMatches = 'off';
      if (persist) SameplaceState.setParams({ hl: enabled ? null : '0' });
      syncControls();
    };

    applyColor(color, false);
    applyToggle(enabled, false);
    if (toggle) {
      if (SameplaceState.getParam('hl') !== null && enabled) SameplaceState.setParams({ hl: null });
      if (SameplaceState.getParam('hl_color') !== null) {
        SameplaceState.setParams({ hl_color: color === DEFAULT_MATCH_COLOR ? null : color.slice(1) });
      }
      toggle.addEventListener('change', () => applyToggle(toggle.checked, true));
    }
    if (colorInput) {
      const onColor = () => applyColor(colorInput.value, true);
      colorInput.addEventListener('input', onColor);
      colorInput.addEventListener('change', onColor);
    }
    resetBtn?.addEventListener('click', () => applyColor(DEFAULT_MATCH_COLOR, true));
  }

  function initPinLeaderboard() {
    const root = document.documentElement;
    const toggle = document.getElementById('sp-setting-pin-leaderboard');
    applySwitchFallback(toggle);

    const apply = (nextPinned, persist) => {
      const pinned = Boolean(nextPinned);
      if (pinned) root.dataset.pinLeaderboard = 'on';
      else delete root.dataset.pinLeaderboard;
      if (toggle) toggle.checked = pinned;
      if (persist) SameplaceState.setParams({ pin: pinned ? '1' : null });
    };

    const initial = SameplaceState.getParam('pin') === '1';
    apply(initial, false);
    if (toggle && SameplaceState.getParam('pin') !== null && !initial) SameplaceState.setParams({ pin: null });
    toggle?.addEventListener('change', () => apply(toggle.checked, true));
    document.getElementById('sp-unpin-leaderboard')?.addEventListener('click', () => apply(false, true));
  }

  /* ---------- User-Definable Lookup Buttons & Icon/Emoji Picker ---------- */
  // Compact 24x24 stroke icons: [displayName, ...svgPathData]
  const LOOKUP_ICONS = {
    pin: ['Map pin', 'M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z', 'M12 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6z'],
    map: ['Map', 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6z', 'M9 3v15M15 6v15'],
    search: ['Search', 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z', 'M21 21l-4.35-4.35'],
    streetview: ['Street View', 'M12 2.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z', 'M9 17v-5a3 3 0 0 1 6 0v5', 'M5 19.5c2 1.2 4.5 1.8 7 1.8s5-.6 7-1.8'],
    translate: ['Translate', 'M5 8l6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6'],
    globe: ['Globe', 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M3 12h18', 'M12 3a13.5 13.5 0 0 1 0 18a13.5 13.5 0 0 1 0-18z'],
    compass: ['Compass', 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M16.2 7.8L14.1 14.1 7.8 16.2 9.9 9.9z'],
    link: ['Link', 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
    building: ['Building', 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M9 21v-4h6v4', 'M8 7h2M14 7h2M8 11h2M14 11h2'],
    store: ['Store', 'M3 9l2-5h14l2 5', 'M4 9v11h16V9', 'M9 20v-6h6v6'],
    coffee: ['Cafe', 'M17 8h1a4 4 0 0 1 0 8h-1', 'M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z', 'M6 2v3M10 2v3'],
    car: ['Car', 'M5 11l2-5h10l2 5', 'M5 11h14a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z', 'M7.5 15.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z', 'M16.5 15.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z'],
    phone: ['Phone', 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z'],
    mail: ['Mail', 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M3 7l9 6 9-6'],
    camera: ['Camera', 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z', 'M12 9a4 4 0 1 0 0 8a4 4 0 1 0 0-8z'],
    eye: ['View', 'M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z', 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z'],
    bookmark: ['Bookmark', 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'],
    star: ['Star', 'M12 2l3.1 6.3 6.9 1-5 4.8 1.2 6.9-6.2-3.2-6.2 3.2 1.2-6.9-5-4.8 6.9-1z'],
    info: ['Info', 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'M12 16v-4M12 8h.01'],
    flag: ['Flag', 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z', 'M4 22v-7'],
  };

  // Curated emojis: [groupTitle, 'emoji keyword1 keyword2', ...]
  const LOOKUP_EMOJI_GROUPS = [
    ['Maps & Places', '🗺️ map world atlas', '📍 pin location place', '📌 pushpin pin marker', '🧭 compass navigate direction', '🌍 earth globe europe africa', '🌎 earth globe americas', '🌏 earth globe asia', '🛰️ satellite imagery', '🏔️ mountain nature', '🏖️ beach coast', '🏞️ park landscape', '🏙️ city skyline', '🏠 house home address', '🏢 office building'],
    ['Search & Tools', '🔍 search find magnifying glass', '🔎 search lookup zoom', '🌐 web globe internet', '🔗 link url chain', '📋 clipboard notes list', '🏷️ tag label category', '📖 book guide docs', '📚 books reference wiki', '📰 news article press', '💻 computer web', '📱 mobile phone app', '☎️ phone call telephone', '📧 email mail', '🛠️ tools settings'],
    ['Streets & Transit', '🚶 walk street view person', '🚗 car drive road', '🚕 taxi cab', '🚌 bus transit', '🚆 train station rail', '🚲 bike bicycle', '⛽ gas fuel station', '🔌 ev electric charger', '🅿️ parking lot', '✈️ airport flight', '🚢 ferry port ship', '🚦 traffic light', '🛣️ highway road', '🚧 construction closed'],
    ['Food & Shops', '☕ coffee cafe drink', '🍽️ restaurant dining food', '🍕 pizza food', '🍔 burger fast food', '🥐 bakery pastry bread', '🍺 bar pub beer', '🍷 wine restaurant', '🛒 grocery supermarket cart', '🛍️ shopping retail', '🏪 convenience store shop', '🏬 mall department store', '🏨 hotel lodging', '🏥 hospital clinic medical', '💊 pharmacy drugstore', '🏦 bank atm finance', '📮 post office mail'],
    ['Languages & Flags', '🗣️ translate speak language', '💬 chat translate text', '🔤 letters abc translate', '🇺🇸 usa us flag english', '🇬🇧 uk gb flag english', '🇩🇪 germany de flag german', '🇫🇷 france fr flag french', '🇪🇸 spain es flag spanish', '🇮🇹 italy it flag italian', '🇯🇵 japan jp flag japanese', '🇰🇷 korea kr flag korean', '🇨🇳 china cn flag chinese', '🇧🇷 brazil br flag portuguese', '🇪🇺 europe eu flag'],
    ['Symbols', '⭐ star favorite rating', '❤️ heart like', '✅ check match verified', '❓ question unsure help', '❗ alert important warning', '💡 idea tip', '👁️ eye view inspect', '📸 camera photo street', '🔖 bookmark save', '🚩 flag mark report', '🎯 target focus center', '⚡ fast quick bolt'],
  ].map(([group, ...entries]) => ({
    group,
    items: entries.map((entry) => {
      const sp = entry.indexOf(' ');
      return [entry.slice(0, sp), entry.slice(sp + 1)];
    }),
  }));

  const LOOKUP_PRESET_GROUPS = [
    ['Maps', [
      ['Google Maps', 'pin', 'https://www.google.com/maps/search/?api=1&query={name} {address}'],
      ['OpenStreetMap', 'map', 'https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=18/{lat}/{lon}'],
      ['Apple Maps', 'pin', 'https://maps.apple.com/?ll={lat},{lon}&q={name} {address}'],
      ['Bing Maps', 'pin', 'https://www.bing.com/maps?cp={lat}~{lon}&lvl=18&q={name} {address}'],
    ]],
    ['Web search', [
      ['Google Search', 'search', 'https://www.google.com/search?q={name} {address}'],
      ['DuckDuckGo', 'search', 'https://duckduckgo.com/?q={name} {address}'],
      ['Bing Search', 'search', 'https://www.bing.com/search?q={name} {address}'],
      ['Brave Search', 'search', 'https://search.brave.com/search?q={name} {address}'],
      ['Startpage', 'search', 'https://www.startpage.com/do/search?q={name} {address}'],
      ['Qwant', 'search', 'https://www.qwant.com/?q={name} {address}'],
    ]],
    ['Street imagery', [
      ['Google Street View', 'streetview', 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={lat},{lon}'],
      ['Mapillary', 'streetview', 'https://www.mapillary.com/app/?lat={lat}&lng={lon}&z=18'],
      ['Panoramax', 'streetview', 'https://api.panoramax.xyz/#focus=map&map=18/{lat}/{lon}'],
    ]],
    ['Translate', [
      ['Google Translate', 'translate', 'https://translate.google.com/?sl=auto&tl=en&text={name}&op=translate'],
      ['Bing Translator', 'translate', 'https://www.bing.com/translator/?from=auto&to=en&text={name}'],
    ]],
  ].map(([group, rows]) => ({ group, items: rows.map(([label, icon, url]) => ({ label, icon, url })) }));

  const LOOKUP_PLACEMENTS = [
    ['record', 'Record'], ['name', 'Name'], ['address', 'Address'], ['taxonomy', 'Taxonomy'],
    ['phone', 'Phone'], ['website', 'Website'], ['socials', 'Socials'], ['email', 'Email'],
    ['brand', 'Brand'], ['confidence', 'Confidence'], ['operating_status', 'Status'], ['provider', 'Provider'],
  ].map(([id, label]) => ({ id, label }));
  const VALID_LOOKUP_PLACEMENTS = new Set(LOOKUP_PLACEMENTS.map((p) => p.id));

  const DEFAULT_LOOKUP_ACTIONS = [];
  const RESERVED_SHORTCUT_KEYS = new Set(['g', 'n', 's', 'c', 'r', 'm', 'u']);
  const SHORTCUT_KEY_RE = /^[a-z0-9]$/;
  const configuredShortcutKeys = new Set();

  const ALLOWED_LOOKUP_PLACEHOLDERS = new Set([
    'name', 'address', 'taxonomy', 'phone', 'website', 'socials', 'email', 'brand', 'lat', 'lon',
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
    const chars = glyphSegmenter
      ? Array.from(glyphSegmenter.segment(trimmed), (s) => s.segment)
      : Array.from(trimmed);
    return chars.slice(0, 2).join('');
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
    if (head.includes('\\')) return { ok: false, error: 'Backslashes are not allowed in the URL host or path.' };
    const authority = head.split('/', 1)[0];
    if (!authority || /[{} "\\]/.test(authority)) {
      return { ok: false, error: 'Enter a valid https:// or http:// URL with a fixed hostname (no spaces).' };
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
    if (!isSafeHttpUrl(probed)) return { ok: false, error: 'Enter a valid https:// or http:// URL with a fixed hostname.' };
    return { ok: true, url: trimmed };
  }

  function normalizeShortcutKey(raw) {
    const val = String(raw || '').trim().toLowerCase();
    return SHORTCUT_KEY_RE.test(val) && !RESERVED_SHORTCUT_KEYS.has(val) ? val : '';
  }

  function validateShortcutKeys(rawA, rawB, existingActions, ignoreIdx = -1) {
    const a = String(rawA || '').trim().toLowerCase();
    const b = String(rawB || '').trim().toLowerCase();
    for (const [val, side] of [[a, 'A'], [b, 'B']]) {
      if (!val) continue;
      if (!SHORTCUT_KEY_RE.test(val)) {
        return { ok: false, side, error: `Shortcut Key ${side} must be a single letter or digit (a-z, 0-9).` };
      }
      if (RESERVED_SHORTCUT_KEYS.has(val)) {
        return { ok: false, side, error: `Key "${val.toUpperCase()}" is reserved for app shortcuts (G, N, S, C, R, M, U).` };
      }
    }
    if (a && b && a === b) {
      return { ok: false, side: 'B', error: 'Record A and Record B shortcut keys must be different.' };
    }
    for (let i = 0; i < existingActions.length; i += 1) {
      if (i === ignoreIdx) continue;
      const act = existingActions[i];
      if (a && (act.keyA === a || act.keyB === a)) {
        return { ok: false, side: 'A', error: `Key "${a.toUpperCase()}" is already assigned to ${act.label}.` };
      }
      if (b && (act.keyA === b || act.keyB === b)) {
        return { ok: false, side: 'B', error: `Key "${b.toUpperCase()}" is already assigned to ${act.label}.` };
      }
    }
    return { ok: true, keyA: a, keyB: b };
  }

  function sanitizeAction(raw, usedKeys) {
    if (!raw || typeof raw !== 'object') return null;
    const label = String(raw.label || '').trim().slice(0, 40);
    const url = String(raw.url || '').trim();
    if (!label || !validateLookupUrl(url).ok) return null;
    const icon = Object.hasOwn(LOOKUP_ICONS, raw.icon) ? raw.icon : 'link';
    const glyph = sanitizeGlyph(raw.glyph);
    const place = VALID_LOOKUP_PLACEMENTS.has(raw.place) ? raw.place : 'record';
    let keyA = normalizeShortcutKey(raw.keyA);
    let keyB = normalizeShortcutKey(raw.keyB);
    if (usedKeys) {
      if (keyA && usedKeys.has(keyA)) keyA = '';
      if (keyA) usedKeys.add(keyA);
      if (keyB && (keyB === keyA || usedKeys.has(keyB))) keyB = '';
      if (keyB) usedKeys.add(keyB);
    } else if (keyA && keyB && keyA === keyB) {
      keyB = '';
    }
    const out = { label, icon, place, url };
    if (glyph) out.glyph = glyph;
    if (keyA) out.keyA = keyA;
    if (keyB) out.keyB = keyB;
    return out;
  }

  function serializeAction(action) {
    const out = { label: action.label, icon: action.icon };
    if (action.glyph) out.glyph = action.glyph;
    if (action.place && action.place !== 'record') out.place = action.place;
    if (action.keyA) out.keyA = action.keyA;
    if (action.keyB) out.keyB = action.keyB;
    out.url = action.url;
    return out;
  }

  const isDefaultActionList = (actions) => actions.length === 0;

  function loadUrlLookupActions() {
    try {
      const raw = SameplaceState.getParam('actions');
      if (raw === null || raw.length > MAX_ACTIONS_PARAM_LEN) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const usedKeys = new Set();
      return parsed.map((item) => sanitizeAction(item, usedKeys)).filter(Boolean).slice(0, MAX_LOOKUP_ACTIONS);
    } catch {
      return [];
    }
  }

  function createActionGraphic(action) {
    if (action.glyph) return el('span', { class: 'sp-icon-glyph', 'aria-hidden': 'true' }, action.glyph);
    const [, ...paths] = LOOKUP_ICONS[action.icon] || LOOKUP_ICONS.link;
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({
      width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round',
      'stroke-linejoin': 'round', 'aria-hidden': 'true',
    })) svg.setAttribute(k, v);
    paths.forEach((d) => {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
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
    const head = rawHead.replace(/ {2,}/g, ' ').replace(/ +(\/)/g, '$1').replace(/(\/) +/g, '$1').trimEnd();
    const tail = rawTail.replace(/ {2,}/g, ' ').replace(/ +([?&#=])/g, '$1').replace(/([?&#=]) +/g, '$1').trim();
    resolved = `${head}${tail}`.replace(/ /g, '%20').replace(/"/g, '%22');
    return isSafeHttpUrl(resolved) ? resolved : null;
  }

  function initLookupActions() {
    const $ = (id) => document.getElementById(id);
    const listEl = $('sp-lookup-list');
    const resetBtn = $('sp-lookup-reset');
    const form = $('sp-lookup-add-form');
    const presetSel = $('sp-lookup-preset');
    const labelInput = $('sp-lookup-label');
    const placeSel = $('sp-lookup-place');
    const iconBtn = $('sp-lookup-icon-btn');
    const iconPreview = $('sp-lookup-icon-preview');
    const pickerEl = $('sp-icon-picker');
    const tabIcons = $('sp-picker-tab-icons');
    const tabEmoji = $('sp-picker-tab-emoji');
    const panelIcons = $('sp-picker-panel-icons');
    const panelEmoji = $('sp-picker-panel-emoji');
    const iconsGrid = $('sp-picker-icons-grid');
    const emojiInput = $('sp-emoji-input');
    const emojiUseBtn = $('sp-emoji-use-btn');
    const emojiGroupsEl = $('sp-picker-emoji-groups');
    const urlInput = $('sp-lookup-url');
    const keyAInput = $('sp-lookup-key-a');
    const keyBInput = $('sp-lookup-key-b');
    const errorEl = $('sp-lookup-error');
    const compRoot = document.querySelector('.sp-comparison[data-lookup-records]');

    let records = null;
    try {
      if (compRoot) records = JSON.parse(compRoot.dataset.lookupRecords || '{}');
    } catch {
      records = null;
    }

    let actions = loadUrlLookupActions();
    let selectedIcon = 'link';
    let selectedGlyph = '';
    let editingKeysIdx = null;

    const showError = (msg, badInput) => {
      [labelInput, urlInput, keyAInput, keyBInput].forEach((inp) => inp?.removeAttribute('aria-invalid'));
      listEl?.querySelectorAll('[aria-invalid]').forEach((inp) => inp.removeAttribute('aria-invalid'));
      if (!errorEl) return;
      errorEl.textContent = msg || '';
      errorEl.hidden = !msg;
      if (msg && badInput) badInput.setAttribute('aria-invalid', 'true');
    };

    const syncIconPreview = () => {
      iconPreview?.replaceChildren(createActionGraphic({ icon: selectedIcon, glyph: selectedGlyph }));
      iconsGrid?.querySelectorAll('.sp-picker-item').forEach((b) =>
        b.setAttribute('aria-pressed', String(!selectedGlyph && b.dataset.iconKey === selectedIcon))
      );
      emojiGroupsEl?.querySelectorAll('.sp-picker-item').forEach((b) =>
        b.setAttribute('aria-pressed', String(Boolean(selectedGlyph) && b.dataset.emoji === selectedGlyph))
      );
    };

    const closePicker = (restoreFocus) => {
      if (!pickerEl || pickerEl.hidden) return;
      pickerEl.hidden = true;
      iconBtn?.setAttribute('aria-expanded', 'false');
      if (restoreFocus) iconBtn?.focus({ preventScroll: true });
    };

    const pickEmoji = (glyph) => {
      selectedGlyph = sanitizeGlyph(glyph);
      syncIconPreview();
      closePicker(true);
    };

    const selectPickerTab = (tab) => {
      const isEmoji = tab === 'emoji';
      [[tabIcons, !isEmoji], [tabEmoji, isEmoji]].forEach(([t, active]) => {
        if (!t) return;
        t.setAttribute('aria-selected', String(active));
        t.tabIndex = active ? 0 : -1;
      });
      if (panelIcons) panelIcons.hidden = isEmoji;
      if (panelEmoji) panelEmoji.hidden = !isEmoji;
      if (isEmoji) {
        emojiInput?.focus({ preventScroll: true });
        pickerEl?.scrollIntoView({ block: 'nearest' });
      }
    };

    function renderEmojiGrid(query) {
      if (!emojiGroupsEl) return;
      const raw = String(query || '').trim();
      const q = raw.toLowerCase();
      let total = 0;

      const sections = LOOKUP_EMOJI_GROUPS.flatMap(({ group, items }) => {
        const matched = q ? items.filter(([em, kw]) => em.includes(raw) || kw.includes(q)) : items;
        if (!matched.length) return [];
        total += matched.length;
        return [
          el('div', null,
            el('div', { class: 'sp-emoji-group-title' }, group),
            el('div', { class: 'sp-picker-grid' }, matched.map(([em, kw]) => {
              const name = kw.split(' ')[0];
              return el('button', {
                type: 'button', class: 'sp-picker-item', dataset: { emoji: em },
                title: name, 'aria-label': `Select ${name} emoji`,
                'aria-pressed': String(selectedGlyph === em), onclick: () => pickEmoji(em),
              }, em);
            }))
          ),
        ];
      });

      if (!total) sections.push(el('div', { class: 'sp-emoji-empty' }, 'No matching presets — paste any emoji above to use it.'));
      emojiGroupsEl.replaceChildren(...sections);

      if (emojiUseBtn) {
        const customGlyph = sanitizeGlyph(raw);
        const showUse = Boolean(customGlyph) && (!/^[a-z0-9\s-]+$/i.test(raw) || total === 0);
        emojiUseBtn.hidden = !showUse;
        if (showUse) {
          emojiUseBtn.textContent = `Use ${customGlyph}`;
          emojiUseBtn.dataset.customGlyph = customGlyph;
        } else {
          delete emojiUseBtn.dataset.customGlyph;
        }
      }
    }

    if (iconsGrid) {
      iconsGrid.replaceChildren(...Object.entries(LOOKUP_ICONS).map(([key, [name]]) =>
        el('button', {
          type: 'button', class: 'sp-picker-item', dataset: { iconKey: key },
          title: name, 'aria-label': name, 'aria-pressed': String(!selectedGlyph && key === selectedIcon),
          onclick: () => {
            selectedIcon = key;
            selectedGlyph = '';
            syncIconPreview();
            closePicker(true);
          },
        }, createActionGraphic({ icon: key }))
      ));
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
          const next = { ArrowRight: (idx + 1) % tabs.length, ArrowLeft: (idx - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
          if (next === undefined) return;
          e.preventDefault();
          selectPickerTab(tabs[next] === tabEmoji ? 'emoji' : 'icons');
          tabs[next].focus({ preventScroll: true });
        });
      });

      emojiInput?.addEventListener('input', () => renderEmojiGrid(emojiInput.value));
      emojiInput?.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (e.isComposing || e.keyCode === 229) return;
        const chosen = (!emojiUseBtn?.hidden && emojiUseBtn?.dataset.customGlyph) || emojiGroupsEl?.querySelector('.sp-picker-item')?.dataset.emoji;
        if (chosen) pickEmoji(chosen);
      });
      emojiUseBtn?.addEventListener('click', () => emojiUseBtn.dataset.customGlyph && pickEmoji(emojiUseBtn.dataset.customGlyph));

      const settingsPopover = $('places-settings-popover');
      settingsPopover?.addEventListener('toggle', (e) => {
        if (e.newState !== 'closed') return;
        closePicker(false);
        if (editingKeysIdx !== null) {
          editingKeysIdx = null;
          showError('');
          renderSettingsList();
        }
      });
      document.addEventListener('click', (e) => !pickerEl.hidden && !eventHitsAny(e, pickerEl, iconBtn) && closePicker(false));
      // Capture-phase Escape closes ONLY #sp-icon-picker or inline key editor without dismissing #places-settings-popover
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || (settingsPopover && getOpenPopover() !== settingsPopover)) return;
        if (!pickerEl.hidden) {
          e.preventDefault();
          e.stopPropagation();
          closePicker(true);
        } else if (editingKeysIdx !== null) {
          const prevIdx = editingKeysIdx;
          e.preventDefault();
          e.stopPropagation();
          editingKeysIdx = null;
          showError('');
          renderSettingsList();
          restoreListFocus({ actionIdx: prevIdx, preferredRole: 'keys' });
        }
      }, true);
    }

    const buildActionLink = (action, letter, rec) => {
      const href = resolveLookupUrl(action.url, rec);
      if (!href) return null;
      const shortcut = letter === 'A' ? action.keyA : action.keyB;
      const desc = shortcut
        ? `${action.label} (Record ${letter}, ${shortcut.toUpperCase()})`
        : `${action.label} (Record ${letter})`;
      return el('a', {
        class: 'sp-icon-link', href, target: '_blank', rel: 'noopener noreferrer',
        dataset: shortcut ? { shortcutKey: shortcut } : undefined,
        title: desc, 'aria-label': desc,
      }, createActionGraphic(action));
    };

    const syncShortcutIndex = () => {
      configuredShortcutKeys.clear();
      actions.forEach((a) => {
        if (a.keyA) configuredShortcutKeys.add(a.keyA);
        if (a.keyB) configuredShortcutKeys.add(a.keyB);
      });
    };

    const groupByPlace = (asIndices) => {
      const map = new Map();
      actions.forEach((a, idx) => {
        const p = a.place || 'record';
        if (!map.has(p)) map.set(p, []);
        map.get(p).push(asIndices ? idx : a);
      });
      return map;
    };

    function renderRecordActions() {
      syncShortcutIndex();
      if (!records) return;
      const byPlace = groupByPlace(false);
      const recList = byPlace.get('record') || [];
      document.querySelectorAll('.sp-rec-actions[data-rec-letter]').forEach((box) => {
        const rec = records[box.dataset.recLetter];
        if (rec) box.replaceChildren(...recList.map((a) => buildActionLink(a, box.dataset.recLetter, rec)).filter(Boolean));
      });
      document.querySelectorAll('td[data-field][data-rec-letter]').forEach((td) => {
        const slot = td.querySelector('.sp-cell-actions');
        if (!slot) return;
        const rec = records[td.dataset.recLetter];
        const fieldList = byPlace.get(td.dataset.field) || [];
        slot.replaceChildren(...(rec && fieldList.length ? fieldList.map((a) => buildActionLink(a, td.dataset.recLetter, rec)).filter(Boolean) : []));
      });
    }

    function renderShortcutsPopover(list) {
      const groupEl = $('sp-shortcuts-lookup-group');
      const shortcutsListEl = $('sp-shortcuts-lookup-list');
      if (!groupEl || !shortcutsListEl) return;
      const bound = list.filter((a) => a.keyA || a.keyB);
      groupEl.hidden = bound.length === 0;
      shortcutsListEl.replaceChildren(
        ...bound.map((a) => {
          const keys = [];
          if (a.keyA) {
            const k = a.keyA.toUpperCase();
            keys.push(el('kbd', { class: 'sp-kbd sp-lookup-kbd sp-lookup-kbd-a', title: `Record A: ${k}`, 'aria-label': `Record A: ${k}` }, k));
          }
          if (a.keyB) {
            const k = a.keyB.toUpperCase();
            keys.push(el('kbd', { class: 'sp-kbd sp-lookup-kbd sp-lookup-kbd-b', title: `Record B: ${k}`, 'aria-label': `Record B: ${k}` }, k));
          }
          return el('li', null,
            el('span', { class: 'sp-shortcut-label', title: a.label }, a.label),
            el('span', { class: 'sp-shortcut-keys' }, keys)
          );
        })
      );
    }

    const serializeActionsParam = (list) => (isDefaultActionList(list) ? null : JSON.stringify(list.map(serializeAction)));
    const persistAndRender = () => {
      SameplaceState.setParams({ actions: serializeActionsParam(actions) });
      renderSettingsList();
      renderRecordActions();
      renderShortcutsPopover(actions);
    };

    function restoreListFocus({ actionIdx = null, place = null, subIdx = 0, preferredRole = 'del' }) {
      if (!listEl) return;
      let row = actionIdx !== null ? listEl.querySelector(`.sp-lookup-item[data-action-idx="${actionIdx}"]`) : null;
      if (!row && place) {
        const rows = listEl.querySelectorAll(`.sp-lookup-group[data-lookup-place="${place}"] .sp-lookup-item`);
        if (rows.length) row = rows[Math.max(0, Math.min(rows.length - 1, subIdx))];
      }
      row = row || listEl.querySelector('.sp-lookup-item');
      if (!row) return (presetSel || resetBtn)?.focus({ preventScroll: true });

      const orders = {
        keys: ['keys', 'place', 'up', 'down', 'del'],
        place: ['place', 'up', 'down', 'del'],
        up: ['up', 'down', 'place', 'del'],
        down: ['down', 'up', 'place', 'del'],
        del: ['del', 'up', 'down', 'place'],
      };
      for (const role of orders[preferredRole] || orders.up) {
        const target = row.querySelector(`[data-btn-role="${role}"]:not(:disabled)`);
        if (target) return target.focus({ preventScroll: true });
      }
    }

    function commitActionList(candidate, focusTarget) {
      const serialized = serializeActionsParam(candidate);
      if (serialized && serialized.length > MAX_ACTIONS_PARAM_LEN) {
        showError(`Lookup buttons exceed URL limit (${MAX_ACTIONS_PARAM_LEN} characters).`);
        return false;
      }
      actions = candidate;
      editingKeysIdx = null;
      showError('');
      persistAndRender();
      restoreListFocus(focusTarget);
      return true;
    }

    const getVisibleGroups = () => {
      const byPlace = groupByPlace(true);
      return LOOKUP_PLACEMENTS.map((p) => ({ ...p, indices: byPlace.get(p.id) || [] })).filter((g) => g.indices.length > 0);
    };

    function moveAction(idx, dir) {
      const visible = getVisibleGroups();
      const pIdx = visible.findIndex((g) => g.indices.includes(idx));
      if (pIdx < 0) return;
      const group = visible[pIdx];
      const subIdx = group.indices.indexOf(idx);
      const role = dir < 0 ? 'up' : 'down';
      const targetSub = subIdx + dir;

      if (targetSub >= 0 && targetSub < group.indices.length) {
        const otherIdx = group.indices[targetSub];
        const candidate = actions.slice();
        [candidate[idx], candidate[otherIdx]] = [candidate[otherIdx], candidate[idx]];
        return commitActionList(candidate, { actionIdx: otherIdx, preferredRole: role });
      }
      const adj = visible[pIdx + dir];
      if (!adj) return;
      const anchor = dir < 0 ? adj.indices[adj.indices.length - 1] : adj.indices[0];
      const insertPos = anchor - (idx < anchor ? 1 : 0) + (dir < 0 ? 1 : 0);
      const candidate = actions.filter((_, i) => i !== idx);
      candidate.splice(insertPos, 0, { ...actions[idx], place: adj.id });
      commitActionList(candidate, { actionIdx: insertPos, preferredRole: role });
    }

    function renderSettingsList() {
      if (!listEl) return;
      if (resetBtn) resetBtn.disabled = isDefaultActionList(actions);
      if (!actions.length) {
        return listEl.replaceChildren(el('p', { class: 'sp-lookup-empty' }, 'No lookup buttons configured. Pick a preset or enter a custom URL below.'));
      }

      const visible = getVisibleGroups();
      listEl.replaceChildren(...visible.map(({ id: placeId, label: placeLabel, indices: groupIndices }, pIdx) => {
        const prevGroup = visible[pIdx - 1] || null;
        const nextGroup = visible[pIdx + 1] || null;
        return el('div', { class: 'sp-lookup-group', dataset: { lookupPlace: placeId } },
          el('h4', { class: 'sp-lookup-group-head' }, placeLabel),
          el('ul', { class: 'sp-lookup-group-items', 'aria-label': `${placeLabel} lookup buttons` },
            groupIndices.map((idx, subIdx) => {
              const action = actions[idx];
              const currentPlace = action.place || 'record';
              const upDisabled = pIdx === 0 && subIdx === 0;
              const upCross = subIdx === 0 && prevGroup;
              const downDisabled = pIdx === visible.length - 1 && subIdx === groupIndices.length - 1;
              const downCross = subIdx === groupIndices.length - 1 && nextGroup;

              const placeSelect = el('select', {
                class: 'sp-select sp-lookup-item-place', dataset: { btnRole: 'place' },
                'aria-label': `Placement for ${action.label}`, title: `Move ${action.label} to another column`,
                onchange: (e) => {
                  const nextPlace = e.target.value;
                  if (!VALID_LOOKUP_PLACEMENTS.has(nextPlace) || nextPlace === currentPlace) return;
                  const candidate = actions.filter((_, i) => i !== idx);
                  candidate.push({ ...action, place: nextPlace });
                  if (!commitActionList(candidate, { actionIdx: candidate.length - 1, preferredRole: 'place' })) {
                    e.target.value = currentPlace;
                  }
                },
              }, LOOKUP_PLACEMENTS.map((p) => el('option', { value: p.id, selected: p.id === currentPlace }, p.label)));

              let keysControl;
              if (editingKeysIdx === idx) {
                const inA = el('input', {
                  type: 'text', class: 'sp-input sp-lookup-key-inline', maxlength: '1', placeholder: 'A',
                  value: action.keyA || '', autocomplete: 'off', dataset: { keyEdit: 'A' },
                  'aria-label': `Key A for ${action.label}`,
                });
                const inB = el('input', {
                  type: 'text', class: 'sp-input sp-lookup-key-inline', maxlength: '1', placeholder: 'B',
                  value: action.keyB || '', autocomplete: 'off', dataset: { keyEdit: 'B' },
                  'aria-label': `Key B for ${action.label}`,
                });
                const saveInlineKeys = () => {
                  const check = validateShortcutKeys(inA.value, inB.value, actions, idx);
                  if (!check.ok) {
                    const bad = check.side === 'B' ? inB : inA;
                    showError(check.error, bad);
                    bad.focus();
                    return;
                  }
                  const updated = { ...action };
                  if (check.keyA) updated.keyA = check.keyA; else delete updated.keyA;
                  if (check.keyB) updated.keyB = check.keyB; else delete updated.keyB;
                  const candidate = actions.slice();
                  candidate[idx] = updated;
                  commitActionList(candidate, { actionIdx: idx, preferredRole: 'keys' });
                };
                const onInlineKey = (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    saveInlineKeys();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    editingKeysIdx = null;
                    showError('');
                    renderSettingsList();
                    restoreListFocus({ actionIdx: idx, preferredRole: 'keys' });
                  }
                };
                [inA, inB].forEach((inp) => {
                  inp.addEventListener('keydown', onInlineKey);
                  inp.addEventListener('focus', () => inp.select());
                });
                keysControl = el('div', { class: 'sp-lookup-keys-editor' },
                  inA, inB,
                  el('button', {
                    type: 'button', class: 'sp-mini-btn sp-mini-btn-primary',
                    title: 'Save shortcut keys', 'aria-label': `Save shortcut keys for ${action.label}`,
                    onclick: saveInlineKeys,
                  }, '✓')
                );
              } else {
                const badges = [];
                if (action.keyA) badges.push(el('kbd', { class: 'sp-kbd sp-lookup-kbd sp-lookup-kbd-a', title: `Record A shortcut: ${action.keyA.toUpperCase()}` }, action.keyA.toUpperCase()));
                if (action.keyB) badges.push(el('kbd', { class: 'sp-kbd sp-lookup-kbd sp-lookup-kbd-b', title: `Record B shortcut: ${action.keyB.toUpperCase()}` }, action.keyB.toUpperCase()));
                const keySummary = [action.keyA && `A:${action.keyA.toUpperCase()}`, action.keyB && `B:${action.keyB.toUpperCase()}`].filter(Boolean).join(', ');
                keysControl = el('button', {
                  type: 'button',
                  class: `sp-lookup-keys-btn${badges.length ? '' : ' is-empty'}`,
                  dataset: { btnRole: 'keys' },
                  title: keySummary ? `Edit shortcut keys (${keySummary})` : 'Assign shortcut keys (A / B)',
                  'aria-label': keySummary ? `Edit shortcut keys for ${action.label} (${keySummary})` : `Assign shortcut keys for ${action.label}`,
                  onclick: () => {
                    editingKeysIdx = idx;
                    showError('');
                    renderSettingsList();
                    listEl.querySelector(`.sp-lookup-item[data-action-idx="${idx}"] input[data-key-edit="A"]`)?.focus({ preventScroll: true });
                  },
                }, badges.length ? badges : 'Keys');
              }

              return el('li', { class: 'sp-lookup-item', dataset: { actionIdx: String(idx) } },
                el('span', { class: 'sp-lookup-item-icon' }, createActionGraphic(action)),
                el('div', { class: 'sp-lookup-item-info' }, el('span', { class: 'sp-lookup-item-label', title: action.url }, action.label)),
                el('div', { class: 'sp-lookup-item-controls' },
                  keysControl,
                  placeSelect,
                  el('button', {
                    type: 'button', class: 'sp-mini-btn', dataset: { btnRole: 'up' }, disabled: upDisabled,
                    title: upCross ? `Move up to ${prevGroup.label}` : 'Move up',
                    'aria-label': upCross ? `Move ${action.label} up to ${prevGroup.label}` : `Move ${action.label} up`,
                    onclick: () => !upDisabled && moveAction(idx, -1),
                  }, '↑'),
                  el('button', {
                    type: 'button', class: 'sp-mini-btn', dataset: { btnRole: 'down' }, disabled: downDisabled,
                    title: downCross ? `Move down to ${nextGroup.label}` : 'Move down',
                    'aria-label': downCross ? `Move ${action.label} down to ${nextGroup.label}` : `Move ${action.label} down`,
                    onclick: () => !downDisabled && moveAction(idx, 1),
                  }, '↓'),
                  el('button', {
                    type: 'button', class: 'sp-mini-btn', dataset: { btnRole: 'del' },
                    title: 'Remove', 'aria-label': `Remove ${action.label}`,
                    onclick: () => {
                      actions.splice(idx, 1);
                      editingKeysIdx = null;
                      showError('');
                      persistAndRender();
                      restoreListFocus({ place: placeId, subIdx, preferredRole: 'del' });
                    },
                  }, '×')
                )
              );
            })
          )
        );
      }));
    }

    const presetLookup = new Map();
    if (presetSel) {
      presetSel.replaceChildren(
        el('option', { value: '' }, 'Choose a preset or enter custom…'),
        ...LOOKUP_PRESET_GROUPS.map(({ group, items }, gi) =>
          el('optgroup', { label: group }, items.map((item, ii) => {
            const id = `${gi}:${ii}`;
            presetLookup.set(id, item);
            return el('option', { value: id }, item.label);
          }))
        ),
        el('option', { value: '__custom__' }, 'Custom URL…')
      );

      presetSel.addEventListener('change', () => {
        showError('');
        closePicker(false);
        const val = presetSel.value;
        if (!val) return;
        const preset = val === '__custom__' ? null : presetLookup.get(val);
        if (val !== '__custom__' && !preset) return;
        if (labelInput) {
          labelInput.value = preset ? preset.label : '';
          if (!preset) labelInput.focus();
        }
        selectedIcon = preset ? preset.icon : 'link';
        selectedGlyph = '';
        syncIconPreview();
        if (urlInput) urlInput.value = preset ? preset.url : '';
      });
    }

    form?.querySelectorAll('[data-insert-token]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const token = chip.dataset.insertToken;
        if (!token || !urlInput) return;
        const val = urlInput.value;
        const start = typeof urlInput.selectionStart === 'number' ? urlInput.selectionStart : val.length;
        const end = typeof urlInput.selectionEnd === 'number' ? urlInput.selectionEnd : val.length;
        const before = val.slice(0, start);
        const after = val.slice(end);
        const needsLead = Boolean(before.slice(-1)) && /[}a-z0-9]/i.test(before.slice(-1));
        const needsTrail = Boolean(after.slice(0, 1)) && /[{a-z0-9]/i.test(after.slice(0, 1));
        urlInput.value = before + (needsLead ? ' ' : '') + token + (needsTrail ? ' ' : '') + after;
        const caret = start + (needsLead ? 1 : 0) + token.length;
        urlInput.focus({ preventScroll: true });
        urlInput.setSelectionRange(caret, caret);
        showError('');
      });
    });

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      showError('');
      if (actions.length >= MAX_LOOKUP_ACTIONS) return showError(`Maximum of ${MAX_LOOKUP_ACTIONS} lookup buttons reached.`);
      const label = (labelInput?.value || '').trim();
      const url = (urlInput?.value || '').trim();
      if (!label) {
        showError('Enter a button label.', labelInput);
        return labelInput?.focus();
      }
      const urlCheck = validateLookupUrl(url);
      if (!urlCheck.ok) {
        showError(urlCheck.error, urlInput);
        return urlInput?.focus();
      }
      const keyCheck = validateShortcutKeys(keyAInput?.value, keyBInput?.value, actions);
      if (!keyCheck.ok) {
        const badKey = keyCheck.side === 'B' ? keyBInput : keyAInput;
        showError(keyCheck.error, badKey);
        return badKey?.focus();
      }
      const entry = sanitizeAction({
        label, icon: selectedIcon, glyph: selectedGlyph,
        place: placeSel?.value || 'record',
        keyA: keyCheck.keyA, keyB: keyCheck.keyB,
        url: urlCheck.url,
      });
      if (!entry) return showError('Invalid lookup button configuration.', urlInput);
      const nextSerialized = serializeActionsParam([...actions, entry]);
      if (nextSerialized && nextSerialized.length > MAX_ACTIONS_PARAM_LEN) {
        return showError(`Lookup buttons exceed URL limit (${MAX_ACTIONS_PARAM_LEN} characters).`, urlInput);
      }
      actions.push(entry);
      editingKeysIdx = null;
      persistAndRender();
      closePicker(false);
      if (presetSel) presetSel.value = '';
      if (labelInput) labelInput.value = '';
      if (urlInput) urlInput.value = '';
      if (keyAInput) keyAInput.value = '';
      if (keyBInput) keyBInput.value = '';
      if (placeSel) placeSel.value = 'record';
      selectedIcon = 'link';
      selectedGlyph = '';
      if (emojiInput) {
        emojiInput.value = '';
        renderEmojiGrid('');
      }
      syncIconPreview();
    });

    resetBtn?.addEventListener('click', () => {
      actions = [];
      editingKeysIdx = null;
      showError('');
      persistAndRender();
      presetSel?.focus({ preventScroll: true });
    });

    renderSettingsList();
    renderRecordActions();
    renderShortcutsPopover(actions);
    if (listEl && SameplaceState.getParam('actions') !== null) {
      SameplaceState.setParams({ actions: serializeActionsParam(actions) });
    }
  }

  /* ---------- Kappa Colors, Workspace Split & Movable/Resizable Float ---------- */
  function initKappaColors() {
    document.querySelectorAll('.sp-kappa[data-kappa]').forEach((node) => {
      const k = parseFloat(node.dataset.kappa);
      if (!Number.isNaN(k)) node.classList.add(k >= 0.8 ? 'kappa-excellent' : k >= 0.6 ? 'kappa-high' : k >= 0.4 ? 'kappa-medium' : 'kappa-low');
    });
  }

  function initWorkspaceLayout() {
    const workspace = document.getElementById('sp-workspace');
    if (!workspace) return;
    const panel = workspace.querySelector('.sp-panel');
    const splitter = document.getElementById('sp-splitter');
    const buttons = Array.from(document.querySelectorAll('[data-layout-mode]'));
    const floatBtn = document.querySelector('[data-float-toggle]');
    const FLOAT_MARGIN = 8;
    const MIN_FLOAT_HEIGHT = 210;

    const minFloatWidth = (layout) => (layout === 'horizontal' ? 420 : 320);
    const isDesktopFloat = () => workspace.dataset.floating === 'true' && window.innerWidth > 860;
    const getPanelRelRect = () => {
      const ws = workspace.getBoundingClientRect();
      const pr = panel.getBoundingClientRect();
      return { left: pr.left - ws.left, top: pr.top - ws.top, width: pr.width, height: pr.height };
    };
    const parseRectParam = (raw) => {
      if (!raw || !/^\d{1,5},\d{1,5},\d{1,5},\d{1,5}$/.test(raw)) return null;
      const [left, top, width, height] = raw.split(',').map((v) => parseInt(v, 10));
      return { left, top, width, height };
    };
    const formatRectParam = (rect) =>
      rect ? [rect.left, rect.top, rect.width, rect.height].map((v) => Math.max(0, Math.min(99999, Math.round(v)))).join(',') : null;

    function clearPanelFloatStyles() {
      delete workspace.dataset.floatCustom;
      if (panel) ['left', 'top', 'width', 'height'].forEach((p) => panel.style.removeProperty(p));
    }

    function clampFloatRect(rect, layout) {
      const wsW = workspace.clientWidth;
      const wsH = workspace.clientHeight;
      if (wsW <= 0 || wsH <= 0) return rect;
      const maxW = Math.max(200, wsW - FLOAT_MARGIN * 2);
      const maxH = Math.max(160, wsH - FLOAT_MARGIN * 2);
      const width = Math.round(Math.max(Math.min(minFloatWidth(layout), maxW), Math.min(maxW, rect.width)));
      const height = Math.round(Math.max(Math.min(MIN_FLOAT_HEIGHT, maxH), Math.min(maxH, rect.height)));
      const left = Math.round(Math.max(FLOAT_MARGIN, Math.min(Math.max(FLOAT_MARGIN, wsW - FLOAT_MARGIN - width), rect.left)));
      const top = Math.round(Math.max(FLOAT_MARGIN, Math.min(Math.max(FLOAT_MARGIN, wsH - FLOAT_MARGIN - height), rect.top)));
      return { left, top, width, height };
    }

    function applyFloatRect(rect, layout) {
      if (!panel || window.innerWidth <= 860) return null;
      const c = clampFloatRect(rect, layout);
      workspace.dataset.floatCustom = 'true';
      Object.assign(panel.style, { left: `${c.left}px`, top: `${c.top}px`, width: `${c.width}px`, height: `${c.height}px` });
      return c;
    }

    function applyWorkspaceState(nextMode, nextFloating, userTriggered, allowUrlState) {
      const clean = VALID_LAYOUTS.includes(nextMode) ? nextMode : 'horizontal';
      const floating = Boolean(nextFloating);
      const changed = workspace.dataset.layout !== clean || (workspace.dataset.floating === 'true') !== floating;

      workspace.dataset.layout = clean;
      if (floating) workspace.dataset.floating = 'true';
      else delete workspace.dataset.floating;

      let urlSplit = null;
      let urlRect = null;
      if (floating) {
        delete workspace.dataset.customSplit;
        workspace.style.removeProperty('--sp-split-size');
        const rawRect = allowUrlState ? SameplaceState.getParam('rect') : null;
        const parsed = parseRectParam(rawRect);
        if (parsed && window.innerWidth > 860) urlRect = formatRectParam(applyFloatRect(parsed, clean));
        else {
          clearPanelFloatStyles();
          if (parsed) urlRect = rawRect;
        }
      } else {
        clearPanelFloatStyles();
        const rawSplit = allowUrlState ? parseFloat(SameplaceState.getParam('split')) : NaN;
        const saved = !Number.isNaN(rawSplit) && rawSplit >= 20 && rawSplit <= 82 ? rawSplit : null;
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
          const splitVal = saved ?? DEFAULT_VERTICAL_SPLIT;
          workspace.style.setProperty('--sp-split-size', `${splitVal}%`);
          urlSplit = Math.abs(splitVal - DEFAULT_VERTICAL_SPLIT) < 0.5 ? null : Math.round(splitVal);
        }
      }

      buttons.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.layoutMode === clean)));
      if (floatBtn) {
        floatBtn.setAttribute('aria-pressed', String(floating));
        floatBtn.title = floating ? 'Dock comparison panel' : 'Float comparison panel over fullscreen map';
      }
      SameplaceState.setParams({ view: clean === 'horizontal' ? null : clean, float: floating ? '1' : null, split: urlSplit, rect: urlRect });
      requestAnimationFrame(() => {
        window.SameplaceMap?.resize();
        if (userTriggered && changed) window.SameplaceMap?.recenter(false);
      });
    }

    const urlView = SameplaceState.getParam('view');
    applyWorkspaceState(VALID_LAYOUTS.includes(urlView) ? urlView : 'horizontal', SameplaceState.getParam('float') === '1', false, true);

    buttons.forEach((btn) => btn.addEventListener('click', () => {
      if (btn.dataset.layoutMode !== workspace.dataset.layout) {
        applyWorkspaceState(btn.dataset.layoutMode, workspace.dataset.floating === 'true', true, false);
      }
    }));

    floatBtn?.addEventListener('click', () =>
      applyWorkspaceState(workspace.dataset.layout || 'horizontal', workspace.dataset.floating !== 'true', true, false)
    );

    window.addEventListener('resize', () => {
      if (workspace.dataset.floating !== 'true') return;
      if (window.innerWidth <= 860) return clearPanelFloatStyles();
      if (workspace.dataset.floatCustom === 'true' && panel) {
        const clamped = applyFloatRect(getPanelRelRect(), workspace.dataset.layout || 'horizontal');
        if (clamped) SameplaceState.setParams({ rect: formatRectParam(clamped) });
      }
    });

    const narrowMq = window.matchMedia('(max-width: 860px)');
    narrowMq.addEventListener?.('change', () => {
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
    });

    if (panel) {
      const isInteractive = (t) => Boolean(t.closest('button, a, input, select, textarea, label'));

      // Floating drag-to-move via .sp-meta-bar (Label & Review) and .sp-review-strip (Review top bar)
      document.querySelectorAll('.sp-meta-bar, .sp-review-strip').forEach((dragBar) => {
        bindPointerDrag(dragBar, {
          canStart: (e) => isDesktopFloat() && !isInteractive(e.target),
          onStart: (e) => {
            workspace.classList.add('is-floating-dragging');
            const rect = getPanelRelRect();
            return { startX: e.clientX, startY: e.clientY, startRect: rect, latestRect: rect };
          },
          onMove: (e, s, moved) => {
            const dx = e.clientX - s.startX;
            const dy = e.clientY - s.startY;
            if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return false;
            s.latestRect = applyFloatRect({ ...s.startRect, left: s.startRect.left + dx, top: s.startRect.top + dy }, workspace.dataset.layout || 'horizontal');
          },
          onEnd: (_e, s, moved) => {
            workspace.classList.remove('is-floating-dragging');
            if (moved && s.latestRect) SameplaceState.setParams({ rect: formatRectParam(s.latestRect) });
          },
        });
        dragBar.addEventListener('dblclick', (e) => {
          if (!isDesktopFloat() || isInteractive(e.target)) return;
          clearPanelFloatStyles();
          SameplaceState.setParams({ rect: null });
          requestAnimationFrame(() => window.SameplaceMap?.recenter(false));
        });
      });

      // Floating 8-way pointer-capture resizing
      panel.querySelectorAll('[data-resize-dir]').forEach((handle) => {
        const dir = handle.dataset.resizeDir || '';
        bindPointerDrag(handle, {
          stopPropagation: true,
          canStart: isDesktopFloat,
          onStart: (e) => {
            const rect = getPanelRelRect();
            return { startX: e.clientX, startY: e.clientY, startRect: rect, latestRect: rect };
          },
          onMove: (e, s) => {
            const dx = e.clientX - s.startX;
            const dy = e.clientY - s.startY;
            const layout = workspace.dataset.layout || 'horizontal';
            const wsW = workspace.clientWidth;
            const wsH = workspace.clientHeight;
            const minW = Math.min(minFloatWidth(layout), Math.max(200, wsW - FLOAT_MARGIN * 2));
            const minH = Math.min(MIN_FLOAT_HEIGHT, Math.max(160, wsH - FLOAT_MARGIN * 2));
            let { left, top, width, height } = s.startRect;
            const rightEdge = left + width;
            const bottomEdge = top + height;

            if (dir.includes('e')) width = Math.max(minW, Math.min(wsW - FLOAT_MARGIN - left, width + dx));
            if (dir.includes('w')) {
              left = Math.max(FLOAT_MARGIN, Math.min(rightEdge - minW, left + dx));
              width = rightEdge - left;
            }
            if (dir.includes('s')) height = Math.max(minH, Math.min(wsH - FLOAT_MARGIN - top, height + dy));
            if (dir.includes('n')) {
              top = Math.max(FLOAT_MARGIN, Math.min(bottomEdge - minH, top + dy));
              height = bottomEdge - top;
            }
            s.latestRect = applyFloatRect({ left, top, width, height }, layout);
          },
          onEnd: (_e, s, moved) => moved && s.latestRect && SameplaceState.setParams({ rect: formatRectParam(s.latestRect) }),
        });
      });
    }

    if (splitter) {
      bindPointerDrag(splitter, {
        onStart: () => {
          splitter.classList.add('is-dragging');
          return {};
        },
        onMove: (e) => {
          const rect = workspace.getBoundingClientRect();
          const isVertical = workspace.dataset.layout === 'vertical' && workspace.dataset.floating !== 'true' && window.innerWidth > 860;
          const ratio = isVertical ? ((e.clientX - rect.left) / rect.width) * 100 : ((e.clientY - rect.top) / rect.height) * 100;
          const clamped = Math.max(20, Math.min(82, ratio));
          if (!isVertical) workspace.dataset.customSplit = 'true';
          workspace.style.setProperty('--sp-split-size', `${clamped.toFixed(1)}%`);
          window.SameplaceMap?.resize();
        },
        onEnd: (_e, _s, moved) => {
          splitter.classList.remove('is-dragging');
          if (!moved) return;
          const layout = workspace.dataset.layout || 'horizontal';
          const isTransient = workspace.dataset.floating === 'true' || (layout === 'vertical' && window.innerWidth <= 860);
          const cur = parseFloat(workspace.style.getPropertyValue('--sp-split-size'));
          if (!isTransient && !Number.isNaN(cur)) {
            SameplaceState.setParams({ split: layout === 'vertical' && Math.abs(cur - DEFAULT_VERTICAL_SPLIT) < 0.5 ? null : Math.round(cur) });
          }
          window.SameplaceMap?.resize();
        },
      });

      splitter.addEventListener('dblclick', () => {
        const layout = workspace.dataset.layout || 'horizontal';
        const isTransient = workspace.dataset.floating === 'true' || (layout === 'vertical' && window.innerWidth <= 860);
        if (isTransient || layout === 'horizontal') {
          delete workspace.dataset.customSplit;
          workspace.style.removeProperty('--sp-split-size');
        } else {
          workspace.style.setProperty('--sp-split-size', `${DEFAULT_VERTICAL_SPLIT}%`);
        }
        if (!isTransient) SameplaceState.setParams({ split: null });
        requestAnimationFrame(() => window.SameplaceMap?.resize());
      });
    }
  }

  function initPinHoverSync() {
    document.querySelectorAll('[data-pin-hover]').forEach((node) => {
      node.addEventListener('mouseenter', () => window.SameplaceMap?.highlightPin(node.dataset.pinHover));
      node.addEventListener('mouseleave', () => window.SameplaceMap?.highlightPin(null));
    });
  }

  window.SameplaceUI = {
    hasOpenPopover: () => Boolean(getOpenPopover()),
    toggleShortcuts() {
      const pop = document.getElementById('places-shortcuts-popover');
      if (!pop) return;
      if (Object.hasOwn(HTMLElement.prototype, 'popover') && typeof pop.togglePopover === 'function') {
        pop.togglePopover();
      } else {
        popoverToggleHandlers.get(pop.id)?.();
      }
    },
    openGuide: () => window.open(document.querySelector('[data-guide-link]')?.href || DEFAULT_GUIDE_URL, '_blank', 'noopener,noreferrer'),
    toggleSatellite: () => window.SameplaceMap?.toggleSatellite(),
    recenterMap: (animate = true) => window.SameplaceMap?.recenter(animate),
    hasLookupShortcut(rawKey) {
      const k = String(rawKey || '').toLowerCase();
      return SHORTCUT_KEY_RE.test(k) && !RESERVED_SHORTCUT_KEYS.has(k) && configuredShortcutKeys.has(k);
    },
    handleLookupShortcut(rawKey) {
      const k = String(rawKey || '').toLowerCase();
      if (!this.hasLookupShortcut(k)) return false;
      const layout = document.getElementById('sp-workspace')?.dataset.layout || 'horizontal';
      const viewClass = layout === 'horizontal' ? 'sp-view-horizontal' : 'sp-view-vertical';
      const link = document.querySelector(`.${viewClass} a.sp-icon-link[data-shortcut-key="${k}"]`);
      if (link?.href) window.open(link.href, '_blank', 'noopener,noreferrer');
      return true;
    },
    focusNotes: () => document.getElementById('label-notes')?.focus(),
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
    notes?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        notes.blur();
      }
    });
  });
})();
