/**
 * wakita-governance-for-dsh —— Host 插件入口。
 *
 * 把 ZCode 版的四类 hook 改写成 DSH 原生扩展点：
 *   - PreToolUse 危险拦截        -> ctx.tools.guard()（审批之后仍必达）
 *   - PostToolUse 写操作留痕     -> 'tools/result' 事件 -> $DSH_HOME/wakita/audit.log
 *   - PostToolUse 提交信息提醒   -> 'tools/post-execute' waterfall 追加 additionalContexts
 *   - UserPromptSubmit 工作规范  -> ctx.systemPrompt.section() 常驻系统提示
 *   - UserPromptSubmit 关键词提示-> 'agent/pre-step' waterfall 追加一条合成提示消息
 * 另注册 /audit、/lock 两个原生斜杠命令，以及 using-wakita 技能。
 *
 * 本插件只做治理；39 个领域技能由 `wakita-toolkit-for-dsh` 插件提供，两者互不依赖。
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  commitReminderText,
  matchHint,
  noticeMessage,
  parseCommitMessage,
} from './lib/reminders.mjs'
import { parseSkillFile } from './lib/skill-frontmatter.mjs'
import { createState, resolveStateDir } from './lib/state.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const dataDir = join(here, 'data')

const SHELL_TOOLS = new Set(['bash', 'pwsh'])
const FILE_TOOLS = new Set(['write', 'edit'])
const PATCH_TOOLS = new Set(['apply_patch'])
const AUDITED_TOOLS = new Set(['bash', 'pwsh', 'write', 'edit', 'apply_patch'])
const PATCH_FILE_LINE = /^\*\*\*\s+(?:Add|Update|Delete)\s+File:\s*(.+?)\s*$/

// 合成提示消息的 source.kind，用于在消息流里区分「谁加的这条提示」。
const COMMIT_REMINDER_KIND = 'wakita-commit-reminder'
const PROMPT_HINT_KIND = 'wakita-hint'

// DSH 里 shell 非零退出不算 result.isError（那是基础设施失败），失败信息以退出码标记
// 追加在结果文本末尾：`[exit code: N]`（N 可为负或 null）或 `[killed by signal: X]`。
// 命中即说明命令本身失败（pre-commit 钩子拒绝、git 报错、被信号杀死），不发提醒。
const SHELL_EXIT_FAILURE = /\n\[(?:exit code: (?:0*[1-9]\d*|-\d+|null)|killed by signal: [^\]\n]+)\]\s*$/

export const inject = ['tools', 'systemPrompt', 'skills']
// 不把 commands 放进 inject：若宿主版本没有该服务，inject 会导致整个插件加载失败，
// 连拦截和审计一起丢失。改为 apply() 里 ctx.get('commands') 取不到时告警跳过。

function toolArguments(call) {
  const args = call?.arguments
  return args && typeof args === 'object' ? args : {}
}

function collectTargetPaths(name, args) {
  const paths = []
  const filePath = typeof args.file_path === 'string' ? args.file_path.trim() : ''
  if (filePath) paths.push(filePath)

  if (PATCH_TOOLS.has(name) && typeof args.input === 'string') {
    for (const line of args.input.split(/\r?\n/)) {
      const match = line.match(PATCH_FILE_LINE)
      if (match) paths.push(match[1].replace(/^["']|["']$/g, '').trim())
    }
  }
  return paths
}

function clampLines(raw, fallback = 50, max = 500) {
  const parsed = Number.parseInt(String(raw ?? '').trim(), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, 1), max)
}

function registerGuard(ctx, state) {
  ctx.tools.guard((call) => {
    try {
      const name = call?.name
      if (!name) return undefined
      const args = toolArguments(call)

      if (SHELL_TOOLS.has(name)) {
        const command = typeof args.command === 'string' ? args.command : ''
        if (!command) return undefined
        const reason = state.matchDangerousCommand(command)
        return reason ? `🛑 [wakita 拦截] ${reason}` : undefined
      }

      if (FILE_TOOLS.has(name) || PATCH_TOOLS.has(name)) {
        for (const target of collectTargetPaths(name, args)) {
          const protectedEntry = state.findProtectedPath(target)
          if (protectedEntry) {
            const message = state.rules.protectedFileMsg.replace('{path}', protectedEntry)
            return `🛑 [wakita 拦截] ${message}`
          }
        }
      }

      return undefined
    } catch (error) {
      // guard 异常必须放行：拦截失败不能变成工具不可用，但要留下可排查的日志。
      ctx.logger?.warn?.(`[wakita-governance-for-dsh] 拦截检查异常，本次放行：${error?.message ?? error}`)
      return undefined
    }
  })
}

function registerAudit(ctx, state) {
  ctx.on('tools/result', (call, result) => {
    const name = call?.name
    if (!AUDITED_TOOLS.has(name)) return
    const args = toolArguments(call)
    const entry = { ts: new Date().toISOString(), tool: name }
    if (result?.isError) entry.error = true

    if (SHELL_TOOLS.has(name)) {
      const command = typeof args.command === 'string' ? args.command : ''
      entry.command = command.slice(0, 200)
      if (command.includes('git commit')) entry.summary = 'git-commit'
      else if (/^(rm|mv|cp|mkdir|touch|del|rmdir)\s/i.test(command)) entry.summary = 'fs-write'
    } else {
      const path = collectTargetPaths(name, args)[0]
      if (path) entry.path = path
      entry.summary = 'file-write'
    }

    state.appendAudit(entry)
  })
}

/**
 * `git commit` 提交信息无中文时，给模型追加一条提醒（不阻断）。
 *
 * 走 `tools/post-execute` waterfall：先 `await next()` 拿下游决策，再决定是否并入
 * `additionalContexts`。下游若返回 `kind:'block'`，只追加提示，不改 `feedback`/`info`。
 */
