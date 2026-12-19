#!/bin/bash
#
# 아이폰 듀오 스크린샷 + 진단. GitHub 의 클라우드 맥에서만 돈다 (.github/workflows/duo-screenshots.yml).
#
#   duo-shots.sh prepare
#       글자 읽기 도구를 만들고, 빌드한 앱의 상태를 적는다.
#   duo-shots.sh device <라벨> <기기 이름> <런타임 글자> [inner]
#       그 시뮬레이터를 켜고 앱을 깔아 실행해 본다. 앱이 살아 있는지, 화면에 무엇이 보이는지,
#       죽었다면 왜 죽었는지를 적는다. inner 를 붙이면 접는 기기의 두 화면(바깥·안쪽)을 다 찍는다.
#   duo-shots.sh signed <라벨> <기기 이름> <런타임 글자>
#       앞에서 앱이 죽었는데 까닭이 화면 방식(UIScene)이 아닐 때만: 서명을 붙여 다시 해 본다.
#   duo-shots.sh foldinfo
#       접기·펼치기를 명령으로 할 수 있는지 — simctl 명령 목록, 도구 안의 낱말, 기기 종류 설정을 적는다.
#   duo-shots.sh explore
#       시뮬레이터 앱을 띄워 메뉴와 창의 단추에서 접기·펼치기를 찾아보고, 찾으면 눌러 본다.
#   duo-shots.sh tools
#       접기·펼치기 도구 둘(hinge-sim.m · hinge-host.m)을 만든다.
#   duo-shots.sh shoot <라벨> <기기 이름> <런타임 글자>…
#       스토어 사진을 찍는다 — 화면마다 앱을 다시 켜서, 접힌 채로 바깥 화면을, 펼쳐서 안쪽 화면을.
#       앞의 런타임에서 펼치기가 안 되면 다음 런타임으로 넘어간다.
#   duo-shots.sh shotverdict
#       바깥·안쪽 사진이 다 찍혔으면 성공, 아니면 실패로 끝낸다.
#   duo-shots.sh verdict <라벨>…
#       그 라벨의 기기 모두에서 앱이 떠 있었으면 성공, 하나라도 아니면 실패로 끝낸다.
#   duo-shots.sh lognote <제목> <기록 파일>
#       실패한 단계(prebuild·빌드)의 기록에서 오류 줄과 끝부분을 주석으로 남긴다.
#
# 환경 변수: APP_PATH (빌드한 .app), BUNDLE_ID
#
# - 키를 쓰지 않는다. 이 저장소는 공개라 기록도 공개된다.
# - 실행 기록(로그)과 사진 묶음은 로그인해야 보인다. 그래서 알아낸 것은 주석(annotation)으로도 남긴다 —
#   주석은 누구나 볼 수 있다. 주석은 한 단계에 종류마다 10개까지라, 기기마다 단계를 나눠 부른다.
# - 맥 기본 bash(3.2)에서 돈다. 연관 배열 같은 새 문법을 쓰지 않는다.
# - 어느 명령이 실패해도 끝까지 간다. 실패는 적어 두기만 한다.

cd "$(dirname "$0")/../.." || exit 1
HERE=".github/scripts"
mkdir -p shots
TMP="${RUNNER_TEMP:-/tmp}"
OCR="$TMP/duo-ocr"
HINGE_SIM="$TMP/duo-hinge-sim"
HINGE_HOST="$TMP/duo-hinge-host"
STATUS="shots/status.txt"
PB="${PLISTBUDDY:-/usr/libexec/PlistBuddy}"
BUNDLE_ID="${BUNDLE_ID:-com.libraryouting.app}"
APP_PATH="${APP_PATH:-}"
NL=$'\n'
SNAPPED=""
PID=""
LAUNCHED=""

# note 종류 제목 내용 — 여러 줄을 주석 하나로. 제목에는 쉼표·쌍점을 쓰지 않는다.
note() {
  local body
  printf '== [%s] %s ==\n%s\n\n' "$1" "$2" "$3" >> shots/notes.txt
  body=$(printf '%s' "$3" | LC_ALL=C head -c 3500 | LC_ALL=C sed 's/%/%25/g' | LC_ALL=C awk '{printf "%s%%0A", $0}')
  echo "::$1 title=$2::$body"
}

# limit 초 명령… — 맥에는 timeout 명령이 없다
limit() {
  local secs="$1"
  shift
  perl -e 'alarm shift; exec { $ARGV[0] } @ARGV or exit 127' "$secs" "$@"
}

# 여러 줄을 한 줄로
flat() {
  tr '\n\t' '  ' | tr -s ' '
}

# ver 패키지이름 — 설치된 판
ver() {
  node -p "require('$1/package.json').version" 2>/dev/null || echo "?"
}

# pick 기기이름 런타임글자 — 시뮬레이터 UDID (없으면 빈 줄)
pick() {
  xcrun simctl list devices available -j 2>/dev/null | node "$HERE/sim-tools.mjs" pick "$1" "$2" 2>/dev/null
}

# boot UDID — 켜질 때까지 기다린다. 처음 켤 때는 7분쯤 걸린다 (4회차에서 확인)
boot() {
  xcrun simctl shutdown all >/dev/null 2>&1
  limit 900 xcrun simctl boot "$1" >/dev/null 2>&1
  limit 900 xcrun simctl bootstatus "$1" -b >/dev/null 2>&1
  # 스토어 사진처럼: 9:41, 배터리 가득
  xcrun simctl status_bar "$1" override --time "9:41" --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 >/dev/null 2>&1
}

# launch UDID [옵션…] — 앱을 켠다. simctl 이 한 말은 LAUNCHED 에, 프로세스 번호는 PID 에 담는다.
# (PID 를 밖에서 써야 하니 $( ) 안에서 부르지 않는다)
launch() {
  local udid="$1" out rc
  shift
  out=$(limit 90 xcrun simctl launch "$@" "$udid" "$BUNDLE_ID" 2>&1)
  rc=$?
  PID=$(printf '%s\n' "$out" | sed -n 's/^.*: \([0-9][0-9]*\)[[:space:]]*$/\1/p' | tail -1)
  LAUNCHED="exit $rc $(printf '%s' "$out" | tail -1 | cut -c1-200)"
  return $rc
}

# alive UDID — 이 시뮬레이터에서 우리 앱이 돌고 있나. 시뮬레이터 앱은 맥의 프로세스로 뜬다.
alive() {
  if [ -n "$PID" ] && ps -p "$PID" >/dev/null 2>&1; then
    echo "예"
  elif pgrep -f "$1/data/Containers/Bundle/Application/[^/]*/[^/]*\.app/" >/dev/null 2>&1; then
    echo "예"
  else
    echo "아니오"
  fi
}

# snap UDID 파일앞머리 화면번호… — 찍은 파일 이름을 SNAPPED 에 담는다. 화면번호 "-" 는 화면을 고르지 않는다.
# 듀오는 화면이 둘이라 번호로 골라야 한다: 1 = 바깥(1398x2034), 3 = 안쪽(2007x2853)
snap() {
  local udid="$1" prefix="$2" d f
  shift 2
  SNAPPED=""
  for d in "$@"; do
    if [ "$d" = "-" ]; then
      f="$prefix.png"
      limit 60 xcrun simctl io "$udid" screenshot "$f" >/dev/null 2>&1
    else
      f="$prefix-d$d.png"
      limit 60 xcrun simctl io "$udid" screenshot --display="$d" "$f" >/dev/null 2>&1
    fi
    if [ -s "$f" ]; then SNAPPED="$SNAPPED $f"; fi
  done
}

# 방금 찍은 사진들에 무엇이 보이나 — 한 장에 한 줄
read_shots() {
  if [ -z "$SNAPPED" ]; then
    echo "(사진을 못 찍음)"
    return
  fi
  if [ -x "$OCR" ]; then
    # shellcheck disable=SC2086
    limit 240 "$OCR" $SNAPPED 2>&1 | tee -a shots/ocr.txt | LC_ALL=en_US.UTF-8 cut -c1-240
  else
    # shellcheck disable=SC2086
    ls -l $SNAPPED | awk '{print $NF " " $5 " 바이트 (글자 읽기 도구 없음)"}'
  fi
}

