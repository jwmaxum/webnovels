(() => {
  'use strict';
  const copy={
    editorial:['Selected by the editors. Order reflects the published selection.','관리자가 선정한 작품입니다. 전시 순서는 발행한 추천 목록을 따릅니다.','編集部が選んだ作品を、公開された掲載順に表示しています。','由编辑精选，按已发布的推荐顺序展示。','اختار المحررون هذه الأعمال وفق ترتيب القائمة المنشورة.'],
    ranking:['Readers in the last 7 days. A work needs 5 distinct eligible readers to rank. Repeat reads and the author’s own reads do not add readers.','최근 7일 동안 집계 대상 독자가 5명 이상인 작품만 표시합니다. 같은 독자의 재열람과 작가 본인의 열람은 추가 집계하지 않습니다.','直近7日間に対象読者が5人以上の作品を掲載します。再読や作者自身の閲覧は加算しません。','仅展示近7天有至少5名符合条件的读者阅读的作品。重复阅读和作者自读不额外计数。','تدخل الترتيب الأعمال التي قرأها خمسة قراء مؤهلين على الأقل خلال سبعة أيام. لا يضيف تكرار القراءة أو قراءة المؤلف قراء جدداً.'],
    genre:['Explore this genre','같은 장르 탐색','同じジャンルを探す','探索同类作品','استكشف هذا النوع'],
    comics:['Search webtoons by this title','이 제목으로 웹툰 검색','このタイトルでウェブトゥーンを検索','按此标题搜索漫画','ابحث عن هذا العنوان في الويب تون'],
    novels:['Search novels by this title','이 제목으로 웹소설 검색','このタイトルで小説を検索','按此标题搜索小说','ابحث عن هذا العنوان في الروايات'],
    updates:['See all updates from followed works','구독 작품 새 회차 모두 보기','フォロー作品の更新をすべて見る','查看所有追更作品的更新','كل تحديثات الأعمال المتابَعة'],
    heading:['Discovery and returning readers','추천·랭킹과 독자 재방문','おすすめ・ランキングと読者の再訪','推荐、排行与读者回访','الاكتشاف والقراء العائدون'],
    refresh:['Refresh report','지표 새로고침','指標を更新','刷新报告','تحديث التقرير'],
    loading:['Loading report…','지표를 불러오는 중…','集計中…','正在加载报告…','جارٍ تحميل التقرير…'],
    error:['Could not load the report. Try again.','지표를 불러오지 못했습니다. 다시 시도하세요.','指標を取得できません。再試行してください。','无法加载报告，请重试。','تعذر تحميل التقرير. أعد المحاولة.'],
    catalog:['Public works','공개 작품','公開作品','公开作品','الأعمال العامة'],
    newWorks:['First published in 7 days','최근 7일 새로 공개한 작품','直近7日の新作','近7天首次发布','أعمال جديدة خلال سبعة أيام'],
    priorNew:['First published in the prior 7 days','직전 7일 새로 공개한 작품','その前の7日間の新作','此前7天首次发布','أعمال جديدة في الأيام السبعة السابقة'],
    updated:['Works with releases in 7 days','최근 7일 회차를 공개한 작품','直近7日に更新した作品','近7天发布章节的作品','أعمال نشرت حلقات خلال سبعة أيام'],
    ranked:['Works eligible for the 7-day ranking','7일 랭킹 표본을 충족한 작품','7日ランキングの対象作品','符合7日排行条件的作品','الأعمال المؤهلة لترتيب سبعة أيام'],
    picks:['Distinct works in home editorial slots','홈 추천·배너의 고유 작품','ホームの編集枠にある作品数','首页推荐位的不同作品数','الأعمال المختلفة في اختيارات الصفحة الرئيسية'],
    authors:['Authors in those slots','해당 영역에 소개된 작가','掲載された作者数','这些推荐位的作者数','المؤلفون في هذه الاختيارات'],
    share:['Largest author share of those works','한 작가의 최대 작품 비중','作品数に占める単一作者の最大比率','单一作者最高作品占比','أكبر حصة لمؤلف من هذه الأعمال'],
    retention:['Readers active in both 7-day periods / readers active in the previous period (consenting members only)','직전 7일 활동 독자 중 최근 7일에도 열람한 비율 (계측 동의 회원만)','前の7日間の読者のうち直近7日間にも読んだ割合（計測同意者のみ）','上一个7天内的读者中最近7天仍阅读的比例（仅含同意统计的会员）','القراء النشطون في الفترتين من مجموع قراء الأيام السبعة السابقة (الأعضاء الموافقون فقط)'],
    off:['Measurement is off','계측 꺼짐','計測停止中','统计已关闭','القياس متوقف'],
    small:['Sample too small to report','표본 부족으로 비공개','標本不足のため非表示','样本不足，不予展示','العينة صغيرة ولا تُعرض'],
    time:['As of','집계 시각','集計時刻','统计时间','وقت الإحصاء']
  };
  const language=()=>window.ReaderI18n?.locale?.()||'en';
  const t=k=>copy[k][Math.max(0,['en','ko','ja','zh-Hans','ar'].indexOf(language()))];
  function label(n,k,extra=''){const render=()=>t(k)+extra;if(window.ReaderFeatureCopy)window.ReaderFeatureCopy.bind(n,render);else n.textContent=render();return n}
  function make(parent,tag){const n=(parent.ownerDocument||document).createElement(tag);parent.append(n);return n}
  function note(parent,k){if(parent)label(make(parent,'p'),k).className='text-muted small'}
  function link(parent,k,path,extra=''){const n=label(make(parent,'a'),k,extra);n.href=path;n.className='btn btn-outline btn-sm';return n}
  function explore(parent,w){
    if(!parent)return;
    parent.replaceChildren();
    const kind=w.contentType==='WEBTOON'?'WEBTOON':'NOVEL',other=kind==='NOVEL'?'WEBTOON':'NOVEL';
    const genres=[...new Set((Array.isArray(w.genre)?w.genre:String(w.genre||'').split(',')).map(g=>typeof g==='string'?g.trim():'').filter(Boolean))].slice(0,3);
    for(const genre of genres)link(parent,'genre','/discover?'+new URLSearchParams({type:kind,genre}), ' · '+(window.ReaderI18n?.t?.(genre)||genre));
    if(w.title)link(parent,kind==='NOVEL'?'comics':'novels','/discover?'+new URLSearchParams({type:other,q:String(w.title).slice(0,100)}));
  }
  function admin(parent,api,active){
    const box=make(parent,'details');box.className='discovery-insights';label(make(box,'summary'),'heading');
    const button=label(make(box,'button'),'refresh');button.type='button';button.className='btn btn-outline btn-sm';
    const result=make(box,'div');result.setAttribute('role','status');let generation=0;
    async function load(){
      const turn=++generation,valid=()=>turn===generation&&active()&&box.open;
      result.replaceChildren();note(result,'loading');button.disabled=true;
      try{
        const {catalog:c,retention:r,asOf}=await api('insights',{});if(!valid())return;
        result.replaceChildren();note(result,'ranking');const number=n=>new Intl.NumberFormat(language()).format(n);
        const list=make(result,'dl');for(const [key,value] of [['catalog',number(c.works)],['newWorks',number(c.newWorks)],['priorNew',number(c.priorNew)],['updated',number(c.updated)],['ranked',number(c.ranked)],['picks',number(c.picks)],['authors',number(c.authors)],['share',c.topShare==null?'—':number(c.topShare)+'%']]){
          label(make(list,'dt'),key);make(list,'dd').textContent=value;
        }
        label(make(list,'dt'),'retention');const d=make(list,'dd');
        if(r.status==='ready')d.textContent=number(r.returned)+' / '+number(r.previous)+' · '+number(r.percent)+'%';else label(d,r.status==='small'?'small':'off');
        label(make(result,'small'),'time',' · '+new Intl.DateTimeFormat(language(),{dateStyle:'medium',timeStyle:'short'}).format(new Date(asOf)));
      }catch{if(valid()){result.replaceChildren();note(result,'error')}}
      finally{if(valid())button.disabled=false}
    }
    box.ontoggle=()=>{if(box.open)return load();++generation;result.replaceChildren()};button.onclick=load;
  }
  window.DiscoveryInsights={note,explore,admin,updates:parent=>link(parent,'updates','/library?filter=updates')};
})();
