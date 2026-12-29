#!/usr/bin/env python3
"""画主题卡片上的线条画，写进 app/art-66.js。用法：python3 tools/line_art.py
像手画的：每一笔有轻重（中间粗、两头收尖）、有一点抖，重要的线再描一遍，不完全重合。加新主题就在 ART 里加一个画法。"""
import math, pathlib, random
import numpy as np

W, H, PI = 215, 150, math.pi


def smooth_noise(n, step, rnd):
    k = np.array([rnd.uniform(-1, 1) for _ in range(int(n / step) + 4)])
    x = np.arange(n) / step
    i = x.astype(int); f = x - i; f = f * f * (3 - 2 * f)
    return k[i] * (1 - f) + k[i + 1] * f


class Pen:
    def __init__(self, seed):
        self.rnd, self.out = random.Random(seed), []

    def line(self, pts, w=2.6, shake=.8, taper=.16, curve=True):
        """一笔：pts 是经过的点；curve 为真时连成顺滑的曲线"""
        p = np.array(pts, float)
        if curve and len(p) > 2:
            q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]]); seg = []
            for a, b, c, d in zip(q, q[1:], q[2:], q[3:]):
                t = np.linspace(0, 1, 14, endpoint=False)[:, None]
                seg.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3))
            p = np.vstack(seg + [p[-1:]])
        d = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        n = max(6, int(d[-1] / 4)); s = np.linspace(0, d[-1], n)
        x, y = np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1])
        x += shake * smooth_noise(n, 7, self.rnd) + .22 * smooth_noise(n, 2, self.rnd)
        y += shake * smooth_noise(n, 7, self.rnd) + .22 * smooth_noise(n, 2, self.rnd)
        gx, gy = np.gradient(x), np.gradient(y); g = np.hypot(gx, gy) + 1e-6
        u = np.linspace(0, 1, n)
        ends = np.minimum(1, np.minimum(u, 1 - u) / max(taper, 1e-3))
        r = w / 2 * (.35 + .65 * np.sin(ends * PI / 2)) * (1 + .28 * smooth_noise(n, 9, self.rnd))
        nx, ny = -gy / g * r, gx / g * r
        a = np.c_[x + nx, y + ny]; b = np.c_[x - nx, y - ny][::-1]; q = np.vstack([a, b])
        m = (q + np.roll(q, -1, axis=0)) / 2
        f = lambda v: f'{v:.1f}'.rstrip('0').rstrip('.')
        self.out.append(f'M{f(m[-1][0])} {f(m[-1][1])}' + ''.join(f'Q{f(c[0])} {f(c[1])} {f(e[0])} {f(e[1])}' for c, e in zip(q, m)) + 'Z')
        return self

    def twice(self, pts, w=2.6, off=1.6, **k):
        """描两遍：第二遍细一点、稍微错开，像起稿后又描了一次"""
        self.line(pts, w, **k)
        a, b = self.rnd.uniform(-off, off), self.rnd.uniform(-off, off)
        return self.line([(x + a, y + b) for x, y in pts], w * .5, **{**k, 'shake': 1.1})

    def ring(self, cx, cy, rx, ry, w=2.6, start=-2.2, turn=2 * PI + .35, tilt=0, **k):
        """圈：收笔时越过起笔处一点"""
        c, s = math.cos(tilt), math.sin(tilt); p = []
        for i in range(25):
            t = start + turn * i / 24; g = 1 + .035 * (i / 24 - .5)
            x, y = rx * g * math.cos(t), ry * g * math.sin(t); p.append((cx + x * c - y * s, cy + x * s + y * c))
        return self.line(p, w, **k)


def ai_new(p):  # 几条线汇成一条，和图标一样
    for j, y in enumerate([22, 47, 73, 101, 127]):
        e = lambda u: u * u * u * (u * (6 * u - 15) + 10)
        x0 = 58 + [6, 0, 9, 2, 8][j]
        q = [(x, (y + [3, -2, 1, 2, -3][j] * math.cos((x - x0) / 24)) * (1 - e(min(1, max(0, (x - 72) / 88)))) + (74 + (j - 2) * .9) * e(min(1, max(0, (x - 72) / 88)))) for x in range(x0, 222, 9)]
        p.line(q, 2.5, taper=.1)


