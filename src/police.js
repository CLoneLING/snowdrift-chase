// 警车 AI：追击/拦截/美式别车/横截停 + 瞄准线射击 + 直升机
import * as THREE from 'three';
import { Vec2, Box } from 'planck';
import { CFG } from './config.js?v=2';
import { Vehicle } from './vehicles.js?v=6';
import { clamp, angleDiff, lerp, rand, TAU } from './utils.js';

const State = { CHASE: 0, PIT: 1, CROSS: 2, AIM: 3, WRECK: 4, SPAWN: 5 };

function aimLineMesh(width, color) {
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 6;
  return m;
}

export class Police {
  constructor(scene, world, city, pos, dir, audio) {
    this.scene = scene; this.world = world; this.city = city; this.audio = audio;
    this.v = new Vehicle(scene, world, { x: pos.x, y: pos.z, angle: dir, police: true });
    this.v.police = this;   // 车体 → 警车实例（碰撞判定需要拿到 damage/wreck）
    this.state = State.CHASE;
    this.stateT = rand(0, 2);
    this.hp = CFG.POLICE_HP;
    this.wreckT = 0;
    this.aimT = 0;
    this.aimAngle = 0;
    this.fireWindow = 0;
    this.aimCD = rand(1, 3);
    this.target = { x: pos.x, z: pos.z };
    this.speedTarget = CFG.POLICE_MAXV;
    this.alive = true;
    this.stuckT = 0;
    this.reverseT = 0;
    this.halos = this.v.halos || [];
    this.dead = false;
    this.blown = false;
    this.blownT = 0;
    this.frozen = false;
    this.lightColor = [1, 0.16, 0.16];
    this.lightI = 0.5;

    // 瞄准线（红色射线）
    this.aimLine = aimLineMesh(1, 0xff2d4a);
    this.scene.add(this.aimLine);
    // 读条（地面小条）
    this.chargeBar = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xff2d4a, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.chargeBar.renderOrder = 6;
    this.scene.add(this.chargeBar);
  }

  // mode: 'ram' 原地报废 | 'boom' 被炸飞
  wreck(mode = 'ram', blast = null) {
    if (this.state === State.WRECK) return;
    this.state = State.WRECK;
    this.hideAim();
    // 残骸不留射击线：直接删掉瞄准线实体
    this.disposeAim();
    // 警灯熄灭
    if (this.v.bars) { this.v.bars[0].material.opacity = 0; this.v.bars[1].material.opacity = 0; }
    if (this.halos[0]) this.halos[0].material.opacity = 0;
    if (this.halos[1]) this.halos[1].material.opacity = 0;
    if (mode === 'boom') {
      // 炸飞：远离爆点的冲量 + 翻滚
      const p = this.v.pos;
      let dx = p.x - (blast ? blast.x : p.x);
      let dz = p.y - (blast ? blast.z : p.y);
      const dl = Math.hypot(dx, dz);
      if (dl < 0.01) { dx = Math.cos(this.v.angle); dz = Math.sin(this.v.angle); }
      else { dx /= dl; dz /= dl; }
      this.v.body.setLinearVelocity(new Vec2(dx * 26, dz * 26));
      this.v.body.setAngularVelocity((Math.random() - 0.5) * 9);
      this.blown = true;
      this.blownT = 0;
    }
  }

  // 残骸飞行/落地判定：返回 true 表示可以冻结成永久残骸
  updateWreck(dt) {
    if (!this.blown) return true;
    this.blownT += dt;
    const v = this.v;
    const sp = Math.hypot(v.vel.x, v.vel.y);
    if (sp > 0.05) {
      v.body.setLinearVelocity(new Vec2(v.vel.x * 0.992, v.vel.y * 0.992));
      v.body.setAngularVelocity(v.body.getAngularVelocity() * 0.985);
    }
    v.syncMesh();
    // 视觉抛起高度
    v.mesh.position.y = Math.max(0, 2.6 - this.blownT * 2.2) * Math.min(1, sp / 12);
    if ((sp < 4 && this.blownT > 0.5) || this.blownT > 2.8) return true;
    return false;
  }

