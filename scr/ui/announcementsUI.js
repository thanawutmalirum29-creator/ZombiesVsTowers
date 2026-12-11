// Presentation-only public announcements. This module never reads/writes saves,
// account state or command endpoints, and never runs in Legacy/preview mode.
const POLL_MS = 300000;
let previous = null;
export function installAnnouncements({ enabled = () => false, fetcher = (...args) => fetch(...args),
  now = () => performance.now(), signal } = {}) {
  previous?.();
  const footer = document.querySelector('#baseView .base-footer');
  if (!footer || !enabled() || signal?.aborted) return () => {};
  const button = document.createElement('button');
  button.type = 'button'; button.id = 'gameAnnouncements'; button.hidden = true;
  button.setAttribute('aria-haspopup', 'dialog'); footer.append(button);
  let stopped = false, overlay = null, items = [], serverTime = 0, receivedAt = 0;
  let lastAttempt = -Infinity, pollTimer = null, expiryTimer = null, pending = null;
  const node = (tag, text, className) => {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    if (className) item.className = className;
    return item;
  };
  const clock = () => serverTime + Math.max(0, now() - receivedAt);
  const active = () => items.filter(item => item.startsAt <= clock() && item.endsAt > clock());
  function close() {
    overlay?.remove(); overlay = null;
    if (button.isConnected && !button.hidden) button.focus();
  }
  function fillDialog() {
    if (!overlay) return;
    const list = overlay.querySelector('.announcement-list');
    list.replaceChildren(...active().map(item => {
      const article = node('article', undefined, 'announcement-card');
      article.dataset.severity = item.severity;
      article.append(node('h3', item.title), node('p', item.body));
      return article;
    }));
  }
  function render() {
    clearTimeout(expiryTimer);
    const rows = enabled() && !stopped ? active() : [];
    button.hidden = rows.length === 0;
    button.textContent = 'ประกาศจากเกม · ' + rows.length;
    if (!rows.length) { close(); return; }
    fillDialog();
    expiryTimer = setTimeout(render, Math.min(2147483647, Math.max(1, Math.min(...rows.map(row => row.endsAt)) - clock())));
  }
  function schedule() {
    clearTimeout(pollTimer);
    if (!stopped && !document.hidden && enabled()) pollTimer = setTimeout(refresh, Math.max(1, POLL_MS - (now() - lastAttempt)));
  }
  async function refresh() {
    if (stopped || !enabled() || document.hidden) { render(); return; }
    render();
    if (pending) return;
    if (now() - lastAttempt < POLL_MS) { schedule(); return; }
    lastAttempt = now();
    const controller = new AbortController(); pending = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetcher('/api/events', { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'application/json' } });
      if (!response.ok) throw Error('Announcements unavailable');
      const data = await response.json();
      if (!Number.isSafeInteger(data.serverTime) || !Array.isArray(data.events) || data.events.length > 5) throw Error('Invalid announcements');
      for (const item of data.events) if (!item || item.type !== 'announcement' || typeof item.id !== 'string' || item.id.length > 64
        || !Number.isSafeInteger(item.revision) || item.revision < 1 || typeof item.title !== 'string' || item.title.length > 80
        || typeof item.body !== 'string' || item.body.length > 1500 || !['info', 'warning'].includes(item.severity)
        || !Number.isSafeInteger(item.startsAt) || !Number.isSafeInteger(item.endsAt)
        || item.startsAt > data.serverTime || item.endsAt <= data.serverTime) throw Error('Invalid announcement');
      if (stopped || !enabled()) return;
      items = data.events; serverTime = data.serverTime; receivedAt = now(); render();
    } catch {
      // An unavailable presentation feed must never block startup, combat or
      // account recovery. Hide stale/cancelled text until a later fresh read.
      items = []; render();
    } finally { clearTimeout(timeout); if (pending === controller) pending = null; schedule(); }
  }
  function open() {
    if (!active().length || !enabled()) return;
    if (!document.getElementById('announcementStyles')) {
      const style = node('link'); style.id = 'announcementStyles'; style.rel = 'stylesheet';
      style.href = new URL('../../assets/announcements.css', import.meta.url).href; document.head.append(style);
    }
    close();
    overlay = node('div', undefined, 'overlay announcements-overlay');
    // The shared dialog observer needs visibility immediately, before this
    // optional stylesheet finishes loading (the base .overlay is display:none).
    overlay.style.display = 'grid';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'announcementTitle');
    overlay.tabIndex = -1;
    const panel = node('section', undefined, 'announcements-panel');
    const heading = node('h2', 'ประกาศจากเกม'); heading.id = 'announcementTitle';
    const closeButton = node('button', 'ปิดประกาศ'); closeButton.type = 'button'; closeButton.id = 'closeAnnouncements'; closeButton.addEventListener('click', close);
    panel.append(heading, node('div', undefined, 'announcement-list'), closeButton); overlay.append(panel);
    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    overlay.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key === 'Tab') { event.preventDefault(); closeButton.focus(); }
    });
    document.body.append(overlay); fillDialog();
    queueMicrotask(() => { if (closeButton.isConnected) closeButton.focus(); });
  }
  const visible = () => { if (document.hidden) clearTimeout(pollTimer); else void refresh(); };
  function dispose() {
    if (stopped) return;
    stopped = true; pending?.abort(); clearTimeout(pollTimer); clearTimeout(expiryTimer); close(); button.remove();
    document.removeEventListener('visibilitychange', visible);
    window.removeEventListener('zvt:content-network-ready', visible);
    window.removeEventListener('pagehide', dispose);
    signal?.removeEventListener('abort', dispose);
    if (previous === dispose) previous = null;
  }
  previous = dispose;
  button.addEventListener('click', open);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('zvt:content-network-ready', visible);
  window.addEventListener('pagehide', dispose);
  signal?.addEventListener('abort', dispose, { once: true });
  void refresh();
  return dispose;
}
