# Read a class through the facade / 通过 facade 读取类

This executable example demonstrates the **discovery → call → result** contract
using the bundled facade and a synthetic local core. It needs Node.js 24+ and
the source checkout, but no SAP system, Copilot account, or credentials.

此示例以虚构 core 验证「搜索工具 → 调用 → 结果」契约。无需真实 SAP、Copilot
账户或密钥。模拟 core 只回显参数和预设错误，不代表真实 ABAP 源码或 SAP 业务结果。

From the repository root:

```sh
npm ci
npm run test:facade-contract
```

The JSON below is both readable specification and test data. The HTTP tests
execute these requests against the actual bundled facade, using the existing
mock core, and compare the observed responses with the documented expectations.
The first result describes which wrapper to use and its required core argument;
the second proves the argument reached the mock core unchanged; the third
shows an explicit error rather than a successful read for a missing class.

下列 JSON 同时是规格和自动化测试数据。若示例的期望与实际行为不一致，测试将失败。
向真实 SAP 发起调用之前，仍需要从实际工具目录获取参数并进行系统测试。

```json
{
  "search": {
    "request": {
      "name": "abap_tool_search",
      "arguments": { "query": "GetClass" }
    },
    "expectedFirst": {
      "name": "GetClass",
      "facade": "abap_read",
      "requiredArguments": ["class_name"]
    }
  },
  "read": {
    "request": {
      "name": "abap_read",
      "arguments": {
        "tool": "GetClass",
        "arguments": { "class_name": "ZCL_CONTRACT_EXAMPLE" }
      }
    },
    "expectedMockResult": {
      "name": "GetClass",
      "arguments": { "class_name": "ZCL_CONTRACT_EXAMPLE" }
    }
  },
  "missing": {
    "request": {
      "name": "abap_read",
      "arguments": {
        "tool": "GetClass",
        "arguments": { "class_name": "Z_MISSING" }
      }
    },
    "expectedError": "Synthetic class not found"
  }
}
```

Design inspiration: [Python doctest](https://docs.python.org/3/library/doctest.html)
verifies examples directly from documentation. This project applies the idea
using JSON data and its existing Node.js tests, not Python or a new dependency.
