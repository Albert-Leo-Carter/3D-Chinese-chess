(function () {
  'use strict';

  const size = 1024;

  function randomAt(x, y, seed) {
    const hash = Math.imul(x + seed, 374761393) + Math.imul(y - seed, 668265263);
    const mixed = Math.imul(hash ^ (hash >>> 13), 1274126177);
    return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967295;
  }

  function makeNoise(columns, rows, seed) {
    const grid = new Float32Array((columns + 1) * (rows + 1));
    for (let row = 0; row <= rows; row += 1) {
      for (let column = 0; column <= columns; column += 1) {
        grid[row * (columns + 1) + column] = randomAt(column, row, seed);
      }
    }

    return (u, v) => {
      const x = u * columns;
      const y = v * rows;
      const left = Math.floor(x);
      const top = Math.floor(y);
      const fractionX = x - left;
      const fractionY = y - top;
      const blendX = fractionX * fractionX * (3 - 2 * fractionX);
      const blendY = fractionY * fractionY * (3 - 2 * fractionY);
      const index = top * (columns + 1) + left;
      const upper = grid[index] + (grid[index + 1] - grid[index]) * blendX;
      const lower = grid[index + columns + 1]
        + (grid[index + columns + 2] - grid[index + columns + 1]) * blendX;
      return upper + (lower - upper) * blendY;
    };
  }

  function paintSurface(context) {
    const image = context.createImageData(size, size);
    const broad = makeNoise(6, 6, 18);
    const mottled = makeNoise(34, 24, 106);
    const grain = makeNoise(9, 152, 213);

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const v = y / size;
        const edge = Math.min(u, v, 1 - u, 1 - v);
        const insetShade = Math.max(0, 0.13 - edge) * 33;
        const detail = (broad(u, v) - 0.5) * 10
          + (mottled(u, v) - 0.5) * 5
          + (grain(u, v) - 0.5) * 6
          + (randomAt(x, y, 705) - 0.5) * 5;
        const index = (y * size + x) * 4;
        const center = 1 - 2 * ((u - 0.40) ** 2 + (v - 0.40) ** 2);
        const isFrame = edge < 0.064;
        image.data[index] = (isFrame ? 31 : 23) + center * 4 + detail - insetShade;
        image.data[index + 1] = (isFrame ? 43 : 49) + center * 6 + detail - insetShade;
        image.data[index + 2] = (isFrame ? 38 : 42) + center * 4 + detail - insetShade;
        image.data[index + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }

  function paintFrame(context) {
    const lines = [
      [12, 5, 'rgba(5, 18, 15, 0.57)'],
      [17, 2, 'rgba(201, 159, 92, 0.44)'],
      [22, 1.2, 'rgba(220, 179, 106, 0.25)'],
      [54, 1.5, 'rgba(196, 154, 93, 0.32)'],
      [60, 4, 'rgba(4, 16, 12, 0.54)'],
      [63, 1.5, 'rgba(218, 175, 111, 0.47)'],
    ];

    for (const [inset, width, color] of lines) {
      context.lineWidth = width;
      context.strokeStyle = color;
      context.strokeRect(inset, inset, size - inset * 2, size - inset * 2);
    }

    const corners = [
      [0, 0, 1, 1],
      [size, 0, -1, 1],
      [size, size, -1, -1],
      [0, size, 1, -1],
    ];
    for (const [x, y, scaleX, scaleY] of corners) {
      context.save();
      context.translate(x, y);
      context.scale(scaleX, scaleY);
      context.lineWidth = 1.4;
      context.strokeStyle = 'rgba(214, 174, 104, 0.56)';
      context.beginPath();
      context.moveTo(65, 30);
      context.lineTo(42, 30);
      context.lineTo(30, 42);
      context.lineTo(30, 65);
      context.moveTo(78, 38);
      context.lineTo(49, 38);
      context.lineTo(38, 49);
      context.lineTo(38, 78);
      context.stroke();
      context.restore();
    }
  }


  function paintGrid(context) {
    const column = index => size * (0.5 + (index - 4) / 9.32);
    const row = index => size * (0.5 + (index - 4.5) / 10.30);
    const segment = (x1, y1, x2, y2) => {
      context.moveTo(column(x1), row(y1));
      context.lineTo(column(x2), row(y2));
    };

    context.beginPath();
    for (let y = 0; y < 10; y += 1) segment(0, y, 8, y);
    for (let x = 0; x < 9; x += 1) {
      if (x === 0 || x === 8) segment(x, 0, x, 9);
      else {
        segment(x, 0, x, 4);
        segment(x, 5, x, 9);
      }
    }
    for (const y of [0, 7]) {
      segment(3, y, 5, y + 2);
      segment(5, y, 3, y + 2);
    }
    context.strokeStyle = '#0b211b';
    context.lineWidth = 4.2;
    context.stroke();
    context.strokeStyle = '#bb995b';
    context.lineWidth = 1.9;
    context.stroke();

    context.beginPath();
    for (const [y, columns] of [[2,[1,7]], [3,[0,2,4,6,8]], [6,[0,2,4,6,8]], [7,[1,7]]]) {
      for (const x of columns) {
        for (const sx of [-1,1]) {
          if (x + sx < 0 || x + sx > 8) continue;
          for (const sy of [-1,1]) {
            context.moveTo(column(x + sx * .15), row(y + sy * .06));
            context.lineTo(column(x + sx * .06), row(y + sy * .06));
            context.lineTo(column(x + sx * .06), row(y + sy * .15));
          }
        }
      }
    }
    context.lineWidth = 1.4;
    context.strokeStyle = '#ac8d55';
    context.stroke();

    context.save();
    context.font = '700 46px "Noto Serif SC", "SimSun", "Microsoft YaHei", serif';
    context.fillStyle = '#c4a56d';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText('楚   河', column(1.75), row(4.52));
    context.fillText('汉   界', column(6.25), row(4.52));
    context.restore();
  }

  window.createXiangqiBoardTexture = function () {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d', { alpha: false });
    paintSurface(context);
    paintFrame(context);
    paintGrid(context);
    return canvas;
  };
})();
