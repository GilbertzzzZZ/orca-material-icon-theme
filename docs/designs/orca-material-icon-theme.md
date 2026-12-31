---
status: active
---

# Orca Material Icon Theme 设计

## 目标与定位

将 `material-icon-theme` 的 Material Design 文件与文件夹图标集封装为原生 Orca `icon-theme` 插件（插件 ID `material-icon-theme`），为 Orca 文件树提供单一 **Material Icon Theme** 选项，并通过 `currentColor` 单色遮罩自动适配深浅色界面。

插件采用零运行时代码的 `execution: "data"` 声明式架构，所有主题清单与 SVG 资产由构建脚本从锁定的 `material-icon-theme` 正式版本确定性生成并提交入库，用户安装与启用时无需授权任何系统权限，也无需 Orca 代为执行构建命令。

## 已核实的 Orca 插件契约

以下约束核对自 Orca v1.4.327 的插件校验器、主进程加载器与渲染器实现：

- **清单规范（`orca-plugin.json`）**：
  - `manifestVersion` 固定为 `2`，`execution` 固定为 `"data"`，不包含 `main`、`capabilities` 与 `pluginApi`（`data` 插件禁止声明 `pluginApi`）。
  - `id` 使用 kebab-case 且不得以 `orca-` 开头（`orca-` 前缀留给官方插件）；`publisher` 省略，由 Orca 根据仓库所有者自动推导（GitHub 安装为 `gilbertzzzzz.material-icon-theme`，本地开发加载为 `local.material-icon-theme`）。
  - `engines.orca` 至少为 `>=1.4.246`（省略 `publisher` 的最低版本要求）。
  - `icon` 须为静态正方形 PNG/WEBP，尺寸不小于 128×128，体积不超过 256 KB。
  - `contributes.iconThemes` 最多支持 32 套主题，每项包含唯一 `id`、`title` 与相对根目录的 `path`。
  - 市场展示素材：`cover` 须为静态 PNG/JPEG/WEBP（不小于 800×500、不超过 1,024 KB，`alt` 1–160 字符）；`screenshots` 最多 6 张（不小于 1,280×800、单张不超过 1,536 KB、最长边不超过 4,096 像素，`alt` 1–160 字符、`caption` 1–120 字符、`theme` 可选 `"dark"` 或 `"light"`）；全部图片总体积不超过 8 MiB。
