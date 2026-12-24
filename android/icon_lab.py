# -*- coding: utf-8 -*-
"""工大盒子图标渲染实验室（Pillow）
输出 android/preview/ 下的立体草样与多尺寸对照表，不改动 res/ 资源。
用法:  python icon_lab.py
"""
import math
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'preview')
S = 1024

# 品牌渐变（与概览页 hero 卡片同款：蓝 -> 靛）
C_TL = (72, 134, 255)
C_MID = (46, 95, 232)
C_BR = (96, 80, 236)

BOLT = [(13.0, 2.2), (4.2, 13.6), (10.6, 13.6), (9.9, 21.8), (19.8, 9.2), (13.2, 9.2)]

RAMP = Image.linear_gradient('L').resize((S, S))


def clamp(v):
    return 0 if v < 0 else (255 if v > 255 else int(v + 0.5))


def mix(c0, c1, t):
    return tuple(clamp(a + (b - a) * t) for a, b in zip(c0, c1))


def grad3(t):
    return mix(C_TL, C_MID, t / 0.5) if t <= 0.5 else mix(C_MID, C_BR, (t - 0.5) / 0.5)


def background():
    """左上高光 + 右下压暗的对角渐变，先把背景做出纵深"""
    buf = bytearray()
    inv = 1.0 / (S - 1)
    for y in range(S):
        vy = y * inv
        for x in range(S):
            vx = x * inv
            t = (vx + vy) * 0.5
            r, g, b = grad3(t)
            d = math.sqrt((vx - 0.26) ** 2 + (vy - 0.18) ** 2)
            v = max(0.0, 1.0 - d / 0.70) ** 2 * 40.0 - max(0.0, t - 0.58) * 34.0
            buf += bytes((clamp(r + v), clamp(g + v), clamp(b + v)))
    return Image.frombytes('RGB', (S, S), bytes(buf)).convert('RGBA')


def new_layer():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def mask_of(polys):
    m = Image.new('L', (S, S), 0)
    d = ImageDraw.Draw(m)
    for p in polys:
        d.polygon([(float(x), float(y)) for x, y in p], fill=255)
    return m


def shade_band(dst, mask, y0, y1, col, alpha_max):
    """在多边形内沿竖直方向叠加一条渐变，替代平行线堆叠"""
    band = max(2, int(y1 - y0))
    ramp = Image.new('L', (1, band))
    ramp.putdata([int(255.0 * i / (band - 1)) for i in range(band)])
    full = Image.new('L', (S, S), 0)
    full.paste(ramp.resize((S, band)), (0, int(y0)))
    m = ImageChops.multiply(full, mask).point(lambda v: clamp(v * alpha_max / 255.0))
    return Image.composite(Image.new('RGBA', (S, S), col + (255,)), dst, m)


def drop_shadow(dst, layer, blur, off, strength):
    m = layer.getchannel('A').filter(ImageFilter.GaussianBlur(blur))
    m = m.point(lambda v: clamp(v * strength))
    shifted = Image.new('L', (S, S), 0)
    shifted.paste(m, off)
    return Image.composite(Image.new('RGBA', (S, S), (6, 12, 40, 255)), dst, shifted)


def poly_pts(pts):
    return [(float(x), float(y)) for x, y in pts]


def bolt_poly(scale, ccx, ccy, rot=0.0):
    k = scale / 19.6
    cr, sr = math.cos(rot), math.sin(rot)
    out = []
    for x, y in BOLT:
        dx, dy = (x - 12.0) * k, (y - 12.0) * k
        out.append((ccx + dx * cr - dy * sr, ccy + dx * sr + dy * cr))
    return out


def iso_builder(cx, cy, u, h):
    """等距投影：ax 右前、by 左前、cz 向上"""
    return lambda ax, by, cz: (cx + (ax - by) * 0.866 * u, cy + (ax + by) * 0.5 * u - cz * h)


