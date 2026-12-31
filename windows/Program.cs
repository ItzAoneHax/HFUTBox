using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace HFUTBox;

internal static class Program
{
    [STAThread]
    static void Main()
    {
        ApplicationConfiguration.Initialize();
#if SMOKE
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, ex) => Desktop.RecordSmokeFailure(ex.Exception);
        using var instance = new Mutex(true, @"Local\HFUTBox.Desktop.Smoke", out bool first);
        if (!first) return;
#else
        using var instance = new Mutex(true, @"Local\HFUTBox.Desktop", out bool first);
        if (!first)
        {
            var other = Process.GetProcessesByName("HFUTBox").FirstOrDefault(p => p.Id != Environment.ProcessId && p.MainWindowHandle != IntPtr.Zero);
            if (other != null)
            {
                var h = other.MainWindowHandle;
                if (IsIconic(h)) ShowWindow(h, 9);
                SetForegroundWindow(h);
            }
            return;
        }
#endif
        using var window = new Desktop();
        Application.Run(window);
#if SMOKE
        Desktop.FlushSmokeFailure();
#endif
        window.ApplyUpdate();
    }
    [DllImport("user32")] static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr hwnd);
}

internal sealed partial class Desktop : Form
{
    const string Origin = "https://hfutbox.local";
#if SMOKE
    static readonly string Profile = Path.Combine(AppContext.BaseDirectory,"TestProfile");
#else
    static readonly string Profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HFUTBox");
#endif
    readonly WebView2 web = new();
    readonly HttpClient backend = new(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(100) };
    readonly CancellationTokenSource lifetime = new();
    Process? server;
    CoreWebView2Environment? webEnv;
    CoreWebView2? core;
    Panel? overlayHost;
    Panel? overlayBar;
    Label? overlayTitle;
    Button? overlayClose;
    Button? overlayExt;
    WebView2? overlayWeb;
    CoreWebView2? overlayCore;
    string overlayUrl = "";
    NotifyIcon? tray;
    bool dark;
    int hot = -1;
    int Unit(int px) => (int)Math.Round(px * DeviceDpi / 96.0);
    bool Maxed => WindowState == FormWindowState.Maximized;
    readonly Color ink = Color.FromArgb(26, 44, 65);
    public Desktop()
    {
        Text = "工大盒子";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        DoubleBuffered = true;
        FormBorderStyle = FormBorderStyle.None;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.Manual;
        BackColor = web.DefaultBackgroundColor = Color.FromArgb(242, 246, 252);
        Controls.Add(web);
        var display = Screen.FromPoint(Cursor.Position);
        var r = display.Bounds;
        var work = display.WorkingArea;
        var w = Math.Min(r.Width/2, work.Width);
        var h = Math.Min(r.Height/2, work.Height);
        Bounds = new Rectangle(Math.Clamp(r.X+(r.Width-w)/2,work.Left,work.Right-w),
            Math.Clamp(r.Y+(r.Height-h)/2,work.Top,work.Bottom-h),w,h);
        MinimumSize = new Size(Math.Min(w,Unit(360)), Math.Min(h,Unit(320)));
        Resize += (_,_) => LayoutFrame();
        DpiChanged += (_,_) => LayoutFrame();
        LayoutFrame();
    }