cmd_prepare() {
  : > "$STATUS"
  : > shots/ocr.txt
  if limit 600 swiftc -O "$HERE/ocr.swift" -o "$OCR" > shots/ocr-build.txt 2>&1; then
    echo "글자 읽기 도구를 만들었어요."
  else
    note warning "글자 읽기 도구를 못 만듦" "$(tail -20 shots/ocr-build.txt)"
  fi

  local plist="$APP_PATH/Info.plist" exe delegate
  exe=$("$PB" -c "Print CFBundleExecutable" "$plist" 2>&1)
  delegate=$(ls ios/*/AppDelegate.swift 2>/dev/null | head -1)
  note notice "빌드한 앱" "경로 $APP_PATH
실행 파일 $exe — $(file -b "$APP_PATH/$exe" 2>&1 | cut -c1-140)
버전 $("$PB" -c "Print CFBundleShortVersionString" "$plist" 2>&1) / 가장 낮은 iOS $("$PB" -c "Print MinimumOSVersion" "$plist" 2>&1) / SDK $("$PB" -c "Print DTSDKName" "$plist" 2>&1) / Xcode $("$PB" -c "Print DTXcode" "$plist" 2>&1)
패키지 expo $(ver expo) / expo-modules-core $(ver expo-modules-core) / expo-build-properties $(ver expo-build-properties) / expo-router $(ver expo-router) / react-native $(ver react-native)
아이콘 메뉴 보정(patches/) — 들어간 곳 $(cat node_modules/expo-quick-actions/ios/AppDelegate.swift node_modules/expo-quick-actions/ios/ExpoQuickActionsModule.swift 2>/dev/null | grep -c 'hasQuickActionListener') 곳 (4 곳이어야 한다)
새 화면 방식(UIScene) 설정 — Info.plist 의 UIApplicationSceneManifest: $("$PB" -c "Print UIApplicationSceneManifest" "$plist" 2>&1 | flat | cut -c1-360)
새 화면 방식(UIScene) 코드 — AppDelegate 에 ExpoReactNativeFactoryProvider $(grep -c 'ExpoReactNativeFactoryProvider' "$delegate" 2>/dev/null) 곳 / 예전 방식 창 만들기 $(grep -c 'UIWindow(frame' "$delegate" 2>/dev/null) 곳
화면 방향 $("$PB" -c "Print UISupportedInterfaceOrientations" "$plist" 2>&1 | flat)
main.jsbundle $(ls -l "$APP_PATH/main.jsbundle" 2>&1 | awk '{print $5}') 바이트 / 프레임워크 $(ls "$APP_PATH/Frameworks" 2>/dev/null | flat)
서명 $(codesign -dv "$APP_PATH" 2>&1 | head -6 | flat | cut -c1-420)
아이폰 시뮬레이터 $(xcrun simctl list devices available 2>&1 | grep -E -- '^-- |iPhone' | flat | cut -c1-700)"
}

# cmd_device 라벨 기기이름 런타임글자 [inner] [앱 경로]
cmd_device() {
  local label="$1" name="$2" runtime="$3" mode="${4:-}" app="${5:-$APP_PATH}"
  local udid
  udid=$(pick "$name" "$runtime")
  if [ -z "$udid" ]; then
    # 그 iOS 판에 그 기기가 없으면 이름만으로 고른다 (5회차: iOS 27.1 에는 듀오만 있어서 비교 기기를 못 찾았다)
    udid=$(pick "$name" "")
    if [ -n "$udid" ]; then runtime="$runtime 에는 없어서 다른 iOS 판"; fi
  fi
  if [ -z "$udid" ]; then
    note warning "$label 기기 없음" "'$name' ($runtime) 시뮬레이터를 찾지 못했어요."
    echo "$label 기기없음" >> "$STATUS"
    return 0
  fi
  local displays="-"
  if [ "$mode" = "inner" ]; then displays="1 3"; fi
  local exe
  exe=$("$PB" -c "Print CFBundleExecutable" "$app/Info.plist" 2>/dev/null)
  local R="기기 $name / $runtime / $udid$NL"
  local out rc a1 a2 a3 a4

  boot "$udid"
  xcrun simctl uninstall "$udid" "$BUNDLE_ID" >/dev/null 2>&1
  out=$(limit 300 xcrun simctl install "$udid" "$app" 2>&1)
  rc=$?
  R="${R}설치 exit $rc $(printf '%s' "$out" | tail -2 | flat | cut -c1-300)$NL"
  # 위치 권한을 미리 허락하고, 위치를 서울시청으로 둔다
  xcrun simctl privacy "$udid" grant location "$BUNDLE_ID" >/dev/null 2>&1
  xcrun simctl location "$udid" set 37.5663,126.9779 >/dev/null 2>&1

  # 1) 처음 켰을 때 — 첫 안내 화면이 나오는 게 정상이다
  local mark="$TMP/mark-$label" started
  touch "$mark"
  sleep 1
  started=$(date '+%Y-%m-%d %H:%M:%S')
  launch "$udid" --stdout="$PWD/shots/$label-stdout.txt" --stderr="$PWD/shots/$label-stderr.txt"
  if [ -z "$PID" ]; then
    R="${R}실행(앱이 찍는 글자 받기 포함) $LAUNCHED$NL"
    launch "$udid"
  fi
  R="${R}실행 $LAUNCHED$NL"
  sleep 3
  a1=$(alive "$udid")
  sleep 7
  a2=$(alive "$udid")
  sleep 12
  a3=$(alive "$udid")
  R="${R}앱이 살아 있나 — 3초 뒤 $a1 / 10초 뒤 $a2 / 22초 뒤 $a3$NL"
  snap "$udid" "shots/$label-1-first" $displays
  R="${R}[처음 켠 화면]$NL$(read_shots)$NL"

  # 앱이 어디까지 갔나 — 앱 저장소 폴더가 생겼으면 화면 코드(JS)까지 돈 것이다
  local data made=0 store="없음"
  data=$(xcrun simctl get_app_container "$udid" "$BUNDLE_ID" data 2>/dev/null)
  if [ -n "$data" ] && [ -d "$data" ]; then
    made=$(find "$data" -type f 2>/dev/null | wc -l | tr -d ' ')
    if [ -d "$data/Library/Application Support/$BUNDLE_ID/RCTAsyncLocalStorage_V1" ]; then store="있음"; fi
  fi
  R="${R}앱이 만든 파일 $made 개 / 앱 저장소 폴더 $store$NL"

  # 2) 첫 안내를 본 것으로 해 두고 다시 켠다 — 홈 화면이 나와야 한다.
  #    앱은 "안내를 봤다"는 표시를 기기 저장소(AsyncStorage)에 둔다. 그 파일을 미리 써 넣는다.
  #    (주소로 여는 방법은 "Open in 라키브?" 확인 창에 막혀서 쓰지 않는다)
  xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
  if [ -n "$data" ] && [ -d "$data" ]; then
    local dir="$data/Library/Application Support/$BUNDLE_ID/RCTAsyncLocalStorage_V1"
    mkdir -p "$dir"
    printf '%s' '{"library-outing-store":"{\"state\":{\"hasSeenOnboarding\":true},\"version\":0}"}' > "$dir/manifest.json"
  fi
  launch "$udid"
  sleep 25
  a4=$(alive "$udid")
  snap "$udid" "shots/$label-2-home" $displays
  R="${R}[첫 안내를 건너뛰고 다시 켠 화면] 실행 $LAUNCHED / 앱이 살아 있나 $a4$NL$(read_shots)$NL"
  note notice "$label 결과" "$R"
  echo "$label 처음=$a3 홈=$a4" >> "$STATUS"

  # 3) 죽었다면 왜 — 죽은 기록(.ips)과 기기 로그
  local rep="" f count=0
  while IFS= read -r f; do
    if grep -q "$BUNDLE_ID" "$f" 2>/dev/null; then
      count=$((count + 1))
      if [ -z "$rep" ]; then rep="$f"; fi
    fi
  done < <(find "$HOME/Library/Logs/DiagnosticReports" -type f -newer "$mark" 2>/dev/null)
  if [ -n "$rep" ]; then
    cp "$rep" "shots/$label-crash.ips"
    note error "$label 앱이 죽은 기록" "기록 $count 개 가운데 하나 — $(basename "$rep")$NL$(node "$HERE/sim-tools.mjs" crash "$rep" 2>&1)"
  fi
  limit 300 xcrun simctl spawn "$udid" log show --start "$started" --style compact \
    --predicate "eventMessage CONTAINS \"$BUNDLE_ID\" OR process == \"$exe\"" 2>&1 | tail -6000 > "shots/$label-log.txt"
  local scene_lines death_lines
  scene_lines=$(LC_ALL=C grep -a -i -E 'scene' "shots/$label-log.txt" | LC_ALL=C grep -a -i -E 'life|requir|adopt|assert' | tail -4 | LC_ALL=C cut -c1-330)
  death_lines=$(LC_ALL=C grep -a -i -E 'exit|terminat|crash|abort|signal|denied|fatal|exception|not allowed|assert' "shots/$label-log.txt" | tail -10 | LC_ALL=C cut -c1-230)
  note notice "$label 로그" "화면 방식(scene)을 말하는 줄$NL$scene_lines${NL}죽음·오류와 관련된 줄$NL$death_lines${NL}앱이 찍은 글자의 끝$NL$(tail -c 500 "shots/$label-stderr.txt" 2>/dev/null)"

  # 4) 접는 기기: 화면(디스플레이) 목록과 상태만 적어 둔다.
  #    5회차에서 화면 전원(screenConfig power)을 켜고 꺼 봤지만 안쪽 화면은 계속 까맸고, 그 뒤로는
  #    바깥 화면 사진까지 까매졌다. 그래서 여기서는 건드리지 않는다 — 접기·펼치기는 explore 에서 찾는다.
  if [ "$mode" = "inner" ]; then
    limit 60 xcrun simctl io "$udid" enumerate > "shots/$label-io.txt" 2>&1
    note notice "$label 화면 목록" "$(LC_ALL=C grep -a -i -E 'screen|display|power|class|port|size|scale|state' "shots/$label-io.txt" | head -70 | LC_ALL=C cut -c1-150)"
  fi
  return 0
}

cmd_signed() {
  local label="$1" name="$2" runtime="$3"
  if ! grep -q "아니오" "$STATUS" 2>/dev/null; then
    echo "앱이 죽은 기기가 없어서 건너뛰어요."
    return 0
  fi
  if cat shots/*-crash.ips shots/*-log.txt 2>/dev/null | LC_ALL=C grep -a -i -E 'scene' | LC_ALL=C grep -a -i -q -E 'life|requir|adopt'; then
    echo "죽은 까닭이 화면 방식(UIScene)으로 보여서, 서명 시험은 건너뛰어요."
    return 0
  fi
  local dir="$TMP/signed" app fw
  mkdir -p "$dir"
  cp -R "$APP_PATH" "$dir/"
  app="$dir/$(basename "$APP_PATH")"
  : > shots/sign.txt
  if [ -d "$app/Frameworks" ]; then
    while IFS= read -r fw; do
      codesign --force --sign - --timestamp=none "$fw" >> shots/sign.txt 2>&1
    done < <(find "$app/Frameworks" -maxdepth 1 \( -name '*.framework' -o -name '*.dylib' \))
  fi
  codesign --force --sign - --timestamp=none "$app" >> shots/sign.txt 2>&1
  note notice "$label 서명 붙이기" "exit $? $(tail -4 shots/sign.txt | flat | cut -c1-300)$NL$(codesign -dv "$app" 2>&1 | head -6 | flat | cut -c1-300)"
  cmd_device "$label" "$name" "$runtime" "" "$app"
}

# click_menu 메뉴 항목 [아래 항목]
click_menu() {
  if [ -n "${3:-}" ]; then
    limit 30 osascript -e "tell application \"System Events\" to tell process \"Simulator\" to click menu item \"$3\" of menu 1 of menu item \"$2\" of menu 1 of menu bar item \"$1\" of menu bar 1" 2>&1
  else
    limit 30 osascript -e "tell application \"System Events\" to tell process \"Simulator\" to click menu item \"$2\" of menu 1 of menu bar item \"$1\" of menu bar 1" 2>&1
  fi
}

# fold_words 제목 파일 — 도구 안에 접힘과 관련된 낱말이 있나 (명령 이름·메뉴 이름의 단서)
fold_words() {
  local found
  if [ ! -f "$2" ]; then
    note notice "$1" "파일 없음 — $2"
    return
  fi
  found=$(limit 180 strings -a "$2" 2>/dev/null | LC_ALL=C grep -a -i -E 'fold|hinge|posture|clamshell' | LC_ALL=C grep -a -v -i -E 'folder|scaffold|manifold|twofold|threefold' | LC_ALL=C sort -u | head -60 | LC_ALL=C cut -c1-110)
  note notice "$1" "$2$NL${found:-(그런 낱말이 없음)}"
}

# 접기·펼치기를 명령으로 할 수 있는지 — 사진은 찍지 않고 적어 두기만 한다
cmd_foldinfo() {
  local udid dev simapp bundle f
  udid=$(pick "iPhone Duo" "iOS-27-2")
  if [ -z "$udid" ]; then udid=$(pick "iPhone Duo" ""); fi
  dev=$(xcode-select -p 2>/dev/null)
  simapp="$dev/Applications/Simulator.app"

  # 1) simctl 에 어떤 명령이 있나
  xcrun simctl help > shots/simctl-help.txt 2>&1
  note notice "simctl 명령 목록" "$(LC_ALL=C awk '/^[[:space:]]+[a-z_]+[[:space:]]/ {print $1}' shots/simctl-help.txt | flat | cut -c1-1500)"
  if [ -n "$udid" ]; then
    xcrun simctl io "$udid" > shots/simctl-io-help.txt 2>&1
    note notice "simctl io 도움말" "$(LC_ALL=C grep -a -v -E '^[[:space:]]*$' shots/simctl-io-help.txt | LC_ALL=C cut -c1-200 | head -70)"
    xcrun simctl ui "$udid" > shots/ui-help.txt 2>&1
    note notice "simctl ui 선택지" "$(LC_ALL=C grep -a -E '^    [a-z_]+' shots/ui-help.txt | flat | cut -c1-900)"
  fi

  # 2) 도구 안의 낱말
  fold_words "접힘 낱말 simctl" "$(xcrun -f simctl 2>/dev/null)"
  fold_words "접힘 낱말 시뮬레이터 앱" "$simapp/Contents/MacOS/Simulator"
  fold_words "접힘 낱말 CoreSimulator" "/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator"
  fold_words "접힘 낱말 SimulatorKit" "$dev/Library/PrivateFrameworks/SimulatorKit.framework/SimulatorKit"

  # 3) 기기 종류의 설정에 접힘·화면 이야기가 있나
  bundle=$(xcrun simctl list devicetypes -j 2>/dev/null | node "$HERE/sim-tools.mjs" typepath "iPhone Duo" 2>/dev/null)
  {
    echo "묶음 $bundle"
    ls "$bundle/Contents/Resources" 2>&1 | flat
    echo
    for f in profile.plist capabilities.plist; do
      echo "-- $f"
      plutil -p "$bundle/Contents/Resources/$f" 2>&1
    done
  } > shots/devicetype.txt 2>&1
  note notice "듀오 기기 종류 설정" "$(head -3 shots/devicetype.txt | cut -c1-400)$NL$(LC_ALL=C grep -a -i -E 'fold|hinge|posture|angle|display|screen|chrome|flex' shots/devicetype.txt | head -45 | LC_ALL=C cut -c1-150)"
  return 0
}

cmd_explore() {
  local udid out rc
  udid=$(pick "iPhone Duo" "iOS-27-2")
  if [ -z "$udid" ]; then udid=$(pick "iPhone Duo" ""); fi
  if [ -z "$udid" ]; then
    echo "듀오 시뮬레이터가 없어요."
    return 0
  fi
  if ! xcrun simctl list devices 2>/dev/null | grep "$udid" | grep -q Booted; then boot "$udid"; fi

  # 1) 시뮬레이터 앱을 띄운다. 5회차에서는 뜨지 않았는데 오류를 버려서 까닭을 몰랐다 —
  #    이번에는 지금 쓰는 Xcode 안의 경로로 열고, 떴는지까지 적는다.
  local dev simapp opened=""
  dev=$(xcode-select -p 2>/dev/null)
  simapp="$dev/Applications/Simulator.app"
  if [ -d "$simapp" ]; then opened="앱 경로 $simapp (있음)$NL"; else opened="앱 경로 $simapp (없음)$NL"; fi
  out=$(open -a "$simapp" --args -CurrentDeviceUDID "$udid" 2>&1)
  rc=$?
  opened="${opened}열기 exit $rc $(printf '%s' "$out" | flat | cut -c1-300)$NL"
  sleep 25
  if ! pgrep -f 'Simulator.app/Contents/MacOS/Simulator' >/dev/null 2>&1; then
    out=$(open "$simapp" 2>&1)
    rc=$?
    opened="${opened}다시 열기 exit $rc $(printf '%s' "$out" | flat | cut -c1-300)$NL"
    sleep 25
  fi
  opened="${opened}떠 있는 시뮬레이터 앱 $(pgrep -lf 'Simulator.app/Contents/MacOS/Simulator' 2>&1 | flat | cut -c1-300)$NL"
  limit 30 osascript -e 'tell application "Simulator" to activate' >/dev/null 2>&1
  sleep 5
  opened="${opened}화면에 보이는 앱 $(limit 30 osascript -e 'tell application "System Events" to get name of every process whose background only is false' 2>&1 | flat | cut -c1-400)$NL"

  # 2) 메뉴 이름을 읽는다
  limit 120 osascript > shots/simulator-menus.tsv 2> shots/simulator-menus-error.txt <<'APPLESCRIPT'
tell application "System Events"
  tell process "Simulator"
    set out to ""
    repeat with m in menu bar items of menu bar 1
      set mName to (name of m as text)
      try
        repeat with i in menu items of menu 1 of m
          try
            set iName to (name of i as text)
            set out to out & mName & tab & iName & linefeed
            try
              repeat with j in menu items of menu 1 of i
                try
                  set out to out & mName & tab & iName & tab & (name of j as text) & linefeed
                end try
              end repeat
            end try
          end try
        end repeat
      end try
    end repeat
    return out
  end tell
end tell
APPLESCRIPT
  local menus
  menus=$(awk -F'\t' 'NF>=2 { v = $2; if (NF > 2) v = $2 " > " $3; if (!($1 in a)) { n++; order[n] = $1 }; a[$1] = a[$1] " / " v } END { for (k = 1; k <= n; k++) print order[k] " —" a[order[k]] }' shots/simulator-menus.tsv | LC_ALL=C cut -c1-2600)
  note notice "시뮬레이터 앱 메뉴" "$opened$menus$NL$(head -c 400 shots/simulator-menus-error.txt)"

  # 3) 창에 달린 단추를 읽는다 (창 > 그 안의 것 > 또 그 안의 것, 두 겹까지)
  limit 120 osascript > shots/simulator-window.txt 2> shots/simulator-window-error.txt <<'APPLESCRIPT'
tell application "System Events"
  tell process "Simulator"
    set out to ""
    repeat with w in windows
      try
        set out to out & "창: " & (name of w as text) & linefeed
      end try
      try
        repeat with e in (UI elements of w)
          set d to ""
          try
            set d to d & (role of e as text)
          end try
          try
            set d to d & " / " & (description of e as text)
          end try
          try
            set d to d & " / " & (title of e as text)
          end try
          set out to out & "  " & d & linefeed
          try
            repeat with b in (UI elements of e)
              set d2 to ""
              try
                set d2 to d2 & (role of b as text)
              end try
              try
                set d2 to d2 & " / " & (description of b as text)
              end try
              try
                set d2 to d2 & " / " & (title of b as text)
              end try
              try
                set d2 to d2 & " / " & (help of b as text)
              end try
              set out to out & "    " & d2 & linefeed
            end repeat
          end try
        end repeat
      end try
    end repeat
    return out
  end tell
end tell
APPLESCRIPT
  note notice "시뮬레이터 창의 단추" "$(head -c 2800 shots/simulator-window.txt)$NL$(head -c 400 shots/simulator-window-error.txt)"
  defaults read com.apple.iphonesimulator > shots/simulator-defaults.txt 2>&1
  note notice "시뮬레이터 앱 설정" "$(LC_ALL=C grep -a -v -E '^[[:space:]]*$' shots/simulator-defaults.txt | head -60 | LC_ALL=C cut -c1-160)"

  # 4) 접기·펼치기로 보이는 메뉴·단추가 있으면 눌러 보고, 두 화면이 어떻게 바뀌는지 본다
  local T="" m i s n=0
  xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
  launch "$udid"
  sleep 15
  snap "$udid" "shots/explore-0-before" 1 3
  T="${T}[누르기 전] 앱이 살아 있나 $(alive "$udid")$NL$(read_shots)$NL"
  while IFS=$'\t' read -r m i s <&3; do
    if [ -z "$m" ] || [ -z "$i" ]; then continue; fi
    n=$((n + 1))
    T="${T}[메뉴 $m > $i${s:+ > $s}] $(click_menu "$m" "$i" "$s" | flat | cut -c1-160)$NL"
    sleep 8
    snap "$udid" "shots/explore-$n" 1 3
    T="${T}$(read_shots)$NL"
  done 3< <(node "$HERE/sim-tools.mjs" menu-candidates shots/simulator-menus.tsv 2>/dev/null)
  if LC_ALL=C grep -a -i -q -E 'fold|hinge|posture' shots/simulator-window.txt 2>/dev/null; then
    n=$((n + 1))
    limit 60 osascript > shots/explore-click.txt 2>&1 <<'APPLESCRIPT'
tell application "System Events"
  tell process "Simulator"
    repeat with w in windows
      repeat with e in (UI elements of w)
        repeat with b in (UI elements of e)
          set t to ""
          try
            set t to t & (description of b as text)
          end try
          try
            set t to t & " " & (title of b as text)
          end try
          try
            set t to t & " " & (help of b as text)
          end try
          if t contains "fold" or t contains "hinge" or t contains "posture" then
            click b
            return "눌렀음: " & t
          end if
        end repeat
      end repeat
    end repeat
    return "누를 단추를 못 찾음"
  end tell
end tell
APPLESCRIPT
    out=$(cat shots/explore-click.txt 2>/dev/null)
    T="${T}[창의 단추] $(printf '%s' "$out" | flat | cut -c1-200)$NL"
    sleep 8
    snap "$udid" "shots/explore-$n" 1 3
    T="${T}$(read_shots)$NL"
  fi
  if [ "$n" = "0" ]; then T="${T}접기·펼치기로 보이는 메뉴나 단추를 찾지 못했어요.$NL"; fi
  note notice "접기·펼치기 눌러 보기" "$T"

  # 맥 화면 전체 — 시뮬레이터 창이 어떻게 생겼는지 보려고
  limit 60 screencapture -x shots/host-screen.png >/dev/null 2>&1
  if [ -s shots/host-screen.png ] && [ -x "$OCR" ]; then
    note notice "맥 화면에 보이는 글자" "$(limit 180 "$OCR" shots/host-screen.png 2>&1 | LC_ALL=en_US.UTF-8 cut -c1-1200)"
  fi
  limit 30 osascript -e 'tell application "Simulator" to quit' >/dev/null 2>&1
  return 0
}

# ───────────────────────── 7회차: 접기·펼치기와 스토어 사진 ─────────────────────────
#
# simctl 에는 접기·펼치기 명령이 없다. 그래서 경첩 각도 신호를 직접 보내는 작은 도구 둘을 만들어 쓴다.
#   A) hinge-sim.m  — 시뮬레이터 안에서 보낸다 (xcrun simctl spawn)
#   B) hinge-host.m — 맥에서 시뮬레이터의 HID 창구로 보낸다
# 접힌 채로는 안쪽 화면이 꺼져 있어 사진이 까맣다 (5회차에서 본 것). 펼치면 안쪽이 켜지고 바깥이 꺼진다.

# bright 파일 — 사진의 평균 밝기 0~255. 못 재면 -1
bright() {
  local b=""
  if [ -s "$1" ] && [ -x "$OCR" ]; then
    b=$(limit 60 "$OCR" --light "$1" 2>/dev/null | awk '{print $NF}' | head -1)
  fi
  case "$b" in
    '' | *[!0-9]*) echo "-1" ;;
    *) echo "$b" ;;
  esac
}

# lit 파일 — 켜진 화면을 찍은 사진인가 (까만 사진이 아닌가)
lit() {
  local b size
  if [ ! -s "$1" ]; then return 1; fi
  b=$(bright "$1")
  if [ "$b" != "-1" ]; then
    [ "$b" -gt 12 ]
    return
  fi
  # 밝기를 못 재면 파일 크기로 — 까만 사진은 아주 작게 눌린다
  size=$(wc -c < "$1" 2>/dev/null | tr -d ' ')
  [ "${size:-0}" -gt 60000 ]
}

# dims 파일 — "가로x세로"
dims() {
  sips -g pixelWidth -g pixelHeight "$1" 2>/dev/null | awk '/pixelWidth/{w=$2} /pixelHeight/{h=$2} END{print w "x" h}'
}

# hinge_a UDID 인자… — 방법 A
hinge_a() {
  local udid="$1"
  shift
  if [ ! -x "$HINGE_SIM" ]; then
    echo "(도구 A 없음)"
    return 1
  fi
  limit 60 xcrun simctl spawn "$udid" "$HINGE_SIM" "$@" 2>&1 | flat | cut -c1-170
}

# hinge_b UDID 인자… — 방법 B
hinge_b() {
  local udid="$1"
  shift
  if [ ! -x "$HINGE_HOST" ]; then
    echo "(도구 B 없음)"
    return 1
  fi
  limit 60 env DEVELOPER_DIR="$(xcode-select -p 2>/dev/null)" "$HINGE_HOST" "$udid" "$@" 2>&1 | flat | cut -c1-170
}

# run_hinge 방법 UDID 인자… — 방법: a · a-one · b · b-one (one = 신호를 보내는 쪽 이름을 하나만)
run_hinge() {
  local how="$1" udid="$2"
  shift 2
  case "$how" in
    a) hinge_a "$udid" "$@" ;;
    a-one) hinge_a "$udid" "$@" --one ;;
    b) hinge_b "$udid" "$@" ;;
    b-one) hinge_b "$udid" "$@" --one ;;
    *) echo "(모르는 방법 $how)" ;;
  esac
}

# now_angle UDID — 지금 경첩 각도(정수). 못 읽으면 빈 줄
now_angle() {
  hinge_a "$1" angle 2>/dev/null | LC_ALL=C sed -n 's/^.*[^0-9.-]\([0-9][0-9.]*\)[[:space:]]*$/\1/p' | awk '{printf "%d", $1 + 0.5}'
}

# move_hinge 방법 UDID 목표각도 — 지금 각도에서 목표까지 천천히 옮긴다.
# 한 번에 건너뛰면 화면이 안 바뀌는 iOS 판이 있다고 해서(27.1), 언제나 1초 남짓 걸쳐 옮긴다.
move_hinge() {
  local how="$1" udid="$2" to="$3" cur from out=""
  cur=$(now_angle "$udid")
  if [ -n "$cur" ]; then
    from="$cur"
  elif [ "$to" = "180" ]; then
    from=0
  else
    from=180
  fi
  # 이미 그 각도라는데 화면이 안 바뀌어 있으면, 가운데(90도)로 갔다가 다시 온다
  if [ $((from - to)) -lt 8 ] && [ $((to - from)) -lt 8 ]; then
    out="$(run_hinge "$how" "$udid" sweep "$from" 90 0.8) → "
    sleep 3
    from=90
  fi
  echo "${out}$(run_hinge "$how" "$udid" sweep "$from" "$to" 1.2) (각도 $from → $to)"
}

# displays_line UDID — 화면(디스플레이) 상태 한 줄. 참고용이라 못 읽어도 그만이다.
displays_line() {
  local f="$TMP/displays.json"
  rm -f "$f"
  limit 60 xcrun devicectl device info displays -d "$1" -q -j "$f" >/dev/null 2>&1
  if [ -s "$f" ]; then
    node "$HERE/sim-tools.mjs" displays "$f" 2>&1 | cut -c1-600
  else
    echo "(devicectl 로 못 읽음)"
  fi
}

# pose_check UDID 파일앞머리 — 두 화면을 찍어 어느 쪽이 켜져 있는지 본다.
# 결과: OUTER_ON · INNER_ON (예/아니오), POSE_LINE (적어 둘 한 줄)
pose_check() {
  snap "$1" "$2" 1 3
  OUTER_ON="아니오"
  INNER_ON="아니오"
  if lit "$2-d1.png"; then OUTER_ON="예"; fi
  if lit "$2-d3.png"; then INNER_ON="예"; fi
  POSE_LINE="바깥 켜짐 $OUTER_ON (밝기 $(bright "$2-d1.png"), $(dims "$2-d1.png")) / 안쪽 켜짐 $INNER_ON (밝기 $(bright "$2-d3.png"), $(dims "$2-d3.png")) / 각도 $(now_angle "$1")"
}

pose_ok() {
  if [ "$1" = "open" ]; then
    [ "$INNER_ON" = "예" ]
  else
    [ "$OUTER_ON" = "예" ] && [ "$INNER_ON" != "예" ]
  fi
}

# set_pose UDID 라벨 open|closed — 방법을 차례로 써 보고, 그 화면이 켜지면 멈춘다.
# 결과: POSE_HOW (어떻게 됐나, 빈 값이면 실패) · POSE_METHOD (통한 방법 이름) · POSE_LOG (한 일)
POSE_ORDER="a b a-one b-one a-jump b-jump"
set_pose() {
  local udid="$1" label="$2" want="$3" to how out n=0 w
  if [ "$want" = "open" ]; then to=180; else to=0; fi
  POSE_HOW=""
  POSE_METHOD=""
  pose_check "$udid" "shots/$label-pose-$want-0"
  POSE_LOG="처음: $POSE_LINE$NL"
  if pose_ok "$want"; then
    POSE_HOW="처음부터 그 상태"
    return 0
  fi
  for how in $POSE_ORDER; do
    n=$((n + 1))
    case "$how" in
      *-jump) out=$(run_hinge "${how%-jump}" "$udid" set "$to") ;;
      *) out=$(move_hinge "$how" "$udid" "$to") ;;
    esac
    POSE_LOG="${POSE_LOG}[방법 $how] $out$NL"
    for w in 6 8 12; do
      sleep "$w"
      pose_check "$udid" "shots/$label-pose-$want-$n"
      POSE_LOG="${POSE_LOG}  ${w}초 더 기다린 뒤: $POSE_LINE$NL"
      if pose_ok "$want"; then
        POSE_HOW="방법 $how"
        POSE_METHOD="$how"
        return 0
      fi
    done
  done
  return 1
}

# hub_look UDID — 방법이 다 안 통했을 때만 쓴다. Xcode 27 에서 예전 Simulator 앱 자리를 맡은
# Device Hub 를 띄워, 창 안의 단추 이름을 적고 "Open"(펼치기) 을 눌러 본다.
# 눌러서 펼쳐지면 좋고, 안 되더라도 다음 회차에 쓸 단서(단추 이름·창 사진)가 남는다.
hub_look() {
  local udid="$1" dev hub="" c log names hit proc
  dev=$(xcode-select -p 2>/dev/null)
  for c in "$dev/Applications/Device Hub.app" "$(dirname "$dev")/Applications/Device Hub.app" "/Applications/Device Hub.app"; do
    if [ -d "$c" ]; then
      hub="$c"
      break
    fi
  done
  if [ -z "$hub" ]; then
    hub=$(find "$(dirname "$dev")" -maxdepth 4 -name "*.app" 2>/dev/null | grep -i -E "device ?hub" | head -1)
  fi
  if [ -z "$hub" ]; then
    note notice "Device Hub" "앱을 못 찾음.${NL}Xcode 안의 앱: $(find "$(dirname "$dev")" -maxdepth 3 -name "*.app" 2>/dev/null | flat | cut -c1-1800)"
    return 1
  fi
  proc=$(basename "$hub" .app)
  log="앱 $hub$NL"
  log="${log}열기 exit $(open -a "$hub" >/dev/null 2>&1; echo $?)$NL"
  sleep 30
  limit 30 osascript -e "tell application \"$proc\" to activate" >/dev/null 2>&1
  sleep 5
  log="${log}화면에 보이는 앱 $(limit 30 osascript -e 'tell application "System Events" to get name of every process whose background only is false' 2>&1 | flat | cut -c1-300)$NL"
  screencapture -x shots/duo-hub-1.png >/dev/null 2>&1

  # 창 안에 있는 것들: 종류 · 이름 · 설명
  limit 150 osascript > shots/hub-ui.txt 2>&1 <<APPLESCRIPT
tell application "System Events"
  tell process "$proc"
    set out to ""
    repeat with w in windows
      set out to out & "[창] " & (name of w as text) & linefeed
      try
        repeat with e in (entire contents of w)
          try
            set out to out & (role of e as text) & tab & (name of e as text) & tab & (description of e as text) & linefeed
          end try
        end repeat
      end try
    end repeat
    return out
  end tell
end tell
APPLESCRIPT
  names=$(cat shots/hub-ui.txt 2>/dev/null)
  log="${log}창 안의 것 $(printf '%s\n' "$names" | grep -c .) 줄 (전체는 hub-ui.txt)$NL"
  log="${log}접기와 관계 있어 보이는 것: $(printf '%s\n' "$names" | grep -i -E 'open|close|fold|hinge|angle|posture|rotate' | head -20 | flat | cut -c1-900)$NL"

  # 이름이나 설명이 Open 인 것을 누른다
  limit 90 osascript > "$TMP/duo-hub-hit.txt" 2>&1 <<APPLESCRIPT
tell application "System Events"
  tell process "$proc"
    set hit to ""
    repeat with w in windows
      try
        repeat with e in (entire contents of w)
          try
            set n to (name of e as text)
            set d to (description of e as text)
            if n is "Open" or d is "Open" or n is "Unfold" or d is "Unfold" or n is "Unfolded" or d is "Unfolded" then
              click e
              set hit to hit & (role of e as text) & " " & n & " / " & d & linefeed
            end if
          end try
        end repeat
      end try
    end repeat
    return hit
  end tell
end tell
APPLESCRIPT
  hit=$(cat "$TMP/duo-hub-hit.txt" 2>/dev/null)
  log="${log}누른 것: $(printf '%s' "$hit" | flat | cut -c1-400)$NL"
  sleep 12
  screencapture -x shots/duo-hub-2.png >/dev/null 2>&1
  pose_check "$udid" "shots/hub-pose"
  log="${log}누른 뒤: $POSE_LINE$NL"
  note notice "Device Hub" "$log$(printf '%s\n' "$names" | head -60 | cut -c1-160)"
  pose_ok open
}

# show UDID 경로 [붙일 말…] — 앱을 끄고, "켜지면 이 화면으로" 쪽지를 남기고, 다시 켠다.
# 쪽지는 CI 에서만 끼워 넣는 촬영용 길잡이(shot-hook.mjs)가 읽는다. 두 군데에 다 남긴다 —
# 실행할 때 붙이는 말(-shotRoute)과 앱 저장소(AsyncStorage)의 shot-route. 첫 안내는 본 것으로 해 둔다.
show() {
  local udid="$1" route="$2" data dir out rc
  shift 2
  xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
  sleep 1
  data=$(xcrun simctl get_app_container "$udid" "$BUNDLE_ID" data 2>/dev/null)
  if [ -n "$data" ] && [ -d "$data" ]; then
    dir="$data/Library/Application Support/$BUNDLE_ID/RCTAsyncLocalStorage_V1"
    mkdir -p "$dir"
    printf '%s%s%s' '{"library-outing-store":"{\"state\":{\"hasSeenOnboarding\":true},\"version\":0}","shot-route":"' "$route" '"}' > "$dir/manifest.json"
  fi
  # 17회차: SHOW_ARGS — 켤 때 더 붙일 말 (시험용 스위치. 띄어 쓴 낱말마다 따로 넘긴다)
  # shellcheck disable=SC2086
  out=$(limit 90 xcrun simctl launch "$udid" "$BUNDLE_ID" -shotRoute "$route" ${SHOW_ARGS:-} "$@" 2>&1)
  rc=$?
  PID=$(printf '%s\n' "$out" | sed -n 's/^.*: \([0-9][0-9]*\)[[:space:]]*$/\1/p' | tail -1)
  LAUNCHED="exit $rc $(printf '%s' "$out" | tail -1 | cut -c1-200)"
  return $rc
}

# 찍을 화면 — 이름:경로. 도서관 상세는 국립중앙도서관.
SCREENS="${SCREENS:-home:/ chat:/chat nearby:/nearby course:/course mypage:/mypage library:/library/national-library search:/search}"

# shoot_set UDID 묶음이름 화면번호 — 화면마다 앱을 다시 켜서 찍는다. 결과: SHOT_OK (켜진 화면으로 찍힌 장수)
shoot_set() {
  local udid="$1" group="$2" d="$3" item key route n=0 f ok=0 T=""
  for item in $SCREENS; do
    key="${item%%:*}"
    route="${item#*:}"
    n=$((n + 1))
    f="shots/store-${GROUP_PREFIX:-}$group-$n-$key"
    show "$udid" "$route"
    sleep 24
    snap "$udid" "$f" "$d"
    if ! lit "$f-d$d.png"; then
      # 사진이 까맣게 찍히는 때가 있다. 조금 더 기다렸다가 한 번 더.
      sleep 15
      snap "$udid" "$f" "$d"
    fi
    if lit "$f-d$d.png"; then ok=$((ok + 1)); fi
    T="${T}$n $key ($route) 앱 살아 있나 $(alive "$udid") · $(shot_debug "$udid") · $(read_shots | LC_ALL=en_US.UTF-8 cut -c1-110)$NL"
  done
  SHOT_OK=$ok
  note notice "${GROUP_PREFIX:-}$group 사진 $ok / $n 장 (스위치: ${SHOW_ARGS:-없음})" "$T"
}

# 접기 도구 둘을 만든다. 못 만들어도 끝까지 간다 (하나만 있어도 된다).
cmd_tools() {
  local out rc how
  rm -f "$HINGE_SIM" "$HINGE_HOST"

  how="IOKit 을 링크해서"
  out=$(limit 300 xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=17.0 -O1 -fobjc-arc \
    -framework Foundation -framework IOKit -o "$HINGE_SIM" "$HERE/hinge-sim.m" 2>&1)
  rc=$?
  if [ $rc -ne 0 ] || [ ! -s "$HINGE_SIM" ]; then
    how="IOKit 링크 없이 (링크한 빌드는 실패: $(printf '%s' "$out" | LC_ALL=C grep -a -E 'error|ld:' | head -2 | flat | LC_ALL=C cut -c1-220))"
    out=$(limit 300 xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=17.0 -O1 -fobjc-arc \
      -framework Foundation -o "$HINGE_SIM" "$HERE/hinge-sim.m" 2>&1)
    rc=$?
  fi
  if [ $rc -eq 0 ] && [ -s "$HINGE_SIM" ]; then
    codesign -f -s - "$HINGE_SIM" >/dev/null 2>&1
    note notice "접기 도구 A (시뮬레이터 안에서)" "만들었어요 — $how$NL$(file -b "$HINGE_SIM" 2>&1 | cut -c1-160)${NL}경고 $(printf '%s' "$out" | LC_ALL=C grep -a -c 'warning:') 개"
  else
    rm -f "$HINGE_SIM"
    note warning "접기 도구 A 를 못 만듦" "$(printf '%s' "$out" | tail -25 | LC_ALL=C cut -c1-260)"
  fi

  out=$(limit 300 xcrun clang -O1 -fobjc-arc -framework Foundation -framework IOKit -o "$HINGE_HOST" "$HERE/hinge-host.m" 2>&1)
  rc=$?
  if [ $rc -eq 0 ] && [ -s "$HINGE_HOST" ]; then
    note notice "접기 도구 B (맥에서)" "만들었어요$NL$(file -b "$HINGE_HOST" 2>&1 | cut -c1-160)${NL}경고 $(printf '%s' "$out" | LC_ALL=C grep -a -c 'warning:') 개"
  else
    rm -f "$HINGE_HOST"
    note warning "접기 도구 B 를 못 만듦" "$(printf '%s' "$out" | tail -25 | LC_ALL=C cut -c1-260)"
  fi

  # 참고: 어떤 Xcode 가 깔려 있나. Xcode 27.3 부터는 애플이 준 방법(XCUIHinge)이 있다고 한다.
  local dev
  dev=$(xcode-select -p 2>/dev/null)
  note notice "깔려 있는 Xcode" "$(ls -d /Applications/Xcode*.app 2>/dev/null | flat | cut -c1-700)${NL}지금 쓰는 것 $dev — $(xcodebuild -version 2>&1 | flat)${NL}Xcode 안의 앱 $(ls "$dev/Applications" 2>/dev/null | flat | cut -c1-300)${NL}촬영용 길잡이 — 앱 묶음 안에 shot-route 글자 $(LC_ALL=C grep -a -c 'shot-route' "$APP_PATH/main.jsbundle" 2>/dev/null) 줄 (0 이면 길잡이가 안 들어간 것)"
  return 0
}

# cmd_shoot 라벨 기기이름 런타임글자… — 스토어 사진을 찍는다.
# 앞의 런타임부터 해 보고, 펼치기가 되는 런타임에서 안쪽 화면까지 찍으면 멈춘다. 바깥 화면은 한 번만 찍는다.
cmd_shoot() {
  local label="$1" name="$2" runtime udid tag out rc data
  local outer_done="" outer_ok=0 inner_ok=0 turned_ok=0 how="" used="" before after tries turn last="" last_runtime=""
  shift 2
  for runtime in "$@"; do
    udid=$(pick "$name" "$runtime")
    if [ -z "$udid" ]; then
      note notice "$label $runtime 기기 없음" "'$name' ($runtime) 시뮬레이터가 없어서 건너뛰어요."
      continue
    fi
    tag="$label-$runtime"
    last="$udid"
    last_runtime="$runtime"
    if ! xcrun simctl list devices 2>/dev/null | grep "$udid" | grep -q Booted; then boot "$udid"; fi
    if ! xcrun simctl get_app_container "$udid" "$BUNDLE_ID" app >/dev/null 2>&1; then
      out=$(limit 300 xcrun simctl install "$udid" "$APP_PATH" 2>&1)
      rc=$?
      echo "설치 exit $rc $(printf '%s' "$out" | tail -2 | flat | cut -c1-300)"
    fi
    xcrun simctl privacy "$udid" grant location "$BUNDLE_ID" >/dev/null 2>&1
    xcrun simctl location "$udid" set 37.5663,126.9779 >/dev/null 2>&1
    # 쪽지를 두려면 앱 저장소 폴더가 있어야 한다 — 없으면 한 번 켰다 끈다
    data=$(xcrun simctl get_app_container "$udid" "$BUNDLE_ID" data 2>/dev/null)
    if [ -z "$data" ] || [ ! -d "$data/Library" ]; then
      launch "$udid"
      sleep 20
      xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
    fi

    # 1) 바깥 화면 — 접힌 채로. 한 번만.
    if [ -z "$outer_done" ]; then
      set_pose "$udid" "$tag" closed
      note notice "$tag 접힌 상태" "결과: ${POSE_HOW:-접힌 상태로 못 만듦}$NL$POSE_LOG"
      shoot_set "$udid" outer 1
      outer_ok=$SHOT_OK
      if [ "$outer_ok" -gt 0 ]; then outer_done=1; fi
    fi

    # 2) 펼친다
    set_pose "$udid" "$tag" open
    note notice "$tag 펼치기" "결과: ${POSE_HOW:-실패 — 안쪽 화면이 켜지지 않음}$NL${POSE_LOG}화면 상태(devicectl): $(displays_line "$udid")"
    if [ -z "$POSE_HOW" ]; then continue; fi
    how="$POSE_HOW"
    used="$runtime"

    # 3) 안쪽 화면 — 펼친 그대로
    shoot_set "$udid" inner 3
    inner_ok=$SHOT_OK

    # 4) 기기를 돌려서 안쪽 화면의 다른 방향도 찍는다 (애플은 2007×2853 과 2853×2007 을 둘 다 받는다)
    before=$(dims "shots/store-${GROUP_PREFIX:-}inner-1-home-d3.png")
    tries=""
    after="$before"
    for turn in "a landscape-left" "devicectl landscapeLeft" "a landscape-right" "devicectl landscapeRight"; do
      case "$turn" in
        a\ *) out=$(hinge_a "$udid" orient "${turn#a }") ;;
        *) out=$(limit 60 xcrun devicectl device orientation set "${turn#devicectl }" -d "$udid" -q 2>&1 | flat | cut -c1-120) ;;
      esac
      sleep 8
      snap "$udid" "shots/$tag-turn" 3
      after=$(dims "shots/$tag-turn-d3.png")
      tries="${tries}[$turn] $out → $after$NL"
      if [ -n "$after" ] && [ "$after" != "$before" ] && lit "shots/$tag-turn-d3.png"; then break; fi
    done
    note notice "$tag 기기 돌리기" "돌리기 전 안쪽 사진 $before$NL$tries"
    if [ -n "$after" ] && [ "$after" != "$before" ]; then
      shoot_set "$udid" inner-turned 3
      turned_ok=$SHOT_OK
    fi
    hinge_a "$udid" orient portrait >/dev/null 2>&1
    break
  done

  # 5) 신호로는 어디서도 안 펼쳐졌을 때 — Device Hub 창의 단추를 눌러 본다
  if [ -z "$how" ] && [ -n "$last" ]; then
    if hub_look "$last"; then
      how="Device Hub 단추"
      used="$last_runtime"
      shoot_set "$last" inner 3
      inner_ok=$SHOT_OK
    fi
  fi
  # 17회차: GROUP_PREFIX 를 준 덧촬영은 줄 머리가 달라 판정(shotverdict)에 끼지 않는다
  echo "${GROUP_PREFIX:+extra-$GROUP_PREFIX }shoot outer=$outer_ok inner=$inner_ok turned=$turned_ok 방법=${how:-없음} 런타임=${used:-없음}" >> "$STATUS"
  return 0
}

# shot_debug UDID — 앱(촬영용 길잡이)이 적어 둔 것: 화면 크기 · 안전 영역(T 위 R 오른쪽 B 아래 L 왼쪽) · 탭바 방식 · 주소
shot_debug() {
  local data f
  data=$(xcrun simctl get_app_container "$1" "$BUNDLE_ID" data 2>/dev/null)
  f="$data/Library/Application Support/$BUNDLE_ID/RCTAsyncLocalStorage_V1/manifest.json"
  if [ -n "$data" ] && [ -f "$f" ]; then
    LC_ALL=C grep -a -o '"shot-debug":"[^"]*"' "$f" | head -1 | LC_ALL=C sed 's/^"shot-debug":"//; s/"$//'
  fi
}

# cmd_livefold 라벨 기기 런타임 — 18회차: 앱을 켜 둔 채로 접고 펴 본다.
# 접힌 채로 코스 탭을 연다 → 켜 둔 채로 펼친다 → 돌린다 → 다시 접는다.
# 볼 것: 앱이 살아 있나 · 보던 탭(at=/course)이 남나 · 탭바가 자세마다 아래에 그려지나 · 옆 안전 영역(R·L)이 0 인가
cmd_livefold() {
  local label="$1" name="$2" runtime="$3" udid out T="" tag ok=0
  udid=$(pick "$name" "$runtime")
  if [ -z "$udid" ]; then
    note notice "접고 펴기" "'$name' ($runtime) 시뮬레이터가 없어요."
    echo "livefold 기기 없음" >> "$STATUS"
    return 0
  fi
  tag="$label-live"
  if ! xcrun simctl list devices 2>/dev/null | grep "$udid" | grep -q Booted; then boot "$udid"; fi
  set_pose "$udid" "$tag" closed
  T="[접힌 상태] ${POSE_HOW:-못 만듦}$NL"
  show "$udid" "/course"
  sleep 24
  snap "$udid" "shots/duo-18-live-1-closed" 1
  T="${T}1 접힌 채 코스: $(dims shots/duo-18-live-1-closed-d1.png) 앱 $(alive "$udid") · $(shot_debug "$udid")$NL"
  set_pose "$udid" "$tag" open
  if [ -n "$POSE_HOW" ]; then
    sleep 10
    snap "$udid" "shots/duo-18-live-2-opened" 3
    T="${T}2 켜 둔 채 펼침 ($POSE_HOW): $(dims shots/duo-18-live-2-opened-d3.png) 앱 $(alive "$udid") · $(shot_debug "$udid")$NL"
    out=$(hinge_a "$udid" orient landscape-left)
    sleep 10
    snap "$udid" "shots/duo-18-live-3-turned" 3
    T="${T}3 돌림 ($out): $(dims shots/duo-18-live-3-turned-d3.png) 앱 $(alive "$udid") · $(shot_debug "$udid")$NL"
    hinge_a "$udid" orient portrait >/dev/null 2>&1
    sleep 6
    set_pose "$udid" "$tag" closed
    sleep 10
    snap "$udid" "shots/duo-18-live-4-folded" 1
    T="${T}4 다시 접음 (${POSE_HOW:-못 접음}): $(dims shots/duo-18-live-4-folded-d1.png) 앱 $(alive "$udid") · $(shot_debug "$udid")$NL"
    ok=1
  else
    T="${T}펼치지 못함$NL"
  fi
  note notice "켜 둔 채 접고 펴기" "$T"
  echo "livefold 끝=$ok" >> "$STATUS"
  return 0
}

# cmd_fixtest 라벨 기기 런타임 — 9회차: 탭바 고침이 듀오에서 통하는지 본다.
# 고침: 접는 아이폰의 안쪽 화면(창 폭 600 이상)에서는 애플 기본 탭바 대신 우리가 그린 위쪽 탭바를 쓴다.
#   1) 접힌 채로 홈 — 바깥 화면은 예전처럼 애플 탭바(오른쪽 세로 알약)여야 한다
#   2) 접힌 채로 코스 탭 → 켜 둔 채로 펼치기 → 돌리기 → 다시 접기 — 탭바가 따라 바뀌는지, 보던 탭이 남는지
#   3) 펼친 채로 일곱 화면 (가로) — 탭바가 보여야 한다. 이름은 스토어 사진과 같게 store-inner-*
#   4) 돌려서 일곱 화면 (세로) — store-inner-turned-*
cmd_fixtest() {
  local label="$1" name="$2" runtime="$3" udid out rc data T="" tag
  udid=$(pick "$name" "$runtime")
  if [ -z "$udid" ]; then
    note notice "고침 확인" "'$name' ($runtime) 시뮬레이터가 없어요."
    return 0
  fi
  tag="$label-fix"
  if ! xcrun simctl list devices 2>/dev/null | grep "$udid" | grep -q Booted; then boot "$udid"; fi
  if ! xcrun simctl get_app_container "$udid" "$BUNDLE_ID" app >/dev/null 2>&1; then
    out=$(limit 300 xcrun simctl install "$udid" "$APP_PATH" 2>&1)
    rc=$?
    echo "설치 exit $rc $(printf '%s' "$out" | tail -2 | flat | cut -c1-300)"
  fi
  xcrun simctl privacy "$udid" grant location "$BUNDLE_ID" >/dev/null 2>&1
  xcrun simctl location "$udid" set 37.5663,126.9779 >/dev/null 2>&1
  data=$(xcrun simctl get_app_container "$udid" "$BUNDLE_ID" data 2>/dev/null)
  if [ -z "$data" ] || [ ! -d "$data/Library" ]; then
    launch "$udid"
    sleep 20
    xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
  fi

  # 1) 접힌 채로 홈
  set_pose "$udid" "$tag" closed
  T="[접힌 상태] ${POSE_HOW:-못 만듦}$NL"
  show "$udid" "/"
  sleep 22
  snap "$udid" "shots/duo-9-closed-home" 1
  T="${T}  홈: $(dims shots/duo-9-closed-home-d1.png) 앱 $(alive "$udid") · $(shot_debug "$udid")$NL"
  view_dump "$udid" "closed-apple"

  # 2) 코스 탭을 켜 둔 채로 펼치고 · 돌리고 · 다시 접는다
  show "$udid" "/course"
  sleep 22
  snap "$udid" "shots/duo-9-move-1-closed" 1
  T="${T}[켜 둔 채로] 1 접힌 채 코스: $(dims shots/duo-9-move-1-closed-d1.png) · $(shot_debug "$udid")$NL"
  set_pose "$udid" "$tag-move" open
  if [ -n "$POSE_HOW" ]; then
    sleep 8
    snap "$udid" "shots/duo-9-move-2-opened" 3
    T="${T}  2 펼침 ($POSE_HOW): $(dims shots/duo-9-move-2-opened-d3.png) 앱 $(alive "$udid") · $(shot_debug "$udid")$NL"
    out=$(hinge_a "$udid" orient landscape-left)
    sleep 8
    snap "$udid" "shots/duo-9-move-3-turned" 3
    T="${T}  3 돌림 ($out): $(dims shots/duo-9-move-3-turned-d3.png) 앱 $(alive "$udid") · $(shot_debug "$udid")$NL"
    hinge_a "$udid" orient portrait >/dev/null 2>&1
    sleep 6
    set_pose "$udid" "$tag-move" closed
    sleep 8
    snap "$udid" "shots/duo-9-move-4-folded" 1
    T="${T}  4 다시 접음 (${POSE_HOW:-못 접음}): $(dims shots/duo-9-move-4-folded-d1.png) 앱 $(alive "$udid") · $(shot_debug "$udid")$NL"
  else
    T="${T}  펼치지 못함$NL"
  fi
  note notice "고침 확인 — 접고 펴기" "$T"

  # 3) 펼친 채로 일곱 화면 (가로)
  set_pose "$udid" "$tag" open
  note notice "$tag 펼치기" "결과: ${POSE_HOW:-실패 — 안쪽 화면이 켜지지 않음}$NL$POSE_LOG"
  if [ -z "$POSE_HOW" ]; then
    echo "fixtest inner=0 turned=0" >> "$STATUS"
    return 0
  fi
  shoot_set "$udid" inner 3
  local inner_ok=$SHOT_OK turned_ok=0

  # 4) 돌려서 일곱 화면 (세로)
  out=$(hinge_a "$udid" orient landscape-left)
  sleep 8
  snap "$udid" "shots/$tag-turn" 3
  if [ "$(dims "shots/$tag-turn-d3.png")" != "$(dims shots/store-inner-1-home-d3.png)" ]; then
    shoot_set "$udid" inner-turned 3
    turned_ok=$SHOT_OK
  else
    note notice "$tag 기기 돌리기" "돌려도 사진 크기가 그대로예요 ($out) — 세로 사진은 건너뛰어요."
  fi
  hinge_a "$udid" orient portrait >/dev/null 2>&1
  sleep 4
  set_pose "$udid" "$tag" closed
  echo "fixtest inner=$inner_ok turned=$turned_ok" >> "$STATUS"
  return 0
}

# cmd_shotverdict — 바깥·안쪽 사진이 다 찍혔나
# view_dump UDID 이름 — 떠 있는 앱의 화면 구성(뷰 계층)을 적어 둔다. 탭바가 어디에 있는지 보려는 것.
view_dump() {
  local udid="$1" name="$2" pid out
  pid="$PID"
  if [ -z "$pid" ] || ! ps -p "$pid" >/dev/null 2>&1; then
    pid=$(pgrep -f "$udid/data/Containers/Bundle/Application/[^/]*/[^/]*\.app/" 2>/dev/null | head -1)
  fi
  if [ -z "$pid" ]; then
    note notice "화면 구성 $name" "앱 프로세스를 못 찾음"
    return 0
  fi
  out=$(limit 180 xcrun lldb --batch -p "$pid" \
    -o 'expr -l objc -O -- (id)[(id)[(id)[(id)[(id)[UIApplication sharedApplication] connectedScenes] anyObject] keyWindow] traitCollection]' \
    -o 'expr -l objc -O -- (id)[(id)[(id)[(id)[(id)[(id)[UIApplication sharedApplication] connectedScenes] anyObject] keyWindow] rootViewController] _printHierarchy]' \
    -o 'expr -l objc -O -- (id)[(id)[(id)[(id)[(id)[UIApplication sharedApplication] connectedScenes] anyObject] keyWindow] recursiveDescription]' \
    -o 'detach' 2>&1)
  printf '%s\n' "$out" > "shots/view-$name.txt"
  note notice "화면 구성 $name" "pid $pid · $(printf '%s\n' "$out" | grep -c .) 줄 (전체는 view-$name.txt)$NL$(printf '%s\n' "$out" | LC_ALL=C grep -a -i -E 'error|SizeClass|TabBar|Sidebar|UITab|Floating' | head -45 | LC_ALL=C cut -c1-210)"
  return 0
}

# cmd_tabtest 라벨 기기 런타임 — 탭바가 자세마다 어떻게 보이나.
# 7회차 사진에서 펼친 가로 자세에만 탭바가 없었다. 탭바 방식을 바꿔 가며 같은 화면(홈)을 찍어 견준다.
#   tabSidebar       지금 앱 그대로 (넓으면 사이드바로 바뀌기 켬)
#   tabBar           늘 탭바
#   automatic        iOS 에 맡김
#   automatic-nomin  iOS 에 맡김 + 스크롤하면 작아지기 끔
#   ours             우리가 그린 탭바
cmd_tabtest() {
  local label="$1" name="$2" runtime="$3" udid out rc data dir pose variant d f T="" poses=0
  udid=$(pick "$name" "$runtime")
  if [ -z "$udid" ]; then
    note notice "탭바 시험" "'$name' ($runtime) 시뮬레이터가 없어요."
    return 0
  fi
  if ! xcrun simctl list devices 2>/dev/null | grep "$udid" | grep -q Booted; then boot "$udid"; fi
  if ! xcrun simctl get_app_container "$udid" "$BUNDLE_ID" app >/dev/null 2>&1; then
    out=$(limit 300 xcrun simctl install "$udid" "$APP_PATH" 2>&1)
    rc=$?
    echo "설치 exit $rc $(printf '%s' "$out" | tail -2 | flat | cut -c1-300)"
  fi
  xcrun simctl privacy "$udid" grant location "$BUNDLE_ID" >/dev/null 2>&1
  xcrun simctl location "$udid" set 37.5663,126.9779 >/dev/null 2>&1
  data=$(xcrun simctl get_app_container "$udid" "$BUNDLE_ID" data 2>/dev/null)
  if [ -z "$data" ] || [ ! -d "$data/Library" ]; then
    launch "$udid"
    sleep 20
    xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
    data=$(xcrun simctl get_app_container "$udid" "$BUNDLE_ID" data 2>/dev/null)
  fi

  # 0) 실행할 때 붙인 말이 앱에 닿는지 — 저장소 쪽지는 홈(/), 붙인 말은 마이(/mypage). 마이가 뜨면 닿는 것.
  set_pose "$udid" "$label-tabs" closed
  xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1
  sleep 1
  dir="$data/Library/Application Support/$BUNDLE_ID/RCTAsyncLocalStorage_V1"
  if [ -n "$data" ] && [ -d "$data" ]; then
    mkdir -p "$dir"
    printf '%s' '{"library-outing-store":"{\"state\":{\"hasSeenOnboarding\":true},\"version\":0}","shot-route":"/"}' > "$dir/manifest.json"
  fi
  limit 90 xcrun simctl launch "$udid" "$BUNDLE_ID" -shotRoute /mypage >/dev/null 2>&1
  sleep 22
  snap "$udid" "shots/duo-8-check-args" 1
  T="[붙인 말 확인] 홈이 아니라 마이 화면이면 닿는 것 — $(read_shots | LC_ALL=en_US.UTF-8 cut -c1-160)$NL"

  for pose in closed open turned; do
    case "$pose" in
      closed)
        set_pose "$udid" "$label-tabs" closed
        d=1
        ;;
      open)
        set_pose "$udid" "$label-tabs" open
        d=3
        ;;
      turned)
        out=$(hinge_a "$udid" orient landscape-left)
        sleep 8
        POSE_HOW="돌리기 $out"
        d=3
        ;;
    esac
    T="${T}[$pose] ${POSE_HOW:-자세를 못 만듦}$NL"
    if [ -z "$POSE_HOW" ]; then continue; fi
    poses=$((poses + 1))
    for variant in tabSidebar tabBar automatic automatic-nomin ours; do
      f="shots/duo-8-tabs-$pose-$variant"
      case "$variant" in
        automatic-nomin) show "$udid" "/" -shotTabs automatic -shotMin off ;;
        *) show "$udid" "/" -shotTabs "$variant" ;;
      esac
      sleep 22
      snap "$udid" "$f" "$d"
      T="${T}  $variant: $(dims "$f-d$d.png") 밝기 $(bright "$f-d$d.png") 앱 $(alive "$udid")$NL"
      # 펼친 가로 자세에서, 지금 방식과 iOS 에 맡긴 방식의 화면 구성을 적어 둔다
      if [ "$pose" = "open" ]; then
        case "$variant" in
          tabSidebar | automatic) view_dump "$udid" "$pose-$variant" ;;
        esac
      fi
    done
  done
  hinge_a "$udid" orient portrait >/dev/null 2>&1
  sleep 4
  set_pose "$udid" "$label-tabs" closed
  note notice "탭바 시험" "$T"
  echo "tabtest poses=$poses" >> "$STATUS"
  return 0
}

