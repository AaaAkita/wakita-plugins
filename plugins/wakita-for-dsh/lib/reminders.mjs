/**
 * 提交信息提醒与关键词提示的纯函数集合。
 *
 * 不依赖 DSH 运行时：`index.js` 只负责注册 waterfall 监听器，文本解析与消息装配都放这里，
 * 便于 `scripts/smoke-test.mjs` 直接覆盖。判定口径与文案对齐 ZCode 版
 * `plugins/wakita-governance/hooks/wakita-posttooluse.py:36-64`（正则 + 提示原文）。
 */

import { randomUUID } from 'node:crypto'

/** 中文字符范围（基本区 + 扩展 A），与 ZCode 版 `_CJK_PATTERN` 一致。 */
const CJK_PATTERN = /[\u4e00-\u9fff\u3400-\u4dbf]/

/** 消息列表里的单行摘要上限（宿主约定 120 字符），超长直接裁剪。 */
const SUMMARY_MAX = 120

/**
 * 定位 `git commit` 子命令。
 * 允许 git 与 commit 之间的全局选项（如 `git -C dir commit`、`git --no-pager commit`），
 * 但不匹配 `git log --grep commit` 这类「commit 只是参数值」的命令，也不匹配
 * `git commit-tree` / `commit-graph` 这类同前缀子命令。
 * 已知限制：`-C` 的路径含空格（引号）时解析不到 → 不提醒（宁可漏报）。
 */
const GIT_COMMIT = /\bgit\s+(?:-C\s+\S+\s+|--\S+\s+)*commit(?![-.\w])/

/** 命令行选项：长选项 `--amend` 或短选项簇 `-m` / `-am`。 */
const FLAG_TOKEN = /^(--[A-Za-z][A-Za-z-]*|-[A-Za-z]+)/

/** 不带引号的参数值：遇到空白或 shell 分隔符（`;`、`&`、`|`）即结束。 */
const UNQUOTED_VALUE = /^[^\s;&|]+/

