/* UI adapter. Identity and snapshots live in DraftEngine, never in the work selector. */
(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  const $ = id => document.getElementById(id), fields = { title: 'newEpTitle', content: 'newEpContent', authorComment: 'newEpAuthorComment' };
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let timer, remoteTimer, maxTimer, deadlineContext = null, dirtySince = null, composing = false, epoch = 0, copiesRevision = 0, selected = null, works = [], lorebookEntries = [], editingLorebookId = null, lorebookRevision = 0;
  const workDrafts = new Map();
  const lorebookCategories = { CHARACTER: '등장인물', PLACE: '지명·장소', TERM: '설정·용어', TIMELINE: '연표·사건' };
  const studioV2 = () => window.WEBNOVELS_CONFIG?.creatorStudioV2Enabled === true;
  const actor = () => window.WebNovelsAuth?.getActor(), toast = m => window.showToast?.(m);
  function error(e) {
    const message = (e.code || e.message) === 'DRAFT_COMPOSING' ? '한글 입력을 마친 뒤 저장·미리보기를 다시 실행해주세요.' : e.code === 'AUTHOR_DRAFTS_NOT_ACTIVATED' ? '서버 원고 저장 기능이 아직 활성화되지 않았습니다.' : e.code === 'DRAFT_CONFLICT' ? '다른 곳에서 수정한 원고가 있습니다. 양쪽 내용을 비교해주세요.' : '저장 또는 불러오기에 실패했습니다. 원고를 다운로드하고 다시 시도해주세요.';
    toast(message); if ($('creatorDraftError')) $('creatorDraftError').textContent = message;
  }
  const canonical = value => JSON.stringify((function ordered(v) { return Array.isArray(v) ? v.map(ordered) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, ordered(v[k])])) : v; })(value));
  const safe = fn => (...args) => Promise.resolve().then(() => fn(...args)).catch(error);
  function data() { return { ...Object.fromEntries(Object.entries(fields).map(([k, id]) => [k, $(id)?.value || ''])), ...(window.CreatorRichEditor?.snapshot() || {}), ...(engine.current?.snapshot.webtoon ? { webtoon: engine.current.snapshot.webtoon, content: '' } : {}) }; }
  function getUiState() {
    const c = engine.current, work = works.find(w => w.id === c?.workId), owned = !!c && c.userId === actor()?.userId && !!actor()?.author;
    const restricted = !work || work.moderation_state !== 'CLEAR' || !!work.trashed_at;
    return Object.freeze({
      hasDraft: owned, draftId: owned ? c.id : null, episodeId: owned ? c.episodeId : null, workId: owned ? c.workId : null, workTitle: owned ? work?.title || '작품 정보 확인 중' : '작품을 선택해주세요',
      contentType: owned ? work?.content_type : null, readOnly: !owned || c.lifecycle !== 'ACTIVE' || restricted || !!c.deleting,
      conflict: owned && !!c.conflict, composing, editingPublished: owned && (c.hasPublicationHistory === true || !!c.episodeId && c.hasPublicationHistory !== false), lifecycle: owned ? c.lifecycle : null,
      pendingImages: !!window.CreatorWebtoon?.hasPending?.()
    });
  }
  function updateUi() {
    const state = getUiState();
    if ($('studioCurrentWork')) $('studioCurrentWork').textContent = state.workTitle;
    if ($('studioWorkKind')) $('studioWorkKind').textContent = state.hasDraft ? (state.contentType === 'WEBTOON' ? interfaceCopy('웹툰') : interfaceCopy('웹소설')) : '';
    if ($('studioDraftState')) $('studioDraftState').textContent = !state.hasDraft ? '원고 선택 전' : state.lifecycle === 'PUBLISHED' ? (state.editingPublished ? '발행한 보관 원고' : '예약·보관 원고') : state.readOnly ? '읽기 전용 원고' : state.editingPublished ? '공개본 수정 원고' : '비공개 원고';
    if ($('btnSubmitNewEpisode')) $('btnSubmitNewEpisode').disabled = state.readOnly || state.composing;
    const trash = $('btnDraftTrash');
    if (trash) { trash.hidden = state.readOnly || state.editingPublished; trash.disabled = state.composing || state.conflict || state.pendingImages; }
    window.StudioMenus?.update(state);
    window.CreatorPublications?.refreshAvailability?.();
  }
  function form(value = {}, readOnly) {
    const state = getUiState(); readOnly = state.readOnly || !!readOnly; for (const [k, id] of Object.entries(fields)) if ($(id)) { $(id).value = value[k] || ''; $(id).disabled = readOnly; } const work = works.find(w => w.id === engine.current?.workId); window.CreatorRichEditor?.mount(value, readOnly, work?.content_type); window.CreatorWebtoon?.mount(work, engine.current, readOnly);
    if ($('btnStudioImages')) { $('btnStudioImages').hidden = work?.content_type !== 'WEBTOON'; $('btnStudioImages').disabled = readOnly; }
    if ($('btnStudioCover')) $('btnStudioCover').disabled = !work || work.moderation_state !== 'CLEAR' || !!work.trashed_at;
    counts(); updateUi();
  }
  function counts() { const s = $('newEpContent')?.value || ''; if ($('creatorWordCount')) $('creatorWordCount').textContent = `공백 포함 ${s.length}자 · 제외 ${s.replace(/\s/g, '').length}자`; if ($('creatorWordProgress')) $('creatorWordProgress').style.width = Math.min(100, s.length / 45) + '%'; }
  async function api(action, args) {
    if (args.userId && actor()?.userId !== args.userId) throw Object.assign(Error('SESSION_CHANGED'), { code: 'SESSION_CHANGED' });
    const path = '/api/v2/creator/drafts' + (args.id ? '/' + args.id : '') + (action === 'history' ? '/history' : '') + '?workId=' + encodeURIComponent(args.workId) + (args.before ? '&before=' + args.before : '');
    if (action === 'trash') return window.WebNovelsAuth.api(path, { method: 'DELETE', body: JSON.stringify(args.data) });
    return window.WebNovelsAuth.api(path, action === 'save' ? { method: 'PUT', headers: { 'Idempotency-Key': args.key }, body: JSON.stringify(args.data) } : {});
  }
  function status(c) {
    if (actor()?.userId !== c.userId) return;
    updateUi();
    $('creatorDraftStatus').textContent = c.conflict ? '충돌 · 양쪽 사본 보존' : c.error ? '저장 실패 · 다운로드 가능' : c.localSeq < c.seq ? '기기에 저장 중…' : c.serverSeq < c.seq ? '기기 저장 완료 · 서버 미동기화' : '기기·서버 저장 완료';
    $('draftConflict').hidden = !c.conflict;
    $('draftIdentity').textContent = `원고 ${c.id} · 서버 버전 ${c.revision}${c.lifecycle !== 'ACTIVE' ? ' · 보관 원고 (읽기 전용)' : ''}`;
    if ($('draftLatestTitle')) $('draftLatestTitle').textContent = c.snapshot.title || interfaceCopy('제목 없는 원고');
    const checklist = $('creatorDraftChecklist');
    if (checklist) checklist.innerHTML = window.CreatorReadiness?.render(window.CreatorReadiness.draftItems(c)) || '';
  }
  const engine = new DraftEngine({ store: DraftStore, api, uuid: () => crypto.randomUUID(), onChange: status });
  function stop(preserveDeadline = false) { clearTimeout(timer); clearTimeout(remoteTimer); clearTimeout(maxTimer); if (!preserveDeadline) { deadlineContext = null; dirtySince = null; } }
  const dirty = c => !!c && (c.seq > c.serverSeq || !!c.pending);
  const active = c => c === engine.current && c?.userId === actor()?.userId && !!actor()?.author && c.lifecycle === 'ACTIVE' && !c.deleting;
  const eligible = c => active(c) && !c.conflict;
  async function requestSave(c) {
    if (!eligible(c)) return;
    if (composing) throw Error('DRAFT_COMPOSING');
    stop(true);
    // Waiting on an existing request must not acknowledge newer typing or extend its deadline.
    if (!c.syncing) { deadlineContext = null; dirtySince = null; }
    await engine.sync(c);
    if (eligible(c) && dirty(c)) schedule(c);
  }
  async function trashDraft() {
    const c = engine.current, state = getUiState();
    if (!c || state.readOnly || state.editingPublished || state.conflict || state.composing || state.pendingImages) return;
    const title = c.snapshot.title || '제목 없는 원고';
    if (!window.confirm('“' + title + interfaceCopy('” 원고를 휴지통으로 옮길까요?'))) return;
    stop(); c.deleting = true; form(c.snapshot);
    const same = () => engine.current === c && actor()?.userId === c.userId;
    try {
      if (c.syncing || c.pending) await engine.sync(c);
      if (!same()) return;
      if (c.revision !== '0') await api('trash', { workId: c.workId, id: c.id, userId: c.userId, data: { expectedRevision: c.revision } });
      c.lifecycle = 'TRASHED'; c.deleting = false; c.pending = null; c.conflict = null; c.serverSeq = c.seq;
      await engine.flush(c);
      if (!same()) return;
      await openWork(c.workId, null, { fresh: true });
      if (actor()?.userId === c.userId) toast('미발행 원고를 휴지통으로 옮겼습니다.');
    } catch (error) {
      if (!same()) return;
      const code = error?.code || error?.message;
      const message = ({ DRAFT_CONFLICT: '다른 기기에서 원고를 수정했습니다. 최신 원고를 다시 불러온 뒤 삭제해 주세요.',
        DRAFT_SCHEDULE_ACTIVE: '예약 발행을 취소한 뒤 원고를 삭제해 주세요.',
        DRAFT_READ_ONLY: '이 원고는 발행 또는 보관 상태입니다.' })[code] || '원고 삭제 상태를 확인하지 못했습니다. 다시 시도해 주세요.';
      if ($('creatorDraftError')) $('creatorDraftError').textContent = message;
      toast(message);
    } finally {
      c.deleting = false;
      if (same()) { form(c.snapshot); if (c.lifecycle === 'ACTIVE' && !c.pending) schedule(c); }
    }
  }
  function schedule(c = engine.current) {
    if (!active(c) || !dirty(c)) return;
    if (deadlineContext !== c) { deadlineContext = c; dirtySince = Date.now(); }
    stop(true);
    if (composing || document.hidden) return;
    const fail = e => { if (active(c)) { stop(); error(e); } };
    const sync = () => requestSave(c).catch(fail);
    timer = setTimeout(() => { if (active(c)) engine.flush(c).catch(fail); }, 700);
    if (c.conflict) return; // Keep local typing safe while server writes await explicit resolution.
    remoteTimer = setTimeout(sync, 2500);
    maxTimer = setTimeout(sync, Math.max(0, 30000 - (Date.now() - dirtySince)));
  }
  function input() { if (active(engine.current)) { engine.edit(data()); counts(); schedule(); } }
  async function loadWorks() {
    const user = actor()?.userId; if (!user || !actor()?.author) throw Error('AUTHOR_REQUIRED');
    let all = [], after = '0'; do { const r = await window.WebNovelsAuth.api('/api/v2/creator/works?after=' + after); all.push(...r.works); after = r.nextCursor; } while (after);
    if (actor()?.userId !== user) throw Error('SESSION_CHANGED'); works = all;
    $('newEpWorkSelect').innerHTML = '<option value="">작품을 선택해주세요</option>' + all.filter(w => !w.trashed_at).map(w => `<option value="${esc(w.id)}">${w.content_type === 'WEBTOON' ? '웹툰' : '웹소설'} · ${esc(w.title)}</option>`).join('');
  }
  async function openWork(workId, id = null, { fresh = false, record = null, localOnly = false, refresh = false } = {}) {
    window.CreatorRecovery?.reset(); window.CreatorOperations?.reset(); const turn = ++epoch, user = actor()?.userId; if (!user) throw Error('AUTHOR_REQUIRED');
    stop(); composing = false; await engine.checkpoint(); selected = null; window.closeModal?.('modalDraftDiff');
    if (!works.some(w => w.id === String(workId))) await loadWorks();
    const work = works.find(w => w.id === String(workId)); if (!work) throw Error('WORK_NOT_FOUND');
    if (turn !== epoch || user !== actor()?.userId) return;
    let resume = null;
    if (!fresh && !record && !refresh) {
      // Migration 031 orders immutable revision timestamps on PostgreSQL. Keep
      // that order, including sub-millisecond precision unavailable to JS Date.
      const latestServer = rows => rows.find(row => row.lifecycle === 'ACTIVE' && Number.isFinite(Date.parse(row.updatedAt)));
      let memory = null, summary = null;
      // Returning to the work must not replace an active edit with another branch.
      if (!id && engine.current?.userId === user && engine.current.workId === String(workId) && engine.current.lifecycle === 'ACTIVE') id = engine.current.id;
      if (!id) { const current = engine.contexts.get(user + ':' + workDrafts.get(user + ':' + workId)); if (current?.lifecycle === 'ACTIVE') { memory = current; if (dirty(current)) id = current.id; } }
      if (!id || !engine.contexts.has(user + ':' + id)) {
        const last = await DraftStore.latest?.(user, String(workId));
        if (turn !== epoch || user !== actor()?.userId) return;
        if (last && (!id || last.id === id)) {
          if (!id && !dirty(last) && !last.conflict) {
            try { summary = (await api('list', { workId: String(workId), userId: user })).drafts; }
            catch (e) { if (e.status && e.status < 500 && e.status !== 404) throw e; }
            if (turn !== epoch || user !== actor()?.userId) return;
            id = summary ? latestServer(summary)?.id || (summary.some(row => row.id === last.id && row.lifecycle === 'TRASHED') ? null : last.id) : last.id;
          } else id = last.id;
          if (id === last.id) resume = last;
        }
      }
      if (!id) {
        const rows = summary || (await api('list', { workId: String(workId), userId: user })).drafts;
        if (turn !== epoch || user !== actor()?.userId) return;
        // Only server-authored revision times are comparable with each other.
        // Legacy summaries without this metadata remain in explicit recovery.
        id = latestServer(rows)?.id || memory?.id || null;
      }
    }
    const cached = id && engine.contexts.get(user + ':' + id);
    if (!fresh && !record && !localOnly && !refresh && cached && cached !== engine.current && !dirty(cached)) refresh = true;
    let c;
    try { c = await engine.open(user, String(workId), id, { localOnly, refresh }); }
    catch (e) {
      // A durable device head remains usable offline; authorization failures do
      // not become an offline bypass. Its old base revision still goes through CAS.
      if (!resume || localOnly || e.status && e.status !== 404 && e.status < 500) throw e;
      if (turn !== epoch || user !== actor()?.userId) return;
      c = await engine.open(user, String(workId), id, { localOnly: true });
    }
    if (!c || turn !== epoch || user !== actor()?.userId) return;
    if (record) await engine.recover(record);
    else if (resume && c.lifecycle === 'ACTIVE' && (localOnly || c.revision === '0' || dirty(resume) || resume.conflict)) {
      const remote = c.revision === '0' ? null : JSON.parse(JSON.stringify({
        ...c.snapshot, id: c.id, revision: c.revision, lifecycle: c.lifecycle,
        episodeId: c.episodeId, hasPublicationHistory: c.hasPublicationHistory
      }));
      await engine.recover(resume);
      if (remote && (remote.revision !== resume.revision || resume.conflict)) {
        await DraftStore.backup(c, remote, 'resume-server'); c.conflict = remote; await engine.flush(c);
      }
    }
    if (work.content_type === 'WEBTOON' && !c.snapshot.webtoon && c.revision === '0' && window.WEBNOVELS_CONFIG?.webtoonServiceEnabled === true) engine.edit({ ...c.snapshot, content: '', webtoon: window.CreatorWebtoon.empty() }, c);
    if (turn !== epoch || user !== actor()?.userId) return;
    window.switchCreatorTab?.('new-ep', false); $('newEpWorkSelect').value = String(workId);
    workDrafts.set(user + ':' + workId, c.id);
    form(c.snapshot, c.lifecycle !== 'ACTIVE' || work.moderation_state !== 'CLEAR' || !!work.trashed_at);
    history.replaceState(null, '', '/creator/episodes?work=' + workId + '&draft=' + c.id); status(c);
    if (fresh && !record && !getUiState().readOnly) $('newEpTitle')?.focus?.();
    $('creatorDraftError').textContent = ''; if (record || c.seq > 0) schedule(c); await listCopies(c); if (studioV2()) await loadLorebook(workId).catch(() => { }); $('newEpTitle')?.focus();
  }
  function clearLorebookUi() {
    lorebookRevision++; lorebookEntries = []; editingLorebookId = null;
    const panel = $('creatorLorebookPanel'); if (panel) panel.hidden = !studioV2();
    if ($('lorebookEntryList')) $('lorebookEntryList').replaceChildren();
    if ($('lorebookStatus')) $('lorebookStatus').textContent = '';
    if ($('lorebookTitleInput')) $('lorebookTitleInput').value = '';
    if ($('lorebookAliasesInput')) $('lorebookAliasesInput').value = '';
    if ($('lorebookSummaryInput')) $('lorebookSummaryInput').value = '';
    if ($('lorebookGlossaryCheck')) $('lorebookGlossaryCheck').checked = false;
    if ($('btnLorebookClearEdit')) $('btnLorebookClearEdit').hidden = true;
  }
  function renderLorebook() {
    const list = $('lorebookEntryList'); if (!list) return;
    list.replaceChildren();
    if (!lorebookEntries.length) { const empty = document.createElement('p'); empty.textContent = interfaceCopy('등록된 설정집 항목이 없습니다.'); list.append(empty); return; }
    for (const entry of lorebookEntries) {
      const card = document.createElement('article'); card.className = 'lorebook-entry-card';
      const title = document.createElement('strong'); title.textContent = `[${lorebookCategories[entry.category] || entry.category}] ${entry.title}`;
      card.append(title);
      if (entry.aliases?.length) { const al = document.createElement('p'); al.textContent = interfaceCopy('별칭: ') + entry.aliases.join(', '); card.append(al); }
      if (entry.summary) { const sum = document.createElement('p'); sum.textContent = entry.summary; card.append(sum); }
      if (entry.isGlossaryTerm) { const gl = document.createElement('span'); gl.textContent = interfaceCopy('번역 용어집 포함'); card.append(gl); }
      const editBtn = document.createElement('button'); editBtn.type = 'button'; editBtn.className = 'btn btn-outline btn-sm'; editBtn.textContent = '수정';
      editBtn.onclick = () => {
        editingLorebookId = entry.id;
        if ($('lorebookCategoryInput')) $('lorebookCategoryInput').value = entry.category;
        if ($('lorebookTitleInput')) $('lorebookTitleInput').value = entry.title;
        if ($('lorebookAliasesInput')) $('lorebookAliasesInput').value = (entry.aliases || []).join(', ');
        if ($('lorebookSummaryInput')) $('lorebookSummaryInput').value = entry.summary || '';
        if ($('lorebookGlossaryCheck')) $('lorebookGlossaryCheck').checked = !!entry.isGlossaryTerm;
        if ($('btnLorebookClearEdit')) $('btnLorebookClearEdit').hidden = false;
      };
      const delBtn = document.createElement('button'); delBtn.type = 'button'; delBtn.className = 'btn btn-outline btn-sm'; delBtn.textContent = '삭제';
      delBtn.onclick = safe(() => deleteLorebookEntry(entry.id));
      card.append(editBtn, delBtn);
      list.append(card);
    }
  }
  async function loadLorebook(workId = engine.current?.workId) {
    const panel = $('creatorLorebookPanel');
    if (!studioV2() || !workId) { if (panel) panel.hidden = true; return []; }
    if (panel) panel.hidden = false;
    const req = ++lorebookRevision, user = actor()?.userId; if (!user) return [];
    const params = new URLSearchParams({ workId: String(workId) });
    const cat = $('lorebookCategoryFilter')?.value; if (cat) params.set('category', cat);
    const q = $('lorebookSearchInput')?.value?.trim(); if (q) params.set('q', q);
    if ($('lorebookStatus')) $('lorebookStatus').textContent = interfaceCopy('설정집을 불러오는 중입니다...');
    const res = await window.WebNovelsAuth.api('/api/v2/creator/studio/lorebook?' + params.toString());
    if (req !== lorebookRevision || actor()?.userId !== user) return [];
    lorebookEntries = Array.isArray(res.entries) ? res.entries : [];
    if ($('lorebookStatus')) $('lorebookStatus').textContent = `총 ${lorebookEntries.length}개 설정 항목`;
    renderLorebook();
    return lorebookEntries;
  }
  async function saveLorebookEntry() {
    if (!studioV2()) return null;
    const workId = engine.current?.workId, user = actor()?.userId;
    if (!workId || !user) throw Error('작품을 먼저 선택해주세요.');
    const title = $('lorebookTitleInput')?.value?.trim() || '';
    if (!title) { if ($('lorebookStatus')) $('lorebookStatus').textContent = interfaceCopy('설정 제목을 입력해주세요.'); return null; }
    const aliases = ($('lorebookAliasesInput')?.value || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 10);
    const payload = {
      action: 'upsert', workId: String(workId),
      ...(editingLorebookId ? { id: editingLorebookId } : {}),
      category: $('lorebookCategoryInput')?.value || 'CHARACTER',
      title, aliases,
      summary: $('lorebookSummaryInput')?.value || '',
      isGlossaryTerm: Boolean($('lorebookGlossaryCheck')?.checked)
    };
    const res = await window.WebNovelsAuth.api('/api/v2/creator/studio/lorebook', { method: 'POST', body: JSON.stringify(payload) });
    if (actor()?.userId !== user) return null;
    editingLorebookId = null;
    if ($('lorebookTitleInput')) $('lorebookTitleInput').value = '';
    if ($('lorebookAliasesInput')) $('lorebookAliasesInput').value = '';
    if ($('lorebookSummaryInput')) $('lorebookSummaryInput').value = '';
    if ($('lorebookGlossaryCheck')) $('lorebookGlossaryCheck').checked = false;
    if ($('btnLorebookClearEdit')) $('btnLorebookClearEdit').hidden = true;
    await loadLorebook(workId);
    if ($('lorebookStatus')) $('lorebookStatus').textContent = interfaceCopy('설정을 저장했습니다.');
    return res.entry;
  }
  async function deleteLorebookEntry(id) {
    if (!studioV2() || !id) return null;
    const workId = engine.current?.workId, user = actor()?.userId;
    if (!workId || !user) return null;
    await window.WebNovelsAuth.api('/api/v2/creator/studio/lorebook', { method: 'POST', body: JSON.stringify({ action: 'delete', workId: String(workId), id }) });
    if (actor()?.userId !== user) return null;
    if (editingLorebookId === id) editingLorebookId = null;
    await loadLorebook(workId);
    return { deleted: true, id };
  }
  async function listCopies(c = engine.current) {
    const request = ++copiesRevision;
    const box = $('draftCopies'); box.replaceChildren();
    if (!c) { box.textContent = interfaceCopy('작품을 선택하면 서버 원고와 이 계정의 기기 사본을 확인할 수 있습니다.'); return; }
    const turn = epoch, authorId = actor()?.author?.id;
    const valid = () => request === copiesRevision && turn === epoch && engine.current === c && actor()?.userId === c.userId;
    function section(label, parent = box) { const node = document.createElement('section'), title = document.createElement('strong'), state = document.createElement('p'); title.textContent = label; state.textContent = interfaceCopy('불러오는 중…'); state.setAttribute('role', 'status'); node.append(title, state); parent.append(node); return { node, state }; }
    const latest = document.createElement('section'); latest.className = 'draft-latest-card';
    const heading = document.createElement('strong'), title = document.createElement('p'), state = document.createElement('p');
    heading.textContent = interfaceCopy('현재 원고 · 최종 작성 내용'); title.id = 'draftLatestTitle'; title.textContent = c.snapshot.title || interfaceCopy('제목 없는 원고');
    state.textContent = c.lifecycle === 'ACTIVE' ? interfaceCopy('선택한 원고의 마지막 내용을 표시합니다. 편집 중인 내용은 다른 저장 사본으로 자동 교체하지 않습니다.') : interfaceCopy('발행·보관된 최종 원고입니다. 새 회차는 새 원고에서 작성해주세요.');
    latest.append(heading, title, state); box.append(latest);
    const recovery = document.createElement('details'), summary = document.createElement('summary'); recovery.className = 'draft-recovery-history';
    summary.textContent = interfaceCopy('이전 원고·복구 사본 보기'); recovery.append(summary); box.append(recovery);
    function recoverySection(label) { return section(label, recovery); }
    const device = recoverySection('기기 복구 사본'), server = recoverySection('서버 원고 보관함'), old = recoverySection('이전 편집기 원고');
    const serverRows = api('list', { workId: c.workId, userId: c.userId }).then(result => result.drafts);
    function button(node, label, fn) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-outline btn-sm'; b.textContent = label; b.onclick = safe(async () => { if (valid()) await fn(); }); node.append(b); }
    async function load(part, read, render, empty) { try { const rows = await read(); if (!valid()) return; part.state.textContent = rows.length ? `${rows.length}개` : empty; render(rows); } catch { if (valid()) part.state.textContent = interfaceCopy('목록을 불러오지 못했습니다. 원본은 보존됩니다. 원고 목록 새로고침으로 다시 시도해주세요.'); } }
    await Promise.all([
        load(device, async () => {
        const rows = await DraftStore.heads(c.userId, c.workId);
        const trashed = new Set((await serverRows.catch(() => [])).filter(row => row.lifecycle === 'TRASHED').map(row => row.id));
        return rows.filter(row => row.branch !== c.branch && row.lifecycle !== 'TRASHED' && !trashed.has(row.id));
      }, local => {
        if (local.some(r => r.seq > r.serverSeq || r.pending)) device.state.textContent += ' · 서버에 반영되지 않은 사본이 있을 수 있습니다.';
        for (const row of local) {
          if (row.lifecycle !== 'ACTIVE' || (row.id === c.id && c.lifecycle !== 'ACTIVE')) {
            button(device.node, '보관 사본을 새 원고로 복사: ' + (row.snapshot.title || '무제'), async () => {
              if (!window.confirm(interfaceCopy('보관 원고를 유지하고 새 원고에 내용을 복사합니다. 계속할까요?'))) return;
              await openWork(row.workId, null, { fresh: true, record: { ...row, lifecycle: 'ACTIVE', pending: null } });
            }); continue;
          }
          button(device.node, '기기 사본 복구: ' + (row.snapshot.title || '무제') + ' · ' + row.id.slice(0, 8), async () => {
            if (!window.confirm(interfaceCopy('현재 원고를 먼저 백업한 뒤 이 사본을 복구합니다. 계속할까요?'))) return;
            if (row.id === engine.current?.id) { await engine.recover(row); form(engine.current.snapshot); status(engine.current); schedule(); }
            else {
              await openWork(row.workId, row.id, { record: row, localOnly: true });
            }
          });
        }
      }, '다른 기기 사본이 없습니다. 현재 편집 중인 원고는 위 저장 상태에서 확인하세요.'),
        load(server, async () => (await serverRows).filter(row => row.lifecycle !== 'TRASHED'), rows => {
        for (const row of rows) button(server.node, '서버 원고: ' + (row.title || '무제') + ' · ' + row.lifecycle, async () => {
          if (!window.confirm(interfaceCopy('현재 원고를 기기 사본으로 보존한 뒤 서버에 저장된 원고를 다시 불러옵니다. 계속할까요?'))) return;
          await openWork(c.workId, row.id, { refresh: true });
        });
      }, '이 작품에 저장된 서버 원고가 없습니다.'),
      load(old, () => DraftStore.legacy(authorId, c.workId), legacy => {
        for (const row of legacy) button(old.node, '이전 편집기 원고 가져오기: ' + (row.title || row.key), async () => {
          const verified = await window.WebNovelsAuth.api('/api/v2/creator/works/' + c.workId);
          if (!verified.work || !valid() || actor()?.author?.id !== authorId) throw Error('OWNER_MISMATCH');
          const imported = await DraftStore.importLegacy(c.userId, authorId, c.workId, row);
          // Stable mapping survives repeated imports; never delete the source.
          let localOnly = false; try { await api('get', { workId: c.workId, id: imported.id, userId: c.userId }); } catch (e) { if (e.status === 404) localOnly = true; else throw e; }
          await openWork(c.workId, imported.id, { record: imported, localOnly });
        });
      }, '이 계정·작품에 일치하는 이전 편집기 원고가 없습니다. 다른 계정의 원고는 표시하지 않습니다.')
    ]);
  }
  async function save() {
    const c = engine.current; if (!c) throw Error('작품을 선택해주세요.'); if (composing) throw Error('DRAFT_COMPOSING'); await engine.flush(c); await requestSave(c);
    if (active(c) && c.serverSeq === c.seq && !c.pending && c.revision !== '0') { $('creatorDraftError').textContent = ''; toast('비공개 원고를 서버에 저장했습니다. 버전 ' + c.revision); }
  }
  async function preparePublication() {
    window.CreatorRichEditor?.assertValid();
    if (window.CreatorWebtoon?.hasPending?.()) throw Error('WEBTOON_PROCESSING_PENDING');
    const c = engine.current, user = actor()?.userId, turn = epoch;
    if (composing) throw Error('DRAFT_COMPOSING');
    if (!c || !user || c.userId !== user || c.lifecycle !== 'ACTIVE' || c.conflict || c.deleting) throw Error('PUBLISH_DRAFT_UNAVAILABLE');
    stop(); await engine.flush(c);
    for (let attempt = 0; attempt < 3 && c.serverSeq < c.seq; attempt++) {
      if (composing) throw Error('DRAFT_COMPOSING');
      if (turn !== epoch || !eligible(c)) throw Error('PUBLISH_SAVE_REQUIRED');
      await engine.sync(c);
    }
    if (composing) throw Error('DRAFT_COMPOSING');
    if (turn !== epoch || c !== engine.current || actor()?.userId !== user || c.serverSeq !== c.seq || c.pending || c.conflict || c.deleting || c.revision === '0')
      throw Error('PUBLISH_SAVE_REQUIRED');
    const seq = c.seq, revision = c.revision;
    const remote = (await api('get', { workId: c.workId, id: c.id, userId: user })).draft;
    if (turn !== epoch || c !== engine.current || actor()?.userId !== user || c.seq !== seq || c.revision !== revision || composing || c.deleting)
      throw Error('PUBLISH_SAVE_REQUIRED');
    if (remote.revision !== c.revision || remote.lifecycle !== 'ACTIVE' ||
      ['title', 'content', 'authorComment'].some(k => remote[k] !== c.snapshot[k]) || canonical(remote.webtoon || null) !== canonical(c.snapshot.webtoon || null) || canonical(remote.contentDocument || null) !== canonical(c.snapshot.contentDocument || null))
      throw Error('PUBLISH_REVISION_CONFLICT');
    c.episodeId = remote.episodeId || null; c.hasPublicationHistory = typeof remote.hasPublicationHistory === 'boolean' ? remote.hasPublicationHistory : null; updateUi();
    return JSON.parse(JSON.stringify({
      userId: user, workId: c.workId, id: c.id, revision: c.revision,
      episodeId: c.episodeId, hasPublicationHistory: c.hasPublicationHistory, seq: c.seq, snapshot: c.snapshot
    }));
  }
  async function markPublished(expected, publication) {
    const c = engine.current;
    if (!c || c.id !== expected.id || c.workId !== expected.workId || c.userId !== expected.userId) return;
    if (publication) { c.episodeId = publication.episodeId || c.episodeId; c.hasPublicationHistory = typeof publication.hasPublicationHistory === 'boolean' ? publication.hasPublicationHistory : publication.status === 'PUBLISHED' ? true : c.hasPublicationHistory; }
    c.lifecycle = 'PUBLISHED'; stop(); form(c.snapshot, true);
    try { if (c.seq !== expected.seq) { await DraftStore.backup(c, c.snapshot, 'after-publish-edits'); if (engine.current === c && actor()?.userId === c.userId) toast('게시 요청 이후의 수정은 기기 사본으로 보존했습니다. 보관 사본을 새 원고로 복사할 수 있습니다.'); } }
    finally { await engine.flush(c); if (engine.current === c && actor()?.userId === c.userId) status(c); }
  }
  async function refreshPublicationState(expected) {
    const c = engine.current, turn = epoch;
    if (!c || c.id !== expected.id || c.workId !== expected.workId || c.userId !== expected.userId) return;
    if (composing) throw Error('DRAFT_COMPOSING');
    const remote = (await api('get', { workId: c.workId, id: c.id, userId: c.userId })).draft;
    const unchanged = () => turn === epoch && engine.current === c && actor()?.userId === c.userId && !composing;
    if (!unchanged()) throw Error('PUBLISH_SAVE_REQUIRED');
    c.episodeId = remote.episodeId || null; c.hasPublicationHistory = typeof remote.hasPublicationHistory === 'boolean' ? remote.hasPublicationHistory : null;
    if (remote.lifecycle === 'PUBLISHED') return markPublished(expected);
    if (!['ACTIVE', 'TRASHED'].includes(remote.lifecycle)) throw Error('PUBLISH_DRAFT_UNAVAILABLE');
    if (remote.lifecycle === 'ACTIVE' && remote.revision !== c.revision) {
      await DraftStore.backup(c, remote, 'publication-state-server');
      if (!unchanged()) throw Error('PUBLISH_SAVE_REQUIRED');
      c.lifecycle = 'ACTIVE'; c.conflict = remote; engine.edit(c.snapshot);
    } else c.lifecycle = remote.lifecycle;
    const work = works.find(w => w.id === c.workId);
    form(c.snapshot, c.lifecycle !== 'ACTIVE' || work?.moderation_state !== 'CLEAR' || !!work?.trashed_at);
    await engine.flush(c); if (unchanged()) { status(c); schedule(c); }
  }
  function download(c = engine.current) { if (!c) return; const blob = new Blob([JSON.stringify({ workId: c.workId, draftId: c.id, revision: c.revision, ...c.snapshot }, null, 2)], { type: 'application/json;charset=utf-8' }); const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = '원고-' + c.id + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  async function exportLegacy() {
    const user = actor(), workId = $('newEpWorkSelect').value; if (!user?.author || !workId) throw Error('AUTHOR_REQUIRED');
    await window.WebNovelsAuth.api('/api/v2/creator/works/' + workId);
    const value = await DraftStore.exportLegacy(user.author.id, workId); if (actor()?.userId !== user.userId) throw Error('SESSION_CHANGED');
    const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json;charset=utf-8' })), a = document.createElement('a'); a.href = url; a.download = '이전-원고-' + workId + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function transform(kind) {
    const c = engine.current; if (!c || composing || c.snapshot.webtoon) return; if (c.snapshot.contentDocument) { toast('서식 원고는 위쪽 서식 도구로 편집해주세요.'); return; } let content = c.snapshot.content;
    if (kind === 'indent') content = content.split('\n').map(l => !l.trim() ? '' : ['"', '“', '‘', "'", '「', '『', '(', '['].some(q => l.trimStart().startsWith(q)) ? l.trimStart() : '  ' + l.trimStart()).join('\n');
    if (kind === 'dialogue') content = content.split('\n').map(l => /^["“‘'「『]/.test(l.trim()) ? '\n' + l.trim() + '\n' : l).join('\n').replace(/\n{3,}/g, '\n\n');
    if (kind === 'clean') content = content.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n');
    await engine.replace({ ...c.snapshot, content }, 'before-format'); if (engine.current === c) { form(c.snapshot); schedule(c); }
  }
  function compare(value) {
    selected = value; const current = engine.current?.snapshot || {};
    $('diffPreviewHeader').textContent = interfaceCopy('선택한 사본 → 현재 원고 (복구 직전 원고도 보존됩니다)');
    $('diffSectionsContainer').innerHTML = ['title', 'content', 'authorComment', ...(value.webtoon || current.webtoon ? ['webtoon'] : []), ...(value.contentDocument || current.contentDocument ? ['contentDocument'] : [])].map(k => `<h4>${esc({ title: '제목', content: '본문', authorComment: '작가의 말', webtoon: '이미지 순서·크레딧', contentDocument: '문단·본문 서식' }[k])}</h4>` + draftLineDiff(['webtoon', 'contentDocument'].includes(k) ? JSON.stringify(value[k] || null, null, 2) : value[k] || '', ['webtoon', 'contentDocument'].includes(k) ? JSON.stringify(current[k] || null, null, 2) : current[k] || '').map(d => `<div class="diff-line-row diff-type-${d.type}"><span>${d.type === 'ins' ? '+' : d.type === 'del' ? '−' : ' '} ${esc(d.text)}</span></div>`).join('')).join('');
    $('btnConfirmRestoreRevision').disabled = engine.current?.lifecycle !== 'ACTIVE';
  }
  async function openDiffModal() {
    const c = engine.current; if (!c) return; await engine.flush(c);
    const rows = (await DraftStore.history(c)).map(r => ({ label: r.reason, value: r.snapshot }));
    if (c.conflict) rows.unshift({ label: '충돌한 서버 사본', value: c.conflict });
    try { if (c.revision !== '0') { let before = '0'; do { const r = await api('history', { workId: c.workId, id: c.id, userId: c.userId, before }); rows.push(...r.revisions.map(v => ({ label: '서버 버전 ' + v.revision, value: v }))); before = r.revisions.length === 20 ? r.revisions.at(-1).revision : null; } while (before); } } catch (e) { error(e); }
    if (engine.current !== c || actor()?.userId !== c.userId) return; selected = null;
    $('diffVersionList').replaceChildren(); rows.forEach(r => { const b = document.createElement('button'); b.type = 'button'; b.textContent = r.label; b.className = 'diff-version-card'; b.onclick = () => compare(r.value); $('diffVersionList').append(b); });
    $('btnConfirmRestoreRevision').disabled = true; $('diffSectionsContainer').textContent = rows.length ? interfaceCopy('비교할 버전을 선택해주세요.') : interfaceCopy('저장한 버전이 없습니다.');
    window.openModal?.('modalDraftDiff');
  }
  async function beforeAccountChange() { stop(); await engine.checkpoint(); if (engine.current && engine.current.seq > engine.current.serverSeq) toast('서버 미동기 원고는 이 기기에 보존됩니다. 같은 계정으로 로그인해 기기 사본을 복구해주세요.'); }
  function onAuthLost() {
    stop(); composing = false; epoch++; const c = engine.detach(); workDrafts.clear(); works = []; selected = null; form({}, true); clearLorebookUi();
    window.CreatorFiles?.reset(); window.CreatorWebtoon?.reset();
    window.StudioMenus?.update(null);
    window.CreatorPublications?.reset();
    for (const id of ['newEpWorkSelect', 'draftCopies', 'diffVersionList', 'diffSectionsContainer', 'diffPreviewHeader', 'draftIdentity', 'creatorDraftError', 'creatorDraftChecklist']) if ($(id)) $(id).replaceChildren();
    if ($('draftConflict')) $('draftConflict').hidden = true; if ($('creatorDraftStatus')) $('creatorDraftStatus').textContent = interfaceCopy('로그인 후 원고를 복구할 수 있습니다.');
    window.closeModal?.('modalDraftDiff');
    if (c) { toast('세션이 종료되어 원고 화면을 닫았습니다. 원고는 같은 계정의 기기 사본으로 보존합니다.'); engine.flush(c).catch(() => { download(c); toast('기기 저장 실패로 원고 백업 다운로드를 요청했습니다. 다운로드를 확인해주세요.'); }); }
  }
  async function enter() {
    if (!works.length) await loadWorks(); const params = new URLSearchParams(location.search); if (params.get('work')) {
      const id = params.get('draft'); let localOnly = false;
      if (id) try { await api('get', { workId: params.get('work'), id }); } catch (e) {
        if (e.status === 401 || e.status === 403) throw e;
        const saved = await DraftStore.heads(actor()?.userId, params.get('work'));
        if (e.status === 404 || saved.some(r => r.id === id)) localOnly = true; else throw e;
      }
      await openWork(params.get('work'), id, { localOnly });
    } else if (engine.current) { $('newEpWorkSelect').value = engine.current.workId; form(engine.current.snapshot); status(engine.current); schedule(); } else form({}, true);
  }
  function initialize() {
    form({}, true); for (const id of Object.values(fields)) { $(id)?.addEventListener('input', input); $(id)?.addEventListener('compositionstart', () => { composing = true; stop(true); updateUi(); }); $(id)?.addEventListener('compositionend', () => { composing = false; input(); updateUi(); }); $(id)?.addEventListener('blur', () => { if (!composing) return; composing = false; input(); updateUi(); }); }
    $('newEpWorkSelect')?.addEventListener('change', safe(async () => { const id = $('newEpWorkSelect').value; if (!id) { $('newEpWorkSelect').value = engine.current?.workId || ''; return; } try { await openWork(id); } catch (e) { $('newEpWorkSelect').value = engine.current?.workId || id; throw e; } }));
    const bind = (id, fn) => $(id)?.addEventListener('click', safe(fn));
    bind('btnDraftDownload', () => download()); bind('btnLegacyDraftExport', exportLegacy); bind('btnDraftNew', () => openWork(engine.current?.workId || $('newEpWorkSelect').value, null, { fresh: true }));
    bind('btnDraftTrash', trashDraft);
    bind('btnDraftRefresh', () => listCopies()); bind('btnSaveDraftVersion', async () => { const c = engine.current; if (c) await DraftStore.backup(c, c.snapshot, 'manual'); });
    bind('btnDraftLoad', async () => { if (!engine.current) { toast('작품을 먼저 선택해주세요.'); $('newEpWorkSelect')?.focus(); return; } $('draftCopyDetails').open = true; await listCopies(); $('draftCopyDetails').scrollIntoView?.({ block: 'nearest' }); });
    bind('btnStudioCover', () => { const c = engine.current; if (c) return window.CreatorFiles?.open(c.workId, { section: 'cover' }); toast('작품을 먼저 선택해주세요.'); });
    bind('btnStudioImages', () => window.CreatorWebtoon?.focusUpload());
    $('draftCopyDetails')?.addEventListener('toggle', () => { if ($('draftCopyDetails').open) safe(() => listCopies())(); });
    bind('btnDraftSettings', async () => { const c = engine.current; if (!c) return; stop(); composing = false; await engine.checkpoint(); window.navigateTo?.('/creator/works/' + c.workId + '/settings'); });
    bind('btnRestoreDraftVersion', openDiffModal); bind('btnConfirmRestoreRevision', async () => { if (selected) { await engine.replace(selected); form(engine.current.snapshot); schedule(); window.closeModal?.('modalDraftDiff'); } });
    bind('btnFormatIndent', () => transform('indent')); bind('btnFormatDialogue', () => transform('dialogue')); bind('btnFormatClean', () => transform('clean'));
    bind('btnDraftUndo', async () => { if (engine.current?.undo) { await engine.replace(engine.current.undo, 'before-undo'); form(engine.current.snapshot); schedule(); } });
    bind('btnConflictCompare', openDiffModal); for (const [id, keep] of [['btnConflictLocal', true], ['btnConflictRemote', false]]) bind(id, async () => { await engine.resolve(keep); form(engine.current.snapshot); status(engine.current); });
    clearLorebookUi();
    $('lorebookCategoryFilter')?.addEventListener?.('change', safe(() => loadLorebook()));
    $('btnLorebookReload')?.addEventListener?.('click', safe(() => loadLorebook()));
    $('btnLorebookSave')?.addEventListener?.('click', safe(() => saveLorebookEntry()));
    $('btnLorebookClearEdit')?.addEventListener?.('click', () => { editingLorebookId = null; if ($('lorebookTitleInput')) $('lorebookTitleInput').value = ''; if ($('lorebookAliasesInput')) $('lorebookAliasesInput').value = ''; if ($('lorebookSummaryInput')) $('lorebookSummaryInput').value = ''; if ($('lorebookGlossaryCheck')) $('lorebookGlossaryCheck').checked = false; if ($('btnLorebookClearEdit')) $('btnLorebookClearEdit').hidden = true; });
    const focusMode = enabled => { const panel = $('creatorTab-new-ep'); if (!panel) return; enabled ? panel.classList.add('draft-focus') : panel.classList.remove('draft-focus'); const button = $('btnDraftFocus'); if (button) { button.textContent = enabled ? '기본 화면으로' : '집중 편집'; button.setAttribute('aria-pressed', String(enabled)); } };
    bind('btnDraftFocus', () => { focusMode(!$('creatorTab-new-ep').classList.contains('draft-focus')); window.CreatorRichEditor?.focus(); });
    document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && engine.current) { e.preventDefault(); if (!e.isComposing) safe(save)(); } if (e.key === 'Escape') focusMode(false); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(true); safe(() => engine.checkpoint())(); } else schedule(); });
    window.addEventListener('online', safe(async () => { if (composing) return; const user = actor()?.userId; for (const c of engine.contexts.values()) { if (actor()?.userId !== user || composing) return; if (c.userId !== user || c.deleting) continue; if (c === engine.current) await requestSave(c); else await engine.sync(c); } }));
    window.addEventListener('beforeunload', e => { if ([...engine.contexts.values()].some(c => c.seq > c.localSeq)) { e.preventDefault(); e.returnValue = ''; } });
    window.visualViewport?.addEventListener('resize', () => { document.documentElement.style.setProperty('--draft-viewport', window.visualViewport.height + 'px'); for (const id of ['newEpContent', 'creatorRichBody']) if (document.activeElement === $(id)) $(id).scrollIntoView({ block: 'nearest' }); });
  }
  window.CreatorDraftEditor = {
    getUiState, openWork: safe(openWork), enter: safe(enter), save: safe(save), syncServer: safe(save), download, openDiffModal: safe(openDiffModal), beforeAccountChange, onAuthLost,
    editWebtoon: (webtoon, expected) => { const c = engine.current; if (!active(c) || c.id !== expected.id || c.userId !== expected.userId || c.workId !== expected.workId) throw Error('SESSION_CHANGED'); const { contentDocument, ...snapshot } = c.snapshot; engine.edit({ ...snapshot, content: '', webtoon }); schedule(c); },
    preparePublication, markPublished, refreshPublicationState, startNext: workId => openWork(workId, null, { fresh: true }),
    getFileContext: () => engine.current ? JSON.parse(JSON.stringify({ userId: engine.current.userId, workId: engine.current.workId, id: engine.current.id, seq: engine.current.seq, snapshot: engine.current.snapshot, episodeId: engine.current.episodeId || null, hasPublicationHistory: engine.current.hasPublicationHistory, lifecycle: engine.current.lifecycle })) : null,
    replaceFromFile: async (snapshot, expected) => {
      const c = engine.current; if (composing) throw Error('DRAFT_COMPOSING'); if (!c || c.id !== expected.id || c.seq !== expected.seq || c.userId !== expected.userId || c.workId !== expected.workId) throw Error('EDIT_CHANGED_DURING_IMPORT');
      if (c.snapshot.webtoon) throw Error('WEBTOON_IMAGE_EDITOR_REQUIRED'); stop(); await engine.replace(snapshot, 'before-file-import'); if (engine.current !== c) throw Error('SESSION_CHANGED'); form(c.snapshot); schedule(c);
    },
    checkpoint: () => { clearLorebookUi(); window.CreatorRecovery?.reset(); window.CreatorWebtoon?.reset(); stop(); composing = false; epoch++; engine.cancelLoads(); selected = null; window.closeModal?.('modalDraftDiff'); return safe(() => engine.checkpoint())(); },
    loadLorebook: safe(loadLorebook), saveLorebookEntry: safe(saveLorebookEntry), deleteLorebookEntry: safe(deleteLorebookEntry),
    clearCurrentDraft: async () => { throw Error('발행된 원고도 보존합니다. 새 원고를 시작해주세요.'); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize); else initialize();
})();
