// 主循环：状态机 / 物理 / 计分 / 摄像机 / 灯光
import * as THREE from 'three';
import { World, Vec2, Circle, Box } from 'planck';
import { CFG } from './config.js?v=2';
import { clamp, lerp, rand, angleDiff, TAU } from './utils.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { HUD } from './hud.js';
import { Settings } from './settings.js';
import { initUI, isModalOpen } from './ui.js';
// 注意：city.js 改动后需同步递增 ?v= 绕过浏览器模块缓存（本地开发）
import { City } from './city.js?v=2';
import { Vehicle } from './vehicles.js?v=6';
import { PoliceManager, PoliceState } from './police.js?v=6';
import { Snow, DriftTrail, SkidMarks, Particles, Shockwaves } from './effects.js';
import { makeGroundMaterial, makeRoadMaterial, makeLightUniforms, MAX_LIGHTS } from './shaders.js';

// ============ 渲染 ============
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);

const scene = new THREE.Scene();
scene.background = new THREE.Color(CFG.FOG_COLOR);
scene.fog = new THREE.Fog(CFG.FOG_COLOR, CFG.FOG_NEAR, CFG.FOG_FAR);

const camera = new THREE.PerspectiveCamera(38, 1, 1, 400);
camera.position.set(0, CFG.CAM_H, CFG.CAM_D);
camera.lookAt(0, 0, 0);

const uniforms = makeLightUniforms();
uniforms.uFogRange.value.set(CFG.FOG_NEAR, CFG.FOG_FAR);
const groundMat = makeGroundMaterial(uniforms);
const roadMat = makeRoadMaterial(uniforms);

// 地面雪原（跟随相机中心平铺）
const ground = new THREE.Mesh(new THREE.PlaneGeometry(420, 420).rotateX(-Math.PI / 2), groundMat);
ground.position.y = 0;
ground.renderOrder = 0;
scene.add(ground);

// ============ 世界 ============
const world = new World({ gravity: new Vec2(0, 0) });
const city = new City(scene, world, roadMat);

// ============ 输入/音频/HUD ============
const input = new Input();
const audio = new Audio();
const hud = new HUD();

// 设置：音效总开关
audio.muted = !Settings.get('sound');
Settings.on((k, v) => {
  if (k === 'sound') audio.setMuted(!v);
});

// ============ 特效 ============
const snow = new Snow(scene);
const trail = new DriftTrail(scene);
const skids = new SkidMarks(scene);
const particles = new Particles(scene);
const waves = new Shockwaves(scene);

// ============ 游戏状态 ============
const G = {
  state: 'menu',        // menu | play | over
  paused: false,
  time: 0,
  hp: CFG.HP_MAX,
  heat: 0,
  stars: 0,
  score: 0,
  combo: 1,
  comboT: 0,
  driftScorePending: 0,
  speedKmh: 0,
  aimed: false,
  heliLit: false,
  heliWarn: false,
  player: null,
  regenT: CFG.HP_REGEN_IVAL,
  nearMissT: new WeakMap(),
  best: Number(localStorage.getItem('snowdrift_best') || 0),
};
hud.setBest(G.best);

// ============ 菜单 UI（设置 / 信息 / 提示） ============
const ui = initUI({
  isTouch: input.isTouch,
  best: () => G.best,
  onOpen: () => { if (G.state === 'play') togglePause(true); },
  onClose: () => { if (G.state === 'play' && G.paused) togglePause(false); },
  onClearBest: () => {
    try { localStorage.removeItem('snowdrift_best'); } catch (_) {}
    G.best = 0;
    hud.setBest(0);
  },
});

// 玩家车
const player = new Vehicle(scene, world, { x: 0, y: 0, angle: 0, police: false });
G.player = player;

// 警车管理
const police = new PoliceManager(scene, world, city, audio);

// ============ 碰撞事件 ============
const pendingContacts = [];
world.on('begin-contact', (contact) => {
  const a = contact.getFixtureA();
  const b = contact.getFixtureB();
  const ua = a.getUserData() || {};
  const ub = b.getUserData() || {};
  pendingContacts.push({ ua, ub, a, b, contact });
});

