window.handleAdminLoginProcess = async function() {
  try {
    const actor = await window.WebNovelsAuth.login(document.getElementById('adminLoginId').value, document.getElementById('adminLoginPw').value);
    if (!actor.admin) { await window.WebNovelsAuth.logout(); showToast((globalThis.window?.GlobalUI?.literal ?? String)('관리자 권한이 없습니다.')); return; }
    closeAllModals();
    switchWebNovelsView('view-admin-cms');
  } catch(error) { showToast(window.WebNovelsAuth.message(error)); }
};
window.handleAdminLogoutProcess = async function() { return window.handleMemberLogout(); };

(function () {
  let panelGeneration=0;
  const t = key => window.ReaderI18n?.t(key) ?? key;
  const text = (node, key) => {
    if (!node) return;
    if (window.ReaderI18n) window.ReaderI18n.text(node, key);
    else node.textContent = key;
  };
  window.showReaderSignupLogin = (message, email) => {
    const status = document.getElementById('authLoginStatus');
    text(status, message);
    status.hidden = false;
    document.getElementById('authTab-login').click();
    const loginEmail = document.getElementById('loginEmail');
    if (email) loginEmail.value = email.trim().toLowerCase();
    document.getElementById('loginPassword').value = '';
    const modal = document.getElementById('modalAuth');
    if (!modal.classList.contains('active')) openModal('modalAuth');
    loginEmail.focus();
  };
  function panel(mode, preferredKind) {
    const generation=++panelGeneration;
    let backdrop = document.getElementById('modalAuthCompletion');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'modalAuthCompletion';
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML = `<div class="modal-dialog glass-panel auth-completion-dialog" role="dialog" aria-modal="true" aria-labelledby="authCompletionTitle" aria-describedby="authCompletionDescription">
        <div class="modal-header"><h3 id="authCompletionTitle"></h3><button type="button" class="btn btn-ghost" onclick="closeModal('modalAuthCompletion')" aria-label="가입·비밀번호 설정 창 닫기" data-i18n-aria-label="가입·비밀번호 설정 창 닫기" data-i18n="닫기">닫기</button></div>
        <div class="modal-body"><p id="authCompletionDescription" class="auth-form-description"></p><form id="authCompletionForm" aria-describedby="authCompletionMessage">
          <div id="authCompletionProfile" class="auth-form-fields"><p class="auth-form-help" data-i18n="확인한 이메일로 로그인한 뒤 가입을 마쳐주세요. 기존 작가 계정 연결은 운영자에게 문의해주세요.">확인한 이메일로 로그인한 뒤 가입을 마쳐주세요. 기존 작가 계정 연결은 운영자에게 문의해주세요.</p>
            <label for="authCompletionKind" data-i18n="가입 유형">가입 유형</label><select id="authCompletionKind" class="form-control"><option value="author" data-i18n="작가">작가</option><option value="reader" data-i18n="독자">독자</option></select>
            <div id="authAuthorEnrollment"></div>
            <label for="authCompletionName" data-i18n="필명 / 별명 (2~40자)">필명 / 별명 (2~40자)</label><input id="authCompletionName" class="form-control" minlength="2" maxlength="40" autocomplete="nickname" aria-describedby="authCompletionNameHelp">
            <p id="authCompletionNameHelp" class="auth-form-help" data-i18n="표시 이름은 로그인 이메일과 별개입니다. 계정마다 작품과 이용 권한을 따로 관리합니다.">표시 이름은 로그인 이메일과 별개입니다. 계정마다 작품과 이용 권한을 따로 관리합니다.</p>
          </div>
          <div id="authCompletionPassword" class="auth-form-fields"><p id="authNewPasswordHelp" class="auth-form-help" data-i18n="8자 이상 입력해주세요. 저장하면 로그아웃되며 새 비밀번호로 다시 로그인합니다.">8자 이상 입력해주세요. 저장하면 로그아웃되며 새 비밀번호로 다시 로그인합니다.</p><label for="authNewPassword" data-i18n="새 비밀번호">새 비밀번호</label><input id="authNewPassword" class="form-control" type="password" minlength="8" autocomplete="new-password" aria-describedby="authNewPasswordHelp">
            <label for="authNewPasswordConfirm" data-i18n="비밀번호 확인">비밀번호 확인</label><input id="authNewPasswordConfirm" class="form-control" type="password" minlength="8" autocomplete="new-password"></div>
          <p id="authCompletionMessage" class="auth-form-status" role="status" aria-live="polite" aria-atomic="true"></p><button type="submit" class="btn btn-primary auth-form-submit">가입 완료</button>
        </form><nav class="auth-policy-links" aria-label="가입·이용 정책" data-i18n-aria-label="가입·이용 정책"><a href="/company/" data-i18n="이용·문의 안내">이용·문의 안내</a><a href="/policies/terms/" data-i18n="static.terms">이용약관</a><a href="/policies/refund/" data-i18n="static.refunds">환불정책</a></nav></div></div>`;
      document.body.appendChild(backdrop);
    }
    const reset = mode === 'recovery';
    text(document.getElementById('authCompletionTitle'), reset ? '새 비밀번호 설정' : '가입 마무리');
    const description=document.getElementById('authCompletionDescription');
    text(description, reset?'이메일의 비밀번호 재설정 링크로 시작한 요청을 완료합니다.':'가입 유형과 표시 이름을 확인해주세요. 작가 가입에 필요한 동의와 인증 상태는 아래에서 안내합니다.');
    document.getElementById('authCompletionProfile').hidden = reset;
    document.getElementById('authCompletionPassword').hidden = !reset;
    document.getElementById('authCompletionName').required = !reset;
    document.getElementById('authNewPassword').required = reset;
    document.getElementById('authNewPasswordConfirm').required = reset;
    document.getElementById('authCompletionName').disabled = reset;
    document.getElementById('authCompletionKind').disabled = reset;
    document.getElementById('authNewPassword').disabled = !reset;
    document.getElementById('authNewPasswordConfirm').disabled = !reset;
    document.getElementById('authCompletionMessage').removeAttribute?.('data-i18n');
    document.getElementById('authCompletionMessage').textContent = '';
    document.getElementById('authCompletionMessage').classList?.remove('auth-form-error');
    document.getElementById('authNewPassword').value=document.getElementById('authNewPasswordConfirm').value='';
    document.getElementById('authCompletionForm').setAttribute?.('aria-busy','false');
    const submitButton=document.getElementById('authCompletionForm').querySelector('button[type="submit"]');
    if(submitButton){text(submitButton, reset?'비밀번호 저장':'가입 완료');submitButton.disabled=false;}
    const currentAuthor=window.WebNovelsAuth.getActor()?.author;
    document.getElementById('authCompletionName').readOnly=!reset&&!!currentAuthor;
    document.getElementById('authCompletionName').value=!reset&&currentAuthor?currentAuthor.pen_name||'':'';
    const enrollment=document.getElementById('authAuthorEnrollment');
    const selectKind=()=>{
      enrollment.hidden=reset||document.getElementById('authCompletionKind').value!=='author';
      if(!enrollment.hidden)window.AuthorEnrollment?.mount(enrollment);else window.AuthorEnrollment?.reset();
    };
    const kindSelect=document.getElementById('authCompletionKind');
    if(!reset)kindSelect.value=currentAuthor||preferredKind==='author'?'author':'reader';
    kindSelect.onchange=selectKind;selectKind();
    let busy=false;
    document.getElementById('authCompletionForm').onsubmit = async event => {
      event.preventDefault();
      if(busy||generation!==panelGeneration)return;
      busy=true;
      const button = event.target.querySelector('button[type="submit"]');
      if(button)button.disabled = true;
      event.target.setAttribute?.('aria-busy','true');
      const message=document.getElementById('authCompletionMessage');message.classList?.remove('auth-form-error');
      text(message, reset?'비밀번호를 저장하고 있습니다.':'가입 정보를 확인하고 있습니다.');
      try {
        if (reset) {
          const password = document.getElementById('authNewPassword').value;
          if (password !== document.getElementById('authNewPasswordConfirm').value) throw new Error('비밀번호가 일치하지 않습니다.');
          await window.WebNovelsAuth.changePassword(password);
          if(generation!==panelGeneration||backdrop.hidden===true)return;
          document.getElementById('authNewPassword').value = document.getElementById('authNewPasswordConfirm').value = '';
          showToast(t('비밀번호가 변경되었습니다. 다시 로그인해주세요.'));
        } else {
          const kind = document.getElementById('authCompletionKind').value;
          const name = document.getElementById('authCompletionName').value;
          if (kind === 'reader') {
            const message = await window.WebNovelsAuth.completeReaderSignup(name);
            if(generation!==panelGeneration||backdrop.hidden===true)return;
            closeModal('modalAuthCompletion');
            window.showReaderSignupLogin(message);
            return;
          }
          await window.WebNovelsAuth.complete(kind, name);
          if(generation!==panelGeneration||backdrop.hidden===true)return;
          showToast((globalThis.window?.GlobalUI?.literal ?? String)('가입이 완료되었습니다.'));
        }
        closeModal('modalAuthCompletion');
        if (reset) {
          if (document.getElementById('modalAuth')) {
            window.showReaderSignupLogin?.('비밀번호가 변경되었습니다. 새 비밀번호로 다시 로그인해주세요.');
          }
        } else {
          await window.openAccountHome();
        }
      } catch(error) { if(generation===panelGeneration&&backdrop.hidden!==true){text(message, window.WebNovelsAuth.message(error));message.classList?.add('auth-form-error');} }
      finally { if(generation===panelGeneration){busy=false;if(button)button.disabled = false;event.target.setAttribute?.('aria-busy','false');} }
    };
    window.ReaderI18n?.apply(backdrop);
    closeAllModals(); openModal('modalAuthCompletion');
  }
  window.showAuthOnboarding = preferredKind => panel('profile', preferredKind);
  const setLoginStatus = (msg, isError = false) => {
    const status = document.getElementById('authLoginStatus');
    if (!status) return;
    status.removeAttribute?.('data-i18n');
    status.textContent = msg || '';
    status.hidden = !msg;
    status.classList?.toggle?.('auth-form-error', Boolean(msg && isError));
  };
  window.showAuthRecovery = () => panel('recovery');
  window.showAuthRecoveryExpired = message => {
    const msg = t(message || '비밀번호 재설정 링크가 만료되었거나 유효하지 않습니다. 이메일을 입력하고 재설정 메일을 다시 요청해주세요.');
    const modal = document.getElementById('modalAuth');
    if (modal) {
      document.getElementById('authTab-login')?.click?.();
      setLoginStatus(msg, true);
      if (!modal.classList?.contains?.('active')) window.openModal?.('modalAuth');
      document.getElementById('loginEmail')?.focus?.();
    }
    window.showToast?.(msg);
  };
  window.requestAuthReset = async function() {
    const emailInput = document.getElementById('loginEmail');
    const email = String(emailInput?.value || '').trim();
    if (!email.includes('@')) {
      const msg = t('이메일을 입력해주세요.');
      setLoginStatus(msg, true);
      emailInput?.focus?.();
      window.showToast?.(msg);
      return;
    }
    setLoginStatus('비밀번호 재설정 메일을 보내고 있습니다...', false);
    try {
      await window.WebNovelsAuth.reset(email);
      const okMsg = t('가입된 이메일이라면 재설정 메일을 받으실 수 있습니다.');
      setLoginStatus(okMsg + ' 메일함(스팸함 포함)에서 링크를 열어 새 비밀번호를 설정해주세요.', false);
      window.showToast?.(okMsg);
    } catch(error) {
      const errMsg = t(window.WebNovelsAuth.message(error));
      setLoginStatus(errMsg, true);
      window.showToast?.(errMsg);
    }
  };

  let loginSubmitting = false;
  window.submitMemberLoginForm = async function(event) {
    event?.preventDefault?.();
    if (loginSubmitting) return;
    const form = document.getElementById('authForm-login');
    const submitBtn = form?.querySelector?.('button[type="submit"]');
    const emailInput = document.getElementById('loginEmail');
    const passwordInput = document.getElementById('loginPassword');
    const email = String(emailInput?.value || '').trim();
    const password = String(passwordInput?.value || '');
    if (!email || !password) {
      setLoginStatus('이메일과 비밀번호를 입력해주세요.', true);
      window.showToast?.(t('이메일과 비밀번호를 입력해주세요.'));
      return;
    }
    loginSubmitting = true;
    if (submitBtn) submitBtn.disabled = true;
    form?.setAttribute?.('aria-busy', 'true');
    setLoginStatus('로그인 정보를 확인하고 있습니다...', false);
    const intent = window.ReaderWorkActions?.loginIntent();
    try {
      const actor = await window.WebNovelsAuth.login(email, password);
      setLoginStatus('', false);
      const resumed = window.ReaderWorkActions?.resumeLogin(intent, actor);
      window.closeAllModals?.();
      if (resumed) { await resumed; return; }
      await window.openAccountHome?.();
      if (window.WebNovelsAuth.getActor() === actor) window.showToast?.(t('로그인되었습니다.'));
    } catch (error) {
      const msg = t(window.WebNovelsAuth?.message?.(error) || error?.message || '인증 요청에 실패했습니다. 잠시 후 다시 시도해주세요.');
      setLoginStatus(msg, true);
      window.showToast?.(msg);
      if (error?.code === 'ACCOUNT_NOT_LINKED') window.showAuthOnboarding?.();
    } finally {
      loginSubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
      form?.setAttribute?.('aria-busy', 'false');
    }
  };

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('click', event => {
      const loginBtn = event.target?.closest?.('#btnHeaderLogin');
      if (!loginBtn) return;
      event.preventDefault?.();
      window.WebNovelsWallet?.syncUI?.();
      window.openModal?.('modalAuth');
    });
    document.addEventListener('submit', event => {
      if (event.target?.id === 'authForm-login') {
        window.submitMemberLoginForm(event);
      }
    });
  }
  if (window.WebNovelsAuth?.isRecoveryPending?.()) {
    setTimeout(() => { if (window.WebNovelsAuth?.isRecoveryPending?.()) window.showAuthRecovery?.(); }, 0);
  }
})();
