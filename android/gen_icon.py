# -*- coding: utf-8 -*-
"""生成应用图标（纯 Python，无第三方依赖）
- res/mipmap/ic_launcher.png     192px 圆角方块（Android 7 及以下）：品牌渐变 + 白闪电 + 水滴
- res/mipmap/ic_launcher_fg.png  432px 自适应图标前景（白闪电 + 水滴，透明底，居中于安全区）
- ../favicon.png                 64px 网页标签页图标（同款构图）
背景为 res/drawable/ic_launcher_bg.xml 渐变（与首页 hero 卡片同款配色）
"""
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, 'res')

# 24 格闪电形（与界面余额图标同款造型）
BOLT = [(13.0, 2.2), (4.2, 13.6), (10.6, 13.6), (9.9, 21.8), (19.8, 9.2), (13.2, 9.2)]

# 水滴形（呼应 洗衣/浴室 服务；泪滴轮廓，底部圆形）
DROPLET = [(12.0, 2.8), (15.2, 7.0), (17.6, 10.6), (17.9, 14.2), (16.3, 17.5),
           (12.0, 20.2), (7.7, 17.5), (6.1, 14.2), (6.4, 10.6), (8.8, 7.0)]

# 品牌渐变（同 room-hero：135° 蓝→靛）
GRAD = [(0.0, (61, 123, 255)), (0.5, (46, 95, 232)), (1.0, (91, 76, 232))]


def in_poly(px, py, pts):
    inside = False
    j = len(pts) - 1
    for i in range(len(pts)):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if (yi > py) != (yj > py) and px < (xj - xi) * (py - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def lerp(a, b, t):
    return a + (b - a) * t


def grad_color(t):
    """沿对角线 0..1 取渐变色"""
    for (p0, c0), (p1, c1) in zip(GRAD, GRAD[1:]):
        if t <= p1:
            k = 0 if p1 == p0 else (t - p0) / (p1 - p0)
            return tuple(int(lerp(a, b, k)) for a, b in zip(c0, c1))
    return GRAD[-1][1]


def write_png(path, size, fn):
    """2x2 亚像素超采样抗锯齿；fn 接收 1x 画布坐标（范围 [0, size)）"""
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            r = g = b = a = 0
            for dy in (0.25, 0.75):
                for dx in (0.25, 0.75):
                    pr, pg, pb, pa = fn(x + dx, y + dy)
                    r += pr
                    g += pg
                    b += pb
                    a += pa
            row += bytes((r // 4, g // 4, b // 4, a // 4))
        rows.append(bytes(row))

    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data
                + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF))

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n'
                + chunk(b'IHDR', ihdr)
                + chunk(b'IDAT', zlib.compress(b''.join(rows), 9))
                + chunk(b'IEND', b''))


def scale_pts(pts, size, span, ox, oy):
    """多边形缩放到画布中心并偏移 (ox, oy)；span 为其 24 格基准最长边占的像素"""
    base = 19.6 if pts is BOLT else 17.4
    scale = span / base
    cx, cy = size / 2 + ox, size / 2 + oy
    return [((x - 12) * scale + cx, (y - 12) * scale + cy) for x, y in pts]


def legacy_icon():
    size = 192
    radius = 44
    bolt = scale_pts(BOLT, size, size * 0.42, -12, -12)
    drop = scale_pts(DROPLET, size, size * 0.24, 36, 36)

    def fn(x, y):
        # 圆角矩形包含判定
        rx0, ry0, rx1, ry1 = 6, 6, size - 6, size - 6
        if not (rx0 <= x <= rx1 and ry0 <= y <= ry1):
            return (0, 0, 0, 0)
        dx = max(rx0 + radius - x, x - (rx1 - radius), 0)
        dy = max(ry0 + radius - y, y - (ry1 - radius), 0)
        if dx * dx + dy * dy > radius * radius:
            return (0, 0, 0, 0)
        if in_poly(x, y, bolt) or in_poly(x, y, drop):
            return (255, 255, 255, 255)
        t = min(1.0, (x + y) / (2 * (size - 1)))   # 左上 → 右下渐变
        c = grad_color(t)
        return (c[0], c[1], c[2], 255)

    write_png(os.path.join(RES, 'mipmap', 'ic_launcher.png'), size, fn)


def foreground_icon():
    size = 432
    # 自适应图标安全区为中心 66/108≈61%；闪电占 34% 左上 + 水滴占 15% 右下
    bolt = scale_pts(BOLT, size, size * 0.34, -30, -30)
    drop = scale_pts(DROPLET, size, size * 0.15, 52, 52)

    def fn(x, y):
        if in_poly(x, y, bolt) or in_poly(x, y, drop):
            return (255, 255, 255, 255)
        return (0, 0, 0, 0)

    write_png(os.path.join(RES, 'mipmap', 'ic_launcher_fg.png'), size, fn)


def favicon_icon():
    size = 64
    radius = 15
    bolt = scale_pts(BOLT, size, size * 0.46, -6, -6)
    drop = scale_pts(DROPLET, size, size * 0.25, 17, 17)

    def fn(x, y):
        rx0, ry0, rx1, ry1 = 1, 1, size - 1, size - 1
        if not (rx0 <= x <= rx1 and ry0 <= y <= ry1):
            return (0, 0, 0, 0)
        dx = max(rx0 + radius - x, x - (rx1 - radius), 0)
        dy = max(ry0 + radius - y, y - (ry1 - radius), 0)
        if dx * dx + dy * dy > radius * radius:
            return (0, 0, 0, 0)
        if in_poly(x, y, bolt) or in_poly(x, y, drop):
            return (255, 255, 255, 255)
        t = min(1.0, (x + y) / (2 * (size - 1)))
        c = grad_color(t)
        return (c[0], c[1], c[2], 255)

    write_png(os.path.join(os.path.dirname(HERE), 'favicon.png'), size, fn)


if __name__ == '__main__':
    os.makedirs(os.path.join(RES, 'mipmap'), exist_ok=True)
    legacy_icon()
    foreground_icon()
    favicon_icon()
    print('icons generated ->', os.path.join(RES, 'mipmap'), '+ ../favicon.png')
