/**
 * wakita 运行态数据：审计日志与保护清单。
 *
 * 数据目录优先级：
 *   WAKITA_STATE_DIR  >  $DSH_HOME/wakita  >  ~/.dsh/wakita
 *
 * 不放插件包目录：DSH 的本地目录安装是 link，但插件升级/重装/打包方式变化时
 * 包目录不保证是持久数据位置（ZCode/Codex 版曾因写入插件缓存副本而在升级后丢日志）。
 *
 * fail-open 边界：只有审计写入失败允许静默降级；规则/状态目录/保护清单损坏一律告警，
 * 规则结构错误直接抛错让插件加载失败，避免「插件显示已启用但拦截规则少了一条」。
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

const CASE_INSENSITIVE = process.platform === 'win32'
const AUDIT_MAX_BYTES = 5 * 1024 * 1024

export function resolveStateDir() {
  if (process.env.WAKITA_STATE_DIR) return process.env.WAKITA_STATE_DIR
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(dshHome, 'wakita')
}

function ensureDir(dir, logger) {
  try {
    mkdirSync(dir, { recursive: true })
    return true
  } catch (error) {
    logger?.warn?.(`[wakita-governance-for-dsh] 状态目录创建失败：${dir}：${error?.message ?? error}`)
    return false
  }
}

function normalizePath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * 把路径折叠成可比较的规范形式：统一分隔符、消掉 `.` 与可回退的 `..`、Windows 下折叠大小写。
 * 不依赖仓库根：绝对路径与相对路径都能做词法折叠，避免 `src/x/../secret.md` 这类绕过。
 */
export function normalizeForMatch(filePath) {
  const unified = String(filePath).replace(/\\/g, '/')
  const absolute = unified.startsWith('/') || /^[A-Za-z]:\//.test(unified)
  const segments = []

  for (const segment of unified.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length > 0 && segments[segments.length - 1] !== '..') segments.pop()
      else if (!absolute) segments.push('..')
      continue
    }
    segments.push(segment)
  }

  const joined = segments.join('/')
  const prefix = absolute && unified.startsWith('/') ? '/' : ''
  const normalized = prefix + joined
  return CASE_INSENSITIVE ? normalized.toLowerCase() : normalized
}

function isSafeRelativePath(rawPath) {
  if (!rawPath) return false
  if (isAbsolute(rawPath) || /^[A-Za-z]:/.test(rawPath) || rawPath.startsWith('/')) return false
  const segments = rawPath.replace(/\\/g, '/').split('/').filter((segment) => segment && segment !== '.')
  if (segments.length === 0) return false
  return !segments.includes('..')
}

