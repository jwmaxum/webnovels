// Collection membership is never an access credential. The content endpoint checks each open.
(function(){
  'use strict';
  const labels={
    chooseWorks:['Select works','작품 선택','作品を選択','选择作品','اختر الأعمال'],
    showFolder:['Show folder','폴더별 보기','フォルダー別に表示','查看文件夹','عرض المجلد'],
    destination:['Save to','저장할 폴더','保存先','保存到','حفظ في'],
    newFolder:['New folder','새 폴더','新しいフォルダー','新建文件夹','مجلد جديد'],
    newName:['Folder name','폴더 이름','フォルダー名','文件夹名称','اسم المجلد'],
    invalidFolder:['Enter a folder name of 1–40 characters.','폴더 이름을 1~40자로 입력하세요.','フォルダー名は1〜40文字で入力してください。','请输入 1 到 40 个字符的文件夹名称。','أدخل اسم مجلد من حرف واحد إلى 40 حرفًا.'],
    filed:['Saved','저장했습니다','保存しました','已保存','تم الحفظ'],
    saving:['Saving…','저장 중…','保存中…','保存中…','جارٍ الحفظ…'],
    retrySelected:['Some works were not saved. Retry the selected works.','저장하지 못한 작품만 선택되어 있습니다. 다시 저장해 주세요.','保存できなかった作品を選択しています。もう一度保存してください。','未保存的作品仍已选中，请再次保存。','تعذّر حفظ بعض الأعمال. أعد حفظ الأعمال المحددة.'],
    saveError:['Could not save. Please try again.','저장하지 못했습니다. 다시 시도해 주세요.','保存できませんでした。もう一度お試しください。','无法保存，请重试。','تعذّر الحفظ. حاول مجددًا.'],
    loadError:['Could not load the list.','목록을 불러오지 못했습니다.','一覧を取得できませんでした。','无法加载列表。','تعذّر تحميل القائمة.'],
    retryList:['Retry','다시 시도','再試行','重试','إعادة المحاولة'],
    buyRead:['Buy and read','구매하고 읽기','購入して読む','购买并阅读','شراء وقراءة'],
    episodePrice:['Price','회차 가격','価格','价格','السعر'],
    purchasing:['Confirming purchase…','구매 확인 중…','購入を確認中…','正在确认购买…','جارٍ تأكيد الشراء…'],
    quoteError:['Check access and price before trying again.','열람권과 가격을 다시 확인해 주세요.','閲覧権と価格を再確認してください。','请重新确认阅读权限和价格。','تحقق من حق القراءة والسعر قبل المحاولة مجددًا.'],
    retryQuote:['Check again','다시 확인','再確認','重新确认','تحقق مجددًا'],
    free:['Free for members','회원 무료','会員無料','会员免费','مجاني للأعضاء'],
    locked:['Not purchased','미구매','未購入','未购买','غير مشترى'],
    nextGuide:['Next episode','다음 회차','次の話','下一章','الفصل التالي'],
    last:['You’ve reached the latest public episode.','현재 공개된 마지막 회차입니다.','公開中の最新話です。','已读至最新公开章节。','وصلت إلى آخر فصل منشور.'],
    dismiss:['Not interested','관심 없음','興味なし','不感兴趣','غير مهتم'],
    resetPicks:['Restore hidden suggestions','제외한 추천 모두 복원','非表示のおすすめを戻す','恢复隐藏的推荐','استعادة الاقتراحات المخفية'],
    undo:['Undo','실행 취소','元に戻す','撤销','تراجع'],
    libraryLink:['My library','내 서재','本棚','我的书架','مكتبتي'],
    newFavorites:['New in favorites','관심 작품 새 회차','お気に入りの新着','收藏作品更新','جديد المفضلة'],
    homeEpisode:['Episode {n}','{n}화','第{n}話','第{n}章','الحلقة {n}'],
    newCount:['{n} new','새 회차 {n}개','新着{n}話','更新 {n} 章','جديد · {n}'],
    favoritesLink:['Favorites','관심 작품','お気に入り','收藏作品','المفضلة'],
    launches:['New from authors you follow','구독 작가 신작','フォロー中の作家の新作','关注作家的新作','جديد المؤلفين الذين تتابعهم'],
    followingLink:['Following','구독 작가','フォロー中','关注的作家','المؤلفون المتابَعون'],
    upcoming:['Next releases','다음 공개 일정','次回の更新','下次更新','الإصدارات القادمة'],
    weekly:['Weekly','연재','毎週','每周','أسبوعيًا'],
    scheduled:['Scheduled','공개 예정','公開予定','定时发布','مجدول'],
    estimated:['Estimated','예상','更新予想','预计','متوقع'],
    editTaste:['Genre preferences','추천 장르 설정','ジャンル設定','推荐偏好','تفضيلات الأنواع'],
    tasteHint:['Show these genres first. Leave all unchecked for automatic picks.','선택한 장르를 먼저 추천합니다. 모두 해제하면 자동 추천으로 돌아갑니다.','選んだジャンルを優先します。すべて外すと自動でおすすめします。','优先推荐所选类型。全部取消后恢复自动推荐。','نعرض الأنواع المحددة أولًا. ألغِ كل الخيارات للعودة إلى التوصيات التلقائية.'],
    clearTaste:['Clear selection','모두 해제','すべて外す','全部取消','إلغاء تحديد الكل'],
    noPicks:['Choose genres or start reading to find new works here.','장르를 선택하거나 작품을 읽으면 이곳에서 새 작품을 추천합니다.','ジャンルを選ぶか作品を読むと、おすすめが表示されます。','选择类型或开始阅读，发现更多作品。','اختر أنواعًا أو ابدأ القراءة لاكتشاف أعمال جديدة.'],
    emptyTaste:['No new matches yet. Try adding a genre.','아직 새 추천작이 없습니다. 장르를 추가해 보세요.','新しい候補はありません。ジャンルを追加してみてください。','暂无新的匹配作品。请尝试添加其他类型。','لا توجد اقتراحات جديدة بعد. جرّب إضافة نوع آخر.'],
    whyPreferred:['You chose {genre}','직접 선택한 장르 · {genre}','選択したジャンル · {genre}','你选择了{genre}','اخترت هذا النوع · {genre}'],
    whyReading:['You read {genre}','읽은 작품과 같은 장르 · {genre}','読んだ作品と同じジャンル · {genre}','与你读过的作品同类 · {genre}','من قراءاتك · {genre}'],
    whyFavorite:['{genre} is in your favorites','관심 작품과 같은 장르 · {genre}','お気に入りと同じジャンル · {genre}','与收藏作品同类 · {genre}','من أنواع أعمالك المفضلة · {genre}'],
    whyOwned:['Like {genre} in your library','보유 회차와 같은 장르 · {genre}','本棚の作品と同じジャンル · {genre}','与你书架中的作品同类 · {genre}','من أنواع أعمال مكتبتك · {genre}'],
    lastVisit:['Last read','마지막 열람','前回読んだ話','上次阅读','آخر قراءة'],
    unreadEpisode:['Unread','미열람','未読','未读','لم يُقرأ'],
    partialEpisode:['Reading','읽는 중','読書中','阅读中','قيد القراءة'],
    finishedCount:['Episodes read','읽은 회차','既読の話数','已读章节','الفصول المقروءة'],
    unownedList:['Episodes not purchased','미구매 회차','未購入の話','未购章节','فصول غير مشتراة'],
    yourWork:['Your work','내 작품','自分の作品','我的作品','عملك'],
    similar:['More like this','이 작품과 비슷한 작품','この作品に似た作品','相似作品','أعمال مشابهة'],
    commonTag:['Shared keywords','공통 키워드','共通のキーワード','共同关键词','كلمات مشتركة'],
    seriesEnd:['End of the series','완결 회차입니다','最終話です','已读至大结局','نهاية السلسلة'],
    relatedError:['Could not load similar works.','비슷한 작품을 불러오지 못했습니다.','似た作品を読み込めませんでした。','无法加载相似作品。','تعذّر تحميل الأعمال المشابهة.'],
    homeError:['Could not load your reading list.','독서 목록을 불러오지 못했습니다.','読書リストを読み込めませんでした。','无法加载阅读列表。','تعذّر تحميل قائمة القراءة.'],
    alerts:['Work alerts','작품 알림','作品通知','作品通知','إشعارات العمل'],
    on:['On','켜짐','オン','开启','مفعلة'],off:['Off','꺼짐','オフ','关闭','متوقفة'],
    updates:['New & unread','미열람 신간','未読の新着','未读更新','جديد لم يُقرأ'],
    alertTab:['Alert settings','알림 설정','通知設定','通知设置','إعدادات الإشعارات'],
    resume:['Continue','이어보기','続きを読む','继续阅读','متابعة القراءة'],
    folders:['All folders','모든 폴더','すべてのフォルダー','全部文件夹','كل المجلدات'],
    loose:['Unfiled','미분류','未分類','未分类','بلا مجلد'],
    organize:['Organize','폴더 정리','整理','整理','تنظيم'],
    save:['Save','저장','保存','保存','حفظ'],
    settings:['Manage new episode alerts for works you’re reading. Follow an author for new works.','읽고 있는 작품별로 새 회차 알림을 설정하세요. 작가를 팔로우하면 신작 알림을 받습니다.','読んでいる作品の更新通知を設定できます。作者をフォローすると新作が通知されます。','设置正在阅读的作品的新章节通知。关注作者即可收到新作通知。','اختر إشعارات الفصول الجديدة للأعمال التي تقرؤها. تابع المؤلف لتصلك أعماله الجديدة.'],
    picks:['For you','맞춤 추천','あなたへのおすすめ','为你推荐','اقتراحات لك'],
    topup:['Top up points','포인트 충전','ポイントをチャージ','充值积分','شحن النقاط'],
    lastPayment:['Latest payment','최근 결제','直近の決済','最近付款','آخر دفعة'],
    episodePurchase:['Episode purchase','회차 구매','エピソード購入','章节购买','شراء فصل'],
    noPayment:['No payments yet.','아직 결제 내역이 없습니다.','決済履歴はありません。','暂无付款记录。','لا توجد مدفوعات بعد.'],
    paymentError:['Could not load payments or balance. Reopen to retry.','결제 내역과 잔액을 불러오지 못했습니다. 다시 펼쳐 주세요.','決済履歴と残高を取得できません。もう一度開いてください。','无法获取付款记录和余额，请重新展开。','تعذّر تحميل الدفعات والرصيد. أعد فتح القسم للمحاولة.'],
    close:['Close','닫기','閉じる','关闭','إغلاق'],
    balance:['Balance','잔액','残高','余额','الرصيد'],
    missing:['Buy remaining episodes','미소장 회차 전체 구매','未購入話をまとめて購入','购买全部未购章节','شراء الفصول المتبقية'],
    confirm:['Confirm purchase','구매 확정','購入を確定','确认购买','تأكيد الشراء'],
    cancel:['Cancel','취소','キャンセル','取消','إلغاء'],
    change:['Check the latest selection and price before confirming.','대상 회차와 금액을 다시 확인해 주세요.','対象と価格を再確認してください。','请重新确认章节和价格。','راجع الفصول والسعر من جديد.'],
    done:['Purchase complete','구매 완료','購入完了','购买成功','تم الشراء'],
    loading:['Loading…','조회 중…','読み込み中…','加载中…','جارٍ التحميل…'],
    none:['No matching records.','해당 내역이 없습니다.','該当する履歴がありません。','暂无记录。','لا توجد نتائج.'],
    credit:['Top-up','충전','チャージ','充值','شحن'],
    episodes:['Episodes','회차','話数','章节','الفصول'],

    full:['Complete collection','전권 소장','全巻購入済み','已购全本','المجموعة كاملة'],
    purchased:['Purchased','구매 완료','購入済み','已购买','تم الشراء'],
    continueReading:['Continue reading','이어읽기','続きを読む','继续阅读','متابعة القراءة'],
    hasRead:['Read','읽음','既読','已读','تمت القراءة'],
    owned:['Purchased · Read again','구매 완료 · 다시 읽기','購入済み · 再読','已购买 · 重读','تم الشراء · اقرأ مجددًا'],
    count:['Paid episodes owned','소장한 유료 회차','購入済みの有料話','已购付费章节','الفصول المدفوعة المملوكة'],
    rent:['Rental active','대여 중','レンタル中','租阅中','مستأجر'],
    more:['Show more','더 보기','もっと見る','查看更多','عرض المزيد'],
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
  function homeLink(parent, path, label, cls, current) {
    const link = add(parent, 'a', label, cls);
    link.href = path;
    link.onclick = event => {
      if (!current()) { event?.preventDefault(); return; }
      if (!window.navigateTo || event?.defaultPrevented || event?.ctrlKey || event?.metaKey ||
          event?.shiftKey || event?.altKey || event?.button > 0) return;
      event?.preventDefault();
      window.navigateTo(path);
    };
    return link;
  }
  function homeCover(link, work) {
    const image = add(link, 'img', '', 'personal-cover');
    image.alt = '';
    image.width = 48;
    image.height = 72;
    image.decoding = 'async';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    const fallback = '/images/cover-placeholder.png';
    const source = window.getWorkCover?.(work) || fallback;
    if (source !== fallback) image.onerror = () => { image.onerror = null; image.src = fallback; };
    image.src = source;
  }
  const episodeText = n => t('homeEpisode').replace('{n}', num(n));
  const freshText = work => t('newCount').replace('{n}', num(work.unread));
  const genreLabels = {
    romance:'romance', fantasy:'fantasy', 'slice of life':'sliceOfLife',
    adventure:'adventure', mystery:'mystery', horror:'horror'
  };
  function genreName(code) {
    const key = 'static.' + genreLabels[code];
    const translated = window.ReaderI18n?.t?.(key);
    return translated && translated !== key ? translated : code[0].toUpperCase() + code.slice(1);
  }
  function renderRelease(info, schedule) {
    const {at,estimated,weekdays,zone} = schedule;
    if (weekdays.length) {
      // The author's calendar uses Sunday = 0. Format in its declared zone.
      const format = new Intl.DateTimeFormat(locale(), {weekday:'short', timeZone:'UTC'});
      const days = weekdays.map(d => format.format(Date.UTC(2023,0,1+d)));
      add(info, 'span', t('weekly') + ' · ' + days.join(' · '), 'personal-weekdays');
    }
    const date = new Intl.DateTimeFormat(locale(), {
      timeZone:zone, month:'short', day:'numeric', weekday:'short', hour:'numeric', minute:'2-digit'
    }).format(new Date(at));
    const line = add(info, 'time', t(estimated ? 'estimated' : 'scheduled') + ' · ' + date + ' ', 'personal-release');
    line.dateTime = at;
    add(line, 'bdi', zone === 'UTC' ? 'UTC' : 'KST');
  }

  function genreEditor(section, controls, selected, commit) {
    const caption = t('editTaste') + (selected.length ? ' (' + num(selected.length) + ')' : '');
    const toggle = action(controls, caption, () => show(panel.hidden));
    const panel = add(section, 'div', '', 'taste-panel');
    panel.id = 'homeGenreEditor';
    panel.hidden = true;
    toggle.setAttribute('aria-controls', panel.id);
    toggle.setAttribute('aria-expanded', 'false');
    const group = add(panel, 'fieldset', '', 'taste-options');
    add(group,'legend',t('tasteHint'));
    const inputs = Object.keys(genreLabels).map(code => {
      const label = add(group, 'label', '');
      const input = add(label,'input','');
      input.type = 'checkbox';
      input.value = code;
      input.checked = selected.includes(code);
      add(label, 'span', genreName(code));
      return input;
    });
    const actions = add(panel, 'div', '', 'taste-actions');
    const error = add(panel,'div','','taste-error');
    error.setAttribute('role','alert');
    const save = action(actions, t('save'), async () => {
      const genres = inputs.filter(input => input.checked).map(input => input.value);
      error.textContent = '';
      group.disabled = save.disabled = cancel.disabled = clear.disabled = toggle.disabled = true;
      try { await commit(genres); }
      catch { error.textContent = t('saveError'); }
      finally { group.disabled = save.disabled = cancel.disabled = clear.disabled = toggle.disabled = false; }
    }, true);
    const cancel = action(actions, t('cancel'), () => show(false));
    const clear = action(actions, t('clearTaste'), () => { for (const input of inputs) input.checked = false; });
    function show(open) {
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (!open) {
        error.textContent = '';
        for (const input of inputs) input.checked = selected.includes(input.value);
        toggle.focus?.();
      }
    }
    panel.onkeydown = event => {
      if (event.key === 'Escape' && !save.disabled) { event.preventDefault(); show(false); }
    };
    return toggle;
  }
  function homeCard(grid, work, key, current) {
    const pick = key === 'works', fresh = key === 'updates' || work.episode === work.newEpisode;
    const card = add(grid, 'article', '', 'personal-card');
    const path = key === 'recent' || key === 'updates'
      ? '/read/' + work.id + '/' + work.episode : '/works/' + work.id;
    const link = homeLink(card, path, '', 'personal-work', current);
    homeCover(link, work);
    const info = add(link, 'div', '', 'personal-info');
    const title = work.localization?.locale === locale() && work.localization.title || work.title;
    const heading = add(info, 'h3', title);
    heading.dir = 'auto';
    if (work.localization?.locale === locale()) heading.lang = work.localization.locale;
    if (pick) {
      const reasons = {preferred:'whyPreferred', favorite:'whyFavorite', owned:'whyOwned', reading:'whyReading'};
      const genre = genreName(work.genre);
      const reason = reasons[work.reason];
      add(info, 'span', reason ? t(reason).replace('{genre}', genre) : genre, 'personal-genre');
    } else if (key === 'launches') {
      add(info,'bdi',work.author,'personal-pen');
      const when = new Intl.DateTimeFormat(locale(), {month:'short',day:'numeric'}).format(new Date(work.releasedAt));
      add(info,'time',when,'personal-debut').dateTime = work.releasedAt;
    } else if (key === 'upcoming') {
      renderRelease(info, work.schedule);
    } else {
      const episode = episodeText(work.episode);
      const meta = fresh ? episode + ' · ' + freshText(work) : episode + ' · ' + num(work.percent) + '%';
      add(info, 'span', meta, fresh ? 'personal-new' : 'personal-position');
      if (!fresh) {
        const bar = add(info, 'progress', '');
        bar.max = 100;
        bar.value = work.percent;
        bar.setAttribute('aria-hidden', 'true');
      }
      if (work.schedule) renderRelease(info, work.schedule);
      if (!fresh && work.newEpisode) {
        const label = freshText(work) + ' · ' + episodeText(work.newEpisode);
        const jump = homeLink(card, '/read/' + work.id + '/' + work.newEpisode, label, 'personal-jump', current);
        jump.setAttribute('aria-label', label + ' · ' + title);
      }
    }
    return {card, title};
  }
  function clearHome(){
    homeTurn++;
    const box=document.getElementById('personalReaderHome');
    if(box?.id==='personalReaderHome'){box.replaceChildren();box.hidden=true;box.removeAttribute?.('aria-busy');}
  }
  function home(undo = null, refocus = false, savedGenres = false) {
    clearHome();
    const box = document.getElementById('personalReaderHome'), user = owner(), ticket = homeTurn;
    const language = locale();
    const current = () => ticket === homeTurn && owner() === user && locale() === language &&
      window.WebNovelsAuth?.getActor()?.reader?.status === 'ACTIVE' && (!window.currentActiveView || window.currentActiveView === 'view-home');
    if (!box || !enabled() || !user || !current()) return;
    box.setAttribute('aria-busy', 'true');
    let saving = false;
    function choice(parent, label, payload, status, name) {
      const button = action(parent, label, async () => {
        if (!current() || saving) return;
        saving = true;
        button.disabled = true;
        try {
          await window.WebNovelsAuth.api('/api/v2/entitlements/suggestion-choice', {method:'POST',body:JSON.stringify(payload)});
          if (current()) await home(payload.hide ? payload.workId : null, true);
        } catch {
          if (current()) status.textContent = t('saveError');
        } finally { saving = false; button.disabled = false; }
      });
      if (name) button.setAttribute('aria-label', label + ' · ' + name);
    }
    const url = '/api/v2/entitlements/home?locale=' + encodeURIComponent(language);
    return window.WebNovelsAuth.api(url).then(data => {
      if (!current()) return;
      const used = new Set();
      let toggle;
      const groups = [['recent','continueReading'], ['updates','newFavorites'], ['upcoming','upcoming'],
        ['launches','launches'], ['works','picks']];
      for (const [key,label] of groups) {
        const picks = key === 'works';
        const items = (data[key] || []).filter(w => !used.has(w.id) && used.add(w.id));
        if (!items.length && !picks) continue;
        const section = add(box, 'section', '', 'personal-group');
        const header = add(section, 'div', '', 'personal-heading');
        const heading = add(header, 'h2', t(label));
        heading.id = 'personal-' + key;
        section.setAttribute('aria-labelledby', heading.id);
        let status;
        if (picks) {
          const controls = add(header, 'div', '', 'pick-controls');
          status = add(section, 'div', '', 'pick-status');
          status.setAttribute('role', 'status');
          if (undo) choice(controls, t('undo'), {workId:undo,hide:false}, status);
          if (data.hiddenCount) choice(controls, t('resetPicks') + ' (' + num(data.hiddenCount) + ')', {restoreAll:true,hide:false}, status);
          toggle = genreEditor(section,controls,data.genres || [],async genres => {
            if (!current() || saving) return;
            saving = true;
            try {
              await window.WebNovelsAuth.api('/api/v2/entitlements/home-genres', {method:'POST',body:JSON.stringify({genres})});
              if (current()) await home(null, true, true);
            } finally { saving = false; }
          });
          if (savedGenres) status.textContent = t('filed');
          if (!items.length) add(section,'p',t(data.genres?.length ? 'emptyTaste' : 'noPicks'),'taste-empty');
        } else if (key === 'launches') {
          homeLink(header, '/library/authors', t('followingLink'), 'personal-library', current);
        } else if (key === 'recent') {
          homeLink(header, '/library', t('libraryLink'), 'personal-library', current);
        } else if (key === 'updates') {
          homeLink(header, '/library/favorites', t('favoritesLink'), 'personal-library', current);
        }
        if (!items.length) continue;
        const grid = add(section, 'div', '', 'personal-grid');
        for (const work of items) {
          const {card,title} = homeCard(grid, work, key, current);
          if (picks) choice(card,t('dismiss'),{workId:work.id,hide:true},status,title);
        }
      }
      box.hidden = !box.children.length;
      if (savedGenres) toggle?.focus?.();
      else if (refocus) box.querySelector?.('.pick-controls button, .personal-card button, .personal-work')?.focus();
    }).catch(() => {
      if (!current()) return;
      box.replaceChildren();
      box.hidden = false;
      const status = add(box, 'div', '', 'personal-retry');
      add(status,'span',t('homeError')).setAttribute('role','status');
      const retry = action(status,t('retryList'),() => { if (current()) return home(undo,true); });
      homeLink(status, '/library', t('libraryLink'), 'personal-library', current);
      if (refocus) retry.focus?.();
    }).finally(() => { if (current()) box.setAttribute('aria-busy','false'); });
  }
  let refreshEnding, refreshSimilar, similarObserver;
  window.addEventListener?.('reader:localechange', () => {
    refreshEnding?.();
    refreshSimilar?.();
  });

  // This shelf is independent of the CMS selection and the purchase quote.
  function similarAtEnd(box, guide, work, next, current, user) {
    let request = 0, reached = false;
    async function load() {
      if (!current()) return;
      reached = true;
      similarObserver?.disconnect();
      const ticket = ++request, language = locale();
      const active = () => current() && ticket === request && language === locale();
      const url = '/api/v2/entitlements/related?workId=' + encodeURIComponent(work.id) +
        '&locale=' + encodeURIComponent(language);
      box.replaceChildren();
      box.hidden = true;
      try {
        const data = user ? await window.WebNovelsAuth.api(url)
          : await fetch(url,{cache:'no-store'}).then(r => r.ok ? r.json() : null);
        if (!active()) return;
        if (!data?.works) throw Error('NO_RELATED_DATA');
        if (!next) {
          guide.replaceChildren();
          add(guide,'strong',t(data.finished ? 'seriesEnd' : 'last'));
          if (data.schedule && !data.finished) renderRelease(add(guide,'div','','journey-calendar'),data.schedule);
        }
        if (!data.works.length) return;
        const heading = add(box,'h2',t('similar'));
        heading.id = 'readerSimilarTitle';
        box.setAttribute('aria-labelledby',heading.id);
        const grid = add(box,'div','','personal-grid');
        const editorial = new Set(Array.from(document.querySelectorAll?.('#readerRecommendGrid a') || [],
          link => link.getAttribute('href')));
        const options = data.works.filter(item => String(item.id) !== String(work.id));
        // Prefer titles not already shown in the editor selection, without changing its order.
        options.sort((a,b) => Number(editorial.has('/works/' + a.id)) - Number(editorial.has('/works/' + b.id)));
        for (const item of options.slice(0,4)) {
          const card = add(grid,'article','','personal-card');
          const link = homeLink(card,'/works/' + item.id,'','personal-work',active);
          homeCover(link,item);
          const info = add(link,'div','','personal-info');
          const localized = item.localization?.locale === language && item.localization.title;
          const name = add(info,'h3',localized || item.title);
          name.dir = 'auto';
          if (localized) name.lang = language;
          add(info,'span',item.genre ? genreName(item.genre) : t('commonTag'),'personal-genre');
        }
        box.hidden = !grid.children.length;
      } catch {
        if (!active()) return;
        box.replaceChildren();
        box.hidden = false;
        box.removeAttribute?.('aria-labelledby');
        const error = add(box,'div','','personal-retry');
        add(error,'span',t('relatedError')).setAttribute('role','status');
        action(error,t('retryList'),load);
      }
    }
    refreshSimilar = () => { if (reached) void load(); };
    if (typeof IntersectionObserver !== 'function') { void load(); return; }
    similarObserver = new IntersectionObserver(entries => {
      if (!reached && entries.some(entry => entry.isIntersecting)) void load();
    }, {rootMargin:'240px'});
    similarObserver.observe(guide);
  }
  function ending(work, next, valid) {
    const box = document.getElementById('readerNextGuide');
    const navigate = document.getElementById('btnNextEp');
    const turn = ++endTurn, user = owner();
    endObserver?.disconnect();
    endObserver = null;
    refreshEnding = refreshSimilar = null;
    similarObserver?.disconnect();
    similarObserver = null;
    const similar = document.getElementById('readerSimilar');
    if (similar?.id === 'readerSimilar') { similar.replaceChildren(); similar.hidden = true; }
    if (navigate && navigate !== box) navigate.hidden = false;
    if (!box) return;
    box.replaceChildren();
    box.hidden = !work || !enabled();
    if (box.hidden) return;
    const current = () => turn === endTurn && owner() === user && valid();
    if (!next) {
      refreshEnding = () => { if (current()) box.textContent = t(work.isCompleted ? 'seriesEnd' : 'last'); };
      refreshEnding();
    }
    if (similar?.id === 'readerSimilar') similarAtEnd(similar,box,work,next,current,user);
    if (!next) return;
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
      catch { /* Keep the regular next-episode route available for a retry. */ q=null; }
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
  function journeySummary(box, id, reading, count, current, finished) {
    if (reading.resume) {
      const label = t('lastVisit') + ' · ' + episodeText(reading.resume);
      homeLink(box, '/read/' + id + '/' + reading.resume, label, 'journey-last', current);
    }
    if (!finished || !reading.total) return;
    const meter = add(box, 'div', '', 'ownership-meter journey-read');
    const label = t('finishedCount') + ' ' + num(count) + ' / ' + num(reading.total);
    add(meter, 'strong', label);
    const bar = add(meter, 'progress', '');
    bar.max = reading.total;
    bar.value = count;
    bar.setAttribute('aria-label', label);
    add(meter, 'span', num(Math.floor(count * 100 / reading.total)) + '%');
    if (reading.unowned?.length) {
      const missing = add(box, 'div', '', 'journey-missing');
      const episodes = ranges(reading.unowned);
      const label = t('unownedList') + ' (' + num(reading.unowned.length) + ')';
      if (episodes.length > 48) {
        const expand = add(missing, 'details', '');
        add(expand, 'summary', label);
        add(expand, 'bdi', episodes);
      } else {
        add(missing, 'strong', label);
        add(missing, 'bdi', episodes);
      }
    }
  }
  async function detail(id) {
    if (!enabled()) return null;
    const user = owner(), path = endpoint + '?workId=' + encodeURIComponent(id);
    const current = () => owner() === user;
    try {
      const data = user ? await window.WebNovelsAuth.api(path)
        : await fetch(path,{cache:'no-store'}).then(r => r.ok ? r.json() : null);
      if (!current() || !data?.policy) return null;
      const work = user && data.works?.find(w => String(w.id) === String(id));
      const reading = user && data.reading;
      const read = new Set(reading?.read || []);
      const last = reading?.resume;
      const target = reading?.positions?.[last] === 100 && reading.next ? reading.next : last;
      const recent = Number.isSafeInteger(target) && target > 0 ? {
        number: () => current() ? target : null,
        label: () => t('continueReading') + ' · #' + num(target)
      } : null;
      function state(n) {
        if (!current()) return null;
        const grant = work?.grants?.[n];
        const kind = n <= 2 || reading?.author ? 'free' : grant === 'OWN' ? 'owned' : grant === 'RENTAL_72H' ? 'rental' : 'points';
        const access = reading?.author ? t('yourWork') : kind === 'free' ? t('free') : kind === 'owned' ? t('purchased')
          : kind === 'rental' ? t('rent') : num(data.policy.ownPricePoints) + 'P';
        if (!reading) return {kind,access,mark:'',status:''};
        const percent = reading.positions?.[n];
        const status = n === last ? 'last' : read.has(n) ? 'read' : percent != null ? 'partial' : 'unread';
        const mark = read.has(n) ? t('hasRead') : percent != null ? t('partialEpisode') + ' ' + num(percent) + '%'
          : n === last ? '' : t('unreadEpisode');
        return {kind,access,status,mark:n === last ? [t('lastVisit'),mark].filter(Boolean).join(' · ') : mark};
      }
      return {recent,state,last,author:reading?.author===true,render(box, release) {
        box?.replaceChildren();
        release?.replaceChildren();
        if (!current()) return;
        if (release && !data.finished && data.schedule) renderRelease(release, data.schedule);
        if (!box) return;
        if (reading && (data.finished || target !== last)) journeySummary(box,id,reading,read.size,current,data.finished);
        if (user && !reading?.author) progress(box,work);
        notice(box,data.policy);
        if (user && work && !reading?.author) purchase(box,work,() => current() && box.isConnected !== false,
          () => window.ReaderDiscovery?.detail(id,false));
      },label(n) {
        const item = state(n);
        if (!item) return '';
        if (item.kind === 'owned') return t('owned');
        return item.kind === 'points' ? t('locked') + ' · ' + item.access : item.access;
      }};
    } catch { return null; }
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
  }

  let showAlerts = null;
  function resetFolders() {
    const panel = document.getElementById('libraryFavoriteOrganizer');
    const shortcut = document.getElementById('libraryManageFavorites');
    if (panel) { panel.hidden = true; panel.replaceChildren(); }
    if (shortcut) {
      shortcut.hidden = true;
      shortcut.disabled = false;
      shortcut.setAttribute('aria-expanded','false');
      shortcut.onclick = null;
    }
    for (const id of ['libraryFavoriteSearchArea','libraryFavoritesList']) {
      const node = document.getElementById(id);
      if (node) node.hidden = false;
    }
  }

  function library(valid) {
    showAlerts = null;
    resetFolders();
    const summary = document.getElementById('readerCollection');
    const drawer = document.getElementById('libraryPurchases');
    const manager = document.getElementById('libraryManager');
    const organizer = document.getElementById('libraryFavoriteOrganizer');
    const shortcut = document.getElementById('libraryManageFavorites');
    for (const node of [summary,manager]) {
      if (node) { node.replaceChildren(); node.hidden = true; }
    }
    if (drawer) { drawer.hidden = true; drawer.ontoggle = null; }
    const user = owner();
    if (!enabled() || !user) return;
    const active = () => valid() && user === owner();
    void window.ReaderNotifications?.load?.().catch(()=>{});
    if (summary && drawer) paymentSummary(summary, drawer, active);

    if (manager) showAlerts = () => {
      if (!active()) return;
      manager.replaceChildren();
      const header = add(manager, 'div', '', 'library-manager-heading');
      manager.hidden = false;
      const current = () => active() && !manager.hidden && manager.children[0] === header;
      add(header, 'h2', t('alertTab'));
      const close = action(header, t('close'), () => {
        if (!current()) return;
        manager.replaceChildren();
        manager.hidden = true;
        document.getElementById('notificationsManage')?.focus?.();
      });
      workAlerts(manager, current);
      manager.scrollIntoView?.({block:'start'});
      close.focus?.({preventScroll:true});
    };

    if (shortcut && organizer) {
      organizer.setAttribute('aria-label',t('organize'));
      let generation = 0;
      shortcut.hidden = false;
      shortcut.textContent = t('organize');
      shortcut.onclick = () => {
        if (!active() || shortcut.disabled) return;
        const turn = ++generation, open = organizer.hidden;
        shortcut.textContent = t(open ? 'close' : 'organize');
        shortcut.setAttribute('aria-expanded', String(open));
        for (const id of ['libraryFavoriteSearchArea','libraryFavoritesList']) {
          const node = document.getElementById(id);
          if (node) node.hidden = open;
        }
        organizer.replaceChildren();
        organizer.hidden = !open;
        if (open) favoriteFolders(organizer, shortcut, () => active() && turn === generation && !organizer.hidden);
      };
    }
  }

  // Read one private shelf page at a time. Neither panel loads payments or recommendations.
  function shelfPages(box, active, filter, row, firstPage) {
    const status = add(box,'p','','collection-status');
    status.setAttribute('role','status');
    const list = add(box,'div','','shelf-page');
    const more = action(box,t('more'),()=>load(false));
    let revision = 0, cursor = null, folder = null;
    async function load(reset, selected = folder) {
      if (!active() || (!reset && more.disabled)) return;
      if (reset) {
        revision++;
        folder = selected;
        cursor = null;
        list.replaceChildren();
      }
      const ticket = revision;
      const current = () => active() && ticket === revision;
      more.disabled = true;
      more.hidden = true;
      status.textContent = t('loading');
      box.setAttribute('aria-busy','true');
      try {
        const path = '/api/v2/entitlements/shelf?filter=' + filter +
          (folder === null ? '' : '&folder=' + encodeURIComponent(folder)) +
          (cursor ? '&before=' + encodeURIComponent(cursor) : '');
        const data = await window.WebNovelsAuth.api(path);
        if (!current()) return;
        if (!cursor) firstPage?.(data.folders || [],folder);
        for (const work of data.works) {
          if (work.title && work.id) row(list,work,current,status);
        }
        cursor = data.next;
        status.textContent = list.children.length ? '' : t('none');
        more.hidden = !cursor;
        more.textContent = t('more');
      } catch {
        if (!current()) return;
        status.textContent = t('loadError');
        more.textContent = t('retryList');
        more.hidden = false;
      } finally {
        if (current()) { more.disabled = false; box.setAttribute('aria-busy','false'); }
      }
    }
    return selected => load(true,selected);
  }

  function workAlerts(box, active) {
    add(box,'p',t('settings'),'collection-note');
    const load = shelfPages(box,active,'alerts',(list,work,current,status) => {
      if (typeof work.alerts !== 'boolean' || !work.resume) return;
      const item = add(list,'article','','collection-entry');
      const link = add(item,'a','','collection-work');
      link.href = '/works/' + encodeURIComponent(work.id);
      add(link,'strong',work.title).dir = 'auto';
      if (work.author) add(link,'small',work.author).dir = 'auto';
      const toggle = action(item,'',async () => {
        if (!current() || toggle.disabled) return;
        toggle.disabled = true;
        try {
          const result = await window.WebNovelsAuth.api('/api/v2/entitlements/alerts',{
            method:'POST', body:JSON.stringify({workId:work.id,enabled:!work.alerts})
          });
          if (!current()) return;
          work.alerts = result.enabled;
          paint();
          status.textContent = '';
        } catch { if (current()) status.textContent = t('saveError'); }
        finally { toggle.disabled = false; }
      });
      function paint() {
        toggle.textContent = t('alerts') + ' · ' + t(work.alerts ? 'on' : 'off');
        toggle.setAttribute('aria-label', t('alerts') + ' · ' + work.title);
        toggle.setAttribute('aria-pressed', String(work.alerts));
      }
      paint();
    });
    void load(null);
  }

  function favoriteFolders(box, shortcut, active) {
    const rows = new Map();
    const selected = new Set();
    let saving = false;
    const field = (parent, key, tag) => {
      const label = add(parent,'label',t(key));
      const input = add(label,tag,'');
      input.dir = 'auto';
      return input;
    };
    const toolbar = add(box,'div','','folder-toolbar');
    const filter = field(toolbar,'showFolder','select');
    filter.disabled = true;
    const checklist = add(box,'fieldset','','folder-checklist');
    add(checklist,'legend',t('chooseWorks'));
    const form = add(box,'form','','folder-save');
    const destination = field(form,'destination','select');
    const name = field(form,'newName','input');
    name.type = 'text';
    name.autocomplete = 'off';
    name.maxLength = 40;
    const save = add(form,'button','','btn btn-primary');
    save.type = 'submit';
    const message = add(box,'p','','folder-status');
    message.setAttribute('role','status');

    function target() {
      return destination.value === '+' ? name.value.trim() : destination.value.slice(1);
    }
    function sync() {
      const create = destination.value === '+';
      name.parentNode.hidden = !create;
      name.required = create;
      save.textContent = t('save') + ' (' + num(selected.size) + ')';
      save.disabled = saving || !selected.size || !destination.value || (create && !target());
    }
    const load = shelfPages(checklist, active, 'favorites', (list,work,current) => {
      const id = String(work.id);
      if (work.favorite !== true || rows.has(id)) return;
      const label = add(list,'label','','folder-work');
      const check = add(label,'input','');
      check.type = 'checkbox';
      check.value = id;
      add(label,'strong',work.title).dir = 'auto';
      const folder = add(label,'span',work.folder || t('loose'));
      folder.dir = 'auto';
      rows.set(id,{check,folder});
      check.onchange = () => {
        if (!current() || saving) return;
        if (check.checked) selected.add(id);
        else selected.delete(id);
        message.textContent = '';
        sync();
      };
    }, (names,folder) => {
      filter.replaceChildren();
      destination.replaceChildren();
      add(filter,'option',t('folders')).value = '*';
      add(filter,'option',t('loose')).value = ':';
      add(destination,'option',t('newFolder')).value = '+';
      for (const label of names) {
        for (const select of [filter,destination]) add(select,'option',label).value = ':' + label;
      }
      add(destination,'option',t('loose')).value = ':';
      filter.value = folder === null ? '*' : ':' + folder;
      destination.value = '+';
      filter.disabled = false;
      sync();
    });
    function browse() {
      if (!active() || saving) return;
      selected.clear();
      rows.clear();
      message.textContent = '';
      sync();
      return load(filter.value === '*' ? null : filter.value.slice(1));
    }
    filter.onchange = browse;
    destination.onchange = name.oninput = () => { message.textContent = ''; sync(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!active() || saving || !selected.size || !destination.value) return;
      const folder = target();
      if ((destination.value === '+' && !folder) || folder.length > 40 || /[\x00-\x1f\x7f]/.test(folder)) {
        message.textContent = t('invalidFolder');
        return;
      }
      saving = true;
      shortcut.disabled = filter.disabled = checklist.disabled = destination.disabled = name.disabled = true;
      sync();
      message.textContent = t('saving');
      // The authenticated endpoint files one existing favorite at a time.
      // Only failed choices remain selected for retry.
      for (const workId of [...selected]) {
        if (!active()) return;
        try {
          await window.WebNovelsAuth.api('/api/v2/entitlements/folder',{
            method:'POST',body:JSON.stringify({workId,folder})
          });
          if (!active()) return;
          const row = rows.get(workId);
          row.check.checked = false;
          row.folder.textContent = folder || t('loose');
          selected.delete(workId);
        } catch { if (!active()) return; }
      }
      saving = false;
      shortcut.disabled = filter.disabled = checklist.disabled = destination.disabled = name.disabled = false;
      if (selected.size) {
        message.textContent = t('retrySelected') + ' (' + num(selected.size) + ')';
      } else {
        name.value = '';
        rows.clear();
        await load(folder);
        if (!active()) return;
        message.textContent = t('filed') + ' · ' + (folder || t('loose'));
      }
      sync();
    };
    filter.value = '*';
    destination.value = '+';
    sync();
    void load(null);
  }

  function clearLabels(){
    showAlerts = null;
    resetFolders();
    clearHome();ending(null);
    window.ReaderDiscovery?.clearReading?.();
  }
  // A history snapshot can predate a purchase on another device or a sign-out.
  window.addEventListener?.('pageshow',event=>{
    if(event.persisted&&/^\/(?:$|(?:home|library|works|read)(?:\/|$))/.test(window.location.pathname))window.location.reload();
  });
  window.ReaderCollection=Object.freeze({home,clearHome,ending,detail,library,showAlerts:()=>showAlerts?.(),cost,notice,clearLabels,help:()=>t('help')});
})();
