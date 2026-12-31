using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace HFUTBox;

// The renderer can request verbs, never supply a URL, executable, checksum or arguments.
internal sealed partial class Desktop
{
    const string Repo = "ItzAoneHax/HFUTBox";
    static readonly Version Current = typeof(Desktop).Assembly.GetName().Version!;
    static readonly HttpClient github = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(30) };
    sealed record Package(string Version, Uri Url, long Size, string Digest);
    Package? candidate;
    CancellationTokenSource? downloading;
    string? pending;
    bool launchAfter;
    static Desktop() => github.DefaultRequestHeaders.UserAgent.ParseAdd("HFUTBox/" + Current.ToString(3));
    void Reply(object message)
    {
        if (!lifetime.IsCancellationRequested) core?.PostWebMessageAsJson(JsonSerializer.Serialize(message));
    }

    static Package? ReadPackage(JsonElement rel)
    {
        if (rel.GetProperty("draft").GetBoolean() || rel.GetProperty("prerelease").GetBoolean()) return null;
        var tag = rel.GetProperty("tag_name").GetString() ?? "";
        var ver = (tag.StartsWith('v') || tag.StartsWith('V')) ? tag[1..] : tag;
        if (!Version.TryParse(ver, out var v) || v.Build < 0 || ver != v.ToString(3) || v <= Current) return null;
        string name = $"HFUTBox-v{ver}-win-x64-Setup.exe";
        foreach (var a in rel.GetProperty("assets").EnumerateArray())
        {
            if (a.GetProperty("name").GetString() != name) continue;
            string expected = $"https://github.com/{Repo}/releases/download/{tag}/{name}";
            string hash = a.TryGetProperty("digest", out var dig) ? dig.GetString() ?? "" : "";
            long size = a.GetProperty("size").GetInt64();
            if (a.GetProperty("browser_download_url").GetString() != expected || size is <= 0 or > 536870912
                || !hash.StartsWith("sha256:") || hash.Length != 71 || !hash[7..].All(Uri.IsHexDigit))
                throw new InvalidDataException("安装包校验信息无效");
            return new Package(ver, new Uri(expected), size, hash[7..]);
        }
        return null;
    }
    async Task Check()
    {
        using var release = await github.GetAsync($"https://api.github.com/repos/{Repo}/releases/latest", lifetime.Token);
        if (release.StatusCode==System.Net.HttpStatusCode.NotFound)
        {
            candidate=null;
            Reply(new {type="check",ok=true,empty=true,hasUpdate=false});
            return;
        }
        release.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await release.Content.ReadAsStreamAsync(lifetime.Token));
        var rel = json.RootElement;
        candidate = ReadPackage(rel);
        Reply(new {type="check", ok=true, hasUpdate=candidate!=null, version=candidate?.Version, assetUrl=candidate?.Url.AbsoluteUri,
            assetSize=candidate?.Size, assetName=candidate?.Url.Segments.Last(), sha256=candidate?.Digest,
            htmlUrl=$"https://github.com/{Repo}/releases", body=rel.GetProperty("body").GetString(), publishedAt=rel.GetProperty("published_at").GetString()});
    }
    static bool Valid(string path, Package p)
    {
        using var f = File.OpenRead(path);
        return f.Length == p.Size && Convert.ToHexString(SHA256.HashData(f)).Equals(p.Digest, StringComparison.OrdinalIgnoreCase);
    }
    async Task Download(Package p)
    {
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        cancel.CancelAfter(TimeSpan.FromMinutes(15));
        var dir = Directory.CreateDirectory(Path.Combine(Profile,"updates")).FullName;
        var file = Path.Combine(dir,p.Url.Segments.Last());
        var tmp = file + ".part";
        foreach (var stale in Directory.GetFiles(dir, "HFUTBox-v*-win-x64-Setup.exe*"))
        {
            if (!stale.Equals(file, StringComparison.OrdinalIgnoreCase) && !stale.Equals(tmp, StringComparison.OrdinalIgnoreCase))
                try { File.Delete(stale); } catch { }
        }
        pending = null;
        downloading = cancel;
        try
        {
            if (!File.Exists(file) || !Valid(file,p))
            {
                var url = p.Url;
                for (int i=0; i<4; i++)
                {
                    using var res = await github.GetAsync(url,HttpCompletionOption.ResponseHeadersRead,cancel.Token);
                    if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is Uri next)
                    {
                        if (!next.IsAbsoluteUri || next.Scheme!="https" || next.Host is not ("release-assets.githubusercontent.com" or "objects.githubusercontent.com" or "github.com")) throw new InvalidDataException();
                        url = next;
                        continue;
                    }
                    res.EnsureSuccessStatusCode();
                    using var input = await res.Content.ReadAsStreamAsync(cancel.Token);
                    using var output = File.Create(tmp);
                    byte[] buffer = new byte[131072];
                    long last = -1;
                    int count;
                    while ((count = await input.ReadAsync(buffer,cancel.Token)) > 0)
                    {
                        if (output.Position + count > p.Size) throw new InvalidDataException();
                        await output.WriteAsync(buffer.AsMemory(0,count),cancel.Token);
                        var percent = output.Position*100/p.Size;
                        if (percent!=last) Reply(new {type="download",state="progress",loaded=output.Position,total=p.Size,percent});
                        last = percent;
                    }
                    break;
                }
                if (!Valid(tmp,p)) throw new InvalidDataException();
                File.Move(tmp,file,true);
            }
            cancel.Token.ThrowIfCancellationRequested();
            pending = file;
            Reply(new {type="download",state="ready"});
        }
        finally { downloading=null; File.Delete(tmp); }
    }
    async void Receive(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin+"/",StringComparison.Ordinal)) return;
        string? cmd = null;
        try
        {
            cmd=e.TryGetWebMessageAsString();
            switch (cmd)
            {
                case string frame when System.Text.RegularExpressions.Regex.IsMatch(frame, @"\A(dark|light):#[0-9a-fA-F]{6}\z"):
                    dark = frame.StartsWith("dark:", StringComparison.Ordinal);
                    BackColor = ColorTranslator.FromHtml(frame[^7..]);
                    ApplyOverlayTheme();
                    Invalidate();
                    break;
                case "clearPortal":
                    await ClearPortalCookies();
                    break;
                case string json when json.StartsWith('{'):
                    using (var doc = JsonDocument.Parse(json))
                    {
                        var root = doc.RootElement;
                        var action = root.TryGetProperty("cmd", out var cEl) ? cEl.GetString() : null;
                        if (action == "openOverlay")
                        {
                            var url = root.TryGetProperty("url", out var uEl) ? uEl.GetString() ?? "" : "";
                            var title = root.TryGetProperty("title", out var tEl) ? tEl.GetString() ?? "" : "";
                            var webvpn = root.TryGetProperty("webvpn", out var wEl) && wEl.ValueKind == JsonValueKind.True;
                            await OpenOverlay(url, title, webvpn);
                        }
                        else if (action == "openExternal")
                        {
                            var url = root.TryGetProperty("url", out var uEl) ? uEl.GetString() ?? "" : "";
                            External(url);
                        }
                        else if (action == "notify")
                        {
                            var title = root.TryGetProperty("title", out var tEl) ? tEl.GetString() ?? "" : "";
                            var body = root.TryGetProperty("body", out var bEl) ? bEl.GetString() ?? "" : "";
                            ShowDesktopNotice(title, body);
                        }
                        else if (action == "cxDownload")
                        {
                            var ticket = root.TryGetProperty("ticket", out var tkEl) ? tkEl.GetString() ?? "" : "";
                            var fileName = root.TryGetProperty("fileName", out var fnEl) ? fnEl.GetString() ?? "download" : "download";
                            var dlId = root.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? "" : "";
                            await StreamCxDownload(ticket, fileName, dlId);
                        }
                    }
                    break;
                case "check":
                    if (downloading==null && pending==null) await Check();
                    else Reply(new {type="check",ok=false,error="更新已在处理中"});
                    break;
                case "download":
                    if (downloading==null && candidate!=null) await Download(candidate);
                    else Reply(new {type="download",state="error",message="请重新检查更新"});
                    break;
                case "cancel": downloading?.Cancel();pending=null;break;
                case "install": if (pending!=null) {launchAfter=true;BeginInvoke(Close);} break;
            }
        }
        catch (Exception ex)
        {
            var msg = ex is InvalidDataException ? "更新校验失败" : "无法连接更新服务";
            if (cmd=="check") Reply(new {type="check",ok=false,error=msg});
            else if (cmd=="download") Reply(new {type="download",state=ex is OperationCanceledException?"cancelled":"error",message=msg});
        }
    }
    async Task StreamCxDownload(string ticket, string fileName, string dlId)
    {
        if (string.IsNullOrWhiteSpace(ticket) || !ticket.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_'))
        {
            Reply(new { type = "cxDownload", id = dlId, state = "error", message = "下载票据无效" });
            return;
        }
        var cleanName = string.Concat((fileName ?? "download.bin").Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c)).Trim();
        if (string.IsNullOrEmpty(cleanName)) cleanName = "download.bin";
        using var dlg = new SaveFileDialog
        {
            FileName = cleanName,
            InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            Filter = "所有文件 (*.*)|*.*"
        };
        var ext = Path.GetExtension(cleanName);
        if (!string.IsNullOrEmpty(ext))
        {
            dlg.DefaultExt = ext.TrimStart('.');
            dlg.Filter = $"{ext.TrimStart('.').ToUpperInvariant()} 文件 (*{ext})|*{ext}|所有文件 (*.*)|*.*";
        }
        if (dlg.ShowDialog(this) != DialogResult.OK || string.IsNullOrWhiteSpace(dlg.FileName))
        {
            Reply(new { type = "cxDownload", id = dlId, state = "cancelled" });
            return;
        }
        var targetPath = dlg.FileName;
        var savedName = Path.GetFileName(targetPath);
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"/cx_download?ticket={Uri.EscapeDataString(ticket)}");
            using var resp = await backend.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, lifetime.Token);
            if (!resp.IsSuccessStatusCode)
            {
                Reply(new { type = "cxDownload", id = dlId, state = "error", message = $"下载失败（{(int)resp.StatusCode}）" });
                return;
            }
            var total = resp.Content.Headers.ContentLength ?? -1L;
            using var input = await resp.Content.ReadAsStreamAsync(lifetime.Token);
            using var output = File.Create(targetPath);
            var buf = new byte[65536];
            long loaded = 0;
            long lastPct = -1;
            long lastReport = 0;
            int n;
            while ((n = await input.ReadAsync(buf, lifetime.Token)) > 0)
            {
                await output.WriteAsync(buf.AsMemory(0, n), lifetime.Token);
                loaded += n;
                if (total > 0)
                {
                    var pct = loaded * 100 / total;
                    if (pct != lastPct)
                    {
                        lastPct = pct;
                        Reply(new { type = "cxDownload", id = dlId, state = "progress", loaded, total, percent = pct });
                    }
                }
                else if (loaded - lastReport >= 262144)
                {
                    lastReport = loaded;
                    Reply(new { type = "cxDownload", id = dlId, state = "progress", loaded, total = -1, percent = -1 });
                }
            }
            Reply(new { type = "cxDownload", id = dlId, state = "done", name = savedName, loaded });
        }
        catch (Exception ex) when (!lifetime.IsCancellationRequested)
        {
            try { if (File.Exists(targetPath)) File.Delete(targetPath); } catch { }
            Reply(new { type = "cxDownload", id = dlId, state = "error", message = ex.Message });
        }
    }
    internal void ApplyUpdate()
    {
        if (pending==null || candidate==null) return;
        try
        {
            if (!Valid(pending,candidate)) throw new InvalidDataException();
            var installer = new ProcessStartInfo(pending) { UseShellExecute=false };
            installer.ArgumentList.Add("/S");
            installer.ArgumentList.Add("/UPDATE");
            if (launchAfter) installer.ArgumentList.Add("/REOPEN");
            Process.Start(installer);
        }
        catch (Exception) { MessageBox.Show("更新未安装，请重新检查更新。","工大盒子"); }
    }
}
