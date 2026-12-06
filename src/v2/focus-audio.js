/**
 * Pedagogo Desk V2: Tucked-Away Calm Focus Timer, Web Audio Rain/Breeze & 4-4-4-4 Breathing Guide.
 * Zero memory/interval leaks; cleanly stops audio nodes & timers on reset/close.
 */

export class CalmFocusController {
  constructor() {
    this.durationSeconds = 25 * 60;
    this.remainingSeconds = 25 * 60;
    this.running = false;
    this.timerId = null;
    this.audioCtx = null;
    this.ambientNode = null;
    this.ambientMode = 'OFF'; // 'OFF' | 'RAIN' | 'BREEZE'
    this.breathingId = null;
  }

  setMinutes(mins) {
    this.pause();
    const m = Math.max(5, Math.min(60, Number(mins) || 25));
    this.durationSeconds = m * 60;
    this.remainingSeconds = this.durationSeconds;
  }

  start(onTick, onComplete) {
    if (this.running) return;
    this.running = true;
    this.timerId = setInterval(() => {
      this.remainingSeconds = Math.max(0, this.remainingSeconds - 1);
      if (typeof onTick === 'function') onTick(this.remainingSeconds, this.durationSeconds);
      if (this.remainingSeconds <= 0) {
        this.pause();
        if (typeof onComplete === 'function') onComplete(Math.round(this.durationSeconds / 60));
      }
    }, 1000);
  }

  pause() {
    this.running = false;
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  reset() {
    this.pause();
    this.remainingSeconds = this.durationSeconds;
  }

  formatRemaining() {
    const mins = Math.floor(this.remainingSeconds / 60);
    const secs = this.remainingSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  toggleAmbient(mode) {
    if (this.ambientMode === mode || mode === 'OFF') {
      this.stopAmbient();
      return 'OFF';
    }
    this.stopAmbient();
    try {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return 'OFF';
      if (!this.audioCtx) this.audioCtx = new Ctx();
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume();

      const bufferSize = this.audioCtx.sampleRate * 2;
      const buffer = this.audioCtx.createBuffer(1, bufferSize, this.audioCtx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.02 * white) / 1.02;
        data[i] = lastOut * (mode === 'RAIN' ? 2.4 : 1.5);
      }

      const source = this.audioCtx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const filter = this.audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = mode === 'RAIN' ? 900 : 420;

      const gain = this.audioCtx.createGain();
      gain.gain.value = 0.06;

      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.audioCtx.destination);
      source.start();

      this.ambientNode = { source, gain };
      this.ambientMode = mode;
      return mode;
    } catch {
      this.ambientMode = 'OFF';
      return 'OFF';
    }
  }

  stopAmbient() {
    if (this.ambientNode) {
      try {
        this.ambientNode.source.stop();
        this.ambientNode.source.disconnect();
      } catch {
        // ignore
      }
      this.ambientNode = null;
    }
    this.ambientMode = 'OFF';
  }

  startBreathing(onStep, onDone) {
    this.stopBreathing();
    const phases = [
      { label: 'Breathe in gently…', sub: 'Slow inhale through your nose (4s)' },
      { label: 'Hold softly…', sub: 'Let your shoulders drop (4s)' },
      { label: 'Release slowly…', sub: 'Gentle exhale (4s)' },
      { label: 'Rest in stillness…', sub: 'One calm moment before you continue (4s)' },
    ];
    let left = 48;
    let phaseIdx = 0;
    onStep(phases[0], left);

    this.breathingId = setInterval(() => {
      left -= 1;
      if ((48 - left) % 4 === 0 && left > 0) {
        phaseIdx = (phaseIdx + 1) % phases.length;
      }
      onStep(phases[phaseIdx], left);
      if (left <= 0) {
        this.stopBreathing();
        if (typeof onDone === 'function') onDone();
      }
    }, 1000);
  }

  stopBreathing() {
    if (this.breathingId) {
      clearInterval(this.breathingId);
      this.breathingId = null;
    }
  }

  destroy() {
    this.pause();
    this.stopAmbient();
    this.stopBreathing();
  }
}