    protected override CreateParams CreateParams
    {
        get { var c = base.CreateParams; c.Style |= 0x00020000 | 0x00010000 | 0x00080000; return c; }
    }
    void LayoutFrame()
    {
        if (WindowState == FormWindowState.Minimized || Width < 2 || Height < 2) return;
        int edge = Maxed ? 0 : Unit(5), top = Unit(36);
        web.Bounds = new Rectangle(edge, top, Math.Max(1,ClientSize.Width-2*edge), Math.Max(1,ClientSize.Height-top-edge));
        if (overlayHost != null) overlayHost.Bounds = web.Bounds;
        if (overlayBar != null) overlayBar.Height = Unit(38);
        if (overlayClose != null) overlayClose.Width = Unit(76);
        if (overlayExt != null) overlayExt.Width = Unit(86);
        using var path = Outline();
        Region = Maxed ? null : new Region(path);
        Invalidate();
    }
    GraphicsPath Outline()
    {
        var path = new GraphicsPath();
        int d = Unit(26), w = ClientSize.Width, h = ClientSize.Height;
        path.AddArc(0,0,d,d,180,90);
        path.AddArc(w-d,0,d,d,270,90);
        path.AddArc(w-d,h-d,d,d,0,90);
        path.AddArc(0,h-d,d,d,90,90);
        path.CloseFigure();
        return path;
    }
    int ButtonAt(Point p) => p.Y < Unit(36) && p.X >= ClientSize.Width-Unit(138) ? (ClientSize.Width-1-p.X) / Unit(46) : -1;
    protected override void OnPaint(PaintEventArgs e)
    {
        var g=e.Graphics;
        g.SmoothingMode=SmoothingMode.AntiAlias;
        var fg=dark?Color.WhiteSmoke:ink;
        if(!Maxed) { using var outline=Outline(); using var pen=new Pen(Color.FromArgb(65,fg),2); g.DrawPath(pen,outline); }
        if(Icon!=null) g.DrawIcon(Icon,new Rectangle(Unit(14),Unit(9),Unit(18),Unit(18)));
        TextRenderer.DrawText(g,Text,Font,new Rectangle(Unit(39),0,Math.Max(1,Width-Unit(180)),Unit(36)),fg,
            TextFormatFlags.VerticalCenter|TextFormatFlags.EndEllipsis|TextFormatFlags.SingleLine);
        for(int i=0;i<3;i++)
        {
            int x=ClientSize.Width-(i+1)*Unit(46),y=Unit(18),s=Unit(5);
            if(i==hot) { using var b=new SolidBrush(i==0?Color.FromArgb(196,43,28):Color.FromArgb(27,fg)); g.FillRectangle(b,x,0,Unit(46),Unit(36)); }
            using var p=new Pen(i==0&&hot==0?Color.White:fg,Math.Max(1,DeviceDpi/96f));
            x+=Unit(23);
            if(i==0){g.DrawLine(p,x-s,y-s,x+s,y+s);g.DrawLine(p,x+s,y-s,x-s,y+s);}
            if(i==2)g.DrawLine(p,x-s,y,x+s,y);
            if(i==1 && !Maxed)g.DrawRectangle(p,x-s,y-s,2*s,2*s);
            if(i==1 && Maxed){g.DrawRectangle(p,x-s,y-s+2,2*s-2,2*s-2);g.DrawLines(p,new[]{new Point(x-s+2,y-s+2),new Point(x-s+2,y-s),new Point(x+s,y-s),new Point(x+s,y+s-2),new Point(x+s-2,y+s-2)});}
        }
    }
    protected override void OnMouseMove(MouseEventArgs e){base.OnMouseMove(e);int n=ButtonAt(e.Location);if(hot!=n){hot=n;Invalidate();}}
    protected override void OnMouseLeave(EventArgs e){base.OnMouseLeave(e);hot=-1;Invalidate();}
    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e);
        if(e.Button==MouseButtons.XButton1){Back();return;}
        if(e.Button!=MouseButtons.Left)return;
        switch(ButtonAt(e.Location))
        {
            case 0:Close();break;
            case 1:ToggleMax();break;
            case 2:WindowState=FormWindowState.Minimized;break;
        }
    }
    void ToggleMax()
    {
        if (!Maxed) {var s=Screen.FromHandle(Handle);var r=s.WorkingArea;r.Offset(-s.Bounds.X,-s.Bounds.Y);MaximizedBounds=r;}
        WindowState=Maxed?FormWindowState.Normal:FormWindowState.Maximized;
    }
    protected override void WndProc(ref Message m)
    {
        if(m.Msg==0xA3 && m.WParam==2){ToggleMax();return;}
        if(m.Msg==0x84)
        {
            var p=PointToClient(new Point(unchecked((int)m.LParam)));
            int b=Maxed?0:Unit(5);
            bool l=p.X<b,r=p.X>=ClientSize.Width-b,t=p.Y<b,d=p.Y>=ClientSize.Height-b;
            int hit=t?(l?13:r?14:12):d?(l?16:r?17:15):l?10:r?11:p.Y<Unit(36)&&ButtonAt(p)<0?2:1;
            m.Result=hit;return;
        }
        base.WndProc(ref m);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            Directory.CreateDirectory(Profile);
            var py=Path.Combine(AppContext.BaseDirectory,"runtime");
            var start=new ProcessStartInfo(Path.Combine(py,"python.exe"))
            {
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,
                WorkingDirectory=Profile
            };
            start.ArgumentList.Add("-B");
#if SMOKE
            start.Environment["HFUTBOX_OFFLINE"]="1";
#endif
            start.ArgumentList.Add(Path.Combine(py,"backend.py"));
            server=Process.Start(start) ?? throw new IOException("本地服务未启动");
            var secret=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            backend.DefaultRequestHeaders.Add("X-Box",secret);
            await server.StandardInput.WriteLineAsync(secret);
            var line=await server.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(15));
            if(!int.TryParse(line,out int port))throw new IOException("本地服务未就绪");
            backend.BaseAddress=new Uri($"http://127.0.0.1:{port}");
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Profile,"WebView2"));
            webEnv=env;
            await web.EnsureCoreWebView2Async(env);
            core=web.CoreWebView2;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.Settings.IsSwipeNavigationEnabled=false;
            core.Settings.IsZoomControlEnabled=true;
            core.NavigationStarting+=(_,a)=>{if(!a.Uri.StartsWith(Origin+"/",StringComparison.Ordinal)){a.Cancel=true;if(a.IsUserInitiated)External(a.Uri);}};
            core.NewWindowRequested+=(_,a)=>{a.Handled=true;if(a.IsUserInitiated)External(a.Uri);};
            core.DownloadStarting+=HandleDownload;
            core.AddWebResourceRequestedFilter(Origin+"/*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=Forward;
            core.WebMessageReceived+=Receive;
            await core.AddScriptToExecuteOnDocumentCreatedAsync($"if(window===top && location.origin==='{Origin}') window.HXDesktop=Object.freeze({{port:{port},cxLogin:true}});");
            web.KeyDown+=(_,a)=>{if(a.Alt && a.KeyCode==Keys.Left){a.Handled=true;Back();}};
#if SMOKE
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.errors=[];window.addEventListener('error', e=>errors.push(e.message));");
#endif
            core.Navigate(Origin+"/index.html");
            web.Focus();
#if SMOKE
            await Smoke();
#endif
        }
