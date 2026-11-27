const NX = 32;
const NY = 32;

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

class SquishMesh {
  constructor() {
    this.nx = NX;
    this.ny = NY;
    this.count = (NX + 1) * (NY + 1);
    this.x0 = new Float32Array(this.count);
    this.y0 = new Float32Array(this.count);
    this.dx = new Float32Array(this.count);
    this.dy = new Float32Array(this.count);
    this.vx = new Float32Array(this.count);
    this.vy = new Float32Array(this.count);
    this.z = new Float32Array(this.count);
    this.vz = new Float32Array(this.count);
    this.nxArr = new Float32Array(this.count);
    this.nyArr = new Float32Array(this.count);
    this.nzArr = new Float32Array(this.count);

    // Interleaved GPU vertex buffer: [x, y, u, v, z, nx, ny] = 7 floats per vertex
    this.verts = new Float32Array(this.count * 7);
    this.indices = new Uint16Array(NX * NY * 6);

    let p = 0;
    for (let j = 0; j <= NY; j++) {
      const v = j / NY;
      const y = v * 2 - 1;
      for (let i = 0; i <= NX; i++) {
        const u = i / NX;
        const x = u * 2 - 1;
        this.x0[p] = x;
        this.y0[p] = y;
        p++;
      }
    }

    let k = 0;
    const stride = NX + 1;
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const a = j * stride + i;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        this.indices[k++] = a;
        this.indices[k++] = c;
        this.indices[k++] = b;
        this.indices[k++] = b;
        this.indices[k++] = c;
        this.indices[k++] = d;
      }
    }

    this.swirlX = 0;
    this.swirlY = 0;
    this.squeezeEnergy = 0;
    this.motionEnergy = 0;
    this.wasDeepPress = false;
    this.reset();
  }

  reset() {
    this.dx.fill(0);
    this.dy.fill(0);
    this.vx.fill(0);
    this.vy.fill(0);
    this.z.fill(0);
    this.vz.fill(0);
    this.nxArr.fill(0);
    this.nyArr.fill(0);
    this.nzArr.fill(1);
    this.swirlX = 0;
    this.swirlY = 0;
    this.squeezeEnergy = 0;
    this.motionEnergy = 0;
    this.wasDeepPress = false;
    this._packVertices();
  }

  step(dt, toy, pointer, breathForce = 0) {
    const subSteps = 2;
    const h = Math.min(dt, 0.04) / subSteps;
    const kLat = toy.spring || 22;
    const dLat = toy.damp || 6.0;
    const kDep = toy.depthSpring || 18;
    const dDep = toy.depthDamp || 6.0;
    const bulgeRatio = toy.bulgeRatio || 0.42;
    const dragPull = toy.dragPull || 0.38;

    const active = pointer && pointer.down;
    const px = active ? pointer.x : 0;
    const py = active ? pointer.y : 0;
    const pForce = active ? clamp(pointer.force || 0.85, 0.2, 1.35) : 0;
    const pMoveX = active ? clamp(pointer.moveX || 0, -0.35, 0.35) : 0;
    const pMoveY = active ? clamp(pointer.moveY || 0, -0.35, 0.35) : 0;

    if (active) {
      this.swirlX = this.swirlX * 0.96 + pMoveX * 0.4;
      this.swirlY = this.swirlY * 0.96 + pMoveY * 0.4;
    } else {
      this.swirlX *= 0.985;
      this.swirlY *= 0.985;
    }

    let maxDent = 0;
    let totalSpeed = 0;
    const sigma2 = 0.085; // Finger pad width squared

    for (let s = 0; s < subSteps; s++) {
      for (let i = 0; i < this.count; i++) {
        const x0 = this.x0[i];
        const y0 = this.y0[i];

        // Gentle spring back to rest
        let ax = -kLat * this.dx[i] - dLat * this.vx[i];
        let ay = -kLat * this.dy[i] - dLat * this.vy[i];
        let az = -kDep * this.z[i] - dDep * this.vz[i];

        // Neighbor coupling for pudding wobble / smooth membrane continuity
        const col = i % (NX + 1);
        const row = (i / (NX + 1)) | 0;
        if (col > 0 && col < NX && row > 0 && row < NY) {
          const avgZ = (this.z[i - 1] + this.z[i + 1] + this.z[i - NX - 1] + this.z[i + NX + 1]) * 0.25;
          const avgDx = (this.dx[i - 1] + this.dx[i + 1] + this.dx[i - NX - 1] + this.dx[i + NX + 1]) * 0.25;
          const avgDy = (this.dy[i - 1] + this.dy[i + 1] + this.dy[i - NX - 1] + this.dy[i + NX + 1]) * 0.25;
          az += (avgZ - this.z[i]) * (kDep * 1.45);
          ax += (avgDx - this.dx[i]) * (kLat * 1.15);
          ay += (avgDy - this.dy[i]) * (kLat * 1.15);
        }

        // Breathing exercise subtle pulse if active
        if (breathForce > 0) {
          const r2Center = x0 * x0 + y0 * y0;
          const centerW = Math.exp(-r2Center * 1.8);
          az -= breathForce * 6.5 * centerW;
          ax += x0 * breathForce * 1.6 * centerW;
          ay += y0 * breathForce * 1.6 * centerW;
        }

        if (active) {
          const rx = x0 + this.dx[i] * 0.5 - px;
          const ry = y0 + this.dy[i] * 0.5 - py;
          const r2 = rx * rx + ry * ry;
          const dentW = Math.exp(-r2 / sigma2);
          const ringW = Math.exp(-Math.pow(Math.sqrt(r2) - 0.42, 2) / 0.06);

          // Press inward at fingertip, bulge gently around perimeter
          const targetDent = -0.82 * pForce * dentW + 0.34 * bulgeRatio * pForce * ringW;
          const pushGain = 48.0 * dentW + 20.0 * ringW;
          az += (targetDent - this.z[i]) * pushGain;

          // Radial outward squash displacement (volume preservation feel)
          const invR = 1 / Math.max(0.06, Math.sqrt(r2));
          const radSquash = 0.26 * bulgeRatio * pForce * ringW;
          ax += rx * invR * radSquash * 32.0;
          ay += ry * invR * radSquash * 32.0;

          // Tangential pull along finger drag
          ax += pMoveX * dragPull * dentW * 68.0;
          ay += pMoveY * dragPull * dentW * 68.0;
        }

        this.vx[i] += ax * h;
        this.vy[i] += ay * h;
        this.vz[i] += az * h;
        this.dx[i] = clamp(this.dx[i] + this.vx[i] * h, -0.42, 0.42);
        this.dy[i] = clamp(this.dy[i] + this.vy[i] * h, -0.42, 0.42);
        this.z[i] = clamp(this.z[i] + this.vz[i] * h, -1.0, 0.65);

        if (s === subSteps - 1) {
          const dent = Math.max(0, -this.z[i]);
          if (dent > maxDent) maxDent = dent;
          totalSpeed += Math.hypot(this.vx[i], this.vy[i]) + Math.abs(this.vz[i]);
        }
      }
    }

    // Recompute smooth normal field from heightfield z
    const cellStep = 2 / NX;
    const stride = NX + 1;
    for (let j = 0; j <= NY; j++) {
      const jm = Math.max(0, j - 1);
      const jp = Math.min(NY, j + 1);
      for (let i = 0; i <= NX; i++) {
        const im = Math.max(0, i - 1);
        const ip = Math.min(NX, i + 1);
        const idx = j * stride + i;
        const dzdx = (this.z[j * stride + ip] - this.z[j * stride + im]) / ((ip - im) * cellStep);
        const dzdy = (this.z[jp * stride + i] - this.z[jm * stride + i]) / ((jp - jm) * cellStep);
        const sx = -dzdx * 0.48;
        const sy = -dzdy * 0.48;
        const len = Math.hypot(sx, sy, 1);
        this.nxArr[idx] = sx / len;
        this.nyArr[idx] = sy / len;
        this.nzArr[idx] = 1 / len;
      }
    }

    this._packVertices();

    this.squeezeEnergy = clamp(maxDent * 1.35);
    this.motionEnergy = clamp((totalSpeed / this.count) * 1.4);

    let squishedEvent = false;
    if (active && maxDent > 0.36 && !this.wasDeepPress) {
      this.wasDeepPress = true;
      squishedEvent = true;
    } else if (!active || maxDent < 0.16) {
      this.wasDeepPress = false;
    }
    return { squishedEvent, maxDent };
  }

  _packVertices() {
    const out = this.verts;
    for (let i = 0; i < this.count; i++) {
      const base = i * 7;
      out[base] = this.x0[i] + this.dx[i];
      out[base + 1] = this.y0[i] + this.dy[i];
      out[base + 2] = (this.x0[i] + 1) * 0.5;
      out[base + 3] = (this.y0[i] + 1) * 0.5;
      out[base + 4] = this.z[i];
      out[base + 5] = this.nxArr[i];
      out[base + 6] = this.nyArr[i];
    }
  }
}

