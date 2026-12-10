/* Mount shared hands-free controls without altering gallery images or links. */
(() => {
  'use strict';
  const script = document.querySelector('script[src*="assets/reader/gallery-reader.js"]');
  const story = document.querySelector('.gallery-collection');
  if (!script || !story || !window.NovelReaderHandsfree) return;
  const site = new URL('../../', script.src);
  if (!location.pathname.startsWith(site.pathname)) return;
  const [section, slug, kind, current] = location.pathname.slice(site.pathname.length).split('/').map(decodeURIComponent);
  const work = `${slug}/${kind}`;
  const episodes = window.NovelReaderGalleryCatalog?.[work];
  if (section !== 'works' || !['illustrations', 'comics'].includes(kind) || !episodes?.some(e => e.id === current)) return;
  const namespace = `novel-reader:v1:${site.pathname}:`;
  let storage, mode = 'memory';
  const memory = new Map();
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const candidate = window[name], key = `${namespace}gallery-probe`;
      candidate.setItem(key, '1'); candidate.removeItem(key);
      storage = candidate; mode = name; break;
    } catch { /* Keep controls usable without persistent storage. */ }
  }
  function read(key) {
    try { return JSON.parse(storage?.getItem(key) ?? memory.get(key) ?? 'null'); } catch { return null; }
  }
  function save(key, value) {
    const raw = JSON.stringify(value); memory.set(key, raw);
    try { storage?.setItem(key, raw); } catch { storage = undefined; mode = 'memory'; }
    updateNotices();
  }
  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function updateNotices() {
    const text = mode === 'localStorage' ? '設定はこの端末・ブラウザーに保存します。小説の速度設定とは別に記憶します。'
      : mode === 'sessionStorage' ? '長期保存が使えないため、このタブを閉じるまで設定を保存します。'
        : '保存が使えないため、設定はこのページを離れると失われます。';
    document.querySelectorAll('.reader-save-notice').forEach(el => { el.textContent = text; });
  }
  const mount = element('div', 'gallery-handsfree');
  const navigation = document.querySelector('.gallery-pagination--top');
  (navigation || story).before(mount);
  window.NovelReaderHandsfree({
    story, episodes, current, work, namespace, read, save, element, updateNotices, mount, media: true,
    episodeURL: id => new URL(`works/${encodeURIComponent(slug)}/${kind}/${encodeURIComponent(id)}`, site).href
  });
})();