function processContacts() {
  while (pendingContacts.length) {
    const { ua, ub, a, b } = pendingContacts.shift();
    const kinds = [ua.kind, ub.kind];
    const other = ua.kind === 'car' ? ub : ua;
    const selfIsPlayer = (ua.kind === 'car' && ua.ref === player) || (ub.kind === 'car' && ub.ref === player);

    // 油桶引爆（玩家或警车高速撞上都会引爆）
    if (kinds.includes('barrel')) {
      // fixture userData 只有 kind，body 级 userData 才有 rec —— 兜底取油桶记录
      const bd = ua.kind === 'barrel' ? (ua.ref || a.getBody().getUserData()) : (ub.ref || b.getBody().getUserData());
      const barrel = bd && bd.body && typeof bd.alive === 'boolean' ? bd : null;
      const otherRef = ua.kind === 'barrel' ? ub.ref : ua.ref;
      // 玩家或警车（vehicle.police 指向警车实例）
      const carHit = !!otherRef && (otherRef === player || !!otherRef.police);
      if (barrel) {
        // 被爆炸连锁点燃，或被车辆高速撞上
        let trigger = barrel.armed === false;
        if (!trigger && carHit) {
          const impact = (otherRef.vel) ? Math.hypot(otherRef.vel.x, otherRef.vel.y) : 0;
          trigger = impact > 9;
        }
        if (trigger && barrel.alive) {
          explode(barrel);
          // 撞上油桶的警车直接炸飞（爆炸伤害不足致死时补一 wreck）
          const cop = carHit ? otherRef.police : null;
          if (cop && !cop.dead && cop.state !== PoliceState.WRECK) {
            onWreck(cop, 'boom', { x: barrel.x0, z: barrel.z0 });
          }
        }
      }
    }

    if (selfIsPlayer) {
      const kind = other.kind;
      if (kind === 'lamp') {
        // 诊断计数
        window.__dbg = window.__dbg || { lamp: 0, sp: [] };
        window.__dbg.lamp++;
        const _pv = player.preVel || player.vel;
        window.__dbg.sp.push(Math.round(Math.hypot(_pv.x, _pv.y)));
        window.__dbg.last = { hasRec: !!other.ref, breakV: CFG.LAMP_BREAK_V, tiltV: CFG.LAMP_TILT_V, st: other.ref && other.ref.state };
        // 灯杆分档：≥LAMP_BREAK_V 撞断（动量重算+侧偏）、≥LAMP_TILT_V 撞歪、否则普通减速
        // 用碰前速度（step 后的 vel 已被碰撞求解器清零）
        const rec = other.ref;
        const pv = player.preVel || player.vel;
        const sp = Math.hypot(pv.x, pv.y);
        const vx = pv.x, vy = pv.y;
        const dx = sp > 0.01 ? vx / sp : 1, dz = sp > 0.01 ? vy / sp : 0;
        if (rec && sp >= CFG.LAMP_BREAK_V && rec.state !== 'broken') {
          city.hitLamp(rec, dx, dz, true);
          // 动量重算：车撞断杆后按质量比减速 + 4% 侧向偏移
          const f = (CFG.CAR_MASS - 0.4 * CFG.LAMP_MASS) / (CFG.CAR_MASS + CFG.LAMP_MASS);
          const px = -dz * f, pz = dx * f;
          player.body.setLinearVelocity(new Vec2(vx * f + px * 0.04, vy * f + pz * 0.04));
          audio.thud(1.3);
          shake(0.6);
          particles.burst(rec.x, rec.z, {
            n: 20, color: [1, 0.85, 0.5], color2: [1, 1, 1],
            speed: 9, up: 5, life: 0.6, size: 3,
          });
          player.stallT = CFG.STALL_TIME * 0.4;
        } else if (rec && sp >= CFG.LAMP_TILT_V && rec.state === 'ok') {
          city.hitLamp(rec, dx, dz, false);
          player.body.setLinearVelocity(new Vec2(vx * 0.55, vy * 0.55));
          audio.thud(0.9);
          shake(0.4);
          particles.burst(rec.x, rec.z, {
            n: 12, color: [1, 0.85, 0.5], color2: [1, 1, 1],
            speed: 7, up: 4, life: 0.5, size: 3,
          });
          player.stallT = CFG.STALL_TIME * 0.5;
        } else {
          // 低速蹭灯杆 / 已倒的杆
          if (sp > 3) {
            player.body.setLinearVelocity(new Vec2(vx * 0.35, vy * 0.35));
            audio.thud(clamp(sp / 30, 0.4, 1.5));
            shake(Math.min(0.5, sp / 55));
            particles.burst(player.pos.x, player.pos.y, {
              n: 12, color: [1, 0.85, 0.5], color2: [1, 1, 1],
              speed: 7, up: 4, life: 0.5, size: 3,
            });
          }
          player.stallT = CFG.STALL_TIME * 0.6;
        }
      } else if (kind === 'building' || kind === 'wall' || kind === 'wreck') {
        // 撞墙：不扣血，减速 + 撞击反馈（火花/雪屑）
        const sp = Math.hypot(player.vel.x, player.vel.y);
        if (sp > 3) {
          player.body.setLinearVelocity(new Vec2(player.vel.x * 0.35, player.vel.y * 0.35));
          audio.thud(clamp(sp / 30, 0.4, 1.5));
          shake(Math.min(0.5, sp / 55));
          particles.burst(player.pos.x, player.pos.y, {
            n: 12, color: [1, 0.85, 0.5], color2: [1, 1, 1],
            speed: 7, up: 4, life: 0.5, size: 3,
          });
        }
        player.stallT = CFG.STALL_TIME * 0.6;
      } else if (kind === 'car') {
        const cop = other.ref ? other.ref.police : null;
        if (cop) {
          player.stallT = CFG.STALL_TIME;
          audio.thud(0.8);
          shake(0.25);
        }
      } else if (kind === 'barrel') {
        // 撞桶未爆：震屏 + 火花反馈
        player.stallT = CFG.STALL_TIME;
        audio.thud(0.75);
        shake(0.35);
        particles.burst(player.pos.x, player.pos.y, {
          n: 10, color: [1, 0.6, 0.2], color2: [1, 0.85, 0.4],
          speed: 6, up: 4, life: 0.45, size: 3,
        });
      }
    }

    // 警车撞楼/撞墙 → 掉血（撞玩家已在 ram 判定）
    const copRef = (ua.kind === 'car' && ua.ref?.police) ? ua.ref.police : (ub.kind === 'car' && ub.ref?.police) ? ub.ref.police : null;
    if (copRef && (other.kind === 'building' || other.kind === 'wall')) {
      const v = copRef.v;
      const sp = Math.hypot(v.vel.x, v.vel.y);
      if (sp > 18) {
        const dead = copRef.damage((sp - 18) * 4);
        if (dead) onWreck(copRef, 'ram');
      }
    }
  }
}

