# Liuxue Apply Tracker

**English** · [简体中文](#留学申请进度追踪)

A local web app for comparing study abroad programs and tracking applications. Keep a shortlist on the **Board**, then use the **Checklist** to see which schools you’ve applied to and which recommendation letters are still outstanding.

The app opens with a **blank workspace**. The interface is in Simplified Chinese. You can use it in a browser or in an optional Windows desktop window. No sign-up or database setup is required.

## Quick start

Install Node.js with npm. Download and extract this repository, or clone it with Git. Open a terminal in the folder containing `package.json` and run

```sh
npm ci
npm start
```

Open [http://127.0.0.1:5180](http://127.0.0.1:5180) if the browser doesn’t open automatically. Keep the terminal running while you use the app. Press `Ctrl+C` to stop the server.

1. Select **添加国家** (Add country or region) and enter a name, code, and region.
2. Open the country card, select **添加学校** (Add school), then expand the school and select **添加专业** (Add program).
3. Click a program to edit its details on the left. Open **学校资料** (School details) on the right to compare shared requirements with the program’s own requirements.

For a standalone window, follow the [Windows setup guide](desktop/README.md) (in Chinese). Both windows use the same local data. The app needs its Node.js server to read and save records, so opening the HTML file directly or serving it through GitHub Pages won’t run the full app.

## From shortlist to decisions

| What you want to do | Where to do it |
| --- | --- |
| Compare programs | Use the **Board (看板)** to search, filter, drag items into priority order, and highlight favorites. Record deadlines, fees, duration, and program links. |
| Collect requirements | Save shared notes under **学校资料**, write your own steps in **How to apply**, and keep portal and funding links in **Link Lists**. Notes support pasted tables and resizable screenshots. |
| Review applications | The **Checklist (清单)** groups schools by country. Collapse all groups and reopen one country, or filter the whole list by school status. |
| Follow up with recommenders | Expand **推荐信** next to a school to see the people and submission status for each application. The school total counts submitted letters against all recorded letters for those applications. |
| Find a portal login | Open **申请账户** in the checklist to organize accounts, copy a login ID, or reveal a saved password. |

**School and program statuses are independent.** Each can be marked Not submitted, Submitted, Admitted, or Not admitted. If you shortlist three programs at one school but apply to only one, mark that program as Submitted. Only that program appears in the recommendation panel. It stays visible after a decision. Changing it back to Not submitted hides its recommendation records without deleting them.

## Local data and backups

- The server listens on `127.0.0.1`. Changes are saved automatically to `data/data.json`. The previous save is kept in `data/data.json.bak`.
- **Saved passwords are stored in plain text.** Exports include accounts, notes, and screenshots. Keep these files private. Git ignore rules do not apply to files uploaded manually.
- Use **导出备份** to export a backup before using **导入备份** to replace your current records. If two windows make conflicting edits, export the unsaved changes before refreshing.
- Screenshots are embedded in the data file. The limit is 20 MB per image and 50 MB per save request.

## Development

The frontend uses HTML, CSS, and vanilla JavaScript. Node.js and Express serve the app and handle local JSON storage. Run `npm test` for the frontend and API regression tests. The tests use synthetic records and an isolated data directory.

In browser mode, set `PORT` to change the port, `TRACKER_DATA_DIR` to choose a data directory, or `TRACKER_NO_OPEN=1` to skip launching a browser. The Windows launcher uses port 5180 and the project’s `data/` directory.

[MIT license](LICENSE) · [Bundled font licenses](public/fonts/README.md)

---

# 留学申请进度追踪

[English](#liuxue-apply-tracker) · **简体中文**

选校时，用**看板**并排查看学校的通用要求和各专业的具体条件。开始递交申请后，切到**清单**，就能看到哪些学校已经申请、哪些推荐信还需要跟进。

首次打开是**空白模板**，没有预设国家、学校或专业。界面为简体中文，可在浏览器或 Windows 独立窗口中使用，无需注册或配置数据库。

## 快速开始

安装包含 npm 的 Node.js。下载并解压仓库，或用 Git 克隆项目。在包含 `package.json` 的目录打开终端，执行以下命令。

```sh
npm ci
npm start
```

如果浏览器没有自动打开，请访问 [http://127.0.0.1:5180](http://127.0.0.1:5180)。使用期间保持终端运行，结束时按 `Ctrl+C` 停止服务。

1. 点击右上角的 **添加国家**，填写国家或地区的名称、代码和所在区域。
2. 打开国家卡片，点击 **添加学校**。展开学校后，点击 **添加专业**。
3. 点击专业，在左栏填写项目详情。再打开右栏的 **学校资料**，就能对照查看学校通用要求和专业要求。

如需独立窗口，请参阅 [Windows 安装与启动说明](desktop/README.md)。独立窗口和浏览器共用同一份本地资料。完整应用需要 Node.js 服务来读写数据，直接双击 HTML 文件或使用 GitHub Pages 托管静态页面都无法运行全部功能。

## 从选校到跟进结果

| 想做什么 | 在哪里操作 |
| --- | --- |
| 比较候选专业 | 在 **看板** 中搜索、筛选、拖动排序，用颜色标出重点，记录截止轮次、费用、学制和项目链接。 |
| 整理申请要求 | 在 **学校资料** 记录通用要求，用 **How to apply** 自由编写申请步骤，在 **Link Lists** 收藏网申入口、奖学金等页面。笔记可以粘贴表格和截图，图片大小可调。 |
| 查看申请进度 | **清单** 按国家分组列出学校。可以全部收起后单独展开一个国家，也可以按学校状态筛选。 |
| 跟进推荐信 | 点击学校旁的 **推荐信**，按专业查看推荐人和每封信的提交情况。学校行的进度显示已提交封数和已登记总封数。 |
| 查找登录信息 | 在清单中打开 **申请账户**，集中整理不同平台的账户，复制登录名或查看已保存的密码。 |

**学校和专业的状态独立记录**，都可以选择未提交、已提交、已录取或未录取。比如，同一所学校收藏了三个专业，最后只申请了一个。在看板中把这个专业标为已提交，清单的推荐信区域就只显示它。收到录取或拒绝结果后仍会显示。若改回未提交，已有推荐人记录会隐藏，之后可以恢复显示。

## 本地数据与备份

- 服务只监听本机地址 `127.0.0.1`。修改自动保存到 `data/data.json`，上一次保存的副本在 `data/data.json.bak`。
- **已保存的密码以明文存储。** 导出的备份包含账户、笔记和截图，请妥善保管。通过网页手动上传文件时，Git 忽略规则不会生效。
- **导入备份** 会替换现有资料，建议先用 **导出备份** 留存当前版本。若两个窗口同时编辑产生冲突，请先导出当前窗口中尚未保存的内容，再刷新核对。
- 截图随数据一起保存。单张图片上限为 20 MB，单次保存请求上限为 50 MB。

## 开发与测试

前端使用 HTML、CSS 和原生 JavaScript。Node.js 与 Express 提供本地服务，数据以 JSON 文件保存。运行 `npm test` 可以执行前端和 API 回归测试，测试使用虚构记录和独立的数据目录。

浏览器模式下可用 `PORT` 修改端口，用 `TRACKER_DATA_DIR` 指定数据目录，用 `TRACKER_NO_OPEN=1` 关闭自动打开浏览器的行为。Windows 独立窗口使用 5180 端口和项目内的 `data/` 目录。

[MIT 许可](LICENSE) · [随附字体许可](public/fonts/README.md)
