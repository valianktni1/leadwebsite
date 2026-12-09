(() => {
  const token = document.currentScript?.dataset.viewToken;
  // Ignore embedded studio/iframe previews and wait until the page is visible.
  if (!token || window.top !== window.self) return;
  let sent = false;
  function record() {
    if (sent || document.visibilityState !== 'visible' || document.prerendering) return;
    sent = true;
    fetch('/demo-analytics/event', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), keepalive: true }).catch(() => {});
    document.removeEventListener('visibilitychange', record);
    document.removeEventListener('prerenderingchange', record);
  }
  document.addEventListener('visibilitychange', record);
  document.addEventListener('prerenderingchange', record);
  record();
})();
