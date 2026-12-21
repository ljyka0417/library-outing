import { regionName, type Lang } from '@/i18n';
import { libText } from '@/i18n/libraryText';
import { readableName } from './romanize';
import type { Library } from '@/types';

/**
 * 도서관을 글자로 찾을 때 쓰는 견주기 — 통합 검색 · 내 주변 검색 · 코스의 도서관 고르기가 같이 쓴다.
 *
 * 예전에는 한글 이름만 견줬다. 그래서 영어 화면 카드에 보이는 표기("Dongjak Yeongeo Maru Library")를
 * 그대로 쳐도, "English" 를 쳐도 「동작영어마루도서관」이 안 나왔다 (2026-12-18 고침).
 *
 *   1 이름이 그 말로 시작          "서울" → 서울도서관 · "seoul" → Seoul Library
 *   2 이름에 그 말이 들어 있음      "영어마루" · "yeongeo"
 *   3 이름 속 낱말을 다른 말로 침   "english" → 이름에 「영어」가 든 도서관
 *
 * 로마자 표기는 화면에 보이는 것(readableName)과 같은 것을 쓴다 — 보이는 대로 치면 찾힌다.
 * 3의 낱말 표는 **검색에만** 쓴다. 화면에 보이는 이름이 아니므로 없는 영문 이름을 지어내는 것이 아니다.
 */

