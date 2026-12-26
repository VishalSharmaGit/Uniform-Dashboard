(function () {
  'use strict';

  var dashLoadedOnce = false, UF = window.UF, MS = {};

  function dEl(id) { return document.getElementById(id); }

  function dEsc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function num(v) { return Number(v || 0).toLocaleString('en-IN'); }

  function fillSelect(selectEl, list, currentValue) {
    if (!selectEl) return;
    var items = list || [];
    var first = selectEl.options[0] ? selectEl.options[0].textContent : 'All';
    selectEl.innerHTML = '<option value="">' + dEsc(first) + '</option>' +
      items.map(function (v) { return '<option value="' + dEsc(v) + '">' + dEsc(v) + '</option>'; }).join('');
    selectEl.value = (currentValue && items.indexOf(currentValue) !== -1) ? currentValue : '';
  }

  function syncCustom() {
    var custom = dEl('dashRange').value === 'custom';
    dEl('dashFromWrap').hidden = !custom;
    dEl('dashToWrap').hidden = !custom;
  }

  function badge(status) {
    return '<span class="dash-badge ' + dEsc(String(status).toLowerCase()) + '">' + dEsc(status) + '</span>';
  }

  function render(d, vals) {
    dashLoadedOnce = true;

    dEl('dashMeta').textContent =
      'Source: ' + (d.sheetName || 'Uniform Flow') +
      ' • Today: ' + (d.today || '') +
      ' • Step rows analysed: ' + (d.totalStepRows || 0) +
      ' • Updated: ' + (d.generatedOn || '');

    var warn = dEl('dashWarn');
    if (d.warnings && d.warnings.length) { warn.textContent = d.warnings.join(' '); warn.hidden = false; }
    else warn.hidden = true;

    var r = d.range || {};
    var note = 'Range: ' + (r.label || 'All dates');
    if (r.from || r.to) note += ' (' + (r.from || '…') + ' to ' + (r.to || '…') + ', by Planned date)';
    if (d.noPlannedDate) note += ' • ' + d.noPlannedDate + ' pending step(s) have no Planned date';
    dEl('dashRangeNote').textContent = note;

    if (d.lastWeek) dEl('dashLwLabel').textContent = 'last week (' + d.lastWeek.from + ' to ' + d.lastWeek.to + ')';

    dEl('dashUniqueOrders').textContent = num(d.uniqueOrders);
    dEl('dashTotalQty').textContent = num(d.totalQuantity);
    dEl('dashCompletedSteps').textContent = num(d.completedSteps);
    dEl('dashPendingSteps').textContent = num(d.pendingSteps);
    dEl('dashDelayedSteps').textContent = num(d.delayedSteps);
    dEl('dashDelayedOrders').textContent = num(d.delayedOrders);
    dEl('dashDispatchedOrders').textContent = num(d.dispatchedOrders);

    if (d.options) {
      MS.client.setOptions(d.options.clients); MS.step.setOptions(d.options.steps); MS.style.setOptions(d.options.styles); MS.order.setOptions(d.options.orders || []);
    }

    var steps = d.stepSummary || [];
    dEl('dashStepBody').innerHTML = steps.length
      ? steps.map(function (s) {
          return '<tr>' +
            '<td>' + dEsc(s.step) + '</td>' +
            '<td class="num">' + num(s.rowCount) + '</td>' +
            '<td class="num">' + num(s.doneCount) + '</td>' +
            '<td class="num">' + num(s.pendingCount) + '</td>' +
            '<td class="num' + (s.delayedCount ? ' warn-num' : '') + '">' + num(s.delayedCount) + '</td>' +
            '<td class="num">' + (s.delayedCount ? dEsc(s.avgDelayDays) : '–') + '</td>' +
            '<td class="num' + (s.maxDelayDays ? ' warn-num' : '') + '">' + (s.delayedCount ? num(s.maxDelayDays) : '–') + '</td>' +
            '<td class="num">' + num(s.doneLastWeek) + '</td>' +
            '</tr>';
        }).join('')
      : '<tr><td colspan="8" class="empty">No step records found.</td></tr>';

    var orders = d.orders || [];
    dEl('dashOrdersCount').textContent = d.uniqueOrders > orders.length
      ? '(showing ' + orders.length + ' of ' + d.uniqueOrders + ', delayed first)'
      : '(' + orders.length + ')';
    dEl('dashOrdersBody').innerHTML = orders.length
      ? orders.map(function (o) {
          return '<tr class="' + (o.status === 'Delayed' ? 'row-delayed' : '') + '">' +
            '<td>' + badge(o.status) + '</td>' +
            '<td>' + dEsc(o.uniqueOrder) + '</td>' +
            '<td>' + dEsc(o.orderNo) + '</td>' +
            '<td>' + dEsc(o.client) + '</td>' +
            '<td>' + dEsc(o.style) + '</td>' +
            '<td>' + dEsc(o.color) + '</td>' +
            '<td class="num">' + dEsc(o.qty) + '</td>' +
            '<td>' + dEsc(o.deliveryDate) + '</td>' +
            '<td>' + dEsc(o.pendingStep) + '</td>' +
            '<td>' + dEsc(o.pendingPlanned) + '</td>' +
            '<td class="num' + (o.delayedCount ? ' warn-num' : '') + '">' + num(o.delayedCount) + '</td>' +
            '<td class="num' + (o.maxDelayDays ? ' warn-num' : '') + '">' + (o.maxDelayDays ? num(o.maxDelayDays) : '–') + '</td>' +
            '<td>' + dEsc(o.latestStep) + '</td>' +
            '</tr>';
        }).join('')
      : '<tr><td colspan="13" class="empty">No matching orders found.</td></tr>';
  }


  /* Export to Excel: every order that matches the current filters (not only the 250 shown), plus the step table and the filters used */
  function exportExcel() {
    var X = window.XLSX, btn = dEl('dashExcelBtn');
    if (!X) { dEl('dashMeta').textContent = 'The Excel library could not be loaded. Check your internet connection and reload the page.'; return; }
    var vals = {
      client: MS.client.getValues(), step: MS.step.getValues(), style: MS.style.getValues(), uniqueOrder: MS.order.getValues(),
      range: dEl('dashRange').value, from: dEl('dashFrom').value, to: dEl('dashTo').value, exportAll: true
    };
    if (vals.range === 'custom' && !vals.from && !vals.to) { dEl('dashMeta').textContent = 'Pick a From and/or To date for the custom range.'; return; }
    btn.disabled = true; btn.textContent = 'Preparing Excel...';
    function done() { btn.disabled = false; btn.textContent = 'Export to Excel'; }
    google.script.run
      .withSuccessHandler(function (res) {
        done();
        if (!res || !res.ok) { dEl('dashMeta').textContent = (res && res.error) || 'Export failed.'; return; }
        var d = res.data, list = function (a) { return a && a.length ? a.join(', ') : 'All'; };
        var orders = [['Status', 'Unique Order', 'Order No', 'Client Name', 'Style Code', 'Color', 'Quantity', 'Delivery Date', 'Pending Step', 'Planned', 'Delayed Steps', 'Max Delay (days)', 'Last Completed Step']]
          .concat((d.orders || []).map(function (o) {
            return [o.status, o.uniqueOrder, o.orderNo, o.client, o.style, o.color, Number(o.qty) || 0, o.deliveryDate, o.pendingStep, o.pendingPlanned, o.delayedCount || 0, o.maxDelayDays || 0, o.latestStep];
          }));
        var steps = [['Step', 'Total', 'Done', 'Pending', 'Delayed', 'Avg delay (days)', 'Max delay (days)', 'Done last week']]
          .concat((d.stepSummary || []).map(function (s) { return [s.step, s.rowCount, s.doneCount, s.pendingCount, s.delayedCount, s.delayedCount ? Number(s.avgDelayDays) : '', s.delayedCount ? s.maxDelayDays : '', s.doneLastWeek]; }));
        var r = d.range || {};
        var info = [['Uniform Flow Dashboard'], ['Generated', d.generatedOn || ''], ['Today', d.today || ''], [],
          ['Client Name', list(vals.client)], ['Step', list(vals.step)], ['Style Code', list(vals.style)], ['Unique Order', list(vals.uniqueOrder)],
          ['Planned date range', (r.label || 'All dates') + (r.from || r.to ? ' (' + (r.from || '...') + ' to ' + (r.to || '...') + ')' : '')], [],
          ['Unique Orders', d.uniqueOrders], ['Total Quantity', d.totalQuantity], ['Completed Steps', d.completedSteps], ['Pending Steps', d.pendingSteps],
          ['Delayed Steps', d.delayedSteps], ['Delayed Orders', d.delayedOrders], ['Dispatched Orders', d.dispatchedOrders]];
        var wb = X.utils.book_new();
        function add(name, aoa, widths) {
          var ws = X.utils.aoa_to_sheet(aoa); ws['!cols'] = widths.map(function (w) { return { wch: w }; });
          if (aoa.length > 1 && aoa[0].length > 2) ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: aoa[0].length - 1 } }) };
          X.utils.book_append_sheet(wb, ws, name);
        }
        add('Order Breakdown', orders, [11, 14, 16, 34, 40, 20, 10, 14, 26, 12, 13, 15, 26]);
        add('Step-wise Analysis', steps, [30, 9, 9, 9, 9, 16, 16, 15]);
        add('Filters used', info, [24, 70]);
        var name = 'Uniform_Flow_Dashboard_' + String(d.today || '').replace(/\//g, '-') + '.xlsx';
        X.writeFile(wb, name);
        dEl('dashMeta').textContent = 'Downloaded ' + name + ' (' + (d.orders || []).length + ' orders)';
      })
      .withFailureHandler(function (err) { done(); dEl('dashMeta').textContent = (err && err.message) || 'Export failed.'; })
      .apiDashboardData(vals);
  }
  
  function loadDashboard() {
    var vals = {
      client: MS.client.getValues(),
      step: MS.step.getValues(),
      style: MS.style.getValues(),
      uniqueOrder: MS.order.getValues(),
      range: dEl('dashRange').value,
      from: dEl('dashFrom').value,
      to: dEl('dashTo').value
    };

    if (vals.range === 'custom' && !vals.from && !vals.to) {
      dEl('dashMeta').textContent = 'Pick a From and/or To date for the custom range.';
      return;
    }

    dEl('dashMeta').textContent = 'Loading data...';

    google.script.run
      .withSuccessHandler(function (res) {
        if (!res || !res.ok) {
          dEl('dashMeta').textContent = (res && res.error) || 'Failed to load dashboard.';
          return;
        }
        render(res.data || {}, vals);
      })
      .withFailureHandler(function (err) {
        dEl('dashMeta').textContent = (err && err.message) || 'Error loading dashboard.';
      })
      .apiDashboardData(vals);
  }

  function resetAll() {
    Object.keys(MS).forEach(function (k) { MS[k].clear(); });
    ['dashFrom', 'dashTo'].forEach(function (id) { dEl(id).value = ''; });
    dEl('dashRange').value = 'all';
    syncCustom();
    loadDashboard();
  }

  function initDashboard() {
    document.querySelectorAll('.main-tab[data-tab="dashboardTab"]').forEach(function (btn) {
      btn.addEventListener('click', function () { if (!dashLoadedOnce) loadDashboard(); });
    });

    var again = function () { loadDashboard(); };
    MS.client = UF.multiSelect(dEl('dashClientMulti'), { all: 'All clients', onChange: again });
    MS.step = UF.multiSelect(dEl('dashStepMulti'), { all: 'All steps', onChange: again });
    MS.style = UF.multiSelect(dEl('dashStyleMulti'), { all: 'All styles', onChange: again });
    MS.order = UF.multiSelect(dEl('dashOrderMulti'), { all: 'All orders', onChange: again });
    ['dashFrom', 'dashTo'].forEach(function (id) { dEl(id).addEventListener('change', loadDashboard); });
    dEl('dashRange').addEventListener('change', function () {
      syncCustom();
      if (this.value !== 'custom') loadDashboard();
    });

    dEl('dashRefreshBtn').addEventListener('click', loadDashboard);
    dEl('dashExcelBtn').addEventListener('click', exportExcel);
    dEl('dashResetBtn').addEventListener('click', resetAll);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initDashboard);
  else initDashboard();
})();
