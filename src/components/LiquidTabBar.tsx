import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassSurface } from '@/components/GlassSurface';
import { useAppStore } from '@/store/useAppStore';
import { TAB_BAR } from '@/hooks/useTabBarPadding';
import { colors, typography, themedStyles, currentScheme } from '@/theme';

/**
 * 탭바가 실제로 쓰는 것만 적는다.
 *
 * expo-router 안에 든 MaterialTopTabBarProps 는 any 로 풀려 있어서 타입이
 * 하나도 안 잡힌다. 필요한 모양을 여기 직접 적어 두면 무엇에 기대고 있는지도
 * 분명해지고, 나중에 탭 방식을 또 바꿔도 여기만 맞추면 된다.
 */
export interface TabBarProps {
  state: {
    index: number;
    routes: { key: string; name: string; params?: object }[];
  };
  descriptors: Record<
    string,
    {
      options: {
        title?: string;
        /** 문자열일 때만 쓴다. 함수형 라벨은 탭 방식마다 인자가 달라 받지 않는다 */
        tabBarLabel?: unknown;
        tabBarIcon?: (p: { focused: boolean; color: string; size: number }) => React.ReactNode;
      };
    }
  >;
  navigation: {
    emit: (e: {
      type: string;
      target: string;
      canPreventDefault?: boolean;
    }) => { defaultPrevented: boolean };
    navigate: (name: string, params?: object) => void;
  };
}


/** 알약 좌우 안쪽 여백 */
const PAD = 6;
/**
 * 방울이 칸보다 얼마나 좁은가 (한쪽).
 *
 * 알약 모서리가 둥글어서, 첫 칸과 마지막 칸에서는 방울이 그 곡선 바깥으로
 * 삐져나온다. 알약 반지름이 35 이므로 방울 위아래를 9 만큼 띄우면 그 높이의
 * 경계는 왼쪽에서 약 11.6 이다. 여백을 14(PAD 6 + INSET 8)로 두면 안에 들어온다.
 * (overflow: hidden 이 걸려 있는데도 iOS 에서는 유리가 잘리지 않아, 자르는 데
 *  기대지 않고 애초에 넘지 않게 둔다)
 */
const INSET = 8;

/**
 * 떠 있는 알약 탭바 + 고른 탭을 따라다니는 방울.
 *
 * 기본 탭바로는 "고른 칸 뒤에 방울이 미끄러져 오는" 모양을 만들 수 없어
 * 직접 그린다. 대신 얻는 게 크다 — 도형 하나를 움직이는 것뿐이라
 * 네이티브 모듈을 새로 깔지 않는다. 이미 들어 있는 Reanimated 로 움직인다.
 *
 * 유리를 켜면 방울 대신 **렌즈**가 된다. 아이콘 위에 올려 봤더니 실기기에서
 * 글씨가 뭉개져 읽을 수 없어, 아이콘 뒤에 깐다.
 */
