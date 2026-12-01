'use strict';
(() => {
/* =========================================================
   공통 유틸
   ========================================================= */
const DEG = 180 / Math.PI;
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const rsign = () => Math.random() < 0.5 ? -1 : 1;
function ang3(a, b, c) {
  const ax = a.x - b.x, ay = a.y - b.y, az = a.z - b.z, cx = c.x - b.x, cy = c.y - b.y, cz = c.z - b.z;
  const n = Math.hypot(ax, ay, az) * Math.hypot(cx, cy, cz) || 1;
  return Math.acos(clamp((ax * cx + ay * cy + az * cz) / n, -1, 1)) * DEG;
}
function load(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } }
function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }

const VISION_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL_URLS = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
};

/* =========================================================
   설정 · 상태
   ========================================================= */
const DEF = { hand: 'R', view: 'front', level: 'normal', shots: '10', timer: '0', mirror: 'true', model: 'full', sound: true, voice: true, cam: '', refMode: 'default', ghost: 'true', ghostFlip: 'false' };
const settings = Object.assign({}, DEF, load('ft_settings', {}));
const saveSettings = () => store('ft_settings', settings);
const isMirror = () => settings.mirror === 'true';
const isSide = () => settings.view === 'side';
const lvlK = () => ({ easy: 1.4, normal: 1, hard: 0.7 }[settings.level] || 1);

let student = load('ft_student', { name: '', cls: '' });
let profile = null;           // 카메라 보정 결과
let phase = 'none';           // calib | coach | practice
let current = 'scr-home';

const video = $('#video'), cv = $('#cv'), ctx = cv.getContext('2d');
const rv = $('#rimview'), rctx = rv.getContext('2d');
cv.width = 1280; cv.height = 720;

/* =========================================================
   화면 전환 · 상단바
   ========================================================= */
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  current = id;
  if (id !== 'scr-stage') { phase = 'none'; rimShow(false); Voice.stop(); $('#hud-timer').hidden = true; }
  updateWho();
}
function updateWho() {
  $('#who').textContent = student.name ? `👤 ${student.name}${student.cls ? ' · ' + student.cls : ''}` : '';
}
function syncToggles() {
  SFX.setEnabled(settings.sound); Voice.setEnabled(settings.voice);
  $('#btn-sound').classList.toggle('off', !settings.sound);
  $('#btn-voice').classList.toggle('off', !settings.voice);
}
$('#btn-sound').onclick = () => { settings.sound = !settings.sound; saveSettings(); syncToggles(); SFX.init(); SFX.beep(); };
$('#btn-voice').onclick = () => { settings.voice = !settings.voice; saveSettings(); syncToggles(); if (settings.voice) Voice.say('음성 안내를 켰어요.', { force: true }); };
$('#btn-full').onclick = toggleFull;
$('#btn-home').onclick = () => show('scr-home');
function toggleFull() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => { });
}

let hudTimer = null, toastTimer = null;
function hudMsg(html, ms = 1300) {
  const el = $('#hud-msg'); el.innerHTML = html; el.classList.add('show');
  clearTimeout(hudTimer); hudTimer = setTimeout(() => el.classList.remove('show'), ms);
}
function toast(text, ms = 2600) {
  const el = $('#hud-toast'); el.textContent = text; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/* =========================================================
   홈 · 설정 화면
   ========================================================= */
$('#in-name').value = student.name; $('#in-cls').value = student.cls;
$('#btn-start').onclick = () => {
  SFX.init();
  student = { name: $('#in-name').value.trim(), cls: $('#in-cls').value.trim() };
  if (!student.name) { $('#in-name').focus(); $('#in-name').placeholder = '이름을 입력해 주세요!'; SFX.error(); return; }
  store('ft_student', student);
  SFX.beep();
  openSetup();
};
$('#btn-records').onclick = () => { renderRecords(); show('scr-records'); };
$('#btn-guide').onclick = () => { renderTally(); show('scr-guide'); };
$('#btn-ref').onclick = () => { SFX.init(); Ref.open(); };

function openSetup() {
  document.querySelectorAll('.seg').forEach(seg => {
    const key = seg.dataset.key;
    seg.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', String(settings[key]) === b.dataset.v);
      b.onclick = () => {
        settings[key] = b.dataset.v; saveSettings(); SFX.tick();
        seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        if (key === 'model' && landmarker && loadedModel !== settings.model) { try { landmarker.close(); } catch (e) { } landmarker = null; }
      };
    });
  });
  const ref = window.Ref && Ref.active;
  $('#ref-note').innerHTML = ref ? `현재 모범 자세: <b>${esc(ref.name)}</b> — '모범 자세 기준'을 고르면 선생님 자세를 중심으로 판정해요.` : '저장된 모범 자세가 없어요. 처음 화면의 <b>🎬 모범 자세 영상 분석</b>에서 만들 수 있어요.';
  const refBtn = document.querySelector('.seg[data-key="refMode"] button[data-v="ref"]');
  refBtn.disabled = !ref;
  if (!ref && settings.refMode === 'ref') { settings.refMode = 'default'; saveSettings(); }
  document.querySelectorAll('.seg[data-key="refMode"] button').forEach(b => b.classList.toggle('on', b.dataset.v === settings.refMode));
  const saved = load('ft_profiles', {})[student.name];
  $('#btn-use-saved').hidden = !saved;
  show('scr-setup');
  listCams();
}
$('#btn-setup-back').onclick = () => show('scr-home');
$('#btn-calib').onclick = () => { SFX.init(); goStage(() => enterCalib()); };
$('#btn-use-saved').onclick = () => {
  SFX.init();
  profile = load('ft_profiles', {})[student.name] || null;
  if (profile && profile.kneeV !== 3) delete profile.standKnee;   // 굽힌 자세가 저장됐을 수 있는 예전 값 → 기본값 사용
  applyBallLook();
  goStage(() => enterCoach(0));
};
$('#sel-cam').onchange = e => {
  settings.cam = e.target.value; saveSettings();
  if (stream) { stopCamera(); }
};

/* =========================================================
   카메라 · 포즈 모델
   ========================================================= */
let stream = null, landmarker = null, loadedModel = null, visionMod = null, fileset = null;

