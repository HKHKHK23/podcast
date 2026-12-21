/* 信源播客的 MCP 接口（Cloudflare Workers 免费版 + KV）。
   写入：POST /mcp/<WRITE_KEY>，或 POST /mcp 加 Authorization: Bearer <WRITE_KEY>
   公开读取：/index.json、/ep/<id>.json、/ep/<id>.mp3
   上传音频：PUT /up/<一次性编号>（由 create_upload_link 发放，1 小时有效）
   绑定：KV 命名空间 EPS；密钥 WRITE_KEY（只放在 Cloudflare，不进仓库） */
const MAX = 24 * 1024 * 1024;
const CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,OPTIONS', 'access-control-expose-headers': 'content-range,accept-ranges'};
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {...CORS, 'content-type': 'application/json', 'cache-control': 'no-store'}});

const FORMAT = `文稿格式（每行一句）：
# 标题
> 一句话简介
@show: 节目名（同名的排在一起）
@n: 1（第几集，可不写；写了就按集数排、播完接下一集）
@date: 2026-12-21
## 章节名
A: 说话内容，事实后面标来源编号[1]。
B: 另一个人的话。
## 来源
- [1] 标题 | 日期 | https://链接 | 类型`;

const S = {type: 'number', description: '秒'};
const QUIZ = {type: 'array', maxItems: 12, description: '中途的选择题。题目、选项、约 8 秒停顿、答案和解释都要录进音频，这里给出各自的时间，网页到点弹出，听的人不点也会照常往下播。',
  items: {type: 'object', additionalProperties: false, required: ['seg', 't_q', 't_wait', 't_ans', 't_end', 'q', 'options', 'answer', 'explain'], properties: {
    seg: {type: 'integer', description: '插在第几句之后，从 0 数'}, t_q: {...S, description: '开始念题的秒数'}, t_wait: {...S, description: '开始停顿的秒数'}, t_ans: {...S, description: '开始念答案的秒数'}, t_end: {...S, description: '这道题结束的秒数'},
    q: {type: 'string'}, options: {type: 'array', items: {type: 'string'}, minItems: 2, maxItems: 4}, answer: {type: 'integer', description: '正确选项，从 0 数'}, explain: {type: 'string', description: '一句解释'}}}};

const TOOLS = [
  {name: 'create_upload_link', title: '取上传地址', description: '取一个一次性上传地址。用 PUT 把 mp3 传上去（例如 curl -T 节目.mp3 "地址"），再把 upload_id 交给 publish_episode。音频已有公开网址时不用这一步。',
    inputSchema: {type: 'object', properties: {}, additionalProperties: false}},
  {name: 'publish_episode', title: '发布一期', description: '发布或覆盖一期节目，网页马上出现。音频二选一：audio_url（公开的 mp3 网址）或 upload_id。上限 24 MB。\n' + FORMAT,
    inputSchema: {type: 'object', properties: {
      id: {type: 'string', pattern: '^[a-z0-9-]{3,60}$', description: '英文短名，同名会覆盖，例如 sun-05-quantum'},
      script: {type: 'string', description: '按上面格式写的完整文稿'},
      duration: {type: 'number', description: '音频秒数'},
      quiz: QUIZ, line_times: {type: 'array', items: {type: 'number'}, description: '每句开始的秒数，和文稿句数一样多；不给就按字数估'},
      audio_url: {type: 'string'}, upload_id: {type: 'string'}}, required: ['id', 'script', 'duration'], additionalProperties: false},
    annotations: {destructiveHint: true, idempotentHint: true}},
  {name: 'list_episodes', title: '列出节目', description: '列出通过本接口发布的节目。网页自带的几期不在这里。', inputSchema: {type: 'object', properties: {}, additionalProperties: false}, annotations: {readOnlyHint: true}},
  {name: 'delete_episode', title: '删除一期', description: '删除一期通过本接口发布的节目，不能恢复。', inputSchema: {type: 'object', properties: {id: {type: 'string'}}, required: ['id'], additionalProperties: false}, annotations: {destructiveHint: true}},
];

