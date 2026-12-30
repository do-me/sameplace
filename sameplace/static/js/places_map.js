/* ==========================================================================
   sameplace — MapLibre GL JS v6 (ESM) Vector Map Controller for Places
   - Default: Official OSM Shortbread Vector Tiles (with OpenFreeMap fallback)
   - Unlimited zoom (0..24), top-right layer switcher, bottom-left Map/Satellite
   - URL-persisted custom map styles managed in Settings -> Map & display
   ========================================================================== */

const MAPLIBRE_ESM_URL = 'https://unpkg.com/maplibre-gl@6.23.1/dist/maplibre-gl.mjs';
const DEFAULT_THEMATIC_ID = 'osm-vector';
const DEFAULT_SATELLITE_ID = 'esri-hybrid';
const MAX_CUSTOM_STYLES = 10;
const MAX_STYLES_PARAM_LEN = 4096;
const STYLE_ID_RE = /^[a-z0-9-]{1,64}$/;
const ESRI_BASE = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const ESRI_ATTR = '&copy; Esri, Maxar, Earthstar Geographics';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

function dom(tag, props, ...kids) {
  const n = document.createElement(tag);
  if (props) Object.entries(props).forEach(([k, v]) => (k === 'class' ? (n.className = v) : k === 'dataset' ? Object.assign(n.dataset, v) : k.startsWith('on') ? n.addEventListener(k.slice(2), v) : k === 'selected' ? (n.selected = Boolean(v)) : n.setAttribute(k, String(v))));
  kids.flat().forEach((c) => c != null && n.append(c));
  return n;
}

function rasterStyle(specs) {
  const sources = {};
  const layers = [];
  specs.forEach(([id, tileUrl, maxzoom, attribution, opacity]) => {
    const src = { type: 'raster', tiles: [tileUrl], tileSize: 256, maxzoom };
    if (attribution) src.attribution = attribution;
    sources[id] = src;
    const layer = { id: id.replace(/_/g, '-'), type: 'raster', source: id };
    if (opacity !== undefined) layer.paint = { 'raster-opacity': opacity };
    layers.push(layer);
  });
  return { version: 8, sources, layers };
}

