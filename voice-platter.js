// Resolve a single new platter. Named edits, side-only replies and other
// dishes continue through the existing conversation and menu parsers.
(function (factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./local-order.js'));
  else window.WcwPlatter = factory(window.WcwLocal);
})(function (local) {
  'use strict';

  var marker = /拼[盘盤]|\bplatters?\b/i;
  var other = /儿童|套餐|午餐|单点|每只|改成?|换成?|取消|去掉|不要了|删掉|[?？]|\b(?:kid'?s?|combo|combination|lunch|plain|alone|each|cancel|remove|change|switch|instead)\b/i;
  var count = /^(\d+|[一二两三四五六七八九十]+|(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)\s*(份|只|个|串|块|条|(?:orders?|pieces?)\b(?:\s+of\b)?)?\s*/;
  var sides = /^(?:配上?|搭配|带|\bwith\b)/;
  var condiment = /^(?:(?:no|without|extra|less|light)\s+)?(?:salt|pepper|ketchup|catsup|scallions?|onions?|msg|sauce)\b|^(?:少|多|不要|加)?(?:盐|鹽|胡椒|[番蕃]茄酱|西红柿酱|酱汁|葱|洋葱|油|辣|味精)/;
  var aliases = {
    '炸鸡翅':['鸡翅','鸡翼','chicken wing','wing','fried wing'],
    '炸鸡肾':['鸡肾','炸鸡胗','鸡胗','chicken gizzard'],
    '炸带子':['炸扇贝'], '鸡块':['炸鸡块'], '鸡柳':['炸鸡柳'],
    '辣鸡翅':['buffalo wing','buffalo chicken wing','hot wing'],
    '蒜蓉鸡翅':['garlic wing','garlic chicken wing'],
    '烧烤鸡翅':['bbq chicken wing','barbecue wing'],
    '蜜糖鸡翅':['honey chicken wing'],
    '鸡串':['chicken teriyaki','tayaki chicken','chicken tayaki','照烧鸡串']
  };
  function clean(s) {
    return s.toLowerCase().replace(/\bb-b-q\b/g, 'bbq').replace(/\bw\.\s*/g, 'with ')
      .replace(/\b(wing|gizzard|nugget|scallop|stick|finger|rib|tip)s\b/g, '$1')
      .replace(/\s+/g, ' ').trim();
  }
  function matchDish(items, body) {
    var best;
    items.forEach(function (item, i) {
      var names = [item.zh, item.en, item.en.replace(/\s+\(\d+\)$/, '')].concat(aliases[item.zh] || []);
      names.forEach(function (name) {
        name = clean(name);
        if (body.indexOf(name) || best && best.name.length >= name.length) return;
        if (/[a-z]$/.test(name) && /^[a-z]/.test(body.slice(name.length))) return;
        best = {name:name, index:i, item:item};
      });
    });
    return best;
  }

  function parse(menu, ctx, text) {
    if (typeof text !== 'string' || other.test(text)) return null;
    var explicit = marker.test(text);
    if (!explicit && !/份|配|带|\b(?:orders?|with|w\.)/i.test(text)) return null;
    var group = menu.filter(function (category) { return category.id === 'platter'; })[0];
    if (!group) return null;
    var input = clean(local.fries(text))
      .replace(/^(?:(?:请|帮我|给我|我要|再来|再加|来|加)\s*|(?:please|add|give me|i want|i['’]d like|can i get)\s+)+/, '')
      .replace(/(?:[。.!！\s]|谢谢|吧|\bplease)+$/, '');
    if ((input.match(/拼[盘盤]|\bplatters?\b/g) || []).length > 1) return null;
    var ordered = /\bplatters\b|\bplatter\s+of\b|^\s*[一二两三四五六七八九十\d]+\s*拼[盘盤]/.test(input);
    var body = input.replace(/(?:特色)?拼[盘盤]|\bplatters?\b(?:\s+of\b)?/g, ' ').trim();
    var qty = count.exec(body), unit = qty && qty[2] || '';
    if (qty) body = body.slice(qty[0].length);
    var servings = /^(?:份|order)/.test(unit);
    var pieces = servings && count.exec(body);
    if (pieces) body = body.slice(pieces[0].length);
    var main = matchDish(group.items, body);
    if (!main) return null;
    var tail = body.slice(main.name.length).trim().replace(/^[,，]\s*(?=配|带|搭配|with\b)/, '');
    var side = sides.test(tail);
    // "With ketchup" alone says nothing about a platter. In particular,
    // never reinterpret five individual wings as five four-piece platters.
    if (!explicit && (!side || condiment.test(tail.replace(sides, '').trim())) &&
        !(servings && main.item.zh === '炸鸡翅')) return null;
    // Leave multi-item speech intact for the full parser. A comma followed
    // only by a condiment remains part of this dish.
    if (/[;；。\n]|再来|还有|再加|然后|[一二两三四五六七八九十\d]+[份杯罐瓶听碗]/.test(tail) ||
        tail.split(/[，,、和]|\band\b/).slice(1).some(function (s) { return !condiment.test(s.trim()); })) return null;
    var unresolved = {text:text, actions:[], unmatched:[text]};
    var packed = /\(\d+\)$/.test(main.item.en);
    if (!packed && (/^(?:块|条|只|piece)/.test(unit) || unit === '个' && !explicit)) return unresolved;
    if (pieces && (!packed || /^(?:份|串|order)/.test(pieces[2]))) return unresolved;
    var amount = qty ? qty[0] : '';
    if (explicit && qty && /^(?:an?|one|一|1)$/.test(qty[1]) && (!unit || unit === '个')) amount = '一份';
    else if (qty && /^(?:an?)$/.test(qty[1])) amount = servings ? '一份' : '1';
    else if (qty && !unit && ordered) amount = qty[1] + '份';
    if (unit === '串') {
      if (main.item.zh !== '鸡串' || !/^[2两二]$/.test(qty[1])) return unresolved;
      amount = '一份';
    }
    if (/^(?:块|条)$/.test(unit)) amount = qty[1] + '个';
    tail = tail.replace(sides, '').trim()
      .replace(/^roast pork\b/, 'pork').replace(/\bf\.r\.?/g, 'fried rice').replace(/\bl\.m\.?/g, 'lo mein');
    if (side) tail = (/^[a-z]/.test(tail) ? ' with ' : '配') + tail;

    // Preserve option indices and English pack counts. Give the local parser
    // an unambiguous main name so it cannot fall back to wings sold by piece.
    var items = group.items.map(function (item) {
      return {zh:item.zh + '拼盘', en:item.en, o:item.o.map(function (o) {
        return {l:o.l.replace(/^\d+\s*串(?=配)/, '')};
      })};
    });
    var catalog = [{id:group.id, items:items}], dish = items[main.index].zh + tail;
    if (pieces) {
      // “Two orders of four wings” must be two valid packs. Validate the
      // inner piece count separately before multiplying by the order count.
      var pack = local.parse(catalog, [], pieces[0].replace(/[块条]/, '个') + dish);
      if (pack.unmatched.length || pack.actions.length !== 1 || pack.actions[0].qty !== 1) return unresolved;
    }
    var result = local.parse(catalog, [], amount + dish);
    var a = result.actions[0];
    if (result.unmatched.length || result.actions.length !== 1 || a.op !== 'add' ||
        a.id !== 'platter:' + main.index) return unresolved;
    if (a.opt >= 0 && main.item.o[a.opt].l.indexOf('配') < 0) return unresolved;
    if (a.opt < 0 && !explicit && !servings) return null;
    if (unit === '串' && a.opt >= 0 && !/^2\s*串配/.test(main.item.o[a.opt].l)) return unresolved;
    return {text:text, actions:[a], unmatched:[]};
  }
  return {parse:parse};
});
