#!/usr/bin/env python3
"""给每段里的每一句补上开始时间，App 的「看文字」靠它逐句跟着声音走。
用法：python3 tools/sentence_times.py --asr 模型目录 episodes/ai-*.json
--asr 用语音识别听一遍，把按停顿猜错的句子改准；不加也能跑，但 280 处里约有 9 处会差 1 秒左右。
模型：github.com/k2-fsa/sherpa-onnx 的 asr-models 里 sherpa-onnx-paraformer-zh-2023-09-14，另需 pip install sherpa-onnx。
换了录音，make_episode.py 会重新写 json，里面就没有句子时间，App 自动退回按段跟；重跑本脚本就又是逐句。
只往 transcript 的每段里加 k：[[从第几个字开始, 秒], …]，别的不动。"""
import difflib, json, re, subprocess, sys, pathlib
import numpy as np

SR, HOP = 8000, 80  # 10 毫秒一格
END = re.compile(r'[。？！]+[”」』）]*(?:\[[\d\s,，、]+\])*[。？！”」』）]*')


def cuts(text):
    out = [0]
    for m in END.finditer(text):
        if len(re.sub(r'\W', '', text[m.end():])) >= 2 and m.end() - out[-1] >= 3:
            out.append(m.end())
    return out


def weight(s):
    s = re.sub(r'\[[\d\s,，、]+\]', '', s)
    latin = sum(max(1, len(w) / 3) for w in re.findall(r'[A-Za-z]+', s))
    return len(re.findall(r'[\u4e00-\u9fff]', s)) + latin + 1.5 * len(re.findall(r'\d', s)) + 1.2 * len(re.findall(r'[，；：、]', s)) + 2 * len(re.findall(r'[。？！]', s))


def level(mp3):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(mp3), '-ac', '1', '-ar', str(SR), '-f', 's16le', '-'], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.int16).astype(np.float32) / 32768
    a = a[:len(a) // HOP * HOP].reshape(-1, HOP)
    return 20 * np.log10(np.sqrt((a ** 2).mean(1)) + 1e-6)


def pauses(db, t0, t1):
    a, z = int(t0 * 100), min(int(t1 * 100), len(db))
    seg = db[a:z]
    if not len(seg):
        return []
    quiet, out, i = seg < np.percentile(seg, 90) - 24, [], 0
    while i < len(seg):
        if quiet[i]:
            j = i
            while j < len(seg) and quiet[j]:
                j += 1
            if j - i >= 8:
                out.append(((a + i) / 100, (a + j) / 100))
            i = j
        else:
            i += 1
    return out


def listener(model):
    import sherpa_onnx
    r = sherpa_onnx.OfflineRecognizer.from_paraformer(paraformer=f'{model}/model.int8.onnx', tokens=f'{model}/tokens.txt', num_threads=4)
    digit = dict(zip('0123456789', '零一二三四五六七八九'))

    def hear(wave, s, c):
        """这段里从第 c 个字起的那几句，各自第一个字响起的秒数；听不准的给 None"""
        t0 = max(0, s['t'] - .2); st = r.create_stream()
        st.accept_waveform(16000, wave[int(t0 * 16000):int((s['t'] + s['d'] + .2) * 16000)]); r.decode_stream(st)
        got = [(x, t0 + t) for tk, t in zip(st.result.tokens, st.result.timestamps) for x in tk.replace('@@', '').lower()]
        text = re.sub(r'\[[\d\s,，、]+\]', lambda m: ' ' * len(m[0]), s['text'])
        mine = [(n, digit.get(x, x.lower())) for n, x in enumerate(text) if re.match(r'[\u4e00-\u9fffA-Za-z0-9]', x)]
        at = {mine[b.a + q][0]: got[b.b + q][1] for b in difflib.SequenceMatcher(None, [x for _, x in mine], [x for x, _ in got], autojunk=False).get_matching_blocks() for q in range(b.size)}
        out = []
        for x in c:
            hit = [(q, at[n]) for q, n in enumerate([n for n, _ in mine if n >= x][:4]) if n in at]
            out.append(hit[0][1] - .2 * hit[0][0] if hit else None)
        return out
    return hear


def wave16(mp3):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(mp3), '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768


def main():
    weak, moved, files = 0, 0, sys.argv[1:]
    hear = None
    if files[0] == '--asr':
        hear = listener(files[1]); files = files[2:]
    for f in files:
        p = pathlib.Path(f); d = json.loads(p.read_text('utf8')); db = level(p.with_name(d['audio'])); wave = wave16(p.with_name(d['audio'])) if hear else None
        for i, s in enumerate(d['transcript']):
            s.pop('k', None)
            c = cuts(s['text'])
            if len(c) < 2:
                continue
            w = [weight(s['text'][x:y]) for x, y in zip(c, c[1:] + [None])]
            ps, k, tot, acc, last = pauses(db, s['t'] + .3, s['t'] + s['d'] - .3), [[0, s['t']]], sum(w), 0, s['t']
            for n, x in enumerate(c[1:]):
                acc += w[n]
                want = s['t'] + s['d'] * acc / tot
                # 离按字数估的位置越近、停得越久越像句子之间
                good = [(abs((a + z) / 2 - want) - 2.2 * min(z - a, .6), z) for a, z in ps if z > last + .3 and abs((a + z) / 2 - want) < 1.8]
                if not good:
                    weak += 1; print('没找到停顿', p.stem, i, s['text'][x:x + 12])
                last = round(min(good)[1] - .04 if good else want, 2)
                k.append([x, last])
            for n, t in enumerate(hear(wave, s, c[1:]) if hear else [], 1):
                if t is not None and abs(t - k[n][1]) > .3:
                    near = [z - .04 for a, z in ps if abs(z - t) < .4]
                    was, k[n][1] = k[n][1], round(min(near, key=lambda z: abs(z - t)) if near else t - .04, 2)
                    moved += 1; print('按听到的改', p.stem, i, was, '→', k[n][1], s['text'][k[n][0]:k[n][0] + 12])
            assert all(a[1] < b[1] for a, b in zip(k, k[1:])), (p.stem, i, k)
            s['k'] = k
        out = json.dumps(d, ensure_ascii=False, indent=1) + '\n'
        out = re.sub(r'"k": \[[\s\d.,\[\]]+?\n   \]', lambda m: re.sub(r'\s+', '', m[0]), out)
        p.write_text(out, 'utf8')
    print('没找到停顿的', weak, '，按听到的改了', moved)


main()
