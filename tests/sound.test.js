const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const soundApi = require('../assets/sound-engine.js');
const { syncSoundLab } = require('../tools/sync-sound-lab.js');

const ROOT = path.resolve(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'sound-lab.html');
const ENGINE_PATH = path.join(ROOT, 'assets', 'sound-engine.js');
const KEY = 'xiangqi-sound-preferences-v1';
const TYPES = ['chariot', 'horse', 'cannon', 'elephant', 'advisor', 'general', 'pawn'];

class MemoryStorage {
  constructor(initial = {}) {
    this.values = new Map(Object.entries(initial));
    this.getItemCalls = 0;
    this.setItemCalls = [];
  }

  getItem(key) {
    this.getItemCalls += 1;
    if (this.getItemError) throw this.getItemError;
    return this.values.has(key) ? this.values.get(key) : null;
  }

  setItem(key, value) {
    if (this.setItemError) throw this.setItemError;
    this.setItemCalls.push([key, value]);
    this.values.set(key, String(value));
  }
}

function audioParam(value = 1) {
  return {
    value,
    calls: [],
    setValueAtTime(next, at) { this.calls.push(['setValueAtTime', next, at]); this.value = next; },
    exponentialRampToValueAtTime(next, at) { this.calls.push(['exponentialRampToValueAtTime', next, at]); this.value = next; },
    linearRampToValueAtTime(next, at) { this.calls.push(['linearRampToValueAtTime', next, at]); this.value = next; },
    setTargetAtTime(next, at, constant) { this.calls.push(['setTargetAtTime', next, at, constant]); this.value = next; },
    cancelScheduledValues(at) { this.calls.push(['cancelScheduledValues', at]); },
  };
}

function fakeNode() {
  return {
    connect() {},
    disconnect() {},
    start() {},
    stop() {},
  };
}

class FakeAudioContext {
  constructor() {
    this.sampleRate = 8000;
    this.currentTime = 0;
    this.state = 'running';
    this.destination = {};
    this.createdOscillators = 0;
    this.gains = [];
    this.closed = false;
    FakeAudioContext.last = this;
  }

  createGain() {
    const node = { ...fakeNode(), gain: audioParam() };
    this.gains.push(node);
    return node;
  }

  createDynamicsCompressor() {
    return {
      ...fakeNode(),
      threshold: audioParam(-24),
      knee: audioParam(30),
      ratio: audioParam(12),
      attack: audioParam(0.003),
      release: audioParam(0.25),
    };
  }

  createBiquadFilter() {
    return { ...fakeNode(), type: 'lowpass', frequency: audioParam(350), Q: audioParam(1) };
  }

  createConvolver() {
    return { ...fakeNode(), normalize: true, buffer: null };
  }

  createWaveShaper() {
    return { ...fakeNode(), curve: null, oversample: 'none' };
  }

  createOscillator() {
    this.createdOscillators += 1;
    return {
      ...fakeNode(),
      type: 'sine',
      frequency: audioParam(440),
      detune: audioParam(0),
    };
  }

  createBufferSource() {
    return { ...fakeNode(), buffer: null, playbackRate: audioParam(1) };
  }

  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData(channel) { return data[channel]; },
    };
  }

  resume() {
    this.state = 'running';
    return Promise.resolve();
  }

  close() {
    this.closed = true;
    return Promise.resolve();
  }
}

function createSound(options = {}) {
  const storage = options.storage === undefined ? new MemoryStorage() : options.storage;
  const AudioContext = Object.hasOwn(options, 'AudioContext') ? options.AudioContext : FakeAudioContext;
  return soundApi.create({ ...options, storage, AudioContext });
}

