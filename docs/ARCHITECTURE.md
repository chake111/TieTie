# 贴贴板（TieTie）系统架构与技术规格说明书（ARCHITECTURE）

- **文档状态**：阶段 1 已确认
- **对应产品规格**：[SPEC.md](./SPEC.md)（阶段 0 已确认，含阶段 1 同步微调）
- **关联决策记录**：[ADR-001](./adr/ADR-001-crdt-and-sync-server.md) · [ADR-002](./adr/ADR-002-storage-and-room-lifecycle.md) · [ADR-003](./adr/ADR-003-frontend-and-renderer.md) · [ADR-004](./adr/ADR-004-proxy-ratelimit-and-security.md)
- **设计常量清单**：[DESIGN_TOKENS.md](./DESIGN_TOKENS.md)

---

## 1. 系统总体架构与技术栈

### 1.1 运行拓扑与信任边界

```mermaid
flowchart LR
    subgraph Public["不可信公网 / 浏览器终端"]
        B1["桌面浏览器 SPA<br/>React 19 + DOM/SVG + Yjs"]
        B2["并发协作者浏览器 / 压测客户端"]
    end

    subgraph Compose["Docker Compose 单机宿主"]
        subgraph Edge["公网入口（仅暴露 80/443）"]
            Proxy["Caddy v2 反代<br/>TLS/WSS · 覆写 X-Real-IP<br/>CSP/Referrer 头 · 默认+访问日志 URI 脱敏"]
        end

        subgraph Internal["内部网络 tietie-internal（禁止宿主机直连）"]
            App["Node.js 22 单进程服务 (mem_limit: 2g, stop_grace_period: 15s)<br/>Fastify REST · ws 分片同步/ACK/背压<br/>Origin/限流门禁 · RoomManager(LRU≤200 且 ≤16MiB) · TtlSweeper"]
            Vol[("SQLite WAL 数据卷<br/>tietie.db (rooms + room_updates)<br/>全站≤5000房 / ≤2048MB(含64MB WAL预留)")]
        end
    end

    B1 <-->|"HTTPS / WSS"| Proxy
    B2 <-->|"HTTPS / WSS"| Proxy
    Proxy <-->|"HTTP / WS + X-Real-IP"| App
    App <-->|"better-sqlite3 同步事务<br/>max-wait≤1.5s / SIGTERM≤5s"| Vol
```

### 1.2 核心技术栈与拟引入依赖清单（已审批）

全部核心依赖均核实为 MIT 或 Apache-2.0 宽松开源许可证，无 GPL/AGPL 依赖，不绑定特定云厂商托管服务：

| 层级 | 选型 | 许可证 | 用途说明 | 对应 ADR |
| :--- | :--- | :--- | :--- | :--- |
| **工程与语言** | TypeScript 5.9.x + `pnpm` Workspaces + Node.js 22 LTS | Apache-2.0 / MIT | 前后端共享 Schema、读时规范化与协议编解码（锁定 TS 5.x 兼容 `typescript-eslint@8`） | — |
| **CRDT 与同步协议** | `yjs` (13.x)、`y-protocols`、`lib0` | MIT | 字符级合并、个人 `UndoManager`、Awareness、二进制编码 | [ADR-001](./adr/ADR-001-crdt-and-sync-server.md) |
| **服务端框架与 WS** | `fastify` (5.x)、`@fastify/static` (11.x)、`ws` (8.x)、`pino` (10.x) | MIT | REST API、生产静态资源托管与 SPA 回退、二进制 WS 帧、64 KB `maxPayload` 硬限制、脱敏结构化日志 | [ADR-001](./adr/ADR-001-crdt-and-sync-server.md) |
| **持久化** | `better-sqlite3` (13.x) + SQLite WAL | MIT | 单机无外部数据库进程、同步事务、RPO ≤ 3 s 与 `SIGTERM ≤ 5 s` | [ADR-002](./adr/ADR-002-storage-and-room-lifecycle.md) |
| **前端与渲染** | React 19 + Vite 8 + Tailwind CSS v4 + Zustand | MIT | 增量 DOM + 双层 SVG 混合画布、严格 CSP 无内联样式属性 | [ADR-003](./adr/ADR-003-frontend-and-renderer.md) |
| **反向代理** | Caddy v2 (`caddy:2-alpine`) | Apache-2.0 | 自动 HTTPS/WSS、`{remote_host}` 覆写 IP、RE2 脱敏日志与 7 天轮转 | [ADR-004](./adr/ADR-004-proxy-ratelimit-and-security.md) |
| **测试与门禁** | Vitest + Testing Library + Playwright + ESLint（含 `eslint-plugin-security`）+ Prettier + `gitleaks` / `pnpm audit` | MIT / Apache-2.0 | 单测、集成测试、双浏览器上下文与多 IP 性能/安全自动化验收、CI 密钥/SCA/轻量 SAST 与护栏 diff 检查 | 阶段 2 |


#### M1-01 已确认的直接依赖

