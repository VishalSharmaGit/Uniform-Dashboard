(function () {
'use strict';

// ======================= state & helpers =======================
var S = { meta: null, user: '', sel: [], applied: null, search: '', sort: null, page: 1, pageSize: 25,
          last: null, img: {}, pdf: null, busy: false, sending: false, reqId: newId(), limits: {maxPdfRows: 3000, maxPdfImages: 600} };
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function newId() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'r' + Date.now() + Math.random().toString(36).slice(2); }
function colById(id) { return S.meta.columns.filter(function (c) { return c.id === Number(id); })[0]; }
function titleCase(s) { return s.replace(/[._\-]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }

function call(fn) {
  var args = [].slice.call(arguments, 1);
  return new Promise(function (resolve, reject) {
    var run = google.script.run
      .withSuccessHandler(function (r) { r && r.ok ? resolve(r.data) : reject({ code: (r && r.code) || 'ERROR', message: (r && r.error) || 'Unknown error' }); })
      .withFailureHandler(function (e) { reject({ code: 'NETWORK', message: 'Connection problem: ' + ((e && e.message) || e) + '. Check your network and try again.' }); });
    run[fn].apply(run, args);
  });
}
function toast(msg, err) {
  var t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg;
  $('toasts').appendChild(t); setTimeout(function () { t.remove(); }, err ? 9000 : 5000);
}
function fail(e) { toast((e && e.message) || String(e), true); }
function loading(on, msg) { $('loader').hidden = !on; if (msg) $('loaderMsg').textContent = msg; }
function confirmDialog(title, html) {
  return new Promise(function (resolve) {
    $('mTitle').textContent = title; $('mBody').innerHTML = html; $('modal').hidden = false;
    function done(v) { $('modal').hidden = true; $('mYes').onclick = $('mNo').onclick = null; resolve(v); }
    $('mYes').onclick = function () { done(true); }; $('mNo').onclick = function () { done(false); };
    $('mYes').focus();
  });
}

// ======================= columns =======================
function markDirty() { if (S.last) $('dirty').hidden = false; }
function renderColumns() {
  $('colList').innerHTML = S.meta.columns.map(function (c) {
    return '<label><input type="checkbox" data-id="' + c.id + '"' + (S.sel.indexOf(c.id) >= 0 ? ' checked' : '') + '> ' + esc(c.name) + '</label>';
  }).join('');
  $('selCount').textContent = '(' + S.sel.length + ' selected)';
  $('orderList').innerHTML = S.sel.length ? S.sel.map(function (id, i) {
    var c = colById(id);
    return '<li draggable="true" data-id="' + id + '"><span class="grip" aria-hidden="true">⋮⋮</span><span class="nm">' + esc(c.name) + '</span>' +
      '<button class="mini" data-act="up" ' + (i === 0 ? 'disabled' : '') + ' aria-label="Move up">▲</button>' +
      '<button class="mini" data-act="down" ' + (i === S.sel.length - 1 ? 'disabled' : '') + ' aria-label="Move down">▼</button></li>';
  }).join('') : '<li style="cursor:default"><span class="muted">No columns selected yet.</span></li>';
}
function setSel(list) { var seen = {}; S.sel = list.filter(function (id) { if (seen[id]) return false; seen[id] = 1; return true; }); renderColumns(); markDirty(); }
function wireColumns() {
  $('colList').addEventListener('change', function (e) {
    var id = Number(e.target.dataset.id), on = e.target.checked;
    setSel(on ? S.sel.concat([id]) : S.sel.filter(function (x) { return x !== id; }));
  });
  $('colAll').onclick = function () { setSel(S.meta.columns.map(function (c) { return c.id; })); };
  $('colNone').onclick = function () { setSel([]); };
  $('colDefault').onclick = function () { setSel(S.defaults.slice()); };
  var ol = $('orderList'), dragId = null;
  ol.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var id = Number(b.closest('li').dataset.id), i = S.sel.indexOf(id), j = b.dataset.act === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= S.sel.length) return;
    var a = S.sel.slice(); a.splice(i, 1); a.splice(j, 0, id); setSel(a);
  });
  ol.addEventListener('dragstart', function (e) { var li = e.target.closest('li'); if (!li) return; dragId = Number(li.dataset.id); li.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragId)); });
  ol.addEventListener('dragover', function (e) { e.preventDefault(); var li = e.target.closest('li'); [].forEach.call(ol.children, function (x) { x.classList.remove('over'); }); if (li) li.classList.add('over'); });
  ol.addEventListener('drop', function (e) {
    e.preventDefault(); var li = e.target.closest('li'); if (!li || dragId === null) return;
    var tid = Number(li.dataset.id), down = S.sel.indexOf(dragId) < S.sel.indexOf(tid), a = S.sel.filter(function (x) { return x !== dragId; });
    a.splice(a.indexOf(tid) + (down ? 1 : 0), 0, dragId); dragId = null; setSel(a);
  });
  ol.addEventListener('dragend', function () { dragId = null; renderColumns(); });
}

