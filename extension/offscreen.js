'use strict';
// 剪贴板监听（只在后台运行，不显示）：DM 没运行时，复制了下载地址也能自动启动 DM。
// 只读取复制的文字，交给本扩展的后台脚本判断；不会上传到任何地方。
const ta = document.getElementById('t');
let last = null;
function readClip() {
  ta.value = '';
  ta.focus();
  document.execCommand('paste');
  return ta.value.trim();
}
setInterval(() => {
  let text;
  try { text = readClip(); } catch (_) { return; }
  if (last === null) { last = text; return; } // 启动时剪贴板里原有的内容不算
  if (text === last) return;
  last = text;
  if (text && text.length < 20000 && /https?:\/\//i.test(text)) chrome.runtime.sendMessage({ type: 'clip-text', text }).catch(() => {});
}, 1000);
