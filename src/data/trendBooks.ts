import generated from './trend-books.generated.json';
import type { Book } from '@/types';
import type { Lang } from '@/i18n';
import { libText } from '@/i18n/libraryText';
import { homeFeed, newer } from './homeFeed';

/**
 * 나이대별 많이 빌린 책(최근 3개월, 전국)과 이달의 키워드(지난달) — npm run collect-trend-books 로 갱신.
 * 앱 사용 중에는 정보나루에 묻지 않는다 (하루 500건 한도).
 */
export type AgeKey = 'kids' | 'children' | 'teens' | '20s' | '30s' | '40s' | '50s' | '60s';
export type GenderKey = 'all' | 'female' | 'male';
export const AGE_KEYS: AgeKey[] = ['kids', 'children', 'teens', '20s', '30s', '40s', '50s', '60s'];
export const GENDER_KEYS: GenderKey[] = ['all', 'female', 'male'];

interface RawBook {
  title: string;
  author?: string;
  isbn?: string;
  coverImageUrl?: string;
}
const DATA = generated as {
  _generatedAt?: string;
  ages: Partial<Record<AgeKey, Partial<Record<GenderKey, RawBook[]>>>>;
  keywords: { month: string; items: { word: string; books: RawBook[] }[] };
};

export const trendBooksVersion = DATA._generatedAt ?? 'none';

const toBook = (prefix: string) => (b: RawBook, i: number): Book => ({
  id: `${prefix}-${i}`,
  title: b.title,
  author: b.author ?? '',
  isbn: b.isbn,
  coverImageUrl: b.coverImageUrl,
  // 표지가 없을 때 그리는 가짜 표지 색에만 쓰인다
  category: 'humanities',
});

export function booksForAge(age: AgeKey, gender: GenderKey): Book[] {
  // 서버가 더 새로 모은 것이 있으면 그것을 쓴다 (src/data/homeFeed.ts)
  const remote = homeFeed().ages;
  const list = (remote && newer(remote.at, DATA._generatedAt) ? remote.ages[age]?.[gender] : undefined) ?? DATA.ages[age]?.[gender] ?? [];
  return list.map(toBook(`age-${age}-${gender}`));
}

/** 자료가 있는 나이대만 */
export const agesWithBooks = AGE_KEYS.filter((a) => (DATA.ages[a]?.all?.length ?? 0) > 0);

/** 이달의 키워드 — 정보나루는 한 달이 끝나야 그 달 키워드를 준다. month 는 "2026-09" (키워드를 집계한 달) */
/** 키워드를 화면 언어로 — 앱에 옮겨 둔 말이 먼저, 없으면 서버가 옮긴 말, 그것도 없으면 한국어 그대로 */
export function keywordLabel(k: { word: string; tr?: { en?: string; ja?: string; zh?: string } }, lang: Lang): string {
  if (lang === 'ko') return k.word;
  const own = libText(k.word, lang);
  return own !== k.word ? own : (k.tr?.[lang as 'en' | 'ja' | 'zh'] ?? k.word);
}

function keywordData(): { month: string; items: { word: string; books: RawBook[]; tr?: { en?: string; ja?: string; zh?: string } }[] } {
  // 서버가 더 새 달의 키워드를 모아 두었으면 그것을 쓴다 (src/data/homeFeed.ts)
  const remote = homeFeed().keywords;
  return remote && remote.month > DATA.keywords.month ? remote : DATA.keywords;
}
export const keywordMonth = (): string => keywordData().month;
export const keywordItems = () =>
  keywordData().items.map((k) => ({
    word: k.word,
    tr: k.tr,
    books: k.books.map(toBook(`kw-${k.word}`)),
  }));
