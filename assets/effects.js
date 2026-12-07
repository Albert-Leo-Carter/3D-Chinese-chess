(() => {
  'use strict';

  const gold = [1, 0.77, 0.37];
  const bright = [1, 0.93, 0.70];
  const ember = [1, 0.49, 0.18];
  const dust = [0.89, 0.70, 0.46];
  const jade = [0.41, 0.93, 0.71];
  const cinnabar = [1, 0.44, 0.26];
  const node = typeof module !== 'undefined' && module.exports;
  const rushEffects = node ? require('./rush-effects.js') : window.XiangqiRushEffects;
  const strikeEffects = node ? require('./strike-effects.js') : window.XiangqiStrikeEffects;
  const captureTiming = {
    horse: { match: 990, demo: 1510, impact: 0.73, hold: 64, shake: 0.69, sound: 'stamp' },
    chariot: { match: 880, demo: 1420, impact: 0.72, hold: 57, shake: 0.63, sound: 'impact' },
    elephant: { match: 1000, demo: 1570, impact: 0.70, hold: 74, shake: 0.84, sound: 'crush' },
    pawn: { match: 700, demo: 1230, impact: 0.66, hold: 53, shake: 0.36, sound: 'slash' },
    advisor: { match: 670, demo: 1200, impact: 0.67, hold: 49, shake: 0.34, sound: 'guard' },
    general: { match: 870, demo: 1440, impact: 0.69, hold: 63, shake: 0.59, sound: 'seal' },
  };
  const clamp = value => Math.max(0, Math.min(1, value));
  const mix = (start, end, time) => start + (end - start) * time;
  const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
  const phase = (time, start, end) => clamp((time - start) / (end - start));
  const angleTo = (current, target) => current + Math.atan2(Math.sin(target - current), Math.cos(target - current));
  const cannonTiming = { match: 1120, demo: 1520, release: 0.245, impact: 0.64, hold: 60 };
  const ballRadius = 0.10;
  const bronze = [0.88, 0.56, 0.28];

  function createAnimation({ piece, from, to, screen = null, victim = null, currentYaw = 0, reducedMotion = false, muzzle = null, demonstration = false }, startTime = performance.now()) {
    const dx = to.x - from.x, dz = to.z - from.z;
    const length = Math.max(0.001, Math.hypot(dx, dz));
    const type = piece.type;
    const heading = angleTo(currentYaw, Math.atan2(dx, dz));
    const cinematicCannon = type === 'cannon' && victim && !reducedMotion;
    let duration = Math.min(375, 195 + length * 22 + (type === 'horse' ? 53 : 0));
    if (reducedMotion) duration = 165;
    else if (cinematicCannon) duration = demonstration ? cannonTiming.demo : cannonTiming.match;
    else if (victim) duration = demonstration ? captureTiming[type].demo : captureTiming[type].match;
    const animation = { piece, type, from, to, screen, victim, currentYaw, reducedMotion, muzzle, startTime, length, dx, dz, heading, duration, demonstration };
    if (cinematicCannon) animation.shot = cannonArc(animation);
    return animation;
  }

  function pose(animation, travel, yaw = animation.heading, y = 0, pitch = 0, opacity = 1) {
    const { from, to } = animation;
    return { x: mix(from.x, to.x, travel), z: mix(from.z, to.z, travel), y, yaw, pitch, opacity };
  }

  function horsePose(animation, travel, y, pitch, yaw) {
    const { from, to, dx, dz } = animation;
    const t = travel, s = 1 - t;
    const longX = Math.abs(dx) > Math.abs(dz);
    const knee = { x: longX ? to.x : from.x, z: longX ? from.z : to.z };
    const pivot = { x: mix(from.x, knee.x, 0.55), z: mix(from.z, knee.z, 0.55) };
    const coordinate = name => s ** 3 * from[name] + 3 * s * s * t * pivot[name] + 3 * s * t * t * knee[name] + t ** 3 * to[name];
    return { x: coordinate('x'), z: coordinate('z'), y, pitch, yaw, opacity: 1 };
  }

  function sprite(kind, x, y, z, radius, opacity, color, options) {
    return { kind, x, y, z, radius, opacity: clamp(opacity), color, ...options };
  }

  function cannonArc(animation) {
    const { from, to, length, dx, dz, heading, screen } = animation;
    const muzzle = animation.muzzle || { x: 0, y: 0.55, z: 0.32 };
    const directionX = dx / length, directionZ = dz / length;
    const start = {
      x: from.x + muzzle.x * Math.cos(heading) + muzzle.z * Math.sin(heading) + directionX * 0.03,
      y: muzzle.y,
      z: from.z - muzzle.x * Math.sin(heading) + muzzle.z * Math.cos(heading) + directionZ * 0.03,
    };
    const target = { ...to, y: 0.56 };
    const deltaX = target.x - start.x, deltaZ = target.z - start.z;
    const travel = Math.hypot(deltaX, deltaZ);
    const keepInside = value => Math.min(0.995, Math.max(0.005, value));
    const alongScreen = screen
      ? keepInside(((screen.x - start.x) * deltaX + (screen.z - start.z) * deltaZ) / (travel * travel))
      : 0.5;
    const crownWidth = screen ? 0.28 / travel : 0;
    const edges = [keepInside(alongScreen - crownWidth), keepInside(alongScreen + crownWidth)];
    const clearance = 1.58 + ballRadius + 0.015;
    const baseline = progress => mix(start.y, target.y, progress);
    const arc = Math.max(0.82, ...edges.map(progress =>
      (clearance - baseline(progress)) / (4 * progress * (1 - progress))));
    const centerY = Math.max(start.y, target.y) + arc;

    // Close screens use two tangent parabolas so the shot can crest early or late without an exaggerated peak.
    const crestShape = progress => progress <= alongScreen
      ? { slope: (1 - progress / alongScreen) ** 2, height: start.y }
      : { slope: ((progress - alongScreen) / (1 - alongScreen)) ** 2, height: target.y };
    const peak = Math.max(clearance, ...edges.map(progress => {
      const { slope, height } = crestShape(progress);
      return (clearance - slope * height) / (1 - slope);
    }));
    return { start, target, baseline, arc, curved: centerY > 2.50, crestShape, peak };
  }

  function ballPoint(shot, progress) {
    let y = shot.baseline(progress) + 4 * shot.arc * progress * (1 - progress);
    if (shot.curved) {
      const { slope, height } = shot.crestShape(progress);
      y = mix(shot.peak, height, slope);
    }
    return { x: mix(shot.start.x, shot.target.x, progress), y, z: mix(shot.start.z, shot.target.z, progress) };
  }

  function solid(kind, point, size, opacity, color, options) {
    return { kind, ...point, size, opacity: clamp(opacity), color, ...options };
  }

  function cannonFlight(volumes, shot, progress) {
    const point = ballPoint(shot, progress);
    for (let index = 0; index < 7; index += 1) {
      const newer = Math.max(0, progress - index * 0.027);
      const older = Math.max(0, newer - 0.027);
      if (newer === older) continue;
      const from = ballPoint(shot, older), to = ballPoint(shot, newer);
      const width = 0.048 - index * 0.0056;
      volumes.push(solid('segment', to, width, 0.91 - index * 0.105, index > 2 ? ember : gold, { from, to }));
    }
    volumes.push(solid('ball', point, ballRadius, 1, bronze, {
      rotation: [progress * 9, progress * 3, progress * 5], stretch: [0.96, 1, 0.96],
    }));
    return point;
  }

  function cannonDebris(volumes, animation, progress) {
    const { shot, heading, victim } = animation;
    const baseColor = victim.side === 'red' ? [0.59, 0.29, 0.18] : [0.31, 0.43, 0.37];
    const fade = 1 - smooth(phase(progress, 0.49, 1));
    for (let index = 0; index < 14; index += 1) {
      const seed = (Math.sin(index * 19.23 + 2.3) + 1) * 0.5;
      const angle = heading + index * 2.39996 + 0.37;
      const radius = mix(0.064, 0.154, seed);
      const startHeight = shot.target.y + (seed - 0.48) * 0.48;
      const arc = startHeight + (0.88 + seed * 0.45) * progress - (2.13 + seed * 0.76) * progress * progress;
      const distance = 0.04 + (0.65 + seed * 1.24) * progress * (1 - progress * 0.39);
      const location = {
        x: shot.target.x + Math.sin(angle) * distance,
        y: Math.max(radius * 0.54, arc),
        z: shot.target.z + Math.cos(angle) * distance,
      };
      const turn = 0.25 + Math.min(progress, 0.80 + seed * 0.1) * 7.5;
      volumes.push(solid('fragment', location, radius, fade, index % 4 === 1 ? baseColor : bronze, {
        rotation: [turn * (seed + 0.5), angle - turn, turn * (1.7 - seed)],
        stretch: [0.76 + seed * 0.53, 0.65 + seed * 0.25, 0.70 + (1 - seed) * 0.59],
      }));
    }
  }

  function sampleCannon(animation, time) {
    const { from, to, dx, dz, length, screen, heading, currentYaw, demonstration, shot } = animation;
    const { release, impact, hold } = cannonTiming;
    const holdEnd = impact + hold / animation.duration;
    const launch = phase(time, release, 0.48);
    const recoil = launch < 1 ? 0.26 * Math.sin(Math.PI * launch) * Math.exp(-launch * 1.25) : 0;
    const load = Math.sin(Math.PI * phase(time, 0.035, release));
    const movement = smooth(phase(time, holdEnd, 0.96));
    const aimed = mix(currentYaw, heading, smooth(phase(time, 0.02, 0.20)));
    const yaw = time < 0.84 ? aimed : mix(heading, angleTo(heading, currentYaw), smooth(phase(time, 0.84, 1)));
    const actor = time < 1
      ? pose(animation, movement, yaw, Math.sin(Math.PI * movement) * 0.07, -0.044 * load - recoil * 0.56)
      : pose(animation, 1, currentYaw);
    actor.x -= dx / length * recoil;
    actor.z -= dz / length * recoil;
    if (movement > 0 && movement < 1 && screen) {
      actor.opacity = smooth(phase(Math.hypot(actor.x - screen.x, actor.z - screen.z), 0.61, 0.99));
    }

    const cues = [];
    const volumes = [];
    let sound = null;
    let light = null;
    if (time > 0.06 && time < release) {
      const charge = smooth(phase(time, 0.06, release));
      light = { ...shot.start, color: ember, intensity: charge * 0.58, range: 0.91 };
    }
    if (time >= release && time <= holdEnd) {
      const progress = phase(time, release, impact);
      const flying = cannonFlight(volumes, shot, progress);
      light = { ...flying, color: gold, intensity: 1.4, range: 1.06 };
      if (time < impact) sound = 'cannon';
    }
    if (time >= release && time < 0.52) {
      const age = phase(time, release, 0.52);
      if (age < 0.32) {
        const flash = 1 - phase(age, 0, 0.32);
        cues.push(sprite('flare', shot.start.x, shot.start.y, shot.start.z, 0.18 + 0.22 * (1 - flash), flash * 0.62, bright));
        light = { ...shot.start, color: ember, intensity: 2.2 + flash * 2.1, range: 1.33 };
      }
      for (let index = 0; index < 3; index += 1) {
        const height = age * (0.22 + index * 0.11);
        const offset = age * (0.01 + index * 0.13);
        const plume = { x: shot.start.x + offset, y: shot.start.y + height, z: shot.start.z - offset * 0.42 };
        volumes.push(solid('smoke', plume, 0.085 + age * 0.14, (1 - age) * 0.29, dust, { stretch: [0.82, 1.32, 0.93] }));
      }
    }

    if (time >= impact && time < 1) {
      const wave = phase(time, impact, 1);
      const pulse = (1 - wave) ** 1.33;
      const bloom = 1 - smooth(phase(wave, 0, 0.34));
      volumes.push(solid('shock', { ...to, y: 0.046 }, mix(0.31, 1.40, smooth(wave)), pulse * 0.94, ember,
        { rotation: [0, heading + wave * 3.6, 0], stretch: [1, 0.86, 1] }));
      volumes.push(solid('shock', { ...to, y: 0.071 }, mix(0.23, 1.07, smooth(wave)), pulse * 0.83, gold,
        { rotation: [0, -heading - wave * 2.8, 0], stretch: [0.97, 0.62, 1.03] }));
      if (bloom > 0) cues.push(sprite('flare', to.x, shot.target.y, to.z, 0.34 + wave * 0.38, bloom * 0.62, bright));
      if (time > holdEnd) cannonDebris(volumes, animation, phase(time, holdEnd, 1));
      light = { ...shot.target, color: [1, 0.70, 0.33], intensity: 4.6 * pulse, range: 2.22 + wave * 0.20 };
      sound = 'cannonImpact';
    }

    const collapse = smooth(phase(time, holdEnd, holdEnd + 0.104));
    const amount = demonstration ? smooth(phase(time, 0, 0.23)) * (1 - smooth(phase(time, 0.77, 1))) : 0;
    const shake = time >= impact ? (demonstration ? 0.54 : 0.20) * (1 - smooth(phase(time, impact, 0.83))) : 0;
    const cinema = amount || shake ? { from, to, amount, shake, progress: time } : null;
    return {
      done: time >= 1, actor, victim: { opacity: 1 - collapse, y: -0.10 * collapse, scale: 1 - 0.28 * collapse },
      cues, ghosts: captureGhosts(animation, actor, time), sound, volumes, light, cinema,
    };
  }

  function horseTravel(time, capture) {
    if (!capture) return smooth(time);
    if (time < 0.43) return 0.48 * smooth(phase(time, 0.12, 0.43));
    if (time < 0.49) return 0.48;
    return 0.48 + 0.52 * smooth(phase(time, 0.49, 0.75));
  }

  function chariotPose(animation, time, yaw) {
    const travel = phase(time, 0.08, 0.77) ** 1.78;
    return pose(animation, travel, yaw, 0, 0.06 * Math.sin(Math.PI * travel));
  }

  function captureStep(animation, time, yaw) {
    const { type } = animation;
    if (type === 'elephant') {
      const travel = smooth(phase(time, 0.13, 0.73));
      return pose(animation, travel, yaw, Math.sin(Math.PI * travel) ** 0.72 * 0.43, 0.24 * Math.sin(Math.PI * travel));
    }
    const travel = type === 'pawn' ? phase(time, 0.12, 0.71) ** 1.58 : smooth(phase(time, 0.095, 0.76));
    const lift = Math.sin(Math.PI * travel);
    if (type === 'pawn') return pose(animation, travel, yaw, lift * 0.066, lift * 0.22);
    if (type === 'advisor') return pose(animation, travel, yaw, lift * 0.16, lift * 0.12);
    return pose(animation, travel, yaw, lift * 0.11, lift * 0.10);
  }

  const ghostWindows = {
    cannon: [0.048, 0.219], horse: [0.11, 0.59], chariot: [0.14, 0.73], elephant: [0.07, 0.61],
    pawn: [0.11, 0.60], advisor: [0.12, 0.60], general: [0.07, 0.65],
  };

  function captureGhosts(animation, actor, time) {
    const { piece, type, heading, length, dx, dz } = animation;
    const [start, end] = ghostWindows[type];
    const progress = phase(time, start, end);
    if (progress <= 0 || progress >= 1) return [];
    const power = smooth(phase(progress, 0, 0.20)) * (1 - smooth(phase(progress, 0.39, 1)));
    const color = type === 'general' ? (piece.side === 'red' ? cinnabar : jade) : type === 'cannon' ? bronze : gold;
    const trailing = type === 'horse' || type === 'chariot' || type === 'pawn';
    const distance = trailing ? mix(0.10, 0.53, progress) : mix(0.035, 0.13, progress);
    const ghost = {
      side: piece.side, type, x: actor.x - dx / length * distance, z: actor.z - dz / length * distance,
      y: actor.y + (type === 'general' ? 0.24 : 0.14) + progress * 0.15,
      yaw: mix(actor.yaw, heading, 0.24), pitch: actor.pitch,
      scale: mix(1.20, 1.30, smooth(phase(progress, 0, 0.75))), opacity: power * 0.68, color,
    };
    if ((type === 'horse' || type === 'chariot') && progress > 0.26) {
      const echo = { ...ghost, x: ghost.x - dx / length * 0.23, z: ghost.z - dz / length * 0.23,
        y: ghost.y + 0.06, scale: 1.20, opacity: ghost.opacity * 0.36 };
      return [echo, ghost];
    }
    return [ghost];
  }

  function moveHeading(animation, time) {
    const { currentYaw, heading } = animation;
    return time < 0.82 ? mix(currentYaw, heading, smooth(phase(time, 0, 0.29)))
      : mix(heading, angleTo(heading, currentYaw), smooth(phase(time, 0.82, 1)));
  }

  function jumpingHorse(animation, time, capture) {
    const travel = horseTravel(time, capture);
    const lift = Math.sin(Math.PI * travel) * (capture ? 0.89 : 0.29);
    const posture = time < 0.18 ? -0.17 * Math.sin(Math.PI * time / 0.18)
      : 0.34 * Math.sin(Math.PI * phase(time, 0.44, 0.87));
    return horsePose(animation, travel, lift, posture, moveHeading(animation, time));
  }

  function sampleCapture(animation, time) {
    const { type, demonstration, duration, from, to, currentYaw } = animation;
    const { impact, hold, shake: strength, sound: strikeSound } = captureTiming[type];
    const freezeEnd = impact + hold / duration;
    const motion = time < impact ? time : mix(impact, 1, phase(time, freezeEnd, 1));
    const heading = moveHeading(animation, motion);
    let actor;
    if (time >= 1) actor = pose(animation, 1, currentYaw);
    else if (type === 'horse') actor = jumpingHorse(animation, motion, true);
    else if (type === 'chariot') actor = chariotPose(animation, motion, heading);
    else actor = captureStep(animation, motion, heading);

    const strike = phase(time, impact, 1);
    const artists = type === 'horse' || type === 'chariot' || type === 'elephant' ? rushEffects : strikeEffects;
    const visuals = time < 1 ? artists.sample(animation, { time, motion, impact, strike, actor }) : {};
    const amount = demonstration ? smooth(phase(time, 0, 0.27)) * (1 - smooth(phase(time, 0.87, 1))) : 0;
    const shake = time >= impact ? strength * (demonstration ? 1 : 0.34) * (1 - smooth(phase(time, impact, impact + 0.17))) : 0;
    const collapse = smooth(phase(time, freezeEnd, freezeEnd + 0.13));
    return {
      done: time >= 1,
      actor,
      victim: { opacity: 1 - collapse, y: -0.13 * collapse, scale: 1 - 0.30 * collapse },
      cues: visuals.cues ?? [],
      volumes: visuals.volumes ?? [],
      light: visuals.light ?? null,
      ghosts: captureGhosts(animation, actor, time),
      cinema: amount || shake ? { from, to, amount, shake, progress: time, type } : null,
      sound: time >= impact ? strikeSound : time >= 0.20 ? 'move' : null,
    };
  }

  function sample(animation, now) {
    const { type, victim, reducedMotion, currentYaw, to } = animation;
    const time = clamp((now - animation.startTime) / animation.duration);
    if (animation.shot) return sampleCannon(animation, time);
    if (victim && !reducedMotion) return sampleCapture(animation, time);
    const done = time >= 1;
    const phaseOut = phase(time, 0.48, 1);
    let actor;
    if (reducedMotion || done) actor = pose(animation, time < 0.56 ? 0 : 1, currentYaw);
    else if (type === 'horse') actor = jumpingHorse(animation, time, false);
    else actor = pose(animation, smooth(time), moveHeading(animation, time));
    const hit = victim && time >= 0.48;
    return {
      done, actor,
      victim: victim ? { opacity: 1 - smooth(phaseOut * 1.45), y: -0.12 * phaseOut, scale: 1 - 0.33 * phaseOut } : null,
      cues: hit && !done ? [sprite('ring', to.x, 0.028, to.z, 0.52, (1 - phaseOut) ** 1.24 * 0.68, gold)] : [],
      ghosts: [],
      sound: hit ? captureTiming[type]?.sound ?? 'impact' : time >= 0.20 ? 'move' : null,
    };
  }

  let audio;

  function tone([from, to, length, volume, wave], start) {
    const note = audio.createOscillator();
    const gain = audio.createGain();
    note.type = wave;
    note.frequency.setValueAtTime(from, start);
    note.frequency.exponentialRampToValueAtTime(to, start + length);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    note.connect(gain).connect(audio.destination);
    note.start(start);
    note.stop(start + length + 0.01);
  }

  function cannonSound(name, start) {
    const launch = name === 'cannon';
    const length = launch ? 0.17 : 0.23;
    tone(launch ? [162, 45, 0.19, 0.13, 'triangle'] : [109, 34, 0.24, 0.14, 'sine'], start);
    tone(launch ? [335, 83, 0.10, 0.064, 'sine'] : [247, 65, 0.14, 0.070, 'triangle'], start + 0.005);

    const samples = Math.ceil(audio.sampleRate * length);
    const buffer = audio.createBuffer(1, samples, audio.sampleRate);
    const wave = buffer.getChannelData(0);
    for (let index = 0; index < samples; index += 1) wave[index] = Math.random() * 2 - 1;
    const noise = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const gain = audio.createGain();
    noise.buffer = buffer;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(launch ? 920 : 1260, start);
    filter.frequency.exponentialRampToValueAtTime(launch ? 220 : 260, start + length);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(launch ? 0.18 : 0.15, start + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    noise.connect(filter).connect(gain).connect(audio.destination);
    noise.start(start);
  }

  function playSound(name) {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!audio) audio = new Audio();
      if (audio.state === 'suspended') audio.resume().catch(() => {});
      const start = audio.currentTime;
      if (name === 'cannon' || name === 'cannonImpact') {
        cannonSound(name, start);
        return;
      }
      const tones = {
        move: [340, 175, 0.052, 0.041, 'sine'],
        impact: [265, 96, 0.115, 0.10, 'triangle'],
        stamp: [166, 47, 0.16, 0.12, 'triangle'],
        crush: [127, 33, 0.23, 0.14, 'triangle'],
        slash: [710, 236, 0.11, 0.055, 'triangle'],
        guard: [523, 347, 0.13, 0.055, 'sine'],
        seal: [207, 93, 0.18, 0.098, 'sine'],
      };
      tone(tones[name] || tones.move, start);
    } catch {
      // Optional sound does not affect the move.
    }
  }

  const effects = { createAnimation, sample, playSound };
  if (typeof window !== 'undefined') window.XiangqiEffects = effects;
  if (typeof module !== 'undefined' && module.exports) module.exports = effects;
})();
