// Stage 39: EVM (0x...), Tron (T...), Solana (Base58) wallet linking and Web3 Auth UI.
(function () {
  'use strict';

  const CHAINS = { EVM: 'EVM (AVAX/ETH/BNB)', TRON: 'Tron (TRC-20)', SOLANA: 'Solana' };
  let busy = false;
  const tr=(key,fallback)=>window.ReaderI18n?.t('static.'+key)||fallback;

  const $ = id => document.getElementById(id);
  const enabled = () => window.WEBNOVELS_CONFIG?.walletAuthEnabled === true;

  function toHex(bytes) {
    return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function setStatus(id, message) {
    const el = $(id);
    if (el) el.textContent = message || '';
  }

  async function requestAddressAndSign(chain, messageProvider) {
    if (chain === 'EVM') {
      const eth = window.ethereum;
      if (!eth || typeof eth.request !== 'function') {
        throw Object.assign(Error('EVM (AVAX/ETH/BNB) 지갑(MetaMask 등)이 설치되어 있지 않습니다.'), { code: 'WALLET_PROVIDER_NOT_FOUND' });
      }
      const accounts = await eth.request({ method: 'eth_requestAccounts' });
      const address = Array.isArray(accounts) ? accounts[0] : null;
      if (!address) throw Object.assign(Error('연결된 EVM 주소를 가져오지 못했습니다.'), { code: 'INVALID_WALLET_ADDRESS' });
      const challenge = await messageProvider(address);
      const signature = await eth.request({ method: 'personal_sign', params: [challenge.message, address] });
      return { address, challengeId: challenge.challengeId, signature, provider: 'eip1193' };
    }

    if (chain === 'TRON') {
      const tronLink = window.tronLink;
      if (tronLink && typeof tronLink.request === 'function') {
        await tronLink.request({ method: 'tron_requestAccounts' });
      }
      const tronWeb = tronLink?.tronWeb || window.tronWeb;
      const address = tronWeb?.defaultAddress?.base58;
      if (!tronWeb?.trx?.signMessageV2 || !address) {
        throw Object.assign(Error('Tron 지갑(TronLink 등)을 연결할 수 없습니다.'), { code: 'WALLET_PROVIDER_NOT_FOUND' });
      }
      const challenge = await messageProvider(address);
      const signature = await tronWeb.trx.signMessageV2(challenge.message);
      return { address, challengeId: challenge.challengeId, signature, provider: 'tronlink' };
    }

    if (chain === 'SOLANA') {
      const sol = window.phantom?.solana || window.solana;
      if (!sol || typeof sol.connect !== 'function' || typeof sol.signMessage !== 'function') {
        throw Object.assign(Error('Solana 지갑(Phantom 등)이 설치되어 있지 않습니다.'), { code: 'WALLET_PROVIDER_NOT_FOUND' });
      }
      const connected = await sol.connect();
      const pub = connected?.publicKey || sol.publicKey;
      const address = typeof pub?.toBase58 === 'function' ? pub.toBase58() : pub?.toString?.();
      if (!address) throw Object.assign(Error('Solana 공개키 주소를 가져오지 못했습니다.'), { code: 'INVALID_WALLET_ADDRESS' });
      const challenge = await messageProvider(address);
      const encoded = new TextEncoder().encode(challenge.message);
      const signed = await sol.signMessage(encoded, 'utf8');
      const sigRaw = signed?.signature ?? signed;
      if (!ArrayBuffer.isView(sigRaw) || sigRaw.byteLength !== 64) {
        throw Object.assign(Error('Solana 서명 형식이 올바르지 않습니다.'), { code: 'INVALID_WALLET_SIGNATURE' });
      }
      const sigBytes = new Uint8Array(sigRaw.buffer, sigRaw.byteOffset, 64);
      return { address, challengeId: challenge.challengeId, signature: toHex(sigBytes), provider: 'solana-standard' };
    }

    throw Object.assign(Error('지원하지 않는 블록체인 네트워크입니다.'), { code: 'INVALID_WALLET_ADDRESS' });
  }

  function renderWalletList(wallets) {
    const list = $('myWalletList');
    if (!list) return;
    list.replaceChildren();
    if (!Array.isArray(wallets) || !wallets.length) {
      const empty = document.createElement('p');
      empty.className = 'text-muted small';
      empty.textContent = '아직 연결·매칭된 지갑이 없습니다. 지갑 연결 후 서명 로그인 및 코인 충전 검증에 사용할 수 있습니다.';
      list.append(empty);
      return;
    }
    for (const wallet of wallets) {
      const row = document.createElement('div');
      row.className = 'wallet-item-row';
      row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border-color,rgba(255,255,255,0.08));';
      const info = document.createElement('div');
      const chainBadge = document.createElement('strong');
      chainBadge.textContent = (CHAINS[wallet.chain] || wallet.chain) + (wallet.walletLabel ? ` · ${wallet.walletLabel}` : '');
      const addrLine = document.createElement('div');
      addrLine.className = 'text-muted small';
      addrLine.style.wordBreak = 'break-all';
      addrLine.textContent = wallet.addressDisplay || wallet.addressNormalized || '';
      info.append(chainBadge, addrLine);

      const unlinkBtn = document.createElement('button');
      unlinkBtn.type = 'button';
      unlinkBtn.className = 'btn btn-outline btn-sm';
      unlinkBtn.textContent = '해제';
      unlinkBtn.onclick = () => unlinkWallet(wallet.id);
      row.append(info, unlinkBtn);
      list.append(row);
    }
  }

  async function refreshWallets() {
    syncUI();
    if (!enabled() || !window.WebNovelsAuth?.getActor()) return [];
    setStatus('myWalletStatus', '연결된 지갑 목록을 불러오는 중입니다.');
    try {
      const result = await window.WebNovelsAuth.api('/api/v2/wallets');
      const wallets = Array.isArray(result?.wallets) ? result.wallets : [];
      renderWalletList(wallets);
      setStatus('myWalletStatus', wallets.length ? `연결된 지갑 ${wallets.length}개` : '');
      return wallets;
    } catch (error) {
      setStatus('myWalletStatus', window.WebNovelsAuth?.message?.(error) || '지갑 목록을 불러오지 못했습니다.');
      return [];
    }
  }

  async function linkWallet(chain, label = '', options = {}) {
    if (busy) return null;
    if (!enabled()) {
      const msg = '지갑 연결 기능이 아직 활성화되지 않았습니다.';
      setStatus('myWalletStatus', msg);
      window.showToast?.(msg);
      return null;
    }
    if (!window.WebNovelsAuth?.getActor()) {
      window.openModal?.('modalAuth');
      return null;
    }
    busy = true;
    setStatus('myWalletStatus', `${CHAINS[chain] || chain} 서명 확인을 진행합니다...`);
    try {
      const signed = await requestAddressAndSign(chain, address => {
        if(options.matches&&!options.matches(address))throw Error('ADDRESS_MISMATCH');
        return window.WebNovelsAuth.api('/api/v2/wallets/challenge', {
        method: 'POST',
        body: JSON.stringify({ chain, address })
      });});
      const verified = await window.WebNovelsAuth.api('/api/v2/wallets/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: signed.challengeId,
          chain,
          address: signed.address,
          signature: signed.signature,
          label: typeof label === 'string' ? label.trim().slice(0, 40) : '',
          provider: signed.provider
        })
      });
      await refreshWallets();
      const msg = verified?.alreadyLinked ? '지갑 소유 서명을 다시 확인했습니다.' : '회원 계정에 지갑 주소가 자동 매칭되었습니다.';
      setStatus('myWalletStatus', msg);
      window.showToast?.(msg);
      return verified;
    } catch (error) {
      if(options.reportErrors)throw error;
      const msg = error?.code === 'WALLET_PROVIDER_NOT_FOUND'
        ? error.message
        : (window.WebNovelsAuth?.message?.(error) || error?.message || '지갑 연결에 실패했습니다.');
      setStatus('myWalletStatus', msg);
      window.showToast?.(msg);
      return null;
    } finally {
      busy = false;
    }
  }

  async function unlinkWallet(walletId) {
    if (busy || !enabled() || !window.WebNovelsAuth?.getActor()) return false;
    busy = true;
    setStatus('myWalletStatus', '지갑 연결을 해제하는 중입니다.');
    try {
      await window.WebNovelsAuth.api('/api/v2/wallets/unlink', {
        method: 'POST',
        body: JSON.stringify({ walletId })
      });
      await refreshWallets();
      setStatus('myWalletStatus', '지갑 연결을 해제했습니다.');
      window.showToast?.('지갑 연결을 해제했습니다.');
      return true;
    } catch (error) {
      const msg = window.WebNovelsAuth?.message?.(error) || error?.message || '지갑 연결 해제에 실패했습니다.';
      setStatus('myWalletStatus', msg);
      window.showToast?.(msg);
      return false;
    } finally {
      busy = false;
    }
  }

  async function loginWithWallet(chain) {
    if (busy) return null;
    if (!enabled()) {
      const msg = '지갑 로그인이 아직 활성화되지 않았습니다.';
      setStatus('walletLoginStatus', msg);
      window.showToast?.(msg);
      return null;
    }
    busy = true;
    setStatus('walletLoginStatus', tr('signing','지갑 서명 로그인을 확인합니다...'));
    try {
      const signed = await requestAddressAndSign(chain, async address => {
        const res = await fetch('/api/v2/auth/wallet/challenge', {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chain, address })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(Error(body.error || 'WALLET_CHALLENGE_FAILED'), { code: body.error, status: res.status });
        return body;
      });
      const actor = await window.WebNovelsAuth.loginWithWallet({
        challengeId: signed.challengeId,
        chain,
        address: signed.address,
        signature: signed.signature
      });
      setStatus('walletLoginStatus', tr('signedIn','지갑 서명 로그인이 완료되었습니다.'));
      window.closeAllModals?.();
      await window.openAccountHome?.();
      window.showToast?.(tr('signedIn','지갑 서명 승인으로 로그인했습니다.'));
      return actor;
    } catch (error) {
      const msg = error?.code==='WALLET_PROVIDER_NOT_FOUND'?tr('noProvider',error.message):tr('signError','지갑 서명 로그인에 실패했습니다.');
      setStatus('walletLoginStatus', msg);
      window.showToast?.(msg);
      return null;
    } finally {
      busy = false;
    }
  }

  function syncUI() {
    const active = enabled();
    const loginBox = $('walletLoginBox');
    if (loginBox) loginBox.hidden = !active;
    const mySection = $('myWalletSection');
    if (mySection) mySection.hidden = !active || !window.WebNovelsAuth?.getActor();
  }

  function reset() {
    setStatus('walletLoginStatus', '');
    setStatus('myWalletStatus', '');
    $('myWalletList')?.replaceChildren();
    syncUI();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState && document.readyState !== 'loading') syncUI();
    else if (document.addEventListener) document.addEventListener('DOMContentLoaded', () => { syncUI(); });
  }

  window.WebNovelsWallet = {
    syncUI,
    reset,
    refreshWallets,
    linkWallet,
    unlinkWallet,
    loginWithWallet
  };
})();