- **主题 JSON 契约（`schemaVersion: 1`）**：
  - 仅允许 6 个顶层字段：`schemaVersion`、`icons`、`fileNames`、`fileExtensions`、`folderNames`、`folderNamesExpanded`。不支持 VS Code 的 `light` 内嵌对象、`rootFolderNames` 与 `languageIds`。
  - `icons` 槽位仅允许 `file`、`folder`、`folder-open`。
  - 单套主题文件不超过 65,536 字节（64 KiB），须为无 BOM 的 UTF-8 JSON。
  - 单套主题映射总数（`icons` 槽位加四张映射表项数之和）不超过 512。
  - 单套主题引用去重后的 SVG 数量不超过 512，单个 SVG 不超过 65,536 字节（64 KiB），全部去重 SVG 的 UTF-8 总字节数不超过 4,194,304 字节（4 MiB）。
  - 插件目录树总条目数不超过 2,000（宿主遍历同时计入文件与目录），总体积不超过 50 MiB。
  - 宿主加载 `theme.json` 时会将映射键统一转为小写并拒绝大小写冲突；文件名与文件夹名长度 1–128，不得含 `/`、`\` 或控制字符；扩展名须匹配 `/^[A-Za-z0-9][A-Za-z0-9+._-]{0,31}$/`（不含前导点）。本仓库在构建期直接以小写输出全部键，确保跨平台确定性。
  - 引用路径须与磁盘文件名大小写完全一致。
- **渲染器匹配与文件夹成对约束**：
  - 文件解析顺序：`fileNames[basename]` → `fileExtensions`（多段扩展名按最长后缀优先）→ `icons.file`。
  - 文件夹解析顺序（展开态）：`folderNamesExpanded[name]` → `icons['folder-open']` → `folderNames[name]` → `icons.folder`。
  - 由于全局 `icons['folder-open']` 的优先级高于闭合态 `folderNames[name]`，任何出现在 `folderNames` 中的目录都必须在 `folderNamesExpanded` 中有对应的展开态图标，否则展开时会退回通用展开文件夹。构建脚本以原子方式为每个文件夹预留 2 个槽位，保证 100% 成对。
- **渲染器 SVG 白名单与本仓库构建期强化**：
  - 宿主白名单仅允许标签：`svg`、`g`、`path`、`circle`、`ellipse`、`rect`、`line`、`polyline`、`polygon`、`title`、`desc`、`defs`、`clipPath`、`mask`、`linearGradient`、`radialGradient`、`stop`。
  - 宿主渲染器净化函数（`u_`）仅保留白名单属性（并移除含命名空间前缀的属性后再序列化为 `image/svg+xml`），会剥离 `<style>`、`class`、`<use>`、`xlink:href`、`href`、`<filter>`、`<image>`、`<text>`、`<metadata>`、`<!DOCTYPE>`、`<!ENTITY>`、事件属性与外部 `url(...)`，不强制要求数值 `viewBox`。
  - **本仓库构建期强化策略**：除满足宿主安全底线外，额外要求每个输出 SVG 均带根 `xmlns="http://www.w3.org/2000/svg"`、有效数值 `viewBox`、全局唯一 `id`、经 DTD-free XML 结构与实体解码校验，并预先移除非白名单属性，以保证 `background: url(blob) center / contain` 缩放准确且运行时零静默丢失。

## 单主题与深浅色自适应策略

插件通过 `contributes.iconThemes` 仅注册一套主题 `material-icon-theme`（**Material Icon Theme**，指向 `icons/theme.json`），避免在 Orca 的 **Icon theme** 下拉菜单中拆分出多套重复选项：

- **彩色 Material 图标**：保留上游原始配色（343 个 SVG），在深色与浅色界面下均保持清晰辨识度。
- **单色自适应图标**：当上游默认版本与 `*_light` 版本均为无渐变、无描边的单实心填充且颜色不同时，构建脚本在构建期将其填充改为 `fill="currentColor"`，目前覆盖 5 个文件图标：`icons/files/bashly-settings.svg`、`icons/files/cursor.svg`、`icons/files/deno.svg`、`icons/files/next.svg` 与 `icons/files/vercel.svg`。
- **Orca 单色遮罩条件**：Orca v1.4.327 渲染器（`u_()` / `l_()`）在整图唯一非 `none` 绘制色为 `currentColor` 且 `defs`/`clipPath`/`mask`/`symbol` 外不存在未填充可绘制图形时，自动切换为 `background-color: currentColor` 加 CSS `mask` 渲染，使单色图标随界面前景色在深浅色模式间自动反色。

## 市场展示素材

`docs/_assets/` 保存 Orca 社区插件市场与 README 共用的静态 16:10（1600×1000）PNG 展示图，全部内联使用本仓库 `icons/` 中真实生成的 SVG 资产：

- `docs/_assets/cover.png`：市场封面图，展示成对文件夹、精选文件图标与 `currentColor` 自适应图标。
- `docs/_assets/dark.png`：深色界面工作区示意（`theme: "dark"`）。
- `docs/_assets/light.png`：浅色界面工作区示意（`theme: "light"`），体现单主题下 `currentColor` 自动切换为深色墨迹。
- `docs/_assets/gallery.png`：全部 348 个内置文件夹与文件 SVG 总览。

## 与 `obsidian-material-icon-theme` 的继承与取舍

| 能力 | 处置方式 | 说明 |
| --- | --- | --- |
| 上游 `material-icon-theme` 图标与锁文件溯源 | 完整继承 | 固定 `material-icon-theme@5.38.1`，保留 `verify-release.mjs` 与 `NOTICE` 署名 |
| 文件夹闭合与展开双态图标 | 完整继承并加固 | 严格成对分配 `folderNames` 与 `folderNamesExpanded`，避免展开态退回通用图标 |
| 最长复合扩展名与大小写不敏感匹配 | 原生继承 | 由 Orca 渲染器原生实现，构建期统一输出小写键 |
| `.canvas` 与 `.base` 知识库扩展名映射 | 完整继承 | 通过 `scripts/priority.json` 的 `customExtensions` 映射至 `flow` 与 `database` |
| 浅色与深色两套清晰度方案 | 原生适配 | 因 Orca 单主题不支持内嵌 `light` 对象，改用单一主题并将 5 个单色差异图标转为 `currentColor`，由 Orca 自动随深浅色反色 |
| 全部 3,500+ 规则全量打包 | 裁剪适配 | 受 Orca 单主题 512 映射上限约束，由 `scripts/priority.json` 优先收录高频目录、扩展名与配置文件 |
| 目录限定文件名（如 `.github/FUNDING.yml`） | 放弃 | Orca `fileNames` 禁止包含路径分隔符 `/` 与 `\` |
| 根文件夹独立图标槽位 | 放弃 | Orca `iconThemes` schema 不支持 `rootFolderNames` |
| 运行时自定义规则、开关、图标选择器与 10 语言设置页 | 放弃 | Orca `data` 插件无运行时脚本与设置面板 |
| 内联 DOM 渲染与 `MutationObserver` | 放弃 | 由 Orca 原生文件树通过 Blob URL CSS 渲染 |

## 构建与 SVG 规范化流水线

- **输入**：锁定的 `node_modules/material-icon-theme`（`generateManifest()` 与 `icons/*.svg`）和 `scripts/priority.json`。
- **预算分配（固定上限 512 项）**：
  1. 预留 3 个默认槽位（`file`、`folder`、`folder-open`）。
  2. 按顺序纳入 `scripts/priority.json` 中的 `essentials`（文件夹成对占 2 槽，扩展名与文件名各占 1 槽；未知键直接报错，避免拼写失误静默失效）。
  3. 剩余预算优先补齐尚未出现过的独立文件或扩展名图标，再按轮次均匀补充额外映射；仅剩 1 个槽位时跳过成对文件夹，确保绝不产生孤立目录项。
- **SVG 构建期规范化（零静默丢失）**：
  - 移除 XML 声明、注释及非白名单编辑器/元数据属性（如 `xml:space`、`xmlns:xlink`、`class`、`data-name`、`data-mit-no-recolor`、`aria-label`、`paint-order`、`image-rendering`、`text-rendering`）。
  - 若上游未来出现 `<style>` 类选择器，将类声明内联到目标元素的 `style` 属性并移除 `<style>` 与 `class`。
  - 展平渐变继承：将 `<linearGradient>` / `<radialGradient>` 上的 `xlink:href` / `href` 指向的父渐变属性与 `<stop>` 子元素内联到当前渐变，避免 Orca 剥离 `xlink:href` 后渐变丢失色标。
  - 展平 `<use>` 引用：将 `<use xlink:href="#id" .../>` 替换为 `<g ...>` 包裹对应 `<defs>` 图形内容（移除重复 `id` 并合并原元素属性），并清理不再被引用的 `<defs>` 子元素，避免文件夹图案（如 `folder-cloud-functions`、`folder-css`）被 Orca 剥离。
  - 补全并校验 `xmlns="http://www.w3.org/2000/svg"` 与有效数值 `viewBox`。
  - 对 `<script>`、`<image>`、`<foreignObject>`、`<filter>`、`<text>`、外部 URL、`on*` 属性、超 64 KiB 或白名单外残留元素/属性直接构建失败。
- **输出**：`icons/theme.json`、`icons/files/*.svg`、`icons/folders/*.svg` 与 `COVERAGE.md`。支持 `--check` 模式按字节校验提交产物与构建输出完全一致。

## 质量与验证门禁

1. `npm run build:check`：确保提交入库的 `icons/` 与 `COVERAGE.md` 可由当前锁文件与规则确定性复现。
2. `npm test`：覆盖清单与市场图片契约、单主题结构与体积上限、文件夹 100% 成对、精确大小写路径与零孤立 SVG、逐文件 Orca 白名单与安全校验、`currentColor` 单色判定与转换单测、关键映射断言、跨地区构建确定性及发布来源核验。
3. `orca plugin validate . --json`：通过 Orca 宿主离线严格校验，确认 `valid: true` 且 `needsApproval: false`。
4. 实机加载核验：通过 `orca plugin dev load` 加载开发目录，确认 `orca plugin list --json` 识别 `execution: "data"` 与 `types: ["icon-theme"]` 且 `orca plugin logs` 无错误，随后卸载临时加载以保持宿主整洁。
