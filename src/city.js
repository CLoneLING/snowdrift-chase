// 城市：区块链生成（主干道/支路/楼宇/路灯/红绿灯/油桶）+ 静态物理 + 光源池
import * as THREE from 'three';
import { Box, Circle, Vec2 } from 'planck';
import { CFG } from './config.js?v=2';
import {
  mulberry32, canvasTexture, distToPolyline, samplePolyline, polylineLength,
  rand, randInt, clamp, rot,
} from './utils.js';

const S = CFG.CHUNK;
const HW = CFG.ROAD_HW;
const SW = 4.5;               // 支路半宽
const DEG = Math.PI / 180;

// 边: 0=W 1=E 2=S 3=N（planck y 向上 = north）
const EDGE_IN = [ { x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: 1 }, { x: 0, z: -1 } ];
const opposite = (e) => (e ^ 1);
const isHoriz = (e) => e >= 2;

// ---- 合并工具（手写 BufferGeometryUtils） ----
function mergeGeoms(items) {
  // items: [{geo, pos?, rotY?, scale?}] → 单个 geometry（position/normal/uv/index）
  let vCount = 0, iCount = 0;
  const parts = items.map(({ geo, pos, rotY = 0, scale = 1 }) => {
    const g = geo.clone();
    if (Array.isArray(scale)) g.scale(scale[0], scale[1], scale[2]);
    else if (scale && typeof scale === 'object') g.scale(scale.x, scale.y, scale.z);
    else g.scale(scale, scale, scale);
    if (rotY) g.rotateY(rotY);
    if (pos) g.translate(pos.x, pos.y, pos.z);
    const p = g.getAttribute('position');
    vCount += p.count;
    iCount += g.getIndex().count;
    return g;
  });
  const out = new THREE.BufferGeometry();
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0, io = 0;
  for (const g of parts) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), u = g.getAttribute('uv');
    pos.set(p.array, vo * 3); nor.set(n.array, vo * 3); uv.set(u.array, vo * 2);
    const gi = g.getIndex().array;
    for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
    vo += p.count; io += gi.length;
    g.dispose();
  }
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

// ---- 纹理（模块级共享） ----
let TEX = null;
function textures() {
  if (TEX) return TEX;
  const facades = [
    ['#141a2b', '#ffd98a', '#8fd8ff'], // 暖窗
    ['#1a1526', '#ff9ad5', '#a0ffe0'], // 粉霓虹
    ['#101c24', '#9ff0ff', '#ffe08a'], // 青窗
    ['#1c1a12', '#ffc23c', '#7ff0c0'], // 琥珀
  ];
  const bTex = facades.map(([base, w1, w2]) => canvasTexture(32, 48, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(0, 0, w, 3);
    for (let y = 5; y < h - 4; y += 8) {
      for (let x = 3; x < w - 3; x += 7) {
        const r = Math.random();
        g.fillStyle = r < 0.34 ? w1 : (r < 0.5 ? w2 : '#0b0f19');
        g.fillRect(x, y, 4, 4);
      }
    }
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, h - 3, w, 3);
  }));
  const roofTex = canvasTexture(16, 16, (g, w, h) => {
    g.fillStyle = '#dfe8fb'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c6d2ee'; for (let i = 0; i < 22; i++) g.fillRect(randInt(0, 15), randInt(0, 15), 2, 1);
    g.fillStyle = '#eef4ff'; g.fillRect(2, 2, 12, 3);
  });
  const poleTex = null;
  const neonTexts = ['拉面', '24H', '网咖', '電器', '酒吧', '酒店', '便利', '機車', '茶', '歌'];
  const neonColors = ['#43e8ff', '#ff4fa3', '#ffc23c', '#7dff9b', '#b06bff'];
  const signTex = neonTexts.map((t, i) => canvasTexture(64, 16, (g, w, h) => {
    const c = neonColors[i % neonColors.length];
    g.fillStyle = '#05070d'; g.fillRect(0, 0, w, h);
    g.strokeStyle = c; g.lineWidth = 1; g.strokeRect(1, 1, w - 2, h - 2);
    g.fillStyle = c; g.font = 'bold 11px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(t, w / 2, h / 2 + 1);
  }));
  const glow = {};
  for (const [k, c] of [['warm', 'rgba(255,205,130,0.95)'], ['red', 'rgba(255,60,60,0.95)'],
                        ['green', 'rgba(70,255,130,0.95)'], ['cyan', 'rgba(90,230,255,0.95)']]) {
    glow[k] = canvasTexture(32, 32, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      gr.addColorStop(0, c); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
  }
  const barrelTex = canvasTexture(16, 16, (g, w, h) => {
    g.fillStyle = '#c8341f'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#8e1f10'; g.fillRect(0, 0, w, 3); g.fillRect(0, 13, w, 3);
    g.fillStyle = '#ffb03a'; g.fillRect(0, 6, w, 4);
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(10, 0, 3, h);
  });
  const jTex = (red) => canvasTexture(16, 8, (g, w, h) => {
    g.fillStyle = '#0a0d16'; g.fillRect(0, 0, w, h);
    g.fillStyle = red ? '#ff3232' : '#143a1c'; g.beginPath(); g.arc(4.5, 4, 3, 0, 7); g.fill();
    g.fillStyle = red ? '#143a1c' : '#39ff88'; g.beginPath(); g.arc(11.5, 4, 3, 0, 7); g.fill();
  });
  TEX = {
    bTex, roofTex, signTex, glow, barrelTex,
    jTex: [jTex(true), jTex(false)],
    bMat: bTex.map((t) => new THREE.MeshBasicMaterial({ map: t, fog: true })),
    roofMat: new THREE.MeshBasicMaterial({ map: roofTex, fog: true }),
    darkMat: new THREE.MeshBasicMaterial({ color: 0x0c101c, fog: true }),
    poleMat: new THREE.MeshBasicMaterial({ color: 0x151a26, fog: true }),
    lampMat: new THREE.MeshBasicMaterial({ color: 0xfff0c0, fog: true }),
    barrelMat: new THREE.MeshBasicMaterial({ map: barrelTex, fog: true }),
  };
  return TEX;
}

