(function () {
  "use strict";

  const MUTE_KEY = "chaos-chess.muted";
  let ctx = null;
  let muted = false;

  try {
    muted = localStorage.getItem(MUTE_KEY) === "1";
  } catch { /* Private browsing */ }

  function ensureContext() {
    if (muted) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(freq, endFreq, duration, type, gainPeak, delay = 0) {
    const audio = ensureContext();
    if (!audio) return;
    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  function noiseBurst(duration, cutoff, gainPeak) {
    const audio = ensureContext();
    if (!audio) return;
    const now = audio.currentTime;
    const length = Math.floor(audio.sampleRate * duration);
    const buffer = audio.createBuffer(1, length, audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.35));
    }
    const src = audio.createBufferSource();
    src.buffer = buffer;
    const filter = audio.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff, now);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(audio.destination);
    src.start(now);
  }

  function playMove(move, rules, analysis) {
    if (muted || !move) return;
    try {
      if (analysis && analysis.status === "checkmate") {
        tone(523.25, 523.25, 0.16, "triangle", 0.14, 0);
        tone(659.25, 659.25, 0.18, "triangle", 0.14, 0.08);
        tone(783.99, 783.99, 0.28, "triangle", 0.16, 0.16);
        return;
      }
      if (rules && rules.kamikaze && move.capture) {
        tone(140, 38, 0.22, "sawtooth", 0.16);
        noiseBurst(0.18, 650, 0.14);
      } else if (move.isFriendlyCapture) {
        tone(290, 180, 0.08, "triangle", 0.13, 0);
        tone(220, 140, 0.09, "triangle", 0.12, 0.055);
      } else if (move.crossesWrap) {
        tone(240, 520, 0.11, "sine", 0.12);
      } else if (move.capture) {
        tone(220, 85, 0.09, "triangle", 0.16);
        noiseBurst(0.05, 1100, 0.07);
      } else {
        tone(340, 150, 0.055, "triangle", 0.11);
      }

      if (analysis && analysis.inCheck) {
        tone(880, 820, 0.14, "sine", 0.10, 0.05);
      }
    } catch { /* Ignore audio errors */ }
  }

  function isMuted() {
    return muted;
  }

  function toggleMute() {
    muted = !muted;
    try {
      localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
    } catch { /* Private browsing */ }
    if (!muted) tone(440, 520, 0.07, "sine", 0.08);
    return muted;
  }

  window.ChaosSound = { playMove, isMuted, toggleMute };
}());