外部包来自 [npm 官方注册表](https://registry.npmjs.org/)。`@playwright/test` 使用 Apache-2.0 许可证，其余外部包使用 MIT 许可证。

| 工作区 | 类型 | 依赖与版本 |
| :--- | :--- | :--- |
| 根目录 | 开发 | `@playwright/test@1.65.2`、`eslint-plugin-react-hooks@7.1.1`、`jsdom@29.1.1` |
| `packages/shared`、`apps/server`、`apps/web` | 运行 | `yjs@13.6.33`、`y-protocols@1.0.7`、`lib0@0.2.120` |
| `apps/server` | 运行 | `ws@8.23.2` |
| `apps/server` | 开发 | `@types/ws@8.18.2` |
| `apps/web` | 运行 | `zustand@5.1.0`、`@tietie/shared@workspace:*`（仓库内依赖） |
| `apps/web` | 开发 | `@vitejs/plugin-react@6.3.1`、`tailwindcss@4.3.5`、`@tailwindcss/vite@4.3.5`、`@testing-library/react@16.3.3`、`@testing-library/dom@10.4.2`、`@testing-library/jest-dom@8.0.0` |

根工作区的 Vitest 加载 `jsdom`，其版本兼容项目声明的 Node.js 22.13 下限。`@testing-library/dom` 是 React Testing Library 的同伴依赖。

---

## 2. 仓库目录结构与模块职责

单元测试按模块就近放置于源码同目录（`*.test.ts` / `*.test.tsx`）；端到端及容器级集成测试集中于 `tests/e2e/`。

```text
TieTie/
├── package.json                  # pnpm workspace 根配置与统一脚本（lint/typecheck/test/build）
├── pnpm-workspace.yaml
├── tsconfig.base.json            # 严格 TS 编译配置（strict, noUncheckedIndexedAccess）
├── .env.example                  # 阶段 2 生成：完整环境变量模板与安全默认值
├── AGENTS.md                     # 阶段 2 生成：AI 硬约束、验证命令与敏感区域红线
├── docs/
│   ├── AI_DEV_SOP.md
│   ├── SPEC.md
│   ├── ARCHITECTURE.md           # 本文档
│   ├── DESIGN_TOKENS.md
│   ├── TASKS.md                  # 阶段 3 生成：M1/M2/M3 任务卡
│   └── adr/
│       ├── ADR-001-crdt-and-sync-server.md
│       ├── ADR-002-storage-and-room-lifecycle.md
│       ├── ADR-003-frontend-and-renderer.md
│       └── ADR-004-proxy-ratelimit-and-security.md
├── packages/
│   └── shared/                   # 无运行环境依赖，前后端共同引用（含同级 *.test.ts）
│       └── src/
│           ├── tokens.ts         # 白名单枚举、默认/最小/最大尺寸、限额常量
│           ├── protocol.ts       # 二进制帧信封（0x01–0x06）、分片编解码、错误码、WS Close Code
│           ├── normalize.ts      # 读时规范化全量纯函数（枚举/几何/点集/标题/昵称/端点）
│           ├── crdt-schema.ts    # Yjs 根容器键名、扁平表情键编解码、对象计数与连线去重规则
│           └── unicode.ts        # 码点计数截断、控制/双向覆写字符剥离
├── apps/
│   ├── server/                   # Node.js 22 服务端（同时托管生产构建的前端静态产物）
│   │   └── src/
│   │       ├── index.ts          # 入口与 SIGTERM/SIGINT 优雅停机编排
│   │       ├── config.ts         # 环境变量解析、校验与安全默认值
│   │       ├── clock.ts          # 可注入时钟抽象（支持 TTL 自动化测试）
│   │       ├── logger.ts         # Pino JSON 日志、disableRequestLogging 与 roomId 加盐短哈希脱敏
│   │       ├── storage/
│   │       │   ├── sqlite-store.ts   # SQLite WAL 初始化、双表 CRUD、容量查询、checkpoint
│   │       │   └── migrations.ts     # 首启 auto_vacuum 设置与 Schema 版本迁移
│   │       ├── rooms/
│   │       │   ├── room-manager.ts   # 活跃房 LRU(≤200 且 ≤16MiB)、全站/单房影子校验、双计时器落盘
│   │       │   ├── dangling-gc.ts    # 加载与全员离场时的悬挂连线与孤儿表情清理
│   │       │   └── ttl-sweeper.ts    # 定时闲置/空房短 TTL 巡检（豁免并续期存活 WS 房间）
│   │       ├── security/
│   │       │   ├── ip-key.ts         # 可信反代校验、X-Real-IP 解析与 IPv6 /64 归一
│   │       │   ├── rate-limiter.ts   # 建房/查询/WS握手/单IP单房与全局并发/单连接令牌桶
│   │       │   └── headers.ts        # Origin 校验、CSP 与安全响应头辅助
│   │       ├── http/
│   │       │   └── routes.ts         # /api/rooms, /api/config, /healthz, /readyz, SPA 回退
│   │       └── ws/
│   │           ├── ws-gateway.ts     # 握手门禁、5s 心跳、单帧/分片/ACK、Awareness 归属校验、8MB 背压
│   │           └── chunk-reassembler.ts # 单连接限流分片重组器（≤4,259,840 B, ≤72片, 10s 超时）
│   └── web/                      # React 19 + Vite 8 + Tailwind v4 客户端
│       └── src/
│           ├── styles/
│           │   └── tokens.css        # 与 DESIGN_TOKENS.md 对齐的静态 CSS 类（兼容严格 CSP）
│           ├── pages/
│           │   ├── HomePage.tsx      # / 入口页：建房、加入、最近访问、演示站临时存储提示
│           │   ├── RoomPage.tsx      # /r/:roomId 协作白板页
│           │   └── NotFoundPage.tsx  # 房间不存在/已过期页（含移除本地最近列表按钮）
│           ├── sync/
│           │   ├── sync-client.ts    # FIFO 发送队列、双向分片、ACK 追踪、4413/超限重建同步、退避重连
│           │   ├── awareness.ts      # 10-15Hz 光标/可选拖拽预览节流上报、本地身份与远端选中同步
│           │   └── undo-controller.ts# canvasUM + 独立 sessionUM + 逻辑历史栈（纯公开 Yjs API）
│           ├── store/
│           │   ├── ui-store.ts       # Zustand 本地视图态（工具、选中集、视口、批注本地折叠）
│           │   └── identity-store.ts # localStorage 访客 clientId、昵称、最近访问列表
│           ├── canvas/
│           │   ├── CanvasStage.tsx   # .world-layer 与 7 层容器挂载、微点阵更新
│           │   ├── ViewportController.ts # 平移、滚轮缩放、Auto-Fit、rAF 合帧与临时 will-change
│           │   ├── CursorOverlay.ts  # 绕过 React 的 60fps 线性插值远端光标 DOM 控制器
│           │   ├── layers/           # ZonesLayer, ArrowsBottomSvg, ElementsLayer, TopSvg, Labels, Comments
│           │   └── PlainCollaborativeTextEditor.tsx # RelativePosition IME 锚定 + 纯文本粘贴 + Y.Text 绑定
│           └── components/           # TopBar, BottomToolbar, QuickActionBar, StatusBanner, Toast
├── deploy/
│   ├── Dockerfile                # 多阶段构建（node:22-bookworm-slim），非 root 运行
│   ├── docker-compose.yml        # caddy + app，tietie-internal 内网隔离，mem_limit: 2g, stop_grace_period: 15s
│   ├── Caddyfile                 # HTTPS/WSS、X-Real-IP 覆写、严格 CSP、默认+访问日志脱敏与 7 天轮转
│   └── backup-sqlite.sh          # 宿主机每日通过容器内 better-sqlite3 .backup() 在线备份脚本
└── tests/
    └── e2e/                      # Playwright 双端/多IP/CDP-IME/容器重启与压测套件
```

---

## 3. CRDT 数据模型、读时规范化与原型状态拆解

### 3.1 Yjs `Y.Doc` 共享文档 Schema（`schemaVersion = 1`）

文档采用**扁平化顶层共享容器**设计：所有实体以 `id` 为键存于顶层 `Y.Map`，每个对象属性存于嵌套 `Y.Map`，所有可协同编辑的文本字段一律使用 `Y.Text`（保证字符级无损并发合并）。表情回应采用**顶层单层扁平 `Y.Map<1>`**，既避免多层嵌套 `Y.Map` 在并发首投时发生 LWW 键覆盖丢票，又物理隔离于 `UndoManager` 作用域之外。

```typescript
// 顶层 Y.Doc 根容器定义（packages/shared/src/crdt-schema.ts）
interface TieTieYDocRoot {
  meta: Y.Map<unknown>;                       // 服务端建房预初始化：{ schemaVersion: 1, title: Y.Text }
  zones: Y.Map<Y.Map<unknown>>;               // key = zoneId
  elements: Y.Map<Y.Map<unknown>>;            // key = elementId (sticky | rect | circle)
  arrows: Y.Map<Y.Map<unknown>>;              // key = arrowId
  strokes: Y.Map<Y.Map<unknown>>;             // key = strokeId
  comments: Y.Map<Y.Map<unknown>>;            // key = commentId
  reactions: Y.Map<1>;                        // 顶层单层扁平 Map（排除于 UndoManager scope）：key = `${elementId}\u001f${emoji}\u001f${clientId}`
}
```

#### 服务端建房预初始化硬契约
- `POST /api/rooms` 创建房间时，**服务端**必须构造初始 `Y.Doc({ gc: true })`，在事务中写入 `meta.set('schemaVersion', 1)` 与 `meta.set('title', new Y.Text())`（并提前引用顶层 6 个对象容器），将其编码为初始 `rooms.snapshot` 落盘；
- 客户端加入任何合法房间时均直接复用服务端预建的 `meta.title`（`Y.Text`），禁止由客户端按需 `meta.set('title', new Y.Text())`，从而杜绝两个客户端同时进入空房修改标题发生 LWW 覆盖。

#### 各对象字段规范

| 容器 | 字段 | Yjs 存储类型 | 说明与并发语义 |
| :--- | :--- | :--- | :--- |
| **`meta`** | `schemaVersion` / `title` | `number` (`1`) / `Y.Text` | 由服务端建房时预初始化；标题支持字符级合并，读时去空白为空则展示「未命名白板」 |
| **`zones[id]`** | `id`, `color`, `x`, `y`, `w`, `h`, `zIndex`, `title` | `string`, `ZoneColor`, `number×5`, `Y.Text` | 独立属性键修改互不覆盖；`zIndex` 控制分区层内确定性顺序 |
| **`elements[id]`** | `id`, `type`, `x`, `y`, `w`, `h`, `color`, `fontSize`, `zIndex`, `authorId`, `authorName`, `text`, `avatarColor?`, `fontFamily?` | `string`, `'sticky'\|'rect'\|'circle'`, `number×5`, `string×4`, `Y.Text`, `string?`, `string?` | 新建与复制便签时保存作者头像色和字体标识。旧便签缺省字体时使用默认黑体。`h` 仅表示用户手动设定高度。圆形写入时保证 `w === h` |
| **`arrows[id]`** | `id`, `fromId`, `toId`, `color`, `style`, `label` | `string×5`, `Y.Text` | 仅连接 `elements` 中的有效节点；`fromId === toId` 或端点缺失按悬挂连线隐藏 |
| **`strokes[id]`** | `id`, `color`, `x`, `y`, `points` | `string×2`, `number×2`, `number[]`（不可变相对坐标数组 `[dx0, dy0, ...]`） | **相对原点 `(x, y)` 存储**：框选/拖动笔迹仅修改 `x`, `y` 两个标量，不重写整条点集数组 |
| **`comments[id]`** | `id`, `x`, `y`, `authorId`, `authorName`, `avatarColor`, `createdAt`, `text` | `string×4`, `number×3`, `Y.Text` | **不含 `collapsed` 字段**（每成员本地态）；新建未提交有效非空白内容前不写入共享 `Y.Doc` |
| **`reactions`** | 组合键 `${elementId}\u001f${emoji}\u001f${clientId}` → `1` | 单层 `Y.Map<1>` | 不同访客始终写入独立顶层键，并发首次点击同一表情合并为并集（已在 `yjs@13.6.33` 实测收敛为 2）；再次点击删除本人键实现幂等 `-1`；前端在 observer 中维护本地内存索引 `Map<elementId, Map<emoji, Set<clientId>>>` |

> **ID 生成规则**：所有实体 `id` 与客户端 `clientId` 使用 `crypto.randomUUID()`（或 16 字节 CSPRNG base64url）生成，不含 `\u001f` 分隔符；**房间 ID** 仅在服务端使用 Node `crypto.randomBytes(16).toString('base64url')`（128 bit 熵，22 位 URL-safe 字符）生成。

### 3.2 客户端读时规范化契约（防御二进制 CRDT 注入）

鉴于服务端不逐字段解包重写二进制 CRDT 更新，前端进入渲染层或交互计算的对象数据**必须且只能**通过 `packages/shared/src/normalize.ts` 的纯函数投影产出规范化只读视图对象（`NormalizedZone` / `NormalizedElement` / `NormalizedArrow` / `NormalizedStroke` / `NormalizedComment`）：

1. **枚举与扁平表情键校验**：
   - `color` / `fontSize` / `fontFamily` / `style` / `avatarColor` 查 `Set` 白名单，非法或非字符串值回退默认值（见 [DESIGN_TOKENS.md](./DESIGN_TOKENS.md) §2）；
   - `reactions` 条目按 `\u001f` 严格拆分为 3 段 `[elementId, emoji, clientId]`：仅接受段数为 `3`、值等于 `1`、`emoji` 位于白名单（`🔥 ❤️ 👍 💀 😂`）、`elementId` 存在于当前 `elements` 且 `clientId` 非空（≤ 64 字符）的记录，其余静默忽略；
   - `elements[id].type` 非 `sticky | rect | circle` 一律在投影层丢弃不渲染。
2. **数值与几何保护**：
   - `x`, `y`：非有限数（`!Number.isFinite(v)`）回退 `0`，随后夹逼至 `[-50000, 50000]`；
   - `w`, `h`：非有限数回退对象默认值，夹逼至 `[min, max]`；若 `type === 'circle'`，强制令 `w = h = clamp(min(w, h), 72, 600)`；
   - `zIndex`：非有限数回退 `0`。
3. **点集与连线端点保护**：
   - `strokes[id].points`：验证为数组且按偶数对过滤非有限数，截断前 `1000` 对（`≤ 2000` 个数字），对每个相对偏移夹逼在 `[-50000, 50000]`；少于 2 个有效点不渲染；
   - `arrows[id]`：校验 `fromId !== toId`，且 `fromId`、`toId` 均存在于规范化后的 `elements` 映射中（天然排除指向分区、画笔、批注或已删节点的非法/悬挂连线）；不满足者标记为悬挂隐藏，不渲染且不计入 500 对象软上限。
4. **文本、标题与昵称消毒**：
   - 所有文本经 React 纯文本节点渲染（严禁 `dangerouslySetInnerHTML` 与 `innerHTML`）；批注 `@xxx` 高亮在 JS 层拆分为纯文本片段数组 `[string | { mention: string }]` 再渲染 `<span className="mention">{seg.mention}</span>`；
   - `authorName` 与 Awareness `nickname` 经 `sanitizeNickname()` 剥离控制字符与双向覆写字符并按 Unicode 码点截断至 `≤ 24`；
   - 白板标题经 `normalizeTitle()` 剥离控制/双向覆写字符并按码点截断至 `≤ 100`（服务端写 `rooms.title` 摘要缓存时同步复用该函数）；
   - 便签/图形/批注正文在渲染层施加硬限幅保护（防止篡改客户端注入数万字拖垮单 DOM 排版，同时不影响合法软上限与并发合并结果）。

### 3.3 `原型.html` 状态拆解与演示逻辑剥离清单

| 原型模块 / 状态（[原型.html](../原型.html)） | 正式版归属 | 处理方式 |
| :--- | :--- | :--- |
| `state.zones / elements / arrows / strokes / comments` | **同步 CRDT 状态（`Y.Doc`）** | 迁移至 §3.1 Schema；移除咖啡馆 3 分区 11 便签 3 连线 3 批注预设数据；新房初始化为空白画布 |
| `el.reactions` + `el.userReacted`（易丢票的整数计数） | **同步 CRDT 扁平 Set（`yReactions`）** | 改为顶层单层 `Y.Map<1>`，键 `${elId}\u001f${emoji}\u001f${clientId}`；`userReacted` 由本地索引实时推导 |
| `comment.collapsed` | **本地 UI 内存态（`uiStore`）** | 按 `SPEC.md` 改为每成员独立视图态，不写入 `Y.Doc` |
| 便签 `el.h = need` 自动长高写回 | **纯本地渲染态（CSS `min-height`）** | 移除写回逻辑，改用 CSS `min-height` + 共享 `ResizeObserver` 维护连线吸附高度缓存 |
| `state.history / historyIndex`（全量 JSON 快照） | **个人隔离 `UndoController`** | 替换为 §5.1 `canvasUM` + 独立 `sessionUM` 逻辑栈机制 |
| `state.tool / penColor / selectedIds / spacePressed / viewport` | **本地 UI 内存态（`uiStore`）** | 扩展为 `selectedIds: Set<string>` 支持多选与框选，支持创建后自动复位至 `select` |
| `localStorage` 访客身份与最近白板 | **本地持久态（`identityStore`）** | `clientId`、昵称、白名单头像色与最近访问房间列表。按房间分键存放本机用途、进度和最多 48 个缩略色块。封面只取便签色和量化后的相对几何信息，移除访问记录时一并清除。存储不可用时降级为内存态。 |
| `peerCursors` + 顶部 5 人写死头像 | **Yjs Awareness 实时态** | 改为真实在线会话列表与 10–15 Hz 节流 + 60 fps 插值光标 |
| `isSplitMode` / `pane-1` / `btn-split-mode` / `virtualUsers`（小满、阿杰）/ `btn-toggle-bots` | **移除（Non-Goal）** | 正式代码中不保留任何分屏与虚拟协作者脚手架 |
| `cdn.tailwindcss.com` / Google Fonts / `innerHTML` 拼接 `z.title` 与 `c.author` | **移除并修复** | 本地静态构建 Tailwind v4 CSS + 本地字体栈 + 全量纯文本渲染 |

---

## 4. HTTP REST 与 WebSocket 同步协议契约

### 4.1 HTTP REST 接口清单

所有 API 响应统一 `Content-Type: application/json; charset=utf-8`，带 `Cache-Control: no-store` 与 [ADR-004](./adr/ADR-004-proxy-ratelimit-and-security.md) 定义的安全响应头。

| 方法与路径 | 用途 | 响应契约（成功） | 错误响应与约束 |
| :--- | :--- | :--- | :--- |
| `POST /api/rooms` | **唯一建房入口** | `201 Created`<br>`{ "roomId": "<22-char base64url>", "title": "未命名白板", "createdAt": 1730000000000 }` | `429 RATE_LIMITED`（含 `Retry-After`）<br>`503 STORAGE_CAPACITY_EXCEEDED`（超 `MAX_TOTAL_ROOMS` 或全站含 WAL 预留超 `MAX_STORAGE_MB`）<br>**预初始化**：同步生成带 `meta.schemaVersion=1` 与 `meta.title=Y.Text()` 的初始快照 |
| `GET /api/rooms/:roomId` | 查询房间存在性与元数据 | `200 OK`<br>`{ "roomId": "...", "title": "...", "createdAt": ..., "activeConnections": 3, "storageBytes": 12480, "isStorageFull": false }` | `404 ROOM_NOT_FOUND`（**格式不符正则 `^[A-Za-z0-9_-]{16,64}$` 亦直接短路返回 `404`**，不查库且匹配 AC-1 `nonexistent-id`；不存在或已过 TTL 同返回 `404`）<br>`429 RATE_LIMITED`<br>**硬约束**：绝不自动建房，绝不刷新 `last_active_at`；返回 `title` 已做规范化截断 |
| `GET /api/config` | 公开实例运行参数 | `200 OK`<br>`{ "ephemeralStorage": false, "roomIdleTtlDays": 30, "emptyRoomTtlHours": 24, "maxObjectsSoftCap": 500, "maxRoomStorageBytes": 4194304, "maxConnectionsPerRoom": 40, "schemaVersion": 1 }` | `roomIdleTtlDays` 反映实际生效配置（`0` 表示关闭自动清理），`ephemeralStorage` 启用演示站提示。禁止暴露内部路径或密钥 |
| `GET /healthz` | 存活探针 | `200 OK` `{ "status": "ok" }` | 进程存活即返回 `200` |
| `GET /readyz` | 就绪探针 | `200 OK` `{ "status": "ready", "activeRooms": 12 }` | 停机中（`shuttingDown=true`）或 SQLite 探活失败返回 `503` |
| `GET /` · `GET /r/:roomId` | 前端 SPA 路由 | `200 OK` 返回 `index.html`，`Cache-Control: no-store` | 直接访问标准邀请路径时，向 `Sec-Fetch-Dest: document` 的 GET 响应添加同源 `Link` 预加载提示，并行请求实例配置和房间信息。预加载沿用网页的 fetch 凭据模式。前端继续依据房间查询结果决定是否进入白板。响应头含房间路径，代理须沿用响应头脱敏规则。 |
| `GET /assets/*` | 构建产物 | 按 `Accept-Encoding` 返回 Brotli、gzip 或原文件，带 `Vary: Accept-Encoding` | Vite 将第三方依赖与应用入口分开打包，为 JS 和 CSS 生成体积更小的压缩副本。带构建哈希的 JS 和 CSS 缓存一年。更新界面时，浏览器可复用哈希未变的依赖。直接请求压缩副本返回 `404`。 |

### 4.2 WebSocket 握手门禁与 Close Code 契约（`WS /ws/:roomId`）

#### 握手检验顺序（严格按由轻到重排序，未通过不分配 `Y.Doc`）

1. **HTTP Upgrade 前安全门禁（不升级连接）**：
   - **Origin 校验**：`req.headers.origin` 必须精确匹配 `ALLOWED_ORIGINS` 白名单；缺失或不匹配直接返回 HTTP `403 Forbidden` 并关闭 TCP。
   - **源 IP 握手频控**：按归一 IP（IPv4 或 IPv6 `/64`）校验令牌桶（默认 30/min，突发 10）；超限直接返回 HTTP `429 Too Many Requests`。
2. **WS Upgrade 后业务门禁（在加载或创建任何 `Y.Doc` 前、且在同一同步事件循环 tick 内完成以下检验，确保浏览器前端可靠获取业务 Close Code 而非笼统的 `1006`）**：
   - 进程正在优雅停机 → 立即 `ws.close(1001, 'SERVER_SHUTDOWN')`；
   - `roomId` 格式不匹配 `^[A-Za-z0-9_-]{16,64}$`，或 SQLite 中房间不存在/已超过有效 TTL（且当前无内存活跃连接）→ 立即 `ws.close(4404, 'ROOM_NOT_FOUND')`（**严禁自动建房**，且不查库短路非法格式）；
   - 当前 `ipKey` 跨房全局并发连接数已达 `32`（`IP_GLOBAL_CONN_LIMIT`），或 `(roomId, ipKey)` 并发连接数已达 `8`（`IP_ROOM_CONN_LIMIT`）→ 立即 `ws.close(4429, reason)`；
   - 当前 `roomId` 总并发连接数已达 `40` → 立即 `ws.close(4409, 'ROOM_FULL')`；
   - 加载前按持久化快照与增量大小预留空间，在线写入前按预计增长和临时校验副本预留。加载或增长后须留足最大驻留房的一份校验副本空间；全进程串行分配校验副本。先淘汰闲置房；预算仍不足时返回 4503，客户端保留未确认改动。 新加载房间同时校验 200 房槽位。
3. **注册连接与 `SESSION_READY` 门禁**：
   - 全部通过后在同一同步 tick 内加载（或复用内存）房间 `Y.Doc`、刷新 `last_active_at`、注册连接，并立即下发首帧：
     `0x04 CTRL { type: "SESSION_READY", isStorageFull, storageBytes, maxRoomStorageBytes, schemaVersion: 1, serverBuildId }`，随后发起 `y-protocols/sync` SyncStep1 双向握手与当前 Awareness 状态广播。
   - 新版客户端在 WebSocket 地址上加 `?cursor=1`。支持精简光标帧的服务端在该连接的 `SESSION_READY` 中返回 `cursorFrames: true`。每次重连重新协商，任一端缺少支持时沿用 `0x02`。邀请地址保持原样。
   - **客户端状态机**：客户端在 `ws.onopen` 时进入 `HANDSHAKING`，收到 `SESSION_READY` 后校验 `schemaVersion`。版本兼容时进入 `CONNECTED` 并请求服务端快照。收到服务端的状态向量后，客户端从当前文档生成一次 SyncStep2，补齐服务端缺少的改动，随后按序发送新增编辑。版本不兼容时停止写入并提示刷新。

#### 全量 WS Close Code 与客户端行为契约

| WS Close Code | Reason 字符串 | 触发条件 | 客户端确定行为 |
| :---: | :--- | :--- | :--- |
| `1000` | `NORMAL_CLOSURE` | 客户端正常关闭/离开房间 | 不重连 |
| `1001` | `SERVER_SHUTDOWN` | 服务端收到 `SIGTERM` 优雅停机 | 保留内存态 `Y.Doc`，执行带抖动指数退避重连（`500ms -> 1s -> 2s -> 4s -> 8s` 上限 + `±25%` 抖动） |
| `1006` | （异常断网） | 网络中断、心跳超时、下行背压断连或进程 `SIGKILL` | 展示离线横幅 + 维持 `beforeunload` 拦截（若有未确认改动），带抖动指数退避重连 |
| `1008` | `RATE_LIMITED` / `PROTOCOL_ERROR` | CRDT Sync 通道超频、分片违规/超时、解码失败或 `pendingStructs` 缺失依赖 | 停止自动重连，弹出错误横幅并引导刷新恢复 |
| `1009` | `PAYLOAD_TOO_LARGE` | 收到未分片且超过 `65,536` bytes 的单个 WS 帧 | 停止紧循环重连，弹出「同步数据包异常超限」提示 |
| `4404` | `ROOM_NOT_FOUND` | 未知/非法格式房间 ID，或离线期间房间被 TTL 巡检清理 | **停止重连**；若此前已加载过本地白板则**保持本地只读视图供选中复制文本**并弹过期提示（刷新/关闭清空）；若首次进入则跳转「房间不存在或已过期」提示页 |
| `4409` | `ROOM_FULL` | 房间已达 40 连接硬上限 | 保留本地改动，提示房间已满，提供手动重试 |
| `4413` | `ROOM_STORAGE_FULL` / `STORAGE_CAPACITY_EXCEEDED` | 写入导致单房超 4 MB 或全站磁盘超 2048 MB 被服务端拒绝 | 停止原脏文档重传、提示本批未同步改动未能保存、解除对应 `beforeunload` 拦截、**销毁脏本地 `Y.Doc` 并用全新随机 `clientID` 重连拉取服务端权威全量快照**，进入满额只读保护态（仅允许删除释放空间） |
| `4429` | `IP_ROOM_CONN_LIMIT` / `IP_GLOBAL_CONN_LIMIT` | 单 IP 同房已达 8 连接上限，或单 IP 全站已达 32 连接上限 | 保留本地改动，提示关闭多余标签页，提供手动重试 |
| `4503` | `SERVER_BUSY` | 加载或写入预留超出内存预算、房间槽位耗尽，或该房间正在等待 SQLite 刷盘恢复 | 保留本地文档及未确认改动的离页保护，提示服务繁忙，提供手动重试 |

### 4.3 二进制帧信封、双向分片、写入确认（ACK）与 4 MB 满态协议

所有 WebSocket 数据帧均采用二进制帧（`ArrayBuffer` / `Buffer`），硬限制单帧 **`≤ 65,536` bytes（64 KB）**，统一由 `lib0/encoding` 与 `lib0/decoding` 编解码：

| 帧类型字节（Byte 0） | 名称 | 方向 | 载荷结构与约束 |
| :---: | :--- | :---: | :--- |
| `0x01` | `SYNC` | 双向 | `[0x01][clientSeq: varUint][syncPayload]`<br>完整单帧 `y-protocols/sync` 消息，整帧 `≤ 65,536` bytes；C→S 方向中 `clientSeq = 0` 表示 SyncStep1（无需 ACK），`clientSeq ≥ 1` 为单调递增写批次号；S→C 方向固定 `0` |
| `0x02` | `AWARENESS` | 双向 | `[0x02][awarenessPayload]`<br>`y-protocols/awareness` 状态帧，单帧硬限 `≤ 16,384` bytes；连接独占其首次声明的 Awareness `clientID`（尝试修改或移除他人状态直接丢弃）；超频瞬态帧静默丢弃。选中集将 UUID 的 16 字节原始值顺序拼接后做单次 base64url 编码（500 项占 `10,667` ASCII 字节，含元数据单帧 `≤ 16 KiB`），远端选中描边广播上限 500 项、单帧直发（不做多页版本缓存协议；本地选中与批量操作仍作用于完整选中集）。每个会话单独发送状态，新成员入房时服务端按会话逐帧回放。 |
| `0x03` | `SYNC_CHUNK` | 双向 | `[0x03][clientSeq: varUint][transferId: varUint][chunkIndex: varUint][totalChunks: varUint][totalBytes: varUint][sliceBytes]`<br>分片发送阈值：`60,000` bytes（确保含头部单帧恒 `≤ 60,128 < 65,536` bytes） |
| `0x04` | `CTRL` | Server → Client | `[0x04][utf8JsonBytes]`<br>UTF-8 JSON 控制对象（单帧 `≤ 4,096` bytes）：`SESSION_READY` / `ROOM_STORAGE_FULL` / `ROOM_WRITABLE` / `STORAGE_CAPACITY_EXCEEDED` |
| `0x05` | `SYNC_ACK` | Server → Client | `[0x05][ackedSeq: varUint][serverTimeMs: varUint]`<br>对 C→S `clientSeq ≥ 1` 写批次的接收确认帧 |
| `0x06` | `CURSOR` | 双向 | `[0x06][clientId: varUint][baseClock: varUint][clock: varUint][x × 10: varInt][y × 10: varInt]`，最多 28 字节。坐标为世界坐标的十分之一单位，保留一位小数。 |

#### 首次同步压缩

当新访客的 Yjs 状态向量为空时，同一在线文档可复用已编码的 SyncStep2 正文。每个网关只保留一份，最大 1 MiB，生成 500 ms 后释放。原文档开始事务、销毁或网关关闭时立即清除。非空向量仍逐次计算差量。每条连接独立分片和压缩。网页在初始化时构建白板视图，之后跳过未改变任何共享类型的 Yjs 事务。

WebSocket 压缩按连接协商。协商成功时，服务端仅对第一个 SyncStep1 的响应启用 `permessage-deflate`。先将 SyncStep2 按现有规则分片，再用 zlib 等级 5 逐帧压缩达到 4,096 字节的消息。浏览器在触发 `message` 事件前解压。未协商此扩展时，服务端直接发送原始分片。两条路径共用分片校验、重组和确认逻辑。后续快照、增量、光标和控制消息均按原始字节发送。

协商压缩时双向启用 `no_context_takeover`，每条消息独立压缩。浏览器决定上行消息是否压缩。服务端对解压后的消息和原始消息均执行 65,536 字节上限。Yjs 编码、写入确认和 SQLite 存储格式保持不变。部署时同步更新网页和服务端。

#### 光标与选区

- 连接建立、身份或选区改变、光标离开画布时发送完整 `0x02`。连续移动时每 83 ms 合并一次指针事件，发送绝对坐标。持续移动期间每隔约 15 秒刷新完整状态，空闲时由 Yjs Awareness 续期。
- `baseClock` 指向该发送方最近一次完整状态的时钟。服务端核对连接归属、基准时钟和递增的 `clock`。两种帧共用 Awareness 限流额度。服务端丢弃缺少对应完整状态或已过期的移动，下一次完整更新可恢复同步。
- 服务端按接收者协商结果转发。旧版接收者和新入房的成员收到含最新坐标及选区的完整快照。新版接收者复用已缓存的身份和选区，更新坐标、时钟和最后活跃时间，沿用原有的离场清理逻辑。光标和选区仅存在于内存中。

#### `0x05 SYNC_ACK` 语义与持久化边界（支撑离线防护与 AC-9）
- **触发时刻**：服务端在收到完整 `clientSeq ≥ 1` 的 SyncStep2/Update，且通过格式校验、全站/单房容量校验、成功执行 `Y.applyUpdate(room.doc, update)` 并压入房间 `pendingUpdates` 待落盘队列后，**立即**向发送连接下发 `0x05 SYNC_ACK`（不等待 500–1500 ms 的异步 SQLite 刷盘）。
- **两层语义清晰分离**：
  1. `SYNC_ACK` 代表**服务端内存接收与同房广播确认**。连接处于 `CONNECTED`、本次连接已发出首个写批次、发送队列为空且 `lastAckedSeq >= lastSentSeq` 时，客户端解除未同步改动的 `beforeunload` 拦截。
  2. 正常运行时，SQLite WAL 使用 `synchronous = FULL`。自入队起最多等待 1.5 秒后启动刷盘，SQLite 锁等待上限为 1 秒，剩余时间留给事务执行。AC-9 强杀测试以客户端收到 `SYNC_ACK` 的时刻核对 `RPO ≤ 3 s`。后台刷盘失败时，房间保留待写批次并重试，暂停后续写入确认，直到批次落盘。持续存储故障期间，故障前已发出的内存 ACK 可能超出常态恢复窗口。

#### 双向分片、发送端超限与接收护栏
- **发送端 FIFO 队列与超大离线更新边界**：
  - 客户端与服务端统一维护严格 FIFO Sync 发送队列。正在发送一条 `0x03 SYNC_CHUNK` 分片序列期间，后续新产生的 `0x01 SYNC` 必须排队等待当前分片发完再按序发出，禁止上行交错乱序。下行 `0x01`/`0x03` 严格 FIFO 串行，允许 `0x02 AWARENESS` / `0x04 CTRL` / `0x05 SYNC_ACK` / `0x06 CURSOR` 交错。
  - 若待发 Sync 载荷 `≤ 60,000` bytes 发 `0x01`；若 `60,000 < len ≤ 4,259,840`（`4 MiB + 64 KiB` 协议头余量）按 `60,000` bytes 切片发 `0x03`。
  - **发送端超限处理（`len > 4,259,840` bytes）**：若客户端离线累积的 SyncStep2/Update 超过单次协议传输上限无法发出，客户端立即走与 `4413` 相同的本地拒写回同步路径——弹出「离线改动超过房间存储上限未能保存，已回同步至服务端最新状态」、解除对应 `beforeunload` 拦截、销毁脏本地 `Y.Doc`、关闭当前 WS 并以**全新随机 `clientID`** 重新连接拉取权威全量快照（AC-10 覆盖该边界测试）。
- **服务端接收与安全护栏**：
  - **`ChunkReassembler`**：单连接同时仅允许 **1 个**未完成上行重组流；首片校验 `totalBytes ≤ 4,259,840`、`totalChunks ≤ 72`、`chunkIndex === 0`；后续片校验同 `transferId`、`chunkIndex` 严格递增、总字节精确匹配；单流超时 **10 s** 释放缓冲并以 `1008 PROTOCOL_ERROR` 关闭连接。
  - **提交前校验**。每个写批次按房间串行处理。在从最新已接受快照构造的临时 Y.Doc 上应用完整更新，检查 pendingStructs 与 pendingDs 均为空，并校验容量。解码或依赖校验失败时销毁临时文档，返回 1008。通过后在同一同步调用中提交至 room.doc，再入队、广播并 ACK；使用磁盘预留的回收事务按下文先提交 SQLite，再更新内存并确认。
  - **连续写入的校验副本**。全进程共用一个副本槽位。写入成功且快照不超过 1 MiB 时，保留该快照和对应的临时 Y.Doc，供同一在线文档的下一批写入取用。新访客的空更新和重复更新通过校验后，若快照字节完全一致，沿用同一规则保留副本，跳过在线文档写入和持久化入队。取用时清空槽位，每批独立执行全部校验。校验失败即销毁本批副本。切换写入房间、在线文档另有变更、最后一个连接离开或空闲 500 ms 后释放副本。再次写入时从在线文档重建。
  - **下行背压控制**：每次 `ws.send()` 前检查 `ws.bufferedAmount`；若超过 `MAX_WS_BUFFERED_BYTES`（默认 `8,388,608` bytes = 8 MB），立即 `ws.terminate()` 释放慢消费者连接的内存占用。

#### 4 MB / 全站容量影子校验与单人可恢复满态时序

```mermaid
sequenceDiagram
    participant A as 客户端 A（含离线超限便签 N_overflow）
    participant S as 服务端 RoomManager
    participant B as 同房在线客户端 B

    A->>S: WS 重连 → 收到 SESSION_READY → 发 SyncStep1 / SyncStep2 (seq=1)
    S->>S: lastCompactBytes + bytesSinceCompact + incoming > 3.9 MB（或全站逼近 2048 MB）
    S->>S: 先压缩校准原 room.doc（若 bytesSinceCompact > 0），再建影子 Y.Doc(gc:true) 应用并压缩
    S->>S: 校验 pendingStructs==null 且 compactedBytes > 4 MB → 丢弃影子，原 room.doc 未改动
    S->>S: 置 rooms.is_full = 1，标记 A 连接停收后续帧
    S-->>B: 0x04 CTRL { type: "ROOM_STORAGE_FULL", storageBytes }
    S-->>A: 0x04 CTRL { type: "ROOM_STORAGE_FULL", storageBytes }
    S-->>A: ws.close(4413, "ROOM_STORAGE_FULL")
    Note over A: 提示本批未保存、解除 N_overflow 的 beforeunload 拦截<br/>销毁脏 Y.Doc → 用全新随机 clientID 重连
    A->>S: 新 WS 连接（新 clientID）→ 正常 SyncStep1/2 拉取权威快照
    Note over A,B: A、B 与新开标签页 C 展示一致的服务端状态<br/>均处于「满额只读保护态（禁止新建/编辑，仅允许删除对象释放空间）」
    Note over A,S: 任一成员（含单人房间内的 A）删除部分对象 → 服务端影子压缩校验通过<br/>若体积回落 < 3.8 MB 且全站未超限 → 清 is_full 并广播 ROOM_WRITABLE 恢复正常编辑
```

- **容量估算与权威文档提交**：
  - 使用房间内存变量 `lastCompactBytes + bytesSinceCompact` 估算当前体积上界（而非 SQLite 未压缩表总大小），防止日志堆积误入影子路径；
   - 每批预留临时文档预算；临界容量时按候选文档完整编码大小判定。每个连接的批次保持 FIFO。
  - 影子校验通过后直接对原 `room.doc` 执行 `Y.applyUpdate(room.doc, update)`，**绝不替换 `room.doc` 对象引用**，保持 Awareness、事件监听与连接引用稳定。
- **满额只读保护态与单人房间恢复**：
  - 房间处于 `is_full = 1` 时，前端禁用一切新建、文本编辑、绘制、复制与拖拽修改操作，**仅保留删除画布对象（`Delete` / 快捷条删除）**以释放存储空间；
   - 单房满态仅放行经临时文档验证的删除。普通写入计入 64 MiB WAL 预留。全站达普通写入水位时，串行处理经影子校验确认缩小快照的删除：预估快照替换事务与 WAL 所需物理空间，在预留内提交快照、更新计数并清理增量；执行 checkpoint、增量 vacuum，再 checkpoint，按实际文件大小重算预算。回收完成且预算充足后恢复普通写入。提交前物理余量不足或事务回滚时保留原状态。提交后回收延迟则保持容量限制并重试 checkpoint。
  - 一旦压缩后体积回落至 `< 3.8 MB`（留 200 KB 滞回防抖动），服务端清除 `rooms.is_full` 并向同房广播 `0x04 CTRL { type: "ROOM_WRITABLE" }`；横幅上的「重新检查」按钮同时触发服务端按当前压缩体积重判并同步最新状态。

---

## 5. 核心并发与交互子系统设计

### 5.1 个人隔离与双层 Undo/Redo（基于 Yjs 公开 API）

画布和文字共用一个按操作时间排序的逻辑历史栈。每条记录持有独立的 Y.UndoManager。

1. **事务 Origin 与拖拽提交契约**：
   - `ORIGIN_CANVAS` 类（每次画布动作分配唯一事务 origin，如 `canvas-op-${seq}`）：单次新建、属性修改（色/字号/线型/标题/标签）、**拖拽结束（`pointerup`）单次提交**、**缩放结束（`pointerup`）单次提交**、`Ctrl+D` 复制、批量移动/删除、节点+级联连线删除、可见连线+同向隐藏重边原子删除；每次独立动作创建专属 `canvasUM`（`captureTimeout: 0`）并在提交后立即 `removeTrackedOrigin(opOrigin)`，确保严格 1 步（拖拽过程本地直接操作 DOM ref，远端可选经 Awareness 10–15 Hz 同步轻量预览偏移，不写 CRDT，杜绝停顿拆步与位置历史膨胀）。
   - `ORIGIN_TEXT_EDIT` 类（每次进入文本编辑态分配唯一会话 origin，如 `text-sess-${seq}`）：协作文本编辑会话期间的 `Y.Text` 增量修改。
   - `ORIGIN_REACTION` / `ORIGIN_REMOTE` / `ORIGIN_SYSTEM_GC`：均不在任何 `UndoManager` 的 `trackedOrigins` 中，绝不进入撤销栈。
2. **实例隔离与 `scope` 规范**：
   - 顶层共享容器列表 `CANVAS_SCOPE = [yMeta, yZones, yElements, yArrows, yStrokes, yComments]`（顶层扁平 `yReactions` 排除在外）。
   - 每次画布动作创建独立 canvasUM，只追踪本次事务的唯一 origin。提交后移除该 origin；有效步骤连同管理器一起入栈。
   - historyUndo / historyRedo 保存操作类型及其管理器。新操作清空 redo，历史最多保留 100 步；丢弃或淘汰时销毁对应管理器。
3. **文本编辑会话边界与成组撤回/重做（满足 AC-7）**：
   - **进入编辑态（`enterTextEdit(nodeId, yText)`）**：分配本次会话唯一 `sessionOrigin = text-sess-${seq}`，新建专属 `sessionUM = new Y.UndoManager(CANVAS_SCOPE, { trackedOrigins: new Set([sessionOrigin]), captureTimeout: 500 })`（使用顶层 `CANVAS_SCOPE` 而非单个 `yText` 实例，保证节点经「删除 → 画布撤销恢复」重建内部 `Y.Text` 实例后仍可穿透 `followRedone` 正常撤回原文本会话），同时记录 `initialText = yText.toString()` 与 `hadRemoteEdit = false`（通过 `yText.observe` 监听 `!tr.local` 置位）。
   - **编辑态内 `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y`（`Ctrl/Cmd+Shift+Z`）**：拦截原生 undo 且不穿透画布栈，直接调用 `activeSessionUM.undo()` / `activeSessionUM.redo()`。因为 `activeSessionUM` 为本次会话新建且物理隔离，即使远端删除了本地刚输入的字符，撤销栈耗尽后也不可能越过会话起点撤回上一会话或画布操作。
   - **退出编辑态（`exitTextEdit(forceDiscard)`）**：
     - 先调用 `sessionUM.removeTrackedOrigin(sessionOrigin)`（停止追踪后续新会话输入）与 `sessionUM.clear(false, true)`（清除编辑态内残留的重做栈）；
     - 若 `forceDiscard === true`（目标元素被远端删除）、或 `!sessionUM.canUndo()`（空编辑或在编辑态内已全部撤销）、或 `(!hadRemoteEdit && yText.toString() === initialText)`（如输入 `X`、停顿超 500 ms 后退格删掉 `X` 的净零编辑），直接调用 `sessionUM.destroy()` 丢弃，不推入画布历史栈且不破坏既有 `historyRedo`；
     - 否则清空 `historyRedo`（对其中的所有历史记录仅调用 `um.destroy()`，**不调用 `um.clear()`** 以避免跨 `UndoManager` 清除同一共享容器上其他存活历史项的 `keepItem` 保留标记），并将 `{ kind: 'text-session', um: sessionUM, nodeId }` 作为 1 个逻辑单元压入 `historyUndo`。
   - **画布态 `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y`**：
     - 弹出 `historyUndo` / `historyRedo` 栈顶：
       - 画布记录仅调用本条记录的管理器。若返回 null，丢弃该记录，再由逻辑栈选择下一条；生效后移到相反方向的栈。
       - 若为 `{ kind: 'text-session', um }`：循环执行 `while (um.canUndo()) um.undo()`（或 `while (um.canRedo()) um.redo()`）将整次编辑会话（含会话内多次停顿与撤销重做）作为**单一逻辑步**完整撤回或重做；若整次循环前后文本未产生任何净变更（例如并发编辑下的极端净零会话或目标已远端删除），销毁该项并顺延撤回上一个有效步骤。
   - **编辑态内目标被远端删除**：监听容器删除事件命中 `activeNodeId` 时，立即关闭编辑态、关闭快捷条、弹 Toast，并调用 `exitTextEdit(true)` 销毁当前 `sessionUM`，不残留历史也不复活已删元素。

### 5.2 中文 IME 组合输入保护与 `Y.Text` 绑定

`PlainCollaborativeTextEditor.tsx` 负责便签、图形、批注、分区标题、连线标签与白板标题的协同纯文本编辑：

1. **纯文本粘贴与格式阻断**：监听 `paste`（`preventDefault()` 后读取 `clipboardData.getData('text/plain')`，统一换行 `\r\n -> \n` 插入）与 `beforeinput`（阻断 `formatBold`/`formatItalic`/`insertFromDrop` 富文本，将 `insertParagraph`/`insertLineBreak` 统一规范为 `\n`）。
2. **IME 组合态 `RelativePosition` 锚定与隔离（满足 AC-8）**：
   - **`compositionstart`**：置 `isComposing = true`，记录当前 DOM 文本基线 `baseDomText`、本地选区 `[selStart, selEnd]`，并**立即调用 `Y.createRelativePositionFromTypeIndex` 锚定字符身份**：
     - 若为折叠光标（`selStart === selEnd`）：`relStart = relEnd = createRelativePositionFromTypeIndex(yText, selStart, -1)`；
     - 若为非折叠选区（`selStart < selEnd`）：`relStart = createRelativePositionFromTypeIndex(yText, selStart, 0)`（绑定选区首字符，避免远端在选区前插字被误删），`relEnd = createRelativePositionFromTypeIndex(yText, selEnd, -1)`（绑定选区末字符右缘，避免远端在选区后插字被误删）。
   - **组合期间**：远端 `Y.Text` observer 触发时，Yjs CRDT 数据正常合并，但**冻结当前编辑节点的 DOM 回写**（置 `hasPendingRemoteRender = true`），且**不触发字符码点软上限截断**，确保系统输入法候选框与未上屏拼音不受干扰。
   - **`compositionend` 与跨浏览器提交时机（兼容 Safari）**：由于 Safari 中 `compositionend` 与最终 `input` 事件顺序不同于 Chromium，在 `compositionend` 标记待提交并在微任务 / 最终 `input` 落地后执行：
      1) 最终 input 落地后比较 DOM 与 baseDomText。组合取消或文本未变时，直接显示最新共享文本并恢复选区，结束本次处理。其余情况按基线选区前后缀提取 composedText。
     2) 调用 `Y.createAbsolutePositionFromRelativePosition` 将 `relStart` / `relEnd` 映射至最新 `yText` 的绝对位置 `[mappedStart, mappedEnd]`（`mappedEnd = max(mappedStart, absEnd)`）；
     3) 在单个 `ORIGIN_TEXT_EDIT` 事务中仅对 `[mappedStart, mappedEnd]` 执行删除并插入 `composedText`（已在 `yjs@13.6.33` 实测确认：初始 `ab` 选 `a` 替 `Z` 期间远端前插 `R` 收敛为 `RZb`、后插 `Q` 收敛为 `ZQb`、远端删 `a` 收敛为 `Zb`；注：若跨多字选区替换期间远端恰好在选区内部插字，替换选区将覆盖该区间，属协同替换选区的已知预期语义）；
     4) 按 Unicode 码点检查软上限，若因本次本地上屏超限仅截断本次溢出尾部并轻提示；
     5) 将最新 `yText.toString()` 回写 DOM，并利用 `Y.createRelativePositionFromTypeIndex` 将光标精确恢复至上屏词尾。