def globe(p):  # 地球仪：斜着的轴、弧形支架、底座
    cx, cy, r, a = 138, 64, 43, -.38
    c, s = math.cos(a), math.sin(a); rot = lambda x, y: (cx + x * c - y * s, cy + x * s + y * c)
    p.ring(cx, cy, r, r, 2.9); p.ring(cx + .8, cy - .6, r - 1, r + .6, 1.1, start=.6, turn=4.4)
    for k, w in ((.42, 1.8), (-.42, 1.8), (.86, 1.4), (-.86, 1.4)):
        p.line([rot(k * r * math.sin(t), -r * math.cos(t)) for t in np.linspace(.1, PI - .08, 10)], w)
    for v in (-.52, 0, .5):
        h = r * math.sqrt(1 - v * v); p.line([rot(h * math.sin(t), v * r + 7 * math.cos(t)) for t in np.linspace(-PI / 2, PI / 2, 9)], 1.9)
    p.line([(cx + (r + 9) * math.cos(t), cy + (r + 9) * math.sin(t)) for t in np.linspace(-1.98, 1.2, 14)], 2.4)
    p.line([(cx + 19, cy + r + 5), (cx + 9, cy + r + 12), (cx + 2, cy + r + 22)], 2.6); p.line([(cx - 25, cy + r + 27), (cx, cy + r + 21), (cx + 28, cy + r + 27)], 2.8); p.line([(cx - 29, cy + r + 29), (cx + 32, cy + r + 28)], 2.2)


def ball(p):  # 动画里的弹跳球：落地压扁，弹起拉长
    g = 126
    for x0, x1, h, w in ((52, 104, 88, 1.7), (104, 154, 60, 1.7), (154, 192, 34, 1.5)):
        at = lambda u: (x0 + (x1 - x0) * u, g - 14 - h * 4 * u * (1 - u))
        for a, z in {52: ((.76, .97),), 104: ((.05, .3), (.7, .95)), 154: ((.07, .95),)}[x0]:  # 有球的地方线断开
            p.line([at(u) for u in np.linspace(a, z, 9)], w)
    p.ring(82, 34, 14, 13, 2.7); p.line([(75, 31), (79, 26), (85, 25)], 1.4)
    p.ring(104, g - 8, 18, 8.5, 2.7); p.ring(129, 50, 11, 14, 2.4, tilt=.1); p.ring(154, g - 8, 15, 8, 2.4); p.ring(196, g - 13, 11, 11.5, 2.4)
    p.line([(60, g + 3), (120, g + 1.5), (212, g + 3)], 2.2)
    for x in (82, 125, 177):
        p.line([(x, g + 9), (x + 15, g + 8.4)], 1.3)


def mic(p):  # 话筒
    cx = 138
    p.line([(cx - 19, 66), (cx - 19, 34), (cx - 13, 18), (cx, 12), (cx + 14, 18), (cx + 19, 34), (cx + 19, 66), (cx + 13, 82), (cx, 88), (cx - 13, 82), (cx - 19, 64)], 2.9, taper=.05)
    for y, h in ((30, 17), (41, 18), (52, 18)):
        p.line([(cx - h, y), (cx, y + 3.5), (cx + h, y - .5)], 1.6)
    p.line([(cx - 18, 64), (cx, 68), (cx + 18, 63)], 2.4)
    p.twice([(cx - 33, 56), (cx - 32, 74), (cx - 21, 95), (cx, 103), (cx + 22, 95), (cx + 32, 74), (cx + 33, 55)], 2.7)
    p.line([(cx, 103), (cx + 1, 116), (cx, 130)], 2.8); p.line([(cx - 24, 133), (cx, 130), (cx + 26, 132)], 2.8)
    for k, (d, w) in enumerate(((49, 2.1), (62, 1.6))):
        for s in (-1, 1):
            p.line([(cx + s * (d + 5 * math.cos(t)) , 48 + (16 + k * 8) * math.sin(t)) for t in np.linspace(-1.2, 1.2, 7)], w)


