// ==UserScript==
// @name         Memo Me Live Queue Bridge
// @description  Shares the active Memo Me V3 playing song and queue with Chordtabs and Busk Town
// @match        https://pachnasak1-png.github.io/Memo-me-v2/*
// @match        https://chordtabs.in.th/*
// @match        https://busk.town/*
// @grant        GM.getValue
// @grant        GM.setValue
// @inject-into  content
// @run-at       document-end
// ==/UserScript==

(function () {
  'use strict';

  const STORAGE_KEY = 'memo_me_live_queue_v1';
  const MEMO_HOST = 'pachnasak1-png.github.io';
  const isMemoPage = location.hostname === MEMO_HOST;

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

  function ensurePanel() {
    let panel = document.getElementById('memo-floating-queue');
    if (panel) return panel;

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
      </div>
    `;
    document.body.appendChild(panel);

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
      link.rel = 'noopener noreferrer';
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

  if (isMemoPage) {
    startPublisher();
  } else {
    startDisplay();
  }
})();
