/**
 * dashboard1.gs  (DashboardService)
 * Step-wise analysis of the "Uniform Flow" sheet:
 *   - Pending  : step has no Actual date
 *   - Delayed  : step is pending AND its Planned date is before today
 *   - Date range (applied to the Planned date): All / Last week (Mon-Sun) /
 *                This week / Last 7 days / Custom from-to
 *   - Done last week : steps whose Actual date falls in last week (always shown)
 *
 * Orders already dispatched (a "Dispatch" step with an Actual date) are never counted as delayed.
 */
(function () {
  var UF = window.UF, Utilities = UF.Utilities, appError_ = UF.appError_;
  var MAX_ORDERS = 250;

  function tz_() { return window.UF_CONFIG.TIMEZONE || 'Asia/Kolkata'; }
  function fmtIso_(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? m[3] + '/' + m[2] + '/' + m[1] : s; }

  function clean_(v) {
    return v === null || v === undefined ? '' : String(v).replace(/\u00a0/g, ' ').trim();
  }

  function toNum_(v) {
    var s = clean_(v).replace(/,/g, '');
    if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return 0;
    var n = Number(s);
    return isFinite(n) ? n : 0;
  }

  function colIndex_(headers, patterns) {
    for (var i = 0; i < headers.length; i++) {
      var h = clean_(headers[i]);
      for (var p = 0; p < patterns.length; p++) {
        if (patterns[p].test(h)) return i;
      }
    }
    return -1;
  }

  /* ---------- date helpers (all dates handled as 'yyyy-MM-dd' strings in business timezone) ---------- */

  function ymdToUtc_(ymd) {
    var p = ymd.split('-');
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }

  function utcToYmd_(ms) {
    var d = new Date(ms);
    var m = d.getUTCMonth() + 1, day = d.getUTCDate();
    return d.getUTCFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }

  function addDays_(ymd, n) { return utcToYmd_(ymdToUtc_(ymd) + n * 86400000); }

  function daysBetween_(fromYmd, toYmd) {
    return Math.round((ymdToUtc_(toYmd) - ymdToUtc_(fromYmd)) / 86400000);
  }

  function ymdToDisplay_(ymd) {
    if (!ymd) return '';
    var p = ymd.split('-');
    return p[2] + '/' + p[1] + '/' + p[0];
  }

  /** Raw cell (Date or text) -> 'yyyy-MM-dd' or ''. Text is read as dd/MM/yyyy (Indian format). */
  function parseDate_(raw, display) {
    if (Object.prototype.toString.call(raw) === '[object Date]' && !isNaN(raw.getTime())) {
      return Utilities.formatDate(raw, tz_(), 'yyyy-MM-dd');
    }
    var s = clean_(display !== undefined && display !== '' ? display : raw);
    if (!s) return '';
    var m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/.exec(s);
    if (m) {
      var y = +m[3]; if (y < 100) y += 2000;
      var mo = +m[2], d = +m[1];
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
      return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
    }
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    return '';
  }

  function weekRanges_(today) {
    // 'u' = day of week, 1 (Monday) .. 7 (Sunday)
    var u = Number(Utilities.formatDate(new Date(), tz_(), 'u'));
    var thisMonday = addDays_(today, -(u - 1));
    return {
      lastWeek: { from: addDays_(thisMonday, -7), to: addDays_(thisMonday, -1) },
      thisWeek: { from: thisMonday, to: addDays_(thisMonday, 6) },
      last7: { from: addDays_(today, -6), to: today }
    };
  }

  function resolveRange_(filters, today, weeks) {
    var mode = clean_(filters.range) || 'all';
    if (mode === 'lastWeek') return { mode: mode, label: 'Last week', from: weeks.lastWeek.from, to: weeks.lastWeek.to };
    if (mode === 'thisWeek') return { mode: mode, label: 'This week', from: weeks.thisWeek.from, to: weeks.thisWeek.to };
    if (mode === 'last7') return { mode: mode, label: 'Last 7 days', from: weeks.last7.from, to: weeks.last7.to };
    if (mode === 'custom') {
      var f = /^\d{4}-\d{2}-\d{2}$/.test(clean_(filters.from)) ? clean_(filters.from) : '';
      var t = /^\d{4}-\d{2}-\d{2}$/.test(clean_(filters.to)) ? clean_(filters.to) : '';
      if (f && t && f > t) { var x = f; f = t; t = x; }
      return { mode: mode, label: 'Custom range', from: f, to: t };
    }
    return { mode: 'all', label: 'All dates', from: '', to: '' };
  }

  function inRange_(ymd, from, to) {
    if (!ymd) return false;
    if (from && ymd < from) return false;
    if (to && ymd > to) return false;
    return true;
  }

  /* ---------- main ---------- */

  function getData(filters, sheet) {
    filters = filters || {};
    var now = new Date();
    var today = Utilities.formatDate(now, tz_(), 'yyyy-MM-dd');
    var weeks = weekRanges_(today);
    var range = resolveRange_(filters, today, weeks);

    var sh = { getName: function () { return 'Uniform Flow'; }, getLastRow: function () { return sheet.rows.length + 1; }, getLastColumn: function () { return sheet.headers.length; } };

    var meta = {
      sheetName: sh.getName(),
      today: ymdToDisplay_(today),
      range: { mode: range.mode, label: range.label, from: ymdToDisplay_(range.from), to: ymdToDisplay_(range.to) },
      lastWeek: { from: ymdToDisplay_(weeks.lastWeek.from), to: ymdToDisplay_(weeks.lastWeek.to) },
      generatedOn: Utilities.formatDate(now, tz_(), 'dd/MM/yyyy HH:mm')
    };

    var lastRow = sh.getLastRow();
    var lastCol = sh.getLastColumn();
    var empty = {
      totalStepRows: 0, uniqueOrders: 0, totalQuantity: 0, completedSteps: 0, pendingSteps: 0,
      delayedSteps: 0, delayedOrders: 0, dispatchedOrders: 0, noPlannedDate: 0, warnings: [],
      options: { clients: [], steps: [], styles: [], orders: [] }, stepSummary: [], orders: [], ordersShown: 0
    };
    if (lastRow < 2 || lastCol < 1) return merge_(meta, empty);

    var raw = [sheet.headers].concat(sheet.rows);
    var disp = raw;
    var headers = disp[0];

    var ix = {
      uniqueOrder: colIndex_(headers, [/^unique\s*order$/i, /un\s*code/i]),
      orderNo: colIndex_(headers, [/^order\s*no\.?$/i, /^po\s*(no|number)?$/i]),
      client: colIndex_(headers, [/client\s*name/i, /party/i]),
      style: colIndex_(headers, [/style\s*code/i]),
      qty: colIndex_(headers, [/^quantity$/i, /^qty$/i]),
      color: colIndex_(headers, [/^colou?r$/i]),
      deliveryDate: colIndex_(headers, [/delivery\s*date/i]),
      step: colIndex_(headers, [/^step$/i, /current\s*status/i]),
      planned: colIndex_(headers, [/^planned(\s*date)?$/i]),
      actual: colIndex_(headers, [/^actual(\s*date)?$/i])
    };

    var warnings = [];
    if (ix.planned < 0) warnings.push('"Planned" column not found - delay and date-range analysis cannot work.');
    if (ix.actual < 0) warnings.push('"Actual" column not found - every step will look pending.');
    if (ix.step < 0) warnings.push('"Step" column not found.');

    /* Pass 1: parse every row, and find orders that are already dispatched. */
    var rows = [];
    var dispatchedKeys = {};
    for (var r = 1; r < raw.length; r++) {
      var uo = ix.uniqueOrder >= 0 ? clean_(disp[r][ix.uniqueOrder]) : '';
      var orderNo = ix.orderNo >= 0 ? clean_(disp[r][ix.orderNo]) : '';
      var client = ix.client >= 0 ? clean_(disp[r][ix.client]) : '';
      var style = ix.style >= 0 ? clean_(disp[r][ix.style]) : '';
      var step = ix.step >= 0 ? clean_(disp[r][ix.step]) : '';
      if (!uo && !client && !style && !step) continue;
      if (/^order\s*issue/i.test(step)) continue;       // this step is no longer used

      var color = ix.color >= 0 ? clean_(disp[r][ix.color]) : '';
      var plannedYmd = ix.planned >= 0 ? parseDate_(raw[r][ix.planned], disp[r][ix.planned]) : '';
      var actualYmd = ix.actual >= 0 ? parseDate_(raw[r][ix.actual], disp[r][ix.actual]) : '';
      var actualText = ix.actual >= 0 ? fmtIso_(clean_(disp[r][ix.actual])) : '';
      var done = actualText !== '';           // any content in Actual = step completed
      var key = uo || (orderNo + '|' + client + '|' + style + '|' + color);

      var row = {
        key: key, uo: uo, orderNo: orderNo, client: client, style: style, color: color,
        qty: ix.qty >= 0 ? toNum_(disp[r][ix.qty]) : 0,
        delivery: ix.deliveryDate >= 0 ? fmtIso_(clean_(disp[r][ix.deliveryDate])) : '',
        step: step, planned: plannedYmd, actual: actualYmd, actualText: actualText, done: done
      };
      rows.push(row);
      if (done && /dispatch/i.test(step)) dispatchedKeys[key] = true;
    }

    /* Pass 2: filter + aggregate. */
    var cF = toSet_(filters.client), sF = toSet_(filters.step), stF = toSet_(filters.style), oF = toSet_(filters.uniqueOrder);
    var useRange = range.mode !== 'all' && (range.from || range.to);

    var allClients = {}, allSteps = {}, allStyles = {}, allOrders = {};
    var stepStats = {}, stepOrder = [], orderMap = {};
    var tot = { rows: 0, done: 0, pending: 0, delayed: 0, noPlanned: 0 };

    rows.forEach(function (x) {
      if (x.client) allClients[x.client] = 1;
      if (x.step) allSteps[x.step] = 1;
      if (x.style) allStyles[x.style] = 1;
      if (x.uo) allOrders[x.uo] = 1;

      if (cF && !cF[x.client.toLowerCase()]) return;
      if (sF && !sF[x.step.toLowerCase()]) return;
      if (stF && !stF[x.style.toLowerCase()]) return;
      if (oF && !oF[x.uo.toLowerCase()]) return;

      var stepKey = x.step || 'Unspecified';
      if (!stepStats[stepKey]) {
        stepStats[stepKey] = { step: stepKey, rowCount: 0, doneCount: 0, pendingCount: 0, delayedCount: 0,
          maxDelayDays: 0, delaySum: 0, doneLastWeek: 0 };
        stepOrder.push(stepKey);
      }
      var st = stepStats[stepKey];

      // "Done last week" ignores the date-range filter on purpose: it is always last week's actuals.
      if (x.done && inRange_(x.actual, weeks.lastWeek.from, weeks.lastWeek.to)) st.doneLastWeek++;

      if (useRange) {
        if (!x.planned) return;
        if (!inRange_(x.planned, range.from, range.to)) return;
      }

      var isDispatchedOrder = !!dispatchedKeys[x.key];
      var delayDays = 0;
      if (!x.done && !isDispatchedOrder && x.planned && x.planned < today) {
        delayDays = daysBetween_(x.planned, today);
      }
      var isDelayed = delayDays > 0;

      tot.rows++;
      st.rowCount++;
      if (x.done) { tot.done++; st.doneCount++; }
      else {
        tot.pending++; st.pendingCount++;
        if (!x.planned) tot.noPlanned++;
      }
      if (isDelayed) {
        tot.delayed++; st.delayedCount++; st.delaySum += delayDays;
        if (delayDays > st.maxDelayDays) st.maxDelayDays = delayDays;
      }

      var o = orderMap[x.key];
      if (!o) {
        o = orderMap[x.key] = {
          uniqueOrder: x.uo, orderNo: x.orderNo, client: x.client, style: x.style, color: x.color,
          qty: x.qty, deliveryDate: x.delivery,
          latestStep: '', latestActual: '', pendingStep: '', pendingPlanned: '',
          pendingCount: 0, delayedCount: 0, maxDelayDays: 0, dispatched: isDispatchedOrder
        };
      }
      if (x.qty > o.qty) o.qty = x.qty;
      if (!o.deliveryDate && x.delivery) o.deliveryDate = x.delivery;
      if (x.done) {
        o.latestStep = x.step;
        o.latestActual = x.actualText;
      } else {
        o.pendingCount++;
        if (!o.pendingStep) { o.pendingStep = x.step; o.pendingPlanned = ymdToDisplay_(x.planned); }
      }
      if (isDelayed) {
        o.delayedCount++;
        if (delayDays > o.maxDelayDays) o.maxDelayDays = delayDays;
      }
    });

    var orders = Object.keys(orderMap).map(function (k) {
      var o = orderMap[k];
      o.status = o.dispatched ? 'Dispatched' : (o.delayedCount ? 'Delayed' : (o.pendingCount ? 'Pending' : 'Completed'));
      return o;
    });
    var delayedOrders = orders.filter(function (o) { return o.status === 'Delayed'; }).length;
    var dispatchedOrders = orders.filter(function (o) { return o.dispatched; }).length;
    var totalQuantity = orders.reduce(function (s, o) { return s + (o.qty || 0); }, 0);

    // Worst delays first, then pending, then the rest.
    var rank = { Delayed: 0, Pending: 1, Completed: 2, Dispatched: 3 };
    orders.sort(function (a, b) {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return b.maxDelayDays - a.maxDelayDays;
    });

    var stepSummary = orderSteps_(stepOrder).map(function (k) {
      var s = stepStats[k];
      s.avgDelayDays = s.delayedCount ? Math.round(s.delaySum / s.delayedCount * 10) / 10 : 0;
      delete s.delaySum;
      return s;
    });

    return merge_(meta, {
      totalStepRows: tot.rows,
      uniqueOrders: orders.length,
      totalQuantity: totalQuantity,
      completedSteps: tot.done,
      pendingSteps: tot.pending,
      delayedSteps: tot.delayed,
      delayedOrders: delayedOrders,
      dispatchedOrders: dispatchedOrders,
      noPlannedDate: tot.noPlanned,
      warnings: warnings,
      options: {
        clients: Object.keys(allClients).sort(function (a, b) { return a.localeCompare(b); }),
        steps: orderSteps_(Object.keys(allSteps)),
        styles: Object.keys(allStyles).sort(function (a, b) { return a.localeCompare(b); }),
        orders: Object.keys(allOrders).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); })
      },
      stepSummary: stepSummary,
      orders: orders.slice(0, filters.exportAll ? orders.length : MAX_ORDERS),      // the screen shows 250; the Excel export gets every order
      ordersShown: filters.exportAll ? orders.length : Math.min(orders.length, MAX_ORDERS)
    });
  }

  /* a filter may be one value or a list of values; empty = no filter */
  function toSet_(v) {
    var a = Array.isArray(v) ? v : (clean_(v) ? [v] : []), m = {}, n = 0;
    a.forEach(function (s) { s = clean_(s).toLowerCase(); if (s) { m[s] = 1; n++; } });
    return n ? m : null;
  }
  /* "Check Inventory / Old Stock" first, then "Order Issue", then the other steps in sheet order */
  function orderSteps_(list) {
    var rest = list.slice(), out = [];
    [/check\s*inventory/i, /^order\s*issue/i].forEach(function (re) {
      for (var i = 0; i < rest.length; i++) if (re.test(rest[i])) { out.push(rest.splice(i, 1)[0]); break; }
    });
    return out.concat(rest);
  }

  function merge_(a, b) {
    Object.keys(b).forEach(function (k) { a[k] = b[k]; });
    return a;
  }

  UF.dashboard = { getData: getData };
})();
