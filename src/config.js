// 全局配置与调参
export const CFG = {
  // 世界 / 区块
  CHUNK: 170,            // 区块边长
  ROAD_HW: 7,            // 道路半宽
  WINDOW_BACK: 2,        // 玩家身后保留区块数
  WINDOW_FWD: 3,         // 玩家前方预生成区块数

  // 渲染
  PX_TARGET: 280,        // 内部渲染目标高度（像素风颗粒）
  FOG_NEAR: 55,
  FOG_FAR: 150,
  FOG_COLOR: 0x0a0e1e,

  // 玩家车
  CAR_LEN: 4.4,
  CAR_WID: 2.1,
  MAX_SPEED: 42,         // u/s (~151 km/h)
  REVERSE_SPEED: 14,
  ACCEL: 34,
  BRAKE: 62,
  STEER: 2.7,            // rad/s 峰值
  DRIFT_STEER_MUL: 1.55,
  STALL_TIME: 0.35,      // 撞轻物后"卡一下"
  DRIFT_GRIP: 0.965,     // 漂移时横向速度保留/frame
  GRIP: 0.80,            // 正常横向速度保留/frame
  DRIFT_MIN_V: 6,        // 漂移判定横向速度
  DRIFT_MIN_F: 14,       // 漂移判定前进速度

  // 路灯 / 信号灯撞击分档
  LAMP_TILT_V: 12,       // 撞歪阈值 u/s（低速只是卡一下）
  LAMP_BREAK_V: 20,      // 撞断阈值 u/s（高速撞断+动量重算）
  CAR_MASS: 1500,        // 玩家车等效质量
  LAMP_MASS: 200,        // 灯杆等效质量

  // 生命 / 热度
  HP_MAX: 100,
  HP_REGEN: 3,
  HP_REGEN_IVAL: 5,      // 每 5s 回 3
  HEAT_GRACE: 30,        // 30s 后 1 星
  HEAT_PER_STAR: 25,     // 之后每 25s +1 星
  HEAT_MAX: 5,

  // 警车
  POLICE_MAXV: 36,
  POLICE_RAM_DMG: 6,     // (rel-18)*6
  POLICE_HP: 100,
  POLICE_RAM_MIN: 18,
  AIM_RANGE: 44,
  AIM_TIME: 1.55,        // 瞄准读条
  AIM_TIME_HELILIT: 0.95,
  AIM_WINDOW: 2.5,       // 脱开后开枪窗口
  AIM_CD: 4.0,
  AIM_CD_FIRE: 5.0,
  AIM_TRACK: 1.25,       // 盘旋灯下瞄准线跟随角速度
  AIM_WIDTH: 1.7,
  SHOT_DMG: 12,
  RESPAWN: 10,           // 撞毁重生秒数

  // 直升机
  HELI_LIT_TIME: 4.0,    // 4 星后出现
  HELI_MG_TIME: 5.0,     // 5 星机枪
  HELI_MG_CD: 1.4,
  HELI_MG_DMG: 15,
  HELI_MG_WIDTH: 1.5,

  // 爆炸
  BOOM_RADIUS: 14,
  BOOM_DMG: 30,
  BARREL_RESPAWN: 12,

  // 计分
  SCORE_TIME: 10,        // 每秒生存分
  DRIFT_SCORE: 12,       // 每秒漂移分
  NEARMISS_SCORE: 50,
  WRECK_SCORE: 200,
  BOOM_SCORE: 300,
  COMBO_WINDOW: 3.0,

  // 摄像机（世界固定轴向）
  CAM_H: 72,
  CAM_D: 36,
  CAM_LERP: 6.5,
  CAM_LOOKAHEAD: 0.28,
};
