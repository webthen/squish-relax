function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error('Shader compile error: ' + info);
  }
  return s;
}

function linkProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error('Program link error: ' + info);
  }
  return prog;
}

const PREC_HDR = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

const BG_VS = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const BG_FS = PREC_HDR + `
varying vec2 v_uv;
uniform float u_dark;
uniform float u_squeeze;
uniform float u_breath;
uniform vec2 u_pointer;
uniform float u_down;
void main() {
  vec2 p = v_uv - 0.5;
  float r = length(p);
  vec3 lightTop = vec3(0.988, 0.965, 0.930);
  vec3 lightBot = vec3(0.953, 0.914, 0.855);
  vec3 darkTop  = vec3(0.082, 0.118, 0.176);
  vec3 darkBot  = vec3(0.047, 0.071, 0.114);
  vec3 bg = mix(mix(lightBot, lightTop, v_uv.y), mix(darkBot, darkTop, v_uv.y), u_dark);

  // Warm studio radial spotlight + soft desk grain feel
  float spot = exp(-r * r * 3.1);
  bg += mix(vec3(0.025, 0.02, 0.014), vec3(0.035, 0.055, 0.085), u_dark) * spot;

  // Breathing aura ring if breathing session active
  if (u_breath > 0.001) {
    float ringR = 0.36 + 0.09 * u_breath;
    float ring = exp(-pow((r - ringR) * 28.0, 2.0));
    vec3 auraCol = mix(vec3(0.89, 0.63, 0.45), vec3(0.55, 0.78, 0.98), u_dark);
    bg += auraCol * ring * (0.22 + 0.25 * u_breath);
  }

  // Subtle ambient contact shadow under centered toy
  vec2 sp = p * vec2(1.0, 1.05) + vec2(0.0, 0.045);
  float sr = length(sp);
  float shadow = exp(-sr * sr * (7.2 - 1.4 * u_squeeze)) * mix(0.11, 0.28, u_dark);
  bg *= (1.0 - shadow);

  gl_FragColor = vec4(bg, 1.0);
}
`;

const SQUISH_VS = `
attribute vec2 a_pos;
attribute vec2 a_uv;
attribute float a_dent;
attribute vec2 a_norm;

uniform vec2 u_scale;
uniform vec2 u_offset;

varying vec2 v_uv;
varying float v_dent;
varying vec2 v_norm;
varying vec2 v_world;

void main() {
  vec2 pos = a_pos * u_scale + u_offset;
  v_uv = a_uv;
  v_dent = a_dent;
  v_norm = a_norm;
  v_world = a_pos;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const SQUISH_FS = PREC_HDR + `
varying vec2 v_uv;
varying float v_dent;
varying vec2 v_norm;
varying vec2 v_world;

uniform int u_toy;
uniform float u_dark;
uniform float u_time;
uniform vec2 u_swirl;
uniform vec2 u_pointer;
uniform float u_down;

