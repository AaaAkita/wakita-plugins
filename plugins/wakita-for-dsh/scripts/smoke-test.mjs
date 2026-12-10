/**
 * 安装前的本地冒烟测试：不依赖 DSH 运行时，直接验证规则、运行态数据、技能解析和角色正文。
 *
 * 运行：node plugins/wakita-for-dsh/scripts/smoke-test.mjs
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createState, normalizeForMatch } from '../lib/state.mjs'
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
  assert.equal(manifest.name, 'wakita-for-dsh')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(manifest.engines.dsh, 'engines.dsh 必须声明')

  const patch = readFileSync(join(plugin, 'cordis.patch.yml'), 'utf8')
  assert.ok(patch.includes('name: wakita-for-dsh\n'), 'Host 插件行必须引用包名 wakita-for-dsh')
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
  const ctx = {
    tools: { guard: (fn) => guards.push(fn) },
    on: (name, fn) => events.set(name, fn),
    systemPrompt: { section: (s) => sections.push(s) },
    get: (name) => (name === 'commands' ? { register: (c) => commands.push(c) } : undefined),
    skills: { register: (s) => skills.push(s) },
    logger: { info() {}, warn() {} },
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

  assert.ok(sections.some((s) => s.name === 'wakita:work-norms'))
  assert.equal(skills.length, 1)
  assert.equal(skills[0].name, 'using-wakita')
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
