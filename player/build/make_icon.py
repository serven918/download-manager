#!/usr/bin/env python3
# 生成 DM-player 图标：python3 player/build/make_icon.py
# 设计：紫→粉渐变圆角方块 + 白色圆角播放三角 + 一圈播放进度环（和 DM 同一个家族，颜色不同）
import math, os
import cairocffi as cairo
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

def squircle(ctx, x, y, w, h, r):
    ctx.new_path()
    ctx.move_to(x + r, y)
    ctx.line_to(x + w - r, y); ctx.curve_to(x + w, y, x + w, y, x + w, y + r)
    ctx.line_to(x + w, y + h - r); ctx.curve_to(x + w, y + h, x + w, y + h, x + w - r, y + h)
    ctx.line_to(x + r, y + h); ctx.curve_to(x, y + h, x, y + h, x, y + h - r)
    ctx.line_to(x, y + r); ctx.curve_to(x, y, x, y, x + r, y)
    ctx.close_path()

def draw(S):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, S, S)
    ctx = cairo.Context(surf)
    m = S * 0.04
    squircle(ctx, m, m, S - 2 * m, S - 2 * m, S * 0.24)
    g = cairo.LinearGradient(0, 0, S, S)
    g.add_color_stop_rgb(0, 0.49, 0.36, 1.0)    # 紫
    g.add_color_stop_rgb(0.55, 0.78, 0.28, 0.93)
    g.add_color_stop_rgb(1, 1.0, 0.33, 0.55)    # 粉
    ctx.set_source(g)
    ctx.fill_preserve()
    # 顶部高光
    hl = cairo.LinearGradient(0, 0, 0, S)
    hl.add_color_stop_rgba(0, 1, 1, 1, 0.22)
    hl.add_color_stop_rgba(0.5, 1, 1, 1, 0)
    ctx.set_source(hl)
    ctx.fill()
    cx = cy = S / 2
    R = 0.31 * S
    lw = 0.06 * S
    ctx.set_line_cap(cairo.LINE_CAP_ROUND)
    ctx.set_line_width(lw)
    ctx.set_source_rgba(1, 1, 1, 0.25)
    ctx.arc(cx, cy, R, 0, 2 * math.pi)
    ctx.stroke()
    ctx.set_source_rgba(1, 1, 1, 1)
    ctx.arc(cx, cy, R, -math.pi / 2, -math.pi / 2 + math.radians(250))
    ctx.stroke()
    # 圆角播放三角
    t = 0.17 * S
    pts = [(cx - t * 0.62, cy - t), (cx - t * 0.62, cy + t), (cx + t * 1.05, cy)]
    ctx.set_line_join(cairo.LINE_JOIN_ROUND)
    ctx.set_line_width(S * 0.05)
    ctx.move_to(*pts[0]); ctx.line_to(*pts[1]); ctx.line_to(*pts[2]); ctx.close_path()
    ctx.set_source_rgba(1, 1, 1, 1)
    ctx.fill_preserve()
    ctx.stroke()
    return surf

def main():
    big = draw(1024)
    out = os.path.join(HERE, 'icon.png')
    big.write_to_png(out)
    img = Image.open(out).convert('RGBA')
    img.save(os.path.join(HERE, 'icon.ico'), sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
    img.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, 'renderer', 'assets', 'icon.png'))
    print('图标已生成')

if __name__ == '__main__':
    main()
