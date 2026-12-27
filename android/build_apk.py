# -*- coding: utf-8 -*-
"""手工打包调试 APK（不依赖 Gradle）：
assets 拷贝 -> javac -> d8 -> aapt2 compile/link -> 塞入 classes.dex -> zipalign -> apksigner
用法:  python build_apk.py [--preview]（预览版使用独立包名，可与旧版共存）
"""
import glob
import os
import shutil
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.dirname(HERE)
SDK = os.getenv('ANDROID_HOME') or os.getenv('ANDROID_SDK_ROOT') or os.path.join(os.environ.get('LOCALAPPDATA', ''), 'Android', 'Sdk')
BT = os.path.join(SDK, 'build-tools', '34.0.0')
PLATFORM = os.path.join(SDK, 'platforms', 'android-35', 'android.jar')

BUILD = os.path.join(HERE, 'build')
GEN = os.path.join(BUILD, 'gen')   # aapt2 link --java 产出的 R.java 目录
PREVIEW = '--preview' in sys.argv
APK_OUT = os.path.join(HERE, 'HFUTBox-preview.apk' if PREVIEW else 'HFUTBox-debug.apk')

KEYSTORE = os.path.join(BUILD, 'hfutbox-debug.keystore')
KS_PASS = 'hfutbox2026'

# 验证码自动识别（onnxruntime-android + ddddocr old 模型，端侧离线推理）
ORT_AAR = os.path.join(HERE, 'libs', 'onnxruntime-android-1.18.0.aar')
ORT_DIR = os.path.join(BUILD, 'ort')
ORT_ABIS = ('arm64-v8a', 'x86_64')   # 真机 + 模拟器；v7a/x86 裁剪控体积
OCR_MODEL = os.path.join(HERE, 'libs', 'ocr_old.onnx')
OCR_CHARSET = os.path.join(HERE, 'libs', 'ocr_charset.json')


def unpack_ort():
    """解包 onnxruntime AAR：classes.jar 供 javac classpath 与 d8 dex 化；
    jni so（仅 ORT_ABIS）打包进 APK lib/<abi>/。解包结果缓存，重跑不重复解。"""
    classes_jar = os.path.join(ORT_DIR, 'classes.jar')
    if not os.path.exists(classes_jar):
        os.makedirs(ORT_DIR, exist_ok=True)
        with zipfile.ZipFile(ORT_AAR) as z:
            with z.open('classes.jar') as src, open(classes_jar, 'wb') as dst:
                shutil.copyfileobj(src, dst)
            for abi in ORT_ABIS:
                dst_dir = os.path.join(ORT_DIR, abi)
                os.makedirs(dst_dir, exist_ok=True)
                for name in z.namelist():
                    if name.startswith('jni/' + abi + '/') and name.endswith('.so'):
                        with z.open(name) as src, \
                             open(os.path.join(dst_dir, os.path.basename(name)), 'wb') as dst:
                            shutil.copyfileobj(src, dst)
    return classes_jar


def run(cmd, **kw):
    print('>>', ' '.join(os.path.basename(str(c)) if i == 0 else str(c).replace(KS_PASS, '***')
                         for i, c in enumerate(cmd)))
    subprocess.run([str(c) for c in cmd], check=True, **kw)


def prepare_assets():
    assets = os.path.join(BUILD, 'assets')
    if os.path.exists(assets):
        shutil.rmtree(assets)
    os.makedirs(os.path.join(assets, 'css'))
    os.makedirs(os.path.join(assets, 'js'))
    shutil.copy2(os.path.join(WEB, 'index.html'), assets)
    if os.path.exists(os.path.join(WEB, 'favicon.png')):
        shutil.copy2(os.path.join(WEB, 'favicon.png'), assets)
    shutil.copy2(os.path.join(WEB, 'css', 'OFL.txt'), os.path.join(assets, 'css'))
    for d, exts in (('css', ('.css', '.svg', '.woff2', '.webp')), ('js', ('.js',))):
        for f in os.listdir(os.path.join(WEB, d)):
            if f.lower().endswith(exts):
                shutil.copy2(os.path.join(WEB, d, f), os.path.join(assets, d, f))
    # 端侧验证码识别：模型 + 字符集（CaptchaOcr 启动时按需读入）
    if os.path.exists(OCR_MODEL):
        shutil.copy2(OCR_MODEL, os.path.join(assets, 'ocr_old.onnx'))
        shutil.copy2(OCR_CHARSET, os.path.join(assets, 'ocr_charset.json'))
    return assets


def compile_java(classpath):
    classes = os.path.join(BUILD, 'classes')
    if os.path.exists(classes):
        shutil.rmtree(classes)
    os.makedirs(classes)
    srcs = glob.glob(os.path.join(HERE, 'java', 'com', 'hfutbox', 'app', '*.java'))
    rjava = os.path.join(GEN, 'com', 'hfutbox', 'app', 'R.java')
    if os.path.exists(rjava):
        srcs.append(rjava)   # 小组件等原生代码引用 R.id/R.layout/R.color
    run(['javac', '--release', '8', '-encoding', 'UTF-8',
         '-classpath', classpath, '-d', classes] + srcs)
    return classes


def make_dex(classes, extra_jars):
    """d8 dex 化：应用 class + onnxruntime classes.jar（输出同目录合并 dex）"""
    inputs = glob.glob(os.path.join(classes, 'com', 'hfutbox', 'app', '*.class')) \
        + list(extra_jars)
    run([os.path.join(BT, 'd8.bat'), '--release', '--lib', PLATFORM,
         '--min-api', '24', '--output', BUILD] + inputs)
    return os.path.join(BUILD, 'classes.dex')


