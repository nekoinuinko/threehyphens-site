/* Opt-in, single-line RSVP reader. The original story DOM is never changed. */
(() => {
  'use strict';
  const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
  const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
  const characters = text => graphemes ? [...graphemes.segment(text)].map(part => part.segment) : Array.from(text);
  const closing = /^[、。，．！？!?：:；;…‥ー）」』】〉》〕］｝\)\]\}”’]/u;
  const opening = /[（「『【〈《〔［｛\(\[\{“‘]$/u;
  function fingerprint(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16);
  }
  function applyAnalysis(paras, data) {
    const text = paras.map(p => p.chars.join('')).join('\n');
    const length = paras.reduce((n, p) => n + p.chars.length, 0);
    if (data?.version !== 1 || data.hash !== fingerprint(text) || data.length !== length || !Array.isArray(data.ends)) return false;
    let previous = 0;
    for (const end of data.ends) {
      if (!Number.isSafeInteger(end) || end <= previous || end > length) return false;
      previous = end;
    }
    const ends = new Set(data.ends);
    if (paras.some(p => !ends.has(p.start + p.chars.length))) return false;
    let cursor = 0;
    for (const para of paras) {
      para.ends = [];
      while (cursor < data.ends.length && data.ends[cursor] <= para.start + para.chars.length) para.ends.push(data.ends[cursor++] - para.start);
    }
    return true;
  }

  // If a locally edited page has not been regenerated yet, retain whole words.
  function fallbackEnds(chars) {
    if (!words) return [chars.length];
    const parts = [...words.segment(chars.join(''))];
    const ends = []; let offset = 0;
    const dependent = /^(?:は|が|を|に|へ|で|と|も|の|から|まで|より|ので|のに|て|た|だ|です|ます|まし|ない|なかっ|れる|られる|いる|い|ほしい)$/u;
    for (let i = 0; i < parts.length; i++) {
      offset += characters(parts[i].segment).length;
      const next = parts[i + 1]?.segment;
      if (!next || (!dependent.test(next) && !closing.test(next) && !opening.test(parts[i].segment))) ends.push(offset);
    }
    return ends;
  }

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
      const boundaries = para.ends || fallbackEnds(chars);
      while (start < chars.length) {
        let end = start, distance = Infinity;
        for (const boundary of boundaries) {
          if (boundary <= start) continue;
          const text = chars.slice(start, boundary).join('');
          const fitting = fits(text);
          if (end > start && !fitting) break;
          const score = Math.abs(boundary - start - count);
          if (score <= distance) { end = boundary; distance = score; }
          // A phrase is indivisible even if it exceeds the target or screen width.
          if (!fitting || boundary - start >= count || /[、。，．！？!?：:；;…‥][」』）】”’]*\s*$/u.test(text)) break;
        }
        if (end <= start) end = chars.length;
        chunks.push({ text: chars.slice(start, end).join(''), start: para.start + start,
          end: para.start + end, paragraphEnd: end === chars.length });
        start = end;
      }
    }
    return chunks;
  }

  window.NovelReaderRSVP = function ({ story, settingsToggle, panel: readingPanel, namespace,
    read, save, element, updateNotices, episodes, current, episodeURL, work, onComplete = () => {} }) {
    const prefsKey = `${namespace}rsvp`, raw = read(prefsKey) || {};
    const handoffKey = `${namespace}rsvp-next`, tokenParam = 'rsvp-next', namePrefix = 'novel-rsvp-handoff:';
    const episodeIndex = episodes.findIndex(episode => episode.id === current);
    const next = episodes[episodeIndex + 1];
    const valid = (v, min, max, fallback) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
    const prefs = { count: Math.round(valid(raw.count, 5, 60, 20)), interval: Math.round(valid(raw.interval, 200, 5000, 1000) / 100) * 100, next: raw.next === true };
    let state = 'idle', timer = 0, index = 0, chunks = [], paras = [], total = 0;
    let generation = 0, navigating = false, measuredWidth = 0;
    let wake = null, wakeGeneration = 0;
    const active = () => state === 'running' || state === 'transition';
    function clearHandoff() { try { sessionStorage.removeItem(handoffKey); } catch { /* Optional continuity only. */ } }
    function cancelPending() { generation++; clearTimeout(timer); if (!navigating) clearHandoff(); }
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
    panel.append(element('p', 'reader-help', '本文を最初から1行ずつ表示します。文字数は目安とし、単語・文節のまとまりを優先します。長い文節は文字を小さくして1行に収めます。文末・段落末は少し長めに表示します。'));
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
    const line = button('', () => active() ? pause() : resume(), 'rsvp-line');
    line.setAttribute('aria-describedby', 'rsvp-instructions');
    stage.append(line);
    const footer = element('div', 'rsvp-footer');
    const info = element('p', 'rsvp-status'); info.setAttribute('role', 'status');
    const progress = element('progress'); progress.max = 100; progress.value = 0; progress.setAttribute('aria-label', 'この話の表示位置');
    const buttons = element('div', 'handsfree-buttons');
    const previous = button('前の文章', back);
    const pauseButton = button('一時停止', () => active() ? pause() : resume());
    buttons.append(previous, pauseButton, button('最初から', restart));
    const dialogControls = element('div', 'reader-controls');
    const adjustments = element('details', 'rsvp-adjustments');
    adjustments.append(element('summary', '', '表示と速度の調整'), dialogControls);
    const help = element('p', 'reader-help'); help.id = 'rsvp-instructions';
    footer.append(info, progress, buttons, adjustments, help);
    shell.append(header, stage, footer); dialog.append(shell);
    // Keep the dialog within the paper theme, including in the fullscreen top layer.
    (story.closest('.reader-main') || document.body).append(dialog);

    const inputs = [];
    const nextInputs = [];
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
      const nextWrap = element('label', 'handsfree-check');
      const nextInput = element('input'); nextInput.type = 'checkbox'; nextInput.id = `rsvp-next-enabled${suffix}`; nextInput.checked = prefs.next;
      nextInputs.push(nextInput);
      nextInput.addEventListener('change', () => {
        prefs.next = nextInput.checked; syncControls(); save(prefsKey, prefs);
        if (!prefs.next && state === 'transition') { cancelPending(); releaseWake(); state = 'complete'; show('次話への移動を取り消しました。'); }
      });
      nextWrap.append(nextInput, element('span', '', '話末で次の話へ移動して速読を続ける（同じ作品のみ）'));
      const nextSettings = element('div', 'rsvp-next-setting'); nextSettings.append(nextWrap); parent.append(nextSettings);
    }
    function syncControls() {
      inputs.forEach(({ key, input, output }) => {
        input.value = prefs[key]; output.textContent = key === 'count' ? `${prefs.count}文字程度` : `${(prefs.interval / 1000).toFixed(1)}秒ごと`;
        input.setAttribute('aria-valuetext', output.textContent);
      });
      nextInputs.forEach(input => { input.checked = prefs.next; });
      help.textContent = '文章のタップで一時停止・再開。タブを離れると一時停止します。' +
        (prefs.next ? '話末の3秒後に次話へ進み、最終話で停止します。' : 'この話の最後で停止します。');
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
        if (generation !== wakeGeneration || !active() || document.visibilityState !== 'visible') { await lock.release(); return; }
        wake = lock; lock.addEventListener('release', () => { if (wake === lock) wake = null; });
      } catch { /* RSVP works even when keeping the screen on is unavailable. */ }
    }
    function show(message) {
      const chunk = chunks[index];
      line.textContent = chunk?.text || '表示できる本文がありません。';
      fitLine();
      previous.disabled = index === 0;
      pauseButton.textContent = active() ? '一時停止' : state === 'complete' ? 'もう一度読む' : '再開';
      line.title = active() ? 'タップで一時停止' : 'タップで再開';
      const percent = chunk && total ? Math.round(chunk.end / total * 100) : 0;
      progress.value = percent;
      progress.setAttribute('aria-valuetext', `${percent}%`);
      const statusText = message || (state === 'transition' ? '3秒後に次の話へ移動します。一時停止・終了で取り消せます。' : state === 'running' ? '読書中' : state === 'complete' ? 'この話の最後まで表示しました。' : '一時停止中');
      if (info.textContent !== statusText) info.textContent = statusText;
    }
    function fitLine() {
      line.style.removeProperty('font-size');
      const style = getComputedStyle(line), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const available = line.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 4;
      const measured = ctx.measureText(line.textContent).width;
      if (available > 0 && measured > available) line.style.fontSize = `${Math.floor(parseFloat(style.fontSize) * available / measured * 100) / 100}px`;
    }
    function schedule() {
      if (state === 'transition') return;
      clearTimeout(timer);
      if (state !== 'running') return;
      const chunk = chunks[index];
      const factor = chunk.paragraphEnd ? 1.7 : /[。！？!?][」』）】”’]*$/u.test(chunk.text) ? 1.5 : /[、，,][」』）】”’]*$/u.test(chunk.text) ? 1.2 : 1;
      timer = setTimeout(() => {
        if (document.visibilityState !== 'visible') { pause('タブを離れたため一時停止しました。'); return; }
        if (index + 1 >= chunks.length) {
          finish(); return;
        }
        index++; show(); schedule();
      }, prefs.interval * factor);
    }
    function rebuild() {
      if (!paras.length || !dialog.open) return;
      if (state === 'transition') pause('表示が変わったため一時停止しました。再開すると残りを表示します。');
      const offset = chunks[index]?.start || 0;
      const history = chunks.slice(0, index);
      line.style.removeProperty('font-size');
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
      const style = getComputedStyle(line); if (ctx) ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const width = Math.max(1, line.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 4);
      const fits = text => !ctx || ctx.measureText(text).width + Math.max(0, characters(text).length - 1) * (parseFloat(style.letterSpacing) || 0) <= width;
      chunks = history.concat(split(paras, prefs.count, fits, offset)); index = history.length;
      measuredWidth = stage.clientWidth;
      // A resized/changed final line must receive its full display time again.
      if (state === 'complete') state = 'paused';
      show(); schedule();
    }
    function start() {
      if (document.visibilityState !== 'visible') return;
      cancelPending(); navigating = false;
      window.dispatchEvent(new CustomEvent('novel-reader:mode', { detail: 'rsvp' }));
      paras = paragraphs(story); total = paras.reduce((n, p) => n + p.chars.length, 0); index = 0; chunks = [];
      try { applyAnalysis(paras, JSON.parse(document.getElementById('rsvp-analysis')?.textContent || 'null')); } catch { /* Use complete words when build data is missing or stale. */ }
      if (!total) { panelStatus.textContent = '表示できる本文がありません。'; return; }
      state = 'paused';
      document.documentElement.classList.add('reader-rsvp-open');
      dialog.showModal(); rebuild(); pauseButton.focus({ preventScroll: true }); resume();
    }
    function pause(message) {
      if (state === 'idle') return;
      cancelPending(); releaseWake();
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
      cancelPending(); state = 'paused'; index = 0; chunks = []; rebuild(); resume();
    }
    function stop() {
      cancelPending(); releaseWake(); state = 'idle';
      if (document.fullscreenElement === shell) Promise.resolve(document.exitFullscreen()).catch(() => {});
      if (dialog.open) dialog.close();
      document.documentElement.classList.remove('reader-rsvp-open');
      panelStatus.textContent = '終了しました。開始を押すと本文の最初から表示します。';
      if (document.visibilityState === 'visible') startButton.focus({ preventScroll: true });
    }
    function finish() {
      state = 'complete'; releaseWake(); show(); onComplete();
      if (!prefs.next || !next) {
        if (prefs.next && !next) show('最終話の最後まで表示しました。');
        return;
      }
      state = 'transition'; show(); requestWake();
      const id = ++generation;
      timer = setTimeout(() => {
        if (id !== generation || state !== 'transition' || !prefs.next) return;
        if (document.visibilityState !== 'visible') { pause('タブを離れたため次話への移動を取り消しました。'); return; }
        const previousName = window.name;
        try {
          const token = crypto.randomUUID();
          const target = new URL(episodeURL(next.id)); target.searchParams.set(tokenParam, token);
          const source = new URL(location.href); source.hash = '';
          const handoff = { token, work, from: source.href, to: episodeURL(next.id), expires: Date.now() + 60000,
            previousName, settings: { ...prefs } };
          const payload = JSON.stringify(handoff); sessionStorage.setItem(handoffKey, payload);
          if (sessionStorage.getItem(handoffKey) !== payload) throw new Error('No session storage');
          window.name = namePrefix + token; navigating = true; releaseWake(); location.assign(target.href);
        } catch {
          window.name = previousName; navigating = false; clearHandoff(); releaseWake();
          state = 'complete'; show('次話へ自動移動できませんでした。終了してページの次話リンクから進めます。');
        }
      }, 3000);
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
    document.addEventListener('visibilitychange', () => { if ((active() || state === 'preparing') && document.visibilityState !== 'visible') pause('タブを離れたため一時停止しました。'); });
    window.addEventListener('pagehide', () => { if (state !== 'idle') stop(); });
    window.addEventListener('pageshow', event => { if (event.persisted) { navigating = false; stop(); } });
    window.addEventListener('novel-reader:mode', event => { if (event.detail !== 'rsvp' && state !== 'idle') stop(); });
    if (window.ResizeObserver) new ResizeObserver(() => { if (state !== 'idle' && stage.clientWidth !== measuredWidth) rebuild(); }).observe(stage);
    else window.addEventListener('resize', () => { if (state !== 'idle') rebuild(); });
    document.fonts?.ready.then(() => { if (state !== 'idle') rebuild(); });
    story.addEventListener('novel-reader:layout', () => { if (state !== 'idle') rebuild(); });

    // Only a one-use handoff from this work's previous episode in the same tab
    // can resume RSVP. Ordinary visits, reloads, history and copied tabs stay idle.
    let handoff;
    try { handoff = JSON.parse(sessionStorage.getItem(handoffKey)); } catch { /* No continuity. */ }
    clearHandoff();
    const sameTab = handoff && window.name === namePrefix + handoff.token;
    if (sameTab) window.name = typeof handoff.previousName === 'string' ? handoff.previousName : '';
    const url = new URL(location.href), token = url.searchParams.get(tokenParam);
    url.searchParams.delete(tokenParam);
    if (token) { try { history.replaceState(history.state, '', url.href); } catch { /* Validation still applies. */ } }
    const prior = episodes[episodeIndex - 1];
    let validSource = false;
    try {
      const source = new URL(handoff.from), expected = prior && new URL(episodeURL(prior.id));
      validSource = !!expected && source.origin === expected.origin && source.pathname === expected.pathname;
    } catch { /* Missing or malformed source. */ }
    const carried = handoff?.settings;
    if (token && handoff?.token === token && sameTab && handoff.work === work && handoff.to === url.href &&
        handoff.from === document.referrer && validSource && handoff.expires > Date.now() && handoff.expires <= Date.now() + 60000 &&
        performance.getEntriesByType('navigation')[0]?.type === 'navigate' && document.visibilityState === 'visible' &&
        carried?.next === true && Number.isInteger(carried.count) && carried.count >= 5 && carried.count <= 60 &&
        Number.isInteger(carried.interval) && carried.interval >= 200 && carried.interval <= 5000 && carried.interval % 100 === 0) {
      Object.assign(prefs, { count: carried.count, interval: carried.interval, next: true });
      syncControls(); save(prefsKey, prefs);
      state = 'preparing'; const id = generation;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (id !== generation || state !== 'preparing' || document.visibilityState !== 'visible') return;
        start();
      }));
    }
  };
})();
