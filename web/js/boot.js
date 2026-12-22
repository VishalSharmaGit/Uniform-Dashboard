/* Login gate + ordered loading of the app scripts (they need a signed-in Supabase session). */
(function () {
  'use strict';
  var C = window.UF_CONFIG, UF = window.UF = {};
  var $ = function (id) { return document.getElementById(id); };
  var sb = UF.sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' }
  });

  function scopes() {
    var s = ['openid', 'email', 'profile'];
    if (C.FEATURES.email) s.push('https://www.googleapis.com/auth/gmail.send');
    if (C.GOOGLE_DRIVE_IMAGES) s.push('https://www.googleapis.com/auth/drive.readonly');
    return s.join(' ');
  }
  function keepToken(s) { if (s && s.provider_token) sessionStorage.setItem('uf_gtoken', s.provider_token); }
  sb.auth.onAuthStateChange(function (evt, s) { keepToken(s); });

  UF.signIn = function () {
    return sb.auth.signInWithOAuth({ provider: 'google', options: {
      redirectTo: location.origin + location.pathname, scopes: scopes(),
      queryParams: { access_type: 'online', prompt: 'select_account' } } });
  };
  UF.signOut = function () { sessionStorage.removeItem('uf_gtoken'); return sb.auth.signOut().then(function () { location.reload(); }); };

  function gate(html, showBtn) {
    $('authGate').hidden = false; $('authMsg').innerHTML = html; $('authBtn').hidden = !showBtn;
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src + '?v=' + (window.UF_BUILD || '1'); s.onload = res;
      s.onerror = function () { rej(new Error('Could not load ' + src)); }; document.head.appendChild(s);
    });
  }

  $('authBtn').onclick = UF.signIn;

  (async function start() {
    if (!C.SUPABASE_URL || /YOUR-PROJECT/.test(C.SUPABASE_URL)) { gate('Edit <code>web/config.js</code> with your Supabase URL and anon key.', false); return; }
    var r = await sb.auth.getSession(), session = r.data && r.data.session;
    if (!session) { gate('Sign in with your Google account to open the dashboard.', true); return; }
    keepToken(session);
    var ok = await sb.rpc('is_allowed');
    if (ok.error || ok.data !== true) {
      gate('Your account (' + (session.user.email || '') + ') is not allowed to use this dashboard.<br><a href="#" id="authOut">Sign out</a>', false);
      $('authOut').onclick = function (e) { e.preventDefault(); UF.signOut(); }; return;
    }
    UF.user = (session.user.email || '').toLowerCase();
    try {
      var files = ['core', 'searchable-select', 'multiselect', 'report-engine', 'dispatch-engine', 'dashboard-engine', 'pending-engine', 'api', 'report', 'dispatch', 'dashboard-ui', 'pending-ui', 'sheetview', 'fabric', 'ims'];
      for (var i = 0; i < files.length; i++) await loadScript('js/' + files[i] + '.js');
    } catch (e) { gate(String(e.message || e), false); return; }
    UF.enhanceIds(['pendPageSize']);
    $('authGate').hidden = true;
    $('who').innerHTML = 'Signed in as ' + UF.user.replace(/[&<>"']/g, '') + ' · <a href="#" id="signOut">Sign out</a>';
    $('signOut').onclick = function (e) { e.preventDefault(); UF.signOut(); };
    if (!C.FEATURES.email) $('btnEmail').hidden = true;
    if (!C.FEATURES.whatsapp) $('btnWa').hidden = true;
    UF.startLive();
    var firstTab = document.querySelector('.main-tab.active'); if (firstTab) firstTab.click();   // load the tab that is open at start
  })();
})();