export function parse(txt) {
  const d = {title: '', summary: '', date: '', chapters: [], transcript: [], sources: []};
  let src = false, m;
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('```')) continue;
    if ((m = l.match(/^#\s+(.+)/))) d.title = m[1];
    else if ((m = l.match(/^##\s*(.+)/))) { src = /^(来源|参考|出处|sources?|references?)/i.test(m[1]); if (!src) d.chapters.push({title: m[1], seg: d.transcript.length}); }
    else if ((m = l.match(/^>\s*(.*)/))) d.summary += m[1];
    else if ((m = l.match(/^@date\s*[:：]\s*(\d{4}-\d{2}-\d{2})/))) d.date = m[1];
    else if ((m = l.match(/^@show\s*[:：]\s*(.+)/))) d.show = m[1];
    else if ((m = l.match(/^@n\s*[:：]\s*(\d+)/))) d.n = +m[1];
    else if (l[0] === '@') continue;
    else if (src) { if ((m = l.match(/^[-*•]?\s*\[(\d+)\]\s*(.*)/))) {
      const s = {n: +m[1], title: '', date: '', url: '', note: ''}, rest = [];
      for (const p of m[2].split(/\s*[|｜]\s*/).filter(Boolean)) { if (!s.url && /^https?:\/\//.test(p)) s.url = p; else if (!s.date && /^\d{4}/.test(p) && p.length <= 16) s.date = p; else if (!s.title) s.title = p; else rest.push(p); }
      s.note = rest.join(' · '); d.sources.push(s); } }
    else if ((m = l.match(/^([A-Z])\s*[:：]\s*(.+)/))) d.transcript.push({sp: m[1], text: m[2]});
  }
  return d;
}
function checkQuiz(list, lines, dur) {
  let prev = 0;
  return list.map((q, i) => {
    const bad = m => { throw new Error(`第 ${i + 1} 题：${m}`); };
    if (typeof q?.q !== 'string' || !q.q || typeof q.explain !== 'string' || !q.explain) bad('缺题干或解释');
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4 || q.options.some(o => typeof o !== 'string' || !o)) bad('要有 2 到 4 个选项');
    if (!Number.isInteger(q.answer) || !q.options[q.answer]) bad('answer 要指向一个选项，从 0 数');
    if (!Number.isInteger(q.seg) || q.seg < 0 || q.seg >= lines) bad('seg 超出文稿句数');
    if (![q.t_q, q.t_wait, q.t_ans, q.t_end].every(Number.isFinite) || !(prev <= q.t_q && q.t_q < q.t_wait && q.t_wait < q.t_ans && q.t_ans < q.t_end && q.t_end <= dur + 1)) bad('时间要依次递增，且在音频长度之内');
    prev = q.t_end;
    const {seg, t_q, t_wait, t_ans, t_end, options, answer, explain} = q; return {seg, t_q, t_wait, t_ans, t_end, q: q.q, options, answer, explain};
  });
}
const isMp3 = b => { const u = new Uint8Array(b, 0, 3); return (u[0] === 0x49 && u[1] === 0x44 && u[2] === 0x33) || (u[0] === 0xff && (u[1] & 0xe0) === 0xe0); };
const readIndex = async env => (await env.EPS.get('index', 'json')) || {v: 1, episodes: []};

async function call(name, a, env, origin) {
  if (name === 'create_upload_link') {
    const id = crypto.randomUUID();
    await env.EPS.put('up:' + id, '1', {expirationTtl: 3600});
    return {upload_id: id, url: `${origin}/up/${id}`, method: 'PUT', expires_in_seconds: 3600};
  }
  if (name === 'list_episodes') return {episodes: (await readIndex(env)).episodes.map(({id, title, date, duration}) => ({id, title, date, duration}))};
  if (name === 'delete_episode') {
    const i = await readIndex(env), n = i.episodes.length;
    i.episodes = i.episodes.filter(e => e.id !== a.id);
    if (i.episodes.length === n) throw new Error('没有这一期：' + a.id);
    await env.EPS.put('index', JSON.stringify(i));
    await env.EPS.delete('json:' + a.id); await env.EPS.delete('mp3:' + a.id);
    return {deleted: a.id};
  }
  if (name === 'publish_episode') {
    if (!/^[a-z0-9-]{3,60}$/.test(a.id || '')) throw new Error('id 只能用小写字母、数字和连字符，3 到 60 个字符');
    if (/^xy-sun-0[1-4]/.test(a.id)) throw new Error('这个 id 是网页自带节目，换一个');
    const d = parse(String(a.script || ''));
    if (!d.title || !d.transcript.length) throw new Error('文稿缺标题或对话。\n' + FORMAT);
    if (!(a.duration > 0)) throw new Error('duration 要填音频秒数');
    const quiz = checkQuiz(a.quiz || [], d.transcript.length, a.duration);
    if (a.line_times) { if (a.line_times.length !== d.transcript.length || !a.line_times.every(Number.isFinite)) throw new Error(`line_times 要有 ${d.transcript.length} 个数，和文稿句数一样`); d.transcript.forEach((s, i) => { s.t = a.line_times[i]; }); d.chapters.forEach(c => { c.t = d.transcript[c.seg]?.t; }); }
    let audio;
    if (a.upload_id) { audio = await env.EPS.get('tmp:' + a.upload_id, 'arrayBuffer'); if (!audio) throw new Error('这个 upload_id 还没收到音频，或已过期'); }
    else if (a.audio_url) {
      if (!/^https:\/\//.test(a.audio_url)) throw new Error('audio_url 要用 https');
      const r = await fetch(a.audio_url); if (!r.ok) throw new Error('音频网址打不开：HTTP ' + r.status);
      if (+r.headers.get('content-length') > MAX) throw new Error('音频超过 24 MB');
      audio = await r.arrayBuffer();
    } else throw new Error('缺音频：给 audio_url，或先用 create_upload_link 上传');
    if (audio.byteLength > MAX) throw new Error('音频超过 24 MB');
    if (audio.byteLength < 1000 || !isMp3(audio)) throw new Error('收到的不是 mp3');
    const date = d.date || new Date().toISOString().slice(0, 10), rev = Date.now().toString(36);
    await env.EPS.put('mp3:' + a.id, audio);
    await env.EPS.put('json:' + a.id, JSON.stringify({v: 1, id: a.id, ...d, quiz, date, duration: a.duration}));
    const i = await readIndex(env);
    i.episodes = i.episodes.filter(e => e.id !== a.id).concat({id: a.id, rev, show: d.show, n: d.n, title: d.title, date, duration: a.duration, marks: quiz.map(q => q.t_q), size: audio.byteLength, json: `ep/${a.id}.json`, audio: `ep/${a.id}.mp3`});
    await env.EPS.put('index', JSON.stringify(i));
    if (a.upload_id) await env.EPS.delete('tmp:' + a.upload_id);
    return {published: a.id, title: d.title, lines: d.transcript.length, quiz: quiz.length, sources: d.sources.length, page: 'https://hkhkhk23.github.io/podcast/'};
  }
  throw new Error('没有这个工具：' + name);
}

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
async function rpc(q, env, origin) {
  const ok = result => ({jsonrpc: '2.0', id: q.id, result});
  switch (q.method) {
    case 'initialize': { const v = q.params?.protocolVersion;
      return ok({protocolVersion: VERSIONS.includes(v) ? v : VERSIONS[0], capabilities: {tools: {}}, serverInfo: {name: 'xinyuan-podcast', title: '信源播客', version: '1.0.0'}, instructions: '你负责写稿和配音，做好后用 publish_episode 放进来。只用查证过的事实，每句标来源。'}); }
    case 'ping': return ok({});
    case 'tools/list': return ok({tools: TOOLS});
    case 'tools/call': try { const r = await call(q.params?.name, q.params?.arguments || {}, env, origin); return ok({content: [{type: 'text', text: JSON.stringify(r)}], structuredContent: r}); }
      catch (e) { return ok({content: [{type: 'text', text: e.message}], isError: true}); }
    default: return {jsonrpc: '2.0', id: q.id, error: {code: -32601, message: 'Method not found'}};
  }
}
async function same(a, b) { // 等长比较，避免按时间猜密钥
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = [await h(a), await h(b)]; let d = 0; for (let i = 0; i < 32; i++) d |= x[i] ^ y[i]; return d === 0;
}

export default {async fetch(req, env) {
  const u = new URL(req.url), p = u.pathname; let m;
  if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: CORS});
  if (p === '/mcp' || p.startsWith('/mcp/')) {
    const key = p.slice(5) || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!env.WRITE_KEY || !key || !await same(key, env.WRITE_KEY)) return json({error: 'unauthorized'}, 401);
    if (req.method !== 'POST') return new Response(null, {status: 405, headers: {...CORS, allow: 'POST'}});
    let q; try { q = await req.json(); } catch { return json({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}}, 400); }
    if (Array.isArray(q) || !q?.method) return json({jsonrpc: '2.0', id: null, error: {code: -32600, message: 'Invalid Request'}}, 400);
    if (q.id === undefined) return new Response(null, {status: 202, headers: CORS});
    return json(await rpc(q, env, u.origin));
  }
  if ((m = p.match(/^\/up\/([0-9a-f-]{36})$/)) && req.method === 'PUT') {
    if (!await env.EPS.get('up:' + m[1])) return json({error: '上传地址无效或已过期'}, 403);
    if (+req.headers.get('content-length') > MAX) return json({error: '超过 24 MB'}, 413);
    const b = await req.arrayBuffer();
    if (b.byteLength > MAX) return json({error: '超过 24 MB'}, 413);
    if (b.byteLength < 1000 || !isMp3(b)) return json({error: '不是 mp3'}, 415);
    await env.EPS.put('tmp:' + m[1], b, {expirationTtl: 3600}); await env.EPS.delete('up:' + m[1]);
    return json({upload_id: m[1], bytes: b.byteLength});
  }
  if (req.method === 'GET') {
    if (p === '/index.json') return json(await readIndex(env));
    if ((m = p.match(/^\/ep\/([a-z0-9-]+)\.json$/))) { const d = await env.EPS.get('json:' + m[1]); return d ? new Response(d, {headers: {...CORS, 'content-type': 'application/json'}}) : json({error: 'not found'}, 404); }
    if ((m = p.match(/^\/ep\/([a-z0-9-]+)\.mp3$/))) {
      const b = await env.EPS.get('mp3:' + m[1], 'arrayBuffer'); if (!b) return json({error: 'not found'}, 404);
      const n = b.byteLength, h = {...CORS, 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=86400'};
      const r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') || ''); if (!r) return new Response(b, {headers: h});
      const s = +r[1], e = r[2] ? Math.min(+r[2], n - 1) : n - 1;
      if (s >= n || s > e) return new Response(null, {status: 416, headers: {...h, 'content-range': `bytes */${n}`}});
      return new Response(b.slice(s, e + 1), {status: 206, headers: {...h, 'content-range': `bytes ${s}-${e}/${n}`}});
    }
  }
  return json({error: 'not found'}, 404);
}};
