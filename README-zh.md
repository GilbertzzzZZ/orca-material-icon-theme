<p align="center">
  <img src="logo.png" alt="Material Icon Theme logo" width="112" height="112" />
</p>

<h1 align="center">Material Icon Theme for Orca</h1>

<p align="center"><em>为 Orca 打造的 Material Design 文件与文件夹图标主题 —— 单一入口自动适配深浅色，零权限即装即用</em></p>

<p align="center">
  <a href="https://github.com/GilbertzzzZZ/orca-material-icon-theme/releases"><img src="https://img.shields.io/badge/version-1.0.0-4CAF50?style=flat-square&labelColor=263238" alt="Version" /></a>
  <img src="https://img.shields.io/badge/Orca-%E2%89%A51.4.246-1976D2?style=flat-square&labelColor=263238" alt="Orca >= 1.4.246" />
  <img src="https://img.shields.io/badge/execution-data%20only-43A047?style=flat-square&labelColor=263238" alt="Data only" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1976D2?style=flat-square&labelColor=263238" alt="MIT License" /></a>
</p>

<p align="center"><a href="README.md">English</a> | <b>简体中文</b></p>

<p align="center">
  <img src="docs/_assets/cover.png" alt="Material Icon Theme for Orca 封面，展示成对闭合/展开文件夹图标与精选文件图标" width="100%" />
</p>

---

## 效果预览

| 深色主题 | 浅色主题 |
| --- | --- |
| ![深色主题工作区](docs/_assets/dark.png) | ![浅色主题工作区](docs/_assets/light.png) |

![内置全部 348 个文件与文件夹图标总览](docs/_assets/gallery.png)

## 特性

- **满额 512 项精选映射**（贴合 Orca 上限），内置 **348 个独立 SVG**：
  - 3 个默认槽位（`file`、`folder`、`folder-open`）
  - 202 个文件扩展名（含 `d.ts`、`test.ts`、`gitlab-ci.yml` 等多段后缀，以及知识库常用的 `.canvas` 与 `.base`）
  - 115 个精确文件名（`package.json`、`tsconfig.json`、`Dockerfile`、`Makefile`、`README.md`、`AGENTS.md`、`CLAUDE.md`、`CODEOWNERS`、`.env.local` 等）
  - 96 组**成对**文件夹图标（共 192 个槽位：每个目录均含闭合态与展开态 SVG，展开不会退回通用文件夹）
- **单一主题入口，自动适配深浅色界面**：
  - 在 Orca 的 **Icon theme** 下拉菜单中仅注册 **Material Icon Theme** 一项，切换深浅色模式时无需手动更换图标主题
  - 对上游深浅色配色不同的单色图标（`vercel.svg`、`next.svg`、`deno.svg`、`cursor.svg`、`bashly-settings.svg`）统一转为 `fill="currentColor"`，由 Orca 原生遮罩机制自动在深色背景显示浅色、在浅色背景显示深色
- **零运行时代码、零权限弹窗**：纯声明式 `execution: "data"` 插件，所有 SVG 已在构建期按 Orca 渲染器白名单规范化并随仓库提交。
- **上游来源可追溯**：由锁定版本的 `material-icon-theme@5.38.1` 确定性生成。

## 安装

要求 Orca `>= 1.4.246`。

可在 Orca 插件市场搜索 **Material Icon Theme** 安装，或直接通过命令行安装：

```sh
orca plugin install GilbertzzzZZ/orca-material-icon-theme
```

安装后打开 **Settings → Appearance → Icon theme**，选择 **Material Icon Theme** 即可生效。

### 本地目录开发加载

```sh
git clone https://github.com/GilbertzzzZZ/orca-material-icon-theme.git
cd orca-material-icon-theme
orca plugin dev load .
```

卸载临时开发加载：

```sh
orca plugin dev unload local.material-icon-theme
```

## 与 VS Code / Obsidian 版本的差异

Orca 图标主题采用静态声明式资源包机制，存在明确的安全与体积上限：

- **单主题最多 512 项映射**：通过 [`scripts/priority.json`](scripts/priority.json) 优先收录高频目录、扩展名与配置文件，剩余预算按独立图标轮转补齐；未收录的 Orca 兼容条目见 [`COVERAGE.md`](COVERAGE.md)。
- **文件夹严格成对**：Orca 展开态按 `folderNamesExpanded ?? icons['folder-open'] ?? folderNames` 解析，因此每个文件夹同时占用 2 个槽位（闭合 + 展开）。
- **不支持目录限定文件名与根文件夹槽位**：Orca 禁止 `fileNames` 包含 `/` 与 `\`，也没有 `rootFolderNames` 字段。
- **无运行时设置页与自定义规则 UI**：纯数据插件不执行脚本；如需调整映射，请修改 `scripts/priority.json` 后重新构建。
- **SVG 构建期规范化**：自动展平 `<use>` 与渐变 `xlink:href`，剥离白名单外元数据属性，并确保每个 SVG 包含 `xmlns` 与有效数值 `viewBox`。

完整架构与契约说明见 [`docs/designs/orca-material-icon-theme.md`](docs/designs/orca-material-icon-theme.md)。

## 开发与校验

```sh
npm ci
npm run build         # 重新生成 icons/ 与 COVERAGE.md
npm run build:check   # 校验提交产物是否与构建输出一致
npm test              # 运行清单、SVG 安全、配对、覆盖率、确定性与发布核验测试
npm run validate      # 运行 orca plugin validate . --json
```

上游升级与版本发布流程见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

## 致谢与许可

- 插件仓库采用 [MIT 许可证](LICENSE)。
- 内置图标资源（`icons/files/*.svg`、`icons/folders/*.svg`）源自 [`material-icon-theme`](https://www.npmjs.com/package/material-icon-theme)（MIT 许可证），署名信息见 [`NOTICE`](NOTICE)。
- 插件标志（`logo.svg`、`logo.png`）源自 Philipp Kief / Material Extensions，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可，署名信息见 [`NOTICE`](NOTICE)。
