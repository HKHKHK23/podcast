#!/usr/bin/env python3
"""把「信源」格式的文字稿（.md）做成一集播客：MP3 + 带时间点的文稿 + 可一键导入的 .podcast.json。

用法（在电脑上）：
  pip install edge-tts            # 默认引擎，免费，要联网
  python tools/make_episode.py episodes/ep1.md            # 输出在 out/ 里

  # 换引擎：
  python tools/make_episode.py ep1.md --engine gemini --voice-a Kore --voice-b Puck   # 需环境变量 GEMINI_API_KEY
  python tools/make_episode.py ep1.md --engine kokoro --model-dir 模型目录               # 离线，pip install sherpa-onnx soundfile
  python tools/make_episode.py ep1.md --engine voxcpm \
      --ref-a 我的声音.wav --ref-a-text "这段录音里说的原话"                               # 用你自己的声音（VoxCPM 克隆）

需要 ffmpeg 在 PATH 里。生成的 *.podcast.json 发到手机（例如存进 Google 网盘），
在「信源」里点「导入」选它，就能播放；同名的 .mp3 也能单独用别的播放器听。
"""
import argparse, asyncio, base64, json, os, re, subprocess, sys, tempfile, time, urllib.request

import numpy as np

SR = 24000
CITE = re.compile(r"\[(\d+(?:\s*[,，、]\s*\d+)*)\]")


def speakable(t):
    return re.sub(r"\s+", " ", CITE.sub("", t)).strip()


def parse_script(txt):
    ep = {"title": "", "summary": "", "show": "", "date": "", "names": {}, "chapters": [], "transcript": [], "sources": []}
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
        m = re.match(r"^([A-Z])\s*[:：]\s*(.+)", l)
        if m:
            ep["transcript"].append({"sp": m.group(1), "text": m.group(2).strip()}); continue
        if ep["transcript"] and not l.startswith(("-", "*")):
            ep["transcript"][-1]["text"] += l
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
        import edge_tts  # noqa
        self.v = {"A": a or "zh-CN-XiaoxiaoNeural", "B": b or "zh-CN-YunxiNeural"}
        self.rate = rate

    def say(self, text, sp):
        import edge_tts
        async def go():
            c = edge_tts.Communicate(text, self.v.get(sp, self.v["A"]), rate=self.rate)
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


