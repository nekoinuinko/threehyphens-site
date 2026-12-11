/* Opt-in, single-line RSVP reader. The original story DOM is never changed. */
(() => {
  'use strict';
  const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
  const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
  const characters = text => graphemes ? [...graphemes.segment(text)].map(part => part.segment) : Array.from(text);
  const closing = /^[、。，．！？!?：:；;…‥ー）」』】〉》〕］｝\)\]\}”’]/u;
  const opening = /[（「『【〈《〔［｛\(\[\{“‘]$/u;

  function paragraphs(story) {
    let text = '';
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) { text += node.textContent; return; }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches('rt, rp, script, style, [hidden], [aria-hidden="true"]')) return;
      if (node.tagName === 'BR') { text += '\n'; return; }
      const block = /^(P|DIV|SECTION|BLOCKQUOTE|LI|H[1-6])$/.test(node.tagName);
      if (block) text += '\n';
      node.childNodes.forEach(visit);
      if (block) text += '\n';
    }
    visit(story);
    let offset = 0;
    return text.split(/\n/).map(line => line.replace(/[\t\r ]+/g, ' ').trim()).filter(Boolean).map(line => {
      const chars = characters(line), start = offset;
      offset += chars.length;
      return { chars, start };
    });
  }

  function split(paras, count, fits = () => true, offset = 0) {
    const chunks = [];
    for (const para of paras) {
      const chars = para.chars;
      let start = Math.max(0, offset - para.start);
      if (start >= chars.length) continue;
      const boundaries = new Set();
      if (words) {
        let length = 0;
        for (const part of words.segment(chars.join(''))) {
          length += characters(part.segment).length; boundaries.add(length);
        }
      }
      while (start < chars.length) {
        let hard = start + 1;
        while (hard < chars.length && hard - start < count && fits(chars.slice(start, hard + 1).join(''))) hard++;
        let end = hard;
        // Prefer the first punctuation, then a word boundary in the latter half.
        for (let i = start; i < hard; i++) {
          if (/[、。，．！？!?：:；;]/u.test(chars[i])) { end = i + 1; break; }
        }
        while (end < hard && closing.test(chars[end])) end++;
        if (end === hard && hard < chars.length && !/[、。，．！？!?：:；;]/u.test(chars[hard - 1])) {
          for (let i = hard; i > start + Math.floor((hard - start) / 2); i--) {
            if (boundaries.has(i)) { end = i; break; }
          }
        }
        // Avoid leaving closing punctuation at the start or an opening quote at the end.
        while (end > start + 1 && (closing.test(chars[end] || '') || opening.test(chars[end - 1]))) end--;
        chunks.push({ text: chars.slice(start, end).join(''), start: para.start + start,
          end: para.start + end, paragraphEnd: end === chars.length });
        start = end;
      }
    }
    return chunks;
  }

  window.NovelReaderRSVP = function ({ story, settingsToggle, panel: readingPanel, namespace,
    read, save, element, updateNotices, onComplete = () => {} }) {
    const prefsKey = `${namespace}rsvp`, raw = read(prefsKey) || {};
    const valid = (v, min, max, fallback) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
    const prefs = { count: Math.round(valid(raw.count, 5, 60, 20)), interval: Math.round(valid(raw.interval, 200, 5000, 1000) / 100) * 100 };
    let state = 'idle', timer = 0, index = 0, chunks = [], paras = [], total = 0;
    let wake = null, wakeGeneration = 0;
    const panel = element('div', 'reader-settings rsvp-settings'); panel.id = 'rsvp-settings-panel'; panel.hidden = true;
    const toggle = element('button', 'reader-settings-toggle rsvp-toggle'); toggle.type = 'button';
    toggle.setAttribute('aria-controls', panel.id); toggle.setAttribute('aria-expanded', 'false');
    const marker = element('span', '', '▸'); marker.setAttribute('aria-hidden', 'true');
    toggle.append(marker, ' 手を使わず速読法を試したい時用');
    toggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden; toggle.setAttribute('aria-expanded', String(!panel.hidden)); marker.textContent = panel.hidden ? '▸' : '▾';
    });
    (document.querySelector('.handsfree-toggle') || settingsToggle).after(toggle);
    (document.getElementById('handsfree-settings-panel') || readingPanel).after(panel);

    function button(text, action, className = '') {
      const b = element('button', className, text); b.type = 'button'; b.addEventListener('click', action); return b;
    }
    const controls = element('div', 'reader-controls'); panel.append(controls);
    panel.append(element('p', 'reader-help', '本文を最初から1行ずつ表示します。句読点や改行で区切り、画面幅に収まる長さに調整します。文末・段落末は少し長めに表示します。'));
    const startButton = button('開始', start);
    const panelStatus = element('p', 'reader-help', '開始を押すまで文章は切り替わりません。'); panelStatus.setAttribute('role', 'status');
    panel.append(startButton, panelStatus, element('p', 'reader-save-notice'));

    const dialog = element('dialog', 'rsvp-dialog');
    dialog.setAttribute('aria-labelledby', 'rsvp-title');
    const shell = element('div', 'rsvp-shell');
    const header = element('div', 'rsvp-header');
    const title = element('h2', '', '速読・ハンズフリー読書'); title.id = 'rsvp-title';
    const fullButton = button('全画面表示', fullscreen);
    fullButton.hidden = !document.fullscreenEnabled || !shell.requestFullscreen;
    header.append(title, fullButton, button('終了', stop));
    const stage = element('div', 'rsvp-stage');
    const line = button('', () => state === 'running' ? pause() : resume(), 'rsvp-line');
    line.setAttribute('aria-describedby', 'rsvp-instructions');
    stage.append(line);
    const footer = element('div', 'rsvp-footer');
    const info = element('p', 'rsvp-status'); info.setAttribute('role', 'status');
    const progress = element('progress'); progress.max = 100; progress.value = 0; progress.setAttribute('aria-label', 'この話の表示位置');
    const buttons = element('div', 'handsfree-buttons');
    const previous = button('前の文章', back);
    const pauseButton = button('一時停止', () => state === 'running' ? pause() : resume());
    buttons.append(previous, pauseButton, button('最初から', restart));
    const dialogControls = element('div', 'reader-controls');
    const adjustments = element('details', 'rsvp-adjustments');
    adjustments.append(element('summary', '', '表示と速度の調整'), dialogControls);
    const help = element('p', 'reader-help', '文章のタップで一時停止・再開。タブを離れると一時停止します。この話の最後で停止します。'); help.id = 'rsvp-instructions';
    footer.append(info, progress, buttons, adjustments, help);
    shell.append(header, stage, footer); dialog.append(shell);
    // Keep the dialog within the paper theme, including in the fullscreen top layer.
    (story.closest('.reader-main') || document.body).append(dialog);

    const inputs = [];
    function addControls(parent, suffix) {
      for (const [key, caption, min, max, step] of [
        ['count', '表示する文字数（目安）', 5, 60, 1], ['interval', '文章の切り替え速度', 200, 5000, 100]
      ]) {
        const wrap = element('div', 'reader-control'), label = element('label', '', `${caption} `);
        const input = element('input'); input.type = 'range'; input.id = `rsvp-${key}${suffix}`;
        input.min = min; input.max = max; input.step = step; input.value = prefs[key]; label.htmlFor = input.id;
        const output = element('output'); output.htmlFor = input.id; label.append(output);
        inputs.push({ key, input, output });
        input.addEventListener('input', () => {
          prefs[key] = Number(input.value); syncControls(); save(prefsKey, prefs);
          if (state !== 'idle') { if (key === 'count') rebuild(); else schedule(); }
        });
        wrap.append(label, input); parent.append(wrap);
      }
    }
    function syncControls() {
      inputs.forEach(({ key, input, output }) => {
        input.value = prefs[key]; output.textContent = key === 'count' ? `${prefs.count}文字程度` : `${(prefs.interval / 1000).toFixed(1)}秒ごと`;
        input.setAttribute('aria-valuetext', output.textContent);
      });
    }
    addControls(controls, ''); addControls(dialogControls, '-dialog'); syncControls(); updateNotices();

    function releaseWake() {
      wakeGeneration++; const lock = wake; wake = null;
      if (lock) Promise.resolve(lock.release()).catch(() => {});
    }
    async function requestWake() {
      if (!navigator.wakeLock || wake) return;
      const generation = ++wakeGeneration;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (generation !== wakeGeneration || state !== 'running' || document.visibilityState !== 'visible') { await lock.release(); return; }
        wake = lock; lock.addEventListener('release', () => { if (wake === lock) wake = null; });
      } catch { /* RSVP works even when keeping the screen on is unavailable. */ }
    }
    function show(message) {
      const chunk = chunks[index];
      line.textContent = chunk?.text || '表示できる本文がありません。';
      previous.disabled = index === 0;
      pauseButton.textContent = state === 'running' ? '一時停止' : state === 'complete' ? 'もう一度読む' : '再開';
      line.title = state === 'running' ? 'タップで一時停止' : 'タップで再開';
      const percent = chunk && total ? Math.round(chunk.end / total * 100) : 0;
      progress.value = percent;
      progress.setAttribute('aria-valuetext', `${percent}%`);
      const statusText = message || (state === 'running' ? '読書中' : state === 'complete' ? 'この話の最後まで表示しました。' : '一時停止中');
      if (info.textContent !== statusText) info.textContent = statusText;
    }
    function schedule() {
      clearTimeout(timer);
      if (state !== 'running') return;
      const chunk = chunks[index];
      const factor = chunk.paragraphEnd ? 1.7 : /[。！？!?][」』）】”’]*$/u.test(chunk.text) ? 1.5 : /[、，,][」』）】”’]*$/u.test(chunk.text) ? 1.2 : 1;
      timer = setTimeout(() => {
        if (document.visibilityState !== 'visible') { pause('タブを離れたため一時停止しました。'); return; }
        if (index + 1 >= chunks.length) {
          state = 'complete'; releaseWake(); show(); onComplete(); return;
        }
        index++; show(); schedule();
      }, prefs.interval * factor);
    }
    function rebuild() {
      if (!paras.length || !dialog.open) return;
      const offset = chunks[index]?.start || 0;
      const history = chunks.slice(0, index);
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
      const style = getComputedStyle(line); if (ctx) ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const width = Math.max(1, line.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 4);
      const fits = text => !ctx || ctx.measureText(text).width + Math.max(0, characters(text).length - 1) * (parseFloat(style.letterSpacing) || 0) <= width;
      chunks = history.concat(split(paras, prefs.count, fits, offset)); index = history.length;
      // A resized/changed final line must receive its full display time again.
      if (state === 'complete') state = 'paused';
      show(); schedule();
    }
    function start() {
      if (document.visibilityState !== 'visible') return;
      window.dispatchEvent(new CustomEvent('novel-reader:mode', { detail: 'rsvp' }));
      paras = paragraphs(story); total = paras.reduce((n, p) => n + p.chars.length, 0); index = 0; chunks = [];
      if (!total) { panelStatus.textContent = '表示できる本文がありません。'; return; }
      state = 'paused';
      document.documentElement.classList.add('reader-rsvp-open');
      dialog.showModal(); rebuild(); pauseButton.focus({ preventScroll: true }); resume();
    }
    function pause(message) {
      if (state === 'idle') return;
      clearTimeout(timer); releaseWake();
      if (state !== 'complete') state = 'paused';
      show(message);
    }
    function resume() {
      if (document.visibilityState !== 'visible' || !dialog.open || !chunks.length) return;
      if (state === 'complete') { restart(); return; }
      state = 'running'; show(); requestWake(); schedule();
    }
    function back() {
      pause(); index = Math.max(0, index - 1); state = 'paused'; rebuild();
    }
    function restart() {
      clearTimeout(timer); state = 'paused'; index = 0; chunks = []; rebuild(); resume();
    }
    function stop() {
      clearTimeout(timer); releaseWake(); state = 'idle';
      if (document.fullscreenElement === shell) Promise.resolve(document.exitFullscreen()).catch(() => {});
      if (dialog.open) dialog.close();
      document.documentElement.classList.remove('reader-rsvp-open');
      panelStatus.textContent = '終了しました。開始を押すと本文の最初から表示します。';
      if (document.visibilityState === 'visible') startButton.focus({ preventScroll: true });
    }
    async function fullscreen() {
      try {
        if (document.fullscreenElement === shell) await document.exitFullscreen(); else await shell.requestFullscreen();
      } catch { pause('全画面表示を利用できませんでした。この画面で再開できます。'); }
    }
    dialog.addEventListener('cancel', event => { event.preventDefault(); pause('一時停止中です。終了ボタンで本文に戻れます。'); });
    dialog.addEventListener('keydown', event => {
      if (event.target.closest('input, select, textarea')) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); back(); }
    });
    document.addEventListener('fullscreenchange', () => {
      fullButton.textContent = document.fullscreenElement === shell ? '全画面を解除' : '全画面表示';
      if (state !== 'idle') rebuild();
    });
    document.addEventListener('visibilitychange', () => { if (state === 'running' && document.visibilityState !== 'visible') pause('タブを離れたため一時停止しました。'); });
    window.addEventListener('pagehide', () => { if (state !== 'idle') stop(); });
    window.addEventListener('novel-reader:mode', event => { if (event.detail !== 'rsvp' && state !== 'idle') stop(); });
    if (window.ResizeObserver) new ResizeObserver(() => { if (state !== 'idle') rebuild(); }).observe(stage);
    else window.addEventListener('resize', () => { if (state !== 'idle') rebuild(); });
    document.fonts?.ready.then(() => { if (state !== 'idle') rebuild(); });
    story.addEventListener('novel-reader:layout', () => { if (state !== 'idle') rebuild(); });
  };
})();