cmd_shotverdict() {
  local line
  line=$(grep -E '^shoot ' "$STATUS" 2>/dev/null | tail -1)
  echo "== 촬영 결과 =="
  echo "${line:-(촬영 기록 없음)}"
  case "$line" in
    "" | *"outer=0"* | *"inner=0"*)
      note error "스토어 사진을 다 못 찍음" "${line:-촬영 기록이 없어요}$NL$(cat "$STATUS" 2>/dev/null)"
      return 1
      ;;
  esac
  return 0
}

# cmd_verdict 라벨… — 그 기기들 모두에서 앱이 떠 있었나
cmd_verdict() {
  local label bad=0
  echo "== 기기별 결과 =="
  cat "$STATUS" 2>/dev/null
  for label in "$@"; do
    if grep -E "^$label " "$STATUS" 2>/dev/null | grep -q "처음=예 홈=예"; then
      echo "$label: 앱이 떠 있었어요. 사진에 무엇이 찍혔는지는 주석의 '결과'를 보세요."
    else
      note error "$label 에서 앱이 뜨지 않음" "$(cat "$STATUS" 2>/dev/null)"
      bad=1
    fi
  done
  return $bad
}

cmd_lognote() {
  local errs
  errs=$(LC_ALL=C grep -a -E 'error:|Error:|BUILD FAILED|requires' "$2" | head -12 | LC_ALL=C cut -c1-300)
  note error "$1" "오류로 보이는 줄$NL$errs${NL}기록의 끝$NL$(tail -25 "$2" | LC_ALL=C cut -c1-300)"
}

case "${1:-}" in
  prepare) cmd_prepare ;;
  device) shift; cmd_device "$@" ;;
  signed) shift; cmd_signed "$@" ;;
  foldinfo) cmd_foldinfo ;;
  explore) cmd_explore ;;
  tools) cmd_tools ;;
  shoot) shift; cmd_shoot "$@" ;;
  shotverdict) cmd_shotverdict ;;
  tabtest) shift; cmd_tabtest "$@" ;;
  fixtest) shift; cmd_fixtest "$@" ;;
  livefold) shift; cmd_livefold "$@" ;;
  verdict) shift; cmd_verdict "$@" ;;
  lognote) shift; cmd_lognote "$@" ;;
  *)
    echo "쓰는 법: duo-shots.sh prepare | device <라벨> <기기> <런타임> [inner] | signed <라벨> <기기> <런타임> | foldinfo | explore | tools | shoot <라벨> <기기> <런타임>… | shotverdict | verdict <라벨>… | lognote <제목> <파일>"
    exit 2
    ;;
esac
