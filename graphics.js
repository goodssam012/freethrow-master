'use strict';
/* 농구공 · 손 · 골대(림 뷰) 그리기 */
const Gfx = (() => {
  const TAU = Math.PI * 2;
  let tex = null, tint = null;   // tint: 학생이 실제로 쓰는 공의 색

  // 농구공 표면 텍스처(가죽 돌기 + 검은 홈)를 한 번만 만들어 둔다
  function makeTexture() {
    const S = 512, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.save();
    g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, TAU); g.clip();
    const base = g.createLinearGradient(0, 0, S, S);
    base.addColorStop(0, '#e8772c'); base.addColorStop(1, '#c95518');
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    // 가죽 돌기(pebble)
    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * S, y = Math.random() * S, r = 1 + Math.random() * 2.2;
      g.fillStyle = Math.random() < 0.5 ? 'rgba(90,30,5,0.22)' : 'rgba(255,190,130,0.16)';
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    // 홈(seam)
    g.strokeStyle = '#1e0d05'; g.lineCap = 'round';
    g.lineWidth = S * 0.026;
    g.beginPath(); g.moveTo(0, S / 2); g.lineTo(S, S / 2); g.stroke();
    g.beginPath(); g.moveTo(S / 2, 0); g.lineTo(S / 2, S); g.stroke();
    g.beginPath(); g.arc(-S * 0.2, S / 2, S * 0.56, -1.25, 1.25); g.stroke();
    g.beginPath(); g.arc(S * 1.2, S / 2, S * 0.56, Math.PI - 1.25, Math.PI + 1.25); g.stroke();
    g.restore();
    tex = c;
  }

  function drawBall(ctx, x, y, r, rot = 0, alpha = 1) {
    if (r <= 0.5) return;
    if (!tex) makeTexture();
    ctx.save();
    ctx.globalAlpha = alpha;
    // 그림자
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = r * 0.5; ctx.shadowOffsetY = r * 0.15;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = '#b84d15'; ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.translate(x, y); ctx.rotate(rot);
    ctx.drawImage(tex, -r, -r, r * 2, r * 2);
    ctx.rotate(-rot); ctx.translate(-x, -y);
    if (tint) {
      ctx.save(); ctx.globalCompositeOperation = 'color'; ctx.globalAlpha = 0.6 * alpha;
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = tint; ctx.fill(); ctx.restore();
    }
    // 조명(입체감): 위쪽 하이라이트 + 가장자리 어둡게
    const lg = ctx.createRadialGradient(x - r * 0.38, y - r * 0.42, r * 0.05, x, y, r * 1.02);
    lg.addColorStop(0, 'rgba(255,235,210,0.55)');
    lg.addColorStop(0.3, 'rgba(255,220,180,0.12)');
    lg.addColorStop(0.65, 'rgba(0,0,0,0)');
    lg.addColorStop(1, 'rgba(20,5,0,0.6)');
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = lg; ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.025); ctx.strokeStyle = 'rgba(40,15,5,0.7)'; ctx.stroke();
    ctx.restore();
  }

  const SKIN = '#eab48c', SKIN_D = '#a8704b';

  // 공 뒤쪽에 깔리는 손바닥 (공보다 먼저 그림)
  function drawPalm(ctx, c, r, wrist) {
    const ang = Math.atan2(wrist.y - c.y, wrist.x - c.x);
    const ex = c.x + Math.cos(ang) * r * 0.75, ey = c.y + Math.sin(ang) * r * 0.75;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = SKIN_D; ctx.lineWidth = r * 0.78;
    ctx.beginPath(); ctx.moveTo(wrist.x, wrist.y); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.strokeStyle = SKIN; ctx.lineWidth = r * 0.68;
    ctx.beginPath(); ctx.moveTo(wrist.x, wrist.y); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.restore();
  }

  // 공 표면을 감싸는 손가락 (공 다음에 그림)
  function drawFingers(ctx, c, r, wrist, spread = 1, count = 5) {
    const ang = Math.atan2(wrist.y - c.y, wrist.x - c.x);
    const offs = count === 5 ? [-1.05, -0.5, 0, 0.45, 1.25] : [-0.55, 0, 0.55];
    ctx.save();
    ctx.lineCap = 'round';
    offs.forEach((o, i) => {
      const thumb = count === 5 && i === 4;
      const a0 = ang + o * 0.45 * spread;
      const a1 = ang + o * 0.95 * spread;
      const reach = thumb ? 0.55 : (i === 2 ? 0.2 : 0.32);
      const bx = c.x + Math.cos(a0) * r * 0.98, by = c.y + Math.sin(a0) * r * 0.98;
      const tx = c.x + Math.cos(a1) * r * reach + Math.cos(a1 + Math.PI) * 0, ty = c.y + Math.sin(a1) * r * reach;
      const cx = c.x + Math.cos((a0 + a1) / 2) * r * 0.85, cy = c.y + Math.sin((a0 + a1) / 2) * r * 0.85;
      const w = r * (thumb ? 0.2 : 0.165);
      ctx.strokeStyle = 'rgba(110,60,35,0.85)'; ctx.lineWidth = w + r * 0.05;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(cx, cy, tx, ty); ctx.stroke();
      ctx.strokeStyle = SKIN; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(cx, cy, tx, ty); ctx.stroke();
      // 손톱
      ctx.fillStyle = 'rgba(255,225,210,0.9)';
      ctx.beginPath(); ctx.arc(tx, ty, w * 0.28, 0, TAU); ctx.fill();
    });
    ctx.restore();
  }

  // 정면에서 본 손: 손이 공 뒤에 있어 공 가장자리로 손가락 끝만 보인다 (공보다 먼저 그림)
  function drawFingersBehind(ctx, c, r, wrist, spread = 1, count = 5) {
    const ang = Math.atan2(wrist.y - c.y, wrist.x - c.x);
    // 손목 반대편(위)으로 뻗은 손가락은 공에 가려지고, 벌어진 새끼·약지·검지·엄지 끝이 양옆으로 보인다
    const offs = count === 5 ? [-1.85, -2.35, -2.8, 2.35, 1.6] : [-0.5, 0, 0.5];
    const lens = count === 5 ? [1.14, 1.17, 1.12, 1.16, 1.2] : [1.22, 1.28, 1.22];
    ctx.save();
    ctx.lineCap = 'round';
    offs.forEach((o, i) => {
      const a = ang + o * spread;
      const thumb = count === 5 && i === 4;
      const bx = c.x + Math.cos(ang) * r * 0.35, by = c.y + Math.sin(ang) * r * 0.35;
      const tx = c.x + Math.cos(a) * r * lens[i], ty = c.y + Math.sin(a) * r * lens[i];
      const w = r * (thumb ? 0.24 : 0.2);
      ctx.strokeStyle = 'rgba(110,60,35,0.9)'; ctx.lineWidth = w + r * 0.06;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.strokeStyle = SKIN; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
    });
    ctx.restore();
  }

  /* ---------------- 림 뷰 (슈터 시점의 골대 장면) ---------------- */
  function hoopGeom(w, h) {
    const rx = w * 0.105;
    return { x: w / 2, y: h * 0.4, rx, ry: rx * 0.3, br: rx * 0.52, netH: rx * 1.05, boardW: w * 0.42, boardH: w * 0.25 };
  }

  function drawCourt(g, w, h, flash) {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1b2433'); bg.addColorStop(0.55, '#2a3346'); bg.addColorStop(0.56, '#8a5a2b'); bg.addColorStop(1, '#c58a4a');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    // 관중석 불빛
    g.fillStyle = 'rgba(255,255,255,0.05)';
    for (let i = 0; i < 60; i++) { const x = (i * 97) % w, y = 20 + ((i * 53) % (h * 0.4)); g.fillRect(x, y, 3, 3); }
    // 바닥 원근선과 페인트존
    const fy = h * 0.56;
    g.fillStyle = 'rgba(200,60,40,0.55)';
    g.beginPath(); g.moveTo(w * 0.4, fy); g.lineTo(w * 0.6, fy); g.lineTo(w * 0.86, h); g.lineTo(w * 0.14, h); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(w * 0.4, fy); g.lineTo(w * 0.14, h); g.moveTo(w * 0.6, fy); g.lineTo(w * 0.86, h); g.stroke();
    g.beginPath(); g.ellipse(w / 2, h * 0.93, w * 0.27, h * 0.07, 0, Math.PI, TAU); g.stroke();
    g.beginPath(); g.moveTo(0, fy); g.lineTo(w, fy); g.strokeStyle = 'rgba(255,255,255,0.35)'; g.stroke();
    if (flash > 0) { g.fillStyle = `rgba(255,220,120,${flash * 0.35})`; g.fillRect(0, 0, w, h); }
  }

  function drawBoard(g, H) {
    const bx = H.x - H.boardW / 2, by = H.y - H.boardH * 0.85;
    // 지지대
    g.fillStyle = '#3a4252'; g.fillRect(H.x - 6, by + H.boardH, 12, H.y * 0.2);
    g.fillStyle = 'rgba(235,242,250,0.88)'; g.strokeStyle = '#d33'; g.lineWidth = 4;
    g.fillRect(bx, by, H.boardW, H.boardH); g.strokeRect(bx, by, H.boardW, H.boardH);
    g.lineWidth = 3;
    const sw = H.rx * 1.45, sh = H.boardH * 0.42;
    g.strokeRect(H.x - sw / 2, H.y - sh - H.ry * 0.4, sw, sh);
    // 림 브래킷
    g.fillStyle = '#c94a13'; g.fillRect(H.x - H.rx * 0.18, H.y - H.ry - 4, H.rx * 0.36, H.ry * 0.7);
  }

  function netPoints(H, ripple, t) {
    const n = 14, pts = [];
    const sway = Math.sin(t * 18) * ripple * H.rx * 0.12;
    const stretch = 1 + ripple * 0.35;
    for (let lvl = 0; lvl <= 4; lvl++) {
      const k = lvl / 4;
      const rr = H.rx * (1 - 0.42 * k) * (1 + ripple * 0.12 * Math.sin(k * 3.1));
      const yy = H.y + H.netH * k * stretch;
      const row = [];
      for (let i = 0; i < n; i++) {
        const a = (i + (lvl % 2) * 0.5) / n * TAU;
        row.push({ x: H.x + Math.cos(a) * rr + sway * k, y: yy + Math.sin(a) * H.ry * (1 - 0.4 * k), a });
      }
      pts.push(row);
    }
    return pts;
  }

  function drawNet(g, H, ripple, t, front) {
    const P = netPoints(H, ripple, t);
    g.strokeStyle = front ? 'rgba(255,255,255,0.95)' : 'rgba(220,225,235,0.55)';
    g.lineWidth = 2;
    g.beginPath();
    for (let l = 0; l < P.length - 1; l++) {
      const a = P[l], b = P[l + 1], n = a.length;
      for (let i = 0; i < n; i++) {
        const isFront = Math.sin(a[i].a) > 0;
        if (isFront !== front) continue;
        const j = (l % 2 === 0) ? i : (i + 1) % n;
        const k = (l % 2 === 0) ? (i - 1 + n) % n : i;
        g.moveTo(a[i].x, a[i].y); g.lineTo(b[j].x, b[j].y);
        g.moveTo(a[i].x, a[i].y); g.lineTo(b[k].x, b[k].y);
      }
    }
    g.stroke();
  }

  function drawRim(g, H, front) {
    g.strokeStyle = '#ff5a14'; g.lineWidth = H.rx * 0.09;
    g.beginPath();
    if (front) g.ellipse(H.x, H.y, H.rx, H.ry, 0, 0, Math.PI);
    else g.ellipse(H.x, H.y, H.rx, H.ry, 0, Math.PI, TAU);
    g.stroke();
    if (front) {
      g.strokeStyle = 'rgba(255,200,150,0.6)'; g.lineWidth = H.rx * 0.025;
      g.beginPath(); g.ellipse(H.x, H.y - H.rx * 0.02, H.rx, H.ry, 0, 0.3, Math.PI - 0.3); g.stroke();
    }
  }

  return { setTint(c) { tint = c; }, drawBall, drawPalm, drawFingers, drawFingersBehind, hoopGeom, drawCourt, drawBoard, drawNet, drawRim };
})();
