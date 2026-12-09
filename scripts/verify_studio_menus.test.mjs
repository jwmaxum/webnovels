import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read = p => readFileSync(new URL('../'+p,import.meta.url),'utf8');
const source = read('public/js/core/studio-menus.js');
function fixture(api) {
  const nodes = {}, events = {}, label = {nodeType:3,data:'Write'};
  const get = id => nodes[id] ??= {removeAttribute(k){delete this[k]},setAttribute(k,v){this[k]=v},addEventListener(){}};
  const document = {readyState:'complete',getElementById:get,querySelectorAll:q=>q.includes('#creatorTabsBar')?[{childNodes:[label]}]:[]};
  const window = {WebNovelsAuth:{getActor:()=>({userId:'a'}),api},ReaderI18n:{locale:()=>window.lang},addEventListener:(k,f)=>events[k]=f};
  vm.runInNewContext(source,{window,document,MutationObserver:class {observe(){}}});
  return {get,label,...window.StudioMenus,locale(lang){window.lang=lang;events['reader:localechange']();}};
}
const draft = {hasDraft:true,workId:'42',draftId:'d'};
test('suggestion accounts for reservations, links only the previous public episode and does not refetch while typing',async()=>{
  const paths=[];
  const f=fixture(async path=>{
    paths.push(path);
    return path.includes('suggest')?{episodeNumber:6}:{episodes:[
      {id:'2',episode_number:2,status:'PUBLISHED',title:'Earlier'},
      {id:'5',episode_number:5,status:'SCHEDULED',title:'Private'},
      {id:'4',episode_number:4,status:'PUBLISHED',title:'<b>Keep my title</b>'}]};
  });
  await f.update(draft);await f.update({...draft});
  assert.equal(paths.length,2);
  assert.equal(f.get('studioEpisodeNumber').textContent,'Next · Episode 6');
  assert.equal(f.get('studioPrevious').href,'/read/42/4');
  assert.match(f.get('studioPrevious').textContent,/<b>Keep my title<\/b>/);
  f.locale('ko');assert.equal(f.get('studioEpisodeNumber').textContent,'다음 · 6화');
  await f.update({...draft,episodeId:'4'});
  assert.equal(paths.length,3);
  assert.equal(f.get('studioEpisodeNumber').textContent,'4화');
  assert.equal(f.get('studioPrevious').href,'/read/42/2');
  await f.update(null);
  assert.equal(f.get('studioPrevious').href,undefined);
});
test('late responses cannot overwrite another work and errors never invent episode one',async()=>{
  let resolve;
  const f=fixture(async p=>{
    if(p.includes('workId=42'))return new Promise(r=>{resolve=r});
    if(p.includes('workId=43'))return {episodeNumber:1};
    throw Error('offline');
  });
  const slow=f.update(draft);
  await f.update({...draft,workId:'43'});
  resolve({episodeNumber:22});await slow;
  assert.equal(f.get('studioEpisodeNumber').textContent,'Next · Episode 1');
  assert.equal(f.get('studioPrevious').hidden,true);
  await f.update({...draft,workId:'44'});
  assert.equal(f.get('studioEpisodeNumber').textContent,'Check at publication');
});
test('five menu languages switch in place and cover every admin navigation label',()=>{
  const f=fixture();
  const labels=[...read('public/js/admin/admin-navigation.js').split('const aliases')[0].matchAll(/label:'([^']+)'/g)].map(m=>m[1]);
  assert.ok(labels.length>20);
  for(const [lang,label] of Object.entries({ko:'원고 작성',ja:'執筆','zh-Hans':'创作',ar:'كتابة',en:'Write'})){
    f.locale(lang);assert.equal(f.label.data,label);
    for(const key of labels) if(lang!=='ko')assert.doesNotMatch(f.text(key),/[가-힣]/,key);
  }
});
test('title and body precede secondary panels, number is separate from submitted title',()=>{
  const html=read('public/index.html');
  const positions=['studioPrevious','studioEpisodeNumber','newEpTitle','newEpContent','draftCopyDetails','creatorLorebookPanel'].map(id=>html.indexOf('id="'+id+'"'));
  assert.ok(positions.every((n,i)=>n>=0&&(!i||n>positions[i-1])));
  assert.match(html,/aria-describedby="studioEpisodeNumber" dir="auto" id="newEpTitle"/);
});

test('each operational menu has five nonempty translations and English source text',()=>{
  const rows=source.split('const rows = '+String.fromCharCode(96))[1].split(String.fromCharCode(96))[0].split('\n');
  assert.ok(rows.length>100);
  for(const row of rows){
    const cells=row.split('|');
    assert.equal(cells.length,5,row);
    assert.ok(cells.every(v=>v.trim()),row);
    assert.doesNotMatch(cells[0],/[가-힣]/);
    for(const value of cells)assert.deepEqual((value.match(/\{\w+\}/g)||[]).sort(),(cells[0].match(/\{\w+\}/g)||[]).sort());
  }
});