function explode(barrel) {
  if (!city.explodeBarrel(barrel)) return;
  const x = barrel.x0, z = barrel.z0;
  // 玩家伤害（贴脸自伤）
  const pd = Math.hypot(player.pos.x - x, player.pos.y - z);
  if (pd < CFG.BOOM_RADIUS) {
    damagePlayer(CFG.BOOM_DMG * (1 - pd / CFG.BOOM_RADIUS), 'boom');
    // 冲击波推开
    const a = Math.atan2(player.pos.y - z, player.pos.x - x);
    const imp = 900 * (1 - pd / CFG.BOOM_RADIUS);
    player.body.applyForceToCenter(new Vec2(Math.cos(a) * imp, Math.sin(a) * imp), true);
    player.stallT = CFG.STALL_TIME;
  }
  // 警车伤害/摧毁
  for (const p of police.list) {
    if (p.state === PoliceState.WRECK) continue;
    const d = Math.hypot(p.v.pos.x - x, p.v.pos.y - z);
    if (d < CFG.BOOM_RADIUS) {
      const dead = p.damage(CFG.BOOM_DMG * 2 * (1 - d / CFG.BOOM_RADIUS));
      if (dead) { onWreck(p, 'boom', { x, z }); }
      else {
        const a = Math.atan2(p.v.pos.y - z, p.v.pos.x - x);
        p.v.body.applyForceToCenter(new Vec2(Math.cos(a) * 700, Math.sin(a) * 700), true);
      }
    }
  }
  // 连锁引爆
  for (const other of city.barrels) {
    if (other === barrel || !other.alive) continue;
    const d = Math.hypot(other.x0 - x, other.z0 - z);
    if (d < CFG.BOOM_RADIUS * 0.8) {
      other.armed = true;
      setTimeout(() => { if (other.alive) explode(other); }, rand(120, 400));
    }
  }
  // 特效
  waves.spawn(x, z);
  particles.burst(x, z, { n: 46, color: [1, 0.75, 0.25], color2: [1, 0.35, 0.1], speed: 20, up: 9, life: 1.0, size: 7 });
  particles.burst(x, z, { n: 16, color: [0.4, 0.4, 0.45], speed: 8, up: 5, life: 1.6, size: 11 });
  audio.boom();
  shake(0.7);
  flashScreen(0.5);
  if (G.state === 'play') {
    addScore(CFG.BOOM_SCORE, 'BOOM +');
    bumpCombo();
    // 技巧对冲降热度
    G.heat = Math.max(0, G.heat - 0.5);
  }
}