test('CommonJS exports and all 28 piece/action/variant keys map correctly', () => {
  assert.equal(typeof soundApi.create, 'function');
  assert.equal(typeof soundApi.soundKeyForPiece, 'function');
  assert.deepEqual(soundApi.PIECE_TYPES, TYPES);
  assert.equal(soundApi.PIECE_TYPES, soundApi.PIECE_TYPES);
  assert.equal(soundApi.SOUND_KEYS.length, 28);
  assert.deepEqual([...soundApi.SOUND_KEYS].sort(), [
    ...TYPES.flatMap(type => ['move', 'capture'].flatMap(action => ['a', 'b'].map(variant => `${type}-${action}-${variant}`))),
  ].sort());

  for (const type of TYPES) {
    for (const captured of [false, true]) {
      for (const variant of ['a', 'b']) {
        const expected = `${type}-${captured ? 'capture' : 'move'}-${variant}`;
        assert.equal(soundApi.soundKeyForPiece(type, captured, variant), expected);
        assert.equal(Object.hasOwn(soundApi.SOUND_DURATIONS, expected), true);
      }
    }
  }
  assert.equal(soundApi.soundKeyForPiece('dragon', false, 'b'), 'pawn-move-b');
  assert.equal(soundApi.soundKeyForPiece(null, true, 'a'), 'pawn-capture-a');
  assert.equal(soundApi.soundKeyForPiece('horse', false, 'B'), 'horse-move-b');
});

test('preferences default, persist, clamp and remain isolated per instance', () => {
  const storage = new MemoryStorage();
  const sound = createSound({ storage });
  assert.equal(storage.getItemCalls, 1);
  assert.equal(sound.getVolume(), 0.8);
  assert.equal(sound.isMuted(), false);
  assert.deepEqual(sound.getVariant('chariot'), 'a');
  for (const type of TYPES) assert.equal(sound.getVariant(type), 'a');
  assert.equal(storage.setItemCalls.length, 0, 'creating an instance must not rewrite defaults');

  sound.setVolume(0.35);
  sound.setMuted(true);
  sound.setVariant('horse', 'b');
  assert.equal(storage.setItemCalls.length, 3);
  const saved = JSON.parse(storage.values.get(KEY));
  assert.equal(saved.volume, 0.35);
  assert.equal(saved.muted, true);
  assert.equal(saved.variants.horse, 'b');
  assert.equal(saved.variants.chariot, 'a');

  const restored = createSound({ storage });
  assert.equal(restored.getVolume(), 0.35);
  assert.equal(restored.isMuted(), true);
  assert.equal(restored.getVariant('horse'), 'b');
  assert.equal(restored.getVariant('general'), 'a');

  sound.setVolume(-3);
  assert.equal(sound.getVolume(), 0);
  sound.setVolume(10);
  assert.equal(sound.getVolume(), 1);
  sound.setVolume(Number.NaN);
  assert.equal(sound.getVolume(), 1);
  sound.setVariant('unknown', 'b');
  assert.equal(sound.getVariant('pawn'), 'b');
  assert.equal(sound.keyForMove('unknown', false), 'pawn-move-b');

  const other = createSound({ storage: new MemoryStorage() });
  assert.equal(other.getVariant('horse'), 'a', 'instances must not share mutable variant state');
});

test('corrupt JSON, invalid fields and throwing storage safely fall back', () => {
  const corrupt = new MemoryStorage({ [KEY]: '{not-json' });
  assert.doesNotThrow(() => createSound({ storage: corrupt }));
  const sound = createSound({ storage: corrupt });
  assert.equal(sound.getVolume(), 0.8);
  assert.equal(sound.isMuted(), false);
  assert.equal(sound.getVariant('horse'), 'a');

  const invalid = new MemoryStorage({
    [KEY]: JSON.stringify({
      volume: 4,
      muted: 'yes',
      variants: { horse: 'b', cannon: 'c', pawn: null },
    }),
  });
  const normalized = createSound({ storage: invalid });
  assert.equal(normalized.getVolume(), 1);
  assert.equal(normalized.isMuted(), false);
  assert.equal(normalized.getVariant('horse'), 'b');
  assert.equal(normalized.getVariant('cannon'), 'a');
  assert.equal(normalized.getVariant('pawn'), 'a');

  const invalidVolume = createSound({
    storage: new MemoryStorage({ [KEY]: JSON.stringify({ volume: 'nope', variants: [] }) }),
  });
  assert.equal(invalidVolume.getVolume(), 0.8);

  const unavailable = new MemoryStorage();
  unavailable.getItemError = new Error('denied');
  unavailable.setItemError = new Error('quota');
  assert.doesNotThrow(() => {
    const blocked = createSound({ storage: unavailable });
    blocked.setVolume(0.2);
    blocked.setMuted(true);
    blocked.setVariant('horse', 'b');
    assert.doesNotThrow(() => blocked.reloadPreferences());
    assert.equal(blocked.getVolume(), 0.8);
    assert.equal(blocked.isMuted(), false);
  });

  const throwingWindow = {
    get localStorage() { throw new Error('blocked'); },
    AudioContext: FakeAudioContext,
  };
  assert.doesNotThrow(() => soundApi.create({ window: throwingWindow }));
});