  // 转成永久静态残骸（原地留下，可被撞）
  freezeWreck() {
    const v = this.v;
    const p = v.body.getPosition();
    const a = v.body.getAngle();
    this.world.destroyBody(v.body);
    const b = this.world.createBody({ type: 'static', position: new Vec2(p.x, p.y), angle: a });
    b.createFixture(new Box(CFG.CAR_LEN / 2, CFG.CAR_WID / 2), {
      friction: 0.35, restitution: 0.08, userData: { kind: 'wreck', ref: this },
    });
    v.body = b;
    v.syncMesh();
    v.mesh.position.y = -0.08;
    // 撞毁姿态：车身侧倾（残骸定格，不再运动）
    v.mesh.rotation.z = (Math.random() - 0.5) * 0.42;
    // 烧焦：压暗车体（保留一点可辨识度），熄掉所有加色光效（头灯/尾灯/警灯/光晕）
    v.mesh.traverse((o) => {
      if (!o.material) return;
      const arr = Array.isArray(o.material);
      const mats = arr ? o.material : [o.material];
      const out = mats.map((m) => {
        const c = m.clone();
        if (c.blending === THREE.AdditiveBlending) c.opacity = 0;
        else {
          c.color.multiplyScalar(0.42);
          if (c.emissive) { c.emissive.setRGB(0.06, 0.025, 0.01); c.emissiveIntensity = 1; }
        }
        return c;
      });
      o.material = arr ? out : out[0];
    });
    this.frozen = true;
    return { mesh: v.mesh, body: b };
  }

  disposeAim() {
    if (this.aimDead) return;
    this.aimDead = true;
    this.scene.remove(this.aimLine, this.chargeBar);
    this.aimLine.geometry.dispose(); this.aimLine.material.dispose();
    this.chargeBar.geometry.dispose(); this.chargeBar.material.dispose();
  }

  // 返回 'shot' | 'cancel' | null
  update(dt, g) {
    const v = this.v;
    if (this.state === State.WRECK) {
      this.wreckT -= dt;
      v.mesh.rotation.z = Math.min(0.12, (CFG.RESPAWN - this.wreckT) * 0.05) * Math.sin(this.wreckT * 3);
      return null;
    }

    const p = v.pos;
    const pp = g.player.pos;
    const dx = pp.x - p.x, dz = pp.y - p.y;
    const dist = Math.hypot(dx, dz);
    const toPlayer = Math.atan2(dz, dx);
    const playerSpeed = Math.hypot(g.player.vel.x, g.player.vel.y);

    this.aimCD -= dt;
    this.stateT += dt;

    let steer = 0, throttle = 1, brake = false;

    // ---- 状态机 ----
    if (this.state === State.AIM) {
      // 瞄准读条：跟随或锁定
      this.aimT += dt;
      const lit = g.heliLit;
      const aimTime = lit ? CFG.AIM_TIME_HELILIT : CFG.AIM_TIME;
      if (lit) {
        const d = angleDiff(this.aimAngle, toPlayer);
        this.aimAngle += clamp(d, -CFG.AIM_TRACK * dt, CFG.AIM_TRACK * dt);
      }
      const inRay = this._rayHits(this.aimAngle, pp, p, CFG.AIM_WIDTH);
      if (this.aimT >= aimTime) {
        this.aimLine.material.opacity = 0;
        this.chargeBar.material.opacity = 0;
        this.state = State.CHASE;
        this.stateT = 0;
        this.aimCD = inRay ? CFG.AIM_CD_FIRE : CFG.AIM_CD;
        return inRay ? 'shot' : 'cancel';
      }
      // 读条可视化
      const t = this.aimT / aimTime;
      this.aimLine.material.opacity = 0.55 + Math.sin(this.aimT * 30) * 0.15;
      this.chargeBar.material.opacity = 0.9;
      this.chargeBar.scale.set(6 * t, 1, 0.8);
      this.chargeBar.position.set(p.x, 0.1, p.y);
      // 继续贴近玩家
      steer = this._steerTo(toPlayer, v);
      throttle = 0.5;
    } else if (dist < 9 && this.aimCD <= 0 && this.fireWindow > 0) {
      // 接触窗口内 → 瞄准
      this.state = State.AIM;
      this.aimT = 0;
      this.aimAngle = toPlayer + rand(-0.15, 0.15);
      this.fireWindow = 0;
      this._setupAimLine(p, this.aimAngle);
    } else {
      // ---- 驾驶行为 ----
      const stars = g.stars;
      const roll = (this.stateT % 6);
      if (this.state === State.CHASE) {
        // 美式别车：贴到玩家侧后方
        if (dist < 26 && roll > 4.2 && this.pitCD === undefined) this.pitCD = 0;
        if (this.pitCD !== undefined && this.pitCD < 3.5) {
          this.pitCD += dt;
          const side = this.side || (this.side = Math.sign(dz) || 1);
          this.target = { x: pp.x + Math.cos(toPlayer + Math.PI) * 5 + Math.cos(toPlayer + Math.PI / 2) * side * 3.2,
                          z: pp.y + Math.sin(toPlayer + Math.PI) * 5 + Math.sin(toPlayer + Math.PI / 2) * side * 3.2 };
          if (this.pitCD > 3.5) { this.pitCD = undefined; this.side = undefined; }
        } else if (dist > 40 && Math.random() < 0.5) {
          // 超车横截停：预判玩家前方
          const lead = 10 + playerSpeed * 0.35;
          this.target = { x: pp.x + Math.cos(toPlayer) * lead, z: pp.y + Math.sin(toPlayer) * lead };
          this.crossT = (this.crossT || 0) + dt;
        } else {
          this.target = { x: pp.x, z: pp.y };
          this.crossT = 0;
        }
        this.speedTarget = CFG.POLICE_MAXV + stars * 1.2;
        const ta = Math.atan2(this.target.z - p.y, this.target.x - p.x);
        steer = this._steerTo(ta, v);
        throttle = 1;
        // 接触开枪窗口
        if (dist < 14) this.fireWindow = CFG.AIM_WINDOW;
        if (this.fireWindow > 0) this.fireWindow -= dt;
      }
    }

    // 避障：前方射线
    steer = this._avoid(steer, v);

    // 脱困：长时间低速（撞墙/卡角）→ 倒车甩开
    if (this.state === State.AIM || this.state === State.WRECK) {
      this.stuckT = 0;
    } else {
      const sp = Math.hypot(v.vel.x, v.vel.y);
      this.stuckT = sp < 2.5 ? this.stuckT + dt : 0;
      if (this.reverseT > 0) {
        this.reverseT -= dt;
        brake = true;
        steer = clamp(steer + 0.6, -1, 1); // 倒车时带点方向甩尾
      } else if (this.stuckT > 1.3) {
        this.reverseT = 0.9;
        this.stuckT = 0;
      }
    }

    v.drive(dt, steer, throttle, brake, false);
    v.syncMesh();

    // 警灯闪烁：红蓝双闪 + 氛围光晕（参照红绿灯的赛博氛围感）
    const cyc = (performance.now() / 1000) % 1.0;
    const strobe = (a, b) => {
      const e = 0.05;
      const up = Math.max(0, Math.min(1, (cyc - a) / e));
      const dn = Math.max(0, Math.min(1, (b - cyc) / e));
      return Math.min(up, dn);
    };
    const rA = Math.max(strobe(0.02, 0.17), strobe(0.23, 0.38));
    const bA = Math.max(strobe(0.52, 0.67), strobe(0.73, 0.88));
    if (v.bars[0]) {
      v.bars[0].material.opacity = 0.22 + rA * 0.78;
      v.bars[1].material.opacity = 0.22 + bA * 0.78;
    }
    if (this.halos[0]) this.halos[0].material.opacity = rA * 0.34;
    if (this.halos[1]) this.halos[1].material.opacity = bA * 0.34;
    const m = Math.max(rA, bA);
    if (rA >= bA) this.lightColor = [1, 0.16, 0.16];
    else this.lightColor = [0.22, 0.42, 1];
    this.lightI = 0.5 + m * 0.9;

    // 瞄准线跟随
    if (this.state === State.AIM) this._setupAimLine(p, this.aimAngle);
    return null;
  }

