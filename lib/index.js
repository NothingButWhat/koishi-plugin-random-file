'use strict'

const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')
const { Schema } = require('koishi')

const name = 'random-file'

// 判断 source 是网址还是本地路径
function isUrl(source) {
  return /^https?:\/\//i.test(source)
}

// 从 URL 提取文件名（不含查询参数与片段）
function nameFromUrl(url) {
  try {
    const base = decodeURIComponent(path.posix.basename(new URL(url).pathname))
    return base || 'file'
  } catch {
    return 'file'
  }
}

// 列出本地目录中的文件（可选递归、按扩展名过滤）
async function listLocalFiles(dir, recursive, extensions) {
  const exts = (extensions || []).map((ext) => ext.toLowerCase())
  const result = []
  async function walk(current) {
    let entries
    try {
      entries = await fs.readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (recursive) await walk(full)
      } else if (entry.isFile()) {
        if (exts.length === 0 || exts.includes(path.extname(entry.name).toLowerCase())) {
          result.push(full)
        }
      }
    }
  }
  await walk(dir)
  return result
}

// 把清单里的每一项规整为 { url, name }
function normalizeItem(item) {
  if (typeof item === 'string') {
    const url = item.trim()
    return url ? { url, name: nameFromUrl(url) } : null
  }
  if (item && typeof item === 'object') {
    const url = String(item.url || item.file || '').trim()
    if (!url) return null
    return { url, name: item.name || nameFromUrl(url) }
  }
  return null
}

// 解析网址清单 → [{ url, name }]
function parseManifest(raw) {
  let parsed = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        parsed = JSON.parse(raw)
      } catch {
        // 保留为纯文本，按行解析
      }
    }
  }

  let arr
  if (Array.isArray(parsed)) {
    arr = parsed
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.files || parsed.list || parsed.urls)) {
    arr = parsed.files || parsed.list || parsed.urls
  } else if (typeof parsed === 'string') {
    arr = parsed.split(/\r?\n/)
  } else {
    arr = []
  }
  return arr.map(normalizeItem).filter(Boolean)
}

// 按名称解析群文件夹 → folder_id；找不到或无法解析时返回 undefined（表示回退到根目录）
async function resolveFolderId(internal, groupId, folderName) {
  const segments = String(folderName || '').split(/[\\/]/).map((segment) => segment.trim()).filter(Boolean)
  if (!segments.length) return undefined
  try {
    if (typeof internal.getGroupRootFiles !== 'function') return undefined
    let list = await internal.getGroupRootFiles(groupId)
    let folderId
    for (let i = 0; i < segments.length; i++) {
      const folders = (list && list.folders) || []
      const hit = folders.find((folder) => folder.folder_name === segments[i])
      if (!hit) return undefined
      folderId = hit.folder_id
      if (i < segments.length - 1) {
        if (typeof internal.getGroupFilesByFolder !== 'function') return undefined
        list = await internal.getGroupFilesByFolder(groupId, folderId)
      }
    }
    return folderId
  } catch {
    return undefined
  }
}

