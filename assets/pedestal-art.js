(() => {
  'use strict';

  const tau = Math.PI * 2;
  const palettes = {
    red: ['#491514', '#9b2c24', '#aa382e', '#79241f', '#441313'],
    black: ['#141c24', '#273b46', '#354d58', '#22323e', '#141e26'],
  };
  const capColors = {
    red: [[0, '#33231f'], [0.46, '#542822'], [0.62, '#88372b'], [0.70, '#b64232'],
      [0.84, '#ba4735'], [0.93, '#cd6149'], [1, '#7b2d24']],
    black: [[0, '#20292e'], [0.46, '#233136'], [0.62, '#26383e'], [0.70, '#273d42'],
      [0.84, '#324c54'], [0.93, '#50737c'], [1, '#253842']],
  };

  function makeCanvas(width, height, paint) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    paint(canvas.getContext('2d'), width, height);
    return canvas;
  }

  function seeded(seed) {
    return () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function verticalGradient(ctx, top, bottom, stops) {
    const paint = ctx.createLinearGradient(0, top, 0, bottom);
    for (const [at, color] of stops) paint.addColorStop(at, color);
    return paint;
  }

  function fillGradient(ctx, width, height, stops) {
    ctx.fillStyle = verticalGradient(ctx, 0, height, stops);
    ctx.fillRect(0, 0, width, height);
  }

  function wrapped(width, x, span, paint) {
    paint(x);
    if (x - span < 0) paint(x + width);
    if (x + span > width) paint(x - width);
  }

  function atmosphere(ctx, width, height, seed, colors, strength) {
    const grain = seeded(seed);
    for (let index = 0; index < 47; index += 1) {
      const x = grain() * width, y = grain() * height;
      const rx = (0.019 + grain() * 0.088) * width;
      const ry = (0.10 + grain() * 0.27) * height;
      const alpha = (0.04 + 0.08 * grain()) * strength;
      const color = colors[index % colors.length];
      wrapped(width, x, rx, center => {
        ctx.save();
        ctx.translate(center, y);
        ctx.scale(rx, ry);
        const patch = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        patch.addColorStop(0, `rgba(${color},${alpha})`);
        patch.addColorStop(1, `rgba(${color},0)`);
        ctx.fillStyle = patch;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      });
    }
  }

  function flecks(ctx, width, height, seed, count, strength = 1) {
    const grain = seeded(seed);
    for (let index = 0; index < count; index += 1) {
      const x = grain() * width, y = grain() * height;
      const size = 0.35 + grain() * 2.0;
      const alpha = (0.05 + grain() * 0.13) * strength;
      const tone = index % 3 ? '17,11,9' : '227,185,112';
      ctx.fillStyle = `rgba(${tone},${alpha})`;
      wrapped(width, x, size, center => ctx.fillRect(center, y, size, size * 0.45));
    }
  }

  function scrolls(ctx) {
    const gold = verticalGradient(ctx, -0.72, 0.63, [
      [0, '#e0c382'], [0.24, '#c9a05e'], [0.53, '#9a6b38'], [0.76, '#c6a363'], [1, '#74502d'],
    ]);
    function raised(draw, outline, interior) {
      ctx.save();
      ctx.translate(0.011, 0.038);
      ctx.beginPath();
      draw();
      ctx.lineWidth = outline + 0.031;
      ctx.strokeStyle = '#1a110d';
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      draw();
      if (interior) {
        ctx.fillStyle = gold;
        ctx.fill();
      }
      ctx.lineWidth = outline;
      ctx.strokeStyle = interior ? 'rgba(239,196,124,.51)' : '#ba9154';
      ctx.stroke();

      ctx.save();
      ctx.translate(-0.007, -0.013);
      ctx.beginPath();
      draw();
      ctx.lineWidth = 0.009;
      ctx.strokeStyle = 'rgba(247,214,149,.68)';
      ctx.stroke();
      ctx.restore();
    }

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      raised(() => {
        ctx.moveTo(0.028, 0.479);
        ctx.bezierCurveTo(0.171, 0.500, 0.241, 0.261, 0.352, 0.150);
        ctx.bezierCurveTo(0.489, 0.015, 0.523, -0.304, 0.657, -0.329);
        ctx.bezierCurveTo(0.812, -0.358, 0.895, -0.178, 0.855, 0.016);
        ctx.bezierCurveTo(0.819, 0.170, 0.724, 0.238, 0.681, 0.089);
        ctx.bezierCurveTo(0.645, -0.038, 0.735, -0.128, 0.758, -0.042);
      }, 0.043, false);
      raised(() => {
        ctx.moveTo(0.387, 0.110);
        ctx.bezierCurveTo(0.505, 0.328, 0.608, 0.552, 0.736, 0.488);
        ctx.bezierCurveTo(0.798, 0.458, 0.829, 0.348, 0.806, 0.268);
        ctx.bezierCurveTo(0.770, 0.142, 0.699, 0.225, 0.712, 0.336);
      }, 0.029, false);
      raised(() => {
        ctx.moveTo(0.321, 0.176);
        ctx.bezierCurveTo(0.336, -0.015, 0.370, -0.179, 0.483, -0.289);
        ctx.bezierCurveTo(0.451, -0.188, 0.503, -0.096, 0.432, 0.023);
        ctx.bezierCurveTo(0.397, 0.083, 0.356, 0.093, 0.321, 0.176);
        ctx.closePath();
      }, 0.016, true);
      raised(() => {
        ctx.moveTo(0.486, 0.270);
        ctx.bezierCurveTo(0.557, 0.218, 0.605, 0.245, 0.628, 0.357);
        ctx.bezierCurveTo(0.599, 0.323, 0.570, 0.429, 0.486, 0.270);
        ctx.closePath();
      }, 0.014, true);
      raised(() => {
        ctx.moveTo(0.012, 0.22);
        ctx.bezierCurveTo(0.098, 0.126, 0.137, -0.188, 0.105, -0.470);
        ctx.bezierCurveTo(0.195, -0.381, 0.242, -0.514, 0.262, -0.588);
        ctx.bezierCurveTo(0.296, -0.222, 0.225, 0.156, 0.012, 0.22);
        ctx.closePath();
      }, 0.016, true);
      raised(() => {
        ctx.moveTo(0.027, 0.252);
        ctx.bezierCurveTo(0.160, 0.295, 0.265, 0.093, 0.309, -0.192);
        ctx.bezierCurveTo(0.319, -0.115, 0.362, -0.194, 0.385, -0.246);
        ctx.bezierCurveTo(0.360, 0.154, 0.149, 0.358, 0.027, 0.332);
        ctx.closePath();
      }, 0.013, true);
      ctx.restore();
    }

    raised(() => {
      ctx.moveTo(0, -0.696);
      ctx.bezierCurveTo(0.016, -0.574, 0.123, -0.442, 0.119, -0.208);
      ctx.bezierCurveTo(0.117, -0.044, 0.065, 0.088, 0, 0.17);
      ctx.bezierCurveTo(-0.071, 0.088, -0.119, -0.044, -0.119, -0.208);
      ctx.bezierCurveTo(-0.124, -0.442, -0.016, -0.574, 0, -0.696);
      ctx.closePath();
    }, 0.018, true);
    raised(() => {
      ctx.moveTo(-0.194, 0.314);
      ctx.quadraticCurveTo(0, 0.545, 0.194, 0.314);
      ctx.quadraticCurveTo(0, 0.417, -0.194, 0.314);
      ctx.closePath();
    }, 0.016, true);

    ctx.beginPath();
    ctx.moveTo(0.014, -0.531);
    ctx.bezierCurveTo(0.040, -0.356, 0.040, -0.145, 0.009, -0.057);
    ctx.lineWidth = 0.011;
    ctx.strokeStyle = 'rgba(96,61,32,.64)';
    ctx.stroke();
  }

  function bandTexture(side) {
    return makeCanvas(1024, 256, (ctx, width, height) => {
      const [shadow, upper, middle, lower, foot] = palettes[side];
      fillGradient(ctx, width, height, [[0, shadow], [0.11, upper], [0.43, middle], [0.80, lower], [1, foot]]);
      atmosphere(ctx, width, height, 78130, ['18,14,11', '125,156,125', '151,107,67'], 1);
      for (const [at, color, stroke] of [
        [0.042, 'rgba(16,11,8,.38)', 5], [0.074, 'rgba(166,138,90,.31)', 1.5],
        [0.902, 'rgba(160,124,77,.25)', 2], [0.93, 'rgba(17,12,9,.41)', 5],
      ]) {
        ctx.fillStyle = color;
        ctx.fillRect(0, height * at, width, stroke);
      }
      const repeat = 4;
      const cell = width / repeat;
      for (let index = 0; index < repeat; index += 1) {
        ctx.save();
        ctx.translate((index + 0.5) * cell, height * 0.52);
        ctx.scale(cell * 0.50, height * 0.47);
        scrolls(ctx);
        ctx.restore();
      }
      flecks(ctx, width, height, 21601, 2680, 0.77);
    });
  }

  function walnut() {
    return makeCanvas(512, 128, (ctx, width, height) => {
      fillGradient(ctx, width, height, [[0, '#20140d'], [0.23, '#43281a'], [0.46, '#513224'], [0.77, '#302016'], [1, '#1a120c']]);
      atmosphere(ctx, width, height, 345, ['10,6,5', '151,98,63'], 1.12);
      const grain = seeded(1723);
      ctx.lineCap = 'round';
      for (let strand = 0; strand < 105; strand += 1) {
        const at = height * grain();
        const pitch = 1 + Math.floor(grain() * 3);
        const phase = grain() * tau;
        const amplitude = (1 + 4 * grain()) * (1 + strand % 3 * 0.21);
        ctx.beginPath();
        for (let x = 0; x <= width; x += 4) {
          const angle = tau * x / width;
          const y = at + Math.sin(angle * pitch + phase) * amplitude + Math.cos(angle * 3 - phase) * 0.88;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = strand % 4 ? 'rgba(16,9,7,.25)' : 'rgba(184,125,76,.24)';
        ctx.lineWidth = 0.35 + grain() * 1.15;
        ctx.stroke();
      }
      flecks(ctx, width, height, 59413, 595, 0.66);
    });
  }

  function brushedBronze() {
    return makeCanvas(512, 128, (ctx, width, height) => {
      fillGradient(ctx, width, height, [
        [0, '#664520'], [0.14, '#b4894b'], [0.33, '#d2b075'], [0.55, '#a0783e'],
        [0.73, '#805930'], [0.86, '#b38b50'], [1, '#5b3c22'],
      ]);
      atmosphere(ctx, width, height, 1061, ['36,33,19', '76,102,70', '240,203,137'], 1.75);
      const brush = seeded(195);
      for (let index = 0; index < 930; index += 1) {
        const x = brush() * width, y = brush() * height;
        const length = 1.5 + brush() * 31;
        const alpha = 0.035 + brush() * 0.12;
        ctx.fillStyle = index % 3 ? `rgba(41,27,17,${alpha})` : `rgba(235,204,154,${alpha})`;
        wrapped(width, x, length, center => ctx.fillRect(center, y, length, 0.42 + index % 3 * 0.11));
      }
      flecks(ctx, width, height, 4153, 496, 0.9);
    });
  }

  function topSurface(side) {
    return makeCanvas(256, 256, (ctx, width, height) => {
      const center = width / 2;
      const polish = ctx.createRadialGradient(center, center, 0, center, center, center);
      for (const [at, tone] of capColors[side]) {
        polish.addColorStop(at, tone);
      }
      ctx.fillStyle = polish;
      ctx.fillRect(0, 0, width, height);
      const red = side === 'red';
      atmosphere(ctx, width, height, 27089, red
        ? ['43,16,13', '185,60,41', '234,142,91']
        : ['14,24,32', '56,89,96', '139,163,157'], 0.85);
      const scuff = red ? 'rgba(236,154,115,.20)' : 'rgba(132,176,185,.24)';
      const grain = seeded(285);
      for (let index = 0; index < 61; index += 1) {
        const radius = 8 + grain() * (center - 8);
        const angle = grain() * tau;
        ctx.beginPath();
        ctx.arc(center, center, radius, angle, angle + 0.62 + grain() * 3.9);
        ctx.strokeStyle = index % 4 ? 'rgba(18,15,14,.19)' : scuff;
        ctx.lineWidth = 0.5 + grain() * 0.85;
        ctx.stroke();
      }
      flecks(ctx, width, height, 1957, 792, 0.6);
    });
  }

  window.createXiangqiPedestalTextures = () => ({
    band: { red: bandTexture('red'), black: bandTexture('black') },
    wood: walnut(),
    bronze: brushedBronze(),
    top: { red: topSurface('red'), black: topSurface('black') },
  });
})();
