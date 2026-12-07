(() => {
  'use strict';

  const gold = [1, 0.66, 0.26];
  const bright = [1, 0.92, 0.64];
  const steel = [0.42, 0.84, 0.76];
  const cinnabar = [0.90, 0.25, 0.14];
  const jade = [0.15, 0.59, 0.45];
  const clamp = value => Math.max(0, Math.min(1, value));
  const mix = (start, end, progress) => start + (end - start) * progress;
  const phase = (time, start, end) => clamp((time - start) / (end - start));
  const smooth = time => time * time * (3 - 2 * time);
  const fade = (progress, start) => 1 - smooth(phase(progress, start, 1));

  function volume(kind, at, size, opacity, color, options = {}) {
    return { kind, x: at.x, y: at.y, z: at.z, size, opacity: clamp(opacity), color, ...options };
  }

  function cue(kind, at, radius, opacity, color, options = {}) {
    return { kind, x: at.x, y: at.y, z: at.z, radius, opacity: clamp(opacity), color, ...options };
  }

  function point(origin, heading, forward, right, y) {
    const sine = Math.sin(heading), cosine = Math.cos(heading);
    return { x: origin.x + sine * forward + cosine * right, y, z: origin.z + cosine * forward - sine * right };
  }

  function flash(at, color, intensity, range) {
    return { x: at.x, y: at.y, z: at.z, color, intensity, range };
  }

  function spreadFragments(result, origin, heading, progress, colors, count, fan, reach, height) {
    const opacity = fade(progress, 0.28);
    for (let index = 0; index < count; index += 1) {
      const speed = 0.42 + ((index * 47) % 101) / 114;
      const spin = (index + 1) * 0.81 + 5.7 * progress;
      const angle = heading + fan * (index / (count - 1) - 0.5);
      const distance = (0.062 + reach * progress * (1 - 0.20 * progress)) * speed;
      const y = Math.max(0.065, origin.y + height * progress * (1.35 + speed) - 1.36 * progress * progress);
      const at = point(origin, angle, distance, (index % 2 - 0.5) * 0.09, y);
      const size = 0.052 + (index % 4) * 0.015;
      result.volumes.push(volume('fragment', at, size, opacity, colors[index % colors.length], {
        rotation: [spin, angle + spin * 0.74, -spin * 0.62],
        stretch: [1.17, 0.67 + 0.09 * (index % 4), 0.81],
      }));
    }
  }

  function pawnStrike(animation, frame, result) {
    const { to, heading } = animation;
    const { time, impact, strike } = frame;
    const start = impact - 0.23, end = impact + (1 - impact) * 0.47;
    if (time > start && time < end) {
      const swing = smooth(phase(time, start, end));
      const turn = mix(-0.60, 0.57, swing);
      const at = point(to, heading, mix(-0.54, 0.25, swing), mix(-0.35, 0.23, swing),
        0.67 + 0.32 * Math.sin(Math.PI * swing));
      const power = Math.sin(Math.PI * swing) ** 0.72;
      result.volumes.push(volume('blade', at, mix(0.59, 0.82, swing), power, gold, {
        rotation: [0.14 + 0.32 * swing, heading + turn, mix(-0.76, 1.02, swing)],
        stretch: [1.14, 1.02, 1.05],
      }));
      const inner = point(at, heading, -0.035, -0.034, at.y - 0.025);
      result.volumes.push(volume('blade', inner, mix(0.53, 0.72, swing), power * 0.83, bright, {
        rotation: [0.14 + 0.32 * swing, heading + turn - 0.045, mix(-0.83, 0.95, swing)],
        stretch: [1.11, 0.99, 0.75],
      }));
      result.light = flash(at, gold, 0.56 + power * 1.1, 1.15);
    }
    if (time >= impact) {
      const contact = { ...to, y: 0.61 };
      spreadFragments(result, contact, heading, strike, [gold, bright, cinnabar], 11, Math.PI * 1.16, 1.02, 0.49);
      const power = fade(strike, 0.05);
      if (strike < 0.40) {
        result.cues.push(cue('slash', contact, mix(0.48, 0.77, strike), power * 0.41, bright,
          { yaw: heading, roll: -0.38 + strike * 1.35 }));
      }
      result.light = flash(contact, [1, 0.73, 0.40], 3.18 * power, 1.52);
    }
  }

  function advisorStrike(animation, frame, result) {
    const { heading, to } = animation;
    const { time, impact, strike, actor } = frame;
    const start = impact - 0.31, breakAt = 0.31;
    if (time > start && strike < breakAt) {
      const brace = smooth(phase(time, start, impact));
      const dissolve = fade(phase(strike, 0.085, breakAt), 0);
      const at = time < impact
        ? point(actor, heading, mix(0.39, 0.61, brace), 0, 0.61 + (actor.y || 0) * 0.42 + 0.13 * brace)
        : point(to, heading, mix(-0.18, 0.15, strike), 0, 0.75);
      const pitch = mix(-0.27, 0.035, brace) - 0.70 * strike;
      result.volumes.push(volume('shield', at, mix(0.37, 0.60, brace), brace * dissolve, steel, {
        rotation: [pitch, heading, -0.13 * (1 - brace) + 0.52 * strike],
        stretch: [1.02, 1.12, 1.13],
      }));
      const ridge = point(at, heading, -0.032, 0, at.y);
      result.volumes.push(volume('shield', ridge, mix(0.42, 0.65, brace), brace * dissolve * 0.37, bright, {
        rotation: [pitch, heading, -0.13 * (1 - brace) + 0.52 * strike],
        stretch: [1.03, 1.14, 0.60],
      }));
      result.light = flash(at, steel, 1.02 * brace * dissolve, 1.16);
    }
    if (time >= impact) {
      const contact = { ...to, y: 0.66 };
      const power = fade(strike, 0.05);
      spreadFragments(result, contact, heading, strike, [steel, bright, [0.44, 0.69, 0.61]], 10, Math.PI * 1.58, 0.93, 0.49);
      result.cues.push(cue('guard', { ...to, y: 0.032 }, mix(0.42, 0.73, strike), 0.57 * power, steel,
        { plane: 'ground', yaw: heading }));
      result.light = flash(contact, [0.56, 1, 0.88], 2.62 * power, 1.68);
    }
  }

  function generalStrike(animation, frame, result) {
    const { piece, to, currentYaw } = animation;
    const { time, impact, strike } = frame;
    const red = piece.side === 'red';
    const lacquer = red ? cinnabar : jade;
    const energy = red ? [1, 0.54, 0.30] : [0.48, 1, 0.78];
    const gatherStart = impact - 0.35, dropStart = impact - 0.14;
    if (time > gatherStart && strike < 0.63) {
      const gather = smooth(phase(time, gatherStart, dropStart));
      const drop = phase(time, dropStart, impact) ** 2.1;
      const release = smooth(phase(strike, 0.25, 0.63));
      const at = { ...to, y: mix(1.48, 0.063, drop) + 0.37 * release };
      result.volumes.push(volume('stamp', at, mix(0.55, 0.76, gather), gather * (1 - release),
        lacquer, { rotation: [0, currentYaw + mix(-0.35, 0, gather), 0], stretch: [1.02, 0.90, 1.02] }));
      result.light = flash({ ...at, y: at.y + 0.23 }, energy, gather * (0.54 + 0.96 * drop) * (1 - release), 1.31);
    }
    if (time >= impact) {
      const power = fade(strike, 0.15);
      const ground = { ...to, y: 0.029 };
      result.cues.push(cue('seal', ground, mix(0.67, 0.92, smooth(strike)), power, energy,
        { plane: 'ground', yaw: currentYaw }));
      const ring = { ...to, y: 0.045 };
      result.volumes.push(volume('shock', ring, mix(0.37, 1.06, smooth(strike)), 0.78 * power, lacquer,
        { rotation: [0, currentYaw, 0], stretch: [1, 0.65, 1] }));
      spreadFragments(result, { ...to, y: 0.22 }, currentYaw, strike, [lacquer, gold, energy], 8, 2 * Math.PI, 0.85, 0.38);
      result.light = flash({ ...to, y: 0.28 }, energy, 3.82 * power, mix(1.78, 2.05, strike));
    }
  }

  const strikes = { pawn: pawnStrike, advisor: advisorStrike, general: generalStrike };
  function sample(animation, frame) {
    const result = { volumes: [], cues: [], light: null };
    if (frame.time < 1) strikes[animation.type]?.(animation, frame, result);
    return result;
  }

  const effects = { sample };
  if (typeof window !== 'undefined') window.XiangqiStrikeEffects = effects;
  if (typeof module !== 'undefined' && module.exports) module.exports = effects;
})();
