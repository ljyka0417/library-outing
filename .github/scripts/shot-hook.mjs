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
 *   - (9회차) 앱이 지금 보는 화면 크기·안전 영역·탭바 방식·주소를 앱 저장소의 shot-debug 에 적어 둔다.
 *     촬영 스크립트가 사진마다 그 값을 읽어 기록에 남긴다 — 접고 펼 때 무엇이 바뀌는지 보려는 것.
 * 넣을 자리를 정확히 한 번 찾지 못하면 아무것도 바꾸지 않고 오류로 끝난다.
 * 스토어에 올리는 앱(EAS 빌드)은 이 스크립트를 돌리지 않으므로 이 길잡이가 들어가지 않는다.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const LAYOUT = 'app/_layout.tsx';
const HOOK = 'src/shot/useShotRoute.ts';

const hookSource = `import { useContext, useEffect, useRef } from 'react';
import { Platform, Settings, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { usePathname, useRootNavigationState, useRouter } from 'expo-router';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useNativeTabs } from '@/hooks/useNativeTabs';

/**
 * 촬영용 길잡이 (CI 전용 — .github/scripts/shot-hook.mjs 가 만든 파일).
 * 켜지면 쪽지에 적힌 화면으로 한 번 간다. 쪽지가 없으면 아무 일도 하지 않는다.
 */
export function useShotRoute(ready: boolean) {
  const router = useRouter();
  const navigationKey = useRootNavigationState()?.key;
  const done = useRef(false);

  // 지금 보는 화면 크기 · 안전 영역 · 탭바 방식 · 주소를 적어 둔다 (촬영 스크립트가 읽는다)
  const { width, height } = useWindowDimensions();
  const insets = useContext(SafeAreaInsetsContext);
  const native = useNativeTabs();
  const pathname = usePathname();
  const top = Math.round(insets?.top ?? -1);
  const right = Math.round(insets?.right ?? -1);
  const bottom = Math.round(insets?.bottom ?? -1);
  const left = Math.round(insets?.left ?? -1);
  useEffect(() => {
    const line =
      'w' + Math.round(width) + ' h' + Math.round(height) +
      ' T' + top + ' R' + right + ' B' + bottom + ' L' + left +
      ' tabs=' + (native ? 'apple' : 'ours') + ' at=' + pathname;
    // 17회차: 시험용 네이티브 조각이 적어 둔 것도 같이 적는다 —
    // bars=답을 바꾼 클래스 수/iOS 가 물어본 횟수 · compact=좁은 폭을 알린 횟수 · sw=켠 스위치(탭바/좁은 폭)
    const write = () => {
      let extra = '';
      try {
        extra =
          ' bars=' + String(Settings.get('lkBarInstalled')) + '/' + String(Settings.get('lkBarAsked')) +
          ' compact=' + String(Settings.get('lkCompactSet')) +
          ' sw=' + String(Settings.get('lkTabs') ?? '-') + '/' + String(Settings.get('lkCompact') ?? '-');
      } catch {
        // 못 읽으면 뺀다
      }
      AsyncStorage.setItem('shot-debug', line + extra).catch(() => {
        // 못 적어도 앱은 그대로 돈다
      });
    };
    write();
    const again = setTimeout(write, 6000);
    return () => clearTimeout(again);
  }, [width, height, top, right, bottom, left, native, pathname]);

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

  // 17회차: 탭바 방식을 실행할 때 붙이는 말로 바꿔 볼 수 있게 한다 (-lkTabs ours → 우리가 그린 탭바)
  const TABS = 'src/hooks/useNativeTabs.ts';
  let tabs = readFileSync(TABS, 'utf8');
  const tabsEol = tabs.includes('\r\n') ? '\r\n' : '\n';
  tabs = addAfter(tabs, 'import { Platform', ', Settings');
  tabs = addAfter(
    tabs,
    'export function useNativeTabs() {',
    tabsEol + "  if (Platform.OS === 'ios' && Settings.get('lkTabs') === 'ours') return false; // 촬영용 (CI 전용)",
  );

  mkdirSync('src/shot', { recursive: true });
  writeFileSync(TABS, tabs);
  writeFileSync(HOOK, hookSource);
  writeFileSync(LAYOUT, layout);
  process.stdout.write(`촬영용 길잡이를 넣었어요: ${HOOK} 를 만들고 ${LAYOUT} 를 고쳤어요.\n`);
} catch (e) {
  process.stderr.write(`shot-hook: ${e?.message ?? e}\n`);
  process.exit(1);
}
