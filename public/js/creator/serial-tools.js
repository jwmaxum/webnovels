(() => {
  'use strict';
  const labels={
    date:['Published / scheduled','발행일 / 예약일','公開日・予約日','发布或预约时间','النشر أو الموعد'],
    guide:['Save a draft, then publish now or schedule it. The first two episodes are free for members. Check the price before episode 3.','원고를 저장하고 바로 발행하거나 예약하세요. 회원은 1~2화를 무료로 읽습니다. 3화 발행 전 가격을 확인하세요.','下書きを保存し、公開または予約してください。会員は最初の2話が無料です。第3話の前に価格を確認してください。','保存草稿后立即发布或预约。会员可免费阅读前两话，请在发布第3话前核对价格。','احفظ المسودة ثم انشرها أو جدولها. أول حلقتين مجانيتان للأعضاء. تحقق من السعر قبل نشر الثالثة.'],
    PUBLISHED:['Published','공개','公開','已发布','منشور'],
    DRAFT:['Private','비공개','非公開','未公开','خاص'],
    PENDING:['Scheduled','예약','予約済み','已预约','مجدول'],
    RUNNING:['Publishing','발행 처리 중','公開処理中','发布中','جارٍ النشر'],
    FAILED:['Schedule failed','예약 실패','予約失敗','预约失败','تعذرت الجدولة'],
    CANCELLED:['Cancelled','예약 취소','予約取消','已取消','ملغى'],
    view:['Read published episode','발행한 본문 보기','公開版を読む','阅读已发布章节','قراءة الحلقة المنشورة'],
    manage:['Manage','관리','管理','管理','إدارة'],
    reads:['Member reads','회원 열람수','会員閲覧数','会员阅读次数','قراءات الأعضاء'],
    state:['Status','상태','状態','状态','الحالة'],
    sales:['Purchases','구매 수','購入数','购买次数','المشتريات'],
    earned:['Estimated earnings','예상 작가 수익','推定収益','预计作者收益','أرباح الكاتب المقدّرة'],
    note:['Bundles count once per included paid episode. Monthly rounding and the applicable author share are included. Estimates are in points, before payout.','묶음은 유료 회차마다 1건으로 계산합니다. 월별 반올림 배분과 작가 배분율을 반영한 지급 전 예상 포인트입니다.','セットは対象の有料話ごとに1件です。月別の端数と分配率を反映した支払前の推定ポイントです。','套购按每个付费章节计一次。预计积分已按月分配尾差并计入作者分成，尚未结算。','تُحسب الباقة مرة لكل حلقة مدفوعة. التقدير بالنقاط قبل الدفع ويشمل حصة الكاتب وفروق التقريب الشهرية.'],
    start:['First 3 episodes','첫 3화 발행','最初の3話','发布前3话','نشر أول 3 حلقات'],
    write:['Write the next episode','다음 회차 작성','次の話を書く','撰写下一话','كتابة الحلقة التالية'],
    plan:['Manage publication and schedule','발행·예약 관리','公開・予約の管理','管理发布和预约','إدارة النشر والجدولة'],
    next:['Next release','다음 공개','次の公開','下次发布','النشر التالي'],
    final:['Finale scheduled','완결편 예약','最終話を予約済み','已预约完结篇','تمت جدولة الحلقة الأخيرة'],
    done:['Completed','완결','完結','已完结','مكتمل'],
    check:['Check failed schedules','예약 실패 확인','予約失敗を確認','查看预约失败','مراجعة الجدولة المتعثرة'],
    retry:['Resume pending uploads','미완료 업로드 이어서 처리','未完了の処理を再開','继续未完成的上传','استئناف الرفع المعلّق'],
    local:['Pending images can be recovered on this device for up to 7 days. Keep your originals.','미완료 이미지는 이 기기에서 최대 7일간 복구할 수 있습니다. 원본은 따로 보관하세요.','未完了の画像はこの端末で最長7日間復元できます。原本は保管してください。','未完成的图片可在此设备上恢复，最长7天。请保留原件。','يمكن استعادة الصور المعلقة على هذا الجهاز لمدة تصل إلى 7 أيام. احتفظ بالأصول.'],
    offline:['Local recovery unavailable. Keep this tab open and retain the originals.','기기 복구 저장 불가. 탭을 열어 두고 원본을 보관하세요.','端末に保存できません。タブを閉じず原本を保管してください。','无法在设备上保存。请保持页面打开并保留原件。','تعذر الحفظ محليًا. أبقِ الصفحة مفتوحة واحتفظ بالأصول.'],
    split:['Split a tall image','긴 이미지 나누기','縦長画像を分割','切分长图','تقسيم صورة طويلة'],
    limit:['Choose one JPEG or PNG up to 32 MiB and 40 MP. Check available episode space.','32 MiB·4천만 화소 이하 JPEG/PNG 한 장을 선택하고 회차 여유 용량을 확인하세요.','32 MiB・4000万画素以下のJPEG/PNGを1枚選び、空き容量を確認してください。','请选择一张不超过32 MiB、4000万像素的JPEG或PNG，并检查本话容量。','اختر صورة JPEG أو PNG حتى 32 MiB و40 ميغابكسل وتحقق من المساحة.'],
    parts:['Upload numbered PNG slices in order? Keep the original on your device.','번호순으로 분할한 PNG를 업로드할까요? 원본은 기기에 보관하세요.','分割したPNGを順にアップロードしますか？原本は保管してください。','按顺序上传切分的PNG吗？请保存原件。','هل تريد رفع الأجزاء بصيغة PNG بالترتيب؟ احتفظ بالأصل.'],
    pending:['Pending','미완료','未完了','待处理','معلّق'],
    ready:['Included','회차 포함','収録','已加入','مضاف']
  };
  const t=k=>labels[k][['en','ko','ja','zh-Hans','ar'].indexOf(window.ReaderI18n?.locale?.())]||labels[k][0];
  const scope=c=>JSON.stringify([c.userId,String(c.workId),c.id]);
  async function store(fn){
    const db=await new Promise((resolve,reject)=>{
      const r=indexedDB.open('webnovels-pending-panels',1);
      r.onupgradeneeded=()=>{const s=r.result.createObjectStore('images',{keyPath:['scope','id']});s.createIndex('expires','expires');s.createIndex('scope','scope');};
      r.onerror=r.onblocked=()=>reject(Error('CACHE'));
      r.onsuccess=()=>resolve(r.result);
    });
    try{return await new Promise((resolve,reject)=>{
      const tx=db.transaction('images','readwrite');
      tx.onabort=()=>reject(tx.error);
      const result=fn(tx.objectStore('images'));
      tx.oncomplete=()=>resolve(result?.result);
    });}finally{db.close();}
  }
  const cache={
    save:(c,items)=>store(s=>{for(const {asset,file} of items)s.put({scope:scope(c),id:asset.id,asset,file,expires:Date.now()+604800000});}),
    remove:(c,id)=>store(s=>s.delete([scope(c),id])),
    load:c=>store(s=>{
      const expired=s.index('expires').openCursor(IDBKeyRange.upperBound(Date.now()));
      expired.onsuccess=()=>{const cur=expired.result;if(cur){cur.delete();cur.continue();}};
      return s.index('scope').getAll(scope(c));
    }).then(rows=>rows.filter(r=>r.expires>Date.now() && r.scope===scope(c)).sort((a,b)=>a.expires-b.expires||a.asset.queueOrder-b.asset.queueOrder))
  };
  async function split(file,slots,bytes){
    if(!['image/jpeg','image/png'].includes(file.type)||file.size>33554432)throw Error('LIMIT');
    const header=window.CreatorFileImage.dimensions(new Uint8Array(await file.arrayBuffer()),{maxEdge:40000000,maxPixels:40000000});
    if(header.type!==file.type)throw Error('LIMIT');
    const image=await createImageBitmap(file),parts=[],canvas=document.createElement('canvas');
    try{
      if(image.width>12000||image.width*image.height>40000000)throw Error('LIMIT');
      const height=Math.min(4096,Math.floor(1500000/image.width));
      if(Math.ceil(image.height/height)>slots)throw Error('LIMIT');
      canvas.width=image.width;
      for(let y=0;y<image.height;y+=height){
        canvas.height=Math.min(height,image.height-y);
        canvas.getContext('2d').drawImage(image,0,-y);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        if(!blob||blob.size>8388608||(bytes-=blob.size)<0)throw Error('LIMIT');
        parts.push(new File([blob],file.name.replace(/\.[^.]+$/,'').slice(0,150)+'-'+String(parts.length+1).padStart(3,'0')+'.png',{type:'image/png'}));
      }
      return parts;
    }finally{image.close();canvas.width=canvas.height=0;}
  }
  window.SerialTools={t,cache,split};
})();
