// Short menu names. A search result is not an order. Only explicit short
// forms with one menu meaning may go straight to the review list.
(function () {
  'use strict';
  var local = typeof module === 'object' && module.exports ? require('./local-order.js') : window.WcwLocal;
  var catalog = typeof module === 'object' && module.exports ? require('./voice-catalog.js') : window.WcwCatalog;
  var search = typeof module === 'object' && module.exports ? require('./voice-match.js') : window.WcwMatch;
  var skewer = /\b(?:terri?yaki|teri ?yaki|teryaki|tayaki|taiyaki|teyaki)\b|照[烧燒]/i;
  var pieces = /(?:\b(?:pieces?|bottles?|cups?|cans?)\b|[瓶罐听只杯颗])/i;
  var modifiers = /^(?:salt|pepper|ketchup|ice|cheese|sauce|fried|plain|with|without|combo|lunch|large|small|hot|extra|side|spicy|sour|fresh|sweet|soda|辣酱|番茄|胡椒|芝士|套餐|午餐|单点|拼盘|加料|不要|配菜|去冰)$/i;

  function english(s) {
    return s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/['’]s\b/g, '')
      .replace(/\b(?:w|with|the|a|on)\b|[.&-]/g, ' ')
      .replace(/\b(wing|dumpling|roll|stick|shrimp|noodle|nugget|rib|tip|finger|scallop)s\b/g, '$1')
      .replace(/\s+/g, ' ').trim();
  }

  function create(menu, book) {
    var index = catalog && catalog.create(menu);
    var rows = [], skewers = {};
    menu.forEach(function (cat) {
      cat.items.forEach(function (item, i) {
        var id = cat.id + ':' + i;
        if (item.zh === '小虾串' && /Baby Shrimp/i.test(item.en)) skewers.baby = id;
        if (item.zh === '大虾串' && /Jumbo Shrimp/i.test(item.en)) skewers.jumbo = id;
        if (item.zh === '鸡串' && /Teriyaki Chicken/i.test(item.en)) skewers.chicken = id;
        if (item.zh === '鸡串' && cat.id === 'app') skewers.stick = id;
        // Never turn part of a beverage, a fixed children's meal, or an
        // ingredient in a combined lunch listing into a separate dish.
        if (/^(?:drink|kids)$/.test(cat.id) || /：|混口味/.test(item.zh)) return;
        rows.push({id:id, zh:item.zh.replace(/（.*?）/g,''), en:english(item.en), order:rows.length});
      });
    });

    function find(part) {
      var name = part.alias, zh = /^[\u3400-\u9fff]{2,10}$/.test(name);
      if (!zh && !/^[a-z][a-z'’ -]{2,36}$/i.test(name)) return [];
      var term = zh ? name.replace(/芥蓝/g,'芥兰') : english(name);
      if (modifiers.test(term) || !zh && term.length < 3) return [];
      var matches = [];
      rows.forEach(function (row) {
        var full = zh ? row.zh : row.en;
        // Match consecutive words, allowing just the last word to be
        // incomplete. "ham" is not a match in the middle of another word.
        var start = zh ? full.indexOf(term) : (' ' + full).indexOf(' ' + term);
        if (start < 0 || part.size && (book.item(row.id).o.length === 1 || book.action(part,row.id).opt < 0)) return;
        var score = full === term ? 0 : start === 0 ? 1 : 2;
        matches.push({id:row.id, score:score, length:full.length, order:row.order});
      });
      matches.sort(function (a,b) { return a.score-b.score || a.length-b.length || a.order-b.order; });
      return matches.map(function (m) { return m.id; });
    }

    // "Ten onion" followed by "rings" is one ten-piece serving. Recheck
    // the original wording through the same parser used for unbroken names.
    function complete(first, last) {
      var zh = /^[\u3400-\u9fff]+$/.test(first + last);
      var candidate = zh ? first + last : english(first + ' ' + last);
      if (!zh && candidate !== first + ' ' + last) return [];
      return rows.filter(function (r) {
        return candidate === (zh ? r.zh : r.en);
      }).map(function (r) { return r.id; });
    }

    function choice(part,id) {
      if (part.actions && part.actions[id]) return Object.assign({},part.actions[id]);
      var dish = book.item(id), a = book.action(part,id);
      if (part.size && (dish.o.length === 1 || a.opt < 0)) return null;
      var pack = /\s+\((\d{1,2})\)$/.exec(dish.en);
      if (pack && !part.servings && part.qty > 1) {
        if (part.qty !== Number(pack[1])) return null;
        a.qty = 1;
      }
      return a;
    }

    function shortName(text, previous) {
      // Only one simple dish phrase. Do not take a substring out of a
      // request to remove an item, choose a side, or split portions.
      if (!text || text.length > 80 || pieces.test(text) ||
          /[?？!！,，、。;；\r\n]|不要|不加|改成?|换成?|取消|删除|[配带]|(?:^|\s)(?:no|not|without|with|and|or|change|instead|remove|cancel|side|extra)\b/i.test(text)) return null;
      var raw = text.toLowerCase().trim();
      var heard = /海阿给被冰$/.test(raw);
      // Work with a temporary menu term only. Never turn a phonetic guess
      // into an alias, and never relax the shared dictionary's privacy rules.
      var value = raw.replace(/海阿给被冰$/, 'teriyaki baby')
        .replace(/(\d|[一二两三四五六七八九十])串(?=\s*(?:大虾串|小虾串|虾串|鸡串|baby shrimp|teriyaki|tayaki))/i, '$1份')
        .replace(/(?:照[烧燒])?小[虾蝦]串$/, 'baby shrimp')
        .replace(/(?:照[烧燒])?大[虾蝦]串$/, 'teriyaki jumbo shrimp')
        .replace(/小虾$/, 'baby').replace(/大虾$/, 'jumbo shrimp')
        .replace(/(?:on\s+(?:(?:a|the)\s+)?sticks?|skewers?)$/i, 'stick')
        .replace(skewer,'teriyaki ')
        .replace(/(teriyaki\s+(?:jumbo|baby)\s+shrimps?)\s+stick$/, '$1')
        .replace(/\s+/g, ' ').trim()
        .replace(/^(?:can i (?:get|have)|i want|give me)\s+/i,'');
      var part = book.extract(value);
      if (!part) return null;
      var alias = part.alias, joined = false, ids, direct, next;
      var prefix = previous && previous.name;
      var tail = /^(?:baby|jumbo) shrimps? (?:on (?:(?:a|the) )?sticks?|skewers?)$/.test(raw);
      if (prefix && !heard && !part.size && (raw === alias || tail)) {
        // Adjacent unfinished words only. A new quantity, a new dish, or
        // an explicit "another" must remain independent.
        if (prefix === 'teriyaki' && /^(?:(?:baby|jumbo)(?: shrimps?(?: stick)?)?|shrimps?|chicken)$/.test(alias) ||
            /^(?:teriyaki )?(?:baby|jumbo)$/.test(prefix) && /^shrimps?$/.test(alias)) {
          alias = prefix + ' ' + alias;
          joined = true;
        } else {
          var exact = complete(prefix,alias);
          if (exact.length) {
            var full = local.parse(menu,[],previous.text + ' ' + text);
            var found = full.actions[0];
            if (!full.unmatched.length && full.actions.length === 1 && found.op === 'add' &&
                exact.indexOf(found.id) >= 0 && (!previous.size || found.opt >= 0)) {
              return {text:text,actions:[found],unmatched:[],nameMatch:true,joinedKey:previous.key};
            }
            if (exact.length > 1) { ids = exact; joined = true; }
          }
        }
        if (joined) { part.qty = previous.qty; part.size = previous.size; }
      }
      var name = alias.replace(/shrimps\b/g,'shrimp');
      if (!part.size && !ids && !direct) {
        var s = skewers;
        if (name === 'teriyaki') {
          ids = [s.baby,s.jumbo,s.chicken];
          next = name;
        } else if (/^(?:teriyaki )?baby shrimp(?: stick)?$/.test(name)) {
          direct = s.baby;
        } else if (/^(?:teriyaki jumbo shrimp(?: stick)?|jumbo shrimp stick)$/.test(name)) {
          direct = s.jumbo;
        } else if (/^(?:teriyaki (?:鸡|鸡串|chicken)|chicken teriyaki)$/.test(name)) {
          direct = s.chicken;
        } else if (name === 'chicken stick') {
          direct = s.stick;
        } else if (/^(?:teriyaki )?(?:baby|jumbo)$/.test(name)) {
          ids = [/baby$/.test(name) ? s.baby : s.jumbo];
          if (!heard) next = name;
        } else if (/^(?:teriyaki (?:shrimp|虾)|(?:teriyaki )?虾串|shrimp stick)$/.test(name)) {
          ids = [s.baby,s.jumbo];
        }
      }
      if (direct) {
        var a = book.action(part,direct);
        var original = !joined && book.extract(text);
        if (original && original.qty === a.qty && !original.size && book.learnable(original.alias,true)) a.phrase = original;
        return {text:text, actions:[a], unmatched:[], nameMatch:true, joinedKey:joined ? previous.key : ''};
      }
      if (!ids) {
        ids = find({alias:name,qty:part.qty,size:part.size});
        if (!joined && !heard && ids.some(function (id) {
          var item = book.item(id);
          return item.zh.indexOf(name) === 0 && item.zh !== name || english(item.en).indexOf(name + ' ') === 0;
        })) next = name;
      }
      var phrase = joined ? previous.text + ' ' + text : text;
      var choices = {qty:part.qty, size:part.size, name:next || '', servings:/份|\borders?\b/i.test(phrase)};
      if (!ids.length) return null;
      ids = ids.filter(function (id) { return id && choice(choices,id); });
      // A recognized pack with a conflicting count is not an invitation
      // for the model to multiply the price or a second dish to absorb it.
      if (!ids.length) return {text:text,actions:[],unmatched:[text],nameMatch:true};
      choices.ids = ids;
      return {text:text, actions:[], unmatched:[phrase], nameMatch:true, joinedKey:joined ? previous.key : '',
        nameChoices:choices};
    }
    function parse(text, previous) {
      var old = shortName(text,previous);
      if (!index || old && (old.joinedKey || old.actions.length || old.nameChoices &&
          /^(?:teriyaki|baby|jumbo)/.test(old.nameChoices.name))) return old;
      var hit = index.lookup(text);
      if (!hit || old && !hit.exact && old.nameChoices && old.nameChoices.ids.length >= hit.choices.ids.length) return old;
      var c = hit.choices;
      if (hit.strong) {
        return {text:text, actions:[choice(c,c.ids[0])], unmatched:[], nameMatch:true};
      }
      return {text:text,actions:[],unmatched:[text],nameMatch:true,nameChoices:c};
    }
    function suggest(text) {
      var hit = index && index.lookup(text,false,true);
      if (hit) return {text:text,actions:[],unmatched:[text],nameMatch:true,nameChoices:hit.choices};
    }
    var api = {parse:parse,choice:choice,suggest:suggest,duplicates:index && index.duplicates || {}};
    if (search) api.matcher = search.create(menu,book,api);
    return api;
  }
  var api = {create:create};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwNames = api;
})();