// ======================= filters =======================
function selAllHtml() { return '<label class="selall"><input type="checkbox" data-k="selall"> <b>Select all</b></label>'; }
function renderFilters() {
  $('filters').innerHTML = S.meta.columns.filter(function (c) { return S.filterIds.indexOf(c.id) >= 0; }).map(function (c) {
    var img = c.type === 'image';
    var h = '<div class="fcard" data-col="' + c.id + '"><header><b>' + esc(c.name) + '</b><select class="mode" aria-label="Blank condition for ' + esc(c.name) + '">' +
      '<option value="any">Any</option><option value="nonblank">' + (img ? 'Available' : 'Not blank') + '</option><option value="blank">' + (img ? 'Not available' : 'Blank') + '</option></select></header>';
    if (c.type === 'date') h += '<div class="two"><label class="fl"><span>From</span><input type="date" data-k="from"></label><label class="fl"><span>To</span><input type="date" data-k="to"></label></div>';
    else if (c.type === 'number') h += '<div class="two"><label class="fl"><span>Min</span><input type="number" data-k="min"></label><label class="fl"><span>Max</span><input type="number" data-k="max"></label></div>';
    else if (c.type === 'select') h += '<div class="combo"><div class="combo-field"><span class="sel-chips"></span><input type="search" class="osearch" placeholder="Search or select…" autocomplete="off" aria-label="Search ' + esc(c.name) + '"></div><div class="opts combo-pop" hidden>' + selAllHtml() +
      c.options.map(function (o) { return '<label><input type="checkbox" data-k="opt" value="' + esc(o) + '"> ' + esc(o) + '</label>'; }).join('') + '</div></div>';
    else if (c.type === 'text') h += '<input type="search" data-k="text" placeholder="Contains…" aria-label="' + esc(c.name) + ' contains">';
    return h + '</div>';
  }).join('');
}
function collectFilters() {
  var out = {};
  [].forEach.call(document.querySelectorAll('.fcard'), function (card) {
    var id = card.dataset.col, c = colById(id), f = { mode: card.querySelector('.mode').value }, has = f.mode !== 'any';
    function v(k) { var el = card.querySelector('[data-k="' + k + '"]'); return el ? el.value : ''; }
    if (f.mode !== 'blank') {
      if (c.type === 'date') { f.from = v('from'); f.to = v('to'); has = has || !!(f.from || f.to); if (f.from && f.to && f.from > f.to) throw { message: c.name + ': the From date is after the To date.' }; }
      if (c.type === 'number') { f.min = v('min'); f.max = v('max'); has = has || f.min !== '' || f.max !== ''; if (f.min !== '' && f.max !== '' && Number(f.min) > Number(f.max)) throw { message: c.name + ': minimum is greater than maximum.' }; }
      if (c.type === 'text') { f.text = v('text'); has = has || !!f.text.trim(); }
      if (c.type === 'select') { f.values = [].map.call(card.querySelectorAll('[data-k="opt"]:checked'), function (x) { return x.value; }); has = has || f.values.length > 0; }
    }
    if (has) out[id] = f;
  });
  return out;
}
function closeCombos(except) {
  [].forEach.call(document.querySelectorAll('.combo-pop'), function (p) { if (!except || p.parentNode !== except) { p.hidden = true; p.closest('.fcard').classList.remove('open'); } });
}
function openCombo(cb) { closeCombos(cb); cb.querySelector('.combo-pop').hidden = false; cb.closest('.fcard').classList.add('open'); }
function updateChips(card) {
  var box = card.querySelector('.sel-chips'); if (!box) return;
  var vals = [].map.call(card.querySelectorAll('[data-k="opt"]:checked'), function (x) { return x.value; });
  box.innerHTML = vals.length > 6 ? '<span class="sc">' + vals.length + ' selected<button type="button" data-rmall="1" aria-label="Clear selection">×</button></span>' : vals.map(function (v) { return '<span class="sc">' + esc(v) + '<button type="button" data-rm="' + esc(v) + '" aria-label="Remove ' + esc(v) + '">×</button></span>'; }).join('');
  card.querySelector('.osearch').placeholder = vals.length ? 'Add more…' : 'Search or select…';
}
var facetTok = 0, facetTimer = null;
function scheduleFacets() { clearTimeout(facetTimer); facetTimer = setTimeout(refreshFacets, 350); }
function refreshFacets() {
  var f; try { f = collectFilters(); } catch (e) { return; }
  var tok = ++facetTok; $('facetBusy').hidden = false;
  call('apiFacets', f).then(function (res) { if (tok === facetTok) applyFacets(res); })
    .catch(function () {}).then(function () { if (tok === facetTok) $('facetBusy').hidden = true; });
}
function applyFacets(res) {
  Object.keys(res).forEach(function (id) {
    var card = document.querySelector('.fcard[data-col="' + id + '"]'), r = res[id]; if (!card) return;
    if (r.options) {
      var box = card.querySelector('.opts'), checked = {};
      [].forEach.call(box.querySelectorAll('input[data-k="opt"]:checked'), function (x) { checked[x.value] = 1; });
      var list = r.options.slice(); Object.keys(checked).forEach(function (v) { if (list.indexOf(v) < 0) list.push(v); });
      list.sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
      box.innerHTML = list.length ? selAllHtml() + list.map(function (o) { return '<label><input type="checkbox" data-k="opt" value="' + esc(o) + '"' + (checked[o] ? ' checked' : '') + '> ' + esc(o) + '</label>'; }).join('')
        : '<span class="muted" style="padding:4px 6px;display:block">No values for the current filters</span>';
      var s = card.querySelector('.osearch'); if (s && s.value) s.dispatchEvent(new Event('input', { bubbles: true }));
      updateChips(card);
    } else {
      ['from', 'to'].forEach(function (k) {
        var el = card.querySelector('[data-k="' + k + '"]'); if (!el) return;
        if (r.min) { el.min = r.min; el.max = r.max; } else { el.removeAttribute('min'); el.removeAttribute('max'); }
      });
    }
  });
}
function wireFilters() {
  var box = $('filters');
  box.addEventListener('input', function (e) {
    if (e.target.classList.contains('osearch')) {
      var t = e.target.value.toLowerCase();
      var cb = e.target.closest('.combo');
      [].forEach.call(cb.querySelectorAll('.opts label:not(.selall)'), function (l) { l.style.display = l.textContent.toLowerCase().indexOf(t) >= 0 ? '' : 'none'; });
      if (document.activeElement === e.target) openCombo(cb);
    } else { markDirty(); if (e.target.dataset.k === 'text') scheduleFacets(); }
  });
  box.addEventListener('change', function (e) {
    if (e.target.dataset.k === 'selall') {   // tick / untick every option currently shown
      [].forEach.call(e.target.closest('.combo').querySelectorAll('.opts label:not(.selall)'), function (l) { if (l.style.display !== 'none') l.querySelector('input').checked = e.target.checked; });
    }
    var card = e.target.closest('.fcard'); if (card) updateChips(card); markDirty(); scheduleFacets(); });
  box.addEventListener('focusin', function (e) { var cb = e.target.closest('.combo'); if (cb && e.target.classList.contains('osearch')) openCombo(cb); });
  box.addEventListener('click', function (e) {
    var ra = e.target.closest('[data-rmall]');
    if (ra) {
      var cd = ra.closest('.fcard'); [].forEach.call(cd.querySelectorAll('[data-k="opt"],[data-k="selall"]'), function (x) { x.checked = false; });
      updateChips(cd); markDirty(); scheduleFacets(); return;
    }
    var rm = e.target.closest('[data-rm]');
    if (rm) {
      var card = rm.closest('.fcard');
      [].forEach.call(card.querySelectorAll('[data-k="opt"]'), function (x) { if (x.value === rm.dataset.rm) x.checked = false; });
      updateChips(card); markDirty(); scheduleFacets(); return;
    }
    var fld = e.target.closest('.combo-field');
    if (fld) { openCombo(fld.parentNode); fld.querySelector('.osearch').focus(); }
  });
  document.addEventListener('click', function (e) { if (!e.target.closest('.combo')) closeCombos(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeCombos(); });
  $('btnResetFilters').onclick = function () { renderFilters(); markDirty(); toast('Filters reset. Click “Apply filters” to refresh the preview.'); };
}

// ======================= preview =======================
function buildReq(extra) {
  return Object.assign({ columns: S.applied.columns, filters: S.applied.filters, search: S.search, sort: S.sort }, extra || {});
}
function generate() {
  if (!S.sel.length) { toast('Select at least one column first.', true); return Promise.resolve(); }
  var f; try { f = collectFilters(); } catch (e) { fail(e); return Promise.resolve(); }
  S.applied = { columns: S.sel.slice(), filters: f }; S.search = ''; $('search').value = ''; S.pdf = null;
  return fetchPage(1, true);
}
function fetchPage(page, fresh) {
  loading(true, 'Preparing report…');
  return call('apiQuery', buildReq({ page: page, pageSize: S.pageSize })).then(function (d) {
    S.last = d; S.page = d.page; $('dirty').hidden = true; renderPreview(); if (fresh) refreshDeliveryDefaults();
  }).catch(fail).then(function () { loading(false); });
}
function renderPreview() {
  var d = S.last, cols = d.columns;
  $('statMatch').textContent = d.total; $('statTotal').textContent = d.totalRows;
  $('previewSub').textContent = d.total + ' matching order' + (d.total === 1 ? '' : 's') + ' · ' + cols.length + ' column' + (cols.length === 1 ? '' : 's') + ' · ' + d.meta.heading;

  var tp = $('previewTotal');
  if (d.meta.totalPrice === null || d.meta.totalPrice === undefined) tp.hidden = true;
  else { tp.hidden = false; tp.innerHTML = 'Total price of the selected orders: <b>\u20B9 ' + Number(d.meta.totalPrice).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '</b>'; }
          
  var chips = (d.meta.filters.length ? d.meta.filters : ['No filters applied']).map(function (f) { return '<span class="chip">' + esc(f) + '</span>'; });
  if (d.meta.period) chips.unshift('<span class="chip">Period: ' + esc(d.meta.period) + '</span>');
  if (d.meta.statusCounts && d.meta.statusCounts.length) {
    chips.push('<span class="chip lbl">' + esc(d.meta.statusLabel) + ' summary:</span>');
    d.meta.statusCounts.forEach(function (s) { chips.push('<span class="chip st">' + esc(s[0]) + ': <b>' + s[1] + '</b></span>'); });
  }
  $('chips').innerHTML = chips.join('');
  $('grid').tHead.innerHTML = '<tr>' + cols.map(function (c) {
    var arrow = S.sort && S.sort.col === c.id ? (S.sort.dir === 'asc' ? ' ▲' : ' ▼') : '';
    return '<th data-id="' + c.id + '" class="' + (c.type === 'number' ? 'num' : '') + '">' + esc(c.name) + arrow + '</th>';
  }).join('') + '</tr>';
  $('grid').tBodies[0].innerHTML = d.rows.length ? d.rows.map(function (r) {
    return '<tr>' + r.map(function (v, i) {
      var c = cols[i];
      if (c.type === 'image') return '<td class="imgc" data-url="' + esc(v) + '">' + (v ? '<span class="none">Loading…</span>' : '<span class="none">No image</span>') + '</td>';
      var cls = c.type === 'number' ? 'num' : '';
      if (/status/i.test(c.name)) cls += /pend/i.test(v) ? ' st-pending' : /(complet|done|deliver|closed)/i.test(v) ? ' st-done' : '';
      return '<td class="' + cls + '">' + esc(v) + '</td>';
    }).join('') + '</tr>';
  }).join('') : '<tr><td class="empty" colspan="' + cols.length + '">No orders match these filters. Change or reset the filters and try again.</td></tr>';
  $('pageInfo').textContent = 'Page ' + d.page + ' of ' + d.pages;
  $('prev').disabled = d.page <= 1; $('next').disabled = d.page >= d.pages;
  hydrateImages();
}
function hydrateImages() {
  var cells = [].slice.call(document.querySelectorAll('td.imgc[data-url]')).filter(function (td) { return td.dataset.url; });
  var urls = cells.map(function (td) { return td.dataset.url; });
  ensureImages(urls).then(function () {
    cells.forEach(function (td) {
      var im = S.img[td.dataset.url];
      td.innerHTML = im ? '<img alt="Order image" src="' + im.uri + '">' : '<span class="none">Unavailable</span>';
    });
  });
}
function wirePreview() {
  $('grid').tHead.addEventListener('click', function (e) {
    var th = e.target.closest('th'); if (!th) return; var id = Number(th.dataset.id);
    S.sort = { col: id, dir: S.sort && S.sort.col === id && S.sort.dir === 'asc' ? 'desc' : 'asc' }; S.pdf = null; fetchPage(1);
  });
  $('prev').onclick = function () { fetchPage(S.page - 1); };
  $('next').onclick = function () { fetchPage(S.page + 1); };
  $('pageSize').onchange = function () { S.pageSize = Number($('pageSize').value); if (S.last) fetchPage(1); };
  var tm; $('search').addEventListener('input', function () { clearTimeout(tm); tm = setTimeout(function () { if (!S.last) return; S.search = $('search').value; S.pdf = null; fetchPage(1); }, 450); });
}

// ======================= images =======================
function downsize(uri) {
  return new Promise(function (resolve) {
    var im = new Image();
    im.onload = function () {
      var max = 240, s = Math.min(1, max / Math.max(im.width, im.height)), w = Math.max(1, Math.round(im.width * s)), h = Math.max(1, Math.round(im.height * s));
      var cv = document.createElement('canvas'); cv.width = w; cv.height = h; var cx = cv.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); cx.drawImage(im, 0, 0, w, h);
      resolve({ uri: cv.toDataURL('image/jpeg', 0.8), w: w, h: h });
    };
    im.onerror = function () { resolve(null); }; im.src = uri;
  });
}
function ensureImages(urls, progress) {
  var todo = [], seen = {};
  urls.forEach(function (u) { if (u && !seen[u] && S.img[u] === undefined) { seen[u] = 1; todo.push(u); } });
  var chunks = []; for (var i = 0; i < todo.length; i += 8) chunks.push(todo.slice(i, i + 8));
  var done = 0, next = 0;
  function worker() {
    if (next >= chunks.length) return Promise.resolve();
    var ch = chunks[next++];
    return call('apiImages', ch).then(function (map) {
      return Promise.all(ch.map(function (u) { return map[u] ? downsize(map[u]).then(function (r) { S.img[u] = r || false; }) : (S.img[u] = false); }));
    }).catch(function () { ch.forEach(function (u) { S.img[u] = false; }); }).then(function () { done += ch.length; if (progress) progress(done, todo.length); return worker(); });
  }
  return Promise.all([worker(), worker(), worker()]);
}

