# ADR-002：单机持久化、内存淘汰与闲置清理方案（OQ-2）

- **状态**：阶段 1 已确认
- **关联规格**：[SPEC.md](../SPEC.md) §2.1、§4.1、§4.2、§4.3、AC-9、§7.1（OQ-2）
- **决策时间**：2026-12-10

---

## 1. 背景与约束

TieTie 部署于单机 Docker Compose 环境，持久化与房间生命周期须同时满足：
1. **持续写入下 `SIGKILL` RPO ≤ 3 s**：禁止会被连续写入无限推迟的纯 trailing debounce，必须有不重置的 `max-wait` 上限，且 `max-wait 窗口 + 写盘耗时 ≤ 3 s`（以 `0x05 SYNC_ACK` 作为服务端接收确认时刻起点）。
2. **优雅停机 `SIGTERM` ≤ 5 s 全量落盘退出**（`stop_grace_period: 15s`，0 丢失）。
3. **4 MB 单房硬上限 + 兼容压缩**：支持定期压缩增量日志为快照，压缩必须保留 CRDT `DeleteSet`/`StateVector`，满态允许删除对象释放空间并在回落 `< 3.8 MB` 后恢复。
4. **单机全局资源双防线**：内存活跃房间同时受数量（`200`）与编码体积（初始 `16 MiB`，含临时文档）双上限约束；全站受总房数（`5000`）与总磁盘（`2048 MB`，含 `64 MB` WAL 预留）约束，**建房与已有房间增量写入双路径校验**，防写穿全站容量。
5. **闲置与空房短 TTL 巡检及可测试性**：常规 `ROOM_IDLE_TTL_DAYS`（默认 `30`，`0` 关闭全部自动清理）+ 空房短周期 `EMPTY_ROOM_TTL_HOURS`（默认 `24`）；存活 WS 连接房间豁免清理且巡检时顺带续期 `last_active_at`；HTTP GET 不续期；测试环境支持 `ROOM_IDLE_TTL_SECONDS` 与注入时钟。

---

## 2. 候选方案对比

| 维度 | 方案 A：SQLite（WAL 模式，`better-sqlite3`）快照 + 增量表 | 方案 B：SQLite（Node 22 内置 `node:sqlite`） | 方案 C：PostgreSQL 容器 | 方案 D：本地文件系统（每房目录 + JSON/bin 文件） |
| :--- | :--- | :--- | :--- | :--- |
| **运维与容器复杂度** | **极低**：单数据卷内单个 `.db` 文件（+ `-wal`/`-shm`），无额外数据库进程，省内存 | 同方案 A | **偏高**：需维护独立 Postgres 容器与内存配额，对 2 vCPU/4 GB 单机偏重 | 低，但缺乏原子事务 |
| **稳定性与生产成熟度** | **高**：`better-sqlite3` (v13.x, MIT) 长期生产验证，原生同步事务、`busy_timeout`、预编译支持 Node 22 glibc | **风险高**：Node 22 生命周期内 `node:sqlite` 仍处实验态（Experimental） | **高** | **低**：崩溃时多文件跨更新一致性难保证 |
| **同步原子性与 RPO ≤ 3 s** | **极佳**：同步调用使「查库→加载→注册连接」与「TTL 删房→停计时器→清内存」天然在单同步 tick 内完成；WAL 追加小行通常 `< 2 ms` | 类似方案 A，但实验驱动可靠性存疑 | 异步 I/O 需额外锁管理建连与 TTL 竞态 | 需手写 `fsync` + 原子 rename，增量追加与压缩易出残损文件 |
| **查询与全局预算管理** | **强**：`COUNT(*)`、`SUM(storage_bytes)`、`WHERE last_active_at < ?` 索引查询 | 同方案 A | **强** | 房间数达 5000 时遍历统计 I/O 抖动明显 |
| **在线备份** | 直接通过容器内 Node 调用 `better-sqlite3` 的 `.backup()` 在线一致性备份，不依赖额外 CLI | 缺少成熟在线 backup API | `pg_dump` 成熟 | 复制中易读到半写状态 |

---

## 3. 决策结论

采用 **方案 A：SQLite（WAL 模式，通过 `better-sqlite3` 驱动），采用「房间主表（最新压缩快照）+ 增量更新日志表」双表结构**。

### 3.1 SQLite 关键运行时配置（`migrations.ts` 初始化顺序）
```sql
PRAGMA auto_vacuum = INCREMENTAL; -- 必须位于首次 CREATE TABLE 之前生效
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;        -- 确保已提交事务在 SIGKILL/断电场景下不丢已 fsync 的 WAL 帧
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
PRAGMA wal_autocheckpoint = 1000; -- 默认约 4 MB 自动 checkpoint，防止 WAL 无限增长
```
> **关于 `synchronous = FULL` vs `NORMAL` 的取舍**：TieTie 采用内存合批每 `1.5 s`（或累积 50 条）才提交一次 SQLite 事务，每秒写盘事务数极低，直接启用 `synchronous = FULL` 的吞吐代价很小，却能避免宿主机掉电丢失最近 WAL 事务。

