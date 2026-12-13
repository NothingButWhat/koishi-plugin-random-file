import { Context, Schema } from 'koishi'

export const name: string
export const Config: Schema<Config>

export interface GroupConfig {
  /** 分组名称（仅用于日志与说明） */
  name: string
  /** 触发关键词 */
  keywords: string[]
  /** 可选：额外注册的指令名，留空则不注册 */
  command: string
  /** 图库地址：本地目录路径，或 http(s) 清单文件网址 */
  source: string
  /** 本地目录是否递归搜索子目录 */
  recursive: boolean
  /** 本地目录的文件扩展名过滤，留空表示全部文件 */
  extensions: string[]
  /** 上传到群文件的子文件夹名称（仅群聊生效；支持多级路径；找不到时发到根目录） */
  folder: string
}

export interface Config {
  groups: GroupConfig[]
  /** 关键词匹配方式 */
  matchMode: 'contains' | 'exact'
  /** 同一文件去重时间（分钟），0 表示不去重 */
  dedupMinutes: number
  /** 网址清单缓存时间（分钟），0 表示每次重新拉取 */
  cacheMinutes: number
  /** 上传成功后的回复模板，支持 {name}；留空则不发送文本 */
  replyTemplate: string
}

export function apply(ctx: Context, config: Config): void
