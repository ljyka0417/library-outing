import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LOAN_PROXY_URL } from '@/config/loanProxy';

/**
 * 홈 책장 자료를 서버에서 받아 온다 — 앱을 새로 내지 않아도 달이 바뀌면 책장이 따라 바뀌게.
 *
 * 서버(server/loan-proxy 의 /home)가 정해진 때에 정보나루·국립중앙도서관에서 모아 둔 것을 읽기만 한다.
 * 앱에 담긴 자료(src/data/*.generated.json)는 그대로 둔다. 서버 자료가 더 새것일 때만 그 줄을 바꾸고,
 * 못 받았거나 모양이 이상하면 앱에 담긴 것을 보여 준다 — 책장이 비는 일은 없다.
 *
 * 받은 것은 기기에 적어 두고 다음에 켤 때 먼저 쓴다. 서버에는 6시간에 한 번만 묻는다.
 */
export interface FeedBook {
  title: string;
  author?: string;
  isbn?: string;
  coverImageUrl?: string;
}
export interface FeedPick extends FeedBook {
  category?: string;
  summary?: string;
}
/** tr 은 서버가 기계로 옮긴 낱말 (없을 수 있다) */
export interface FeedKeyword {
  word: string;
  books: FeedBook[];
  tr?: { en?: string; ja?: string; zh?: string };
}
export interface HomeFeed {
  region: { at: string; regions: Record<string, { books: FeedBook[] }> } | null;
  ages: { at: string; ages: Record<string, Record<string, FeedBook[]>> } | null;
  keywords: { at: string; month: string; items: FeedKeyword[] } | null;
  picks: { at: string; picks: FeedPick[] } | null;
}

const STORE_KEY = 'homeFeed:v1';
const ASK_EVERY = 6 * 3600 * 1000;
const EMPTY: HomeFeed = { region: null, ages: null, keywords: null, picks: null };

let feed: HomeFeed = EMPTY;
let version = 0;
const listeners = new Set<() => void>();

/** 지금 가진 서버 자료 (없으면 각 칸이 null) */
export const homeFeed = (): HomeFeed => feed;

/** 서버 자료가 들어오면 다시 그리게 — 책장 컴포넌트가 부른다 */
export function useHomeFeedVersion(): number {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => version,
    () => version
  );
}

/** a 가 b 보다 나중인가 (ISO 시각 글자) */
export const newer = (a: string | undefined, b: string | undefined): boolean => Boolean(a) && (!b || a! > b);

// ── 받은 자료 살펴보기: 모양이 맞는 것만 받는다 (서버가 이상한 답을 줘도 화면이 깨지지 않게)

const str = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() && v.length <= max ? v : undefined;

function book(v: unknown): FeedBook | null {
  if (!v || typeof v !== 'object') return null;
  const b = v as Record<string, unknown>;
  const title = str(b.title, 200);
  if (!title) return null;
  const cover = str(b.coverImageUrl, 500);
  const isbn = str(b.isbn, 13);
  return {
    title,
    author: str(b.author, 200),
    isbn: isbn && /^\d{13}$/.test(isbn) ? isbn : undefined,
    coverImageUrl: cover && cover.startsWith('https://') ? cover : undefined,
  };
}
const books = (v: unknown, max: number): FeedBook[] =>
  Array.isArray(v) ? v.slice(0, max).map(book).filter((b): b is FeedBook => b !== null) : [];
const at = (v: unknown): string | undefined => {
  const s = str((v as { at?: unknown } | null)?.at, 40);
  return s && /^\d{4}-\d{2}-\d{2}T/.test(s) ? s : undefined;
};