export function LiquidTabBar({ state, descriptors, navigation }: TabBarProps) {
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, TAB_BAR.minBottom);
  /*
   * 유리 시험 스위치는 뺐다 (2026-10-05). 안드로이드에서 흐림(expo-blur)은 뒤를 흐리지 못하고 거의 투명한 막만
   * 깔려 너무 비쳤고, 끄면 불투명한 흰 판이라 밋밋했다. 그 사이 — 애플 탭바처럼 살짝 비치는 유리판을 색으로 만든다
   * (frost: 반투명 바탕 + 위쪽 흰 빛선 + 가는 테두리 + 넓고 옅은 그림자, 선택 칸은 맑은 렌즈).
   */
  const glass = false;

  /**
   * 칸 하나의 너비.
   *
   * 처음엔 onLayout 으로 쟀는데, 그림자용 겹을 하나 끼우자 측정이 멈추면서
   * 방울이 통째로 사라졌다. 알약 폭은 화면 폭에서 여백을 뺀 값으로 정해지니
   * 재지 않고 계산할 수 있다. 계산으로 두면 구조를 바꿔도 깨지지 않는다.
   */
  const { width: screenWidth } = useWindowDimensions();
  const count = state.routes.length;
  /**
   * 알약 폭.
   *
   * 아이패드에서 화면 끝까지 늘리면 아이콘 다섯 개가 손이 닿지 않을 만큼
   * 멀어진다. 폰에서 쓰던 크기를 넘지 않게 묶고 가운데에 둔다.
   */
  const barWidth = Math.min(screenWidth - TAB_BAR.side * 2, TAB_BAR.maxWidth);
  const itemWidth = count > 0 ? (barWidth - PAD * 2) / count : 0;

  /**
   * 가로 위치와 가로 늘어남.
   *
   * ⚠️ React Native 기본 Animated 로 짰더니 실기기에서 방울이 미끄러지지 않고
   *   툭 건너뛰었다. Reanimated 로 옮긴다. UI 스레드에서 직접 돌기 때문에
   *   목록을 스크롤하는 중에도 끊기지 않는다.
   *   Reanimated 는 이미 앱에 들어 있으므로 새로 깔 것도, 다시 빌드할 것도 없다.
   */
  /*
   * 처음 자리는 지금 탭 칸에서 시작한다. INSET(첫 칸)에서 시작해 움직이게 두었더니, 앱을 막 켰거나
   * 다른 탭 주소로 바로 들어왔을 때 방울이 홈 칸에 남았다(선택된 글자색만 다른 칸) — 웹·안드로이드에서 봤다.
   */
  const slide = useSharedValue(state.index * itemWidth + INSET);
  const placed = useRef(false);
  const stretch = useSharedValue(1);
  /** 탭바를 꾹 눌러 끄는 중인가. 끄는 동안에는 손가락이 위치를 정한다. */
  const dragging = useSharedValue(false);
  /** 끄는 동안 마지막으로 지나간 칸. 같은 칸에서 여러 번 넘기지 않으려고 둔다. */
  const draggedIndex = useSharedValue(0);

  const goToIndex = (index: number) => {
    const route = state.routes[index];
    if (!route || index === state.index) return;
    const event = navigation.emit({
      type: 'tabPress',
      target: route.key,
      canPreventDefault: true,
    });
    if (!event.defaultPrevented) navigation.navigate(route.name, route.params);
  };

  useEffect(() => {
    if (itemWidth <= 0) return;
    // 손가락이 끌고 있는 동안에는 위치를 손가락이 정한다. 여기서 끼어들면 튄다.
    if (dragging.value) return;
    // 처음 한 번은 움직이지 않고 그 칸에 바로 놓는다
    if (!placed.current) {
      placed.current = true;
      slide.value = state.index * itemWidth + INSET;
      return;
    }

    // 살짝 물러섰다 자리잡는 정도. 더 튀면 장난스러워진다.
    slide.value = withSpring(state.index * itemWidth + INSET, {
      damping: 16,
      stiffness: 180,
      mass: 0.9,
    });

    /**
     * 출발할 때 옆으로 늘었다가 도착하면서 되돌아온다.
     * 물방울이 움직일 때 길어지는 걸 흉내낸 것이고, 이게 "리퀴드" 로 읽힌다.
     * 늘기만 하면 찌그러져 보이므로 되돌아오는 쪽을 spring 으로 둬서
     * 끝에서 살짝 출렁이게 했다.
     */
    stretch.value = withSequence(
      withTiming(1.22, { duration: 110 }),
      withSpring(1, { damping: 11, stiffness: 200 })
    );
  }, [state.index, itemWidth, slide, stretch]);

  const movingStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: slide.value }, { scaleX: stretch.value }],
  }));
  const movingSize = { width: Math.max(0, itemWidth - INSET * 2) };

  /**
   * 탭바를 꾹 누른 채 손가락을 옆으로 끌면 유리가 따라오고, 지나가는 칸마다
   * 탭이 바뀐다. iOS 26 탭바가 하는 동작이다.
   *
   * 누르기와 끌기를 가르는 기준은 **손가락이 움직였는가** 다.
   *   처음엔 "꾹 눌러야 시작"(activateAfterLongPress)으로 뒀는데, 누르자마자
   *   끌고 싶다는 요청이 있었다. 가로로 10 이상 움직여야 끌기로 넘어가게 하면,
   *   톡 누르는 건 움직임이 없으니 그대로 탭 누르기로 간다. 둘이 안 부딪히면서
   *   끌기는 즉시 시작된다.
   *   세로로 12 이상 움직이면 손을 뗀다. 탭바를 스치며 화면을 위아래로
   *   넘길 때 탭이 바뀌지 않게 하기 위한 것이다.
   */
  const maxSlide = Math.max(0, (count - 1) * itemWidth) + INSET;
  const drag = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .failOffsetY([-12, 12])
    // onBegin 은 손가락이 닿기만 해도 불린다. 실제로 끌기 시작할 때만 잡아야
    // 톡 누르는 경우에 아래 useEffect 가 막히지 않는다.
    .onStart(() => {
      dragging.value = true;
      draggedIndex.value = state.index;
    })
    .onUpdate((e) => {
      if (itemWidth <= 0) return;
      // 유리를 손가락 가운데에 두되 알약 밖으로 나가지 않게 잡아 둔다
      const wanted = e.x - PAD - itemWidth / 2 + INSET;
      slide.value = Math.min(Math.max(wanted, INSET), maxSlide);

      const idx = Math.min(
        Math.max(Math.floor((e.x - PAD) / itemWidth), 0),
        count - 1
      );
      if (idx !== draggedIndex.value) {
        draggedIndex.value = idx;
        runOnJS(goToIndex)(idx);
      }
    })
    .onFinalize(() => {
      // 톡 누르기만 한 경우(끌기를 시작한 적이 없음)에는 건드리지 않는다. onFinalize 는 끌기가 시작되지 않고
      // 끝나도 불리는데, 그때 아래로 내려가면 지금 탭을 한 번 더 눌렀을 때 방울이 마지막으로 끈 칸
      // (끈 적이 없으면 홈)으로 가 버린다 — 글자색은 지금 탭인데 방울만 다른 칸에 남는다.
      if (!dragging.value) return;
      dragging.value = false;
      // 손을 떼면 그 칸에 정확히 맞춰 앉는다
      slide.value = withSpring(draggedIndex.value * itemWidth + INSET, {
        damping: 16,
        stiffness: 180,
        mass: 0.9,
      });
    });

  return (
    <View style={[styles.wrap, { bottom }]} pointerEvents="box-none">
      {/* 그림자와 잘라내기를 한 겹에 같이 두면 iOS 에서 그림자가 잘린다.
          바깥은 그림자만, 안쪽은 둥글게 자르는 역할만 맡는다. */}
      <View style={[styles.shadowHost, { width: barWidth }, glass && styles.shadowHostGlass]}>
        <GestureDetector gesture={drag}>
        <View style={[styles.row, styles.frost, glass && styles.rowGlass]}>
          {/* 위쪽 흰 빛선 — 유리 가장자리에 빛이 맺힌 것처럼 */}
          <View pointerEvents="none" style={styles.frostShine} />
          {/* 유리를 켰을 때만 뒤가 비친다. 스위치는 저장되지 않으므로
              혹시 여기서 죽더라도 앱을 껐다 켜면 꺼진 상태로 돌아온다. */}
          {glass ? <GlassSurface /> : null}

          {/* 고른 칸 표시. 버튼보다 먼저 그려서 아이콘 **뒤**에 깔린다.
              한때 유리 렌즈를 아이콘 위에 올려 봤는데, 실기기에서 진짜
              Liquid Glass 가 돌면서 선택된 탭의 글씨가 뭉개져 읽을 수 없었다.
              뒤에 깔아도 탭바 뒤 화면은 그대로 굴절되므로 유리 느낌은 남는다. */}
          {itemWidth > 0 ? (
            glass ? (
              <Animated.View pointerEvents="none" style={[styles.lens, movingSize, movingStyle]}>
                <GlassSurface variant="clear" />
              </Animated.View>
            ) : (
              <Animated.View pointerEvents="none" style={[styles.blob, styles.lensFrost, movingSize, movingStyle]} />
            )
          ) : null}

          {state.routes.map((route, index) => {
            const { options } = descriptors[route.key];
            const focused = state.index === index;
            const label =
              typeof options.tabBarLabel === 'string'
                ? options.tabBarLabel
                : (options.title ?? route.name);
            const color = focused ? colors.primary : colors.textMuted;

            const onPress = () => {
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              // 이미 그 탭이면 다시 밀어 넣지 않는다 (스크롤 위치가 튄다)
              if (!focused && !event.defaultPrevented) {
                navigation.navigate(route.name, route.params);
              }
            };

            return (
              <Pressable
                key={route.key}
                onPress={onPress}
                onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
                style={styles.item}
                accessibilityRole="button"
                accessibilityState={{ selected: focused }}
                accessibilityLabel={typeof label === 'string' ? label : undefined}
              >
                {options.tabBarIcon?.({ focused, color, size: 22 })}
                <Text numberOfLines={1} style={[styles.label, { color }]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}

        </View>
        </GestureDetector>
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  wrap: {
    position: 'absolute',
    left: TAB_BAR.side,
    right: TAB_BAR.side,
    // 알약이 화면보다 좁을 수 있으므로(태블릿) 가운데에 둔다
    alignItems: 'center',
  },
  shadowHost: {
    borderRadius: TAB_BAR.height / 2,
    // 떠 있어 보이게 하는 그림자. 진하면 무거워 보여 옅게 깐다.
    shadowColor: '#2E2A26',
    shadowOpacity: currentScheme() === 'dark' ? 0.4 : 0.14,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  shadowHostGlass: {
    // 유리 위에 짙은 그림자가 겹치면 탁해 보인다
    shadowOpacity: 0.08,
  },
  row: {
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    height: TAB_BAR.height,
    paddingHorizontal: PAD,
    borderRadius: TAB_BAR.height / 2,
    backgroundColor: colors.surface,
  },
  frost: {
    backgroundColor: currentScheme() === 'dark' ? 'rgba(38,35,32,0.92)' : 'rgba(255,255,255,0.9)',
    borderWidth: 1,
    borderColor: currentScheme() === 'dark' ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.95)',
  },
  frostShine: {
    position: 'absolute',
    left: 18,
    right: 18,
    top: 0,
    height: 1,
    backgroundColor: currentScheme() === 'dark' ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,1)',
  },
  lensFrost: {
    // 선택 칸 — 판보다 한 겹 맑은 렌즈 (민트를 아주 옅게 + 흰 테두리)
    backgroundColor: currentScheme() === 'dark' ? 'rgba(93,187,168,0.22)' : 'rgba(79,166,149,0.14)',
    borderWidth: 1,
    borderColor: currentScheme() === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.9)',
  },
  rowGlass: {
    // 유리가 뒤를 그리므로 판 색을 비운다. 색을 남기면 불투명해져 안 비친다.
    backgroundColor: 'transparent',
  },
  blob: {
    position: 'absolute',
    left: PAD,
    top: 9,
    bottom: 9,
    borderRadius: 22,
    backgroundColor: colors.primarySoft,
  },
  lens: {
    position: 'absolute',
    left: PAD,
    top: 9,
    bottom: 9,
    borderRadius: 22,
    // 유리가 모서리를 넘지 않도록 잘라낸다
    overflow: 'hidden',
    // 얇은 흰 선을 둬야 렌즈의 가장자리가 보인다
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: currentScheme() === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.7)',
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    height: '100%',
  },
  label: {
    ...typography.tiny,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '600',
  },
}));
