import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { modalOrientations } from '@/hooks/useLayout';
import { fetchRelated, fetchWhereToBorrow, type FoundBook, type LoanStatus } from '@/api/loanStatus';
import { fetchBookInfo, type BookInfo } from '@/api/bookInfo';
import { openWeb } from '@/utils/mapLinks';
import { MOCK_LIBRARIES } from '@/data/libraries.mock';
import { SIDO_LIST } from '@/data/categories';
import { regionName, useT } from '@/i18n';
import { libText } from '@/i18n/libraryText';
import { colors, radius, spacing, typography, themedStyles } from '@/theme';
import type { Book, Library } from '@/types';

/**
 * "이 책 어디서 빌릴 수 있어요?" — 지역 책 줄에서 책을 누르면 아래에서 올라온다.
 *
 * 그 지역에서 정보나루에 등록된 도서관(많아야 11곳)에 한 번에 묻고,
 * 대출 가능 → 대출 중 순으로 보여 준다. 책이 없는 곳은 이름 대신 곳 수만 적는다
 * (없는 곳을 줄줄이 늘어놓으면 정작 빌릴 수 있는 곳이 묻힌다).
 *
 * 아래에는 "이 책을 빌린 사람들이 함께 빌린 책"(정보나루)을 둔다. 누르면 판이 그 책으로 바뀌어
 * 다시 어디서 빌릴지 묻는다 — 책 구경이 판 안에서 이어진다.
 */

/**
 * 카카오 소개 글은 250자쯤에서 문장 중간에 잘려 온다("…깨닫게 될").
 * 마지막으로 끝난 문장까지만 보여 준다(전체는 "전체 소개 보기"로 다음 책 페이지에서). 끝난 문장이 너무 짧게
 * 남으면(30% 미만 — 첫 문장부터 아주 긴 글) 그대로 두고 … 를 붙인다.
 */
