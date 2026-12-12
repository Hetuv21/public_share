(() => {
  'use strict';
  const cfg = window.PUBLIC_SHARE_CONFIG || {};
  const $ = id => document.getElementById(id);
  const bridge = $('bridgeFrame');
  const pending = new Map();
  const readyWaiters = [];
  let bridgeTarget = null;
  let bridgeReady = false;
  let readyTimer;
  const clientKey = 'cth_share_client_id';
  let clientId = localStorage.getItem(clientKey);
  if (!clientId) { clientId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`; localStorage.setItem(clientKey, clientId); }

  const url = String(cfg.APPS_SCRIPT_URL || '');
  if (!url.startsWith('https://script.google.com/macros/s/') || url.includes('PASTE_')) {
    showError('createError', 'Backend URL abhi configure nahi hua. Apps Script deployment ke baad public-share-site/config.js update karo.');
  } else {
    const bridgeUrl = new URL(url);
    bridgeUrl.search = '?action=bridge';
    bridge.src = bridgeUrl.toString();
    readyTimer = setTimeout(() => { if (!bridgeReady) showError('createError', 'Secure share backend connect nahi hua. Apps Script deployment aur PUBLIC_SHARE_ORIGIN check karo.'); }, 12000);
  }

  window.addEventListener('message', event => {
    // Apps Script may serve HTMLService from a nested *-script.googleusercontent.com
    // frame, so its WindowProxy can differ from the outer iframe's contentWindow.
    const trustedBridgeOrigin = event.origin === 'https://script.google.com' || /^https:\/\/(?:[a-z0-9-]+-)?script\.googleusercontent\.com$/i.test(event.origin);
    if (bridgeTarget ? event.source !== bridgeTarget : (event.source !== bridge.contentWindow && !trustedBridgeOrigin)) return;
    const msg = event.data;
    if (!msg || msg.channel !== 'cth-public-share') return;
    if (msg.type === 'ready') { bridgeTarget = event.source; bridgeReady = true; clearTimeout(readyTimer); hideError('createError'); readyWaiters.splice(0).forEach(resolve => resolve()); return; }
    if (msg.type !== 'response' || !pending.has(msg.id)) return;
    const request = pending.get(msg.id); pending.delete(msg.id); clearTimeout(request.timeout);
    msg.ok ? request.resolve(msg.result) : request.reject(new Error(msg.error || 'Share request failed.'));
  });

  function rpc(method, args) {
    if (!bridgeReady) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const index = readyWaiters.indexOf(onReady);
          if (index >= 0) readyWaiters.splice(index, 1);
          reject(new Error('Backend bridge ready nahi hua. Apps Script URL, latest deployment, PUBLIC_SHARE_ORIGIN aur Bridge.html check karo.'));
        }, 15000);
        const onReady = () => { clearTimeout(timer); rpc(method, args).then(resolve, reject); };
        readyWaiters.push(onReady);
      });
    }
    const id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Request time out hua. Connection check karke retry karo.')); }, 25000);
      pending.set(id, { resolve, reject, timeout });
      (bridgeTarget || bridge.contentWindow).postMessage({ channel: 'cth-public-share', type: 'request', id, method, args }, '*');
    });
  }

  $('shareText').addEventListener('input', () => $('charCount').textContent = `${$('shareText').value.length.toLocaleString()} / 10,000`);
  function setMode(mode) {
    const sharing = mode === 'share';
    $('shareMode').classList.toggle('active', sharing); $('shareMode').setAttribute('aria-pressed', String(sharing));
    $('receiveMode').classList.toggle('active', !sharing); $('receiveMode').setAttribute('aria-pressed', String(!sharing));
    $('createPanel').classList.toggle('hidden', !sharing); $('resultPanel').classList.toggle('hidden', !sharing || !$('shareOtp').dataset.ready);
    $('redeemPanel').classList.toggle('hidden', sharing);
    if (!sharing) $('redeemOtp').focus();
  }
  $('shareMode').addEventListener('click', () => setMode('share'));
  $('receiveMode').addEventListener('click', () => setMode('receive'));
  $('createBtn').addEventListener('click', async () => {
    const button = $('createBtn');
    hideError('createError'); button.disabled = true; button.querySelector('span').textContent = 'Creating secure share…';
    try {
      const result = await rpc('createShare', [$('shareText').value, clientId, Number($('expiryMinutes').value)]);
      const receiveUrl = new URL(location.href); receiveUrl.search = ''; receiveUrl.hash = '';
      receiveUrl.searchParams.set('receive', '1');
      $('shareUrl').value = receiveUrl.href; $('shareOtp').textContent = result.otp; $('shareOtp').dataset.ready = '1';
      const wantQr = $('includeQr').checked;
      $('qrWrap').classList.toggle('hidden', !wantQr); $('resultPanel').querySelector('.result-layout').classList.toggle('without-qr', !wantQr);
      $('resultPanel').classList.remove('hidden'); $('resultPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (wantQr) drawQr(receiveUrl.href); startCountdown(result.expiresAt);
    } catch (error) { showError('createError', error.message); }
    finally { button.disabled = false; button.querySelector('span').textContent = 'Create secure share'; }
  });
  $('copyLink').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('shareUrl').value); $('copyLink').textContent = 'Copied!'; setTimeout(() => $('copyLink').textContent = 'Copy', 1500); }
    catch (_) { $('shareUrl').select(); document.execCommand('copy'); $('copyLink').textContent = 'Copied!'; }
  });
  $('newShare').addEventListener('click', () => { $('resultPanel').classList.add('hidden'); delete $('shareOtp').dataset.ready; $('shareText').value = ''; $('charCount').textContent = '0 / 10,000'; $('shareText').focus(); });
  const query = new URLSearchParams(location.search);
  if (query.has('receive')) setMode('receive');
  $('redeemBtn').addEventListener('click', async () => {
    const button = $('redeemBtn'); hideError('redeemError'); button.disabled = true; button.querySelector('span').textContent = 'Verifying code…';
    try {
      const result = await rpc('redeemShare', [$('redeemOtp').value, clientId]);
      $('revealedContent').textContent = result.text; $('redeemedText').classList.remove('hidden'); $('redeemBtn').querySelector('span').textContent = 'Refresh text';
    } catch (error) { showError('redeemError', error.message); button.disabled = false; }
    finally { if (!$('redeemBtn').classList.contains('hidden')) button.querySelector('span').textContent = $('redeemedText').classList.contains('hidden') ? 'Unlock text' : 'Refresh text'; }
  });
  $('redeemOtp').addEventListener('input', () => $('redeemOtp').value = $('redeemOtp').value.replace(/\D/g, '').slice(0, 8));
  $('redeemOtp').addEventListener('keydown', event => { if (event.key === 'Enter') $('redeemBtn').click(); });

  function drawQr(value) {
    const box = $('qrCode'); box.innerHTML = '<span>Loading QR code…</span>';
    if (window.QRCode) { box.innerHTML = ''; new QRCode(box, { text: value, width: 150, height: 150, correctLevel: QRCode.CorrectLevel.M }); return; }
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'; script.onload = () => { box.innerHTML = ''; new QRCode(box, { text: value, width: 150, height: 150, correctLevel: QRCode.CorrectLevel.M }); };
    script.onerror = () => { box.innerHTML = '<span>QR unavailable<br>Copy the share link</span>'; }; document.head.appendChild(script);
  }
  function startCountdown(expiresAt) {
    const update = () => { const left = Math.max(0, expiresAt - Date.now()); const mins = String(Math.floor(left / 60000)).padStart(2, '0'); const secs = String(Math.floor(left % 60000 / 1000)).padStart(2, '0'); $('expiryCountdown').textContent = left ? `Expires in ${mins}:${secs}` : 'Share expired'; if (!left) clearInterval(timer); };
    update(); const timer = setInterval(update, 1000);
  }
  function showError(id, message) { const box = $(id); box.textContent = message; box.classList.remove('hidden'); }
  function hideError(id) { $(id).classList.add('hidden'); }
})();
