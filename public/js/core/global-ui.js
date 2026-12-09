// Only bind interface copy. Never send page text to a translation service.
(() => {
  'use strict';
  const columns = {ko:0,en:1,ja:2,'zh-Hans':3,ar:4};
  const rows = new Map(window.GlobalMessages.map(row => [row[0],row]));
  // Reuse existing reader copy only when every language has a reviewed entry.
  for(const catalog of [window.ReaderStaticMessages,window.ReaderShellMessages,window.ReaderFeatureMessages]){
    for(const key of Object.keys(catalog?.en || {})){
      const source=catalog.ko?.[key] || key;
      if(!/[가-힣]/.test(source) || rows.has(source) || source.includes('{')) continue;
      const row=[source,catalog.en[key],catalog.ja?.[key],catalog['zh-Hans']?.[key],window.ReaderArabicMessages?.[key]];
      if(row.every(value=>typeof value==='string' && value)) rows.set(source,row);
    }
  }
  // Existing payout controls are rendered by ReaderI18n in the current language.
  // Keep their source so a language change does not rebuild a partially filled form.
  const payoutKeys=new Map();
  for(const [id,source] of Object.entries(window.ReaderStaticMessages?.ko || {})){
    if(!rows.has(source))continue;
    for(const value of [...Object.values(window.ReaderStaticMessages).map(c=>c[id]),window.ReaderArabicMessages?.[id]]){
      if(value)payoutKeys.set(value,source);
    }
  }
  const locale = () => window.ReaderI18n?.locale() || 'en';
  const text = (source,values) => {
    const template=rows.get(source)?.[columns[locale()]] ?? source;
    return values ? template.replace(/\{(\w+)\}/g,(match,key)=>Object.hasOwn(values,key)
      ? (locale()==='ar'?'\u2068'+values[key]+'\u2069':String(values[key])) : match) : template;
  };
  const bindings = new WeakMap(), formatted = new WeakMap();
  function write(el,key,values) {
    const output=text(key,values);
    formatted.set(el,{key,values,output});
    if(el.textContent!==output) el.textContent=output;
  }
  const exclude = 'script,style,template,textarea,pre,code,bdi,[translate=no],[contenteditable],[data-i18n],[data-reader-locale],#readerHeading,.reader-paragraph,#publicationPreview,#creatorRichBody,#draftCopies,#lorebookEntryList';
  // Dynamic labels only. Never sweep cells, headings with work names, messages
  // from members, or options containing work titles for a matching string.
  const scope = '#view-creator,#view-admin-cms,#modalCreatorPublication,.author-enrollment-panel';
  const chrome = '.wallet-income > p,.settlement-ledger-form :is(p,h4,option),#creatorTab-settlements h3,.author-table-scroll,.admin-members,.members-search,.members-hint,dt,.studio-registration-steps li,#cwBack + h3,#creatorWorksContainer:has(#cwCreateForm) > p,#cwCreateForm p,#cwCreateForm option,#cwSettings p,#cwSettings option,#cwSettings small,.studio-work-checklist h4,label > span,.members-field option,.author-enrollment-panel option,[data-enrollment=message],#cwNovelTranslations legend,#cwNovelTranslations label,button:not([data-work-id],[data-open-work-id]),legend,th,label,summary,[role=status],[role=alert],.toast-msg,.cms-intro,.author-enrollment-panel p,#cwNovelTranslations p,#creatorBankInfo,[data-global-copy]';
  const attrs = ['aria-label','placeholder','title'];
  function bind(node,attr,initial) {
    const value = attr ? node.getAttribute(attr) : node.data;
    if (!value) return;
    const old = bindings.get(node)?.get(attr);
    const source = old?.output === value ? old.source : value;
    const raw=source.trim();
    const key=!attr && node.parentElement?.closest('.settlement-ledger-form,.wallet-income,#creatorTab-settlements h3')
      ? payoutKeys.get(raw) || raw : raw;
    if (!rows.has(key) || (!initial && !old && !attr && !node.parentElement?.matches(chrome))) return;
    const output = source.replace(raw,()=>text(key));
    if (!bindings.has(node)) bindings.set(node,new Map());
    bindings.get(node).set(attr,{source:source.replace(raw,()=>key),output});
    if (output === value) return;
    if (attr) node.setAttribute(attr,output);
    else node.data=output;
  }
  function apply(el,initial=false) {
    if (!el?.matches || el.closest(exclude)) return;
    if (el.matches('.settlement-ledger-form')) { el.lang=locale(); el.dir=locale()==='ar'?'rtl':'ltr'; }
    if (el.matches('input,textarea') && el.name && /walletAddress|transactionHash|txHash/i.test(el.name)) el.dir='ltr';
    const record=formatted.get(el);
    if(record && el.textContent===record.output) return write(el,record.key,record.values);
    if(record) formatted.delete(el);
    const inApp = el.closest(scope);
    if (!initial && !inApp && !el.matches('.toast-msg,[role=status],[role=alert],[data-global-copy]') &&
        !bindings.has(el) && !Array.from(el.childNodes).some(n=>bindings.has(n))) return;
    if (el.matches('option') && !el.hasAttribute('value')) return;
    for (const attr of attrs) {
      if ((initial || bindings.has(el) || attr==='placeholder' || el.matches(chrome)) && el.hasAttribute(attr) && !el.hasAttribute('data-i18n-'+attr)) bind(el,attr,initial);
    }
    for (const child of el.childNodes) if (child.nodeType===3) bind(child,null,initial);
  }
  function scan(root,initial=false) {
    apply(root,initial);
    for (const el of root.querySelectorAll('*')) apply(el,initial);
  }
  window.GlobalUI=Object.freeze({text,write,has:key=>rows.has(key),bound:node=>bindings.has(node)});
  // The script runs after the static shell and before any account or catalog data.
  scan(document.body,true);
  const observer=new MutationObserver(records=>{
    const added=new Set(),changed=new Set();
    for (const r of records) {
      changed.add(r.target.nodeType===3?r.target.parentElement:r.target);
      for (const n of r.addedNodes) if(n.nodeType===1) added.add(n);
    }
    for(const n of added) {
      if(!n.isConnected || added.has(n.parentElement) || n.closest(exclude)) continue;
      if(n.closest(scope)) scan(n);
      else {
        apply(n);
        n.querySelectorAll(scope+',.toast-msg,[role=status],[role=alert],[data-global-copy]').forEach(el=>scan(el));
      }
    }
    for(const n of changed) if(n?.isConnected) apply(n);
  });
  observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:attrs});
  window.addEventListener('reader:localechange',()=>scan(document.body));
})();
