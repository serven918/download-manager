'use strict';

const links = [...document.querySelectorAll('nav a')];
const sections = [...document.querySelectorAll('main section')];
const main = document.getElementById('doc');

if (window.idw && window.idw.version) {
  window.idw.version().then((v) => { document.getElementById('ver').textContent = '版本 ' + v; });
}

// 版本更新内容（来自 CHANGELOG.md）
async function loadChangelog() {
  const box = document.getElementById('changelogList');
  if (!window.idw || !window.idw.changelog) return;
  const [list, cur] = await Promise.all([window.idw.changelog(), window.idw.version()]);
  box.innerHTML = '';
  for (const v of list) {
    const h = document.createElement('h3');
    h.className = 'cl-ver';
    h.textContent = 'v' + v.version;
    const d = document.createElement('small');
    d.textContent = v.date;
    h.appendChild(d);
    if (v.version === cur) { const c = document.createElement('span'); c.className = 'cl-cur'; c.textContent = '当前版本'; h.appendChild(c); }
    const ul = document.createElement('ul');
    for (const it of v.items) { const li = document.createElement('li'); li.textContent = it; ul.appendChild(li); }
    box.append(h, ul);
  }
  original.set(document.getElementById('changelog'), document.getElementById('changelog').innerHTML);
}

// 滚动时高亮当前章节
function syncToc() {
  const top = main.scrollTop + 40;
  let current = sections[0];
  for (const s of sections) if (s.offsetTop <= top) current = s;
  for (const a of links) a.classList.toggle('active', a.getAttribute('href') === '#' + current.id);
}
main.addEventListener('scroll', syncToc);
syncToc();

// 支持从主界面直接跳到某一章，例如 help.html#browser
if (location.hash) {
  const el = document.querySelector(location.hash);
  if (el) setTimeout(() => el.scrollIntoView(), 50);
}

// 搜索：隐藏不相关的章节并高亮关键词
const original = new Map(sections.map((s) => [s, s.innerHTML]));
loadChangelog();
document.getElementById('find').addEventListener('input', (e) => {
  const q = e.target.value.trim();
  for (const s of sections) {
    s.innerHTML = original.get(s);
    const hit = !q || s.textContent.toLowerCase().includes(q.toLowerCase());
    s.style.display = hit ? '' : 'none';
    document.querySelector(`nav a[href="#${s.id}"]`).classList.toggle('hidden', !hit);
    if (q && hit) highlight(s, q);
  }
  main.scrollTop = 0;
  syncToc();
});

function highlight(root, q) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  const lower = q.toLowerCase();
  for (const node of nodes) {
    const text = node.nodeValue;
    const i = text.toLowerCase().indexOf(lower);
    if (i < 0) continue;
    const mark = document.createElement('mark');
    const after = node.splitText(i);
    after.splitText(q.length);
    mark.textContent = after.nodeValue;
    after.replaceWith(mark);
  }
}