3. **非组合态输入**：优先用浏览器在 `beforeinput` 提供的编辑范围定位字符，在 `input` 时将实际修改写入 `yText`。远端更新到达时用 `Y.RelativePosition` 恢复本地选区。

### 5.3 连线并发去重、反向错开、原子删除与悬挂清理

- **同向去重渲染（`packages/shared/src/crdt-schema.ts`）**：
  - 将有效（非自环、双端点均存在于 `elements`）连线按方向键 `${fromId}->${toId}` 分组；
  - 每组仅选出 **1 条可见代表边**：优先 `label.trim().length > 0` 者，平局按 `id` 字典序最小者胜出；其余同向重边不渲染、不可命中。
  - **反向边共存**：`${fromId}->${toId}` 与 `${toId}->${fromId}` 属于不同方向键，同时渲染；双向同时存在时，两者法向弧度偏移强制 `≥ 24px`，因起点终点互换法向量指向相反两侧，视觉分离。
- **原子删除重边**：用户删除可见连线 `A -> B` 时，前端在**单个 `ORIGIN_CANVAS` 事务**中删除当前 `yArrows` 里所有方向为 `(A, B)` 的已知连线（含隐藏重边）。删除后两端立即显示 `0` 条；撤销该步后全部恢复并经同一确定性规则收敛展示 `1` 条。
- **节点删除级联与悬挂/孤儿清理**：
  - 用户删除节点（含批量删除）时，前端在**单个 `ORIGIN_CANVAS` 事务**中同时删除节点与所有 `fromId === id || toId === id` 的连线（单步 Undo 原子恢复）；
  - 并发删节点 + 建连线产生的悬挂连线在渲染层隐藏且不计入 500 对象软上限；服务端在**房间从 SQLite 加载时**与**该房最后一个活跃 WS 连接断开时**运行 `dangling-gc.ts` 提交系统清理事务（`ORIGIN_SYSTEM_GC`），一并清理端点无效的悬挂连线以及扁平 `yReactions` 中 `elementId`（键第一段）已不存在于 `elements` 的孤儿表情记录（在线期间保留孤儿表情，保证用户删除节点后 `Ctrl+Z` 撤销时原表情回应随之恢复）。