// 每个关键词分组的配置项
const Group = Schema.object({
  name: Schema.string().required().description('分组名称（仅用于日志与说明）。'),
  keywords: Schema.array(Schema.string()).role('table').description('触发关键词；消息命中任意一个即触发。').default([]),
  command: Schema.string().description('可选：额外注册一个指令（如 eat）；留空则不注册。').default(''),
  source: Schema.string().required().description('图库地址：本地目录路径，或以 http(s):// 开头的清单文件网址。'),
  recursive: Schema.boolean().description('本地目录是否递归搜索子目录。').default(true),
  extensions: Schema.array(Schema.string()).role('table').description('本地目录的文件扩展名过滤（如 .jpg）；留空表示不过滤（全部文件）。').default(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']),
  folder: Schema.string().description('上传到群文件的子文件夹名称（仅群聊生效；支持 / 或 \\ 分隔的多级路径；留空或找不到时发到根目录）。').default(''),
})

const Config = Schema.object({
  groups: Schema.array(Group).role('table').description('关键词分组：每个分组对应一个图库。').default([]),
  matchMode: Schema.union(['contains', 'exact']).description('关键词匹配方式：contains 包含即触发，exact 完全相等。').default('contains'),
  dedupMinutes: Schema.number().min(0).description('同一文件对同一用户去重的时间（分钟）；0 表示不去重。').default(60),
  cacheMinutes: Schema.number().min(0).description('网址清单的缓存时间（分钟）；0 表示每次都重新拉取。').default(10),
  replyTemplate: Schema.string().role('textarea', { rows: [2, 2] }).description('上传成功后的回复模板，支持 {name}；留空则不发送任何文本。').default('已上传「{name}」'),
})

function apply(ctx, config) {
  const groups = config.groups || []
  // 去重记录：key → { ts, seen: Set }
  const history = new Map()
  // 网址清单缓存：url → { ts, items }
  const listCache = new Map()

  // 读取某分组可用的文件项 → [{ path? , url?, name }]
  async function getItems(group) {
    if (!isUrl(group.source)) {
      const dir = path.resolve(group.source)
      const files = await listLocalFiles(dir, group.recursive !== false, group.extensions)
      return files.map((file) => ({ path: file, name: path.basename(file) }))
    }
    const cached = listCache.get(group.source)
    if (cached && Date.now() - cached.ts < config.cacheMinutes * 60 * 1000) {
      return cached.items
    }
    const raw = await ctx.http.get(group.source)
    const items = parseManifest(raw)
    listCache.set(group.source, { ts: Date.now(), items })
    return items
  }

  const identity = (item) => item.path || item.url

  async function handle(session, group, index) {
    let items
    try {
      items = await getItems(group)
    } catch (error) {
      return session.send(`[random-file] 读取图库失败：${error.message}`)
    }
    if (!items.length) {
      return session.send(`[random-file] 分组「${group.name}」没有可用文件。`)
    }

    // 随机抽取（可带去重）
    let chosen
    if (config.dedupMinutes > 0) {
      const key = `${session.guildId || session.channelId}:${session.userId}:${index}`
      let record = history.get(key)
      if (!record || Date.now() - record.ts >= config.dedupMinutes * 60 * 1000) {
        record = { ts: Date.now(), seen: new Set() }
        history.set(key, record)
      }
      const fresh = items.filter((item) => !record.seen.has(identity(item)))
      if (fresh.length) {
        chosen = fresh[Math.floor(Math.random() * fresh.length)]
      } else {
        record.seen.clear()
        chosen = items[Math.floor(Math.random() * items.length)]
      }
      record.seen.add(identity(chosen))
    } else {
      chosen = items[Math.floor(Math.random() * items.length)]
    }

    // 准备本地文件（远程 URL 先下载到临时文件）
    let localPath = chosen.path || null
    let tempFile = null
    try {
      if (!localPath) {
        const { data, filename } = await ctx.http.file(chosen.url)
        const ext = path.extname(filename) || path.extname(new URL(chosen.url).pathname) || ''
        tempFile = path.join(os.tmpdir(), `random-file-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`)
        await fs.writeFile(tempFile, Buffer.from(data))
        localPath = tempFile
      }

      // 上传（OneBot：upload_group_file / upload_private_file）
      const internal = session.bot && session.bot.internal
      if (!internal) {
        throw new Error('当前机器人不是 OneBot 适配器，无法上传文件。')
      }
      if (session.guildId) {
        if (typeof internal.uploadGroupFile !== 'function') {
          throw new Error('当前 OneBot 实现不支持 upload_group_file 接口。')
        }
        const folderId = await resolveFolderId(internal, session.guildId, group.folder)
        await internal.uploadGroupFile(session.guildId, localPath, chosen.name, folderId)
      } else {
        if (typeof internal.uploadPrivateFile !== 'function') {
          throw new Error('当前 OneBot 实现不支持 upload_private_file 接口。')
        }
        await internal.uploadPrivateFile(session.userId, localPath, chosen.name)
      }
    } catch (error) {
      return session.send(`[random-file] 上传失败：${error.message}`)
    } finally {
      if (tempFile) {
        await fs.unlink(tempFile).catch(() => {})
      }
    }

    // 成功后的文本回复
    if (config.replyTemplate) {
      await session.send(config.replyTemplate.replace(/\{name\}/g, chosen.name))
    }
  }

  // 关键词触发
  ctx.on('message', (session) => {
    const content = String(session.content || '').trim()
    if (!content || session.userId === session.selfId) return
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i]
      const keywords = (group.keywords || []).map((kw) => String(kw).trim()).filter(Boolean)
      if (!keywords.length) continue
      const hit = keywords.some((kw) => (config.matchMode === 'exact' ? content === kw : content.includes(kw)))
      if (hit) {
        return handle(session, group, i)
      }
    }
  })

  // 指令触发
  groups.forEach((group, i) => {
    const cmd = String(group.command || '').trim()
    if (!cmd) return
    ctx.command(cmd, `随机发送「${group.name}」中的一个文件`).action(({ session }) => handle(session, group, i))
  })
}

module.exports = { name, Config, apply }
