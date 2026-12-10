# ADR-001：CRDT 同步引擎与实时同步服务端选型（OQ-1）

- **状态**：阶段 1 修订版（待终审确认）
- **关联规格**：[SPEC.md](../SPEC.md) §2.1、§2.5、§4.2、§4.3、§7.1（OQ-1）
- **决策时间**：2026-12-10

---

## 1. 背景与约束

TieTie 需要支持免登录多人实时白板协作，并同时满足以下硬约束：
1. **字符级并发合并与中文 IME**：便签/图形/批注文本多人并发编辑无损合并，组合输入期间冻结 DOM 回写、不中断候选会话，上屏后基于字符相对位置锚定无损合并。
2. **双层个人隔离撤销**：画布级单步撤销（含节点删除级联连线、原子删除同向重边、整次非空文本编辑会话）+ 文本编辑态内会话级撤销（禁止越过会话起点或穿透画布撤销），且顶层扁平表情回应 Set 语义不入撤销栈。
3. **双路径严禁自动建房与明确关闭码**：`WS /ws/:roomId` 对未知、非法格式或已清理房间明确以业务 Close Code 拒绝，严禁连接即自动创建 `Y.Doc`。
4. **单帧 ≤ 64 KB、双向大载荷分片与写入确认（ACK）**：允许单房持久化 ≤ 4 MB，首次加载快照与离线重连增量支持双向分片传输与重组，畸形未分片超 64 KB 单帧以 `1009` 拒绝；写入批次须有服务端接收确认以支撑离页防护与 AC-9 `SIGKILL` RPO 观测。
5. **4 MB / 全站磁盘满态无污染拒写**：写入逼近上限时先执行保持合并兼容性的 CRDT 压缩；仍超限时拒绝写入、不污染原内存 `Doc`、不残留 `pendingStructs`，并引导被拒端以新 `clientID` 回同步至服务端权威状态；满态下允许删除对象释放空间避免单人房间死锁。
6. **单连接精确频控与背压**：Awareness 瞬态光标超频静默丢弃并校验 `clientID` 归属，高频 CRDT 同步洪泛以 `1008` 断连，慢消费者下行缓冲超 8 MB 主动终止。

---

## 2. 候选方案对比

| 维度 | 方案 A：Yjs + `y-protocols` + 自建轻量化二进制 WS 服务端（Fastify + `ws`） | 方案 B：Yjs + `@hocuspocus/server` | 方案 C：`loro-crdt` + 自建 WS 服务端 | 方案 D：Automerge + `automerge-repo` |
| :--- | :--- | :--- | :--- | :--- |
| **核心协议与许可证** | `yjs` (13.x, MIT)、`y-protocols` (MIT)、`lib0` (MIT)、`fastify` (MIT)、`ws` (MIT) | `@hocuspocus/server` (4.x, MIT) + `yjs` | `loro-crdt` (1.x, MIT, Rust/WASM) | `@automerge/automerge` (MIT, Rust/WASM) |
| **双向 >64 KB 分片与 ACK 控制力** | **高**：直接在自定义二进制帧层实现 FIFO 分片/重组、`0x05 SYNC_ACK` 与 `ws.maxPayload = 65536` 硬拦截 | **低**：Hocuspocus 封装 SyncStep1/2 消息循环，默认按单帧发全量差分，超 `maxPayload` 需改内部协议或放开单帧上限 | **高**：自建 WS 层可自由控制分片与 ACK | **中**：`automerge-repo` 同步协议相对封闭，改动成本高 |
| **4 MB 影子校验与防 `pendingStructs` 污染** | **高**：服务端在 `applyUpdate` 前直接控流，临界区用影子 `Y.Doc({ gc: true })` 压缩校验并核查 `pendingStructs`，超限不改动原 `room.doc` | **中/低**：`onChange` 钩子触发在内存文档已应用更新之后，拒绝写入难以无损回滚内存 doc | **高**：自控 apply 流程 | **中**：WASM 文档 clone 内存开销偏高 |
| **双层个人撤销（AC-7）** | **成熟**：`Y.UndoManager` 原生支持 `scope`、`trackedOrigins`、`stopCapturing()`、`removeTrackedOrigin()`，纯公开 API 即可落地隔离双层撤销（已在 `yjs@13.6.33` 实测 8 项边界用例） | 同方案 A（客户端仍用 Yjs） | **可用但生态偏新**：`UndoManager` 边界案例沉淀不如 Yjs，且引入 WASM 包体积 | **弱**：原生缺少与 Yjs 对等的按 origin/容器隔离的个人 `UndoManager` |
| **离线合并与兼容压缩** | **成熟**：`Y.Doc({ gc: true })` + `Y.encodeStateAsUpdate()` 保留 `DeleteSet` 与 `StateVector`，既回收已删负载又保持离线合并兼容 | 同方案 A | **强**：内置浅快照/版本向量，但仍需手写完整服务端房间管理 | **中**：历史压缩与长期离线兼容较复杂 |
| **门禁分层与业务 Close Code** | **直接可控**：HTTP `upgrade` 前拦截非法 `Origin`（`403`）与 IP 握手洪泛（`429`）；升级后、加载任何 `Y.Doc` 前同一同步 tick 内返回专用业务 Close Code（`4404/4409/4429/4503`），浏览器前端可准确区分原因 | 抽象层多，自定义业务 Close Code、单同步 tick 原子注册与背压链路较长 | 同方案 A | 需自定义 network adapter |
| **部署与包体开销** | 纯 JS、无 WASM 启动初始化、Node 与浏览器同构 | 服务端依赖树较重，与精细限流/分片/SQLite 状态机耦合度高 | 引入 WASM 初始化与打包配置 | WASM 体积与内存占用更高 |

