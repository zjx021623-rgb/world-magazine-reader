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

const DEFAULT_PREFS = {
  theme: 'system', // 'system' | 'light' | 'dark'
  fontSize: 'normal', // 'normal' | 'large' | 'xlarge'
  showReadingTime: true,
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

function announce(message) {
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

function loadPrefs() {
  const stored = safeReadStorage(STORAGE_KEYS.prefs, null);
  if (!stored || typeof stored !== 'object') return { ...DEFAULT_PREFS };
  return {
    theme: ['system', 'light', 'dark'].includes(stored.theme) ? stored.theme : 'system',
    fontSize: ['normal', 'large', 'xlarge'].includes(stored.fontSize) ? stored.fontSize : 'normal',
    showReadingTime: typeof stored.showReadingTime === 'boolean' ? stored.showReadingTime : true,
  };
}

function persistPrefs() {
  safeWriteStorage(STORAGE_KEYS.prefs, state.prefs);
  applyPrefs();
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

  const darkNow = isEffectiveDark();
  replaceChildren(dom.themeToggle, makeThemeIcon(darkNow));
  dom.themeToggle.setAttribute('aria-pressed', String(darkNow));
  dom.themeToggle.setAttribute('aria-label', darkNow ? '切换为浅色模式' : '切换为深色模式');
}

function updateSavedBadge() {
  const count = state.savedItems.length;
  dom.savedBadge.hidden = count === 0;
  dom.savedBadge.textContent = String(count);
}

function updateOfflineBanner() {
  dom.offlinePill.hidden = navigator.onLine !== false;
}

function updateScrollChrome() {
  dom.topbar.classList.toggle('is-scrolled', (window.scrollY || 0) > 20);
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
  return {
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

function categoryLabel(cat) {
  return CATEGORY_MAP.get(cat) || '未分类';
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

function resolveApprovedMedia(issue, article) {
  if (!issue || !article || state.mediaMapState !== 'ready') return null;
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

const MEDIA_LICENSE_URLS = Object.freeze({
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
});

function buildMediaFigure(
  media,
  { variant = 'thumb', eager = false, showCaption = true, inButton = false } = {}
) {
  if (!media || !isSafeLocalMediaPath(media.path)) return null;
  const isGenerated = media.kind === 'generated';
  const wrapTag = inButton ? 'span' : 'figure';
  const capTag = inButton ? 'span' : 'figcaption';
  const frameTag = inButton ? 'span' : 'div';
  const fig = el(wrapTag, {
    className: `editorial-media is-${variant}`,
  });

  const frame = el(frameTag, { className: 'editorial-media-frame' });
  const img = el('img', {
    src: media.path,
    alt: media.alt,
    loading: eager ? 'eager' : 'lazy',
    decoding: 'async',
    fetchpriority: eager ? 'high' : undefined,
  });
  img.addEventListener('error', () => {
    fig.remove();
  });
  frame.appendChild(img);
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
          textContent: isGenerated ? 'AI示意 · 非实拍' : '授权素材',
        }),
        el('span', { className: 'media-description', textContent: media.alt }),
        el('span', { className: 'media-credit-text', textContent: `署名：${media.credit}` }),
        canLink && licenseUrl
          ? captionLink(licenseUrl, `许可：${media.rights}`)
          : el('span', { className: 'media-credit-text', textContent: `许可：${media.rights}` }),
        sourceHost
          ? (sourceUrl
              ? captionLink(sourceUrl, `来源：${sourceHost}`)
              : el('span', { className: 'media-credit-text', textContent: `来源：${sourceHost}` }))
          : null,
        isGenerated && media.aiDisclosure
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

function updateChrome() {
  const isBackground = state.route.view === 'background';
  const isDetail = state.route.view === 'article' || isBackground;
  dom.topbar.classList.toggle('is-detail', isDetail);
  const category = categoryForTab(state.route.tab);
  dom.topbarBack.hidden = !isDetail && !category;
  dom.tabbar.hidden = isDetail;

  const isViewingArchive = !isBackground && state.activeIssuePath !== CURRENT_DATA_PATH && Boolean(state.activeIssue);
  dom.archiveStrip.hidden = !isViewingArchive;
  if (isViewingArchive) {
    dom.archiveStripText.textContent = `往期 · ${formatDateLabel(state.activeIssue.date)}`;
  }

  if (isDetail) {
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
    const titles = { today: '今日', archives: '往期', saved: '收藏' };
    dom.topbarBrand.textContent = category?.label || titles[state.route.tab] || '今日';
  }

  const routeTab = isDetail ? state.lastTab : state.route.tab;
  const activeTab = categoryForTab(routeTab) ? 'today' : routeTab;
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

function saveCurrentScroll() {
  if (state.route.view === 'tab') {
    state.scrollPositions.set(state.route.tab, window.scrollY || 0);
  }
}

function restoreScrollForTab(tab) {
  const y = state.scrollPositions.get(tab) || 0;
  requestAnimationFrame(() => window.scrollTo(0, y));
}

function categoryForTab(tab) {
  if (!tab.startsWith('category/')) return undefined;
  return CATEGORIES.find((category) => category.key === tab.slice('category/'.length));
}

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  if (!raw || raw === 'today') return { view: 'tab', tab: 'today', issueId: null, articleId: null };
  if (raw === 'archives' || raw === 'saved' || categoryForTab(raw)) {
    return { view: 'tab', tab: raw, issueId: null, articleId: null };
  }
  const bg = /^background\/(bg-[a-z0-9][a-z0-9-]{0,60})$/.exec(raw);
  if (bg) return {view:'background',tab:state.lastTab,articleId:bg[1]};
  const m = /^article\/([^/]+)\/(.+)$/.exec(raw);
  if (m) {
    try {
      return {
        view: 'article',
        tab: state.lastTab,
        issueId: decodeURIComponent(m[1]),
        articleId: decodeURIComponent(m[2]),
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
  if (state.route.view === 'tab' && state.route.tab === tab) {
    window.scrollTo({ top: 0, behavior: getScrollBehavior() });
    return;
  }
  saveCurrentScroll();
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

function openArticle(issue, articleId) {
  saveCurrentScroll();
  state.tocOpen = false;
  state.route = {
    view: 'article',
    tab: state.lastTab,
    issueId: issue.id,
    articleId,
  };
  const targetHash = `#article/${encodeURIComponent(issue.id)}/${encodeURIComponent(articleId)}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }
  render(true);
  window.scrollTo(0, 0);
  dom.main.focus({ preventScroll: true });
}

function openBackground(id) {
  if (!BACKGROUND_ID_RE.test(id)) return;
  saveCurrentScroll();
  state.tocOpen = false;
  state.backgroundOrigin = {id,tab:state.lastTab};
  state.route = {view:'background',tab:state.lastTab,articleId:id};
  const targetHash = `#background/${id}`;
  if (window.location.hash !== targetHash) window.location.hash = targetHash;
  render(true);
  window.scrollTo(0,0);
  dom.main.focus({preventScroll:true});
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
  if (window.history.length > 1 && window.location.hash.startsWith('#article/')) {
    window.history.back();
  } else {
    navigateToTab(state.lastTab || 'today');
  }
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
    state.issueCache.set(issue.id, { issue, path });
    state.activeIssue = issue;
    state.activeIssuePath = path;
    if (setAsCurrent || path === CURRENT_DATA_PATH) {
      state.currentIssue = issue;
    }
    state.loadingIssue = false;
    state.issueError = null;
    render(true);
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
  const total = issue.articles.length;
  const readCount = issue.articles.filter((a) => isRead(issue, a.id)).length;
  let footerNote = '本期内容已全部呈现';
  if (issue.status === 'synthetic') {
    footerNote = '模拟样刊 / 非真实新闻 · 全部内容与来源仅供界面验证';
  } else if (issue.status === 'draft') {
    footerNote = issueDisplayStatus(issue) === 'private-trial'
      ? `${PRIVATE_TRIAL_LABEL} · 来源仅作证据参考，不代表正式发布`
      : '真实候选 · 待审 · 来源仅作证据参考，尚未审批发布';
  }
  return el('footer', { className: 'digest-footer' }, [
    el('p', { className: 'progress-line', textContent: `本期已读 ${readCount} / ${total}` }),
    el('p', { textContent: footerNote }),
  ]);
}

function buildIssueCover(issue, highlights, coverMedia) {
  const lead = extractCoverLead(issue, highlights);
  const metaBits = [
    issue.id && issue.id !== 'unknown-issue' ? issue.id : '',
    formatDateLabel(issue.date),
    issue.revision !== undefined ? `r${issue.revision}` : '',
    formatReadingTime(issue.readingMinutes),
  ].filter(Boolean);

  const coverEl = el('section', {
    className: `issue-cover${coverMedia ? ' has-media' : ''}`,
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

function renderTodayView(issue) {
  const isArchive = state.activeIssuePath !== CURRENT_DATA_PATH;
  const eyebrowParts = [formatDateLabel(issue.date)];
  const totalRt = formatReadingTime(issue.readingMinutes);
  if (totalRt) eyebrowParts.push(totalRt);

  const nodes = [
    buildLargeHeader(isArchive ? '往期刊期' : '今日', {
      eyebrow: eyebrowParts.join(' · '),
      status: issueDisplayStatus(issue),
    }),
  ];

  const nonDeepArticles = issue.articles.filter((a) => a.category !== 'deep');
  const deepArticles = issue.articles.filter((a) => a.category === 'deep');
  const highlights = nonDeepArticles.slice(0, 3);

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

  // 0. 轻量每日主题封面（无配图时保持清爽排版留白，无粗糙占位）
  nodes.push(buildIssueCover(issue, highlights, coverMedia));

  // 1. 第一屏：今日精选（最多 3 条非 deep）
  if (highlights.length > 0) {
    nodes.push(
      el('section', { className: 'group-section', 'aria-labelledby': 'highlights-heading' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { id: 'highlights-heading', className: 'group-title', textContent: isArchive ? '本期精选' : '今日精选' }),
          el('span', { className: 'group-count', textContent: `${highlights.length}` }),
        ]),
        el(
          'div',
          { className: 'inset-group' },
          highlights.map((art, idx) => {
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
            return el('div', { className: `list-row is-numbered${idx === 0 ? ' is-editorial-lead' : ''}` }, [
              el(
                'button',
                {
                  type: 'button',
                  className: `row-button is-top-align${read ? ' is-read' : ''}`,
                  onClick: () => openArticle(issue, art.id),
                },
                [
                  el('span', { className: 'row-index', textContent: String(idx + 1).padStart(2, '0') }),
                  el('span', { className: 'row-main' }, [
                    thumbFig,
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

  nodes.push(renderCategoryDirectory(issue));

  // 3. 独立可选深读入口
  if (deepArticles.length > 0) {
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
              onClick: () => openArticle(issue, deep.id),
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

/* ── Category Views ── */

function renderCategoryDirectory(issue, currentKey) {
  const title = currentKey ? '浏览其他栏目' : '浏览栏目';
  const period = state.activeIssuePath === CURRENT_DATA_PATH ? '本期' : '该期';
  return el('section', { className: 'group-section', 'aria-labelledby': 'category-directory-heading' }, [
    el('div', { className: 'group-header' }, [
      el('h2', { className: 'group-title', id: 'category-directory-heading', textContent: title }),
    ]),
    el('div', { className: 'category-grid inset-group' }, CATEGORIES
      .filter(({ key }) => key !== currentKey)
      .map(({ key, label, scope }) => {
        const count = issue.articles.filter((article) => article.category === key).length;
        return el('button', {
          type: 'button',
          className: 'category-card',
          onClick: () => navigateToTab(`category/${key}`),
        }, [
          el('span', { className: 'row-main' }, [
            el('span', { className: 'row-title', textContent: label }),
            el('span', { className: 'category-scope', textContent: scope }),
          ]),
          el('span', { className: 'row-meta category-status', textContent: count ? `${period} ${count} 篇` : `${period}暂无更新` }),
          makeChevronIcon(),
        ]);
      })),
  ]);
}

function renderCategoryView(issue, category) {
  const articles = issue.articles.filter((article) => article.category === category.key);
  const period = state.activeIssuePath === CURRENT_DATA_PATH ? '本期' : '往期 · 非今日';
  const nodes = [
    buildLargeHeader(category.label, {
      eyebrow: `${period} · ${formatDateLabel(issue.date)}`,
      status: issueDisplayStatus(issue),
      subtitle: category.scope,
    }),
  ];

  if (articles.length === 0) {
    const current = state.activeIssuePath === CURRENT_DATA_PATH;
    if (current) loadBackgroundIfNeeded();
    const background = current ? [...state.backgroundItems.values()].filter((item) => item.article.category === category.key).slice(0,2) : [];
    nodes.push(buildStateCard('本期暂无更新', background.length ? '以下为已审背景阅读，不是今日更新。' : '可以先浏览其他栏目。'));
    if (background.length) nodes.push(renderBackgroundGroup(background));
  } else {
    nodes.push(el('section', { className: 'group-section', 'aria-label': category.label }, [
      el('div', { className: 'inset-group' }, articles.map((article, idx) => {
        const read = isRead(issue, article.id);
        const meta = [article.region, formatReadingTime(article.readingMinutes), read ? '已读' : '']
          .filter(Boolean).join(' · ');
        return el('div', { className: `list-row${idx === 0 ? ' is-editorial-lead' : ''}` }, [
          el('button', {
            type: 'button',
            className: `row-button is-top-align${read ? ' is-read' : ''}`,
            onClick: () => openArticle(issue, article.id),
          }, [
            el('span', { className: 'row-main' }, [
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

function renderArchivesView() {
  const nodes = [
    buildLargeHeader('往期', {
      subtitle: '仅展示实际存在的本地归档目录。',
    }),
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

  nodes.push(
    el('section', { className: 'group-section', 'aria-label': '历史刊期列表' }, [
      el(
        'div',
        { className: 'inset-group' },
        state.archives.map((entry) => {
          const isActive = state.activeIssuePath === entry.path;
          const statusLabel =
            entry.status === 'synthetic'
              ? '模拟样刊'
              : entry.status === 'draft'
                ? (hasVerifiedTrialForEntry(entry.id, entry.revision, entry.path) ? PRIVATE_TRIAL_LABEL : '真实候选 · 待审')
                : '';
          const meta = [
            entry.id || '',
            entry.revision !== undefined ? `r${entry.revision}` : '',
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
        })
      ),
    ])
  );

  return nodes;
}

/* ── Saved & Settings View ── */

function renderSavedView() {
  if (state.savedItems.some((item) => item.kind === 'background')) loadBackgroundIfNeeded();
  const nodes = [
    buildLargeHeader('收藏', {
      subtitle: '收藏、已读与阅读偏好均保存在本机。',
    }),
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
              const meta = [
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
                      if (item.kind === 'background') {
                        openBackground(item.articleId);
                        return;
                      }
                      const cached = state.issueCache.get(item.issueId);
                      if (cached && cached.path === item.issuePath && cached.issue.revision === item.issueRevision) {
                        state.activeIssue = cached.issue;
                        state.activeIssuePath = cached.path;
                        openArticle(cached.issue, item.articleId);
                        return;
                      }
                      const targetPath = isAllowedDataPath(item.issuePath)
                        ? item.issuePath
                        : CURRENT_DATA_PATH;
                      const ok = await loadIssueByPath(targetPath);
                      if (ok && state.activeIssue) {
                        openArticle(state.activeIssue, item.articleId);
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
                        (x) => !(item.kind === 'background' ? x.kind === 'background' && x.key === item.key :
                          x.kind !== 'background' && x.issueId === item.issueId && x.articleId === item.articleId)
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

  // Reading Preferences
  nodes.push(
    el('section', { className: 'group-section', 'aria-label': '阅读偏好' }, [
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
  const prev = index > 0 ? issue.articles[index - 1] : null;
  const next = index < issue.articles.length - 1 ? issue.articles[index + 1] : null;
  return renderArticleDetails(art,{issue,prev,next});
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

function renderArticleDetails(art,{issue=null,background=null,prev=null,next=null}={}) {
  const sections = Array.isArray(art.sections) ? art.sections : [];
  const claims = Array.isArray(art.claims) ? art.claims : [];
  const sources = Array.isArray(art.sources) ? art.sources : [];

  const metaParts = [
    art.region || '',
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

  const nodes = [shell];

  // Verification / uncertainty section
  if (art.verificationStatus || claims.length > 0) {
    const claimRows = [];
    if (art.verificationStatus) {
      claimRows.push(
        el('div', { className: 'list-row evidence-row' }, [
          el('p', { className: 'evidence-meta', textContent: '整体核验状态' }),
          el('p', { className: 'evidence-text', textContent: art.verificationStatus }),
        ])
      );
    }
    for (const c of claims) {
      const meta = [
        c.id || '',
        c.kind ? `类型：${c.kind}` : '',
        c.verification ? `状态：${c.verification}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const srcIds = Array.isArray(c.sourceIds) && c.sourceIds.length > 0 ? c.sourceIds.join('、') : '';
      claimRows.push(
        el('div', { className: 'list-row evidence-row' }, [
          meta ? el('p', { className: 'evidence-meta', textContent: meta }) : null,
          el('p', { className: 'evidence-text', textContent: c.text || '' }),
          srcIds
            ? el('p', { className: 'source-status-note', textContent: `对应来源：${srcIds}` })
            : null,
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
            src.type || '',
            src.sourceStatus || '',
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

  nodes.push(
    el('section', { className: 'group-section', 'aria-label': '来源依据' }, [
      el('div', { className: 'group-header' }, [
        el('h2', { className: 'group-title', textContent: '来源依据' }),
        el('span', { className: 'group-count', textContent: `${sources.length}` }),
      ]),
      !background && issue.status === 'draft'
        ? el('p', {
            className: 'draft-source-note',
            textContent: issueDisplayStatus(issue) === 'private-trial'
              ? '私有试读证据来源仅作参考，不代表正式发布。'
              : '真实候选证据来源仅作待审参考，不代表已完成审批或正式发布。',
          })
        : null,
      el('div', { className: 'inset-group' }, sourceRows),
    ])
  );

  // Background is a separate route, never paged through an issue.
  if (!background) nodes.push(
    el('nav', { className: 'pager-grid', 'aria-label': '切换文章' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'pager-card',
          disabled: !prev,
          onClick: () => prev && openArticle(issue, prev.id),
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
          onClick: () => next && openArticle(issue, next.id),
        },
        [
          el('small', { textContent: '下一篇 →' }),
          el('span', { textContent: next ? next.title : '已是最后一篇' }),
        ]
      ),
    ])
  );

  return nodes;
}

/* ── Main Render ── */

function render(animate = false) {
  updateChrome();

  let content;
  if (state.route.view === 'background') {
    content = renderBackgroundView();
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
    content = renderArticleView(state.activeIssue, state.route.articleId);
  } else {
    const category = categoryForTab(state.route.tab);
    content = category ? renderCategoryView(state.activeIssue, category) : renderTodayView(state.activeIssue);
  }

  replaceChildren(dom.main, content);

  if (animate) {
    dom.main.classList.remove('view-enter');
    void dom.main.offsetWidth;
    dom.main.classList.add('view-enter');
  }
}

/* ── Events & Bootstrap ── */

function initEvents() {
  dom.themeToggle.addEventListener('click', () => {
    const next = isEffectiveDark() ? 'light' : 'dark';
    state.prefs.theme = next;
    persistPrefs();
    announce(next === 'dark' ? '已切换为深色外观' : '已切换为浅色外观');
    if (state.route.view === 'tab' && state.route.tab === 'saved') render(false);
  });

  dom.topbarBack.addEventListener('click', () => {
    if (state.route.view === 'background') goBackFromBackground();
    else if (state.route.view === 'article') goBackFromArticle();
    else if (categoryForTab(state.route.tab)) navigateToTab('today');
  });

  dom.topbarReadBtn.addEventListener('click', () => {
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
      if (tab === 'archives' && state.archives === null && !state.archivesLoading) {
        loadArchives();
      }
      navigateToTab(tab);
    });
  }

  window.addEventListener('scroll', updateScrollChrome, { passive: true });

  window.addEventListener('hashchange', () => {
    const parsed = parseHash();
    const previous = state.route;
    if (previous.view === 'tab' && parsed.view === 'tab' && previous.tab !== parsed.tab) saveCurrentScroll();
    state.route = parsed;
    if (parsed.view === 'tab') {
      if (previous.view === 'background') state.backgroundOrigin = null;
      state.lastTab = parsed.tab;
      if (parsed.tab === 'archives' && state.archives === null && !state.archivesLoading) {
        loadArchives();
      }
      render(true);
      if (previous.view === 'article' || previous.view === 'background' || previous.tab !== parsed.tab) {
        restoreScrollForTab(parsed.tab);
      }
    } else if (parsed.view === 'background') {
      render(true);
      window.scrollTo(0,0);
    } else {
      if (parsed.issueId !== state.activeIssue?.id && state.issueCache.has(parsed.issueId)) {
        const cached = state.issueCache.get(parsed.issueId);
        state.activeIssue = cached.issue;
        state.activeIssuePath = cached.path;
      }
      render(true);
      window.scrollTo(0, 0);
    }
  });

  window.addEventListener('online', updateOfflineBanner);
  window.addEventListener('offline', updateOfflineBanner);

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
  applyPrefs();
  updateOfflineBanner();
  updateSavedBadge();
  initEvents();

  state.route = parseHash();
  if (state.route.view === 'tab') {
    state.lastTab = state.route.tab;
  }

  await loadIssueByPath(CURRENT_DATA_PATH, { setAsCurrent: true });

  if (state.route.view === 'tab' && state.route.tab === 'archives') {
    loadArchives();
  }
}

bootstrap();
