// Reader location is bound to an authenticated session and an immutable publication.
(function() {
  'use strict';
  const actorId = () => window.WebNovelsAuth?.getActor()?.userId || null;
  const clamp = value => Math.max(0, Math.min(1, value));
  let generation = 0, current = null, comments = 0, readerFullscreen = false;
  function cleanup() { window._readerScrollCleanup?.(); window._readerScrollCleanup = null; }
  function reset() {
    window.ReaderNavigator?.closeViewer(false);
    cleanup(); // Flush a genuine last movement before invalidating this reader session.
    generation++; comments++; window.ReaderWebtoon?.reset(); current = null;
    window.ReaderCollection?.ending?.(null);
    window.ReaderUnlockSheet?.reset?.();
    window._currentReadingWorkId = null; window._currentReadingEpNum = null;
    window._currentContentVersionId = null; window._paragraphComment = null; window._filterParagraphIndex = null;
    for (const id of ['readerBody', 'readerWebtoonViewer', 'readerCommentsList', 'readerAuthorComment', 'readerProgressStatus'])
      document.getElementById(id)?.replaceChildren();
  }
  function begin(workId, episodeNumber) {
    window.ReaderDiscovery?.leave('view-reader');
    reset();
    return current = {generation, userId: actorId(), workId: String(workId), episodeNumber: Number(episodeNumber),
      episode: null, versionId: null, pendingProgress: null, progressFlight: null, positionBlocked: false};
  }
  const valid = token => !!token && token === current && token.generation === generation && token.userId === actorId();
  function leave(viewId) {
    if (viewId === 'view-reader') return;
    if (readerFullscreen && document.fullscreenElement && document.fullscreenElement === document.documentElement)
      document.exitFullscreen?.().catch(() => {});
    reset();
  }
  function commentTicket() { return {token: current, number: ++comments, userId: actorId()}; }
  function commentValid(ticket) {
    return ticket.number === comments && ticket.userId === actorId() &&
      (ticket.token ? valid(ticket.token) : !current);
  }
  window.ReaderSession = Object.freeze({begin, valid, leave, reset, commentTicket, commentValid,
    get current() { return valid(current) ? current : null; }});

  function measure(body, versionId, webtoon = false, allowReservedPanel = false) {
    if (!body?.getBoundingClientRect) return null;
    const panels=webtoon?Array.from(body.querySelectorAll('.webtoon-panel')).filter(p=>p.dataset?.panelIndex!==undefined&&typeof p.getBoundingClientRect==='function'):[];
    if (webtoon && !panels.length && Array.from(body.querySelectorAll('img')).some(img => !img.complete || !img.naturalHeight)) return null;
    const line = readingLine();
    const bounds = body.getBoundingClientRect();
    if (!(bounds.height > 0) || !(window.innerHeight > line)) return null;
    const progress = Math.round(clamp((window.innerHeight - bounds.top) / bounds.height) * 100);
    let position;
    if ((!webtoon||panels.length) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(versionId || ''))) {
      const paragraphs = webtoon?panels:Array.from(body.querySelectorAll('.reader-paragraph'));
      const paragraph = paragraphs.find(item => item.getBoundingClientRect().bottom > line) || paragraphs.at(-1);
      if (paragraph) {
        if(webtoon&&paragraph.dataset.loaded==='false'&&!allowReservedPanel)return null;
        const rect = paragraph.getBoundingClientRect(), index = Number(webtoon?paragraph.dataset.panelIndex:paragraph.dataset.paragraphIndex);
        if (Number.isInteger(index) && index >= 0) position = {versionId, [webtoon?'panelIndex':'paragraphIndex']: index,
          offset: Math.round(clamp((line - rect.top) / Math.max(rect.height, 1)) * 10000) / 10000};
      }
    }
    return position ? {progress, position} : {progress};
  }
  function restore(body, position, versionId, correction = false) {
    if (!position) return 'NONE';
    if (String(position.versionId) !== String(versionId)) return 'VERSION_CHANGED';
    const webtoon=Object.hasOwn(position,'panelIndex'), index=webtoon?position.panelIndex:position.paragraphIndex;
    if (!Number.isInteger(index) || index < 0 ||
        !Number.isFinite(position.offset) || position.offset < 0 || position.offset > 1) return 'UNAVAILABLE';
    const paragraph = Array.from(body?.querySelectorAll(webtoon?'.webtoon-panel':'.reader-paragraph') || [])
      .find(item => Number(webtoon?item.dataset.panelIndex:item.dataset.paragraphIndex) === index);
    if (!paragraph) return 'UNAVAILABLE';
    const rect = paragraph.getBoundingClientRect();
    if (!(rect.height > 0)) return 'UNAVAILABLE';
    const top = Math.max(0, window.scrollY + rect.top + rect.height * position.offset - readingLine());
    if (!correction || Math.abs(top - window.scrollY) > 1) window.scrollTo({top, behavior: 'instant'});
    return 'RESTORED';
  }
  // Keep one stable reading line for both visible and folded toolbars.
  function readingLine() {
    const height = document.getElementById('readerHeader')?.offsetHeight || 0;
    return Math.min(Math.floor(window.innerHeight / 2), Math.max(96, height + 12));
  }

  // A backgrounded tab can be discarded before the progress POST completes.
  // Keep one short-lived location, never a copy of a chapter or a provider URL.
  const returnKey = 'webnovels.reader.return.v1';
  function forgetReturn() {
    try { window.sessionStorage?.removeItem(returnKey); } catch { /* Storage may be disabled. */ globalThis.window?.recordUiFallback?.('position-clear'); }
  }
  function rememberReturn(session, position) {
    if (!valid(session) || !session.userId || !session.episode?.id || session.positionBlocked) return;
    try {
      window.sessionStorage?.setItem(returnKey, JSON.stringify({
        at: Date.now(), userId: session.userId, workId: session.workId, episodeId: session.episode.id,
        number: session.episodeNumber, position
      }));
    } catch { /* A still-mounted viewer also holds its location in memory. */ globalThis.window?.recordUiFallback?.('position-save'); }
  }
  // Only called after access has been checked and the current edition has rendered.
  function takeReturn(session, body, webtoon) {
    if (!valid(session) || !session.userId || !session.episode?.id) return null;
    try {
      const raw = window.sessionStorage?.getItem(returnKey);
      if (!raw) return null;
      forgetReturn();
      const mark = JSON.parse(raw), p = mark?.position;
      if (!Number.isSafeInteger(mark?.at) || mark.at > Date.now() || Date.now() - mark.at > 86400000 ||
          mark.userId !== session.userId || mark.workId !== session.workId ||
          mark.episodeId !== session.episode.id || mark.number !== session.episodeNumber ||
          !session.versionId || p?.versionId !== session.versionId ||
          !Number.isFinite(p.offset) || p.offset < 0 || p.offset > 1) return null;
      const field = webtoon ? 'panelIndex' : 'paragraphIndex';
      if (!Number.isSafeInteger(p[field]) || p[field] < 0 ||
          !Array.from(body.querySelectorAll(webtoon ? '.webtoon-panel' : '.reader-paragraph'))
            .some(el => Number(el.dataset[field]) === p[field])) return null;
      return {versionId: session.versionId, [field]: p[field], offset: p.offset};
    } catch { return null; }
  }

  // Reuse the translated, no-referrer links in settings without moving the reader to the heading.
  function bindTools(checkpoint) {
    const tools = document.getElementById('readerExternalTools');
    const slot = document.getElementById('readerSettingsTools');
    const copy = slot && tools?.cloneNode?.(true);
    if (copy) {
      copy.id = 'readerSettingsExternalTools';
      copy.open = false;
      copy.querySelector('#externalToolsHint').id = 'readerSettingsToolsHint';
      for (const link of copy.querySelectorAll('a')) link.setAttribute('aria-describedby', 'readerSettingsToolsHint');
      slot.replaceChildren(copy);
      slot.hidden = false;
    }
    function leaving(event) {
      if (event.defaultPrevented || !event.target.closest?.('a[href]')) return;
      checkpoint(true);
      if (event.currentTarget === copy) window.closeModal?.('modalReaderSettings');
    }
    tools?.addEventListener?.('click', leaving);
    copy?.addEventListener('click', leaving);
    return () => {
      tools?.removeEventListener?.('click', leaving);
      if (copy) {
        copy.removeEventListener('click', leaving);
        slot.hidden = true;
        slot.replaceChildren();
      }
    };
  }

  function follow(body, versionId, webtoon, initial, valid, save) {
    const header = document.getElementById('readerHeader');
    const fullscreen = document.getElementById('btnReaderFullscreen');
    const root = document.documentElement;
    let anchor = initial, lastTop = window.scrollY, pivot = lastTop;
    let dirty = false, timer = null, disposed = false;
    const session = window.ReaderSession.current;
    let lastReading = initial, pendingReturn = null, paused = false, frame = null;
    const current = () => !disposed && valid();
    const reveal = () => {
      pivot = window.scrollY;
      header?.classList?.remove('is-folded');
    };
    function onKey(event) {
      interrupt();
      if (event.key === 'Escape' || event.key === 'Tab') reveal();
    }
    function screenLabel() {
      if (!fullscreen || !document.fullscreenEnabled || !root?.requestFullscreen) return;
      const active = document.fullscreenElement === root;
      if (!active) readerFullscreen = false;
      const index = ['en','ko','ja','zh','ar'].indexOf(window.ReaderI18n?.locale?.().split('-')[0]);
      const label = ['Full screen','전체 화면','全画面','全屏','ملء الشاشة'][index] || 'Full screen';
      fullscreen.hidden = false;
      fullscreen.title = label;
      fullscreen.setAttribute('aria-label', label);
      fullscreen.setAttribute('aria-pressed', String(active));
    }
    async function toggleScreen() {
      if (!current()) return;
      try {
        if (document.fullscreenElement === root) await document.exitFullscreen();
        else {
          await root.requestFullscreen();
          readerFullscreen = true;
          if (!current() && window.currentActiveView !== 'view-reader') await document.exitFullscreen();
        }
      } catch {
        // The browser can deny full screen even when the API is available.
        if (current()) fullscreen.hidden = true;
      }
    }

    function flush() {
      clearTimeout(timer);
      timer = null;
      if (!dirty || !current()) return;
      const sample = measure(body, versionId, webtoon);
      if (!sample) return; // Wait for the panel containing the reading line to decode.
      dirty = false;
      // A delayed comment or price response must not pull a reader back
      // from the discussion to the final paragraph.
      const bounds = body.getBoundingClientRect(), line = readingLine();
      anchor = bounds.top <= line && bounds.top + bounds.height > line ? sample.position : null;
      if (anchor) lastReading = anchor;
      save(sample);
    }
    function onScroll() {
      const top = window.scrollY;
      if (!current() || paused || top === lastTop) return;
      if (pendingReturn) cancelReturn();
      lastTop = top;
      if (top <= 72 || top < pivot - 12 || header?.contains?.(document.activeElement)) reveal();
      else if (header?.classList?.contains('is-folded')) pivot = Math.max(top, pivot);
      else if (top > pivot + 36) {
        header?.classList?.add('is-folded');
        pivot = top;
      }
      dirty = true;
      anchor = null;
      clearTimeout(timer);
      timer = setTimeout(flush, 500);
    }
    function checkpoint(fromLink = false) {
      if (!current() || paused || session?.positionBlocked) return;
      const rect = body.getBoundingClientRect(), line = readingLine();
      if (rect.top <= line && rect.top + rect.height > line) {
        // An undecoded panel has reserved geometry. It must never count as a read.
        pendingReturn = measure(body, versionId, webtoon, true)?.position || null;
      } else if (fromLink && rect.top > line && lastReading) {
        // The reader scrolled up solely to reach the tools under the title.
        pendingReturn = lastReading;
        dirty = false;
      }
      if (pendingReturn) rememberReturn(session, pendingReturn);
      flush();
    }
    function suspend() {
      if (frame !== null) { window.cancelAnimationFrame(frame); frame = null; }
      if (paused || !current()) return;
      if (!pendingReturn) checkpoint();
      paused = true;
    }
    function cancelReturn() {
      if (frame !== null) { window.cancelAnimationFrame(frame); frame = null; }
      if (pendingReturn) forgetReturn();
      pendingReturn = null;
      paused = false;
    }
    function resume() {
      if (!paused || document.hidden || frame !== null || !current()) return;
      if (!pendingReturn || session?.positionBlocked) { cancelReturn(); return; }
      // Let the browser finish restoring the viewport before applying the logical location.
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (!current() || document.hidden) return;
        if (!session?.positionBlocked && restore(body, pendingReturn, versionId, true) === 'RESTORED') {
          anchor = lastReading = pendingReturn;
          lastTop = pivot = window.scrollY;
        }
        cancelReturn();
        if (webtoon && dirty) flush();
      });
    }
    function background() {
      if (document.hidden) suspend();
      else resume();
    }
    function interrupt() {
      if (!document.hidden && (paused || pendingReturn)) cancelReturn();
    }
    // A reflow can follow font loading, a settings change or device rotation.
    // Never fight a user scroll, or turn an automatic correction into progress.
    function realign() {
      if (paused || !current() || !anchor || dirty || window.scrollY !== lastTop) return;
      restore(body, anchor, versionId, true);
      lastTop = window.scrollY;
      pivot = lastTop;
    }
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(realign) : null;
    resize?.observe(body);
    if (body.parentElement) resize?.observe(body.parentElement);
    const decoded = webtoon && typeof MutationObserver === 'function'
      ? new MutationObserver(() => { if (!paused && dirty && timer === null) flush(); }) : null;
    decoded?.observe(body, {subtree:true, attributes:true, attributeFilter:['data-loaded']});
    screenLabel();
    fullscreen?.addEventListener?.('click', toggleScreen);
    document.addEventListener?.('fullscreenchange', screenLabel);
    header?.addEventListener?.('focusin', reveal);
    document.addEventListener?.('keydown', onKey);
    document.addEventListener?.('visibilitychange', background);
    const unbindTools = bindTools(checkpoint);
    const gestures = ['touchstart', 'pointerdown', 'wheel'];
    for (const name of gestures) document.addEventListener?.(name, interrupt, {capture:true, passive:true});
    window.addEventListener('reader:localechange', screenLabel);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', resume);
    window.addEventListener('scroll', onScroll, {passive:true});
    return () => {
      if (!paused) flush();
      cancelReturn();
      unbindTools();
      disposed = true;
      resize?.disconnect();
      decoded?.disconnect();
      header?.classList?.remove('is-folded');
      if (fullscreen) fullscreen.hidden = true;
      fullscreen?.removeEventListener?.('click', toggleScreen);
      document.removeEventListener?.('fullscreenchange', screenLabel);
      header?.removeEventListener?.('focusin', reveal);
      document.removeEventListener?.('keydown', onKey);
      document.removeEventListener?.('visibilitychange', background);
      for (const name of gestures) document.removeEventListener?.(name, interrupt, true);
      window.removeEventListener('reader:localechange', screenLabel);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('scroll', onScroll);
    };
  }
  window.ReaderPosition = Object.freeze({measure, restore, follow, takeReturn});
})();