export class City {
  constructor(scene, world, roadMaterial) {
    this.scene = scene;
    this.world = world;
    this.roadMat = roadMaterial;
    this.chunks = new Map();      // idx → chunk
    this.placedRects = [];        // {x,z,w,d,idx} 楼宇占位（全局）
    this.allRoads = [];           // {pts, hw, idx} 全局道路（用于避让）
    this.lights = [];             // {x,z,c:[r,g,b],i}
    this.lampRecs = [];           // 可撞歪/撞断的灯杆 {grp,x,z,state:'ok'|'tilt'|'broken',anim,fall,pivoted,chunkIdx}
    this.barrels = [];
    this.walls = new Map();       // `${idx}:${edge}` → fixture
    this.time = 0;
    this._nextIdx = 0;
    this._geoCache = {
      box: new THREE.BoxGeometry(1, 1, 1),
      plane: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      planeUp: new THREE.PlaneGeometry(1, 1),
      cyl: new THREE.CylinderGeometry(1, 1, 1, 10),
      glow: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    };
  }

  // ============ 生成 ============
  genChunk(idx) {
    const T = textures();
    const rng = mulberry32(0x9e3779b9 ^ (idx * 2654435761));
    let ox, oz, entryEdge, exitEdge, entry, exitTarget = null;
    let reverse = false;
    const prev = this.chunks.get(idx - 1);
    const next = this.chunks.get(idx + 1);
    if (prev) {
      // 正向锚定：贴在前块出口边外侧，入口点=前块出口点
      const e = prev.exitEdge, p = prev.exitPoint;
      const r = 0.18 + rng() * 0.64;
      if (e === 1) { ox = p.x; oz = p.z - r * S; entryEdge = 0; }
      else if (e === 0) { ox = p.x - S; oz = p.z - r * S; entryEdge = 1; }
      else if (e === 3) { ox = p.x - r * S; oz = p.z; entryEdge = 2; }
      else { ox = p.x - r * S; oz = p.z - S; entryEdge = 3; }
      entry = { x: p.x, z: p.z };
    } else if (next) {
      // 反向锚定：贴在后块入口边外侧，出口点=后块入口点
      reverse = true;
      const ne = next.entryEdge, np = next.entry;
      const e = opposite(ne);          // 本块出口边
      const r = 0.18 + rng() * 0.64;
      if (ne === 0) { ox = np.x - S; oz = np.z - r * S; }
      else if (ne === 1) { ox = np.x; oz = np.z - r * S; }
      else if (ne === 2) { ox = np.x - r * S; oz = np.z - S; }
      else { ox = np.x - r * S; oz = np.z; }
      entryEdge = (e + 1 + Math.floor(rng() * 3)) % 4;   // 任意≠出口边
      if (entryEdge === e) entryEdge = (entryEdge + 1) % 4;
      exitEdge = e;
      exitTarget = { x: np.x, z: np.z };
      entry = this.edgePoint(entryEdge, ox, oz, 0.35 + rng() * 0.3);
    } else if (idx === 0) {
      ox = -S * 0.5; oz = -S * 0.5;
      entryEdge = 0; // W
      entry = this.edgePoint(entryEdge, ox, oz, 0.35 + rng() * 0.3);
    } else {
      return null;   // 无锚点
    }
    if (!reverse) {
      // 出口边（≠入口边）
      const opts = [0, 1, 2, 3].filter((e) => e !== entryEdge && e !== opposite(entryEdge));
      const straight = opposite(entryEdge);
      const roll = rng();
      if (roll < 0.45) exitEdge = straight;
      else exitEdge = opts[Math.floor(rng() * opts.length)];
    }
    const dirIn = EDGE_IN[entryEdge];
    const main = this.genRoad(rng, entry, dirIn, exitEdge, ox, oz, exitTarget);
    const exitPoint = main[main.length - 1];
    const mainDir = Math.atan2(exitPoint.z - main[main.length - 2].z, exitPoint.x - main[main.length - 2].x);

    const chunk = {
      idx, ox, oz, entryEdge, exitEdge, entry, exitPoint, main, mainDir,
      sides: [], buildings: [], lamps: [], junctions: [], barrels: [],
      meshes: [], bodies: [], lightRefs: [],
    };

    // 区块出入口红绿灯（路口）
    this.addEntryLights(chunk, rng);

    this.allRoads.push({ pts: main, hw: HW, idx });

    // 楼宇（先生成，路灯/油桶要贴楼）
    this.placeBuildings(chunk, rng, idx);

    // 沿路灯（贴楼边、现实间距）
    this.placeLamps(chunk, rng);

    // 油桶（贴楼边）
    this.placeBarrels(chunk, rng);

    // 道路网格（主路+支路合入一个 geometry）
    this.buildRoadMesh(chunk);
    // 物理
    this.buildPhysics(chunk);

    this.chunks.set(idx, chunk);
    this.refreshWalls();
    return chunk;
  }

