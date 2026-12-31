// Ranked menu search. Only identifiers leave this module. In particular,
// fuzzy matches can never set a quantity, price, size, or learned word.
(function () {
  'use strict';
  var common = typeof module === 'object' && module.exports;
  var local = common ? require('./local-order.js') : window.WcwLocal;
  var soda = common ? require('./voice-soda.js') : window.WcwSoda;
  var words = common ? require('./words.js') : window.WcwWords;
  var hints = common ? require('./voice-names.js') : window.WcwNames;

  function compact(s) { return s.toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g,''); }
  function terms(s) {
    return s.toLowerCase().replace(/['’]s\b/g,'').replace(/\b(?:w|with|and|the|on|in|of)\b/g,' ')
      .match(/[a-z]+|[0-9]+|[\u3400-\u9fff]+/g) || [];
  }
  function fields(en,zh) {
    var tokens = terms(en);
    return {keys:[compact(zh),compact(en),tokens.join('')], tokens:tokens.concat(compact(zh))};
  }
  // Compare a typed prefix with one menu word. Allow one missing, extra,
  // swapped or mistyped letter. Never fuzz piece counts or meal numbers.
  function near(q,s) {
    if (s.indexOf(q) === 0) return true;
    if (/\d/.test(q+s) || q.length > s.length + 1) return false;
    var i = 0;
    while (q[i] === s[i]) i++;
    var tail = q.slice(i+1), rest = s.slice(i+1);
    if (/[\u3400-\u9fff]/.test(q)) {
      return q.length >= 2 && rest.indexOf(q.slice(i)) === 0;
    }
    if (q.length < 3) return false;
    return rest.indexOf(q.slice(i)) === 0 || q.length > s.length && s.slice(i).indexOf(tail) === 0 ||
      q.length === s.length && rest === tail || (q[i] === s[i+1] && q[i+1] === s[i] &&
        s.slice(i+2).indexOf(q.slice(i+2)) === 0);
  }
  var sections = [
    ['combo',/^(?:套餐\s*|(?:combo|combination)\s*)|(?:\s*套餐|\bcombo|\bcombination)$/i],
    ['lunch',/^(?:午餐|午市|lunch(?: special)?)\s*|\s*(?:午餐|午市|\blunch(?: special)?)$/i],
    ['meal',/^(?:特惠餐盒|餐盒|盒饭|饭盒|特惠盒|meal box(?:es)?|box)\s*|\s*(?:特惠餐盒|餐盒|盒饭|饭盒|特惠盒|盒|\bmeal box(?:es)?|\bbox)$/i],
    ['platter',/^(?:(?:特色)?拼[盘盤]|platters?)\s*|\s*(?:(?:特色)?拼[盘盤]|\bplatters?)$/i],
    ['app',/^(?:小吃|appetizers?)\s*|\s*(?:小吃|\bappetizers?)$/i],
    ['main',/^(?:单点|单叫|a la carte)\s*|\s*(?:单点|单叫|\ba la carte)$/i]
  ];
  function inSection(row,group) {
    if (group === 'combo' || group === 'lunch') {
      return row.cat === 'combo' && row.dish.o.some(function (o) {
        return (group === 'combo' ? /套餐|combo/i : /午餐|lunch/i).test(o.l);
      });
    }
    if (group === 'main') return !/^(?:combo|platter|meal|chef|kids)$/.test(row.cat);
    return !group || row.cat === group;
  }

  function create(menu,book,names) {
    var rows = [], byId = Object.create(null);
    if (!book && words) book = words.create(menu,local,{getItem:function () { return null; }});
    if (!names && hints && book) names = hints.create(menu,book);
    menu.forEach(function (cat) {
      cat.items.forEach(function (dish,i) {
        var id = cat.id + ':' + i;
        var row = {id:id, cat:cat.id, dish:dish, order:rows.length, all:fields(dish.en,dish.zh)};
        // The two split lunch rows print the protein after the name.
        var pair = /^(.+)：(.+)（套餐）\/\s*(.+)（午餐）$/.exec(dish.zh);
        var en = /^(.+): (.+) \(Combo\) \/ (.+) \(Lunch\)$/.exec(dish.en);
        if (pair && en) {
          row.combo = fields(en[2]+' '+en[1],pair[2]+pair[1]);
          row.lunch = fields(en[3]+' '+en[1],pair[3]+pair[1]);
          row.all.keys = row.all.keys.concat(row.combo.keys,row.lunch.keys);
        }
        rows.push(row);
        byId[id] = row;
      });
    });

    function ids(query) {
      if (typeof query !== 'string') return [];
      var raw = query.trim().toLowerCase().replace(/\s+/g,' ');
      if (!raw || raw.length > 120) return [];
      var rawKey = compact(raw);
      if (!rawKey) return [];
      if (soda && soda.isGeneric(raw)) return soda.ids.filter(function (id) { return !!byId[id]; });
      var drink = local && local.drinkId(raw);
      var text = (local ? local.fries(raw) : raw).replace(/芥蓝|西兰花/g,'芥兰')
        .replace(/馄饨/g,'云吞').replace(/\bwon ton\b/g,'wonton');
      var group = '', core = text;
      sections.some(function (section) {
        if (!section[1].test(text)) return false;
        group = section[0]; core = text.replace(section[1],'').trim();
        return true;
      });
      var q = compact(core), parts = terms(core), score = Object.create(null), found = [];
      function add(id,rank) {
        if (!byId[id] || !inSection(byId[id],group)) return;
        if (score[id] == null) found.push(id);
        if (score[id] == null || rank < score[id]) score[id] = rank;
      }
      // Read the current dictionary on each search so sync, corrections
      // and deletions take effect without reloading the register.
      if (book && book.list) book.list().forEach(function (r) {
        if (r.ready && compact(r.alias) === rawKey) add(r.id,0);
      });
      if (drink) add(drink,1);
      if (names && q) {
        var hit = names.parse(text.replace(/盒饭|饭盒/g,'餐盒').replace(/拼盤/g,'拼盘'));
        if (hit) {
          hit.actions.forEach(function (a) { add(a.id,1); });
          if (hit.nameChoices) hit.nameChoices.ids.forEach(function (id,i) {
            // A partial voice result may include both halves of a printed
            // lunch/combo row. Search only the requested half below.
            var row = byId[id];
            if (!row || row[group]) return;
            var zh = row.all.keys[0];
            add(id,zh.indexOf(q) === 0 ? 2.5 + zh.length/1000 : 3 + i/1000);
          });
        }
      }
      // These two established aliases refer to distinct appetizers, never
      // to all the sandwiches and kids' meals that include a side of fries.
      if (found.length === 1 && /^[七分]five$/.test(rawKey)) return found;
      rows.forEach(function (row) {
        if (!inSection(row,group) || (drink && row.cat === 'drink' && row.id !== drink)) return;
        if (!q) { add(row.id,2); return; }
        var view = row[group] || row.all;
        view.keys.forEach(function (key,i) {
          var pos = key.indexOf(q);
          // "Ice" shouldn't return every rice dish, nor "tea" every steak.
          if (pos > 0 && /^[a-z]{1,3}$/.test(q) && !view.tokens.some(function (v) { return v.indexOf(q) === 0; })) return;
          if (pos >= 0) add(row.id,key === q ? (i < 3 ? 2 : 3.5) : pos === 0 ? 4 : 5);
        });
        if (parts.length > 1 && parts.every(function (word) {
          return view.tokens.some(function (token) { return token.indexOf(word) === 0; });
        })) add(row.id,6);
      });
      // Only widen to spelling suggestions when regular search drew a blank.
      if (!found.length && parts.length && (q.length >= 4 || /^[\u3400-\u9fff]{2,}$/.test(q))) {
        rows.forEach(function (row) {
          var view = row[group] || row.all;
          if (parts.every(function (word) {
            return view.tokens.some(function (token) { return near(word,token); });
          }) || view.keys.some(function (key) { return near(q,key); })) {
            add(row.id,7 + view.keys[2].length/1000);
          }
        });
      }
      return found.sort(function (a,b) { return score[a]-score[b] || byId[a].order-byId[b].order; });
    }
    return {ids:ids};
  }
  var api = {create:create};
  if (common) module.exports = api;
  else window.WcwFind = api;
})();
