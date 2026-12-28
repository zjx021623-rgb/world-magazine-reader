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
