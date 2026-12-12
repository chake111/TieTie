---
license: Apache License 2.0
---

# TieTie 协作白板

在创空间首页打开白板，点击「新建白板」，通过邀请链接加入同一个房间。房间链接持有者可以编辑画布，请通过空间首页分享演示入口。

空间使用 Docker SDK，应用监听 `7860`。环境变量和验证流程见 [TieTie 发布与运维手册](https://github.com/chake111/TieTie/blob/main/docs/RELEASE_RUNBOOK.md)。`SOURCE_SHA` 记录本次空间文件对应的 GitHub 提交。

演示白板使用临时存储，空间重建后可能清空，请另存重要内容。免费实例休眠后可能需等待启动。

本空间发布的 TieTie 自有源码采用 [Apache License 2.0](LICENSE)。随附第三方文件保留各自的许可和署名。
