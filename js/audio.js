/* СкалоБомба — синтезированные звуки на Web Audio API (без аудиофайлов). */
(function (global, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    global.BombAudio = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MASTER_LEVEL = 0.82;
  const NOISE_SECONDS = 2.4;

  class SoundEngine {
    constructor() {
      this.context = null;
      this.master = null;
      this.noiseBuffer = null;
      this.enabled = true;
      this.supported = Boolean(
        typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext),
      );
    }

    setEnabled(enabled) {
      this.enabled = Boolean(enabled);
      if (this.context && this.master) {
        try {
          const now = this.context.currentTime;
          this.master.gain.cancelScheduledValues(now);
          this.master.gain.setTargetAtTime(this.enabled ? MASTER_LEVEL : 0, now, 0.012);
        } catch (error) {
          /* звук не должен ломать игру */
        }
      }
    }

    async unlock() {
      if (!this.supported) return false;
      try {
        if (!this.context) this.createGraph();
        if (!this.context) return false;
        if (this.context.state === 'suspended') {
          await this.context.resume();
        }
        return this.context.state === 'running';
      } catch (error) {
        return false;
      }
    }

    createGraph() {
      const AudioConstructor = window.AudioContext || window.webkitAudioContext;
      const context = new AudioConstructor({ latencyHint: 'interactive' });
      const master = context.createGain();
      const compressor = context.createDynamicsCompressor();
      master.gain.value = this.enabled ? MASTER_LEVEL : 0;
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 7;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.22;
      master.connect(compressor);
      compressor.connect(context.destination);

      const length = Math.floor(context.sampleRate * NOISE_SECONDS);
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }

      this.context = context;
      this.master = master;
      this.noiseBuffer = buffer;
    }

    ready() {
      if (!this.enabled || !this.context || !this.master) return false;
      if (this.context.state === 'suspended') {
        this.context.resume().catch(function () {});
        return false;
      }
      return this.context.state === 'running';
    }

    startNoise(when, duration, filterType, frequency, gainAmount, options) {
      const config = options || {};
      const context = this.context;
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const gain = context.createGain();
      source.buffer = this.noiseBuffer;
      source.loop = true;
      filter.type = filterType;
      filter.frequency.setValueAtTime(frequency, when);
      if (config.endFrequency) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(30, config.endFrequency), when + duration);
      }
      filter.Q.value = config.q == null ? 0.8 : config.q;
      gain.gain.setValueAtTime(Math.max(0.0001, gainAmount), when);
      if (config.attack) {
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.linearRampToValueAtTime(gainAmount, when + config.attack);
      }
      if (config.holdEnd) {
        gain.gain.setValueAtTime(gainAmount, when + duration - config.holdEnd);
      }
      gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      source.start(when, Math.random() * 0.4);
      source.stop(when + duration + 0.03);
    }

    playTick(urgent) {
      if (!this.ready()) return;
      try {
        const context = this.context;
        const when = context.currentTime + 0.006;

        const oscillator = context.createOscillator();
        const oscillatorGain = context.createGain();
        oscillator.type = urgent ? 'square' : 'triangle';
        oscillator.frequency.setValueAtTime(urgent ? 1520 : 1120, when);
        oscillator.frequency.exponentialRampToValueAtTime(urgent ? 980 : 760, when + 0.045);
        oscillatorGain.gain.setValueAtTime(0.0001, when);
        oscillatorGain.gain.exponentialRampToValueAtTime(urgent ? 0.13 : 0.2, when + 0.004);
        oscillatorGain.gain.exponentialRampToValueAtTime(0.0001, when + (urgent ? 0.07 : 0.095));
        oscillator.connect(oscillatorGain);
        oscillatorGain.connect(this.master);
        oscillator.start(when);
        oscillator.stop(when + 0.11);

        const body = context.createOscillator();
        const bodyGain = context.createGain();
        body.type = 'sine';
        body.frequency.setValueAtTime(urgent ? 225 : 160, when);
        bodyGain.gain.setValueAtTime(urgent ? 0.11 : 0.075, when);
        bodyGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
        body.connect(bodyGain);
        bodyGain.connect(this.master);
        body.start(when);
        body.stop(when + 0.075);

        // Короткий щелчок механического секундомера.
        this.startNoise(when, urgent ? 0.032 : 0.028, 'bandpass', urgent ? 3600 : 2900, urgent ? 0.23 : 0.16, {
          q: 1.1,
        });
      } catch (error) {
        /* тишина лучше, чем сломанный раунд */
      }
    }

    playIgnite() {
      if (!this.ready()) return;
      try {
        const when = this.context.currentTime + 0.01;
        this.startNoise(when, 0.42, 'bandpass', 480, 0.12, {
          endFrequency: 1750,
          q: 0.9,
          attack: 0.12,
          holdEnd: 0.05,
        });
      } catch (error) {
        /* no-op */
      }
    }

    playExplosion() {
      if (!this.ready()) return;
      try {
        const context = this.context;
        const when = context.currentTime + 0.015;

        // Низкий удар.
        const sub = context.createOscillator();
        const subGain = context.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(96, when);
        sub.frequency.exponentialRampToValueAtTime(31, when + 0.72);
        subGain.gain.setValueAtTime(0.8, when);
        subGain.gain.exponentialRampToValueAtTime(0.0001, when + 1.25);
        sub.connect(subGain);
        subGain.connect(this.master);
        sub.start(when);
        sub.stop(when + 1.3);

        // Основная волна взрыва.
        this.startNoise(when, 1.95, 'lowpass', 1700, 0.78, {
          endFrequency: 85,
          q: 0.7,
          holdEnd: 0.08,
        });
        // Резкий фронт и разлетающиеся щепки.
        this.startNoise(when, 0.3, 'highpass', 750, 0.34, { q: 0.5 });
        this.startNoise(when + 0.04, 0.52, 'bandpass', 2400, 0.16, {
          endFrequency: 950,
          q: 0.8,
        });
      } catch (error) {
        /* no-op */
      }
    }

    playVictory() {
      if (!this.ready()) return;
      try {
        const context = this.context;
        const start = context.currentTime + 0.03;
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((frequency, index) => {
          const when = start + index * 0.125;
          [['triangle', 0.11, 0.46], ['sine', 0.075, 0.6]].forEach(([type, level, length]) => {
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.type = type;
            oscillator.frequency.value = frequency;
            gain.gain.setValueAtTime(0.0001, when);
            gain.gain.exponentialRampToValueAtTime(level, when + 0.018);
            gain.gain.exponentialRampToValueAtTime(0.0001, when + length);
            oscillator.connect(gain);
            gain.connect(this.master);
            oscillator.start(when);
            oscillator.stop(when + length + 0.04);
          });
        });
        // Финальный аккорд.
        const chordAt = start + 0.52;
        [1046.5, 1318.51].forEach((frequency, index) => {
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          oscillator.type = 'sine';
          oscillator.frequency.value = frequency;
          gain.gain.setValueAtTime(0.0001, chordAt + index * 0.015);
          gain.gain.exponentialRampToValueAtTime(0.055, chordAt + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, chordAt + 0.85);
          oscillator.connect(gain);
          gain.connect(this.master);
          oscillator.start(chordAt + index * 0.015);
          oscillator.stop(chordAt + 1);
        });
      } catch (error) {
        /* no-op */
      }
    }
  }

  return { SoundEngine: SoundEngine };
});