### 3.2 落盘与压缩状态机（保证 RPO ≤ 3 s 与 `SIGTERM ≤ 5 s`）
每个加载在内存中的房间维护待落盘增量队列 `pendingUpdates: Uint8Array[]` 及两个计时器：
1. **短防抖窗口（`FLUSH_DEBOUNCE_MS = 500`）**：写入安静 500 ms 后合并 `Y.mergeUpdates(pendingUpdates)` 写入 `room_updates` 单行事务，减少碎片。
2. **硬最大等待窗口（`FLUSH_MAX_WAIT_MS = 1500`）**：当 `pendingUpdates` 从空变为非空时启动（**后续写入绝不重置该计时器**）；到期无论写入是否仍在持续，立即合并刷盘。每次追加增量时，以同一事务写入当前有效 object_count 和 storage_bytes，停机合批同样执行。若本批更新触及 `meta.title`，经共享包 `normalizeTitle()` 剥离控制/Bidi 字符并截断至 100 码点后同事务刷新 `rooms.title`。
   - **RPO 算账**：客户端收到 `0x05 SYNC_ACK` 时更新已入队且 `max-wait` 已启动 → `max-wait (1.5 s) + 单次事务写盘 (< 0.1 s，留 1.4 s 磁盘抖动余量) ≤ 3.0 s`，满足 AC-9 持续 10 s 每秒写入后 `SIGKILL` 的 RPO ≤ 3 s 目标。
3. **增量压缩触发条件**：内存中的 `room.doc` 创建时即启用 `{ gc: true }`；满足以下任一条件时，直接调用 `Y.encodeStateAsUpdate(room.doc)` 生成紧凑快照，在**单个 SQLite 事务**内更新 `rooms.snapshot`、`rooms.title`（已截断）、`rooms.storage_bytes`、`rooms.object_count` 并清空该房 `room_updates`：
   - 该房未压缩增量行数 `≥ 50` 条，或增量累计字节 `≥ 256 KB`；
   - 该房最后一个存活 WS 连接断开（先执行一次 `dangling-gc.ts` 清理悬挂连线与孤儿扁平表情再压缩）；
   - 写入逼近 `3.9 MB` 校准或触发影子校验；
   - 内存 LRU 淘汰卸载房间前。
4. **优雅停机流程（`SIGTERM` / `SIGINT`，总预算 ≤ 5 s，Compose `stop_grace_period: 15s`）**：
   - 第 1 步：标记进程 `shuttingDown = true`，`/readyz` 返回 `503`，停止接受新 HTTP 请求与新 WS 握手；
   - 第 2 步：以 WS Close `1001`（`SERVER_SHUTDOWN`）通知所有在线客户端断连并触发带抖动退避重连；
   - 第 3 步：取消所有房间防抖/max-wait 定时器，遍历全部 `pendingUpdates.length > 0` 的活跃房间，同步合并写入 SQLite 单事务；
   - 第 4 步：执行 `PRAGMA wal_checkpoint(TRUNCATE)` 将 WAL 刷回主库文件并关闭 `db.close()`，进程 `exit(0)`。

### 3.3 内存双上限 LRU 与全站磁盘双路径护栏
- **内存堆膨胀实测依据（本机 Node 22 + `yjs@13.6.33`）**：
  - 标准 500 对象基准集：编码 `272.4 KB`，V8 堆增量 `2.83 MB`（`~10.6×`）；
  - 极端双端交替单字碎片（40,000 汉字，每个字符不可合并为独立 Item）：编码 `476.9 KB`，V8 堆增量 `24.54 MB`（`~52.7×`），单个极端 4 MB 房间堆占用可达 `~200 MB`。
  - 仅靠 200 房数上限无法阻止极端碎片文档在 4 GB 宿主机触发 OOM，因此实行**房间数 + 编码字节双上限**：
    - 驻留及临时文档共用 16 MiB 初始编码预算。按实测 52.7 倍估算约占 843 MiB 堆，其余空间供运行时、网络缓冲和瞬时分配使用。发布前以目标容器峰值 RSS、堆和并发写入测量校准。
    - Compose 为 `app` 配置 `mem_limit: 2g`，Node 设置 `NODE_OPTIONS=--max-old-space-size=1536`。
- **LRU 淘汰与 `4503 SERVER_BUSY`**：
  - 房间存活 WS 连接数归零后，立即刷盘 + 悬挂/孤儿清理 + 压缩快照，并标为 `idleSince = now`；闲置 `ROOM_MEMORY_IDLE_MS = 60_000`（60 s）无新连接即从内存 Map 移除；
  - 加载前按持久化快照与增量大小预留空间，在线写入前按预计增长和临时校验副本预留。加载或增长后须留足最大驻留房的一份校验副本空间；全进程串行分配校验副本。先淘汰闲置房；预算仍不足时返回 4503，客户端保留未确认改动。
