// Keep conversational turns separate from the actual order. Role estimates
// are hints, not identities and never a reason to discard a customer's order.
(function () {
  'use strict';
  var common = typeof module === 'object' && module.exports;
  var clauses = common ? require('./voice-clauses.js') : window.WcwClauses;
  var local = common ? require('./local-order.js') : window.WcwLocal;
  var focus = common ? require('./voice-focus.js') : window.WcwFocus;
  var spoken = common ? require('./spoken.js') : window.WcwSpoken;
  var chatter = /^(?:你好|喂|好的?|好嘞|可以了|对的?|对吧|没错|谢谢你?|就这些|稍等一下|hello|hi|ok(?:ay)?|thanks?|thank you|that['’]?s (?:it|all)|yes|correct|right)[！!。,.，\s?？]*$/i;
  var correction = /^(?:(?:好[的]?|不对|不是|actually|sorry|okay|ok|no)[,，\s]+)?(?:只要|就要|改为|改成|改到|换成|一共|总共|(?:just|only|make (?:it|that)|change (?:it|that) to)\s+)\s*(.+)$/i;
  var namedTotal = /^([^，,。.?？]+?)(?:改成|改为|改到|只要|就要|一共|总共)\s*([零一二两三四五六七八九十\d]{1,3}\s*[个份瓶杯听罐只碗盒]?)$/;
  var count = /^(?:[一二两三四五六七八九十\d]|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)/i;
  function trimPhrase(s) {
    return s.trim().replace(/[，,。.!！\s]+$/, '').replace(/^(?:好[的]?|okay|ok)[，,\s]+/i, '').trim();
  }
  // A likely mishearing is a question, not a billable order. Restrict the
  // shortcuts to complete utterances so they cannot consume a second item.
  function suggestion(text) {
    var s = trimPhrase(text).toLowerCase().replace(/[-\s]+/g, ' ');
    if (/^(?:fun|fen|fan|分) ?(?:fai|fy|fry|fries|five)$/.test(s) && !/^分 ?five$/.test(s)) return 'fries';
    if (/^cheese (?:fire|fryer|frier|flies|price|prize)$/.test(s)) return 'cheese';
    if (/^cheese (?:fire|fryer|frier|five|5|fry|fries|flies|fai)(?: and)? (?:chicken )?wings?$/.test(s)) return 'wings';
    return '';
  }
  function packWings(menu, ctx, clean, input) {
    var line = ctx.lines[ctx.focus], value = clean.toLowerCase();
    if (/^鸡翅拼盘/.test(value)) return;
    if (!line || line.id !== 'wings:0' ||
        !/^(?:(?:那个|这个|刚才的)?(?:改成|改为|换成|换为|要)?(?:鸡翅)?拼盘|(?:改成|换成)?配(?:炒饭|薯条|捞面|[鸡牛虾]|叉烧)|(?:(?:make (?:that|it)|change (?:it )?to) )?(?:a )?platter\b|with (?:fries|french fries|(?:[\w]+ )?(?:fried rice|lo mein))$)/.test(value)) return;
    var uncertain = {text:input,actions:[],unmatched:[input]};
    if (ctx.blocked || !ctx.canRepack || line.n !== 4) return uncertain;
    var tail = value.replace(/^.*?(?:拼盘|\bplatter\b)\s*/, '');
    var a = {op:'update', id:'platter:0', target:ctx.focus, qty:0, opt:-1, zh:'', en:'', wingPack:true};
    var dish = menu.filter(function (c) { return c.id === 'platter'; })[0];
    if (!dish || !dish.items[0] || !/\(4\)$/.test(dish.items[0].en)) return uncertain;
    if (tail) {
      var pending = {id:a.id,zh:dish.items[0].zh,en:dish.items[0].en,pending:true,opt:'',n:1,note:''};
      var side = focus.parse(menu,[pending],0,tail);
      if (!side || side.actions.length !== 1 || side.actions[0].opt < 0 ||
          !/配/.test(dish.items[0].o[side.actions[0].opt].l)) return uncertain;
      a.opt = side.actions[0].opt;
    }
    var note = (line.note || '').split(' / ');
    if (note.length === 1 && !/[\u3400-\u9fff]/.test(note[0])) a.en = note[0];
    else { a.zh = note[0]; a.en = note.slice(1).join(' / '); }
    return {text:input,actions:[a],unmatched:[]};
  }
  function split(text, turns, menu) {
    var segments = [], multi = turns && turns.length > 1;
    var catalog = common ? require('./voice-catalog.js') : window.WcwCatalog;
    var index = menu && catalog && catalog.create(menu);
    (turns && turns.length ? turns : [{text:text,role:''}]).forEach(function (turn, turnIndex) {
      var raw = turn.text.trim(), role = turn.role;
      if (!raw) return;
      if (role === 'background') {
        segments.push({text:raw, role:role, uncertain:true});
        return;
      }
      var clean = trimPhrase(raw);
      if (role && /^(?:再[，,。\s]*){2,}$/.test(clean)) {
        segments.push({text:raw, role:'background', uncertain:true});
        return;
      }
      // A long take can include one unclear phrase between complete dishes.
      // Keep the marker with its own clause, never drop the entire recording.
      var unclear = /\[听不清\]/;
      var fixed = index && index.repair(raw);
      // The possessive in "Tso's." is a sentence end, not an initial.
      var transcript = raw.replace(/(['’]s|b-b-q)\.(?=\s+[a-z])/gi,'$1。');
      var pieces = fixed ? [fixed] : !unclear.test(raw) && (correction.test(clean) || namedTotal.test(clean)) ? [clean] : clauses.split(transcript);
      if (index && pieces.length > 1) pieces = index.join(pieces);
      pieces.forEach(function (s,i) {
        if (unclear.test(s)) {
          segments.push({text:s, role:role, uncertain:true});
          return;
        }
        var tail = s.replace(/^and\s+/i,'');
        var separate = !!(index && i && tail !== s && (index.lookup(tail,true) ||
          /^(?:baby|jumbo) shrimps?$/i.test(tail)));
        if (separate) s = tail;
        var order = index && !suggestion(s) && index.list(s);
        (order || [s]).forEach(function (phrase,n) {
          var part = {text:phrase, role:role, chatter:chatter.test(phrase), multi:!!multi, turn:turnIndex};
          if (separate || n) part.newDish = true;
          segments.push(part);
        });
      });
    });
    return segments;
  }

  function onlyDish(menu, input) {
    var parsed = local.parse(menu, [], spoken.normalize(input));
    if (parsed.unmatched.length || parsed.actions.length !== 1 || parsed.actions[0].op !== 'add') return null;
    return parsed.actions[0];
  }
  function target(ctx, a) {
    var found = -1;
    for (var i = 0; i < ctx.lines.length; i++) {
      var line = ctx.lines[i];
      if (line.id === a.id) {
        if (found >= 0) return -1;
        found = i;
      }
    }
    return found;
  }
  function parse(menu, ctx, input) {
    var clean = trimPhrase(input);
    var pack = packWings(menu,ctx,clean,input);
    if (pack) return pack;
    // Size choices and cheese toppings are inconsistent with packaged
    // dumpling counts. Don't silently sell either item when ASR confuses them.
    if (/[水蒸煎]饺|dumplings?/i.test(clean) && /(?:加|配|with|add|plus)\s*(?:cheese|芝士|起司|奶酪)/i.test(clean)) {
      return {text:input, actions:[], unmatched:[input]};
    }
    var check = clean.replace(/[\s,，]*(?:对吗|对吧|是吧|没错吧|\bright|\bcorrect)[?？!！.。,\s]*$/i, '').trim();
    if (check && check !== clean) {
      var readback = onlyDish(menu, check);
      if (readback) {
        var previous = target(ctx, readback);
        if (previous >= 0 && (ctx.lines[previous].pending || readback.opt < 0 ||
            ctx.lines[previous].opt === menu.filter(function (c) { return c.id === readback.id.split(':')[0]; })[0]
            .items[+readback.id.split(':')[1]].o[readback.opt].l)) {
          return {text:input, actions:[readback], unmatched:[], checkOnly:true};
        }
        return {text:input, actions:[], unmatched:[input]};
      }
    }
    var zh = namedTotal.exec(clean), total = correction.exec(clean);
    var value = zh ? zh[2] + zh[1] : total && total[1], dish, t;
    if (value && count.test(value)) {
      dish = onlyDish(menu, value);
      if (dish && !dish.zh && !dish.en) {
        t = target(ctx, dish);
        if (t >= 0) {
          var line = ctx.lines[t];
          return {text:input, actions:[], unmatched:[], recount:{target:t, id:dish.id, qty:dish.qty, opt:dish.opt, old:line.n}};
        }
        if (ctx.lines.some(function (l) { return l.id === dish.id; })) return {text:input,actions:[],unmatched:[input]};
      }
    }
    // A named condiment read-back can follow the same request in English.
    // Never manufacture a single wing from the bare name in a modifier.
    var note = /^([^\s,，、。]+?)\s*(加(?:上)?(?:盐|胡椒|[番蕃]茄酱)|不要盐|不要胡椒|不要[番蕃]茄酱)(.*)$/.exec(clean);
    if (note && !count.test(note[1])) {
      dish = onlyDish(menu, note[1]) || (note[1] === '鸡翅' && onlyDish(menu, '一只鸡翅'));
      if (dish) {
        t = target(ctx, dish);
        if (t >= 0) return focus.parse(menu, ctx.lines, t, note[2] + note[3]);
        if (ctx.lines.some(function (l) { return l.id === dish.id; })) return {text:input,actions:[],unmatched:[input]};
      }
    }
    return null;
  }
  function namesTarget(text, line) {
    if (!line) return false;
    var zh = line.zh.replace(/[（(].*$/, '').trim(), en = line.en.toLowerCase().replace(/[（(].*$/, '').trim();
    var words = text.toLowerCase().replace(/\s+/g, ' ');
    return !!((zh && words.indexOf(zh) >= 0) || (en && words.indexOf(en) >= 0) ||
      (line.id === 'wings:0' && /鸡翅|chicken wings?/.test(words)) ||
      (/^drink:/.test(line.id) && line.id === local.drinkId(text.replace(/取消|删除|不要了|去冰|少冰/g, ''))));
  }
  var api = {split:split, parse:parse, namesTarget:namesTarget, suggestion:suggestion};
  if (common) module.exports = api;
  else window.WcwDialogue = api;
})();
