(() => {
  'use strict';

  const tau = Math.PI * 2;
  const white = alpha => `rgba(255,255,255,${alpha})`;

  function softSpot(ctx, x, y, rx, ry, alpha, angle = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(rx, ry);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, white(alpha));
    gradient.addColorStop(0.34, white(alpha * 0.72));
    gradient.addColorStop(0.69, white(alpha * 0.22));
    gradient.addColorStop(1, white(0));
    ctx.fillStyle = gradient;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  function stroke(ctx, alpha, width) {
    ctx.strokeStyle = white(alpha);
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function fill(ctx, alpha) {
    ctx.fillStyle = white(alpha);
    ctx.fill();
  }

  function line(ctx, points) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
  }

  function fade(ctx, cx, cy, radius, stops) {
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    for (const [at, opacity] of stops) gradient.addColorStop(at, white(opacity));
    return gradient;
  }

  function random(seed) {
    return () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function ring(ctx) {
    const halo = fade(ctx, 0, 0, 0.48, [
      [0, 0], [0.54, 0], [0.68, 0.07], [0.79, 0.39], [0.85, 0.14], [1, 0],
    ]);
    ctx.fillStyle = halo;
    ctx.fillRect(-0.49, -0.49, 0.98, 0.98);

    for (const [radius, opacity, width] of [[0.372, 0.77, 0.009], [0.348, 0.22, 0.003], [0.414, 0.23, 0.004]]) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, tau);
      stroke(ctx, opacity, width);
    }
    for (let index = 0; index < 11; index += 1) {
      const start = index * tau / 11 + 0.09 * Math.sin(index * 1.5);
      ctx.beginPath();
      ctx.arc(0, 0, 0.429, start, start + 0.03 + 0.053 * (index % 3));
      stroke(ctx, 0.43, 0.004);
    }
  }

  function glow(ctx) {
    softSpot(ctx, 0, 0, 0.47, 0.47, 0.63);
    softSpot(ctx, 0.001, 0.002, 0.29, 0.065, 0.28, -0.17);
    softSpot(ctx, -0.004, 0.001, 0.138, 0.145, 0.96);
    softSpot(ctx, -0.014, -0.017, 0.043, 0.038, 0.87);
  }

  function flare(ctx) {
    softSpot(ctx, 0, 0, 0.46, 0.43, 0.58);
    softSpot(ctx, 0, 0, 0.40, 0.11, 0.59, -0.22);
    softSpot(ctx, 0, 0, 0.31, 0.075, 0.43, 1.06);
    const rays = random(591);
    ctx.beginPath();
    for (let index = 0; index < 22; index += 1) {
      const angle = index * tau / 22;
      const radius = index % 2 ? 0.082 + rays() * 0.070 : 0.23 + rays() * 0.20;
      const x = Math.cos(angle) * radius, y = Math.sin(angle) * radius;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = fade(ctx, 0, 0, 0.45, [[0, 1], [0.27, 0.87], [0.71, 0.42], [1, 0]]);
    ctx.fill();
    softSpot(ctx, -0.02, -0.01, 0.122, 0.122, 0.93);
    for (let index = 0; index < 13; index += 1) {
      const angle = rays() * tau;
      const radius = 0.19 + 0.25 * rays();
      softSpot(ctx, Math.cos(angle) * radius, Math.sin(angle) * radius, 0.044, 0.017, 0.50, angle);
    }
  }

  function dust(ctx) {
    const puffs = random(184);
    softSpot(ctx, 0, 0.048, 0.46, 0.31, 0.50);
    for (let index = 0; index < 14; index += 1) {
      const x = (puffs() - 0.5) * 0.59;
      const y = (puffs() - 0.5) * 0.37;
      const width = 0.071 + (0.175 - Math.abs(x) * 0.42) * puffs();
      softSpot(ctx, x, y, width, width * (0.57 + 0.32 * puffs()), 0.14 + 0.18 * puffs(), puffs() - 0.5);
    }
    for (let index = 0; index < 37; index += 1) {
      const angle = puffs() * tau, radius = 0.16 + puffs() * 0.25;
      softSpot(ctx, radius * Math.cos(angle), radius * Math.sin(angle) * 0.72,
        0.005 + puffs() * 0.014, 0.013, 0.23 + puffs() * 0.22);
    }
  }

  function shard(ctx) {
    softSpot(ctx, -0.018, 0.032, 0.149, 0.391, 0.67, 0.32);
    line(ctx, [[0.133, -0.385], [0.102, -0.14], [0.008, 0.129], [-0.113, 0.357], [-0.080, 0.061]]);
    ctx.closePath();
    ctx.fillStyle = fade(ctx, 0.014, -0.066, 0.41, [[0, 0.98], [0.44, 0.75], [0.72, 0.34], [1, 0]]);
    ctx.fill();
    line(ctx, [[0.113, -0.329], [0.012, -0.049], [-0.052, 0.102]]);
    stroke(ctx, 0.68, 0.016);
  }

  function hoofprint(ctx) {
    for (const [x, y, turn] of [[-0.164, 0.092, 0.18], [0.161, -0.092, -0.13]]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(turn);
      softSpot(ctx, 0, 0.028, 0.154, 0.196, 0.36);
      ctx.beginPath();
      ctx.moveTo(-0.103, -0.096);
      ctx.bezierCurveTo(-0.166, 0.163, 0.169, 0.193, 0.104, -0.096);
      ctx.lineTo(0.059, -0.079);
      ctx.bezierCurveTo(0.095, 0.106, -0.097, 0.115, -0.060, -0.080);
      ctx.closePath();
      fill(ctx, 0.70);
      stroke(ctx, 0.43, 0.009);
      for (const offset of [-0.071, 0.070]) {
        softSpot(ctx, offset, 0.034, 0.014, 0.015, 0.87);
        softSpot(ctx, offset * 0.75, 0.071, 0.012, 0.014, 0.75);
      }
      ctx.restore();
    }
  }

  function wheelTracks(ctx) {
    const noise = random(9120);
    for (const x of [-0.166, 0.166]) {
      softSpot(ctx, x, 0, 0.111, 0.49, 0.55);
      const groove = ctx.createLinearGradient(0, -0.48, 0, 0.48);
      for (const [at, opacity] of [[0, 0], [0.13, 0.34], [0.36, 0.68], [0.66, 0.72], [0.9, 0.35], [1, 0]]) {
        groove.addColorStop(at, white(opacity));
      }
      for (const side of [-1, 1]) {
        const edge = x + side * 0.022;
        line(ctx, [[edge, -0.475], [edge + side * 0.003, -0.22], [edge, 0.09], [edge - side * 0.006, 0.47]]);
        ctx.strokeStyle = groove;
        ctx.lineWidth = 0.011;
        ctx.stroke();
      }
      for (let index = 0; index < 18; index += 1) {
        const y = -0.42 + index * 0.05;
        const wear = 0.68 - Math.abs(y) * 1.14;
        line(ctx, [[x - 0.025, y - 0.009], [x - 0.002, y + 0.006], [x + 0.024, y - 0.005]]);
        stroke(ctx, wear, 0.005);
        softSpot(ctx, x + (noise() - 0.5) * 0.16, y, 0.052, 0.025, 0.27 * noise());
      }
    }
  }

  function wedge(ctx) {
    softSpot(ctx, 0, 0.105, 0.39, 0.275, 0.37);
    ctx.beginPath();
    ctx.moveTo(-0.447, -0.27);
    ctx.bezierCurveTo(-0.314, -0.14, -0.156, 0.112, 0, 0.395);
    ctx.bezierCurveTo(0.156, 0.112, 0.314, -0.14, 0.447, -0.27);
    ctx.bezierCurveTo(0.248, -0.141, 0.108, 0.021, 0, 0.205);
    ctx.bezierCurveTo(-0.108, 0.021, -0.248, -0.141, -0.447, -0.27);
    ctx.fillStyle = fade(ctx, 0, 0.20, 0.58, [[0, 0.74], [0.52, 0.50], [0.84, 0.18], [1, 0]]);
    ctx.fill();
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(0, 0.395);
      ctx.bezierCurveTo(side * 0.126, 0.205, side * 0.207, 0.053, side * 0.399, -0.194);
      stroke(ctx, 0.83, 0.012);
      ctx.beginPath();
      ctx.moveTo(side * 0.041, 0.306);
      ctx.quadraticCurveTo(side * 0.208, 0.052, side * 0.271, -0.087);
      stroke(ctx, 0.50, 0.004);
      softSpot(ctx, side * 0.262, 0.03, 0.037, 0.195, 0.26, side * 0.61);
    }
    softSpot(ctx, 0, 0.32, 0.092, 0.094, 0.93);
  }

  function cracks(ctx) {
    const paths = [
      [[0.01, 0.009], [-0.086, -0.041], [-0.109, -0.118], [-0.203, -0.168], [-0.248, -0.286], [-0.34, -0.324]],
      [[-0.202, -0.167], [-0.238, -0.119], [-0.326, -0.107], [-0.392, -0.154]],
      [[-0.107, -0.115], [-0.07, -0.186], [-0.088, -0.224]],
      [[0.01, 0.009], [0.093, -0.062], [0.171, -0.071], [0.249, -0.163], [0.345, -0.172], [0.397, -0.247]],
      [[0.246, -0.162], [0.218, -0.225], [0.252, -0.294]],
      [[0.01, 0.009], [0.093, 0.088], [0.139, 0.166], [0.257, 0.204], [0.315, 0.294], [0.421, 0.321]],
      [[0.135, 0.164], [0.111, 0.231], [0.162, 0.303], [0.150, 0.378]],
      [[0.01, 0.009], [-0.046, 0.121], [-0.141, 0.147], [-0.17, 0.238], [-0.315, 0.274], [-0.374, 0.324]],
      [[-0.169, 0.233], [-0.107, 0.291], [-0.105, 0.392]],
    ];
    softSpot(ctx, 0, 0, 0.39, 0.36, 0.39);
    for (const path of paths) {
      line(ctx, path);
      ctx.strokeStyle = fade(ctx, 0.01, 0.009, 0.49, [[0, 0.48], [0.47, 0.36], [1, 0]]);
      ctx.lineWidth = 0.027;
      ctx.stroke();
      ctx.strokeStyle = fade(ctx, 0.01, 0.009, 0.53, [[0, 0.95], [0.54, 0.66], [1, 0.05]]);
      ctx.lineWidth = path.length >= 6 ? 0.010 : 0.005;
      ctx.stroke();
    }
    softSpot(ctx, 0.01, 0.009, 0.080, 0.076, 0.75);
  }

  function slash(ctx) {
    softSpot(ctx, 0.116, -0.04, 0.34, 0.37, 0.39, 0.22);
    ctx.beginPath();
    ctx.moveTo(-0.379, 0.358);
    ctx.bezierCurveTo(-0.063, 0.337, 0.403, 0.004, 0.337, -0.382);
    ctx.bezierCurveTo(0.485, -0.065, 0.181, 0.413, -0.379, 0.358);
    ctx.closePath();
    const blade = ctx.createLinearGradient(-0.30, 0.29, 0.33, -0.19);
    blade.addColorStop(0, white(0.15));
    blade.addColorStop(0.36, white(0.69));
    blade.addColorStop(0.70, white(0.98));
    blade.addColorStop(1, white(0.60));
    ctx.fillStyle = blade;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-0.367, 0.353);
    ctx.bezierCurveTo(0.095, 0.357, 0.450, -0.020, 0.338, -0.378);
    stroke(ctx, 0.89, 0.011);
    ctx.beginPath();
    ctx.moveTo(-0.327, 0.280);
    ctx.bezierCurveTo(0.019, 0.259, 0.323, -0.039, 0.293, -0.327);
    stroke(ctx, 0.33, 0.005);
    for (const [x, y, size] of [[-0.235, 0.374, 0.02], [0.128, 0.322, 0.036], [0.318, 0.178, 0.044], [0.392, -0.15, 0.032]]) {
      softSpot(ctx, x, y, size * 1.45, size, 0.75, -0.47);
    }
  }

  function guard(ctx) {
    softSpot(ctx, 0, 0, 0.449, 0.449, 0.58);
    for (const [size, strength, width] of [[0.427, 0.24, 0.021], [0.382, 0.89, 0.010], [0.334, 0.49, 0.005]]) {
      line(ctx, [[0, -size], [size, 0], [0, size], [-size, 0]]);
      ctx.closePath();
      stroke(ctx, strength, width);
    }
    line(ctx, [[0, -0.18], [0.11, 0], [0, 0.18], [-0.11, 0]]);
    ctx.closePath();
    fill(ctx, 0.18);
    stroke(ctx, 0.53, 0.005);
    for (let quarter = 0; quarter < 4; quarter += 1) {
      ctx.save();
      ctx.rotate(Math.PI * quarter / 2);
      softSpot(ctx, 0, -0.383, 0.078, 0.045, 0.89);
      line(ctx, [[-0.093, -0.25], [0, -0.341], [0.093, -0.25]]);
      stroke(ctx, 0.70, 0.008);
      ctx.restore();
    }
    softSpot(ctx, 0, 0, 0.106, 0.106, 0.80);
  }

  function seal(ctx) {
    softSpot(ctx, 0, 0, 0.477, 0.477, 0.45);
    for (const [edge, alpha, width] of [[0.376, 0.20, 0.040], [0.374, 0.83, 0.014], [0.337, 0.55, 0.005]]) {
      ctx.beginPath();
      ctx.rect(-edge, -edge, edge * 2, edge * 2);
      stroke(ctx, alpha, width);
    }
    for (let quarter = 0; quarter < 4; quarter += 1) {
      ctx.save();
      ctx.rotate(Math.PI * quarter / 2);
      line(ctx, [[-0.31, -0.232], [-0.31, -0.307], [-0.207, -0.307], [-0.207, -0.263], [-0.266, -0.263],
        [-0.266, -0.196], [-0.217, -0.196], [-0.217, -0.228], [-0.244, -0.228]]);
      stroke(ctx, 0.82, 0.012);
      line(ctx, [[-0.135, -0.300], [-0.062, -0.300], [-0.040, -0.278], [0.040, -0.278], [0.062, -0.300], [0.135, -0.300]]);
      stroke(ctx, 0.59, 0.006);
      softSpot(ctx, -0.373, -0.373, 0.072, 0.071, 0.70);
      ctx.restore();
    }
    const speck = random(27314);
    for (let index = 0; index < 75; index += 1) {
      const x = (speck() - 0.5) * 0.72, y = (speck() - 0.5) * 0.72;
      softSpot(ctx, x, y, 0.005 + 0.009 * speck(), 0.010, 0.17 + 0.18 * speck());
    }
  }

  const painters = { ring, glow, flare, dust, shard, hoofprint, wheelTracks, wedge, cracks, slash, guard, seal };
  const aliases = { orb: 'glow', spark: 'flare', trail: 'glow' };
  const detailed = new Set(['hoofprint', 'wheelTracks', 'wedge', 'cracks', 'slash', 'guard', 'seal']);

  window.createXiangqiEffectArt = kind => {
    const name = aliases[kind] || kind;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = detailed.has(name) ? 512 : 256;
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    ctx.setTransform(size, 0, 0, size, size / 2, size / 2);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    (Object.hasOwn(painters, name) ? painters[name] : glow)(ctx);
    return canvas;
  };
})();
