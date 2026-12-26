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
const ARCHIVE_ISSUE_RE = /^\.\/data\/issues\/\d{4}-\d{2}-\d{2}\.json$/;

const STORAGE_KEYS = {
  read: 'wm.p2.readArticles.v1',
  saved: 'wm.p2.savedArticles.v1',
  prefs: 'wm.p2.prefs.v1',
};

const CATEGORIES = [
  { key: 'world', label: '国际地缘' },
  { key: 'tech', label: '科技 AI' },
  { key: 'business', label: '商业经贸' },
  { key: 'design', label: '城市设计' },
  { key: 'science', label: '奇闻科学' },
  { key: 'games', label: '游戏娱乐' },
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

  route: { view: 'tab', tab: 'today', issueId: null, articleId: null },
  lastTab: 'today',
  scrollPositions: new Map(),
  expandedCategories: new Set(),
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
  return arr.filter((item) => item && typeof item.articleId === 'string' && typeof item.title === 'string');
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

async function fetchJsonStrict(path) {
  if (!isAllowedDataPath(path)) {
    throw new Error('不允许的数据路径');
  }
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error(`数据请求失败（HTTP ${res.status}）`);
  }
  return res.json();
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
  if (!iso || typeof iso !== 'string') return '未标注';
  return iso.replace('T', ' ').replace(/\.\d+Z$/, 'Z').slice(0, 16);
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
  return state.savedItems.some((x) => x.issueId === issueId && x.articleId === articleId);
}

