// server.js -- 本机运行的小服务器（不上线）
const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = Number(process.env.PORT || 5180);
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) throw new Error("PORT 必须是 0 到 65535 之间的整数");
const HOST = "127.0.0.1"; // 只监听本机，局域网/外网都访问不到

const DATA_DIR = process.env.TRACKER_DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "data.json");
const BAK_FILE = path.join(DATA_DIR, "data.json.bak");
const TMP_FILE = path.join(DATA_DIR, "data.json.tmp");

app.use(express.json({ limit: "50mb" }));
app.get('/api/health', (req, res) => res.json({service:'study-apply-tracker',version:3,dataDirectory:path.resolve(DATA_DIR)}));
function readData() {
  try { return fs.readFileSync(DATA_FILE); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function revision(contents) { return '"' + (contents === null ? 'empty' : crypto.createHash('sha256').update(contents).digest('hex')) + '"'; }
function matchesRevision(header, current) {
  return !!header && header.split(',').some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === current);
}

// 读取数据：文件不存在则返回 null（前端会初始化空白看板）
app.get("/api/data", (req, res) => {
  try {
    // Read the actual file on every request so external edits are never hidden by a cache.
    // Use the same bytes for the revision and body, even if the file changes during the response.
    const contents = readData();
    const current = revision(contents);
    res.set('ETag',current).set('Cache-Control','no-store');
    if (matchesRevision(req.get('If-None-Match'), current)) return res.status(304).end();
    res.type("application/json").send(contents === null ? 'null' : contents);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

// 写入数据：原子写入（先写临时文件再改名），并先备份上一份
function writeData(req, res) {
  try {
    const data = req.body;
    if (!data || !Array.isArray(data.countries)) {
      return res.status(400).json({ error: "数据格式不正确：缺少 countries 数组" });
    }
    if (req.get('If-Match') !== revision(readData())) {
      return res.status(409).json({error:'另一个窗口已保存了新内容，请先导出当前备份，再刷新同步。'});
    }
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DATA_FILE)) {
      try {
        fs.copyFileSync(DATA_FILE, BAK_FILE);
      } catch (_) {}
    }
    const serialized = JSON.stringify(data, null, 2);
    const nextRevision = revision(serialized);
    fs.writeFileSync(TMP_FILE, serialized, "utf8");
    fs.renameSync(TMP_FILE, DATA_FILE);
    res.set('ETag',nextRevision).json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
}

app.put("/api/data", writeData);
app.post("/api/data", writeData); // 供页面关闭时 sendBeacon 兜底保存

// 提供前端静态页面（public/index.html）
app.use(express.static(path.join(__dirname, "public")));

const server = app.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${server.address().port}`;
  console.log("\n  ▶ 留学申请进度追踪 已启动");
  console.log("  ▶ 在浏览器打开： " + url);
  console.log("  ▶ 数据文件： " + DATA_FILE);
  console.log("  ▶ 停止：在此终端按 Ctrl + C\n");
  if (process.env.TRACKER_NO_OPEN !== "1") openBrowser(url);
});

// 尽量自动打开默认浏览器（失败也不影响，手动打开上面的网址即可）
function openBrowser(url) {
  try {
    const { exec } = require("child_process");
    const cmd =
      process.platform === "win32"
        ? `start "" "${url}"`
        : process.platform === "darwin"
          ? `open "${url}"`
          : `xdg-open "${url}"`;
    exec(cmd, () => {});
  } catch (_) {}
}
