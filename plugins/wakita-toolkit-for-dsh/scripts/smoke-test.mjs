/**
 * 安装前的本地冒烟测试：不依赖 DSH 运行时，只解析本插件 skills/ 产物与 data/manifest.json。
 *
 * 校验项：
 *   - 技能数 39、目录名与 frontmatter name 一致、description 非空；
 *   - 15 个技能带 whenToUse（DSH 认驼峰），全部产物无 when_to_use: 残留；
 *   - 11 个技能带资源子目录（references/scripts/assets/agents），资源文件数与 manifest 一致；
 *   - plugin-creator 已改名为 zcode-plugin-creator，旧名不存在，且原 description（用途与触发词）没有丢；
 *   - manifest 的 sha256 与磁盘上的 SKILL.md 一致（产物漂移检查）；
 *   - mock Host 真跑一次 `apply()`：39 个技能全注册、字段与 resourceBase 正确、无告警。
 *
 * 运行：node plugins/wakita-toolkit-for-dsh/scripts/smoke-test.mjs
 */

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseFrontmatter, parseSkillFile } from '../lib/skill-frontmatter.mjs'

const plugin = dirname(dirname(fileURLToPath(import.meta.url)))
const skillsDir = join(plugin, 'skills')
const manifestPath = join(plugin, 'data', 'manifest.json')

const EXPECTED_SKILLS = 39
const EXPECTED_WHEN_TO_USE = 15
const EXPECTED_RESOURCE_SKILLS = 11
const EXPECTED_RESOURCE_FILES = 32
const RESOURCE_DIRS = new Set(['references', 'scripts', 'assets', 'agents'])
const FORBIDDEN_IN_OTHERS = ['ZCode', 'Codex', 'marketplace.json', 'zcode plugin', 'plugin.json']

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function listFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(full))
    else out.push(full)
  }
  return out
}

function main() {
  assert.ok(statSync(skillsDir).isDirectory(), '缺少 skills/ 目录，请先运行 scripts/sync-from-toolkit.py')
  assert.ok(existsSync(manifestPath), '缺少 data/manifest.json，请先运行 scripts/sync-from-toolkit.py')

  const names = readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  // ---- 技能数与改名
  assert.equal(names.length, EXPECTED_SKILLS, `技能数应为 ${EXPECTED_SKILLS}，实际 ${names.length}`)
  assert.ok(names.includes('zcode-plugin-creator'), '缺少改名后的 zcode-plugin-creator')
  assert.ok(!names.includes('plugin-creator'), '不应存在未改名的 plugin-creator')

  let whenToUseCount = 0
  let resourceSkillCount = 0
  let resourceFileCount = 0
  const notes = []

  for (const name of names) {
    const skillDir = join(skillsDir, name)
    const file = join(skillDir, 'SKILL.md')
    assert.ok(existsSync(file), `${name}: 缺少 SKILL.md`)

    const raw = readFileSync(file, 'utf8')
    assert.ok(!/(^|\n)when_to_use:/.test(raw), `${name}: 仍有 when_to_use: 行（DSH 会静默丢弃）`)

    const skill = parseSkillFile(file)
    assert.ok(skill, `${name}: frontmatter 解析失败（缺 name/description）`)
    assert.equal(skill.name, name, `${name}: frontmatter name 与目录名不一致`)
    assert.ok(skill.description.length > 0, `${name}: description 为空`)
    if (skill.whenToUse) whenToUseCount += 1

    const entries = readdirSync(skillDir, { withFileTypes: true })
    const resourceDirs = entries.filter((entry) => entry.isDirectory() && RESOURCE_DIRS.has(entry.name))
    if (resourceDirs.length > 0) resourceSkillCount += 1
    resourceFileCount += listFiles(skillDir).filter((path) => path !== file).length

    // 正文引用的 references/… scripts/… 等路径必须真存在；缺失只提示不失败（项目级约定文件不阻断安装）。
    // 前面跟 / 或字母的情况（`~/.agents/plugins/…`、`../skill-creator/scripts/…`）不是本技能内相对路径，跳过。
    const { body } = parseFrontmatter(raw)
    const referencePattern = /(?<![\w./-])(?:references|scripts|assets|agents)\/[\w./-]+/g
    for (const reference of new Set(body.match(referencePattern) ?? [])) {
      if (!existsSync(join(skillDir, reference))) notes.push(`${name}: 正文引用 ${reference} 在产物中不存在`)
    }

    if (name === 'zcode-plugin-creator') {
      assert.ok(skill.description.startsWith('仅用于 ZCode 宿主'), 'zcode-plugin-creator 描述缺平台限定前缀')
      // 平台限定是「前置」，不能把源描述（用途 + 触发词）覆盖掉；源目录不在时跳过这条。
      const sourceSkill = join(plugin, '..', 'wakita-toolkit', 'skills', 'plugin-creator', 'SKILL.md')
      if (existsSync(sourceSkill)) {
        const sourceMeta = parseSkillFile(sourceSkill)
        assert.ok(sourceMeta, '源 plugin-creator 解析失败')
        assert.ok(
          skill.description.includes(sourceMeta.description),
          'zcode-plugin-creator 丢失了源 description（用途与触发词被覆盖）',
        )
      }
      assert.ok(skill.content.includes('平台限定'), 'zcode-plugin-creator 正文缺平台限定说明')
      assert.ok(skill.content.includes('official-plugins'), 'zcode-plugin-creator 正文缺 DSH 技能指向')
      continue
    }
    const hits = FORBIDDEN_IN_OTHERS.filter((term) => raw.includes(term))
    assert.equal(hits.length, 0, `${name}: 残留宿主专有词 ${hits.join(', ')}`)
  }

  assert.equal(whenToUseCount, EXPECTED_WHEN_TO_USE, `whenToUse 技能应为 ${EXPECTED_WHEN_TO_USE}，实际 ${whenToUseCount}`)
  assert.equal(
    resourceSkillCount,
    EXPECTED_RESOURCE_SKILLS,
    `带资源技能应为 ${EXPECTED_RESOURCE_SKILLS}，实际 ${resourceSkillCount}`,
  )
  assert.equal(
    resourceFileCount,
    EXPECTED_RESOURCE_FILES,
    `资源文件应为 ${EXPECTED_RESOURCE_FILES}，实际 ${resourceFileCount}`,
  )

  // ---- manifest：条数、文件数、SKILL.md 摘要与磁盘一致
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  assert.ok(Array.isArray(manifest.skills), 'manifest.skills 必须是数组')
  assert.equal(manifest.skills.length, EXPECTED_SKILLS, `manifest 技能数应为 ${EXPECTED_SKILLS}`)
  assert.ok(manifest.generatedAt, 'manifest 缺少 generatedAt')

  let manifestFiles = 0
  for (const record of manifest.skills) {
    const skillDir = join(skillsDir, record.name)
    assert.ok(existsSync(skillDir), `manifest 记录的技能不存在: ${record.name}`)
    const files = listFiles(skillDir).length
    assert.equal(record.files, files, `${record.name}: manifest 文件数 ${record.files} 与磁盘 ${files} 不一致`)
    assert.equal(record.sha256, sha256(join(skillDir, 'SKILL.md')), `${record.name}: SKILL.md 摘要与 manifest 不一致`)
    if (record.renamedFrom) {
      assert.equal(record.renamedFrom, 'plugin-creator', `${record.name}: renamedFrom 异常`)
    }
    manifestFiles += files
  }

  console.log(
    `smoke test: 技能 ${names.length} / whenToUse ${whenToUseCount} / 带资源技能 ${resourceSkillCount} ` +
      `/ 资源文件 ${resourceFileCount} / 产物文件合计 ${manifestFiles}`,
  )
  for (const note of notes) console.warn(`smoke test 提示: ${note}`)
}

