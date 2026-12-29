// Pure local snapshot. No enumeration, mutation, network, download or restore.
export const MAX_EXPORT_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneOf = (...values) => v => values.includes(v);
const list = valid => v => Array.isArray(v) && v.every(valid);
const positive = v => Number.isSafeInteger(v) && v > 0;
const index = v => Number.isSafeInteger(v) && v >= 0;
const matches = re => v => typeof v === 'string' && re.test(v);
const day = v => matches(/^(?!0000)\d{4}-\d\d-\d\d$/)(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const utc = v => matches(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/)(v) &&
  day(v.slice(0,10)) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z');
const article = matches(/^[a-z][a-z0-9-]{0,63}$/);
const book = matches(/^(?=.{1,80}$)[a-z0-9]+(?:-[a-z0-9]+)*$/);
const category = oneOf('world','tech','business','design','science','games');
const categories = v => list(category)(v) && new Set(v).size === v.length;
const status = oneOf('published','synthetic','draft');
const label = v => typeof v === 'string' && v.length <= 512 && !!v.trim() &&
  !/[<>\u0000-\u001f]|:\/\/|\b(?:bearer\s|(?:token|cookie|session|password|secret|authorization|api[_-]?key)\s*[:=])|(?:gh[pousr]_|github_pat_|sk-)[\w-]{10,}|eyJ[\w-]+\.[\w-]+\.[\w-]+/i.test(v);

function shape(fields, optional = []) {
  return v => isObject(v) && Object.keys(v).every(k => Object.hasOwn(fields,k)) &&
    Object.entries(fields).every(([k,valid]) => Object.hasOwn(v,k) ? valid(v[k]) : optional.includes(k));
}

function readKey(v) {
  if (typeof v !== 'string') return false;
  const [scope,id,...extra] = v.split(':');
  return !extra.length && (scope === 'background' ? matches(/^bg-[a-z0-9][a-z0-9-]{0,60}$/)(id)
    : day(scope) && article(id));
}

const common = {articleId:article,title:label,savedAt:utc,readingMinutes:positive};
const deep = shape({...common,kind:oneOf('deep'),key:readKey,date:day,revision:positive,
  region:v => v === '' || label(v)});
const background = shape({...common,kind:oneOf('background'),key:readKey,category,
  originalEventAt:v => day(v) || utc(v)});
const news = shape({...common,issueId:day,issueDate:day,issueRevision:positive,
  issueStatus:v => v === null || status(v), issuePath:matches(/^\.\/data\/(?:current|issues\/\d{4}-\d\d-\d\d)\.json$/),
  category:v => category(v) || v === 'deep',readingMinutes:v => v === null || positive(v)},
  ['issueStatus','issueRevision','issuePath','readingMinutes']);
function saved(v) {
  if (v?.kind === 'deep') return deep(v) && v.key === v.date + ':' + v.articleId;
  if (v?.kind === 'background') return background(v) && v.key === 'background:' + v.articleId;
  return news(v) && v.issueId === v.issueDate &&
    (!v.issuePath || v.issuePath === './data/current.json' || v.issuePath === './data/issues/' + v.issueDate + '.json');
}

const prefs = shape({theme:oneOf('system','light','dark'),fontSize:oneOf('normal','large','xlarge'),
  showReadingTime:v => typeof v === 'boolean',listDensity:oneOf('comfortable','compact'),
  categoryOrder:categories,hiddenCategories:categories},['listDensity','categoryOrder','hiddenCategories']);
const position = shape({scope:oneOf('current','archive','deep'),issueId:day,
  revision:v => positive(v) || v === 'unknown',status:v => status(v) || v === 'unknown',
  articleId:article,scrollY:v => index(v) && v <= 200000,updatedAt:utc});
const positions = shape({schemaVersion:oneOf(1),entries:v => isObject(v) && Object.keys(v).length <= 24 &&
  Object.entries(v).every(([key,p]) => position(p) && (p.scope !== 'deep' || p.status === 'published') &&
    key === JSON.stringify([p.scope,p.issueId,p.revision,p.status,p.articleId]))});
const want = shape({editionId:book,workId:v => v === '' || book(v),title:label,author:v => v === '' || label(v),
  weekStart:v => v === '' || day(v),revision:v => v === null || positive(v),addedAt:v => v === '' || utc(v)});
const section = shape({type:oneOf('deep'),date:day,id:article,revision:positive,sectionIndex:index});
const method = shape({type:oneOf('book'),date:day,id:book,revision:positive,methodIndex:index});

const rules = [
  ['wm.p2.readArticles.v1','read',list(readKey)],
  ['wm.p2.savedArticles.v1','saved',list(saved)],
  ['wm.p2.prefs.v1','prefs',prefs,() => 1],
  ['wm.v05.readingPosition.v1','position',positions,v => Object.keys(v.entries).length],
  ['wm.v06.wantReadBooks.v1','wantRead',list(want)],
  ['wm.v10.takeaways.v1','takeaways',list(v => section(v) || method(v))]
];
export const EXPORT_KEYS = Object.freeze(rules.map(([key]) => key));

function bytes(s) {
  if (s.length > MAX_EXPORT_BYTES) throw Error('EXPORT_TOO_LARGE');
  const size = encoder.encode(s).byteLength;
  if (size > MAX_EXPORT_BYTES) throw Error('EXPORT_TOO_LARGE');
  return size;
}

export function createLocalExport(storage, options) {
  if (options?.userInitiated !== true) throw Error('EXPORT_USER_ACTION_REQUIRED');
  const data = {}, counts = {}, types = {};
  for (const [key,type,valid,count] of rules) {
    types[key] = type;
    counts[type] = 0;
    let raw, value;
    try { raw = storage.getItem(key); } catch { throw Error('EXPORT_STORAGE_UNAVAILABLE'); }
    if (raw === null) continue;
    if (typeof raw !== 'string') throw Error('EXPORT_INVALID_DATA');
    bytes(raw);
    try { value = JSON.parse(raw); } catch { throw Error('EXPORT_INVALID_DATA'); }
    if (!valid(value)) throw Error('EXPORT_INVALID_DATA');
    data[key] = value;
    counts[type] = count ? count(value) : value.length;
  }
  const json = JSON.stringify({schemaVersion:1,exportedAt:new Date().toISOString(),
    scope:'world-magazine',types,counts,data});
  return {json,byteLength:bytes(json)};
}