- **全站容量硬护栏（`MAX_TOTAL_ROOMS = 5000`，`MAX_STORAGE_MB = 2048`，`WAL_RESERVE_MB = 64`）**：
  - 实时预算公式：`usedBytes = dbAndWalAndShmDiskBytes + totalPendingInMemoryBytes + WAL_RESERVE_MB * 1024 * 1024`（落盘/压缩/清理时精确校准，内存增量写入实时累加）；
  - **建房前（`POST /api/rooms`）**：检查 `totalRooms < 5000` 且 `usedBytes < MAX_STORAGE_MB`，超限返回 HTTP `503 STORAGE_CAPACITY_EXCEEDED`，绝不删除旧房；
  - 普通写入计入 64 MiB WAL 预留。全站达普通写入水位时，串行处理经影子校验确认缩小快照的删除：预估快照替换事务与 WAL 所需物理空间，在预留内提交快照、更新计数并清理增量；执行 checkpoint、增量 vacuum，再 checkpoint，按实际文件大小重算预算。回收完成且预算充足后恢复普通写入。SQLite 提交成功后再更新权威文档、广播并 ACK。提交前物理余量不足或事务回滚时保留原状态；提交后回收延迟则维持容量限制并重试 checkpoint。

### 3.4 闲置与空房短 TTL 清理及竞态不变式
- **时钟抽象**：服务端所有过期判定与 `last_active_at` 写入统一经 `Clock.now()`（测试环境支持注入虚拟偏移或仅 `NODE_ENV=test` 启用的 `ROOM_IDLE_TTL_SECONDS`）。
- **有效活跃判定**：仅在 WS 握手成功建连、合法 CRDT 同步写入、最后连接断开、或 TTL 巡检发现存在存活 WS 连接时更新 `rooms.last_active_at`；`GET /api/rooms/:roomId` 不更新 `last_active_at`。
- **空房短 TTL 与巡检规则**：
  - 当 `ROOM_IDLE_TTL_DAYS = 0`（且未设测试态 `ROOM_IDLE_TTL_SECONDS`）时关闭全部自动清理；
  - 否则默认每小时（`SWEEPER_INTERVAL_MS = 3_600_000`）执行巡检：
    1. 对内存 `activeRooms` 中 `connections.size > 0` 的房间，**豁免清理并同步刷新其 `rooms.last_active_at = now`**（消除长连无写入导致 GET 404 与 WS 存活的不一致）；
    2. 筛选常规过期房（`last_active_at < now - roomIdleTtlMs`）与空房过期房（`(has_connected = 0 OR object_count = 0) AND last_active_at < now - emptyRoomTtlMs`，默认 `EMPTY_ROOM_TTL_HOURS = 24`），剔除活跃房后在单同步 tick 内完成：**取消待落盘定时器 → 从内存 Map 移除 → SQLite 事务删行（级联删 `room_updates`）**；
    3. 批量删行后按需执行 `PRAGMA incremental_vacuum(256)` 归还磁盘页。
- **单同步 tick 竞态不变式**：WS 连接注册（「查库判存与 TTL → 加载/复用 `Y.Doc` → 注册连接」）与 TTL 清理（「判零连接 → 停计时器 → 出内存 → 删库」）均无 `await` 间隙，杜绝残留 flush 写入违反外键约束或把已删房间写回。

---

## 4. 风险与权衡

- **权衡**：`better-sqlite3` 为原生 C++ 插件，Dockerfile 统一采用 `node:22-bookworm-slim`（Debian glibc，命中预编译二进制），并在阶段 2 CI 构建验证容器冒烟启动；在线备份统一通过容器内 Node 调用 `better-sqlite3` `.backup()` API 写入宿主机挂载卷 `/backups`，不依赖 `sqlite3` CLI。
- **风险与缓解**：
  - *同步 SQLite 调用阻塞事件循环*：常规增量写入多为数百字节至数 KB（`< 2 ms`）；压缩受 50 条/256 KB 节流，4 MB 大快照压缩写入约 5–20 ms，在 M3 20 并发压测中持续观测事件循环延迟。
  - *磁盘空间释放滞后*：首次建表前开启 `PRAGMA auto_vacuum = INCREMENTAL`，巡检批量清理后执行限额 `PRAGMA incremental_vacuum(256)`。

---

## 5. 验证口径

- Yjs 标准 500 对象与极端碎片文档的 V8 堆占用、以及删除一半对象后 `{ gc: true }` 压缩回落至 `50.8%` 已在本机 Node 22 + `yjs@13.6.33` 实测；
- 持续写入 `SIGKILL` RPO ≤ 3 s、优雅停机 ≤ 5 s、全站 2048 MB 写入拦阻与短周期/空房 TTL 巡检将在阶段 4 M1/M3 通过容器级自动化测试实测验证。
