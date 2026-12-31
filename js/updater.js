/* =========================================================
 * 应用自动更新（GitHub Releases）
 *  - APK 内走原生 Bridge.checkUpdate / downloadUpdate（HTTPS 白名单 + 大小/SHA-256 校验 + 拉起系统安装器）
 *  - 浏览器端走 GitHub API 检查并跳转 Releases 下载页
 *  - 自动检查默认每 24 小时最多一次；跳过版本仅静默抑制自动提示，手动检查仍展示
 * ========================================================= */
(function () {
  'use strict';

  const REPO = 'ItzAoneHax/HFUTBox';
  const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
  const RELEASES_URL = `https://github.com/${REPO}/releases`;
  const REPO_URL = `https://github.com/${REPO}`;
  const desktop = window.HXDesktop && window.chrome?.webview;
  const CACHE_KEY = desktop ? 'hfutbox-win-update-v1' : 'hfutbox-update-v1';
  const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

  let cbSeq = 0;
  const cbs = {};
  window.__hxUpdCB = (id, data) => {
    const fn = cbs[id];
    if (!fn) return;
    fn(data);
  };

  const state = {
    checking: false,
    downloading: false,
    percent: 0,
    loaded: 0,
    total: 0,
    ready: false,
    needPermission: false,
    error: '',
    latest: null
  };

  function readCache() {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY)) || {};
    } catch {
      return {};
    }
  }

  function writeCache(patch) {
    try {
      const next = { ...readCache(), ...patch };
      localStorage.setItem(CACHE_KEY, JSON.stringify(next));
      return next;
    } catch {
      return {};
    }
  }

  function normalizeVersion(v) {
    return String(v || '').trim().replace(/^[vV]/, '');
  }

  function compareVersions(a, b) {
    const na = normalizeVersion(a);
    const nb = normalizeVersion(b);
    const pa = na.split(/[+-]/, 2);
    const pb = nb.split(/[+-]/, 2);
    const ma = pa[0].split('.');
    const mb = pb[0].split('.');
    const len = Math.max(ma.length, mb.length);
    for (let i = 0; i < len; i++) {
      const va = parseInt((ma[i] || '0').replace(/\D/g, ''), 10) || 0;
      const vb = parseInt((mb[i] || '0').replace(/\D/g, ''), 10) || 0;
      if (va !== vb) return va > vb ? 1 : -1;
    }
    const preA = na.includes('-');
    const preB = nb.includes('-');
    if (preA !== preB) return preA ? -1 : 1;
    return 0;
  }

  function pickApkAsset(assets) {
    if (!Array.isArray(assets)) return null;
    for (const a of assets) {
      const name = String(a?.name || '').toLowerCase();
      if (name.endsWith('.apk') && !name.includes('preview') && a.browser_download_url) return a;
    }
    return null;
  }

  // 旧缓存也可能只有桌面版的标签。每个入口都要检查本平台的下载地址。
  function available(info, currentVersion) {
    return !!info?.assetUrl && !!info.version && compareVersions(info.version, currentVersion) > 0;
  }

  function nativeCheck(currentVersion) {
    return new Promise((resolve, reject) => {
      const id = 'c' + (++cbSeq);
      const timer = setTimeout(() => {
        delete cbs[id];
        reject(new Error('检查更新超时'));
      }, 35000);
      cbs[id] = res => {
        clearTimeout(timer);
        delete cbs[id];
        resolve(res);
      };
      try {
        HXNative.checkUpdate(String(currentVersion), `window.__hxUpdCB('${id}',`);
      } catch (e) {
        clearTimeout(timer);
        delete cbs[id];
        reject(e);
      }
    });
  }

  async function webCheck(currentVersion) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 15000) : null;
    try {
      const resp = await fetch(RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller?.signal
      });
      if (resp.status === 404) {
        return {
          ok: true,
          hasUpdate: false,
          empty: true,
          currentVersion,
          repo: REPO,
          htmlUrl: RELEASES_URL
        };
      }
      if (resp.status === 403) {
        return { ok: false, currentVersion, error: 'GitHub 请求频率受限，请稍后再试' };
      }
      if (!resp.ok) {
        return { ok: false, currentVersion, error: `检查更新失败（HTTP ${resp.status}）` };
      }
      const rel = await resp.json();
      const tag = String(rel.tag_name || '');
      const latestVer = normalizeVersion(tag);
      const asset = pickApkAsset(rel.assets);
      const hasUpdate = !!asset && !!latestVer && compareVersions(latestVer, currentVersion) > 0;
      const digest = String(asset?.digest || '');
      const sha256 = digest.toLowerCase().startsWith('sha256:') ? digest.slice(7).trim().toLowerCase() : '';
      return {
        ok: true,
        hasUpdate,
        currentVersion,
        repo: REPO,
        tag,
        version: latestVer,
        name: String(rel.name || tag),
        body: String(rel.body || ''),
        htmlUrl: String(rel.html_url || RELEASES_URL),
        publishedAt: String(rel.published_at || ''),
        assetName: String(asset?.name || ''),
        assetSize: Number(asset?.size || 0),
        assetUrl: String(asset?.browser_download_url || ''),
        sha256
      };
    } catch (e) {
      return {
        ok: false,
        currentVersion,
        error: e?.name === 'AbortError' ? '检查更新超时' : (e?.message || '网络连接失败')
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }


  function desktopCheck() {
    return new Promise(resolve=>{
      function finish(info) {
        clearTimeout(timer);
        desktop.removeEventListener('message',listen);
        resolve(info);
      }
      const listen = e=>{ if (e.data?.type==='check') finish(e.data); };
      const timer = setTimeout(()=>finish({ok:false,error:'检查更新超时'}),35000);
      desktop.addEventListener('message',listen);
      desktop.postMessage('check');
    });
  }
  async function check(currentVersion, opts = {}) {
    const { force = false, silent = false } = opts;
    if (desktop && (state.downloading || state.ready)) return state.latest;
    if (state.checking) return { ok: false, busy: true };
    // 非原生 file:// 环境（如本地回归测试）跳过自动静默检查
    if (silent && !window.HXNative?.checkUpdate && location.protocol === 'file:') {
      return { ok: false, skipped: true };
    }
    const cache = readCache();
    if (!force && !(desktop && cache.info?.hasUpdate) && cache.ts && Date.now() - cache.ts < CHECK_INTERVAL_MS && cache.info) {
      const info = cache.info;
      const hasUpdate = available(info, currentVersion);
      const out = { ...info, ok: true, hasUpdate, currentVersion, cached: true };
      state.latest = out;
      if (silent && (!hasUpdate || cache.skippedVersion === info.version)) {
        return { ...out, suppressed: true };
      }
      return out;
    }

    state.checking = true;
    try {
      const res = desktop ? await desktopCheck() : window.HXNative?.checkUpdate
        ? await nativeCheck(currentVersion)
        : await webCheck(currentVersion);
      if (res?.ok) {
        res.hasUpdate = !!res.hasUpdate && available(res, currentVersion);
        state.latest = res;
        writeCache({ ts: Date.now(), info: res });
        if (silent && res.hasUpdate && cache.skippedVersion === res.version) {
          return { ...res, suppressed: true };
        }
        return res;
      }
      if (silent && !desktop && cache.info && available(cache.info, currentVersion) && cache.skippedVersion !== cache.info.version) {
        const fallback = { ...cache.info, ok: true, hasUpdate: true, currentVersion, cached: true };
        state.latest = fallback;
        return fallback;
      }
      return res || { ok: false, error: '检查更新失败' };
    } catch (e) {
      if (silent && !desktop && cache.info && available(cache.info, currentVersion) && cache.skippedVersion !== cache.info.version) {
        const fallback = { ...cache.info, ok: true, hasUpdate: true, currentVersion, cached: true };
        state.latest = fallback;
        return fallback;
      }
      return { ok: false, error: e?.message || '检查更新失败' };
    } finally {
      state.checking = false;
    }
  }

  function getCached(currentVersion) {
    const cache = readCache();
    const info = state.latest || cache.info;
    if (!available(info, currentVersion)) return null;
    if (cache.skippedVersion && cache.skippedVersion === info.version) return null;
    return info;
  }

  function skipVersion(version) {
    const v = normalizeVersion(version);
    if (!v) return;
    writeCache({ skippedVersion: v });
  }

  function download(info, onEvent) {
    if (!info?.assetUrl) {
      openUrl(info?.htmlUrl || RELEASES_URL);
      return;
    }
    if (!desktop && !window.HXNative?.downloadUpdate) {
      openUrl(info.assetUrl || info.htmlUrl || RELEASES_URL);
      return;
    }
    if (state.downloading) return;
    state.downloading = true;
    state.percent = 0;
    state.loaded = 0;
    state.total = Number(info.assetSize || 0);
    state.ready = false;
    state.needPermission = false;
    state.error = '';

    const id = 'd' + (++cbSeq);
    cbs[id] = ev => {
      if (!ev) return;
      if (ev.state === 'progress') {
        state.percent = Number(ev.percent ?? 0);
        state.loaded = Number(ev.loaded ?? 0);
        state.total = Number(ev.total ?? state.total);
      } else if (ev.state === 'ready') {
        state.downloading = false;
        state.percent = 100;
        state.ready = true;
        state.needPermission = false;
        delete cbs[id];
      } else if (ev.state === 'need_permission') {
        state.downloading = false;
        state.percent = 100;
        state.ready = true;
        state.needPermission = true;
        delete cbs[id];
      } else if (ev.state === 'cancelled' || ev.state === 'error') {
        state.downloading = false;
        state.error = ev.state === 'error' ? String(ev.message || '下载失败') : '';
        delete cbs[id];
      }
      if (onEvent) onEvent(ev);
    };
    try {
      if (desktop) {
        const listen = e=>{
          if (e.data?.type!=='download') return;
          if (e.data.state!=='progress') desktop.removeEventListener('message',listen);
          cbs[id]?.(e.data);
        };
        desktop.addEventListener('message',listen);
        desktop.postMessage('download');
        return;
      }
      HXNative.downloadUpdate(JSON.stringify({
        url: info.assetUrl,
        fileName: info.assetName || `HFUTBox-${info.version || 'update'}.apk`,
        size: Number(info.assetSize || 0),
        sha256: info.sha256 || ''
      }), `window.__hxUpdCB('${id}',`);
    } catch (e) {
      state.downloading = false;
      state.error = e?.message || '启动下载失败';
      delete cbs[id];
      if (onEvent) onEvent({ state: 'error', message: state.error });
    }
  }

  function cancel() {
    if (desktop) {
      state.ready = false;
      desktop.postMessage('cancel');
    }
    if (window.HXNative?.cancelUpdate) HXNative.cancelUpdate();
  }

  function installPending() {
    if (desktop) desktop.postMessage('install');
    if (window.HXNative?.installPendingUpdate) HXNative.installPendingUpdate();
  }

  function openUrl(url) {
    const safe = String(url || RELEASES_URL);
    if (!safe.startsWith('https://')) return;
    if (window.HXNative?.openUrl) HXNative.openUrl(safe);
    else if (desktop) desktop.postMessage(JSON.stringify({ cmd: 'openExternal', url: safe }));
    else window.open(safe, '_blank', 'noopener');
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n <= 0) return '';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function clearCache() {
    try { localStorage.removeItem(CACHE_KEY); } catch { }
    state.latest = null;
  }

  window.AppUpdater = {
    REPO,
    REPO_URL,
    RELEASES_URL,
    state,
    compareVersions,
    normalizeVersion,
    check,
    getCached,
    skipVersion,
    download,
    cancel,
    installPending,
    openUrl,
    formatBytes,
    formatDate,
    clearCache
  };
})();
