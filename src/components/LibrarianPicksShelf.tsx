import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BookCard } from './BookCard';
import { Chip, ChipRow } from './common';
import { WhereToBorrowSheet } from './WhereToBorrowSheet';
import { loanLookupEnabled } from '@/api/loanStatus';
import { librarianPicks, pickFields, type PickField } from '@/data/librarianPicks';
import { useHomeFeedVersion } from '@/data/homeFeed';
import { bleedRow, useLayout } from '@/hooks/useLayout';
import { useT, type MessageKey } from '@/i18n';
import { colors, spacing, typography, themedStyles } from '@/theme';
import type { Book } from '@/types';

/**
 * 홈의 "사서가 추천하는 책" — 국립중앙도서관 사서추천도서를 미리 모아 둔 것(src/data/librarianPicks.ts).
 * 모양은 이달의 키워드 책장과 같다 — 분야 탭(전체·어문학·인문과학·사회과학·자연과학)으로 고른다.
 * 책을 누르면 사서의 추천 글 앞부분과, 홈에서 고른 지역의 도서관 중 어디서 빌릴 수 있는지를 보여 준다.
 */
export function LibrarianPicksShelf({
  region,
  onRegionChange,
}: {
  region: string;
  onRegionChange?: (region: string) => void;
}) {
  const { t } = useT();
  const layout = useLayout();
  const router = useRouter();
  const [field, setField] = useState<PickField>(pickFields[0] ?? 'all');
  const [asking, setAsking] = useState<Book | null>(null);
  // 서버에서 새 자료가 오면 다시 그린다
  useHomeFeedVersion();

  if (!pickFields.length) return null;
  const books = librarianPicks(field);

  return (
    <View style={styles.section}>
      <View style={[styles.header, { paddingHorizontal: layout.gutter }]}>
        <Text style={styles.title}>{t('picks.title')}</Text>
        <Text style={styles.subtitle}>{t('picks.sub')}</Text>
      </View>
      <ChipRow contentStyle={styles.chips} style={styles.chipRow}>
        {pickFields.map((f) => (
          <Chip key={f} label={t(`picks.field.${f}` as MessageKey)} selected={f === field} onPress={() => setField(f)} />
        ))}
      </ChipRow>
      <ScrollView
        key={field}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={bleedRow(layout).style}
        contentContainerStyle={[styles.row, bleedRow(layout).content]}
      >
        {books.map((b) =>
          // 대출 조회를 못 해도 사서의 추천 글은 보여 줄 수 있다
          (loanLookupEnabled && b.isbn) || b.librarianNote ? (
            <Pressable
              key={b.id}
              onPress={() => setAsking(b)}
              style={({ pressed }) => pressed && { opacity: 0.7 }}
              accessibilityRole="button"
              accessibilityHint={t('home.regionBooksHint')}
            >
              <BookCard book={b} />
            </Pressable>
          ) : (
            <BookCard key={b.id} book={b} />
          )
        )}
      </ScrollView>

      <WhereToBorrowSheet
        book={asking}
        region={region}
        onRegionChange={onRegionChange}
        onClose={() => setAsking(null)}
        onOpenLibrary={(id) => {
          setAsking(null);
          router.push(`/library/${id}`);
        }}
      />
    </View>
  );
}

const styles = themedStyles(() => ({
  section: {
    marginBottom: spacing.xxl,
  },
  header: {
    marginBottom: spacing.md,
  },
  title: {
    ...typography.h2,
    color: colors.text,
  },
  subtitle: {
    ...typography.caption,
    color: colors.textSub,
    marginTop: 2,
  },
  chipRow: {
    marginBottom: spacing.md,
  },
  chips: {
    gap: spacing.sm,
  },
  row: {
    gap: spacing.lg,
  },
}));
