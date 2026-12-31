// Spoken-name retrieval. Suggestions are never commands and never contain
// a price. The register decides what options are compatible with a tap.
(function () {
  'use strict';
  var common = typeof module === 'object' && module.exports;
  var Catalog = common ? require('./voice-catalog.js') : window.WcwCatalog;
  var English = common ? require('./fuzzy-en.js') : window.WcwFuzzyEn;
  var Chinese = common ? require('./fuzzy-zh.js') : window.WcwFuzzyZh;
  var Mixed = common ? require('./fuzzy-mixed.js') : window.WcwFuzzyMixed;
  var unsafe = /[@:?？!！,，、；;。\r\n/<>]|[不没換换删撤退取消别免少忌]|(?:无|無)(?!骨)|过敏|另外|分开|不要|不要了|刚才|那个|改成?|再说|刚刚|号码|地址|电话|手机|订单号|顾客|先生|小姐|女士|密码|应该|上一个|[多另]放|一半|[半各]份|零糖|去冰|加冰|少冰|(?:胡椒|番茄|茄汁|调料|酱油|卡真|盐|加辣)|\b(?:zero|half|no|don't|not|none|without|never|except|instead|cancel|wrong|remove|erase|change|replace|hold|reduce|less|extra|diet|sugar[ -]?free|allerg\w*|salt|pepper(?! steak)|ketchup|cajun|the other|last|address|delivery|phone|customer|call|number|password|order id|same|modify|anything|hello|thanks|sorry|ignore|forget)\b/i;
  var standalone = /^(?:鸡|牛|虾|芝士|cheese|ice|four|soda|汽水|fried|small|large|side|sauce|garlic|hot|spicy|plain|with|cola|大份?|小份?|套餐|午餐|餐盒|拼盘|调料|加料|加|少|好的|谢谢|那个|嗯)$/i;
  function create(menu,book) {
    if (!Catalog || !English || !Chinese || !Mixed) return null;
    var index = Catalog.create(menu), en = English.create(menu), zh = Chinese.create(menu);
    function term(input) {
      if (!input || input.length > 86) return;
      input = input.replace(/((?:白|鸡|虾|牛|猪肉)饭)配[支之芝治紙纸知]$/,'$1配汁')
        .replace(/\bpepper sta(?:k|ke)\b/i,'pepper steak');
      if (unsafe.test(input) || /去掉|名字|客人叫|手机号|蕃茄|酱汁另放|[吗嗎]|[百千半]|单独放|过敏|健怡|谢谢|\b(?:name|ask for|skip|delete|take off|scratch|never mind|price|how much|how many|i said|what|free|cannot|changed|hundred|thousand|catsup|catch up|ketch up|dip|on side|chili oil|soy sauce)\b/i.test(input) ||
          /^(?:[-+.]|0|\d{3}|\d+\.\d|[零负半])|\d{3}|[加配](?!(?:拿|坡|汁))|\b(?:plus|also|or|on the side)\b/i.test(input)) return;
      var text = input.trim().replace(/儿$/,'').replace(/(?:套参|套惨)$/,'套餐').replace(/(?:餐和|餐核|饭盒|盒饭)$/,'餐盒')
        .replace(/\bplat[ae]r$/i,'platter')
        .replace(/^(单只|散点)\s*(?:积翅|鸡赤|chicken wings?)$/i,'单只鸡翅');
      var p = index.readPart(text);
      if (!p || !p.raw || (!p.group && standalone.test(p.raw)) || !p.term || /[三四](?!样|季|川)/.test(p.raw) ||
          /(?:[0-9]|\b(?:two|three|five|six|seven|eight|nine|ten|twenty)\b|[一二两五六七八九十])/.test(p.raw) ||
          /^(?:and|with|for|of|the|are|what|is|here|more|can|that's|on)\b/i.test(p.raw)) return;
      return p;
    }
    function suggest(text,ideas) {
      var p = term(text);
      if (!p) return null;
      var ids = [], actions = Object.create(null), scores = Object.create(null);
      function offer(id,score) {
        if (typeof id !== 'string' || !/^[a-z]+:\d+$/.test(id)) return;
        var a = index.proposal(id,p);
        if (!a || !a.id || !book.item(a.id)) return;
        if (!actions[id]) ids.push(id);
        actions[id] = a;
        scores[id] = Math.max(scores[id] || 0,score);
      }
      function lookup(s,mixed) {
        var hit = index.lookup(s,true);
        if (hit) hit.choices.ids.forEach(function (id) { offer(id,mixed ? 0.99 : 1); });
        if (hit && !mixed) return;
        var ranked = zh.rank(s);
        if (!/[\u3400-\u9fff]/.test(s)) {
          var qualifier = /^(kids|combo|lunch)$/.test(p.group) ? p.group + ' ' : '';
          ranked = ranked.concat(en.rank(qualifier + s));
        }
        ranked.forEach(function (r) { if (r.score >= 0.70) offer(r.id,r.score); });
      }
      var variants = Mixed.variants(p.raw);
      variants.forEach(function (s) { lookup(s,true); });
      lookup(p.raw,false);
      if (p.group) {
        var exact = index.lookup(text,true);
        if (exact) exact.choices.ids.forEach(function (id) { offer(id,1); });
      }
      var matched = ids.length > 0;
      (ideas || []).slice(0,5).forEach(function (id,i) {
        // AI can suggest an unindexed pronunciation, but can never create a
        // menu id or make a suggestion billable. Keep independently supported
        // guesses ahead of unsupported guesses.
        if (matched && !scores[id]) return;
        offer(id,(scores[id] ? 1.1 : 0.68) - i * 0.01);
      });
      if (!ids.length) return null;
      ids.sort(function (a,b) {return scores[b]-scores[a];});
      return {ids:ids.slice(0,8),qty:p.qty,size:p.size,actions:actions,name:'',fuzzy:true};
    }
    // Keep a clearly spoken size and count when "薯条" sounded like "水饺".
    // This is always a question, never an alias for actual dumplings.
    function heardFries(input) {
      var m = /^((?:(?:[1-9]\d?|[一二两三四五六七八九十]{1,3})\s*(?:份|个)?\s*)?[大小](?:份|号|的)?\s*)(?:水饺|水餃|水脚|睡觉)\s*[,，]?\s*(?:加|配|with|add)\s*(?:芝士|起司|奶酪|cheese)$/i.exec(input);
      if (!m) return;
      var hit = index.lookup(m[1] + '芝士薯条',true);
      var c = hit && hit.choices, a = c && c.actions['app:8'];
      if (!a || c.ids.length !== 1 || !c.size || a.opt < 0 || a.qty < 1 || a.qty > 99) return;
      c.fuzzy = true;
      c.name = '';
      return question(input,c);
    }
    function hints(text) {
      var cleaned = text.trim(), x = book.extract(cleaned);
      if (x) {
        var corrected = book.list().filter(function (r) { return r.ready && r.alias === x.alias; });
        if (corrected.length) return [corrected[0].id];
      }
      var c = suggest(cleaned);
      return c ? c.ids : [];
    }
    function question(text,c) {
      var result = {text:text,actions:[],unmatched:[text],nameMatch:true};
      if (c) result.nameChoices = c;
      return result;
    }
    // A pause can leave a size after a phonetic candidate ("鸡老面。小的").
    // Narrow that question, never apply the size to a different ticket line.
    function qualify(input,previous) {
      if (!previous || !previous.unsized) return;
      var m = /^(?:(?:那个|那份)?(?:改成?|换成?|要)?\s*([大小])(?:份|号|碗)?的?|(?:make (?:it|that) )?(small|large)(?: size)?)$/i.exec(input);
      if (!m) return;
      var p = term(previous.text);
      if (!p || p.size || p.qty !== previous.qty) return;
      p.size = m[1] || (/^small$/i.test(m[2]) ? '小' : '大');
      var c = {ids:[],qty:p.qty,size:p.size,actions:{},name:'',fuzzy:true};
      previous.unsized.forEach(function (id) {
        var a = index.proposal(id,p);
        if (!a || a.opt < 0 || a.qty !== p.qty || a.zh || a.en) return;
        c.ids.push(id);
        c.actions[id] = a;
      });
      if (!c.ids.length) return;
      var result = question(previous.text + '，' + input,c);
      result.joinedKey = previous.key;
      return result;
    }
    function ranked(match,cloud) {
      var c = match && match.nameChoices;
      if (!c || !cloud) return match;
      var ids = cloud.actions.map(function (a) {return a.id;}).concat(cloud.ideas);
      var first = [];
      ids.forEach(function (id) {
        if (c.ids.indexOf(id) !== -1 && first.indexOf(id) === -1) first.push(id);
      });
      c.ids = first.concat(c.ids.filter(function (id) { return first.indexOf(id) === -1; }));
      if (first.length) c.suggested = first[0];
      return match;
    }
    function resolve(text,cloud,known) {
      var suggestions = cloud ? cloud.ideas : [];
      var ai = cloud && cloud.actions || [];
      var clear = known && !known.unmatched.length && known.actions.length;
      if (clear) {
        if (ai.length && !cloud.unmatched.length) {
          var agree = ai.length === known.actions.length && ai.every(function (a,i) {
            var other = known.actions[i];
            return a.op === 'add' && a.id === other.id && a.qty === other.qty && a.opt === other.opt;
          });
          // Preserve explicit register notes. Do not teach aliases from
          // unconfirmed additions or from a translated modifier.
          if (agree && !known.actions.some(function (a) {return a.zh || a.en;}) &&
              !ai.some(function (a) {return a.zh || a.en;})) return cloud;
          if (known.actions.length === 1 && ai.length === 1 && ai[0].op === 'add' &&
              ai[0].id !== known.actions[0].id && !unsafe.test(text)) {
            var literal = index.lookup(text,true);
            if (literal && literal.strong && literal.choices.ids[0] === known.actions[0].id &&
                book.item(known.actions[0].id).zh === literal.part.raw) return known;
            var conflict = suggest(text,[known.actions[0].id,ai[0].id]);
            if (conflict) return question(text,conflict);
          }
        }
        return known;
      }
      if (!cloud || !ai.length) return question(text,suggest(text,suggestions));
      // When the model proposes a dish for an approximate or novel short
      // name, require an explicit choice. Never turn "no X" into X.
      if (ai.some(function (a) { return a.op === 'add'; }) &&
          /(?:^|\s)(?:no|not|without|don't|hold|cancel|remove|change|replace|make it)\b|^(?:不要|不加|免|取消|删|改|去掉|换|不要了|退)|过敏|allerg\w*|@|\d{4}|^[-+0.]|电话|地址|密码|\b(?:address|phone|customer|delivery|email|zero)\b/i.test(text) &&
          !ai.every(function (a) {return a.op !== 'add' || a.zh && a.en; })) return question(text);
      if (ai.length === 1 && ai[0].op === 'add' && !ai[0].zh && !ai[0].en) {
        var a = ai[0], c = suggest(text,[a.id].concat(suggestions));
        if (!c) return question(text);
        var proposed = c.actions[a.id];
        if (proposed && proposed.qty === a.qty && proposed.opt === a.opt && !cloud.unmatched.length) {
          // A bilingual name can be exact even when neither language
          // is contiguous. Accept it only on agreement about the full row.
          var translations = Mixed.variants(index.readPart(text).raw);
          if (translations.length && c.ids.length === 1 && translations.some(function (s) {
            var hit = index.lookup(s,true);
            return hit && hit.choices.ids.indexOf(a.id) >= 0;
          })) return cloud;
        }
        return question(text,c);
      }
      return cloud;
    }
    return {suggest:suggest,hints:hints,ranked:ranked,resolve:resolve,question:question,heardFries:heardFries,qualify:qualify};
  }
  var api = {create:create};
  if (common) module.exports = api;
  else window.WcwMatch = api;
})();
