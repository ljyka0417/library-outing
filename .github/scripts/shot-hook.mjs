/**
 * 촬영용 길잡이 — GitHub 의 클라우드 맥에서만 앱 소스에 끼워 넣는다. 저장소의 앱 코드는 바뀌지 않는다.
 *
 *   node .github/scripts/shot-hook.mjs          (저장소 맨 위에서)
 *
 * 왜 필요한가: 스토어 사진에는 홈만이 아니라 달곰이·내 주변·코스·마이 같은 화면이 있어야 하는데,
 * 시뮬레이터에는 손가락이 없다. 주소(libraryapp://…)로 여는 방법은 iOS 가 "라키브에서 열까요?" 하고
 * 물어보는 창에 막힌다. 그래서 "켜지면 이 화면으로 가라"는 쪽지를 앱이 읽게 한다.
 *
 * 쪽지를 두는 곳 (둘 중 하나만 있어도 된다):
 *   1) 실행할 때 붙이는 말   xcrun simctl launch <UDID> <앱> -shotRoute /chat
 *   2) 앱 저장소(AsyncStorage)의 shot-route 값
 *
 * 하는 일:
 *   - src/shot/useShotRoute.ts 를 새로 만든다
 *   - app/_layout.tsx 에 그것을 부르는 두 줄을 넣는다
 *   - (8회차) 탭바 방식을 실행할 때 붙이는 말로 바꿔 볼 수 있게 한다 — 듀오의 펼친 가로 자세에서
 *     탭바가 안 보이는 까닭을 찾으려는 것:
 *       -shotTabs tabSidebar | tabBar | automatic | ours      -shotMin off
 *     src/shot/shotFlags.ts 를 만들고, app/(tabs)/_layout.tsx 와 src/hooks/useNativeTabs.ts 에서 그 값을 읽게 한다.
 *     붙이는 말이 없으면 앱은 저장소의 코드와 똑같이 움직인다.
 * 넣을 자리를 정확히 한 번 찾지 못하면 아무것도 바꾸지 않고 오류로 끝난다.
 * 스토어에 올리는 앱(EAS 빌드)은 이 스크립트를 돌리지 않으므로 이 길잡이가 들어가지 않는다.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const LAYOUT = 'app/_layout.tsx';
const HOOK = 'src/shot/useShotRoute.ts';
const TABS = 'app/(tabs)/_layout.tsx';
const NATIVE = 'src/hooks/useNativeTabs.ts';
const FLAGS = 'src/shot/shotFlags.ts';

const flagsSource = `import { Platform, Settings } from 'react-native';

/**
 * 촬영용 스위치 (CI 전용 — .github/scripts/shot-hook.mjs 가 만든 파일).
 * 실행할 때 붙인 말을 읽는다. 붙인 말이 없으면 빈 글자라서 앱은 원래대로 움직인다.
 */
