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
    dEl('dashResetBtn').addEventListener('click', resetAll);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initDashboard);
  else initDashboard();
})();