/** 견줄 때는 대소문자·띄어쓰기·가운뎃점·붙임표를 무시한다 ("dongjak-gu" = "Dongjakgu", "2.28" = "2·28") */
export const squash = (s: string) => s.toLowerCase().replace(/[\s\-‐·・.,'’]/g, '');

/** 이름에 이 낱말(한글)이 들어 있으면 오른쪽 말로도 찾힌다. 뜻이 분명한 보통 낱말만 둔다 */
const NAME_WORDS_RAW: [string, string[]][] = [
  ['영어', ['english', '英語', '英语']],
  ['어린이', ['children', 'childrens', 'child', 'kids', 'こども', '子ども', '子供', '児童', '儿童', '少儿']],
  ['청소년', ['youth', 'teen', 'teens', 'teenagers', '青少年']],
  ['미술', ['art', 'arts', '美術', '美术']],
  ['음악', ['music', '音楽', '音乐']],
  ['과학', ['science', '科学']],
  ['문학', ['literature', '文学']],
  ['철학', ['philosophy', '哲学']],
  ['만화', ['comics', 'comic', 'manga', 'cartoon', '漫画', 'マンガ']],
  ['미디어', ['media', 'メディア', '媒体']],
  ['식물', ['plant', 'plants', 'botanical', '植物']],
  ['점자', ['braille', '点字', '盲文']],
  ['한옥', ['hanok', '韓屋', '韩屋']],
  ['헌책', ['used', 'secondhand', 'books', '古本', '旧书']],
  ['숲', ['forest', '森', '森林']],
  ['호수', ['lake', '湖']],
  ['바다', ['sea', 'beach', 'seaside', '海']],
  ['국제', ['international', '国際', '国际']],
  ['국립', ['national', '国立']],
  ['국회', ['assembly', 'parliament', '国会']],
  ['법원', ['court', '裁判所', '法院']],
  ['시립', ['city', 'municipal', '市立']],
  ['중앙', ['central', '中央']],
  ['작은도서관', ['small', '小さな', '小']],
  ['기적의도서관', ['miracle']],
  // 2026-12-19 — 127곳 이름을 전부 훑어, 뜻이 분명한데 표에 없던 낱말을 더했다
  ['그림책', ['picture', 'picturebook', 'books', '絵本', '绘本']],
  ['인문학', ['humanities', '人文']],
  ['식문화', ['food', 'culture', '食文化', '饮食文化', '文化']],
  ['문화', ['culture', 'cultural', '文化']],
  ['가족', ['family', '家族', '家庭']],
  ['기념', ['memorial', '記念', '纪念']],
  ['민주', ['democracy', 'democratic', '民主']],
  ['마을', ['village', '村']],
  ['정보', ['information', '情報', '信息']],
  ['생태', ['ecology', 'ecological', '生態', '生态']],
  ['바닷가', ['beach', 'seaside', 'sea', '海辺', '海边', '海']],
  ['하늘', ['sky', '空', '天空']],
  ['별빛', ['starlight', 'star', '星明かり', '星光', '星']],
  ['별똥별', ['shooting', 'star', 'meteor', '流れ星', '流星']],
  ['철새', ['birds', 'migratory', '渡り鳥', '候鸟']],
  ['이야기', ['story', 'stories', '物語', '故事']],
  ['소리', ['sound', '音', '声音']],
  ['군립', ['county', '郡立']],
  ['꿈', ['dream', '夢', '梦']],
];
// 긴 낱말부터 견준다 — 「인문학」 속의 「문학」, 「식문화」 속의 「문화」를 따로 세지 않게
const NAME_WORDS = NAME_WORDS_RAW.map(([ko, words]): [string, string[]] => [ko, words.map(squash)]).sort(
  (a, b) => b[0].length - a[0].length,
);

/** 이름 속 낱말을 다른 말로 옮긴 것. 한 번 센 낱말 자리는 지워서, 그 안의 짧은 낱말이 또 걸리지 않게 한다 */
function wordsOf(name: string): string[] {
  let rest = name;
  const out: string[] = [];
  for (const [ko, words] of NAME_WORDS) {
    if (!rest.includes(ko)) continue;
    out.push(...words);
    rest = rest.split(ko).join(' ');
  }
  // "english libraries" 처럼 여럿을 가리키는 말로 쳐도 (이름 표기에는 Library 만 있다)
  out.push('libraries');
  return out;
}

interface Hay {
  /** 한글 이름 · 로마자 표기 · 지금 화면 말로 보이는 표기 */
  names: string[];
  /** 이름 속 낱말을 다른 말로 옮긴 것 */
  words: string[];
}

// 도서관 127곳 × 말 4가지 — 한 번 만든 것은 다시 만들지 않는다 (글자를 칠 때마다 로마자로 옮기지 않게)
const cache = new Map<string, Hay>();

function hayOf(name: string, lang: Lang): Hay {
  const key = `${lang}|${name}`;
  let hay = cache.get(key);
  if (!hay) {
    const shown = lang === 'ko' || lang === 'en' ? [] : [readableName(name, lang)];
    const names = [name, readableName(name, 'en'), ...shown].map(squash).filter(Boolean);
    const words = wordsOf(name);
    hay = { names: [...new Set(names)], words };
    cache.set(key, hay);
  }
  return hay;
}

/** 이름으로 얼마나 가깝게 맞는지 — 1 · 2 · 3 (위 설명), 안 맞으면 0 */
export function nameRank(name: string, query: string, lang: Lang): 0 | 1 | 2 | 3 {
  const q = squash(query);
  if (!q) return 0;
  const { names, words } = hayOf(name, lang);
  if (names.some((n) => n.startsWith(q))) return 1;
  if (names.some((n) => n.includes(q))) return 2;
  // 낱말마다 따로 — "english library", "kids 영어" 처럼 섞어 쳐도. 모든 낱말이 이름이나 낱말 표에 있어야 한다
  const tokens = query.trim().split(/\s+/).map(squash).filter(Boolean);
  const all = tokens.length > 0 && tokens.every((t) => words.some((w) => w.startsWith(t)) || names.some((n) => n.includes(t)));
  return all ? 3 : 0;
}

/** 지역(시도 · 시군구)으로 맞는지 — 한글, 지금 화면 말, 영어, 로마자 표기 */
export function regionMatch(lib: Library, query: string, lang: Lang): 'sido' | 'sigungu' | null {
  const q = squash(query);
  if (!q) return null;
  const langs: Lang[] = lang === 'en' ? ['en'] : [lang, 'en'];
  const has = (xs: (string | undefined)[]) => xs.some((x) => !!x && squash(x).includes(q));
  const { sido, sigungu } = lib.region;
  if (has([sido, ...langs.map((l) => regionName(l, sido))])) return 'sido';
  if (sigungu && has([sigungu, ...langs.map((l) => libText(sigungu, l)), readableName(sigungu, 'en')])) return 'sigungu';
  return null;
}

/** 이름이나 지역으로 찾히는지 (내 주변 검색 · 코스의 도서관 고르기) */
export function matchesLibrary(lib: Library, query: string, lang: Lang): boolean {
  return nameRank(lib.name, query, lang) > 0 || regionMatch(lib, query, lang) !== null;
}