/**
 * mock Host 真跑一次 apply()：守住注册字段、resourceBase 指向与 fail-open。
 * 只依赖 node 内置模块，不启动 DSH；index.js 改坏（例如 resourceBase 指到 skills 根）这里会红。
 */
async function verifyApply() {
  const registered = []
  const warns = []
  const mockCtx = {
    logger: { info: () => {}, warn: (message) => warns.push(String(message)) },
    skills: { register: (skill) => { registered.push(skill); return () => {} } },
  }

  const mod = await import('../index.js')
  assert.equal(typeof mod.apply, 'function', 'index.js 必须导出 apply(ctx)')
  mod.apply(mockCtx)

  assert.equal(registered.length, EXPECTED_SKILLS, `apply() 应注册 ${EXPECTED_SKILLS} 个技能，实际 ${registered.length}`)
  assert.equal(warns.length, 0, `apply() 不应告警，实际：${warns.join(' | ')}`)

  let withWhenToUse = 0
  for (const skill of registered) {
    assert.match(skill.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `${skill.name}: 技能名必须是 kebab-case`)
    assert.equal(skill.source, 'runtime', `${skill.name}: source 应为 runtime`)
    assert.ok(typeof skill.content === 'string' && skill.content.length > 0, `${skill.name}: content 必须是非空字符串`)
    assert.ok(existsSync(skill.path), `${skill.name}: path 指向的文件不存在`)
    assert.equal(skill.resourceBase?.kind, 'directory', `${skill.name}: resourceBase 必须是 directory`)
    assert.equal(skill.resourceBase?.path, join(skillsDir, skill.name), `${skill.name}: resourceBase 应指向该技能自己的目录`)
    if (skill.whenToUse) withWhenToUse += 1
  }
  assert.equal(withWhenToUse, EXPECTED_WHEN_TO_USE, `注册的技能里 whenToUse 应为 ${EXPECTED_WHEN_TO_USE} 个，实际 ${withWhenToUse}`)

  console.log(`smoke test: apply() 注册 ${registered.length} 个技能 / whenToUse ${withWhenToUse} 个 / 无告警`)
}

try {
  main()
  await verifyApply()
  // OK 放在最后打印：前面任何一项失败都会先抛错，不会出现「先 OK 后 FAIL」的误读
  console.log('smoke test: OK')
} catch (error) {
  console.error(`smoke test: FAIL — ${error?.message ?? error}`)
  process.exit(1)
}
