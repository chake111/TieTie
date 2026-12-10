# 贴贴板（TieTie）设计 Token 与渲染常量清单

- **文档状态**：阶段 1 已确认
- **关联文档**：[SPEC.md](./SPEC.md) §2.3–§2.4、§4.4 | [ARCHITECTURE.md](./ARCHITECTURE.md) §3 | [ADR-003](./adr/ADR-003-frontend-and-renderer.md)
- **源码落地位置**：`packages/shared/src/tokens.ts`（常量与白名单）与 `apps/web/src/styles/tokens.css`（静态 CSS 类，兼容严格 CSP）

---

## 1. 画布、表面与全局字体

| Token 键 | 视觉值 | 用途与说明 |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F9FAFB` | 无限画布底色 |
| `--dot-color` | `#CBD5E1` | 微点阵圆点颜色（半径 `1.25px`，基础间距 `24px` 随缩放联动） |
| `--accent` | `#5B5CE6` | 主题强调色、主按钮背景、本地选中描边 |
| `--accent-hover` | `#4A4BD4` | 主按钮悬停态 |
| `--accent-ring` | `rgba(91, 92, 230, 0.20)` | 选中态柔和外阴影 |
| `--glass-bg` | `rgba(255, 255, 255, 0.88)` | 悬浮顶栏、工具栏、快捷条毛玻璃底色（`backdrop-filter: blur(12px)`） |
| `--glass-border` | `rgba(15, 23, 42, 0.08)` | 毛玻璃细边框 |
| `--text-primary` | `#0F172A` | 标题、主要文案 |
| `--text-body` | `#1E293B` | 便签/图形/批注正文、分区标题 |
| `--text-secondary` | `#475569` | 工具栏图标默认态、说明文字 |
| `--text-muted` | `#64748B` | 作者署名、辅助元信息 |
| `--danger` | `#F43F5E` | 删除操作、错误提示 |
| `--font-sans` | `'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', system-ui, -apple-system, sans-serif` | 本地安全中文字体栈（移除外部 Google Fonts CDN，满足严格 CSP `font-src 'self'`） |

---

## 2. 同步白名单枚举与静态 CSS 映射

CRDT 共享文档中**只存储语义键名**，渲染层通过读时规范化函数映射至对应静态 CSS 类或 SVG 颜色值；任何非法值回退至各自默认值。

### 2.1 便签与基础图形配色（`StickyColor` / `ShapeColor`）

| 语义键 | 适用对象 | 默认角色 | 静态 CSS 类 | 背景色 | 边框色 | 中文标签 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `yellow` | 便签、图形 | 便签默认 | `.tone-card-yellow` | `#FEF08A` | `rgba(15, 23, 42, 0.08)` | 柠檬黄 |
| `pink` | 便签、图形 | — | `.tone-card-pink` | `#FBCFE8` | `rgba(15, 23, 42, 0.08)` | 樱花粉 |
| `blue` | 便签、图形 | — | `.tone-card-blue` | `#BAE6FD` | `rgba(15, 23, 42, 0.08)` | 晴空蓝 |
| `green` | 便签、图形 | — | `.tone-card-green` | `#BBF7D0` | `rgba(15, 23, 42, 0.08)` | 薄荷绿 |
| `white` | 仅图形 | 图形默认 | `.tone-card-white` | `#FFFFFF` | `rgba(15, 23, 42, 0.14)` | 纯白 |

### 2.2 背景分区配色（`ZoneColor`，默认 `slate`）

| 语义键 | 静态 CSS 类 | 背景填充 | 虚线边框（`1.5px dashed`） | 中文标签 |
| :--- | :--- | :--- | :--- | :--- |
| `slate` | `.tone-zone-slate` | `#F8FAFC` | `#CBD5E1` | 浅岩灰 |
| `amber` | `.tone-zone-amber` | `#FFFBEB` | `#FDE68A` | 琥珀黄 |
| `green` | `.tone-zone-green` | `#F0FDF4` | `#BBF7D0` | 清新绿 |
| `blue` | `.tone-zone-blue` | `#EFF6FF` | `#BFDBFE` | 浅天蓝 |
| `rose` | `.tone-zone-rose` | `#FFF1F2` | `#FECDD3` | 柔和粉 |

