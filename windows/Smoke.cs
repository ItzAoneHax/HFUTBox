#if SMOKE
using Microsoft.Web.WebView2.Core;
using System.Text.Json;
using System.Security.Cryptography;

namespace HFUTBox;
internal sealed partial class Desktop
{
    static Exception? smokeFailure;
    internal static void RecordSmokeFailure(Exception ex)
    {
        smokeFailure ??= ex;
        File.WriteAllText(Path.Combine(Profile,"result.txt"),ex.ToString());
        Application.Exit();
    }
    internal static void FlushSmokeFailure()
    {
        if (smokeFailure != null) File.WriteAllText(Path.Combine(Profile,"result.txt"),smokeFailure.ToString());
    }
    async Task Smoke()
    {
        var output=Path.Combine(Profile,"result.txt");
        File.WriteAllText(output,"");
        void Assert(bool value,string message)
        {
            File.AppendAllText(output,message+" "+value+"\n");
            if (!value) throw new InvalidOperationException(File.ReadAllText(output));
        }
        var r=Screen.FromControl(this).Bounds;
        Assert(Bounds==new Rectangle(r.X+r.Width/4,r.Y+r.Height/4,r.Width/2,r.Height/2),$"{r} -> {Bounds}");
        Assert(Region!=null && !Region.IsVisible(0,0),"round");
        var init=Bounds;
        ToggleMax();
        await Task.Delay(200);
        Assert(Maxed && Region==null && Screen.FromControl(this).WorkingArea.Contains(Bounds),"max "+Bounds);
        ToggleMax();
        await Task.Delay(200);
        Assert(Bounds==init && Region!=null,"restore");
        async Task WaitFor(string cond)
        {
            for(int i=0;i<100;i++){
                if(await core!.ExecuteScriptAsync(cond)=="true")return;
                await Task.Delay(100);
            }
            throw new Exception(cond+" timeout "+await core!.ExecuteScriptAsync("[location.href,document.body.innerText.slice(0,120),window.errors]"));
        }
        await WaitFor("!!window.HXDesktop && !!window.AppUpdater && !!window.HXOpenTab");
        await core!.ExecuteScriptAsync("Store.updateSettings({autoCheckUpdate:false,onboardingDone:true}); HXOpenTab('home'); fetch('/webvpn_proxy',{method:'POST',body:'{}'}).then(r=>r.text()).then(t=>window.mock=t).catch(e=>window.mock=e.message)");
        await WaitFor("typeof window.mock==='string'");
        await Task.Delay(50);
        Assert(smokeFailure==null,"threadException "+smokeFailure);
        var bridge=await core.ExecuteScriptAsync("mock");
        Assert(bridge.Contains("offline"),"bridge "+bridge);
        Assert(await core.ExecuteScriptAsync("document.querySelector('meta[name=referrer]')?.content")== "\"no-referrer\"","referrer meta");
        var spinCheck = await core.ExecuteScriptAsync(@"(() => {
            Store.bindReal({ studentId:'2023000001', password:'x', campus:'xc', xcBuilding:'1', xcRoom:'101', cardYue:6.19, cardPending:3 });
            HXOpenTab('home');
            const btn = document.querySelector('#hmRefresh');
            btn.disabled = true;
            const cs = getComputedStyle(btn.querySelector('svg'));
            const out = JSON.stringify({ prm: matchMedia('(prefers-reduced-motion:reduce)').matches, name: cs.animationName, dur: cs.animationDuration, count: cs.animationIterationCount });
            Store.unbindReal();
            HXOpenTab('home');
            return out;
        })()");
        Assert(spinCheck.Contains("\\\"name\\\":\\\"rot\\\"") && spinCheck.Contains("\\\"dur\\\":\\\"0.9s\\\"") && spinCheck.Contains("\\\"count\\\":\\\"infinite\\\""),"hmRefresh spin "+spinCheck);
        Assert(await core.ExecuteScriptAsync("errors")=="[]","renderer");
        using(var preview=File.Create(Path.Combine(Profile,"window.png")))await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,preview);
        string name="HFUTBox-v99.0.0-win-x64-Setup.exe";
        string url=$"https://github.com/{Repo}/releases/download/v99.0.0/{name}";
        var file=Path.Combine(Profile,"payload");
        File.WriteAllText(file,"abc");
        string digest="sha256:"+Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file)));
        JsonElement Fixture(string tag="v99.0.0",bool pre=false,string? source=null)=>JsonSerializer.SerializeToElement(new {draft=false,prerelease=pre,tag_name=tag,assets=new object[]{new{name="x.apk"},new{name,browser_download_url=source??url,size=3,digest}}});
        var pkg=ReadPackage(Fixture());
        Assert(pkg!=null && Valid(file,pkg) && ReadPackage(Fixture("v1.0.0"))==null && ReadPackage(Fixture(pre:true))==null,"release");
        var cache = Directory.CreateDirectory(Path.Combine(Profile,"updates"));
        string staleInstaller = Path.Combine(cache.FullName,"HFUTBox-v0.0.1-win-x64-Setup.exe");
        File.WriteAllText(staleInstaller,"old");
        string cached=Path.Combine(cache.FullName,name);
        File.Copy(file,cached,true);
        candidate=pkg;
        await Download(pkg!);
        Assert(pending==cached,"verified cached update");
        Assert(!File.Exists(staleInstaller),"cleaned stale update");
        pending=null;
        candidate=null;
        string jarFile = Path.Combine(Profile,".webvpn_cookies.json");
        File.WriteAllText(jarFile,"{\"cookies\":[{\"name\":\"wengine_vpn_ticket\",\"value\":\"smoke123\",\"domain\":\"webvpn.hfut.edu.cn\",\"path\":\"/\"}]}");
        SyncWebVpnCookies(core!);
        var syncedCookies = await core!.CookieManager.GetCookiesAsync("https://webvpn.hfut.edu.cn/");
        Assert(syncedCookies.Any(c=>c.Name=="wengine_vpn_ticket" && c.Value=="smoke123"),"synced webvpn cookies");
        await ClearPortalCookies();
        var afterClear = await core!.CookieManager.GetCookiesAsync("https://webvpn.hfut.edu.cn/");
        Assert(!afterClear.Any(c=>c.Name=="wengine_vpn_ticket"),"cleared webvpn cookies");
        File.Delete(jarFile);
        File.WriteAllText(file,"def");
        Assert(!Valid(file,pkg!),"modified");
        bool rejected=false;
        try {ReadPackage(Fixture(source:"https://invalid.test/"));}catch(InvalidDataException){rejected=true;}
        Assert(rejected,"foreign source");
        Assert(smokeFailure==null,"threadException "+smokeFailure);
        File.AppendAllText(output,"PASS");
        Close();
    }
}
#endif
