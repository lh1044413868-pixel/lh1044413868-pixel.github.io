// Keep conversational turns separate from the actual order. Role estimates
// are hints, not identities and never a reason to discard a customer's order.
(function () {
  'use strict';
  var common = typeof module === 'object' && module.exports;
  var clauses = common ? require('./voice-clauses.js') : window.WcwClauses;
  var local = common ? require('./local-order.js') : window.WcwLocal;
  var focus = common ? require('./voice-focus.js') : window.WcwFocus;
  var spoken = common ? require('./spoken.js') : window.WcwSpoken;
  var chatter = /^(?:你好|喂|好的?|好嘞|可以了|对的?|对吧|没错|谢谢你?|就这些|稍等一下|hello|hi|ok(?:ay)?|please|thanks?|thank you|(?:and )?that(?:['’]?s (?:it|all|everything)|['’]ll be all)(?: for (?:me|us|today))?|yes|correct|right)[！!。,.，\s?？]*$/i;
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
  // "Two fries, one small one large" is a single request. Two bare
  // conflicting sizes are not enough to infer how many of each to sell.
  var oneEachZh = /[一1]\s*(?:份|个|碗)?\s*([大小])(?:份|的|号)?[\s,，、]*(?:和\s*)?[一1]\s*(?:份|个|碗)?\s*([大小])(?:份|的|号)?$/;
  var oneEachEn = /\b(?:one|1)\s+(small|large)[\s,，]+(?:and\s+)?(?:one|1)\s+(small|large)$/i;
  var competing = /([大小])(?:的|份)[,，、\s]+([大小])(?:的|份)$/;
  function menuIndex(menu) {
    var catalog = common ? require('./voice-catalog.js') : window.WcwCatalog;
    return menu && catalog && catalog.create(menu);
  }
  function sizePair(s) {
    if (s.length > 130) return null;
    var pair = oneEachZh.exec(s) || oneEachEn.exec(s);
    return pair && pair[1].toLowerCase() !== pair[2].toLowerCase() ? pair : null;
  }
  function joinSizes(menu, index, parts) {
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var value = parts[i], next = parts[i+1], after = parts[i+2];
      if (next && value.length < 90 && !/[?？]|听不清/.test(value) &&
          !correction.test(value) && !namedTotal.test(value)) {
        var pair = sizePair(next);
        if (pair && !pair.index && sizeOptions(menu,value)) {
          value += '，' + next;
          i++;
        } else if (/^[大小]的$/.test(next)) {
          var conflict = competing.exec(value + '，' + next);
          if (after && /^[大小]的$/.test(after) && after !== next && sizeOptions(menu,value)) {
            value += '，' + next + '，' + after;
            i += 2;
          } else if (conflict && conflict[1] !== conflict[2] && sizeOptions(menu,value.slice(0,conflict.index).trim())) {
            value += '，' + next;
            i++;
          } else if (index.lookup(value + ' ' + next, true) && (!onlyDish(menu,value) ||
                     after && !count.test(after) && !index.lookup(after + ' ' + next,true))) {
            // A short name such as 鸡捞 may be ambiguous until a size is
            // known. Keep the qualifier in the same turn for normal lookup.
            value += ' ' + next.charAt(0) + '份';
            i++;
          }
        }
      }
      out.push(value);
    }
    return out;
  }
  function sizeOptions(menu, name) {
    if (!name || /[，,、。?？;；!！\n]|改|换|取消|不要|一共|总共|\b(?:change|remove|instead|without|no)\b/i.test(name)) return;
    var index = menuIndex(menu), a = onlyDish(menu, name);
    if (!a && index) {
      // A meal box and a noodle dish can share an alias. Only the latter
      // accepts a size, and both size lookups must resolve to the same ID.
      var small = index.lookup(name + ' 小份',true), large = index.lookup(name + ' 大份',true);
      if (!small || !large || !small.strong || !large.strong || small.choices.ids[0] !== large.choices.ids[0]) return;
      a = Object.assign({},small.choices.actions[small.choices.ids[0]],{opt:-1});
    }
    if (!a || a.opt >= 0 || a.en || a.zh || index && index.duplicates[a.id]) return;
    var key = a.id.split(':'), cat = menu.filter(function (c) { return c.id === key[0]; })[0];
    var opts = cat.items[+key[1]].o.map(function (o) { return o.l.split(' ')[0]; });
    if (opts.length !== 2 || opts.indexOf('小') < 0 || opts.indexOf('大') < 0) return;
    return {action:a,options:opts};
  }
  function portions(menu, input, clean) {
    if (clean.length > 130) return;
    var pair = sizePair(clean), sizes = pair || competing.exec(clean);
    if (!sizes || sizes[1] === sizes[2]) return;
    var matched = sizeOptions(menu,clean.slice(0,sizes.index).replace(/[\s,，、]+$/,''));
    if (!matched) return;
    var a = matched.action, opts = matched.options;
    // Never expand a single portion into two, change a count, or choose
    // the last size for every serving when the allocation is unclear.
    if (!pair || a.qty !== 2) return {text:input, actions:[a], unmatched:[sizes[0]]};
    var actions = [sizes[1],sizes[2]].map(function (size) {
      return {op:'add',target:-1,id:a.id,qty:1,opt:opts.indexOf(/^(?:小|small)$/i.test(size) ? '小' : '大'),zh:'',en:''};
    });
    return {text:input, actions:actions, unmatched:[]};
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
  // Strip the framing of explicit orders before punctuation splitting.
  // The queue retains the original transcript. A bare question or a list
  // under a negation must not become separate, affirmative menu requests.
  var request = /^(?:(?:hi|hello|hey|okay|ok)[,，\s]+)?(?:please\s+)?(?:(?:can|could|may) (?:i|we) (?:please )?(?:get|have|do|order|take)|(?:can|could) you (?:please )?(?:get|give) (?:me|us)|(?:let me|lemme) (?:get|have)|(?:i|we)(?:['’]ll| will) (?:take|have|get|do)|(?:i|we)(?:['’]d| would) like(?: to order)?|give me|i want)\s+/i;
  // An offer, a read-back, or a list of things to avoid may arrive without
  // a question mark. Keep even the last item under the same speech act.
  var offer = /\b(?:would you (?:like|want)|did you (?:say|want|ask for|order)|do you (?:want|need)|are you (?:getting|ordering)|what about|how about)\b/i;
  var declined = /\b(?:(?:can['’]?t|cannot|can not|shouldn['’]?t|mustn['’]?t) (?:have|eat|drink|take)|would(?:n['’]?t| not) (?:like|want)|(?:we['’]re|we are|you['’]re|you are|ran|run) out of|sold out|scratch (?!that\b|it\b)\w+)\b/i;
  function reviewList(s) {
    return offer.test(s) || declined.test(s);
  }
  var nonOrder = /\b(?:how much|how many|what(?:['’]s| is| are)|do you (?:have|sell|offer)|are you out|is there|are there|does (?:that|it|this)|available|price|cost|allerg\w*|intoleran\w*|(?:can['’]?t|cannot) eat|if|whether|or|instead|correct|right)\b/i;
  var exclusion = /^(?:(?:i|we)\s+)?(?:don['’]?t|do not|didn['’]?t|never|not|no(?! (?:salt|ice|pepper|onions?|ketchup|sauce|cheese|sugar)\b)|without|hold|cancel|remove|skip)\b/i;
  var packNumber = '(?:[1-9]\\d?|four|eight|ten|twenty[ -](?:one|three))';
  var prefixPack = new RegExp('^((?:(?:[1-9]\\d?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) orders? of )?)(?:the )?(' +
    packNumber + ')[ -]piece (?:order of )?((?:fried|steamed) (?:jumbo shrimp|shrimp|dumplings?)|crab rangoon)$','i');
  var suffixPack = new RegExp('\\b((?:fried|steamed) (?:jumbo shrimp|shrimp|dumplings?)|crab rangoon),\\s*(?:the )?(' + packNumber +
    ')(?:[ -]piece(?:s)?(?: each)?| in each)(?=[,.?!]|$)','gi');
  function englishOrder(text) {
    var s = text.trim(), head = request.exec(s);
    if (!head || nonOrder.test(s) || /[?？].*\S|\b(?:not|don['’]?t|cancel|skip|remove|change|replace)\b/i.test(s)) return s;
    var body = s.slice(head[0].length).replace(/[?？]$/, '').replace(/[,，\s]+please$/i,'').trim();
    return body && !exclusion.test(body) ? body : s;
  }
  function englishPart(s) {
    if (!/[a-z]/i.test(s) || /\b(?:diet|zero|sugar|caffeine)\b/i.test(s)) return s;
    var part = englishOrder(s).replace(/\s+please$/i,'').trim();
    if (nonOrder.test(part) || /[?？]/.test(part) || exclusion.test(part)) return part;
    // Quantities and order units stay intact. Only unwrap the articles
    // and unit words around a named dish, never an omitted size.
    return part.replace(/^(?:and )?then /i,'')
      .replace(/ and then (?=(?:an?|one|two|three|four|five|six|[1-9]\d?) )/ig,' and ')
      .replace(/^just (?=an? )/i,'')
      .replace(/^(and )?(?:an?|the) (?=[a-z0-9])/i,'$1')
      .replace(/ and (that.+)$/i,function (tail, end) {return chatter.test(end) ? '' : tail;})
      .replace(/\b(small|large) (?:french )?fry(?= and |$)/ig,'$1 fries')
      .replace(/\b(cheese ?burger|cheese ?steak)s(?= and |$)/ig,'$1')
      .replace(/^([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) (small|large) (orders? of) /i,'$1 $3 $2 ')
      .replace(/^(small|large) orders? of /i,'$1 ')
      .replace(/^(pint|quart) of (?!ice cream\b)/i,'$1 ')
      .replace(/^bottle of /i,'one bottle of ')
      .replace(/^order of /i,'')
      .replace(/\b(kids)['’] /i,'$1 ')
      .replace(/\b(combos|hoagies|platters)$/i,function (word) {return word.slice(0,-1);})
      .replace(/\bcanada dry ginger ales?$/i,'Canada Dry')
      .replace(/\bindividual (?:fried )?chicken wings?$/i,'individual wings')
      .replace(/\bwings by themselves$/i,'wings plain')
      .replace(/\b(four|4)[ -]piece (?=(?:fried )?chicken wings? platter\b)/i,'$1 pieces ')
      .replace(/^((?:(?:[1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) )?(?:lunch special|combo)) with (?=[a-z])/i,'$1 ')
      .replace(prefixPack,'$1$3 $2 pieces')
      .replace(/\b(pieces?)\.$/i,'$1');
  }
  // A separately sized order of fries can be recovered even when the other
  // product is absent from our menu. A side in a meal has no separate size.
  function separateFries(s) {
    if (!/\b(?:small|large) (?:cheese |french )?fries\b/i.test(s) ||
        nonOrder.test(s) || exclusion.test(s) || /[?？]|\b(?:not|without|with|extra|no|hold|add|change|make|platter|combo|kids|meal|cancel|remove|skip|except|don['’]?t)\b/i.test(s)) return;
    var pair = s.split(/ and /i);
    if (pair.length !== 2) return;
    var fries = /^(?:(?:a|one|two|three|four|five|six|[1-9]\d?) )?(?:small|large) (?:cheese |french )?fries$/i;
    if (fries.test(pair[1]) && /(?:burger|sandwich|wrap)s?$/i.test(pair[0]) ||
        fries.test(pair[0]) && /^(?:an?|one|two|three|four|five|six|[1-9]\d?) (?!small$|large$|of\b|with\b)/i.test(pair[1])) {
      return pair.map(englishPart);
    }
  }
  // A clipped "Sprite" sometimes arrives as "right". Only offer a choice
  // in an otherwise clear menu list. A final "right" may be a read-back.
  function possibleSprite(index, clean) {
    if (!index || clean.length > 500 || !/(?:^|[,，.。]\s*)right\s*[,，.。]/i.test(clean) || /[?？]/.test(clean)) return;
    var items = clean.split(/\s*[,，.。]\s*/), found = 0, drink = false;
    if (items.length < 4) return;
    for (var i = 0; i < items.length; i++) {
      if (/^right$/i.test(items[i])) { found++; continue; }
      var match = index.lookup(items[i],true);
      var id = match && match.strong ? match.choices.ids[0] : local.drinkId(items[i]);
      if (!id || id === 'drink:1') return;
      if (/^drink:/.test(id)) drink = true;
    }
    var sprite = found === 1 && drink && index.lookup('Sprite',true);
    return sprite && sprite.strong && sprite.choices;
  }
  function split(text, turns, menu) {
    var segments = [], multi = turns && turns.length > 1;
    var index = menuIndex(menu);
    (turns && turns.length ? turns : [{text:text,role:''}]).forEach(function (turn, turnIndex) {
      var raw = turn.text.trim(), role = turn.role;
      if (!raw) return;
      // A dot inside an address is never a dish boundary. Keep the entire
      // turn for review and out of the menu parser and pronunciation book.
      if (role === 'background' || /[@＠]/.test(raw)) {
        segments.push({text:raw, role:role, uncertain:true});
        return;
      }
      // Restrict an English question or denial to its own sentence. Keep
      // abbreviations, decimal amounts, and ordinary interrupted names intact.
      var drinkChoice = role !== 'staff' && !multi && possibleSprite(index,trimPhrase(raw));
      if (/[a-z]/i.test(raw) && (/[?？]/.test(raw) || reviewList(raw) || nonOrder.test(raw) || exclusion.test(raw) ||
          /\b(?:don['’]?t|do not|didn['’]?t|never)\b/i.test(raw))) {
        var start = 0, mark = /[?？!！。;；]|[.](?=\s)/g, stop;
        while ((stop = mark.exec(raw))) {
          if (stop[0] === '.' && /\b[a-z]$/i.test(raw.slice(start, stop.index))) continue;
          sentence(raw.slice(start,mark.lastIndex).trim(),role,turnIndex,drinkChoice);
          start = mark.lastIndex;
        }
        raw = raw.slice(start).trim();
      }
      sentence(raw,role,turnIndex,drinkChoice);
    });
    function sentence(raw,role,turnIndex,drinkChoice) {
      if (!raw) return;
      var clean = trimPhrase(raw);
      if (role && /^(?:再[，,。\s]*){2,}$/.test(clean)) {
        segments.push({text:raw, role:'background', uncertain:true});
        return;
      }
      // A comma is not a new affirmative sentence after "how much for",
      // "I'm allergic to", or "I don't want".
      if (role !== 'staff') raw = raw.replace(/\b(no|actually|sorry)[,，]\s*(?=make (?:it|that) (?:[1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)/ig,'$1 ');
      if (reviewList(raw) || !drinkChoice && /[a-z]/i.test(raw) && /[,，]/.test(raw) &&
          (nonOrder.test(raw) || exclusion.test(raw.replace(/^(?:hi|hey|hello|please|okay|ok)[,\s]+/i,'')) ||
           /\b(?:don['’]?t|do not|didn['’]?t|never)\b/i.test(raw)) &&
          !/\b(?:right|correct)[?？]$/i.test(raw)) {
        segments.push({text:raw, role:role, turn:turnIndex, reviewOnly:true, multi:!!multi});
        return;
      }
      if (role !== 'staff') {
        raw = englishOrder(raw).replace(suffixPack, '$1 $2 pieces');
        clean = trimPhrase(raw);
      }
      // A long take can include one unclear phrase between complete dishes.
      // Keep the marker with its own clause, never drop the entire recording.
      var unclear = /\[听不清\]/;
      var fixed = index && index.repair(raw);
      // The possessive in "Tso's." is a sentence end, not an initial.
      var transcript = raw.replace(/(['’]s|b-b-q)\.(?=\s+[a-z])/gi,'$1。')
        // Keep a spoken sauce list on its wings. A paused "barbecue" in
        // this list cannot independently mean another BBQ wing platter.
        .replace(/\bwings? (?:tossed )?(?:with|in) (?:[a-z-]+,\s*){1,4}(?:and )?[a-z-]+ sauces?\b/ig,
          function (list) {return list.replace(/,\s*/g,' ');});
      var pieces = fixed ? [fixed] : !unclear.test(raw) && (correction.test(clean) || namedTotal.test(clean)) ? [clean] : clauses.split(transcript);
      if (index && pieces.length > 1) pieces = index.join(joinSizes(menu,index,pieces));
      pieces.forEach(function (s,i) {
        if (drinkChoice && /^right$/i.test(s)) {
          segments.push({text:s, role:role, turn:turnIndex, reviewOnly:true, choices:drinkChoice});
          return;
        }
        if (unclear.test(s)) {
          segments.push({text:s, role:role, uncertain:true});
          return;
        }
        if (role !== 'staff') s = englishPart(s);
        if (/\bwings (?:tossed )?(?:with|in) .*\bsauces?\b/i.test(s) && !count.test(s) &&
            !/\b(?:order|platter|kids|combo)\b/i.test(s)) {
          segments.push({text:s, role:role, turn:turnIndex, reviewOnly:true, multi:!!multi});
          return;
        }
        if (/[a-z]/i.test(s) && /[?？]$/.test(s) && !chatter.test(s) &&
            !/\b(?:right|correct)[?？]$|^(?:can|could|would) you (?:make|change|switch|remove)\b/i.test(s)) {
          segments.push({text:s, role:role, turn:turnIndex, multi:!!multi, reviewOnly:true});
          return;
        }
        var tail = s.replace(/^and\s+/i,'');
        var separate = !!(index && i && tail !== s && (index.lookup(tail,true) ||
          /^(?:baby|jumbo) shrimps?$/i.test(tail)));
        if (separate) s = tail;
        var order = index && !suggestion(s) && (index.list(s) || role !== 'staff' && separateFries(s));
        (order || [s]).forEach(function (phrase,n) {
          var part = {text:phrase, role:role, chatter:chatter.test(phrase), multi:!!multi, turn:turnIndex};
          if (separate || n) part.newDish = true;
          segments.push(part);
        });
      });
    }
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
    var amount = /^(?:(?:actually|sorry|no)[,，\s]+)?(?:make (?:it|that)|change (?:it|that) to) ([1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?: (?:of (?:those|them)|in total|total))?$/i.exec(clean);
    if (amount) {
      if (!ctx.canRecount) return {text:input, actions:[], unmatched:[input]};
      var number = Number(amount[1]) || 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(amount[1].toLowerCase());
      var current = ctx.lines[ctx.focus];
      return {text:input, actions:[], unmatched:[], recount:{target:ctx.focus, id:current.id, qty:number, opt:-1, old:current.n}};
    }
    var one = /^(?:the )?(large|small) one$/i.exec(clean);
    if (one) {
      if (!ctx.canRecount || !ctx.lines[ctx.focus].pending || ctx.lines[ctx.focus].n !== 1)
        return {text:input, actions:[], unmatched:[input]};
      return focus.parse(menu,ctx.lines,ctx.focus,one[1]);
    }
    var pair = portions(menu,input,clean);
    if (pair) return pair;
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
        if (!ctx.lines.length && !ctx.blocked && !ctx.sodas && /^just /i.test(clean))
          return {text:input, actions:[dish], unmatched:[]};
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
