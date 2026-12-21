import React, { memo, useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BookCard } from './BookCard';
import { LibraryImage } from './LibraryImage';
import { MapButtons } from './MapButtons';
import { NearbySection } from './NearbySection';
import { ProgramCard } from './ProgramCard';
import { VisitPopup } from './VisitPopup';
import { Badge, EmptyState, InfoRow, SectionHeader } from './common';
import { libraryApi } from '@/api/libraryApi';
import { CATEGORY_MAP } from '@/data/categories';
import { loanDataVersion } from '@/data/books.mock';
import { bookPrograms } from '@/data/bookPrograms';
import { googleQueryFor } from '@/data/googleMaps';
import { fetchLoanStatus, loanLookupEnabled, type LoanStatus } from '@/api/loanStatus';
import { WeatherChip } from './WeatherChip';
import { BarrierFreeSection } from './BarrierFreeSection';
import { CultureEventsSection } from './CultureEventsSection';
import { ParkingSection } from './ParkingSection';
import { BusSection } from './BusSection';
import { SubwaySection } from './SubwaySection';
import { FEATURES } from '@/config/features';
import { useAsync } from '@/hooks/useAsync';
import { useAppStore } from '@/store/useAppStore';
import { bleedRow, centered, useLayout } from '@/hooks/useLayout';
import { regionName, translate, useT, type Lang, type MessageKey } from '@/i18n';
import { readableName } from '@/utils/romanize';
import { libText, specialtyCategory } from '@/i18n/libraryText';
import { colors, radius, shadow, spacing, typography, themedStyles } from '@/theme';
import { callPhone, openWeb } from '@/utils/mapLinks';
import { isOpenNow, todayHoursLabel } from '@/utils/openingHours';
import { useNow } from '@/hooks/useNow';
import type { Book, Library } from '@/types';
import { useFavoriteToggle } from './FavoritePopup';

/** 시/군/구는 확인된 곳만 있으므로 있을 때만 붙인다. 옮기는 기준은 LibraryCard 와 같다. */
function regionLabel(library: Library, lang: Lang) {
  return [regionName(lang, library.region.sido), libText(library.region.sigungu, lang)]
    .filter(Boolean)
    .join(' ');
}

/**
 * 도서 섹션 제목.
 *
 * 정보나루에 등록되지 않은 도서관(국립·국회·대학·작은도서관)은 자기 대출
 * 데이터가 없어서 시·도 순위를 대신 보여준다. 그럴 땐 지역 이름을 제목에
 * 넣어, 이게 이 도서관의 순위가 아니라는 걸 읽는 사람이 바로 알게 한다.
 */
function booksHeading(first: Book, library: Library, lang: Lang) {
  const tr = (key: MessageKey, vars?: Record<string, string>) => translate(lang, key, vars);

  if (!first.rank) return { title: tr('lib.booksTopic') };
  if (first.rankScope === 'region') {
    // 지역 이름은 옮기지 않는다. 주소에 적힌 원문이다.
    const where = first.rankRegion ?? library.region.sido;
    return {
      title: tr('lib.booksRegion', { where }),
      subtitle: tr('lib.booksRegionSub'),
    };
  }
  return { title: tr('lib.booksLibrary'), subtitle: tr('lib.booksLibrarySub') };
}

/** 이 폭부터 사진과 정보를 옆으로 나란히 둔다 */
export const TWO_COLUMN = 900;
/** 두 단 사이 */
const COLUMN_GAP = 28;

interface Props {
  id: string;
  /**
   * 검색 목록 옆 칸에 들어갈 때.
   *
   * 투명한 머리글(뒤로 가기) 밑으로 사진을 밀어 넣지 않고, 못 찾았을 때
   * "홈으로" 도 두지 않는다. 옆에 목록이 그대로 있기 때문이다.
   */
  embedded?: boolean;
  /**
   * 사람이 직접 골랐을 때만 "최근 본 도서관" 에 남긴다.
   *
   * 아이패드 검색 화면은 처음 열 때 옆 칸에 첫 도서관을 미리 띄운다. 그것까지
   * 기록하면 검색 탭을 열기만 해도 서울도서관이 늘 "최근 본 곳" 맨 위에 올랐다.
   */
  recordRecent?: boolean;
}