// ======================= PDF =======================
function T(s) {
  return String(s == null ? '' : s).replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2022/g, '*').replace(/[^\u0000-\u00FF]/g, '?');
}
function buildPdf(d, imgs) {
  var J = window.jspdf.jsPDF, cols = d.columns, n = cols.length, meta = d.meta, land = n > 5;
  var doc = new J({ orientation: land ? 'landscape' : 'portrait', unit: 'mm', format: 'a4', compress: true });
  var W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 12;
  var DEEP = [16, 66, 42], GREEN = [27, 94, 59], MID = [38, 112, 74], MINT = [241, 247, 243], GOLD = [184, 152, 90], LINE = [213, 228, 218], INK = [40, 48, 44], WHITE = [255, 255, 255];
  function fill(c) { doc.setFillColor(c[0], c[1], c[2]); } function txt(c) { doc.setTextColor(c[0], c[1], c[2]); } function draw(c) { doc.setDrawColor(c[0], c[1], c[2]); }
  var party = T(meta.heading), TOTAL = '{total_pages_count_string}';
  doc.setProperties({ title: party + ' - Order Report', subject: 'Order Report', creator: 'Client Order Report Dashboard' });

  // ---- premium header band (page 1) ----
  fill(DEEP); doc.rect(0, 0, W, 36, 'F');
  fill(MID); doc.circle(W - 8, 0, 22, 'F'); doc.circle(W, 20, 15, 'F'); doc.triangle(0, 36, 0, 20, 16, 36, 'F');
  fill(GOLD); doc.rect(0, 36, W, 1.2, 'F');
  var head = party, fs = 24, maxW = W - 2 * M - (land ? 72 : 64);
  doc.setFont('times', 'bold');
  while (fs > 12) { doc.setFontSize(fs); if (doc.getTextWidth(head) <= maxW) break; fs--; }
  doc.setFontSize(fs);
  if (doc.getTextWidth(head) > maxW) { var base = head; while (base.length > 3 && doc.getTextWidth(base + '...') > maxW) base = base.slice(0, -1); head = base.replace(/\s+$/, '') + '...'; }
  txt(WHITE); doc.text(head, M, 17);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); txt(GOLD); doc.text('ORDER REPORT', M, 26, { charSpace: 2.2 });
  draw(GOLD); doc.setLineWidth(0.6); doc.line(M, 29.8, M + 24, 29.8);
  var pairs = [['GENERATED', meta.generatedOn], ['TOTAL ORDERS', String(d.total)]]; if (meta.period) pairs.push(['REPORT PERIOD', T(meta.period)]);
  var y0 = pairs.length === 3 ? 8 : 12;
  pairs.forEach(function (p, i) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); txt([222, 236, 227]); doc.text(p[0], W - M, y0 + i * 9, { align: 'right' });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); txt(WHITE); doc.text(p[1], W - M, y0 + 4 + i * 9, { align: 'right' });
  });
  // ---- applied filters box ----
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
  var lines = doc.splitTextToSize(T(meta.filters.length ? meta.filters.join('   |   ') : 'None - all matching orders'), W - 2 * M - 8);
  if (lines.length > 4) { lines = lines.slice(0, 4); lines[3] += ' ...'; }
  var sc = meta.statusCounts || [], slines = [];
  if (sc.length) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
    slines = doc.splitTextToSize(T(sc.map(function (s) { return s[0] + ': ' + s[1]; }).join('   |   ')), W - 2 * M - 8);
    if (slines.length > 4) { slines = slines.slice(0, 4); slines[3] += ' ...'; }
  }
  var fh = 9 + lines.length * 3.8, bh = fh + (slines.length ? 5.5 + slines.length * 3.8 : 0);
  fill(MINT); draw(LINE); doc.setLineWidth(0.2); doc.roundedRect(M, 42, W - 2 * M, bh, 1.5, 1.5, 'FD'); fill(GREEN); doc.rect(M, 42, 1.4, bh, 'F');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(7); txt(GREEN); doc.text('APPLIED FILTERS', M + 4.5, 46.4, { charSpace: 0.6 });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); txt(INK); doc.text(lines, M + 4.5, 50.6);
  if (slines.length) {
    draw(LINE); doc.setLineWidth(0.2); doc.line(M + 4.5, 42 + fh - 2.2, W - M - 3, 42 + fh - 2.2);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); txt(GREEN); doc.text(T(meta.statusLabel).toUpperCase() + ' SUMMARY', M + 4.5, 42 + fh + 1.6, { charSpace: 0.6 });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); txt(INK); doc.text(slines, M + 4.5, 42 + fh + 5.8);
  }
  var ys = 42 + bh + 8;
  fill(GREEN); doc.rect(M, ys - 3, 2.6, 2.6, 'F'); doc.setFont('times', 'bold'); doc.setFontSize(11.5); txt(GREEN); doc.text('Order details', M + 5, ys);
  draw(LINE); doc.line(M + 7 + doc.getTextWidth('Order details'), ys - 1.3, W - M, ys - 1.3);

  // ---- table ----
  var IMG = 14, avail = W - 2 * M, weights = cols.map(function (c, i) {
    if (c.type === 'image') return 0;
    var s = 0, k = Math.min(d.rows.length, 200); for (var r = 0; r < k; r++) s += String(d.rows[r][i]).length;
    return Math.min(30, Math.max(6, c.name.length * 0.9, k ? s / k : 0));
  });
  var fixed = cols.reduce(function (a, c) { return a + (c.type === 'image' ? IMG + 6 : 0); }, 0);
  var sumW = weights.reduce(function (a, b) { return a + b; }, 0) || 1, unit = (avail - fixed) / sumW, colStyles = {};
  cols.forEach(function (c, i) {
    colStyles[i] = { cellWidth: c.type === 'image' ? IMG + 6 : Math.max(9, weights[i] * unit), halign: c.type === 'number' ? 'right' : (c.type === 'date' || c.type === 'image' ? 'center' : 'left') };
  });
  var aliasN = 0, aliases = {};
  var body = d.rows.map(function (r) { return r.map(function (v, i) { return cols[i].type === 'image' ? v : T(v); }); });
  function frame() {
    var pn = doc.internal.getCurrentPageInfo().pageNumber;
    if (pn > 1) {
      fill(DEEP); doc.rect(0, 0, W, 9.5, 'F'); fill(GOLD); doc.rect(0, 9.5, W, 0.6, 'F');
      doc.setFont('times', 'bold'); doc.setFontSize(9.5); txt(WHITE); var pt = party; while (pt.length > 3 && doc.getTextWidth(pt) > W * 0.6) pt = pt.slice(0, -2); doc.text(pt, M, 6.4);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7); txt(GOLD); doc.text('ORDER REPORT', W - M, 6.2, { align: 'right', charSpace: 1 });
    }
    draw(LINE); doc.setLineWidth(0.25); doc.line(M, H - 11, W - M, H - 11); fill(GOLD); doc.rect(M, H - 11.4, 14, 0.8, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); txt([110, 125, 117]);
    doc.text('Order Report - ' + party + '  |  Generated ' + meta.generatedOn, M, H - 6.5);
    doc.text('Page ' + pn + ' of ' + TOTAL, W - M - 19, H - 6.5);
  }
  doc.autoTable({
    head: [cols.map(function (c) { return T(c.name); })], body: body, startY: ys + 4, theme: 'grid',
    margin: { top: 16, left: M, right: M, bottom: 16 }, rowPageBreak: 'avoid', showHead: 'everyPage',
    styles: { font: 'helvetica', fontSize: n > 9 ? 7 : 8, cellPadding: 2, lineColor: LINE, lineWidth: 0.15, textColor: INK, valign: 'middle', overflow: 'linebreak' },
    headStyles: { fillColor: DEEP, textColor: WHITE, fontStyle: 'bold', lineColor: DEEP },
    alternateRowStyles: { fillColor: MINT }, columnStyles: colStyles,
    didParseCell: function (h) {
      if (h.section !== 'body') return;
      var c = cols[h.column.index], v = String(h.cell.raw == null ? '' : h.cell.raw);
      if (c.type === 'image') { h.cell.text = ['']; h.cell.styles.minCellHeight = IMG + 4; }
      else if (/^order\s*no|style\s*code/i.test(c.name)) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.textColor = GREEN; }
      else if (/status/i.test(c.name)) { if (/pend/i.test(v)) { h.cell.styles.textColor = [163, 90, 0]; h.cell.styles.fontStyle = 'bold'; } else if (/(complet|done|deliver|closed)/i.test(v)) { h.cell.styles.textColor = GREEN; h.cell.styles.fontStyle = 'bold'; } }
      else if (c.type === 'number') h.cell.styles.fontStyle = 'bold';
    },
    didDrawCell: function (h) {
      if (h.section !== 'body' || cols[h.column.index].type !== 'image') return;
      var url = h.cell.raw, im = url && imgs[url], cx = h.cell.x + h.cell.width / 2, cy = h.cell.y + h.cell.height / 2;
      if (im) {
        var sc = Math.min((h.cell.width - 2) / im.w, (h.cell.height - 2) / im.h), dw = im.w * sc, dh = im.h * sc;
        if (!aliases[url]) aliases[url] = 'im' + (++aliasN);
        doc.addImage(im.uri, 'JPEG', cx - dw / 2, cy - dh / 2, dw, dh, aliases[url]);
      } else { doc.setFont('helvetica', 'italic'); doc.setFontSize(6.5); txt([140, 150, 145]); doc.text('No image', cx, cy, { align: 'center', baseline: 'middle' }); }
    },
    didDrawPage: frame
  });
  var endY = doc.lastAutoTable.finalY + 6;
  if (endY < H - 18) { doc.setFont('times', 'italic'); doc.setFontSize(8.5); txt(GREEN); doc.text('End of report - ' + d.total + ' order' + (d.total === 1 ? '' : 's'), W / 2, endY, { align: 'center' }); }
  doc.putTotalPages(TOTAL);
  return doc;
}