float sdEllipse(vec2 p, vec2 ab) {
  vec2 q = p / ab;
  return (length(q) - 1.0) * min(ab.x, ab.y);
}

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  // Centered coordinates in [-1, 1] inside UV
  vec2 p = v_uv * 2.0 - 1.0;
  float edge = 0.012;

  float dMain = 1.0;
  vec3 albedo = vec3(1.0);
  float domeHeight = 0.0;
  float glossPower = 36.0;
  float glossStr = 0.45;
  float padGlow = 0.0;
  float extraAlpha = 1.0;
  vec2 baseGrad = vec2(0.0);

  if (u_toy == 0) {
    // === 0: STRAWBERRY PAW SQUISH ===
    // Soft plump paw contour merging main palm + 4 toe arcs
    float palm = sdEllipse(p - vec2(0.0, -0.14), vec2(0.68, 0.52));
    float t1 = sdEllipse(p - vec2(-0.54, 0.24), vec2(0.22, 0.24));
    float t2 = sdEllipse(p - vec2(-0.19, 0.44), vec2(0.22, 0.25));
    float t3 = sdEllipse(p - vec2(0.19, 0.44), vec2(0.22, 0.25));
    float t4 = sdEllipse(p - vec2(0.54, 0.24), vec2(0.22, 0.24));
    float toes = min(min(t1, t2), min(t3, t4));
    dMain = smin(palm, toes, 0.18);

    // Cream mochi-silicone base
    vec3 creamBase = vec3(0.996, 0.968, 0.922);
    vec3 creamShade = vec3(0.935, 0.858, 0.785);
    domeHeight = clamp(-dMain * 2.4, 0.0, 1.0);
    albedo = mix(creamShade, creamBase, smoothstep(0.0, 0.7, domeHeight));

    // Pink strawberry pads
    float mp = sdEllipse(p - vec2(0.0, -0.20), vec2(0.36, 0.25));
    float b1 = sdEllipse(p - vec2(-0.48, 0.20), vec2(0.115, 0.14));
    float b2 = sdEllipse(p - vec2(-0.17, 0.40), vec2(0.115, 0.15));
    float b3 = sdEllipse(p - vec2(0.17, 0.40), vec2(0.115, 0.15));
    float b4 = sdEllipse(p - vec2(0.48, 0.20), vec2(0.115, 0.14));
    float pinkDist = min(mp, min(min(b1, b2), min(b3, b4)));
    float pinkMask = 1.0 - smoothstep(-0.015, 0.015, pinkDist);

    vec3 pinkCore = vec3(0.985, 0.56, 0.67);
    vec3 pinkEdge = vec3(0.955, 0.72, 0.79);
    float pinkDome = clamp(-pinkDist * 4.5, 0.0, 1.0);
    vec3 pinkCol = mix(pinkEdge, pinkCore, smoothstep(0.0, 0.75, pinkDome));
    albedo = mix(albedo, pinkCol, pinkMask);
    domeHeight = mix(domeHeight, domeHeight + 0.25 * pinkDome, pinkMask);

    // Soft powdered silicone grain
    float grain = (hash21(v_uv * 280.0) - 0.5) * 0.018;
    albedo += grain;
    padGlow = pinkMask;
    glossPower = mix(18.0, 42.0, pinkMask);
    glossStr = mix(0.22, 0.52, pinkMask);

  } else if (u_toy == 1) {
    // === 1: CARAMEL PUDDING ===
    // Tapered soft trapezium pudding dome
    vec2 q = p;
    float taper = 1.0 + q.y * 0.23;
    vec2 pq = vec2(q.x * taper, q.y + 0.06);
    dMain = sdRoundBox(pq, vec2(0.66, 0.56), 0.26);

    domeHeight = clamp(-dMain * 2.1, 0.0, 1.0);
    vec3 custardTop = vec3(1.0, 0.89, 0.46);
    vec3 custardBot = vec3(0.96, 0.68, 0.22);
    albedo = mix(custardBot, custardTop, smoothstep(-0.55, 0.45, p.y));

    // Caramel sauce crown with wavy syrup drips
    float wave = 0.065 * sin(p.x * 13.0 + 0.4) + 0.03 * cos(p.x * 23.0);
    float crownEdge = (p.y - 0.16) + wave;
    float sauceMask = smoothstep(-0.03, 0.03, crownEdge);
    vec3 caramelCol = mix(vec3(0.55, 0.25, 0.09), vec3(0.36, 0.15, 0.05), smoothstep(0.15, 0.6, p.y));
    albedo = mix(albedo, caramelCol, sauceMask);
    domeHeight += sauceMask * 0.08;
    glossPower = 72.0;
    glossStr = 0.78;
    padGlow = 0.35;

  } else {
    // === 2: FROSTED GALAXY SLIME POUCH ===
    dMain = sdRoundBox(p, vec2(0.68, 0.74), 0.16);
    domeHeight = clamp(-dMain * 2.2, 0.0, 1.0);

    // Pouch outer frosted plastic rim (heat seal border)
    float innerSlime = sdRoundBox(p, vec2(0.58, 0.64), 0.11);
    float sealRim = smoothstep(-0.02, 0.02, innerSlime);

    // Swirling pastel slime coordinates
    vec2 sw = p * 1.15 - u_swirl * 1.8;
    float swirlWave = sin(sw.x * 3.4 + cos(sw.y * 2.8 + u_time * 0.5)) * 0.5 + 0.5;
    vec3 cAqua = vec3(0.64, 0.91, 0.94);
    vec3 cLav  = vec3(0.79, 0.71, 0.98);
    vec3 cRose = vec3(0.97, 0.73, 0.88);
    vec3 slime = mix(mix(cAqua, cLav, smoothstep(-0.7, 0.7, sw.x)), cRose, swirlWave * 0.65);

    // Holo sparkles drifting inside pouch
    vec2 grid = fract((v_uv - u_swirl * 0.35) * 14.0) - 0.5;
    vec2 cell = floor((v_uv - u_swirl * 0.35) * 14.0);
    float rnd = hash21(cell);
    float spSize = rnd > 0.76 ? 0.18 * (0.65 + 0.35 * sin(u_time * 3.2 + rnd * 20.0)) : 0.0;
    float sparkle = 1.0 - smoothstep(0.0, max(0.001, spSize), length(grid));
    slime += vec3(1.0, 0.98, 0.95) * sparkle * 0.75 * (1.0 - sealRim);

    // Heat-seal zip line near top of pouch
    float zipLine = exp(-pow((p.y - 0.54) * 52.0, 2.0)) * (1.0 - sealRim * 0.3);
    vec3 rimCol = mix(vec3(0.93, 0.96, 0.99), vec3(0.75, 0.82, 0.91), u_dark);

    albedo = mix(slime, rimCol, sealRim * 0.72);
    albedo = mix(albedo, vec3(1.0), zipLine * 0.48);

    // Diagonal glossy cellophane streak
    float streak = exp(-pow(((p.x * 0.82 + p.y * 0.56) + 0.25) * 8.5, 2.0)) * (1.0 - sealRim * 0.7);
    albedo += vec3(0.16) * streak;
    glossPower = 54.0;
    glossStr = 0.68;
    padGlow = 0.45 * (1.0 - sealRim);
  }

  float alpha = (1.0 - smoothstep(-edge, edge, dMain)) * extraAlpha;
  if (alpha < 0.003) discard;

  // Combine outward convex dome slope normal + dynamic fingertip physics normal (v_norm)
  vec2 domeN = vec2(p.x, p.y) * smoothstep(0.6, 0.0, domeHeight) * 0.55;
  vec3 N = normalize(vec3(domeN + v_norm * 1.45, 0.92));

  vec3 L = normalize(vec3(-0.36, 0.55, 0.78));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 H = normalize(L + V);

  float NdotL = max(dot(N, L), 0.0);
  float wrapDiff = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
  float spec = pow(max(dot(N, H), 0.0), glossPower) * glossStr;

  // Ambient occlusion inside finger dent + subsurface warmth around squeezed rim
  float dentVal = clamp(-v_dent, 0.0, 1.0);
  float bulgeVal = clamp(v_dent, 0.0, 1.0);
  float dentAO = 1.0 - 0.28 * dentVal;
  float fresnel = pow(1.0 - max(N.z, 0.0), 2.5);

  vec3 lightCol = albedo * (0.42 + 0.64 * wrapDiff) * dentAO;
  // Subsurface glow when squished or near pink/jelly edge
  vec3 sssTint = mix(vec3(1.0, 0.85, 0.78), vec3(1.0, 0.68, 0.76), padGlow);
  lightCol += sssTint * (fresnel * 0.16 + bulgeVal * 0.12 + dentVal * 0.09);
  lightCol += vec3(1.0, 0.99, 0.97) * spec;

  // Night mode cozy ambient dim
  lightCol *= mix(1.0, 0.84, u_dark);

  gl_FragColor = vec4(lightCol * alpha, alpha);
}
`;

const BUBBLE_VS = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
uniform vec4 u_rect;
void main() {
  v_uv = a_uv;
  vec2 pos = u_rect.xy + (a_uv * 2.0 - 1.0) * u_rect.zw;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const BUBBLE_FS = PREC_HDR + `
