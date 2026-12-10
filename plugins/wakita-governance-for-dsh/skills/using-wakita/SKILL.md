---
name: using-wakita
description: 任务分级与子智能体调度规范。先查 spec → 分级 → 思考（是否开启头脑风暴） → 写 spec → Plan → builder → auditor → 标记完成。禁止未经分级直接开干。
user-invocable: True
---

<SUBAGENT-STOP>
如果你是作为子智能体被派出来执行某个具体任务，跳过本 skill。
</SUBAGENT-STOP>

# Using Wakita

## 角色

| 角色 | 职责 |
|------|------|
| **MasterAgent（你）** | 架构决策、spec 编写、Plan 制定、小任务直接执行 |
| **wakita_scout** | 只读探索代码结构，输出文件:行号报告 |
| **wakita_builder** | 按 Spec/Plan 严格实现 + 自验证，不决策 |
| **wakita_auditor** | 对照规范审查代码，输出文件:行号问题清单 |
| **wakita_ace** | 攻坚位：常规手段失效或严重 Bug 多次复现时，做证据链根因分析并输出最小变更修复方案 |

**两条线**：spec（`docs/specs/`，留档） + plan（DSH Plan 模式，一次性执行文件）。

**高风险集合**：安全、认证、支付、DB Schema、数据模型、对外 API 契约变更 → 触发即 **auditor 强制**，不受任务级别影响。

## 决策树

```
用户需求
  → 查 docs/specs/（先读前30行判断匹配）
  → 分级（三轴合成）
     小 → 直接干
     中/大 → 需求模糊 → brainstorm → 写 spec；需求清晰 → 直接写 spec
  → Plan：大任务必走 DSH Plan 模式（`/plan`），中任务可选，小任务不走
  → 执行：小(直接) / 中(scout → MasterAgent实现 → auditor) / 大(scout → builder → auditor)
  → 攻坚升级：同一 Bug 修复 ≥2 次仍复现 / 根因不明 → wakita_ace 定位 → builder 修复 → auditor 复审
  → auditor success → 标记完成
```

---

## 第一步：查 spec

```bash
ls docs/specs/
```

**先读前 30 行**（metadata + 摘要 + 背景）判断是否相关，不匹配则跳过。

| spec 状态 | 处理 |
|-----------|------|
| `待实现` + 匹配 | 读技术要点部分 → 进入分级 |
| `开发完成` | 提醒用户。如要修改，开新 spec |
| `废弃` | 询问是否重新启用 |
| 不存在 | 中/大任务后续写 spec，小任务不需要 |

---

## 第二步：分级（三轴合成）

**轴 A — 影响范围（基准级）**：小(1-2文件) / 中(3-5文件,单模块) / 大(6+文件,跨模块,新功能,改数据模型)

**轴 B — 熟悉度（最多调一级）**：本次会话刚写过→降一级 / 从未读过→升一级

**轴 C — 风险度（最多调一级）**：纯UI/文案→降一级 / 改DB Schema/API契约/涉安全支付→升一级

**合成规则**：
1. 以轴 A 定基准级，轴 B、轴 C 各最多调整一级。
2. 多轴冲突时升级优先于降级（取更保守的级别）。
3. 触发高风险集合 → auditor 强制，与最终级别无关。

不确定时**微探**确认（一次 grep 看影响面）。

---

## 第三步：brainstorm（需求模糊时）

判断标准：「做一个导出功能」→ 模糊，需要 brainstorm；「给订单表加 status 字段(pending/processing/done)」→ 清晰，跳过。

加载 `brainstorm` skill 发散讨论。讨论留在上下文，不写盘。

---

## 第四步：写入 spec

输出到 `docs/specs/<feature-name>.md`，正文 **≤ 120 行**。前 30 行必须含 metadata + 摘要 + 背景。

````markdown
# <功能名称>

**日期**: YYYY-MM-DD
**状态**: 待实现
**关联**: （无则省略）

## 摘要
（3-5行：做什么、为什么、怎么做。快速扫描入口。）

## 背景与目标
- 问题 / 用户 / 成功标准

## 方案
- 选定的方案及理由、关键架构决策
- （ASCII 架构图，如有）

## 技术要点 ★
（spec → Plan 的桥接层，builder 执行的依据）

