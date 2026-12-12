#!/usr/bin/env python3
# 生成 DM 的全部图标：python3 build/make_icons.py
# 设计：蓝→靛蓝渐变圆角方块 + 白色下载箭头 + 下载进度环（末端青色光点）
import math, os, io
import cairocffi as cairo
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def squircle(ctx, x, y, w, h, r):
    ctx.new_path()
    ctx.move_to(x + r, y)
    ctx.line_to(x + w - r, y); ctx.curve_to(x + w, y, x + w, y, x + w, y + r)
    ctx.line_to(x + w, y + h - r); ctx.curve_to(x + w, y + h, x + w, y + h, x + w - r, y + h)
    ctx.line_to(x + r, y + h); ctx.curve_to(x, y + h, x, y + h, x, y + h - r)
    ctx.line_to(x, y + r); ctx.curve_to(x, y, x, y, x + r, y)
    ctx.close_path()

def glyph(ctx, S, cx, cy, scale, color=(1, 1, 1), progress_color=None, track=True, glow=True):
    """进度环 + 下载箭头。scale 是相对整个图标的大小。"""
    R = 0.305 * S * scale
    lw = 0.072 * S * scale
    start = -math.pi / 2
    sweep = math.radians(285)
    if track:
        ctx.set_source_rgba(*color, 0.22)
        ctx.set_line_width(lw)
        ctx.arc(cx, cy, R, 0, 2 * math.pi)
        ctx.stroke()
    # 进度弧
    ctx.set_line_cap(cairo.LINE_CAP_ROUND)
    ctx.set_line_width(lw)
    if progress_color:
        g = cairo.LinearGradient(cx - R, cy - R, cx + R, cy + R)
        g.add_color_stop_rgba(0, 1, 1, 1, 1)
        g.add_color_stop_rgba(1, *progress_color, 1)
        ctx.set_source(g)
    else:
        ctx.set_source_rgba(*color, 1)
    ctx.arc(cx, cy, R, start, start + sweep)
    ctx.stroke()
    # 末端光点
    if glow:
        ex = cx + R * math.cos(start + sweep)
        ey = cy + R * math.sin(start + sweep)
        rg = cairo.RadialGradient(ex, ey, 0, ex, ey, lw * 1.9)
        rg.add_color_stop_rgba(0, 0.55, 1, 0.93, 0.95)
        rg.add_color_stop_rgba(1, 0.55, 1, 0.93, 0)
        ctx.set_source(rg)
        ctx.arc(ex, ey, lw * 1.9, 0, 2 * math.pi)
        ctx.fill()
        ctx.set_source_rgba(0.85, 1, 0.98, 1)
        ctx.arc(ex, ey, lw * 0.42, 0, 2 * math.pi)
        ctx.fill()
    # 箭头
    a = 0.155 * S * scale     # 箭头半宽
    top = cy - 0.165 * S * scale
    tip = cy + 0.150 * S * scale
    shaft = 0.058 * S * scale
    head_y = cy + 0.005 * S * scale
    ctx.set_source_rgba(*color, 1)
    ctx.set_line_join(cairo.LINE_JOIN_ROUND)
    ctx.new_path()
    ctx.move_to(cx - shaft / 2, top + shaft / 2)
    ctx.arc(cx, top + shaft / 2, shaft / 2, math.pi, 0)
    ctx.line_to(cx + shaft / 2, head_y)
    ctx.line_to(cx + a, head_y)
    ctx.line_to(cx, tip)
    ctx.line_to(cx - a, head_y)
    ctx.line_to(cx - shaft / 2, head_y)
    ctx.close_path()
    ctx.fill_preserve()
    ctx.set_line_width(0.022 * S * scale)
    ctx.stroke()

def app_icon(S):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, S, S)
    ctx = cairo.Context(surf)
    pad = S * 0.035
    w = S - 2 * pad
    r = w * 0.235
    # 底部柔和阴影
    for i in range(6, 0, -1):
        squircle(ctx, pad, pad + S * 0.012 * i / 6, w, w, r)
        ctx.set_source_rgba(0.05, 0.08, 0.3, 0.035)
        ctx.fill()
    # 渐变底色
    squircle(ctx, pad, pad, w, w, r)
    g = cairo.LinearGradient(pad, pad, pad + w, pad + w)
    g.add_color_stop_rgb(0, 0.27, 0.56, 1.0)    # #458FFF
    g.add_color_stop_rgb(0.55, 0.20, 0.36, 0.96)  # #335CF5
    g.add_color_stop_rgb(1, 0.30, 0.22, 0.86)   # #4D38DB
    ctx.set_source(g)
    ctx.fill_preserve()
    ctx.save()
    ctx.clip()
    # 顶部高光
    hl = cairo.LinearGradient(0, pad, 0, pad + w * 0.55)
    hl.add_color_stop_rgba(0, 1, 1, 1, 0.22)
    hl.add_color_stop_rgba(1, 1, 1, 1, 0)
    ctx.set_source(hl)
    ctx.rectangle(0, 0, S, S)
    ctx.fill()
    # 右下角一点光晕
    rg = cairo.RadialGradient(pad + w * 0.85, pad + w * 0.9, 0, pad + w * 0.85, pad + w * 0.9, w * 0.6)
    rg.add_color_stop_rgba(0, 0.45, 0.9, 1, 0.20)
    rg.add_color_stop_rgba(1, 0.45, 0.9, 1, 0)
    ctx.set_source(rg)
    ctx.rectangle(0, 0, S, S)
    ctx.fill()
    ctx.restore()
    # 细描边
    squircle(ctx, pad + 0.5, pad + 0.5, w - 1, w - 1, r)
    ctx.set_source_rgba(1, 1, 1, 0.18)
    ctx.set_line_width(max(1, S * 0.006))
    ctx.stroke()
    glyph(ctx, S, S / 2, S / 2 + S * 0.005, 1.0, progress_color=(0.55, 1, 0.93))
    return surf

