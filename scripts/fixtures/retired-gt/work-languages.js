// Historical fixture for the archived pilot editor tests only.
(() => {
  'use strict';
  const originals={en:'English',ko:'한국어',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia'};
  const names={...originals,fr:'Français',pt:'Português'};
  const copy={
    moonSense:["Check whether this means fifteen days or a full moon.","보름이 기간인지 보름달인지 확인하세요.","十五日間か満月かを確認してください。","请核对是十五天还是满月。","راجع إن كان المقصود خمسة عشر يومًا أم بدرًا.","Comprueba si significa quince días o luna llena.","Periksa apakah maksudnya lima belas hari atau bulan purnama."],
    periodSense:["Check the historical title or clothing term.","시대에 맞는 호칭과 복식 표현을 확인하세요.","時代に合った敬称や衣服の訳を確認してください。","请核对当时的称谓或服饰。","راجع اللقب أو الزي في سياقه التاريخي.","Revisa el tratamiento o la vestimenta de la época.","Periksa sapaan atau pakaian sesuai zaman."],
    horseSense:["Check whether 말 means a horse or speech.","‘말’이 동물인지 말소리인지 확인하세요.","「말」は馬か言葉か確認してください。","请核对“말”指马还是话语。","هل المقصود حصان أم كلام؟","Comprueba si 말 significa caballo o habla.","Periksa apakah 말 berarti kuda atau ucapan."],
    priorNames:["Names and titles in the previous approved episode","직전 회차 승인본의 이름·호칭","直前の承認済み話の人名と敬称","上一话已批准的姓名和称谓","الأسماء والألقاب في الحلقة السابقة المعتمدة","Nombres y tratamientos del episodio anterior aprobado","Nama dan sapaan di episode sebelumnya yang disetujui"],
    nameDrift:["Compare with the previous episode","직전 회차와 표기 비교","前話の表記と比較","与上一话的写法比较","قارن بالحلقة السابقة","Comparar con el episodio anterior","Bandingkan dengan episode sebelumnya"],
    freeBudget:["Free storage · source characters left","무료 저장 · 남은 원문 글자 수","無料保存枠・残り原文文字数","免费存储 · 剩余原文字数","التخزين المجاني · أحرف الأصل المتبقية","Almacenamiento gratuito · caracteres de origen restantes","Penyimpanan gratis · sisa karakter sumber"],
    jobsLeft:["Draft slots left","남은 번역 건수","残りの翻訳枠","剩余翻译名额","الترجمات المتبقية","Traducciones disponibles","Sisa kuota draf"],
    quotaStop:["Free limit reached or insufficient. No paid fallback.","무료 저장 한도가 부족합니다. 유료로 전환되지 않습니다.","無料枠が不足しています。有料には切り替わりません。","免费额度不足，不会转为付费。","الحصة المجانية لا تكفي. لن نستخدم خدمة مدفوعة.","Cuota gratuita insuficiente. No se activará un servicio de pago.","Kuota gratis tidak cukup. Layanan berbayar tidak akan diaktifkan."],
    batch:["Translate multiple episodes","여러 회차 번역","複数話を翻訳","批量翻译","ترجمة عدة حلقات","Traducir varios episodios","Terjemahkan beberapa episode"],
    batchHint:["Choose untranslated episodes. Drafts stay private until you approve each one.","미작성 회차를 선택하세요. 각 회차를 승인하기 전까지 초안은 비공개입니다.","未翻訳の話を選択してください。各話の承認まで下書きは非公開です。","选择未翻译的章节。草稿需逐话批准后才会公开。","اختر حلقات غير مترجمة. تبقى المسودات خاصة حتى تعتمد كل حلقة.","Elige episodios sin traducir. Cada borrador es privado hasta que lo apruebes.","Pilih episode yang belum diterjemahkan. Setiap draf tetap privat hingga disetujui."],
    estimate:["Check free allowance","무료 한도 확인","無料枠を確認","检查免费额度","تحقق من الحصة المجانية","Consultar cuota gratuita","Periksa kuota gratis"],
    characters:["Characters needed","필요 글자 수","必要文字数","所需字数","الأحرف المطلوبة","Caracteres necesarios","Karakter yang dibutuhkan"],
    runBatch:["Translate and save drafts","번역 후 초안 저장","翻訳して下書き保存","翻译并保存草稿","ترجمة وحفظ المسودات","Traducir y guardar borradores","Terjemahkan dan simpan draf"],
    finishFirst:["Save your current edits first.","작성 중인 내용을 먼저 저장하세요.","先に変更を保存してください。","请先保存修改。","احفظ تعديلاتك أولًا.","Guarda primero tus cambios.","Simpan perubahan terlebih dulu."],
    batchStopped:["Stopped. Saved drafts are safe. Refresh before retrying.","작업 중단. 저장된 초안은 유지됩니다. 새로고침 후 다시 시도하세요.","中断しました。保存済みの下書きは残ります。更新して再試行してください。","已停止。已保存的草稿会保留。请刷新后重试。","توقفت العملية. حُفظت المسودات السابقة. حدّث الصفحة قبل المحاولة.","Proceso detenido. Se conservan los borradores guardados. Actualiza antes de reintentar.","Proses terhenti. Draf tersimpan tetap ada. Muat ulang sebelum mencoba lagi."],
    draftCount:["Drafts saved","저장한 초안","保存した下書き","已保存草稿","المسودات المحفوظة","Borradores guardados","Draf tersimpan"],
    audience:["Translation statistics by language","언어별 번역 통계","言語別の翻訳統計","各语言翻译统计","إحصاءات الترجمة حسب اللغة","Estadísticas por idioma","Statistik terjemahan per bahasa"],
    readers:["Readers","독자 수","読者数","读者数","القراء","Lectores","Pembaca"],
    completion:["Completion","완독률","読了率","完读率","نسبة الإكمال","Finalización","Tingkat selesai"],
    statsHint:["Live editions only. Completion means reaching 90% of an episode. Small groups are hidden.","현재 공개본에서 회차의 90%까지 읽으면 완독으로 집계합니다. 소수 독자 통계는 숨깁니다.","公開中のみ。各話の90%到達で読了とし、少人数の数値は非表示です。","仅统计当前公开版。读到单话的90%计为完读。小样本不显示。","للنسخ المنشورة فقط. تُحتسب الحلقة عند بلوغ 90٪ منها. تُخفى المجموعات الصغيرة.","Solo versiones públicas actuales. Se cuenta al llegar al 90 % del episodio. Los grupos pequeños se ocultan.","Hanya versi publik saat ini. Selesai jika mencapai 90% episode. Kelompok kecil disembunyikan."],
    adminStats:["Current editions · Unique readers per language · Completion per reader and episode at 90%","현재 공개본 · 언어별 중복 제외 독자 수 · 독자별 회차의 90% 도달 기준","現在公開中・言語別の実読者数・各読者の各話90%到達率","当前公开版 · 按语言去重 · 每位读者每话读至90%计为完读","النسخ المنشورة حاليًا · قراء فريدون لكل لغة · 90٪ لكل قارئ وحلقة","Versiones actuales · Lectores únicos por idioma · 90 % por lector y episodio","Versi publik saat ini · Pembaca unik per bahasa · 90% per pembaca dan episode"],
    noLive:["No published translations yet.","아직 공개된 번역이 없습니다.","公開中の翻訳はありません。","暂无公开译文。","لا توجد ترجمات منشورة بعد.","Todavía no hay traducciones publicadas.","Belum ada terjemahan yang terbit."],
    optIn:["Offer translations","번역 제공","翻訳を提供","提供翻译","إتاحة الترجمة","Ofrecer traducciones","Sediakan terjemahan"],
    languageSettings:["Translation settings","번역 설정","翻訳設定","翻译设置","إعدادات الترجمة","Ajustes de traducción","Pengaturan terjemahan"],
    optHint:["Optional. Only approved versions in the selected languages are visible.","선택한 언어의 승인본만 공개됩니다. 번역 없이도 연재할 수 있습니다.","選択した言語の承認済み翻訳だけを公開します。設定は任意です。","仅公开所选语言的已批准版本。翻译为可选项。","الترجمة اختيارية. تظهر النسخ المعتمدة باللغات المحددة فقط.","Opcional. Solo se muestran versiones aprobadas en los idiomas elegidos.","Opsional. Hanya versi yang disetujui dalam bahasa terpilih yang tampil."],
    rights:["I hold the translation rights and agree to on-device translation and storage here.","번역 권한을 보유하며 기기 번역과 사이트 저장에 동의합니다.","翻訳権を保有し、端末での翻訳とサイトへの保存に同意します。","我拥有翻译权，同意在设备上翻译并在本站保存。","أملك حقوق الترجمة وأوافق على الترجمة على الجهاز والحفظ في الموقع.","Tengo los derechos y acepto traducir en el dispositivo y guardar en el sitio.","Saya memiliki hak terjemahan dan menyetujui penerjemahan di perangkat serta penyimpanan di situs."],
    applyTargets:["Save languages","언어 저장","言語を保存","保存语言","حفظ اللغات","Guardar idiomas","Simpan bahasa"],
    chooseTargets:["Select the original language and at least one other language.","원어와 번역할 언어를 한 개 이상 선택하세요.","原語と翻訳先を選んでください。","请选择原文和至少一种目标语言。","اختر اللغة الأصلية ولغة أخرى على الأقل.","Elige el idioma original y al menos otro idioma.","Pilih bahasa asli dan minimal satu bahasa lain."],
    targetChange:["Only checked languages will be shown. Existing approvals for these languages become visible again. Continue?","선택한 언어의 승인본만 독자에게 보입니다. 다시 선택한 언어의 기존 승인본도 공개할까요?","選択した言語の承認済み翻訳が再表示されます。続けますか？","只显示所选语言的已批准版本。再次选择将恢复公开，继续吗？","سيُعرض فقط ما اعتُمد من اللغات المحددة، بما فيها ما أعدت اختياره. هل تتابع؟","Solo se verán los idiomas seleccionados, incluidas las versiones aprobadas antes. ¿Continuar?","Hanya bahasa terpilih yang tampil, termasuk versi yang sudah disetujui. Lanjutkan?"],
    pause:["Hide all translations? Drafts and approvals will be kept.","번역본을 모두 숨길까요? 초안과 승인 기록은 유지됩니다.","すべて非表示にしますか？下書きと承認は保持されます。","隐藏所有译文？草稿和批准记录会保留。","إخفاء جميع الترجمات مع الاحتفاظ بالمسودات والموافقات؟","¿Ocultar todas las traducciones sin borrar borradores ni aprobaciones?","Sembunyikan semua terjemahan? Draf dan persetujuan tetap tersimpan."],
    withdraw:["Withdraw consent","번역 동의 철회","翻訳の同意を撤回","撤回翻译同意","سحب الموافقة","Retirar consentimiento","Cabut persetujuan"],
    withdrawCheck:["Withdrawing hides translations. New consent requires a new review. Continue?","동의 철회 시 번역이 숨겨지며 다시 동의하면 새 검수가 필요합니다. 계속할까요?","撤回すると非表示になり、再同意後に再確認が必要です。続けますか？","撤回将隐藏译文。重新同意后需再次审核。继续吗？","السحب يخفي الترجمة ويستلزم مراجعة جديدة عند تجديد الموافقة. هل تتابع؟","Retirar el consentimiento oculta las traducciones. Volver a aceptar requiere otra revisión. ¿Continuar?","Pencabutan menyembunyikan terjemahan. Persetujuan baru memerlukan tinjauan ulang. Lanjutkan?"],
    suggestions:["Suggested names and places","이름·지명 추천","人名・地名の候補","建议的人名和地名","أسماء وأماكن مقترحة","Nombres y lugares sugeridos","Saran nama dan tempat"],
    addTerm:["Add to glossary","용어집에 추가","用語集に追加","加入术语表","إضافة إلى المسرد","Añadir al glosario","Tambahkan ke glosarium"],
    targetTerm:["Translated name","번역할 표기","翻訳名","译名","الاسم المترجم","Nombre traducido","Nama terjemahan"],
    reportIssue:["Report a translation error","번역 오류 신고","誤訳を報告","报告翻译错误","إبلاغ عن خطأ في الترجمة","Informar de un error de traducción","Laporkan kesalahan terjemahan"],
    meaning:["Meaning","의미 오류","意味の誤り","语义错误","خطأ في المعنى","Significado","Makna"],
    name:["Name or place","인명·지명","人名・地名","人名或地名","اسم أو مكان","Nombre o lugar","Nama atau tempat"],
    missing:["Missing text","내용 누락","訳抜け","漏译","نص مفقود","Texto omitido","Teks hilang"],
    wording:["Unnatural phrasing","어색한 표현","不自然な表現","表达不自然","صياغة غير طبيعية","Expresión poco natural","Kalimat tidak alami"],
    sendIssue:["Send report","신고 보내기","報告を送信","提交报告","إرسال البلاغ","Enviar informe","Kirim laporan"],
    sentIssue:["Report received for this version.","이 번역본에 대한 신고가 접수됐습니다.","この版の報告を受け付けました。","已收到该版本的报告。","تم استلام البلاغ عن هذه النسخة.","Aviso recibido para esta versión.","Laporan versi ini diterima."],
    feedback:["Reader reports","독자 신고","読者の報告","读者反馈","بلاغات القراء","Avisos de lectores","Laporan pembaca"],
    reopen:["Revise translation","번역 수정","翻訳を修正","修改翻译","مراجعة الترجمة","Corregir traducción","Perbaiki terjemahan"],
    hideEdit:["Hide this translation and keep its text as a draft until you approve it again?","다시 승인할 때까지 이 번역을 숨기고 기존 내용을 초안으로 불러올까요?","再承認まで非表示にして下書きに戻しますか？","隐藏该译文并保留为草稿，直到再次批准？","إخفاء الترجمة والاحتفاظ بها كمسودة حتى اعتمادها مجددًا؟","¿Ocultar esta traducción y conservar el texto como borrador hasta aprobarla otra vez?","Sembunyikan dan simpan sebagai draf hingga disetujui kembali?"],
    settingsSaved:["Language settings saved.","언어 설정을 저장했습니다.","言語設定を保存しました。","语言设置已保存。","تم حفظ إعدادات اللغة.","Idiomas guardados.","Pengaturan bahasa disimpan."],
    eligible:["Publish a free novel episode before enabling translations.","무료 웹소설 회차를 발행한 뒤 번역을 켤 수 있습니다.","無料の小説話を公開してから翻訳を有効にしてください。","请先发布免费小说章节。","انشر فصلًا مجانيًا من الرواية أولًا.","Publica un capítulo gratuito antes de activar la traducción.","Terbitkan episode novel gratis sebelum mengaktifkan terjemahan."],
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
      for(const [key,name] of Object.entries(originals))make(select,'option',name).value=key;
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