---

## 3. 决策结论

采用 **方案 A：`yjs` + `y-protocols` + 自建轻量化二进制 WS 同步服务端（Node.js 22 + Fastify + `ws`）**。

### 核心设计要点
1. **二进制帧信封、FIFO 分片重组与 `0x05 SYNC_ACK`**：
   - 保留 `y-protocols/sync` 与 `y-protocols/awareness` 编码，外层包裹 `1 byte` 帧类型信封（`0x01 SYNC`、`0x02 AWARENESS`、`0x03 SYNC_CHUNK`、`0x04 CTRL`、`0x05 SYNC_ACK`），`ws.maxPayload = 65536` 硬拦截未分片超大帧（`1009`）。
   - 发送端使用严格 FIFO Sync 队列（发送 `0x03` 分片序列期间禁止 `0x01` 插队交错）；载荷 `> 60,000` bytes 且 `≤ 4,259,840` bytes（`4 MiB + 64 KiB` 协议头余量）按 `60,000` bytes 切片；若客户端离线累积单批更新超过 `4,259,840` bytes 无法分片发出，客户端直接执行本地拒写回同步路径（提示未保存、解除 `beforeunload`、销毁脏 `Y.Doc`、以全新 `clientID` 重连拉取权威快照）。
   - Client → Server 的 `0x01` / `0x03` 携带连接级递增 `clientSeq`（`0` 为 SyncStep1 无需确认，`≥ 1` 为写批次）；服务端完成校验、`Y.applyUpdate` 并压入 `pendingUpdates` 落盘队列后立即回复 `0x05 SYNC_ACK (ackedSeq, serverTimeMs)`，客户端据此可靠控制 `beforeunload` 离页保护与 AC-9 确认时刻记录。
2. **分层握手门禁与业务 Close Code（严禁自动建房）**：
   - **HTTP `upgrade` 前**：仅拦截非法 `Origin`（HTTP `403`）与源 IP 握手频控超限（HTTP `429`）；
   - **WS 升级后、分配或加载任何 `Y.Doc` 前（单同步 tick 原子执行）**：依次检查优雅停机（`1001`）、非法 `roomId` 格式或房间不存在/已过期（统一 `4404 ROOM_NOT_FOUND`，绝不自动建房）、单 IP 全局 32 / 单房 8 连接上限（`4429`）、单房 40 连接上限（`4409`）、内存活跃 200 房或 64 MB 编码字节满载（`4503 SERVER_BUSY`）；全部通过才加载/复用 `Y.Doc`、注册连接并下发首帧 `0x04 CTRL SESSION_READY`（含 `schemaVersion`、`serverBuildId`、`isStorageFull`）。客户端在收到 `SESSION_READY` 前保持 `HANDSHAKING` 态，不发送离线队列。
