# 대출 가능 여부 중계 서버 (Cloudflare Workers)

앱이 "이 도서관에 이 책 지금 빌릴 수 있나"를 묻는 곳. 정보나루 키는 여기에만 둔다
(앱에 넣으면 누구나 앱 파일에서 꺼낼 수 있다). 자세한 동작은 `src/index.js` 맨 위 설명.

같은 서버가 공공데이터포털 키(`DATA_GO_KR_KEY`)로 날씨(`/weather`, `src/weather.js`), 미세먼지(`/air`, `src/air.js` —
측정소 위치는 `npm run collect-air-stations` 로 받은 `src/air-stations.js`)와
도서관 근처 공연·전시(`/culture`, `/culture/detail`, `src/culture.js`)도 중계한다.

## 처음 올리기 (한 번만)

1. Cloudflare 가입 (무료): https://dash.cloudflare.com/sign-up
2. 이 폴더에서 로그인 — 브라우저가 열리면 "허용"
   ```
   cd server/loan-proxy
   npx wrangler login
   ```
3. 올리기 — 끝나면 `https://larchive-loan.<내 이름>.workers.dev` 주소가 나온다
   ```
   npx wrangler deploy
   ```
4. 정보나루 키를 비밀 변수로 넣기 (채팅·코드에 붙여 넣지 않는다). 물어보면 키를 붙여 넣는다
   ```
   npx wrangler secret put DATA4LIBRARY_KEY
   npx wrangler secret put DATA_GO_KR_KEY
   ```
   공공데이터포털 키는 기상청 단기예보, 에어코리아 대기오염정보·측정소정보, 한국문화정보원 한눈에보는문화정보를 각각 활용신청해 둬야 한다
5. 3번에서 나온 주소를 `src/config/loanProxy.ts` 의 `LOAN_PROXY_URL` 에 넣는다

## 고친 뒤 다시 올리기

- 도서관 목록이 바뀌면: `npm run loan-proxy-libs` 후 `npx wrangler deploy`
- 내 컴퓨터에서 먼저 시험: `node --env-file=../../.env test-local.mjs`
- 무료 사용량: 하루 10만 번 요청.
- 같은 질문은 모든 사용자가 함께 쓰는 KV(LOAN_KV)에 기억한다 — 책이 없는 도서관은 3일, 있는 곳은 30분,
  책 검색은 하루. 정보나루 하루 500건 한도를 아낀다. KV 무료 한도는 읽기 하루 10만, 쓰기 하루 1천
  (쓰기는 정보나루에 실제로 물은 만큼만 생기므로 500건 한도보다 적다). 처음 만들 때:
  `npx wrangler kv namespace create LOAN_KV` 로 만들고 나온 id 를 wrangler.toml 에 적는다

## 홈 책장 자료 자동 갱신 (`/home`)

홈의 지역별·나이대별 많이 빌린 책, 이달의 키워드, 사서추천을 서버가 6시간마다 한 조각씩 모아 KV 에 둔다(`src/home.js`, 이틀에 한 바퀴). 앱은 `/home` 으로 읽기만 하고, 못 받으면 앱에 담긴 자료를 쓴다.

- 예약 실행은 `wrangler.toml` 의 `[triggers] crons` 다. `npx wrangler deploy` 하면 함께 올라간다.
- 사서추천에는 비밀 변수가 하나 더 필요하다: `npx wrangler secret put NL_KEY` (없으면 사서추천만 건너뛴다)
- 새 키워드는 Workers AI(`wrangler.toml` 의 `[ai]`)로 영어·일본어·중국어로 옮겨 함께 둔다. 따로 넣을 키는 없다. 앱에 손으로 옮겨 둔 말(`src/i18n/library-text/keywords.json`)이 있으면 앱은 그것을 먼저 쓴다.
- 올린 뒤 처음 이틀은 조각이 다 모이지 않았을 수 있다. 그동안 앱은 앱에 담긴 자료를 보여 준다.
- 바로 한 번 돌려 보려면 Cloudflare 대시보드 → Workers → larchive-loan → Settings → Trigger Events 의 예약 실행에서 실행한다.
