(function (global, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (global) global.XiangqiSound = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const PIECE_TYPES = Object.freeze(['chariot', 'horse', 'cannon', 'elephant', 'advisor', 'general', 'pawn']);
  const PREFERENCES_KEY = 'xiangqi-sound-preferences-v1';
  const DEFAULT_VOLUME = 0.8;
  const SOUND_DURATIONS = Object.freeze({
    'chariot-move-a': 0.48,
    'chariot-move-b': 0.42,
    'chariot-capture-a': 0.64,
    'chariot-capture-b': 0.6,
    'horse-move-a': 0.36,
    'horse-move-b': 0.38,
    'horse-capture-a': 0.58,
    'horse-capture-b': 0.52,
    'cannon-move-a': 0.42,
    'cannon-move-b': 0.46,
    'cannon-capture-a': 0.74,
    'cannon-capture-b': 0.64,
    'elephant-move-a': 0.5,
    'elephant-move-b': 0.46,
    'elephant-capture-a': 0.68,
    'elephant-capture-b': 0.62,
    'advisor-move-a': 0.38,
    'advisor-move-b': 0.42,
    'advisor-capture-a': 0.5,
    'advisor-capture-b': 0.48,
    'general-move-a': 0.5,
    'general-move-b': 0.44,
    'general-capture-a': 0.78,
    'general-capture-b': 0.72,
    'pawn-move-a': 0.26,
    'pawn-move-b': 0.3,
    'pawn-capture-a': 0.38,
    'pawn-capture-b': 0.42,
  });
  const SOUND_KEYS = Object.freeze(Object.keys(SOUND_DURATIONS));

  function normalizePieceType(type) {
    return PIECE_TYPES.includes(type) ? type : 'pawn';
  }

  function normalizeVariant(variant) {
    return String(variant).toLowerCase() === 'b' ? 'b' : 'a';
  }

  function normalizeVolume(value, fallback) {
    if (typeof value !== 'number' && typeof value !== 'string') return fallback;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return Math.max(0, Math.min(1, numeric));
  }

  function soundKeyForPiece(type, captured, variant) {
    const pieceType = normalizePieceType(type);
    const action = captured ? 'capture' : 'move';
    return pieceType + '-' + action + '-' + normalizeVariant(variant);
  }

  function defaultVariants() {
    const variants = {};
    PIECE_TYPES.forEach((type) => { variants[type] = 'a'; });
    return variants;
  }

  function readPreferences(storage) {
    const defaults = { volume: DEFAULT_VOLUME, muted: false, variants: defaultVariants() };
    if (!storage || typeof storage.getItem !== 'function') return defaults;
    try {
      const stored = storage.getItem(PREFERENCES_KEY);
      if (!stored) return defaults;
      const parsed = typeof stored === 'string' ? JSON.parse(stored) : stored;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
      const variants = defaultVariants();
      if (parsed.variants && typeof parsed.variants === 'object' && !Array.isArray(parsed.variants)) {
        PIECE_TYPES.forEach((type) => {
          if (parsed.variants[type] === 'a' || parsed.variants[type] === 'b') {
            variants[type] = parsed.variants[type];
          }
        });
      }
      return {
        volume: normalizeVolume(parsed.volume, DEFAULT_VOLUME),
        muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
        variants,
      };
    } catch (error) {
      return defaults;
    }
  }

  function create(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const root = opts.window || (typeof window !== 'undefined' ? window : globalThis);

    function resolveStorage() {
      if (opts.storage !== undefined) return opts.storage;
      try {
        return root.localStorage;
      } catch (error) {
        return null;
      }
    }

    function loadPreferences() {
      return readPreferences(resolveStorage());
    }

    const initialPreferences = loadPreferences();

      const Sound = (() => {
        const state = {
          ctx: null,
          master: null,
          dry: null,
          reverb: null,
          wet: null,
          noise: null,
          brown: null,
          voice: null,
          loop: false,
          volume: initialPreferences.volume,
          muted: initialPreferences.muted,
          variants: { ...initialPreferences.variants },
          onPlayChange: null,
        };

        function preferencesSnapshot() {
          return {
            volume: state.volume,
            muted: state.muted,
            variants: { ...state.variants },
          };
        }

        function persistPreferences() {
          const storage = resolveStorage();
          if (!storage || typeof storage.setItem !== 'function') return;
          try {
            storage.setItem(PREFERENCES_KEY, JSON.stringify(preferencesSnapshot()));
          } catch (error) {
            /* Storage may be unavailable or full; audio still works. */
          }
        }

        function applyVolume() {
          if (!state.master || !state.ctx) return;
          const target = state.muted ? 0 : state.volume;
          try {
            state.master.gain.setTargetAtTime(target, state.ctx.currentTime, 0.02);
          } catch (error) {
            try { state.master.gain.value = target; } catch (ignored) { /* No audio graph. */ }
          }
        }

        const rand = (min, max) => min + Math.random() * (max - min);

        function noiseBuffer(kind, context) {
          const ctx = context || state.ctx;
          const length = Math.floor(ctx.sampleRate * 2);
          const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
          const data = buffer.getChannelData(0);
          if (kind === 'brown') {
            let last = 0;
            for (let i = 0; i < length; i += 1) {
              const white = Math.random() * 2 - 1;
              last = (last + 0.02 * white) / 1.02;
              data[i] = Math.max(-1, Math.min(1, last * 3.5));
            }
          } else {
            for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
          }
          return buffer;
        }

        function impulseResponse(ctx, seconds) {
          const rate = ctx.sampleRate;
          const length = Math.floor(rate * seconds);
          const buffer = ctx.createBuffer(2, length, rate);
          for (let channel = 0; channel < 2; channel += 1) {
            const data = buffer.getChannelData(channel);
            for (let i = 0; i < length; i += 1) {
              const fade = Math.pow(1 - i / length, 2.6);
              data[i] = (Math.random() * 2 - 1) * fade * 0.5;
            }
            const taps = channel === 0
              ? [0.006, 0.012, 0.019, 0.028, 0.039]
              : [0.008, 0.015, 0.022, 0.031, 0.043];
            taps.forEach((tap, index) => {
              const at = Math.floor(tap * rate);
              if (at < length) data[at] += (index % 2 ? -1 : 1) * (0.55 - index * 0.08);
            });
          }
          return buffer;
        }

        function unlock() {
          if (!state.ctx) {
            const Ctor = opts.AudioContext !== undefined
              ? opts.AudioContext
              : (opts.audioContextCtor !== undefined
                ? opts.audioContextCtor
                : (root.AudioContext || root.webkitAudioContext));
            if (typeof Ctor !== 'function') throw new Error('audio-unsupported');
            let ctx = null;
            try {
              ctx = new Ctor();
              const comp = ctx.createDynamicsCompressor();
              comp.threshold.value = -16;
              comp.knee.value = 22;
              comp.ratio.value = 4;
              comp.attack.value = 0.005;
              comp.release.value = 0.28;
              const master = ctx.createGain();
              master.gain.value = state.muted ? 0 : state.volume;
              const dry = ctx.createGain();
              dry.gain.value = 0.95;
              const reverb = ctx.createConvolver();
              reverb.normalize = true;
              reverb.buffer = impulseResponse(ctx, 0.42);
              const wetTone = ctx.createBiquadFilter();
              wetTone.type = 'lowpass';
              wetTone.frequency.value = 3800;
              const wet = ctx.createGain();
              wet.gain.value = 0.42;
              dry.connect(master);
              reverb.connect(wetTone);
              wetTone.connect(wet);
              wet.connect(master);
              master.connect(comp);
              comp.connect(ctx.destination);
              const noise = noiseBuffer('white', ctx);
              const brown = noiseBuffer('brown', ctx);
              state.ctx = ctx;
              state.master = master;
              state.dry = dry;
              state.reverb = reverb;
              state.wet = wet;
              state.noise = noise;
              state.brown = brown;
            } catch (error) {
              if (ctx && typeof ctx.close === 'function') {
                try {
                  const closing = ctx.close();
                  if (closing && typeof closing.catch === 'function') closing.catch(() => {});
                } catch (ignored) { /* Initialization failed. */ }
              }
              throw error;
            }
          }
          if (state.ctx.state === 'suspended') {
            try {
              const resumed = state.ctx.resume();
              if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
            } catch (error) {
              /* A later user gesture can retry; unlock remains catchable by callers. */
            }
          }
          return state.ctx;
        }

        function unlocked() {
          return Boolean(state.ctx);
        }

        function setVolume(value) {
          state.volume = normalizeVolume(value, state.volume);
          applyVolume();
          persistPreferences();
          return state.volume;
        }

        function getVolume() {
          return state.volume;
        }

        function setMuted(value) {
          state.muted = Boolean(value);
          applyVolume();
          persistPreferences();
          return state.muted;
        }

        function isMuted() {
          return state.muted;
        }

        function setVariant(pieceType, variant) {
          const type = normalizePieceType(pieceType);
          state.variants[type] = normalizeVariant(variant);
          persistPreferences();
          return state.variants[type];
        }

        function getVariant(pieceType) {
          return state.variants[normalizePieceType(pieceType)];
        }

        function keyForMove(pieceType, captured) {
          const type = normalizePieceType(pieceType);
          return soundKeyForPiece(type, captured, state.variants[type]);
        }

        function reloadPreferences() {
          const preferences = loadPreferences();
          state.volume = preferences.volume;
          state.muted = preferences.muted;
          state.variants = { ...preferences.variants };
          applyVolume();
          return preferencesSnapshot();
        }

        function env(param, t, peak, attack, decay) {
          const a = Number.isFinite(attack) ? Math.max(0.001, attack) : 0.002;
          const d = Number.isFinite(decay) ? Math.max(0.01, decay) : 0.05;
          param.setValueAtTime(0.0001, t);
          param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
          param.exponentialRampToValueAtTime(0.0001, t + a + d);
          return a + d;
        }

        function tone(t, options) {
          const ctx = state.ctx;
          const voice = state.voice;
          const dest = options.dest || voice.bus;
          const attack = Number.isFinite(options.attack) ? options.attack : 0.002;
          const decay = Number.isFinite(options.decay) ? options.decay : 0.08;
          const osc = ctx.createOscillator();
          osc.type = options.type || 'sine';
          osc.frequency.setValueAtTime(options.freq, t);
          if (options.end) {
            osc.frequency.exponentialRampToValueAtTime(options.end, t + attack + decay);
          }
          if (options.detune) osc.detune.value = options.detune;
          const gain = ctx.createGain();
          const span = env(gain.gain, t, options.peak, attack, decay);
          let tail = osc;
          if (options.lp) {
            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = options.lp;
            tail.connect(filter);
            tail = filter;
          }
          tail.connect(gain);
          gain.connect(dest);
          if (options.vibrato) {
            const lfo = ctx.createOscillator();
            lfo.frequency.value = options.vibrato.rate;
            const depth = ctx.createGain();
            depth.gain.value = options.vibrato.depth;
            lfo.connect(depth);
            depth.connect(osc.frequency);
            lfo.start(t);
            lfo.stop(t + span + 0.06);
            voice.sources.push(lfo);
          }
          osc.start(t);
          osc.stop(t + span + 0.06);
          voice.sources.push(osc);
        }

        function noise(t, options) {
          const ctx = state.ctx;
          const voice = state.voice;
          const src = ctx.createBufferSource();
          src.buffer = options.kind === 'brown' ? state.brown : state.noise;
          const attack = options.attack == null ? 0.002 : options.attack;
          const decay = options.decay == null
            ? (options.dur == null ? 0.05 : options.dur)
            : options.decay;
          const span = attack + Math.max(0.01, decay);
          const duration = options.dur == null ? span : options.dur;
          const stopAt = Math.max(span, duration);
          const offset = Math.random() * Math.max(0, src.buffer.duration - stopAt - 0.2);
          const filter = ctx.createBiquadFilter();
          filter.type = options.type || 'bandpass';
          filter.frequency.setValueAtTime(options.freq, t);
          if (options.end) filter.frequency.exponentialRampToValueAtTime(options.end, t + span);
          if (options.Q != null) filter.Q.value = options.Q;
          const gain = ctx.createGain();
          env(gain.gain, t, options.peak, attack, decay);
          src.connect(filter);
          filter.connect(gain);
          gain.connect(options.dest || voice.bus);
          src.start(t, offset, stopAt + 0.08);
          src.stop(t + stopAt + 0.1);
          voice.sources.push(src);
        }

        function modal(t, options) {
          const ctx = state.ctx;
          const voice = state.voice;
          const dest = options.dest || voice.bus;
          const src = ctx.createBufferSource();
          src.buffer = state.noise;
          const burstLength = options.burst == null ? 0.007 : options.burst;
          const burst = ctx.createGain();
          burst.gain.setValueAtTime(0.0001, t);
          burst.gain.exponentialRampToValueAtTime(options.excite == null ? 0.9 : options.excite, t + 0.0015);
          burst.gain.exponentialRampToValueAtTime(0.0001, t + burstLength);
          src.connect(burst);
          const out = ctx.createGain();
          out.gain.value = options.gain == null ? 1 : options.gain;
          out.connect(dest);
          const q = options.Q == null ? 14 : options.Q;
          const peak = options.peak == null ? 0.25 : options.peak;
          options.partials.forEach(([ratio, level, decay]) => {
            const filter = ctx.createBiquadFilter();
            filter.type = 'bandpass';
            filter.frequency.value = options.freq * ratio;
            filter.Q.value = q;
            const gain = ctx.createGain();
            env(gain.gain, t, peak * level, 0.001, decay == null ? (options.decay || 0.14) : decay);
            burst.connect(filter);
            filter.connect(gain);
            gain.connect(out);
          });
          const stopAt = burstLength + 0.06;
          src.start(t, rand(0, 1.4), stopAt);
          src.stop(t + stopAt + 0.02);
          voice.sources.push(src);
        }

        function drum(t, options) {
          const opts = options || {};
          const peak = opts.peak == null ? 0.5 : opts.peak;
          const decay = opts.decay == null ? 0.38 : opts.decay;
          const freq = opts.freq == null ? 92 : opts.freq;
          const end = opts.end == null ? 46 : opts.end;
          tone(t, { freq, end, peak, attack: 0.003, decay });
          tone(t + 0.002, { freq: freq * 1.59, end: end * 1.35, peak: peak * 0.26, attack: 0.002, decay: decay * 0.55 });
          tone(t + 0.003, { freq: freq * 2.14, end: end * 1.7, peak: peak * 0.15, attack: 0.002, decay: decay * 0.36 });
          noise(t, { freq: 720, end: 320, type: 'lowpass', Q: 1.1, peak: peak * 0.48, attack: 0.001, decay: 0.075 });
          modal(t, { freq: 300, partials: [[1, 0.5, 0.07], [2.2, 0.22, 0.045]], Q: 8, peak: peak * 0.22, burst: 0.006 });
        }

        function gong(t, base, scale, decayScale) {
          const peakScale = scale == null ? 1 : scale;
          const stretch = decayScale == null ? 1 : decayScale;
          const partials = [
            [1, 0.3, 0.62],
            [1.47, 0.23, 0.57],
            [2.09, 0.17, 0.5],
            [2.79, 0.12, 0.43],
            [3.66, 0.08, 0.36],
            [4.72, 0.055, 0.29],
            [5.9, 0.035, 0.22],
          ];
          partials.forEach(([ratio, level, decay], index) => {
            const freq = base * ratio;
            const drift = 1 + (index % 2 ? 0.0022 : -0.0022);
            tone(t, { freq: freq * drift, peak: level * peakScale, attack: 0.012 + index * 0.002, decay: decay * stretch });
            tone(t, { freq: freq * (2 - drift), type: 'triangle', peak: level * peakScale * 0.35, attack: 0.012 + index * 0.002, decay: decay * stretch * 0.85 });
          });
          tone(t, { freq: base * 0.5, peak: 0.05 * peakScale, attack: 0.01, decay: 0.45 * stretch });
          noise(t, { freq: 2600, end: 1400, type: 'bandpass', Q: 1.6, peak: 0.03 * peakScale, attack: 0.02, decay: 0.45 * stretch });
        }

        function whinny(t, options) {
          const opts = options || {};
          const ctx = state.ctx;
          const voice = state.voice;
          const base = opts.base == null ? 480 : opts.base;
          const span = opts.span == null ? 0.25 : opts.span;
          const peak = opts.peak == null ? 0.12 : opts.peak;
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(base, t);
          osc.frequency.exponentialRampToValueAtTime(base * 1.55, t + span * 0.28);
          osc.frequency.exponentialRampToValueAtTime(base * 1.2, t + span * 0.55);
          osc.frequency.exponentialRampToValueAtTime(base * 0.7, t + span);
          const partner = ctx.createOscillator();
          partner.type = 'sawtooth';
          partner.detune.value = -9;
          partner.frequency.setValueAtTime(base * 1.01, t);
          partner.frequency.exponentialRampToValueAtTime(base * 1.5, t + span * 0.28);
          partner.frequency.exponentialRampToValueAtTime(base * 1.16, t + span * 0.55);
          partner.frequency.exponentialRampToValueAtTime(base * 0.68, t + span);
          const lfo = ctx.createOscillator();
          lfo.frequency.value = opts.vibrato == null ? 21 : opts.vibrato;
          const depth = ctx.createGain();
          depth.gain.value = base * 0.075;
          lfo.connect(depth);
          depth.connect(osc.frequency);
          depth.connect(partner.frequency);
          const out = ctx.createGain();
          env(out.gain, t, peak, 0.012, span);
          const formantA = ctx.createBiquadFilter();
          formantA.type = 'bandpass';
          formantA.frequency.setValueAtTime(720, t);
          formantA.frequency.exponentialRampToValueAtTime(1020, t + span * 0.32);
          formantA.frequency.exponentialRampToValueAtTime(640, t + span);
          formantA.Q.value = 5.5;
          const formantB = ctx.createBiquadFilter();
          formantB.type = 'bandpass';
          formantB.frequency.setValueAtTime(1350, t);
          formantB.frequency.exponentialRampToValueAtTime(1750, t + span * 0.35);
          formantB.frequency.exponentialRampToValueAtTime(920, t + span);
          formantB.Q.value = 7;
          const levelB = ctx.createGain();
          levelB.gain.value = 0.5;
          osc.connect(formantA);
          partner.connect(formantA);
          formantA.connect(out);
          osc.connect(formantB);
          partner.connect(formantB);
          formantB.connect(levelB);
          levelB.connect(out);
          out.connect(voice.bus);
          noise(t + 0.01, { freq: 1300, end: 700, type: 'bandpass', Q: 1.2, peak: peak * 0.35, attack: 0.015, decay: span * 0.75 });
          lfo.start(t);
          lfo.stop(t + span + 0.05);
          osc.start(t);
          osc.stop(t + span + 0.06);
          partner.start(t);
          partner.stop(t + span + 0.06);
          voice.sources.push(lfo, osc, partner);
        }

        function scrape(t, options) {
          const opts = options || {};
          const ctx = state.ctx;
          const voice = state.voice;
          const dur = opts.dur == null ? 0.2 : opts.dur;
          const src = ctx.createBufferSource();
          src.buffer = state.noise;
          const band = ctx.createBiquadFilter();
          band.type = 'bandpass';
          band.Q.value = opts.Q == null ? 5 : opts.Q;
          band.frequency.setValueAtTime(opts.start == null ? 1600 : opts.start, t);
          band.frequency.exponentialRampToValueAtTime(opts.end == null ? 5000 : opts.end, t + dur);
          const flutter = ctx.createOscillator();
          flutter.frequency.value = opts.flutter == null ? 34 : opts.flutter;
          const flutterDepth = ctx.createGain();
          flutterDepth.gain.value = 0.42;
          const amp = ctx.createGain();
          amp.gain.value = 0.64;
          flutter.connect(flutterDepth);
          flutterDepth.connect(amp.gain);
          const gain = ctx.createGain();
          env(gain.gain, t, opts.peak == null ? 0.15 : opts.peak, opts.attack == null ? 0.006 : opts.attack, dur * 0.9);
          src.connect(band);
          band.connect(amp);
          amp.connect(gain);
          gain.connect(voice.bus);
          src.start(t, rand(0, 1.2), dur + 0.05);
          src.stop(t + dur + 0.06);
          flutter.start(t);
          flutter.stop(t + dur + 0.06);
          voice.sources.push(src, flutter);
        }

        function crack(t, peak) {
          const level = peak == null ? 0.2 : peak;
          modal(t, {
            freq: 340,
            partials: [[1, 1, 0.09], [2.4, 0.55, 0.06], [4.1, 0.3, 0.04], [6.3, 0.16, 0.025]],
            Q: 7,
            peak: level,
            burst: 0.005,
          });
          noise(t, { freq: 2200, type: 'highpass', peak: level * 0.7, attack: 0.001, decay: 0.05 });
          noise(t + rand(0.01, 0.03), { freq: 1500, Q: 2.5, peak: level * 0.5, attack: 0.001, decay: 0.045 });
        }

        function ironRing(t, base, peak, decay) {
          modal(t, {
            freq: base,
            partials: [[1, 1, decay], [1.53, 0.6, decay * 0.7], [2.41, 0.4, decay * 0.5], [3.17, 0.25, decay * 0.32]],
            Q: 30,
            peak,
            burst: 0.004,
            excite: 0.55,
          });
        }

        function hoof(t, peak, pitch) {
          const p = pitch == null ? 1 : pitch;
          const level = peak == null ? 0.18 : peak;
          tone(t, { freq: 135 * p, end: 62 * p, peak: level * 0.9, attack: 0.001, decay: rand(0.045, 0.06) });
          noise(t, { freq: 420 * p, end: 250, type: 'bandpass', Q: 1.4, peak: level * 1.05, attack: 0.001, decay: 0.045 });
          noise(t, { freq: 1700, type: 'highpass', peak: level * 0.22, attack: 0.001, decay: 0.02 });
          tone(t + 0.004, { freq: 82 * p, end: 48 * p, peak: level * 0.45, decay: 0.05 });
        }

        function footstep(t, peak, pitch) {
          const p = pitch == null ? 1 : pitch;
          const level = peak == null ? 0.12 : peak;
          tone(t, { freq: 150 * p, end: 80 * p, peak: level * 0.85, attack: 0.001, decay: rand(0.05, 0.07) });
          noise(t, { freq: 900 * p, type: 'lowpass', Q: 1, peak: level * 0.5, attack: 0.001, decay: 0.035 });
          noise(t, { freq: 2600, type: 'highpass', peak: level * 0.2, attack: 0.001, decay: 0.02 });
        }

        function stomp(t, peak, pitch) {
          const p = pitch == null ? 1 : pitch;
          const level = peak == null ? 0.4 : peak;
          tone(t, { freq: 88 * p, end: 38 * p, peak: level, attack: 0.002, decay: 0.24 });
          tone(t + 0.002, { freq: 140 * p, end: 60 * p, type: 'triangle', peak: level * 0.35, attack: 0.002, decay: 0.16 });
          noise(t, { freq: 550, type: 'lowpass', Q: 0.9, peak: level * 0.4, attack: 0.002, decay: 0.12 });
          noise(t + 0.01, { freq: 2300, type: 'bandpass', Q: 0.8, peak: level * 0.14, attack: 0.01, decay: 0.09 });
          modal(t, { freq: 240, partials: [[1, 0.45, 0.07], [2.3, 0.2, 0.045]], Q: 6, peak: level * 0.18, burst: 0.008 });
        }

        function sand(t, peak, dur) {
          const level = peak == null ? 0.1 : peak;
          const length = dur == null ? 0.28 : dur;
          noise(t, { freq: 3000, end: 1200, type: 'bandpass', Q: 0.7, peak: level, attack: 0.03, decay: length });
          noise(t + 0.02, { freq: 5200, end: 2600, type: 'bandpass', Q: 0.9, peak: level * 0.5, attack: 0.04, decay: length * 0.8 });
        }

        function cloth(t, peak, dur) {
          const level = peak == null ? 0.08 : peak;
          const length = dur == null ? 0.24 : dur;
          noise(t, { freq: 3200, end: 1800, type: 'bandpass', Q: 0.7, peak: level, attack: 0.04, decay: length });
          noise(t + 0.01, { freq: 5200, end: 3500, type: 'bandpass', Q: 0.9, peak: level * 0.45, attack: 0.05, decay: length * 0.8 });
        }

        function jingle(t, base, peak, count, spread) {
          const total = count == null ? 3 : count;
          const gap = spread == null ? 0.045 : spread;
          for (let i = 0; i < total; i += 1) {
            ironRing(t + i * gap + rand(-0.006, 0.006), base * rand(0.9, 1.15), peak * (1 - i * 0.15), rand(0.08, 0.16));
          }
        }

        function cannon(t, options) {
          const opts = options || {};
          const ctx = state.ctx;
          const voice = state.voice;
          const peak = opts.peak == null ? 0.55 : opts.peak;
          const decay = opts.decay == null ? 0.45 : opts.decay;
          const bright = opts.bright == null ? 1 : opts.bright;
          tone(t, { freq: 88, end: 34, peak, attack: 0.004, decay });
          tone(t + 0.003, { freq: 150, end: 55, type: 'triangle', peak: peak * 0.48, attack: 0.003, decay: decay * 0.7 });
          tone(t + 0.005, { freq: 230, end: 85, type: 'sawtooth', peak: peak * 0.17, attack: 0.005, decay: decay * 0.55, lp: 1100 });
          const src = ctx.createBufferSource();
          src.buffer = state.noise;
          const lowpass = ctx.createBiquadFilter();
          lowpass.type = 'lowpass';
          lowpass.frequency.setValueAtTime(900 * bright, t);
          lowpass.frequency.exponentialRampToValueAtTime(240, t + decay);
          const shaper = ctx.createWaveShaper();
          shaper.curve = driveCurve(14);
          shaper.oversample = '2x';
          const gain = ctx.createGain();
          env(gain.gain, t, peak * 0.55, 0.004, decay * 0.8);
          src.connect(lowpass);
          lowpass.connect(shaper);
          shaper.connect(gain);
          gain.connect(voice.bus);
          src.start(t, rand(0, 1.2), decay + 0.1);
          src.stop(t + decay + 0.12);
          voice.sources.push(src);
          noise(t, { freq: 3200, type: 'highpass', peak: 0.17 * bright, attack: 0.001, decay: 0.05 });
          noise(t + 0.1, { kind: 'brown', freq: 260, type: 'lowpass', Q: 0.6, peak: 0.13, attack: 0.06, decay: decay * 0.75 });
        }

        function driveCurve(amount) {
          const length = 1024;
          const curve = new Float32Array(length);
          for (let i = 0; i < length; i += 1) {
            const x = (i * 2) / length - 1;
            curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
          }
          return curve;
        }

        function rumble(t, options) {
          const opts = options || {};
          const ctx = state.ctx;
          const voice = state.voice;
          const peak = opts.peak == null ? 0.4 : opts.peak;
          const dur = opts.dur == null ? 0.32 : opts.dur;
          const freq = opts.freq == null ? 160 : opts.freq;
          const sub = opts.sub == null ? 58 : opts.sub;
          const src = ctx.createBufferSource();
          src.buffer = state.brown;
          const lowpass = ctx.createBiquadFilter();
          lowpass.type = 'lowpass';
          lowpass.frequency.setValueAtTime(freq, t);
          lowpass.frequency.exponentialRampToValueAtTime(freq * 0.65, t + dur);
          lowpass.Q.value = 1.1;
          const amp = ctx.createGain();
          amp.gain.value = 0.72;
          const lfo = ctx.createOscillator();
          lfo.frequency.value = opts.rate == null ? 8 : opts.rate;
          const depth = ctx.createGain();
          depth.gain.value = 0.28;
          lfo.connect(depth);
          depth.connect(amp.gain);
          const envelope = ctx.createGain();
          env(envelope.gain, t, peak, opts.attack == null ? 0.03 : opts.attack, dur);
          src.connect(lowpass);
          lowpass.connect(amp);
          amp.connect(envelope);
          envelope.connect(voice.bus);
          src.start(t, rand(0, 0.8), dur + 0.1);
          src.stop(t + dur + 0.12);
          lfo.start(t);
          lfo.stop(t + dur + 0.1);
          voice.sources.push(src, lfo);
          tone(t, { freq: sub, end: sub * 0.8, peak: peak * 0.42, attack: 0.02, decay: dur });
        }

        function boardWood(t) {
          modal(t, {
            freq: 185,
            partials: [[1, 1, 0.085], [2.76, 0.42, 0.045], [5.4, 0.16, 0.028]],
            Q: 9,
            peak: 0.1,
            burst: 0.005,
          });
          tone(t, { freq: 105, end: 70, peak: 0.06, attack: 0.002, decay: 0.08 });
          noise(t, { freq: 900, type: 'lowpass', Q: 0.7, peak: 0.032, attack: 0.001, decay: 0.02 });
        }

        const builders = {
          'chariot-move-a': (t) => {
            rumble(t, { peak: 0.4, dur: 0.34, freq: 155, sub: 56, rate: 8 });
            ironRing(t + 0.03, 720, 0.03, 0.18);
            noise(t + 0.05, { freq: 1200, end: 850, type: 'bandpass', Q: 9, peak: 0.045, attack: 0.02, decay: 0.15 });
            [0.08, 0.17, 0.27].forEach((at, index) => {
              noise(t + at, { freq: 1800 + index * 260, Q: 7, peak: 0.028 - index * 0.004, dur: 0.025 });
              tone(t + at, { freq: 205 - index * 14, end: 168, type: 'triangle', peak: 0.016, decay: 0.03 });
            });
          },
          'chariot-move-b': (t) => {
            rumble(t, { peak: 0.34, dur: 0.14, freq: 180, sub: 60, rate: 12 });
            rumble(t + 0.16, { peak: 0.3, dur: 0.15, freq: 150, sub: 54, rate: 10 });
            ironRing(t + 0.02, 860, 0.04, 0.14);
            ironRing(t + 0.18, 740, 0.035, 0.16);
            noise(t + 0.06, { freq: 1600, end: 1100, type: 'bandpass', Q: 8, peak: 0.05, attack: 0.02, decay: 0.1 });
            noise(t + 0.24, { freq: 2000, Q: 9, peak: 0.03, dur: 0.03 });
          },
          'chariot-capture-a': (t) => {
            tone(t, { freq: 98, end: 36, peak: 0.5, attack: 0.003, decay: 0.36 });
            crack(t + 0.004, 0.24);
            ironRing(t + 0.02, 760, 0.06, 0.3);
            noise(t + 0.01, { freq: 2600, type: 'highpass', peak: 0.13, attack: 0.001, decay: 0.06 });
            noise(t + 0.14, { freq: 1200, Q: 2, peak: 0.05, dur: 0.06 });
            noise(t + 0.22, { freq: 2100, Q: 4, peak: 0.03, dur: 0.05 });
          },
          'chariot-capture-b': (t) => {
            tone(t, { freq: 118, end: 42, peak: 0.45, attack: 0.002, decay: 0.3 });
            tone(t + 0.09, { freq: 102, end: 38, peak: 0.36, decay: 0.28 });
            crack(t + 0.005, 0.2);
            crack(t + 0.1, 0.16);
            ironRing(t + 0.03, 990, 0.07, 0.24);
            noise(t + 0.02, { freq: 3200, type: 'highpass', peak: 0.13, decay: 0.05 });
          },

          'horse-move-a': (t) => {
            [0, 0.075, 0.145, 0.215].forEach((at, index) => {
              hoof(t + at + rand(-0.004, 0.004), (index === 3 ? 0.15 : 0.18) * (1 - index * 0.04), 1 + index * 0.02);
            });
            jingle(t + 0.03, 1600, 0.018, 2, 0.07);
            noise(t, { freq: 900, end: 500, type: 'bandpass', Q: 0.7, peak: 0.03, attack: 0.04, decay: 0.24 });
          },
          'horse-move-b': (t) => {
            [0, 0.1, 0.19].forEach((at, index) => {
              hoof(t + at + rand(-0.003, 0.003), 0.19 - index * 0.015, 0.94 + index * 0.025);
            });
            tone(t, { freq: 55, end: 42, peak: 0.1, attack: 0.02, decay: 0.26 });
            jingle(t + 0.04, 1500, 0.015, 2, 0.08);
          },
          'horse-capture-a': (t) => {
            whinny(t, { base: 470, span: 0.25, peak: 0.14 });
            stomp(t + 0.15, 0.34, 0.95);
            stomp(t + 0.27, 0.28, 0.9);
            jingle(t + 0.02, 1500, 0.018, 3, 0.05);
          },
          'horse-capture-b': (t) => {
            whinny(t, { base: 540, span: 0.2, peak: 0.13, vibrato: 26 });
            stomp(t + 0.12, 0.32, 0.98);
            noise(t + 0.12, { freq: 2800, type: 'highpass', peak: 0.06, decay: 0.04 });
            stomp(t + 0.22, 0.26, 0.9);
            jingle(t + 0.01, 1600, 0.016, 3, 0.045);
          },

          'cannon-move-a': (t) => {
            tone(t, { freq: 145, end: 78, peak: 0.26, decay: 0.11 });
            noise(t, { freq: 700, type: 'lowpass', Q: 1.2, peak: 0.12, decay: 0.07 });
            ironRing(t + 0.09, 1600, 0.06, 0.1);
            noise(t + 0.13, { freq: 900, end: 500, type: 'bandpass', Q: 3, peak: 0.09, attack: 0.02, decay: 0.13 });
          },
          'cannon-move-b': (t) => {
            tone(t, { freq: 160, end: 85, peak: 0.22, decay: 0.09 });
            noise(t + 0.03, { freq: 1200, end: 750, type: 'bandpass', Q: 4, peak: 0.09, attack: 0.01, decay: 0.1 });
            tone(t + 0.16, { freq: 135, end: 72, peak: 0.25, decay: 0.1 });
            noise(t + 0.16, { freq: 600, type: 'lowpass', Q: 1, peak: 0.1, decay: 0.06 });
            ironRing(t + 0.27, 2100, 0.07, 0.08);
            noise(t + 0.27, { freq: 3000, Q: 18, peak: 0.1, decay: 0.04 });
          },
          'cannon-capture-a': (t) => cannon(t, { peak: 0.58, decay: 0.5, bright: 0.9 }),
          'cannon-capture-b': (t) => cannon(t, { peak: 0.55, decay: 0.4, bright: 1.25 }),

          'elephant-move-a': (t) => {
            stomp(t, 0.42, 0.9);
            sand(t + 0.02, 0.1, 0.28);
            stomp(t + 0.2, 0.32, 0.86);
            sand(t + 0.21, 0.08, 0.22);
            tone(t, { freq: 52, end: 40, peak: 0.1, attack: 0.02, decay: 0.4 });
          },
          'elephant-move-b': (t) => {
            stomp(t, 0.46, 0.92);
            sand(t, 0.12, 0.38);
            tone(t, { freq: 48, end: 38, peak: 0.12, attack: 0.02, decay: 0.4 });
          },
          'elephant-capture-a': (t) => {
            stomp(t, 0.5, 0.95);
            crack(t + 0.01, 0.13);
            sand(t + 0.02, 0.12, 0.3);
            stomp(t + 0.2, 0.4, 0.88);
            sand(t + 0.22, 0.1, 0.25);
            noise(t + 0.34, { freq: 2000, Q: 3, peak: 0.035, dur: 0.05 });
          },
          'elephant-capture-b': (t) => {
            stomp(t, 0.48, 0.98);
            noise(t, { freq: 3200, type: 'highpass', peak: 0.1, decay: 0.05 });
            sand(t + 0.01, 0.13, 0.28);
            stomp(t + 0.18, 0.36, 0.9);
          },

          'advisor-move-a': (t) => {
            cloth(t, 0.08, 0.24);
            jingle(t + 0.03, 1700, 0.018, 3, 0.06);
            noise(t + 0.05, { freq: 1500, Q: 5, peak: 0.018, attack: 0.02, decay: 0.12 });
          },
          'advisor-move-b': (t) => {
            cloth(t, 0.06, 0.3);
            noise(t + 0.08, { freq: 500, Q: 4, peak: 0.03, attack: 0.02, decay: 0.14 });
            jingle(t + 0.05, 1500, 0.014, 4, 0.055);
          },
          'advisor-capture-a': (t) => {
            scrape(t, { start: 1100, end: 4600, dur: 0.2, peak: 0.15, Q: 4, flutter: 38 });
            ironRing(t + 0.21, 2200, 0.05, 0.22);
            ironRing(t + 0.22, 3200, 0.03, 0.16);
            noise(t + 0.02, { freq: 4200, Q: 8, peak: 0.045, attack: 0.02, decay: 0.15 });
          },
          'advisor-capture-b': (t) => {
            scrape(t, { start: 4200, end: 1900, dur: 0.1, peak: 0.13, Q: 4, flutter: 44 });
            scrape(t + 0.09, { start: 1800, end: 4300, dur: 0.12, peak: 0.13, Q: 3.8, flutter: 40 });
            ironRing(t + 0.2, 2500, 0.045, 0.18);
            ironRing(t + 0.21, 3500, 0.025, 0.12);
          },

          'general-move-a': (t) => {
            drum(t, { freq: 92, end: 47, peak: 0.52, decay: 0.4 });
            tone(t + 0.01, { freq: 185, end: 170, peak: 0.05, decay: 0.28 });
          },
          'general-move-b': (t) => {
            drum(t, { freq: 112, end: 56, peak: 0.46, decay: 0.3 });
            noise(t + 0.004, { freq: 2200, Q: 5, peak: 0.035, decay: 0.035 });
          },
          'general-capture-a': (t) => {
            drum(t, { freq: 94, end: 46, peak: 0.46, decay: 0.3 });
            gong(t + 0.07, 190, 1, 1);
          },
          'general-capture-b': (t) => {
            drum(t, { freq: 116, end: 58, peak: 0.42, decay: 0.24 });
            gong(t + 0.04, 222, 0.85, 0.9);
          },

          'pawn-move-a': (t) => {
            footstep(t, 0.12, 1.12);
            jingle(t + 0.02, 1700, 0.014, 3, 0.03);
            cloth(t + 0.01, 0.035, 0.13);
          },
          'pawn-move-b': (t) => {
            footstep(t, 0.11, 1.1);
            footstep(t + 0.09, 0.09, 1.06);
            jingle(t + 0.02, 1600, 0.013, 3, 0.04);
            cloth(t + 0.02, 0.03, 0.17);
          },
          'pawn-capture-a': (t) => {
            scrape(t, { start: 2000, end: 3000, dur: 0.08, peak: 0.12, Q: 4.5, flutter: 50 });
            ironRing(t + 0.02, 2300, 0.04, 0.12);
            ironRing(t + 0.02, 3200, 0.025, 0.09);
            footstep(t + 0.02, 0.14, 1.15);
          },
          'pawn-capture-b': (t) => {
            scrape(t, { start: 1400, end: 3600, dur: 0.11, peak: 0.14, Q: 4.5, flutter: 46 });
            ironRing(t + 0.1, 2400, 0.035, 0.11);
            ironRing(t + 0.11, 3300, 0.022, 0.08);
            footstep(t + 0.04, 0.12, 1.1);
          },
        };

        function notifyPlayChange(key, playing) {
          if (typeof state.onPlayChange !== 'function') return;
          try {
            state.onPlayChange({ key, playing });
          } catch (error) {
            /* UI callbacks must not interrupt move completion or audio cleanup. */
          }
        }

        function disposeVoice(voice) {
          if (!voice) return;
          if (voice.bus) {
            try { voice.bus.disconnect(); } catch (error) { /* Already disconnected. */ }
          }
          if (voice.send) {
            try { voice.send.disconnect(); } catch (error) { /* Already disconnected. */ }
          }
        }

        function finishVoice(voice) {
          if (state.voice !== voice) return;
          state.voice = null;
          disposeVoice(voice);
          notifyPlayChange(voice.key, false);
        }

        function stopVoice(notify) {
          const voice = state.voice;
          if (!voice) return;
          state.voice = null;
          clearTimeout(voice.timer);
          if (state.ctx && voice.bus) {
            const now = state.ctx.currentTime;
            try {
              voice.bus.gain.cancelScheduledValues(now);
              voice.bus.gain.setValueAtTime(Math.max(voice.bus.gain.value, 0.0001), now);
              voice.bus.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
            } catch (error) { /* The voice may already be disconnected. */ }
            voice.sources.forEach((source) => {
              try { source.stop(now + 0.05); } catch (error) { /* Already stopped. */ }
            });
            setTimeout(() => disposeVoice(voice), 140);
          } else {
            disposeVoice(voice);
          }
          if (notify) notifyPlayChange(voice.key, false);
        }

        function normalizeEntry(input) {
          if (typeof input === 'string') {
            if (!Object.prototype.hasOwnProperty.call(SOUND_DURATIONS, input)) return null;
            return {
              key: input,
              duration: SOUND_DURATIONS[input],
              kind: input.indexOf('-capture-') >= 0 ? '吃子' : '走子',
              label: input.slice(-1).toUpperCase(),
            };
          }
          if (!input || typeof input !== 'object') return null;
          if (!Object.prototype.hasOwnProperty.call(builders, input.key)) return null;
          const duration = Number(input.duration);
          return {
            ...input,
            duration: Number.isFinite(duration) && duration > 0 ? duration : SOUND_DURATIONS[input.key],
          };
        }

        function scheduleVoice(voice, delay) {
          clearTimeout(voice.timer);
          if (state.loop) {
            voice.timer = setTimeout(() => {
              if (state.voice === voice) start(voice.entry);
            }, Math.max(0, delay) * 1000);
          } else {
            voice.timer = setTimeout(() => finishVoice(voice), Math.max(0, delay) * 1000);
          }
        }

        function start(entry) {
          const resolved = normalizeEntry(entry);
          if (!resolved) return false;
          stopVoice(true);
          const silent = state.muted;
          let ctx = null;
          if (!silent) {
            unlock();
            ctx = state.ctx;
          }
          const startAt = ctx ? ctx.currentTime + 0.02 : 0;
          const voice = {
            key: resolved.key,
            entry: resolved,
            bus: null,
            send: null,
            start: startAt,
            startedAt: Date.now(),
            duration: resolved.duration,
            sources: [],
            timer: 0,
            silent,
          };
          if (ctx) {
            const bus = ctx.createGain();
            bus.gain.value = 1;
            bus.connect(state.dry);
            const send = ctx.createGain();
            send.gain.value = resolved.key.indexOf('general-') === 0
              ? 0.65
              : (resolved.kind === '吃子' ? 0.5 : 0.34);
            bus.connect(send);
            send.connect(state.reverb);
            voice.bus = bus;
            voice.send = send;
          }
          state.voice = voice;
          try {
            if (ctx) {
              builders[resolved.key](startAt);
              boardWood(startAt);
            }
          } catch (error) {
            if (state.voice === voice) {
              stopVoice(false);
              notifyPlayChange(resolved.key, false);
            }
            throw error;
          }
          scheduleVoice(voice, resolved.duration + (state.loop ? 0.12 : 0.03));
          notifyPlayChange(resolved.key, true);
          return true;
        }

        function play(keyOrEntry) {
          const entry = normalizeEntry(keyOrEntry);
          if (!entry) return false;
          if (state.voice && state.voice.key === entry.key) {
            stopVoice(true);
            return false;
          }
          return start(entry);
        }

        function playMove(pieceType, captured) {
          const type = normalizePieceType(pieceType);
          return start(keyForMove(type, captured));
        }

        function stop() {
          stopVoice(true);
        }

        function setLoop(value) {
          state.loop = Boolean(value);
          const voice = state.voice;
          if (!voice) return;
          let remaining;
          if (voice.silent || !state.ctx) {
            const elapsed = (Date.now() - voice.startedAt) / 1000;
            remaining = Math.max(0, voice.duration - elapsed);
          } else {
            remaining = Math.max(0, voice.start + voice.duration - state.ctx.currentTime);
          }
          scheduleVoice(voice, remaining + (state.loop ? 0.12 : 0.03));
        }

        return {
          unlock,
          unlocked,
          play,
          playMove,
          stop,
          setLoop,
          setVolume,
          getVolume,
          setMuted,
          isMuted,
          setVariant,
          getVariant,
          keyForMove,
          reloadPreferences,
          get onPlayChange() { return state.onPlayChange; },
          set onPlayChange(handler) { state.onPlayChange = handler; },
        };
      })();

    return Sound;
  }

  return {
    create,
    PIECE_TYPES,
    PREFERENCES_KEY,
    DEFAULT_VOLUME,
    SOUND_KEYS,
    SOUND_DURATIONS,
    soundKeyForPiece,
  };
});
