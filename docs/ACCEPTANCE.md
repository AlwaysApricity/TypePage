# TypePage 0.1.0 验收记录

2026-12-24 至 2026-12-25 在 Windows x64 上执行。环境为 Node.js 24.18.0、Electron 45.8.2。端到端脚本使用隔离的临时用户配置，不修改日常工作区的书架、密钥或模板。

| 平台 | 构建 | 运行 | 签名 |
| --- | --- | --- | --- |
| Windows x64 | 已生成 NSIS 安装程序及解包目录 | Electron 构建产物、解包版、复制到项目外的独立副本均已实测 | 未签名 |
| macOS Apple Silicon | 已配置 arm64 DMG，未构建 | 未实测 | 未签名、未公证 |
| macOS Intel | 已配置 x64 DMG，未构建 | 未实测 | 未签名、未公证 |

12 月 24 日的 Windows 安装包大小为 127,292,392 字节，SHA-256 为 `2921168c1049a7654107d4143adb0db912fa79c97ac838384d7f8eb239101515`。安装包内主程序、app.asar、图标与示例书均与解包版逐字节一致。未在用户系统上执行安装、卸载或更改快捷方式。直接运行 `release/win-unpacked/TypePage.exe` 时需保留整个目录。新版安装包见下方 Windows 顶栏复测记录。

## 实际结果

- 类型检查、构建及 16 个测试文件中的 265 项单元测试通过。主流程 45/45，通过后没有未处理的页面异常或意外网络请求。
- [内置 EPUB](../resources/sample/typepage-sample.epub) 含 4 章、层级目录、引用、行内字号和位于不同目录的同名插图。预览可按目录和页码跳转，按关键字搜索定位当前章，图片面板能列出封面与插图。更改正文时保留出版方的章节名。
- UTF-8 和 GB18030 中文 TXT、中文路径、无标题文本、空行和含多种文字的长段落可读取。故意设置缺失字体后出现提示，可以恢复默认。损坏文件、加密书和固定版式文件给出错误信息。带脚本的测试书未执行外来脚本，未加载远程资源。
- [样书 PDF](sample.pdf) 为 A5、12 pt、14 页，改成 A4 后为 9 页，页面实际为 595.28 × 841.89 pt。第 9 页可以提取第三章的中文正文和“穿针引线的装订”。重新排版会重置页数及章节映射，检查保存前后的书籍、版本与校验值。取消保存保留当前版式。之前记录的意外覆盖触发来源未能独立复现，回归测试逐次限定保存目标，并检查换书后已导出文件的字节保持不变。
- 长篇中文 TXT 在快速预览下延后生成 PDF。正文 12 pt 时 315 页，18 pt 时 663 页，撤销后为 315 页。315 页文档首次显示时只挂载 2 个页面画布。该数字随窗口、滚动位置和缩放而变化。
- 统一排版设置上、下、左、右边距为 23、24、21、20 mm，装订增加 3 mm。调到 16 pt 立即导出，共 20 页，章首页为 2、7、12、16。实际正文左右边界约 24.08 和 19.68 mm。19 个正文页均验证了页眉、作者、页码和总页数，封面无页眉页脚。缩放 89% 到 108% 的两份 PDF 逐字节一致。保存模板后立即退出并重启，重选模板后分页及文字位置一致。
- 可视化和 HTML 源码分别添加文字后，预览及 [重新设计封面的 PDF](edited-sample.pdf) 均能读到修改。验证了系统关闭时取消放弃未保存内容、修改书名和作者、模板封面、上传图片封面、重开草稿和恢复原书。原始文件字节不变。
- 四种语言各自通过 1360 × 800 浅色、1024 × 700 深色的界面和菜单测试，检查控件溢出及顶栏重叠。另测了 6 种主题色和跟随系统。Windows 11 上直接读取应用窗口的 DWM 深色属性，浅色、深色、跟随系统和重启后恢复均通过。
- AI 助手在 Windows 解包版使用虚构密钥和模拟响应，9 项检查通过。验证对话请求格式、正文实际 CSS、批量应用后一次撤销与重做、连续追问、拒绝越界与越权字段、取消、敏感字段隔离，以及系统加密存取与清除。没有向 DeepSeek 发出真实请求，线上账户、费用、网络可达性和模型回答质量未实测。

## 首页复测（2026-12-29）

- Windows x64 打包版在 150% 缩放下实测[浅色空白首页](screenshots/start-light.png)和[深色首页及最近记录](screenshots/start.png)。检查了打开电子书、打开示例书、从最近记录重新打开、移除一条记录和清空记录。
- 231 次布局检查通过，覆盖四种界面语言、空记录及含长书名和长路径的五条记录。265 项单元测试通过。隔离副本成功预览并导出 14 页示例 PDF。
- 此次 Windows x64 安装包大小为 127,305,321 字节，SHA-256 为 `19f7be8ec22b8b275c16376907a3aa06c93f577c8ca7fa07b68c436426e4afc8`。未签名，未执行安装。

## Windows 顶栏复测（2026-12-29）