function registerCommitReminder(ctx) {
  ctx.on('tools/post-execute', async (exec, result, next) => {
    // next() 放在 try 外：下游监听器的异常必须照原样向上抛，不能由本插件吞掉
    const decision = await next()
    try {
      if (!SHELL_TOOLS.has(exec?.name)) return decision
      // PTC 嵌套调用跳过：已知限制——程序工具（run_code）里跑的 git commit 不提醒
      if (exec?.parent !== undefined && exec?.parent !== null) return decision
      if (result?.isError !== false) return decision
      // 非零退出的命令没提交成功，提醒只会误导模型
      if (SHELL_EXIT_FAILURE.test(resultText(result))) return decision

      const command = toolArguments(exec).command
      if (typeof command !== 'string' || !command) return decision

      const text = commitReminderText(parseCommitMessage(command))
      if (!text) return decision

      const message = noticeMessage(text, COMMIT_REMINDER_KIND, 'commit message 未检测到中文')
      return {
        ...decision,
        additionalContexts: [...(decision?.additionalContexts ?? []), message],
      }
    } catch (error) {
      // fail-open：提醒失败不能影响工具结果
      ctx.logger?.warn?.(
        `[wakita-governance-for-dsh] commit 中文提醒异常，已跳过：${error?.message ?? error}`,
      )
      return decision
    }
  })
}

