# 🌨️ Snowdrift Chase · 雪夜漂移追逐

纯像素画风的俯视角网页赛车追逐游戏。雪夜赛博朋克城市，驾驶黄色跑车在正交街道上漂移甩开警车，坚持活得更久。

**▶ 立即游玩：https://cloneling.github.io/snowdrift-chase/**

![gameplay](shot-live2.png)

## 玩法

- **自动给油**，你只管方向盘
- 警车会从前方拦截、后方追兵，还会**美式别车与横截停车**
- 被警车贴住时出现红色**瞄准线**，读条结束前逃出射线即可躲过枪击
- 撞击/枪击会掉血（每 5 秒缓慢回血），路边**汽油桶**被玩家或警车高速撞上都会爆炸（撞上油桶的警车会被当场炸飞）
- 警车被炸毁会**原地留下烧焦残骸**（持续冒黑烟、可被撞），若是被爆炸波及还会**炸飞翻滚**；残骸不会继续射击
- 警车顶灯改为**红蓝交替双闪**，并在雪地/路面上投出红蓝光晕
- 存活时间越久**通缉星级**越高（1→5 星），4 星出动直升机聚光灯锁定，5 星加机枪扫射
- 技巧得分：漂移、擦肩而过、炸毁警车连击

### 操作

| 键位 | 动作 |
|---|---|
| ← → / A D | 转向 |
| ↓ / S | 刹车 · 倒车 |
| 空格 | 漂移 |
| R | 重新开始 |
| ESC / P | 暂停 · 关闭面板 |
| 手机 | 屏幕按键 + 可选陀螺仪转向（竖屏适配） |

### 开始菜单

- **⚙ 设置**：陀螺仪转向（移动端）· 音效 · 屏幕震动 · 清除最佳纪录，设置保存在本机浏览器
- **ℹ 信息**：游戏介绍 · 操作总览 · GitHub 仓库链接（可一键复制/打开）
- 补充说明一律用 **ℹ tooltip** 与轻量 **toast** 呈现，不在主界面堆砌文字

## 技术

- **Three.js**（本地 vendor，零 CDN 依赖）— 2.5D 俯视场景、自定义 Shader 积雪地面与湿路反光
- **planck.js**（Box2D 移植）— 真实车辆碰撞、漂移抓地模型、警车物理
- **WebAudio** 程序合成音效 — 引擎、警笛、爆炸、胎噪
- **无构建** — 纯 ES Modules 静态页面，任何静态托管即可运行
- 区块链式地图生成：四向正交主干道（L/Z 形 90° 拐弯）、楼群/路灯/油桶贴边布置、动态加载与回收
- 物理容错：车体嵌进建筑导致求解器出现 NaN 时自动复位到上一个有效点（避免警车/玩家卡死或消失）

## 本地运行

```bash
# 任意静态服务器，例如：
python -m http.server 8931
# 打开 http://127.0.0.1:8931/
```

> 注意：ES Modules 需要 http 协议，直接双击 index.html（file://）无法加载。

## 部署

纯静态文件，GitHub Pages / Cloudflare Pages / Netlify 均可：

- **GitHub Pages**：仓库 Settings → Pages → Source 选 `main` 根目录（本仓库已配置）
- **Cloudflare Pages**：连接仓库，Build command 留空，Output directory 填 `/`

## 目录结构

```
index.html        入口（importmap + HUD）
style.css         像素 HUD / 霓虹面板
src/              游戏模块（main/city/police/vehicles/effects/shaders/…）
vendor/           three.module.min.js · planck.js（本地化，无外链）
assets/fonts/     Press Start 2P 像素字体
```

## License

MIT
