(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  const $ = id => document.getElementById(id);
  const actor = () => window.WebNovelsAuth?.getActor();
  let work = null, context = null, epoch = 0, lastResult = null, busy = false, previewOnly = false, focusedEpisodeId = null, recurringNextSlots = [], lastPublishedBanner = null;
  const studioV2 = () => window.WEBNOVELS_CONFIG?.creatorStudioV2Enabled === true;
  const editingPublished = value => value?.hasPublicationHistory === true || !!value?.episodeId && value.hasPublicationHistory !== false;
  const canPublish = () => window.WEBNOVELS_CONFIG?.authorPublishEnabled === true && actor()?.author?.status === 'APPROVED' && actor()?.authorWorkspaceReady !== true;
  const previewNotice = '저장본 미리보기는 사용할 수 있습니다. 공개 발행은 서비스 연결 준비 중이며 현재 원고는 비공개로 보존됩니다.';
  const translated = (key, fallback, values) => window.StudioMenus?.text(key, values) ?? fallback;
  function currentReceipt(state = window.CreatorDraftEditor?.getUiState?.()) {
    const receipt = lastPublishedBanner;
    return receipt && canPublish() && receipt.user === actor()?.userId &&
      (!state?.workId || String(state.workId) === receipt.workId) &&
      (!state?.draftId || state.draftId === receipt.draftId) ? receipt : null;
  }
  function receiptFeedback(text, url = '') {
    const feedback = $('creatorPublishedFeedback'), field = $('creatorPublishedUrl');
    if (feedback) feedback.textContent = text;
    if (field) {
      field.hidden = !url;
      field.value = url;
      if (url) { field.focus?.(); field.select?.(); }
    }
  }
  async function copyPublished() {
    const receipt = currentReceipt();
    if (!receipt?.published) return;
    const url = location.origin + '/read/' + receipt.workId + '/' + receipt.number;
    try {
      await navigator.clipboard.writeText(url);
      if (currentReceipt() === receipt) receiptFeedback(translated('Link copied.','발행 링크를 복사했습니다.'));
    } catch {
      if (currentReceipt() === receipt) receiptFeedback(translated('Copy the address below.','아래 주소를 선택해 직접 복사해주세요.'), url);
    }
  }
  async function writeNext() {
    const receipt = currentReceipt();
    if (!receipt || receipt.opening) return;
    receipt.opening = true;
    receiptFeedback(translated('Opening the next draft…','다음 원고를 여는 중입니다.'));
    refreshAvailability();
    try {
      await window.CreatorDraftEditor.startNext(receipt.workId);
      if (lastPublishedBanner !== receipt || actor()?.userId !== receipt.user) return;
      lastPublishedBanner = null;
    } catch (error) {
      if (currentReceipt() === receipt) receiptFeedback(errorText(error));
    } finally {
      receipt.opening = false;
      refreshAvailability();
    }
  }
  function refreshAvailability() {
    const state = window.CreatorDraftEditor?.getUiState?.(), unavailable = !!state && (!state.hasDraft || state.readOnly || state.conflict || state.composing || state.pendingImages);
    if ($('btnOpenPublication')) { $('btnOpenPublication').textContent = canPublish() ? (state?.editingPublished ? interfaceCopy('수정 검토 요청') : '지금 발행') : '원고 미리보기'; $('btnOpenPublication').disabled = unavailable || busy; }
    if ($('btnStudioPreview')) $('btnStudioPreview').disabled = unavailable || busy;
    if ($('btnSchedulePublication')) { $('btnSchedulePublication').disabled = !canPublish() || unavailable || !!state?.editingPublished || busy; $('btnSchedulePublication').title = state?.editingPublished ? '공개본 수정은 관리자 승인 후 반영되며 예약 발행하지 않습니다.' : canPublish() ? '저장한 원고를 확인하고 발행 시각을 선택합니다.' : previewNotice; }
    const receipt = currentReceipt(state), visible = !!receipt;
    const actions = $('creatorPublishedActions');
    if (actions) {
      actions.hidden = !visible;
      if (!visible) receiptFeedback('');
      const whole = $('creatorPublishedWork'), copy = $('creatorPublishedCopy'), next = $('creatorPublishedNext');
      if (next) { next.hidden = !!receipt?.finalEpisode; next.disabled = !visible || !!receipt.opening || next.hidden; }
      if (copy) copy.hidden = !receipt?.published;
      if (whole) {
        whole.hidden = !receipt?.published;
        if (receipt?.published) whole.href = '/works/' + receipt.workId;
        else whole.removeAttribute?.('href');
      }
      const read = $('creatorPublishedRead'), manage = $('creatorPublishedManage');
      if (read && manage) {
        read.hidden = !visible || !receipt.published;
        if (read.hidden) read.removeAttribute?.('href');
        else {
          read.href = '/read/' + receipt.workId + '/' + receipt.number;
          read.textContent = translated('Read episode {n} (new tab)',receipt.number + '화 독자 화면 보기 (새 창)',{n:receipt.number});
        }
        if (visible) manage.href = '/creator/works/' + receipt.workId + '/episodes';
        else manage.removeAttribute?.('href');
      }
    }
    if ($('creatorPublicationNotice')) $('creatorPublicationNotice').textContent = !canPublish() ? previewNotice : visible ? receipt.message() : state?.editingPublished ? interfaceCopy('공개본 수정은 검토 요청으로 접수되며 승인 전까지 기존 공개본을 유지합니다.') : state?.pendingImages ? interfaceCopy('이미지 처리를 마치거나 대기 파일을 취소한 뒤 미리보기·발행할 수 있습니다.') : state?.readOnly ? interfaceCopy('보관 또는 제한된 원고입니다. 새 원고를 선택하거나 작품 상태를 확인해주세요.') : '';
  }
  const pendingKey = (user, id) => 'creator-publication:' + user + ':' + id;
  const errorText = e => {
    const code = e?.code || e?.message;
    if (code === 'FINAL_EPISODE_NOT_LAST') return translated('Check the last public episode and any scheduled episodes.','마지막 공개 회차와 예약 순서를 확인해주세요.');
    if (code === 'SERIES_ALREADY_FINAL') return translated('Reopen the series or cancel the scheduled finale before adding episodes.','연재를 재개하거나 완결편 예약을 취소해주세요.');
    if (code === 'PUBLICATION_NOT_READY') {
      const missing = Array.isArray(work?.publication_missing) && work.publication_missing.length
        ? ' (미입력 항목: ' + work.publication_missing.join(', ') + ')'
        : '';
      return '작품 소개·장르·이용등급·AI 사용 표기와 제한 상태를 확인해주세요.' + missing;
    }
    return ({
      WEBTOON_PROCESSING_PENDING: '선택한 이미지 처리를 마치거나 실패한 업로드를 취소한 뒤 미리보기를 열어주세요.',
      LEGACY_WEBTOON_REVIEW_REQUIRED: '기존 웹툰은 원본·권리·순서를 검토한 뒤 이미지 원고로 등록해야 합니다. 기존 자료는 보존됩니다.',
      AUTHOR_PUBLISH_NOT_ACTIVATED: '게시 기능이 아직 활성화되지 않았습니다.',
      AUTHOR_DRAFTS_NOT_ACTIVATED: '서버 원고 저장 연결이 준비되지 않았습니다. 기기 사본을 보관하고 다시 확인해주세요.',
      DRAFT_CONFLICT: '다른 곳에서 수정한 원고가 있습니다. 작성 화면에서 양쪽 사본을 비교해주세요.',
      PUBLISH_DRAFT_UNAVAILABLE: '현재 원고는 미리보기·발행을 준비할 수 없습니다. 보관 원고라면 새 원고로 복사하거나 공개본 수정 초안을 열어주세요.',
      REVIEW_SCHEDULE_UNSUPPORTED: '공개본 수정은 관리자 승인 시 반영됩니다. 지금 수정 검토 요청을 선택해주세요.',
      DRAFT_REVISION_CONFLICT: '원고 버전이 변경됐습니다. 미리보기를 다시 열어주세요.',
      EPISODE_NUMBER_CONFLICT: '다른 회차나 예약이 먼저 번호를 사용했습니다. 목록을 새로고침하세요.',
      EPISODE_EDIT_CONFLICT: '공개본 상태나 예약이 변경되었습니다. 발행 화면을 다시 열어 최신 상태를 확인하세요.',
      REQUEST_CONFLICT: '이전 게시 요청과 내용이 달라졌습니다. 발행 화면을 다시 열어 시도해주세요.',
      SCHEDULE_CONFLICT: '예약이 이미 변경됐습니다. 상태를 새로고침하세요.',
      PUBLISH_SAVE_REQUIRED: '서버 저장이 확인되지 않았습니다. 원고 상태를 확인하고 다시 시도하세요.',
      PUBLISH_REVISION_CONFLICT: '미리보기와 서버 원고가 달라졌습니다. 다시 확인하세요.',
      RIGHTS_CONFIRMATION_REQUIRED: '게시 권리와 작품 정보를 확인해주세요.',
      INVALID_SCHEDULE: '예약 시각은 현재보다 2분 넘게 뒤로, 1년 이내로 지정해주세요. 선택한 표시 시간대도 확인해주세요.',
      INVALID_PUBLICATION: '발행 요청 값이 올바르지 않습니다. 발행 화면을 다시 열어 시도해주세요.',
      EMPTY_MANUSCRIPT: '회차 제목과 본문(또는 웹툰 이미지)을 입력한 뒤 발행해주세요.',
      INVALID_CONTENT_DOCUMENT: '본문 서식에 오류가 있습니다. 서식을 정리하거나 본문을 다시 저장해주세요.',
      EPISODE_NUMBER_UNAVAILABLE: '회차 번호를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.',
      WORK_UNAVAILABLE: '휴지통에 있거나 운영 제한 중인 작품은 발행할 수 없습니다.',
      WORK_NOT_FOUND: '작품 정보를 찾지 못했습니다. 작품 목록을 새로고침해주세요.',
      WORK_STATE_MIGRATION_REQUIRED: '작품 상태 동기화가 필요합니다. 잠시 후 다시 시도하거나 관리자에게 문의해주세요.',
      VERSION_CONFLICT: '작품 정보가 다른 곳에서 변경되었습니다. 발행 화면을 다시 열어 시도해주세요.',
      NEW_SERIAL_PUBLICATION_REQUIRED: '신규 연재 작품 발행 절차가 필요합니다. 발행 화면을 다시 열어주세요.',
      DRAFT_COMPOSING: '한글 입력을 마친 뒤 미리보기를 다시 열어주세요.',
      PUBLICATION_IN_PROGRESS: '게시 결과를 확인하는 중입니다. 결과 확인 후 다른 작품을 열어주세요.'
    }[code] || '게시 상태를 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.');
  };
  const message = (text, isError = false) => {
    const el = $('publicationMessage');
    if (el) {
      el.textContent = text;
      el.classList?.[isError ? 'add' : 'remove']?.('publication-message-error');
      if (isError === true) el.scrollIntoView?.({ block: 'nearest' });
    }
    if (isError === true && text) window.showToast?.(text);
  };
  const api = (path, options) => window.WebNovelsAuth.api(
    '/api/v2/creator/publications' + path + '?workId=' + encodeURIComponent(work.id), options
  );
  const post = (path, data, key) => api(path, {
    method: 'POST',
    ...(key ? { headers: { 'Idempotency-Key': key } } : {}), body: JSON.stringify(data)
  });
  function assertOpen(turn, user) {
    if (turn !== epoch || actor()?.userId !== user || work?.userId !== user) throw Error('SESSION_CHANGED');
  }
  function showReview(result, turn, user) {
    const workId = String(work.id), path = '/creator/works/' + encodeURIComponent(workId) + '/settings';
    const receipt = typeof result.changeId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.changeId) ? result.changeId : null;
    $('publicationDraftPanel').hidden = true; $('publicationRetryPanel').hidden = true;
    message('수정 검토 요청이 접수되었습니다. 승인 전까지 기존 공개본이 유지됩니다.' + (receipt ? ' 요청 번호: ' + receipt : ''));
    const status = $('publicationMessage'); if (!status) return;
    const space = document.createElement('span'); space.textContent = ' ';
    const link = document.createElement('a'); link.href = path; link.textContent = interfaceCopy('검토 현황 확인');
    const visit = event => {
      if (turn !== epoch || actor()?.userId !== user || actor()?.author?.status !== 'APPROVED' || work?.userId !== user || String(work?.id) !== workId) { event?.preventDefault(); return false; }
      if (event?.button > 0 || event?.ctrlKey || event?.metaKey || event?.shiftKey || event?.altKey || typeof window.navigateTo !== 'function') return;
      event?.preventDefault(); window.closeModal('modalCreatorPublication'); window.navigateTo(path); return false;
    };
    link.onclick = visit; link.onauxclick = visit;
    status.append(space, link);
  }
  function checklist() {
    if (!context || !work) return [];
    const items = window.CreatorReadiness?.publicationItems(work, context, $('publicationRights').checked,
      { ...window.WEBNOVELS_CONFIG, authorPublishEnabled: !previewOnly && canPublish() }) || [];
    // The rights checkbox has its own label. Keep every validation result for submit.
    const issues = items.filter(x => x.state !== 'done' && x.label !== '게시 권리');
    if ($('publicationChecklist')) $('publicationChecklist').innerHTML = issues.length ? window.CreatorReadiness?.render(issues) || '' : '';
    const needsSettings = Array.isArray(work.publication_missing) && work.publication_missing.length > 0;
    const settings = $('publicationWorkSettings');
    if (settings) {
      settings.hidden = !!lastResult || Array.isArray(work.publication_missing) && !needsSettings;
      settings.classList?.remove?.('btn-primary', 'btn-outline');
      settings.classList?.add?.(needsSettings ? 'btn-primary' : 'btn-outline');
    }
    return items;
  }
  function bindWorkSettings(turn, user) {
    const button = $('publicationWorkSettings'); if (!button) return;
    const workId = String(work.id), draftId = context.id;
    let leaving = false;
    button.onclick = async () => {
      if (busy || leaving) return;
      try {
        assertOpen(turn, user); if (actor()?.author?.status !== 'APPROVED' || String(work.id) !== workId) return;
        const active = window.CreatorDraftEditor.getFileContext();
        if (active?.userId !== user || String(active.workId) !== workId || active.id !== draftId) return;
        leaving = true; busy = true; button.disabled = true; refreshAvailability();
        const saved = await window.CreatorDraftEditor.preparePublication(); assertOpen(turn, user);
        const latest = window.CreatorDraftEditor.getFileContext();
        if (actor()?.author?.status !== 'APPROVED' || saved?.userId !== user || String(saved.workId) !== workId || saved.id !== draftId || latest?.userId !== user || String(latest.workId) !== workId || latest.id !== draftId) throw Error('SESSION_CHANGED');
        if (latest.seq !== saved.seq) throw Error('PUBLISH_REVISION_CONFLICT');
        window.closeModal('modalCreatorPublication'); window.navigateTo('/creator/works/' + encodeURIComponent(workId) + '/settings');
      } catch (e) { if (turn === epoch && actor()?.userId === user) message('원고 저장을 확인하지 못해 이동하지 않았습니다. ' + errorText(e)); }
      finally { leaving = false; if (turn === epoch) { busy = false; refreshAvailability(); if (actor()?.userId === user) button.disabled = false; } }
    };
  }
  function showResult(publication, text) {
    lastResult = publication; $('publicationDraftPanel').hidden = true; $('publicationRetryPanel').hidden = true;
    $('publicationResult').hidden = false; $('publicationResultText').textContent = text;
    $('publicationRead').hidden = publication.status !== 'PUBLISHED'; $('publicationCopy').hidden = publication.status !== 'PUBLISHED';
  }
  function resultText(publication) {
    if (publication.status === 'PUBLISHED') return `${publication.episodeNumber}화가 공개됐습니다. 독자 화면에서 확인하세요.`;
    if (publication.status === 'SCHEDULED') return `${publication.episodeNumber}화가 ${new Date(publication.dueAt).toLocaleString('ko-KR', { timeZone: publication.displayTimezone })} ${publication.displayTimezone}에 예약됐습니다.`;
    return `${publication.episodeNumber}화 · ${{ CANCELLED: '예약이 취소되었습니다. 원고 상태를 확인해 이어서 작성할 수 있습니다.', FAILED: '예약 실행이 실패했습니다. 아래 목록에서 사유를 확인해주세요.', SUPERSEDED: '이 버전 이후에 다른 버전이 반영되었습니다.', RUNNING: '예약 발행 처리 중입니다.' }[publication.status] || '게시 상태를 다시 확인해주세요.'}`;
  }
  async function reconcileDraft(publication, expected) {
    if (publication.status === 'CANCELLED') await window.CreatorDraftEditor.refreshPublicationState(expected);
    else if (['PUBLISHED', 'SCHEDULED', 'FAILED', 'SUPERSEDED', 'RUNNING'].includes(publication.status)) await window.CreatorDraftEditor.markPublished(expected, publication);
  }
  function utcValue(local, zone) {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) throw Error('INVALID_SCHEDULE');
    const [year, month, day, hour, minute] = local.split(/[-T:]/).map(Number);
    const stamp = Date.UTC(year, month - 1, day, hour, minute);
    const round = new Date(stamp);
    if (round.getUTCFullYear() !== year || round.getUTCMonth() !== month - 1 || round.getUTCDate() !== day ||
      round.getUTCHours() !== hour || round.getUTCMinutes() !== minute) throw Error('INVALID_SCHEDULE');
    return new Date(stamp - (zone === 'Asia/Seoul' ? 9 : 0) * 3600000).toISOString();
  }
  function localValue(utc, zone) {
    return new Date(Date.parse(utc) + (zone === 'Asia/Seoul' ? 9 : 0) * 3600000).toISOString().slice(0, 16);
  }
  async function loadList(turn, user) {
    const rows = (await api('')).publications;
    assertOpen(turn, user);
    const list = $('publicationList'); list.replaceChildren();
    for (const row of rows) {
      const box = document.createElement('div');
      let rowBusy = false;
      const rowAction = async action => {
        if (busy || rowBusy) return;
        try { assertOpen(turn, user); if (!canPublish()) throw Error('AUTHOR_REQUIRED'); }
        catch { return; }
        rowBusy = true; busy = true; refreshAvailability();
        const controls = [...(box.querySelectorAll?.('button,input,select') || box.children)]; controls.forEach(node => { node.disabled = true; });
        try { await action(); }
        catch (e) { if (turn !== epoch || actor()?.userId !== user) return; if (e.status === 409) await loadList(turn, user).catch(() => { }); if (turn === epoch && actor()?.userId === user) message(errorText(e)); }
        finally { rowBusy = false; if (turn === epoch && actor()?.userId === user) { busy = false; controls.forEach(node => { node.disabled = false; }); refreshAvailability(); } }
      };
      const openDraft = async () => {
        assertOpen(turn, user); const workId = work.id;
        await window.CreatorDraftEditor.openWork(workId, row.draftId, { refresh: true }); assertOpen(turn, user);
        const opened = window.CreatorDraftEditor.getFileContext(); if (opened?.id !== row.draftId || opened.userId !== user || String(opened.workId) !== String(workId) || opened.lifecycle && opened.lifecycle !== 'ACTIVE') throw Error('PUBLISH_DRAFT_UNAVAILABLE');
        window.closeModal('modalCreatorPublication');
      };
      const label = document.createElement('p');
      label.textContent = `${row.episodeNumber}화 · ${row.title} · ${row.status}${row.finalEpisode && ['PUBLISHED','SCHEDULED'].includes(row.status) ? ' · '+translated('Final episode','완결편') : ''}` +
        (row.dueAt ? ' · ' + new Date(row.dueAt).toLocaleString('ko-KR', { timeZone: row.displayTimezone || 'Asia/Seoul' }) + ' ' + (row.displayTimezone || 'Asia/Seoul') : '') +
        (row.lastErrorCode ? interfaceCopy(' · 오류 ') + row.lastErrorCode : '');
      box.append(label);
      if (row.status === 'PUBLISHED') {
        const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'btn btn-outline btn-sm';
        edit.textContent = interfaceCopy('공개본 수정 요청');
        edit.onclick = () => rowAction(async () => {
          const draftId = crypto.randomUUID();
          const r = await post('/edit/' + row.episodeId, { draftId }, crypto.randomUUID());
          assertOpen(turn, user);
          window.closeModal('modalCreatorPublication');
          await window.CreatorDraftEditor.openWork(work.id, r.draft.id);
        });
        box.append(edit);
      }
      if (row.hasPublicationHistory === false && row.draftId && ['SCHEDULED', 'FAILED', 'CANCELLED'].includes(row.status)) {
        const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'btn btn-outline btn-sm'; edit.textContent = row.status === 'CANCELLED' ? interfaceCopy('취소한 원고 이어쓰기') : interfaceCopy('예약 원고 수정');
        edit.onclick = () => rowAction(async () => {
          let cancelled = row.status === 'CANCELLED';
          if (!cancelled) {
            if (!window.confirm(`${row.episodeNumber}화 예약을 취소하고 원고를 수정할까요? 현재 예약은 멈추며 원고와 회차 번호는 보존됩니다. 수정 후 지금 발행 또는 예약 발행을 다시 선택하세요.`)) return;
            const result = await post('/cancel/' + row.episodeId, { generation: row.generation }); assertOpen(turn, user);
            if (result.publication?.status !== 'CANCELLED') throw Error('SCHEDULE_CONFLICT'); cancelled = true;
          }
          try { await window.CreatorDraftEditor.refreshPublicationState({ userId: user, workId: work.id, id: row.draftId }); assertOpen(turn, user); await openDraft(); }
          catch (e) { if (cancelled && turn === epoch && actor()?.userId === user) { message('예약 취소는 확정되었습니다. 원고와 회차 번호는 보존됩니다. 저장한 원고 목록에서 다시 불러와 수정한 뒤 발행해주세요.'); return; } throw e; }
        }); box.append(edit);
      }
      if (['SCHEDULED', 'FAILED'].includes(row.status)) {
        const due = document.createElement('input'); due.type = 'datetime-local';
        due.value = localValue(row.dueAt, row.displayTimezone);
        due.setAttribute('aria-label', row.episodeNumber + '화 예약 시각');
        const zone = document.createElement('select');
        for (const z of ['Asia/Seoul', 'UTC']) { const option = document.createElement('option'); option.value = z; option.textContent = z; zone.append(option); }
        zone.value = row.displayTimezone;
        zone.onchange = () => { due.value = localValue(row.dueAt, zone.value); };
        const change = document.createElement('button'); change.type = 'button'; change.className = 'btn btn-outline btn-sm'; change.textContent = interfaceCopy('예약 시각 변경');
        change.onclick = () => rowAction(async () => {
          await post('/schedule/' + row.episodeId, { generation: row.generation, dueAt: utcValue(due.value, zone.value), displayTimezone: zone.value });
          await loadList(turn, user); message('예약 시각을 변경했습니다.');
        });
        const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn btn-outline btn-sm'; cancel.textContent = interfaceCopy('예약 취소');
        cancel.onclick = () => rowAction(async () => {
          const cancelled = await post('/cancel/' + row.episodeId, { generation: row.generation }); assertOpen(turn, user);
          let notice = '';
          try { await reconcileDraft(cancelled.publication, { userId: user, workId: work.id, id: row.draftId }); }
          catch { notice = ' 기기 원고 상태 확인에 실패했습니다. 원고를 보관하고 다시 확인해주세요.'; }
          assertOpen(turn, user);
          try { await loadList(turn, user); } catch { notice += ' 회차 목록 갱신에 실패했습니다.'; }
          assertOpen(turn, user); message('예약 취소가 확정됐습니다. 원고는 보존됩니다.' + notice);
        });
        box.append(due, zone, change, cancel);
      }
      list.append(box);
      if (focusedEpisodeId != null && String(row.episodeId) === String(focusedEpisodeId)) { box.setAttribute?.('tabindex', '-1'); box.scrollIntoView?.({ block: 'nearest' }); box.focus?.({ preventScroll: true }); }
    }
    if (!rows.length) list.textContent = interfaceCopy('아직 공개하거나 예약한 회차가 없습니다.');
    return rows;
  }
  async function open(workId, { mode = 'NOW', preview = false, focusEpisodeId = null } = {}) {
    if (busy) throw Error('PUBLICATION_IN_PROGRESS');
    const turn = ++epoch, user = actor()?.userId; focusedEpisodeId = focusEpisodeId;
    if (!user || actor()?.author?.status !== 'APPROVED') throw Error('AUTHOR_REQUIRED');
    previewOnly = preview || !canPublish(); refreshAvailability();
    window.ReaderWebtoon?.destroy($('publicationPreviewBody'));
    for (const id of ['publicationPreviewTitle', 'publicationPreviewBody', 'publicationPreviewComment']) $(id)?.replaceChildren();
    $('publicationPreview').hidden = true;
    work = null; context = null; lastResult = null; lastPublishedBanner = null; refreshAvailability(); message('작품과 원고를 확인하는 중입니다.');
    if ($('publicationQuickMeta')) $('publicationQuickMeta').hidden = true;
    if ($('publicationWorkSettings')) { $('publicationWorkSettings').hidden = true; $('publicationWorkSettings').onclick = null; $('publicationWorkSettings').disabled = false; }
    $('publicationResult').hidden = true; $('publicationDraftPanel').hidden = true; $('publicationRetryPanel').hidden = true;
    $('publicationControls').hidden = previewOnly; $('publicationListSection').hidden = previewOnly;
    $('publicationCommit').disabled = previewOnly;
    $('publicationRights').checked = false;
    window.openModal('modalCreatorPublication');
    const result = await window.WebNovelsAuth.api('/api/v2/creator/works/' + workId);
    if (turn !== epoch || actor()?.userId !== user) throw Error('SESSION_CHANGED');
    work = { ...result.work, userId: user, episodes: result.episodes };
    $('publicationHeading').textContent = work.title + ' · ' + (previewOnly ? translated('Saved preview','저장본 미리보기') : translated('Publish draft','발행'));
    let rows = [], previewMessage = preview ? '저장한 원고의 미리보기입니다. 발행하려면 편집 화면에서 지금 발행 또는 예약 발행을 선택해주세요.' : previewNotice;
    if (!previewOnly) try { rows = await loadList(turn, user); } catch {
      assertOpen(turn, user); previewOnly = true;
      $('publicationHeading').textContent = work.title + interfaceCopy(' · 저장본 미리보기');
      previewMessage = '공개·예약 상태를 불러오지 못해 저장본 미리보기만 표시합니다. 원고와 이전 발행 요청은 보존됩니다. 연결이 복구되면 미리보기를 다시 열어 결과를 확인해주세요.';
      $('publicationControls').hidden = true; $('publicationListSection').hidden = true; $('publicationCommit').disabled = true;
    }
    const current = window.CreatorDraftEditor?.getFileContext();
    if (!previewOnly && current?.id && current.workId === String(workId) && current.userId === user) {
      const storage = pendingKey(user, current.id);
      const pending = JSON.parse(sessionStorage.getItem(storage) || 'null');
      const confirmed = pending && rows.find(row => row.draftId === current.id &&
        row.revision === pending.data.revision && row.episodeNumber === pending.data.episodeNumber);
      if (confirmed) {
        sessionStorage.removeItem(storage);
        showResult(confirmed, resultText(confirmed));
        let notice = ''; try { await reconcileDraft(confirmed, { ...current, seq: -1 }); } catch { notice = ' 기기 원고 상태를 확인하지 못했습니다. 원고를 다운로드하고 다시 확인해주세요.'; }
        assertOpen(turn, user); message('게시 결과를 확인했습니다. 다음 회차는 새 원고로 시작할 수 있습니다.' + notice); return;
      }
      if (pending) {
        context = { ...current, seq: -1, revision: pending.data.revision, episodeNumber: pending.data.episodeNumber };
        $('publicationRetryPanel').hidden = false;
        $('publicationRetrySummary').textContent = `이전 요청: ${pending.data.episodeNumber}화 · 서버 버전 ${pending.data.revision}. 당시의 권리 확인과 정확한 요청으로 결과를 재확인합니다. 현재 편집 내용은 새로 게시하지 않습니다.`;
        message('응답을 확인하지 못한 게시 요청이 있습니다. 기존 요청의 결과를 먼저 확인해주세요.'); return;
      }
    }
    if (current?.workId !== String(workId) || current.userId !== user) {
      message('원고 작성 화면에서 초안을 열면 미리보기와 게시를 진행할 수 있습니다.');
      return;
    }
    let prepared;
    try { prepared = await window.CreatorDraftEditor.preparePublication(); }
    catch (e) { assertOpen(turn, user); message(errorText(e)); return; }
    assertOpen(turn, user);
    context = prepared;
    const suggestion = previewOnly || context.episodeId ? {} : await api('/suggest'); assertOpen(turn, user);
    const number = context.episodeId
      ? result.episodes.find(e => String(e.id) === String(context.episodeId))?.episode_number || rows.find(row => String(row.episodeId) === String(context.episodeId))?.episodeNumber
      : suggestion.episodeNumber;
    if (!number && !previewOnly) throw Error('EPISODE_NUMBER_UNAVAILABLE');
    if (number) context.episodeNumber = Number(number);
    const review = editingPublished(context);
    $('publicationDraftPanel').hidden = false;
    document.querySelector('input[name="publicationMode"][value="NOW"]').checked = true;
    $('publicationScheduleFields').hidden = true; $('publicationCommit').textContent = review ? interfaceCopy('수정 검토 요청') : '지금 발행';
    $('publicationPreview').hidden = !previewOnly;
    if (previewOnly) {
      $('publicationPreviewTitle').textContent = context.snapshot.title || interfaceCopy('무제');
      if (context.snapshot.webtoon) {
        window.ReaderWebtoon?.destroy($('publicationPreviewBody'));
        await window.CreatorWebtoon.renderPreview($('publicationPreviewBody'), context, () => turn === epoch && actor()?.userId === user);
        assertOpen(turn, user); $('publicationPreviewComment').textContent=[window.ReaderWebtoon?.formatCredits?.(context.snapshot.webtoon.credits) || '', context.snapshot.authorComment || ''].filter(Boolean).join('\n');
      } else window.ReaderContent.render($('publicationPreviewBody'), $('publicationPreviewComment'), context.snapshot);
    }
    $('publicationSummary').textContent =
      `${work.title}${number ? ' · ' + number + '화' : ''} · ${context.snapshot.webtoon ? '이미지 ' + context.snapshot.webtoon.assetIds.length + '개' : '본문 ' + context.snapshot.content.length + '자'} · ${{ ALL: '전체 이용가', AGE_15: '15세 이상', AGE_19: '19세 이상' }[work.rating] || '이용등급 확인 필요'} · ${{ NONE: 'AI 사용 안 함', ASSISTED: 'AI 보조 사용', GENERATED: 'AI 생성 포함' }[work.ai_usage_type] || 'AI 표기 확인 필요'} · ${previewOnly ? '비공개 저장본' : review ? '공개본 수정 · 소폭(5% 이하) 즉시 반영 / 그 외 승인 후 반영' : '회원 1·2화 무료 · 3화부터 포인트 열람'}` +
      (work.publication_missing?.length ? interfaceCopy(' · 게시 전 미확인: ') + work.publication_missing.join(', ') : '');
    if ($('publicationFinalOption')) {
      $('publicationFinalOption').hidden = previewOnly || review;
      $('publicationFinal').checked = false;
    }
    $('publicationNowLabel').textContent = review ? '수정 반영 또는 검토 요청' : '지금 발행 (사전 검수 없음)';
    $('publicationScheduledLabel').textContent = review ? '공개본 수정은 승인 시 반영됩니다' : '예약 발행';
    const scheduled = document.querySelector('input[name="publicationMode"][value="SCHEDULED"]'); if (scheduled) scheduled.disabled = review;
    if (mode === 'SCHEDULED' && !previewOnly && !review) { document.querySelector('input[name="publicationMode"][value="NOW"]').checked = false; scheduled.checked = true; $('publicationScheduleFields').hidden = false; $('publicationCommit').textContent = '예약 발행'; }
    $('publicationRights').checked = false;
    bindWorkSettings(turn, user); checklist();
    if (studioV2() && !previewOnly && !review) await loadRecurring(turn, user).catch(() => { });
    else if ($('publicationRecurringBox')) $('publicationRecurringBox').hidden = true;
    const missingItems = !previewOnly && !review && Array.isArray(work.publication_missing) && work.publication_missing.length ? work.publication_missing : null;
    const quickMeta = $('publicationQuickMeta');
    const useQuickMeta = !!(missingItems && !work.hasPublicationHistory && quickMeta?.dataset?.inlineMeta === '1');
    if (quickMeta) {
      quickMeta.hidden = !useQuickMeta;
      if (useQuickMeta) {
        if ($('publicationQuickDesc')) $('publicationQuickDesc').value = (work.description || '').trim() || (context.snapshot.content || '').replace(/\s+/g, ' ').trim().slice(0, 160) || work.title || '';
        if ($('publicationQuickGenre')) $('publicationQuickGenre').value = (Array.isArray(work.genre) && work.genre[0]) || '판타지';
        if ($('publicationQuickRating')) $('publicationQuickRating').value = ['ALL', 'AGE_15', 'AGE_19'].includes(work.rating) ? work.rating : 'ALL';
        if ($('publicationQuickAi')) $('publicationQuickAi').value = ['NONE', 'ASSISTED', 'GENERATED'].includes(work.ai_usage_type) ? work.ai_usage_type : 'NONE';
      }
    }
    message(
      previewOnly ? previewMessage
        : review ? '소설 본문 5% 이하 소폭 수정이나 작가의 말 수정은 즉시 반영·이력 저장되며, 제목·5% 초과 변경·웹툰 수정은 관리자 검토를 요청하며 승인 전까지 기존 공개본을 유지합니다.'
          : useQuickMeta ? '아래 작품 기본 정보를 확인하고 [지금 발행]을 누르면 관리자 승인 없이 운영 사이트에 즉시 등록됩니다.'
            : missingItems ? `발행 전 작품 정보(${missingItems.join(', ')})를 먼저 입력해주세요. 아래 [작품 정보 보완] 버튼으로 이동해도 작성 중인 원고는 안전하게 저장됩니다.`
              : '권리를 확인하고 바로 발행하거나 예약하세요. 본문 확인은 작성 화면의 미리보기를 이용할 수 있습니다.',
      missingItems && !useQuickMeta ? 'warn' : false
    );
  }
  function updateRecurringUi(res) {
    recurringNextSlots = Array.isArray(res?.nextSlots) ? res.nextSlots : [];
    const sch = res?.schedule;
    const days = new Set(Array.isArray(sch?.weekdays) ? sch.weekdays.map(Number) : []);
    for (let d = 0; d < 7; d++) {
      const cb = $('recurringDay' + d);
      if (cb) cb.checked = days.has(d);
    }
    if (sch?.publishTimeHm && $('publicationRecurringTime')) $('publicationRecurringTime').value = sch.publishTimeHm;
    if (sch?.displayTimezone && $('publicationTimezone')) $('publicationTimezone').value = sch.displayTimezone;
    if ($('publicationRecurringStatus')) {
      $('publicationRecurringStatus').textContent = recurringNextSlots.length
        ? interfaceCopy('다음 예정 슬롯: ') + localValue(recurringNextSlots[0], $('publicationTimezone')?.value || 'Asia/Seoul').replace('T', ' ')
        : interfaceCopy('저장된 요일 반복 규칙이 없거나 활성 슬롯이 없습니다.');
    }
  }
  async function loadRecurring(turn, user) {
    const box = $('publicationRecurringBox');
    if (!box) return;
    if (!studioV2() || !work?.id || previewOnly) { box.hidden = true; return; }
    box.hidden = false;
    const res = await window.WebNovelsAuth.api('/api/v2/creator/studio/recurring-schedule?workId=' + encodeURIComponent(work.id));
    assertOpen(turn, user);
    updateRecurringUi(res);
  }
  async function saveRecurring() {
    if (!studioV2() || !work?.id) return;
    const turn = epoch, user = actor()?.userId;
    const weekdays = [];
    for (let d = 0; d < 7; d++) if ($('recurringDay' + d)?.checked) weekdays.push(d);
    if (!weekdays.length) {
      if ($('publicationRecurringStatus')) $('publicationRecurringStatus').textContent = interfaceCopy('반복 요일을 최소 1개 이상 선택해주세요.');
      return;
    }
    const res = await window.WebNovelsAuth.api('/api/v2/creator/studio/recurring-schedule', {
      method: 'POST',
      body: JSON.stringify({
        action: 'set',
        workId: String(work.id),
        enabled: true,
        weekdays,
        publishTimeHm: $('publicationRecurringTime')?.value || '21:00',
        displayTimezone: $('publicationTimezone')?.value || 'Asia/Seoul'
      })
    });
    assertOpen(turn, user);
    updateRecurringUi(res);
  }
  function fillNextRecurringSlot() {
    if (!recurringNextSlots.length || !$('publicationDueAt')) return;
    const zone = $('publicationTimezone')?.value || 'Asia/Seoul';
    $('publicationDueAt').value = localValue(recurringNextSlots[0], zone);
    if ($('publicationRecurringStatus')) {
      $('publicationRecurringStatus').textContent = interfaceCopy('다음 예약 시각을 입력했습니다: ') + $('publicationDueAt').value.replace('T', ' ');
    }
  }
  async function publish() {
    if (busy || !work || !context || lastResult) return;
    if (previewOnly || !canPublish()) throw Error('AUTHOR_PUBLISH_NOT_ACTIVATED');
    const turn = epoch;
    busy = true; $('publicationCommit').disabled = true; $('publicationRetry').disabled = true;
    try {
      const user = actor()?.userId; if (user !== work.userId) throw Error('SESSION_CHANGED');
      const storage = pendingKey(user, context.id);
      let pending = JSON.parse(sessionStorage.getItem(storage) || 'null');
      if (!pending) {
        if (!$('publicationRights').checked) throw Error('RIGHTS_CONFIRMATION_REQUIRED');
        const quickMeta = $('publicationQuickMeta');
        if (Array.isArray(work.publication_missing) && work.publication_missing.length > 0 && !work.hasPublicationHistory && quickMeta?.dataset?.inlineMeta === '1' && !quickMeta.hidden) {
          const desc = ($('publicationQuickDesc')?.value || '').trim();
          const genre = ($('publicationQuickGenre')?.value || '').trim();
          const rating = $('publicationQuickRating')?.value || '';
          const ai = $('publicationQuickAi')?.value || '';
          if (!desc || !genre || !['ALL', 'AGE_15', 'AGE_19'].includes(rating) || !['NONE', 'ASSISTED', 'GENERATED'].includes(ai)) {
            throw Error('PUBLICATION_NOT_READY');
          }
          const patched = await window.WebNovelsAuth.api('/api/v2/creator/works/' + encodeURIComponent(work.id), {
            method: 'PATCH',
            body: JSON.stringify({
              version: String(work.version || '1'),
              description: desc,
              genre: [genre],
              rating,
              ai_usage_type: ai
            })
          });
          assertOpen(turn, user);
          if (patched?.work) {
            work = { ...work, ...patched.work, userId: user, episodes: work.episodes };
            quickMeta.hidden = true;
            checklist();
          }
        }
        if (checklist().some(x => x.state === 'blocked' || x.state === 'pending')) throw Error('PUBLICATION_NOT_READY');
        const current = await window.CreatorDraftEditor.preparePublication();
        assertOpen(turn, user);
        if (current.id !== context.id || current.revision !== context.revision || current.seq !== context.seq)
          throw Error('PUBLISH_REVISION_CONFLICT');
        const mode = document.querySelector('input[name="publicationMode"]:checked')?.value || 'NOW';
        const data = { revision: context.revision, episodeNumber: context.episodeNumber, mode, rightsConfirmed: true };
        if (!editingPublished(context) && $('publicationFinal')?.checked) data.finalEpisode = true;
        if (mode === 'SCHEDULED') {
          data.displayTimezone = $('publicationTimezone').value;
          data.dueAt = utcValue($('publicationDueAt').value, data.displayTimezone);
        }
        pending = { key: crypto.randomUUID(), data };
        sessionStorage.setItem(storage, JSON.stringify(pending));
      }
      let result;
      try {
        result = await post('/publish/' + context.id, pending.data, pending.key);
      } catch (e) {
        if ([400, 403, 404, 409].includes(e?.status)) {
          sessionStorage.removeItem(storage);
          if ($('publicationRetryPanel') && !$('publicationRetryPanel').hidden) $('publicationRetryPanel').hidden = true;
        }
        throw e;
      }
      assertOpen(turn, user);
      sessionStorage.removeItem(storage);
      if (result.reviewRequired) { showReview(result, turn, user); return; }
      const publication = result.publication, notices = [];
      try { await reconcileDraft(publication, context); }
      catch { notices.push('기기 상태 저장에 실패했습니다. 기기 원고를 다운로드해 보관해주세요.'); }
      assertOpen(turn, user);
      const bps = result.changeRatioBps ?? result.changeBps;
      const resultMsg = result.minorEditApplied
        ? `${publication.episodeNumber}화 소폭 수정이 즉시 반영되었습니다.${typeof bps === 'number' ? ' (변경률 ' + (bps / 100).toFixed(2) + '%)' : ''} 수정 전후 이력이 기록되었습니다.`
        : resultText(publication);
      showResult(publication, resultMsg);
      const fallbackMsg = result.minorEditApplied
        ? '소폭 수정이 즉시 반영되었습니다.'
        : publication.status === 'PUBLISHED'
          ? `「${work.title}」 ${publication.episodeNumber}화가 운영 사이트에 즉시 등록되었습니다.`
          : publication.status === 'SCHEDULED'
            ? `「${work.title}」 ${publication.episodeNumber}화가 예약 등록되었습니다.`
            : '게시 결과를 확인했습니다.';
      const receiptKey = result.minorEditApplied ? null : publication.status === 'PUBLISHED' ? 'Published: {title} · Episode {n}' :
        publication.status === 'SCHEDULED' ? 'Scheduled: {title} · Episode {n}' : null;
      const values = {title:work.title,n:publication.episodeNumber};
      const finalNote = () => !publication.finalEpisode || !['SCHEDULED','PUBLISHED'].includes(publication.status) ? '' : publication.status === 'SCHEDULED'
        ? translated('Final episode scheduled.','완결편을 예약했습니다.') : translated('Series completed.','작품을 완결로 표시했습니다.');
      const confirmation = () => [receiptKey ? translated(receiptKey,fallbackMsg,values) : fallbackMsg,finalNote()].filter(Boolean).join(' ');
      const confirmMsg = confirmation();
      if (publication.status === 'PUBLISHED' || publication.status === 'SCHEDULED') {
        lastPublishedBanner = { user, draftId: context.id, workId: encodeURIComponent(work.id), number: publication.episodeNumber,
          finalEpisode: publication.finalEpisode, published: publication.status === 'PUBLISHED', message: () => [confirmation(), ...notices].join(' ') };
        refreshAvailability();
        window.showToast?.(confirmMsg);
        window.closeModal?.('modalCreatorPublication');
        $(publication.finalEpisode ? 'creatorPublishedManage' : 'creatorPublishedNext')?.focus?.();
      }
      try { await loadList(turn, user); } catch { notices.push('회차 목록 갱신에 실패했습니다. 게시 결과는 확정됐습니다.'); }
      assertOpen(turn, user);
      if (publication.status === 'PUBLISHED') try { await window.refreshReaderCatalog?.(true); }
        catch { notices.push('독자 목록 갱신에 실패했습니다. 독자 화면을 다시 열어주세요.'); }
      assertOpen(turn, user);
      const summary = [confirmMsg, ...notices].join(' ');
      message(summary);
    } finally { if (turn === epoch) { busy = false; $('publicationCommit').disabled = false; $('publicationRetry').disabled = false; refreshAvailability(); } }
  }
  function reset() {
    window.ReaderWebtoon?.destroy($('publicationPreviewBody')); epoch++; work = null; context = null; lastResult = null; busy = false; recurringNextSlots = []; lastPublishedBanner = null; refreshAvailability();
    if ($('publicationQuickMeta')) $('publicationQuickMeta').hidden = true;
    if ($('publicationRecurringBox')) $('publicationRecurringBox').hidden = true;
    if ($('publicationRecurringStatus')) $('publicationRecurringStatus').textContent = '';
    $('publicationPreview').hidden = true;
    if ($('publicationWorkSettings')) { $('publicationWorkSettings').hidden = true; $('publicationWorkSettings').onclick = null; }
    for (const id of ['publicationList', 'publicationPreviewBody', 'publicationPreviewComment', 'publicationSummary', 'publicationMessage', 'publicationChecklist', 'publicationRetrySummary']) $(id)?.replaceChildren();
    $('publicationDraftPanel').hidden = true; $('publicationResult').hidden = true; $('publicationRetryPanel').hidden = true;
    window.closeModal?.('modalCreatorPublication');
  }
  function init() {
    if ($('creatorPublishedNext')) $('creatorPublishedNext').onclick = writeNext;
    if ($('creatorPublishedCopy')) $('creatorPublishedCopy').onclick = copyPublished;
    refreshAvailability();
    if ($('btnStudioPreview')) $('btnStudioPreview').onclick = () => { const c = window.CreatorDraftEditor.getFileContext(), user = actor()?.userId; if (!c) { window.showToast?.(interfaceCopy('작품을 선택하고 원고를 작성해주세요.')); return; } const pending = open(c.workId, { preview: true }), turn = epoch; return pending.catch(e => { if (turn === epoch && actor()?.userId === user && e.message !== 'SESSION_CHANGED') { message(errorText(e)); window.showToast?.(errorText(e)); } }); };
    if ($('btnSchedulePublication')) $('btnSchedulePublication').onclick = () => { const c = window.CreatorDraftEditor.getFileContext(), user = actor()?.userId; if (!c) { window.showToast?.(interfaceCopy('작품을 선택하고 원고를 작성해주세요.')); return; } return open(c.workId, { mode: 'SCHEDULED' }).catch(e => { if (actor()?.userId === user) { message(errorText(e)); window.showToast?.(errorText(e)); } }); };
    $('btnOpenPublication').onclick = () => { const c = window.CreatorDraftEditor.getFileContext(), user = actor()?.userId; if (!c) { window.showToast?.(interfaceCopy('작품을 선택하고 원고를 작성해주세요.')); return; } return open(c.workId).catch(e => { if (actor()?.userId === user && e.message !== 'SESSION_CHANGED') { const text = (e.message === 'AUTHOR_PUBLISH_NOT_ACTIVATED' ? '최초 발행은 관리자 사전 검수 없이 진행합니다. 현재 공개 서비스 연결이 준비되지 않아 발행할 수 없습니다. 원고 저장은 계속 이용할 수 있습니다.' : errorText(e)); message(text); window.showToast?.(text); const notice = $('creatorDraftError'); if (notice) notice.textContent = text; } }); };
    $('publicationDesktop').onclick = () => $('publicationPreview').classList.remove('is-mobile');
    $('publicationMobile').onclick = () => $('publicationPreview').classList.add('is-mobile');
    for (const input of document.querySelectorAll('input[name="publicationMode"]')) input.onchange = () => {
      $('publicationScheduleFields').hidden = input.value !== 'SCHEDULED';
      $('publicationCommit').textContent = editingPublished(context) ? interfaceCopy('수정 검토 요청') : input.value === 'SCHEDULED' ? '예약 발행' : '지금 발행';
    };
    const submit = () => { const turn = epoch; return publish().catch(e => { if (turn === epoch) message(errorText(e), true); }); };
    $('publicationCommit').onclick = submit;
    $('publicationRetry').onclick = submit;
    $('publicationRights').onchange = checklist;
    $('publicationRead').onclick = () => { if (lastResult) { window.closeModal('modalCreatorPublication'); window.openReaderDirect(work.id, lastResult.episodeNumber); } };
    $('publicationCopy').onclick = () => {
      if (lastResult) navigator.clipboard.writeText(location.origin + '/read/' + work.id + '/' + lastResult.episodeNumber)
        .then(() => message('독자 링크를 복사했습니다.')).catch(() => message('링크 복사에 실패했습니다.'));
    };
    $('publicationNext').onclick = async () => {
      if (!lastResult) return; try { const id = work.id; window.closeModal('modalCreatorPublication'); await window.CreatorDraftEditor.startNext(id); }
      catch (e) { message(errorText(e)); }
    };
    if ($('btnSaveRecurringSchedule')) $('btnSaveRecurringSchedule').onclick = () => saveRecurring().catch(e => { if ($('publicationRecurringStatus')) $('publicationRecurringStatus').textContent = errorText(e); });
    if ($('btnFillNextRecurringSlot')) $('btnFillNextRecurringSlot').onclick = fillNextRecurringSlot;
  }
  window.CreatorPublications = { open, reset, refreshAvailability };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