  edgePoint(edge, ox, oz, t) {
    if (edge === 0) return { x: ox, z: oz + t * S };
    if (edge === 1) return { x: ox + S, z: oz + t * S };
    if (edge === 2) return { x: ox + t * S, z: oz };
    return { x: ox + t * S, z: oz + S };
  }

  // 主干道：四向正交折线——首段沿 dirIn，拐弯严格 90°，末段垂直穿出出口边，逐点首尾相接
  genRoad(rng, entry, dirIn, exitEdge, ox, oz, exitTarget = null) {
    const inset = HW + 5;
    const bx0 = ox + inset, bx1 = ox + S - inset;
    const bz0 = oz + inset, bz1 = oz + S - inset;
    const t = 0.25 + rng() * 0.5;
    const target = exitTarget ? { ...exitTarget } : this.edgePoint(exitEdge, ox, oz, t);

    const axX = Math.abs(dirIn.x) > 0.5;  // 首段沿 x
    const exitOnX = exitEdge <= 1;        // 出口边为 W/E → 末段沿 x

    const pts = [{ ...entry }];
    const push = (p) => {
      const last = pts[pts.length - 1];
      if (Math.hypot(p.x - last.x, p.z - last.z) < 1) return;
      pts.push({ x: clamp(p.x, bx0, bx1), z: clamp(p.z, bz0, bz1) });
    };

    if (axX === exitOnX) {
      // 首末同轴 → Z 形两次 90° 拐弯（横-竖-横 / 竖-横-竖）
      if (axX) {
        const mid = (entry.x + target.x) / 2;
        push({ x: mid, z: entry.z });
        push({ x: mid, z: target.z });
      } else {
        const mid = (entry.z + target.z) / 2;
        push({ x: entry.x, z: mid });
        push({ x: target.x, z: mid });
      }
    } else {
      // 首末异轴 → L 形一次 90° 拐弯
      if (axX) push({ x: target.x, z: entry.z });
      else push({ x: entry.x, z: target.z });
    }
    // 出口点必须原样落在边上（不 clamp），保证与下一块严格相接
    const last = pts[pts.length - 1];
    if (Math.hypot(target.x - last.x, target.z - last.z) >= 1) pts.push({ ...target });
    return pts;
  }

  // 支路：只在区块内，可带一个弯，尽头掉头口袋
  genSide(rng, start, dir0, ox, oz, elbow) {
    const inset = SW + 4;
    const bx0 = ox + inset, bx1 = ox + S - inset;
    const bz0 = oz + inset, bz1 = oz + S - inset;
    const pts = [{ ...start }];
    let dir = dir0;
    let pos = { ...start };
    const step = 9;
    let dist = 0, turned = false;
    for (let i = 0; i < 26; i++) {
      if (elbow && !turned && dist > 26) {
        dir += (rng() < 0.5 ? -1 : 1) * (25 + rng() * 30) * DEG;
        turned = true;
      }
      const next = { x: pos.x + Math.cos(dir) * step, z: pos.z + Math.sin(dir) * step };
      if (next.x < bx0 || next.x > bx1 || next.z < bz0 || next.z > bz1) break;
      // 不与已有道路重叠太近
      pts.push(next);
      pos = next; dist += step;
      if (dist > S * 0.7) break;
    }
    return pts;
  }

