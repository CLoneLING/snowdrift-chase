// 车辆：网格 + 2.5D 街机物理（planck 刚体）
import * as THREE from 'three';
import { Box, Vec2 } from 'planck';
import { CFG } from './config.js?v=2';
import { canvasTexture, clamp, lerp } from './utils.js';

// ---- 车贴图（像素画） ----
function roofTex(bodyCol, police) {
  return canvasTexture(64, 32, (g, w, h) => {
    g.fillStyle = bodyCol; g.fillRect(0, 0, w, h);
    // 前挡风 (u 大端 = 车头)
    g.fillStyle = '#0d1b2e';
    g.fillRect(42, 4, 8, 24);
    g.fillStyle = '#16283f'; g.fillRect(43, 5, 6, 22);
    // 后挡风
    g.fillRect(14, 5, 7, 22);
    // 车顶条纹
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(24, 2, 14, 28);
    // 车头灯
    g.fillStyle = '#fff6c8'; g.fillRect(59, 3, 5, 7); g.fillRect(59, 22, 5, 7);
    // 车尾灯
    g.fillStyle = '#ff3b30'; g.fillRect(0, 3, 4, 6); g.fillRect(0, 23, 4, 6);
    if (police) {
      // 警灯条
      g.fillStyle = '#1b2233'; g.fillRect(26, 8, 12, 16);
      g.fillStyle = '#ff2d2d'; g.fillRect(26, 8, 6, 16);
      g.fillStyle = '#2d7bff'; g.fillRect(32, 8, 6, 16);
      // 白色引擎盖条
      g.fillStyle = '#e8ecf5'; g.fillRect(50, 12, 14, 8);
    }
  });
}
function sideTex(bodyCol, police) {
  return canvasTexture(64, 16, (g, w, h) => {
    g.fillStyle = bodyCol; g.fillRect(0, 0, w, h);
    if (police) { g.fillStyle = '#e8ecf5'; g.fillRect(10, 4, 44, 9); }
    g.fillStyle = '#0d1b2e';
    g.fillRect(16, 3, 10, 6); g.fillRect(34, 3, 12, 6); // 车窗
    g.fillStyle = '#0a1220'; g.fillRect(0, h - 3, w, 3);   // 底部暗边
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, 0, w, 2);
    g.fillStyle = '#00000033'; g.fillRect(27, 2, 1, 12);   // 门缝
  });
}
function faceTex(front, police) {
  return canvasTexture(16, 16, (g, w, h) => {
    g.fillStyle = front ? '#10141f' : '#10141f'; g.fillRect(0, 0, w, h);
    if (front) {
      g.fillStyle = '#fff6c8'; g.fillRect(1, 3, 5, 4); g.fillRect(10, 3, 5, 4);
      g.fillStyle = '#0d1b2e'; g.fillRect(3, 8, 10, 5);
      if (police) { g.fillStyle = '#e8ecf5'; g.fillRect(2, 1, 12, 3); }
    } else {
      g.fillStyle = '#ff3b30'; g.fillRect(1, 3, 5, 4); g.fillRect(10, 3, 5, 4);
      g.fillStyle = '#0d1b2e'; g.fillRect(4, 9, 8, 4);
      if (police) { g.fillStyle = '#e8ecf5'; g.fillRect(2, 12, 12, 3); }
    }
  });
}
function beamTex() {
  // 扇形光束：径向渐变，圆心=车头（uv 中心），向外渐隐
  return canvasTexture(64, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,248,222,0.95)');
    gr.addColorStop(0.35, 'rgba(255,242,196,0.55)');
    gr.addColorStop(1, 'rgba(255,240,190,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  });
}
function glowTex(color) {
  return canvasTexture(32, 32, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    gr.addColorStop(0, color);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}

let TEX = null;
function textures() {
  if (TEX) return TEX;
  TEX = {
    player: { roof: roofTex('#ffc23c', false), side: sideTex('#ffc23c', false), front: faceTex(true, false), back: faceTex(false, false) },
    police: { roof: roofTex('#26408f', true), side: sideTex('#26408f', true), front: faceTex(true, true), back: faceTex(false, true) },
    beam: beamTex(),
    glowRed: glowTex('rgba(255,60,60,0.9)'),
    glowBlue: glowTex('rgba(70,130,255,0.9)'),
    shadow: glowTex('rgba(0,0,0,0.55)'),
    tail: glowTex('rgba(255,70,50,0.85)'),
  };
  return TEX;
}

function carMesh(police) {
  const T = textures();
  const src = police ? T.police : T.player;
  const { CAR_LEN: L, CAR_WID: W } = CFG;
  const mk = (map) => new THREE.MeshBasicMaterial({ map, fog: true });
  const side = mk(src.side), side2 = mk(src.side);
  const roof = mk(src.roof), bot = new THREE.MeshBasicMaterial({ color: 0x05070d, fog: true });
  const front = mk(src.front), back = mk(src.back);
  const geo = new THREE.BoxGeometry(L, 1.0, W);
  const body = new THREE.Mesh(geo, [side, side2, roof, bot, front, back]);
  body.position.y = 0.52;
  const grp = new THREE.Group();
  grp.add(body);
  // 保险杠暗边
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(L * 0.98, 0.28, W * 1.04),
    new THREE.MeshBasicMaterial({ color: 0x0a0d16, fog: true }));
  skirt.position.y = 0.16;
  grp.add(skirt);
  // 头灯光束（扇形：CircleGeometry 扇面，顶点在车头 +x，径向渐变向外渐隐）
  const beam = new THREE.Mesh(
    new THREE.CircleGeometry(1, 20, -0.7, 1.4),
    new THREE.MeshBasicMaterial({ map: T.beam, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  beam.rotation.x = -Math.PI / 2;
  beam.scale.set(15, 9, 1);
  beam.position.set(L * 0.5, 0.08, 0);
  beam.renderOrder = 3;
  grp.add(beam);
  // 车尾红光
  const tail = new THREE.Mesh(
    new THREE.PlaneGeometry(4.5, W * 2.2),
    new THREE.MeshBasicMaterial({ map: T.tail, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  tail.rotation.x = -Math.PI / 2; tail.rotation.z = -Math.PI / 2;
  tail.position.set(-L * 0.5 - 1.6, 0.07, 0);
  tail.renderOrder = 3;
  grp.add(tail);
  // 影子
  const sh = new THREE.Mesh(
    new THREE.PlaneGeometry(L * 1.3, W * 2.2),
    new THREE.MeshBasicMaterial({ map: T.shadow, transparent: true, depthWrite: false, fog: false }));
  sh.rotation.x = -Math.PI / 2;
  sh.position.y = 0.05;
  sh.renderOrder = 2;
  grp.add(sh);
  // 警灯（灯座 + 红蓝双闪灯面 + 大气光晕，参照红绿灯的赛博氛围）
  let barR = null, barB = null, haloR = null, haloB = null;
  if (police) {
    const mkGlow = (tex, size, y, op) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = y;
      m.renderOrder = 4;
      return m;
    };
    // 灯座（深色横条，像红绿灯的灯箱）
    const house = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 0.3, 0.86),
      new THREE.MeshBasicMaterial({ color: 0x080b13, fog: true }));
    house.position.y = 1.02;
    grp.add(house);
    barR = mkGlow(T.glowRed, 1.6, 1.2, 0); barR.position.x = -0.44;
    barB = mkGlow(T.glowBlue, 1.6, 1.2, 0); barB.position.x = 0.44;
    haloR = mkGlow(T.glowRed, 6.4, 1.26, 0); haloR.position.x = -0.44;
    haloB = mkGlow(T.glowBlue, 6.4, 1.26, 0); haloB.position.x = 0.44;
    grp.add(barR, barB, haloR, haloB);
  }
  return { grp, bars: [barR, barB], halos: [haloR, haloB], bodyMesh: body };
}

// ---- 车辆实体 ----
export class Vehicle {
  constructor(scene, world, { x, y, angle = 0, police = false }) {
    this.scene = scene;
    this.police = police;
    const built = carMesh(police);
    this.mesh = built.grp;
    this.bars = built.bars;
    this.halos = built.halos;
    this.bodyMesh = built.bodyMesh;
    scene.add(this.mesh);

    this.body = world.createBody({
      type: 'dynamic', position: new Vec2(x, y), angle,
      linearDamping: 0, angularDamping: 0, allowSleep: false,
    });
    this.body.createFixture(new Box(CFG.CAR_LEN / 2, CFG.CAR_WID / 2), {
      density: 1.0, friction: 0.15, restitution: 0.2,
      userData: { kind: 'car', ref: this },
    });
    this.body.setUserData(this);
    this.world = world;
    this.stallT = 0;
    this.speed01 = 0;
    this.lastGood = { x, y, a: angle }; // 物理异常时用于复位
  }

  get pos() { return this.body.getPosition(); }
  get angle() { return this.body.getAngle(); }
  get vel() { return this.body.getLinearVelocity(); }

  // 街机驾驶：steer -1..1, throttle 0..1, brake bool, handbrake bool
  drive(dt, steer, throttle, brake, handbrake) {
    const b = this.body;
    const a = b.getAngle();
    const fx = Math.cos(a), fy = Math.sin(a);
    const rx = Math.sin(a), ry = -Math.cos(a);
    const v = b.getLinearVelocity();
    let vF = v.x * fx + v.y * fy;
    let vR = v.x * rx + v.y * ry;
    const mass = b.getMass();
    const stallMul = this.stallT > 0 ? 0.15 : 1;
    if (this.stallT > 0) this.stallT -= dt;

    const F = new Vec2(0, 0);
    if (brake) {
      if (vF > 0.6) { F.x = -fx * CFG.BRAKE * mass; F.y = -fy * CFG.BRAKE * mass; }
      else if (vF > -CFG.REVERSE_SPEED) { F.x = -fx * CFG.ACCEL * 0.7 * mass; F.y = -fy * CFG.ACCEL * 0.7 * mass; }
    } else if (throttle > 0 && vF < CFG.MAX_SPEED * throttle) {
      const sf = 1 - clamp(Math.max(0, vF) / (CFG.MAX_SPEED * throttle), 0, 1);
      F.x = fx * CFG.ACCEL * sf * throttle * stallMul * mass;
      F.y = fy * CFG.ACCEL * sf * throttle * stallMul * mass;
    }
    if (F.x || F.y) b.applyForceToCenter(F, true);

    // 横向抓地
    const grip = handbrake ? CFG.DRIFT_GRIP : CFG.GRIP;
    vR *= grip;
    if (handbrake) vF *= 0.998;
    b.setLinearVelocity(new Vec2(fx * vF + rx * vR, fy * vF + ry * vR));

    // 转向
    const sp = clamp(Math.abs(vF) / 9, 0, 1);
    const dir = vF < -0.5 ? -1 : 1;
    let target = steer * CFG.STEER * sp * dir;
    if (handbrake) target *= CFG.DRIFT_STEER_MUL;
    if (Math.abs(vF) < 1.2) target = steer * 0.6;
    const om = b.getAngularVelocity();
    b.setAngularVelocity(lerp(om, target, 0.16));

    this.speed01 = clamp(Math.abs(vF) / CFG.MAX_SPEED, 0, 1);
    this.vF = vF; this.vR = vR;
  }

  syncMesh() {
    const p = this.body.getPosition();
    const a = this.body.getAngle();
    // 物理异常保护：位置/角度出现 NaN（车体嵌进建筑导致求解器爆掉）时
    // 复位到上一个有效点，避免车体卡死、消失或带 NaN 污染整个物理世界
    if (!isFinite(p.x) || !isFinite(p.y) || !isFinite(a)) {
      const g = this.lastGood;
      this.body.setTransform(new Vec2(g.x, g.y), g.a);
      this.body.setLinearVelocity(new Vec2(0, 0));
      this.body.setAngularVelocity(0);
      this.mesh.position.set(g.x, 0, g.y);
      this.mesh.rotation.y = -g.a;
      this.stallT = 0.35;
      return;
    }
    this.lastGood = { x: p.x, y: p.y, a };
    this.mesh.position.set(p.x, 0, p.y);
    this.mesh.rotation.y = -a;
  }

  setTransform(x, y, angle) {
    this.body.setTransform(new Vec2(x, y), angle);
    this.body.setLinearVelocity(new Vec2(0, 0));
    this.body.setAngularVelocity(0);
    this.syncMesh();
  }

  destroy() {
    this.scene.remove(this.mesh);
    this.mesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    this.world.destroyBody(this.body);
  }
}
