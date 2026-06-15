import { Soundfont } from "smplr";

const ctx = new AudioContext();
const statusEl = document.getElementById("status");
const instrumentSelect = document.getElementById("instrument");
const padEl = document.getElementById("pad");
const currentChordEl = document.getElementById("current-chord");
const padHintEl = document.getElementById("pad-hint");
const keymapBody = document.getElementById("keymap-body");

// ---------------------------------------------------------------------------
// 악기 로드
// ---------------------------------------------------------------------------

let guitar = null;
let loadedInstrument = null;
let loading = null;

async function getGuitar() {
  const name = instrumentSelect.value;
  if (guitar && loadedInstrument === name) return guitar;
  if (loading) await loading;
  if (guitar && loadedInstrument === name) return guitar;

  statusEl.textContent = `로딩 중... (${name})`;
  loading = new Soundfont(ctx, { instrument: name }).load;
  guitar = await loading;
  loadedInstrument = name;
  loading = null;
  statusEl.textContent = `준비 완료: ${name}`;
  return guitar;
}

instrumentSelect.addEventListener("change", () => {
  guitar = null;
  loadedInstrument = null;
  getGuitar();
});

// ---------------------------------------------------------------------------
// 코드 정의: 6칸 배열 (낮은 E줄 → 높은 E줄), 뮤트되는 줄은 null
// ---------------------------------------------------------------------------

const OPEN = "(개방현)";

const CHORDS = {
  [OPEN]: ["E2", "A2", "D3", "G3", "B3", "E4"],
  C: [null, "C3", "E3", "G3", "C4", "E4"],
  D: [null, null, "D3", "A3", "D4", "F#4"],
  Dm: [null, null, "D3", "A3", "D4", "F4"],
  E: ["E2", "B2", "E3", "G#3", "B3", "E4"],
  Em: ["E2", "B2", "E3", "G3", "B3", "E4"],
  F: ["F2", "C3", "F3", "A3", "C4", "F4"],
  G: ["G2", "B2", "D3", "G3", "B3", "G4"],
  A: [null, "A2", "E3", "A3", "C#4", "E4"],
  Am: [null, "A2", "E3", "A3", "C4", "E4"],
  Bm: [null, "B2", "F#3", "B3", "D4", "F#4"],
  B7: [null, "B2", "D#3", "A3", "B3", "F#4"],
  E7: ["E2", "B2", "D3", "G#3", "B3", "E4"],
  G7: ["G2", "B2", "D3", "G3", "B3", "F4"],
};

// ---------------------------------------------------------------------------
// 줄별 보이스 관리: 기타는 줄당 하나의 소리만 낸다 (6보이스 악기)
// ---------------------------------------------------------------------------

const ringing = new Array(6).fill(null);

// stop 시 페이드아웃 길이(초). smplr 기본값 0.2는 뚝 끊기는 느낌이라 늘렸다.
const DAMP_TIME = 0.45;

function stopString(i, time) {
  if (ringing[i]) {
    ringing[i](time);
    ringing[i] = null;
  }
}

function stopAllStrings(time) {
  for (let i = 0; i < 6; i++) stopString(i, time);
}

// ---------------------------------------------------------------------------
// 스트럼: 실제 오른손의 물리를 모사
// ---------------------------------------------------------------------------

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// ±ratio 비율의 랜덤 편차 (사람 손의 불규칙함)
const jitter = (value, ratio) => value * (1 + (Math.random() * 2 - 1) * ratio);
const lerp = (a, b, t) => a + (b - a) * t;

