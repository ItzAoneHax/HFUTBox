package com.huixin.monitor;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;

/** 应用私有目录下的 JSON 文件读写（auth.json / snaps.json） */
public class Io {

  static File file(Context c, String name) {
    return new File(c.getFilesDir(), name);
  }

  static JSONObject readObj(Context c, String name) {
    try {
      String t = read(file(c, name));
      return t.trim().isEmpty() ? null : new JSONObject(t);
    } catch (Exception e) {
      return null;
    }
  }

  static JSONArray readArr(Context c, String name) {
    try {
      String t = read(file(c, name));
      return t.trim().isEmpty() ? new JSONArray() : new JSONArray(t);
    } catch (Exception e) {
      return null;
    }
  }

  static synchronized void write(File f, String text) throws IOException {
    File tmp = new File(f.getParentFile(), f.getName() + ".tmp");
    try (Writer w = new OutputStreamWriter(new FileOutputStream(tmp), "UTF-8")) {
      w.write(text);
    }
    if (!tmp.renameTo(f)) {
      // Windows 风格文件系统上 rename 覆盖可能失败，退回先删后改
      f.delete();
      if (!tmp.renameTo(f)) throw new IOException("rename failed: " + f);
    }
  }

  private static String read(File f) throws IOException {
    StringBuilder sb = new StringBuilder();
    try (BufferedReader r = new BufferedReader(
        new InputStreamReader(new FileInputStream(f), "UTF-8"))) {
      String line;
      while ((line = r.readLine()) != null) sb.append(line);
    }
    return sb.toString();
  }
}
