// Pure consumer for integrity-checked issue and P11 day inputs. No storage or requests.
const beijing=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
function calendar(value) {
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\d$/.test(value) ||
     !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value)
    throw Error('Invalid reading date');
  return value;
}
function publication(value,now) {
  if(typeof value==='string' && value.length===10) return calendar(value);
  const ms=Date.parse(value);
  if(typeof value!=='string' || !Number.isFinite(ms) || ms>now ||
     new Date(ms).toISOString()!==value.replace(/Z$/,'.000Z')) throw Error('Invalid publication');
  return beijing(ms);
}

// Called by the schema validator too. Never resolve a claim across articles.
export function resolveReading(issue) {
  function cite(articleId,claimId,kinds) {
    const article=issue.articles.find(a=>a.id===articleId);
    const claim=article?.claims.find(c=>c.id===claimId);
    if(article?.verificationStatus!=='verified' || claim?.verification!=='verified' ||
       !kinds.includes(claim.kind) || !claim.sourceIds.length || !claim.text.trim())
      throw Error('Invalid reading claim');
    const sources=claim.sourceIds.map(id=>{
      const source=article.sources.find(s=>s.id===id);
      if(source?.sourceStatus!=='checked' || source.type==='synthetic' ||
         !/^https:\/\//.test(source.canonicalUrl)) throw Error('Invalid reading source');
      return source;
    });
    return {articleId,claimId,kind:claim.kind,text:claim.text,sources};
  }
  let cognition=null;
  if(issue.cognition) {
    const {articleId,claimId,question}=issue.cognition;
    if(!question.trim() || question.length>120 || /[<>\p{Cc}\p{Cf}]/u.test(question) ||
       !/[?？]$/.test(question)) throw Error('Invalid cognition question');
    cognition={question,answer:cite(articleId,claimId,['fact','analysis'])};
  }
  const seen=new Set();
  const observations=(issue.observations??[]).map(({articleId,factId,watchId})=>{
    if(seen.has(articleId) || issue.articles.find(a=>a.id===articleId)?.category==='deep')
      throw Error('Invalid observation article');
    seen.add(articleId);
    return {articleId,fact:cite(articleId,factId,['fact']),watch:cite(articleId,watchId,['uncertain'])};
  });
  return {cognition,observations};
}

export function readingState(issue,bookDay,now=Date.now()) {
  const today=beijing(now);
  function state(getDate) {
    try {
      const date=getDate();
      if(date==null) return {status:'not-updated',date:null};
      if(calendar(date)>today) throw Error('Future reading date');
      return {status:date===today?'today':'history',date};
    } catch { return {status:'failed',date:null}; }
  }
  const news=state(()=>{
    if(issue==null) return null;
    if(issue.status!=='published' || !Array.isArray(issue.articles) || !issue.articles.length ||
       issue.publishedAt?.length!==20 || issue.id!==issue.date || publication(issue.publishedAt,now)!==issue.date)
      throw Error('Invalid issue');
    return issue.date;
  });
  const deep=state(()=>{
    if(news.status==='failed') throw Error('Issue unavailable');
    const article=issue?.articles.find(a=>a.category==='deep');
    if(!article) return null;
    if(article.verificationStatus!=='verified') throw Error('Invalid deep article');
    return publication(article.publishedAt,now);
  });
  const books=state(()=>{
    if(bookDay==null) return null;
    if(bookDay.schemaVersion!==2 || !Array.isArray(bookDay.books) || bookDay.books.length>3 ||
       !Number.isSafeInteger(bookDay.revision) || bookDay.revision<1 ||
       bookDay.releasedAt?.length!==20)
      throw Error('Invalid book day');
    const released=publication(bookDay.releasedAt,now);
    if(released<calendar(bookDay.date) || (bookDay.revision===1 && released!==bookDay.date))
      throw Error('Invalid book release');
    return bookDay.date;
  });
  if(books.date) books.count=bookDay.books.length;
  let cognition=null, observations=[];
  if(news.date) {
    try {
      const reading=resolveReading(issue);
      if(news.status==='today') cognition=reading.cognition;
      observations=reading.observations;
    } catch { /* Invalid optional references must not hide the underlying issue. */ }
  }
  return {news,deep,books,cognition,observations};
}

// Independent of issue/book availability. Day labels always refer to first release.
function requireDeep(value) {
  if(!value) throw Error('Invalid deep release');
}
export function deepTime(value,now) {
  requireDeep(typeof value==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value));
  return publication(value,now);
}
export function articleLink(raw,synthetic) {
  const u=new URL(raw);
  const host=u.hostname;
  const labels=host.split('.');
  const tld=labels.at(-1);
  if(!(/^https:\/\/[^/@?#]/.test(raw) && !u.username && !u.password && !u.port &&
    host.length<=253 && labels.length>=2 &&
    labels.every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)) &&
    /^[a-z]{2,}$/.test(tld) &&
    !['local','localhost','test','example'].includes(tld) &&
    !/(^|\.)example\.(com|net|org)$/.test(host) &&
    (tld==='invalid')===synthetic)) throw Error('unsafe URL');
  u.hash='';
  return u.href;
}
const deepId=v=>typeof v==='string' && /^[a-z][a-z0-9-]{0,63}$/.test(v);
const digestHex=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const nonempty=v=>Array.isArray(v) && v.length>0;
const filled=v=>typeof v==='string' && /\S/.test(v);
function deepFields(value,names) {
  const keys=names.split(' ');
  requireDeep(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k)));
}
function deepDate(value) {
  if(typeof value==='string' && value.length===10) calendar(value);
  else deepTime(value,Infinity);
}

