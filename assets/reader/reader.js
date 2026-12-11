(() => {
  'use strict';
  const body = document.body;
  const work = body.dataset.readerWork;
  const episodes = window.NovelReaderCatalog?.[work];
  if (!Array.isArray(episodes) || !episodes.length) return;
  const script = document.querySelector('script[src*="assets/reader/reader.js"]');
  const site = new URL('../../', script.src);
  const workURL = new URL(`works/${encodeURIComponent(work)}/`, site);
  const namespace = `novel-reader:v1:${site.pathname}:`;
  const settingsKey = `${namespace}settings`;
  const progressKey = `${namespace}work:${work}`;
  const known = new Set(episodes.map(e => e.id));
  const story = document.getElementById('story-body');
  const current = decodeURIComponent(location.pathname.split('/').pop());
  if (story && !known.has(current)) return;
  const memory = new Map();
  let storage;
  let storageMode = 'memory';
  // Probe actual reads/writes: private modes and quota errors can throw here.
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const candidate = window[name];
      const key = `${namespace}probe`;
      candidate.setItem(key, '1'); candidate.removeItem(key);
      storage = candidate; storageMode = name; break;
    } catch { /* Try the next persistence level. */ }
  }
  function read(key) {
    try {
      const raw = storage?.getItem(key) ?? memory.get(key);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }
  function save(key, value) {
    const raw = JSON.stringify(value);
    memory.set(key, raw);
    try { storage?.setItem(key, raw); }
    catch { storage = undefined; storageMode = 'memory'; }
    updateNotices();
  }
  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function updateNotices() {
    const text = storageMode === 'localStorage'
      ? '設定と進捗はこの端末・ブラウザーに保存します。別の端末には同期されません。'
      : storageMode === 'sessionStorage'
        ? '長期保存が使えないため、このタブを閉じるまで設定と進捗を保存します。'
        : '保存が使えないため、設定と進捗はこのページを離れると失われます。';
    document.querySelectorAll('.reader-save-notice').forEach(el => { el.textContent = text; });
  }
  function validateSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const number = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : null;
    return {
      size: number(s.size, 14, 32), width: number(s.width, 20, 60),
      leading: ['narrow', 'normal', 'wide'].includes(s.leading) ? s.leading : 'normal',
      theme: ['site', 'white', 'black', 'blue', 'pink-beige'].includes(s.theme) ? s.theme : 'site'
    };
  }
  function validateProgress(raw) {
    const p = raw && typeof raw === 'object' ? raw : {};
    return { read: Array.isArray(p.read) ? [...new Set(p.read.filter(id => known.has(id)))] : [], last: known.has(p.last) ? p.last : null };
  }
  let settings = validateSettings(read(settingsKey));
  let progress = validateProgress(read(progressKey));
  let status, toggle, progressPanel;
  const episodeURL = id => new URL(`episodes/${encodeURIComponent(id)}`, workURL).href;
  function renderProgress() {
    if (progressPanel) {
      const count = progress.read.length;
      progressPanel.querySelector('.reader-progress-count').textContent = `${count} / ${episodes.length}話（${(100 * count / episodes.length).toFixed(1)}%）読了`;
      const meter = progressPanel.querySelector('progress');
      meter.value = count; meter.max = episodes.length;
      const resume = progressPanel.querySelector('.reader-resume');
      resume.hidden = !progress.last;
      if (progress.last) {
        const index = episodes.findIndex(e => e.id === progress.last);
        resume.href = episodeURL(progress.last);
        resume.textContent = `前回の話から続きを読む（EP. ${String(index + 1).padStart(2, '0')}）`;
        // Catalog titles came from HTML. Decode entities as text, never as markup.
        const title = document.createElement('textarea'); title.innerHTML = episodes[index].title;
        resume.setAttribute('aria-label', `前回の話から続きを読む：${title.value}`);
      }
    }
    document.querySelectorAll('.episode-link').forEach(link => {
      const id = decodeURIComponent(new URL(link.href).pathname.split('/').pop());
      const old = link.querySelector('.reader-read-check');
      if (progress.read.includes(id) && !old) link.querySelector('.episode-title')?.append(element('span', 'reader-read-check', '✓ 読了'));
      else if (!progress.read.includes(id)) old?.remove();
    });
    if (status) {
      const done = progress.read.includes(current);
      status.textContent = done ? 'この話は読了済みです。' : 'この話は未読です。';
      toggle.textContent = done ? '未読に戻す' : '読了にする';
      toggle.setAttribute('aria-pressed', String(done));
    }
  }
  function setRead(done) {
    // Re-read before a write so another tab's completed episodes are retained.
    progress = validateProgress(read(progressKey) ?? progress);
    const ids = new Set(progress.read);
    if (done) ids.add(current); else ids.delete(current);
    progress.read = [...ids]; progress.last = current;
    save(progressKey, progress); renderProgress();
  }
  if (!story) {
    progressPanel = element('section', 'reading-progress');
    progressPanel.setAttribute('aria-label', 'この作品の読書記録');
    progressPanel.append(element('p', '', 'この作品の読書記録'), element('p', 'reader-progress-count'));
    const meter = element('progress'); meter.setAttribute('aria-label', '作品全体の読了率');
    progressPanel.append(meter, element('a', 'reader-resume'), element('p', 'reader-save-notice'));
    document.getElementById('contents')?.before(progressPanel);
    renderProgress(); updateNotices();
  } else {
    const panel = element('div', 'reader-settings');
    panel.id = 'reader-settings-panel';
    panel.hidden = true;
    const settingsToggle = element('button', 'reader-settings-toggle');
    settingsToggle.type = 'button';
    settingsToggle.setAttribute('aria-controls', panel.id);
    settingsToggle.setAttribute('aria-expanded', 'false');
    const settingsMarker = element('span', '', '▸');
    settingsMarker.setAttribute('aria-hidden', 'true');
    settingsToggle.append(settingsMarker, ' 読みやすさを調整');
    settingsToggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      settingsToggle.setAttribute('aria-expanded', String(!panel.hidden));
      settingsMarker.textContent = panel.hidden ? '▸' : '▾';
    });
    const controls = element('div', 'reader-controls');
    panel.append(controls);
    let endTimer;
    let armed = false;
    let autoDisabled = false;
    function cancelAuto() { clearTimeout(endTimer); armed = false; }
    function applySettings() {
      cancelAuto();
      body.dataset.readerReady = '';
      const set = (key, value) => value ? body.style.setProperty(key, value) : body.style.removeProperty(key);
      set('--reader-size', settings.size ? `${settings.size}px` : null);
      // em is computed on the article. Use px based on body text size for reliable full-width character counts.
      const fontSize = settings.size || parseFloat(getComputedStyle(story).fontSize);
      set('--reader-line-width', settings.width ? `${settings.width * fontSize}px` : null);
      if (settings.width) body.dataset.readerWidth = ''; else delete body.dataset.readerWidth;
      set('--reader-leading', ({ narrow: '1.7', wide: '2.6' })[settings.leading]);
      if (settings.theme === 'site') delete body.dataset.readerTheme; else body.dataset.readerTheme = settings.theme;
      story.dispatchEvent(new Event('novel-reader:layout'));
    }
    const initialSize = Math.round(parseFloat(getComputedStyle(story).fontSize));
    function control(key, label, choices) {
      const wrap = element('div', 'reader-control');
      const id = `reader-${key}`;
      const caption = element('label', '', label); caption.htmlFor = id;
      let input;
      if (choices) {
        input = element('select');
        choices.forEach(([value, title]) => { const option = element('option', '', title); option.value = value; input.append(option); });
        input.value = settings[key];
      } else {
        input = element('input'); input.type = 'range'; input.step = '1';
        input.min = key === 'size' ? '14' : '20'; input.max = key === 'size' ? '32' : '60';
        input.value = settings[key] || (key === 'size' ? initialSize : 40);
      }
      input.id = id; input.dataset.setting = key;
      const output = !choices ? element('output') : null;
      if (output) { output.htmlFor = id; caption.append(' ', output); }
      function showValue() { if (output) output.textContent = settings[key] ? `${input.value}${key === 'size' ? 'px' : '字程度'}` : '標準'; }
      showValue();
      input.addEventListener('input', () => {
        settings[key] = choices ? input.value : Number(input.value);
        applySettings(); showValue(); save(settingsKey, settings);
      });
      wrap.append(caption, input); controls.append(wrap);
    }
    control('size', '文字サイズ');
    control('leading', '行のゆとり（行間）', [['narrow', '狭い'], ['normal', '普通'], ['wide', '広い']]);
    control('width', '1行の長さ（PC・文字数の目安）');
    control('theme', '紙面の色', [['site', 'サイト標準'], ['white', '白'], ['black', '黒'], ['blue', 'ライトブルー'], ['pink-beige', 'ピンクベージュ']]);
    panel.append(element('p', 'reader-help', '表示幅は全角文字での目安です。スマートフォンでは画面幅に合わせます。背景色は読書エリアに適用します。'));
    const reset = element('button', '', '読書設定を標準に戻す'); reset.type = 'button';
    reset.addEventListener('click', () => {
      settings = validateSettings(null); save(settingsKey, settings); applySettings();
      controls.querySelectorAll('[data-setting]').forEach(input => {
        const key = input.dataset.setting;
        input.value = settings[key] || (key === 'size' ? initialSize : 40);
      });
      controls.querySelectorAll('output').forEach(out => { out.textContent = '標準'; });
    });
    panel.append(reset, element('p', 'reader-save-notice'));
    panel.querySelector('.reader-save-notice').setAttribute('role', 'status');
    const header = document.querySelector('.reader-header');
    if (header) {
      const headingTop = element('div', 'reader-heading-top');
      const metadata = element('div', 'reader-heading-meta');
      header.querySelectorAll(':scope > .reader-chapter, :scope > .reader-kicker').forEach(el => metadata.append(el));
      const actions = element('div', 'reader-heading-actions');
      actions.append(settingsToggle);
      headingTop.append(metadata, actions);
      header.prepend(headingTop, panel);
      const seriesName = header.querySelector(':scope > .reader-series-name');
      if (seriesName) header.prepend(seriesName);
    } else {
      story.before(settingsToggle, panel);
    }
    const finish = element('section', 'reading-finish'); finish.setAttribute('aria-label', 'この話の読了状態');
    status = element('p'); status.setAttribute('role', 'status');
    toggle = element('button'); toggle.type = 'button';
    toggle.addEventListener('click', () => { autoDisabled = true; cancelAuto(); setRead(!progress.read.includes(current)); });
    finish.append(status, toggle);
    const episodeNav = story.closest('.episode-article')?.querySelector('.episode-nav');
    (episodeNav || story).after(finish);
    const last = story.lastElementChild;
    function atEnd() {
      if (!last) return false;
      const rect = last.getBoundingClientRect();
      return rect.bottom > 0 && rect.bottom <= innerHeight && rect.right > 0 && rect.left < innerWidth;
    }
    function checkEnd() {
      clearTimeout(endTimer);
      if (!armed || autoDisabled || document.visibilityState !== 'visible' || progress.read.includes(current) || !atEnd()) return;
      endTimer = setTimeout(() => {
        if (armed && !autoDisabled && document.visibilityState === 'visible' && atEnd()) { armed = false; setRead(true); }
      }, 2000);
    }
    function intent(event) {
      if (!event.isTrusted || event.target.closest?.('input, select, button, summary, a, textarea')) return;
      if (event.type === 'keydown' && !['ArrowDown', 'PageDown', 'End', ' '].includes(event.key)) return;
      armed = true; requestAnimationFrame(checkEnd);
    }
    ['wheel', 'touchmove', 'keydown'].forEach(type => document.addEventListener(type, intent, { passive: true }));
    // Dragging a scrollbar is also a reading operation; layout changes alone never arm detection.
    document.addEventListener('pointerdown', event => { if (event.isTrusted && event.clientX >= document.documentElement.clientWidth) armed = true; });
    document.addEventListener('scroll', checkEnd, { passive: true });
    window.addEventListener('resize', () => { cancelAuto(); applySettings(); });
    function recordVisit() {
      if (document.visibilityState !== 'visible') { cancelAuto(); return; }
      progress = validateProgress(read(progressKey) ?? progress);
      progress.last = current; save(progressKey, progress); renderProgress();
    }
    document.addEventListener('visibilitychange', recordVisit);
    applySettings(); recordVisit(); renderProgress(); updateNotices();
    window.NovelReaderHandsfree?.({
      story, settingsToggle, panel, episodes, current, episodeURL, work, namespace,
      read, save, element, updateNotices,
      onReading() { armed = true; checkEnd(); },
      onComplete() { if (!autoDisabled && atEnd()) setRead(true); }
    });
    window.NovelReaderRSVP?.({
      story, settingsToggle, panel, namespace, read, save, element, updateNotices,
      episodes, current, episodeURL, work,
      onComplete() { if (!autoDisabled) setRead(true); }
    });
  }
  window.addEventListener('storage', event => {
    if (event.key === progressKey || event.key === null) { progress = validateProgress(read(progressKey)); renderProgress(); }
    // Settings are picked up on the next page; do not reflow another active reading tab.
  });
  window.addEventListener('pageshow', () => {
    progress = validateProgress(read(progressKey) ?? progress);
    if (story && document.visibilityState === 'visible') { progress.last = current; save(progressKey, progress); }
    renderProgress();
  });
})();
