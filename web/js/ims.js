/* Uniform IMS - stock register (moved from the Apps Script app). Data lives in Supabase tables ims_items / ims_master. */
(function () {
  'use strict';
  var UF = window.UF, sb = UF.sb, sec = document.getElementById('imsTab'); if (!sec) return;
  var FLOORS = ['Ground Floor', 'First Floor', 'Second Floor'];
  var stats = {}, sum = {}, items = [], master = { clients: [], styles: [], categories: [], subCategories: [], colors: [] }, view = 'overview', loaded = false, refreshT = null;

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function toast(msg, err) {
    var t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg;
    $('toasts').appendChild(t); setTimeout(function () { t.remove(); }, 3800);
  }
  function busy(on, msg) { $('loader').hidden = !on; if (msg) $('loaderMsg').textContent = msg; }
  function bal(n) { return Number(n) || 0; }
  function badge(n) { return n === 0 ? 'red' : n <= 5 ? 'orange' : 'green'; }
  function dash(v) { return v && v !== '-' ? esc(v) : '-'; }
  function thumb(url) {
    if (!url || url === '-') return '';
    var m = /drive\.google\.com|docs\.google\.com/.test(url) ? url.match(/[-\w]{25,}/) : null;
    return m ? 'https://drive.google.com/thumbnail?id=' + m[0] + '&sz=w400' : url;
  }
  function imgCell(url) {
    var t = thumb(url);
    return t && /^https:\/\//i.test(url) ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"><img class="ims-img" loading="lazy" src="' + esc(t) + '" alt=""></a>' : '-';
  }

  sec.innerHTML =
    '<div class="card-head"><div><h2>Uniform IMS</h2><p class="muted" id="imsMeta">Loading stock...</p></div>' +
    '<div class="row"><button type="button" class="btn ghost sm" id="imsMasterBtn">Import lists</button>' +
    '<button type="button" class="btn ghost sm" id="imsRefresh">Refresh</button><button type="button" class="btn primary sm" id="imsAddBtn">+ Add New Style</button></div></div>' +
    '<div class="stats" style="margin-bottom:16px;flex-wrap:wrap"><div class="stat"><span>Total items in stock</span><b id="imsKTotal">0</b></div>' +
    '<div class="stat"><span>Unique styles</span><b id="imsKStyles">0</b></div><div class="stat"><span>Low stock alerts</span><b id="imsKLow">0</b></div><div class="stat"><span id="imsKOutL">Stock out (all time)</span><b id="imsKOut">0</b></div></div>' +
    '<div class="ims-tabs"><button type="button" class="btn sm active" data-v="overview">Overview</button><button type="button" class="btn sm" data-v="manage">Manage Stock</button></div>' +
    '<div id="imsOverview"><div class="dash-filters"><label>Client<input type="search" id="oC" placeholder="Filter by client..."></label>' +
    '<label>Floor<select id="oF"><option value="">All Floors</option>' + FLOORS.map(function (f) { return '<option>' + f + '</option>'; }).join('') + '</select></label>' +
    '<label>Category<input type="search" id="oK" placeholder="Filter by category..."></label>' +
    '<label>Stock movement from<input type="date" id="oFrom"></label><label>To<input type="date" id="oTo"></label>' +
    '<label class="chk"><input type="checkbox" id="oOnly"> Only styles with stock out</label></div>' +
    '<div class="table-wrap" style="max-height:600px"><table><thead><tr><th>Image</th><th>Client Name</th><th>Style Code</th><th>Category</th><th>Sub Category</th><th>Color</th><th>Sizes</th><th>Floor</th><th>Last Entry</th><th>Last Stock Out</th><th class="num" id="oOutTh">Stock Out (all time)</th><th class="num">Available Balance</th></tr></thead><tbody id="oBody"></tbody></table></div></div>' +
    '<div id="imsManage" hidden><div class="dash-filters"><label>Client<input type="search" id="mC" placeholder="Filter by client..."></label>' +
    '<label>Style Code<input type="search" id="mS" placeholder="Filter by style code..."></label><label>Category<select id="mK"><option value="">All Categories</option></select></label></div>' +
    '<div class="table-wrap" style="max-height:600px"><table><thead><tr><th>Image</th><th>Client Name</th><th>Style Code</th><th>Category</th><th>Color</th><th>Sizes</th><th>Floor</th><th>Last Entry</th><th>Last Stock Out</th><th class="num">Available Stock</th><th>Action (Qty)</th></tr></thead><tbody id="mBody"></tbody></table></div></div>' +
    '<div class="ims-modal" id="imsModal" hidden><div class="ims-box glass"><div class="card-head"><h2>Add New Style</h2><button type="button" class="btn ghost sm" id="imsClose">Close</button></div>' +
    '<form id="imsForm" autocomplete="off"><div class="ims-grid">' +
    '<label>Client Name<input list="dlClients" id="fClient" placeholder="Type or pick a client"></label>' +
    '<label>Style Code *<input list="dlStyles" id="fStyle" placeholder="Type or pick a style code" required></label>' +
    '<label>Category<input list="dlCategories" id="fCat" placeholder="Type or pick"></label>' +
    '<label>Sub Category<input list="dlSub" id="fSub" placeholder="Type or pick"></label>' +
    '<label>Quantity (initial stock) *<input type="number" id="fQty" min="1" step="any" required placeholder="0"></label>' +
    '<label>Color<input list="dlColors" id="fColor" placeholder="Type or pick"></label>' +
    '<label>Fabric<input type="text" id="fFabric" placeholder="e.g. Cotton"></label><label>Sizes<input type="text" id="fSizes" placeholder="e.g. S, M, L, XL"></label>' +
    '<label>Which Box<input type="text" id="fBox" placeholder="e.g. Box A1"></label>' +
    '<label>Floor<select id="fFloor"><option value="">Select Floor</option>' + FLOORS.map(function (f) { return '<option>' + f + '</option>'; }).join('') + '</select></label>' +
    '<label style="grid-column:1/-1">Upload Image<input type="file" id="fImg" accept="image/*"></label>' +
    '<div style="grid-column:1/-1" id="fPrevWrap" hidden><img id="fPrev" class="ims-prev" alt="Preview"></div></div>' +
    '<button type="submit" class="btn primary lg" style="margin-top:14px;width:100%">Save to Inventory</button></form>' +
    '<datalist id="dlClients"></datalist><datalist id="dlStyles"></datalist><datalist id="dlCategories"></datalist><datalist id="dlSub"></datalist><datalist id="dlColors"></datalist></div></div>' +
    '<div class="ims-modal" id="imsMasterModal" hidden><div class="ims-box glass"><div class="card-head"><h2>Import dropdown lists</h2><button type="button" class="btn ghost sm" id="imsMasterClose">Close</button></div>' +
    '<p class="muted">One-time step to bring over the client, style code, category, sub-category and colour lists from the old IMS app. Open the <b>old IMS web app</b>, press F12, open the Console, run this and paste the copied text below:</p>' +
    '<pre class="ims-code">copy(JSON.stringify({clients:clientNamesList,styles:styleCodesList,categories:categoryList,subCategories:subCategoryList,colors:colorList}))</pre>' +
    '<textarea id="imsMasterText" rows="6" placeholder="Paste the copied JSON here"></textarea><div class="row end" style="margin-top:10px"><button type="button" class="btn primary" id="imsMasterGo">Import</button></div></div></div>';

  ['imsModal', 'imsMasterModal'].forEach(function (id) { document.body.appendChild($(id)); });   // fixed overlays must live outside the glass card

  function fillLists() {
    var map = { dlClients: 'clients', dlStyles: 'styles', dlCategories: 'categories', dlSub: 'subCategories', dlColors: 'colors' };
    Object.keys(map).forEach(function (id) {
      var set = {}; master[map[id]].forEach(function (v) { set[v] = 1; });
      items.forEach(function (i) {
        var v = { clients: i.client_name, styles: i.style_code, categories: i.category, subCategories: i.sub_category, colors: i.color }[map[id]];
        if (v && v !== '-') set[v] = 1;
      });
      $(id).innerHTML = Object.keys(set).sort(function (a, b) { return a.localeCompare(b); }).map(function (v) { return '<option value="' + esc(v) + '">'; }).join('');
    });
    var cur = $('mK').value, cats = {}; master.categories.forEach(function (v) { cats[v] = 1; }); items.forEach(function (i) { if (i.category && i.category !== '-') cats[i.category] = 1; });
    $('mK').innerHTML = '<option value="">All Categories</option>' + Object.keys(cats).sort().map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('');
    $('mK').value = cur;
  }
  function fmtDt(iso) { return iso ? UF.Utilities.formatDate(new Date(iso), window.UF_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm') : '-'; }
  function lastIn(i) { return (stats[i.row_id] && stats[i.row_id].last_in) || i.created_at; }
  function outOf(i) { return (sum[i.row_id] && sum[i.row_id].out) || 0; }
  function rangeText() { var f = $('oFrom').value, t = $('oTo').value; return f || t ? '(' + (f || '...') + ' to ' + (t || '...') + ')' : '(all time)'; }
  async function loadStats() {              // last entry / last stock out per style + stock out inside the chosen dates
    try {
      var rows = await fetchAll('ims_last_dates', 'row_id,last_in,last_out'); stats = {}; rows.forEach(function (x) { stats[x.row_id] = x; });
      await loadSum();
    } catch (e) { $('imsMeta').textContent = 'Stock dates are not available yet - run supabase/migrations/006_ims_movements.sql (' + (e.message || e) + ')'; }
  }
  async function loadSum() {
    var r = await sb.rpc('ims_movement_summary', { p_from: $('oFrom').value || null, p_to: $('oTo').value || null });
    if (r.error) throw r.error;
    sum = {}; (r.data || []).forEach(function (x) { sum[x.row_id] = { out: Number(x.out_qty) || 0, inn: Number(x.in_qty) || 0 }; });
  }
  function kpis() {
    var total = 0, low = 0; items.forEach(function (i) { var b = bal(i.available_balance); total += b; if (b > 0 && b <= 5) low++; });
    var out = 0; items.forEach(function (i) { out += outOf(i); });
    $('imsKOut').textContent = out.toLocaleString('en-IN'); $('imsKOutL').textContent = 'Stock out ' + rangeText(); $('oOutTh').textContent = 'Stock Out ' + rangeText();
    $('imsKTotal').textContent = total.toLocaleString('en-IN'); $('imsKStyles').textContent = items.length; $('imsKLow').textContent = low;
    $('imsMeta').textContent = 'Newest first \u2022 ' + items.length + ' styles \u2022 Live';
  }
  function has(v, q) { return String(v == null ? '' : v).toLowerCase().indexOf(q) >= 0; }
  function renderOverview() {
    var c = $('oC').value.toLowerCase(), f = $('oF').value, k = $('oK').value.toLowerCase();
    var only = $('oOnly').checked;
    var rows = items.filter(function (i) { return has(i.client_name, c) && (!f || i.floor === f) && has(i.category, k) && (!only || outOf(i) > 0); });
    $('oBody').innerHTML = rows.length ? rows.map(function (i) {
      var b = bal(i.available_balance);
      return '<tr><td>' + imgCell(i.image_url) + '</td><td>' + dash(i.client_name) + '</td><td>' + dash(i.style_code) + '</td><td>' + dash(i.category) + '</td><td>' + dash(i.sub_category) +
        '</td><td>' + dash(i.color) + '</td><td>' + dash(i.sizes) + '</td><td>' + dash(i.floor) + '</td><td>' + fmtDt(lastIn(i)) + '</td><td>' + fmtDt(stats[i.row_id] && stats[i.row_id].last_out) + '</td><td class="num">' + (outOf(i) || '-') + '</td><td class="num"><span class="ims-badge ' + badge(b) + '">' + b + '</span></td></tr>';
    }).join('') : '<tr><td colspan="9" class="empty">No inventory data found.</td></tr>';
  }
  function renderManage() {
    var keep = {}; [].forEach.call(document.querySelectorAll('.ims-qty'), function (x) { if (x.value) keep[x.dataset.id] = x.value; });
    var c = $('mC').value.toLowerCase(), s = $('mS').value.toLowerCase(), k = $('mK').value;
    var rows = items.filter(function (i) { return has(i.client_name, c) && has(i.style_code, s) && (!k || i.category === k); });
    $('mBody').innerHTML = rows.length ? rows.map(function (i) {
      var b = bal(i.available_balance), id = esc(i.row_id);
      return '<tr><td>' + imgCell(i.image_url) + '</td><td>' + dash(i.client_name) + '</td><td>' + dash(i.style_code) + '</td><td>' + dash(i.category) + '</td><td>' + dash(i.color) +
        '</td><td>' + dash(i.sizes) + '</td><td>' + dash(i.floor) + '</td><td>' + fmtDt(lastIn(i)) + '</td><td>' + fmtDt(stats[i.row_id] && stats[i.row_id].last_out) + '</td><td class="num"><span class="ims-badge ' + badge(b) + '">' + b + '</span></td>' +
        '<td><div class="ims-act"><input type="number" class="ims-qty" data-id="' + id + '" min="1" placeholder="Qty" value="' + esc(keep[i.row_id] || '') + '">' +
        '<button type="button" class="btn sm wa" data-act="ADD" data-id="' + id + '" title="Add stock">+</button><button type="button" class="btn sm primary" data-act="OUT" data-id="' + id + '" title="Stock out">&minus;</button></div></td></tr>';
    }).join('') : '<tr><td colspan="9" class="empty">No styles found.</td></tr>';
  }
  function renderAll() { kpis(); fillLists(); renderOverview(); renderManage(); }

  async function fetchAll(table, cols, order) {
    var out = [], from = 0;
    for (;;) {
      var q = sb.from(table).select(cols).range(from, from + 999); if (order) q = q.order(order, { ascending: false });
      var r = await q; if (r.error) throw r.error; out = out.concat(r.data);
      if (r.data.length < 1000) return out; from += 1000;
    }
  }
  async function load() {
    try {
      var res = await Promise.all([fetchAll('ims_items', '*', 'created_at'), fetchAll('ims_master', 'kind,value')]);
      items = res[0]; master = { clients: [], styles: [], categories: [], subCategories: [], colors: [] };
      res[1].forEach(function (m) { if (master[m.kind]) master[m.kind].push(m.value); });
      await loadStats(); loaded = true; renderAll();
    } catch (e) { $('imsMeta').textContent = 'Error loading stock: ' + (e.message || e); }
  }

  /* ---- stock in / out ---- */
  $('mBody').addEventListener('click', async function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var id = b.dataset.id, inp = document.querySelector('.ims-qty[data-id="' + CSS.escape(id) + '"]'), amt = Number(inp && inp.value);
    if (!(amt > 0)) { toast('Please enter a valid quantity greater than 0.', true); return; }
    busy(true, 'Updating stock...');
    var r = await sb.rpc('ims_update_stock', { p_row_id: id, p_amount: amt, p_type: b.dataset.act });
    busy(false);
    if (r.error) { toast('Error: ' + r.error.message, true); return; }
    if (!r.data.success) { toast(r.data.message, true); return; }
    toast(r.data.message); inp.value = '';
    var it = items.filter(function (x) { return x.row_id === id; })[0]; if (it) it.available_balance = r.data.newBalance;
    loadStats().then(function () { kpis(); renderOverview(); renderManage(); });   // refresh the dates and totals
    kpis(); renderOverview(); renderManage();
  });

  /* ---- add style ---- */
  function shrink(file) {   // photos from phones are huge: resize to max 1280px JPEG before upload
    return new Promise(function (res) {
      if (!/^image\/(jpe?g|png|webp)/i.test(file.type)) { res(file); return; }
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var s = Math.min(1, 1280 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
        cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
        cv.toBlob(function (b) { res(b || file); }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { res(file); }; img.src = url;
    });
  }
  function openModal(id) { $(id).hidden = false; document.body.classList.add('ims-open'); }
  function closeModal(id) { $(id).hidden = true; if ($('imsModal').hidden && $('imsMasterModal').hidden) document.body.classList.remove('ims-open'); }
  $('imsAddBtn').onclick = function () { openModal('imsModal'); };
  $('imsClose').onclick = function () { closeModal('imsModal'); };
  $('imsMasterBtn').onclick = function () { openModal('imsMasterModal'); };
  $('imsMasterClose').onclick = function () { closeModal('imsMasterModal'); };
  $('fImg').onchange = function () {
    var f = this.files[0]; if (!f) { $('fPrevWrap').hidden = true; return; }
    $('fPrev').src = URL.createObjectURL(f); $('fPrevWrap').hidden = false;
  };
  $('imsForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var v = function (id) { return $(id).value.trim(); };
    if (!v('fStyle')) { toast('Please enter a Style Code.', true); return; }
    busy(true, 'Saving style...');
    try {
      var imageUrl = '', f = $('fImg').files[0];
      if (f) {
        var blob = await shrink(f), name = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)) + (blob === f ? '.' + (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') : '.jpg');
        var up = await sb.storage.from('ims-images').upload(name, blob, { contentType: blob.type || 'image/jpeg' });
        if (up.error) throw new Error('Image upload failed: ' + up.error.message);
        imageUrl = sb.storage.from('ims-images').getPublicUrl(name).data.publicUrl;
      }
      var p = { clientName: v('fClient'), styleCode: v('fStyle'), category: v('fCat'), subCategory: v('fSub'), quantity: v('fQty'), color: v('fColor'),
        fabric: v('fFabric'), sizes: v('fSizes'), whichBox: v('fBox'), floor: $('fFloor').value, imageUrl: imageUrl };
      var r = await sb.rpc('ims_add_style', { p: p });
      if (r.error) throw r.error;
      if (!r.data.success) throw new Error(r.data.message);
      [['clients', p.clientName, 'clients'], ['styles', p.styleCode, 'styles'], ['categories', p.category, 'categories'], ['subCategories', p.subCategory, 'subCategories'], ['colors', p.color, 'colors']].forEach(function (x) {
        if (x[1] && master[x[2]].indexOf(x[1]) < 0) sb.rpc('ims_add_master', { p_kind: x[0], p_value: x[1] });   // remember new dropdown values
      });
      toast(r.data.message); $('imsForm').reset(); $('fPrevWrap').hidden = true; closeModal('imsModal'); await load();
    } catch (err) { toast(err.message || String(err), true); }
    busy(false);
  });

  /* ---- one-time dropdown import ---- */
  $('imsMasterGo').onclick = async function () {
    var data; try { data = JSON.parse($('imsMasterText').value); } catch (e) { toast('That is not valid JSON. Copy it again from the old app console.', true); return; }
    busy(true, 'Importing lists...');
    var r = await sb.rpc('ims_import_master', { p: data }); busy(false);
    if (r.error) { toast(r.error.message, true); return; }
    toast('Imported ' + r.data + ' new list values.'); $('imsMasterText').value = ''; closeModal('imsMasterModal'); load();
  };

  /* ---- wiring ---- */
  ['oC', 'oK'].forEach(function (id) { $(id).addEventListener('input', renderOverview); });
  $('oOnly').addEventListener('change', renderOverview);
  ['oFrom', 'oTo'].forEach(function (id) { $(id).addEventListener('change', function () { loadSum().then(function () { kpis(); renderOverview(); }, function (e) { toast(e.message || String(e), true); }); }); }); $('oF').addEventListener('change', renderOverview);
  ['mC', 'mS'].forEach(function (id) { $(id).addEventListener('input', renderManage); }); $('mK').addEventListener('change', renderManage);
  UF.enhanceIds(['oF', 'mK']);
  sec.querySelector('.ims-tabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-v]'); if (!b) return; view = b.dataset.v;
    [].forEach.call(sec.querySelectorAll('.ims-tabs .btn'), function (x) { x.classList.toggle('active', x === b); });
    $('imsOverview').hidden = view !== 'overview'; $('imsManage').hidden = view !== 'manage';
  });
  $('imsRefresh').onclick = load;
  document.querySelectorAll('.main-tab[data-tab="imsTab"]').forEach(function (b) { b.addEventListener('click', function () { if (!loaded) load(); }); });
  sb.channel('uf-ims').on('postgres_changes', { event: '*', schema: 'public', table: 'ims_items' }, function () {
    clearTimeout(refreshT); refreshT = setTimeout(function () { if (loaded && $('imsModal').hidden) load(); }, 600);
  }).subscribe();
})();
