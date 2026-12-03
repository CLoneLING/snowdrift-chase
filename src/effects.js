// 特效：漫天飞雪 / 漂移拖尾 / 车辙 / 爆炸粒子 / 冒烟 / 冲击波
import * as THREE from 'three';
import { CFG } from './config.js?v=2';
import { rand, clamp } from './utils.js';

// ---- 飞雪（Points + 自定义 shader，随相机平铺） ----
export class Snow {
  constructor(scene, count = 1400) {
    this.count = count;
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    this.box = { x: 170, y: 90, z: 170 };
    for (let i = 0; i < count; i++) {
      pos[i * 3] = rand(-this.box.x / 2, this.box.x / 2);
      pos[i * 3 + 1] = rand(0, this.box.y);
      pos[i * 3 + 2] = rand(-this.box.z / 2, this.box.z / 2);
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector3() },
        uBox: { value: new THREE.Vector3(this.box.x, this.box.y, this.box.z) },
      },
      vertexShader: `
        attribute float aSeed;
        uniform float uTime; uniform vec3 uCenter; uniform vec3 uBox;
        varying float vA;
        void main(){
          vec3 p = position;
          float sp = 6.0 + aSeed * 7.0;
          p.y = mod(p.y - uTime * sp, uBox.y);
          p.x += sin(uTime * (0.6 + aSeed) + aSeed * 40.0) * 3.0 + uTime * 2.5;
          p.z += cos(uTime * (0.5 + aSeed) + aSeed * 30.0) * 2.0;
          // 相对相机中心平铺
          vec3 rel = p - uBox * 0.5;
          rel = mod(rel - uCenter + uBox * 0.5, uBox) - uBox * 0.5;
          vec4 mv = viewMatrix * vec4(rel + uCenter, 1.0);
          gl_Position = projectionMatrix * mv;
          float sz = (aSeed > 0.85) ? 5.0 : 3.0;
          gl_PointSize = min(sz * (140.0 / max(1.0, -mv.z)), 9.0);
          vA = 0.35 + aSeed * 0.55;
        }`,
      fragmentShader: `
        varying float vA;
        void main(){
          vec2 c = gl_PointCoord - 0.5;
          if (dot(c,c) > 0.25) discard;
          gl_FragColor = vec4(0.92, 0.95, 1.0, vA);
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    scene.add(this.points);
    this.mat = mat;
  }
  update(dt, camTarget) {
    this.mat.uniforms.uTime.value += dt;
    this.mat.uniforms.uCenter.value.set(camTarget.x, 30, camTarget.z);
  }
}

// ---- 漂移拖尾光带（玩家） ----
export class DriftTrail {
  constructor(scene, max = 90) {
    this.max = max;
    this.pts = [];   // {x,z,t}
    const geo = new THREE.BufferGeometry();
    this.posArr = new Float32Array(max * 2 * 3);
    this.colArr = new Float32Array(max * 2 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colArr, 3).setUsage(THREE.DynamicDrawUsage));
    const idx = new Uint16Array((max - 1) * 6);
    for (let i = 0; i < max - 1; i++) {
      const o = i * 6, v = i * 2;
      idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2;
      idx[o + 3] = v + 1; idx[o + 4] = v + 3; idx[o + 5] = v + 2;
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this.geo = geo;
    this.life = 1.6;
  }
  push(x, z) {
    this.pts.push({ x, z, t: 0 });
    if (this.pts.length > this.max) this.pts.shift();
  }
  update(dt) {
    for (const p of this.pts) p.t += dt;
    this.pts = this.pts.filter((p) => p.t < this.life);
    const n = this.pts.length;
    if (n < 2) { this.geo.setDrawRange(0, 0); return; }
    const W = 1.1;
    for (let i = 0; i < n; i++) {
      const p = this.pts[i];
      const prev = this.pts[Math.max(0, i - 1)], next = this.pts[Math.min(n - 1, i + 1)];
      let dx = next.x - prev.x, dz = next.z - prev.z;
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const nx = -dz, nz = dx;
      const a = 1 - p.t / this.life;
      const o = i * 6;
      this.posArr[o] = p.x + nx * W; this.posArr[o + 1] = 0.12; this.posArr[o + 2] = p.z + nz * W;
      this.posArr[o + 3] = p.x - nx * W; this.posArr[o + 4] = 0.12; this.posArr[o + 5] = p.z - nz * W;
      // 冷青 → 粉
      this.colArr[o] = 0.45 * a; this.colArr[o + 1] = 0.9 * a; this.colArr[o + 2] = 1.0 * a;
      this.colArr[o + 3] = 1.0 * a; this.colArr[o + 4] = 0.45 * a; this.colArr[o + 5] = 0.85 * a;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.setDrawRange(0, (n - 1) * 6);
  }
  clear() { this.pts = []; this.geo.setDrawRange(0, 0); }
}

// ---- 车辙（暗色地面印） ----
export class SkidMarks {
  constructor(scene, max = 2000) {
    this.max = max; this.head = 0; this.count = 0;
    this.arr = new Float32Array(max * 4 * 3); // 4 顶点
    this.col = new Float32Array(max * 4 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.arr, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    const idx = new Uint16Array(max * 6);
    for (let i = 0; i < max; i++) {
      const o = i * 6, v = i * 4;
      idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2;
      idx[o + 3] = v; idx[o + 4] = v + 2; idx[o + 5] = v + 3;
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.5,
      depthWrite: false, fog: true, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
    this.geo = geo;
  }
  add(x, z, dir, life = 0.6) {
    const dx = Math.cos(dir), dz = Math.sin(dir);
    const nx = -dz, nz = dx;
    for (const s of [-0.75, 0.75]) {           // 左右双轮印
      const i = this.head;
      this.head = (this.head + 1) % this.max;
      this.count = Math.min(this.count + 1, this.max);
      const hw = 0.22;
      const cx = x + nx * s, cz = z + nz * s;
      const o = i * 12;
      const A = this.arr;
      A[o] = cx + nx * hw; A[o + 1] = 0.06; A[o + 2] = cz + nz * hw;
      A[o + 3] = cx - nx * hw; A[o + 4] = 0.06; A[o + 5] = cz - nz * hw;
      A[o + 6] = cx - nx * hw + dx * 1.6; A[o + 7] = 0.06; A[o + 8] = cz - nz * hw + dz * 1.6;
      A[o + 9] = cx + nx * hw + dx * 1.6; A[o + 10] = 0.06; A[o + 11] = cz + nz * hw + dz * 1.6;
      const c = this.col;
      for (let k = 0; k < 4; k++) { c[o + k * 3] = 0.05; c[o + k * 3 + 1] = 0.06; c[o + k * 3 + 2] = 0.1; }
      this.dirty = true;
    }
  }
  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.setDrawRange(0, this.count * 6);
  }
}

// ---- 粒子（火花/爆炸/烟） ----
export class Particles {
  constructor(scene, max = 600) {
    this.max = max;
    this.list = [];
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, vertexColors: true,
      uniforms: {},
      vertexShader: `
        attribute float aSize;
        varying vec3 vC;
        void main(){
          vC = color;
          vec4 mv = viewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * (160.0 / max(1.0, -mv.z));
        }`,
      fragmentShader: `
        varying vec3 vC;
        void main(){
          vec2 c = gl_PointCoord - 0.5;
          if (dot(c,c) > 0.25) discard;
          gl_FragColor = vec4(vC, 1.0);
        }`,
    });
    mat.vertexColors = true;
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
    scene.add(this.points);
    this.geo = geo;
  }

  burst(x, z, { n = 30, color = [1, 0.8, 0.3], color2 = null, speed = 14, up = 6, life = 0.9, size = 5 } = {}) {
    for (let i = 0; i < n; i++) {
      if (this.list.length >= this.max) this.list.shift();
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      const c = color2 && Math.random() < 0.5 ? color2 : color;
      this.list.push({
        x, y: rand(0.4, 1.6), z,
        vx: Math.cos(a) * s, vy: rand(1, up), vz: Math.sin(a) * s,
        t: 0, life: life * (0.6 + Math.random() * 0.6),
        r: c[0], g: c[1], b: c[2], size: size * (0.6 + Math.random() * 0.8),
        grav: 14,
      });
    }
  }

  smoke(x, z) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({
      x: x + rand(-0.5, 0.5), y: 1, z: z + rand(-0.5, 0.5),
      vx: rand(-0.6, 0.6), vy: rand(1.5, 3), vz: rand(-0.6, 0.6),
      t: 0, life: rand(1.2, 2.2),
      r: 0.16, g: 0.17, b: 0.2, size: rand(6, 10), grav: -1.5,
    });
  }

  update(dt) {
    const L = this.list;
    let w = 0;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      p.t += dt;
      if (p.t >= p.life) continue;
      p.vy -= p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.1) { p.y = 0.1; p.vy *= -0.4; p.vx *= 0.7; p.vz *= 0.7; }
      L[w++] = p;
    }
    L.length = w;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      const a = 1 - p.t / p.life;
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      this.col[i * 3] = p.r * a + (1 - a) * 0.2; this.col[i * 3 + 1] = p.g * a; this.col[i * 3 + 2] = p.b * a;
      this.size[i] = p.size * (0.5 + a * 0.5);
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.setDrawRange(0, L.length);
  }
}

// ---- 冲击波环 ----
export class Shockwaves {
  constructor(scene, max = 8) {
    this.list = [];
    this.pool = [];
    for (let i = 0; i < max; i++) {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(0.8, 1, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffc23c, transparent: true, opacity: 0,
          blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }));
      m.renderOrder = 6;
      m.visible = false;
      scene.add(m);
      this.pool.push(m);
    }
  }
  spawn(x, z, maxR = CFG.BOOM_RADIUS) {
    const m = this.pool.find((p) => !p.visible);
    if (!m) return;
    m.visible = true;
    m.position.set(x, 0.3, z);
    m.scale.set(1, 1, 1);
    m.material.opacity = 0.9;
    m.userData = { r: 0.5, maxR, t: 0 };
    this.list.push(m);
  }
  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i];
      const u = m.userData;
      u.t += dt;
      u.r = Math.min(u.maxR, u.r + dt * u.maxR * 2.4);
      m.scale.set(u.r, 1, u.r);
      m.material.opacity = Math.max(0, 0.9 * (1 - u.t / 0.5));
      if (u.t > 0.5) { m.visible = false; this.list.splice(i, 1); }
    }
  }
}