### 涉及文件
- `path/to/file.go:120-150` — 说明
- `path/to/new_file.go` — 新增，说明

### 数据结构
```go
type XxxRequest struct { ... }
```

### 关键约束
- 超时/编码/并发/兼容性 等硬性要求
- 每条约 1 行

## 备选方案
| 方案 | 优势 | 劣势 | 落选原因 |
|------|------|------|----------|

## 影响范围
- 涉及模块 / 风险 / 依赖

## 待确认
- [ ] 待确认项
````

---

## 第五步：Plan（DSH Plan 模式）

大任务必须走，中任务可选，小任务不需要。

Plan 内容：改动文件+行号、每步实现目标、验证命令。一次性文件，执行完丢弃。

---

## 第六步：执行

| 级别 | 流程 |
|------|------|
| **小** | MasterAgent 直接 read/edit/write → 自检。触发高风险集合 → 至少过 auditor |
| **中** | scout 探索 → MasterAgent实现 → auditor 审查 |
| **大** | scout 探索 → builder 按 Plan 实现+自验证 → auditor 审查 |

builder **不决策**。Plan/spec 有问题它报告，MasterAgent决策后修正。

### 攻坚升级（wakita_ace）

满足任一条件时升级到 `wakita_ace`：

1. 同一 Bug 已修复 ≥ 2 次仍复现，或修复后引入新的回归
2. scout/builder/auditor 走完后根因仍不明确
3. 问题涉及跨模块、并发、时序、依赖冲突等深水区

调用时把「现象 + 已有证据（日志/堆栈/复现步骤）+ 已尝试过的修复」一并交给 ace，要求输出根因与最小变更方案。ace **只读不改**：方案由 MasterAgent 决策后派 builder 执行，再由 auditor 复审。禁止用 ace 替代常规审计或常规实现。

---

## 第七步：标记完成

auditor `success` 后：
- **有 spec**：edit spec 文件，`**状态**: 待实现` → `**状态**: 开发完成`，追加 `**完成日期**: YYYY-MM-DD`
- **无 spec**（小任务触发高风险集合的情形）：向用户汇报验证结论即可；若改动后续可能被复用/追溯，升级为中任务补最小 spec

---

## 子智能体调用

DSH 里四个角色是四个工具（spawn 子代理，各自带独立 preset）：

```text
wakita_scout    { description, prompt }   # 只读探索，输出带文件:行号的报告
wakita_builder  { description, prompt }   # 按 Plan 实现 + 自验证
wakita_auditor  { description, prompt }   # 代码审查，对照项目规范
wakita_ace      { description, prompt }   # 攻坚：现象+已尝试+证据，输出根因+最小变更方案
```

派发时必须给全以下字段，缺项视为派发无效（子智能体有权直接回 failed）：

- **审查/探索范围**：文件白名单（逐个列出路径）。清单外文件不读；确需扩展先回传报告，由 MasterAgent 决定是否补派。
- **规范来源**：AGENTS.md / pyproject.toml / 架构文档的具体路径，或写明"无规范文件"。
- **重点方向**：最多 5 条，每条一句。不要写需要查第三方库内部实现才能回答的问题——这类问题在模板里会被降级为 `待查（需外部确认）`。
- **边界提醒**：明确写出依赖目录禁区与读取预算（子智能体模板已内置，此处复述关键数字）。

调用示例：`wakita_scout(description="探索 cookie 处理链路", prompt="范围：src/a.py…；规范来源：AGENTS.md；重点：…；边界：工具调用 ≤ 40，禁止进入 .venv/node_modules")`。

### 子会话延续（强制）

**同一任务、同一阶段、同一角色，必须延续已有子会话，禁止重新新开。**

- DSH 用 `send_message` 带原**子代理名**继续（工具返回 `started subagent <name>`，名字如 `agent-1`）。
- 主智能体在调度后**必须记下每个子智能体的名字**（记在阶段性总结或 Plan 里），下次追加指令、补充证据、追问结论时直接复用。
- 典型复用场景：同一阶段的「再查一处」「补充审查这个文件」「按 auditor 意见改完再跑一次验证」。
- 允许新开的边界：
  1. 进入新阶段或新任务（新 spec / 新 Plan / 换角色）
  2. 原子会话不可用（会话被清理、子代理已结束且无法恢复）
  3. 上一会话因上下文溢出/跑偏已无法收敛
  4. 需要独立并行的第二个实例（如 auditor 并行扫不同模块）
