package com.hfutbox.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.MifareClassic;
import android.nfc.tech.NfcA;
import android.nfc.tech.NfcB;
import android.os.Bundle;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 免 Root NFC 贴卡协议诊断（严格只读，绝不发送扣款/写扇区/修改密钥指令）：
 *  - 识别物理层 UID、ATQA、SAK 与技术栈（判断纯 M1 / 纯 CPU / M1+CPU 双模）
 *  - ISO-DEP（CPU 卡）：探测 MF / PSE / PPSE / 1001 / 常见校园一卡通 AID，
 *    读取免密电子钱包余额、公开 EF 文件与近几笔脱机交易明细（确认食堂扣款通道）
 *  - 命中新中新 SYNJONES 应用后，把 0x01–0x1E 全 SFI 的免密文件扫一遍
 *  - 将真卡 FCI / 公开文件 / 记录落盘为 HCE 应答档案（hce_profile.json），
 *    供 HceApduService 模拟应答食堂 POS 机
 *  - MIFARE Classic（M1 卡）：用常见出厂默认密钥审计各扇区加密分布
 */
public class NfcProbe {

  private static final String AID_SYNJONES = "53594E4A4F4E4553";
  static final String HCE_PROFILE_FILE = "hce_profile.json";

  interface Listener {
    void onTagResult(JSONObject result);
  }

  private static final int READER_FLAGS =
      NfcAdapter.FLAG_READER_NFC_A
          | NfcAdapter.FLAG_READER_NFC_B
          | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;

  private static final byte[][] DEFAULT_M1_KEYS = {
      hex("FFFFFFFFFFFF"),
      hex("A0A1A2A3A4A5"),
      hex("D3F7D3F7D3F7"),
      hex("000000000000"),
      hex("B0B1B2B3B4B5"),
      hex("AABBCCDDEEFF"),
      hex("4D3A99C351DD"),
      hex("1A982C7E459A")
  };

  private static final String[][] CANDIDATE_SELECTS = {
      {"MF (3F00)", "00A40000023F00"},
      {"PSE (1PAY.SYS.DDF01)", "00A404000E315041592E5359532E4444463031"},
      {"PPSE (2PAY.SYS.DDF01)", "00A404000E325041592E5359532E4444463031"},
      {"电子钱包 ADF (1001)", "00A40000021001"},
      {"应用目录 ADF (1002)", "00A40000021002"},
      {"校园目录 DF01", "00A4000002DF01"},
      {"校园目录 DF02", "00A4000002DF02"},
      {"校园目录 DF03", "00A4000002DF03"},
      {"校园目录 DF04", "00A4000002DF04"},
      {"住建部/PBOC 一卡通", "00A4040009A00000000386980701"},
      {"教育一卡通 EDCPAY", "00A404000BD156000001454443504159"},
      {"交通联合 T-Union", "00A4040008A000000632010105"},
      {"银联 PBOC (A000000333)", "00A4040008A000000333010101"}
  };

  static JSONObject status(Context ctx) {
    JSONObject o = new JSONObject();
    try {
      NfcAdapter adapter = NfcAdapter.getDefaultAdapter(ctx);
      o.put("supported", adapter != null);
      o.put("enabled", adapter != null && adapter.isEnabled());
    } catch (Exception ignored) {}
    return o;
  }