function toggleSaved(issue, article, issuePath) {
  const idx = state.savedItems.findIndex(
    (x) => x.issueId === issue.id && x.articleId === article.id
  );
  if (idx >= 0) {
    state.savedItems.splice(idx, 1);
    announce(`已取消收藏：${article.title}`);
  } else {
    state.savedItems.unshift({
      issueId: issue.id,
      issueDate: issue.date,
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

/* ── Topbar & Tabbar Updates ── */

function updateChrome() {
  const isDetail = state.route.view === 'article';
  dom.topbar.classList.toggle('is-detail', isDetail);
  dom.topbarBack.hidden = !isDetail;
  dom.tabbar.hidden = isDetail;

  const isViewingArchive = state.activeIssuePath !== CURRENT_DATA_PATH && Boolean(state.activeIssue);
  dom.archiveStrip.hidden = !isViewingArchive;
  if (isViewingArchive) {
    dom.archiveStripText.textContent = `往期 · ${formatDateLabel(state.activeIssue.date)}`;
  }

  if (isDetail && state.activeIssue) {
    const art = state.activeIssue.articles.find((a) => a.id === state.route.articleId);
    dom.topbarBrand.textContent = art ? categoryLabel(art.category) : '文章详情';
    if (art) {
      const read = isRead(state.activeIssue, art.id);
      const saved = isSaved(state.activeIssue.id, art.id);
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
    dom.topbarBrand.textContent = titles[state.route.tab] || '今日';
  }

  const activeTab = isDetail ? state.lastTab : state.route.tab;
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

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  if (!raw || raw === 'today') return { view: 'tab', tab: 'today', issueId: null, articleId: null };
  if (raw === 'archives' || raw === 'saved') {
    return { view: 'tab', tab: raw, issueId: null, articleId: null };
  }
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
    const raw = await fetchJsonStrict(path);
    const issue = validateIssue(raw);
    state.issueCache.set(issue.id, { issue, path });
    state.activeIssue = issue;
    state.activeIssuePath = path;
    if (setAsCurrent || path === CURRENT_DATA_PATH) {
      state.currentIssue = issue;
    }
    state.loadingIssue = false;
    state.issueError = null;
    state.expandedCategories.clear();
    render(true);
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
    return;
  }
  navigateToTab('today');
}

/* ── Shared View Builders ── */

function buildLargeHeader(title, { eyebrow = '', synthetic = false, subtitle = '' } = {}) {
  return el('header', { className: 'large-header' }, [
    eyebrow || synthetic
      ? el('div', { className: 'eyebrow-row' }, [
          eyebrow ? el('span', { className: 'date-eyebrow', textContent: eyebrow }) : el('span', {}),
          synthetic
            ? el('span', { className: 'synthetic-pill', textContent: '模拟样刊 · 非真实新闻' })
            : null,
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
  return el('footer', { className: 'digest-footer' }, [
    el('p', { className: 'progress-line', textContent: `本期已读 ${readCount} / ${total}` }),
    el('p', {
      textContent:
        issue.status === 'synthetic'
          ? '模拟样刊 / 非真实新闻 · 全部内容与来源仅供界面验证'
          : '本期内容已全部呈现',
    }),
  ]);
}

/* ── Today View (Anti-duplication HIG digest) ── */

function renderTodayView(issue) {
  const eyebrowParts = [formatDateLabel(issue.date)];
  const totalRt = formatReadingTime(issue.readingMinutes);
  if (totalRt) eyebrowParts.push(totalRt);

  const nodes = [
    buildLargeHeader('今日', {
      eyebrow: eyebrowParts.join(' · '),
      synthetic: issue.status === 'synthetic',
    }),
  ];

  if (issue.articles.length === 0) {
    nodes.push(buildStateCard('本期暂无内容', '当前刊期为空刊。'));
    nodes.push(buildFooter(issue));
    return nodes;
  }

  const nonDeepArticles = issue.articles.filter((a) => a.category !== 'deep');
  const deepArticles = issue.articles.filter((a) => a.category === 'deep');
  const highlights = nonDeepArticles.slice(0, 3);
  const highlightIndex = new Map(highlights.map((a, idx) => [a.id, idx + 1]));

  // 1. 第一屏：今日精选（最多 3 条非 deep）
  if (highlights.length > 0) {
    nodes.push(
      el('section', { className: 'group-section', 'aria-labelledby': 'highlights-heading' }, [
        el('div', { className: 'group-header' }, [
          el('h2', { id: 'highlights-heading', className: 'group-title', textContent: '今日精选' }),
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
            return el('div', { className: 'list-row is-numbered' }, [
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

  // 2. 六栏目录（真实计数；已精选条目仅给简短指引，不重复堆标题/摘要；第2篇起默认折叠）
  const grouped = new Map(CATEGORIES.map((c) => [c.key, []]));
  for (const art of nonDeepArticles) {
    const key = grouped.has(art.category) ? art.category : 'world';
    grouped.get(key).push(art);
  }

function renderCategoryRow(issue, art, highlightIndex, isExtra = false) {
  const read = isRead(issue, art.id);
  const rowClass = isExtra ? 'list-row collapsible-wrap' : 'list-row';
  if (highlightIndex.has(art.id)) {
    const slot = String(highlightIndex.get(art.id)).padStart(2, '0');
    return el('div', { className: rowClass }, [
      el(
        'button',
        {
          type: 'button',
          className: `row-button${read ? ' is-read' : ''}`,
          onClick: () => openArticle(issue, art.id),
        },
        [
          el('span', { className: 'row-main' }, [
            el('span', {
              className: 'row-pointer-text',
              textContent: `已在「今日精选 ${slot}」呈现 · ${art.title}`,
            }),
            read ? el('span', { className: 'row-meta', textContent: '已读' }) : null,
          ]),
          makeChevronIcon(),
        ]
      ),
    ]);
  }

  const meta = [art.region, formatReadingTime(art.readingMinutes), read ? '已读' : '']
    .filter(Boolean)
    .join(' · ');

  return el('div', { className: rowClass }, [
    el(
      'button',
      {
        type: 'button',
        className: `row-button is-top-align${read ? ' is-read' : ''}`,
        onClick: () => openArticle(issue, art.id),
      },
      [
        el('span', { className: 'row-main' }, [
          el('span', { className: 'row-title', textContent: art.title }),
          art.summary ? el('span', { className: 'row-summary', textContent: art.summary }) : null,
          meta ? el('span', { className: 'row-meta', textContent: meta }) : null,
        ]),
        makeChevronIcon(),
      ]
    ),
  ]);
}

  for (const cat of CATEGORIES) {
    const list = grouped.get(cat.key) || [];
    const groupRows = [];

    if (list.length === 0) {
      groupRows.push(
        el('div', { className: 'list-row' }, [
          el('div', { className: 'row-empty-text', textContent: '本期暂无更新' }),
        ])
      );
    } else {
      const primary = list[0];
      const rest = list.slice(1);
      const isExpanded = state.expandedCategories.has(cat.key);

      groupRows.push(renderCategoryRow(issue, primary, highlightIndex, false));

      if (rest.length > 0) {
        if (isExpanded) {
          for (const extra of rest) {
            groupRows.push(renderCategoryRow(issue, extra, highlightIndex, true));
          }
        }

        groupRows.push(
          el('div', { className: 'list-row' }, [
            el(
              'button',
              {
                type: 'button',
                className: 'expand-btn',
                'aria-expanded': String(isExpanded),
                onClick: () => {
                  if (isExpanded) state.expandedCategories.delete(cat.key);
                  else state.expandedCategories.add(cat.key);
                  render(false);
                },
              },
              [
                el('span', { textContent: isExpanded ? '收起' : `展开剩余 ${rest.length} 篇` }),
                makeDownChevronIcon(),
              ]
            ),
          ])
        );
      }
    }

    nodes.push(
      el('section', { className: 'group-section', 'aria-label': cat.label }, [
        el('div', { className: 'group-header' }, [
          el('h2', { className: 'group-title', textContent: cat.label }),
          el('span', { className: 'group-count', textContent: `${list.length}` }),
        ]),
        el('div', { className: 'inset-group' }, groupRows),
      ])
    );
  }

  // 3. 独立可选深读入口
  if (deepArticles.length > 0) {
    const deep = deepArticles[0];
    const read = isRead(issue, deep.id);
    const kicker = ['深度阅读 · 可选', formatReadingTime(deep.readingMinutes), read ? '已读' : '']
      .filter(Boolean)
      .join(' · ');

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

/* ── Archives View ── */

function renderArchivesView() {
  const nodes = [
    buildLargeHeader('往期', {
      subtitle: '仅展示实际存在的本地归档目录。',
      synthetic: true,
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
          const meta = [
            entry.id || '',
            entry.revision !== undefined ? `r${entry.revision}` : '',
            formatReadingTime(entry.readingMinutes),
            entry.status === 'synthetic' ? '模拟样刊' : '',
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
              const meta = [
                categoryLabel(item.category),
                item.issueDate ? formatDateLabel(item.issueDate) : '',
                formatReadingTime(item.readingMinutes),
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
                      const cached = state.issueCache.get(item.issueId);
                      if (cached) {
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
                      el('span', { className: 'row-title', textContent: item.title }),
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
                        (x) => !(x.issueId === item.issueId && x.articleId === item.articleId)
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
  const sections = Array.isArray(art.sections) ? art.sections : [];
  const claims = Array.isArray(art.claims) ? art.claims : [];
  const sources = Array.isArray(art.sources) ? art.sources : [];

  const metaParts = [
    art.region || '',
    formatReadingTime(art.readingMinutes),
    art.eventAt ? `事件 ${formatDateTimeShort(art.eventAt)}` : '',
    art.publishedAt ? `发布 ${formatDateTimeShort(art.publishedAt)}` : '',
  ].filter(Boolean);

  const shell = el('article', { className: 'article-shell' }, [
    el('div', { className: 'article-eyebrow' }, [
      el('span', { className: 'article-cat-label', textContent: categoryLabel(art.category) }),
      issue.status === 'synthetic'
        ? el('span', { className: 'synthetic-pill', textContent: '模拟样刊 · 非真实新闻' })
        : null,
    ]),
    el('h1', { className: 'article-title', textContent: art.title }),
    art.summary ? el('p', { className: 'article-lead', textContent: art.summary }) : null,
    metaParts.length > 0
      ? el('p', { className: 'article-meta-line', textContent: metaParts.join(' · ') })
      : null,
    art.significance
      ? el('aside', { className: 'significance-callout', 'aria-label': '为何重要' }, [
          el('h2', { textContent: '为何重要' }),
          el('p', { textContent: art.significance }),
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
          const safeUrl = safeExternalUrlOrNull(src, issue.status);
          const meta = [
            src.id || '',
            src.publisher || '',
            src.type || '',
            src.sourceStatus || '',
            src.publishedAt ? `发布 ${formatDateTimeShort(src.publishedAt)}` : '',
            src.retrievedAt ? `获取 ${formatDateTimeShort(src.retrievedAt)}` : '',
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
                    issue.status === 'synthetic' || src.sourceStatus === 'synthetic'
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
      el('div', { className: 'inset-group' }, sourceRows),
    ])
  );

  // Prev / Next navigation
  nodes.push(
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
  if (state.route.view === 'tab' && state.route.tab === 'archives') {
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
    content = renderTodayView(state.activeIssue);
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
    goBackFromArticle();
  });

  dom.topbarReadBtn.addEventListener('click', () => {
    if (state.route.view !== 'article' || !state.activeIssue) return;
    const art = state.activeIssue.articles.find((a) => a.id === state.route.articleId);
    if (!art) return;
    toggleRead(state.activeIssue, art);
    updateChrome();
  });

  dom.topbarSaveBtn.addEventListener('click', () => {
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
      if (tab === 'archives' && state.archives === null && !state.archivesLoading) {
        loadArchives();
      }
      navigateToTab(tab);
    });
  }

  window.addEventListener('scroll', updateScrollChrome, { passive: true });

  window.addEventListener('hashchange', () => {
    const parsed = parseHash();
    const prevView = state.route.view;
    state.route = parsed;
    if (parsed.view === 'tab') {
      state.lastTab = parsed.tab;
      if (parsed.tab === 'archives' && state.archives === null && !state.archivesLoading) {
        loadArchives();
      }
      render(true);
      if (prevView === 'article') {
        restoreScrollForTab(parsed.tab);
      }
    } else {
      if (parsed.issueId && state.issueCache.has(parsed.issueId)) {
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