- **成本原因**：重开子会话会丢失上下文缓存，需重新构建 prompt 与阅读上下文；`wakita_ace` 这类贵模型尤其昂贵。能 resume 就不新开。
- 新开时必须在回传/汇报中说明原因（如「新阶段，上一会话已结束」），不得默认新开。

---

## 结果回传协议

子智能体末尾必须附「结果回传」，模板：

```
**状态**: success | partial | failed
**摘要**: 1-2行结论
**位置**: 文件:行号（改动/问题定位，无则省略）
**阻塞项**: （partial/failed 必填）
**根因**: （failed 必填）
**下一步建议**: （partial/failed 必填）
**误报**: true | false（仅 auditor）
```

MasterAgent必须读 `状态` 字段：

| 状态 | 处理 |
|------|------|
| `success` | 推进下一步（auditor success → 标记完成） |
| `partial` | **不得当 success**。读阻塞项和下一步建议，决定补派或人工介入 |
| `failed` | 读根因，解决阻塞项后重派，不得同样方式重试 |

---

## 硬约束

1. **先查 spec 再动手**。已有 spec 则对齐。
2. **先分级，不跳步**。不确定时微探。
3. **中/大任务写 spec**。无 spec 不写代码。
4. **大任务走 Plan**。不跳 DSH Plan 模式。
5. **auditor 通过必须标记完成**：有 spec 标 spec，无 spec 记验证结论。
6. **auditor 发现的问题必须修**。除非 auditor 标记误报。
7. **builder 不决策**。Plan 有问题它报告，MasterAgent决策。
8. **高风险集合 → auditor 强制**，不管什么级别。
9. **攻坚升级有前置条件**：ace 只在重复失败/根因不明时启用，不得作为常规审查或实现的替代。
10. **同阶段复用子会话**：同一任务/阶段/角色必须用 `send_message` + 原子代理名延续，禁止无理由新开；新开需说明原因（贵模型重开会丢失缓存，成本高）。

**常见借口**：「小改动直接改」→ 不熟的文件先微探 / 「Plan 太麻烦」→ 中/大任务没 Plan 容易跑偏 / 「不用写 spec，代码就是文档」→ 三个月后自己也看不懂。

---

## 模型切换（DSH）

四个角色 preset 随 `wakita-governance-for-dsh` 插件安装，**不需要生成任何用户级 agent 文件**。

- 想换某个角色的模型/思考强度：改插件 `cordis.patch.yml` 里对应委派工具行的 `agentOptions`（`provider` / `model` / `reasoningEffort`），或删掉该字段让子代理继承父会话路由。
- 想换推理强度：在 DSH 的 Agent 设置里改父会话模型即可；子代理未显式配置时跟随父会话。
- 角色工具名固定：`wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace`。

## DSH 环境

本工作流运行在 **DSH**（DeepSeek Harness）上，与旧宿主的差异只在传输层，分级与调度流程不变：

1. **角色调遣**：用 `wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace` 四个工具（spawn 子代理，各自独立 preset）。
2. **子会话延续**：用 `send_message` 带原子代理名继续对话。
3. **命令**：`/audit`（审计日志）与 `/lock`（保护清单）是 DSH 原生斜杠命令，由插件注册；角色随插件安装，不再需要生成命令。
4. **拦截与留痕**：危险命令拦截、写操作审计由 Host 插件实现（`tools.guard` + `tools/result`），运行数据在 `$DSH_HOME/wakita/`。
5. **Plan**：DSH 用 Plan 模式（`/plan` 或 `exit_plan_mode`）。
6. **工具名**：Windows 上是 `pwsh` 而不是 `bash`；读写文件用 `read` / `write` / `edit`。
7. **领域技能**：`brainstorm`、`clean-home` 等 39 个技能来自 `wakita-toolkit`，需要单独的 DSH 版 toolkit；`wakita-governance-for-dsh` 本身不含这些技能。

## 验证工具

| 类型 | 工具 | 谁跑 |
|------|------|------|
| 只报错不改文件 | `pytest` `mypy` `npm run build` `eslint` | builder |
| 会改文件 | `black` `isort` `prettier` | 仅 MasterAgent |
