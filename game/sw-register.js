// Updates wait for the player. Accepting in another tab never forces this tab
// to reload in the middle of a game.
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) {
    window.swReady = Promise.resolve(null);
    return;
  }

  let registration, offeredWorker, banner, message, updateButton, laterButton, reopenButton;
  let accepted = false;
  let refreshing = false;
  let activationTimer;
  let controller = navigator.serviceWorker.controller;
  let lastCheck = 0;

  function reloadOnce() {
    if (refreshing) return;
    refreshing = true;
    clearTimeout(activationTimer);
    window.location.reload();
  }

  function workerVersion(worker) {
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = version => {
        clearTimeout(timeout);
        channel.port1.close();
        resolve(version);
      };
      const timeout = setTimeout(() => finish(null), 1500);
      channel.port1.onmessage = event => finish(event.data && event.data.version);
      try { worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]); }
      catch (_) { finish(null); }
    });
  }

  function createPrompt() {
    if (banner) return;
    const style = document.createElement('style');
    style.textContent = `
      #pwa-update-banner, #pwa-update-reopen {
        position: fixed; z-index: 100000; color: #f5deb3;
        background: #3b2f2f; border: 2px solid #d4aa55; border-radius: 10px;
        font: 14px/1.5 system-ui, sans-serif; box-shadow: 0 4px 20px #0008;
      }
      #pwa-update-banner {
        top: max(12px, env(safe-area-inset-top)); left: 50%; transform: translateX(-50%);
        box-sizing: border-box; width: min(520px, calc(100% - 24px)); padding: 16px;
      }
      #pwa-update-banner p { margin: 0 0 12px; }
      #pwa-update-banner button, #pwa-update-reopen {
        min-height: 44px; padding: 10px 16px; cursor: pointer; font: inherit;
      }
      #pwa-update-banner button { border-radius: 6px; border: 1px solid #d4aa55; }
      #pwa-update-btn { background: #e6bd66; color: #241b16; margin-right: 8px; }
      #pwa-dismiss-btn { background: transparent; color: #f5deb3; }
      #pwa-update-banner button:focus-visible, #pwa-update-reopen:focus-visible {
        outline: 3px solid white; outline-offset: 3px;
      }
      #pwa-update-banner button:disabled { opacity: .65; cursor: wait; }
      #pwa-update-reopen { top: max(12px, env(safe-area-inset-top)); right: max(12px, env(safe-area-inset-right)); }
      #pwa-update-banner[hidden], #pwa-update-reopen[hidden] { display: none; }
    `;
    document.head.appendChild(style);
    banner = document.createElement('section');
    banner.id = 'pwa-update-banner';
    banner.setAttribute('aria-label', 'Game update');
    banner.innerHTML = `
      <p id="pwa-update-message" role="status" aria-live="polite"></p>
      <p>Reload to use the new version. You can keep playing until you're ready.</p>
      <button id="pwa-update-btn" type="button">Update &amp; reload</button>
      <button id="pwa-dismiss-btn" type="button">Later</button>
    `;
    message = banner.querySelector('#pwa-update-message');
    updateButton = banner.querySelector('#pwa-update-btn');
    laterButton = banner.querySelector('#pwa-dismiss-btn');
    reopenButton = document.createElement('button');
    reopenButton.id = 'pwa-update-reopen';
    reopenButton.type = 'button';
    reopenButton.textContent = 'Update available';
    reopenButton.hidden = true;
    document.body.append(banner, reopenButton);

    laterButton.addEventListener('click', () => {
      banner.hidden = true;
      reopenButton.hidden = false;
      reopenButton.focus();
    });
    reopenButton.addEventListener('click', () => {
      reopenButton.hidden = true;
      banner.hidden = false;
      updateButton.focus();
    });
    updateButton.addEventListener('click', () => {
      if (accepted) return;
      accepted = true;
      updateButton.disabled = laterButton.disabled = true;
      message.textContent = 'Updating Holes…';
      // Another tab may already have activated the offered worker.
      const waiting = registration && registration.waiting;
      if (!waiting) { reloadOnce(); return; }
      const failed = () => {
        accepted = false;
        updateButton.disabled = laterButton.disabled = false;
        message.textContent = 'The update could not finish. Please try again.';
      };
      activationTimer = setTimeout(failed, 15000);
      try { waiting.postMessage('skipWaiting'); }
      catch (_) { clearTimeout(activationTimer); failed(); }
    });
  }

  async function offerUpdate(worker) {
    if (!worker || worker === offeredWorker) return;
    offeredWorker = worker;
    createPrompt();
    banner.hidden = false;
    reopenButton.hidden = true;
    message.textContent = 'A new version of Holes is ready.';
    const version = await workerVersion(worker);
    if (offeredWorker === worker && !accepted && version != null) {
      message.textContent = `Holes version ${version} is ready.`;
      reopenButton.textContent = `Update to version ${version}`;
    }
  }

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const previous = controller;
    controller = navigator.serviceWorker.controller;
    if (accepted) reloadOnce();
    else if (previous && controller) offerUpdate(controller);
    // A first installation claiming the page is not an update or a reload.
  });

  function watchWorker(worker) {
    if (!worker) return;
    const stateChanged = () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(worker);
    };
    worker.addEventListener('statechange', stateChanged);
    stateChanged();
  }

  async function checkForUpdate() {
    if (!registration || document.hidden || navigator.onLine === false) return;
    if (Date.now() - lastCheck < 60000) return;
    lastCheck = Date.now();
    try { await registration.update(); } catch (_) { /* Retry when online/focused. */ }
  }

  async function register() {
    try {
      registration = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
      registration.addEventListener('updatefound', () => watchWorker(registration.installing));
      watchWorker(registration.installing);
      if (registration.waiting && navigator.serviceWorker.controller) offerUpdate(registration.waiting);
      setInterval(checkForUpdate, 60 * 60 * 1000);
      window.addEventListener('focus', checkForUpdate);
      window.addEventListener('online', checkForUpdate);
      document.addEventListener('visibilitychange', checkForUpdate);
      checkForUpdate();
      return registration;
    } catch (err) {
      console.warn('[PWA] Registration failed:', err);
      return null;
    }
  }

  // Resolve registration even when this script is loaded after window.load.
  window.swReady = document.readyState === 'complete'
    ? register()
    : new Promise(resolve => window.addEventListener('load', () => resolve(register()), { once: true }));
})();
