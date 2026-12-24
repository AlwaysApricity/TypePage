# 测试文件（fixtures）

`generated/` 存放由 `scripts/make-fixtures.mjs` 生成的 EPUB 与 TXT，Git 忽略该目录。脚本固定 ZIP 条目顺序、mtime（2026-01-01 00:00:00 本地时间）、压缩级别和文本内容，重复运行产物逐字节一致。

示例书 `resources/sample/typepage-sample.epub` 由 `scripts/build-sample.mjs` 生成，不在本目录，也不登记在 `manifest.json` 中。

## Kindle 样书

`kindle/` 中的 5 本书由 Calibre 9.18.0 在本机从原创示例书《纸上小记》转换而来，均未加密。每本书的目录含 4 章和 8 个小节，正文含 4 幅插图。仓库直接保存这些文件，日常测试和应用运行均无需安装 Calibre。

| 文件 | 格式及验证重点 |
| --- | --- |
| `sample-old.mobi` | 旧版 MOBI 6，章前封面页和 JPEG 插图 |
| `sample-cover.mobi` | MOBI 6，EXTH 元数据指定封面与缩略图 |
| `sample-both.mobi` | 同一文件包含 MOBI 6 与 KF8 两套内容，应避免重复阅读正文 |
| `sample.azw3` | KF8，章前封面与 SVG 插图位于文档流中 |
| `sample-raster.azw3` | 从 `sample-cover.mobi` 转为 KF8，JPEG 插图、封面与缩略图分开存放 |

更新样书时在项目根目录运行 `node scripts/make-kindle-fixtures.mjs`。若脚本未找到 Calibre，可将环境变量 `EBOOK_CONVERT` 指向 `ebook-convert` 可执行文件。此命令会替换上述 5 个文件。Calibre 会生成新的标识符、时间戳和资源顺序，请按内容和结构验证，避免依赖固定的图片编号或文件哈希。

## 重新生成 EPUB 与 TXT

在项目根目录执行：

```powershell
node scripts/make-fixtures.mjs
```

脚本每次会清空并重建 `tests/fixtures/generated/`，写出 19 个测试文件和 `manifest.json`，并执行内置自检（zip 条目顺序与 mimetype 存储方式、关键内容、解压失败场景、编码回读、行长与汉字数等）。自检失败时以非零状态退出。

## manifest.json 格式

顶层是数组，每个元素对应一个生成文件：

```json
{ "file": "epub3-nav.epub", "kind": "epub", "purpose": "…", "expect": "ok" }
```

- `kind`：`epub` 或 `txt`。
- `expect`：`ok`，或 `src/main/books/errors.ts` 中的错误码（`UNSUPPORTED_FORMAT` / `CORRUPT` / `DRM` / `FIXED_LAYOUT` / `TOO_LARGE` / `EMPTY`）。
- `manifest.json` 自身不登记。

## 文件清单与预期结果

