import { Platform, useWindowDimensions } from 'react-native';
import { navKind } from './useLayout';

/**
 * 애플 기본 탭바(NativeTabs)를 쓰고 있는가.
 *
 * **iOS 26 이상만** 쓴다 — 그때부터 이게 진짜 Liquid Glass 탭바이고, 선택 표시가 물방울처럼
 * 옮겨 가는 것, 끌어서 고르기, 스크롤하면 작아지기까지 애플이 해 준다. 끄는 스위치는 없다.
 *
 * iOS 25 이하는 애플 기본 탭바가 화면 아래에 붙은 납작한 옛 모양이라, 우리가 그린 둥근 유리판
 * 알약 탭바(LiquidTabBar)를 쓴다 (2026-10-05). 기기 버전을 보고 자동으로 고른다.
 *
 * 웹과 안드로이드는 늘 우리 탭바다. 웹의 기본 탭바는 화면 위에 글자만 늘어놓은
 * 모양이라 QR 로 들어온 사람이 보는 화면으로는 맞지 않다.
 */
const IOS_LIQUID = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;
/** 아이패드가 아닌 iOS 기기 — 아이폰. 접는 아이폰(듀오)도 여기 든다 */
const IPHONE = Platform.OS === 'ios' && !Platform.isPad;

export function useNativeTabs() {
  const { width } = useWindowDimensions();
  /*
   * 접는 아이폰을 펼친 안쪽 화면(창 폭 600 이상)에서는 애플 기본 탭바를 쓰지 않는다.
   *
   * iOS 27 은 접는 아이폰에서 탭바를 화면 오른쪽 세로 띠로 옮긴다. 접힌 바깥 화면과 펼친 세로 자세에서는
   * 잘 나오는데, 펼친 가로 자세에서는 탭바 자리만 잡히고 아무것도 그려지지 않았다 — 탭을 옮길 길이 없다.
   * (2026-12-18, iOS 27.2 듀오 시뮬레이터. 사이드바로 바뀌기를 끄거나 iOS 에 맡겨도 똑같았다)
   * 그래서 안쪽 화면에서는 안드로이드 폴드를 펼쳤을 때처럼 우리가 그린 위쪽 탭바를 쓴다.
   *
   * 일반 아이폰은 세로로 잠겨 있어(app/_layout.tsx) 폭이 600 을 넘지 않고, 아이패드는 여기 들지 않는다.
   */
  if (IPHONE && navKind(width) === 'tablet') return false;
  return IOS_LIQUID;
}
