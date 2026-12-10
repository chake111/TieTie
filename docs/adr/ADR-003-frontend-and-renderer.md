# ADR-003：前端技术栈与画布渲染层选型（OQ-3，含性能 Spike 实测）

- **状态**：阶段 1 已确认
- **关联规格**：[SPEC.md](../SPEC.md) §2.3、§2.4、§2.5、§4.2、§4.4、AC-8、AC-10、§7.1（OQ-3）
- **决策时间**：2026-12-10

---

## 1. 背景与约束

TieTie 是面向桌面端现代浏览器的轻量无限白板，核心渲染约束来自 [SPEC.md](../SPEC.md)：
1. **容量与性能基线**：标准 500 对象基准集（10 分区 + 220 约 80 字便签 + 100 矩形/圆形 + 100 贝塞尔连线 + 40 条 150–300 点画笔 + 30 批注）+ 20 并发运动光标下，平移/缩放/单拖/框选 20 元素整体移动须满足 **单帧耗时 p95 ≤ 33.3 ms**（稳态 p50 ≤ 16.7 ms），满载首屏冷启动 **p95 ≤ 2 s**。
2. **重文本与中文 IME 交互**：便签支持本地渲染态自动长高（不回写共享文档）、图形支持 200 字符非编辑态裁剪溢出指示 + 双击全文编辑、批注支持 `@xxx` 纯文本高亮与每成员本地折叠态、中文 IME 组合期间远端更新不打断输入且延后至 `compositionend` 校验截断。
3. **严格 CSP 兼容**：生产响应头不含 `script-src 'unsafe-inline'`，且须固化 `style-src` 策略。

---

## 2. OQ-3 渲染层性能 Spike 实测数据

### 2.1 实验配置（已在本机目标浏览器环境实测）
- **测试环境**：Windows 宿主机，Chrome（Headless `1440×900` 视口，Playwright 驱动 + Chromium CDP）。
- **测试数据集**：对齐 [SPEC.md](../SPEC.md) §4.2 标准 500 对象混合基准集（10 zones + 220 stickies 含多行自动长高 + 100 shapes 50/50 + 100 arrows 含标签 + 40 strokes 各 150–300 点共 ~9,000 点 + 30 comments）+ 20 个运动光标（15 Hz 刷新目标 + 60 fps 线性插值）。
- **对比实现**：
  - **增量 DOM + 双层 SVG**：视口平移/缩放只更新 `.world-layer` CSS `translate3d + scale`；元素应用 `contain: layout style` 与 `translate3d`；便签自动长高使用 CSS `min-height`；仅重算被拖节点关联的少量连线；共享 4 色 SVG `<marker>` 池；光标走 rAF 直接修改 DOM transform。
  - **Canvas 2D（单层）**：单 Canvas 全量绘制（已内置 CJK 折行缓存与 `Path2D` 笔迹预构建）。
  - **Canvas 2D（双层分离）**：静态内容 Canvas + 独立光标 Canvas（仅平移/缩放/拖拽时重绘内容层，静止时仅重绘光标层）。
- **采样口径**：冷挂载 10 次；4 个交互场景各预热 20 帧后采样 `≥ 300` 帧 `requestAnimationFrame` 单调帧间隔（`frameMs`）及单帧 JS 耗时（`jsWorkMs`）；同时分别在**未限速（1× CPU）**与**CDP 4× CPU 节流**下实测。

### 2.2 实测结果对比

#### （1）CDP 4× CPU 节流（模拟中低配桌面机与高负载场景）

| 测试项（500 对象 + 20 光标，300 帧） | 增量 DOM + SVG | Canvas 2D（单层） | Canvas 2D（双层） | SPEC §4.2 门槛 |
| :--- | :--- | :--- | :--- | :--- |
| **冷启动挂载（n=10）** | p50 `129.8 ms` / p95 `375.2 ms` | p50 `48.0 ms` / p95 `302.2 ms` | p50 `48.4 ms` / p95 `258.1 ms` | p95 ≤ `2000 ms` |
| **视口平移 Pan（frameMs / jsWorkMs）** | p50 `5.6` / **p95 `5.9 ms`**（JS p95 `0.3 ms`） | p50 `22.2` / p95 `27.8 ms`（JS p95 `14.8 ms`） | p50 `16.7` / p95 `22.4 ms`（JS p95 `13.4 ms`） | p95 ≤ `33.3 ms` |
| **视口缩放 Zoom 25%–200%** | p50 `5.6` / **p95 `6.0 ms`**（JS p95 `0.3 ms`） | p50 `38.9` / **p95 `100.0 ms`（未达标）** | p50 `38.9` / **p95 `100.1 ms`（未达标）** | p95 ≤ `33.3 ms` |
| **单便签拖拽（含 4 关联连线）** | p50 `5.6` / **p95 `11.1 ms`**（JS p95 `0.6 ms`） | p50 `16.7` / p95 `22.2 ms`（JS p95 `14.0 ms`） | p50 `16.7` / p95 `22.2 ms`（JS p95 `12.9 ms`） | p95 ≤ `33.3 ms` |
| **框选 20 混合元素整体拖动** | p50 `11.1` / **p95 `11.5 ms`**（JS p95 `1.4 ms`） | p50 `16.7` / p95 `22.2 ms`（JS p95 `11.9 ms`） | p50 `16.7` / p95 `22.2 ms`（JS p95 `11.8 ms`） | p95 ≤ `33.3 ms` |

