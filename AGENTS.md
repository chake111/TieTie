# TieTie 协作约定

- 架构与依赖清单以 [ARCHITECTURE.md](docs/ARCHITECTURE.md) 为准，验收条件见 [SPEC.md](docs/SPEC.md)。新增依赖或调整协议、持久化、来源信任和日志策略前，先与维护者确认。
- 本地使用 Node.js 22 和 Docker Compose。首次运行 `corepack enable`、`pnpm install --frozen-lockfile`，然后运行 `pnpm check`。容器冒烟可单独运行 `pnpm smoke`。
- Agent 启动浏览器时一律使用无头模式（Headless）。Agent 须关闭开发服务器、测试工具和报告的浏览器自动打开功能。运行 `pnpm test:e2e` 时，在当前进程中设置 `TIETIE_E2E_HEADLESS=1`。保留开发者的默认设置和全局配置。
- 房间链接等同于访问凭据。日志记录进程内加盐的短哈希，禁止记录原始 URL、Referer、请求体和房间 ID。
- 变更 CI、Lint、类型配置或删除测试文件由代码所有者审阅。生产配置、数据卷和备份的操作须经维护者授权。
- 中文文案避免否定递进、堆叠定语和小剧场式叙述。
