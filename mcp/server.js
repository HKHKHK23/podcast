#!/usr/bin/env node
/* 让 AI 把文章、视频、播客一条条放进这个 App 的 MCP 接口。只用 Node 18 以上自带的东西，不用装依赖，不要任何钥匙。
   在自己电脑上跑，只读写它所在的这份仓库；publish 之前什么都不会离开这台电脑。
   接法：把「node 本文件的完整路径」加进你的 AI 的 MCP 设置，见 README「让你的 AI 来改」。 */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os'), { execFileSync } = require('child_process'), { createHash } = require('crypto');
let ROOT = path.resolve(__dirname, '..'); // 合并时临时指到另一个文件夹，见 joinRemote
const at = (...p) => path.join(ROOT, ...p);
const DATA = at('.data'), FB = path.join(DATA, 'feedback.jsonl');
const UPSTREAM = /[/:]HKHKHK23\/podcast(\.git)?\/?$/i;

/* ---------- 读写 ---------- */
class Oops extends Error {}
const no = m => { throw new Oops(m); };
const read = f => JSON.parse(fs.readFileSync(at(f), 'utf8'));
function put(f, text) { // 先写临时文件再换，写到一半断了也不会坏
  const p = at(f); fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p + '.tmp', text); fs.renameSync(p + '.tmp', p);
}
const write = (f, o) => put(f, JSON.stringify(o, null, 1));
const CONFIG = 'app/config.js', FEED = 'app/feed.json', PICKS = 'app/picks2.json', OWN = 'episodes/index.json', EXT = 'episodes/shows.json', ONE = 'app/one.json';
function config() {
  const s = fs.readFileSync(at(CONFIG), 'utf8'), i = s.indexOf('window.CONF =');
  try { return { head: s.slice(0, i), conf: JSON.parse(s.slice(i + 13).trim().replace(/;$/, '')) }; } catch (e) { no('app/config.js 等号后面不是合法的 JSON：' + e.message); }
}
const saveConfig = (c, head) => put(CONFIG, `${head}window.CONF = ${JSON.stringify(c, null, 1)};\n`);
const today = tz => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const later = (d, tz) => { const t = today(tz); return d > t ? d : t; }; // 清单的日期只往后走：比手机上存的早，App 会当成旧的不要
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (...a) => { try { return git(...a); } catch (e) { return ''; } };
const isUpstream = () => UPSTREAM.test(tryGit('remote', 'get-url', 'origin'));
const drawings = () => { const f = fs.readdirSync(at('app')).filter(n => /^art-\d+\.js$/.test(n)).sort((a, b) => a.match(/\d+/) - b.match(/\d+/)).pop(); return [...fs.readFileSync(at('app', f), 'utf8').matchAll(/^ {4}'([^']+)': '/gm)].map(m => m[1]); };
const LOOKS = { 'AI 前沿': '发光的星和线', 看懂世界: '地球仪', 动画和短片: '弹跳的小球', 科技访谈: '话筒', 生物: '叶子', 设计和好玩: '纸飞机', 审美: '花', 'AI 基础': '翻开的书', 推荐书: '一排立着的书', 哲学基础: '大问号', 锅: '冒热气的锅', 音符: '音符', 山: '山和太阳' };
const artOf = a => Object.keys(LOOKS).find(k => LOOKS[k] === a) || a; // 写画的样子（如「叶子」）也认

/* ---------- 视频网址：和 App 里认网址的规则一致 ---------- */
function videoId(u) {
  let x; try { x = new URL(u); } catch (e) { return ''; }
  const h = x.hostname.replace(/^(www|m|music)\./, ''), p = x.pathname, q = x.searchParams; let v;
  if (/^(youtu\.be|youtube\.com|youtube-nocookie\.com)$/.test(h)) { v = h === 'youtu.be' ? p.slice(1, 12) : q.get('v') || (p.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/) || [])[1]; return /^[\w-]{11}$/.test(v || '') ? `yt:${v}:1` : ''; }
  if (/^https:.+\.(mp4|m4v|m3u8)(\?.*)?$/i.test(u)) return `file:${u}:1`;
  if (/^(embed\.)?ted\.com$/.test(h)) { v = (p.match(/\/talks\/(?:lang\/[\w-]+\/)?([a-z0-9_]+)/) || [])[1]; return v ? `ted:${v}:1` : ''; }
  if (/^(player\.)?vimeo\.com$/.test(h)) { v = (p.match(/^\/(?:video\/|channels\/[\w-]+\/)?(\d{5,12})\/?$/) || [])[1]; return v ? `vimeo:${v}:1` : ''; }
  if (/^(player\.)?bilibili\.com$/.test(h)) { v = (p.match(/\/video\/(BV[0-9A-Za-z]{10}|av\d+)/) || [])[1] || q.get('bvid'); return v ? `bili:${v}:${+q.get('p') || 1}` : ''; }
  return '';
}
const plays = id => /^(yt|ted|file):/.test(id);

