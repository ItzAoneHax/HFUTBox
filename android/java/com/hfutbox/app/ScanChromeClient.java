package com.hfutbox.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

/**
 * 扫一扫支持：
 *  - onPermissionRequest：页面 getUserMedia 取景时授予摄像头（应用已持有运行时权限时）
 *  - onShowFileChooser：接住「从相册识别」的 <input type=file>（独立顶层类，规避 d8 对
 *    匿名 WebChromeClient 子类的 dex 内部错误）
 */
public class ScanChromeClient extends WebChromeClient {

  static final int REQ_CAMERA = 9001;
  static final int REQ_FILE = 9002;

  private final Activity act;
  private ValueCallback<Uri[]> fileCallback;

  ScanChromeClient(Activity act) { this.act = act; }

  @Override
  public void onPermissionRequest(final PermissionRequest request) {
    act.runOnUiThread(() -> {
      if (act.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
          && request.getResources() != null) {
        request.grant(request.getResources());
      } else {
        request.deny();
      }
    });
  }

  @Override
  public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb,
                                   FileChooserParams params) {
    if (fileCallback != null) fileCallback.onReceiveValue(null);
    fileCallback = cb;
    String[] accepts = params != null ? params.getAcceptTypes() : null;
    boolean imageOnly = accepts != null && accepts.length > 0;
    if (imageOnly) {
      for (String a : accepts) {
        if (a == null || a.trim().isEmpty() || !a.trim().startsWith("image/")) {
          imageOnly = false;
          break;
        }
      }
    }
    Intent i = new Intent(Intent.ACTION_GET_CONTENT);
    i.addCategory(Intent.CATEGORY_OPENABLE);
    i.setType(imageOnly ? "image/*" : "*/*");
    if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
      i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
    }
    try {
      act.startActivityForResult(Intent.createChooser(i, imageOnly ? "选择图片" : "选择附件"), REQ_FILE);
    } catch (Exception e) {
      fileCallback = null;
      return false;
    }
    return true;
  }

  /** MainActivity.onActivityResult 转发（兼容单选与多选 ClipData） */
  void onFileResult(int result, Intent data) {
    if (fileCallback == null) return;
    Uri[] out = null;
    if (result == Activity.RESULT_OK && data != null) {
      if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
        int n = data.getClipData().getItemCount();
        out = new Uri[n];
        for (int k = 0; k < n; k++) out[k] = data.getClipData().getItemAt(k).getUri();
      } else if (data.getData() != null) {
        out = new Uri[]{ data.getData() };
      }
    }
    fileCallback.onReceiveValue(out);
    fileCallback = null;
  }
}
