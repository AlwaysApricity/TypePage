# TypePage

[English](README.en.md) · **简体中文** · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md)

TypePage 在本机打开 EPUB、MOBI、AZW3 和 TXT，支持修改章节正文、书名、作者与封面，调整全书版式，再导出带文字层的 PDF。无需登录，书籍处理可以离线完成。原书只读，修改保存在本机草稿中。

![TypePage 工作台](docs/screenshots/workbench.png)

[深色首页](docs/screenshots/start.png) · [浅色首页](docs/screenshots/start-light.png) · [批量转换](docs/screenshots/batch.png) · [批量排版预览](docs/screenshots/batch-preview.png) · [源码与预览](docs/screenshots/source.png) · [封面设计](docs/screenshots/cover.png) · [AI 排版示例](docs/screenshots/assistant.png) · [PDF 预览](docs/screenshots/pdf.png) · [导出样本](docs/edited-sample.pdf)

## 第一次导出

1. 在首页点击 **打开示例书**，或把自己的 EPUB、MOBI、AZW3 或 TXT 文件拖入窗口。
2. 在左栏选择章节。用 **全书搜索** 查找正文，用 **图片资源** 浏览插图和定位所属章节。
3. 在 **样式** 中选择 **统一排版**，然后去 **文字 → 正文** 调整字体和字号。排英文书时请改 **西文** 字体。正文、章标题和引用各有独立设置。
4. 在 **页面** 中选择 A4、A5、B5 或自定义纸张，设置方向、页边距、装订留白和页眉页脚。要复用这套设置，请在工具栏的排版模板菜单里选择 **保存当前为模板**。窄窗口中，点击工具栏上的书签图标也可以选择模板。
5. 切换到 **PDF 预览**，核对封面、分页、插图与总页数，再点击 **导出 PDF** 选择保存位置。导出时会等待最新排版完成，并核对预览版本。取消保存会保留当前工作。

**快速预览** 展示当前章的连续正文，适合调字体和间距。**PDF 预览** 展示全书的实际打印页面。缩放只改变查看比例。超过 12 万字的书在快速预览中延后全书排版，进入 PDF 预览或导出时才会生成 PDF。

## 批量转换

1. 点击首页的 **批量转换**，或按 `Ctrl+Shift+B`。使用 **添加书籍** 多选文件，或用 **添加文件夹** 递归导入子目录。直接拖入多本书或文件夹也可以。每批最多 5,000 本，重复路径会跳过。
2. 开始前可以移除单本。若有多种格式，点击清空按钮旁的 **按格式选择**，勾选需要的格式，再按 **只保留所选格式**。例如，EPUB 和说明文本放在同一个书库时，取消勾选 TXT 即可。移除队列项目不会删除磁盘文件。
3. 新队列沿用单书工作台的版式，默认启用 **统一排版**。在 **文字、页面、样式** 中设置字体、字号、纸张、页边距、页眉页脚和分页，或选用排版模板。调整只影响批量任务。英文排版请设置 **西文** 字体。要使用之前对正文和封面的修改，开启 **应用本机草稿**。默认读取原书，TXT 使用自动编码识别。
4. 点击任意一行的 **书名** 或 **预览**，用这本书试排。调整设置后，左侧会自动重新生成 PDF。用书名两侧的箭头切书，或点上方书名按文件名或路径搜索。换书时保留试排设置。
5. 检查完成后点 **应用到全部**，队列中的所有书都会采用这套版式。若想放弃试排，点 **返回队列**。预览和应用版式都不会向导出目录写入 PDF。
6. 选择 **导出目录**，点击 **开始转换**。程序逐本排版，各生成一个独立的 PDF。遇到同名文件会自动编号，例如 `书名.pdf`、`书名 (2).pdf`。可以从完成行打开 PDF 或定位到文件。
7. 底部显示已处理数、成功数和失败数，百分比按每本书的处理阶段估算。单本失败不影响后续任务。可点 **只看失败** 检查原因，修复后点 **重试失败项**。取消后，**继续转换** 仅处理未完成的书。**全部重新转换** 会生成新的一组 PDF。

