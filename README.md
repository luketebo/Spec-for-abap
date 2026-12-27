<h1 align="center">Spec for ABAP</h1>

<p align="center">
  <!-- marketplace-readme:remove-start -->
  <a href="https://marketplace.visualstudio.com/items?itemName=luketebo.spec-for-abap"><img src="https://img.shields.io/badge/VS%20Code%20Marketplace-Install-007ACC?logo=visualstudiocode&logoColor=white&style=for-the-badge" alt="Install from VS Code Marketplace"></a>
  <a href="https://open-vsx.org/extension/luketebo/spec-for-abap"><img src="https://img.shields.io/badge/Open%20VSX-Install-6A4FB6?style=for-the-badge" alt="Install from Open VSX"></a>
  <br/>
  <!-- marketplace-readme:remove-end -->
  <img src="https://img.shields.io/github/v/release/luketebo/spec-for-abap?style=for-the-badge&label=Version" alt="Version" />
</p>

<p align="center">
  English |
  <a href="https://github.com/luketebo/spec-for-abap/blob/main/README.zh-cn.md">简体中文</a>
</p>

**Manage ABAP Changes in VS Code, from specification and review to acceptance and traceability.**

## Quick start

1. Open a workspace and choose **Spec for ABAP: Open ABAP Spec Workbench**.
2. Import a functional specification (FS), or right-click a saved ABAP source file and choose **Scan Source Diff and Create Change**. The first scan compares against Git HEAD.
3. Record the scope and acceptance criteria, resolve open questions, and review the technical specification (TS). Record the target system, package, and Transport Request where applicable.
4. Update the Change as work progresses. In `validation.md`, set `Acceptance result` to `passed` after acceptance and fill in `Evidence reference` with a test report path or other evidence. Confirm acceptance and archive the Change in the workbench.

In an ADT virtual workspace with no local workspace folder, choose **选择本地 Change 目录** in the workbench before importing a local FS. The extension remembers the folder for that workspace and stores Changes under `.spec-for-abap/document-space/` inside it. If the workspace already includes a local folder, the extension uses that folder.

## Change records

The workbench reads and writes Change records in `.spec-for-abap/document-space/`. `change.json` is the source of truth for metadata. Earlier YAML files are retained as historical copies.

Source scans preserve the diff and before/after snapshots. Rescanning the same active source Change uses its last snapshot as the baseline. Later scans with changes create linked incremental Changes. Include specifications and acceptance evidence in version control when the team needs a shared record.

For interface handoffs, use the [review template and executable example](docs/examples/interface-spec.md). Keep receipt, posting and unconfirmed retry decisions distinct.

## Development

Run `npm ci`, `npm test`, `npm run lint`, and `npm run package`. Packaging produces `dist/spec-for-abap.vsix`.

## License

[GPL-3.0-only](LICENSE).