### 5.4 `Ctrl/Cmd+D` 复制语义与新建空批注生命周期

- **`Ctrl/Cmd+D` 复制**：仅对当前选中的上层对象（便签、图形、画笔、批注，排除分区）生效；若复制后会超出 500 软上限则拦截提示。在单个 `ORIGIN_CANVAS` 事务中：
  1. 为每个选中对象生成新 `id`，坐标 `+24px, +24px`（夹逼至 `[-50000, 50000]`），维护 `oldId -> newId` 映射；
  2. 便签与批注的 `authorId/authorName/avatarColor` 取自复制者，**不复制 `yReactions`**。
  3. 遍历去重后的可见连线：仅当 `fromId` 与 `toId` **均在本次选中集合内**时，复制连线并将端点重定向为 `idMap.get(fromId)` 与 `idMap.get(toId)`；指向外部未选中节点的连线不复制；
  4. 选中集自动切换至全部新生成副本。
- **新建空白批注防污染撤销栈**：使用批注工具点击画布时，先在本地 UI 态渲染未提交的草稿气泡并自动聚焦输入框（尚未写入 `Y.Doc`）；当用户输入非空白文本后按确认/失焦时，才在一个 `ORIGIN_CANVAS` 事务中正式写入 `yComments`；若未输入有效非空白文本即按 `Esc` 或失焦，直接销毁本地草稿，无网络流量且不污染撤销栈。

