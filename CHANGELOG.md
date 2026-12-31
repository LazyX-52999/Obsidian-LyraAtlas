# 版本记录

1.0.0 至 2.0.1 的历史按保留下来的本地版本重建。各版本号来自原始 `manifest.json`，历史提交时间仅表示整理时间。详见[开发记录](./DEVELOPMENT.md)。

## 2.5.2 · Lyra Atlas

- The left ribbon now starts with the graph and local graph, followed by files, search, chat and activity tools. Settings and more appear at the end.
- Drag buttons in the native ribbon as usual. Lyra remembers your order across restarts and restores late-loading tools to their places. Hidden actions stay hidden. Clicking a button does not save an order.

### 中文

- 左侧工具栏默认从主图谱、局部图谱、文件和搜索开始，设置与更多在底部。
- 沿用原生拖动操作。调整顺序后自动保存到 Lyra 设置，重启后恢复，晚加载的按钮也会回到原位。保留隐藏状态，普通点击不会保存排序。

## 2.5.1 · Lyra Atlas

- Restored the graph's opening animation on startup when motion is enabled. Press Esc to skip it or / to search. Returning from the editor stays immediate. The background remains static and no extra splash screen appears.
- The center node now opens `HOME.md` at the vault root. If it is absent, Lyra still recognizes `主页.md`. The plugin does not rename files.

### 中文

- 恢复主图谱启动时的入场动画，开启动态效果后自动播放一次。按 Esc 跳过，按 / 直接搜索。工作台切回图谱时不重播。保留静态背景，不增加加载画面。
- 中心节点优先打开根目录的 `HOME.md`。没有这个文件时继续识别旧版的 `主页.md`。插件不会自行改名。

## 2.5.0 · Lyra Atlas