class BubbleField {
  constructor() {
    this.cols = 5;
    this.rows = 6;
    this.bubbles = [];
    this.refillTimer = 0;
    this.reset();
  }

  reset() {
    this.bubbles = [];
    this.refillTimer = 0;
    const cols = this.cols;
    const rows = this.rows;
    const spanX = 1.46;
    const spanY = 1.56;
    const dx = spanX / (cols - 0.5);
    const dy = spanY / (rows - 1);
    const radius = Math.min(dx, dy) * 0.44;
    for (let r = 0; r < rows; r++) {
      const rowOffset = (r % 2 === 1 ? 0.5 : 0) * dx - 0.25 * dx;
      for (let c = 0; c < cols; c++) {
        const cx = -spanX * 0.5 + c * dx + rowOffset;
        const cy = -spanY * 0.5 + r * dy;
        this.bubbles.push({
          cx,
          cy,
          radius,
          popped: false,
          press: 0,
          popAge: 0,
          inflate: 0,
        });
      }
    }
  }

  intactCount() {
    let n = 0;
    for (const b of this.bubbles) if (!b.popped) n++;
    return n;
  }

  step(dt, pointer) {
    const active = pointer && pointer.down;
    const px = active ? pointer.x : 99;
    const py = active ? pointer.y : 99;
    let poppedNow = 0;
    let popX = 0;
    let popY = 0;
    let anyPressed = false;

    for (const b of this.bubbles) {
      if (b.inflate < 1) {
        b.inflate = Math.min(1, b.inflate + dt * 4.5);
      }
      if (b.popped) {
        if (b.popAge < 1) {
          b.popAge = Math.min(1, b.popAge + dt * 3.2);
        }
        continue;
      }
      const d = Math.hypot(px - b.cx, py - b.cy);
      if (active && d < b.radius * 1.18) {
        anyPressed = true;
        const target = clamp((1 - d / (b.radius * 1.25)) * 1.35);
        b.press = Math.min(1, b.press + Math.max(dt * 12, target * 0.7));
        if (b.press >= 0.42) {
          b.popped = true;
          b.press = 1;
          b.popAge = 0.01;
          poppedNow++;
          popX = b.cx;
          popY = b.cy;
        }
      } else {
        b.press = Math.max(0, b.press - dt * 5.0);
      }
    }

    let autoReset = false;
    if (this.intactCount() === 0) {
      this.refillTimer += dt;
      if (this.refillTimer > 0.65) {
        this.reset();
        autoReset = true;
      }
    } else {
      this.refillTimer = 0;
    }

    return { poppedNow, popX, popY, anyPressed, autoReset };
  }
}

module.exports = {
  SquishMesh,
  BubbleField,
};
