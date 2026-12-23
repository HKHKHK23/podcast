#!/usr/bin/env python3
"""把「信源」格式的文字稿（.md）做成一集播客：MP3 + 带时间点的文稿和题目（.json）。

用法（在电脑上）：
  pip install edge-tts            # 默认引擎，免费，要联网
  python tools/make_episode.py scripts/ep1.md             # 输出在 out/ 里
  python tools/make_episode.py scripts/ep1.md --publish   # 直接放进网页（episodes/），推送后手机自动出现

  # 换引擎：
  python tools/make_episode.py ep1.md --engine kokoro --model-dir 模型目录               # 离线，pip install sherpa-onnx soundfile
  python tools/make_episode.py ep1.md --engine voxcpm \
      --ref-a 我的声音.wav --ref-a-text "这段录音里说的原话"                               # 用你自己的声音（VoxCPM 克隆）

  # 用别的模型录好的声音（文稿里一行 A: 一个文件，按顺序 001.mp3、002.mp3…），这里只排停顿、合成和上架。
  # 一行可以是一整段：网页上会自动按句分行，点哪句跳哪句。
  python tools/make_episode.py ep1.md --engine files --lines 录音目录 --voice-a "CosyVoice3 若禾" --publish

需要 ffmpeg 在 PATH 里。
"""
import argparse, asyncio, difflib, glob, hashlib, json, os, re, subprocess, sys, tempfile, time

import numpy as np

SR = 24000
CITE = re.compile(r"\[(\d+(?:\s*[,，、]\s*\d+)*)\]")


PAUSE = re.compile(r"（停\s*([\d.]*)）")  # 文稿里写在问题后面：停约 2 秒，让人在心里想；不显示，不念；一段里可以有几处。自动找的位置不对时写明是这段录音的第几秒，如（停 1.4）


def speakable(t):
    return re.sub(r"\s+", " ", CITE.sub("", t)).strip()


def weight(t):
    """一段字大约念多久，以一个汉字为 1。标点按停顿算，英文字母按半个字算。"""
    abc = sum(len(x) if x.isupper() else max(1, len(x) / 2) for x in re.findall(r"[A-Za-z]+", t))
    return abc + len(re.findall(r"[^\W_A-Za-z]", t)) + 1.2 * len(re.findall(r"[，、：；,:;]", t)) + 2.2 * len(re.findall(r"[。？！…?!]+", t))


