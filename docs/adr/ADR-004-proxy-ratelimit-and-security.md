# ADR-004：反向代理、防滥用限流、日志脱敏与 CSP 细则（OQ-4）

- **状态**：阶段 1 修订版（待终审确认）
- **关联规格**：[SPEC.md](../SPEC.md) §2.1、§2.2、§4.1、§4.3、§4.4、AC-10、§7.1（OQ-4）
- **决策时间**：2026-12-10

---

## 1. 背景与约束

TieTie 面向公网免登录部署，面临房间 ID 泄露、匿名建房/连接洪泛、伪造 `X-Forwarded-For` 绕过限流、跨站 WebSocket 劫持（CSWSH）、Awareness 伪造及 XSS/CSS 注入风险。需在本 ADR 中固化：
1. Docker Compose 反向代理选型、源 IP 覆写信任链、Docker 源 IP 保真核查与 WS 超时/心跳配合。
2. 基于合法峰值流量推导的每连接消息频控、建房/查询/握手/全局并发限流参数（含 IPv6 `/64` 归一）与背压保护。
3. 代理访问/错误日志与应用日志的 `roomId` 全链路脱敏规则及 7 天轮转策略。
4. 兼顾 DOM+SVG 渲染方案的生产 `Content-Security-Policy`（含 `style-src` 细则）。

---

## 2. 反向代理选型：Caddy v2 vs Nginx

| 维度 | 方案 A：Caddy v2（`caddy:2-alpine`, Apache-2.0） | 方案 B：Nginx（`nginx:1.27-alpine`, BSD-2-Clause） |
| :--- | :--- | :--- |
| **公网 HTTPS/WSS 成本** | **极低**：提供域名即自动申请与续期 Let's Encrypt 证书，同时支持本地 `:80` HTTP 模式用于开发与 CI 压测 | 需额外编排 Certbot 容器与定时续签脚本，单机运维负担较高 |
| **真实源 IP 覆写** | `header_up X-Real-IP {remote_host}` 直接覆写为 TCP 对端真实 IP（不追加客户端伪造头） | `proxy_set_header X-Real-IP $remote_addr;` 同样可直接覆写 |
| **WebSocket 透传与超时** | 原生识别 WS Upgrade 透传，长连接不因默认 60 s 空闲超时意外断流 | 需显式配置 `Upgrade`/`Connection` 及 `proxy_read_timeout` |
| **`roomId` 日志正则脱敏与轮转** | **内置**：`format filter` + `roll_keep_for 168h` 一站式实现脱敏与 7 天轮转 | 需手写 `map` 正则脱敏 + 宿主机额外配置 `logrotate` |
| **安全响应头** | `header` 指令集中设置 CSP、`Referrer-Policy`、`X-Content-Type-Options` | `add_header ... always` 需注意 location 块继承陷阱 |

### 决策结论：选用 **Caddy v2（`caddy:2-alpine`）** 作为 Docker Compose 默认反向代理
- **网络隔离**：Compose 定义独立内部网络 `tietie-internal`（固定静态子网如 `172.28.0.0/24`）；**只有 `caddy` 服务向宿主机暴露 `80/443`（本地开发可映射 `8080:80`）**，`app` 容器仅监听内部网络 `0.0.0.0:3000`，绝不配置 `ports:` 暴露至宿主机。
- **源 IP 信任链与 Docker 源 IP 保真核查**：
  - Caddy 向上游注入 `header_up X-Real-IP {remote_host}`（覆写而非追加，剥离外部伪造的 `X-Real-IP`）；
  - `app` 容器通过 `TRUSTED_PROXY_CIDRS` 校验直接 TCP 对端 IP：仅当连接来自可信反代网段时读取 `X-Real-IP`，否则直接取 `socket.remoteAddress`；
  - **Docker 源 IP 保真注意事项**：若宿主机 Docker 启用 `userland-proxy`（尤其是 IPv6 客户端访问 IPv4 容器端口）或运行于 rootless Docker，Caddy 看到的 `{remote_host}` 可能被 SNAT 折叠为容器网桥网关地址（如 `172.28.0.1`），导致所有公网用户共用同一限流键并共同撞上 8 连接上限。上线部署时须实测核对 Caddy 日志中的源 IP 为真实外网 IP；若出现网关地址折叠，须在宿主机 `daemon.json` 关闭 `userland-proxy`（`"userland-proxy": false`）或为 Caddy 采用 `network_mode: host` 并仅向本机回环/私有网桥转发。
- **IPv6 `/64` 归一**：限流键提取器统一将 IPv4 映射地址（`::ffff:1.2.3.4`）还原为标准 IPv4；对纯 IPv6 地址取高 64 位网络前缀（`xxxx:xxxx:xxxx:xxxx::/64`）作为限流主体键。

---

