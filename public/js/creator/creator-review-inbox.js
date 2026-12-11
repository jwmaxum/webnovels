(function () {
  'use strict';
  const labels = {pending:'승인 대기', approved:'승인 완료', rejected:'반려됨', resubmitted:'재요청 중',
    all:'전체', unread:'읽지 않음', resolved:'자동 처리'};
  const kinds = {work:'작품 정보·삭제', publication:'회차 수정', operation:'공개·연재 상태', distribution:'연재 방식', file:'표지'};
  const copy = source => window.GlobalUI?.literal?.(source) ?? source;
  const pageSize = 8;
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function button(text, click, cls = 'btn btn-outline btn-sm') {
    const b = el('button',text,cls);
    b.type = 'button';
    b.onclick = click;
    return b;
  }
  function original(tag, text) {
    const node = el(tag,text);
    node.setAttribute('translate','no');
    node.dir = 'auto';
    return node;
  }
  function mount(host, valid) {
    if (!host || !valid()) return;
    const auth = window.WebNovelsAuth, owner = auth.getActor().userId;
    let filter = 'all', offset = 0, generation = 0, loading = false, refreshPending = false;
    let search = {q:'',episode:'',days:''};
    const comparisons = [];
    let rendered = 0;
    function clearComparisons(){for(const panel of comparisons.splice(0))panel.close();}
    const current = turn => turn === generation && valid() && auth.getActor()?.userId === owner;
    host.hidden = false;
    const heading = el('h3',copy('검토·알림'));
    heading.id = 'creatorReviewHeading';
    const header = el('div',null,'review-inbox-header');
    const summary = el('span');
    summary.setAttribute('role','status');
    const alert = el('p',null,'review-inbox-error');
    alert.setAttribute('role','alert');
    const refresh = button(copy('새로고침'),()=>load());
    header.append(heading,summary,refresh);
    const content = el('div');
    const form=el('form',null,'review-search');
    function field(title,input){
      const wrapper=el('label',copy(title));
      wrapper.append(input);
      form.append(wrapper);
      return input;
    }
    const q=field('작품명 또는 회차 제목',el('input'));
    q.type='search';q.maxLength=100;q.dir='auto';q.value='';
    const episode=field('회차 번호',el('input'));
    episode.type='text';episode.inputMode='numeric';episode.pattern='[1-9][0-9]{0,8}';episode.maxLength=9;episode.value='';
    const days=field('미처리 기간',el('select'));
    for(const [value,title] of [['','모든 기간'],['0','모든 미처리 건'],['1','1일 이상'],['3','3일 이상'],
      ['7','7일 이상'],['14','14일 이상'],['30','30일 이상']]){
      const option=el('option',copy(title));option.value=value;days.append(option);
    }
    days.value='';
    const submit=button(copy('검색'),null,'btn btn-primary btn-sm');submit.type='submit';
    const reset=button(copy('초기화'),()=>{
      q.value=episode.value=days.value='';
      return load('all',0,[],false,{q:'',episode:'',days:''});
    });
    form.onsubmit=event=>{
      event.preventDefault();
      const criteria={q:q.value.trim(),episode:episode.value.trim(),days:days.value};
      return load(criteria.days!=='' && ['resolved','approved','rejected'].includes(filter)?'all':filter,0,[],false,criteria);
    };
    form.append(submit,reset);
    const changed=button(copy('새 검토 내역 보기'),()=>load(filter,0,[],true));
    changed.hidden=true;
    const live=window.CreatorReviewLive?.attach(()=>{
      if(!current(generation))return;
      if(loading){refreshPending=true;return;}
      if(comparisons.some(p=>p.open()) || content.contains?.(document.activeElement)){
        changed.hidden=false;
        return;
      }
      void load();
    },clearComparisons);
    if(live?.jump && live.unread)filter='unread';
    host.replaceChildren(header,form,alert,changed,content);
    if(live?.jump){heading.tabIndex=-1;heading.focus?.();heading.scrollIntoView?.({block:'nearest'});}

    async function open(item, trigger) {
      const turn = generation;
      if (!current(turn) || trigger.disabled) return;
      trigger.disabled = true;
      alert.textContent = '';
      try {
        const id = item.workId, base = '/creator/works/' + id;
        const query = '?review=' + encodeURIComponent(item.id);
        const edit = item.status === 'rejected' && item.edit;
        if (edit && item.kind === 'publication') {
          // Check the selected draft against a fresh owner read. Never load an old revision over newer edits.
          const data = await auth.api('/api/v2' + base + query);
          if (!current(turn)) return;
          const match = data.changeRequests?.find(c=>c.id===item.id && c.kind==='publication' && c.decision==='REJECT');
          if (!edit.draftId || match?.retry?.fields?.draftId !== edit.draftId ||
            data.work.trashed_at || data.work.moderation_state!=='CLEAR') {
            alert.textContent = copy('요청 상태가 바뀌었습니다. 새로고침해 주세요.');
            return;
          }
          await window.CreatorDraftEditor.openWork(id,edit.draftId);
          const opened = window.CreatorDraftEditor.getFileContext();
          if (opened?.userId===owner && opened.id===edit.draftId && String(opened.workId)===id && item.reason)
            window.showToast?.(copy('반려 사유')+' · '+item.reason);
        } else if (edit && item.kind === 'file') {
          await window.CreatorFiles.open(id,{section:'cover',reviewId:item.id});
        } else {
          window.CreatorWorks.navigate(base + (edit && !edit.fixed ? '/settings' : '/episodes') + query);
        }
      } catch {
        if (current(turn)) alert.textContent = copy('요청을 열지 못했습니다. 다시 시도해 주세요.');
      } finally {
        if (current(turn)) trigger.disabled = false;
      }
    }
    function render(data) {
      const {counts,items,total} = data;
      clearComparisons();
      rendered++;
      if(data.summary)live?.accept(data.summary);
      summary.textContent = copy('검색 결과')+' '+total+' · '+copy(labels.unread)+' '+counts.unread;
      const statuses = el('div',null,'review-counts'), actions = el('div',null,'review-tools');
      const list = el('div',null,'review-notices');
      let selected;
      for (const [key,title] of Object.entries(labels)) {
        if (key==='resolved' && !counts.resolved && filter!==key) continue;
        const card = ['pending','approved','rejected','resubmitted'].includes(key);
        const control = button(copy(title),()=>load(key,0,[],true),card?'review-count':'btn btn-outline btn-sm');
        control.append(el('strong',String(counts[key])));
        control.dataset.status = key;
        if(search.days!==''&&['approved','rejected','resolved'].includes(key))control.disabled=true;
        control.setAttribute('aria-pressed',String(filter===key));
        if (key===filter) selected = control;
        (card ? statuses : actions).append(control);
      }
      const unread = items.filter(i=>i.unread);
      if (unread.length) actions.append(button(copy('이 페이지 읽음 처리'),()=>load(filter,offset,unread,true)));
      for (const item of items) {
        const row = el('article',null,'review-notice');
        row.dataset.status = item.status;
        const info = el('div'), meta = el('div',null,'review-notice-meta');
        meta.append(el('strong',copy(labels[item.status])),el('span',copy(kinds[item.kind])+(item.episodeNumber?' #'+item.episodeNumber:'')));
        const time = el('time',new Date(item.eventAt).toLocaleString(document.documentElement.lang||'en',{dateStyle:'medium',timeStyle:'short'}));
        time.dateTime = item.eventAt;
        meta.append(time);
        if (item.unread) meta.append(el('span',copy(labels.unread),'review-unread'));
        info.append(meta,original('h4',item.title));
        if(item.episodeTitle)info.append(original('p',item.episodeTitle));
        if (item.reason) info.append(original('p',item.reason));
        const tools = el('div',null,'review-tools');
        const edit = item.status==='rejected' && item.edit;
        const label = copy(edit ? (edit.fixed?'검토 요청 열기':'수정 후 재요청') : '검토 이력 보기');
        const go = button(label,()=>open(item,go),edit?'btn btn-primary btn-sm':'btn btn-outline btn-sm');
        go.setAttribute('aria-label',label+' · '+item.title+' · '+copy(kinds[item.kind]));
        tools.append(go);
        if (item.unread) {
          const read = button(copy('읽음 처리'),()=>load(filter,offset,[item],true),'btn btn-ghost btn-sm');
          read.setAttribute('aria-label',copy('읽음 처리')+' · '+item.title+' · '+copy(kinds[item.kind]));
          tools.append(read);
        }
        row.append(info,tools);
        if(item.reviewOf && window.CreatorReviewCompare){
          const shown=rendered;
          comparisons.push(window.CreatorReviewCompare.add(tools,row,item,()=>shown===rendered && current(generation)));
        }
        list.append(row);
      }
      if (!items.length) list.append(el('p',copy('표시할 검토 알림이 없습니다.'),'text-muted'));
      const pager = el('div',null,'review-tools');
      if (total>pageSize) {
        const prev = button(copy('이전'),()=>load(filter,offset-pageSize,[],true));
        const next = button(copy('다음'),()=>load(filter,offset+pageSize,[],true));
        prev.disabled = !offset;
        next.disabled = offset+pageSize>=total;
        const number = el('bdi',(1+offset/pageSize)+' / '+Math.ceil(total/pageSize));
        number.dir = 'ltr';
        pager.append(prev,number,next);
      }
      content.replaceChildren(statuses,actions,list,pager);
      return selected;
    }
    async function load(key=filter, start=offset, seen=[], focus=false, criteria=search) {
      if (!current(generation)) return;
      const turn = ++generation;
      loading=true;
      alert.textContent = '';
      host.setAttribute('aria-busy','true');
      content.inert = true;
      try {
        const options = seen.length ? {method:'POST',body:JSON.stringify({seen:seen.map(({id,status})=>({id,status}))})} : undefined;
        const suffix=Object.entries(criteria).filter(([,v])=>v!=='').map(([k,v])=>'&'+k+'='+encodeURIComponent(v)).join('');
        const data = await auth.api('/api/v2/creator/works/reviews?filter='+key+'&offset='+start+suffix,options);
        if (!current(turn)) return;
        if (start && !data.items.length && start>=data.total) return load(key,Math.max(0,Math.ceil(data.total/pageSize)-1)*pageSize,[],focus,criteria);
        search=criteria;
        changed.hidden=true;
        filter = key;
        offset = start;
        const selected = render(data);
        content.inert = false;
        if (focus) selected?.focus();
      } catch {
        if (current(turn)) alert.textContent = copy(seen.length ? '읽음 상태를 확인하지 못했습니다. 새로고침해 주세요.' : '검토 알림을 불러오지 못했습니다.');
      } finally {
        if (current(turn)) {
          content.inert = false;
          loading=false;
          host.setAttribute('aria-busy','false');
          if(refreshPending){refreshPending=false;void load();}
        }
      }
    }
    return load();
  }
  window.CreatorReviewInbox = {mount};
})();