- Windows x64 解包版在 150% 缩放下实测。首页左上只保留一组图标和名称。对窗口截图取色，顶栏、正文和系统按钮背景的[浅色](screenshots/windows-light.png)均为 `#EDF0EF`，[深色](screenshots/windows-dark.png)均为 `#0F0F11`。空白区域命中系统拖动区，单按左 Alt 能打开应用菜单。
- 窗口最小值设置为 760 × 560，实测内容区域为 760 × 562。最大化、还原、深浅色切换、重启恢复、四种语言和 227 次布局检查通过。检查范围包括窗口按钮与工具栏、编辑弹窗的重叠。隔离副本成功预览并导出 14 页示例 PDF。
- 新版安装包位于 `release/TypePage-0.1.0-win-x64.exe`，大小为 127,304,601 字节，SHA-256 为 `817d1e4b0beea9e9a5f35a65cfadeb6271ed24f0906d400d78b467c881e6f285`。未签名，未执行安装。

## 批量转换和窗口拉伸

- Windows 解包版将 EPUB、MOBI、AZW3 和 TXT 混合导入，重复路径只添加一次。首次成功 4 本、失败 1 本。可筛选失败项，替换损坏的测试副本后仅重试该书。五份 PDF 均为 A4，四份中文书各 8 页，英文 TXT 为 1 页。检查了 16 pt 文字、英文 Arial 字体、封面开关和首尾章节。
- 预先保留同名文件后，新增两份文件分别自动编号为 (2) 和 (3)。取消和继续转换、关闭确认、退出均保留已有成品及原书，输出目录无残留临时文件。单书 14 pt，批量 15 pt，返回工作台后的单书 PDF 与进入批量前逐字节相同。
- 书库扫描识别 1,134 个文件，包含 566 本 EPUB 和 568 个说明 TXT。筛选后保留 566 本 EPUB。实测首屏仅挂载 19 行，可滚到队尾。行数随窗口高度变化。
- [批量转换](screenshots/batch.png) 和 [窄窗口设置](screenshots/batch-narrow.png) 均可用。最小窗口配置 760 × 560。
- 227 次布局检查通过，覆盖 740 × 500、768 × 1024、1920 × 1080、2560 × 720 和主要布局切换宽度。检查了首页、快速预览、PDF、编辑、查找替换、源码、封面、批量队列、批量预览和设置抽屉。切换四种语言后未检测到工具栏重叠或控件横向溢出。连续拉伸后仍停留在第 8 页，批量版式保持 17 pt。

### 批量排版预览

- [试排截图](screenshots/batch-preview.png) 和 [窄窗口试排](screenshots/preview-narrow.png)。任选 EPUB，切换封面与正文，在第 3 页放大后将字号从 12 pt 连续调到 17 pt 和 22 pt。页数从 14 变为 29，页码和手动缩放保留。返回队列后字号为原来的 12 pt。
- 切到损坏的 MOBI 后显示错误，无法应用。切回有效样本恢复正常。使用队列搜索和上一本、下一本切换。试排和应用本身未在目标目录写文件。
- 选择 A4、正文 16 pt、西文 Arial、隐藏封面。用 EPUB 和 TXT 核对版式后一次应用，撤销与重做均为一步。EPUB 导出 8 页、TXT 导出 1 页，与对应预览一致。未参与本轮试排的 AZW3 也使用同一版式，MOBI 和 AZW3 均导出 8 页。四份 PDF 已检查每页纸张、正文文字和实际字号。
- 从成品行再次打开 AZW3 试排并更改字号。应用后全部回到待转换状态，原有的四份 PDF 字节不变。
- 对真实书库筛选出的 566 本 EPUB，打开队尾书籍预览、检查选书菜单和返回时的滚动位置。仅试排，不重写整个书库。

## MOBI 和 AZW3

Windows 打包版在项目外的隔离副本中依次读取[五份原创样书](../tests/fixtures/README.md)，均取得正文、章节和封面，零警告。再用打包版逐本完成以下操作。

- 打开旧版 MOBI、带独立封面的 MOBI、MOBI 6 + KF8 合订版、SVG 流和 JPEG 资源两种 AZW3。每本均识别出 4 章、8 个小节、1 张封面及 4 张插图。点击第三章跳转成功。
- 搜索四章正文，编辑第一章，改为统一排版、正文 16 pt，立即导出。五份文件均为 17 页，预览和导出页数一致。每本都能提取到新增文字，四个章首短语按顺序各出现一次，确认合订版未重复输出两套正文。
- 直接测量 PDF 中文文字对象，每本有 2,672 个汉字的高度在 16 ± 0.2 pt 范围内。带图注的满宽图片曾导致整本书缩印到约 14.58 pt，现已取消以图片开头的段落的首行缩进。
- 重启后从最近打开恢复编辑草稿。尝试打开截断文件后原书仍可用，五本源文件在测试前后逐字节一致。见 [AZW3 导出界面](screenshots/kindle.png)。

