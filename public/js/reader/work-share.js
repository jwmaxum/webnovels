(() => {
  'use strict';
  const get = id => document.getElementById(id);
  let generation = 0;
  function reset() {
    ++generation;
    const trigger = get('detailShareLink'), dialog = get('workShareDialog');
    if (dialog?.open) dialog.close();
    if (trigger) { trigger.onclick = null; trigger.hidden = true; }
    if (get('workShareUrl')) get('workShareUrl').value = '';
  }
  function enable(id) {
    reset();
    if (!/^[1-9][0-9]{0,18}$/.test(String(id))) return;
    const trigger = get('detailShareLink'), dialog = get('workShareDialog');
    if (!trigger || !dialog) return;
    const input = get('workShareUrl'), copy = get('workShareCopy'), close = get('workShareClose'), status = get('workShareStatus');
    const url = new URL('/works/' + id, window.location.origin).href;
    trigger.hidden = false;
    trigger.onclick = () => {
      if (dialog.open) return;
      const turn = ++generation;
      input.value = url;
      status.hidden = true;
      copy.disabled = false;
      const current = () => turn === generation && dialog.open;
      function done() {
        if (!current()) return;
        dialog.close();
        window.showToast?.(window.ReaderI18n?.t('static.workLinkCopied') || 'Work link copied.');
      }
      close.onclick = () => dialog.close();
      copy.onclick = async () => {
        if (!current() || copy.disabled) return;
        copy.disabled = true;
        try { await navigator.clipboard.writeText(url); done(); }
        catch {
          if (current()) { status.hidden = false; input.focus(); input.select(); }
        } finally { if (current()) copy.disabled = false; }
      };
      input.oncopy = event => {
        if (!current() || !event.clipboardData || input.selectionStart !== 0 || input.selectionEnd !== url.length) return;
        event.clipboardData.setData('text/plain', url);
        event.preventDefault();
        setTimeout(done, 0);
      };
      dialog.showModal();
      copy.focus();
    };
  }
  window.WorkShare = {enable, reset};
})();
