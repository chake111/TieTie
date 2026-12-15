# TieTie 发布与运维手册

魔搭公开部署暂停。此前探针发现外层统计请求携带合成房间标记，建房后刷新会返回首页。恢复公开访问前须复验这两项。

## 魔搭创空间

1. 维护者确认目标空间和来源规则后，用合成标记检查外层页面、网关日志和 HTTP/WS 来源。
2. 从候选提交导出到新目录，核对许可、来源提交和文件清单。

   ```sh
   sh deploy/modelscope/sync-to-modelscope.sh "${CANDIDATE_SHA:?}" ../tietie-space-export
   docker build -t tietie-modelscope:candidate ../tietie-space-export
   ```

3. 维护者审阅后，将导出内容同步至空间仓库，记录空间提交与构建标识。
4. 在运行变量填入下表配置。在空间首页实际加载的应用上下文内检查 `/healthz`、`/readyz` 和 `/api/config`，并复验获准父来源的 iframe 和实际应用 Origin 的 WSS。

| 变量 | 取值 |
| --- | --- |
| `NODE_ENV`、`PORT`、`DATA_DIR` | `production`、`7860`、`/tmp/tietie-data` |
| `EPHEMERAL_STORAGE` | `1` |
| `PUBLIC_ORIGIN`、`ALLOWED_ORIGINS` | 实际白板 iframe 的 HTTPS Origin，例如 `https://owner-space.ms.show` |
| `CSP_FRAME_ANCESTORS` | `https://modelscope.cn,https://www.modelscope.cn` |
| `TRUSTED_PROXY_CIDRS` | 按维护者签核填写。镜像默认 `none`，按直接 TCP 对端计数 |

## 公网验收和回切

- 从两个独立出口匿名复验，核对外层请求和各层日志。发现房间凭据泄漏时，暂停公开入口。
- 验收失败由维护者暂停空间、切为私有或回切上一稳定版本及配置，重新部署后复验。

## 自托管与数据恢复

- [启动与备份](../README.md)。上线前核对真实对端、安全响应头和 Caddy 日志。
- 恢复演练使用独立 Compose 项目和空白测试卷。停掉测试应用，将已验证的 SQLite 快照写到测试卷中的数据库路径。重启后检查就绪探针和合成白板内容。生产数据卷、备份和恢复操作须经维护者授权。
