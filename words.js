// Shared by the register and the Worker. Match short dish aliases only.
(function () {
  'use strict';
  var storageKey = 'wcw-words-v1';
  var digits = '零一二三四五六七八九';
  var english = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
  var parser = typeof module === 'object' && module.exports ? require('./local-order.js') : window.WcwLocal;
  var chineseCount = '[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两]';
  var englishCount = english.join('|') + '|an?';
  var spokenNumber = new RegExp('\\b(?:' + english.join('|') +
    '|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\\b', 'i');
  var genericDrink = /^(?:饮料|汽水|柠檬水|drinks?|softdrinks?|sodas?|lemonades?)$/;
  // Keep the register's vocabulary guard independent of the spoken soda
  // parser. A tablet may load these scripts from different cache revisions.
  var sodaZh = /^(?:[汽气氣]水(?:[儿兒]|[饮飲][料品])?|碳酸(?:[饮飲][料品]|[汽气氣]水|水)|[软軟][饮飲][料品]?|[苏蘇梳]打(?:[汽气氣]?水)?|[汽气氣]泡水)$/;
  var sodaEn = /^(?:(?:club|fountain)?sodas?(?:pops?|waters?)?|pops?|(?:soft|carbonated|fountain|fizzy|sparkling)(?:drinks?|beverages?))$/;
  var sodaOrder = /再[来來加要]|再?[给給帮幫]我|麻[烦煩]|[我还還]要|加上?|[请請来來]|[一二两兩三四五六七八九十]{0,3}[个個]|another|more|giveme|iwant|illhave|idlike|please|add|plus/g;
  var sodaExtrasZh = /(?:[大小中][号號]?|普通|冰[镇鎮]|常[温溫]|[冷凉涼热熱]|(?:不要|[去免少多有无無半]放?)?冰[块塊]?|[无無少低零]糖|零[度卡]|健怡|(?:[橙橘]子?|香草|[樱櫻]桃)味?)的?/g;
  var sodaExtrasEn = /small|medium|large|regular|normal|diet|sugarfree|sugarless|nosugar|zero(?:sugar)?|orange|vanilla|cherry|cold|chilled|(?:with)?(?:out|no|less|light|extra|easy|little)?iced?/g;
  var countPrefix = new RegExp('^(\\d+|' + chineseCount + '|(?:' + englishCount + ')\\b)\\s*' +
    '(?:[份个碗杯听]|[瓶罐](?!装)|(?:bottles?|cans?|cups?)(?:\\s+of)?\\b|orders?\\s+of\\b|(?=[大小]|[瓶罐]装))\\s*' +
    '|^(\\d+|' + englishCount + ')\\s+', 'i');
  function key(value) { return value.toLowerCase().replace(/[\s'-]/g, ''); }
  function genericSoda(value) {
    if (!value) return false;
    // Only a whole category after removing request and ice modifiers.
    // "Popcorn Chicken" and an explicit brand must keep their own meaning.
    var name = key(value).replace(sodaOrder, '').replace(sodaExtrasZh, '').replace(sodaExtrasEn, '');
    return (sodaZh.test(name) || sodaEn.test(name)) && !parser.drinkId(value);
  }
  function quantity(s) {
    if (/^an?$/i.test(s)) return 1;
    var i = english.indexOf(s.toLowerCase());
    if (i >= 0) return i;
    if (/^\d+$/.test(s)) return Number(s);
    var halves = s.replace('两', '二').split('十');
    return halves.length === 2 ? (digits.indexOf(halves[0]) || 1) * 10 + digits.indexOf(halves[1]) : digits.indexOf(halves[0]);
  }
  function safe(value) {
    if (typeof value !== 'string' || !/^[a-z\u3400-\u9fff][a-z\u3400-\u9fff '-]*$/i.test(value)) return false;
    if (value !== value.trim() || /[\r\n]/.test(value) || /^(?:[七分]five|(?:芝士)?薯条)$/i.test(key(value))) return false;
    if (/^[零一二两三四五六七八九十]|[盐醬酱]|胡椒|卡真|卡津|茄汁|番茄|蕃茄|西红柿|salt|pepper|ketch(?:u|a)p|catsup|cajun/i.test(key(value))) return false;
    if (value.length > 24 || key(value).length < 2 || value.split(/\s+/).length > 3) return false;
    if (value.replace(/[^\u3400-\u9fff]/g, '').length > 8) return false;
    // Reject units and joined orders on both the device and the Worker.
    // A complete drink (e.g. Pepsi Cola) may itself contain another drink name.
    if (/[瓶罐听杯]|[少多去免无要]冰|[零一二两三四五六七八九十]$|^an?(?:\s|$)|\b(?:bottles?|bottled|cans?|canned|cups?|of|plus|or)\b/i.test(value)) return false;
    if (genericDrink.test(key(value))) return false;
    if (parser.hasDrinkPart(value) && !parser.drinkId(value)) return false;
    // Reject contact details, spoken numbers, instructions, sides and customizations.
    if (/(?:电话|手机|地址|姓名|名字|密码|客人|先生|小姐|女士|我叫|取餐|取货|自取|外送|[给送留]|\b(?:phone|address|name|email|customer|call|delivery|passcode|for|pickup|at|from|to)\b)/i.test(value)) return false;
    if (/(?:不要|不放|少放|不辣|少油|少盐|免葱|免辣|不加|另放|多放|去掉|少辣|特辣|微辣|过敏|忌口|另外|备注|取消|删除|换成|改成|再来|再要|然后|还有|一共|[只份碗配和带搭跟加]|[零一二三四五六七八九十两]{2})/.test(value)) return false;
    return !spokenNumber.test(value) && !/\b(?:orders?|pieces?|and|with|without|extra|less|mild|no|not|light|side|plain|please|cancel|remove|change|allergy|allergic)\b/i.test(value);
  }

  // Filter new learning separately from safe(), which also validates existing
  // shared rows, offline changes and deletion requests from older registers.
  function candidate(value) {
    if (!safe(value) || genericSoda(value)) return false;
    var s = key(value);
    // A phone read-back can fit the length limit even with the dish attached.
    if (/[吗嗎吧呢]$|[你您]好|哈[喽啰囉]|稍[等候]|等一?下|等[会會]|[谢謝]{2}|再[见見]|抱歉|不好意思|[劳勞][驾駕]|^[问問]|[请請][问問說说]/.test(s)) return false;
    if (/[对對](?:不[对對]|不起|的|了|[吗嗎吧])|[没沒][错錯]|好[的嘞了呀啊]|是(?:的|不是|[这這][样樣])|可以|行不行|就[这這]|[还還]有|[什甚][么麼]/.test(s)) return false;
    if (/[改换換]|不是|不[对對]|[错錯]了|[说說][错錯]|[还還]是|算了|是[说說]|我的意思|[确確][认認]|重[复複来來]|再[说說念]|一遍/.test(s)) return false;
    if (/^(?:[喂嗯哼哦噢啊哎好行是对對]+|收到|明白|知道了|[没沒](?:了|有|事|[问問][题題]))$/.test(s)) return false;
    if (/\b(?:hi|hey|hello|bye|thanks?|ok(?:ay)?|yes|yeah|yep|yup|right|correct|sure|wait|hold|sorry|repeat|again|actually|instead|wrong|pardon|uh+|um+|hmm+)\b/i.test(value)) return false;
    if (/thankyou|good(?:morning|afternoon|evening|bye)|howareyou|alright|gotit|soundsgood|holdon|hangon|goahead|justamoment|anythingelse|thats(?:it|all)/.test(s)) return false;
    if (/(?:i|you)(?:mean|said)|nevermind|scratchthat|makethat|excuseme/.test(s)) return false;
    // Ignore spacing, case and size in echoes. Keep short single words like
    // 可可, Coco and Bonbon, even though their syllables repeat.
    if ((s.length > 6 || /[^a-z]/i.test(value)) && /^(?:[大小]|large|small)?(.{2,})(?:[大小]|large|small)?\1+$/.test(s)) return false;
    return true;
  }

  function extract(text) {
    if (typeof text !== 'string' || /[\r\n]/.test(text)) return null;
    var value = text.trim().replace(/[。！.!]+$/, '').trim();
    value = value.replace(/^(?:请|帮我|给我|我要|再来|再加|再要|还有|然后|来|加(?=\s*[\d一二两三四五六七八九十]+\s*[份个碗杯听瓶罐])|please\s+|add\s+|i(?:'|’)d like\s+)+/i, '').trim();
    var n = 1, size = '';
    var count = countPrefix.exec(value);
    if (count) {
      n = quantity(count[1] || count[2]);
      if (n < 1 || n > 99) return null;
      value = value.slice(count[0].length).trim();
    }
    var spec = /^(大|小)(?:份|碗|号|的)?\s*|^(large|small|pint|quart)\s+|\s*(大|小)(?:份|碗|号|的)$|\s+(large|small|pint|quart)$/i.exec(value);
    if (spec) {
      size = /^(?:大|large|quart)/i.test(spec[0].trim()) ? '大' : '小';
      value = value.replace(spec[0], '').trim();
    }
    value = value.replace(/\s+/g, ' ').replace(/(?:谢谢|\s+please)$/i,'').trim();
    // 水 can anchor a list, and “two lemonades” can still be corrected for
    // this order. Neither can be saved as a new name.
    if (!parser.drinkId(value) && !genericDrink.test(key(value)) && !candidate(value)) {
      // A following measure (汽水两个) is not a name. Use the parser's
      // count when available, otherwise leave that phrase unassigned.
      if (!genericSoda(value) || /[个個]/.test(value)) {
        var request = parser.soda && parser.soda(text);
        if (!request) return null;
        return {alias:'汽水', qty:request.qty, size:''};
      }
    }
    return {alias:value, qty:n, size:size};
  }

  function create(menu, local, storage, options) {
    var items = Object.create(null), official = Object.create(null);
    // A signed-in register only reads the current session's cloud snapshot.
    // Older devices can import their pre-sync vocabulary once, separately.
    var cloud = options && options.cloud;
    var memory = cloud ? [] : null;
    menu.forEach(function (category) {
      category.items.forEach(function (dish, i) {
        items[category.id + ':' + i] = dish;
        official[key(dish.zh)] = official[key(dish.en)] = true;
      });
    });
    function list() { return memory ? memory.slice() : legacy(); }
    function legacy() {
      try {
        var rows = JSON.parse(storage.getItem(storageKey));
        if (Array.isArray(rows)) return rows.filter(function (r) {
          var item = r && items[r.id];
          return item && item.zh === r.zh && item.en === r.en && safe(r.alias) && typeof r.ready === 'boolean';
        });
      } catch (e) {}
      return [];
    }
    function write(rows) {
      if (cloud) { memory = rows.slice(); return true; }
      try {
        if (rows.length) storage.setItem(storageKey, JSON.stringify(rows));
        else storage.removeItem(storageKey);
        memory = null;
        return true;
      } catch (e) { memory = rows.slice(); return false; }
    }
    function replace(rows) {
      var clean = [];
      rows.forEach(function (r) {
        var item = r && items[r.id];
        if (item && safe(r.alias) && typeof r.ready === 'boolean') {
          clean.push({alias:r.alias, id:r.id, zh:item.zh, en:item.en, ready:r.ready});
        }
      });
      return write(clean);
    }
    function forget(alias) {
      return write(list().filter(function (r) { return key(r.alias) !== key(alias); }));
    }
    function learnable(alias, corrected) {
      return candidate(alias) && local.fries(alias) === alias && (corrected || (!official[key(alias)] && !local.drinkId(alias)));
    }
    // For a list, associate a correction with a short phrase only when the
    // other dishes anchor its position. Split portions, sides and edits opt out.
    function parts(text, actions) {
      // A single model row can also collapse several repeated items. Require
      // the same unambiguous quantity and operation as for a list.
      if (typeof text !== 'string' || /[？?]/.test(text)) return [];
      var raw = actions.length === 1 ? [text] : text.split(/[，,、。；;！!\n]+|\band\b|和/gi).filter(function (s) { return s.trim(); });
      if (!actions.length || raw.length !== actions.length) return [];
      var uncertain = 0, result = [], seen = Object.create(null);
      for (var i=0; i<actions.length; i++) {
        var a = actions[i], part = extract(raw[i]);
        if (!part || a.op !== 'add' || a.qty !== part.qty || a.zh || a.en || seen[key(part.alias)]) return [];
        seen[key(part.alias)] = true;
        var dish = items[a.id];
        if (!dish) return [];
        if (key(dish.zh) !== key(part.alias) && key(dish.en) !== key(part.alias) && local.drinkId(part.alias) !== a.id) uncertain++;
        result.push(part);
      }
      return uncertain <= 1 ? result : [];
    }
    function learn(alias, id, corrected) {
      var item = items[id];
      if (!item || !learnable(alias, corrected)) return false;
      var rows = list(), prev;
      rows = rows.filter(function (r) {
        if (key(r.alias) !== key(alias)) return true;
        prev = r;
        return false;
      });
      // A guess cannot replace a confirmed correction. Two independent confirmations
      // are needed for an inferred alias, one staff correction takes effect at once.
      if (!corrected && prev && prev.ready) return true;
      rows.unshift({alias:alias, id:id, zh:item.zh, en:item.en, ready:!!(corrected || (prev && prev.id === id))});
      return write(rows);
    }
    function action(part, id) {
      var dish = items[id], opt = dish.o.length === 1 ? 0 : -1;
      if (part.size && dish.o.length > 1) {
        for (var i=0; i<dish.o.length; i++) {
          if (dish.o[i].l.split(' ')[0] === part.size) opt=i;
        }
      }
      return {op:'add', target:-1, id:id, opt:opt, qty:part.qty, zh:'', en:''};
    }
    function resolve(text, lines) {
      // Older stores may already have a mapping like “soda pop” → Coke.
      // Leave it visible, syncable and removable, but never assume its brand.
      var rows = list().filter(function (r) { return r.ready && !genericSoda(r.alias); });
      var builtIn = local.fries(text);
      if (!rows.length && builtIn === text) return null;
      var dictionary = {rows:rows, item:function (id) { return items[id]; }, matched:false};
      var result = local.parse(menu, lines, text, dictionary);
      return dictionary.matched || builtIn !== text ? result : null;
    }
    return {list:list, legacy:cloud ? legacy : null, replace:replace, learn:learn, forget:forget, resolve:resolve, extract:extract, parts:parts, action:action,
      learnable:learnable, item:function (id) { return items[id]; }};
  }
  var api = {create:create, extract:extract, key:key, safe:safe};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwWords = api;
})();
