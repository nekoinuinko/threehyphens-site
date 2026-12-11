/* Shared optional hands-free controls for novel and image readers. */
(() => {
  'use strict';
  window.NovelReaderHandsfree = function ({ story, settingsToggle, panel: readingPanel,
    episodes, current, episodeURL, work, namespace, read, save, element, updateNotices,
    onReading = () => {}, onComplete = () => {}, mount, media = false }) {
    const prefsKey = `${namespace}${media ? 'handsfree-gallery' : 'handsfree'}`;
    const handoffKey = `${namespace}handsfree-next`;
    const tokenParam = 'reader-next';
    const namePrefix = 'novel-reader-handoff:';
    const minimum = media ? 0.5 : 60, maximum = media ? 12 : 3600;
    const step = media ? 0.1 : 10, nudge = media ? 0.2 : 100;
    const normalize = value => Number(Math.max(minimum, Math.min(maximum, Math.round(value / step) * step)).toFixed(media ? 1 : 0));
    const speedText = () => media ? `${prefs.speed.toFixed(1)}画面／分` : `${prefs.speed}字／分`;
    const contentName = media ? '画像・説明文' : '本文';
    const endName = media ? 'ページ末' : '本文末';
    const raw = read(prefsKey) || {};
    const prefs = {
      speed: typeof raw.speed === 'number' && Number.isFinite(raw.speed) ? normalize(raw.speed) : media ? 2 : 400,
      delay: [0, 3, 5, 10].includes(raw.delay) ? raw.delay : 5,
      tap: raw.tap !== false, next: raw.next === true, wake: raw.wake !== false
    };
    const next = episodes[episodes.findIndex(e => e.id === current) + 1];
    let state = 'idle', raf = 0, timer = 0, generation = 0, navigating = false;
    let position = 0, previousTime = 0, lastScroll = 0, endSince = null;
    let pixelsPerCharacter = 1, layoutDirty = true;
    let wakeLock = null, wakeGeneration = 0;
    const active = () => state === 'running' || state === 'waiting';
    const interactive = 'a, button, input, select, textarea, summary, label, [contenteditable], [role="button"], [role="link"]';

    const panel = element('div', 'reader-settings handsfree-settings');
    panel.id = 'handsfree-settings-panel'; panel.hidden = true;
    const toggle = element('button', 'reader-settings-toggle handsfree-toggle'); toggle.type = 'button';
    toggle.setAttribute('aria-controls', panel.id); toggle.setAttribute('aria-expanded', 'false');
    const marker = element('span', '', '▸'); marker.setAttribute('aria-hidden', 'true');
    toggle.append(marker, ' 手を使わずに読む時のための調整');
    toggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
      marker.textContent = panel.hidden ? '▸' : '▾';
    });
    if (mount) mount.append(toggle, panel);
    else { settingsToggle.after(toggle); readingPanel.after(panel); }
    const controls = element('div', 'reader-controls'); panel.append(controls);
    const speedWrap = element('div', 'reader-control');
    const speedLabel = element('label', '', '読む速さ '); speedLabel.htmlFor = 'handsfree-speed';
    const speedOutput = element('output'); speedOutput.htmlFor = 'handsfree-speed'; speedLabel.append(speedOutput);
    const speed = element('input'); speed.type = 'range'; speed.id = 'handsfree-speed';
    speed.min = minimum; speed.max = maximum; speed.step = step; speed.value = prefs.speed;
    speed.addEventListener('input', () => changeSpeed(Number(speed.value)));
    speedWrap.append(speedLabel, speed); controls.append(speedWrap);
    const delayWrap = element('div', 'reader-control');
    const delayLabel = element('label', '', '開始前の待ち時間'); delayLabel.htmlFor = 'handsfree-delay';
    const delay = element('select'); delay.id = 'handsfree-delay';
    for (const seconds of [0, 3, 5, 10]) { const option = element('option', '', `${seconds}秒`); option.value = seconds; delay.append(option); }
    delay.value = prefs.delay;
    delay.addEventListener('change', () => { prefs.delay = Number(delay.value); save(prefsKey, prefs); });
    delayWrap.append(delayLabel, delay); controls.append(delayWrap);
    function checkbox(key, label) {
      const wrap = element('label', 'handsfree-check');
      const input = element('input'); input.type = 'checkbox'; input.id = `handsfree-${key}`; input.checked = prefs[key];
      input.addEventListener('change', () => {
        prefs[key] = input.checked; save(prefsKey, prefs);
        if (key === 'wake') { releaseWake(); if (active()) requestWake(); }
      });
      wrap.append(input, element('span', '', label)); panel.append(wrap);
    }
    checkbox('tap', media ? '画像の余白・説明文のタップで一時停止する（画像の拡大はそのまま）' : '本文のタップ・クリックで一時停止する');
    checkbox('next', media ? 'ページ末で次のページへ移動して読み続ける（同じ作品・コーナーのみ）' : '本文末で次の話へ移動して読み続ける（同じ作品のみ）');
    checkbox('wake', '自動スクロール中は画面の消灯を防ぐ（対応ブラウザー）');
    panel.append(element('p', 'reader-help', (media ? '速さは1分間に進む画面数の目安です。1.0なら約1分で1画面分進みます。画像の読み込み中は待機し、拡大リンクはそのまま使えます。' : '速さは文字／分の目安です。文字サイズ・行間・表示幅に合わせて動く速さを調整します。') + '手動スクロールやタブの切り替えで一時停止し、再開はボタンで行います。'));
    const buttons = element('div', 'handsfree-buttons');
    const mainButton = button('開始', () => active() ? pause() : start());
    const endButton = button('終了', () => stop());
    buttons.append(mainButton, endButton);
    const status = element('p', 'reader-help handsfree-status', '開始を押すまで画面は動きません。'); status.setAttribute('role', 'status');
    const wakeStatus = element('p', 'reader-help');
    const notice = element('p', 'reader-save-notice');
    panel.append(buttons, status, wakeStatus, notice);
    const dock = element('section', 'handsfree-dock'); dock.hidden = true; dock.setAttribute('aria-label', '自動スクロールの操作');
    const dockInfo = element('p', 'handsfree-dock-info'); dockInfo.setAttribute('role', 'status');
    const dockButtons = element('div', 'handsfree-buttons');
    const slower = button('減速', () => changeSpeed(prefs.speed - nudge));
    const dockPause = button('一時停止', () => active() ? pause() : start());
    const faster = button('加速', () => changeSpeed(prefs.speed + nudge));
    dockButtons.append(slower, dockPause, faster, button('終了', () => stop()));
    dock.append(dockInfo, dockButtons);
    // Stay in the reader theme's scope so dark/light paper colors also reach the dock.
    (story.closest('.reader-main') || document.body).append(dock);
    function button(text, action) { const b = element('button', '', text); b.type = 'button'; b.addEventListener('click', action); return b; }
    function show(message) {
      status.textContent = message;
      dockInfo.textContent = `${message} · ${speedText()}`;
      mainButton.textContent = active() ? '一時停止' : state === 'paused' ? '再開' : '開始';
      dockPause.textContent = active() ? '一時停止' : '再開';
      endButton.disabled = state === 'idle';
    }
    function changeSpeed(value) {
      prefs.speed = normalize(value);
      speed.value = prefs.speed; speedOutput.textContent = speedText();
      speed.setAttribute('aria-valuetext', speedText());
      slower.disabled = prefs.speed <= minimum; faster.disabled = prefs.speed >= maximum;
      dockInfo.textContent = `${status.textContent} · ${speedText()}`;
      save(prefsKey, prefs);
    }
    function clearHandoff() { try { sessionStorage.removeItem(handoffKey); } catch { /* Optional continuity only. */ } }
    function releaseWake() {
      wakeGeneration++;
      const lock = wakeLock; wakeLock = null;
      if (lock) Promise.resolve(lock.release()).catch(() => {});
      wakeStatus.textContent = !prefs.wake ? '画面の消灯防止はオフです。' : !navigator.wakeLock ? 'このブラウザーでは画面の消灯防止を利用できません。自動スクロールは利用できます。' : '画面の消灯防止は自動スクロール中に有効にします。';
    }
    async function requestWake() {
      if (!prefs.wake || !navigator.wakeLock || !active()) return;
      const id = ++wakeGeneration;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (id !== wakeGeneration || !active() || document.visibilityState !== 'visible' || !prefs.wake) {
          await lock.release(); return;
        }
        wakeLock = lock; wakeStatus.textContent = '画面の消灯を防いでいます。';
        lock.addEventListener('release', () => {
          if (wakeLock === lock) { wakeLock = null; wakeStatus.textContent = '画面の消灯防止が解除されました。自動スクロールは続けます。'; }
        });
      } catch {
        if (id === wakeGeneration) wakeStatus.textContent = '画面の消灯防止を有効にできませんでした。自動スクロールは利用できます。';
      }
    }
    function halt() {
      generation++; clearTimeout(timer); cancelAnimationFrame(raf);
      waitingForImages = false;
      document.documentElement.classList.remove('reader-autoscrolling');
      endSince = null; releaseWake();
      if (!navigating) clearHandoff();
    }
    function pause(message = '一時停止中です。') {
      halt(); state = 'paused'; show(message);
    }
    function stop(message = '終了しました。開始を押すまで画面は動きません。') {
      halt(); state = 'idle'; dock.hidden = true; show(message);
    }

    // Count the base text once. Ruby annotations and formatting whitespace are not
    // additional reading distance. Rendered height includes paragraph spacing.
    const walker = document.createTreeWalker(story, NodeFilter.SHOW_TEXT);
    let characters = 0, node;
    while ((node = walker.nextNode())) {
      if (!node.parentElement.closest('rt, rp, script, style')) characters += node.textContent.replace(/\s/g, '').length;
    }
    function measure() {
      pixelsPerCharacter = Math.max(1, story.getBoundingClientRect().height) / Math.max(1, characters);
      layoutDirty = false;
    }
    if (window.ResizeObserver) new ResizeObserver(() => { layoutDirty = true; endSince = null; }).observe(story);
    story.addEventListener('novel-reader:layout', () => { layoutDirty = true; endSince = null; });
    window.addEventListener('resize', () => { layoutDirty = true; endSince = null; });
    document.fonts?.ready.then(() => { layoutDirty = true; });
    function lastRect() { return (story.lastElementChild || story).getBoundingClientRect(); }
    function visibleHeight() { return Math.min(innerHeight, window.visualViewport?.height || innerHeight); }
    function reserve() { return dock.getBoundingClientRect().height + 36; }
    function endVisible(rect) { return rect.bottom > 0 && rect.bottom <= visibleHeight() - reserve() + 2; }
    let waitingForImages = false;
    const images = media ? [...story.querySelectorAll('img')] : [];
    images.forEach(img => img.addEventListener('load', () => { layoutDirty = true; endSince = null; }));
    function imagesReady() {
      const nearby = images.filter(img => {
        const rect = img.getBoundingClientRect();
        return rect.bottom > 0 && rect.top < visibleHeight() * 1.5;
      });
      if (nearby.some(img => img.complete && !img.naturalWidth)) {
        pause('画像を読み込めませんでした。通信状況を確認し、ページを再読み込みしてから開始してください。'); return false;
      }
      if (nearby.some(img => !img.complete)) {
        if (!waitingForImages) show('画像の読み込みを待っています。');
        waitingForImages = true; endSince = null; return false;
      }
      if (waitingForImages) { waitingForImages = false; show('自動スクロール中です。'); }
      return true;
    }
    function frame(now) {
      if (state !== 'running') return;
      if (document.visibilityState !== 'visible') { pause('タブを離れたため一時停止しました。'); return; }
      if (media && !imagesReady()) {
        previousTime = now;
        if (state === 'running') raf = requestAnimationFrame(frame);
        return;
      }
      if (layoutDirty) { measure(); position = scrollY; }
      const dt = previousTime ? Math.min((now - previousTime) / 1000, 0.1) : 0;
      previousTime = now;
      // Account for native/programmatic scrolling without pulling the reader back.
      if (Math.abs(scrollY - lastScroll) > 2) { position = scrollY; endSince = null; }
      const rect = lastRect();
      if (rect.bottom <= 0) { stop(`${endName}を過ぎたため停止しました。`); return; }
      if (endVisible(rect)) {
        endSince ??= now;
        if (now - endSince >= 2000) { finish(); return; }
      } else {
        endSince = null;
        const target = Math.max(0, scrollY + rect.bottom - visibleHeight() + reserve());
        position = Math.min(target, position + prefs.speed / 60 * (media ? visibleHeight() : pixelsPerCharacter) * dt);
        window.scrollTo({ top: position, behavior: 'instant' });
      }
      lastScroll = scrollY; raf = requestAnimationFrame(frame);
    }
    function start() {
      if (document.visibilityState !== 'visible') return;
      window.dispatchEvent(new CustomEvent('novel-reader:mode', { detail: 'handsfree' }));
      halt(); dock.hidden = false;
      if (lastRect().bottom <= 0) { stop(`${endName}を過ぎています。読みたい位置に戻ってから開始してください。`); return; }
      const id = generation;
      state = prefs.delay ? 'waiting' : 'running'; requestWake();
      const deadline = performance.now() + prefs.delay * 1000;
      function countdown() {
        if (id !== generation || !active()) return;
        const remaining = Math.ceil((deadline - performance.now()) / 1000);
        if (remaining > 0) {
          state = 'waiting'; show(`${remaining}秒後に開始します。`); timer = setTimeout(countdown, 150); return;
        }
        document.documentElement.classList.add('reader-autoscrolling');
        // A long settings panel can fill a phone screen. Begin at the text when
        // above it; resuming midway through the story keeps the current position.
        const textTop = scrollY + story.getBoundingClientRect().top - 24;
        if (scrollY < textTop) window.scrollTo({ top: textTop, behavior: 'instant' });
        state = 'running'; position = lastScroll = scrollY; previousTime = 0; layoutDirty = true;
        show('自動スクロール中です。'); onReading(); raf = requestAnimationFrame(frame);
      }
      countdown();
    }
    function finish() {
      onComplete();
      stop(next ? `${endName}で停止しました。` : media ? '最終ページの末尾で停止しました。' : '最終話の本文末で停止しました。');
      if (!prefs.next || !next) return;
      // One-use, short-lived, tab-scoped handoff, tied to exact source/target URLs.
      // A query nonce alone cannot start scrolling in another tab or work.
      const previousName = window.name;
      try {
        const token = crypto.randomUUID();
        const target = new URL(episodeURL(next.id)); target.searchParams.set(tokenParam, token);
        const source = new URL(location.href); source.hash = '';
        const handoff = { token, work, from: source.href, to: episodeURL(next.id), expires: Date.now() + 15000, previousName };
        sessionStorage.setItem(handoffKey, JSON.stringify(handoff));
        if (sessionStorage.getItem(handoffKey) !== JSON.stringify(handoff)) throw new Error('No session storage');
        // window.name follows this browsing context; a newly opened tab does not
        // inherit it even when the browser copies the opener's sessionStorage.
        window.name = namePrefix + token;
        navigating = true; location.assign(target.href);
      } catch {
        window.name = previousName;
        navigating = false; clearHandoff(); show(`一時保存を利用できないため、${media ? '次ページ' : '次話'}への自動移動を停止しました。`);
      }
    }
    function manual(event) {
      // Gallery images are links: swiping/wheeling over them is still manual
      // scrolling. Only form controls keep their own scrolling/key behavior.
      if (!active() || event.target.closest?.('button, input, select, textarea, summary, [contenteditable]')) return;
      if (event.type === 'keydown' && !['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) return;
      pause('手動操作のため一時停止しました。');
    }
    ['wheel', 'touchmove', 'keydown'].forEach(type => document.addEventListener(type, manual, { passive: true }));
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && active()) pause(); });
    document.addEventListener('pointerdown', event => {
      if (active() && event.clientX >= document.documentElement.clientWidth) pause('手動操作のため一時停止しました。');
    });
    story.addEventListener('click', event => {
      if (prefs.tap && active() && !event.target.closest?.(interactive) && !window.getSelection()?.toString()) pause(`${contentName}のタップ・クリックで一時停止しました。`);
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible' && active()) pause('タブを離れたため一時停止しました。'); });
    window.addEventListener('novel-reader:mode', event => {
      if (event.detail !== 'handsfree' && state !== 'idle') stop('別の読書モードを開始したため終了しました。');
    });
    window.addEventListener('pagehide', () => { halt(); state = 'paused'; });
    window.addEventListener('pageshow', event => { if (event.persisted) { navigating = false; stop(); } });

    // Consume before validating, including mismatches. Reload/back/direct/new-tab
    // visits must not inherit an old request. Clear the nonce from the address too.
    let handoff;
    try { handoff = JSON.parse(sessionStorage.getItem(handoffKey)); } catch { /* No continuity. */ }
    clearHandoff();
    const sameTab = handoff && window.name === namePrefix + handoff.token;
    if (sameTab) window.name = typeof handoff.previousName === 'string' ? handoff.previousName : '';
    const url = new URL(location.href), token = url.searchParams.get(tokenParam);
    url.searchParams.delete(tokenParam);
    if (token) { try { history.replaceState(history.state, '', url.href); } catch { /* Does not affect safety checks. */ } }
    changeSpeed(prefs.speed); releaseWake(); updateNotices(); show(status.textContent);
    const navigationType = performance.getEntriesByType('navigation')[0]?.type;
    if (token && handoff?.token === token && handoff.work === work && handoff.to === url.href &&
        handoff.from === document.referrer && handoff.expires > Date.now() && handoff.expires <= Date.now() + 15000 &&
        sameTab && navigationType === 'navigate' && prefs.next && document.visibilityState === 'visible') {
      // Wait for the restored document layout before positioning at the next text.
      // Treat this brief preparation as active too, so leaving the tab or a manual
      // pause cancels the queued frames instead of starting after the reader returns.
      state = 'waiting'; dock.hidden = false; show(media ? '次のページを準備しています。' : '次の話を準備しています。');
      const id = generation;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (id !== generation || document.visibilityState !== 'visible' || state !== 'waiting') return;
        window.scrollTo({ top: scrollY + story.getBoundingClientRect().top - 24, behavior: 'instant' }); start();
      }));
    }
  };
})();
