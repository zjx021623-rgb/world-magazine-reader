/**
 * World Magazine P2-02 Reader — Native ES Module
 * Direction A: Warm Paper / Broadsheet Index
 *
 * Security & Safety invariants:
 * - Zero innerHTML / outerHTML / insertAdjacentHTML usage (safe DOM APIs only).
 * - Strict same-origin relative allowlist for data fetches.
 * - Synthetic sources (and null/non-http URLs) are never rendered as clickable links.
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
  ['deep', '独立深读'],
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

  route: { tab: 'today', view: 'tab', articleId: null, issueId: null },
  lastTab: 'today',
  scrollPositions: new Map(),

  readIds: loadReadSet(),
  savedItems: loadSavedList(),
  prefs: loadPrefs(),
  tocOpen: true,
};

const dom = {
  main: document.getElementById('main-content'),
  issueNo: document.getElementById('issue-no'),
  issueMeta: document.getElementById('issue-meta'),
  themeToggle: document.getElementById('theme-toggle'),
  offlineBanner: document.getElementById('offline-banner'),
  archiveBanner: document.getElementById('archive-banner'),
  archiveBannerText: document.getElementById('archive-banner-text'),
  returnTodayBtn: document.getElementById('return-today-btn'),
  savedCount: document.getElementById('saved-count'),
  tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
  announcer: document.getElementById('live-announcer'),
};

/* ── Safe DOM helpers (NO innerHTML) ── */

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') {
      node.className = String(v);
    } else if (k === 'textContent') {
      node.textContent = String(v);
    } else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) {
        if (dv !== null && dv !== undefined) node.dataset[dk] = String(dv);
      }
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

/* ── Safe localStorage helpers ── */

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
    // Storage quota or privacy mode; ignore gracefully.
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

/* ── Preferences & Theme ── */

