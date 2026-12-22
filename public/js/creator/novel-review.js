// Shared, deterministic review hints. No network access or implicit approval.
(function (root) {
  'use strict';
  const negative = {
    ko:/않|못|없|아니|말아|말라|지 마/u,
    en:/\b(?:no|not|nothing|neither|never|cannot|without|nobody|none)\b|n['’]t\b/iu,
    ja:/な[いかく]|ません|せず|らず|ぬ|違う/u,
    'zh-Hans':/[不未没无非别莫]/u,
    ar:/(?:^|[^\p{L}])(?:لا|لم|لن|ما|ليس\p{L}*|بلا|دون|غير)(?=$|[^\p{L}])/u,
    es:/\b(?:no|sin|ni|nunca|ning[uú]n\w*|nada|jamás|nadie)\b/iu,
    id:/\b(?:tak|tidak|belum|bukan|jangan|tanpa|tiada|enggak)\b/iu
  };
  // Explicit self-reference only. An inflected or implicit translation can be valid.
  const reflexive = {
    ko:/내가\s*나를|나는\s*나를|나\s*자신|자기\s*자신|스스로를/u,
    en:/\b(?:myself|yourself|himself|herself|itself|ourselves|yourselves|themselves)\b/iu,
    ja:/自分|自身|みずから/u,'zh-Hans':/自己|自身/u,ar:/نفس[يكه]|أنفس/u,
    es:/\bmism[oa]s?\b|\bsí\b/iu,id:/\b(?:sendiri|diri(?:ku|mu|nya)?)\b/iu
  };
  const scripts = {ko:/[가-힣]/u,ja:/[ぁ-ヿ]/u,'zh-Hans':/\p{Script=Han}/u,ar:/\p{Script=Arabic}/u};
  const normalize = s=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
  const numbers = s=>(normalize(s).replace(/[٠-٩۰-۹]/gu,d=>String(d.charCodeAt(0)%16))
    .match(/[0-9]+/g)||[]).map(n=>n.replace(/^0+(?=\d)/,'')).sort().join('/');
  function termsIn(source,terms) {
    const ordered=terms.filter(t=>t.source&&t.target).sort((a,b)=>b.source.length-a.source.length);
    const hits=[];
    for(let i=0;i<source.length;){
      const term=ordered.find(t=>source.startsWith(t.source,i));
      if(!term){i++;continue;}
      hits.push(term);i+=term.source.length;
    }
    return hits;
  }
  function missingTerms(hits,text) {
    // Count repeated names once per occurrence. A full name cannot also satisfy a nickname.
    let pool=normalize(text);
    const missing=[];
    for(const {target} of hits.sort((a,b)=>b.target.length-a.target.length)){
      const key=normalize(target),pos=pool.indexOf(key);
      if(pos<0)missing.push(target);
      else pool=pool.slice(0,pos)+'\u0000'+pool.slice(pos+key.length);
    }
    return missing;
  }
  function inspect(source,output,src,locale,terms=[]) {
    const text=output.trim();
    const issues=[];
    const hits=termsIn(source,terms);
    const missing=missingTerms(hits,text);
    if(!text)issues.push('blank');
    else{
      if(missing.length)issues.push('term');
      if(numbers(source)!==numbers(text))issues.push('number');
      if(negative[src]?.test(source)&&!negative[locale]?.test(text))issues.push('negation');
      if(reflexive[src]?.test(source)&&!reflexive[locale]?.test(text))issues.push('referent');
      if(/[⁇�]|<unk>|98765432\d{9}/iu.test(text))issues.push('artifact');
      if(normalize(source)===normalize(text)||
         (src==='ko'&&locale!=='ko'&&scripts.ko.test(text))||
         (src==='ja'&&locale!=='ja'&&scripts.ja.test(text)))issues.push('original');
      if(source.length>=32&&[...text].length<[...source].length*.22)issues.push('short');
    }
    return {issues,hits:hits.length,missing};
  }

  function previousEpisode(episodes,id){
    const number=Number(episodes.find(e=>String(e.id)===String(id))?.number);
    if(!Number.isSafeInteger(number)||number<2)return null;
    return episodes.find(e=>Number(e.number)===number-1&&String(e.id)!==String(id))?.id??null;
  }

  // The previous episode is only a hint. Its text must never be saved in this episode.
  // Reject grouped responses with changed boundaries and translate those rows separately.
  async function contextual(parts,prior,run,active,progress,terms=[]) {
    const translated=[];
    for(let i=0;i<parts.length;){
      if(!active())throw Error('DEVICE_CANCELLED');
      const before=i===1&&prior?[...prior].slice(-90).join(''):'';
      const group=before?[before,parts[i]]:[parts[i]];
      let end=i+1;
      while(i>0&&end<parts.length&&group.length<3&&group.join('').length+parts[end].length<=185){
        group.push(parts[end++]);
      }
      const rows=parts.slice(i,end);
      let split;
      if(group.length>1){
        let token='71641';
        while(group.some(s=>s.includes(token)))token=String(Number(token)+1);
        let together='';
        try{together=await run(group.join(' '+token+' '));}
        catch{ /* A group may exceed the device limit. Retry its individual rows. */ }
        if(!active())throw Error('DEVICE_CANCELLED');
        const result=together.split(token).map(s=>s.trim());
        if(result.length===group.length&&result.every((s,j)=>s&&s.length<=8000&&
           numbers(group[j])===numbers(s)&&
           !missingTerms(termsIn(group[j],terms),s).length))split=before?result.slice(1):result;
      }
      if(split)translated.push(...split);
      else for(const line of rows){
        if(!active())throw Error('DEVICE_CANCELLED');
        translated.push(await run(line));
      }
      if(!active())throw Error('DEVICE_CANCELLED');
      i=end;
      progress?.(i);
    }
    return translated;
  }
  root.NovelReview=Object.freeze({inspect,termsIn,previousEpisode,contextual});
})(typeof window==='object'?window:globalThis);