def leaf(p):  # 一枝叶子
    p.twice([(74, 138), (104, 112), (134, 78), (164, 44), (196, 14)], 2.8)
    for (x, y), a, l in (((97, 119), -2.05, 46), ((108, 108), .12, 50), ((128, 85), -2.15, 42), ((141, 70), .08, 44), ((160, 48), -2.2, 30)):
        ux, uy = math.cos(a), math.sin(a); nx, ny = -uy, ux
        at = lambda u, v: (x + ux * l * u + nx * l * v, y + uy * l * u + ny * l * v)
        p.line([at(0, 0), at(.25, .19), at(.6, .2), at(1, 0)], 2.4); p.line([at(.02, 0), at(.3, -.18), at(.65, -.17), at(1.02, .01)], 2.2)
        p.line([at(.06, 0), at(.5, .015), at(.86, 0)], 1.4)
        for u in (.32, .55):
            p.line([at(u, .01), at(u + .16, .12)], 1.1); p.line([at(u, 0), at(u + .16, -.11)], 1.1)


def plane(p):  # 纸飞机，后面一圈飞过的线
    p.line([(142, 60), (206, 20), (178, 86), (163, 67), (142, 60)], 2.8, curve=False, taper=.04)
    p.line([(206, 20), (163, 67)], 2.2); p.line([(163, 67), (164, 90), (171, 77)], 2.2, curve=False); p.line([(205, 21), (172, 77)], 1.3)
    q = [(150, 84), (138, 104), (116, 114), (96, 103), (97, 84), (113, 79), (122, 93), (112, 116), (86, 128), (60, 122)]
    for i in range(0, 9):
        a, b = np.array(q[i]), np.array(q[i + 1]); p.line([a + (b - a) * .08, a + (b - a) * .7], 1.9, taper=.3)


def flower(p):  # 一朵花
    cx, cy = 146, 56
    for i in range(7):
        a = 2 * PI * i / 7 - .3; l = 40 + (i % 3) * 3; ux, uy = math.cos(a), math.sin(a)
        at = lambda u, v: (cx + ux * l * u - uy * l * v, cy + uy * l * u + ux * l * v)
        p.line([at(.24, -.06), at(.55, -.3), at(.92, -.22), at(1.03, .02), at(.9, .24), at(.55, .29), at(.24, .07)], 2.4)
        p.line([at(.36, .01), at(.72, .03)], 1.2)
    p.ring(cx, cy, 9, 8.5, 2.5); p.ring(cx + 1, cy, 4, 4, 1.4)
    p.twice([(143, 100), (139, 118), (128, 146)], 2.6); p.line([(137, 122), (152, 108), (172, 109), (158, 122), (138, 124)], 2.2); p.line([(140, 122), (164, 112)], 1.2)


def book(p):  # 翻开的书
    p.line([(136, 40), (136, 116)], 2.4)
    p.twice([(136, 40), (118, 29), (96, 27), (73, 33)], 2.8); p.twice([(136, 40), (154, 28), (176, 26), (198, 32)], 2.8)
    p.line([(73, 33), (71, 106)], 2.6); p.line([(198, 32), (199, 105)], 2.6)
    p.line([(71, 106), (96, 100), (118, 104), (136, 116), (154, 103), (176, 99), (199, 105)], 2.8)
    p.line([(69, 113), (96, 107), (120, 112), (136, 123), (153, 111), (178, 106), (200, 112)], 1.7)
    for y in (53, 61, 74, 87):
        p.line([(83, y - 1), (103, y - 3), (124, y + 4)], 1.5); p.line([(148, y + 4), (168, y - 3), (188, y - 1)], 1.5)


def shelf(p):  # 几本立着的书，最后一本斜靠着
    p.line([(62, 129), (130, 127), (207, 129)], 2.8, taper=.05)
    for x, w, top in ((72, 21, 36), (95, 17, 24), (114, 24, 44)):
        p.twice([(x, 126), (x + .5, top)], 2.5, curve=False); p.line([(x, top), (x + w, top - 1), (x + w, 126)], 2.4, curve=False)
        p.line([(x + 3, top + 14), (x + w - 3, top + 13)], 1.5); p.line([(x + 3, top + 20), (x + w - 3, top + 19)], 1.5); p.line([(x + 3, 113), (x + w - 3, 112)], 1.5)
    p.twice([(174, 126), (142, 41)], 2.6, curve=False); p.line([(142, 41), (164, 33), (196, 118), (174, 126)], 2.6, curve=False, taper=.04)
    p.line([(149, 53), (166, 47)], 1.5); p.line([(151, 59), (168, 53)], 1.5); p.line([(170, 109), (187, 103)], 1.5)
    p.line([(103, 24), (103, 12), (108, 17), (112, 11), (112, 23)], 1.8, curve=False)


