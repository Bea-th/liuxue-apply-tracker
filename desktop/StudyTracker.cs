using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Net.NetworkInformation;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.VisualBasic.ApplicationServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Liuxue Apply Tracker")]
[assembly: AssemblyProduct("Liuxue Apply Tracker")]
[assembly: AssemblyVersion("3.0.0.0")]

internal static class Program
{
    internal const string AppId="LiuxueApplyTracker.Desktop";
    internal static readonly string Root=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"..",".."));
    internal const int Port=5180;
    internal static string Home { get { return "http://127.0.0.1:"+Port; } }
    internal static readonly string DataDirectory=Path.Combine(Root,"data");
    internal static readonly string Profile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Liuxue Apply Tracker","WebView2");
    internal static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    internal static CoreWebView2Environment BrowserEnvironment;
    [STAThread] private static int Main(string[] args)
    {
        Native.SetCurrentProcessExplicitAppUserModelID(AppId);
        if(args.Length==2&&args[0]=="--shortcut-app-id"){ShortcutIdentity.Set(args[1],AppId);return 0;}
        if(args.Length==1&&args[0]=="--browser"){
            try{EnsureServer();External(Home);return 0;}catch(Exception ex){Failure(ex);return 1;}
        }
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        try{
            new TrackerApplication().Run(args);
            return 0;
        }catch(Exception ex){Failure(ex);return 1;}
    }
    internal static void Failure(Exception ex){
        MessageBox.Show("Liuxue Apply Tracker 无法打开。\n\n"+ex.Message+"\n\n也可在项目根目录执行 npm start，在浏览器打开。","Liuxue Apply Tracker",MessageBoxButtons.OK,MessageBoxIcon.Error);
    }
    internal static bool Ready(int timeout=800){
        try{
            var req=(HttpWebRequest)WebRequest.Create(Home+"/api/health");req.Proxy=null;req.AllowAutoRedirect=false;req.Timeout=timeout;req.ReadWriteTimeout=timeout;
            using(var response=req.GetResponse())using(var reader=new StreamReader(response.GetResponseStream())){
                var value=Json.Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
                return (string)value["service"]=="study-apply-tracker"&&Convert.ToInt32(value["version"])==3&&String.Equals(Path.GetFullPath((string)value["dataDirectory"]),DataDirectory,StringComparison.OrdinalIgnoreCase);
            }
        }catch{return false;}
    }
    internal static string FindNode(){
        foreach(string entry in (System.Environment.GetEnvironmentVariable("PATH")??"").Split(';')){
            string directory=entry.Trim().Trim('"');
            try{
                if(!Path.IsPathRooted(directory))continue;
                string p=Path.Combine(directory,"node.exe");
                if(File.Exists(p))return p;
            }catch(ArgumentException){}
        }
        throw new FileNotFoundException("未找到 Node.js，请确保 node.exe 已加入 PATH。");
    }
    internal static bool PortAvailable(){
        // Check the listener table first: on Windows an IPv4 bind can coexist with
        // an existing IPv6 dual-stack wildcard listener, so bind alone is not enough.
        foreach(var endpoint in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()){
            if(endpoint.Port==Port&&!endpoint.Address.Equals(IPAddress.IPv6Loopback))return false;
        }
        // IPv6-only ::1 is separate from this app's fixed IPv4 loopback endpoint.
        // The exclusive bind also catches reserved/bound IPv4 ports without a connect retry.
        // Release the probe before starting Node; never probe-bind while Node is starting.
        using(var socket=new Socket(AddressFamily.InterNetwork,SocketType.Stream,ProtocolType.Tcp)){
            socket.ExclusiveAddressUse=true;
            try{socket.Bind(new IPEndPoint(IPAddress.Any,Port));return true;}
            catch(SocketException ex){
                if(ex.SocketErrorCode==SocketError.AddressAlreadyInUse||ex.SocketErrorCode==SocketError.AccessDenied)return false;
                throw;
            }
        }
    }
    internal static void EnsureServer(){
        using(var mutex=new Mutex(false,"Local\\StudyTracker.Server."+Port)){
            bool locked=false;
            try{
                try{locked=mutex.WaitOne(20000);}catch(AbandonedMutexException){locked=true;}
                if(!locked)throw new Exception("另一个启动过程尚未完成，请稍后重试。");
                if(!PortAvailable()){
                    if(Ready())return;
                    throw new Exception(Port+" 端口被其他服务或旧服务占用。请关闭原来的启动窗口后重试。");
                }
                var info=new ProcessStartInfo(FindNode(),"\""+Path.Combine(Root,"server.js")+"\""){
                    WorkingDirectory=Root,UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden
                };
                info.EnvironmentVariables["PORT"]=Port.ToString();
                info.EnvironmentVariables["TRACKER_NO_OPEN"]="1";
                info.EnvironmentVariables["TRACKER_DATA_DIR"]=DataDirectory;
                var startedServer=Process.Start(info);
                for(int i=0;i<80;i++){
                    if(Ready(150))return;
                    if(startedServer.HasExited)throw new Exception("本地服务启动失败，请确认已在项目根目录执行 npm ci。");
                    Thread.Sleep(50);
                }
                throw new Exception("本地服务启动超时。");
            }finally{if(locked)mutex.ReleaseMutex();}
        }
    }
    internal static bool IsLocal(string url){Uri u;return Uri.TryCreate(url,UriKind.Absolute,out u)&&u.Scheme=="http"&&(u.Host=="127.0.0.1"||u.Host=="localhost")&&u.Port==Port&&u.UserInfo=="";}
    internal static void External(string url){Uri u;if(Uri.TryCreate(url,UriKind.Absolute,out u)&&(u.Scheme=="http"||u.Scheme=="https"||u.Scheme=="mailto"))Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}
}

