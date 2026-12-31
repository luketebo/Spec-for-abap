# ABAP interface specification / ABAP 接口规格示例

This fictional accounting interface is for local review and tests only, not a live SAP or middleware integration. / 本示例为虚构财务接口，仅用于本地评审与测试，不涉及真实 SAP 或中间件。

## Review template / 评审模板

Copy these fields into an FS or review them in a new Change's `fs-analysis.md`. Leave unknown outcomes in `clarification.md`; never treat an empty field as approval. For each rule, preserve its explicitly stated business reason as an exact `rationaleQuote` from the FS or confirmed answers, if available. Do not invent a reason. / 若有明确业务理由，按规则保留 FS 或确认答案的原文引用；不要猜测。

- Business outcome / 业务目标:
- Source requirement or decision reference / 原始需求或决策来源:
- Business owner / 业务负责人:
- Source and target systems / 来源和目标系统:
- Scope and exclusions / 范围及排除项:

| Source context / 来源上下文 | Observable event / 事件 | Target meaning / 目标含义 | Does not prove / 不能证明 |
| --- | --- | --- | --- |
| | | | |

| Case ID / 场景编号 | Given / 前置条件 | When / 触发 | Then / 预期及禁止结果 | Source / 确认来源 | Test evidence / 验收证据 |
| --- | --- | --- | --- | --- | --- |

| Question ID / 问题编号 | Ambiguity / 歧义 | Decision needed / 待决策 | Owner / 负责人 |
| --- | --- | --- | --- |

Validation: affected SAP objects, ABAP Unit/ATC/integration plan, evidence gaps, business review status (pending until confirmed). / 验证：涉及的 SAP 对象、测试计划、证据缺口、业务评审状态（待确认）。

## Executable example / 可执行示例

The single JSON fixture below drives the real CLI and core review contract via `npm test`. A mock AI response carries confirmed rules and explicitly unresolved retry behavior. The CLI must reject approval before the answer, reject a stale response after a clarification, and accept a revised draft with source evidence. It does not prove runtime SAP posting.

```json
{
  "sourceText": "Middleware receipt acknowledges delivery only; it is not proof of SAP posting.\nThe business reason is to avoid presenting unposted payments as posted.\nOnly the committed SAP accounting document proves posting success.\nThe retry policy after a timeout is not specified.",
  "rules": [
    {
      "id": "R-001",
      "sourceQuote": "Middleware receipt acknowledges delivery only; it is not proof of SAP posting.",
      "rationaleQuote": "The business reason is to avoid presenting unposted payments as posted.",
      "condition": "Middleware receipt is returned",
      "expected": "Record delivery only; do not mark posting successful",
      "acceptance": "Receipt exists but posting status stays unconfirmed"
    },
    {
      "id": "R-002",
      "sourceQuote": "Only the committed SAP accounting document proves posting success.",
      "condition": "SAP confirms a committed accounting document",
      "expected": "Record posting success",
      "acceptance": "Posting success is recorded with the document reference"
    }
  ],
  "question": "What should happen after a timeout?",
  "answer": "After a timeout, do not replay automatically; reconcile the document reference first. The goal is to avoid duplicate accounting postings.",
  "revisedRule": {
    "id": "R-003",
    "sourceQuote": "After a timeout, do not replay automatically; reconcile the document reference first.",
    "rationaleQuote": "The goal is to avoid duplicate accounting postings.",
    "condition": "A timeout occurs",
    "expected": "Reconcile before any retry",
    "acceptance": "No automatic replay is triggered"
  }
}
```

The three rules are sample business decisions, not recommended universal SAP behavior. / 三条规则仅为示例中的业务决定，并非通用 SAP 规则。
