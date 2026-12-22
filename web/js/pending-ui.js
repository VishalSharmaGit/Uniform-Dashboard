(function () {
  'use strict';
  var UF = window.UF, MS = {}, D = null, loaded = false, page = 1, sort = { col: 0, dir: 'desc' }, view = [];
  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(n) { return Number(n || 0).toLocaleString('en-IN'); }
  var BLANK = '(Blank)';
  function fill(el, list, cur, hasBlank) {
    var first = el.options[0].textContent;
    el.innerHTML = '<option value="">' + esc(first) + '</option>' + (hasBlank ? '<option value="' + BLANK + '">' + BLANK + '</option>' : '') + list.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('');
    el.value = (list.indexOf(cur) >= 0 || (hasBlank && cur === BLANK)) ? cur : '';
  }
  function inList(list, v) { return !list.length || list.some(function (x) { return x === BLANK ? v === '' : x === v; }); }
  function filtered() {
    var q = $('pendSearch').value.trim().toLowerCase(), cl = MS.client.getValues(), ca = MS.cat.getValues(), st = MS.status.getValues(),
        from = $('pendFrom').value, to = $('pendTo').value;
    return D.rows.filter(function (r) {
      if (!inList(cl, r.client) || !inList(ca, r.cat) || !inList(st, r.status)) return false;
      if ((from || to) && !r.del) return false;
      if (from && r.del < from) return false;
      if (to && r.del > to) return false;
      if (q && r.c.join(' \u0001 ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function render() {
    if (!D) return;
    var rows = filtered(), c = sort.col, dir = sort.dir === 'asc' ? 1 : -1;
    rows.sort(function (a, b) { var x = a.k[c], y = b.k[c]; return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    var size = Number($('pendPageSize').value) || 50, pages = Math.max(1, Math.ceil(rows.length / size));
    if (page > pages) page = pages;
    var orders = {}, qty = 0, rem = 0;
    rows.forEach(function (r) { if (r.order) orders[r.order] = 1; qty += r.qty; rem += r.rem; });
    $('pendOrders').textContent = fmt(Object.keys(orders).length); $('pendRows').textContent = fmt(rows.length);
    $('pendQty').textContent = fmt(qty); $('pendRem').textContent = fmt(rem);
    $('pendTable').tHead.innerHTML = '<tr>' + D.columns.map(function (col, i) {
      var arrow = i === sort.col ? (sort.dir === 'asc' ? ' \u25B2' : ' \u25BC') : '';
      return '<th data-col="' + i + '" class="' + (col.type === 'num' ? 'num' : '') + '">' + esc(col.label) + arrow + '</th>';
    }).join('') + '</tr>';
    var slice = rows.slice((page - 1) * size, page * size);
    $('pendTable').tBodies[0].innerHTML = slice.length ? slice.map(function (r) {
      return '<tr>' + r.c.map(function (v, i) {
        var col = D.columns[i];
        if (col.type === 'link') return '<td>' + (/^https?:\/\//i.test(v) ? '<a href="' + esc(v) + '" target="_blank" rel="noopener noreferrer">Open form</a>' : esc(v)) + '</td>';
        return '<td class="' + (col.type === 'num' ? 'num' : '') + '">' + esc(v) + '</td>';
      }).join('') + '</tr>';
    }).join('') : '<tr><td colspan="' + D.columns.length + '" class="empty">No matching orders found.</td></tr>';
    $('pendPageInfo').textContent = 'Page ' + page + ' of ' + pages + ' \u2022 ' + fmt(rows.length) + ' rows';
    $('pendPrev').disabled = page <= 1; $('pendNext').disabled = page >= pages;
  }
  function load() {
    $('pendMeta').textContent = 'Loading data...';
    google.script.run.withSuccessHandler(function (res) {
      if (!res || !res.ok) { $('pendMeta').textContent = (res && res.error) || 'Failed to load orders.'; return; }
      D = res.data; loaded = true;
      $('pendMeta').textContent = 'Source: Order to be Issued/ Pending \u2022 Updated: ' + D.generatedOn;
      var w = $('pendWarn'); w.textContent = D.warnings.join(' '); w.hidden = !D.warnings.length;
      var hb = function (f) { return D.rows.some(function (r) { return r[f] === ''; }); };
      var withBlank = function (list, f) { return (hb(f) ? [BLANK] : []).concat(list); };
      MS.client.setOptions(withBlank(D.options.clients, 'client')); MS.cat.setOptions(withBlank(D.options.categories, 'cat')); MS.status.setOptions(withBlank(D.options.statuses, 'status'));
      render();
    }).withFailureHandler(function (e) { $('pendMeta').textContent = (e && e.message) || 'Error loading orders.'; }).apiPendingData();
  }
  function reset() {
    ['pendSearch', 'pendFrom', 'pendTo'].forEach(function (id) { $(id).value = ''; });
    Object.keys(MS).forEach(function (k) { MS[k].clear(); });
    page = 1; render();
  }
  function init() {
    document.querySelectorAll('.main-tab[data-tab="pendingTab"]').forEach(function (b) { b.addEventListener('click', function () { if (!loaded) load(); }); });
    var again = function () { page = 1; render(); };
    MS.client = UF.multiSelect($('pendClientMulti'), { all: 'All clients', onChange: again });
    MS.cat = UF.multiSelect($('pendCategoryMulti'), { all: 'All categories', onChange: again });
    MS.status = UF.multiSelect($('pendStatusMulti'), { all: 'All', onChange: again });
    ['pendFrom', 'pendTo', 'pendPageSize'].forEach(function (id) { $(id).addEventListener('change', again); });
    $('pendSearch').addEventListener('input', function () { page = 1; render(); });
    $('pendRefreshBtn').addEventListener('click', load); $('pendResetBtn').addEventListener('click', reset);
    $('pendPrev').addEventListener('click', function () { page--; render(); }); $('pendNext').addEventListener('click', function () { page++; render(); });
    $('pendTable').tHead.addEventListener('click', function (e) {
      var th = e.target.closest('th'); if (!th) return; var c = Number(th.dataset.col);
      sort = { col: c, dir: sort.col === c && sort.dir === 'desc' ? 'asc' : 'desc' }; page = 1; render();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
