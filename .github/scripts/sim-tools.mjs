/**
 * 듀오 스크린샷 스크립트(.github/scripts/duo-shots.sh)가 쓰는 작은 도구들. 키를 쓰지 않는다.
 *
 *   node sim-tools.mjs pick "<기기 이름>" "<런타임 글자>"   ← 표준 입력: xcrun simctl list devices available -j
 *       그 이름의 시뮬레이터 UDID 를 한 줄로 찍는다. 런타임 글자(예: iOS-27-1)를 주면 그 런타임 것만. 없으면 빈 줄.
 *
 *   node sim-tools.mjs typepath "<기기 이름>"                ← 표준 입력: xcrun simctl list devicetypes -j
 *       그 기기 종류의 묶음(.simdevicetype) 경로를 찍는다.
 *
 *   node sim-tools.mjs crash <파일.ips>
 *       앱이 죽은 기록(.ips)에서 "왜 죽었나"만 추려 찍는다. 읽지 못하면 앞부분을 그대로 찍는다.
 *
 *   node sim-tools.mjs menu-candidates <메뉴.tsv>
 *       시뮬레이터 앱의 메뉴 목록(메뉴<탭>항목[<탭>아래 항목])에서 접기·펼치기로 보이는 항목만 찍는다.
 *
 *   node sim-tools.mjs displays <화면정보.json>
 *       xcrun devicectl device info displays 가 쓴 JSON 에서 화면(디스플레이)마다 한 토막씩 추려 한 줄로 찍는다.
 */
import { readFileSync } from 'node:fs';

const [, , cmd, ...args] = process.argv;

function pick(name, runtime) {
  const list = JSON.parse(readFileSync(0, 'utf8'));
  for (const [key, devices] of Object.entries(list.devices ?? {})) {
    if (runtime && !key.includes(runtime)) continue;
    const hit = (devices ?? []).find((d) => d.name === name && d.isAvailable !== false);
    if (hit) return hit.udid;
  }
  return '';
}

function typepath(name) {
  const list = JSON.parse(readFileSync(0, 'utf8'));
  return (list.devicetypes ?? []).find((t) => t.name === name)?.bundlePath ?? '';
}

function crash(file) {
  const raw = readFileSync(file, 'utf8');
  const out = [];
  // 첫 줄은 머리(JSON 한 줄), 나머지가 본문(JSON)
  const cut = raw.indexOf('\n');
  try {
    const h = JSON.parse(raw.slice(0, cut));
    out.push(`앱 ${h.app_name ?? '?'} ${h.app_version ?? ''} (${h.bundleID ?? '?'}) / ${h.os_version ?? ''}`);
  } catch {
    // 머리가 없어도 본문을 읽어 본다
  }
  let b;
  try {
    b = JSON.parse(raw.slice(cut + 1));
  } catch {
    return [...out, '(본문을 읽지 못해 앞부분을 그대로 적는다)', raw.slice(0, 1800)].join('\n');
  }
  const short = (v, n = 500) => {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s && s.length > n ? `${s.slice(0, n)}…` : s;
  };
  const exc = b.exception ?? {};
  out.push(`예외: ${[exc.type, exc.signal, exc.subtype, exc.codes].filter(Boolean).join(' / ')}`);
  if (b.termination) {
    const t = b.termination;
    const parts = [t.namespace, t.indicator, t.code, short(t.reasons), short(t.details)];
    out.push(`종료: ${parts.filter((v) => v !== undefined && v !== '').join(' / ')}`);
  }
  if (b.asi) out.push(`덧붙은 설명: ${short(b.asi, 900)}`);
  if (b.vmRegionInfo) out.push(`메모리: ${short(String(b.vmRegionInfo).split('\n')[0], 200)}`);
  const images = b.usedImages ?? [];
  const frames = (list, n) =>
    (list ?? [])
      .slice(0, n)
      .map((f) => `  ${images[f.imageIndex]?.name ?? '?'}  ${f.symbol ?? `+${f.imageOffset ?? '?'}`}`);
  if (b.lastExceptionBacktrace?.length) {
    out.push('마지막 예외가 난 곳:', ...frames(b.lastExceptionBacktrace, 14));
  }
  const dead = (b.threads ?? []).find((t) => t.triggered);
  if (dead) {
    out.push(`죽은 스레드 (${dead.name ?? dead.queue ?? '이름 없음'}):`, ...frames(dead.frames, 14));
  }
  return out.join('\n');
}

function menuCandidates(file) {
  const rows = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
    .filter((r) => r.length >= 2 && r[1]);
  const isParent = (r) => r.length === 2 && rows.some((o) => o.length === 3 && o[0] === r[0] && o[1] === r[1]);
  // 기기와 관련된 메뉴(Device · I/O · Features)에서는 넓게, 그 밖의 메뉴에서는 접힘을 바로 말하는 낱말만 본다
  const deviceMenu = /^(device|i\/o|features|hardware)$/i;
  const wide = /fold|posture|hinge|flex|tent|flat|inner|outer|cover|half/i;
  const narrow = /fold|posture|hinge|inner display|outer display|cover display/i;
  const notThis = /folder/i; // "New Folder" 같은 것은 접기가 아니다
  return rows
    .filter((r) => !isParent(r) && !notThis.test(r.slice(1).join(' ')))
    .filter((r) => (deviceMenu.test(r[0]) ? wide : narrow).test(r.slice(1).join(' ')))
    .slice(0, 6)
    .map((r) => r.join('\t'))
    .join('\n');
}

function displays(file) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  const found = [];
  // 모양을 모르므로, displayId 나 (name + active)를 가진 것을 화면으로 본다
  const walk = (v) => {
    if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (v && typeof v === 'object') {
      if ('displayId' in v || ('active' in v && 'name' in v)) found.push(v);
      else Object.values(v).forEach(walk);
    }
  };
  walk(json);
  if (!found.length) return `(화면 정보를 못 찾음) ${JSON.stringify(json).slice(0, 300)}`;
  return found
    .map(
      (d) =>
        `${d.name ?? '?'}#${d.displayId ?? '?'} 주화면=${d.primary} 켜짐=${d.active} 불빛=${d.backlightState ?? '?'} ` +
        `방향=${d.currentOrientation ?? '?'} 크기=${JSON.stringify(d.nativeSize ?? d.bounds ?? '?')}`,
    )
    .join(' / ');
}

try {
  if (cmd === 'pick') process.stdout.write(`${pick(args[0], args[1] ?? '')}\n`);
  else if (cmd === 'typepath') process.stdout.write(`${typepath(args[0])}\n`);
  else if (cmd === 'crash') process.stdout.write(`${crash(args[0])}\n`);
  else if (cmd === 'menu-candidates') process.stdout.write(`${menuCandidates(args[0])}\n`);
  else if (cmd === 'displays') process.stdout.write(`${displays(args[0])}\n`);
  else {
    process.stderr.write('쓰는 법: sim-tools.mjs pick <이름> [런타임] | typepath <이름> | crash <파일> | menu-candidates <파일> | displays <파일>\n');
    process.exit(2);
  }
} catch (e) {
  process.stderr.write(`sim-tools ${cmd}: ${e?.message ?? e}\n`);
  process.exit(1);
}
