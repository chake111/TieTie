# 贴贴板（TieTie）阶段 3 任务拆解与里程碑规划（TASKS）

- **文档状态**：阶段 3 草案（待人工审阅确认）
- **规划依据**：[SPEC.md](./SPEC.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [DESIGN_TOKENS.md](./DESIGN_TOKENS.md) · [ADR-001](./adr/ADR-001-crdt-and-sync-server.md) · [ADR-002](./adr/ADR-002-storage-and-room-lifecycle.md) · [ADR-003](./adr/ADR-003-frontend-and-renderer.md) · [ADR-004](./adr/ADR-004-proxy-ratelimit-and-security.md)
- **基线起点**：阶段 2 工程基线提交 `a4c8f50`（Monorepo、严格 TS 5.9、Prettier/ESLint/Vitest、Docker Compose + Caddyfile、在线备份脚本、GitHub Actions CI、`AGENTS.md`）

---

## 1. 里程碑总览与执行顺序

默认按 [SPEC.md](./SPEC.md) §7.2 的 **M1 → M2-P0 → M2-P1 → M3** 推进。若维护者决定后移 P1，可在 P0 后安排 M3-01 至 M3-05。M3-06 的完整验收仍需画笔、批注和表情就绪。

| 里程碑 | 优先级 | 任务卡 | 核心目标 | 覆盖 AC | 依赖与部署配置变更 |
| :--- | :---: | :--- | :--- | :--- | :--- |
| **M1** | 必做 | `M1-01` – `M1-09` | 依赖/护栏衔接、共享契约、SQLite 双表落盘、WS 分片/ACK、双层 Undo、中文 IME、便签+极简连线、Playwright+容器高风险闭环 | AC-1（基础）、AC-7、AC-8、AC-9（基础）、AC-10（CSP/分片/规范化） | `M1-01` |
| **M2-P0** | 必做 | `M2-01` – `M2-05` | 在线感知与插值光标、背景分区与 7 层 Z-Order、基础图形、完整连线（反向错开/重边去重/原子删）、框选与 `Ctrl/Cmd+D` | AC-2、AC-3、AC-4（便签/图形）、AC-5（连线）、AC-6 | — |
| **M2-P1** | MVP 目标（预设裁剪线） | `M2-06` – `M2-08` | 自由画笔、批注气泡、表情回应扁平 Set 语义 | AC-4（表情）、AC-5（画笔/批注） | — |
| **M3** | 必做 | `M3-01` – `M3-06` | 入口页与最近访问、反代限流矩阵、4 MB 满态回同步、内存 LRU 与全站磁盘预算、TTL 巡检清理、全量安全/20 并发压测与 4 浏览器 IME 回归 | AC-1（完整）、AC-9（完整）、AC-10（完整） | `M3-04` |

### 阶段 4 统一执行约束（适用于全部任务卡）
1. **单卡单审阅闭环**：每张任务卡控制在单次人工可审阅范围内，独立分支或独立小粒度 Commit 落地。
2. **短计划与审阅**：按 [AI_DEV_SOP.md](./AI_DEV_SOP.md) 的阶段 4 约定对齐短计划。新增依赖或调整协议、持久化、来源信任、日志策略时，先与维护者确认。各卡按实际差异匹配 [CODEOWNERS](../.github/CODEOWNERS)，包括各包的 `*.test.*` 和 `tests/` 下的用例。
3. **测试先行与分层验证**：每张卡先按 DoD 与对应 AC 写测试，再做最小范围实现；按 `pnpm typecheck` → `pnpm lint` → `pnpm test` → `pnpm build` → 端到端/容器实测顺序验证，汇报时明确区分「仅过静态检查/单测」与「已在目标浏览器/容器实测」。
4. **规格冲突回流**：实现中如发现 [SPEC.md](./SPEC.md) 或 [ARCHITECTURE.md](./ARCHITECTURE.md) 矛盾或遗漏，立即暂停编码，先更新文档与本任务清单，再继续实现。
5. **基线回归不破坏**：服务端或静态资源托管改动后，保持 `pnpm check:code` 全绿；涉及容器路由、持久化或反代行为的任务卡须额外通过 `pnpm smoke`。

---

## 2. 里程碑 M1：核心同步、房间生命周期与高风险闭环

### M1-01：确认新增依赖并补齐前端测试与 CSP/XSS 护栏
- **目标**：按 [ARCHITECTURE.md](./ARCHITECTURE.md) §1.2 的选型补齐前端构建、Vitest 组件测试、Playwright E2E 入口和前端 Lint 规则。
- **前置依赖**：阶段 2 基线（`a4c8f50`）。
- **审批门禁**：实施前提交新增直接依赖的包名、版本、来源、许可证及所属工作区，请维护者确认。下列配套包是候选项，包括架构清单未逐包列出的 `jsdom`、`eslint-plugin-react-hooks`、Vite 插件和类型包。批准的清单外依赖先回写 §1.2，再修改包清单与锁文件。维护者已确认的版本与工作区见 [ARCHITECTURE.md §1.2](./ARCHITECTURE.md#12-核心技术栈与拟引入依赖清单已审批)。
- **预计改动范围**：
  - `package.json`（根 `devDependencies`：`@playwright/test`、`eslint-plugin-react-hooks`、`jsdom`，提供 `test:e2e` 入口）
  - `packages/shared/package.json`（`dependencies`：`yjs`、`y-protocols`、`lib0`，构建脚本使用新增的 `tsconfig.build.json` 排除 `*.test.ts`，类型检查仍覆盖测试）
  - `apps/server/package.json`（`dependencies`：`yjs`、`y-protocols`、`lib0`、`ws`；`devDependencies`：`@types/ws`）
  - `apps/web/package.json`（`dependencies`：`@tietie/shared`、`yjs`、`y-protocols`、`lib0`、`zustand`；`devDependencies`：`@vitejs/plugin-react`、`tailwindcss`、`@tailwindcss/vite`、`@testing-library/react`、`@testing-library/dom`、`@testing-library/jest-dom`；补 `dev` 脚本）
  - `apps/web/vite.config.ts`、`apps/web/tsconfig.json`（补 `DOM.Iterable`）
  - `eslint.config.mjs`（启用 `eslint-plugin-react-hooks`，禁止 `dangerouslySetInnerHTML`、`innerHTML`、`outerHTML`、`setAttribute("style", ...)`）
  - `vitest.config.ts`（区分 Node 服务端与 jsdom 前端组件测试环境）、`playwright.config.ts`
  - `pnpm-lock.yaml`
- **验收标准（DoD）**：
  1. 核对各工作区新增的直接依赖与维护者确认的清单，使用 `pnpm install --frozen-lockfile` 验证锁文件。
  2. `pnpm check:code`（格式、类型、Lint、单测、构建、密钥扫描、`pnpm audit`）全绿。
  3. 故意编写含 `innerHTML` 或 `setAttribute("style", ...)` 的临时片段验证被 ESLint 拦截后清理。
  4. `pnpm smoke` 通过，确认容器构建与 `pnpm deploy --prod` 产物正常。

---

### M1-02：实现 `@tietie/shared` 协议、Schema、Unicode 与读时规范化
- **目标**：在 `packages/shared` 落地前后端复用的纯函数与常量契约，确立二进制同步协议、白名单 Token、扁平表情键编解码、对象计数、连线去重规则与全字段读时规范化。
- **前置依赖**：`M1-01`。
- **预计改动范围**：
  - `packages/shared/src/tokens.ts`（对齐 [DESIGN_TOKENS.md](./DESIGN_TOKENS.md) 全部枚举、色值、尺寸边界、软上限与 Z-Order 常量）
  - `packages/shared/src/unicode.ts`（按码点计数与截断、`sanitizeNickname`、`normalizeTitle`、剥离 `\p{Cc}` 与双向覆写字符）
  - `packages/shared/src/protocol.ts`（帧类型 `0x01`–`0x05`、分片阈值 `60,000` / 最大载荷 `4,259,840` / 最多 `72` 片、编解码纯函数、WS Close Code 与错误码常量、16 字节 UUID 选集 base64url 编解码与 500 项编码字节验证）
  - `packages/shared/src/crdt-schema.ts`（`Y.Doc` 顶层根容器访问器、`initRoomDoc` 预初始化 `meta.schemaVersion=1` 与 `meta.title=Y.Text()`、扁平 `reactions` 键 `${elId}\u001f${emoji}\u001f${clientId}` 编解码、有效非悬挂对象计数、同向连线确定性去重规则）
  - `packages/shared/src/normalize.ts`（5 类对象与 `reactions` 的读时规范化纯函数：枚举回退、坐标/尺寸夹逼、圆形正圆约束、点集非有限过滤与 1000 点截断、非法连线端点过滤、正文硬限幅）
  - `packages/shared/src/index.ts` 及对应同目录 `*.test.ts`
- **验收标准（DoD）**：
  1. 按架构 §3.2 验证规范化。非法枚举回退，非有限坐标回退到 0，有限越界坐标夹逼到边界。画笔保留前 1000 对有效点，指向分区或缺失端点的连线标记悬挂。验证昵称和白板标题剥离控制字符与 `U+202E`，按码点截断时保留完整代理对。
  2. 单元测试覆盖二进制协议帧 `0x01`–`0x05` 往返编解码、超过 `60,000` B 分片切片与重组、500 个 UUID 选中集编码后 `≤ 16 KiB`、`roomId` 格式正则 `^[A-Za-z0-9_-]{16,64}$`。
  3. 单元测试覆盖同向重边去重（「有标签优先 + ID 字典序」）、扁平 `reactions` 并发首投合并与孤儿键过滤。
  4. `pnpm check:code` 全绿。

---

### M1-03：实现服务端 SQLite 双表迁移、双计时器落盘、兼容压缩与悬挂清理
- **目标**：演进阶段 2 的 `storage.ts`，建立符合 [ARCHITECTURE.md](./ARCHITECTURE.md) §6 的双表 SQLite 持久层、可注入时钟抽象、悬挂连线与孤儿表情清理器，以及满足 RPO ≤ 3 s 与 `SIGTERM ≤ 5 s` 的落盘与压缩状态机。
- **前置依赖**：`M1-02`。
- **预计改动范围**：
  - `apps/server/src/config.ts`（补齐 [ARCHITECTURE.md](./ARCHITECTURE.md) §8.1 全部环境变量解析与范围校验；`ROOM_IDLE_TTL_SECONDS` 仅 `NODE_ENV=test` 生效）
  - `apps/server/src/clock.ts`（`Clock` 接口、系统时钟与测试可注入时钟）
  - `apps/server/src/storage/migrations.ts`（保留 `auto_vacuum = INCREMENTAL` 首位执行，补齐 `temp_store = MEMORY`、`wal_autocheckpoint = 1000` 及 `rooms`、`room_updates` 双表与索引）
  - `apps/server/src/storage/sqlite-store.ts`（建房写入预初始化快照、查房元数据、增量追加单事务同步刷新 `storage_bytes`/`object_count`/`title`、压缩替换快照并清空 `room_updates`、读取整房快照+增量列表、WAL checkpoint、磁盘字节统计）
  - `apps/server/src/rooms/dangling-gc.ts`（在 `ORIGIN_SYSTEM_GC` 事务中清理端点无效的悬挂连线与 `elementId` 不存在的孤儿表情）
  - `apps/server/src/storage.ts`（保留兼容导出或迁移引用并同步更新 `apps/server/src/app.test.ts`）
  - 对应 `*.test.ts`
- **验收标准（DoD）**：
  1. 单测验证首次建库即启用 `auto_vacuum = 2 (INCREMENTAL)`、`journal_mode = wal`、`synchronous = 2 (FULL)`、`foreign_keys = 1`。
  2. 单测验证 `createRoom` 生成 ≥ 128 bit CSPRNG 房间 ID，预初始化快照包含 `meta.schemaVersion = 1` 与 `meta.title = Y.Text()`，双端并发写标题无 LWW 覆盖。
  3. 单测验证双计时器行为：持续每 200 ms 写入时，500 ms 防抖不会推迟 1500 ms `max-wait` 硬落盘；落盘事务同步更新 `rooms.object_count`、`rooms.storage_bytes` 与规范化截断后的 `rooms.title`。
  4. 单测验证压缩触发（增量 `≥ 50` 条或 `≥ 256 KB`）后生成的快照与压缩前状态向量兼容，离线旧端重连增量可无损合并；验证 `dangling-gc` 清理悬挂连线与孤儿表情后不误删有效对象。
  5. `pnpm check:code` 全绿。

---

### M1-04：实现服务端 `RoomManager` 与 REST 建房/查房接口
- **目标**：实现房间内存生命周期管理、每批临时 `Y.Doc` 提交前校验与 REST 房间路由，贯通「仅 `POST /api/rooms` 建房、查询不建房不续期」的生命周期契约。
- **前置依赖**：`M1-03`。
- **预计改动范围**：
  - `apps/server/src/logger.ts`（抽离加盐短哈希 `hashRoomIdForLog` 与脱敏日志辅助函数）
  - `apps/server/src/security/headers.ts`（抽离 CSP/安全头构建与 WS `Origin` 白名单精确校验纯函数）
  - `apps/server/src/rooms/room-manager.ts`（活跃房加载/复用、单同步 tick 校验加载与注册连接、每批在临时 `Y.Doc({ gc: true })` 上校验 `pendingStructs === null && pendingDs === null` 后应用至原 `room.doc`、调度双计时器落盘与压缩、连接归零时执行 `dangling-gc` + 压缩、优雅停机刷清所有脏队列与 `wal_checkpoint(TRUNCATE)`）
  - `apps/server/src/http/routes.ts`（注册 `/healthz`、`/readyz` 返回真实 `activeRooms`、`/api/config`、`POST /api/rooms`、`GET /api/rooms/:roomId` 非法格式短路 `404`、不存在/已过期返 `404` 且不建房不续期、静态资源与 SPA 回退）
  - `apps/server/src/app.ts`（装配 `RoomManager` 与路由，停机先停新连接并刷盘再关闭 SQLite）
  - 对应 `*.test.ts`
- **验收标准（DoD）**：
  1. 集成测试验证 `POST /api/rooms` 返回 `201` 与 22 位 base64url `roomId`。用注入时钟覆盖 GET 查询的三种情况：有效房返回元数据且 `last_active_at` 不变，已超 TTL 且零连接的房间在巡检前也返回 `404`，有存活连接的房间仍返回 `200`。
  2. 集成测试验证 `GET /api/rooms/nonexistent-id` 与不存在的合法格式 ID 均返回 `404 ROOM_NOT_FOUND` 且数据库行数保持不变；日志仅含 10 位 `roomHash`，不含明文 `roomId`。
  3. 分别覆盖 `pendingStructs` 与 `pendingDs` 非空的写批次。两种情况下均返回协议错误，原 `room.doc` 编码字节和待落盘队列保持拒写前的值。
  4. 单测验证优雅停机 `shutdown()` 在 5 s 内完成脏队列合批落盘并刷新 `object_count`/`storage_bytes`；`pnpm check:code` 与 `pnpm smoke` 通过。

---

### M1-05：实现服务端 WS 同步网关、分片重组、ACK 与心跳背压
- **目标**：实现 `WS /ws/:roomId` 实时二进制同步网关，落地升级前 `Origin` 校验、升级后业务关闭码（`1001/4404`）、双向 FIFO 分片、`0x05 SYNC_ACK`、Awareness 归属校验、5 s / 12 s 心跳与 8 MB 背压断连。
- **前置依赖**：`M1-04`。
- **预计改动范围**：
  - `apps/server/src/ws/chunk-reassembler.ts`（单连接最多 1 条未完成重组流、首片校验 `totalBytes ≤ 4,259,840` 与 `totalChunks ≤ 72`、同 `transferId` 顺序校验、10 s 超时释放并返回 `1008`）
  - `apps/server/src/ws/ws-gateway.ts`（挂载至 Fastify `http.Server` `upgrade` 事件、`maxPayload: 65536`、升级前 `Origin` 校验返 HTTP `403`、升级后单同步 tick 校验停机 `1001` 与房间存在性 `4404`、下发 `SESSION_READY`、`y-protocols/sync` SyncStep1/2 握手、双向 `0x01`/`0x03` FIFO 发送队列、提交后下发 `0x05 SYNC_ACK`、`0x02 AWARENESS` 16 KiB 上限与连接 `clientID` 归属绑定、新成员入房逐会话回放 Awareness、5 s ping + 单调时钟 12 s 截止时间、发送前 `ws.bufferedAmount > 8 MB` 强制 `terminate()`）
  - `apps/server/src/app.ts`（绑定 WS 网关与优雅停机时向所有连接广播 `1001 SERVER_SHUTDOWN`）
  - 对应 `*.test.ts`（真实 Node `ws` 客户端端到端测试）
- **验收标准（DoD）**：
  1. 集成测试验证非法 `Origin` 在 HTTP 升级前被拒 `403`；未知/非法格式 `roomId` 升级后立即收到 `4404 ROOM_NOT_FOUND` 且不产生房间记录；停机时在线连接收到 `1001 SERVER_SHUTDOWN`。
  2. 集成测试验证超过 `64 KB` 未分片单帧触发 `1009 PAYLOAD_TOO_LARGE`；分片传输 `> 128 KB` 首次全量快照与离线增量双向重组收敛；分片乱序、超 `72` 片、双流并发或 10 s 超时均以 `1008` 断开。
  3. 普通写批次应用到 `room.doc` 并进入待落盘队列后，发送方收到匹配的 `SYNC_ACK`，同房观察端收到更新。拒绝的批次没有 ACK 或更新广播。验证连接只能更新或移除自己的 Awareness 状态。
  4. 验证首次成功建连时写入 `has_connected = 1`，建连、合法写入及最后一个连接断开时刷新 `last_active_at`。异常静默连接在 12 s 截止后终止并广播移除，正常关闭立即清理。`pnpm check:code` 全绿。

---

### M1-06：实现前端同步客户端（分片、ACK、断线退避与离线防护）
- **目标**：实现浏览器端 `SyncClient`，管理 `Y.Doc` 同步状态机、`HANDSHAKING` 门禁、FIFO 分片发送队列、`SYNC_ACK` 追踪、带抖动指数退避重连与未同步改动 `beforeunload` 离开防护。
- **前置依赖**：`M1-02`、`M1-05`。
- **预计改动范围**：
  - `apps/web/src/sync/sync-client.ts`（状态机 `CONNECTING -> HANDSHAKING -> CONNECTED / OFFLINE / REJECTED`、`SESSION_READY` 含 `schemaVersion` 兼容校验、FIFO 队列与 `60,000` B 分片、离线累积 `> 4,259,840` B 超限触发回同步回调、`lastSentSeq`/`lastAckedSeq` 追踪与 `hasUnsyncedChanges` 计算、`beforeunload` 注册/解除、Close Code 确定分发 `1001/1006/1008/1009/4404/4409/4413/4429/4503`、500ms–8s ±25% 抖动指数退避重连）
  - `apps/web/src/sync/sync-client.test.ts`
- **验收标准（DoD）**：
  1. 单测验证 `ws.onopen` 后处于 `HANDSHAKING` 态时不提前发送离线队列，收到 `SESSION_READY` 后再启动 SyncStep1/2 与队列排空；若 `schemaVersion` 不兼容则停止写入并上报更新提示。
  2. 单测验证 `hasUnsyncedChanges` 仅在连接为 `CONNECTED`、离线队列为空且 `lastAckedSeq >= lastSentSeq` 时清零并解除 `beforeunload`。
  3. 单测验证收到 `4404`/`4409`/`4429`/`1008`/`1009` 停止自动重连，收到 `1001`/`1006` 按带抖动指数退避重连；验证大载荷 `> 60,000 B` 按序分片不与后续 `0x01` 交错。
  4. `pnpm check:code` 全绿。

---

### M1-07：实现前端双层个人隔离 `UndoController` 与中文 IME 协同文本编辑器
- **目标**：按 [ARCHITECTURE.md](./ARCHITECTURE.md) §5.1–§5.2 实现前端两大高风险并发子系统：基于纯公开 Yjs API 的个人双层撤销控制器，以及基于 `Y.RelativePosition` 锚定的中文 IME 纯文本编辑器。
- **前置依赖**：`M1-02`。
- **审阅顺序**：先用独立提交交付撤销控制器和 AC-7 单测，再接入文本编辑器并运行 AC-8。两步都通过后，M1-08 接入画布。
- **预计改动范围**：
  - `apps/web/src/sync/undo-controller.ts`（`CANVAS_SCOPE` 排除 `yReactions`、单次画布操作独立 `canvasUM` + 唯一 `canvas-op-${seq}` + 提交后 `removeTrackedOrigin`、编辑会话独立 `sessionUM` + 唯一 `text-sess-${seq}` + 净零改动判定、最多 100 步 `historyUndo`/`historyRedo`、丢弃/淘汰仅调 `um.destroy()` 不跨实例 `um.clear()`、目标远程删除强制丢弃与静默跳过）
  - `apps/web/src/canvas/PlainCollaborativeTextEditor.tsx`（`contenteditable` 纯文本绑定、`paste` 强制纯文本清洗、`beforeinput` 阻断富文本命令、`compositionstart` 按选区方向创建 `RelativePosition`、组合期冻结 DOM 回写且不截断字符上限、`compositionend` 兼容 Safari 延迟提交与取消组合保护、码点软上限仅截断本次溢出尾部并提示、非组合态最小公共前后缀 Diff 与选区保持、编辑态内 `Ctrl/Cmd+Z/Y` 路由至当前 `sessionUM` 且禁用画布快捷键）
  - `apps/web/src/sync/undo-controller.test.ts`
  - `apps/web/src/canvas/PlainCollaborativeTextEditor.test.tsx`
- **验收标准（DoD）**：
  1. 单测覆盖 AC-7 全部场景：双端并发编辑收敛 `1ABC2`、退出再进入输入 `X` 后连续 2 次会话撤销止于 `1ABC2`、净零编辑（输入后跨 500 ms 删除）不入画布栈、交错撤销重做（改色→改字→新建→远端删新建→依次撤字/撤色→反序重做）、节点删除与连线单步恢复、恢复后继续撤销先前文本与颜色、目标被远端删除时安全退出不复活。
  2. 单测覆盖 AC-8 逻辑：组合输入选区替换期间远端前插/后插/删除目标字符均按 `RelativePosition` 无损合并；取消组合输入后文本收敛为 `aXb` 且历史栈长度不变；粘贴含 `<script>` 与内联 `style` 的 HTML 仅落盘纯文本。
  3. `pnpm check:code` 全绿。

---

### M1-08：实现基础无限画布、便签、极简双便签连线与最小房间闭环
- **目标**：构建严格 CSP 兼容的静态样式体系、本地状态库、无限画布视口控制器、便签与极简双便签箭头连线，打通「建房 → 进入房间 → 协作编辑便签/连线 → 离线/撤销」的端到端可用页面。
- **前置依赖**：`M1-06`、`M1-07`。
- **预计改动范围**：
  - `apps/web/src/styles/tokens.css` 与 `apps/web/src/styles/index.css`（Tailwind v4 导入 + [DESIGN_TOKENS.md](./DESIGN_TOKENS.md) 静态 CSS 类、本地字体栈、零内联 `style="..."`）
  - `apps/web/src/store/ui-store.ts`（工具、选中集、视口态、连接状态、满态/过期提示横幅、Toast）
  - `apps/web/src/store/identity-store.ts`（持久本地 `clientId`、随机默认昵称与白名单头像色、最近访问列表读写、隐私模式降级内存态）
  - `apps/web/src/canvas/ViewportController.ts`（滚轮中心缩放 `25%–250%`、抓手/`Space`/中键平移、Auto-Fit `[25%, 100%]`、微点阵更新、仅平移/缩放期间临时设 `.world-layer` `will-change: transform` 并在静止 150 ms 后移除）
  - `apps/web/src/canvas/CanvasStage.tsx`（7 层容器骨架、共享 `ResizeObserver` 记录便签渲染高度）
  - `apps/web/src/canvas/layers/ElementsLayer.tsx`（便签 `React.memo` 组件：拖拽 DOM ref 预览 + `pointerup` 单次提交、`min-height` 自动长高不写回 Yjs、4 角点缩放、双击编辑、左下角作者署名）
  - `apps/web/src/canvas/layers/ArrowsLayer.tsx`（M1 极简双便签连线绘制、端点实时吸附与节点删除级联单步 Undo）
  - `apps/web/src/components/TopBar.tsx`、`BottomToolbar.tsx`、`StatusBanner.tsx`、`Toast.tsx`（极简 M1 版：标题编辑、连接态指示、工具切换与撤销/重做、离线横幅）
  - `apps/web/src/components/QuickActionBar.tsx`（先提供便签换色入口，供 M1-09 从界面验证交错撤销）
  - `apps/web/src/pages/RoomPage.tsx`、`NotFoundPage.tsx`（基础版）、`HomePage.tsx`（M1 最小建房入口）与 `apps/web/src/App.tsx`、`main.tsx`
- **验收标准（DoD）**：
  1. 生产构建（`pnpm build`）输出静态外链 CSS，浏览器在严格 CSP（`style-src 'self'; style-src-attr 'none'`）下打开与编辑便签/连线产生 `0` 条 `securitypolicyviolation` 和控制台未捕获错误。
  2. 便签输入长文本后视觉自动撑高，观察 Yjs `elements[id].get('h')` 保持不变（不写回共享文档）。
  3. 拖拽便签期间只更新目标 DOM ref 与关联连线，仅在 `pointerup` 提交 1 次 `ORIGIN_CANVAS` 事务，单次 `Ctrl/Cmd+Z` 恢复原位。
  4. 新建入口使用共享的有效对象计数。已有 499 个对象时可新增 1 个，到 500 时提示上限。两端离线并发新建后，保留合并出的全部对象，直到数量降至 500 以下才恢复新增。后续对象工具和复制动作复用此判断。
  5. `pnpm check:code` 全绿。

---

### M1-09：建立 Playwright 双端与容器自动化套件，打穿 M1 高风险验收
- **目标**：在真实桌面浏览器（Chromium + Playwright 双上下文）与真实 Docker Compose 容器中自动化验证 M1 全部高风险闭环，锁定回归防线。
- **前置依赖**：`M1-08`。
- **预计改动范围**：
  - `tests/e2e/helpers/`（参考 `scripts/smoke.mjs` 为容器测试分配独立 Compose 项目与临时卷；同一项目的重启、停机和强杀用例串行执行，结束后清理该项目；封装浏览器双上下文与 CSP 违规监听）
  - `tests/e2e/m1-room-lifecycle.spec.ts`（AC-1 基础：新建纯净空白画布、三路径拒绝不存在房间不建房、严格 CSP `0` 违规）
  - `tests/e2e/m1-sync-undo-ime.spec.ts`（AC-7 全部场景含交错撤销与远程删编辑目标、AC-8 CDP `Input.imeSetComposition` / `Input.insertText` 并发中文 IME 与取消组合 `aXb`）
  - `tests/e2e/m1-offline-durability-chunk.spec.ts`（AC-9 同标签页断网+`beforeunload`+重连合并、在线重启退避重连、全员关闭 `SIGTERM ≤ 5s` 零丢失、持续 10s 每秒写+`SYNC_ACK`+`SIGKILL`+关客户端验证 `RPO ≤ 3s`、以及 `> 64 KB` 首次快照与离线增量双向分片收敛）
- **验收标准（DoD）**：
  1. 在真实 Docker Compose 环境用 M1-01 的 `pnpm test:e2e` 入口执行上述套件。持久化断言从重启后的全新浏览器上下文读取结果，硬杀用例以客户端收到 ACK 的时刻确定须保留的序号。
  2. M1 验收结论与实测数据（`SIGTERM` 耗时、`SIGKILL` RPO 确认序号、CSP 违规数）在提交记录或验证汇报中明确记录。
  3. `pnpm check`（含 `pnpm smoke`）全绿。

---

## 3. 里程碑 M2：完整画布对象闭环

> 按 [SPEC.md](./SPEC.md) §7.2 分两档推进：**P0 为核心白板结构**，**P1 同属 MVP 目标并作为排期承压时的预设优先裁剪线**。

### M2-P0：核心白板结构

#### M2-01：实现在线感知（Awareness）、访客昵称、插值光标与多会话离场清理
- **目标**：补齐真实多人在线协作感知闭环，包括顶部在线头像组、昵称修改、10–15 Hz 光标/可选拖拽预览节流、60 fps 插值渲染、远端选中描边（500 项单帧 ≤ 16 KiB）与邀请协作复制。
- **前置依赖**：`M1-09`。
- **预计改动范围**：
  - `apps/web/src/sync/awareness.ts`（10–15 Hz 节流上报光标与拖拽偏移、16 字节 UUID base64url 选中集编解码上限 500 项、访客昵称消毒与头像色同步、远端状态订阅）
  - `apps/web/src/canvas/CursorOverlay.ts`（独立 rAF 线性插值驱动 `.remote-cursor` DOM ref，绕过 React 重渲染）
  - `apps/web/src/components/TopBar.tsx`（真实在线会话头像组与 `+N` 折叠、昵称编辑弹窗/输入框、邀请协作 Clipboard API 与非安全上下文降级手动复制提示）
  - `apps/web/src/canvas/layers/ElementsLayer.tsx`（渲染远端选中专属颜色描边高亮）
  - 对应单测与 `tests/e2e/m2-awareness.spec.ts`
- **验收标准（DoD）**：
  1. Playwright 实测通过 **AC-2**：双浏览器 + 同浏览器双标签页（3 个独立会话）头像实时显示与昵称更新；单标签页关闭后另一会话仍可见且被关会话 `≤ 2 s` 内消失；在不同心跳相位阻断网络后 `≤ 15 s` 内移除。
  2. 用 500 个便签 ID 构造选中状态，经真实 WS 验证单条 Awareness 帧 `≤ 16,384` B，在线成员和新成员收到相同的完整集合。M2-05 接上全选快捷键后复测描边。
  3. 昵称含控制字符与 `U+202E` 经消毒后展示，`pnpm check:code` 全绿。

---

#### M2-02：实现背景分区（Zone）防误触、穿透交互与 7 层 Z-Order
- **目标**：实现背景分区完整交互与全画布 7 层确定性叠放秩序。
- **前置依赖**：`M1-09`。
- **预计改动范围**：
  - `apps/web/src/canvas/layers/ZonesLayer.tsx`（分区 `React.memo` 组件、仅顶部标题栏与外框 12px 命中热区、内部空白 `pointer-events: none` 穿透至画布、标题双击协同编辑、拖拽移动与 4 角点缩放、新建与选中永久置底于 `z-index: 10`）
  - `apps/web/src/components/QuickActionBar.tsx`（分区快捷条：5 种白名单配色切换、删除）
  - `apps/web/src/canvas/CanvasStage.tsx`（按 [DESIGN_TOKENS.md](./DESIGN_TOKENS.md) §4 固化 7 层顺序，分区与便签/图形层内按 `(zIndex, id)` 排序，其余层按表中各自的规则渲染；`F` 创建后切回 `V`）
  - 对应单测与 `tests/e2e/m2-zones.spec.ts`
- **验收标准（DoD）**：
  1. 用分区和两张便签验证 AC-3 的命中与层级：在分区内部空白处用抓手拖动可平移画布；拖动标题只移动分区，便签位置保持不变；新建或选中分区后便签和连线仍在其上方。框选与键盘全选由 M2-05 验收。
  2. `pnpm check:code` 全绿。

---

#### M2-03：实现基础图形（Rect / Circle）与便签/图形快捷条闭环
- **目标**：实现矩形与圆形对象、正圆等比缩放、200 字符裁剪溢出指示与便签/图形统一悬浮快捷条。
- **前置依赖**：`M2-02`。
- **预计改动范围**：
  - `apps/web/src/canvas/layers/ElementsLayer.tsx`（扩展支持 `rect` 与 `circle`；圆形拖拽缩放锁定 `w === h` 并夹逼 `[72, 600]`；非编辑态超尺寸文本内部裁剪并展示溢出指示，双击进入编辑态查看与编辑全文；200 字符码点软上限）
  - `apps/web/src/components/QuickActionBar.tsx`（扩展 M1 便签换色入口，支持便签 4 色、图形 5 色、字号 `sm/md/lg` 与删除。复制按钮随 M2-05 接入）
  - `apps/web/src/components/BottomToolbar.tsx`（`N`/`R`/`O` 创建后自动切回选择工具 `V`）
  - 对应单测与 `tests/e2e/m2-shapes.spec.ts`
- **验收标准（DoD）**：
  1. Playwright 实测通过 **AC-4**（便签与图形部分）：便签自动长高不写回共享文档；圆形任意角点缩放保持正圆；图形正文 200 字符软上限生效，非编辑态裁剪显示溢出指示、双击编辑态可见全文。
  2. 换色与字号修改各自记为 1 步个人 Undo，并发改色与拖拽互不覆盖；`pnpm check:code` 全绿。

---

#### M2-04：实现完整动态连线（反向错开、同向重边去重与单步原子删除）
- **目标**：完善 M1 极简连线，实现双层 SVG 分层（底层连线路径 `z-20` + 上层箭头端头 `z-40` + 共享 4 色 `<marker>` 池）、中点协同标签层（`z-50`）、反向错开与并发同向重边去重及原子删除。
- **前置依赖**：`M2-03`。
- **预计改动范围**：
  - `apps/web/src/canvas/layers/ArrowsBottomSvg.tsx`（贝塞尔曲线计算、零距离 `< 1px` 重叠保护、双向 `A->B`/`B->A` 最小 `24px` 法向错开、命中透明宽路径、`solid`/`dashed` 线型）
  - `apps/web/src/canvas/layers/TopSvg.tsx`（共享 4 色 `<marker>` 池与箭头端头渲染）
  - `apps/web/src/canvas/layers/LabelsLayer.tsx`（贝塞尔 `t = 0.5` 中点标签显示与协同编辑，软上限 100 码点）
  - `apps/web/src/components/QuickActionBar.tsx`（连线快捷条：4 色切换、实线/虚线、编辑标签、删除）
  - `apps/web/src/canvas/CanvasStage.tsx`（`L` 连线创建完成后切回 `V`、`Esc` 取消半途连线、UI 拦截自连与已知同向重边、删除可见连线时单步事务移除该方向全部重边）
  - 对应单测与 `tests/e2e/m2-arrows.spec.ts`
- **验收标准（DoD）**：
  1. Playwright 实测通过 **AC-5（连线部分）**：`N1 -> N2` 与 `N2 -> N1` 共存且视觉错开、实时吸附；自连与已知同向重边被 UI 拦截；并发创建同向重边后两端确定性展示 1 条，删除后两端均显示 0 条，撤销后重新收敛为 1 条。
  2. 两节点完全重叠时 SVG 路径无 `NaN` 且无控制台错误；`pnpm check:code` 全绿。

---

#### M2-05：实现框选多选、批量拖拽、`Ctrl/Cmd+A` 与 `Ctrl/Cmd+D` 复制语义
- **目标**：实现上层对象多选、批量拖拽、批量删除与符合 [SPEC.md](./SPEC.md) §2.4 语义的副本复制。
- **前置依赖**：`M2-01`、`M2-04`。
- **预计改动范围**：
  - `apps/web/src/canvas/MarqueeController.ts`（在画布空白及分区穿透区拖拽选框、相交命中检测仅限上层对象排除分区、选框叠加层 `z-70`）
  - `apps/web/src/canvas/CanvasStage.tsx`（`Shift` 点击增减上层选中、`Ctrl/Cmd+A` 全选上层排除分区、多选整体拖拽与关联连线实时重绘及 `pointerup` 单步提交、批量 `Delete`/`Backspace` 级联删连线）
  - `apps/web/src/sync/duplicate.ts`（单个 `ORIGIN_CANVAS` 事务：坐标 `(+24, +24)` 夹逼、生成 `oldId -> newId`、仅复制双端点均在选中集内的去重可见连线并重定向、更新作者为当前访客、不复制表情、超 500 软上限拦截提示、选中切换至新副本）
  - `apps/web/src/components/QuickActionBar.tsx`（便签与图形的复制按钮复用键盘复制动作）
  - 对应单测与 `tests/e2e/m2-selection-duplicate.spec.ts`
- **验收标准（DoD）**：
  1. 完成 AC-3 的选择场景：分区内框选、`Shift` 加选和 `Ctrl/Cmd+A` 均排除分区。另在有 500 张便签的房间使用全选快捷键，在线成员及随后加入的成员均看到完整的 500 项描边。
  2. 验证 AC-6 的 P0 场景：框选分区内两张便签，移动时连线跟随。`Ctrl/Cmd+D` 复制两张便签，重定向内部连线，排除指向分区外图形的连线。仅剩两个对象名额时，该操作应整批拦截。另测快捷条复制单个对象并选中新副本。批量删除级联清理连线，分区原位不动。
  3. 批量移动、复制、删除各自以 1 步 `Ctrl/Cmd+Z` 完整撤销；`pnpm check:code` 全绿。

---

### M2-P1：富协作表达（MVP 目标，预设排期优先裁剪线）

#### M2-06：实现自由画笔（Pen）抽稀绘制与选择/移动/删除
- **目标**：在 `TopSvg`（`z-40`）实现 4 色自由画笔绘制、距离抽稀、1000 点截断收尾以及统一由选择工具管理的移动与删除。
- **前置依赖**：`M2-05`。
- **预计改动范围**：
  - `apps/web/src/canvas/PenController.ts`（`P` 快捷键连续绘制不自动复位直至切换或 `Esc`、世界距离 `≥ 2.5px` 抽稀、达 1000 点自动收尾并轻提示、按相对原点 `(x, y)` 写入 `yStrokes`）
  - `apps/web/src/canvas/layers/TopSvg.tsx`（笔迹平滑曲线渲染、命中区域、框选与多选集成、拖拽仅改标量 `x/y` 不重写 `points` 数组）
  - `apps/web/src/components/BottomToolbar.tsx`（画笔工具与 4 色选择条）
  - 对应单测与 `tests/e2e/m2-pen.spec.ts`
- **验收标准（DoD）**：
  1. Playwright 实测通过 **AC-5（画笔部分）** 与 **AC-6（含画笔框选复制删除）**：绘制笔迹同步至对端、画笔图层覆盖在便签/图形上方、选择工具与框选可整体拖动与 `Delete` 删除。
  2. 单测验证连续生成 1500 个采样点时自动截断为 `≤ 1000` 点并触发提示；`pnpm check:code` 全绿。

---

#### M2-07：实现批注气泡（Comment）本地草稿、纯文本 `@xxx` 高亮与本地折叠
- **目标**：在 `CommentsLayer`（`z-60` 顶层）实现批注气泡，确保空批注不污染撤销栈、展开/折叠态本地隔离且 `@xxx` 高亮无 XSS 风险。
- **前置依赖**：`M2-05`。
- **预计改动范围**：
  - `apps/web/src/canvas/layers/CommentsLayer.tsx`（本地草稿态气泡：未输入非空白文本按 `Esc`/失焦直接销毁不入 `Y.Doc` 与撤销栈；正式提交后支持拖拽、双击再编辑、删除、2000 字符软上限；`@xxx` 拆分为纯文本片段数组渲染高亮）
  - `apps/web/src/store/ui-store.ts`（维护 `collapsedCommentIds: Set<string>` 纯本地折叠态）
  - `apps/web/src/canvas/CanvasStage.tsx`（`C` 工具放置完成后自动切回 `V`）
  - 对应单测与 `tests/e2e/m2-comments.spec.ts`
- **验收标准（DoD）**：
  1. Playwright 实测通过 **AC-5（批注部分）**：空批注按 `Esc` 丢弃且不入撤销栈；有效批注 `@小王 测试` 纯文本高亮（注入 `<img onerror=...>` 按字面文本渲染）；A 折叠为头像图钉不影响 B 的展开态；新增与删除同步生效。
  2. `pnpm check:code` 全绿。

---

#### M2-08：实现表情回应（Reactions）顶层扁平 Set 语义与飘浮动效
- **目标**：实现 5 种白名单表情的并发无丢票回应与本地短时飘浮动效，保持与 `UndoManager` 完全隔离。
- **前置依赖**：`M2-06`（含 M2-05 的复制操作，供完整 AC-6 用例使用）。
- **预计改动范围**：
  - `apps/web/src/sync/reactions-index.ts`（监听顶层 `yReactions` 维护本地内存索引 `Map<elementId, Map<emoji, Set<clientId>>>`，写入事务使用 `ORIGIN_REACTION`）
  - `apps/web/src/components/QuickActionBar.tsx`（便签/图形快捷条添加 5 种白名单表情）
  - `apps/web/src/canvas/layers/ElementsLayer.tsx`（卡片底部表情胶囊计数与点击幂等切换、新增时在 `z-70` 触发 1.3 s 本地飘浮淡出动效）
  - 对应单测与 `tests/e2e/m2-reactions.spec.ts`
- **验收标准（DoD）**：
  1. Playwright 实测通过 **AC-4（表情闭环）**：双端并发首次点击同一便签 `🔥` 后计数收敛为 `2`；`Ctrl/Cmd+Z` 不撤销表情；再次点击 `🔥` 计数降为 `1`；两人均移出后胶囊消失。
  2. 按 AC-6 完整场景框选两张便签及一条笔迹，其中一张便签带表情。移动、复制并删除原选区后，核对三个副本的位置、内部连线的端点、具名对象的作者及空表情集合，分区和外部图形保留原位。`pnpm check:code` 全绿。

---

## 4. 里程碑 M3：入口页、全局护栏、满态恢复与全量验收收尾

### M3-01：实现入口页（`/`）、最近访问列表、完整 `NotFoundPage` 与动态 TTL 提示
- **目标**：完善正式版入口页、过期策略动态展示、最近访问列表管理与快捷键说明浮层，收尾 AC-1。
- **前置依赖**：`M1-09`（可与 M2 后期并行或顺接 M2）。
- **预计改动范围**：
  - `apps/web/src/pages/HomePage.tsx`（「新建白板」、粘贴完整链接或输入房间 ID 加入、「最近访问白板」展示标题/房间 ID/最近访问时间与移除条目、基于 `GET /api/config` 动态展示 `ROOM_IDLE_TTL_DAYS` 及 `0` 时关闭自动清理说明）
  - `apps/web/src/pages/NotFoundPage.tsx`（「房间不存在或已过期」提示、返回入口页、新建白板、命中本地最近列表时显示「从最近访问列表移除」）
  - `apps/web/src/components/TopBar.tsx`（左侧返回入口页按钮、房间信息过期策略轻提示）
  - `apps/web/src/components/ShortcutsModal.tsx`（右下角控制条快捷键说明浮层）
  - `tests/e2e/m3-home-and-notfound.spec.ts`
- **验收标准（DoD）**：
  1. Playwright 实测通过 **AC-1 完整闭环**：新建白板无原型演示内容，返回 `/` 后出现在最近访问列表；动态展示配置的 TTL 天数，并在 `ROOM_IDLE_TTL_DAYS=0` 容器配置下显示「当前实例已关闭自动过期清理」。
  2. 访问不存在或已清理房间时，若该 ID 位于本地最近列表则提供移除按钮，点击后从列表删除。
  3. 模拟禁用 `localStorage` 时入口与房间页不崩溃，降级会话内存态；`pnpm check:code` 全绿。

---

### M3-02：实现反代源 IP 归一（IPv6 `/64`）、全量限流矩阵与连接数硬上限
- **目标**：落地 [ADR-004](./adr/ADR-004-proxy-ratelimit-and-security.md) §2–§3 全部反滥用与连接护栏，确保前端展示对应拒绝原因且停止无效重连。
- **前置依赖**：`M1-08`（含 WS 网关与前端状态横幅）。
- **预计改动范围**：
  - `apps/server/src/security/ip-key.ts`（校验直连 TCP 地址是否命中 `TRUSTED_PROXY_CIDRS`，仅可信反代读取 `X-Real-IP`，还原 `::ffff:` 映射地址，IPv6 按 `/64` 前缀归一）
  - `apps/server/src/security/rate-limiter.ts`（建房 10/min & 60/day 双层滑动窗口返 `429` + `Retry-After`、查房 60/min 突发 20 返 `429`、WS 握手 30/min 突发 10 升级前返 `429`、单 IP 跨房全局 32 / 单房 8 升级后返 `4429`、单房 40 升级后返 `4409`、单连接 Awareness 25/s 突发 40 静默丢弃、Sync 40/s 突发 100 返 `1008` 断连）
  - `apps/server/src/http/routes.ts`、`apps/server/src/ws/ws-gateway.ts`（按 [ARCHITECTURE.md](./ARCHITECTURE.md) §4.2 严格顺序接入全部门禁）
  - `apps/web/src/components/StatusBanner.tsx`（准确展示 `4409`「房间人数已满」、`4429`「当前设备连接数过多」、`1008`/`1009` 异常提示）
  - 对应单测与集成测试
- **验收标准（DoD）**：
  1. 单测验证不可信来源伪造 `X-Real-IP` 被忽略；同 `/64` 前缀不同 IPv6 地址共享同一限流键。
  2. 集成测试验证超频建房返 `429` 与 `Retry-After`；同 IP 第 9 连接返 `4429 IP_ROOM_CONN_LIMIT`；跨房第 33 连接返 `4429 IP_GLOBAL_CONN_LIMIT`；5 个 IP 各 8 连接后第 6 个 IP 第 41 连接返 `4409 ROOM_FULL`；Awareness 超频静默丢弃不断连，Sync 超频以 `1008 RATE_LIMITED` 断连。
  3. 分开测试建房日限额、查房频控和升级前的握手频控，断言 HTTP `429`。连接数用例给握手桶留出补充时间，验证各自的 WS 关闭码。关闭连接后复测名额释放。`pnpm check:code` 全绿。

---

### M3-03：实现单房 4 MB 满态影子拒写、`4413` 重建回同步与单人删除恢复
- **目标**：实现单房 4 MB 存储硬上限的完整前后端闭环，确保拒写不污染服务端状态、三端视图一致、发送端超限走同一回同步路径，且单人房间可通过删除对象释放空间后恢复可写。
- **前置依赖**：`M1-06`、`M1-08`、`M3-02`。
- **预计改动范围**：
  - `apps/server/src/rooms/room-manager.ts`（维护 `lastCompactBytes + bytesSinceCompact`，逼近 3.9 MB 时压缩校准，在临时文档上测算候选快照体积。超 4 MB 时保留原文档、置 `rooms.is_full = 1` 并停收该连接后续帧。满态仅放行经校验能缩小快照的删除。快照回落至 3.8 MB 以下且全站预算充足时清除 `is_full` 并广播 `ROOM_WRITABLE`。全站预算由 M3-04 接入。）
  - `apps/server/src/ws/ws-gateway.ts`（广播 `0x04 CTRL ROOM_STORAGE_FULL` / `ROOM_WRITABLE`、以 `4413` 关断被拒连接、支持「重新检查」按当前压缩体积重判）
  - `apps/web/src/sync/sync-client.ts`、`apps/web/src/pages/RoomPage.tsx`、`apps/web/src/components/StatusBanner.tsx`（收到 `4413` 或本地离线单批超 `4,259,840 B` 时：提示本批未保存、解除对应 `beforeunload`、销毁脏 `Y.Doc`、以新随机 `clientID` 重连拉取权威快照；满额只读保护态禁止新建/输入/绘制/复制/拖拽修改、仅保留删除对象与「重新检查」按钮）
  - 对应单测与 `tests/e2e/m3-storage-full.spec.ts`
- **验收标准（DoD）**：
  1. 集成测试验证普通房与近 4 MB 临界容量房拒写前后服务端权威快照字节完全一致。
  2. Playwright 实测通过 **AC-10（4 MB 满态场景）**：A 离线新增 `N_overflow` 重连超限被拒后，A 提示未保存、不再显示 `N_overflow`，对比 A、B 与新标签页 C 画布状态完全一致；单人房间删除部分对象回落 `< 3.8 MB` 后自动收到 `ROOM_WRITABLE` 恢复正常编辑；客户端离线累积单批超 `4,259,840 B` 同样干净回同步至服务端状态。
  3. `pnpm check:code` 全绿。

---

### M3-04：实现内存双上限 LRU 淘汰（`4503`）与全站 `5000` 房 / `2048 MB` 磁盘预算及回收
- **目标**：落地单机内存活跃双上限（`200` 房 + `16 MiB` 共享编码预算与校验副本预留）和全站磁盘双路径护栏（建房与写入双校验 + `64 MiB` WAL 预留 + 先提交 SQLite 再 `checkpoint`/`incremental_vacuum`/`checkpoint` 缩容回收）。
- **前置依赖**：`M3-03`、`M3-01`（建房容量提示）。
- **审阅顺序**：先单独验证内存预算和 `4503` 重试，再审阅全站磁盘事务和 `4413` 回同步。两组用例分别使用可调小的预算触发边界。
- **审批门禁**：**需维护者确认**（向 `deploy/docker-compose.yml` 的 `app` 服务补充 [ADR-002](./adr/ADR-002-storage-and-room-lifecycle.md) §3.3 要求的 `NODE_OPTIONS=--max-old-space-size=1536`）。
- **预计改动范围**：
  - `apps/server/src/rooms/room-manager.ts`（零连接房间闲置 60 s 后卸载。加载和写入时为增长及最大驻留房的一份校验副本预留预算，全进程串行分配副本。淘汰闲置房后预算仍不足时返回 `4503 SERVER_BUSY`。）
  - 按 `db + wal + shm + pending + WAL_RESERVE` 核算磁盘用量。到普通写入水位时，串行处理经校验可缩小快照的删除。确认物理余量足以容纳快照替换事务及 WAL 后，原子提交快照、计数和增量清理。提交成功即可更新原 `room.doc`、广播并 ACK。随后执行 `checkpoint → incremental_vacuum → checkpoint`，按实测文件大小决定何时恢复普通写入。
  - `apps/server/src/http/routes.ts`（建房校验 `totalRooms < MAX_TOTAL_ROOMS` 与全站剩余预算，超限返 `503 STORAGE_CAPACITY_EXCEEDED` 且不删旧房）
  - `apps/server/src/ws/ws-gateway.ts`、`apps/web/src/sync/sync-client.ts`、`apps/web/src/components/StatusBanner.tsx`（已有房间扩容触达全站水位时，复用 M3-03 的回同步流程并显示全站容量提示：服务端发 `STORAGE_CAPACITY_EXCEEDED` 控制帧，以 `4413` 关闭写入方连接。`4503 SERVER_BUSY` 则保留本地文档、待确认改动与离页保护，提供手动重试。入口页处理建房 `503`。）
  - `deploy/docker-compose.yml`（确认后补充 `NODE_OPTIONS=--max-old-space-size=1536`）
  - 对应单测与集成测试
- **验收标准（DoD）**：
  1. 单测与集成测试验证内存房间数与编码字节双上限优先淘汰闲置零连接房，全为在线房且预算不足时返 `4503` 而不覆盖已有房，客户端保留未确认改动并可重试成功。
  2. 集成测试验证总房数触达 `MAX_TOTAL_ROOMS` 或总磁盘触达 `MAX_STORAGE_MB` 时建房返 `503` 且既有房间完好；已有房间达全站普通写入水位后拒绝扩容写入，仅放行缩容删除，完成 `checkpoint`/`incremental_vacuum`/`checkpoint` 回收并重启后数据一致且恢复普通写入。
  3. 分别模拟预留空间不足、SQLite 事务回滚和提交后 checkpoint 暂未完成。前两种情况保留原快照、队列与内存状态，观察端没有收到更新，写入方没有收到 ACK。第三种情况按已提交的删除恢复，维持写入限制并重试回收；重启后删除仍生效，实测磁盘预算充足才恢复普通写入。`pnpm check` 全绿。

---

### M3-05：实现闲置与空房短 TTL 巡检清理及离线撞过期房间只读视图
- **目标**：落地后台 TTL 巡检器与前端离线重连撞上已清理房间的本地只读保护视图，完成 AC-9 全部验收条件。
- **前置依赖**：`M3-04`、`M3-01`。
- **预计改动范围**：
  - `apps/server/src/rooms/ttl-sweeper.ts`（定时按 `SWEEPER_INTERVAL_MS` 巡检；`ROOM_IDLE_TTL_DAYS=0` 且无测试态 `ROOM_IDLE_TTL_SECONDS` 时关闭；豁免并批量续期 `connections.size > 0` 的活跃房 `last_active_at`；按 `EMPTY_ROOM_TTL_HOURS` 清理 `has_connected = 0 OR object_count = 0` 空房、按 `ROOM_IDLE_TTL_DAYS` 清理常规闲置房；单同步 tick 取消待落盘定时器 → 移出内存 → SQLite 删行 → 按需 `PRAGMA incremental_vacuum(256)`）
  - `apps/server/src/app.ts`（启动与停机挂载 `TtlSweeper`）
  - `apps/web/src/pages/RoomPage.tsx`、`apps/web/src/components/StatusBanner.tsx`（已加载画布离线重连收到 `4404` 时停止重连、切入本地只读视图禁止编辑/新建、保持正文可选中复制、弹出过期提示及返回入口页/新建白板入口）
  - 对应单测与 `tests/e2e/m3-ttl-and-expired.spec.ts`
- **验收标准（DoD）**：
  1. Playwright + 容器测试通过 **AC-9（TTL 场景）**：启用 `ROOM_IDLE_TTL_SECONDS` 后，`R_idle` 被清理、A 重连收到 `4404` 停止重连并保留本地画布只读视图供复制文本；`R_live` 因存活 WS 连接豁免清理且 `GET /api/rooms/:id` 仍返回 `200`。
  2. 容器测试通过 **AC-9 补充边界**：新房写入首张便签增量落盘后、压缩前 `SIGKILL`，重启后无人访问并超过空房 TTL 巡检，打开原链接仍能读到该便签（`object_count` 已在增量落盘同步更新）。
  3. `pnpm check:code` 全绿。

---

### M3-06：全量安全/日志验收、多 IP 20 并发压测、2 GiB 容器校准与跨浏览器回归（AC-10 封板）
- **目标**：执行全量安全攻防测试、全链路日志明文 `roomId` 核查、标准 500 对象 + 20 并发性能基线压测、2 GiB 容器内存预算校准，并沉淀 4 浏览器中文 IME 人工回归记录，完成 MVP 准出。
- **前置依赖**：`M2-07`、`M2-08`（含画笔、表情及其 P0 前置卡）和 `M3-01` 至 `M3-05`。P1 延期时可先跑已实现功能的回归，记录待验条目；补齐 P1 并完成以下用例后再签核完整 MVP。
- **预计改动范围**：
  - `tests/e2e/m3-security-and-logs.spec.ts`（AC-10 XSS/富文本粘贴/伪造非法 CRDT 字段与非法端点连线/非法 `Origin` 握手/响应头 `Referrer-Policy` 与严格 CSP 细则/未分片 `> 64 KB` 帧 `1009`/触发上游 502 后对 app stdout 与 Caddy `access.json`/`runtime.json` 执行明文 `roomId` `grep` 核查）
  - `tests/e2e/m3-perf-and-load.spec.ts`（构建标准 500 对象基准集：10 分区 + 220 约 80 字便签 + 100 矩形/圆形 + 100 连线 + 40 条 150–300 点画笔 + 30 批注；多来源 IP 建立 20 并发连接采集 `≥ 300` 帧交互单帧耗时、`≥ 100` 次对象与光标同步延迟、`≥ 10` 次冷启动首屏；验证 5 IP × 8 连接后第 6 IP 第 41 连接 `4409`；2 GiB 容器冷加载/在线增长/校验副本峰值 RSS 与 V8 堆采样）
  - `docs/VERIFY_CHECKLIST.md`（记录自动化压测数据、2 GiB 容器内存校准结论、Docker 源 IP 保真核查结果与 Chrome / Edge / Firefox / Safari 最新稳定版系统中文 IME 人工回归清单）
- **验收标准（DoD）**：
  1. 安全与日志套件全绿，app 与 Caddy 全部日志中不存在明文 `roomId`。
  2. 按 SPEC §4.2 在至少 3 个来源 IP 上建立 20 个连接，每 IP 最多 8 个。1 个真实桌面浏览器采集渲染及首屏，19 个 WS/CRDT 客户端以 10–15 Hz 发送光标并持续编辑。标准 500 对象下连续采集至少 300 帧，记录单帧 p50（目标 ≤ 16.7 ms）与 p95（≤ 33.3 ms）；对象和光标各采至少 100 次，p95 分别 ≤ 200 ms 和 ≤ 250 ms；至少 10 次已持久化房间的冷启动首屏可交互时间 p95 ≤ 2 s。
  3. 2 GiB 容器内完成冷加载、在线增长与校验副本峰值 RSS/堆采样；若需微调 `MAX_ACTIVE_ROOMS_BYTES_MB` 默认值，先经维护者确认后同步回写 `ARCHITECTURE.md` 与 `.env.example`。
  4. 4 浏览器中文 IME 人工回归清单与 `pnpm check` 全部通过。

---

## 5. AC-1 至 AC-10 追溯覆盖矩阵

| 验收标准 | 覆盖任务卡 | 核心验证手段 |
| :--- | :--- | :--- |
| **AC-1**（建房、最近访问、动态 TTL、双路径防自动建房、过期移除） | `M1-04`, `M1-05`, `M1-08`, `M1-09`, `M3-01` | 服务端集成测 + Playwright E2E + Compose 容器测试 |
| **AC-2**（免登录身份、多标签页独立会话、插值光标、≤2s / ≤15s 离场） | `M1-05`, `M2-01` | WS 集成测 + Playwright 多上下文（含不同心跳相位断网） |
| **AC-3**（背景分区防误触、穿透框选/平移、`Ctrl+A` 排除、层级锁定） | `M2-02`, `M2-05` | Playwright E2E |
| **AC-4**（便签本地长高不写回、圆形等比与 200 字裁剪、表情扁平 Set 与不入 Undo） | `M1-02`, `M1-08`, `M2-03`, `M2-08` | 共享/前端单测 + Playwright 双上下文 |
| **AC-5**（连线反向错开/重边去重与原子删、画笔移动删除、空批注丢弃与本地折叠） | `M1-02`, `M2-04`, `M2-06`, `M2-07` | 共享/前端单测 + Playwright 双上下文 |
| **AC-6**（分区内框选、批量拖动连线跟随、`Ctrl+D` 内部连线复制语义、批量删） | `M2-05`, `M2-06`, `M2-08` | 单测 + Playwright E2E |
| **AC-7**（字符级合并、编辑会话边界、交错撤销重做、原子级联撤销、远程删安全退出） | `M1-07`, `M1-08`, `M1-09` | Yjs/jsdom 单测 + Playwright 双上下文 |
| **AC-8**（中文 IME 并发组合保护、延后截断、取消组合 `aXb`、4 浏览器矩阵） | `M1-07`, `M1-09`, `M3-06` | 单测 + Playwright Chromium CDP + 4 浏览器人工回归 |
| **AC-9**（断网重连合并、`beforeunload`、在线重启、`SIGTERM ≤ 5s`、`SIGKILL RPO ≤ 3s`、TTL 清理与只读视图、增量后强杀过空房 TTL） | `M1-03`, `M1-04`, `M1-06`, `M1-09`, `M3-05` | 单测 + Playwright + 真实 Docker Compose 重启/强杀 |
| **AC-10**（XSS/规范化/Origin/CSP、多 IP 限流与 41 连接、20 并发 500 对象性能、>64 KB 分片与 `1009`、4 MB 满态与全站回收、500 选集 Awareness、2 GiB 内存校准、日志脱敏） | `M1-02`, `M1-04`, `M1-05`, `M1-09`, `M2-01`, `M2-05`, `M3-02`, `M3-03`, `M3-04`, `M3-06` | 单测 + 集成测 + Playwright + 多 IP 容器压测与日志核对 |

---

## 6. 阶段 3 准出确认项

确认以下三点后即可将本文档标记为「阶段 3 已确认」并从 `M1-01` 启动阶段 4：
1. 任务卡拆分粒度（共 23 张：M1 9 张、M2-P0 5 张、M2-P1 3 张、M3 6 张）与执行顺序是否合适。
2. 是否由 `M1-01` 集中确认直接依赖清单并配置前端 ESLint、Vitest 和 Playwright。具体新增包按该卡的审批门禁执行。
3. 确认 M2-P1（画笔、批注、表情）的排期：默认顺接 M2-P0，也可先完成 M3-01 至 M3-05，再补齐 P1 并执行 M3-06 完整验收。
