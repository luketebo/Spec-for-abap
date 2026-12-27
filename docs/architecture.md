# Spec for ABAP architecture

Spec for ABAP manages the lifecycle of an ABAP Change in a VS Code workspace.

- `src/runtime/` registers the workbench and Change commands.
- `src/workflow/documentSpace.ts` owns Change documents and state transitions.
- `src/workflow/sourceChange.ts` captures Git-based source evidence and creates linked Changes.
- `src/workflow/abapWorkbench/` presents definition, review, implementation, and acceptance in four phases while retaining the stored statuses.
- `src/workflow/acceptance.ts` checks the documented result and evidence reference before a reviewer confirms acceptance.

`change.json` is the canonical Change record. The target system identifier, Package, and Transport Request document intended scope. Approval is a record of a workflow decision. Change verification records a person's confirmation based on linked evidence.

Workspaces store Changes in `.spec-for-abap/document-space/`. Source snapshots, evidence, and existing Change records stay with the workspace. Local source scans record a Git or previous-scan baseline for comparison.

## Editor-independent FS review

`src/core/change.ts` creates the existing on-disk Change format. `src/core/spec.ts` exports FS analysis tasks, validates returned rules, and records approvals. Both modules run outside VS Code. The workbench uses them for FS import, task execution and approval. Its **AI 交接 · FS 解析** section is available when the active Change has an FS source.

After `npm run compile`, use these commands from the repository. Use the `changeDir` printed by `init`, or the directory of an existing Change.

```sh
node out/cli.js init /path/to/workspace /path/to/fs.md SD ZSD REQ-001 CHG-001
node out/cli.js export /path/to/change > task.json
node out/cli.js import /path/to/change result.json
node out/cli.js approve /path/to/change FULL_VERSION "Reviewer Name"
node out/cli.js list /path/to/change
```

Give `task.json` to the team's chosen AI and save its JSON response as `result.json`. Word and PDF imports retain the original file. On macOS the core can extract Word text through the system converter. If text cannot be extracted, use the same extracted UTF-8 text for both actions. The workbench prompts for it, and the CLI accepts it as the final argument. Record confirmed business answers under `## Confirmed Answers` in `clarification.md` and export a new task when the answers change.

Drafts and approval records live under the Change's `spec/` directory. The version hashes the draft and its source context. Approval records the supplied reviewer name and binds to that exact version. The workbench lists both under the selected Change and offers **批准 Spec 版本** in **AI 交接 · FS 解析**. Existing FS, TS, and implementation status transitions operate independently of this first Spec review flow.

The FS analysis task definition declares its task kind, instruction version, inputs, and expected artifact. Other AI stages can define their own task and result contracts. The extension exchanges files with the AI tool selected by the user.

The workbench exposes one **解析 FS** action. In VS Code settings, `specForAbap.ai.fsAnalysisExecutor` selects the execution adapter. The default `vscode-lm` adapter prompts for a model exposed to VS Code extensions and returns its draft directly. The `file` adapter offers task export or submission of the external agent’s result from the same action. Core receives both results through the same task contract and validates them before saving.

## Technical design basis and Workspace inspection

Entering technical design stores the approved Spec version in `change.json` as `technicalBasis`. The TS task reads that version's rules and confirmed answers. Approving a later Spec does not change the recorded basis. Manual FS can enter the TS phase through its existing approval path. A legacy or manual TS Change can adopt a current approved Spec when AI TS analysis first runs.

Use `node out/cli.js workspace /path/to/workspace [CHANGE_ID_OR_RELATIVE_DIR]` to discover Changes and view their status, technical basis, Transport and evidence references. The command uses the same Workspace reader as the VS Code workbench.

## ADT implementation

With an ABAP object open in ADT, the workbench can generate changes from its current source, the pinned Spec, and the approved TS. The result must identify approved rules and match the task context. The workbench shows a diff before applying anything. Explicit confirmation applies and saves the edit on the original ADT document, then invokes Check Object. Change-local artifacts retain the diff inputs and observed diagnostics. A missing diagnostic event is recorded without declaring a pass.
