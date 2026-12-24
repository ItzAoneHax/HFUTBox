package com.hfutbox.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * 极简私有文件 ContentProvider（无 AndroidX 依赖）：
 * 仅暴露 cacheDir/updates/ 目录下的单个 APK 安装包，供系统安装器通过 content:// 读取。
 */
public class UpdateFileProvider extends ContentProvider {

  static String authority(Context ctx) {
    return ctx.getPackageName() + ".updateprovider";
  }

  static File updatesDir(Context ctx) {
    return new File(ctx.getCacheDir(), "updates");
  }

  static Uri getUriForApk(Context ctx, File apk) {
    return new Uri.Builder()
        .scheme("content")
        .authority(authority(ctx))
        .appendPath(apk.getName())
        .build();
  }

  private File resolveSafeApk(Uri uri) throws FileNotFoundException {
    Context ctx = getContext();
    if (ctx == null || uri == null) throw new FileNotFoundException("invalid context");
    String name = uri.getLastPathSegment();
    if (name == null || name.isEmpty()
        || name.contains("/") || name.contains("\\") || name.contains("..")
        || !name.toLowerCase(java.util.Locale.ROOT).endsWith(".apk")) {
      throw new FileNotFoundException("invalid apk name");
    }
    try {
      File dir = updatesDir(ctx).getCanonicalFile();
      File target = new File(dir, name).getCanonicalFile();
      if (!target.getPath().startsWith(dir.getPath() + File.separator) || !target.isFile()) {
        throw new FileNotFoundException("apk not found");
      }
      return target;
    } catch (IOException e) {
      throw new FileNotFoundException("resolve failed");
    }
  }

  @Override
  public boolean onCreate() {
    return true;
  }

  @Override
  public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    if (mode != null && !mode.equals("r")) {
      throw new SecurityException("read-only provider");
    }
    return ParcelFileDescriptor.open(resolveSafeApk(uri), ParcelFileDescriptor.MODE_READ_ONLY);
  }

  @Override
  public Cursor query(Uri uri, String[] projection, String selection,
                      String[] selectionArgs, String sortOrder) {
    try {
      File f = resolveSafeApk(uri);
      String[] cols = projection != null ? projection
          : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
      Object[] row = new Object[cols.length];
      for (int i = 0; i < cols.length; i++) {
        if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
        else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
      }
      MatrixCursor c = new MatrixCursor(cols, 1);
      c.addRow(row);
      return c;
    } catch (FileNotFoundException e) {
      return null;
    }
  }

  @Override
  public String getType(Uri uri) {
    return "application/vnd.android.package-archive";
  }

  @Override
  public Uri insert(Uri uri, ContentValues values) {
    throw new UnsupportedOperationException("read-only");
  }

  @Override
  public int delete(Uri uri, String selection, String[] selectionArgs) {
    throw new UnsupportedOperationException("read-only");
  }

  @Override
  public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
    throw new UnsupportedOperationException("read-only");
  }
}
