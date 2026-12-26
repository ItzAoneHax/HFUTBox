package com.hfutbox.app;

import android.nfc.cardemulation.HostApduService;
import android.os.Bundle;

import org.json.JSONObject;

import java.util.Locale;

/**
 * HCE 食堂 POS 嗅探探针（仅由 HceProbe.start 临时启用，不参与任何扣款）：
 *  - SELECT 1PAY.SYS.DDF01 / 2PAY.SYS.DDF01 / SYNJONES：按真卡 FCI 应答
 *  - READ BINARY / READ RECORD：按真卡公开文件与记录应答；选中 PSE 且目录记录缺失时
 *    合成一条含 SYNJONES AID 的目录记录，诱导 POS 继续发后续握手 APDU
 *  - 其他指令（00 88 内部认证 / 00 82 外部认证 / 80 50 消费初始化 / 80 5C 读余额等）：
 *    不执行、仅记录并返回 6A81，用于判定 POS 属于分支 A 还是分支 B
 *  - 每条 POS→HCE 原始 APDU 与 HCE 应答都落盘并实时推给网页
 */
public class HceApduService extends HostApduService {

  private static final byte[] SW_9000 = {(byte) 0x90, 0x00};
  private static final byte[] SW_6A82 = {(byte) 0x6A, (byte) 0x82};
  private static final byte[] SW_6A83 = {(byte) 0x6A, (byte) 0x83};
  private static final byte[] SW_6A81 = {(byte) 0x6A, (byte) 0x81};

  private JSONObject profile;
  private long profileMtime = -1;
  private String selectedAid = "";

  private static final class Result {
    final byte[] resp;
    final String kind;
    final String note;
    Result(byte[] resp, String kind, String note) {
      this.resp = resp;
      this.kind = kind;
      this.note = note;
    }
  }

  private synchronized JSONObject profile() {
    try {
      java.io.File f = Io.file(this, HceProbe.PROFILE_FILE);
      long m = f.lastModified();
      if (profile == null || m != profileMtime) {
        profile = Io.readObj(this, HceProbe.PROFILE_FILE);
        profileMtime = m;
      }
    } catch (Exception e) {
      profile = null;
    }
    return profile;
  }

  @Override
  public byte[] processCommandApdu(byte[] cmd, Bundle extras) {
    String cmdHex = toHexSpaced(cmd);
    Result r;
    try {
      if (cmd == null || cmd.length < 4) {
        r = new Result(SW_6A82, "UNKNOWN", "APDU 过短");
      } else if ((cmd[0] & 0xFF) == 0x00 && (cmd[1] & 0xFF) == 0xA4) {
        r = handleSelect(cmd);
      } else if ((cmd[0] & 0xFF) == 0x00 && (cmd[1] & 0xFF) == 0xB0) {
        r = handleReadBinary(cmd);
      } else if ((cmd[0] & 0xFF) == 0x00 && (cmd[1] & 0xFF) == 0xB2) {
        r = handleReadRecord(cmd);
      } else if ((cmd[0] & 0xFF) == 0x00 && (cmd[1] & 0xFF) == 0xC0) {
        r = new Result(SW_6A82, "GET RESPONSE (00 C0)", "GET RESPONSE 无缓存数据");
      } else {
        r = new Result(SW_6A81, classify(cmd), authNote(cmd));
      }
    } catch (Throwable t) {
      r = new Result(SW_6A82, classify(cmd), "服务异常: " + t.getClass().getSimpleName());
    }
    log(cmdHex, toHexSpaced(r.resp), r.kind, r.note);
    return r.resp;
  }