// ======================= PDF pipeline (shared by download / e-mail / WhatsApp) =======================
function toB64(buf) { var b = new Uint8Array(buf), s = '', CH = 0x8000; for (var i = 0; i < b.length; i += CH) s += String.fromCharCode.apply(null, b.subarray(i, i + CH)); return btoa(s); }
function saveBuf(buf, name) {
  var blob = new Blob([buf], { type: 'application/pdf' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
function preparePdf() {
  if (!S.last || !S.applied) return Promise.reject({ message: 'Generate the report first.' });
  var sig = JSON.stringify([S.applied, S.search, S.sort]);
  if (S.pdf && S.pdf.sig === sig && Date.now() - S.pdf.at < 300000) return Promise.resolve(S.pdf);
  var data, urls = [];
  loading(true, 'Collecting report data…');
  return call('apiPdfData', buildReq({})).then(function (d) {
    data = d; if (!d.total) throw { message: 'No orders match the current filters, so there is nothing to put in a PDF.' };
    d.columns.forEach(function (c, i) { if (c.type === 'image') d.rows.forEach(function (r) { if (r[i]) urls.push(r[i]); }); });
    urls = urls.filter(function (u, i) { return urls.indexOf(u) === i; });
    var lim = S.limits.maxPdfImages;
    if (urls.length > lim) { toast('Only the first ' + lim + ' images are included (limit). Narrow the filters to include all images.', true); urls = urls.slice(0, lim); }
    return ensureImages(urls, function (a, b) { loading(true, 'Loading images ' + a + ' / ' + b + '…'); });
  }).then(function () {
    loading(true, 'Designing PDF…');
    return call('apiFileName', data.meta.partyMode, data.meta.partyName);
  }).then(function (fn) {
    var imgs = {}; urls.forEach(function (u) { if (S.img[u]) imgs[u] = S.img[u]; });
    var doc = buildPdf(data, imgs);
    S.pdf = { sig: sig, at: Date.now(), fileName: fn.fileName, buf: doc.output('arraybuffer'), meta: data.meta, total: data.total };
    return S.pdf;
  }).then(function (p) { loading(false); return p; }, function (e) { loading(false); throw e; });
}
function downloadExcel() {
  if (!requireReport()) return;
  var data; loading(true, 'Preparing Excel…');
  call('apiPdfData', buildReq({})).then(function (d) {
    data = d; if (!d.total) throw { message: 'No orders match the current filters, so there is nothing to export.' };
    return call('apiFileName', d.meta.partyMode, d.meta.partyName);
  }).then(function (fn) {
    var X = window.XLSX; if (!X) throw { message: 'The Excel library could not be loaded. Check your internet connection and reload the page.' };
    var head = data.columns.map(function (c) { return c.name; });
    var body = data.rows.map(function (r) {
      return data.columns.map(function (c, i) {
        var v = r[i]; if (v === null || v === undefined) return '';
        if (c.type === 'number' && v !== '' && !isNaN(Number(String(v).replace(/,/g, '')))) return Number(String(v).replace(/,/g, ''));
        return v;
      });
    });
    var ws = X.utils.aoa_to_sheet([head].concat(body));
    ws['!cols'] = head.map(function (h, i) { var w = String(h).length; body.slice(0, 300).forEach(function (r) { w = Math.max(w, String(r[i]).length); }); return { wch: Math.min(Math.max(w + 2, 8), 50) }; });
    var wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'Orders');
    var name = fn.fileName.replace(/\.pdf$/i, '.xlsx'); X.writeFile(wb, name); toast('Downloaded ' + name);
  }).catch(fail).then(function () { loading(false); });
}
function requireReport() { if (!S.last) { toast('Click “Generate report” first.', true); return false; } return true; }

// ======================= delivery =======================
function partyLabel(m) { return m.partyMode === 'single' ? m.partyName : m.partyMode === 'multiple' ? 'Multiple Clients' : 'Client Order Report'; }
function refreshDeliveryDefaults() {
  var m = S.last.meta, label = partyLabel(m);
  $('emClient').value = m.partyMode === 'none' ? '' : label; $('waClient').value = $('emClient').value;
  $('emTo').value = m.partyMode === 'single' ? m.emails.slice(0, 3).join(', ') : '';
  $('emChips').innerHTML = m.emails.length > 1 || m.partyMode === 'multiple' ? m.emails.map(function (e) { return '<button type="button" class="chip" data-mail="' + esc(e) + '">+ ' + esc(e) + '</button>'; }).join('') : '';
  $('emSubject').value = 'Order Details Report – ' + label;
  $('emBody').value = 'Dear Team,\n\nHere is your orders details.\n\nPlease find the attached PDF report containing your order details for your reference.\n\nRegards,\n' + titleCase(S.user.split('@')[0]);
  $('waMsg').value = 'Dear Team,\n\nHere is your orders details. Please find the order report attached for your reference.';
}
var EMAIL_RE = /^[A-Za-z0-9._%+\-']+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$/;
function checkEmails(v, label, req) {
  var l = v.split(/[;,\s]+/).filter(Boolean);
  if (req && !l.length) throw { message: label + ' is required.' };
  l.forEach(function (a) { if (!EMAIL_RE.test(a)) throw { message: label + ': "' + a + '" is not a valid e-mail address.' }; });
  return l;
}
function sendMail() {
  if (S.sending || !requireReport()) return;
  var to, cc;
  try { to = checkEmails($('emTo').value, 'Recipient e-mail', true); cc = checkEmails($('emCc').value, 'CC', false);
    if (!$('emSubject').value.trim()) throw { message: 'Subject is required.' }; if (!$('emBody').value.trim()) throw { message: 'Message is required.' }; } catch (e) { return fail(e); }
  S.sending = true; $('btnSendMail').disabled = true;
  preparePdf().then(function (p) {
    return confirmDialog('Send this e-mail?', '<dl><dt>From</dt><dd>' + esc(S.user) + '</dd><dt>To</dt><dd>' + esc(to.join(', ')) + '</dd>' + (cc.length ? '<dt>CC</dt><dd>' + esc(cc.join(', ')) + '</dd>' : '') +
      '<dt>Subject</dt><dd>' + esc($('emSubject').value) + '</dd><dt>Attachment</dt><dd>' + esc(p.fileName) + '</dd></dl>').then(function (ok) {
      if (!ok) return null;
      loading(true, 'Sending e-mail from your account…');
      return call('apiSendEmail', { requestId: S.reqId, to: to.join(', '), cc: cc.join(', '), subject: $('emSubject').value, message: $('emBody').value, fileName: p.fileName, pdfBase64: toB64(p.buf) });
    });
  }).then(function (r) { if (r) { S.reqId = newId(); toast('E-mail sent from ' + r.sentFrom + ' to ' + r.to.join(', ') + '.'); } })
    .catch(fail).then(function () { loading(false); S.sending = false; $('btnSendMail').disabled = false; });
}
function waInputs() { return { countryCode: $('waCc').value, number: $('waNum').value, message: $('waMsg').value }; }
function waGo() {
  if (!requireReport()) return;
  var w = null, link;
  call('apiWhatsAppLink', waInputs()).then(function (l) {
    link = l; w = window.open('about:blank', '_blank'); return preparePdf();
  }).then(function (p) {
    saveBuf(p.buf, p.fileName);
    if (w) w.location.href = link.url;
    $('waFallback').hidden = false;
    $('waFallback').innerHTML = 'PDF <b>' + esc(p.fileName) + '</b> downloaded. ' + (w ? 'WhatsApp is opening for ' : 'Your browser blocked the new tab. <a href="' + esc(link.url) + '" target="_blank" rel="noopener">Open WhatsApp chat with ') + esc(link.number) + (w ? '' : '</a> ') +
      '. <b>The report has not been sent yet</b> – attach the downloaded PDF with the paperclip button in WhatsApp and press send.';
    toast('PDF downloaded. Attach it in WhatsApp to send – nothing has been sent automatically.');
  }).catch(function (e) { if (w) w.close(); fail(e); });
}
function waCloud() {
  if (!requireReport()) return;
  var inp = waInputs(); call('apiWhatsAppLink', inp).then(function (l) {
    return preparePdf().then(function (p) {
      return confirmDialog('Send via WhatsApp Business?', '<dl><dt>To</dt><dd>' + esc(l.number) + '</dd><dt>File</dt><dd>' + esc(p.fileName) + '</dd></dl>').then(function (ok) {
        if (!ok) return null; loading(true, 'Sending via WhatsApp Business API…');
        return call('apiWhatsAppCloud', { countryCode: inp.countryCode, number: inp.number, message: inp.message, fileName: p.fileName, pdfBase64: toB64(p.buf) });
      });
    });
  }).then(function (r) { if (r) toast('Sent to ' + r.sentTo + ' via WhatsApp Business API.'); }).catch(fail).then(function () { loading(false); });
}

// ======================= boot =======================
function resetReport() {
  S.sel = S.defaults.slice(); S.applied = null; S.last = null; S.pdf = null; S.sort = null; S.search = ''; $('search').value = '';
  renderColumns(); renderFilters(); $('dirty').hidden = true; $('chips').innerHTML = '';
  $('grid').tHead.innerHTML = ''; $('grid').tBodies[0].innerHTML = ''; $('pageInfo').textContent = ''; $('statMatch').textContent = '–';
  $('previewSub').textContent = 'Click “Generate report” to see the preview.'; $('panelEmail').hidden = $('panelWa').hidden = true; $('waFallback').hidden = true;
}
function applyInit(d) {
  S.meta = { columns: d.columns }; S.filterIds = d.filterColumns; S.defaults = d.defaultColumns; S.user = d.user; S.limits = d.limits; S.sel = d.defaultColumns.slice();
  $('statTotal').textContent = d.totalRows; $('statDate').textContent = d.today; $('sendFrom').textContent = d.user;
  $('btnWaCloud').hidden = !d.whatsappCloud;
  if (d.warnings && d.warnings.length) { $('warn').hidden = false; $('warn').textContent = d.warnings.join(' '); } else $('warn').hidden = true;
  renderColumns(); renderFilters();
}
function boot() {
  wireColumns(); wireFilters(); wirePreview();
  $('btnApply').onclick = generate; $('btnGenerate').onclick = generate; $('btnReset').onclick = resetReport;
  $('btnRefresh').onclick = function () { loading(true, 'Reloading from sheet…'); call('apiRefresh').then(function (d) { var keep = S.sel.filter(function (id) { return d.columns.some(function (c) { return c.id === id; }); }); applyInit(d); S.sel = keep.length ? keep : S.sel; renderColumns(); S.last = null; $('dirty').hidden = true; toast('Data reloaded.'); }).catch(fail).then(function () { loading(false); }); };
  $('btnExcel').onclick = downloadExcel;
  $('btnPdf').onclick = function () { if (!requireReport()) return; preparePdf().then(function (p) { saveBuf(p.buf, p.fileName); toast('Downloaded ' + p.fileName); }).catch(fail); };
  $('btnEmail').onclick = function () { if (!requireReport()) return; $('panelWa').hidden = true; $('panelEmail').hidden = false; $('panelEmail').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  $('btnWa').onclick = function () { if (!requireReport()) return; $('panelEmail').hidden = true; $('panelWa').hidden = false; $('panelWa').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  $('emChips').addEventListener('click', function (e) { var b = e.target.closest('[data-mail]'); if (!b) return; var cur = $('emTo').value.split(/[;,\s]+/).filter(Boolean); if (cur.indexOf(b.dataset.mail) < 0) cur.push(b.dataset.mail); $('emTo').value = cur.join(', '); });
  $('btnSendMail').onclick = sendMail; $('btnWaGo').onclick = waGo; $('btnWaCloud').onclick = waCloud;
  loading(true, 'Reading columns from “Dashboard For Client”…');
  call('apiInit').then(applyInit).catch(function (e) { $('warn').hidden = false; $('warn').textContent = e.message; fail(e); }).then(function () { loading(false); });
}
boot();  // scripts are loaded after sign-in, DOM is ready
})();
