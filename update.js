(function () {
  var DB_NAME = 'app-local';
  var PLAIN = 'app-plain';
  function addButton() {
    var bar = document.getElementById('deviceActions') || document.querySelector('.top-actions');
    if (!bar || document.getElementById('forgetDeviceBtn')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'forgetDeviceBtn';
    btn.className = 'pill-btn';
    btn.textContent = bar.id === 'deviceActions' ? 'この端末のガイドを消す' : '消す';
    btn.setAttribute('aria-label', 'この端末のガイドを消す');
    btn.addEventListener('click', forget);
    bar.append(btn);
  }

  function forget() {
    var go = function () {
      try {
        Object.keys(localStorage).filter(function (key) {
          return key.indexOf('lv26_') === 0;
        }).forEach(function (key) { localStorage.removeItem(key); });
        sessionStorage.removeItem('sw-once');
      } catch (e) {}
      location.replace('./index.html');
    };
    caches.delete(PLAIN).then(function () {
      var req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = req.onerror = req.onblocked = go;
    }).catch(go);
  }

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
      };
      req.onsuccess = function () {
        req.result.onversionchange = function () { req.result.close(); };
        resolve(req.result);
      };
      req.onerror = function () { reject(req.error); };
    });
  }

  function idbGet(store, key) {
    return new Promise(function (resolve, reject) {
      var req = store.get(key);
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function saveContent(db, html, files, hash) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction('kv', 'readwrite');
      var store = tx.objectStore('kv');
      store.put(html, 'html');
      store.put(files, 'files');
      store.put(hash, 'hash');
      tx.oncomplete = function () { resolve(); };
      tx.onabort = function () { reject(tx.error); };
    });
  }

  function parsePayload(buf) {
    var bytes = new Uint8Array(buf);
    if (bytes.length < 49 || bytes[0] !== 1) throw new Error('format');
    var iterations = new DataView(buf).getUint32(1, false);
    return { iv: bytes.slice(21, 33), data: bytes.slice(33), iterations: iterations };
  }

  function typeFor(filePath) {
    var ext = filePath.split('.').pop().toLowerCase();
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'svg') return 'image/svg+xml';
    if (ext === 'webp') return 'image/webp';
    return 'application/octet-stream';
  }

  function withScript(html) {
    if (html.indexOf('./update.js') !== -1) return html;
    var tag = '<script src="./update.js"></script>';
    var at = html.lastIndexOf('</body>');
    if (at < 0) return html + tag;
    return html.slice(0, at) + tag + html.slice(at);
  }

  async function publish(html, files) {
    var cache = await caches.open(PLAIN);
    var base = new URL('./', location.href);
    var paths = Object.keys(files);
    for (var i = 0; i < paths.length; i += 1) {
      await cache.put(new URL(paths[i], base), new Response(files[paths[i]], {
        headers: { 'Content-Type': typeFor(paths[i]) }
      }));
    }
    await cache.put(new URL('view', base), new Response(withScript(html), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    }));
  }

  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function sha256(buf) {
    var digest = await crypto.subtle.digest('SHA-256', buf);
    var bytes = new Uint8Array(digest);
    var hex = '';
    for (var i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  }

  async function refresh() {
    if (!navigator.onLine) return;
    var db = await openDb();
    try {
      var store = db.transaction('kv', 'readonly').objectStore('kv');
      var [key, savedHash] = await Promise.all([idbGet(store, 'key'), idbGet(store, 'hash')]);
      if (!key || !savedHash) return;
      var res = await fetch('./payload.enc', { cache: 'no-cache' });
      if (!res.ok) return;
      var buf = await res.arrayBuffer();
      var hash = await sha256(buf);
      if (hash === savedHash) return;
      var parsed = parsePayload(buf);
      var plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: parsed.iv }, key, parsed.data);
      var obj = JSON.parse(new TextDecoder().decode(plain));
      if (!obj || typeof obj.html !== 'string' || !obj.files) return;
      var files = {};
      Object.keys(obj.files).forEach(function (path) { files[path] = b64ToBytes(obj.files[path]); });
      await publish(obj.html, files);
      await saveContent(db, obj.html, files, hash);
    } finally {
      db.close();
    }
    location.reload();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addButton);
  else addButton();
  refresh().catch(function () {});
})();
