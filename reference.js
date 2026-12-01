'use strict';
/* =========================================================
   모범 자세 영상 분석
   - 영상 파일 / 웹캠 녹화 → 프레임별 관절 인식 → 슛 핵심 순간 찾기
   - 결과(시범 사진, 관절 데이터, 수치, 영상)를 IndexedDB에 저장
   - 자세 교정(시범 사진·겹쳐보기), 판정 기준, 결과 비교, 실전 가이드에 활용
   ========================================================= */
const Ref = (() => {
  const FT = window.FT;
  const $ = s => document.querySelector(s);
  const esc = FT.esc;
  const FPS = 15, MAXDUR = 40, MAX_VIDEO_BYTES = 80 * 1024 * 1024;
  const KEYS = ['set', 'dip', 'release', 'follow'];
  const KEY_LABEL = { set: '① 준비 자세', dip: '② 무릎 최저점', release: '③ 릴리스', follow: '④ 팔로스루' };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const r1 = v => Math.round(v * 10) / 10, r3 = v => Math.round(v * 1000) / 1000;
  const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

  let refs = [], active = null, draft = null, dbOK = true;

  /* ---------------- 저장소 (IndexedDB: 영상 같은 큰 파일도 저장 가능) ---------------- */
  const DB = {
    db: null,
    open() {
      if (this.db) return Promise.resolve(this.db);
      return new Promise((res, rej) => {
        const r = indexedDB.open('freethrow-reference', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('refs', { keyPath: 'id' });
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => rej(r.error);
      });
    },
    async run(mode, fn) {
      const db = await this.open();
      return new Promise((res, rej) => {
        const tx = db.transaction('refs', mode), req = fn(tx.objectStore('refs'));
        tx.oncomplete = () => res(req && req.result);
        tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
      });
    },
    all() { return this.run('readonly', s => s.getAll()); },
    put(o) { return this.run('readwrite', s => s.put(o)); },
    del(id) { return this.run('readwrite', s => s.delete(id)); },
  };

  async function init() {
    try { refs = (await DB.all()) || []; }
    catch (e) { console.warn('IndexedDB 사용 불가', e); dbOK = false; refs = []; }
    refs.sort((a, b) => (a.date < b.date ? 1 : -1));
    const id = localStorage.getItem('ft_activeRef');
    active = refs.find(r => r.id === id) || null;
  }
  function setActive(ref) {
    active = ref;
    if (ref) localStorage.setItem('ft_activeRef', ref.id); else localStorage.removeItem('ft_activeRef');
  }

  /* ---------------- 영상 로딩 · 분석 ---------------- */
  let analyzer = null, anaTs = 0;
  async function getAnalyzer() { if (!analyzer) analyzer = await FT.createLandmarker('full'); return analyzer; }
  function once(el, ev, ms = 5000) {
    return new Promise(res => {
      let done = false;
      const f = () => { if (done) return; done = true; el.removeEventListener(ev, f); clearTimeout(tm); res(); };
      const tm = setTimeout(f, ms);
      el.addEventListener(ev, f);
    });
  }
  async function loadVideo(blob) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.src = URL.createObjectURL(blob);
    await once(v, 'loadeddata', 20000);
    if (!v.videoWidth) throw new Error('영상을 열 수 없어요. mp4 또는 webm 형식인지 확인해 주세요.');
    if (!isFinite(v.duration)) {           // 웹캠 녹화(webm)는 길이 정보가 없어서 끝으로 한 번 이동
      v.currentTime = 1e7; await once(v, 'durationchange', 4000);
      v.currentTime = 0; await once(v, 'seeked', 3000);
    }
    return v;
  }
  async function seek(v, t) {
    if (Math.abs(v.currentTime - t) < 0.002) return;
    v.currentTime = t; await once(v, 'seeked', 4000);
  }

  async function analyze(blob, onProg, hintDur) {
    const v = await loadVideo(blob);
    const W = v.videoWidth, H = v.videoHeight;
    let dur = isFinite(v.duration) && v.duration > 0 ? v.duration : (hintDur || 10);
    const truncated = dur > MAXDUR; dur = Math.min(dur, MAXDUR);
    const lmk = await getAnalyzer();
    const n = Math.max(1, Math.floor(dur * FPS));
    const raw = []; let prev = null;
    for (let i = 0; i <= n; i++) {
      const t = Math.min(i / FPS, Math.max(0, dur - 0.02));
      await seek(v, t);
      anaTs += 100;
      let r = null;
      try { r = lmk.detectForVideo(v, anaTs); } catch (e) { r = null; }
      const lm = r && r.landmarks && r.landmarks[0];
      if (lm) {
        let px = lm.map(q => ({ x: q.x * W, y: q.y * H, v: q.visibility ?? 1 }));
        let w = r.worldLandmarks[0].map(q => ({ x: q.x, y: q.y, z: q.z }));
        if (prev) {   // 약하게 부드럽게
          px = px.map((q, k) => ({ x: lerp(prev.px[k].x, q.x, 0.65), y: lerp(prev.px[k].y, q.y, 0.65), v: q.v }));
          w = w.map((q, k) => ({ x: lerp(prev.w[k].x, q.x, 0.65), y: lerp(prev.w[k].y, q.y, 0.65), z: lerp(prev.w[k].z, q.z, 0.65) }));
        }
        prev = { px, w };
        raw.push({ t, px, w });
      } else { raw.push({ t }); prev = null; }
      if (onProg && onProg((i + 1) / (n + 1)) === false) { v.removeAttribute('src'); throw new Error('cancelled'); }
    }
    return { v, W, H, dur, truncated, raw };
  }

  // 원시 분석 결과 → 지표, 슛 구간, 저장용 프레임
  function build(an, handOverride) {
    const { raw } = an;
    let tor = 0;
    const tors = raw.map(f => {
      if (!f.px) return null;
      const t = Math.max(10, dist(mid(f.px[11], f.px[12]), mid(f.px[23], f.px[24])));
      tor = tor ? lerp(tor, t, 0.25) : t; return tor;
    });
    const msOf = hand => raw.map((f, i) => f.px ? FT.calcMetrics(f, hand, tors[i]) : null);
    const mR = msOf('R'), mL = msOf('L');
    const peak = ms => ms.reduce((m, x) => x && x.elbow > 135 ? Math.max(m, x.wristUp) : m, -9);
    const hand = handOverride || (peak(mR) >= peak(mL) ? 'R' : 'L');
    const ms = hand === 'R' ? mR : mL;
    const valid = ms.filter(Boolean);
    const view = median(valid.map(m => m.shRatio)) < 0.45 ? 'side' : 'front';
    const standKnee = clamp(valid.length ? [...valid.map(m => m.knee)].sort((a, b) => a - b)[Math.floor(valid.length * 0.9)] : 172, 130, 181);
    const shots = findShots(ms).map(s => Object.assign(s, { metrics: metricsOf(s, ms, standKnee) }));
    shots.forEach(s => s.score = scoreOf(s.metrics));
    const frames = raw.map((f, i) => {
      if (!f.px) return { t: r3(f.t) };
      const sm = mid(f.px[11], f.px[12]), T = tors[i], p = [];
      f.px.forEach(q => p.push(r3((q.x - sm.x) / T), r3((q.y - sm.y) / T)));
      return { t: r3(f.t), sx: r1(sm.x), sy: r1(sm.y), tor: r1(T), p };
    });
    const angles = ms.map(m => m ? [Math.round(m.elbow), Math.round(Math.max(0, standKnee - m.knee))] : null);
    let best = 0; shots.forEach((s, i) => { if (s.score > shots[best].score || (s.score === shots[best].score && s.metrics.hold > shots[best].metrics.hold)) best = i; });
    return { hand, view, standKnee, ms, shots, frames, angles, chosen: best };
  }

  function findShots(ms) {
    const N = ms.length, ok = i => !!ms[i];
    let maxWU = -9;
    for (let i = 0; i < N; i++) if (ok(i) && ms[i].elbow > 135) maxWU = Math.max(maxWU, ms[i].wristUp);
    if (maxWU < 0.3) return [];
    const thr = Math.max(0.35, maxWU * 0.7);
    const segs = []; let a = -1, last = -99;
    for (let i = 0; i < N; i++) {
      const inn = ok(i) && ms[i].wristUp > thr && ms[i].elbow > 135;
      if (!inn) continue;
      if (a < 0 || i - last > FPS * 0.5) { if (a >= 0) segs.push([a, last]); a = i; }
      last = i;
    }
    if (a >= 0) segs.push([a, last]);
    const out = [];
    segs.forEach(([a, b]) => {
      let peak = a; for (let j = a; j <= b; j++) if (ok(j) && ms[j].wristUp > ms[peak].wristUp) peak = j;
      const release = a;
      let set = -1;
      for (let j = release - 1; j >= Math.max(0, release - Math.round(2.5 * FPS)); j--) {
        if (!ok(j)) continue;
        if (ms[j].elbow < 118 && ms[j].wristUp > -0.25) { set = j; break; }
      }
      if (set < 0) return;
      let setStart = set;
      for (let j = set - 1; j >= Math.max(0, set - 3 * FPS); j--) {
        if (!ok(j)) break;
        if (ms[j].elbow < 125 && ms[j].wristUp > -0.25) setStart = j; else break;
      }
      // 세트 포인트: 준비 구간 중 팔꿈치가 접힌 채 공이 가장 높은 순간
      let setPoint = set;
      for (let j = setStart; j <= set; j++) if (ok(j) && ms[j].elbow < 112 && ms[j].wristUp > ms[setPoint].wristUp) setPoint = j;
      let dip = set;
      for (let j = Math.max(0, setStart - Math.round(0.6 * FPS)); j <= release; j++) if (ok(j) && ms[j].knee < ms[dip].knee) dip = j;
      const end = Math.min(N - 1, b + Math.round(0.5 * FPS));
      let relEl = 0, goose = -9;
      for (let j = release; j <= end; j++) {
        if (!ok(j)) continue;
        relEl = Math.max(relEl, ms[j].elbow);
        if (ms[j].wristUp > thr * 0.8) goose = Math.max(goose, ms[j].goose);
      }
      let hold = 0; for (let j = peak; j < N && ok(j) && ms[j].wristUp > thr * 0.75; j++) hold++;
      out.push({ setStart, set: setPoint, setEnd: set, dip, release, follow: peak, end, relEl, goose, hold: hold / FPS });
    });
    return out;
  }
  function metricsOf(s, ms, standKnee) {
    const S = ms[s.set], F = ms[s.follow], D = ms[s.dip];
    const bends = []; for (let j = s.setStart; j <= s.set; j++) if (ms[j]) bends.push(standKnee - ms[j].knee);
    return {
      setElbow: S.elbow, setWU: S.wristUp, setTilt: S.forearmTilt, setFlare: S.flare, setGuideD: S.guideD, setShoulderAng: S.shoulderAng,
      setBend: Math.max(0, median(bends)), dipBend: Math.max(0, standKnee - D.knee),
      releaseElbow: s.relEl, elev: F.armElev, reachWU: F.wristUp, goose: s.goose, hold: s.hold,
      tSetRel: (s.release - s.set) / FPS, tDipRel: (s.release - s.dip) / FPS, standKnee,
    };
  }
  const inRec = (row, v) => v >= row.rec[0] && v <= row.rec[1];
  function scoreOf(m) { return METRIC_ROWS.filter(r => r.rec).reduce((n, r) => n + (inRec(r, m[r.k]) ? 1 : 0), 0); }

  const wuText = v => v < 0.2 ? '어깨~턱' : v < 0.45 ? '턱~눈' : v < 0.8 ? '이마 위' : '머리 위';
  const deg = v => Math.round(v) + '°';
  const METRIC_ROWS = [
    { k: 'setElbow', name: '준비 자세 팔꿈치 각도', fmt: deg, rec: [62, 110], recTxt: '62~110° (L자)' },
    { k: 'setWU', name: '세트 포인트 높이', fmt: v => `${wuText(v)} (${v.toFixed(2)})`, rec: [0.12, 0.95], recTxt: '턱~이마 위' },
    { k: 'setTilt', name: '팔뚝 세움 (기울기)', fmt: deg, rec: [0, 22], recTxt: '0~22°' },
    { k: 'dipBend', name: '무릎 굽힘 (최저점)', fmt: deg, rec: [10, 50], recTxt: '10~50°' },
    { k: 'releaseElbow', name: '릴리스 때 팔 펴짐', fmt: deg, rec: [150, 181], recTxt: '150° 이상' },
    { k: 'elev', name: '팔 뻗는 각도', fmt: deg, rec: [48, 84], recTxt: '48~84°' },
    { k: 'hold', name: '팔로스루 유지', fmt: v => v.toFixed(1) + '초', rec: [0.4, 99], recTxt: '0.4초 이상' },
    { k: 'goose', name: '손목 꺾기 (구스넥)', fmt: v => v > -0.08 ? '있음' : '약함', rec: [-0.08, 99], recTxt: '있음' },
    { k: 'tDipRel', name: '무릎 → 릴리스 리듬', fmt: v => v.toFixed(2) + '초', info: true },
  ];

  /* ---------------- 그리기 ---------------- */
  function framePts(f) { const pts = []; for (let i = 0; i < 33; i++) pts.push({ x: f.sx + f.p[i * 2] * f.tor, y: f.sy + f.p[i * 2 + 1] * f.tor }); return pts; }
  function drawSkel(g, f, sc, hand, ang) {
    if (!f || !f.p) return;
    const pts = framePts(f).map(q => ({ x: q.x * sc, y: q.y * sc }));
    const S = FT.sidesOf(hand).S;
    const arm = new Set([`${S.sh}-${S.el}`, `${S.el}-${S.sh}`, `${S.el}-${S.wr}`, `${S.wr}-${S.el}`]);
    const lw = Math.max(2.5, f.tor * sc * 0.045);
    g.lineCap = 'round';
    FT.CONN.forEach(([a, b]) => {
      const isArm = arm.has(a + '-' + b);
      g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = lw + 3;
      g.beginPath(); g.moveTo(pts[a].x, pts[a].y); g.lineTo(pts[b].x, pts[b].y); g.stroke();
      g.strokeStyle = isArm ? '#ff8a2a' : 'rgba(90,210,255,0.95)'; g.lineWidth = lw;
      g.beginPath(); g.moveTo(pts[a].x, pts[a].y); g.lineTo(pts[b].x, pts[b].y); g.stroke();
    });
    [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach(j => { g.fillStyle = '#fff'; g.beginPath(); g.arc(pts[j].x, pts[j].y, lw * 0.75, 0, Math.PI * 2); g.fill(); });
    if (ang) {
      const fs = Math.max(13, Math.round(f.tor * sc * 0.13));
      g.font = `800 ${fs}px "Malgun Gothic", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const tag = (x, y, t, c) => { const tw = g.measureText(t).width + 12; g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(x - tw / 2, y - fs * 0.7, tw, fs * 1.4); g.fillStyle = c; g.fillText(t, x, y); };
      tag(pts[S.el].x + f.tor * sc * 0.3, pts[S.el].y, ang[0] + '°', '#ffb15c');
      tag((pts[25].x + pts[26].x) / 2 + f.tor * sc * 0.35, (pts[25].y + pts[26].y) / 2, '무릎 ' + ang[1] + '°', '#9be7ff');
    }
  }
  function nearestFrame(frames, idx) {
    for (let d = 0; d < 8; d++) {
      if (frames[idx - d] && frames[idx - d].p) return idx - d;
      if (frames[idx + d] && frames[idx + d].p) return idx + d;
    }
    return -1;
  }

  async function captureKeys(d) {
    const s = d.shots[d.chosen], v = d.an.v, { W, H } = d.an;
    const sc = Math.min(480 / W, 480 / H), cw = Math.round(W * sc), ch = Math.round(H * sc);
    const keys = {};
    for (const k of KEYS) {
      const idx = nearestFrame(d.frames, s[k]);
      if (idx < 0) continue;
      await seek(v, d.frames[idx].t);
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      const g = c.getContext('2d');
      g.drawImage(v, 0, 0, cw, ch);
      drawSkel(g, d.frames[idx], sc, d.hand, d.angles[idx]);
      g.fillStyle = 'rgba(10,12,18,0.8)'; g.fillRect(0, 0, cw, 30);
      g.fillStyle = '#ffb15c'; g.font = '800 17px "Malgun Gothic", sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText(KEY_LABEL[k], 10, 15);
      keys[k] = c.toDataURL('image/jpeg', 0.82);
    }
    d.keys = keys;
  }

  /* ---------------- 재생기 (슬로모션 + 관절 표시) ---------------- */
  const urls = new WeakMap();
  function urlOf(blob) { if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob)); return urls.get(blob); }

  function makePlayer(host, d, blob, startKey) {
    const s = d.shot || d.shots[d.chosen];
    const tA = Math.max(0, d.frames[s.setStart].t - 0.6), tB = Math.min(d.frames[d.frames.length - 1].t, d.frames[s.end].t + 0.5);
    host.innerHTML = `
      <div class="player" style="aspect-ratio:${d.W}/${d.H};max-height:58vh"><video playsinline muted></video><canvas width="${d.W}" height="${d.H}"></canvas></div>
      <div class="pctrl">
        <button class="btn" data-a="play">⏸ 멈춤</button>
        <button class="btn" data-s="0.25">0.25배</button><button class="btn on" data-s="0.5">0.5배</button><button class="btn" data-s="1">1배</button>
        <button class="btn on" data-a="loop">🔁 슛 구간</button><button class="btn on" data-a="skel">🦴 관절</button>
      </div>
      <div class="pctrl">${KEYS.map(k => `<button class="btn" data-k="${k}">${KEY_LABEL[k]}</button>`).join('')}<button class="btn" data-a="prev">◀ 1장</button><button class="btn" data-a="next">1장 ▶</button></div>
      <div class="pctrl"><input type="range" min="0" max="1000" value="0"></div>`;
    const v = host.querySelector('video'), cvs = host.querySelector('canvas'), g = cvs.getContext('2d');
    const range = host.querySelector('input[type=range]');
    let loop = true, skel = true, seeking = false;
    v.src = urlOf(blob); v.loop = false; v.playbackRate = 0.5;
    const jump = k => { v.pause(); v.currentTime = d.frames[nearestFrame(d.frames, s[k])].t; setPlayLabel(); };
    const setPlayLabel = () => { const pb = host.querySelector('[data-a=play]'); if (pb) pb.textContent = v.paused ? '▶ 재생' : '⏸ 멈춤'; };
    v.addEventListener('loadedmetadata', () => {
      v.currentTime = tA;
      if (startKey && startKey !== 'release') jump(startKey); else v.play().catch(() => { });
    }, { once: true });
    host.querySelectorAll('.pctrl button').forEach(b => b.onclick = () => {
      const a = b.dataset.a;
      if (b.dataset.s) { v.playbackRate = +b.dataset.s; host.querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', x === b)); }
      else if (b.dataset.k) jump(b.dataset.k);
      else if (a === 'play') { if (v.paused) { if (loop && (v.currentTime < tA || v.currentTime >= tB - 0.05)) v.currentTime = tA; v.play().catch(() => { }); } else v.pause(); }
      else if (a === 'loop') { loop = !loop; b.classList.toggle('on', loop); }
      else if (a === 'skel') { skel = !skel; b.classList.toggle('on', skel); }
      else if (a === 'prev' || a === 'next') { v.pause(); v.currentTime = Math.max(0, v.currentTime + (a === 'next' ? 1 : -1) / FPS); }
      setPlayLabel();
    });
    v.addEventListener('play', setPlayLabel); v.addEventListener('pause', setPlayLabel);
    range.oninput = () => { seeking = true; v.pause(); v.currentTime = (+range.value / 1000) * (v.duration || d.dur); };
    range.onchange = () => { seeking = false; };
    const keyIdx = KEYS.map(k => [k, s[k]]);
    (function tick() {
      if (!host.isConnected || !v.isConnected) { v.pause(); v.removeAttribute('src'); return; }
      requestAnimationFrame(tick);
      if (loop && !v.paused && v.currentTime >= tB) v.currentTime = tA;
      if (!seeking && isFinite(v.duration)) range.value = Math.round(v.currentTime / v.duration * 1000);
      g.clearRect(0, 0, cvs.width, cvs.height);
      const idx = nearestFrame(d.frames, Math.round(v.currentTime * FPS));
      if (skel && idx >= 0) drawSkel(g, d.frames[idx], 1, d.hand, d.angles && d.angles[idx]);
      const cur = Math.round(v.currentTime * FPS);
      const near = keyIdx.map(([k, i]) => [k, Math.abs(cur - i)]).filter(x => x[1] <= 1).sort((x, y) => x[1] - y[1])[0];
      if (near) {
        const fs = Math.round(Math.max(22, d.H * 0.05));
        g.font = `900 ${fs}px "Malgun Gothic", sans-serif`; g.textAlign = 'left'; g.textBaseline = 'top';
        g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.strokeText(KEY_LABEL[near[0]], 16, 14);
        g.fillStyle = '#ffb15c'; g.fillText(KEY_LABEL[near[0]], 16, 14);
      }
    })();
    return v;
  }

  function openPlayer(ref, key) {
    if (!ref) return;
    const body = $('#modal-body');
    body.innerHTML = `<h2 style="margin:0 0 12px">🎬 ${esc(ref.name)} — 시범 영상</h2><div id="modal-player"></div>`;
    if (ref.video) makePlayer($('#modal-player'), ref, ref.video, key);
    else $('#modal-player').innerHTML = `<p class="muted">영상 파일이 커서 사진만 저장되어 있어요.</p>${keyGridHTML(ref)}`;
    $('#modal').hidden = false;
  }
  function closeModal() { $('#modal').hidden = true; $('#modal-body').innerHTML = ''; }
  $('#modal-x').onclick = closeModal;
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });

  function keyGridHTML(r, clickable) {
    return `<div class="key-grid">${KEYS.filter(k => r.keys && r.keys[k]).map(k => `<div class="key-card"${clickable ? ` data-key="${k}"` : ''}><img src="${r.keys[k]}" alt="${KEY_LABEL[k]}"><span>${KEY_LABEL[k]}</span></div>`).join('')}</div>`;
  }

  /* ---------------- 화면 ---------------- */
  let rec = null;   // 녹화 상태
  function stopRecorder() {
    if (!rec) return;
    clearInterval(rec.timer); clearTimeout(rec.auto); clearInterval(rec.cd);
    if (rec.mr && rec.mr.state === 'recording') { rec.cancel = true; rec.mr.stop(); }
    rec = null;
  }
  function open() {
    FT.show('scr-ref');
    if (!dbOK) toastRef('⚠ 이 브라우저에서는 모범 자세를 저장할 수 없어요. (분석은 가능)');
    if (draft) renderDraft(); else renderIdle();
    renderList();
  }
  function toastRef(t) { const el = document.createElement('div'); el.className = 'hint'; el.style.marginTop = '10px'; el.textContent = t; $('#ref-stage').prepend(el); }
  function renderIdle() {
    $('#ref-stage').innerHTML = `<div class="demo" style="min-height:220px;flex-direction:column;gap:10px;text-align:center;color:var(--muted)">
      <div style="font-size:48px">🎬</div><div>영상 파일을 불러오거나 웹캠으로 녹화하세요.<br><small>휴대폰으로 찍은 mp4 영상도 돼요.</small></div></div>`;
    $('#ref-result').innerHTML = `<h3 style="margin-top:0">이렇게 활용돼요</h3>
      <ol class="tips">
        <li><b>시범 사진</b> — 자세 교정 각 단계에 선생님의 해당 순간 사진이 나와요.</li>
        <li><b>겹쳐보기</b> — 학생 몸 위에 선생님 자세(하늘색 뼈대)가 겹쳐져 바로 비교할 수 있어요.</li>
        <li><b>시범 영상</b> — 관절 표시와 함께 0.25배 슬로모션으로 볼 수 있어요.</li>
        <li><b>판정 기준</b> — 설정에서 '모범 자세 기준'을 고르면 선생님 각도를 중심으로 판정해요.</li>
        <li><b>결과 비교</b> — 연습 결과에 "나 vs 선생님" 비교표가 나오고, 실전 가이드에 시범 사진이 들어가요.</li>
      </ol>`;
  }
  $('#ref-back').onclick = () => { stopRecorder(); FT.show('scr-home'); };
  $('#ref-file').onchange = e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    stopRecorder();
    runAnalysis(f, null, f.name.replace(/\.[^.]+$/, ''));
  };
  $('#ref-rec-open').onclick = openRecorder;
  new MutationObserver(() => { if (!$('#scr-ref').classList.contains('active')) { stopRecorder(); const pv = document.querySelector('#ref-stage video'); if (pv) pv.pause(); } })
    .observe($('#scr-ref'), { attributes: true, attributeFilter: ['class'] });

  async function openRecorder() {
    stopRecorder(); runSeq++;
    const stage = $('#ref-stage');
    stage.innerHTML = '<p>카메라를 켜는 중이에요...</p>';
    try { await FT.startCamera(); }
    catch (e) { stage.innerHTML = `<div class="hint">카메라를 켤 수 없어요: ${esc(e.message || e.name)}<br>주소창의 카메라 권한을 확인해 주세요.</div>`; return; }
    if (!window.MediaRecorder) { stage.innerHTML = '<div class="hint">이 브라우저는 녹화를 지원하지 않아요. 크롬이나 엣지를 쓰거나 휴대폰으로 찍은 영상을 불러오세요.</div>'; return; }
    const st = FT.stream, s = st.getVideoTracks()[0].getSettings();
    stage.innerHTML = `
      <div class="player mirror" style="aspect-ratio:${s.width || 16}/${s.height || 9}"><video muted playsinline autoplay></video><div class="rec-count" id="rec-count"></div></div>
      <div class="pctrl">
        <button class="btn primary" id="rec-start">● 녹화 시작 (3초 뒤)</button>
        <button class="btn" id="rec-stop" disabled>■ 녹화 끝내기</button>
        <span class="muted" id="rec-time">최대 20초 · 슛 1~3번 던지기</span>
      </div>`;
    const live = stage.querySelector('video'); live.srcObject = st;
    $('#rec-start').onclick = () => {
      SFX.init();
      $('#rec-start').disabled = true;
      rec = { n: 3 };
      $('#rec-count').textContent = '3'; SFX.count(3); Voice.say('3초 뒤에 녹화를 시작합니다. 자유투 자세를 보여 주세요.', { force: true });
      rec.cd = setInterval(() => {
        rec.n--;
        if (rec.n > 0) { $('#rec-count').textContent = rec.n; SFX.count(rec.n); return; }
        clearInterval(rec.cd); $('#rec-count').textContent = ''; SFX.count(0);
        startRecording(st, stage);
      }, 1000);
    };
  }
  function startRecording(st, stage) {
    const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const mime = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
    const mr = new MediaRecorder(st, mime ? { mimeType: mime, videoBitsPerSecond: 4e6 } : {});
    const chunks = [];
    const my = rec;
    my.mr = mr; my.t0 = performance.now();
    mr.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = () => {
      const cancelled = my.cancel || !$('#scr-ref').classList.contains('active');
      const secs = (performance.now() - my.t0) / 1000;
      clearInterval(my.timer); clearTimeout(my.auto);
      if (rec === my) rec = null;
      if (cancelled || !chunks.length) return;
      SFX.beep();
      runAnalysis(new Blob(chunks, { type: mr.mimeType || 'video/webm' }), secs, '웹캠 녹화');
    };
    mr.start(250);
    const dot = document.createElement('div'); dot.className = 'rec-dot'; dot.textContent = '● 녹화 중 0초';
    stage.querySelector('.player').appendChild(dot);
    $('#rec-stop').disabled = false;
    $('#rec-stop').onclick = () => { if (mr.state === 'recording') mr.stop(); };
    my.timer = setInterval(() => { dot.textContent = `● 녹화 중 ${Math.floor((performance.now() - my.t0) / 1000)}초`; }, 250);
    my.auto = setTimeout(() => { if (mr.state === 'recording') mr.stop(); }, 20000);
  }

  let runSeq = 0, testRaw = null;
  async function runAnalysis(blob, hintDur, srcName) {
    const my = ++runSeq;
    draft = null;
    const stage = $('#ref-stage');
    stage.innerHTML = `
      <p style="margin:0 0 4px"><b>영상을 분석하는 중이에요...</b> <span id="ana-pct">0%</span></p>
      <div class="progress"><div id="ana-bar"></div></div>
      <small class="muted" id="ana-msg">AI 모델을 준비하고 있어요. (처음에는 10~30초)</small>`;
    $('#ref-result').innerHTML = '';
    let an;
    try {
      an = await analyze(blob, p => {
        if (my !== runSeq || !$('#ana-bar')) return false;
        $('#ana-bar').style.width = Math.round(p * 100) + '%';
        $('#ana-pct').textContent = Math.round(p * 100) + '%';
        $('#ana-msg').textContent = '한 장면씩 관절을 찾고 있어요.';
      }, hintDur);
    } catch (e) {
      if (my !== runSeq || e.message === 'cancelled') return;
      console.error(e);
      stage.innerHTML = `<div class="hint">분석하지 못했어요: ${esc(e.message || e)}</div>`;
      return;
    }
    if (testRaw) { an.raw = testRaw.slice(0, an.raw.length); testRaw = null; }
    const b = build(an);
    const found = an.raw.filter(f => f.px).length / an.raw.length;
    if (!b.shots.length) {
      stage.innerHTML = `<div class="hint">슛 동작을 찾지 못했어요. (사람이 인식된 장면 ${Math.round(found * 100)}%)<br>
        · 머리부터 발끝까지 보이게, 한 사람만 나오게 찍어 주세요.<br>
        · 공을 이마 위로 올렸다가 팔을 머리 위로 쭉 뻗는 동작이 있어야 해요.</div>`;
      an.v.removeAttribute('src');
      return;
    }
    if (my !== runSeq) return;
    draft = Object.assign({ an, blob, W: an.W, H: an.H, dur: an.dur, srcName, truncated: an.truncated }, b);
    await captureKeys(draft);
    if (my !== runSeq) return;
    SFX.stepClear();
    renderDraft();
  }

  function metricTable(m, compareTo) {
    return `<table class="mtable"><tr><th>항목</th><th>시범 값</th><th>일반 권장</th><th>판단</th></tr>${METRIC_ROWS.map(r => {
      const v = m[r.k]; if (typeof v !== 'number' || !isFinite(v)) return '';
      const cls = r.info ? 'info' : inRec(r, v) ? 'ok' : 'warn';
      const verdict = r.info ? '참고' : inRec(r, v) ? '✓ 권장 범위' : '△ 권장과 차이';
      return `<tr><td>${r.name}</td><td><b>${r.fmt(v)}</b></td><td class="info">${r.recTxt || '-'}</td><td class="${cls}">${verdict}</td></tr>`;
    }).join('')}</table>`;
  }

  function renderDraft() {
    const d = draft; if (!d) return renderIdle();
    const s = d.shots[d.chosen];
    makePlayer($('#ref-stage'), d, d.blob, null);
    if (d.truncated) toastRef(`영상이 길어서 앞 ${MAXDUR}초만 분석했어요.`);
    const res = $('#ref-result');
    res.innerHTML = `
      <h3 style="margin-top:0">✅ 분석 결과</h3>
      <p class="muted" style="margin:0 0 6px">슈팅 손 <b>${d.hand === 'R' ? '오른손' : '왼손'}</b> <button class="btn small" id="ref-hand">바꾸기</button>
        · 촬영 방향 <b>${d.view === 'side' ? '측면' : '정면'}</b> · 길이 ${d.dur.toFixed(1)}초</p>
      ${d.shots.length > 1 ? `<div class="shot-pick"><span class="muted">감지된 슛:</span>${d.shots.map((x, i) => `<button class="btn small${i === d.chosen ? ' on' : ''}" data-shot="${i}">${i + 1}번 (${x.score}/8)</button>`).join('')}</div>` : ''}
      ${keyGridHTML(d, true)}
      ${metricTable(s.metrics)}
      <div class="form-row" style="margin-top:14px">
        <label>시범 이름<input id="ref-name" maxlength="30" value="${esc(d.srcName && d.srcName !== '웹캠 녹화' ? d.srcName : '선생님 시범')}"></label>
      </div>
      <label class="muted" style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="ref-asstd" checked style="width:18px;height:18px"> 판정 기준으로도 사용 (선생님 각도를 중심으로 판정)</label>
      <div class="btn-row">
        <button class="btn primary big" id="ref-save">💾 모범 자세로 저장하고 사용하기</button>
        <button class="btn" id="ref-discard">취소</button>
      </div>`;
    res.querySelectorAll('.key-card').forEach(c => c.onclick = () => {
      const v = $('#ref-stage video'); const idx = nearestFrame(d.frames, s[c.dataset.key]);
      if (v && idx >= 0) { v.pause(); v.currentTime = d.frames[idx].t; }
    });
    res.querySelectorAll('[data-shot]').forEach(b => b.onclick = async () => { d.chosen = +b.dataset.shot; await captureKeys(d); renderDraft(); });
    $('#ref-hand').onclick = async () => {
      const b = build(d.an, d.hand === 'R' ? 'L' : 'R');
      if (!b.shots.length) { alert('반대 손으로는 슛 동작을 찾지 못했어요.'); return; }
      Object.assign(d, b); await captureKeys(d); renderDraft();
    };
    $('#ref-discard').onclick = () => { draft = null; renderIdle(); };
    $('#ref-save').onclick = () => saveDraft();
  }

  async function saveDraft() {
    const d = draft; if (!d) return;
    const s = d.shots[d.chosen];
    const ref = {
      id: 'r' + Date.now().toString(36), name: ($('#ref-name').value || '선생님 시범').trim(), date: new Date().toISOString(),
      hand: d.hand, view: d.view, W: d.W, H: d.H, dur: d.dur, fps: FPS,
      frames: d.frames, angles: d.angles,
      shot: { setStart: s.setStart, set: s.set, dip: s.dip, release: s.release, follow: s.follow, end: s.end },
      metrics: s.metrics, keys: d.keys,
      video: d.blob.size <= MAX_VIDEO_BYTES ? d.blob : null,
    };
    try { if (dbOK) await DB.put(ref); }
    catch (e) {
      console.error(e);
      ref.video = null;
      try { await DB.put(ref); alert('저장 공간이 부족해 영상은 빼고 사진과 관절 정보만 저장했어요.'); } catch (e2) { alert('저장하지 못했어요: ' + e2.message); return; }
    }
    refs.unshift(ref);
    setActive(ref);
    if ($('#ref-asstd').checked) { FT.settings.refMode = 'ref'; FT.saveSettings(); }
    d.an.v.removeAttribute('src');
    draft = null;
    SFX.fanfare();
    renderIdle(); renderList();
    $('#ref-stage').innerHTML = `<div class="hint good">💾 '${esc(ref.name)}'을(를) 저장했어요! 이제 자세 교정 단계에서 시범 사진과 👻 겹쳐보기가 나와요.${FT.settings.refMode === 'ref' ? ' 판정도 이 자세를 기준으로 해요.' : ''}</div>`;
  }

  function renderList() {
    const el = $('#ref-list');
    if (!refs.length) { el.innerHTML = '<p class="muted">아직 저장된 모범 자세가 없어요.</p>'; return; }
    el.innerHTML = refs.map(r => `
      <div class="ref-item${active && active.id === r.id ? ' active' : ''}">
        <img src="${(r.keys && (r.keys.set || r.keys.follow)) || ''}" alt="">
        <div class="ri-body">
          <b>${esc(r.name)} ${active && active.id === r.id ? '<span style="color:var(--ok)">· 사용 중</span>' : ''}</b>
          <small>${new Date(r.date).toLocaleDateString('ko-KR')} · ${r.hand === 'R' ? '오른손' : '왼손'} · ${r.view === 'side' ? '측면' : '정면'}${r.video ? '' : ' · 사진만'}</small>
          <small>팔꿈치 ${Math.round(r.metrics.setElbow)}° · 무릎 ${Math.round(r.metrics.dipBend)}° · 뻗는 각도 ${Math.round(r.metrics.elev)}°</small>
          <div class="btn-row">
            ${active && active.id === r.id ? `<button class="btn small" data-off="${r.id}">사용 안 함</button>` : `<button class="btn small primary" data-use="${r.id}">사용하기</button>`}
            <button class="btn small" data-view="${r.id}">▶ 보기</button>
            <button class="btn small danger" data-del="${r.id}">🗑</button>
          </div>
        </div>
      </div>`).join('');
    const find = id => refs.find(r => r.id === id);
    el.querySelectorAll('[data-use]').forEach(b => b.onclick = () => { setActive(find(b.dataset.use)); SFX.checkOk(); renderList(); });
    el.querySelectorAll('[data-off]').forEach(b => b.onclick = () => { setActive(null); if (FT.settings.refMode === 'ref') { FT.settings.refMode = 'default'; FT.saveSettings(); } renderList(); });
    el.querySelectorAll('[data-view]').forEach(b => b.onclick = () => openPlayer(find(b.dataset.view), 'set'));
    el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      const r = find(b.dataset.del);
      if (!confirm(`'${r.name}' 모범 자세를 삭제할까요? 되돌릴 수 없어요.`)) return;
      try { await DB.del(r.id); } catch (e) { }
      refs = refs.filter(x => x.id !== r.id);
      if (active && active.id === r.id) setActive(null);
      renderList();
    });
  }

  /* ---------------- 다른 화면에서 쓰는 기능 ---------------- */
  function keyIdx(ref, key) { return ref && ref.shot ? nearestFrame(ref.frames, ref.shot[key]) : -1; }
  function keyPose(ref, key) { const i = keyIdx(ref, key); return i >= 0 ? ref.frames[i].p : null; }
  function keyImage(ref, key) { return ref && ref.keys ? (ref.keys[key] || ref.keys.set) : null; }
  // 겹쳐보기용: 준비 → 슛 → 팔로스루를 실제 속도로 반복
  function motionPose(ref, now) {
    const s = ref.shot;
    const a = Math.max(0, s.setStart - Math.round(0.3 * FPS)), b = Math.min(ref.frames.length - 1, s.follow + Math.round(0.6 * FPS));
    const period = (b - a) / FPS + 1.0;
    const t = (now / 1000) % period;
    const i = nearestFrame(ref.frames, a + Math.min(b - a, Math.floor(t * FPS)));
    return i >= 0 ? ref.frames[i].p : null;
  }
  function compareHTML(st) {
    const r = active; if (!r || !st) return '';
    const m = r.metrics;
    const rows = [
      ['준비 팔꿈치 각도', 'setElbow', deg, (s, t) => Math.abs(s - t) <= 15 ? null : s > t ? '팔꿈치를 더 접어 보세요' : '팔꿈치를 조금 펴 보세요'],
      ['세트 포인트 높이', 'setWU', v => wuText(v), (s, t) => s < t - 0.25 ? '공을 더 높이 올려요' : s > t + 0.25 ? '공을 조금 낮춰요' : null],
      ['무릎 굽힘', 'dipBend', deg, (s, t) => s < t - 10 ? '무릎을 더 굽혀요' : s > t + 15 ? '무릎을 덜 굽혀요' : null],
      ['팔 뻗는 각도', 'elev', deg, (s, t) => s < t - 10 ? '더 위로 뻗어요' : s > t + 10 ? '림 쪽(앞)으로 뻗어요' : null],
      ['릴리스 팔 펴짐', 'releaseElbow', deg, (s, t) => s < t - 10 ? '팔을 끝까지 펴요' : null],
    ];
    const body = rows.map(([name, k, fmt, adv]) => {
      const s = st[k], t = m[k];
      if (typeof s !== 'number' || typeof t !== 'number') return '';
      const a = adv(s, t);
      return `<tr><td>${name}</td><td><b>${fmt(s)}</b></td><td>${fmt(t)}</td><td class="gap ${a ? 'warn' : 'ok'}">${a || '✓ 비슷해요'}</td></tr>`;
    }).join('');
    if (!body) return '';
    return `<div class="compare"><h3>🎬 시범 자세와 비교 <small class="muted">· ${esc(r.name)}</small></h3>
      ${r.keys && r.keys.set ? `<div class="key-grid" style="grid-template-columns:1fr 1fr">${['set', 'follow'].map(k => r.keys[k] ? `<div class="key-card"><img src="${r.keys[k]}"><span>시범 ${KEY_LABEL[k]}</span></div>` : '').join('')}</div>` : ''}
      <table class="mtable"><tr><th>항목</th><th>나 (평균)</th><th>시범</th><th>조언</th></tr>${body}</table></div>`;
  }
  function guideHTML(r) {
    const m = r.metrics;
    return `<div class="guide-ref"><h3>🎬 ${esc(r.name)} — 따라 할 시범 자세</h3>
      ${keyGridHTML(r)}
      <p class="muted" style="margin-top:10px">핵심 수치: 준비 자세 팔꿈치 <b>${Math.round(m.setElbow)}°</b> · 무릎 굽힘 <b>${Math.round(m.dipBend)}°</b> · 팔 뻗는 각도 <b>${Math.round(m.elev)}°</b> · 무릎→릴리스 <b>${m.tDipRel.toFixed(2)}초</b> · 팔로스루 유지 <b>${m.hold.toFixed(1)}초</b></p></div>`;
  }

  return {
    init, open, openPlayer, keyPose, keyImage, motionPose, compareHTML, guideHTML,
    get active() { return active; },
    _test: { build, runAnalysis, set raw(r) { testRaw = r; } },   // 개발 점검용
  };
})();
window.Ref = Ref;
Ref.init();
