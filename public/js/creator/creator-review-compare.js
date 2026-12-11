(function(){
  'use strict';
  const copy = key => window.GlobalUI?.literal?.(key) ?? key;
  const names = {title:'제목',description:'작품 소개',genre:'장르',tags:'태그',rating:'이용등급',
    ai_usage_type:'AI 사용',serial_state:'연재 상태',serialState:'연재 상태',schedulePolicy:'예약 처리',
    visibility:'공개 여부',mode:'연재 방식',externalLinks:'외부 연재 링크',authorComment:'작가의 말',
    filename:'파일명',episodeId:'회차',credits:'참여 작가',thumbnail:'회차 썸네일'};
  function node(parent,tag,text,cls) {
    const child=document.createElement(tag);
    if(text!=null)child.textContent=text;
    if(cls)child.className=cls;
    parent.append(child);
    return child;
  }
  function raw(parent,value) {
    const text=node(parent,'p',value || '—');
    text.setAttribute('translate','no');text.dir='auto';
  }
  function format(value){
    if(Array.isArray(value))return value.map(format).join(', ');
    if(value && typeof value==='object')return Object.entries(value).map(([k,v])=>k+' · '+format(v)).join('\n');
    return String(value??'');
  }
  function lines(a,b){
    const x=a.split('\n'),y=b.split('\n');
    let first=0,m=x.length,n=y.length;
    while(first<m && first<n && x[first]===y[first])first++;
    while(m>first && n>first && x[m-1]===y[n-1]){m--;n--;}
    if((m-first)*(n-first)>250000||m+n-2*first>1000||a.length+b.length>100000||!window.draftLineDiff)return null;
    const diff=window.draftLineDiff(x.slice(first,m).join('\n'),y.slice(first,n).join('\n'));
    return ['del','ins'].map((type,index)=>diff.filter(d=>d.type===type)
      .map(d=>'L'+(first+(d.oldNum||d.newNum))+'  '+(d.text||'↵')).join('\n') ||
      ((index?n:m)>first?'L'+(first+1)+'  ↵':'—'));
  }
  function display(root,pair,id,valid,dispose){
    const before=pair.before.fields,after=pair.after.fields;
    if(pair.reason){node(root,'strong',copy('반려 사유'));raw(root,pair.reason);}
    const sides=['before','after'], labels=['반려 당시 제출본','재요청 제출본'];
    let changed=false;
    function columns(container,title,paint){
      const section=node(container,'section',null,'review-difference');
      node(section,'h5',copy(title));
      const grid=node(section,'div',null,'review-pair');
      sides.forEach((side,i)=>{
        const cell=node(grid,'div');
        node(cell,'strong',copy(labels[i]));
        const stamp=pair[side].submittedAt;
        if(stamp)node(cell,'time',new Date(stamp).toLocaleString(document.documentElement.lang||'en',
          {dateStyle:'medium',timeStyle:'short'})).dateTime=stamp;
        paint(cell,i,side);
      });
    }
    for(const [key,title] of Object.entries(names)){
      if(JSON.stringify(before[key])===JSON.stringify(after[key]))continue;
      changed=true;
      columns(root,title,(cell,i)=>raw(cell,format((i?after:before)[key])));
    }
    const bodyChanged=before.content!==after.content;
    const formatting=JSON.stringify(before.contentDocument)!==JSON.stringify(after.contentDocument);
    if(bodyChanged||formatting){
      changed=true;
      const diff=bodyChanged?lines(before.content||'',after.content||''):null;
      if(diff)columns(root,'본문',(cell,i)=>raw(cell,diff[i]));
      else node(root,'p',copy(bodyChanged?'변경 분량이 많습니다. 아래 전체 원고를 펼쳐 확인하세요.':'본문 서식이 변경되었습니다. 전체 원고에서 확인하세요.'));
      const full=node(root,'details');node(full,'summary',copy('전체 원고 비교'));
      columns(full,'본문',(cell,i)=>{
        const fields=i?after:before;
        if(window.ManuscriptDocument?.valid(fields.contentDocument,fields.content)){
          const prose=node(cell,'div');prose.setAttribute('translate','no');
          for(const p of fields.contentDocument.paragraphs)prose.append(window.ManuscriptDocument.paragraph(p));
        }else raw(cell,fields.content);
      });
    }
    const cover=pair.kind==='file', images=[before.panels||[],after.panels||[]];
    if(cover || JSON.stringify(images[0])!==JSON.stringify(images[1])){
      changed=true;
      columns(root,cover?'표지':'변경된 웹툰 이미지',(cell,i,side)=>{
        const panels=cover?[{width:600,height:900}]:images[i].filter((p,j)=>p.id!==images[1-i][j]?.id);
        if(!panels.length){raw(cell,'—');return;}
        const preview=node(cell,'div',null,'review-media');
        const load=(panel,_format,signal)=>window.WebNovelsAuth.api('/api/v2/creator/files/review-image/'+id+
          '?side='+side+(panel.id?'&panel='+encodeURIComponent(panel.id):''),{responseType:'blob',signal});
        const stop=window.ReaderWebtoon.render(preview,panels,{valid,load});
        if(typeof stop==='function')dispose.push(stop);
      });
    }
    if(!changed)node(root,'p',copy('두 제출본의 입력 내용이 같습니다.'));
  }
  function add(tools,row,item,current){
    let turn=0;
    const dispose=[];
    const btn=node(tools,'button',copy('재요청 전후 비교'),'btn btn-outline btn-sm');
    btn.type='button';btn.setAttribute('aria-expanded','false');
    const area=node(row,'section',null,'review-compare');
    area.id='review-compare-'+item.id;area.hidden=true;
    btn.setAttribute('aria-controls',area.id);
    function close(){
      turn++;
      for(const cancel of dispose.splice(0))cancel();
      area.hidden=true;area.replaceChildren();btn.setAttribute('aria-expanded','false');
    }
    btn.onclick=async()=>{
      if(!area.hidden){close();return;}
      if(!current())return;
      const step=++turn,valid=()=>step===turn&&current();
      btn.setAttribute('aria-expanded','true');
      area.hidden=false;area.setAttribute('aria-busy','true');
      node(area,'p',copy('불러오는 중입니다.')).setAttribute('role','status');
      try{
        const pair=await window.WebNovelsAuth.api('/api/v2/creator/works/reviews?compare='+encodeURIComponent(item.id));
        if(!valid())return;
        area.replaceChildren();
        display(area,pair,item.id,valid,dispose);
      } catch {
        if(valid()){
          area.replaceChildren();
          node(area,'p',copy('비교 내용을 불러오지 못했습니다. 닫았다가 다시 열어 주세요.')).setAttribute('role','alert');
        }
      } finally { if(valid())area.setAttribute('aria-busy','false'); }
    };
    return {close,open:()=>!area.hidden};
  }
  window.CreatorReviewCompare={add};
})();