#### （2）未限速（1× CPU）与中文 IME 组合输入实测
- **1× CPU（n=320 帧）**：增量 DOM+SVG 在 Pan / Zoom / Drag1 / Drag20 的主线程 rAF 帧间隔 p95 为 `5.6–5.7 ms`（冷挂载 p50 `76.6 ms` / p95 `440.1 ms`）；Canvas 2D 单层与双层在 Zoom 场景下帧间隔 p95 为 `16.7 ms`（max `22.2–27.8 ms`）。
- **中文 IME 实测（DOM `contenteditable` + CDP `Input.imeSetComposition`）**：输入拼音 `"nihao"` 进入 `compositionstart` 后，远端前缀 `"[远端]"` 到达并冻结 DOM 回写至 `compositionend` 后合并，最终按序触发 `["compositionstart", "compositionend:你好"]`，节点内容无损收敛为 `"[远端]基础内容你好"`，未中断候选会话，且容器高度随文本自然撑开。

#### （3）双端同步全链路 Spike 实测（含服务端每批临时 `Y.Doc` 校验）
- **配置**：本机 Node 22 + `ws` 服务端（开启每批从快照+增量构造临时 `Y.Doc({ gc: true })` 检查 `pendingStructs`/`pendingDs` 并重编码测体积）+ 双 Playwright Chrome 上下文（均加载标准 500 对象基准集，`251.5 KB` 初始快照），同机统一单调时钟连续采集 **120 次**混合提交（40 次文本修改 + 40 次便签移动带动 4 条 SVG 连线 + 20 次换色 + 20 次新建/删除），终点计至 B 端完成增量 DOM/SVG 更新并落帧（`rAF`）：
  - **1× CPU（n=120）**：端到端 **p50 `14.06 ms` / p95 `17.28 ms` / max `32.43 ms`**（服务端临时文档校验 p50 `8.55 ms` / p95 `11.50 ms`；B 端增量 DOM+SVG p95 `0.40 ms`，含 rAF p95 `5.70 ms`），低于 `200 ms` 门槛。
  - **B 端 4× CPU 节流（n=120，服务端 JIT 已预热）**：端到端 **p50 `10.93 ms` / p95 `16.58 ms` / max `21.08 ms`**（服务端校验 p50 `8.48 ms` / p95 `10.74 ms`；B 端增量 DOM+SVG p95 `1.20 ms`，含 rAF p95 `5.70 ms`），低于 `200 ms` 门槛。

### 2.3 Spike 局限说明
1. 本机 180 Hz 显示器 / Headless Chrome 下 rAF 帧间隔可达 `5.6 ms`，且 DOM 缩放后的文字重光栅化发生在浏览器的合成与光栅化线程，**主线程 rAF 采样不能完整反映 GPU 合成与光栅化线程开销**，因此不宜将 `5.6 ms` 简单外推为“性能倍增余量”。
2. 本 Spike 尚未包含 React 协调开销与实时 Yjs 二进制反序列化开销。正式实现必须执行 §3.1 渲染护栏，并在阶段 4 M3 的真实桌面浏览器 + 多 IP 20 并发压测中做端到端复验。

---

## 3. 决策结论

1. **画布渲染层**：选用 **增量 DOM + 双层 SVG 混合渲染**（弃用 Canvas 2D / Konva / Pixi）。
   - **选型依据**：在 `≤ 500` 对象边界与 4× CPU 节流条件下，Canvas 2D 在 Zoom 场景因每帧全量 CJK 文本与图形重绘出现 `p95 = 100 ms`（超出 `33.3 ms` 门槛），而增量 DOM+SVG 在主线程 JS 开销（`0.3–1.4 ms`）显著更低且双端同步全链路实测 `p95 = 16.6–17.3 ms`（远低于 `200 ms` 门槛）；同时 DOM 原生支持中文 IME 内联编辑、CSS `min-height` 本地自动长高、复杂圆角阴影排版以及离线过期只读视图下的原生文本划词复制。
