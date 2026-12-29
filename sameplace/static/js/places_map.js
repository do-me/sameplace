/* ==========================================================================
   sameplace — MapLibre GL JS Vector Map Controller for Places
   - Default: Official OSM Shortbread Vector Tiles (with OpenFreeMap fallback)
   - Unlimited zoom (minZoom: 0, maxZoom: 24) with crisp overzooming
   - Top-right expert layer switcher (Vector, Imagery/Raster, Custom style URL)
   - Bottom-left Google-Maps-style live tile thumbnail toggle (Map <-> Satellite)
   ========================================================================== */

(function () {
  'use strict';

  const DEFAULT_THEMATIC_ID = 'osm-vector';
  const DEFAULT_SATELLITE_ID = 'esri-hybrid';

  const ESRI_SATELLITE_STYLE = {
    version: 8,
    sources: {
      esri_imagery: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 18,
        attribution: '&copy; Esri, Maxar, Earthstar Geographics',
      },
    },
    layers: [
      { id: 'esri-imagery', type: 'raster', source: 'esri_imagery' },
    ],
  };

  const ESRI_HYBRID_STYLE = {
    version: 8,
    sources: {
      esri_imagery: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 18,
        attribution: '&copy; Esri, Maxar, Earthstar Geographics',
      },
      esri_roads: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 18,
      },
      esri_labels: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 18,
      },
    },
    layers: [
      { id: 'esri-imagery', type: 'raster', source: 'esri_imagery' },
      { id: 'esri-roads', type: 'raster', source: 'esri_roads', paint: { 'raster-opacity': 0.85 } },
      { id: 'esri-labels', type: 'raster', source: 'esri_labels' },
    ],
  };

  const OSM_RASTER_STYLE = {
    version: 8,
    sources: {
      osm_raster: {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
    },
    layers: [
      { id: 'osm-raster', type: 'raster', source: 'osm_raster' },
    ],
  };

  const BASEMAPS = [
    {
      id: 'osm-vector',
      name: 'OSM Vector',
      group: 'Vector',
      kind: 'street',
      style: 'https://vector.openstreetmap.org/styles/shortbread/colorful.json',
    },
    {
      id: 'openfreemap-liberty',
      name: 'OpenFreeMap Liberty',
      group: 'Vector',
      kind: 'street',
      style: 'https://tiles.openfreemap.org/styles/liberty',
    },
    {
      id: 'openfreemap-bright',
      name: 'OpenFreeMap Bright',
      group: 'Vector',
      kind: 'street',
      style: 'https://tiles.openfreemap.org/styles/bright',
    },
    {
      id: 'openfreemap-positron',
      name: 'OpenFreeMap Positron',
      group: 'Vector',
      kind: 'street',
      style: 'https://tiles.openfreemap.org/styles/positron',
    },
    {
      id: 'versatiles-colorful',
      name: 'VersaTiles Colorful',
      group: 'Vector',
      kind: 'street',
      style: 'https://tiles.versatiles.org/assets/styles/colorful/style.json',
    },
    {
      id: 'carto-voyager',
      name: 'CARTO Voyager',
      group: 'Vector',
      kind: 'street',
      style: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
    },
    {
      id: 'esri-satellite',
      name: 'Esri Satellite',
      group: 'Imagery & Raster',
      kind: 'satellite',
      style: ESRI_SATELLITE_STYLE,
    },
    {
      id: 'esri-hybrid',
      name: 'Satellite + Labels',
      group: 'Imagery & Raster',
      kind: 'satellite',
      style: ESRI_HYBRID_STYLE,
    },
    {
      id: 'osm-raster',
      name: 'OSM Standard (Raster)',
      group: 'Imagery & Raster',
      kind: 'street',
      style: OSM_RASTER_STYLE,
    },
    {
      id: 'arcgis-3d-terrain',
      name: 'Satellite + 3D Terrain',
      group: 'Imagery & Raster',
      kind: 'satellite',
      style: 'https://gist.githubusercontent.com/do-me/c67c3e101d9ade662c4986bb03e1f309/raw/661a6000de28d034384618ddd407479f91836703/style.json',
    },
  ];

  function latLonToTile(lat, lon, zoom) {
    const n = Math.pow(2, zoom);
    const x = Math.floor(((lon + 180) / 360) * n);
    const latRad = (lat * Math.PI) / 180;
    const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
    return { z: zoom, x: Math.max(0, Math.min(n - 1, x)), y: Math.max(0, Math.min(n - 1, y)) };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getCssColor(varName, fallback) {
    try {
      const value = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
      if (value) return value;
    } catch {
      // ignore
    }
    return fallback;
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

  function getValidUrlBasemapId(paramName, kind, fallbackId) {
    const raw = window.SameplaceState
      ? window.SameplaceState.getParam(paramName)
      : new URLSearchParams(window.location.search).get(paramName);
    if (raw && BASEMAPS.some((b) => b.id === raw && b.kind === kind)) {
      return raw;
    }
    return fallbackId;
  }

  function populateBasemapSelect(selectEl, kind, selectedId) {
    if (!selectEl) return;
    const options = BASEMAPS.filter((b) => b.kind === kind).map((b) => {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = b.name;
      opt.selected = b.id === selectedId;
      return opt;
    });
    selectEl.replaceChildren(...options);
  }

  function buildPinEl(letter, color) {
    const el = document.createElement('div');
    el.className = `sp-ml-pin sp-ml-pin-${letter.toLowerCase()}`;
    el.dataset.pin = letter;
    el.innerHTML = `<span class="sp-ml-pin-body">
      <svg width="32" height="40" viewBox="0 0 32 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M16 1.25C8.406 1.25 2.25 7.406 2.25 15c0 9.6 12.1 21.45 13.19 22.49a.82.82 0 0 0 1.12 0C17.65 36.45 29.75 24.6 29.75 15 29.75 7.406 23.594 1.25 16 1.25Z"
              fill="${color}" stroke="#ffffff" stroke-width="2.25"/>
        <text x="16" y="19.5" text-anchor="middle" fill="#ffffff"
              font-family="Montserrat, Arial, sans-serif" font-size="13" font-weight="700">${escapeHtml(letter)}</text>
      </svg></span>`;
    return el;
  }

  function buildPopupHtml(letter, color, rec) {
    const title = rec.name ? escapeHtml(rec.name) : 'Unnamed record';
    const meta = [rec.taxonomy ? rec.taxonomy.replace(/_/g, ' ') : '', rec.provider || '']
      .filter(Boolean)
      .map(escapeHtml)
      .join(', ');
    return `
      <div class="sp-ml-tt-head">
        <span class="sp-ml-tt-badge" style="background:${color};">${escapeHtml(letter)}</span>
        <span>${title}</span>
      </div>
      ${meta ? `<div class="sp-ml-tt-meta">${meta}</div>` : ''}`;
  }

  function initPlacesMap(container) {
    if (!container || !window.maplibregl) return null;
    let cfg;
    try {
      cfg = JSON.parse(container.dataset.mapConfig || '{}');
    } catch {
      return null;
    }
    if (!cfg.a || !cfg.b) return null;

    const interactive = cfg.interactive !== false;
    const midLat = (cfg.a.lat + cfg.b.lat) / 2;
    const midLon = (cfg.a.lon + cfg.b.lon) / 2;
    const distM = Number(cfg.distance_m || 0);

    const urlParams = new URLSearchParams(window.location.search);
    const urlStyle = interactive ? urlParams.get('style') : null;
    let defaultThematicId = getValidUrlBasemapId('thematic', 'street', DEFAULT_THEMATIC_ID);
    let defaultSatelliteId = getValidUrlBasemapId('satellite', 'satellite', DEFAULT_SATELLITE_ID);
    let customUrl = isSafeStyleUrl(urlStyle) ? urlStyle : '';

    function resolveStyle(id) {
      if (isSafeStyleUrl(id)) {
        customUrl = id;
        return { id: 'custom', name: 'Custom Style', kind: 'street', style: id };
      }
      if (id === 'custom' && customUrl) {
        return { id: 'custom', name: 'Custom Style', kind: 'street', style: customUrl };
      }
      return (
        BASEMAPS.find((b) => b.id === id) ||
        BASEMAPS.find((b) => b.id === defaultThematicId) ||
        BASEMAPS[0]
      );
    }

    function styleParamFor(entry) {
      if (entry.id === 'custom') return entry.style;
      return entry.id === defaultThematicId ? null : entry.id;
    }

    let activeEntry = interactive
      ? resolveStyle(urlStyle || defaultThematicId)
      : resolveStyle(defaultThematicId);
    if (interactive) {
      window.SameplaceState?.setParams({
        thematic: defaultThematicId === DEFAULT_THEMATIC_ID ? null : defaultThematicId,
        satellite: defaultSatelliteId === DEFAULT_SATELLITE_ID ? null : defaultSatelliteId,
        style: styleParamFor(activeEntry),
      });
    }

    const map = new window.maplibregl.Map({
      container,
      style: activeEntry.style,
      center: [midLon, midLat],
      zoom: distM < 25 ? 18 : 16,
      minZoom: 0,
      maxZoom: 24,
      attributionControl: { compact: true },
    });

    let syncInteractiveControls = () => {};

    function applyStyle(styleId, persist) {
      const next = resolveStyle(styleId);
      activeEntry = next;
      if (persist && interactive) {
        window.SameplaceState?.setParams({ style: styleParamFor(next) });
      }
      map.setStyle(next.style);
      syncInteractiveControls();
    }

    let fallbackApplied = false;
    map.on('error', (e) => {
      // If the default OSM vector style fails to load due to transient network error, fall back cleanly to OpenFreeMap Liberty
      if (!fallbackApplied && activeEntry.id === 'osm-vector' && e && e.error && !map.isStyleLoaded()) {
        fallbackApplied = true;
        applyStyle('openfreemap-liberty', false);
      }
    });

    function fitToPair(animate) {
      const ws = document.getElementById('sp-workspace');
      const isDefaultFloating =
        interactive &&
        ws?.dataset.floating === 'true' &&
        ws?.dataset.floatCustom !== 'true' &&
        window.innerWidth > 860;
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
        map.jumpTo({
          center: [midLon, midLat],
          zoom: 18,
          pitch: 0,
          bearing: 0,
          padding: jumpPad,
        });
        return;
      }
      const bounds = new window.maplibregl.LngLatBounds(
        [Math.min(cfg.a.lon, cfg.b.lon), Math.min(cfg.a.lat, cfg.b.lat)],
        [Math.max(cfg.a.lon, cfg.b.lon), Math.max(cfg.a.lat, cfg.b.lat)]
      );
      map.fitBounds(bounds, {
        padding: interactive ? { top: 60, bottom: bottomPad, left: 68, right: rightPad } : 34,
        maxZoom: 18.5,
        duration: animate ? 350 : 0,
      });
    }

    // Add dashed connecting line whenever A & B are >= 5m apart (re-applied on every style.load)
    function ensureConnectionLayer() {
      if (distM < 5) return;
      const sourceId = 'sp-pair-line';
      const layerId = 'sp-pair-line-layer';
      if (map.getSource(sourceId)) return;
      map.addSource(sourceId, {
        type: 'geojson',
        data: {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [cfg.a.lon, cfg.a.lat],
              [cfg.b.lon, cfg.b.lat],
            ],
          },
        },
      });
      map.addLayer({
        id: layerId,
        type: 'line',
        source: sourceId,
        paint: {
          'line-color': activeEntry.kind === 'satellite' ? '#ffffff' : '#001A39',
          'line-width': 2,
          'line-opacity': activeEntry.kind === 'satellite' ? 0.9 : 0.65,
          'line-dasharray': [3, 3],
        },
      });
    }

    map.on('style.load', () => {
      ensureConnectionLayer();
    });

    map.once('load', () => {
      fitToPair(false);
    });

    // Midpoint distance badge when >= 40m apart so it never covers close pins
    if (distM >= 40 && cfg.distance_label) {
      const distEl = document.createElement('div');
      distEl.className = 'sp-ml-dist-badge';
      distEl.textContent = cfg.distance_label;
      new window.maplibregl.Marker({ element: distEl, anchor: 'center' })
        .setLngLat([midLon, midLat])
        .addTo(map);
    }

    // Custom Record A and Record B markers synced with CSS custom properties
    const sameSpot = distM < 4;
    const recAColor = getCssColor('--sp-rec-a', '#4051CC');
    const recBColor = getCssColor('--sp-rec-b', '#B54F00');
    const pinA = buildPinEl('A', recAColor);
    const pinB = buildPinEl('B', recBColor);

    const popupA = new window.maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 38,
      className: 'sp-ml-popup',
    }).setHTML(buildPopupHtml('A', recAColor, cfg.a));

    const popupB = new window.maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 38,
      className: 'sp-ml-popup',
    }).setHTML(buildPopupHtml('B', recBColor, cfg.b));

    const markerA = new window.maplibregl.Marker({
      element: pinA,
      anchor: 'bottom',
      offset: sameSpot ? [-11, 0] : [0, 0],
    })
      .setLngLat([cfg.a.lon, cfg.a.lat])
      .addTo(map);

    const markerB = new window.maplibregl.Marker({
      element: pinB,
      anchor: 'bottom',
      offset: sameSpot ? [11, 0] : [0, 0],
    })
      .setLngLat([cfg.b.lon, cfg.b.lat])
      .addTo(map);

    function wireHover(pin, marker, popup) {
      pin.addEventListener('mouseenter', () => {
        popup.setLngLat(marker.getLngLat()).addTo(map);
      });
      pin.addEventListener('mouseleave', () => {
        popup.remove();
      });
    }
    wireHover(pinA, markerA, popupA);
    wireHover(pinB, markerB, popupB);

    if (!interactive) {
      map.addControl(new window.maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      return { map, resize: () => map.resize() };
    }

    // Standard zoom & compass controls in top-right (expert layer panel sits right below)
    map.addControl(new window.maplibregl.NavigationControl({ showCompass: true }), 'top-right');

    // Recenter button control (top-right)
    const recenterWrap = document.createElement('div');
    recenterWrap.className = 'maplibregl-ctrl sp-ml-ctrl-stack';
    recenterWrap.innerHTML = `
      <button type="button" class="sp-ml-icon-btn" id="sp-ml-recenter" title="Recenter on pair (C)" aria-label="Recenter map on pair">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3"></circle>
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4"></path>
        </svg>
      </button>
      <div class="sp-ml-layer-wrap">
        <button type="button" class="sp-ml-icon-btn" id="sp-ml-layers-btn" title="Switch basemap style" aria-label="Switch basemap layers" aria-expanded="false" aria-haspopup="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>
            <polyline points="2 17 12 22 22 17"></polyline>
            <polyline points="2 12 12 17 22 12"></polyline>
          </svg>
        </button>
        <div class="sp-ml-layers-panel" id="sp-ml-layers-panel" hidden>
          <div class="sp-ml-layers-head">Basemap</div>
          <div class="sp-ml-layers-list" id="sp-ml-layers-list"></div>
          <form class="sp-ml-custom-style" id="sp-ml-custom-form">
            <label for="sp-ml-custom-input" class="sp-ml-layers-group">Custom style JSON URL</label>
            <div class="sp-ml-custom-row">
              <input id="sp-ml-custom-input" type="url" placeholder="https://…/style.json" value="${escapeHtml(customUrl)}">
              <button type="submit">Load</button>
            </div>
          </form>
        </div>
      </div>`;
    // Register Recenter + Expert Layer Switcher as a native MapLibre top-right control so it never collides with zoom buttons
    map.addControl(
      {
        onAdd() {
          return recenterWrap;
        },
        onRemove() {
          recenterWrap.remove();
        },
      },
      'top-right'
    );

    // Bottom-left Google-Maps-style intuitive Satellite <-> Map square thumbnail toggle
    const thumbTile = latLonToTile(midLat, midLon, 15);
    const satThumbUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${thumbTile.z}/${thumbTile.y}/${thumbTile.x}`;
    const osmThumbUrl = `https://tile.openstreetmap.org/${thumbTile.z}/${thumbTile.x}/${thumbTile.y}.png`;

    const quickToggle = document.createElement('button');
    quickToggle.type = 'button';
    quickToggle.className = 'sp-gmaps-toggle';
    quickToggle.id = 'sp-gmaps-toggle';
    quickToggle.setAttribute('title', 'Switch between Map and Satellite (S)');
    quickToggle.innerHTML = `
      <span class="sp-gmaps-thumb" id="sp-gmaps-thumb"></span>
      <span class="sp-gmaps-label" id="sp-gmaps-label">Satellite</span>`;
    container.appendChild(quickToggle);

    const layersBtn = recenterWrap.querySelector('#sp-ml-layers-btn');
    const layersPanel = recenterWrap.querySelector('#sp-ml-layers-panel');
    const layersList = recenterWrap.querySelector('#sp-ml-layers-list');
    const customForm = recenterWrap.querySelector('#sp-ml-custom-form');
    const customInput = recenterWrap.querySelector('#sp-ml-custom-input');
    const thumbEl = quickToggle.querySelector('#sp-gmaps-thumb');
    const thumbLabel = quickToggle.querySelector('#sp-gmaps-label');

    function renderLayerList() {
      const groups = ['Vector', 'Imagery & Raster'];
      layersList.innerHTML = groups
        .map((grp) => {
          const items = BASEMAPS.filter((b) => b.group === grp)
            .map(
              (b) => `
              <button type="button" class="sp-ml-layer-opt ${activeEntry.id === b.id ? 'is-active' : ''}" data-style-id="${b.id}">
                <span class="sp-ml-layer-dot" aria-hidden="true"></span>
                <span>${escapeHtml(b.name)}</span>
              </button>`
            )
            .join('');
          return `<div class="sp-ml-layers-group">${escapeHtml(grp)}</div>${items}`;
        })
        .join('');

      layersList.querySelectorAll('[data-style-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          applyStyle(btn.dataset.styleId, true);
          closeLayersPanel();
        });
      });
    }

    function updateQuickToggle() {
      const showingSat = activeEntry.kind === 'satellite';
      const targetId = showingSat ? defaultThematicId : defaultSatelliteId;
      const targetEntry = BASEMAPS.find((b) => b.id === targetId);
      const targetName = targetEntry ? targetEntry.name : (showingSat ? 'Map' : 'Satellite');
      const visibleLabel = showingSat ? 'Map' : 'Satellite';
      thumbEl.style.backgroundImage = `url("${showingSat ? osmThumbUrl : satThumbUrl}")`;
      thumbLabel.textContent = visibleLabel;
      quickToggle.setAttribute('title', `Switch to ${targetName} (S)`);
      quickToggle.setAttribute('aria-label', `${visibleLabel}: switch to ${targetName}`);
    }

    syncInteractiveControls = () => {
      renderLayerList();
      updateQuickToggle();
    };

    function toggleSatellite() {
      if (activeEntry.kind === 'satellite') {
        applyStyle(defaultThematicId, true);
      } else {
        applyStyle(defaultSatelliteId, true);
      }
    }

    function setDefaultBasemap(kind, nextId) {
      if (!BASEMAPS.some((b) => b.id === nextId && b.kind === kind)) return;
      if (kind === 'street') defaultThematicId = nextId;
      else if (kind === 'satellite') defaultSatelliteId = nextId;
      else return;
      const defaultUpdates = {
        thematic: defaultThematicId === DEFAULT_THEMATIC_ID ? null : defaultThematicId,
        satellite: defaultSatelliteId === DEFAULT_SATELLITE_ID ? null : defaultSatelliteId,
      };
      if (activeEntry.kind === kind) {
        const next = resolveStyle(nextId);
        activeEntry = next;
        window.SameplaceState?.setParams({ ...defaultUpdates, style: styleParamFor(next) });
        map.setStyle(next.style);
        syncInteractiveControls();
      } else {
        window.SameplaceState?.setParams({ ...defaultUpdates, style: styleParamFor(activeEntry) });
        updateQuickToggle();
      }
    }

    function closeLayersPanel() {
      layersPanel.hidden = true;
      layersBtn.setAttribute('aria-expanded', 'false');
    }

    recenterWrap.querySelector('#sp-ml-recenter').addEventListener('click', () => fitToPair(true));
    quickToggle.addEventListener('click', toggleSatellite);

    layersBtn.addEventListener('click', () => {
      const willOpen = layersPanel.hidden;
      layersPanel.hidden = !willOpen;
      layersBtn.setAttribute('aria-expanded', String(willOpen));
    });

    document.addEventListener('click', (e) => {
      if (!layersPanel.hidden && !recenterWrap.contains(e.target)) {
        closeLayersPanel();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !layersPanel.hidden) {
        e.preventDefault();
        closeLayersPanel();
        layersBtn.focus({ preventScroll: true });
      }
    });

    customForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const url = customInput.value.trim();
      if (!isSafeStyleUrl(url)) return;
      customUrl = url;
      applyStyle('custom', true);
      closeLayersPanel();
    });

    syncInteractiveControls();

    const api = {
      map,
      recenter: (animate = true) => fitToPair(animate !== false),
      toggleSatellite,
      setDefaultBasemap,
      resize: () => map.resize(),
      highlightPin(letter) {
        pinA.classList.toggle('is-emphasized', letter === 'A');
        pinB.classList.toggle('is-emphasized', letter === 'B');
      },
    };
    return api;
  }

  function initBasemapSettings(getController) {
    const configs = [
      {
        selectId: 'sp-setting-thematic-basemap',
        paramKey: 'thematic',
        kind: 'street',
        fallbackId: DEFAULT_THEMATIC_ID,
      },
      {
        selectId: 'sp-setting-satellite-basemap',
        paramKey: 'satellite',
        kind: 'satellite',
        fallbackId: DEFAULT_SATELLITE_ID,
      },
    ];

    configs.forEach(({ selectId, paramKey, kind, fallbackId }) => {
      const selectEl = document.getElementById(selectId);
      if (!selectEl) return;
      const selectedId = getValidUrlBasemapId(paramKey, kind, fallbackId);
      populateBasemapSelect(selectEl, kind, selectedId);
      selectEl.addEventListener('change', () => {
        const nextId = selectEl.value;
        if (!BASEMAPS.some((b) => b.id === nextId && b.kind === kind)) return;
        const ctrl = getController();
        if (ctrl?.setDefaultBasemap) {
          ctrl.setDefaultBasemap(kind, nextId);
        } else {
          window.SameplaceState?.setParams({ [paramKey]: nextId === fallbackId ? null : nextId });
        }
      });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initBasemapSettings(() => window.SameplaceMap);
    const el = document.getElementById('places-map');
    if (el) {
      window.SameplaceMap = initPlacesMap(el);
    }
  });
})();
