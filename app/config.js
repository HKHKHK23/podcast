/* 这个 App 叫什么、有哪些主题。可以直接改，也可以让 AI 经 mcp/server.js 改；等号后面要保持 JSON 写法。
   topics 的次序就是页面上的次序；feedback 是收喜欢不喜欢的 Google 表单，只有 host 那个网址下打开的才往里交，换成自己的表单或整行删掉都行；art 是用哪幅线条画（名字见 art-*.js）。 */
window.CONF = {
 "name": "信息源输入",
 "tz": "Europe/London",
 "daily": true,
 "feedback": { "host": "hkhkhk23.github.io", "url": "https://docs.google.com/forms/d/e/1FAIpQLSf-Jwjr4NRXNpbYjchJuLxLtzl-x4M3Z1yVv8raGj27C8SRkA/formResponse", "field": "entry.75312818" },
 "topics": [
  { "name": "科技访谈", "art": "科技访谈" },
  { "name": "AI 基础", "art": "AI 基础" },
  { "name": "动画和短片", "art": "动画和短片" },
  { "name": "AI 前沿", "art": "AI 前沿" },
  { "name": "看懂世界", "art": "看懂世界" },
  { "name": "推荐书", "art": "推荐书" },
  { "name": "哲学基础", "art": "哲学基础" },
  { "name": "审美", "art": "审美" },
  { "name": "生物", "art": "生物" },
  { "name": "设计和好玩", "art": "设计和好玩" },
  { "name": "历史与故事", "art": "" }
 ]
};