def ask(p):  # 一个大问号，旁边绕着小圈
    p.twice([(113, 52), (112, 31), (128, 15), (150, 13), (169, 25), (171, 46), (159, 61), (146, 72), (141, 87), (141, 101)], 3.4)
    p.ring(141, 122, 6.5, 6.5, 2.8); p.ring(141, 122, 2.5, 2.5, 1.5)
    for x, y, r in ((85, 44, 8), (72, 68, 4.5), (195, 74, 8), (186, 98, 4.5), (92, 100, 5.5)):
        p.ring(x, y, r, r * .95, 1.9)


def pot(p):  # 冒热气的锅
    p.twice([(84, 82), (87, 112), (99, 126), (141, 128), (183, 126), (195, 112), (198, 82)], 2.8)
    p.ring(141, 81, 58, 8, 2.6); p.line([(84, 92), (70, 90), (69, 103), (87, 105)], 2.2); p.line([(198, 92), (212, 90), (212, 103), (195, 105)], 2.2)
    for x in (116, 141, 166):
        p.line([(x, 62), (x - 6, 51), (x + 5, 40), (x - 2, 27)], 2)


def note(p):  # 音符
    p.ring(104, 113, 15, 11, 3, tilt=-.35); p.ring(172, 100, 15, 11, 3, tilt=-.35)
    p.twice([(118, 110), (119, 72), (119, 36)], 2.8, curve=False); p.twice([(186, 97), (187, 58), (187, 23)], 2.8, curve=False)
    p.twice([(119, 36), (153, 30), (187, 23)], 3.4); p.line([(119, 50), (153, 44), (187, 37)], 2.6)


def hill(p):  # 山和太阳
    p.twice([(64, 124), (92, 82), (116, 46), (138, 78), (166, 124)], 2.8, curve=False); p.twice([(140, 82), (160, 60), (184, 92), (206, 124)], 2.5, curve=False)
    p.line([(101, 69), (110, 75), (117, 66), (125, 74), (132, 69)], 2); p.line([(56, 126), (130, 125), (210, 127)], 2.2, taper=.05)
    p.ring(184, 32, 13, 13, 2.4)
    for x, y, a, b in ((184, 11, 184, 4), (203, 20, 208, 15), (164, 20, 159, 15), (206, 36, 212, 37)):
        p.line([(x, y), (a, b)], 1.7)


def spiral(p):  # 其他主题
    p.line([(142 + (5 + 2.05 * t) * math.cos(t), 75 + (5 + 1.95 * t) * math.sin(t)) for t in np.linspace(0, 6.6 * PI, 60)], 2.7, taper=.06)


ART = {'AI 前沿': ai_new, '看懂世界': globe, '动画和短片': ball, '科技访谈': mic, '生物': leaf, '设计和好玩': plane, '审美': flower, 'AI 基础': book, '': spiral, '推荐书': shelf, '哲学基础': ask, '锅': pot, '音符': note, '山': hill}

if __name__ == '__main__':
    out = ['/* 主题卡片上的线条画，由 tools/line_art.py 画出来，别手改 */', "'use strict';", 'App.art = (() => {', '  const A = {']
    for n, (k, f) in enumerate(ART.items()):
        p = Pen(41 + n); f(p); out.append(f"    '{k}': '{''.join(p.out)}',")
    out += ['  };', '  return t => `<svg class="art" viewBox="0 0 215 150" aria-hidden="true"><path d="${A[App.conf.art(t)] || A[\'\']}"/></svg>`;', '})();', '']
    pathlib.Path(__file__).resolve().parent.parent.joinpath('app/art-66.js').write_text('\n'.join(out), 'utf8')