## 3. 基于合法峰值推导的限流、背压与超时参数矩阵

### 3.1 单连接合法峰值测算
单个正常桌面客户端在激烈协作时的合理上行速率：
- **Awareness（光标 + 选中态 + 可选拖拽预览）**：客户端节流 10–15 Hz → 合法稳态峰值 **≤ 15 msg/s**（允许瞬时突发至 20 msg/s）。
- **CRDT 同步帧（Sync Update / Chunk）**：
  - 拖拽/缩放仅在 `pointerup` 提交单次 `ORIGIN_CANVAS` 事务（~1–2 msg/s）；
  - 快速打字 / IME 输入：每字符或防抖批提交（~10–20 msg/s）；
  - 离线重连恢复满载 4 MB 快照分片（每片 60 KB）：一次重连最多约 **72 片**短时突发发送。
  - 因此单连接 Sync 通道合法稳态峰值约 **20 msg/s**，突发需求约 **72–80 帧**；固化默认 `40 msg/s`（桶容量 `100`）留有充足余量。

### 3.2 固化限流与超限动作表（均支持环境变量覆盖）

| 限流维度 | 限流键 | 固化默认值 | 窗口 / 模型 | 超限动作与返回码 |
| :--- | :--- | :--- | :--- | :--- |
| **建房 API (`POST /api/rooms`)** | 归一源 IP（IPv4 或 IPv6 `/64`） | **10 次 / 分钟**，**60 次 / 天** | 滑动窗口双层计数 | HTTP `429 Too Many Requests`，响应体 `{ code: "RATE_LIMITED", retryAfterSec }` + `Retry-After` 头 |
| **房间查询 (`GET /api/rooms/:id`)** | 归一源 IP | **60 次 / 分钟**（突发 20） | 令牌桶 | HTTP `429`（防低成本扫库探测） |
| **WS 握手频控 (`WS /ws/:id`)** | 归一源 IP | **30 次 / 分钟**（突发 10） | 令牌桶 | **HTTP upgrade 前拒绝** `429` |
| **单 IP 跨房全局并发连接** | 归一源 IP | **32 连接** | 实时连接计数 | WS 升级后加载 `Y.Doc` 前立即 `ws.close(4429, 'IP_GLOBAL_CONN_LIMIT')`（防单 IP 占满 200 内存槽位） |
| **单 IP 单房并发连接** | `(roomId, 归一源 IP)` | **8 连接** | 实时连接计数 | WS 升级后加载 `Y.Doc` 前立即 `ws.close(4429, 'IP_ROOM_CONN_LIMIT')` |
| **单房并发连接硬上限** | `roomId` | **40 连接**（设计目标 20） | 实时连接计数 | WS 升级后加载 `Y.Doc` 前立即 `ws.close(4409, 'ROOM_FULL')` |
| **单连接 Awareness 速率与归属** | `connectionId` | **25 msg/s**（桶容量 40） | 令牌桶 + `clientID` 绑定 | 超频**静默丢弃**；尝试修改或移除非本连接首次声明 `clientID` 的状态直接丢弃 |
| **单连接 CRDT Sync 速率** | `connectionId` | **40 msg/s**（桶容量 100） | 令牌桶 | **主动断连**：`ws.close(1008, 'RATE_LIMITED')`（避免静默丢同步帧导致状态分叉） |
| **单帧字节硬上限** | 每条 WS 帧 | **65,536 bytes（64 KB）** | `ws.maxPayload` 硬限制 | 协议层断开 `ws.close(1009, 'PAYLOAD_TOO_LARGE')`；客户端停止紧循环重连并提示 |
| **单连接下行发送背压** | `connectionId` | **8,388,608 bytes（8 MB）** | 发送前检查 `ws.bufferedAmount` | 超阈值直接 `ws.terminate()` 释放慢消费者内存占用 |

### 3.3 心跳与反代空闲超时契合设计
- **WebSocket 协议层心跳（服务端主导）**：
  - 服务端每 **5 s** 发送一次 WS `ping`，若同一连接连续 **2 个周期未收到 `pong`**（且自上次收到任意客户端帧已超过 **12 s**），服务端立即 `ws.terminate()` 并广播 Awareness 移除事件。
  - **离场时效**：正常关闭标签页通过 `pagehide` 发离场帧 + `ws.close(1000)` → **≤ 2 s**（典型 < 200 ms）清理；异常断网/崩溃心跳超时 **10–12 s** 清理 → 满足 SPEC **≤ 15 s** 上限。
- **反代空闲超时**：Caddy 对 WS 流式连接默认不施加短读超时，且 5 s 心跳保持链路活跃；若前置其他反代（如 Nginx/Cloudflare），要求其 WS 读超时 `≥ 60 s`。

---

## 4. `roomId` 全链路日志脱敏与轮转策略