function clean(raw: unknown): HomeFeed {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const out: HomeFeed = { region: null, ages: null, keywords: null, picks: null };

  const regionAt = at(r.region);
  if (regionAt && r.region.regions && typeof r.region.regions === 'object') {
    const regions: Record<string, { books: FeedBook[] }> = {};
    for (const [name, v] of Object.entries(r.region.regions).slice(0, 30)) {
      const list = books((v as { books?: unknown } | null)?.books, 20);
      if (list.length) regions[name] = { books: list };
    }
    if (Object.keys(regions).length) out.region = { at: regionAt, regions };
  }

  const agesAt = at(r.ages);
  if (agesAt && r.ages.ages && typeof r.ages.ages === 'object') {
    const ages: Record<string, Record<string, FeedBook[]>> = {};
    for (const [age, byGender] of Object.entries(r.ages.ages).slice(0, 12)) {
      if (!byGender || typeof byGender !== 'object') continue;
      for (const [gender, v] of Object.entries(byGender as object).slice(0, 4)) {
        const list = books(v, 20);
        if (list.length) (ages[age] ??= {})[gender] = list;
      }
    }
    if (Object.keys(ages).length) out.ages = { at: agesAt, ages };
  }

  const kwAt = at(r.keywords);
  const month = str(r.keywords?.month, 7);
  if (kwAt && month && /^\d{4}-\d{2}$/.test(month) && Array.isArray(r.keywords.items)) {
    const items = (r.keywords.items as unknown[])
      .slice(0, 12)
      .map((k) => {
        const word = str((k as { word?: unknown } | null)?.word, 40);
        const list = books((k as { books?: unknown } | null)?.books, 12);
        if (!word || !list.length) return null;
        const raw = (k as { tr?: Record<string, unknown> } | null)?.tr;
        const tr = raw && typeof raw === 'object' ? { en: str(raw.en, 80), ja: str(raw.ja, 80), zh: str(raw.zh, 80) } : undefined;
        return { word, books: list, tr } as FeedKeyword;
      })
      .filter((k): k is FeedKeyword => k !== null);
    if (items.length) out.keywords = { at: kwAt, month, items };
  }

  const picksAt = at(r.picks);
  if (picksAt && Array.isArray(r.picks.picks)) {
    const picks = (r.picks.picks as unknown[])
      .slice(0, 60)
      .map((p): FeedPick | null => {
        const b = book(p);
        if (!b) return null;
        const o = p as Record<string, unknown>;
        return { ...b, category: str(o.category, 20), summary: str(o.summary, 200) };
      })
      .filter((p): p is FeedPick => p !== null);
    if (picks.length) out.picks = { at: picksAt, picks };
  }
  return out;
}

function use(next: HomeFeed) {
  feed = next;
  version += 1;
  listeners.forEach((fn) => fn());
}

let started = false;
/**
 * 홈이 뜰 때 한 번 부른다. 기기에 적어 둔 것을 먼저 쓰고, 오래됐으면 서버에 다시 묻는다.
 * 실패해도 아무 일도 일어나지 않는다 (앱에 담긴 자료가 그대로 보인다).
 */
export async function loadHomeFeed(): Promise<void> {
  if (started || !LOAN_PROXY_URL) return;
  started = true;
  let askedAt = 0;
  try {
    const kept = JSON.parse((await AsyncStorage.getItem(STORE_KEY)) ?? 'null') as { askedAt?: number; feed?: unknown } | null;
    if (kept?.feed) {
      askedAt = Number(kept.askedAt) || 0;
      use(clean(kept.feed));
    }
  } catch {
    // 적어 둔 것이 깨졌으면 새로 받는다
  }
  if (Date.now() - askedAt < ASK_EVERY) return;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(`${LOAN_PROXY_URL.replace(/\/$/, '')}/home`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return;
    const next = clean(await res.json());
    // 서버가 아직 아무것도 못 모았으면(전부 null) 가진 것을 지우지 않는다
    if (!next.region && !next.ages && !next.keywords && !next.picks) return;
    use(next);
    await AsyncStorage.setItem(STORE_KEY, JSON.stringify({ askedAt: Date.now(), feed: next }));
  } catch {
    // 인터넷이 없거나 서버가 답하지 않음 — 다음에 켤 때 다시
  }
}
