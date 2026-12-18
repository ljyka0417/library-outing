/**
 * 안드로이드 출시 빌드의 "안 쓰는 리소스 덜어내기"(R8)가 아이콘 길게 누르기 메뉴 그림(qa_*)을 빼지 않게 지킨다.
 *
 * 왜 필요한가:
 *   이 그림들은 코드에서 리소스 번호가 아니라 이름 글자('qa_search' 등)로만 찾는다(getIdentifier).
 *   덜어내기는 그런 쓰임을 못 보고 "안 쓰는 그림"으로 여겨 빼 버린다 — 메뉴는 뜨는데 그림 자리가 빈 동그라미가 된다.
 *   1.0.1 시험용 빌드(R8 켠 첫 빌드)에서 실제로 그랬다.
 *
 * 하는 일:
 *   res/raw 에 "이 이름들은 남겨라"는 파일 하나를 만든다. 안드로이드가 정한 방식이고, 이 파일 자체는 앱에 들어가지 않는다.
 *   https://developer.android.com/topic/performance/app-optimization/customize-which-resources-to-keep
 *
 * 메뉴 그림 이름을 바꾸거나 늘릴 때: app.json 의 expo-quick-actions > androidIcons 이름이 qa_ 로 시작하면 그대로 지켜진다.
 */
const { withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const KEEP_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@mipmap/qa_*,@color/qa_*" />
`;

module.exports = function withKeepQuickActionIcons(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'raw');
      fs.mkdirSync(dir, { recursive: true });
      // 파일 이름은 겹치지 않게 앱 이름을 넣는다 (keep 파일은 앱 전체에 적용된다)
      fs.writeFileSync(path.join(dir, 'com_libraryouting_app_keep.xml'), KEEP_XML);
      return cfg;
    },
  ]);
};
