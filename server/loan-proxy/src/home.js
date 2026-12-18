/**
 * 홈 책장 자료 — 앱을 새로 내지 않아도 달이 바뀌면 따라 바뀌게, 서버가 정해진 때에 모아 둔다.
 *
 *   GET /home → { region, ages, keywords, picks }   (없는 것은 null — 앱은 그 줄만 앱에 담긴 자료를 쓴다)
 *
 *   region    지역별 많이 빌린 책 (정보나루 loanItemSrch, 최근 3개월)
 *   ages      나이대별 많이 빌린 책 (같은 API, 전국)
 *   keywords  이달의 키워드 (정보나루 monthlyKeywords, 지난달) + 낱말이 제목에 든 많이 빌린 책 + 낱말의 영·일·중 번역(tr)
 *   picks     국립중앙도서관 사서추천도서 (최근 12개월)
 *
 * 앱이 물을 때는 KV 에서 읽기만 한다. 모으는 것은 예약 실행(wrangler.toml 의 crons)이 한다.
 * Worker 는 한 번 실행에 쓸 수 있는 요청 수와 계산 시간이 적어서, 여덟 조각으로 나눠 6시간마다 한 조각씩
 * 돌아가며 모은다 (이틀에 한 바퀴). 못 받은 것은 지난 자료를 그대로 둔다 — 반쯤 빈 책장이 되지 않게.
 *
 * 다듬는 규칙은 PC 에서 돌리던 수집 스크립트(scripts/collect-*.mjs)와 같은 것을 쓴다.
 */
import { titleForms, disambiguate, cleanAuthor } from '../../../scripts/lib/books.mjs';

const DAYS = 90;
const PER_LIST = 10;
const KEYWORDS = 8;
const PER_KEYWORD = 8;
const KEYWORD_TRIES = 20;
const PICK_MONTHS = 12;
const PICKS = 48;
const SUMMARY = 120;

/** 가이드북 지역 → 정보나루 지역 코드 */
const REGIONS = {
  서울: '11', 경기: '31', 인천: '23', 강원: '32', 충청: '33;34', 대전: '25', 세종: '29',
  전라: '35;36', 광주: '24', 경상: '37;38', 대구: '22', 울산: '26', 부산: '21', 제주: '39',
};
/** 화면의 나이대 → 정보나루 age 코드 */
const AGES = { kids: '0;6', children: '8', teens: '14', '20s': '20', '30s': '30', '40s': '40', '50s': '50', '60s': '60' };
const GENDERS = { all: '', female: '1', male: '0' };

export const JOBS = ['region1', 'region2', 'ages1', 'ages2', 'ages3', 'ages4', 'keywords', 'picks'];
/** 예약 실행 간격 — wrangler.toml 의 crons 와 맞춘다 (6시간마다 → 이틀에 한 바퀴) */
const EVERY_MS = 6 * 3600 * 1000;
const KV_KEY = { region: 'home:region', ages: 'home:ages', keywords: 'home:keywords', picks: 'home:picks' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 한국 날짜 (서버 시계는 UTC) */
const kst = (d = new Date()) => new Date(d.getTime() + 9 * 3600 * 1000);
const ymd = (d) => d.toISOString().slice(0, 10);

/** 정보나루 책 목록 → 앱 책 (판본·시리즈 겹침 없애고 위에서 n권) */
function toBooks(docs, n) {
  const rows = docs
    .map((d) => d.doc)
    .filter((b) => b?.bookname)
    .map((b) => {
      const { short, full } = titleForms(b.bookname);
      return {
        short,
        full,
        vol: String(b.vol ?? '').trim(),
        author: cleanAuthor(b.authors),
        isbn: b.isbn13 || undefined,
        coverImageUrl: b.bookImageURL ? b.bookImageURL.replace(/^http:/, 'https:') : undefined,
      };
    })
    .filter((b) => b.short)
    .filter((b, i, all) => all.findIndex((x) => x.short === b.short) === i);
  return disambiguate(rows)
    .slice(0, n)
    .map((b) => {
      const out = { title: b.title, author: b.author, isbn: b.isbn, coverImageUrl: b.coverImageUrl };
      for (const k of Object.keys(out)) if (!out[k]) delete out[k];
      return out;
    });
}

async function askOnce(d4l, env, api, params) {
  const res = await d4l(env, api, params);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body?.response?.error) throw new Error(body.response.error);
  return body.response ?? {};
}
/** 정보나루 순위 조회는 느리고(10초쯤) 가끔 끊긴다 — 한 번은 다시 묻는다 */
async function ask(d4l, env, api, params) {
  try {
    return await askOnce(d4l, env, api, params);
  } catch {
    await sleep(1500);
    return askOnce(d4l, env, api, params);
  }
}