  private Result handleSelect(byte[] cmd) {
    String aid = selectAid(cmd);
    selectedAid = aid;
    String label = HceProbe.aidLabel(aid);
    String kind = "SELECT " + label;
    String fciHex = null;
    JSONObject p = profile();
    JSONObject selects = p == null ? null : p.optJSONObject("selects");
    if (selects != null && !aid.isEmpty()) fciHex = selects.optString(aid, null);
    if (fciHex != null && !fciHex.isEmpty()) {
      return new Result(concat(hex(fciHex), SW_9000), kind, "按真卡 FCI 应答 (" + label + ")");
    }
    if (HceProbe.AID_PSE.equalsIgnoreCase(aid) || HceProbe.AID_PPSE.equalsIgnoreCase(aid)) {
      // 档案缺失时兜底：与校内真卡 PSE 同款 FCI（PPSE 仅替换 DF 名）
      String fallback = HceProbe.AID_PPSE.equalsIgnoreCase(aid)
          ? "6F15840E325041592E5359532E4444463031A503880101"
          : "6F15840E315041592E5359532E4444463031A503880101";
      return new Result(concat(hex(fallback), SW_9000), kind, "档案缺少 PSE，使用校内真卡同款 FCI 兜底");
    }
    return new Result(SW_6A82, kind, "真卡应答档案中没有该 AID");
  }

  private Result handleReadBinary(byte[] cmd) {
    int p1 = cmd[2] & 0xFF, p2 = cmd[3] & 0xFF, le = cmd.length > 4 ? (cmd[4] & 0xFF) : 0;
    JSONObject p = profile();
    JSONObject files = p == null ? null : p.optJSONObject("files");
    if ((p1 & 0x80) == 0) {
      return new Result(SW_6A82, "READ BINARY (当前 EF)", "非 SFI 方式读取，档案未收录");
    }
    int sfi = p1 & 0x1F;
    String key = String.format(Locale.US, "0x%02X", sfi);
    String kind = "READ BINARY SFI " + key;
    String dataHex = files == null ? null : files.optString(key, null);
    if (dataHex == null || dataHex.isEmpty()) {
      return new Result(SW_6A82, kind, "真卡该 SFI 无免密文件或未采集");
    }
    byte[] data = hex(dataHex);
    if (p2 >= data.length) {
      return new Result(SW_6A83, kind, "偏移超出文件长度");
    }
    int n = Math.min(data.length - p2, le == 0 ? 256 : le);
    byte[] out = new byte[n + 2];
    System.arraycopy(data, p2, out, 0, n);
    out[n] = (byte) 0x90;
    out[n + 1] = 0x00;
    return new Result(out, kind, "按真卡公开文件应答 (" + n + "B)");
  }

  private Result handleReadRecord(byte[] cmd) {
    int rec = cmd[2] & 0xFF;
    int p2 = cmd[3] & 0xFF;
    int sfi = (p2 >> 3) & 0x1F;
    boolean sfiForm = (p2 & 0x04) != 0;
    int effSfi = sfiForm ? sfi : 1;
    String key = String.format(Locale.US, "0x%02X:%d", effSfi, rec);
    JSONObject p = profile();
    JSONObject records = p == null ? null : p.optJSONObject("records");
    String dataHex = records == null ? null : records.optString(key, null);
    String kind = "READ RECORD SFI " + String.format(Locale.US, "0x%02X", effSfi) + " #" + rec;
    if (dataHex != null && !dataHex.isEmpty()) {
      byte[] data = hex(dataHex);
      return new Result(concat(data, SW_9000), kind, "按真卡记录应答 (" + data.length + "B)");
    }
    boolean pseSelected = selectedAid.isEmpty()
        || HceProbe.AID_PSE.equalsIgnoreCase(selectedAid)
        || HceProbe.AID_PPSE.equalsIgnoreCase(selectedAid);
    if (pseSelected && effSfi == 1 && rec == 1) {
      // 合成 PSE 目录记录（70 0C 61 0A 4F 08 SYNJONES），把 POS 引向 SELECT SYNJONES
      byte[] dir = hex("700C610A4F0853594E4A4F4E4553");
      return new Result(concat(dir, SW_9000), kind, "合成 PSE 目录记录（含 SYNJONES AID），诱导 POS 继续握手");
    }
    return new Result(SW_6A83, kind, "无更多记录");
  }