- The graph, calendar and live directory now find open tabs by full path. Repeated clicks share a pending open. Existing tabs keep their pin, scroll and cursor state.
- The graph has a central home node. To bind it to a menu, create `主页.md` at the vault root and add an empty `lyra-home` code block. Browse folders, search paths and open recent notes without adding backlinks to every file. Lyra never creates the homepage automatically.
- The workspace and graph use static graphite backgrounds. Lyra skips the extra splash screen. To remove an older startup overlay, disable the old snippet or replace it with the optional [static snippet](https://github.com/LazyX-52999/Obsidian-LyraAtlas/blob/2.5.0/snippets/Lyra%20Startup.css). Plugin updates do not update snippets.

### 中文

- 日历、图谱和主页目录按完整路径切回已有标签，连续点击只打开一次。预览按钮改为“打开笔记”或“打开文件”。
- 图谱中心新增“主页”。在仓库根目录新建 `主页.md` 即可绑定，插入空的 `lyra-home` 代码块可浏览文件夹、搜索笔记和查看最近编辑。没有这篇笔记时显示只读菜单，不会自动创建文件。导航线不计入双链。
- 工作台和图谱改用静态石墨灰背景，取消额外的启动画面。若启用过旧版 Lyra Startup，请停用或手动替换为上方的新版片段。插件更新不会替换 CSS 片段。

## 2.4.1 · Lyra Atlas

- The calendar, weekly view, recent notes and global graph reuse file indexes. A journal in a dedicated folder no longer needs a vault-wide lookup when opening the month.
- Moving to another month reuses the controls and paints cached diary summaries in one pass.
- The local graph updates backlinks from changed source files when the host supplies them. Editor activity still takes priority over drawing.
- Simplified desktop, calendar and chart CSS to avoid priority overrides and path clipping. The original chart is restored when the annual chart closes.
- GitHub Actions now attests the two release assets. The optional [startup snippet](https://github.com/LazyX-52999/Obsidian-LyraAtlas/blob/2.4.1/snippets/Lyra%20Startup.css) stays in the source tree. Existing installations need no snippet changes.

### 中文

- 月历、周视图、最近编辑和全局图谱复用文件索引。指定日记目录后，打开月历只需查找该目录。
- 翻月时保留导航按钮，一次显示已有的日记摘要。首次读取仍分批进行。
- 局部图谱优先使用 Obsidian 提供的文件变更明细更新反向链接。输入和滚动时仍暂停绘制。
- 工作台、日历和柱状图移除了强制样式覆盖与路径裁剪。关闭年度图表后恢复原图表。
- 发布包仅含 main.js 和 manifest.json，由 GitHub Actions 生成构建来源证明。可选的启动片段保留在源码目录中，已安装的片段无需调整。

## 2.4.0 · Lyra Atlas

- Open the built-in calendar from the graph, the workspace or the **打开日历** command. The separate Calendar plugin is optional. The graph keeps its diary timeline and pauses drawing while the calendar is open.
- Browse months and years, jump to today, preview a day and navigate with arrow keys or Page Up / Page Down. Filled dots show diary length, hollow dots indicate unfinished tasks.
- Select an ISO week to browse seven days. Opening an existing week reuses its note. Creating a new weekly note requires a separate action and confirmation of the destination.
- Empty dates retain one-click daily creation by default. Enable **新建日记前确认** for an extra prompt. The plugin does not disable other plugins, switch themes or import their preferences.

### 中文

- 工作台、图谱与命令面板都可打开内置日历，不再依赖 Calendar 插件。图谱保留日记时间线，展开日历时暂停绘制。
- 支持切换月份、年份、回到今天、悬停预览、键盘跨月。实心点表示日记篇幅，空心点表示仍有待办。
- 选择周号查看一周日记。已有周记可直接打开，新建周记需要单独点击并确认位置。
- 点击空日期默认直接创建日记，可打开“新建日记前确认”。插件本身不会更换主题、停用其他插件或导入它们的偏好。

## 2.3.0 · Lyra Atlas

- The graph, editor, activity panels and optional startup screen now share a near-black background and silver edges. The top bar lets you fold the information panel without leaving the editor. Narrow windows start with the panel folded.
- The workspace uses static CSS by default. Hover over the local graph to wake it, or drag a node directly. Continuous local motion and background drift have separate switches. Both pause during typing, IME composition and scrolling.
- The main graph reuses its backdrop and stops requesting frames when paused and settled. The activity panel reuses its annual grid when you switch categories, keeping the same weeks in view.
- Keep your existing plugin preferences. If you use the optional startup snippet, replace it separately with `Lyra.Startup.css` saved as `Lyra Startup.css`.

### 中文

- 启动页、主图谱、工作台与活动面板统一为黑底银边。顶栏可单独收起和展开信息栏，窄窗口默认收起。
- 工作台背景默认静止，鼠标进入局部图谱或拖动节点时才运行动画。背景漂移和局部图谱持续运动可分别打开，输入、选词与滚动时暂停。
- 主图谱复用背景，暂停且画面稳定后停止请求动画帧。切换活动类别时复用全年网格，保留当前滚动位置。
- 保留已有偏好。使用可选启动片段时，需单独下载附件 `Lyra.Startup.css` 并存为 `Lyra Startup.css`。

## 2.2.2 · Lyra Atlas

- Pause background motion and local graph animation during editing, IME composition and scrolling. The workspace now moves two cached drawings instead of redrawing the sky every frame. A new setting keeps the backdrop still independently of the graphs.
- Hide stale graph targets immediately when switching notes. Refresh links after the switch settles and coalesce metadata events in the main graph.
- Reuse the calendar index for Tracker. Ordinary edits update the affected day in place and keep the current scroll position. Defer chart work for hidden tabs.

### 中文

- 打字、中文选词与滚动时暂停工作台星网和局部图谱。星网改为两层缓存画面，新增“工作台星网漂移”开关。
- 切换笔记时立刻隐藏上一篇的节点，稍后更新当前笔记的关联。主图谱合并连续的链接索引事件。
- Tracker 复用日历索引，日常保存只更新受影响的日期，保持滚动位置。暂缓处理隐藏标签页中的柱状图。

## 2.2.1 · Lyra Atlas

- Fixed the second, dark toolbar that could appear when Obsidian restored its ribbon after the workspace opened. Lyra’s eight workspace actions now share one blue ribbon with Obsidian and other plugins.
- The ribbon adapts to the number of buttons. Scroll vertically on shorter windows. Drag to reorder or right-click to choose visible commands.

### 中文

- 修复启动后蓝色工具栏和黑色原生栏并排出现的问题。左侧只保留一列蓝色工具栏，Lyra 的八个工作台入口与原生、第三方插件按钮共用这一列。
- 按钮间距随可用高度和数量调整，窗口较矮时可上下滚动。保留原生拖动排序和右键显隐设置。

## 2.2.0 · Lyra Atlas

- Click a top-level folder to explore its notes. Use the Lyra logo to return to the graph. The workspace shares Obsidian’s ribbon and stops the main graph when you leave it.
- **New note edit.** Checking or unchecking a task in **今日概览** updates the matching line in today’s daily note. If Tasks is enabled, a completion date may change too. Study time now sums Super Simple Time Tracker blocks, including running intervals.
- Open a full year of check-ins, study bars and weight trends from the graph. Customize eight chart colors. In `Calendar/Tracker.md`, supported Java and Algorithm bar charts gain separate year controls and horizontal scrolling.
- Download the optional `Lyra.Startup.css` asset and enable it as a CSS snippet to see the star field during plugin loading. The plugin itself still needs only `main.js` and `manifest.json`.

### 中文

- 主图谱按实际顶层文件夹分组，点击大节点可查看子目录中的笔记。点击 Lyra 标志返回图谱，左侧仅保留日记时间线。调整镜头速度和拖动时相邻节点的跟随效果。
- 首页底部的三个面板从各自入口向上展开。“最近编辑”最多列出 10 篇笔记。
- **新增日记写入操作。** 在“今日概览”勾选或取消勾选任务，会同步修改当日日记中的对应行。启用 Tasks 时可能一并更新完成日期。任务按原小节分组，学习时长改为合计日记中的所有 Super Simple Time Tracker 计时块，包含正在计时的时段。
- “活动追踪”支持按年横向浏览打卡记录、学习时长和体重趋势。可自定义八项图表颜色。`Calendar/Tracker.md` 中符合条件的 Java 和算法柱状图可独立切换年份、横向滚动，原笔记内容保持不变。
- 工作台使用 Obsidian 原生功能区，调整侧栏与表头样式。离开主图谱时停止渲染，工作台背景在输入时可暂停。
- 如需在插件加载时显示星网，可另行下载 `Lyra.Startup.css`，在“设置 → 外观 → CSS 代码片段”启用。常规升级仍只需替换 `main.js` 与 `manifest.json`。

## 2.1.1 · Lyra Atlas

- The community directory and plugin settings now use **Lyra Atlas**. The desktop interface, plugin ID and installation folder stay the same.
- 为避免与社区中的同名插件混淆，插件清单改用 Lyra Atlas。界面保留 Lyra 字标。此版本的主程序与 2.1.0 完全一致。

## 2.1.0 · Lyra

- 工作台改为一次显示一个编辑标签组。左侧 **…** 菜单可切换到其他标签组，访问原生功能区操作和设置。移除简洁与多窗格布局之间的切换开关，原有分栏仍保留在 Obsidian 中。
- 修正左侧工具栏和 Bases 表头的深色背景残留。
- **日历新增写入操作。** 点击已有日记直接打开，点击空白日期立即创建 `YYYY-MM-DD.md`。支持从 Periodic Notes 或核心日记插件读取目录及模板。请在首次使用前核对[日历配置](./README.md#配置日历)。
- 局部图谱的节点旁只显示文件名，底部信息栏显示文件名和仓库内路径。移除日历和 Tracker 日期格上的重复提示。
- 工作台 Tracker 支持全年滚动、跨年切换和键盘导航。热力图只打开已有日记，首页活动详情仍显示近 12 周。

## 2.0.1 · Lyra

- 修复 Windows 标题栏拖动区遮挡最小化、最大化和关闭按钮的问题。
- 调整原生侧栏、搜索框及搜索结果的配色。部分主题下仍可能出现旧底色。
- 取消局部图谱的外圈刻度，增加悬停预览、节点漂移及拖动反馈。
- 全局图谱使用文件名作为节点标签，为文件节点增加独立运动。拖动节点时，相连节点跟随移动，近处无关节点让开。
- 将星座标志换成四个相连的空心圆点。

## 2.0.0 · Lyra

- 从 NEXUS 更名为 Lyra，保留插件 ID `lazyx-nexus`。
- 新增工作台、专注模式和简洁布局，可切回原有多窗格布局。
- 在侧栏汇集当前文件的局部图谱、Tracker、日历和 Copilot 入口。
- 新增背景、配色、字号和动效设置。可在输入时减弱背景，保留原生编辑器和命令面板。

## 1.0.0 · NEXUS

- 新增三维图谱首页，支持旋转、缩放、拖动节点和还原布局。
- 从搜索或最近编辑列表平滑定位文件，支持预览并在新标签页打开。
- 首页显示今日任务、学习时长和近期活动，日记按时间线展开。