/* ---------- 三个地方的内容 ---------- */
const PLACES = { feed: '清单', video: '视频主题', podcast: '播客主题' };
function all() {
  const feed = read(FEED), picks = read(PICKS), own = read(OWN), ext = read(EXT);
  return { feed, picks, own, ext, eps: [...own.episodes, ...ext.episodes] };
}
const slug = (s, t) => (String(s).toLowerCase().replace(/https?:\/\/(www\.)?/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item') + '-' + createHash('sha1').update(String(t)).digest('hex').slice(0, 6);
/* App 记反馈时用的键 */
const keyOf = (place, x) => place === 'podcast' ? 'ep:' + x.id : place === 'video' ? 'vid:' + videoId(x.url) : x.ep ? 'ep:' + x.ep : x.media && x.url && plays(videoId(x.url)) ? 'vid:' + videoId(x.url) : 'a:' + x.id;
/* 是不是同一条：同一集、同一个视频（网址写法不同也算）、同一个网址；片段一半以上是新的不算 */
const sameThing = (x, y) => {
  const k = z => z.ep ? 'ep:' + z.ep : z.url ? videoId(z.url) || z.url.replace(/#.*$/, '').replace(/[?&]utm_[^&]*/g, '').replace(/\/$/, '') : '', a = x.segs || [], b = [...(y.segs || [])].sort((p, q) => p[0] - q[0]);
  if (!k(x) || k(x) !== k(y)) return false;
  if (!a.length || !b.length) return true;
  let hit = 0; for (const [s, e] of a) { let at = s; for (const [c, d] of b) { const f = Math.max(at, c), t = Math.min(e, d); if (t > f) { hit += t - f; at = t; } } }
  return hit * 2 >= a.reduce((n, [s, e]) => n + e - s, 0);
};
const pathsOf = e => [e.json, ...(e.ext ? [] : [e.audio])].filter(f => /^episodes\/[\w./-]+$/.test(f || '') && !f.includes('..'));

/* ---------- 查错 ---------- */
function problems() {
  const out = [], { conf } = config(), a = all(), T = new Set(), pics = drawings();
  if (!String(conf.name || '').trim()) out.push('config.js 没写 App 的名字');
  try { new Intl.DateTimeFormat('en', { timeZone: conf.tz }); } catch (e) { out.push(`时区写错了：${conf.tz}`); }
  for (const t of conf.topics || []) {
    if (!t.name || T.has(t.name)) out.push(`主题没名字或重名：${t.name || '（空）'}`); T.add(t.name);
    if (t.art && !pics.includes(t.art)) out.push(`主题「${t.name}」用的线条画不存在：${t.art}`);
  }
  const eps = new Set(a.eps.map(e => e.id)), topic = (w, t, n) => { if (!T.has(t)) out.push(`${w}「${n}」的主题「${t || '空'}」不在主题列表里`); };
  const twice = (w, l) => { const s = new Set(); for (const k of l) { if (s.has(k)) out.push(`${w}有两条一样的：${k}`); s.add(k); } };
  if (!/^\d{4}-\d\d-\d\d$/.test(a.feed.date || '')) out.push('feed.json 的 date 不对');
  for (const x of a.feed.items) {
    topic('清单', x.topic, x.title);
    if (!x.id || !x.title || !(x.one || (x.text || []).length)) out.push(`清单「${x.title || x.id}」缺标题或一句话`);
    if (x.ep && !eps.has(x.ep)) out.push(`清单「${x.title}」指向的播客不存在：${x.ep}`);
    if (!x.ep && !/^https:\/\//.test(x.url || '') && !(x.zh || []).length) out.push(`清单「${x.title}」没有 https 网址，也没有要点，点不开`);
  }
  twice('清单', a.feed.items.map(x => x.id));
  for (const x of a.picks.items) { topic('视频', x.topic, x.title); if (!videoId(x.url)) out.push(`视频「${x.title}」的网址认不出来：${x.url}`); if (x.cc && !fs.existsSync(at('app', x.cc))) out.push(`视频「${x.title}」的字幕文件不在：${x.cc}`); }
  twice('视频', a.picks.items.map(x => videoId(x.url)));
  for (const e of a.eps) {
    topic('播客', e.show, e.title);
    if (!(e.duration > 0)) out.push(`播客「${e.title}」没写时长`);
    if (e.ext && !/^https:\/\//.test(e.audio)) out.push(`播客「${e.title}」的音频要是 https 网址`);
    for (const f of pathsOf(e)) if (!fs.existsSync(at(f))) out.push(`播客「${e.title}」的文件不在：${f}`);
  }
  twice('播客', a.eps.map(e => e.id));
  return out;
}

/* ---------- 改 ---------- */
const str = (v, n, w) => { v = String(v).trim(); if (v.length > n) no(`${w}最多 ${n} 个字，现在 ${v.length} 个，请改短`); return v; };
const link = (v, w) => /^https:\/\/[^\s"'<>]{4,900}$/.test(v) ? v : no(`${w}要是 https:// 开头的网址：${v}`);
/* same：只在同一页的几条里数第几 */
function setPos(l, x, position, same = () => true) {
  const i = l.indexOf(x); if (i >= 0 && position === undefined) return;
  if (i >= 0) l.splice(i, 1);
  const peers = l.filter(same), next = position === undefined ? l[0] : peers[Math.max(1, position) - 1];
  l.splice(next ? l.indexOf(next) : peers.length ? l.indexOf(peers.at(-1)) + 1 : l.length, 0, x);
}
/* 清单里的一条在 App 的哪一页。和 app/queue-*.js 的 cleanItem 一样分 */
const pageOf = x => x.media || (x.zone === '图文' ? '文章' : x.zone);
function segsOk(s, dur) {
  if (s.length > 4) no('片段最多 4 段');
  s.forEach(([a, b], i) => { if (!(a >= 0 && b > a) || (i && a < s[i - 1][1]) || (dur && b > dur + 1)) no('片段要从小到大、不重叠、不超出总长，写成 [开始秒, 结束秒, 讲什么]'); });
  return s;
}
/* 三处共用的说明 */
function words(x, a) {
  if (a.title !== undefined) x.title = str(a.title, 200, '标题') || no('标题不能空');
  if (a.by !== undefined) x.by = str(a.by, 80, '作者');
  if (a.one !== undefined) x.one = str(a.one, 80, '一句话');
  if (a.more !== undefined) { if (a.more.length !== 3) no('more 要正好三句：讲了什么、能用在哪、可信吗'); x.more = a.more.map(t => str(t, 300, 'more 每句')); }
  if (a.odd !== undefined) x.odd = str(a.odd, 120, 'odd');
  if (a.lang !== undefined) x.lang = str(a.lang, 40, '语言');
  if (a.dur !== undefined && !(a.dur > 0)) no('dur 是秒数，要大于 0');
  if (a.segs !== undefined) x.segs = segsOk(a.segs, a.dur || x.dur || x.duration);
  for (const k of ['by', 'odd', 'lang', 'segs']) if (x[k] === '' || (Array.isArray(x[k]) && !x[k].length)) delete x[k];
}
const need = (x, l) => { const m = l.filter(([k]) => !x[k] || (Array.isArray(x[k]) && !x[k].length)).map(([k, t]) => `${k}（${t}）`); if (m.length) no('还缺：' + m.join('、')); };
const FULL = [['title', '标题'], ['one', '一句话，80 字以内'], ['more', '三句：讲了什么、能用在哪、可信吗']];

/* 文稿：# 标题 / > 简介 / ## 章节 / A: 说的话 / ## 来源 / - [1] 标题 | 日期 | 网址 | 类型 */
function parse(txt) {
  const d = { title: '', summary: '', chapters: [], transcript: [], sources: [] }; let src = false, m;
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim(); if (!l || l.startsWith('```') || l[0] === '@') continue;
    if ((m = l.match(/^#\s+(.+)/))) d.title = m[1];
    else if ((m = l.match(/^##\s*(.+)/))) { src = /^(来源|参考|出处|sources?|references?)/i.test(m[1]); if (!src) d.chapters.push({ title: m[1], seg: d.transcript.length }); }
    else if ((m = l.match(/^>\s*(.*)/))) d.summary += m[1];
    else if (src) { if ((m = l.match(/^[-*•]?\s*\[(\d+)\]\s*(.*)/))) {
      const s = { n: +m[1], title: '', date: '', url: '', note: '' }, rest = [];
      for (const p of m[2].split(/\s*[|｜]\s*/).filter(Boolean)) { if (!s.url && /^https?:\/\//.test(p)) s.url = p; else if (!s.date && /^\d{4}/.test(p) && p.length <= 16) s.date = p; else if (!s.title) s.title = p; else rest.push(p); }
      s.note = rest.join(' · '); d.sources.push(s); } }
    else if ((m = l.match(/^([A-Z])\s*[:：]\s*(.+)/))) d.transcript.push({ sp: m[1], text: m[2] });
  }
  return d;
}
const probe = f => { try { return +(+execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' })).toFixed(2); } catch (e) { return 0; } };

function saveEpisode(a, conf) {
  const own = read(OWN), ext = read(EXT), old = [...own.episodes, ...ext.episodes].find(e => e.id === a.id), notes = [];
  const mine = old ? !old.ext : a.script !== undefined || a.audio_file !== undefined;
  if (old && !old.ext && a.url !== undefined) no('这一集的声音在仓库里，不能改成外面的网址；要换就先删掉再加');
  /* 自己做的一集，id 按声音和文稿的内容算：文件同名、内容不同的两集不会撞 */
  const e = old || { id: a.id || (mine ? 'ep-' + createHash('sha1').update(a.audio_file && fs.existsSync(path.resolve(a.audio_file)) ? fs.readFileSync(path.resolve(a.audio_file)) : '').update(String(a.script)).digest('hex').slice(0, 10) : slug(a.url || 'ep', a.url || a.title)), ...(mine ? {} : { ext: true }) };
  if (!old && [...own.episodes, ...ext.episodes].some(x => x.id === e.id)) no(`「播客」里已经有这一集，id 是 ${e.id}；要改它就写上 id`);
  if (!/^[a-z0-9-]{3,60}$/.test(e.id)) no('id 只能用小写字母、数字和连字符，3 到 60 个字符');
  if (a.topic !== undefined) e.show = a.topic;
  words(e, a);
  if (a.pub !== undefined) e.date = a.pub;
  if (a.dur !== undefined) e.duration = a.dur;
  let audio = null, doc = null;
  if (mine) {
    if (a.audio_file !== undefined) {
      const f = path.resolve(a.audio_file); if (!fs.existsSync(f)) no('没有这个音频文件：' + f);
      audio = fs.readFileSync(f); const isMp3 = audio.subarray(0, 3).toString('latin1') === 'ID3' || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0);
      if (!isMp3) no('音频要是 mp3'); if (audio.length > 95e6) no('音频超过 95 MB，GitHub 收不下');
      if (a.dur === undefined) e.duration = probe(f) || no('这台电脑没有 ffprobe，量不出时长，请在 dur 里写秒数');
    }
    if (a.script !== undefined) {
      doc = parse(a.script); if (!doc.transcript.length) no('文稿里没有「A: 说的话」这样的行');
      if (a.title === undefined && doc.title) e.title = doc.title;
    } else if (old) doc = read(old.json);
    if (!old && (!audio || !doc)) no('自己做的一集要同时给 script（文稿）和 audio_file（本机 mp3 的路径）');
    if (a.script !== undefined || a.line_times !== undefined || audio) {
      const L = doc.transcript, given = a.line_times;
      if (given && (given.length !== L.length || given.some((t, i) => !(t >= 0 && t < e.duration) || (i && t <= given[i - 1])))) no(`line_times 要有 ${L.length} 个依次变大的秒数，和文稿的句数一样`);
      const n = L.reduce((s, l) => s + l.text.length, 0); let c = 0;
      const ts = given || (a.script === undefined && !audio ? L.map(l => l.t) : L.map(l => { const t = c / n * e.duration; c += l.text.length; return +t.toFixed(2); }));
      if (!given && (a.script !== undefined || audio)) notes.push('没给 line_times，每句的时间是按字数估的，跟着声音亮的字会有几秒偏差');
      L.forEach((l, i) => { l.t = ts[i]; l.d = +((ts[i + 1] ?? e.duration) - ts[i]).toFixed(2); delete l.k; });
      doc.chapters.forEach(h => { h.t = L[Math.min(h.seg, L.length - 1)].t; });
    }
    Object.assign(e, { json: `episodes/${e.id}.json`, audio: `episodes/${e.id}.mp3`, mime: 'audio/mpeg', marks: e.marks || [] });
  } else {
    if (a.url !== undefined) e.audio = link(a.url, '播客音频');
    e.json = `episodes/ext/${e.id}.json`;
    if (a.chapters !== undefined || !old) doc = { summary: e.one || '', transcript: (a.chapters || []).map(([t, text]) => ({ t, text })) };
  }
  e.date = e.date || today(conf.tz);
  need({ ...e, topic: e.show }, [...FULL, ['topic', '主题'], ['audio', '音频'], ['duration', '时长秒数，参数名是 dur']]);
  if (e.segs) segsOk(e.segs, e.duration);
  /* 次序：同一主题里从 1 排起 */
  const l = mine ? own.episodes : ext.episodes; if (!old) l.push(e);
  if (!old || a.position !== undefined || a.topic !== undefined) {
    const g = [...own.episodes, ...ext.episodes].filter(x => x.show === e.show && x !== e).sort((x, y) => (x.n || x.ord || 1e6) - (y.n || y.ord || 1e6));
    g.splice(a.position === undefined ? g.length : Math.min(Math.max(1, a.position), g.length + 1) - 1, 0, e);
    g.forEach((x, i) => { x[x.ext ? 'ord' : 'n'] = i + 1; });
  }
  if (audio) delete e.fix; // 声音换了，旧声音的更正就不用了
  if (audio) { fs.mkdirSync(at('episodes'), { recursive: true }); fs.writeFileSync(at(e.audio), audio); e.size = audio.length; }
  if (doc) {
    const text = JSON.stringify(mine ? { v: 1, id: e.id, ...doc, show: e.show, n: e.n, title: e.title, date: e.date, duration: e.duration, summary: doc.summary || e.one, quiz: doc.quiz || [], builtin: true } : { title: e.title, duration: e.duration, ...doc }, null, 1);
    put(e.json, text); e.rev = createHash('sha256').update(mine ? fs.readFileSync(at(e.audio)) : '').update(text).digest('hex').slice(0, 10);
  }
  write(OWN, own); write(EXT, ext);
  return { saved: e.id, place: 'podcast', title: e.title, topic: e.show, ...(notes.length ? { notes } : {}) };
}

/* ---------- 反馈 ---------- */
function feedback(text) {
  const a = all(), name = new Map(), was = new Map();
  for (const [p, l] of [['podcast', a.eps], ['video', a.picks.items], ['feed', a.feed.items]]) for (const x of l) name.set(keyOf(p, x), { title: x.title, topic: x.topic || x.show });
  const add = (k, w, v, t) => { const o = was.get(k) || {}; if (!(o.t > t)) was.set(k, { ...o, [w]: v, t }); };
  const DID = { open: '打开过', done: '看完了', off: '没看就收走', past: '滑过没点开', want: '留着想看' };
  if (text !== undefined) {
    let j; try { j = JSON.parse(text); } catch (e) { no('这段不是从 App「更多」→「搬到另一台设备」→「复制全部内容」复制的'); }
    const d = j.today || no('这段里没有清单的记录');
    for (const [k, r] of Object.entries(d.fb || {})) for (const w of ['like', 'use']) if (r[w]) add(k, w, r[w], +r.t || 0);
    for (const [id, x] of Object.entries(d.seen || {})) { const k = keyOf('feed', { ...x, id }); if (!name.has(k)) name.set(k, { title: x.title, topic: x.topic }); if (!x.rate) add(k, 'did', x.want ? 'want' : x.fin || x.read ? 'done' : x.lapsed ? 'past' : 'off', +x.at || 0); }
  } else if (fs.existsSync(FB)) for (const line of fs.readFileSync(FB, 'utf8').split('\n')) {
    let j; try { j = JSON.parse(line); } catch (e) { continue; }
    for (const e of Array.isArray(j.e) ? j.e : []) { if (e.a === 'like' || e.a === 'use') add(e.k, e.a, e.v, e.t); else add(e.k, 'did', e.a === 'back' ? '' : e.a, e.t); }
  }
  const items = [...was].map(([key, r]) => ({ title: name.get(key)?.title || key, topic: name.get(key)?.topic || '', ...(r.like ? { like: r.like > 0 ? '喜欢' : '不喜欢' } : {}), ...(r.use ? { useful: r.use > 0 ? '有用' : '没用' } : {}), ...(DID[r.did] ? { did: DID[r.did] } : {}) })).filter(x => x.like || x.useful || x.did);
  const topics = {};
  for (const x of items) { const t = topics[x.topic || '不在清单里了'] ||= { 喜欢: 0, 不喜欢: 0, 有用: 0, 没用: 0 }; if (x.like) t[x.like]++; if (x.useful) t[x.useful]++; }
  return { items, topics, ...(items.length ? {} : { note: '还没有反馈。在 preview 打开的页面里点喜欢、不喜欢，几秒后就能读到；已经发布到手机上用的，请本人在 App 右上角「更多」→「搬到另一台设备」→「复制全部内容」，把那段文字放进 text。' }) };
}

/* ---------- 本机预览 ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp3': 'audio/mpeg', '.vtt': 'text/vtt; charset=utf-8' };
let web = null;
function serve(q, r) {
  const u = new URL(q.url, 'http://x'), end = (c, b, h = {}) => { r.writeHead(c, { 'cache-control': 'no-store', ...h }); r.end(b); };
  if (u.pathname === '/__feedback' && q.method === 'POST') {
    if (q.headers.origin && new URL(q.headers.origin).host !== q.headers.host) return end(403);
    let b = ''; q.on('data', d => { b += d; if (b.length > 2e6) q.destroy(); });
    return q.on('end', () => { try { const j = JSON.parse(new URLSearchParams(b).get('p')); fs.mkdirSync(DATA, { recursive: true }); fs.appendFileSync(FB, JSON.stringify(j) + '\n'); end(204); } catch (e) { end(400); } });
  }
  if (q.method !== 'GET' && q.method !== 'HEAD') return end(405);
  let rel; try { rel = decodeURIComponent(u.pathname); } catch (e) { return end(400); }
  if (rel === '/') return end(302, '', { location: '/app/' });
  if (rel.endsWith('/')) rel += 'index.html';
  const f = path.join(ROOT, rel);
  if (!f.startsWith(ROOT + path.sep) || rel.split(/[\\/]/).some(p => p.startsWith('.')) || !MIME[path.extname(f)]) return end(404);
  fs.readFile(f, (e, b) => {
    if (e) return end(404);
    if (rel === '/app/config.js') b = Buffer.concat([b, Buffer.from("\nwindow.CONF.feedback = { url: '/__feedback', field: 'p' };\n")]);
    const h = { 'content-type': MIME[path.extname(f)], 'accept-ranges': 'bytes' }, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
    if (!m) return end(200, b, h);
    const s = +m[1], z = m[2] ? Math.min(+m[2], b.length - 1) : b.length - 1;
    return s > z ? end(416) : end(206, b.subarray(s, z + 1), { ...h, 'content-range': `bytes ${s}-${z}/${b.length}` });
  });
}
async function preview({ lan = false, port = 8123 }) {
  if (web) { await new Promise(z => { web.close(z); web.closeAllConnections?.(); }); web = null; }
  const open = p => new Promise((ok, bad) => { const s = http.createServer((q, r) => { try { serve(q, r); } catch (e) { if (!r.headersSent) r.writeHead(400); r.end(); } }); s.once('error', bad); s.listen(p, lan ? '0.0.0.0' : '127.0.0.1', () => ok(s)); });
  web = await open(port).catch(e => e.code === 'EADDRINUSE' ? open(0) : Promise.reject(e));
  const n = web.address().port, ip = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal)?.address;
  return { url: `http://localhost:${n}/app/`, ...(lan && ip ? { phone_url: `http://${ip}:${n}/app/` } : {}), note: '改完内容刷新页面就能看到。在这里点的喜欢、不喜欢存在这台电脑的 .data/ 里，用 read_feedback 读。AI 关掉后这个网址就停。' + (lan ? '同一个 Wi-Fi 里的手机可以打开 phone_url。' : '') };
}

/* ---------- 两份副本都放过内容时，按每条内容合并，不按文件的行 ---------- */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/* 三方合并一个值：只有一边改过就用那边的，两边都改过用这边的 */
const pick = (b, o, t) => same(o, b) ? t : o;
const fields = (b = {}, o, t) => { const r = {}; for (const k of new Set([...Object.keys(t), ...Object.keys(o)])) { const v = pick(b[k], o[k], t[k]); if (v !== undefined) r[k] = v; } return r; };
function mergeList(b, o, t, id) {
  const map = l => new Map(l.map(x => [id(x), x])), B = map(b), O = map(o), T = map(t), both = k => B.has(k) && O.has(k) && T.has(k);
  const seq = l => l.map(id).filter(both).join('\n'), [main, side] = seq(o) !== seq(b) ? [o, t] : [t, o]; // 这边排过次序就照这边的
  const keep = k => O.has(k) && T.has(k) || (O.has(k) || T.has(k)) && !B.has(k); // 哪边删了就算删了
  const out = main.map(id).filter(keep);
  side.map(id).forEach((k, i, l) => { if (!keep(k) || out.includes(k)) return; const near = l.slice(0, i).reverse().find(p => out.includes(p)); out.splice(near === undefined ? 0 : out.indexOf(near) + 1, 0, k); });
  return out.map(k => O.has(k) && T.has(k) ? fields(B.get(k), O.get(k), T.get(k)) : O.get(k) || T.get(k));
}
const union = (...l) => [...new Set(l.flat().filter(Boolean))];
const MERGE = {
  [FEED]: (b, o, t) => ({ ...t, date: [o.date, t.date].sort().pop(), items: mergeList(b.items, o.items, t.items, x => x.id) }),
  [PICKS]: (b, o, t) => { const items = mergeList(b.items, o.items, t.items, x => videoId(x.url)), on = new Set(items.map(x => videoId(x.url))); return { ...t, gone: union(t.gone, o.gone), moved: { ...t.moved, ...o.moved }, old: union(t.old, o.old).filter(i => !on.has(i)), items }; },
  [OWN]: (b, o, t) => ({ ...t, episodes: mergeList(b.episodes, o.episodes, t.episodes, x => x.id) }),
  [EXT]: (b, o, t) => ({ ...t, ...(o.heard || t.heard ? { heard: pick(b.heard, o.heard, t.heard) } : {}), episodes: mergeList(b.episodes, o.episodes, t.episodes, x => x.id) }),
  [ONE]: (b, o, t) => { const r = {}; for (const k of union(Object.keys(t.items), Object.keys(o.items))) { const v = pick(b.items[k], o.items[k], t.items[k]); if (v) r[k] = v; } return { ...t, items: r }; },
  [CONFIG]: (b, o, t) => ({ ...fields(b, o, t), topics: mergeList(b.topics, o.topics, t.topics, x => x.name) })
};
const parseConf = s => JSON.parse(s.slice(s.indexOf('window.CONF =') + 13).trim().replace(/;$/, ''));
function joinRemote(branch) {
  git('fetch', 'origin', branch); const theirs = git('rev-parse', 'FETCH_HEAD');
  let base = tryGit('merge-base', 'HEAD', theirs); if (!base) { git('fetch', '--unshallow', 'origin'); base = git('merge-base', 'HEAD', theirs); }
  const main = ROOT, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'my-feed-')), show = (c, f) => { const s = git('show', `${c}:${f}`); return f === CONFIG ? parseConf(s) : JSON.parse(s); };
  const has = (c, f) => !!tryGit('rev-parse', '--verify', '--quiet', `${c}:${f}`), ours = git('rev-parse', 'HEAD');
  const names = has(theirs, CONFIG) ? show(theirs, CONFIG).topics.map(t => t.name).join('、') : '';
  /* 在另一个文件夹里合，合好了才换进来；没合成，本机一个字不动 */
  git('worktree', 'add', '-q', '--detach', tmp, ours); ROOT = tmp;
  try {
    for (const f of [OWN, EXT]) if ([base, ours, theirs].every(c => has(c, f))) { const [b, o, t] = [base, ours, theirs].map(c => show(c, f).episodes); for (const e of o) { const y = t.find(i => i.id === e.id); if (y && !b.some(i => i.id === e.id) && (e.ext && y.ext ? e.audio !== y.audio : !same([e.audio, e.rev], [y.audio, y.rev]))) no(`两边各放了一集不同的播客，id 都叫 ${e.id}（「${e.title}」和「${y.title}」）。请把本机这集删掉，换个 id 再放`); } }
    const out = Object.entries(MERGE).filter(([f]) => [base, ours, theirs].every(c => has(c, f))).map(([f, m]) => [f, m(show(base, f), show(ours, f), show(theirs, f))]);
    try { git('merge', '--no-commit', '--no-ff', theirs); } catch (e) { if (!tryGit('rev-parse', '--verify', '--quiet', 'MERGE_HEAD')) throw e; }
    for (const [f, v] of out) if (f === CONFIG) saveConfig(v, config0(ours)); else write(f, v);
    /* 同一主题里两边排到同一个号的，重新从 1 排 */
    const own = read(OWN), ext = read(EXT), eps = [...own.episodes, ...ext.episodes];
    for (const s of new Set(eps.map(e => e.show))) { const g = eps.filter(e => e.show === s), no1 = g.map(e => e.n || e.ord); if (new Set(no1).size < g.length) g.map((e, i) => [e, no1[i] || 1e6]).sort((x, y) => x[1] - y[1]).forEach(([e], i) => { e[e.ext ? 'ord' : 'n'] = i + 1; }); }
    write(OWN, own); write(EXT, ext);
    const used = new Set(eps.flatMap(pathsOf));
    for (const f of git('-c', 'core.quotepath=off', 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)) {
      if (MERGE[f]) continue;
      if (!/^(episodes\/|index\.html$|app\/index\.html$|manifest\.webmanifest$)/.test(f)) no('两边都改了程序文件 ' + f + '，要由会写代码的人来合并');
      if (f.startsWith('episodes/') && !used.has(f)) git('rm', '-q', '-f', '--', f); else git('checkout', has(ours, f) ? ours : theirs, '--', f);
    }
    for (const f of used) if (!fs.existsSync(at(f))) git('checkout', has(ours, f) ? ours : theirs, '--', f);
    const p = problems(); if (p.length) no('合起来以后有问题：\n' + p.join('\n') + (p.some(m => /不在主题列表里/.test(m)) ? '\nGitHub 那份的主题改过了，现在有：' + names + '。请先用 save_topic 在本机加上其中一个，把内容挪过去再发布' : ''));
    git('add', '-A', '--', ...Object.keys(MERGE), 'episodes'); git('commit', '-q', '-m', '接上另一份副本放的内容'); const done = git('rev-parse', 'HEAD');
    ROOT = main; git('merge', '-q', '--ff-only', done);
  } finally { ROOT = main; tryGit('worktree', 'remove', '--force', tmp); fs.rmSync(tmp, { recursive: true, force: true }); tryGit('worktree', 'prune'); }
}
const config0 = c => { const s = git('show', `${c}:${CONFIG}`); return s.slice(0, s.indexOf('window.CONF =')); };
/* 本机没有改动时，先更新到 GitHub 上最新的；没联网、有改动就照旧用本机的 */
function refresh() {
  if (!tryGit('remote', 'get-url', 'origin') || tryGit('status', '--porcelain')) return false;
  const b = tryGit('rev-parse', '--abbrev-ref', 'HEAD'), was = tryGit('rev-parse', 'HEAD');
  try { execFileSync('git', ['pull', '-q', '--ff-only', 'origin', b], { cwd: ROOT, stdio: 'ignore', timeout: 20000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }); } catch (e) { return false; }
  return tryGit('rev-parse', 'HEAD') !== was;
}

/* ---------- 工具 ---------- */
const S = { type: 'string' }, N = { type: 'number' }, I = { type: 'integer', minimum: 1 }, PLACE = { type: 'string', enum: Object.keys(PLACES), description: 'feed＝排好次序推给本人的清单，App 自己分页：文章进「文章」，视频进「视频」，播客进「播客」；video＝「视频」页里按主题长期留着的，podcast＝「播客」页里按主题长期留着的' };
const tool = (name, title, description, properties, required, hints, run) => ({ name, title, description, inputSchema: { type: 'object', properties, required, additionalProperties: false }, annotations: { title, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false, ...hints }, run });
const TOOLS = [
  tool('get_app', '看现状', '先调用这个。返回 App 的名字、时区、全部主题（次序、颜色、线条画、各有几条）、可选的线条画，和现在查出的问题。本机没有改动时，会先更新到 GitHub 上最新的内容。', {}, [], { idempotentHint: true, openWorldHint: true }, () => {
    const updated = refresh();
    const { conf } = config(), a = all(), n = (l, t, k = 'topic') => l.filter(x => x[k] === t).length;
    return { ...(updated ? { updated: '刚更新到 GitHub 上最新的内容' } : {}), name: conf.name, tz: conf.tz, daily: !!conf.daily, original_repo: isUpstream(), topics: conf.topics.map(t => ({ ...t, feed: n(a.feed.items, t.name), video: n(a.picks.items, t.name), podcast: n(a.eps, t.name, 'show') })),
      totals: { feed: a.feed.items.length, video: a.picks.items.length, podcast: a.eps.length }, drawings: drawings().map(d => ({ art: d, looks: LOOKS[d] || '' })), problems: problems() };
  }),
  tool('save_item', '放一条内容进来', `把一篇文章、一个视频或一集播客放进 App；也用来改已有的。写了已有的 id 就只改给出的字段；没写 id 就新加。新加要有 title、topic、one、more。只写你打开原文、原片核对过的内容，数字照原文，不编造。
· feed：再给 url（网页、YouTube、TED 或 mp4），或给 ep（「播客」页里一集的 id）。要在 App 里直接读中文要点，就写 zh。
· video：再给 url（YouTube、TED、mp4、哔哩哔哩、Vimeo），最好写 dur。
· podcast：别人的节目给 url（节目公开的音频网址）和 dur；自己做的给 script 和 audio_file。`, {
    place: PLACE, id: { ...S, description: '改已有的那条时写' }, title: S, topic: { ...S, description: '要是已有的主题' }, one: { ...S, description: '一句话说清它讲什么，80 字以内' },
    more: { type: 'array', items: S, minItems: 3, maxItems: 3, description: '三句：讲了什么、能用在哪、可信吗' }, url: S, ep: S, by: { ...S, description: '作者或来源' }, lang: { ...S, description: '如 中文、英文' }, media: { type: 'string', enum: ['视频', '播客', ''], description: '只用于 feed；YouTube、TED、mp4 和 ep 会自动认' },
    pub: { ...S, description: '原文发布日期，如 2027-01-05' }, dur: { ...N, description: '总长，秒' }, segs: { type: 'array', maxItems: 4, items: { type: 'array', minItems: 2, maxItems: 3 }, description: '只看这几段：[[开始秒, 结束秒, "讲什么"], …]' }, zh: { type: 'array', maxItems: 12, items: S, description: '要点，每条 400 字以内；用自己的话概括，不要整篇搬原文' },
    odd: { ...S, description: '为什么这是平时碰不到的内容；写了会标「没见过的」' }, position: { ...I, description: '排第几，从 1 数；feed 只在同一页的几条里数，播客在自己的主题里照这个先后排。新加时不写：feed 和 video 放到第 1，原来的往后挪；podcast 放到这个主题的最后' },
    script: { ...S, description: '自己做的播客文稿。每行一句：# 标题 / > 一句话简介 / ## 章节名 / A: 说的话 / ## 来源 / - [1] 标题 | 日期 | https://网址 | 类型' }, audio_file: { ...S, description: '本机 mp3 的完整路径' }, line_times: { type: 'array', items: N, description: '每句开始的秒数，和文稿句数一样多' }, chapters: { type: 'array', items: { type: 'array', minItems: 2, maxItems: 2 }, description: '别人节目的章节：[[秒, "标题"], …]' }
  }, ['place'], { idempotentHint: true }, a => {
    const { conf } = config();
    if (a.topic !== undefined && !conf.topics.some(t => t.name === a.topic)) no(`没有「${a.topic}」这个主题。现有：${conf.topics.map(t => t.name).join('、')}。要新的先用 save_topic。`);
    if (a.pub !== undefined && (!/^\d{4}(-\d\d){0,2}$/.test(a.pub) || isNaN(Date.parse(a.pub)))) no('pub 要写成 2027-01-05 这样');
    const only = (l, w) => { const b = l.filter(k => a[k] !== undefined); if (b.length) no(`${b.join('、')} 只用于${w}`); };
    if (a.place !== 'podcast') only(['script', 'audio_file', 'line_times', 'chapters'], '播客');
    if (a.place !== 'feed') only(['ep', 'zh', 'media'], '清单（place 写 feed）');
    if (a.place === 'podcast') { if (a.pub && a.pub.length < 10) no('播客的 pub 要写到哪一天'); return saveEpisode(a, conf); }
    const d = read(a.place === 'feed' ? FEED : PICKS), l = d.items, old = a.id ? l.find(x => idIn(a.place, x) === a.id) : null;
    if (a.id && !old && (a.place === 'video' || !/^[\w-]{3,80}$/.test(a.id))) no('没有这一条：' + a.id);
    const x = old || {}, was = old && a.place === 'video' ? videoId(old.url) : '';
    words(x, a);
    if (a.topic !== undefined) x.topic = a.topic; if (a.url !== undefined) x.url = link(a.url, '网址'); if (a.pub !== undefined) x.pub = a.pub; if (a.dur !== undefined) x.dur = a.dur;
    if (a.place === 'video') {
      need(x, [...FULL, ['topic', '主题'], ['url', '网址']]);
      const id = videoId(x.url) || no('视频主题只收 YouTube、TED、mp4、哔哩哔哩、Vimeo 的网址：' + x.url);
      if (l.some(y => y !== x && videoId(y.url) === id)) no('已经有这个视频：' + id);
      d.old = (d.old || []).filter(i => i !== id); if (was && was !== id) d.old.push(was);
    } else {
      if (a.ep !== undefined) { if (!all().eps.some(e => e.id === a.ep)) no('播客主题里没有这一集：' + a.ep); x.ep = a.ep; }
      if (a.zh !== undefined) x.zh = a.zh.map(t => str(t, 400, '要点每条')).filter(Boolean);
      need(x, [...FULL, ['topic', '主题']]); if (!x.url && !x.ep && !(x.zh || []).length) no('还缺 url、ep 或 zh，不然点不开');
      if (a.media !== undefined) x.media = a.media; else if (!old || a.url !== undefined || a.ep !== undefined) x.media = x.ep ? '播客' : x.url && plays(videoId(x.url)) ? '视频' : ''; if (!x.media) delete x.media;
      if (!old) Object.assign(x, { id: a.id || slug(x.url || x.ep || 'note', x.url || x.ep || x.title), zone: '图文', add: today(conf.tz) });
      if (!old && l.some(y => y.id === x.id || sameThing(x, y))) no('清单里已经有这一条：' + (l.find(y => y.id === x.id || sameThing(x, y)).title || x.title) + '。要改它就写上 id；同一个视频或同一集推没看过的另一段，在 segs 里写清楚');
      d.date = later(d.date, conf.tz);
    }
    const same = y => a.place !== 'feed' || pageOf(y) === pageOf(x);
    setPos(l, x, a.position, same); write(a.place === 'feed' ? FEED : PICKS, d);
    return { saved: idIn(a.place, x), place: a.place, ...(a.place === 'feed' ? { page: pageOf(x) } : {}), title: x.title, topic: x.topic, position: l.filter(same).indexOf(x) + 1 };
  }),
  tool('list_items', '列内容', '按页面上的次序列出内容。写了 id 就给那一条的全部字段。', { place: PLACE, topic: S, id: S }, ['place'], { readOnlyHint: true }, a => {
    const n = {}, l = listOf(a.place); if (a.id) return l.find(x => idIn(a.place, x) === a.id) || no('没有这一条：' + a.id);
    return { place: PLACES[a.place], items: l.filter(x => !a.topic || (x.topic || x.show) === a.topic).map(x => { const p = a.place === 'feed' ? pageOf(x) : ''; return { position: n[p] = (n[p] || 0) + 1, ...(p ? { page: p } : {}), id: idIn(a.place, x), topic: x.topic || x.show, title: x.title, one: x.one || '', url: x.ext || !x.show ? x.url || x.audio || '' : '' }; }) };
  }),
  tool('remove_item', '删一条内容', '删掉一条。自己做的播客会连声音文件一起删。看过的人那边，记录还在「看过」里。', { place: PLACE, id: S }, ['place', 'id'], { destructiveHint: true }, a => {
    const d = all(), hit = l => { const i = l.findIndex(x => idIn(a.place, x) === a.id); return i < 0 ? null : l.splice(i, 1)[0]; };
    if (a.place === 'feed') { const x = hit(d.feed.items) || no('没有这一条：' + a.id); write(FEED, d.feed); return { removed: x.title }; }
    if (a.place === 'video') { const x = hit(d.picks.items) || no('没有这一条：' + a.id); d.picks.old = [...(d.picks.old || []), a.id]; write(PICKS, d.picks); return { removed: x.title }; }
    const x = hit(d.own.episodes) || hit(d.ext.episodes) || no('没有这一集：' + a.id), n = d.feed.items.length;
    d.feed.items = d.feed.items.filter(i => i.ep !== a.id); write(OWN, d.own); write(EXT, d.ext); write(FEED, d.feed);
    for (const f of pathsOf(x)) fs.rmSync(at(f), { force: true });
    return { removed: x.title, also_from_feed: n - d.feed.items.length };
  }),
  tool('preview', '在本机打开看', '在这台电脑上开一个网址，看改完的样子。lan 写 true 时，同一个 Wi-Fi 里的手机也能打开，只在家里这类信得过的网络用。', { lan: { type: 'boolean' }, port: { type: 'integer', minimum: 1024, maximum: 65535 } }, [], { idempotentHint: true }, preview),
  tool('publish', '发布到自己的网址', '把改动提交并推到这份仓库的 GitHub，网页约 1 到 3 分钟后更新，任何人都能打开。先给本人看过 preview、得到明确同意，再把 confirm 写成 true。', { confirm: { type: 'boolean' }, message: { ...S, description: '这次改了什么，一句话' } }, ['confirm', 'message'], { destructiveHint: true, openWorldHint: true }, a => {
    const p = problems(); if (p.length) no('还有问题，没有发布：\n' + p.join('\n'));
    const url = tryGit('remote', 'get-url', 'origin'), to = tryGit('remote', 'get-url', '--push', '--all', 'origin').split('\n').join(' 和 '), m = /github\.com[/:]([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(url);
    if (!url) no('这份仓库没有连到 GitHub（没有 origin）。');
    const FILES = ['index.html', 'manifest.webmanifest', 'app', 'episodes', 'scripts'].filter(f => tryGit('ls-files', '--cached', '--others', '--exclude-standard', '--', f)), change = git('status', '--porcelain', '--', ...FILES).split('\n').filter(Boolean);
    if (a.confirm !== true) no(`将把 ${change.length} 个文件的改动推到 ${to}，公开可见。本人同意后把 confirm 写成 true 再来。`);
    const say = e => String(e.stderr || e.message).trim().slice(0, 600), branch = git('rev-parse', '--abbrev-ref', 'HEAD'), denied = /denied|403|not found|could not read|authentication/i;
    try { git('push', '--dry-run', 'origin', 'HEAD:refs/heads/' + branch); } catch (e) { if (denied.test(say(e))) no('没有权限推到 ' + url + '，什么都没提交。' + (UPSTREAM.test(url) ? '这是原作者的仓库：请先在 GitHub 上点 Fork，把自己名下的那一份克隆下来，再把 AI 接到那一份。' : '请本人先在这台电脑上登录 GitHub。') + '\n' + say(e)); }
    if (change.length) { git('add', '-A', '--', ...FILES); git('commit', '-q', '-m', a.message.slice(0, 200), '--', ...FILES); }
    let joined = false;
    for (let n = 0; ; n++) { // 别处先推过：把两边放的内容合起来再推
      try { git('push', 'origin', 'HEAD:refs/heads/' + branch); break; } catch (e) {
        if (n > 2 || !/rejected|fetch first|non-fast-forward/.test(say(e))) no('已经提交在本机，但没推上去：' + say(e));
        try { joinRemote(branch); joined = true; } catch (f) { no('已经提交在本机，但没推上去，和 GitHub 上的新改动合不起来：' + say(f)); }
      }
    }
    return { published: true, ...(joined ? { note: '另一份副本先发布过，两边放的内容已经合在一起' } : {}), files: change.length, commit: git('rev-parse', '--short', 'HEAD'), ...(m ? { page: `https://${m[1].toLowerCase()}.github.io/${m[2].toLowerCase() === m[1].toLowerCase() + '.github.io' ? '' : m[2] + '/'}`, first_time: `第一次发布前，本人要在 https://github.com/${m[1]}/${m[2]}/settings/pages 的 Branch 里选 ${branch} 和 /(root)，点 Save。` } : {}) };
  }),
  tool('read_feedback', '读喜欢不喜欢', '读本人点的喜欢、不喜欢、有用、没用，和每条看没看完，用来决定下次多放什么、少放什么。不写 text：读在 preview 页面里点的。写 text：读本人从手机上 App「更多」→「搬到另一台设备」→「复制全部内容」复制来的那段。', { text: S }, [], { readOnlyHint: true }, a => feedback(a.text)),
  tool('check', '查错', '查主题、网址、缺的文件和重复的内容。links 写 true 时，再逐个打开网址看还在不在。', { links: { type: 'boolean' } }, [], { readOnlyHint: true, openWorldHint: true }, async a => {
    const p = problems(), dead = []; let total = 0;
    if (a.links) {
      const d = all(), q = [...d.feed.items.map(x => [x.title, x.url]), ...d.picks.items.map(x => [x.title, x.url]), ...d.ext.episodes.map(x => [x.title, x.audio])].filter(x => x[1]); total = q.length;
      await Promise.all(Array.from({ length: 6 }, async () => { for (let x; (x = q.shift());) { try { const r = await fetch(x[1], { headers: { range: 'bytes=0-1' }, signal: AbortSignal.timeout(15000) }); r.body?.cancel(); if (r.status >= 400) dead.push(`${x[0]}：HTTP ${r.status}，${x[1]}`); } catch (e) { dead.push(`${x[0]}：没连上（${e.name === 'TimeoutError' ? '等了 15 秒没回' : e.cause?.code || e.cause?.message || e.message}），${x[1]}`); } } }));
    }
    return { ok: !p.length && !dead.length, problems: p, ...(a.links ? { links_checked: total, links_bad: dead, note: dead.length ? '404、410 多半是真的没了；403、429 多半是网站挡程序访问；「没连上」可能是这台电脑的网络不放行。后两种请本人点开确认。' : '' } : {}) };
  }),
  tool('save_topic', '加或改一个主题', '没有这个名字就新建，有就改。改名时，这个主题下的内容一起跟着改。', { name: S, new_name: S, art: { ...S, description: 'get_app 的 drawings 里某一项的 art，按 looks（画的样子）挑；写空字符串就是一圈螺旋线' }, position: { ...I, description: '排第几，从 1 数' } }, ['name'], { idempotentHint: true }, a => {
    const { head, conf } = config(), r = topicInto(conf.topics, a);
    saveConfig({ ...conf, topics: r.topics }, head);
    if (r.from !== r.topic.name) {
      const d = all(); for (const x of [...d.feed.items, ...d.picks.items]) if (x.topic === r.from) x.topic = r.topic.name;
      for (const x of d.eps) if (x.show === r.from) x.show = r.topic.name;
      if (d.ext.heard) d.ext.heard = d.ext.heard.map(h => h === r.from ? r.topic.name : h);
      write(FEED, d.feed); write(PICKS, d.picks); write(OWN, d.own); write(EXT, d.ext);
    }
    return { topic: r.topic, order: r.topics.map(t => t.name) };
  }),
  tool('remove_topic', '去掉一个主题', '下面还有内容时要给 move_to，把内容挪到另一个主题；不想要的内容先用 remove_item 删。', { name: S, move_to: S }, ['name'], { destructiveHint: true }, a => {
    const { head, conf } = config(), d = all(), has = n => conf.topics.some(t => t.name === n), l = [...d.feed.items, ...d.picks.items].filter(x => x.topic === a.name), e = d.eps.filter(x => x.show === a.name);
    if (!has(a.name)) no('没有这个主题：' + a.name);
    if (l.length + e.length) {
      if (!a.move_to) no(`「${a.name}」下面还有 ${l.length + e.length} 条内容，请写 move_to，或先把它们删掉`);
      if (!has(a.move_to) || a.move_to === a.name) no('move_to 要是另一个已有的主题');
      for (const x of l) x.topic = a.move_to; for (const x of e) x.show = a.move_to;
      write(FEED, d.feed); write(PICKS, d.picks); write(OWN, d.own); write(EXT, d.ext);
    }
    conf.topics = conf.topics.filter(t => t.name !== a.name); saveConfig(conf, head);
    return { removed: a.name, moved: l.length + e.length, order: conf.topics.map(t => t.name) };
  }),
  tool('set_app', '改名字和时区', '改 App 的名字、时区。daily 只在每天都会加新内容时才设 true：设了以后清单看到底会写「明天早上有新的」。', { name: { ...S, description: '12 个字以内，手机主屏幕才显示得全' }, tz: { ...S, description: '如 Asia/Shanghai、Europe/London' }, daily: { type: 'boolean' } }, [], { idempotentHint: true }, a => {
    const { head, conf } = config();
    if (a.tz !== undefined) { try { new Intl.DateTimeFormat('en', { timeZone: a.tz }); } catch (e) { no('没有这个时区：' + a.tz); } conf.tz = a.tz; }
    if (a.daily !== undefined) conf.daily = a.daily;
    if (a.name !== undefined) {
      const n = str(a.name, 12, '名字') || no('名字不能空'); if (/[<>"&\\]/.test(n)) no('名字里不能有 < > " & \\');
      conf.name = n;
      for (const f of ['index.html', 'app/index.html']) put(f, fs.readFileSync(at(f), 'utf8').replace(/<title>[^<]*<\/title>/, () => `<title>${n}</title>`).replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]*/, (_, p) => p + n).replace(/(<a href="app\/">打开)[^<]*/, (_, p) => p + n));
      write('manifest.webmanifest', { ...read('manifest.webmanifest'), name: n, short_name: n });
    }
    saveConfig(conf, head); return { name: conf.name, tz: conf.tz, daily: !!conf.daily };
  }),
  tool('start_fresh', '清空，从头开始', '清空原作者的全部内容和主题，换成给的名字和主题，App 的功能都留着；daily 会变回 false。先问过本人再用，confirm 要写 true。在原仓库里会拒绝，要先 Fork 一份。清掉的文件还在 git 历史里。', {
    confirm: { type: 'boolean' }, name: { ...S, description: 'App 的新名字，12 个字以内' }, tz: S, topics: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: S, art: { ...S, description: 'get_app 的 drawings 里某一项的 art，按 looks（画的样子）挑；不写就是一圈螺旋线' } } } } }, ['confirm', 'name', 'topics'], { destructiveHint: true }, a => {
    if (a.confirm !== true) no('这一步会清空全部内容。本人同意后把 confirm 写成 true 再来。');
    if (isUpstream()) no('这是原作者的仓库，不能清空。请先在 GitHub 上点 Fork，把自己名下的那一份克隆下来，再把 AI 接到那一份。');
    if (tryGit('status', '--porcelain', '--', 'app', 'episodes')) no('这份仓库里有还没提交的改动，清空后找不回来。先提交（或撤掉）再来。');
    const { head } = config(), old = all(), zone = a.tz || Intl.DateTimeFormat().resolvedOptions().timeZone; let topics = [];
    for (const t of a.topics) topics = topicInto(topics, t).topics;
    const T = TOOLS.find(t => t.name === 'set_app');
    T.run({ name: a.name, tz: zone, daily: false }); saveConfig({ ...config().conf, feedback: undefined, topics }, head); // 原作者收反馈的表单不带走
    write(FEED, { v: old.feed.v, date: later(old.feed.date, zone), items: [] });
    write(PICKS, { v: old.picks.v, gone: [], moved: {}, old: [...new Set([...(old.picks.old || []), ...old.picks.items.map(x => videoId(x.url))])], items: [] });
    write(OWN, { v: old.own.v, episodes: [] }); write(EXT, { v: old.ext.v, episodes: [] }); write(ONE, { v: 1, items: {} });
    for (const f of ['episodes', 'app/subs', 'scripts']) if (fs.existsSync(at(f))) for (const n of fs.readdirSync(at(f))) if (!/^(index|shows)\.json$/.test(n)) fs.rmSync(at(f, n), { recursive: true });
    for (const f of [FB, at('app/picks.json'), at('app/today.json')]) fs.rmSync(f, { force: true });
    return { name: config().conf.name, tz: zone, daily: false, topics: topics.map(t => t.name), removed: { feed: old.feed.items.length, video: old.picks.items.length, podcast: old.eps.length }, next: '用 save_item 加内容，再用 preview 打开看。' };
  })
];
function topicInto(topics, a) {
  const l = [...topics], i = l.findIndex(t => t.name === a.name), from = str(a.name, 12, '主题名') || no('主题名不能空'), name = a.new_name === undefined ? from : str(a.new_name, 12, '主题名') || no('主题名不能空');
  if (name === '自己加的') no('「自己加的」留给用的人自己加的视频，换个名字');
  if (name !== from && l.some(t => t.name === name)) no(`已经有「${name}」了；要合并就用 remove_topic 的 move_to`);
  if (a.art) a = { ...a, art: artOf(a.art) };
  if (a.art && !drawings().includes(a.art)) no(`没有「${a.art}」这幅线条画。可选：${drawings().join('、')}`);
  if (i < 0 && a.new_name !== undefined) no('没有这个主题：' + from);
  const topic = { art: '', ...l[i], name, ...(a.art !== undefined ? { art: a.art } : {}) };
  if (i >= 0) l[i] = topic; else l.push(topic);
  if (a.position !== undefined) setPos(l, topic, a.position);
  return { topics: l.map(({ name, art }) => ({ name, art })), topic, from };
}
const idIn = (place, x) => place === 'video' ? videoId(x.url) : x.id;
const listOf = place => { const a = all(); return place === 'feed' ? a.feed.items : place === 'video' ? a.picks.items : config().conf.topics.flatMap(t => a.eps.filter(e => e.show === t.name).sort((x, y) => (x.n || x.ord || 1e6) - (y.n || y.ord || 1e6))); };

/* ---------- MCP：一行一条 JSON-RPC ---------- */
const GUIDE = '用这个接口把文章、视频、播客一条条放进本人的 App。三页：「文章」「视频」「播客」，同一条只在一页。平时都放 feed，App 按类型分到自己那一页：文章、视频照次序排，播客页只有主题，新的排在自己主题的最前面；place 写 video、podcast 的是长期按主题留着的。本人说「把这个放进来」时：get_app 看有哪些主题；真的打开内容看过；save_item 放进去（一句话、讲了什么、能用在哪、可信吗；视频和播客只有几段值得看时写 segs）；preview 给本人看；本人明确同意后才 publish。没看过的部分在「可信吗」里写明，网址不能编。自己找内容前先 read_feedback，照本人的喜欢和不喜欢来。只有本人想换成自己的一套时，才用 set_app、save_topic、start_fresh。';
/* 照 inputSchema 查一遍参数，说清哪里不对 */
function fits(s, v, w) {
  const is = { string: x => typeof x === 'string', number: x => Number.isFinite(x), integer: x => Number.isInteger(x), boolean: x => typeof x === 'boolean', array: Array.isArray, object: x => !!x && typeof x === 'object' && !Array.isArray(x) };
  if (s.type && !is[s.type](v)) no(`${w} 要是 ${s.type}`);
  if (s.enum && !s.enum.includes(v)) no(`${w} 只能是 ${s.enum.map(e => e || '空').join('、')}`);
  if (v < s.minimum || v > s.maximum) no(`${w} 超出范围`);
  if (Array.isArray(v)) { if (v.length < s.minItems || v.length > s.maxItems) no(`${w} 的个数不对，要 ${s.minItems ?? 0} 到 ${s.maxItems ?? '不限'} 个`); if (s.items) v.forEach((x, i) => fits(s.items, x, `${w}[${i}]`)); }
  if (s.properties) { for (const k of s.required || []) if (v[k] === undefined) no(`缺参数 ${k}`); for (const k of Object.keys(v)) { if (!s.properties[k]) no(`没有 ${k} 这个参数`); fits(s.properties[k], v[k], k); } }
}
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
async function rpc(q) {
  switch (q.method) {
    case 'initialize': return { protocolVersion: VERSIONS.includes(q.params?.protocolVersion) ? q.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'my-feed', title: config().conf.name, version: '6.5.0' }, instructions: GUIDE };
    case 'ping': return {};
    case 'tools/list': return { tools: TOOLS.map(({ run, ...t }) => t) };
    case 'tools/call': {
      const t = TOOLS.find(x => x.name === q.params?.name); if (!t) throw Object.assign(new Error('没有这个工具：' + q.params?.name), { code: -32602 });
      try { const a = q.params.arguments || {}; fits(t.inputSchema, a, '参数'); const r = await t.run(a); return { content: [{ type: 'text', text: JSON.stringify(r, null, 1) }], structuredContent: r }; }
      catch (e) { return { content: [{ type: 'text', text: e instanceof Oops ? e.message : '出错了：' + e.message }], isError: true }; }
    }
    default: throw Object.assign(new Error('Method not found'), { code: -32601 });
  }
}
if (require.main === module) {
  const send = o => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  let line = Promise.resolve(); // 一条做完再做下一条，两次改动不会互相盖掉
  require('readline').createInterface({ input: process.stdin }).on('line', s => {
    if (!s.trim()) return;
    let q; try { q = JSON.parse(s); } catch (e) { return send({ id: null, error: { code: -32700, message: 'Parse error' } }); }
    if (!q || typeof q.method !== 'string') return q?.id === undefined && send({ id: null, error: { code: -32600, message: 'Invalid Request' } });
    if (q.id === undefined) return;
    line = line.then(() => rpc(q)).then(result => send({ id: q.id, result }), e => send({ id: q.id, error: { code: e.code || -32603, message: e.message } }));
  }).on('close', () => line.then(() => process.exit(0)));
}