(function() {
  'use strict';
  let generation = 0, renderedLimit = 20, savedRow = null;
  let searchAccount = null;
  const historyEntries = new Map();
  const historyLimit = 32;
  let returning = null, searchEntry = null;
  const searchIds = {favorites: 'libraryFavoriteSearch', authors: 'libraryAuthorSearch'};
  const user = () => window.WebNovelsAuth?.getActor()?.userId || null;
  const missing = error => error?.status === 404 || /^(?:NOT_FOUND|PUBLIC_WORK_NOT_FOUND|PUBLIC_EPISODE_NOT_FOUND|WORK_NOT_FOUND|EPISODE_NOT_FOUND)$/.test(error?.code || error?.message || '');
  const node = (tag, text, className) => { const el=document.createElement(tag); if(text!=null)el.textContent=text;if(className)el.className=className;return el; };
  const t = (source, params = {}) => window.ReaderI18n?.t(source, params) ?? source.replace(/\{(\w+)\}/g, (_, key) => params[key] ?? '');
  function localized(el, label, attribute) {
    if (!el) return el;
    const render = typeof label === 'function' ? label : () => t(label);
    if (window.ReaderFeatureCopy) window.ReaderFeatureCopy.bind(el, render, attribute);
    else if (attribute) el.setAttribute(attribute, render());
    else el.textContent = render();
    return el;
  }
  function title(el, work) {
    const copy = () => window.ReaderI18n?.work(work) || work;
    localized(el, () => copy().title);
    localized(el, () => copy().titleLanguage || work.originalLanguage || 'ko', 'lang');
    return el;
  }
  const fallbackCover = '/images/cover-placeholder.png';
  function setCover(image, work) {
    const src = window.getWorkCover?.(work) || fallbackCover;
    image.onerror = src === fallbackCover ? null : () => {
      image.onerror = null;
      image.src = fallbackCover;
    };
    image.src = src;
  }
  const readingPath = '/api/v2/entitlements/reading';
  const lastRead = item => Date.parse(item?.last_read_at) || 0;
  let removing = null;
  function historyRow(button, work, item, container, valid) {
    if (!item.version) return button;
    const group = node('div', null, 'library-entry');
    const remove = localized(node('button', null, 'library-remove'), 'static.removeReading');
    const name = () => window.ReaderI18n?.work(work)?.title || work.title;
    localized(remove, () => t('static.removeReadingLabel', {title:name()}), 'aria-label');
    remove.type = 'button';
    remove.onclick = async () => {
      if (removing || !valid() || (window.currentActiveView && window.currentActiveView !== 'view-mypage')) return;
      if (!window.confirm(t('static.removeReadingConfirm', {title:name()})) || !valid()) return;
      const key = removing = {};
      const account = user();
      const tab = container.id === 'libraryReadList' ? 'read' : 'continue';
      const index = Array.from(container.children).indexOf(group);
      remove.disabled = true;
      let messageKey = 'static.readingRemoved';
      try {
        const result = await window.WebNovelsAuth.api(readingPath, {
          method:'POST', body:JSON.stringify({workId:String(work.id), version:item.version})
        });
        if (!result?.removed) throw Error('HISTORY_UNCONFIRMED');
      } catch (error) {
        messageKey = error?.code === 'HISTORY_CHANGED' ? 'static.readingChanged' : 'static.readingFailed';
      } finally {
        if (removing === key) removing = null;
        remove.disabled = false;
      }
      if (account !== user()) return;
      // Even a lost response may follow a committed removal. Re-read both sources.
      window.ReaderHub.reset?.();
      if (window.currentActiveView && window.currentActiveView !== 'view-mypage') return;
      const restoreFocus = valid() && (!document.activeElement || document.activeElement === remove
        || document.activeElement === document.body);
      const focusTicket = generation + 1;
      void window.ReaderNotifications?.load?.().catch(() => {});
      await render(renderedLimit, false);
      if (account !== user() || generation !== focusTicket ||
          (window.currentActiveView && window.currentActiveView !== 'view-mypage')) return;
      const status = document.getElementById('libraryLoadStatus');
      localized(status, messageKey);
      window.showToast?.(t(messageKey));
      if (restoreFocus && !container.closest?.('[hidden]')) {
        const next = container.children[index] || container.children[index - 1];
        const target = next?.querySelector?.('.library-row') || document.getElementById('library-tab-' + tab);
        target?.focus();
      }
    };
    group.append(button, remove);
    return group;
  }
  function workRow(work, item, {cover = work, label = 'static.readEpisode', fresh = false} = {}) {
    const button = node('button', null, 'library-row');
    button.type = 'button';
    const image = node('img', null, 'library-cover');
    image.alt = '';
    image.width = 44;
    image.height = 66;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    setCover(image, cover);
    const info = node('span', null, 'library-row-info');
    const heading = title(node('strong'), work);
    if (fresh || item?.finished) {
      const line = node('span', null, 'library-heading');
      line.append(heading, localized(node('span', null, fresh ? 'library-new' : 'library-finished'),
        fresh ? 'static.libraryNew' : 'static.libraryFinished'));
      info.append(line);
    } else info.append(heading);
    if (item && Number.isSafeInteger(Number(item.episodeNumber)) && Number(item.episodeNumber) > 0
        && item.progress != null && Number.isFinite(Number(item.progress))) {
      const progress = Math.max(0, Math.min(100, Math.round(Number(item.progress))));
      const meter = node('progress', null, 'library-reading-progress');
      meter.max = 100;
      meter.value = progress;
      // The visible localized label already announces the episode and percentage.
      meter.setAttribute('aria-hidden', 'true');
      info.append(localized(node('span'), () => t(label, {number:item.episodeNumber, progress})), meter);
    }
    button.append(image, info);
    return button;
  }
  async function resolve(item) {
    if (!Number.isSafeInteger(Number(item?.episodeNumber)) || Number(item.episodeNumber) < 1) return null;
    if (window.ReaderCatalog?.active()) {
      try { const result=await window.ReaderCatalog.reading(item.workId,item.episodeNumber);
        return result?.work && result?.episode ? {item, work:result.work, episode:result.episode, atEnd:result.next === null} : null;
      } catch(error) {if(missing(error))return null;throw error;}
    }
    const work=getPublishedWorks().find(value=>String(value.id)===String(item.workId));
    const episode=work?.episodes?.find(value=>Number(value.episodeNumber)===Number(item.episodeNumber));
    return episode ? {item, work, episode, atEnd:!work.episodes.some(e => Number(e.episodeNumber) > Number(item.episodeNumber))} : null;
  }
  async function visibleWork(id) {
    try {
      return window.ReaderCatalog?.active() ? await window.ReaderCatalog.work(id)
        : getPublishedWorks().find(work => String(work.id) === id) || null;
    } catch (error) {
      if (error?.status === 403 || missing(error)) return null;
      throw error;
    }
  }
  async function latest(history, valid = () => true) {
    for(const item of history) {const result=await resolve(item);if(!valid())return null;if(result)return result;}
    return null;
  }
  function message(container,text,retry) {
    if(!container)return;
    const status=localized(node('p'),text);status.setAttribute('role','status');container.replaceChildren(status);
    if(retry){const button=localized(node('button',null,'btn btn-outline'),'다시 시도');button.type='button';button.onclick=retry;container.append(button);}
  }
  const normalizeSearch = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
  function searchInput(tab) {
    return document.getElementById(searchIds[tab]);
  }
  function bindSearch(input, handler) {
    if (!input) return;
    const clear = document.getElementById(input.id.replace(/Search$/, 'Clear'));
    const update = () => {
      if (clear) clear.hidden = !handler || !input.value;
    };
    update();
    input.oninput = handler ? () => { returning = null; update(); handler(); } : null;
    if (clear) clear.onclick = handler ? () => {
      returning = null;
      input.value = '';
      update();
      input.focus();
      handler();
    } : null;
    const field = input.closest('[data-library-search]');
    if (field) field.hidden = !handler;
  }
  function prepareSearch(account, target) {
    if (searchAccount && account !== searchAccount) {
      historyEntries.clear();
      returning = null;
      searchEntry = null;
    }
    for (const tab of Object.keys(searchIds)) {
      const input = searchInput(tab);
      if (!input) continue;
      if (account !== searchAccount || (target?.tab === tab && document.activeElement !== input)) input.value = '';
      if (!account || account !== searchAccount) bindSearch(input, null);
    }
    searchAccount = account;
  }
  const entryPath = () => (window.location?.pathname || '') + (window.location?.search || '') + (window.location?.hash || '');
  function isReturnEntry(token, workId) {
    const entry = historyEntries.get(token);
    const actor = window.WebNovelsAuth?.getActor();
    return Boolean(entry && actor?.reader && entry.account === actor.userId && entry.workId === String(workId));
  }
  function activeEntry() {
    const entry = historyEntries.get(window.history?.state?.libraryEntry);
    return entry && entry.path === entryPath() && isReturnEntry(entry.token, entry.workId) ? entry : null;
  }
  function restoreHistoryEntry() {
    const entry = activeEntry();
    returning = entry ? {entry, ready: false} : null;
    return Boolean(entry);
  }
  function rememberFavorite(row, workId, limit, pages) {
    if (window.currentActiveView !== 'view-mypage' || !/^\/library\/favorites\/?$/.test(window.location?.pathname || '')
        || !window.WebNovelsAuth?.getActor()?.reader || !window.history?.replaceState || !window.crypto?.randomUUID) return null;
    const previous = activeEntry();
    const token = window.crypto.randomUUID();
    try { window.history.replaceState({...window.history.state, libraryEntry: token}, ''); }
    catch { return null; }
    if (previous) historyEntries.delete(previous.token);
    searchEntry = {
      token, account: user(), path: entryPath(), workId: String(workId), limit, pages,
      favoriteQuery: searchInput('favorites')?.value || '', authorQuery: searchInput('authors')?.value || '',
      rowTop: row.getBoundingClientRect?.().top, scrollY: window.scrollY || 0
    };
    historyEntries.set(token, searchEntry);
    if (historyEntries.size > historyLimit) historyEntries.delete(historyEntries.keys().next().value);
    return token;
  }
  function restorePosition(selectedTab) {
    const state = returning;
    if (!state) return;
    if (activeEntry() !== state.entry || (selectedTab && selectedTab !== 'favorites') || window.currentActiveView !== 'view-mypage') {
      returning = null;
      return;
    }
    const panel = document.getElementById('libraryTab-favorites');
    if (!state.ready || state.scheduled || !panel?.classList.contains('active')) return;
    const place = () => {
      if (returning !== state || !state.valid() || activeEntry() !== state.entry || !panel.classList.contains('active')) return;
      returning = null;
      const {entry, row, container} = state;
      let focus = row;
      if (!focus) {
        const input = searchInput('favorites');
        focus = input && !input.closest('[data-library-search]')?.hidden ? input : container;
        if (focus === container) focus.tabIndex = -1;
      }
      focus.focus({preventScroll: true});
      const rowTop = row?.getBoundingClientRect?.().top;
      const top = Number.isFinite(rowTop) && Number.isFinite(entry.rowTop)
        ? (window.scrollY || 0) + rowTop - entry.rowTop : entry.scrollY;
      window.scrollTo?.({top: Math.max(0, top), behavior: 'instant'});
    };
    state.scheduled = true;
    if (window.requestAnimationFrame) window.requestAnimationFrame(place);
    else place();
  }
  function savedTarget() {
    if (window.currentActiveView !== 'view-mypage') return null;
    const tab = /^\/library\/(favorites|authors)\/?$/.exec(window.location?.pathname || '')?.[1];
    if (!tab) return null;
    const params = new URLSearchParams(window.location.search);
    const ids = params.getAll(tab === 'favorites' ? 'work' : 'author');
    return ids.length === 1 && /^[1-9]\d{0,18}$/.test(ids[0]) ? {tab, id: ids[0]} : null;
  }

  // Either the tab or its member data may arrive first.
  function revealSavedRow(selectedTab) {
    restorePosition(selectedTab);
    if (selectedTab==='authors') window.ReaderNavigator?.showFollowing?.();
    if (selectedTab === 'continue' && window.location?.search === '?filter=updates') {
      const inbox = document.getElementById('readerNotificationsPanel');
      if (inbox && !inbox.hidden) {
        inbox.focus?.({preventScroll:true});
        inbox.scrollIntoView?.({block:'start'});
      }
    }
    if (!savedRow) return;
    const {row, tab, id, account} = savedRow;
    const target = savedTarget();
    if (target?.tab !== tab || target.id !== id || user() !== account || (selectedTab && selectedTab !== tab)) {
      row.classList.remove('library-saved-target');
      savedRow = null;
      return;
    }
    if (savedRow.focused || !document.getElementById('libraryTab-' + tab)?.classList.contains('active')) return;
    savedRow.focused = true;
    row.focus({preventScroll: true});
    row.scrollIntoView({block: 'center', behavior: 'instant'});
  }

  function authorList(container, subscriptions, valid, markSaved) {
    const input = searchInput('authors');
    const badges = window.ReaderNavigator?.followingBadges?.(valid,subscriptions.length);
    if (!subscriptions.length && input) input.value = '';
    function draw(initial) {
      if (!valid()) return;
      const query = normalizeSearch(input?.value);
      if (savedRow?.tab === 'authors') savedRow = null;
      container.replaceChildren();
      for (const author of subscriptions) {
        if (query && !normalizeSearch(author.name).includes(query)) continue;
        const expandedList = window.ReaderNavigator?.enabled() && /^[1-9]\d{0,18}$/.test(author.authorId);
        const row = expandedList ? window.ReaderNavigator.author(container,author,valid,badges)
          : node('p',author.name,'library-author-card');
        if (!expandedList) container.append(row);
        if (!query) markSaved(row, 'authors', author.authorId, initial);
      }
      if (!container.children.length) message(container, query ? 'static.noAuthorMatches' : '구독 중인 작가가 없습니다.');
    }
    draw(true);
    bindSearch(input, subscriptions.length ? () => draw(false) : null);
  }

  // Paged favorite search returns titles only. Resolve just the covers approaching
  // the viewport, through the same public catalog as the rest of this account's list.
  let coverObserver;
  function stopWatchingCovers() {
    coverObserver?.disconnect();
    coverObserver = null;
  }
  function watchCovers(pending, worksById, current) {
    stopWatchingCovers();
    if (!pending.size || !window.IntersectionObserver) return;
    coverObserver = new IntersectionObserver(async (entries, observer) => {
      const visible = entries.filter(entry => entry.isIntersecting && pending.has(entry.target));
      for (let i = 0; i < visible.length && observer === coverObserver && current(); i += 4) {
        await Promise.all(visible.slice(i, i + 4).map(async ({target}) => {
          if (!pending.has(target)) return;
          observer.unobserve(target);
          const id = pending.get(target);
          pending.delete(target);
          const work = await visibleWork(id).catch(() => null);
          if (!work || observer !== coverObserver || !current()) return;
          worksById.set(id, work);
          setCover(target, work);
        }));
      }
    }, {rootMargin: '120px'});
    for (const image of pending.keys()) coverObserver.observe(image);
  }
  function favoriteList(container, ids, {limit, valid, markSaved, more, restore, worksById, latestById, updates, order}) {
    const initialWorks = ids.slice(0, limit).map(id => worksById.get(id)).filter(Boolean);
    const input = searchInput('favorites');
    if (!ids.length && input && !restore?.entry.favoriteQuery) input.value = '';
    const members = new Set(ids);
    const locale = window.ReaderI18n?.locale?.() || 'en';
    let revision = 0, drawRevision = 0, timer;
    function draw(works, query, initial, pages = 1) {
      const drawing = ++drawRevision;
      const current = () => valid() && drawing === drawRevision && normalizeSearch(input?.value) === query;
      const pending = new Map();
      let returnRow = null;
      if (savedRow?.tab === 'favorites') savedRow = null;
      container.replaceChildren();
      const rows = query ? [...works].sort((a,b) => order(String(a.id),String(b.id))) : works;
      for (const work of rows) {
        const id = String(work.id);
        const cached = worksById.get(id);
        const button = workRow(work, latestById.get(id), {cover:cached, fresh:updates.has(id)});
        if (!cached && window.ReaderCatalog?.active()) pending.set(button.children[0], id);
        button.onclick = () => {
          if (!current() || (window.currentActiveView && window.currentActiveView !== 'view-mypage')) return;
          const token = rememberFavorite(button, work.id, limit, pages);
          if (token && window.openLibraryWorkDetail) return window.openLibraryWorkDetail(work.id, token);
          return window.openWorkDetailDirect(work.id);
        };
        container.append(button);
        if (restore && String(work.id) === restore.entry.workId) returnRow = button;
        if (!query) markSaved(button, 'favorites', work.id, initial);
      }
      watchCovers(pending, worksById, current);
      if (!container.children.length) message(container, query ? 'static.noFavoriteMatches' : '등록된 공개 관심 작품이 없습니다.');
      container.setAttribute('aria-busy', 'false');
      if (restore && returning === restore) {
        Object.assign(restore, {ready: true, row: returnRow, container, valid});
        restorePosition();
      }
    }
    function search(initial = false) {
      if (!valid()) return;
      const version = ++revision;
      stopWatchingCovers();
      if (timer) clearTimeout(timer);
      const entered = input?.value?.trim() || '';
      const query = normalizeSearch(entered);
      if (!query) {
        draw(initialWorks, '', initial);
        more(container, ids.length > limit);
        return;
      }
      const current = () => valid() && revision === version && normalizeSearch(input.value) === query;
      if (ids.length <= limit || !window.ReaderCatalog?.active()) {
        const works = ids.length <= limit ? initialWorks : getPublishedWorks().filter(work => members.has(String(work.id)));
        draw(works.filter(work => [work.title, window.ReaderI18n?.work(work)?.title]
          .some(name => normalizeSearch(name).includes(query))), query, false);
        return;
      }

      const results = new Map();
      let pages = 0;
      async function page(offset) {
        if (!current()) return;
        container.setAttribute('aria-busy', 'true');
        try {
          const result = await window.ReaderHub.searchFavorites(entered, locale, offset);
          if (!current()) return;
          for (const work of result.works) {
            if (members.has(String(work.id))) results.set(String(work.id), work);
          }
          pages++;
          const hasMore = result.hasMore && result.works.length > 0;
          if (restore && returning === restore && pages < restore.entry.pages && hasMore) return page(offset + result.works.length);
          draw(results.values(), query, false, pages);
          if (hasMore) {
            const button = localized(node('button', null, 'btn btn-outline library-more'), '서재 더 보기');
            button.type = 'button';
            button.onclick = () => {
              if (button.disabled || !current()) return;
              button.disabled = true;
              return page(offset + result.works.length);
            };
            container.append(button);
          }
        } catch {
          if (!current()) return;
          message(container, '관심 작품 목록을 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해주세요.', () => page(offset));
          container.setAttribute('aria-busy', 'false');
        }
      }
      if (savedRow?.tab === 'favorites') savedRow = null;
      message(container, '서재를 불러오는 중입니다.');
      container.setAttribute('aria-busy', 'true');
      timer = setTimeout(() => { void page(0); }, 200);
    }
    bindSearch(input, ids.length || input?.value ? () => search() : null);
    search(true);
  }

  async function render(limit=20, focusTarget=true) {
    const entry = activeEntry();
    const resume = returning && entry === returning.entry && window.currentActiveView === 'view-mypage';
    // A repeated render supersedes pending data and layout callbacks for this entry.
    const restore = resume ? {entry, ready: false} : null;
    returning = restore;
    if (restore) limit = entry.limit;
    renderedLimit = limit;
    stopWatchingCovers();
    const ticket=++generation, account=user();
    const valid=()=>ticket===generation&&account===user()&&(!restore || (window.currentActiveView === 'view-mypage' && (returning !== restore || entry === activeEntry())));
    const target = savedTarget();
    savedRow = null;
    prepareSearch(window.WebNovelsAuth?.getActor()?.reader ? account : null, focusTarget && !restore ? target : null);
    if (window.currentActiveView === 'view-mypage' && (restore || (searchEntry && searchEntry !== entry))) {
      const favorite = searchInput('favorites'), author = searchInput('authors');
      if (favorite) favorite.value = restore?.entry.favoriteQuery || '';
      if (author) author.value = restore?.entry.authorQuery || '';
      searchEntry = restore?.entry || null;
    }
    function markSaved(row, tab, id, initial) {
      if (restore || target?.tab !== tab || target.id !== String(id)) return;
      row.classList.add('library-saved-target');
      if (tab === 'authors' && row.tagName !== 'BUTTON') row.tabIndex = -1;
      savedRow = {row, tab, id: target.id, account, focused: !focusTarget || !initial};
      revealSavedRow();
    }
    window.ReaderCollection?.library(valid);
    const read = document.getElementById('libraryReadList');
    const recent=document.getElementById('libraryContinueList'), favorites=document.getElementById('libraryFavoritesList');
    const authors=document.getElementById('libraryCreatorsList')||document.getElementById('libraryAuthorsList');
    const retry=()=>render(limit);
    const notice=text=>localized(document.getElementById('libraryLoadStatus'),text);
    const count=(ids,value)=>{for(const id of ids)localized(document.getElementById(id),() => typeof value==='number'?value.toLocaleString(window.ReaderI18n?.locale()||'ko'):String(value));};
    const groups=[['statReadingCount'],['statFavoriteCount'],['statAuthorCount','statCreatorCount']];
    const more=(container,available)=>{
      if(!container||!available)return;
      const button=localized(node('button',null,'btn btn-outline library-more'),'서재 더 보기');button.type='button';
      button.onclick=()=>{if(valid())return render(limit+20,false);};container.append(button);
    };
    for(const ids of groups)count(ids,'—');
    if(!account||!window.WebNovelsAuth?.getActor()?.reader){
      for(const el of [recent,read,favorites,authors]){message(el,'독자 로그인 후 이용해주세요.');el?.setAttribute('aria-busy','false');}
      notice('독자 로그인 후 서재를 이용할 수 있습니다.');return;
    }
    for(const el of [recent,read,favorites,authors]){message(el,'서재를 불러오는 중입니다.');el?.setAttribute('aria-busy','true');}
    notice('서재를 불러오는 중입니다.');
    try {
      const enabled = window.WEBNOVELS_CONFIG?.episodeEntitlementsEnabled === true;
      const [activity, state] = await Promise.all([
        window.ReaderHub.activity(true),
        enabled ? window.WebNovelsAuth.api(readingPath).catch(() => null) : null
      ]);
      if (!valid()) return;
      const full = Array.isArray(state?.history) && Array.isArray(state.updates);
      const records = full ? state.history : activity.readingHistory || [];
      const updates = new Set(full ? state.updates.map(String) : []);
      const latestById = new Map(), worksById = new Map();
      for (const item of [...records].sort((a,b) => lastRead(b) - lastRead(a))) {
        const id = String(item.workId);
        if (!latestById.has(id)) latestById.set(id, item);
      }
      const history = [...latestById.values()];
      const order = (a,b) => lastRead(latestById.get(b)) - lastRead(latestById.get(a));
      const ids=[...new Set((activity.favorites||[]).map(String))].sort(order);
      if (target?.tab === 'favorites') {
        const index = ids.indexOf(target.id);
        if (index > 0) ids.unshift(...ids.splice(index, 1));
      }
      if(authors){
        authorList(authors,activity.subscriptions||[],valid,markSaved);
        authors.setAttribute('aria-busy','false');
      }
      count(groups[2],(activity.subscriptions||[]).length);
      let failed=false;
      try {
        const entries=[];
        for(let offset=0;offset<Math.min(history.length,limit);offset+=4){
          entries.push(...await Promise.all(history.slice(offset,Math.min(offset+4,limit)).map(async item=>{
            try{return await resolve(item);}catch(error){if(error?.status===403)return null;throw error;}
          })));if(!valid())return;
        }
        for (const entry of entries) if (entry) worksById.set(String(entry.work.id), entry.work);
        // Finished at the latest public episode stays in Read. A newly
        // published neighbour makes the work resumable on the next visit.
        const caughtUp = entry => entry?.atEnd && Number(entry.item.progress) >= 100
          && !updates.has(String(entry.work.id));
        if(recent){
          recent.replaceChildren();
          for(const entry of entries.filter(entry => entry && !caughtUp(entry))){
            const {work,item} = entry;
            const button = workRow(work, item, {label:'{number}화 · 현재 회차 {progress}% · 이어보기', fresh:updates.has(String(work.id))});
            button.onclick=()=>{if(valid())window.openReaderDirect(work.id,item.episodeNumber);};
            recent.append(historyRow(button, work, item, recent, valid));
          }
          if(!recent.children.length)message(recent,history.length?'이어볼 수 있는 공개 회차가 없습니다.':'아직 읽은 작품이 없습니다. 작품 탐색에서 읽기를 시작해 보세요.');
          more(recent,history.length>limit);
        }
        if (read) {
          read.replaceChildren();
          // Older servers return individual episodes. The shelf groups all eligible
          // episodes before selecting the latest position, including partial rereads.
          const readIds = new Set(records.filter(item => item.hasRead || Number(item.progress) >= 90)
            .map(item => String(item.workId)));
          const readWorks = history.filter(item => readIds.has(String(item.workId)));
          const page = readWorks.slice(0, limit);
          // A reader may have started many more works since the last finished
          // episode. Resolve only the missing titles, never the paid text.
          const uniquePage = new Set(history.slice(0, limit).map(item => String(item.workId)));
          const older = page.map(item => String(item.workId)).filter(id => !uniquePage.has(id));
          for (let i = 0; i < older.length; i += 4) {
            await Promise.all(older.slice(i, i+4).map(async id => {
              const work = await visibleWork(id);
              if (work) worksById.set(id, work);
            }));
            if (!valid()) return;
          }
          for (const item of page) {
            const work = worksById.get(String(item.workId));
            if (!work) continue;
            const row = workRow(work, item, {fresh:updates.has(String(work.id))});
            row.onclick = () => { if (valid()) window.openReaderDirect(work.id, item.episodeNumber); };
            read.append(historyRow(row, work, item, read, valid));
          }
          if (!read.children.length) message(read, readWorks.length ? '이어볼 수 있는 공개 회차가 없습니다.' : 'static.readEmpty');
          more(read, readWorks.length > limit);
        }
        count(groups[0],history.length - entries.filter(caughtUp).length);
      } catch(error) {
        if(!valid())return;failed=true;
        message(read,'서재를 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해주세요.',retry);
        message(recent,'이어보기 목록을 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해주세요.',retry);
      } finally {if(valid())for(const el of [recent,read])el?.setAttribute('aria-busy','false');}
      if(!valid())return;
      try {
        const missingWorks = ids.slice(0, limit).filter(id => !worksById.has(id));
        for (let offset = 0; offset < missingWorks.length; offset += 4) {
          const batch = await Promise.all(missingWorks.slice(offset, offset + 4).map(visibleWork));
          if (!valid()) return;
          for (const work of batch) if (work) worksById.set(String(work.id), work);
        }
        if (favorites) favoriteList(favorites, ids, {limit, valid, markSaved, more, restore, worksById, latestById, updates, order});
        count(groups[1],ids.length);
      } catch(error) {
        if(!valid())return;failed=true;bindSearch(searchInput('favorites'),null);
        message(favorites,'관심 작품 목록을 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해주세요.',retry);
        favorites?.setAttribute('aria-busy','false');
      }
      if (enabled && !full && valid()) {
        for (const list of [recent, read]) {
          const warning = node('div', null, 'library-retry');
          message(warning, 'static.readingLimited', retry);
          list?.append(warning);
        }
      }
      if(valid())notice(failed?'일부 서재 목록을 불러오지 못했습니다. 각 목록에서 다시 시도해 주세요.':'서재를 표시했습니다.');
    } catch(error) {
      if(valid()){
        for (const tab of Object.keys(searchIds)) bindSearch(searchInput(tab),null);
        for(const el of [recent,read,favorites,authors]){message(el,'서재를 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해주세요.',retry);el?.setAttribute('aria-busy','false');}
        notice('서재를 불러오지 못했습니다. 다시 시도할 수 있습니다.');
      }
    }
  }
  function reset(){
    generation++;renderedLimit=20;savedRow=null;removing=null;
    window.ReaderNavigator?.resetAuthors?.();
    stopWatchingCovers();
    historyEntries.clear(); returning=null; searchEntry=null;
    prepareSearch(null, null);
    const tools = document.getElementById('libraryPurchases');
    if (tools) { tools.ontoggle = null; tools.open = false; tools.hidden = true; }
    for (const id of ['readerCollection','libraryManager']) {
      const section=document.getElementById(id);
      if(section){section.replaceChildren();section.hidden=true;}
    }
    document.getElementById('collectionSummary')?.replaceChildren();
    window.ReaderCollection?.clearLabels();
    for(const id of ['libraryContinueList','libraryReadList','libraryFavoritesList','libraryCreatorsList','libraryAuthorsList']){
      const el=document.getElementById(id);el?.replaceChildren();el?.setAttribute('aria-busy','false');
    }
    for(const id of ['statReadingCount','statFavoriteCount','statAuthorCount','statCreatorCount'])localized(document.getElementById(id),'—');
    localized(document.getElementById('libraryLoadStatus'),'');
  }
  window.addEventListener?.('reader:localechange', () => {
    if (window.currentActiveView === 'view-mypage' && (window.ReaderCatalog?.active() || window.ReaderHub?.active?.())) void render(renderedLimit, false);
  });
  window.ReaderLibrary=Object.freeze({resolve,latest,render,reset,savedTarget,revealSavedRow,restoreHistoryEntry,isReturnEntry});
})();