async function collectRegion(d4l, env, names) {
  const now = kst();
  const range = { startDt: ymd(new Date(now.getTime() - DAYS * 86400000)), endDt: ymd(now) };
  const regions = {};
  for (const name of names) {
    try {
      const r = await ask(d4l, env, 'loanItemSrch', { region: REGIONS[name], ...range, pageSize: '50' });
      const books = toBooks(r.docs ?? [], PER_LIST);
      if (books.length) regions[name] = { books };
    } catch {
      // 이 지역은 지난 자료를 둔다
    }
    await sleep(200);
  }
  return regions;
}

async function collectAges(d4l, env, ageKeys) {
  const now = kst();
  const range = { startDt: ymd(new Date(now.getTime() - DAYS * 86400000)), endDt: ymd(now) };
  const ages = {};
  for (const age of ageKeys) {
    for (const [gender, g] of Object.entries(GENDERS)) {
      try {
        const r = await ask(d4l, env, 'loanItemSrch', { age: AGES[age], ...(g ? { gender: g } : {}), ...range, pageSize: '60' });
        const books = toBooks(r.docs ?? [], PER_LIST);
        if (books.length) (ages[age] ??= {})[gender] = books;
      } catch {
        // 지난 자료를 둔다
      }
      await sleep(200);
    }
  }
  return ages;
}

async function collectKeywords(d4l, env) {
  const now = kst();
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const month = `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, '0')}`;
  const r = await ask(d4l, env, 'monthlyKeywords', { month });
  const words = (r.keywords ?? []).map((k) => k.keyword?.word).filter(Boolean).slice(0, KEYWORD_TRIES);
  const squash = (t) => t.replace(/\s+/g, '');
  const items = [];
  for (const word of words) {
    if (items.length >= KEYWORDS) break;
    await sleep(200);
    try {
      const s = await ask(d4l, env, 'srchBooks', { title: word, sort: 'loan', order: 'desc', pageSize: '30' });
      // 부제에만 낱말이 있는 책은 화면 제목에 낱말이 안 보여서 뺀다
      const books = toBooks(s.docs ?? [], 30).filter((b) => squash(b.title).includes(squash(word))).slice(0, PER_KEYWORD);
      if (books.length) items.push({ word, books });
    } catch {
      // 이 낱말은 건너뛴다
    }
  }
  return { month, items };
}

/**
 * 새 키워드를 영어·일본어·중국어로 옮긴다 (Cloudflare Workers AI — wrangler.toml 의 [ai]).
 * 앱에 손으로 옮겨 둔 말(src/i18n/library-text/keywords.json)이 있으면 앱은 그것을 먼저 쓴다. 이것은 그 사이를 메우는 기계 번역이다.
 * 낱말만으로는 뜻이 갈려서(가호 = 加護? 家號?) 그 낱말이 든 책 제목 하나를 함께 보여 준다.
 * 못 옮긴 낱말은 tr 없이 둔다 — 앱은 한국어 낱말을 그대로 보여 준다.
 */