test('reloadPreferences rereads the same key, clamps values and updates an unlocked master', () => {
  const storage = new MemoryStorage();
  const sound = createSound({ storage });
  sound.unlock();
  const masterGain = FakeAudioContext.last.gains[0].gain;

  storage.values.set(KEY, JSON.stringify({ volume: 0.2, muted: true, variants: { horse: 'b' } }));
  const snapshot = sound.reloadPreferences();
  assert.equal(snapshot.volume, 0.2);
  assert.equal(snapshot.muted, true);
  assert.equal(sound.getVolume(), 0.2);
  assert.equal(sound.isMuted(), true);
  assert.equal(sound.getVariant('horse'), 'b');
  assert.equal(sound.getVariant('pawn'), 'a');
  assert.equal(masterGain.value, 0);

  storage.values.set(KEY, JSON.stringify({ volume: 3, muted: 'yes', variants: { horse: 'c' } }));
  sound.reloadPreferences();
  assert.equal(sound.getVolume(), 1);
  assert.equal(sound.isMuted(), false);
  assert.equal(sound.getVariant('horse'), 'a');

  storage.values.set(KEY, '{broken');
  sound.reloadPreferences();
  assert.equal(sound.getVolume(), 0.8);
  assert.equal(sound.isMuted(), false);
  assert.equal(sound.getVariant('horse'), 'a');

  storage.getItemError = new Error('denied');
  sound.reloadPreferences();
  assert.equal(sound.getVolume(), 0.8);
  assert.equal(sound.isMuted(), false);
  assert.equal(sound.getVariant('horse'), 'a');
});

test('create does not construct AudioContext until unlock; muted playback stays silent', async () => {
  let constructions = 0;
  class CountingContext extends FakeAudioContext {
    constructor() {
      super();
      constructions += 1;
    }
  }
  const sound = createSound({ AudioContext: CountingContext });
  assert.equal(constructions, 0);
  assert.equal(sound.unlocked(), false);
  sound.setVolume(0.4);
  sound.setMuted(true);
  sound.setVariant('horse', 'b');
  assert.equal(constructions, 0);

  const changes = [];
  sound.onPlayChange = event => changes.push(event);
  assert.equal(sound.playMove('horse', false), true);
  assert.equal(constructions, 0);
  assert.equal(sound.unlocked(), false);
  assert.deepEqual(changes, [{ key: 'horse-move-b', playing: true }]);
  sound.stop();
  assert.deepEqual(changes, [
    { key: 'horse-move-b', playing: true },
    { key: 'horse-move-b', playing: false },
  ]);

  sound.setMuted(false);
  sound.unlock();
  assert.equal(constructions, 1);
  assert.equal(sound.unlocked(), true);
  sound.unlock();
  assert.equal(constructions, 1);
  await new Promise(resolve => setImmediate(resolve));
});

test('all 28 registered sounds play through the AudioGraph stub via playMove', () => {
  const sound = createSound();
  const playing = [];
  sound.onPlayChange = ({ key, playing: isPlaying }) => {
    if (isPlaying) playing.push(key);
  };

  for (const type of TYPES) {
    for (const captured of [false, true]) {
      for (const variant of ['a', 'b']) {
        sound.setVariant(type, variant);
        const key = `${type}-${captured ? 'capture' : 'move'}-${variant}`;
        assert.equal(sound.keyForMove(type, captured), key);
        assert.equal(sound.playMove(type, captured), true, key);
        assert.equal(playing.at(-1), key);
      }
    }
  }
  assert.equal(playing.length, 28);
  assert.equal(new Set(playing).size, 28);
  assert.equal(FakeAudioContext.last.createdOscillators > 0, true);
  sound.stop();
});