async function listCams() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    const sel = $('#sel-cam');
    sel.innerHTML = '<option value="">기본 카메라</option>' + devs.map((d, i) =>
      `<option value="${esc(d.deviceId)}">${esc(d.label || '카메라 ' + (i + 1))}</option>`).join('');
    sel.value = devs.some(d => d.deviceId === settings.cam) ? settings.cam : '';
  } catch (e) { }
}
function stopCamera() {
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
}
async function startCamera() {
  if (stream && stream.active) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('이 브라우저에서는 카메라를 쓸 수 없어요. 크롬(Chrome)이나 엣지(Edge)로 열어 주세요.');
  const make = (id) => ({ video: Object.assign({ width: { ideal: 1280 }, height: { ideal: 720 } }, id ? { deviceId: { exact: id } } : { facingMode: 'user' }), audio: false });
  try { stream = await navigator.mediaDevices.getUserMedia(make(settings.cam)); }
  catch (e) {
    if (settings.cam && e.name === 'OverconstrainedError') { settings.cam = ''; stream = await navigator.mediaDevices.getUserMedia(make('')); }
    else throw e;
  }
  video.srcObject = stream;
  await video.play();
  for (let i = 0; i < 100 && !video.videoWidth; i++) await new Promise(r => setTimeout(r, 50));
  cv.width = video.videoWidth || 1280; cv.height = video.videoHeight || 720;
  listCams();
}
async function initPose() {
  if (landmarker && loadedModel === settings.model) return;
  setLoading('AI 자세 인식 모델을 불러오는 중이에요...<br><small>처음 한 번은 10~30초 걸릴 수 있어요.</small>');
  landmarker = await createLandmarker(settings.model);
  loadedModel = settings.model;
}
async function ensureVision() {
  if (!visionMod) visionMod = await import(VISION_URL + '/vision_bundle.mjs');
  if (!fileset) fileset = await visionMod.FilesetResolver.forVisionTasks(VISION_URL + '/wasm');
}
async function createLandmarker(model) {
  await ensureVision();
  const opts = d => ({
    baseOptions: { modelAssetPath: MODEL_URLS[model] || MODEL_URLS.full, delegate: d },
    runningMode: 'VIDEO', numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { return await visionMod.PoseLandmarker.createFromOptions(fileset, opts('GPU')); }
  catch (e) { console.warn('GPU 실패, CPU로 전환', e); return await visionMod.PoseLandmarker.createFromOptions(fileset, opts('CPU')); }
}
function setLoading(html, err = false) {
  const el = $('#loading');
  el.classList.remove('hide');
  $('#loading-text').innerHTML = html;
  el.querySelector('.spinner').style.display = err ? 'none' : '';
}
function camErrorText(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return '카메라 사용이 거부되었어요.<br>주소창 왼쪽의 🔒(또는 카메라) 아이콘을 눌러 카메라를 <b>허용</b>한 뒤 다시 시도하세요.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return '연결된 카메라를 찾을 수 없어요. 웹캠 연결을 확인해 주세요.';
  if (n === 'NotReadableError') return '다른 프로그램(줌, 팀즈 등)이 카메라를 사용 중이에요. 그 프로그램을 닫고 다시 시도하세요.';
  if (e && /fetch|import|network|Failed/i.test(String(e.message))) return 'AI 모델을 내려받지 못했어요.<br>인터넷 연결을 확인해 주세요. (처음 실행할 때 인터넷이 필요해요)';
  return '문제가 생겼어요: ' + esc(e && e.message || e);
}
async function goStage(next) {
  show('scr-stage');
  phase = 'none';
  $('#panel').innerHTML = '';
  setLoading('카메라를 켜는 중이에요...<br><small>카메라 사용 허용 창이 뜨면 <b>허용</b>을 눌러 주세요.</small>');
  try {
    await startCamera();
    await initPose();
    $('#loading').classList.add('hide');
    next();
  } catch (e) {
    console.error(e);
    setLoading(camErrorText(e) + '<br><br><button class="btn primary" id="btn-retry">다시 시도</button> <button class="btn" id="btn-err-home">처음으로</button>', true);
    $('#btn-retry').onclick = () => goStage(next);
    $('#btn-err-home').onclick = () => show('scr-home');
  }
}

/* =========================================================
   포즈 처리 (부드럽게 + 지표 계산)
   ========================================================= */
let P = null, M = null, lostFrames = 0, torS = 0;
const R_IDX = { sh: 12, el: 14, wr: 16, pi: 18, ix: 20, th: 22, hip: 24, kn: 26, an: 28 };
const L_IDX = { sh: 11, el: 13, wr: 15, pi: 17, ix: 19, th: 21, hip: 23, kn: 25, an: 27 };
const sidesOf = hand => hand === 'R' ? { S: R_IDX, G: L_IDX } : { S: L_IDX, G: R_IDX };
const sides = () => sidesOf(settings.hand);

function onPose(res) {
  const lm = res.landmarks && res.landmarks[0];
  if (!lm) { if (++lostFrames > 10) { P = null; M = null; } return; }
  lostFrames = 0;
  const wl = res.worldLandmarks[0];
  const W = cv.width, H = cv.height, mir = isMirror();
  const px = lm.map(p => ({ x: (mir ? 1 - p.x : p.x) * W, y: p.y * H, v: p.visibility ?? 1 }));
  const w = wl.map(p => ({ x: mir ? -p.x : p.x, y: p.y, z: p.z }));
  if (!P) { P = { px, w }; }
  else {
    const scale = torS || H * 0.25;
    for (let i = 0; i < px.length; i++) {
      const a = P.px[i], b = px[i];
      const move = Math.hypot(a.x - b.x, a.y - b.y) / scale;
      const al = clamp(0.35 + move * 3, 0.35, 0.9);   // 빠르게 움직일수록 즉시 반응
      a.x = lerp(a.x, b.x, al); a.y = lerp(a.y, b.y, al); a.v = b.v;
      const c = P.w[i], d = w[i];
      c.x = lerp(c.x, d.x, al); c.y = lerp(c.y, d.y, al); c.z = lerp(c.z, d.z, al);
    }
  }
  M = metrics(P);
}

function metrics(P) {
  const torso = Math.max(10, dist(mid(P.px[11], P.px[12]), mid(P.px[23], P.px[24])));
  torS = torS ? lerp(torS, torso, 0.12) : torso;
  return calcMetrics(P, settings.hand, torS);
}
// 무릎 굽힘 각도: 골반 좌우 방향 성분을 빼고 '앞뒤로 굽힌 정도'만 잰다.
// O자·X자 다리처럼 무릎이 옆으로 휘어 있어도 곧게 서면 180°에 가깝게 나온다.
function kneeFlex(w, h, k, a) {
  const lx = w[24].x - w[23].x, ly = w[24].y - w[23].y, lz = w[24].z - w[23].z, L = Math.hypot(lx, ly, lz) || 1;
  const ux = lx / L, uy = ly / L, uz = lz / L;
  const rel = q => {
    const x = q.x - w[k].x, y = q.y - w[k].y, z = q.z - w[k].z, dd = x * ux + y * uy + z * uz;
    return { x: x - dd * ux, y: y - dd * uy, z: z - dd * uz };
  };
  const t = rel(w[h]), s = rel(w[a]);
  const n = Math.hypot(t.x, t.y, t.z) * Math.hypot(s.x, s.y, s.z);
  if (!n) return ang3(w[h], w[k], w[a]);
  return Math.acos(clamp((t.x * s.x + t.y * s.y + t.z * s.z) / n, -1, 1)) * DEG;
}
// 한 프레임의 자세 지표 (실시간 카메라와 영상 분석에서 함께 사용)
function calcMetrics(P, hand, t) {
  const { S, G } = sidesOf(hand), p = P.px, w = P.w;
  const shMid = mid(p[11], p[12]), hipMid = mid(p[23], p[24]);
  const elbow = ang3(w[S.sh], w[S.el], w[S.wr]);
  const knee = (kneeFlex(w, 23, 25, 27) + kneeFlex(w, 24, 26, 28)) / 2;
  const shoulderAng = ang3(w[S.hip], w[S.sh], w[S.el]);
  const fx = p[S.wr].x - p[S.el].x, fy = p[S.wr].y - p[S.el].y;
  const forearmTilt = Math.atan2(Math.abs(fx), -fy) * DEG;
  const outSign = Math.sign(p[S.sh].x - shMid.x) || 1;
  const av = { x: w[S.wr].x - w[S.sh].x, y: w[S.wr].y - w[S.sh].y, z: w[S.wr].z - w[S.sh].z };
  const shW = Math.max(dist(p[11], p[12]), 1);
  return {
    torso: t, elbow, knee, shoulderAng, forearmTilt, outSign, shRatio: shW / t,
    tiltDir: Math.sign(fx) * outSign,                        // +: 손목이 바깥쪽으로 기울어짐
    wristUp: (p[S.sh].y - p[S.wr].y) / t,                    // 어깨 기준 손목 높이 (몸통 길이 단위)
    gWristUp: (p[G.sh].y - p[G.wr].y) / t,
    feet: dist(p[27], p[28]) / shW,
    guideD: dist(p[G.wr], p[S.wr]) / t,
    flare: (p[S.el].x - p[S.sh].x) * outSign / t,
    lateral: (p[S.wr].x - p[S.sh].x) * outSign / t,
    armElev: Math.atan2(-av.y, Math.hypot(av.x, av.z)) * DEG,
    goose: (p[S.ix].y - p[S.wr].y) / t,
    bodyTop: p[0].y - t * 0.55, bodyBot: Math.max(p[27].y, p[28].y), centerX: hipMid.x,
    visOK: [0, 11, 12, S.el, S.wr, 23, 24, 25, 26, 27, 28].every(i => p[i].v > 0.35),
    upperOK: [0, 11, 12, S.el, S.wr, 23, 24].every(i => p[i].v > 0.35),
  };
}

/* =========================================================
   자세 판정 항목
   ========================================================= */
function inR(v, lo, hi) { const w = (hi - lo) * 0.5 * (lvlK() - 1); return v >= lo - w && v <= hi + w; }
const PROF_DEF = { standKnee: 172, elbowStraight: 170, reach: 1.15, torsoN: 0.28 };
const prof = () => Object.assign({}, PROF_DEF, profile || {});
const extThr = () => Math.min(prof().elbowStraight - 14, 162) - (lvlK() - 1) * 20;
const reachThr = () => { const k = lvlK(); return prof().reach * (k > 1 ? 0.6 : k < 1 ? 0.8 : 0.7); };
const bendOf = m => prof().standKnee - m.knee;

// 판정 범위: 기본값 또는 '모범 자세(선생님 시범)'를 중심으로 한 범위
const RANGE_DEF = { elbowL: [62, 110], knee: [8, 42], ballHeight: [0.12, 0.95], armUp: [50, 125], dip: [10, 50], arc: [48, 84] };
const activeRef = () => (settings.refMode === 'ref' && window.Ref && Ref.active) ? Ref.active : null;
function RG(key) {
  const ref = activeRef(), d = RANGE_DEF[key];
  const m = ref && ref.metrics;
  if (!m) return d;
  switch (key) {
    case 'elbowL': return [clamp(m.setElbow - 22, 40, 100), clamp(m.setElbow + 22, 80, 135)];
    case 'knee': return [Math.max(4, m.setBend - 12), Math.max(20, m.setBend + 18)];
    case 'ballHeight': return [m.setWU - 0.3, m.setWU + 0.3];
    case 'armUp': return [m.setShoulderAng - 30, m.setShoulderAng + 30];
    case 'dip': return [Math.max(6, m.dipBend * 0.5), Math.max(30, m.dipBend + 20)];
    case 'arc': return [clamp(m.elev - 16, 30, 70), clamp(m.elev + 16, 60, 90)];
  }
  return d;
}
const inRG = (v, key) => inR(v, ...RG(key));

const CK = {
  feet: { lb: '발 너비 (어깨너비)', joints: () => [27, 28], fn: m => isSide() ? { skip: true, val: '측면 생략' } :
    { ok: inR(m.feet, 0.8, 1.75), val: m.feet.toFixed(1) + '배', hint: m.feet < 0.8 ? '발을 어깨너비만큼 벌리세요.' : '발 간격을 조금 좁히세요.' } },
  knee: { lb: '무릎 살짝 굽히기', joints: () => [25, 26], fn: m => { const b = bendOf(m);
    return { ok: inRG(b, 'knee'), val: Math.round(b) + '°', hint: b < RG('knee')[0] ? '무릎을 살짝 굽혀 주세요.' : '무릎을 너무 많이 굽혔어요. 조금만 펴세요.' }; } },
  elbowL: { lb: '팔꿈치 L자 (약 90°)', joints: () => [sides().S.el], fn: m =>
    ({ ok: inRG(m.elbow, 'elbowL'), val: Math.round(m.elbow) + '°', hint: m.elbow < RG('elbowL')[0] ? '팔꿈치를 조금 펴서 직각(L자)을 만드세요.' : '팔꿈치를 더 접어 L자를 만드세요.' }) },
  forearmV: { lb: '팔꿈치가 공 바로 아래', joints: () => [sides().S.el, sides().S.wr], fn: m =>
    ({ ok: inR(m.forearmTilt, 0, 22), val: Math.round(m.forearmTilt) + '°', hint: '팔뚝을 세워 손목이 팔꿈치 바로 위에 오게 하세요.' }) },
  flare: { lb: '팔꿈치 벌어지지 않기', joints: () => [sides().S.el], fn: m => isSide() ? { skip: true, val: '측면 생략' } :
    { ok: inR(m.flare, -0.38, 0.22), hint: m.flare > 0.22 ? '팔꿈치가 바깥으로 벌어졌어요. 몸 쪽으로 모으세요.' : '팔꿈치가 너무 안쪽이에요. 어깨 앞에 두세요.' } },
  armUp: { lb: '팔꿈치 높이', joints: () => [sides().S.sh], fn: m =>
    ({ ok: inRG(m.shoulderAng, 'armUp'), val: Math.round(m.shoulderAng) + '°', hint: m.shoulderAng < RG('armUp')[0] ? '팔꿈치를 어깨 높이 가까이 들어 올리세요.' : '팔꿈치를 조금 내리세요.' }) },
  ballHeight: { lb: '공 높이 (이마 위)', joints: () => [sides().S.wr], fn: m =>
    ({ ok: inRG(m.wristUp, 'ballHeight'), hint: m.wristUp < RG('ballHeight')[0] ? '공을 이마 위 높이까지 올리세요.' : '공을 조금 내리세요. 이마 앞 높이예요.' }) },
  guide: { lb: '보조 손은 공 옆', joints: () => [sides().G.wr], fn: m =>
    ({ ok: inR(m.guideD, 0.08, 0.9) && m.gWristUp > -0.15, hint: '보조 손을 공 옆에 가볍게 대 주세요.' }) },
  extend: { lb: '팔 끝까지 뻗기', joints: () => [sides().S.el], fn: m =>
    ({ ok: m.elbow >= extThr(), val: Math.round(m.elbow) + '°', hint: '팔을 림을 향해 끝까지 쭉 뻗으세요.' }) },
  reach: { lb: '손을 높이 뻗기', joints: () => [sides().S.wr], fn: m =>
    ({ ok: m.wristUp >= reachThr(), hint: '손을 머리 위로 더 높이 뻗으세요.' }) },
  goose: { lb: '손목 꺾기 (구스넥)', opt: true, joints: () => [sides().S.ix], fn: m =>
    ({ ok: m.goose > -0.08, hint: '손목을 꺾어 손가락이 림 안을 가리키게 하세요. (추천)' }) },
};
function evalCk(id) {
  const c = CK[id]; const r = c.fn(M);
  return Object.assign({ id, lb: c.lb, opt: !!c.opt, ok: false }, r);
}

/* =========================================================
   1단계: 카메라 보정
   ========================================================= */
const CALIB = [
  { title: '① 위치 맞추기', desc: '카메라에서 2~3m 떨어져 <b>머리부터 발끝까지</b> 초록 틀 안에 들어오게 서세요.', say: '카메라 보정을 시작합니다. 머리부터 발끝까지 화면에 보이도록 서 주세요.', hold: 2,
    items: [['c-body', '온몸이 보여요'], ['c-dist', '알맞은 거리'], ['c-center', '화면 가운데'], ['c-light', '밝기 충분']] },
  { title: '② 차렷 자세 측정', desc: '팔을 자연스럽게 내리고 <b>똑바로 서서</b> 3초간 멈추세요. 학생의 체형과 무릎 각도를 측정해요. <small class="muted">O자·X자 다리라서 무릎이 다 펴지지 않아 보여도 괜찮아요. 다 편 자세인지 선생님이 확인하면 그 자세를 기준으로 삼아요.</small>', say: '팔을 내리고 똑바로 서서 3초간 멈춰 주세요.', hold: 3,
    items: [['c-body', '온몸이 보여요'], ['c-straight', '무릎 펴고 똑바로'], ['c-armsdown', '두 팔 내리기']] },
  { title: '③ 팔 뻗기 측정', desc: '<b>슈팅 손</b>을 머리 위로 최대한 쭉 뻗고 2초간 멈추세요. 팔로스루 기준 높이를 측정해요.', say: '슈팅 손을 머리 위로 쭉 뻗고 2초간 멈춰 주세요.', hold: 2,
    items: [['c-up', '손을 머리 위로'], ['c-straightarm', '팔꿈치 쭉 펴기']] },
  { title: '④ 실제 공 들고 보정', desc: '<b>실제 농구공</b>을 슈팅 손바닥 위에 올리고 보조 손을 옆에 대서 <b>이마 위 세트 자세</b>를 3초간 유지하세요. 공의 크기·잡는 위치·색을 측정해 화면 속 공을 내 공과 똑같이 맞춰요.',
    say: '이제 실제 농구공을 들어 주세요. 공을 슈팅 손 위에 올리고 이마 위 세트 자세로 3초간 멈춰 주세요.', hold: 3, ball: true,
    items: [['c-ball', '실제 공이 보여요'], ['c-ballset', '공을 이마 위로 (세트 자세)'], ['c-ballhand', '슈팅 손이 공을 받쳐요']] },
  { title: '⑤ 보정 완료!', desc: '', say: '보정이 끝났어요. 이제 실제 공을 내려놓고 손을 올려 보세요. 화면 속 공이 내 공과 같은 크기로 보여요.', hold: 0, items: [] },
];
const CALIB_DONE = CALIB.length - 1;
const KNEE_AUTO = 165;   // 이 각도 이상이면 무릎을 다 편 것으로 자동 인정
const calib = { i: 0, holdStart: 0, prog: 0, results: [], samples: [], hint: '', bright: 128, brightAt: 0 };
const bcv = document.createElement('canvas'); bcv.width = 32; bcv.height = 18;
function measureBright(now) {
  if (now - calib.brightAt < 600) return;
  calib.brightAt = now;
  const g = bcv.getContext('2d', { willReadFrequently: true });
  g.drawImage(video, 0, 0, 32, 18);
  const d = g.getImageData(0, 0, 32, 18).data; let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  calib.bright = s / (d.length / 4);
}
function enterCalib() {
  profile = null; Gfx.setTint(null);   // 새로 보정 (이전 학생의 공 정보 지우기)
  phase = 'calib'; calib.i = 0; rimShow(false); $('#hud-score').hidden = true;
  startCalibStep();
}
function startCalibStep() {
  const st = CALIB[calib.i];
  calib.holdStart = 0; calib.prog = 0; calib.samples = []; calib.results = []; calib.kh = []; calib.kneeOK = null; calib.kneeAsk = false;
  buildCalibPanel();
  Voice.say(st.say, { force: true });
}
function updateCalib(now) {
  const st = CALIB[calib.i];
  measureBright(now);
  if (calib.i === CALIB_DONE) return;
  const W = cv.width, H = cv.height, { S } = sides();
  const r = [];
  const vis = !!(M && M.visOK);
  let hint = '';
  if (calib.i === 0) {
    const h = vis ? (M.bodyBot - M.bodyTop) / H : 0;
    const cx = vis ? M.centerX / W : 0.5;
    r.push({ id: 'c-body', ok: vis });
    r.push({ id: 'c-dist', ok: vis && h > 0.5 && h < 0.95, val: vis ? Math.round(h * 100) + '%' : '' });
    r.push({ id: 'c-center', ok: vis && cx > 0.3 && cx < 0.7 });
    r.push({ id: 'c-light', ok: calib.bright > 55, val: Math.round(calib.bright) });
    if (!vis) hint = '머리부터 발끝까지 화면에 보이도록 뒤로 물러나 주세요.';
    else if (h >= 0.95) hint = '너무 가까워요. 한두 걸음 뒤로 가세요.';
    else if (h <= 0.5) hint = '너무 멀어요. 한 걸음 앞으로 오세요.';
    else if (cx <= 0.3) hint = (isMirror() ? '오른쪽' : '왼쪽') + '으로 조금 이동하세요.';
    else if (cx >= 0.7) hint = (isMirror() ? '왼쪽' : '오른쪽') + '으로 조금 이동하세요.';
    else if (calib.bright <= 55) hint = '화면이 어두워요. 불을 켜거나 밝은 곳으로 가세요.';
  } else if (calib.i === 1) {
    r.push({ id: 'c-body', ok: vis });
    // 165° 이상이면 자동 통과. 그보다 작으면 다리 모양 때문인지 굽힌 것인지 각도만으로는
    // 구분할 수 없으므로, 가만히 선 상태에서 선생님이 눈으로 보고 확인해야 통과한다.
    if (vis) calib.kh.push({ t: now, k: M.knee }); else calib.kh = [];
    calib.kh = calib.kh.filter(x => now - x.t < 1500);
    const ks = calib.kh.map(x => x.k);
    const steady = ks.length >= 10 && calib.kh[0].t < now - 1200 && Math.max(...ks) - Math.min(...ks) < 7;
    const fullyStraight = vis && M.knee >= KNEE_AUTO;
    // 확인한 뒤 자세가 달라지면 확인을 취소
    if (calib.kneeOK != null && (!vis || Math.abs(M.knee - calib.kneeOK) > 8)) calib.kneeOK = null;
    const personal = vis && !fullyStraight && calib.kneeOK != null;
    const straight = fullyStraight || personal;
    const down = vis && M.wristUp < -0.55 && M.gWristUp < -0.55;
    calib.kneeAsk = vis && !straight && down && steady && M.knee > 130;
    r.push({ id: 'c-straight', ok: straight, val: vis ? Math.round(M.knee) + '°' + (personal ? ' (확인함)' : '') : '' });
    r.push({ id: 'c-armsdown', ok: down });
    hint = !vis ? '온몸이 화면에 보이게 서 주세요.'
      : !down ? '두 팔을 몸 옆으로 내리세요.'
      : !straight ? (calib.kneeAsk ? '무릎을 다 폈다면 선생님이나 친구가 확인 버튼을 눌러 주세요.' : '무릎을 끝까지 펴고 가만히 서 주세요.') : '';
    if (r.every(x => x.ok)) calib.samples.push({ torso: M.torso, knee: M.knee, elbow: M.elbow, h: (M.bodyBot - M.bodyTop) / H, shW: dist(P.px[11], P.px[12]) / M.torso });
  } else if (calib.i === 2) {
    const up = !!(M && M.upperOK) && M.wristUp > 0.55;
    const straightArm = !!(M && M.upperOK) && M.elbow > 145;
    r.push({ id: 'c-up', ok: up, val: M ? M.wristUp.toFixed(2) : '' });
    r.push({ id: 'c-straightarm', ok: straightArm, val: M ? Math.round(M.elbow) + '°' : '' });
    hint = !up ? '슈팅 손을 머리 위로 높이 들어 올리세요.' : !straightArm ? '팔꿈치를 쭉 펴세요.' : '';
    if (up && straightArm) calib.samples.push({ reach: M.wristUp, elbow: M.elbow });
  } else if (CALIB[calib.i].ball) {
    initBallDetector();
    detectRealBall(now);
    const up = !!(M && M.upperOK);
    const setOK = up && M.wristUp > 0 && M.elbow < 140;
    let handOK = false;
    if (RB.found && up) { const h = handPoint(); handOK = dist(h, RB) < RB.r * 2 && RB.y < h.y + RB.r * 0.4; }
    r.push({ id: 'c-ball', ok: RB.found, val: RB.found ? RB.src : (ballDetState === 'loading' ? '준비 중' : '') });
    r.push({ id: 'c-ballset', ok: setOK, val: up ? Math.round(M.elbow) + '°' : '' });
    r.push({ id: 'c-ballhand', ok: handOK });
    hint = (!RB.found && ballDetState === 'loading') ? '공 인식 모델을 준비하고 있어요... 잠시만요.'
      : !RB.found ? '실제 농구공을 슈팅 손 위에 올려 주세요. 공이 손이나 머리에 가리지 않게!'
      : !setOK ? '공을 이마 위로 올려 세트 자세를 만드세요.'
      : !handOK ? '공을 슈팅 손바닥 위에 올려 받쳐 주세요.' : '';
    if (r.every(x => x.ok)) {
      const { hand, d, n } = forearmFrame(), o = { x: RB.x - hand.x, y: RB.y - hand.y }, T = torS;
      calib.samples.push({ rN: RB.r / T, a: (o.x * d.x + o.y * d.y) / T, p: (o.x * n.x + o.y * n.y) / T * canonSign(), color: RB.color, elbow: M.elbow, wu: M.wristUp, x: RB.x, y: RB.y, r: RB.r });
    }
  }
  calib.results = r;
  const allOk = r.every(x => x.ok);
  if (allOk) {
    if (!calib.holdStart) { calib.holdStart = now; SFX.checkOk(); }
    calib.prog = Math.min(1, (now - calib.holdStart) / (st.hold * 1000));
    calib.hint = '좋아요! 그대로 멈춰 있으세요...';
    if (calib.prog >= 1) finishCalibStep();
  } else {
    if (calib.holdStart) SFX.error();
    calib.holdStart = 0; calib.prog = 0;
    if (calib.i > 0) calib.samples = [];
    calib.hint = hint;
    if (hint) Voice.say(hint, { gap: 7000 });
  }
}
function median(a) { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; }
function finishCalibStep() {
  if (calib.i === 1 && calib.samples.length) {
    const s = calib.samples;
    profile = Object.assign(profile || {}, {
      torsoN: median(s.map(x => x.torso)) / cv.height,
      standKnee: clamp(median(s.map(x => x.knee)), 130, 181),
      kneeV: 3,
      elbowStraight: clamp(median(s.map(x => x.elbow)), 150, 180),
      heightN: median(s.map(x => x.h)),
      shW: median(s.map(x => x.shW)),
    });
  } else if (calib.i === 2) {
    const s = calib.samples.length ? calib.samples : [{ reach: PROF_DEF.reach, elbow: PROF_DEF.elbowStraight }];
    profile = profile || {};
    profile.reach = clamp(Math.max(...s.map(x => x.reach)), 0.7, 1.6);
    profile.elbowStraight = clamp(Math.max(profile.elbowStraight || 0, median(s.map(x => x.elbow))), 150, 180);
    profile.hand = settings.hand; profile.date = new Date().toISOString();
    saveProfile();
  } else if (CALIB[calib.i].ball && calib.samples.length >= 5) {
    const s = calib.samples;
    profile = profile || {};
    profile.ballRN = clamp(median(s.map(x => x.rN)), 0.16, 0.4);
    profile.ballOff = { a: clamp(median(s.map(x => x.a)), -0.2, 0.8), p: clamp(median(s.map(x => x.p)), -0.5, 0.5) };
    const cols = s.map(x => x.color).filter(Boolean);
    profile.ballColor = cols.length ? [0, 1, 2].map(k => Math.round(median(cols.map(c => c[k])))) : null;
    profile.ballSet = { elbow: median(s.map(x => x.elbow)), wu: median(s.map(x => x.wu)) };
    const last = s[s.length - 1];
    profile.ballSnap = snapBall(last.x, last.y, last.r);
    profile.ballDate = new Date().toISOString();
    applyBallLook();
    saveProfile();
  }
  SFX.stepClear();
  hudMsg('✔ 완료!', 900);
  calib.i++;
  calib.holdStart = 0; calib.prog = 0;
  if (calib.i === CALIB_DONE) { setTimeout(() => { SFX.catchBall(); }, 500); }
  phase = 'calib-wait';
  // 다음 단계로 넘어가기 전에 다른 화면(자세 교정 등)으로 이동했다면 보정 화면을 다시 그리지 않는다
  setTimeout(() => { if (phase === 'calib-wait') { phase = 'calib'; startCalibStep(); } }, calib.i === CALIB_DONE ? 300 : 900);
}
function saveProfile() {
  const all = load('ft_profiles', {}); all[student.name || '(이름 없음)'] = profile; store('ft_profiles', all);
}

/* =========================================================
   실제 농구공 인식 (AI 물체 인식 'sports ball' + 주황/갈색 색상 인식 보조)
   ========================================================= */
const BALL_MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
let ballDet = null, ballDetState = 'none';     // none | loading | ready | failed
const RB = { found: false, x: 0, y: 0, r: 0, src: '', at: 0, miss: 0, color: null, roi: null };
const roiCv = document.createElement('canvas'); roiCv.width = roiCv.height = 256;
async function initBallDetector() {
  if (ballDet || ballDetState === 'loading' || ballDetState === 'failed') return;
  ballDetState = 'loading';
  try {
    await ensureVision();
    const opts = d => ({ baseOptions: { modelAssetPath: BALL_MODEL, delegate: d }, runningMode: 'IMAGE', scoreThreshold: 0.12, maxResults: 5, categoryAllowlist: ['sports ball', 'orange'] });   // 농구공을 '오렌지'로 보는 경우가 많아 함께 허용
    try { ballDet = await visionMod.ObjectDetector.createFromOptions(fileset, opts('GPU')); }
    catch (e) { ballDet = await visionMod.ObjectDetector.createFromOptions(fileset, opts('CPU')); }
    ballDetState = 'ready';
  } catch (e) { console.warn('공 인식 모델 실패 → 색상 인식만 사용', e); ballDetState = 'failed'; }
}
function handPoint() {
  const { S } = sides(), p = P.px;
  return { x: (p[S.wr].x * 2 + p[S.ix].x + p[S.pi].x) / 4, y: (p[S.wr].y * 2 + p[S.ix].y + p[S.pi].y) / 4 };
}
function forearmFrame() {
  const { S } = sides(), p = P.px;
  let dx = p[S.wr].x - p[S.el].x, dy = p[S.wr].y - p[S.el].y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
  return { hand: handPoint(), d: { x: dx, y: dy }, n: { x: -dy, y: dx } };
}
// 손 기준 공 위치를 '오른손·거울모드' 기준으로 통일해 저장 (설정이 바뀌어도 맞게)
const canonSign = () => (isMirror() ? -1 : 1) * (settings.hand === 'R' ? 1 : -1);
function rgb2hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
}
// 농구공 색: 주황~갈색, 채도가 높아 피부색(채도 낮음)과 구분
const isBallColor = (h, s, v) => h >= 4 && h <= 38 && s >= 0.45 && v >= 0.22;
// 화면 좌표의 정사각형 영역(x0,y0,size)에서 공을 찾는다. maxR: 몸통 대비 최대 반지름
function detectBallIn(x0, y0, size, maxR = 0.45) {
  const W = cv.width, mir = isMirror(), T = torS;
  const rawX0 = mir ? W - (x0 + size) : x0;                 // 화면 좌표 → 카메라 원본 좌표
  const N = roiCv.width, k = size / N;
  const g = roiCv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, N, N);
  try { g.drawImage(video, rawX0, y0, size, size, 0, 0, N, N); } catch (e) { return null; }
  const toDisp = (rx, ry) => ({ x: mir ? W - (rawX0 + rx * k) : rawX0 + rx * k, y: y0 + ry * k });
  let det = null;
  if (ballDetState === 'ready') {
    try {
      const res = ballDet.detect(roiCv);
      let best = null;
      (res.detections || []).forEach(d => { const sc = d.categories[0].score; if (!best || sc > best.sc) best = { sc, b: d.boundingBox }; });
      if (best) {
        const c = toDisp(best.b.originX + best.b.width / 2, best.b.originY + best.b.height / 2);
        det = { x: c.x, y: c.y, r: Math.max(best.b.width, best.b.height) / 2 * k, src: 'AI 인식' };
      }
    } catch (e) { }
  }
  // 색상 분석: 공 색 측정 + AI가 못 찾을 때 보조
  const img = g.getImageData(0, 0, N, N).data;
  const cc = det ? { x: ((mir ? W - det.x : det.x) - rawX0) / k, y: (det.y - y0) / k, r: det.r / k } : null;
  let n = 0, sx = 0, sy = 0, cr = 0, cg = 0, cb = 0;
  for (let y = 0; y < N; y += 2) for (let x = 0; x < N; x += 2) {
    if (cc && Math.hypot(x - cc.x, y - cc.y) > cc.r * 0.9) continue;
    const i = (y * N + x) * 4, hsv = rgb2hsv(img[i], img[i + 1], img[i + 2]);
    if (!isBallColor(hsv[0], hsv[1], hsv[2])) continue;
    n++; sx += x; sy += y; cr += img[i]; cg += img[i + 1]; cb += img[i + 2];
  }
  if (!det && n) {
    const area = n * 4, rD = Math.sqrt(area / Math.PI) * k, c = toDisp(sx / n, sy / n);
    if (rD > T * 0.08 && rD < T * maxR && area > N * N * 0.01) det = { x: c.x, y: c.y, r: rD * 1.08, src: '색상 인식' };
  }
  return { det, color: n > 30 ? [cr / n, cg / n, cb / n] : null };
}
function detectRealBall(now) {
  if (!P || !M || now - RB.at < 70) return;
  RB.at = now;
  const p = P.px, T = torS, { S } = sides();
  // 슈팅 손 주변(공은 손보다 위)만 잘라서 크게 보고 찾는다
  const size = T * 1.6, x0 = p[S.wr].x - size / 2, y0 = p[S.wr].y - T * 0.3 - size / 2;
  RB.roi = { x: x0, y: y0, s: size };
  const res = detectBallIn(x0, y0, size);
  if (!res) return;
  const det = res.det;
  if (det && det.r > T * 0.13) {
    const a = RB.found ? 0.5 : 1;
    RB.x = lerp(RB.x, det.x, a); RB.y = lerp(RB.y, det.y, a); RB.r = lerp(RB.r, det.r, a);
    RB.src = det.src; RB.found = true; RB.miss = 0;
    if (res.color) RB.color = res.color;
  } else if (++RB.miss > 4) RB.found = false;
}
function snapBall(x, y, r) {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 200;
    const s = r * 3.2, g = c.getContext('2d');
    g.drawImage(cv, x - s / 2, y - s / 2, s, s, 0, 0, 200, 200);
    return c.toDataURL('image/jpeg', 0.75);
  } catch (e) { return null; }
}
// 측정한 공 색을 화면 속 공에 입힌다
function applyBallLook() {
  const c = profile && profile.ballColor;
  if (!c) { Gfx.setTint(null); return; }
  Gfx.setTint(rgb2hsv(c[0], c[1], c[2])[1] > 0.25 ? `rgb(${c.join(',')})` : null);
}
function drawRealBallMark() {
  if (!RB.roi) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
  ctx.strokeRect(RB.roi.x, RB.roi.y, RB.roi.s, RB.roi.s);
  if (RB.found) {
    ctx.strokeStyle = '#2fd27a'; ctx.lineWidth = 5; ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.arc(RB.x, RB.y, RB.r, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    const fs = Math.round(Math.max(16, RB.r * 0.35)), t = '🏀 내 공 인식!';
    ctx.font = `800 ${fs}px "Malgun Gothic", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const tw = ctx.measureText(t).width + 14;
    ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(RB.x - tw / 2, RB.y - RB.r - fs * 1.5, tw, fs * 1.4);
    ctx.fillStyle = '#9ff0c4'; ctx.fillText(t, RB.x, RB.y - RB.r - fs * 0.25);
  }
  ctx.restore();
}

/* =========================================================
   2단계: 자세 교정 (B·E·E·F)
   ========================================================= */
const STEPS = [
  { key: 'stance', fig: 'stance', tag: 'B · Balance 균형', title: '발 위치와 균형',
    desc: '발을 <b>어깨너비</b>로 벌리고, 슈팅 손 쪽 발을 반 발짝 앞에 두세요. 무릎은 <b>살짝</b> 굽혀 체중을 양발에 고르게 실어요.',
    say: '발을 어깨너비로 벌리고, 무릎을 살짝 굽혀 보세요.', checks: ['feet', 'knee'] },
  { key: 'elbow', fig: 'elbow', tag: 'E · Elbow 팔꿈치', title: '슈팅 팔 L자 만들기',
    desc: '손바닥 위에 공을 올리고 팔꿈치를 <b>90도(L자)</b>로 접으세요. 팔꿈치는 <b>공 바로 아래</b>, 바깥으로 벌어지지 않게!',
    say: '공을 손바닥 위에 올리고, 팔꿈치를 직각으로 접어 L자를 만드세요.', checks: ['elbowL', 'forearmV', 'flare', 'armUp'] },
  { key: 'setpoint', fig: 'setpoint', tag: 'E · Eyes 시선', title: '세트 포인트와 보조 손',
    desc: '공을 <b>이마 위 높이</b>로 올리고 보조 손은 공 <b>옆</b>에 가볍게 대세요. 눈은 림(카메라)을 바라봐요.',
    say: '공을 이마 위로 올리고, 보조 손을 공 옆에 대세요. 눈은 림을 봅니다.', checks: ['elbowL', 'forearmV', 'ballHeight', 'guide'] },
  { key: 'ready', fig: 'ready', tag: 'B·E·E 종합', title: '전체 준비 자세',
    desc: '지금까지 배운 것을 모두 합쳐요. 발 → 무릎 → 팔꿈치 → 공 높이 → 보조 손을 차례로 확인하세요.',
    say: '이제 준비 자세 전체를 만들어 보세요.', checks: ['feet', 'knee', 'elbowL', 'forearmV', 'flare', 'ballHeight', 'guide'], hold: 2 },
  { key: 'follow', fig: 'follow', tag: 'F · Follow-through', title: '팔로스루',
    desc: '팔을 림 방향 위로 <b>끝까지 쭉</b> 뻗고, 손목을 꺾어 손가락이 림 안을 가리키게 하세요. "쿠키 통에 손 넣기!" 자세를 1.5초 유지!',
    say: '팔을 위로 쭉 뻗고 손목을 꺾어 팔로스루 자세를 유지하세요.', checks: ['extend', 'reach', 'goose'], hold: 1.5 },
  { key: 'motion', fig: 'motion', tag: 'Motion 연결 동작', title: '연결 동작 3회',
    desc: '준비 자세에서 "틱" 소리가 나면 → 무릎을 굽혔다 펴면서 → 팔을 뻗어 팔로스루! 자세 점수 <b>60점 이상</b>으로 3번 성공하세요.',
    say: '준비 자세를 잡고, 무릎을 굽혔다 펴며 슛 동작을 해 보세요. 세 번 성공하면 통과입니다.', motion: 3 },
];
const coach = { i: 0, holdStart: 0, prog: 0, results: [], reps: 0, done: false, hint: '', complete: false };
function enterCoach(i = 0) {
  phase = 'coach';
  Object.assign(coach, { i, holdStart: 0, prog: 0, results: [], reps: 0, done: false, hint: '', complete: false });
  const st = STEPS[i];
  rimShow(!!st.motion); $('#hud-score').hidden = true; $('#hud-timer').hidden = true;
  buildCoachPanel();
  Voice.say(st.say, { force: true });
  if (st.motion) { shotReset(); }
}
function updateCoach(now) {
  if (coach.done || coach.complete) return;
  const st = STEPS[coach.i];
  if (st.motion) { updateShot(now); return; }
  if (!M || !M.visOK) {
    coach.results = []; coach.holdStart = 0; coach.prog = 0;
    coach.hint = '몸 전체가 화면에 보이도록 서 주세요.'; return;
  }
  coach.results = st.checks.map(evalCk);
  const ok = coach.results.every(r => r.ok || r.skip || r.opt);
  if (ok) {
    if (!coach.holdStart) { coach.holdStart = now; SFX.checkOk(); }
    coach.prog = Math.min(1, (now - coach.holdStart) / ((st.hold || 1.5) * 1000));
    coach.hint = '좋아요! 그대로 유지하세요...';
    if (coach.prog >= 1) coachStepClear();
  } else {
    coach.holdStart = 0; coach.prog = 0;
    const bad = coach.results.find(r => !r.ok && !r.skip && !r.opt);
    coach.hint = bad.hint;
    Voice.say(bad.hint, { gap: 6000 });
  }
}
function coachStepClear() {
  coach.done = true;
  SFX.stepClear();
  hudMsg('완벽해요! ✔', 1100);
  Voice.say(['좋아요!', '완벽해요!', '잘했어요!'][coach.i % 3] + ' 다음 단계로 갑니다.', { force: true });
  setTimeout(() => {
    if (phase !== 'coach') return;
    if (coach.i + 1 < STEPS.length) enterCoach(coach.i + 1); else coachComplete();
  }, 1500);
}
function coachComplete() {
  coach.complete = true;
  rimShow(false);
  SFX.fanfare();
  hudMsg('🏅 자세 교정 완료!', 2000);
  Voice.say('자세 교정을 모두 마쳤어요! 이제 이 자세로 자유투를 연습해 봅시다.', { force: true });
  $('#panel').innerHTML = `
    <span class="tag">STEP 2 완료</span>
    <h2>🏅 자세 교정 완료!</h2>
    <div class="steps-bar">${STEPS.map(() => '<i class="done"></i>').join('')}</div>
    <p>B·E·E·F 자세를 모두 익혔어요. 이제 교정된 자세로 <b>가상 자유투</b>를 던져 봅시다. 화면 오른쪽 위 <b>림 뷰</b>에서 공이 날아가는 모습을 볼 수 있어요.</p>
    <div class="hint good">💡 슛 순서: 준비 자세("틱") → 무릎 굽혔다 펴기 → 팔 뻗기 → 손목 꺾기 → 1초 유지</div>
    <div class="btn-row">
      <button class="btn primary big" id="p-practice">슈팅 연습 시작 ▶</button>
      <button class="btn" id="p-again">교정 다시 하기</button>
    </div>`;
  $('#p-practice').onclick = enterPractice;
  $('#p-again').onclick = () => enterCoach(0);
}

/* =========================================================
   슛 동작 인식 (준비 → 릴리스 → 팔로스루)
   ========================================================= */
const shot = { st: 'idle', since: 0, setAt: 0, setWU: 0, maxBend: 0, sf: null, relAt: 0, fol: null, clock: 0, ev: null, snap: null };
function shotReset() { Object.assign(shot, { st: 'idle', since: 0, sf: null, fol: null, ev: null, clock: performance.now() }); }
function captureSet() {
  const out = {};
  ['feet', 'knee', 'elbowL', 'forearmV', 'flare', 'ballHeight', 'guide'].forEach(id => { const r = evalCk(id); out[id] = r.skip ? true : !!r.ok; });
  out.flareVal = M.flare; out.tilt = M.forearmTilt; out.tiltDir = M.tiltDir;
  out.elbowVal = M.elbow; out.wuVal = M.wristUp; out.bendVal = bendOf(M);
  return out;
}
function updateShot(now) {
  if (!['idle', 'set', 'follow'].includes(shot.st)) return;
  if (phase === 'practice' && +settings.timer > 0 && shot.st !== 'follow') {
    const remain = +settings.timer - (now - shot.clock) / 1000;
    if (remain <= 0) { violation(); return; }
  }
  if (!M || !M.upperOK) return;
  const bend = bendOf(M);
  if (shot.st === 'idle') {
    const setLike = M.wristUp > -0.05 && M.elbow < 125 && M.forearmTilt < 45;
    if (setLike) {
      if (!shot.since) shot.since = now;
      else if (now - shot.since > 350) {
        shot.st = 'set'; shot.setAt = now; shot.setWU = M.wristUp; shot.maxBend = bend; shot.sf = captureSet();
        SFX.tick();
      }
    } else shot.since = 0;
  } else if (shot.st === 'set') {
    shot.maxBend = Math.max(shot.maxBend, bend);
    if (M.elbow < 108) { shot.sf = captureSet(); shot.setWU = M.wristUp; }
    const released = (M.elbow > 140 && M.wristUp > shot.setWU + 0.2 && M.wristUp > 0.3) ||
                     (M.elbow > extThr() - 10 && M.wristUp > reachThr() * 0.75);
    if (released) release(now);
    else if (M.wristUp < -0.45) { shot.st = 'idle'; shot.since = 0; }
  } else if (shot.st === 'follow') {
    const f = shot.fol;
    f.maxElbow = Math.max(f.maxElbow, M.elbow);
    if (M.wristUp > f.maxWU) { f.maxWU = M.wristUp; f.elev = M.armElev; f.lat = M.lateral; }
    if (M.wristUp > 0.4) f.goose = Math.max(f.goose, M.goose);
    if (now - shot.relAt > 450) {
      f.held = M.wristUp > reachThr() * 0.55 && M.elbow > extThr() - 20;
      decide();
    }
  }
}
function release(now) {
  shot.st = 'follow'; shot.relAt = now;
  shot.fol = { maxElbow: M.elbow, maxWU: M.wristUp, elev: M.armElev, lat: M.lateral, goose: M.goose, held: false };
  try { shot.snap = cv.toDataURL('image/jpeg', 0.6); } catch (e) { shot.snap = null; }
  if (phase === 'real') { releaseReal(now); return; }
  const b = ballPos || { x: cv.width / 2, y: cv.height / 3, r: 30 };
  const { S } = sides();
  const dx = P.px[S.wr].x - P.px[S.el].x, dy = P.px[S.wr].y - P.px[S.el].y, L = Math.hypot(dx, dy) || 1;
  MF = { t0: now, x: b.x, y: b.y, r: b.r, dx: dx / L, dy: dy / L };
  SFX.whoosh();
  flStart();
}
function evaluateShot() {
  const sf = shot.sf || {}, f = shot.fol, front = !isSide();
  const bend = shot.maxBend;
  const items = [
    { k: 'balance', ok: !!sf.feet, w: 8 },
    { k: 'knee', ok: inRG(bend, 'dip'), w: 12 },
    { k: 'elbow', ok: !!sf.elbowL, w: 12 },
    { k: 'align', ok: !!sf.forearmV && !!sf.flare, w: 14 },
    { k: 'setpoint', ok: !!sf.ballHeight, w: 10 },
    { k: 'guide', ok: !!sf.guide, w: 6 },
    { k: 'extend', ok: f.maxElbow >= extThr(), w: 12 },
    { k: 'arc', ok: inRG(f.elev, 'arc'), w: 10 },
    { k: 'follow', ok: f.held, w: 10 },
    { k: 'goose', ok: f.goose > -0.08, w: 6 },
  ];
  const tw = items.reduce((s, x) => s + x.w, 0);
  const score = Math.round(items.reduce((s, x) => s + (x.ok ? x.w : 0), 0) / tw * 100);

  // 거리(짧다/길다) 오차
  let dist = 0, latE = 0; const why = [];
  const [dLo, dHi] = RG('dip'), [aLo, aHi] = RG('arc');
  if (bend < dLo) { dist -= 0.25 + (dLo - bend) / dLo * 0.3; why.push(['short', 'knee']); }
  else if (bend > dHi + 5) { dist += (bend - dHi - 5) / 25 * 0.5; why.push(['long', 'kneeHigh']); }
  if (f.maxElbow < extThr()) { dist -= 0.1 + clamp((extThr() - f.maxElbow) / 25, 0, 1) * 0.4; why.push(['short', 'extend']); }
  if (!f.held) dist -= 0.12;
  if (f.elev < aLo) { dist -= (aLo - f.elev) / 25 * 0.55; why.push(['short', 'flat']); }
  else if (f.elev > aHi + 2) { dist += (f.elev - aHi - 2) / 10 * 0.3; why.push(['long', 'steep']); }
  if (!sf.ballHeight) dist -= 0.1;
  // 좌우 오차 (+ = 바깥쪽)
  if (front) {
    if (f.lat > 0.28) latE += (f.lat - 0.28) * 1.4;
    else if (f.lat < -0.55) latE += (f.lat + 0.55) * 1.4;
    if (sf.flareVal > 0.22) latE += (sf.flareVal - 0.22) * 1.3;
  }
  if (!sf.forearmV) latE += (sf.tiltDir || rsign()) * clamp((sf.tilt - 22) / 40, 0, 1) * 0.5;
  if (!sf.guide) latE += rsign() * 0.1;
  if (Math.abs(latE) > 0.15) why.push(['side', 'align']);
  const noise = 0.06 * (1.5 - score / 100);
  dist += gauss() * noise; latE += gauss() * noise;

  const e = Math.hypot(dist, latE);
  let outcome;
  if (e < 0.2) outcome = 'swish';
  else if (e < 0.36) outcome = 'in';
  else if (e < 0.56) outcome = Math.abs(dist) > Math.abs(latE) * 1.2 ? (dist < 0 ? 'front' : 'back') : 'rimout';
  else if (dist < -0.95) outcome = 'airball';
  else outcome = Math.abs(dist) > Math.abs(latE) ? (dist < 0 ? 'front' : 'back') : 'side';
  const made = outcome === 'swish' || outcome === 'in';
  const dir = (settings.hand === 'R' ? 1 : -1) * (Math.sign(latE) || rsign());
  const arcF = clamp((f.elev - 40) / 45, 0, 1);

  // 피드백 문장
  let tip;
  const failed = items.filter(x => !x.ok).map(x => x.k);
  if (!made) {
    const dir2 = latE > 0 ? '바깥쪽' : '안쪽';
    if (outcome === 'side' || outcome === 'rimout' && Math.abs(latE) >= Math.abs(dist)) tip = `공이 ${dir2}으로 빗나갔어요. 팔꿈치를 몸 쪽으로 모아 손-팔꿈치-림을 일직선으로!`;
    else if (dist < 0) tip = failed.includes('knee') ? '짧았어요! 무릎을 더 굽혔다 펴서 다리 힘을 실어 주세요.'
      : failed.includes('extend') ? '짧았어요! 팔을 끝까지 쭉 뻗어 주세요.'
      : failed.includes('arc') ? '공이 너무 낮게 날아갔어요. 더 위쪽으로 높은 포물선을 그려 보세요.'
      : '짧았어요! 무릎과 팔을 함께 써서 힘을 더 실어 보세요.';
    else tip = failed.includes('arc') ? '길었어요! 너무 수직으로 던졌어요. 림 쪽(앞쪽)으로 뻗어 주세요.' : '길었어요! 무릎을 조금 덜 굽히고 부드럽게 던져 보세요.';
  } else {
    tip = score >= 100 ? '완벽한 자세예요! 이 느낌을 기억하세요.' : '골인! 다음엔 ' + TIPS[failed[0]].short + ' 더 좋아져요.';
  }
  const raw = { setElbow: sf.elbowVal, setWU: sf.wuVal, setBend: sf.bendVal, dipBend: bend, elev: f.elev, releaseElbow: f.maxElbow, goose: f.goose };
  return { items, score, outcome, made, dir, arcF, tip, bend, failed, elev: f.elev, raw };
}
function decide() {
  const ev = evaluateShot();
  if (phase === 'real') { shot.st = 'cool'; shot.coolAt = performance.now(); recordReal(ev); return; }
  shot.ev = ev; shot.st = 'flight';
  flDecide(ev.outcome, ev.dir, ev.arcF);
}
function onFlightDone() {
  const ev = shot.ev; if (!ev) return;
  if (phase === 'coach') {
    const st = STEPS[coach.i];
    if (ev.score >= 60) {
      coach.reps++; SFX.checkOk();
      toast(`✔ 좋아요! 자세 ${ev.score}점 (${coach.reps}/${st.motion})`);
      Voice.say(`${coach.reps}번 성공!`, { force: true });
    } else {
      SFX.error();
      toast(`자세 ${ev.score}점 — ${TIPS[ev.failed[0]]?.long || ev.tip}`, 4000);
      Voice.say(TIPS[ev.failed[0]]?.long || ev.tip, { force: true });
    }
    coach.lastEv = ev;
    renderLastShot(ev);
    if (coach.reps >= st.motion) { setTimeout(() => { if (phase === 'coach') coachComplete(); }, 1200); shot.st = 'wait'; return; }
    setTimeout(startReturn, 600); shot.st = 'wait';
  } else if (phase === 'practice') {
    recordShot(ev);
  }
}
function violation() {
  shot.st = 'wait';
  SFX.buzzer();
  hudMsg('⏰ 시간 초과!<small>' + settings.timer + '초 안에 슛해야 해요</small>', 1600);
  Voice.say('시간 초과! 바이얼레이션입니다.', { force: true });
  recordShot({ items: [], score: 0, outcome: 'violation', made: false, tip: settings.timer + '초 안에 슛하지 못했어요. 루틴을 짧고 일정하게!', failed: [] }, true);
}

/* =========================================================
   공 그리기 상태 (손에 든 공 / 떠나는 공 / 돌아오는 공)
   ========================================================= */
let ballPos = null, MF = null, RET = null;
function heldBallTarget() {
  const pr = profile || {};
  const r = (pr.ballRN || 0.25) * torS;               // 실제 공 보정값이 있으면 내 공 크기
  const { hand, d, n } = forearmFrame();
  let ux = d.x, uy = d.y - 0.7; const L2 = Math.hypot(ux, uy) || 1; ux /= L2; uy /= L2;
  let x = hand.x + ux * r * 0.95, y = hand.y + uy * r * 0.95;
  if (pr.ballOff) {
    // 실제 공을 잡았던 위치 (팔뚝 방향 기준). 팔을 내렸을 때는 기본 위치와 섞어 자연스럽게
    const T = torS, sgn = canonSign();
    const mx = hand.x + d.x * pr.ballOff.a * T + n.x * pr.ballOff.p * sgn * T;
    const my = hand.y + d.y * pr.ballOff.a * T + n.y * pr.ballOff.p * sgn * T;
    const w = clamp((-d.y + 0.2) / 0.6, 0, 1);
    x = lerp(x, mx, w); y = lerp(y, my, w);
  }
  return { x, y, r, hand };
}
function startReturn() {
  if (phase !== 'practice' && phase !== 'coach') return;
  shot.st = 'return';
  RET = { t0: performance.now(), dur: 750, x0: cv.width * (0.5 + (Math.random() - 0.5) * 0.3) };
  SFX.bounce(0.8);
}
function ballVisibleInHand() {
  if (phase === 'calib') return calib.i === CALIB_DONE;
  if (phase === 'coach') return !coach.complete && (!STEPS[coach.i].motion || shot.st === 'idle' || shot.st === 'set');
  if (phase === 'practice') return shot.st === 'idle' || shot.st === 'set';
  return false;
}

/* =========================================================
   림 뷰 · 공 비행
   ========================================================= */
const FL = { active: false, segs: [], i: 0, t: 0, x: 0, y: 0, r: 0, rot: 0, alpha: 1, behind: false, waiting: false, trail: [], ripple: 0, flash: 0, label: null };
const parts = [];
let rimVisible = false;
function rimShow(v) { rimVisible = v; rv.classList.toggle('show', v); if (!v) FL.active = false; }
function seqBuilder(start, r) {
  let cur = { ...start }, cr = r; const segs = [];
  const B = {
    segs,
    arc(T, apexY, dur, r1, o = {}) {
      const c = { x: (cur.x + T.x) / 2, y: 2 * apexY - 0.5 * (cur.y + T.y) };
      segs.push(Object.assign({ a: cur, c, b: T, dur, r0: cr, r1 }, o)); cur = T; cr = r1; return B;
    },
    hop(T, h, dur, o = {}) { return B.arc(T, Math.min(cur.y, T.y) - h, dur, o.r1 ?? cr, o); },
    line(T, dur, o = {}) { const r1 = o.r1 ?? cr; segs.push(Object.assign({ a: cur, c: null, b: T, dur, r0: cr, r1 }, o)); cur = T; cr = r1; return B; },
  };
  return B;
}
function flStart() {
  const w = rv.width, h = rv.height, G = Gfx.hoopGeom(w, h);
  Object.assign(FL, { active: true, segs: [], i: 0, t: 0, trail: [], alpha: 1, behind: false, waiting: true, rot: 0, label: null });
  const r0 = G.br * 3.4;
  FL.x = w / 2; FL.y = h + r0; FL.r = r0;
  FL.segs.push({ a: { x: w / 2, y: h + r0 }, c: null, b: { x: w / 2, y: h * 0.64 }, dur: 0.42, r0, r1: G.br * 1.9 });
}
function flLabel(text, color) { FL.label = { text, color, t0: performance.now() }; }
function confetti(x, y) {
  const cols = ['#ff7a1a', '#ffd23d', '#2fd27a', '#4da3ff', '#ff4d9a', '#fff'];
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2, s = 120 + Math.random() * 320;
    parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 200, life: 1.4 + Math.random(), age: 0, c: cols[i % cols.length], s: 4 + Math.random() * 5, rot: Math.random() * 6 });
  }
}
function flDecide(outcome, d, arcF) {
  const w = rv.width, h = rv.height, G = Gfx.hoopGeom(w, h);
  const { x: hx, y: hy, rx, ry, br, netH, boardH } = G;
  const s0 = FL.segs[0];
  const B = seqBuilder(s0.b, s0.r1);
  const apex = hy - h * (0.16 + 0.16 * arcF);
  const T = 0.72;
  const made = () => { SFX.cheer(); confetti(hx, hy); FL.flash = 1; };
  const miss = () => SFX.aww();
  switch (outcome) {
    case 'swish':
      B.arc({ x: hx, y: hy - br * 0.35 }, apex, T, br)
        .line({ x: hx, y: hy + netH * 0.9 }, 0.26, { behind: true, onStart: () => { SFX.swish(); FL.ripple = 1; flLabel('클린슛! 🎯', '#2fd27a'); } })
        .line({ x: hx + (Math.random() - 0.5) * 10, y: h + br * 2 }, 0.45, { behind: true, fade: true, onStart: made });
      break;
    case 'in':
      B.arc({ x: hx + d * rx * 0.72, y: hy - br * 0.7 }, apex, T, br)
        .hop({ x: hx - d * rx * 0.15, y: hy - br * 0.6 }, br * 2.2, 0.38, { onStart: () => SFX.rim(0.9) })
        .hop({ x: hx, y: hy - br * 0.4 }, br * 0.7, 0.2, { onStart: () => SFX.rim(0.4) })
        .line({ x: hx, y: hy + netH * 0.9 }, 0.3, { behind: true, onStart: () => { SFX.net(); FL.ripple = 0.7; flLabel('골인! 🏀', '#2fd27a'); } })
        .line({ x: hx, y: h + br * 2 }, 0.45, { behind: true, fade: true, onStart: made });
      break;
    case 'rimout':
      B.arc({ x: hx + d * rx * 0.85, y: hy - br * 0.6 }, apex, T, br)
        .hop({ x: hx + d * rx * 0.2, y: hy - br * 0.7 }, br * 1.6, 0.35, { onStart: () => SFX.rim(1) })
        .hop({ x: hx + d * rx * 2.4, y: hy + br * 2 }, br * 1.8, 0.45, { onStart: () => { SFX.rim(0.6); flLabel('아깝다! 림 아웃', '#ffc53d'); } })
        .line({ x: hx + d * rx * 3, y: h + br * 3 }, 0.55, { fade: true, onStart: miss });
      break;
    case 'front':
      B.arc({ x: hx + d * rx * 0.15, y: hy + ry * 0.55 - br * 0.8 }, hy - h * (0.08 + 0.1 * arcF), T * 0.95, br)
        .hop({ x: hx + d * rx * 0.7, y: hy + br * 5 }, br * 1.4, 0.5, { r1: br * 1.6, onStart: () => { SFX.rim(1); flLabel('짧아요! (앞 림)', '#ff4d5e'); } })
        .line({ x: hx + d * rx * 1.1, y: h + br * 3 }, 0.5, { r1: br * 2.2, fade: true, onStart: miss });
      break;
    case 'back':
      B.arc({ x: hx + d * rx * 0.3, y: hy - boardH * 0.45 }, hy - h * 0.36, T, br * 0.95)
        .line({ x: hx + d * rx * 0.55, y: hy - br * 0.4 }, 0.28, { onStart: () => { SFX.backboard(); flLabel('길어요! (백보드)', '#ff4d5e'); } })
        .hop({ x: hx + d * rx * 1.8, y: hy + br * 3 }, br * 1.5, 0.45, { r1: br * 1.1, onStart: () => SFX.rim(0.8) })
        .line({ x: hx + d * rx * 2.4, y: h + br * 3 }, 0.5, { fade: true, onStart: miss });
      break;
    case 'side':
      B.arc({ x: hx + d * rx * 1.05, y: hy - br * 0.4 }, apex, T, br)
        .hop({ x: hx + d * rx * 2.8, y: hy + br * 2.5 }, br * 1.2, 0.45, { onStart: () => { SFX.rim(1); flLabel(d * (settings.hand === 'R' ? 1 : -1) > 0 ? '바깥쪽으로 빗나감' : '안쪽으로 빗나감', '#ff4d5e'); } })
        .line({ x: hx + d * rx * 3.3, y: h + br * 3 }, 0.5, { fade: true, onStart: miss });
      break;
    case 'airball':
    default:
      B.arc({ x: hx + d * rx * 1.6, y: hy + br * 4 }, hy - h * 0.05, T * 1.05, br * 1.1)
        .line({ x: hx + d * rx * 2, y: h + br * 3 }, 0.5, { r1: br * 1.3, fade: true, onStart: () => { miss(); flLabel('에어볼 😅', '#ff4d5e'); } });
  }
  FL.segs.push(...B.segs);
  FL.waiting = false;
}
function updateFlight(dt) {
  if (!FL.active) return;
  const s = FL.segs[FL.i];
  if (!s) { if (!FL.waiting) { FL.active = false; onFlightDone(); } return; }
  if (!s.started) { s.started = true; s.onStart && s.onStart(); }
  FL.t += dt;
  const k = Math.min(1, FL.t / s.dur);
  if (s.c) { const u = 1 - k; FL.x = u * u * s.a.x + 2 * u * k * s.c.x + k * k * s.b.x; FL.y = u * u * s.a.y + 2 * u * k * s.c.y + k * k * s.b.y; }
  else { FL.x = lerp(s.a.x, s.b.x, k); FL.y = lerp(s.a.y, s.b.y, k); }
  FL.r = lerp(s.r0, s.r1, k);
  FL.behind = !!s.behind;
  FL.alpha = s.fade ? 1 - k * k : 1;
  FL.rot -= dt * 9;
  FL.trail.push({ x: FL.x, y: FL.y, r: FL.r }); if (FL.trail.length > 8) FL.trail.shift();
  if (k >= 1) {
    if (FL.i === FL.segs.length - 1 && FL.waiting) return; // 판정 대기
    FL.i++; FL.t = 0;
  }
}
function drawRimView(now, dt) {
  const g = rctx, w = rv.width, h = rv.height, G = Gfx.hoopGeom(w, h);
  FL.ripple *= Math.pow(0.12, dt); FL.flash *= Math.pow(0.05, dt);
  Gfx.drawCourt(g, w, h, FL.flash);
  Gfx.drawBoard(g, G);
  Gfx.drawRim(g, G, false);
  Gfx.drawNet(g, G, FL.ripple, now / 1000, false);
  const drawB = () => {
    FL.trail.forEach((t, i) => { g.fillStyle = `rgba(255,140,60,${(i / FL.trail.length) * 0.18 * FL.alpha})`; g.beginPath(); g.arc(t.x, t.y, t.r * 0.9, 0, Math.PI * 2); g.fill(); });
    Gfx.drawBall(g, FL.x, FL.y, FL.r, FL.rot, FL.alpha);
  };
  if (FL.active && FL.behind) drawB();
  Gfx.drawRim(g, G, true);
  Gfx.drawNet(g, G, FL.ripple, now / 1000, true);
  if (FL.active && !FL.behind) drawB();
  // 파티클
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.age += dt; if (p.age > p.life) { parts.splice(i, 1); continue; }
    p.vy += 600 * dt; p.vx *= 0.99; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += dt * 8;
    g.save(); g.globalAlpha = 1 - p.age / p.life; g.translate(p.x, p.y); g.rotate(p.rot); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore();
  }
  // 라벨 / 안내
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (FL.label) {
    const age = (now - FL.label.t0) / 1000;
    if (age < 2.2) {
      const sc = Math.min(1, age * 5);
      g.save(); g.globalAlpha = age > 1.7 ? (2.2 - age) / 0.5 : 1;
      g.font = `900 ${Math.round(46 * sc)}px "Malgun Gothic", sans-serif`;
      g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,0.7)'; g.strokeText(FL.label.text, w / 2, h * 0.82);
      g.fillStyle = FL.label.color; g.fillText(FL.label.text, w / 2, h * 0.82);
      g.restore();
    }
  } else if (!FL.active) {
    g.font = '700 24px "Malgun Gothic", sans-serif';
    g.fillStyle = 'rgba(255,255,255,0.85)';
    const txt = shot.st === 'set' ? '좋아요! 이제 슛! 🏀' : shot.st === 'return' ? '공을 받으세요' : '준비 자세를 잡으세요';
    g.fillText(txt, w / 2, h * 0.84);
  }
  g.font = '700 16px "Malgun Gothic", sans-serif'; g.fillStyle = 'rgba(255,255,255,0.55)'; g.textAlign = 'left';
  g.fillText('🎯 림 뷰 · 자유투 라인 4.6m', 14, 22);
}

/* =========================================================
   3단계: 슈팅 연습
   ========================================================= */
const prac = { shots: [], streak: 0, bestStreak: 0, finished: false, startedAt: 0 };
function enterPractice() {
  phase = 'practice';
  Object.assign(prac, { shots: [], streak: 0, bestStreak: 0, finished: false, startedAt: Date.now() });
  rimShow(true); $('#hud-score').hidden = false;
  buildPracticePanel(); updateScoreHud();
  shotReset();
  SFX.whistle();
  Voice.say(`자유투 ${settings.shots}개 연습을 시작합니다. 준비 자세에서 틱 소리가 나면 슛하세요!`, { force: true });
  setTimeout(() => { if (phase === 'practice') startReturn(); }, 700);
  shot.st = 'wait';
}
function recordShot(ev, isViolation = false) {
  const made = ev.made;
  prac.shots.push({ made, score: ev.score, outcome: ev.outcome, tip: ev.tip, failed: ev.failed, items: ev.items, snap: isViolation ? null : shot.snap, bend: ev.bend, elev: ev.elev, raw: ev.raw || null });
  if (made) { prac.streak++; prac.bestStreak = Math.max(prac.bestStreak, prac.streak); } else prac.streak = 0;
  if (made) {
    const streakMsg = prac.streak >= 3 ? ` 🔥${prac.streak}연속!` : '';
    toast(`${ev.outcome === 'swish' ? '클린슛!' : '골인!'} 자세 ${ev.score}점${streakMsg}`);
    if (prac.streak >= 3) Voice.say(`${prac.streak}연속 성공!`, { force: true });
    else Voice.say(ev.score >= 100 ? '완벽해요!' : '골인!', { force: true });
  } else if (!isViolation) {
    toast(`자세 ${ev.score}점 — ${ev.tip}`, 4200);
    Voice.say(ev.tip, { force: true });
  }
  updateScoreHud(); renderPracticeStats(); renderLastShot(ev);
  const total = +settings.shots;
  if (prac.shots.length >= total) {
    prac.finished = true; shot.st = 'wait';
    setTimeout(() => { if (phase === 'practice') finishPractice(); }, 2200);
  } else {
    shot.st = 'wait';
    setTimeout(() => { if (phase === 'practice') startReturn(); }, isViolation ? 1600 : 700);
  }
}
function updateScoreHud() {
  const n = prac.shots.length, m = prac.shots.filter(s => s.made).length;
  $('#hud-score').innerHTML = `<span><small>골</small>${m}</span><span><small>시도</small>${n}/${settings.shots}</span><span><small>성공률</small>${n ? Math.round(m / n * 100) : 0}%</span>${prac.streak >= 2 ? `<span>🔥${prac.streak}</span>` : ''}`;
}
function finishPractice() {
  phase = 'none';
  SFX.whistle();
  setTimeout(() => SFX.fanfare(), 500);
  const res = summarize();
  saveRecord({ mode: '가상', att: res.n, made: res.m, form: res.avg, issue: res.topIssue ? TIPS[res.topIssue].name : '-' });
  renderResult(res);
  show('scr-result');
  Voice.say(`연습 끝! ${res.n}개 중 ${res.m}개 성공했어요. 평균 자세 점수는 ${res.avg}점입니다.`, { force: true });
}

/* =========================================================
   메인 루프
   ========================================================= */
let lastT = performance.now(), lastVT = -1, lastPanel = 0;
function frame(now) {
  requestAnimationFrame(frame);
  runFrame(now);
}
function runFrame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
  if (current !== 'scr-stage' || !stream) return;
  if (landmarker && video.readyState >= 2 && video.currentTime !== lastVT) {
    lastVT = video.currentTime;
    try { onPose(landmarker.detectForVideo(video, now)); } catch (e) { console.warn(e); }
  }
  if (phase === 'calib') updateCalib(now);
  else if (phase === 'coach') updateCoach(now);
  else if (phase === 'practice') updateShot(now);
  else if (phase === 'real') updateReal(now);
  updateFlight(dt);
  if (RET && now - RET.t0 > RET.dur) { RET = null; SFX.catchBall(); shotReset(); }
  if (MF && now - MF.t0 > 380) MF = null;
  drawMain(now);
  if (rimVisible) drawRimView(now, dt);
  if (now - lastPanel > 110) { lastPanel = now; tickPanel(now); }
}
requestAnimationFrame(frame);

/* =========================================================
   메인 화면 그리기
   ========================================================= */
const CONN = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32], [15, 19], [16, 20]];
function liveResults() {
  if (phase === 'calib') return [];
  if (phase === 'coach') return coach.results || [];
  if ((phase === 'practice' || phase === 'real') && M && M.visOK && (shot.st === 'idle' || shot.st === 'set')) return PRAC_CHECKS.map(evalCk);
  return [];
}
const PRAC_CHECKS = ['feet', 'knee', 'elbowL', 'forearmV', 'flare', 'ballHeight', 'guide'];
function drawMain(now) {
  const W = cv.width, H = cv.height;
  ctx.save();
  if (isMirror()) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  if (video.readyState >= 2) ctx.drawImage(video, 0, 0, W, H);
  else { ctx.fillStyle = '#0b0e14'; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
  ctx.fillStyle = 'rgba(5,8,15,0.22)'; ctx.fillRect(0, 0, W, H);

  if (phase === 'calib' || phase === 'calib-wait') drawCalibGuide(W, H);
  if (phase === 'calib' && CALIB[calib.i] && CALIB[calib.i].ball) drawRealBallMark();
  if (!P || !M) {
    if (phase !== 'none') {
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(0, H / 2 - 40, W, 80);
      ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.round(H * 0.045)}px "Malgun Gothic", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('사람을 찾는 중... 카메라 앞에 서 주세요', W / 2, H / 2);
    }
    return;
  }
  drawGhost(now);
  // 관절 상태 색
  const st = {};
  liveResults().forEach(r => { if (r.skip) return; (CK[r.id]?.joints() || []).forEach(j => { if (st[j] !== 'bad') st[j] = r.ok ? 'ok' : (r.opt ? st[j] : 'bad'); }); });
  const col = j => st[j] === 'ok' ? '#2fd27a' : st[j] === 'bad' ? '#ff4d5e' : 'rgba(255,255,255,0.8)';
  const p = P.px, lw = Math.max(3, torS * 0.035);
  ctx.lineCap = 'round';
  CONN.forEach(([a, b]) => {
    if (p[a].v < 0.3 || p[b].v < 0.3) return;
    const c = st[a] === 'bad' || st[b] === 'bad' ? '#ff4d5e' : (st[a] === 'ok' || st[b] === 'ok') ? '#2fd27a' : 'rgba(255,255,255,0.75)';
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = lw + 3;
    ctx.beginPath(); ctx.moveTo(p[a].x, p[a].y); ctx.lineTo(p[b].x, p[b].y); ctx.stroke();
    ctx.strokeStyle = c; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(p[a].x, p[a].y); ctx.lineTo(p[b].x, p[b].y); ctx.stroke();
  });
  [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach(j => {
    if (p[j].v < 0.3) return;
    ctx.fillStyle = col(j); ctx.beginPath(); ctx.arc(p[j].x, p[j].y, lw * (st[j] ? 1.3 : 0.9), 0, Math.PI * 2); ctx.fill();
  });

  // 각도 표시
  const { S, G } = sides();
  const showAngles = phase === 'coach' || phase === 'practice' || phase === 'real';
  if (showAngles) {
    const fs = Math.round(Math.max(16, torS * 0.12));
    ctx.font = `800 ${fs}px "Malgun Gothic", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tag = (x, y, t, c) => { const tw = ctx.measureText(t).width + 14; ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(x - tw / 2, y - fs * 0.7, tw, fs * 1.4); ctx.fillStyle = c; ctx.fillText(t, x, y); };
    const ox = M.outSign * torS * 0.35;
    tag(p[S.el].x + ox, p[S.el].y, Math.round(M.elbow) + '°', col(S.el));
    tag((p[25].x + p[26].x) / 2, (p[25].y + p[26].y) / 2 - torS * 0.25, '무릎 ' + Math.round(bendOf(M)) + '°', col(25));
  }

  // 손에 든 공
  let target = null;
  if (ballVisibleInHand()) {
    target = heldBallTarget();
    ballPos = ballPos ? { x: lerp(ballPos.x, target.x, 0.7), y: lerp(ballPos.y, target.y, 0.7), r: lerp(ballPos.r, target.r, 0.2) } : { x: target.x, y: target.y, r: target.r };
    const c = ballPos, r = c.r;
    const gw = p[G.wr];
    const gNear = dist(gw, c) < r * 2.4;
    Gfx.drawPalm(ctx, c, r, target.hand);
    if (gNear) Gfx.drawPalm(ctx, c, r * 0.9, gw);
    if (isSide()) {
      // 측면: 손바닥이 공 아래를 받치고 손가락이 공을 감싼 모습
      Gfx.drawBall(ctx, c.x, c.y, r, 0);
      Gfx.drawFingers(ctx, c, r, target.hand, 1, 5);
      if (gNear) Gfx.drawFingers(ctx, c, r * 0.95, gw, 0.8, 3);
    } else {
      // 정면: 손은 공 뒤, 손가락 끝이 공 가장자리로 보이고 보조 손은 옆에서 받침
      Gfx.drawFingersBehind(ctx, c, r, target.hand, 1, 5);
      Gfx.drawBall(ctx, c.x, c.y, r, 0);
      if (gNear) Gfx.drawFingers(ctx, c, r * 0.95, gw, 0.7, 3);
    }
  } else if (RET && P) {
    target = heldBallTarget();
    const k = clamp((now - RET.t0) / RET.dur, 0, 1);
    const a = { x: RET.x0, y: H + target.r }, cpt = { x: (RET.x0 + target.x) / 2, y: H * 0.55 }, b = target;
    const u = 1 - k;
    const x = u * u * a.x + 2 * u * k * cpt.x + k * k * b.x, y = u * u * a.y + 2 * u * k * cpt.y + k * k * b.y;
    Gfx.drawBall(ctx, x, y, target.r * (1.15 - 0.15 * k), -k * 8);
    ballPos = { x, y, r: target.r };
  }
  if (MF) {
    const k = clamp((now - MF.t0) / 380, 0, 1);
    Gfx.drawBall(ctx, MF.x + MF.dx * k * H * 0.25, MF.y + (MF.dy - 0.8) * k * H * 0.25, MF.r * (1 - 0.7 * k), -k * 6, 1 - k);
  }

  if (phase === 'real') drawRealOverlay(now);
  // 준비 완료 링 (연습 중 '세트' 상태)
  if ((phase === 'practice' || (phase === 'coach' && STEPS[coach.i]?.motion)) && shot.st === 'set' && ballPos) {
    ctx.strokeStyle = 'rgba(47,210,122,0.9)'; ctx.lineWidth = 4; ctx.setLineDash([8, 8]); ctx.lineDashOffset = -now / 30;
    ctx.beginPath(); ctx.arc(ballPos.x, ballPos.y, ballPos.r * 1.45, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }

  // 시간 제한
  const tEl = $('#hud-timer');
  if (phase === 'practice' && +settings.timer > 0 && (shot.st === 'idle' || shot.st === 'set')) {
    const remain = Math.max(0, +settings.timer - (now - shot.clock) / 1000);
    tEl.hidden = false; tEl.textContent = Math.ceil(remain); tEl.classList.toggle('urgent', remain < 2.5);
  } else tEl.hidden = true;
}
function drawCalibGuide(W, H) {
  const ok = calib.results.length && calib.results.every(r => r.ok);
  const x0 = W * 0.3, x1 = W * 0.7, y0 = H * 0.03, y1 = H * 0.97, L = H * 0.08;
  ctx.strokeStyle = ok ? '#2fd27a' : 'rgba(255,255,255,0.7)'; ctx.lineWidth = 6;
  ctx.beginPath();
  [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]].forEach(([x, y, sx, sy]) => { ctx.moveTo(x + sx * L, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * L); });
  ctx.stroke();
  if (calib.prog > 0) {
    ctx.strokeStyle = '#2fd27a'; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.arc(W / 2, H * 0.5, H * 0.08, -Math.PI / 2, -Math.PI / 2 + calib.prog * Math.PI * 2); ctx.stroke();
  }
}

/* =========================================================
   패널(오른쪽) UI
   ========================================================= */
function checklistHTML(items) {
  return '<ul class="checklist">' + items.map(([id, lb, opt]) => `<li class="ck${opt ? ' opt' : ''}" id="ck-${id}"><span class="ic"></span><span class="lb">${lb}${opt ? ' <small class="muted">(추천)</small>' : ''}</span><span class="val"></span></li>`).join('') + '</ul>';
}
function buildCalibPanel() {
  const st = CALIB[calib.i];
  const bar = CALIB.map((_, i) => `<i class="${i < calib.i ? 'done' : i === calib.i ? 'cur' : ''}"></i>`).join('');
  if (calib.i === CALIB_DONE) {
    const pr = prof();
    const bc = profile && profile.ballColor;
    const ballInfo = profile && profile.ballRN ? `
      <div class="ball-calib">
        ${profile.ballSnap ? `<img src="${profile.ballSnap}" alt="내 공">` : ''}
        <div>
          <b>🏀 내 공 보정 완료</b>
          <small>공 지름: 몸통 길이의 ${Math.round(profile.ballRN * 200)}%</small>
          ${bc ? `<small>공 색: <i class="swatch" style="background:rgb(${bc.join(',')})"></i></small>` : ''}
          ${profile.ballSet ? `<small>공을 들었을 때 팔꿈치 <b>${Math.round(profile.ballSet.elbow)}°</b> ${inRG(profile.ballSet.elbow, 'elbowL') ? '✓ L자 좋아요' : profile.ballSet.elbow > RG('elbowL')[1] ? '→ 더 접어 보세요' : '→ 조금 펴 보세요'}</small>` : ''}
        </div>
      </div>` : `<div class="hint">실제 공 보정을 건너뛰어 기본 크기의 공을 써요.</div>`;
    $('#panel').innerHTML = `
      <span class="tag">STEP 1 · 카메라 보정</span><h2>${st.title}</h2><div class="steps-bar">${bar}</div>
      <p>${esc(student.name)} 학생에게 맞춰 판정 기준을 설정했어요. 실제 공을 내려놓고 손을 올려 보세요. 화면 속 <b>농구공</b>이 손에 보이나요?</p>
      ${ballInfo}
      <div class="measure">
        <div><small>서 있을 때 무릎</small><b>${Math.round(pr.standKnee)}°</b></div>
        <div><small>팔 편 각도</small><b>${Math.round(pr.elbowStraight)}°</b></div>
        <div><small>팔 뻗은 높이</small><b>${pr.reach.toFixed(2)}</b></div>
        <div><small>슈팅 손</small><b>${settings.hand === 'R' ? '오른손' : '왼손'}</b></div>
      </div>
      <div class="hint good">💡 보정값은 이름별로 저장돼요. 다음에는 '저장된 보정값으로 바로 시작'을 누르면 돼요.</div>
      <div class="btn-row">
        <button class="btn primary big" id="p-coach">자세 교정 시작 ▶</button>
        <button class="btn" id="p-skip-practice">바로 슈팅 연습</button>
        <button class="btn small" id="p-recalib">다시 보정</button>
        <button class="btn small" id="p-ballcalib">🏀 ${profile && profile.ballRN ? '공 보정만 다시' : '실제 공 보정 하기'}</button>
      </div>`;
    $('#p-ballcalib').onclick = () => { calib.i = CALIB.findIndex(c => c.ball); phase = 'calib'; startCalibStep(); };
    $('#p-coach').onclick = () => enterCoach(0);
    $('#p-skip-practice').onclick = enterPractice;
    $('#p-recalib').onclick = enterCalib;
    return;
  }
  $('#panel').innerHTML = `
    <span class="tag">STEP 1 · 카메라 보정</span>
    <h2>${st.title}</h2>
    <div class="steps-bar">${bar}</div>
    <p>${st.desc}</p>
    ${checklistHTML(st.items)}
    <div class="hold"><div id="holdbar"></div></div>
    <div class="hint" id="hint">잠시만요...</div>
    ${calib.i === 1 ? '<button class="btn primary" id="p-knee" hidden>✔ 무릎을 다 편 자세가 맞아요 (선생님 확인)</button>' : ''}
    <div class="btn-row"><button class="btn small" id="p-skip">${st.ball ? '공이 없어요 (건너뛰기)' : '이 단계 건너뛰기'}</button></div>`;
  $('#p-skip').onclick = () => { if (phase === 'calib') finishCalibStep(); };
  const kb = $('#p-knee');
  if (kb) kb.onclick = () => { if (phase === 'calib' && calib.kneeAsk && M) { calib.kneeOK = median(calib.kh.map(x => x.k)); SFX.checkOk(); } };
}
function figSVG(kind) {
  const C = '#cfd8e6', D = '#7c8798', O = '#ff7a1a';
  const L = (a, b, c = C, w = 6) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
  const ball = (x, y, r = 12) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#e8772c" stroke="#2a1208" stroke-width="2"/><path d="M${x - r} ${y}H${x + r}M${x} ${y - r}V${y + r}" stroke="#2a1208" stroke-width="1.6"/>`;
  const head = (x, y) => `<circle cx="${x}" cy="${y}" r="12" fill="${C}"/>`;
  const txt = (x, y, t, c = O) => `<text x="${x}" y="${y}" fill="${c}" font-size="13" font-weight="800" font-family="sans-serif">${t}</text>`;
  const legs = bent => bent ? L([95, 100], [108, 135]) + L([108, 135], [96, 170]) + L([96, 170], [112, 172]) + L([92, 100], [102, 136], D) + L([102, 136], [88, 170], D)
                            : L([95, 100], [97, 135]) + L([97, 135], [97, 170]) + L([97, 170], [113, 172]) + L([93, 100], [90, 135], D) + L([90, 135], [88, 170], D);
  const body = head(95, 24) + L([95, 38], [95, 100]);
  const hoop = `<path d="M178 40h18M187 40v-28" stroke="${D}" stroke-width="3"/><ellipse cx="180" cy="42" rx="12" ry="3" fill="none" stroke="${O}" stroke-width="3"/>`;
  let s = '';
  if (kind === 'stance') {
    s = head(100, 22) + L([80, 44], [120, 44]) + L([100, 36], [100, 98]) + L([88, 98], [112, 98]) +
      L([80, 44], [74, 92]) + L([120, 44], [126, 92]) + L([88, 98], [83, 134]) + L([83, 134], [80, 170]) + L([112, 98], [117, 134]) + L([117, 134], [120, 170]) +
      `<path d="M80 44V178M120 44V178" stroke="${O}" stroke-width="2" stroke-dasharray="5 5"/>` + txt(60, 182, '어깨너비') + txt(130, 140, '살짝 굽힘', '#2fd27a');
  } else if (kind === 'elbow') {
    s = body + legs(false) + L([95, 46], [122, 62]) + L([122, 62], [122, 34]) + ball(126, 20) + L([95, 46], [112, 70], D) + L([112, 70], [116, 40], D) +
      `<path d="M122 50 h-10 v12" fill="none" stroke="${O}" stroke-width="2.5"/>` + txt(130, 70, '90°') + hoop;
  } else if (kind === 'setpoint') {
    s = body + legs(false) + L([95, 46], [120, 58]) + L([120, 58], [120, 28]) + ball(124, 14) + L([95, 46], [108, 64], D) + L([108, 64], [112, 22], D) +
      `<path d="M102 22 L172 38" stroke="${O}" stroke-width="2" stroke-dasharray="4 4"/>` + txt(120, 102, '이마 위 · 림 보기') + hoop;
  } else if (kind === 'ready') {
    s = body + legs(true) + L([95, 46], [120, 58]) + L([120, 58], [120, 28]) + ball(124, 14) + L([95, 46], [108, 64], D) + L([108, 64], [112, 22], D) + hoop + txt(118, 150, 'B·E·E', '#2fd27a');
  } else if (kind === 'follow') {
    s = body + L([95, 100], [97, 135]) + L([97, 135], [97, 168]) + L([97, 168], [110, 174]) + L([93, 100], [90, 135], D) + L([90, 135], [90, 168], D) +
      L([95, 46], [118, 26]) + L([118, 26], [138, 8]) + L([138, 8], [146, 18], O, 5) + L([95, 46], [108, 40], D) + L([108, 40], [116, 20], D) + ball(168, 12, 9) + hoop +
      txt(120, 66, '쭉 뻗고') + txt(120, 82, '손목 꺾기');
  } else {
    s = `<g opacity=".35">${body}${legs(true)}${L([95, 46], [120, 58])}${L([120, 58], [120, 28])}</g>` + body + L([95, 100], [97, 135]) + L([97, 135], [97, 168]) +
      L([95, 46], [118, 26]) + L([118, 26], [138, 8]) + L([138, 8], [146, 18], O, 5) + `<path d="M60 150 q-20 -40 10 -70" fill="none" stroke="${O}" stroke-width="3" marker-end="url(#ar)"/>` + hoop + txt(20, 182, '굽혔다 → 펴며 → 슛!');
  }
  return `<svg viewBox="0 0 200 188"><defs><marker id="ar" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="${O}"/></marker></defs>${s}</svg>`;
}
function buildCoachPanel() {
  const st = STEPS[coach.i];
  const bar = STEPS.map((_, i) => `<i class="${i < coach.i ? 'done' : i === coach.i ? 'cur' : ''}"></i>`).join('');
  const list = st.motion ? '' : checklistHTML(st.checks.map(id => [id, CK[id].lb, CK[id].opt]));
  $('#panel').innerHTML = `
    <span class="tag">STEP 2 · ${st.tag}</span>
    <h2>${coach.i + 1}. ${st.title}</h2>
    <div class="steps-bar">${bar}</div>
    ${coachDemoHTML(st)}
    <p>${st.desc}</p>
    ${list}
    ${st.motion ? `<div class="stat-grid"><div class="stat"><b id="rep-n">0/${st.motion}</b><small>성공 횟수</small></div><div class="stat" style="grid-column:span 2"><b id="rep-state">대기</b><small>동작 상태</small></div></div><div id="last-shot"></div>` : '<div class="hold"><div id="holdbar"></div></div>'}
    <div class="hint" id="hint">자세를 잡아 보세요.</div>
    <div class="btn-row">
      ${coach.i > 0 ? '<button class="btn small" id="p-prev">◀ 이전</button>' : ''}
      <button class="btn small" id="p-skip">건너뛰기 ▶ <small class="muted">(Space)</small></button>
      <button class="btn small" id="p-say">🔈 다시 듣기</button>
    </div>`;
  if (coach.i > 0) $('#p-prev').onclick = () => enterCoach(coach.i - 1);
  bindCoachDemo(st);
  $('#p-skip').onclick = skipCoachStep;
  $('#p-say').onclick = () => Voice.say(st.say, { force: true });
}
// 모범 자세(선생님 시범)가 있으면 사진·겹쳐보기·시범 영상을 보여 준다
const STEP_KEY = { stance: 'set', elbow: 'set', setpoint: 'set', ready: 'dip', follow: 'follow', motion: 'release' };
const KEY_NAME = { set: '준비 자세', dip: '무릎 최저점', release: '릴리스', follow: '팔로스루' };
let demoMode = 'photo';
function coachDemoHTML(st) {
  const ref = window.Ref && Ref.active;
  if (!ref || demoMode === 'fig') {
    return `<div class="demo">${figSVG(st.fig)}</div>` + (ref ? '<div class="ref-tools"><button class="btn small" id="p-photo">🎬 시범 사진 보기</button></div>' : '');
  }
  const key = STEP_KEY[st.key];
  const img = Ref.keyImage(ref, key);
  const ghostOn = settings.ghost !== 'false';
  return `<div class="demo ref-demo">${img ? `<img src="${img}" alt="시범 자세">` : figSVG(st.fig)}<span class="ref-cap">🎬 ${esc(ref.name)} · ${KEY_NAME[key]}</span></div>
    <div class="ref-tools">
      <button class="btn small${ghostOn ? ' on' : ''}" id="p-ghost">👻 겹쳐보기 ${ghostOn ? '켜짐' : '꺼짐'}</button>
      <button class="btn small" id="p-flip" title="겹쳐진 시범 자세의 좌우를 뒤집어요">↔ 좌우</button>
      <button class="btn small" id="p-video">▶ 시범 영상</button>
      <button class="btn small" id="p-fig">그림</button>
    </div>`;
}
function bindCoachDemo(st) {
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on('p-photo', () => { demoMode = 'photo'; buildCoachPanel(); });
  on('p-fig', () => { demoMode = 'fig'; buildCoachPanel(); });
  on('p-ghost', () => { settings.ghost = settings.ghost === 'false' ? 'true' : 'false'; saveSettings(); buildCoachPanel(); });
  on('p-flip', () => { settings.ghostFlip = settings.ghostFlip === 'true' ? 'false' : 'true'; saveSettings(); SFX.tick(); });
  on('p-video', () => Ref.openPlayer(Ref.active, STEP_KEY[st.key]));
}
function drawGhost(now) {
  const ref = window.Ref && Ref.active;
  if (!ref || settings.ghost === 'false' || phase !== 'coach' || coach.complete || !P) return;
  const st = STEPS[coach.i];
  const pose = st.motion ? Ref.motionPose(ref, now) : Ref.keyPose(ref, STEP_KEY[st.key]);
  if (!pose) return;
  const p = P.px, sm = mid(p[11], p[12]), T = torS;
  const fx = (isMirror() ? -1 : 1) * (ref.hand !== settings.hand ? -1 : 1) * (settings.ghostFlip === 'true' ? -1 : 1);
  const pt = i => ({ x: sm.x + pose[i * 2] * T * fx, y: sm.y + pose[i * 2 + 1] * T });
  const lw = Math.max(5, T * 0.06);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(90,210,255,0.45)'; ctx.lineWidth = lw;
  ctx.beginPath();
  CONN.forEach(([a, b]) => { const A = pt(a), B = pt(b); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); });
  ctx.stroke();
  const hd = pt(0);
  ctx.fillStyle = 'rgba(90,210,255,0.35)';
  ctx.beginPath(); ctx.arc(hd.x, hd.y, T * 0.16, 0, Math.PI * 2); ctx.fill();
  ctx.font = `800 ${Math.round(Math.max(14, T * 0.1))}px "Malgun Gothic", sans-serif`; ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(150,230,255,0.95)';
  ctx.fillText('👻 ' + (ref.name || '시범'), hd.x, hd.y - T * 0.28);
  ctx.restore();
}
function skipCoachStep() {
  if (phase !== 'coach' || coach.complete) return;
  if (coach.i + 1 < STEPS.length) enterCoach(coach.i + 1); else coachComplete();
}
function buildPracticePanel() {
  $('#panel').innerHTML = `
    <span class="tag">STEP 3 · 가상 자유투</span>
    <h2>자유투 연습</h2>
    <div class="stat-grid">
      <div class="stat"><b id="st-made">0</b><small>성공</small></div>
      <div class="stat"><b id="st-att">0/${settings.shots}</b><small>시도</small></div>
      <div class="stat"><b id="st-pct">0%</b><small>성공률</small></div>
    </div>
    <div class="shot-dots" id="shot-dots">${Array.from({ length: +settings.shots }, (_, i) => `<i>${i + 1}</i>`).join('')}</div>
    <p style="font-size:14px">준비 자세가 맞으면 공 주위에 <b style="color:#2fd27a">초록 링</b>과 '틱' 소리! 그다음 무릎을 굽혔다 펴며 슛하세요.</p>
    ${checklistHTML(PRAC_CHECKS.map(id => [id, CK[id].lb]))}
    <div class="hint" id="hint">공을 받으면 준비 자세를 잡으세요.</div>
    <div id="last-shot"></div>
    <div class="btn-row">
      <button class="btn small" id="p-end">연습 끝내기</button>
      <button class="btn small" id="p-recoach">자세 교정으로</button>
    </div>`;
  $('#p-end').onclick = () => { if (prac.shots.length) finishPractice(); else show('scr-home'); };
  $('#p-recoach').onclick = () => enterCoach(0);
}
function renderPracticeStats() {
  const n = prac.shots.length, m = prac.shots.filter(s => s.made).length;
  const e1 = $('#st-made'); if (!e1) return;
  e1.textContent = m; $('#st-att').textContent = `${n}/${settings.shots}`; $('#st-pct').textContent = (n ? Math.round(m / n * 100) : 0) + '%';
  const dots = $('#shot-dots').children;
  prac.shots.forEach((s, i) => { if (dots[i]) { dots[i].className = s.made ? 'm' : 'x'; dots[i].textContent = s.made ? '○' : '×'; } });
}
function renderLastShot(ev) {
  const el = $('#last-shot'); if (!el) return;
  if (!ev.items || !ev.items.length) { el.innerHTML = ''; return; }
  el.innerHTML = `
    <div class="form-bar"><b>자세 ${ev.score}점</b><div class="bar"><div style="width:${ev.score}%"></div></div></div>
    <div class="mini-items" style="margin-top:8px">${ev.items.map(it => `<span class="${it.ok ? 'ok' : 'bad'}">${it.ok ? '✓' : '✗'} ${TIPS[it.k].name}</span>`).join('')}</div>`;
}
function tickPanel(now) {
  let results = [], hint = null, prog = null, good = false;
  const kb = $('#p-knee'); if (kb) kb.hidden = !(phase === 'calib' && calib.i === 1 && calib.kneeAsk);
  if (phase === 'calib') { results = calib.results; hint = calib.hint; prog = calib.prog; good = calib.prog > 0; }
  else if (phase === 'coach' && !coach.complete) {
    const st = STEPS[coach.i];
    if (st.motion) {
      const n = $('#rep-n'); if (n) n.textContent = `${coach.reps}/${st.motion}`;
      const s = $('#rep-state');
      const label = { idle: '준비 자세 잡기', set: '✔ 준비 완료 → 슛!', follow: '팔로스루 유지!', flight: '공이 날아가는 중', return: '공 받는 중', wait: '판정 중' }[shot.st] || '';
      if (s) s.textContent = label;
      hint = shot.st === 'set' ? '좋아요! 무릎을 굽혔다 펴면서 팔을 쭉 뻗어 슛!' : shot.st === 'idle' ? (M && M.upperOK ? '공을 이마 위로 올리고 팔꿈치를 L자로 만들어 준비 자세를 잡으세요.' : '몸이 화면에 보이게 서 주세요.') : '팔로스루를 1초간 유지하세요!';
      good = shot.st !== 'idle';
    } else { results = coach.results; hint = coach.hint; prog = coach.prog; good = coach.prog > 0; }
  } else if (phase === 'practice') {
    results = liveResults();
    hint = shot.st === 'set' ? '준비 완료! 무릎을 굽혔다 펴며 슛! 🏀' : shot.st === 'idle' ? (results.find(r => !r.ok && !r.skip)?.hint || '준비 자세를 잡으세요.') : shot.st === 'follow' ? '팔로스루 유지!' : shot.st === 'return' ? '공을 받으세요!' : '';
    good = shot.st === 'set';
  } else if (phase === 'real') {
    results = liveResults();
    hint = shot.st === 'set' ? '준비 완료! 슛! 🏀' : shot.st === 'follow' ? '팔로스루 유지!'
      : shot.st === 'cool' ? '결과를 눌러 주세요 (O / X). 공을 다시 가져오세요.'
      : (M && M.upperOK ? (results.find(r => !r.ok && !r.skip)?.hint || '공을 들고 준비 자세를 잡으세요.') + (RB.found ? ' (🏀 공 인식됨)' : '') : '몸이 화면에 보이게 서 주세요.');
    good = shot.st === 'set';
  }
  results.forEach(r => {
    const el = document.getElementById('ck-' + r.id); if (!el) return;
    el.classList.toggle('ok', !!r.ok && !r.skip); el.classList.toggle('bad', !r.ok && !r.skip); el.classList.toggle('skip', !!r.skip);
    const v = el.querySelector('.val'); if (v) v.textContent = r.val ?? '';
  });
  if (!results.length) document.querySelectorAll('.ck').forEach(el => { if (phase === 'practice' || phase === 'real') el.classList.remove('ok', 'bad'); });
  const hb = $('#holdbar'); if (hb && prog != null) hb.style.width = (prog * 100) + '%';
  const he = $('#hint'); if (he && hint != null) { he.textContent = hint; he.classList.toggle('good', good); }
}