// intensity: 0(살살)~1(세게). 마우스를 비비는 속도에서 온다.
// - 다운: 6줄 전부, 낮은 줄부터. 피크가 처음 닿는 베이스 줄에 악센트.
// - 업: 손목 깊이에 따라 높은 줄 3~4개만, 높은 줄부터, 다운보다 약하게.
// - 세게 칠수록 스윕이 빠르다 (줄 간격이 짧아진다).
async function strum(notes, direction, intensity = 0.6) {
  await ctx.resume();
  const g = await getGuitar();
  const now = ctx.currentTime;

  let struck = notes
    .map((note, stringIndex) => ({ note, stringIndex }))
    .filter((s) => s.note);

  let baseVelocity, gapMs;
  if (direction === "up") {
    const depth = Math.random() < 0.5 ? 3 : 4; // 손목이 들어가는 깊이
    struck = struck.slice(-depth).reverse();
    baseVelocity = lerp(45, 105, intensity);
    gapMs = lerp(22, 7, intensity);
  } else {
    baseVelocity = lerp(55, 120, intensity);
    gapMs = lerp(26, 9, intensity);
  }

  let time = now;
  struck.forEach(({ note, stringIndex }, order) => {
    // 피크가 처음 닿는 줄일수록 세고, 스윕이 진행되며 살짝 빠진다
    const accent = order === 0 ? 8 : -order * 1.5;
    const velocity = clamp(jitter(baseVelocity + accent, 0.06), 1, 127);

    // 다시 치는 줄은 새 음이 시작되는 순간 이전 음을 페이드아웃
    stopString(stringIndex, time);
    ringing[stringIndex] = g.start({
      note,
      velocity,
      time,
      decayTime: DAMP_TIME,
    });
    time += jitter(gapMs, 0.35) / 1000;
  });
}

// ---------------------------------------------------------------------------
// 왼손: 키보드로 코드 잡기
// ---------------------------------------------------------------------------

const KEYMAP_STORAGE = "vguitar-keymap";

// 기본 매핑: 홈로우에 자주 쓰는 코드
const DEFAULT_KEYMAP = {
  KeyA: "C",
  KeyS: "G",
  KeyD: "D",
  KeyF: "Em",
  KeyG: "E",
  KeyH: "Am",
  KeyJ: "Dm",
  KeyK: "F",
  KeyL: "A",
};

let keymap = loadKeymap();

function loadKeymap() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEYMAP_STORAGE));
    if (saved && typeof saved === "object") return saved;
  } catch {}
  return { ...DEFAULT_KEYMAP };
}

function saveKeymap() {
  localStorage.setItem(KEYMAP_STORAGE, JSON.stringify(keymap));
}

// 누르고 있는 코드 키들 (나중에 누른 키가 우선 — 실제로 마지막에 잡은 코드)
const heldKeys = [];
let currentChord = OPEN;

function updateCurrentChord() {
  const top = heldKeys[heldKeys.length - 1];
  const next = top ? keymap[top] : OPEN;
  if (next === currentChord) return;
  // 왼손을 바꿔 잡는 순간 — 울리던 줄이 모두 죽는다
  stopAllStrings(ctx.currentTime);
  currentChord = next;
  currentChordEl.textContent = next;
}

document.addEventListener("keydown", (e) => {
  if (assigningChord) {
    assignKey(e.code);
    e.preventDefault();
    return;
  }
  if (e.repeat) return;
  if (!keymap[e.code]) return;
  e.preventDefault();
  heldKeys.push(e.code);
  updateCurrentChord();
});

document.addEventListener("keyup", (e) => {
  const i = heldKeys.indexOf(e.code);
  if (i === -1) return;
  heldKeys.splice(i, 1);
  updateCurrentChord();
});

// ---------------------------------------------------------------------------
// 오른손: Pointer Lock + 마우스 좌우 비비기 → 스트럼
//
// 단 하나의 원칙: "한 스트로크 = 정확히 한 번".
// 한 방향으로 누적한 거리가 TRIGGER_PX를 넘으면 1회 발사하고, 그 스트로크
// 동안에는 절대 다시 울리지 않는다. 진짜로 반대 방향으로 REVERSAL_PX 이상
// 움직여야(= 잔떨림은 무시) 새 스트로크가 시작된다. 속도가 중간에 출렁여도,
// 천 위에서 트래킹이 끊겨도 한 번만 울린다.
// ---------------------------------------------------------------------------

const SENS_STORAGE = "vguitar-sensitivity";
let TRIGGER_PX = loadSensitivity(); // 이만큼 쓸면 발사 (슬라이더로 조절)
const REVERSAL_PX = 30; // 반대로 이만큼 움직여야 진짜 방향 전환으로 인정
const SPIKE_PX = 50; // 한 이벤트 이동량 상한 (주름 점프 차단)
const STALL_MS = 250; // 이만큼 멈추면 스트로크 리셋
const MAX_SPEED = 2.0; // px/ms — 이 이상 빠르면 최대 세기

function loadSensitivity() {
  const v = parseFloat(localStorage.getItem(SENS_STORAGE));
  return Number.isFinite(v) ? v : 60;
}