/**
 * 도서관 상세.
 *
 * 한 곳에서 두 가지로 쓴다.
 *   - app/library/[id].tsx  QR·홈·즐겨찾기에서 들어오는 전체 화면
 *   - 아이패드 검색 화면     목록 오른쪽 칸
 *
 * 폭이 900 이상이면(가로로 눕힌 아이패드의 전체 화면) 위쪽을 두 단으로 나눈다.
 * 왼쪽에 사진, 오른쪽에 이름·운영 여부·정보. 폰 배치를 그대로 늘리면 사진이
 * 화면 너비만큼 커져서 정보가 한참 아래로 밀렸다. 책과 주변 장소는 그 아래에
 * 화면 끝까지 흐르는 가로 줄로 둔다 — 홈의 추천 줄과 같은 모양이다.
 */
/*
 * memo: 검색 탭의 오른쪽 칸에 들어가 있을 때, 탭을 오가며 검색 화면이 다시
 * 그려져도 같은 도서관이면 상세 전체(책 선반·주변 장소)를 다시 만들지 않는다.
 */
export const LibraryDetail = memo(function LibraryDetail({
  id,
  embedded = false,
  recordRecent = true,
}: Props) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [expanded, setExpanded] = useState(false);
  const layout = useLayout();
  const { t, lang } = useT();
  // 분이 바뀌면 다시 그려져서 운영중/운영종료가 저절로 넘어간다
  const now = useNow();

  const favorites = useAppStore((s) => s.favorites);
  // 담으면 "즐겨찾기에 담았어요" 창이 뜬다 (FavoritePopup)
  const toggleFavorite = useFavoriteToggle();
  const pushRecent = useAppStore((s) => s.pushRecent);
  const addVisit = useAppStore((s) => s.addVisit);
  const visits = useAppStore((s) => s.visits);
  /** "여기 다녀왔어요" 를 누른 뒤 뜨는 창 */
  const [visitPopup, setVisitPopup] = useState<{ fresh: boolean; count: number } | null>(null);
  const closeVisitPopup = useCallback(() => setVisitPopup(null), []);

  const { data: library, loading, error } = useAsync(
    () => libraryApi.detail(id),
    [id],
    { cacheKey: `library-${id}`, enabled: !!id }
  );

  // 캐시 키에 수집 시각을 섞는다. 데이터를 새로 모으면 기기에 남은 옛 목록이
  // 조회되지 않고 곧바로 새 목록이 뜬다.
  const { data: books } = useAsync(
    () => libraryApi.recommendedBooks(id),
    [id],
    { cacheKey: `books-${id}-${loanDataVersion}`, enabled: !!id }
  );

  /*
   * 대출 가능 여부 (정보나루 실시간, 중계 서버 경유).
   * 정보나루 코드가 있는 도서관에서, ISBN 이 있는 책(대출 순위)만 묻는다.
   * 기기 캐시에 담아 두지 않는다 — 어제의 "대출 가능"은 오늘 틀린 말이다.
   */
  const [loans, setLoans] = useState<Record<string, LoanStatus>>({});
  const libCode = library?.sourceApiId;
  const isbnKey = (books ?? []).map((b) => b.isbn).filter(Boolean).join(',');
  useEffect(() => {
    setLoans({});
    if (!loanLookupEnabled || !libCode || !isbnKey) return;
    let alive = true;
    void fetchLoanStatus(libCode, isbnKey.split(',')).then((r) => {
      if (alive) setLoans(r);
    });
    return () => {
      alive = false;
    };
  }, [libCode, isbnKey]);

  // 상세를 실제로 본 시점에만 "최근 본 도서관"에 기록한다.
  useEffect(() => {
    if (recordRecent && library?.id) pushRecent(library.id);
  }, [recordRecent, library?.id, pushRecent]);

  if (loading && !library) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (error || !library) {
    return (
      <View style={styles.center}>
        <EmptyState
          pose="faceWink"
          title={t('lib.notFoundTitle')}
          description={t('lib.notFoundBody')}
        />
        {embedded ? null : (
          <Pressable onPress={() => router.replace('/(tabs)')} style={styles.homeButton}>
            <Text style={styles.homeButtonText}>{t('lib.goHome')}</Text>
          </Pressable>
        )}
      </View>
    );
  }

  const open = isOpenNow(library.hours, now);
  const isFav = favorites.includes(library.id);
  const wide = layout.width >= TWO_COLUMN;
  const gutter = layout.gutter;

  /* ── 조각들. 폰 배치와 두 단 배치가 같은 조각을 다르게 늘어놓는다 ── */

  const summary = (
    <>
      <View style={styles.badgeRow}>
        {/* "지역 대표" 배지는 뺐다. 책 분류를 따르면서 랜드마크 주제 = 지역 대표가 되어,
            같은 말이 배지 두 개로 나란히 찍혔다 */}
        {library.categories.map((c) =>
          // 부제(LP·IT 같은 예시어)는 붙이지 않는다. 그 분류의 한 예일 뿐이라
          // 이 도서관 이야기인 것처럼 읽힌다. 특화는 아래 "특화" 줄에 있다.
          CATEGORY_MAP[c] ? <Badge key={c} label={t(`cat.${c}`)} category={c} /> : null
        )}
      </View>

      <View style={styles.titleRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{library.name}</Text>
          {/* 읽는 법. 한국어일 때는 빈 문자열이라 줄이 생기지 않는다.
              이름을 갈아 치우지 않는 이유는 romanize.ts 에 적어 두었다. */}
          {readableName(library.name, lang) ? (
            <Text style={styles.reading}>{readableName(library.name, lang)}</Text>
          ) : null}
        </View>
        <Pressable
          onPress={() => toggleFavorite(library.id)}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={isFav ? t('lib.favRemove') : t('lib.favAdd')}
        >
          <Ionicons
            name={isFav ? 'heart' : 'heart-outline'}
            size={26}
            color={isFav ? colors.heart : colors.textMuted}
          />
        </Pressable>
      </View>

      {open !== null ? (
        <View style={styles.openRow}>
          <View style={[styles.dot, { backgroundColor: open ? colors.open : colors.closed }]} />
          <Text style={[styles.openText, { color: open ? colors.open : colors.closed }]}>
            {open ? t('badge.open') : t('badge.closed')}
          </Text>
          <Text style={styles.openSub}>· {todayHoursLabel(library.hours, lang, now)}</Text>
        </View>
      ) : null}

      {/* 그 도서관 자리의 지금 날씨 (기상청). 모르면 그리지 않는다 */}
      <WeatherChip coords={library.coords} />

      {library.description ? (
        <Text style={styles.description} numberOfLines={expanded ? undefined : 3}>
          {library.description}
        </Text>
      ) : null}

      {/* 기본 정보.
          아직 확인되지 않은 항목은 아예 렌더하지 않는다. "정보 없음" 을 줄줄이
          띄우는 것보다 조용히 비는 편이 신뢰를 덜 깎는다. */}
      <View style={styles.infoBlock}>
        <InfoRow
          icon="sparkles-outline"
          label={t('lib.specialty')}
          value={specialtyCategory(library.specialty) ? t(`cat.${specialtyCategory(library.specialty)}` as MessageKey) : libText(library.specialty, lang)}
        />
        <View style={styles.hr} />
        <InfoRow icon="map-outline" label={t('lib.region')} value={regionLabel(library, lang)} />

        {library.address ? (
          <>
            <View style={styles.hr} />
            <InfoRow
              icon="location-outline"
              label={t('lib.address')}
              value={libText(library.address, lang)}
              // 외국어 화면에서는 한국어 주소를 밑에 둔다 — 택시·길 묻기에는 이쪽을 보여 주면 된다
              note={lang !== 'ko' ? library.address : undefined}
            />
          </>
        ) : null}

        {library.hours ? (
          <>
            <View style={styles.hr} />
            <InfoRow icon="time-outline" label={t('lib.hours')} value={libText(library.hours.label, lang)} />
          </>
        ) : null}

        {/* 책 운영시간 문구에 휴관일이 이미 들어 있으면 같은 말을 한 줄 더 쓰지 않는다 */}
        {library.closedDays && !library.hours?.label.includes(library.closedDays) ? (
          <>
            <View style={styles.hr} />
            <InfoRow icon="close-circle-outline" label={t('lib.closedDays')} value={libText(library.closedDays, lang)} />
          </>
        ) : null}

        {/* 아래 다섯 줄은 가이드북 기본 정보 표와 같은 차례다 (홈페이지 · 연락처 · 개관일 · 장서 수 · 교통) */}
        {library.homepage ? (
          <>
            <View style={styles.hr} />
            <InfoRow
              icon="globe-outline"
              label={t('lib.homepage')}
              value={library.homepage.replace(/^https?:\/\//, '').replace(/\/$/, '')}
              onPress={() => void openWeb(library.homepage!)}
            />
          </>
        ) : null}

        {library.phone ? (
          <>
            <View style={styles.hr} />
            <InfoRow
              icon="call-outline"
              label={t('lib.phone')}
              value={library.phone}
              onPress={() => void callPhone(library.phone!)}
            />
          </>
        ) : null}

        {library.opened ? (
          <>
            <View style={styles.hr} />
            <InfoRow icon="calendar-outline" label={t('lib.opened')} value={libText(library.opened, lang)} />
          </>
        ) : null}

        {library.holdings ? (
          <>
            <View style={styles.hr} />
            <InfoRow icon="book-outline" label={t('lib.holdings')} value={libText(library.holdings, lang)} />
          </>
        ) : null}

        {library.transit ? (
          <>
            <View style={styles.hr} />
            <InfoRow icon="bus-outline" label={t('lib.transit')} value={libText(library.transit, lang)} />
          </>
        ) : null}
      </View>

      {!library.address && !library.hours ? (
        <Text style={styles.pending}>
          {t('lib.pending')}
        </Text>
      ) : null}

      {library.description ? (
        <Pressable onPress={() => setExpanded(!expanded)} style={styles.moreButton}>
          <Text style={styles.moreText}>{expanded ? t('lib.less') : t('lib.more')}</Text>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={15} color={colors.primary} />
        </Pressable>
      ) : null}
    </>
  );

  /** 지도 앱 버튼. 두 단 배치에서는 오른쪽 단 안에 들어가므로 좌우 여백을 따로 받는다 */
  const mapSection = (inset: number) => (
    <View style={styles.section}>
      <SectionHeader title={t('lib.mapTitle')} subtitle={t('lib.mapSub')} inset={inset} />
      <View style={{ paddingHorizontal: inset }}>
        <MapButtons
          target={{
            name: library.name,
            coords: library.coords,
            address: library.address,
            googleQuery: googleQueryFor(library.id),
          }}
        />
      </View>
    </View>
  );

  /**
   * 운영 프로그램 (시험 중 — FEATURES.bookPrograms 로 끈다).
   * 책에 실린 이름만 보여 주고, 철마다 바뀌는 일정은 홈페이지로 넘긴다.
   * 책에 프로그램이 없는 도서관은 칸 자체를 그리지 않는다.
   */
  const programs = FEATURES.bookPrograms ? bookPrograms(library.id) : [];
  const programsSection = (inset: number) =>
    programs.length ? (
      <View style={styles.section}>
        <SectionHeader title={t('lib.programsTitle')} subtitle={t('lib.programsSub')} inset={inset} />
        {/* 대출 순위 책 줄과 같은 가로 카드 줄. 폰에서는 화면 끝까지 흐르고,
            두 단 배치의 오른쪽 칸 안에서는 칸 안에서만 넘긴다. */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={inset ? bleedRow(layout).style : undefined}
          contentContainerStyle={[styles.bookList, inset ? bleedRow(layout).content : null]}
        >
          {programs.map((name, i) => (
            <ProgramCard key={`${i}-${name}`} name={name} />
          ))}
        </ScrollView>
        <View style={{ paddingHorizontal: inset }}>
          {library.homepage ? (
            <Pressable
              onPress={() => void openWeb(library.homepage!)}
              style={({ pressed }) => [styles.programLink, pressed && { opacity: 0.6 }]}
              accessibilityRole="link"
            >
              <Text style={styles.programLinkText}>{t('lib.programsSchedule')}</Text>
              <Ionicons name="open-outline" size={14} color={colors.primary} />
            </Pressable>
          ) : null}
        </View>
      </View>
    ) : null;

  /**
   * "여기 다녀왔어요".
   * 같은 날 같은 도서관은 한 번만 기록한다 — 여러 번 눌러도 마이 탭의 "다녀온 곳"
   * 숫자가 부풀지 않게. 두 번째부터는 기록하지 않고 "오늘은 이미 기록했어요"만 띄운다.
   */
  const onCheckin = () => {
    const today = new Date().toDateString();
    const already = visits.some(
      (v) => v.libraryId === library.id && new Date(v.visitedAt).toDateString() === today
    );
    if (!already) addVisit(library.id);
    const places = new Set(visits.map((v) => v.libraryId));
    places.add(library.id);
    setVisitPopup({ fresh: !already, count: places.size });
  };

  const popup = (
    <VisitPopup
      visible={!!visitPopup}
      fresh={visitPopup?.fresh ?? true}
      libraryName={library.name}
      count={visitPopup?.count ?? 0}
      onClose={closeVisitPopup}
    />
  );

  const checkin = (inset: number) => (
    <View style={{ paddingHorizontal: inset, marginTop: spacing.lg }}>
      <Pressable
        onPress={onCheckin}
        style={({ pressed }) => [styles.checkin, pressed && { opacity: 0.85 }]}
      >
        <Ionicons name="footsteps-outline" size={18} color={colors.primary} />
        <Text style={styles.checkinText}>{t('lib.checkin')}</Text>
      </Pressable>
    </View>
  );

  /** 책과 주변 장소. 어느 배치에서든 칸 끝까지 흐르는 가로 줄이다 */
  const shelves = (
    <>
      {books && books.length > 0 ? (
        <View style={styles.section}>
          {/* 무엇을 집계한 목록인지 제목에서 분명히 밝힌다.
              도서관 순위·지역 순위·주제 추천은 정보의 무게가 다르고,
              지역 순위를 그 도서관 순위인 척 보여주면 거짓말이 된다. */}
          <SectionHeader {...booksHeading(books[0], library, lang)} />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={bleedRow(layout).style}
            contentContainerStyle={[styles.bookList, bleedRow(layout).content]}
          >
            {books.map((b) => (
              <BookCard key={b.id} book={b} loan={b.isbn ? loans[b.isbn] : undefined} />
            ))}
          </ScrollView>
          {Object.keys(loans).length > 0 ? <Text style={[styles.loanNote, { paddingHorizontal: layout.gutter }]}>{t('loan.checked')}</Text> : null}
        </View>
      ) : null}

      {/* 근처 공연·전시. 행사가 없거나 못 불러오면 칸이 스스로 숨는다 */}
      {library.coords ? <CultureEventsSection libraryName={library.name} coords={library.coords} /> : null}

      {/* 주변 정보. 좌표를 모르면 반경 검색을 할 수 없으므로 섹션 자체를 생략한다. */}
      {library.coords ? (
        <View style={styles.section}>
          <SectionHeader title={t('lib.nearbyTitle')} subtitle={t('lib.nearbySub')} />
          <NearbySection libraryId={library.id} coords={library.coords} />
        </View>
      ) : null}
    </>
  );

  /* ── 두 단 배치 ───────────────────────────────────────────── */
  if (wide) {
    // 옆 안전 영역 — 다른 화면 옆 칸에 끼워 넣은 것(embedded)은 그 화면이 이미 비워 두었다
    const sideLeft = !embedded && Platform.OS === 'ios' ? insets.left : 0;
    const sideRight = !embedded && Platform.OS === 'ios' ? insets.right : 0;
    const inner = layout.maxContentWidth - gutter * 2 - sideLeft - sideRight;
    const left = Math.round(inner * 0.46);

    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
          <View style={centered(layout)}>
            <View
              style={[
                styles.wideTop,
                {
                  /*
                   * 접는 아이폰을 펼친 가로 자세에서는 iOS 가 시계와 뒤로 가기 단추를 화면 오른쪽 세로 띠에 둔다.
                   * 그 띠만큼 옆을 비우지 않으면 맨 위 오른쪽의 하트 단추가 뒤로 가기 단추 밑에 깔린다
                   * (2026-12-18, iOS 27.2 듀오 시뮬레이터 사진으로 확인). 다른 기기는 옆 안전 영역이 0 이라 그대로다.
                   */
                  paddingLeft: gutter + sideLeft,
                  paddingRight: gutter + sideRight,
                  // 전체 화면일 때는 투명한 머리글(뒤로 가기) 밑으로 들어가지 않게 내린다
                  paddingTop: embedded ? spacing.xl : insets.top + 56,
                  gap: COLUMN_GAP,
                },
              ]}
            >
              <View style={{ width: left }}>
                <LibraryImage library={library} variant="hero" framed style={styles.wideHero} />
                {mapSection(0)}
                {/* 운영 프로그램은 지도 아래 */}
                {programsSection(0)}
                {checkin(0)}
              </View>

              <View style={{ flex: 1 }}>
                <View style={styles.wideCard}>{summary}</View>
                <BarrierFreeSection libraryId={library.id} />
                <ParkingSection libraryId={library.id} />
                <BusSection coords={library.coords} />
                <SubwaySection coords={library.coords} />
              </View>
            </View>

            {shelves}
          </View>
        </ScrollView>
        {popup}
      </View>
    );
  }

  /* ── 폰 배치 (목록 옆 칸도 여기) ──────────────────────────── */
  // 사진 아래 흰 카드가 페이지 끝까지 이어지게 바탕도 흰색(surface) — 카드가 중간에 끝나 잘려 보이던 것
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
        <View style={centered(layout)}>
          {/* 대표 이미지. 실사진이 없으면 주제 색 플레이스홀더가 나온다. */}
          <LibraryImage library={library} variant="hero" />

          <View style={[styles.card, { padding: gutter }]}>{summary}</View>

          <BarrierFreeSection libraryId={library.id} inset={gutter} />
          <ParkingSection libraryId={library.id} inset={gutter} />
          {/* 버스로 오는 사람 — 가까운 정류장과 실시간 도착 (서울은 서울시 버스정보, 나머지는 TAGO) */}
          <BusSection coords={library.coords} inset={gutter} />
          <SubwaySection coords={library.coords} inset={gutter} />
          {mapSection(gutter)}
          {/* 운영 프로그램은 지도 아래 */}
          {programsSection(gutter)}
          {shelves}
          {checkin(gutter)}
        </View>
      </ScrollView>
      {popup}
    </View>
  );
});

const styles = themedStyles(() => ({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  content: {
    paddingBottom: spacing.xxxl,
  },
  // 그림자는 두지 않는다 — 아래 칸들과 같은 흰 바탕이라 카드 밑변 그림자가 잘린 선처럼 보였다
  card: {
    backgroundColor: colors.surface,
    marginTop: -spacing.xl,
    marginBottom: spacing.lg,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
  },

  /* 두 단 */
  wideTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  wideHero: {
    borderRadius: radius.xl,
  },
  wideCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xl,
    // 아래에 오는 편의 시설·근처 주차장 칸과 띄운다 (그 칸들은 아래 여백만 있어 카드에 붙어 보였다)
    marginBottom: spacing.xxl,
    ...shadow.card,
  },

  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  name: {
    ...typography.h1,
    color: colors.text,
  },
  /** 한글 이름 아래 붙는 읽는 법 */
  reading: {
    ...typography.caption,
    color: colors.textSub,
    marginTop: 2,
  },
  openRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: spacing.sm,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  openText: {
    ...typography.captionBold,
  },
  openSub: {
    ...typography.caption,
    color: colors.textSub,
  },
  description: {
    ...typography.body,
    color: colors.textSub,
    marginTop: spacing.lg,
  },
  pending: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: spacing.md,
    textAlign: 'center',
  },
  infoBlock: {
    marginTop: spacing.lg,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
  },
  hr: {
    height: 1,
    backgroundColor: colors.divider,
  },
  moreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  moreText: {
    ...typography.captionBold,
    color: colors.primary,
  },
  section: {
    marginTop: spacing.xxl,
  },
  bookList: {
    // 좌우 여백은 bleedRow 가 준다
    gap: spacing.lg,
  },
  loanNote: {
    ...typography.tiny,
    color: colors.textMuted,
    marginTop: spacing.sm,
  },
  /* 운영 프로그램 */
  programLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: spacing.md,
    marginTop: spacing.xs,
  },
  programLinkText: {
    ...typography.captionBold,
    color: colors.primary,
  },
  checkin: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
  },
  checkinText: {
    ...typography.bodyBold,
    color: colors.primary,
  },
  homeButton: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.xxl,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
  },
  homeButtonText: {
    ...typography.bodyBold,
    color: colors.white,
  },
}));