---

## 6. 单机持久化、内存淘汰与 TTL 清理设计

### 6.1 SQLite 数据库 Schema（WAL 模式）

`PRAGMA auto_vacuum = INCREMENTAL` 必须在首次建表前执行（写入 `migrations.ts` 初始化首位，对既有非增量库需执行一次 `VACUUM` 方可生效）。

```sql
PRAGMA auto_vacuum = INCREMENTAL; -- 必须位于首次 CREATE TABLE 之前
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 1000;
PRAGMA temp_store = MEMORY;
PRAGMA wal_autocheckpoint = 1000;

CREATE TABLE IF NOT EXISTS rooms (
  id             TEXT PRIMARY KEY,          -- 22 位 URL-safe CSPRNG (>=128 bit)
  title          TEXT NOT NULL DEFAULT '未命名白板', -- 经 normalizeTitle 截断至 <=100 码点的摘要缓存
  snapshot       BLOB NOT NULL,             -- 最近一次完整压缩后的 Y.encodeStateAsUpdate(doc)
  storage_bytes  INTEGER NOT NULL,          -- snapshot.byteLength + SUM(pending room_updates)
  is_full        INTEGER NOT NULL DEFAULT 0,-- 4MB 满额只读保护态标记（0/1）
  has_connected  INTEGER NOT NULL DEFAULT 0,-- 是否曾有合法 WS 成功连接（用于空房短 TTL 判定）
  object_count   INTEGER NOT NULL DEFAULT 0,-- 有效非悬挂对象计数（用于空房短 TTL 判定）
  created_at     INTEGER NOT NULL,          -- Unix 毫秒时间戳
  last_active_at INTEGER NOT NULL           -- WS 建连/写入/断开/巡检活跃续期更新，GET 不更新
);

CREATE INDEX IF NOT EXISTS idx_rooms_last_active ON rooms(last_active_at);

CREATE TABLE IF NOT EXISTS room_updates (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id        TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  update_blob    BLOB NOT NULL,
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_room_updates_room_seq ON room_updates(room_id, seq);
```