const TR_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export async function translateKeywords(env, items) {
  if (!env.AI || !items.length) return {};
  const prompt =
    'These are Korean keywords that library users searched for. Translate each keyword into English (en), Japanese (ja) and Simplified Chinese (zh).\n' +
    'Rules:\n' +
    '- Translate only the keyword itself. Do not add words that are not in it.\n' +
    '- The example book title shows the sense in which the keyword is used; do not translate the book title.\n' +
    '- Write Korean personal names in the target script (Latin letters, katakana, Chinese characters). Never leave Korean letters in a translation.\n' +
    '- Reply with JSON only: {"items":[{"ko":"...","en":"...","ja":"...","zh":"..."}]}\n\n' +
    items.map((k) => `- keyword: ${k.word} (appears in the book title: ${k.books[0]?.title ?? k.word})`).join('\n');
  const res = await env.AI.run(TR_MODEL, { messages: [{ role: 'user', content: prompt }], max_tokens: 1200, temperature: 0 });
  let body = res?.response;
  if (typeof body === 'string') body = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
  const out = {};
  for (const row of Array.isArray(body?.items) ? body.items : []) {
    if (!items.some((k) => k.word === row?.ko)) continue;
    const tr = {};
    for (const lang of ['en', 'ja', 'zh']) {
      const v = typeof row[lang] === 'string' ? row[lang].trim() : '';
      // 한글이 남았거나 너무 긴 것은 버린다
      if (v && v.length <= 80 && !/[\u3131-\u318e\uac00-\ud7a3]/.test(v)) tr[lang] = v;
    }
    if (Object.keys(tr).length) out[row.ko] = tr;
  }
  return out;
}

/** 사서추천 XML 의 <tag>…</tag> 한 개 — 엔티티로 한 번 싸인 HTML 을 풀고 태그를 지운다 */
function pickField(block, tag) {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!m) return '';
  const entities = (t) =>
    t
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
      .replace(/&amp;/g, '&');
  return entities(entities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).replace(/<[^>]+>/g, ' '))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/([『「《〈(“‘])\s+/g, '$1')
    .replace(/\s+([』」》〉)”’.,?!])/g, '$1')
    .trim();
}

async function collectPicks(env) {
  if (!env.NL_KEY) return [];
  const now = kst();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - PICK_MONTHS, 1));
  const day = (d) => ymd(d).replace(/-/g, '');
  const res = await fetch(
    `https://nl.go.kr/NL/search/openApi/saseoApi.do?key=${encodeURIComponent(env.NL_KEY)}` +
      `&startRowNumApi=1&endRowNumApi=200&start_date=${day(start)}&end_date=${day(now)}`
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const cut = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + '…' : s);
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
    .map(([, b]) => ({
      title: pickField(b, 'recomtitle'),
      author: pickField(b, 'recomauthor').split(';')[0].replace(/^\s*(지은이|저자|글|지음)\s*[:：]\s*/, '').replace(/\s*(지음|저|글|지은이|소설|엮음|편저)\s*$/, '').trim(),
      publisher: pickField(b, 'recompublisher'),
      isbn: pickField(b, 'recomisbn').replace(/[^0-9X]/gi, '') || undefined,
      coverImageUrl: pickField(b, 'recomfilepath').replace(/^http:/, 'https:') || undefined,
      category: pickField(b, 'drCodeName'),
      summary: cut(pickField(b, 'recomcontens'), SUMMARY),
      year: pickField(b, 'recomYear'),
      month: pickField(b, 'recomMonth'),
      no: pickField(b, 'recomNo'),
    }))
    .filter((b) => b.title && b.category)
    .sort((a, b) => `${b.year}${b.month.padStart(2, '0')}`.localeCompare(`${a.year}${a.month.padStart(2, '0')}`) || b.no.localeCompare(a.no))
    .slice(0, PICKS)
    .map(({ no, ...rest }) => rest);
}

