# 贴贴板（TieTie）

TieTie 是一款免登录多人协作白板。创建房间后，通过邀请链接和协作者在同一块画布上编辑便签、图形、箭头和分区，也可以画笔迹、写批注和发表情。白板支持在线光标、个人撤销、中文输入法组字和同标签页的离线重连。

产品验收条件见 [规格](docs/SPEC.md)，实测结果见 [验收记录](docs/VERIFY_CHECKLIST.md)，环境变量和安全约定见 [架构文档](docs/ARCHITECTURE.md)。魔搭演示入口和实测唤醒耗时将在候选验收后公布。演示白板使用临时存储，请另存重要内容。[发布与运维手册](docs/RELEASE_RUNBOOK.md)

## 本地验证

使用 Node.js 22.13+（22.x）、pnpm 10 和 Docker Compose 2.24.4+。安装 `better-sqlite3` 需要 Python 和 C++ 编译工具。Windows 使用 Visual Studio C++ Build Tools，Linux 使用 make 和 g++。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check:code` 运行格式、类型、Lint、安全规则、单测、构建、Gitleaks 和依赖审计。`pnpm smoke` 在独立 Compose 项目中构建镜像，通过 Caddy 检查探针、前端资源、备份、停机和 502 日志，完成后清理本次冒烟的资源。

## 运行

在仓库根目录执行以下命令，浏览器访问 [本地贴贴板](http://localhost:8080)。`/healthz` 检查进程，`/readyz` 查询 SQLite。

```sh
docker compose --env-file .env.example -f deploy/docker-compose.yml up --build -d --wait
docker compose -f deploy/docker-compose.yml down
```

自定义配置时，将 `.env.example` 复制为 `.env`，并将启动命令的 `--env-file` 改为 `.env`。公网部署在 `.env` 设置 `SITE_ADDRESS` 为域名、`PUBLIC_ORIGIN` 为对应的 HTTPS Origin，再加载生产覆写。

```sh
docker compose --env-file .env -f deploy/docker-compose.yml -f deploy/docker-compose.prod.yml up --build -d --wait
```

生产入口启动时校验域名及对应的 HTTPS Origin。SQLite 位于 `app-data` 卷，Compose 中的 `DATA_DIR` 可使用 `/data` 或其子目录。曾将数据库放在卷外的实例，升级前应从运行中的旧容器完成在线备份，再把快照恢复至持久卷。

宿主机每日调用 `sh deploy/backup-sqlite.sh` 可将在线快照写入 `backups` 卷，按 UTC 日期保留最近七份。自定义项目名时，备份任务应使用同一 `COMPOSE_PROJECT_NAME` 和配置文件（`TIETIE_ENV_FILE=.env`）。Caddy 的访问和运行日志位于 `caddy-logs` 卷的 `access.json` 与 `runtime.json`。