  _setupAimLine(p, ang) {
    const L = CFG.AIM_RANGE;
    const m = this.aimLine;
    m.position.set(p.x + Math.cos(ang) * L / 2, 0.14, p.y + Math.sin(ang) * L / 2);
    m.rotation.y = -ang + Math.PI / 2;
    m.scale.set(0.5, 1, L);
  }

  _rayHits(ang, target, from, width) {
    // 目标是否在射线上
    const dx = target.x - from.x, dz = target.y - from.y;
    const d = Math.hypot(dx, dz);
    if (d > CFG.AIM_RANGE) return false;
    const a = Math.atan2(dz, dx);
    const off = Math.abs(angleDiff(ang, a)) * d;
    return off < width;
  }

  _steerTo(ta, v) {
    const a = v.angle;
    const d = angleDiff(a, ta);
    return clamp(d * 2.2, -1, 1);
  }

  _avoid(steer, v) {
    const a = v.angle;
    const p = v.pos;
    const fx = Math.cos(a), fy = Math.sin(a);

    // 前方 14u 射线：撞到建筑/墙/灯杆 → 朝法线方向转向
    const p1 = new Vec2(p.x + fx * 2, p.y + fy * 2);
    const p2 = new Vec2(p.x + fx * 14, p.y + fy * 14);
    let hit = null;
    this.world.rayCast(p1, p2, (fix, pt, nrm) => {
      const ud = fix.getUserData();
      if (ud && ud.kind === 'car') return 1;       // 车辆交给碰撞处理
      hit = { x: pt.x, y: pt.y, nx: nrm.x, ny: nrm.y };
      return 0;
    });
    if (hit) {
      // 朝障碍物法线方向偏（贴墙时顺着墙滑）
      const away = Math.atan2(hit.ny, hit.nx);
      const d = angleDiff(a, away);
      steer = clamp(steer + clamp(d * 1.8, -1, 1), -1, 1);
    }

    // 道路弱吸附（防止开出路太远）
    const near = this.city.nearestRoad(p.x, p.y);
    if (near && near.d > CFG.ROAD_HW + 6) {
      const ta = Math.atan2(near.z - p.y, near.x - p.x);
      const d = angleDiff(a, ta);
      steer = clamp(steer + clamp(d * 1.5, -1, 1) * 0.7, -1, 1);
    }
    return steer;
  }

