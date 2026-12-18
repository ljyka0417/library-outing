import generated from './librarian-picks.generated.json';
import type { Book } from '@/types';
import { homeFeed, newer } from './homeFeed';

/**
 * 국립중앙도서관 사서추천도서 — node scripts/collect-librarian-picks.mjs 로 갱신 (키는 .env 의 NL_KEY).
 * 앱 사용 중에는 국립중앙도서관에 묻지 않는다. 앱에는 여기 담긴 목록만 들어간다.
 */
interface RawPick {
  title: string;
  author?: string;
  isbn?: string;
  coverImageUrl?: string;
  category?: string;
  summary?: string;
}
const DATA = generated as { _generatedAt?: string; picks: RawPick[] };

/** 화면의 분야 탭. all 은 가장 최근에 올라온 책들 */
export type PickField = 'all' | 'literature' | 'humanities' | 'social' | 'science';
const FIELD_OF: Record<string, PickField> = {
  어문학: 'literature',
  인문과학: 'humanities',
  사회과학: 'social',
  자연과학: 'science',
};
/** 한 줄에 보이는 권수 */
const PER_ROW = 12;

const shape = (picks: RawPick[]) => picks.map((p, i) => ({
  field: FIELD_OF[p.category ?? ''],
  book: {
    id: `pick-${i}`,
    // "제목 : 부제" 로 길게 온다 — 책장에는 제목만
    title: p.title.split(' : ')[0],
    author: p.author ?? '',
    isbn: p.isbn,
    coverImageUrl: p.coverImageUrl,
    // 표지가 없을 때 그리는 가짜 표지 색에만 쓰인다
    category: 'humanities',
    librarianNote: p.summary || undefined,
  } satisfies Book as Book,
}));
const bundled = shape(DATA.picks);
let remoteAt = '';
let remoteShaped = bundled;
/** 서버가 더 새로 모은 것이 있으면 그것을 쓴다 (src/data/homeFeed.ts) */
function all() {
  const remote = homeFeed().picks;
  if (!remote || !newer(remote.at, DATA._generatedAt)) return bundled;
  if (remote.at !== remoteAt) {
    remoteAt = remote.at;
    remoteShaped = shape(remote.picks);
  }
  return remoteShaped;
}

export function librarianPicks(field: PickField): Book[] {
  return all().filter((p) => field === 'all' || p.field === field).slice(0, PER_ROW).map((p) => p.book);
}

/** 책이 있는 분야만, 화면 순서대로 */
export const pickFields: PickField[] = (['all', 'literature', 'humanities', 'social', 'science'] as PickField[]).filter(
  (f) => bundled.some((p) => f === 'all' || p.field === f)
);