function aboutText(raw: string): string {
  const text = raw.replace(/\s+/g, ' ').trim();
  let end = -1;
  for (const m of text.matchAll(/[.!?。][”"'’』」)]?(?=\s|$)/g)) end = m.index! + m[0].length;
  return end >= text.length * 0.3 ? text.slice(0, end) : `${text}…`;
}

/** 대출 상태를 물을 수 있는 지역 (정보나루에 등록된 도서관이 있는 곳) */
const REGIONS = SIDO_LIST.filter((r) => MOCK_LIBRARIES.some((l) => l.region.sido === r && l.sourceApiId));

export function WhereToBorrowSheet({
  book: startBook,
  region: startRegion,
  onClose,
  onOpenLibrary,
  onRegionChange,
}: {
  book: Book | null;
  /** 처음 물을 지역. 판 안에서 바꿀 수 있다 */
  region: string;
  onClose: () => void;
  onOpenLibrary: (id: string) => void;
  /** 판 안에서 지역을 바꿨을 때 — 부르는 쪽도 그 지역을 기억하게 */
  onRegionChange?: (region: string) => void;
}) {
  const { t, lang } = useT();
  // 지금 보는 책 — 함께 빌린 책을 누르면 바뀐다. 밖에서 다른 책을 주면 그 책으로 돌아간다
  const [book, setBook] = useState<Book | null>(startBook);
  useEffect(() => setBook(startBook), [startBook]);
  /*
   * 어느 지역 도서관에 물을지. 홈의 연령별·키워드 줄은 전국 순위라 지역을 고를 곳이 없어서,
   * 최근 본 도서관의 지역(예: 원주 → 강원)으로만 묻고 바꿀 수가 없었다. 판 안에서 고르게 한다.
   */
  const [region, setRegion] = useState(startRegion);
  const regionScroll = useRef<ScrollView>(null);
  const { height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useEffect(() => setRegion(startRegion), [startRegion, startBook]);
  const pickRegion = (r: string) => {
    setRegion(r);
    onRegionChange?.(r);
  };
  const [related, setRelated] = useState<FoundBook[]>([]);
  const libs: Library[] = MOCK_LIBRARIES.filter((l) => l.sourceApiId && l.region.sido === region);
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading');
  const [results, setResults] = useState<Record<string, LoanStatus>>({});
  const codesKey = libs.map((l) => l.sourceApiId).join(',');
  // 책 검색에서 온 책은 판본 ISBN 이 여럿이다 — 함께 물어 어느 판본이든 있으면 "있음"
  const isbnKey = (book?.isbns?.length ? book.isbns : book?.isbn ? [book.isbn] : [])
    .slice(0, 3)
    .join(',');

  useEffect(() => {
    if (!isbnKey || !codesKey) return;
    let alive = true;
    setState('loading');
    setResults({});
    void fetchWhereToBorrow(isbnKey.split(','), codesKey.split(',')).then((r) => {
      if (!alive) return;
      // 한 곳도 답을 못 받았으면(정보나루 하루 한도·인터넷) "없어요"가 아니라 "확인할 수 없어요"
      if (r && Object.keys(r).length > 0) {
        setResults(r);
        setState('done');
      } else setState('failed');
    });
    return () => {
      alive = false;
    };
  }, [isbnKey, codesKey]);

  // 함께 빌린 책 — 대출 많은 판본 하나로 묻는다 (서버가 7일 기억한다)
  const firstIsbn = isbnKey.split(',')[0];
  useEffect(() => {
    setRelated([]);
    if (!firstIsbn) return;
    let alive = true;
    void fetchRelated(firstIsbn).then((r) => {
      if (alive && Array.isArray(r)) setRelated(r);
    });
    return () => {
      alive = false;
    };
  }, [firstIsbn]);

  // 책 소개 — 카카오 책 검색(서버가 30일 기억). 못 찾으면 칸을 그리지 않는다
  const [info, setInfo] = useState<BookInfo | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  useEffect(() => {
    setInfo(null);
    setAboutOpen(false);
    if (!firstIsbn) return;
    let alive = true;
    void fetchBookInfo(firstIsbn).then((r) => {
      if (alive) setInfo(r);
    });
    return () => {
      alive = false;
    };
  }, [firstIsbn]);

  if (!book) return null;

  const openRelated = (b: FoundBook) =>
    setBook({
      id: `related-${b.isbns[0]}`,
      title: b.title,
      author: b.author,
      coverImageUrl: b.coverImageUrl,
      isbn: b.isbns[0],
      isbns: b.isbns,
      category: 'humanities',
    });

  const statusOf = (l: Library) => results[l.sourceApiId!];
  const available = libs.filter((l) => statusOf(l)?.hasBook && statusOf(l)?.loanAvailable);
  const onLoan = libs.filter((l) => statusOf(l)?.hasBook && !statusOf(l)?.loanAvailable);
  const notOwned = libs.filter((l) => statusOf(l) && !statusOf(l)!.hasBook);
  // 답을 못 받은 곳 — 없다고 단정하지 않고 따로 센다
  const unknown = libs.filter((l) => !statusOf(l));

  const row = (l: Library, ok: boolean) => (
    <Pressable
      key={l.id}
      onPress={() => onOpenLibrary(l.id)}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
    >
      <View style={[styles.dot, { backgroundColor: ok ? colors.open : colors.closed }]} />
      <View style={{ flex: 1 }}>
        <Text style={styles.libName} numberOfLines={1}>{l.name}</Text>
        {l.region.sigungu ? (
          <Text style={styles.libSub}>
            {libText(l.region.sigungu, lang)}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.status, { color: ok ? colors.open : colors.closed }]}>
        {ok ? t('loan.available') : t('loan.onLoan')}
      </Text>
      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
    </Pressable>
  );

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} supportedOrientations={modalOrientations()}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        {/* 판 높이는 화면 안까지 — 책 소개를 펼쳐도 닫기(X)가 위로 밀려 나가지 않게. 머리는 고정, 아래만 스크롤 */}
        <Pressable style={[styles.sheet, { maxHeight: winH - insets.top - 12 }]} onPress={() => {}}>
          <View style={styles.head}>
            {book.coverImageUrl ? <Image source={{ uri: book.coverImageUrl }} style={styles.cover} /> : null}
            <View style={{ flex: 1 }}>
              <Text style={styles.kicker}>{t('where.title')}</Text>
              <Text style={styles.bookTitle} numberOfLines={2}>{book.title}</Text>
              {book.author ? <Text style={styles.author} numberOfLines={1}>{book.author}</Text> : null}
              {info && (info.publisher || info.year) ? (
                <Text style={styles.pub} numberOfLines={1}>
                  {[info.publisher, info.year && t('where.year', { y: info.year })].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('visit.close')}>
              <Ionicons name="close" size={22} color={colors.textSub} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {/* 사서의 추천 글 (국립중앙도서관 사서추천도서) — 사서가 쓴 글이라 앞부분만 옮기고 출처를 적는다 */}
          {book.librarianNote ? (
            <View style={styles.about}>
              <Text style={styles.aboutTitle}>{t('picks.note')}</Text>
              <Text style={styles.aboutText}>{book.librarianNote}</Text>
              <Text style={styles.pickSource}>{t('picks.source')}</Text>
            </View>
          ) : null}

          {/* 책 소개 — 세 줄로 접어 두고 누르면 펼친다. 소개 글은 카카오가 준 앞부분이라 끝에 … */}
          {info?.contents ? (
            <Pressable
              onPress={() => setAboutOpen(!aboutOpen)}
              style={styles.about}
              accessibilityRole="button"
              accessibilityState={{ expanded: aboutOpen }}
            >
              <Text style={styles.aboutTitle}>{t('where.about')}</Text>
              <Text style={styles.aboutText} numberOfLines={aboutOpen ? undefined : 3}>
                {aboutText(info.contents)}
              </Text>
              {/* 카카오는 소개 글 앞부분만 준다 — 전체는 다음 책 페이지에서 */}
              {aboutOpen && info.url ? (
                <Pressable onPress={() => void openWeb(info.url!)} hitSlop={6} accessibilityRole="link">
                  <Text style={styles.aboutFull}>{t('where.aboutFull')} ↗</Text>
                </Pressable>
              ) : null}
              <View style={styles.aboutFoot}>
                <Text style={styles.aboutSource}>{t('where.aboutSource')}</Text>
                <Text style={styles.aboutMore}>{aboutOpen ? t('where.aboutLess') : t('where.aboutMore')}</Text>
              </View>
            </Pressable>
          ) : null}

          {/* 지역 고르기 — 고르면 그 지역 도서관에 다시 묻는다 */}
          <ScrollView
            ref={regionScroll}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.regionScroll}
            contentContainerStyle={styles.regionRow}
            accessibilityLabel={t('home.regionPick')}
          >
            {REGIONS.map((r) => {
              const on = r === region;
              return (
                <Pressable
                  key={r}
                  // 고른 지역이 뒤쪽(대구·부산 …)이면 판이 열릴 때 그 칩이 보이게 넘긴다
                  onLayout={on ? (e) => regionScroll.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 16), animated: false }) : undefined}
                  onPress={() => pickRegion(r)}
                  style={({ pressed }) => [styles.regionChip, on && styles.regionChipOn, pressed && { opacity: 0.7 }]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.regionText, on && styles.regionTextOn]}>{regionName(lang, r)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {libs.length === 0 ? (
            <Text style={styles.note}>{t('where.unsupported')}</Text>
          ) : state === 'loading' ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.note}>{t('where.loading')}</Text>
            </View>
          ) : state === 'failed' ? (
            <Text style={styles.note}>{t('where.failed')}</Text>
          ) : (
            <>
              <Text style={styles.sub}>
                {t('where.sub', { region: regionName(lang, region), n: String(libs.length) })}
              </Text>
              <View>
                {available.map((l) => row(l, true))}
                {onLoan.map((l) => row(l, false))}
                {available.length + onLoan.length === 0 && unknown.length === 0 ? (
                  <Text style={styles.note}>{t('where.none')}</Text>
                ) : null}
                {notOwned.length > 0 && available.length + onLoan.length > 0 ? (
                  <Text style={styles.notOwned}>{t('where.notOwned', { n: String(notOwned.length) })}</Text>
                ) : null}
                {unknown.length > 0 ? (
                  <Text style={styles.notOwned}>{t('where.unknown', { n: String(unknown.length) })}</Text>
                ) : null}
              </View>
            </>
          )}

          {related.length ? (
            <View style={styles.related}>
              <Text style={styles.relatedTitle}>{t('where.related')}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.relatedRow}>
                {related.map((b) => (
                  <Pressable
                    key={b.isbns[0]}
                    onPress={() => openRelated(b)}
                    style={({ pressed }) => [styles.relatedItem, pressed && { opacity: 0.7 }]}
                    accessibilityRole="button"
                    accessibilityLabel={`${b.title}, ${b.author}`}
                  >
                    {b.coverImageUrl ? (
                      <Image source={{ uri: b.coverImageUrl }} style={styles.relatedCover} />
                    ) : (
                      <View style={[styles.relatedCover, styles.relatedCoverEmpty]}>
                        <Ionicons name="book" size={18} color={colors.textMuted} />
                      </View>
                    )}
                    <Text style={styles.relatedName} numberOfLines={2}>{b.title}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  body: {
    flexShrink: 1,
  },
  pub: {
    ...typography.tiny,
    color: colors.textMuted,
    marginTop: 2,
  },
  about: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: 4,
  },
  aboutTitle: {
    ...typography.captionBold,
    color: colors.text,
  },
  aboutText: {
    ...typography.caption,
    color: colors.textSub,
  },
  aboutFoot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  aboutFull: {
    ...typography.tiny,
    color: colors.primary,
    fontWeight: '700',
  },
  pickSource: {
    ...typography.tiny,
    color: colors.textMuted,
    marginTop: 4,
  },
  aboutSource: {
    ...typography.tiny,
    color: colors.textMuted,
  },
  aboutMore: {
    ...typography.tiny,
    color: colors.primary,
    fontWeight: '700',
  },
  regionScroll: {
    flexGrow: 0,
    marginBottom: spacing.md,
  },
  regionRow: {
    gap: spacing.xs + 2,
  },
  regionChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
  },
  regionChipOn: {
    backgroundColor: colors.primary,
  },
  regionText: {
    ...typography.caption,
    color: colors.textSub,
  },
  regionTextOn: {
    color: colors.white,
    fontWeight: '700',
  },
  related: {
    marginTop: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  relatedTitle: {
    ...typography.captionBold,
    color: colors.textSub,
    marginBottom: spacing.sm,
  },
  relatedRow: {
    gap: spacing.md,
  },
  relatedItem: {
    width: 72,
  },
  relatedCover: {
    width: 72,
    height: 102,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
  },
  relatedCoverEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  relatedName: {
    ...typography.tiny,
    color: colors.text,
    marginTop: 4,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(30,26,22,0.35)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    paddingBottom: spacing.xxxl,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  head: {
    flexDirection: 'row',
    gap: spacing.md,
    alignItems: 'flex-start',
    marginBottom: spacing.lg,
  },
  cover: {
    width: 52,
    height: 74,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
  },
  kicker: {
    ...typography.captionBold,
    color: colors.primary,
  },
  bookTitle: {
    ...typography.h2,
    color: colors.text,
    marginTop: 2,
  },
  author: {
    ...typography.caption,
    color: colors.textSub,
  },
  sub: {
    ...typography.tiny,
    color: colors.textMuted,
    marginBottom: spacing.sm,
  },
  loading: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
  },
  note: {
    ...typography.body,
    color: colors.textSub,
    paddingVertical: spacing.lg,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  libName: {
    ...typography.bodyBold,
    color: colors.text,
  },
  libSub: {
    ...typography.tiny,
    color: colors.textMuted,
  },
  status: {
    ...typography.captionBold,
  },
  notOwned: {
    ...typography.tiny,
    color: colors.textMuted,
    paddingTop: spacing.md,
  },
}));
