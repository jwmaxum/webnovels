(() => {
  'use strict';
  const names={en:'English',ko:'한국어',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia'};
  const copy={
    start:["Translate on this device","기기에서 번역 시작","この端末で翻訳を開始","在此设备上翻译","ترجمة على هذا الجهاز","Traducir en este dispositivo","Terjemahkan di perangkat ini"],
    packs:["Your browser may download a language pack. Text stays on this device until you save.","브라우저가 언어팩을 받을 수 있습니다. 저장하기 전에는 번역문을 전송하지 않습니다.","言語パックをダウンロードする場合があります。保存するまで翻訳は端末内に留まります。","浏览器可能下载语言包。保存前译文仅保留在本机。","قد ينزل المتصفح حزمة لغة. تبقى الترجمة على الجهاز حتى الحفظ.","El navegador puede descargar un paquete. La traducción se queda en este dispositivo hasta que la guardes.","Peramban mungkin mengunduh paket bahasa. Terjemahan tetap di perangkat hingga disimpan."],
    unsupported:["On-device translation is unavailable for this language pair here. Try a supported Chrome device, import a draft or translate manually.","이 기기에서 해당 언어 조합을 사용할 수 없습니다. 지원하는 Chrome 기기에서 열거나 초안을 불러오거나 직접 입력하세요.","この言語ペアは未対応です。対応するChromeで開くか、下書きの読み込みまたは手入力をお試しください。","此设备不支持该语言对。请使用支持的 Chrome 设备、导入草稿或手动输入。","هذا الزوج اللغوي غير متاح هنا. استخدم جهازًا يدعم Chrome أو استورد مسودة أو ترجم يدويًا.","Este par de idiomas no está disponible. Prueba con Chrome en un dispositivo compatible, importa un borrador o traduce a mano.","Pasangan bahasa ini tidak tersedia. Gunakan Chrome di perangkat yang didukung, impor draf, atau terjemahkan manual."],
    working:["Translating","번역 중","翻訳中","翻译中","جارٍ الترجمة","Traduciendo","Menerjemahkan"],
    saveDraft:["Save draft","검수 초안 저장","下書きを保存","保存草稿","احفظ المسودة","Guardar borrador","Simpan draf"],
    savedDraft:["Draft saved. Check the translation before publishing.","초안을 저장했습니다. 공개 전 내용을 확인하세요.","下書き保存済み。公開前に内容を確認してください。","草稿已保存。发布前请检查。","تم حفظ المسودة. راجعها قبل النشر.","Borrador guardado. Revísalo antes de publicar.","Draf disimpan. Tinjau sebelum terbit."],
    translation:["Translation","번역문","翻訳","译文","الترجمة","Traducción","Terjemahan"],
    target:["Target language","번역 언어","翻訳先","目标语言","اللغة الهدف","Idioma de destino","Bahasa tujuan"],
    stop:["Cancel translation","번역 중지","翻訳を中止","取消翻译","إيقاف الترجمة","Cancelar traducción","Batalkan terjemahan"],
    checks:["Passages to check","확인할 구간","要確認の箇所","待核对段落","مقاطع للمراجعة","Pasajes por revisar","Bagian untuk diperiksa"],
    next:["Next issue","다음 문제","次の箇所","下一处","الملاحظة التالية","Siguiente aviso","Masalah berikutnya"],
    only:["Show flagged only","확인할 구간만","要確認のみ","仅显示待核对项","الملاحظات فقط","Solo con avisos","Hanya yang ditandai"],
    term:["Check glossary","용어 불일치","用語を確認","核对术语","راجع المصطلحات","Revisar términos","Periksa istilah"],
    blank:["Missing translation","번역 누락","未翻訳","缺少翻译","ترجمة ناقصة","Falta la traducción","Terjemahan kosong"],
    negation:["Check negation","부정 표현 확인","否定表現を確認","核对否定表达","راجع النفي","Revisar negación","Periksa negasi"],
    referent:['Check who the action refers to','행동의 주체·대상 확인','動作の主体と対象を確認','核对动作的主体和对象','راجع الفاعل والمفعول به','Revisar sujeto y objeto','Periksa subjek dan objek'],
    number:["Check numbers or time","숫자·시간 확인","数値・時刻を確認","核对数字和时间","راجع الأرقام والوقت","Revisar cifras y hora","Periksa angka dan waktu"],
    artifact:["Broken text","깨진 문자","文字化け","异常字符","رموز تالفة","Texto dañado","Teks rusak"],
    short:["Possible omission","문장 누락 의심","訳抜けの可能性","可能漏译","احتمال وجود حذف","Posible omisión","Mungkin ada bagian hilang"],
    original:["Check untranslated text","원문 잔류 확인","原文の残りを確認","检查未翻译内容","راجع النص غير المترجم","Revisar texto sin traducir","Periksa teks asli"],
    caution:["These checks are hints. Review the full translation before approval.","자동 점검은 참고용입니다. 승인 전 전체 번역을 확인하세요.","自動検出は参考用です。承認前に全文を確認してください。","自动检查仅供参考。批准前请核对全文。","الملاحظات إرشادية. راجع الترجمة كاملة قبل الموافقة.","Los avisos son orientativos. Revisa todo antes de aprobar.","Penanda hanya saran. Tinjau seluruh terjemahan sebelum menyetujui."],
    publishWarnings:["Publish this language despite the remaining warnings?","남은 경고를 확인했습니다. 이 언어의 번역을 공개할까요?","警告を確認し、この言語の翻訳を公開しますか？","确认剩余提示后发布此语言版本？","هل تنشر ترجمة هذه اللغة رغم الملاحظات؟","¿Publicar esta traducción con los avisos pendientes?","Terbitkan terjemahan ini meski masih ada peringatan?"],
    context:["Translate adjacent passages together","앞뒤 문단을 함께 번역","前後の段落をまとめて翻訳","结合上下文翻译","ترجمة المقاطع المتجاورة معًا","Traducir pasajes contiguos juntos","Terjemahkan bagian berdekatan bersama"],
    prior:["Use the previous episode’s ending for context","직전 회차 끝부분을 문맥으로 사용","前話の末尾を参照","参考上一章结尾","استخدام نهاية الحلقة السابقة للسياق","Usar el cierre del episodio anterior","Gunakan akhir episode sebelumnya"],
    loadTerms:["Import work glossary (.json)","작품 용어집 불러오기 (.json)","作品の用語集を読み込む (.json)","导入作品术语表 (.json)","استيراد مصطلحات العمل (.json)","Importar glosario de la obra (.json)","Impor glosarium karya (.json)"],
    checkTerms:["Review the terms and save to apply them.","불러온 용어를 확인하고 저장하면 적용됩니다.","内容を確認して保存してください。","核对后保存以应用术语。","راجع المصطلحات واحفظها لتطبيقها.","Revisa y guarda los términos para aplicarlos.","Tinjau lalu simpan istilah untuk menerapkannya."],
    replace:["Replace the glossary in this form? Changes apply only after you save.","현재 입력한 용어를 바꿀까요? 저장해야 적용됩니다.","入力中の用語を置き換えますか？保存後に適用されます。","替换当前术语？保存后生效。","هل تستبدل المصطلحات؟ ستُطبق بعد الحفظ.","¿Reemplazar los términos? Se aplicarán al guardar.","Ganti istilah? Perubahan berlaku setelah disimpan."],
    reviewed:["I checked every passage against the original.","원문과 번역을 모두 대조했습니다.","全文を原文と照合しました。","已逐段核对原文。","راجعت كل المقاطع مع النص الأصلي.","He cotejado todo el texto con el original.","Semua bagian sudah saya cocokkan dengan naskah asli."],
    publish:["Approve and publish","승인하고 공개","承認して公開","批准并发布","الموافقة والنشر","Aprobar y publicar","Setujui dan terbitkan"],
    termsInfo:["One name, place or form of address per line. Original = Translation","인명·지명·호칭을 한 줄씩 입력하세요. 원어 = 번역어","人名・地名・呼称を1行ずつ。原語 = 訳語","人名、地名和称谓每行一条。原文 = 译文","اسم أو مكان أو لقب في كل سطر. الأصل = الترجمة","Un nombre, lugar o tratamiento por línea. Original = Traducción","Satu nama, tempat, atau sapaan per baris. Asli = Terjemahan"],
    importDraft:['Load local draft (.json) for this language','선택 언어의 로컬 초안 불러오기 (.json)','この言語の下書きを読み込む (.json)','导入此语言的本地草稿 (.json)','تحميل مسودة محلية لهذه اللغة (.json)','Cargar borrador local en este idioma (.json)','Muat draf lokal untuk bahasa ini (.json)'],
    occupied:['Use an empty draft to import.','빈 초안에만 불러올 수 있습니다.','空の下書きにのみ読み込めます。','只能导入空白草稿。','استورد إلى مسودة فارغة فقط.','Usa un borrador vacío.','Gunakan draf kosong.'],
    imported:['Loaded on this device. Review before saving.','기기에서 불러왔습니다. 검토 후 저장하세요.','読み込みました。確認して保存してください。','已载入本机，请审核后保存。','تم التحميل محليًا. راجع النص قبل الحفظ.','Borrador cargado. Revísalo antes de guardar.','Draf dimuat di perangkat. Tinjau sebelum menyimpan.'],
    importError:['Check the file, episode version and language.','파일과 회차 버전, 언어를 확인하세요.','ファイルと版、言語を確認してください。','请检查文件、章节版本和语言。','تحقق من الملف وإصدار الحلقة واللغة.','Comprueba el archivo, la versión y el idioma.','Periksa berkas, versi episode, dan bahasa.'],
    previous:['View previous translation','이전 번역 보기','以前の翻訳を見る','查看旧译文','عرض الترجمة السابقة',"Ver traducción anterior","Lihat terjemahan sebelumnya"],
    reference:['Previous version for reference only. Check each paragraph against the new original.','이전 버전의 참고용 번역입니다. 새 원문과 문단별로 대조하세요.','以前の翻訳です。新しい原文と段落ごとに照合してください。','旧译文仅供参考，请逐段核对新版原文。','النسخة السابقة للرجوع إليها فقط. قارن كل فقرة بالأصل الجديد.',"Solo como referencia. Compara cada párrafo con el nuevo original.","Hanya sebagai acuan. Bandingkan tiap paragraf dengan versi asli yang baru."],
    saved:['Approval recorded. Check the publication status in the review list.','승인을 기록했습니다. 검수함에서 공개 상태를 확인하세요.','承認を記録しました。確認一覧で公開状況をご確認ください。','已记录批准，请在审核列表查看发布状态。','تم تسجيل الموافقة. راجع حالة النشر في القائمة.',"Aprobación registrada. Comprueba el estado en la lista.","Persetujuan tercatat. Periksa status di daftar tinjauan."],
    source:['Original language','원어','原語','原文语言','اللغة الأصلية',"Idioma original","Bahasa asli"],
    unknown:['Not specified','미지정','未設定','未指定','غير محددة',"Sin especificar","Belum ditentukan"],
    available:['Episode translations','회차 번역','各話の翻訳','章节翻译','ترجمات الحلقات',"Traducciones del episodio","Terjemahan episode"],
    none:['Original only','원문만 제공','原文のみ','仅原文','النص الأصلي فقط',"Solo en versión original","Hanya versi asli"],
    unavailable:['Language information unavailable','언어 정보를 불러오지 못했습니다','言語情報を取得できません','无法加载语言信息','تعذر تحميل معلومات اللغة',"No se pudo cargar la información del idioma","Informasi bahasa tidak tersedia"],
    set:['Set original language','원어 지정','原語を設定','设置原文语言','تحديد اللغة الأصلية',"Definir idioma original","Pilih bahasa asli"],
    confirm:['Publish this language label? Contact support to correct it later.','이 원어를 표시할까요? 이후 정정은 고객지원에 요청하세요.','この原語を表示しますか？変更にはサポートへの連絡が必要です。','确认显示此原文语言？如需更正请联系客服。','هل تريد عرض هذه اللغة؟ لتصحيحها لاحقًا تواصل مع الدعم.',"¿Publicar este idioma? Para corregirlo después, contacta con soporte.","Tampilkan bahasa ini? Untuk mengubahnya nanti, hubungi dukungan."],
    queue:['Translation review','번역 검수함','翻訳の確認','翻译审核','مراجعة الترجمات',"Revisar traducciones","Tinjau terjemahan"],
    all:['All','전체','すべて','全部','الكل',"Todas","Semua"],
    attention:['Needs review','검수 필요','要確認','待审核','تحتاج إلى مراجعة',"Por revisar","Perlu ditinjau"],
    EMPTY:['Not started','미작성','未着手','未开始','لم تبدأ',"Sin empezar","Belum dimulai"],
    DRAFT:['Review draft','초안 검수','下書きを確認','审核草稿','مراجعة المسودة',"Revisar borrador","Tinjau draf"],
    CHANGED:['New review required','재검수 필요','再確認が必要','需要重新审核','تجب إعادة المراجعة',"Revisar de nuevo","Perlu ditinjau ulang"],
    LIVE:['Published','공개 중','公開中','已发布','منشورة',"Publicada","Diterbitkan"],
    HELD:['On hold','관리자 보류','保留中','已暂停','معلّقة',"En espera","Ditangguhkan"],
    HIDDEN:['Not public','비공개','非公開','未公开','غير منشورة',"Privada","Tidak dipublikasikan"],
    FAILED:['Failed','처리 실패','失敗','失败','تعذرت المعالجة',"Error","Gagal"],
    PROCESSING:['Processing','처리 중','処理中','处理中','قيد المعالجة',"En curso","Sedang diproses"],
    restart:['Review the updated original','변경된 원문으로 재검수','更新された原文を確認','重新审核新版原文','مراجعة النص الأصلي المحدّث',"Revisar el original actualizado","Tinjau naskah yang diperbarui"],
    changed:['The original changed. Previous translations are hidden. Start a new review for this episode? Nothing will be published.','원문이 바뀌어 이전 번역이 숨겨졌습니다. 같은 회차의 새 원문으로 검수를 시작할까요? 승인 전까지 공개되지 않습니다.','原文が更新され、以前の翻訳は非公開です。この話の再確認を始めますか？承認まで公開されません。','原文已更新，旧译文已隐藏。开始重新审核本话吗？批准前不会公开。','تغيّر الأصل وأُخفيت الترجمات السابقة. هل تبدأ مراجعة هذه الحلقة؟ لن تُنشر قبل الموافقة.',"El original ha cambiado. Las traducciones anteriores se han ocultado. ¿Iniciar la revisión sin publicar?","Naskah asli berubah. Terjemahan lama disembunyikan. Mulai tinjauan baru tanpa menerbitkan?"],
    discard:['Discard unsaved changes?','저장하지 않은 변경을 버릴까요?','未保存の変更を破棄しますか？','放弃未保存的更改？','هل تريد تجاهل التغييرات غير المحفوظة؟',"¿Descartar los cambios sin guardar?","Buang perubahan yang belum disimpan?"],
    verify:['Check names, negation, paragraph order and the ending before approval.','승인 전에 인명, 부정 표현, 문단 순서와 결말을 확인하세요.','承認前に人名、否定表現、段落順、結末を確認してください。','批准前请核对人名、否定表达、段落顺序和结局。','راجع الأسماء والنفي وترتيب الفقرات والنهاية قبل الموافقة.',"Antes de aprobar, comprueba nombres, negaciones, orden de los párrafos y desenlace.","Periksa nama, kalimat negatif, urutan paragraf, dan akhir cerita sebelum menyetujui."],
    refresh:['Refresh status','상태 새로고침','状態を更新','刷新状态','تحديث الحالة',"Actualizar estado","Segarkan status"]
  };
  const t=k=>copy[k]?.[Object.keys(names).indexOf(window.ReaderI18n?.locale?.())]||copy[k]?.[0]||k;
  const make=(parent,tag,value='')=>{const el=document.createElement(tag);el.textContent=value;parent.append(el);return el;};
  const bindings=new WeakMap();
  function label(el,render){
    el.dataset.languageCopy='';el.translate=false;bindings.set(el,render);el.textContent=render();return el;
  }
  window.addEventListener('reader:localechange',()=>document.querySelectorAll('[data-language-copy]').forEach(el=>{
    const render=bindings.get(el);if(render)el.textContent=render();
  }));
  const review=(id,data)=>window.WebNovelsAuth.api('/api/v2/creator/translation-review?workId='+encodeURIComponent(id),
    data?{method:'POST',body:JSON.stringify(data)}:{});
  async function owner(root,id,valid){
    const panel=document.createElement('div');panel.className='work-language';root.prepend(panel);
    const current=()=>valid()&&panel.isConnected;
    const error=()=>{if(current()){panel.replaceChildren();label(make(panel,'span'),()=>t('unavailable'));}};
    function display(data){
      if(!current())return;
      panel.replaceChildren();
      label(make(panel,'strong'),()=>t('source')+' · '+(names[data.source]||t('unknown')));
      if(data.source)return;
      const field=make(panel,'label');label(make(field,'span'),()=>t('set'));
      const select=make(field,'select');select.className='form-control';
      make(select,'option','—').value='';
      for(const [key,name] of Object.entries(names))make(select,'option',name).value=key;
      const save=label(make(panel,'button'),()=>t('set'));save.type='button';save.className='btn btn-outline';save.disabled=true;
      select.onchange=()=>{save.disabled=!select.value;};
      save.onclick=async()=>{
        if(!current()||!select.value||!window.confirm(names[select.value]+' · '+t('confirm')))return;
        save.disabled=select.disabled=true;
        try{display(await review(id,{action:'source',locale:select.value}));}catch{error();}
      };
    }
    try{display(await review(id));}catch{error();}
  }
  const turns=new WeakMap();
  async function lookup(id){
    const response=await fetch('/api/v2/reader/work-languages?workId='+encodeURIComponent(id),{cache:'no-store',credentials:'omit'});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(!Array.isArray(data.items))throw Error();
    return data;
  }
  async function reader(id,valid){
    const panel=document.getElementById('detailLanguages'),list=document.getElementById('detailEpisodeList');
    if(!panel||!list)return;
    const token=Symbol();turns.set(panel,token);
    const current=()=>turns.get(panel)===token&&valid();
    const clear=()=>{panel.replaceChildren();list.querySelectorAll('.episode-languages').forEach(n=>n.remove());};
    clear();panel.hidden=true;
    let data;
    try{
      data=await lookup(id);
    }catch{
      if(!current())return;
      panel.hidden=false;label(make(panel,'span'),()=>t('unavailable'));
      const retry=label(make(panel,'button'),()=>t('refresh'));retry.type='button';retry.className='btn btn-outline';retry.onclick=()=>reader(id,valid);return;
    }
    if(!current())return;
    const old=document.getElementById('detailOriginalLanguage');if(old)old.hidden=true;
    const byNumber=new Map(),all=new Set();
    for(const {number,locale} of data.items){
      if(!Number.isSafeInteger(number)||number<1||!Object.hasOwn(names,locale))continue;
      if(!byNumber.has(number))byNumber.set(number,new Set());
      byNumber.get(number).add(locale);all.add(locale);
    }
    panel.hidden=false;
    label(make(panel,'strong'),()=>t('source')+' · '+(names[data.source]||t('unknown')));
    label(make(panel,'span'),()=>all.size?t('available')+' · '+[...all].map(k=>names[k]).join(' / '):t('none'));
    for(const row of list.querySelectorAll('[data-language-episode]')){
      const number=Number(row.dataset.languageEpisode),locales=byNumber.get(number);
      if(!all.size)continue;
      const line=document.createElement('div');line.className='episode-languages';
      label(make(line,'small'),()=>locales?t('available'):t('none'));
      for(const locale of locales||[]){
        const link=make(line,'a',names[locale]);link.lang=locale;link.dir='auto';
        link.href='/read/'+encodeURIComponent(id)+'/'+number+'#translation='+encodeURIComponent(locale);
        link.setAttribute('aria-label','#'+number+' · '+names[locale]);
      }
      row.after(line);
    }
  }
  window.addEventListener('pageshow',event=>{
    const panel=document.getElementById('readerNovelTranslation');
    if(event.persisted&&window.currentActiveView==='view-reader'&&panel&&!panel.hidden)window.location.reload();
  });
  window.WorkLanguages=Object.freeze({t,names,label,review,owner,reader,lookup});
})();
