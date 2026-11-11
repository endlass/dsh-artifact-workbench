# Artifact Workbench — 项目约定（AGENTS.md 草案）

## 这是什么

- DSH 右侧栏「交付物工作台」插件：接管 `.pptx` / `.pdf` / `.html` / `.drawio` / `.mmd` 预览与批注（PPTX 可编辑），
  批注落 sidecar JSON，可整理成修改指令回给 Agent。
- 仓库：`~/dsh-src/dsh-artifact-workbench`；npm 包名 `dsh-artifact-workbench`（0.15.0 起统一命名，旧名见 MIGRATION.md）。

## 入口与文档

- 契约文档是验收基准：`CONTRACT.md`、`EDIT-CONTRACT.md`、`EDIT-UX-CONTRACT.md`、`P0/P2/P3/P4-*.md`、`COMPLIANCE.md`。
- 变更记录：`CHANGELOG.md`；迁移：`MIGRATION.md`；安全：`SECURITY.md`。

## 常用命令

- `npm run check` — 静态/契约检查。
- `npm test` — 全量测试（host/annotation/edit/pdf/html/diagram/editor/feishu/regression 等）。
- `npm run test:smoke` — 快速冒烟（改前端/资源后先跑）。
- `npm run build:extensions` — 构建 drawio 扩展资源。

## 约定

- **契约先行**：行为/接口变更先对照 `*CONTRACT*.md`，改完同步更新契约与 CHANGELOG。
- **兼容旧数据**：annotation sidecar、旧 storage 目录、历史批注不做破坏性迁移（迁移逻辑要可回滚）。
- **测试是门槛**：涉及 host/HTTP/编辑/导出路径的改动必须过 `npm test` 对应子集；发布前 `prepublishOnly` 自动 `check+test`。
- 发布由 tag`v*` 触发的 npm workflow 负责；不在本地手动乱发版本。
- 不把用户交付物/批注内容写进仓库或日志。

## 当前方向

- 0.15.x：双支持 drawio + Mermaid、h5 浏览体验、Excel 只预览；后续方向=接飞书云文档评论流。
- 验收补充：真会话打开 pptx/pdf/html/drawio，做一轮批注→整理→回传。
