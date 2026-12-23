# TypePage 0.1.0 验收记录

2026-12-24 在 Windows x64 上执行。环境为 Node.js 24.18.0、Electron 45.8.2。端到端脚本使用隔离的临时用户配置，不修改日常工作区的书架、密钥或模板。

| 平台 | 构建 | 运行 | 签名 |
| --- | --- | --- | --- |
| Windows x64 | 已生成 NSIS 安装程序及解包目录 | Electron 构建产物、解包版、复制到项目外的独立副本均已实测 | 未签名 |
| macOS Apple Silicon | 已配置 arm64 DMG，未构建 | 未实测 | 未签名、未公证 |
| macOS Intel | 已配置 x64 DMG，未构建 | 未实测 | 未签名、未公证 |

Windows 安装包在 `release/TypePage-0.1.0-win-x64.exe`，本次文件大小 127,262,943 字节，SHA-256 为 `80c6f153d52e4d72026007eced2cb4f91517396d1f1319bf631eaaf64433e868`。安装包内主程序、app.asar、图标与示例书均与解包版逐字节一致。未在用户系统上执行安装、卸载或更改快捷方式。直接运行 `release/win-unpacked/TypePage.exe` 时需保留整个目录。

## 实际结果

- 类型检查、构建及 8 个测试文件中的 166 项单元测试通过。主流程 44/44，通过后没有未处理的页面异常或意外网络请求。
- [内置 EPUB](../resources/sample/typepage-sample.epub) 含 4 章、层级目录、引用、行内字号和位于不同目录的同名插图。预览可按目录和页码跳转，按关键字搜索定位当前章，图片面板能列出封面与插图。更改正文时保留出版方的章节名。
- UTF-8 和 GB18030 中文 TXT、中文路径、无标题文本、空行和含多种文字的长段落可读取。故意设置缺失字体后出现提示，可以恢复默认。损坏文件、加密书和固定版式文件给出错误信息。带脚本的测试书未执行外来脚本，未加载远程资源。
- [样书 PDF](sample.pdf) 为 A5、12 pt、14 页，改成 A4 后为 9 页，页面实际为 595.28 × 841.89 pt。第 9 页可以提取第三章的中文正文和“穿针引线的装订”。重新排版会重置页数及章节映射，检查保存前后的书籍、版本与校验值。取消保存保留当前版式。之前记录的意外覆盖触发来源未能独立复现，回归测试逐次限定保存目标，并检查换书后已导出文件的字节保持不变。
- 长篇中文 TXT 在快速预览下延后生成 PDF。正文 12 pt 时 315 页，18 pt 时 663 页，撤销后为 315 页。315 页文档首次显示时只挂载 2 个页面画布。该数字随窗口、滚动位置和缩放而变化。
- 统一排版设置上、下、左、右边距为 23、24、21、20 mm，装订增加 3 mm。调到 16 pt 立即导出，共 20 页，章首页为 2、7、12、16。实际正文左右边界约 24.08 和 19.68 mm。19 个正文页均验证了页眉、作者、页码和总页数，封面无页眉页脚。缩放 89% 到 108% 的两份 PDF 逐字节一致。保存模板后立即退出并重启，重选模板后分页及文字位置一致。
- 可视化和 HTML 源码分别添加文字后，预览及 [重新设计封面的 PDF](edited-sample.pdf) 均能读到修改。验证了系统关闭时取消放弃未保存内容、修改书名和作者、模板封面、上传图片封面、重开草稿和恢复原书。原始文件字节不变。
- 四种语言各自通过 1360 × 800 浅色、1024 × 700 深色的界面和菜单测试，检查控件溢出及顶栏重叠。另测了 6 种主题色和跟随系统。
- AI 助手在 Windows 解包版使用虚构密钥和模拟响应，9 项检查通过。验证对话请求格式、正文实际 CSS、批量应用后一次撤销与重做、连续追问、拒绝越界与越权字段、取消、敏感字段隔离，以及系统加密存取与清除。没有向 DeepSeek 发出真实请求，线上账户、费用、网络可达性和模型回答质量未实测。

## 用户提供的书库

在项目外的独立客户端副本中批量打开 566 本 EPUB。全部读到章节、正文和封面，解析警告 0、失败 0。完整导出另行抽测，未逐页审阅全部书籍。示例书和 London 均预览并导出 14 页。

在下列 4 本书上，对齐预览页数并读取 PDF 文本绘制对象，分别核对实际字体、字号和重排前后英文字母数量。两次导出均保持源文件不变。书库文件和导出的用户书籍未纳入 Git。

| 书籍 | Georgia 12 pt | Arial 18 pt | 两版英文字母数 |
| --- | ---: | ---: | ---: |
| All about Desert Life | 13 页 | 26 页 | 7,335 |
| Black Cat | 12 页 | 23 页 | 9,114 |
| Dinosaurs | 58 页 | 115 页 | 45,251 |
| The Eyes of Darkness | 489 页 | 1,014 页 | 386,730 |

## 复现

在项目根目录执行。常规构建与依赖安装见 [README](../README.md)。真实书路径只用作测试参数。

```powershell
npm test
npm run build:win
npm run test:e2e -- --no-build
npm run test:packaged -- "D:\english-e-reader"
$exe = "--exe=release/win-unpacked/TypePage.exe"
node tests/e2e/appearance.mjs $exe
node tests/e2e/edit.mjs $exe
node tests/e2e/compatibility.mjs $exe
node tests/e2e/layout.mjs --immediate-quit $exe
node tests/e2e/assistant.mjs $exe
$files = @(Get-ChildItem -LiteralPath 'D:\english-e-reader' -Recurse -File -Filter '*.epub' | Where-Object { $_.BaseName -in 'All about Desert Life','Black Cat','Dinosaurs','The Eyes of Darkness' } | Select-Object -ExpandProperty FullName)
node tests/e2e/real.mjs @files $exe
```

### macOS 待验步骤

在装有 Node.js 的 Mac 上执行以下命令。分别在原生 Apple Silicon 和 Intel 机器运行。脚本按当前架构从 `release/mac-arm64` 或 `release/mac` 加载应用。

```sh
npm ci
npm test
npm run build:mac
npm run test:packaged
```

再挂载对应 DMG，检查应用图标、菜单、⌘ 快捷键、字体选择、Retina 缩放、关闭窗口后从 Dock 重开及导出 PDF。公开分发前另行配置 Developer ID 和公证。

## 实际截图

[原创应用图标](screenshots/icon.png) · [启动页](screenshots/start.png) · [深色工作台](screenshots/workbench.png) · [章节编辑](screenshots/source.png) · [封面](screenshots/cover.png) · [AI 助手模拟对话](screenshots/assistant.png) · [PDF 预览](screenshots/pdf.png)