批量任务运行时会锁定版式与队列。结束后可返回工作台，当前窗口保留队列及导出目录，关闭窗口后不保留。已生成的 PDF 仍在目标目录。

### 检查排版效果

![批量排版预览](docs/screenshots/batch-preview.png)

- 预览优先显示正文。开启封面时可点击下方封面图标查看首页，再切回正文。下方可翻页、输入页码、整页查看、适合宽度或用 Ctrl / ⌘ 加滚轮缩放。
- 试排使用与导出相同的排版引擎和草稿选项。只有最新设置完成预览后才能应用。单本损坏时可以重试或直接切换其他书。
- 试排过程可独立撤销和重做。应用后在队列中撤销一次即可恢复之前的整套版式。已完成或失败的书也能参加试排。应用时所有书重新进入待转换状态，已经导出的 PDF 保留。
- 不需要预览时，仍可直接在队列中设置版式并开始转换。

## 界面语言、外观与窗口大小

点击右上角的调色板图标，在 **语言 · Language** 中选择简体中文、繁體中文、English 或日本語。界面语言会立即切换，书籍内容保持原文。

在同一菜单中可以选择浅色、深色或跟随系统，也可以更换主题色。重启后会保留这些选择。界面主题和编辑器预览配色不会改变 PDF 的颜色。

Windows 的窗口按钮与应用顶栏共用一行。在顶栏空白处可拖动窗口，单按左 `Alt` 可打开应用菜单。查看 [Windows 浅色顶栏](docs/screenshots/windows-light.png) 和 [深色顶栏](docs/screenshots/windows-dark.png)。

窗口最小尺寸为 760 × 560。缩窄窗口后，工具栏将部分文字收为图标，悬停可查看提示。单书目录和版式设置可从工具栏或侧栏展开。批量页在可用宽度小于 900 像素时，点击顶栏的 **版式设置** 展开侧栏，按 Esc 收起。拉伸窗口后预览会尽量保持当前阅读位置。见 [窄窗口截图](docs/screenshots/batch-narrow.png) 和 [深色批量工作区](docs/screenshots/batch-dark.png)。

## 编辑正文与封面

- 点击工具栏的 **编辑章节**。在 **可视化** 模式下直接改字、插入段落、加粗或设置斜体。粘贴时只接收纯文本。**查找替换** 作用于当前章节。
- 切到 **源码** 可以修改本章正文的 HTML。请保留书内图片地址和链接锚点。程序会过滤脚本、危险属性和外部资源。宽窗口默认显示分栏预览，窄窗口可手动打开。右侧可以独立调节预览配色和缩放。
- 点击 **应用修改** 保存当前章。点击目录里的封面缩略图或工具栏的 **书籍与封面**，可改书名、作者，选择原封面、松林、陶土、夜海，或上传 JPG、PNG、WebP 图片。图片上限为 12 MB 和 4,000 万像素。点击 **保存修改** 后，可在 **样式 → 显示封面** 控制是否导出封面。

### 本地草稿

保存后重新打开同一路径、内容未变的原书，TypePage 会自动载入对应草稿。移动、改名或替换文件，以及改变 TXT 解析选项，都可能对应另一份草稿。建议先在 **文字 → 文本来源** 确认编码、合并硬换行和章节识别，再开始改稿。

草稿位于应用用户数据目录的 `drafts/`，可包含修改过的章节和封面图片。版式、模板及最近文件记录保存在 `typepage-store.json`。添加的字体通过 `user-fonts.json` 记录路径，请保留原字体文件。清空最近记录不会删除草稿。

**书籍与封面 → 恢复原书 → 删除草稿** 会清除当前书籍对应的本地修改，包括全部已编辑章节、书名、作者和封面。只想换回原封面时，选择 **原书** 并保存即可。

## 用对话改排版