  static boolean start(Activity act, final Listener cb) {
    NfcAdapter adapter = NfcAdapter.getDefaultAdapter(act);
    if (adapter == null || !adapter.isEnabled()) return false;
    Bundle opts = new Bundle();
    opts.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 350);
    adapter.enableReaderMode(act, tag -> {
      JSONObject out = probeTag(tag, act);
      if (cb != null) cb.onTagResult(out);
    }, READER_FLAGS, opts);
    return true;
  }

  static void stop(Activity act) {
    try {
      NfcAdapter adapter = NfcAdapter.getDefaultAdapter(act);
      if (adapter != null) adapter.disableReaderMode(act);
    } catch (Exception ignored) {}
  }

  static void openSettings(Activity act) {
    try {
      act.startActivity(new Intent(Settings.ACTION_NFC_SETTINGS));
    } catch (Exception e) {
      try { act.startActivity(new Intent(Settings.ACTION_SETTINGS)); } catch (Exception ignored) {}
    }
  }

  static JSONObject probeTag(Tag tag, Context ctx) {
    JSONObject out = new JSONObject();
    try {
      out.put("ts", System.currentTimeMillis());
      byte[] id = tag.getId();
      out.put("uidHex", toHexSpaced(id));
      out.put("uidRaw", toHex(id));
      out.put("uidLen", id == null ? 0 : id.length);
      if (id != null && id.length == 4) {
        long be = ((id[0] & 0xFFL) << 24) | ((id[1] & 0xFFL) << 16)
            | ((id[2] & 0xFFL) << 8) | (id[3] & 0xFFL);
        long le = ((id[3] & 0xFFL) << 24) | ((id[2] & 0xFFL) << 16)
            | ((id[1] & 0xFFL) << 8) | (id[0] & 0xFFL);
        out.put("uidDecBe", String.format(Locale.US, "%010d", be));
        out.put("uidDecLe", String.format(Locale.US, "%010d", le));
      }

      JSONArray techs = new JSONArray();
      boolean hasIsoDep = false, hasM1 = false, hasNfcA = false, hasNfcB = false;
      for (String t : tag.getTechList()) {
        String shortName = t.substring(t.lastIndexOf('.') + 1);
        techs.put(shortName);
        if ("IsoDep".equals(shortName)) hasIsoDep = true;
        if ("MifareClassic".equals(shortName)) hasM1 = true;
        if ("NfcA".equals(shortName)) hasNfcA = true;
        if ("NfcB".equals(shortName)) hasNfcB = true;
      }
      out.put("techs", techs);

      int sak = -1;
      String atqa = "";
      if (hasNfcA) {
        NfcA na = NfcA.get(tag);
        if (na != null) {
          atqa = toHexSpaced(na.getAtqa());
          sak = na.getSak() & 0xFF;
          out.put("atqa", atqa);
          out.put("sak", sak);
          out.put("sakHex", String.format(Locale.US, "0x%02X", sak));
        }
      } else if (hasNfcB) {
        NfcB nb = NfcB.get(tag);
        if (nb != null) {
          out.put("appData", toHex(nb.getApplicationData()));
          out.put("protoInfo", toHex(nb.getProtocolInfo()));
        }
      }

      // 先做 ISO-DEP（CPU）只读探测（耗时短且不触发 M1 HALT 复位）
      JSONObject isoInfo = null;
      if (hasIsoDep) {
        isoInfo = probeIsoDep(tag, ctx);
        out.put("isoDep", isoInfo);
      }

      // 再做 M1 默认密钥扇区审计
      JSONObject m1Info = null;
      if (hasM1 || sak == 0x08 || sak == 0x18 || sak == 0x28 || sak == 0x38) {
        m1Info = probeMifare(tag, hasM1);
        out.put("mifare", m1Info);
      }

      // 判定卡型与结论
      String kind = classifyKind(sak, hasIsoDep, hasM1, hasNfcB);
      out.put("cardKind", kind);
      out.put("kindLabel", kindLabel(kind, sak));
      out.put("verdict", buildVerdict(kind, sak, isoInfo, m1Info));
    } catch (Exception e) {
      try { out.put("error", e.getMessage() != null ? e.getMessage() : String.valueOf(e)); }
      catch (Exception ignored) {}
    }
    return out;
  }

  private static String classifyKind(int sak, boolean hasIsoDep, boolean hasM1, boolean hasNfcB) {
    if (sak == 0x28 || sak == 0x38 || (hasIsoDep && hasM1)) return "dual";
    if (sak == 0x20 || hasIsoDep) return "cpu";
    if (sak == 0x08 || sak == 0x18 || hasM1) return "m1";
    if (sak == 0x00) return "ultralight";
    if (hasNfcB) return "nfcb";
    return "other";
  }

  private static String kindLabel(String kind, int sak) {
    if ("dual".equals(kind)) return "M1 + CPU 双模复合卡" + (sak >= 0 ? String.format(Locale.US, "（SAK 0x%02X）", sak) : "");
    if ("cpu".equals(kind)) return "纯 CPU 智能卡（ISO 14443-4）";
    if ("m1".equals(kind)) return sak == 0x18 ? "MIFARE Classic 4K（纯 M1）" : "MIFARE Classic 1K（纯 M1）";
    if ("ultralight".equals(kind)) return "MIFARE Ultralight / NTAG";
    if ("nfcb".equals(kind)) return "ISO 14443-B 非接触卡";
    return "其他 ISO 14443-A 卡片";
  }

  private static JSONObject probeIsoDep(Tag tag, Context ctx) {
    JSONObject info = new JSONObject();
    IsoDep iso = IsoDep.get(tag);
    if (iso == null) return info;
    JSONObject selects = new JSONObject();
    JSONObject files = new JSONObject();
    JSONObject records = new JSONObject();
    boolean synjonesScanned = false;
    try {
      iso.connect();
      iso.setTimeout(2000);
      byte[] hist = iso.getHistoricalBytes();
      if (hist != null && hist.length > 0) info.put("historical", toHexSpaced(hist));
      byte[] hiLayer = iso.getHiLayerResponse();
      if (hiLayer != null && hiLayer.length > 0) info.put("hiLayer", toHexSpaced(hiLayer));

      JSONArray hits = new JSONArray();
      Set<String> discoveredAids = new LinkedHashSet<>();
      Double epBalance = null;
      Double edBalance = null;
      String balanceSource = null;
      JSONArray txList = new JSONArray();
      JSONArray efReads = new JSONArray();
      Set<String> seenEf = new LinkedHashSet<>();

      for (String[] cand : CANDIDATE_SELECTS) {
        byte[] resp = transceive(iso, hex(cand[1]));
        if (resp == null || resp.length < 2) continue;
        int sw = swOf(resp);
        if (sw == 0x9000) {
          byte[] data = bodyOf(resp);
          String selAid = selectAidOf(cand[1]);
          JSONObject hit = new JSONObject();
          hit.put("name", cand[0]);
          hit.put("cmd", cand[1]);
          hit.put("aid", selAid);
          hit.put("fci", toHex(data));
          hits.put(hit);
          registerSelect(selects, selAid, data);

          // 若命中 PSE/PPSE，顺便读 SFI 1 目录记录提取所有 4F AID
          if (cand[0].startsWith("PSE") || cand[0].startsWith("PPSE")) {
            extractTlvAids(data, discoveredAids);
            for (int rec = 1; rec <= 5; rec++) {
              byte[] r = transceive(iso, new byte[]{0x00, (byte) 0xB2, (byte) rec, 0x0C, 0x00});
              if (r == null || swOf(r) != 0x9000 || r.length <= 2) break;
              byte[] body = bodyOf(r);
              extractTlvAids(body, discoveredAids);
              try {
                records.put(String.format(Locale.US, "0x01:%d", rec), toHex(body));
              } catch (Exception ignored) {}
            }
          }

          // 命中应用目录后尝试只读查询脱机余额、公开基本文件与最近流水
          if (!cand[0].startsWith("MF") && !cand[0].startsWith("PSE") && !cand[0].startsWith("PPSE")) {
            epBalance = tryReadBalance(iso, (byte) 0x02, epBalance);
            if (epBalance != null && balanceSource == null) balanceSource = cand[0];
            edBalance = tryReadBalance(iso, (byte) 0x01, edBalance);
            tryReadPublicFiles(iso, cand[0], efReads, seenEf, files);
            if (txList.length() == 0) tryReadTxLog(iso, cand[0], txList);
            // 新中新 SYNJONES：全 SFI 0x01–0x1E 免密扫描（同时补全 HCE 应答档案）
            if (!synjonesScanned && isSynjonesApp(cand[0], selAid, data)) {
              synjonesScanned = true;
              info.put("sfiScan", scanSfiRange(iso, cand[0], files, records, 0x01, 0x1E));
            }
          }
        }
      }

      // 对从 PSE/PPSE 发现的自定义 AID 再做一次探测
      for (String aidHex : discoveredAids) {
        byte[] aid = hex(aidHex);
        if (aid.length < 5 || aid.length > 16) continue;
        byte[] sel = new byte[5 + aid.length];
        sel[0] = 0x00; sel[1] = (byte) 0xA4; sel[2] = 0x04; sel[3] = 0x00; sel[4] = (byte) aid.length;
        System.arraycopy(aid, 0, sel, 5, aid.length);
        byte[] resp = transceive(iso, sel);
        if (resp != null && swOf(resp) == 0x9000) {
          String label = "发现 AID (" + aidHex + ")";
          byte[] data = bodyOf(resp);
          JSONObject hit = new JSONObject();
          hit.put("name", label);
          hit.put("cmd", toHex(sel));
          hit.put("aid", aidHex);
          hit.put("fci", toHex(data));
          hits.put(hit);
          registerSelect(selects, aidHex, data);
          epBalance = tryReadBalance(iso, (byte) 0x02, epBalance);
          if (epBalance != null && balanceSource == null) balanceSource = label;
          edBalance = tryReadBalance(iso, (byte) 0x01, edBalance);
          tryReadPublicFiles(iso, label, efReads, seenEf, files);
          if (txList.length() == 0) tryReadTxLog(iso, label, txList);
          if (!synjonesScanned && isSynjonesApp(label, aidHex, data)) {
            synjonesScanned = true;
            info.put("sfiScan", scanSfiRange(iso, label, files, records, 0x01, 0x1E));
          }
        }
      }

      info.put("hits", hits);
      if (epBalance != null) {
        info.put("epBalance", epBalance);
        info.put("balanceSource", balanceSource);
      }
      if (edBalance != null) info.put("edBalance", edBalance);
      info.put("efReads", efReads);
      info.put("txList", txList);

      // 把真卡 FCI / 公开文件 / 记录落盘成 HCE 应答档案（仅本次成功选中应用时覆盖，避免误清空）
      if (ctx != null && selects.length() > 0) {
        try {
          JSONObject profile = new JSONObject();
          profile.put("version", 1);
          profile.put("updatedAt", System.currentTimeMillis());
          profile.put("uid", toHexSpaced(tag.getId()));
          profile.put("selects", selects);
          profile.put("files", files);
          profile.put("records", records);
          Io.write(Io.file(ctx, HCE_PROFILE_FILE), profile.toString());
          info.put("hceProfileSaved", true);
        } catch (Exception ignored) {}
      }
    } catch (Exception e) {
      try { info.put("error", e.getMessage() != null ? e.getMessage() : "ISO-DEP 读取中断（请保持贴卡不动约 2 秒）"); }
      catch (Exception ignored) {}
    } finally {
      try { iso.close(); } catch (Exception ignored) {}
    }
    return info;
  }

  private static Double tryReadBalance(IsoDep iso, byte p2, Double existing) {
    if (existing != null) return existing;
    byte[] r = transceive(iso, new byte[]{(byte) 0x80, 0x5C, 0x00, p2, 0x04});
    if (r != null && swOf(r) == 0x9000 && r.length >= 6) {
      long fen = ((r[0] & 0xFFL) << 24) | ((r[1] & 0xFFL) << 16)
          | ((r[2] & 0xFFL) << 8) | (r[3] & 0xFFL);
      if (fen >= 0 && fen < 100000000L) return fen / 100.0;
    }
    return null;
  }

  private static void tryReadPublicFiles(IsoDep iso, String adf, JSONArray out, Set<String> seen, JSONObject files) {
    int[][] sfis = {{0x15, 0x95}, {0x16, 0x96}, {0x05, 0x85}};
    for (int[] sfi : sfis) {
      String key = adf + ":" + sfi[0];
      if (seen.contains(key)) continue;
      byte[] r = transceive(iso, new byte[]{0x00, (byte) 0xB0, (byte) sfi[1], 0x00, 0x00});
      if (r != null && swOf(r) == 0x9000 && r.length > 2) {
        seen.add(key);
        byte[] body = bodyOf(r);
        try {
          JSONObject ef = new JSONObject();
          ef.put("adf", adf);
          ef.put("sfi", String.format(Locale.US, "0x%02X", sfi[0]));
          ef.put("len", body.length);
          // 报告仅展示脱敏长度与前 12 字节特征，避免截屏泄露姓名/学号；完整字节只落盘给 HCE 应答
          int sample = Math.min(body.length, 12);
          byte[] head = new byte[sample];
          System.arraycopy(body, 0, head, 0, sample);
          ef.put("headHex", toHexSpaced(head));
          out.put(ef);
          if (files != null) files.put(String.format(Locale.US, "0x%02X", sfi[0]), toHex(body));
        } catch (Exception ignored) {}
      }
    }
  }

  /**
   * 全 SFI 0x01–0x1E 免密扫描：对每个 SFI 先试 READ BINARY（短 EF），
   * 再试 READ RECORD（记录 1–4，遇到第一条读不到即停）。
   * 命中的完整字节写入 files / records 供 HCE 服务原样应答，报告只返回前 16 字节特征。
   */
  private static JSONObject scanSfiRange(IsoDep iso, String adf, JSONObject files, JSONObject records, int from, int to) {
    JSONObject scan = new JSONObject();
    JSONArray hits = new JSONArray();
    int probed = 0, binaryHits = 0, recordHits = 0;
    boolean aborted = false;
    for (int sfi = from; sfi <= to && !aborted; sfi++) {
      probed++;
      String sfiKey = String.format(Locale.US, "0x%02X", sfi);
      byte[] rb = transceive(iso, new byte[]{0x00, (byte) 0xB0, (byte) (0x80 | sfi), 0x00, 0x00});
      if (rb == null) { aborted = true; break; }
      if (swOf(rb) == 0x9000 && rb.length > 2) {
        byte[] body = bodyOf(rb);
        binaryHits++;
        try {
          files.put(sfiKey, toHex(body));
          JSONObject h = new JSONObject();
          h.put("sfi", sfiKey);
          h.put("method", "READ BINARY");
          h.put("len", body.length);
          h.put("headHex", toHexSpaced(headBytes(body, 16)));
          hits.put(h);
        } catch (Exception ignored) {}
      }
      for (int rec = 1; rec <= 4; rec++) {
        byte[] rr = transceive(iso, new byte[]{0x00, (byte) 0xB2, (byte) rec, (byte) ((sfi << 3) | 0x04), 0x00});
        if (rr == null) { aborted = true; break; }
        if (swOf(rr) != 0x9000 || rr.length <= 2) break;
        byte[] body = bodyOf(rr);
        try {
          records.put(sfiKey + ":" + rec, toHex(body));
          if (rec == 1) {
            recordHits++;
            JSONObject h = new JSONObject();
            h.put("sfi", sfiKey);
            h.put("method", "READ RECORD");
            h.put("len", body.length);
            h.put("headHex", toHexSpaced(headBytes(body, 16)));
            hits.put(h);
          }
        } catch (Exception ignored) {}
      }
    }
    try {
      scan.put("adf", adf);
      scan.put("from", String.format(Locale.US, "0x%02X", from));
      scan.put("to", String.format(Locale.US, "0x%02X", to));
      scan.put("probed", probed);
      scan.put("binaryHits", binaryHits);
      scan.put("recordHits", recordHits);
      scan.put("hits", hits);
      if (aborted) scan.put("partial", true);
    } catch (Exception ignored) {}
    return scan;
  }

  private static boolean isSynjonesApp(String name, String selectedAid, byte[] fci) {
    if (AID_SYNJONES.equalsIgnoreCase(selectedAid)) return true;
    if ("1001".equalsIgnoreCase(selectedAid)) return true;
    if (AID_SYNJONES.equalsIgnoreCase(extractFciAid(fci))) return true;
    return name != null && (name.contains("1001") || name.toUpperCase(Locale.US).contains("SYNJONES"));
  }

  private static void registerSelect(JSONObject selects, String aidHex, byte[] fci) {
    if (selects == null || fci == null) return;
    try {
      String fciHex = toHex(fci);
      if (aidHex != null && !aidHex.isEmpty()) selects.put(aidHex, fciHex);
      String fciAid = extractFciAid(fci);
      if (!fciAid.isEmpty() && !fciAid.equalsIgnoreCase(aidHex)) selects.put(fciAid, fciHex);
    } catch (Exception ignored) {}
  }

  /** 取 SELECT 指令（00 A4 .. Lc AID）里的 AID 十六进制 */
  private static String selectAidOf(String cmdHex) {
    byte[] c = hex(cmdHex);
    if (c.length >= 5 && (c[0] & 0xFF) == 0x00 && (c[1] & 0xFF) == 0xA4) {
      int lc = c[4] & 0xFF;
      if (lc > 0 && 5 + lc <= c.length) return toHex(c, 5, lc);
    }
    return "";
  }

  /** 从 FCI 里取 tag 0x84 的 DF 名（部分卡 SELECT 1001 返回的 FCI 内嵌 SYNJONES AID） */
  private static String extractFciAid(byte[] fci) {
    if (fci == null) return "";
    for (int i = 0; i + 2 < fci.length; i++) {
      if ((fci[i] & 0xFF) == 0x84) {
        int len = fci[i + 1] & 0xFF;
        if (len >= 5 && len <= 16 && i + 2 + len <= fci.length) return toHex(fci, i + 2, len);
      }
    }
    return "";
  }

  private static byte[] headBytes(byte[] b, int n) {
    int len = Math.min(b == null ? 0 : b.length, n);
    byte[] out = new byte[len];
    if (len > 0) System.arraycopy(b, 0, out, 0, len);
    return out;
  }

  private static void tryReadTxLog(IsoDep iso, String adf, JSONArray out) {
    for (int i = 1; i <= 5; i++) {
      byte[] r = transceive(iso, new byte[]{0x00, (byte) 0xB2, (byte) i, (byte) 0xC4, 0x00});
      if (r == null || swOf(r) != 0x9000) break;
      byte[] b = bodyOf(r);
      if (b.length < 23) continue;
      int seq = ((b[0] & 0xFF) << 8) | (b[1] & 0xFF);
      long fen = ((b[5] & 0xFFL) << 24) | ((b[6] & 0xFFL) << 16)
          | ((b[7] & 0xFFL) << 8) | (b[8] & 0xFFL);
      int type = b[9] & 0xFF;
      if (fen == 0 && seq == 0 && type == 0) continue;
      String term = toHex(b, 10, 6);
      String date = toHex(b, 16, 4);
      String time = toHex(b, 20, 3);
      String typeName = type == 0x02 ? "圈存/充值"
          : (type == 0x05 || type == 0x06 || type == 0x09) ? "消费"
          : String.format(Locale.US, "类型 0x%02X", type);
      try {
        JSONObject tx = new JSONObject();
        tx.put("adf", adf);
        tx.put("seq", seq);
        tx.put("yuan", fen / 100.0);
        tx.put("type", typeName);
        tx.put("terminal", term);
        if (date.length() == 8 && time.length() == 6) {
          tx.put("time", date.substring(0, 4) + "-" + date.substring(4, 6) + "-" + date.substring(6, 8)
              + " " + time.substring(0, 2) + ":" + time.substring(2, 4) + ":" + time.substring(4, 6));
        }
        out.put(tx);
      } catch (Exception ignored) {}
    }
  }

  /** 自动处理 61 XX（GET RESPONSE）与 6C XX（正确 Le 重发） */
  private static byte[] transceive(IsoDep iso, byte[] cmd) {
    try {
      byte[] r = iso.transceive(cmd);
      if (r == null || r.length < 2) return r;
      int sw1 = r[r.length - 2] & 0xFF;
      int sw2 = r[r.length - 1] & 0xFF;
      if (sw1 == 0x6C && cmd.length >= 5) {
        byte[] retry = cmd.clone();
        retry[retry.length - 1] = (byte) sw2;
        r = iso.transceive(retry);
      } else if (sw1 == 0x61) {
        byte[] more = iso.transceive(new byte[]{0x00, (byte) 0xC0, 0x00, 0x00, (byte) sw2});
        if (more != null && more.length >= 2) {
          int prefixLen = r.length - 2;
          if (prefixLen > 0) {
            byte[] merged = new byte[prefixLen + more.length];
            System.arraycopy(r, 0, merged, 0, prefixLen);
            System.arraycopy(more, 0, merged, prefixLen, more.length);
            return merged;
          }
          return more;
        }
      }
      return r;
    } catch (Exception e) {
      return null;
    }
  }

  /** 从 TLV 字节流里提取 tag 0x4F（AID） */
  private static void extractTlvAids(byte[] data, Set<String> out) {
    if (data == null) return;
    for (int i = 0; i + 2 < data.length; i++) {
      if ((data[i] & 0xFF) == 0x4F) {
        int len = data[i + 1] & 0xFF;
        if (len >= 5 && len <= 16 && i + 2 + len <= data.length) {
          out.add(toHex(data, i + 2, len));
          i += 1 + len;
        }
      }
    }
  }

  private static JSONObject probeMifare(Tag tag, boolean techPresent) {
    JSONObject info = new JSONObject();
    try {
      MifareClassic mc = techPresent ? MifareClassic.get(tag) : null;
      if (mc == null) {
        info.put("hardwareSupported", false);
        info.put("note", "当前手机 NFC 芯片不支持原生 MIFARE Classic 扇区读写，但已通过 SAK 识别卡型");
        return info;
      }
      info.put("hardwareSupported", true);
      int sectors = mc.getSectorCount();
      info.put("sectorCount", sectors);
      info.put("blockCount", mc.getBlockCount());
      info.put("size", mc.getSize());

      mc.connect();
      mc.setTimeout(600);
      int openSectors = 0;
      int lockedSectors = 0;
      JSONArray list = new JSONArray();
      String block0 = null;

      boolean interrupted = false;
      for (int s = 0; s < sectors; s++) {
        if (!mc.isConnected()) { interrupted = true; break; }
        String keyA = null, keyB = null;
        for (byte[] k : DEFAULT_M1_KEYS) {
          try {
            if (mc.authenticateSectorWithKeyA(s, k)) {
              keyA = toHex(k);
              if (s == 0 && block0 == null) {
                try { block0 = toHexSpaced(mc.readBlock(0)); } catch (Exception ignored) {}
              }
              break;
            }
          } catch (Exception e) { interrupted = true; break; }
        }
        if (interrupted) break;
        if (keyA == null) {
          for (byte[] k : DEFAULT_M1_KEYS) {
            try {
              if (mc.authenticateSectorWithKeyB(s, k)) {
                keyB = toHex(k);
                break;
              }
            } catch (Exception e) { interrupted = true; break; }
          }
        }
        if (interrupted) break;
        boolean open = keyA != null || keyB != null;
        if (open) openSectors++; else lockedSectors++;
        JSONObject sec = new JSONObject();
        sec.put("s", s);
        sec.put("open", open);
        if (keyA != null) sec.put("keyA", keyA);
        if (keyB != null) sec.put("keyB", keyB);
        list.put(sec);
      }
      if (interrupted) info.put("partial", true);

      info.put("openSectors", openSectors);
      info.put("lockedSectors", lockedSectors);
      info.put("sectors", list);
      if (block0 != null) info.put("block0", block0);
      try { mc.close(); } catch (Exception ignored) {}
    } catch (Exception e) {
      try {
        info.put("error", e.getMessage() != null ? e.getMessage() : "M1 扇区扫描中断（请贴紧保持 1 秒后重试）");
      } catch (Exception ignored) {}
    }
    return info;
  }

  private static JSONObject buildVerdict(String kind, int sak, JSONObject iso, JSONObject m1) {
    JSONObject v = new JSONObject();
    try {
      boolean hasCpuWallet = iso != null && (iso.has("epBalance") || iso.has("edBalance")
          || (iso.optJSONArray("txList") != null && iso.optJSONArray("txList").length() > 0));
      int cpuHits = iso != null && iso.optJSONArray("hits") != null ? iso.optJSONArray("hits").length() : 0;
      int locked = m1 != null ? m1.optInt("lockedSectors", -1) : -1;
      int open = m1 != null ? m1.optInt("openSectors", -1) : -1;

      if ("dual".equals(kind)) {
        v.put("level", "cpu");
        v.put("headline", hasCpuWallet
            ? "确诊：M1 + CPU 双模卡，食堂走 CPU 电子钱包"
            : "确诊：M1 + CPU 双模复合卡");
        List<String> reasons = new ArrayList<>();
        reasons.add("门禁只校验物理 UID，因此手机自带门禁模拟可以直接开门。");
        if (hasCpuWallet) {
          reasons.add("已从 CPU 应用层读到脱机电子钱包余额或消费流水，说明食堂 POS 机走 ISO-DEP 硬件密钥（3DES/SM4）认证，而非 UID 或 M1 扇区。");
        } else if (cpuHits > 0) {
          reasons.add("卡片响应了 " + cpuHits + " 个 CPU 应用目录，食堂消费走 ISO-DEP 加密交互，手机空壳 UID 模拟无法应答。");
        }
        if (locked > 0) {
          reasons.add("M1 侧同时存在 " + locked + " 个非默认密钥加密扇区（" + open + " 个默认密钥扇区）。");
        }
        v.put("summary", join(reasons));
        v.put("nextStep", hasCpuWallet
            ? "先开启下方「HCE 食堂 POS 嗅探探针」贴一次刷卡机抓完整 APDU：若出现 00 88 / 00 82 / 80 50 等加密指令即为分支 B，唯一技术路线为「宿舍副机贴真卡 + 主力机 HCE 局域网实时中继 APDU」（如 POS 机同时验 UID 则主力机需 Root 固定 UID）；若全程只有 SELECT / READ，则接近分支 A，可直接用已导出的真卡公开文件单机应答。"
            : "先开启下方「HCE 食堂 POS 嗅探探针」抓取 POS 完整 APDU 序列：出现 00 88 / 00 82 / 80 50 则为分支 B，需 APDU 实时中继；全程仅 SELECT/READ 则接近分支 A，可直接 HCE 应答。若老窗口走 M1 加密扇区，则可对 M1 侧做密钥恢复并写入 CUID/Chameleon。");
      } else if ("cpu".equals(kind)) {
        v.put("level", "cpu");
        v.put("headline", hasCpuWallet
            ? "确诊：纯 CPU 校园卡（食堂走 CPU 电子钱包）"
            : "确诊：纯 CPU 智能卡（ISO 14443-4）");
        v.put("summary", "门禁读头只读防冲突阶段的物理 UID，所以手机门禁模拟能过；食堂 POS 机通过 CPU 安全芯片执行加密消费认证（3DES/SM4），手机自带模拟卡没有对应 AID 与硬件私钥。");
        v.put("nextStep", "先用下方「HCE 食堂 POS 嗅探探针」抓取 POS 完整 APDU 序列确认分支 A/B：若仅 SELECT/READ，可直接用真卡公开文件 HCE 应答；若出现 00 88 / 80 50 等加密指令，硬件私钥无法导出，需走「副机贴真卡 + 主力机 HCE 实时转发 APDU（NFC Relay）」。");
      } else if ("m1".equals(kind)) {
        v.put("level", "m1");
        v.put("headline", locked > 0
            ? "确诊：纯 M1 加密卡（" + locked + " 个扇区已加密）"
            : "确诊：纯 MIFARE Classic（M1）卡");
        v.put("summary", locked > 0
            ? "手机自带门禁模拟仅复制了 0 扇区 UID（满足门禁），跳过了 " + locked + " 个使用自定义密钥的加密扇区，导致食堂 POS 机验证钱包扇区失败。"
            : "该卡为纯 M1 架构（SAK " + String.format(Locale.US, "0x%02X", sak) + "），门禁与食堂均在 M1 层工作。");
        v.put("nextStep", "可用 Proxmark3 / Chameleon Ultra 做嵌套攻击或对食堂 POS 机抓包（Mfkey32）恢复全部扇区 KeyA/KeyB，再写入 CUID 魔术卡或 Chameleon Ultra 实现 1:1 刷食堂（注意：脱机余额卡复制后不可与原卡交替使用，以免序号冲突锁卡）。");
      } else {
        v.put("level", "other");
        v.put("headline", "已读取卡片基础协议参数");
        v.put("summary", "已获取 UID、ATQA、SAK 与技术栈，可点击下方复制报告做进一步分析。");
        v.put("nextStep", "建议复制完整诊断报告核对卡片具体芯片与协议。");
      }
    } catch (Exception ignored) {}
    return v;
  }

  private static String join(List<String> list) {
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < list.size(); i++) {
      if (i > 0) sb.append('\n');
      sb.append(list.get(i));
    }
    return sb.toString();
  }

  private static int swOf(byte[] r) {
    if (r == null || r.length < 2) return -1;
    return ((r[r.length - 2] & 0xFF) << 8) | (r[r.length - 1] & 0xFF);
  }

  private static byte[] bodyOf(byte[] r) {
    if (r == null || r.length <= 2) return new byte[0];
    byte[] out = new byte[r.length - 2];
    System.arraycopy(r, 0, out, 0, out.length);
    return out;
  }

  private static byte[] hex(String s) {
    int n = s.length();
    byte[] out = new byte[n / 2];
    for (int i = 0; i < n; i += 2) {
      out[i / 2] = (byte) Integer.parseInt(s.substring(i, i + 2), 16);
    }
    return out;
  }

  private static String toHex(byte[] b) {
    return b == null ? "" : toHex(b, 0, b.length);
  }

  private static String toHex(byte[] b, int off, int len) {
    if (b == null || len <= 0) return "";
    StringBuilder sb = new StringBuilder(len * 2);
    for (int i = off; i < off + len && i < b.length; i++) {
      sb.append(String.format(Locale.US, "%02X", b[i] & 0xFF));
    }
    return sb.toString();
  }

  private static String toHexSpaced(byte[] b) {
    if (b == null || b.length == 0) return "";
    StringBuilder sb = new StringBuilder(b.length * 3);
    for (int i = 0; i < b.length; i++) {
      if (i > 0) sb.append(' ');
      sb.append(String.format(Locale.US, "%02X", b[i] & 0xFF));
    }
    return sb.toString();
  }
}