let strokeDir = 0; // 현재 스트로크 방향 (+1 오른쪽 / -1 왼쪽)
let strokeDist = 0; // 현재 방향으로 누적한 거리
let reverseDist = 0; // 반대 방향으로 누적한 거리 (반전 감지용)
let strokeFired = false; // 이 스트로크에서 이미 울렸는가
let peakSpeed = 0; // 스트로크 중 최고 속도 (세기 계산용)
let lastMoveMs = 0;

function resetStroke(dir) {
  strokeDir = dir;
  strokeDist = 0;
  reverseDist = 0;
  strokeFired = false;
  peakSpeed = 0;
}

function onStrumMove(dx) {
  if (dx === 0) return;
  const nowMs = performance.now();
  const dt = clamp(nowMs - lastMoveMs, 4, 50);
  const gap = nowMs - lastMoveMs;
  lastMoveMs = nowMs;

  dx = clamp(dx, -SPIKE_PX, SPIKE_PX);
  const dir = Math.sign(dx);
  const speed = Math.abs(dx) / dt;

  // 멈췄다 다시 시작하거나 첫 움직임이면 새 스트로크
  if (gap > STALL_MS || strokeDir === 0) resetStroke(dir);

  if (dir === strokeDir) {
    strokeDist += Math.abs(dx);
    reverseDist = 0; // 같은 방향으로 진행하면 반전 누적은 초기화
    peakSpeed = Math.max(peakSpeed, speed);
  } else {
    reverseDist += Math.abs(dx);
    if (reverseDist >= REVERSAL_PX) {
      // 진짜 방향 전환 — 새 스트로크 시작 (이미 움직인 만큼 거리 인계)
      const carried = reverseDist;
      resetStroke(dir);
      strokeDist = carried;
      peakSpeed = speed;
    }
  }

  dbgSample(nowMs, strokeDir * strokeDist);

  if (!strokeFired && strokeDist >= TRIGGER_PX) {
    strokeFired = true;
    const intensity = clamp(peakSpeed / MAX_SPEED, 0.2, 1);
    dbgMark(nowMs);
    // 오른쪽 = 다운스트럼, 왼쪽 = 업스트럼
    strum(CHORDS[currentChord], strokeDir > 0 ? "down" : "up", intensity);
  }
}

// 민감도 슬라이더
const sensSlider = document.getElementById("sens-slider");
const sensValue = document.getElementById("sens-value");
sensSlider.value = TRIGGER_PX;
sensValue.textContent = `${TRIGGER_PX}px`;
sensSlider.addEventListener("input", () => {
  TRIGGER_PX = parseFloat(sensSlider.value);
  sensValue.textContent = `${TRIGGER_PX}px`;
  localStorage.setItem(SENS_STORAGE, String(TRIGGER_PX));
});

// ---------------------------------------------------------------------------
// 디버그: 스트로크 누적 거리 그래프 + 발사 표시
// ---------------------------------------------------------------------------

const debugCanvas = document.getElementById("debug-canvas");
const debugTextEl = document.getElementById("debug-text");
const dctx = debugCanvas.getContext("2d");

const DEBUG_SPAN_MS = 4000; // 최근 4초를 보여준다
const dbgSamples = []; // { t, d }  (d = 부호 있는 누적 거리)
const dbgFires = []; // [t...]
let fireCount = 0;

function dbgSample(t, d) {
  dbgSamples.push({ t, d });
}

function dbgMark(t) {
  dbgFires.push(t);
  fireCount++;
}