### 2.3 自由画笔与箭头连线配色（`StrokeColor`）

| 语义键 | 默认角色 | SVG 描边 / Marker 填充 | 中文标签 |
| :--- | :--- | :--- | :--- |
| `ink` | 画笔默认 | `#1E293B` | 墨黑 |
| `indigo` | 连线默认 | `#5B5CE6` | 靛蓝 |
| `orange` | — | `#F97316` | 珊瑚橙 |
| `emerald` | — | `#10B981` | 翡翠绿 |

- 共享 SVG `<marker>` 池固定预置上述 4 个 ID：`#tietie-arrow-ink`、`#tietie-arrow-indigo`、`#tietie-arrow-orange`、`#tietie-arrow-emerald`（加可选选中态描边高亮），避免按连线数量重复创建 `<marker>` 节点。

### 2.4 访客头像、光标与远端选中描边（`AvatarColor`，默认 `indigo`）

| 语义键 | 静态 CSS 类前缀 | 色值 | 用途 |
| :--- | :--- | :--- | :--- |
| `indigo` | `.tone-peer-indigo` | `#5B5CE6` | 头像背景、光标指针与标签、远端选中 `outline` |
| `pink` | `.tone-peer-pink` | `#EC4899` | 同上 |
| `orange` | `.tone-peer-orange` | `#F97316` | 同上 |
| `emerald` | `.tone-peer-emerald` | `#10B981` | 同上 |
| `sky` | `.tone-peer-sky` | `#0EA5E9` | 同上 |
| `violet` | `.tone-peer-violet` | `#8B5CF6` | 同上 |
| `rose` | `.tone-peer-rose` | `#F43F5E` | 同上 |
| `amber` | `.tone-peer-amber` | `#F59E0B` | 同上 |

### 2.5 字号、连线线型与表情白名单

| 枚举名 | 合法值集合 | 默认值 | 视觉规格 |
| :--- | :--- | :--- | :--- |
| `FontSize` | `sm \| md \| lg` | `md` | `.fs-sm`: `13px / 1.5`；`.fs-md`: `16px / 1.5`；`.fs-lg`: `19px / 1.45` (`font-weight: 500`) |
| `ArrowStyle` | `solid \| dashed` | `solid` | 线宽 `2.5px`，`stroke-linecap: round`；`dashed` 使用 `stroke-dasharray: 7 5` |
| `ReactionEmoji` | `🔥 \| ❤️ \| 👍 \| 💀 \| 😂` | 无（非法忽略） | 胶囊按钮 `11px`，高度 `22px`；新增时触发本地 `1.3s` 向上飘浮淡出动效 |

---

## 3. 几何边界、默认尺寸与缩放约束

