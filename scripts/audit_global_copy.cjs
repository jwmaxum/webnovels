// Offline candidate inventory. Includes dormant views and internal strings.
// A dictionary hit alone does not prove that a particular screen uses the key.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const parse5=require('parse5'),ts=require('typescript');
const root=path.resolve(__dirname,'../public');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const window={addEventListener(){}};
for(const name of ['global-messages','reader-static-messages','reader-feature-messages','reader-shell-messages','reader-arabic-messages']){
 vm.runInNewContext(read('js/core/'+name+'.js'),{window});
}
const known=new Set(window.GlobalMessages.map(row=>row[0]));
for(const catalog of [window.ReaderStaticMessages,window.ReaderFeatureMessages,window.ReaderShellMessages]){
 for(const key of Object.keys(catalog.en)){
  if(catalog.ja?.[key]&&catalog['zh-Hans']?.[key]&&window.ReaderArabicMessages[key])known.add(catalog.ko?.[key]||key);
 }
}
for(const line of read('js/core/studio-menus.js').split('\n')){
 const cells=line.split('|');if(cells.length===5)known.add(cells[1]);
}
const pending=new Map();
function candidate(file,value){
 if(value.includes('__VALUE__')){for(const part of value.split('__VALUE__'))candidate(file,part);return;}
 const key=value.trim();
 if(!/[가-힣]/.test(key)||known.has(key)||key==='한국어')return;
 if(!pending.has(file))pending.set(file,new Set());
 pending.get(file).add(key);
}
function markup(file,node){
 if(['script','style'].includes(node.tagName))return;
 if(node.nodeName==='#text')candidate(file,node.value);
 for(const a of node.attrs||[])if(['aria-label','title','placeholder'].includes(a.name)&&!node.attrs.some(b=>b.name==='data-i18n-'+a.name))candidate(file,a.value);
 if(!node.attrs?.some(a=>a.name==='data-i18n'))for(const child of node.childNodes||[])markup(file,child);
}
markup('index.html',parse5.parse(read('index.html')));
for(const dir of ['', 'core','admin','creator','reader','shared']){
 for(const name of dir?fs.readdirSync(path.join(root,'js',dir)):['app.js']){
  if(!name.endsWith('.js')||/messages|studio-menus/.test(name))continue;
  const file=dir?'js/'+dir+'/'+name:name;
  const walk=node=>{
   // Parse interpolated HTML as one fragment so attributes and visible labels
   // are inventoried independently. Never evaluate application expressions.
   if(ts.isTemplateExpression(node)){
    const parts=[node.head.text,...node.templateSpans.map(span=>span.literal.text)];
    if(parts.some(part=>/<[a-z]/i.test(part))){
     markup(file,parse5.parseFragment(parts.join('__VALUE__')));
     for(const span of node.templateSpans)walk(span.expression);
     return;
    }
   }
   if((ts.isStringLiteralLike(node)||ts.isTemplateLiteralToken(node))&&/[가-힣]/.test(node.text)){
    if(node.text.includes('<'))markup(file,parse5.parseFragment(node.text));
    else candidate(file,node.text);
   }
   ts.forEachChild(node,walk);
  };
  walk(ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,false,ts.ScriptKind.JS));
 }
}
console.log(JSON.stringify(Object.fromEntries([...pending].map(([file,keys])=>[file,process.argv.includes('--list')?[...keys].sort():keys.size])),null,2));