def read_version():
    """版本号唯一出处是 js/app.js 顶部的 APP_VERSION / APP_VERSION_CODE。
    aapt2 link 的版本参数实测不覆盖 manifest（历代如此），故由此处回写 AndroidManifest.xml"""
    import re
    src = open(os.path.join(WEB, 'js', 'app.js'), encoding='utf-8').read()
    m = re.search(r"const APP_VERSION = '([^']+)'", src)
    c = re.search(r'const APP_VERSION_CODE = (\d+)', src)
    if not m or not c:
        sys.exit('js/app.js 缺少 APP_VERSION / APP_VERSION_CODE 定义')
    return c.group(1), m.group(1)


def sync_manifest(vcode, vname):
    """把 js/app.js 的版本回写进 manifest 的 android:version* 属性"""
    mf = os.path.join(HERE, 'AndroidManifest.xml')
    src = open(mf, encoding='utf-8').read()
    import re
    src = re.sub(r'android:versionCode="[^"]*"', f'android:versionCode="{vcode}"', src)
    src = re.sub(r'android:versionName="[^"]*"', f'android:versionName="{vname}"', src)
    open(mf, 'w', encoding='utf-8', newline='\n').write(src)


def link_resources(assets):
    vcode, vname = read_version()
    sync_manifest(vcode, vname)
    manifest = os.path.join(HERE, 'AndroidManifest.xml')
    res_dir = os.path.join(HERE, 'res')
    if PREVIEW:
        with open(manifest, encoding='utf-8') as src:
            xml = src.read().replace('package="com.hfutbox.app"', 'package="com.hfutbox.app.preview"')
        xml = xml.replace('android:authorities="com.hfutbox.app.updateprovider"',
                          'android:authorities="com.hfutbox.app.preview.updateprovider"')
        xml = xml.replace('android:name=".', 'android:name="com.hfutbox.app.')
        xml = xml.replace('@string/app_name', '工大盒子预览版')
        manifest = os.path.join(BUILD, 'preview.xml')
        with open(manifest, 'w', encoding='utf-8') as dest:
            dest.write(xml)
        # 预览版同步重写桌面快捷方式的 targetPackage（targetClass 保持原类路径）
        res_dir = os.path.join(BUILD, 'res_preview')
        if os.path.exists(res_dir):
            shutil.rmtree(res_dir)
        shutil.copytree(os.path.join(HERE, 'res'), res_dir)
        sc_xml = os.path.join(res_dir, 'xml', 'shortcuts.xml')
        if os.path.exists(sc_xml):
            s = open(sc_xml, encoding='utf-8').read().replace(
                'android:targetPackage="com.hfutbox.app"',
                'android:targetPackage="com.hfutbox.app.preview"')
            open(sc_xml, 'w', encoding='utf-8', newline='\n').write(s)
    res_zip = os.path.join(BUILD, 'res.zip')
    run([os.path.join(BT, 'aapt2.exe'), 'compile', '--dir',
         res_dir, '-o', res_zip])
    apk = os.path.join(BUILD, 'app.unsigned.apk')
    os.makedirs(GEN, exist_ok=True)
    run([os.path.join(BT, 'aapt2.exe'), 'link',
         '-o', apk,
         '-I', PLATFORM,
         '--manifest', manifest, '--custom-package', 'com.hfutbox.app',
         '-A', assets,
         '--java', GEN,
         '--min-sdk-version', '24',
         '--target-sdk-version', '34',
         res_zip])
    return apk


def add_dex(apk, dex):
    with zipfile.ZipFile(apk, 'a') as z:
        z.write(dex, 'classes.dex')


def add_native_libs(apk):
    """onnxruntime so 打进 lib/<abi>/（manifest 已设 extractNativeLibs=true，
    压缩存储、安装时解压，兼容性最稳）"""
    count = 0
    with zipfile.ZipFile(apk, 'a') as z:
        for abi in ORT_ABIS:
            src_dir = os.path.join(ORT_DIR, abi)
            for so in sorted(os.listdir(src_dir)):
                z.write(os.path.join(src_dir, so), 'lib/%s/%s' % (abi, so))
                count += 1
    print('native libs:', count, '个 so')


def align_and_sign(apk):
    aligned = os.path.join(BUILD, 'app.aligned.apk')
    run([os.path.join(BT, 'zipalign.exe'), '-f', '4', apk, aligned])
    if not os.path.exists(KEYSTORE):
        run(['keytool', '-genkeypair', '-v',
             '-keystore', KEYSTORE, '-alias', 'hfutbox',
             '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10950',
             '-storepass', KS_PASS, '-keypass', KS_PASS,
             '-dname', 'CN=HFUTBox,O=Personal,C=CN'])
    run([os.path.join(BT, 'apksigner.bat'), 'sign',
         '--ks', KEYSTORE, '--ks-pass', 'pass:' + KS_PASS,
         '--key-pass', 'pass:' + KS_PASS,
         '--out', APK_OUT, aligned])
    run([os.path.join(BT, 'apksigner.bat'), 'verify', '--print-certs', APK_OUT])


def main():
    if not os.path.exists(PLATFORM):
        sys.exit('找不到 android.jar: ' + PLATFORM)
    os.makedirs(BUILD, exist_ok=True)
    ort_classes = unpack_ort()
    assets = prepare_assets()
    # 先链接资源：R.java 要在 javac 之前产出（原生代码引用了资源 id）
    apk = link_resources(assets)
    classes = compile_java(PLATFORM + os.pathsep + ort_classes)
    dex = make_dex(classes, [ort_classes])
    add_dex(apk, dex)
    add_native_libs(apk)
    align_and_sign(apk)
    print('\nAPK 打包完成 ->', APK_OUT)


if __name__ == '__main__':
    main()
