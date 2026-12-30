import platter from '../voice-platter.js';
import local from '../local-order.js';

const marker = /拼[盘盤]|\bplatters?\b/i;
const side = /炒饭|白饭|捞面|薯条|[七分]\s*five|\b(?:(?:fried|white) rice|lo mein|fries)\b/i;
const separate = '拼盘和配菜按一项计，请核对菜名和配菜';
const choice = '请核对拼盘是单点还是配餐';

// Keep "wings, with fries" together but not "wings, and a large fries".
// Check the words around a short quote too: "fries" alone loses the link.
function phrases(text) {
  return text.toLowerCase().replace(/\bw\.\s*/g, 'with ')
    .replace(/\bf\.r\.?/g, 'fried rice').replace(/\bl\.m\.?/g, 'lo mein')
    .replace(/[，,。.!！]\s*(?=搭配|配|带|拼[盘盤]|(?:with|platters?)\b)/g, ' ')
    .replace(/(配|带|\bwith)\s*[，,。]\s*/g, '$1 ')
    .split(/[，,、。;；.!！\n&和跟]|再来|再加|再要|还有|另外|另加|然后|加(?=[一二两三四五六七八九十\d]+[份个碗])|\b(?:and|also|plus|then|another)\b/)
    .map(s => s.trim()).filter(Boolean);
}

export function platterIssue(menu, text, action, lines = [], source = action.source) {
  if (!source || action.op === 'remove') return '';
  const id = action.id || lines[action.target]?.id || '';
  const main = id.startsWith('platter:');
  if (!main && !/^(?:wings:|fr:|lm:|side:|combo:|meal:|kids:|app:(?:7|8|11|16)$)/.test(id)) return '';
  if (!main && !/份|配|带|拼[盘盤]|\b(?:platters?|orders?|with|w\.)/i.test(text)) return '';
  const items = menu.find(c => c.id === 'platter')?.items;
  if (!items) return '';
  const label = main && items[Number(id.slice(8))]?.o[action.opt]?.l;
  const [quote, extra] = phrases(source);
  if (!quote || extra) return '';
  const parts = phrases(text).filter(s => s.includes(quote));

  function check(part) {
    if (/儿童|套餐|午餐|\b(?:kid'?s?|combo|combination|lunch)\b/.test(part)) return '';
    if (label && label.startsWith('单点') && !/单点|单要|\b(?:plain|alone|by itself)\b/.test(part)) {
      const sized = label === '单点 小' && /小|\bsmall\b/.test(part) ||
        label === '单点 大' && /大|\blarge\b/.test(part);
      if (!sized || marker.test(part)) return choice;
    }
    if (action.op === 'update' && !action.id) return '';
    if (action.op === 'add' && /^(?:fr:|lm:|app:[78]$)/.test(id) &&
        /^(?:搭配|配|带|with\b)/.test(part) && lines.some(l => l.id ? l.id.startsWith('platter:') :
          items.some(it => it.zh === l.zh && it.en === l.en && it.o.some(o => o.l === l.opt)))) return separate;

    const parsed = platter.parse(menu, {lines}, part);
    const expected = parsed?.actions[0];
    if (expected) {
      if (id !== expected.id) return separate;
      if (action.opt >= 0 && action.opt !== expected.opt) return choice;
      if (action.op === 'add' && action.qty > expected.qty) return '请核对拼盘份数和每份件数';
    } else if (marker.test(part) || (parsed && side.test(part))) {
      if (!main) return separate;
      if (parsed) return '请核对拼盘件数及可选的配菜';
    } else if (main && /鸡翅|\bwings?\b/.test(part) &&
        local.parse(menu, [], part).actions.some(a => a.id === 'wings:0')) {
      return '请核对鸡翅是按只还是按份';
    }
    return '';
  }

  // A second, separately ordered dish may have exactly the same name as
  // the side. Reject only when every occurrence contradicts the proposed row.
  let issue = '';
  for (const part of new Set(parts)) {
    issue = check(part);
    if (!issue) break;
  }
  return issue;
}
