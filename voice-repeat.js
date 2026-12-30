// Suggest a read-back for staff to review. Never change a quantity or discard
// an action here. The caller supplies only recent, eligible spoken lines.
(function () {
  'use strict';

  function count(n) {
    return typeof n === 'number' && n > 0 && n <= 99 && n % 1 === 0;
  }

  function dishFor(menu, id) {
    var m = typeof id === 'string' && /^([^:]+):(0|[1-9]\d*)$/.exec(id);
    if (!m || !Array.isArray(menu)) return;
    for (var i = 0; i < menu.length; i++) {
      if (menu[i].id === m[1]) return menu[i].items[+m[2]];
    }
  }

  // An explicit request for *more* is different from changing the total,
  // confirming a read-back, or adding a condiment to a dish.
  var number = '(?:[1-9]\\d?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a|an)';
  var more = new RegExp('\\b(?:another|' + number + '\\s+(?:more|additional)|(?:add|plus)\\s+' + number + ')\\b', 'i');
  var moreZh = /(?:再[加来來要点點上]|另[外加来來要点點]|[还還]要|多[来來要])(?!(?:加)?(?:到|至|成|放|装|一点|点[盐酱]|[盐胡酱]|番茄酱))|[加多][一二两三四五六七八九十\d]+[份个只碗杯瓶罐]/;
  var confirmZh = /对吗|对吧|是吗|没错吧|是不是|不要再|别再|不用再|不是再|一共|总共|加到|加至|改成|改为/;
  var confirmEn = /\b(?:in total|altogether|instead|not another|don't add|do not add)\b|\b(?:right|correct)[?.!,\s]*$/i;
  var split = /其中|另[一两二]|[，,、;；]\s*[一二两三四五六七八九十\d]+[份个只碗杯瓶罐]|\b(?:one|two|three|\d+)\s+(?:with|without|no|less|extra)\b/i;

  function explicitAddition(text, dish) {
    // A single segment may also say "five wings, add two Cokes". A cue on
    // another named item should not hide the read-back of the first one.
    var value = text.toLowerCase();
    if (confirmZh.test(value.replace(/\s+/g, '')) || confirmEn.test(value)) return false;
    var parts = value.split(/[,，。;；！？?!、\n]+|\band\b/);
    if (parts.length > 1) {
      var zh = (dish.zh || '').replace(/[（(].*$/, '').replace(/^炸鸡翅$/, '鸡翅');
      var en = (dish.en || '').toLowerCase().replace(/\s*\(.*/, '').replace(/^fried chicken wing$/, 'chicken wing');
      var named = parts.filter(function (s) { return (zh && s.indexOf(zh) >= 0) || (en && s.indexOf(en) >= 0); });
      if (named.length) value = named.join(' ');
    }
    return more.test(value) || moreZh.test(value.replace(/\s+/g, ''));
  }

  function differentNotes(line, a, text) {
    // "Two large, one without onions" is split into a plain and a noted
    // action. A later short read-back might simply omit a note.
    if (!line.note || (!a.zh && !a.en)) return !!line.note !== !!(a.zh || a.en) && split.test(text);
    var previous = line.note.toLowerCase().split(/\s*\/\s*/);
    return ![a.zh, a.en].some(function (s) { return s && previous.indexOf(s.trim().toLowerCase()) >= 0; });
  }

  function check(menu, lines, action, text, speaker, previousSpeaker) {
    // Voice labels can be missing, shared or unstable across audio cuts.
    // Even a same-speaker confirmation is worth checking.
    if (!action || action.op !== 'add' || !count(action.qty) || !Array.isArray(lines) || !lines.length) return null;
    var dish = dishFor(menu, action.id);
    if (!dish || !dish.o || !dish.o.length) return null;
    var opt = action.opt == null ? -1 : action.opt;
    if (opt === -1 && dish.o.length === 1) opt = 0;
    if (opt !== -1 && (typeof opt !== 'number' || !dish.o[opt])) return null;
    if (typeof text === 'string' && explicitAddition(text, dish)) return null;

    var best = null, score = -1;
    for (var i = lines.length - 1; i >= 0; i--) {
      var row = lines[i];
      if (!row || row.id !== action.id || !count(row.n) || differentNotes(row, action, text)) continue;
      if (!row.pending && opt !== -1 && row.opt !== dish.o[opt].l) continue;
      // Prefer matching sizes (including two unresolved sizes), then counts.
      // On a tie, the most recent matching mention wins.
      var sameCount = row.n === action.qty;
      var rank = (!!row.pending === (opt === -1) ? 2 : 0) + (sameCount ? 1 : 0);
      if (rank > score) {
        best = {target:i, reason:sameCount ? 'repeat' : 'quantity'};
        score = rank;
      }
    }
    return best;
  }

  var api = {check:check};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwRepeat = api;
})();
