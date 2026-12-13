# koishi-plugin-random-file

关键词触发，随机上传一个图片/文件到 **群文件**（或私聊），图库地址可自由配置为**本地目录**或**网址清单**。基于 OneBot 协议（推荐 LLOneBot）。

仿照 `koishi-plugin-eat-what-pro` 的「关键词 → 随机发图」思路，把「发图片」换成了「上传文件」。

## 功能

- 多组关键词，每组各配一个图库（`groups`）
- 图库来源二选一：
  - **本地目录**：直接读取该目录（可选递归、按扩展名过滤），随机挑一个文件上传
  - **网址清单**：拉取一个文本/JSON 清单，随机挑一个 URL 下载后上传
- 关键词匹配：包含（contains）或完全相等（exact），可配置
- 也可额外注册指令（如 `/eat`）
- 同一文件对同一用户去重（去重时间可配置，0 表示不去重）
- 群聊上传到**群文件**，私聊上传到**私聊文件**
- 上传成功后可选发送一条文本回复（支持 `{name}` 占位符）

## 安装

把整个 `koishi-plugin-random-file` 文件夹放进 Koishi 的插件目录（或在 Koishi 控制台「插件市场 → 本地安装」指向本文件夹），然后启用插件并配置即可。

## 配置说明

### groups（关键词分组）

每个分组是一个对象，字段如下：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `name` | string | 是 | 分组名称，仅用于日志与说明 |
| `keywords` | string[] | 否 | 触发关键词，命中任意一个即触发 |
| `command` | string | 否 | 可选指令名（如 `eat`），留空则不注册指令 |
| `source` | string | 是 | 图库地址：本地目录路径，或 `http(s)://` 清单网址 |
| `recursive` | boolean | 否 | 本地目录是否递归子目录，默认 `true` |
| `extensions` | string[] | 否 | 本地目录扩展名过滤，默认 `['.jpg','.jpeg','.png','.gif','.webp','.bmp']`；留空 = 全部文件 |
| `folder` | string | 否 | 上传到群文件的子文件夹名称（仅群聊生效，支持 `/` 分隔的多级路径），留空或找不到 = 根目录 |

### 全局配置

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `matchMode` | 'contains' \| 'exact' | `contains` | 关键词匹配方式 |
| `dedupMinutes` | number | `60` | 同一文件去重时间（分钟），`0` = 不去重 |
| `cacheMinutes` | number | `10` | 网址清单缓存时间（分钟），`0` = 每次重新拉取 |
| `replyTemplate` | string | `已上传「{name}」` | 上传成功后的回复模板，支持 `{name}`；留空 = 不发文本 |

## 图库地址格式

### 本地目录

`source` 填本地目录路径即可。**绝对路径**最稳妥（如 `D:\images\foods`）；相对路径会基于 Koishi 启动时的工作目录解析。

例如：

```yaml
groups:
  - name: 食物
    keywords: [吃什么, 有啥吃的]
    source: D:\images\foods
    recursive: true
    extensions: [.jpg, .png]
```

### 网址清单

`source` 填一个 `http(s)://` 开头的网址，该网址返回**清单**，支持三种格式：

1. **纯文本**：每行一个文件 URL，空行忽略，`#` 开头为注释

   ```
   # 我的图片清单
   https://example.com/a.jpg
   https://example.com/b.png
   https://example.com/c.jpg
   ```

2. **JSON 数组（字符串）**

   ```json
   [
     "https://example.com/a.jpg",
     "https://example.com/b.png"
   ]
   ```

3. **JSON 数组（对象）**，可自定义文件名

   ```json
   [
     { "url": "https://example.com/a.jpg", "name": "小猫.jpg" },
     { "url": "https://example.com/b.png", "name": "小狗.png" }
   ]
   ```

   > 对象字段支持 `url` 或 `file`（二选一）和可选的 `name`；缺省 `name` 时取 URL 路径里的文件名。

名称（上传到群文件时的文件名）优先取清单里的 `name`，否则取 URL 或本地文件的文件名。

## 触发方式

- **关键词**：消息内容命中某分组 `keywords` 中的任意一个（按 `matchMode` 判断）即触发；多个分组命中时只触发**第一个**分组。
- **指令**：若给分组配置了 `command`，则 `/命令名` 也可触发（如 `/eat`）。

## 注意事项（重要）

1. **协议支持**：本插件通过 OneBot 的 `upload_group_file` / `upload_private_file` 接口上传文件。请确认你的 **LLOneBot 版本支持这两个接口**；若不支持，上传时会报错并在群里提示「不支持 upload_group_file 接口」等信息，此时请升级 LLOneBot 或反馈给我。
2. **只对 OneBot 生效**：插件面向 OneBot 适配器；在其他平台机器人下会提示「不是 OneBot 适配器」。
3. **远程文件**：网址清单里的文件会先下载到系统临时目录、上传后再自动删除，不留残留。
4. **去重范围**：去重按「群/频道 + 用户 + 分组」维度记录，`dedupMinutes` 内不会给同一用户重复发同一个文件。
5. **相对路径**：本地目录建议用绝对路径，避免因启动目录不同而找不到文件。
6. **子文件夹**：`folder` 填的是文件夹**名称**（可用 `/` 分隔多级路径）。插件会通过 `get_group_root_files` / `get_group_files_by_folder` 接口查出该名称对应的目录 ID 再上传；**若文件夹不存在（或接口不支持）则自动回退到根目录，不报错**。

## 示例配置

```yaml
# koishi.yml（节选）
plugins:
  random-file:
    matchMode: contains
    dedupMinutes: 60
    cacheMinutes: 10
    replyTemplate: 已上传「{name}」
    groups:
      - name: 食物
        keywords: [吃什么, 有啥吃的]
        command: eat
        source: D:\images\foods
        recursive: true
        extensions: [.jpg, .jpeg, .png, .gif, .webp, .bmp]
        folder: 壁纸
      - name: 涩图
        keywords: [来点涩图]
        source: https://example.com/manifest.txt
```