function drawDebug() {
  const now = performance.now();
  while (dbgSamples.length && now - dbgSamples[0].t > DEBUG_SPAN_MS) dbgSamples.shift();
  while (dbgFires.length && now - dbgFires[0] > DEBUG_SPAN_MS) dbgFires.shift();

  const W = debugCanvas.width;
  const H = debugCanvas.height;
  const mid = H / 2;
  const fullscale = Math.max(150, TRIGGER_PX * 1.4);
  const xOf = (t) => W - ((now - t) / DEBUG_SPAN_MS) * W;
  const yOf = (d) => mid - (clamp(d, -fullscale, fullscale) / fullscale) * mid;

  dctx.clearRect(0, 0, W, H);

  // 0 기준선
  dctx.strokeStyle = "#33373f";
  dctx.beginPath();
  dctx.moveTo(0, mid);
  dctx.lineTo(W, mid);
  dctx.stroke();

  // 발사 임계값 (±TRIGGER_PX)
  dctx.setLineDash([4, 4]);
  dctx.strokeStyle = "#e05555";
  for (const v of [TRIGGER_PX, -TRIGGER_PX]) {
    dctx.beginPath();
    dctx.moveTo(0, yOf(v));
    dctx.lineTo(W, yOf(v));
    dctx.stroke();
  }
  dctx.setLineDash([]);

  // 발사 세로선
  dctx.strokeStyle = "#3fc98f";
  dctx.lineWidth = 2;
  for (const t of dbgFires) {
    dctx.beginPath();
    dctx.moveTo(xOf(t), 0);
    dctx.lineTo(xOf(t), H);
    dctx.stroke();
  }

  // 누적 거리 곡선 (인접 샘플 시간이 크게 벌어지면 선을 끊는다)
  dctx.strokeStyle = "#e8e6e1";
  dctx.lineWidth = 1.5;
  dctx.beginPath();
  dbgSamples.forEach((s, i) => {
    const x = xOf(s.t);
    const y = yOf(s.d);
    const broke = i === 0 || s.t - dbgSamples[i - 1].t > STALL_MS;
    if (broke) dctx.moveTo(x, y);
    else dctx.lineTo(x, y);
  });
  dctx.stroke();
  dctx.lineWidth = 1;

  debugTextEl.textContent =
    `누적 거리 ${Math.round(strokeDir * strokeDist)}px / 임계값 ${TRIGGER_PX}px · ` +
    `최근 4초 발사 ${dbgFires.length}회 · 총 ${fireCount}회`;

  requestAnimationFrame(drawDebug);
}
requestAnimationFrame(drawDebug);

padEl.addEventListener("click", async () => {
  await getGuitar();
  if (document.pointerLockElement !== padEl) {
    padEl.requestPointerLock();
  }
});

document.addEventListener("pointerlockchange", () => {
  const locked = document.pointerLockElement === padEl;
  padEl.classList.toggle("locked", locked);
  padHintEl.textContent = locked
    ? "연주 중 — 마우스를 좌우로 비비세요 (ESC로 해제)"
    : "클릭해서 연주 시작 (ESC로 해제)";
});

document.addEventListener("mousemove", (e) => {
  if (document.pointerLockElement !== padEl) return;
  onStrumMove(e.movementX);
});

// ---------------------------------------------------------------------------
// 키 매핑 UI
// ---------------------------------------------------------------------------

let assigningChord = null;

function keyLabel(code) {
  return code.replace(/^Key/, "").replace(/^Digit/, "");
}

function keyForChord(chord) {
  return Object.keys(keymap).find((code) => keymap[code] === chord);
}

function assignKey(code) {
  if (code === "Escape") {
    assigningChord = null;
    renderKeymap();
    return;
  }
  // 이 코드에 붙어 있던 기존 키와, 이 키를 쓰고 있던 다른 코드를 모두 해제한다
  for (const c of Object.keys(keymap)) {
    if (c === code || keymap[c] === assigningChord) delete keymap[c];
  }
  keymap[code] = assigningChord;
  assigningChord = null;
  saveKeymap();
  renderKeymap();
}

function renderKeymap() {
  keymapBody.innerHTML = "";
  for (const chord of Object.keys(CHORDS)) {
    if (chord === OPEN) continue;
    const tr = document.createElement("tr");

    const nameTd = document.createElement("td");
    nameTd.className = "chord-name";
    nameTd.textContent = chord;

    const keyTd = document.createElement("td");
    const code = keyForChord(chord);
    if (code) {
      const cap = document.createElement("span");
      cap.className = "key-cap";
      cap.textContent = keyLabel(code);
      keyTd.appendChild(cap);
    } else {
      keyTd.innerHTML = '<span class="unassigned">없음</span>';
    }

    const btnTd = document.createElement("td");
    const btn = document.createElement("button");
    if (assigningChord === chord) {
      btn.textContent = "키를 누르세요... (ESC 취소)";
      btn.className = "assigning";
    } else {
      btn.textContent = "키 지정";
    }
    btn.addEventListener("click", () => {
      assigningChord = assigningChord === chord ? null : chord;
      renderKeymap();
    });
    btnTd.appendChild(btn);

    tr.append(nameTd, keyTd, btnTd);
    keymapBody.appendChild(tr);
  }
}

currentChordEl.textContent = OPEN;
renderKeymap();
