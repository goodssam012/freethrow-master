'use strict';
/* 효과음: Web Audio API로 직접 합성 (외부 음원 파일 불필요) */
const SFX = (() => {
  let ctx = null, master = null, noiseBuf = null, enabled = true;

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp); comp.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const ready = () => enabled && ctx && ctx.state !== 'closed';

  function tone(freq, dur, o = {}) {
    if (!ready()) return;
    const { type = 'sine', vol = 0.3, attack = 0.005, delay = 0, slideTo = null, dest = master } = o;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(dest);
    osc.start(t); osc.stop(t + dur + 0.05);
    return osc;
  }

  function noise(dur, o = {}) {
    if (!ready()) return;
    const { vol = 0.3, type = 'bandpass', freq = 1000, q = 1, freqTo = null, delay = 0, attack = 0.01, release = null } = o;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    if (release) g.gain.setValueAtTime(vol, t + dur - release);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  return {
    init,
    get enabled() { return enabled; },
    setEnabled(v) { enabled = v; },
    tick() { tone(1200, 0.06, { type: 'square', vol: 0.08 }); },
    beep() { tone(740, 0.12, { type: 'triangle', vol: 0.25 }); },
    count(n) { tone(n > 0 ? 660 : 1320, n > 0 ? 0.15 : 0.35, { type: 'square', vol: 0.12 }); },
    checkOk() { tone(988, 0.09, { type: 'triangle', vol: 0.18 }); tone(1319, 0.12, { type: 'triangle', vol: 0.15, delay: 0.06 }); },
    stepClear() {
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.22, delay: i * 0.09 }));
      tone(1568, 0.5, { type: 'sine', vol: 0.12, delay: 0.36 });
    },
    fanfare() {
      const seq = [[523, 0], [659, .12], [784, .24], [1047, .36], [784, .52], [1047, .64]];
      seq.forEach(([f, d]) => { tone(f, 0.35, { type: 'square', vol: 0.09, delay: d }); tone(f / 2, 0.35, { type: 'triangle', vol: 0.15, delay: d }); });
      this.cheer(0.6);
    },
    error() { tone(330, 0.18, { type: 'sawtooth', vol: 0.1, slideTo: 220 }); },
    whistle() {
      if (!ready()) return;
      const t = ctx.currentTime;
      [2900, 2960].forEach(fq => {
        const o = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
        o.frequency.value = fq; lfo.frequency.value = 28; lg.gain.value = 90;
        lfo.connect(lg); lg.connect(o.frequency);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.1, t + 0.02);
        g.gain.setValueAtTime(0.1, t + 0.45); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
        o.connect(g); g.connect(master); o.start(t); lfo.start(t); o.stop(t + 0.6); lfo.stop(t + 0.6);
      });
      noise(0.55, { type: 'bandpass', freq: 3000, q: 3, vol: 0.05 });
    },
    whoosh() { noise(0.35, { type: 'bandpass', freq: 400, freqTo: 1800, q: 1.2, vol: 0.18, attack: 0.08 }); },
    swish() {
      noise(0.5, { type: 'highpass', freq: 2500, freqTo: 6000, vol: 0.28, attack: 0.03 });
      noise(0.35, { type: 'bandpass', freq: 1200, freqTo: 3500, q: 0.8, vol: 0.15, delay: 0.05 });
    },
    rim(v = 1) {
      [523, 1307, 2213, 3320, 4150].forEach((f, i) => tone(f * (0.98 + Math.random() * 0.04), 0.5 - i * 0.07, { type: 'sine', vol: 0.18 * v / (i + 1) ** 0.5, attack: 0.002 }));
      noise(0.06, { type: 'highpass', freq: 3000, vol: 0.2 * v, attack: 0.002 });
    },
    backboard() {
      tone(140, 0.25, { type: 'sine', vol: 0.5, slideTo: 70, attack: 0.002 });
      noise(0.18, { type: 'lowpass', freq: 900, vol: 0.4, attack: 0.002 });
    },
    bounce(v = 1) {
      tone(110, 0.18, { type: 'sine', vol: 0.55 * v, slideTo: 55, attack: 0.002 });
      noise(0.07, { type: 'lowpass', freq: 1200, vol: 0.25 * v, attack: 0.002 });
    },
    catchBall() { noise(0.08, { type: 'bandpass', freq: 700, q: 1, vol: 0.35, attack: 0.002 }); tone(180, 0.1, { vol: 0.25, slideTo: 120 }); },
    net() { noise(0.6, { type: 'bandpass', freq: 5000, q: 0.7, vol: 0.12, attack: 0.05 }); },
    cheer(delay = 0) {
      if (!ready()) return;
      noise(2.2, { type: 'bandpass', freq: 1100, q: 0.6, vol: 0.22, attack: 0.25, release: 1.2, delay });
      noise(2.0, { type: 'bandpass', freq: 2400, q: 0.9, vol: 0.1, attack: 0.3, release: 1.0, delay });
      for (let i = 0; i < 22; i++) noise(0.04, { type: 'bandpass', freq: 1500 + Math.random() * 1500, q: 2, vol: 0.12 + Math.random() * 0.1, attack: 0.002, delay: delay + 0.1 + Math.random() * 1.6 });
    },
    aww() {
      if (!ready()) return;
      [220, 247, 262, 196, 233].forEach((f, i) => tone(f, 1.0, { type: 'sawtooth', vol: 0.025, slideTo: f * 0.72, attack: 0.15, delay: i * 0.02 }));
      noise(1.0, { type: 'lowpass', freq: 600, vol: 0.06, attack: 0.15 });
    },
    buzzer() {
      [190, 193, 380].forEach(f => tone(f, 0.9, { type: 'square', vol: 0.07, attack: 0.01 }));
    },
  };
})();

/* 음성 안내 (브라우저 내장 TTS, 한국어) */
const Voice = (() => {
  let enabled = true, koVoice = null;
  const last = {};
  function pick() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices();
    koVoice = vs.find(v => /ko(-|_)?KR/i.test(v.lang) && /google|natural|online/i.test(v.name)) || vs.find(v => /^ko/i.test(v.lang)) || null;
  }
  if ('speechSynthesis' in window) { pick(); speechSynthesis.onvoiceschanged = pick; }
  return {
    get enabled() { return enabled; },
    setEnabled(v) { enabled = v; if (!v && 'speechSynthesis' in window) speechSynthesis.cancel(); },
    say(text, { force = false, gap = 5000 } = {}) {
      if (!enabled || !('speechSynthesis' in window) || !text) return;
      const now = Date.now();
      if (!force) {
        if (speechSynthesis.speaking) return;
        if (last[text] && now - last[text] < gap) return;
      } else speechSynthesis.cancel();
      last[text] = now;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ko-KR'; u.rate = 1.05; u.pitch = 1.05;
      if (koVoice) u.voice = koVoice;
      speechSynthesis.speak(u);
    },
    stop() { if ('speechSynthesis' in window) speechSynthesis.cancel(); },
  };
})();