  addJunction(chunk, p, mainDir, sideDir, rng) {
    const T = textures();
    // 两个对角路角杆
    const corners = [
      { x: p.x + Math.cos(mainDir) * (HW + 1.6) + Math.cos(sideDir) * (SW + 1.6),
        z: p.z + Math.sin(mainDir) * (HW + 1.6) + Math.sin(sideDir) * (SW + 1.6) },
      { x: p.x - Math.cos(mainDir) * (HW + 1.6) - Math.cos(sideDir) * (SW + 1.6),
        z: p.z - Math.sin(mainDir) * (HW + 1.6) - Math.sin(sideDir) * (SW + 1.6) },
    ];
    for (const c of corners) {
      const phase = rng() * 10;
      const grp = new THREE.Group();
      const pole = new THREE.Mesh(this._geoCache.box, T.poleMat);
      pole.scale.set(0.35, 5.4, 0.35); pole.position.set(c.x, 2.7, c.z);
      const head = new THREE.Mesh(this._geoCache.box, T.darkMat);
      head.scale.set(1.6, 0.5, 0.9); head.position.set(c.x, 5.5, c.z);
      const face = new THREE.Mesh(this._geoCache.planeUp, new THREE.MeshBasicMaterial({ map: T.jTex[0], fog: true }));
      face.scale.set(1.5, 0.85, 1); face.position.set(c.x, 5.78, c.z); face.rotation.z = -mainDir;
      const glow = new THREE.Mesh(this._geoCache.glow, new THREE.MeshBasicMaterial({
        map: T.glow.red, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.3 }));
      glow.scale.set(3.4, 3.4, 1); glow.position.set(c.x, 5.9, c.z); glow.renderOrder = 3;
      grp.add(pole, head, face, glow);
      this.scene.add(grp);
      chunk.meshes.push(grp);
      const rec = { face, glow, phase, isRed: true };
      chunk.junctions.push(rec);
      this.lights.push({ x: c.x, z: c.z, c: [1, 0.2, 0.2], i: 0.55, jrec: rec, chunkIdx: chunk.idx });
      // 物理
      const b = this.world.createBody({ type: 'static', position: new Vec2(c.x, c.z) });
      b.createFixture(new Box(0.4, 0.4), { userData: { kind: 'lamp' } });
      chunk.bodies.push(b);
    }
  }

  addEntryLights(chunk, rng) {
    const pts = [
      { p: chunk.entry, back: true },
      { p: chunk.exitPoint, back: false },
    ];
    for (const { p } of pts) {
      // 找到该点处主路方向
      const near = distToPolyline(p.x, p.z, chunk.main);
      const dir = Math.atan2(
        chunk.main[1].z - chunk.main[0].z, chunk.main[1].x - chunk.main[0].x);
      const n = { x: -Math.sin(dir), z: Math.cos(dir) };
      for (const s of [1, -1]) {
        const lx = p.x + n.x * s * (HW + 1.8) + Math.cos(dir) * 2 * (s > 0 ? 1 : -1);
        const lz = p.z + n.z * s * (HW + 1.8) + Math.sin(dir) * 2 * (s > 0 ? 1 : -1);
        this.addSignalPost(chunk, lx, lz, dir, rng() * 10);
      }
    }
  }

  addSignalPost(chunk, x, z, faceDir, phase) {
    const T = textures();
    const grp = new THREE.Group();
    const pole = new THREE.Mesh(this._geoCache.box, T.poleMat);
    pole.scale.set(0.35, 5.4, 0.35); pole.position.set(x, 2.7, z);
    const head = new THREE.Mesh(this._geoCache.box, T.darkMat);
    head.scale.set(1.6, 0.5, 0.9); head.position.set(x, 5.5, z);
    const face = new THREE.Mesh(this._geoCache.planeUp, new THREE.MeshBasicMaterial({ map: T.jTex[0], fog: true }));
    face.scale.set(1.5, 0.85, 1); face.position.set(x, 5.78, z); face.rotation.z = -faceDir;
    const glow = new THREE.Mesh(this._geoCache.glow, new THREE.MeshBasicMaterial({
      map: T.glow.red, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.3 }));
    glow.scale.set(3.4, 3.4, 1); glow.position.set(x, 5.9, z); glow.renderOrder = 3;
    grp.add(pole, head, face, glow);
    this.scene.add(grp);
    chunk.meshes.push(grp);
    const rec = { face, glow, phase, isRed: true };
    chunk.junctions.push(rec);
    this.lights.push({ x, z, c: [1, 0.2, 0.2], i: 0.55, jrec: rec, chunkIdx: chunk.idx });
    const b = this.world.createBody({ type: 'static', position: new Vec2(x, z) });
    // 灯杆 rec：子件为世界坐标 → tilt 时先做支点变换
    const lrec = {
      grp, x, z, chunkIdx: chunk.idx, chunk, body: b, jrec: rec,
      state: 'ok', anim: 0, fall: { x: 0, z: 1 }, pivoted: false,
      light: this.lights[this.lights.length - 1], glow,
    };
    b.createFixture(new Box(0.4, 0.4), { userData: { kind: 'lamp', ref: lrec } });
    chunk.bodies.push(b);
    this.lampRecs.push(lrec);
  }