varying vec2 v_uv;
uniform float u_popped;
uniform float u_press;
uniform float u_popAge;
uniform float u_inflate;
uniform float u_dark;

void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  float scaleR = mix(0.25, 1.0, u_inflate);
  float rr = r / scaleR;
  if (rr > 1.0) discard;

  if (u_popped < 0.5) {
    // Intact glossy dome
    float edge = 1.0 - smoothstep(0.92, 1.0, rr);
    float z = sqrt(max(0.0, 1.0 - rr * rr));
    // Press inward dimple when finger slides on top
    float dimple = exp(-rr * rr * 3.8) * u_press * 0.85;
    vec3 N = normalize(vec3(p.x * (1.0 - dimple * 1.4), p.y * (1.0 - dimple * 1.4), max(0.15, z - dimple)));
    vec3 L = normalize(vec3(-0.4, 0.58, 0.72));
    vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
    float diff = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
    float spec = pow(max(dot(N, H), 0.0), 42.0) * 0.9;
    float rim = pow(1.0 - max(N.z, 0.0), 2.2);

    vec3 baseLight = mix(vec3(0.78, 0.89, 0.98), vec3(0.35, 0.50, 0.66), u_dark);
    vec3 col = baseLight * (0.68 + 0.35 * diff) + vec3(0.95, 0.99, 1.0) * (spec + rim * 0.32);
    float a = edge * mix(0.82, 0.96, rim + spec * 0.5);
    gl_FragColor = vec4(col * a, a);
  } else {
    // Popped crinkled flat ring + expanding burst wave
    float edge = 1.0 - smoothstep(0.88, 0.98, rr);
    float ring = exp(-pow((rr - 0.72) * 8.0, 2.0)) * 0.25;
    float burstR = mix(0.35, 0.98, u_popAge);
    float burst = exp(-pow((rr - burstR) * 14.0, 2.0)) * (1.0 - u_popAge);

    vec3 flatCol = mix(vec3(0.75, 0.83, 0.90), vec3(0.24, 0.32, 0.42), u_dark);
    vec3 col = flatCol * (0.75 + ring) + vec3(1.0) * burst * 0.9;
    float a = edge * (0.34 + ring * 0.5) + burst * 0.75;
    gl_FragColor = vec4(col * a, a);
  }
}
`;

const TRAY_FS = PREC_HDR + `
varying vec2 v_uv;
uniform float u_dark;
void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  vec2 q = abs(p) - vec2(0.88, 0.91) + 0.12;
  float d = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - 0.12;
  float alpha = 1.0 - smoothstep(-0.015, 0.015, d);
  if (alpha < 0.005) discard;
  vec3 tray = mix(vec3(0.89, 0.94, 0.98), vec3(0.16, 0.22, 0.31), u_dark);
  float rim = exp(-abs(d) * 55.0);
  tray += mix(vec3(0.06), vec3(0.08), u_dark) * rim;
  gl_FragColor = vec4(tray * alpha, alpha);
}
`;

class SquishGLRenderer {
  constructor(canvas) {
    const opts = { alpha: true, antialias: true, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true };
    const gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    if (!gl) throw new Error('WebGL not supported');
    this.gl = gl;
    this.canvas = canvas;

    this.bgProg = linkProgram(gl, BG_VS, BG_FS);
    this.squishProg = linkProgram(gl, SQUISH_VS, SQUISH_FS);
    this.bubbleProg = linkProgram(gl, BUBBLE_VS, BUBBLE_FS);
    this.trayProg = linkProgram(gl, BG_VS, TRAY_FS);

    this.bgLoc = {
      a_pos: gl.getAttribLocation(this.bgProg, 'a_pos'),
      u_dark: gl.getUniformLocation(this.bgProg, 'u_dark'),
      u_squeeze: gl.getUniformLocation(this.bgProg, 'u_squeeze'),
      u_breath: gl.getUniformLocation(this.bgProg, 'u_breath'),
      u_pointer: gl.getUniformLocation(this.bgProg, 'u_pointer'),
      u_down: gl.getUniformLocation(this.bgProg, 'u_down'),
    };
    this.trayLoc = {
      a_pos: gl.getAttribLocation(this.trayProg, 'a_pos'),
      u_dark: gl.getUniformLocation(this.trayProg, 'u_dark'),
    };
    this.bubbleLoc = {
      a_uv: gl.getAttribLocation(this.bubbleProg, 'a_uv'),
      u_rect: gl.getUniformLocation(this.bubbleProg, 'u_rect'),
      u_popped: gl.getUniformLocation(this.bubbleProg, 'u_popped'),
      u_press: gl.getUniformLocation(this.bubbleProg, 'u_press'),
      u_popAge: gl.getUniformLocation(this.bubbleProg, 'u_popAge'),
      u_inflate: gl.getUniformLocation(this.bubbleProg, 'u_inflate'),
      u_dark: gl.getUniformLocation(this.bubbleProg, 'u_dark'),
    };
    this.squishLoc = {
      a_pos: gl.getAttribLocation(this.squishProg, 'a_pos'),
      a_uv: gl.getAttribLocation(this.squishProg, 'a_uv'),
      a_dent: gl.getAttribLocation(this.squishProg, 'a_dent'),
      a_norm: gl.getAttribLocation(this.squishProg, 'a_norm'),
      u_scale: gl.getUniformLocation(this.squishProg, 'u_scale'),
      u_offset: gl.getUniformLocation(this.squishProg, 'u_offset'),
      u_toy: gl.getUniformLocation(this.squishProg, 'u_toy'),
      u_dark: gl.getUniformLocation(this.squishProg, 'u_dark'),
      u_time: gl.getUniformLocation(this.squishProg, 'u_time'),
      u_swirl: gl.getUniformLocation(this.squishProg, 'u_swirl'),
      u_pointer: gl.getUniformLocation(this.squishProg, 'u_pointer'),
      u_down: gl.getUniformLocation(this.squishProg, 'u_down'),
    };

    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);

    this.meshVbo = gl.createBuffer();
    this.meshIbo = gl.createBuffer();
    this.indicesUploaded = false;

    // Bubble unit quad buffer: [uv.x, uv.y] -> mapped via u_rect
    this.unitQuadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.unitQuadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
      gl.STATIC_DRAW
    );

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  _bindBg(prog, posLoc) {
    const gl = this.gl;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
  }

  renderFrame(state) {
    const gl = this.gl;
    const { width, height, dark, toy, mesh, bubbleField, pointer, time, breathAmount } = state;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. Background + dynamic shadow + breathing ring
    const bl = this.bgLoc;
    this._bindBg(this.bgProg, bl.a_pos);
    gl.uniform1f(bl.u_dark, dark ? 1 : 0);
    gl.uniform1f(bl.u_squeeze, mesh ? mesh.squeezeEnergy : 0);
    gl.uniform1f(bl.u_breath, breathAmount || 0);
    gl.uniform2f(bl.u_pointer, pointer ? pointer.x : 0, pointer ? pointer.y : 0);
    gl.uniform1f(bl.u_down, pointer && pointer.down ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    const scale = getToyScale(width, height);
    const scaleX = scale.x;
    const scaleY = scale.y;

    if (toy.mode === 'bubble' && bubbleField) {
      // 2a. Bubble Wrap Tray
      this._bindBg(this.trayProg, this.trayLoc.a_pos);
      gl.uniform1f(this.trayLoc.u_dark, dark ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // 2b. 30 3D Bubble Domes
      const ul = this.bubbleLoc;
      gl.useProgram(this.bubbleProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.unitQuadBuf);
      gl.enableVertexAttribArray(ul.a_uv);
      gl.vertexAttribPointer(ul.a_uv, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1f(ul.u_dark, dark ? 1 : 0);

      for (const b of bubbleField.bubbles) {
        gl.uniform4f(ul.u_rect, b.cx * scaleX, b.cy * scaleY, b.radius * scaleX, b.radius * scaleY);
        gl.uniform1f(ul.u_popped, b.popped ? 1 : 0);
        gl.uniform1f(ul.u_press, b.press);
        gl.uniform1f(ul.u_popAge, b.popAge);
        gl.uniform1f(ul.u_inflate, b.inflate);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      gl.disableVertexAttribArray(ul.a_uv);
      return;
    }

    // 2c. Soft-Body Deformable Squish Mesh
    const sl = this.squishLoc;
    gl.useProgram(this.squishProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshVbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.verts, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIbo);
    if (!this.indicesUploaded) {
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
      this.indicesUploaded = true;
    }

    const stride = 7 * 4;
    gl.enableVertexAttribArray(sl.a_pos);
    gl.vertexAttribPointer(sl.a_pos, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(sl.a_uv);
    gl.vertexAttribPointer(sl.a_uv, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(sl.a_dent);
    gl.vertexAttribPointer(sl.a_dent, 1, gl.FLOAT, false, stride, 16);
    gl.enableVertexAttribArray(sl.a_norm);
    gl.vertexAttribPointer(sl.a_norm, 2, gl.FLOAT, false, stride, 20);

    gl.uniform2f(sl.u_scale, scaleX, scaleY);
    gl.uniform2f(sl.u_offset, 0, 0);
    gl.uniform1i(sl.u_toy, toy.typeIndex || 0);
    gl.uniform1f(sl.u_dark, dark ? 1 : 0);
    gl.uniform1f(sl.u_time, time || 0);
    gl.uniform2f(sl.u_swirl, mesh.swirlX, mesh.swirlY);
    gl.uniform2f(sl.u_pointer, pointer ? pointer.x : 0, pointer ? pointer.y : 0);
    gl.uniform1f(sl.u_down, pointer && pointer.down ? 1 : 0);

    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);

    gl.disableVertexAttribArray(sl.a_pos);
    gl.disableVertexAttribArray(sl.a_uv);
    gl.disableVertexAttribArray(sl.a_dent);
    gl.disableVertexAttribArray(sl.a_norm);
  }

  destroy() {
    const gl = this.gl;
    gl.deleteBuffer(this.quadBuf);
    gl.deleteBuffer(this.meshVbo);
    gl.deleteBuffer(this.meshIbo);
    gl.deleteBuffer(this.unitQuadBuf);
    gl.deleteProgram(this.bgProg);
    gl.deleteProgram(this.squishProg);
    gl.deleteProgram(this.bubbleProg);
    gl.deleteProgram(this.trayProg);
  }
}

function getToyScale(width, height) {
  const aspect = width / Math.max(1, height);
  return {
    x: aspect < 1 ? 0.86 : 0.86 / aspect,
    y: aspect < 1 ? 0.86 * aspect : 0.86,
  };
}

module.exports = { SquishGLRenderer, getToyScale };