/** 한 가지를 모아 KV 에 적는다. 돌려주는 값은 기록용 요약 (책 내용이 아니라 개수) */
export async function runHomeJob(job, env, d4l) {
  const kv = env.LOAN_KV;
  if (!kv) return { job, skipped: 'KV 없음' };
  const at = new Date().toISOString();
  const read = async (key) => (await kv.get(key, 'json').catch(() => null)) ?? {};

  if (job === 'region1' || job === 'region2') {
    const names = Object.keys(REGIONS);
    const got = await collectRegion(d4l, env, job === 'region1' ? names.slice(0, 7) : names.slice(7));
    if (!Object.keys(got).length) return { job, kept: '지난 자료' };
    const prev = await read(KV_KEY.region);
    await kv.put(KV_KEY.region, JSON.stringify({ at, regions: { ...(prev.regions ?? {}), ...got } }));
    return { job, regions: Object.keys(got).length };
  }
  if (/^ages[1-4]$/.test(job)) {
    const i = (Number(job.slice(4)) - 1) * 2;
    const got = await collectAges(d4l, env, Object.keys(AGES).slice(i, i + 2));
    if (!Object.keys(got).length) return { job, kept: '지난 자료' };
    const prev = await read(KV_KEY.ages);
    const ages = { ...(prev.ages ?? {}) };
    for (const [age, byGender] of Object.entries(got)) ages[age] = { ...(ages[age] ?? {}), ...byGender };
    await kv.put(KV_KEY.ages, JSON.stringify({ at, ages }));
    return { job, ages: Object.keys(got).length };
  }
  if (job === 'keywords') {
    const got = await collectKeywords(d4l, env);
    // 지난번에 옮겨 둔 말은 다시 쓰고, 처음 보는 낱말만 옮긴다
    const prevTr = Object.fromEntries(((await read(KV_KEY.keywords)).items ?? []).filter((k) => k.tr).map((k) => [k.word, k.tr]));
    const fresh = got.items.filter((k) => !prevTr[k.word]);
    const newTr = await translateKeywords(env, fresh).catch(() => ({}));
    for (const k of got.items) {
      const tr = prevTr[k.word] ?? newTr[k.word];
      if (tr) k.tr = tr;
    }
    // 달이 막 바뀌면 정보나루에 지난달 키워드가 아직 없을 수 있다 — 그때는 지난 자료를 둔다
    if (!got.items.length) return { job, kept: '지난 자료', month: got.month };
    await kv.put(KV_KEY.keywords, JSON.stringify({ at, ...got }));
    return { job, month: got.month, keywords: got.items.length, translated: got.items.filter((k) => k.tr).length };
  }
  if (job === 'picks') {
    const got = await collectPicks(env);
    if (!got.length) return { job, kept: '지난 자료' };
    await kv.put(KV_KEY.picks, JSON.stringify({ at, picks: got }));
    return { job, picks: got.length };
  }
  return { job, skipped: '모르는 일' };
}

/** 예약 실행 — 한 번에 한 가지씩 */
export async function scheduledHome(env, d4l, when = Date.now()) {
  const job = JOBS[Math.floor(when / EVERY_MS) % JOBS.length];
  try {
    console.log(JSON.stringify(await runHomeJob(job, env, d4l)));
  } catch (e) {
    console.log(JSON.stringify({ job, error: String(e?.message ?? e) }));
  }
}

/** GET /home */
export async function home(env, json) {
  const kv = env.LOAN_KV;
  const read = async (key) => (kv ? await kv.get(key, 'json').catch(() => null) : null);
  const [region, ages, keywords, picks] = await Promise.all([
    read(KV_KEY.region), read(KV_KEY.ages), read(KV_KEY.keywords), read(KV_KEY.picks),
  ]);
  // 이틀에 한 번 바뀌는 자료라 한 시간은 그대로 써도 된다
  return json({ region, ages, keywords, picks }, 200, { 'Cache-Control': 'public, max-age=3600' });
}
