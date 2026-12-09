/* va-map.js — county choropleth + facility dots + Northern Virginia inset.
   Load AFTER the main <script> in index.html; it replaces createVirginiaMap(). */
(function () {
  const COLORS = ['#eaf2f1', '#cfe5e2', '#a5d0cc', '#6fb3ad', '#2f8f89', '#0f5f5c'];
  const BREAKS = [1, 5, 20, 50, 100];            // class starts: 0 | 1-4 | 5-19 | 20-49 | 50-99 | 100+
  const LABELS = ['0', '1–4', '5–19', '20–49', '50–99', '100+'];
  const CITY_NAMES = new Set(['Fredericksburg', 'Manassas', 'Petersburg', 'Hopewell',
                              'Harrisonburg', 'Norfolk', 'Virginia Beach']);
  const NOVA = [[38.25, -78.0], [39.3, -76.95]];  // inset window
  const DOT = { radius: 3.4, fillColor: '#e4352b', color: '#fff', weight: 0.7, fillOpacity: 0.85 };

  const css = `
  #vaMap{height:640px;background:#f7fafa}
  #vaMap .leaflet-container{font-family:inherit}
  .va-title{margin:-4px 0 4px;font-size:22px;font-weight:800;color:#1b2a2a}
  .va-sub{margin:0 0 12px;color:#666;font-size:14px}
  .va-inset{position:absolute;top:12px;left:12px;width:300px;height:280px;z-index:700;background:#fff;
    border:1.5px solid #5d7a86;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.18);overflow:hidden}
  .va-inset-title{position:absolute;z-index:1000;top:0;left:0;right:0;padding:4px 8px;font-size:12px;
    font-weight:600;background:rgba(255,255,255,.9);color:#334}
  .va-lines{position:absolute;inset:0;width:100%;height:100%;z-index:650;pointer-events:none}
  .va-info,.va-legend{background:rgba(255,255,255,.95);padding:8px 12px;border-radius:6px;
    box-shadow:0 1px 6px rgba(0,0,0,.2);font-size:12px;color:#333;line-height:1.5}
  .va-info{min-width:170px}.va-info b{font-size:14px}
  .va-legend i{display:inline-block;width:34px;height:12px;vertical-align:middle;border:1px solid #fff}
  .va-legend div{display:flex;align-items:center;gap:8px}
  .va-legend .dot{width:9px;height:9px;border-radius:50%;background:#e4352b;border:1px solid #fff;
    box-shadow:0 0 0 1px #aaa;margin:0 12px 0 12px}
  .va-label{background:none;border:none;box-shadow:none;padding:0;text-align:center;font-weight:700;
    font-size:11px;line-height:1.15;color:#1b2a2a;text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 3px #fff}
  .va-label:before{display:none}
  .va-label.light{color:#fff;text-shadow:0 0 3px rgba(0,0,0,.6)}
  @media(max-width:700px){#vaMap{height:520px}.va-inset{width:180px;height:190px}.va-lines{display:none}}`;

  function bucket(n) { let i = 0; while (i < BREAKS.length && n >= BREAKS[i]) i++; return i; }

  window.createVirginiaMap = async function createVirginiaMap() {
    const el = document.getElementById('vaMap');
    if (!window.L) { showMessage(el, 'The map library could not load.'); return; }

    const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

    let gj;
    try { gj = await (await fetch('va-counties.json')).json(); }
    catch (e) { showMessage(el, 'Could not load county boundaries (va-counties.json).'); return; }

    // ---- counts per polygon (matched by the county name in your data) ----
    const polys = gj.features.filter(f => f.properties.type !== 'state');
    const byKey = {};
    polys.forEach(f => { byKey[f.properties.name + '|' + (f.properties.type === 'city' ? 'city' : 'county')] = f; });
    const stats = {};                                  // id -> {n, status:{}}
    let matched = 0;
    vaPoints.forEach(p => {
      const nm = (p.county || '').trim();
      const f = CITY_NAMES.has(nm) ? byKey[nm + '|city'] : (byKey[nm + '|county'] || byKey[nm + '|city']);
      if (!f) { console.warn('Unmatched county:', nm); return; }
      const s = stats[f.id] || (stats[f.id] = { n: 0, status: {} });
      s.n++; s.status[p.status || 'Unknown'] = (s.status[p.status || 'Unknown'] || 0) + 1; matched++;
    });
    const nOf = f => (stats[f.id] ? stats[f.id].n : 0);
    const ranked = polys.filter(nOf).sort((a, b) => nOf(b) - nOf(a));
    const top3 = ranked.slice(0, 3), top3n = top3.reduce((t, f) => t + nOf(f), 0);
    const share = Math.round(100 * top3n / matched);

    // ---- headline (replaces generic card title) ----
    const card = el.closest('.card'), h2 = card.querySelector('h2');
    h2.className = 'va-title';
    h2.style.cssText = 'border:none;padding:0';
    h2.textContent = `${share}% of Virginia’s data centers sit in just 3 counties`;
    const sub = document.createElement('p'); sub.className = 'va-sub';
    sub.textContent = `${vaPoints.length} facilities mapped; most are in ${top3.map(f => f.properties.name).join(', ').replace(/, ([^,]*)$/, ' and $1')}. Hover a county for details; click a dot for the facility.`;
    h2.after(sub);
    const hub = document.querySelector('#tab-va .kpi-card:nth-child(2) .value');
    if (hub && ranked[0]) hub.textContent = `${ranked[0].properties.name} County · ${nOf(ranked[0])}`;

    // ---- shared builders ----
    const fillOf = f => COLORS[bucket(nOf(f))];
    const base = f => ({ fillColor: fillOf(f), fillOpacity: 1, color: '#fff', weight: 0.8 });
    let info;

    function addLayers(map, withLabels, labelFilter) {
      map.createPane('dots'); map.getPane('dots').style.zIndex = 450;
      const layer = L.geoJSON(polys, {
        style: base,
        onEachFeature: (f, l) => {
          l.on({
            mouseover: e => { e.target.setStyle({ weight: 2.2, color: '#14403f' }); e.target.bringToFront(); info && info.show(f); },
            mouseout: e => { layer.resetStyle(e.target); info && info.show(null); }
          });
          if (withLabels && nOf(f) && labelFilter(f, l)) {
            l.bindTooltip(`${f.properties.name}<br>${nOf(f)}`, {
              permanent: true, direction: 'center', className: 'va-label' + (bucket(nOf(f)) >= 4 ? ' light' : '') });
          }
        }
      }).addTo(map);
      L.geoJSON(gj.features.find(f => f.properties.type === 'state'),
        { style: { fill: false, color: '#46667a', weight: 1.8 }, interactive: false }).addTo(map);
      vaPoints.forEach(p => {
        const lat = Number(p.lat), lng = Number(p.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        const pop = document.createElement('div');
        const b = document.createElement('strong'); b.textContent = p.name || 'Unknown facility';
        const c = document.createElement('div'); c.textContent = 'County: ' + (p.county || 'Unknown');
        const s = document.createElement('div'); s.textContent = 'Status: ' + (p.status || 'Unknown');
        pop.append(b, c, s);
        L.circleMarker([lat, lng], Object.assign({ pane: 'dots' }, DOT)).bindPopup(pop).addTo(map);
      });
      return layer;
    }
    const inBox = l => NOVA_B.contains(l.getBounds().getCenter());
    const NOVA_B = L.latLngBounds(NOVA);

    // ---- main map (no tile layer: the counties are the base) ----
    el.innerHTML = '';
    const map = L.map(el, { zoomSnap: 0.25, minZoom: 6, attributionControl: true, zoomControl: false });
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    map.attributionControl.addAttribution('Boundaries: US Census Bureau');
    map.fitBounds([[36.5, -83.7], [39.5, -75.2]], { padding: [8, 8] });
    addLayers(map, true, (f, l) => nOf(f) >= 10 && !inBox(l));
    L.rectangle(NOVA, { color: '#46667a', weight: 1.5, fill: false, dashArray: '4 3', interactive: false }).addTo(map);
    vaMapInstance = map;

    // ---- hover info ----
    info = L.control({ position: 'topright' });
    info.onAdd = function () { this._d = L.DomUtil.create('div', 'va-info'); this.show(null); return this._d; };
    info.show = function (f) {
      if (!f) { this._d.innerHTML = '<b>Virginia</b><br>Hover a county'; return; }
      const s = stats[f.id], n = s ? s.n : 0;
      const rows = s ? Object.entries(s.status).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join('<br>') : '';
      this._d.innerHTML = `<b>${f.properties.name}${f.properties.type === 'city' ? ' (city)' : ''}</b><br>${n} facilit${n === 1 ? 'y' : 'ies'}`
        + (n ? ` · ${(100 * n / matched).toFixed(1)}% of state<br><span style="color:#666">${rows}</span>` : '');
    };
    info.addTo(map);

    // ---- legend ----
    const legend = L.control({ position: 'bottomright' });
    legend.onAdd = () => {
      const d = L.DomUtil.create('div', 'va-legend');
      d.innerHTML = '<b>Facilities per county</b>' +
        COLORS.map((c, i) => `<div><i style="background:${c}"></i>${LABELS[i]}</div>`).join('') +
        '<div style="margin-top:4px"><span class="dot"></span>Individual facility</div>';
      return d;
    };
    legend.addTo(map);

    // ---- Northern Virginia inset ----
    const insetEl = L.DomUtil.create('div', 'va-inset', el);
    const insetMap = L.DomUtil.create('div', '', insetEl);
    insetMap.style.cssText = 'width:100%;height:100%';
    const t = L.DomUtil.create('div', 'va-inset-title', insetEl); t.textContent = 'Northern Virginia (zoom)';
    L.DomEvent.disableClickPropagation(insetEl); L.DomEvent.disableScrollPropagation(insetEl);
    const inset = L.map(insetMap, { zoomControl: false, attributionControl: false, scrollWheelZoom: false, zoomSnap: 0.25 });
    inset.fitBounds(NOVA);
    addLayers(inset, true, f => nOf(f) >= 10);
    map.on('resize', () => inset.invalidateSize());

    // ---- connector lines from rectangle to inset ----
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg'); svg.setAttribute('class', 'va-lines'); el.appendChild(svg);
    const l1 = document.createElementNS(svgNS, 'line'), l2 = document.createElementNS(svgNS, 'line');
    [l1, l2].forEach(l => { l.setAttribute('stroke', '#46667a'); l.setAttribute('stroke-width', '1'); l.setAttribute('stroke-dasharray', '4 3'); svg.appendChild(l); });
    function drawLines() {
      const nw = map.latLngToContainerPoint(NOVA_B.getNorthWest()), sw = map.latLngToContainerPoint(NOVA_B.getSouthWest());
      const x = insetEl.offsetLeft + insetEl.offsetWidth, y1 = insetEl.offsetTop, y2 = insetEl.offsetTop + insetEl.offsetHeight;
      [[l1, y1, nw], [l2, y2, sw]].forEach(([l, y, p]) => {
        l.setAttribute('x1', x); l.setAttribute('y1', y); l.setAttribute('x2', p.x); l.setAttribute('y2', p.y);
      });
    }
    map.on('move zoom resize', drawLines); drawLines();
  };
})();