  placeLamps(chunk, rng) {
    const T = textures();
    const geo = this._geoCache;
    const glowMat = new THREE.MeshBasicMaterial({
      map: T.glow.warm, transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false, opacity: 0.5,
    });
    const len = polylineLength(chunk.main);
    const spacing = 34;                       // 现实路灯间距 ~34u（约30m）
    for (let a = 8; a < len - 6; a += spacing) {
      const s = samplePolyline(chunk.main, a);
      const off = HW + 2.4;
      const n = { x: -Math.sin(s.dir), z: Math.cos(s.dir) };
      // 灯只立在临楼一侧；两侧都无楼则不立（路侧空地不摆灯）
      let sg = 0;
      for (const side of [1, -1]) {
        const tx = s.x + n.x * off * side, tz = s.z + n.z * off * side;
        if (chunk.buildings.some((b) => Math.hypot(b.x - tx, b.z - tz) < Math.hypot(b.w, b.d) * 0.5 + 14)) { sg = side; break; }
      }
      if (!sg) continue;
      const lx = s.x + n.x * off * sg, lz = s.z + n.z * off * sg;
      // 靠近路口跳过
      if (chunk.junctions.some((j) => Math.hypot(j.face.position.x - lx, j.face.position.z - lz) < 7)) continue;
      // 灯头伸向路面
      const ax = lx - n.x * off * sg * 0.32, az = lz - n.z * off * sg * 0.32;
      // 每杆独立 Group（子件本地坐标，可整体倾斜/倒伏）
      const grp = new THREE.Group();
      grp.position.set(lx, 0, lz);
      const pole = new THREE.Mesh(geo.box, T.poleMat);
      pole.scale.set(0.3, 6.2, 0.3); pole.position.set(0, 3.1, 0);
      const head = new THREE.Mesh(geo.box, T.lampMat);
      head.scale.set(1.1, 0.4, 0.7); head.position.set(ax - lx, 6.1, az - lz);
      const glow = new THREE.Mesh(geo.glow, glowMat);
      glow.scale.set(4.5, 4.5, 1); glow.position.set(ax - lx, 6.0, az - lz); glow.renderOrder = 3;
      grp.add(pole, head, glow);
      this.scene.add(grp);
      chunk.meshes.push(grp);
      chunk.lamps.push({ x: ax, z: az });
      const lrec = {
        grp, x: lx, z: lz, chunkIdx: chunk.idx, chunk,
        state: 'ok', anim: 0, fall: { x: 0, z: 1 }, pivoted: true,
        light: null, glow, body: null,
      };
      const light = { x: ax, z: az, c: [1.0, 0.74, 0.42], i: 0.95, chunkIdx: chunk.idx };
      this.lights.push(light);
      lrec.light = light;
      // 物理（杆）
      const b = this.world.createBody({ type: 'static', position: new Vec2(lx, lz) });
      b.createFixture(new Box(0.35, 0.35), { userData: { kind: 'lamp', ref: lrec } });
      lrec.body = b;
      chunk.bodies.push(b);
      this.lampRecs.push(lrec);
    }
  }

