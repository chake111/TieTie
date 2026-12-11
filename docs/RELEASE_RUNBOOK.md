# TieTie 发布与运维手册

[阶段 6 计划](STAGE_6_RELEASE_PLAN.md)记录签核条件和公网验收动作。[验收清单](VERIFY_CHECKLIST.md)记录候选、构建和实测结果。

目前公开部署暂停。探针已观察到创空间外层请求向统计服务携带合成房间标记，建房式导航后的整标签页刷新也会回到首页。上线前须在维护者选定的路线上补齐这两项。

## 魔搭创空间

1. 由维护者确认目标空间和来源规则。使用免费 CPU Docker，部署入口为根目录 `Dockerfile`，容器端口为 `7860`，OAuth 关闭。首次上传源码前核对空间许可字段为 Apache License 2.0。先用合成标记在目标空间复核 HTTP/WS 来源、外层页面和网关日志，记录证据及维护者给出的日志处置。
2. 在已合并的候选提交检出并运行导出脚本。命令使用 POSIX shell，Windows 可用 Git Bash。输出目录须为新目录。核对根目录 `LICENSE`、`SOURCE_SHA`、`Dockerfile`、文件清单及差异。导出内容来自指定 Git 对象，目录用于审阅和构建。

   ```sh
   sh deploy/modelscope/sync-to-modelscope.sh "${CANDIDATE_SHA:?}" ../tietie-space-export
   docker build -t tietie-modelscope:candidate ../tietie-space-export
   ```

3. 维护者审阅后，将导出内容同步至空间仓库 `master`。若空间曾部署探针，检查并移除历史探针脚本、测试源码压缩包及其独立锁文件。保持平台仓库的 Git 元数据。记录 GitHub SHA、空间提交、构建标识与生效时间。首次发布走「上线」。若空间提交后仍运行旧部署，在「重新部署」中核对差异和免费规格后确认构建。
4. 在运行变量填入下表配置。在空间首页实际加载的应用上下文内检查 `/healthz`、`/readyz` 和 `/api/config`，并复验获准父来源的 iframe 和实际应用 Origin 的 WSS。

| 变量 | 取值 |
| --- | --- |
| `NODE_ENV`、`PORT`、`DATA_DIR` | `production`、`7860`、`/tmp/tietie-data` |
| `EPHEMERAL_STORAGE` | `1` |
| `PUBLIC_ORIGIN`、`ALLOWED_ORIGINS` | 实际白板 iframe 的 HTTPS Origin，例如 `https://owner-space.ms.show` |
| `CSP_FRAME_ANCESTORS` | `https://modelscope.cn,https://www.modelscope.cn` |
| `TRUSTED_PROXY_CIDRS` | 按维护者签核填写。镜像默认 `none`，按直接 TCP 对端计数 |

直接对端合并访客时，默认每对端每房 8 条、跨房 32 条，建房 10 次/分钟、60 次/日。查询为 60 次/分钟（突发 20），WS 握手为 30 次/分钟（突发 10）。记录实际共享范围、验收规模和保留的额度。可信代理配置须有明确网段和 HTTP/WS 来源头覆写证据。

## 公网验收和回切

- 在对外分发前，用合成房间做受控重建。核对重建前后数据，并记录最终运行的构建标识。若数据保留，用同一镜像在独立临时目录中运行隔离实例，设置 `NODE_ENV=test`、短 `ROOM_IDLE_TTL_SECONDS` 和短 `SWEEPER_INTERVAL_MS`，验证旧离线画布过期后的恢复路径。
- 对最终构建做双出口匿名验收。登记设备、浏览器、实际出口和代理状态。应用日志按合成房间 ID 统计明文命中数，只公开统计值。分别登记外层页面请求、网关访问与错误日志及运行日志的范围、保留期和证据。
- 完成在线验收后关闭会话和会唤醒实例的轮询。确认自然休眠后，从匿名访客打开实际分发首页计时到建房成功，并分别回填等待时长与合成房间回读结果。
- 验收失败时，维护者按问题范围暂停空间、切为私有或回切上一稳定 Tag 对应的导出和配置。重新部署后核对最终构建并复验受影响项目。发现房间凭据进入明文日志时暂停公开入口。临时房间数据是否可以保留以实例回读为准。
- 维护者对具体候选 SHA 签核后，才创建并推送附注 Tag，核对远端解引用，再按[发布计划](STAGE_6_RELEASE_PLAN.md)处理 Release 与交接。

## 自托管与数据恢复

- 生产入口用 [README](../README.md) 的 Compose 命令。Caddy 提供公网 HTTPS/WSS 并覆写来源头，应用容器位于私有网络。上线时核对真实对端、响应安全头和 Caddy 访问及错误日志。
- SQLite 使用 WAL，数据库位于 `app-data` 持久卷。用宿主机调度 `sh deploy/backup-sqlite.sh` 生成在线快照。脚本使用独立的 `backups` 卷，按 UTC 日期保留七份。定期核对快照写入、保留日期及备份可读性。
- 恢复演练使用独立 Compose 项目和空白测试卷。停止该测试实例的应用，将一份已确认的 SQLite 快照写入测试卷配置的数据库位置，启动后检查就绪探针并核对合成白板内容。生产数据卷、备份和恢复操作须经维护者授权。