// Browser checks the public subset of the article contract without Node or schema I/O.
function checkDeepArticle(a,reviewedAt) {
  deepFields(a,'id category title summary eventAt publishedAt region significance sections claims sources media readingMinutes verificationStatus');
  deepFields(a.media,'kind');
  deepDate(a.eventAt);
  requireDeep(deepId(a.id) && a.category==='deep' && a.verificationStatus==='verified' &&
    a.media.kind==='none' && [a.title,a.summary,a.region,a.significance].every(filled) &&
    Number.isSafeInteger(a.readingMinutes) && a.readingMinutes>0 &&
    nonempty(a.sections) && nonempty(a.sources) && nonempty(a.claims));
  for(const part of a.sections) {
    deepFields(part,'heading text');
    requireDeep(filled(part.heading) && filled(part.text));
  }
  const sources=new Set(), urls=new Set(), claims=new Set();
  for(const s of a.sources) {
    deepFields(s,'id canonicalUrl publisher title publishedAt retrievedAt type evidenceExcerpt sourceStatus');
    requireDeep(deepId(s.id) && !sources.has(s.id) && s.sourceStatus==='checked' &&
      ['primary','secondary'].includes(s.type) && [s.publisher,s.title,s.evidenceExcerpt].every(filled) &&
      typeof s.canonicalUrl==='string' && /^https:\/\/[^\s\\]+$/.test(s.canonicalUrl));
    const url=articleLink(s.canonicalUrl,false);
    deepTime(s.retrievedAt,Date.parse(reviewedAt));
    deepDate(s.publishedAt);
    requireDeep(!urls.has(url) && s.publishedAt<=s.retrievedAt);
    urls.add(url);
    sources.add(s.id);
  }
  for(const c of a.claims) {
    deepFields(c,'id text sourceIds kind verification');
    requireDeep(deepId(c.id) && !claims.has(c.id) && filled(c.text) &&
      ['fact','analysis','uncertain'].includes(c.kind) && c.verification==='verified' &&
      nonempty(c.sourceIds) && new Set(c.sourceIds).size===c.sourceIds.length &&
      c.sourceIds.every(id=>sources.has(id)));
    claims.add(c.id);
  }
}
export function checkDeepDay(day,now) {
  deepFields(day,'schemaVersion date revision reviewedAt releasedAt article');
  const {date,article:a,revision,reviewedAt,releasedAt}=day;
  const release=deepTime(releasedAt,now);
  deepTime(reviewedAt,now);
  requireDeep(day.schemaVersion===1 && Number.isSafeInteger(revision) && revision>=1 &&
    reviewedAt<=releasedAt && (revision===1 ? release===date : release>=date) &&
    deepTime(a.publishedAt,now)===calendar(date) && a.publishedAt<=releasedAt);
  checkDeepArticle(a,reviewedAt);
}
export async function loadDeep({date,fetcher=globalThis.fetch,now=Date.now()}={}) {
  let days=[];
  try {
    const today=beijing(now);
    const requested=calendar(date??today);
    requireDeep(requested<=today);
    const res=await fetcher('./data/deep-v1/index.json');
    if(res.status===404) return {status:'not-updated',days,day:null};
    requireDeep(res.ok);
    const index=await res.json();
    const ids=new Set();
    deepFields(index,'schemaVersion entries chain days');
    requireDeep(index.schemaVersion===1 && nonempty(index.days) && digestHex(index.chain) &&
      Number.isSafeInteger(index.entries) && index.entries>0);
    let entries=0;
    let last;
    for(const row of index.days) {
      deepFields(row,'date revision articleId publishedAt releasedAt path sha256');
      const release=deepTime(row.releasedAt,now);
      requireDeep(deepTime(row.publishedAt,now)===row.date && row.publishedAt<=row.releasedAt &&
        (row.revision===1 ? release===row.date : release>=row.date) &&
        calendar(row.date)<=today && (!last || row.date<last) &&
        row.path==='./data/deep-v1/'+row.date+'.json' && digestHex(row.sha256) &&
        deepId(row.articleId) && !ids.has(row.articleId) &&
        Number.isSafeInteger(row.revision) && row.revision>0);
      entries+=row.revision;
      ids.add(row.articleId);
      last=row.date;
    }
    // Each date starts at revision 1 and advances once per ledger entry.
    requireDeep(entries===index.entries);
    days=index.days;
    const row=days.find(d=>d.date===requested);
    if(!row) return {status:'not-updated',days,day:null};
    const response=await fetcher(row.path);
    requireDeep(response.ok);
    const bytes=await response.arrayBuffer();
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    requireDeep(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===row.sha256);
    const day=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
    checkDeepDay(day,now);
    requireDeep(day.date===requested && day.revision===row.revision && day.article.id===row.articleId &&
      day.article.publishedAt===row.publishedAt && day.releasedAt===row.releasedAt);
    return {status:requested===today?'today':'history',days,day};
  } catch { return {status:'failed',days,day:null}; }
}

