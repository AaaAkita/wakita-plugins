/**
 * wakita-toolkit-for-dsh —— Host 插件入口。
 *
 * 本 bundle 只做一件事：把包内 skills/ 下的 39 个领域技能逐个注册给 DSH，
 * 让它们出现在新会话的技能目录里、可被模型按需加载（正文按需读取，资源目录保持可访问）。
 *
 * 技能正文与资源由 scripts/sync-from-toolkit.py 从 plugins/wakita-toolkit/skills/ 生成，不要手改。
 * 管控能力（拦截/审计/规范/角色）在 wakita-governance-for-dsh 里，与本插件互不依赖。
 */

import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseSkillFile } from './lib/skill-frontmatter.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const skillsDir = join(here, 'skills')

export const inject = ['skills']

/**
 * 注册包内全部技能。
 *
 * fail-open：单个技能读不动/解析失败只告警跳过，不影响其余技能；
 * 但注册数为 0 时明确 warn——不能把「一个都没注册上」伪装成启用成功。
 */
export function apply(ctx) {
  let entries
  try {
    entries = readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch (error) {
    ctx.logger?.warn?.(`[wakita-toolkit-for-dsh] 技能目录不可读，未注册任何技能：${skillsDir}（${error?.message ?? error}）`)
    return
  }

  let registered = 0
  const failed = []

  for (const name of entries) {
    const file = join(skillsDir, name, 'SKILL.md')
    try {
      const skill = parseSkillFile(file)
      if (!skill) {
        failed.push(`${name}（缺少 name/description frontmatter）`)
        ctx.logger?.warn?.(`[wakita-toolkit-for-dsh] 技能 ${name} 的 frontmatter 不完整，已跳过`)
        continue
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
      registered += 1
    } catch (error) {
      // 单个技能失败（文件被删、编码异常、宿主 register 抛错）不能拖垮其它技能。
      failed.push(name)
      ctx.logger?.warn?.(`[wakita-toolkit-for-dsh] 技能 ${name} 注册失败，已跳过：${error?.message ?? error}`)
    }
  }

  if (registered === 0) {
    ctx.logger?.warn?.(
      `[wakita-toolkit-for-dsh] 未注册任何技能（目录 ${skillsDir} 下发现 ${entries.length} 个目录）。` +
        '技能产物可能未生成，请先运行 scripts/sync-from-toolkit.py。',
    )
    return
  }

  const suffix = failed.length > 0 ? `，${failed.length} 个失败：${failed.join('、')}` : ''
  ctx.logger?.info?.(`[wakita-toolkit-for-dsh] 已注册 ${registered} 个技能${suffix}`)
}
