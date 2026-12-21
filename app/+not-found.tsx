import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { EmptyState } from '@/components/common';
import { useT } from '@/i18n';
import { colors, radius, spacing, typography, themedStyles } from '@/theme';

/**
 * 없는 주소로 들어왔을 때 보이는 화면.
 *
 * 이 파일이 없으면 expo-router 가 영어로 된 기본 화면("Unmatched Route")을 보여 준다.
 * 낡은 QR 이나 잘못 적힌 주소로 들어온 사람에게는 없는 도서관을 열었을 때와 같은 안내가 맞다
 * (같은 글·같은 달곰이 — components/LibraryDetail 의 "찾을 수 없어요" 화면).
 */
export default function NotFoundScreen() {
  const router = useRouter();
  const { t } = useT();
  return (
    <View style={styles.center}>
      <Stack.Screen options={{ title: '' }} />
      <EmptyState pose="faceWink" title={t('lib.notFoundTitle')} description={t('lib.notFoundBody')} />
      <Pressable onPress={() => router.replace('/(tabs)')} style={styles.homeButton} accessibilityRole="button">
        <Text style={styles.homeButtonText}>{t('lib.goHome')}</Text>
      </Pressable>
    </View>
  );
}

const styles = themedStyles(() => ({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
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
