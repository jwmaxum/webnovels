/* Reader presentation. Locale preferences never confer account or content access. */
(function () {
  'use strict';

  const languageNames = Object.freeze({en: 'English', ko: '한국어', ja: '日本語', 'zh-Hans': '简体中文', ar: 'العربية', es: 'Español', id: 'Bahasa Indonesia'});
  const locales = Object.freeze(Object.keys(languageNames));
  const defaultLocale = 'en';
  const preference = 'webnovels_reader_locale';
  const bindings = new WeakMap();
  const metadata = new Map();
  const attributes = ['placeholder', 'aria-label', 'title', 'alt'];
  const owned = (record, key) => record && Object.hasOwn(record, key) ? record[key] : undefined;
  let override = null;
  try {
    const stored = window.localStorage.getItem(preference);
    if (stored === 'auto') override = null;
    else if (locales.includes(stored)) override = stored;
  } catch { /* Use the device language without storage. */ override=null; }

  function deviceLocale() {
    const browser = window.navigator;
    const preferences = browser?.languages?.length ? browser.languages : [browser?.language];
    for (const tag of preferences) {
      if (typeof tag !== 'string') continue;
      const base = tag.trim().toLowerCase().split('-')[0];
      const candidate = base === 'zh' ? 'zh-Hans' : base;
      if (locales.includes(candidate)) return candidate;
    }
    return defaultLocale;
  }

  let current = override ?? deviceLocale();

  // Spanish and Indonesian reader labels.
  const readingCopy = {
    'static.outsideTools': ["Herramientas de traducción externas","Alat terjemahan eksternal"],
    'static.outsideHint': ["WebNovels muestra la obra original. Estos servicios se abren en otra pestaña. No se envían textos, imágenes ni enlaces de lectura automáticamente.","WebNovels menampilkan karya asli. Layanan ini dibuka di tab baru. Teks, gambar, dan tautan baca tidak dikirim otomatis."],
    'static.outsideTerms': ["Comparte solo contenido que tengas permiso de compartir. Se aplican las condiciones y tarifas de cada servicio.","Hanya bagikan konten yang diizinkan. Ketentuan dan biaya tiap layanan berlaku."],
    'static.language': ["Idioma","Bahasa"],
    'static.languageAuto': ["Automático","Otomatis"],
    'static.skip': ["Ir al contenido","Lewati ke isi"],
    'static.homeLink': ["Ir al inicio","Ke beranda"],
    'static.mainMenu': ["Menú principal","Menu utama"],
    'static.home': ["Inicio","Beranda"],
    'static.novels': ["Novelas web","Novel web"],
    'static.webtoons': ["Webtoons","Webtoon"],
    'static.recommendations': ["Recomendaciones","Rekomendasi"],
    'static.ranking': ["Clasificación","Peringkat"],
    'static.newWorks': ["Novedades","Karya baru"],
    'static.latest': ["Recientes","Terbaru"],
    'static.completed': ["Finalizadas","Tamat"],
    'static.discover': ["Explorar","Jelajahi"],
    'static.library': ["Mi biblioteca","Perpustakaan saya"],
    'static.favorites': ["Favoritos","Favorit"],
    'static.following': ["Siguiendo","Mengikuti"],
    'static.sliceOfLife': ["Vida cotidiana","Kehidupan sehari-hari"],
    'static.adventure': ["Aventura","Petualangan"],
    'static.mystery': ["Misterio","Misteri"],
    'static.readHistory': ["Leídas","Sudah dibaca"],
    'static.readEpisode': ["Episodio {number} · {progress}% leído","Episode {number} · {progress}% dibaca"],
    'static.romance': ["Romance","Romansa"],
    'static.fantasy': ["Fantasía","Fantasi"],
    'static.horror': ["Terror","Horor"],
    'static.search': ["Buscar","Cari"],
    'static.workSearch': ["Buscar obras","Cari karya"],
    'static.searchByTitleOrAuthor': ["Título, autor o palabra clave","Judul, penulis, atau kata kunci"],
    'static.login': ["Iniciar sesión","Masuk"],
    'static.readerNav': ["Navegación","Navigasi pembaca"],
    'static.mobileNav': ["Menú móvil","Menu seluler"],
    'static.continueReading': ["Seguir leyendo","Lanjutkan membaca"],
    'static.loadingWork': ["Cargando obra…","Memuat karya…"],
    'static.exploreAll': ["Explorar todas las obras","Jelajahi semua karya"],
    'static.editorsPicks': ["Selección editorial","Pilihan editor"],
    'static.latestNovels': ["Últimas novelas","Novel terbaru"],
    'static.latestWebtoons': ["Últimos webtoons","Webtoon terbaru"],
    'static.allNovels': ["Todas las novelas","Semua novel"],
    'static.allWebtoons': ["Todos los webtoons","Semua webtoon"],
    'static.loadingCatalog': ["Cargando catálogo…","Memuat katalog…"],
    'static.popularWeek': ["Populares esta semana","Populer minggu ini"],
    'static.genre': ["Género","Genre"],
    'static.all': ["Todas","Semua"],
    'static.allAges': ["Para todos los públicos","Semua umur"],
    'static.ongoing': ["En curso","Sedang berlangsung"],
    'static.viewAll': ["Ver todo","Lihat semua"],
    'static.clearFilters': ["Quitar filtros","Hapus filter"],
    'static.backToList': ["Volver a la lista","Kembali ke daftar"],
    'static.detail': ["Detalles","Detail"],
    'static.loadingAuthor': ["Cargando autor…","Memuat penulis…"],
    'static.synopsis': ["Sinopsis","Sinopsis"],
    'static.loadingEpisodes': ["Cargando episodios…","Memuat episode…"],
    'static.addFavorite': ["Añadir a favoritos","Tambahkan ke favorit"],
    'static.removeFavorite': ["Quitar de favoritos","Hapus dari favorit"],
    'static.followAuthor': ["Seguir al autor","Ikuti penulis"],
    'static.unfollowAuthor': ["Dejar de seguir","Berhenti mengikuti"],
    'static.publishedEpisodes': ["Episodios publicados","Episode terbit"],
    'static.shareWork': ["Compartir obra","Bagikan karya"],
    'static.copyWorkLink': ["Copiar enlace","Salin tautan"],
    'static.workLinkCopied': ["Enlace copiado","Tautan disalin"],
    'static.backToWork': ["Volver a la obra","Kembali ke karya"],
    'static.episodeList': ["Episodios","Daftar episode"],
    'static.readingSettings': ["Preferencias de lectura","Pengaturan membaca"],
    'static.episodeNav': ["Navegación entre episodios","Navigasi episode"],
    'static.previousEpisode': ["Episodio anterior","Episode sebelumnya"],
    'static.nextEpisode': ["Siguiente episodio","Episode berikutnya"],
    'static.comments': ["Comentarios","Komentar"],
    'static.closeReadingSettings': ["Cerrar preferencias","Tutup pengaturan"],
    'static.readingTheme': ["Tema de lectura","Tema baca"],
    'static.dark': ["Oscuro","Gelap"],
    'static.oled': ["Negro","Hitam"],
    'static.sepia': ["Sepia","Sepia"],
    'static.white': ["Blanco","Putih"],
    'static.textFont': ["Tipografía","Jenis huruf"],
    'static.serif': ["Con remates","Serif"],
    'static.sans': ["Sin remates","Sans serif"],
    'static.textSize': ["Tamaño de letra","Ukuran huruf"],
    'static.smaller': ["Reducir","Perkecil"],
    'static.larger': ["Ampliar","Perbesar"],
    'static.lineSpacing': ["Interlineado","Jarak baris"],
    'static.lineNarrow': ["Estrecho","Rapat"],
    'static.lineNormal': ["Normal","Normal"],
    'static.lineWide': ["Amplio","Lebar"],
    'static.textMargins': ["Márgenes","Margin"],
    'static.marginFull': ["Ancho completo","Lebar penuh"],
    'static.marginNormal': ["Normal","Normal"],
    'static.marginWide': ["Amplios","Lebar"],
    'static.paragraphGap': ["Espacio entre párrafos","Jarak paragraf"],
    'static.gapTight': ["Reducido","Rapat"],
    'static.gapNormal': ["Normal","Normal"],
    'static.gapWide': ["Amplio","Lebar"],
    'static.loginAndSignup': ["Iniciar sesión o registrarse","Masuk atau daftar"],
    'static.readerSignup': ["Registro de lector","Daftar pembaca"],
    'static.authorSignup': ["Registro de autor","Daftar penulis"],
    'static.email': ["Correo electrónico","Email"],
    'static.password': ["Contraseña","Kata sandi"],
    'static.nickname': ["Apodo","Nama panggilan"],
    'static.myAccount': ["Mi cuenta","Akun saya"],
    'static.topUp': ["Recargar","Isi saldo"],
    'static.homePricingSummary': ["Miembros: episodios 1 y 2 gratis · Desde el 3 con puntos","Anggota: episode 1–2 gratis · Mulai episode 3 pakai poin"],
    'static.episodePricingNotice': ["Precio por episodio","Harga episode"],
    'static.episodePricingIntro': ["Los miembros leen gratis los dos primeros episodios de cada novela o webtoon. Desde el tercero, cada episodio se desbloquea con puntos.","Anggota dapat membaca dua episode pertama tiap novel atau webtoon secara gratis. Mulai episode ketiga, gunakan poin untuk membuka tiap episode."],
    '본문 언어': ["Idioma de lectura","Bahasa bacaan"],
    '번역 언어': ["Idioma de traducción","Bahasa terjemahan"],
    '번역문으로 전환': ["Leer traducción","Baca terjemahan"],
    '번역을 불러오는 중입니다.': ["Cargando traducción…","Memuat terjemahan…"],
    '번역을 불러오지 못해 원문을 표시합니다.': ["No se pudo cargar la traducción. Se muestra el original.","Terjemahan gagal dimuat. Teks asli ditampilkan."],
    '원문 · {language}': ["Original · {language}","Asli · {language}"],
    '모든 번역 언어': ["Todos los idiomas","Semua bahasa"],
    '작품을 찾을 수 없습니다.': ["No se encontró la obra.","Karya tidak ditemukan."],
    '이메일을 입력해주세요.': ["Escribe tu correo electrónico.","Masukkan email Anda."],
    '회원 무료': ["Gratis para miembros","Gratis untuk anggota"],
    '포인트 열람': ["Leer con puntos","Baca dengan poin"],
    '저장': ["Guardar","Simpan"],
    '취소': ["Cancelar","Batal"],
    '닫기': ["Cerrar","Tutup"]
  };
  function extra(key) {
    const column = current === 'es' ? 0 : current === 'id' ? 1 : -1;
    return column < 0 ? undefined : owned(readingCopy, key)?.[column];
  }

  function t(key, values = {}) {
    const catalogs = [window.ReaderStaticMessages, window.ReaderFeatureMessages, window.ReaderShellMessages];
    const translation = locale => catalogs.map(catalog => owned(owned(catalog, locale), key))
      .find(entry => typeof entry === 'string');
    const text = extra(key) ?? (current === 'ar' ? owned(window.ReaderArabicMessages, key) : translation(current))
      ?? (window.GlobalUI?.has(key) ? window.GlobalUI.text(key) : undefined)
      ?? translation(defaultLocale);
    return (text ?? String(key)).replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g,
      (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
  }

  function apply(root = document) {
    for (const node of root.querySelectorAll('[data-i18n]')) {
      node.textContent = t(node.getAttribute('data-i18n'), bindings.get(node));
    }
    for (const attribute of attributes) {
      const marker = 'data-i18n-' + attribute;
      for (const node of root.querySelectorAll('[' + marker + ']')) {
        node.setAttribute(attribute, t(node.getAttribute(marker)));
      }
    }
  }

  function text(node, key, values) {
    if (!node) return;
    if (values) bindings.set(node, values);
    else bindings.delete(node);
    node.setAttribute('data-i18n', key);
    node.textContent = t(key, values);
  }

  function setLocale(locale) {
    if (locale !== 'auto' && !locales.includes(locale)) return false;
    override = locale === 'auto' ? null : locale;
    try {
      window.localStorage.setItem(preference, locale);
    } catch { /* Session selection still applies. */ globalThis.window?.recordUiFallback?.('locale-save'); }
    return updateLocale();
  }

  function updateLocale() {
    const previous = current;
    current = override ?? deviceLocale();
    sync();
    if (current === previous) return false;
    window.dispatchEvent(new CustomEvent('reader:localechange', {detail: {locale: current, previous}}));
    return true;
  }

  function syncDocumentLanguage() {
    const direction = current === 'ar' ? 'rtl' : 'ltr';
    for (const node of [document.documentElement, ...['modalAuth','view-creator','view-admin-cms','modalCreatorPublication'].map(id=>document.getElementById?.(id))]) {
      if (node) { node.lang=current; node.dir=direction; }
    }
  }

  function sync() {
    syncDocumentLanguage();
    for (const select of document.querySelectorAll('[data-reader-locale]')) select.value = override ?? 'auto';
    apply();
  }

  function normalizedLocalization(value, locale) {
    if (!value || value.locale !== locale) return null;
    const title = typeof value.title === 'string' && value.title.trim() ? value.title : undefined;
    const description = typeof value.description === 'string' && value.description.trim() ? value.description : undefined;
    return title || description ? {locale, title, description} : null;
  }

  function remember(key, item, locale) {
    if (!key || !locales.includes(locale)) return;
    const slot = locale + ':' + key;
    metadata.delete(slot);
    const entry = normalizedLocalization(item?.localization, locale);
    if (!entry) return;
    metadata.set(slot, {entry, title: item.title, description: item.description, expires: Date.now() + 5 * 60 * 1000});
    if (metadata.size > 400) metadata.delete(metadata.keys().next().value);
  }

  function display(key, item) {
    if (!item) return item;
    const sourceLocale = item.originalLanguage ?? item.localization?.sourceLocale;
    const originalLanguage = locales.includes(sourceLocale) ? sourceLocale : 'ko';
    const cached = metadata.get(current + ':' + key);
    const matchesSource = cached?.expires > Date.now() && cached.title === item.title &&
      (item.description === undefined || cached.description === item.description);
    const localized = normalizedLocalization(item.localization, current) ?? (matchesSource ? cached.entry : null);
    return {
      ...item,
      title: localized?.title ?? item.title,
      ...(localized?.description ? {description: localized.description} : {}),
      titleLanguage: localized?.title ? current : originalLanguage,
      descriptionLanguage: localized?.description ? current : originalLanguage
    };
  }

  const workKey = item => item?.id ? 'work:' + String(item.id) : '';
  const episodeKey = (workId, item) => workId && (item?.id || item?.episodeNumber)
    ? 'episode:' + String(workId) + ':' + String(item.id || item.episodeNumber) : '';
  const language = code => owned(languageNames, code) ?? '';

  window.ReaderI18n = Object.freeze({
    locales, locale: () => current, setLocale, extra, apply, t, text, language, syncDocumentLanguage,
    number: (value, options) => new Intl.NumberFormat(current, options).format(value),
    work: item => display(workKey(item), item),
    episode: (workId, item) => display(episodeKey(workId, item), item),
    rememberWork: (item, locale = current) => remember(workKey(item), item, locale),
    rememberEpisodes: (workId, items, locale = current) => {
      for (const item of items ?? []) remember(episodeKey(workId, item), item, locale);
    }
  });

  function init() {
    sync();
    for (const select of document.querySelectorAll('[data-reader-locale]')) {
      select.addEventListener('change', () => setLocale(select.value));
    }
    window.addEventListener('languagechange', () => { if (!override) updateLocale(); });
  }
  syncDocumentLanguage();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once: true});
  else init();
})();
