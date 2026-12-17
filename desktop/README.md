# Windows 独立窗口（可选）

Liuxue Apply Tracker 使用 WinForms 和 Microsoft Edge WebView2 显示本地网页。仅使用浏览器时，在项目根目录运行 `npm ci` 和 `npm start` 即可，无需构建此目录。

## 构建与启动

需要 Windows x64、.NET Framework 4.8、Microsoft Edge WebView2 Runtime 和 PowerShell。请确保系统能通过 PATH 找到 `node.exe`。在项目根目录打开 PowerShell，执行以下命令。

```powershell
npm ci
.\desktop\build.ps1
& '.\desktop\bin\Liuxue Apply Tracker.exe'
```

首次构建从 NuGet 下载固定版本的 Microsoft.Web.WebView2 到 `desktop/.packages/`，校验 SHA-256 后提取所需组件及许可证。离线构建时可提前把 `Microsoft.Web.WebView2.1.0.4191.47.nupkg` 放到该缓存目录。编译结果保存在 `desktop/bin/`，请保留它在项目中的相对位置。

如需快捷方式，构建完成后在项目根目录执行 `.\desktop\install-shortcut.ps1`。脚本会创建名为 **Liuxue Apply Tracker** 的桌面快捷方式。若同名快捷方式指向其他程序，脚本会停止。

## 数据与端口

独立窗口使用 `http://127.0.0.1:5180` 和本项目的 `data/` 目录。如果服务尚未启动，程序会在后台启动 Node.js。复用已有服务前会检查服务标识、版本和数据目录，端口被其他程序占用时会提示。

点击窗口顶部的“在浏览器打开”可使用同一份本地数据。关闭窗口后服务会继续运行，供浏览器使用。若要自定义端口或数据目录，请单独使用浏览器模式。不要将运行生成的个人数据、备份、快捷方式、缓存或编译产物提交到仓库。