| 文件 | 类型 | expect | 用途 |
| --- | --- | --- | --- |
| `epub3-nav.epub` | epub | `ok` | EPUB 3 综合书。封面图用 `properties="cover-image"` 声明并有封面页；6 章、两级 `nav.xhtml` 目录（章 → 节）；含 `blockquote`、内联 `style="font-size: 16pt"`、`images/fig1.svg` 与 `appendix/fig1.svg` 两张同名不同图的插图；`text/第三章 空格/ch3.xhtml` 位于含中文与空格的子目录（OPF 与 nav 中做百分号编码）；有章内锚点 `#note`、跨章链接 `ch2.xhtml#sec2`；6 章都带重复的 `id="note"`；6 章都引用 `styles/book.css`（含 `body`、`html`、`:root`、`.title` 与背景图 `url(../images/fig1.svg)`）。 |
| `epub2-ncx.epub` | epub | `ok` | EPUB 2（OPF 2.0）。`<meta name="cover" content="cover-img"/>` 与 `guide` 的 cover 引用；`toc.ncx` 两级目录（4 章 × 2 节，共 12 个 `navPoint`）；章节命名为 `chapter1.html`…`chapter4.html`；含引用、内联字号与一张插图。 |
| `no-toc.epub` | epub | `ok` | 没有 nav 也没有 NCX 的 EPUB 3；3 章正文各有 `h1` 与两个 `h2`，用于验证缺失导航时按标题与章节顺序生成目录。 |
| `hostile.epub` | epub | `ok` | 第一章是正常正文 + 本地图片 `images/ok.svg`；第二章含 `<script>`（含远程脚本）、`onclick`/`onmouseover`/`onerror`、`<iframe>`、`<object>`、`<embed>`、`<form>`、`<a href="javascript:alert(1)">`、远程图片 `https://example.com/a.png`、远程样式表 `https://example.com/a.css`、带 `<script>` 的内联 `<svg>`；`styles/hostile.css` 含 `@import url(https://example.com/x.css);`、`expression(...)`、`behavior: url(...)`。用于验证内容清洗与外部请求隔离：解析应成功，危险内容被移除，正常内容保留。 |
| `broken.epub` | epub | `CORRUPT` | 把 `epub3-nav.epub` 的字节从中间截断并追加乱码，解压必然失败。 |
| `drm.epub` | epub | `DRM` | 合法 zip，含 `META-INF/encryption.xml`（带 `EncryptedData`）与 `META-INF/rights.xml`，其余书籍结构完整。 |
| `fixed-layout.epub` | epub | `FIXED_LAYOUT` | OPF 中 `<meta property="rendition:layout">pre-paginated</meta>`，章节 `<head>` 带 `<meta name="viewport" content="width=800, height=1200"/>`。 |
| `not-a-book.epub` | epub | `CORRUPT` | 合法 zip，包含 `mimetype` 与 OPF 等条目，但没有 `META-INF/container.xml`。 |
| `not-a-zip.epub` | epub | `UNSUPPORTED_FORMAT` | 纯文本字节，不以 `PK` 开头，不是 zip。 |
| `utf8.txt` | txt | `ok` | UTF-8 无 BOM；含「序言」「第一卷」「第一章」「Chapter 1」「第十二章」等标题与中英混排段落。 |
| `utf8-bom.txt` | txt | `ok` | 带 UTF-8 BOM（`EF BB BF`）的短文。 |
| `gb18030.txt` | txt | `ok` | GB18030 编码，含「序言」「第一章」「Chapter 2」「第二章」等标题与少量英文。 |
| `gb18030-short.txt` | txt | `ok` | 只有两个汉字「灯下」的极短 GB18030 文件（4 字节），用于验证编码探测不确定时的提示与手动选择。 |
| `utf16le.txt` | txt | `ok` | 带 UTF-16LE BOM（`FF FE`）的文本，含「序言」「第一章」与两段正文。 |
| `no-heading.txt` | txt | `ok` | 没有任何章节标题；含空行、超长段落、短段落与中英文数字混排，应按单篇文档展示。 |
| `mixed.txt` | txt | `ok` | 9 个段落、每段 5–6 句，硬换行为每行约 35 字（段末行除外），段落之间空行分隔，中英文数字混排；用于验证「段落整理」。 |
| `long.txt` | txt | `ok` | 约 15 万汉字（150,122 汉字，约 49.6 万字节）、12 章标题（第一章…第十二章），由固定句库确定性拼接；用于 12pt → 18pt 重新分页、撤销与响应性测试。 |
| `中文 书名 测试（带空格）.epub` | epub | `ok` | `epub3-nav.epub` 的逐字节副本，文件名含中文、全角括号与空格。 |
| `长文件名测试…测试.epub` | epub | `ok` | `epub3-nav.epub` 的逐字节副本，文件名为「长文件名」+ 50 个「测试」+ `.epub`，共 109 个字符；完整文件名见生成目录或 `manifest.json`。 |

## 生成约定

- 所有 EPUB（除故意损坏的 `broken.epub`、纯文本的 `not-a-zip.epub`）第一个 zip 条目都是 `mimetype`（内容 `application/epub+zip`、存储不压缩、无 extra field），紧随其后是 `META-INF/container.xml`，然后是 OPF、导航文档、正文、样式与图片。
- 所有 SVG 插图只使用基础图形，不引用外部资源；所有文字均为原创。
- 中文与空格目录条目在 zip 内存放真实名称（如 `OEBPS/text/第三章 空格/ch3.xhtml`），OPF/nav 中的 `href` 做百分号编码（`text/%E7%AC%AC%E4%B8%89%E7%AB%A0%20%E7%A9%BA%E6%A0%BC/ch3.xhtml`）。