const ESRI_SAT_TILE = `${ESRI_BASE}/World_Imagery/MapServer/tile/{z}/{y}/{x}`;
const ESRI_SATELLITE_STYLE = rasterStyle([['esri_imagery', ESRI_SAT_TILE, 18, ESRI_ATTR]]);
const ESRI_HYBRID_STYLE = rasterStyle([
  ['esri_imagery', ESRI_SAT_TILE, 18, ESRI_ATTR],
  ['esri_roads', `${ESRI_BASE}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, 18, null, 0.85],
  ['esri_labels', `${ESRI_BASE}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, 18],
]);
const OSM_RASTER_STYLE = rasterStyle([['osm_raster', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', 19, OSM_ATTR]]);

const BASEMAPS = [
  { id: 'osm-vector', name: 'OSM Vector', group: 'Vector', kind: 'street', style: 'https://vector.openstreetmap.org/styles/shortbread/colorful.json' },
  { id: 'openfreemap-liberty', name: 'OpenFreeMap Liberty', group: 'Vector', kind: 'street', style: 'https://tiles.openfreemap.org/styles/liberty' },
  { id: 'openfreemap-bright', name: 'OpenFreeMap Bright', group: 'Vector', kind: 'street', style: 'https://tiles.openfreemap.org/styles/bright' },
  { id: 'openfreemap-positron', name: 'OpenFreeMap Positron', group: 'Vector', kind: 'street', style: 'https://tiles.openfreemap.org/styles/positron' },
  { id: 'versatiles-colorful', name: 'VersaTiles Colorful', group: 'Vector', kind: 'street', style: 'https://tiles.versatiles.org/assets/styles/colorful/style.json' },
  { id: 'carto-voyager', name: 'CARTO Voyager', group: 'Vector', kind: 'street', style: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json' },
  { id: 'esri-satellite', name: 'Esri Satellite', group: 'Imagery & Raster', kind: 'satellite', style: ESRI_SATELLITE_STYLE },
  { id: 'esri-hybrid', name: 'Satellite + Labels', group: 'Imagery & Raster', kind: 'satellite', style: ESRI_HYBRID_STYLE },
  { id: 'osm-raster', name: 'OSM Standard (Raster)', group: 'Imagery & Raster', kind: 'street', style: OSM_RASTER_STYLE },
  { id: 'arcgis-3d-terrain', name: 'Satellite + 3D Terrain', group: 'Imagery & Raster', kind: 'satellite', style: 'https://gist.githubusercontent.com/do-me/c67c3e101d9ade662c4986bb03e1f309/raw/661a6000de28d034384618ddd407479f91836703/style.json' },
];
const BUILTIN_IDS = new Set([...BASEMAPS.map((b) => b.id), 'custom-url']);

function latLonToTile(lat, lon, zoom) {
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { z: zoom, x: Math.max(0, Math.min(n - 1, x)), y: Math.max(0, Math.min(n - 1, y)) };
}

function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getCssColor(varName, fallback) {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(varName).trim() || fallback;
  } catch {
    return fallback;
  }
}

function isSafeStyleUrl(raw) {
  if (!raw || raw.length > 500 || /[\s\u0000-\u001f\u007f]/.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function getUrlParam(name) {
  return window.SameplaceState ? window.SameplaceState.getParam(name) : new URLSearchParams(window.location.search).get(name);
}

function makeCustomEntry(raw, usedIds) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  const name = String(raw.name || '').trim().slice(0, 40);
  const kind = raw.kind === 'satellite' ? 'satellite' : raw.kind === 'street' ? 'street' : null;
  const url = String(raw.url || '').trim();
  if (!id || !STYLE_ID_RE.test(id) || BUILTIN_IDS.has(id) || usedIds.has(id)) return null;
  if (!name || !kind || !isSafeStyleUrl(url)) return null;
  usedIds.add(id);
  return { id, name, kind, group: kind === 'satellite' ? 'Imagery & Raster' : 'Vector', style: url, url, custom: true };
}

function loadUrlCustomStyles() {
  const raw = getUrlParam('styles');
  if (!raw || raw.length > MAX_STYLES_PARAM_LEN) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const usedIds = new Set();
    return parsed.map((item) => makeCustomEntry(item, usedIds)).filter(Boolean).slice(0, MAX_CUSTOM_STYLES);
  } catch {
    return [];
  }
}

function serializeCustomStyles(list) {
  if (!list.length) return null;
  return JSON.stringify(list.map(({ id, name, kind, url }) => ({ id, name, kind, url })));
}

function nextCustomStyleId(list) {
  const used = new Set(list.map((s) => s.id));
  for (let n = 1; n <= MAX_CUSTOM_STYLES + 50; n += 1) {
    const candidate = `custom-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `custom-${Date.now()}`;
}

function buildPinEl(letter, color) {
  const el = document.createElement('div');
  el.className = `sp-ml-pin sp-ml-pin-${letter.toLowerCase()}`;
  el.dataset.pin = letter;
  el.innerHTML = `<span class="sp-ml-pin-body"><svg width="32" height="40" viewBox="0 0 32 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M16 1.25C8.406 1.25 2.25 7.406 2.25 15c0 9.6 12.1 21.45 13.19 22.49a.82.82 0 0 0 1.12 0C17.65 36.45 29.75 24.6 29.75 15 29.75 7.406 23.594 1.25 16 1.25Z" fill="${color}" stroke="#ffffff" stroke-width="2.25"/><text x="16" y="19.5" text-anchor="middle" fill="#ffffff" font-family="Montserrat, Arial, sans-serif" font-size="13" font-weight="700">${escapeHtml(letter)}</text></svg></span>`;
  return el;
}

function buildPopupHtml(letter, color, rec) {
  const title = rec.name ? escapeHtml(rec.name) : 'Unnamed record';
  const meta = [rec.taxonomy ? rec.taxonomy.replace(/_/g, ' ') : '', rec.provider || '']
    .filter(Boolean)
    .map(escapeHtml)
    .join(', ');
  return `<div class="sp-ml-tt-head"><span class="sp-ml-tt-badge" style="background:${color};">${escapeHtml(letter)}</span><span>${title}</span></div>${meta ? `<div class="sp-ml-tt-meta">${meta}</div>` : ''}`;
}

/* Shared basemap state (accessible to Settings even if MapLibre CDN / WebGL2 fails) */
const mapState = {
  customStyles: [],
  defaultThematicId: DEFAULT_THEMATIC_ID,
  defaultSatelliteId: DEFAULT_SATELLITE_ID,
  controller: null,
};

const allBasemaps = () => [...BASEMAPS, ...mapState.customStyles];
const hasBasemap = (id, kind) => allBasemaps().some((b) => b.id === id && (!kind || b.kind === kind));
const validDefaultFromUrl = (param, kind, fallback) => {
  const val = getUrlParam(param);
  return val && hasBasemap(val, kind) ? val : fallback;
};

function populateBasemapSelect(selectEl, kind, selectedId) {
  if (!selectEl) return;
  selectEl.replaceChildren(
    ...allBasemaps().filter((b) => b.kind === kind).map((b) => dom('option', { value: b.id, selected: b.id === selectedId }, b.name))
  );
}

function initBasemapSettings() {
  mapState.customStyles = loadUrlCustomStyles();
  mapState.defaultThematicId = validDefaultFromUrl('thematic', 'street', DEFAULT_THEMATIC_ID);
  mapState.defaultSatelliteId = validDefaultFromUrl('satellite', 'satellite', DEFAULT_SATELLITE_ID);

  const thematicSel = document.getElementById('sp-setting-thematic-basemap');
  const satelliteSel = document.getElementById('sp-setting-satellite-basemap');
  const listEl = document.getElementById('sp-custom-styles-list');
  const form = document.getElementById('sp-custom-style-form');
  const nameInput = document.getElementById('sp-custom-style-name');
  const kindSel = document.getElementById('sp-custom-style-kind');
  const urlInput = document.getElementById('sp-custom-style-url');
  const errorEl = document.getElementById('sp-custom-style-error');

  if (thematicSel && getUrlParam('styles') !== null) {
    window.SameplaceState?.setParams({ styles: serializeCustomStyles(mapState.customStyles) });
  }

  function showError(msg, badInput) {
    nameInput?.removeAttribute('aria-invalid');
    urlInput?.removeAttribute('aria-invalid');
    if (!errorEl) return;
    errorEl.textContent = msg || '';
    errorEl.hidden = !msg;
    if (msg && badInput) badInput.setAttribute('aria-invalid', 'true');
  }

  function syncBasemapSelects() {
    populateBasemapSelect(thematicSel, 'street', mapState.defaultThematicId);
    populateBasemapSelect(satelliteSel, 'satellite', mapState.defaultSatelliteId);
  }

  function renderCustomStylesList() {
    if (!listEl) return;
    listEl.hidden = mapState.customStyles.length === 0;
    listEl.replaceChildren(
      ...mapState.customStyles.map((item, idx) =>
        dom('li', { class: 'sp-lookup-item' },
          dom('div', { class: 'sp-lookup-item-info' }, dom('span', { class: 'sp-lookup-item-label', title: item.url }, item.name)),
          dom('span', { class: 'sp-style-kind-tag' }, item.kind === 'satellite' ? 'Satellite' : 'Thematic'),
          dom('div', { class: 'sp-lookup-item-controls' },
            dom('button', {
              type: 'button', class: 'sp-mini-btn', title: `Remove ${item.name}`, 'aria-label': `Remove ${item.name}`,
              onclick: () => {
                mapState.customStyles = mapState.customStyles.filter((s) => s.id !== item.id);
                if (mapState.defaultThematicId === item.id) mapState.defaultThematicId = DEFAULT_THEMATIC_ID;
                if (mapState.defaultSatelliteId === item.id) mapState.defaultSatelliteId = DEFAULT_SATELLITE_ID;

                const updates = {
                  styles: serializeCustomStyles(mapState.customStyles),
                  thematic: mapState.defaultThematicId === DEFAULT_THEMATIC_ID ? null : mapState.defaultThematicId,
                  satellite: mapState.defaultSatelliteId === DEFAULT_SATELLITE_ID ? null : mapState.defaultSatelliteId,
                };
                if (mapState.controller) {
                  window.SameplaceState?.setParams(updates);
                  mapState.controller.onStylesChanged(item.id, item.kind);
                } else {
                  if (getUrlParam('style') === item.id) updates.style = null;
                  window.SameplaceState?.setParams(updates);
                }

                showError('');
                syncBasemapSelects();
                renderCustomStylesList();
                const remaining = listEl.querySelectorAll('button');
                if (remaining.length) remaining[Math.min(idx, remaining.length - 1)].focus({ preventScroll: true });
                else nameInput?.focus({ preventScroll: true });
              },
            }, '×')
          )
        )
      )
    );
  }

  [
    [thematicSel, 'thematic', 'street', DEFAULT_THEMATIC_ID],
    [satelliteSel, 'satellite', 'satellite', DEFAULT_SATELLITE_ID],
  ].forEach(([selectEl, paramKey, kind, fallbackId]) => {
    selectEl?.addEventListener('change', () => {
      const nextId = selectEl.value;
      if (!hasBasemap(nextId, kind)) return;
      if (kind === 'street') mapState.defaultThematicId = nextId;
      else mapState.defaultSatelliteId = nextId;
      if (mapState.controller) mapState.controller.setDefaultBasemap(kind, nextId);
      else window.SameplaceState?.setParams({ [paramKey]: nextId === fallbackId ? null : nextId });
    });
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    showError('');
    if (mapState.customStyles.length >= MAX_CUSTOM_STYLES) {
      return showError(`Maximum of ${MAX_CUSTOM_STYLES} custom map styles reached.`);
    }
    const name = (nameInput?.value || '').trim().slice(0, 40);
    const kind = kindSel?.value === 'satellite' ? 'satellite' : 'street';
    const url = (urlInput?.value || '').trim();
    if (!name) {
      showError('Enter a map style name.', nameInput);
      return nameInput?.focus();
    }
    if (!isSafeStyleUrl(url)) {
      showError('Enter a valid https:// or http:// style JSON URL.', urlInput);
      return urlInput?.focus();
    }
    const entry = makeCustomEntry({ id: nextCustomStyleId(mapState.customStyles), name, kind, url }, new Set(mapState.customStyles.map((s) => s.id)));
    if (!entry) return showError('Invalid map style configuration.', urlInput);

    const candidate = [...mapState.customStyles, entry];
    const serialized = serializeCustomStyles(candidate);
    if (serialized && serialized.length > MAX_STYLES_PARAM_LEN) {
      return showError(`Custom styles exceed URL limit (${MAX_STYLES_PARAM_LEN} characters).`, urlInput);
    }

    mapState.customStyles = candidate;
    window.SameplaceState?.setParams({ styles: serialized });
    syncBasemapSelects();
    renderCustomStylesList();
    mapState.controller?.onStylesChanged();
    if (nameInput) nameInput.value = '';
    if (urlInput) urlInput.value = '';
    nameInput?.focus({ preventScroll: true });
  });

  syncBasemapSelects();
  renderCustomStylesList();
}

async function initPlacesMap(container) {
  if (!container) return null;
  let cfg;
  try {
    cfg = JSON.parse(container.dataset.mapConfig || '{}');
  } catch {
    return null;
  }
  if (!cfg.a || !cfg.b) return null;

  let maplibregl;
  try {
    maplibregl = await import(MAPLIBRE_ESM_URL);
  } catch (err) {
    console.warn('MapLibre GL failed to load:', err);
    return null;
  }

  const interactive = cfg.interactive !== false;
  const midLat = (cfg.a.lat + cfg.b.lat) / 2;
  const midLon = (cfg.a.lon + cfg.b.lon) / 2;
  const distM = Number(cfg.distance_m || 0);
  const urlStyle = interactive ? getUrlParam('style') : null;

  function resolveStyle(id) {
    const match = allBasemaps().find((b) => b.id === id);
    if (match) return match;
    if (isSafeStyleUrl(id)) return { id: 'custom-url', name: 'Custom Style', kind: 'street', style: id, rawUrl: true };
    return allBasemaps().find((b) => b.id === mapState.defaultThematicId) || BASEMAPS[0];
  }

  function styleParamFor(entry) {
    if (entry.rawUrl) return entry.style;
    return entry.id === mapState.defaultThematicId ? null : entry.id;
  }

  let activeEntry = resolveStyle(interactive ? urlStyle || mapState.defaultThematicId : mapState.defaultThematicId);
  if (interactive) {
    window.SameplaceState?.setParams({
      thematic: mapState.defaultThematicId === DEFAULT_THEMATIC_ID ? null : mapState.defaultThematicId,
      satellite: mapState.defaultSatelliteId === DEFAULT_SATELLITE_ID ? null : mapState.defaultSatelliteId,
      style: styleParamFor(activeEntry),
    });
  }

  let map;
  try {
    map = new maplibregl.Map({
      container,
      style: activeEntry.style,
      center: [midLon, midLat],
      zoom: distM < 25 ? 18 : 16,
      minZoom: 0,
      maxZoom: 24,
      attributionControl: { compact: true },
    });
  } catch (err) {
    console.warn('MapLibre GL failed to initialize:', err);
    return null;
  }

  let syncInteractiveControls = () => {};

  function applyStyle(styleId, persist) {
    const next = resolveStyle(styleId);
    activeEntry = next;
    if (persist && interactive) window.SameplaceState?.setParams({ style: styleParamFor(next) });
    map.setStyle(next.style);
    syncInteractiveControls();
  }

  let fallbackApplied = false;
  map.on('error', (e) => {
    if (!fallbackApplied && activeEntry.id === 'osm-vector' && e?.error && !map.isStyleLoaded()) {
      fallbackApplied = true;
      applyStyle('openfreemap-liberty', false);
    }
  });

  function fitToPair(animate) {
    const ws = document.getElementById('sp-workspace');
    const isDefaultFloating =
      interactive && ws?.dataset.floating === 'true' && ws?.dataset.floatCustom !== 'true' && window.innerWidth > 860;
    const layout = ws?.dataset.layout === 'vertical' ? 'vertical' : 'horizontal';
    const panelRect = isDefaultFloating ? document.querySelector('.sp-panel')?.getBoundingClientRect() : null;

    let rightPad = 68;
    let bottomPad = 72;
    let jumpPad = { top: 0, bottom: 0, left: 0, right: 0 };

    if (isDefaultFloating && panelRect) {
      if (layout === 'vertical') {
        rightPad = Math.max(68, Math.min(Math.round(panelRect.width + 40), Math.round(container.clientWidth * 0.65)));
        jumpPad = { top: 24, bottom: 24, left: 24, right: rightPad };
      } else {
        bottomPad = Math.max(72, Math.min(Math.round(panelRect.height + 44), Math.round(container.clientHeight * 0.62)));
        jumpPad = { top: 24, bottom: bottomPad, left: 24, right: 24 };
      }
    }

    if (distM < 15) {
      map.jumpTo({ center: [midLon, midLat], zoom: 18, pitch: 0, bearing: 0, padding: jumpPad });
      return;
    }
    const bounds = new maplibregl.LngLatBounds(
      [Math.min(cfg.a.lon, cfg.b.lon), Math.min(cfg.a.lat, cfg.b.lat)],
      [Math.max(cfg.a.lon, cfg.b.lon), Math.max(cfg.a.lat, cfg.b.lat)]
    );
    map.fitBounds(bounds, {
      padding: interactive ? { top: 60, bottom: bottomPad, left: 68, right: rightPad } : 34,
      maxZoom: 18.5,
      duration: animate ? 350 : 0,
    });
  }

  function ensureConnectionLayer() {
    if (distM < 5 || map.getSource('sp-pair-line')) return;
    map.addSource('sp-pair-line', {
      type: 'geojson',
      data: {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [[cfg.a.lon, cfg.a.lat], [cfg.b.lon, cfg.b.lat]] },
      },
    });
    map.addLayer({
      id: 'sp-pair-line-layer',
      type: 'line',
      source: 'sp-pair-line',
      paint: {
        'line-color': activeEntry.kind === 'satellite' ? '#ffffff' : '#001A39',
        'line-width': 2,
        'line-opacity': activeEntry.kind === 'satellite' ? 0.9 : 0.65,
        'line-dasharray': [3, 3],
      },
    });
  }

  map.on('style.load', ensureConnectionLayer);
  map.once('load', () => fitToPair(false));

  if (distM >= 40 && cfg.distance_label) {
    const distEl = document.createElement('div');
    distEl.className = 'sp-ml-dist-badge';
    distEl.textContent = cfg.distance_label;
    new maplibregl.Marker({ element: distEl, anchor: 'center' }).setLngLat([midLon, midLat]).addTo(map);
  }

  function addRecordMarker(letter, color, rec, offsetX) {
    const pin = buildPinEl(letter, color);
    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 38,
      className: 'sp-ml-popup',
    }).setHTML(buildPopupHtml(letter, color, rec));
    const marker = new maplibregl.Marker({ element: pin, anchor: 'bottom', offset: [offsetX, 0] })
      .setLngLat([rec.lon, rec.lat])
      .addTo(map);
    pin.addEventListener('mouseenter', () => popup.setLngLat(marker.getLngLat()).addTo(map));
    pin.addEventListener('mouseleave', () => popup.remove());
    return pin;
  }

  const offset = distM < 4 ? 11 : 0;
  const pinA = addRecordMarker('A', getCssColor('--sp-rec-a', '#4051CC'), cfg.a, -offset);
  const pinB = addRecordMarker('B', getCssColor('--sp-rec-b', '#B54F00'), cfg.b, offset);

  if (!interactive) {
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    return { map, resize: () => map.resize() };
  }

  map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');

  const recenterWrap = document.createElement('div');
  recenterWrap.className = 'maplibregl-ctrl sp-ml-ctrl-stack';
  recenterWrap.innerHTML = `
    <button type="button" class="sp-ml-icon-btn" id="sp-ml-recenter" title="Recenter on pair (C)" aria-label="Recenter map on pair">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M12 2v4M12 18v4M2 12h4M18 12h4"></path></svg>
    </button>
    <div class="sp-ml-layer-wrap">
      <button type="button" class="sp-ml-icon-btn" id="sp-ml-layers-btn" title="Switch basemap style" aria-label="Switch basemap layers" aria-expanded="false" aria-haspopup="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>
      </button>
      <div class="sp-ml-layers-panel" id="sp-ml-layers-panel" hidden>
        <div class="sp-ml-layers-head">Basemap</div>
        <div class="sp-ml-layers-list" id="sp-ml-layers-list"></div>
      </div>
    </div>`;
  map.addControl({ onAdd: () => recenterWrap, onRemove: () => recenterWrap.remove() }, 'top-right');

  const t = latLonToTile(midLat, midLon, 15);
  const satThumbUrl = `${ESRI_BASE}/World_Imagery/MapServer/tile/${t.z}/${t.y}/${t.x}`;
  const osmThumbUrl = `https://tile.openstreetmap.org/${t.z}/${t.x}/${t.y}.png`;

  const quickToggle = document.createElement('button');
  quickToggle.type = 'button';
  quickToggle.className = 'sp-gmaps-toggle';
  quickToggle.id = 'sp-gmaps-toggle';
  quickToggle.title = 'Switch between Map and Satellite (S)';
  quickToggle.innerHTML = '<span class="sp-gmaps-thumb" id="sp-gmaps-thumb"></span><span class="sp-gmaps-label" id="sp-gmaps-label">Satellite</span>';
  container.appendChild(quickToggle);

  const layersBtn = recenterWrap.querySelector('#sp-ml-layers-btn');
  const layersPanel = recenterWrap.querySelector('#sp-ml-layers-panel');
  const layersList = recenterWrap.querySelector('#sp-ml-layers-list');
  const thumbEl = quickToggle.querySelector('#sp-gmaps-thumb');
  const thumbLabel = quickToggle.querySelector('#sp-gmaps-label');

  function closeLayersPanel() {
    layersPanel.hidden = true;
    layersBtn.setAttribute('aria-expanded', 'false');
  }

  function renderLayerList() {
    layersList.replaceChildren(
      ...['Vector', 'Imagery & Raster'].flatMap((grp) => [
        dom('div', { class: 'sp-ml-layers-group' }, grp),
        ...allBasemaps().filter((b) => b.group === grp).map((b) =>
          dom('button', {
            type: 'button',
            class: `sp-ml-layer-opt${activeEntry.id === b.id ? ' is-active' : ''}`,
            dataset: { styleId: b.id },
            onclick: () => {
              applyStyle(b.id, true);
              closeLayersPanel();
            },
          }, dom('span', { class: 'sp-ml-layer-dot', 'aria-hidden': 'true' }), dom('span', null, b.name))
        ),
      ])
    );
  }

  function updateQuickToggle() {
    const showingSat = activeEntry.kind === 'satellite';
    const targetId = showingSat ? mapState.defaultThematicId : mapState.defaultSatelliteId;
    const targetName = allBasemaps().find((b) => b.id === targetId)?.name || (showingSat ? 'Map' : 'Satellite');
    const visibleLabel = showingSat ? 'Map' : 'Satellite';
    thumbEl.style.backgroundImage = `url("${showingSat ? osmThumbUrl : satThumbUrl}")`;
    thumbLabel.textContent = visibleLabel;
    quickToggle.title = `Switch to ${targetName} (S)`;
    quickToggle.setAttribute('aria-label', `${visibleLabel}: switch to ${targetName}`);
  }

  syncInteractiveControls = () => {
    renderLayerList();
    updateQuickToggle();
  };

  function toggleSatellite() {
    applyStyle(activeEntry.kind === 'satellite' ? mapState.defaultThematicId : mapState.defaultSatelliteId, true);
  }

  function setDefaultBasemap(kind, nextId) {
    if (!hasBasemap(nextId, kind)) return;
    if (kind === 'street') mapState.defaultThematicId = nextId;
    else if (kind === 'satellite') mapState.defaultSatelliteId = nextId;
    else return;
    const defaults = {
      thematic: mapState.defaultThematicId === DEFAULT_THEMATIC_ID ? null : mapState.defaultThematicId,
      satellite: mapState.defaultSatelliteId === DEFAULT_SATELLITE_ID ? null : mapState.defaultSatelliteId,
    };
    if (activeEntry.kind === kind) {
      activeEntry = resolveStyle(nextId);
      window.SameplaceState?.setParams({ ...defaults, style: styleParamFor(activeEntry) });
      map.setStyle(activeEntry.style);
      syncInteractiveControls();
    } else {
      window.SameplaceState?.setParams({ ...defaults, style: styleParamFor(activeEntry) });
      updateQuickToggle();
    }
  }

  function onStylesChanged(removedId, removedKind) {
    if (removedId && activeEntry.id === removedId) {
      const fallbackId = removedKind === 'satellite' ? mapState.defaultSatelliteId : mapState.defaultThematicId;
      applyStyle(fallbackId, true);
      return;
    }
    syncInteractiveControls();
  }

  recenterWrap.querySelector('#sp-ml-recenter').addEventListener('click', () => fitToPair(true));
  quickToggle.addEventListener('click', toggleSatellite);
  layersBtn.addEventListener('click', () => {
    const willOpen = layersPanel.hidden;
    layersPanel.hidden = !willOpen;
    layersBtn.setAttribute('aria-expanded', String(willOpen));
  });
  document.addEventListener('click', (e) => {
    if (!layersPanel.hidden && !recenterWrap.contains(e.target)) closeLayersPanel();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !layersPanel.hidden) {
      e.preventDefault();
      closeLayersPanel();
      layersBtn.focus({ preventScroll: true });
    }
  });

  syncInteractiveControls();

  return {
    map,
    version: typeof maplibregl.getVersion === 'function' ? maplibregl.getVersion() : null,
    recenter: (animate = true) => fitToPair(animate !== false),
    toggleSatellite,
    setDefaultBasemap,
    onStylesChanged,
    resize: () => map.resize(),
    highlightPin(letter) {
      pinA.classList.toggle('is-emphasized', letter === 'A');
      pinB.classList.toggle('is-emphasized', letter === 'B');
    },
  };
}

async function bootPlacesMap() {
  initBasemapSettings();
  const el = document.getElementById('places-map');
  if (!el) return;
  const controller = await initPlacesMap(el);
  if (controller) {
    mapState.controller = controller;
    window.SameplaceMap = controller;
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootPlacesMap);
} else {
  bootPlacesMap();
}