function isEffectiveDark() {
  if (state.prefs.theme === 'dark') return true;
  if (state.prefs.theme === 'light') return false;
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function applyPrefs() {
  const root = document.documentElement;
  if (state.prefs.theme === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', state.prefs.theme);
  }
  if (state.prefs.fontSize === 'normal') {
    root.removeAttribute('data-font-size');
  } else {
    root.setAttribute('data-font-size', state.prefs.fontSize);
  }
  const darkNow = isEffectiveDark();
  dom.themeToggle.textContent = darkNow ? '昼' : '夜';
  dom.themeToggle.setAttribute('aria-pressed', String(darkNow));
  dom.themeToggle.setAttribute('aria-label', darkNow ? '切换为浅色暖纸模式' : '切换为深色夜读模式');
}

function updateSavedBadge() {
  const count = state.savedItems.length;
  dom.savedCount.hidden = count === 0;
  dom.savedCount.textContent = String(count);
}

function updateOfflineBanner() {
  dom.offlineBanner.hidden = navigator.onLine !== false;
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
  if (!data || typeof data !== 'object') {
    throw new Error('刊期数据格式无效');
  }
  if (!Array.isArray(data.articles)) {
    throw new Error('刊期缺少文章列表');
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
      isAllowedDataPath(entry.path) &&
      ARCHIVE_ISSUE_RE.test(entry.path)
  );
}

/* ── Helpers for Issue / Article Metadata ── */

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

function articleReadKey(issue, articleId) {
  return `${issue ? issue.id : 'issue'}:${articleId}`;
}

function isRead(issue, articleId) {
  return state.readIds.has(articleReadKey(issue, articleId));
}

function markRead(issue, articleId, value = true) {
  const key = articleReadKey(issue, articleId);
  if (value) state.readIds.add(key);
  else state.readIds.delete(key);
  persistReadSet();
}

function isSaved(issueId, articleId) {
  return state.savedItems.some((item) => item.issueId === issueId && item.articleId === articleId);
}

function toggleSaved(issue, article, issuePath) {
  const idx = state.savedItems.findIndex(
    (item) => item.issueId === issue.id && item.articleId === article.id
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
  // Never turn synthetic issues or synthetic sources into clickable real links.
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

/* ── Masthead & Chrome Updates ── */

function updateMasthead() {
  const issue = state.activeIssue;
  if (!issue) {
    dom.issueNo.textContent = state.loadingIssue ? '加载中' : '—';
    dom.issueMeta.textContent = state.issueError ? '未能读取刊期元数据' : '等待加载刊期…';
    dom.archiveBanner.hidden = true;
    return;
  }

  dom.issueNo.textContent = `${issue.id} · r${issue.revision}`;
  const parts = [formatDateLabel(issue.date), `共 ${issue.articles.length} 篇`];
  const rt = formatReadingTime(issue.readingMinutes);
  if (rt) parts.push(rt);
  if (issue.status === 'synthetic') parts.push('模拟样刊');
  dom.issueMeta.textContent = parts.join(' · ');

  const isViewingArchive = state.activeIssuePath !== CURRENT_DATA_PATH;
  dom.archiveBanner.hidden = !isViewingArchive;
  if (isViewingArchive) {
    dom.archiveBannerText.textContent = `往期刊期：${formatDateLabel(issue.date)}（${issue.id}）`;
  }
}

function updateTabbarUI() {
  const activeTab = state.route.view === 'article' ? state.lastTab : state.route.tab;
  for (const btn of dom.tabButtons) {
    const isActive = btn.dataset.tab === activeTab;
    btn.classList.toggle('is-active', isActive);
    if (isActive) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  }
}

/* ── Hash Routing & Scroll Restoration ── */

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
  if (!raw || raw === 'today') return { view: 'tab', tab: 'today', articleId: null, issueId: null };
  if (raw === 'deep' || raw === 'archives' || raw === 'saved') {
    return { view: 'tab', tab: raw, articleId: null, issueId: null };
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
      return { view: 'tab', tab: 'today', articleId: null, issueId: null };
    }
  }
  return { view: 'tab', tab: 'today', articleId: null, issueId: null };
}

function navigateToTab(tab) {
  if (state.route.view === 'tab' && state.route.tab === tab) {
    window.scrollTo({ top: 0, behavior: 'auto' });
    return;
  }
  saveCurrentScroll();
  state.lastTab = tab;
  state.route = { view: 'tab', tab, articleId: null, issueId: null };
  const targetHash = `#${tab}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }
  render();
  restoreScrollForTab(tab);
}

function openArticle(issue, articleId) {
  saveCurrentScroll();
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
  render();
  window.scrollTo(0, 0);
  dom.main.focus({ preventScroll: true });
}

function goBackFromArticle() {
  const targetTab = state.lastTab || 'today';
  if (window.history.length > 1 && window.location.hash.startsWith('#article/')) {
    window.history.back();
  } else {
    navigateToTab(targetTab);
  }
}

/* ── Data Loading ── */

async function loadIssueByPath(path, { setAsCurrent = false } = {}) {
  if (!isAllowedDataPath(path)) {
    state.issueError = '拒绝加载非同源或未授权的数据路径。';
    state.loadingIssue = false;
    render();
    return false;
  }

  state.loadingIssue = true;
  state.issueError = null;
  render();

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
    updateMasthead();
    render();
    return true;
  } catch (err) {
    state.loadingIssue = false;
    state.issueError = err instanceof Error ? err.message : '读取刊期失败';
    updateMasthead();
    render();
    return false;
  }
}

async function loadArchives() {
  if (state.archivesLoading) return;
  state.archivesLoading = true;
  state.archivesError = null;
  if (state.route.view === 'tab' && state.route.tab === 'archives') render();

  try {
    const raw = await fetchJsonStrict(ARCHIVES_DATA_PATH);
    state.archives = validateArchives(raw);
    state.archivesLoading = false;
    state.archivesError = null;
  } catch (err) {
    state.archivesLoading = false;
    state.archivesError = err instanceof Error ? err.message : '无法加载往期目录';
  }
  if (state.route.view === 'tab' && state.route.tab === 'archives') render();
}

async function returnToToday() {
  if (state.currentIssue) {
    state.activeIssue = state.currentIssue;
    state.activeIssuePath = CURRENT_DATA_PATH;
    state.issueError = null;
    updateMasthead();
    navigateToTab('today');
    return;
  }
  await loadIssueByPath(CURRENT_DATA_PATH, { setAsCurrent: true });
  navigateToTab('today');
}

/* ── View Renderers ── */

function renderLoadingState(label = '正在加载刊期…') {
  return el('section', { className: 'state-block', 'aria-busy': 'true' }, [
    el('p', { className: 'state-title', textContent: label }),
    el('p', { className: 'state-desc', textContent: '仅从同源相对路径读取静态数据。' }),
  ]);
}

function renderIssueError() {
  return el('section', { className: 'state-block', role: 'alert' }, [
    el('p', { className: 'state-title', textContent: '暂时无法打开刊期' }),
    el('p', { className: 'state-desc', textContent: state.issueError || '网络或数据文件异常，请重试。' }),
    el('div', { className: 'action-row' }, [
      el('button', {
        type: 'button',
        className: 'action-btn is-primary',
        textContent: '重试加载',
        onClick: () => loadIssueByPath(state.activeIssuePath || CURRENT_DATA_PATH),
      }),
      state.activeIssuePath !== CURRENT_DATA_PATH
        ? el('button', {
            type: 'button',
            className: 'action-btn',
            textContent: '返回今日刊期',
            onClick: () => returnToToday(),
          })
        : null,
    ]),
  ]);
}

function buildIssueFooter(issue) {
  const total = issue.articles.length;
  const readCount = issue.articles.filter((a) => isRead(issue, a.id)).length;
  return el('footer', { className: 'issue-footer' }, [
    el('p', {
      className: 'issue-footer-end',
      textContent: `── 本期已读 ${readCount} / ${total} ──`,
    }),
    el('p', {
      textContent:
        issue.status === 'synthetic'
          ? '本期为模拟样刊 / 非真实新闻，全部条目与来源仅供版式与交互验证。'
          : '本期内容已全部呈现，无无限信息流。',
    }),
  ]);
}

function renderTodayView(issue) {
  if (issue.articles.length === 0) {
    return el('section', { className: 'state-block' }, [
      el('p', { className: 'state-title', textContent: '本期为空刊' }),
      el('p', { className: 'state-desc', textContent: '当前刊期未包含任何文章条目。' }),
      buildIssueFooter(issue),
    ]);
  }

  const nonDeepArticles = issue.articles.filter((a) => a.category !== 'deep');
  const deepArticles = issue.articles.filter((a) => a.category === 'deep');
  const coreThree = nonDeepArticles.slice(0, 3);

  const frag = [];

  // 1. 今日三要 (3 non-deep core summaries)
  if (coreThree.length > 0) {
    frag.push(
      el('section', { className: 'briefs-section', 'aria-labelledby': 'briefs-heading' }, [
        el('h2', { id: 'briefs-heading', className: 'kicker', textContent: '今日三要' }),
        el(
          'ol',
          { className: 'brief-list' },
          coreThree.map((art, idx) =>
            el('li', { className: 'brief-item' }, [
              el(
                'button',
                {
                  type: 'button',
                  className: 'brief-link',
                  onClick: () => openArticle(issue, art.id),
                },
                [
                  el('span', { className: 'brief-num', textContent: String(idx + 1).padStart(2, '0') }),
                  el('span', { className: 'brief-body' }, [
                    el('span', { className: 'brief-title', textContent: art.title }),
                    art.summary
                      ? el('span', { className: 'brief-summary', textContent: art.summary })
                      : null,
                    el('span', {
                      className: 'brief-cat',
                      textContent: [categoryLabel(art.category), formatReadingTime(art.readingMinutes)]
                        .filter(Boolean)
                        .join(' · '),
                    }),
                  ]),
                ]
              ),
            ])
          )
        ),
      ])
    );
  }

  // 2. 六栏目录索引 (counts computed strictly from current articles)
  const grouped = new Map(CATEGORIES.map((c) => [c.key, []]));
  for (const art of nonDeepArticles) {
    const target = grouped.has(art.category) ? art.category : 'world';
    grouped.get(target).push(art);
  }

  for (const cat of CATEGORIES) {
    const list = grouped.get(cat.key) || [];
    const countText = list.length === 0 ? '00 · 今日暂无' : String(list.length).padStart(2, '0');
    frag.push(
      el('section', { className: 'section-block', 'aria-label': cat.label }, [
        el('div', { className: 'section-head' }, [
          el('h2', { textContent: cat.label }),
          el('span', { className: 'section-count', textContent: countText }),
        ]),
        list.length === 0
          ? el('p', { className: 'section-empty', textContent: '今日暂无更新。' })
          : el(
              'ul',
              { className: 'article-list' },
              list.map((art) => {
                const read = isRead(issue, art.id);
                const saved = isSaved(issue.id, art.id);
                const metaParts = [];
                if (art.region) metaParts.push(art.region);
                const rt = formatReadingTime(art.readingMinutes);
                if (rt) metaParts.push(rt);
                return el('li', { className: `article-row${read ? ' is-read' : ''}` }, [
                  el(
                    'button',
                    {
                      type: 'button',
                      className: 'article-open-btn',
                      onClick: () => openArticle(issue, art.id),
                    },
                    [
                      el('h3', { className: 'row-title', textContent: art.title }),
                      el('div', { className: 'row-meta' }, [
                        ...metaParts.map((m) => el('span', { textContent: m })),
                        read ? el('span', { className: 'row-status-read', textContent: '已读' }) : null,
                      ]),
                    ]
                  ),
                  el('button', {
                    type: 'button',
                    className: `star-btn${saved ? ' is-saved' : ''}`,
                    'aria-label': saved ? `取消收藏：${art.title}` : `收藏：${art.title}`,
                    'aria-pressed': String(saved),
                    textContent: saved ? '★' : '☆',
                    onClick: () => {
                      toggleSaved(issue, art, state.activeIssuePath);
                      render();
                    },
                  }),
                ]);
              })
            ),
      ])
    );
  }

  // 3. 独立深读入口 (if present)
  if (deepArticles.length > 0) {
    const deep = deepArticles[0];
    frag.push(
      el('section', { className: 'deep-feature', 'aria-label': '独立深读' }, [
        el(
          'button',
          {
            type: 'button',
            className: 'deep-feature-btn',
            onClick: () => openArticle(issue, deep.id),
          },
          [
            el('span', {
              className: 'kicker',
              textContent: ['独立深读', formatReadingTime(deep.readingMinutes)].filter(Boolean).join(' · '),
            }),
            el('h2', { className: 'deep-feature-title', textContent: deep.title }),
            deep.summary
              ? el('p', { className: 'deep-feature-summary', textContent: deep.summary })
              : null,
            el('span', {
              className: 'row-meta',
              textContent: isRead(issue, deep.id) ? '已读 · 点击重读' : '点击进入完整章节阅读 ▸',
            }),
          ]
        ),
      ])
    );
  }

  // 4. 有限页尾
  frag.push(buildIssueFooter(issue));
  return frag;
}

function renderDeepView(issue) {
  const deepArticles = issue.articles.filter((a) => a.category === 'deep');
  if (deepArticles.length === 0) {
    return [
      el('h2', { className: 'page-heading', textContent: '独立深读' }),
      el('p', { className: 'page-lead', textContent: '当前刊期未安排独立深读篇目。' }),
      el('button', {
        type: 'button',
        className: 'action-btn',
        textContent: '回到今日目录',
        onClick: () => navigateToTab('today'),
      }),
    ];
  }

  return [
    el('h2', { className: 'page-heading', textContent: '独立深读' }),
    el('p', { className: 'page-lead', textContent: `${formatDateLabel(issue.date)} · 可选深度专题` }),
    ...deepArticles.map((art) => {
      const read = isRead(issue, art.id);
      const saved = isSaved(issue.id, art.id);
      return el('article', { className: 'deep-feature' }, [
        el('div', { className: 'article-kicker' }, [
          el('span', { className: 'kicker-cat', textContent: '独立深读' }),
          issue.status === 'synthetic'
            ? el('span', { className: 'kicker-badge', textContent: '模拟样刊' })
            : null,
          formatReadingTime(art.readingMinutes)
            ? el('span', { textContent: formatReadingTime(art.readingMinutes) })
            : null,
        ]),
        el('h3', { className: 'deep-feature-title', textContent: art.title }),
        art.summary ? el('p', { className: 'deep-feature-summary', textContent: art.summary }) : null,
        el('div', { className: 'action-row' }, [
          el('button', {
            type: 'button',
            className: 'action-btn is-primary',
            textContent: read ? '继续 / 重读全文' : '开始阅读全文',
            onClick: () => openArticle(issue, art.id),
          }),
          el('button', {
            type: 'button',
            className: `action-btn${saved ? ' is-accent' : ''}`,
            textContent: saved ? '★ 已收藏' : '☆ 收藏',
            onClick: () => {
              toggleSaved(issue, art, state.activeIssuePath);
              render();
            },
          }),
        ]),
      ]);
    }),
  ];
}

function renderArchivesView() {
  const nodes = [
    el('h2', { className: 'page-heading', textContent: '往期刊期' }),
    el('p', { className: 'page-lead', textContent: '仅显示实际存在的本地归档目录，不伪造历史刊期。' }),
  ];

  if (state.archivesLoading) {
    nodes.push(renderLoadingState('正在读取往期目录…'));
    return nodes;
  }

  if (state.archivesError) {
    nodes.push(
      el('section', { className: 'state-block', role: 'alert' }, [
        el('p', { className: 'state-title', textContent: '暂时无法读取往期目录' }),
        el('p', { className: 'state-desc', textContent: state.archivesError }),
        el('button', {
          type: 'button',
          className: 'action-btn is-primary',
          textContent: '重试读取归档',
          onClick: () => loadArchives(),
        }),
      ])
    );
    return nodes;
  }

  if (!state.archives || state.archives.length === 0) {
    nodes.push(
      el('section', { className: 'state-block' }, [
        el('p', { className: 'state-title', textContent: '暂无已发布往期' }),
        el('p', { className: 'state-desc', textContent: '归档目录为空，当前仅可浏览今日刊期。' }),
      ])
    );
    return nodes;
  }

  nodes.push(
    el(
      'ul',
      { className: 'archive-list' },
      state.archives.map((entry) => {
        const isActive = state.activeIssuePath === entry.path;
        const subParts = [];
        if (entry.id) subParts.push(entry.id);
        if (entry.revision !== undefined) subParts.push(`r${entry.revision}`);
        const rt = formatReadingTime(entry.readingMinutes);
        if (rt) subParts.push(rt);
        if (entry.status === 'synthetic') subParts.push('模拟样刊');

        return el('li', { className: 'archive-item' }, [
          el(
            'button',
            {
              type: 'button',
              className: 'archive-btn',
              onClick: async () => {
                const ok = await loadIssueByPath(entry.path);
                if (ok) navigateToTab('today');
              },
            },
            [
              el('span', {}, [
                el('span', { className: 'archive-date', textContent: formatDateLabel(entry.date) }),
                el('span', { className: 'archive-sub', textContent: subParts.join(' · ') }),
              ]),
              el('span', { className: 'archive-tag', textContent: isActive ? '当前查看' : '打开 ▸' }),
            ]
          ),
        ]);
      })
    )
  );

  return nodes;
}

function renderSavedView() {
  const nodes = [
    el('h2', { className: 'page-heading', textContent: '收藏与偏好' }),
    el('p', { className: 'page-lead', textContent: '收藏与阅读设置仅保存在本机浏览器 localStorage。' }),
  ];

  if (state.savedItems.length === 0) {
    nodes.push(
      el('section', { className: 'state-block' }, [
        el('p', { className: 'state-title', textContent: '还没有收藏篇目' }),
        el('p', { className: 'state-desc', textContent: '在目录或文章页点击 ☆ 即可收藏，方便日后重读。' }),
      ])
    );
  } else {
    nodes.push(
      el(
        'ul',
        { className: 'article-list' },
        state.savedItems.map((item) =>
          el('li', { className: 'article-row' }, [
            el(
              'button',
              {
                type: 'button',
                className: 'article-open-btn',
                onClick: async () => {
                  const cached = state.issueCache.get(item.issueId);
                  if (cached) {
                    state.activeIssue = cached.issue;
                    state.activeIssuePath = cached.path;
                    updateMasthead();
                    openArticle(cached.issue, item.articleId);
                    return;
                  }
                  const targetPath = isAllowedDataPath(item.issuePath) ? item.issuePath : CURRENT_DATA_PATH;
                  const ok = await loadIssueByPath(targetPath);
                  if (ok && state.activeIssue) {
                    openArticle(state.activeIssue, item.articleId);
                  }
                },
              },
              [
                el('h3', { className: 'row-title', textContent: item.title }),
                el('div', { className: 'row-meta' }, [
                  el('span', { textContent: categoryLabel(item.category) }),
                  item.issueDate ? el('span', { textContent: formatDateLabel(item.issueDate) }) : null,
                  formatReadingTime(item.readingMinutes)
                    ? el('span', { textContent: formatReadingTime(item.readingMinutes) })
                    : null,
                ]),
              ]
            ),
            el('button', {
              type: 'button',
              className: 'star-btn is-saved',
              'aria-label': `移除收藏：${item.title}`,
              textContent: '★',
              onClick: () => {
                state.savedItems = state.savedItems.filter(
                  (x) => !(x.issueId === item.issueId && x.articleId === item.articleId)
                );
                persistSavedList();
                announce(`已移除收藏：${item.title}`);
                render();
              },
            }),
          ])
        )
      )
    );
  }

  // Preferences panel
  nodes.push(
    el('section', { className: 'settings-panel', 'aria-label': '阅读偏好' }, [
      el('h3', { className: 'kicker', textContent: '阅读偏好' }),
      el('div', { className: 'setting-row' }, [
        el('span', { className: 'setting-label', textContent: '外观模式' }),
        el(
          'div',
          { className: 'seg-group', role: 'group', 'aria-label': '外观模式' },
          [
            ['system', '系统'],
            ['light', '暖纸'],
            ['dark', '夜读'],
          ].map(([val, label]) =>
            el('button', {
              type: 'button',
              className: `seg-btn${state.prefs.theme === val ? ' is-active' : ''}`,
              'aria-pressed': String(state.prefs.theme === val),
              textContent: label,
              onClick: () => {
                state.prefs.theme = val;
                persistPrefs();
                render();
              },
            })
          )
        ),
      ]),
      el('div', { className: 'setting-row' }, [
        el('span', { className: 'setting-label', textContent: '正文字号' }),
        el(
          'div',
          { className: 'seg-group', role: 'group', 'aria-label': '正文字号' },
          [
            ['normal', '标准'],
            ['large', '稍大'],
            ['xlarge', '大号'],
          ].map(([val, label]) =>
            el('button', {
              type: 'button',
              className: `seg-btn${state.prefs.fontSize === val ? ' is-active' : ''}`,
              'aria-pressed': String(state.prefs.fontSize === val),
              textContent: label,
              onClick: () => {
                state.prefs.fontSize = val;
                persistPrefs();
                render();
              },
            })
          )
        ),
      ]),
      el('div', { className: 'setting-row' }, [
        el('span', { className: 'setting-label', textContent: '显示预计阅读时长' }),
        el('button', {
          type: 'button',
          className: `pill-btn${state.prefs.showReadingTime ? ' is-active' : ''}`,
          'aria-pressed': String(state.prefs.showReadingTime),
          textContent: state.prefs.showReadingTime ? '已开启' : '已关闭',
          onClick: () => {
            state.prefs.showReadingTime = !state.prefs.showReadingTime;
            persistPrefs();
            updateMasthead();
            render();
          },
        }),
      ]),
    ])
  );

  return nodes;
}

function renderArticleView(issue, articleId) {
  const index = issue.articles.findIndex((a) => a.id === articleId);
  if (index < 0) {
    return el('section', { className: 'state-block' }, [
      el('p', { className: 'state-title', textContent: '未找到该篇文章' }),
      el('p', { className: 'state-desc', textContent: '文章可能不在当前刊期中。' }),
      el('button', {
        type: 'button',
        className: 'action-btn is-primary',
        textContent: '返回目录',
        onClick: () => goBackFromArticle(),
      }),
    ]);
  }

  const art = issue.articles[index];
  const prev = index > 0 ? issue.articles[index - 1] : null;
  const next = index < issue.articles.length - 1 ? issue.articles[index + 1] : null;
  const saved = isSaved(issue.id, art.id);
  const read = isRead(issue, art.id);
  const sections = Array.isArray(art.sections) ? art.sections : [];
  const claims = Array.isArray(art.claims) ? art.claims : [];
  const sources = Array.isArray(art.sources) ? art.sources : [];

  const nodes = [
    el('div', { className: 'article-nav-top' }, [
      el('button', {
        type: 'button',
        className: 'back-btn',
        textContent: '← 返回',
        onClick: () => goBackFromArticle(),
      }),
      el('div', { className: 'article-top-actions' }, [
        el('button', {
          type: 'button',
          className: `pill-btn${read ? ' is-active' : ''}`,
          'aria-pressed': String(read),
          textContent: read ? '已读' : '标为已读',
          onClick: () => {
            markRead(issue, art.id, !read);
            render();
          },
        }),
        el('button', {
          type: 'button',
          className: `pill-btn${saved ? ' is-active' : ''}`,
          'aria-pressed': String(saved),
          textContent: saved ? '★ 已收藏' : '☆ 收藏',
          onClick: () => {
            toggleSaved(issue, art, state.activeIssuePath);
            render();
          },
        }),
      ]),
    ]),

    el('article', {}, [
      el('div', { className: 'article-kicker' }, [
        el('span', { className: 'kicker-cat', textContent: categoryLabel(art.category) }),
        issue.status === 'synthetic'
          ? el('span', { className: 'kicker-badge', textContent: '模拟样刊 / 非真实新闻' })
          : null,
        art.verificationStatus
          ? el('span', { textContent: `核验：${art.verificationStatus}` })
          : null,
      ]),

      el('h2', { className: 'article-title', textContent: art.title }),
      art.summary ? el('p', { className: 'article-summary', textContent: art.summary }) : null,

      el('dl', { className: 'article-meta-grid' }, [
        art.region ? el('div', {}, [el('dt', { textContent: '地区' }), el('dd', { textContent: art.region })]) : null,
        formatReadingTime(art.readingMinutes)
          ? el('div', {}, [
              el('dt', { textContent: '预计' }),
              el('dd', { textContent: formatReadingTime(art.readingMinutes) }),
            ])
          : null,
        art.eventAt
          ? el('div', {}, [el('dt', { textContent: '事件' }), el('dd', { textContent: formatDateTimeShort(art.eventAt) })])
          : null,
        art.publishedAt
          ? el('div', {}, [el('dt', { textContent: '发布' }), el('dd', { textContent: formatDateTimeShort(art.publishedAt) })])
          : null,
      ]),

      art.significance
        ? el('aside', { className: 'significance-box', 'aria-label': '为何重要' }, [
            el('h2', { textContent: '为何重要' }),
            el('p', { textContent: art.significance }),
          ])
        : null,
    ]),
  ];

  const articleEl = nodes[1];

  // Collapsible TOC when article has > 1 section
  if (sections.length > 1) {
    const tocList = el(
      'ol',
      { className: 'toc-list', hidden: !state.tocOpen },
      sections.map((sec, sIdx) =>
        el('li', {}, [
          el('button', {
            type: 'button',
            textContent: `${String(sIdx + 1).padStart(2, '0')} · ${sec.heading || `章节 ${sIdx + 1}`}`,
            onClick: () => {
              const target = document.getElementById(`sec-${sIdx}`);
              if (target) target.scrollIntoView({ behavior: 'auto', block: 'start' });
            },
          }),
        ])
      )
    );
    articleEl.appendChild(
      el('nav', { className: 'toc-block', 'aria-label': '章节目录' }, [
        el('button', {
          type: 'button',
          className: 'toc-toggle',
          'aria-expanded': String(state.tocOpen),
          textContent: `章节目录（${sections.length}） ${state.tocOpen ? '▾' : '▸'}`,
          onClick: () => {
            state.tocOpen = !state.tocOpen;
            render();
          },
        }),
        tocList,
      ])
    );
  }

  // Body sections (no-image broadsheet text flow)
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
  articleEl.appendChild(bodyEl);

  // Claims
  if (claims.length > 0) {
    articleEl.appendChild(
      el('section', { className: 'evidence-section', 'aria-label': '核心论断与核验' }, [
        el('h2', { textContent: `核心论断与核验（${claims.length}）` }),
        ...claims.map((claim) => {
          const srcIds = Array.isArray(claim.sourceIds) ? claim.sourceIds.join(', ') : '';
          return el('div', { className: 'claim-item' }, [
            el('div', { className: 'claim-meta' }, [
              claim.id ? el('span', { textContent: claim.id }) : null,
              claim.kind ? el('span', { textContent: `类型：${claim.kind}` }) : null,
              claim.verification ? el('span', { textContent: `状态：${claim.verification}` }) : null,
            ]),
            el('p', { className: 'claim-text', textContent: claim.text || '' }),
            srcIds ? el('div', { className: 'source-url-note', textContent: `关联来源：${srcIds}` }) : null,
          ]);
        }),
      ])
    );
  }

  // Sources — strictly never link synthetic sources or null URLs
  articleEl.appendChild(
    el('section', { className: 'evidence-section', 'aria-label': '证据来源' }, [
      el('h2', { textContent: `证据来源（${sources.length}）` }),
      ...(sources.length === 0
        ? [el('p', { className: 'state-desc', textContent: '本期条目未附带来源记录。' })]
        : sources.map((src) => {
            const safeUrl = safeExternalUrlOrNull(src, issue.status);
            return el('div', { className: 'source-item' }, [
              el('div', { className: 'source-meta' }, [
                src.id ? el('span', { textContent: src.id }) : null,
                src.publisher ? el('span', { textContent: src.publisher }) : null,
                src.type ? el('span', { textContent: src.type }) : null,
                src.sourceStatus ? el('span', { textContent: `状态：${src.sourceStatus}` }) : null,
                src.publishedAt
                  ? el('span', { textContent: `发布：${formatDateTimeShort(src.publishedAt)}` })
                  : null,
                src.retrievedAt
                  ? el('span', { textContent: `获取：${formatDateTimeShort(src.retrievedAt)}` })
                  : null,
              ]),
              el('p', { className: 'source-title', textContent: src.title || '未命名来源' }),
              src.evidenceExcerpt
                ? el('blockquote', { className: 'source-excerpt', textContent: src.evidenceExcerpt })
                : null,
              safeUrl
                ? el('a', {
                    href: safeUrl,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    className: 'source-url-note',
                    textContent: safeUrl,
                  })
                : el('p', {
                    className: 'source-url-note',
                    textContent:
                      issue.status === 'synthetic' || src.sourceStatus === 'synthetic'
                        ? '模拟来源 · 不提供真实外链'
                        : '无可用外部链接',
                  }),
            ]);
          })),
    ])
  );

  // Prev / Next article navigation
  nodes.push(
    el('nav', { className: 'pager-nav', 'aria-label': '上下篇切换' }, [
      el(
        'button',
        {
          type: 'button',
          className: 'pager-btn',
          disabled: !prev,
          onClick: () => prev && openArticle(issue, prev.id),
        },
        [
          el('small', { textContent: '← 上一篇' }),
          el('span', { textContent: prev ? prev.title : '已是第一篇' }),
        ]
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'pager-btn is-next',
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

function render() {
  updateTabbarUI();
  updateMasthead();
  updateSavedBadge();

  if (state.route.view === 'tab' && state.route.tab === 'archives') {
    replaceChildren(dom.main, renderArchivesView());
    return;
  }

  if (state.route.view === 'tab' && state.route.tab === 'saved') {
    replaceChildren(dom.main, renderSavedView());
    return;
  }

  if (state.loadingIssue) {
    replaceChildren(dom.main, renderLoadingState());
    return;
  }

  if (state.issueError || !state.activeIssue) {
    replaceChildren(dom.main, renderIssueError());
    return;
  }

  if (state.route.view === 'article') {
    replaceChildren(dom.main, renderArticleView(state.activeIssue, state.route.articleId));
    return;
  }

  if (state.route.tab === 'deep') {
    replaceChildren(dom.main, renderDeepView(state.activeIssue));
    return;
  }

  replaceChildren(dom.main, renderTodayView(state.activeIssue));
}

/* ── Service Worker registration (cache handled by Codex's sw.js) ── */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (window.location.protocol !== 'https:' && window.location.protocol !== 'http:') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Missing sw.js during local draft preview is expected; fail quietly.
    });
  });
}

/* ── Event Wiring & Bootstrap ── */

function initEvents() {
  dom.themeToggle.addEventListener('click', () => {
    const nextTheme = isEffectiveDark() ? 'light' : 'dark';
    state.prefs.theme = nextTheme;
    persistPrefs();
    announce(nextTheme === 'dark' ? '已切换至深色夜读模式' : '已切换至浅色暖纸模式');
    if (state.route.view === 'tab' && state.route.tab === 'saved') render();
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

  window.addEventListener('hashchange', () => {
    const parsed = parseHash();
    const prevView = state.route.view;
    state.route = parsed;
    if (parsed.view === 'tab') {
      state.lastTab = parsed.tab;
      if (parsed.tab === 'archives' && state.archives === null && !state.archivesLoading) {
        loadArchives();
      }
      render();
      if (prevView === 'article') {
        restoreScrollForTab(parsed.tab);
      }
    } else {
      if (parsed.issueId && state.issueCache.has(parsed.issueId)) {
        const cached = state.issueCache.get(parsed.issueId);
        state.activeIssue = cached.issue;
        state.activeIssuePath = cached.path;
      }
      render();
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
  registerServiceWorker();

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
