import React from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { LibraryDetail, TWO_COLUMN } from '@/components/LibraryDetail';
import { useLayout } from '@/hooks/useLayout';
import { colors } from '@/theme';

/**
 * 도서관 상세 화면.
 *
 * 이 화면이 QR 딥링크의 착지점이다: libraryapp://library/{id}
 * expo-router 의 파일 기반 라우팅 덕분에 별도 링킹 설정 없이
 * app.json 의 scheme 만으로 곧바로 연결된다.
 *
 * 내용은 LibraryDetail 이 그린다. 아이패드 검색 화면이 목록 옆 칸에 같은
 * 상세를 띄우기 때문에 화면과 내용을 나눠 두었다.
 */
export default function LibraryDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const layout = useLayout();
  /*
   * 위쪽 바의 바탕색을 그 밑에 깔린 화면 색과 맞춘다.
   *
   * 한 단 배치(폰)는 사진 아래가 흰 카드라 흰색(surface)이고, 두 단 배치(아이패드, 펼친 접는 아이폰의 가로 자세)는
   * 화면 바탕색이다. 두 단 배치에서도 흰색으로 두었더니 접는 아이폰 가로 자세에서 맨 위에 흰 띠가 한 줄 보였다
   * (2026-12-19, iOS 27.2 듀오 시뮬레이터 사진으로 확인).
   */
  const wide = layout.width >= TWO_COLUMN;
  return (
    <>
      <Stack.Screen options={{ headerStyle: { backgroundColor: wide ? colors.background : colors.surface } }} />
      <LibraryDetail id={id} />
    </>
  );
}
