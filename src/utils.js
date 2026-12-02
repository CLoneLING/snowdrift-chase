import * as THREE from 'three';

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 确定性随机（区块可复现）
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 二维旋转（x,z 平面），返回 {x, z}
export function rot(x, z, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: x * c - z * s, z: x * s + z * c };
}

export function angleDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

// 点到线段距离（返回 {d, t, x, z}，t∈[0,1]）
export function distToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz || 1e-6;
  let t = ((px - ax) * dx + (pz - az) * dz) / len2;
  t = clamp(t, 0, 1);
  const x = ax + dx * t, z = az + dz * t;
  return { d: Math.hypot(px - x, pz - z), t, x, z };
}

// 点到折线最近距离
export function distToPolyline(px, pz, pts) {
  let best = { d: Infinity };
  for (let i = 0; i < pts.length - 1; i++) {
    const r = distToSeg(px, pz, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z);
    if (r.d < best.d) best = r;
  }
  return best;
}

// 折线累计长度采样：给定弧长返回点与方向
export function samplePolyline(pts, s) {
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const seg = Math.hypot(b.x - a.x, b.z - a.z);
    if (acc + seg >= s) {
      const t = (s - acc) / seg;
      return {
        x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t),
        dir: Math.atan2(b.z - a.z, b.x - a.x),
        segIndex: i, t,
      };
    }
    acc += seg;
  }
  const n = pts.length;
  const a = pts[n - 2], b = pts[n - 1];
  return { x: b.x, z: b.z, dir: Math.atan2(b.z - a.z, b.x - a.x), segIndex: n - 2, t: 1 };
}

export function polylineLength(pts) {
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++)
    acc += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
  return acc;
}

// Canvas → 像素纹理
export function canvasTexture(w, h, draw, { repeat = false } = {}) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; }
  return tex;
}
