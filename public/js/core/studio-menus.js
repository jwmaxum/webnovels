// Presentation only. Never translate manuscript text, work titles or account data.
(function () {
  'use strict';
  const rows = `Mark this as the final episode|이 회차로 완결|この話を最終話にする|将本话设为最终话|تعيين هذه الحلقة كحلقة أخيرة
The series will be marked complete when this episode goes live.|이 회차가 실제로 공개되면 작품이 완결로 표시됩니다.|この話の公開時に作品が完結になります。|本话公开时作品将标为完结。|سيُصنّف العمل كمكتمل عند نشر هذه الحلقة.
Final episode|완결편|最終話|最终话|الحلقة الأخيرة
Mark as complete|완결로 표시|完結にする|标为完结|تحديد كمكتمل
Complete this series with episode {n}? The published content will stay unchanged.|{n}화를 마지막으로 작품을 완결 처리할까요? 공개된 본문은 변경되지 않습니다.|第{n}話で完結にしますか？本文は変更されません。|确认以第{n}话完结？正文不会更改。|هل تريد إنهاء العمل بالحلقة {n}؟ لن يتغير المحتوى.
Series completed.|작품을 완결로 표시했습니다.|完結にしました。|作品已完结。|تم تحديد العمل كمكتمل.
Final episode scheduled.|완결편을 예약했습니다.|最終話を予約しました。|已预约最终话。|تمت جدولة الحلقة الأخيرة.
Check the last public episode and any scheduled episodes.|마지막 공개 회차와 예약 순서를 확인해주세요. 완결편보다 뒤에 공개될 예약이 없어야 합니다.|最終公開話と予約順を確認してください。|请检查最后公开的章节与排期。|تحقق من آخر حلقة منشورة ومواعيد النشر.
Reopen the series or cancel the scheduled finale before adding episodes.|새 회차를 추가하려면 연재를 재개하거나 완결편 예약을 취소해주세요.|連載を再開するか最終話の予約を解除してください。|请恢复连载或取消最终话预约。|استأنف النشر أو ألغِ جدولة الحلقة الأخيرة.
Move up|위로|上へ|上移|تحريك لأعلى
Move down|아래로|下へ|下移|تحريك لأسفل
Cover image|대표 이미지|代表画像|封面图|صورة الغلاف
Remove from episode|회차에서 제외|この話から外す|从本话移除|إزالة من الحلقة
Replace panel|컷 교체|画像を交換|替换画格|استبدال اللوحة
Add to episode|회차에 추가|この話に追加|添加到本话|إضافة للحلقة
Resume processing|이어서 처리|処理を再開|继续处理|استئناف المعالجة
Cancel upload|업로드 취소|アップロードを取消|取消上传|إلغاء الرفع
Download original|원본 다운로드|原本をダウンロード|下载原图|تنزيل الأصل
View image|이미지 확인|画像を確認|查看图片|عرض الصورة
Loading image|이미지 확인 중|画像を読込中|正在加载图片|جارٍ تحميل الصورة
Webtoon images|웹툰 이미지 원고|マンガ画像|漫画图片|صور الحلقة
Add in order|추가 순서|追加順|添加顺序|ترتيب الإضافة
Contributors (optional)|참여 작가 (선택)|共同制作者（任意）|参与作者（可选）|المساهمون (اختياري)
Vertical preview|세로 미리보기|縦読みプレビュー|纵向预览|معاينة عمودية
Reload list|목록 다시 불러오기|一覧を再読込|重新加载列表|إعادة تحميل القائمة
Find a menu or task|메뉴·업무 찾기|メニュー・業務検索|查找菜单或任务|البحث عن قائمة أو مهمة
Search admin menus and tasks|관리자 메뉴·업무 찾기|管理メニュー検索|搜索管理菜单|البحث في قوائم الإدارة
Recommendations, authors, payouts…|추천, 작가, 정산 등 업무명|おすすめ、作者、精算など|推荐、作者、结算等|التوصيات والمؤلفون والمستحقات
Find|찾기|検索|查找|بحث
Create work|새 작품|新しい作品|新作品|عمل جديد
Create your first work|첫 작품 등록하기|最初の作品を登録|创建第一部作品|أنشئ عملك الأول
Load more|더 불러오기|さらに表示|加载更多|عرض المزيد
List|목록|一覧|列表|قائمة
All my works|내 작품 전체|全作品|我的全部作品|جميع أعمالي
Private and drafts|비공개 / 초안|非公開・下書き|私密与草稿|الخاصة والمسودات
Public|공개|公開|公开|عام
Trash|휴지통|ゴミ箱|回收站|المهملات
Delete permanently|영구 삭제|完全に削除|永久删除|حذف نهائي
Save settings|설정 저장|設定を保存|保存设置|حفظ الإعدادات
Create private work|비공개 작품 만들기|非公開作品を作成|创建私密作品|إنشاء عمل خاص
Check or retry|등록 결과 확인 / 재시도|登録確認・再試行|检查或重试|تحقق أو أعد المحاولة
Request restoration|복구 검토 요청|復元を申請|申请恢复|طلب الاستعادة
Restore privately|비공개로 복구|非公開で復元|恢复为私密|استعادة كعمل خاص
Request deletion|삭제 검토 요청|削除を申請|申请删除|طلب الحذف
Request withdrawal|공개 중단 검토 요청|公開停止を申請|申请停止公开|طلب إيقاف النشر
Apply changes or request review|수정 반영 또는 검토 요청|変更を反映または審査を依頼|应用修改或提交审核|تطبيق التغييرات أو طلب المراجعة
Changes go live upon approval|공개본 수정은 승인 시 반영됩니다|承認後に変更を公開|审核后公开修改|تنشر التغييرات بعد الموافقة
Publish this version|선택한 버전 게시|選択した版を公開|发布此版本|نشر هذه النسخة
Scheduled time|예약 시각|公開予定時刻|发布时间|موعد النشر
Save recurring schedule|반복 규칙 저장|繰り返しを保存|保存重复规则|حفظ جدول التكرار
Use next slot|다음 슬롯 자동 채우기|次の枠を使用|使用下一时段|استخدام الموعد التالي
Publish draft|원고 발행|原稿を公開|发布稿件|نشر المسودة
Saved preview|저장본 미리보기|保存版プレビュー|预览已保存版本|معاينة المحفوظ
Close publishing dialog|게시 화면 닫기|公開画面を閉じる|关闭发布窗口|إغلاق نافذة النشر
Episode {n}|{n}화|第{n}話|第{n}话|الحلقة {n}
Next · Episode {n}|다음 · {n}화|次回 · 第{n}話|下一话 · 第{n}话|التالية · الحلقة {n}
Previous|직전 공개|前の公開話|上一已发布话|السابقة
Episode title|회차 제목|各話タイトル|章节标题|عنوان الحلقة
Number pending|번호 확인 중|番号を確認中|正在查询编号|جارٍ التحقق
Check at publication|발행 시 번호 확인|公開時に番号を確認|发布时确认编号|تأكيد الرقم عند النشر
Refresh episode number|회차 번호 새로고침|話数を更新|刷新编号|تحديث رقم الحلقة
My works|내 작품|作品一覧|我的作品|أعمالي
Write|원고 작성|執筆|创作|كتابة
Account and activity|내 정보·활동|アカウントと活動|账户与动态|الحساب والنشاط
Overview|활동 요약|活動概要|动态概览|نظرة عامة
Earnings|수익 내역|収益|收益明细|الأرباح
Profile and payout wallet|내 정보·정산 지갑|プロフィール・受取ウォレット|个人资料与收款钱包|الملف ومحفظة الدفع
Help and feedback|문의·피드백|お問い合わせ|咨询与反馈|الدعم والملاحظات
Reader home|독자 홈으로|読者ホーム|读者首页|الرئيسية
Sign out|작가 로그아웃|ログアウト|退出登录|تسجيل الخروج
New work|새 작품 등록|新規作品|新建作品|عمل جديد
Payout settings|정산 정보 관리|振込設定|收款设置|إعدادات الدفع
Choose a work|작품을 선택해주세요|作品を選択|请选择作品|اختر عملاً
Work|작성할 작품|作品|作品|العمل
Work settings|작품 설정|作品設定|作品设置|إعدادات العمل
Change cover|썸네일 변경|表紙を変更|更换封面|تغيير الغلاف
Upload images|이미지 업로드|画像を追加|上传图片|رفع الصور
New draft|새 원고|新しい原稿|新建草稿|مسودة جديدة
Delete draft|미발행 원고 삭제|未公開原稿を削除|删除未发布草稿|حذف المسودة
Load|불러오기|読み込む|载入|فتح
Save|저장|保存|保存|حفظ
Preview|미리보기|プレビュー|预览|معاينة
Publish|발행 옵션|公開設定|发布选项|النشر
Publish now|지금 발행|今すぐ公開|立即发布|نشر الآن
Schedule|예약 발행|予約公開|定时发布|جدولة النشر
Request review|수정 검토 요청|変更審査を依頼|提交修改审核|طلب مراجعة
Preview draft|원고 미리보기|原稿プレビュー|预览草稿|معاينة المسودة
Write next episode|다음 회차 작성|次の話を書く|写下一话|كتابة الحلقة التالية
View work (new tab)|작품 전체 보기 (새 창)|作品を見る（新しいタブ）|查看作品（新标签页）|عرض العمل (تبويب جديد)
Copy episode link|발행 링크 복사|公開リンクをコピー|复制章节链接|نسخ رابط الحلقة
Episodes and schedule|회차·예약 관리|各話・予約管理|章节与排期|الحلقات والجدولة
Read episode {n} (new tab)|{n}화 독자 화면 보기 (새 창)|第{n}話を読む（新しいタブ）|阅读第{n}话（新标签页）|قراءة الحلقة {n} (تبويب جديد)
Saved drafts|저장한 원고|保存済み原稿|已保存草稿|المسودات المحفوظة
Refresh list|목록 새로고침|一覧を更新|刷新列表|تحديث القائمة
Story notes|작품 설정집 (Lorebook)|設定資料|作品设定|ملاحظات القصة
Manuscript|원고 본문|本文|正文|نص الحلقة
Author note|작가의 말|作者コメント|作者的话|ملاحظة المؤلف
Optional|선택|任意|可选|اختياري
Formatting and versions|서식·버전 도구|書式と履歴|格式与版本|التنسيق والإصدارات
Files and backups|파일 가져오기·백업|ファイルとバックアップ|文件与备份|الملفات والنسخ الاحتياطية
Import manuscript|원고 파일 가져오기|原稿を取り込む|导入稿件|استيراد المخطوطة
Download draft|원고 다운로드|原稿をダウンロード|下载草稿|تنزيل المسودة
Back up older draft|이전 원고 백업|旧原稿を保存|备份旧稿|نسخ المسودة السابقة
Undo formatting or restore|서식·복구 실행 취소|書式・復元を取り消す|撤销格式或恢复|تراجع عن التنسيق أو الاستعادة
Focus mode|집중 편집|集中モード|专注模式|وضع التركيز
Bold|굵게|太字|粗体|عريض
Italic|기울임|斜体|斜体|مائل
Underline|밑줄|下線|下划线|تسطير
Left|왼쪽|左揃え|左对齐|يسار
Center|가운데|中央揃え|居中|وسط
Right|오른쪽|右揃え|右对齐|يمين
Indent|들여쓰기|字下げ|缩进|مسافة بادئة
Dialogue|대화문|会話文|对话|حوار
Clean spacing|공백 정리|空白を整理|整理空格|ضبط المسافات
Save version|버전 저장|履歴を保存|保存版本|حفظ إصدار
Compare and restore|버전 비교·복구|比較・復元|比较与恢复|مقارنة واستعادة
Novel|웹소설|小説|小说|رواية
Webtoon|웹툰|ウェブトゥーン|漫画|ويب تون
Episodes and views|회차·열람 관리|各話と閲覧数|章节与阅读量|الحلقات والمشاهدات
Manage work|작품 관리|作品管理|管理作品|إدارة العمل
Edit|수정|編集|编辑|تعديل
Delete|삭제|削除|删除|حذف
Cancel|취소|キャンセル|取消|إلغاء
Close|닫기|閉じる|关闭|إغلاق
Search|검색|検索|搜索|بحث
Back|돌아가기|戻る|返回|رجوع
Save and write|저장하고 원고 작성|保存して執筆|保存并创作|حفظ وكتابة
Published: {title} · Episode {n}|「{title}」 {n}화가 운영 사이트에 즉시 등록되었습니다.|公開済み · {title} 第{n}話|已发布 · {title} 第{n}话|تم النشر · {title} الحلقة {n}
Scheduled: {title} · Episode {n}|「{title}」 {n}화가 예약 등록되었습니다.|予約済み · {title} 第{n}話|已排期 · {title} 第{n}话|تمت الجدولة · {title} الحلقة {n}
Link copied.|발행 링크를 복사했습니다.|リンクをコピーしました。|链接已复制。|تم نسخ الرابط.
Copy the address below.|아래 주소를 선택해 직접 복사해주세요.|下のアドレスをコピーしてください。|请复制下方地址。|انسخ العنوان أدناه.
Opening the next draft…|다음 원고를 여는 중입니다.|次の原稿を開いています…|正在打开下一篇草稿…|جارٍ فتح المسودة التالية…
Admin|관리자|管理者|管理员|المشرف
Operations|운영 홈|運営ホーム|运营首页|لوحة الإدارة
Operations overview|운영 현황|運営状況|运营概览|نظرة عامة
Content and display|콘텐츠·전시|コンテンツ・掲載|内容与展示|المحتوى والعرض
Works and episodes|작품·회차|作品・各話|作品与章节|الأعمال والحلقات
Find episodes|회차 조회|各話検索|查询章节|بحث الحلقات
Recommendations and home|추천·홈 구성|おすすめ・ホーム|推荐与首页|التوصيات والرئيسية
Notices and policies|공지·정책|お知らせ・規約|公告与政策|الإعلانات والسياسات
Members|회원 관리|会員管理|会员管理|الأعضاء
Readers|독자|読者|读者|القراء
Authors|작가|作者|作者|المؤلفون
Payments and payouts|결제·정산|決済・精算|支付与结算|المدفوعات والمستحقات
Payments and deposits|결제·입금|決済・入金|支付与入账|المدفوعات والإيداعات
Refunds and points|환불·포인트|返金・ポイント|退款与积分|المبالغ المستردة والنقاط
Author payouts|작가 정산|作者精算|作者结算|مستحقات المؤلفين
Reconciliation|대사|照合|对账|المطابقة
Inbox|통합처리함|受信箱|处理中心|الوارد
Reports and changes|신고·변경 검토|通報・変更審査|举报与修改审核|البلاغات والتعديلات
Copyright reports|저작권 신고|著作権通報|版权举报|بلاغات حقوق النشر
Draft recovery|원고 복구|原稿復元|稿件恢复|استعادة المسودات
Appeals|이의제기|異議申立て|申诉|الاعتراضات
Support and operations|문의·운영 현황|問い合わせ・運営|咨询与运营|الدعم والعمليات
Settings|설정|設定|设置|الإعدادات
Service policies|서비스 정책|サービス方針|服务政策|سياسات الخدمة
Service status|서비스 상태|サービス状況|服务状态|حالة الخدمة
Admins and permissions|서브관리자 등록·권한|副管理者と権限|子管理员与权限|المشرفون والصلاحيات
Audit log|감사 기록|監査ログ|审计日志|سجل التدقيق
System health|운영 상태|稼働状況|运行状态|حالة النظام
Restricted test tools|제한된 시험 도구|制限付きテスト|受限测试工具|أدوات الاختبار المقيدة
Admin center|관리자 센터|管理センター|管理中心|مركز الإدارة
Site operations|서비스 운영|サイト運営|站点运营|إدارة الموقع
Language|표시 언어|表示言語|显示语言|اللغة
Device language|기기 언어|端末の言語|设备语言|لغة الجهاز
Author studio|작가 전용 스튜디오|作者スタジオ|作者工作室|استوديو المؤلف
Author studio · Write|작가 스튜디오 · 원고 작성|作者スタジオ · 執筆|作者工作室 · 创作|استوديو المؤلف · كتابة
Private draft|비공개 원고|非公開原稿|私密草稿|مسودة خاصة
Published draft|발행한 보관 원고|公開済み原稿|已发布稿件|مسودة منشورة
Scheduled or archived|예약·보관 원고|予約・保管原稿|已排期或归档|مجدولة أو مؤرشفة
Choose a draft|원고 선택 전|原稿を選択|选择草稿|اختر مسودة
Read only|읽기 전용 원고|閲覧専用|只读稿件|للقراءة فقط
Revision|공개본 수정 원고|公開原稿の修正|已发布稿件修订|مراجعة النسخة المنشورة
Write your story…|원고를 입력해주세요.|本文を入力…|输入正文…|اكتب قصتك…
A note for readers|독자들에게 전할 말을 남겨주세요.|読者へのメッセージ|给读者留言|رسالة للقراء
Publish now (no prior review)|지금 발행 (사전 검수 없음)|今すぐ公開（事前審査なし）|立即发布（无需预审）|نشر الآن دون مراجعة مسبقة
Publication options|공개 방식|公開方法|发布方式|طريقة النشر
Published and scheduled|공개·예약 회차|公開・予約済み|已发布与已排期|المنشور والمجدول
I have the right to publish this draft and have checked the work details, age rating and AI disclosure.|이 원고의 게시 권리가 있으며 작품 정보·등급·AI 표기를 확인했습니다.|公開権を有し、作品情報・年齢区分・AI表示を確認しました。|我拥有发布权，并已核对作品信息、年龄分级和 AI 标注。|أملك حق النشر وراجعت معلومات العمل والتصنيف العمري والإفصاح عن استخدام الذكاء الاصطناعي.
View site|사이트 보기|サイトを見る|查看网站|عرض الموقع
Log out|로그아웃|ログアウト|退出|خروج
Exit focus mode|기본 화면으로|集中モードを終了|退出专注模式|إنهاء التركيز
Saved on device and server|기기·서버 저장 완료|端末とサーバーに保存済み|已保存到设备和服务器|تم الحفظ على الجهاز والخادم
Saving on device…|기기에 저장 중…|端末に保存中…|正在保存到设备…|جارٍ الحفظ على الجهاز…
Saved locally, sync pending|기기 저장 완료 · 서버 미동기화|端末に保存済み・同期中|已在本地保存，等待同步|حُفظ محليًا بانتظار المزامنة
Select a draft|원고를 선택해주세요|原稿を選択してください|请选择稿件|اختر مسودة
Save failed · Download available|저장 실패 · 다운로드 가능|保存失敗・ダウンロード可能|保存失败，可下载|تعذر الحفظ، يمكنك التنزيل
Conflict · Both copies kept|충돌 · 양쪽 사본 보존|競合・両方を保存|冲突，已保留两个副本|تعارض، تم حفظ النسختين
Drafts remain private until published.|저장한 원고는 발행 전까지 비공개입니다.|公開まで原稿は非公開です。|发布前草稿仅自己可见。|تبقى المسودات خاصة حتى النشر.
Author|공식 인증 작가|作者|作者|مؤلف
Choose a work, write and publish|작품을 고르고, 쓰고, 발행하세요|作品を選んで執筆・公開|选择作品、创作并发布|اختر عملاً واكتب وانشر
Total views|총 독자 조회수:|総閲覧数|总阅读量|إجمالي المشاهدات
Total episodes|총 연재 회차수:|総話数|总章节数|عدد الحلقات
Admin menu|관리자 운영 메뉴|管理メニュー|管理菜单|قائمة الإدارة
Section menu|현재 업무의 하위 메뉴|セクションメニュー|分区菜单|القائمة الفرعية
Draft actions|원고 관리|原稿管理|稿件管理|إدارة المسودة
After publication|발행 후 작업|公開後の操作|发布后操作|بعد النشر
Manage selected work|선택한 작품 관리|作品の管理|管理所选作品|إدارة العمل المحدد
Writing tools|원고 작성 도구|執筆ツール|写作工具|أدوات الكتابة
Copy link|링크 복사|リンクをコピー|复制链接|نسخ الرابط
Write next|다음 회차 쓰기|次の話を書く|写下一话|كتابة التالية
Read episode|독자 화면에서 보기|読者画面で見る|在阅读页查看|قراءة الحلقة`.split('\n').map(row => row.split('|'));
  const byKey = new Map(), index = {en:0, ko:1, ja:2, 'zh-Hans':3, ar:4};
  for (const row of rows) { byKey.set(row[1], row); if (!byKey.has(row[0])) byKey.set(row[0], row); }
  function text(key, values = {}) {
    const row = byKey.get(key);
    if (!row) return key;
    return (row[index[window.ReaderI18n?.locale()]] || row[0]).replace(/\{(n|title)\}/g, (_, k) => values[k] ?? '');
  }
  const $ = id => document.getElementById(id);
  // Restrict live translation to named controls and navigation. Keep icons and handlers intact.
  const controls = [
    '#creatorWebtoon button','#creatorWebtoon h3','#creatorWebtoon label','#creatorTabsBar button','#creatorTabsBar summary','#creatorAuthorBar button','#creatorAuthorMeta','#creatorAuthorBadge',
    '#creatorAuthorDetails .text-muted','#creatorTab-works h3','#creatorTab-new-ep .studio-eyebrow',
    '#studioDraftState','#studioWorkKind','#creatorDraftStatus','.studio-save-state > span',
    '#formCreateEpisode > .studio-action-bar button','#formCreateEpisode summary','#formCreateEpisode .studio-work-tools button',
    '#creatorPublishedActions a:not(#creatorPublishedRead)','#creatorPublishedActions button','#btnDraftFocus',
    '#formCreateEpisode label[for]','#formCreateEpisode label[for] > span','#formCreateEpisode [data-rich-command]',
    '#formCreateEpisode .creator-editor-actions button','#btnDraftRefresh',
    '#creatorWorksContainer .studio-work-actions button','#creatorWorksContainer [data-detail-tab]',
    '#creatorWorksContainer button[id^="cw"]','#creatorWorksContainer button[type="submit"]',
    '#modalCreatorPublication button[id]','#modalCreatorPublication legend','#modalCreatorPublication label',
    '#publicationFinalHelp','[data-finale-action]','#publicationNowLabel','#publicationScheduledLabel','#publicationControls h4','#adminGlobalSearch button','#adminGlobalSearch label','#cwFilter option','.cw-toolbar label',
    '#adminOperationsNav a','#adminSectionTabs a','#adminBreadcrumbs span','#adminWorkspaceHeading',
    '.admin-overview-card','.cms-toolbar a','.cms-toolbar button','.cms-header h1','.cms-eyebrow',
    '[data-menu-label]','[data-reader-locale] option[value="auto"]'
  ].join(',');
  const originals = new WeakMap();
  function translate(node) {
    for (const part of node.childNodes) {
      if (window.GlobalUI?.bound(part) || part.nodeType !== 3 || node.closest?.('[contenteditable],#publicationPreview,#creatorRichBody')) continue;
      const old = originals.get(part), value = part.data;
      const source = old?.output === value ? old.source : value;
      const key = source.trim().replace(/^\/ /,'').replace(/ ·$/, '');
      if (!byKey.has(key)) { originals.delete(part); continue; }
      const output = source.replace(key, () => text(key));
      originals.set(part,{source,output});
      if (value !== output) {
        if (node.matches?.('#creatorWebtoon button[aria-label]')) {
          const name = node.getAttribute('aria-label');
          if (name.endsWith(value)) node.setAttribute('aria-label',name.slice(0,-value.length)+output);
        }
        part.data = output;
      }
    }
  }
  function menus() {
    document.querySelectorAll(controls).forEach(translate);
    for (const node of document.querySelectorAll('[data-menu-placeholder],[data-menu-aria]')) {
      if (node.dataset.menuPlaceholder) node.placeholder = text(node.dataset.menuPlaceholder);
      if (node.dataset.menuAria) node.setAttribute('aria-label',text(node.dataset.menuAria));
    }
  }
  function init() {
    menus();
    const observer = new MutationObserver(records => {
      for (const r of records) {
        const element = r.target.nodeType === 3 ? r.target.parentElement : r.target;
        if (!element || element.closest('[contenteditable],#creatorRichBody,#publicationPreviewBody,#draftCopies,#lorebookEntryList,table')) continue;
        if (element.matches(controls)) translate(element);
        for (const child of r.addedNodes) if (child.nodeType === 1) {
          if (child.matches(controls)) translate(child);
          child.querySelectorAll(controls).forEach(translate);
        }
      }
    });
    for (const id of ['creatorAuthorBar','creatorTabsBar','creatorTab-works','creatorTab-new-ep','adminOperationsNav','adminSectionTabs','adminBreadcrumbs','adminWorkspaceHeading','adminOperationsContent','modalCreatorPublication']) {
      const root = $(id);
      if (root) observer.observe(root,{subtree:true,childList:true,characterData:true});
    }
    window.addEventListener('reader:localechange', () => { menus(); render(); window.CreatorPublications?.refreshAvailability?.(); });
    window.addEventListener('focus', () => { if (current && Date.now()-current.at>60000) update(current.state,true); });
    $('studioNumberRefresh')?.addEventListener('click',()=>{ if(current) update(current.state,true); });
  }
  let current = null;
  function render() {
    const number = $('studioEpisodeNumber'), previous = $('studioPrevious');
    if (!number || !previous) return;
    const item = current;
    number.hidden = !item;
    number.textContent = !item ? '' : item.number ? text(item.state.episodeId ? 'Episode {n}' : 'Next · Episode {n}',{n:item.number})
      : text(item.pending ? 'Number pending' : 'Check at publication');
    const refresh = $('studioNumberRefresh');
    if (refresh) {
      refresh.hidden = !item;
      refresh.disabled = !!item?.pending;
      refresh.title = text('Refresh episode number');
      refresh.setAttribute('aria-label',refresh.title);
    }
    const row = item?.previous;
    previous.hidden = !row;
    if (!row) { previous.removeAttribute('href'); previous.textContent = ''; previous.title = ''; return; }
    previous.href = '/read/'+encodeURIComponent(item.state.workId)+'/'+Number(row.episode_number);
    previous.title = text('Previous')+' · '+text('Episode {n}',{n:row.episode_number})+' · '+row.title;
    previous.textContent = previous.title;
  }
  async function update(state, force=false) {
    const auth = window.WebNovelsAuth, user = auth?.getActor()?.userId;
    if (!state?.hasDraft || !state.workId || !user) {
      if (current) { current = null; render(); }
      return;
    }
    const key = JSON.stringify([user,state.workId,state.draftId,state.episodeId,state.lifecycle]);
    if (!force && current?.key === key) return;
    const item = current = {key,state,pending:true,at:Date.now()};
    render();
    const id = encodeURIComponent(state.workId);
    const valid = () => current === item && auth.getActor()?.userId === user;
    // Use the same suggestion as the publish dialog. Never reserve a number or alter the title.
    const details = auth.api('/api/v2/creator/works/'+id).then(r=>Array.isArray(r.episodes) ? r.episodes : []).catch(()=>[]);
    const suggested = state.episodeId ? null : await auth.api('/api/v2/creator/publications/suggest?workId='+id)
      .then(r=>r.episodeNumber).catch(()=>null);
    if (!valid()) return;
    if (Number.isSafeInteger(Number(suggested)) && Number(suggested)>0) { item.number=Number(suggested); render(); }
    const episodes = await details;
    if (!valid()) return;
    if (state.episodeId) item.number = Number(episodes.find(e=>String(e.id)===String(state.episodeId))?.episode_number) || null;
    item.previous = state.episodeId && !item.number ? null : episodes.filter(e=>e.status==='PUBLISHED' && Number(e.episode_number)>0 &&
      (!item.number || Number(e.episode_number)<item.number))
      .sort((a,b)=>Number(b.episode_number)-Number(a.episode_number))[0];
    item.pending=false;
    render();
  }
  window.StudioMenus = Object.freeze({text,update});
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();