internal sealed class TrackerApplication:WindowsFormsApplicationBase
{
    internal TrackerApplication(){IsSingleInstance=true;ShutdownStyle=ShutdownMode.AfterMainFormCloses;}
    protected override void OnCreateMainForm(){MainForm=new TrackerWindow();}
    protected override void OnStartupNextInstance(StartupNextInstanceEventArgs e){base.OnStartupNextInstance(e);if(MainForm.WindowState==FormWindowState.Minimized)MainForm.WindowState=FormWindowState.Normal;MainForm.Show();MainForm.Activate();}
}

internal sealed class TrackerWindow:Form
{
    private WebView2 browser;
    private Label status;
    private bool closing,checkingClose;
    internal TrackerWindow(){
        Text="Liuxue Apply Tracker";
        AutoScaleMode=AutoScaleMode.Dpi;StartPosition=FormStartPosition.CenterScreen;
        Size area=Screen.PrimaryScreen.WorkingArea.Size;
        Size=new Size(Math.Min(1500,area.Width),Math.Min(1000,area.Height));MinimumSize=new Size(880,620);
        var strip=new ToolStrip{Enabled=false,GripStyle=ToolStripGripStyle.Hidden,Dock=DockStyle.Top,BackColor=Color.White,Padding=new Padding(6,4,6,4)};
        var reload=new ToolStripButton("刷新");var external=new ToolStripButton("在浏览器打开");
        reload.Click+=async(s,e)=>{if(await SaveBeforeLeaving("刷新页面"))browser.Reload();};
        external.Click+=async(s,e)=>{if(await SaveBeforeLeaving("打开浏览器"))Program.External(Program.Home);};
        strip.Items.AddRange(new ToolStripItem[]{reload,new ToolStripSeparator(),external});
        status=new Label{Text="正在打开留学申请资料…",Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleCenter,Font=new Font("Microsoft YaHei UI",14)};
        browser=new WebView2{Dock=DockStyle.Fill};Controls.Add(browser);Controls.Add(status);Controls.Add(strip);
        Shown+=async(s,e)=>{await Initialize();if(!IsDisposed&&!Disposing)strip.Enabled=true;};
        FormClosing+=async(s,e)=>{
            if(closing||browser.CoreWebView2==null)return;
            e.Cancel=true;if(checkingClose)return;checkingClose=true;
            bool ok=await SaveBeforeLeaving();checkingClose=false;
            if(ok){closing=true;Close();}
        };
        FormClosed+=(s,e)=>{browser.Dispose();};
    }
    private async Task<bool> SaveBeforeLeaving(string action="关闭窗口"){
        if(browser.CoreWebView2==null)return true;
        try{
            await browser.ExecuteScriptAsync("window.__trackerClose=null;(window.trackerDesktop?window.trackerDesktop.prepareToClose():Promise.resolve(true)).then(ok=>window.__trackerClose=ok).catch(()=>window.__trackerClose=false);");
            for(int i=0;i<80;i++){
                string value=await browser.ExecuteScriptAsync("window.__trackerClose");
                if(value=="true")return true;if(value=="false")break;await Task.Delay(100);
            }
        }catch{}
        string consequence=action=="打开浏览器"?"浏览器暂时无法看到这些未保存的修改。":"继续会放弃本窗口中尚未保存的修改。";
        return MessageBox.Show("还有内容未能保存。"+consequence+"\n\n是否仍要"+action+"？选择“否”可返回页面重试或导出备份。","尚有未保存的资料",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes;
    }
    private async Task Initialize(){
        try{
            // Backend startup and WebView2 creation are independent; observe both before navigating.
            Task backend=Task.Run(()=>{Program.EnsureServer();});
            Task webView=InitializeBrowser();
            await Task.WhenAll(backend,webView);
            if(IsDisposed||Disposing)return;
            browser.CoreWebView2.Settings.IsPasswordAutosaveEnabled=false;browser.CoreWebView2.Settings.IsGeneralAutofillEnabled=false;
            browser.CoreWebView2.NavigationStarting+=(s,e)=>{if(e.Uri=="about:blank"||Program.IsLocal(e.Uri))return;e.Cancel=true;Program.External(e.Uri);};
            browser.CoreWebView2.NewWindowRequested+=(s,e)=>{e.Handled=true;Program.External(e.Uri);};
            browser.NavigationCompleted+=(s,e)=>{
                if(!e.IsSuccess){status.Text="页面未能打开，请点击刷新。";status.Visible=true;return;}
                status.Visible=false;
            };
            browser.Source=new Uri(Program.Home);
        }catch(Exception ex){if(IsDisposed||Disposing)return;Program.Failure(ex);closing=true;Close();}
    }
    private async Task InitializeBrowser(){
        Program.BrowserEnvironment=await CoreWebView2Environment.CreateAsync(null,Program.Profile);
        if(IsDisposed||Disposing)return;
        await browser.EnsureCoreWebView2Async(Program.BrowserEnvironment);
    }
}
