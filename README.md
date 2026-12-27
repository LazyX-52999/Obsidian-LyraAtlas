# Lyra Atlas

Find a note on a 3D map, open it in Obsidian’s native editor, and keep its linked files, your calendar and a year of activity in view.

**Obsidian desktop 1.8.7+** · **Simplified Chinese interface** · [中文指南](#中文指南) · [Changelog](./CHANGELOG.md) · [Development history](./DEVELOPMENT.md)

![Lyra’s graph with a note search field, linked clusters and a daily summary](./images/graph.png)

## Quick start

1. Download `main.js` and `manifest.json` from the **same** [GitHub release](https://github.com/LazyX-52999/lyra/releases/latest).
2. Put both files directly in `<vault>/.obsidian/plugins/lazyx-nexus/`. Use your vault’s configuration folder if you renamed `.obsidian`. Keep the folder name `lazyx-nexus`, the plugin ID inherited from NEXUS. Styles are included in `main.js`.
3. Restart Obsidian and enable **Lyra Atlas** under **Settings → Community plugins**. If upgrading, replace just the two files and keep your existing `data.json`.
4. In the graph, press `/` and search for a filename. Click a result to follow the camera to the note and preview it. Double-click a node or press `Enter` on a selected note to open a new tab.

| Control | What it does |
| --- | --- |
| 图谱 · Graph | Drag empty space to rotate, scroll to zoom, or drag a node to see which neighbors follow. |
| 工作台 · Workspace | Write in the original editor. Use the left rail for files and search, or **…** to switch to a hidden tab group. |
| 专注 · Focus | Hide the rail and side panels while writing. |
| 日历 · Calendar | **Clicking an empty date creates a daily note immediately.** Check the daily folder and template before clicking. |
| Tracker | Scroll through the year. The arrow buttons change years. Clicking a cell only opens an existing note. |

The graph and workspace can be used without any other community plugin. Under **Settings → Lyra Atlas**, switch off **工作台美化** to keep the graph with your usual workspace, or **启动时显示知识图谱** to skip the graph at startup.

### Daily notes and privacy

- Lyra checks **Periodic Notes** with daily notes enabled, then the core **Daily notes** plugin. With no configured folder it uses `Calendar/Journal/Daily/` if present, otherwise the vault root. An explicitly empty folder also means the vault root. New files use `YYYY-MM-DD.md`. The destination folder must already exist.
- Lyra reads filenames, paths, link metadata, previews, daily notes and the selected template locally. It sends no telemetry or vault data over the network. It saves preferences when you change them. Creating a missing daily note from the calendar is the only action that writes note content. Lyra leaves existing notes intact.
- A template containing `<%` needs **Templater** with its new-file trigger enabled. Only use trusted templates. Templater runs its own code, and other plugins such as Copilot or sync tools follow their own data policies.
- Tracker understands four predefined activities. Graph groups use a preset folder mapping. “Today” follows `Asia/Shanghai`. The [Chinese guide](#中文指南) below includes an example note and the exact field names.

## 中文指南

从 2.1.1 起，插件列表中的名称为 **Lyra Atlas**，工作台内仍显示 Lyra。请核对作者 LazyX 和插件 ID `lazyx-nexus`。

从[同一版本的发布页](https://github.com/LazyX-52999/lyra/releases/latest)下载 `main.js` 和 `manifest.json`，放入仓库的 `.obsidian/plugins/lazyx-nexus/`。插件沿用 NEXUS 的 ID，目录名保留 `lazyx-nexus`。重启 Obsidian，在“设置 → 第三方插件”启用 Lyra Atlas。升级时保留已有的 `data.json`，只替换这两个文件。

Lyra 在本机读取文件名、路径、链接索引、笔记预览、日记与模板，不上传仓库数据或使用统计。更改外观设置时会保存偏好。只有主动点击月历中的空白日期才会创建日记，Lyra 不改写已有笔记。其他插件的联网、同步及脚本行为由各自的设置决定。

### 先找一篇笔记

按 `/` 输入文件名、路径、领域或日期。单击结果，镜头会逐步移向目标并显示摘要。双击节点，或在选中笔记后按 `Enter`，即可在新标签页打开。按 `Esc` 可以逐层返回。要搜索笔记正文，请使用工作台左侧的原生搜索。

全局图谱按顶层文件夹分组。当前识别 `Java`、`ComputerBasics`、`AI`、`copilot`、`University`、`Calendar` 和 `Workout`，其中 `copilot` 归入 AI。其他位置的文件归入“个人项目”。分组暂不可自定义，文件仍可通过搜索找到。背景细网用于表现空间层次，关联数只统计 Obsidian 已解析的文件关系。

### 在工作台继续写作

![Lyra 工作台中的原生编辑器、局部图谱和活动面板](./images/workspace.png)

- **切换标签组**　简洁工作台一次展示一个编辑标签组。点击左侧底部的 **…** 可找回其他组中的标签、原生功能区操作及 Obsidian 设置。关闭“工作台美化”即可恢复原来的分栏显示。
- **查看相邻笔记**　局部图谱展示当前文件和最多 36 个直接关联的文件。悬停可查看文件名，底部显示仓库内路径，便于区分同名文件。双击节点或点击底部信息栏打开文件。
- **专心输入**　点击“专注”收起辅助面板。可在“设置 → Lyra Atlas”调整字号、强调色、面板透明度、背景亮度及动效，也可以开启“输入时减弱星网”。
- **可选入口**　内置月历和热力图可独立使用。跳转到 Calendar 或 Copilot 需要对应插件已启用并有可用窗格。存在 `Calendar/Tracker.md` 时，Tracker 标题栏会提供打开原笔记的入口。

### 配置日历

日历优先使用已启用日记的 Periodic Notes 设置，其次读取 Obsidian 核心插件“日记”的设置。没有指定目录时，优先使用已有的 `Calendar/Journal/Daily/`，否则使用仓库根目录。明确将文件夹设为空时，也使用仓库根目录。修改目录后重新加载 Lyra，可让日期标记和活动索引同步更新。

**点击前请确认目录和模板。** 有标记的日期直接打开日记。点击空白日期会立即创建并打开一篇日记。Lyra 先查找目标目录中的同名笔记，再查找子目录。新笔记直接写入目标目录。该目录须已存在，文件名格式仅支持 `YYYY-MM-DD`，例如 `2026-03-08.md`。

没选模板时，新日记为空。指定模板后，请使用仓库内的 Markdown 文件。Lyra 支持以下占位符。

| 占位符 | 写入内容 |
| --- | --- |
| `{{title}}`、`{{date}}` | 在日历中选中的日期 |
| `{{yesterday}}`、`{{tomorrow}}` | 相对所选日期的前一天、后一天 |
| `{{date:YYYY年M月D日}}` | 按指定格式显示所选日期 |
| `{{time}}`、`{{time:HH:mm:ss}}` | 创建时的本地时间 |

模板含有 `<%` 时，需开启 Templater 的新建文件触发选项。Lyra 不执行这些脚本，Templater 可能在创建后处理新文件。请先检查模板来源。找不到配置的目录或模板时，Lyra 会提示原因并停止创建。

### 用日记记录活动

工作台的 Tracker 按自然年展示。拖动底部滚动条查看其他月份，用年份两侧的箭头切换年份，点击年份回到今年。键盘聚焦热力图后，左右方向键跨周，上下方向键跨日，`Home` 和 `End` 跳到年初和年末。点击格子只会打开已有日记。图谱首页的活动详情保留近 12 周概览。

![工作台 Tracker 的年份切换、热力图与日期提示](./images/tracker.png)

下面是一篇示例日记。可把这段内容放入按日期命名的 Markdown 文件中。

```markdown
---
java: true
javatime: "01:15"
algorithm: true
algorithmtime: "00:25"
words: true
workout: false
---

- [x] 复习集合框架
- [ ] 完成一道练习题
```

该示例记录了 Java、算法和英语三项打卡。若它是今天的日记，首页会显示学习时长 **1 小时 40 分钟**，以及 **1 / 2** 项任务已完成。

| 活动 | 打卡字段 | 可选字段 |
| --- | --- | --- |
| Java | `java` | `javatime` |
| 算法 | `algorithm` | `algorithmtime` |
| 英语 | `words` | — |
| 健身 | `workout` | `weight`，用于首页体重趋势，单位为千克 |

字段名不区分大小写。也可在正文中写 `[java:: 1] [javaTime:: 01:15]`，无需安装 Dataview。建议用 `true` 或 `false` 表示打卡，用引号包裹 YAML 时间值。只有已打卡的 Java 和算法时长计入学习总时长。未填写时长的打卡仍会计入天数。日历与首页的“今天”按上海时区判断。

## Build and test

Use a current Node.js LTS release from the repository root. The build uses Node.js built-ins and relies on the Obsidian desktop runtime for its API and Moment.js. No package installation is required.

```sh
node build.cjs
node --test
```

The build writes `main.js` and `manifest.json`. Test changes in a separate vault before using them with your notes. All screenshots above use synthetic data.

Lyra was developed with AI coding assistance. See the [development history](./DEVELOPMENT.md) for how the early versions were reconstructed.

[MIT License](./LICENSE) · Copyright © LazyX
