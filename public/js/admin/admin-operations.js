// Stage 9 administrator operations. The old console remains dormant until cutover.
(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  // Mark only fixed interface labels. Member and manuscript values use the plain renderer.
  function copyLabel(...args) {
    const element = el(...args);
    element.setAttribute?.('data-global-copy','');
    return element;
  }
  const active = () => window.WEBNOVELS_CONFIG?.adminOperationsEnabled === true || !!actor()?.accountServiceReady;
  const actor = () => window.WebNovelsAuth?.getActor();
  const root = () => document.getElementById('adminOperationsContent');
  const shell = () => document.getElementById('adminOperationsShell');
  const navigation = window.AdminNavigation;
  const sources = [['CONTENT_REVIEW', '콘텐츠 검수', 'CONTENT_REVIEW'],
  ['COMMENT_REPORT', '작품 댓글 신고', 'COMMENT_REPORT'], ['REPORT', '기존 신고', 'COMMENT_REPORT']];
  const rolePermissions = [['OPERATIONS_READ', '운영 현황'], ['ACCOUNTS_READ', '계정 조회'],
  ['CONTENT_METADATA_READ', '작품 조회'], ['CASE_READ', '처리함 조회'], ['CASE_RESOLVE', '신고 처리'],
  ['CONTENT_REVIEW', '콘텐츠 검수'], ['COMMENT_REPORT', '댓글 신고 처리'],
  ['CONTENT_MODERATE', '노출 제한'], ['CURATION_WRITE', '큐레이션'], ['AUDIT_READ', '처리 기록'],
  ['ACCOUNT_MODERATE', '계정 정지·복구']];
  let page = 'dashboard', kind = 'reader', source = 'CONTENT_REVIEW', turn = 0, route = null, sourceExplicit = false, cryptoFinanceLoader = null;
  const own = () => actor()?.admin?.is_active === false ? null : actor()?.admin;
  function ensureAdminCryptoFinance() {
    if (window.AdminCryptoFinance) return Promise.resolve(true);
    if (cryptoFinanceLoader) return cryptoFinanceLoader;
    if (typeof document === 'undefined' || !document.head?.appendChild) return Promise.resolve(false);
    cryptoFinanceLoader = new Promise(resolve => {
      const s = document.createElement('script');
      s.src = '/js/admin/admin-crypto-finance.js?v=20261206c';
      s.async = false;
      s.onload = () => { if (!window.AdminCryptoFinance) cryptoFinanceLoader = null; resolve(!!window.AdminCryptoFinance); };
      s.onerror = () => { cryptoFinanceLoader = null; resolve(false); };
      document.head.appendChild(s);
    });
    return cryptoFinanceLoader;
  }
  const can = permission => own()?.role === 'SUPER_ADMIN' || own()?.permissions?.includes(permission);
  const canDeleteWorks = () => own()?.role === 'ADMIN' || can('WORK_DELETE');
  const canReviewCopyright = () => canDeleteWorks() || can('CONTENT_MODERATE');
  const testToolsEnabled = () => ['pointsTestEnabled','chargingTestEnabled','settlementsTestEnabled']
    .some(flag => window.WEBNOVELS_CONFIG?.[flag] === true);
  const combinedLedger = () => window.WEBNOVELS_CONFIG?.adminCmsV2Enabled === true &&
    window.WEBNOVELS_CONFIG?.liveCommerceEnabled !== true && window.WEBNOVELS_CONFIG?.chargingTestEnabled !== true;
  const canRead = key => key === 'virtual-accounts' ? own()?.role === 'SUPER_ADMIN' && testToolsEnabled() :
    key === 'recovery' ? (window.AdminRecovery?.active() && (can('CASE_READ') || can('CONTENT_REVIEW'))) :
      key === 'curation' ? ((window.AdminDisplay || window.AdminWorkflow?.active()) && can('CURATION_WRITE')) :
        key === 'dashboard' ? (can('OPERATIONS_READ') || can('DASHBOARD')) :
          key === 'beta-operations' ? (can('OPERATIONS_READ') || can('CASE_READ')) :
            key === 'cases' ? (can('CASE_READ') || can('CONTENT_REVIEW') || can('COMMENT_REPORT')) :
              key === 'copyright-reports' ? window.WEBNOVELS_CONFIG?.adminWorkflowEnabled === true && canReviewCopyright() :
              key === 'appeals' ? can('CASE_READ') :
                key === 'accounts' ? (can('ACCOUNTS_READ') || can('USER_MGMT') || can('CREATOR_MGMT')) :
                  key === 'content-pages' ? (can('OPERATIONS_READ') || can('CONTENT_METADATA_READ') || can('CURATION_WRITE')) :
                    key === 'works' ? (can('CONTENT_METADATA_READ') || can('WORK_MGMT') || can('CURATION_WRITE')
                    || window.WEBNOVELS_CONFIG?.adminWorkflowEnabled === true && canDeleteWorks()) :
                    key === 'episodes' ? (can('CONTENT_METADATA_READ') || can('EPISODE_MGMT')) :
                      ['payments', 'refunds', 'reconciliation'].includes(key) ? own()?.role === 'SUPER_ADMIN' :
                        key === 'settlements' ? (can('SETTLEMENTS_READ') || can('AUTHOR_SETTLEMENT')) :
                          key === 'settings' ? own()?.role === 'SUPER_ADMIN' :
                            key === 'roles' ? own()?.role === 'SUPER_ADMIN' :
                              key === 'audit' ? (can('AUDIT_READ') || can('SECURITY_MGMT')) : false;
  const canKind = value => can('ACCOUNTS_READ') || can(value === 'author' ? 'CREATOR_MGMT' : 'USER_MGMT');
  const groups = () => {
    const visible = navigation?.groups((key, tab) => !!own() && !!canRead(key) && (key !== 'accounts' || !!canKind(tab.kind)) &&
      (key !== 'refunds' || !combinedLedger())) || [];
    return visible.map(group => {
      const tabs = group.tabs.map(tab => tab.page === 'cases' ? { ...tab, href: navigation.path({ group: group.key, tab: tab.key, source: availableSources()[0]?.[0] || 'CONTENT_REVIEW' }) } : tab);
      return { ...group, tabs, href: tabs.find(tab => tab.href === group.href)?.href || (group.key === 'inbox' ? tabs[0].href : group.href) };
    });
  };
  const allowed = () => !!own() && !!route?.valid && !!canRead(page) && (page !== 'accounts' || !!canKind(kind)) &&
    (page !== 'cases' || availableSources().some(([key]) => key === source));
  function el(parent, tag, value, cls) {
    const node = document.createElement(tag); if (value != null) node.textContent = String(value);
    if (cls) node.className = cls; parent.append(node); return node;
  }
  function button(parent, label, action, cls = 'btn btn-outline btn-sm') {
    const node = el(parent, 'button', label, cls); node.type = 'button'; node.onclick = action; return node;
  }
  function message(value) { const node = el(root(), 'p', value); node.setAttribute('role', 'status'); return node; }
  function errorText(e) { return e?.code || e?.message || '요청을 처리하지 못했습니다.'; }
  function link(parent, label, href, cls) {
    const node = el(parent, 'a', label, cls); node.href = href;
    node.onclick = event => {
      if (event && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0)) return;
      event?.preventDefault(); return openRoute(href);
    }; return node;
  }
  async function api(action, data) {
    const user = actor()?.userId;
    if (!user || !own()) throw Error('ADMIN_REQUIRED');
    const query = new URLSearchParams({ action });
    if (action === 'cases') query.set('source', data.source);
    if (action === 'accounts') query.set('kind', data.kind);
    const result = await window.WebNovelsAuth.api('/api/v2/admin/operations?' + query,
      ['case-resolve', 'appeal-resolve', 'moderate', 'curate', 'role-update', 'account-moderate'].includes(action) ? { method: 'POST', body: JSON.stringify(data) } : undefined);
    if (actor()?.userId !== user) throw Error('SESSION_CHANGED');
    return result;
  }
  function renderNav() {
    const nav = document.getElementById('adminOperationsNav'); if (!nav) return;
    nav.replaceChildren();
    const visible = groups(), group = visible.find(item => item.key === route?.group), tab = group?.tabs.find(item => item.key === route?.tab);
    for (const item of visible) {
      const node = link(nav, item.label, item.href, 'cms-nav-link');
      if (item.key === route?.group) node.setAttribute('aria-current', 'page');
    }
    const tabs = document.getElementById('adminSectionTabs'); tabs?.replaceChildren();
    if (tabs) for (const item of group?.tabs || []) {
      const node = link(tabs, item.label, item.href); if (item.key === route?.tab) node.setAttribute('aria-current', 'page');
    }
    const crumbs = document.getElementById('adminBreadcrumbs'); crumbs?.replaceChildren();
    if (crumbs) { el(crumbs, 'span', '관리자'); if (group) el(crumbs, 'span', '/ ' + group.label); if (tab) el(crumbs, 'span', '/ ' + tab.label); }
    const heading = document.getElementById('adminWorkspaceHeading'), description = document.getElementById('adminWorkspaceDescription');
    if (heading) heading.textContent = tab?.label || interfaceCopy('관리자 작업 영역');
    const descriptions = {
      home: '현재 운영 현황을 확인하고 필요한 업무로 이동하세요.', content: '작품과 회차를 확인하고, 관리자가 직접 추천 작품을 선정합니다.',
      members: '독자와 작가의 계정 상태 및 지원 이력을 구분해 확인하세요.', finance: '충전 입금을 대조하고 작가의 정산 승인과 송금 기록을 관리합니다.',
      inbox: '신고, 공개본 변경, 원고 복구와 문의를 업무별로 처리하세요. 최초 발행은 작가가 직접 진행합니다.', settings: '서비스 운영 조건과 외부 연결, 운영 권한 및 처리 기록을 관리하세요.'
    };
    if (description) description.textContent = interfaceCopy(descriptions[group?.key] || '주소와 접근 권한을 확인해 주세요.');
    const identity = document.getElementById('adminConsoleIdentity');
    if (identity) identity.textContent = `${own()?.nickname || interfaceCopy('관리자')} · ${interfaceCopy(own()?.role === 'SUPER_ADMIN' ? '최고 관리자' : '업무 관리자')}`;
    const form = document.getElementById('adminGlobalSearch'), input = document.getElementById('adminGlobalSearchInput'), results = document.getElementById('adminGlobalSearchResults');
    if (results) { results.replaceChildren(); results.hidden = true; }
    if (form && input && results) form.onsubmit = async event => {
      event.preventDefault(); results.replaceChildren(); results.hidden = false;
      const rawQuery = input.value.trim().slice(0, 80);
      const query = rawQuery.toLocaleLowerCase('ko-KR');
      if (!query) { copyLabel(results, 'p', '찾을 메뉴나 업무명을 입력해 주세요.'); return; }
      let count = 0;
      for (const section of groups()) for (const item of section.tabs) {
        const translate = window.StudioMenus?.text || (label => label);
        const label = translate(section.label) + ' › ' + translate(item.label);
        if (!(section.label + ' ' + item.label + ' ' + label).toLocaleLowerCase('ko-KR').includes(query)) continue;
        link(results, label, item.href); count++;
      }
      if (window.WEBNOVELS_CONFIG?.adminCmsV2Enabled === true) {
        try {
          const jumpData = await window.WebNovelsAuth.api('/api/v2/admin/cms/jump', { method: 'POST', body: JSON.stringify({ query: rawQuery }) });
          for (const match of jumpData?.matches || []) {
            link(results, `[${match.kind}] ${match.label} (${match.detail})`, match.href); count++;
          }
        } catch { copyLabel(results, 'p', '조회하지 못했습니다. 다시 시도해주세요.'); return; }
      }
      if (!count) copyLabel(results, 'p', '일치하는 메뉴가 없습니다. 회원·작품 검색은 각 업무 화면에서 이용해 주세요.');
    };
  }
  function availableSources() { return sources.filter(([, , perm]) => can(perm) || can('CASE_READ')); }
  function overview() {
    const panel = el(root(), 'section', null, 'admin-overview-grid'); panel.setAttribute('aria-label', '업무 바로가기');
    for (const group of groups()) if (group.key !== 'home') link(panel, group.label, group.href, 'admin-overview-card');
  }
  function dashboardTotals(parent, result) {
    for (const [key, label] of [['works', '작품'], ['readers', '독자'], ['authors', '작가'],
    ['pendingReviews', '대기 검수'], ['pendingReports', '대기 신고'], ['failedSchedules', '예약 실패']])
      el(parent, 'p', `${interfaceCopy(label)}: ${result?.[key] ?? '—'}`);
  }
  let refreshFinance = null;
  function clearFinance() {
    window.clearTimeout?.(watchTimer);
    refreshFinance = null;
    const bar = document.getElementById('financeOverviewBar');
    if (bar) { bar.hidden = true; bar.replaceChildren(); }
  }
  function financeOverview(isCurrent) {
    clearFinance();
    const bar = document.getElementById('financeOverviewBar');
    if (!bar || route?.group !== 'finance' || own()?.role !== 'SUPER_ADMIN') return;
    bar.hidden = false;
    const tools = el(bar, 'div', null, 'finance-tools');
    copyLabel(tools, 'strong', '입금·정산 현황');
    const refresh = copyLabel(tools, 'button', '건수 새로고침', 'btn btn-outline btn-sm');
    refresh.type = 'button';
    const status = el(tools, 'span', '', 'small');
    status.setAttribute('role', 'status');
    const actions = el(bar, 'div', null, 'finance-actions');
    link(actions, '관리 지갑·충전 주문', '/admin/finance?tab=payments');
    const counts = [
      ['deposits', link(actions, '입금 대조 대기', '/admin/finance?tab=reconciliation&status=PENDING_REVIEW')],
      ['payouts', link(actions, '정산 승인 대기', '/admin/finance?tab=payouts&status=PAYOUT_REQUESTED')]
    ].map(([key, card]) => [key, card, el(card, 'strong', '—')]);
    link(actions, '작가 송금·지급 내역', '/admin/finance?tab=payouts');
    let request = 0;
    async function load() {
      const seq = ++request;
      const valid = () => seq === request && refreshFinance === load && isCurrent() && own()?.role === 'SUPER_ADMIN';
      if (!valid()) return;
      status.textContent = interfaceCopy('건수 조회 중…');
      for (const [, card, count] of counts) { card.className = ''; count.textContent = '—'; }
      try {
        const { queues } = await window.WebNovelsAuth.api('/api/v2/admin/cms/work-queues');
        if (!valid()) return;
        if (counts.some(([k]) => !Number.isSafeInteger(queues?.[k]) || queues[k] < 0)) throw Error('INVALID_QUEUE_COUNT');
        for (const [key, card, count] of counts) {
          count.textContent = queues[key].toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR') + '건';
          card.className = queues[key] ? 'needs-action' : '';
        }
        status.textContent = new Date().toLocaleTimeString('ko-KR') + interfaceCopy(' 조회');
      } catch {
        if (valid()) status.textContent = interfaceCopy('건수를 확인할 수 없습니다. 각 목록에서 확인하거나 다시 조회하세요.');
      }
    }
    refresh.onclick = refreshFinance = load;
    void load();
  }
  let watchTimer;
  function watchOverview(host,workers,data,locale){
    const n=v=>Number.isFinite(v)?v.toLocaleString(locale,{maximumFractionDigits:3}):'—';
    const date=ms=>new Date(ms).toLocaleString(locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
    const grid=el(host,'div',null,'watch-grid');
    const live=workers.filter(w=>!w.paused);
    const blocked=live.filter(w=>w.delayed);
    const chains=el(grid,'div',null,'watch-metric'+(blocked.length?' watch-problem':''));
    copyLabel(chains,'strong','신규 충전 가능 네트워크');
    el(chains,'div',n(live.length-blocked.length)+' / '+n(live.length));
    if(blocked.length)el(chains,'small',interfaceCopy('신규 주문 중지')+' · '+blocked.map(w=>w.network).join(', '));
    if(!data||!Number.isFinite(data.at)||Date.now()-data.at>900000||data.at>Date.now()+60000)return;
    const measured=data.measured;
    const fresh=Number.isFinite(measured)&&Date.now()-measured<90*60000&&measured<=Date.now()+60000;
    const sameDay=fresh&&new Date(measured).toISOString().slice(0,10)===new Date().toISOString().slice(0,10);
    const count=sameDay&&Number.isSafeInteger(data.daily)?data.daily:null;
    const quota=el(grid,'div',null,'watch-metric'+(count==null||count>=80000?' watch-problem':''));
    const label=interfaceCopy('무료 요청 사용량');
    el(quota,'strong',label);
    el(quota,'div',n(count)+' / '+n(100000));
    if(count!==null){
      const meter=el(quota,'progress');
      meter.max=100000;meter.value=Math.min(count,100000);
      meter.setAttribute('aria-label',label);
      el(quota,'small',interfaceCopy('계정 전체 · UTC 자정부터')+' · '+date(measured));
    }else copyLabel(quota,'small','사용량 집계 확인 필요');
    const dataSet=data.comparison;
    if(!dataSet?.rows?.length)return;
    const state=dataSet.unavailable?'비교 자료 확인 필요':dataSet.complete?'24시간 비교 완료':'24시간 집계 중';
    const wrap=el(host,'details',null,'watch-compare');
    el(wrap,'summary',interfaceCopy('배포 전후 CPU')+' · '+interfaceCopy(state));
    el(wrap,'p',interfaceCopy('배포 전 24시간')+' · '+date(dataSet.cut-86400000)+' – '+date(dataSet.cut));
    el(wrap,'p',interfaceCopy('배포 후')+' · '+date(dataSet.cut)+' – '+date(dataSet.end));
    const scroll=el(wrap,'div',null,'finance-scroll');
    const table=el(scroll,'table'),head=el(el(table,'thead'),'tr'),body=el(table,'tbody');
    table.setAttribute('aria-label',interfaceCopy('배포 전후 CPU'));
    for(const label of ['대상','배포 전 24시간','배포 후','CPU 변화율','요청 수 · 전 / 후','한도 초과 · 전 / 후']){
      el(head,'th',interfaceCopy(label)+(['배포 전 24시간','배포 후'].includes(label)?' · P99 (ms)':'')).scope='col';
    }
    for(const {name,before,after} of dataSet.rows){
      const tr=el(body,'tr');
      el(tr,'th',name.replace('webnovels-wallet-','')).scope='row';
      const delta=dataSet.complete&&before?.p99>0&&after?(after.p99/before.p99-1)
        .toLocaleString(locale,{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'}):'—';
      for(const value of [n(before?.p99),n(after?.p99),delta,n(before?.requests)+' / '+n(after?.requests),
        n(before?.exceeded)+' / '+n(after?.exceeded)])el(tr,'td',value).dir='ltr';
    }
  }
  function watchMetrics(host,workers,webhooks,data){
    host.replaceChildren();
    if(!Array.isArray(workers))return;
    const locale=window.ReaderI18n?.locale?.()||'en';
    watchOverview(host,workers,data,locale);
    const time=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString(locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—';
    const reasons={LIMIT:'RPC 요청 제한',DENIED:'RPC 접근 거부',INTERRUPTED:'작업 중단',DB:'DB',TIMEOUT:'RPC 응답 지연',INVALID:'응답 검증 실패',BUDGET:'호출 한도 도달',PROVIDER:'RPC 오류'};
    const grid=el(host,'div',null,'watch-grid');
    for(const w of workers){
      const card=el(grid,'div',null,'watch-metric');
      const paused=w.paused===true;
      const problem=Object.hasOwn(reasons,w.lastResult)?reasons[w.lastResult]:null;
      const heading=el(card,'strong',w.network);
      if(!paused&&(w.delayed||problem))card.className+=' watch-problem';
      const state=paused?'정기 감시 중지':w.delayed?'입금 감시 지연':problem||'정상';
      el(heading,'span',' · '+interfaceCopy(state));
      const dl=el(card,'dl');
      function value(label,text){copyLabel(dl,'dt',label);el(dl,'dd',text);}
      if(!paused){
        const rate=w.attempts>0?(w.errors/w.attempts).toLocaleString(locale,{style:'percent',maximumFractionDigits:1})+' ('+w.errors+'/'+w.attempts+')':'—';
        value('주문 상태',interfaceCopy(w.delayed?'신규 주문 중지':'신규 주문 가능'));
        value('24시간 오류율',rate);
        const minutes=Number.isFinite(w.lagSeconds)?Math.floor(w.lagSeconds/60).toLocaleString(locale):'—';
        value('체인 지연(분)',minutes);
        if(problem&&w.delayed)value('최근 오류',interfaceCopy(problem));
        if(w.retryAt)value('재시도 예정',time(w.retryAt));
      }
      value('마지막 정상 처리',time(w.lastSuccess));
      const hook=Array.isArray(webhooks)&&webhooks.find(row=>row.network===w.network);
      if(hook&&!paused){
        const receipt=w.network==='TRON'?'정기 조회 전용':hook.pending?'체인 재조회 대기':
          hook.lastReceived?'서명 수신 확인':hook.lastProbe||hook.configuredAt?'첫 이벤트 대기':'연결 준비 중';
        value('웹훅 상태',interfaceCopy(receipt));
        if(w.network!=='TRON'){
          value('최근 서명 수신',time(hook.lastReceived));
          if(hook.lastProbe)value('수신 경로 점검',time(hook.lastProbe));
        }
        value('최근 확정 입금 감지',time(hook.lastDeposit));
      }
    }
  }
  function operationStatus(host,ops){
    if(!ops)return;
    const locale=window.ReaderI18n?.locale?.()||'en';
    const num=n=>Number.isFinite(n)?n.toLocaleString(locale,{maximumFractionDigits:3}):'—';
    const stamp=t=>Number.isFinite(Date.parse(t))?new Date(t).toLocaleString(locale):'—';
    const stale=(t,minutes)=>!Number.isFinite(Date.parse(t))||Date.now()-Date.parse(t)>minutes*60000;
    const check={WAITING:'첫 입금 대기',OBSERVED:'입금 검토 대기',PENDING:'체인 확인 중',MATCHED:'주문·입금·포인트 일치',MISMATCH:'첫 충전 대조 불일치',RETRY:'체인 재확인 대기'};
    const state=Object.hasOwn(check,ops.audit)?check[ops.audit]:'첫 입금 대기';
    const panel=el(host,'div',null,'watch-grid');
    function metric(title,value,date,warning){
      const card=el(panel,'div',null,'watch-metric'+(warning?' watch-problem':''));
      copyLabel(card,'strong',title);copyLabel(card,'div',value);
      if(date)el(card,'small',stamp(date));
      return card;
    }
    metric('첫 충전 자동 대조',state,ops.auditedAt,['MISMATCH','RETRY'].includes(ops.audit));
    const failed=ops.incidents?.some(i=>i.failed);
    const card=metric('장애 알림 메일',failed?'메일 발송 실패':!ops.mailEnabled?'알림 미설정':ops.lastMail?'최근 발송':'알림 설정됨',ops.lastMail,failed);
    if(stale(ops.checkedAt,15))copyLabel(card,'strong','운영 점검 갱신 지연');
    for(const i of ops.incidents||[])el(card,'small',i.network+' · '+stamp(i.since)+' · '+interfaceCopy(i.sent?'발송됨':i.failed?'메일 발송 실패':'지연 감지'));
    if(ops.analyticsError)copyLabel(host,'strong','통계 조회 실패');
    for(const [title,report] of [['Cloudflare CPU · 최근 24시간',ops.metrics],['song-food · 요청별 CPU 표본',ops.sample]]){
      if(!Array.isArray(report?.rows)||!report.rows.length)continue;
      const details=el(host,'details');
      const summary=el(details,'summary',interfaceCopy(title)+' · '+stamp(report.end));
      if(stale(report.end,report===ops.metrics?90:1440))el(summary,'strong',' · '+interfaceCopy('이전 집계'));
      const scroll=el(details,'div',null,'finance-scroll');
      const table=el(scroll,'table'),head=el(el(table,'thead'),'tr'),body=el(table,'tbody');
      for(const label of ['대상','요청 수','한도 초과','CPU P50 (ms)','CPU P99 (ms)']){
        const th=el(head,'th',interfaceCopy(label));th.scope='col';
      }
      for(const r of report.rows){
        const tr=el(body,'tr');
        el(tr,'th',r.name).scope='row';
        for(const v of [r.requests,r.exceeded,r.p50,r.p99])el(tr,'td',num(v));
      }
    }
  }
  // The ledger snapshot is substantially heavier than the watch checkpoint.
  // One request on entry, then once every five minutes while the page is visible.
  function reliabilityStatus(host,data){
    const locale=window.ReaderI18n?.locale?.()||'en';
    if(!data||!Number.isFinite(data.at)||Date.now()-data.at>900000||data.at>Date.now()+60000){
      copyLabel(host,'strong','서비스 점검 기록 확인 필요').className='reserve-warning';
      return;
    }
    const date=t=>new Date(t).toLocaleString(locale);
    const n=v=>Number.isFinite(v)?v.toLocaleString(locale):'—';
    const summary=el(host,'details');
    const row=(label,warning)=>{
      const element=el(host,'p',label);
      if(warning){element.className='reserve-warning';element.setAttribute('role','alert');}
    };
    const total=data.history.reduce((sum,item)=>sum+item.failures,0);
    el(summary,'summary',interfaceCopy('최근 24시간 API 최대 응답 시간')+' · '+date(data.at)+' · '+interfaceCopy('실패 횟수')+' '+n(total));
    if(data.active)row(interfaceCopy('서비스 응답 지연 또는 장애'),true);
    if(data.failed)row(interfaceCopy('메일 발송 실패'),true);
    if(data.lastMail)row(interfaceCopy('최근 발송')+' · '+date(data.lastMail),false);
    const fresh=data.measured&&Date.now()-data.measured<90*60000;
    if(fresh){
      row('WebNovels · CPU P99 (24h) '+n(data.peak)+' ms · '+date(data.measured),data.peak==null||data.peak>=8||data.exceeded);
      if(data.exceeded)row(interfaceCopy('Cloudflare CPU 한도 초과'),true);
    }else row(interfaceCopy('사용량 집계 확인 필요'),true);
    const scroll=el(summary,'div',null,'finance-scroll');
    const table=el(scroll,'table'),head=el(el(table,'thead'),'tr'),body=el(table,'tbody');
    for(const title of ['점검 시각','API (ms)','계정 (ms)','홈 (ms)','3초 초과','실패 횟수','점검 횟수']){
      el(head,'th',interfaceCopy(title)).scope='col';
    }
    for(const item of data.history.slice().reverse()){
      const tr=el(body,'tr');
      el(tr,'th',date(item.time)).scope='row';
      for(const k of ['health','accounts','home','slow','failures','checks'])el(tr,'td',n(item[k]));
    }
  }
  function watchAlerts(isCurrent){
    if(own()?.role!=='SUPER_ADMIN')return;
    const box=el(root(),'section',null,'admin-watch-alert');
    const status=copyLabel(box,'p','입금 감시 확인 중');
    const service=el(box,'p'), ledger=el(box,'p');
    const controls=el(box,'div',null,'admin-watch-controls');
    const retry=button(controls,interfaceCopy('다시 확인'),()=>refresh(true));
    link(controls,interfaceCopy('입금 감시·거래 대조 보기'),'/admin/finance?tab=payouts','btn btn-outline btn-sm');
    const metrics=el(box,'div');
    const valid=()=>isCurrent()&&own()?.role==='SUPER_ADMIN'&&box.isConnected!==false;
    const endpoint='/api/v2/admin/settlement/reconcile?report=';
    const stale=(time,minutes)=>{
      const age=Date.now()-Date.parse(time);
      return !Number.isFinite(age)||age>minutes*60000||age< -60000;
    };
    let checkedLedger=0, busy=false;
    function message(node,warning,text){
      if(!valid())return;
      node.setAttribute('role',warning?'alert':'status');
      node.className=warning?'reserve-warning':'';
      if(node.textContent!==text)node.textContent=text;
    }
    async function checkLedger(force){
      if(!force&&checkedLedger&&Date.now()-checkedLedger<300000)return;
      try{
        const report=await window.WebNovelsAuth.api(endpoint+'stability');
        if(!valid())return;
        const {first,third,orphanDebits,allocations,proofs}=report;
        if(stale(report.checkedAt,5)||![orphanDebits,allocations,proofs].every(v=>Number.isSafeInteger(v)&&v>=0)||
           !['MATCHED','MISMATCH','OBSERVED','WAITING'].includes(first)||!['MATCHED','MISMATCH','WAITING'].includes(third))throw Error('INCOMPLETE_LEDGER');
        checkedLedger=Date.now();
        const issues=[];
        if(first==='MISMATCH')issues.push(interfaceCopy('첫 충전 대조 불일치'));
        if(third==='MISMATCH')issues.push(interfaceCopy('3화 차감 불일치'));
        if(orphanDebits)issues.push(interfaceCopy('구매와 연결되지 않은 차감')+' '+orphanDebits);
        if(allocations)issues.push(interfaceCopy('작가 배분 불일치')+' '+allocations);
        if(proofs)issues.push(interfaceCopy('정산 확인 필요')+' '+proofs);
        const waiting=first!=='MATCHED'||third!=='MATCHED';
        const summary=issues.length?issues.join(' · '):interfaceCopy(waiting?'첫 충전 또는 3화 구매 대기':'포인트 장부 대조 일치');
        const time=new Date(report.checkedAt).toLocaleTimeString(window.ReaderI18n?.locale?.()||'en');
        message(ledger,!!issues.length,summary+' · '+report.from+' – '+report.to+' · '+time);
      }catch{
        checkedLedger=0;
        message(ledger,true,interfaceCopy('포인트 장부 확인 불가'));
      }
    }
    async function checkService(){
      if(!window.fetch)return;
      try{
        const started=Date.now();
        const [site,account]=await Promise.all(['/api/v2/health','/api/v2/accounts/health'].map(async path=>{
          const r=await window.fetch(path,{credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
          if(!r.ok)throw Error('UNAVAILABLE');
          return r.json();
        }));
        if(site.status!=='ok'||account.status!=='ok'||account.scope!=='accounts'||account.authorWorkspaceReady!==true)throw Error('NOT_READY');
        const elapsed=Date.now()-started;
        message(service,elapsed>3000,interfaceCopy(elapsed>3000?'서비스 응답 지연':'서비스·계정 연결 정상')+' · '+elapsed+' ms');
      }catch{message(service,true,interfaceCopy('서비스·계정 연결 확인 필요'));}
    }
    async function checkWatch(){
      try{
        const result=await window.WebNovelsAuth.api(endpoint+'watch');
        if(!valid())return;
        if(!Array.isArray(result?.delayed)||stale(result.checkedAt,3))throw Error('INVALID_HEALTH');
        const ops=result.operations;
        const delayed=result.delayed.filter(n=>n!=='BSC');
        const issues=[];
        if(delayed.length)issues.push(interfaceCopy('입금 감시 지연 · ')+delayed.join(', ')+interfaceCopy(' 신규 주문 일시 중지'));
        if(ops){
          if(stale(ops.checkedAt,15))issues.push(interfaceCopy('운영 점검 갱신 지연'));
          if(ops.audit==='MISMATCH')issues.push(interfaceCopy('첫 충전 대조 불일치'));
          if(ops.audit==='RETRY')issues.push(interfaceCopy('체인 재확인 대기'));
          if(ops.incidents?.some(i=>i.failed))issues.push(interfaceCopy('메일 발송 실패'));
          if(ops.analyticsError)issues.push(interfaceCopy('통계 조회 실패'));
          if(!stale(ops.metrics?.end,90)&&ops.metrics?.rows?.some(row=>row.exceeded>0))issues.push(interfaceCopy('Cloudflare CPU 한도 초과'));
        }
        watchMetrics(metrics,result.workers,result.webhooks,result.reliability);
        operationStatus(metrics,ops);
        reliabilityStatus(metrics,result.reliability);
        const text=issues.length?issues.join(' · '):interfaceCopy('충전 지원 네트워크 입금 감시 정상');
        message(status,!!issues.length,text+(result.delayed.includes('BSC')?interfaceCopy(' · 기존 BSC 입금 감시 지연'):'')+
          ' · '+new Date(result.checkedAt).toLocaleTimeString(window.ReaderI18n?.locale?.()||'en'));
      }catch{
        if(!valid())return;
        metrics.replaceChildren();
        message(status,true,interfaceCopy('입금 감시 상태를 확인할 수 없습니다. 잠시 후 다시 확인합니다.'));
      }
    }
    async function refresh(force=false){
      if(!valid()||busy)return;
      window.clearTimeout?.(watchTimer);
      busy=true;retry.disabled=true;
      try{
        if(force||!document.hidden)await Promise.all([checkWatch(),checkService(),checkLedger(force)]);
      }finally{
        busy=false;retry.disabled=false;
        if(valid())watchTimer=window.setTimeout?.(refresh,60000);
      }
    }
    void refresh();
  }
  async function workQueues(isCurrent) {
    const section = el(root(), 'section', null, 'admin-work-queues');
    copyLabel(section, 'h3', '처리 대기');
    const status = copyLabel(section, 'p', '처리할 건수를 불러오는 중입니다…'); status.setAttribute('role', 'status');
    const cards = el(section, 'div', null, 'admin-overview-grid');
    async function load() {
      status.textContent = interfaceCopy('처리할 건수를 불러오는 중입니다…');
      try {
        const { queues } = await window.WebNovelsAuth.api('/api/v2/admin/cms/work-queues');
        if (!isCurrent()) return;
        if (!queues || typeof queues !== 'object' || Array.isArray(queues)) throw Error('INVALID_QUEUES');
        for (const [key, label, href, allowed] of [
          ['publicationChanges', '미처리 변경 요청', '/admin/inbox?tab=cases&source=CONTENT_REVIEW&status=PENDING', can('CONTENT_REVIEW')],
          ['support', '처리할 회원 문의', '/admin/inbox?tab=support&status=NEEDS_ACTION', can('CASE_READ')],
          ['deposits', '입금 대조 대기', '/admin/finance?tab=reconciliation&status=PENDING_REVIEW', own()?.role === 'SUPER_ADMIN'],
          ['payouts', '승인 대기 정산', '/admin/finance?tab=payouts&status=PAYOUT_REQUESTED', own()?.role === 'SUPER_ADMIN']
        ]) {
          if (!allowed || !Object.hasOwn(queues, key)) continue;
          const count = queues[key];
          if (!Number.isSafeInteger(count) || count < 0) throw Error('INVALID_QUEUE_COUNT');
          const card = link(cards, interfaceCopy(label), href, 'admin-overview-card');
          const locale = window.ReaderI18n?.locale?.() || 'ko-KR';
          el(card, 'strong', count.toLocaleString(locale) + (locale.startsWith('ko') ? '건' : ''));
        }
        status.textContent = '';
        if (!cards.children.length) section.hidden = true;
      } catch {
        if (!isCurrent()) return;
        cards.replaceChildren();
        status.textContent = interfaceCopy('처리 대기 건수를 불러오지 못했습니다.');
        button(status, '다시 불러오기', () => { if (isCurrent()) return load(); });
      }
    }
    await load();
  }
  function prepared(title, text, href, label) {
    const panel = el(root(), 'section', null, 'admin-preparation-state'); el(panel, 'h3', title); el(panel, 'p', text);
    if (href) link(panel, label, href, 'btn btn-outline');
  }
  async function renderCopyrightReports(isCurrent) {
    const host=el(root(),'section',null,'admin-workspace admin-copyright-review');
    const workId=route.params.workId,offset=Number(route.params.offset||0),status=route.params.status||'PENDING';
    const endpoint='/api/v2/admin/workflow?action=';
    const path=params=>navigation.path({group:'inbox',tab:'copyright',params});
    const format=value=>value?new Date(value).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR',{timeZone:'Asia/Seoul'}):'';
    const relationship={RIGHTS_HOLDER:'권리자 본인',REPRESENTATIVE:'권리자의 대리인',OTHER:'기타 신고자'};
    const reviewState={REPUBLISH:'재게시 결정',DELETE:'삭제 결정'};
    const errorLabels={WORK_CONFLICT:'작품 상태가 바뀌거나 새 신고가 접수되었습니다. 목록을 갱신해 주세요.',
      COPYRIGHT_REPORTS_ALREADY_REVIEWED:'이미 처리된 신고입니다.',WORK_NOT_PUBLIC:'현재 상태에서는 이 작품을 다시 게시할 수 없습니다.',
      SCHEDULE_RUNNING:'처리 중인 예약 발행이 있습니다. 완료 후 삭제해 주세요.',ADMIN_REAUTH_FAILED:'관리자 비밀번호를 확인해 주세요.',
      PASSWORD_CONFIRMATION_MISMATCH:'두 비밀번호 입력값을 확인해 주세요.',RATE_LIMITED:'요청이 많습니다. 잠시 후 다시 시도해 주세요.'};
    el(host,'h3','저작권 신고');
    const links=el(host,'div',null,'admin-section-tabs');
    if(workId)link(links,'신고 목록',path({status}));
    else for(const [value,label] of [['PENDING','처리 대기'],['ALL','전체 이력']]){
      const filter=link(links,label,path({status:value}));if(value===status)filter.setAttribute('aria-current','page');
    }
    const feedback=copyLabel(host,'p','신고 목록을 불러오는 중입니다…');feedback.setAttribute('role','status');
    const content=el(host,'div');
    const pages=el(host,'div',null,'admin-section-tabs');
    let generation=0;
    async function load(){
      if(!isCurrent())return;
      const turn=++generation;
      content.replaceChildren();pages.replaceChildren();feedback.textContent=interfaceCopy('신고 내역을 불러오는 중입니다…');
      try{
        const query=new URLSearchParams({status,offset:String(offset)});
        if(workId)query.set('workId',workId);
        const data=await window.WebNovelsAuth.api(endpoint+'copyright-list&'+query);
        if(!isCurrent()||turn!==generation)return;
        feedback.textContent='';
        if(workId){
          if(data?.work?.workId!==workId||!Array.isArray(data.reports))throw Error('INVALID_COPYRIGHT_REVIEW');
          drawWork(data.work,data.reports);
        }else{
          if(!Array.isArray(data?.items))throw Error('INVALID_COPYRIGHT_REVIEW');
          if(!data.items.length)feedback.textContent=interfaceCopy('조회할 저작권 신고가 없습니다.');
          for(const item of data.items){
            const href=path({workId:item.workId,status});if(!href)continue;
            const row=el(content,'article',null,'admin-overview-card');
            link(row,item.title,href);
            el(row,'p',`미처리 ${item.pendingCount}건 · 최근 접수 ${format(item.latestAt)}`);
          }
        }
        if(offset>0)link(pages,'이전',path({status,...(workId?{workId}:{}),offset:String(Math.max(0,offset-20))}));
        if(Number.isSafeInteger(data.nextOffset)&&data.nextOffset>offset)
          link(pages,'다음',path({status,...(workId?{workId}:{}),offset:String(data.nextOffset)}));
      }catch{
        if(!isCurrent()||turn!==generation)return;
        feedback.textContent=interfaceCopy('저작권 신고를 불러오지 못했습니다.');
        button(pages,'다시 불러오기',load);
      }
    }
    function drawWork(work,reports){
      el(content,'h4',work.title);
      el(content,'p',work.pendingCount?`이 작품의 미처리 신고 ${work.pendingCount}건을 함께 처리합니다.`:interfaceCopy('처리 대기 중인 신고가 없습니다.'));
      for(const report of reports){
        const card=el(content,'article',null,'admin-overview-card');
        el(card,'strong',`${report.reporterType==='MEMBER'?'회원':'비회원'} · ${relationship[report.relationship]||'기타 신고자'} · ${format(report.createdAt)}`);
        el(card,'p',interfaceCopy('접수번호 ')+report.reportId);
        el(card,'p',interfaceCopy('회신용 이메일 ')+report.contactEmail);
        if(report.source)el(card,'p',interfaceCopy('원본 주소 ')+report.source);
        el(card,'p',report.details,'copyright-report-details');
        if(report.decision)el(card,'p',`${reviewState[report.decision]||'검토 완료'} · ${format(report.reviewedAt)} · ${report.reviewReason||''}`);
      }
      if(work.pendingCount&&work.canRepublish)decisionForm(work,'REPUBLISH','다시 게시');
      if(work.pendingCount&&work.canDelete)decisionForm(work,'DELETE','휴지통으로 삭제');
    }
    function decisionForm(work,decision,title){
      const disclosure=el(content,'details',null,'admin-tool-links');el(disclosure,'summary',title);
      const form=el(disclosure,'form',null,'display-form');
      const field=(label,type)=>{
        const wrap=el(form,'label',null,'display-field');el(wrap,'span',label);const input=el(wrap,type==='textarea'?'textarea':'input',null,'form-control');
        input.required=true;if(type!=='textarea'){input.type=type;input.autocomplete='current-password';}return input;
      };
      const reason=field('결정 사유','textarea');reason.minLength=3;reason.maxLength=500;
      const deleting=decision==='DELETE';
      const password=deleting?field('관리자 비밀번호','password'):null;
      const confirmation=deleting?field('관리자 비밀번호 확인','password'):null;
      const send=el(form,'button',title,'btn btn-primary');send.type='submit';
      const result=el(form,'p');result.setAttribute('role','status');
      let request=null;
      form.onsubmit=async event=>{
        event.preventDefault();if(!isCurrent()||send.disabled)return;
        const why=reason.value.trim();if(why.length<3){result.textContent=interfaceCopy('결정 사유를 3자 이상 입력해 주세요.');return;}
        if(deleting&&password.value!==confirmation.value){result.textContent=errorLabels.PASSWORD_CONFIRMATION_MISMATCH;return;}
        if(request?.reason!==why)request={id:crypto.randomUUID(),reason:why};
        const body={workId,version:work.workVersion,requestId:request.id,reason:why};
        if(deleting){body.password=password.value;body.passwordConfirmation=confirmation.value;password.value=confirmation.value='';}
        send.disabled=true;result.textContent=interfaceCopy('결정을 저장하고 있습니다…');
        try{
          const response=await window.WebNovelsAuth.api(endpoint+(deleting?'copyright-delete':'copyright-republish'),{method:'POST',body:JSON.stringify(body)});
          if(!isCurrent())return;
          if(response?.saved!==true||response.workId!==workId||response.decision!==decision)throw Error('INVALID_COPYRIGHT_REVIEW');
          await load();
          if(isCurrent()&&!feedback.textContent)feedback.textContent=deleting?interfaceCopy('작품을 휴지통으로 옮겼습니다.')
            :response.visible?interfaceCopy('작품을 다시 게시했습니다.'):interfaceCopy('저작권 신고를 처리했습니다. 작품의 별도 공개 제한은 유지됩니다.');
        }catch(error){if(isCurrent())result.textContent=errorLabels[errorText(error)]||interfaceCopy('결정을 저장하지 못했습니다. 다시 시도해 주세요.');}
        finally{send.disabled=false;}
      };
    }
    await load();
  }
  function workflowNavigate(next, options = {}) {
    const model = navigation.parse('/admin/' + next); if (!model.valid) return;
    const params = {}; for (const key of ['source', 'offset', 'target']) if (options[key] != null && options[key] !== '') params[key] = String(options[key]);
    if (next === 'works') {
      if (options.workId) params.workId = options.workId;
      if (options.workSearch) params.q = options.workSearch;
      if (options.workStatus && options.workStatus !== 'ALL') params.status = options.workStatus;
      if (Number(options.offset) === 0) delete params.offset;
    }
    const value = { ...model, params, source: options.source || model.source };
    if (next === 'accounts') { value.tab = options.accountKind || kind; value.kind = value.tab; }
    const href = navigation.path(value); if (href) return openRoute(href);
    message('필터 형식을 확인해 주세요.');
  }
  function memberNavigate(options = {}) {
    if (!allowed() || page !== 'accounts' || options.kind !== kind) return;
    const href = navigation.path({ group: 'members', tab: kind, params: options.accountId ? { accountId: options.accountId } : {} });
    if (href) return openRoute(href);
    message('회원 식별자를 확인해 주세요.');
  }
  async function render() {
    if (!active() || !root()) return;
    const seq = ++turn, user = actor()?.userId, isCurrent = () => seq === turn && actor()?.userId === user && allowed() &&
      (!window.currentActiveView || window.currentActiveView === 'view-admin-cms');
    shell().hidden = false;
    document.getElementById('view-admin-cms')?.classList.add('stage9-admin');
    renderNav(); financeOverview(isCurrent); root().replaceChildren(); message('운영 정보를 불러오는 중입니다…');
    try {
      if (page === 'retired') {
        root().replaceChildren(); message('이 메뉴는 초기 운영 범위에서 제공하지 않습니다. 기존 기록은 보존됩니다.'); return;
      }
      if (!allowed()) { root().replaceChildren(); message('이 화면을 볼 권한이 없습니다.'); return; }
      if (page === 'copyright-reports') { root().replaceChildren(); await renderCopyrightReports(isCurrent); return; }
      const offset = Number(route.params.offset || 0);
      if (page === 'content-pages' && window.WEBNOVELS_CONFIG?.adminCmsV2Enabled === true && window.AdminDisplay?.renderPages) {
        root().replaceChildren(); await window.AdminDisplay.renderPages(root(), { isCurrent, publicationId: route.params.publicationId,
          policyResult: route.params.policyResult, onNavigate: openRoute }); return;
      }
      if (['payments', 'refunds', 'reconciliation'].includes(page) && window.WEBNOVELS_CONFIG?.adminCmsV2Enabled === true) {
        const loaded = await ensureAdminCryptoFinance();
        if (!isCurrent()) return;
        if (loaded && window.AdminCryptoFinance) {
          root().replaceChildren(); await window.AdminCryptoFinance.render(root(), {
            tab: page, pendingOnly: page === 'reconciliation' && route.params.status === 'PENDING_REVIEW', isCurrent, onNavigate: openRoute
          }); return;
        }
        root().replaceChildren(); message('금융 원장을 불러오지 못했습니다. 다시 시도해주세요.');
        const retry=el(root(),'button','다시 시도','btn btn-outline');retry.type='button';retry.onclick=()=>render();return;
      }
      if (['payments', 'refunds', 'reconciliation'].includes(page) && window.WEBNOVELS_CONFIG?.chargingTestEnabled === true && window.AdminTopups) {
        root().replaceChildren(); await window.AdminTopups.render(root(), { tab: page, isCurrent }); return;
      }
      if (['payments', 'refunds', 'reconciliation', 'content-pages'].includes(page)) {
        root().replaceChildren(); prepared(page === 'content-pages' ? '공지·정책 관리 준비 중' : '결제 운영 기능 준비 중',
          page === 'content-pages' ? '공지·정책의 현재 공개 페이지는 유지됩니다. 페이지 편집·검토 기능은 후속 단계에서 연결합니다.' : '이 환경에서는 금융 원장 관리 화면을 사용할 수 없습니다. 운영 설정에서 결제·입금 연동 상태를 확인하세요.',
          page === 'content-pages' ? '/admin/content?tab=works' : '/admin/finance?tab=payouts', page === 'content-pages' ? '작품 관리로 이동' : '작가 정산 확인'); return;
      }
      if (page === 'settings' && route.tab === 'service') {
        if (window.WEBNOVELS_CONFIG?.pointsTestEnabled === true && window.AdminPointsTest) {
          root().replaceChildren();
          const pointsHost = el(root(), 'section', null, 'admin-points-policy-host');
          await window.AdminPointsTest.render(pointsHost, { isCurrent });
          return;
        }
        root().replaceChildren(); prepared('작품 발행 정책', '작가가 회차를 직접 발행하거나 예약합니다. 발행 이후의 표지·원고 변경 요청은 통합처리함에서 확인하세요.',
          '/admin/inbox?tab=cases&source=CONTENT_REVIEW', '변경 요청 확인'); return;
      }
      if (route.group === 'settings' && route.tab === 'status') {
        root().replaceChildren(); prepared('운영 상태 확인', '기존 베타 운영 현황과 문의는 통합처리함의 한 화면에서 확인합니다.',
          '/admin/inbox?tab=support', '문의·운영 현황 열기'); return;
      }
      if (page === 'beta-operations') {
        await window.AdminBetaOperations.render(root(), {
          needsAction: route.params.status === 'NEEDS_ACTION' && route.tab === 'support',
          caseId: route.tab === 'support' ? route.params.caseId : undefined, isCurrent
        }); return;
      }
      if (page === 'virtual-accounts') {
        if (window.WEBNOVELS_CONFIG?.adminCmsV2Enabled === true) {
          root().replaceChildren();
          const note = el(root(), 'aside', null, 'co-panel');
          copyLabel(note, 'strong', 'TEST 샌드박스 전용 영역 — LIVE 온체인/정산 원장과 완전 격리');
          copyLabel(note, 'p', '이 메뉴의 시험 계좌/포인트/결제 도구는 LIVE 운영 원장에 반영되지 않습니다.', 'small text-muted');
          const host = el(root(), 'div');
          await window.VirtualAccounts.render(host); return;
        }
        await window.VirtualAccounts.render(root()); return;
      }
      if (page === 'recovery') { await window.AdminRecovery.render(root(), { offset, isCurrent }); return; }
      if (page === 'curation' && window.AdminDisplay) { await window.AdminDisplay.render(root(), { isCurrent }); return; }
      if (page === 'accounts' && window.AdminMembers) {
        const legacy = async unavailable => {
          if (!isCurrent()) return; window.AdminMembers.leave();
          if (window.AdminWorkflow?.active()) await window.AdminWorkflow.render(root(), 'accounts', { accountKind: kind, offset, isCurrent, onNavigate: workflowNavigate, externalAccountTabs: true });
          else await window.AdminConsole.render(root(), 'accounts', { accountKind: kind, isCurrent, onNavigate: workflowNavigate, externalAccountTabs: true });
          if (isCurrent()) {
            if (unavailable) message('확장 회원 관리는 연결 준비 중입니다. 기존 회원 조회를 표시합니다.');
            link(root(), '회원 검색으로 돌아가기', navigation.path({ group: 'members', tab: kind }), 'btn btn-outline');
          }
        };
        await window.AdminMembers.render(root(), {
          kind, accountId: route.params.accountId, isCurrent,
          onNavigate: options => { if (isCurrent()) return memberNavigate(options); }, onUnavailable: () => legacy(true), onLegacyManage: () => legacy(false)
        }); return;
      }
      if (window.AdminWorkflow?.active() && ['cases', 'appeals', 'accounts', 'works', 'curation', 'audit'].includes(page)) {
        await window.AdminWorkflow.render(root(), page, {
          ...(page === 'cases' ? { source, pendingChanges: source === 'CONTENT_REVIEW' && route.params.status === 'PENDING' } : {}), ...(page === 'accounts' ? { accountKind: kind } : {}),
          ...(['cases', 'appeals', 'accounts', 'audit'].includes(page) ? { offset } : {}), ...(page === 'audit' ? { target: route.params.target } : {}), isCurrent,
          ...(page === 'works' ? { workId: route.params.workId, workSearch: route.params.q, workStatus: route.params.status, offset } : {}),
          onNavigate: workflowNavigate, externalAccountTabs: true
        }); return;
      }
      if (!window.WEBNOVELS_CONFIG?.adminOperationsEnabled || ['roles', 'settlements', 'settings', 'episodes'].includes(page)) {
        if (page === 'cases' && source === 'COMMENT_REPORT') {
          root().replaceChildren(); prepared('댓글 신고 처리 연결 준비 중', '현재 환경은 기존 신고 기록을 조회할 수 있습니다. 댓글 신고 처리 연결은 후속 운영 인수에서 확인합니다.',
            '/admin/inbox?tab=cases&source=REPORT', '기존 신고 기록 확인'); return;
        }
        await window.AdminConsole.render(root(), page, {
          accountKind: page === 'accounts' ? kind : undefined,
          caseSource: page === 'cases' ? source : undefined,
          pendingPayouts: page === 'settlements' && route.params.status === 'PAYOUT_REQUESTED',
          onNavigate: workflowNavigate, externalAccountTabs: true, isCurrent
        });
        if (page === 'dashboard' && isCurrent()) overview(); return;
      }
      if (page === 'dashboard' && window.WEBNOVELS_CONFIG?.adminCmsV2Enabled === true) {
        root().replaceChildren();
        copyLabel(root(), 'h3', '운영 현황');
        const queues = [workQueues(isCurrent)];
        watchAlerts(isCurrent);
        if (canRead('content-pages') && window.AdminDisplay?.renderVerificationQueue) {
          queues.push(window.AdminDisplay.renderVerificationQueue(root(), { isCurrent, addLink: link,
            historyPath: params => navigation.path({ group: 'content', tab: 'pages', params }) }));
        }
        const totals = el(root(), 'div');
        overview();
        try {
          const dashboard = await api('dashboard');
          if (isCurrent()) dashboardTotals(totals, dashboard);
        } catch {
          if (isCurrent()) copyLabel(totals, 'p', '전체 운영 현황을 불러오지 못했습니다.');
        }
        await Promise.all(queues);
        return;
      }
      let result;
      if (page === 'accounts') {
        if (kind === 'reader' && !can('ACCOUNTS_READ') && !can('USER_MGMT')) kind = 'author';
        if (kind === 'author' && !can('ACCOUNTS_READ') && !can('CREATOR_MGMT')) kind = 'reader';
        result = await api('accounts', { kind });
      }
      else if (page === 'cases') {
        const choices = availableSources();
        if (!choices.some(([key]) => key === source)) source = choices[0]?.[0];
        if (!source) { root().replaceChildren(); message('이 처리함을 볼 권한이 없습니다.'); return; }
        result = await api('cases', { source });
      } else result = await api(page === 'works' ? 'work-list' : page);
      if (!isCurrent()) return;
      root().replaceChildren();
      if (page === 'dashboard') {
        el(root(), 'h3', '운영 현황');
        dashboardTotals(root(), result);
        overview();
      } else if (page === 'accounts') {
        copyLabel(root(), 'h3', '계정 지원 · 조회');
        if (!result.accounts?.length) message('조회 결과가 0건입니다.');
        for (const item of result.accounts || []) {
          const card = el(root(), 'article', null, 'co-panel');
          el(card, 'p', `${item.id} · ${item.nickname || item.pen_name || ''} · ${item.status}`);
          if (can('ACCOUNT_MODERATE') && ['ACTIVE', 'APPROVED', 'SUSPENDED'].includes(item.status))
            button(card, item.status === 'SUSPENDED' ? '정지 해제' : '계정 정지', async () => {
              const reason = prompt(interfaceCopy('계정 조치 사유 (3~500자)')); if (!reason || reason.trim().length < 3) return;
              try {
                await api('account-moderate', {
                  kind, accountId: item.id,
                  decision: item.status === 'SUSPENDED' ? 'RESTORE' : 'SUSPEND', reason: reason.trim()
                }); await render();
              }
              catch (e) { message('계정 조치 실패: ' + errorText(e)); }
            });
        }
        message('비밀번호 변경·계정 삭제는 이 화면에서 제공하지 않습니다.');
      } else if (page === 'cases') {
        copyLabel(root(), 'h3', '신고·검수 처리함');
        for (const [key, label] of availableSources())
          button(root(), label, () => { if (isCurrent()) workflowNavigate('cases', { source: key }); }, key === source ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm');
        if (!result.cases?.length) message('대기 중인 항목이 0건입니다.');
        for (const item of result.cases || []) {
          const card = el(root(), 'article', null, 'co-panel');
          el(card, 'p', `${item.source} · ${item.label || ''} · ${item.created_at || ''}`);
          if (can('CASE_RESOLVE') || can(item.source === 'CONTENT_REVIEW' ? 'CONTENT_REVIEW' : 'COMMENT_REPORT'))
            for (const [decision, label] of [['RESOLVE', '조치'], ['REJECT', '기각']])
              button(card, label, async () => {
                const reason = prompt(interfaceCopy('처리 사유 (3~500자)')); if (!reason || reason.trim().length < 3) return;
                try {
                  await api('case-resolve', { source: item.source, caseId: item.id, decision, reason: reason.trim() });
                  await render();
                } catch (e) { message('처리 실패: ' + errorText(e)); }
              });
        }
      } else if (page === 'appeals') {
        copyLabel(root(), 'h3', '이의제기 처리함');
        if (!result.appeals?.length) message('대기 중인 이의제기가 없습니다.');
        for (const item of result.appeals || []) {
          const card = el(root(), 'article', null, 'co-panel');
          el(card, 'p', `${item.source} · ${item.sourceId} · ${item.reason} · ${item.created_at}`);
          if (can('CASE_RESOLVE')) for (const [decision, label] of [['ACCEPT', '접수'], ['REJECT', '기각']])
            button(card, label, async () => {
              const reason = prompt(interfaceCopy('심사 사유 (3~500자)')); if (!reason || reason.trim().length < 3) return;
              try { await api('appeal-resolve', { appealId: item.id, decision, reason: reason.trim() }); await render(); }
              catch (e) { message('이의제기 처리 실패: ' + errorText(e)); }
            });
        }
      } else if (page === 'works') {
        copyLabel(root(), 'h3', '작품 노출·큐레이션');
        if (!result.works?.length) message('조회 결과가 0건입니다.');
        for (const work of result.works || []) {
          const card = el(root(), 'article', null, 'co-panel');
          el(card, 'p', `${work.title} · ${work.moderation_state} · #${work.id}`);
          if (can('CONTENT_MODERATE')) copyLabel(card,'p','작품 전체 숨김은 비밀번호 확인을 지원하는 작품·회차 관리 화면에서 처리할 수 있습니다.');
          if (!window.AdminDisplay && can('CURATION_WRITE')) for (const [flag, label] of [['is_top_recommended', '추천'],
          ['is_popular_work', '인기'], ['is_new_work', '신작']])
            button(card, `${label} ${work[flag] ? '해제' : '설정'}`, async () => {
              const reason = prompt(interfaceCopy('편집 사유 (3~500자)')); if (!reason || reason.trim().length < 3) return;
              try {
                await api('curate', {
                  workId: work.id, version: work.version, flag,
                  enabled: !work[flag], reason: reason.trim()
                }); await render();
              }
              catch (e) { message('편집 실패: ' + errorText(e)); }
            });
        }
      } else if (page === 'roles') {
        copyLabel(root(), 'h3', '관리 권한');
        for (const item of result.roles || []) {
          const card = el(root(), 'article', null, 'co-panel');
          el(card, 'p', `${item.nickname} · ${item.role} · ${item.is_active ? '활성' : '비활성'}`);
          if (item.role !== 'SUB_ADMIN') { copyLabel(card, 'p', '최고 관리자 권한은 이 화면에서 변경하지 않습니다.'); continue; }
          if (!window.WEBNOVELS_CONFIG?.adminRoleChangesEnabled) {
            el(card, 'p', (item.permissions || []).join(', ') || interfaceCopy('설정된 권한 없음')); continue;
          }
          const form = el(card, 'form');
          for (const [key, label] of rolePermissions) {
            const field = el(form, 'label'); const check = el(field, 'input');
            check.type = 'checkbox'; check.value = key; check.checked = (item.permissions || []).includes(key);
            el(field, 'span', label);
          }
          const save = button(form, '권한 저장', null, 'btn btn-primary btn-sm'); save.type = 'submit';
          form.onsubmit = async event => {
            event.preventDefault();
            const reason = prompt(interfaceCopy('변경 사유 (3~500자)')); if (!reason || reason.trim().length < 3) return;
            save.disabled = true;
            try {
              await api('role-update', {
                adminId: item.id, permissions: [...form.querySelectorAll('input:checked')].map(x => x.value),
                reason: reason.trim()
              }); await render();
            } catch (e) { message('권한 저장 실패: ' + errorText(e)); save.disabled = false; }
          };
        }
        message(window.WEBNOVELS_CONFIG?.adminRoleChangesEnabled ?
          '기존 권한 문자열은 보존되며, 이 화면은 9단계 운영 권한만 편집합니다.' :
          '권한 변경은 추가 재인증 절차가 준비된 후 제공됩니다.');
      } else if (page === 'audit') {
        copyLabel(root(), 'h3', '처리 기록');
        if (!result.events?.length) message('기록이 0건입니다.');
        for (const item of result.events || []) el(root(), 'p', `${item.created_at} · ${item.kind} · ${item.target} · ${item.action} · ${item.reason}`);
      }
    } catch (e) { if (isCurrent()) { root().replaceChildren(); message('조회 실패: ' + errorText(e)); } }
  }
  function clearModules() {
    window.AdminRecovery?.reset();
    window.AdminBetaOperations?.reset();
    window.VirtualAccounts?.reset();
    clearFinance();
    window.AdminConsole?.reset();
    window.AdminWorkflow?.reset();
    window.AdminMembers?.leave();
    window.AdminDisplay?.leave();
    window.AdminCryptoFinance?.leave?.();
    window.AdminPointsTest?.leave();
    window.AdminTopups?.leave();
    window.AdminPayoutsTest?.leave(); window.AdminPayoutProviderTest?.reset();
  }
  function openRoute(input, shouldPushState = true) {
    if (!active()) return legacySwitch?.(String(input).split(/[/?]/).filter(Boolean).pop() || 'dashboard', shouldPushState);
    clearModules(); turn++;
    route = navigation?.parse(input); sourceExplicit = false;
    if (route?.valid) {
      if (route.page === 'refunds' && combinedLedger()) route = navigation.parse(navigation.path({ ...route, tab:'payments' }));
      const visible = groups(), group = visible.find(item => item.key === route.group);
      if (!route.explicit || (route.legacy && route.page === 'dashboard')) {
        const initial = route.group === 'home' && !group ? visible[0] : group;
        const tab = initial?.tabs.find(item => item.key === route.tab) || initial?.tabs[0];
        if (tab) route = navigation.parse(navigation.path({
          ...route, group: initial.key, tab: tab.key,
          params: initial.key === route.group ? route.params : {}, source: initial.key === route.group ? route.source : undefined
        }));
      }
      try { sourceExplicit = new URL(input, location.origin || 'https://admin.invalid').searchParams.has('source') || /(?:^|\/)(?:review|comments)(?:[?#]|$)/.test(input); }
      catch { sourceExplicit = false; }
      page = route.page; kind = route.kind || 'reader'; source = route.source || 'CONTENT_REVIEW';
      if (page === 'cases' && !sourceExplicit && !availableSources().some(([key]) => key === source)) {
        source = availableSources()[0]?.[0] || source;
        route = navigation.parse(navigation.path({ ...route, source }));
      }
      const href = route.href, current = location.pathname + (location.search || '');
      if (current !== href) {
        if (shouldPushState) history.pushState({ path: href }, '', href);
        else history.replaceState?.({ path: href }, '', href);
      }
    } else page = 'retired';
    const pending = render();
    if (shouldPushState && !root()?.querySelector?.('#adminPolicyCheckHistoryHeading')) root()?.focus?.({ preventScroll: true });
    return pending;
  }
  function navigate(tab, shouldPushState = true) {
    if (!active()) return legacySwitch?.(tab, shouldPushState);
    return openRoute(typeof tab === 'string' && tab.startsWith('/') ? tab : '/admin/' + tab, shouldPushState);
  }
  async function jump(query) {
    const q = String(query || '').trim();
    const input = document.getElementById('adminGlobalSearchInput'), form = document.getElementById('adminGlobalSearch');
    if (input) input.value = q;
    if (form?.onsubmit) return form.onsubmit({ preventDefault() { } });
    return null;
  }
  const legacySwitch = window.switchAdminSubTab, legacyDashboard = window.loadAdminDashboard;
  window.switchAdminSubTab = (tab, shouldPush) => navigate(tab, shouldPush);
  window.loadAdminDashboard = () => active() ? openRoute(/^\/admin(?:\/|$)/.test(location.pathname) ? location.pathname + (location.search || '') : '/admin', false) : legacyDashboard?.();
  window.AdminOperations = Object.freeze({
    active, api, navigate, openRoute, jump, refreshFinance: () => refreshFinance?.(), refresh: render, reset() {
      turn++; route = null; clearModules();
      window.AdminMembers?.reset();
      window.AdminDisplay?.reset();
      window.AdminCryptoFinance?.reset?.();
      window.AdminPointsTest?.reset();
      window.AdminTopups?.reset();
      window.AdminPayoutsTest?.leave(); window.AdminPayoutProviderTest?.reset();
      if (root()) root().replaceChildren(); document.getElementById('adminOperationsNav')?.replaceChildren();
      for (const id of ['adminSectionTabs', 'adminBreadcrumbs', 'adminGlobalSearchResults']) document.getElementById(id)?.replaceChildren();
      for (const id of ['adminWorkspaceHeading', 'adminWorkspaceDescription']) { const node = document.getElementById(id); if (node) node.textContent = ''; }
      const form = document.getElementById('adminGlobalSearch'); if (form) form.onsubmit = null;
      const input = document.getElementById('adminGlobalSearchInput'); if (input) input.value = '';
      const results = document.getElementById('adminGlobalSearchResults'); if (results) results.hidden = true;
      const identity = document.getElementById('adminConsoleIdentity'); if (identity) identity.textContent = ''; if (shell()) shell().hidden = true;
    }
  });
})();
