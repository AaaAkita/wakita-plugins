/**
 * 安装前的本地冒烟测试：不依赖 DSH 运行时，直接验证规则、运行态数据、技能解析和角色正文。
 *
 * 运行：node plugins/wakita-governance-for-dsh/scripts/smoke-test.mjs
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createState, normalizeForMatch } from '../lib/state.mjs'
import {
  commitReminderText,
  hasChinese,
  matchHint,
  noticeMessage,
  parseCommitMessage,
} from '../lib/reminders.mjs'
import { parseSkillFile } from '../lib/skill-frontmatter.mjs'

const plugin = dirname(dirname(fileURLToPath(import.meta.url)))
const dataDir = join(plugin, 'data')
const tempDir = mkdtempSync(join(tmpdir(), 'wakita-dsh-smoke-'))

// 隔离 WAKITA_* 环境变量，避免向开发者真实运行态文件写测试数据。
const savedEnv = {
  WAKITA_STATE_DIR: process.env.WAKITA_STATE_DIR,
  WAKITA_AUDIT_LOG: process.env.WAKITA_AUDIT_LOG,
  WAKITA_PROTECTED_FILE: process.env.WAKITA_PROTECTED_FILE,
}
process.env.WAKITA_STATE_DIR = tempDir
delete process.env.WAKITA_AUDIT_LOG
delete process.env.WAKITA_PROTECTED_FILE

try {
  const state = createState({ stateDir: tempDir, dataDir })

  // ---- 危险命令规则
  const blocked = [
    ['rm -rf /', '禁止递归删除根目录 /'],
    ['git push --force origin main', '禁止强制推送到 main/master 分支'],
    ['git reset --hard', 'git reset --hard 必须指定 commit，禁止裸重置'],
    ['DROP TABLE users', '禁止 DROP TABLE/DATABASE/SCHEMA'],
    ['TRUNCATE TABLE logs', '禁止 TRUNCATE TABLE'],
    ['chmod -R 777 /', '禁止对根目录递归 777'],
    ['mkfs.ext4 /dev/sda1', '禁止格式化文件系统（mkfs）'],
    [':(){ :|:& };:', '禁止 fork bomb'],
  ]
  for (const [command, expected] of blocked) {
    assert.equal(state.matchDangerousCommand(command), expected, `应拦截: ${command}`)
  }
  for (const command of ['git status', 'npm run build', 'docker compose up -d', 'git push origin main']) {
    assert.equal(state.matchDangerousCommand(command), undefined, `不应拦截: ${command}`)
  }
  assert.equal(state.rules.dangerousCommands.length, 14, '危险命令规则数量应为 14')

  // ---- 默认保护清单（v2.9.0 起为空，只靠 /lock 显式加锁）
  assert.deepEqual(state.rules.defaultProtectedFiles, [], '默认保护清单应为空')
  for (const filePath of ['README.md', 'src/app.ts', 'docs/specs/x.md', '.env']) {
    assert.equal(state.findProtectedPath(filePath), undefined, `默认不应保护: ${filePath}`)
  }

  // ---- 路径归一化（Windows 大小写、`.`、`..` 折叠）
  assert.equal(normalizeForMatch('src/x/../secret.md'), normalizeForMatch('src/secret.md'))
  assert.equal(normalizeForMatch('src/./secret.md'), normalizeForMatch('src/secret.md'))
  assert.equal(normalizeForMatch('src\\secret.md'), normalizeForMatch('src/secret.md'))
  if (process.platform === 'win32') {
    assert.equal(normalizeForMatch('SRC/SECRET.MD'), normalizeForMatch('src/secret.md'))
  }

  // ---- /lock 运行态与多态返回
  assert.equal(state.addProtectedFile('src/secret.md').status, 'added')
  assert.equal(state.findProtectedPath('src/secret.md'), 'src/secret.md')
  assert.equal(state.findProtectedPath('src/x/../secret.md'), 'src/secret.md', '.. 归一化后仍应命中')
  assert.equal(state.findProtectedPath('src/./secret.md'), 'src/secret.md', './ 归一化后仍应命中')
  if (process.platform === 'win32') {
    assert.equal(state.findProtectedPath('SRC/SECRET.MD'), 'src/secret.md', 'Windows 大小写变化仍应命中')
  }
  assert.equal(state.addProtectedFile('src/secret.md').status, 'duplicate', '重复加锁应为 duplicate')
  assert.equal(state.addProtectedFile('../escape.md').status, 'invalid', '拒绝上级目录')
  assert.equal(state.addProtectedFile('C:/abs.md').status, 'invalid', '拒绝绝对路径')
  assert.equal(state.addProtectedFile('').status, 'invalid', '拒绝空路径')

  // ---- 审计
  state.appendAudit({ ts: 'test', tool: 'write', path: 'a.md' })
  state.appendAudit({ ts: 'test', tool: 'pwsh', command: 'git status' })
  assert.equal(state.readAudit(10).length, 2)
  assert.equal(JSON.parse(state.readAudit(1)[0]).tool, 'pwsh')

  // ---- 提交信息解析与中文判定（lib/reminders.mjs）
  assert.equal(hasChinese('修复 bug'), true)
  assert.equal(hasChinese('add feature'), false)
  assert.equal(hasChinese(''), false)
  assert.equal(hasChinese(undefined), false)

  assert.equal(parseCommitMessage('git commit -m "add feature"'), 'add feature', '双引号 -m')
  assert.equal(parseCommitMessage("git commit -m 'fix bug'"), 'fix bug', '单引号 -m')
  assert.equal(parseCommitMessage('git commit -m fix-bug'), 'fix-bug', '裸文本 -m')
  assert.equal(parseCommitMessage('git commit -am "chore: bump"'), 'chore: bump', '合并短选项 -am')
  assert.equal(parseCommitMessage('git commit --message="refactor"'), 'refactor', '长选项 --message=')
  assert.equal(
    parseCommitMessage('git commit -m "feat: 第一部分" -m "细节补充"'),
    'feat: 第一部分\n\n细节补充',
    '多条 -m 全取，按段落拼接',
  )
  assert.equal(parseCommitMessage('git add . && git commit -m "feat: 串联命令"'), 'feat: 串联命令', '串联命令')
  assert.equal(parseCommitMessage('git -C repo commit -m "feat: 指定目录"'), 'feat: 指定目录', 'git 全局选项')
  assert.equal(parseCommitMessage('git commit -F msg.txt'), undefined, '-F 解析不到消息')
  assert.equal(parseCommitMessage('git commit -Fmsg.txt'), undefined, '-F 贴写参数不算 -m')
  assert.equal(parseCommitMessage('git commit -m "$(cat msg.txt)"'), undefined, '命令替换拿不到真实消息')
  assert.equal(parseCommitMessage('git commit -m "`cat msg.txt`"'), undefined, '反引号拿不到真实消息')
  assert.equal(parseCommitMessage('git commit-tree abc -m "add"'), undefined, 'commit-tree 不是 commit')
  assert.equal(parseCommitMessage('git commit-graph write'), undefined, 'commit-graph 不是 commit')
  assert.equal(parseCommitMessage('echo "git commit -m draft"'), undefined, 'commit 落在字符串里不算')
  assert.equal(
    parseCommitMessage('git commit -m "add \\"quoted\\" feature"'),
    'add "quoted" feature',
    '双引号里的转义引号不应截断消息',
  )
  assert.equal(
    parseCommitMessage('git commit -m "feat: x" -m "$(cat 中文.md)"'),
    undefined,
    '多条 -m 里有一条非字面量时整体放弃（宁可漏报）',
  )
  assert.equal(parseCommitMessage('git commit --amend --no-edit'), undefined, '--amend 无消息')
  assert.equal(parseCommitMessage('git commit'), undefined, '无 -m')
  assert.equal(parseCommitMessage('git log --grep commit'), undefined, '非 commit 子命令')
  assert.equal(parseCommitMessage(''), undefined, '空命令')
  assert.equal(
    parseCommitMessage('git commit -m "note -m 不是选项"'),
    'note -m 不是选项',
    '消息正文里的 -m 不应被当成新选项',
  )

  // ---- 提交信息提醒文案（与 ZCode 版逐字对齐）
  assert.equal(
    commitReminderText('add feature'),
    '⚠️ [wakita 规范] commit message 未检测到中文：\n  add feature\n'
      + '建议使用中文提交信息（参考 chinese-commit-messages skill）。',
  )
  assert.equal(commitReminderText('修复 bug'), undefined, '含中文不提醒')
  assert.equal(commitReminderText(undefined), undefined, '无消息不提醒')
  assert.equal(commitReminderText('   '), undefined, '空消息不提醒')

  // ---- 关键词匹配（用真实 data/prompt.json 的 hints）
  const promptJson = JSON.parse(readFileSync(join(dataDir, 'prompt.json'), 'utf8'))
  const hints = promptJson.hints
  assert.equal(matchHint('帮我打包成 exe', hints)?.id, 'packaging')
  assert.equal(matchHint('这个模块写完了，帮我审一下', hints)?.id, 'clean-home')
  assert.equal(matchHint('你好', hints), undefined, '未命中')
  assert.equal(matchHint('RUN PYINSTALLER NOW', hints)?.id, 'packaging', '关键词应大小写不敏感')
  assert.equal(matchHint('随便聊聊 PYINSTALLER 和 CLEAN-HOME', hints)?.id, 'packaging', '多个命中取第一个')
  assert.equal(matchHint('', hints), undefined, '空文本不命中')
  assert.equal(matchHint('打包', undefined), undefined, 'hints 缺失不报错')

  // ---- 合成提示消息形状
  const notice = noticeMessage('提示正文', 'wakita-test', '摘要')
  assert.equal(notice.role, 'user')
  assert.equal(notice.content[0].text, '提示正文')
  assert.equal(notice.source.kind, 'wakita-test')
  assert.equal(notice.source.form, 'notice')
  assert.match(notice.id, /^[0-9a-f-]{36}$/)
  assert.equal(noticeMessage('x', 'k', 'y'.repeat(200)).source.summary.length, 120, 'summary 应截断到 120')
  assert.ok(noticeMessage('多行\n摘要', 'k').source.summary.includes('多行 摘要'), 'summary 缺省取正文单行')

  // ---- 技能解析（本插件只有 using-wakita）
  const skill = parseSkillFile(join(plugin, 'skills', 'using-wakita', 'SKILL.md'))
  assert.ok(skill, 'using-wakita 技能解析失败')
  assert.equal(skill.name, 'using-wakita')
  assert.equal(skill.userInvocable, true, 'using-wakita 应保持用户可调用')
  for (const term of ['EnterPlanMode', 'SendMessage', 'agentId', '~/.zcode', '/subagent-create']) {
    assert.ok(!skill.content.includes(term), `using-wakita 不应包含 ZCode 专有词: ${term}`)
  }
  for (const tool of ['wakita_scout', 'wakita_builder', 'wakita_auditor', 'wakita_ace']) {
    assert.ok(skill.content.includes(tool), `using-wakita 应写入 DSH 角色工具名: ${tool}`)
  }
  assert.ok(!/wakita-(scout|builder|auditor|ace)/.test(skill.content), '不应残留连字符角色名')

  // ---- 角色正文
  const rolesDir = join(plugin, 'roles')
  const roles = readdirSync(rolesDir).filter((name) => name.endsWith('.md')).sort()
  assert.deepEqual(roles, ['ace.md', 'auditor.md', 'builder.md', 'scout.md'])
  for (const file of roles) {
    const text = readFileSync(join(rolesDir, file), 'utf8')
    assert.ok(text.includes('<role>'), `${file}: 缺少 <role> 段`)
    assert.ok(text.includes('结果回传'), `${file}: 缺少结果回传协议`)
    for (const term of ['EnterPlanMode', 'SendMessage', 'agentId', 'TodoWrite']) {
      assert.ok(!text.includes(term), `${file}: 不应包含 ${term}`)
    }
    assert.ok(!/\b(Read|Write|Edit|Glob|Grep|Bash)\b/.test(text), `${file}: 不应残留 ZCode 工具名`)
  }

  // ---- 插件清单
  const manifest = JSON.parse(readFileSync(join(plugin, 'package.json'), 'utf8'))
  assert.equal(manifest.name, 'wakita-governance-for-dsh')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(manifest.engines.dsh, 'engines.dsh 必须声明')

  const patch = readFileSync(join(plugin, 'cordis.patch.yml'), 'utf8')
  assert.ok(patch.includes('name: wakita-governance-for-dsh\n'), 'Host 插件行必须引用包名 wakita-governance-for-dsh')
  assert.equal((patch.match(/@deepseek-ai\/dsh-agent-preset/g) ?? []).length, 4, '应有 4 个角色 preset')
  assert.equal((patch.match(/@deepseek-ai\/dsh-tool-subagent/g) ?? []).length, 4, '应有 4 个委派工具')

  // ---- 目录结构完整性
  for (const relative of ['index.js', 'preset-role.mjs', 'data/rules.json', 'data/prompt.json', 'docs/DETAIL.md', 'locale/zh.json', 'locale/en.json', 'icon.png']) {
    assert.ok(statSync(join(plugin, relative)).isFile(), `缺少文件: ${relative}`)
  }

  // ---- mock Host：执行 apply()，验证 guard / 审计 / 命令 / 技能四条链路
  // 换独立状态目录，避免与上面的审计断言共用日志。
  const applyDir = mkdtempSync(join(tmpdir(), 'wakita-dsh-apply-'))
  process.env.WAKITA_STATE_DIR = applyDir
  const guards = []
  const events = new Map()
  const sections = []
  const commands = []
  const skills = []
  const warns = []
  const ctx = {
    tools: { guard: (fn) => guards.push(fn) },
    on: (name, fn) => events.set(name, fn),
    systemPrompt: { section: (s) => sections.push(s) },
    get: (name) => (name === 'commands' ? { register: (c) => commands.push(c) } : undefined),
    skills: { register: (s) => skills.push(s) },
    logger: { info() {}, warn: (message) => warns.push(String(message)) },
  }
  const mod = await import(pathToFileURL(join(plugin, 'index.js')).href)
  mod.apply(ctx)

  assert.equal(guards.length, 1, '应注册 1 个 guard')
  assert.match(guards[0]({ name: 'pwsh', arguments: { command: 'git push --force origin main' } }), /禁止强制推送/)
  assert.equal(guards[0]({ name: 'pwsh', arguments: { command: 'git status' } }), undefined)

  const lock = commands.find((c) => c.name === 'lock')
  const auditCmd = commands.find((c) => c.name === 'audit')
  assert.ok(lock && auditCmd, '/audit 与 /lock 应已注册')
  assert.equal(lock.handler({ rawInput: '../escape.md' }).kind, 'error')
  assert.equal(lock.handler({ rawInput: 'src/guard.md' }).kind, 'success')
  assert.match(guards[0]({ name: 'write', arguments: { file_path: 'src/guard.md' } }), /保护/)
  assert.match(guards[0]({ name: 'write', arguments: { file_path: 'src/x/../guard.md' } }), /保护/)

  const onResult = events.get('tools/result')
  assert.ok(onResult, '应监听 tools/result')
  onResult({ name: 'pwsh', arguments: { command: 'git commit -m "feat: 测试"' } }, { isError: false })
  onResult({ name: 'write', arguments: { file_path: 'src/a.ts' } }, { isError: true })
  const audit = auditCmd.handler({ rawInput: '10' })
  const lines = audit.text.split('\n').filter(Boolean)
  assert.equal(lines.length, 2)
  assert.equal(JSON.parse(lines[0]).summary, 'git-commit')
  assert.equal(JSON.parse(lines[1]).error, true)

  const normsSection = sections.find((s) => s.name === 'wakita:work-norms')
  assert.ok(normsSection, '应注册 wakita:work-norms 系统提示')
  assert.equal(normsSection.interpolate, false, '规范文本不应做 {{...}} 插值')
  assert.equal(skills.length, 1)
  assert.equal(skills[0].name, 'using-wakita')

  // ---- tools/post-execute：英文提交信息追加提醒，含中文/工具失败时不追加
  const postExecute = events.get('tools/post-execute')
  assert.ok(postExecute, '应监听 tools/post-execute')
  const nextAccept = async () => ({ kind: 'accept', value: { ok: true } })

  const englishDecision = await postExecute(
    { name: 'pwsh', arguments: { command: 'git commit -m "add feature"' } },
    { isError: false },
    nextAccept,
  )
  assert.equal(englishDecision.additionalContexts.length, 1, '英文提交信息应追加一条提醒')
  assert.equal(englishDecision.additionalContexts[0].source.kind, 'wakita-commit-reminder')
  assert.match(englishDecision.additionalContexts[0].content[0].text, /未检测到中文/)
  assert.deepEqual(englishDecision.value, { ok: true }, '不应改动下游 decision 的其它字段')

  const chineseCommit = await postExecute(
    { name: 'pwsh', arguments: { command: 'git commit -m "修复 bug"' } },
    { isError: false },
    nextAccept,
  )
  assert.equal(chineseCommit.additionalContexts, undefined, '中文提交信息不提醒')

  const failedCommit = await postExecute(
    { name: 'bash', arguments: { command: 'git commit -m "add feature"' } },
    { isError: true },
    nextAccept,
  )
  assert.equal(failedCommit.additionalContexts, undefined, '工具执行失败不提醒')

  const nonShellCommit = await postExecute(
    { name: 'write', arguments: { file_path: 'a.md' } },
    { isError: false },
    nextAccept,
  )
  assert.equal(nonShellCommit.additionalContexts, undefined, '非 shell 工具不提醒')

  // DSH 里 shell 非零退出不是 isError，而是结果文本末尾追加 [exit code: N]
  const exitFailedCommit = await postExecute(
    { name: 'pwsh', arguments: { command: 'git commit -m "add feature"' } },
    { isError: false, content: [{ type: 'text', text: 'hook 拒绝\n[exit code: 1]' }] },
    nextAccept,
  )
  assert.equal(exitFailedCommit.additionalContexts, undefined, '非零退出不提醒')

  // 被信号杀死时结果文本是 [killed by signal: X]，同样说明提交没发生
  const killedCommit = await postExecute(
    { name: 'pwsh', arguments: { command: 'git commit -m "add feature"' } },
    { isError: false, content: [{ type: 'text', text: '超时\n[killed by signal: SIGKILL]' }] },
    nextAccept,
  )
  assert.equal(killedCommit.additionalContexts, undefined, '被信号杀死时不提醒')

  // 下游已经放了 additionalContexts 时必须保留（不能覆盖别人的上下文）
  const existingContext = { id: 'downstream', role: 'user', content: [{ type: 'text', text: '下游上下文' }], source: { kind: 'other' } }
  const withExisting = await postExecute(
    { name: 'pwsh', arguments: { command: 'git commit -m "add feature"' } },
    { isError: false },
    async () => ({ kind: 'accept', value: { ok: true }, additionalContexts: [existingContext] }),
  )
  assert.equal(withExisting.additionalContexts.length, 2, '应保留下游已有的 additionalContexts')
  assert.equal(withExisting.additionalContexts[0], existingContext, '下游上下文应排在前面且原样保留')
  assert.equal(withExisting.additionalContexts[1].source.kind, 'wakita-commit-reminder')

  const exitOkCommit = await postExecute(
    { name: 'pwsh', arguments: { command: 'git commit -m "add feature"' } },
    { isError: false, content: [{ type: 'text', text: '[main abc123] add feature' }] },
    nextAccept,
  )
  assert.equal(exitOkCommit.additionalContexts.length, 1, '退出码 0 仍应提醒')

  const nestedCommit = await postExecute(
    { name: 'pwsh', arguments: { command: 'git commit -m "add feature"' }, parent: { id: 'ptc-1' } },
    { isError: false },
    nextAccept,
  )
  assert.equal(nestedCommit.additionalContexts, undefined, 'PTC 子调用不提醒')

  const blockedCommit = await postExecute(
    { name: 'pwsh', arguments: { command: 'git commit -m "add feature"' } },
    { isError: false },
    async () => ({ kind: 'block', feedback: [{ type: 'text', text: '下游阻断' }], info: { reason: 'x' } }),
  )
  assert.equal(blockedCommit.kind, 'block', 'block 决策不应被改写')
  assert.equal(blockedCommit.feedback[0].text, '下游阻断', 'feedback 不应被改写')
  assert.deepEqual(blockedCommit.info, { reason: 'x' }, 'info 不应被改写')
  assert.equal(blockedCommit.additionalContexts.length, 1, 'block 时只追加 additionalContexts')

  // ---- agent/pre-step：关键词命中追加提示，同一 message.id 只提示一次
  const preStep = events.get('agent/pre-step')
  assert.ok(preStep, '应监听 agent/pre-step')
  const agent = {}
  const packingMessage = {
    id: 'msg-packing',
    role: 'user',
    content: [{ type: 'text', text: '帮我打包成 exe' }],
    source: { kind: 'user' },
  }
  const echoEnter = (message) => async () => ({
    kind: 'enter',
    messages: [message],
    startsRequestSeries: true,
  })

  const hintDecision = await preStep({ agent, messages: [packingMessage] }, echoEnter(packingMessage))
  assert.equal(hintDecision.messages.length, 2, '命中关键词应追加一条提示')
  assert.equal(hintDecision.messages[1].source.kind, 'wakita-hint')
  assert.match(hintDecision.messages[1].content[0].text, /pyinstaller-packaging/)
  assert.equal(hintDecision.startsRequestSeries, true, '应保留 startsRequestSeries')

  const repeatDecision = await preStep({ agent, messages: [packingMessage] }, echoEnter(packingMessage))
  assert.equal(repeatDecision.messages.length, 1, '同一用户消息只提示一次')

  const plainMessage = {
    id: 'msg-plain',
    role: 'user',
    content: [{ type: 'text', text: '你好' }],
    source: { kind: 'user' },
  }
  const plainDecision = await preStep({ agent, messages: [plainMessage] }, echoEnter(plainMessage))
  assert.equal(plainDecision.messages.length, 1, '未命中关键词不提示')

  const rejectDecision = await preStep(
    { agent, messages: [{ ...packingMessage, id: 'msg-reject' }] },
    async () => ({ kind: 'reject' }),
  )
  assert.equal(rejectDecision.kind, 'reject', 'reject 决策应原样返回')

  const abortedMessage = { ...packingMessage, id: 'msg-aborted' }
  const abortedDecision = await preStep(
    { agent, messages: [abortedMessage], signal: { aborted: true } },
    echoEnter(abortedMessage),
  )
  assert.equal(abortedDecision.messages.length, 1, 'signal.aborted 时不提示')

  // 本插件自己注入的 notice（source.kind 不是 user）不能被当成用户消息
  const noticeLike = {
    id: 'msg-notice',
    role: 'user',
    content: [{ type: 'text', text: '帮我打包成 exe' }],
    source: { kind: 'wakita-hint' },
  }
  const noticeFirstDecision = await preStep(
    { agent: {}, messages: [noticeLike, plainMessage] },
    echoEnter(plainMessage),
  )
  assert.equal(noticeFirstDecision.messages.length, 1, '应忽略自己注入的 notice，只对真实用户消息判定（不命中则不提示）')

  // agent 缺失时不退化成全局去重表：跳过提示并告警
  const noAgentMessage = { ...packingMessage, id: 'msg-no-agent' }
  const noAgentDecision = await preStep(
    { messages: [noAgentMessage] },
    echoEnter(noAgentMessage),
  )
  assert.equal(noAgentDecision.messages.length, 1, 'agent 缺失时不提示')
  assert.ok(warns.some((w) => w.includes('缺少 agent')), 'agent 缺失时应告警')

  rmSync(applyDir, { recursive: true, force: true })

  // ---- 审计轮转：超过阈值应改名为 .1
  writeFileSync(state.auditLogPath, 'x'.repeat(5 * 1024 * 1024 + 1), 'utf8')
  state.appendAudit({ ts: 'rotate', tool: 'write' })
  assert.ok(statSync(`${state.auditLogPath}.1`).isFile(), '超限后应生成 audit.log.1')

  // ---- preset-role 能读取角色正文
  const roleMod = await import(pathToFileURL(join(plugin, 'preset-role.mjs')).href)
  const roleSections = []
  roleMod.apply({ systemPrompt: { section: (s) => roleSections.push(s) }, logger: { info() {} } }, { role: 'scout' })
  assert.ok(roleSections[0].text.includes('<role>'))

  console.log('smoke test: OK')
} finally {
  // 恢复环境并清理临时目录
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(tempDir, { recursive: true, force: true })
}