### 6.2 落盘、压缩、双上限内存 LRU、全站磁盘预算与竞态不变式

| 机制 | 关键参数与触发条件 | 一致性与性能保障 |
| :--- | :--- | :--- |
| **常规增量落盘** | 短防抖 500 ms，首次入队启动 1500 ms 硬计时器 | 同一事务追加增量、更新 storage_bytes、object_count 与受影响的标题摘要。停机刷盘沿用同一事务规则。持续写入的硬杀恢复目标为 RPO ≤ 3 s。 |
| **兼容压缩** | 增量 `≥ 50` 行或 `≥ 256 KB`、全员离场、逼近 `3.9 MB`、内存卸载前 | 内存中的 `room.doc` 已启用 `{ gc: true }`，直接调用 `Y.encodeStateAsUpdate(room.doc)` 生成紧凑快照（冷加载历史回放后亦同）；单事务更新 `rooms.snapshot` + `title` + `storage_bytes` + `object_count` 并清空 `room_updates`；保留 `DeleteSet`/`StateVector` 兼容离线合并 |
| **优雅停机** | 捕获 `SIGTERM`/`SIGINT`，Compose 配置 `stop_grace_period: 15s` | 停接新连接 → 广播 WS `1001` → 取消定时器并同步刷清脏队列 → 立即尝试 `PRAGMA wal_checkpoint(TRUNCATE)` → 关闭库退出，正常停机目标 `≤ 5 s`（0 丢失）。停机时等待锁的时间设为 0，读事务阻止 checkpoint 时保留已提交的 WAL，刷盘失败时记录错误并退出失败 |
| **内存预算** | 200 房，驻留与临时文档合计初始预算 16 MiB 编码字节 | 加载前按持久化快照与增量大小预留空间，在线写入前按预计增长和临时校验副本预留。加载或增长后须留足最大驻留房的一份校验副本空间；全进程串行分配校验副本。先淘汰闲置房；预算仍不足时返回 4503，客户端保留未确认改动。 在 2 GiB 容器以碎片文档验证峰值 RSS 与堆余量后确定发布配置。 |
| **全站容量硬护栏** | `MAX_TOTAL_ROOMS = 5000`，`MAX_STORAGE_MB = 2048`（含 `WAL_RESERVE_MB = 64` 预留） | **双重拦截**：① `POST /api/rooms` 建房前校验总房数与全站总占用（db+wal+shm+内存待落盘+WAL 预留），超限返 `503` 且绝不删旧房；② **已有房间接受增量写入前同样校验全站剩余预算**，超限时拒绝扩容写入（返 `4413`），仅放行可缩小体积的删除操作，防止已有房间写穿全站 2048 MB |
| **闲置与空房 TTL 巡检** | `ROOM_IDLE_TTL_DAYS = 30`（`0` 关闭全部自动清理），`EMPTY_ROOM_TTL_HOURS = 24`（空房短 TTL），`SWEEPER_INTERVAL_MS = 3600000`；测试态支持 `ROOM_IDLE_TTL_SECONDS` 与注入时钟 | 巡检优先按 `EMPTY_ROOM_TTL_HOURS` 清理 `has_connected = 0 OR object_count = 0` 的长期空房，按 `ROOM_IDLE_TTL_DAYS` 清理常规闲置房；批量删行后按需执行 `PRAGMA incremental_vacuum(256)` 归还磁盘页 |