| 类别 | 维度 / 常量 | 数值 | 读时规范化与交互规则 |
| :--- | :--- | :--- | :--- |
| **世界坐标** | `WORLD_MIN` / `WORLD_MAX` | `-50000` / `50000` | 非有限值回退 `0`；超出夹逼至 `[-50000, 50000]` |
| **视口缩放** | `ZOOM_MIN` / `ZOOM_MAX` | `0.25` / `2.50` | 滚轮缩放步进因子 `1.09` / `0.92`；按钮步进 `±0.15` |
| **Auto-Fit 缩放** | `FIT_ZOOM_MIN` / `FIT_ZOOM_MAX` | `0.25` / `1.00` | 留白：左右 `56px`、顶 `84px`、底 `96px`；空画布复位 `(0, 0, 1.0)` |
| **背景分区（Zone）** | 默认 / 最小 / 最大 | `440×680` / `240×180` / `4000×4000` | 圆角 `24px`；顶部标题胶囊与外框 `12px` 命中热区，内部空白穿透 |
| **便签（Sticky）** | 默认 / 最小 / 最大 | `185×195` / `140×120` / `800×1200` | 圆角 `14px`；视觉高度 `min-height: h; height: auto`（纯本地长高，不写回共享文档） |
| **矩形（Rect）** | 默认 / 最小 / 最大 | `164×88` / `80×56` / `800×800` | 圆角 `16px`；非编辑态居中裁剪并显示溢出渐隐/省略指示，双击编辑态可见全文 |
| **圆形（Circle）** | 默认 / 最小 / 最大 | `128×128` / `72×72` / `600×600` | 圆角 `9999px`；**强制正圆**，读时取 `d = clamp(min(w, h), 72, 600)` 同时作为宽与高 |
| **批注气泡（Comment）** | 展开宽 / 折叠图钉 | `248px`（高自适应） / `34×34` | 圆角 `16px 16px 16px 4px`；展开/折叠状态仅存本地内存视图态 |
| **自由画笔（Pen）** | 线宽 / 采样上限 / 抽稀阈值 | `3.5px` / `≤ 1000 点` / 世界距离 `≥ 2.5px` | 读时过滤非有限坐标点并截断至前 `1000` 点；点集相对笔迹基准 `(x, y)` 存储 |
| **连线曲线（Arrow）** | 弧度偏移 / 反向分离 | `min(68, dist * 0.14)`，双边存在时最小法向偏移 `24px` | 两端点距 `< 1px` 零距离保护不输出 `NaN`；中点标签取贝塞尔 `t = 0.5` |
| **复制偏移（Duplicate）** | `DUPLICATE_OFFSET` | `(+24px, +24px)` | 结果坐标夹逼在 `[-50000, 50000]` 内 |

---

## 4. 7 层确定性 Z-Order 层次表

严格对应 [SPEC.md](./SPEC.md) §2.4，所有层均位于 `.world-layer` 内（世界坐标空间），Chrome UI 位于独立顶层固定定位容器内：

| 层级序号 | 图层名称 | `z-index` | 层内排序规则 |
| :---: | :--- | :---: | :--- |
| 1 | 背景分区层（Zones） | `10` | 同步 `zIndex` 升序，同值按 `id` 字典序升序 |
| 2 | 连线路径层（SVG Bottom） | `20` | 按去重后可见连线 `id` 字典序 |
| 3 | 便签与图形层（Elements） | `30` | 同步 `zIndex` 升序，同值按 `id` 字典序升序（新建取当前最大 `zIndex + 1`） |
| 4 | 箭头端头与自由画笔层（SVG Top） | `40` | 箭头端头在先，自由画笔在后（按 `id` 字典序） |
| 5 | 连线中点文字标签层（Labels） | `50` | 按可见连线 `id` 字典序 |
| 6 | 批注气泡层（Comments） | `60` | 按 `createdAt` 升序，同值按 `id` 字典序 |
| 7 | 远端光标、飘浮表情与框选矩形层 | `70` | 头像、光标和选中描边按每个连接的 Awareness clientID 渲染；浏览器持久 clientId 用于署名与表情去重，选框置顶于该层 |
| Chrome | 悬浮快捷条 / 顶底工具栏 / 横幅 / Toast | `100` / `110` / `115` / `120` | 屏幕坐标空间，不受画布缩放影响 |

---

## 5. 文本长度软上限（按 Unicode 码点计数）

统一使用 `[...str].length`（Unicode Code Points，避免截断 Emoji/代理对）校验：

| 字段 | 软上限（码点） | 特殊规则 |
| :--- | :---: | :--- |
| 白板标题 | `100` | 清空失焦回退「未命名白板」 |
| 分区标题 | `100` | 清空失焦回退「未命名分区」 |
| 连线标签 | `100` | 允许为空字符串（不展示标签胶囊） |
| 访客昵称 | `24` | 剥离 Unicode 控制字符（`\p{Cc}`）与双向覆写字符（`U+202A–U+202E`, `U+2066–U+2069`, `U+200E–U+200F`, `U+061C`） |
| 便签正文 | `2000` | IME 组合期间不截断，`compositionend` 后校验截断；读时硬保护上限 `8000` 防篡改客户端拖垮排版 |
| 图形正文 | `200` | 同上（读时硬保护上限 `1000`） |
| 批注正文 | `2000` | 新建空/纯空白批注按 `Esc` 或失焦自动丢弃不入撤销栈（读时硬保护上限 `8000`） |
