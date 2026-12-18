/**
 * 홈의 "사서가 추천하는 책" — 국립중앙도서관 사서추천도서 Open API 에서 미리 모아 앱에 담는다.
 *
 *   node scripts/collect-librarian-picks.mjs
 *
 * 키(NL_KEY)는 .env 에만 둔다. 앱은 키 없이 여기서 만든 JSON 만 읽는다(앱 번들에 키가 들어가지 않게).
 * 사서추천은 두 달에 한 번, 분야(어문학·인문과학·사회과학·자연과학)마다 2권씩 올라온다.
 * 최근 MONTHS 개월치를 모아 최신순으로 PICKS 권까지 담고, 화면에서 분야별로 나눠 보여 준다.
 * 소개글(recom_contents)은 사서가 쓴 글이라 길게 옮기지 않고 앞부분만 담고, 화면에 출처를 적는다.
 *
 * API: https://nl.go.kr/NL/search/openApi/saseoApi.do  (key, startRowNumApi, endRowNumApi, start_date, end_date, drCode)
 * 결과: src/data/librarian-picks.generated.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, requireEnv } from './lib/env.mjs';

const KEY = requireEnv('NL_KEY', `.env 에  NL_KEY=국립중앙도서관에서발급받은키  를 넣으세요.`);
const MONTHS = 12;
const PICKS = 48; // 두 달에 8권(분야 4 × 2권)씩 올라온다 — 1년치면 분야마다 12권
const SUMMARY = 120; // 소개글 앞부분 글자 수

const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
const end = new Date();
const start = new Date(end.getFullYear(), end.getMonth() - MONTHS, 1);

const url =
  `https://nl.go.kr/NL/search/openApi/saseoApi.do?key=${encodeURIComponent(KEY)}` +
  `&startRowNumApi=1&endRowNumApi=200&start_date=${ymd(start)}&end_date=${ymd(end)}`;

const res = await fetch(url);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const xml = await res.text();
if (/<error|errorMsg|인증키/i.test(xml.slice(0, 500)) && !/<item>/.test(xml)) {
  console.error('API 가 오류를 돌려줬어요:\n' + xml.slice(0, 500));
  process.exit(1);
}

/** <tag>…</tag> 한 개 (CDATA·엔티티 풀기) */
const field = (block, tag) => {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!m) return '';
  // 소개글은 HTML 이 엔티티로 한 번 싸여 온다(&lt;p style=&#034;…). 엔티티를 먼저 풀고 나서 태그를 지운다.
  const entities = (t) =>
    t
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
      .replace(/&amp;/g, '&');
  return entities(entities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).replace(/<[^>]+>/g, ' '))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    // 태그를 지운 자리에 남는 빈칸 — 『 읽지 않는 사람들 』, "할까 ?" 를 붙여 쓴다
    .replace(/([『「《〈(“‘])\s+/g, '$1')
    .replace(/\s+([』」》〉)”’.,?!])/g, '$1')
    .trim();
};
const cut = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s\S*$/, '') + '…' : s);

const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, b]) => ({
  // 실제 응답의 태그 이름 (2026-12-18 확인): recomtitle, recomauthor("지은이: 이유리"), recomcontens(철자 그대로) …
  title: field(b, 'recomtitle'),
  // "나오미 배런 지음 ;전병근 옮김" · "지은이: 이유리" → 지은이 이름만
  author: field(b, 'recomauthor').split(';')[0].replace(/^\s*(지은이|저자|글|지음)\s*[:：]\s*/, '').replace(/\s*(지음|저|글|지은이|소설|엮음|편저)\s*$/, '').trim(),
  publisher: field(b, 'recompublisher'),
  isbn: field(b, 'recomisbn').replace(/[^0-9X]/gi, '') || undefined,
  coverImageUrl: field(b, 'recomfilepath').replace(/^http:/, 'https:') || undefined,
  category: field(b, 'drCodeName'),
  summary: cut(field(b, 'recomcontens'), SUMMARY),
  year: field(b, 'recomYear'),
  month: field(b, 'recomMonth'),
  // 20자리라 숫자로 바꾸면 뒷자리가 뭉개진다 — 글자 그대로 견준다
  no: field(b, 'recomNo'),
}));

const picks = items
  .filter((b) => b.title && b.category)
  .sort((a, b) => `${b.year}${b.month.padStart(2, '0')}`.localeCompare(`${a.year}${a.month.padStart(2, '0')}`) || b.no.localeCompare(a.no))
  .slice(0, PICKS)
  .map(({ no, ...rest }) => rest);

fs.writeFileSync(
  path.join(ROOT, 'src/data/librarian-picks.generated.json'),
  JSON.stringify(
    {
      _readme: [
        '국립중앙도서관 사서추천도서 Open API 에서 모은 책입니다. 직접 고치지 마세요.',
        '생성: node scripts/collect-librarian-picks.mjs (키 NL_KEY 는 .env)',
      ],
      _source: '국립중앙도서관 사서추천도서',
      _generatedAt: new Date().toISOString(),
      picks,
    },
    null,
    2
  ) + '\n'
);
console.log(`받은 책 ${items.length}권 → 최신 ${picks.length}권 저장`);
for (const p of picks) console.log(`  ${p.year}.${p.month} [${p.category}] ${p.title} / ${p.author} ${p.isbn ? '' : '(ISBN 없음)'} ${p.coverImageUrl ? '' : '(표지 없음)'}`);
