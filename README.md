# Lyra Atlas

Find a note on a 3D map, open it in Obsidian’s native editor, and keep its linked files, your calendar and a year of activity in view.

**Obsidian desktop 1.8.7+** · **Simplified Chinese interface** · [中文指南](#中文指南) · [Changelog](./CHANGELOG.md) · [Development history](./DEVELOPMENT.md)

![Lyra’s graph with a note search field, linked clusters and a daily summary](./images/graph.png)

*Screenshots use sample notes. The silver toolbar combines Lyra, Obsidian and community commands. Scroll for more tools on short windows.*

## Quick start

Search for **Lyra Atlas** by **LazyX** under **Settings → Community plugins → Browse**. Install and enable it. If you prefer a manual installation, download `main.js` and `manifest.json` from the [same release](https://github.com/LazyX-52999/Obsidian-LyraAtlas/releases/latest). Put both in `<vault>/.obsidian/plugins/lazyx-nexus/`, then restart Obsidian and enable the plugin. If you renamed your vault’s configuration folder, use that path in place of `.obsidian`. Keep `data.json` when upgrading.

1. Click a folder node to explore the notes inside it, including nested folders. Drag a node to pull its neighbors, drag the background to rotate, or scroll to zoom.
2. Press `/` to find a file or folder. Click a result to preview it, or double-click a note node to open it. The graph, directory and calendar return to an existing tab for that exact file path, even in another group. Only a file without an open tab gets a new one. Press `Esc` to step back.
3. Choose **工作台** to write in Obsidian’s editor. Use the native ribbon to open files, search or reorder tools. **…** lists other tab groups. **专注** hides side panels. Click the Lyra logo to return to the graph.

Drag a left ribbon button to change its position. Lyra remembers the order in its own `data.json` when the drag changes a button’s position. The first launch uses the default order. Hidden buttons stay hidden, and a plugin that loads later can reclaim its position. Use the native right-click menu to choose which buttons appear.

The graph and workspace work without additional community plugins. In **Settings → Lyra Atlas**, turn off **工作台美化** for your usual workspace or **启动时显示知识图谱** to skip the graph on startup.

A static graphite background keeps the focus on the notes. The local graph wakes on hover or drag. To keep it moving, enable **局部图谱持续运动**. Motion pauses during typing, IME composition and scrolling. Use the panel button beside **专注** or run **切换工作台信息栏** to show or hide the local graph, Tracker and calendar. On narrow windows the panel starts folded.

### Home node and live directory

Click **HOME** in the center of the graph to preview folders. Create `HOME.md` at the vault root to bind your own menu. Double-click the node or select it and press Enter to open that note. Lyra still recognizes `主页.md` from version 2.5.0 if `HOME.md` is absent. With neither file, the menu is read-only. Lyra never creates or renames these files automatically.

Add your own links and the following empty code block to the note. In Reading view or Live Preview you can browse folders, search by note name or path, and return to recent notes. The list excludes the note containing the block. Folder guides are visual aids. Only actual links count toward the graph’s link total.

```lyra-home
```

### Calendar

Use the calendar button on the graph, expand the calendar in the workspace or run **打开日历** from the command palette. No additional calendar plugin is required. Use arrow keys for days and weeks, Page Up and Page Down for months and Enter to open a date. Hover or focus to preview a note. Filled dots estimate length and a hollow dot marks pending tasks.

### Daily notes and privacy

The global graph includes attachments, so Lyra requests the list of vault files when it first needs the full index. Journals at the vault root also use that index. A calendar with its own folder only indexes that folder. Lyra keeps these indexes in memory, updates them on file changes and can rebuild them after a folder move or deletion.

Lyra reads filenames, paths, links, previews, daily notes and the selected template locally. It sends no telemetry or vault data over the network. Changing settings saves plugin preferences. The following actions can write note content.

- **Clicking an empty date creates a daily note immediately by default.** Turn on **新建日记前确认** to ask first. Lyra checks Periodic Notes with daily notes enabled, then the core Daily notes plugin. With no configured folder it uses an existing `Calendar/Journal/Daily/` folder or the vault root. An explicitly empty folder selects the root. The folder must exist. New notes use `YYYY-MM-DD.md`. A template containing `<%` requires Templater with its new-file trigger enabled. Use trusted templates only.
- **Creating a weekly note requires confirmation.** Click a week number to browse it, then use **创建周记** and check the destination. ISO week names use `GGGG-[W]WW`. Lyra uses the vault root by default or the weekly folder and template from Periodic Notes when enabled.
- **Checking or unchecking an item in 今日概览 changes the matching line in today’s note.** Tasks are grouped by heading. If Tasks is enabled, the change can include a completion date. If Lyra detects conflicting edits, run **刷新图谱与学习记录** before trying again. Handle recurring tasks that create extra lines directly in the editor.

Other plugins such as Templater, Copilot and sync tools have their own permissions and data policies.

### Today and activity

- **今日概览** sums all `simple-time-tracker` blocks from Super Simple Time Tracker in today’s note, including running intervals. “Today” uses `Asia/Shanghai`.
- **活动追踪** reads daily fields for Java, algorithms, English and workouts. Scroll horizontally or switch years to review the heatmap, study bars and weight trend. Choose colors under **活动追踪配色**.
- **最近编辑** lists up to ten recently modified notes.
- If the Charts plugin already renders bar charts titled `Java Time` and `Algorithm Time` in `Calendar/Tracker.md`, Lyra adds independent year controls and horizontal scrolling in Reading view and Live Preview. The bars use the daily fields described below. The original chart code stays intact.

Use `java`, `algorithm`, `words` and `workout` for daily check-ins. Add `javatime` or `algorithmtime` as a quoted duration such as `"01:15"` on a checked-in day to plot study hours. Use `weight` for kilograms. These fields feed the charts. Only timer blocks count toward today’s study time. See the [example note](#用日记记录活动).

### Optional startup colors

With **启动时显示知识图谱** and **动态效果** enabled, the graph plays its 6.4-second entrance once after Obsidian loads. Press Esc to skip or `/` to start a search. Returning from the editor opens the graph immediately. If you use an earlier startup snippet, disable it or replace it to remove the old overlay. To tint Obsidian’s own progress view, save [Lyra Startup.css](https://github.com/LazyX-52999/Obsidian-LyraAtlas/blob/main/snippets/Lyra%20Startup.css) as `Lyra Startup.css` in your vault’s CSS snippets folder. Refresh **Settings → Appearance → CSS snippets**, then enable **Lyra Startup**. You can replay the graph animation manually from the graph toolbar. Disable it in the same menu if you stop using Lyra. The snippet is separate from plugin updates.

## 中文指南

在“设置 → 第三方插件 → 浏览”搜索 **Lyra Atlas**，核对作者 LazyX 后安装并启用。工作台沿用 Lyra 字标，插件 ID 为 `lazyx-nexus`。

如需手动安装，从[同一版本的发布页](https://github.com/LazyX-52999/Obsidian-LyraAtlas/releases/latest)下载 `main.js` 和 `manifest.json`，放入仓库的 `.obsidian/plugins/lazyx-nexus/`。重启 Obsidian，在“设置 → 第三方插件”启用 Lyra Atlas。升级时保留已有的 `data.json`，只替换这两个文件。

全局图谱需要显示笔记和附件，首次建立完整索引时会获取全库文件列表。日记或周记目录设为仓库根目录时也会用到这份列表。单独指定日记目录后，月历只索引该目录。索引保存在内存中，文件变化时局部更新，整个文件夹移动或删除后可按需重建。

Lyra 在本机读取文件名、路径、链接索引、笔记预览、日记与模板，不上传仓库数据或使用统计。更改插件设置时会保存偏好。**点击月历空白日期默认会创建日记，新建周记前会确认路径，勾选或取消勾选“今日概览”中的任务会改动当日日记的对应行。** 其他插件的联网、同步及脚本行为由各自的设置决定。

### 先找一篇笔记

首页的大节点使用顶层文件夹的实际名称。单击大节点即可查看其中的笔记，包括子目录里的笔记。除绑定到中心的菜单笔记外，根目录下的文件归入以仓库命名的节点。全局视图会精简密集节点，背景细网只表现空间层次，关联数只统计 Obsidian 已解析的文件关系。

按 `/` 输入文件名、路径、文件夹名或日期。单击结果，镜头会逐步移向目标并显示摘要。双击笔记节点，或在选中笔记后按 `Enter`，即可打开。图谱、日历和主页目录会按完整路径查找并激活已有标签，找不到时才新建标签。按 `Esc` 可以逐层返回。要搜索笔记正文，请使用工作台左侧的原生搜索。点击首页底部的“最近编辑”可展开最近修改的 10 篇笔记，左侧日历图标打开月历，时钟图标进入日记时间线。

### 从中心节点打开 HOME

单击图谱中央的 **HOME** 可预览文件夹。在仓库根目录创建 `HOME.md` 后，双击中心节点或选中后按回车即可打开。没有 `HOME.md` 时，Lyra 会沿用 2.5.0 的 `主页.md`。两者都没有时，中心节点提供只读导航。插件不会自动创建、重命名或覆盖笔记。

在笔记中加入常用链接和下方的空代码块。在阅读视图或实时预览中，可以查看最近编辑、逐层进入文件夹，或按文件名和路径搜索。目录自动跟随文件的增删与移动，排除承载目录的笔记本身。中心节点到文件夹的导航线不计入双链统计。

```lyra-home
```

### 在工作台继续写作

![Lyra 工作台中的主页目录、局部图谱与日历](./images/workspace.png)

*截图使用示例数据。左侧工具栏保留 Lyra、Obsidian 和第三方插件的入口，窗口较矮时可以上下滚动。*

- **侧栏排序**　直接拖动左侧按钮，松开后自动记住位置。首次使用按默认顺序显示，此后优先恢复你的排列。稍后加载的按钮会回到预留位置。右键仍可选择显示哪些按钮。只有拖动改变顺序时才会将排列保存到 Lyra 的 `data.json`。
- **切换标签组**　工作台一次展示一个编辑标签组。点击左侧的 **…** 切换到其他组中的标签。可用原生功能区的拖动和右键菜单管理图标。关闭“工作台美化”即可恢复原来的分栏显示。点击 Lyra 标志返回主图谱。
- **查看相邻笔记**　局部图谱展示当前文件和最多 36 个直接关联的文件。悬停可查看文件名，底部显示仓库内路径，便于区分同名文件。双击节点或点击底部信息栏打开文件。
- **留出写作空间**　点击顶栏“专注”旁边的面板按钮，或执行“切换工作台信息栏”命令，可单独收起和展开右侧信息栏。窄窗口默认收起。点击“专注”可同时收起辅助面板。
- **按需开启动效**　工作台和图谱采用静态石墨灰背景，鼠标进入局部图谱或拖动节点时图谱开始运动。在“设置 → Lyra Atlas”中可开启“局部图谱持续运动”。输入、选词和滚动期间会暂停动效。
- **可选入口**　内置月历和热力图可独立使用。展开日历无需安装其他日历插件。跳转到 Copilot 需要启用该插件并有可用窗格。存在 `Calendar/Tracker.md` 时，Tracker 标题栏会提供打开原笔记的入口。

### 可选的加载界面配色

同时开启“启动时显示知识图谱”和“动态效果”后，主图谱首次加载时会播放一次约 6.4 秒的入场动画。按 `Esc` 跳过，按 `/` 直接搜索。从工作台返回图谱时不会重播。使用旧版启动片段的用户请先停用或替换旧片段，移除额外遮罩。要给 Obsidian 自带的加载进度条配色，将 [Lyra Startup.css](https://github.com/LazyX-52999/Obsidian-LyraAtlas/blob/main/snippets/Lyra%20Startup.css) 保存为 `Lyra Startup.css`，放到仓库的 `.obsidian/snippets/` 下。在“设置 → 外观 → CSS 代码片段”刷新列表并启用 **Lyra Startup**。如需回看图谱入场动画，可使用图谱工具栏的重播按钮。这个片段独立于插件，如需停用请在同一位置关闭，升级插件时请单独更新片段。

### 使用内置日历

![展开日历、日记标记和任务预览](./images/calendar.png)

- **打开**　在工作台选择“日历”，点击右上角箭头展开。也可以在图谱左侧点击日历，或从命令面板执行“打开日历”“在日历中定位今天”“查看本周日记和周记”。关闭工作台美化后，命令仍可使用。
- **浏览**　单箭头换月，双箭头换年，“今天”回到当日。悬停或聚焦日期可查看摘要。按左右键移动一天，上下键移动一周，Page Up 和 Page Down 切换月份，回车打开，Esc 关闭。右键已有日期可调出文件菜单。
- **标记**　有日记的日期至少有一个实心点，按每 250 字一个点估算，最多五个。空心点表示有未完成任务。可在设置中调整每点字数或隐藏周号。摘要忽略笔记属性与常见代码块，超过 1 MiB 的日记只标记是否存在。
- **周记**　周一为一周开始，周号按 ISO 周年计算。点周号只浏览当周。打开已有周记时优先查找指定位置，再检查子目录。未开启 Periodic Notes 周记时使用仓库根目录和 `GGGG-[W]WW`，如 `2026-W01.md`。已开启时沿用目录和模板，接受 `GGGG-[W]WW` 或 `gggg-[W]ww`，均按 ISO 周命名。新建前始终确认保存位置。自定义格式不匹配时停止创建。
- **替换 Calendar**　Lyra 不会代为停用插件。建议先核对日记目录、模板及确认选项。需要独立 Calendar 窗格的用户仍可保留它。

### 配置日历

日历优先使用已启用日记的 Periodic Notes 设置，其次读取 Obsidian 核心插件“日记”的设置。没有指定目录时，优先使用已有的 `Calendar/Journal/Daily/`，否则使用仓库根目录。明确将文件夹设为空时，也使用仓库根目录。修改目录后重新加载 Lyra，可让日期标记和活动索引同步更新。

**点击前请确认目录和模板。** 有标记的日期直接打开日记。默认点击空白日期立即创建并打开一篇日记。若要先确认保存位置，请在 Lyra 设置中开启“新建日记前确认”。Lyra 先查找目标目录中的同名笔记，再查找子目录。新笔记直接写入目标目录。该目录须已存在，文件名格式仅支持 `YYYY-MM-DD`，例如 `2026-03-08.md`。

没选模板时，新日记为空。指定模板后，请使用仓库内的 Markdown 文件。Lyra 支持以下占位符。

| 占位符 | 写入内容 |
| --- | --- |
| `{{title}}`、`{{date}}` | 在日历中选中的日期 |
| `{{yesterday}}`、`{{tomorrow}}` | 相对所选日期的前一天、后一天 |
| `{{date:YYYY年M月D日}}` | 按指定格式显示所选日期 |
| `{{time}}`、`{{time:HH:mm:ss}}` | 创建时的本地时间 |

模板含有 `<%` 时，需开启 Templater 的新建文件触发选项。Lyra 不执行这些脚本，Templater 可能在创建后处理新文件。请先检查模板来源。找不到配置的目录或模板时，Lyra 会提示原因并停止创建。

### 今日概览

点击图谱底部的“今日概览”，可按日记原有小节查看整篇日记中的 `- [ ]` 和 `- [x]` 任务。同名任务按所在行区分。勾选后，日记对应行同步更新。在日记中编辑任务，概览也会刷新。启用 Tasks 时可能一并写入完成日期。若日记已变动，请在命令面板运行“刷新图谱与学习记录”再试。需要生成新行的重复任务，请直接在日记中处理。

“学习时长”合计当日日记里 Super Simple Time Tracker 的所有 `simple-time-tracker` 计时块，包括进行中的时段。暂停期间不计时，父记录和子时段不会重复相加。没有可用计时记录时显示“—”。首页和日历的“今天”按上海时区判断。

### 用日记记录活动

点击图谱底部的“活动追踪”，展开全年热力图。拖动底部滚动条查看其他月份，用年份两侧的箭头切换年份，点击年份回到今年。选择 Java 或算法可查看时长柱状图，选择健身可查看体重折线和趋势线。在“设置 → Lyra Atlas → 活动追踪配色”可分别调整四类热力图、两张柱状图和两条曲线的颜色。

工作台的 Tracker 也按自然年展示。键盘聚焦热力图后，左右方向键跨周，上下方向键跨日，`Home` 和 `End` 跳到年初和年末。点击这里的格子只会打开已有日记。

![活动追踪的年份切换、全年热力图和时长柱状图](./images/tracker.png)

把以下内容放入按日期命名的 Markdown 日记中，即可记录 Java、算法和英语三项打卡。

```markdown
---
java: true
javatime: "01:15"
algorithm: true
algorithmtime: "00:25"
words: true
workout: false
---

## 学习计划
- [x] 复习集合框架
- [ ] 完成一道练习题
```

Java 和算法柱状图将分别记录 75 分钟和 25 分钟，纵轴单位为小时。若它是今天的日记，今日任务会显示 **1 / 2**。这篇示例没有计时块，所以“今日概览”的学习时长仍显示“—”。

| 活动 | 打卡字段 | 可选字段 |
| --- | --- | --- |
| Java | `java` | `javatime` |
| 算法 | `algorithm` | `algorithmtime` |
| 英语 | `words` | — |
| 健身 | `workout` | `weight`，体重，单位为千克 |

字段名不区分大小写。也可在正文中写 `[java:: 1] [javaTime:: 01:15]`，无需安装 Dataview。建议用 `true` 或 `false` 表示打卡，用引号包裹 YAML 时间值。Java、算法柱状图只统计已打卡且填有有效时长的日期。未填写时长的打卡仍会计入天数。

### 给 Tracker 笔记的柱状图添加年份切换

当 Charts 插件在 `Calendar/Tracker.md` 渲染标题为 `Java Time` 或 `Algorithm Time` 的柱状图时，Lyra 会在阅读视图和实时预览中为每张图分别提供年份切换和横向滚动条。两张图均按上述日记字段绘制。若图表由 DataviewJS 生成，仍需启用原先负责渲染的插件。Lyra 不修改图表源码，停用 Lyra 即恢复原图。

## Build and test

Use a current Node.js LTS release from the repository root. The build uses Node.js built-ins and relies on the Obsidian desktop runtime for its API and Moment.js. No package installation is required.

```sh
node build.cjs
node --test
```

The build writes `main.js` and `manifest.json`. The optional CSS snippet ships separately. Test changes in a separate vault before using them with your notes. All screenshots above use synthetic data.

Lyra was developed with AI coding assistance. See the [development history](./DEVELOPMENT.md) for how the early versions were reconstructed.

[MIT License](./LICENSE) · Copyright © LazyX