打开书后，点左侧的星光按钮 **AI 排版助手**。本机已有 `DEEPSEEK_API_KEY` 时可以直接对话。也可以输入自己的 [DeepSeek API 密钥](https://platform.deepseek.com/api_keys)，选择 **本次使用** 或 **在本机加密保存**。密钥存储使用 Electron 的系统加密接口。临时密钥清除后会恢复已有配置。模型选择会留在本机。

试着输入“把正文调成 14 磅，行高 1.8 倍，章标题居中”，按 Enter 发送，Shift+Enter 换行。还可以追问“改成 A4，四边留 20 毫米”。设置通过校验后自动应用，面板列出实际值，点击 **撤销此次修改** 可整组恢复。等待中可以停止。如果手动更改了版式，过期回复不会覆盖新设置。

- 仅在主动发送时调用 [DeepSeek 对话 API](https://api-docs.deepseek.com/zh-cn/)，可选 `deepseek-flash` 或 `deepseek-v4-pro`，使用自己的账户额度，可能产生费用。调用需要联网。
- 每次发送当前输入、最近最多 9 轮问答、界面语言及允许的版式参数。不要在对话中粘贴敏感内容。程序不会自动附带原书、书名、封面、磁盘路径或字体清单。对话仅在本次工作区内保留。
- 助手可调整正文、章标题、引用的字体和间距，以及纸张、边距、分页和图片显示。受支持字体取自常用字体集合，未安装且没有可用替代时会提示跳过。返回的 HTML、脚本和任意文件操作不会执行。书籍内容和封面图片请在对应编辑器里改。

## 快捷键

下表使用 Windows 键名。macOS 将 `Ctrl` 换为 `⌘`。

| 使用位置 | 快捷键 | 操作 |
| --- | --- | --- |
| 工作台 | `Ctrl+O` / `Ctrl+Shift+O` | 打开电子书 / 打开示例书 |
| 首页或工作台 | `Ctrl+Shift+B` | 批量转换 |
| 工作台 | `Ctrl+1` / `Ctrl+2` | 快速预览 / PDF 预览 |
| 工作台 | `Ctrl+B` | 显示或隐藏目录 |
| 工作台 | `Ctrl+9` / `Ctrl+8` / `Ctrl+0` | 适合宽度 / 整页显示 / 实际大小 |
| 工作台 | `Ctrl+E` / `Ctrl+Shift+W` | 导出 PDF / 关闭书籍 |
| 工作台或编辑器 | `Ctrl+Z` / `Ctrl+Shift+Z` | 撤销 / 重做当前版式或编辑操作 |
| 章节编辑器 | `Ctrl+F` / `Ctrl+S` | 查找替换 / 应用修改 |
| 可视化正文 | `Ctrl+B` / `Ctrl+I` | 加粗 / 斜体 |

## 适用范围

| 输入 | 导入方式 |
| --- | --- |
| EPUB | 可重排的 EPUB 2 / 3，支持分层目录、封面、插图与章节样式 |
| MOBI | 旧版 MOBI 可读取正文、目录和图片。含两套正文的合订 MOBI 优先使用 KF8 部分，避免重复导出 |
| AZW3 | 读取 KF8 章节、分层目录、样式表、封面和插图 |
| TXT | 自动识别编码与章节，可手动调整 |

- 在本地直接打开书籍，转换时无需安装 Calibre。四种格式共用编辑、排版和 PDF 导出流程，修改保存为本地草稿，原书保持不变。
- 适用于无 DRM 的可重排电子书。暂不支持受保护的 Kindle 书籍、KFX、固定版式、扫描件 OCR 或 PDF 导入。图片中的文字仍是图像。旧版 MOBI 缺少结构信息时，原书可用的字号、样式和目录层级可能有限。
- 单个输入文件上限 256 MB，EPUB 解压后不超过 512 MB、6,000 个条目。Kindle 解压后正文及内部样式等数据流上限 96 MB，解析超时为 90 秒。每本书最多 4,000 章。单书草稿上限 64 MB。
- TXT 乱码时可手动选择 UTF-8、GB18030 / GBK 或 UTF-16 LE / BE。原书样式影响换字体时，试用 **统一排版**。如有缺字，请检查字体是否覆盖目标字符。可添加本地 TTF、OTF、TTC 或 OTC 字体。
- 复杂原书样式、特殊字体和图片缺失可能影响重排效果。打印前请检查导出的 PDF。

## 本地开发

使用 Node.js 22.12 或更新版本和 npm。在项目根目录运行以下命令。首次安装依赖和打包可能需要联网下载 Electron 及构建工具。

```sh
npm ci
npm run sample
npm run icons
npm run dev
```

`npm run sample` 和 `npm run icons` 分别生成示例书和应用图标。项目采用 Electron、React、TypeScript 和 Zustand，Chromium 负责排版与打印，PDF.js 显示导出前的预览。

### 构建与测试

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e -- --no-build
npm run test:kindle
npm run test:batch
npm run test:batch-preview
node tests/e2e/batch-workspace.mjs
npm run test:resize
node tests/e2e/edit.mjs
node tests/e2e/appearance.mjs
node tests/e2e/assistant.mjs
node tests/e2e/compatibility.mjs
node tests/e2e/layout.mjs --immediate-quit
```

- `npm run build` 包含类型检查，并生成 `out/`。可用 `npm start` 启动该构建。
- `npm run test:e2e` 默认重新构建，缺少测试书时自动生成。使用 `--no-build` 时需先准备好最新的 `out/`。可用 `npm run fixtures` 主动重新生成测试书。
- `npm run test:kindle` 使用[五本原创 Kindle 样书](tests/fixtures/README.md)逐本验证编辑、排版、PDF 实际字号、目录跳转和重启后恢复草稿。可加 `-- --exe=release/win-unpacked/TypePage.exe` 运行 Windows 打包版。开发时如需重新生成样书，可安装 Calibre 后运行 `npm run fixtures:kindle`。
- `npm run test:batch` 检查多格式队列、实际 PDF 的文字与尺寸、重名保护、取消和重试。`npm run test:batch-preview` 验证试排、跨书切换、应用与撤销，以及预览页数和导出文件的一致性。`node tests/e2e/batch-workspace.mjs "path/to/books"` 额外检查文件夹扫描和工作台隔离。`npm run test:resize` 检查连续拉伸和多语言界面。
- 可选的 `node tests/e2e/batch-library.mjs "path/to/books"` 会把该目录内所有 EPUB 实际导出到临时目录，检查每份 PDF 的页数和首页纸张，最后删除测试输出。请为临时文件预留空间。
- Windows 11 上运行 `node tests/e2e/appearance.mjs --native` 可检查首页顶栏配色、拖动区域、窗口按钮位置、左 Alt 菜单及系统深色属性和重启恢复。
- 编辑和外观测试分别检查正文、封面与导出流程，以及主题和多语言。端到端测试需要图形桌面环境，生成的报告、截图或 PDF 位于 `tests/e2e/artifacts/`，可能包含测试书的内容。
- `node tests/e2e/assistant.mjs` 使用临时密钥和模拟响应，全程不调用真实服务。加上 `--exe=release/win-unpacked/TypePage.exe` 可验证 Windows 打包版。
- 使用 `node tests/e2e/real.mjs "path/to/book.epub"` 验证英文 EPUB、MOBI 或 AZW3 的字体、字号和分页。将示例路径替换为本地文件，可传入多个文件。该脚本使用 Georgia 和 Arial 字体。

### 分平台打包

| 构建环境 | 命令 | 目标 |
| --- | --- | --- |
| Windows | `npm run build:win` | x64 NSIS 安装程序 |
| macOS | `npm run build:mac` | Apple Silicon 与 Intel 的 DMG |

产物写入 `release/`。完成本机打包后，运行 `npm run test:packaged` 检查解包版应用与示例书。也可用 `npm run test:packaged -- "path/to/books"` 递归验证目录下 EPUB、MOBI 和 AZW3 的解析，对其中第一本额外检查 PDF 导出。

打包配置见 [electron-builder.yml](electron-builder.yml)。实际平台验证、签名和公证状态请查阅[验收记录](docs/ACCEPTANCE.md)。

## 开源许可

TypePage 采用 [GNU 通用公共许可证第 3 版](LICENSE)（仅第 3 版，`GPL-3.0-only`）。完整源代码见 [AlwaysApricity/TypePage](https://github.com/AlwaysApricity/TypePage)。第三方依赖遵循各自的许可证。
