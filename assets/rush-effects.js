(() => {
  'use strict';

  const gold = [1, 0.74, 0.33];
  const brass = [0.82, 0.48, 0.23];
  const cream = [0.99, 0.88, 0.63];
  const sand = [0.84, 0.69, 0.47];
  const copper = [1, 0.49, 0.18];
  const jade = [0.40, 0.88, 0.61];
  const darkJade = [0.19, 0.45, 0.35];

  const mix = (start, end, value) => start + (end - start) * value;
  const clamp = value => Math.max(0, Math.min(1, value));
  const progressBetween = (value, first, last) => clamp((value - first) / (last - first));
  const ease = value => value * value * (3 - 2 * value);
  const fadeAfter = (value, first, last) => 1 - ease(progressBetween(value, first, last));
  const seed = index => (1 + Math.sin(index * 24.51 + 1.73)) * 0.5;

  function point(origin, heading, forward, lateral, y) {
    const sine = Math.sin(heading), cosine = Math.cos(heading);
    return { x: origin.x + sine * forward + cosine * lateral, y, z: origin.z + cosine * forward - sine * lateral };
  }

  function volume(list, kind, location, size, opacity, color, transform = {}) {
    if (opacity <= 0.013) return;
    list.push({ kind, ...location, size, opacity: clamp(opacity), color, ...transform });
  }

  function segment(list, from, to, size, opacity, color) {
    if (Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z) < 0.01) return;
    const center = { x: (from.x + to.x) * 0.5, y: (from.y + to.y) * 0.5, z: (from.z + to.z) * 0.5 };
    volume(list, 'segment', center, size, opacity, color, { from, to });
  }

  function cue(list, kind, location, radius, opacity, color, transform = {}) {
    if (opacity <= 0.013) return;
    list.push({ kind, ...location, radius, opacity: clamp(opacity), color, ...transform });
  }

  function chipFan(list, origin, heading, strike, options) {
    const { count, fan, palette, width, rise, baseY, large, fadeAt } = options;
    const opacity = fadeAfter(strike, fadeAt, 1);
    for (let index = 0; index < count; index += 1) {
      const scale = seed(index);
      const radial = (index + 0.5) / count - 0.5;
      const angle = heading + fan * radial + (seed(index + 8) - 0.5) * 0.26;
      const size = mix(large[0], large[1], scale);
      const distance = 0.08 + strike * width * (0.47 + 0.72 * scale);
      const airborne = (baseY + 4 * strike * rise * (0.64 + 0.56 * scale)) * (1 - strike);
      const location = point(origin, angle, distance, 0, Math.max(size * 0.40, airborne));
      const spin = strike * (5.0 + scale * 7.5);
      volume(list, 'fragment', location, size, opacity, palette[index % palette.length], {
        rotation: [1.5 + spin * 0.65, angle + spin * 0.94, scale - spin * 0.53],
        stretch: [0.70 + scale * 0.53, 0.57 + seed(index + 2) * 0.46, 0.91 + (1 - scale) * 0.58],
      });
    }
  }

  function horseDust(volumes, cues, animation, frame) {
    const { actor, motion, impact } = frame;
    const presence = ease(progressBetween(motion, 0.14, 0.30)) * fadeAfter(motion, impact - 0.11, impact + 0.005);
    if (presence <= 0.013) return;
    const heading = actor.yaw;
    for (let index = 0; index < 4; index += 1) {
      const lateral = (index % 2 ? 1 : -1) * (0.20 + Math.floor(index / 2) * 0.15);
      const location = point(actor, heading, -0.26 - index * 0.18, lateral, 0.095 + index * 0.025);
      volume(volumes, 'smoke', location, 0.16 + index * 0.042, (0.33 - index * 0.035) * presence, sand,
        { rotation: [0.05, animation.heading, 0], stretch: [1.35, 0.47, 1.52] });
    }
    const wake = point(actor, heading, -0.43, 0, 0.112);
    cue(cues, 'dust', wake, 0.40, 0.42 * presence, cream,
      { yaw: heading, plane: 'ground', stretch: [1.45, 2.4] });
  }

  function horseSweep(volumes, to, heading, strike) {
    const opening = ease(progressBetween(strike, 0, 0.69));
    const opacity = 0.82 * fadeAfter(strike, 0.08, 0.56);
    for (const side of [-1, 1]) {
      const start = point(to, heading, -0.42, side * (0.19 + 0.22 * opening), 0.07);
      const middle = point(to, heading, -0.21 + 0.11 * opening, side * (0.36 + 0.53 * opening), 0.10 + 0.06 * opening);
      const end = point(to, heading, 0.22 + 0.25 * opening, side * (0.49 + 0.74 * opening), 0.065);
      segment(volumes, start, middle, 0.029, opacity, cream);
      segment(volumes, middle, end, 0.021, opacity * 0.73, gold);
    }
  }

  function horse(result, animation, frame) {
    const { volumes, cues } = result;
    const { to, heading } = animation;
    const { time, impact, strike } = frame;
    if (time < impact) {
      horseDust(volumes, cues, animation, frame);
      return;
    }
    const mark = point(to, heading, -0.39 - 0.07 * strike, 0, 0.042);
    cue(cues, 'hoofprint', mark, 0.71, fadeAfter(strike, 0.36, 0.99) * 0.92, cream,
      { yaw: heading, plane: 'ground', stretch: [1, 1.14] });
    horseSweep(volumes, to, heading, strike);
    chipFan(volumes, to, heading - 0.20, strike,
      { count: 10, fan: Math.PI * 1.51, palette: [brass, gold, brass], width: 1.19, rise: 0.62, baseY: 0.17, large: [0.058, 0.117], fadeAt: 0.52 });
    const drift = ease(strike);
    for (const side of [-1, 1]) {
      const puff = point(to, heading, -0.27 + 0.64 * drift, side * (0.24 + 0.61 * drift), 0.095 + drift * 0.17);
      volume(volumes, 'smoke', puff, 0.20 + 0.14 * drift, fadeAfter(strike, 0.18, 0.84) * 0.43, sand,
        { rotation: [0, heading + side * 0.42, 0], stretch: [1.43, 0.46, 1.22] });
    }
    const pulse = fadeAfter(strike, 0, 0.48);
    result.light = { ...point(to, heading, -0.10, 0, 0.48), color: cream, intensity: 3.08 * pulse, range: 2.0 };
  }

  function wheelRails(volumes, animation, frame) {
    const { from, heading, length, dx, dz } = animation;
    const { time, impact, strike, actor } = frame;
    const distance = Math.min(length, Math.max(0, ((actor.x - from.x) * dx + (actor.z - from.z) * dz) / length));
    const fade = ease(progressBetween(distance, 0.08, 0.58)) * (time < impact ? 1 : fadeAfter(strike, 0.12, 0.86));
    if (fade <= 0.013) return;

    const trailing = Math.max(0, distance - 5.7);
    const ridges = [trailing, mix(trailing, distance, 0.46), mix(trailing, distance, 0.79), distance];
    for (const side of [-1, 1]) {
      const lateral = side * 0.285;
      for (let index = 0; index < ridges.length - 1; index += 1) {
        const start = point(from, heading, ridges[index], lateral, 0.040);
        const end = point(from, heading, ridges[index + 1], lateral, 0.043);
        segment(volumes, start, end, 0.023 + index * 0.008, (0.47 + index * 0.19) * fade, index ? gold : brass);
      }
      if (time < impact) {
        const puff = point(from, heading, distance - 0.30, lateral, 0.134);
        volume(volumes, 'smoke', puff, 0.19, fade * 0.31, sand,
          { rotation: [0, heading, 0], stretch: [0.86, 0.57, 1.67] });
      }
    }
  }

  function chariot(result, animation, frame) {
    const { volumes, cues } = result;
    const { to, heading } = animation;
    const { time, impact, strike } = frame;
    wheelRails(volumes, animation, frame);
    if (time < impact) return;

    const surge = ease(strike);
    const flash = fadeAfter(strike, 0.03, 0.39);
    for (const side of [-1, 1]) {
      for (let index = 0; index < 3; index += 1) {
        const inner = 0.17 + index * 0.089;
        const start = point(to, heading, 0.15 + 0.29 * surge, side * inner, 0.11 + index * 0.032);
        const end = point(to, heading, 0.52 + 0.96 * surge + index * 0.14, side * (inner + 0.19 + surge * 0.53), 0.055 + index * 0.038);
        segment(volumes, start, end, 0.029 - index * 0.005, (0.89 - index * 0.15) * flash, index ? copper : cream);
      }
    }
    chipFan(volumes, to, heading, strike,
      { count: 11, fan: Math.PI * 0.68, palette: [brass, copper, gold], width: 1.76, rise: 0.41, baseY: 0.30, large: [0.061, 0.123], fadeAt: 0.52 });
    const hotSpot = point(to, heading, 0.20, 0, 0.45);
    cue(cues, 'flare', hotSpot, 0.28 + 0.11 * surge, flash * 0.46, copper);
    result.light = { ...hotSpot, color: [1, 0.57, 0.27], intensity: 3.43 * fadeAfter(strike, 0, 0.57), range: 2.34 };
  }

  function goldFractures(volumes, to, heading, strike) {
    const spread = 0.57 + 0.78 * ease(progressBetween(strike, 0, 0.64));
    const opacity = 0.81 * fadeAfter(strike, 0.24, 0.96);
    for (let arm = 0; arm < 4; arm += 1) {
      const yaw = heading + 0.36 + arm * Math.PI * 0.5 + (seed(arm) - 0.5) * 0.39;
      const bend = arm % 2 ? -1 : 1;
      const y = 0.054 + arm * 0.002;
      const first = point(to, yaw, 0.30, 0, y);
      const elbow = point(to, yaw, 0.30 + spread * 0.32, bend * 0.12, y);
      const fork = point(to, yaw, 0.30 + spread * 0.62, bend * 0.015, y);
      const tip = point(to, yaw, 0.30 + spread * 0.82, -bend * 0.16, y);
      segment(volumes, first, elbow, 0.023, opacity, gold);
      segment(volumes, elbow, fork, 0.017, opacity * 0.83, gold);
      segment(volumes, fork, tip, 0.012, opacity * 0.61, brass);
    }
  }

  function elephant(result, animation, frame) {
    const { volumes, cues } = result;
    const { to, heading } = animation;
    const { time, motion, impact, strike, actor } = frame;
    if (time < impact) {
      const rush = ease(progressBetween(motion, impact - 0.27, impact - 0.07));
      const landing = point(actor, heading, 0.03, 0, 0.055);
      cue(cues, 'dust', landing, 0.31 + 0.26 * rush, rush * 0.32, sand,
        { yaw: heading, plane: 'ground', stretch: [1.44, 1] });
      return;
    }

    const spread = ease(strike);
    const fastWave = fadeAfter(strike, 0, 0.84);
    const slowWave = fadeAfter(strike, 0.21, 0.98);
    volume(volumes, 'shock', { ...to, y: 0.048 }, mix(0.43, 1.58, spread), fastWave * 0.96, gold,
      { rotation: [0, heading + strike * 2.70, 0], stretch: [1, 1.14, 1] });
    volume(volumes, 'shock', { ...to, y: 0.083 }, mix(0.29, 1.19, ease(progressBetween(strike, 0.09, 1))), slowWave * 0.91, jade,
      { rotation: [0, -heading - strike * 2.01, 0], stretch: [1.02, 0.72, 0.97] });
    goldFractures(volumes, to, heading, strike);
    cue(cues, 'cracks', { ...to, y: 0.039 }, mix(0.81, 1.38, spread), slowWave * 0.61, gold,
      { yaw: heading, plane: 'ground' });
    chipFan(volumes, to, heading, strike,
      { count: 10, fan: Math.PI * 2, palette: [jade, darkJade, jade, brass], width: 1.24, rise: 0.55, baseY: 0.11, large: [0.091, 0.182], fadeAt: 0.63 });
    for (let index = 0; index < 3; index += 1) {
      const angle = heading + index * 2.10 + 0.22;
      const puff = point(to, angle, 0.29 + 0.82 * spread, 0, 0.12 + 0.14 * spread);
      volume(volumes, 'smoke', puff, 0.19 + 0.17 * spread, slowWave * 0.32, sand,
        { rotation: [0, angle, 0], stretch: [1.17, 0.49, 1.21] });
    }
    const contact = point(to, heading, 0, 0, 0.53);
    result.light = { ...contact, color: [0.92, 0.86, 0.48], intensity: 4.32 * fadeAfter(strike, 0, 0.58), range: 2.56 };
  }

  const pictures = { horse, chariot, elephant };

  function sample(animation, frame) {
    const result = { volumes: [], cues: [], light: null };
    const effect = pictures[animation.type];
    if (effect && frame.time > 0 && frame.time < 1) effect(result, animation, frame);
    return result;
  }

  const rushEffects = { sample };
  if (typeof window !== 'undefined') window.XiangqiRushEffects = rushEffects;
  if (typeof module !== 'undefined' && module.exports) module.exports = rushEffects;
})();