  // 受伤；返回是否被摧毁（状态由 wreck() 统一接管）
  damage(amount) {
    if (this.dead || this.state === State.WRECK) return false;
    this.hp -= amount;
    if (this.hp <= 0) { this.dead = true; return true; }
    return false;
  }

  hideAim() {
    this.aimLine.material.opacity = 0;
    this.chargeBar.material.opacity = 0;
  }

  destroy() {
    this.v.destroy();
    this.scene.remove(this.aimLine, this.chargeBar);
    this.aimLine.geometry.dispose(); this.aimLine.material.dispose();
    this.chargeBar.geometry.dispose(); this.chargeBar.material.dispose();
  }
}

// ---- 直升机 ----
export class Heli {
  constructor(scene) {
    this.scene = scene;
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(6, 1.6, 2.2),
      new THREE.MeshBasicMaterial({ color: 0x1a2133, fog: true }));
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.4, 2),
      new THREE.MeshBasicMaterial({ color: 0x0d1424, fog: true }));
    cabin.position.set(2.2, 0.2, 0);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.5, 0.5),
      new THREE.MeshBasicMaterial({ color: 0x1a2133, fog: true }));
    tail.position.set(-4.5, 0.4, 0);
    const rotor = new THREE.Mesh(new THREE.BoxGeometry(11, 0.12, 0.7),
      new THREE.MeshBasicMaterial({ color: 0x9fb4d8, transparent: true, opacity: 0.6, fog: false }));
    rotor.position.y = 1.4;
    this.rotor = rotor;
    const rotor2 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.6, 2.4),
      new THREE.MeshBasicMaterial({ color: 0x9fb4d8, transparent: true, opacity: 0.5, fog: false }));
    rotor2.position.set(-6.4, 0.6, 0);
    this.rotor2 = rotor2;
    // 聚光灯锥
    const spot = new THREE.Mesh(
      new THREE.ConeGeometry(7, 46, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfff3c0, transparent: true, opacity: 0.10,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    spot.position.set(0, 15, 0);
    this.spot = spot;
    g.add(body, cabin, tail, rotor, rotor2);
    this.mesh = g;
    this.pos = { x: 0, z: 0 };
    this.active = false;
    scene.add(g, spot);
    this.mgT = 0;
    this.mgCD = 0;
    this.tracer = aimLineMesh(1, 0xffc23c);
    this.tracer.material.opacity = 0;
    scene.add(this.tracer);
  }

  update(dt, g) {
    if (!this.active) { this.mesh.visible = false; this.spot.visible = false; return; }
    this.mesh.visible = true;
    this.spot.visible = true;
    // 盘旋在玩家侧后上方
    const pp = g.player.pos;
    const t = performance.now() / 1000;
    const tx = pp.x + Math.cos(t * 0.4) * 22 - g.player.vel.x * 0.4;
    const tz = pp.y + Math.sin(t * 0.4) * 22 - g.player.vel.y * 0.4;
    this.pos.x = lerp(this.pos.x, tx, 1 - Math.exp(-2.5 * dt));
    this.pos.z = lerp(this.pos.z, tz, 1 - Math.exp(-2.5 * dt));
    this.mesh.position.set(this.pos.x, 30, this.pos.z);
    this.mesh.rotation.y = Math.atan2(g.player.vel.y, g.player.vel.x) + Math.PI;
    this.rotor.rotation.y += dt * 30;
    this.rotor2.rotation.x += dt * 25;
    // 聚光灯：锥顶贴机身、开口对准玩家地面（scene 级节点，直接四元数定向）
    // 锥高 46 > 机身离地 30：底面穿入地下，由地面遮挡，只留光束感（无实体悬浮感）
    const SH = 46;
    const sd = new THREE.Vector3(pp.x - this.pos.x, -30, pp.y - this.pos.z);
    if (sd.lengthSq() > 1e-4) sd.normalize(); else sd.set(0, -1, 0);
    this.spot.position.set(this.pos.x + sd.x * SH / 2, 30 + sd.y * SH / 2, this.pos.z + sd.z * SH / 2);
    this.spot.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), sd);

    // 5 星机枪
    if (g.stars >= CFG.HELI_MG_TIME) {
      this.mgCD -= dt;
      if (this.mgCD <= 0) {
        this.mgT += dt;
        const aim = Math.atan2(pp.y - this.pos.z, pp.x - this.pos.x);
        this.tracer.position.set(
          this.pos.x + Math.cos(aim) * CFG.AIM_RANGE / 2, 0.16,
          this.pos.z + Math.sin(aim) * CFG.AIM_RANGE / 2);
        this.tracer.rotation.y = -aim + Math.PI / 2;
        this.tracer.scale.set(0.4, 1, CFG.AIM_RANGE);
        this.tracer.material.opacity = 0.7;
        if (this.mgT > 0.9) {
          this.mgT = 0;
          this.mgCD = CFG.HELI_MG_CD;
          this.tracer.material.opacity = 0;
          return 'mg';
        }
      }
    } else {
      this.tracer.material.opacity = 0;
      this.mgT = 0;
    }
    return null;
  }

  destroy() {
    this.scene.remove(this.mesh, this.tracer, this.spot);
  }
}