/** 把工具结果的 content 拼成纯文本：兼容字符串块与 `{ text }` 块。 */
function resultText(result) {
  const blocks = Array.isArray(result?.content) ? result.content : []
  const parts = []
  for (const block of blocks) {
    if (typeof block === 'string') parts.push(block)
    else if (typeof block?.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/** 取出消息里所有 `type === 'text'` 块，拼成纯文本用于关键词匹配。 */
function messageText(message) {
  const blocks = Array.isArray(message?.content) ? message.content : []
  const parts = []
  for (const block of blocks) {
    if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/** 从消息列表尾部找最后一条真实用户消息（source.kind === 'user'，不含本插件注入的提示）。 */
function findLastUserMessage(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.source?.kind === 'user') return message
  }
  return undefined
}

/**
 * 用户 prompt 命中领域关键词（打包 / clean-home 等）时，动态追加一条提示。
 *
 * 走 `agent/pre-step` waterfall：先 `await next()`，只在 `kind === 'enter'` 且未被中断时
 * 追加消息；同一条用户消息只提示一次（一个回合的多个 step 不重复注入）。
 * 返回 true 表示已注册（hints 非空）。
 */
function registerPromptHints(ctx, promptData) {
  const hints = Array.isArray(promptData?.hints) ? promptData.hints : []
  if (hints.length === 0) return false

  // WeakMap 键必须是对象：按 Agent 记已提示过的 message.id，避免跨会话互相污染。
  // 宿主契约保证 payload.agent 存在；万一缺失，宁可放弃本次提示并告警，
  // 也不退化成「全局共享去重表」——那会吞掉别的会话的提示且无限增长。
  const notifiedByAgent = new WeakMap()

  function notifiedSetFor(agent) {
    if (!agent || typeof agent !== 'object') return undefined
    let seen = notifiedByAgent.get(agent)
    if (!seen) {
      seen = new Set()
      notifiedByAgent.set(agent, seen)
    }
    return seen
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    // next() 放在 try 外：下游监听器的异常必须照原样向上抛
    const decision = await next()
    try {
      if (payload?.signal?.aborted) return decision
      if (decision?.kind !== 'enter') return decision

      const messages = Array.isArray(payload?.messages) ? payload.messages : []
      const lastUser = findLastUserMessage(messages)
      const text = messageText(lastUser)
      if (!text) return decision

      const hint = matchHint(text, hints)
      if (!hint?.text) return decision

      const notified = notifiedSetFor(payload?.agent)
      if (!notified) {
        ctx.logger?.warn?.('[wakita-governance-for-dsh] pre-step 缺少 agent，已跳过关键词提示')
        return decision
      }
      if (lastUser.id !== undefined) {
        if (notified.has(lastUser.id)) return decision
        notified.add(lastUser.id)
      }

      const message = noticeMessage(hint.text, PROMPT_HINT_KIND, `领域提示 ${hint.id ?? ''}`.trim())
      return { ...decision, messages: [...(decision.messages ?? []), message] }
    } catch (error) {
      // fail-open：提示失败不能阻断这一步
      ctx.logger?.warn?.(`[wakita-governance-for-dsh] 关键词提示异常，已跳过：${error?.message ?? error}`)
      return decision
    }
  })

  return true
}

function registerNorms(ctx, promptData) {
  const text = String(promptData?.norms ?? '').trim()
  if (!text) return
  ctx.systemPrompt.section({
    name: 'wakita:work-norms',
    order: 1000,
    text,
    // 规范文本里没有 {{...}} 变量，关掉插值更稳（与 preset-role.mjs 的用法一致）
    interpolate: false,
    replacement: '[wakita] 工作规范已更新。',
    retirement: '[wakita] 工作规范不再生效。',
  })
}

function registerCommands(ctx, state) {
  const commands = ctx.get('commands')
  if (!commands) {
    ctx.logger?.warn?.('[wakita-governance-for-dsh] commands 服务不可用，/audit 与 /lock 未注册')
    return
  }

  commands.register({
    name: 'audit',
    description: '查看最近的 wakita 审计日志',
    input: { hint: '[行数，默认 50]' },
    handler: ({ rawInput }) => {
      const lines = state.readAudit(clampLines(rawInput))
      return {
        kind: 'success',
        text: lines.length > 0 ? lines.join('\n') : '暂无审计记录',
      }
    },
  })

  commands.register({
    name: 'lock',
    description: '把文件加入 wakita 保护清单，禁止后续写入',
    input: { hint: '<文件路径>' },
    handler: ({ rawInput }) => {
      const target = String(rawInput ?? '').trim()
      if (!target) return { kind: 'error', text: '用法：/lock <文件路径>' }
      const result = state.addProtectedFile(target)
      if (result.status === 'added') return { kind: 'success', text: `已加锁：${result.path}` }
      if (result.status === 'duplicate') {
        return { kind: 'success', text: `未新增：${result.path}（已在保护清单中）` }
      }
      if (result.status === 'io-error') {
        return { kind: 'error', text: `加锁失败（写入保护清单出错）：${result.error}` }
      }
      return { kind: 'error', text: `路径不合法：${target}（只接受仓库内相对路径，且不允许 .. 段）` }
    },
  })
}

function registerUsingWakitaSkill(ctx) {
  const file = join(here, 'skills', 'using-wakita', 'SKILL.md')
  const skill = parseSkillFile(file)
  if (!skill) {
    ctx.logger?.warn?.('[wakita-governance-for-dsh] using-wakita 技能缺少 frontmatter，未注册')
    return
  }
  ctx.skills.register({
    name: skill.name,
    description: skill.description,
    ...(skill.whenToUse ? { whenToUse: skill.whenToUse } : {}),
    content: skill.content,
    path: file,
    source: 'runtime',
    invocation: {
      modelInvocable: !skill.disableModelInvocation,
      userInvocable: skill.userInvocable,
    },
    resourceBase: { kind: 'directory', path: dirname(file) },
  })
}

export function apply(ctx) {
  const promptData = JSON.parse(readFileSync(join(dataDir, 'prompt.json'), 'utf8'))
  const state = createState({ stateDir: resolveStateDir(), dataDir, logger: ctx.logger })

  registerGuard(ctx, state)
  registerAudit(ctx, state)
  registerCommitReminder(ctx)
  const hintsEnabled = registerPromptHints(ctx, promptData)
  registerNorms(ctx, promptData)
  registerCommands(ctx, state)
  registerUsingWakitaSkill(ctx)

  const hasCommands = Boolean(ctx.get('commands'))
  ctx.logger?.info?.(
    `[wakita-governance-for-dsh] 已启用：拦截 + 审计(${state.auditLogPath}) + 规范 + ${hasCommands ? '命令' : '命令(不可用)'} + using-wakita + 提交提醒${hintsEnabled ? ' + 关键词提示' : ''}`,
  )
}
