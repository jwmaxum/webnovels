(function () {
  'use strict';
  const copy = key => window.GlobalUI?.literal?.(key) ?? key;
  let session = null;
  function stop() {
    const prior = session;
    session = null;
    prior?.dispose();
  }
  function start() {
    const auth = window.WebNovelsAuth, actor = auth?.getActor();
    const menu = document.getElementById('creatorReviewMenu');
    if (!menu || window.WEBNOVELS_CONFIG?.publicationChangeReviewEnabled !== true ||
        !actor?.userId || actor.author?.status !== 'APPROVED' || !window.CreatorDashboard?.active()) {
      stop();
      return;
    }
    if (session?.user === actor.userId) return;
    stop();
    const user = actor.userId;
    const sdk = typeof supabaseClient === 'undefined' ? null : supabaseClient;
    const badge = document.getElementById('creatorReviewBadge');
    const label = document.getElementById('creatorReviewLabel');
    const notice = document.getElementById('creatorReviewAlert');
    const state = {user,dispose,watch:null,jump:false,accept};
    session = state;
    let channel, connected=false, timer, busy=false, queued=false, previous, version=0;
    const valid = () => session===state && auth.getActor()?.userId===user && auth.getActor().author?.status==='APPROVED';
    function paint() {
      label.textContent = copy('검토 알림');
      const count = previous?.unread;
      badge.hidden = !count;
      badge.textContent = count ? String(count) : '';
      menu.setAttribute('aria-label',label.textContent+(count?' · '+copy('읽지 않음')+' '+count:''));
    }
    function accept(data, fromList=false) {
      if (!valid() || !Number.isSafeInteger(data?.unread)) return;
      const prior = previous;
      previous = data;
      state.count = data.unread;
      version++;
      paint();
      const latest = data.latest;
      if (prior && latest?.id && latest.id!==prior.latest?.id && latest.unread &&
          (!prior.latest?.decidedAt || Date.parse(latest.decidedAt)>=Date.parse(prior.latest.decidedAt)) &&
          ['approved','rejected'].includes(latest.status)) {
        const message = copy(latest.status==='approved'?'승인 완료':'반려됨')+' · '+latest.title;
        notice.textContent = message;
        window.showToast?.(message);
      }
      if (!fromList && prior && (prior.revision!==data.revision || prior.unread!==data.unread ||
          prior.latest?.id!==latest?.id)) state.watch?.();
    }
    function schedule(delay) {
      clearTimeout(timer);
      if (valid() && !document.hidden) timer = setTimeout(sync,delay);
    }
    async function sync() {
      if (!valid() || document.hidden) return;
      if (busy) {queued=true;return;}
      busy = true;
      const seenVersion = version;
      try {
        const data = await auth.api('/api/v2/creator/works/reviews?summary=1');
        if (seenVersion===version) accept(data);
        else queued=true;
      } catch (error) {
        if (valid() && [401,403].includes(error?.status)) stop();
      } finally {
        busy = false;
        schedule(queued?250:connected?120000:30000);
        queued = false;
      }
    }
    function resume() { schedule(0); }
    function dispose() {
      state.cleanup?.();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('online',resume);
      window.removeEventListener('reader:localechange',paint);
      if (channel) void Promise.resolve(sdk.removeChannel?.(channel)).catch(()=>{});
      menu.hidden = true;
      menu.onclick = null;
      menu.removeAttribute('aria-label');
      badge.textContent = notice.textContent = '';
    }
    paint();
    menu.hidden = false;
    menu.onclick = () => {
      if (!valid()) return;
      state.jump = true;
      window.switchCreatorTab('home');
    };
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('online',resume);
    window.addEventListener('reader:localechange',paint);
    // The channel carries an opaque invalidation only. Fetch the decision through the authenticated API.
    if (sdk?.channel) try {
      channel = sdk.channel('author-reviews-'+crypto.randomUUID());
      for (const event of ['INSERT','UPDATE']) {
        channel.on('postgres_changes',{event,schema:'public',table:'author_review_signals',filter:'owner_id=eq.'+user},
          payload=>{if (valid() && payload.new?.owner_id===user) schedule(150);});
      }
      channel.subscribe(status=>{
        if (!valid()) return;
        connected = status==='SUBSCRIBED';
        schedule(connected?0:1000);
      });
    } catch { connected=false; }
    void sync();
  }
  function attach(watch,cleanup) {
    if (!session) return null;
    const state=session, jump=state.jump;
    state.jump=false;
    state.cleanup?.();state.cleanup=cleanup;state.watch=watch;
    return {jump,unread:state.count,accept:data=>state.accept(data,true)};
  }
  function leavePanel() {
    if(!session)return;
    session.cleanup?.();session.cleanup=null;session.watch=null;
  }
  window.CreatorReviewLive={start,stop,attach,leavePanel};
})();
