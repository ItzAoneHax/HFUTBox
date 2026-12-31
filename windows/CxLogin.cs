using System.Net;
using System.Text.Json;

namespace HFUTBox;

internal sealed partial class Desktop
{
    // 仅供学习通登录使用。使用独立的 HTTPS 连接，不与 WebView2、Python 或其他账号共享 Cookie。
    static readonly HttpClient cxPassport = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        UseProxy = false,
        AutomaticDecompression = DecompressionMethods.All,
        ConnectTimeout = TimeSpan.FromSeconds(4),
        PooledConnectionLifetime = TimeSpan.FromMinutes(2)
    })
    {
        BaseAddress = new Uri("https://passport2.chaoxing.com/"),
        MaxResponseContentBufferSize = 2 * 1024 * 1024
    };

    async Task HandleCxLogin(JsonElement args)
    {
        var id = args.GetProperty("id").GetString();
        try
        {
            if (server?.StartInfo.Environment.TryGetValue("HFUTBOX_OFFLINE", out var offline) == true && !string.IsNullOrEmpty(offline))
                throw new InvalidOperationException();
            var op = args.GetProperty("op").GetString();
            var path = op switch
            {
                "login" => "login?fid=&newversion=true&refer=https%3A%2F%2Fi.chaoxing.com",
                "createqr" => "createqr?uuid=" + Uri.EscapeDataString(args.GetProperty("uuid").GetString()!) + "&fid=-1",
                "getauthstatus" or "fanyalogin" => op,
                "accountManage" => "mooc/accountManage",
                _ => throw new InvalidDataException()
            };
            var post = op is "getauthstatus" or "fanyalogin";
            using var request = new HttpRequestMessage(post ? HttpMethod.Post : HttpMethod.Get, path);
            request.Headers.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36");
            request.Headers.Referrer = new Uri(cxPassport.BaseAddress!, "login");
            if (args.TryGetProperty("cookie", out var cookie) && !string.IsNullOrEmpty(cookie.GetString()))
                request.Headers.Add("Cookie", cookie.GetString());
            if (post)
            {
                request.Headers.Add("Origin", "https://passport2.chaoxing.com");
                request.Headers.Add("X-Requested-With", "XMLHttpRequest");
                request.Content = new FormUrlEncodedContent(args.GetProperty("form").EnumerateObject()
                    .Select(f => new KeyValuePair<string,string>(f.Name, f.Value.GetString() ?? "")));
            }
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            deadline.CancelAfter(TimeSpan.FromSeconds(op == "fanyalogin" ? 10 : op == "accountManage" ? 3 : 6));
            using var response = await cxPassport.SendAsync(request, deadline.Token);
            var bytes = await response.Content.ReadAsByteArrayAsync(deadline.Token);
            var headers = new Dictionary<string, string[]>
            {
                ["set-cookie"] = response.Headers.TryGetValues("Set-Cookie", out var cookies) ? cookies.ToArray() : []
            };
            Reply(new { type = "cxLogin", id, status = (int)response.StatusCode, headers,
                body = op == "createqr" ? null : System.Text.Encoding.UTF8.GetString(bytes),
                b64 = op == "createqr" ? Convert.ToBase64String(bytes) : null });
        }
        catch (Exception ex) when (!lifetime.IsCancellationRequested)
        {
            var error = ex switch
            {
                OperationCanceledException => "timeout",
                HttpRequestException { HttpRequestError: HttpRequestError.SecureConnectionError } => "certificate",
                _ => "connection"
            };
            Reply(new { type = "cxLogin", id, status = 0, error });
        }
    }
}
