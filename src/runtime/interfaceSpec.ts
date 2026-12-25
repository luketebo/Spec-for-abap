import vscode from 'vscode';

const EN = `# ABAP interface specification — Draft

> Review with the business owner, functional consultant, developer and tester.
> Empty fields are unknown, not approved defaults. Save this draft to your workspace when ready.

## Business intent and scope

- Business outcome:
- Source requirement / discussion reference:
- Business owner:
- Source system → target system:
- In scope / out of scope:

## Shared vocabulary

| Source context | Observable event | Target meaning | What it does not prove |
| --- | --- | --- | --- |
| | | | |

## Confirmed acceptance cases

Add rows only after the expected business outcome has been confirmed.
Use stable case IDs in implementation and test evidence. For example, distinguish receipt of a message from successful business posting.

| Case ID | Given (data / state) | When (event) | Then (observable outcome, including what must not happen) | Confirmed by / source | Test evidence |
| --- | --- | --- | --- | --- | --- |

## Open decisions — not acceptance tests

Do not turn these into expected values or implement affected behavior until the owner confirms the decision. Independent work may continue.

| Question ID | Scenario / ambiguity | Decision needed | Owner / source |
| --- | --- | --- | --- |

## Validation and sign-off

- Affected SAP objects / interfaces:
- ABAP Unit / ATC / integration test plan:
- Evidence and remaining gaps (including SAP environment availability):
- Business review status: Pending
`;

const ZH = `# ABAP 接口规格 — 草稿

> 与业务负责人、功能顾问、开发和测试共同评审。
> 空白表示未知，不是认可的默认值。准备好后自行保存到工作区。

## 业务意图与范围

- 业务目标：
- 原始需求 / 沟通记录引用：
- 业务负责人：
- 来源系统 → 目标系统：
- 范围内 / 范围外：

## 共同术语

| 来源上下文 | 可观察事件 | 目标系统含义 | 不能证明的结果 |
| --- | --- | --- | --- |
| | | | |

## 已确认的验收场景

仅在业务预期结果得到确认后添加场景。使用稳定的场景编号关联实现和测试证据。
例如，区分消息已接收和实际业务过账成功。

| 场景 ID | 前置数据 / 状态 | 触发事件 | 预期可观察结果（含不应发生的结果） | 确认人 / 来源 | 测试证据 |
| --- | --- | --- | --- | --- | --- |

## 待确认事项 — 非验收测试

负责人确认前，不要把这些问题转为预期值或实现受影响的行为。可以继续不受影响的工作。

| 问题 ID | 场景 / 歧义 | 需要确认的决策 | 负责人 / 来源 |
| --- | --- | --- | --- |

## 验证与评审

- 涉及的 SAP 对象 / 接口：
- ABAP Unit / ATC / 集成测试计划：
- 测试证据及未验证项（包括 SAP 环境是否可用）：
- 业务评审状态：待确认
`;

/** Open an editable, untitled draft; only the user chooses where to save it. */
export async function openAbapInterfaceSpec(): Promise<void> {
	const content = vscode.env.language.toLowerCase() === 'zh-cn' ? ZH : EN;
	const document = await vscode.workspace.openTextDocument({ language: 'markdown', content });
	await vscode.window.showTextDocument(document);
}