test('unsupported and failing AudioContext are catchable without unhandled rejections', async () => {
  const unsupported = createSound({ AudioContext: undefined });
  assert.throws(() => unsupported.unlock(), /audio-unsupported/);
  assert.throws(() => unsupported.playMove('pawn', false), /audio-unsupported/);
  assert.equal(unsupported.unlocked(), false);

  class BrokenContext extends FakeAudioContext {
    createOscillator() {
      throw new Error('oscillator-start-failed');
    }
  }
  const broken = createSound({ AudioContext: BrokenContext });
  assert.doesNotThrow(() => broken.unlock());
  assert.throws(() => broken.playMove('chariot', true), /oscillator-start-failed/);
  assert.equal(broken.unlocked(), true);
  assert.doesNotThrow(() => broken.stop());

  class ConstructorFailure extends FakeAudioContext {
    constructor() {
      super();
      throw new Error('constructor-failed');
    }
  }
  const failedCtor = createSound({ AudioContext: ConstructorFailure });
  assert.throws(() => failedCtor.unlock(), /constructor-failed/);
  assert.equal(failedCtor.unlocked(), false);

  class RejectedResume extends FakeAudioContext {
    resume() {
      return Promise.reject(new Error('gesture-required'));
    }
  }
  const rejectedResume = createSound({ AudioContext: RejectedResume });
  assert.doesNotThrow(() => rejectedResume.unlock());
  await new Promise(resolve => setTimeout(resolve, 0));
});

test('browser global build exposes the API without CommonJS and reads inline source', () => {
  const source = fs.readFileSync(ENGINE_PATH, 'utf8');
  const window = {};
  vm.runInNewContext(source, { window, globalThis: window, Math, Date, JSON, Promise, setTimeout, clearTimeout, Float32Array });
  assert.equal(typeof window.XiangqiSound.create, 'function');
  assert.deepEqual(Array.from(window.XiangqiSound.PIECE_TYPES), TYPES);
  const instance = window.XiangqiSound.create({ storage: new MemoryStorage(), AudioContext: undefined });
  assert.equal(instance.getVolume(), 0.8);
  assert.throws(() => instance.unlock(), /audio-unsupported/);
});

test('sound lab keeps all PIECES metadata and its inline engine exactly synchronized', () => {
  assert.equal(syncSoundLab({ check: true }), true);
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const match = html.match(/const PIECES = (\[[\s\S]*?\]);\s*\n\s*const grid/);
  assert.ok(match, 'PIECES array should remain in the page UI script');
  const pieces = vm.runInNewContext(`(${match[1]})`);
  assert.deepEqual(Array.from(pieces, piece => piece.id), TYPES);
  const pageKeys = [];
  for (const piece of pieces) {
    assert.ok(piece.name && piece.subtitle);
    for (const [action, expectedHint] of [['move', '走子'], ['capture', '吃子']]) {
      assert.equal(piece[action].length, 2, `${piece.id} ${action}`);
      piece[action].forEach((item, index) => {
        assert.equal(item.label, index === 0 ? 'A' : 'B');
        assert.equal(item.key, `${piece.id}-${action}-${item.label.toLowerCase()}`);
        assert.equal(typeof item.name, 'string');
        assert.equal(typeof item.desc, 'string');
        assert.equal(typeof item.duration, 'number');
        assert.equal(item.duration, soundApi.SOUND_DURATIONS[item.key]);
        pageKeys.push(item.key);
      });
      assert.ok(expectedHint);
    }
  }
  assert.equal(pageKeys.length, 28);
  assert.deepEqual(new Set(pageKeys), new Set(soundApi.SOUND_KEYS));
  assert.match(html, /Sound\.setVariant\(info\.pieceType, info\.label\.toLowerCase\(\)\)/);
  assert.match(html, /Sound\.reloadPreferences\(\)/);
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc=/i, 'file:// sound lab must not load an external script');
  assert.doesNotMatch(html, /\bfetch\s*\(/);
});