1. **Caddy 访问日志与默认错误日志双过滤**：
   - 不仅在站点块 `log { ... }`（访问日志），同时在全局选项块 **`log default { ... }`**（覆盖 `reverse_proxy` 502 等错误日志中可能携带的 `request>uri` 与错误详情）配置 `format filter` 对 `request>uri`、`request>headers>Referer` 及相关字符串字段应用 RE2 正则脱敏：
     - 将 `/r/[A-Za-z0-9_-]{8,}` 替换为 `/r/[REDACTED]`；
     - 将 `/api/rooms/[A-Za-z0-9_-]{8,}` 替换为 `/api/rooms/[REDACTED]`；
     - 将 `/ws/[A-Za-z0-9_-]{8,}` 替换为 `/ws/[REDACTED]`；
   - 配置内置轮转：`roll_size 50mb`、`roll_keep 7`、`roll_keep_for 168h`（7 天自动过期清理）。
2. **应用结构化日志（Fastify + Pino JSON）**：
   - Fastify 初始化设置 **`disableRequestLogging: true`**（关闭默认记录完整 `req.url` 的内置请求日志），通过自定义钩子与统一工具函数 `hashRoomIdForLog(roomId)` 输出 `sha256(roomId + processSalt).slice(0, 10)`（仅同次进程内可关联排障，无法反推房间链接）。
   - M3 自动化验收在真实 Compose 环境执行请求、WS 连接与制造一次上游 502 错误后，对 Caddy 与 App 全部日志执行 `grep` 核查，确保不出现明文 `roomId`。

---

## 5. 安全响应头与 `style-src` CSP 细则

Caddy（与开发环境 Fastify）对所有页面与 API 响应统一注入以下安全头：

```http
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self' data:; font-src 'self'; connect-src 'self' wss://<PUBLIC_HOST>; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'
```

### 关键细节说明
1. **`style-src 'self'; style-src-attr 'none'`（无 `'unsafe-inline'`）可行性**：
   - 生产构建由 Vite + Tailwind v4 输出静态外链 `.css`，无内联 `<style>`；静态配色、字号、边框、层级通过 `tokens.css` 白名单 class 切换；动态几何坐标与尺寸通过 CSSOM `el.style.transform` / `width` / `minHeight` 赋值，不触发 `style-src-attr` 阻断；严禁拼接 `style="..."` 属性字符串或调用 `setAttribute('style', ...)`。
   - 仅本地 `vite dev` 热更新端口按需放宽开发期策略；Docker Compose 生产镜像与 CI AC-10 安全测试一律运行于生产构建 + 上述严格 CSP。
2. **中文字体与外链清理**：移除 `原型.html` 中的 `cdn.tailwindcss.com` 与 `fonts.googleapis.com` 外链，使用本地构建 CSS 与系统安全中文字体栈。
3. **WS `Origin` 强校验**：服务端启动读取 `ALLOWED_ORIGINS`（未配置时默认取 `PUBLIC_ORIGIN`，支持逗号分隔多值），WS `upgrade` 前全等匹配 `req.headers.origin`，缺失或不匹配返回 HTTP `403`。

---

## 6. 风险与权衡

- **权衡（同 NAT 出口限流）**：单 IP 单房 8 连接上限不仅在大型校园网 IPv6 `/64` 出口下可能共享配额，更常见的是**同一 IPv4 NAT 出口后的办公室小团队（> 8 人同时打开同一房间）**。该上限已暴露为环境变量 `MAX_CONNS_PER_IP_PER_ROOM`（及 `MAX_CONNS_PER_IP_GLOBAL`），面向已知内部团队部署时可按需调高；若公网部署遭遇 IPv6 `/64` 建房刷量，可通过调整聚合前缀至 `/48` 或接入前置反代防护应对（本期先按 `/64` 落地并写入已接受权衡）。
- **风险与缓解**：
  - *第三方 UI 组件库偷偷写入 `style="..."` 触发 CSP 违规*：MVP 前端不引入重型第三方 UI 组件库，所有悬浮栏、快捷条、弹窗与画布组件自研（基于 Tailwind v4），M1 即开启生产严格 CSP 运行 Playwright（零容忍 `securitypolicyviolation`）。

---

## 7. 验证口径

- CSP3 严格策略已在本机 Chrome 实测验证：`style-src 'self'; style-src-attr 'none'` 下 CSSOM `element.style.transform / width / minHeight / setProperty` 全部生效且 `securitypolicyviolation = 0`，而 `element.setAttribute('style', ...)` 被 `style-src-attr` 拦截。
- Caddy 全局/访问日志脱敏（含 502 错误日志）、Docker 源 IP 保真、Awareness `clientID` 归属校验与限流矩阵将在阶段 4 M1/M3 通过 Docker Compose 容器化环境实测验证。
