<h1 align="center">Spec for ABAP</h1>

<p align="center">
  <!-- marketplace-readme:remove-start -->
  <a href="https://marketplace.visualstudio.com/items?itemName=luketebo.spec-for-abap"><img src="https://img.shields.io/badge/VS%20Code%20Marketplace-Install-007ACC?logo=visualstudiocode&logoColor=white&style=for-the-badge" alt="从 VS Code Marketplace 安装"></a>
  <a href="https://open-vsx.org/extension/luketebo/spec-for-abap"><img src="https://img.shields.io/badge/Open%20VSX-Install-6A4FB6?style=for-the-badge" alt="从 Open VSX 安装"></a>
  <br/>
  <!-- marketplace-readme:remove-end -->
  <img src="https://img.shields.io/github/v/release/luketebo/spec-for-abap?style=for-the-badge&label=Version" alt="版本" />
</p>

<p align="center">
  <a href="https://github.com/luketebo/spec-for-abap/blob/main/README.md">English</a> |
  简体中文
</p>

**在 VS Code 管理 ABAP Change，覆盖变更定义、规格评审、验收和追溯。**

## 当前功能

| 阶段 | 工作台支持的操作 |
| --- | --- |
| 定义 | 导入 FS 或从源码差异创建 Change，记录业务目的、变更范围和验收条件。 |
| 评审 | 跟踪待澄清问题，维护 TS，记录 FS、TS 和实施审批。 |
| 实施 | 记录目标系统、Package 和 Transport Request，更新 Change 的实施状态。 |
| 验收交付 | 填写验收结果和证据引用，经人工确认后标记为已验证，再归档。 |

## 快速开始

1. 打开工作区，运行 **Spec for ABAP: 打开 ABAP 规格开发工作台**。
2. 导入功能规格（FS），或右键已保存的 ABAP 源文件，选择 **扫描源码差异并创建 Change**。首次扫描以 Git HEAD 为基线。
3. 记录变更范围和验收条件，完成澄清与技术规格（TS）评审。记录目标系统标识。开始实施前，填写正式的 Package 和 Transport Request。
4. 随工作进展更新 Change。验收通过后，在 `validation.md` 将 `Acceptance result` 填为 `passed`，在 `Evidence reference` 填写测试报告路径或其他证据引用，然后在工作台确认并归档。

在 ADT 虚拟工作区中，如果工作区没有本地目录，先在工作台点击 **选择本地 Change 目录**，再导入磁盘上的 FS。插件会记住该工作区的选择，并将 Change 存放到所选目录下的 `.spec-for-abap/document-space/`。已有本地工作区目录时直接使用该目录。

## Change 记录

工作台统一在 `.spec-for-abap/document-space/` 读取和保存 Change。Change 元数据以 `change.json` 为准，早期生成的 YAML 文件保留作历史副本。

源码扫描保留差异和前后快照。活动 Change 对应同一源文件时，后续扫描采用上次快照作为基线，有差异时创建关联的增量 Change。团队共享的规格与验收证据可以纳入版本控制。

## 本次删减

- 移除了内置模型、SAP 连接服务及相关配置，并取消了自动打开聊天和自动生成 Agent 指引。目标系统标识作为 Change 字段填写。
- 将工作台的十个状态归纳为四个阶段。原有 Change 状态仍可读取，Git 分支、提交和状态报告移出常驻操作区。
- 停止生成和更新 `change.yaml`，统一以 `change.json` 保存 Change 元数据。
- 验收改为填写明确的通过结果和证据引用，再由人工确认。现有 FS、TS、澄清、任务和追踪文档仍可使用。

接口需求交接可使用[评审模板与可执行示例](docs/examples/interface-spec.md)，明确区分接收、过账与尚未确认的重试决策。

## 开发

运行 `npm ci`、`npm test`、`npm run lint` 和 `npm run package`。安装包生成在 `dist/spec-for-abap.vsix`。

## 许可证

[GPL-3.0-only](LICENSE)。
