# Contributing to ChatLint

感谢参与 ChatLint 的开发。本项目坚持 **确定性优先、上下文极简、回归测试防误杀** 的工程原则。

## 添加一条 Layer 1 确定性规则

1. 在 `src/rules/` 下新增独立规则模块（导出 `{ id, defaultModes, run(text, context) }`）。
2. 在 `src/rules/index.mjs` 中注册该规则，并在 `config/default-rules.json` 中添加默认开关。
3. 使用 `stripFencedCodePreserveLines` 与 `stripInlineCode` 避免对代码示例产生误报。
4. 在 `test/linter.test.mjs` 中同时添加 **反例拦截测试** 与 **正例放行测试（防误杀）**。

## 修改 Layer 2 语义标准（`config/rubric.json`）

- 严格遵守 `ruleBudget`（默认上限 8 条），新增条款时优先合并或精简旧条款。
- 每条标准必须附带清晰的 `goodExample` 与 `badExample` 以锚定泛化方向。

## 提交前验证

```bash
npm test
npm run doctor
```
