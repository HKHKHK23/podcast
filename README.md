# 信源 · 自己的播客

手机上用的播客网页（PWA，和「时间记录」一样，加到主屏幕当 App 用）。把素材做成双人对话播客，带章节、文字稿、来源编号，导入手机就能听。

在线地址（开启 GitHub Pages 后）：https://hkhkhk23.github.io/podcast/

## 四层

1. **选音色**：自带节目用 Edge 神经音色（免费、不要 key）；网页里自己做的用手机自带语音（免费、离线）；备用是离线 Kokoro，或用 VoxCPM 克隆你自己的声音。不依赖任何付费语音 API。
2. **提示词出稿**：「制作」页点「复制提示词」，贴到任意 AI（例如 Claude），得到固定格式的对话稿：每个事实标 [n]，文末列来源（标题 | 日期 | 链接）。提示词原文在 `tools/prompts/podcast-script.md`。
3. **朗读**：网页里直接生成，或在电脑上跑 `tools/make_episode.py`。
4. **导入播放**：「收听」页点「导入」，选 `.podcast.json`（一个文件含音频和文字稿），或 `.mp3` + `.json` 一对，或只有文字稿的 `.md`（用手机语音朗读）。

## 播放功能（照主流播客 App）

锁屏控制、倍速（每个节目单独记）、睡眠定时、章节跳转、文字稿跟读和点句跳转、来源编号点开看出处、书签、待播队列、自动续播、断点续听、已播标记、导出分享。所有数据只存在手机浏览器里（IndexedDB），不上传。

## 文字稿格式

```
# 标题
> 一句话摘要
@show: 节目名
@date: 2026-12-07
@A: 若禾
@B: 知远

## 章节名
A: 说话内容，事实后面标来源[1]。
B: ……[2]

## 来源
- [1] 标题 | 日期 | 链接 | 类型
```

完整例子见 `examples/sample.md`。

## 在电脑上生成音频

```
pip install edge-tts numpy
python tools/make_episode.py examples/sample.md --out out
```

需要 ffmpeg。加 `--publish` 会直接写进 `episodes/` 并更新 `index.json`，推送到 main 后手机打开就有新节目。

输出 `out/sample.mp3`、`out/sample.json`、`out/sample.podcast.json`。其他引擎见脚本开头说明。

## 测试

```
node tests/browser-test.js
```

## 说明

- 自带节目在 episodes/，文字稿原文在 scripts/。打开网页就列出全部，能直接在线听，同时存到手机供离线听；换了新配音会自动更新。
- 节目内容只做信息整理，不构成投资或医疗建议。
