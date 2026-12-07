(() => {
  'use strict';

  const tau = Math.PI * 2;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const subtract = (a, b) => a.map((value, index) => value - b[index]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const normalize = vector => {
    const length = Math.hypot(...vector);
    return vector.map(value => value / length);
  };

  function geometry() {
    const positions = [], normals = [], uv = [], indices = [];
    return {
      vertex(point, normal, texture) {
        const index = positions.length / 3;
        positions.push(...point);
        normals.push(...normal);
        uv.push(...texture);
        return index;
      },
      triangle(a, b, c) {
        indices.push(a, b, c);
      },
      buffers() {
        return {
          positions: new Float32Array(positions),
          normals: new Float32Array(normals),
          uv: new Float32Array(uv),
          indices: new Uint16Array(indices),
        };
      },
    };
  }

  function sphere(columns, rows, surface) {
    const mesh = geometry();
    const stride = columns + 1;
    for (let row = 0; row <= rows; row += 1) {
      const latitude = row * Math.PI / rows;
      const equatorRadius = row === 0 || row === rows ? 0 : Math.sin(latitude);
      const y = Math.cos(latitude);
      for (let column = 0; column <= columns; column += 1) {
        const longitude = column % columns * tau / columns;
        const direction = [equatorRadius * Math.cos(longitude), y, equatorRadius * Math.sin(longitude)];
        const { point, normal } = surface(direction);
        mesh.vertex(point, normal, [column / columns, row / rows]);
      }
    }
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const a = row * stride + column, b = a + 1, d = a + stride, c = d + 1;
        // Each pole shares its position while keeping the texture seam local to its sector.
        if (row > 0) mesh.triangle(a, b, d);
        if (row < rows - 1) mesh.triangle(b, c, d);
      }
    }
    return mesh.buffers();
  }

  function smoke() {
    const lobes = [
      [[-0.7, 0.8, 0.2], 0.23, 5], [[0.9, 0.2, 0.42], 0.27, 4],
      [[0.24, 0.72, -0.73], 0.17, 4], [[-0.25, -0.74, 0.7], 0.23, 5],
      [[0.42, -0.53, -0.55], 0.15, 4], [[-0.92, 0.02, -0.35], 0.14, 4],
      [[0.25, 0.42, 0.88], 0.11, 6], [[0.73, 0.69, -0.09], 0.09, 7],
    ].map(([axis, weight, power]) => ({ axis: normalize(axis), weight, power }));
    const surface = direction => {
      let radius = 0.76;
      const gradient = [0, 0, 0];
      for (const { axis, weight, power } of lobes) {
        const alignment = Math.max(0, dot(axis, direction));
        const slope = weight * power * alignment ** (power - 1);
        radius += weight * alignment ** power;
        for (let index = 0; index < 3; index += 1) gradient[index] += axis[index] * slope;
      }
      const radialGradient = dot(gradient, direction);
      return {
        point: direction.map(value => value * radius),
        normal: normalize(direction.map((value, index) => value * (radius + radialGradient) - gradient[index])),
      };
    };
    const body = sphere(18, 12, surface);
    let radius = 0;
    for (let index = 0; index < body.positions.length; index += 3) {
      radius = Math.max(radius, Math.hypot(body.positions[index], body.positions[index + 1], body.positions[index + 2]));
    }
    for (let index = 0; index < body.positions.length; index += 1) body.positions[index] /= radius;
    return body;
  }

  function fragment() {
    const golden = (1 + Math.sqrt(5)) / 2;
    const skeleton = [
      [-1, golden, 0], [1, golden, 0], [-1, -golden, 0], [1, -golden, 0],
      [0, -1, golden], [0, 1, golden], [0, -1, -golden], [0, 1, -golden],
      [golden, 0, -1], [golden, 0, 1], [-golden, 0, -1], [-golden, 0, 1],
    ];
    const facets = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];
    const roughness = [0.96, 1.09, 0.78, 1.06, 0.98, 0.76, 0.98, 1.14, 1.09, 0.90, 0.89, 1.10];
    const hewn = skeleton.map(([x, y, z], index) => [x * 0.59 + y * 0.16, y, z * 0.49 - y * 0.11]
      .map(value => value * roughness[index]));
    const radius = Math.max(...hewn.map(point => Math.hypot(...point)));
    const points = hewn.map(point => point.map(value => value / radius));
    const mesh = geometry();
    for (const [i, j, k] of facets) {
      const [a, b, c] = [points[i], points[j], points[k]];
      const normal = normalize(cross(subtract(b, a), subtract(c, a)));
      const vertex = point => mesh.vertex(point, normal, [0.5 + point[0] * 0.5, 0.5 - point[1] * 0.5]);
      mesh.triangle(vertex(a), vertex(b), vertex(c));
    }
    return mesh.buffers();
  }

  function torus() {
    const around = 52, crossSection = 12, tube = 0.09;
    const stride = around + 1;
    const mesh = geometry();
    for (let row = 0; row <= crossSection; row += 1) {
      const pitch = row % crossSection * tau / crossSection;
      const cosine = Math.cos(pitch), sine = Math.sin(pitch);
      const radius = 1 + tube * cosine;
      for (let column = 0; column <= around; column += 1) {
        const heading = column % around * tau / around;
        const x = Math.cos(heading), z = Math.sin(heading);
        mesh.vertex([radius * x, tube * sine, radius * z], [cosine * x, sine, cosine * z],
          [column / around, row / crossSection]);
      }
    }
    for (let row = 0; row < crossSection; row += 1) {
      for (let column = 0; column < around; column += 1) {
        const a = row * stride + column, b = a + 1, d = a + stride, c = d + 1;
        mesh.triangle(a, d, b);
        mesh.triangle(b, d, c);
      }
    }
    return mesh.buffers();
  }

  function cylinder() {
    const columns = 24, stride = columns + 1;
    const mesh = geometry();
    for (const y of [-1, 1]) {
      for (let column = 0; column <= columns; column += 1) {
        const heading = column % columns * tau / columns;
        const x = Math.cos(heading), z = Math.sin(heading);
        mesh.vertex([x, y, z], [x, 0, z], [column / columns, (y + 1) * 0.5]);
      }
    }
    for (let column = 0; column < columns; column += 1) {
      const a = column, b = a + 1, d = a + stride, c = d + 1;
      mesh.triangle(a, d, b);
      mesh.triangle(b, d, c);
    }
    return mesh.buffers();
  }

  function solidFromSections(sections, texturePoint) {
    const mesh = geometry();
    const edgeCount = sections[0].length;
    function face(a, b, c, d) {
      const first = cross(subtract(b, a), subtract(c, a));
      const second = d ? cross(subtract(c, a), subtract(d, a)) : [0, 0, 0];
      const normal = normalize(first.map((value, axis) => value + second[axis]));
      const corner = point => mesh.vertex(point, normal, texturePoint(point));
      const start = corner(a), end = corner(c);
      mesh.triangle(start, corner(b), end);
      if (d) mesh.triangle(start, end, corner(d));
    }

    for (let row = 1; row < sections.length; row += 1) {
      const previous = sections[row - 1], current = sections[row];
      for (let edge = 0; edge < edgeCount; edge += 1) {
        const next = (edge + 1) % edgeCount;
        face(previous[edge], previous[next], current[next], current[edge]);
      }
    }

    for (const [section, first] of [[sections[0], true], [sections[sections.length - 1], false]]) {
      const center = [0, 1, 2].map(axis => section.reduce((sum, point) => sum + point[axis], 0) / edgeCount);
      for (let edge = 0; edge < edgeCount; edge += 1) {
        const a = section[edge], b = section[(edge + 1) % edgeCount];
        if (first) face(center, b, a);
        else face(center, a, b);
      }
    }
    return mesh.buffers();
  }

  function blade() {
    const profile = [
      [0, 0], [0.13, 0.57], [0.43, 1], [0.79, 0.67],
      [1, 0], [0.83, -0.62], [0.52, -0.93], [0.12, -0.51],
    ];
    const sections = [];
    const steps = 42;
    for (let step = 0; step <= steps; step += 1) {
      const time = step / steps;
      const strength = Math.sin(Math.PI * time);
      const angle = 0.79 + time * 4.68;
      const outerRadius = 0.94 + 0.047 * strength + 0.030 * Math.sin(7 * time);
      const width = 0.018 + 0.32 * strength ** 1.19 * (0.84 + 0.32 * time);
      const halfDepth = 0.009 + 0.075 * strength ** 0.73;
      const spine = 0.024 * Math.sin(tau * time);
      sections.push(profile.map(([across, bevel]) => {
        const radius = outerRadius - width * (1 - across);
        const z = spine + bevel * halfDepth;
        return [Math.cos(angle) * radius, Math.sin(angle) * radius, z];
      }));
    }
    return solidFromSections(sections, ([x, y]) => [0.5 + x * 0.48, 0.5 - y * 0.48]);
  }

  function shield() {
    const diamond = [
      [0.061, 0.97], [-0.061, 0.97], [-0.871, 0.063], [-0.871, -0.063],
      [-0.061, -0.97], [0.061, -0.97], [0.871, -0.063], [0.871, 0.063],
    ];
    const bands = [
      [0.90, -0.100], [1, -0.050], [1, 0.046], [0.911, 0.108], [0.811, 0.108],
      [0.735, 0.046], [0.430, 0.067], [0.195, 0.097], [0.105, 0.126],
    ];
    const sections = bands.map(([size, z]) => diamond.map(([x, y]) => [x * size, y * size, z]));
    return solidFromSections(sections, ([x, y]) => [0.5 + x * 0.5, 0.5 - y * 0.5]);
  }

  function stamp() {
    const footprint = [
      [0.57, -0.72], [-0.57, -0.72], [-0.72, -0.57], [-0.72, 0.57],
      [-0.57, 0.72], [0.57, 0.72], [0.72, 0.57], [0.72, -0.57],
    ];
    const bands = [
      [0.93, 0], [1, 0.06], [1, 0.20], [0.94, 0.27], [0.82, 0.27],
      [0.82, 0.33], [0.91, 0.369], [0.91, 0.478], [0.83, 0.551], [0.73, 0.551],
      [0.63, 0.638], [0.46, 0.638], [0.37, 0.732], [0.37, 0.778], [0.47, 0.824],
      [0.52, 0.941], [0.45, 1.026], [0.34, 1.064], [0.31, 1.15], [0.20, 1.216],
    ];
    const sections = bands.map(([size, y]) => {
      const turn = Math.max(0, y - 0.74) * 0.94;
      const sine = Math.sin(turn), cosine = Math.cos(turn);
      return footprint.map(([x, z]) => [(x * cosine + z * sine) * size, y, (-x * sine + z * cosine) * size]);
    });
    return solidFromSections(sections, ([x, , z]) => [0.5 + x * 0.61, 0.5 + z * 0.61]);
  }

  window.createXiangqiEffectMeshes = () => ({
    ball: sphere(28, 18, direction => ({ point: direction, normal: direction })),
    fragment: fragment(),
    shock: torus(),
    segment: cylinder(),
    smoke: smoke(),
    blade: blade(),
    shield: shield(),
    stamp: stamp(),
  });
})();