class Gemini:
    """Google Gemini TTS。Key 放环境变量 GEMINI_API_KEY。音色：Kore、Puck、Charon、Aoede、Sulafat 等 30 种。"""
    def __init__(self, a, b, model):
        self.key = os.environ.get("GEMINI_API_KEY")
        if not self.key:
            sys.exit("需要环境变量 GEMINI_API_KEY")
        self.v = {"A": a or "Kore", "B": b or "Puck"}
        self.model = model

    def say(self, text, sp):
        body = {"contents": [{"role": "user", "parts": [{"text": "用自然的中文播客语气朗读：\n" + text}]}],
                "generationConfig": {"responseModalities": ["AUDIO"],
                                     "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": self.v.get(sp, self.v["A"])}}}}}
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        for i in range(5):
            req = urllib.request.Request(url, json.dumps(body).encode(), {"content-type": "application/json", "x-goog-api-key": self.key})
            try:
                j = json.load(urllib.request.urlopen(req, timeout=120))
                break
            except urllib.error.HTTPError as e:
                if e.code in (429, 500, 503) and i < 4:
                    time.sleep(15 * (i + 1)); continue
                raise SystemExit(f"Gemini {e.code}: {e.read()[:300]!r}")
        part = next(p for p in j["candidates"][0]["content"]["parts"] if "inlineData" in p)
        raw = base64.b64decode(part["inlineData"]["data"])
        mime = part["inlineData"].get("mimeType", "")
        if raw[:4] == b"RIFF":
            return ffmpeg_decode(raw)
        rate = int((re.search(r"rate=(\d+)", mime) or [None, 24000])[1])
        return resample(np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768, rate)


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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("script")
    ap.add_argument("--out", default="out")
    ap.add_argument("--engine", default="edge", choices=["edge", "gemini", "kokoro", "voxcpm"])
    ap.add_argument("--voice-a"); ap.add_argument("--voice-b")
    ap.add_argument("--rate", default="+5%", help="edge 语速，如 +10%%")
    ap.add_argument("--speed", type=float, default=0.88, help="kokoro 语速，1 为原速")
    ap.add_argument("--model", default="gemini-3.8-flash-tts", help="gemini 模型名")
    ap.add_argument("--model-dir", default="models/kokoro-multi-lang-v1_1")
    ap.add_argument("--voxcpm-model", default="openbmb/VoxCPM2")
    ap.add_argument("--ref-a"); ap.add_argument("--ref-a-text"); ap.add_argument("--ref-b"); ap.add_argument("--ref-b-text")
    ap.add_argument("--bitrate", default="64k")
    ap.add_argument("--id", help="节目 id（默认用文件名）")
    args = ap.parse_args()

    ep = parse_script(open(args.script, encoding="utf-8").read())
    if not ep["transcript"]:
        sys.exit("没有找到以 A: / B: 开头的对话")
    eng = {"edge": lambda: Edge(args.voice_a, args.voice_b, args.rate), "gemini": lambda: Gemini(args.voice_a, args.voice_b, args.model),
           "kokoro": lambda: Kokoro(args.voice_a, args.voice_b, args.model_dir, args.speed), "voxcpm": lambda: VoxCPM(args)}[args.engine]()

    chap_starts = {c["seg"] for c in ep["chapters"]}
    pieces, t, prev = [], 0.0, None
    n = len(ep["transcript"])
    for i, s in enumerate(ep["transcript"]):
        gap = 0.0 if i == 0 else (0.9 if i in chap_starts else (0.32 if s["sp"] != prev else 0.18))
        if gap:
            pieces.append(np.zeros(int(gap * SR), np.float32)); t += gap
        s["t"] = round(t, 2)
        audio = [eng.say(part, s["sp"]) for part in split_long(speakable(s["text"])) if part.strip()]
        a = np.concatenate(audio) if audio else np.zeros(int(0.3 * SR), np.float32)
        # 去掉首尾静音，避免停顿忽长忽短
        nz = np.where(np.abs(a) > 0.01)[0]
        if len(nz):
            a = a[max(0, nz[0] - int(0.03 * SR)): nz[-1] + int(0.08 * SR)]
        pieces.append(a); t += len(a) / SR
        s["d"] = round(len(a) / SR, 2)
        prev = s["sp"]
        print(f"\r{i + 1}/{n}  {t / 60:.1f} 分钟", end="", flush=True)
    print()
    for c in ep["chapters"]:
        c["t"] = ep["transcript"][c["seg"]]["t"] if c["seg"] < n else round(t, 2)

    pcm = np.concatenate(pieces)
    peak = float(np.max(np.abs(pcm))) or 1.0
    pcm = (pcm / peak * 0.89).astype(np.float32)
    os.makedirs(args.out, exist_ok=True)
    base = os.path.splitext(os.path.basename(args.script))[0]
    mp3 = os.path.join(args.out, base + ".mp3")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "pipe:0",
                    "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", args.bitrate,
                    "-metadata", f"title={ep['title']}", "-metadata", f"artist={ep['show'] or '信源'}", mp3],
                   input=pcm.tobytes(), check=True)

    meta = {"v": 1, "id": args.id or ("xy-" + base), "show": ep["show"] or "信源", "title": ep["title"] or base,
            "summary": ep["summary"], "date": ep["date"], "duration": round(t, 2), "names": ep["names"],
            "chapters": ep["chapters"], "transcript": ep["transcript"], "sources": ep["sources"],
            "voices": {"engine": args.engine, "A": str(getattr(eng, "v", {}).get("A", args.voice_a or "")), "B": str(getattr(eng, "v", {}).get("B", args.voice_b or ""))},
            "audio": os.path.basename(mp3)}
    with open(os.path.join(args.out, base + ".json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    bundle = dict(meta, audioMime="audio/mpeg", audioData=base64.b64encode(open(mp3, "rb").read()).decode())
    with open(os.path.join(args.out, base + ".podcast.json"), "w", encoding="utf-8") as f:
        json.dump(bundle, f, ensure_ascii=False)
    print(f"完成：{mp3}（{t / 60:.1f} 分钟）\n导入手机用：{os.path.join(args.out, base + '.podcast.json')}")


if __name__ == "__main__":
    main()
