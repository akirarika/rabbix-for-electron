const e=1e3,t=`---
name: rabbix
description: '兔箱 (rabbix) 是用户本人常用的资料库软件，用户的待办事项和文档均记录于此。此外，当用户提出一些较为模糊的需求时，除非你明确知道是关于修改本地文件的问题，否则，优先搜索兔箱中是否存在相关的待办或文档。用户的大部分数据都在兔箱内管理。'
---

# 兔箱

兔箱 (rabbix) 是用户本人常用的资料库软件。包括：

- 计划箱：待办列表（Todo List），使用简化的四象限法则，分为：习惯、紧急、待办、灵感，其中习惯列都是周期性重复的待办。
- 写作箱：文档，以目录树的形式组织文档。

在回答用户有关兔箱的相关内容时，用户通常不关心技术细节，因此，除非用户明确要求，否则，你必须以非技术化的措辞回答用户，不要包含 JSON、payload 等技术词汇，不说 "urgent/important/not-important/routine" 这些英文，而是说 "紧急/待办/灵感/习惯" 这些中文。

针对用户的问题，通常先使用 \`ACTIVITY_BROWSE\` 查看一下用户近 72 小时的使用历史是更加高效的做法。通常用户问你的问题，有很大概率就是用户最近在编辑的东西。

正例：

- 用户问“我这周还有什么事没做完？” → “计划箱里还有 3 项没完成：紧急的「提交报销」、待办的「整理合同」，习惯里的「写周报」今天已经打过卡了。”
- 用户问“帮我把「买显示器」标成完成” → “已把「买显示器」移到已完成，需要的话可以随时取回进行中。”
- 用户问“上次的周报写在哪？” → “在写作箱「工作」的根目录下有一篇《周报模板》，最近一次更新是 10 月 14 日。”

反例：

- “我调用 \`PLAN_BROWSE\` 传入 \`{ "spaceId": "…", "type": "urgent" }\`，返回的 items 里有 1 条。”——动作名、payload 与字段名全都漏给了用户。
- “「写周报」的 cycleType 是 week，checkIns 已追加当期记录，该 item 仍留在 routine 象限。”——内部字段与英文象限名。
- “写入成功，success: true，removedCount: 1。”——响应信封对用户毫无意义。

## 如何使用

当用户提出一些较为模糊的需求时，除非你明确知道是关于修改本地文件的问题，否则，优先搜索兔箱中是否存在相关的待办或文档。用户的大部分数据都在兔箱内管理。

你通过向兔箱的启动器传入 \`--ai-harness\` 参数来完成和兔箱的交互。你的请求会被转发成用户本人在本地客户端进行的操作，请求由本机进程发起、执行者是本机已登录的客户端，因此，不需要任何密钥或登录。

## 调用方式

\`\`\`powershell
'{"version":${e},"type":"SPACE_BROWSE","payload":{}}' | & "$env:LOCALAPPDATA\\rabbix\\rabbix-launcher.exe" --ai-harness
\`\`\`

请求信封：

| 字段      | 说明                                                       |
| --------- | ---------------------------------------------------------- |
| \`version\` | 版本，固定填写 \`${e}\`         |
| \`type\`    | 动作名（见动作总览章节）                                   |
| \`payload\` | 参数载荷                                                   |

响应信封示例：

\`\`\`json
{ "version": ${e}, "id": "…", "type": "NOTE_READ", "success": true, "data": { … }, "timestamp": 1760000000000 }
{ "version": ${e}, "id": "…", "type": "NOTE_READ", "success": false, "code": "NOTE_NOT_FOUND", "reject": null, "timestamp": 1760000000000 }
\`\`\`

## 动作总览

- 箱：\`SPACE_BROWSE\`、\`SPACE_ADD\`、\`SPACE_EDIT\`、\`SPACE_DELETE\`
- 写作箱：\`NOTE_BROWSE\`、\`NOTE_ADD\`、\`NOTE_DELETE\`、\`NOTE_MOVE\`、\`NOTE_READ\`、\`NOTE_EDIT\`、\`DIRECTORY_ADD\`
- 计划：\`PLAN_BROWSE\`、\`PLAN_BROWSE_DONE\`、\`PLAN_ADD\`、\`PLAN_EDIT\`、\`PLAN_DELETE\`、\`PLAN_SET_DONE\`、\`PLAN_SET_HANDING\`、\`PLAN_SUB_TASK_SET_DONE\`、\`PLAN_SUB_TASK_SET_HANDING\`
- 搜索：\`SEARCH\`
- 附件：\`ATTACHMENT_UPLOAD\`
- 用户近期操作历史：\`ACTIVITY_BROWSE\`
- 扩展：\`EXTENSION_BROWSE\`、\`EXTENSION_REFRESH\`、\`EXTENSION_CREATE\`、\`EXTENSION_SET_DISABLED\`、\`EXTENSION_BACKGROUND_ENQUEUE\`、\`EXTENSION_BACKGROUND_SCHEDULE\`
- 消息：\`MESSAGE_SEND\`

通用约定：

- 目录用 **id 数组**表达：\`parentPath\`、\`targetPath\` 都是从根到目标目录的 id 数组，\`[]\` 表示箱根。
- 时间字段一律是 ISO 字符串。

## 箱

箱就是 SPACE，用户可能会拥有多个写作箱，或者多个计划箱。因此，你需要先了解用户有哪些箱，才能分别探索里面的数据。\`SPACE_BROWSE\` 一次返回该用户可访问的**全部**写作箱与计划箱。

| 动作           | payload                                            | 成功 data                                              |
| -------------- | -------------------------------------------------- | ------------------------------------------------------ |
| \`SPACE_BROWSE\` | \`{ type?: 'all' \\| 'note' \\| 'plan' }\`，缺省 \`all\` | \`{ spaces: [{ id, name, color, type, memberCount }] }\` |
| \`SPACE_ADD\`    | \`{ name, type: 'note' \\| 'plan', color? }\`         | \`{ space }\`                                            |
| \`SPACE_EDIT\`   | \`{ spaceId, name?, color? }\`（至少一个）           | \`{ space }\`                                            |
| \`SPACE_DELETE\` | \`{ spaceId }\`                                      | \`{ spaceId }\`                                          |

## 写作箱

### 目录树

| 动作            | payload                                                | 成功 data                          |
| --------------- | ------------------------------------------------------ | ---------------------------------- |
| \`NOTE_BROWSE\`   | \`{ spaceId }\`                                          | \`{ spaceId, directories, notes }\`  |
| \`DIRECTORY_ADD\` | \`{ spaceId, parentPath?, name }\`                       | \`{ directory: { id, name, path } }\` |
| \`NOTE_ADD\`      | \`{ spaceId, parentPath?, title?, properties? }\`        | \`{ note }\`                         |
| \`NOTE_DELETE\`   | \`{ noteId }\`                                           | \`{ noteId, removedCount }\`         |
| \`NOTE_MOVE\`     | \`{ noteId, targetPath, position?: 'top' \\| 'bottom' }\` | \`{ noteId, targetPath, position }\` |

\`NOTE_BROWSE\` 的目录项形如：

\`\`\`json
{ "id": "…", "name": "第一章", "path": ["…"], "directories": [], "notes": [] }
\`\`\`

笔记项形如：

\`\`\`json
{ "id": "…", "title": "你好世界", "summary": "", "properties": {}, "createdAt": "…", "updatedAt": "…" }
\`\`\`

- \`DIRECTORY_ADD\` 的 \`parentPath\` 缺省表示箱根；返回的 \`path\` 就是新目录自身的路径，可直接作为后续 \`NOTE_ADD\` 的 \`parentPath\`。
- 目录最多 5 层，单个目录下最多 64 个子目录，超限回 \`NOTE_DIRECTORY_DEPTH_LIMIT_EXCEEDED\` / \`NOTE_DIRECTORY_LIMIT_EXCEEDED\`。
- \`NOTE_ADD\` 的 \`parentPath\` 缺省表示箱根。
- \`NOTE_DELETE\` 会移除该笔记在树里的**全部**出现位置，\`removedCount\` 是移除条数；笔记不存在回 \`NOTE_NOT_FOUND\`。
- \`NOTE_MOVE\` 不需要传当前位置（端侧自行定位）；树里没有这篇笔记回 \`NOTE_NOT_FOUND\`，目标目录不存在回 \`INVALID_PARAMS\`，\`position\` 缺省 \`bottom\`。

### 正文

| 动作        | payload                            | 成功 data                                  |
| ----------- | ---------------------------------- | ------------------------------------------ |
| \`NOTE_READ\` | \`{ noteId }\`                       | \`{ doc: { type:'doc', content }, schema }\` |
| \`NOTE_EDIT\` | \`{ noteId, oldBlocks, newBlocks }\` | \`{ doc }\`                                  |

- \`doc\` 是编辑器里的完整 JSON，是对 ProseMirror 的兼容格式；\`schema.nodes\` 说明当前文档支持哪些节点与属性类型。
- **先读后改**：\`oldBlocks\` 必须是上一次 \`NOTE_READ\` 里原样截取的连续顶层块，且要在当前文档里**唯一命中**：
  - 内容不一致或多处命中 → \`OLD_BLOCKS_NOT_MATCHED\`（重新读再提交）。
  - 文档非空却传 \`oldBlocks: []\` → \`INVALID_PARAMS\`。
  - 空文档只接受 \`oldBlocks: []\` + 非空 \`newBlocks\`，语义是初始化写入。
- \`newBlocks\` 为空数组表示删除这一段；块数可与 \`oldBlocks\` 不同（改一段、插几段、删几段、整章重写是同一套语义）。
- 顶层块的 \`id\` / \`hash\` 是系统生成的身份标识，比对时忽略，写入时重新生成，不需要也不要自己指定。
- 节点写法示例：

\`\`\`json
{ "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "第二章" }] }
{ "type": "paragraph", "content": [{ "type": "text", "text": "普通正文" }] }
{ "type": "bulletList", "content": [{ "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "条目" }] }] }] }
\`\`\`

- 读写正文要等客户端把文档同步下来，超过 15 秒回 \`REQUEST_FAIL\`。

## 计划箱

象限取值：\`urgent\`（紧急）、\`important\`（待办）、\`not-important\`（灵感）、\`routine\`（习惯）。

| 动作                        | payload                                          | 成功 data                                                           |
| --------------------------- | ------------------------------------------------ | ------------------------------------------------------------------- |
| \`PLAN_BROWSE\`               | \`{ spaceId }\`                                    | \`{ spaceId, items: { urgent, important, not-important, routine } }\` |
| \`PLAN_BROWSE_DONE\`          | \`{ spaceId, type, limit?, cursor? }\`             | \`{ spaceId, type, items, cursor }\`                                  |
| \`PLAN_ADD\`                  | \`{ spaceId, name, type, properties? }\`           | \`{ spaceId, item }\`                                                 |
| \`PLAN_EDIT\`                 | \`{ spaceId, itemId, name?, type?, properties? }\` | \`{ spaceId, item }\`                                                 |
| \`PLAN_DELETE\`               | \`{ spaceId, itemId }\`                            | \`{ spaceId, itemId, from: 'handing' \\| 'done' }\`                    |
| \`PLAN_SET_DONE\`             | \`{ spaceId, itemId }\`                            | \`{ spaceId, item }\`                                                 |
| \`PLAN_SET_HANDING\`          | \`{ spaceId, itemId }\`                            | \`{ spaceId, item }\`                                                 |
| \`PLAN_SUB_TASK_SET_DONE\`    | \`{ spaceId, itemId, subTaskId }\`                 | \`{ spaceId, itemId, subTaskId, item }\`                              |
| \`PLAN_SUB_TASK_SET_HANDING\` | \`{ spaceId, itemId, subTaskId }\`                 | \`{ spaceId, itemId, subTaskId, item }\`                              |

计划项形状：

\`\`\`json
{
  "id": "…",
  "spaceId": "…",
  "name": "写周报",
  "type": "important",
  "properties": { "files": [], "cycle": { "cycleType": "none", "checkIns": [] }, "subTasks": [] },
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
\`\`\`

- 新增与恢复的计划项加在该象限**最前面**；\`PLAN_EDIT\` 只有换象限时才移动位置（移到新象限最前）。
- \`properties\` 是**整体替换**：只想改其中一个子字段时，先读出旧值合并再提交。
- \`PLAN_BROWSE_DONE\` 按完成时间倒序分页，\`limit\` 1~128（缺省 128），\`cursor\` 原样回传上一页的值，没有更多数据时为 \`null\`。
- 计划项不存在（进行中与已完成都没有）：\`PLAN_ITEM_NOT_FOUND\`。
- 单箱未完成计划项合计有上限，超限拒绝新增与恢复，回 \`PLAN_PENDING_LIMIT_EXCEEDED\`。

### 完成与恢复

\`PLAN_SET_DONE\`：

- 一次性计划项（\`cycleType\` 为 \`none\` 或没有 \`cycle\`）：从进行中移入已完成，出现在 \`PLAN_BROWSE_DONE\` 的结果里，排在最新一条。
- 周期循环项（\`cycleType\` 为 \`day\` / \`week\` / \`month\`，通常在 \`routine\` 象限）：**只完成当前周期**——往 \`checkIns\` 补一条当期打卡，计划项**留在进行中**。当前周期已打过卡时幂等，不会重复追加，也不刷新打卡时刻。
- 想真正结束一个循环项：先用 \`PLAN_EDIT\` 把 \`properties.cycle.cycleType\` 改成 \`none\`（\`properties\` 整体替换，记得连同 \`checkIns\` 一起传），再 \`PLAN_SET_DONE\`。
- 子任务当前周期没全部完成时拒绝完成，回 \`PLAN_SUB_TASK_UNFINISHED\`，\`reject.subTaskIds\` 是还没勾的 id。

\`PLAN_SET_HANDING\`：把已完成记录取回进行中（写回所属象限最前面并删除已完成记录）；已完成记录不存在、而进行中已有同 id 项时按幂等成功返回；两处都没有回 \`PLAN_ITEM_NOT_FOUND\`。

### 子任务

- \`PLAN_SUB_TASK_SET_DONE\` 把**当天**记进该子任务的 \`completedDates\`；\`PLAN_SUB_TASK_SET_HANDING\` 抹掉它**当前周期**的勾选。
  - 一次性计划项：\`completedDates\` 非空即算完成；取消勾选整表清空。
  - 周期循环项：只有当前周期的记录算完成；取消只清当期那条，历史周期保留。
- 计划项当前周期已经打过卡时，取消子任务会**一并撤销整条当期打卡**，避免留下"子任务没做完却已打卡"的状态。
- 当前周期已经勾过、或本来就没勾时，幂等返回。
- 子任务 id 不存在：\`PLAN_SUB_TASK_NOT_FOUND\`。
- 子任务的 \`id\` 由调用方提供（\`PLAN_ADD\` / \`PLAN_EDIT\` 的 \`properties.subTasks[].id\`），端侧不生成。

## 附件

| 动作                 | payload                                                    | 成功 data                  |
| -------------------- | ---------------------------------------------------------- | -------------------------- |
| \`ATTACHMENT_UPLOAD\` | \`{ filePath, usage: 'note' \\| 'plan', noteId?, spaceId? }\` | \`{ asset, attachment? }\` |

把本机文件上传成兔箱资产。\`filePath\` 必须是**本机绝对路径**，文件要存在且可读；一次只传一个文件，多个文件就调多次。

- \`usage: 'note'\`：作为笔记附件，必须传 \`noteId\`。返回的 \`attachment\` 是成品块，直接放进 \`NOTE_EDIT\` 的 \`newBlocks\`，不需要自己拼属性。
- \`usage: 'plan'\`：作为计划项附件，必须传计划箱的 \`spaceId\`；返回的 \`asset\` 与计划项 \`properties.files\` 的元素同构，推进数组后用 \`PLAN_EDIT\` 提交（\`properties\` 整体替换，先读旧值合并）。
- \`asset\` 里的 \`uploadAt\` / \`createdAt\` / \`updatedAt\` 是 ISO 字符串，原样使用，不要自己生成时间。
- 支持的格式与客户端手动上传一致（图片、PDF、Office 文档、压缩包、音视频等），按扩展名识别；不认识的后缀回 \`ATTACHMENT_MIME_TYPE_NOT_ALLOWED\`。
- 单文件大小上限是 536870912 字节（512 MiB）：只有超过它才回 \`ATTACHMENT_FILE_TOO_LARGE\`，\`reject\` 里带 \`size\` 与 \`max\`。此外没有更小的体积门槛。
- 上传过程本身失败（网络中断、服务端拒绝等）回 \`ATTACHMENT_UPLOAD_FAILED\`，\`reject.message\` 是失败原因，与文件大小无关，不要当成超限处理。大文件上传耗时较长，这个动作的超时比其它动作更宽。
- 图片会自动带真实宽高；读不到宽高的图片按普通文件处理（客户端以文件卡片展示）。
- 附件会占用用户的空间容量并计入点数消耗，不要静默批量上传无关文件。

示例：

\`\`\`json
{ "version": ${e}, "type": "ATTACHMENT_UPLOAD", "payload": { "filePath": "C:\\\\Users\\\\me\\\\Pictures\\\\shot.png", "usage": "note", "noteId": "spc:…:…:Note" } }
\`\`\`

## 搜索

\`\`\`json
{ "version": ${e}, "type": "SEARCH", "payload": { "keyword": "周报", "limit": 20 } }
\`\`\`

| 字段            | 说明                                                                            |
| --------------- | ------------------------------------------------------------------------------- |
| \`keyword\`       | 必填；空格分词后 AND，大小写不敏感子串                                          |
| \`spaceIds\`      | 可选；检索范围，不传表示全部已预热箱                                            |
| \`limit\`         | 可选；正整数，缺省 20，上限 100                                                 |
| \`updatedAtFrom\` | 可选；ISO 时间，只看该时刻之后更新的内容                                        |
| \`updatedAtTo\`   | 可选；ISO 时间                                                                  |
| \`remote\`        | 可选；\`true\` 时附带远端语义检索（以文搜图），缺省 \`false\`，避免默认产生检索费用 |

成功 data：

\`\`\`json
{ "hits": [ … ], "took": 12, "remoteDisabled": false }
\`\`\`

命中项：

\`\`\`json
{
  "type": "note",
  "spaceId": "…",
  "documentName": "…",
  "sourceId": "…",
  "title": "周报模板",
  "snippets": ["…周报…"],
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "matchCount": 3,
  "path": ["工作"],
  "quadrant": "",
  "asset": null,
  "owner": null
}
\`\`\`

- \`type\`：\`note\`（标题、摘要或正文命中）、\`plan\`（计划项命中）、\`image\`（附件或远端图片）。
- \`sourceId\`：\`note\` 是完整文档名（可直接 \`NOTE_READ\`）；\`plan\` 是计划项 id；\`image\` 是 \`assetId\`。
- \`path\` 是笔记的目录名链；\`quadrant\` 是计划项象限；\`asset\` / \`owner\` 只在图片命中时非空（\`owner\` 说明图片被哪篇文档引用，本地查不到时为 \`null\`）。
- \`doneAt\` 只在命中**已完成**的计划项时存在（ISO 时间）；进行中的计划项没有这个字段。已完成的计划项可以用 \`PLAN_SET_HANDING\` 取回进行中。
- 本地部分（树、计划箱、笔记正文）不发网络请求；\`remote: true\` 的远端检索失败或未开通都不影响本地命中，未开通时 \`remoteDisabled\` 为 \`true\`。
- \`keyword\` 最多取前 8 个词，多出来的词会被忽略而不是报错。

## 使用历史

\`\`\`json
{ "version": ${e}, "type": "ACTIVITY_BROWSE", "payload": { "timezone": "UTC+8", "recentHours": 72 } }
\`\`\`

| 字段          | 说明                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| \`recentHours\` | 可选；最近 N 小时（1~720），从 N 小时前到现在                                                                                                       |
| \`dailyStart\`  | 可选；每日切分时刻 \`HH:mm\`（如 \`04:00\`）：查**最近一个该时刻到现在**这一段。今天 23:00 查的是今天 04:00 到现在；今天 03:00 查的是昨天 04:00 到现在 |
| \`day\`        | 可选；单天 \`YYYY-MM-DD\` 查这一整天                                                                                               |
| \`from\` / \`to\` | 可选；精确区间，ISO 时间字符串且必须带时区偏移（如 \`2026-10-19T04:00:00+08:00\`）；裸日期不接受。\`to\` 缺省为当前时刻 |
| \`cursor\`     | 可选；翻页游标，把上一页返回的 \`cursor\` 原样传回来取下一页；不传表示第一页                                                                          |
| \`kinds\`      | 可选；只返回这些类型                                                                                                                              |

参数优先级：\`from\` / \`to\` > \`day\` > \`dailyStart\` > \`recentHours\` > 都不传（最近 7 天）。只能查**最近 6 个月**的数据，更早的区间不会报错、只会返回空。

**分页（没有不分页的查询方式）**：结果按时间倒序，**一页固定 50 条**。返回的 \`cursor\` 不为 \`null\` 就表示还有下一页，把它原样传回 \`cursor\` 继续取，直到 \`cursor\` 为 \`null\`。需要看完某个时间段时反复翻页即可，不要试图一次拿全量。
成功 data：

\`\`\`json
{
  "days": [
    {
      "day": "2026-10-19",
      "items": [
        { "kind": "note-edit", "spaceId": "…", "targetId": "…:…:Note", "title": "周报", "quadrant": "", "activeMinutes": 32, "count": 2, "firstAt": "…", "lastAt": "…" },
        { "kind": "plan-done", "spaceId": "…", "targetId": "…", "title": "提交报销", "quadrant": "urgent", "activeMinutes": 0, "count": 1, "firstAt": "…", "lastAt": "…" }
      ]
    }
  ],
  "cursor": "1792510584912#0VYbXjrL3OLA7jWltxv8Wdu1"
}
\`\`\`

- \`kind\`：\`note-edit\`（改了笔记正文）、\`note-tree-edit\`（整理了目录树）、\`plan-edit\`（改了计划箱）、\`plan-done\`（完成了计划项）、\`plan-check-in\`（给周期习惯打了卡）。
- \`activeMinutes\` 是当天**累计**投入的分钟数（同一天的多次编辑已合并），点事件（完成 / 打卡）为 0。
- \`count\` 是当天发生了几次操作（合并的编辑会话数）；\`firstAt\` / \`lastAt\` 是当天首次与最后一次操作的时刻。
- \`targetId\`：文档类记录是完整文档名（可直接 \`NOTE_READ\`），计划类记录是计划项 id（可配合 \`PLAN_BROWSE\` / \`PLAN_BROWSE_DONE\` 查详情）。
- \`title\` 可能为空串：笔记标题来自客户端本机目录树，未打开过的箱补不到标题，此时用文档名也能继续读。
- \`cursor\` 为 \`null\` 表示没有下一页。
- 记录由客户端与服务端在后台自动收集，用户不需要手动上报；多端使用同一份数据。

## 发消息

\`MESSAGE_SEND\` 给用户本人发消息，出现在「我的手机」里，不需要任何密钥。
一次请求最多 50 条消息（请求体总计不超过 10KB），一次调用合并为一个批次。

每条消息用 \`type\` 区分形态，目前支持两种：

- \`text\`：普通文本消息，也可附带点击跳转目标（与卡片同一套规则）
- \`card\`：带等级色点的卡片（通知），可附带点击跳转目标（站内位置或外链）

\`\`\`json
{ "version": ${e}, "type": "MESSAGE_SEND", "payload": { "messages": [ { "type": "text", "text": "备份完成", "toType": "note-space", "to": "<spaceId>" }, { "type": "card", "title": "备份完成", "body": "3 个空间已同步", "level": "success", "toType": "plan-item", "to": "<spaceId>:<itemId>" } ], "dedupeKey": "backup:2026-11-01" } }
\`\`\`

| 字段 | 说明 |
| --- | --- |
| \`messages\` | 必填；1~50 条，一次调用合并为一个批次 |
| \`messages[].type\` | 必填；\`text\` 或 \`card\` |
| \`messages[].text\` | \`type=text\` 时必填，非空文本 |
| \`messages[].title\` | \`type=card\` 时必填；1~191 个字符 |
| \`messages[].body\` | 可选；最多 6144 字节（UTF-8） |
| \`messages[].toType\` | \`type=card\` 时必填、\`type=text\` 时可选；\`url\` / \`plan\` / \`plan-item\` / \`note-space\` / \`note\` |
| \`messages[].to\` | 与 \`toType\` 同时出现；1~512 个字符：\`url\` 为完整 URL，\`plan\` / \`note-space\` 为 spaceId，\`plan-item\` 为 \`<spaceId>:<itemId>\`，\`note\` 为 \`<spaceId>:<noteId>:Note\` |
| \`messages[].level\` | 可选；\`info\` / \`success\` / \`warning\` / \`error\`，缺省 \`info\` |
| \`dedupeKey\` | 可选；1~191 个字符，相同键幂等 |

成功 data：

\`\`\`json
{ "batchId": "…", "messages": [ { "id": "…", "seq": 12 } ], "duplicated": false }
\`\`\`

- 只能发给当前登录用户本人；固定写入「我的手机」，没有收件人 / 渠道 / 角色参数。
- 一次调用 = 一个批次，未读按批次计数。
- \`duplicated: true\` 表示同一个 \`dedupeKey\` 之前已经发过，本次没有新增消息。
- 不要用它刷屏；结果投递类消息建议合并成一次调用。
## 扩展

扩展是本机目录里的一个静态网页应用，并且赋予操作兔箱能力，你可以通过开发扩展的方式，让用户在兔箱里看到可视化的界面。

目录约定（每个扩展一个目录）：

\`\`\`
%APPDATA%\\rabbix\\AppData\\extensions\\<id>\\
  extension.json   扩展描述
  index.html       入口页面（缺省加载）
  其它静态文件      脚本、样式、图片
\`\`\`

\`EXTENSION_CREATE\` 的默认模板会在扩展目录里写出：\`index.html\`、\`extension.json\`、\`aurora.css\`（和兔箱的 Aurora 风格类似的简易样式库）、\`tailwind.js\`（Tailwind v4 browser 运行时）、\`pattern.svg\`（背景图片）、\`hello.svg\`（示例插图）、\`background.js\`（后台入口示例）。两个 SDK 由内置地址提供：\`/extensions/__runtime__/rabbix-sdk.js\`（前台页面用）与 \`/extensions/__runtime__/rabbix-background-sdk.js\`（后台 Worker 用），与扩展页面同源同端口，不会写进扩展目录。

\`extension.json\` 字段：

| 字段          | 必填 | 说明                                                                   |
| ------------- | ---- | ---------------------------------------------------------------------- |
| \`id\`          | 否   | 缺省用目录名；必须匹配 \`^[a-z0-9-]{1,64}$\`，与目录名不一致时以目录名为准 |
| \`name\`        | 是   | 显示名，1–64 字符；缺失或 JSON 非法时该目录被跳过                       |
| \`icon\`        | 否   | remixicon 类名（如 \`ri-sparkling-2-line\`），或扩展目录内 svg/png/webp 的相对路径 |
| \`description\` | 否   | 介绍，最多 500 字符，管理页显示                                         |
| \`disabled\`    | 否   | 缺省为 \`true\`（缺省或非法时一律禁用）；为 false 时才进「更多功能」与边栏 |
| \`entry\`       | 否   | 首页位置，默认 \`/\`；必须以 \`/\` 开头、不能含 \`..\`；产物在子目录时写 \`/dist\` |
| \`createdBy\`   | 否   | 固定 \`ai\`，列表里据此显示胶囊                                         |
| \`version\`     | 否   | 扩展自身版本，只用于展示                                               |
| \`background\`  | 否   | 后台入口脚本相对路径（经典脚本，必须以 \`.js\` 结尾）；由 \`EXTENSION_CREATE\` 的 \`background\` 参数写入 |
| \`backgroundEnabled\` | 否 | 是否允许后台运行，默认 \`false\`；只能由用户在管理页显式开启，AI 无法代开 |

新建的扩展默认启用（\`EXTENSION_CREATE\` 在 \`extension.json\` 里显式写 \`disabled: false\`），创建后直接出现在「更多功能」与边栏。需要临时隐藏时，AI 可以调用 \`EXTENSION_SET_DISABLED\`（\`{ "id": "…", "disabled": true }\`），用户也可以在「AI Harness → 扩展」里切换开关；重新启用传 \`false\`。

| 动作                | payload                                                 | 成功 data            |
| ------------------- | ------------------------------------------------------- | -------------------- |
| \`EXTENSION_BROWSE\`  | \`{}\`                                                    | \`{ extensions }\`    |
| \`EXTENSION_REFRESH\` | \`{}\`，强制重扫目录                                      | \`{ extensions }\`    |
| \`EXTENSION_CREATE\`  | \`{ id?, name, icon?, description?, background?, files? }\` | \`{ extension, path }\` |
| \`EXTENSION_SET_DISABLED\` | \`{ id, disabled }\` | \`{ extension }\` |
| \`EXTENSION_BACKGROUND_ENQUEUE\` | \`{ extensionId, name?, params? }\` | \`{ workId }\` |
| \`EXTENSION_BACKGROUND_SCHEDULE\` | \`{ extensionId, name?, isRepeat, repeatUnit?, repeatMinute?, repeatHour?, repeatDayOfMonth?, repeatDayOfWeek?, repeatMonth?, stopRepeatAt?, startedAt?, params? }\` | \`{ scheduleId }\` |

产物放在子目录时（例如 Vite 默认把构建结果输出到 \`dist\`），在 \`extension.json\` 里写 \`"entry": "/dist"\`。静态服务会把根路径与页面里未命中的资源都解析到该目录，不需要修改构建工具的 base。

扩展项形状：

\`\`\`json
{
  "id": "hello-world",
  "name": "Hello World",
  "icon": "ri-sparkling-2-line",
  "iconImageUrl": null,
  "description": "由 AI 创建的示例扩展",
  "disabled": false,
  "background": null,
  "backgroundEnabled": false,
  "path": "C:\\\\Users\\\\…\\\\extensions\\\\hello-world",
  "stamp": 1760000000000,
  "createdAt": "2026-01-01T00:00:00.000Z"
}
\`\`\`

- \`files\` 是可选扩展点：相对路径 → 文本内容，用来直接写页面；不传则只生成默认模板（含 Tailwind 运行时、Aurora 主题、圆点背景与插图）。
- \`id\` 缺省由 \`name\` 转 slug 并去重；非法回 \`EXTENSION_ID_INVALID\`，重复回 \`EXTENSION_EXIST\`，目录写入失败回 \`EXTENSION_INVALID\`。
- 没有删除与编辑接口；改名、改图标需要用户自己改 \`extension.json\`。

\`\`\`json
{ "version": ${e}, "type": "EXTENSION_CREATE", "payload": { "name": "喝水提醒", "icon": "ri-cup-line", "description": "每天提醒喝水" } }
\`\`\`

## 扩展开发

扩展页面是纯静态网页（HTML + CSS + JS），没有构建步骤（如果用户明确需要，你可以引入构建工具，如 vite 等），不联网也能用。默认模板已经把尺寸、主题与常用样式准备好，直接改 \`index.html\` 即可。

### 后台运行

扩展可以在清单里声明 \`background\`（扩展目录内的经典 \`.js\` 脚本，不能使用 \`import\`）。用户在「AI Harness → 扩展」里开启「后台运行」后，前台页面可以调用 \`rabbix.background.enqueue({ params })\` 立即排队一次后台任务，或 \`rabbix.background.schedule({ isRepeat: true, repeatUnit: 'hour', repeatHour: 1, params })\` 登记定时（每个扩展最多 10 条）。任务状态与日志进入「后台任务」列表。CLI 也可以直接调用这两个动作（payload 带 \`extensionId\`）；后台运行时自身不能再调用它们。后台任务单次最多运行 5 分钟，超时会被中止；单次能力调用最长 30 秒；两个后台动作的 payload 字段见上文动作表。

\`\`\`js
// background.js
rabbix.background.handle(async (job) => {
  const result = await rabbix.aiHarness.execute({ type: 'EXTENSION_BROWSE', payload: {} });
  if (result.success !== true) throw new Error(result.code || 'failed');
  return { received: job.payload };
});
\`\`\`

后台 Worker 没有 DOM，只能用 \`rabbix.aiHarness.execute\` 调与前台相同白名单的动作；\`job.payload\` 是入队时的 \`params\`。

修改扩展目录里的文件后，必须调用 \`EXTENSION_REFRESH\`：它会强制重扫清单、重建已打开的扩展 iframe，并无条件回收扩展的后台运行时，下一次后台任务在新代码里运行（只重新打开扩展时，页面缓存未淘汰前可能复用旧实例，后台运行时也会沿用旧代码直到下一次刷新或任务前的版本校验）。宿主按扩展清单的 stamp 缓存静态资源，改了文件但不刷新时页面仍会读到旧文件。

### 尺寸与布局

- 模板的 \`aurora.css\` 设置了 \`html { font-size: 1px }\`：桌面端 1rem = 1px，移动端（宽 ≤ 768px）\`375rem = 100vw\`。**所有尺寸都用 rem**，不要用 px / em。

\`\`\`html
<body class="h-full overflow-hidden bg-color-background bg-[url('./pattern.svg')] bg-repeat text-color-text">
  <main class="mx-auto flex h-full w-full max-w-[375rem] flex-col gap-8 overflow-y-auto px-6 pt-[88rem] pb-[88rem]">
    …
  </main>
</body>
\`\`\`

- 为了确保风格与兔箱风格一致，背景图可以由 \`pattern.svg\` 平铺，保持它铺满整页。

### Tailwind

- 模板自带 \`tailwind.js\`（Tailwind v4 browser 运行时）与 \`aurora.css\`，离线可用，不要改成 CDN。
- 主题写在 \`index.html\` 的 \`<style type="text/tailwindcss">@theme { … }</style>\` 里，已包含间距（\`--spacing-1: 4rem\`）、圆角、阴影、字体、动画与颜色映射。
- 颜色只用主题色，不要用 \`bg-blue-500\` 这类内置色值：背景 \`bg-color-{name}\`、文本 \`text-color-{name}\`、边框 \`border-color-{name}\`。
- 可用名称：\`primary\`、\`success\`、\`warning\`、\`danger\`、\`error\`、\`dark\`、\`dark-2\`、\`grey\`、\`background\`、\`background-grey\`、\`text\`、\`text-inverse\`、\`text-grey\`、\`border\`、\`shadow\`。
- 具体尺寸用方括号：\`w-[32rem]\`、\`rounded-[12rem]\`、\`top-[16rem]\`；只有 margin / padding / gap 用间距刻度（1 = 4rem）。
- 不要依赖 \`font-bold\`：国产 Android 系统没有中文粗体，用字号与颜色透明度区分层级。

### 常用样式片段

按钮直接用 \`aurora.css\` 提供的 \`.aurora-button\`（对应 AuroraButton 的三种变体）。文字必须包在 \`.aurora-button--content\` 里：按钮背景由 \`::before\` 绘制，不包一层会被色块盖住，表现为按钮看不见文字。主色按钮加 \`is-shadow\` 会带同色投影（对齐 AuroraButton 的 shadow 属性）：

\`\`\`html
<button type="button" class="aurora-button is-shadow"><span class="aurora-button--content">主要按钮</span></button>
<button type="button" class="aurora-button is-secondary"><span class="aurora-button--content">次要按钮</span></button>
<button type="button" class="aurora-button is-transparent"><span class="aurora-button--content">透明按钮</span></button>
\`\`\`

也可以用 Tailwind 自己拼：\`<button class="h-[44rem] px-6 rounded-[14rem] bg-color-primary text-color-text-inverse text-base active:scale-[0.98] transition-transform duration-360">主要按钮</button>\`。

输入框：

\`\`\`html
<input class="h-[44rem] w-full px-4 rounded-[12rem] bg-color-background-grey text-color-text text-base placeholder:text-color-text-grey outline-none" placeholder="请输入" />
\`\`\`

卡片与胶囊：

\`\`\`html
<section class="rounded-lg border border-color-border bg-color-background p-6 shadow-sm">…</section>
<span class="inline-flex items-center h-[24rem] px-2 rounded-full bg-color-primary/10 text-color-primary text-xs">由AI创建</span>
\`\`\`

列表项与分隔线：

\`\`\`html
<div class="flex items-center gap-3 h-[56rem] px-4 rounded-md bg-color-background active:bg-color-background-grey transition-colors duration-360">
  <i class="ri-cup-line text-xl text-color-primary"></i>
  <span class="flex-1 text-base text-color-text">喝水</span>
  <i class="ri-arrow-right-s-line text-lg text-color-text-grey"></i>
</div>
<div class="h-px bg-color-border"></div>
\`\`\`

- 图标优先用内联 SVG：remixicon 的字体在离线扩展里不一定可用；要用类名的话必须自己带上字体资源。
- 插图用内联 SVG（模板自带 \`hello.svg\` 作为基准），不要依赖外部图片地址。

### 调用兔箱能力（SDK）

模板的 \`index.html\` 已经引入 SDK（内置地址，同源同端口）：

\`\`\`html
<script src="/extensions/__runtime__/rabbix-sdk.js"><\/script>
\`\`\`

暴露的都是全局对象 \`rabbix\`，调用方式与 CLI 协议一致：

\`\`\`html
<script>
  const res = await rabbix.aiHarness.execute({ version: ${e}, type: 'NOTE_BROWSE', payload: { spaceId } });
  if (!res.success) {
    // res.code 是错误码，res.reject 是错误详情
  } else {
    // res.data 是该动作的成功返回
  }
<\/script>
\`\`\`

- 可用动作：与 AI Harness 的能力基本对齐；扩展相关动作只开放只读的 \`EXTENSION_BROWSE\`，创建、刷新、启停不可用。
- 不提供的能力：用户身份与 \`user/*\` 端点、支付、上传、协同同步通道。
- 扩展侧错误码：\`INACTIVE\`（所在选项卡不在前台）、\`TIMEOUT\`（30 秒无响应）、\`ACTION_NOT_ALLOWED\`、\`PROTOCOL_MISMATCH\`。

### 行为约束

- 禁止跳转：不能 \`window.open\`、不能做顶层导航、不能跨文档跳转；hash 与 \`history.pushState\` 不受影响，页面内切换视图自己做。
- 没有全屏、没有模态弹窗、没有新窗口。
- 下载统一落到「下载/兔箱扩展/」目录。
- 扩展之间互相独立，不提供跨扩展通信。
- 扩展的目标，更多地是提供给用户一个自定义界面。例如仪表盘、自定义逻辑的表单提交等。定时任务、定时提醒、日历提醒、提醒推送等，更多要依赖你自身的能力，通常，你应该有创建自动化任务的相关能力。
- 除非用户要求，否则，能够直接与用户对话就实现的逻辑，没有必要开发为扩展。

## 常见工作流

### 新建目录与文档

1. \`DIRECTORY_ADD\` 建目录（缺省落在箱根），响应的 \`directory.path\` 直接作为下一步的 \`parentPath\`。
2. \`NOTE_ADD\` 在 \`parentPath\` 下建笔记。
3. \`NOTE_EDIT\` 写正文：空文档用 \`oldBlocks: []\` + 非空 \`newBlocks\` 初始化。

### 改写笔记正文

1. \`NOTE_BROWSE\` 拿到目录 \`path\` 与笔记 \`id\`（没有箱或笔记就先 \`SPACE_BROWSE\` / \`SPACE_ADD\` / \`NOTE_ADD\`）。
2. \`NOTE_READ\` 读全文，从 \`doc.content\` 里**原样截取**要改的那一段作为 \`oldBlocks\`。
3. 构造 \`newBlocks\`（只写改动后的结果），提交 \`NOTE_EDIT\`。
4. 需要确认就用响应里的 \`doc\`，或再 \`NOTE_READ\` 一次。

### 管理计划项

1. \`PLAN_BROWSE\` 看四个象限里进行中的计划项，记下 \`itemId\`。
2. \`PLAN_ADD\` / \`PLAN_EDIT\` / \`PLAN_DELETE\` 增删改；换象限时位置会自动移到最前。
3. 做完一个用 \`PLAN_SET_DONE\`：一次性项进已完成，循环项只打当期卡。
4. 想重新开始用 \`PLAN_SET_HANDING\`；带子任务时先用 \`PLAN_SUB_TASK_SET_DONE\` 逐个勾选，再 \`PLAN_SET_DONE\`。

### 给笔记加附件

1. \`ATTACHMENT_UPLOAD\` 传 \`usage: 'note'\`、\`noteId\` 与 \`filePath\`，拿到成品 \`attachment\` 块。
2. \`NOTE_READ\` 读正文，确定插入位置，把相邻的块原样取作 \`oldBlocks\`。
3. \`NOTE_EDIT\` 提交，把 \`attachment\` 块放进 \`newBlocks\` 的对应位置。

### 给计划项加附件

1. \`ATTACHMENT_UPLOAD\` 传 \`usage: 'plan'\` 与计划箱 \`spaceId\`，拿到 \`asset\`。
2. \`PLAN_EDIT\` 提交：先读出该项现有 \`properties\`，把 \`asset\` 推进 \`files\` 数组，再整体提交。

### 找内容

\`SEARCH\` 用关键词找标题、计划项与正文，命中里直接给 \`sourceId\`（笔记就是文档名），拿到后用 \`NOTE_READ\` 读全文。已完成的计划项也会出现在搜索结果里（带 \`doneAt\`）。

### 回看最近做了什么

1. 不确定用户想问什么时，先用 \`ACTIVITY_BROWSE\` 传 \`timezone\` + \`recentHours: 72\` 看近三天的历史。
2. 问「今天 / 昨天做了什么」用 \`day\`；问「从昨天早上 4 点到现在」这类「最近一个时刻之后」的问题用 \`dailyStart: "04:00"\`；精确到秒的区间用 \`from\` / \`to\`。
3. 只关心完成情况就传 \`kinds: ["plan-done", "plan-check-in"]\`，只看写作就传 \`kinds: ["note-edit"]\`。
4. 一页只有 50 条，\`cursor\` 不为 \`null\` 就继续翻页，直到拿到全部需要的数据。
5. 记录里的 \`activeMinutes\` 比「起止时间」更接近实际投入；需要细节时拿 \`targetId\` 去 \`NOTE_READ\` 或 \`PLAN_BROWSE_DONE\` 查。

## 注意事项

- **不要凭记忆改正文**：每次都先 \`NOTE_READ\`，用最新内容做 \`oldBlocks\`；收到 \`OLD_BLOCKS_NOT_MATCHED\` 就是"手里的版本过期了"。
- 结构变更前先 \`NOTE_BROWSE\`：\`parentPath\`、\`targetPath\` 必须来自最近一次浏览结果。
- 计划项 \`properties\` 整体替换，改一个子字段也要先把旧值读出来合并。
- 附件要先上传再引用：\`ATTACHMENT_UPLOAD\` 成功后立刻用 \`NOTE_EDIT\` / \`PLAN_EDIT\` 落到位，只上传不引用会白占用户的空间容量。
- 搜索的正文命中依赖本机已有的快照：客户端没开启搜索索引、或该箱还没预热时，只能搜到标题、计划项与已完成的计划项（与 app 自带搜索的口径一致）。

## 更新

当收到 \`SKILL_OUTDATED\` 错误码时，说明 SKILL 已过时，需要运行命令更新文档。

\`\`\`powershell
& "$env:LOCALAPPDATA\\rabbix\\rabbix-launcher.exe" --ai-harness-update "<本文档的完整路径>"
\`\`\`

把 \`<本文档的完整路径>\` 换成你正在读取的这个 SKILL.md 的完整路径，必须以 \`\\rabbix\\SKILL.md\` 结尾。

1. 运行上面的 \`--ai-harness-update\` 更新本文档。
2. 重新读取更新后的 \`SKILL.md\`，按新版本的说明重试刚才失败的请求（通常是版本和结构体发生了变化）。

直接发送 \`SKILL_READ\` 也能拿到当前文档内容：它不受版本与登录态限制，适合先读最新说明再决定是否更新文件。

收到 \`TYPE_NOT_FOUND\` 也说明客户端比你手上的文档新（客户端升级后新增了动作），同样先更新文档再重试。
`;export{e as n,t};