3. **4 MB / 全站容量影子校验、防 `pendingStructs` 污染与简化回同步**：
   - 服务端使用 `lastCompactBytes + bytesSinceCompact` 估算房间体积上界；逼近 `3.9 MB` 且 `bytesSinceCompact > 0` 时先压缩校准原 `room.doc`。仅在真实逼近单房 `3.9 MB`、`is_full === true` 或全站磁盘逼近 `2048 MB`（含待落盘数据与 `64 MB` WAL 预留）时，执行节流微批影子校验（`shadow = new Y.Doc({ gc: true })`）。
   - 每次 `applyUpdate` 均包 `try/catch` 并核查 `doc.store.pendingStructs === null && doc.store.pendingDs === null`，解码失败或缺失依赖直接丢弃并 `ws.close(1008, 'PROTOCOL_ERROR')`。
   - 影子校验通过后，**直接对原 `room.doc` 执行 `Y.applyUpdate(room.doc, update)`，不替换 `room.doc` 实例引用**；若超限，原 `room.doc` 保持不变，服务端立即停收该连接后续帧、下发 `CTRL ROOM_STORAGE_FULL` 并以 **`4413`** 关闭该连接（复用标准首次同步路径，避免额外快照重置协议）。客户端销毁脏 `Y.Doc` 后用**全新随机 `clientID`** 重连拉取权威快照，并进入满额只读保护态（禁止新建/编辑，仅允许删除对象释放空间；删除后压缩体积回落 `< 3.8 MB` 时服务端清除 `is_full` 并广播 `ROOM_WRITABLE`）。
4. **扁平化 `reactions` 与纯公开 API 双层撤销**：
   - 表情回应采用顶层单层 `Y.Map<1>`（键 `${elId}\u001f${emoji}\u001f${clientId}`），`POST /api/rooms` 服务端建房预初始化 `meta.schemaVersion` 与 `meta.title`；
   - 客户端采用 `canvasUM`（仅追 `ORIGIN_CANVAS`）+ 每次进入编辑态新建的 `sessionUM`（`scope` 绑定顶层共享容器数组，仅追 `ORIGIN_TEXT_EDIT`）+ `UndoController` 逻辑历史栈（上限 100 步），全链路仅使用 Yjs 公开 API（详见 [ARCHITECTURE.md](../ARCHITECTURE.md) §5.1）。

---

## 4. 风险与权衡

- **权衡**：放弃 Hocuspocus 的开箱扩展生态，自行维护约 500–700 行 WS 同步、分片重组、ACK 与影子校验状态机。鉴于 TieTie 的房间生命周期、64 KB 分片、4 MB/全站影子拒写与精细限流均属高定制需求，自建核心逻辑更透明、便于单测与容器级压测。
- **风险与缓解**：
  - *分片重组内存放大攻击*：单连接同时仅允许 **1 个**未完成上行重组流，重组总字节上限 **`4,259,840` bytes**（`≤ 72` 片），单流超时 **10 s** 丢弃并 `1008` 断连。
  - *临界区高频全量 clone 阻塞事件循环*：通过 `lastCompactBytes + bytesSinceCompact` 先压缩校准过滤误入、对单房临界校验做短窗微批合并，且超限后立即 `4413` 断连并让房间进入满额只读保护态（仅放行低频删除操作），避免持续高频触发影子 clone。
  - *慢消费者下行背压*：每次发送前检查 `ws.bufferedAmount > 8 MB` 直接 `ws.terminate()`。

---

## 5. 验证口径

- 扁平 `reactions` 并发首投、预初始化 `meta.title` 并发写入、`canvasUM` + 独立 `sessionUM` 8 项边界用例（含 AC-7、远端删刚输字符、净零编辑、多步整组撤回重做、删除恢复后撤回原文本）、`RelativePosition` 中文 IME 选区锚定、以及被拒更新后 `pendingStructs` 检测，均已在本机 Node 22 + `yjs@13.6.33` 隔离脚本中实测通过；
- 完整端到端分片重组、`0x05 SYNC_ACK`、4 MB/全站拒写 `4413` 回同步与双浏览器 Playwright 验收将在阶段 4 M1/M3 于目标容器环境中实测。