function damagePlayer(amount, cause) {
  if (G.state !== 'play' || amount <= 0) return;
  G.hp -= amount;
  audio.hurt();
  flashScreen(0.35);
  shake(0.4);
  if (G.hp <= 0) {
    G.hp = 0;
    gameOver();
  }
}

function onWreck(p, mode = 'ram', blast = null) {
  audio.wreck();
  // 原地留下残骸；被炸时还会炸飞翻滚
  p.wreck(mode, blast);
  particles.burst(p.v.pos.x, p.v.pos.y, { n: 30, color: [1, 0.6, 0.2], speed: 14, up: 6, life: 0.9, size: 6 });
  if (mode === 'boom') {
    particles.burst(p.v.pos.x, p.v.pos.y, { n: 18, color: [0.35, 0.35, 0.4], color2: [0.15, 0.15, 0.2], speed: 7, up: 5, life: 2.2, size: 13 });
    waves.spawn(p.v.pos.x, p.v.pos.y, 8);
  }
  if (G.state === 'play') { addScore(CFG.WRECK_SCORE, 'WRECK +'); bumpCombo(); G.heat = Math.max(0, G.heat - 0.4); }
}

// ============ 计分 ============
function addScore(n, label) {
  G.score += n * G.combo;
  if (label) {
    G.driftScorePending = 0;
    showPop(`${label}${Math.round(n * G.combo)}`);
  }
}
let popT = 0;
function showPop(txt) {
  const el = document.getElementById('drift-pop');
  if (el) { el.textContent = txt; el.classList.add('on'); popT = 0.9; }
}
function bumpCombo() {
  G.comboT = CFG.COMBO_WINDOW;
  G.combo = Math.min(8, G.combo + 1);
}

// ============ 画面抖动/闪白 ============
let shakeT = 0, shakeAmp = 0;
function shake(a) {
  if (!Settings.get('shake')) return;
  shakeT = Math.max(shakeT, 0.35); shakeAmp = Math.max(shakeAmp, a);
}
let flashT = 0;
function flashScreen(a) { flashT = Math.max(flashT, a); const el = document.getElementById('flash'); if (el) el.style.opacity = String(a); }

