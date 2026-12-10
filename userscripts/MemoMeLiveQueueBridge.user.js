// ==UserScript==
// @name         Memo Me Live Queue Bridge
// @description  Shares the active Memo Me V3 playing song and queue with Chordtabs and Busk Town
// @match        https://pachnasak1-png.github.io/Memo-me-v2/*
// @match        https://chordtabs.in.th/*
// @match        https://www.chordtabs.in.th/*
// @match        https://busk.town/*
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.openInTab
// @grant        GM.closeTab
// @inject-into  content
// @run-at       document-end
// ==/UserScript==

(function () {
  'use strict';

  const STORAGE_KEY = 'memo_me_live_queue_v1';
  const OPEN_TABS_KEY = 'memo_me_managed_chord_tabs_v1';
  const CLOSE_REQUEST_KEY = 'memo_me_close_busk_tabs_request_v1';
  const MANAGED_CHORD_MARKER_PARAM = '__memo_me_managed_chord_tab';
  const BUSK_MARKER_PARAM = MANAGED_CHORD_MARKER_PARAM;
  const MEMO_ORIGIN = 'https://pachnasak1-png.github.io';
  const MEMO_HOST = 'pachnasak1-png.github.io';
  const isMemoPage = location.hostname === MEMO_HOST;

  // Register this chord tab with the Memo Me page that opened it.
  if (!isMemoPage && window.opener && !window.opener.closed) {
    window.opener.postMessage({
      memoMeLive: true,
      action: 'register-chord-tab'
    }, MEMO_ORIGIN);
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(value, location.href);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  function readSong(root, removeNumber) {
    if (!root) return null;

    const titleNode = root.querySelector('.song-title');
    if (!titleNode) return null;

    let title = (titleNode.textContent || '').trim();
    if (removeNumber) title = title.replace(/^\s*\d+\.\s*/, '');
    if (!title) return null;

    const metaNode = root.querySelector('.song-meta');
    const meta = (metaNode?.textContent || '').trim();
    const linkNode = root.querySelector('a[href]');
    const chordUrl = linkNode ? safeHttpUrl(linkNode.getAttribute('href')) : '';

    return {
      title,
      artist: removeNumber ? meta.split('·')[0].trim() : meta,
      chordUrl
    };
  }

  async function publishQueue() {
    const roomCard = document.getElementById('roomCard');

    if (!roomCard || roomCard.classList.contains('hidden')) {
      const inactive = {
        active: false,
        updatedAt: Date.now(),
        playing: null,
        queue: []
      };
      await writeIfChanged(inactive);
      return;
    }

    const currentRoot = document.getElementById('currentSong');
    const queueRoot = document.getElementById('queue');

    const playing = currentRoot
      ? readSong(currentRoot, false)
      : null;

    const queue = queueRoot
      ? Array.from(queueRoot.querySelectorAll('.song'))
          .map(song => readSong(song, true))
          .filter(Boolean)
      : [];

    const snapshot = {
      active: true,
      updatedAt: Date.now(),
      playing,
      queue
    };

    await writeIfChanged(snapshot);
  }

  let lastSerialized = '';
  let lastWriteAt = 0;

  async function writeIfChanged(snapshot) {
    const serialized = JSON.stringify({
      active: snapshot.active,
      playing: snapshot.playing,
      queue: snapshot.queue
    });
    const now = Date.now();

    if (serialized === lastSerialized && now - lastWriteAt < 5000) return;

    try {
      await GM.setValue(STORAGE_KEY, snapshot);
      lastSerialized = serialized;
      lastWriteAt = now;
    } catch (error) {
      console.error('[Memo Me Queue Bridge] GM.setValue failed:', error);
    }
  }

  function startPublisher() {
    const run = () => publishQueue().catch(error => {
      console.error('[Memo Me Queue Bridge] publish failed:', error);
    });

    run();
    window.setInterval(run, 1200);

    const roomCard = document.getElementById('roomCard');
    if (roomCard && window.MutationObserver) {
      const observer = new MutationObserver(run);
      observer.observe(roomCard, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class']
      });
    }
  }


  // รับคำสั่งเปิดแท็บคอร์ดจากหน้า Memo Me Live แล้วเก็บ tab ID
  function startMemoTabBridge() {
    window.addEventListener('message', async function (event) {
      if (event.origin !== MEMO_ORIGIN) return;
      const data = event.data;
      if (!data || data.memoMeLiveQueueBridge !== true) return;

      if (data.action === 'close-chord-tabs') {
        await closeManagedChordTabs(false);
        return;
      }
      if (data.action === 'close-chord-tab' && typeof data.requestId === 'string') {
        await closeManagedChordTabs(false, data.requestId);
        return;
      }
      if (data.action !== 'open-chord') return;

      let url;
      try {
        url = new URL(data.url);
      } catch (_) {
        return;
      }

      const host = url.hostname.toLowerCase();
      const allowed = host === 'chordtabs.in.th' || host.endsWith('.chordtabs.in.th')
        || host === 'busk.town' || host.endsWith('.busk.town');
      if (!allowed || !['https:', 'http:'].includes(url.protocol)) return;

      try {
        // Busk tabs carry a short-lived marker so only tabs opened by Memo Me
        // listen for the close signal. The marker is removed from the address
        // bar as soon as the Busk userscript starts.
        const isBusk = host === 'busk.town' || host.endsWith('.busk.town');
        let openUrl = url.href;
        if (isBusk) {
          const token = String(Date.now()) + '-' + String(Math.floor(Math.random() * 1000000000));
          url.searchParams.set(BUSK_MARKER_PARAM, token);
          openUrl = url.href;
        }

        const tab = await GM.openInTab(openUrl, false);

        // Keep the existing tab-ID tracking for Chordtabs. Busk is closed
        // from inside each marked Busk tab, not by passing a foreign tab ID.
        if (!isBusk) {
          if (!tab || !Number.isInteger(tab.id)) {
            console.error('[Memo Me Queue Bridge] openInTab did not return a tab ID:', tab);
            return;
          }
          const current = await GM.getValue(OPEN_TABS_KEY, []);
          const tabs = Array.isArray(current) ? current : [];
          tabs.push({ id: tab.id, url: url.href, requestId: data.requestId || '', openedAt: Date.now() });
          await GM.setValue(OPEN_TABS_KEY, tabs);
        }
      } catch (error) {
        console.error('[Memo Me Queue Bridge] GM.openInTab failed:', error);
      }
    });
  }

  async function closeManagedChordTabs(showResult, requestId) {
    try {
      const saved = await GM.getValue(OPEN_TABS_KEY, []);
      const tabs = Array.isArray(saved) ? saved : [];
      const targets = requestId
        ? tabs.filter(item => item && item.requestId === requestId)
        : tabs;
      if (!targets.length) {
        if (showResult) alert('ไม่พบแท็บคอร์ดที่ Memo Me Live เปิดไว้');
        return 0;
      }

      const validTargets = targets.filter(item => item && Number.isInteger(item.id));
      const results = await Promise.allSettled(
        validTargets.map(item => GM.closeTab(item.id))
      );
      const failedIds = new Set(
        results.map((result, index) => result.status === 'rejected' ? validTargets[index]?.id : null)
          .filter(Number.isInteger)
      );
      const remaining = tabs.filter(item => {
        const isTarget = requestId ? item && item.requestId === requestId : true;
        return !isTarget || (Number.isInteger(item?.id) && failedIds.has(item.id));
      });
      await GM.setValue(OPEN_TABS_KEY, remaining);

      const closed = results.filter(item => item.status === 'fulfilled').length;
      if (showResult) alert('ส่งคำสั่งปิดแท็บแล้ว ' + closed + ' จาก ' + results.length + ' แท็บ');
      return closed;
    } catch (error) {
      console.error('[Memo Me Queue Bridge] close tabs failed:', error);
      if (showResult) alert('ปิดแท็บไม่สำเร็จ กรุณาตรวจสอบสิทธิ์ของ Userscripts');
      return 0;
    }
  }

  async function closeMemoChordTabsFromPanel() {
    if (!confirm('ยืนยันล้างแท็บคอร์ดทั้งหมดที่เปิดจาก Memo Me Live?\\n\\nแท็บ Safari อื่นและแท็บ Memo Me Live จะไม่ถูกปิด')) return;

    const button = document.getElementById('memo-close-chord-tabs');
    if (button) {
      button.disabled = true;
      button.textContent = 'กำลังปิดแท็บ...';
    }
    let commandSent = false;
    try {
      // Notify the opener synchronously before awaiting storage. If Safari
      // closes this tab quickly, the main Memo Me page still receives the
      // request and closes the tabs it tracked through window.open().
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({
            memoMeLive: true,
            action: 'close-chord-tabs'
          }, MEMO_ORIGIN);
          commandSent = true;
        }
      } catch (error) {
        console.error('[Memo Me Queue Bridge] Could not notify opener:', error);
      }

      // Publish the shared close request. Every marked Chordtabs/Busk tab,
      // including this one, closes itself when it sees this request ID.
      const request = {
        requestId: String(Date.now()) + '-' + String(Math.floor(Math.random() * 1000000000)),
        requestedAt: Date.now()
      };
      try {
        await GM.setValue(CLOSE_REQUEST_KEY, request);
        commandSent = true;
      } catch (error) {
        console.error('[Memo Me Queue Bridge] Could not write shared close request:', error);
      }

      // Close legacy tabs opened through GM.openInTab, if any remain.
      try {
        await closeManagedChordTabs(false);
      } catch (error) {
        console.error('[Memo Me Queue Bridge] Legacy tab cleanup failed:', error);
      }

      if (!commandSent) {
        alert('ส่งคำสั่งล้างแท็บไม่สำเร็จ กรุณาตรวจสอบสิทธิ์ของ Userscripts');
      }
    } finally {
      if (button && document.contains(button)) {
        button.disabled = false;
        button.textContent = 'ล้างแท็บคอร์ด';
      }
    }
  }

  function ensurePanel() {
    // Apply the same button appearance even when an older panel already exists.
    // This is presentation-only; the click handler and tab-close logic stay untouched.
    function styleClearTabsButton(button) {
      if (!button) return;
      const styles = {
        display: 'block', width: '100%', margin: '10px 0 0', padding: '9px 10px',
        border: '1px solid rgba(248,113,113,.55)', 'border-radius': '8px',
        background: '#9f3045', color: '#fff', 'font-family': 'Arial,sans-serif',
        'font-size': '12px', 'font-weight': 'bold', 'line-height': 'normal',
        'text-align': 'center', 'text-transform': 'none', 'box-shadow': 'none',
        appearance: 'none', '-webkit-appearance': 'none', 'box-sizing': 'border-box',
        cursor: 'pointer'
      };
      Object.entries(styles).forEach(([name, value]) => button.style.setProperty(name, value, 'important'));
    }

    let panel = document.getElementById('memo-floating-queue');
    if (panel) {
      const contentBox = panel.querySelector('#memo-content');
      if (contentBox && !contentBox.querySelector('#memo-close-chord-tabs')) {
        const closeButton = document.createElement('button');
        closeButton.id = 'memo-close-chord-tabs';
        closeButton.type = 'button';
        closeButton.textContent = 'ล้างแท็บคอร์ด';
        contentBox.appendChild(closeButton);
        closeButton.addEventListener('click', closeMemoChordTabsFromPanel);
      }
      styleClearTabsButton(panel.querySelector('#memo-close-chord-tabs'));
      return panel;
    }

    const style = document.createElement('style');
    style.textContent = `
      #memo-floating-queue {
        position: fixed; top: 90px; right: 14px; width: 280px;
        max-width: calc(100vw - 28px); z-index: 2147483647; color: #fff;
        background: rgba(15,23,42,.96); border: 1px solid rgba(255,255,255,.2);
        border-radius: 14px; box-shadow: 0 5px 22px rgba(0,0,0,.45);
        backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
        font-family: Arial,sans-serif; overflow: hidden;
      }
      #memo-header {
        display:flex; justify-content:space-between; align-items:center;
        padding:11px 13px; font-size:14px; font-weight:bold;
        background:rgba(255,255,255,.12); cursor:move;
        touch-action:none; user-select:none; -webkit-user-select:none;
      }
      #memo-toggle {
        color:white; background:rgba(255,255,255,.15); border:0;
        border-radius:6px; width:28px; height:25px; font-size:18px;
      }
      #memo-content { padding:11px; }
      #memo-close-chord-tabs {
        display:block; width:100%; margin-top:10px; padding:9px 10px;
        border:1px solid rgba(248,113,113,.55); border-radius:8px;
        background:#9f3045; color:#fff; font-size:12px; font-weight:bold;
      }
      #memo-close-chord-tabs:disabled { opacity:.65; }
      /* Keep the Chordtabs button visually identical to the Busk Town button. */
      #memo-floating-queue.memo-chordtabs #memo-close-chord-tabs {
        display:block !important; width:100% !important; margin-top:10px !important;
        padding:9px 10px !important; border:1px solid rgba(248,113,113,.55) !important;
        border-radius:8px !important; background:#9f3045 !important;
        color:#fff !important; -webkit-text-fill-color:#fff !important;
        font-family:Arial,sans-serif !important; font-size:12px !important;
        font-weight:bold !important; line-height:normal !important;
        text-align:center !important; text-transform:none !important;
        box-shadow:none !important; appearance:none !important; -webkit-appearance:none !important;
        box-sizing:border-box !important; cursor:pointer !important;
      }
      #memo-floating-queue.memo-chordtabs #memo-close-chord-tabs:disabled {
        opacity:.65 !important; cursor:default !important;
      }
      .memo-playing,.memo-queue {
        background:rgba(255,255,255,.09); border-radius:9px;
        padding:11px; margin-bottom:9px;
      }
      .memo-queue { margin-bottom:0; }
      .memo-label { color:#9ddcf2; font-size:10px; font-weight:bold; margin-bottom:7px; }
      .memo-song { font-size:14px; font-weight:bold; }
      .memo-empty { color:#cbd5e1; font-size:12px; }
      #memo-floating-queue.memo-collapsed #memo-content { display:none; }
      #memo-floating-queue a { color:#8edcff; text-decoration:underline; }
      .memo-bridge-item { font-size:12px; margin-top:8px; line-height:1.4; }
      .memo-bridge-meta { display:block; color:#cbd5e1; font-size:11px; margin-top:2px; }
      #memo-floating-queue.memo-chordtabs .memo-song,
      #memo-floating-queue.memo-chordtabs .memo-bridge-item,
      #memo-floating-queue.memo-chordtabs .memo-bridge-meta {
        color:#9ddcf2 !important;
      }
      #memo-floating-queue.memo-chordtabs a:link,
      #memo-floating-queue.memo-chordtabs a:visited,
      #memo-floating-queue.memo-chordtabs a:hover,
      #memo-floating-queue.memo-chordtabs a:active {
        color:#9ddcf2 !important;
        -webkit-text-fill-color:#9ddcf2 !important;
      }
    `;
    document.head.appendChild(style);

    panel = document.createElement('div');
    panel.id = 'memo-floating-queue';
    if (location.hostname === 'chordtabs.in.th') panel.classList.add('memo-chordtabs');
    panel.innerHTML = `
      <div id="memo-header">
        <span>🎵 MEMO ME LIVE</span>
        <button id="memo-toggle" type="button">−</button>
      </div>
      <div id="memo-content">
        <div class="memo-playing">
          <div class="memo-label">NOW PLAYING · กำลังเล่น</div>
          <div class="memo-song">กำลังรอข้อมูลจาก Memo Me V3</div>
        </div>
        <div class="memo-queue">
          <div class="memo-label">QUEUE · คิวเพลง</div>
          <div class="memo-empty">กำลังเชื่อมต่อ</div>
        </div>
        <button id="memo-close-chord-tabs" type="button">ล้างแท็บคอร์ด</button>
      </div>
    `;
    document.body.appendChild(panel);

    panel.querySelector('#memo-close-chord-tabs').addEventListener('click', closeMemoChordTabsFromPanel);
    styleClearTabsButton(panel.querySelector('#memo-close-chord-tabs'));

    panel.querySelector('#memo-toggle').addEventListener('click', function () {
      panel.classList.toggle('memo-collapsed');
      this.textContent = panel.classList.contains('memo-collapsed') ? '+' : '−';
    });

    // Drag the panel by its header; keep it inside the visible screen.
    const header = panel.querySelector('#memo-header');
    let dragPointerId = null;
    let startX = 0, startY = 0, startLeft = 0, startTop = 0;

    header.addEventListener('pointerdown', function (event) {
      if (event.target.closest('#memo-toggle')) return;
      const rect = panel.getBoundingClientRect();
      dragPointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      panel.style.left = rect.left + 'px';
      panel.style.top = rect.top + 'px';
      panel.style.right = 'auto';
      try { header.setPointerCapture(event.pointerId); } catch (_) {}
      event.preventDefault();
    });

    header.addEventListener('pointermove', function (event) {
      if (dragPointerId !== event.pointerId) return;
      const maxLeft = Math.max(0, window.innerWidth - panel.offsetWidth);
      const maxTop = Math.max(0, window.innerHeight - panel.offsetHeight);
      const left = Math.min(maxLeft, Math.max(0, startLeft + event.clientX - startX));
      const top = Math.min(maxTop, Math.max(0, startTop + event.clientY - startY));
      panel.style.left = left + 'px';
      panel.style.top = top + 'px';
    });

    function stopDragging(event) {
      if (dragPointerId !== event.pointerId) return;
      dragPointerId = null;
      try { header.releasePointerCapture(event.pointerId); } catch (_) {}
    }
    header.addEventListener('pointerup', stopDragging);
    header.addEventListener('pointercancel', stopDragging);

    return panel;
  }

  function makeSongLink(song) {
    const wrapper = document.createElement('div');
    if (song?.chordUrl) {
      const link = document.createElement('a');
      link.href = song.chordUrl;
      link.target = '_blank';
      // Keep the opener so the chord tab can register itself with Memo Me
      // and request closing only tabs opened by that Memo Me page.
      link.rel = 'opener';
      link.textContent = song.title || 'เปิดหน้าคอร์ดเพลง';
      if (location.hostname === 'chordtabs.in.th') {
        link.style.setProperty('color', '#9ddcf2', 'important');
        link.style.setProperty('-webkit-text-fill-color', '#9ddcf2', 'important');
      }
      wrapper.appendChild(link);
    } else {
      wrapper.textContent = song?.title || 'ยังไม่มีเพลง';
      if (location.hostname === 'chordtabs.in.th') {
        wrapper.style.setProperty('color', '#9ddcf2', 'important');
        wrapper.style.setProperty('-webkit-text-fill-color', '#9ddcf2', 'important');
      }
    }

    if (song?.artist) {
      const meta = document.createElement('span');
      meta.className = 'memo-bridge-meta';
      meta.textContent = song.artist;
      if (location.hostname === 'chordtabs.in.th') {
        meta.style.setProperty('color', '#9ddcf2', 'important');
        meta.style.setProperty('-webkit-text-fill-color', '#9ddcf2', 'important');
      }
      wrapper.appendChild(meta);
    }
    return wrapper;
  }

  function renderSnapshot(snapshot) {
    const panel = ensurePanel();
    const playingNode = panel.querySelector('.memo-song');
    const queueBox = panel.querySelector('.memo-queue');
    if (!playingNode || !queueBox) return;

    if (!snapshot || !snapshot.active) {
      playingNode.textContent = 'กรุณาเปิดห้องใน Memo Me V3';
      clearQueue(queueBox, 'ยังไม่มีข้อมูลคิว');
      return;
    }

    // Keep the last published snapshot visible while Memo Me V3 is in a background tab.
    // Safari may suspend background-tab timers, but cached song links remain useful.

    playingNode.replaceChildren();
    if (snapshot.playing) {
      playingNode.appendChild(makeSongLink(snapshot.playing));
    } else {
      playingNode.textContent = 'ยังไม่มีเพลงที่กำลังเล่น';
    }

    clearQueue(queueBox, '');
    const songs = Array.isArray(snapshot.queue) ? snapshot.queue : [];
    if (!songs.length) {
      const empty = document.createElement('div');
      empty.className = 'memo-empty';
      empty.textContent = 'ยังไม่มีเพลงในคิว';
      queueBox.appendChild(empty);
      return;
    }

    songs.forEach((song, index) => {
      const item = document.createElement('div');
      item.className = 'memo-bridge-item';
      const numbered = {
        title: (index + 1) + '. ' + (song.title || 'เพลงไม่ระบุชื่อ'),
        artist: song.artist || '',
        chordUrl: song.chordUrl || ''
      };
      item.appendChild(makeSongLink(numbered));
      queueBox.appendChild(item);
    });
  }

  function clearQueue(queueBox, message) {
    Array.from(queueBox.children).forEach(child => {
      if (!child.classList.contains('memo-label')) child.remove();
    });
    if (message) {
      const empty = document.createElement('div');
      empty.className = 'memo-empty';
      empty.textContent = message;
      queueBox.appendChild(empty);
    }
  }

  async function startDisplay() {
    ensurePanel();
    let lastRendered = '';

    async function refresh() {
      try {
        // Chordtabs may rebuild its page DOM after document-end; restore our panel if removed.
        ensurePanel();
        const snapshot = await GM.getValue(STORAGE_KEY, null);
        const signature = JSON.stringify(snapshot);
        if (signature !== lastRendered) {
          renderSnapshot(snapshot);
          lastRendered = signature;
        } else if (snapshot?.updatedAt && Date.now() - snapshot.updatedAt > 15000) {
          renderSnapshot(snapshot);
        }
      } catch (error) {
        console.error('[Memo Me Queue Bridge] GM.getValue failed:', error);
        const panel = ensurePanel();
        const playingNode = panel.querySelector('.memo-song');
        if (playingNode) playingNode.textContent = 'อ่านข้อมูลคิวไม่สำเร็จ';
      }
    }

    await refresh();
    window.setInterval(refresh, 1200);
  }

  // Memo Me V3 opens chord pages with page-world window.open(). This
  // userscript runs in Userscripts' isolated content world, so the wrapper
  // must be injected into the page's JavaScript world to intercept those calls.
  function startMemoWindowOpenMarker() {
    if (!isMemoPage) return;

    function memoPageOpenMarkerBridge() {
      const markerParam = '__memo_me_managed_chord_tab';
      function isAllowedChordHost(hostname) {
        const host = hostname.toLowerCase();
        return host === 'chordtabs.in.th' || host.endsWith('.chordtabs.in.th')
          || host === 'busk.town' || host.endsWith('.busk.town');
      }

      const nativeOpen = window.open;
      if (nativeOpen && nativeOpen.__memoMeManagedChordMarker === true) return;

      function markedOpen(url, target, features) {
        let nextUrl = url;
        try {
          const parsed = new URL(String(url), window.location.href);
          if (isAllowedChordHost(parsed.hostname)) {
            const token = String(Date.now()) + '-' + String(Math.floor(Math.random() * 1000000000));
            parsed.searchParams.set(markerParam, token);
            nextUrl = parsed.href;
          }
        } catch (_) {}
        return nativeOpen.call(window, nextUrl, target, features);
      }

      markedOpen.__memoMeManagedChordMarker = true;
      window.open = markedOpen;
    }

    // Userscripts uses this closed-shadow script injection technique for
    // page-world execution while keeping GM APIs in the content world.
    const host = document.createElement('div');
    host.style.display = 'none';
    const shadowRoot = host.attachShadow({ mode: 'closed' });
    const script = document.createElement('script');
    script.textContent = '(' + memoPageOpenMarkerBridge.toString() + ')();';
    shadowRoot.append(script);
    (document.body || document.head || document.documentElement).append(host);
  }

  function isAllowedChordHost(hostname) {
    const host = hostname.toLowerCase();
    return host === 'chordtabs.in.th' || host.endsWith('.chordtabs.in.th')
      || host === 'busk.town' || host.endsWith('.busk.town');
  }

  function startManagedChordLinkMarker() {
    document.addEventListener('click', function (event) {
      const target = event.target instanceof Element
        ? event.target.closest('a[href]')
        : null;
      if (!target) return;

      // On the Memo Me page, mark its chord links. On chord sites, mark only
      // links inside our floating Memo Me queue panel.
      if (!isMemoPage && !target.closest('#memo-floating-queue')) return;

      try {
        const url = new URL(target.href, location.href);
        if (!isAllowedChordHost(url.hostname)) return;
        if (!url.searchParams.has(MANAGED_CHORD_MARKER_PARAM)) {
          const token = String(Date.now()) + '-' + String(Math.floor(Math.random() * 1000000000));
          url.searchParams.set(MANAGED_CHORD_MARKER_PARAM, token);
          target.href = url.href;
        }
      } catch (_) {}
    }, true);
  }

  function startManagedChordTabCloser() {
    if (isMemoPage || !isAllowedChordHost(location.hostname)) return Promise.resolve();

    const currentUrl = new URL(location.href);
    const marker = currentUrl.searchParams.get(MANAGED_CHORD_MARKER_PARAM);
    let markerOpenedAt = 0;

    if (marker) {
      // Markers are timestamped when the tab is opened. Keep that timestamp
      // before removing the marker from the visible address bar.
      markerOpenedAt = Number(marker.split('-')[0]) || 0;
      currentUrl.searchParams.delete(MANAGED_CHORD_MARKER_PARAM);
      history.replaceState(history.state, '', currentUrl.href);
    } else {
      // Safari can drop opener/query metadata on some Busk Town navigations.
      // A direct Memo Me referrer is a safe fallback to identify this tab as
      // managed without affecting tabs opened from other websites.
      let referrerOrigin = '';
      try { referrerOrigin = new URL(document.referrer).origin; } catch (_) {}
      if (referrerOrigin !== MEMO_ORIGIN) return Promise.resolve();
      markerOpenedAt = Number(performance.timeOrigin) || Date.now();
    }

    let lastRequestId = '';
    let checking = false;

    // Userscripts for Safari documents GM.getValue/setValue and GM.closeTab,
    // but does not provide GM.addValueChangeListener. Poll shared storage.
    async function checkCloseRequest() {
      if (checking) return;
      checking = true;
      try {
        const request = await GM.getValue(CLOSE_REQUEST_KEY, null);
        if (request && request.requestId && request.requestId !== lastRequestId) {
          lastRequestId = request.requestId;
          // A tab opened after the clear request must not be closed by it.
          if (Number(request.requestedAt) >= markerOpenedAt) {
            await GM.closeTab(); // No tab ID: close this marked tab only.
          }
        }
      } catch (error) {
        console.error('[Memo Me Queue Bridge] Managed tab close check failed:', error);
      } finally {
        checking = false;
      }
    }

    // If this tab finished loading after a clear request was written, compare
    // timestamps so tabs opened before the tap still close, but later tabs stay.
    return GM.getValue(CLOSE_REQUEST_KEY, null).then(async request => {
      if (request && request.requestId) {
        lastRequestId = request.requestId;
        if (Number(request.requestedAt) >= markerOpenedAt) {
          await GM.closeTab();
          return;
        }
      }
      window.setInterval(checkCloseRequest, 700);
    }).catch(error => {
      console.error('[Memo Me Queue Bridge] Could not initialize tab cleanup listener:', error);
    });
  }

  startManagedChordLinkMarker();
  startMemoWindowOpenMarker();
  if (isMemoPage) {
    startMemoTabBridge();
    startPublisher();
  } else {
    // Initialize the shared-request baseline before showing the clear button,
    // preventing a very fast tap from being mistaken for an old request.
    Promise.resolve(startManagedChordTabCloser()).finally(startDisplay);
  }
})();