// WM100-06. Inputs are already validated, readable records. No clock, fetch,
// preference or storage access: callers supply the actual Beijing day.
export const regularColumns=Object.freeze(['world','tech','business','design','science','games']);
export function originalDateLabel({eventAt:value,originalDatePrecision:precision}) {
  if(typeof value!=='string' || !/^(?!0000)\d{4}(-(?:0[1-9]|1[0-2])(-\d\d)?)?$/.test(value) ||
    ({4:'year',7:'month',10:'day'})[value.length]!==precision) throw Error('Invalid original date');
  if(precision==='day') calendar(value);
  const [year,month,day]=value.split('-');
  return '原研究'+year+'年'+(month?Number(month)+'月':'')+(day?Number(day)+'日':'');
}

export function contentView(article,issueDate,today) {
  if(!regularColumns.includes(article.category) || calendar(issueDate)>calendar(today))
    throw Error('Invalid regular article');
  const originalKind=Object.hasOwn(article,'contentKind')?article.contentKind:'news';
  const knowledge=originalKind==='curated-knowledge';
  if(!knowledge && (originalKind!=='news' || Object.hasOwn(article,'originalDatePrecision')))
    throw Error('Invalid content kind');
  const kind=issueDate===today?originalKind:'archive';
  return {kind,originalKind,date:issueDate,originalLabel:knowledge?originalDateLabel(article):null,
    label:kind==='archive'?'往期·'+issueDate:knowledge?'本期新选·知识':'今日新闻'};
}

export function coverageView({issue,today,history=[],background=[]}) {
  calendar(today);
  const counts=()=>Object.fromEntries(regularColumns.map(k=>[k,0]));
  const newsCoverage=counts(),newContentCoverage=counts(),availableCoverage=counts();
  const seen=new Set();
  for(const item of [issue,...history]) {
    if(!item || calendar(item.date)>today || seen.has(item.date)) continue;
    seen.add(item.date);
    for(const a of item.articles) {
      if(a.category==='deep') continue;
      const view=contentView(a,item.date,today);
      availableCoverage[a.category]++;
      if(item===issue && view.kind!=='archive') {
        newContentCoverage[a.category]++;
        if(view.kind==='news') newsCoverage[a.category]++;
      }
    }
  }
  for(const {article} of background) {
    if(regularColumns.includes(article.category)) availableCoverage[article.category]++;
  }
  return {newsCoverage,newContentCoverage,availableCoverage};
}