#### 并发竞态不变式（必须在 `room-manager.ts` 与 `ttl-sweeper.ts` 严格执行）
1. **单同步 tick 原子性**：得益于 `better-sqlite3` 的同步 I/O 特性，**「WS 业务门禁查库 → 加载/复用 `Y.Doc` → 注册连接」** 必须在同一个 JS 事件循环同步 tick 内连续完成（中间禁止 `await`）；**「TTL 巡检判定 `connections.size === 0` → 取消待落盘定时器 → 从 `activeRooms` 移除 → SQLite 删除行」** 亦须在同一同步 tick 内原子完成，杜绝残留 flush 写入违反外键约束或把已删房间写回。
2. **活跃连接房间续期一致**：每次 TTL 巡检扫描时，凡内存 `activeRooms` 中 `connections.size > 0` 的房间，除豁免清理外，**同步批量刷新其 `rooms.last_active_at = Clock.now()`**，避免长时间在线但低频写入房间出现 `GET /api/rooms/:id` 返回 `404` 而 WS 仍存活的不一致。

---

## 7. 安全边界与轻量威胁建模（STRIDE）

### 7.1 信任边界识别
- **边界 1（公网客户端 ↔ Caddy 反代）**：完全不可信输入，包含 HTTP 请求头（可伪造 `X-Forwarded-For`/`X-Real-IP`/`Origin`）、URL 路径、WebSocket 二进制帧与任意篡改的 CRDT/Awareness 负载。
- **边界 2（Caddy 反代 ↔ App 内部网络）**：Docker Compose 私有子网隔离，App 仅信任 `TRUSTED_PROXY_CIDRS` 网段传入的 `X-Real-IP`；宿主机外部无法直接绕过反代触达 App 端口。
  - **Docker 源 IP 保真核查**：上线前须核对 Caddy 访问日志中的客户端源 IP 为真实外网地址而非 Docker 网关地址（`172.x.x.1`）；若宿主机启用 IPv6 且受 Docker `userland-proxy` 或 rootless 网络 SNAT 导致源 IP 折叠，须在宿主机关闭 `userland-proxy` 或让 Caddy 容器使用 `network_mode: host` 并在反代转发时保持内部访问隔离（详见 [ADR-004](./adr/ADR-004-proxy-ratelimit-and-security.md) §2）。
- **边界 3（Yjs 二进制状态 ↔ 浏览器 DOM 渲染器）**：任意房间链接持有者均可写入构造过的二进制 Yjs 更新，必须把共享文档读出的每个字段视作不可信数据，在渲染层全量规范化与纯文本转义。

### 7.2 轻量威胁模型与缓解对照表

| 威胁类别 | 典型攻击场景 | 控制措施 | 覆盖 AC |
| :--- | :--- | :--- | :--- |
| **欺骗 / 跨站劫持（S）** | 恶意网页利用浏览器自动发 WS 握手连入已知房间（CSWSH）；伪造 `X-Forwarded-For` 绕过 IP 限流；恶意连接发送伪造他人 `clientID` 的 Awareness 帧篡改或移除他人光标 | WS 握手强校验 `Origin` 精确白名单；Caddy 覆写 `X-Real-IP = {remote_host}`，App 仅信任 `TRUSTED_PROXY_CIDRS`；IPv6 `/64` 归一；服务端绑定并校验每条连接的 Awareness `clientID` 归属 | AC-10 |
| **篡改 / 注入（T）** | 恶意文本写入 `<img onerror=...>`、粘贴富文本 HTML、CRDT 注入非法色值/CSS、`NaN`/超大坐标、`>1000` 画笔点、超长标题撑爆 GET 响应、双向覆写字符欺骗昵称 | 全量纯文本渲染（无 `innerHTML`）、强制纯文本粘贴、共享模块全字段读时规范化、服务端 `rooms.title` 写入前截断规范化、严格 CSP（无 `unsafe-inline`/`unsafe-eval`、`style-src-attr 'none'`）、昵称剥离控制与 Bidi 字符 | AC-10 |
| **信息泄露（I）** | `roomId` 通过 `Referer` 外泄或明文落入代理访问/错误日志、Fastify 请求日志；利用 400 vs 404 探测格式规则或暴力枚举房间 | `roomId` ≥ 128 bit CSPRNG；全站 `Referrer-Policy: no-referrer`；Caddy 访问日志与默认错误日志双配置 RE2 脱敏与 7 天轮转；Fastify 关闭默认请求日志（`disableRequestLogging: true`）并仅记加盐截断哈希；非法格式统一返回 `404`/`4404`；`GET /api/rooms/:id` 限流且不自动建房 | AC-1, AC-10 |
| **拒绝服务（D）** | 高频建空房占满 5000 配额 30 天；已有房间扩容写穿 2048 MB；极端碎片文档 OOM；慢客户端不读下行撑爆内存；发送超大单帧/多路分片/缺失依赖更新；单 IP 跨房开 200 房占满内存槽位 | 全站 `5000` 房 / `2048 MB`（建房与写入双检验 + `64 MB` WAL 预留）/ 空房 24h 短 TTL；内存 `200` 房与 `16 MiB` 编码字节双上限 + `mem_limit: 2g`；单 IP 单房 8 / 全局 32 连接上限与单房 40 连接上限；`ws.maxPayload = 64 KB`（`1009`）；单连接 1 路重组流（≤ `4,259,840` B, 10 s）；`pendingStructs` 检出即断（`1008`）；下行 `ws.bufferedAmount > 8 MB` 强制断连；Awareness 静默丢弃、Sync 超频断连（`1008`）；单房 4 MB 影子校验拒写（`4413`） | AC-10 |
| **已接受风险（个人项目档）** | 链接持有者恶意清空或涂鸦白板 | 免登录链接协作下明确接受（[SPEC.md](./SPEC.md) §4.4）；公网作品集入口指向 `/` 按需自建隔离房间，配合宿主机每日在线备份用于灾备 | — |

