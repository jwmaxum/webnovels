import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const window={};
vm.runInNewContext(read('public/js/core/global-messages.js'),{window});
const rows=new Map(window.GlobalMessages.map(r=>[r[0],r]));
test('BX-02 work controls and readiness fragments have five languages and no redundant panel',()=>{
 for(const key of ['작품 관리','원고 작성','작품 설정','회차·열람 관리','썸네일 변경','비공개 / 초안','서버 버전','확인 필요','회원 2화 무료']){
   assert.equal(rows.get(key)?.length,5,key);
   assert.doesNotMatch(rows.get(key)[1],/[가-힣]/);
 }
 assert.doesNotMatch(read('public/js/creator/creator-works.js'),/studio-work-checklist|data-ready-action/);
 assert.match(read('public/js/creator/creator-publications.js'),/checklist\(\)\.some/);
});
test('BX-02 resume uses the signed-in reader and expires on account change',async()=>{
 let userId='a';
 const context={window:{WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},WebNovelsAuth:{
   getActor:()=>({userId}),api:async path=>({policy:{ownPricePoints:100},reading:{resume:path.endsWith('?workId=32')?3:null,read:[1]}})
 }}};
 vm.runInNewContext(read('public/js/reader/reader-collection.js'),context);
 const collection=context.window.ReaderCollection;
 assert.equal((await collection.detail('40')).recent,null);
 const resume=(await collection.detail('32')).recent;
 assert.equal(resume.number(),3);
 userId='b';assert.equal(resume.number(),null);
});
test('global copy has distinct keys, complete columns and unchanged placeholders',()=>{
 assert.equal(rows.size,window.GlobalMessages.length);
 const slots=s=>(s.match(/\{\w+\}/g)||[]).sort();
 for(const [key,row] of rows){
  assert.equal(row.length,5,key);
  for(const value of row.slice(1)){
   assert.ok(value.trim()&&!/[가-힣]/.test(value),key);
   assert.deepEqual(slots(value),slots(key),key);
  }
 }
});
test('auth, enrollment, payouts, review and novel pilot use shared copy',()=>{
 for(const key of ['작가 가입 · 저작권 확약','한국어 원문 보기','관리자 권한이 없습니다.','정산 명세서','작가 검색·상세 관리','비공개 작품 만들기','번역 승인·공개'])assert.ok(rows.has(key),key);
 const html=read('public/index.html');
 assert.ok(html.indexOf('/global-messages.js?')<html.indexOf('/global-ui.js?'));
 assert.ok(html.indexOf('/global-ui.js?')<html.indexOf('/author-enrollment.js?'));
 for(const match of read('public/js/core/auth-session.js').split('const messages = {')[1].split('};')[0].matchAll(/:\s*'([^']*[가-힣][^']*)'/g))assert.ok(rows.has(match[1]),match[1]);
});
test('locale changes update only bound labels, preserve replaced status and isolate Arabic parameters',()=>{
 let locale='ar',refresh;
 const body={querySelectorAll:()=>[node]},node={matches:()=>false,closest:()=>null,childNodes:[],textContent:'',hasAttribute:()=>false};
 const context={window:{...window,ReaderI18n:{locale:()=>locale},addEventListener:(_,f)=>{refresh=f;}},document:{body},MutationObserver:class{observe(){}}};
 vm.runInNewContext(read('public/js/core/global-ui.js'),context);
 const ui=context.window.GlobalUI;
 ui.write(node,'작가 {count}명 · {page}페이지',{count:4,page:2});
 assert.match(node.textContent,/\u20684\u2069/);
 locale='en';refresh();assert.equal(node.textContent,'Authors · 4 · Page 2');
 node.textContent='New server status';locale='ko';refresh();assert.equal(node.textContent,'New server status');
 assert.equal(ui.text('original user text'),'original user text');
});

test('device and manual translation instructions and common failure paths have local copy',()=>{
 for(const key of ['기기에서 자동 번역','기기 번역을 사용할 수 없습니다. 직접 번역해 저장하세요.',
  '시범 저장 잔여 한도 {count}자','제목과 모든 문단의 번역을 확인하세요.',
  '관리자 로그인 닫기','원고 버전 비교 및 안전 복구','공개 준비 체크리스트']){
  assert.ok(rows.has(key),key);
 }
 const pilot=read('public/js/creator/creator-novel-translations.js');
 const server=read('server/novel-translation-api.mjs');
 assert.doesNotMatch(pilot+server,/translation\.googleapis\.com|generativelanguage\.googleapis\.com|fetch\s*\(/);
 assert.match(pilot,/window\.Translator\.create/);
 assert.match(server,/store_device_translation/);
});
test('file controls follow site language, preserve native selection and isolate user filenames',()=>{
 const html=read('public/index.html');
 assert.match(html,/data-global-copy[^>]*data-file-section="cover"/);
 assert.equal(rows.get('썸네일 변경')[1],'Change cover');
 assert.match(html,/file-picker\.js\?v=/);
 let lang='en',refresh;
 const node=()=>({setAttribute(k,v){this[k]=v},append(...children){this.children=children}});
 const input={parentNode:{insertBefore(w){this.wrap=w}},addEventListener(_,fn){this.changed=fn},onchange:()=>42};
 const document={createElement:node,getElementById:id=>id==='creatorCoverInput'?input:null,querySelectorAll:()=>[input]};
 const host={ReaderI18n:{locale:()=>lang},addEventListener:(event,fn)=>{assert.equal(event,'reader:localechange');refresh=fn}};
 vm.runInNewContext(read('public/js/core/file-picker.js'),{window:host,document});
 const [button,status,native]=input.parentNode.wrap.children;
 assert.equal(native,input);assert.equal(input.onchange(),42);
 assert.equal(status.translate,'no');assert.equal(status.role,'status');
 assert.equal(status.textContent,'No file selected');
 input.files=[{name:'<img>.표지.png'}];input.changed();
 for(const [code,label] of Object.entries({ko:'파일 선택',ja:'ファイルを選択','zh-Hans':'选择文件',ar:'اختر ملفًا',fr:'Choose file',en:'Choose file'})){
   lang=code;refresh();assert.equal(button.textContent,label);
   assert.equal(status.textContent,'<img>.표지.png');
 }
 input.multiple=true;host.LocalFilePicker.show(input,[{},{}]);
 assert.equal(button.textContent,'Choose files');assert.match(status.textContent,/2$/);
 host.LocalFilePicker.show(input);assert.equal(status.textContent,'No file selected');
});