2. **前端框架与工程栈**：选用 **React 19 + TypeScript 5.9（严格模式）+ Vite 8 + Tailwind CSS v4 + Zustand（本地视口/交互 UI 态）**（全部 MIT / Apache-2.0 许可）。
   - Tailwind v4 编译期生成静态外部 CSS 文件，复用原型视觉风格且兼容严格 CSP（无运行时 `<style>` 注入）。

### 3.1 必须强制执行的 DOM+SVG 性能护栏（写入 `AGENTS.md`）
为防止正式版 React 代码退化回 `原型.html` 的全量重绘瓶颈，阶段 4 必须遵守以下硬约束：
1. **单元素细粒度订阅**：每个便签/图形/分区/批注为独立 `React.memo` 组件，只订阅自身 `id` 的规范化快照；拖动 1 个元素时其余 499 个对象不触发 React 重渲染。
2. **高频交互绕过 React 渲染树且手势结束单次提交 CRDT**：
   - 视口平移/缩放直接写 `.world-layer` DOM ref 的 `transform` 与画布点阵 `backgroundPosition/Size`（`requestAnimationFrame` 合帧），仅在拖拽结束或节流节点更新缩放百分比显示；
   - 拖拽/缩放预览期间直接改目标 DOM ref 的 `transform` 与**仅关联受影响节点的几条 SVG 连线 `<path>`**，**仅在 `pointerup` 时提交单次 `ORIGIN_CANVAS` Yjs 事务**（保证严格单步 Undo 且不产生中间过程坐标历史；如需远端平滑拖拽预览，经由 10–15 Hz Awareness 瞬态通道透传，不写 CRDT）；
   - 20 个远端光标完全由独立 rAF 循环驱动 DOM ref `translate3d`，不存入 React state。
3. **禁止写回自动长高与强同步回流**：便签视觉自动长高只用 CSS `min-height: <el.h>px; height: auto`，使用单个共享 `ResizeObserver` 异步记录本地渲染高度缓存以更新关联连线吸附点，严禁把计算高度写回 Yjs 文档。
4. **共享 SVG `<marker>` 池与层级隔离**：按白名单 4 种连线色预建 4 个 `<marker>` 复用；采用两层 SVG（底层连线路径 `z-20`，上层箭头端头与画笔 `z-40`）严格对齐 7 层确定性 Z-Order。
5. **CSSOM 兼容严格 CSP**：配色、字号、边框、层级全部通过白名单静态 CSS class（`apps/web/src/styles/tokens.css`）切换；动态几何坐标与尺寸统一通过 React/DOM CSSOM `el.style.transform` / `width` / `minHeight` 设置，严禁拼接 `innerHTML` 或 `setAttribute('style', ...)`。

---

## 4. 风险与权衡

- **权衡**：放弃 Canvas 2D 意味着若未来产品路线突破 MVP 约束（如放开至 5,000+ 对象或引入像素滤镜/压感画笔），DOM 节点数会成为瓶颈。当前规格将单房软上限锁定为 500 对象，该边界内 DOM+SVG 综合性能与文本交互成本最优。
- **风险与缓解**：
  - *缩放比例 25%–250% 下文字位图缓存发虚*：**不对 `.world-layer` 及普通卡片常驻 `will-change: transform`**（常驻提升合成层会导致缩放后浏览器复用旧位图使文字发虚）；仅在平移/缩放手势进行期间临时开启 `.world-layer` 的 `will-change: transform`，手势静止 150 ms 后移除以触发浏览器按目标缩放比清晰重光栅化；仅对轻量且频繁位移的 `.remote-cursor` 保留 `will-change: transform`。
  - *`contenteditable` 跨浏览器选区/粘贴/IME 差异*：便签、图形、批注统一封装为 `<PlainCollaborativeTextEditor>`，使用 `Y.RelativePosition` 在 `compositionstart` 锚定选区两端、组合期冻结 DOM 回写、兼容 Safari `compositionend` 与后置 `input` 时序，强制拦截 `paste` 仅插入纯文本并阻断富文本 `beforeinput` 命令；在 M1/M3 覆盖 Chromium CDP 自动化与 4 浏览器人工 IME 回归矩阵。

---

## 5. 验证口径

- 阶段 1 已在本机 Chrome 桌面环境完成单端 1×/4× CPU 渲染 Spike、CDP IME 组合态实测，以及标准 500 对象双端同步全链路测量（含服务端每批临时 `Y.Doc` 校验，`n=120`，1× 与 B 端 4× CPU 端到端 `p95` 分别为 `17.28 ms` 与 `16.58 ms`，满足 `≤ 200 ms` 门槛），据此正式确认选型；完整 React + Yjs + 多 IP 20 真实并发场景将在阶段 4 M3 按 AC-10 复验。