/* =========================================================
   4단계: 실제 공 슛 분석 (카메라로 자세 + 공 궤적 분석, 성공/실패는 친구가 입력)
   ========================================================= */
const real = { shots: [], streak: 0, bestStreak: 0, hist: [] };
let BT = null;       // 릴리스 직후 공 추적
let trail = null;    // 화면에 잠시 남기는 공 궤적
function enterReal() {
  phase = 'real';
  Object.assign(real, { shots: [], streak: 0, bestStreak: 0, hist: [] });
  rimShow(false); $('#hud-score').hidden = false; $('#hud-timer').hidden = true;
  BT = null; trail = null; MF = null; RET = null; RB.found = false;
  buildRealPanel(); updateRealHud();
  shotReset();
  initBallDetector();
  SFX.whistle();
  Voice.say('실제 공 연습을 시작합니다. 평소처럼 자유투를 던지세요. 들어가면 친구가 O, 안 들어가면 X를 눌러 주세요.', { force: true });
}
function updateReal(now) {
  if (shot.st === 'idle' || shot.st === 'set') detectRealBall(now);
  if (BT) trackBall(now);
  if (shot.st === 'cool') {
    // 공을 다시 가져올 때까지(팔을 내릴 때까지) 다음 슛 감지를 쉰다
    if ((now - shot.coolAt > 1200 && M && M.wristUp < -0.25) || now - shot.coolAt > 6000) shotReset();
    return;
  }
  updateShot(now);
}
function releaseReal(now) {
  const s = { made: null, score: null, items: [], outcome: 'pending', tip: '분석 중...', failed: [], snap: shot.snap, raw: null, ball: null, pending: true };
  real.shots.push(s);
  const seed = (RB.found && now - RB.at < 500) ? { x: RB.x, y: RB.y, r: RB.r } : heldBallTarget();
  BT = { t0: now, lastAt: 0, pts: [{ t: now, x: seed.x, y: seed.y, r: seed.r, seed: true }], miss: 0, outSign: M.outSign, shot: s };
  trail = null;
  renderRealPanel();
}
function recordReal(ev) {
  const s = BT && BT.shot && BT.shot.pending ? BT.shot : [...real.shots].reverse().find(x => x.pending);
  if (!s) return;
  const tip = ev.failed.length ? TIPS[ev.failed[0]].long : '자세가 아주 좋아요! 이대로 계속!';
  Object.assign(s, { pending: false, score: ev.score, items: ev.items, failed: ev.failed, raw: ev.raw, tip, outcome: s.made == null ? 'real-unknown' : s.outcome });
  SFX.checkOk();
  toast(`슛 감지! 자세 ${ev.score}점 — ${tip}`, 3800);
  Voice.say(`자세 ${ev.score}점. ${ev.failed.length ? TIPS[ev.failed[0]].long : '좋아요!'}`, { force: true });
  renderRealPanel(); renderLastShot(ev); renderRealBall(s);
}
// 공 추적: 직전 위치와 속도로 다음 위치를 예측하고 그 주변에서 공을 찾는다
function trackBall(now) {
  if (now - BT.lastAt < 30) return;
  BT.lastAt = now;
  const tp = BT.pts.filter(p => !p.seed), last = BT.pts[BT.pts.length - 1];
  let px, py, size;
  if (tp.length >= 2) {
    const a = tp[tp.length - 2], b = tp[tp.length - 1], dt = now - b.t;
    px = b.x + (b.x - a.x) / (b.t - a.t) * dt; py = b.y + (b.y - a.y) / (b.t - a.t) * dt;
    size = Math.max(b.r * 6, torS * 1.1);
  } else { px = last.x; py = last.y - torS * 0.4; size = torS * 2.2; }
  const res = detectBallIn(px - size / 2, py - size / 2, size, 0.7);
  const det = res && res.det;
  if (det && Math.hypot(det.x - px, det.y - py) < size * 0.6) {
    const h = P ? handPoint() : null;   // 손에서 떨어졌는지 판단하려고 그때의 손 위치도 기록
    BT.pts.push({ t: now, x: det.x, y: det.y, r: det.r, away: !h || Math.hypot(det.x - h.x, det.y - h.y) > det.r * 1.6 });
  }
  else BT.miss++;
  if (now - BT.t0 > 1000 || BT.miss > 10 || py < -size * 0.3) finishTrack();
}
function finishTrack() {
  const b = BT; BT = null;
  const tp = b.pts.filter(p => !p.seed);
  let info = { kind: 'lost' };
  // 손을 떠난 뒤의 점들만 써서 직선(속도) 맞추기
  const away = tp.filter(p => p.away);
  const use = (away.length >= 3 ? away : tp).filter((p, i, arr) => p.t - arr[0].t <= 350);
  if (use.length >= 3) {
    const t0 = use[0].t, n = use.length;
    const mt = use.reduce((s, p) => s + (p.t - t0), 0) / n, mx = use.reduce((s, p) => s + p.x, 0) / n, my = use.reduce((s, p) => s + p.y, 0) / n;
    let stt = 0, stx = 0, sty = 0;
    use.forEach(p => { const dt = p.t - t0 - mt; stt += dt * dt; stx += dt * (p.x - mx); sty += dt * (p.y - my); });
    const span = (use[n - 1].t - t0) / 1000;
    const dx = stt ? stx / stt * 1000 : 0, dy = stt ? sty / stt * 1000 : 0, dt = 1;   // px/초
    if (span > 0.06 && Math.hypot(dx, dy) * span > use[0].r * 0.8) {
      info = isSide()
        ? { kind: 'angle', val: Math.atan2(-dy, Math.abs(dx)) * DEG }       // 측면: 실제 발사 각도
        : { kind: 'drift', val: Math.atan2(dx * b.outSign, -dy) * DEG };    // 정면: 좌우로 휜 각도 (+ 바깥쪽)
      info.speed = Math.hypot(dx, dy) / dt / torS;
    }
  }
  trail = { pts: b.pts.map(p => ({ x: p.x, y: p.y, r: p.r })), until: performance.now() + 2600, info };
  const s = b.shot;
  if (s) {
    s.ball = info; s.ballTip = ballTip(info);
    renderRealBall(s);
    if (!s.pending && info.kind !== 'lost') setTimeout(() => Voice.say(s.ballTip, { gap: 0 }), 2500);
  }
}
const ballFmt = b => !b ? '-' : b.kind === 'angle' ? `발사 ${Math.round(b.val)}°` : b.kind === 'drift' ? (Math.abs(b.val) <= 5 ? '똑바로 ✓' : `${b.val > 0 ? '바깥쪽' : '안쪽'} ${Math.round(Math.abs(b.val))}°`) : '추적 못 함';
function ballTip(b) {
  if (!b || b.kind === 'lost') return '공 궤적을 놓쳤어요. (공이 너무 빠르거나 화면 밖으로 나갔어요)';
  const v = Math.round(b.val);
  if (b.kind === 'angle') return v < 42 ? `발사 각도 ${v}° — 공이 낮게 날아갔어요. 더 높은 포물선으로!`
    : v > 62 ? `발사 각도 ${v}° — 너무 높이 던졌어요. 림 쪽으로 조금 더 앞으로 뻗어요.`
    : `발사 각도 ${v}° — 좋은 포물선이에요! (권장 45~58°)`;
  return Math.abs(v) <= 5 ? '공이 림 방향으로 똑바로 나갔어요 ✓'
    : `공이 ${v > 0 ? '바깥쪽' : '안쪽'}으로 ${Math.abs(v)}° 휘어 나갔어요. 팔꿈치-손목-림을 일직선으로!`;
}
function markReal(made) {
  if (phase !== 'real') return;
  SFX.init();
  let s = real.shots.find(x => x.made == null);           // 가장 먼저 던진 미입력 슛부터
  if (!s) { s = { made: null, score: null, items: [], outcome: 'manual', tip: '카메라가 감지하지 못한 슛 (직접 입력)', failed: [], manual: true, ball: null }; real.shots.push(s); }
  s.made = made; s.outcome = made ? 'real-made' : 'real-miss';
  real.hist.push(s);
  if (made) { real.streak++; real.bestStreak = Math.max(real.bestStreak, real.streak); SFX.swish(); setTimeout(() => SFX.cheer(), 150); }
  else { real.streak = 0; SFX.rim(0.8); }
  if (made && real.streak >= 3) hudMsg(`🔥 ${real.streak}연속 성공!`, 1400);
  updateRealHud(); renderRealPanel();
}
function undoReal() {
  const s = real.hist.pop(); if (!s) return;
  if (s.manual) real.shots.splice(real.shots.indexOf(s), 1);
  else { s.made = null; s.outcome = 'real-unknown'; }
  real.streak = 0;
  SFX.tick(); updateRealHud(); renderRealPanel();
}
function deleteLastDetected() {
  for (let i = real.shots.length - 1; i >= 0; i--) {
    if (!real.shots[i].manual && real.shots[i].made == null) { real.shots.splice(i, 1); SFX.tick(); toast('잘못 감지된 슛을 지웠어요.'); break; }
  }
  updateRealHud(); renderRealPanel();
}
function updateRealHud() {
  const dec = real.shots.filter(s => s.made != null), m = dec.filter(s => s.made).length;
  $('#hud-score').innerHTML = `<span><small>골</small>${m}</span><span><small>시도</small>${dec.length}</span><span><small>성공률</small>${dec.length ? Math.round(m / dec.length * 100) : 0}%</span><span><small>📷 분석</small>${real.shots.filter(s => s.items.length).length}</span>`;
}
function buildRealPanel() {
  $('#panel').innerHTML = `
    <span class="tag">STEP 4 · 실제 공 연습</span>
    <h2>📷 실제 공 슛 분석</h2>
    <div class="stat-grid">
      <div class="stat"><b id="rl-made">0</b><small>성공</small></div>
      <div class="stat"><b id="rl-att">0</b><small>시도</small></div>
      <div class="stat"><b id="rl-pct">0%</b><small>성공률</small></div>
    </div>
    <div class="shot-dots" id="rl-dots"></div>
    <div class="btn-row center" style="margin-top:0">
      <button class="btn ok big" id="rl-make">⭕ 성공 <kbd>O</kbd></button>
      <button class="btn bad big" id="rl-miss">❌ 실패 <kbd>X</kbd></button>
    </div>
    <p class="muted" style="font-size:13.5px">카메라가 슛을 자동으로 찾아 <b>자세</b>와 <b>공이 날아간 방향</b>을 분석해요. 들어갔는지는 친구가 눌러 주세요.</p>
    ${checklistHTML(PRAC_CHECKS.map(id => [id, CK[id].lb]))}
    <div class="hint" id="hint">공을 들고 준비 자세를 잡으세요.</div>
    <div id="last-shot"></div>
    <div class="hint good" id="last-ball" hidden></div>
    <div class="btn-row">
      <button class="btn small" id="rl-undo">↶ 되돌리기</button>
      <button class="btn small" id="rl-del">🗑 잘못 감지된 슛 지우기</button>
      <button class="btn small primary" id="rl-end">연습 끝내기</button>
    </div>`;
  $('#rl-make').onclick = () => markReal(true);
  $('#rl-miss').onclick = () => markReal(false);
  $('#rl-undo').onclick = undoReal;
  $('#rl-del').onclick = deleteLastDetected;
  $('#rl-end').onclick = finishReal;
  renderRealPanel();
}
function renderRealPanel() {
  const e = $('#rl-made'); if (!e) return;
  const dec = real.shots.filter(s => s.made != null), m = dec.filter(s => s.made).length;
  e.textContent = m; $('#rl-att').textContent = dec.length; $('#rl-pct').textContent = (dec.length ? Math.round(m / dec.length * 100) : 0) + '%';
  $('#rl-dots').innerHTML = real.shots.map((s, i) =>
    `<i class="${s.made === true ? 'm' : s.made === false ? 'x' : ''}" title="${s.score != null ? '자세 ' + s.score + '점' : '직접 입력'}">${s.made === true ? '○' : s.made === false ? '×' : (s.pending ? '…' : '?')}</i>`).join('');
}
function renderRealBall(s) {
  const el = $('#last-ball'); if (!el || !s.ball) return;
  el.hidden = false;
  el.classList.toggle('good', s.ball.kind !== 'lost' && /✓|좋은/.test(s.ballTip));
  el.textContent = '🏀 ' + s.ballTip;
}
function drawRealOverlay(now) {
  // 들고 있는 실제 공 표시
  if (RB.found && (shot.st === 'idle' || shot.st === 'set')) {
    ctx.save(); ctx.strokeStyle = 'rgba(47,210,122,0.8)'; ctx.lineWidth = 3; ctx.setLineDash([8, 7]);
    ctx.beginPath(); ctx.arc(RB.x, RB.y, RB.r * 1.05, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  const pts = BT ? BT.pts : (trail && now < trail.until ? trail.pts : null);
  if (!pts || pts.length < 2) return;
  const fade = BT ? 1 : clamp((trail.until - now) / 800, 0, 1);
  ctx.save(); ctx.globalAlpha = fade;
  ctx.strokeStyle = '#ffb15c'; ctx.lineWidth = 4; ctx.setLineDash([2, 8]); ctx.lineCap = 'round';
  ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke(); ctx.setLineDash([]);
  pts.forEach((p, i) => { ctx.fillStyle = `rgba(255,140,40,${0.25 + 0.6 * i / pts.length})`; ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(4, p.r * 0.35), 0, Math.PI * 2); ctx.fill(); });
  if (!BT && trail.info && trail.info.kind !== 'lost') {
    const p = pts[pts.length - 1], fs = Math.round(Math.max(18, torS * 0.14)), t = '🏀 ' + ballFmt(trail.info);
    ctx.font = `800 ${fs}px "Malgun Gothic", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(t).width + 16;
    ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(p.x - tw / 2, p.y - fs * 1.9, tw, fs * 1.4);
    ctx.fillStyle = '#ffd28a'; ctx.fillText(t, p.x, p.y - fs * 1.2);
  }
  ctx.restore();
}
// 성공한 슛과 실패한 슛의 자세 차이
function realCompareHTML(shots) {
  const mk = shots.filter(s => s.made === true && s.items.length), ms = shots.filter(s => s.made === false && s.items.length);
  if (!mk.length || !ms.length) return `<h3 style="margin-top:18px">🔍 성공 vs 실패 비교</h3><p class="muted">성공한 슛과 실패한 슛이 모두 카메라로 분석되어야 비교할 수 있어요.</p>`;
  const rate = (arr, k) => { const xs = arr.map(s => s.items.find(i => i.k === k)).filter(Boolean); return xs.length ? xs.filter(i => i.ok).length / xs.length : 0; };
  const rows = Object.keys(TIPS).map(k => ({ k, a: rate(mk, k), b: rate(ms, k) })).map(r => Object.assign(r, { d: r.a - r.b })).sort((x, y) => y.d - x.d);
  const top = rows.find(r => r.d >= 0.25);
  const avg = arr => arr.length ? Math.round(arr.reduce((s, x) => s + x, 0) / arr.length) : null;
  const sc = [avg(mk.map(s => s.score)), avg(ms.map(s => s.score))];
  const kind = (shots.find(s => s.ball && s.ball.kind !== 'lost') || {}).ball;
  const bv = arr => avg(arr.map(s => s.ball && kind && s.ball.kind === kind.kind ? (s.ball.kind === 'drift' ? Math.abs(s.ball.val) : s.ball.val) : null).filter(v => v != null));
  const ballRow = kind ? `<tr><td>${kind.kind === 'angle' ? '평균 발사 각도' : '평균 좌우 휨'}</td><td>${bv(mk) ?? '-'}°</td><td>${bv(ms) ?? '-'}°</td><td></td></tr>` : '';
  return `<h3 style="margin-top:18px">🔍 성공한 슛 vs 실패한 슛</h3>
    ${top ? `<div class="hint good">💡 <b>${TIPS[top.k].name}</b>을(를) 지켰을 때 훨씬 잘 들어갔어요 (성공 ${Math.round(top.a * 100)}% vs 실패 ${Math.round(top.b * 100)}%). 실전에서 가장 신경 쓸 점이에요!</div>` : ''}
    <table class="mtable"><tr><th>항목</th><th>성공 슛</th><th>실패 슛</th><th></th></tr>
      <tr><td>평균 자세 점수</td><td><b>${sc[0]}점</b></td><td><b>${sc[1]}점</b></td><td></td></tr>${ballRow}
      ${rows.map(r => `<tr><td>${TIPS[r.k].name}</td><td>${Math.round(r.a * 100)}%</td><td>${Math.round(r.b * 100)}%</td><td class="${r.d >= 0.25 ? 'ok' : 'info'}">${r.d >= 0.25 ? '◀ 차이 큼' : ''}</td></tr>`).join('')}
    </table>`;
}
function finishReal() {
  if (!real.shots.length) { show('scr-home'); return; }
  phase = 'none';
  prac.shots = real.shots.map(s => Object.assign({}, s, { outcome: s.made === true ? 'real-made' : s.made === false ? 'real-miss' : 'real-unknown' }));
  prac.bestStreak = real.bestStreak;
  const res = summarize();
  res.mode = 'real';
  res.realCmp = realCompareHTML(real.shots);
  saveRecord({ mode: '실제(카메라)', att: res.n, made: res.m, form: res.avg, issue: res.topIssue ? TIPS[res.topIssue].name : '-' });
  renderResult(res);
  show('scr-result');
  SFX.whistle();
  Voice.say(`실제 공 연습 끝! ${res.n}개 중 ${res.m}개 성공했어요. 평균 자세 점수는 ${res.avg}점입니다.`, { force: true });
}

/* =========================================================
   결과 · 피드백
   ========================================================= */
const TIPS = {
  balance: { name: '균형(발)', short: '발을 어깨너비로 벌리면', long: '발을 어깨너비로 벌려 균형을 잡으세요.', real: '자유투 라인 가운데에 발을 어깨너비로 두고, 슈팅 손 쪽 발을 반 발짝 앞에 두세요.' },
  knee: { name: '무릎 사용', short: '무릎을 조금 더 쓰면', long: '무릎을 살짝 굽혔다 펴면서 다리 힘으로 던지세요.', real: '팔 힘만으로 던지면 공이 짧아요. 무릎을 굽혔다 펴는 힘을 공에 실어 주세요.' },
  elbow: { name: '팔꿈치 L자', short: '팔꿈치를 L자로 만들면', long: '준비 자세에서 팔꿈치를 90도로 접어 L자를 만드세요.', real: '공을 잡았을 때 팔꿈치가 직각(L자)이 되는지 거울이나 친구에게 확인받으세요.' },
  align: { name: '팔꿈치 정렬', short: '팔꿈치를 공 아래로 모으면', long: '팔꿈치가 공 바로 아래, 림과 일직선이 되게 하세요.', real: '팔꿈치-손목-공-림이 한 줄이 되어야 좌우로 빗나가지 않아요. 팔꿈치가 바깥으로 벌어지지 않게!' },
  setpoint: { name: '세트 포인트', short: '공을 이마 위로 올리면', long: '공을 이마 위 높이까지 올린 뒤 던지세요.', real: '공은 항상 같은 높이(이마 위)에서 출발해야 일정한 슛이 돼요.' },
  guide: { name: '보조 손', short: '보조 손을 공 옆에 대면', long: '보조 손은 공 옆에서 가볍게 받쳐 주세요.', real: '보조 손은 공 옆에서 받치기만 하고, 슛할 때 밀지 마세요. 엄지로 공을 튕기지 않게!' },
  extend: { name: '팔 뻗기', short: '팔을 끝까지 뻗으면', long: '슛할 때 팔을 끝까지 쭉 뻗으세요.', real: '공을 놓는 순간 팔꿈치가 완전히 펴져야 힘이 끝까지 전달돼요.' },
  arc: { name: '발사 각도', short: '조금 더 높게 던지면', long: '림 위로 높은 포물선을 그리도록 위쪽으로 뻗으세요.', real: '공이 높은 포물선(약 45~55°)을 그리면 림에 들어갈 공간이 넓어져요.' },
  follow: { name: '팔로스루 유지', short: '팔로스루를 유지하면', long: '던진 뒤에도 팔을 1초 동안 그대로 유지하세요.', real: '공이 림에 닿을 때까지 손을 내리지 말고 팔로스루를 유지하세요.' },
  goose: { name: '손목 스냅', short: '손목을 꺾어 주면', long: '손목을 꺾어 손가락이 림 안을 가리키게 하세요.', real: '"쿠키 통에 손 넣기"처럼 손목을 꺾어 공에 백스핀을 주세요.' },
};
function summarize() {
  const sh = prac.shots, dec = sh.filter(s => s.made === true || s.made === false), n = dec.length, m = dec.filter(s => s.made).length;
  const valid = sh.filter(s => s.items && s.items.length);
  const avg = valid.length ? Math.round(valid.reduce((a, s) => a + s.score, 0) / valid.length) : 0;
  const rates = {};
  Object.keys(TIPS).forEach(k => {
    const xs = valid.map(s => s.items.find(i => i.k === k)).filter(Boolean);
    rates[k] = xs.length ? xs.filter(i => i.ok).length / xs.length : 0;
  });
  const issues = Object.entries(rates).sort((a, b) => a[1] - b[1]).filter(([, r]) => r < 0.8).map(([k]) => k);
  const best = valid.filter(s => s.snap).sort((a, b) => b.score - a.score || b.made - a.made)[0];
  const counts = {}; sh.forEach(s => counts[s.outcome] = (counts[s.outcome] || 0) + 1);
  // 학생 평균 원시값 (모범 자세와 비교용)
  const rawAvg = {};
  ['setElbow', 'setWU', 'setBend', 'dipBend', 'elev', 'releaseElbow', 'goose'].forEach(k => {
    const xs = valid.map(s => s.raw && s.raw[k]).filter(v => typeof v === 'number' && isFinite(v));
    rawAvg[k] = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  });
  return { n, m, pct: n ? Math.round(m / n * 100) : 0, avg, rates, issues, topIssue: issues[0], best, counts, bestStreak: prac.bestStreak, rawAvg };
}
const OUT_NAME = { swish: '클린슛', in: '골인(림)', rimout: '림 아웃', front: '짧음', back: '길음', side: '좌우 빗나감', airball: '에어볼', violation: '시간 초과', 'real-made': '성공', 'real-miss': '실패', 'real-unknown': '미입력' };
function gradeOf(avg, pct) {
  const s = avg * 0.6 + pct * 0.4;
  return s >= 90 ? 'A+' : s >= 80 ? 'A' : s >= 70 ? 'B' : s >= 55 ? 'C' : 'D';
}
function renderResult(r) {
  const g = gradeOf(r.avg, r.pct);
  const tips = (r.issues.length ? r.issues.slice(0, 3) : []).map(k => `<li><b>${TIPS[k].name}</b> — ${TIPS[k].real}</li>`).join('') || '<li>모든 항목이 훌륭해요! 실제 공으로도 같은 리듬을 유지하세요.</li>';
  $('#result').innerHTML = `
    <div class="result-head">
      <div class="grade" style="--p:${Math.round(r.avg * 0.6 + r.pct * 0.4)}%"><span>${g}</span></div>
      <div>
        <h2 style="margin:0 0 6px">${esc(student.name)} 학생의 ${r.mode === 'real' ? '실제 공 자유투 결과 <small class="muted">(카메라 분석)</small>' : '자유투 연습 결과'}</h2>
        <p class="muted" style="margin:0">${new Date().toLocaleString('ko-KR')} · ${settings.hand === 'R' ? '오른손' : '왼손'} · 난이도 ${({ easy: '쉬움', normal: '보통', hard: '어려움' })[settings.level]}</p>
        <div class="stat-grid" style="margin-top:12px;max-width:520px">
          <div class="stat"><b>${r.m}/${r.n}</b><small>성공</small></div>
          <div class="stat"><b>${r.pct}%</b><small>성공률</small></div>
          <div class="stat"><b>${r.avg}점</b><small>평균 자세</small></div>
        </div>
      </div>
    </div>
    <div class="result-grid">
      <div>
        <h3>📊 항목별 정확도</h3>
        <div class="item-bars">${Object.keys(TIPS).map(k => { const v = Math.round(r.rates[k] * 100); return `<div class="item-bar"><span>${TIPS[k].name}</span><div class="bar"><div class="${v < 50 ? 'low' : v < 80 ? 'mid' : ''}" style="width:${v}%"></div></div><span>${v}%</span></div>`; }).join('')}</div>
        <h3 style="margin-top:18px">🏀 실제 공 연습 때 집중할 점</h3>
        <ol class="tips">${tips}</ol>
        ${r.realCmp || ''}
      </div>
      <div>
        ${r.best ? `<h3>📸 베스트 자세 (${r.best.score}점)</h3><img class="snap" src="${r.best.snap}" alt="베스트 자세">` : ''}
        ${window.Ref && Ref.active ? Ref.compareHTML(r.rawAvg) : ''}
        <h3 style="margin-top:14px">슛 기록 ${r.bestStreak >= 2 ? `· 최고 ${r.bestStreak}연속 🔥` : ''}</h3>
        <table class="shot-table"><tr><th>#</th><th>결과</th><th>자세</th>${r.mode === 'real' ? '<th>공 궤적</th>' : ''}<th>피드백</th></tr>
          ${prac.shots.map((s, i) => `<tr><td>${i + 1}</td><td>${s.made === true ? '⭕' : s.made === false ? '❌' : '❔'} ${OUT_NAME[s.outcome] || ''}</td><td>${s.score ?? '-'}</td>${r.mode === 'real' ? `<td>${ballFmt(s.ball)}</td>` : ''}<td style="white-space:normal">${esc(s.tip)}</td></tr>`).join('')}
        </table>
      </div>
    </div>
    <div class="btn-row">
      <button class="btn primary big" id="r-real">${r.mode === 'real' ? '🏀 실전 가이드 보기' : '🏀 실제 공 연습하러 가기'}</button>
      <button class="btn" id="r-again">다시 연습</button>
      <button class="btn" id="r-coach">자세 교정 다시</button>
      <button class="btn" id="r-home">처음으로</button>
    </div>`;
  $('#r-real').onclick = () => { renderTally(); show('scr-guide'); };
  $('#r-again').onclick = () => goStage(r.mode === 'real' ? enterReal : enterPractice);
  $('#r-coach').onclick = () => goStage(() => enterCoach(0));
  $('#r-home').onclick = () => show('scr-home');
}

/* =========================================================
   기록 저장 · CSV
   ========================================================= */
function saveRecord(o) {
  const recs = load('ft_records', []);
  recs.push(Object.assign({ date: new Date().toISOString(), name: student.name, cls: student.cls, pct: o.att ? Math.round(o.made / o.att * 100) : 0 }, o));
  store('ft_records', recs);
}
function renderRecords() {
  const recs = load('ft_records', []).slice().reverse();
  const t = $('#rec-table');
  if (!recs.length) { t.innerHTML = '<tr><td class="muted" style="padding:30px;text-align:center">아직 기록이 없어요.</td></tr>'; return; }
  t.innerHTML = '<tr><th>날짜</th><th>이름</th><th>반/번호</th><th>구분</th><th>성공/시도</th><th>성공률</th><th>평균 자세</th><th>보완할 점</th></tr>' +
    recs.map(r => `<tr><td>${new Date(r.date).toLocaleString('ko-KR')}</td><td>${esc(r.name)}</td><td>${esc(r.cls)}</td><td>${esc(r.mode)}</td><td>${r.made}/${r.att}</td><td>${r.pct}%</td><td>${r.form ?? '-'}</td><td>${esc(r.issue ?? '-')}</td></tr>`).join('');
}
$('#btn-rec-back').onclick = () => show('scr-home');
$('#btn-rec-csv').onclick = () => {
  const recs = load('ft_records', []);
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = [['날짜', '이름', '반/번호', '구분', '성공', '시도', '성공률(%)', '평균자세점수', '보완할 점']].concat(
    recs.map(r => [new Date(r.date).toLocaleString('ko-KR'), r.name, r.cls, r.mode, r.made, r.att, r.pct, r.form ?? '', r.issue ?? '']));
  const blob = new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `자유투기록_${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('#btn-rec-clear').onclick = () => {
  if (confirm('저장된 연습 기록을 모두 지울까요? 되돌릴 수 없어요.')) { store('ft_records', []); renderRecords(); }
};

/* =========================================================
   실제 공 연습 기록기
   ========================================================= */
let tally = [];
function renderGuideRef() {
  const el = $('#guide-ref'); if (!el) return;
  const ref = window.Ref && Ref.active;
  el.innerHTML = ref ? Ref.guideHTML(ref) : '';
}
function renderTally() {
  renderGuideRef();
  const m = tally.filter(Boolean).length, n = tally.length;
  $('#tally-made').textContent = m; $('#tally-att').textContent = n; $('#tally-pct').textContent = (n ? Math.round(m / n * 100) : 0) + '%';
  $('#tally-dots').innerHTML = tally.map((v, i) => `<i class="${v ? 'm' : 'x'}">${i + 1}</i>`).join('');
}
function tallyAdd(v) {
  SFX.init(); tally.push(v);
  if (v) { SFX.swish(); setTimeout(() => SFX.cheer(), 150); } else { SFX.rim(0.8); }
  renderTally();
}
$('#btn-t-make').onclick = () => tallyAdd(true);
$('#btn-t-miss').onclick = () => tallyAdd(false);
$('#btn-t-undo').onclick = () => { tally.pop(); renderTally(); };
$('#btn-t-reset').onclick = () => { if (!tally.length || confirm('기록기를 초기화할까요?')) { tally = []; renderTally(); } };
$('#btn-t-save').onclick = () => {
  if (!tally.length) { alert('먼저 슛 결과를 입력해 주세요.'); return; }
  if (!student.name) { const nm = prompt('이름을 입력해 주세요'); if (!nm) return; student.name = nm.trim(); store('ft_student', student); updateWho(); }
  saveRecord({ mode: '실제', att: tally.length, made: tally.filter(Boolean).length, form: null, issue: '-' });
  SFX.stepClear(); alert('실제 공 연습 기록을 저장했어요! (기록 보기에서 확인)');
  tally = []; renderTally();
};
$('#btn-guide-back').onclick = () => show('scr-home');
$('#btn-real-cam').onclick = () => { SFX.init(); goStage(enterReal); };
$('#btn-guide-print').onclick = () => window.print();

/* =========================================================
   키보드 · 시작
   ========================================================= */
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'f') toggleFull();
  else if (k === ' ' && phase === 'coach') { e.preventDefault(); skipCoachStep(); }
  else if (phase === 'real' && (k === 'o' || k === '0')) markReal(true);
  else if (phase === 'real' && k === 'x') markReal(false);
  else if (current === 'scr-guide' && (k === 'o' || k === '0')) tallyAdd(true);
  else if (current === 'scr-guide' && k === 'x') tallyAdd(false);
});
$('#in-name').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-start').click(); });
document.addEventListener('pointerdown', () => SFX.init(), { once: true });
syncToggles();
updateWho();

// 다른 모듈(모범 자세 분석 reference.js)에서 쓰는 공용 기능
window.FT = {
  createLandmarker, calcMetrics, sidesOf, startCamera, show, esc, CONN, RANGE_DEF,
  get stream() { return stream; }, get settings() { return settings; }, saveSettings,
  get student() { return student; },
  refreshGuide() { renderGuideRef(); },
};

// 개발 점검용 (주소 끝에 ?debug 를 붙였을 때만 동작)
if (/[?&]debug\b/.test(location.search)) {
  window.__ft = {
    fakeStream() { stream = { active: true }; show('scr-stage'); $('#loading').classList.add('hide'); },
    pose(res) { onPose(res); runFrame(performance.now()); },
    enterCalib, enterCoach, enterPractice, enterReal, markReal, finishCalibStep,
    get real() { return { shots: real.shots.map(s => ({ made: s.made, score: s.score, ball: s.ball, pending: s.pending })), BT: !!BT }; },
    get state() { return { phase, shot: shot.st, M, coach: { i: coach.i, reps: coach.reps }, prac: prac.shots.length, FL: FL.active }; },
    flight(outcome, d = 1) { rimShow(true); flStart(); setTimeout(() => flDecide(outcome, d, 0.6), 450); },
  };
}
})();