  private static String classify(byte[] cmd) {
    if (cmd == null || cmd.length < 4) return "UNKNOWN";
    int cla = cmd[0] & 0xFF, ins = cmd[1] & 0xFF;
    if (cla == 0x00 && ins == 0xA4) return "SELECT";
    if (cla == 0x00 && ins == 0xB0) return "READ BINARY";
    if (cla == 0x00 && ins == 0xB2) return "READ RECORD";
    if (cla == 0x00 && ins == 0x88) return "INTERNAL AUTH (00 88)";
    if (cla == 0x00 && ins == 0x82) return "EXTERNAL AUTH (00 82)";
    if (cla == 0x00 && ins == 0x84) return "GET CHALLENGE (00 84)";
    if (cla == 0x80 && ins == 0x50) return "CREDIT INIT (80 50)";
    if (cla == 0x80 && ins == 0x5C) return "READ BALANCE (80 5C)";
    if (cla == 0x80 && ins == 0x52) return "DEBIT (80 52)";
    if (cla == 0x80 && ins == 0xA8) return "GPO (80 A8)";
    return String.format(Locale.US, "APDU %02X %02X", cla, ins);
  }

  private static String authNote(byte[] cmd) {
    if (cmd.length >= 2) {
      int cla = cmd[0] & 0xFF, ins = cmd[1] & 0xFF;
      if (cla == 0x00 && ins == 0x88) return "内部认证 00 88：PSAM/安全芯片加密指令 → 分支 B";
      if (cla == 0x00 && ins == 0x82) return "外部认证 00 82：PSAM/安全芯片加密指令 → 分支 B";
      if (cla == 0x00 && ins == 0x84) return "取随机数 00 84：即将进入加密认证 → 分支 B";
      if (cla == 0x80 && ins == 0x50) return "消费初始化 80 50：电子钱包消费指令 → 分支 B";
      if (cla == 0x80 && ins == 0x5C) return "读余额 80 5C：需安全报文/密钥，真卡此前也未免密开放";
      if (cla == 0x80 && ins == 0x52) return "消费 80 52：扣款指令（探针只记录，不执行）";
      if (cla == 0x80 && ins == 0xA8) return "应用初始化 80 A8（GPO）：准备进入消费流程";
    }
    return "未识别指令，只记录不执行 → 6A81";
  }

  private static String selectAid(byte[] cmd) {
    if (cmd == null || cmd.length < 5) return "";
    int lc = cmd[4] & 0xFF;
    if (lc <= 0 || 5 + lc > cmd.length) return "";
    return toHex(cmd, 5, lc);
  }

  private void log(String cmdHex, String respHex, String kind, String note) {
    try {
      JSONObject e = new JSONObject();
      e.put("ts", System.currentTimeMillis());
      e.put("cmd", cmdHex);
      e.put("resp", respHex);
      e.put("kind", kind == null ? "UNKNOWN" : kind);
      e.put("note", note == null ? "" : note);
      HceProbe.appendLog(this, e);
      HceProbe.dispatch(e);
    } catch (Exception ignored) {}
  }

  @Override
  public void onDeactivated(int reason) {
    selectedAid = "";
  }

  private static byte[] concat(byte[] a, byte[] b) {
    if (a == null) return b;
    if (b == null) return a;
    byte[] out = new byte[a.length + b.length];
    System.arraycopy(a, 0, out, 0, a.length);
    System.arraycopy(b, 0, out, a.length, b.length);
    return out;
  }

  private static byte[] hex(String s) {
    if (s == null) return new byte[0];
    String clean = s.replaceAll("[^0-9A-Fa-f]", "");
    int n = clean.length() / 2;
    byte[] out = new byte[n];
    for (int i = 0; i < n; i++) {
      out[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
    }
    return out;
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
