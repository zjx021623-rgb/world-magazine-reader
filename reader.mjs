/**
 * World Magazine P2-04 Reader — Apple HIG-Inspired Native iOS Editorial Redesign
 *
 * Security & Compatibility invariants:
 * - Zero innerHTML / outerHTML / insertAdjacentHTML usage (safe DOM APIs only).
 * - Strict same-origin relative allowlist for data fetches.
 * - Synthetic sources (and null/non-http URLs) are never rendered as clickable links.
 * - Preserves existing localStorage keys from P2-02.
 * - Service Worker registration is injected by the existing build script (not registered here).
 * - Zero external requests, zero frameworks, zero dependencies.
 */

const CURRENT_DATA_PATH = './data/current.json';
const ARCHIVES_DATA_PATH = './data/archives.json';
const BACKGROUND_DATA_PATH = './data/background.json';
const BOOKS_DATA_PATH = './data/books.json';
const BOOKS_V2_INDEX_PATH = './data/books-v2/index.json';
const BOOKS_V2_DAY_PATH_RE = /^\.\/data\/books-v2\/(\d{4}-\d{2}-\d{2})\.json$/;
const BOOKS_V2_COVER_PATH_RE = /^\.\/data\/books-v2\/covers\/([a-f0-9]{64})\.jpg$/;
const BOOKS_SHA256_RE = /^[a-f0-9]{64}$/;
const BOOKS_UTC_SEC_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const BOOKS_RECENT_DAYS = 7;
const BOOK_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BACKGROUND_ID_RE = /^bg-[a-z0-9][a-z0-9-]{0,60}$/;
const BACKGROUND_LABEL = '背景阅读 · 非今日';
const MEDIA_MAP_PATH = './data/media-map.json';
const PREVIEW_META_PATH = './data/preview-meta.json';
const PRIVATE_TRIAL_LABEL = '私有试读 · 未发布';
// Only verified runtime issue objects can receive this label; JSON/localStorage cannot set it.
const verifiedPrivateTrials = new WeakSet();
const ARCHIVE_ISSUE_RE = /^\.\/data\/issues\/\d{4}-\d{2}-\d{2}\.json$/;
const MEDIA_LOCAL_PATH_RE = /^\.\/media\/[A-Za-z0-9_-]+\.(?:webp|jpg|jpeg|png|avif)$/;
const MAX_HOME_IMAGES = 5;

const STORAGE_KEYS = {
  read: 'wm.p2.readArticles.v1',
  saved: 'wm.p2.savedArticles.v1',
  prefs: 'wm.p2.prefs.v1',
};

const READING_POS_KEY = 'wm.v05.readingPosition.v1';
const WANT_READ_KEY = 'wm.v06.wantReadBooks.v1';
const TAKEAWAYS_KEY = 'wm.v10.takeaways.v1';
const MAX_READING_POSITIONS = 24;
const MAX_SAVED_SCROLL_Y = 200000;
const MIN_RESUME_SCROLL_Y = 48;

const CATEGORIES = [
  { key: 'world', label: '国际地缘', scope: '国际关系与宏观趋势' },
  { key: 'tech', label: '科技 AI', scope: '技术进展与人工智能' },
  { key: 'business', label: '商业经贸', scope: '商业观察与全球经济' },
  { key: 'design', label: '城市设计', scope: '城市文化与设计美学' },
  { key: 'science', label: '奇闻科学', scope: '科学发现与世界冷知识' },
  { key: 'games', label: '游戏娱乐', scope: '游戏、影视与娱乐' },
];

const CATEGORY_MAP = new Map([
  ...CATEGORIES.map((c) => [c.key, c.label]),
  ['deep', '深度阅读'],
]);

const DEFAULT_CATEGORY_ORDER = CATEGORIES.map((c) => c.key);

const DEFAULT_PREFS = {
  theme: 'system', // 'system' | 'light' | 'dark'
  fontSize: 'normal', // 'normal' | 'large' | 'xlarge'
  showReadingTime: true,
  listDensity: 'comfortable', // 'comfortable' | 'compact'
  categoryOrder: DEFAULT_CATEGORY_ORDER,
  hiddenCategories: [],
};

const state = {
  currentIssue: null,
  activeIssue: null,
  activeIssuePath: CURRENT_DATA_PATH,
  issueCache: new Map(),
  loadingIssue: false,
  issueError: null,

  archives: null,
  archivesLoading: false,
  archivesError: null,
  backgroundState: 'idle',
  backgroundItems: new Map(),
  backgroundReviewedAt: '',
  backgroundOrigin: null,

  booksState: 'idle', // 'idle' | 'loading' | 'ready' | 'unavailable' | 'invalid'
  booksMode: 'idle', // 'idle' | 'v2' | 'v1' | 'unavailable' | 'invalid'
  booksV2Days: [],
  booksV2DayCache: new Map(), // date -> { state, day?, promise? }
  booksV2EditionSearch: new Map(), // editionId -> { state: 'loading'|'done'|'invalid'|'unavailable', promise? }
  booksCoverCache: new Map(), // sha256 -> { state: 'loading'|'ready'|'failed', objectUrl?, promise? }
  booksV2ShowAllHistory: false,
  booksWeeks: [],
  booksByEdition: new Map(),
  booksPromise: null,
  bookOrigin: null,
  wantReadBooks: loadWantReadBooks(),
  archiveFilterCategory: 'all',
  archiveIssuesLoading: false,
  showAllCategories: false,

  mediaMapState: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
  mediaMapByKey: new Map(),
  mediaMapPromise: null,

  route: { view: 'tab', tab: 'today', issueId: null, articleId: null },
  lastTab: 'today',
  scrollPositions: new Map(),
  tocOpen: false,

  readIds: loadReadSet(),
  savedItems: loadSavedList(),
  prefs: loadPrefs(),
  readingPositions: loadReadingPositions(),
  suppressArticleScrollCapture: false,
  hasUserScrolledArticle: false,
  readingMode: 'ten-min', // 'ten-min' | 'full-news' | 'explore' (ephemeral UI projection, never alters prefs/progress)
  factLensFilter: 'all', // 'all' | 'fact' | 'analysis' | 'uncertain' (ephemeral claim lens filter)
  articleOrigin: null, // { tab, hash, scrollY, archiveFilterCategory, pushedByApp }
  articleSequence: null, // [{ issue, path, articleId, title }]
  pendingArticleScrollIntent: null, // { issueId, articleId, forceTop }
  archiveRouteLookup: new Map(), // issueId -> { state: 'loading'|'ready'|'not-found'|'error', promise? }
  readingCore: null, // loaded dynamically from ./reading-core.mjs
  readingCoreState: 'idle', // 'idle' | 'loading' | 'ready' | 'failed'
  editionCore: null, // { contentView, coverageView, originalDateLabel, regularColumns } from ./reading-core.mjs
  editionToday: '', // Beijing YYYY-MM-DD last rendered for rollover recalculation
  backfillScanCache: new Map(), // `${categoryKey}|${issueId}|${issueDate}|${today}` -> { state, scanned, totalCandidates, retries, token, promise? }
  backfillScanSeq: 0,
  pendingAnchorId: '', // exact section/method anchor ID to scroll into view after opening takeaway source
  deepLoader: null, // loadDeep imported dynamically from ./reading-core.mjs
  deepState: 'idle', // 'idle' | 'loading' | 'today' | 'history' | 'not-updated' | 'failed'
  deepDays: [], // verified descending list from data/deep-v1/index.json
  deepTodayDay: null, // verified day object ONLY when status === 'today'
  deepDayCache: new Map(), // date -> { state: 'loading'|'ready'|'not-updated'|'failed', day: object|null }
  deepOrigin: null, // { tab, hash, scrollY, pushedByApp, date }
  pendingDeepScrollIntent: null, // { date, resume }
  deepFilterRegion: '', // optional filter by real article.region
  deepLastLoadedDay: '', // Beijing YYYY-MM-DD for rollover check
  searchQuery: '',
  searchScope: 'all', // 'all' | 'news' | 'deep' | 'background' | 'books'
  searchDateFilter: '',
  searchIndexState: 'idle', // 'idle' | 'loading' | 'ready'
  searchProgress: { loaded: 0, total: 0, unavailable: 0 },
  searchPromise: null,
  takeaways: [], // strict wm.v10.takeaways.v1 pointer array
  takeawaysLoaded: false,
  toolboxFilter: 'all', // 'all' | 'deep' | 'book'
  exportMessage: '',
  exportIsError: false,
  updateStatus: null, // { version, today, current, waiting } from window.wmUpdates
  updateBusy: false,
  updateDismissedReleaseId: '',
  updateError: '',
  activeArticlePosKey: '',
  lastObservedArticleScrollY: null,
  articleScrollTimer: null,
  articleRestoreTimer: null,
};

const dom = {
  topbar: document.getElementById('topbar'),
  topbarBack: document.getElementById('topbar-back'),
  topbarBrand: document.getElementById('topbar-brand'),
  topbarReadBtn: document.getElementById('topbar-read-btn'),
  topbarSaveBtn: document.getElementById('topbar-save-btn'),
  themeToggle: document.getElementById('theme-toggle'),
  offlinePill: document.getElementById('offline-pill'),
  archiveStrip: document.getElementById('archive-strip'),
  archiveStripText: document.getElementById('archive-strip-text'),
  returnTodayBtn: document.getElementById('return-today-btn'),
  main: document.getElementById('main-content'),
  tabbar: document.getElementById('tabbar'),
  tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
  savedBadge: document.getElementById('saved-badge'),
  announcer: document.getElementById('live-announcer'),
  appRoot: typeof document.querySelector === 'function' ? document.querySelector('.app-root') : null,
};

/* ── Safe DOM helpers (NO innerHTML) ── */

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    node.setAttribute(k, String(v));
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child) node.appendChild(child);
  }
  return node;
}

function makeChevronIcon(className = 'chevron') {
  return svgEl(
    'svg',
    { viewBox: '0 0 16 16', width: 16, height: 16, class: className, 'aria-hidden': 'true', focusable: 'false' },
    svgEl('path', {
      d: 'M6 3.5l4.5 4.5L6 12.5',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.9,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    })
  );
}

function makeDownChevronIcon() {
  return svgEl(
    'svg',
    { viewBox: '0 0 16 16', width: 16, height: 16, class: 'expand-icon', 'aria-hidden': 'true', focusable: 'false' },
    svgEl('path', {
      d: 'M3.5 6l4.5 4.5L12.5 6',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.9,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    })
  );
}

function makeThemeIcon(isDark) {
  if (isDark) {
    return svgEl(
      'svg',
      { viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true', focusable: 'false' },
      [
        svgEl('circle', { cx: 12, cy: 12, r: 4.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9 }),
        svgEl('path', {
          d: 'M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 1.8,
          'stroke-linecap': 'round',
        }),
      ]
    );
  }
  return svgEl(
    'svg',
    { viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true', focusable: 'false' },
    svgEl('path', {
      d: 'M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10Z',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.9,
      'stroke-linejoin': 'round',
    })
  );
}

function makeBookmarkIcon(filled) {
  return svgEl(
    'svg',
    { viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true', focusable: 'false' },
    svgEl('path', {
      d: 'M7 4.5h10a1.5 1.5 0 0 1 1.5 1.5v13.5L12 15.8l-6.5 3.7V6A1.5 1.5 0 0 1 7 4.5Z',
      fill: filled ? 'currentColor' : 'none',
      stroke: 'currentColor',
      'stroke-width': 1.85,
      'stroke-linejoin': 'round',
    })
  );
}

function makeCheckIcon(filled) {
  return svgEl(
    'svg',
    { viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true', focusable: 'false' },
    [
      svgEl('circle', {
        cx: 12,
        cy: 12,
        r: 8.5,
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        'stroke-width': 1.85,
      }),
      svgEl('path', {
        d: 'M8.5 12.2l2.4 2.4 4.8-5',
        fill: 'none',
        stroke: filled ? '#FFFFFF' : 'currentColor',
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    ]
  );
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') {
      node.className = String(v);
    } else if (k === 'textContent') {
      node.textContent = String(v);
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, '');
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else if (child instanceof Node) {
      node.appendChild(child);
    }
  }
  return node;
}

function replaceChildren(container, ...nodes) {
  container.textContent = '';
  for (const n of nodes.flat()) {
    if (n === null || n === undefined || n === false) continue;
    container.appendChild(n instanceof Node ? n : document.createTextNode(String(n)));
  }
}

let toastTimer = null;

function showToast(message) {
  if (!message || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
  const text = String(message).trim();
  if (!text) return;
  let toast = typeof document.getElementById === 'function' ? document.getElementById('wm-toast') : null;
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'wm-toast';
    toast.className = 'wm-toast';
    toast.setAttribute('aria-hidden', 'true');
    toast.hidden = true;
    if (dom.appRoot && typeof dom.appRoot.appendChild === 'function') {
      dom.appRoot.appendChild(toast);
    } else if (document.body && typeof document.body.appendChild === 'function') {
      document.body.appendChild(toast);
    } else {
      return;
    }
  }
  toast.textContent = text;
  toast.hidden = false;
  if (toast.classList && typeof toast.classList.add === 'function') {
    toast.classList.add('is-visible');
  }
  if (toastTimer && typeof clearTimeout === 'function') clearTimeout(toastTimer);
  if (typeof setTimeout === 'function') {
    toastTimer = setTimeout(() => {
      toastTimer = null;
      if (toast.classList && typeof toast.classList.remove === 'function') {
        toast.classList.remove('is-visible');
      }
      toast.hidden = true;
    }, 2600);
  }
}

function announce(message) {
  showToast(message);
  if (!dom.announcer) return;
  dom.announcer.textContent = '';
  requestAnimationFrame(() => {
    dom.announcer.textContent = message;
  });
}

/* ── Safe localStorage helpers (compatible with P2-02 keys) ── */

function safeReadStorage(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function safeWriteStorage(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private mode failures gracefully.
  }
}

function loadReadSet() {
  const arr = safeReadStorage(STORAGE_KEYS.read, []);
  return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []);
}

function persistReadSet() {
  safeWriteStorage(STORAGE_KEYS.read, Array.from(state.readIds));
}

function loadSavedList() {
  const arr = safeReadStorage(STORAGE_KEYS.saved, []);
  if (!Array.isArray(arr)) return [];
  return arr.filter((item) => item && typeof item.articleId === 'string' && typeof item.title === 'string' &&
    (item.kind !== 'background' || (BACKGROUND_ID_RE.test(item.articleId) && item.key === backgroundKey(item.articleId))));
}

function persistSavedList() {
  safeWriteStorage(STORAGE_KEYS.saved, state.savedItems);
  updateSavedBadge();
}

function normalizeCategoryOrder(raw) {
  const validKeys = new Set(DEFAULT_CATEGORY_ORDER);
  const result = [];
  if (Array.isArray(raw)) {
    for (const key of raw) {
      if (typeof key === 'string' && validKeys.has(key) && !result.includes(key)) {
        result.push(key);
      }
    }
  }
  for (const key of DEFAULT_CATEGORY_ORDER) {
    if (!result.includes(key)) result.push(key);
  }
  return result;
}

function normalizeHiddenCategories(raw) {
  const validKeys = new Set(DEFAULT_CATEGORY_ORDER);
  if (!Array.isArray(raw)) return [];
  const result = [];
  for (const key of raw) {
    if (typeof key === 'string' && validKeys.has(key) && !result.includes(key)) {
      result.push(key);
    }
  }
  return result;
}

function getOrderedCategories() {
  const order = normalizeCategoryOrder(state.prefs.categoryOrder);
  const byKey = new Map(CATEGORIES.map((c) => [c.key, c]));
  return order.map((key) => byKey.get(key)).filter(Boolean);
}

function moveCategoryPref(key, delta) {
  const order = normalizeCategoryOrder(state.prefs.categoryOrder);
  const idx = order.indexOf(key);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= order.length) return;
  [order[idx], order[target]] = [order[target], order[idx]];
  state.prefs.categoryOrder = order;
  persistPrefs();
}

function toggleCategoryHiddenPref(key) {
  if (!DEFAULT_CATEGORY_ORDER.includes(key)) return;
  const hidden = new Set(normalizeHiddenCategories(state.prefs.hiddenCategories));
  if (hidden.has(key)) hidden.delete(key);
  else hidden.add(key);
  state.prefs.hiddenCategories = DEFAULT_CATEGORY_ORDER.filter((k) => hidden.has(k));
  persistPrefs();
}

function resetLayoutPrefs() {
  state.prefs.listDensity = 'comfortable';
  state.prefs.categoryOrder = [...DEFAULT_CATEGORY_ORDER];
  state.prefs.hiddenCategories = [];
  state.showAllCategories = false;
  persistPrefs();
}

function loadPrefs() {
  const stored = safeReadStorage(STORAGE_KEYS.prefs, null);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return {
      ...DEFAULT_PREFS,
      categoryOrder: [...DEFAULT_CATEGORY_ORDER],
      hiddenCategories: [],
    };
  }
  return {
    theme: ['system', 'light', 'dark'].includes(stored.theme) ? stored.theme : 'system',
    fontSize: ['normal', 'large', 'xlarge'].includes(stored.fontSize) ? stored.fontSize : 'normal',
    showReadingTime: typeof stored.showReadingTime === 'boolean' ? stored.showReadingTime : true,
    listDensity: ['comfortable', 'compact'].includes(stored.listDensity) ? stored.listDensity : 'comfortable',
    categoryOrder: normalizeCategoryOrder(stored.categoryOrder),
    hiddenCategories: normalizeHiddenCategories(stored.hiddenCategories),
  };
}

function persistPrefs() {
  safeWriteStorage(STORAGE_KEYS.prefs, state.prefs);
  applyPrefs();
}

/* ── v0.6 World Bookshelf Helpers (Independent of news saved/read/progress) ── */

function isValidBookUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return false;
  if (!/^https:\/\/[a-z0-9.-]+\//.test(raw)) return false;
  if (/[\s\\#]|%(?:25|2e|2f|5c|0[ad])|\.(png|jpe?g|svg|webp|gif|avif)(\?|$)/i.test(raw)) return false;
  try {
    const u = new URL(raw);
    const labels = u.hostname.split('.');
    if (u.href !== raw || labels.length < 2 || u.hostname.length > 253) return false;
    if (!labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return false;
    if (!/^[a-z]{2,}$/.test(labels[labels.length - 1])) return false;
    if (/\.(test|invalid|example|local|localhost|internal|home|lan)$|(^|\.)example\.(org|com|net)$/.test(u.hostname)) return false;
    decodeURIComponent(raw);
    return true;
  } catch {
    return false;
  }
}

function isValidBookText(s) {
  return typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= 600 &&
    !/[\u0000-\u001f\u007f-\u009f<>\\]|:\/\/|\.\.\//.test(s);
}

function isValidBookIsbn(s) {
  if (typeof s !== 'string' || !/^(97[89]\d{10}|\d{9}[\dX])$/.test(s)) return false;
  const long = s.length === 13;
  let sum = 0;
  for (let i = 0; i < s.length; i += 1) {
    const val = s[i] === 'X' ? 10 : Number(s[i]);
    sum += val * (long ? (i % 2 ? 3 : 1) : 10 - i);
  }
  return sum % (long ? 10 : 11) === 0;
}

function hasExactKeys(obj, keys) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const actual = Object.keys(obj);
  return actual.length === keys.length && keys.every((k) => Object.hasOwn(obj, k));
}

function validateBooksClient(data) {
  if (!hasExactKeys(data, ['schemaVersion', 'weeks'])) return null;
  if (data.schemaVersion !== 1 || !Array.isArray(data.weeks) || data.weeks.length > 4) return null;
  const ids = new Set();
  const isbns = new Set();
  const byEdition = new Map();
  let first = null;
  let last = Infinity;

  for (const w of data.weeks) {
    if (!hasExactKeys(w, ['weekStart', 'revision', 'reviewedAt', 'books'])) return null;
    if (typeof w.weekStart !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(w.weekStart)) return null;
    const day = Date.parse(w.weekStart);
    if (!Number.isFinite(day) || day >= last) return null;
    if (first === null) first = day;
    if (first - day >= 28 * 86400000) return null;
    if (new Date(day).getUTCDay() !== 1) return null;
    if (new Date(day).toISOString() !== `${w.weekStart}T00:00:00.000Z`) return null;
    if (typeof w.reviewedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(w.reviewedAt)) return null;
    if (new Date(w.reviewedAt).toISOString() !== w.reviewedAt.replace('Z', '.000Z')) return null;
    if (!Number.isSafeInteger(w.revision) || w.revision <= 0) return null;
    if (!Array.isArray(w.books) || w.books.length > 3) return null;
    last = day;

    for (const b of w.books) {
      if (!hasExactKeys(b, [
        'workId', 'editionId', 'title', 'author', 'publisher', 'year', 'isbn',
        'translator', 'editionUrl', 'reason', 'audience', 'difficulty',
        'question', 'points', 'methods', 'limitations', 'advice',
      ])) return null;
      if (typeof b.workId !== 'string' || !BOOK_ID_RE.test(b.workId) || b.workId.length > 80) return null;
      if (typeof b.editionId !== 'string' || !BOOK_ID_RE.test(b.editionId) || b.editionId.length > 80) return null;
      if (ids.has(b.workId) || ids.has(b.editionId) || b.workId === b.editionId) return null;
      ids.add(b.workId);
      ids.add(b.editionId);
      for (const k of ['title', 'author', 'publisher', 'reason', 'audience', 'difficulty', 'question', 'limitations', 'advice']) {
        if (!isValidBookText(b[k])) return null;
      }
      if (!Number.isInteger(b.year) || b.year <= 0 || b.year > Number(w.reviewedAt.slice(0, 4))) return null;
      if (b.isbn !== null) {
        if (!isValidBookIsbn(b.isbn) || isbns.has(b.isbn)) return null;
        isbns.add(b.isbn);
      }
      if (b.translator !== null && !isValidBookText(b.translator)) return null;
      if (!isValidBookUrl(b.editionUrl)) return null;
      if (!Array.isArray(b.points) || b.points.length !== 3) return null;
      if (!Array.isArray(b.methods) || (b.methods.length !== 2 && b.methods.length !== 3)) return null;
      const seen = new Set();
      for (const p of b.points) {
        if (!hasExactKeys(p, ['kind', 'text', 'sourceUrl'])) return null;
        if (!['author', 'fact', 'editorial'].includes(p.kind)) return null;
        if (!isValidBookText(p.text) || seen.has(p.text) || !isValidBookUrl(p.sourceUrl)) return null;
        seen.add(p.text);
      }
      for (const m of b.methods) {
        if (!hasExactKeys(m, ['method', 'example'])) return null;
        if (!isValidBookText(m.method) || seen.has(m.method) || !isValidBookText(m.example)) return null;
        seen.add(m.method);
      }
      byEdition.set(b.editionId, {
        book: b,
        weekStart: w.weekStart,
        revision: w.revision,
        reviewedAt: w.reviewedAt,
      });
    }
  }

  return { weeks: data.weeks, byEdition };
}

function loadWantReadBooks() {
  const arr = safeReadStorage(WANT_READ_KEY, []);
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const result = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.editionId !== 'string' || !BOOK_ID_RE.test(item.editionId) || item.editionId.length > 80) continue;
    if (typeof item.title !== 'string' || !item.title.trim()) continue;
    if (seen.has(item.editionId)) continue;
    seen.add(item.editionId);
    result.push({
      editionId: item.editionId,
      workId: typeof item.workId === 'string' ? item.workId : '',
      title: item.title,
      author: typeof item.author === 'string' ? item.author : '',
      weekStart: typeof item.weekStart === 'string' ? item.weekStart : '',
      revision: Number.isSafeInteger(item.revision) ? item.revision : null,
      addedAt: typeof item.addedAt === 'string' ? item.addedAt : '',
    });
  }
  return result;
}

function persistWantReadBooks() {
  safeWriteStorage(WANT_READ_KEY, state.wantReadBooks);
}

function isWantRead(editionId) {
  return state.wantReadBooks.some((x) => x.editionId === editionId);
}

function toggleWantRead(entry) {
  if (!entry || !entry.book) return;
  const b = entry.book;
  if (isWantRead(b.editionId)) {
    state.wantReadBooks = state.wantReadBooks.filter((x) => x.editionId !== b.editionId);
    announce(`已移出想读：${b.title}`);
  } else {
    state.wantReadBooks.unshift({
      editionId: b.editionId,
      workId: b.workId,
      title: b.title,
      author: b.author,
      weekStart: entry.weekStart || '',
      revision: Number.isSafeInteger(entry.revision) ? entry.revision : null,
      addedAt: new Date().toISOString(),
    });
    announce(`已加入想读：${b.title}`);
  }
  persistWantReadBooks();
}

function isValidCalendarDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

function isValidUtcSecond(s) {
  if (typeof s !== 'string' || !BOOKS_UTC_SEC_RE.test(s)) return false;
  const ms = Date.parse(s);
  return Number.isFinite(ms) && new Date(ms).toISOString() === s.replace('Z', '.000Z');
}

function beijingToday() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

function shiftCalendarDate(isoDate, deltaDays) {
  if (!isValidCalendarDate(isoDate)) return isoDate;
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + deltaDays * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

async function sha256Hex(buffer) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || typeof subtle.digest !== 'function') return null;
  const digest = await subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function validateBooksV2EntryFields(b, reviewedYear, ids, isbns) {
  if (typeof b.workId !== 'string' || !BOOK_ID_RE.test(b.workId) || b.workId.length > 80) return false;
  if (typeof b.editionId !== 'string' || !BOOK_ID_RE.test(b.editionId) || b.editionId.length > 80) return false;
  if (ids.has(b.workId) || ids.has(b.editionId) || b.workId === b.editionId) return false;
  ids.add(b.workId);
  ids.add(b.editionId);
  for (const k of ['title', 'author', 'publisher', 'reason', 'audience', 'difficulty', 'question', 'limitations', 'advice']) {
    if (!isValidBookText(b[k])) return false;
  }
  if (!Number.isInteger(b.year) || b.year <= 0 || b.year > reviewedYear) return false;
  if (b.isbn !== null) {
    if (!isValidBookIsbn(b.isbn) || isbns.has(b.isbn)) return false;
    isbns.add(b.isbn);
  }
  if (b.translator !== null && !isValidBookText(b.translator)) return false;
  if (!isValidBookUrl(b.editionUrl)) return false;
  if (!Array.isArray(b.points) || b.points.length !== 3) return false;
  if (!Array.isArray(b.methods) || (b.methods.length !== 2 && b.methods.length !== 3)) return false;
  const seen = new Set();
  for (const p of b.points) {
    if (!hasExactKeys(p, ['kind', 'text', 'sourceUrl'])) return false;
    if (!['author', 'fact', 'editorial'].includes(p.kind)) return false;
    if (!isValidBookText(p.text) || seen.has(p.text) || !isValidBookUrl(p.sourceUrl)) return false;
    seen.add(p.text);
  }
  for (const m of b.methods) {
    if (!hasExactKeys(m, ['method', 'example'])) return false;
    if (!isValidBookText(m.method) || seen.has(m.method) || !isValidBookText(m.example)) return false;
    seen.add(m.method);
  }
  return true;
}

function isValidApprovedCover(book) {
  if (!book || !book.cover || typeof book.cover !== 'object' || Array.isArray(book.cover)) return false;
  const c = book.cover;
  if (!hasExactKeys(c, ['path', 'sha256', 'isbn'])) return false;
  if (typeof c.sha256 !== 'string' || !BOOKS_SHA256_RE.test(c.sha256)) return false;
  if (typeof c.path !== 'string' || !BOOKS_V2_COVER_PATH_RE.test(c.path)) return false;
  if (c.path !== `./data/books-v2/covers/${c.sha256}.jpg`) return false;
  if (typeof book.isbn !== 'string' || !book.isbn || c.isbn !== book.isbn) return false;
  return true;
}

function validateBooksV2Index(raw) {
  if (!hasExactKeys(raw, ['schemaVersion', 'days'])) return null;
  if (raw.schemaVersion !== 2 || !Array.isArray(raw.days)) return null;
  let prevDate = '';
  for (const item of raw.days) {
    if (!hasExactKeys(item, ['date', 'revision', 'count', 'path', 'sha256'])) return null;
    if (!isValidCalendarDate(item.date)) return null;
    if (prevDate && item.date >= prevDate) return null;
    prevDate = item.date;
    if (!Number.isSafeInteger(item.revision) || item.revision < 1) return null;
    if (!Number.isSafeInteger(item.count) || item.count < 0 || item.count > 3) return null;
    if (typeof item.path !== 'string' || !BOOKS_V2_DAY_PATH_RE.test(item.path)) return null;
    if (item.path !== `./data/books-v2/${item.date}.json`) return null;
    if (typeof item.sha256 !== 'string' || !BOOKS_SHA256_RE.test(item.sha256)) return null;
  }
  return raw.days;
}

function validateBooksV2Day(raw, entry) {
  if (!hasExactKeys(raw, ['schemaVersion', 'date', 'revision', 'reviewedAt', 'releasedAt', 'books'])) return null;
  if (raw.schemaVersion !== 2) return null;
  if (raw.date !== entry.date || raw.revision !== entry.revision) return null;
  if (!isValidUtcSecond(raw.reviewedAt) || !isValidUtcSecond(raw.releasedAt)) return null;
  if (Date.parse(raw.reviewedAt) > Date.parse(raw.releasedAt)) return null;
  if (!Array.isArray(raw.books) || raw.books.length > 3 || raw.books.length !== entry.count) return null;
  const reviewedYear = Number(raw.reviewedAt.slice(0, 4));
  const ids = new Set();
  const isbns = new Set();
  for (const b of raw.books) {
    if (!hasExactKeys(b, [
      'workId', 'editionId', 'title', 'author', 'publisher', 'year', 'isbn',
      'translator', 'editionUrl', 'reason', 'audience', 'difficulty',
      'question', 'points', 'methods', 'limitations', 'advice',
      'titleZh', 'titleZhStatus', 'titleZhSource', 'cover',
    ])) return null;
    if (!validateBooksV2EntryFields(b, reviewedYear, ids, isbns)) return null;
    if (b.titleZhStatus === 'unverified') {
      if (b.titleZh !== null || b.titleZhSource !== null) return null;
    } else if (b.titleZhStatus === 'official' || b.titleZhStatus === 'reference') {
      if (!isValidBookText(b.titleZh) || !/\p{Script=Han}/u.test(b.titleZh)) return null;
      if (!isValidBookUrl(b.titleZhSource)) return null;
    } else {
      return null;
    }
    if (b.cover !== null && !isValidApprovedCover(b)) return null;
  }
  return raw;
}

function getBookDisplayTitles(book) {
  if (book && (book.titleZhStatus === 'official' || book.titleZhStatus === 'reference') && typeof book.titleZh === 'string' && book.titleZh.trim()) {
    return {
      primary: book.titleZh,
      secondary: book.title,
      zhBadge: book.titleZhStatus === 'reference' ? '参考译名' : null,
    };
  }
  return {
    primary: book ? book.title : '',
    secondary: null,
    zhBadge: null,
  };
}

function loadBooksV2DayIfNeeded(entry) {
  if (!entry || !entry.date) return Promise.resolve(false);
  const existing = state.booksV2DayCache.get(entry.date);
  if (existing) {
    if (existing.state === 'loading' && existing.promise) return existing.promise;
    if (existing.state === 'ready' || existing.state === 'unavailable' || existing.state === 'invalid') {
      return Promise.resolve(existing.state === 'ready');
    }
  }
  const promise = fetch(entry.path, { credentials: 'same-origin', redirect: 'error' })
    .then(async (res) => {
      if (!res.ok) {
        state.booksV2DayCache.set(entry.date, { state: 'unavailable' });
        return false;
      }
      const rawBytes = await res.arrayBuffer();
      if (rawBytes.byteLength > 1024 * 1024) {
        state.booksV2DayCache.set(entry.date, { state: 'invalid' });
        return false;
      }
      const digest = await sha256Hex(rawBytes);
      if (!digest || digest !== entry.sha256) {
        state.booksV2DayCache.set(entry.date, { state: 'invalid' });
        return false;
      }
      const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
      const day = validateBooksV2Day(raw, entry);
      if (!day) {
        state.booksV2DayCache.set(entry.date, { state: 'invalid' });
        return false;
      }
      state.booksV2DayCache.set(entry.date, { state: 'ready', day });
      for (const b of day.books) {
        state.booksByEdition.set(b.editionId, {
          book: b,
          date: day.date,
          weekStart: day.date,
          revision: day.revision,
          reviewedAt: day.reviewedAt,
          releasedAt: day.releasedAt,
        });
      }
      return true;
    })
    .catch(() => {
      state.booksV2DayCache.set(entry.date, { state: 'unavailable' });
      return false;
    })
    .finally(() => {
      if (state.route.view === 'book' || (state.route.view === 'tab' && (state.route.tab === 'books' || state.route.tab === 'saved' || state.route.tab === 'today'))) {
        render(false);
      }
    });
  state.booksV2DayCache.set(entry.date, { state: 'loading', promise });
  return promise;
}

function getBooksV2Split() {
  const today = beijingToday();
  const cutoff = shiftCalendarDate(today, -(BOOKS_RECENT_DAYS - 1));
  const recentDays = state.booksV2Days.filter((d) => d.date >= cutoff);
  const olderDays = state.booksV2Days.filter((d) => d.date < cutoff);
  const todayEntry = state.booksV2Days.find((d) => d.date === today) || null;
  return { today, cutoff, recentDays, olderDays, todayEntry };
}

function ensureBookV2EditionLoaded(editionId) {
  if (!editionId || state.booksMode !== 'v2') return Promise.resolve(false);
  if (state.booksByEdition.has(editionId)) return Promise.resolve(true);
  const existing = state.booksV2EditionSearch.get(editionId);
  if (existing) {
    if (existing.state === 'loading' && existing.promise) return existing.promise;
    return Promise.resolve(state.booksByEdition.has(editionId));
  }
  const saved = state.wantReadBooks.find((x) => x.editionId === editionId);
  const exactDay = saved && saved.weekStart
    ? state.booksV2Days.find((d) => d.date === saved.weekStart && d.count > 0) || null
    : null;
  const candidates = [];
  if (exactDay) candidates.push(exactDay);
  for (const d of state.booksV2Days) {
    if (d.count > 0 && d !== exactDay) candidates.push(d);
  }
  if (candidates.length === 0) {
    state.booksV2EditionSearch.set(editionId, { state: 'done' });
    return Promise.resolve(false);
  }

  const promise = (async () => {
    let sawInvalid = false;
    let sawUnavailable = false;
    for (const dayEntry of candidates) {
      await loadBooksV2DayIfNeeded(dayEntry);
      if (state.booksByEdition.has(editionId)) {
        state.booksV2EditionSearch.set(editionId, { state: 'done' });
        return true;
      }
      const cached = state.booksV2DayCache.get(dayEntry.date);
      if (cached && cached.state === 'invalid') sawInvalid = true;
      else if (cached && cached.state === 'unavailable') sawUnavailable = true;
    }
    state.booksV2EditionSearch.set(editionId, {
      state: sawInvalid ? 'invalid' : sawUnavailable ? 'unavailable' : 'done',
    });
    return false;
  })().finally(() => {
    if (state.route.view === 'book' && state.route.articleId === editionId) {
      render(false);
    }
  });

  state.booksV2EditionSearch.set(editionId, { state: 'loading', promise });
  return promise;
}

function isJpegBytes(buf) {
  const bytes = new Uint8Array(buf);
  if (bytes.length < 5) return false;
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

function revokeCoverCacheEntry(sha256) {
  const entry = state.booksCoverCache.get(sha256);
  if (entry && entry.objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try { URL.revokeObjectURL(entry.objectUrl); } catch { /* ignore */ }
  }
  state.booksCoverCache.set(sha256, { state: 'failed' });
}

function verifyAndLoadCoverBytes(book) {
  if (!isValidApprovedCover(book)) return Promise.resolve(null);
  const { path: coverPath, sha256 } = book.cover;
  const existing = state.booksCoverCache.get(sha256);
  if (existing) {
    if (existing.state === 'loading' && existing.promise) return existing.promise;
    return Promise.resolve(existing.state === 'ready' ? existing.objectUrl : null);
  }
  const canVerify = typeof fetch === 'function' &&
    globalThis.crypto && globalThis.crypto.subtle && typeof globalThis.crypto.subtle.digest === 'function' &&
    typeof Blob === 'function' &&
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  if (!canVerify) {
    state.booksCoverCache.set(sha256, { state: 'failed' });
    return Promise.resolve(null);
  }
  const promise = (async () => {
    try {
      const res = await fetch(coverPath, { credentials: 'same-origin', redirect: 'error' });
      if (!res.ok) {
        state.booksCoverCache.set(sha256, { state: 'failed' });
        return null;
      }
      const rawBytes = await res.arrayBuffer();
      if (rawBytes.byteLength === 0 || rawBytes.byteLength > 512 * 1024 || !isJpegBytes(rawBytes)) {
        state.booksCoverCache.set(sha256, { state: 'failed' });
        return null;
      }
      const digest = await sha256Hex(rawBytes);
      if (!digest || digest !== sha256) {
        state.booksCoverCache.set(sha256, { state: 'failed' });
        return null;
      }
      const objectUrl = URL.createObjectURL(new Blob([rawBytes], { type: 'image/jpeg' }));
      state.booksCoverCache.set(sha256, { state: 'ready', objectUrl });
      return objectUrl;
    } catch {
      state.booksCoverCache.set(sha256, { state: 'failed' });
      return null;
    }
  })();
  state.booksCoverCache.set(sha256, { state: 'loading', promise });
  return promise;
}

function captureEditionCore(mod) {
  if (
    mod &&
    typeof mod.contentView === 'function' &&
    typeof mod.coverageView === 'function' &&
    typeof mod.originalDateLabel === 'function' &&
    Array.isArray(mod.regularColumns)
  ) {
    state.editionCore = {
      contentView: mod.contentView,
      coverageView: mod.coverageView,
      originalDateLabel: mod.originalDateLabel,
      regularColumns: mod.regularColumns,
    };
  }
}

function getEditionCore() {
  if (state.editionCore) return state.editionCore;
  if (typeof globalThis !== 'undefined' && globalThis.__wmEditionCore) {
    captureEditionCore(globalThis.__wmEditionCore);
    if (state.editionCore) return state.editionCore;
  }
  if (state.readingCoreState === 'idle') {
    loadReadingCoreIfNeeded();
  }
  return null;
}

function syncEditionDayRollover() {
  const today = beijingToday();
  const changed = Boolean(state.editionToday && state.editionToday !== today);
  state.editionToday = today;
  if (changed) {
    state.backfillScanCache.clear();
    if (state.deepState !== 'idle' && state.deepState !== 'loading' && state.deepLastLoadedDay !== today) {
      loadDeepIfNeeded({ force: true });
    }
  }
  return changed;
}

function loadReadingCoreIfNeeded() {
  if (typeof globalThis !== 'undefined' && globalThis.__wmEditionCore && !state.editionCore) {
    captureEditionCore(globalThis.__wmEditionCore);
  }
  if (typeof state.readingCore === 'function' && state.editionCore) return Promise.resolve(state.readingCore);
  if (typeof globalThis !== 'undefined' && typeof globalThis.__wmReadingCore === 'function') {
    state.readingCore = globalThis.__wmReadingCore;
    state.readingCoreState = 'ready';
    if (state.editionCore) return Promise.resolve(state.readingCore);
  }
  if (state.readingCoreState === 'loading' || state.readingCoreState === 'failed') {
    return Promise.resolve(state.readingCore);
  }
  state.readingCoreState = 'loading';
  return import('./reading-core.mjs')
    .then((mod) => {
      captureEditionCore(mod);
      if (mod && typeof mod.loadDeep === 'function') {
        state.deepLoader = mod.loadDeep;
      }
      if (mod && typeof mod.readingState === 'function') {
        state.readingCore = mod.readingState;
        state.readingCoreState = 'ready';
        if (
          state.route.view === 'article' ||
          (state.route.view === 'tab' &&
            (state.route.tab === 'today' || state.route.tab === 'archives' || Boolean(categoryForTab(state.route.tab))))
        ) {
          render(false);
        }
        return state.readingCore;
      }
      state.readingCoreState = 'failed';
      return null;
    })
    .catch(() => {
      state.readingCoreState = 'failed';
      return null;
    });
}

function resolveDeepLoader() {
  if (typeof state.deepLoader === 'function') return Promise.resolve(state.deepLoader);
  if (typeof globalThis !== 'undefined' && typeof globalThis.__wmLoadDeep === 'function') {
    state.deepLoader = globalThis.__wmLoadDeep;
    return Promise.resolve(state.deepLoader);
  }
  return import('./reading-core.mjs')
    .then((mod) => {
      captureEditionCore(mod);
      if (mod && typeof mod.loadDeep === 'function') {
        state.deepLoader = mod.loadDeep;
        if (!state.readingCore && typeof mod.readingState === 'function') {
          state.readingCore = mod.readingState;
          state.readingCoreState = 'ready';
        }
        return state.deepLoader;
      }
      return null;
    })
    .catch(() => null);
}

function deepReadKey(date, articleId) {
  return readKey({ id: date }, articleId);
}

function isDeepRead(date, articleId) {
  return state.readIds.has(deepReadKey(date, articleId));
}

function toggleDeepRead(day) {
  if (!day || !day.article) return;
  const key = deepReadKey(day.date, day.article.id);
  const next = !state.readIds.has(key);
  if (next) state.readIds.add(key);
  else state.readIds.delete(key);
  persistReadSet();
  announce(next ? `已标为已读：${day.article.title}` : `已取消已读：${day.article.title}`);
}

function isDeepSaved(date, articleId) {
  const key = deepReadKey(date, articleId);
  return state.savedItems.some((x) => x.kind === 'deep' && x.key === key);
}

function toggleDeepSaved(day) {
  if (!day || !day.article) return;
  const art = day.article;
  const key = deepReadKey(day.date, art.id);
  if (isDeepSaved(day.date, art.id)) {
    state.savedItems = state.savedItems.filter((x) => !(x.kind === 'deep' && x.key === key));
    announce(`已取消收藏：${art.title}`);
  } else {
    state.savedItems.unshift({
      kind: 'deep',
      key,
      date: day.date,
      revision: day.revision,
      articleId: art.id,
      title: art.title,
      region: art.region || '',
      readingMinutes: art.readingMinutes,
      savedAt: new Date().toISOString(),
    });
    announce(`已收藏：${art.title}`);
  }
  persistSavedList();
}

function computeDeepProgress() {
  const days = Array.isArray(state.deepDays) ? state.deepDays : [];
  let read = 0;
  for (const row of days) {
    if (row && row.date && row.articleId && isDeepRead(row.date, row.articleId)) {
      read += 1;
    }
  }
  return { read, total: days.length };
}

function deepScrollPosKey(date, revision, articleId) {
  if (!date || typeof date !== 'string' || !articleId || typeof articleId !== 'string') return '';
  const rev = Number.isInteger(revision) ? revision : 'unknown';
  return JSON.stringify(['deep', date, rev, 'published', articleId]);
}

function getDeepSavedScrollY(date, revision, articleId) {
  if (!date || !articleId || !(state.readingPositions instanceof Map)) return 0;
  const key = deepScrollPosKey(date, revision, articleId);
  if (!key) return 0;
  const entry = state.readingPositions.get(key);
  const raw = entry && typeof entry === 'object' ? entry.scrollY : entry;
  return Number.isFinite(raw) && raw >= MIN_RESUME_SCROLL_Y ? raw : 0;
}

function loadDeepIfNeeded({ force = false } = {}) {
  const today = beijingToday();
  if (!force && state.deepLastLoadedDay === today && (state.deepState === 'loading' || state.deepState === 'today' || state.deepState === 'not-updated' || state.deepState === 'failed')) {
    return Promise.resolve(state.deepState);
  }
  state.deepLastLoadedDay = today;
  state.deepState = 'loading';
  return resolveDeepLoader()
    .then((loader) => {
      if (!loader) {
        state.deepState = 'failed';
        state.deepTodayDay = null;
        if (state.route.view === 'deep' || (state.route.view === 'tab' && (state.route.tab === 'today' || state.route.tab === 'deep'))) {
          render(false);
        }
        return 'failed';
      }
      return loader();
    })
    .then((res) => {
      if (!res || typeof res !== 'object') return state.deepState;
      const status = res.status;
      state.deepDays = Array.isArray(res.days) ? res.days : [];
      if (status === 'today' && res.day && res.day.article) {
        state.deepState = 'today';
        state.deepTodayDay = res.day;
        state.deepDayCache.set(res.day.date, { state: 'ready', day: res.day });
      } else if (status === 'not-updated') {
        state.deepState = 'not-updated';
        state.deepTodayDay = null;
      } else if (status === 'history' && res.day && res.day.article) {
        // loadDeep() without date normally returns today/not-updated/failed; keep history safe
        state.deepState = 'history';
        state.deepTodayDay = null;
        state.deepDayCache.set(res.day.date, { state: 'ready', day: res.day });
      } else {
        state.deepState = 'failed';
        state.deepTodayDay = null;
      }
      if (state.route.view === 'deep' || (state.route.view === 'tab' && (state.route.tab === 'today' || state.route.tab === 'deep'))) {
        render(false);
      }
      return state.deepState;
    })
    .catch(() => {
      state.deepState = 'failed';
      state.deepTodayDay = null;
      if (state.route.view === 'deep' || (state.route.view === 'tab' && (state.route.tab === 'today' || state.route.tab === 'deep'))) {
        render(false);
      }
      return 'failed';
    });
}

function loadDeepDayIfNeeded(date, { force = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return Promise.resolve(null);
  const existing = state.deepDayCache.get(date);
  if (!force && existing && (existing.state === 'loading' || existing.state === 'ready')) {
    return Promise.resolve(existing.day || null);
  }
  state.deepDayCache.set(date, { state: 'loading', day: null });
  return resolveDeepLoader()
    .then((loader) => (loader ? loader({ date }) : { status: 'failed', days: state.deepDays, day: null }))
    .then((res) => {
      if (Array.isArray(res?.days) && res.days.length > 0) {
        state.deepDays = res.days;
      }
      if ((res?.status === 'today' || res?.status === 'history') && res.day && res.day.article) {
        state.deepDayCache.set(date, { state: 'ready', day: res.day });
        if (res.status === 'today' && res.day.date === beijingToday()) {
          state.deepState = 'today';
          state.deepTodayDay = res.day;
        }
      } else if (res?.status === 'not-updated') {
        state.deepDayCache.set(date, { state: 'not-updated', day: null });
      } else {
        state.deepDayCache.set(date, { state: 'failed', day: null });
      }
      if ((state.route.view === 'deep' && state.route.deepDate === date) || (state.route.view === 'tab' && state.route.tab === 'deep')) {
        render(false);
        if (state.route.view === 'deep' && state.route.deepDate === date && (res?.status === 'today' || res?.status === 'history') && res.day && res.day.article) {
          const intent = state.pendingDeepScrollIntent;
          const forceTop = intent && intent.date === date ? !intent.resume : true;
          state.pendingDeepScrollIntent = null;
          applyDeepScrollRestore(res.day, { forceTop });
        }
      }
      return res?.day || null;
    })
    .catch(() => {
      state.deepDayCache.set(date, { state: 'failed', day: null });
      if ((state.route.view === 'deep' && state.route.deepDate === date) || (state.route.view === 'tab' && state.route.tab === 'deep')) {
        render(false);
      }
      return null;
    });
}

function applyDeepScrollRestore(day, { forceTop = false } = {}) {
  clearArticleScrollTimers();
  const key = day && day.article ? deepScrollPosKey(day.date, day.revision, day.article.id) : '';
  state.activeArticlePosKey = key;
  state.hasUserScrolledArticle = false;
  state.lastObservedArticleScrollY = null;

  const rawTarget = !forceTop && day && day.article
    ? getDeepSavedScrollY(day.date, day.revision, day.article.id)
    : 0;

  state.suppressArticleScrollCapture = true;
  const applyScroll = () => {
    const target = clampScrollY(rawTarget);
    if (typeof window.scrollTo === 'function') {
      try {
        window.scrollTo({ top: target, behavior: 'auto' });
      } catch {
        window.scrollTo(0, target);
      }
    }
    updateScrollChrome({ afterRestore: true });
  };

  requestAnimationFrame(() => {
    if (state.route.view !== 'deep' || state.route.deepDate !== day?.date) {
      state.suppressArticleScrollCapture = false;
      return;
    }
    applyScroll();
    if (rawTarget > 0) {
      state.articleRestoreTimer = setTimeout(() => {
        state.articleRestoreTimer = null;
        if (state.route.view === 'deep' && state.route.deepDate === day?.date) {
          applyScroll();
        }
        state.suppressArticleScrollCapture = false;
      }, 180);
    } else {
      state.suppressArticleScrollCapture = false;
    }
  });
}

function openDeep(date, { resume = false, day = null } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return;
  if (state.route.view === 'tab') {
    saveCurrentScroll();
  }
  const targetHash = `#deep/${date}`;
  const originTab = state.route.view === 'tab' ? state.route.tab : state.lastTab;
  const originHash = window.location.hash || `#${originTab}`;
  state.deepOrigin = {
    tab: originTab,
    hash: originHash,
    scrollY: getActiveTabScrollY(),
    pushedByApp: window.location.hash !== targetHash,
    date,
  };
  if (day && day.article) {
    state.deepDayCache.set(date, { state: 'ready', day });
  }
  state.route = { view: 'deep', tab: state.lastTab, deepDate: date, articleId: null, issueId: null };
  clearAnnouncement();
  if (window.location.hash !== targetHash) {
    if (window.history && typeof window.history.pushState === 'function') {
      window.history.pushState(null, '', targetHash);
    } else {
      window.location.hash = targetHash;
    }
  }
  const cached = state.deepDayCache.get(date);
  if (!cached || cached.state !== 'ready') {
    state.pendingDeepScrollIntent = { date, resume: Boolean(resume) };
    render(true);
    window.scrollTo(0, 0);
    loadDeepDayIfNeeded(date);
    return;
  }
  state.pendingDeepScrollIntent = null;
  render(true);
  applyDeepScrollRestore(cached.day, { forceTop: !resume });
}

function goBackFromDeep() {
  flushPendingArticleScroll({ useLastObserved: true });
  state.suppressArticleScrollCapture = true;
  clearArticleScrollTimers();
  const origin = state.deepOrigin;
  state.deepOrigin = null;
  state.pendingDeepScrollIntent = null;
  state.activeArticlePosKey = '';
  state.lastObservedArticleScrollY = null;
  state.hasUserScrolledArticle = false;
  clearAnnouncement();
  if (origin && origin.pushedByApp && window.history && window.history.length > 1 && typeof window.history.back === 'function') {
    window.history.back();
    return;
  }
  const fallbackTab = origin?.tab || state.lastTab || 'deep';
  state.lastTab = fallbackTab;
  state.route = { view: 'tab', tab: fallbackTab, issueId: null, articleId: null };
  const targetHash = `#${fallbackTab}`;
  if (window.history && typeof window.history.replaceState === 'function') {
    window.history.replaceState(null, '', targetHash);
  } else if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }
  render(true);
  restoreScrollForTab(fallbackTab);
}

function getReadingProjection(issue) {
  const fn = state.readingCore || (typeof globalThis !== 'undefined' && typeof globalThis.__wmReadingCore === 'function' ? globalThis.__wmReadingCore : null);
  if (!fn) {
    loadReadingCoreIfNeeded();
    return null;
  }
  const issueInput = state.issueError
    ? new Error(state.issueError)
    : (issue && issue.status === 'published' ? issue : null);
  let bookDayInput = null;
  if (state.booksMode === 'v2') {
    const { todayEntry } = getBooksV2Split();
    const targetEntry = todayEntry || state.booksV2Days[0] || null;
    if (targetEntry) {
      const cached = state.booksV2DayCache.get(targetEntry.date);
      if (cached && cached.state === 'ready' && cached.day) {
        bookDayInput = cached.day;
      } else if (cached && (cached.state === 'invalid' || cached.state === 'unavailable')) {
        bookDayInput = new Error('bookDay unavailable');
      }
    }
  } else if (state.booksMode === 'invalid' || state.booksMode === 'unavailable') {
    bookDayInput = new Error('books unavailable');
  }
  try {
    return fn(issueInput, bookDayInput, Date.now());
  } catch {
    return null;
  }
}

async function fetchBooksV1Fallback() {
  try {
    const res = await fetch(BOOKS_DATA_PATH, { credentials: 'same-origin', redirect: 'error' });
    if (!res.ok) {
      state.booksState = 'unavailable';
      state.booksMode = 'unavailable';
      state.booksWeeks = [];
      state.booksByEdition = new Map();
      return false;
    }
    const rawBytes = await res.arrayBuffer();
    if (rawBytes.byteLength > 512 * 1024) {
      state.booksState = 'invalid';
      state.booksMode = 'invalid';
      return false;
    }
    const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
    const parsed = validateBooksClient(raw);
    if (!parsed) {
      state.booksState = 'invalid';
      state.booksMode = 'invalid';
      state.booksWeeks = [];
      state.booksByEdition = new Map();
      return false;
    }
    state.booksWeeks = parsed.weeks;
    state.booksByEdition = parsed.byEdition;
    state.booksState = 'ready';
    state.booksMode = 'v1';
    return true;
  } catch {
    state.booksState = 'unavailable';
    state.booksMode = 'unavailable';
    state.booksWeeks = [];
    state.booksByEdition = new Map();
    return false;
  }
}

function loadBooksIfNeeded() {
  if (state.booksState === 'ready' || state.booksState === 'unavailable' || state.booksState === 'invalid') {
    return Promise.resolve(state.booksState === 'ready');
  }
  if (state.booksPromise) return state.booksPromise;
  state.booksState = 'loading';
  state.booksPromise = (async () => {
    try {
      const res = await fetch(BOOKS_V2_INDEX_PATH, { credentials: 'same-origin', redirect: 'error' });
      if (res.ok) {
        const rawBytes = await res.arrayBuffer();
        if (rawBytes.byteLength <= 8 * 1024 * 1024) {
          const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
          const days = validateBooksV2Index(raw);
          if (days) {
            state.booksV2Days = days;
            state.booksV2DayCache = new Map();
            state.booksByEdition = new Map();
            state.booksWeeks = [];
            state.booksState = 'ready';
            state.booksMode = 'v2';
            const { recentDays } = getBooksV2Split();
            const preload = recentDays.length > 0
              ? recentDays
              : (state.booksV2Days.length > 0 ? [state.booksV2Days[0]] : []);
            for (const entry of preload) loadBooksV2DayIfNeeded(entry);
            return true;
          }
        }
      }
    } catch {
      // Missing or corrupted v2 index falls back cleanly to legacy v1 books.json.
    }
    return fetchBooksV1Fallback();
  })().finally(() => {
    state.booksPromise = null;
    if (state.route.view === 'book' || (state.route.view === 'tab' && (state.route.tab === 'books' || state.route.tab === 'saved' || state.route.tab === 'today'))) {
      render(false);
    }
  });
  return state.booksPromise;
}

/* ── v0.5 Reading Progress & Resume Position Helpers ── */

function articleScope(issuePath) {
  return issuePath === CURRENT_DATA_PATH ? 'current' : 'archive';
}

function articlePositionKey(issue, issuePath, articleId) {
  if (!issue || typeof issue.id !== 'string' || !issue.id || typeof articleId !== 'string' || !articleId) {
    return '';
  }
  const revision = Number.isInteger(issue.revision) ? issue.revision : 'unknown';
  const status = typeof issue.status === 'string' && issue.status ? issue.status : 'unknown';
  const scope = articleScope(issuePath);
  return JSON.stringify([scope, issue.id, revision, status, articleId]);
}

function normalizeReadingPositionEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const scope = raw.scope;
  if (scope !== 'current' && scope !== 'archive' && scope !== 'deep') return null;
  if (typeof raw.issueId !== 'string' || !raw.issueId) return null;
  if (typeof raw.articleId !== 'string' || !raw.articleId) return null;
  if (typeof raw.status !== 'string' || !raw.status) return null;
  const revision = Number.isInteger(raw.revision) ? raw.revision : raw.revision === 'unknown' ? 'unknown' : null;
  if (revision === null) return null;
  if (typeof raw.scrollY !== 'number' || !Number.isFinite(raw.scrollY)) return null;
  if (raw.scrollY < 0 || raw.scrollY > MAX_SAVED_SCROLL_Y) return null;
  if (typeof raw.updatedAt !== 'string' || !Number.isFinite(Date.parse(raw.updatedAt))) return null;
  return {
    scope,
    issueId: raw.issueId,
    revision,
    status: raw.status,
    articleId: raw.articleId,
    scrollY: Math.round(raw.scrollY),
    updatedAt: raw.updatedAt,
  };
}

function loadReadingPositions() {
  const map = new Map();
  const stored = safeReadStorage(READING_POS_KEY, null);
  if (!stored || typeof stored !== 'object' || stored.schemaVersion !== 1) return map;
  if (!stored.entries || typeof stored.entries !== 'object' || Array.isArray(stored.entries)) return map;
  for (const [, rawEntry] of Object.entries(stored.entries)) {
    const entry = normalizeReadingPositionEntry(rawEntry);
    if (!entry) continue;
    const key = JSON.stringify([entry.scope, entry.issueId, entry.revision, entry.status, entry.articleId]);
    map.set(key, entry);
  }
  return map;
}

function persistReadingPositions() {
  const sorted = Array.from(state.readingPositions.entries())
    .sort((a, b) => Date.parse(b[1].updatedAt) - Date.parse(a[1].updatedAt))
    .slice(0, MAX_READING_POSITIONS);
  state.readingPositions = new Map(sorted);
  const entries = {};
  for (const [k, v] of sorted) entries[k] = v;
  safeWriteStorage(READING_POS_KEY, { schemaVersion: 1, entries });
}

function clearArticleScrollTimers() {
  if (state.articleScrollTimer !== null) {
    clearTimeout(state.articleScrollTimer);
    state.articleScrollTimer = null;
  }
  if (state.articleRestoreTimer !== null) {
    clearTimeout(state.articleRestoreTimer);
    state.articleRestoreTimer = null;
  }
}

function computeRegularProgress(issue) {
  if (!issue || !Array.isArray(issue.articles)) {
    return { read: 0, total: 0, deepRead: 0, deepTotal: 0 };
  }
  const regularIds = new Set();
  const deepIds = new Set();
  for (const art of issue.articles) {
    if (!art || typeof art.id !== 'string' || !art.id) continue;
    if (art.category === 'deep') deepIds.add(art.id);
    else regularIds.add(art.id);
  }
  let read = 0;
  for (const id of regularIds) {
    if (isRead(issue, id)) read += 1;
  }
  let deepRead = 0;
  for (const id of deepIds) {
    if (isRead(issue, id)) deepRead += 1;
  }
  return { read, total: regularIds.size, deepRead, deepTotal: deepIds.size };
}

function getHighlightArticles(issue) {
  if (!issue || !Array.isArray(issue.articles)) return [];
  const seen = new Set();
  const nonDeep = [];
  for (const art of issue.articles) {
    if (!art || typeof art.id !== 'string' || !art.id || art.category === 'deep' || seen.has(art.id)) continue;
    seen.add(art.id);
    nonDeep.push(art);
  }
  return nonDeep.slice(0, 3);
}

function computeHighlightProgress(issue) {
  const items = getHighlightArticles(issue);
  let read = 0;
  for (const art of items) {
    if (isRead(issue, art.id)) read += 1;
  }
  return { read, total: items.length, items };
}

function getResumeCandidate(issue, issuePath) {
  if (!issue || articleScope(issuePath) !== 'current' || !Array.isArray(issue.articles)) return null;
  const rev = Number.isInteger(issue.revision) ? issue.revision : 'unknown';
  const status = typeof issue.status === 'string' && issue.status ? issue.status : 'unknown';
  const byId = new Map();
  for (const art of issue.articles) {
    if (art && typeof art.id === 'string' && art.id && !byId.has(art.id)) {
      byId.set(art.id, art);
    }
  }
  let best = null;
  let bestTime = -Infinity;
  for (const entry of state.readingPositions.values()) {
    if (entry.scope !== 'current') continue;
    if (entry.issueId !== issue.id) continue;
    if (entry.revision !== rev) continue;
    if (entry.status !== status) continue;
    if (!Number.isFinite(entry.scrollY) || entry.scrollY < MIN_RESUME_SCROLL_Y) continue;
    const article = byId.get(entry.articleId);
    if (!article) continue;
    if (isRead(issue, article.id)) continue;
    const ts = Date.parse(entry.updatedAt);
    if (Number.isFinite(ts) && ts > bestTime) {
      bestTime = ts;
      best = { article, entry };
    }
  }
  return best;
}

function clampScrollY(targetY) {
  if (!Number.isFinite(targetY) || targetY <= 0) return 0;
  const capped = Math.min(Math.round(targetY), MAX_SAVED_SCROLL_Y);
  const docHeight = document.documentElement?.scrollHeight;
  const winHeight = window.innerHeight;
  if (typeof docHeight === 'number' && Number.isFinite(docHeight) && docHeight > 0 &&
      typeof winHeight === 'number' && Number.isFinite(winHeight) && winHeight >= 0) {
    const maxScroll = Math.max(0, docHeight - winHeight);
    return Math.min(capped, maxScroll);
  }
  return capped;
}

function resolveActiveScrollTarget() {
  if (state.route.view === 'deep') {
    const deepDay = state.route.deepDate ? state.deepDayCache.get(state.route.deepDate)?.day : null;
    if (!deepDay || !deepDay.article) return null;
    const key = deepScrollPosKey(deepDay.date, deepDay.revision, deepDay.article.id);
    if (!key) return null;
    return {
      key,
      scope: 'deep',
      issueId: deepDay.date,
      revision: Number.isInteger(deepDay.revision) ? deepDay.revision : 'unknown',
      status: 'published',
      articleId: deepDay.article.id,
    };
  }
  if (state.route.view !== 'article' || !state.activeIssue) return null;
  if (articleScope(state.activeIssuePath) !== 'current') return null;
  const articleId = state.route.articleId;
  const article = state.activeIssue.articles.find((a) => a.id === articleId);
  if (!article) return null;
  const key = articlePositionKey(state.activeIssue, state.activeIssuePath, articleId);
  if (!key) return null;
  const revision = Number.isInteger(state.activeIssue.revision) ? state.activeIssue.revision : 'unknown';
  const status = typeof state.activeIssue.status === 'string' && state.activeIssue.status
    ? state.activeIssue.status
    : 'unknown';
  return {
    key,
    scope: 'current',
    issueId: state.activeIssue.id,
    revision,
    status,
    articleId,
  };
}

function captureCurrentArticleScroll({ force = false, scrollYOverride = null } = {}) {
  if (state.suppressArticleScrollCapture || state.articleRestoreTimer !== null) return;
  if (!force && !state.hasUserScrolledArticle) return;
  const target = resolveActiveScrollTarget();
  if (!target || !state.activeArticlePosKey || target.key !== state.activeArticlePosKey) return;
  const rawY = typeof scrollYOverride === 'number' && Number.isFinite(scrollYOverride)
    ? scrollYOverride
    : window.scrollY;
  if (typeof rawY !== 'number' || !Number.isFinite(rawY)) return;
  const y = Math.max(0, Math.min(Math.round(rawY), MAX_SAVED_SCROLL_Y));
  if (y >= MIN_RESUME_SCROLL_Y) {
    state.readingPositions.set(target.key, {
      scope: target.scope,
      issueId: target.issueId,
      revision: target.revision,
      status: target.status,
      articleId: target.articleId,
      scrollY: y,
      updatedAt: new Date().toISOString(),
    });
    persistReadingPositions();
  } else if (state.hasUserScrolledArticle && state.readingPositions.has(target.key)) {
    state.readingPositions.delete(target.key);
    persistReadingPositions();
  }
}

function flushPendingArticleScroll({ useLastObserved = false } = {}) {
  if (state.suppressArticleScrollCapture || state.articleRestoreTimer !== null) return;
  if (!state.hasUserScrolledArticle) return;
  const target = resolveActiveScrollTarget();
  if (!target || !state.activeArticlePosKey || target.key !== state.activeArticlePosKey) return;
  const hadPendingTimer = state.articleScrollTimer !== null;
  if (hadPendingTimer) {
    clearTimeout(state.articleScrollTimer);
    state.articleScrollTimer = null;
  }
  if (useLastObserved) {
    // On hashchange/native back, browser history restoration may already have
    // mutated window.scrollY to the destination page's scroll offset.
    if (!hadPendingTimer) return;
    if (typeof state.lastObservedArticleScrollY !== 'number' || !Number.isFinite(state.lastObservedArticleScrollY)) {
      return;
    }
    captureCurrentArticleScroll({ scrollYOverride: state.lastObservedArticleScrollY });
    return;
  }
  captureCurrentArticleScroll();
}

function scheduleCaptureArticleScroll() {
  if (state.suppressArticleScrollCapture || state.articleRestoreTimer !== null) return;
  const target = resolveActiveScrollTarget();
  if (!target) return;
  state.hasUserScrolledArticle = true;
  if (typeof window.scrollY === 'number' && Number.isFinite(window.scrollY)) {
    state.lastObservedArticleScrollY = window.scrollY;
  }
  if (state.articleScrollTimer !== null) clearTimeout(state.articleScrollTimer);
  state.articleScrollTimer = setTimeout(() => {
    state.articleScrollTimer = null;
    captureCurrentArticleScroll();
  }, 150);
}

function applyArticleScrollRestore(issue, issuePath, articleId, { forceTop = false } = {}) {
  clearArticleScrollTimers();
  const isCurrent = articleScope(issuePath) === 'current';
  const articleExists = Boolean(issue && Array.isArray(issue.articles) && issue.articles.some((a) => a.id === articleId));
  const key = isCurrent && articleExists ? articlePositionKey(issue, issuePath, articleId) : '';
  state.activeArticlePosKey = key;
  state.hasUserScrolledArticle = false;
  state.lastObservedArticleScrollY = null;

  const saved = !forceTop && key ? state.readingPositions.get(key) : null;
  const rawTarget = saved && Number.isFinite(saved.scrollY) ? saved.scrollY : 0;

  state.suppressArticleScrollCapture = true;
  const applyScroll = () => {
    const target = clampScrollY(rawTarget);
    if (typeof window.scrollTo === 'function') {
      try {
        window.scrollTo({ top: target, behavior: 'auto' });
      } catch {
        window.scrollTo(0, target);
      }
    }
    updateScrollChrome({ afterRestore: true });
  };

  if (rawTarget === 0) {
    applyScroll();
  }

  requestAnimationFrame(() => {
    if (state.route.view !== 'article' || state.route.articleId !== articleId) {
      state.suppressArticleScrollCapture = false;
      return;
    }
    applyScroll();
    // Allow one settle pass if images/layout expand after initial render.
    if (rawTarget > 0) {
      state.articleRestoreTimer = setTimeout(() => {
        state.articleRestoreTimer = null;
        if (state.route.view === 'article' && state.route.articleId === articleId && !state.hasUserScrolledArticle) {
          applyScroll();
        }
        state.suppressArticleScrollCapture = false;
      }, 120);
    } else {
      state.suppressArticleScrollCapture = false;
    }
  });
}

/* ── Theme & Chrome ── */

function isEffectiveDark() {
  if (state.prefs.theme === 'dark') return true;
  if (state.prefs.theme === 'light') return false;
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function applyPrefs() {
  const root = document.documentElement;
  if (state.prefs.theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', state.prefs.theme);

  if (state.prefs.fontSize === 'normal') root.removeAttribute('data-font-size');
  else root.setAttribute('data-font-size', state.prefs.fontSize);

  if (state.prefs.listDensity === 'compact') root.setAttribute('data-density', 'compact');
  else root.removeAttribute('data-density');

  const darkNow = isEffectiveDark();
  syncThemeColorMeta(darkNow);
  replaceChildren(dom.themeToggle, makeThemeIcon(darkNow));
  dom.themeToggle.setAttribute('aria-pressed', String(darkNow));
  dom.themeToggle.setAttribute('aria-label', darkNow ? '切换为浅色模式' : '切换为深色模式');
}

function syncThemeColorMeta(darkNow) {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  const color = darkNow ? '#000000' : '#F2F2F7';
  const mode = state.prefs.theme;
  for (const meta of metas) {
    const media = meta.getAttribute('media') || '';
    if (mode === 'system') {
      if (media.includes('dark')) meta.setAttribute('content', '#000000');
      else if (media.includes('light')) meta.setAttribute('content', '#F2F2F7');
      else meta.setAttribute('content', color);
    } else {
      meta.setAttribute('content', color);
    }
  }
  const schemeMeta = typeof document.querySelector === 'function' ? document.querySelector('meta[name="color-scheme"]') : null;
  if (schemeMeta) {
    schemeMeta.setAttribute('content', mode === 'system' ? 'light dark' : mode);
  }
}

function ensureReadingProgressBar() {
  if (!dom.topbar || typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  let track = document.getElementById('reading-progress-track');
  let bar = document.getElementById('reading-progress-bar');
  if (!track) {
    track = document.createElement('div');
    track.id = 'reading-progress-track';
    track.className = 'reading-progress-track';
    track.setAttribute('aria-hidden', 'true');
    track.hidden = true;
    bar = document.createElement('span');
    bar.id = 'reading-progress-bar';
    bar.className = 'reading-progress-bar';
    track.appendChild(bar);
    dom.topbar.appendChild(track);
  }
  return { track, bar };
}

function updateSavedBadge() {
  const count = state.savedItems.length;
  dom.savedBadge.hidden = count === 0;
  dom.savedBadge.textContent = String(count);
}

function updateOfflineBanner() {
  dom.offlinePill.hidden = navigator.onLine !== false;
}

let lastReadingProgressKey = null;
let pendingReadingProgressReset = false;

function getCurrentReadingProgressKey() {
  if (!state.route) return null;
  if (state.route.view === 'article') {
    return `article:${state.route.issueId || state.activeIssue?.id || ''}:${state.route.articleId || ''}`;
  }
  if (state.route.view === 'deep') {
    return `deep:${state.route.deepDate || ''}:${state.route.deepRevision || ''}:${state.route.articleId || ''}`;
  }
  return null;
}

function resetReadingProgressBar(progress) {
  if (!progress || !progress.track || !progress.bar) return;
  if (progress.bar.style) progress.bar.style.transform = 'scaleX(0)';
  if (typeof progress.track.setAttribute === 'function') {
    progress.track.setAttribute('data-progress', '0');
  }
}

function updateScrollChrome(options = {}) {
  const y = isInnerTabScrollerActive() ? getActiveTabScrollY() : (window.scrollY || 0);
  dom.topbar.classList.toggle('is-scrolled', y > 20);
  const progress = ensureReadingProgressBar();
  if (!progress || !progress.track || !progress.bar) return;
  const key = getCurrentReadingProgressKey();
  if (!key) {
    progress.track.hidden = true;
    resetReadingProgressBar(progress);
    lastReadingProgressKey = null;
    pendingReadingProgressReset = false;
    return;
  }
  progress.track.hidden = false;
  if (key !== lastReadingProgressKey) {
    lastReadingProgressKey = key;
    pendingReadingProgressReset = !options.afterRestore;
    resetReadingProgressBar(progress);
    if (!options.afterRestore) return;
  }
  if (options.afterRestore || options.fromUserScroll) {
    pendingReadingProgressReset = false;
  }
  if (pendingReadingProgressReset) {
    resetReadingProgressBar(progress);
    return;
  }
  const docEl = document.documentElement;
  const scrollHeight = docEl ? (docEl.scrollHeight || 0) : 0;
  const maxScroll = Math.max(0, scrollHeight - (window.innerHeight || 0));
  const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, (window.scrollY || 0) / maxScroll)) : 0;
  if (progress.bar.style) progress.bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
  if (typeof progress.track.setAttribute === 'function') {
    progress.track.setAttribute('data-progress', String(Math.round(ratio * 100)));
  }
}

/* ── Strict Data Route Validation & Fetching ── */

function isAllowedDataPath(path) {
  if (typeof path !== 'string') return false;
  if (path === CURRENT_DATA_PATH || path === ARCHIVES_DATA_PATH) return true;
  return ARCHIVE_ISSUE_RE.test(path);
}

async function fetchDataResponseStrict(path) {
  if (!isAllowedDataPath(path)) {
    throw new Error('不允许的数据路径');
  }
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error(`数据请求失败（HTTP ${res.status}）`);
  }
  return res;
}

async function fetchJsonStrict(path) {
  return (await fetchDataResponseStrict(path)).json();
}

// Build verifies independent receipt and exact bytes; this optional reader gate
// defensively rejects malformed sidecar data, not an authentication mechanism.
function validateBackground(data, currentIssue) {
  const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v,k));
  const validId = (v) => typeof v === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(v);
  const text = (v) => typeof v === 'string' && /\S/.test(v);
  const fullTime = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v.replace('Z','.000Z') && v.slice(0,4) !== '0000';
  const civil = (v) => {
    if (fullTime(v)) return true;
    if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v)) return false;
    const [y,m,d] = v.split('-').map(Number);
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    return y >= 1 && m >= 1 && m <= 12 && d >= 1 && d <= [31,leap?29:28,31,30,31,30,31,31,30,31,30,31][m-1];
  };
  const notAfter = (v, limit) => v.length === 10 ? v <= limit.slice(0,10) : v <= limit;
  const fail = () => { throw new Error('背景阅读数据无效'); };
  if (!currentIssue || !['published','draft'].includes(currentIssue.status) || !civil(currentIssue.date) || currentIssue.date.length !== 10 ||
      !exact(data,['schemaVersion','kind','revision','reviewedAt','items']) ||
      data.schemaVersion !== 1 || data.kind !== 'background' ||
      !Number.isSafeInteger(data.revision) || data.revision < 1 || !fullTime(data.reviewedAt) ||
      !Array.isArray(data.items) || data.items.length < 1 || data.items.length > 12) fail();
  const currentIds = new Set(currentIssue.articles.map((a) => a.id));
  const map = new Map();
  for (const item of data.items) {
    const a = item?.article;
    const originalDay = civil(item?.originalEventAt) ? (item.originalEventAt.length === 10 ? item.originalEventAt :
      new Date(Date.parse(item.originalEventAt)+8*3600000).toISOString().slice(0,10)) : '';
    if (!exact(item,['kind','originalEventAt','article']) || !['historical','evergreen'].includes(item.kind) ||
        !civil(item.originalEventAt) || (item.kind === 'historical' && (!civil(originalDay) || originalDay.length !== 10 || originalDay >= currentIssue.date)) ||
        !exact(a,['id','category','title','summary','eventAt','publishedAt','region','significance','sections','claims','sources','media','readingMinutes','verificationStatus']) ||
        !validId(a.id) || !BACKGROUND_ID_RE.test(a.id) || map.has(a.id) || currentIds.has(a.id) ||
        !CATEGORIES.some((c) => c.key === a.category) || a.eventAt !== item.originalEventAt ||
        !fullTime(a.publishedAt) || a.publishedAt > data.reviewedAt || !notAfter(a.eventAt,a.publishedAt) ||
        !['title','summary','region','significance'].every((k) => text(a[k])) ||
        a.verificationStatus !== 'verified' || !Number.isSafeInteger(a.readingMinutes) || a.readingMinutes < 1 ||
        !exact(a.media,['kind']) || a.media.kind !== 'none' ||
        !Array.isArray(a.sections) || !a.sections.length ||
        !a.sections.every((x) => exact(x,['heading','text']) && text(x.heading) && text(x.text)) ||
        !Array.isArray(a.sources) || !a.sources.length || !Array.isArray(a.claims) || !a.claims.length) fail();
    const ids = new Set(), urls = new Set(), claimIds = new Set();
    for (const source of a.sources) {
      if (!exact(source,['id','canonicalUrl','publisher','title','publishedAt','retrievedAt','type','evidenceExcerpt','sourceStatus']) ||
          !validId(source.id) || ids.has(source.id) || !isValidHttpsUrl(source.canonicalUrl) ||
          !['publisher','title','evidenceExcerpt'].every((k) => text(source[k])) ||
          !['primary','secondary'].includes(source.type) || source.sourceStatus !== 'checked' ||
          !civil(source.publishedAt) || !fullTime(source.retrievedAt) || source.retrievedAt > a.publishedAt ||
          !notAfter(source.publishedAt,source.retrievedAt)) fail();
      const u = new URL(source.canonicalUrl), labels = u.hostname.split('.'), tld = labels.at(-1);
      u.hash = '';
      if (u.hostname.length > 253 || labels.length < 2 ||
          !labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) ||
          !/^[a-z]{2,}$/.test(tld) || ['local','localhost','test','example','invalid'].includes(tld) ||
          /(^|\.)example\.(com|net|org)$/.test(u.hostname) || urls.has(u.href)) fail();
      ids.add(source.id); urls.add(u.href);
    }
    for (const claim of a.claims) {
      if (!exact(claim,['id','text','sourceIds','kind','verification']) || !validId(claim.id) ||
          claimIds.has(claim.id) || !text(claim.text) || !['fact','analysis','uncertain'].includes(claim.kind) ||
          claim.verification !== 'verified' || !Array.isArray(claim.sourceIds) || !claim.sourceIds.length ||
          new Set(claim.sourceIds).size !== claim.sourceIds.length || !claim.sourceIds.every((id) => ids.has(id))) fail();
      claimIds.add(claim.id);
    }
    map.set(a.id,item);
  }
  return map;
}

async function loadBackgroundIfNeeded() {
  if (!state.currentIssue) return;
  if (!['published','draft'].includes(state.currentIssue.status)) {
    state.backgroundItems = new Map();
    state.backgroundReviewedAt = '';
    state.backgroundState = 'unavailable';
    return;
  }
  if (state.backgroundState !== 'idle') return;
  state.backgroundState = 'loading';
  try {
    // Fixed same-origin file only. Never pass this path to loadIssueByPath.
    const res = await fetch(BACKGROUND_DATA_PATH,{credentials:'same-origin',redirect:'error'});
    if (!res.ok || Number(res.headers.get('content-length') || 0) > 1024*1024) throw new Error('Background unavailable');
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > 1024*1024) throw new Error('Background too large');
    const raw = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    state.backgroundItems = validateBackground(raw,state.currentIssue);
    state.backgroundReviewedAt = raw.reviewedAt;
    state.backgroundState = 'ready';
  } catch {
    state.backgroundItems = new Map();
    state.backgroundReviewedAt = '';
    state.backgroundState = 'unavailable';
  }
  if (state.route.view === 'background' || (state.route.view === 'tab' &&
      (state.route.tab === 'saved' || categoryForTab(state.route.tab)))) render(false);
}

async function verifyPrivateTrial(issue, rawBytes) {
  if (issue.status !== 'draft' || issue.schemaVersion !== 1 ||
      !Number.isInteger(issue.revision) || issue.revision < 1 ||
      !globalThis.crypto?.subtle) return false;
  try {
    const res = await fetch(PREVIEW_META_PATH, { credentials: 'same-origin', redirect: 'error' });
    if (!res.ok) return false;
    const meta = await res.json();
    if (!meta || typeof meta !== 'object' || Array.isArray(meta) ||
        meta.schemaVersion !== 1 || meta.issueId !== issue.id || meta.revision !== issue.revision ||
        meta.status !== 'reviewed-trial-not-published' || meta.label !== PRIVATE_TRIAL_LABEL ||
        typeof meta.checksum !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(meta.checksum)) return false;
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', rawBytes));
    const checksum = 'sha256:' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return checksum === meta.checksum;
  } catch {
    // Optional metadata is never an obstacle to reading a truthful draft.
    return false;
  }
}

function issueDisplayStatus(issue) {
  if (issue.status === 'draft' && verifiedPrivateTrials.has(issue)) return 'private-trial';
  return ['draft', 'synthetic', 'published'].includes(issue.status) ? issue.status : '';
}

function hasVerifiedTrialForEntry(issueId, revision, path) {
  const cached = state.issueCache.get(issueId);
  return !!cached && cached.path === path && cached.issue.id === issueId &&
    cached.issue.revision === revision && issueDisplayStatus(cached.issue) === 'private-trial';
}

function validateIssue(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.articles)) {
    throw new Error('刊期数据格式无效');
  }
  const articles = data.articles.filter(
    (a) => a && typeof a === 'object' && typeof a.id === 'string' && typeof a.title === 'string'
  );
  const issue = {
    schemaVersion: data.schemaVersion ?? 1,
    id: typeof data.id === 'string' ? data.id : 'unknown-issue',
    date: typeof data.date === 'string' ? data.date : '',
    revision: data.revision ?? 1,
    publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : '',
    status: typeof data.status === 'string' ? data.status : 'synthetic',
    coverage: data.coverage && typeof data.coverage === 'object' ? data.coverage : {},
    readingMinutes: typeof data.readingMinutes === 'number' ? data.readingMinutes : null,
    articles,
  };
  // Preserve optional cognition/observations verbatim for reading-core.mjs (fail-closed).
  if (
    data.cognition &&
    typeof data.cognition === 'object' &&
    !Array.isArray(data.cognition) &&
    typeof data.cognition.articleId === 'string' &&
    typeof data.cognition.question === 'string' &&
    typeof data.cognition.claimId === 'string'
  ) {
    issue.cognition = {
      articleId: data.cognition.articleId,
      question: data.cognition.question,
      claimId: data.cognition.claimId,
    };
  }
  if (Array.isArray(data.observations)) {
    const validObs = data.observations.filter(
      (o) =>
        o &&
        typeof o === 'object' &&
        !Array.isArray(o) &&
        typeof o.articleId === 'string' &&
        typeof o.factId === 'string' &&
        typeof o.watchId === 'string'
    );
    if (validObs.length === data.observations.length && validObs.length > 0) {
      issue.observations = validObs.map((o) => ({
        articleId: o.articleId,
        factId: o.factId,
        watchId: o.watchId,
      }));
    }
  }
  return issue;
}

function validateArchives(data) {
  if (!Array.isArray(data)) {
    throw new Error('归档索引格式无效');
  }
  return data.filter(
    (entry) =>
      entry &&
      typeof entry === 'object' &&
      typeof entry.date === 'string' &&
      typeof entry.path === 'string' &&
      ARCHIVE_ISSUE_RE.test(entry.path)
  );
}

/* ── Formatters & State Helpers ── */

function formatDateLabel(dateStr) {
  if (!dateStr) return '日期未标';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (m) return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
  return dateStr;
}

function formatDateTimeShort(iso) {
  if (typeof iso !== 'string') return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const day = new Date(iso);
    return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === iso
      ? `${iso}（时刻未知）` : '';
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.000)?Z$/.test(iso)) return '';
  const time = new Date(iso);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== (iso.endsWith('.000Z') ? iso : iso.replace(/Z$/, '.000Z'))) return '';
  return `${iso.slice(0, 19).replace('T', ' ')} UTC`;
}

function formatLabeledTime(label, iso) {
  const display = formatDateTimeShort(iso);
  return display ? `${label} ${display}` : `${label}时间未知`;
}

function formatReadingTime(mins) {
  if (!state.prefs.showReadingTime) return '';
  if (typeof mins !== 'number' || !Number.isFinite(mins) || mins <= 0) return '';
  return `约 ${mins} 分钟`;
}

function formatRegionLabel(region) {
  if (typeof region !== 'string') return '';
  const trimmed = region.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'global') return '全球';
  return trimmed;
}

function formatRevisionLabel(revision) {
  const n = typeof revision === 'number' ? revision : Number(revision);
  if (Number.isInteger(n) && n >= 1) return `第 ${n} 版`;
  return '';
}

function formatIssuedAtBeijing(iso) {
  if (typeof iso !== 'string') return '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.000)?Z$/.test(iso)) return '';
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return '';
  const normalized = iso.endsWith('.000Z') ? iso : iso.replace(/Z$/, '.000Z');
  if (dt.toISOString() !== normalized) return '';
  const bj = new Date(dt.getTime() + 8 * 60 * 60 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  const hh = String(bj.getUTCHours()).padStart(2, '0');
  const mm = String(bj.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}（北京时间）`;
}

function formatShortReleaseId(releaseId) {
  if (typeof releaseId === 'string' && RELEASE_ID_HEX_RE.test(releaseId)) {
    return releaseId.slice(0, 12);
  }
  return '';
}

function categoryLabel(cat) {
  return CATEGORY_MAP.get(cat) || '未分类';
}

function clearAnnouncement() {
  if (dom.announcer) dom.announcer.textContent = '';
}

function claimKindLabel(kind) {
  if (kind === 'fact') return '已发生事实';
  if (kind === 'analysis') return '编辑分析';
  if (kind === 'estimate') return '已报道估算';
  if (kind === 'uncertain') return '尚不确定';
  return kind || '';
}

function verificationLabel(status) {
  if (status === 'verified') return '已核验';
  if (status === 'pending') return '待核验';
  if (status === 'unverified') return '未核验';
  if (status === 'disputed') return '存在争议';
  if (status === 'synthetic') return '模拟样刊';
  return status || '';
}

function sourceTypeLabel(type) {
  if (type === 'primary') return '一手来源';
  if (type === 'secondary') return '二手来源';
  if (type === 'official') return '官方来源';
  if (type === 'media') return '媒体报道';
  if (type === 'academic') return '研究文献';
  if (type === 'synthetic') return '模拟来源';
  return type || '';
}

function isSameIssueAsCurrent(issue) {
  return Boolean(
    issue &&
    state.currentIssue &&
    issue.id === state.currentIssue.id &&
    issue.date === state.currentIssue.date &&
    issue.revision === state.currentIssue.revision
  );
}

function sourceStatusLabel(status) {
  if (status === 'checked') return '已核查';
  if (status === 'pending') return '待核查';
  if (status === 'unchecked') return '未核查';
  if (status === 'synthetic') return '模拟来源';
  return status || '';
}

function readKey(issue, articleId) {
  return `${issue ? issue.id : 'issue'}:${articleId}`;
}

function isRead(issue, articleId) {
  return state.readIds.has(readKey(issue, articleId));
}

function toggleRead(issue, article) {
  const key = readKey(issue, article.id);
  const next = !state.readIds.has(key);
  if (next) state.readIds.add(key);
  else state.readIds.delete(key);
  persistReadSet();
  announce(next ? `已标为已读：${article.title}` : `已取消已读：${article.title}`);
}

function isSaved(issueId, articleId) {
  return state.savedItems.some((x) => x.kind !== 'background' && x.issueId === issueId && x.articleId === articleId);
}

function toggleSaved(issue, article, issuePath) {
  const idx = state.savedItems.findIndex(
    (x) => x.kind !== 'background' && x.issueId === issue.id && x.articleId === article.id
  );
  if (idx >= 0) {
    state.savedItems.splice(idx, 1);
    announce(`已取消收藏：${article.title}`);
  } else {
    state.savedItems.unshift({
      issueId: issue.id,
      issueDate: issue.date,
      issueRevision: issue.revision,
      issueStatus: ['draft', 'synthetic', 'published'].includes(issue.status) ? issue.status : null,
      issuePath: isAllowedDataPath(issuePath) ? issuePath : CURRENT_DATA_PATH,
      articleId: article.id,
      category: article.category || 'world',
      title: article.title,
      readingMinutes: typeof article.readingMinutes === 'number' ? article.readingMinutes : null,
      savedAt: new Date().toISOString(),
    });
    announce(`已收藏：${article.title}`);
  }
  persistSavedList();
}

function backgroundKey(id) {
  return `background:${id}`;
}

function isBackgroundSaved(id) {
  return state.savedItems.some((x) => x.kind === 'background' && x.key === backgroundKey(id));
}

function toggleBackgroundRead(item) {
  const key = backgroundKey(item.article.id);
  const next = !state.readIds.has(key);
  if (next) state.readIds.add(key);
  else state.readIds.delete(key);
  persistReadSet();
  announce(next ? `已标为已读：${item.article.title}` : `已取消已读：${item.article.title}`);
}

function toggleBackgroundSaved(item) {
  const article = item.article;
  const key = backgroundKey(article.id);
  if (isBackgroundSaved(article.id)) {
    state.savedItems = state.savedItems.filter((x) => !(x.kind === 'background' && x.key === key));
    announce(`已取消收藏：${article.title}`);
  } else {
    state.savedItems.unshift({kind:'background', key, articleId:article.id,
      title:article.title, category:article.category, originalEventAt:item.originalEventAt,
      readingMinutes:article.readingMinutes, savedAt:new Date().toISOString()});
    announce(`已收藏：${article.title}`);
  }
  persistSavedList();
}

function safeExternalUrlOrNull(source, issueStatus) {
  if (issueStatus === 'synthetic') return null;
  if (!source || typeof source !== 'object') return null;
  if (source.sourceStatus === 'synthetic') return null;
  if (typeof source.canonicalUrl !== 'string' || !source.canonicalUrl.trim()) return null;
  try {
    const parsed = new URL(source.canonicalUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/* ── Vetted Local Media Map Validation (NO external hotlinks) ── */

function isValidHttpsUrl(raw) {
  if (typeof raw !== 'string' || !/^https:\/\/[^\s\\]+$/.test(raw) || /[\s\u0000-\u001f\u007f]/.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    const authority = raw.slice(8).split(/[/?#]/, 1)[0];
    // Reject credentials and explicit ports, including URL-normalized :443.
    return parsed.protocol === 'https:' && !!authority && !!parsed.hostname &&
      !parsed.username && !parsed.password && !parsed.port &&
      !authority.includes('@') && !authority.includes('%') &&
      !/^(?:\[[^\]]+\]|[^:]+):/.test(authority);
  } catch {
    return false;
  }
}

function isSafeLocalMediaPath(raw) {
  if (typeof raw !== 'string') return false;
  if (
    raw.includes('?') ||
    raw.includes('#') ||
    raw.includes('\\') ||
    raw.includes('%') ||
    raw.includes('..')
  ) {
    return false;
  }
  return MEDIA_LOCAL_PATH_RE.test(raw) && !/[\s\u0000-\u001f\u007f]/.test(raw);
}

function nonEmptyTrimmed(value) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : '';
}

function isEligibleArticleMedia(article) {
  if (!article || typeof article !== 'object') return null;
  const media = article.media;
  if (!media || typeof media !== 'object') return null;
  const kind = media.kind;
  if (kind !== 'licensed' && kind !== 'generated') return null;

  const url = media.url;
  const source = media.source;
  const alt = nonEmptyTrimmed(media.alt);
  const rights = nonEmptyTrimmed(media.rights);
  const credit = nonEmptyTrimmed(media.credit);
  const aiDisclosure = typeof media.aiDisclosure === 'string' ? media.aiDisclosure.trim() : '';

  if (!isValidHttpsUrl(url) || !isValidHttpsUrl(source)) return null;
  if (!alt || !rights || !credit) return null;
  if (typeof media.aiDisclosure !== 'string' || (kind === 'generated' && !aiDisclosure)) return null;

  return { kind, url, source, alt, rights, credit, aiDisclosure };
}

function issueHasEligibleMedia(issue) {
  if (!issue || !Array.isArray(issue.articles)) return false;
  return issue.articles.some((a) => isEligibleArticleMedia(a) !== null);
}

function mediaPairKey(issueId, articleId) {
  return `${issueId}\u0000${articleId}`;
}

function validateMediaMap(data) {
  if (!data || typeof data !== 'object' || data.schemaVersion !== 1 || !Array.isArray(data.items)) {
    return null;
  }
  const pairCounts = new Map();
  const validItems = [];

  for (const item of data.items) {
    if (!item || typeof item !== 'object') continue;
    const issueId = nonEmptyTrimmed(item.issueId);
    const articleId = nonEmptyTrimmed(item.articleId);
    // Count identifiable pairs before rejecting malformed entries. A malformed
    // duplicate makes the same pair ambiguous, even if the other entry is valid.
    if (!issueId || !articleId || /[\u0000-\u001f\u007f]/.test(issueId + articleId)) continue;
    const key = mediaPairKey(issueId, articleId);
    pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
    const sourceUrl = item.sourceUrl;
    const path = item.path;
    if (item.issueId !== issueId || item.articleId !== articleId ||
        !isValidHttpsUrl(sourceUrl) || !isSafeLocalMediaPath(path)) continue;
    validItems.push({ key, issueId, articleId, sourceUrl, path });
  }

  const map = new Map();
  for (const entry of validItems) {
    // Reject duplicate / ambiguous mappings for the same (issueId, articleId)
    if (pairCounts.get(entry.key) === 1) {
      map.set(entry.key, entry);
    }
  }
  return map;
}

function loadMediaMapIfNeeded(issue) {
  if (!issueHasEligibleMedia(issue)) return Promise.resolve(false);
  if (state.mediaMapState === 'ready') return Promise.resolve(true);
  if (state.mediaMapState === 'error') return Promise.resolve(false);
  if (state.mediaMapPromise) return state.mediaMapPromise;

  state.mediaMapState = 'loading';
  state.mediaMapPromise = fetch(MEDIA_MAP_PATH, { credentials: 'same-origin' })
    .then((res) => {
      if (!res.ok) throw new Error('media-map unavailable');
      return res.json();
    })
    .then((raw) => {
      const map = validateMediaMap(raw);
      if (!map) {
        state.mediaMapState = 'error';
        state.mediaMapByKey = new Map();
        return false;
      }
      state.mediaMapByKey = map;
      state.mediaMapState = 'ready';
      if (state.activeIssue && issueHasEligibleMedia(state.activeIssue)) {
        render(false);
      }
      return true;
    })
    .catch(() => {
      state.mediaMapState = 'error';
      state.mediaMapByKey = new Map();
      return false;
    })
    .finally(() => {
      state.mediaMapPromise = null;
    });

  return state.mediaMapPromise;
}

function articleMediaV1ToFigureModel(row, allowExternalLinks = false) {
  if (!row || !isSafeLocalMediaPath(row.path)) return null;
  return {
    path: row.path,
    kind: row.imageKind === 'ai' ? 'generated' : 'licensed',
    imageKind: row.imageKind,
    imageDate: row.imageDate,
    width: row.width,
    height: row.height,
    alt: row.alt,
    caption: row.caption,
    rights: row.license,
    license: row.license,
    credit: row.credit,
    changes: row.changes,
    source: row.source,
    aiDisclosure: row.imageKind === 'ai' ? row.caption : '',
    allowExternalLinks: allowExternalLinks === true,
  };
}

function resolveApprovedMedia(issue, article) {
  if (!issue || !article) return null;
  // v1.2 strict article-media-v1 index takes priority by exact 5-tuple identity.
  if (wm120State.mediaIndexState === 'ready' && typeof issue.date === 'string' && Number.isSafeInteger(issue.revision)) {
    const v1Row = resolveArticleMediaV1({
      scope: 'regular',
      date: issue.date,
      issueId: issue.id,
      revision: issue.revision,
      articleId: article.id,
    });
    if (v1Row) {
      return articleMediaV1ToFigureModel(v1Row, issue.status === 'draft' || issue.status === 'published');
    }
  }
  if (state.mediaMapState !== 'ready') return null;
  const meta = isEligibleArticleMedia(article);
  if (!meta) return null;
  const mapped = state.mediaMapByKey.get(mediaPairKey(issue.id, article.id));
  if (!mapped) return null;
  if (
    mapped.issueId !== issue.id ||
    mapped.articleId !== article.id ||
    mapped.sourceUrl !== article.media.url ||
    !isSafeLocalMediaPath(mapped.path)
  ) {
    return null;
  }
  return {
    path: mapped.path,
    kind: meta.kind,
    alt: meta.alt,
    rights: meta.rights,
    credit: meta.credit,
    source: meta.source,
    aiDisclosure: meta.aiDisclosure,
    allowExternalLinks: issue.status === 'draft' || issue.status === 'published',
  };
}

function extractSourceHost(urlStr) {
  try {
    return new URL(urlStr).hostname;
  } catch {
    return '';
  }
}

/* ── WM120-04: Motion Primitives, article-media-v1, M28 Stage & M30 Reveal ── */

const MOTION_OFF_STORAGE_KEY = 'wm.v12.motion.off';
const M30_SEEN_STORAGE_KEY = 'wm.v12.seenIssue.v1';
const ARTICLE_MEDIA_INDEX_PATH = './data/article-media-v1.json';
const ARTICLE_MEDIA_MAX_BYTES = 2097152;
const ARTICLE_MEDIA_TYPES = Object.freeze({
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'image/avif': ['avif'],
});
const MOTION_EASE_IOS = 'cubic-bezier(0.22, 1, 0.36, 1)';
const MOTION_DUR = Object.freeze({
  press: 95,
  release: 115,
  viewEnter: 200,
  disclose: 180,
  statePop: 140,
  toast: 170,
  reveal: 210,
});

const wm120State = {
  activeViewAnim: null,
  activeIconAnim: null,
  activeRevealAnim: null,
  lastRouteKey: null,
  mediaIndexState: 'idle', // idle | loading | ready | absent | failed
  mediaRows: [],
  mediaMapByKey: new Map(),
  m30Suppressed: false,
  m30RevealedDate: null,
  stageOpen: false,
  stageTrigger: null,
  stagePrevOverflow: '',
  stageScale: 1,
  stagePanX: 0,
  stagePanY: 0,
  stageClean: false,
  stagePointers: new Map(),
  stageDragStart: null,
  stagePinchStart: null,
  stageKeyHandler: null,
  stageCancelHandler: null,
  stageInertNodes: [],
};

function isUserMotionOff() {
  try {
    return typeof window !== 'undefined' && window.localStorage
      && window.localStorage.getItem(MOTION_OFF_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function setUserMotionOff(off) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (off) window.localStorage.setItem(MOTION_OFF_STORAGE_KEY, '1');
      else window.localStorage.removeItem(MOTION_OFF_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors; system reduce preference still applies.
  }
  if (typeof document !== 'undefined' && document.documentElement) {
    if (off) document.documentElement.setAttribute('data-motion', 'off');
    else document.documentElement.removeAttribute('data-motion');
  }
  if (off) cancelActiveMotion();
}

function isMotionDisabled() {
  if (isUserMotionOff()) return true;
  try {
    return Boolean(
      typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

function cancelAnim(refName) {
  const anim = wm120State[refName];
  if (anim && typeof anim.cancel === 'function') {
    try { anim.cancel(); } catch {}
  }
  wm120State[refName] = null;
}

function cancelActiveMotion() {
  cancelAnim('activeViewAnim');
  cancelAnim('activeIconAnim');
  cancelAnim('activeRevealAnim');
}

function motionRouteKey(route) {
  if (!route) return '';
  if (route.view === 'article') return `article:${route.issueId || ''}:${route.articleId || ''}`;
  if (route.view === 'deep') return `deep:${route.deepDate || ''}:${route.articleId || ''}`;
  if (route.view === 'book') return `book:${route.bookDate || ''}:${route.bookId || ''}`;
  if (route.view === 'background') return `bg:${route.articleId || ''}`;
  return `tab:${route.tab || ''}`;
}

function playViewEnterMotion(elNode, route) {
  cancelAnim('activeViewAnim');
  if (!elNode || isMotionDisabled()) return;
  const key = motionRouteKey(route);
  if (!key || key === wm120State.lastRouteKey) return;
  wm120State.lastRouteKey = key;
  if (typeof elNode.animate !== 'function') return;
  const isDetail = route && (route.view === 'article' || route.view === 'deep' || route.view === 'book' || route.view === 'background');
  const frames = isDetail
    ? [{ opacity: 0.92, transform: 'translateY(6px)' }, { opacity: 1, transform: 'translateY(0)' }]
    : [{ opacity: 0.92 }, { opacity: 1 }];
  try {
    wm120State.activeViewAnim = elNode.animate(frames, {
      duration: MOTION_DUR.viewEnter,
      easing: MOTION_EASE_IOS,
      fill: 'none',
    });
  } catch {
    wm120State.activeViewAnim = null;
  }
}

function playStatePopMotion(elNode) {
  if (!elNode || isMotionDisabled() || typeof elNode.animate !== 'function') return;
  cancelAnim('activeIconAnim');
  try {
    wm120State.activeIconAnim = elNode.animate(
      [{ transform: 'scale(0.97)' }, { transform: 'scale(1)' }],
      { duration: MOTION_DUR.statePop, easing: MOTION_EASE_IOS, fill: 'none' }
    );
  } catch {
    wm120State.activeIconAnim = null;
  }
}

function isSafeArticleMediaLink(x) {
  if (typeof x !== 'string' || x.length > 2048 || !/^https:\/\/[a-z0-9.-]+\//.test(x)
    || /[\s\\<>#]|%(?:25|2e|2f|5c|0[ad])/i.test(x)) return false;
  try {
    const u = new URL(x);
    return u.href === x && /\.[a-z]{2,}$/.test(u.hostname)
      && !/\.(test|example|invalid|local|localhost|internal|home|lan)$/.test(u.hostname);
  } catch {
    return false;
  }
}

function isValidMediaLabel(x) {
  return typeof x === 'string' && x.length > 0 && x.length <= 600 && x === x.trim()
    && !/[\p{Cc}\p{Cf}<>\\]|:\/\//u.test(x);
}

function isValidMediaDigest(x) {
  return typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
}

function isValidMediaDay(x) {
  return typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x)
    && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
}

function articleMediaKey(r) {
  return JSON.stringify([r.scope, r.date, r.issueId, r.revision, r.articleId]);
}

function parseArticleMediaV1(raw, privatePreview = false) {
  if (typeof raw !== 'string' || raw.length > ARTICLE_MEDIA_MAX_BYTES) throw Error('Article media: index size');
  if (typeof TextEncoder === 'function' && new TextEncoder().encode(raw).length > ARTICLE_MEDIA_MAX_BYTES) {
    throw Error('Article media: index size');
  }
  const index = JSON.parse(raw);
  if (!index || typeof index !== 'object' || Array.isArray(index)) throw Error('Article media: index');
  const topKeys = Object.keys(index);
  if (topKeys.length !== 2 || !Object.hasOwn(index, 'schemaVersion') || !Object.hasOwn(index, 'items')) {
    throw Error('Article media: fields');
  }
  if (index.schemaVersion !== 1 || !Array.isArray(index.items) || index.items.length === 0) {
    throw Error('Article media: index');
  }
  if (raw !== JSON.stringify(index) + '\n') throw Error('Article media: index encoding');
  const reqFields = 'scope date issueId revision articleId bodySha256 path sha256 byteSize width height mime role imageKind imageDate caption alt credit source license changes'.split(' ');
  const seen = new Set();
  const paths = new Map();
  for (const r of index.items) {
    if (!r || typeof r !== 'object' || Array.isArray(r)
      || Object.keys(r).length !== reqFields.length || !reqFields.every((k) => Object.hasOwn(r, k))) {
      throw Error('Article media: fields');
    }
    if (!['regular', 'deep', 'background'].includes(r.scope) || !isValidMediaDay(r.date)
      || r.issueId !== (r.scope === 'regular' ? r.date : null)
      || !Number.isSafeInteger(r.revision) || r.revision < 1
      || typeof r.articleId !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(r.articleId)
      || !isValidMediaDigest(r.bodySha256)) {
      throw Error('Article media: identity');
    }
    const key = articleMediaKey(r);
    if (seen.has(key)) throw Error('Article media: duplicate identity');
    seen.add(key);
    if (!isValidMediaDigest(r.sha256) || typeof r.mime !== 'string'
      || !Object.hasOwn(ARTICLE_MEDIA_TYPES, r.mime)
      || !ARTICLE_MEDIA_TYPES[r.mime].some((ext) => r.path === `./media/${r.sha256}.${ext}`)) {
      throw Error('Article media: path or MIME');
    }
    if (paths.has(r.sha256) && paths.get(r.sha256) !== r.path) throw Error('Article media: image alias');
    paths.set(r.sha256, r.path);
    if (!['cover', 'thumb'].includes(r.role) || !Number.isSafeInteger(r.byteSize) || r.byteSize <= 0
      || r.byteSize > (r.role === 'thumb' ? 100000 : 120 * 1024)
      || ![r.width, r.height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 1600)) {
      throw Error('Article media: dimensions or size');
    }
    if (![r.alt, r.caption, r.credit, r.changes].every(isValidMediaLabel)
      || !['photo', 'historical', 'original', 'ai'].includes(r.imageKind)) {
      throw Error('Article media: labels');
    }
    if (r.imageDate !== null && (!isValidMediaDay(r.imageDate) || r.imageDate > r.date)) {
      throw Error('Article media: image date');
    }
    if (r.imageKind === 'historical' && (!r.imageDate || !r.caption.includes(r.imageDate))) {
      throw Error('Article media: historical date');
    }
    if (r.imageKind === 'ai' && !r.caption.startsWith('AI示意·非实拍')) {
      throw Error('Article media: AI disclosure');
    }
    if (r.imageKind === 'original' && !r.caption.startsWith('原创说明图')) {
      throw Error('Article media: original disclosure');
    }
    if (!((['original', 'ai'].includes(r.imageKind) && r.source === 'local-original') || isSafeArticleMediaLink(r.source))) {
      throw Error('Article media: source');
    }
    if (!['CC0-1.0', 'CC-BY-4.0'].includes(r.license) && !(privatePreview === true && r.license === 'LicenseRef-PrivatePreview')) {
      throw Error('Article media: license');
    }
    Object.freeze(r);
  }
  return Object.freeze(index.items);
}

function resolveArticleMediaV1(identity) {
  if (!identity || wm120State.mediaIndexState !== 'ready') return null;
  const row = wm120State.mediaMapByKey.get(articleMediaKey(identity));
  if (!row || identity.issueId !== row.issueId) return null;
  if (identity.bodySha256 !== undefined && identity.bodySha256 !== row.bodySha256) return null;
  return row;
}

function loadArticleMediaIndex({ privatePreview = false } = {}) {
  if (wm120State.mediaIndexState === 'loading' || wm120State.mediaIndexState === 'ready' || wm120State.mediaIndexState === 'absent') {
    return Promise.resolve(wm120State.mediaIndexState);
  }
  if (typeof fetch !== 'function') {
    wm120State.mediaIndexState = 'absent';
    return Promise.resolve('absent');
  }
  wm120State.mediaIndexState = 'loading';
  return fetch(ARTICLE_MEDIA_INDEX_PATH, { credentials: 'same-origin', redirect: 'error' })
    .then((res) => {
      if (res.status === 404) {
        wm120State.mediaIndexState = 'absent';
        return 'absent';
      }
      if (!res.ok) throw Error('HTTP ' + res.status);
      return res.text();
    })
    .then((raw) => {
      if (raw === 'absent') return 'absent';
      const rows = parseArticleMediaV1(raw, privatePreview);
      wm120State.mediaRows = rows;
      wm120State.mediaMapByKey = new Map(rows.map((r) => [articleMediaKey(r), r]));
      wm120State.mediaIndexState = 'ready';
      if (state && (state.activeIssue || state.route?.view === 'deep') && dom && dom.main) {
        render(false);
        if ((state.route?.view === 'article' || state.route?.view === 'deep') && typeof updateScrollChrome === 'function') {
          updateScrollChrome();
        }
      }
      return 'ready';
    })
    .catch(() => {
      wm120State.mediaRows = [];
      wm120State.mediaMapByKey = new Map();
      wm120State.mediaIndexState = 'failed';
      return 'failed';
    });
}

function imageKindBadgeText(row) {
  if (!row) return '授权素材';
  if (row.imageKind === 'historical') return row.imageDate ? `历史资料 · ${row.imageDate}` : '历史资料';
  if (row.imageKind === 'original') return '原创说明图';
  if (row.imageKind === 'ai') return 'AI示意 · 非实拍';
  if (row.imageKind === 'photo') return '实拍';
  return '授权素材';
}

/* ── M28: Fullscreen PWA In-Modal Image Stage (no new history route) ── */

function closeMediaStage() {
  if (!wm120State.stageOpen) return;
  wm120State.stageOpen = false;
  wm120State.stagePointers.clear();
  wm120State.stageDragStart = null;
  wm120State.stagePinchStart = null;
  if (wm120State.stageKeyHandler && typeof document !== 'undefined') {
    document.removeEventListener('keydown', wm120State.stageKeyHandler);
    wm120State.stageKeyHandler = null;
  }
  if (wm120State.stageCancelHandler && typeof window !== 'undefined') {
    window.removeEventListener('hashchange', wm120State.stageCancelHandler);
    window.removeEventListener('orientationchange', wm120State.stageCancelHandler);
    window.removeEventListener('resize', wm120State.stageCancelHandler);
    wm120State.stageCancelHandler = null;
  }
  const elStage = typeof document !== 'undefined' ? document.getElementById('wm-media-stage') : null;
  if (elStage && typeof elStage.remove === 'function') elStage.remove();
  if (Array.isArray(wm120State.stageInertNodes) && wm120State.stageInertNodes.length > 0) {
    for (const saved of wm120State.stageInertNodes) {
      if (!saved || !saved.node) continue;
      saved.node.inert = saved.inert;
      if (typeof saved.node.setAttribute === 'function' && typeof saved.node.removeAttribute === 'function') {
        if (saved.ariaHidden === null) saved.node.removeAttribute('aria-hidden');
        else saved.node.setAttribute('aria-hidden', saved.ariaHidden);
      }
    }
    wm120State.stageInertNodes = [];
  }
  if (typeof document !== 'undefined' && document.body && document.body.style) {
    document.body.style.overflow = wm120State.stagePrevOverflow;
  }
  const trigger = wm120State.stageTrigger;
  wm120State.stageTrigger = null;
  if (trigger && typeof trigger.focus === 'function') {
    try { trigger.focus({ preventScroll: true }); } catch { trigger.focus(); }
  }
}

function openMediaStage(media, triggerEl = null) {
  if (!media || !isSafeLocalMediaPath(media.path) || typeof document === 'undefined' || !document.createElement) return;
  if (wm120State.stageOpen) closeMediaStage();
  wm120State.stageOpen = true;
  wm120State.stageTrigger = triggerEl;
  wm120State.stageScale = 1;
  wm120State.stagePanX = 0;
  wm120State.stagePanY = 0;
  wm120State.stageClean = false;
  wm120State.stagePrevOverflow = (document.body && document.body.style) ? (document.body.style.overflow || '') : '';
  if (document.body && document.body.style) document.body.style.overflow = 'hidden';

  const stageImg = el('img', {
    className: 'wm-media-stage-img',
    src: media.path,
    alt: media.alt || '',
    draggable: 'false',
  });
  const canvas = el('div', { className: 'wm-media-stage-canvas' }, [stageImg]);
  const zoomLabel = el('span', { className: 'wm-media-stage-zoom-label', textContent: '1×' });
  const captionToggle = el('button', {
    type: 'button',
    className: 'wm-media-stage-btn',
    'aria-pressed': 'false',
    textContent: '隐藏图注',
  });
  const closeBtn = el('button', {
    type: 'button',
    className: 'wm-media-stage-btn wm-media-stage-close',
    'aria-label': '关闭图片查看器',
    textContent: '关闭',
    onClick: () => closeMediaStage(),
  });
  const captionMeta = el('div', { className: 'wm-media-stage-caption' }, [
    el('span', { className: 'media-kind-tag', textContent: imageKindBadgeText(media) }),
    media.caption ? el('p', { className: 'wm-media-stage-desc', textContent: media.caption }) : (media.alt ? el('p', { className: 'wm-media-stage-desc', textContent: media.alt }) : null),
    media.credit ? el('p', { className: 'wm-media-stage-credit', textContent: `署名：${media.credit} · 许可：${media.license || media.rights || '未标注'}` }) : null,
  ].filter(Boolean));

  const applyTransform = (animate = false) => {
    const s = Math.max(1, Math.min(3, wm120State.stageScale));
    wm120State.stageScale = s;
    const maxPan = s > 1 ? (s - 1) * 180 : 0;
    wm120State.stagePanX = s > 1 ? Math.max(-maxPan, Math.min(maxPan, wm120State.stagePanX)) : 0;
    wm120State.stagePanY = s > 1 ? Math.max(-maxPan, Math.min(maxPan, wm120State.stagePanY)) : wm120State.stagePanY;
    if (stageImg.style) {
      stageImg.style.transition = (animate && !isMotionDisabled()) ? `transform ${MOTION_DUR.release}ms ${MOTION_EASE_IOS}` : 'none';
      stageImg.style.transform = `translate3d(${wm120State.stagePanX}px, ${wm120State.stagePanY}px, 0) scale(${s})`;
    }
    zoomLabel.textContent = `${Number(s.toFixed(1))}×`;
  };

  const setClean = (clean) => {
    wm120State.stageClean = clean;
    captionMeta.hidden = clean;
    captionToggle.textContent = clean ? '显示图注' : '隐藏图注';
    captionToggle.setAttribute('aria-pressed', String(clean));
  };
  captionToggle.addEventListener('click', () => setClean(!wm120State.stageClean));

  const zoomOutBtn = el('button', {
    type: 'button',
    className: 'wm-media-stage-btn',
    'aria-label': '缩小图片',
    textContent: '−',
    onClick: () => {
      wm120State.stageScale = Math.max(1, wm120State.stageScale - 0.5);
      if (wm120State.stageScale === 1) { wm120State.stagePanX = 0; wm120State.stagePanY = 0; }
      applyTransform(true);
    },
  });
  const resetBtn = el('button', {
    type: 'button',
    className: 'wm-media-stage-btn',
    'aria-label': '还原图片比例',
    textContent: '1×',
    onClick: () => {
      wm120State.stageScale = 1;
      wm120State.stagePanX = 0;
      wm120State.stagePanY = 0;
      applyTransform(true);
    },
  });
  const zoomInBtn = el('button', {
    type: 'button',
    className: 'wm-media-stage-btn',
    'aria-label': '放大图片',
    textContent: '＋',
    onClick: () => {
      wm120State.stageScale = Math.min(3, wm120State.stageScale + 0.5);
      applyTransform(true);
    },
  });

  // Local pointer gestures strictly inside canvas; reserve >=20px edge band for system back.
  let moved = false;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  canvas.addEventListener('pointerdown', (e) => {
    const edgeGuard = 20;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 393;
    if (e.clientX < edgeGuard || e.clientX > vw - edgeGuard) return;
    moved = false;
    wm120State.stagePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (typeof canvas.setPointerCapture === 'function') {
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    }
    if (wm120State.stagePointers.size === 1) {
      wm120State.stageDragStart = { x: e.clientX, y: e.clientY, px: wm120State.stagePanX, py: wm120State.stagePanY };
    } else if (wm120State.stagePointers.size === 2) {
      const [p1, p2] = [...wm120State.stagePointers.values()];
      wm120State.stagePinchStart = { d: Math.max(10, dist(p1, p2)), scale: wm120State.stageScale };
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!wm120State.stagePointers.has(e.pointerId)) return;
    wm120State.stagePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (wm120State.stagePointers.size === 2 && wm120State.stagePinchStart) {
      moved = true;
      const [p1, p2] = [...wm120State.stagePointers.values()];
      wm120State.stageScale = Math.max(1, Math.min(3, wm120State.stagePinchStart.scale * (dist(p1, p2) / wm120State.stagePinchStart.d)));
      applyTransform(false);
    } else if (wm120State.stagePointers.size === 1 && wm120State.stageDragStart) {
      const dx = e.clientX - wm120State.stageDragStart.x;
      const dy = e.clientY - wm120State.stageDragStart.y;
      if (Math.hypot(dx, dy) > 8) moved = true;
      if (wm120State.stageScale > 1) {
        wm120State.stagePanX = wm120State.stageDragStart.px + dx;
        wm120State.stagePanY = wm120State.stageDragStart.py + dy;
        applyTransform(false);
      } else if (dy > 0 && Math.abs(dy) > Math.abs(dx)) {
        wm120State.stagePanY = dy;
        applyTransform(false);
      }
    }
  });
  const endPointer = (e, cancelled = false) => {
    if (!wm120State.stagePointers.has(e.pointerId)) return;
    wm120State.stagePointers.delete(e.pointerId);
    if (cancelled) {
      wm120State.stageDragStart = null;
      wm120State.stagePinchStart = null;
      if (wm120State.stageScale === 1) { wm120State.stagePanY = 0; applyTransform(false); }
      return;
    }
    if (wm120State.stagePointers.size < 2) wm120State.stagePinchStart = null;
    if (wm120State.stagePointers.size === 0 && wm120State.stageDragStart) {
      const dy = e.clientY - wm120State.stageDragStart.y;
      const dx = e.clientX - wm120State.stageDragStart.x;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 852;
      const threshold = Math.min(100, Math.round(vh * 0.15));
      if (wm120State.stageScale === 1 && dy >= threshold && Math.abs(dy) > Math.abs(dx) * 1.2) {
        closeMediaStage();
        return;
      }
      if (wm120State.stageScale === 1) {
        wm120State.stagePanY = 0;
        applyTransform(true);
      }
      if (!moved) setClean(!wm120State.stageClean);
      wm120State.stageDragStart = null;
    }
  };
  canvas.addEventListener('pointerup', (e) => endPointer(e, false));
  canvas.addEventListener('pointercancel', (e) => endPointer(e, true));
  canvas.addEventListener('lostpointercapture', (e) => endPointer(e, true));

  const toolbar = el('div', { className: 'wm-media-stage-bar' }, [
    el('div', { className: 'wm-media-stage-zoom-group' }, [zoomOutBtn, resetBtn, zoomInBtn, zoomLabel]),
    el('div', { className: 'wm-media-stage-right-group' }, [captionToggle, closeBtn]),
  ]);

  const dialog = el('div', {
    id: 'wm-media-stage',
    className: 'wm-media-stage',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': '图片查看器',
  }, [toolbar, canvas, captionMeta]);

  document.body.appendChild(dialog);
  wm120State.stageInertNodes = [];
  if (document.body && document.body.children) {
    for (const child of Array.from(document.body.children)) {
      if (!child || child === dialog) continue;
      const ariaHidden = typeof child.getAttribute === 'function' ? child.getAttribute('aria-hidden') : null;
      wm120State.stageInertNodes.push({ node: child, inert: Boolean(child.inert), ariaHidden });
      child.inert = true;
      if (typeof child.setAttribute === 'function') child.setAttribute('aria-hidden', 'true');
    }
  }
  if (!isMotionDisabled() && typeof dialog.animate === 'function') {
    try { dialog.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_DUR.viewEnter, easing: MOTION_EASE_IOS }); } catch {}
  }
  closeBtn.focus();

  wm120State.stageKeyHandler = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeMediaStage(); return; }
    if (e.key === 'Tab') {
      const focusables = [zoomOutBtn, resetBtn, zoomInBtn, captionToggle, closeBtn]
        .filter((node) => node && !node.disabled);
      if (focusables.length === 0) { e.preventDefault(); return; }
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const idx = focusables.indexOf(active);
      if (e.shiftKey) {
        if (idx <= 0) { e.preventDefault(); focusables[focusables.length - 1].focus(); }
      } else if (idx === -1 || idx === focusables.length - 1) {
        e.preventDefault();
        focusables[0].focus();
      }
    }
  };
  wm120State.stageCancelHandler = () => closeMediaStage();
  document.addEventListener('keydown', wm120State.stageKeyHandler);
  if (typeof window !== 'undefined') {
    window.addEventListener('hashchange', wm120State.stageCancelHandler);
    window.addEventListener('orientationchange', wm120State.stageCancelHandler);
    window.addEventListener('resize', wm120State.stageCancelHandler);
  }
}

/* ── M30: First-Open Current-Issue Subtle Reveal (180–240ms) ── */

function markM30IssueSeen(issue) {
  if (!issue) return 'ineligible';
  const today = beijingToday();
  if (issue.status !== 'published' || issue.date !== today || issue.id !== issue.date || !issue.publishedAt) {
    return 'ineligible';
  }
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'no-storage';
    const raw = window.localStorage.getItem(M30_SEEN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === issue.date) return 'already-seen';
    }
    window.localStorage.setItem(M30_SEEN_STORAGE_KEY, JSON.stringify({ date: issue.date, id: issue.id }));
    return 'wrote';
  } catch {
    return 'no-storage';
  }
}

function maybePlayM30Reveal(issue, targetEl) {
  if (!issue || !targetEl) return;
  const seenResult = markM30IssueSeen(issue);
  if (seenResult !== 'wrote') return;
  if (wm120State.m30RevealedDate === issue.date) return;
  wm120State.m30RevealedDate = issue.date;
  if (wm120State.m30Suppressed || isMotionDisabled()) return;
  if (typeof targetEl.animate === 'function') {
    cancelAnim('activeRevealAnim');
    try {
      wm120State.activeRevealAnim = targetEl.animate(
        [{ opacity: 0.85, transform: 'translateY(6px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: MOTION_DUR.reveal, easing: MOTION_EASE_IOS, fill: 'none' }
      );
    } catch {
      wm120State.activeRevealAnim = null;
    }
  }
}

const MEDIA_LICENSE_URLS = Object.freeze({
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
});

function buildMediaFigure(
  media,
  { variant = 'thumb', eager = false, showCaption = true, inButton = false } = {}
) {
  if (!media || !isSafeLocalMediaPath(media.path)) return null;
  const isGenerated = media.kind === 'generated' || media.imageKind === 'ai';
  const wrapTag = inButton ? 'span' : 'figure';
  const capTag = inButton ? 'span' : 'figcaption';
  const frameTag = inButton ? 'span' : 'div';
  const fig = el(wrapTag, {
    className: `editorial-media is-${variant}`,
  });

  const frame = el(frameTag, { className: 'editorial-media-frame' });
  const hasDims = Number.isInteger(media.width) && media.width > 0 && Number.isInteger(media.height) && media.height > 0;
  if (hasDims && frame.style) {
    frame.style.aspectRatio = `${media.width} / ${media.height}`;
  }
  const MAX_MEDIA_RETRIES = 3;
  const ALLOWED_RETRY_MIMES = new Set(['image/webp', 'image/png', 'image/jpeg', 'image/avif']);
  let retryCount = 0;
  let retryInFlight = false;

  const createMediaImg = (src) => {
    const node = el('img', {
      src,
      alt: media.alt,
      width: hasDims ? String(media.width) : undefined,
      height: hasDims ? String(media.height) : undefined,
      loading: eager ? 'eager' : 'lazy',
      decoding: 'async',
      fetchpriority: eager ? 'high' : undefined,
    });
    node.addEventListener('error', () => {
      if (!retryInFlight) showErrorFallback();
    });
    return node;
  };

  const wrapMediaNode = (imgNode) => {
    if (inButton) return { root: imgNode, trigger: null };
    const triggerBtn = el('button', {
      type: 'button',
      className: 'editorial-media-trigger',
      'aria-label': '全屏查看图片',
      onClick: (e) => openMediaStage(media, e.currentTarget || triggerBtn),
    }, [imgNode]);
    return { root: triggerBtn, trigger: triggerBtn };
  };

  const bytesToBase64 = (bytes) => {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  };

  const retryMediaLoad = async (restoreFocus) => {
    if (retryInFlight || retryCount >= MAX_MEDIA_RETRIES) return;
    retryCount += 1;
    retryInFlight = true;
    const mountFresh = (src) => {
      const freshImg = createMediaImg(src);
      const { root: wrapped, trigger } = wrapMediaNode(freshImg);
      replaceChildren(frame, wrapped);
      if (restoreFocus && trigger && typeof trigger.focus === 'function') {
        try { trigger.focus(); } catch {}
      }
    };
    if (typeof fetch !== 'function') {
      retryInFlight = false;
      mountFresh(media.path);
      return;
    }
    try {
      const res = await fetch(media.path, {
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'reload',
      });
      if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
      const mime = String(res.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_RETRY_MIMES.has(mime)) throw new Error('Unexpected media MIME');
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (!bytes.length || bytes.length > 1024 * 1024) throw new Error('Invalid media byte size');
      const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
      retryInFlight = false;
      mountFresh(dataUrl);
    } catch {
      retryInFlight = false;
      showErrorFallback(restoreFocus);
    }
  };

  const showErrorFallback = (focusRetry = false) => {
    const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    const exhausted = retryCount >= MAX_MEDIA_RETRIES;
    const msg = exhausted
      ? '图片暂不可用，已达重试上限'
      : (isOfflineNow ? '离线未缓存此图，联网后查看' : '图片暂不可用，可重试');
    const retryBtn = !inButton
      ? el('button', {
          type: 'button',
          className: 'secondary-btn media-retry-btn',
          textContent: exhausted ? '已达重试上限' : '重试',
          disabled: exhausted ? true : undefined,
          onClick: (e) => {
            const hadFocus = typeof document !== 'undefined' && document.activeElement === (e?.currentTarget || retryBtn);
            void retryMediaLoad(hadFocus || true);
          },
        })
      : null;
    const box = el(frameTag, { className: 'editorial-media-fallback', role: 'status' }, [
      el('span', { className: 'editorial-media-fallback-text', textContent: msg }),
      retryBtn,
    ].filter(Boolean));
    replaceChildren(frame, box);
    if (focusRetry && retryBtn && !exhausted && typeof retryBtn.focus === 'function') {
      try { retryBtn.focus(); } catch {}
    }
  };

  const initialImg = createMediaImg(media.path);
  const { root: initialRoot } = wrapMediaNode(initialImg);
  frame.appendChild(initialRoot);
  fig.appendChild(frame);

  if (showCaption) {
    // A thumbnail lives inside an article button: use plain text there, with
    // complete clickable attribution on its separate article detail.
    const canLink = media.allowExternalLinks === true && !inButton;
    const licenseUrl = Object.hasOwn(MEDIA_LICENSE_URLS, media.rights)
      ? MEDIA_LICENSE_URLS[media.rights] : null;
    const sourceHost = extractSourceHost(media.source);
    const sourceUrl = canLink && isValidHttpsUrl(media.source) ? media.source : null;
    const captionLink = (href, textContent) => el('a', {
      className: 'media-caption-link',
      href,
      target: '_blank',
      rel: 'noopener noreferrer',
      textContent,
    });

    fig.appendChild(
      el(capTag, { className: 'editorial-media-caption' }, [
        el('span', {
          className: `media-kind-tag${isGenerated ? ' is-generated' : ''}`,
          textContent: media.imageKind ? imageKindBadgeText(media) : (isGenerated ? 'AI示意 · 非实拍' : '授权素材'),
        }),
        el('span', { className: 'media-description', textContent: media.caption || media.alt }),
        el('span', { className: 'media-credit-text', textContent: `署名：${media.credit}` }),
        canLink && licenseUrl
          ? captionLink(licenseUrl, `许可：${media.rights}`)
          : el('span', { className: 'media-credit-text', textContent: `许可：${media.rights}` }),
        sourceHost
          ? (sourceUrl
              ? captionLink(sourceUrl, `来源：${sourceHost}`)
              : el('span', { className: 'media-credit-text', textContent: `来源：${sourceHost}` }))
          : null,
        media.changes
          ? el('span', { className: 'media-credit-text', textContent: `处理：${media.changes}` })
          : null,
        isGenerated && media.aiDisclosure && !media.caption
          ? el('span', { className: 'media-credit-text', textContent: media.aiDisclosure })
          : null,
      ])
    );
  }
  return fig;
}

function buildStatusPill(status) {
  if (status === 'private-trial') {
    return el('span', { className: 'draft-pill', textContent: PRIVATE_TRIAL_LABEL });
  }
  if (status === 'synthetic') {
    return el('span', { className: 'synthetic-pill', textContent: '模拟样刊 · 非真实新闻' });
  }
  if (status === 'draft') {
    return el('span', { className: 'draft-pill', textContent: '真实候选 · 待审' });
  }
  return null;
}

function extractFirstSentence(text, maxLen = 96) {
  const clean = nonEmptyTrimmed(text).replace(/\s+/g, ' ');
  if (!clean) return '';
  const m = /^(.+?[。！？!?])/.exec(clean);
  const candidate = m ? m[1] : clean;
  if (candidate.length <= maxLen) return candidate;
  return `${candidate.slice(0, maxLen).trim()}…`;
}

function extractCoverLead(issue, highlights) {
  const leadPool = highlights.length > 0 ? highlights : issue.articles;
  for (const art of leadPool) {
    if (art && nonEmptyTrimmed(art.summary)) {
      return extractFirstSentence(art.summary, 92);
    }
  }
  for (const art of leadPool) {
    if (art && nonEmptyTrimmed(art.title)) {
      return art.title.trim();
    }
  }
  return '';
}

function extractDeepInsight(art) {
  if (!art || art.category !== 'deep') return null;
  const sections = Array.isArray(art.sections) ? art.sections : [];
  for (let i = sections.length - 1; i >= 0; i -= 1) {
    const sec = sections[i];
    if (sec && nonEmptyTrimmed(sec.text)) {
      const sentence = extractFirstSentence(sec.text, 100);
      if (sentence) {
        return {
          label: '今日认知',
          text: sentence,
          note: sec.heading ? `摘自正文「${sec.heading}」` : '摘自本期深读正文',
        };
      }
    }
  }
  return null;
}

/* ── Topbar & Tabbar Updates ── */

function updateDocumentTitle() {
  if (typeof document === 'undefined') return;
  let title = '世界杂志';
  if (state.route.view === 'book') {
    const entry = state.booksByEdition.get(state.route.articleId);
    const label = entry ? getBookDisplayTitles(entry.book).primary : '书目详情';
    title = `${label} · 书架 · 世界杂志`;
  } else if (state.route.view === 'deep') {
    const deepDay = state.deepDayCache.get(state.route.deepDate)?.day;
    title = deepDay?.article?.title ? `${deepDay.article.title} · 深读 · 世界杂志` : '世界杂志 · 深读';
  } else if (state.route.view === 'background') {
    const item = state.backgroundItems.get(state.route.articleId);
    title = item ? `${item.article.title} · 背景阅读 · 世界杂志` : '背景阅读 · 世界杂志';
  } else if (state.route.view === 'article') {
    const art = state.activeIssue?.articles.find((a) => a.id === state.route.articleId);
    title = art ? `${art.title} · 世界杂志` : '文章详情 · 世界杂志';
  } else if (state.route.tab === 'deep') {
    title = '世界杂志 · 深读';
  } else if (state.route.tab === 'archives') {
    title = '世界杂志 · 往期';
  } else if (state.route.tab === 'books') {
    title = '世界杂志 · 书架';
  } else if (state.route.tab === 'saved') {
    title = '世界杂志 · 收藏与设置';
  } else {
    const cat = categoryForTab(state.route.tab);
    if (cat) {
      title = `世界杂志 · ${cat.label}`;
    } else if (state.activeIssuePath !== CURRENT_DATA_PATH && state.activeIssue?.date && !isSameIssueAsCurrent(state.activeIssue)) {
      title = `世界杂志 · 往期 ${state.activeIssue.date}`;
    } else {
      title = '世界杂志 · 今日';
    }
  }
  document.title = title;
}

function updateChrome() {
  updateDocumentTitle();
  const isBackground = state.route.view === 'background';
  const isBook = state.route.view === 'book';
  const isDeepDetail = state.route.view === 'deep';
  const isDetail = state.route.view === 'article' || isBackground || isBook || isDeepDetail;
  dom.topbar.classList.toggle('is-detail', isDetail);
  const category = categoryForTab(state.route.tab);
  dom.topbarBack.hidden = !isDetail && !category;
  dom.tabbar.hidden = isDetail;
  if (dom.appRoot && dom.appRoot.classList) {
    dom.appRoot.classList.toggle('is-detail-view', isDetail);
    dom.appRoot.classList.toggle('has-tabbar', !isDetail);
  }

  const isNonIssueTab = state.route.view === 'tab' && (state.route.tab === 'deep' || state.route.tab === 'books' || state.route.tab === 'saved');
  const isViewingArchive =
    !isBackground &&
    !isBook &&
    !isDeepDetail &&
    !isNonIssueTab &&
    Boolean(state.activeIssue) &&
    state.activeIssuePath !== CURRENT_DATA_PATH &&
    !isSameIssueAsCurrent(state.activeIssue);
  dom.archiveStrip.hidden = !isViewingArchive;
  if (isViewingArchive) {
    dom.archiveStripText.textContent = `往期 · ${formatDateLabel(state.activeIssue.date)}`;
  }

  if (isBook) {
    dom.topbarBrand.textContent = '世界书架';
    dom.topbarReadBtn.hidden = true;
    dom.topbarSaveBtn.hidden = true;
  } else if (isDeepDetail) {
    const deepDay = state.deepDayCache.get(state.route.deepDate)?.day;
    dom.topbarBrand.textContent = '深度阅读';
    if (deepDay && deepDay.article) {
      const read = isDeepRead(deepDay.date, deepDay.article.id);
      const saved = isDeepSaved(deepDay.date, deepDay.article.id);
      dom.topbarReadBtn.hidden = false;
      dom.topbarSaveBtn.hidden = false;
      dom.topbarReadBtn.classList.toggle('is-active', read);
      dom.topbarReadBtn.setAttribute('aria-pressed', String(read));
      dom.topbarReadBtn.setAttribute('aria-label', read ? '取消已读标记' : '标记为已读');
      replaceChildren(dom.topbarReadBtn, makeCheckIcon(read));

      dom.topbarSaveBtn.classList.toggle('is-active', saved);
      dom.topbarSaveBtn.setAttribute('aria-pressed', String(saved));
      dom.topbarSaveBtn.setAttribute('aria-label', saved ? '取消收藏' : '收藏这篇深读');
      replaceChildren(dom.topbarSaveBtn, makeBookmarkIcon(saved));
    } else {
      dom.topbarReadBtn.hidden = true;
      dom.topbarSaveBtn.hidden = true;
    }
  } else if (isDetail) {
    const art = isBackground ? state.backgroundItems.get(state.route.articleId)?.article :
      state.activeIssue?.articles.find((a) => a.id === state.route.articleId);
    dom.topbarBrand.textContent = isBackground ? '背景阅读' : art ? categoryLabel(art.category) : '文章详情';
    if (art) {
      const read = isBackground ? state.readIds.has(backgroundKey(art.id)) : isRead(state.activeIssue, art.id);
      const saved = isBackground ? isBackgroundSaved(art.id) : isSaved(state.activeIssue.id, art.id);
      dom.topbarReadBtn.hidden = false;
      dom.topbarSaveBtn.hidden = false;
      dom.topbarReadBtn.classList.toggle('is-active', read);
      dom.topbarReadBtn.setAttribute('aria-pressed', String(read));
      dom.topbarReadBtn.setAttribute('aria-label', read ? '取消已读标记' : '标记为已读');
      replaceChildren(dom.topbarReadBtn, makeCheckIcon(read));

      dom.topbarSaveBtn.classList.toggle('is-active', saved);
      dom.topbarSaveBtn.setAttribute('aria-pressed', String(saved));
      dom.topbarSaveBtn.setAttribute('aria-label', saved ? '取消收藏' : '收藏这篇文章');
      replaceChildren(dom.topbarSaveBtn, makeBookmarkIcon(saved));
    } else {
      dom.topbarReadBtn.hidden = true;
      dom.topbarSaveBtn.hidden = true;
    }
  } else {
    dom.topbarReadBtn.hidden = true;
    dom.topbarSaveBtn.hidden = true;
    const isViewingArchiveIssue = Boolean(
      state.route.view === 'tab' &&
      state.route.tab === 'today' &&
      state.activeIssue &&
      state.activeIssuePath !== CURRENT_DATA_PATH &&
      !isSameIssueAsCurrent(state.activeIssue)
    );
    const titles = { today: '今日', deep: '深读', archives: '往期', books: '书架', saved: '收藏' };
    dom.topbarBrand.textContent = isViewingArchiveIssue
      ? '往期'
      : (category?.label || titles[state.route.tab] || '今日');
  }

  const isViewingArchiveTab = Boolean(
    !isDetail &&
    state.route.view === 'tab' &&
    state.route.tab === 'today' &&
    state.activeIssue &&
    state.activeIssuePath !== CURRENT_DATA_PATH &&
    !isSameIssueAsCurrent(state.activeIssue)
  );
  const routeTab = isDetail ? state.lastTab : state.route.tab;
  const activeTab = isViewingArchiveTab
    ? 'archives'
    : (categoryForTab(routeTab) ? 'today' : routeTab);
  for (const btn of dom.tabButtons) {
    const isActive = btn.dataset.tab === activeTab;
    btn.classList.toggle('is-active', isActive);
    if (isActive) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }

  updateSavedBadge();
  updateScrollChrome();
}

/* ── Routing & Scroll Restoration ── */

function isInnerTabScrollerActive() {
  return Boolean(
    state.route.view === 'tab' &&
    dom.main &&
    typeof dom.main.scrollTop === 'number' &&
    dom.main.scrollHeight > dom.main.clientHeight &&
    dom.appRoot &&
    dom.appRoot.classList &&
    typeof dom.appRoot.classList.contains === 'function' &&
    dom.appRoot.classList.contains('has-tabbar')
  );
}

function getActiveTabScrollY() {
  if (isInnerTabScrollerActive()) {
    return Math.max(0, dom.main.scrollTop || 0);
  }
  return Math.max(0, window.scrollY || 0);
}

function scrollActiveTabToTop(behavior = getScrollBehavior()) {
  if (isInnerTabScrollerActive()) {
    if (typeof dom.main.scrollTo === 'function') {
      try {
        dom.main.scrollTo({ top: 0, behavior });
      } catch {
        dom.main.scrollTop = 0;
      }
    } else {
      dom.main.scrollTop = 0;
    }
  }
  if (typeof window.scrollTo === 'function') {
    try {
      window.scrollTo({ top: 0, behavior });
    } catch {
      window.scrollTo(0, 0);
    }
  }
}

function saveCurrentScroll() {
  if (state.route.view === 'tab') {
    if (state.route.tab === 'archives' && state.route.archiveDate) return;
    state.scrollPositions.set(state.route.tab, getActiveTabScrollY());
  } else if (state.route.view === 'article' || state.route.view === 'deep') {
    captureCurrentArticleScroll();
  }
}

function restoreScrollForTab(tab) {
  const y = state.scrollPositions.get(tab) || 0;
  requestAnimationFrame(() => {
    if (dom.main && typeof dom.main.scrollTop === 'number' && dom.appRoot?.classList?.contains?.('has-tabbar')) {
      dom.main.scrollTop = y;
    }
    if (typeof window.scrollTo === 'function') {
      window.scrollTo(0, y);
    }
  });
}

function categoryForTab(tab) {
  if (!tab.startsWith('category/')) return undefined;
  return CATEGORIES.find((category) => category.key === tab.slice('category/'.length));
}

function isSafeRouteSegment(seg) {
  if (typeof seg !== 'string' || !seg || seg.length > 80) return false;
  if (/[\x00-\x1f\x7f<>'"\\/]/.test(seg)) return false;
  if (seg === '.' || seg === '..') return false;
  return true;
}

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  if (!raw || raw === 'today') return { view: 'tab', tab: 'today', issueId: null, articleId: null };
  if (raw.length > 200 || /[\x00-\x1f\x7f<>'"\\]/.test(raw) || /%2f|%5c/i.test(raw)) {
    return { view: 'tab', tab: 'today', issueId: null, articleId: null };
  }
  if (raw === 'deep' || raw === 'archives' || raw === 'books' || raw === 'saved' || categoryForTab(raw)) {
    return { view: 'tab', tab: raw, issueId: null, articleId: null };
  }
  if (raw === 'saved/settings') {
    return { view: 'tab', tab: 'saved', settingsOpen: true, issueId: null, articleId: null };
  }
  const ar = /^archives\/(\d{4}-\d{2}-\d{2})$/.exec(raw);
  if (ar && isValidCalendarDate(ar[1])) {
    return { view: 'tab', tab: 'archives', archiveDate: ar[1], issueId: null, articleId: null };
  }
  const dp = /^deep\/(\d{4}-\d{2}-\d{2})$/.exec(raw);
  if (dp && isValidCalendarDate(dp[1])) return { view: 'deep', tab: state.lastTab, deepDate: dp[1], issueId: null, articleId: null };
  const bk = /^book\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(raw);
  if (bk && bk[1].length <= 80) return { view: 'book', tab: state.lastTab, articleId: bk[1] };
  const bg = /^background\/(bg-[a-z0-9][a-z0-9-]{0,60})$/.exec(raw);
  if (bg) return { view: 'background', tab: state.lastTab, articleId: bg[1] };
  const m = /^article\/([^/]+)\/([^/]+)$/.exec(raw);
  if (m) {
    try {
      const issueId = decodeURIComponent(m[1]);
      const articleId = decodeURIComponent(m[2]);
      if (!isSafeRouteSegment(issueId) || !isSafeRouteSegment(articleId)) {
        return { view: 'tab', tab: 'today', issueId: null, articleId: null };
      }
      return {
        view: 'article',
        tab: state.lastTab,
        issueId,
        articleId,
      };
    } catch {
      return { view: 'tab', tab: 'today', issueId: null, articleId: null };
    }
  }
  return { view: 'tab', tab: 'today', issueId: null, articleId: null };
}

function getScrollBehavior() {
  return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';
}

function navigateToTab(tab) {
  const hasSubRoute = Boolean(state.route && (state.route.archiveDate || state.route.settingsOpen));
  if (state.route.view === 'tab' && state.route.tab === tab && !hasSubRoute) {
    scrollActiveTabToTop(getScrollBehavior());
    return;
  }
  saveCurrentScroll();
  clearArticleScrollTimers();
  state.suppressArticleScrollCapture = false;
  state.hasUserScrolledArticle = false;
  state.activeArticlePosKey = '';
  state.lastObservedArticleScrollY = null;
  state.articleSequence = null;
  clearAnnouncement();
  state.lastTab = tab;
  state.route = { view: 'tab', tab, issueId: null, articleId: null };
  const targetHash = `#${tab}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }
  render(true);
  restoreScrollForTab(tab);
  if (categoryForTab(tab)) dom.main.focus({ preventScroll: true });
}

function makeIssueSequence(issue, path, articles) {
  return (Array.isArray(articles) ? articles : [])
    .filter((a) => a && typeof a.id === 'string')
    .map((a) => ({ issue, path, articleId: a.id, title: a.title || '' }));
}

function openArticle(issue, articleId, { resume = true, fromArticle = false, sequence = null } = {}) {
  state.factLensFilter = 'all';
  if (!fromArticle) {
    saveCurrentScroll();
    clearAnnouncement();
    state.articleOrigin = {
      tab: state.lastTab || 'today',
      scrollY: getActiveTabScrollY(),
      archiveFilterCategory: state.archiveFilterCategory || 'all',
      pushedByApp: false,
    };
    state.articleSequence = Array.isArray(sequence) && sequence.length > 0
      ? sequence.filter((x) => x && x.issue && typeof x.articleId === 'string')
      : null;
  } else {
    flushPendingArticleScroll();
    clearArticleScrollTimers();
    clearAnnouncement();
  }
  state.suppressArticleScrollCapture = false;
  state.hasUserScrolledArticle = false;
  state.activeArticlePosKey = '';
  state.lastObservedArticleScrollY = null;
  state.tocOpen = false;
  state.route = {
    view: 'article',
    tab: state.articleOrigin ? state.articleOrigin.tab : state.lastTab,
    issueId: issue.id,
    articleId,
  };
  const forceTop = !resume;
  state.pendingArticleScrollIntent = { issueId: issue.id, articleId, forceTop };
  const targetHash = `#article/${encodeURIComponent(issue.id)}/${encodeURIComponent(articleId)}`;
  if (window.location.hash !== targetHash) {
    if (fromArticle && window.history && typeof window.history.replaceState === 'function') {
      try {
        window.history.replaceState(null, '', targetHash);
      } catch {
        window.location.hash = targetHash;
      }
    } else {
      if (!fromArticle && state.articleOrigin) {
        state.articleOrigin.pushedByApp = true;
      }
      window.location.hash = targetHash;
    }
  }
  render(true);
  applyArticleScrollRestore(issue, state.activeIssuePath, articleId, { forceTop });
  dom.main.focus({ preventScroll: true });
}

function openBackground(id) {
  if (!BACKGROUND_ID_RE.test(id)) return;
  saveCurrentScroll();
  clearArticleScrollTimers();
  state.suppressArticleScrollCapture = false;
  state.hasUserScrolledArticle = false;
  state.activeArticlePosKey = '';
  state.lastObservedArticleScrollY = null;
  state.tocOpen = false;
  state.backgroundOrigin = {id,tab:state.lastTab};
  state.route = {view:'background',tab:state.lastTab,articleId:id};
  const targetHash = `#background/${id}`;
  if (window.location.hash !== targetHash) window.location.hash = targetHash;
  render(true);
  window.scrollTo(0,0);
  dom.main.focus({preventScroll:true});
}

function openBook(editionId) {
  if (typeof editionId !== 'string' || !BOOK_ID_RE.test(editionId) || editionId.length > 80) return;
  saveCurrentScroll();
  clearArticleScrollTimers();
  state.suppressArticleScrollCapture = false;
  state.hasUserScrolledArticle = false;
  state.activeArticlePosKey = '';
  state.lastObservedArticleScrollY = null;
  state.tocOpen = false;
  state.bookOrigin = { editionId, tab: state.lastTab };
  state.route = { view: 'book', tab: state.lastTab, articleId: editionId };
  const targetHash = `#book/${editionId}`;
  if (window.location.hash !== targetHash) window.location.hash = targetHash;
  render(true);
  window.scrollTo(0, 0);
  dom.main.focus({ preventScroll: true });
}

function goBackFromBook() {
  const origin = state.bookOrigin;
  if (origin?.editionId === state.route.articleId && window.location.hash === `#book/${origin.editionId}` && window.history.length > 1) {
    window.history.back();
    return;
  }
  state.bookOrigin = null;
  navigateToTab(state.lastTab === 'saved' ? 'saved' : 'books');
}

function goBackFromBackground() {
  const origin = state.backgroundOrigin;
  if (origin?.id === state.route.articleId && window.location.hash === `#background/${origin.id}` && window.history.length > 1) {
    window.history.back();
    return;
  }
  const item = state.backgroundItems.get(state.route.articleId);
  state.backgroundOrigin = null;
  navigateToTab(item ? `category/${item.article.category}` : 'today');
}

function goBackFromArticle() {
  flushPendingArticleScroll();
  state.suppressArticleScrollCapture = true;
  clearArticleScrollTimers();
  const origin = state.articleOrigin;
  const targetTab = (origin && origin.tab) || state.lastTab || 'today';
  if (origin && origin.tab) {
    if (origin.tab === 'archives' && origin.archiveFilterCategory) {
      state.archiveFilterCategory = origin.archiveFilterCategory;
    }
    state.scrollPositions.set(origin.tab, origin.scrollY || 0);
  }
  state.articleOrigin = null;
  state.articleSequence = null;
  state.pendingArticleScrollIntent = null;
  clearAnnouncement();

  if (
    origin &&
    origin.pushedByApp &&
    window.history &&
    window.history.length > 1 &&
    window.location.hash.startsWith('#article/')
  ) {
    window.history.back();
    return;
  }

  const targetHash = `#${targetTab}`;
  if (window.history && typeof window.history.replaceState === 'function') {
    try {
      window.history.replaceState(null, '', targetHash);
      state.route = { view: 'tab', tab: targetTab, issueId: null, articleId: null };
      state.lastTab = targetTab;
      state.suppressArticleScrollCapture = false;
      state.hasUserScrolledArticle = false;
      state.activeArticlePosKey = '';
      state.lastObservedArticleScrollY = null;
      render(true);
      restoreScrollForTab(targetTab);
      if (categoryForTab(targetTab)) dom.main.focus({ preventScroll: true });
      return;
    } catch {
      // Fall back to navigateToTab if replaceState is unavailable.
    }
  }
  navigateToTab(targetTab);
}

/* ── Data Loading ── */

async function loadIssueByPath(path, { setAsCurrent = false } = {}) {
  if (!isAllowedDataPath(path)) {
    state.issueError = '拒绝加载非同源或未授权的数据路径。';
    state.loadingIssue = false;
    render(false);
    return false;
  }
  state.loadingIssue = true;
  state.issueError = null;
  render(false);

  try {
    const response = await fetchDataResponseStrict(path);
    const rawBytes = await response.arrayBuffer();
    const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
    const issue = validateIssue(raw);
    // Never promote normalized defaults or an arbitrary status field from source JSON.
    if (raw.schemaVersion === 1 && raw.id === issue.id && raw.revision === issue.revision &&
        await verifyPrivateTrial(issue, rawBytes)) verifiedPrivateTrials.add(issue);
    const matchesCurrent = !setAsCurrent && path !== CURRENT_DATA_PATH && isSameIssueAsCurrent(issue);
    const resolvedPath = matchesCurrent ? CURRENT_DATA_PATH : path;
    state.issueCache.set(issue.id, { issue, path: resolvedPath });
    state.activeIssue = issue;
    state.activeIssuePath = resolvedPath;
    if (setAsCurrent || path === CURRENT_DATA_PATH) {
      state.currentIssue = issue;
      if (wm120State.m30Suppressed || isMotionDisabled()) {
        markM30IssueSeen(issue);
      }
    }
    state.loadingIssue = false;
    state.issueError = null;
    render(true);
    if (state.route.view === 'article' && state.route.issueId === issue.id) {
      const intent = state.pendingArticleScrollIntent;
      const forceTop = intent && intent.issueId === issue.id && intent.articleId === state.route.articleId
        ? intent.forceTop
        : true;
      state.pendingArticleScrollIntent = null;
      applyArticleScrollRestore(issue, state.activeIssuePath, state.route.articleId, { forceTop });
    }
    if (issueHasEligibleMedia(issue)) {
      loadMediaMapIfNeeded(issue);
    }
    return true;
  } catch (err) {
    state.loadingIssue = false;
    state.issueError = err instanceof Error ? err.message : '读取刊期失败';
    render(false);
    return false;
  }
}

async function loadArchives() {
  if (state.archivesLoading) return;
  state.archivesLoading = true;
  state.archivesError = null;
  if (state.route.view === 'tab' && state.route.tab === 'archives') render(false);

  try {
    const raw = await fetchJsonStrict(ARCHIVES_DATA_PATH);
    state.archives = validateArchives(raw);
    state.archivesLoading = false;
    state.archivesError = null;
  } catch (err) {
    state.archivesLoading = false;
    state.archivesError = err instanceof Error ? err.message : '无法加载往期目录';
  }
  if (state.route.view === 'tab' && state.route.tab === 'archives') render(false);
}

function resolveAndLoadIssueForArticleRoute(issueId) {
  if (!issueId) return Promise.resolve(false);
  if (state.currentIssue && state.currentIssue.id === issueId) {
    state.activeIssue = state.currentIssue;
    state.activeIssuePath = CURRENT_DATA_PATH;
    state.issueError = null;
    state.archiveRouteLookup.set(issueId, { state: 'ready' });
    return Promise.resolve(true);
  }
  if (state.issueCache.has(issueId)) {
    const cached = state.issueCache.get(issueId);
    state.activeIssue = cached.issue;
    state.activeIssuePath = cached.path;
    state.issueError = null;
    state.archiveRouteLookup.set(issueId, { state: 'ready' });
    return Promise.resolve(true);
  }
  const existing = state.archiveRouteLookup.get(issueId);
  if (existing && existing.state === 'loading' && existing.promise) return existing.promise;
  if (existing && (existing.state === 'ready' || existing.state === 'not-found' || existing.state === 'error')) {
    return Promise.resolve(existing.state === 'ready');
  }
  const lookupEntry = { state: 'loading', promise: null };
  state.archiveRouteLookup.set(issueId, lookupEntry);
  const promise = (async () => {
    try {
      if (state.archives === null) {
        const raw = await fetchJsonStrict(ARCHIVES_DATA_PATH);
        state.archives = validateArchives(raw);
        state.archivesError = null;
      }
      const match = (state.archives || []).find(
        (entry) => entry && (entry.id === issueId || entry.date === issueId) && isAllowedDataPath(entry.path)
      );
      if (!match) {
        state.archiveRouteLookup.set(issueId, { state: 'not-found' });
        return false;
      }
      const ok = await loadIssueByPath(match.path);
      if (ok && state.activeIssue && state.activeIssue.id === issueId) {
        state.archiveRouteLookup.set(issueId, { state: 'ready' });
        return true;
      }
      state.archiveRouteLookup.set(issueId, { state: ok ? 'not-found' : 'error' });
      return false;
    } catch {
      state.archiveRouteLookup.set(issueId, { state: 'error' });
      return false;
    } finally {
      if (state.route.view === 'article' && state.route.issueId === issueId) {
        render(false);
      }
    }
  })();
  lookupEntry.promise = promise;
  return promise;
}

async function returnToToday() {
  if (state.currentIssue) {
    state.activeIssue = state.currentIssue;
    state.activeIssuePath = CURRENT_DATA_PATH;
    state.issueError = null;
    state.issueCache.set(state.currentIssue.id, { issue: state.currentIssue, path: CURRENT_DATA_PATH });
  } else {
    const ok = await loadIssueByPath(CURRENT_DATA_PATH, { setAsCurrent: true });
    if (!ok) {
      if (state.route.view !== 'tab' || state.route.tab !== 'today') {
        navigateToTab('today');
      }
      return;
    }
  }

  if (state.route.view === 'tab' && state.route.tab === 'today') {
    render(false);
    window.scrollTo({ top: 0, behavior: getScrollBehavior() });
    if (state.activeIssue && issueHasEligibleMedia(state.activeIssue)) {
      loadMediaMapIfNeeded(state.activeIssue);
    }
    return;
  }
  navigateToTab('today');
  if (state.activeIssue && issueHasEligibleMedia(state.activeIssue)) {
    loadMediaMapIfNeeded(state.activeIssue);
  }
}

/* ── Shared View Builders ── */

function buildLargeHeader(title, { eyebrow = '', synthetic = false, status = '', subtitle = '' } = {}) {
  const effectiveStatus = status || (synthetic ? 'synthetic' : '');
  const pill = buildStatusPill(effectiveStatus);
  return el('header', { className: 'large-header' }, [
    eyebrow || pill
      ? el('div', { className: 'eyebrow-row' }, [
          eyebrow ? el('span', { className: 'date-eyebrow', textContent: eyebrow }) : el('span', {}),
          pill,
        ])
      : null,
    el('h1', { className: 'large-title', textContent: title }),
    subtitle ? el('p', { className: 'large-subtitle', textContent: subtitle }) : null,
  ]);
}

function buildStateCard(title, sub, actions = [], alertRole = false) {
  return el(
    'section',
    { className: 'state-card', role: alertRole ? 'alert' : undefined },
    [
      el('p', { className: 'state-title', textContent: title }),
      el('p', { className: 'state-sub', textContent: sub }),
      actions.length > 0 ? el('div', { className: 'state-actions' }, actions) : null,
    ]
  );
}

function buildFooter(issue) {
  const { read, total, deepRead, deepTotal } = computeRegularProgress(issue);
  const isArchive = state.activeIssuePath !== CURRENT_DATA_PATH;
  const scopeLabel = isArchive ? '往期常规已读' : '本期常规已读';
  let progressText = total > 0
    ? `${scopeLabel} ${read} / ${total}`
    : `${isArchive ? '往期' : '本期'}暂无常规文章（0 / 0）`;
  if (deepTotal > 0) {
    progressText += ` · 深读${deepRead > 0 ? '已读' : '未读'}`;
  }
  let footerNote = '本期内容已全部呈现';
  if (issue.status === 'synthetic') {
    footerNote = '模拟样刊 / 非真实新闻 · 全部内容与来源仅供界面验证';
  } else if (issue.status === 'draft') {
    footerNote = issueDisplayStatus(issue) === 'private-trial'
      ? `${PRIVATE_TRIAL_LABEL} · 来源仅作证据参考，不代表正式发布`
      : '真实候选 · 待审 · 来源仅作证据参考，尚未审批发布';
  }
  return el('footer', { className: 'digest-footer' }, [
    el('p', { className: 'progress-line', textContent: progressText }),
    el('p', { textContent: footerNote }),
  ]);
}

function buildTodayProgressCard(issue, isArchive) {
  const { read, total, deepRead, deepTotal } = computeRegularProgress(issue);
  const hl = computeHighlightProgress(issue);
  const isIssueToday = Boolean(issue && issue.date && issue.date === beijingToday());
  const datePart = issue && issue.date ? formatDateLabel(issue.date) : '本期';
  const label = isArchive
    ? `往期常规已读（${datePart}）`
    : (isIssueToday ? '今日已读' : `本期已读（${datePart}）`);
  const countText = total > 0 ? `${read} / ${total}` : '0 / 0';
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((read / total) * 100))) : 0;
  const ariaLabel = total > 0
    ? `${label} ${read} / ${total} 篇常规文章`
    : `${isArchive ? '往期' : (isIssueToday ? '今日' : '本期')}暂无常规文章`;
  const noteParts = [];
  if (total === 0) {
    noteParts.push('暂无常规文章');
  } else if (hl.total > 0 && hl.total < total) {
    noteParts.push(`精选 ${hl.read} / ${hl.total} · 本期常规共 ${total} 篇`);
  }
  if (deepTotal > 0) {
    noteParts.push(`深读可选（${deepRead > 0 ? '已读' : '未读'}），不计入常规进度`);
  }
  const noteText = noteParts.join(' · ');

  const fillEl = el('span', { className: 'reading-progress-fill' });
  if (fillEl.style) fillEl.style.width = `${pct}%`;

  return el('section', {
    className: 'reading-progress-card',
    'aria-label': ariaLabel,
  }, [
    el('div', { className: 'reading-progress-top' }, [
      el('span', { className: 'reading-progress-label', textContent: label }),
      el('span', { className: 'reading-progress-count', textContent: countText }),
    ]),
    total > 0
      ? el('div', {
          className: 'reading-progress-track',
          role: 'progressbar',
          'aria-label': ariaLabel,
          'aria-valuemin': '0',
          'aria-valuemax': String(total),
          'aria-valuenow': String(read),
        }, [fillEl])
      : null,
    noteText
      ? el('p', { className: 'reading-progress-note', textContent: noteText })
      : null,
    total > 0
      ? el('p', { className: 'manual-read-hint', textContent: '打开不会自动标为已读，读完后请手动点击标记。' })
      : null,
  ]);
}

function buildDailyReviewCard(issue, projection, isArchive) {
  if (isArchive) return null;
  const hl = computeHighlightProgress(issue);
  if (hl.total === 0 || hl.read < hl.total) return null;
  const isIssueToday = Boolean(issue && issue.date === beijingToday());

  const cog = projection && projection.cognition && projection.cognition.question && projection.cognition.answer
    ? projection.cognition
    : null;

  return el('section', {
    className: 'group-section daily-review-section',
    'aria-label': isIssueToday ? '今日阅读回顾' : '本期阅读回顾',
  }, [
    el('div', { className: 'daily-review-card' }, [
      el('div', { className: 'daily-review-head' }, [
        el('h2', { className: 'daily-review-title', textContent: isIssueToday ? '今日精选已读完' : '本期精选已读完' }),
        el('span', { className: 'daily-review-count', textContent: `${hl.read} / ${hl.total} 篇` }),
      ]),
      el('ul', { className: 'daily-review-list' }, hl.items.map((art) => {
        const takeaway = art.significance || art.summary || '';
        return el('li', { className: 'daily-review-item' }, [
          el('p', { className: 'daily-review-item-title', textContent: art.title }),
          takeaway ? el('p', { className: 'daily-review-item-text', textContent: takeaway }) : null,
          el('div', { className: 'daily-review-item-actions' }, [
            el('button', {
              type: 'button',
              className: 'daily-review-undo-btn',
              'aria-label': `取消已读：${art.title}`,
              textContent: '取消已读',
              onClick: () => {
                toggleRead(issue, art);
                render(false);
              },
            }),
          ]),
        ]);
      })),
      cog
        ? el('div', { className: 'daily-review-cognition' }, [
            el('span', { className: 'daily-review-cognition-label', textContent: isIssueToday ? '今日认知回顾' : '认知回顾' }),
            el('p', { className: 'daily-review-cognition-q', textContent: cog.question }),
            el('p', { className: 'daily-review-cognition-a', textContent: cog.answer.text }),
          ])
        : null,
      el('div', { className: 'daily-review-actions' }, [
        el('button', {
          type: 'button',
          className: 'secondary-btn',
          textContent: isIssueToday ? '今日书荐' : '每日书架',
          onClick: () => navigateToTab('books'),
        }),
        el('button', {
          type: 'button',
          className: 'secondary-btn',
          textContent: state.readingMode === 'explore' ? '浏览栏目' : '自由探索',
          onClick: () => {
            if (state.readingMode !== 'explore') {
              state.readingMode = 'explore';
              announce('已切换至探索模式');
              render(false);
            } else {
              const target = document.getElementById('category-directory-heading');
              if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth' });
            }
          },
        }),
      ]),
    ]),
  ]);
}

function buildResumeCard(issue, isArchive) {
  if (isArchive) return null;
  const candidate = getResumeCandidate(issue, state.activeIssuePath);
  if (!candidate) return null;
  const { article } = candidate;
  const isDeep = article.category === 'deep';
  const kicker = isDeep ? '继续深读 · 可选' : '继续阅读';
  const metaParts = [
    isDeep ? '深度阅读' : categoryLabel(article.category),
    formatReadingTime(article.readingMinutes),
    '上次阅读位置',
  ].filter(Boolean);

  return el('section', {
    className: 'resume-section',
    'aria-label': '继续阅读',
  }, [
    el('button', {
      type: 'button',
      className: 'resume-btn',
      onClick: () => openArticle(issue, article.id, { resume: true }),
    }, [
      el('span', { className: 'row-main' }, [
        el('span', { className: 'resume-kicker', textContent: kicker }),
        el('span', { className: 'resume-title', textContent: article.title }),
        el('span', { className: 'row-meta', textContent: metaParts.join(' · ') }),
      ]),
      makeChevronIcon(),
    ]),
  ]);
}

function formatReadingStatusBadge(item, label) {
  if (!item) return { label, value: '读取中', cls: 'is-pending' };
  if (item.status === 'today') return { label, value: `今日 · ${item.date}`, cls: 'is-today' };
  if (item.status === 'history') return { label, value: `往期 · ${item.date}`, cls: 'is-history' };
  if (item.status === 'not-updated') return { label, value: '暂未更新', cls: 'is-empty' };
  return { label, value: '读取失败', cls: 'is-failed' };
}

function resolveDeepOverviewStatus(projection) {
  if (state.deepState === 'today' && state.deepTodayDay?.date) {
    return { status: 'today', date: state.deepTodayDay.date };
  }
  if (state.deepState === 'history' && state.deepDays[0]?.date) {
    return { status: 'history', date: state.deepDays[0].date };
  }
  if (state.deepState === 'failed') {
    return { status: 'failed', date: null };
  }
  if (state.deepState === 'not-updated') {
    return { status: 'not-updated', date: null };
  }
  return projection ? projection.deep : null;
}

function buildStatusOverviewBar(projection) {
  if (!projection) return null;
  const items = [
    formatReadingStatusBadge(projection.news, '新闻'),
    formatReadingStatusBadge(resolveDeepOverviewStatus(projection), '深读'),
    formatReadingStatusBadge(projection.books, '书荐'),
  ];
  return el('div', { className: 'edition-status-bar', role: 'status', 'aria-label': '各栏目刊期状态' }, items.map((it) =>
    el('div', { className: `edition-status-item ${it.cls}` }, [
      el('span', { className: 'edition-status-label', textContent: it.label }),
      el('span', { className: 'edition-status-val', textContent: it.value }),
    ])
  ));
}

/* ── WM100-08 Edition Projection, Coverage & Same-Column Backfill ── */

function formatShortBeijingDate(isoDate) {
  if (typeof isoDate !== 'string') return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const wd = Number.isFinite(dt.getTime()) ? weekdays[dt.getUTCDay()] : '';
  return wd ? `${Number(m[2])}月${Number(m[3])}日 · ${wd}` : `${Number(m[2])}月${Number(m[3])}日`;
}

function isIssueReadableForEdition(issue) {
  if (!issue || typeof issue !== 'object' || !Array.isArray(issue.articles)) return false;
  if (issue.status === 'published') return true;
  if (issue.status === 'draft' && verifiedPrivateTrials.has(issue)) return true;
  return false;
}

function getValidatedLoadedHistoryIssues(today, currentIssue) {
  const out = [];
  const seenDates = new Set();
  if (currentIssue && typeof currentIssue.date === 'string') {
    seenDates.add(currentIssue.date);
  }
  for (const cached of state.issueCache.values()) {
    const item = cached && cached.issue;
    if (!item || item === currentIssue) continue;
    if (!isIssueReadableForEdition(item)) continue;
    if (!isValidCalendarDate(item.date) || item.date > today) continue;
    if (seenDates.has(item.date)) continue;
    seenDates.add(item.date);
    out.push(item);
  }
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return out;
}

function getValidatedBackgroundList() {
  if (state.backgroundState !== 'ready') return [];
  return [...state.backgroundItems.values()];
}

const MAX_BACKFILL_SCAN_ISSUES = 4;
const MAX_BACKFILL_RETRIES = 2;

function getBackfillCacheKey(categoryKey, issue, today) {
  return `${categoryKey || ''}|${issue && issue.id ? issue.id : ''}|${issue && issue.date ? issue.date : ''}|${today || ''}`;
}

function getEditionUnknownFlags(today, currentIssue, categoryKey = '') {
  const loadedHistory = getValidatedLoadedHistoryIssues(today, currentIssue);
  const loadedDates = new Set(loadedHistory.map((h) => h.date));
  const archivesFailed = Boolean(state.archivesError);
  const archivesUnloaded = state.archives === null;
  const hasUnloadedArchiveDates =
    Array.isArray(state.archives) &&
    state.archives.some((entry) => entry && isValidCalendarDate(entry.date) && entry.date < today && !loadedDates.has(entry.date));
  const cacheKey = categoryKey ? getBackfillCacheKey(categoryKey, currentIssue, today) : '';
  const scan = cacheKey ? state.backfillScanCache.get(cacheKey) : null;
  let historyUnknown = archivesFailed || archivesUnloaded || hasUnloadedArchiveDates;
  let historyReason = archivesFailed
    ? '往期索引加载失败'
    : archivesUnloaded
    ? '往期索引未加载'
    : hasUnloadedArchiveDates
    ? '部分往期尚未加载'
    : '';
  let scanState = scan ? scan.state : 'idle';
  let retriesUsed = scan ? (scan.retries || 0) : 0;
  if (scan) {
    if (scan.state === 'loading') {
      historyUnknown = true;
      historyReason = '正在按需检索近期往期';
    } else if (scan.state === 'failed') {
      historyUnknown = true;
      historyReason = '近期往期加载失败';
    } else if (scan.state === 'partial') {
      historyUnknown = true;
      historyReason = `已检查近期 ${scan.scanned} 期，仍有更早往期未加载`;
    } else if (scan.state === 'done' && !archivesFailed) {
      historyUnknown = false;
      historyReason = '';
    }
  }
  const backgroundUnknown = state.backgroundState !== 'ready';
  return {
    historyUnknown,
    historyReason,
    scanState,
    retriesUsed,
    canRetry: (scanState === 'failed' || scanState === 'partial') && retriesUsed < MAX_BACKFILL_RETRIES,
    backgroundUnknown,
    backgroundReason:
      state.backgroundState === 'unavailable'
        ? '背景资料不可用'
        : state.backgroundState === 'loading'
        ? '背景资料加载中'
        : state.backgroundState === 'idle'
        ? '背景资料未加载'
        : '',
    loadedHistoryCount: loadedHistory.length,
  };
}

function buildEditionSectionHeading(items, issue, today, role = 'highlights') {
  const isIssueToday = Boolean(issue && isValidCalendarDate(issue.date) && issue.date === today);
  if (!isIssueToday) {
    return role === 'highlights' ? '往期精选' : '更多往期内容';
  }
  const kinds = new Set();
  for (const art of Array.isArray(items) ? items : []) {
    const meta = getArticleEditionMeta(art, issue.date, today);
    if (meta && meta.originalKind) {
      kinds.add(meta.originalKind);
    } else if (art && art.contentKind === 'curated-knowledge') {
      kinds.add('curated-knowledge');
    } else {
      kinds.add('news');
    }
  }
  const hasNews = kinds.has('news');
  const hasKnowledge = kinds.has('curated-knowledge');
  if (hasKnowledge && !hasNews) {
    return role === 'highlights' ? '本期新选·知识' : '更多本期知识';
  }
  if (hasKnowledge && hasNews) {
    return role === 'highlights' ? '本期精选' : '更多本期内容';
  }
  return role === 'highlights' ? '今日精选' : '更多今日新闻';
}

function isIssueDateCached(dateStr) {
  for (const cached of state.issueCache.values()) {
    if (cached && cached.issue && cached.issue.date === dateStr) return true;
  }
  return false;
}

function loadColumnBackfillIfNeeded(categoryKey, issue, today, { forceRetry = false } = {}) {
  if (!categoryKey || typeof fetch !== 'function') return Promise.resolve();
  const cacheKey = getBackfillCacheKey(categoryKey, issue, today);
  const existing = state.backfillScanCache.get(cacheKey);
  if (existing && existing.state === 'loading') {
    return existing.promise || Promise.resolve();
  }
  if (!forceRetry && existing && (existing.state === 'done' || existing.state === 'partial' || existing.state === 'failed')) {
    return existing.promise || Promise.resolve();
  }
  const prevRetries = existing ? (existing.retries || 0) : 0;
  if (forceRetry) {
    if (!existing || (existing.state !== 'failed' && existing.state !== 'partial')) {
      return Promise.resolve();
    }
    if (prevRetries >= MAX_BACKFILL_RETRIES) {
      return Promise.resolve();
    }
  }
  const nextRetries = forceRetry ? prevRetries + 1 : prevRetries;
  const runToken = ++state.backfillScanSeq;
  const isCurrentRun = () => {
    const cur = state.backfillScanCache.get(cacheKey);
    return Boolean(cur && cur.token === runToken);
  };
  const entryState = {
    state: 'loading',
    scanned: 0,
    totalCandidates: 0,
    retries: nextRetries,
    token: runToken,
    promise: null,
  };
  state.backfillScanCache.set(cacheKey, entryState);

  const run = (async () => {
    try {
      if (state.archives === null || (forceRetry && state.archivesError)) {
        state.archivesError = null;
        await loadArchives();
      } else if (state.archivesLoading) {
        for (let i = 0; i < 20 && state.archivesLoading; i += 1) {
          await new Promise((r) => setTimeout(r, 25));
        }
      }
      if (!isCurrentRun()) return;
      if (state.archivesError || !Array.isArray(state.archives)) {
        state.backfillScanCache.set(cacheKey, {
          state: 'failed',
          scanned: 0,
          totalCandidates: 0,
          retries: nextRetries,
          token: runToken,
        });
        return;
      }
      const candidates = state.archives
        .filter((e) => e && isValidCalendarDate(e.date) && e.date < today && e.date !== (issue && issue.date) && ARCHIVE_ISSUE_RE.test(e.path))
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

      const limit = Math.min(MAX_BACKFILL_SCAN_ISSUES, candidates.length);
      let scanned = 0;
      let foundUnread = 0;
      let hadFetchError = false;

      for (let i = 0; i < limit; i += 1) {
        if (!isCurrentRun()) return;
        const entry = candidates[i];
        scanned += 1;
        let cachedIssue = null;
        for (const c of state.issueCache.values()) {
          if (c && c.issue && c.issue.date === entry.date) {
            cachedIssue = c.issue;
            break;
          }
        }
        if (!cachedIssue) {
          try {
            const response = await fetchDataResponseStrict(entry.path);
            const rawBytes = await response.arrayBuffer();
            const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
            const loaded = validateIssue(raw);
            if (raw.schemaVersion === 1 && raw.id === loaded.id && raw.revision === loaded.revision &&
                await verifyPrivateTrial(loaded, rawBytes)) {
              verifiedPrivateTrials.add(loaded);
            }
            if (!isCurrentRun()) return;
            if (isIssueReadableForEdition(loaded) && isValidCalendarDate(loaded.date) && loaded.date < today) {
              state.issueCache.set(loaded.id, { issue: loaded, path: entry.path });
              cachedIssue = loaded;
            }
          } catch {
            hadFetchError = true;
          }
        }
        if (!isCurrentRun()) return;
        if (cachedIssue && Array.isArray(cachedIssue.articles)) {
          const unreadMatches = cachedIssue.articles.filter(
            (a) => a && a.category === categoryKey && !isRead(cachedIssue, a.id)
          ).length;
          foundUnread += unreadMatches;
          if (foundUnread >= 2) break;
        }
      }

      if (!isCurrentRun()) return;
      const finalState = hadFetchError && foundUnread === 0
        ? 'failed'
        : scanned < candidates.length && foundUnread < 2
        ? 'partial'
        : 'done';
      state.backfillScanCache.set(cacheKey, {
        state: finalState,
        scanned,
        totalCandidates: candidates.length,
        retries: nextRetries,
        token: runToken,
      });
    } catch {
      if (isCurrentRun()) {
        state.backfillScanCache.set(cacheKey, {
          state: 'failed',
          scanned: 0,
          totalCandidates: 0,
          retries: nextRetries,
          token: runToken,
        });
      }
    } finally {
      if (isCurrentRun()) {
        const currentCat = state.route.view === 'tab' ? categoryForTab(state.route.tab) : null;
        if (currentCat && currentCat.key === categoryKey) {
          render(false);
        }
      }
    }
  })();

  entryState.promise = run;
  return run;
}

function computeEditionCoverageProjection(issue, today) {
  const core = getEditionCore();
  if (!core) return null;
  const cols = core.regularColumns;
  const readableIssue = isIssueReadableForEdition(issue) && isValidCalendarDate(issue.date) && issue.date <= today ? issue : null;
  const history = getValidatedLoadedHistoryIssues(today, readableIssue);
  const background = getValidatedBackgroundList();
  try {
    const cov = core.coverageView({
      issue: readableIssue || undefined,
      today,
      history,
      background,
    });
    const countCols = (counts) => cols.filter((k) => counts[k] > 0).length;
    const newsCount = countCols(cov.newsCoverage);
    const newContentCount = countCols(cov.newContentCoverage);
    const availableCount = countCols(cov.availableCoverage);
    const missingColumns = cols.filter((k) => !(cov.newContentCoverage[k] > 0));
    const unknown = getEditionUnknownFlags(today, readableIssue);
    return {
      columns: cols,
      denominator: cols.length,
      newsCoverage: cov.newsCoverage,
      newContentCoverage: cov.newContentCoverage,
      availableCoverage: cov.availableCoverage,
      newsCount,
      newContentCount,
      availableCount,
      missingColumns,
      unknown,
      summaryText: `新内容${newContentCount}/${cols.length} · 其中新闻${newsCount}/${cols.length}`,
    };
  } catch {
    return null;
  }
}

function getArticleEditionMeta(article, issueDate, today) {
  if (!article || article.category === 'deep') return null;
  const core = getEditionCore();
  if (!core) return null;
  if (!isValidCalendarDate(issueDate) || !isValidCalendarDate(today) || issueDate > today) return null;
  try {
    return core.contentView(article, issueDate, today);
  } catch {
    return null;
  }
}

function buildArticleEditionBadges(article, issueDate, today) {
  const meta = getArticleEditionMeta(article, issueDate, today);
  if (!meta) return null;
  const kindCls =
    meta.kind === 'archive'
      ? 'is-archive'
      : meta.kind === 'curated-knowledge'
      ? 'is-knowledge'
      : 'is-news';
  return el('span', { className: 'edition-badge-row' }, [
    el('span', { className: `edition-kind-pill ${kindCls}`, textContent: meta.label }),
    meta.originalLabel
      ? el('span', { className: 'edition-original-date', textContent: meta.originalLabel })
      : null,
  ]);
}

/**
 * Same-column fallback fill when today's issue has 0 items for a column.
 * - Uses ONLY already-loaded validated history issues + already-loaded background items.
 * - Never prefetches all history.
 * - Same column only, unread first, history max 2, background max 2, total <= 3.
 * - Never duplicates today's article IDs.
 * - Never masquerades old dates as today.
 */
function getColumnBackfillItems(categoryKey, issue, today) {
  const currentIds = new Set(
    issue && Array.isArray(issue.articles) ? issue.articles.map((a) => a.id).filter(Boolean) : []
  );
  const core = getEditionCore();
  const historyCandidates = [];
  const loadedHistory = getValidatedLoadedHistoryIssues(today, issue);
  for (const histIssue of loadedHistory) {
    if (histIssue.date >= today) continue;
    for (const art of histIssue.articles) {
      if (art.category !== categoryKey || art.category === 'deep') continue;
      if (currentIds.has(art.id)) continue;
      let label = `往期·${histIssue.date}`;
      let originalLabel = null;
      if (core) {
        try {
          const view = core.contentView(art, histIssue.date, today);
          label = view.label;
          originalLabel = view.originalLabel;
        } catch {
          // keep strict archive date label
        }
      }
      historyCandidates.push({
        type: 'history',
        issue: histIssue,
        article: art,
        date: histIssue.date,
        label,
        originalLabel,
        read: isRead(histIssue, art.id),
      });
    }
  }
  historyCandidates.sort((a, b) => {
    if (a.read !== b.read) return a.read ? 1 : -1;
    return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
  });

  const bgCandidates = [];
  if (state.backgroundState === 'ready') {
    for (const item of state.backgroundItems.values()) {
      const art = item && item.article;
      if (!art || art.category !== categoryKey) continue;
      if (currentIds.has(art.id)) continue;
      bgCandidates.push({
        type: 'background',
        item,
        article: art,
        date: item.originalEventAt || '',
        read: state.readIds.has(backgroundKey(art.id)),
      });
    }
    bgCandidates.sort((a, b) => (a.read === b.read ? 0 : a.read ? 1 : -1));
  }

  // Max 2 history, max 2 background, total <= 3 (prefer 1-2 history then up to 2 background within total 3)
  const pickedHistory = historyCandidates.slice(0, 2);
  const bgLimit = Math.min(2, Math.max(0, 3 - pickedHistory.length));
  const pickedBg = bgCandidates.slice(0, bgLimit);
  const unknown = getEditionUnknownFlags(today, issue, categoryKey);

  return {
    historyItems: pickedHistory,
    backgroundItems: pickedBg,
    totalCount: pickedHistory.length + pickedBg.length,
    unknown,
  };
}

function renderColumnBackfillSection(categoryKey, issue, today) {
  const { historyItems, backgroundItems, totalCount, unknown } = getColumnBackfillItems(categoryKey, issue, today);
  if (totalCount === 0) {
    if (unknown.historyUnknown || unknown.backgroundUnknown) {
      const reasons = [unknown.historyReason, unknown.backgroundReason].filter(Boolean).join('；');
      return el('section', { className: 'group-section backfill-unknown-section', 'aria-label': '往期与背景状态' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { className: 'group-title', textContent: '同栏往期与背景' }),
          el('span', { className: 'group-count', textContent: '未知' }),
        ]),
        el('div', { className: 'inset-group' }, [
          el('p', {
            className: 'row-empty-text',
            textContent: `${reasons || '部分历史或背景尚未加载'}，暂不作为确认 0 篇。可前往往期目录按需浏览。`,
          }),
          unknown.canRetry
            ? el('button', {
                type: 'button',
                className: 'secondary-btn backfill-retry-btn',
                textContent: unknown.scanState === 'failed' ? '重试近期往期' : '再查近期往期',
                onClick: () => {
                  loadColumnBackfillIfNeeded(categoryKey, issue, today, { forceRetry: true });
                },
              })
            : null,
        ]),
      ]);
    }
    return null;
  }

  const rows = [];
  for (const h of historyItems) {
    const meta = [h.article.region, formatReadingTime(h.article.readingMinutes), h.read ? '已读' : '']
      .filter(Boolean)
      .join(' · ');
    rows.push(
      el('div', { className: 'list-row' }, [
        el(
          'button',
          {
            type: 'button',
            className: `row-button is-top-align${h.read ? ' is-read' : ''}`,
            onClick: () => {
              const cached = state.issueCache.get(h.issue.id);
              const path = cached ? cached.path : `./data/issues/${h.issue.date}.json`;
              openArticle(h.issue, h.article.id, {
                resume: false,
                sequence: makeIssueSequence(h.issue, path, [h.article]),
              });
            },
          },
          [
            el('span', { className: 'row-main' }, [
              el('span', { className: 'edition-badge-row' }, [
                el('span', { className: 'edition-kind-pill is-archive', textContent: h.label }),
                h.originalLabel
                  ? el('span', { className: 'edition-original-date', textContent: h.originalLabel })
                  : null,
              ]),
              el('span', { className: 'row-title', textContent: h.article.title }),
              h.article.summary ? el('span', { className: 'row-summary', textContent: h.article.summary }) : null,
              meta ? el('span', { className: 'row-meta', textContent: meta }) : null,
            ]),
            makeChevronIcon(),
          ]
        ),
      ])
    );
  }
  for (const b of backgroundItems) {
    const art = b.article;
    const item = b.item;
    const meta = [art.region, formatReadingTime(art.readingMinutes), b.read ? '已读' : '']
      .filter(Boolean)
      .join(' · ');
    rows.push(
      el('div', { className: 'list-row' }, [
        el(
          'button',
          {
            type: 'button',
            className: `row-button is-top-align${b.read ? ' is-read' : ''}`,
            onClick: () => openBackground(art.id),
          },
          [
            el('span', { className: 'row-main' }, [
              el('span', { className: 'edition-badge-row' }, [
                el('span', {
                  className: 'edition-kind-pill is-background',
                  textContent: `${item.kind === 'historical' ? '历史事件' : '常青解读'} · 原事件 ${item.originalEventAt} · 非今日`,
                }),
              ]),
              el('span', { className: 'row-title', textContent: art.title }),
              art.summary ? el('span', { className: 'row-summary', textContent: art.summary }) : null,
              meta ? el('span', { className: 'row-meta', textContent: meta }) : null,
            ]),
            makeChevronIcon(),
          ]
        ),
      ])
    );
  }

  const headingText = historyItems.length === 0 ? BACKGROUND_LABEL : '同栏往期与背景（非今日）';
  return el('section', { className: 'group-section backfill-section', 'aria-label': headingText }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', textContent: headingText }),
      el('span', { className: 'group-count', textContent: `${totalCount} 篇` }),
    ]),
    el('div', { className: 'inset-group' }, rows),
  ]);
}

function buildEditionCoverageStrip(issue, today, cov) {
  if (!cov) return null;
  const hasUnknown = cov.unknown.historyUnknown || cov.unknown.backgroundUnknown;
  const missingCount = cov.missingColumns.length;
  const subParts = [`可读 ${cov.availableCount}/${cov.denominator}`];
  if (missingCount > 0 && hasUnknown) {
    subParts.push('缺栏补位所需的往期或背景暂未加载');
  }
  const missingDetails = missingCount > 0
    ? el('details', { className: 'coverage-missing-details' }, [
        el('summary', {
          className: 'coverage-missing-summary',
          textContent: `查看缺栏（${missingCount} 栏）`,
        }),
        el(
          'div',
          { className: 'coverage-missing-links' },
          cov.missingColumns.map((key) =>
            el('button', {
              type: 'button',
              className: 'coverage-missing-btn',
              textContent: categoryLabel(key),
              onClick: () => navigateToTab(`category/${key}`),
            })
          )
        ),
      ])
    : null;

  return el('section', { className: 'edition-coverage-strip', 'aria-label': '本期六栏覆盖' }, [
    el('div', { className: 'edition-coverage-main' }, [
      el('span', { className: 'edition-coverage-headline', textContent: cov.summaryText }),
      el('span', { className: 'edition-coverage-sub', textContent: subParts.join(' · ') }),
    ]),
    missingDetails,
  ]);
}

function formatTenMinRouteHintText(issue) {
  if (!issue) return '当前暂无可排定的 10 分钟路线。';
  const deepInfo = getCurrentDeepForRoute(issue);
  const route = computeStableReadingRoute(issue, deepInfo, TEN_MIN_ROUTE_BUDGET);
  if (route.items.length === 0) {
    if (route.deepStatus === 'loading') return '10 分钟路线：当期深读加载中，暂无可计入时长的内容。';
    if (route.deepStatus === 'missing') return '10 分钟路线：当期深读暂无可用内容，且本期常规无有效时长条目。';
    return '当前暂无可排定的 10 分钟路线。';
  }
  const deepItem = route.items.find((it) => it.kind === 'deep');
  const regItems = route.items.filter((it) => it.kind === 'article');
  const regMins = regItems.reduce((sum, it) => sum + it.minutes, 0);
  if (route.singleDeepOverBudget && deepItem) {
    return `当前 10 分钟路线：单篇深读（预计 ${deepItem.minutes} 分钟，超过 10 分钟预算）。`;
  }
  if (deepItem && regItems.length > 0) {
    return `当前 10 分钟路线：深读 ${deepItem.minutes} 分钟 + 常规 ${regItems.length} 篇（${regMins} 分钟），预计共 ${route.totalMinutes} 分钟。`;
  }
  if (deepItem) {
    return `当前 10 分钟路线：深读 ${deepItem.minutes} 分钟（预计共 ${route.totalMinutes} 分钟）。`;
  }
  const prefix = route.deepStatus === 'loading'
    ? '当期深读加载中；'
    : (route.deepStatus === 'missing' ? '当期深读暂无可用内容；' : (route.deepStatus === 'invalid-duration' ? '当期深读时长无效未计入；' : ''));
  return `当前 10 分钟路线：${prefix}常规 ${regItems.length} 篇（预计共 ${route.totalMinutes} 分钟）。`;
}

function buildRouteSummaryHint() {
  if (state.readingMode === 'full-news') {
    return el('p', {
      className: 'reading-route-hint',
      textContent: '完整新闻路线：聚焦本期常规头条与全部已审精选。',
    });
  }
  if (state.readingMode === 'explore') {
    return el('p', {
      className: 'reading-route-hint',
      textContent: '自由探索：展开其余本期内容、六栏目录、书架与已核验认知。',
    });
  }
  return el('p', {
    className: 'reading-route-hint',
    textContent: formatTenMinRouteHintText(state.activeIssue),
  });
}

function buildReadingModeSwitch() {
  return el('div', { className: 'reading-mode-bar', role: 'group', 'aria-label': '首页阅读模式' }, [
    el('button', {
      type: 'button',
      className: `reading-mode-btn${state.readingMode === 'ten-min' ? ' is-active' : ''}`,
      'aria-pressed': String(state.readingMode === 'ten-min'),
      textContent: '十分钟模式',
      onClick: () => {
        if (state.readingMode === 'ten-min') return;
        state.readingMode = 'ten-min';
        announce('已切换至十分钟模式');
        render(true);
      },
    }),
    el('button', {
      type: 'button',
      className: `reading-mode-btn${state.readingMode === 'full-news' ? ' is-active' : ''}`,
      'aria-pressed': String(state.readingMode === 'full-news'),
      textContent: '完整新闻',
      onClick: () => {
        if (state.readingMode === 'full-news') return;
        state.readingMode = 'full-news';
        announce('已切换至完整新闻路线');
        render(true);
      },
    }),
    el('button', {
      type: 'button',
      className: `reading-mode-btn${state.readingMode === 'explore' ? ' is-active' : ''}`,
      'aria-pressed': String(state.readingMode === 'explore'),
      textContent: '探索模式',
      onClick: () => {
        if (state.readingMode === 'explore') return;
        state.readingMode = 'explore';
        announce('已切换至探索模式');
        render(true);
      },
    }),
  ]);
}

function buildCognitionCard(issue, projection) {
  const cog = projection && projection.cognition;
  if (!cog || !cog.question || !cog.answer) return null;
  const kindLabel = cog.answer.kind === 'fact' ? '已核验事实' : '编辑分析';
  const sources = Array.isArray(cog.answer.sources) ? cog.answer.sources : [];
  return el('section', { className: 'group-section cognition-section', 'aria-label': '今日认知' }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', textContent: '今日认知' }),
      el('span', { className: 'group-count', textContent: '思考一刻' }),
    ]),
    el('details', { className: 'cognition-card', open: state.readingMode === 'explore' ? true : undefined }, [
      el('summary', { className: 'cognition-summary' }, [
        el('span', { className: 'cognition-question', textContent: cog.question }),
        el('span', { className: 'cognition-hint', textContent: '展开查看解答与依据' }),
      ]),
      el('div', { className: 'cognition-answer' }, [
        el('span', { className: `book-point-kind ${cog.answer.kind === 'fact' ? 'is-fact' : 'is-editorial'}`, textContent: kindLabel }),
        el('p', { className: 'cognition-answer-text', textContent: cog.answer.text }),
        sources.length > 0
          ? el('div', { className: 'cognition-sources' }, sources.map((src) =>
              /^https:\/\//.test(src.canonicalUrl || '')
                ? el('a', {
                    className: 'source-link',
                    href: src.canonicalUrl,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    textContent: src.title || src.publisher || src.canonicalUrl,
                  })
                : null
            ))
          : null,
        el('button', {
          type: 'button',
          className: 'secondary-btn cognition-origin-btn',
          textContent: '查看原文',
          onClick: () => openArticle(issue, cog.answer.articleId, {
            resume: false,
            sequence: makeIssueSequence(issue, CURRENT_DATA_PATH, issue.articles.filter((a) => a.id === cog.answer.articleId)),
          }),
        }),
      ]),
    ]),
  ]);
}

function buildIssueCover(issue, highlights, coverMedia) {
  const lead = extractCoverLead(issue, highlights);
  const metaBits = [
    formatDateLabel(issue.date),
    formatReadingTime(issue.readingMinutes),
  ].filter(Boolean);

  const coverEl = el('section', {
    className: `issue-cover${coverMedia ? ' has-media' : ' is-typo-editorial'}`,
    'aria-label': '本期封面',
  });

  if (coverMedia) {
    const fig = buildMediaFigure(coverMedia, { variant: 'cover', eager: true, showCaption: true });
    if (fig) coverEl.appendChild(fig);
  }

  coverEl.appendChild(
    el('div', { className: 'issue-cover-body' }, [
      el('div', { className: 'issue-cover-meta' }, [
        el('span', { className: 'issue-cover-kicker', textContent: '每日导读' }),
        metaBits.length > 0
          ? el('span', { className: 'issue-cover-id', textContent: metaBits.join(' · ') })
          : null,
      ]),
      lead ? el('p', { className: 'issue-cover-lead', textContent: lead }) : null,
    ])
  );

  return coverEl;
}

/* ── Today View (Anti-duplication HIG digest) ── */

function buildRowSignificance(article) {
  return article.significance ? el('span', { className: 'category-significance' }, [
    el('span', { className: 'significance-label', textContent: '为何重要：' }),
    el('span', { textContent: article.significance }),
  ]) : null;
}

function buildTodayDeepLeadSection() {
  const status = state.deepState;
  const todayDay = status === 'today' ? state.deepTodayDay : null;
  const hasHistory = Array.isArray(state.deepDays) && state.deepDays.length > 0;
  const latestHistory = hasHistory ? state.deepDays[0] : null;

  if (status === 'today' && todayDay && todayDay.article) {
    const art = todayDay.article;
    const read = isDeepRead(todayDay.date, art.id);
    const savedY = getDeepSavedScrollY(todayDay.date, todayDay.revision, art.id);
    const metaParts = [
      formatDateLabel(todayDay.date),
      formatRegionLabel(art.region),
      formatReadingTime(art.readingMinutes),
      read ? '已读' : '',
    ].filter(Boolean);
    return el('section', { className: 'deep-lead-section', 'aria-label': '今日深读' }, [
      el('div', { className: 'deep-lead-card' }, [
        el('div', { className: 'deep-lead-eyebrow' }, [
          el('span', { textContent: '今日深度阅读' }),
          el('span', { className: 'deep-lead-meta', textContent: metaParts.join(' · ') }),
        ]),
        el('h2', { className: 'deep-lead-title', textContent: art.title }),
        art.summary ? el('p', { className: 'deep-lead-summary', textContent: art.summary }) : null,
        el('div', { className: 'deep-lead-actions' }, [
          el('button', {
            type: 'button',
            className: 'primary-btn',
            textContent: read ? '重读今日深读' : '开始深读',
            onClick: () => openDeep(todayDay.date, { resume: false, day: todayDay }),
          }),
          savedY > 0
            ? el('button', {
                type: 'button',
                className: 'secondary-btn',
                textContent: '继续深读',
                onClick: () => openDeep(todayDay.date, { resume: true, day: todayDay }),
              })
            : null,
          el('button', {
            type: 'button',
            className: 'secondary-btn',
            textContent: '全部深读',
            onClick: () => navigateToTab('deep'),
          }),
        ]),
      ]),
    ]);
  }

  if (status === 'not-updated') {
    return el('section', { className: 'deep-lead-section is-compact', 'aria-label': '今日深读状态' }, [
      el('div', { className: 'deep-lead-card is-empty is-compact' }, [
        el('span', {
          className: 'deep-lead-compact-text',
          textContent: hasHistory ? '深读 · 今日暂未更新 · 历史档案可读' : '深读 · 今日暂未更新',
        }),
        el('button', {
          type: 'button',
          className: 'deep-lead-compact-link',
          textContent: latestHistory ? `最近历史：${formatDateLabel(latestHistory.date)}` : '查看深读',
          onClick: () => latestHistory ? openDeep(latestHistory.date, { resume: false }) : navigateToTab('deep'),
        }),
      ]),
    ]);
  }

  if (status === 'failed') {
    return el('section', { className: 'deep-lead-section', 'aria-label': '今日深读状态' }, [
      el('div', { className: 'deep-lead-card is-failed', role: 'alert' }, [
        el('div', { className: 'deep-lead-eyebrow' }, [
          el('span', { textContent: '深度阅读' }),
          el('span', { className: 'deep-lead-meta', textContent: '加载失败' }),
        ]),
        el('p', {
          className: 'deep-lead-status-note',
          textContent: hasHistory
            ? '今日深读请求或摘要校验失败，已保留已验证历史列表。'
            : '独立深读加载失败，请重试；不影响新闻和书架阅读。',
        }),
        el('div', { className: 'deep-lead-actions' }, [
          el('button', {
            type: 'button',
            className: 'primary-btn',
            textContent: '重试深读',
            onClick: () => loadDeepIfNeeded({ force: true }),
          }),
          latestHistory
            ? el('button', {
                type: 'button',
                className: 'secondary-btn',
                textContent: '查看历史深读',
                onClick: () => navigateToTab('deep'),
              })
            : null,
        ]),
      ]),
    ]);
  }

  return el('section', { className: 'deep-lead-section', 'aria-label': '今日深读状态' }, [
    el('div', { className: 'deep-lead-card is-empty', 'aria-busy': 'true' }, [
      el('div', { className: 'deep-lead-eyebrow' }, [
        el('span', { textContent: '深度阅读' }),
        el('span', { className: 'deep-lead-meta', textContent: '正在加载…' }),
      ]),
      el('p', { className: 'deep-lead-status-note', textContent: '正在独立读取并校验今日深读数据。' }),
    ]),
  ]);
}

function renderDeepView() {
  if (state.deepState === 'idle' && typeof fetch === 'function') {
    loadDeepIfNeeded();
  }
  const { read, total } = computeDeepProgress();
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((read / total) * 100))) : 0;
  const fillEl = el('span', { className: 'reading-progress-fill' });
  if (fillEl.style) fillEl.style.width = `${pct}%`;

  const nodes = [
    buildLargeHeader('深读', {
      eyebrow: '独立日更 · 不计入新闻进度',
      subtitle: '围绕真实机制、案例与局限展开，深读不可被设置隐藏。',
    }),
  ];

  // Today status block (strictly distinguishes today / not-updated / failed / loading)
  nodes.push(buildTodayDeepLeadSection());

  // Compact secondary historical progress line (does not push first real deep title below the fold)
  nodes.push(
    el('div', { className: 'deep-progress-inline', 'aria-label': `深读已读 ${read} / ${total} 篇` }, [
      el('span', {
        className: 'deep-progress-inline-text',
        textContent: total > 0 ? `深读独立进度 · 档案已读 ${read} / ${total} · 不混入新闻进度` : '深读独立进度 · 暂无已验证档案',
      }),
    ])
  );

  // Theme filter chips (only from real loaded article.region values)
  const regionSet = new Set();
  for (const row of state.deepDays) {
    const cached = state.deepDayCache.get(row.date);
    const region = cached?.day?.article?.region;
    if (region) regionSet.add(region);
  }
  const regions = [...regionSet];
  if (regions.length >= 2) {
    const activeFilter = state.deepFilterRegion && regionSet.has(state.deepFilterRegion) ? state.deepFilterRegion : '';
    nodes.push(
      el('div', { className: 'deep-theme-filters', role: 'group', 'aria-label': '按真实主题筛选' }, [
        el('button', {
          type: 'button',
          className: `deep-theme-chip${activeFilter === '' ? ' is-active' : ''}`,
          'aria-pressed': String(activeFilter === ''),
          textContent: '全部',
          onClick: () => {
            state.deepFilterRegion = '';
            render(false);
          },
        }),
        ...regions.map((reg) => el('button', {
          type: 'button',
          className: `deep-theme-chip${activeFilter === reg ? ' is-active' : ''}`,
          'aria-pressed': String(activeFilter === reg),
          textContent: formatRegionLabel(reg),
          onClick: () => {
            state.deepFilterRegion = activeFilter === reg ? '' : reg;
            render(false);
          },
        })),
      ])
    );
  }

  // History archive list (exclude the exact today Deep row already shown in lead card to prevent duplicate display)
  const shownTodayDeepDate =
    state.deepState === 'today' && state.deepTodayDay && state.deepTodayDay.article
      ? state.deepTodayDay.date
      : '';
  const shownTodayDeepId =
    state.deepState === 'today' && state.deepTodayDay && state.deepTodayDay.article
      ? state.deepTodayDay.article.id
      : '';
  const activeRegion = state.deepFilterRegion && regionSet.has(state.deepFilterRegion) ? state.deepFilterRegion : '';
  const visibleDays = state.deepDays.filter((row) => {
    if (shownTodayDeepDate && row.date === shownTodayDeepDate && row.articleId === shownTodayDeepId) {
      return false;
    }
    if (!activeRegion) return true;
    return state.deepDayCache.get(row.date)?.day?.article?.region === activeRegion;
  });

  if (visibleDays.length > 0) {
    nodes.push(
      el('section', { className: 'group-section', 'aria-label': '深读历史档案' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { className: 'group-title', textContent: '历史深读档案' }),
          el('span', { className: 'group-count', textContent: `${visibleDays.length} 篇` }),
        ]),
        el('div', { className: 'inset-group' }, visibleDays.map((row) => {
          const cachedDay = state.deepDayCache.get(row.date)?.day || null;
          const isToday = state.deepState === 'today' && state.deepTodayDay?.date === row.date;
          const readItem = isDeepRead(row.date, row.articleId);
          const savedItem = isDeepSaved(row.date, row.articleId);
          const meta = [
            isToday ? '今日' : '历史',
            formatRevisionLabel(row.revision),
            formatRegionLabel(cachedDay?.article?.region),
            cachedDay?.article?.readingMinutes ? formatReadingTime(cachedDay.article.readingMinutes) : '',
            readItem ? '已读' : '',
            savedItem ? '已收藏' : '',
          ].filter(Boolean).join(' · ');
          const titleText = cachedDay?.article?.title || `${formatDateLabel(row.date)} 深读`;
          const savedY = getDeepSavedScrollY(row.date, row.revision, row.articleId);
          return el('div', { className: 'list-row' }, [
            el('button', {
              type: 'button',
              className: `row-button${readItem ? ' is-read' : ''}`,
              onClick: () => openDeep(row.date, { resume: false, day: cachedDay }),
            }, [
              el('span', { className: 'row-main' }, [
                el('span', { className: 'row-meta', textContent: `${formatDateLabel(row.date)} · ${meta}` }),
                el('span', { className: 'row-title', textContent: titleText }),
                cachedDay?.article?.summary
                  ? el('span', { className: 'row-summary', textContent: cachedDay.article.summary })
                  : null,
              ]),
              makeChevronIcon(),
            ]),
            savedY > 0
              ? el('div', { className: 'deep-lead-actions' }, [
                  el('button', {
                    type: 'button',
                    className: 'secondary-btn',
                    textContent: '继续深读',
                    onClick: () => openDeep(row.date, { resume: true, day: cachedDay }),
                  }),
                ])
              : null,
          ]);
        })),
      ])
    );
  }

  // Legacy embedded deep article compatibility entry
  const legacyDeep = state.currentIssue?.articles?.find((a) => a.category === 'deep');
  if (legacyDeep && !state.deepDays.some((row) => row.articleId === legacyDeep.id)) {
    const legacyRead = isRead(state.currentIssue, legacyDeep.id);
    nodes.push(
      el('section', { className: 'group-section', 'aria-label': '旧刊内嵌深读兼容入口' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { className: 'group-title', textContent: '旧刊内嵌深读' }),
          el('span', { className: 'group-count', textContent: '兼容保留' }),
        ]),
        el('div', { className: 'inset-group' }, [
          el('button', {
            type: 'button',
            className: `row-button${legacyRead ? ' is-read' : ''}`,
            onClick: () => openArticle(state.currentIssue, legacyDeep.id, {
              resume: false,
              sequence: makeIssueSequence(state.currentIssue, CURRENT_DATA_PATH, [legacyDeep]),
            }),
          }, [
            el('span', { className: 'row-main' }, [
              el('span', { className: 'row-meta', textContent: `${formatDateLabel(state.currentIssue.date)} · 旧刊路径${legacyRead ? ' · 已读' : ''}` }),
              el('span', { className: 'row-title', textContent: legacyDeep.title }),
            ]),
            makeChevronIcon(),
          ]),
        ]),
      ])
    );
  }

  return nodes;
}

function findDeepChecklistSectionIndex(sections) {
  if (!Array.isArray(sections) || sections.length === 0) return -1;
  const idx = sections.findIndex((s) => s && typeof s.heading === 'string' && /判断清单|行动清单|带走.*方法|方法清单/.test(s.heading));
  if (idx >= 0) return idx;
  return sections.findIndex((s) => s && typeof s.heading === 'string' && /机制与判断|核心总结/.test(s.heading));
}

function buildDeepTakeawayCard(art, issue) {
  if (!art || art.category !== 'deep') return null;
  const sections = Array.isArray(art.sections) ? art.sections : [];
  const idx = findDeepChecklistSectionIndex(sections);
  if (idx < 0) return null;
  const sec = sections[idx];
  if (!sec || typeof sec.text !== 'string' || !sec.text.trim()) return null;
  const isSynthetic = Boolean(issue && issue.status === 'synthetic');
  // Quote verbatim from the reviewed section (never invent or rewrite a summary).
  const excerpt = sec.text.trim().length > 220 ? `${sec.text.trim().slice(0, 220)}…` : sec.text.trim();
  return el('aside', { className: 'deep-takeaway-card', 'aria-label': '带走一个方法' }, [
    el('div', { className: 'deep-takeaway-eyebrow' }, [
      el('span', { className: 'deep-takeaway-kicker', textContent: '带走一个方法' }),
      isSynthetic
        ? el('span', { className: 'draft-pill', textContent: '虚构示例 · 非真实结论' })
        : null,
    ]),
    sec.heading ? el('p', { className: 'deep-takeaway-heading', textContent: sec.heading }) : null,
    el('p', { className: 'deep-takeaway-text', textContent: excerpt }),
    el('div', { className: 'deep-takeaway-actions' }, [
      el('button', {
        type: 'button',
        className: 'secondary-btn deep-takeaway-jump-btn',
        textContent: '跳至该已审段落',
        onClick: () => {
          const target = document.getElementById(`sec-${idx}`);
          if (target && typeof target.scrollIntoView === 'function') {
            target.scrollIntoView({ behavior: getScrollBehavior(), block: 'start' });
          }
        },
      }),
      issue && isValidCalendarDate(issue.date) && Number.isSafeInteger(issue.revision) && issue.revision >= 1 && TAKEAWAY_ID_RE.test(art.id || '')
        ? (() => {
            const ptr = { type: 'deep', date: issue.date, id: art.id, revision: issue.revision, sectionIndex: idx };
            const saved = isTakeawaySaved(ptr);
            return el('button', {
              type: 'button',
              className: `secondary-btn toolbox-save-btn${saved ? ' is-active' : ''}`,
              'aria-pressed': String(saved),
              textContent: saved ? '已存工具箱' : '保存到工具箱',
              onClick: () => {
                toggleTakeaway(ptr);
                render(false);
              },
            });
          })()
        : null,
    ]),
  ]);
}

function renderDeepDetailView() {
  const date = state.route.deepDate;
  const cached = date ? state.deepDayCache.get(date) : null;
  if (!cached || cached.state === 'loading') {
    if (date && !cached && typeof fetch === 'function') loadDeepDayIfNeeded(date);
    return [buildStateCard('正在读取深读…', '正在按日期校验本地深读原始字节摘要，请稍候。')];
  }
  if (cached.state === 'not-updated') {
    return [buildStateCard(
      '该日暂无深读',
      `${formatDateLabel(date)} 未收录已审核的独立深读稿件，不以其他日期替代。`,
      [el('button', { type: 'button', className: 'secondary-btn', textContent: '返回深读列表', onClick: () => goBackFromDeep() })]
    )];
  }
  if (cached.state === 'failed' || !cached.day || !cached.day.article) {
    return [buildStateCard(
      '深读加载失败',
      '请求失败、日期异常或摘要校验未通过，请重试。',
      [
        el('button', { type: 'button', className: 'primary-btn', textContent: '重试', onClick: () => loadDeepDayIfNeeded(date, { force: true }) }),
        el('button', { type: 'button', className: 'secondary-btn', textContent: '返回深读列表', onClick: () => goBackFromDeep() }),
      ],
      true
    )];
  }

  const day = cached.day;
  const art = day.article;
  const read = isDeepRead(day.date, art.id);
  const saved = isDeepSaved(day.date, art.id);
  const isToday = day.date === beijingToday();
  const pseudoIssue = { id: day.date, date: day.date, revision: day.revision, status: 'published', articles: [art] };
  const details = renderArticleDetails(art, { issue: pseudoIssue });
  const checklistIdx = findDeepChecklistSectionIndex(art.sections);

  return [
    el('article', { className: 'article-shell' }, [
      el('div', { className: 'article-eyebrow' }, [
        el('span', { className: 'article-cat-label', textContent: isToday ? '今日深读' : '历史深读' }),
        el('span', { className: 'row-meta', textContent: [formatDateLabel(day.date), formatRevisionLabel(day.revision), formatRegionLabel(art.region)].filter(Boolean).join(' · ') }),
      ]),
      el('div', { className: 'deep-detail-actions' }, [
        el('button', {
          type: 'button',
          className: read ? 'secondary-btn is-active' : 'primary-btn',
          'aria-pressed': String(read),
          textContent: read ? '已读（点击取消）' : '标记为已读',
          onClick: () => {
            toggleDeepRead(day);
            render(false);
          },
        }),
        el('button', {
          type: 'button',
          className: 'secondary-btn',
          'aria-pressed': String(saved),
          textContent: saved ? '已收藏' : '收藏深读',
          onClick: () => {
            toggleDeepSaved(day);
            render(false);
          },
        }),
        checklistIdx >= 0
          ? el('button', {
              type: 'button',
              className: 'secondary-btn deep-checklist-jump-btn',
              textContent: '跳至判断清单',
              onClick: () => {
                const target = document.getElementById(`sec-${checklistIdx}`);
                if (target && typeof target.scrollIntoView === 'function') {
                  target.scrollIntoView({ behavior: getScrollBehavior(), block: 'start' });
                }
              },
            })
          : null,
        buildShareButton({
          title: art.title,
          hash: `#deep/${day.date}`,
          status: pseudoIssue.status,
        }),
      ]),
      (() => {
        if (wm120State.mediaIndexState !== 'ready') return null;
        const deepRow = resolveArticleMediaV1({
          scope: 'deep',
          date: day.date,
          issueId: null,
          revision: day.revision,
          articleId: art.id,
        });
        const isSyntheticContext = state.currentIssue && state.currentIssue.status === 'synthetic';
        const allowDeepExternalLinks = !isSyntheticContext && (
          day.status === 'draft' ||
          day.status === 'published' ||
          (day.status === undefined &&
            art.verificationStatus === 'verified' &&
            typeof day.reviewedAt === 'string' && day.reviewedAt.length > 0 &&
            typeof day.releasedAt === 'string' && day.releasedAt.length > 0)
        );
        const deepMedia = deepRow ? articleMediaV1ToFigureModel(deepRow, allowDeepExternalLinks) : null;
        return deepMedia ? buildMediaFigure(deepMedia, { variant: 'detail', eager: true, showCaption: true }) : null;
      })(),
      ...details,
      buildDeepRelatedSection(day),
    ]),
  ];
}

const TEN_MIN_ROUTE_BUDGET = 10;

function validReadingMinutes(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function getCurrentDeepForRoute(issue) {
  if (state.deepState === 'idle' || state.deepState === 'loading') {
    return { status: 'loading', day: null };
  }
  if (state.deepState === 'failed' || state.deepState === 'not-updated' || state.deepState === 'unavailable') {
    return { status: 'missing', day: null };
  }
  const idxDays = Array.isArray(state.deepDays) ? state.deepDays : [];
  const match = idxDays.find((d) => d && issue && d.date === issue.date);
  if (!match) {
    return { status: 'missing', day: null };
  }
  const cached = state.deepDayCache.get(match.date);
  if (!cached || cached.state === 'loading' || cached.state === 'idle') {
    return { status: 'loading', day: null };
  }
  if (cached.state !== 'ready' || !cached.day || !cached.day.article) {
    return { status: 'missing', day: null };
  }
  return { status: 'ready', day: cached.day };
}

function computeStableReadingRoute(issue, deepInfo, budget = TEN_MIN_ROUTE_BUDGET) {
  const items = [];
  let totalMinutes = 0;
  let invalidDurationCount = 0;
  let singleDeepOverBudget = false;
  let deepStatus = deepInfo ? deepInfo.status : 'missing';

  if (deepInfo && deepInfo.status === 'ready' && deepInfo.day && deepInfo.day.article) {
    const deepDay = deepInfo.day;
    const deepMins = validReadingMinutes(deepDay.article.readingMinutes);
    if (deepMins === null) {
      deepStatus = 'invalid-duration';
      invalidDurationCount += 1;
    } else {
      items.push({
        kind: 'deep',
        id: deepDay.article.id,
        date: deepDay.date,
        revision: deepDay.revision,
        title: deepDay.article.title,
        minutes: deepMins,
      });
      totalMinutes = deepMins;
      if (deepMins > budget) {
        singleDeepOverBudget = true;
      }
    }
  }

  if (!singleDeepOverBudget && issue && Array.isArray(issue.articles)) {
    const regularArticles = issue.articles.filter((a) => a && a.category !== 'deep');
    for (const art of regularArticles) {
      const mins = validReadingMinutes(art.readingMinutes);
      if (mins === null) {
        invalidDurationCount += 1;
        continue;
      }
      if (totalMinutes + mins <= budget) {
        items.push({
          kind: 'article',
          id: art.id,
          date: issue.date,
          category: art.category,
          title: art.title,
          minutes: mins,
        });
        totalMinutes += mins;
      }
    }
  }

  return {
    budget,
    issueDate: issue?.date || '',
    items,
    totalMinutes,
    deepStatus,
    singleDeepOverBudget,
    invalidDurationCount,
  };
}

function isRouteItemRead(issue, item) {
  if (!item) return false;
  if (item.kind === 'deep') return isDeepRead(item.date, item.id);
  return isRead(issue, item.id);
}

function hasSavedRoutePosition(issue, item) {
  if (!item) return false;
  if (item.kind === 'deep') return getDeepSavedScrollY(item.date, item.revision, item.id) > 0;
  const key = articlePositionKey(issue, state.activeIssuePath, item.id);
  const saved = key ? state.readingPositions.get(key) : null;
  return Boolean(saved && Number.isFinite(saved.scrollY) && saved.scrollY > 0);
}

function buildReadingRouteCapsule(issue, isArchive) {
  if (isArchive || !issue) return null;
  const deepInfo = getCurrentDeepForRoute(issue);
  const route = computeStableReadingRoute(issue, deepInfo, TEN_MIN_ROUTE_BUDGET);
  const regular = computeRegularProgress(issue);
  const readCount = route.items.filter((it) => isRouteItemRead(issue, it)).length;
  const totalCount = route.items.length;
  const allDone = totalCount > 0 && readCount === totalCount;
  const nextUnread = route.items.find((it) => !isRouteItemRead(issue, it)) || null;
  const hasResume = nextUnread ? hasSavedRoutePosition(issue, nextUnread) : false;

  const statusHints = [];
  if (route.deepStatus === 'loading') statusHints.push('当期深读加载中');
  else if (route.deepStatus === 'missing') statusHints.push('当期深读暂无可用内容');
  else if (route.deepStatus === 'invalid-duration') statusHints.push('深读时长无效，未计入路线');
  if (route.singleDeepOverBudget) statusHints.push('单篇深读超过 10 分钟');
  if (route.invalidDurationCount > 0 && route.deepStatus !== 'invalid-duration') {
    statusHints.push(`${route.invalidDurationCount} 篇时长无效未纳入`);
  }

  const etaText = totalCount > 0 ? `预计 ${route.totalMinutes} 分钟` : '暂无可排定路线';
  const progressText = totalCount > 0 ? `${readCount}/${totalCount} 已读` : '0/0 已读';
  const regularText = `常规全刊 ${regular.read}/${regular.total}`;

  const routeRegularIds = new Set(route.items.filter((it) => it.kind === 'article').map((it) => it.id));
  const routeRegularArticles = Array.isArray(issue.articles)
    ? issue.articles.filter((a) => a && routeRegularIds.has(a.id))
    : [];
  const routeRegularSequence = makeIssueSequence(issue, state.activeIssuePath, routeRegularArticles);

  return el('section', {
    className: `reading-route-capsule${allDone ? ' is-complete' : ''}`,
    'aria-label': '今日阅读路线',
    'data-route-minutes': String(route.totalMinutes),
    'data-route-total': String(totalCount),
    'data-route-read': String(readCount),
    'data-deep-status': route.deepStatus,
  }, [
    el('div', { className: 'route-capsule-top' }, [
      el('div', { className: 'route-capsule-heading' }, [
        el('span', { className: 'route-capsule-title', textContent: '今日阅读路线' }),
        el('span', { className: 'route-capsule-eta', textContent: etaText }),
      ]),
      el('div', { className: 'route-capsule-stats' }, [
        el('strong', { className: 'route-capsule-progress', textContent: progressText }),
        el('span', { className: 'route-capsule-regular', textContent: regularText }),
      ]),
    ]),
    statusHints.length > 0
      ? el('p', { className: 'route-capsule-hint', textContent: statusHints.join(' · ') })
      : null,
    totalCount > 0
      ? el('div', { className: 'route-capsule-items' }, route.items.map((item) => {
          const done = isRouteItemRead(issue, item);
          const itemLabel = item.kind === 'deep' ? '深读' : categoryLabel(item.category);
          return el('button', {
            type: 'button',
            className: `route-capsule-item${done ? ' is-read' : ''}`,
            onClick: () => {
              if (item.kind === 'deep') {
                openDeep(item.date, { resume: false });
              } else {
                openArticle(issue, item.id, { resume: false, sequence: routeRegularSequence });
              }
            },
          }, [
            el('span', { className: 'route-item-badge', textContent: done ? '已读' : itemLabel }),
            el('span', { className: 'route-item-title', textContent: item.title }),
            el('span', { className: 'route-item-min', textContent: `${item.minutes} 分钟` }),
          ]);
        }))
      : null,
    allDone
      ? el('p', { className: 'route-capsule-done', textContent: '今日路线已完成。你可以继续浏览常规全刊或书架。' })
      : nextUnread
        ? el('div', { className: 'route-capsule-actions' }, [
            el('button', {
              type: 'button',
              className: 'primary-btn route-continue-btn',
              textContent: hasResume ? '继续阅读' : '继续未读',
              onClick: () => {
                if (nextUnread.kind === 'deep') {
                  openDeep(nextUnread.date, { resume: hasResume });
                } else {
                  openArticle(issue, nextUnread.id, { resume: hasResume, sequence: routeRegularSequence });
                }
              },
            }),
          ])
        : null,
  ]);
}

function renderTodayView(issue) {
  syncEditionDayRollover();
  const today = beijingToday();
  const isArchive = state.activeIssuePath !== CURRENT_DATA_PATH && !isSameIssueAsCurrent(issue);
  const projection = !isArchive ? getReadingProjection(issue) : null;
  const editionCov = !isArchive ? computeEditionCoverageProjection(issue, today) : null;
  const eyebrowParts = [isArchive ? formatDateLabel(issue.date) : formatShortBeijingDate(today)];
  if (!isArchive && issue.date && issue.date !== today) {
    eyebrowParts.push(`刊期 ${formatDateLabel(issue.date)}`);
  }
  const totalRt = formatReadingTime(issue.readingMinutes);
  if (totalRt) eyebrowParts.push(totalRt);
  const issuedBeijing = !isArchive ? formatIssuedAtBeijing(issue.publishedAt) : '';
  if (issuedBeijing) eyebrowParts.push(`签发于 ${issuedBeijing}`);

  const nodes = [];
  if (!isArchive) {
    const status = issueDisplayStatus(issue);
    const statusPill = status && status !== 'published' ? buildStatusPill(status) : null;
    const mastheadEl = el('div', { className: 'magazine-masthead', 'aria-label': '世界杂志刊头' }, [
      el('div', { className: 'masthead-brand-row' }, [
        el('span', { className: 'masthead-wordmark', textContent: 'WORLD.' }),
        el('span', { className: 'masthead-tagline', textContent: '每日全球杂志' }),
      ]),
      el('div', { className: 'masthead-meta-row' }, [
        el('span', { className: 'masthead-date', textContent: eyebrowParts.join(' · ') }),
        statusPill,
      ]),
    ]);
    nodes.push(mastheadEl);
    maybePlayM30Reveal(issue, mastheadEl);
    // WM100-08 / P13-13 / WM125-04: 首屏轻刊头 + 紧凑深读状态，立即呈现模式条与真实标题
    nodes.push(buildTodayDeepLeadSection());
  } else {
    nodes.push(
      buildLargeHeader(`往期 · ${formatDateLabel(issue.date)}`, {
        eyebrow: eyebrowParts.join(' · '),
        status: issueDisplayStatus(issue),
      })
    );
  }

  const covStrip = !isArchive ? buildEditionCoverageStrip(issue, today, editionCov) : null;

  const nonDeepArticles = issue.articles.filter((a) => a.category !== 'deep');
  const deepArticles = issue.articles.filter((a) => a.category === 'deep');
  const highlights = nonDeepArticles.slice(0, 3);
  const extraNews = nonDeepArticles.slice(3);
  const showExtraInToday = !isArchive && (state.readingMode === 'explore' || state.readingMode === 'full-news') && extraNews.length > 0;
  const todayReadingSequence = makeIssueSequence(
    issue,
    state.activeIssuePath,
    showExtraInToday ? [...highlights, ...extraNews] : highlights
  );

  // Deduplicate and cap home images at MAX_HOME_IMAGES (5).
  // Prefer licensed media over generated media for the cover.
  const usedHomeMediaPaths = new Set();
  let coverMedia = null;
  const coverCandidates = [...highlights, ...deepArticles, ...issue.articles];
  const resolvedCoverPool = coverCandidates
    .map((art) => resolveApprovedMedia(issue, art))
    .filter(Boolean);
  coverMedia =
    resolvedCoverPool.find((m) => m.kind === 'licensed') ||
    resolvedCoverPool[0] ||
    null;
  if (coverMedia) {
    usedHomeMediaPaths.add(coverMedia.path);
  }

  // 0.2 各栏目独立真实刊期状态（移至列表后，避免首屏重复状态块压住标题）
  const statusBar = buildStatusOverviewBar(projection);

  // 0.5 唯一模式条 + 必要继续阅读入口（避免首屏双进度条堆叠压住标题）
  if (!isArchive) {
    nodes.push(buildReadingModeSwitch());
    if (state.readingMode === 'ten-min') {
      const routeCapsule = buildReadingRouteCapsule(issue, isArchive);
      if (routeCapsule) nodes.push(routeCapsule);
    }
  }
  const resumeCard = buildResumeCard(issue, isArchive);
  if (resumeCard) nodes.push(resumeCard);

  // 0.9 杂志封面（仅在有已授权封面图或探索/往期模式下展示，避免首屏重复堆叠文字）
  if (coverMedia || isArchive || state.readingMode === 'explore') {
    nodes.push(buildIssueCover(issue, highlights, coverMedia));
  }

  // 1. 今日精选（十分钟模式下剔除已在阅读路线胶囊中展示的同一文章身份，避免重复主卡）
  const isTenMinMode = !isArchive && state.readingMode === 'ten-min';
  let displayHighlights = highlights;
  let highlightsHeadingText = isArchive ? '往期精选' : buildEditionSectionHeading(highlights, issue, today, 'highlights');
  let highlightsSequence = todayReadingSequence;
  if (isTenMinMode) {
    const activeRoute = computeStableReadingRoute(issue, {
      deepDay: state.deepState === 'today' ? state.deepTodayDay : null,
    });
    const routeRegIds = new Set(
      (activeRoute && Array.isArray(activeRoute.items) ? activeRoute.items : [])
        .filter((it) => it && it.kind === 'article')
        .map((it) => it.id)
    );
    if (routeRegIds.size > 0) {
      displayHighlights = nonDeepArticles.filter((a) => a && !routeRegIds.has(a.id));
      highlightsHeadingText = '路线外 · 全刊可读';
      highlightsSequence = makeIssueSequence(issue, state.activeIssuePath, nonDeepArticles);
    }
  }
  if (displayHighlights.length > 0) {
    nodes.push(
      el('section', { className: 'group-section', 'aria-labelledby': 'highlights-heading' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { id: 'highlights-heading', className: 'group-title', textContent: highlightsHeadingText }),
          el('span', { className: 'group-count', textContent: `${displayHighlights.length}` }),
        ]),
        el(
          'div',
          { className: 'inset-group' },
          displayHighlights.map((art, idx) => {
            const read = isRead(issue, art.id);
            const meta = [categoryLabel(art.category), formatReadingTime(art.readingMinutes)]
              .filter(Boolean)
              .join(' · ');
            let thumbFig = null;
            if (usedHomeMediaPaths.size < MAX_HOME_IMAGES) {
              const candidate = resolveApprovedMedia(issue, art);
              if (candidate && !usedHomeMediaPaths.has(candidate.path)) {
                usedHomeMediaPaths.add(candidate.path);
                thumbFig = buildMediaFigure(candidate, {
                  variant: 'thumb',
                  eager: false,
                  showCaption: true,
                  inButton: true,
                });
              }
            }
            const isLead = !isTenMinMode && idx === 0;
            const editionBadges = buildArticleEditionBadges(art, issue.date, today);
            return el('div', { className: `list-row is-numbered${isLead ? ' is-editorial-lead' : ' is-editorial-secondary'}` }, [
              el(
                'button',
                {
                  type: 'button',
                  className: `row-button is-top-align${read ? ' is-read' : ''}`,
                  onClick: () => openArticle(issue, art.id, {
                    resume: false,
                    sequence: highlightsSequence,
                  }),
                },
                [
                  el('span', { className: 'row-index', textContent: String(idx + 1).padStart(2, '0') }),
                  el('span', { className: 'row-main' }, [
                    thumbFig,
                    editionBadges,
                    isLead ? el('span', { className: 'lead-kicker', textContent: '主导读' }) : null,
                    el('span', { className: 'row-title', textContent: art.title }),
                    art.summary ? el('span', { className: 'row-summary', textContent: art.summary }) : null,
                    buildRowSignificance(art),
                    el('span', {
                      className: 'row-meta',
                      textContent: read ? `${meta} · 已读` : meta,
                    }),
                  ]),
                  makeChevronIcon(),
                ]
              ),
            ]);
          })
        ),
      ])
    );
  }

  // 1.2 每日阅读回顾（仅在今日精选集合全部已读时显示，独立于总阅读数）
  const reviewCard = buildDailyReviewCard(issue, projection, isArchive);
  if (reviewCard) nodes.push(reviewCard);

  // 1.5 探索模式与完整新闻模式展开其余常规新闻（共用同一已验证事实数据，不重复前三篇）
  if (!isArchive && (state.readingMode === 'explore' || state.readingMode === 'full-news') && extraNews.length > 0) {
    nodes.push(
      el('section', { className: 'group-section', 'aria-labelledby': 'more-news-heading' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { id: 'more-news-heading', className: 'group-title', textContent: buildEditionSectionHeading(extraNews, issue, today, 'more') }),
          el('span', { className: 'group-count', textContent: `${extraNews.length}` }),
        ]),
        el(
          'div',
          { className: 'inset-group' },
          extraNews.map((art) => {
            const read = isRead(issue, art.id);
            const meta = [categoryLabel(art.category), formatReadingTime(art.readingMinutes)]
              .filter(Boolean)
              .join(' · ');
            const editionBadges = buildArticleEditionBadges(art, issue.date, today);
            return el('div', { className: 'list-row' }, [
              el(
                'button',
                {
                  type: 'button',
                  className: `row-button is-top-align${read ? ' is-read' : ''}`,
                  onClick: () => openArticle(issue, art.id, {
                    resume: false,
                    sequence: todayReadingSequence,
                  }),
                },
                [
                  el('span', { className: 'row-main' }, [
                    editionBadges,
                    el('span', { className: 'row-title', textContent: art.title }),
                    art.summary ? el('span', { className: 'row-summary', textContent: art.summary }) : null,
                    el('span', {
                      className: 'row-meta',
                      textContent: read ? `${meta} · 已读` : meta,
                    }),
                  ]),
                  makeChevronIcon(),
                ]
              ),
            ]);
          })
        ),
      ])
    );
  }

  // 1.8 今日书荐入口（列表后、次要工具前，默认10分钟模式更易触达）
  if (!isArchive) {
    nodes.push(buildTodayBooksEntry());
  }

  // 1.9 本期常规进度、六栏覆盖、状态概览与全历史检索入口（与顶部路线胶囊分列口径）
  nodes.push(buildTodayProgressCard(issue, isArchive));
  if (covStrip) nodes.push(covStrip);
  if (statusBar) nodes.push(statusBar);
  if (!isArchive) {
    nodes.push(buildRouteSummaryHint());
    nodes.push(
      el('div', { className: 'today-search-shortcut-row' }, [
        el('button', {
          type: 'button',
          className: 'secondary-btn today-search-shortcut-btn',
          textContent: '检索全历史（新闻 · 深读 · 背景 · 书架）',
          onClick: () => {
            navigateToTab('archives');
            setTimeout(() => {
              const input = typeof document !== 'undefined' && document.querySelector
                ? document.querySelector('.history-search-input')
                : null;
              if (input && typeof input.focus === 'function') input.focus();
            }, 50);
          },
        }),
      ])
    );
  }

  // 2. 今日认知卡（避免与已显示的每日回顾重复堆叠）
  if (!reviewCard) {
    const cogCard = buildCognitionCard(issue, projection);
    if (cogCard) nodes.push(cogCard);
  }

  nodes.push(renderCategoryDirectory(issue));

  // 3. 独立可选深读入口（若顶部已展示独立今日深读，避免重复堆叠）
  const hasStandaloneTodayDeep = !isArchive && state.deepState === 'today' && Boolean(state.deepTodayDay?.article);
  if (deepArticles.length > 0 && !hasStandaloneTodayDeep) {
    const deep = deepArticles[0];
    const read = isRead(issue, deep.id);
    const kicker = ['深度阅读 · 可选', formatReadingTime(deep.readingMinutes), read ? '已读' : '']
      .filter(Boolean)
      .join(' · ');
    let deepFig = null;
    if (usedHomeMediaPaths.size < MAX_HOME_IMAGES) {
      const candidate = resolveApprovedMedia(issue, deep);
      if (candidate && !usedHomeMediaPaths.has(candidate.path)) {
        usedHomeMediaPaths.add(candidate.path);
        deepFig = buildMediaFigure(candidate, {
          variant: 'thumb',
          eager: false,
          showCaption: true,
          inButton: true,
        });
      }
    }

    nodes.push(
      el('section', { className: 'group-section', 'aria-label': '深度阅读' }, [
        el('div', { className: 'inset-group' }, [
          el(
            'button',
            {
              type: 'button',
              className: 'deep-entry-btn',
              onClick: () => openArticle(issue, deep.id, {
                resume: false,
                sequence: makeIssueSequence(issue, state.activeIssuePath, [deep]),
              }),
            },
            [
              el('span', { className: 'row-main' }, [
                deepFig,
                el('span', { className: 'deep-kicker', textContent: kicker }),
                el('span', { className: 'deep-title', textContent: deep.title }),
                deep.summary ? el('span', { className: 'deep-summary', textContent: deep.summary }) : null,
              ]),
              makeChevronIcon(),
            ]
          ),
        ]),
      ])
    );
  }

  nodes.push(buildFooter(issue));
  return nodes;
}

function buildTodayBooksEntry() {
  if (state.booksState === 'idle' && typeof fetch === 'function') {
    loadBooksIfNeeded();
  }
  let subtitle = '独立选读 · 不计入新闻阅读进度';
  let title = '前往每日书架';
  if (state.booksMode === 'v2') {
    const { todayEntry, recentDays, olderDays } = getBooksV2Split();
    if (todayEntry) {
      const cached = state.booksV2DayCache.get(todayEntry.date);
      if (!cached && typeof fetch === 'function') {
        loadBooksV2DayIfNeeded(todayEntry);
      }
      if (cached && cached.state === 'ready' && cached.day) {
        if (cached.day.books.length > 0) {
          title = `今日书荐 · ${cached.day.books.length} 本`;
          subtitle = '独立选读，不计入新闻阅读进度';
        } else {
          title = '今日暂无新书荐';
          subtitle = '已确认空单 · 可浏览历史书单';
        }
      } else if (cached && cached.state === 'invalid') {
        title = '今日书荐校验未通过';
        subtitle = '今日书单未通过校验，不展示数量，可前往书架查看';
      } else if (cached && cached.state === 'unavailable') {
        title = '今日书荐暂不可用';
        subtitle = '今日书单读取失败或未缓存，可查看历史书单';
      } else {
        title = '今日书荐 · 校验中';
        subtitle = '正在校验今日书单，不计入新闻阅读进度';
      }
    } else if (recentDays.length > 0) {
      title = `近 7 日书荐 · ${recentDays.length} 天`;
      subtitle = '今日暂无新单，不以旧书冒充今日';
    } else if (olderDays.length > 0) {
      title = '浏览历史书单';
      subtitle = `近 7 日暂无新单 · 共 ${olderDays.length} 天历史归档`;
    } else {
      title = '每日书架';
      subtitle = '当前暂无已审日书单';
    }
  } else if (state.booksMode === 'v1') {
    title = '前往每周书架';
    subtitle = '独立选读 · 不计入新闻阅读进度';
  } else if (state.booksMode === 'invalid') {
    title = '每日书架暂不可用';
    subtitle = '本地书架索引校验未通过，不计入新闻阅读进度';
  } else if (state.booksMode === 'unavailable') {
    title = '书架暂未收录已审书单';
    subtitle = '当前刊期未配置书架文件，不计入新闻阅读进度';
  }
  return el('section', { className: 'group-section', 'aria-label': '每日书荐入口' }, [
    el('div', { className: 'inset-group' }, [
      el('button', {
        type: 'button',
        className: 'today-books-entry-btn',
        onClick: () => navigateToTab('books'),
      }, [
        el('span', { className: 'row-main' }, [
          el('span', { className: 'today-books-kicker', textContent: '书架 · 独立选读' }),
          el('span', { className: 'row-title', textContent: title }),
          el('span', { className: 'row-meta', textContent: subtitle }),
        ]),
        makeChevronIcon(),
      ]),
    ]),
  ]);
}

/* ── Category Views ── */

function renderCategoryDirectory(issue, currentKey) {
  syncEditionDayRollover();
  const today = beijingToday();
  const isCurrent = state.activeIssuePath === CURRENT_DATA_PATH || isSameIssueAsCurrent(issue);
  const editionCov = isCurrent ? computeEditionCoverageProjection(issue, today) : null;
  const title = currentKey ? '浏览其他栏目' : '浏览栏目';
  const period = isCurrent ? '本期' : '该期';
  const ordered = getOrderedCategories();
  const hiddenSet = new Set(normalizeHiddenCategories(state.prefs.hiddenCategories));
  const hiddenCount = currentKey ? 0 : ordered.filter((c) => hiddenSet.has(c.key)).length;
  const displayCats = ordered.filter(({ key }) => {
    if (currentKey) return key !== currentKey;
    return state.showAllCategories || !hiddenSet.has(key);
  });
  return el('section', { className: 'group-section', 'aria-labelledby': 'category-directory-heading' }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', id: 'category-directory-heading', textContent: title }),
      editionCov && !currentKey
        ? el('span', { className: 'group-count', textContent: editionCov.summaryText })
        : hiddenCount > 0 && !state.showAllCategories
        ? el('span', { className: 'group-count', textContent: `已显示 ${displayCats.length}/${ordered.length}` })
        : null,
    ]),
    el('div', { className: 'category-grid inset-group' }, [
      displayCats.length === 0
        ? el('p', {
            className: 'row-empty-text',
            textContent: '已隐藏全部栏目，可点下方「全部栏目」访问。',
          })
        : null,
      ...displayCats.map(({ key, label, scope }) => {
        const count = issue.articles.filter((article) => article.category === key).length;
        const isHidden = !currentKey && hiddenSet.has(key);
        let statusText = count ? `${period} ${count} 篇` : `${period}暂无更新`;
        if (editionCov) {
          const newCount = editionCov.newContentCoverage[key] || 0;
          const newsCount = editionCov.newsCoverage[key] || 0;
          const availCount = editionCov.availableCoverage[key] || 0;
          const knowCount = Math.max(0, newCount - newsCount);
          if (newCount > 0) {
            const parts = [];
            if (newsCount > 0) parts.push(`新闻${newsCount}`);
            if (knowCount > 0) parts.push(`知识${knowCount}`);
            statusText = parts.join(' · ');
          } else if (availCount > 0) {
            statusText = `本期缺栏 · 可读${availCount}`;
          } else if (editionCov.unknown.historyUnknown || editionCov.unknown.backgroundUnknown) {
            statusText = '本期缺栏 · 往期未加载';
          } else {
            statusText = '本期缺栏';
          }
        }
        return el('button', {
          type: 'button',
          className: `category-card${isHidden ? ' is-hidden-cat' : ''}${count === 0 ? ' is-empty-cat' : ''}`,
          onClick: () => navigateToTab(`category/${key}`),
        }, [
          el('span', { className: 'row-main' }, [
            el('span', { className: 'row-title', textContent: isHidden ? `${label}（已隐藏）` : label }),
            el('span', { className: 'category-scope', textContent: scope }),
          ]),
          el('span', { className: 'row-meta category-status', textContent: statusText }),
          makeChevronIcon(),
        ]);
      }),
      hiddenCount > 0
        ? el('button', {
            type: 'button',
            className: 'category-all-toggle',
            'aria-expanded': String(state.showAllCategories),
            textContent: state.showAllCategories
              ? '仅显示常用栏目'
              : `全部栏目（含 ${hiddenCount} 个已隐藏）`,
            onClick: () => {
              state.showAllCategories = !state.showAllCategories;
              render(false);
            },
          })
        : null,
    ]),
  ]);
}

function renderCategoryView(issue, category) {
  syncEditionDayRollover();
  const today = beijingToday();
  const articles = issue.articles.filter((article) => article.category === category.key);
  const current = state.activeIssuePath === CURRENT_DATA_PATH;
  const period = current ? '本期' : '往期 · 非今日';
  const nodes = [
    buildLargeHeader(category.label, {
      eyebrow: `${period} · ${formatDateLabel(issue.date)}`,
      status: issueDisplayStatus(issue),
      subtitle: category.scope,
    }),
  ];

  if (current) loadBackgroundIfNeeded();
  const background = current
    ? [...state.backgroundItems.values()].filter((item) => item.article.category === category.key).slice(0, 2)
    : [];

  if (articles.length === 0) {
    const hiddenSet = new Set(normalizeHiddenCategories(state.prefs.hiddenCategories));
    const suggested = getOrderedCategories()
      .filter((c) => c.key !== category.key && !hiddenSet.has(c.key))
      .map((c) => ({
        cat: c,
        count: issue.articles.filter((a) => a.category === c.key).length,
      }))
      .filter((x) => x.count > 0);
    const actions = suggested.length > 0
      ? suggested.map(({ cat, count }) => el('button', {
          type: 'button',
          className: 'empty-cat-link',
          textContent: `${cat.label}（${count} 篇）`,
          onClick: () => navigateToTab(`category/${cat.key}`),
        }))
      : [el('button', {
          type: 'button',
          className: 'empty-cat-link',
          textContent: '浏览往期',
          onClick: () => navigateToTab('archives'),
        })];
    if (current && isIssueReadableForEdition(issue)) loadColumnBackfillIfNeeded(category.key, issue, today);
    const backfill = current ? getColumnBackfillItems(category.key, issue, today) : null;
    const hasBackfill = Boolean(backfill && backfill.totalCount > 0);
    const emptySub = suggested.length > 0
      ? (hasBackfill ? '以下为同栏已加载往期或背景（非今日）。也可以先看本期有更新的栏目：' : '你可以先浏览本期有更新的栏目：')
      : (hasBackfill ? '以下为同栏已加载往期或背景（非今日）。也可以前往往期查看历史内容。' : '当前无其他有更新的栏目，可前往往期查看历史内容。');
    nodes.push(buildStateCard('本期暂无更新', emptySub, actions));
    if (current) {
      const backfillSection = renderColumnBackfillSection(category.key, issue, today);
      if (backfillSection) nodes.push(backfillSection);
    }
  } else {
    nodes.push(el('section', { className: 'group-section', 'aria-label': category.label }, [
      el('div', { className: 'inset-group' }, articles.map((article, idx) => {
        const read = isRead(issue, article.id);
        const meta = [article.region, formatReadingTime(article.readingMinutes), read ? '已读' : '']
          .filter(Boolean).join(' · ');
        const editionBadges = buildArticleEditionBadges(article, issue.date, today);
        return el('div', { className: `list-row${idx === 0 ? ' is-editorial-lead' : ''}` }, [
          el('button', {
            type: 'button',
            className: `row-button is-top-align${read ? ' is-read' : ''}`,
            onClick: () => openArticle(issue, article.id, {
              resume: false,
              sequence: makeIssueSequence(issue, state.activeIssuePath, articles),
            }),
          }, [
            el('span', { className: 'row-main' }, [
              editionBadges,
              el('span', { className: 'row-title', textContent: article.title }),
              article.summary ? el('span', { className: 'row-summary', textContent: article.summary }) : null,
              buildRowSignificance(article),
              meta ? el('span', { className: 'row-meta', textContent: meta }) : null,
            ]),
            makeChevronIcon(),
          ]),
        ]);
      })),
    ]));
    if (background.length) nodes.push(renderBackgroundGroup(background));
  }

  nodes.push(renderCategoryDirectory(issue, category.key), buildFooter(issue));
  return nodes;
}

function renderBackgroundGroup(items) {
  return el('section',{className:'group-section','aria-label':BACKGROUND_LABEL},[
    el('div',{className:'group-header'},[
      el('h2',{className:'group-title',textContent:BACKGROUND_LABEL}),
      el('span',{className:'group-count',textContent:`${items.length} 篇`}),
    ]),
    el('div',{className:'inset-group'},items.map((item,idx) => {
      const art = item.article;
      const read = state.readIds.has(backgroundKey(art.id));
      return el('div',{className:`list-row${idx===0?' is-editorial-lead':''}`},[
        el('button',{type:'button',className:`row-button is-top-align${read?' is-read':''}`,
          onClick:()=>openBackground(art.id)},[
          el('span',{className:'row-main'},[
            el('span',{className:'row-meta',textContent:`${item.kind==='historical'?'历史事件':'常青解读'} · 原事件 ${item.originalEventAt} · 非今日`}),
            el('span',{className:'row-title',textContent:art.title}),
            el('span',{className:'row-summary',textContent:art.summary}),
            buildRowSignificance(art),
            el('span',{className:'row-meta',textContent:[art.region,formatReadingTime(art.readingMinutes),read?'已读':''].filter(Boolean).join(' · ')}),
          ]),
          makeChevronIcon(),
        ]),
      ]);
    })),
  ]);
}

/* ── Archives View ── */

function archiveEntryMatchesIssue(entry, issue) {
  if (!entry || !issue || typeof entry !== 'object' || typeof issue !== 'object') return false;
  if (typeof entry.id !== 'string' || !entry.id || entry.id !== issue.id) return false;
  if (typeof entry.date !== 'string' || !entry.date || entry.date !== issue.date) return false;
  if (!Number.isSafeInteger(entry.revision) || entry.revision !== issue.revision) return false;
  if (typeof entry.status !== 'string' || !entry.status || entry.status !== issue.status) return false;
  return true;
}

async function preloadArchiveIssuesForFilter() {
  if (state.archiveIssuesLoading || !Array.isArray(state.archives)) return;
  const pending = state.archives.filter((entry) => {
    if (!isAllowedDataPath(entry.path)) return false;
    if (entry.status !== 'published') return false;
    for (const cached of state.issueCache.values()) {
      if (cached.path === entry.path) return false;
    }
    return true;
  }).slice(0, 6);
  if (pending.length === 0) return;
  state.archiveIssuesLoading = true;
  for (const entry of pending) {
    try {
      const response = await fetchDataResponseStrict(entry.path);
      const rawBytes = await response.arrayBuffer();
      const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
      const issue = validateIssue(raw);
      if (!archiveEntryMatchesIssue(entry, issue) || issue.status !== 'published') {
        continue;
      }
      state.issueCache.set(issue.id, { issue, path: entry.path });
    } catch {
      // Skip unreadable archive entries without fabricating replacements.
    }
  }
  state.archiveIssuesLoading = false;
  if (state.route.view === 'tab' && state.route.tab === 'archives') render(false);
}

/* ── P13-17 Local Full-History Search & Honest Related Reading ── */

const SEARCH_KIND_LABELS = {
  news: '新闻',
  deep: '深读',
  background: '背景',
  books: '书荐',
};

function ensureSearchCorpusLoaded({ force = false } = {}) {
  if (state.searchPromise && !force) return state.searchPromise;
  if (state.searchIndexState === 'ready' && !force) return Promise.resolve();
  if (typeof fetch !== 'function') {
    state.searchIndexState = 'ready';
    return Promise.resolve();
  }

  state.searchIndexState = 'loading';
  const progress = { loaded: 0, total: 0, unavailable: 0 };
  state.searchProgress = progress;

  const updateIfArchivesVisible = () => {
    if (state.route.view === 'tab' && state.route.tab === 'archives') {
      const statusEl = typeof document.getElementById === 'function' ? document.getElementById('history-search-status') : null;
      const resultsEl = typeof document.getElementById === 'function' ? document.getElementById('history-search-results') : null;
      if (statusEl && resultsEl) {
        statusEl.textContent = formatSearchStatusText();
        replaceChildren(resultsEl, buildSearchResultNodes());
      } else {
        render(false);
      }
    }
  };

  const promise = (async () => {
    try {
      // 1. Trigger independent index loads in parallel
      const indexJobs = [
        state.archives === null && !state.archivesLoading ? loadArchives() : Promise.resolve(),
        loadDeepIfNeeded(),
        loadBackgroundIfNeeded(),
        loadBooksIfNeeded(),
      ];
      await Promise.allSettled(indexJobs);
      const unavailableSources = [];
      if (state.archivesError) {
        progress.unavailable += 1;
        unavailableSources.push('往期目录');
      }
      if (state.deepState === 'failed') {
        progress.unavailable += 1;
        unavailableSources.push('深读');
      }
      if (state.backgroundState === 'unavailable' || state.backgroundState === 'error' || state.backgroundState === 'failed') {
        progress.unavailable += 1;
        unavailableSources.push('背景');
      }
      if (state.booksState === 'unavailable' || state.booksState === 'invalid') {
        progress.unavailable += 1;
        unavailableSources.push('书架');
      }
      progress.unavailableSources = unavailableSources;

      // 2. Collect all uncached published archive issues (NOT capped at 6!)
      const pendingIssues = Array.isArray(state.archives)
        ? state.archives.filter((entry) => {
            if (!entry || !isAllowedDataPath(entry.path)) return false;
            if (entry.status !== 'published') return false;
            if (state.currentIssue && isSameIssueAsCurrent(entry)) return false;
            for (const cached of state.issueCache.values()) {
              if (cached.path === entry.path) return false;
            }
            return true;
          })
        : [];

      const pendingDeep = Array.isArray(state.deepDays)
        ? state.deepDays.filter((row) => {
            const cached = state.deepDayCache.get(row.date);
            return !cached || cached.state !== 'ready';
          })
        : [];

      const pendingBooks = state.booksMode === 'v2' && Array.isArray(state.booksV2Days)
        ? state.booksV2Days.filter((entry) => {
            const cached = state.booksV2DayCache.get(entry.date);
            return !cached || cached.state !== 'ready';
          })
        : [];

      const alreadyCachedCount =
        [...state.issueCache.values()].filter((c) => c?.issue?.status === 'published').length +
        [...state.deepDayCache.values()].filter((x) => x.state === 'ready').length +
        (state.backgroundState === 'ready' ? 1 : 0) +
        [...state.booksV2DayCache.values()].filter((x) => x.state === 'ready').length;

      progress.loaded = alreadyCachedCount;
      progress.total = alreadyCachedCount + pendingIssues.length + pendingDeep.length + pendingBooks.length;
      updateIfArchivesVisible();

      // 3. Progressively load uncached published archive issues only
      for (const entry of pendingIssues) {
        try {
          const response = await fetchDataResponseStrict(entry.path);
          const rawBytes = await response.arrayBuffer();
          const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
          const issue = validateIssue(raw);
          if (archiveEntryMatchesIssue(entry, issue) && issue.status === 'published') {
            state.issueCache.set(issue.id, { issue, path: entry.path });
            progress.loaded += 1;
          } else {
            progress.unavailable += 1;
          }
        } catch {
          progress.unavailable += 1;
        }
        updateIfArchivesVisible();
      }

      // 4. Progressively load uncached deep days
      for (const row of pendingDeep) {
        const day = await loadDeepDayIfNeeded(row.date);
        if (day && day.article) progress.loaded += 1;
        else progress.unavailable += 1;
        updateIfArchivesVisible();
      }

      // 5. Progressively load uncached book v2 days
      for (const entry of pendingBooks) {
        const ok = await loadBooksV2DayIfNeeded(entry);
        if (ok) progress.loaded += 1;
        else progress.unavailable += 1;
        updateIfArchivesVisible();
      }
    } finally {
      state.searchIndexState = 'ready';
      state.searchPromise = null;
      updateIfArchivesVisible();
    }
  })();

  state.searchPromise = promise;
  return promise;
}

function collectSearchEntries() {
  const entries = [];
  const seen = new Set();
  const pushUnique = (item) => {
    if (!item || !item.key || seen.has(item.key)) return;
    seen.add(item.key);
    entries.push(item);
  };

  // News & legacy embedded deep: strictly published-only (never draft/synthetic/private)
  const issuePairs = [];
  if (state.currentIssue && state.currentIssue.status === 'published') {
    issuePairs.push({ issue: state.currentIssue, path: CURRENT_DATA_PATH });
  }
  for (const cached of state.issueCache.values()) {
    if (cached && cached.issue && cached.issue.status === 'published') {
      issuePairs.push(cached);
    }
  }
  for (const { issue, path } of issuePairs) {
    if (!Array.isArray(issue.articles)) continue;
    for (const art of issue.articles) {
      if (!art || typeof art.id !== 'string') continue;
      if (art.verificationStatus && art.verificationStatus !== 'verified') continue;
      const isEmbeddedDeep = art.category === 'deep';
      const sectionText = Array.isArray(art.sections)
        ? art.sections.map((s) => `${s.heading || ''} ${s.text || ''}`).join(' ')
        : '';
      const urlSet = new Set(
        Array.isArray(art.sources)
          ? art.sources.map((s) => s?.canonicalUrl).filter((u) => typeof u === 'string' && u)
          : []
      );
      pushUnique({
        key: `issue:${issue.id}:${art.id}`,
        kind: isEmbeddedDeep ? 'deep' : 'news',
        title: art.title || '',
        summary: art.summary || '',
        keywords: [art.region || '', art.significance || '', sectionText].join(' '),
        date: issue.date || '',
        region: art.region || '',
        category: art.category || '',
        categoryLabel: isEmbeddedDeep ? '深读' : categoryLabel(art.category),
        sourceUrls: urlSet,
        meta: `${issue.date || ''} · ${isEmbeddedDeep ? '旧刊深读' : categoryLabel(art.category)}`,
        onOpen: () => {
          state.activeIssue = issue;
          state.activeIssuePath = path;
          openArticle(issue, art.id, { resume: false });
        },
      });
    }
  }

  // Standalone deep days
  for (const [date, cached] of state.deepDayCache.entries()) {
    if (!cached || cached.state !== 'ready' || !cached.day || !cached.day.article) continue;
    const day = cached.day;
    const art = day.article;
    if (art.verificationStatus && art.verificationStatus !== 'verified') continue;
    const sectionText = Array.isArray(art.sections)
      ? art.sections.map((s) => `${s.heading || ''} ${s.text || ''}`).join(' ')
      : '';
    const urlSet = new Set(
      Array.isArray(art.sources)
        ? art.sources.map((s) => s?.canonicalUrl).filter((u) => typeof u === 'string' && u)
        : []
    );
    pushUnique({
      key: `deep:${date}:${art.id}`,
      kind: 'deep',
      title: art.title || '',
      summary: art.summary || '',
      keywords: [art.region || '', art.significance || '', sectionText].join(' '),
      date: day.date || date,
      region: art.region || '',
      category: 'deep',
      categoryLabel: '深读',
      sourceUrls: urlSet,
      meta: `${day.date || date} · 独立深读${formatRegionLabel(art.region) ? ` · ${formatRegionLabel(art.region)}` : ''}`,
      onOpen: () => openDeep(day.date, { resume: false, day }),
    });
  }

  // Background reading items
  for (const item of state.backgroundItems.values()) {
    if (!item || !item.article) continue;
    const art = item.article;
    if (art.verificationStatus && art.verificationStatus !== 'verified') continue;
    const sectionText = Array.isArray(art.sections)
      ? art.sections.map((s) => `${s.heading || ''} ${s.text || ''}`).join(' ')
      : '';
    const urlSet = new Set(
      Array.isArray(art.sources)
        ? art.sources.map((s) => s?.canonicalUrl).filter((u) => typeof u === 'string' && u)
        : []
    );
    pushUnique({
      key: `bg:${art.id}`,
      kind: 'background',
      title: art.title || '',
      summary: art.summary || '',
      keywords: [art.region || '', art.significance || '', sectionText].join(' '),
      date: item.originalEventAt || '',
      region: art.region || '',
      category: art.category || '',
      categoryLabel: '背景',
      sourceUrls: urlSet,
      meta: `${item.originalEventAt || '背景'} · ${categoryLabel(art.category)}`,
      onOpen: () => openBackground(art.id),
    });
  }

  // Bookshelf items (v2 daily + v1 weekly)
  for (const entry of state.booksByEdition.values()) {
    if (!entry || !entry.book) continue;
    if (entry.status === 'draft' || entry.status === 'synthetic') continue;
    const b = entry.book;
    const { primary, secondary } = getBookDisplayTitles(b);
    const urlSet = new Set();
    if (b.editionUrl) urlSet.add(b.editionUrl);
    const dateVal = entry.date || entry.weekStart || '';
    pushUnique({
      key: `book:${b.editionId}`,
      kind: 'books',
      title: [primary, secondary].filter(Boolean).join(' / ') || b.title,
      summary: b.reason || b.question || '',
      keywords: [b.author || '', b.translator || '', b.publisher || '', b.year ? String(b.year) : '', b.isbn || '', b.audience || ''].join(' '),
      date: dateVal,
      region: '',
      category: 'books',
      categoryLabel: '书荐',
      sourceUrls: urlSet,
      meta: `${dateVal} · ${b.author || '书荐'}${b.year ? ` · 所荐英文版出版：${b.year}年` : ''}`,
      onOpen: () => openBook(b.editionId),
    });
  }

  entries.sort((a, b) => {
    const cmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (cmp !== 0) return cmp;
    return String(a.title || '').localeCompare(String(b.title || ''));
  });
  return entries;
}

function filterSearchEntries(entries, { query = '', scope = 'all', dateFilter = '' } = {}) {
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const dateNorm = String(dateFilter || '').trim().toLowerCase();
  return entries.filter((item) => {
    if (scope && scope !== 'all' && item.kind !== scope && item.category !== scope) return false;
    if (dateNorm && !String(item.date || '').toLowerCase().includes(dateNorm)) return false;
    if (tokens.length === 0) return true;
    const haystack = [item.title, item.summary, item.keywords, item.categoryLabel, item.category, item.date]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

function hasActiveSearchFilter() {
  return Boolean(state.searchQuery.trim() || state.searchDateFilter.trim() || state.searchScope !== 'all');
}

function formatSearchStatusText() {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const totalIndexed = collectSearchEntries().length;
  const p = state.searchProgress || { loaded: 0, total: 0, unavailable: 0, unavailableSources: [] };
  const liveUnavailable = new Set(Array.isArray(p.unavailableSources) ? p.unavailableSources : []);
  if (state.archivesError) liveUnavailable.add('往期目录');
  if (state.deepState === 'failed') liveUnavailable.add('深读');
  if (state.backgroundState === 'unavailable' || state.backgroundState === 'error' || state.backgroundState === 'failed') liveUnavailable.add('背景');
  if (state.booksState === 'unavailable' || state.booksState === 'invalid') liveUnavailable.add('书架');
  const unavailNames = [...liveUnavailable];
  const unavailCount = Math.max(p.unavailable || 0, unavailNames.length);
  const unavailDetail = unavailNames.length > 0
    ? `${unavailNames.join('、')}暂不可取得`
    : `${unavailCount} 项暂不可取得`;

  if (state.searchIndexState === 'loading') {
    return `正在渐进索引已发行内容（已加载 ${p.loaded} / ${Math.max(p.total, p.loaded)} 项）…${offline ? ' 当前离线，仅可搜索已缓存内容。' : ''}`;
  }
  if (offline) {
    return unavailCount > 0
      ? `当前离线，仅可检索已缓存的 ${totalIndexed} 条内容（${unavailDetail}，未包含在结果中）。`
      : `当前离线，仅可检索已缓存的 ${totalIndexed} 条内容；未缓存内容未包含在结果中。`;
  }
  if (state.searchIndexState === 'idle') {
    return `可检索新闻、深读、背景与书籍（当前已加载 ${totalIndexed} 条，输入后自动补全旧期索引）。`;
  }
  if (unavailCount > 0) {
    return `已索引 ${totalIndexed} 条内容（${unavailDetail}，共 ${unavailCount} 项未包含在结果中）。`;
  }
  return `已索引全部可取得内容（共 ${totalIndexed} 条）。`;
}

function buildSearchResultNodes() {
  if (!hasActiveSearchFilter()) return [];
  const all = collectSearchEntries();
  const matched = filterSearchEntries(all, {
    query: state.searchQuery,
    scope: state.searchScope,
    dateFilter: state.searchDateFilter,
  });
  if (matched.length === 0) {
    const sub = state.searchIndexState === 'loading'
      ? '正在继续加载历史内容，匹配结果将自动出现。'
      : state.searchProgress?.unavailable > 0
        ? '已加载内容中未找到匹配项；另有部分内容离线或暂不可取得。'
        : '未找到匹配内容，请尝试其他关键词、日期或筛选类型。';
    return [el('div', { className: 'row-empty-text', textContent: sub })];
  }
  return [
    el('div', { className: 'group-header' }, [
      el('h3', { className: 'group-title', textContent: '检索结果' }),
      el('span', { className: 'group-count', textContent: `${matched.length} 条` }),
    ]),
    el('div', { className: 'inset-group' }, matched.map((item) =>
      el('div', { className: 'list-row' }, [
        el('button', {
          type: 'button',
          className: 'row-button is-top-align',
          onClick: item.onOpen,
        }, [
          el('span', { className: 'row-main' }, [
            el('span', { className: 'row-meta' }, [
              el('span', { className: 'search-kind-badge', textContent: SEARCH_KIND_LABELS[item.kind] || item.categoryLabel }),
              el('span', { textContent: item.meta }),
            ]),
            el('span', { className: 'row-title', textContent: item.title }),
            item.summary ? el('span', { className: 'row-summary', textContent: item.summary }) : null,
          ]),
          makeChevronIcon(),
        ]),
      ])
    )),
  ];
}

function buildHistorySearchSection() {
  const scopes = [
    ['all', '全部'],
    ['news', '新闻'],
    ['deep', '深读'],
    ['background', '背景'],
    ['books', '书荐'],
  ];

  const refreshResultsInPlace = () => {
    const active = hasActiveSearchFilter();
    const statusEl = typeof document.getElementById === 'function' ? document.getElementById('history-search-status') : null;
    const resultsEl = typeof document.getElementById === 'function' ? document.getElementById('history-search-results') : null;
    const browseEl = typeof document.getElementById === 'function' ? document.getElementById('archives-browse-section') : null;
    const clearBtn = typeof document.getElementById === 'function' ? document.getElementById('history-search-clear-btn') : null;
    if (statusEl) statusEl.textContent = formatSearchStatusText();
    if (resultsEl) replaceChildren(resultsEl, buildSearchResultNodes());
    if (browseEl) browseEl.hidden = active;
    if (clearBtn) clearBtn.hidden = !active;
  };

  return el('section', { className: 'history-search-section', 'aria-label': '全历史检索' }, [
    el('div', { className: 'history-search-controls' }, [
      el('div', { className: 'history-search-row' }, [
        el('input', {
          type: 'search',
          className: 'history-search-input',
          value: state.searchQuery,
          placeholder: '搜索标题、关键词、栏目或日期…',
          'aria-label': '检索新闻、深读、背景与书籍',
          onInput: (e) => {
            state.searchQuery = e?.target?.value ?? '';
            ensureSearchCorpusLoaded();
            refreshResultsInPlace();
          },
        }),
        el('input', {
          type: 'text',
          inputMode: 'numeric',
          className: 'history-search-date',
          value: state.searchDateFilter,
          placeholder: '日期 YYYY-MM-DD',
          'aria-label': '按日期筛选',
          onInput: (e) => {
            state.searchDateFilter = e?.target?.value ?? '';
            ensureSearchCorpusLoaded();
            refreshResultsInPlace();
          },
        }),
        el('button', {
          id: 'history-search-clear-btn',
          type: 'button',
          className: 'secondary-btn deep-search-clear-btn',
          hidden: !hasActiveSearchFilter(),
          textContent: '清除',
          onClick: () => {
            state.searchQuery = '';
            state.searchDateFilter = '';
            state.searchScope = 'all';
            render(false);
          },
        }),
      ]),
      el('div', { className: 'history-search-scopes', role: 'group', 'aria-label': '按内容类型筛选' }, scopes.map(([key, label]) =>
        el('button', {
          type: 'button',
          className: `filter-pill${state.searchScope === key ? ' is-active' : ''}`,
          'aria-pressed': String(state.searchScope === key),
          textContent: label,
          onClick: () => {
            state.searchScope = key;
            ensureSearchCorpusLoaded();
            render(false);
          },
        })
      )),
    ]),
    el('p', {
      id: 'history-search-status',
      className: 'history-search-status',
      role: 'status',
      'aria-live': 'polite',
      textContent: formatSearchStatusText(),
    }),
    el('div', { id: 'history-search-results', className: 'history-search-results' }, buildSearchResultNodes()),
  ]);
}

function findRelatedEntriesForDeep(day, limit = 3) {
  if (!day || !day.article) return [];
  const art = day.article;
  const selfKey = `deep:${day.date}:${art.id}`;
  const selfUrls = new Set(
    Array.isArray(art.sources)
      ? art.sources.map((s) => (typeof s?.canonicalUrl === 'string' ? s.canonicalUrl.trim() : '')).filter(Boolean)
      : []
  );
  if (selfUrls.size === 0) return [];
  const candidates = collectSearchEntries();
  const scored = [];
  const seenKeys = new Set([selfKey]);

  for (const item of candidates) {
    if (!item || seenKeys.has(item.key)) continue;
    // Exclude duplicate embedded copy of the exact same deep article ID
    if (item.kind === 'deep' && item.key.endsWith(`:${art.id}`)) continue;

    // Only verifiable exact shared canonical source URL is allowed (no title/keyword/region heuristics)
    let sharedCount = 0;
    if (item.sourceUrls && selfUrls.size > 0) {
      for (const u of item.sourceUrls) {
        if (typeof u === 'string' && selfUrls.has(u.trim())) {
          sharedCount += 1;
        }
      }
    }
    if (sharedCount > 0) {
      const basis = '同主题阅读 · 共享同一来源链接';
      seenKeys.add(item.key);
      scored.push({ ...item, score: sharedCount * 100, basis });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(b.date || '').localeCompare(String(a.date || ''));
  });
  return scored.slice(0, limit);
}

function buildDeepRelatedSection(day) {
  const related = findRelatedEntriesForDeep(day, 3);
  if (related.length === 0) return null;
  return el('section', { className: 'group-section related-reading-section', 'aria-label': '相关阅读' }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', textContent: '同主题阅读' }),
      el('span', { className: 'group-count', textContent: `${related.length} 条` }),
    ]),
    el('div', { className: 'inset-group' }, related.map((item) =>
      el('div', { className: 'list-row' }, [
        el('button', {
          type: 'button',
          className: 'row-button is-top-align',
          onClick: item.onOpen,
        }, [
          el('span', { className: 'row-main' }, [
            el('span', { className: 'row-meta' }, [
              el('span', { className: 'search-kind-badge', textContent: SEARCH_KIND_LABELS[item.kind] || item.categoryLabel }),
              el('span', { textContent: item.date || '往期' }),
            ]),
            el('span', { className: 'row-title', textContent: item.title }),
            el('span', { className: 'related-basis', textContent: `关联依据：${item.basis}` }),
          ]),
          makeChevronIcon(),
        ]),
      ])
    )),
  ]);
}

const archiveDateLoadState = new Map();

function loadArchiveIssueForDate(entry, { force = false } = {}) {
  if (!entry || !entry.path || !isAllowedDataPath(entry.path) || typeof fetch !== 'function') return;
  const existing = archiveDateLoadState.get(entry.path);
  if (!force && existing && (existing.state === 'loading' || existing.state === 'failed')) return;
  archiveDateLoadState.set(entry.path, { state: 'loading', error: '' });
  fetchDataResponseStrict(entry.path)
    .then((res) => res.arrayBuffer())
    .then(async (rawBytes) => {
      const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
      const issue = validateIssue(raw);
      if (!archiveEntryMatchesIssue(entry, issue)) {
        throw Error('归档期次与索引身份不匹配。');
      }
      if (raw.schemaVersion === 1 && raw.id === issue.id && raw.revision === issue.revision &&
          await verifyPrivateTrial(issue, rawBytes)) {
        verifiedPrivateTrials.add(issue);
      }
      const resolvedPath = isSameIssueAsCurrent(issue) ? CURRENT_DATA_PATH : entry.path;
      state.issueCache.set(issue.id, { issue, path: resolvedPath });
      archiveDateLoadState.delete(entry.path);
      if (state.route.view === 'tab' && state.route.tab === 'archives' && state.route.archiveDate === entry.date) {
        render(false);
      }
    })
    .catch((err) => {
      archiveDateLoadState.set(entry.path, {
        state: 'failed',
        error: err && err.message ? err.message : '网络或校验异常，请重试。',
      });
      if (state.route.view === 'tab' && state.route.tab === 'archives' && state.route.archiveDate === entry.date) {
        render(false);
      }
    });
}

function renderArchivesView() {
  if (state.searchIndexState === 'idle' && typeof fetch === 'function') {
    ensureSearchCorpusLoaded();
  }
  const archiveDate = state.route && state.route.archiveDate;
  if (archiveDate) {
    const backBtn = el('button', {
      type: 'button',
      className: 'secondary-btn',
      textContent: '← 返回往期列表',
      onClick: () => navigateToTab('archives'),
    });
    const entry = Array.isArray(state.archives)
      ? state.archives.find((e) => e && e.date === archiveDate && e.status === 'published')
      : null;
    if (!entry) {
      if (state.archivesLoading) {
        return [
          buildLargeHeader(`往期 · ${formatDateLabel(archiveDate)}`, { eyebrow: '正在加载归档索引' }),
          backBtn,
          buildStateCard('正在读取往期目录…', '请稍候。'),
        ];
      }
      if (state.archivesError) {
        return [
          buildLargeHeader(`往期 · ${formatDateLabel(archiveDate)}`, { eyebrow: '归档目录读取失败' }),
          backBtn,
          buildStateCard('暂时无法读取该期', state.archivesError, [
            el('button', { type: 'button', className: 'primary-btn', textContent: '重试', onClick: () => loadArchives() }),
          ], true),
        ];
      }
      return [
        buildLargeHeader(`往期 · ${formatDateLabel(archiveDate)}`, { eyebrow: '未找到对应刊期' }),
        backBtn,
        buildStateCard('未找到该日期的已发布刊期', `归档目录中未找到 ${archiveDate} 的公开刊期，不会以其他日期文章替代。`),
      ];
    }
    let cached = null;
    for (const c of state.issueCache.values()) {
      if (c && c.issue && (c.path === entry.path || archiveEntryMatchesIssue(entry, c.issue))) {
        cached = c;
        break;
      }
    }
    if (!cached || !cached.issue) {
      const loadInfo = archiveDateLoadState.get(entry.path);
      if (loadInfo && loadInfo.state === 'failed') {
        return [
          buildLargeHeader(`往期 · ${formatDateLabel(archiveDate)}`, { eyebrow: '暂不可用' }),
          backBtn,
          buildStateCard('无法读取该期内容', loadInfo.error || '可能尚未缓存或网络异常，请重试。', [
            el('button', {
              type: 'button',
              className: 'primary-btn',
              textContent: '重试',
              onClick: () => {
                loadArchiveIssueForDate(entry, { force: true });
                render(false);
              },
            }),
          ], true),
        ];
      }
      if (!loadInfo && typeof fetch === 'function') {
        loadArchiveIssueForDate(entry);
      }
      return [
        buildLargeHeader(`往期 · ${formatDateLabel(archiveDate)}`, { eyebrow: '正在读取刊期' }),
        backBtn,
        buildStateCard('正在加载本期内容…', '仅从同源相对路径读取已发布归档。'),
      ];
    }
    const iss = cached.issue;
    const isCurrent = isSameIssueAsCurrent(iss);
    const seq = makeIssueSequence(iss, cached.path, iss.articles);
    return [
      buildLargeHeader(`往期 · ${formatDateLabel(iss.date)}`, {
        eyebrow: isCurrent ? '当前最新已发布刊期' : `历史归档 · 刊期 ${iss.date}`,
        subtitle: `共 ${iss.articles.length} 篇已发布内容，阅读进度与今日独立记录。`,
      }),
      el('div', { className: 'saved-quick-nav' }, [backBtn]),
      el('div', { className: 'inset-group' }, iss.articles.map((art) => {
        const read = isRead(iss, art.id);
        const meta = [categoryLabel(art.category), formatReadingTime(art.readingMinutes), read ? '已读' : ''].filter(Boolean).join(' · ');
        return el('div', { className: 'list-row' }, [
          el('button', {
            type: 'button',
            className: `row-button${read ? ' is-read' : ''}`,
            onClick: () => openArticle(iss, art.id, { resume: false, sequence: seq }),
          }, [
            el('span', { className: 'row-main' }, [
              el('span', { className: 'row-title', textContent: art.title }),
              meta ? el('span', { className: 'row-meta', textContent: meta }) : null,
            ]),
            makeChevronIcon(),
          ]),
        ]);
      })),
    ];
  }
  const nodes = [
    buildLargeHeader('往期', {
      subtitle: '可检索全部已发行新闻、深读、背景与书籍，也可按日期浏览历史刊期。',
    }),
    buildHistorySearchSection(),
  ];

  if (state.archivesLoading) {
    nodes.push(buildStateCard('正在读取往期目录…', '请稍候。'));
    return nodes;
  }

  if (state.archivesError) {
    nodes.push(
      buildStateCard(
        '暂时无法读取往期目录',
        state.archivesError,
        [
          el('button', {
            type: 'button',
            className: 'primary-btn',
            textContent: '重试',
            onClick: () => loadArchives(),
          }),
        ],
        true
      )
    );
    return nodes;
  }

  if (!state.archives || state.archives.length === 0) {
    nodes.push(buildStateCard('暂无往期刊期', '归档目录当前为空，可回到今日阅读本期内容。'));
    return nodes;
  }

  const filterBar = el('div', { className: 'archive-filter-bar', role: 'group', 'aria-label': '按栏目筛选往期' }, [
    ['all', '全部'],
    ...CATEGORIES.map((c) => [c.key, c.label]),
  ].map(([key, label]) =>
    el('button', {
      type: 'button',
      className: `filter-pill${state.archiveFilterCategory === key ? ' is-active' : ''}`,
      'aria-pressed': String(state.archiveFilterCategory === key),
      textContent: label,
      onClick: () => {
        state.archiveFilterCategory = key;
        if (key !== 'all') preloadArchiveIssuesForFilter();
        render(false);
      },
    })
  ));
  const browseNodes = [filterBar];

  const sortedArchives = [...state.archives].sort((a, b) => {
    const cmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (cmp !== 0) return cmp;
    return (Number(b.revision) || 0) - (Number(a.revision) || 0);
  });

  if (state.archiveFilterCategory !== 'all') {
    const matched = [];
    for (const entry of sortedArchives) {
      if (entry.status !== 'published') continue;
      let cached = null;
      for (const c of state.issueCache.values()) {
        if (c.path === entry.path) { cached = c; break; }
      }
      if (!cached) continue;
      if (!archiveEntryMatchesIssue(entry, cached.issue) || cached.issue.status !== 'published') continue;
      for (const art of cached.issue.articles) {
        if (art.category === state.archiveFilterCategory) {
          matched.push({ issue: cached.issue, path: cached.path, article: art });
        }
      }
    }

    if (matched.length === 0) {
      browseNodes.push(buildStateCard(
        state.archiveIssuesLoading ? '正在筛选已归档文章…' : '暂无已发布的该栏目历史文章',
        state.archiveIssuesLoading
          ? '正在从本地同源往期目录读取。'
          : '仅统计索引与内容一致的已发布往期文章，模拟样刊或待审候选不计入真实往期列表。'
      ));
    } else {
      browseNodes.push(
        el('section', { className: 'group-section', 'aria-label': '筛选结果' }, [
          el('div', { className: 'group-header' }, [
            el('h2', { className: 'group-title', textContent: `${categoryLabel(state.archiveFilterCategory)} · 往期文章` }),
            el('span', { className: 'group-count', textContent: `${matched.length} 篇` }),
          ]),
          el('div', { className: 'inset-group' }, matched.map(({ issue, path, article }) => {
            const read = isRead(issue, article.id);
            const isCurrentIssue = isSameIssueAsCurrent(issue);
            const meta = [
              `${isCurrentIssue ? '本期' : '往期'} · ${formatDateLabel(issue.date)}`,
              formatRevisionLabel(issue.revision),
              formatReadingTime(article.readingMinutes),
              read ? '已读' : '',
            ].filter(Boolean).join(' · ');
            return el('div', { className: 'list-row' }, [
              el('button', {
                type: 'button',
                className: `row-button is-top-align archive-article-row${read ? ' is-read' : ''}`,
                onClick: () => {
                  state.activeIssue = issue;
                  state.activeIssuePath = path;
                  openArticle(issue, article.id, {
                    resume: false,
                    sequence: matched.map((m) => ({
                      issue: m.issue,
                      path: m.path,
                      articleId: m.article.id,
                      title: m.article.title || '',
                    })),
                  });
                },
              }, [
                el('span', { className: 'row-main' }, [
                  el('span', { className: 'row-title', textContent: article.title }),
                  article.summary ? el('span', { className: 'row-summary', textContent: article.summary }) : null,
                  el('span', { className: 'row-meta', textContent: meta }),
                ]),
                makeChevronIcon(),
              ]),
            ]);
          })),
        ])
      );
    }
  }

  const renderArchiveEntryRow = (entry) => {
    const isCurrentEntry = isSameIssueAsCurrent(entry);
    const isActive = state.activeIssuePath === entry.path || (isCurrentEntry && state.activeIssuePath === CURRENT_DATA_PATH);
    const statusLabel =
      entry.status === 'synthetic'
        ? '模拟样刊'
        : entry.status === 'draft'
          ? (hasVerifiedTrialForEntry(entry.id, entry.revision, entry.path) ? PRIVATE_TRIAL_LABEL : '真实候选 · 待审')
          : '';
    const meta = [
      isCurrentEntry ? '本期' : '往期',
      entry.id || '',
      formatRevisionLabel(entry.revision),
      formatReadingTime(entry.readingMinutes),
      statusLabel,
    ]
      .filter(Boolean)
      .join(' · ');
    return el('div', { className: 'list-row' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'row-button',
          onClick: async () => {
            if (isCurrentEntry) {
              await returnToToday();
              return;
            }
            const ok = await loadIssueByPath(entry.path);
            if (ok) navigateToTab('today');
          },
        },
        [
          el('span', { className: 'row-main' }, [
            el('span', { className: 'row-title', textContent: formatDateLabel(entry.date) }),
            meta ? el('span', { className: 'row-meta', textContent: meta }) : null,
          ]),
          isActive
            ? el('span', { className: 'date-eyebrow', textContent: '当前' })
            : makeChevronIcon(),
        ]
      ),
    ]);
  };

  const currentEntries = sortedArchives.filter((entry) => isSameIssueAsCurrent(entry));
  const pastEntries = sortedArchives.filter((entry) => !isSameIssueAsCurrent(entry));

  if (currentEntries.length > 0) {
    browseNodes.push(
      el('section', { className: 'group-section archives-current-section', 'aria-label': '本期' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { className: 'group-title', textContent: '本期' }),
          el('span', { className: 'group-count', textContent: `${currentEntries.length} 期` }),
        ]),
        el('div', { className: 'inset-group' }, currentEntries.map(renderArchiveEntryRow)),
      ])
    );
  }

  browseNodes.push(
    el('section', { className: 'group-section', 'aria-label': '历史刊期列表' }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: '按刊期浏览' }),
        el('span', { className: 'group-count', textContent: `${pastEntries.length} 期` }),
      ]),
      el(
        'div',
        { className: 'inset-group' },
        pastEntries.length > 0
          ? pastEntries.map(renderArchiveEntryRow)
          : [el('div', { className: 'row-empty-text', textContent: '暂无更早的历史往期刊期。' })]
      ),
    ])
  );

  nodes.push(
    el('div', {
      id: 'archives-browse-section',
      className: 'archives-browse-section',
      hidden: hasActiveSearchFilter(),
    }, browseNodes)
  );

  return nodes;
}

/* ── World Bookshelf Views (v0.6) ── */

function buildTypoBookCover(book, { detail = false } = {}) {
  const { primary } = getBookDisplayTitles(book);
  return el('div', {
    className: `book-cover-typo${detail ? ' is-detail' : ''}`,
    'aria-hidden': 'true',
  }, [
    el('span', { className: 'book-cover-title', textContent: primary || book.title }),
    el('span', { className: 'book-cover-tag', textContent: '文字封面' }),
  ]);
}

function createVerifiedCoverImg(book, objectUrl, detail, targetNode) {
  const { primary } = getBookDisplayTitles(book);
  const frame = el('div', {
    className: `book-cover-frame${detail ? ' is-detail' : ''}`,
  });
  const img = el('img', {
    className: 'book-cover-img',
    src: objectUrl,
    alt: `${primary} 英文原版封面`,
    loading: detail ? 'eager' : 'lazy',
    decoding: 'async',
  });
  img.addEventListener('error', () => {
    revokeCoverCacheEntry(book.cover.sha256);
    const fallback = buildTypoBookCover(book, { detail });
    if (typeof frame.replaceWith === 'function') {
      frame.replaceWith(fallback);
    } else if (typeof replaceChildren === 'function') {
      frame.className = `book-cover-typo${detail ? ' is-detail' : ''}`;
      replaceChildren(frame, fallback.children);
    }
  });
  frame.appendChild(img);
  if (targetNode && typeof targetNode.replaceWith === 'function') {
    targetNode.replaceWith(frame);
  }
  return frame;
}

function buildBookCover(book, { detail = false } = {}) {
  if (!isValidApprovedCover(book)) {
    return buildTypoBookCover(book, { detail });
  }
  const { sha256 } = book.cover;
  const cached = state.booksCoverCache.get(sha256);
  if (cached && cached.state === 'ready' && cached.objectUrl) {
    return createVerifiedCoverImg(book, cached.objectUrl, detail, null);
  }
  const fallback = buildTypoBookCover(book, { detail });
  if (cached && cached.state === 'failed') {
    return fallback;
  }
  // Start with typographic fallback; NEVER render an unverified cover path.
  fallback.setAttribute('data-cover-sha256', sha256);
  verifyAndLoadCoverBytes(book).then((objectUrl) => {
    if (!objectUrl) return;
    const currentHash = typeof fallback.getAttribute === 'function'
      ? fallback.getAttribute('data-cover-sha256')
      : fallback.attrs && fallback.attrs['data-cover-sha256'];
    if (currentHash !== sha256) return;
    createVerifiedCoverImg(book, objectUrl, detail, fallback);
  });
  return fallback;
}

function bookPointKindLabel(kind) {
  if (kind === 'author') return ['作者观点', 'is-author'];
  if (kind === 'fact') return ['研究事实', 'is-fact'];
  return ['编辑推论', 'is-editorial'];
}

function formatRecommendedEditionYear(year) {
  return Number.isInteger(year) && year > 0
    ? `所荐英文版出版：${year}年`
    : '所荐英文版出版：年份未标注';
}

function renderBookRow(book) {
  const wanted = isWantRead(book.editionId);
  const { primary, secondary, zhBadge } = getBookDisplayTitles(book);
  const meta = [book.author, formatRecommendedEditionYear(book.year), book.difficulty, `适合：${book.audience}`]
    .filter(Boolean).join(' · ');
  return el('div', { className: 'list-row' }, [
    el('button', {
      type: 'button',
      className: 'book-row-btn',
      onClick: () => openBook(book.editionId),
    }, [
      buildBookCover(book),
      el('span', { className: 'row-main' }, [
        el('span', { className: 'row-title' }, [
          primary,
          zhBadge ? el('span', { className: 'book-zh-pill', textContent: zhBadge }) : null,
          wanted ? el('span', { className: 'book-want-pill', textContent: '想读' }) : null,
        ]),
        secondary ? el('span', { className: 'book-orig-title', textContent: secondary }) : null,
        el('span', { className: 'row-summary', textContent: book.reason }),
        el('span', { className: 'row-meta', textContent: meta }),
      ]),
      makeChevronIcon(),
    ]),
  ]);
}

function renderBooksV2DaySection(entry, today) {
  const cached = state.booksV2DayCache.get(entry.date);
  if (!cached) {
    loadBooksV2DayIfNeeded(entry);
  }
  const isToday = entry.date === today;
  const revLabel = formatRevisionLabel(entry.revision);
  const dateHeading = `${formatDateLabel(entry.date)}${isToday ? ' · 今日' : ''}${revLabel ? ` · ${revLabel}` : ''}`;
  const countLabel = entry.count === 0 ? '0 本' : `${entry.count} 本`;

  if (!cached || cached.state === 'loading') {
    return el('section', { className: 'group-section', 'aria-label': dateHeading }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: dateHeading }),
        el('span', { className: 'group-count', textContent: countLabel }),
      ]),
      el('div', { className: 'inset-group' }, [
        el('div', { className: 'row-empty-text', textContent: '正在读取并校验当日书单…' }),
      ]),
    ]);
  }

  if (cached.state === 'invalid') {
    return el('section', { className: 'group-section', 'aria-label': dateHeading }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: dateHeading }),
        el('span', { className: 'group-count', textContent: '校验失败' }),
      ]),
      el('div', { className: 'inset-group' }, [
        el('div', { className: 'row-empty-text', textContent: '该日书单哈希或格式校验未通过，为避免误导已暂停显示。' }),
      ]),
    ]);
  }

  if (cached.state === 'unavailable') {
    return el('section', { className: 'group-section', 'aria-label': dateHeading }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: dateHeading }),
        el('span', { className: 'group-count', textContent: '不可用' }),
      ]),
      el('div', { className: 'inset-group' }, [
        el('div', { className: 'row-empty-text', textContent: '该日书单文件暂不可用或尚未缓存。' }),
      ]),
    ]);
  }

  const day = cached.day;
  const releasedText = formatLabeledTime('书单收录', day.releasedAt);
  const reviewedText = formatLabeledTime('编辑审阅', day.reviewedAt);

  return el('section', { className: 'group-section', 'aria-label': dateHeading }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', textContent: dateHeading }),
      el('span', { className: 'group-count', textContent: `${day.books.length} 本` }),
    ]),
    day.books.length === 0
      ? el('div', { className: 'inset-group' }, [
          el('div', { className: 'row-empty-text', textContent: `当日暂无推荐（已确认空单） · ${reviewedText}` }),
        ])
      : el('div', { className: 'inset-group' }, [
          ...day.books.map((book) => renderBookRow(book)),
          el('div', { className: 'list-row book-day-meta-row' }, [
            el('span', { className: 'row-meta', textContent: `${releasedText} · ${reviewedText}` }),
          ]),
        ]),
  ]);
}

function renderBooksView() {
  loadBooksIfNeeded();
  const isV2 = state.booksMode === 'v2';
  const nodes = [
    buildLargeHeader('书架', {
      eyebrow: isV2 ? '每日书荐 · 独立选读' : '每周精选 · 独立选读',
      subtitle: '不计入每日阅读进度。仅展示已独立审验的书目与官方来源依据。',
    }),
  ];

  if (state.booksState === 'idle' || state.booksState === 'loading') {
    nodes.push(buildStateCard('正在读取书架…', '仅加载同源本地静态数据。'));
    return nodes;
  }

  if (state.booksState === 'invalid') {
    nodes.push(buildStateCard('书单数据暂不可用', '本地书架文件格式校验未通过，为避免误导已暂停显示。'));
    return nodes;
  }

  if (state.booksState === 'unavailable') {
    nodes.push(buildStateCard('书架暂未收录已审书单', '当前刊期版本未配置书架文件，你可以先阅读今日精选或往期内容。'));
    return nodes;
  }

  if (isV2) {
    if (state.booksV2Days.length === 0) {
      nodes.push(buildStateCard('暂无已审日书单', '当前尚未收录每日书荐记录，不以营销榜单凑数。'));
      return nodes;
    }
    const { today, recentDays, olderDays } = getBooksV2Split();
    if (recentDays.length === 0 && !state.booksV2ShowAllHistory) {
      nodes.push(buildStateCard(
        '近 7 日暂无新书荐',
        '不以历史书单冒充今日。你可以展开查看完整历史归档。',
        olderDays.length > 0 ? [
          el('button', {
            type: 'button',
            className: 'secondary-btn',
            textContent: `查看历史书单（${olderDays.length} 天）`,
            onClick: () => {
              state.booksV2ShowAllHistory = true;
              for (const entry of olderDays) loadBooksV2DayIfNeeded(entry);
              render(false);
            },
          }),
        ] : []
      ));
      return nodes;
    }
    for (const entry of recentDays) {
      nodes.push(renderBooksV2DaySection(entry, today));
    }
    if (olderDays.length > 0) {
      if (state.booksV2ShowAllHistory) {
        for (const entry of olderDays) {
          nodes.push(renderBooksV2DaySection(entry, today));
        }
        nodes.push(
          el('div', { className: 'books-history-toggle-wrap' }, [
            el('button', {
              type: 'button',
              className: 'secondary-btn books-history-toggle',
              textContent: '收起较早历史书单',
              onClick: () => {
                state.booksV2ShowAllHistory = false;
                render(false);
              },
            }),
          ])
        );
      } else {
        nodes.push(
          el('div', { className: 'books-history-toggle-wrap' }, [
            el('button', {
              type: 'button',
              className: 'secondary-btn books-history-toggle',
              textContent: `查看历史书单（${olderDays.length} 天）`,
              onClick: () => {
                state.booksV2ShowAllHistory = true;
                for (const entry of olderDays) loadBooksV2DayIfNeeded(entry);
                render(false);
              },
            }),
          ])
        );
      }
    }
    return nodes;
  }

  // Legacy v1 fallback (never infers "today" from weekStart)
  const hasAnyBooks = state.booksWeeks.some((w) => Array.isArray(w.books) && w.books.length > 0);
  if (!hasAnyBooks) {
    nodes.push(buildStateCard('暂无已审书目', '本周暂未收录符合依据要求的书单，不以营销榜单凑数。'));
    return nodes;
  }

  for (const w of state.booksWeeks) {
    const weekLabel = `${formatDateLabel(w.weekStart)} 周 · r${w.revision}`;
    const reviewedText = formatLabeledTime('审阅', w.reviewedAt);
    nodes.push(
      el('section', { className: 'group-section', 'aria-label': weekLabel }, [
        el('div', { className: 'group-header' }, [
          el('h2', { className: 'group-title', textContent: weekLabel }),
          el('span', { className: 'group-count', textContent: `${w.books.length} 本` }),
        ]),
        w.books.length === 0
          ? el('div', { className: 'inset-group' }, [
              el('div', { className: 'row-empty-text', textContent: `本周暂无推荐 · ${reviewedText}` }),
            ])
          : el('div', { className: 'inset-group' }, [
              ...w.books.map((book) => renderBookRow(book)),
              el('div', { className: 'list-row book-day-meta-row' }, [
                el('span', { className: 'row-meta', textContent: reviewedText }),
              ]),
            ]),
      ])
    );
  }

  return nodes;
}

function renderBookDetailView() {
  loadBooksIfNeeded();
  const editionId = state.route.articleId;
  const entry = state.booksByEdition.get(editionId);
  if (state.booksState === 'idle' || state.booksState === 'loading') {
    return [buildStateCard('正在读取书目详情…', '请稍候。')];
  }
  if (!entry && state.booksMode === 'v2') {
    const search = state.booksV2EditionSearch.get(editionId);
    if (!search && typeof fetch === 'function') {
      ensureBookV2EditionLoaded(editionId);
      return [buildStateCard('正在读取历史书单…', '正在按需校验该书所属日期的本地数据，请稍候。')];
    }
    if (search && search.state === 'loading') {
      return [buildStateCard('正在读取历史书单…', '正在按需校验该书所属日期的本地数据，请稍候。')];
    }
    if (search && search.state === 'invalid') {
      return [buildStateCard(
        '书目校验未通过',
        '该书所属日书单未通过哈希或格式校验，为避免误导已暂停显示。',
        [el('button', { type: 'button', className: 'secondary-btn', textContent: '返回书架', onClick: () => goBackFromBook() })]
      )];
    }
    if (search && search.state === 'unavailable') {
      return [buildStateCard(
        '书目暂不可用',
        '该书所属历史日书单读取失败或尚未缓存，稍后可重试。',
        [el('button', { type: 'button', className: 'secondary-btn', textContent: '返回书架', onClick: () => goBackFromBook() })]
      )];
    }
  }
  if (!entry) {
    return [buildStateCard(
      '书目暂不可用',
      '当前书架数据中未找到该版本记录。',
      [el('button', { type: 'button', className: 'secondary-btn', textContent: '返回书架', onClick: () => goBackFromBook() })]
    )];
  }
  const b = entry.book;
  const wanted = isWantRead(b.editionId);
  const { primary, secondary, zhBadge } = getBookDisplayTitles(b);
  const hasApprovedCover = isValidApprovedCover(b);
  const pubMeta = [
    b.author,
    b.translator ? `译者：${b.translator}` : '',
    b.publisher,
    formatRecommendedEditionYear(b.year),
    b.isbn ? `ISBN ${b.isbn}` : '',
  ].filter(Boolean).join(' · ');
  const issueLabel = entry.date
    ? `书单日期：${formatDateLabel(entry.date)} · r${entry.revision}`
    : `${formatDateLabel(entry.weekStart)} 周 · r${entry.revision}`;
  const timeMeta = [
    entry.releasedAt ? formatLabeledTime('书单收录', entry.releasedAt) : '',
    formatLabeledTime('编辑审阅', entry.reviewedAt),
    `难度：${b.difficulty}`,
  ].filter(Boolean).join(' · ');

  const shell = el('article', { className: 'article-shell' }, [
    el('div', { className: 'book-detail-head' }, [
      buildBookCover(b, { detail: true }),
      el('div', { className: 'book-detail-meta' }, [
        el('div', { className: 'article-eyebrow' }, [
          el('span', { className: 'article-cat-label', textContent: issueLabel }),
          zhBadge ? el('span', { className: 'book-zh-pill', textContent: zhBadge }) : null,
        ]),
        el('h1', { className: 'article-title', textContent: primary }),
        secondary ? el('p', { className: 'book-orig-title is-detail', textContent: secondary }) : null,
        el('p', { className: 'row-meta', textContent: pubMeta }),
        el('p', { className: 'row-meta', textContent: timeMeta }),
        !hasApprovedCover ? el('p', { className: 'row-meta book-cover-note', textContent: '当前暂无授权原版封面，已使用文字封面并保留原出版社版次页。' }) : null,
      ]),
    ]),
    el('div', { className: 'book-actions-row' }, [
      el('button', {
        type: 'button',
        className: `want-read-btn${wanted ? ' is-active' : ''}`,
        'aria-pressed': String(wanted),
        textContent: wanted ? '已在想读书单' : '加入想读',
        onClick: () => {
          toggleWantRead(entry);
          render(false);
        },
      }),
      el('span', { className: 'book-local-note', textContent: '收藏仅保存在本地' }),
      isValidBookUrl(b.editionUrl)
        ? el('a', {
            className: 'secondary-btn',
            href: b.editionUrl,
            target: '_blank',
            rel: 'noopener noreferrer',
            textContent: '官方版本依据',
          })
        : null,
      (b.titleZhStatus === 'official' || b.titleZhStatus === 'reference') && isValidBookUrl(b.titleZhSource)
        ? el('a', {
            className: 'secondary-btn',
            href: b.titleZhSource,
            target: '_blank',
            rel: 'noopener noreferrer',
            textContent: '译名来源',
          })
        : null,
    ]),
    el('aside', { className: 'significance-callout', 'aria-label': '推荐理由与问题' }, [
      el('h2', { textContent: '这本书回答什么问题' }),
      el('p', { textContent: b.question }),
    ]),
    el('div', { className: 'article-body' }, [
      el('section', { className: 'article-section' }, [
        el('h2', { textContent: '推荐理由' }),
        el('p', { textContent: b.reason }),
      ]),
      el('section', { className: 'article-section' }, [
        el('h2', { textContent: '三个核心要点与依据' }),
        el('div', { className: 'inset-group' }, b.points.map((p) => {
          const [kindText, kindCls] = bookPointKindLabel(p.kind);
          return el('div', { className: 'list-row evidence-row' }, [
            el('div', { className: 'evidence-meta' }, [
              el('span', { className: `book-point-kind ${kindCls}`, textContent: kindText }),
            ]),
            el('p', { className: 'evidence-text', textContent: p.text }),
            isValidBookUrl(p.sourceUrl)
              ? el('a', {
                  className: 'source-link',
                  href: p.sourceUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  textContent: p.sourceUrl,
                })
              : null,
          ]);
        })),
      ]),
      el('section', { className: 'article-section' }, [
        el('h2', { textContent: '可应用的思维方法' }),
        el('div', { className: 'inset-group evidence-row' }, b.methods.map((m, mIdx) => {
          const ptrDate = entry && (entry.date || entry.weekStart);
          const ptrRev = entry && entry.revision;
          const canSave = isValidCalendarDate(ptrDate) && Number.isSafeInteger(ptrRev) && ptrRev >= 1 && TAKEAWAY_ID_RE.test(b.editionId || '');
          const ptr = canSave ? { type: 'book', date: ptrDate, id: b.editionId, revision: ptrRev, methodIndex: mIdx } : null;
          const saved = ptr ? isTakeawaySaved(ptr) : false;
          return el('div', { id: `book-method-${mIdx}`, className: 'book-method-item' }, [
            el('p', { className: 'book-method-name', textContent: m.method }),
            el('p', { className: 'book-method-example', textContent: m.example }),
            ptr
              ? el('button', {
                  type: 'button',
                  className: `secondary-btn toolbox-save-btn${saved ? ' is-active' : ''}`,
                  'aria-pressed': String(saved),
                  textContent: saved ? '已存工具箱' : '保存到工具箱',
                  onClick: () => {
                    toggleTakeaway(ptr);
                    render(false);
                  },
                })
              : null,
          ]);
        })),
      ]),
      el('section', { className: 'article-section' }, [
        el('h2', { textContent: '适合人群' }),
        el('p', { textContent: b.audience }),
      ]),
      el('section', { className: 'article-section' }, [
        el('h2', { textContent: '局限与争议' }),
        el('p', { textContent: b.limitations }),
      ]),
      el('section', { className: 'article-section' }, [
        el('h2', { textContent: '阅读建议' }),
        el('p', { textContent: b.advice }),
      ]),
    ]),
  ]);

  return [shell];
}

/* ── WM100-12: Toolbox, Safe Share, Local Export & Safe Updates ── */

const TAKEAWAY_ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/i;
const RELEASE_ID_HEX_RE = /^[a-f0-9]{64}$/;

function validateTakeawayPointer(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length !== 5) return null;
  if (raw.type === 'deep') {
    if (!Object.hasOwn(raw, 'sectionIndex')) return null;
    if (!isValidCalendarDate(raw.date)) return null;
    if (typeof raw.id !== 'string' || !TAKEAWAY_ID_RE.test(raw.id)) return null;
    if (!Number.isSafeInteger(raw.revision) || raw.revision < 1) return null;
    if (!Number.isSafeInteger(raw.sectionIndex) || raw.sectionIndex < 0) return null;
    return {
      type: 'deep',
      date: raw.date,
      id: raw.id,
      revision: raw.revision,
      sectionIndex: raw.sectionIndex,
    };
  }
  if (raw.type === 'book') {
    if (!Object.hasOwn(raw, 'methodIndex')) return null;
    if (!isValidCalendarDate(raw.date)) return null;
    if (typeof raw.id !== 'string' || !TAKEAWAY_ID_RE.test(raw.id)) return null;
    if (!Number.isSafeInteger(raw.revision) || raw.revision < 1) return null;
    if (!Number.isSafeInteger(raw.methodIndex) || raw.methodIndex < 0) return null;
    return {
      type: 'book',
      date: raw.date,
      id: raw.id,
      revision: raw.revision,
      methodIndex: raw.methodIndex,
    };
  }
  return null;
}

function takeawayEquals(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  if (a.date !== b.date || a.id !== b.id || a.revision !== b.revision) return false;
  return a.type === 'deep' ? a.sectionIndex === b.sectionIndex : a.methodIndex === b.methodIndex;
}

function loadTakeaways() {
  try {
    const raw = localStorage.getItem(TAKEAWAYS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out = [];
    for (const item of parsed) {
      const valid = validateTakeawayPointer(item);
      if (valid && !out.some((x) => takeawayEquals(x, valid))) {
        out.push(valid);
      }
    }
    return out;
  } catch {
    return [];
  }
}

function ensureTakeawaysLoaded() {
  if (!state.takeawaysLoaded) {
    state.takeaways = loadTakeaways();
    state.takeawaysLoaded = true;
  }
  return state.takeaways;
}

function saveTakeaways(list) {
  try {
    const clean = [];
    for (const item of Array.isArray(list) ? list : []) {
      const valid = validateTakeawayPointer(item);
      if (valid && !clean.some((x) => takeawayEquals(x, valid))) {
        clean.push(valid);
      }
    }
    localStorage.setItem(TAKEAWAYS_KEY, JSON.stringify(clean));
    state.takeaways = clean;
    state.takeawaysLoaded = true;
    return true;
  } catch {
    return false;
  }
}

function isTakeawaySaved(pointer) {
  const valid = validateTakeawayPointer(pointer);
  if (!valid) return false;
  return ensureTakeawaysLoaded().some((x) => takeawayEquals(x, valid));
}

function toggleTakeaway(pointer) {
  const valid = validateTakeawayPointer(pointer);
  if (!valid) return false;
  const list = ensureTakeawaysLoaded();
  const exists = list.some((x) => takeawayEquals(x, valid));
  const next = exists ? list.filter((x) => !takeawayEquals(x, valid)) : [...list, valid];
  const ok = saveTakeaways(next);
  if (ok) {
    announce(exists ? '已从工具箱移除' : '已保存到个人工具箱');
  } else {
    announce('本地保存失败，未修改工具箱');
  }
  return ok;
}

function scrollToPendingAnchor() {
  if (!state.pendingAnchorId) return false;
  const target = typeof document !== 'undefined' && typeof document.getElementById === 'function'
    ? document.getElementById(state.pendingAnchorId)
    : null;
  if (!target) return false;
  state.pendingAnchorId = '';
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ behavior: getScrollBehavior(), block: 'start' });
  }
  return true;
}

function resolveTakeawayDisplay(ptr) {
  if (ptr.type === 'deep') {
    const cached = state.deepDayCache.get(ptr.date);
    const day = cached && cached.state === 'ready' ? cached.day : null;
    const art = day && day.article;
    const exactMatch = Boolean(
      art &&
      day.date === ptr.date &&
      day.revision === ptr.revision &&
      art.id === ptr.id &&
      Array.isArray(art.sections) &&
      ptr.sectionIndex >= 0 &&
      ptr.sectionIndex < art.sections.length &&
      art.sections[ptr.sectionIndex]
    );
    if (exactMatch) {
      const sec = art.sections[ptr.sectionIndex];
      return {
        available: true,
        anchorId: `sec-${ptr.sectionIndex}`,
        title: sec.heading ? `${art.title} · ${sec.heading}` : art.title,
        meta: `深读方法 · ${formatDateLabel(ptr.date)} · r${ptr.revision} · 第 ${ptr.sectionIndex + 1} 节`,
        onOpen: () => {
          state.pendingAnchorId = `sec-${ptr.sectionIndex}`;
          openDeep(ptr.date, { resume: false, day });
          scrollToPendingAnchor();
        },
      };
    }
    return {
      available: false,
      anchorId: null,
      title: '深读出处暂不可用（保留指针）',
      meta: `深读 · ${formatDateLabel(ptr.date)} · ${ptr.id} · r${ptr.revision} · 节 #${ptr.sectionIndex}`,
      onOpen: () => openDeep(ptr.date, { resume: false }),
    };
  }
  const entry = state.booksByEdition.get(ptr.id);
  const book = entry && entry.book ? entry.book : null;
  const entryDate = entry ? (entry.date || entry.weekStart) : '';
  const exactBookMatch = Boolean(
    book &&
    entryDate === ptr.date &&
    entry.revision === ptr.revision &&
    book.editionId === ptr.id &&
    Array.isArray(book.methods) &&
    ptr.methodIndex >= 0 &&
    ptr.methodIndex < book.methods.length &&
    book.methods[ptr.methodIndex] &&
    typeof book.methods[ptr.methodIndex].method === 'string' &&
    book.methods[ptr.methodIndex].method.trim()
  );
  if (exactBookMatch) {
    const m = book.methods[ptr.methodIndex];
    const titles = getBookDisplayTitles(book);
    return {
      available: true,
      anchorId: `book-method-${ptr.methodIndex}`,
      title: `${titles.primary} · ${m.method}`,
      meta: `书荐方法 · ${formatDateLabel(ptr.date)} · r${ptr.revision} · 方法 ${ptr.methodIndex + 1}`,
      onOpen: () => {
        state.pendingAnchorId = `book-method-${ptr.methodIndex}`;
        openBook(ptr.id);
        scrollToPendingAnchor();
      },
    };
  }
  return {
    available: false,
    anchorId: null,
    title: '书荐出处暂不可用（保留指针）',
    meta: `书荐 · ${formatDateLabel(ptr.date)} · ${ptr.id} · r${ptr.revision} · 方法 #${ptr.methodIndex}`,
    onOpen: () => openBook(ptr.id),
  };
}

function buildToolboxSection() {
  const list = ensureTakeawaysLoaded();
  const deepCount = list.filter((p) => p.type === 'deep').length;
  const bookCount = list.filter((p) => p.type === 'book').length;
  const activeFilter = ['all', 'deep', 'book'].includes(state.toolboxFilter) ? state.toolboxFilter : 'all';
  const filtered = activeFilter === 'all' ? list : list.filter((p) => p.type === activeFilter);

  const filterButtons = [
    { key: 'all', label: `全部 ${list.length}` },
    { key: 'deep', label: `深读方法 ${deepCount}` },
    { key: 'book', label: `书荐方法 ${bookCount}` },
  ];

  return el('section', { id: 'toolbox-section', className: 'group-section', 'aria-label': '个人知识工具箱' }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', textContent: '个人知识工具箱' }),
      el('span', { className: 'group-count', textContent: `${list.length} 条` }),
    ]),
    el('div', { className: 'toolbox-filters', role: 'group', 'aria-label': '工具箱筛选' }, filterButtons.map((f) =>
      el('button', {
        type: 'button',
        className: `toolbox-filter-btn${activeFilter === f.key ? ' is-active' : ''}`,
        'aria-pressed': String(activeFilter === f.key),
        textContent: f.label,
        onClick: () => {
          state.toolboxFilter = f.key;
          render(false);
        },
      })
    )),
    el('div', { className: 'inset-group' }, filtered.length === 0
      ? [
          el('div', { className: 'list-row' }, [
            el('p', {
              className: 'row-empty-text',
              textContent: list.length === 0
                ? '暂未保存方法指针。可在深读或书荐详情点击「保存到工具箱」。仅保存出处指针，不复制正文。'
                : '当前筛选下暂无条目。',
            }),
          ]),
        ]
      : filtered.map((ptr) => {
          const info = resolveTakeawayDisplay(ptr);
          return el('div', { className: `list-row toolbox-row${info.available ? '' : ' is-unavailable'}` }, [
            el('div', { className: 'toolbox-row-main' }, [
              el('p', { className: 'row-title', textContent: info.title }),
              el('p', { className: 'row-meta', textContent: info.meta }),
            ]),
            el('div', { className: 'toolbox-row-actions' }, [
              el('button', {
                type: 'button',
                className: 'secondary-btn toolbox-action-btn',
                textContent: '打开出处',
                onClick: info.onOpen,
              }),
              el('button', {
                type: 'button',
                className: 'secondary-btn toolbox-action-btn',
                textContent: '移除',
                onClick: () => {
                  toggleTakeaway(ptr);
                  render(false);
                },
              }),
            ]),
          ]);
        })
    ),
  ]);
}

/* ── Safe Exact Public Sharing ── */

function canSharePublishedStatus(status) {
  return status === 'published';
}

function buildSafeShareUrl(hash) {
  if (typeof hash !== 'string' || !hash.startsWith('#')) return null;
  const raw = hash.slice(1);
  if (!raw || raw.length > 200 || /[\x00-\x1f\x7f<>'"\\]/.test(raw) || /%2f|%5c/i.test(raw)) return null;
  const isDeep = /^deep\/(\d{4}-\d{2}-\d{2})$/.exec(raw);
  const isArt = /^article\/([^/]+)\/([^/]+)$/.exec(raw);
  const isBook = /^book\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(raw);
  const isCat = categoryForTab(raw);
  if (isDeep) {
    if (!isValidCalendarDate(isDeep[1])) return null;
  } else if (isArt) {
    try {
      if (!isSafeRouteSegment(decodeURIComponent(isArt[1])) || !isSafeRouteSegment(decodeURIComponent(isArt[2]))) {
        return null;
      }
    } catch {
      return null;
    }
  } else if (isBook) {
    if (isBook[1].length > 80) return null;
  } else if (!isCat) {
    return null;
  }
  const base = (window.location && typeof window.location.origin === 'string' && window.location.origin !== 'null')
    ? `${window.location.origin}${window.location.pathname || '/'}`
    : (window.location && typeof window.location.href === 'string' ? window.location.href.split('#')[0] : '');
  if (!base || !/^https?:\/\//i.test(base)) return null;
  return `${base}${hash}`;
}

async function handleShareAction({ title, hash, status }) {
  if (!canSharePublishedStatus(status)) {
    announce('私有或模拟内容禁止公开分享');
    return { ok: false, reason: 'not-published' };
  }
  const url = buildSafeShareUrl(hash);
  if (!url) {
    announce('链接校验未通过，无法分享');
    return { ok: false, reason: 'invalid-url' };
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: String(title || '世界杂志'), url });
      announce('已唤起系统分享');
      return { ok: true, method: 'native', url };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        announce('已取消分享');
        return { ok: false, reason: 'aborted' };
      }
      // fall through to clipboard
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(url);
      announce('已复制公开链接');
      return { ok: true, method: 'clipboard', url };
    } catch {
      announce('复制失败，请手动复制地址栏链接');
      return { ok: false, reason: 'clipboard-failed' };
    }
  }
  announce('当前环境不支持自动分享，请手动复制地址栏链接');
  return { ok: false, reason: 'unsupported' };
}

function buildShareButton({ title, hash, status }) {
  if (!canSharePublishedStatus(status)) {
    return el('span', {
      className: 'share-disabled-note',
      textContent: '私有/模拟内容，禁止公开分享',
    });
  }
  return el('button', {
    type: 'button',
    className: 'secondary-btn share-action-btn',
    textContent: '分享链接',
    onClick: () => {
      handleShareAction({ title, hash, status });
    },
  });
}

/* ── Local Export UI (WM100-13 contract: ./local-export.mjs) ── */

async function resolveLocalExportFn() {
  if (typeof globalThis !== 'undefined' && typeof globalThis.__wmCreateLocalExport === 'function') {
    return globalThis.__wmCreateLocalExport;
  }
  try {
    const mod = await import('./local-export.mjs');
    if (mod && typeof mod.createLocalExport === 'function') return mod.createLocalExport;
  } catch {
    return null;
  }
  return null;
}

async function handleLocalExportClick() {
  state.exportMessage = '';
  state.exportIsError = false;
  try {
    const fn = await resolveLocalExportFn();
    if (!fn) {
      state.exportMessage = '当前预览未包含本地导出模块（./local-export.mjs），未导出任何文件，本地数据已保留。';
      state.exportIsError = true;
      announce(state.exportMessage);
      render(false);
      return { ok: false, reason: 'module-unavailable' };
    }
    const result = fn(window.localStorage, { userInitiated: true });
    if (!result || typeof result.json !== 'string') {
      throw new Error('EXPORT_INVALID_DATA');
    }
    if (typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof document !== 'undefined') {
      const blob = new Blob([result.json], { type: 'application/json;charset=utf-8' });
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `world-magazine-export-${beijingToday()}.json`;
      if (a.style) a.style.display = 'none';
      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(a);
        if (typeof a.click === 'function') a.click();
        if (typeof a.remove === 'function') a.remove();
      }
      setTimeout(() => {
        if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(objUrl);
      }, 1000);
    }
    state.exportMessage = `已生成本地导出 JSON（${result.byteLength ?? result.json.length} 字节）。文件含个人阅读记录，请妥善保存。`;
    state.exportIsError = false;
    announce('本地导出已完成');
    render(false);
    return { ok: true, byteLength: result.byteLength ?? result.json.length };
  } catch (err) {
    const code = err && typeof err.message === 'string' ? err.message : 'EXPORT_FAILED';
    state.exportMessage = `导出失败（${code}），未生成文件，本地数据均已保留。`;
    state.exportIsError = true;
    announce('本地导出失败');
    render(false);
    return { ok: false, reason: code };
  }
}

function buildLocalExportSection() {
  return el('section', { id: 'local-export-section', className: 'group-section', 'aria-label': '本地数据导出' }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', textContent: '本地数据导出' }),
    ]),
    el('div', { className: 'inset-group' }, [
      el('div', { className: 'list-row local-export-row' }, [
        el('p', {
          className: 'pref-reset-note',
          textContent: '仅在主动点击时导出本地阅读记录（已读、收藏、偏好、续读位置、想读、工具箱指针）。无上传、无云同步、不支持导入恢复。',
        }),
        el('button', {
          type: 'button',
          className: 'secondary-btn local-export-btn',
          textContent: '导出本地阅读记录',
          onClick: () => {
            handleLocalExportClick();
          },
        }),
        state.exportMessage
          ? el('p', {
              className: `local-export-status${state.exportIsError ? ' is-error' : ''}`,
              role: state.exportIsError ? 'alert' : 'status',
              textContent: state.exportMessage,
            })
          : null,
      ]),
    ]),
  ]);
}

/* ── Safe Update Prompt UI (WM100-07 / WM100-14 contract: window.wmUpdates) ── */

function applyUpdateStatus(detail, { preserveError = false } = {}) {
  if (!detail || typeof detail !== 'object') return;
  state.updateStatus = {
    version: typeof detail.version === 'string' ? detail.version : '',
    today: typeof detail.today === 'string' ? detail.today : beijingToday(),
    current: detail.current && typeof detail.current === 'object' ? detail.current : null,
    waiting: detail.waiting && typeof detail.waiting === 'object' ? detail.waiting : null,
  };
  if (!preserveError && state.updateStatus.waiting && state.updateStatus.waiting.releaseId !== state.updateDismissedReleaseId) {
    state.updateError = '';
  }
  render(false);
}

async function syncWmUpdates({ preserveError = false } = {}) {
  if (typeof window === 'undefined' || !window.wmUpdates || typeof window.wmUpdates.state !== 'function') {
    return null;
  }
  try {
    const next = await window.wmUpdates.state();
    applyUpdateStatus(next, { preserveError });
    return next;
  } catch {
    return null;
  }
}

async function checkWmUpdates() {
  if (typeof window === 'undefined' || !window.wmUpdates || typeof window.wmUpdates.check !== 'function') {
    state.updateError = '当前环境未挂载离线更新接口（wmUpdates）。';
    render(false);
    return null;
  }
  state.updateError = '';
  try {
    const next = await window.wmUpdates.check();
    applyUpdateStatus(next);
    announce('已检查更新状态');
    return next;
  } catch {
    state.updateError = '检查更新失败，可继续离线阅读当前版本。';
    render(false);
    return null;
  }
}

function persistBeforeUpdate(expectedReleaseId = '') {
  if (expectedReleaseId) {
    const waiting = state.updateStatus && state.updateStatus.waiting;
    if (!waiting || waiting.releaseId !== expectedReleaseId) {
      return false;
    }
  }
  try {
    if (typeof localStorage === 'undefined' || !localStorage || typeof localStorage.setItem !== 'function') {
      return false;
    }
    saveCurrentScroll();
    flushPendingArticleScroll();
    const sorted = Array.from(state.readingPositions.entries())
      .sort((a, b) => Date.parse(b[1].updatedAt) - Date.parse(a[1].updatedAt))
      .slice(0, MAX_READING_POSITIONS);
    state.readingPositions = new Map(sorted);
    const entries = {};
    for (const [k, v] of sorted) entries[k] = v;
    const posPayload = JSON.stringify({ schemaVersion: 1, entries });
    localStorage.setItem(READING_POS_KEY, posPayload);
    const prefsPayload = JSON.stringify(state.prefs);
    localStorage.setItem(STORAGE_KEYS.prefs, prefsPayload);
    if (typeof applyPrefs === 'function') applyPrefs();
    return true;
  } catch {
    return false;
  }
}

async function applyWaitingUpdate(releaseId) {
  if (!RELEASE_ID_HEX_RE.test(releaseId || '')) {
    state.updateError = '待更新版本标识无效，已保留当前阅读。';
    render(false);
    return false;
  }
  if (state.updateBusy) return false;
  if (typeof window === 'undefined' || !window.wmUpdates || typeof window.wmUpdates.apply !== 'function') {
    state.updateError = '当前环境不支持应用更新，请稍后重试。';
    render(false);
    return false;
  }
  const waitingNow = state.updateStatus && state.updateStatus.waiting;
  if (!waitingNow || waitingNow.releaseId !== releaseId) {
    state.updateError = '待更新目标已过期或变更，已保留当前阅读。';
    render(false);
    return false;
  }
  state.updateBusy = true;
  state.updateError = '';
  render(false);
  try {
    const applied = await window.wmUpdates.apply(releaseId, async () => persistBeforeUpdate(releaseId));
    if (applied) return true;
    state.updateError = '暂未能立即切换新版（可能存在其他标签页、存储写入失败或状态已变更），已保留当前阅读。';
    await syncWmUpdates({ preserveError: true });
    return false;
  } catch {
    state.updateError = '更新保存或切换失败，已保留当前阅读，可稍后重试。';
    await syncWmUpdates({ preserveError: true });
    return false;
  } finally {
    state.updateBusy = false;
    render(false);
  }
}

function formatWorkerDatesSummary(worker) {
  if (!worker || !worker.dates) return '日期未确认';
  const { news, deep, books } = worker.dates;
  return `新闻 ${news || '无'} · 深读 ${deep || '无'} · 书荐 ${books || '无'}`;
}

function buildUpdateBanner() {
  const waiting = state.updateStatus && state.updateStatus.waiting;
  if (!waiting || !waiting.releaseId) return null;
  if (state.updateDismissedReleaseId === waiting.releaseId) return null;
  const label = waiting.version ? `新版 v${waiting.version} 已就绪` : '新版本已就绪';
  return el('aside', { className: 'wm-update-banner', role: 'status', 'aria-label': '版本更新提示' }, [
    el('div', { className: 'wm-update-banner-body' }, [
      el('p', { className: 'wm-update-banner-title', textContent: label }),
      el('p', {
        className: 'wm-update-banner-meta',
        textContent: `待更新内容：${formatWorkerDatesSummary(waiting)}。更新前将先保存阅读位置与偏好。`,
      }),
      state.updateError
        ? el('p', { className: 'wm-update-banner-error', role: 'alert', textContent: state.updateError })
        : null,
    ]),
    el('div', { className: 'wm-update-banner-actions' }, [
      el('button', {
        type: 'button',
        className: 'primary-btn wm-update-apply-btn',
        disabled: state.updateBusy ? true : undefined,
        textContent: state.updateBusy ? '正在保存…' : '更新并重开',
        onClick: () => {
          applyWaitingUpdate(waiting.releaseId);
        },
      }),
      el('button', {
        type: 'button',
        className: 'secondary-btn wm-update-dismiss-btn',
        textContent: '稍后再说',
        onClick: () => {
          state.updateDismissedReleaseId = waiting.releaseId;
          render(false);
        },
      }),
    ]),
  ]);
}

function detectRunningModeLabel() {
  try {
    if (typeof window !== 'undefined') {
      const standaloneMedia = typeof window.matchMedia === 'function'
        && window.matchMedia('(display-mode: standalone)').matches;
      const iosStandalone = typeof navigator !== 'undefined' && navigator.standalone === true;
      if (standaloneMedia || iosStandalone) return '独立安装模式（PWA）';
    }
    if (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string' && navigator.userAgent.trim()) {
      const ua = navigator.userAgent;
      if (/iPhone|iPad|iPod/i.test(ua)) return '移动浏览器模式';
      return '浏览器模式';
    }
  } catch {
    // Fall through to unknown label.
  }
  return '运行模式暂无法确认';
}

function buildUpdateStatusSection(pageFooterText = '') {
  const st = state.updateStatus;
  const current = st && st.current;
  const waiting = st && st.waiting;
  const currentShortId = current ? formatShortReleaseId(current.releaseId) : '';
  const waitingShortId = waiting ? formatShortReleaseId(waiting.releaseId) : '';
  const pageVerMatch = /v\d+\.\d+\.\d+(?:[-+][\w.-]+)?/.exec(String(pageFooterText || ''));
  const pageVersionLabel = pageVerMatch ? pageVerMatch[0] : '页面版本未确认';
  const runningMode = detectRunningModeLabel();
  const pageSelfLine = `${pageVersionLabel} · 页面发行标识未确认 · ${runningMode}`;
  const currentText = current
    ? `SW 控制版本（非当前页面文档版本）：v${current.version || '?'}${currentShortId ? ` · 发行 ID ${currentShortId}` : ''}（${formatWorkerDatesSummary(current)}）`
    : 'SW 控制状态（非当前页面文档版本）：未确认或旧协议（刷新或联网后可检查）';
  const waitingText = waiting
    ? `SW 待更新版本：v${waiting.version || '?'}${waitingShortId ? ` · 发行 ID ${waitingShortId}` : ''}（${formatWorkerDatesSummary(waiting)}）`
    : '待更新版本：暂无';
  return el('section', { id: 'update-status-section', className: 'group-section', 'aria-label': '版本与离线状态' }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', textContent: '版本与离线状态' }),
    ]),
    el('div', { className: 'inset-group' }, [
      el('div', { className: 'list-row local-export-row' }, [
        el('p', { className: 'row-title wm-page-version-line', textContent: pageSelfLine }),
        el('p', { className: 'row-meta', textContent: currentText }),
        el('p', { className: 'row-meta', textContent: waitingText }),
        el('p', { className: 'row-meta', textContent: '下一期：审核完成后更新' }),
        state.updateError
          ? el('p', { className: 'local-export-status is-error', role: 'alert', textContent: state.updateError })
          : null,
        el('div', { className: 'toolbox-row-actions' }, [
          el('button', {
            type: 'button',
            className: 'secondary-btn wm-update-check-btn',
            textContent: '检查更新',
            onClick: () => {
              checkWmUpdates();
            },
          }),
          waiting && waiting.releaseId
            ? el('button', {
                type: 'button',
                className: 'primary-btn wm-update-apply-btn',
                disabled: state.updateBusy ? true : undefined,
                textContent: state.updateBusy ? '正在保存…' : '更新并重开',
                onClick: () => {
                  applyWaitingUpdate(waiting.releaseId);
                },
              })
            : null,
        ]),
      ]),
    ]),
  ]);
}

/* ── Saved & Settings View ── */

function renderSavedView() {
  if (state.savedItems.some((item) => item.kind === 'background')) loadBackgroundIfNeeded();
  if (state.wantReadBooks.length > 0) loadBooksIfNeeded();
  const isSettingsSub = Boolean(state.route && state.route.settingsOpen);
  if (isSettingsSub && typeof setTimeout === 'function') {
    setTimeout(() => {
      const target = typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('settings-section')
        : null;
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    }, 0);
  }
  const nodes = [
    buildLargeHeader(isSettingsSub ? '我的 · 设置' : '我的', {
      subtitle: '收藏文章、想读书单、方法工具箱与偏好设置分别保存在本机，互不混计。',
    }),
    el('div', { className: 'saved-quick-nav' }, [
      el('button', {
        type: 'button',
        className: isSettingsSub ? 'secondary-btn saved-settings-jump' : 'primary-btn saved-settings-jump',
        textContent: isSettingsSub ? '← 返回我的' : '设置',
        onClick: () => {
          if (isSettingsSub) {
            state.route = { view: 'tab', tab: 'saved', issueId: null, articleId: null };
            if (window.location.hash !== '#saved') window.location.hash = '#saved';
            render(false);
            return;
          }
          state.route = { view: 'tab', tab: 'saved', settingsOpen: true, issueId: null, articleId: null };
          if (window.location.hash !== '#saved/settings') window.location.hash = '#saved/settings';
          render(false);
          const target = typeof document !== 'undefined' && typeof document.getElementById === 'function'
            ? document.getElementById('settings-section')
            : null;
          if (target && typeof target.scrollIntoView === 'function') {
            const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
          }
        },
      }),
    ]),
  ];

  // Saved articles
  nodes.push(
    el('section', { className: 'group-section', 'aria-label': '已收藏文章' }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: '已收藏文章' }),
        el('span', { className: 'group-count', textContent: `${state.savedItems.length}` }),
      ]),
      state.savedItems.length === 0
        ? el('div', { className: 'inset-group' }, [
            el('div', { className: 'row-empty-text', textContent: '暂无收藏。在阅读页点击右上角书签即可保存。' }),
          ])
        : el(
            'div',
            { className: 'inset-group' },
            state.savedItems.map((item) => {
              const backgroundItem = item.kind === 'background' ? state.backgroundItems.get(item.articleId) : null;
              const meta = item.kind === 'deep'
                ? [
                    '深读',
                    item.date ? formatDateLabel(item.date) : '',
                    item.region || '',
                    formatReadingTime(item.readingMinutes),
                  ].filter(Boolean).join(' · ')
                : [
                    categoryLabel(backgroundItem?.article.category || item.category),
                    item.kind === 'background' ? `${BACKGROUND_LABEL} · ${backgroundItem ? `原事件 ${backgroundItem.originalEventAt}` : '暂不可用'}` :
                      item.issueDate ? formatDateLabel(item.issueDate) : '',
                    formatReadingTime(item.readingMinutes),
                    item.kind === 'background' ? '' : item.issueStatus === 'synthetic' ? '模拟样刊 · 非真实新闻' :
                      item.issueStatus === 'draft'
                        ? (hasVerifiedTrialForEntry(item.issueId, item.issueRevision, item.issuePath) ? PRIVATE_TRIAL_LABEL : '真实候选 · 待审')
                        : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
              return el('div', { className: 'list-row saved-row' }, [
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'row-button',
                    onClick: async () => {
                      if (item.kind === 'deep') {
                        openDeep(item.date, { resume: false });
                        return;
                      }
                      if (item.kind === 'background') {
                        openBackground(item.articleId);
                        return;
                      }
                      const cached = state.issueCache.get(item.issueId);
                      if (cached && cached.path === item.issuePath && cached.issue.revision === item.issueRevision) {
                        state.activeIssue = cached.issue;
                        state.activeIssuePath = cached.path;
                        openArticle(cached.issue, item.articleId, { resume: false });
                        return;
                      }
                      const targetPath = isAllowedDataPath(item.issuePath)
                        ? item.issuePath
                        : CURRENT_DATA_PATH;
                      const ok = await loadIssueByPath(targetPath);
                      if (ok && state.activeIssue) {
                        openArticle(state.activeIssue, item.articleId, { resume: false });
                      }
                    },
                  },
                  [
                    el('span', { className: 'row-main' }, [
                      el('span', { className: 'row-title', textContent: backgroundItem?.article.title || item.title }),
                      meta ? el('span', { className: 'row-meta', textContent: meta }) : null,
                    ]),
                  ]
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'remove-btn',
                    'aria-label': `移除收藏：${item.title}`,
                    onClick: () => {
                      state.savedItems = state.savedItems.filter(
                        (x) => !(
                          item.kind === 'deep'
                            ? x.kind === 'deep' && x.key === item.key
                            : item.kind === 'background'
                              ? x.kind === 'background' && x.key === item.key
                              : x.kind !== 'background' && x.kind !== 'deep' && x.issueId === item.issueId && x.articleId === item.articleId
                        )
                      );
                      persistSavedList();
                      announce(`已移除收藏：${item.title}`);
                      render(false);
                    },
                  },
                  makeBookmarkIcon(true)
                ),
              ]);
            })
          ),
    ])
  );

  // Want-to-read books (strictly isolated from news savedItems / badge / readIds)
  nodes.push(
    el('section', { className: 'group-section', 'aria-label': '想读书单' }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: '想读书单' }),
        el('span', { className: 'group-count', textContent: `${state.wantReadBooks.length}` }),
      ]),
      state.wantReadBooks.length === 0
        ? el('div', { className: 'inset-group' }, [
            el('div', { className: 'row-empty-text', textContent: '暂无想读书目。在书架详情点击「加入想读」即可独立保存。' }),
          ])
        : el(
            'div',
            { className: 'inset-group' },
            state.wantReadBooks.map((item) => {
              const live = state.booksByEdition.get(item.editionId);
              const meta = [
                item.author || '',
                item.weekStart ? `${formatDateLabel(item.weekStart)} 周` : '',
                item.revision !== null ? `r${item.revision}` : '',
                live ? '' : '暂不可用',
              ].filter(Boolean).join(' · ');
              return el('div', { className: 'list-row saved-row' }, [
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'row-button',
                    onClick: () => openBook(item.editionId),
                  },
                  [
                    el('span', { className: 'row-main' }, [
                      el('span', { className: 'row-title', textContent: live?.book.title || item.title }),
                      meta ? el('span', { className: 'row-meta', textContent: meta }) : null,
                    ]),
                  ]
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'remove-btn',
                    'aria-label': `移出想读：${item.title}`,
                    onClick: () => {
                      state.wantReadBooks = state.wantReadBooks.filter((x) => x.editionId !== item.editionId);
                      persistWantReadBooks();
                      announce(`已移出想读：${item.title}`);
                      render(false);
                    },
                  },
                  makeBookmarkIcon(true)
                ),
              ]);
            })
          ),
    ])
  );

  // Reading Preferences
  nodes.push(
    el('section', { id: 'settings-section', className: 'group-section', 'aria-label': '阅读偏好' }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: '阅读偏好' }),
      ]),
      el('div', { className: 'inset-group' }, [
        el('div', { className: 'list-row setting-row' }, [
          el('span', { className: 'setting-label', textContent: '外观' }),
          el(
            'div',
            { className: 'seg-control', role: 'group', 'aria-label': '外观模式' },
            [
              ['system', '自动'],
              ['light', '浅色'],
              ['dark', '深色'],
            ].map(([val, label]) =>
              el('button', {
                type: 'button',
                className: `seg-btn${state.prefs.theme === val ? ' is-active' : ''}`,
                'aria-pressed': String(state.prefs.theme === val),
                textContent: label,
                onClick: () => {
                  state.prefs.theme = val;
                  persistPrefs();
                  render(false);
                },
              })
            )
          ),
        ]),
        el('div', { className: 'list-row setting-row' }, [
          el('span', { className: 'setting-label', textContent: '字号' }),
          el(
            'div',
            { className: 'seg-control', role: 'group', 'aria-label': '正文字号' },
            [
              ['normal', '标准'],
              ['large', '大'],
              ['xlarge', '特大'],
            ].map(([val, label]) =>
              el('button', {
                type: 'button',
                className: `seg-btn${state.prefs.fontSize === val ? ' is-active' : ''}`,
                'aria-pressed': String(state.prefs.fontSize === val),
                textContent: label,
                onClick: () => {
                  state.prefs.fontSize = val;
                  persistPrefs();
                  render(false);
                },
              })
            )
          ),
        ]),
        el('div', { className: 'list-row setting-row' }, [
          el('span', { className: 'setting-label', textContent: '阅读时长' }),
          el(
            'div',
            { className: 'seg-control', role: 'group', 'aria-label': '显示预计阅读时长' },
            [
              [true, '显示'],
              [false, '隐藏'],
            ].map(([val, label]) =>
              el('button', {
                type: 'button',
                className: `seg-btn${state.prefs.showReadingTime === val ? ' is-active' : ''}`,
                'aria-pressed': String(state.prefs.showReadingTime === val),
                textContent: label,
                onClick: () => {
                  state.prefs.showReadingTime = val;
                  persistPrefs();
                  render(false);
                },
              })
            )
          ),
        ]),
      ]),
    ])
  );

  // List & Category Personalization (independent layout prefs; reset preserves theme/fontSize/readingTime/saved/progress)
  const orderedCats = getOrderedCategories();
  const hiddenSet = new Set(normalizeHiddenCategories(state.prefs.hiddenCategories));
  nodes.push(
    el('section', { className: 'group-section', 'aria-label': '列表与栏目' }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: '列表与栏目' }),
      ]),
      el('div', { className: 'inset-group' }, [
        el('div', { className: 'list-row setting-row' }, [
          el('span', { className: 'setting-label', textContent: '列表密度' }),
          el(
            'div',
            { className: 'seg-control', role: 'group', 'aria-label': '列表密度' },
            [
              ['comfortable', '舒展'],
              ['compact', '紧凑'],
            ].map(([val, label]) =>
              el('button', {
                type: 'button',
                className: `seg-btn${state.prefs.listDensity === val ? ' is-active' : ''}`,
                'aria-pressed': String(state.prefs.listDensity === val),
                textContent: label,
                onClick: () => {
                  state.prefs.listDensity = val;
                  persistPrefs();
                  render(false);
                },
              })
            )
          ),
        ]),
        ...orderedCats.map((cat, idx) => {
          const isHidden = hiddenSet.has(cat.key);
          return el('div', { className: `list-row category-pref-row${isHidden ? ' is-hidden-cat' : ''}` }, [
            el('div', { className: 'category-pref-main' }, [
              el('span', { className: 'setting-label', textContent: cat.label }),
              el('span', { className: 'category-pref-status', textContent: isHidden ? '已隐藏' : '显示中' }),
            ]),
            el('div', { className: 'pref-order-controls' }, [
              el('button', {
                type: 'button',
                className: 'pref-icon-btn',
                disabled: idx === 0,
                'aria-label': `上移${cat.label}`,
                textContent: '↑',
                onClick: () => {
                  moveCategoryPref(cat.key, -1);
                  announce(`已上移${cat.label}`);
                  render(false);
                },
              }),
              el('button', {
                type: 'button',
                className: 'pref-icon-btn',
                disabled: idx === orderedCats.length - 1,
                'aria-label': `下移${cat.label}`,
                textContent: '↓',
                onClick: () => {
                  moveCategoryPref(cat.key, 1);
                  announce(`已下移${cat.label}`);
                  render(false);
                },
              }),
              el('button', {
                type: 'button',
                className: `pref-vis-btn${isHidden ? ' is-hidden' : ''}`,
                'aria-pressed': String(!isHidden),
                'aria-label': isHidden
                  ? `当前已隐藏，点击在今日显示${cat.label}`
                  : `当前显示中，点击在今日隐藏${cat.label}`,
                textContent: isHidden ? '显示' : '隐藏',
                onClick: () => {
                  toggleCategoryHiddenPref(cat.key);
                  announce(isHidden ? `已显示${cat.label}` : `已隐藏${cat.label}`);
                  render(false);
                },
              }),
            ]),
          ]);
        }),
        el('div', { className: 'list-row pref-reset-row' }, [
          el('p', {
            className: 'pref-reset-note',
            textContent: '恢复默认仅重置列表密度、栏目顺序与显隐，保留外观、字号、阅读时长、收藏与阅读记录。',
          }),
          el('button', {
            type: 'button',
            className: 'secondary-btn pref-reset-btn',
            textContent: '恢复默认布局',
            onClick: () => {
              resetLayoutPrefs();
              announce('已恢复默认列表与栏目布局');
              render(false);
            },
          }),
        ]),
      ]),
    ])
  );

  nodes.push(buildToolboxSection());
  nodes.push(buildLocalExportSection());
  const pageFooterNode = el('p', { className: 'pref-reset-note', textContent: 'World Magazine · v1.2.5' });
  nodes.push(buildUpdateStatusSection(pageFooterNode.textContent));
  nodes.push(pageFooterNode);
  return nodes;
}

/* ── Article Detail View ── */

function renderArticleView(issue, articleId) {
  const index = issue.articles.findIndex((a) => a.id === articleId);
  if (index < 0) {
    return buildStateCard('未找到这篇文章', '它可能不在当前刊期中。', [
      el('button', {
        type: 'button',
        className: 'primary-btn',
        textContent: '返回目录',
        onClick: () => goBackFromArticle(),
      }),
    ]);
  }

  const art = issue.articles[index];
  let prev = null;
  let next = null;
  let navScopeLabel = '';
  const nonDeepCount = issue.articles.filter((a) => a && a.category !== 'deep').length;
  if (Array.isArray(state.articleSequence) && state.articleSequence.length > 0) {
    const seqIdx = state.articleSequence.findIndex(
      (item) => item && item.issue && item.issue.id === issue.id && item.articleId === articleId
    );
    if (seqIdx >= 0) {
      prev = seqIdx > 0 ? state.articleSequence[seqIdx - 1] : null;
      next = seqIdx < state.articleSequence.length - 1 ? state.articleSequence[seqIdx + 1] : null;
      const totalInSeq = state.articleSequence.length;
      const isPartial = totalInSeq < nonDeepCount && state.articleSequence.every((item) => item?.issue?.id === issue.id);
      navScopeLabel = isPartial
        ? `当前分组导航：第 ${seqIdx + 1} / ${totalInSeq} 篇`
        : `导航范围：第 ${seqIdx + 1} / ${totalInSeq} 篇`;
    } else {
      prev = null;
      next = null;
    }
  } else {
    const prevArt = index > 0 ? issue.articles[index - 1] : null;
    const nextArt = index < issue.articles.length - 1 ? issue.articles[index + 1] : null;
    prev = prevArt ? { issue, path: state.activeIssuePath, articleId: prevArt.id, title: prevArt.title } : null;
    next = nextArt ? { issue, path: state.activeIssuePath, articleId: nextArt.id, title: nextArt.title } : null;
    if (issue.articles.length > 0) {
      navScopeLabel = `导航范围：第 ${index + 1} / ${issue.articles.length} 篇`;
    }
  }
  return renderArticleDetails(art,{issue,prev,next,navScopeLabel});
}

function renderBackgroundView() {
  loadBackgroundIfNeeded();
  const item = state.backgroundItems.get(state.route.articleId);
  if (item) return renderArticleDetails(item.article,{background:item});
  const loading = state.backgroundState === 'loading' || state.loadingIssue;
  return buildStateCard(loading?'正在读取背景阅读…':'背景稿件暂不可用',
    loading?'仅从同源本地数据读取。':'背景稿件尚未提供或无法核验。',
    [el('button',{type:'button',className:'primary-btn',textContent:'返回',onClick:()=>goBackFromBackground()})]);
}

function renderArticleDetails(art,{issue=null,background=null,prev=null,next=null,navScopeLabel=''}={}) {
  const sections = Array.isArray(art.sections) ? art.sections : [];
  const claims = Array.isArray(art.claims) ? art.claims : [];
  const sources = Array.isArray(art.sources) ? art.sources : [];

  const metaParts = [
    formatRegionLabel(art.region),
    formatReadingTime(art.readingMinutes),
    background ? `原事件 ${background.originalEventAt} · 非今日` : formatLabeledTime('事件', art.eventAt),
    background ? `背景审阅 ${state.backgroundReviewedAt}` : formatLabeledTime(issue.status === 'draft' ? '本刊定稿' : '发布', art.publishedAt),
  ].filter(Boolean);

  const articleMedia = background ? null : resolveApprovedMedia(issue, art);
  const deepInsight = extractDeepInsight(art);

  const shell = el('article', { className: 'article-shell' }, [
    el('div', { className: 'article-eyebrow' }, [
      el('span', { className: 'article-cat-label', textContent: categoryLabel(art.category) }),
      background ? el('span',{className:'draft-pill',textContent:BACKGROUND_LABEL}) : buildStatusPill(issueDisplayStatus(issue)),
      !background && issue && art.category !== 'deep'
        ? buildShareButton({
            title: art.title,
            hash: `#article/${encodeURIComponent(issue.id)}/${encodeURIComponent(art.id)}`,
            status: issueDisplayStatus(issue),
          })
        : null,
    ]),
    el('h1', { className: 'article-title', textContent: art.title }),
    art.summary ? el('p', { className: 'article-lead', textContent: art.summary }) : null,
    metaParts.length > 0
      ? el('p', { className: 'article-meta-line', textContent: metaParts.join(' · ') })
      : null,
    articleMedia ? buildMediaFigure(articleMedia, { variant: 'detail', eager: false, showCaption: true }) : null,
    art.significance
      ? el('aside', { className: 'significance-callout', 'aria-label': '为何重要' }, [
          el('h2', { textContent: '为何重要' }),
          el('p', { textContent: art.significance }),
        ])
      : null,
    deepInsight
      ? el('aside', { className: 'insight-callout', 'aria-label': '今日认知' }, [
          el('h2', { textContent: deepInsight.label }),
          el('p', { className: 'insight-text', textContent: deepInsight.text }),
          deepInsight.note ? el('p', { className: 'insight-note', textContent: deepInsight.note }) : null,
        ])
      : null,
  ]);

  if (sections.length > 1) {
    shell.appendChild(
      el('nav', { className: 'toc-group', 'aria-label': '章节目录' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'toc-toggle',
            'aria-expanded': String(state.tocOpen),
            onClick: () => {
              state.tocOpen = !state.tocOpen;
              render(false);
            },
          },
          [
            el('span', { textContent: `章节目录（${sections.length}）` }),
            makeDownChevronIcon(),
          ]
        ),
        state.tocOpen
          ? el(
              'ol',
              { className: 'toc-list collapsible-wrap' },
              sections.map((sec, sIdx) =>
                el('li', {}, [
                  el('button', {
                    type: 'button',
                    className: 'toc-item-btn',
                    textContent: `${String(sIdx + 1).padStart(2, '0')}  ${sec.heading || `章节 ${sIdx + 1}`}`,
                    onClick: () => {
                      const target = document.getElementById(`sec-${sIdx}`);
                      if (target) target.scrollIntoView({ behavior: getScrollBehavior(), block: 'start' });
                    },
                  }),
                ])
              )
            )
          : null,
      ])
    );
  }

  const bodyEl = el('div', { className: 'article-body' });
  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    if (!sec || typeof sec !== 'object') continue;
    bodyEl.appendChild(
      el('section', { id: `sec-${i}`, className: 'article-section' }, [
        sec.heading ? el('h2', { textContent: sec.heading }) : null,
        sec.text ? el('p', { textContent: sec.text }) : null,
      ])
    );
  }
  shell.appendChild(bodyEl);
  const takeawayCard = buildDeepTakeawayCard(art, background ? null : issue);
  if (takeawayCard) shell.appendChild(takeawayCard);

  const nodes = [shell];

  // Verification / uncertainty section + P1 Fact Perspective Lens (事实透视镜)
  if (art.verificationStatus || claims.length > 0) {
    const sourceById = new Map(sources.filter((s) => s && s.id).map((s) => [s.id, s]));
    const factCount = claims.filter((c) => c && c.kind === 'fact').length;
    const analysisCount = claims.filter((c) => c && c.kind === 'analysis').length;
    const uncertainCount = claims.filter((c) => c && c.kind === 'uncertain').length;
    const activeFilter = ['all', 'fact', 'analysis', 'uncertain'].includes(state.factLensFilter)
      ? state.factLensFilter
      : 'all';
    const filteredClaims = activeFilter === 'all'
      ? claims
      : claims.filter((c) => c && c.kind === activeFilter);
    const hasUncertainClaim = claims.some((c) => c && c.kind === 'uncertain');
    const claimRows = [];
    if (hasUncertainClaim) {
      claimRows.push(
        el('p', {
          className: 'uncertainty-notice',
          textContent: '本文包含尚不确定的信息，核验通过仅表示相关依据已核查，不代表结果已确定。',
        })
      );
    }
    if (art.verificationStatus) {
      const overallStatusText =
        art.verificationStatus === 'verified' && hasUncertainClaim
          ? '依据已核查 · 含不确定信息'
          : verificationLabel(art.verificationStatus);
      claimRows.push(
        el('div', { className: 'list-row evidence-row' }, [
          el('p', { className: 'evidence-meta', textContent: '整体核验状态' }),
          el('p', { className: 'evidence-text', textContent: overallStatusText }),
        ])
      );
    }
    if (claims.length > 0) {
      const filters = [
        { key: 'all', label: `全部 ${claims.length}` },
        { key: 'fact', label: `事实 ${factCount}` },
        { key: 'analysis', label: `分析 ${analysisCount}` },
        { key: 'uncertain', label: `不确定 ${uncertainCount}` },
      ];
      const drawerRows = [
        el('div', { className: 'fact-lens-filters', role: 'group', 'aria-label': '事实透视筛选' }, filters.map((f) =>
          el('button', {
            type: 'button',
            className: `fact-lens-filter-btn${activeFilter === f.key ? ' is-active' : ''}`,
            'aria-pressed': String(activeFilter === f.key),
            textContent: f.label,
            onClick: () => {
              state.factLensFilter = f.key;
              render(false);
            },
          })
        )),
      ];
      if (filteredClaims.length === 0) {
        drawerRows.push(
          el('p', {
            className: 'row-empty-text fact-lens-empty',
            textContent: '当前筛选下暂无条目。',
          })
        );
      } else {
        for (const c of filteredClaims) {
          const isSynth = (!background && issue && issue.status === 'synthetic') || c.verification === 'synthetic';
          let trustLabel = '';
          let kindCls = 'is-other';
          if (isSynth) {
            trustLabel = `${claimKindLabel(c.kind) || '论断'} · 模拟示例（非真实已核）`;
            kindCls = 'is-synthetic';
          } else if (c.verification === 'pending') {
            trustLabel = [
              c.kind ? `内容性质：${claimKindLabel(c.kind)}` : '',
              '核验状态：待核验',
            ].filter(Boolean).join(' · ');
            kindCls = 'is-pending';
          } else if (c.kind === 'fact' && c.verification === 'verified') {
            trustLabel = '事实陈述 · 依据已核查';
            kindCls = 'is-fact';
          } else if (c.kind === 'analysis' && c.verification === 'verified') {
            trustLabel = '编辑分析 · 论据已核查';
            kindCls = 'is-analysis';
          } else if (c.kind === 'uncertain' && c.verification === 'verified') {
            trustLabel = '仍存在不确定性 · 相关依据已核查（不代表事实已确定）';
            kindCls = 'is-uncertain';
          } else if (c.kind === 'estimate') {
            trustLabel = c.verification
              ? `已报道估算 · 数值可能调整（${verificationLabel(c.verification)}）`
              : '已报道估算 · 数值可能调整';
          } else {
            trustLabel = [
              c.kind ? `内容性质：${claimKindLabel(c.kind)}` : '',
              c.verification ? `核验状态：${verificationLabel(c.verification)}` : '',
            ].filter(Boolean).join(' · ');
          }
          const meta = [c.id || '', trustLabel].filter(Boolean).join(' · ');
          const srcIdsList = Array.isArray(c.sourceIds) ? c.sourceIds : [];
          const srcLinksNodes = srcIdsList.map((sid) => {
            const src = sourceById.get(sid);
            if (!src) {
              return el('span', { className: 'source-status-note', textContent: `来源 ${sid}` });
            }
            const safeUrl = safeExternalUrlOrNull(src, background ? 'background' : issue.status);
            if (safeUrl) {
              return el('a', {
                href: safeUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'source-link fact-lens-source-link',
                textContent: `[${sid}] ${src.title || src.publisher || safeUrl}`,
              });
            }
            return el('span', {
              className: 'source-status-note fact-lens-source-note',
              textContent: `[${sid}] ${src.title || src.publisher || '模拟/未提供外部链接'}`,
            });
          });

          drawerRows.push(
            el('div', { className: `list-row evidence-row fact-lens-row ${kindCls}` }, [
              meta ? el('p', { className: 'evidence-meta', textContent: meta }) : null,
              el('p', { className: 'evidence-text', textContent: c.text || '' }),
              srcLinksNodes.length > 0
                ? el('div', { className: 'fact-lens-sources' }, [
                    el('span', { className: 'source-status-note', textContent: `对应来源：${srcIdsList.join('、')}` }),
                    ...srcLinksNodes,
                  ])
                : null,
            ])
          );
        }
      }
      claimRows.push(
        el('details', { className: 'fact-lens-drawer', open: art.category === 'deep' ? true : undefined }, [
          el('summary', { className: 'fact-lens-summary' }, [
            el('span', { className: 'fact-lens-summary-title', textContent: '事实透视镜' }),
            el('span', {
              className: 'fact-lens-summary-counts',
              textContent: `事实 ${factCount} · 分析 ${analysisCount} · 不确定 ${uncertainCount}`,
            }),
          ]),
          el('div', { className: 'fact-lens-body' }, drawerRows),
        ])
      );
    }
    nodes.push(
      el('section', { className: 'group-section', 'aria-label': '核验与不确定性' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { className: 'group-title', textContent: '核验与不确定性' }),
          claims.length > 0 ? el('span', { className: 'group-count', textContent: `${claims.length}` }) : null,
        ]),
        el('div', { className: 'inset-group' }, claimRows),
      ])
    );
  }

  // Sources section (synthetic sources never rendered as clickable links)
  const sourceRows =
    sources.length === 0
      ? [
          el('div', { className: 'list-row' }, [
            el('div', { className: 'row-empty-text', textContent: '本期条目未附带来源记录。' }),
          ]),
        ]
      : sources.map((src) => {
          const safeUrl = safeExternalUrlOrNull(src, background ? 'background' : issue.status);
          const meta = [
            src.id || '',
            src.publisher || '',
            sourceTypeLabel(src.type),
            src.sourceStatus ? `来源状态：${sourceStatusLabel(src.sourceStatus)}` : '',
            formatLabeledTime('发布', src.publishedAt),
            formatLabeledTime('获取', src.retrievedAt),
          ]
            .filter(Boolean)
            .join(' · ');

          return el('div', { className: 'list-row evidence-row' }, [
            meta ? el('p', { className: 'evidence-meta', textContent: meta }) : null,
            el('p', { className: 'evidence-title', textContent: src.title || '未命名来源' }),
            src.evidenceExcerpt
              ? el('blockquote', { className: 'evidence-excerpt', textContent: src.evidenceExcerpt })
              : null,
            safeUrl
              ? el('a', {
                  href: safeUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'source-link',
                  textContent: safeUrl,
                })
              : el('p', {
                  className: 'source-status-note',
                  textContent:
                    (!background && issue.status === 'synthetic') || src.sourceStatus === 'synthetic'
                      ? '模拟来源 · 不提供真实外部链接'
                      : '无可用外部链接',
                }),
          ]);
        });

  // Observations section ("今日之后，值得观察什么") — driven strictly by reading-core.mjs
  const proj = !background ? getReadingProjection(issue) : null;
  const obs = proj && Array.isArray(proj.observations)
    ? proj.observations.find((o) => o.articleId === art.id)
    : null;
  if (obs && obs.fact && obs.watch) {
    const renderObsSources = (list) =>
      Array.isArray(list) && list.length > 0
        ? el('div', { className: 'obs-sources' }, list.map((src) =>
            /^https:\/\//.test(src.canonicalUrl || '')
              ? el('a', {
                  className: 'source-link',
                  href: src.canonicalUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  textContent: src.title || src.publisher || src.canonicalUrl,
                })
              : null
          ))
        : null;
    nodes.push(
      el('section', { className: 'group-section obs-section', 'aria-label': '后续观察点' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { className: 'group-title', textContent: '之后，值得观察什么' }),
          el('span', { className: 'group-count', textContent: '事实与待观察' }),
        ]),
        el('div', { className: 'inset-group' }, [
          el('div', { className: 'list-row evidence-row' }, [
            el('div', { className: 'evidence-meta' }, [
              el('span', { className: 'book-point-kind is-fact', textContent: '已发生事实' }),
            ]),
            el('p', { className: 'evidence-text', textContent: obs.fact.text }),
            renderObsSources(obs.fact.sources),
          ]),
          el('div', { className: 'list-row evidence-row' }, [
            el('div', { className: 'evidence-meta' }, [
              el('span', { className: 'book-point-kind is-editorial', textContent: '待观察事项' }),
            ]),
            el('p', { className: 'evidence-text', textContent: obs.watch.text }),
            renderObsSources(obs.watch.sources),
          ]),
        ]),
      ])
    );
  }

  nodes.push(
    el('section', { className: 'group-section', 'aria-label': '来源依据' }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: '来源与核验依据' }),
        el('span', { className: 'group-count', textContent: `${sources.length} 条` }),
      ]),
      !background && issue.status === 'draft'
        ? el('p', {
            className: 'draft-source-note',
            textContent: issueDisplayStatus(issue) === 'private-trial'
              ? '私有试读证据来源仅作参考，不代表正式发布。'
              : '真实候选证据来源仅作待审参考，不代表已完成审批或正式发布。',
          })
        : null,
      el('details', { className: 'sources-disclosure' }, [
        el('summary', { className: 'sources-disclosure-summary' }, [
          el('span', { textContent: sources.length > 0 ? `展开查看原证据与出处（${sources.length} 条）` : '查看来源说明' }),
        ]),
        el('div', { className: 'inset-group' }, sourceRows),
      ]),
    ])
  );

  // Background is a separate route, never paged through an issue.
  if (!background) {
    if (navScopeLabel) {
      nodes.push(el('p', { className: 'pager-scope-note', textContent: navScopeLabel }));
    }
    nodes.push(
      el('nav', { className: 'pager-grid', 'aria-label': '切换文章' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'pager-card',
          disabled: !prev,
          'aria-disabled': String(!prev),
          onClick: () => {
            if (!prev) return;
            const targetIssue = prev.issue || issue;
            const targetPath = prev.path || state.activeIssuePath;
            const targetId = prev.articleId || prev.id;
            state.activeIssue = targetIssue;
            state.activeIssuePath = targetPath;
            openArticle(targetIssue, targetId, { resume: false, fromArticle: true });
          },
        },
        [
          el('small', { textContent: '← 上一篇' }),
          el('span', { textContent: prev ? prev.title : '已是最前一篇' }),
        ]
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'pager-card is-next',
          disabled: !next,
          'aria-disabled': String(!next),
          onClick: () => {
            if (!next) return;
            const targetIssue = next.issue || issue;
            const targetPath = next.path || state.activeIssuePath;
            const targetId = next.articleId || next.id;
            state.activeIssue = targetIssue;
            state.activeIssuePath = targetPath;
            openArticle(targetIssue, targetId, { resume: false, fromArticle: true });
          },
        },
        [
          el('small', { textContent: '下一篇 →' }),
          el('span', { textContent: next ? next.title : '已是最后一篇' }),
        ]
      ),
    ])
  );
  }

  nodes.push(
    el('div', { className: 'back-to-top-wrap' }, [
      el('button', {
        type: 'button',
        className: 'secondary-btn back-to-top-btn',
        textContent: '↑ 回到顶部',
        onClick: () => {
          const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          try {
            window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
          } catch {
            window.scrollTo(0, 0);
          }
        },
      }),
    ])
  );

  return nodes;
}

/* ── Main Render ── */

function render(animate = false) {
  updateChrome();

  let content;
  if (state.route.view === 'book') {
    content = renderBookDetailView();
  } else if (state.route.view === 'deep') {
    content = renderDeepDetailView();
  } else if (state.route.view === 'background') {
    content = renderBackgroundView();
  } else if (state.route.view === 'tab' && state.route.tab === 'deep') {
    content = renderDeepView();
  } else if (state.route.view === 'tab' && state.route.tab === 'books') {
    content = renderBooksView();
  } else if (state.route.view === 'tab' && state.route.tab === 'archives') {
    content = renderArchivesView();
  } else if (state.route.view === 'tab' && state.route.tab === 'saved') {
    content = renderSavedView();
  } else if (state.loadingIssue) {
    content = buildStateCard('正在读取刊期…', '仅从同源相对路径读取静态数据。');
  } else if (state.issueError || !state.activeIssue) {
    content = buildStateCard(
      '暂时无法打开刊期',
      state.issueError || '网络或数据文件异常，请重试。',
      [
        el('button', {
          type: 'button',
          className: 'primary-btn',
          textContent: '重试',
          onClick: () => loadIssueByPath(state.activeIssuePath || CURRENT_DATA_PATH),
        }),
        state.activeIssuePath !== CURRENT_DATA_PATH
          ? el('button', {
              type: 'button',
              className: 'secondary-btn',
              textContent: '回到今日',
              onClick: () => returnToToday(),
            })
          : null,
      ].filter(Boolean),
      true
    );
  } else if (state.route.view === 'article') {
    const wantIssueId = state.route.issueId;
    if (wantIssueId && state.activeIssue.id !== wantIssueId) {
      const lookup = state.archiveRouteLookup.get(wantIssueId);
      if (!lookup && typeof fetch === 'function') {
        resolveAndLoadIssueForArticleRoute(wantIssueId);
        content = buildStateCard('正在读取往期文章…', '正在按期号加载对应归档内容，请稍候。');
      } else if (lookup && lookup.state === 'loading') {
        content = buildStateCard('正在读取往期文章…', '正在按期号加载对应归档内容，请稍候。');
      } else if (lookup && lookup.state === 'not-found') {
        content = buildStateCard(
          '未找到对应刊期',
          `归档索引中未找到期号 ${wantIssueId}，不会以其他期次文章替代。`,
          [el('button', { type: 'button', className: 'secondary-btn', textContent: '返回今日', onClick: () => navigateToTab('today') })]
        );
      } else {
        content = buildStateCard(
          '无法读取该期文章',
          '归档数据读取或校验失败，请稍后重试。',
          [el('button', { type: 'button', className: 'secondary-btn', textContent: '返回今日', onClick: () => navigateToTab('today') })]
        );
      }
    } else {
      content = renderArticleView(state.activeIssue, state.route.articleId);
    }
  } else {
    const category = categoryForTab(state.route.tab);
    content = category ? renderCategoryView(state.activeIssue, category) : renderTodayView(state.activeIssue);
  }

  const updateBanner = buildUpdateBanner();
  replaceChildren(dom.main, updateBanner ? [updateBanner, ...(Array.isArray(content) ? content : [content])] : content);

  if (animate) {
    playViewEnterMotion(dom.main, state.route);
  }
}

/* ── Events & Bootstrap ── */

function initEvents() {
  if (window.history && 'scrollRestoration' in window.history) {
    try {
      window.history.scrollRestoration = 'manual';
    } catch {
      // Ignore environments where scrollRestoration is read-only.
    }
  }

  dom.themeToggle.addEventListener('click', () => {
    const next = isEffectiveDark() ? 'light' : 'dark';
    state.prefs.theme = next;
    persistPrefs();
    announce(next === 'dark' ? '已切换为深色外观' : '已切换为浅色外观');
    if (state.route.view === 'tab' && state.route.tab === 'saved') render(false);
  });

  dom.topbarBack.addEventListener('click', () => {
    if (state.route.view === 'book') goBackFromBook();
    else if (state.route.view === 'deep') goBackFromDeep();
    else if (state.route.view === 'background') goBackFromBackground();
    else if (state.route.view === 'article') goBackFromArticle();
    else if (categoryForTab(state.route.tab)) navigateToTab('today');
  });

  dom.topbarReadBtn.addEventListener('click', () => {
    if (state.route.view === 'deep') {
      const deepDay = state.deepDayCache.get(state.route.deepDate)?.day;
      if (deepDay) { toggleDeepRead(deepDay); updateChrome(); render(false); }
      return;
    }
    if (state.route.view === 'background') {
      const item = state.backgroundItems.get(state.route.articleId);
      if (item) { toggleBackgroundRead(item); updateChrome(); }
      return;
    }
    if (state.route.view !== 'article' || !state.activeIssue) return;
    const art = state.activeIssue.articles.find((a) => a.id === state.route.articleId);
    if (!art) return;
    toggleRead(state.activeIssue, art);
    updateChrome();
  });

  dom.topbarSaveBtn.addEventListener('click', () => {
    if (state.route.view === 'deep') {
      const deepDay = state.deepDayCache.get(state.route.deepDate)?.day;
      if (deepDay) { toggleDeepSaved(deepDay); updateChrome(); render(false); }
      return;
    }
    if (state.route.view === 'background') {
      const item = state.backgroundItems.get(state.route.articleId);
      if (item) { toggleBackgroundSaved(item); updateChrome(); }
      return;
    }
    if (state.route.view !== 'article' || !state.activeIssue) return;
    const art = state.activeIssue.articles.find((a) => a.id === state.route.articleId);
    if (!art) return;
    toggleSaved(state.activeIssue, art, state.activeIssuePath);
    updateChrome();
  });

  dom.returnTodayBtn.addEventListener('click', () => {
    returnToToday();
  });

  for (const btn of dom.tabButtons) {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      if (tab === 'today' && state.activeIssuePath !== CURRENT_DATA_PATH) {
        returnToToday();
        return;
      }
      if (tab === 'deep') {
        loadDeepIfNeeded();
      }
      if (tab === 'archives' && state.archives === null && !state.archivesLoading) {
        loadArchives();
      }
      if (tab === 'books') {
        loadBooksIfNeeded();
      }
      const switchingTab = state.route.view !== 'tab' || state.route.tab !== tab;
      navigateToTab(tab);
      if (switchingTab) {
        const iconEl = typeof btn.querySelector === 'function' ? btn.querySelector('.tab-icon') : null;
        if (iconEl) playStatePopMotion(iconEl);
      }
    });
  }

  window.addEventListener('scroll', () => {
    updateScrollChrome({ fromUserScroll: !state.suppressArticleScrollCapture });
    scheduleCaptureArticleScroll();
  }, { passive: true });
  if (dom.main && typeof dom.main.addEventListener === 'function') {
    dom.main.addEventListener('scroll', () => {
      updateScrollChrome();
    }, { passive: true });
  }

  window.addEventListener('pagehide', () => {
    cancelActiveMotion();
    closeMediaStage();
    flushPendingArticleScroll();
  });
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        cancelActiveMotion();
        closeMediaStage();
        flushPendingArticleScroll();
      } else if (document.visibilityState === 'visible' && state.deepLastLoadedDay !== beijingToday()) {
        loadDeepIfNeeded({ force: true });
      }
    });
  }

  window.addEventListener('hashchange', () => {
    const parsed = parseHash();
    const previous = state.route;
    const enteringArchiveDate = previous.view === 'tab' && parsed.view === 'tab'
      && previous.tab === 'archives' && parsed.tab === 'archives'
      && !previous.archiveDate && Boolean(parsed.archiveDate);
    const leavingArchiveDate = previous.view === 'tab' && parsed.view === 'tab'
      && previous.tab === 'archives' && parsed.tab === 'archives'
      && Boolean(previous.archiveDate) && !parsed.archiveDate;
    if (previous.view === 'tab' && parsed.view === 'tab' && (previous.tab !== parsed.tab || enteringArchiveDate)) saveCurrentScroll();
    else if (previous.view === 'article') {
      flushPendingArticleScroll({ useLastObserved: true });
      state.suppressArticleScrollCapture = true;
      clearArticleScrollTimers();
    } else if (previous.view === 'deep') {
      flushPendingArticleScroll({ useLastObserved: true });
      clearArticleScrollTimers();
    }
    state.route = parsed;
    if (parsed.view === 'tab') {
      clearArticleScrollTimers();
      state.suppressArticleScrollCapture = false;
      state.hasUserScrolledArticle = false;
      state.activeArticlePosKey = '';
      state.lastObservedArticleScrollY = null;
      state.pendingArticleScrollIntent = null;
      if (previous.view === 'article') {
        state.articleOrigin = null;
        state.articleSequence = null;
      }
      clearAnnouncement();
      if (previous.view === 'background') state.backgroundOrigin = null;
      if (previous.view === 'book') state.bookOrigin = null;
      if (previous.view === 'deep') state.deepOrigin = null;
      state.lastTab = parsed.tab;
      if (parsed.tab === 'deep') {
        loadDeepIfNeeded();
      }
      if (parsed.tab === 'archives' && state.archives === null && !state.archivesLoading) {
        loadArchives();
      }
      if (parsed.tab === 'books') {
        loadBooksIfNeeded();
      }
      render(true);
      if (enteringArchiveDate && typeof window.scrollTo === 'function') {
        window.scrollTo(0, 0);
      } else if (previous.view === 'article' || previous.view === 'background' || previous.view === 'book' || previous.view === 'deep' || previous.tab !== parsed.tab || leavingArchiveDate) {
        restoreScrollForTab(parsed.tab);
      }
    } else if (parsed.view === 'deep') {
      clearArticleScrollTimers();
      state.suppressArticleScrollCapture = false;
      state.hasUserScrolledArticle = false;
      state.lastObservedArticleScrollY = null;
      state.pendingArticleScrollIntent = null;
      const intent = state.pendingDeepScrollIntent;
      const forceTop = intent && intent.date === parsed.deepDate ? !intent.resume : true;
      const cached = state.deepDayCache.get(parsed.deepDate);
      if (cached && cached.state === 'ready' && cached.day && cached.day.article) {
        state.pendingDeepScrollIntent = null;
        render(true);
        applyDeepScrollRestore(cached.day, { forceTop });
      } else {
        state.pendingDeepScrollIntent = { date: parsed.deepDate, resume: !forceTop };
        render(true);
        window.scrollTo(0, 0);
        loadDeepDayIfNeeded(parsed.deepDate);
      }
    } else if (parsed.view === 'book') {
      clearArticleScrollTimers();
      state.suppressArticleScrollCapture = false;
      state.hasUserScrolledArticle = false;
      state.activeArticlePosKey = '';
      state.lastObservedArticleScrollY = null;
      state.pendingArticleScrollIntent = null;
      loadBooksIfNeeded();
      render(true);
      window.scrollTo(0, 0);
    } else if (parsed.view === 'background') {
      clearArticleScrollTimers();
      state.suppressArticleScrollCapture = false;
      state.hasUserScrolledArticle = false;
      state.activeArticlePosKey = '';
      state.lastObservedArticleScrollY = null;
      state.pendingArticleScrollIntent = null;
      render(true);
      window.scrollTo(0,0);
    } else {
      const intent = state.pendingArticleScrollIntent;
      const forceTop = intent && intent.issueId === parsed.issueId && intent.articleId === parsed.articleId
        ? intent.forceTop
        : true;
      state.pendingArticleScrollIntent = null;
      if (parsed.issueId !== state.activeIssue?.id) {
        if (state.issueCache.has(parsed.issueId)) {
          const cached = state.issueCache.get(parsed.issueId);
          state.activeIssue = cached.issue;
          state.activeIssuePath = cached.path;
        } else if (typeof fetch === 'function') {
          state.pendingArticleScrollIntent = { issueId: parsed.issueId, articleId: parsed.articleId, forceTop };
          render(true);
          window.scrollTo(0, 0);
          resolveAndLoadIssueForArticleRoute(parsed.issueId);
          return;
        }
      }
      render(true);
      if (state.activeIssue && state.activeIssue.id === parsed.issueId) {
        applyArticleScrollRestore(state.activeIssue, state.activeIssuePath, parsed.articleId, { forceTop });
      } else {
        window.scrollTo(0, 0);
      }
    }
  });

  window.addEventListener('online', updateOfflineBanner);
  window.addEventListener('offline', updateOfflineBanner);
  window.addEventListener('wm:update', (e) => {
    if (e && e.detail) applyUpdateStatus(e.detail);
  });
  const onDayRolloverCheck = () => {
    if (syncEditionDayRollover()) {
      render(false);
    }
    syncWmUpdates();
  };
  window.addEventListener('focus', onDayRolloverCheck);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') onDayRolloverCheck();
    });
  }

  if (window.matchMedia) {
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onSchemeChange = () => {
      if (state.prefs.theme === 'system') applyPrefs();
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onSchemeChange);
    }
  }
}

async function bootstrap() {
  ensureTakeawaysLoaded();
  applyPrefs();
  updateOfflineBanner();
  updateSavedBadge();
  initEvents();
  syncWmUpdates();
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', () => { syncWmUpdates(); }, { once: true });
  }

  state.route = parseHash();
  if (state.route.view !== 'tab' || state.route.tab !== 'today') {
    wm120State.m30Suppressed = true;
  }
  if (state.route.view === 'tab') {
    state.lastTab = state.route.tab;
  }
  if (isUserMotionOff() && typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-motion', 'off');
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      const rmql = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onReduceChange = () => { if (rmql.matches) cancelActiveMotion(); };
      if (typeof rmql.addEventListener === 'function') rmql.addEventListener('change', onReduceChange);
    } catch {}
  }

  // Non-blocking optional v1.2 article-media-v1 index load (404 is normal for v1.1).
  loadArticleMediaIndex();

  // P13-13: Load standalone Deep in parallel & independently from news/books
  const deepPromise = loadDeepIfNeeded();
  if (state.route.view === 'deep' && state.route.deepDate) {
    loadDeepDayIfNeeded(state.route.deepDate);
  }

  await loadIssueByPath(CURRENT_DATA_PATH, { setAsCurrent: true });

  if (state.route.view === 'article' && state.route.issueId && state.currentIssue?.id !== state.route.issueId) {
    await resolveAndLoadIssueForArticleRoute(state.route.issueId);
  }

  if (state.route.view === 'tab' && state.route.tab === 'archives') {
    loadArchives();
  }
  await deepPromise;
}

bootstrap();
