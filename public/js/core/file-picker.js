// Keep the native input for keyboard, touch, file restrictions and existing handlers.
(() => {
  'use strict';
  const copy = {
    en: ['Choose file', 'Choose files', 'No file selected', 'Selected files'],
    ko: ['파일 선택', '여러 파일 선택', '선택된 파일 없음', '선택한 파일'],
    ja: ['ファイルを選択', '複数のファイルを選択', '未選択', '選択したファイル数'],
    'zh-Hans': ['选择文件', '选择多个文件', '未选择文件', '已选文件数'],
    ar: ['اختر ملفًا', 'اختر ملفات', 'لم يتم اختيار ملف', 'عدد الملفات المختارة']
  };
  const controls = new WeakMap();
  function paint(input) {
    const state = controls.get(input);
    if (!state) return;
    const lang = window.ReaderI18n?.locale?.();
    const [single, multiple, empty, count] = Object.hasOwn(copy, lang) ? copy[lang] : copy.en;
    state.button.textContent = input.multiple ? multiple : single;
    state.status.textContent = state.count > 1 ? count + ' · ' + state.count : state.name || empty;
  }
  function show(input, files) {
    const state = controls.get(input);
    if (!state) return;
    state.count = files?.length || 0;
    state.name = files?.[0]?.name || '';
    paint(input);
  }
  function mount(input, buttonOnly = false) {
    if (!input?.parentNode || controls.has(input)) return;
    const wrap = document.createElement('span');
    const button = document.createElement('span');
    const status = document.createElement('span');
    wrap.className = 'local-file-picker';
    button.setAttribute('aria-hidden','true');
    status.setAttribute('role','status');
    status.setAttribute('translate','no');
    status.dir = 'auto';
    status.hidden = buttonOnly;
    input.parentNode.insertBefore(wrap,input);
    wrap.append(button,status,input);
    controls.set(input,{button,status});
    input.addEventListener('change',()=>show(input,input.files),true);
    show(input,input.files);
  }
  window.LocalFilePicker = {mount,show};
  for (const id of ['creatorFileInput','creatorCoverInput']) mount(document.getElementById(id));
  window.addEventListener('reader:localechange',()=>document.querySelectorAll('.local-file-picker input').forEach(paint));
})();
