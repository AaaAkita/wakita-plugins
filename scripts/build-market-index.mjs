#!/usr/bin/env node
/**
 * 生成 DSH 插件市场索引 index.json（format 1）。
 *
 * DSH 的插件市场只认 http(s) 或 git+https/git+ssh 索引地址；Git 索引固定读取仓库根目录的
 * index.json（默认分支）。本脚本把仓库里可被 DSH 安装的 bundle 汇总成该索引：
 *   - 只收 DSH bundle（有 package.json 且声明 dsh.bundle.patch）；ZCode/Codex 插件装不进 DSH，不收。
 *   - 版本、引擎约束直接读各自 package.json，标题/描述读 locale/{zh,en}.json，图标内联为 data URL
 *     （Git 索引要求绝对 https 或 data URL；内联可离线显示，图标上限 32 KiB）。
 *   - 安装源固定到某个 commit（默认当前 HEAD），所以索引一变就要重新生成并提交。
 *
 * 用法：
 *   node scripts/build-market-index.mjs            # 用当前 HEAD 作为安装 commit
 *   node scripts/build-market-index.mjs --commit <40位 sha>
 * 环境变量：
 *   WAKITA_INDEX_COMMIT   同 --commit
 */

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO_URL = 'https://github.com/AaaAkita/wakita-plugins'

/** 只列 DSH 能安装的 bundle：目录名与包名一致，且声明了 dsh.bundle.patch。 */
const DSH_PLUGINS = ['wakita-governance-for-dsh', 'wakita-toolkit-for-dsh']

/** 分类声明：插件 metadata.category 只能引用这里声明过的 id。 */
const CATEGORIES = {
  governance: { title: { en: 'Governance', zh: '管控' } },
  skills: { title: { en: 'Skills', zh: '技能包' } },
}

/** 每个插件的展示补充信息（标题/描述仍取自插件自己的 locale）。 */
const PLUGIN_META = {
  'wakita-governance-for-dsh': {
    category: 'governance',
    keywords: ['dsh', 'wakita', 'guard', 'audit', 'subagent', '工作规范'],
  },
  'wakita-toolkit-for-dsh': {
    category: 'skills',
    keywords: ['dsh', 'wakita', 'skills', '领域技能'],
  },
}

const ICON_LIMIT = 32 * 1024
const ICON_MEDIA = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' }

function argCommit() {
  const index = process.argv.indexOf('--commit')
  if (index !== -1 && process.argv[index + 1]) return process.argv[index + 1]
  if (process.env.WAKITA_INDEX_COMMIT) return process.env.WAKITA_INDEX_COMMIT
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
}

function localized(file) {
  const value = JSON.parse(readFileSync(file, 'utf8')).meta ?? {}
  return { title: value.title, description: value.description }
}

/** 图标内联为 data URL：Git 索引不接受相对路径，内联可离线显示。 */
function inlineIcon(pluginDir) {
  const icon = join(pluginDir, 'icon.png')
  const bytes = readFileSync(icon)
  if (bytes.length > ICON_LIMIT) {
    throw new Error(`${icon} 有 ${bytes.length} 字节，超过索引图标上限 ${ICON_LIMIT}`)
  }
  return `data:${ICON_MEDIA['.png']};base64,${bytes.toString('base64')}`
}

function buildPlugin(name, commit, publishTimestamp) {
  const dir = join(repo, 'plugins', name)
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  if (manifest.name !== name) throw new Error(`${name}: package.json 的 name 不一致`)
  if (!manifest.dsh?.bundle?.patch) throw new Error(`${name}: 不是 DSH bundle（缺 dsh.bundle.patch）`)

  const zh = localized(join(dir, 'locale', 'zh.json'))
  const en = localized(join(dir, 'locale', 'en.json'))
  const meta = PLUGIN_META[name] ?? {}

  return {
    name,
    title: { en: en.title, zh: zh.title },
    description: { en: en.description, zh: zh.description },
    icon: inlineIcon(dir),
    author: 'AaaAkita',
    repository: { url: REPO_URL, directory: `plugins/${name}` },
    metadata: {
      category: meta.category,
      keywords: meta.keywords ?? [],
    },
    versions: [
      {
        version: manifest.version,
        publishTimestamp,
        source: {
          type: 'git',
          url: REPO_URL,
          commit,
          path: `plugins/${name}`,
        },
        engines: manifest.engines?.dsh ? { dsh: manifest.engines.dsh } : {},
      },
    ],
  }
}

function main() {
  const commit = argCommit()
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`commit 必须是 40 位小写十六进制：${commit}`)
  // 用该 commit 的提交时间做发布时间，重新生成时结果稳定（不引入当前时间）。
  const publishTimestamp = Number.parseInt(
    execFileSync('git', ['log', '-1', '--format=%ct', commit], { cwd: repo, encoding: 'utf8' }).trim(),
    10,
  )

  const plugins = DSH_PLUGINS.map((name) => buildPlugin(name, commit, publishTimestamp))
  const index = {
    format: 1,
    title: { en: 'Wakita plugins', zh: 'Wakita 插件仓库' },
    description: {
      en: 'Wakita governance and domain-skill bundles for DeepSeek Harness.',
      zh: 'Wakita 在 DSH 上的管控插件与领域技能包。',
    },
    metadata: { categories: CATEGORIES },
    plugins,
  }

  const target = join(repo, 'index.json')
  writeFileSync(target, `${JSON.stringify(index, null, 2)}\n`, 'utf8')
  console.log(`[market-index] 写入 index.json：${plugins.length} 个插件，commit ${commit}`)
}

try {
  main()
} catch (error) {
  console.error(`[market-index] 失败：${error?.message ?? error}`)
  process.exit(1)
}