// ============ 开始/结束 ============
function startGame() {
  audio.ensure(); audio.resume();
  G.state = 'play';
  G.paused = false;
  document.getElementById('pause-ov')?.classList.add('hidden');
  document.getElementById('btn-pause')?.classList.remove('on');
  G.time = 0; G.hp = CFG.HP_MAX; G.heat = 0; G.stars = 0;
  G.score = 0; G.combo = 1; G.comboT = 0;
  G.regenT = CFG.HP_REGEN_IVAL;
  // 远距重生修复：重置城市窗口，确保出生区块(0)必定存在
  for (const i of [...city.chunks.keys()]) city.destroyChunk(i);
  city.ensure(0, 0);
  // 出生在第 0 区块路起点上，车头沿路向
  const c0 = city.chunks.get(0);
  if (c0 && c0.main.length >= 2) {
    const a = c0.main[0], b = c0.main[1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const dl = Math.hypot(dx, dz) || 1;
    player.setTransform(a.x + (dx / dl) * 8, a.z + (dz / dl) * 8, Math.atan2(dz, dx));
  } else {
    player.setTransform(0, 0, 0);
  }
  player.stallT = 0;
  trail.clear();
  // 只清警车，保留直升机（police.destroy 会连带销毁 heli）
  for (const p of police.list) p.destroy();
  police.list = [];
  police.clearAim();
  police.clearWrecks();
  document.getElementById('screen-menu')?.classList.add('hidden');
  document.getElementById('screen-over')?.classList.add('hidden');
  document.getElementById('ui')?.classList.remove('hidden');
  if (input.isTouch) document.getElementById('touch')?.classList.remove('hidden');
  const hint = document.getElementById('hint');
  if (hint) { hint.classList.add('on'); setTimeout(() => hint.classList.remove('on'), 6000); }
  audio.ui();
}

function gameOver() {
  G.state = 'over';
  police.clearAim();
  const total = Math.floor(G.score + G.time * CFG.SCORE_TIME);
  const isBest = total > G.best;
  if (isBest) {
    G.best = total;
    localStorage.setItem('snowdrift_best', String(total));
    hud.setBest(total);
  }
  const over = document.getElementById('screen-over');
  if (over) {
    over.classList.remove('hidden');
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('over-time', `${G.time.toFixed(1)}s`);
    set('over-tech', String(Math.floor(G.score)));
    set('over-score', String(total));
    set('over-best', String(G.best));
    document.getElementById('over-newbest')?.classList.toggle('hidden', !isBest);
  }
  audio.uiLow();
}

// ============ 热度/星级 ============
function togglePause(force) {
  if (G.state !== 'play') return;
  G.paused = typeof force === 'boolean' ? force : !G.paused;
  document.getElementById('pause-ov')?.classList.toggle('hidden', !G.paused);
  document.getElementById('btn-pause')?.classList.toggle('on', G.paused);
  if (G.paused) { audio.engine(0, 0, false); audio.siren(999, false); }
}

function updateHeat(dt) {
  // 连续热度 0..5：30s 后按 1/25 每秒增长；技巧行为直接扣 heat
  if (G.time > CFG.HEAT_GRACE) G.heat = Math.min(CFG.HEAT_MAX, G.heat + dt / CFG.HEAT_PER_STAR);
  G.stars = clamp(Math.floor(G.heat + 0.001), 0, CFG.HEAT_MAX);
  G.heliLit = G.stars >= 4;
}

// ============ 灯光池 ============
const lightList = [];
function updateLights(center) {
  lightList.length = 0;
  for (const l of city.lights) {
    const d = (l.x - center.x) ** 2 + (l.z - center.z) ** 2;
    if (d < 160 * 160) lightList.push({ l, d });
  }
  lightList.sort((a, b) => a.d - b.d);
  let n = Math.min(MAX_LIGHTS - 6, lightList.length);
  for (let i = 0; i < n; i++) {
    const l = lightList[i].l;
    uniforms.uLightPos.value[i].set(l.x, l.z, l.i);
    uniforms.uLightCol.value[i].set(l.c[0], l.c[1], l.c[2]);
  }
  // 动态灯：玩家头灯 + 警车头灯 + 爆炸闪光
  let k = n;
  const addDyn = (x, z, i, r, g, b) => {
    if (k >= MAX_LIGHTS) return;
    uniforms.uLightPos.value[k].set(x, z, i);
    uniforms.uLightCol.value[k].set(r, g, b);
    k++;
  };
  if (G.state !== 'menu') {
    const pp = player.pos, pa = player.angle;
    addDyn(pp.x + Math.cos(pa) * 8, pp.y + Math.sin(pa) * 8, 1.1, 1.0, 0.92, 0.72);
    for (const p of police.list) {
      if (p.state === PoliceState.WRECK) continue;
      const q = p.v.pos, a = p.v.angle;
      addDyn(q.x + Math.cos(a) * 7, q.y + Math.sin(a) * 7, 0.8, 0.85, 0.9, 1.0);
      // 警灯氛围：红蓝闪染色洒在路面上
      const lc = p.lightColor;
      addDyn(q.x, q.y, p.lightI, lc[0], lc[1], lc[2]);
    }
  }
  uniforms.uLightCount.value = k;
}

// ============ 尺寸 ============
function resize() {
  const w = innerWidth, h = innerHeight;
  const scale = Math.max(2, Math.round(h / CFG.PX_TARGET));
  renderer.setSize(Math.floor(w / scale), Math.floor(h / scale), false);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  camera.aspect = w / h;
  // 竖屏：视野稍拉高
  camera.fov = w < h ? 50 : 38;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ============ 碰撞互伤：警车撞玩家（美式碰撞） ============
let ramT = 0;
function policeRamCheck(dt) {
  ramT -= dt;
  if (ramT > 0) return;
  ramT = 0.5;
  for (const p of police.list) {
    if (p.state === PoliceState.WRECK) continue;
    const d = Math.hypot(p.v.pos.x - player.pos.x, p.v.pos.y - player.pos.y);
    if (d < 3.6) {
      const rel = Math.hypot(p.v.vel.x - player.vel.x, p.v.vel.y - player.vel.y);
      if (rel > CFG.POLICE_RAM_MIN) {
        // 警车掉血（玩家高速撞击可撞毁警车）
        const dead = p.damage((rel - CFG.POLICE_RAM_MIN) * CFG.POLICE_RAM_DMG);
        if (dead) onWreck(p, 'ram');
        else audio.thud(0.7);
      }
    }
  }
}

// ============ 射击结算 ============
police.onShot = (p) => {
  audio.shot();
  // 子弹线可视化由 aimLine 残留一帧（直接闪烁）
  particles.burst(p.v.pos.x, p.v.pos.y, { n: 6, color: [1, 0.9, 0.5], speed: 10, up: 2, life: 0.3, size: 4 });
  const pp = player.pos;
  const d = Math.hypot(pp.x - p.v.pos.x, pp.y - p.v.pos.y);
  // 射线上的油桶：枪击引爆
  for (const b of city.barrels) {
    if (!b.alive) continue;
    const bx = b.x0 - p.v.pos.x, bz = b.z0 - p.v.pos.y;
    const bd = Math.hypot(bx, bz);
    if (bd > CFG.AIM_RANGE) continue;
    const bAng = Math.atan2(bz, bx);
    if (Math.abs(angleDiff(p.aimAngle, bAng)) * bd < 1.4) {
      explode(b);
      break;
    }
  }
  // 玩家在射线上且距离合适 → 命中
  if (d < CFG.AIM_RANGE) {
    const ang = Math.atan2(pp.y - p.v.pos.y, pp.x - p.v.pos.x);
    const off = Math.abs(angleDiff(p.aimAngle, ang)) * d;
    if (off < CFG.AIM_WIDTH + 1.2) {
      damagePlayer(CFG.SHOT_DMG, 'shot');
      if (G.state === 'play') G.heat = Math.max(0, G.heat - 0.15);
    }
  }
};
police.onHeliMG = () => {
  audio.shot();
  const pp = player.pos, hp = police.heli.pos;
  const d = Math.hypot(pp.x - hp.x, pp.y - hp.z);
  // 直升机射击带追踪，较难完全躲开：按距离衰减
  if (d < CFG.AIM_RANGE) {
    damagePlayer(CFG.HELI_MG_DMG * clamp(1 - d / CFG.AIM_RANGE, 0.3, 1), 'mg');
  }
};

// ============ 主循环 ============
let last = performance.now();
let acc = 0;
const FIXED = 1 / 120;
let aimCheckT = 0;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.1) dt = 0.1;

  input.poll();
  if (input.consumePause()) {
    if (isModalOpen()) ui.close();
    else togglePause();
  }
  if (G.state === 'menu') {
    const s = input.consumeStart();
    if (s && !isModalOpen()) startGame();
  } else if (G.state === 'over') {
    if (input.consumeRestart()) startGame();
  } else {
    if (input.consumeRestart()) startGame();
  }

  // 暂停：冻结物理与逻辑，只渲染静帧
  if (G.paused) {
    renderer.render(scene, camera);
    return;
  }

  // 固定步物理
  acc += dt;
  let steps = 0;
  while (acc >= FIXED && steps < 8) {
    if (G.state === 'play') {
      stepPhysics(FIXED);
      player.syncMesh();
    }
    else world.step(FIXED, 8, 3);
    acc -= FIXED; steps++;
  }
  processContacts();

  // 游戏逻辑
  if (G.state === 'play') {
    G.time += dt;
    // 生存分
    G.score += CFG.SCORE_TIME * dt;
    // 连击窗口
    if (G.comboT > 0) { G.comboT -= dt; if (G.comboT <= 0) G.combo = 1; }
    // 回血
    G.regenT -= dt;
    if (G.regenT <= 0) {
      G.regenT += CFG.HP_REGEN_IVAL;
      if (G.hp > 0 && G.hp < CFG.HP_MAX) G.hp = Math.min(CFG.HP_MAX, G.hp + CFG.HP_REGEN);
    }
    updateHeat(dt);
    // 速度
    const sp = Math.hypot(player.vel.x, player.vel.y);
    G.speedKmh = sp * 3.6;
    // 漂移判定
    const drifting = Math.abs(player.vR || 0) > CFG.DRIFT_MIN_V && Math.abs(player.vF || 0) > CFG.DRIFT_MIN_F;
    if (drifting) {
      trail.push(player.pos.x, player.pos.y);
      if (Math.random() < dt * 8) audio.screech(0.12);
      const gain = CFG.DRIFT_SCORE * dt;
      G.score += gain;
      G.driftScorePending += gain;
      G.heat = Math.max(0, G.heat - dt * 0.06);   // 漂移对冲热度
    }
    // 双轮印：所有车行驶留痕（每 1.5u 一段，左右各一条）
    const emitSkids = (v) => {
      const p = v.pos;
      if (!v._sk || Math.hypot(p.x - v._sk.x, p.y - v._sk.y) > 1.5) {
        skids.add(p.x, p.y, v.angle);
        v._sk = { x: p.x, y: p.y };
      }
    };
    emitSkids(player);
    for (const pl of police.list) if (pl.state !== PoliceState.WRECK) emitSkids(pl.v);
    // 擦肩 near-miss
    for (const p of police.list) {
      if (p.state === PoliceState.WRECK) continue;
      const d = Math.hypot(p.v.pos.x - player.pos.x, p.v.pos.y - player.pos.y);
      if (d < 4.2 && sp > 20) {
        const lastT = G.nearMissT.get(p) || -10;
        if (G.time - lastT > 4) {
          G.nearMissT.set(p, G.time);
          addScore(CFG.NEARMISS_SCORE, 'NEAR MISS +');
          bumpCombo();
          audio.nearmiss();
          G.heat = Math.max(0, G.heat - 0.3);
          particles.burst((p.v.pos.x + player.pos.x) / 2, (p.v.pos.y + player.pos.y) / 2,
            { n: 8, color: [0.5, 0.9, 1], speed: 6, up: 3, life: 0.5, size: 4 });
        }
      }
    }
    // 被瞄准提示
    G.aimed = police.list.some((p) => p.state === PoliceState.AIM);
    G.heliWarn = G.heliLit;
    // 回冲速度（卡住后重新加速已由 stallT 处理）
    policeRamCheck(dt);

    // 漂移拖尾淡出 & 车辙
    if (!drifting && Math.random() < dt * 2) { /* 尾迹自行淡出 */ }
  }

  // 特效更新
  police.update(dt, G);
  city.update(dt);
  snow.update(dt, { x: camera.position.x, z: camera.position.z });
  trail.update(dt);
  skids.flush();
  particles.update(dt);
  waves.update(dt);

  // 冒烟：警车残骸（撞毁留在路边的报废车，持续冒黑烟更醒目）
  for (const p of police.list) {
    if (p.state === PoliceState.WRECK && Math.random() < dt * 12) {
      particles.smoke(p.v.pos.x, p.v.pos.y);
    }
  }
  for (const w of police.wrecks) {
    if (!w._sm) w._sm = 0;
    w._sm += dt;
    if (w._sm > 0.32) {
      w._sm = 0;
      particles.smoke(w.mesh.position.x, w.mesh.position.z);
    }
  }

  // 摄像机（世界固定轴向）
  const targetX = player.pos.x + player.vel.x * CFG.CAM_LOOKAHEAD;
  const targetZ = player.pos.y + player.vel.y * CFG.CAM_LOOKAHEAD;
  const k = 1 - Math.exp(-CFG.CAM_LERP * dt);
  camera.position.x = lerp(camera.position.x, targetX, k);
  camera.position.z = lerp(camera.position.z, targetZ + CFG.CAM_D, k);
  camera.position.y = CFG.CAM_H;
  if (shakeT > 0) {
    shakeT -= dt;
    const a = shakeAmp * (shakeT / 0.35);
    camera.position.x += rand(-a, a) * 2;
    camera.position.z += rand(-a, a) * 2;
    if (shakeT <= 0) shakeAmp = 0;
  }
  camera.lookAt(camera.position.x, 0, camera.position.z - CFG.CAM_D);

  // 世界窗口
  city.ensure(player.pos.x, player.pos.y);
  ground.position.x = Math.round(camera.position.x / 20) * 20;
  ground.position.z = Math.round(camera.position.z / 20) * 20;

  // 灯光
  uniforms.uCam.value.copy(camera.position);
  updateLights({ x: camera.position.x, z: camera.position.z });

  // 音效
  if (G.state === 'play') {
    const sp = Math.hypot(player.vel.x, player.vel.y) / CFG.MAX_SPEED;
    const load = Math.abs(player.vR || 0) / 20;
    audio.engine(sp, load, true);
    let minD = 999;
    for (const p of police.list) {
      if (p.state === PoliceState.WRECK) continue;
      minD = Math.min(minD, Math.hypot(p.v.pos.x - player.pos.x, p.v.pos.y - player.pos.y));
    }
    audio.siren(minD, minD < 90);
  } else {
    audio.engine(0, 0, false);
    audio.siren(999, false);
  }

  // HUD
  hud.update(dt, G);
  if (flashT > 0) {
    flashT -= dt * 1.6;
    const el = document.getElementById('flash');
    if (el) el.style.opacity = String(Math.max(0, flashT));
  }
  if (popT > 0) {
    popT -= dt;
    if (popT <= 0) document.getElementById('drift-pop')?.classList.remove('on');
  }

  renderer.render(scene, camera);
}

// ============ 物理步 ============
function stepPhysics(dt) {
  player.drive(dt, input.steer, 1, input.brake, input.drift);
  // 警车 AI 决策在 police.update（帧率）内已调用 drive
  // 记录碰前速度：碰撞处理在 step 后运行，届时速度已被求解器清零
  player.preVel = { x: player.vel.x, y: player.vel.y };
  world.step(dt, 8, 3);
}

requestAnimationFrame(frame);

// 菜单按钮
document.getElementById('btn-start')?.addEventListener('click', () => startGame());
document.getElementById('btn-restart')?.addEventListener('click', () => startGame());
// 暂停按钮 / 点击遮罩继续
document.getElementById('btn-pause')?.addEventListener('click', () => togglePause());
document.getElementById('pause-ov')?.addEventListener('click', () => togglePause(false));

// 调试钩子
window.__game = { G, city, scene, player: () => player, THREE, startGame, audio, input, ui, Settings, police, explode, particles, waves };