function read(key: string): string {
  if (Platform.OS !== 'ios') return '';
  try {
    const value: unknown = Settings.get(key);
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

/** -shotTabs tabSidebar | tabBar | automatic | ours */
export const SHOT_TABS = read('shotTabs');
/** -shotMin off */
export const SHOT_MIN = read('shotMin');

/** 넓으면 사이드바로 바뀌기 — 원래 값은 true */
export function shotSidebarAdaptable(): boolean | undefined {
  if (SHOT_TABS === 'tabBar') return false;
  if (SHOT_TABS === 'automatic') return undefined;
  return true;
}

/** 스크롤하면 작아지기 — 원래 값은 onScrollDown */
export function shotMinimize(): 'onScrollDown' | undefined {
  return SHOT_MIN === 'off' ? undefined : 'onScrollDown';
}
`;

const hookSource = `import { useEffect, useRef } from 'react';
import { Platform, Settings } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRootNavigationState, useRouter } from 'expo-router';

/**
 * 촬영용 길잡이 (CI 전용 — .github/scripts/shot-hook.mjs 가 만든 파일).
 * 켜지면 쪽지에 적힌 화면으로 한 번 간다. 쪽지가 없으면 아무 일도 하지 않는다.
 */
export function useShotRoute(ready: boolean) {
  const router = useRouter();
  const navigationKey = useRootNavigationState()?.key;
  const done = useRef(false);

  useEffect(() => {
    if (!ready || !navigationKey || done.current) return;
    done.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      let route: string | null = null;
      try {
        if (Platform.OS === 'ios' && Settings && typeof Settings.get === 'function') {
          const fromLaunch: unknown = Settings.get('shotRoute');
          if (typeof fromLaunch === 'string' && fromLaunch.startsWith('/')) route = fromLaunch;
        }
      } catch {
        // 실행할 때 붙인 말을 못 읽으면 저장소를 본다
      }
      if (!route) {
        try {
          const stored = await AsyncStorage.getItem('shot-route');
          if (stored && stored.startsWith('/')) route = stored;
        } catch {
          // 쪽지가 없는 것으로 친다
        }
      }
      if (!route || route === '/') return;
      const to = route;
      // 첫 화면이 자리를 잡은 뒤에 간다
      timer = setTimeout(() => {
        try {
          router.navigate(to as never);
        } catch {
          // 못 가면 그대로 둔다
        }
      }, 1500);
    })();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [ready, navigationKey, router]);
}
`;

/** find 가 정확히 한 번 있을 때만 put 으로 바꾼다 */
function replaceOnce(source, find, put) {
  const count = source.split(find).length - 1;
  if (count !== 1) throw new Error(`'${find}' 가 ${count} 번 나와요 (한 번이어야 해요)`);
  return source.replace(find, () => put);
}

/** find 가 정확히 한 번 있을 때만 그 뒤에 add 를 붙인다 */
function addAfter(source, find, add) {
  const count = source.split(find).length - 1;
  if (count !== 1) throw new Error(`'${find}' 가 ${count} 번 나와요 (한 번이어야 해요)`);
  return source.replace(find, () => `${find}${add}`);
}

try {
  let layout = readFileSync(LAYOUT, 'utf8');
  if (layout.includes('useShotRoute')) throw new Error('이미 들어가 있어요');
  const eol = layout.includes('\r\n') ? '\r\n' : '\n';
  layout = addAfter(
    layout,
    "import { FavoritePopupHost } from '@/components/FavoritePopup';",
    `${eol}import { useShotRoute } from '@/shot/useShotRoute';`,
  );
  layout = addAfter(layout, '  const pathname = usePathname();', `${eol}  useShotRoute(hydrated);`);

  // 탭바 방식 스위치
  let tabs = readFileSync(TABS, 'utf8');
  const tabsEol = tabs.includes('\r\n') ? '\r\n' : '\n';
  tabs = addAfter(
    tabs,
    "import { LayoutWidth, SIDEBAR_DOCK, navKind } from '@/hooks/useLayout';",
    `${tabsEol}import { shotMinimize, shotSidebarAdaptable } from '@/shot/shotFlags';`,
  );
  tabs = replaceOnce(
    tabs,
    `      minimizeBehavior="onScrollDown"${tabsEol}      sidebarAdaptable${tabsEol}`,
    `      minimizeBehavior={shotMinimize()}${tabsEol}      sidebarAdaptable={shotSidebarAdaptable()}${tabsEol}`,
  );
  let native = readFileSync(NATIVE, 'utf8');
  const nativeEol = native.includes('\r\n') ? '\r\n' : '\n';
  native = addAfter(
    native,
    "import { Platform } from 'react-native';",
    `${nativeEol}import { SHOT_TABS } from '@/shot/shotFlags';`,
  );
  native = replaceOnce(native, '  return IOS_LIQUID;', "  return IOS_LIQUID && SHOT_TABS !== 'ours';");

  mkdirSync('src/shot', { recursive: true });
  writeFileSync(HOOK, hookSource);
  writeFileSync(FLAGS, flagsSource);
  writeFileSync(LAYOUT, layout);
  writeFileSync(TABS, tabs);
  writeFileSync(NATIVE, native);
  process.stdout.write(
    `촬영용 길잡이를 넣었어요: ${HOOK} · ${FLAGS} 를 만들고 ${LAYOUT} · ${TABS} · ${NATIVE} 를 고쳤어요.\n`,
  );
} catch (e) {
  process.stderr.write(`shot-hook: ${e?.message ?? e}\n`);
  process.exit(1);
}