# ------------------------------------------------- 方案 A：立方盒 + 掀开的盒盖
def box_art():
    body, bd = new_layer()
    P = iso_builder(S * 0.5, S * 0.665, S * 0.132, S * 0.178)
    w = 0.16                                   # 壁厚
    top = poly_pts([P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)])
    openr = poly_pts([P(-1 + w, -1 + w, 1), P(1 - w, -1 + w, 1),
                      P(1 - w, 1 - w, 1), P(-1 + w, 1 - w, 1)])
    left = poly_pts([P(-1, 1, 1), P(1, 1, 1), P(1, 1, 0), P(-1, 1, 0)])
    right = poly_pts([P(1, -1, 1), P(1, 1, 1), P(1, 1, 0), P(1, -1, 0)])

    bd.polygon(left, fill=(241, 245, 254, 255))
    bd.polygon(right, fill=(205, 215, 241, 255))
    bd.polygon(top, fill=(255, 255, 255, 255))
    span = lambda p: (min(q[1] for q in p), max(q[1] for q in p))
    body = shade_band(body, mask_of([left]), *span(left), (52, 70, 138), 90)
    body = shade_band(body, mask_of([right]), *span(right), (24, 38, 92), 118)
    bd = ImageDraw.Draw(body)

    # 箱内：底面 + 两个内壁 + 开口边缘环境光遮蔽
    cz0 = 0.26
    inside, idr = new_layer()
    idr.polygon(openr, fill=(15, 22, 54, 255))
    idr.polygon(poly_pts([P(-1 + w, -1 + w, 1), P(1 - w, -1 + w, 1),
                          P(1 - w, -1 + w, cz0), P(-1 + w, -1 + w, cz0)]), fill=(30, 42, 94, 255))
    idr.polygon(poly_pts([P(-1 + w, -1 + w, 1), P(-1 + w, 1 - w, 1),
                          P(-1 + w, 1 - w, cz0), P(-1 + w, -1 + w, cz0)]), fill=(23, 33, 78, 255))
    idr.polygon(poly_pts([P(-1 + w, -1 + w, cz0), P(1 - w, -1 + w, cz0),
                          P(1 - w, 1 - w, cz0), P(-1 + w, 1 - w, cz0)]), fill=(58, 82, 162, 255))
    om = mask_of([openr])
    ao = om.filter(ImageFilter.GaussianBlur(16))
    ao = ImageChops.subtract(ao, om.filter(ImageFilter.GaussianBlur(2)))
    inside = Image.composite(Image.new('RGBA', (S, S), (3, 6, 22, 255)), inside,
                             ImageChops.multiply(ao.point(lambda v: clamp(v * 1.6)), om))
    body.alpha_composite(inside)

    # 正面阴刻"工"字（校名简写），随等距面剪切
    def q(u0, v0, u1, v1):
        return poly_pts([P(-0.62 + 1.24 * u0, 1, 0.74 - 0.46 * v0),
                         P(-0.62 + 1.24 * u1, 1, 0.74 - 0.46 * v0),
                         P(-0.62 + 1.24 * u1, 1, 0.74 - 0.46 * v1),
                         P(-0.62 + 1.24 * u0, 1, 0.74 - 0.46 * v1)])

    bt, wt = 0.24, 0.26
    gong = [q(0, 0, 1, bt), q(0.5 - wt / 2, bt, 0.5 + wt / 2, 1 - bt), q(0, 1 - bt, 1, 1)]
    for dx, dy, col in ((3, 4, (255, 255, 255, 150)), (0, 0, (122, 142, 196, 210))):
        for p in gong:
            bd.polygon([(x + dx, y + dy) for x, y in p], fill=col)

    # 掀开的盒盖：浮在左面前方，并在左面上投下阴影
    return body