// ---- 警车管理 ----
export class PoliceManager {
  constructor(scene, world, city, audio) {
    this.scene = scene; this.world = world; this.city = city; this.audio = audio;
    this.list = [];
    this.spawnT = 0;
    this.wrecks = [];
    this.heli = new Heli(scene);
    this.onShot = null;   // (police) => void
    this.onWreck = null;
    this.onHeliMG = null;
  }

  get stars() { return this._stars || 0; }

  targetCount() { return Math.min(6, 2 + this.stars); }

  spawn(g, ahead) {
    const pp = g.player.pos;
    let pos;
    if (ahead) {
      pos = this.city.roadAhead(pp.x, pp.y, 55, 110) || this.city.roadAhead(pp.x, pp.y, 30, 200);
    } else {
      pos = this.city.roadBehind(pp.x, pp.y, 35, 95) || this.city.roadBehind(pp.x, pp.y, 25, 180);
    }
    if (!pos) return;
    // 出生朝向：面对玩家
    const dir = ahead
      ? Math.atan2(pp.y - pos.z, pp.x - pos.x)
      : Math.atan2(pp.y - pos.z, pp.x - pos.x);
    const p = new Police(this.scene, this.world, this.city, pos, dir, this.audio);
    p.spawnAhead = ahead;
    this.list.push(p);
  }

  update(dt, g) {
    this._stars = g.stars;
    // 数量控制
    this.spawnT -= dt;
    const alive = this.list.length;
    if (alive < this.targetCount() && this.spawnT <= 0) {
      this.spawn(g, Math.random() < 0.5);
      this.spawnT = 2.5;
    }

    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      if (p.state === State.WRECK) {
        // 残骸：被炸飞 → 翻滚滑行 → 落地冻结；原地撞毁 → 直接冻结
        if (p.updateWreck(dt)) {
          const rec = p.freezeWreck();
          this.addWreck(rec);
          p.disposeAim();
          this.list.splice(i, 1);
        }
        continue;
      }
      const res = p.update(dt, g);
      if (res === 'shot' && this.onShot) this.onShot(p);
    }

    // 直升机
    const wantHeli = g.heat >= 3.99;   // 4 星
    this.heli.active = wantHeli;
    const hres = this.heli.update(dt, g);
    if (hres === 'mg' && this.onHeliMG) this.onHeliMG(this.heli);
  }

  clearAim() { for (const p of this.list) p.hideAim(); }

  // 残骸仓库：原地留下的撞毁警车（可被撞，上限 16 具）
  addWreck(rec) {
    this.wrecks.push(rec);
    while (this.wrecks.length > 16) {
      const old = this.wrecks.shift();
      this.scene.remove(old.mesh);
      old.mesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      this.world.destroyBody(old.body);
    }
  }

  clearWrecks() {
    for (const w of this.wrecks) {
      this.scene.remove(w.mesh);
      w.mesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      this.world.destroyBody(w.body);
    }
    this.wrecks.length = 0;
  }

  destroy() {
    for (const p of this.list) p.destroy();
    this.list = [];
    this.clearWrecks();
    this.heli.destroy();
  }
}

export { State as PoliceState };