export function createState({ stateDir, dataDir, logger }) {
  ensureDir(stateDir, logger)

  const auditLogPath = process.env.WAKITA_AUDIT_LOG || join(stateDir, 'audit.log')
  const protectedFilePath = process.env.WAKITA_PROTECTED_FILE || join(stateDir, 'protected.json')

  let rules
  try {
    rules = JSON.parse(readFileSync(join(dataDir, 'rules.json'), 'utf8'))
  } catch (error) {
    throw new Error(`[wakita-governance-for-dsh] 规则文件读取失败：${error?.message ?? error}`)
  }
  if (!Array.isArray(rules?.dangerousCommands)) {
    throw new Error('[wakita-governance-for-dsh] 规则文件缺少 dangerousCommands 数组，拒绝以空规则启动')
  }

  const compiledCommands = []
  for (const [pattern, reason] of rules.dangerousCommands) {
    try {
      compiledCommands.push({ regex: new RegExp(pattern, 'i'), reason })
    } catch (error) {
      logger?.warn?.(
        `[wakita-governance-for-dsh] 危险命令规则编译失败，该条规则未生效：${pattern}：${error?.message ?? error}`,
      )
    }
  }
  if (compiledCommands.length !== rules.dangerousCommands.length) {
    logger?.warn?.(
      `[wakita-governance-for-dsh] 危险命令规则 ${rules.dangerousCommands.length} 条中有 ${rules.dangerousCommands.length - compiledCommands.length} 条不可用`,
    )
  }

  let protectedCache
  let protectedCacheMtime = -1
  let protectedWarnedMtime = -1

  function readProtectedOverrides() {
    let mtime = -1
    try {
      mtime = statSync(protectedFilePath).mtimeMs
    } catch {
      mtime = -1
    }
    if (protectedCache !== undefined && mtime === protectedCacheMtime) return protectedCache
    protectedCacheMtime = mtime
    if (mtime === -1) {
      protectedCache = []
      return protectedCache
    }
    try {
      const parsed = JSON.parse(readFileSync(protectedFilePath, 'utf8'))
      protectedCache = Array.isArray(parsed?.protectedFiles) ? parsed.protectedFiles.filter(Boolean) : []
      if (!Array.isArray(parsed?.protectedFiles)) {
        logger?.warn?.(`[wakita-governance-for-dsh] 保护清单格式异常，已忽略：${protectedFilePath}`)
      }
    } catch (error) {
      if (protectedWarnedMtime !== mtime) {
        protectedWarnedMtime = mtime
        logger?.warn?.(
          `[wakita-governance-for-dsh] 保护清单读取失败，本次按空清单处理（保护能力降级）：${protectedFilePath}：${error?.message ?? error}`,
        )
      }
      protectedCache = []
    }
    return protectedCache
  }

  function loadProtectedFiles() {
    const merged = []
    const seen = new Set()
    for (const item of [...(rules.defaultProtectedFiles ?? []), ...readProtectedOverrides()]) {
      const normalized = normalizePath(item).trim()
      if (!normalized || seen.has(normalized)) continue
      seen.add(normalized)
      merged.push(normalized)
    }
    return merged
  }

  function persistProtectedOverrides(entries) {
    try {
      writeFileSync(
        protectedFilePath,
        `${JSON.stringify({ protectedFiles: entries }, null, 2)}\n`,
        'utf8',
      )
      protectedCache = entries
      try {
        protectedCacheMtime = statSync(protectedFilePath).mtimeMs
      } catch {
        protectedCacheMtime = -1
      }
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error?.message ?? String(error) }
    }
  }

  function rotateAuditLog() {
    try {
      if (statSync(auditLogPath).size < AUDIT_MAX_BYTES) return
      renameSync(auditLogPath, `${auditLogPath}.1`)
    } catch {
      /* 文件不存在或轮转失败都不阻塞写入 */
    }
  }

  return {
    stateDir,
    auditLogPath,
    protectedFilePath,
    rules,

    matchDangerousCommand(command) {
      if (!command) return undefined
      for (const { regex, reason } of compiledCommands) {
        if (regex.test(command)) return reason
      }
      return undefined
    },

    findProtectedPath(filePath) {
      const target = normalizeForMatch(filePath)
      if (!target) return undefined
      for (const candidate of loadProtectedFiles()) {
        const key = normalizeForMatch(candidate)
        if (!key) continue
        if (target === key || target.endsWith(`/${key}`)) return candidate
      }
      return undefined
    },

    /**
     * 返回 { status, path }：
     *   added / duplicate / invalid / io-error
     * io-error 需要让调用方按错误展示，不能和「已存在」混在一起。
     */
    addProtectedFile(rawPath) {
      const cleaned = String(rawPath ?? '').trim().replace(/^["']|["']$/g, '')
      if (!isSafeRelativePath(cleaned)) return { status: 'invalid', path: cleaned }
      const normalized = normalizePath(cleaned)
      const defaults = new Set((rules.defaultProtectedFiles ?? []).map(normalizePath))
      if (defaults.has(normalized)) return { status: 'duplicate', path: normalized }
      const overrides = readProtectedOverrides()
      const key = normalizeForMatch(normalized)
      if (overrides.some((entry) => normalizeForMatch(entry) === key)) {
        return { status: 'duplicate', path: normalized }
      }
      const result = persistProtectedOverrides([...overrides, normalized])
      if (!result.ok) {
        return { status: 'io-error', path: normalized, error: result.error }
      }
      return { status: 'added', path: normalized }
    },

    appendAudit(entry) {
      try {
        rotateAuditLog()
        appendFileSync(auditLogPath, `${JSON.stringify(entry)}\n`, 'utf8')
      } catch {
        /* fail-open：只有写日志失败允许静默，不能影响工具结果 */
      }
    },

    readAudit(limit = 50) {
      if (!existsSync(auditLogPath)) return []
      try {
        const lines = readFileSync(auditLogPath, 'utf8').split(/\r?\n/).filter(Boolean)
        return lines.slice(-limit)
      } catch (error) {
        logger?.warn?.(`[wakita-governance-for-dsh] 审计日志读取失败：${error?.message ?? error}`)
        return []
      }
    },
  }
}