五份测试输入均由 Calibre 在本机从原创 EPUB 生成。HUFF/CDIC 另用测试代码重新编码样书正文，验证解压字节、章节、元数据和目录一致性，未验证第三方原生 HUFF 图书。受 DRM 保护、固定版式或损坏的 Kindle 文件由测试数据验证拒绝路径。客户端不依赖 Calibre。

## 用户提供的书库

在项目外的独立客户端副本中批量打开 566 本 EPUB。全部读到章节、正文和封面，解析警告 0、失败 0。在单书工作台，示例书和 London 均预览并导出 14 页。

另用 Windows 解包版通过批量工作区将全部 566 本 EPUB 统一排为 A5，在隔离临时目录得到 566 份独立 PDF，成功 566 本，失败 0 本，共计 19,471 页。此次本机转换耗时约 174 秒，不含生成后的检查。逐份检查了 PDF 结束标记、重新打开、非零页数与首页 A5 尺寸，未逐页人工审阅。测试完成后清理输出。后续更新了窗口配色和提示位置，重新打包后复测混合队列和窗口布局。

在下列 4 本书上，对齐预览页数并读取 PDF 文本绘制对象，分别核对实际字体、字号和重排前后英文字母数量。两次导出均保持源文件不变。书库文件和导出的用户书籍未纳入 Git。

本机书库没有现成的 Kindle 文件，因此另用 Calibre 从这四本 EPUB 生成测试副本，在 Windows 打包版重复两次排版。下表的 PDF 页数及英文字母数与对应 EPUB 测试结果一致。

| 书籍与 Kindle 测试格式 | Georgia 12 pt | Arial 18 pt | 两版英文字母数 |
| --- | ---: | ---: | ---: |
| All about Desert Life · 合订 MOBI | 13 页 | 26 页 | 7,335 |
| Black Cat · MOBI 6 | 12 页 | 23 页 | 9,114 |
| Dinosaurs · AZW3 | 58 页 | 115 页 | 45,251 |
| The Eyes of Darkness · AZW3 | 489 页 | 1,014 页 | 386,730 |

## 复现

在项目根目录执行。常规构建与依赖安装见 [README](../README.md)。真实书路径只用作测试参数。

```powershell
npm test
npm run build:win
npm run test:e2e -- --no-build
npm run test:packaged -- "D:\english-e-reader"
$exe = "--exe=release/win-unpacked/TypePage.exe"
npm run test:packaged -- tests/fixtures/kindle
node tests/e2e/batch.mjs $exe
node tests/e2e/batch-preview.mjs $exe
node tests/e2e/batch-workspace.mjs "D:\english-e-reader" --preview $exe
node tests/e2e/batch-library.mjs "D:\english-e-reader" $exe
node tests/e2e/resize.mjs $exe
node tests/e2e/kindle.mjs $exe
node tests/e2e/appearance.mjs --native $exe
node tests/e2e/edit.mjs $exe
node tests/e2e/compatibility.mjs $exe
node tests/e2e/layout.mjs --immediate-quit $exe
node tests/e2e/assistant.mjs $exe
$files = @(Get-ChildItem -LiteralPath 'D:\english-e-reader' -Recurse -File -Filter '*.epub' | Where-Object { $_.BaseName -in 'All about Desert Life','Black Cat','Dinosaurs','The Eyes of Darkness' } | Select-Object -ExpandProperty FullName)
node tests/e2e/real.mjs @files $exe

# 可选。用本机 Calibre 制作英文测试副本，在本机临时目录验证
$convert = 'C:\Program Files\Calibre Zen\ebook-convert.exe'
$work = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
$copies = foreach ($file in $files) {
  $name = [IO.Path]::GetFileNameWithoutExtension($file)
  $ext = if ($name -in 'All about Desert Life','Black Cat') { 'mobi' } else { 'azw3' }
  $target = Join-Path $work.FullName "$name.$ext"
  $options = @()
  if ($name -eq 'All about Desert Life') { $options = @('--mobi-file-type=both') }
  if ($name -eq 'Black Cat') { $options = @('--mobi-file-type=old') }
  & $convert $file $target @options | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "转换失败 $name" }
  $target
}
node tests/e2e/real.mjs @copies $exe
```

### macOS 待验步骤

在装有 Node.js 的 Mac 上执行以下命令。分别在原生 Apple Silicon 和 Intel 机器运行。脚本按当前架构从 `release/mac-arm64` 或 `release/mac` 加载应用。

```sh
npm ci
npm test
npm run build:mac
npm run test:packaged
npm run test:packaged -- tests/fixtures/kindle
```

再挂载对应 DMG，检查应用图标、菜单、⌘ 快捷键、字体选择、Retina 缩放、关闭窗口后从 Dock 重开及导出 PDF。公开分发前另行配置 Developer ID 和公证。

## 实际截图

[原创应用图标](screenshots/icon.png) · [启动页](screenshots/start.png) · [深色工作台](screenshots/workbench.png) · [章节编辑](screenshots/source.png) · [封面](screenshots/cover.png) · [AI 助手模拟对话](screenshots/assistant.png) · [PDF 预览](screenshots/pdf.png)