def silences(a):
    """录音里的停顿：(开始, 结束)，单位秒，0.1 秒以上，不含首尾。"""
    f = int(0.02 * SR)
    rms = np.sqrt(np.mean(a[:len(a) // f * f].reshape(-1, f) ** 2, axis=1))
    quiet = np.concatenate([[0], (rms < max(0.006, rms.max() * 0.03)).astype(int), [0]])
    return [(x * 0.02, y * 0.02) for x, y in np.flatnonzero(np.diff(quiet)).reshape(-1, 2) if y - x >= 5 and x > 0 and y < len(rms)]


EAR = None  # 语音识别（--asr），用来听出每个字在第几秒


def listen(a):
    """听一遍，返回 (每个字, 每个字的秒数)。"""
    r = EAR.create_stream()
    r.accept_waveform(16000, np.interp(np.arange(0, len(a), SR / 16000), np.arange(len(a)), a).astype(np.float32))
    EAR.decode_stream(r)
    ch, at = "", []
    for w, t in zip(r.result.tokens, r.result.timestamps):
        for c in re.sub(r"\W", "", w).lower():
            ch += c; at.append(t)
    return ch, at


def quietest(a, x, y):
    """x 到 y 秒之间最安静的一点。停顿里可能有换气声，从这里切才不会切断它。"""
    i, w = int(max(0, x) * SR), int(0.04 * SR)
    e = np.convolve(a[i:max(int(y * SR), i + w)] ** 2, np.ones(w), "valid")
    ok = np.flatnonzero(e <= e.min() * 2 + w * 1e-6)  # 差不多一样静的，取最靠中间的
    return (i + int(ok[np.argmin(np.abs(ok - len(e) / 2))]) + w // 2) / SR


def align_by_ear(a, parts):
    """听出每句最后一个字和下一句第一个字在哪，取中间那处停顿。对不上的返回 None。"""
    ch, at = listen(a)
    txt = [re.sub(r"\W", "", speakable(p)).lower() for p in parts]
    all_, hit = "".join(txt), {}
    for x, y, n in difflib.SequenceMatcher(None, all_, ch, autojunk=False).get_matching_blocks():
        for i in range(n):
            hit[x + i] = at[y + i]
    runs, out, k = silences(a), [], 0
    for p in txt[:-1]:
        k += len(p)
        l, r = max((i for i in hit if i < k), default=None), min((i for i in hit if i >= k), default=None)
        if l is None or r is None:
            return None
        x, y = hit[l] + 0.12, hit[r] + 0.1  # 识别给的是字开头附近
        inside = [q for q in runs if q[1] > x - 0.05 and q[0] < y + 0.1]
        out.append(max(inside, key=lambda q: q[1] - q[0]) if inside else (max(x, y - 0.1), y))
    return out if all(p[1] <= q[0] + 0.01 for p, q in zip(out, out[1:])) else None


def align(a, parts):
    """parts 是一段录音里依次念的几句，返回句与句之间各是哪处停顿。停顿不够分时返回 None。没有语音识别时按字数估，约六分之一会估错。"""
    if EAR:
        return align_by_ear(a, parts)
    runs, n = silences(a), len(parts) - 1
    if len(runs) < n:
        return None
    w = [weight(speakable(p)) for p in parts]
    rate = len(a) / SR / sum(w)
    best = {-1: (0.0, 0.0, [])}  # 选到第几处停顿 -> (代价, 时间, 选过的)
    for j in range(n):
        new = {}
        for k, (x, y) in enumerate(runs):
            m, want = (x + y) / 2, w[j] * rate
            c = [(v[0] + (m - v[1] - want) ** 2 / (want + 0.5) - 1.5 * min(y - x, 0.6), v[2]) for q, v in best.items() if q < k]
            if c:
                cost, path = min(c, key=lambda z: z[0])
                new[k] = (cost, m, path + [k])
        best = new
    want = w[n] * rate
    return [runs[k] for k in min(best.values(), key=lambda v: v[0] + (len(a) / SR - v[1] - want) ** 2 / (want + 0.5))[2]] if best else None


SENT = re.compile(r"[^。？！?!…]*[。？！?!…]+(?:[”’」』）\"]|\[[^\]]*\])*|[^。？！?!…]+$")


def cut(text, stops):
    """按句号、问号和（停）切开。返回 [(字, 后面那处停顿的写法或 None)]。"""
    ends, k = set(stops), 0
    for m in SENT.finditer(text):
        ends.add(m.end())
    out = []
    for e in sorted(ends | {len(text)}):
        if text[k:e].strip():
            out.append((text[k:e], stops.get(e)))
        k = e
    return out


def parse_script(txt):
    ep = {"title": "", "summary": "", "show": "", "date": "", "names": {}, "chapters": [], "transcript": [], "quiz": [], "sources": []}
    in_src = False
    txt = re.sub(r"^```\w*$", "", txt, flags=re.M)
    for raw in txt.splitlines():
        l = raw.strip()
        if not l:
            continue
        m = re.match(r"^#\s+(.+)", l)
        if m and not l.startswith("##"):
            ep["title"] = m.group(1).strip(); continue
        m = re.match(r"^##\s*(.+)", l)
        if m:
            h = m.group(1).strip()
            in_src = bool(re.match(r"^(来源|参考|出处|sources?|references?)", h, re.I))
            if not in_src:
                ep["chapters"].append({"title": h, "seg": len(ep["transcript"])})
            continue
        m = re.match(r"^>\s*(.*)", l)
        if m:
            ep["summary"] += ("\n" if ep["summary"] else "") + m.group(1); continue
        m = re.match(r"^@(\w+)\s*[:：]\s*(.+)", l)
        if m:
            k, v = m.group(1).lower(), m.group(2).strip()
            if k == "show": ep["show"] = v
            elif k == "date": ep["date"] = v[:10]
            elif k == "n": ep["n"] = int(v)
            elif len(k) == 1: ep["names"][k.upper()] = v
            continue
        if in_src:
            m = re.match(r"^[-*•]?\s*\[(\d+)\]\s*(.*)", l)
            if m:
                s = {"n": int(m.group(1)), "title": "", "date": "", "url": "", "note": ""}
                rest = []
                for p in [x.strip() for x in re.split(r"[|｜]", m.group(2)) if x.strip()]:
                    if not s["url"] and p.startswith("http"): s["url"] = p.split()[0]
                    elif not s["date"] and re.match(r"^\d{4}([-./年]\d{1,2})?", p) and len(p) <= 16: s["date"] = p
                    elif not s["title"]: s["title"] = p
                    else: rest.append(p)
                s["note"] = " · ".join(rest)
                ep["sources"].append(s)
            continue
        m = re.match(r"^[~～]\s*(\d+)$", l)
        if m and ep["transcript"]:  # 留白几秒，让听的人自己说一遍
            ep["transcript"][-1]["hold"] = int(m.group(1)); continue
        m = re.match(r"^[?？]\s*(.+)", l)
        if m:  # 选择题，听到上一句之后可以答；不录进音频
            ep["quiz"].append({"seg": len(ep["transcript"]) - 1, "q": m.group(1), "options": [], "answer": -1, "explain": ""}); continue
        m = re.match(r"^[!！]\s*(.+)", l)
        if m:  # 「自己讲一遍」的提示语，放在网页的题目区，不录进音频
            ep["say"] = m.group(1); continue
        m = re.match(r"^([-+=])\s*(.+)", l)
        if m and ep["quiz"] and ep["quiz"][-1]["seg"] == len(ep["transcript"]) - 1:
            q = ep["quiz"][-1]
            if m.group(1) == "=": q["explain"] = m.group(2)
            else:
                if m.group(1) == "+": q["answer"] = len(q["options"])
                q["options"].append(m.group(2))
            continue
        m = re.match(r"^([A-Z])\s*[:：]\s*(.+)", l)
        if m:
            ep["transcript"].append({"sp": m.group(1), "text": m.group(2).strip()}); continue
        if ep["transcript"] and not l.startswith(("-", "*")):
            ep["transcript"][-1]["text"] += l
    for s in ep["transcript"]:
        s["stops"], text, k = {}, "", 0
        for m in PAUSE.finditer(s["text"]):
            text += s["text"][k:m.start()]; k = m.end()
            s["stops"][len(text)] = float(m.group(1) or 0)
        s["text"] = text + s["text"][k:]
    for q in ep["quiz"]:
        if q["seg"] < 0 or q["answer"] < 0 or not 2 <= len(q["options"]) <= 4 or not q["explain"]:
            sys.exit("这道题没写全（要有 2–4 个选项、一个 + 正确项、一句 = 解释，且前面有对话）：" + q["q"])
    return ep


def ffmpeg_decode(data: bytes) -> np.ndarray:
    p = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-f", "f32le", "-ac", "1", "-ar", str(SR), "pipe:1"],
                       input=data, capture_output=True, check=True)
    return np.frombuffer(p.stdout, dtype=np.float32).copy()


def resample(x, sr):
    if sr == SR:
        return x.astype(np.float32)
    n = int(round(len(x) * SR / sr))
    return np.interp(np.linspace(0, len(x), n, endpoint=False), np.arange(len(x)), x).astype(np.float32)


# ---------------- engines ----------------
class Edge:
    """微软 Edge 在线神经音色，免费。常用：zh-CN-XiaoxiaoNeural（女）、zh-CN-YunxiNeural（男）、zh-CN-YunjianNeural（男，沉）。"""
    def __init__(self, a, b, rate):
        if os.environ.get("SSL_CERT_FILE"):  # 公司或云端代理的自签证书
            import certifi
            certifi.where = lambda: os.environ["SSL_CERT_FILE"]
        import edge_tts  # noqa
        self.v = {"A": a or "zh-CN-XiaoxiaoNeural", "B": b or "zh-CN-YunxiNeural"}
        self.rate = rate

    def say(self, text, sp):
        import edge_tts
        async def go():
            c = edge_tts.Communicate(text, self.v.get(sp, self.v["A"]), rate=self.rate, proxy=os.environ.get("HTTPS_PROXY"))
            buf = b""
            async for ch in c.stream():
                if ch["type"] == "audio":
                    buf += ch["data"]
            return buf
        for i in range(4):
            try:
                return ffmpeg_decode(asyncio.run(go()))
            except Exception as e:  # 网络抖动重试
                if i == 3: raise
                time.sleep(2 + i * 3)


class Kokoro:
    """离线 Kokoro v1.1-zh（sherpa-onnx）。说话人编号：3–57 女声，58–102 男声。"""
    def __init__(self, a, b, model_dir, speed=0.88):
        import sherpa_onnx
        self.speed = speed
        d = model_dir.rstrip("/") + "/"
        cfg = sherpa_onnx.OfflineTtsConfig(
            model=sherpa_onnx.OfflineTtsModelConfig(kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
                model=d + "model.onnx", voices=d + "voices.bin", tokens=d + "tokens.txt", data_dir=d + "espeak-ng-data",
                dict_dir=d + "dict", lexicon=d + "lexicon-us-en.txt," + d + "lexicon-zh.txt"), num_threads=os.cpu_count() or 4),
            rule_fsts=d + "date-zh.fst," + d + "phone-zh.fst," + d + "number-zh.fst", max_num_sentences=1)
        self.tts = sherpa_onnx.OfflineTts(cfg)
        self.v = {"A": int(a or 3), "B": int(b or 60)}

    def say(self, text, sp):
        a = self.tts.generate(text, sid=self.v.get(sp, self.v["A"]), speed=self.speed)
        return resample(np.asarray(a.samples, dtype=np.float32), a.sample_rate)


class VoxCPM:
    """VoxCPM（OpenBMB）。给一段你自己的录音和它的原话，就用你的声音读。"""
    def __init__(self, args):
        from voxcpm import VoxCPM as V
        self.m = V.from_pretrained(args.voxcpm_model)
        self.sr = self.m.tts_model.sample_rate
        self.ref = {"A": (args.ref_a, args.ref_a_text), "B": (args.ref_b or args.ref_a, args.ref_b_text or args.ref_a_text)}

    def say(self, text, sp):
        wav, txt = self.ref.get(sp, self.ref["A"])
        kw = {"prompt_wav_path": wav, "prompt_text": txt} if wav and txt else {}
        return resample(np.asarray(self.m.generate(text=text, cfg_value=2.0, inference_timesteps=10, **kw), dtype=np.float32), self.sr)


class Files:
    """逐句录好的文件，按文稿顺序取。"""
    def __init__(self, d, name):
        self.f = sorted(os.path.join(d, x) for x in os.listdir(d) if re.match(r"\d+\.(mp3|wav|flac)$", x))
        self.i, self.v = 0, {"A": name or "", "B": ""}

    def say(self, text, sp):
        self.i += 1
        return ffmpeg_decode(open(self.f[self.i - 1], "rb").read())


def gap(a, b):
    """同一个人两句之间停多久：问完、话没说完多停一点，紧接着的短句接得快。"""
    end = a.rstrip('"”’」')[-1:]
    if len(a) >= 50 and len(b) >= 50:  # 一段一段的稿子：接着说的停得短，换话题的停得长
        g = 0.95 if end == "…" else 0.75 if re.match(r"好，|说到|反过来|还没完|切完|第[一二三四五]个?件?|最后|就这些", b) else 0.42 if re.match(r"不过|所以|可是?|那|因为|其实|而且|还真|有，|你", b) else 0.62 if end in "？?" else 0.56
        return g + (len(a) * 7 + len(b) * 3) % 13 / 100
    g = 0.75 if end in "？?" else 0.85 if end == "…" else 0.45
    if len(b) <= 8: g -= 0.12
    if len(a) >= 60: g += 0.1
    return g + (len(a) * 7 + len(b) * 3) % 11 / 100  # 长短错开，不要每次一样


def chime(sec):
    """留白，开头和结尾各一声轻提示音，让人知道没断。"""
    g = np.zeros(int(sec * SR), np.float32)
    n = int(0.16 * SR)
    for at, f in ((0.3, 660), (sec - 0.5, 880)):
        i = int(at * SR)
        g[i:i + n] += (0.12 * np.sin(2 * np.pi * f * np.arange(n) / SR) * np.hanning(n)).astype(np.float32)
    return g


def split_long(text, limit=180):
    if len(text) <= limit:
        return [text]
    parts, cur = [], ""
    for piece in re.split(r"(?<=[。！？；!?;])", text):
        if cur and len(cur) + len(piece) > limit:
            parts.append(cur); cur = ""
        cur += piece
    if cur:
        parts.append(cur)
    return parts


def publish(meta, mp3):
    """放进网页。rev 是音频和文稿的指纹：变了，手机会自动换成新版。"""
    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "episodes")
    base = os.path.splitext(meta["audio"])[0]
    data = open(mp3, "rb").read()
    text = json.dumps(dict(meta, builtin=True), ensure_ascii=False, indent=1)
    open(os.path.join(d, base + ".mp3"), "wb").write(data)
    open(os.path.join(d, base + ".json"), "w", encoding="utf-8").write(text)
    p = os.path.join(d, "index.json")
    idx = json.load(open(p, encoding="utf-8"))
    item = {"id": meta["id"], "rev": hashlib.sha256(data + text.encode()).hexdigest()[:10], "json": f"episodes/{base}.json",
            "audio": f"episodes/{base}.mp3", "mime": "audio/mpeg", "size": len(data),
            "show": meta["show"], **({"n": meta["n"]} if "n" in meta else {}), "title": meta["title"], "date": meta["date"], "duration": meta["duration"],
            "marks": [q["t"] for q in meta["quiz"]]}
    idx["episodes"] = [x for x in idx["episodes"] if x["id"] != item["id"]] + [item]
    idx["episodes"].sort(key=lambda x: x["id"])
    json.dump(idx, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def load_ear(d):
    import sherpa_onnx
    m = glob.glob(d.rstrip("/") + "/model*.onnx")
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(model=sorted(m)[0], tokens=d.rstrip("/") + "/tokens.txt", num_threads=os.cpu_count() or 4, language="zh", use_itn=False)


def main():
    global EAR
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("script")
    ap.add_argument("--out", default="out")
    ap.add_argument("--engine", default="edge", choices=["edge", "kokoro", "voxcpm", "files"])
    ap.add_argument("--voice-a"); ap.add_argument("--voice-b")
    ap.add_argument("--lines", help="files 引擎的录音目录")
    ap.add_argument("--rate", default="+10%", help="edge 语速，如 +10%%")
    ap.add_argument("--speed", type=float, default=0.88, help="kokoro 语速，1 为原速")
    ap.add_argument("--model-dir", default="models/kokoro-multi-lang-v1_1")
    ap.add_argument("--voxcpm-model", default="openbmb/VoxCPM2")
    ap.add_argument("--ref-a"); ap.add_argument("--ref-a-text"); ap.add_argument("--ref-b"); ap.add_argument("--ref-b-text")
    ap.add_argument("--asr", help="SenseVoice 模型目录（GitHub k2-fsa/sherpa-onnx 的 asr-models）；一行是一整段时要用，分句才准")
    ap.add_argument("--bitrate", default="64k")
    ap.add_argument("--lufs", type=float, default=-18, help="整集响度")
    ap.add_argument("--id", help="节目 id（默认用文件名）")
    ap.add_argument("--publish", action="store_true", help="写进网页的 episodes/ 并更新 index.json")
    args = ap.parse_args()

    EAR = load_ear(args.asr) if args.asr else None
    ep = parse_script(open(args.script, encoding="utf-8").read())
    if not ep["transcript"]:
        sys.exit("没有找到以 A: / B: 开头的对话")
    eng = {"edge": lambda: Edge(args.voice_a, args.voice_b, args.rate),
           "kokoro": lambda: Kokoro(args.voice_a, args.voice_b, args.model_dir, args.speed), "voxcpm": lambda: VoxCPM(args),
           "files": lambda: Files(args.lines, args.voice_a)}[args.engine]()

    if args.engine == "files" and len(eng.f) != len(ep["transcript"]):
        sys.exit(f"录音 {len(eng.f)} 个，文稿 {len(ep['transcript'])} 句，对不上")
    chap_starts = {c["seg"] for c in ep["chapters"]}
    pieces, t, prev = [], 0.0, None
    room, at_ = None, 0  # 录音目录里有 room.wav（房间底噪）时，补的停顿也铺上，免得一停就死寂
    if args.engine == "files" and os.path.exists(os.path.join(args.lines, "room.wav")):
        room = ffmpeg_decode(open(os.path.join(args.lines, "room.wav"), "rb").read())

    def hush(sec):
        """一段停顿：有底噪铺底噪，没有就是静音。"""
        nonlocal at_
        n = int(sec * SR)
        if room is None or n <= 0:
            return np.zeros(max(0, n), np.float32)
        x = np.take(room, np.arange(at_, at_ + n), mode="wrap").astype(np.float32); at_ = (at_ + n) % len(room)
        return x

    def add(text, sp, stops):
        """读一段，返回里面每一行 [(字, 开始, 时长)]。去掉首尾静音；段中的（停）拉长到 2 秒。"""
        nonlocal t
        audio = [eng.say(part, sp) for part in ([text] if args.engine == "files" else split_long(speakable(text))) if part.strip()]
        a = np.concatenate(audio) if audio else np.zeros(int(0.3 * SR), np.float32)
        nz = np.where(np.abs(a) > 0.01)[0]
        if len(nz):
            a = a[max(0, nz[0] - int(0.03 * SR)): nz[-1] + int(0.08 * SR)]
        parts = cut(text, stops)
        where = align(a, [p for p, _ in parts]) if len(parts) > 1 else []
        if where is None:
            if any(h is not None for _, h in parts[:-1]):
                sys.exit("这一段的停顿不够，要重录：" + text)
            print("\n这一段停顿太少，整段当一行：" + text[:20]); parts, where = [(text, None)], []
        out, line, start, k, base = [], "", 0.0, 0, t
        for j, (p, h) in enumerate(parts):
            line += p
            if j == len(parts) - 1:
                m = len(a) / SR
            else:
                x, y = where[j]
                if h:  # 文稿写明了第几秒
                    x, y = min(silences(a), key=lambda q: abs(sum(q) / 2 - h))
                m = quietest(a, x, y)
            if j < len(parts) - 1 and h is None and (len(line) < 18 or len(parts[j + 1][0]) < 6):
                continue  # 太短的和下一句放一行
            piece = a[int(k * SR):int(m * SR)].copy(); f = min(len(piece), int(0.01 * SR))
            if h is not None and room is None: piece[-f:] *= np.linspace(1, 0, f)
            pieces.append(piece); t += len(piece) / SR; k = int(m * SR) / SR
            out.append((line.strip(), start if not out else out[-1][3], None, None))
            if j < len(parts) - 1:
                if h is not None:
                    add_ = max(0.0, 2.0 - (y - x)); pieces.append(hush(add_)); t += add_
                    print(f"\n停在 {m:.2f} 秒：{p}｜{parts[j + 1][0]}")
                nxt = t - base + (y - x) / 2 - 0.05
            else:
                nxt = t - base
            out[-1] = (*out[-1][:2], t - base - out[-1][1], nxt); line = ""
        return [(x, round(base + b, 2), round(d, 2)) for x, b, d, _ in out]

    def rest(sec):
        nonlocal t
        pieces.append(hush(sec)); t += sec

    n, think, lines, first = len(ep["transcript"]), False, [], []  # lines 是网页上的一行一行，first 是每段从第几行开始
    for i, s in enumerate(ep["transcript"]):
        if i:
            rest(2.0 if think else 1.15 + len(s["text"]) * 7 % 31 / 100 if i in chap_starts else 0.32 if s["sp"] != prev else gap(ep["transcript"][i - 1]["text"], s["text"]))
        first.append(len(lines))
        lines += [{"sp": s["sp"], "text": x, "t": b, "d": d} for x, b, d in add(s["text"], s["sp"], s["stops"])]
        think = len(s["text"]) in s["stops"]
        prev = s["sp"]
        if s.get("hold"):
            pieces.append(chime(s["hold"])); t += s["hold"]; lines[-1]["hold"] = s["hold"]
        for q in [q for q in ep["quiz"] if q["seg"] == i]:
            q["t"] = round(t, 2)
        print(f"\r{i + 1}/{n}  {t / 60:.1f} 分钟", end="", flush=True)
    print()
    first.append(len(lines))
    for c in ep["chapters"]:
        c["seg"] = first[c["seg"]]
        c["t"] = lines[c["seg"]]["t"] if c["seg"] < len(lines) else round(t, 2)
    for q in ep["quiz"]:
        q["seg"] = first[q["seg"] + 1] - 1
    ep["transcript"] = lines

    pcm = np.concatenate(pieces)
    peak = float(np.max(np.abs(pcm))) or 1.0
    pcm = (pcm / peak * 0.89).astype(np.float32)
    os.makedirs(args.out, exist_ok=True)
    base = os.path.splitext(os.path.basename(args.script))[0]
    mp3 = os.path.join(args.out, base + ".mp3")
    raw = ["-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "pipe:0"]
    r = subprocess.run(["ffmpeg", "-nostats", *raw, "-af", "ebur128=peak=true", "-f", "null", "-"], input=pcm.tobytes(), capture_output=True, check=True).stderr.decode()
    lufs, top = (float(re.findall(k + r":\s+(-?[\d.]+)", r)[-1]) for k in ("I", "Peak"))
    gain = min(args.lufs - lufs, -1.5 - top)  # 整集只调一个音量，不逐处压，免得忽大忽小
    subprocess.run(["ffmpeg", "-v", "error", "-y", *raw, "-af", f"volume={gain:.2f}dB", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", args.bitrate,
                    "-metadata", f"title={ep['title']}", "-metadata", f"artist={ep['show'] or '信源'}", mp3],
                   input=pcm.tobytes(), check=True)

    meta = {"v": 1, "id": args.id or ("xy-" + base), "show": ep["show"] or "信源", **({"n": ep["n"]} if "n" in ep else {}), "title": ep["title"] or base,
            "summary": ep["summary"], **({"say": ep["say"]} if "say" in ep else {}), "date": ep["date"], "duration": round(t, 2), "names": ep["names"],
            "chapters": ep["chapters"], "transcript": ep["transcript"], "quiz": ep["quiz"], "sources": ep["sources"],
            "voices": {"engine": args.engine, "A": str(getattr(eng, "v", {}).get("A", args.voice_a or "")), "B": str(getattr(eng, "v", {}).get("B", args.voice_b or ""))},
            "audio": os.path.basename(mp3)}
    with open(os.path.join(args.out, base + ".json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    if args.publish:
        publish(meta, mp3)
    print(f"完成：{mp3}（{t / 60:.1f} 分钟，{len(ep['quiz'])} 道题）")


if __name__ == "__main__":
    main()