def to_pil(surf):
    buf = io.BytesIO()
    surf.write_to_png(buf)
    buf.seek(0)
    return Image.open(buf).convert('RGBA')

def small_icon(size):
    # 小尺寸单独绘制（直接在目标尺寸上画，比缩小更清楚）
    S = size * 4
    big = to_pil(app_icon(S))
    return big.resize((size, size), Image.LANCZOS)

def fg_only(S, scale, color=(1, 1, 1), glow=True, track=True, progress=None):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, S, S)
    ctx = cairo.Context(surf)
    glyph(ctx, S, S / 2, S / 2, scale, color=color, progress_color=progress, glow=glow, track=track)
    return to_pil(surf)

def save(img, *parts):
    p = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    img.save(p)
    return p

if __name__ == '__main__':
    master = to_pil(app_icon(1024))
    save(master.resize((512, 512), Image.LANCZOS), 'build', 'icon.png')
    save(master.resize((256, 256), Image.LANCZOS), 'src', 'assets', 'icon.png')
    ico_sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
    imgs = [small_icon(s) if s <= 64 else master.resize((s, s), Image.LANCZOS) for s in ico_sizes]
    imgs[-1].save(os.path.join(ROOT, 'build', 'icon.ico'), sizes=[(s, s) for s in ico_sizes], append_images=imgs[:-1])
    save(small_icon(16), 'src', 'assets', 'tray16.png')
    save(small_icon(32), 'src', 'assets', 'tray32.png')
    for s in (16, 32, 48, 128):
        save(small_icon(s) if s <= 48 else master.resize((s, s), Image.LANCZOS), 'extension', 'icons', f'icon{s}.png')
    # 安卓：普通图标
    dens = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
    for d, k in dens.items():
        s = int(48 * k)
        save(small_icon(s) if s <= 64 else master.resize((s, s), Image.LANCZOS), 'android', 'res', f'mipmap-{d}', 'ic_launcher.png')
        # 通知栏小图标：纯白剪影 24dp
        n = int(24 * k)
        save(fg_only(n * 4, 1.32, glow=False, track=False).resize((n, n), Image.LANCZOS), 'android', 'res', f'drawable-{d}', 'ic_stat_dm.png')
    # 安卓 8+ 自适应图标前景（108dp 画布，图形在中间 66dp 安全区内）
    save(fg_only(432 * 2, 0.70, progress=(0.55, 1, 0.93)).resize((432, 432), Image.LANCZOS), 'android', 'res', 'drawable-nodpi', 'ic_launcher_fg.png')
    # 预览图
    prev = Image.new('RGBA', (1180, 420), (243, 245, 249, 255))
    prev.alpha_composite(master.resize((300, 300), Image.LANCZOS), (40, 60))
    x = 380
    for s in (128, 64, 48, 32, 16):
        im = small_icon(s) if s <= 64 else master.resize((s, s), Image.LANCZOS)
        prev.alpha_composite(im, (x, 210 - s // 2))
        x += s + 40
    dark = Image.new('RGBA', (340, 300), (30, 32, 38, 255))
    dark.alpha_composite(master.resize((140, 140), Image.LANCZOS), (30, 80))
    fg = fg_only(512, 0.70, progress=(0.55, 1, 0.93)).resize((150, 150), Image.LANCZOS)
    circ = Image.new('RGBA', (150, 150), (0, 0, 0, 0))
    from PIL import ImageDraw
    mask = Image.new('L', (150, 150), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, 149, 149), fill=255)
    bg = Image.new('RGBA', (150, 150), (51, 92, 245, 255))
    bg.alpha_composite(fg)
    circ.paste(bg, (0, 0), mask)
    dark.alpha_composite(circ, (180, 75))
    prev.alpha_composite(dark, (820, 60))
    prev.save('/tmp/shots/icon-preview.png')
    print('ok')