/** 动态/非字面量值：命令替换、进程替换、文件引用都拿不到真实消息，按「解析不到」处理。 */
const NON_LITERAL_VALUE = /^[$`<@-]/

/**
 * 该位置是否落在未闭合的引号字符串里。
 * 用来排除 `echo "git commit -m draft"` 这类「commit 只是别人字符串内容」的误判。
 */
function insideQuotedString(text, index) {
  let quote = ''
  for (let i = 0; i < index; i += 1) {
    const char = text[i]
    if (quote) {
      if (char === '\\') {
        i += 1
        continue
      }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
  }
  return quote !== ''
}

/**
 * 读取引号包裹的值：跳过 `\"` 转义，避免 `-m "feat: add \"--force\" 支持"` 被截断成 `feat: add \`。
 * 只处理双引号内的反斜杠转义（单引号在 shell 里是字面量）。
 */
function readQuotedValue(text, start, quote) {
  // 双引号里的 `\"` / `\\` 是 shell 转义，取出来时要还原成字面量
  const unescape = (raw) => (quote === '"' ? raw.replace(/\\(["\\])/g, '$1') : raw)
  for (let i = start + 1; i < text.length; i += 1) {
    if (quote === '"' && text[i] === '\\') {
      i += 1
      continue
    }
    if (text[i] === quote) return { value: unescape(text.slice(start + 1, i)), next: i + 1 }
  }
  // 引号没闭合（命令被截断）时按剩余全部内容算消息，宁可多取不漏取
  return { value: unescape(text.slice(start + 1).trim()), next: text.length }
}

/**
 * 判断某个选项是否携带提交信息。
 * `--amend`、`--no-edit`、`-F`/`--file` 都不算：它们要么没有独立消息，要么消息在文件里。
 * 短选项簇只认「最后一个字母是 m」：`-m`、`-am` 算；`-Fmsg`（-F 的贴写参数）不算，
 * 避免把 `msg.txt` 这类文件名当成提交信息。代价是 `-mmsg` 这种贴写形式解析不到（宁可漏报）。
 */
function isMessageFlag(flag) {
  if (flag === '--message') return true
  if (flag.startsWith('--')) return false
  return flag.endsWith('m')
}

/**
 * 从 `start` 位置读取一个选项值，返回值与下一个扫描位置。
 * 支持 `"msg"` / `'msg'` / 裸文本 / `--message=msg` 四种写法。
 */
function readFlagValue(text, start) {
  let index = start
  while (index < text.length && (text[index] === ' ' || text[index] === '\t')) index += 1
  if (text[index] === '=') {
    index += 1
    while (index < text.length && (text[index] === ' ' || text[index] === '\t')) index += 1
  }
  if (index >= text.length) return { value: undefined, next: index }

  const quote = text[index]
  if (quote === '"' || quote === "'") {
    return readQuotedValue(text, index, quote)
  }

  const match = UNQUOTED_VALUE.exec(text.slice(index))
  if (!match) return { value: undefined, next: index }
  return { value: match[0], next: index + match[0].length }
}

/**
 * 过滤动态/非字面量值：`$(...)`、反引号、`<(...)`、`@文件`、以 `-` 开头的值都拿不到真实消息，
 * 返回 undefined 表示「解析不到」——宁可漏报，不误报（spec 关键约束）。
 */
function literalValue(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (NON_LITERAL_VALUE.test(trimmed)) return undefined
  return trimmed
}

/**
 * 从 shell 命令里提取 `git commit` 的 `-m` 信息。
 *
 * 支持 `-m "x"`、`-m 'x'`、`-m x`、`-am "x"`、`--message="x"`；多条 `-m` 按出现顺序用空行拼接
 * （对齐 git 自身把多段消息当作段落的行为；仅用于展示，不追求与 git 逐字一致）。
 * 没有 `-m`（`-F`、交互式编辑器、`--amend --no-edit`）或值不是字面量（`$(cat x)`、`@file`）
 * 时返回 `undefined`：宁可漏报，不误报。
 */
export function parseCommitMessage(command) {
  const text = String(command ?? '')
  if (!text) return undefined

  const commit = GIT_COMMIT.exec(text)
  if (!commit) return undefined
  // commit 落在别人的引号字符串里（`echo "git commit -m x"`）不当真
  if (insideQuotedString(text, commit.index)) return undefined

  // 只在 commit 子命令之后找 -m：避免 `git commit -F log.txt && git log -m` 这类误判。
  const tail = text.slice(commit.index + commit[0].length)
  const messages = []
  let sawNonLiteral = false

  let index = 0
  while (index < tail.length) {
    const char = tail[index]

    // 跳过已消费的引号内容，否则消息正文里的 `-m` 会被当成新选项
    if (char === '"' || char === "'") {
      const end = tail.indexOf(char, index + 1)
      index = end === -1 ? tail.length : end + 1
      continue
    }

    // 选项必须出现在词首：前一个字符是空白才算选项，避开 `foo-m` 这类文件名
    if (char === '-' && (index === 0 || /\s/.test(tail[index - 1]))) {
      const flagMatch = FLAG_TOKEN.exec(tail.slice(index))
      if (flagMatch) {
        const flag = flagMatch[1]
        index += flag.length
        if (isMessageFlag(flag)) {
          const { value, next } = readFlagValue(tail, index)
          index = next
          const literal = literalValue(value)
          // 只要有一条 -m 拿不到字面量（命令替换、文件、贴写解析不了），整体放弃：
          // 用剩余字面量判中文会漏掉真实的中文信息，宁可漏报不误报。
          if (literal) messages.push(literal)
          else sawNonLiteral = true
        }
        continue
      }
    }

    index += 1
  }

  if (sawNonLiteral) return undefined
  return messages.length > 0 ? messages.join('\n\n') : undefined
}

/** 判断字符串是否含中文字符。 */
export function hasChinese(text) {
  return CJK_PATTERN.test(String(text ?? ''))
}

/**
 * 生成提交信息提醒文案；有中文（或消息为空）时返回 `undefined`。
 * 文案与 ZCode 版 `_check_commit_message` 逐字对齐，便于两边提示一致。
 */
export function commitReminderText(message) {
  const text = typeof message === 'string' ? message.trim() : ''
  if (!text) return undefined
  if (hasChinese(text)) return undefined
  return (
    `⚠️ [wakita 规范] commit message 未检测到中文：\n  ${text}\n`
    + '建议使用中文提交信息（参考 chinese-commit-messages skill）。'
  )
}

/**
 * 按 `hints[].keywords` 做大小写不敏感的子串匹配，返回命中的 hint（保留原对象，调用方取 id/text）。
 * 同一文本命中多个 hint 时只取数组里第一个。
 */
export function matchHint(text, hints) {
  const haystack = String(text ?? '').toLowerCase()
  if (!haystack) return undefined
  if (!Array.isArray(hints)) return undefined

  for (const hint of hints) {
    const keywords = Array.isArray(hint?.keywords) ? hint.keywords : []
    for (const keyword of keywords) {
      const needle = String(keyword ?? '').trim().toLowerCase()
      if (!needle) continue
      if (haystack.includes(needle)) return hint
    }
  }
  return undefined
}

/**
 * 构造一条合成提示消息（UserMessage）。
 * `source.kind` 用自定义值区分来源，`form: 'notice'` 走宿主的合成提示约定；
 * `summary` 是消息列表里的单行摘要，未传时退化为正文首行，统一裁剪到 120 字符。
 */
export function noticeMessage(text, kind, summary) {
  const body = String(text ?? '')
  const label = typeof summary === 'string' && summary.trim()
    ? summary.trim()
    : body.replace(/\s+/g, ' ').trim()

  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: body }],
    source: { kind, form: 'notice', summary: label.slice(0, SUMMARY_MAX) },
  }
}
