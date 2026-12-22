// Offline GT-02 review. No HTTP requests, database access, approval or publication.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=new URL('../scratch/gt-02/',import.meta.url);
const read=name=>JSON.parse(readFileSync(new URL(name,root),'utf8').replace(/^\uFEFF/,''));
const languages={en:'English',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia'};
const engines=['m2m','small'];
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const anchors=new Map([[0,'제목'],[8,'약속한 기간'],[22,'인물 호명'],[28,'부정과 주체'],[33,'날짜와 시각'],[37,'회상'],[52,'자기소개'],[59,'약속을 상기하는 대사'],[61,'비의 변화']]);

export function review(source,load,draft){
  const {workId,episodeId,versionId,consentRevision,glossaryVersion,src}=source;
  assert.equal(src,'ko');
  assert.ok(typeof versionId==='string'&&versionId.length>0);
  assert.equal(String(workId),'32');
  assert.equal(source.number,1);
  assert.ok(source.source.length&&source.source.every(s=>typeof s==='string'&&s.trim()));
  const stats=[],panels=[];
  for(const [locale,label] of Object.entries(languages)){
    const columns=engines.map(model=>{
      const raw=load(model,locale);
      assert.equal(raw.versionId,versionId);
      assert.equal(raw.locale,locale);
      assert.equal(raw.model,model);
      assert.ok(Number.isFinite(raw.seconds)&&raw.seconds>=0);
      const {segments}=raw;
      assert.equal(segments.length,source.source.length);
      assert.ok(segments.every(s=>typeof s==='string'));
      stats.push({locale,model,seconds:raw.seconds,count:segments.length,
        blank:segments.filter(s=>!s.trim()).length,hangul:segments.filter(s=>/[가-힣]/u.test(s)).length,
        artifacts:segments.filter(s=>/[<>⁇�]/u.test(s)).length});
      return segments;
    });
    if(draft){
      const rows=draft[locale];
      assert.ok(Array.isArray(rows)&&rows.length===source.source.length);
      assert.ok(rows.every(s=>typeof s==='string'&&s.trim()&&s.length<=8000&&!/[\u0000-\u001f\u007f<>]/u.test(s)));
      columns.push(rows);
    }
    const headings=['한국어 원문','M2M100','SMaLL-100',...(draft?['교정 제안 · 승인 전']:[])];
    const rows=source.source.map((s,i)=>{
      const parts=[s,...columns.map(col=>col[i])];
      const cards=parts.map((part,k)=>`<div><b>${headings[k]}</b><p lang="${k?locale:'ko'}" dir="${k&&locale==='ar'?'rtl':'ltr'}">${escape(part)}</p></div>`).join('');
      return `<article id="${locale}-${i}"><h3>${i} · ${anchors.get(i)||'본문'}</h3><div class="row">${cards}</div></article>`;
    }).join('');
    const jumps=[...anchors].filter(([i])=>i<source.source.length).map(([i,n])=>`<a href="#${locale}-${i}">${n}</a>`).join(' ');
    panels.push(`<section id="${locale}"><h2>${label}</h2><div>${jumps}</div>${rows}</section>`);
  }
  const links=Object.entries(languages).map(([k,v])=>`<a href="#${k}">${v}</a>`).join(' ');
  const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
<title>1화 · 비공개 번역 대조표</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:1580px;padding:1rem;background:#f9fafa;color:#292b2b;font:16px/1.65 system-ui,sans-serif}
h1{font-size:1.55rem}h2{margin:2em 0 .5em}nav{position:sticky;top:0;background:white;border-bottom:1px solid #ccc;padding:6px}
a{color:#82296e;display:inline-block;padding:.4rem .65rem;text-underline-offset:4px}section,article{scroll-margin-top:9rem}
article{border-top:1px solid #ddd;margin-top:1.2rem}h3,b{font-size:.9rem}b{color:#606567}p{margin:.4rem 0;white-space:pre-wrap;overflow-wrap:anywhere}
.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,285px),1fr));gap:8px}.row>div{background:white;padding:1rem;border-radius:.4rem}
.row>div:first-child{background:#ecedee}.row>div:nth-child(4){border-top:3px solid #8f357c}p[lang=ar]{font-size:1.16em}
</style><body><h1>조선 로맨스 · 1화 번역 검수</h1><p>비공개 대조표입니다. 두 엔진의 원출력에는 오역이 있습니다. 교정 제안은 별도 초안이며 작가 승인 전입니다.</p>
<nav>${links}</nav>${panels.join('')}</body></html>`;
  const pack=draft&&{format:'webnovels-device-v1',workId:String(workId),episodeId:String(episodeId),versionId,
    consentRevision,glossaryVersion,src,translations:Object.fromEntries(Object.keys(languages).map(k=>[k,draft[k]]))};
  return {stats,html,pack};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const edited=process.argv.includes('--edited');
  const {stats,html,pack}=review(read('source.json'),(model,lang)=>read(model+'-'+lang+'.json'),edited?read('edited.json'):null);
  console.table(stats);
  const write=(name,value)=>writeFileSync(new URL(name,root),value,{flag:'wx',mode:0o600});
  write(edited?'review.html':'raw.html',html);
  if(pack)write('author-draft.json',JSON.stringify(pack,null,2));
}
