// Collection membership is never an access credential. The content endpoint checks each open.
(function(){
  'use strict';
  const labels={
    buyRead:['Buy and read','구매하고 읽기','購入して読む','购买并阅读','شراء وقراءة'],
    episodePrice:['Price','회차 가격','価格','价格','السعر'],
    purchasing:['Confirming purchase…','구매 확인 중…','購入を確認中…','正在确认购买…','جارٍ تأكيد الشراء…'],
    quoteError:['Check access and price before trying again.','열람권과 가격을 다시 확인해 주세요.','閲覧権と価格を再確認してください。','请重新确认阅读权限和价格。','تحقق من حق القراءة والسعر قبل المحاولة مجددًا.'],
    retryQuote:['Check again','다시 확인','再確認','重新确认','تحقق مجددًا'],
    free:['Free for members','회원 무료','会員無料','会员免费','مجاني للأعضاء'],
    locked:['Not purchased','미구매','未購入','未购买','غير مشترى'],
    nextGuide:['Next episode','다음 회차','次の話','下一章','الفصل التالي'],
    last:['You’ve reached the latest public episode.','현재 공개된 마지막 회차입니다.','公開中の最新話です。','已读至最新公开章节。','وصلت إلى آخر فصل منشور.'],
    compare:['Remaining purchase','남은 회차 구매','残りの購入','购买剩余章节','شراء الفصول المتبقية'],
    dismiss:['Not interested','관심 없음','興味なし','不感兴趣','غير مهتم'],
    resetPicks:['Restore hidden suggestions','제외한 추천 모두 복원','非表示のおすすめを戻す','恢复隐藏的推荐','استعادة الاقتراحات المخفية'],
    undo:['Undo','실행 취소','元に戻す','撤销','تراجع'],
    libraryLink:['My library','내 서재','本棚','我的书架','مكتبتي'],
    newFavorites:['New in works you follow','관심 작품 새 회차','お気に入りの新着','关注作品更新','جديد الأعمال المتابَعة'],
    alerts:['Work alerts','작품 알림','作品通知','作品通知','إشعارات العمل'],
    on:['On','켜짐','オン','开启','مفعلة'],off:['Off','꺼짐','オフ','关闭','متوقفة'],
    favorites:['Following','관심 작품','お気に入り','关注作品','المتابَعة'],
    updates:['New & unread','미열람 신간','未読の新着','未读更新','جديد لم يُقرأ'],
    alertTab:['Alert settings','알림 설정','通知設定','通知设置','إعدادات الإشعارات'],
    resume:['Continue','이어보기','続きを読む','继续阅读','متابعة القراءة'],
    folder:['Folder','폴더','フォルダー','文件夹','المجلد'],
    folders:['All folders','모든 폴더','すべてのフォルダー','全部文件夹','كل المجلدات'],
    loose:['Unfiled','미분류','未分類','未分类','بلا مجلد'],
    organize:['Organize','폴더 정리','整理','整理','تنظيم'],
    name:['New or existing folder','새 폴더 또는 기존 폴더 이름','新規または既存の名前','新建或已有文件夹名','اسم مجلد جديد أو موجود'],
    save:['Save','저장','保存','保存','حفظ'],
    remove:['Move to unfiled','미분류로 이동','未分類に移動','移至未分类','إزالة من المجلد'],
    rename:['Rename or merge','이름 변경·합치기','名前変更・統合','重命名或合并','تغيير الاسم أو الدمج'],
    emptyFolder:['Remove folder, keep works','작품을 유지하고 폴더 삭제','作品を残して削除','删除文件夹并保留作品','حذف المجلد والاحتفاظ بالأعمال'],
    confirmFolder:['Move all works to Unfiled?','모든 작품을 미분류로 이동할까요?','すべて未分類に移動しますか？','全部移至未分类？','نقل جميع الأعمال إلى غير المصنفة؟'],
    unfollow:['Unfollow','관심 해제','お気に入り解除','取消关注','إلغاء المتابعة'],
    confirmStop:['Unfollow? Purchases and their alert settings stay.','관심 등록을 해제할까요? 구매와 소장 알림 설정은 유지됩니다.','解除しますか？購入とその通知設定は残ります。','取消关注？购买及其通知设置保留。','إلغاء المتابعة؟ تبقى المشتريات وإعدادات إشعاراتها.'],
    followHelp:['Save works with the heart. Reading a work starts new episode alerts.','하트로 관심 작품에 저장합니다. 읽기 시작한 작품은 새 회차 알림을 받습니다.','ハートでお気に入りに保存できます。読み始めた作品の新着通知が届きます。','点爱心收藏作品。开始阅读后即可收到新章节通知。','احفظ الأعمال بالقلب. تبدأ إشعارات الفصول الجديدة عند القراءة.'],
    freshHelp:['Episodes released since you followed or bought the work, with no saved reading activity. Opening a notification does not clear this count.','관심 등록 또는 첫 구매 이후 발행된 회차 중 읽기 기록이 없는 회차입니다. 알림을 읽어도 이 수는 유지됩니다.','登録・購入後に公開され、読書記録がない話です。通知の既読とは別です。','关注或购买后发布且无阅读记录的章节。阅读通知不影响计数。','فصول صدرت بعد المتابعة أو الشراء بلا سجل قراءة. قراءة الإشعار لا تغير العدد.'],
    settings:['Manage new episode alerts for works you’re reading. Follow an author for new works.','읽고 있는 작품별로 새 회차 알림을 설정하세요. 작가를 팔로우하면 신작 알림을 받습니다.','読んでいる作品の更新通知を設定できます。作者をフォローすると新作が通知されます。','设置正在阅读的作品的新章节通知。关注作者即可收到新作通知。','اختر إشعارات الفصول الجديدة للأعمال التي تقرؤها. تابع المؤلف لتصلك أعماله الجديدة.'],
    picks:['Based on favorites, purchases and recent reads','관심·구매·최근 독서 기반 추천','お気に入り・購入・最近の読書から','根据关注、购买和近期阅读推荐','بناءً على المتابعة والمشتريات والقراءة الأخيرة'],
    latest:['Latest','최신 회차','最新話','最新章节','أحدث فصل'],
    search:['Title or author','제목 또는 작가','タイトル・作者','书名或作者','العنوان أو المؤلف'],
    apply:['Apply','적용','適用','应用','تطبيق'],
    sort:['Sort by','정렬','並び順','排序','ترتيب'],
    recent:['Work number ↓','작품 번호순 ↓','作品番号順 ↓','作品编号 ↓','رقم العمل ↓'],
    title:['Title','제목순','タイトル順','按标题','العنوان'],
    most:['Most owned episodes','소장 회차 많은 순','所蔵話数順','收藏章节最多','الأكثر اقتناءً'],
    from:['From (KST)','시작일 (한국 시간)','開始日 (韓国時間)','开始日期 (韩国时间)','من (توقيت كوريا)'],
    to:['Through (KST)','종료일 (한국 시간)','終了日 (韓国時間)','结束日期 (韩国时间)','حتى (توقيت كوريا)'],
    dates:['Check the date range.','날짜 범위를 확인하세요.','期間を確認してください。','请检查日期范围。','تحقق من التواريخ.'],
    csv:['Download CSV','CSV 내려받기','CSVを保存','下载 CSV','تنزيل CSV'],
    topup:['Top up points','포인트 충전','ポイントをチャージ','充值积分','شحن النقاط'],
    all:['Purchased','구매 작품','購入作品','已购作品','المشتريات'],
    complete:['Complete sets','전권 소장','全巻購入','已购全本','مجموعات كاملة'],
    partial:['Partial sets','부분 소장','一部購入','部分购买','مجموعات جزئية'],
    reading:['Reading','읽는 중','読書中','阅读中','قيد القراءة'],
    finished:['Finished','완독','読了','已读完','مكتملة القراءة'],
    restricted:['Unavailable','열람 제한','閲覧制限','暂不可读','غير متاح'],
    books:['My books','내 작품 목록','本棚','我的书架','كتبي'],
    purchases:['Purchases','구매 내역','購入履歴','购买记录','سجل الشراء'],
    ledger:['Point history','포인트 장부','ポイント履歴','积分明细','سجل النقاط'],
    lastPayment:['Latest payment','최근 결제','直近の決済','最近付款','آخر دفعة'],
    episodePurchase:['Episode purchase','회차 구매','エピソード購入','章节购买','شراء فصل'],
    noPayment:['No payments yet.','아직 결제 내역이 없습니다.','決済履歴はありません。','暂无付款记录。','لا توجد مدفوعات بعد.'],
    paymentError:['Could not load payments or balance. Reopen to retry.','결제 내역과 잔액을 불러오지 못했습니다. 다시 펼쳐 주세요.','決済履歴と残高を取得できません。もう一度開いてください。','无法获取付款记录和余额，请重新展开。','تعذّر تحميل الدفعات والرصيد. أعد فتح القسم للمحاولة.'],
    close:['Close','닫기','閉じる','关闭','إغلاق'],
    moreTools:['More library tools','서재 관리 도구 더 보기','その他の本棚ツール','更多书架工具','أدوات المكتبة الأخرى'],
    balance:['Balance','잔액','残高','余额','الرصيد'],
    read:['Read','읽은 회차','既読','已读','تمت القراءة'],
    unavailable:['Some purchased episodes are unavailable. Your purchase record is retained.','일부 구매 회차의 열람이 제한되어 있습니다. 구매 기록은 유지됩니다.','一部の購入話は閲覧できません。購入記録は保持されます。','部分已购章节暂不可读，购买记录已保留。','بعض الفصول المشتراة غير متاحة. يظل سجل الشراء محفوظًا.'],
    support:['Contact support','열람 문의','お問い合わせ','联系支持','تواصل مع الدعم'],
    missing:['Buy remaining episodes','미소장 회차 전체 구매','未購入話をまとめて購入','购买全部未购章节','شراء الفصول المتبقية'],
    confirm:['Confirm purchase','구매 확정','購入を確定','确认购买','تأكيد الشراء'],
    cancel:['Cancel','취소','キャンセル','取消','إلغاء'],
    change:['Check the latest selection and price before confirming.','대상 회차와 금액을 다시 확인해 주세요.','対象と価格を再確認してください。','请重新确认章节和价格。','راجع الفصول والسعر من جديد.'],
    done:['Purchase complete','구매 완료','購入完了','购买成功','تم الشراء'],
    loading:['Loading…','조회 중…','読み込み中…','加载中…','جارٍ التحميل…'],
    none:['No matching records.','해당 내역이 없습니다.','該当する履歴がありません。','暂无记录。','لا توجد نتائج.'],
    credit:['Top-up','충전','チャージ','充值','شحن'],
    adjustment:['Adjustment','잔액 조정','調整','调整','تسوية'],
    refund:['Refund','환불','返金','退款','استرداد'],
    episodes:['Episodes','회차','話数','章节','الفصول'],
    rules:['Finished means you’ve read at least 90% of each published episode in a completed work.','완결작의 공개 회차를 각각 90% 이상 읽으면 완독으로 표시합니다.','完結作品の各話を90%以上読むと読了となります。','已完结作品的每一章都读完至少 90% 即为读完。','يكتمل الكتاب المنتهي عند قراءة 90٪ على الأقل من كل فصل منشور.'],

    shelf:['Purchased works','구매한 작품','購入した作品','已购作品','الأعمال المشتراة'],
    full:['Complete collection','전권 소장','全巻購入済み','已购全本','المجموعة كاملة'],
    purchased:['Purchased','구매 완료','購入済み','已购买','تم الشراء'],
    continueReading:['Continue reading','이어읽기','続きを読む','继续阅读','متابعة القراءة'],
    hasRead:['Read','읽음','既読','已读','تمت القراءة'],
    owned:['Purchased · Read again','구매 완료 · 다시 읽기','購入済み · 再読','已购买 · 重读','تم الشراء · اقرأ مجددًا'],
    count:['Paid episodes owned','소장한 유료 회차','購入済みの有料話','已购付费章节','الفصول المدفوعة المملوكة'],
    rent:['Rental active','대여 중','レンタル中','租阅中','مستأجر'],
    empty:['No purchased works available yet.','현재 열람 가능한 구매 작품이 없습니다.','閲覧できる購入作品はありません。','暂无可阅读的已购作品。','لا توجد أعمال مشتراة متاحة للقراءة.'],
    more:['Show more','더 보기','もっと見る','查看更多','عرض المزيد'],
    retry:['Retry loading purchases','구매 내역 다시 조회','購入履歴を再読み込み','重新加载购买记录','إعادة تحميل المشتريات'],
    after:['Balance after purchase','구매 후 잔액','購入後の残高','购买后余额','الرصيد بعد الشراء'],
    short:['Additional points needed','부족한 포인트','不足ポイント','还需积分','النقاط المطلوبة'],
    next:['New episode price from','예정 회차 단가 적용 시각','新料金の適用日時','新单价生效时间','موعد تطبيق السعر الجديد'],
    help:['Read purchased episodes again on any device with the same account at no extra charge.','같은 계정으로 로그인하면 다른 기기에서도 구매한 회차를 추가 차감 없이 다시 읽을 수 있습니다.','同じアカウントなら別の端末でも購入済みの話を追加料金なしで再読できます。','使用同一账号，可在其他设备免费重读已购章节。','يمكنك إعادة قراءة الفصول المشتراة على أي جهاز بالحساب نفسه دون رسوم إضافية.']
  };
  const locale=()=>window.ReaderI18n?.locale?.()||'en';
  const t=k=>labels[k][['en','ko','ja','zh','ar'].indexOf(locale().split('-')[0])]||labels[k][0];
  const owner=()=>window.WebNovelsAuth?.getActor()?.userId;
  const enabled=()=>window.WEBNOVELS_CONFIG?.episodeEntitlementsEnabled===true;
  function add(parent,tag,value,cls){
    const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;parent.append(el);return el;
  }
  function summary(w){return (w.complete?t('full')+' · ':'')+t('count')+' '+w.owned+' / '+w.paid;}
  function notice(box,policy){
    const next=policy?.upcoming;
    if(next)add(box,'p',t('next')+' '+new Date(next.at).toLocaleString(locale(),{timeZoneName:'short'})+' · '+next.points+'P','collection-note');
  }
  function cost(balance,price){
    const left=Number(balance)-Number(price);
    return t(left<0?'short':'after')+' '+Math.abs(left).toLocaleString(locale())+'P';
  }
  const endpoint='/api/v2/entitlements/collection';
  let homeTurn=0,endTurn=0,endObserver;
  function progress(parent,w){
    if(!w?.paid)return;
    const block=add(parent,'div','','ownership-meter');
    const label=summary(w);
    add(block,'strong',label,w.complete?'collection-label':'');
    const bar=add(block,'progress','');
    bar.max=w.paid;bar.value=w.owned;bar.setAttribute('aria-label',label);
    add(block,'span',num(Math.floor(100*w.owned/w.paid))+'%');
  }
  function suggestions(box,valid,visible){
    let turn=0;
    async function render(undo){
      const ticket=++turn,current=()=>valid()&&turn===ticket;
      const data=await window.WebNovelsAuth.api('/api/v2/entitlements/suggestions');
      if(!current())return;
      box.replaceChildren();box.hidden=!visible()||(!data?.works?.length&&!data?.hiddenCount&&!undo);
      if(!data?.works?.length&&!data?.hiddenCount&&!undo)return;
      add(box,'h3',t('picks'));
      const status=add(box,'span','','pick-status');status.setAttribute('role','status');
      const controls=add(box,'div','','pick-controls');
      let saving=false;
      function choice(parent,label,payload,name){
        const btn=action(parent,label,async()=>{
          if(!current()||saving)return;
          saving=true;btn.disabled=true;
          try{
            await window.WebNovelsAuth.api('/api/v2/entitlements/suggestion-choice',{method:'POST',body:JSON.stringify(payload)});
            if(!current())return;
            await render(payload.hide?payload.workId:null);
            if(valid())box.querySelector?.('button,a')?.focus();
          }catch{if(current())status.textContent=t('retry');}
          finally{saving=false;btn.disabled=false;}
        });
        if(name)btn.setAttribute('aria-label',label+' · '+name);
      }
      if(undo)choice(controls,t('undo'),{workId:undo,hide:false});
      if(data.hiddenCount)choice(controls,t('resetPicks')+' ('+num(data.hiddenCount)+')',{restoreAll:true,hide:false});
      for(const w of data.works||[]){
        const card=add(box,'article','','pick-card');
        const link=add(card,'a','');link.href='/works/'+encodeURIComponent(w.id);
        add(link,'small',w.genre).dir='auto';add(link,'strong',w.title).dir='auto';
        choice(card,t('dismiss'),{workId:w.id,hide:true},w.title);
      }
    }
    void render().catch(()=>{});
  }
  function clearHome(){
    homeTurn++;
    const box=document.getElementById('personalReaderHome');
    if(box?.id==='personalReaderHome'){box.replaceChildren();box.hidden=true;}
  }
  function home(){
    clearHome();
    const box=document.getElementById('personalReaderHome'),user=owner(),ticket=homeTurn;
    if(!box||!enabled()||!user)return;
    const current=()=>ticket===homeTurn&&owner()===user;
    const rows=add(box,'div','','personal-rows'),picks=add(box,'section','','shelf-picks');
    picks.hidden=true;box.hidden=false;
    suggestions(picks,current,()=>true);
    void window.WebNovelsAuth.api('/api/v2/entitlements/home').then(data=>{
      if(!current())return;
      for(const [key,label] of [['recent','resume'],['updates','newFavorites']]){
        if(!data[key]?.length)continue;
        const group=add(rows,'section','','personal-group');
        add(group,'h2',t(label));
        for(const w of data[key]){
          const link=add(group,'a','');link.href='/read/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.episode);
          add(link,'strong',w.title).dir='auto';
          add(link,'span','#'+num(w.episode)+' · '+(key==='recent'?num(w.percent)+'%':t('updates')+' '+num(w.unread)));
        }
      }
      if(data.updates?.length)window.DiscoveryInsights?.updates(rows);
      if(rows.children.length)add(rows,'a',t('libraryLink'),'personal-library').href='/library';
    }).catch(()=>{if(current())add(rows,'a',t('libraryLink')).href='/library';});
  }
  let refreshEnding;
  window.addEventListener?.('reader:localechange', () => refreshEnding?.());
  function ending(work, next, valid) {
    const box = document.getElementById('readerNextGuide');
    const navigate = document.getElementById('btnNextEp');
    const turn = ++endTurn, user = owner();
    endObserver?.disconnect();
    endObserver = null;
    refreshEnding = null;
    if (navigate && navigate !== box) navigate.hidden = false;
    if (!box) return;
    box.replaceChildren();
    box.hidden = !work || !enabled();
    if (box.hidden) return;
    const current = () => turn === endTurn && owner() === user && valid();
    if (!next) {
      refreshEnding = () => { if (current()) box.textContent = t('last'); };
      refreshEnding();
      return;
    }
    const n = Number(next.episodeNumber);
    const heading = add(box, 'div', '', 'reader-next-heading');
    const label = add(heading, 'small', '');
    const title = add(heading, 'strong', '');
    title.dir = 'auto';
    const details = add(box, 'div', '', 'reader-next-cost');
    const status = add(box, 'div', '', 'reader-next-status');
    status.setAttribute('role', 'status');
    const sheet = window.ReaderUnlockSheet;
    let quote, busy = false, message = '', action, caption;
    const matches = q => q && String(q.workId) === String(work.id) && Number(q.episodeNumber) === n &&
      /^[1-9]\d*$/.test(String(q.episodeId)) && (next.id == null || String(next.id) === String(q.episodeId));
    const points = amount => num(amount) + 'P';

    function refresh() {
      if (!current()) return;
      label.textContent = t('nextGuide') + ' · #' + num(n);
      title.textContent = window.ReaderI18n?.episode?.(work.id, next)?.title || next.title || quote?.episodeTitle || '';
      details.replaceChildren();
      if (quote) {
        const free = quote.freeEpisode || quote.authorOwned;
        const price = quote.own?.finalPoints;
        const costLabel = free ? t('free') : quote.accessGranted
          ? t(quote.activeGrant?.grantType === 'RENTAL_72H' ? 'rent' : 'purchased')
          : t('episodePrice') + ' ' + points(price);
        add(details, 'strong', costLabel + (free || quote.accessGranted ? ' · ' + points(0) : ''));
        if (user && !quote.authRequired && Number.isSafeInteger(quote.balance)) {
          add(details, 'span', t('balance') + ' ' + points(quote.balance));
          if (!quote.accessGranted && !free) add(details, 'span', cost(quote.balance, price));
        }
      }
      status.textContent = message ? t(message) : '';
      if (action) action.textContent = t(caption) + (caption === 'buyRead' ? ' · ' + points(quote.own.finalPoints) : '');
    }
    refreshEnding = refresh;
    function button(key, handler) {
      caption = key;
      const btn = action = add(box, 'button', '', 'btn ' + (key === 'retryQuote' ? 'btn-outline' : 'btn-primary'));
      btn.type = 'button';
      btn.onclick = () => {
        if (current() && !busy && action === btn) return handler();
      };
    }
    function present(q, notice = '') {
      if (!current()) return;
      action?.remove();
      action = null;
      if (navigate) navigate.hidden = false;
      quote = null;
      message = notice;
      const price = q?.own?.finalPoints;
      if (!matches(q) || (!q.accessGranted && !q.freeEpisode && !(Number.isSafeInteger(price) && price > 0))) {
        message = 'quoteError';
        button('retryQuote', update);
      } else {
        quote = q;
        // Navigation never becomes a payment button. Only a fresh, explicit
        // ownership action may spend the exact amount printed on that button.
        if (user && n > 2 && q.authRequired === false && q.accessGranted === false && !q.freeEpisode && !q.authorOwned &&
            q.policy?.globalPrice === true && !q.activeGrant && q.own?.eligible === true && Number.isSafeInteger(q.balance)) {
          if (navigate) navigate.hidden = true;
          if (q.balance < price) button('topup', () => sheet.navigateToWallet(q));
          else button('buyRead', () => buy(q));
        }
      }
      refresh();
    }
    async function buy(q) {
      if (q !== quote || !current() || busy) return;
      busy = true;
      action.disabled = true;
      message = 'purchasing';
      refresh();
      let result;
      try {
        result = await sheet.unlock({workId: work.id, episodeId: q.episodeId, mode: 'OWN', expectedPoints: q.own.finalPoints});
        if (!result?.unlocked) throw Error('UNCONFIRMED');
      } catch (error) {
        if (!current()) return;
        const fresh = error?.detail?.quote;
        const same = matches(fresh) && String(fresh.episodeId) === String(q.episodeId);
        if (same && fresh.accessGranted === true && ['ALREADY_OWNED','ALREADY_ACCESSIBLE'].includes(error?.code)) {
          result = fresh;
        } else {
          busy = false;
          if (error?.code === 'PRICE_CHANGED' || error?.code === 'INSUFFICIENT_POINTS') {
            if (same) present(fresh, 'change');
            else await update('change');
          } else {
            // Check the grant before retrying an uncertain network outcome.
            present(null);
          }
          return;
        }
      }
      if (!current()) return;
      if (Number.isSafeInteger(result.balance)) window.userPoints = result.balance;
      // The usual route verifies access again before retrieving any content.
      return window.openReaderDirect(work.id, n);
    }
    async function update(notice = '') {
      if (!current() || busy) return;
      endObserver?.disconnect();
      if (!sheet?.active?.()) {
        const info = await detail(work.id);
        if (current() && info) details.textContent = info.label(n) || '';
        return;
      }
      busy = true;
      if (action) action.disabled = true;
      message = 'loading';
      refresh();
      let q;
      try { q = await sheet.fetchQuote({workId:work.id, episodeNumber:n}); }
      catch { /* Keep the regular next-episode route available for a retry. */ }
      busy = false;
      present(q, notice);
    }
    refresh();
    if (typeof IntersectionObserver === 'function') {
      endObserver = new IntersectionObserver(entries => {
        if (current() && entries.some(entry => entry.isIntersecting)) void update();
      }, {rootMargin:'400px'});
      endObserver.observe(box);
    } else void update();
  }
  async function detail(id){
    if(!enabled())return null;
    const user=owner(),path=endpoint+'?workId='+encodeURIComponent(id);
    try{
      const data=user?await window.WebNovelsAuth.api(path):await fetch(path,{cache:'no-store'}).then(r=>r.ok?r.json():null);
      if(owner()!==user||!data?.policy)return null;
      const work=user && data.works?.find(w=>String(w.id)===String(id));
      const reading=user && data.reading;
      const read=new Set(Array.isArray(reading?.read)?reading.read:[]);
      const episode=reading?.resume;
      const recent=Number.isSafeInteger(episode)&&episode>0?{
        number:()=>owner()===user?episode:null,
        label:()=>t('continueReading')+' · #'+num(episode)
      }:null;
      function state(n){
        if(owner()!==user)return null;
        const grant=work?.grants?.[n];
        const kind=n<=2?'free':grant==='OWN'?'owned':grant==='RENTAL_72H'?'rental':'points';
        const access=kind==='free'?t('free'):kind==='owned'?t('purchased'):kind==='rental'?t('rent'):num(data.policy.ownPricePoints)+'P';
        return {kind,access,mark:read.has(n)?t('hasRead'):episode===n?t('resume'):''};
      }
      return {recent,state,render(box){
        if(!box)return;
        box.replaceChildren();
        if(owner()!==user)return;
        if(user)progress(box,work);
        notice(box,data.policy);
        if(user&&work)purchase(box,work,()=>owner()===user&&box.isConnected!==false,
          ()=>window.ReaderDiscovery?.detail(id,false));
      },label(n){
        const item=state(n);
        if(!item)return '';
        if(item.kind==='owned')return t('owned');
        return item.kind==='points'?t('locked')+' · '+item.access:item.access;
      }};
    }catch{return null;}
  }
  const num=n=>Number(n).toLocaleString(locale());
  function action(parent,label,handler,primary=false){
    const b=add(parent,'button',label,'btn btn-sm '+(primary?'btn-primary':'btn-outline'));
    b.type='button';b.onclick=handler;return b;
  }
  function ranges(numbers){
    const groups=[];
    for(const n of numbers){
      const last=groups.at(-1);
      if(last&&last[1]+1===n)last[1]=n;
      else groups.push([n,n]);
    }
    return groups.map(([a,b])=>a===b?num(a):num(a)+'–'+num(b)).join(', ');
  }
  function purchase(parent,w,valid,refresh){
    if(!w.firstMissing)return;
    const area=add(parent,'div','','collection-buy');
    const preview=action(area,t('missing')+(w.missing?' · '+num(w.missing):''),async()=>{
      if(!valid())return;
      preview.disabled=true;
      panel.replaceChildren();panel.hidden=false;
      const status=add(panel,'p',t('loading'));status.setAttribute('role','status');
      const close=()=>{panel.hidden=true;panel.replaceChildren();preview.disabled=false;preview.focus?.();};
      try{
        const sheet=window.ReaderUnlockSheet;
        const q=await sheet.fetchQuote({workId:w.id,episodeNumber:w.firstMissing});
        if(!valid())return;
        const b=q.bundles?.find(x=>x.kind==='BUNDLE_ALL'&&x.grantType==='OWN');
        if(String(q.workId)!==w.id||!b?.episodeCount||!b.selection||
           b.finalPoints!==b.episodeCount*q.policy.ownPricePoints)throw Error('STALE');
        status.textContent=w.title+' · '+t('episodes')+' '+num(b.episodeCount)+' × '+num(q.policy.ownPricePoints)+'P = '+num(b.finalPoints)+'P';
        if(b.episodeNumbers?.length)add(panel,'p',t('episodes')+' '+ranges(b.episodeNumbers));
        add(panel,'p',t('balance')+' '+num(q.balance)+'P · '+cost(q.balance,b.finalPoints));
        const cancel=action(panel,t('cancel'),close);
        const confirm=action(panel,t('confirm'),async()=>{
          if(!valid()||confirm.disabled)return;
          cancel.disabled=confirm.disabled=true;
          try{
            const receipt=await sheet.unlock({workId:w.id,episodeId:q.episodeId,mode:'BUNDLE',bundleKind:b.kind,
              bundleGrantType:'OWN',selection:b.selection,expectedPoints:b.finalPoints,expectedUnitPoints:q.policy.ownPricePoints});
            if(!valid())return;
            window.userPoints=receipt.balance;
            window.showToast?.(t('done')+' · '+num(receipt.pointsSpent)+'P');
            refresh();
          }catch{
            if(!valid())return;
            status.textContent=t('change');cancel.disabled=false;confirm.hidden=true;cancel.focus?.();
          }
        },true);
        confirm.disabled=q.balance<b.finalPoints;
        if(confirm.disabled){
          const link=add(panel,'a',t('topup'),'btn btn-outline btn-sm');
          link.href='/wallet';
          link.onclick=()=>{if(valid())window.PurchaseReturn?.start(w.id);};
        }
        (confirm.disabled?cancel:confirm).focus?.();
      }catch{
        if(!valid())return;
        status.textContent=t('change');action(panel,t('cancel'),close).focus?.();
      }
    });
    const panel=add(area,'div','','collection-quote');panel.hidden=true;
  }
  function csvCell(value){
    let str=String(value??'');
    if(typeof value!=='number'&&/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(str))str="'"+str;
    return '"'+str.replaceAll('"','""')+'"';
  }
  // The authenticated ledger is ordered newest first. Its current balance
  // includes adjustments and refunds, which are not purchases or deposits.
  async function latestPayment(current){
    let balance,before;
    const seen=new Set();
    do{
      const page=await window.WebNovelsAuth.api('/api/v2/entitlements/history?filter=all'+
        (before?'&before='+encodeURIComponent(before):''));
      if(!current())return null;
      if(!Array.isArray(page?.entries)||!Number.isSafeInteger(page.balance))throw Error('INVALID_HISTORY');
      if(!before)balance=page.balance;
      const row=page.entries.find(e=>e.kind==='EPISODE_SPEND'||
        e.kind==='CRYPTO_DEPOSIT_CREDIT'||e.kind==='ADMIN_UNMATCHED_CREDIT');
      if(row){
        if(!Number.isSafeInteger(row.delta)||!Number.isFinite(Date.parse(row.at)))throw Error('INVALID_PAYMENT');
        return {balance,row};
      }
      before=page.next;
      if(before&&(typeof before!=='string'||seen.has(before)))throw Error('INVALID_CURSOR');
      seen.add(before);
    }while(before);
    return {balance,row:null};
  }

  function paymentSummary(box,drawer,active){
    let revision=0;
    async function update(){
      const request=++revision;
      if(!active())return;
      box.replaceChildren();
      box.hidden=!drawer.open;
      box.setAttribute('aria-busy',String(drawer.open));
      if(!drawer.open)return;
      const current=()=>request===revision&&drawer.open&&active();
      box.textContent=t('loading');
      try{
        const data=await latestPayment(current);
        if(!current()||!data)return;
        const {balance,row}=data;
        box.replaceChildren();
        const payment=add(box,'div','','library-last-payment');
        add(payment,'span',t('lastPayment'),'library-payment-label');
        if(!row)add(payment,'strong',t('noPayment'));
        else{
          const purchase=row.kind==='EPISODE_SPEND';
          const name=add(payment,'strong',purchase?(row.title||t('episodePurchase')):t('credit'));
          name.dir='auto';
          const meta=add(payment,'div','','library-payment-meta');
          if(purchase&&row.episode)add(meta,'span','#'+num(row.episode));
          else if(purchase&&row.quantity>1)add(meta,'span',t('episodes')+' × '+num(row.quantity));
          add(meta,'bdi',(row.delta>0?'+':'')+num(row.delta)+'P').dir='ltr';
          const date=new Date(row.at);
          add(meta,'time',date.toLocaleString(locale(),{dateStyle:'medium',timeStyle:'short'})).dateTime=date.toISOString();
        }
        const points=add(box,'div','','library-balance');
        add(points,'span',t('balance'),'library-payment-label');
        add(points,'bdi',num(balance)+'P').dir='ltr';
      }catch{
        if(current())box.textContent=t('paymentError');
      }finally{
        if(current())box.setAttribute('aria-busy','false');
      }
    }
    drawer.hidden=false;
    drawer.ontoggle=update;
    if(drawer.open)void update();
    return update;
  }

  let showAlerts=null,showFavorites=null;
  function library(valid){
    showAlerts=showFavorites=null;
    const summary=document.getElementById('readerCollection');
    const drawer=document.getElementById('libraryPurchases');
    const manager=document.getElementById('libraryManager');
    const shortcut=document.getElementById('libraryManageFavorites');
    for(const node of [summary,manager]){
      if(node){node.replaceChildren();node.hidden=true;}
    }
    if(drawer){drawer.hidden=true;drawer.ontoggle=null;}
    if(shortcut){shortcut.hidden=true;shortcut.onclick=null;}
    const user=owner();
    if(!enabled()||!user)return;
    const active=()=>valid()&&user===owner();
    void window.ReaderNotifications?.load?.().catch(()=>{});
    const refresh=summary&&drawer?paymentSummary(summary,drawer,active):null;
    if(!manager)return;
    // Advanced tools mount only on an explicit management action, outside the payment summary.
    let turn=0;
    function open(target){
      if(!active())return;
      const seq=++turn;
      manager.replaceChildren();manager.hidden=false;
      const header=add(manager,'div','','library-manager-heading');
      add(header,'h2',t(target==='alerts'?'alertTab':target==='favorites'?'organize':target));
      action(header,t('close'),()=>{
        if(!active()||seq!==turn)return;
        ++turn;manager.replaceChildren();manager.hidden=true;
        (target==='alerts'?document.getElementById('notificationsManage'):shortcut)?.focus?.();
      });
      const box=add(manager,'div','');
      management(box,()=>active()&&seq===turn,target,refresh);
      manager.scrollIntoView?.({block:'start'});
      header.querySelector?.('button')?.focus?.({preventScroll:true});
    }
    showAlerts=()=>open('alerts');
    showFavorites=()=>open('favorites');
    if(shortcut){
      shortcut.hidden=false;shortcut.textContent=t('organize');
      shortcut.onclick=showFavorites;
    }
    if(window.location?.search&&new URLSearchParams(window.location.search).get('filter')==='updates')open('updates');
  }
  function management(box,active,initial,refresh){
    const alertsOnly=initial==='alerts';
    const extra=add(box,'details','','library-extra-tools');
    extra.hidden=alertsOnly;
    add(extra,'summary',t('moreTools'));
    const modes=add(extra,'div','','collection-filters');
    const filters=add(extra,'div','','collection-filters');
    function field(parent,key,type){
      const label=add(parent,'label',t(key));
      const input=add(label,type==='select'?'select':'input','');
      if(type!=='select')input.type=type;
      return input;
    }
    const tools=add(box,'form','','shelf-tools');
    const search=field(tools,'search','search'),sort=field(tools,'sort','select');
    search.maxLength=100;
    for(const [value,key] of [['recent','recent'],['title','title'],['owned','most']])add(sort,'option',t(key)).value=value;
    let selected=null,names=[];
    const organizer=add(box,'section','','favorite-tools');
    const picker=field(organizer,'folder','select');
    picker.onchange=()=>{selected=picker.value==='*'?null:picker.value.slice(1);load(true);};
    const manage=add(organizer,'div','');
    function folderEditor(parent,w,current){
      const bulk=!w,previous=bulk?selected:w.folder;
      const details=add(parent,'details','','folder-editor');
      const summary=add(details,'summary',bulk?t('organize'):t('folder')+' · '+(previous||t('loose')));
      if(w)summary.setAttribute('aria-label',summary.textContent+' · '+w.title);
      const form=add(details,'form','','shelf-tools');
      const input=field(form,'name','text');
      input.dir='auto';
      input.maxLength=40;input.required=true;input.value=previous||'';
      if(names.length){
        const existing=field(form,'folder','select');
        add(existing,'option','—').value='';
        for(const name of names)add(existing,'option',name).value=name;
        existing.onchange=()=>{input.value=existing.value;input.focus?.();};
      }
      const save=add(form,'button',t(bulk?'rename':'save'),'btn btn-primary');
      save.type='submit';
      const clear=action(form,t(bulk?'emptyFolder':'remove'),()=>{
        if(!bulk||window.confirm(t('confirmFolder')))void apply('');
      });
      clear.hidden=!previous;
      const message=add(details,'p','');message.setAttribute('role','status');
      form.onsubmit=e=>{e.preventDefault();if(input.value.trim())void apply(input.value.trim());};
      async function apply(folder){
        if(!current()||save.disabled)return;
        if(bulk&&folder!==previous&&names.includes(folder)&&!window.confirm(t('rename')+' · '+previous+' → '+folder+'?'))return;
        save.disabled=clear.disabled=true;
        try{
          await window.WebNovelsAuth.api('/api/v2/entitlements/folder',{
            method:'POST',body:JSON.stringify(bulk?{previous,folder}:{workId:w.id,folder})
          });
          if(!current())return;
          if(bulk||selected!==null)selected=folder;
          await load(true);
          if(active())picker.focus?.();
        }catch{if(current())message.textContent=t('retry');}
        finally{save.disabled=clear.disabled=false;}
      }
    }
    function renderFolders(data,current){
      names=data.folders||[];
      picker.disabled=false;picker.replaceChildren();manage.replaceChildren();
      add(picker,'option',t('folders')).value='*';
      add(picker,'option',t('loose')).value=':';
      for(const name of names)add(picker,'option',name).value=':'+name;
      if(selected&&!names.includes(selected)){selected=null;void load(true);return false;}
      picker.value=selected===null?'*':':'+selected;
      if(selected)folderEditor(manage,null,current);
      return true;
    }
    const dates=add(box,'form','','shelf-tools');
    const start=field(dates,'from','date'),end=field(dates,'to','date');
    for(const form of [tools,dates]){
      add(form,'button',t('apply'),'btn btn-outline').type='submit';
      form.onsubmit=e=>{e.preventDefault();load(true);};
    }
    sort.onchange=()=>load(true);
    search.onsearch=()=>{if(!search.value)load(true);};
    const download=action(dates,t('csv'),exportHistory);
    const hint=add(box,'p','','collection-note');
    const status=add(box,'p','','collection-status');status.setAttribute('role','status');
    const list=add(box,'div','');
    let mode='books',filter=initial,cursor=null,turn=0;
    const more=action(box,t('more'),()=>load(false));
    const picks=add(box,'section','','shelf-picks');picks.hidden=true;
    let started=false;
    function startCollection(){
      if(started||!active())return;
      started=true;
      if(!alertsOnly&&window.WebNovelsAuth?.api)suggestions(picks,active,()=>mode==='books'&&filter!=='alerts');
      void load(true);
    }
    const tabs=['books','purchases','ledger'].map(key=>[key,action(modes,t(key),()=>{mode=key;load(true);})]);
    const choices=['all','favorites','updates','alerts','complete','partial','reading','finished','restricted'].map(key=>[key,action(filters,t(key==='alerts'?'alertTab':key),()=>{filter=key;load(true);})]);
    function support(parent,id,receipt){
      action(parent,t('support'),()=>{if(active())window.BetaSupport?.open({purchaseWork:id,receipt,subject:t('support')});});
    }
    function book(w,current,price){
      const item=add(list,'article','','collection-entry');
      const link=add(item,w.title?'a':'div','','collection-work');
      if(w.title)link.href='/works/'+encodeURIComponent(w.id);
      add(link,'strong',w.title||t('restricted')+' #'+w.id).dir='auto';
      if(typeof w.alerts==='boolean'&&w.resume){
        const toggle=action(item,'',async()=>{
          if(!current()||toggle.disabled)return;
          toggle.disabled=true;
          try{
            const result=await window.WebNovelsAuth.api('/api/v2/entitlements/alerts',{
              method:'POST',body:JSON.stringify({workId:w.id,enabled:!w.alerts})
            });
            if(!current())return;
            w.alerts=result.enabled;paint();
          }catch{if(current())status.textContent=t('retry');}
          finally{toggle.disabled=false;}
        });
        function paint(){
          toggle.textContent=t('alerts')+' · '+t(w.alerts?'on':'off');
          toggle.setAttribute('aria-label',t('alerts')+' · '+(w.title||'#'+w.id));
          toggle.setAttribute('aria-pressed',String(w.alerts));
        }
        paint();
      }
      if(filter==='alerts'){
        if(w.author)add(link,'small',w.author).dir='auto';
        return;
      }
      if(w.paid)progress(link,w);
      if(w.total)add(link,'span',t(w.finished?'finished':'read')+' '+w.read+' / '+w.total);
      if(w.author)add(link,'small',w.author).dir='auto';
      if(w.resume&&w.title){
        const resume=add(item,'a',t('resume')+' · #'+w.resume+' ('+num(w.percent)+'%)','btn btn-primary btn-sm');
        resume.setAttribute('aria-label',resume.textContent+' · '+w.title);
        resume.href='/read/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.resume);
      }
      if(w.firstNew&&w.unread&&w.title){
        const fresh=add(item,'a',t('updates')+' '+num(w.unread)+' · #'+w.firstNew,'btn btn-outline btn-sm fresh-episodes');
        fresh.setAttribute('aria-label',fresh.textContent+' · '+w.title);
        fresh.href='/read/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.firstNew);
      }
      if(w.favorite&&w.title&&filter==='favorites'){
        folderEditor(item,w,current);
        if(window.ReaderHub?.active?.()){
          const stop=action(item,t('unfollow'),async()=>{
            if(!current()||stop.disabled||!window.confirm(t('confirmStop')))return;
            stop.disabled=true;
            try{
              await window.ReaderHub.change('favorite',{workId:String(w.id)},{enabled:false});
              if(!current())return;
              const refresh=window.ReaderLibrary?.render?.();
              if(refresh){showFavorites?.();await refresh;}
              else await load(true);
            }catch{if(current())status.textContent=t('retry');}
            finally{stop.disabled=false;}
          });
          stop.setAttribute('aria-label',t('unfollow')+' · '+w.title);
        }
      }
      if(w.latest&&w.title){
        add(item,'a',t('latest')+' · #'+w.latest,'btn btn-outline btn-sm').href='/read/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.latest);
      }
      if(w.firstOwned){
        const open=add(item,'a',t('owned')+' · #'+w.firstOwned,'btn btn-outline btn-sm');
        open.href='/read/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.firstOwned);
      }
      if(w.restricted){
        add(item,'p',t('unavailable')+' ('+w.restricted+')','collection-note');
        support(item,w.id);
      }
      // The shelf already knows the missing count. Avoid a quote request per book.
      if(w.finished&&w.missing>0&&price){
        const estimate=add(item,'p','','collection-note');
        price.then(unit=>{
          if(current()&&Number.isSafeInteger(unit)&&unit>0)
            estimate.textContent=t('compare')+' · '+num(w.missing)+' × '+num(unit)+'P = '+num(w.missing*unit)+'P';
        });
      }
      purchase(item,w,current,()=>{load(true);void refresh?.();});
    }
    function entry(row){
      const item=add(list,'article','','collection-entry');
      const spend=row.kind==='EPISODE_SPEND';
      const title=spend?(row.title||t('purchases')+(row.workId?' #'+row.workId:'')):(row.kind==='REFUND_DEBIT'?t('refund'):row.kind.includes('CREDIT')?t('credit'):t('adjustment'));
      const name=add(item,spend&&row.title?'a':'strong',title,'collection-title');name.dir='auto';
      if(spend&&row.title)name.href=row.episode?'/read/'+row.workId+'/'+row.episode:'/works/'+row.workId;
      if(spend)add(item,'span',row.episode?'#'+row.episode:t('episodes')+' × '+num(row.quantity));
      add(item,'strong',(row.delta>0?'+':'')+num(row.delta)+'P');
      add(item,'span',t('balance')+' '+num(row.balance)+'P');
      add(item,'time',new Date(row.at).toLocaleString(locale(),{timeZone:'Asia/Seoul'})+' KST').dateTime=row.at;
      if(spend)support(item,row.workId,row.id);
    }
    let path='';
    function queryPath(){
      const param=(key,val)=>val?'&'+key+'='+encodeURIComponent(val):'';
      if(mode==='books')return 'shelf?filter='+filter+(filter==='favorites'&&selected!==null?'&folder='+encodeURIComponent(selected):'')+param('q',search.value?.trim())+param('sort',sort.value==='recent'?'':sort.value);
      return 'history?filter='+(mode==='ledger'?'all':'purchases')+param('from',start.value)+param('to',end.value);
    }
    async function exportHistory(){
      if(!active()||mode==='books'||download.disabled)return;
      if(start.value&&end.value&&start.value>end.value){status.textContent=t('dates');return;}
      const seq=turn,route=queryPath(),seen=new Set(),lines=['UTC,Type,Work ID,Title,Episode,Quantity,Points,Balance,Receipt'];
      const current=()=>active()&&turn===seq&&route===queryPath();
      download.disabled=true;
      try{
        let next=null;
        do{
          const page=await window.WebNovelsAuth.api('/api/v2/entitlements/'+route+(next?'&before='+encodeURIComponent(next):''));
          if(!current())return;
          for(const e of page.entries){
            lines.push([new Date(e.at).toISOString(),e.kind,e.workId,e.title,e.episode,e.kind==='EPISODE_SPEND'?e.quantity:'',e.delta,e.balance,e.id].map(csvCell).join(','));
          }
          next=page.next;
          if(seen.has(next))throw Error('cursor');
          seen.add(next);
        }while(next);
        const url=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
        try{
          const a=document.createElement('a');a.href=url;a.download='webnovels-'+mode+'.csv';a.click();
        }finally{setTimeout(()=>URL.revokeObjectURL(url),30000);}
      }catch{if(current())status.textContent=t('retry');}
      finally{if(seq===turn)download.disabled=false;}
    }
    async function load(reset){
      if(!active())return;
      if(reset){turn++;cursor=null;list.replaceChildren();manage.replaceChildren();picker.disabled=true;}
      const seq=turn,current=()=>active()&&seq===turn;
      const books=mode==='books';
      for(const [key,b] of tabs)b.setAttribute('aria-pressed',String(key===mode));
      for(const [key,b] of choices)b.setAttribute('aria-pressed',String(key===filter));
      tools.hidden=alertsOnly||!books;filters.hidden=!books;dates.hidden=books;
      picks.hidden=filter==='alerts'||!books||!picks.children.length;
      organizer.hidden=!books||filter!=='favorites';
      hint.textContent=!books?'':filter==='favorites'?t('followHelp'):filter==='updates'?t('freshHelp'):filter==='alerts'?t('settings'):t('help')+' '+t('rules');
      if(reset){
        download.disabled=false;path=queryPath();
        if(!books&&start.value&&end.value&&start.value>end.value){
          status.textContent=t('dates');more.hidden=true;box.setAttribute('aria-busy','false');return;
        }
      }
      more.disabled=true;more.hidden=true;status.textContent=t('loading');
      box.setAttribute('aria-busy','true');
      try{
        const data=await window.WebNovelsAuth.api('/api/v2/entitlements/'+path+(cursor?'&before='+encodeURIComponent(cursor):''));
        if(!current())return;
        if(books&&Number.isSafeInteger(data.unreadTotal)){
          const updates=choices.find(([key])=>key==='updates')[1];
          updates.textContent=t('updates')+' · '+num(data.unreadTotal);
        }
        if(!cursor&&books&&filter==='favorites'&&!renderFolders(data,current))return;
        const rows=books?data.works:data.entries;
        const sample=books&&filter!=='alerts'&&rows.find(w=>w.finished&&w.missing>0);
        const price=sample?window.WebNovelsAuth.api(endpoint+'?workId='+encodeURIComponent(sample.id))
          .then(q=>q?.policy?.globalPrice?q.policy.ownPricePoints:null).catch(()=>null):null;
        for(const row of rows)books?book(row,current,price):entry(row);
        status.textContent=[books?'':t('balance')+' '+num(data.balance)+'P',!cursor&&!rows.length?t('none'):''].filter(Boolean).join(' · ');
        cursor=data.next;more.hidden=!cursor;more.textContent=t('more');
      }catch{if(current()){status.textContent=t('retry');more.hidden=false;more.textContent=t('retry');}}
      finally{if(current()){more.disabled=false;box.setAttribute('aria-busy','false');}}
    }
    startCollection();
  }
  function clearLabels(){
    showAlerts=showFavorites=null;
    clearHome();ending(null);
    window.ReaderDiscovery?.clearReading?.();
  }
  // A history snapshot can predate a purchase on another device or a sign-out.
  window.addEventListener?.('pageshow',event=>{
    if(event.persisted&&/^\/(library|works|read)(\/|$)/.test(window.location.pathname))window.location.reload();
  });
  window.ReaderCollection=Object.freeze({home,clearHome,ending,detail,library,showAlerts:()=>showAlerts?.(),cost,notice,clearLabels,help:()=>t('help')});
})();