---

## 8. 环境变量契约、可观测性与部署基线

### 8.1 环境变量清单（阶段 2 生成 `.env.example`）

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | 运行模式（`development` / `test` / `production`） |
| `PORT` | `3000` | App 容器内网监听端口（不暴露宿主机） |
| `SITE_ADDRESS` | `:80` | Caddy 站点入口地址（本地开发与 CI 为 `:80`；公网生产改为域名以自动开启 Let's Encrypt HTTPS/WSS） |
| `PUBLIC_ORIGIN` | `http://localhost:8080` | 站点公网主 Origin，用于 CSP `connect-src` 与默认允许来源 |
| `ALLOWED_ORIGINS` | *（默认取 `PUBLIC_ORIGIN`）* | WS 握手允许的 Origin 精确白名单（支持逗号分隔多值） |
| `CSP_FRAME_ANCESTORS` | 空（`frame-ancestors 'none'`） | 应用响应允许的 iframe 父来源。接受逗号分隔的精确 HTTPS Origin。Compose 的 Caddy 按自托管策略禁止嵌入 |
| `TRUSTED_PROXY_CIDRS` | `172.28.0.0/24,127.0.0.1/32,::1/128` | 允许信任 `X-Real-IP` 的反代网段白名单。`none` 表示 HTTP 与 WS 按直接 TCP 对端计数 |
| `DATA_DIR` | `/data` | SQLite 数据库文件目录。Compose 支持 `/data` 及其子目录，启动时校验持久卷边界。 |
| `EPHEMERAL_STORAGE` | `0` | `1` 在首页和房间显示临时存储提示。数据库路径由 `DATA_DIR` 决定 |
| `ROOM_IDLE_TTL_DAYS` | `30` | 常规闲置清理天数；`0` 表示关闭全部自动清理 |
| `EMPTY_ROOM_TTL_HOURS` | `24` | 空房（从未连过 WS 或 0 对象）短周期清理小时数；`ROOM_IDLE_TTL_DAYS=0` 时同步关闭 |
| `ROOM_IDLE_TTL_SECONDS` | *（空，仅 `NODE_ENV=test` 生效）* | 自动化测试专用短周期 TTL，生产环境启动时显式忽略 |
| `SWEEPER_INTERVAL_MS` | `3600000` | TTL 巡检间隔（默认 1 小时；测试态可配短值） |
| `FLUSH_DEBOUNCE_MS` | `500` | 增量写盘短防抖窗口（ms，正常运行上限 1500） |
| `FLUSH_MAX_WAIT_MS` | `1500` | 增量刷盘调度上限（ms，正常运行上限 1500），持续写入时保持首批截止时间 |
| `ROOM_MEMORY_IDLE_MS` | `60000` | 零连接房间从内存卸载前的闲置窗口（ms） |
| `MAX_ACTIVE_ROOMS_IN_MEMORY` | `200` | 内存活跃房间数硬上限 |
| `MAX_ACTIVE_ROOMS_BYTES_MB` | `16` | 驻留、预计增长及临时文档共用的编码预算（MiB），发布前在目标容器校准 |
| `MAX_TOTAL_ROOMS` | `5000` | 全站总房间数硬上限 |
| `MAX_STORAGE_MB` | `2048` | 数据目录磁盘占用硬上限（MB，建房与写入双校验） |
| `WAL_RESERVE_MB` | `64` | 全站磁盘预算为 SQLite WAL 预留的安全缓冲（MB） |
| `MAX_ROOM_STORAGE_BYTES` | `4194304` | 单房持久化上限，取值为 1 至 4,194,304 字节 |
| `MAX_CONNS_PER_ROOM` | `40` | 单房最大并发 WS 连接 |
| `MAX_CONNS_PER_IP_PER_ROOM` | `8` | 单 IP（IPv6 `/64`）单房最大并发 WS 连接 |
| `MAX_CONNS_PER_IP_GLOBAL` | `32` | 单 IP（IPv6 `/64`）全站跨房最大并发 WS 连接 |
| `CREATE_ROOM_RATE_PER_MIN` | `10` | 单 IP 每分钟建房上限 |
| `CREATE_ROOM_RATE_PER_DAY` | `60` | 单 IP 每日建房上限 |
| `GET_ROOM_RATE_PER_MIN` | `60` | 单 IP 每分钟房间查询上限（突发 20） |
| `WS_HANDSHAKE_RATE_PER_MIN` | `30` | 单 IP 每分钟 WS 握手上限（突发 10） |
| `AWARENESS_RATE_PER_SEC` | `25` | 单连接 Awareness 令牌桶速率（突发 40，超限静默丢弃） |
| `SYNC_RATE_PER_SEC` | `40` | 单连接 Sync 令牌桶速率（突发 100，超限 `1008` 断连） |
| `MAX_WS_BUFFERED_BYTES` | `8388608` | 单连接下行发送缓冲硬上限（8 MB，超限 `terminate()`） |

### 8.2 可观测性与运维基线
- **结构化日志（Pino JSON → stdout）**：Fastify 启用 `disableRequestLogging: true` 并通过自定义脱敏钩子记录请求；每条关键日志包含 `level`、`time`、`event`、`roomHash`（10 位加盐哈希，无明文 `roomId`）、`connId`、`durationMs`、`code`；关键事件涵盖：房间创建、WS 拒载（带拒载码）、压缩完成（含前后字节）、4 MB / 全站满态拒写、LRU 卸载、TTL 批量清理计数、背压断连、优雅停机刷盘耗时。M3 自动化校验将对容器标准输出与 Caddy 访问/错误日志执行 `grep` 核查，确保不出现明文 `roomId`。
- **宿主机备份（`deploy/backup-sqlite.sh`）**：因 `node:22-bookworm-slim` 不内置 `sqlite3` CLI，统一在 `docker-compose.yml` 中为 `app` 容器挂载备份卷（如 `./backups:/backups`），由宿主机定时任务调用 `docker exec tietie-app node /app/scripts/backup-sqlite.mjs /backups/tietie-YYYYMMDD.db`（内部使用 `better-sqlite3` 的 `.backup()` 在线一致性快照 API，不阻塞线上写入）并按日期保留最近 7 份。

---

## 9. 阶段 1 准出与后续阶段交接清单

- **阶段 1 准出确认（已签核）**：
  1. 技术选型与 4 份 ADR 结论已确认：Yjs + 自建 Fastify/`ws` 同步服务端、SQLite WAL (`better-sqlite3`)、React 19 + Vite 8 + 增量 DOM+SVG（经本机 4× CPU 本地渲染与双端同步 `p95 ≤ 200 ms` Spike 实测确认）、Caddy v2 反代（环境变量切换本地 8080 / 公网自动 HTTPS）与严格 CSP；
  2. 数据模型与并发机制已确认（§3.1 扁平化 `reactions` 与服务端建房预初始化 `meta`、§5.1 逐操作独立 `canvasUM` + 独立 `sessionUM` 逻辑栈、§5.2 `RelativePosition` 中文 IME 锚定与取消组合保护）；
  3. 协议与容错契约已确认（§4 统一 `404`/`4404`、WS 升级后业务关闭码 `4404/4409/4413/4429/4503`、16B UUID base64url 单帧 500 项选集与逐会话回放、64 KB FIFO 分片重组、`0x05 SYNC_ACK`、每批临时文档校验、4 MB / 全站 2048 MB 满态恢复与单人可恢复保护态）；
  4. 安全边界、`16 MiB` 内存共享预算、环境变量基线（§6–§8）及 §1.2 全部依赖清单均已确认审批。
- **阶段 2 范围（立即展开）**：初始化 Monorepo、依赖锁文件、`.env.example`、Docker Compose（本地 + 生产覆写）+ Caddyfile + Dockerfile + 在线备份脚本、本地 `pnpm check` + GitHub Actions 全套轻量门禁（含 `gitleaks`、Docker 构建冒烟、PR 护栏 diff 检查与 `CODEOWNERS`）及精简 `AGENTS.md`。
- **阶段 3 按 `SPEC.md` §7.2 拆解 `docs/TASKS.md`**：按 M1 → M2（P0/P1）→ M3 垂直切片落地。
