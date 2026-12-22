// GT-03. Compare raw engines separately from glossary/context assistance.
// A missing or stale column fails closed. No provider, account or manuscript network I/O.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import './fixtures/retired-gt/novel-review.js';

const languages={en:'English',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia'};
const root=new URL('../scratch/',import.meta.url);
const read=p=>JSON.parse(readFileSync(new URL(p,root),'utf8').replace(/^\uFEFF/,''));
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const engines=[
  {model:'m2m',label:'M2M100 418M',file:'gt-02/m2m-'},
  {model:'small',label:'SMaLL-100',file:'gt-02/small-'},
  {model:'madlad',label:'MADLAD-400 3B',file:'gt-03/madlad-raw-'},
  {model:'small',label:'SMaLL-100 + 문맥·용어집',file:'gt-03/small-assisted-',assisted:true}
];
const issueNames={term:'용어',negation:'부정 표현',referent:'주체·대상',number:'숫자',original:'원문 잔류',blank:'누락',short:'짧은 번역',artifact:'깨진 문자'};
const labels={0:'제목',8:'약속한 기간',22:'이름',28:'부정의 대상',33:'날짜와 시각',37:'회상',52:'자기소개',59:'기간 회상',61:'날씨의 변화'};

export function score(source,locale,terms,engine,raw){
  assert.equal(raw.versionId,source.versionId,'source changed');
  assert.equal(raw.locale,locale);
  assert.equal(raw.model,engine.model);
  assert.equal(raw.segments.length,source.source.length);
  assert.ok(Number.isFinite(raw.seconds)&&raw.seconds>=0);
  assert.ok(raw.segments.every(s=>typeof s==='string'));
  if(engine.assisted){
    assert.equal(raw.modes.length,raw.segments.length);
    assert.ok(raw.modes.every(s=>['context','single','unprotected'].includes(s)));
  }else if(raw.modes)assert.ok(raw.modes.every(m=>m==='raw'));
  const flags=raw.segments.map((s,i)=>globalThis.NovelReview.inspect(source.source[i],s,source.src,locale,terms));
  const exactAt=i=>flags[i].hits>0&&flags[i].missing.length===0;
  const termCount=flags.reduce((n,r)=>n+r.hits,0);
  const stats={locale,engine:engine.label,seconds:raw.seconds,count:flags.length,
    flagged:flags.filter(f=>f.issues.length).length,
    missing:flags.filter(f=>f.issues.includes('blank')).length,
    matched:termCount-flags.reduce((n,r)=>n+r.missing.length,0),termCount,
    nameHits:[22,37,52].filter(exactAt).length,periodPair:[8,59].every(exactAt),
    context:raw.modes?.filter(m=>m==='context').length||0,
    fallback:raw.modes?.filter(m=>m==='unprotected').length||0};
  return {flags,stats,segments:raw.segments};
}

function main(){
  const source=read('gt-02/source.json'),glossary=read('gt-03/glossary.json');
  assert.equal(glossary.workId,source.workId);
  assert.equal(source.workId,'32');assert.equal(source.number,1);
  assert.equal(source.src,glossary.src);assert.equal(source.src,'ko');
  assert.equal(source.source.length,62);
  const stats=[],sections=[],translations={};
  for(const [locale,name] of Object.entries(languages)){
    const results=engines.map(engine=>score(source,locale,glossary.terms[locale],engine,read(engine.file+locale+'.json')));
    const assisted=results[engines.findIndex(engine=>engine.assisted)].segments;
    assert.ok(assisted.every(s=>s.trim()&&s.length<=8000&&!/[\u0000-\u001f\u007f<>]/u.test(s)));
    translations[locale]=assisted;
    for(const col of results)stats.push(col.stats);
    const details=source.source.map((text,i)=>{
      const cards=results.map((r,k)=>{
        const flag=r.flags[i],issues=flag.issues.map(key=>issueNames[key]).join(' · ');
        const hints=flag.missing.length?' — '+escape(flag.missing.join(', ')):'';
        return `<div><b>${engines[k].label}</b><p lang="${locale}" dir="${locale==='ar'?'rtl':'ltr'}">${escape(r.segments[i])}</p><small>${issues}${hints}</small></div>`;
      }).join('');
      return `<article id="${locale}-${i}"><h3>${i} · ${labels[i]||'본문'}</h3><p lang="ko">${escape(text)}</p><div class="grid">${cards}</div></article>`;
    }).join('');
    const scores=results.map(({stats:r})=>`<tr><th>${r.engine}</th><td>${r.seconds}</td><td>${r.matched}/${r.termCount}</td><td>${r.nameHits}/3</td><td>${r.periodPair?'✓':'—'}</td><td>${r.flagged}/62</td></tr>`).join('');
    const jumps=Object.entries(labels).map(([n,label])=>`<a href="#${locale}-${n}">${label}</a>`).join('');
    sections.push(`<section id="${locale}"><h2>${name}</h2><div class="scores"><table><thead><tr><th>번역 방식</th><th>초</th><th>용어</th><th>인명</th><th>기간 두 곳</th><th>경고</th></tr></thead><tbody>${scores}</tbody></table></div>${jumps}${details}</section>`);
  }
  const links=Object.entries(languages).map(([k,v])=>`<a href="#${k}">${v}</a>`).join('');
  const page=`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
<title>조선 로맨스 · 번역 비교</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:1600px;padding:1rem clamp(1rem,3vw,3rem);font:16px/1.7 system-ui,sans-serif;background:#f9fafa;color:#292b2b}
a{color:#873173;display:inline-block;padding:.45rem .7rem;text-underline-offset:.22em}nav{position:sticky;top:0;padding:.25rem;background:#fff;border-bottom:1px solid #ccc}
small{display:block;color:#933c12}article,section{scroll-margin-top:9rem}h1{font-size:1.6rem}h2{margin-top:2rem}h3{font-size:1rem;color:#873173;margin-block:.8rem .3rem}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,278px),1fr));gap:.6rem}
.grid>div{padding:1rem;background:#fff;border:1px solid #e2e5e6;border-radius:8px}
.grid>div:last-child{border-top:3px solid #8f357c}b{font-size:.87rem}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:.45rem 0}p[lang=ar]{font-size:1.2rem}
.scores{overflow:auto}table{background:white;border-collapse:collapse;min-width:40rem;width:100%}th,td{text-align:start;padding:.6rem;border-bottom:1px solid #ddd}
article{margin:1.6rem 0}article>p{font-weight:550;margin-bottom:.8rem}
</style><body><h1>조선 로맨스 · 1화 번역 비교</h1><p>비공개 검수 자료입니다. 앞 세 열은 직접 번역이며 마지막 열만 작품 용어집과 문맥을 사용했습니다. 교정본은 포함하지 않았습니다.</p>
<p>원문과 비교해 이름과 약속한 기간이 반복되는지 확인하세요. 용어 일치 횟수는 대소문자와 공백을 정규화해 센 값입니다. 경고는 검토할 단서이며 정확도 점수가 아닙니다.</p>
<nav>${links}</nav>${sections.join('')}</body></html>`;
  const save=(name,value)=>writeFileSync(new URL('gt-03/'+name,root),value,{flag:'wx',mode:0o600});
  save('comparison.html',page);
  save('metrics.json',JSON.stringify(stats,null,2));
  const {workId,episodeId,versionId,consentRevision,glossaryVersion,src}=source;
  save('review-draft.json',JSON.stringify({format:'webnovels-device-v1',workId,episodeId,versionId,
    consentRevision,glossaryVersion,src,translations}));
  console.table(stats);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main();
