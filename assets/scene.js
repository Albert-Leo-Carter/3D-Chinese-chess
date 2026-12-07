(() => {
  'use strict';

  window.createXiangqiScene = async function createXiangqiScene(canvas) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
    if (!gl) throw new Error('WebGL is unavailable');
    const vertexSource = `
      attribute vec3 aPosition;
      attribute vec3 aNormal;
      attribute vec2 aUV;
      uniform mat4 uModel;
      uniform mat4 uView;
      uniform mat4 uProjection;
      varying vec3 vPosition;
      varying vec3 vNormal;
      varying vec2 vUV;
      void main() {
        vec4 world = uModel * vec4(aPosition, 1.0);
        vPosition = world.xyz;
        vNormal = mat3(uModel) * aNormal;
        vUV = aUV;
        gl_Position = uProjection * uView * world;
      }
    `;

    const fragmentSource = `
      precision mediump float;
      uniform sampler2D uTexture;
      uniform vec3 uColor;
      uniform vec3 uEye;
      uniform float uFinish;
      uniform float uUnlit;
      uniform float uOpacity;
      uniform float uGhost;
      uniform vec4 uFlashPosition;
      uniform vec4 uFlashColor;
      varying vec3 vPosition;
      varying vec3 vNormal;
      varying vec2 vUV;
      void main() {
        vec4 sampleColor = texture2D(uTexture, vUV);
        if (sampleColor.a < 0.012) discard;
        vec3 normal = normalize(vNormal);
        vec3 view = normalize(uEye - vPosition);
        vec3 key = normalize(vec3(-0.75, 1.25, 0.9));
        vec3 rim = normalize(vec3(0.85, 0.83, -0.75));
        float keyLevel = max(0.0, dot(normal, key));
        float rimLevel = max(0.0, dot(normal, rim));
        float fillLevel = max(0.0, dot(normal, vec3(0.20, 0.18, 0.96)));
        float highlight = pow(max(0.0, dot(normal, normalize(key + view))), 32.0);
        vec3 light = vec3(0.48, 0.48, 0.46)
            + keyLevel * vec3(0.53, 0.49, 0.40)
            + rimLevel * vec3(0.22, 0.27, 0.26)
            + fillLevel * vec3(0.13, 0.13, 0.14);
        vec3 color = sampleColor.rgb * uColor;
        vec3 lit = color * light + vec3(1.0, 0.87, 0.65) * highlight * uFinish;
        if (uFlashColor.a > 0.001 && uUnlit < 0.995) {
          vec3 delta = uFlashPosition.xyz - vPosition;
          float span = max(length(delta), 0.01);
          vec3 ray = delta / span;
          float falloff = max(0.0, 1.0 - span / uFlashPosition.w);
          float diffuse = max(dot(normal, ray), 0.0);
          float glint = pow(max(0.0, dot(normal, normalize(ray + view))), 23.0);
          float power = uFlashColor.a * falloff * falloff / (1.0 + 0.19 * span * span);
          lit += uFlashColor.rgb * power * (color * (0.28 + 0.91 * diffuse) + vec3(0.060 * diffuse + 0.31 * glint * uFinish));
        }
        float rimGlow = pow(max(0.0, 1.0 - abs(dot(normal, view))), 1.8);
        float surfaceDetail = dot(sampleColor.rgb, vec3(0.32, 0.45, 0.23));
        vec3 spectral = uColor * (0.70 + 0.56 * rimGlow + 0.18 * surfaceDetail);
        float ghostAlpha = 0.45 + 0.55 * rimGlow;
        gl_FragColor = vec4(mix(mix(lit, color, uUnlit), spectral, uGhost),
          sampleColor.a * uOpacity * mix(1.0, ghostAlpha, uGhost));
      }
    `;

    function shader(type, source) {
      const compiled = gl.createShader(type);
      gl.shaderSource(compiled, source);
      gl.compileShader(compiled);
      if (!gl.getShaderParameter(compiled, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(compiled));
      return compiled;
    }

    function setUpProgram() {
      const program = gl.createProgram();
      gl.attachShader(program, shader(gl.VERTEX_SHADER, vertexSource));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragmentSource));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const attributes = ['aPosition', 'aNormal', 'aUV'].map(name => gl.getAttribLocation(program, name));
      const uniforms = Object.fromEntries(
        ['uModel', 'uView', 'uProjection', 'uTexture', 'uColor', 'uEye', 'uFinish', 'uUnlit', 'uOpacity', 'uGhost', 'uFlashPosition', 'uFlashColor']
          .map(name => [name, gl.getUniformLocation(program, name)]),
      );
      attributes.forEach(location => gl.enableVertexAttribArray(location));
      gl.uniform1i(uniforms.uTexture, 0);
      return { attributes, uniforms };
    }

    function buffer(target, values) {
      const handle = gl.createBuffer();
      gl.bindBuffer(target, handle);
      gl.bufferData(target, values, gl.STATIC_DRAW);
      return handle;
    }

    function mesh(positions, normals, uv, indices) {
      return {
        attributes: [positions, normals, uv].map(values => buffer(gl.ARRAY_BUFFER, new Float32Array(values))),
        index: buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices)),
        count: indices.length,
      };
    }

    function surface() {
      const positions = [], normals = [], uv = [], indices = [];
      return {
        quad(points, normal, tex = [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          const start = positions.length / 3;
          points.forEach((point, index) => {
            positions.push(...point);
            normals.push(...(Array.isArray(normal[0]) ? normal[index] : normal));
            uv.push(...tex[index]);
          });
          indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
        },
        upload() { return mesh(positions, normals, uv, indices); },
      };
    }

    function texture(source) {
      const result = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, result);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (source) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        if ((source.width & (source.width - 1)) === 0 && (source.height & (source.height - 1)) === 0) {
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        }
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      }
      return result;
    }

    const length = vector => Math.hypot(...vector);
    const unit = vector => vector.map(value => value / length(vector));
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const subtract = (a, b) => a.map((value, index) => value - b[index]);
    const clamp = (value, lower, upper) => Math.max(lower, Math.min(upper, value));

    function modelMatrix(x = 0, y = 0, z = 0, yaw = 0, scale = 1, pitch = 0) {
      const cosine = Math.cos(yaw) * scale;
      const sine = Math.sin(yaw) * scale;
      const s = Math.sin(pitch), c = Math.cos(pitch);
      return [cosine, 0, -sine, 0, sine * s, scale * c, cosine * s, 0, sine * c, -scale * s, cosine * c, 0, x, y, z, 1];
    }

    function lookAt(eye, center) {
      const z = unit(subtract(eye, center));
      const x = unit(cross([0, 1, 0], z));
      const y = cross(z, x);
      return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
    }

    function perspective(aspect) {
      const near = 0.12, far = 100;
      const f = 1 / Math.tan(16 * Math.PI / 180);
      return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    }

    function platform(halfSize, height, halfDepth = halfSize) {
      const item = surface();
      item.quad([[-halfSize, height, -halfDepth], [halfSize, height, -halfDepth], [halfSize, height, halfDepth], [-halfSize, height, halfDepth]], [0, 1, 0]);
      return item.upload();
    }

    function boardEdge(levels, depthOffset) {
      const item = surface();
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const outward = [[0, -1], [1, 0], [0, 1], [-1, 0]];
      for (let level = 0; level < levels.length - 1; level += 1) {
        const [lowY, lowRadius] = levels[level];
        const [highY, highRadius] = levels[level + 1];
        corners.forEach((first, index) => {
          const next = corners[(index + 1) % 4];
          const [dx, dz] = outward[index];
          const normal = unit([dx * (highY - lowY), lowRadius - highRadius, dz * (highY - lowY)]);
          const corner = ([x, z], radius, y) => [x * radius, y, z * (radius + depthOffset)];
          item.quad([corner(first, lowRadius, lowY), corner(next, lowRadius, lowY), corner(next, highRadius, highY), corner(first, highRadius, highY)], normal);
        });
      }
      return item.upload();
    }

    function lathe(profiles) {
      const item = surface();
      const steps = 96;
      for (const profile of profiles) {
        const firstY = profile[0][0], lastY = profile.at(-1)[0];
        for (let level = 0; level < profile.length - 1; level += 1) {
          const [lowY, lowRadius] = profile[level];
          const [highY, highRadius] = profile[level + 1];
          const bottomV = (lastY - lowY) / (lastY - firstY);
          const topV = (lastY - highY) / (lastY - firstY);
          const slope = unit([highY - lowY, lowRadius - highRadius]);
          for (let index = 0; index < steps; index += 1) {
            const u0 = index / steps, u1 = (index + 1) / steps;
            const a = 2 * Math.PI * u0, b = 2 * Math.PI * u1;
            const point = (angle, radius, height) => [Math.sin(angle) * radius, height, Math.cos(angle) * radius];
            const normal = angle => [Math.sin(angle) * slope[0], slope[1], Math.cos(angle) * slope[0]];
            item.quad([point(a, lowRadius, lowY), point(b, lowRadius, lowY), point(b, highRadius, highY), point(a, highRadius, highY)],
              [normal(a), normal(b), normal(b), normal(a)], [[u0, bottomV], [u1, bottomV], [u1, topV], [u0, topV]]);
          }
        }
      }
      return item.upload();
    }

    const pedestalRadius = 0.32;
    const pedestalHeight = 0.25;
    const seatRadius = 0.282;
    const woodProfile = [[0, 0], [0, 0.297], [0.007, 0.308], [0.016, pedestalRadius], [0.050, pedestalRadius], [0.056, 0.316], [0.061, 0.307]];
    const bottomRimProfile = [[0.061, 0.307], [0.067, 0.309], [0.075, 0.304], [0.082, 0.289], [0.088, 0.277]];
    const decoratedProfile = [[0.088, 0.277], [0.097, 0.274], [0.199, 0.274], [0.208, 0.278]];
    const topRimProfile = [[0.208, 0.278], [0.213, 0.286], [0.221, 0.292], [0.236, 0.292], [0.243, 0.288], [pedestalHeight, seatRadius]];

    function pedestalCap() {
      const positions = [0, pedestalHeight, 0], normals = [0, 1, 0], uv = [0.5, 0.5], indices = [];
      const steps = 96;
      for (let index = 0; index < steps; index += 1) {
        const angle = index / steps * 2 * Math.PI;
        const x = Math.sin(angle), z = Math.cos(angle);
        positions.push(x * seatRadius, pedestalHeight, z * seatRadius);
        normals.push(0, 1, 0);
        uv.push(0.5 + x * 0.5, 0.5 + z * 0.5);
        indices.push(0, 1 + index, 1 + (index + 1) % steps);
      }
      return mesh(positions, normals, uv, indices);
    }

    function lacqueredRim(bronze, color) {
      const art = document.createElement('canvas');
      art.width = bronze.width;
      art.height = bronze.height;
      const ctx = art.getContext('2d');
      ctx.drawImage(bronze, 0, 0);
      const glaze = ctx.createLinearGradient(0, 0, 0, art.height);
      for (const [offset, opacity] of [[0, 0], [0.046, 0], [0.073, 0.91], [0.28, 0.86], [0.34, 0.74], [0.39, 0], [1, 0]]) {
        glaze.addColorStop(offset, `rgba(${color.join(',')},${opacity})`);
      }
      ctx.fillStyle = glaze;
      ctx.fillRect(0, 0, art.width, art.height);
      return art;
    }

    function plaqueSurface() {
      const item = surface();
      const lowY = 0.081, highY = 0.221;
      const lowRadius = 0.316, highRadius = 0.297;
      const slope = (lowRadius - highRadius) / (highY - lowY);
      const radiusAt = y => lowRadius - (y - lowY) * slope;
      const point = (angle, y) => [Math.sin(angle) * radiusAt(y), y, Math.cos(angle) * radiusAt(y)];
      const normal = angle => unit([Math.sin(angle), slope, Math.cos(angle)]);
      const steps = 32;
      for (let index = 0; index < steps; index += 1) {
        const u0 = index / steps, u1 = (index + 1) / steps;
        const a = (u0 - 0.5) * 1.02, b = (u1 - 0.5) * 1.02;
        item.quad([point(a, lowY), point(b, lowY), point(b, highY), point(a, highY)],
          [normal(a), normal(b), normal(b), normal(a)], [[u0, 1], [u1, 1], [u1, 0], [u0, 0]]);
      }
      return item.upload();
    }

    function plaqueArt(character, colors) {
      const art = document.createElement('canvas');
      art.width = 512;
      art.height = 256;
      const ctx = art.getContext('2d');
      const fill = ctx.createLinearGradient(0, 20, 0, 235);
      fill.addColorStop(0, colors[0]);
      fill.addColorStop(1, colors[1]);
      const border = ctx.createLinearGradient(0, 17, 0, 238);
      border.addColorStop(0, '#debd78');
      border.addColorStop(0.41, '#947046');
      border.addColorStop(0.74, '#ba9759');
      border.addColorStop(1, '#755530');
      ctx.beginPath();
      ctx.moveTo(102, 26);
      ctx.quadraticCurveTo(127, 26, 147, 19);
      ctx.quadraticCurveTo(256, 5, 365, 19);
      ctx.quadraticCurveTo(385, 26, 410, 26);
      ctx.quadraticCurveTo(421, 47, 453, 61);
      ctx.lineTo(453, 192);
      ctx.quadraticCurveTo(419, 205, 410, 228);
      ctx.quadraticCurveTo(376, 227, 352, 236);
      ctx.quadraticCurveTo(256, 249, 160, 236);
      ctx.quadraticCurveTo(136, 227, 102, 228);
      ctx.quadraticCurveTo(93, 205, 59, 192);
      ctx.lineTo(59, 61);
      ctx.quadraticCurveTo(91, 47, 102, 26);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 11;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = border;
      ctx.stroke();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#eed299b0';
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 186px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.fillStyle = '#f9e6b2';
      ctx.shadowColor = '#251b12';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 3;
      ctx.fillText(character, 256, 126);
      return art;
    }

    function shadowArt() {
      const art = document.createElement('canvas');
      art.width = art.height = 128;
      const ctx = art.getContext('2d');
      const falloff = ctx.createRadialGradient(64, 64, 10, 64, 64, 63);
      falloff.addColorStop(0, '#040b09b0');
      falloff.addColorStop(0.55, '#040b0945');
      falloff.addColorStop(1, '#040b0900');
      ctx.fillStyle = falloff;
      ctx.fillRect(0, 0, 128, 128);
      return art;
    }

    function decoded(string, type) {
      const binary = atob(string);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return new type(bytes.buffer);
    }

    async function bodyAsset(data) {
      const image = new Image();
      image.src = data.texture;
      await image.decode();
      return {
        geometry: mesh(decoded(data.positions, Float32Array), decoded(data.normals, Float32Array), decoded(data.uv, Float32Array), decoded(data.indices, Uint16Array)),
        map: texture(image),
      };
    }

    const squarePoint = index => ({ x: index % 9 - 4, z: Math.floor(index / 9) - 4.5 });
    const identity = modelMatrix();
    const scene = {};
    const defaultPitch = 0.85;
    const view = { yaw: -0.15, pitch: defaultPitch, zoom: 1 };
    const goal = { ...view };
    const fitPoints = [-1, 1].flatMap(x => [-1, 1].flatMap(z => [
      [x * 4.71, -0.26, z * 5.20],
      [x * 4.71, 0, z * 5.20],
      [x * 4.55, pedestalHeight + 0.92, z * 5.05],
    ]));
    let state = {};
    let projection;
    let pendingFrame = 0;
    let intro = null;
    let haloTime = 0;

    function billboardQuad() {
      const item = surface();
      item.quad([[-1, 1, 0], [1, 1, 0], [1, -1, 0], [-1, -1, 0]], [0, 0, 1]);
      return item.upload();
    }

    const palette = {
      red: { tint: [1.33, 1.19, 1.07], plaque: ['#8d2e24', '#471c18'], rim: [209, 68, 50] },
      black: { tint: [1.14, 1.31, 1.44], plaque: ['#2b4a56', '#122c38'], rim: [90, 151, 168] },
    };

    const { attributes, uniforms } = setUpProgram();
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let boundGeometry;
    let boundMap;
    function draw(geometry, transform, color, finish = 0, map = scene.white, unlit = 0, opacity = 1, ghost = 0) {
      if (boundGeometry !== geometry) {
        geometry.attributes.forEach((handle, index) => {
          gl.bindBuffer(gl.ARRAY_BUFFER, handle);
          gl.vertexAttribPointer(attributes[index], index === 2 ? 2 : 3, gl.FLOAT, false, 0, 0);
        });
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, geometry.index);
        boundGeometry = geometry;
      }
      if (boundMap !== map) {
        gl.bindTexture(gl.TEXTURE_2D, map);
        boundMap = map;
      }
      gl.uniformMatrix4fv(uniforms.uModel, false, transform);
      gl.uniform3fv(uniforms.uColor, color);
      gl.uniform1f(uniforms.uFinish, finish);
      gl.uniform1f(uniforms.uUnlit, unlit);
      gl.uniform1f(uniforms.uOpacity, opacity);
      gl.uniform1f(uniforms.uGhost, ghost);
      gl.drawElements(gl.TRIANGLES, geometry.count, gl.UNSIGNED_SHORT, 0);
    }

    function marker(index, radius, color, opacity = 1, solid = false) {
      const { x, z } = squarePoint(index);
      draw(scene.groundSprite, modelMatrix(x, 0.021, z, 0, radius), color, 0, scene.effectMaps[solid ? 'glow' : 'ring'], 1, opacity);
    }

    function marks() {
      gl.depthMask(false);
      if (state.lastMove) {
        marker(state.lastMove.from, 0.44, [0.85, 0.66, 0.33], 0.52);
        marker(state.lastMove.to, 0.48, [0.98, 0.77, 0.39], 0.72);
      }
      const pulse = 0.5 + 0.5 * Math.sin(haloTime * 0.0042);
      if (state.selected != null) {
        marker(state.selected, 0.5 + pulse * 0.05, [1, 0.87, 0.56], 0.72 + 0.28 * pulse);
        marker(state.selected, 0.66 + pulse * 0.1, [1, 0.8, 0.45], 0.14 + 0.18 * pulse, true);
      }
      if (state.cursor != null) marker(state.cursor, 0.44, [0.65, 0.84, 0.71], 0.76);
      if (state.check != null) marker(state.check, 0.53 + pulse * 0.04, [1, 0.41, 0.31], 0.8 + 0.2 * pulse);
      if (state.warning != null) marker(state.warning, 0.49, [1, 0.54, 0.28], 0.99);
      for (const target of state.targets || []) {
        if (target.capture) marker(target.index, 0.47, [1, 0.67, 0.37]);
        else marker(target.index, 0.17, [0.96, 0.86, 0.54], 0.91, true);
      }
      gl.depthMask(true);
    }

    function drawPieces() {
      const pieces = (state.pieces || []).filter(piece => (piece.opacity ?? 1) > 0.012);
      const appearances = pieces.map(piece => {
        const theme = palette[piece.side];
        const detail = scene.bodies[piece.side][piece.type];
        const size = piece.scale ?? 1;
        const opacity = piece.opacity ?? 1;
        const y = piece.y ?? 0;
        return { piece, theme, detail, size, opacity, y, baseMatrix: modelMatrix(piece.x, y, piece.z, 0, size) };
      });
      gl.depthMask(false);
      for (const { piece, opacity, y } of appearances) {
        draw(scene.contactShadow, modelMatrix(piece.x, 0, piece.z + 0.035), [1, 1, 1], 0, scene.shadow, 1, opacity * Math.max(0.16, 1 - Math.abs(y) * 1.4));
      }
      gl.depthMask(true);
      for (const { geometry, color, polish, map, sideMaps } of scene.pedestalParts) {
        for (const { piece, opacity, baseMatrix } of appearances) {
          gl.depthMask(opacity > 0.98);
          draw(geometry, baseMatrix, color, polish, map ?? sideMaps[piece.side], 0, opacity);
        }
      }
      for (const { piece, theme, detail, size, opacity, y } of appearances) {
        gl.depthMask(opacity > 0.98);
        const { x, z, yaw = 0, pitch = 0 } = piece;
        draw(detail.geometry, modelMatrix(x, y + pedestalHeight * size, z, yaw, detail.scale * size, pitch), theme.tint, 0.024, detail.map, 0, opacity);
      }
      gl.enable(gl.CULL_FACE);
      for (const { piece, detail, size, opacity, y } of appearances) {
        gl.depthMask(opacity > 0.98);
        draw(scene.plaque, modelMatrix(piece.x, y, piece.z, projection.yaw, size), [1, 1, 1], 0, detail.plaque, 0.98, opacity);
      }
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
    }

    function drawHalo() {
      if (state.selected == null) return;
      const piece = (state.pieces || []).find(item => item.index === state.selected);
      if (!piece) return;
      const pulse = 0.5 + 0.5 * Math.sin(haloTime * 0.0042);
      const height = scene.bodies[piece.side][piece.type].scale;
      const y = (piece.y ?? 0) + pedestalHeight + height * 0.5;
      const radius = 0.62 + height * 0.34 + pulse * 0.05;
      gl.depthMask(false);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      draw(scene.billboard, modelMatrix(piece.x, y, piece.z, projection.yaw, radius, -projection.pitch),
        [1, 0.82, 0.4], 0, scene.effectMaps.glow, 1, 0.3 + 0.16 * pulse);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(true);
    }

    function drawGhosts() {
      if (!state.ghosts?.length) return;
      gl.depthMask(false);
      gl.enable(gl.CULL_FACE);
      for (const { side, type, x, y, z, yaw, pitch, scale, opacity, color } of state.ghosts) {
        const body = scene.bodies[side][type];
        const matrix = modelMatrix(x, y + pedestalHeight, z, yaw, body.scale * scale, pitch);
        draw(body.geometry, matrix, color, 0, body.map, 1, opacity, 1);
      }
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
    }

    const groundEffects = new Set(['ring', 'hoofprint', 'wheelTracks', 'wedge', 'cracks', 'seal']);
    const luminousEffects = new Set(['orb', 'flare', 'trail', 'spark']);

    function segmentMatrix({ from, to, size }) {
      const delta = [to.x - from.x, to.y - from.y, to.z - from.z];
      const span = length(delta);
      if (span < 0.002) return null;
      const up = delta.map(value => value / span);
      const right = unit(cross(Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], up));
      const depth = cross(right, up);
      return [
        ...right.map(value => value * size), 0,
        ...up.map(value => value * (span * 0.502)), 0,
        ...depth.map(value => value * size), 0,
        (to.x + from.x) * 0.5, (to.y + from.y) * 0.5, (to.z + from.z) * 0.5, 1,
      ];
    }

    function volumeMatrix(volume) {
      if (volume.kind === 'segment') return segmentMatrix(volume);
      const { x, y, z, size, rotation = [0, 0, 0], stretch = [1, 1, 1] } = volume;
      const [pitch, yaw, roll] = rotation;
      const matrix = modelMatrix(x, y, z, yaw, size, pitch);
      const sine = Math.sin(roll), cosine = Math.cos(roll);
      for (let axis = 0; axis < 3; axis += 1) {
        const right = matrix[axis], up = matrix[axis + 4];
        matrix[axis] = (right * cosine + up * sine) * stretch[0];
        matrix[axis + 4] = (-right * sine + up * cosine) * stretch[1];
        matrix[axis + 8] *= stretch[2];
      }
      return matrix;
    }

    const volumeMaterials = {
      ball: { bright: 0.49, polish: 0.37, additive: false },
      fragment: { bright: 0.075, polish: 0.24, additive: false },
      smoke: { bright: 0.02, polish: 0, additive: false },
      shock: { bright: 0.69, polish: 0.08, additive: true },
      segment: { bright: 0.80, polish: 0.09, additive: true },
      blade: { bright: 0.84, polish: 0.30, additive: true },
      shield: { bright: 0.39, polish: 0.44, additive: false },
      stamp: { bright: 0.35, polish: 0.57, additive: false },
    };

    function drawVolumes() {
      const volumes = state.volumes;
      if (!volumes?.length) return;
      gl.enable(gl.CULL_FACE);
      for (const opaque of [true, false]) {
        gl.depthMask(opaque);
        let additive = false;
        for (const volume of volumes) {
          const { kind, opacity = 1, color, size } = volume;
          const material = volumeMaterials[kind];
          if (!material || size < 0.001 || opacity < 0.009) continue;
          const solid = (kind === 'ball' || kind === 'fragment' || kind === 'stamp') && opacity >= 0.92;
          if (solid !== opaque) continue;
          const matrix = volumeMatrix(volume);
          if (!matrix) continue;
          if (material.additive !== additive) {
            additive = material.additive;
            gl.blendFuncSeparate(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          }
          draw(scene.effectMeshes[kind], matrix, color, material.polish, scene.white, material.bright, opacity);
        }
        if (additive) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
    }

    function effectMatrix(cue, ground) {
      const { x, y = 0.025, z, radius = 0.14, yaw = 0, roll = 0, stretch = [1, 1] } = cue;
      const transform = ground ? modelMatrix(x, Math.max(y, 0.025), z, yaw, radius)
        : modelMatrix(x, y, z, projection.yaw, radius, -projection.pitch);
      const twist = ground ? 0 : roll + (cue.kind === 'slash' ? Math.sin(projection.yaw - yaw) * 0.18 : 0);
      const sine = Math.sin(twist), cosine = Math.cos(twist);
      const second = ground ? 8 : 4;
      for (let axis = 0; axis < 3; axis += 1) {
        const first = transform[axis], other = transform[second + axis];
        transform[axis] = (first * cosine + other * sine) * stretch[0];
        transform[second + axis] = (-first * sine + other * cosine) * stretch[1];
      }
      return transform;
    }

    function drawEffects() {
      gl.depthMask(false);
      let additive = false;
      for (const cue of state.cues || []) {
        const { kind, opacity = 1, radius = 0.14, color = [1, 0.76, 0.39] } = cue;
        if (opacity <= 0 || radius < 0.002) continue;
        const ground = cue.plane === 'ground' || groundEffects.has(kind);
        const lit = luminousEffects.has(kind);
        if (additive !== lit) {
          gl.blendFuncSeparate(gl.SRC_ALPHA, lit ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          additive = lit;
        }
        draw(ground ? scene.groundSprite : scene.billboard, effectMatrix(cue, ground), color,
          0, scene.effectMaps[kind] || scene.effectMaps.glow, 1, opacity);
      }
      if (additive) gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(true);
    }

    function framing(focus, sine, cosine, cinemaAmount, style) {
      if (!focus) return { center: [sine * 0.52, 0.15, cosine * 0.52], points: fitPoints };
      const { from, to } = focus;
      const xs = [Math.min(from.x, to.x) - 1.00, Math.max(from.x, to.x) + 1.00];
      const zs = [Math.min(from.z, to.z) - 0.94, Math.max(from.z, to.z) + 0.94];
      const center = [(from.x + to.x) / 2 + sine * 0.19, 0.52 + cinemaAmount * style.lift, (from.z + to.z) / 2 + cosine * 0.19];
      const points = xs.flatMap(x => zs.flatMap(z => [[x, 0, z], [x, 1.80 + cinemaAmount * style.headroom, z]]));
      return { center, points };
    }

    const shotStyles = {
      cannon: { pitch: 0.33, backAngle: 0.29, lift: 0.38, headroom: 0.46, push: 0.09 },
      horse: { pitch: 0.39, backAngle: 0.39, lift: 0.34, headroom: 0.54, push: 0.11 },
      chariot: { pitch: 0.31, backAngle: 0.27, lift: 0.18, headroom: 0.10, push: 0.10 },
      elephant: { pitch: 0.43, backAngle: 0.40, lift: 0.28, headroom: 0.28, push: 0.12 },
      pawn: { pitch: 0.32, backAngle: 0.76, lift: 0.37, headroom: 0.34, push: 0.12 },
      advisor: { pitch: 0.37, backAngle: 0.78, lift: 0.32, headroom: 0.20, push: 0.15 },
      general: { pitch: 0.45, backAngle: 0.45, lift: 0.47, headroom: 0.73, push: 0.10 },
    };

    function shotAngles(cinema) {
      const style = shotStyles[cinema?.type] ?? shotStyles.cannon;
      const amount = cinema && state.focus ? clamp(cinema.amount, 0, 1) : 0;
      if (!amount) return { yaw: view.yaw, pitch: view.pitch, amount: 0, style };
      const heading = Math.atan2(cinema.to.x - cinema.from.x, cinema.to.z - cinema.from.z);
      const angleBetween = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
      let side = heading + Math.PI / 2;
      if (Math.cos(side - view.yaw) < 0) side += Math.PI;
      side += Math.sign(angleBetween(heading + Math.PI, side)) * style.backAngle;
      return { yaw: view.yaw + angleBetween(side, view.yaw) * amount, pitch: view.pitch + (style.pitch - view.pitch) * amount, amount, style };
    }

    function setFlash(light) {
      if (light) {
        gl.uniform4f(uniforms.uFlashPosition, light.x, light.y, light.z, Math.max(0.01, light.range));
        gl.uniform4f(uniforms.uFlashColor, ...light.color, clamp(light.intensity, 0, 6));
      } else {
        gl.uniform4f(uniforms.uFlashPosition, 0, 0, 0, 1);
        gl.uniform4f(uniforms.uFlashColor, 0, 0, 0, 0);
      }
    }

    function drawScene(now) {
      pendingFrame = 0;
      haloTime = now || performance.now();
      let moving = false;
      if (intro) {
        const progress = clamp((haloTime - intro.start) / intro.duration, 0, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        for (const property of ['yaw', 'pitch', 'zoom']) {
          view[property] = intro.from[property] + (intro.to[property] - intro.from[property]) * eased;
        }
        if (progress >= 1) { Object.assign(view, intro.to); intro = null; }
        else moving = true;
      } else {
        for (const property of ['yaw', 'pitch', 'zoom']) {
          const delta = goal[property] - view[property];
          moving ||= Math.abs(delta) > 0.001;
          view[property] += Math.abs(delta) > 0.001 ? delta * 0.22 : delta;
        }
      }
      const ratio = Math.min(devicePixelRatio || 1, 1.6);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width * ratio));
      const height = Math.max(1, Math.round(rect.height * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const aspect = width / height;
      const { yaw, pitch, amount, style } = shotAngles(state.cinema);
      const sine = Math.sin(yaw), cosine = Math.cos(yaw);
      const direction = [sine * Math.cos(pitch), Math.sin(pitch), cosine * Math.cos(pitch)];
      const right = [cosine, 0, -sine];
      const up = cross(direction, right);
      const { center, points } = framing(state.focus, sine, cosine, amount, style);
      const tangent = Math.tan(16 * Math.PI / 180);
      const minDistance = Math.max(state.focus ? 7.15 : 0, ...points.map(point => {
        const relative = subtract(point, center);
        const neededX = Math.abs(dot(relative, right)) / (tangent * aspect * 0.93);
        const neededY = Math.abs(dot(relative, up)) / (tangent * 0.88);
        return dot(relative, direction) + Math.max(neededX, neededY);
      }));
      const distance = minDistance * view.zoom * (1 - amount * style.push);
      const shake = (state.cinema?.shake || 0) * (state.focus ? 0.095 : 0.047);
      const time = state.cinema?.progress || 0;
      const aim = center.map((value, index) => value + shake *
        (right[index] * Math.sin(time * 271.0) + up[index] * Math.cos(time * 219.0) * 0.62));
      const eye = aim.map((value, index) => value + direction[index] * distance);
      const camera = lookAt(eye, aim);
      const lens = perspective(aspect);
      projection = { camera, lens, width: rect.width, height: rect.height, distance, yaw, pitch };
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(uniforms.uView, false, camera);
      gl.uniformMatrix4fv(uniforms.uProjection, false, lens);
      gl.uniform3fv(uniforms.uEye, eye);
      setFlash(state.light);

      draw(scene.boardShadow, identity, [1, 1, 1], 0, scene.shadow, 1);
      draw(scene.frameBody, identity, [0.16, 0.205, 0.169], 0.045);
      draw(scene.frameLip, identity, [0.52, 0.40, 0.227], 0.13);
      draw(scene.frameLine, identity, [0.63, 0.48, 0.265], 0.11);
      draw(scene.board, identity, [1.17, 1.20, 1.18], 0.018, scene.boardMap);
      marks();
      drawPieces();
      drawHalo();
      drawGhosts();
      drawVolumes();
      drawEffects();
      canvas.dataset.rendered = 'true';
      if (moving || intro || state.selected != null || state.check != null) schedule();
    }

    function schedule() {
      if (!pendingFrame) pendingFrame = requestAnimationFrame(drawScene);
    }

    function project({ x, y = 0, z }) {
      const { camera: m, lens, width, height } = projection;
      const u = m[0] * x + m[4] * y + m[8] * z + m[12];
      const v = m[1] * x + m[5] * y + m[9] * z + m[13];
      const depth = -(m[2] * x + m[6] * y + m[10] * z + m[14]);
      return { x: (1 + u * lens[0] / depth) * width / 2, y: (1 - v * lens[5] / depth) * height / 2 };
    }

    function pointerSquare(clientX, clientY) {
      if (!projection) return null;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left, y = clientY - rect.top;
      const pixels = projection.width * projection.lens[0] / (2 * projection.distance);
      const distance = point => Math.hypot(x - point.x, y - point.y);
      const nearestPoint = indexes => indexes.reduce((nearest, index) => {
        const error = distance(project(squarePoint(index)));
        return !nearest || error < nearest.error ? { index, error } : nearest;
      }, null);
      const legal = nearestPoint((state.targets || []).map(target => target.index));
      if (legal && legal.error < Math.max(8, pixels * 0.24)) return legal.index;

      let occupied = null;
      for (const piece of state.pieces || []) {
        if (piece.index == null) continue;
        const height = scene.bodies[piece.side][piece.type].scale;
        const foot = project({ ...piece, y: pedestalHeight * 0.46 });
        const head = project({ ...piece, y: pedestalHeight - 0.03 + height * 0.83 });
        const dx = head.x - foot.x, dy = head.y - foot.y;
        const t = clamp(((x - foot.x) * dx + (y - foot.y) * dy) / Math.max(1, dx * dx + dy * dy), 0, 1);
        const error = distance({ x: foot.x + dx * t, y: foot.y + dy * t });
        if (error < pixels * 0.35 && (!occupied || error < occupied.error)) occupied = { index: piece.index, error };
      }
      if (occupied) return occupied.index;
      const ground = nearestPoint(Array.from({ length: 90 }, (_, index) => index));
      return ground.error < Math.max(11, pixels * 0.49) ? ground.index : null;
    }

    scene.white = texture();
    scene.boardMap = texture(window.createXiangqiBoardTexture());
    scene.shadow = texture(shadowArt());
    const effectKinds = ['ring', 'glow', 'flare', 'dust', 'shard', 'hoofprint', 'wheelTracks', 'wedge', 'cracks', 'slash', 'guard', 'seal'];
    scene.effectMaps = Object.fromEntries(effectKinds.map(kind => [kind, texture(window.createXiangqiEffectArt(kind))]));
    scene.effectMaps.orb = scene.effectMaps.glow;
    scene.effectMaps.trail = scene.effectMaps.glow;
    scene.effectMaps.spark = scene.effectMaps.flare;
    scene.effectMeshes = Object.fromEntries(Object.entries(window.createXiangqiEffectMeshes()).map(([kind, data]) =>
      [kind, mesh(data.positions, data.normals, data.uv, data.indices)]));
    scene.board = platform(4.66, 0, 5.15);
    scene.boardShadow = platform(6.75, -0.261, 7.4);
    scene.contactShadow = platform(0.51, 0.004);
    scene.groundSprite = platform(1, 0);
    scene.billboard = billboardQuad();
    scene.frameBody = boardEdge([[-0.259, 4.61], [-0.237, 4.68], [-0.075, 4.68], [-0.034, 4.70]], 0.49);
    scene.frameLip = boardEdge([[-0.034, 4.70], [-0.017, 4.70], [0, 4.66]], 0.49);
    scene.frameLine = boardEdge([[-0.169, 4.682], [-0.157, 4.683]], 0.49);
    const pedestalArt = window.createXiangqiPedestalTextures();
    scene.pedestalParts = [
      { geometry: lathe([woodProfile]), color: [1.09, 1.06, 1.03], polish: 0.05, map: texture(pedestalArt.wood) },
      { geometry: lathe([bottomRimProfile, topRimProfile]), color: [1.02, 1.00, 0.96], polish: 0.075,
        sideMaps: { red: texture(lacqueredRim(pedestalArt.bronze, palette.red.rim)), black: texture(lacqueredRim(pedestalArt.bronze, palette.black.rim)) } },
      { geometry: lathe([decoratedProfile]), color: [1.16, 1.16, 1.14], polish: 0.078,
        sideMaps: { red: texture(pedestalArt.band.red), black: texture(pedestalArt.band.black) } },
      { geometry: pedestalCap(), color: [1.06, 1.03, 1.00], polish: 0.07,
        sideMaps: { red: texture(pedestalArt.top.red), black: texture(pedestalArt.top.black) } },
    ];
    scene.plaque = plaqueSurface();
    scene.bodies = { red: {}, black: {} };

    const assembleBodies = ({ soldier, ...others }, general) => ({ ...others, pawn: soldier, general });
    const sources = {
      red: assembleBodies(window.XIANGQI_GAME_BODIES.red, window.XIANGQI_MODELS.shuai),
      black: assembleBodies(window.XIANGQI_GAME_BODIES.black, window.XIANGQI_MODELS.jiang),
    };
    const uploads = new Map();
    const bodyScaleBoost = { horse: 1.25, chariot: 1.5 };
    await Promise.all(Object.entries(sources).flatMap(([side, types]) => Object.entries(types).map(async ([type, data]) => {
      if (!uploads.has(data)) uploads.set(data, bodyAsset(data));
      const gpu = await uploads.get(data);
      const scale = (data.recommendedScale || (side === 'black' ? 0.86 : 0.92)) * (bodyScaleBoost[type] || 1);
      const muzzle = Array.isArray(data.muzzle) ? { x: data.muzzle[0], y: data.muzzle[1], z: data.muzzle[2] } : data.muzzle;
      scene.bodies[side][type] = {
        ...gpu, scale,
        muzzle: muzzle ? { x: muzzle.x * scale, y: pedestalHeight + muzzle.y * scale, z: muzzle.z * scale } : null,
        plaque: texture(plaqueArt(window.XiangqiRules.labels[side][type], palette[side].plaque)),
      };
    })));
    new ResizeObserver(schedule).observe(canvas);

    return {
      squarePoint,
      pointerSquare,
      size: piece => scene.bodies[piece.side][piece.type].scale,
      muzzle: piece => scene.bodies[piece.side][piece.type].muzzle,
      render(nextState) { state = nextState; schedule(); },
      intro({ duration = 1900, spin = 0.85, lift = 0.42, pull = 1.85 } = {}) {
        const to = { ...goal };
        intro = {
          start: performance.now(),
          duration: Math.max(200, duration),
          from: { yaw: to.yaw - spin, pitch: clamp(to.pitch + lift, 0.53, 1.47), zoom: to.zoom * pull },
          to,
        };
        Object.assign(view, intro.from);
        schedule();
      },
      orbit(yaw, pitch) { intro = null; goal.yaw += yaw; goal.pitch = clamp(goal.pitch + pitch, 0.53, 1.47); schedule(); },
      zoom(multiplier) { intro = null; goal.zoom = clamp(goal.zoom * multiplier, 0.64, 1.5); schedule(); },
      flip() { intro = null; goal.yaw += Math.PI; schedule(); },
      top() { intro = null; goal.pitch = goal.pitch > 1.25 ? defaultPitch : 1.41; schedule(); },
      resetView() {
        intro = null;
        const turn = 2 * Math.PI;
        Object.assign(goal, { yaw: -0.15 + Math.round((view.yaw + 0.15) / turn) * turn, pitch: defaultPitch, zoom: 1 });
        schedule();
      },
    };
  };
})();

