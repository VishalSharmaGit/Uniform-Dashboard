/* Shared helpers: date formatting (replaces Apps Script Utilities), errors, cached sheet loader. */
(function () {
  'use strict';
  var UF = window.UF, sb = UF.sb;

  UF.appError_ = function (code, message) { var e = new Error(message); e.code = code; return e; };

  var WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  UF.Utilities = {
    formatDate: function (d, tz, fmt) {
      var p = {};
      new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
      return fmt.replace(/yyyy|MMM|MM|dd|HH|mm|ss|u/g, function (t) {
        return { yyyy: p.year, MMM: MON[+p.month - 1], MM: p.month, dd: p.day, HH: p.hour, mm: p.minute, ss: p.second, u: WD[p.weekday] }[t];
      });
    }
  };

  /* ---- sheet snapshots from Supabase (cached until the sync bumps synced_at) ---- */
  var cache = {}, PAGE = 1000;
  UF.invalidate = function (key) { if (key) delete cache[key]; else cache = {}; };
  UF.loadSheet = async function (key) {
    for (var attempt = 0; attempt < 3; attempt++) {
      var m = await sb.from('sheet_meta').select('*').eq('sheet_key', key).maybeSingle();
      if (m.error) throw UF.appError_('DB', m.error.message);
      if (!m.data) throw UF.appError_('NO_DATA', 'No data has been synced yet for "' + key + '". Run the Apps Script sync (see README).');
      var meta = m.data, c = cache[key];
      if (c && c.synced_at === meta.synced_at) return c;
      var pages = [], i; for (i = 0; i * PAGE < meta.row_count; i++) pages.push(i);
      var chunks = [];
      for (i = 0; i < pages.length; i += 5) {
        var res = await Promise.all(pages.slice(i, i + 5).map(function (pg) {
          return sb.from('sheet_rows').select('row_num,data').eq('sheet_key', key).order('row_num').range(pg * PAGE, pg * PAGE + PAGE - 1);
        }));
        res.forEach(function (r) { if (r.error) throw UF.appError_('DB', r.error.message); chunks.push(r.data); });
      }
      var rows = [].concat.apply([], chunks).map(function (r) { return r.data; });
      if (rows.length === meta.row_count || attempt === 2) {          // otherwise a sync ran mid-read: retry
        return (cache[key] = { key: key, synced_at: meta.synced_at, headers: meta.headers || [], rows: rows });
      }
    }
  };
})();
