# Orca Material Icon Theme 仓库规则

本仓库维护公开的 [Orca](https://github.com/stablyai/orca) 文件与文件夹图标主题插件，插件 ID 为 `material-icon-theme`（仓库名带 `orca-` 前缀，插件 ID 不带，因 `orca-` 前缀留给官方插件）。

## 架构与约定

- **插件形态**：`execution: "data"` 的零运行时声明式插件，`orca-plugin.json` 使用 manifest v2 且省略 `publisher`（由 Orca 按仓库所有者推导），只注册单一主题 `material-icon-theme`（`icons/theme.json`）。
- **深浅色自适应**：对上游默认与 `*_light` 版本均为单实心填充且配色不同的图标，构建期转为 `fill="currentColor"`，交由 Orca 原生遮罩机制自动随深浅色界面反色（不生成 `icons/theme-light.json` 或 `*-light.svg`）。
- **市场展示素材**：`docs/_assets/` 存放 1600×1000 静态 PNG（`cover.png`、`dark.png`、`light.png`、`gallery.png`），受 `orca-plugin.json` 与测试套件尺寸及体积校验约束。
- **生成产物入库**：Orca 从 Git 仓库或标签安装插件时不会代为执行构建，`icons/` 与 `COVERAGE.md` 必须由 `npm run build` 生成后一并提交，禁止手工修改。
- **文件夹成对约束**：Orca 展开态优先匹配 `folderNamesExpanded`，其次是全局 `icons['folder-open']`，因此 `folderNames` 中的每个目录都必须同时存在于 `folderNamesExpanded`。
- **SVG 白名单与安全**：所有 SVG 在构建期完成规范化与白名单检查（展平 `<use>` 与渐变 `xlink:href`，剥离非白名单属性，禁止脚本、外部 URL、`<!DOCTYPE>` 与超 64 KiB 文件）。

## 常用命令

- `npm ci`：按锁文件安装上游 `material-icon-theme`。
- `npm run build`：重新生成 `icons/` 与 `COVERAGE.md`。
- `npm run build:check`：校验提交产物与构建输出字节一致。
- `npm test`：运行清单、SVG 安全、映射覆盖、确定性与发布溯源测试。
- `npm run validate`：调用 `orca plugin validate . --json` 执行 Orca 宿主校验。

## 动手前先读

- 改构建策略、单主题自适应逻辑或映射规则前，先读 [设计文档](docs/designs/orca-material-icon-theme.md)。
- 升级上游版本或发布标签前，先读 [贡献与发布指南](CONTRIBUTING.md)。

## 公开边界

本仓库公开，任何提交、测试样例、日志与文档都不得包含公司信息、私有仓库名、个人机器名、本机绝对路径或邮箱。