def render_box():
    base = background()
    body = box_art()
    base = drop_shadow(base, body, 36, (16, 44), 0.44)
    base = drop_shadow(base, body, 10, (3, 9), 0.26)
    base.alpha_composite(body)

    hero, hd = new_layer()
    hd.polygon(poly_pts(bolt_poly(S * 0.245, S * 0.505, S * 0.345, rot=0.05)), fill=(255, 255, 255, 255))

    def tile(cxp, cyp, size, alpha, rot):
        sp = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sp)
        sd.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.26),
                             fill=(255, 255, 255, alpha))
        sd.rounded_rectangle([2, 2, size - 3, size - 3], radius=int(size * 0.23),
                             outline=(206, 222, 255, alpha), width=max(2, size // 20))
        sp = sp.rotate(rot, resample=Image.BICUBIC, expand=True)
        h = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        h.paste(sp, (int(cxp - sp.width / 2), int(cyp - sp.height / 2)), sp)
        return h

    for args in [(S * 0.668, S * 0.352, 74, 235, 15), (S * 0.712, S * 0.238, 52, 170, 22),
                 (S * 0.318, S * 0.338, 44, 120, -14)]:
        t = tile(*args)
        base = drop_shadow(base, t, 18, (10, 22), 0.30)
        base.alpha_composite(t)

    base = drop_shadow(base, hero, 22, (12, 26), 0.34)
    base.alpha_composite(hero)
    return base


# --------------------------------------------- 方案 B：工字钢截面立体标
def ibeam_layer():
    l, d = new_layer()
    r = int(S * 0.014)
    bars = [(0.235, 0.235, 0.765, 0.335), (0.235, 0.605, 0.765, 0.705)]
    d.rounded_rectangle([S * 0.445, S * 0.30, S * 0.555, S * 0.64], radius=int(S * 0.03),
                        fill=(255, 255, 255, 255))
    for x0, y0, x1, y1 in bars:
        d.rounded_rectangle([S * x0, S * y0, S * x1, S * y1], radius=r, fill=(255, 255, 255, 255))
    d.polygon(poly_pts(bolt_poly(S * 0.082, S * 0.50, S * 0.285)), fill=(0, 0, 0, 0))
    return l


def render_ibeam():
    base = background()
    shape = ibeam_layer()
    ox, oy, steps = S * 0.017, S * 0.024, 22
    side = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    for i in range(steps, 0, -1):
        t = i / steps
        s2 = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        s2.paste(shape, (int(ox * t), int(oy * t)))
        side = Image.composite(Image.new('RGBA', (S, S), mix((30, 44, 100), (92, 112, 178), 1 - t) + (255,)),
                               side, s2.getchannel('A'))
    base = drop_shadow(base, shape, 30, (int(ox) + 18, int(oy) + 40), 0.40)
    base.alpha_composite(side)
    base.alpha_composite(shape)
    d = ImageDraw.Draw(base)
    d.line([S * 0.252, S * 0.243, S * 0.748, S * 0.243], fill=(255, 255, 255, 255), width=5)
    return base


# ---------------------------------------- 方案 C：主楼剪影（校徽意象提取 + 镂空）
def hall_art():
    lay, d = new_layer()
    L, R = S * 0.245, S * 0.755
    cw = (R - L) / 9.0                        # 两翼各 2 柱、中央 5 柱
    CL, CR, MID = L + 2 * cw, R - 2 * cw, S * 0.5
    yb = S * 0.655                            # 基座线
    yw, yc = S * 0.420, S * 0.386             # 两翼 / 中央檐口
    ytb = yw - S * 0.016                      # 塔楼底
    ytt = ytb - S * 0.115                     # 塔楼顶
    yct = ytt - S * 0.018                     # 塔帽顶
    ypt = yct - S * 0.028                     # 顶饰顶
    tw, tc, tp = cw * 0.95, cw * 0.62, cw * 0.34

    d.rectangle([L, yb, R, yb + S * 0.026], fill=(190, 205, 236, 255))       # 基座
    d.rectangle([L, yw, CL, yb], fill=(216, 226, 247, 255))                  # 左翼
    d.rectangle([CR, yw, R, yb], fill=(198, 211, 240, 255))                  # 右翼
    d.rectangle([CL, yc, CR, yb], fill=(245, 248, 255, 255))                 # 中央段
    d.rectangle([CL, yc - S * 0.020, CR, yc], fill=(255, 255, 255, 255))
    d.rectangle([L, yw - S * 0.016, CL, yw], fill=(240, 245, 254, 255))
    d.rectangle([CR, yw - S * 0.016, R, yw], fill=(212, 224, 245, 255))
    d.rectangle([MID - tw, ytb - S * 0.014, MID + tw, ytb], fill=(234, 242, 252, 255))
    d.rectangle([MID - tw, ytt, MID + tw, ytb], fill=(250, 252, 255, 255))
    d.rectangle([MID - tc, yct, MID + tc, ytt], fill=(255, 255, 255, 255))
    d.rectangle([MID - tp, ypt, MID + tp, yct], fill=(250, 252, 255, 255))
    for x0, x1, y in ((L, CL, yw), (CR, R, yw), (CL, CR, yc)):               # 檐板落在墙面的投影
        d.rectangle([x0, y, x1, y + S * 0.013], fill=(118, 140, 196, 92))

    # 窗格与拱门镂空，让背景渐变透出来
    ww, wh = cw * 0.52, S * 0.046
    for row in range(3):
        ry = yw + S * 0.036 + row * S * 0.072
        for i in range(2):
            for base_x in (L, CR):
                x0 = base_x + cw * (i + 0.24)
                d.rectangle([x0, ry, x0 + ww, ry + wh], fill=(0, 0, 0, 0))
        for i in range(5):
            if row == 2 and i == 2:
                continue
            x0 = CL + cw * (i + 0.24)
            d.rectangle([x0, ry - (yw - yc), x0 + ww, ry + wh - (yw - yc)], fill=(0, 0, 0, 0))
    aw = cw * 0.60
    d.rectangle([MID - aw, yb - S * 0.062, MID + aw, yb], fill=(0, 0, 0, 0))
    d.ellipse([MID - aw, yb - S * 0.062 - aw, MID + aw, yb - S * 0.062 + aw], fill=(0, 0, 0, 0))
    d.polygon(poly_pts(bolt_poly(S * 0.072, MID, (ytt + ytb) / 2 - S * 0.004)), fill=(0, 0, 0, 0))

    face = [[(CL, yc), (CR, yc), (CR, yb), (CL, yb)]]
    lay = shade_band(lay, mask_of(face), yc, yb, (140, 162, 212), 40)
    d = ImageDraw.Draw(lay)
    d.line([L, yw, L, yb], fill=(255, 255, 255, 150), width=4)
    d.line([CL, yc, CL, yb], fill=(255, 255, 255, 225), width=4)
    d.line([MID - tw, ytt, MID - tw, ytb], fill=(255, 255, 255, 240), width=4)
    d.line([MID - tc, yct, MID + tc, yct], fill=(255, 255, 255, 255), width=3)
    return lay


def hall_fg():
    art = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    lay = hall_art()
    art = drop_shadow(art, lay, 32, (12, 36), 0.46)
    art = drop_shadow(art, lay, 9, (2, 8), 0.26)
    art.alpha_composite(lay)
    return art


def render_hall():
    base = background()
    base.alpha_composite(hall_fg())
    return base


# ---------------------------------------------------------------- 输出到资源
WEB = os.path.dirname(HERE)
SAFE_R = 0.305           # 自适应图标前景安全半径（66/108 / 2）


def safe_scale(layer):
    """真实最远不透明像素到画布中心的距离，不能用包围盒角（建筑左上角是空的）"""
    a = layer.getchannel('A')
    x0, y0, x1, y1 = a.getbbox()
    c = S / 2
    r = 1.0
    for y in range(y0, y1 + 1, 2):
        for x in range(x0, x1 + 1, 2):
            if a.getpixel((x, y)) > 8:
                d = math.hypot(x - c, y - c)
                if d > r:
                    r = d
    return min(1.0, SAFE_R * S / r)


def ship():
    mip = os.path.join(HERE, 'res', 'mipmap')
    os.makedirs(mip, exist_ok=True)
    body = hall_art()
    bg, fg = background(), hall_fg()
    master = bg.copy()
    master.alpha_composite(fg)
    k = safe_scale(body)

    def fit(layer, size):
        n = max(1, int(round(size * k)))
        out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        out.paste(layer.resize((n, n), Image.LANCZOS), ((size - n) // 2, (size - n) // 2))
        return out

    mono = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    mono.paste(Image.new('RGBA', (S, S), (255, 255, 255, 255)), mask=body.getchannel('A'))

    squircle(master).resize((192, 192), Image.LANCZOS).save(os.path.join(mip, 'ic_launcher.png'))
    bg.resize((432, 432), Image.LANCZOS).save(os.path.join(mip, 'ic_launcher_bg.png'))
    fit(fg, 432).save(os.path.join(mip, 'ic_launcher_fg.png'))
    fit(mono, 432).save(os.path.join(mip, 'ic_launcher_mono.png'))
    squircle(master).resize((64, 64), Image.LANCZOS).save(os.path.join(WEB, 'favicon.png'))
    with open(os.path.join(HERE, 'res', 'mipmap-anydpi-v26', 'ic_launcher.xml'), 'w',
              encoding='utf-8') as f:
        f.write('<?xml version="1.0" encoding="utf-8"?>\n'
                '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                '  <background android:drawable="@mipmap/ic_launcher_bg"/>\n'
                '  <foreground android:drawable="@mipmap/ic_launcher_fg"/>\n'
                '  <monochrome android:drawable="@mipmap/ic_launcher_mono"/>\n'
                '</adaptive-icon>\n')
    print('safe scale k=%.3f' % k)
    print('shipped ->', mip)


# -------------------------------------------------------------------- 对照表
def squircle(img, r=0.2234):
    m = Image.new('L', img.size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, img.width - 1, img.height - 1],
                                        radius=int(img.width * r), fill=255)
    m = m.filter(ImageFilter.GaussianBlur(img.width * 0.004))
    out = Image.new('RGBA', img.size, (0, 0, 0, 0))
    out.paste(img, (0, 0), m)
    return out


def circle(img):
    m = Image.new('L', img.size, 0)
    ImageDraw.Draw(m).ellipse([0, 0, img.width - 1, img.height - 1], fill=255)
    m = m.filter(ImageFilter.GaussianBlur(img.width * 0.004))
    out = Image.new('RGBA', img.size, (0, 0, 0, 0))
    out.paste(img, (0, 0), m)
    return out


def checker(size, cell=16):
    im = Image.new('RGB', (size, size), (238, 240, 246))
    d = ImageDraw.Draw(im)
    for y in range(0, size, cell):
        for x in range(0, size, cell):
            if (x // cell + y // cell) % 2:
                d.rectangle([x, y, x + cell - 1, y + cell - 1], fill=(222, 226, 235))
    return im.convert('RGBA')


def sheet(imgs, path):
    cell, pad = 250, 44
    cols = ['master', 'squircle', '192 legacy', '96 thumb', 'circle mask']
    W = pad * 2 + len(cols) * (cell + pad)
    H = pad * 3 + len(imgs) * (cell + pad)
    canvas = Image.new('RGBA', (W, H), (247, 248, 251, 255))
    d = ImageDraw.Draw(canvas)
    for c, cap in enumerate(cols):
        d.text((pad + c * (cell + pad), pad * 0.45), cap, fill=(96, 100, 116))
    for r, (name, img) in enumerate(imgs):
        y = pad * 2 + r * (cell + pad)
        d.text((pad * 0.35, y + cell // 2), name, fill=(60, 64, 78))
        variants = [
            squircle(img, 0.0),
            squircle(img),
            img.resize((192, 192), Image.LANCZOS).resize((cell, cell), Image.NEAREST),
            img.resize((96, 96), Image.LANCZOS).resize((cell, cell), Image.NEAREST),
            circle(img),
        ]
        for c, v in enumerate(variants):
            x = pad + c * (cell + pad)
            bg = checker(cell)
            bg.alpha_composite(v.resize((cell, cell), Image.BILINEAR))
            canvas.paste(bg, (x, y))
    canvas.save(path)


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'ship':
        ship()
    else:
        os.makedirs(OUT, exist_ok=True)
        a = render_box()
        b = render_ibeam()
        c = render_hall()
        a.save(os.path.join(OUT, 'A_box.png'))
        b.save(os.path.join(OUT, 'B_ibeam.png'))
        c.save(os.path.join(OUT, 'C_hall.png'))
        sheet([('A', a), ('B', b), ('C', c)], os.path.join(OUT, 'sheet.png'))
        print('done ->', OUT)
