'use strict';
// 双语翻译用的翻译服务：先用谷歌翻译，连不上就换微软翻译（和安卓 DM 的 com.dm.core.Translate 一样）。
// 只有你在网页里打开“双语翻译”时才会把网页上的文字发给翻译服务。
const { net } = require('electron');

const GOOGLE = () => process.env.DMP_TR_GOOGLE || 'https://translate.googleapis.com/translate_a/single';
const MS_AUTH = () => process.env.DMP_TR_MS_AUTH || 'https://edge.microsoft.com/translate/auth';
const MS_API = () => process.env.DMP_TR_MS || 'https://api-edge.cognitive.microsofttranslator.com/translate';

let engine = 'google';
let msToken = null;
let msTokenAt = 0;

async function google(text, to) {
  const u = `${GOOGLE()}?client=gtx&sl=auto&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(text)}`;
  const r = await net.fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return (j[0] || []).map((x) => (x && x[0]) || '').join('');
}
async function msTok() {
  if (msToken && Date.now() - msTokenAt < 8 * 60 * 1000) return msToken;
  const r = await net.fetch(MS_AUTH());
  if (!r.ok) throw new Error('HTTP ' + r.status);
  msToken = (await r.text()).trim();
  msTokenAt = Date.now();
  return msToken;
}
async function microsoft(texts, to) {
  const tok = await msTok();
  const r = await net.fetch(`${MS_API()}?api-version=3.0&to=${to === 'zh-CN' ? 'zh-Hans' : to}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(texts.map((t) => ({ Text: t }))),
  });
  if (r.status === 401) { msToken = null; throw new Error('HTTP 401'); }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return j.map((x) => (x && x.translations && x.translations[0] && x.translations[0].text) || '');
}

/** 翻译一批段落，返回同样多的译文（没翻成的是 null） */
async function translate(texts, to = 'zh-CN') {
  texts = (texts || []).map((t) => String(t).slice(0, 3000));
  if (!texts.length) return [];
  if (engine === 'google') {
    const out = new Array(texts.length).fill(null);
    let i = 0, fails = 0;
    const worker = async () => {
      while (i < texts.length) {
        const k = i++;
        try { out[k] = await google(texts[k], to); } catch (_) { fails++; }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (fails < texts.length) return out;
    engine = 'microsoft'; // 谷歌连不上：以后都用微软
  }
  const out = [];
  for (let k = 0; k < texts.length; k += 50) {
    try { out.push(...await microsoft(texts.slice(k, k + 50), to)); } catch (_) { out.push(...texts.slice(k, k + 50).map(() => null)); }
  }
  if (out.every((x) => x == null)) engine = 'google'; // 两个都不行：下次再从谷歌试
  return out;
}

module.exports = { translate, _engine: () => engine };