  placeBuildings(chunk, rng, idx) {
    const T = textures();
    const geo = this._geoCache;
    const cell = 16;
    const byVariant = [[], [], [], []];
    const roofList = [];
    const signByColor = [[], [], [], [], []];
    for (let gx = chunk.ox + 8; gx < chunk.ox + S - 8; gx += cell) {
      for (let gz = chunk.oz + 8; gz < chunk.oz + S - 8; gz += cell) {
        if (rng() > 0.74) continue;   // 空隙
        const w = 9 + rng() * 7, d = 9 + rng() * 7;
        const cx = gx + (rng() - 0.5) * 3, cz = gz + (rng() - 0.5) * 3;
        const rect = { x: cx, z: cz, w, d, idx };
        // 道路避让
        let ok = true;
        for (const r of this.allRoads) {
          const need = r.hw + 6.5;
          if (distToPolyline(cx, cz, r.pts).d < need + Math.max(w, d) * 0.4) { ok = false; break; }
        }
        if (!ok) continue;
        // 楼宇避让
        for (const b of this.placedRects) {
          if (Math.abs(b.x - cx) < (b.w + w) / 2 + 3 && Math.abs(b.z - cz) < (b.d + d) / 2 + 3) { ok = false; break; }
        }
        if (!ok) continue;
        // 区块边界内
        if (cx - w / 2 < chunk.ox + 1 || cx + w / 2 > chunk.ox + S - 1 ||
            cz - d / 2 < chunk.oz + 1 || cz + d / 2 > chunk.oz + S - 1) continue;
        this.placedRects.push(rect);
        const tall = rng() < 0.18;
        const h = tall ? 18 + rng() * 24 : 7 + rng() * 8;
        const variant = Math.floor(rng() * 4);
        const rotY = rng() < 0.5 ? 0 : Math.PI / 2;
        const bw = rotY ? d : w, bd = rotY ? w : d;
        byVariant[variant].push({ geo: geo.box, pos: { x: cx, y: h / 2, z: cz }, scale: { x: bw, y: h, z: bd } });
        roofList.push({ geo: geo.plane, pos: { x: cx, y: h + 0.06, z: cz }, scale: { x: bw + 0.5, y: 1, z: bd + 0.5 } });
        chunk.buildings.push({ x: cx, z: cz, w: bw, d: bd, h });
        // 霓虹招牌：朝向最近主路
        if (rng() < 0.42 && h > 8) {
          const near = distToPolyline(cx, cz, chunk.main);
          if (near.d < 55) {
            const dx = near.x - cx, dz = near.z - cz;
            const ad = Math.abs(dx) > Math.abs(dz);
            const sx = ad ? Math.sign(dx) * (bw / 2 + 0.15) : 0;
            const sz = ad ? 0 : Math.sign(dz) * (bd / 2 + 0.15);
            const vIdx = Math.floor(rng() * T.signTex.length);
            const cIdx = vIdx % 5;
            signByColor[cIdx].push({
              geo: geo.planeUp,
              pos: { x: cx + sx, y: 4 + rng() * Math.min(8, h - 5), z: cz + sz },
              scale: { x: 7.5, y: 1.2, z: 1 },
              rotY: ad ? (sx > 0 ? Math.PI / 2 : -Math.PI / 2) : (sz > 0 ? 0 : Math.PI),
              tex: vIdx,
            });
          }
        }
      }
    }
    // 合并楼体
    for (let v = 0; v < 4; v++) {
      if (!byVariant[v].length) continue;
      const m = new THREE.Mesh(mergeGeoms(byVariant[v]), T.bMat[v]);
      this.scene.add(m); chunk.meshes.push(m);
    }
    if (roofList.length) {
      const m = new THREE.Mesh(mergeGeoms(roofList), T.roofMat);
      this.scene.add(m); chunk.meshes.push(m);
    }
    // 招牌（按贴图逐个合）
    const byTex = new Map();
    for (const s of signByColor.flat()) {
      if (!byTex.has(s.tex)) byTex.set(s.tex, []);
      byTex.get(s.tex).push(s);
    }
    for (const [texIdx, list] of byTex) {
      const mat = new THREE.MeshBasicMaterial({
        map: T.signTex[texIdx], transparent: false, fog: true, side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(mergeGeoms(list.map((s) => ({
        geo: s.geo, pos: s.pos, rotY: s.rotY, scale: s.scale,
      }))), mat);
      this.scene.add(m); chunk.meshes.push(m);
      // 招牌光源
      for (const s of list) {
        const colHex = [0x43e8ff, 0xff4fa3, 0xffc23c, 0x7dff9b, 0xb06bff][texIdx % 5];
        const c = new THREE.Color(colHex);
        this.lights.push({ x: s.pos.x, z: s.pos.z, c: [c.r, c.g, c.b], i: 0.7, chunkIdx: chunk.idx });
      }
    }
    // 楼宇碰撞
    for (const b of chunk.buildings) {
      const body = this.world.createBody({ type: 'static', position: new Vec2(b.x, b.z) });
      body.createFixture(new Box(b.w / 2, b.d / 2), { userData: { kind: 'building' } });
      chunk.bodies.push(body);
    }
  }

  placeBarrels(chunk, rng) {
    const bl = chunk.buildings;
    if (!bl.length) return;
    const n = Math.min(bl.length, 3 + Math.floor(rng() * 3));
    // 随机挑几栋楼，油桶贴楼边（朝路一侧的墙根）放
    const order = bl.map((_, i) => i).sort(() => rng() - 0.5);
    for (const i of order.slice(0, n)) {
      const b = bl[i];
      const np = distToPolyline(b.x, b.z, chunk.main);
      let dx = np.x - b.x, dz = np.z - b.z;
      const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
      const half = (Math.abs(dx) * b.w + Math.abs(dz) * b.d) / 2;
      const gap = 1.4 + rng() * 1.2;
      const x = b.x + dx * (half + gap), z = b.z + dz * (half + gap);
      if (distToPolyline(x, z, chunk.main).d < HW + 1.5) continue;   // 不压路
      if (chunk.barrels.some((bb) => Math.hypot(bb.x0 - x, bb.z0 - z) < 8)) continue;
      this.spawnBarrel(chunk, x, z, rng);
    }
  }

  spawnBarrel(chunk, x, z, rng) {
    const T = textures();
    const mesh = new THREE.Mesh(this._geoCache.cyl, T.barrelMat);
    mesh.scale.set(1.05, 1.7, 1.05);
    mesh.position.set(x, 0.85, z);
    this.scene.add(mesh);
    const body = this.world.createBody({ type: 'dynamic', position: new Vec2(x, z) });
    body.createFixture(new Circle(1.05), {
      density: 0.3, friction: 0.4, restitution: 0.35,
      userData: { kind: 'barrel' },
    });
    const rec = { x0: x, z0: z, body, mesh, alive: true, respawnT: 0, chunk };
    body.setUserData(rec);
    chunk.barrels.push(rec);
    this.barrels.push(rec);
    return rec;
  }

  // ---- 道路网格 ----
  ribbon(verts, pts, halfW, y) {
    let acc = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let dx = b.x - a.x, dz = b.z - a.z;
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const nx = -dz, nz = dx;
      if (i > 0) acc += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
      verts.push(
        p.x + nx * halfW, y, p.z + nz * halfW, acc / 8, 0,
        p.x - nx * halfW, y, p.z - nz * halfW, acc / 8, 1,
      );
    }
    const base = verts.vlen - n * 2;
    for (let i = 0; i < n - 1; i++) {
      const a = (base + i * 2), b = a + 1, c = a + 2, d = a + 3;
      verts.Indices.push(a, c, b, b, c, d);
    }
  }

  buildRoadMesh(chunk) {
    const verts = []; const Indices = [];
    const wrap = { push: (...v) => verts.push(...v), get vlen() { return verts.length / 5; }, Indices };
    this.ribbon(wrap, chunk.main, HW, 0.02);
    for (const s of chunk.sides) this.ribbon(wrap, s.pts, SW, 0.03);
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array((verts.length / 5) * 3);
    const uv = new Float32Array((verts.length / 5) * 2);
    for (let i = 0, vi = 0, pi = 0, ui = 0; i < verts.length; i += 5) {
      pos[pi++] = verts[i]; pos[pi++] = verts[i + 1]; pos[pi++] = verts[i + 2];
      uv[ui++] = verts[i + 3]; uv[ui++] = verts[i + 4];
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(Indices);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, this.roadMat);
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    chunk.meshes.push(mesh);
  }

  buildPhysics(chunk) {
    // 支路没有独立碰撞（道路本身不碰撞）
  }

  // ---- 边界墙（前/后端 + 侧向永久墙） ----
  setWall(chunk, edge, on) {
    const key = `${chunk.idx}:${edge}`;
    const have = this.walls.has(key);
    if (on && !have) {
      const T = textures();
      const ox = chunk.ox, oz = chunk.oz;
      let body;
      if (edge === 0) body = this.world.createBody({ type: 'static', position: new Vec2(ox, oz + S / 2) });
      else if (edge === 1) body = this.world.createBody({ type: 'static', position: new Vec2(ox + S, oz + S / 2) });
      else if (edge === 2) body = this.world.createBody({ type: 'static', position: new Vec2(ox + S / 2, oz) });
      else body = this.world.createBody({ type: 'static', position: new Vec2(ox + S / 2, oz + S) });
      const half = isHoriz(edge) ? new Vec2(S / 2 + 2, 1.2) : new Vec2(1.2, S / 2 + 2);
      body.createFixture(new Box(half.x, half.y), { userData: { kind: 'wall' } });
      this.walls.set(key, body);
    } else if (!on && have) {
      this.world.destroyBody(this.walls.get(key));
      this.walls.delete(key);
    }
  }

  refreshWalls() {
    const idxs = [...this.chunks.keys()].sort((a, b) => a - b);
    if (!idxs.length) return;
    const first = this.chunks.get(idxs[0]);
    const last = this.chunks.get(idxs[idxs.length - 1]);
    // 永久侧墙：所有 chunk 的非出入口边
    for (const i of idxs) {
      const c = this.chunks.get(i);
      for (const e of [0, 1, 2, 3]) {
        if (e === c.entryEdge || e === c.exitEdge) continue;
        this.setWall(c, e, true);
      }
    }
    // 首块入口墙 / 尾块出口墙
    this.setWall(first, first.entryEdge, true);
    this.setWall(last, last.exitEdge, true);
    // 中间块出入口不设墙
    for (const i of idxs) {
      const c = this.chunks.get(i);
      if (c !== first) this.setWall(c, c.entryEdge, false);
      if (c !== last) this.setWall(c, c.exitEdge, false);
    }
  }

  // ============ 窗口管理 ============
  chainIdxOf(x, z) {
    let best = null, bestD = Infinity;
    for (const [i, c] of this.chunks) {
      if (x >= c.ox - 4 && x <= c.ox + S + 4 && z >= c.oz - 4 && z <= c.oz + S + 4) return i;
      const dx = Math.max(c.ox - x, 0, x - (c.ox + S));
      const dz = Math.max(c.oz - z, 0, z - (c.oz + S));
      const d = Math.hypot(dx, dz);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best ?? 0;
  }

  ensure(x, z) {
    const cur = this.chainIdxOf(x, z);
    const lo = cur - CFG.WINDOW_BACK, hi = cur + CFG.WINDOW_FWD;
    for (let i = lo; i <= hi; i++) {
      if (!this.chunks.has(i)) {
        try { this.genChunk(i); } catch (e) { console.warn('chunk gen fail', i, e); }
      }
    }
    for (const i of [...this.chunks.keys()]) {
      if (i < lo || i > hi) this.destroyChunk(i);
    }
    this.curIdx = cur;
  }

  destroyChunk(idx) {
    const c = this.chunks.get(idx);
    if (!c) return;
    // 共享几何（_geoCache）不可 dispose，仅释放本区块自建的合并几何
    const shared = new Set(Object.values(this._geoCache));
    for (const m of c.meshes) {
      this.scene.remove(m);
      const geos = [];
      if (m.geometry) geos.push(m.geometry);
      m.traverse?.((o) => { if (o !== m && o.geometry) geos.push(o.geometry); });
      for (const g of geos) if (g && !shared.has(g)) g.dispose();
    }
    for (const b of c.bodies) this.world.destroyBody(b);
    for (const [key, body] of [...this.walls]) {
      if (key.startsWith(`${idx}:`)) { this.world.destroyBody(body); this.walls.delete(key); }
    }
    for (const b of c.barrels) {
      if (b.body) this.world.destroyBody(b.body);
      this.scene.remove(b.mesh);
      const i = this.barrels.indexOf(b);
      if (i >= 0) this.barrels.splice(i, 1);
    }
    this.placedRects = this.placedRects.filter((r) => r.idx !== idx);
    this.allRoads = this.allRoads.filter((r) => r.idx !== idx);
    // 光源按区块归属清理（生成时记录在 l.chunkIdx）
    this.lights = this.lights.filter((l) => l.chunkIdx !== idx);
    // 灯杆 rec 按区块清理（body 已随 c.bodies 销毁）
    this.lampRecs = this.lampRecs.filter((r) => r.chunkIdx !== idx);
    this.chunks.delete(idx);
    this.refreshWalls();
  }

  // 撞灯杆：hard=false 撞歪(tilt)，hard=true 撞断(broken)
  // (dx,dz)=撞击方向单位向量（杆倒向该方向）
  hitLamp(rec, dx, dz, hard) {
    if (!rec || rec.state === 'broken') return;
    // 支点变换：世界坐标子件 → 杆底局部坐标（仅一次）
    if (!rec.pivoted) {
      rec.grp.position.set(rec.x, 0, rec.z);
      for (const ch of rec.grp.children) { ch.position.x -= rec.x; ch.position.z -= rec.z; }
      rec.pivoted = true;
    }
    rec.fall = { x: dx, z: dz };
    if (hard) {
      rec.state = 'broken';
      if (rec.body) {
        const arr = rec.chunk.bodies;
        const i = arr.indexOf(rec.body);
        if (i >= 0) arr.splice(i, 1);
        this.world.destroyBody(rec.body);
        rec.body = null;
      }
      if (rec.light) this.lights = this.lights.filter((l) => l !== rec.light);
      if (rec.glow) rec.glow.visible = false;
      // 信号灯：停掉红绿灯循环
      if (rec.jrec) {
        const jr = rec.chunk.junctions.indexOf(rec.jrec);
        if (jr >= 0) rec.chunk.junctions.splice(jr, 1);
      }
    } else if (rec.state === 'ok') {
      rec.state = 'tilt';
    }
  }

  // ============ 每帧 ============
  update(dt) {
    this.time += dt;
    const T = textures();
    // 灯杆撞歪/倒伏动画
    for (const r of this.lampRecs) {
      if (r.state === 'ok') continue;
      const target = r.state === 'broken' ? 1.45 : 0.45;
      if (r.anim >= target) continue;
      r.anim = Math.min(target, r.anim + dt * 3.2);
      // 倒向 fall 方向：轴 = (fall.z, 0, -fall.x)
      r.grp.quaternion.setFromAxisAngle(
        new THREE.Vector3(r.fall.z, 0, -r.fall.x), r.anim);
    }
    for (const c of this.chunks.values()) {
      for (const j of c.junctions) {
        const red = ((this.time + j.phase) % 10) < 5;
        if (red !== j.isRed) {
          j.isRed = red;
          j.face.material.map = T.jTex[red ? 0 : 1];
          j.face.material.needsUpdate = true;
          j.glow.material.map = red ? T.glow.red : T.glow.green;
          j.glow.material.needsUpdate = true;
          // 同步光源池颜色
          for (const l of this.lights) {
            if (l.jrec === j) l.c = red ? [1, 0.2, 0.2] : [0.2, 1, 0.4];
          }
        }
      }
    }
    // 油桶重生
    for (const b of this.barrels) {
      if (!b.alive) {
        b.respawnT -= dt;
        if (b.respawnT <= 0 && b.chunk === this.chunks.get(this.chainIdxOf(b.x0, b.z0))) {
          this.reviveBarrel(b);
        }
      }
    }
  }

  reviveBarrel(b) {
    const body = this.world.createBody({ type: 'dynamic', position: new Vec2(b.x0, b.z0) });
    body.createFixture(new Circle(1.05), {
      density: 0.3, friction: 0.4, restitution: 0.35,
      userData: { kind: 'barrel' },
    });
    b.body = body;
    b.alive = true;
    b.mesh.visible = true;
    body.setUserData(b);
  }

  explodeBarrel(b) {
    if (!b.alive) return false;
    b.alive = false;
    b.respawnT = CFG.BARREL_RESPAWN;
    if (b.body) { this.world.destroyBody(b.body); b.body = null; }
    b.mesh.visible = false;
    return true;
  }

  // ============ 查询 ============
  mainOf(idx) { return this.chunks.get(idx)?.main || null; }

  roadAhead(x, z, minD, maxD) {
    const cur = this.chainIdxOf(x, z);
    for (let i = cur + 1; i <= cur + 3; i++) {
      const main = this.mainOf(i);
      if (!main) continue;
      const len = polylineLength(main);
      for (let t = 0.05; t < 0.95; t += 0.1) {
        const s = samplePolyline(main, len * t);
        const d = Math.hypot(s.x - x, s.z - z);
        if (d >= minD && d <= maxD) return { x: s.x, z: s.z, dir: s.dir, idx: i };
      }
    }
    return null;
  }

  roadBehind(x, z, minD, maxD) {
    const cur = this.chainIdxOf(x, z);
    for (let i = cur; i >= cur - 2; i--) {
      const main = this.mainOf(i);
      if (!main) continue;
      const len = polylineLength(main);
      for (let t = 0.9; t > 0.05; t -= 0.1) {
        const s = samplePolyline(main, len * t);
        const d = Math.hypot(s.x - x, s.z - z);
        if (d >= minD && d <= maxD) return { x: s.x, z: s.z, dir: s.dir, idx: i };
      }
    }
    return null;
  }

  nearestRoad(x, z) {
    let best = null, bd = Infinity;
    for (const r of this.allRoads) {
      const d = distToPolyline(x, z, r.pts);
      if (d.d < bd) { bd = d.d; best = d; }
    }
    return best;
  }
}
