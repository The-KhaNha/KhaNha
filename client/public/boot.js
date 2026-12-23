// Runs before the app, as a classic script (the CSP allows no inline script). If the app's code fails to download, the
// boot frame would otherwise stay up forever: a network switch (Wi-Fi to mobile data) cuts every request in flight, and
// a module graph with one failed file never runs (the 2026-12-14 network-switch analysis). So it reloads once by itself,
// and if that is not allowed or does not help, says so with a Try again; a load that only crawls gets the same offer.
// The key and the window are lib/reloadPage.ts's (AUTO_RELOAD_KEY, AUTO_RELOAD_WINDOW_MS; reloadPage.test.ts).
(function () {
  var KEY = 'khanha_auto_reload';
  var WINDOW_MS = 30000;
  // A wait before reloading: WebKit cancels downloads when a new navigation starts (a page being left), and that page is
  // replaced before the wait ends, so a reload never drags the person back. lib/reloadPage.ts RECOVERY_DELAY_MS.
  var RECOVERY_DELAY_MS = 1500;
  var SLOW_MS = 20000;
  // How long the early read stays usable: services/stores.ts PREFETCH_FRESH_MS (reloadPage.test.ts).
  var EARLY_FRESH_MS = 30000;
  var failed = false;
  // Being left, when beforeunload or pagehide comes first (the wait above covers when it does not): no reload.
  var leaving = false;
  window.addEventListener('beforeunload', function () {
    leaving = true;
  });
  window.addEventListener('pagehide', function () {
    leaving = true;
  });
  window.addEventListener('pageshow', function () {
    leaving = false;
  });

  function bootFrame() {
    return document.querySelector('#root > .boot');
  }

  // index.html shows its own Try again by CSS for when this file stalls; running, this script takes over from it.
  var frame = bootFrame();
  if (frame) frame.className += ' boot-js';

  // At most one automatic reload in the window, and none offline or without storage to record it (no loop).
  function reloadOnce() {
    if (!navigator.onLine) return false;
    try {
      var last = Number(sessionStorage.getItem(KEY) || 0);
      if (Date.now() - last < WINDOW_MS) return false;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch (e) {
      return false;
    }
    location.reload();
    return true;
  }

  function offerRetry(text) {
    var frame = bootFrame();
    if (!frame) return;
    var shown = frame.querySelector('.boot-fail');
    if (shown) shown.parentNode.removeChild(shown);
    frame.className = 'boot boot-failed';
    var box = document.createElement('div');
    box.className = 'boot-fail';
    box.setAttribute('role', 'alert');
    var message = document.createElement('p');
    message.textContent = text;
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Try again';
    button.addEventListener('click', function () {
      location.reload();
    });
    box.appendChild(message);
    box.appendChild(button);
    frame.appendChild(box);
  }

  // A module script whose graph failed to download fires "error" on its element (it does not bubble: capture).
  window.addEventListener(
    'error',
    function (event) {
      var target = event.target;
      if (leaving || failed || !target || target.tagName !== 'SCRIPT' || target.type !== 'module')
        return;
      if (!bootFrame()) return;
      failed = true;
      setTimeout(function () {
        if (leaving || reloadOnce()) return;
        offerRetry("KhaNha didn't load. Check your connection and try again.");
        // Not while leaving: a reload would replace the navigation the person has started.
        window.addEventListener(
          'online',
          function () {
            if (!leaving) location.reload();
          },
          { once: true },
        );
      }, RECOVERY_DELAY_MS);
    },
    true,
  );

  // The landing page's data, started as soon as the page is parsed instead of after the app's code has downloaded and
  // run (2.6 s of a Slow 4G cold load, the 22 December 2026 audit). The same public read services/stores.ts
  // prefetchForPath makes for the same two pages; services/api.ts request() takes this response for it, once
  // (window.__KHANHA_EARLY__). The version is the build's (index.html's khanha-version meta), as the app sends it.
  (function startEarlyRead() {
    var page = location.pathname;
    var api = null;
    if (page === '/') api = '/stores';
    else {
      var menu = /^\/s\/([^/]+)\/menu$/.exec(page || '');
      if (menu) {
        try {
          api = '/stores/' + encodeURIComponent(decodeURIComponent(menu[1])) + '/menu';
        } catch (e) {
          return; // `/s/%/menu`: the router shows its own answer
        }
      }
    }
    var meta = document.querySelector('meta[name="khanha-version"]');
    var version = meta && meta.getAttribute('content');
    if (!api || !version || typeof window.fetch !== 'function') return;
    var controller = new AbortController();
    var response = window.fetch('/api' + api, {
      headers: { Accept: 'application/json', 'X-Client-Version': version },
      signal: controller.signal,
    });
    response.catch(function () {});
    var early = {
      path: api,
      response: response,
      expires: Date.now() + EARLY_FRESH_MS,
      controller: controller,
    };
    window.__KHANHA_EARLY__ = early;
    // Nobody took it in time: end it. Once taken, request()'s own signal ends it.
    setTimeout(function () {
      if (window.__KHANHA_EARLY__ !== early) return;
      window.__KHANHA_EARLY__ = undefined;
      controller.abort();
    }, EARLY_FRESH_MS);
  })();

  setTimeout(function () {
    if (!failed && bootFrame()) {
      offerRetry('This is taking longer than usual. Check your connection, or try again.');
    }
  }, SLOW_MS);
})();
