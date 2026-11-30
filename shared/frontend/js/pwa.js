if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

const installButton = document.querySelector('#install-yyc');
const installStatus = document.querySelector('#install-status');
if (installButton) {
  let promptEvent;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  installButton.hidden = standalone || !appleTouch;

  window.addEventListener('beforeinstallprompt', event => {
    if (standalone) return;
    event.preventDefault();
    promptEvent = event;
    installButton.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    promptEvent = undefined;
    installButton.hidden = true;
    installStatus.textContent = 'YYC was installed.';
  });
  installButton.addEventListener('click', async () => {
    if (!promptEvent) {
      installStatus.textContent = 'Open the Share menu and choose Add to Home Screen.';
      return;
    }
    const prompt = promptEvent;
    promptEvent = undefined;
    installButton.hidden = !appleTouch;
    try {
      await prompt.prompt();
    } catch {
      installStatus.textContent = 'Open your browser menu to install YYC.';
    }
  });
}
