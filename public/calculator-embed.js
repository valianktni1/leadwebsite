(() => {
  if (document.querySelector('ivory-website-calculator')) return;
  const script = document.currentScript;
  const origin = new URL(script.src).origin;
  const source = script.dataset.source || location.pathname.split('/')[1] || 'direct';
  const host = document.createElement('ivory-website-calculator');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = ':host{position:fixed;right:18px;bottom:18px;z-index:2147483000;font-family:Arial,sans-serif}button{font:600 15px Arial,sans-serif;cursor:pointer}button:focus-visible{outline:3px solid #6fa0ff;outline-offset:3px}.launch{border:1px solid #fff8;background:#243853;color:#fff;min-height:50px;padding:15px 22px;border-radius:40px;box-shadow:0 5px 24px #10244033}.launch:hover{background:#172c49}dialog{position:fixed;inset:0;width:min(490px,calc(100vw - 24px));height:min(850px,calc(100dvh - 32px));padding:0;border:0;border-radius:12px;background:#fff;box-shadow:0 20px 80px #0005;max-height:none;max-width:none;overflow:hidden}dialog::backdrop{background:#13203399}.close{position:absolute;top:10px;right:10px;border:0;width:40px;height:40px;border-radius:50%;background:#edf0f5;color:#243853;font-size:23px;z-index:2}iframe{width:100%;height:100%;border:0;display:block}@media(max-width:480px){:host{right:12px;bottom:12px}dialog{width:100vw;height:100dvh;margin:0;border-radius:0}}';
  const button = document.createElement('button'); button.className = 'launch'; button.textContent = 'Website pricing'; button.setAttribute('aria-label', 'Open Ivory Digital website calculator');
  const dialog = document.createElement('dialog'); dialog.setAttribute('aria-label', 'Ivory Digital website calculator');
  const close = document.createElement('button'); close.className = 'close'; close.textContent = '×'; close.setAttribute('aria-label', 'Close website calculator');
  let iframe;
  button.onclick = () => {
    if (!iframe) { iframe = document.createElement('iframe'); iframe.title = 'Website calculator by Ivory Digital'; iframe.src = origin + '/website-calculator/?source=' + encodeURIComponent(source); dialog.append(iframe); }
    dialog.showModal(); close.focus();
  };
  close.onclick = () => dialog.close();
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => button.focus());
  dialog.append(close); root.append(style, button, dialog); document.body.append(host);
})();
