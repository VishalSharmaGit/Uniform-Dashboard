/* Generic read-only table views (All Orders, Update FMS). Newest first, searchable filters, paging, sorting. */
(function () {
  'use strict';
  var UF = window.UF, BLANK = '(Blank)';
  var DEFS = [
    { id: 'allOrdersTab', key: 'allorders', title: 'All Orders', src: 'Form responses 1',
      hide: [/^fabric$/i, /^sizes?$/i, /process\s*required/i, /due\s*date\s*month/i, /^dispatched$/i, /client\s*e-?mail/i, /^categor/i, /price\s*per\s*piece/i, /sap\s*code/i, /item\s*code/i] },
    { id: 'fmsDbTab', key: 'fmsdb', title: 'Update FMS', src: 'DB_Format', mine: true, emptyMsg: 'No task assigned to You.',
      order: [['Unique Key', /unique\s*key/i], ['Planned', /^planned/i], ['Client Name', /client\s*name|^party/i], ['Style Code', /style\s*code/i], ['Step', /^step$/i], ['Quantity', /^(quantity|qty)$/i], ['Delivery Date', /delivery\s*date/i], ['Link', /link/i]] }
  ];
  DEFS.splice(2, 0, { id: 'fabricTab', key: 'fabric', title: 'Fabric Issue / Purchase', src: 'Fabric issue /Purchase',
    blankWhere: /fabric\s*available/i, need: ['Unique Order', 'Order No'], actionLabel: 'Update Status',
    inventoryRule: { status: /inventory\s*status/i, qty: /remaining\s*quantity/i },   // same logic as the FMS FILTER: No, or Yes with remaining quantity above 0
    decorate: function (s) { return UF.fabricDecorate ? UF.fabricDecorate(s) : s; }, onAction: function (uo, info) { if (UF.fabricOpen) UF.fabricOpen(uo, info); },
    order: [['Order Enter Date', /order\s*enter\s*date/i], ['Unique Order', /^unique\s*order/i], ['Order No', /^order\s*no/i], ['Client Name', /client\s*name|^party/i], ['Style Code', /style\s*code/i], ['Fabric', /^fabric$/i], ['Color', /^colou?r$/i],
      ['Actual Order Received Date', /actual\s*order\s*received/i], ['Delivery Date', /^delivery\s*date/i], ['Remaining Qty', /remaining\s*(qty|quantity)/i], ['First Action Date', /first\s*action/i],
      ['Current Status', /current\s*status/i], ['Expected Total Days', /expected\s*total/i]] , actionVirtual: true });
  var FILTERS = [{ label: 'Client Name', re: /client|party/i }, { label: 'Status', re: /status/i }, { label: 'Category', re: /categor/i }];
  var DT = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}):\d{2})?$/;
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(n) { return Number(n || 0).toLocaleString('en-IN'); }
  function show(v) {
    if (v === null || v === undefined) return '';
    var s = String(v).replace(/\u00a0/g, ' ').trim(), m = DT.exec(s);
    return m ? m[3] + '/' + m[2] + '/' + m[1] + (m[4] ? ' ' + m[4] : '') : s;
  }
  function skey(v) { return typeof v === 'number' ? v : String(v == null ? '' : v).toLowerCase(); }

  function build(def) {
    var sec = document.getElementById(def.id); if (!sec) return;
    sec.innerHTML =
      '<div class="card-head"><div><h2>' + esc(def.title) + '</h2><p class="muted" data-r="meta">Loading...</p></div>' +
      '<div class="row"><button type="button" class="btn ghost sm" data-r="reset">Reset</button><button type="button" class="btn primary sm" data-r="refresh">Refresh</button></div></div>' +
      '<div class="notice" data-r="warn" hidden></div>' +
      '<div class="dash-filters"><label>Search<input type="search" data-r="q" placeholder="Search any column..."></label><span data-r="fsel" style="display:contents"></span>' +
      '<label>Rows per page<select data-r="size"><option>25</option><option selected>50</option><option>100</option><option>200</option></select></label></div>' +
      (def.inventoryRule ? '<div class="dash-filters"><label>Why is an order not shown? Type its Unique Order<input type="search" data-r="why" placeholder="e.g. UN/716"></label></div><p class="notice" data-r="whyOut" hidden></p>' : '') +
      '<div class="stats" style="margin-bottom:18px"><div class="stat"><span>Rows</span><b data-r="count">0</b></div><div class="stat"><span>Total in sheet</span><b data-r="total">0</b></div></div>' +
      '<div class="table-wrap sv" style="max-height:600px"><table><thead></thead><tbody><tr><td class="empty">Loading...</td></tr></tbody></table></div>' +
      '<div class="pager"><button type="button" class="btn ghost sm" data-r="prev">Previous</button><span class="muted" data-r="info"></span><button type="button" class="btn ghost sm" data-r="next">Next</button></div>';
    var $ = function (r) { return sec.querySelector('[data-r="' + r + '"]'); };
    var RAW = null, prepMissing = [], hidden = { available: 0, waiting: 0, zero: 0 }, D = null, loaded = false, stale = false, page = 1, sort = { col: -1, dir: 'desc' }, fsel = [];
    UF.enhanceSelect($('size'));

    function prep(sheet) {
      var cols = [], missing = [], hasData = function (i) { return sheet.rows.some(function (r) { return String(r[i] == null ? '' : r[i]).trim() !== ''; }); };
      if (def.order) {                      // show exactly these columns, in this order
        var used = {};
        def.order.forEach(function (o) {
          var f = -1; sheet.headers.forEach(function (h, i) { if (f < 0 && !used[i] && o[1].test(String(h || '').trim())) f = i; });
          if (f < 0) { missing.push(o[0]); return; } used[f] = 1; cols.push({ label: o[0], idx: f });
        });
      } else {
        sheet.headers.forEach(function (h, i) {
          h = String(h || '').trim(); if (!h) return;
          if ((def.hide || []).some(function (re) { return re.test(h); })) return;
          if (hasData(i)) cols.push({ label: h, idx: i });
        });
      }
      var src = sheet.rows; hidden = { available: 0, waiting: 0, zero: 0 };
      if (def.need) {                       // ignore formula-only rows that have no order
        var ni = cols.filter(function (c) { return def.need.indexOf(c.label) >= 0; }).map(function (c) { return c.idx; });
        if (ni.length) src = src.filter(function (r) { return ni.some(function (i) { return String(r[i] == null ? '' : r[i]).trim() !== ''; }); });
      }
      if (def.blankWhere) {                 // keep only rows where this column is empty (Fabric Available Date)
        var bi = -1; sheet.headers.forEach(function (h, i) { if (bi < 0 && def.blankWhere.test(String(h || '').trim())) bi = i; });
        if (bi < 0) missing.push('Fabric Available Date (row filter not applied)');
        else { var before = src.length; src = src.filter(function (r) { return String(r[bi] == null ? '' : r[bi]).trim() === ''; }); hidden.available = before - src.length; }
      }
      if (def.inventoryRule) {              // first step is done by someone else: show only Inventory Status = "No", or "Yes" with Remaining Quantity > 0
        var si = -1, qi = -1;
        sheet.headers.forEach(function (h, i) {
          h = String(h || '').trim();
          if (si < 0 && def.inventoryRule.status.test(h)) si = i; if (qi < 0 && def.inventoryRule.qty.test(h)) qi = i;
        });
        if (si < 0 || qi < 0) missing.push('Inventory Status / Remaining Quantity (If yes) (inventory filter not applied)');
        else src = src.filter(function (r) {
          var s = String(r[si] == null ? '' : r[si]).trim().toLowerCase(), q = Number(String(r[qi] == null ? '' : r[qi]).replace(/,/g, ''));
          if (s === 'no' || (s === 'yes' && q > 0)) return true;
          if (s === 'yes') hidden.zero++; else hidden.waiting++;           // blank / anything else = no response yet
          return false;
        });
      }
      if (def.actionVirtual && def.actionLabel) cols.push({ label: def.actionLabel, idx: -1 });
      prepMissing = missing;
      var rows = src.map(function (r, n) {
        return { n: n, c: cols.map(function (c) { return show(r[c.idx]); }), k: cols.map(function (c) { return skey(r[c.idx]); }) };
      });
      rows.forEach(function (r) { r.text = r.c.join(' \u0001 ').toLowerCase(); });
      var byN = {}; rows.forEach(function (r) { byN[r.n] = r; });
      var ts = -1; cols.forEach(function (c, i) { if (ts < 0 && /^timestamp$/i.test(c.label)) ts = i; });
      if (ts < 0) cols.forEach(function (c, i) { if (ts < 0 && rows.length && DT.test(String(src[0][c.idx] || ''))) ts = i; });
      return { cols: cols, rows: rows, ts: ts, byN: byN };
    }
    function buildFilters() {
      var holder = $('fsel'), old = fsel.map(function (f) { return f.el.value; }), used = {};
      holder.innerHTML = ''; fsel = [];
      FILTERS.forEach(function (f, n) {
        var ci = -1; D.cols.forEach(function (c, i) { if (ci < 0 && !used[i] && f.re.test(c.label)) ci = i; });
        if (ci < 0) return; used[ci] = 1;
        var vals = {}, blank = false; D.rows.forEach(function (r) { var v = r.c[ci]; if (v) vals[v] = 1; else blank = true; });
        var list = Object.keys(vals).sort(function (a, b) { return a.localeCompare(b); });
        if (!list.length || list.length > 800) return;
        var lab = document.createElement('label'); lab.appendChild(document.createTextNode(D.cols[ci].label));
        var s = document.createElement('select'); s.innerHTML = '<option value="">All</option>' + (blank ? '<option value="' + BLANK + '">' + BLANK + '</option>' : '') +
          list.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('');
        lab.appendChild(s); holder.appendChild(lab); UF.enhanceSelect(s);
        var prev = old[fsel.length]; if (prev && (prev === BLANK || vals[prev])) s.value = prev;
        s.addEventListener('change', function () { page = 1; render(); });
        fsel.push({ el: s, col: ci });
      });
    }
    function filtered() {
      var q = $('q').value.trim().toLowerCase();
      return D.rows.filter(function (r) {
        for (var i = 0; i < fsel.length; i++) { var v = fsel[i].el.value; if (v && (v === BLANK ? r.c[fsel[i].col] !== '' : r.c[fsel[i].col] !== v)) return false; }
        return !q || r.text.indexOf(q) >= 0;
      });
    }
    function render() {
      if (!D) return;
      var rows = filtered(), dir = sort.dir === 'asc' ? 1 : -1, c = sort.col;
      rows.sort(function (a, b) {
        if (c < 0) return (a.n - b.n) * dir;
        var x = a.k[c], y = b.k[c]; if (typeof x !== typeof y) { x = String(x); y = String(y); }
        return (x < y ? -1 : x > y ? 1 : (a.n - b.n)) * dir;
      });
      var size = Number($('size').value) || 50, pages = Math.max(1, Math.ceil(rows.length / size)); if (page > pages) page = pages;
      $('count').textContent = fmt(rows.length); $('total').textContent = fmt(D.rows.length);
      $('prev').disabled = page <= 1; $('next').disabled = page >= pages;
      $('info').textContent = 'Page ' + page + ' of ' + pages;
      var tbl = sec.querySelector('table');
      tbl.tHead.innerHTML = '<tr>' + D.cols.map(function (col, i) { return '<th data-col="' + i + '">' + esc(col.label) + (i === sort.col ? (sort.dir === 'asc' ? ' \u25B2' : ' \u25BC') : '') + '</th>'; }).join('') + '</tr>';
      var slice = rows.slice((page - 1) * size, page * size);
      tbl.tBodies[0].innerHTML = slice.length ? slice.map(function (r) {
        var uoI = -1; D.cols.forEach(function (c, i) { if (c.label === 'Unique Order') uoI = i; });
        return '<tr>' + r.c.map(function (v, i) {
          if (def.actionLabel && D.cols[i].label === def.actionLabel) return '<td>' + (uoI >= 0 && r.c[uoI] ? '<button type="button" class="btn primary sm" data-act="' + r.n + '">Update</button>' : '') + '</td>';
          return '<td title="' + esc(v) + '">' + (/^https?:\/\/\S+$/i.test(v) ? '<a href="' + esc(v) + '" target="_blank" rel="noopener noreferrer">Open</a>' : esc(v)) + '</td>';
        }).join('') + '</tr>';
      }).join('') : '<tr><td colspan="' + Math.max(1, D.cols.length) + '" class="empty">' + (!D.rows.length && def.emptyMsg ? esc(def.emptyMsg) : 'No matching rows.') + '</td></tr>';
    }
    function load() {
      $('meta').textContent = 'Loading data...';
      google.script.run.withSuccessHandler(function (res) {
        if (!res || !res.ok) { $('meta').textContent = (res && res.error) || 'Failed to load.'; return; }
        RAW = res.data; var sheet = def.decorate ? def.decorate(res.data) : res.data;
        if (!sheet.headers.length) { $('meta').textContent = 'The sheet "' + def.src + '" is empty.'; return; }
        D = prep(sheet); loaded = true; stale = false;
        if (sort.col < 0 || sort.col >= D.cols.length) sort = { col: D.ts, dir: 'desc' };
        buildFilters();
        var w = sec.querySelector('[data-r="warn"]'); w.textContent = prepMissing.length ? 'Column(s) not found in the sheet: ' + prepMissing.join(', ') + '.' : ''; w.hidden = !prepMissing.length;
        $('meta').textContent = 'Source: ' + def.src + ' \u2022 Newest first \u2022 Updated: ' + UF.Utilities.formatDate(new Date(), window.UF_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm') +
          (def.inventoryRule ? ' \u2022 Not shown: ' + hidden.available + ' already available, ' + hidden.waiting + ' waiting for the inventory check (no No / Yes answer), ' + hidden.zero + ' Yes with quantity 0' : '');
        if (def.mine && sheet.missingEmailColumn) $('meta').textContent = 'The "Final Doer Email" column was not found in the sheet, so no tasks can be matched to you.';
        else if (def.mine) $('meta').textContent = D.rows.length ? 'Your tasks (matched to ' + UF.user + ') \u2022 Newest first \u2022 Updated: ' + UF.Utilities.formatDate(new Date(), window.UF_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm') : 'No task assigned to You.';
        render();
      }).withFailureHandler(function (e) { $('meta').textContent = (e && e.message) || 'Error loading data.'; }).apiSheetData(def.key);
    }
    function explain() {                    // answers "why is this order not in the list?" from the same data the list uses
      var out = $('whyOut'), q = String($('why').value || '').trim().toLowerCase();
      if (!q) { out.hidden = true; return; }
      out.hidden = false;
      if (!RAW) { out.textContent = 'Data is still loading...'; return; }
      var H = RAW.headers || [], idx = function (re) { for (var i = 0; i < H.length; i++) if (re.test(String(H[i]).trim())) return i; return -1; };
      var cu = idx(/^unique\s*order/i), ci = idx(def.inventoryRule.status), cq = idx(def.inventoryRule.qty), ca = idx(def.blankWhere);
      var get = function (r, i) { return i < 0 || r[i] == null ? '' : String(r[i]).trim(); };
      var rows = RAW.rows.filter(function (r) { return cu >= 0 && get(r, cu).toLowerCase() === q; });
      if (!rows.length) { out.textContent = '"' + q.toUpperCase() + '" is not in the data the app received from the sheet (' + RAW.rows.length + ' rows, copied ' + (RAW.synced_at ? UF.Utilities.formatDate(new Date(RAW.synced_at), window.UF_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm') : 'at an unknown time') + '). If it is in the sheet, the sync has not copied it yet: open Apps Script > Executions and check the latest syncAll run.'; return; }
      var r = rows[0], act = (RAW.actions || []).filter(function (a) { return String(a.unique_order).trim().toLowerCase() === q; })[0];
      var inv = get(r, ci), qty = get(r, cq), sav = get(r, ca), why = [];
      var avail = act && act.fabric_available_at ? 'the saved update in the app' : (!RAW.keyed && sav ? 'the Fabric sheet' : '');
      if (avail) why.push('it already has a Fabric Available Date (from ' + avail + ')');
      var s = inv.toLowerCase(), n = Number(qty.replace(/,/g, ''));
      if (!(s === 'no' || (s === 'yes' && n > 0))) why.push('Inventory Status is "' + (inv || 'blank') + '"' + (s === 'yes' ? ' with Remaining Quantity ' + (qty || 'blank') : '') + ', so the first step is not done yet');
      out.innerHTML = 'Found ' + rows.length + ' row(s). Inventory Status: <b>' + esc(inv || 'blank') + '</b> \u2022 Remaining Quantity: <b>' + esc(qty || 'blank') + '</b> \u2022 Fabric Available Date in sheet: <b>' + esc(sav || 'blank') + '</b> \u2022 Saved update in app: <b>' +
        (act ? esc(act.current_status) + (act.fabric_available_at ? ' (available date set)' : '') : 'none') + '</b>. ' +
        (why.length ? 'It is hidden because ' + esc(why.join(' and ')) + '.' : 'It should be in the list. If you do not see it, clear Search and the filters, then press Refresh.');
    }
    if ($('why')) $('why').addEventListener('input', explain);
    $('q').addEventListener('input', function () { page = 1; render(); });
    $('size').addEventListener('change', function () { page = 1; render(); });
    $('refresh').addEventListener('click', function () { if (UF.syncNow) UF.syncNow([def.key]); load(); });
    $('reset').addEventListener('click', function () { $('q').value = ''; fsel.forEach(function (f) { f.el.value = ''; }); sort = { col: D ? D.ts : -1, dir: 'desc' }; page = 1; render(); });
    sec.querySelector('table').tBodies[0].addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b || !def.onAction) return;
      var row = D.byN[b.dataset.act], info = {}, uo = '';
      D.cols.forEach(function (c, i) { info[c.label] = row.c[i]; if (c.label === 'Unique Order') uo = row.c[i]; });
      def.onAction(uo, info);
    });
    $('prev').addEventListener('click', function () { page--; render(); });
    $('next').addEventListener('click', function () { page++; render(); });
    sec.querySelector('table').tHead.addEventListener('click', function (e) {
      var th = e.target.closest('th'); if (!th) return; var c = Number(th.dataset.col);
      sort = { col: c, dir: sort.col === c && sort.dir === 'desc' ? 'asc' : 'desc' }; page = 1; render();
    });
    document.querySelectorAll('.main-tab[data-tab="' + def.id + '"]').forEach(function (b) { b.addEventListener('click', function () { if (!loaded || stale) load(); }); });
    UF.onSync = UF.onSync || {};
    UF.onSync[def.key] = function () { if (!sec.hidden) load(); else stale = true; };
  }
  DEFS.forEach(build);
})();