#if SMOKE
        catch(Exception ex){File.WriteAllText(Path.Combine(Profile,"result.txt"),ex.ToString());Close();}
#else
        catch(WebView2RuntimeNotFoundException){MessageBox.Show("请安装 Microsoft Edge WebView2 Runtime。",Text);External("https://go.microsoft.com/fwlink/p/?LinkId=2124703");Close();}
        catch(Exception ex) when (!lifetime.IsCancellationRequested){MessageBox.Show(ex.Message,Text);Close();}
        catch(Exception) when (lifetime.IsCancellationRequested){}
#endif
    }
    static void External(string url)
    {
        if(!Uri.TryCreate(url,UriKind.Absolute,out var uri)||uri.Scheme is not ("https" or "http"))return;
        try {Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});} catch(System.ComponentModel.Win32Exception){}
    }
    void Back()
    {
        if (overlayHost != null && overlayHost.Visible)
        {
            if (overlayCore != null && overlayCore.CanGoBack) overlayCore.GoBack();
            else CloseOverlay();
            return;
        }
        core?.ExecuteScriptAsync("window.HXBack?.()");
    }
    void ApplyOverlayTheme()
    {
        if (overlayHost == null || overlayBar == null) return;
        var fg = dark ? Color.WhiteSmoke : ink;
        overlayHost.BackColor = overlayBar.BackColor = BackColor;
        if (overlayTitle != null) overlayTitle.ForeColor = fg;
        if (overlayClose != null) overlayClose.ForeColor = fg;
        if (overlayExt != null) overlayExt.ForeColor = fg;
        if (overlayWeb != null) overlayWeb.DefaultBackgroundColor = BackColor;
    }
    void CloseOverlay()
    {
        if (overlayHost == null || !overlayHost.Visible) return;
        overlayHost.Visible = false;
        try { overlayCore?.Navigate("about:blank"); } catch { }
        web.Focus();
    }
    void SyncWebVpnCookies(CoreWebView2 target)
    {
        var jar = Path.Combine(Profile, ".webvpn_cookies.json");
        if (!File.Exists(jar)) return;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(jar));
            if (!doc.RootElement.TryGetProperty("cookies", out var arr) || arr.ValueKind != JsonValueKind.Array) return;
            var cm = target.CookieManager;
            foreach (var item in arr.EnumerateArray())
            {
                var name = item.TryGetProperty("name", out var n) ? n.GetString() : null;
                var value = item.TryGetProperty("value", out var v) ? v.GetString() : null;
                var domain = item.TryGetProperty("domain", out var d) ? d.GetString() : "webvpn.hfut.edu.cn";
                var path = item.TryGetProperty("path", out var p) ? p.GetString() : "/";
                if (string.IsNullOrEmpty(name) || value == null) continue;
                domain = string.IsNullOrWhiteSpace(domain) ? "webvpn.hfut.edu.cn" : domain.Trim();
                if (!domain.Equals("webvpn.hfut.edu.cn", StringComparison.OrdinalIgnoreCase) &&
                    !domain.EndsWith(".hfut.edu.cn", StringComparison.OrdinalIgnoreCase)) continue;
                path = string.IsNullOrWhiteSpace(path) ? "/" : path;
                var cookie = cm.CreateCookie(name, value, domain, path);
                cookie.IsSecure = true;
                cm.AddOrUpdateCookie(cookie);
            }
        }
        catch { }
    }
    async Task ClearPortalCookies()
    {
        var cm = (overlayCore ?? core)?.CookieManager;
        if (cm == null) return;
        try
        {
            foreach (var c in await cm.GetCookiesAsync("https://webvpn.hfut.edu.cn/"))
            {
                cm.DeleteCookie(c);
                cm.DeleteCookies(c.Name, "https://webvpn.hfut.edu.cn/");
                if (!string.IsNullOrEmpty(c.Domain))
                    cm.DeleteCookiesWithDomainAndPath(c.Name, c.Domain, string.IsNullOrEmpty(c.Path) ? "/" : c.Path);
            }
        }
        catch { }
    }
    async Task OpenOverlay(string url, string title, bool webvpn)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("https" or "http") || webEnv == null) return;
        if (overlayHost == null)
        {
            overlayHost = new Panel { Bounds = web.Bounds, Visible = false };
            overlayBar = new Panel { Dock = DockStyle.Top, Height = Unit(38) };
            overlayClose = new Button
            {
                Text = "‹ 关闭", Dock = DockStyle.Left, Width = Unit(76),
                FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand, TabStop = false
            };
            overlayClose.FlatAppearance.BorderSize = 0;
            overlayClose.Click += (_, _) => CloseOverlay();
            overlayExt = new Button
            {
                Text = "浏览器 ↗", Dock = DockStyle.Right, Width = Unit(86),
                FlatStyle = FlatStyle.Flat, Cursor = Cursors.Hand, TabStop = false
            };
            overlayExt.FlatAppearance.BorderSize = 0;
            overlayExt.Click += (_, _) =>
            {
                var cur = overlayCore?.Source;
                External(!string.IsNullOrEmpty(cur) && cur != "about:blank" ? cur : overlayUrl);
            };
            overlayTitle = new Label
            {
                Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
                AutoEllipsis = true, Font = new Font(Font, FontStyle.Bold)
            };
            overlayBar.Controls.Add(overlayTitle);
            overlayBar.Controls.Add(overlayClose);
            overlayBar.Controls.Add(overlayExt);
            overlayWeb = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
            overlayHost.Controls.Add(overlayWeb);
            overlayHost.Controls.Add(overlayBar);
            Controls.Add(overlayHost);
            overlayHost.BringToFront();
            await overlayWeb.EnsureCoreWebView2Async(webEnv);
            overlayCore = overlayWeb.CoreWebView2;
            overlayCore.Settings.AreDevToolsEnabled = false;
            overlayCore.Settings.IsStatusBarEnabled = false;
            overlayCore.Settings.IsZoomControlEnabled = true;
            overlayCore.DocumentTitleChanged += (_, _) =>
            {
                if (!string.IsNullOrWhiteSpace(overlayCore.DocumentTitle) && overlayTitle != null)
                    overlayTitle.Text = overlayCore.DocumentTitle;
            };
            overlayCore.NewWindowRequested += (_, a) =>
            {
                a.Handled = true;
                if (!Uri.TryCreate(a.Uri, UriKind.Absolute, out var next) || next.Scheme is not ("https" or "http")) return;
                if (next.Host.Equals("webvpn.hfut.edu.cn", StringComparison.OrdinalIgnoreCase) || next.Host == "121.251.19.62")
                    overlayCore.Navigate(next.AbsoluteUri);
                else if (a.IsUserInitiated)
                    External(next.AbsoluteUri);
            };
            overlayCore.DownloadStarting += HandleDownload;
            overlayWeb.KeyDown += (_, a) =>
            {
                if (a.KeyCode == Keys.Escape) { a.Handled = true; CloseOverlay(); }
                else if (a.Alt && a.KeyCode == Keys.Left) { a.Handled = true; Back(); }
            };
        }
        if (webvpn && uri.Host.Equals("webvpn.hfut.edu.cn", StringComparison.OrdinalIgnoreCase))
            SyncWebVpnCookies(overlayCore!);
        overlayUrl = uri.AbsoluteUri;
        if (overlayTitle != null) overlayTitle.Text = string.IsNullOrWhiteSpace(title) ? uri.Host : title;
        ApplyOverlayTheme();
        overlayHost.Bounds = web.Bounds;
        overlayHost.Visible = true;
        overlayHost.BringToFront();
        overlayCore!.Navigate(uri.AbsoluteUri);
        overlayWeb!.Focus();
    }
    void HandleDownload(object? sender, CoreWebView2DownloadStartingEventArgs e)
    {
#if SMOKE
        return;
#else
        var suggested = Path.GetFileName(e.ResultFilePath);
        if (string.IsNullOrWhiteSpace(suggested)) suggested = "download";
        using var deferral = e.GetDeferral();
        using var dlg = new SaveFileDialog
        {
            FileName = suggested,
            InitialDirectory = Path.GetDirectoryName(e.ResultFilePath)
                ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            Filter = "所有文件 (*.*)|*.*"
        };
        var ext = Path.GetExtension(suggested);
        if (!string.IsNullOrEmpty(ext))
        {
            dlg.DefaultExt = ext.TrimStart('.');
            dlg.Filter = $"{ext.TrimStart('.').ToUpperInvariant()} 文件 (*{ext})|*{ext}|所有文件 (*.*)|*.*";
        }
        if (dlg.ShowDialog(this) != DialogResult.OK || string.IsNullOrWhiteSpace(dlg.FileName))
        {
            e.Cancel = true;
            return;
        }
        e.ResultFilePath = dlg.FileName;
        e.Handled = true;
        var savedName = Path.GetFileName(dlg.FileName);
        e.DownloadOperation.StateChanged += (_, _) =>
        {
            if (e.DownloadOperation.State == CoreWebView2DownloadState.Completed)
                Reply(new { type = "downloadSaved", name = savedName });
        };
#endif
    }
    void ShowDesktopNotice(string title, string body)
    {
#if !SMOKE
        if (string.IsNullOrWhiteSpace(title) && string.IsNullOrWhiteSpace(body)) return;
        if (tray == null)
        {
            tray = new NotifyIcon { Icon = Icon ?? SystemIcons.Application, Text = Text, Visible = true };
            void restore(object? _, EventArgs __)
            {
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                Activate();
            }
            tray.BalloonTipClicked += restore;
            tray.DoubleClick += restore;
        }
        var t = (title ?? Text).Trim();
        var b = (body ?? "").Trim();
        tray.ShowBalloonTip(5000, t.Length > 60 ? t[..60] : t, b.Length > 200 ? b[..200] : b, ToolTipIcon.Info);
#endif
    }
    async void Forward(object? sender,CoreWebView2WebResourceRequestedEventArgs a)
    {
        var req=a.Request;
        var path=new Uri(req.Uri).AbsolutePath;
#if SMOKE
        if(req.Method=="POST")File.AppendAllText(Path.Combine(Profile,"result.txt"),req.Uri+" "+req.Headers.Contains("Origin")+"\n");
#endif
        if(req.Method=="GET")
        {
            var file = path.TrimStart('/');
            var parts = file.Split('/');
            string? mime = Path.GetExtension(file) switch
            {
                ".html" => "text/html; charset=utf-8", ".js" => "text/javascript; charset=utf-8",
                ".css" => "text/css; charset=utf-8", ".png" => "image/png", ".webp" => "image/webp",
                ".svg" => "image/svg+xml", ".woff2" => "font/woff2", _ => null
            };
            bool allowed = file is "index.html" or "favicon.png" ||
                (parts.Length==2 && parts[0] is "js" or "css" && parts[1].All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.'));
            var full = Path.Combine(AppContext.BaseDirectory,"ui",file);
            if (allowed && mime!=null && File.Exists(full))
                a.Response=core!.Environment.CreateWebResourceResponse(new MemoryStream(File.ReadAllBytes(full)),200,"OK","Content-Type: "+mime+"\r\nCache-Control: no-store");
            else a.Response=core!.Environment.CreateWebResourceResponse(null,404,"Not Found","");
            return;
        }
        if(req.Method!="POST"||path is not ("/hx_proxy" or "/xl_proxy" or "/webvpn_proxy" or "/ykt_proxy" or "/ykt_ws_ticket" or "/cx_proxy" or "/cx_download_ticket"))return;
        try
        {
            using var defer=a.GetDeferral();
            try
            {
                if(!req.Headers.Contains("Origin")||req.Headers.GetHeader("Origin")!=Origin)throw new InvalidDataException();
                using var body=new MemoryStream();
                req.Content?.CopyTo(body);
                using var resp=await backend.PostAsync(path,new ByteArrayContent(body.ToArray()),lifetime.Token);
                var data=await resp.Content.ReadAsByteArrayAsync(lifetime.Token);
                if(!lifetime.IsCancellationRequested)a.Response=core!.Environment.CreateWebResourceResponse(new MemoryStream(data),(int)resp.StatusCode,resp.ReasonPhrase??"OK","Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store");
            }
            catch(Exception) when (!lifetime.IsCancellationRequested){
                a.Response=core!.Environment.CreateWebResourceResponse(null,503,"Unavailable","");}
        }
        catch(Exception) when (lifetime.IsCancellationRequested){}
    }
    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        if (tray != null) { tray.Visible = false; tray.Dispose(); tray = null; }
        lifetime.Cancel();backend.Dispose();
        if(server!=null)
        {
            try
            {
                server.StandardInput.Close();
                if(!server.WaitForExit(1800)) server.Kill(true);
            }
            catch(InvalidOperationException) { }
            finally { server.Dispose(); }
        }
        base.OnFormClosed(e);
    }
}
