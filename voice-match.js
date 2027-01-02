// Spoken-name retrieval. Suggestions are never commands and never contain
// a price. The register decides what options are compatible with a tap.
(function () {
  'use strict';
  var common = typeof module === 'object' && module.exports;
  var Catalog = common ? require('./voice-catalog.js') : window.WcwCatalog;
  var English = common ? require('./fuzzy-en.js') : window.WcwFuzzyEn;
  var Chinese = common ? require('./fuzzy-zh.js') : window.WcwFuzzyZh;
  var Mixed = common ? require('./fuzzy-mixed.js') : window.WcwFuzzyMixed;
  var Context = common ? require('./voice-context.js') : window.WcwContext;
  var unsafe = /[@:?？!！,，、；;。\r\n/<>]|[不没換换删撤退取消别免少忌]|(?:无|無)(?!骨)|过敏|另外|分开|不要|不要了|刚才|那个|改成?|再说|刚刚|号码|地址|电话|手机|订单号|顾客|先生|小姐|女士|密码|应该|上一个|[多另]放|一半|[半各]份|零糖|去冰|加冰|少冰|(?:胡椒|番茄|茄汁|调料|酱油|卡真|盐|加辣)|\b(?:zero|half|no|don't|not|none|without|never|except|instead|cancel|wrong|remove|erase|change|replace|hold|reduce|less|extra|diet|sugar[ -]?free|allerg\w*|salt|pepper(?! steak)|ketchup|cajun|the other|last|address|delivery|phone|customer|call|number|password|order id|same|modify|anything|hello|thanks|sorry|ignore|forget)\b/i;
  var standalone = /^(?:鸡|牛|虾|芝士|cheese|ice|four|soda|汽水|fried|small|large|side|sauce|garlic|hot|spicy|plain|with|cola|大份?|小份?|套餐|午餐|餐盒|拼盘|调料|加料|加|少|好的|谢谢|那个|嗯)$/i;
  function create(menu,book) {
    if (!Catalog || !English || !Chinese || !Mixed) return null;
    var index = Catalog.create(menu), en = English.create(menu), zh = Chinese.create(menu);
    // Only a named platter or children's meal can carry a side here.
    // The exact printed option must exist on the chosen menu item.
    function sideName(s) {
      var food = s.toLowerCase().trim().replace(/\s+/g,' ');
      if (/^(?:芝士薯条|cheese fries)$/.test(food)) return '配芝士薯条';
      if (/^(?:薯条|(?:french )?fries)$/.test(food)) return '配薯条';
      var m = /^(?:(chicken|shrimp|beef|pork|roast pork|鸡|虾|牛|叉烧)\s*)?(fried rice|lo mein|炒饭|捞面)$/.exec(food);
      if (m) return '配' + ({chicken:'鸡',shrimp:'虾',beef:'牛',pork:'叉烧','roast pork':'叉烧'}[m[1]] || m[1] || '') +
        (/^(fried rice|炒饭)$/.test(m[2]) ? '炒饭' : '捞面');
    }
    function term(input) {
      if (!input || input.length > 86) return;
      // Keep explicit pack counts separate from the quantity of orders.
      // The catalog validates the count against the actual printed package.
      input = input.trim().replace(/^(?:麻烦(?:你)?|劳驾)\s*/, '').replace(/^我想要\s*/, '我要')
        .replace(/^来个\s*/, '来一个')
        .replace(/^(?:我要|来|给我)?(?:那个)?(八|十|二十一|二十三|8|10|21|23)\s*([个只颗])装的?\s*(.+)$/,'$3 $1$2装');
      var side, split = /^(.+?(?:拼盘|platt?er|儿童餐|kids?\b).*?)(?:\s*配\s*|\s+with\s+)(.+)$/i.exec(input);
      if (split && (side = sideName(split[2]))) input = split[1].trim();
      input = input.replace(/((?:白|鸡|虾|牛|猪肉)饭)配[支之芝治紙纸知]$/,'$1配汁')
        .replace(/(?:午参|午惨)$/,'午餐').replace(/芙容蛋/g,'芙蓉蛋')
        .replace(/^([^一二两三四五六七八九十\d]+(?:特惠餐盒|餐盒|套餐|午餐|拼盘|meal box|combo|lunch|platter))\s*([一二两三四五六七八九十]{1,2}|[1-9]\d?)份$/i,'$2份$1')
        .replace(/\b(pepper sta(?:k|ke)|pepper steak)\s*加洋葱/i,'pepper steak with onion')
        .replace(/^((?:来|我要|给我)?\s*(?:[一二两三四五六七八九十]{1,2}|[1-9]\d?))串\s*(?=teri\s*yaki|照烧|[大小]虾串)/i,'$1份')
        .replace(/\bteri\s+yaki\b/ig,'teriyaki')
        .replace(/\bpepper sta(?:k|ke)\b/i,'pepper steak');
      if (unsafe.test(input) || /去掉|名字|客人叫|手机号|蕃茄|酱汁另放|[吗嗎]|[百千半]|单独放|过敏|健怡|谢谢|\b(?:name|ask for|skip|delete|take off|scratch|never mind|price|how much|how many|i said|what|free|cannot|changed|hundred|thousand|catsup|catch up|ketch up|dip|on side|chili oil|soy sauce)\b/i.test(input) ||
          /^(?:[-+.]|0|\d{3}|\d+\.\d|[零负半])|\d{3}|[加配](?!(?:拿|坡|汁))|\b(?:plus|also|or|on the side)\b/i.test(input)) return;
      var text = input.trim().replace(/儿$/,'').replace(/(?:套参|套惨)$/,'套餐').replace(/(?:餐和|餐核|饭盒|盒饭)$/,'餐盒')
        .replace(/排骨伟(?=拼盘$)/,'排骨尾').replace(/蒜蓉鸡赤$/,'蒜蓉鸡翅').replace(/无骨排谷$/,'无骨排骨')
        .replace(/\bplat[ae]r$/i,'platter')
        .replace(/^(单只|散点)\s*(?:积翅|鸡赤|chicken wings?)$/i,'单只鸡翅');
      var p = index.readPart(text);
      if (side) {
        if (!p || !/^(platter|kids)$/.test(p.group) || p.size) return;
        p.side = side;
      }
      if (!p || !p.raw || (!p.group && standalone.test(p.raw)) || !p.term || /[三四](?!样|季|川)/.test(p.raw) ||
          /(?:[0-9]|\b(?:two|three|five|six|seven|eight|nine|ten|twenty)\b|[一二两五六七八九十])/.test(p.raw) ||
          /^(?:and|with|for|of|the|are|what|is|here|more|can|that's|on)\b/i.test(p.raw)) return;
      p.lookup = text;
      return p;
    }
    function suggest(text,ideas,evidence) {
      var p = term(text);
      if (!p) return null;
      var ids = [], actions = Object.create(null), scores = Object.create(null);
      function offer(id,score,full) {
        if (typeof id !== 'string' || !/^[a-z]+:\d+$/.test(id)) return;
        var a = index.proposal(id,p);
        if (!a || !a.id || !book.item(a.id)) return;
        if (p.side) {
          var opts = book.item(id).o.map(function (o) { return o.l.split(' ')[0].replace(/^\d+串/,''); });
          if (opts.indexOf(p.side) < 0 || opts.indexOf(p.side) !== opts.lastIndexOf(p.side)) return;
          a.opt = opts.indexOf(p.side);
        }
        if (!actions[id]) ids.push(id);
        actions[id] = a;
        scores[id] = Math.max(scores[id] || 0,score);
        if (evidence && full) evidence[id] = true;
      }
      function lookup(s,mixed) {
        var hit = index.lookup(s,true);
        if (hit) hit.choices.ids.forEach(function (id) { offer(id,mixed ? 0.99 : 1,hit.exact); });
        if (hit && !mixed && (!evidence || hit.exact)) return;
        var ranked = zh.rank(s);
        if (!/[\u3400-\u9fff]/.test(s)) {
          var qualifier = /^(kids|combo|lunch)$/.test(p.group) ? p.group + ' ' : '';
          ranked = ranked.concat(en.rank(qualifier + s));
        }
        ranked.forEach(function (r) { if (r.score >= 0.70) offer(r.id,r.score,r.score >= 0.80); });
      }
      var variants = Mixed.variants(p.raw);
      variants.forEach(function (s) { lookup(s,true); });
      lookup(p.raw,false);
      if (p.group) {
        var exact = index.lookup(p.lookup,true);
        if (exact) exact.choices.ids.forEach(function (id) { offer(id,1,exact.exact); });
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
    // A clear base dish can appear beside variants with an extra side,
    // topping or roll. Never add those extras on the strength of a ranking.
    function plain(id,ids,raw) {
      var extras = {
        'steak:0':['steak:6'], 'steak:2':['app:4','steak:5','steak:7'],
        'side:1':['side:2','side:3','side:4','side:5'], 'ice:3':['ice:4']
      };
      return extras[id] && !/配|卷|条|带|长|肉|\b(?:roll|fries|hoagie|long|pork|chicken|shrimp|beef|with)\b/i.test(raw) &&
        ids.every(function (other) {return other === id || extras[id].indexOf(other) !== -1;});
    }
    // Treat options for the same named entree as alternatives on one card.
    // Resolve the lunch/combo rows whose protein changes with the option
    // through the catalog's explicit name lookup, never by substring.
    function variants(id) {
      var main = book.item(id), list = [];
      if (!main || main.o.length !== 2 || !/^小/.test(main.o[0].l) || !/^大/.test(main.o[1].l)) return list;
      ['小','大'].forEach(function (label,i) {list.push({id:id,opt:i,label:label});});
      ['套餐','午餐','餐盒'].forEach(function (label) {
        var hit = index.lookup(main.zh + label,true);
        if (!hit || !hit.exact || hit.choices.ids.length !== 1) return;
        var other = hit.choices.ids[0], a = hit.choices.actions[other];
        if (a && a.opt >= 0 && !a.zh && !a.en && /^(?:combo|meal):/.test(other)) {
          list.push({id:other,opt:a.opt,label:label});
        }
      });
      return list.length > 2 ? list : [];
    }
    function sameDish(a,b) {
      var x = book.item(a), y = book.item(b);
      return x && y && x.zh === y.zh && x.en === y.en && x.hot === y.hot && JSON.stringify(x.o) === JSON.stringify(y.o);
    }
    function inferred(text,a) {
      var choice = Object.assign({},a,{inferred:true,remember:false});
      return {text:text,actions:[choice],unmatched:[],nameMatch:true};
    }
    function category(input) {
      var m = /^(?:(?:那个|那份)?(?:改成?|换成?|我要|要|做成?|算成?)?\s*|(?:make (?:it|that) (?:a )?)?)(套餐|午餐|单点|特惠餐盒|餐盒|拼盘|combo|lunch|meal box|platter)的?$/i.exec(input);
      return m && (/^(套餐|combo)$/i.test(m[1]) ? '套餐' : /^(午餐|lunch)$/i.test(m[1]) ? '午餐' :
        /餐盒|meal box/i.test(m[1]) ? '餐盒' : /拼盘|platter/i.test(m[1]) ? '拼盘' : '单点');
    }
    function packSuffix(text) {
      return /^(?:(?:每份|要|改成)?(?:八|十|二十一|二十三|8|10|21|23)\s*[个颗只]装?(?:的)?|(?:eight|ten|twenty[ -](?:one|three)|8|10|21|23)\s*pieces?)$/i.test(text) ?
        text.replace(/^(?:每份|要|改成)|的$/g,'') : '';
    }
    function lemonade(previous,text) {
      if (!previous || !previous.lemonades) return;
      var color = /^(?:(?:要|换成|改成)?(粉|蓝|黄)色?的?|(pink|blue|yellow)(?: one)?)$/i.exec(text);
      if (!color) return;
      var phrase = previous.qty + '杯' + (color[1] || {pink:'粉',blue:'蓝',yellow:'黄'}[color[2].toLowerCase()]) + '色柠檬水';
      var hit = index.lookup(phrase,true);
      if (!hit || hit.choices.ids.length !== 1 || previous.lemonades.indexOf(hit.choices.ids[0]) < 0) return;
      var a = hit.choices.actions[hit.choices.ids[0]];
      if (a.qty !== previous.qty) return;
      var result = inferred(phrase,a);
      result.joinedKey = previous.key;
      return result;
    }
    // A short direct answer to an open menu choice ("fried rice" / "shrimp")
    // can narrow that choice, never supply another count or change categories.
    function detail(previous,text) {
      if (!previous || !previous.kinds || previous.inferred) return;
      var p = term(previous.text);
      if (!p || p.group || p.pack || p.side || p.qty !== previous.qty) return;
      var answer = text.toLowerCase().trim().replace(/^(?:我要|要|是|做成|换成)\s*/,'').replace(/的$/,'').trim();
      var protein = {'鸡':'鸡','鸡肉':'鸡',chicken:'鸡','牛':'牛','牛肉':'牛',beef:'牛','虾':'虾','虾仁':'虾',shrimp:'虾',
        '叉烧':'叉烧',pork:'叉烧','roast pork':'叉烧','杂菜':'杂菜',vegetable:'杂菜','净':'净','原味':'净',plain:'净','本楼':'本楼',house:'本楼'};
      var meat = Object.prototype.hasOwnProperty.call(protein,answer) && protein[answer];
      var name = '', raw = p.term, qty = p.qty + '份', size = p.size ? p.size + '份' : '';
      if (meat && /^(?:炒饭|捞面|fried rice|lo mein)$/.test(raw)) {
        name = meat + (/炒饭|rice/.test(raw) ? '炒饭' : '捞面');
      } else if (meat && /^(?:四川|湖南|szechuan|hunan|芥兰|broccoli)$/.test(raw)) {
        name = (/四川|szechuan/.test(raw) ? '四川' : /湖南|hunan/.test(raw) ? '湖南' : '芥兰') + meat;
        if (name === '芥兰净') name = '净芥兰';
      } else if (/^(?:chicken|shrimp) noodle$/.test(raw) && /^(?:汤|面汤|汤面|捞面|soup|lo mein)$/.test(answer)) {
        name = (/shrimp/.test(raw) ? '虾' : '鸡') + (/捞面|lo mein/.test(answer) ? '捞面' : '面汤');
      }
      var options, phrase;
      if (name) {
        phrase = qty + size + name;
        var hit = index.lookup(phrase,true);
        if (!hit || !hit.exact) return;
        options = hit.choices;
      } else if (/^(?:鸡翅|chicken wing|rib tip|排骨尾)$/.test(raw) && !p.size &&
          (/^(?:配|with )/.test(answer) && sideName(answer.replace(/^(?:配|with )/,'').trim()) || category(text))) {
        var suffix = category(text) || '拼盘配' + answer.replace(/^(?:配|with )/,'').trim();
        phrase = previous.text + ' ' + suffix;
        options = suggest(phrase);
      }
      if (!options) return;
      var ids = options.ids.filter(function (id) {
        return previous.kinds.indexOf(id) >= 0 && options.actions[id].qty === previous.qty &&
          !(name && /^(?:combo|meal):/.test(id));
      });
      if (ids.length !== 1) return;
      var result = inferred(phrase,options.actions[ids[0]]);
      if (name && result.actions[0].opt < 0) {
        var alternatives = variants(ids[0]);
        if (alternatives.length) result.actions[0].variants = alternatives;
      }
      result.joinedKey = previous.key;
      return result;
    }
    // A new recording can supply the missing qualifier. Only a short
    // immediately preceding menu candidate may cross the turn boundary.
    function continuation(previous,text) {
      if (!previous || !(previous.unsized || previous.packs || previous.lemonades || previous.kinds) || !previous.text || previous.text.length > 56 ||
          !text || previous.multi || previous.role === 'staff' || !term(previous.text)) return;
      var complete = detail(previous,text);
      if (complete) return complete.text;
      if (previous.lemonades) {
        var drink = lemonade(previous,text);
        return drink && drink.text;
      }
      if (previous.packs) {
        var suffix = packSuffix(text);
        if (!suffix) return;
        var full = previous.text + ' ' + suffix, options = suggest(full);
        if (options && options.ids.length === 1 && previous.packs.indexOf(options.ids[0]) !== -1 &&
            options.actions[options.ids[0]].qty === previous.qty) return full;
        return;
      }
      if (previous.inferred) {
        var group = category(text);
        if (group && variants(previous.id).some(function (v) {return v.label === group;})) return previous.text + ' ' + group;
        return;
      }
      if (!previous.unsized) return;
      var m = /^(?:(?:那个|那份)?(?:改成?|换成?|要)?\s*([大小])(?:份|号|碗)?的?|(?:make (?:it|that) )?(small|large)(?: size)?)$/i.exec(text);
      if (!m && category(text)) m = [text,'','',category(text)];
      if (!m) return;
      var joined = previous.text + ' ' + (m[1] ? m[1] + '份' : m[2] || m[3]);
      var c = suggest(joined);
      if (!c || c.ids.length !== 1 || c.actions[c.ids[0]].qty !== previous.qty) return;
      if (!m[3] && previous.unsized.indexOf(c.ids[0]) < 0) return;
      return joined;
    }
    // Recover a complete, literal menu name after normalizing a classifier,
    // a bilingual phrase or a printed pack count. An AI suggestion alone
    // cannot add anything, nor can this bypass a conflicting model reading.
    function literal(text,cloud,prior,part) {
      if (!part || part.stale || part.uncertain || part.role === 'staff' || part.role === 'background' ||
          cloud.recognized || cloud.actions.length || cloud.ideas.length > 1 ||
          cloud.unmatched.length !== 1 || cloud.unmatched[0] !== text || prior && prior.separate) return;
      var p = term(text);
      if (!p || p.side || !(p.group || p.pack || /^(?:蒜蓉鸡翅|无骨排骨)$/.test(p.raw))) return;
      var direct = index.lookup(p.lookup,true), matched = [];
      if (direct && direct.exact) matched.push(direct);
      var label = {combo:'套餐',lunch:'午餐',meal:'餐盒',platter:'拼盘'}[p.group];
      if (label || p.pack) Mixed.variants(p.raw).forEach(function (s) {
        var whole = p.lookup.replace(p.raw,s);
        var hit = index.lookup(whole,true);
        if (hit && hit.exact) matched.push(hit);
      });
      var proof = Object.create(null), c = suggest(text,[],proof);
      if (!c || c.ids.length !== 1 || !matched.length) return;
      var id = c.ids[0], a = c.actions[id];
      if (!a || !proof[id] || a.zh || a.en || (prior && prior.ids.indexOf(id) < 0) ||
          (cloud.ideas.length && cloud.ideas[0] !== id) || !matched.every(function (hit) {
            var b = hit.choices.actions[id];
            return hit.choices.ids.length === 1 && b && !b.zh && !b.en && b.qty === a.qty && b.opt === a.opt;
          })) return;
      var result = inferred(text,a);
      if (!cloud.ideas.length) delete result.actions[0].inferred;
      return result;
    }
    // Require two independent readings: the model saw the entire turn and
    // the menu lookup below sees only the original words (no model ids).
    function decide(text,cloud,prior,part) {
      var model = cloud && cloud.recognized;
      if (!model || !part || part.stale || part.uncertain || part.role === 'staff' ||
          part.role === 'background' || cloud.ideas.length || cloud.actions.length > 1) return;
      var id = model.id, p = term(text);
      if (!p || typeof id !== 'string' || !book.item(id) || p.raw.trim().length < 2) return;
      var actual = cloud.actions[0];
      if (actual && (actual.op !== 'add' || actual.id !== id || actual.zh || actual.en ||
          actual.qty !== model.qty || cloud.unmatched.length)) return;
      if (!actual && (cloud.unmatched.length !== 1 || cloud.unmatched[0] !== text)) return;
      var raw = p.raw.trim(), section = id.split(':')[0];
      var series = cloud.series && cloud.series === section && !p.group && !p.side;
      if (/^(?:鸡饭|鸡米|牛肉|鸡肉|龙湖|龙糊|披萨|虾串|小虾|大虾|鸡串|柠檬水|鱼香|黑色|咖喱|芥兰|湖南|四川|左宗|蓝色|粉色|黄色|鸡翅|fish|chicken|wings?|chicken wings?|beef|pork|shrimp|rice|orange|black|red|pink|blue|yellow|punch|teriyaki|tayaki|baby|jumbo|jumbo shrimps?|hunan|szechuan|lo mein|chow mein|fried rice|pizza|broccoli|lemonade|chicken rice|beef rice|garlic sauce|chicken broth)$/i.test(raw) &&
          !series && !(p.group && /^(?:鸡翅|鸡串|chicken wings?)$/i.test(raw)) &&
          !(p.group === 'kids' && /^wings?$/i.test(raw))) return;
      if (/diet|sugar.free|zero|without|pepsi max|无糖|零度|去冰|少冰|无冰|或|还是|分别|其中|换|改/i.test(text)) return;
      var proof = Object.create(null), c = suggest(text,[],proof);
      if (!c || !proof[id] || c.ids.indexOf(id) < 0) return;
      var a = c.actions[id];
      // A model may supply a default opt even when no size was spoken.
      // Rebuild the option from the words alone. Silence always stays -1.
      if (!a || a.qty !== model.qty || a.zh || a.en ||
          (a.opt >= 0 && actual && actual.opt >= 0 && actual.opt !== a.opt && (p.size || p.side))) return;
      if (/^(combo|meal|kids):/.test(id) && !p.group) return;
      if (prior && (prior.separate || prior.ids.indexOf(id) < 0)) return;
      var ids = c.ids.slice();
      if (prior) prior.ids.forEach(function (v) { if (ids.indexOf(v) < 0) ids.push(v); });
      // Parallel phrases are useful for filling an omitted word, never for
      // borrowing a quantity or a size. A second item in that section vetoes it.
      if (series && ids.filter(function (v) {return v.split(':')[0] === section;}).length === 1) {
        if (/^soup:[34]$/.test(id)) {
          var indexed = index.lookup(text,true);
          var soup = indexed && indexed.choices.actions[id];
          if (!soup || soup.qty !== a.qty || soup.opt !== a.opt ||
              !((soup.zh === '面' && soup.en === 'Noodle') || (soup.zh === '米饭' && soup.en === 'Rice'))) return;
          a = soup;
        }
        var result = inferred(text,a);
        result.contextual = true;
        return result;
      }
      if (/^(?:seafood|海鲜|sweet (?:and |& )?sour|甜酸|general tso(?:'s)?|(?:鸡|牛|虾)饭|(?:chicken|shrimp|beef) (?:rice|noodles?))$/i.test(raw)) return;
      // Same name, sizes and prices in two categories are one sellable dish.
      if (ids.length > 1 && ids.every(function (other) {return sameDish(id,other);})) {
        var mainId = ids.filter(function (v) {return !/^chef:/.test(v);})[0];
        return inferred(text,Object.assign({},a,{id:mainId || id}));
      }
      if (ids.length > 1 && !plain(id,ids,raw)) {
        // An AI name AND a validated addition can preselect the entree.
        // Nothing is priced until the clerk picks a real size or category.
        if (actual && actual.opt === -1 && a.opt === -1 && !p.size && !p.group && !p.side &&
            /^(ck|beef|sea|lm|efy|chef)$/.test(section)) {
          var options = variants(id);
          var precise = index.lookup(text,true);
          var rivals = precise && precise.exact && precise.choices.ids.indexOf(id) >= 0 ?
            precise.choices.ids.concat(prior ? prior.ids : []) : ids;
          if (options.length && rivals.every(function (v) {
            return sameDish(id,v) || options.some(function (o) {return o.id === v;});
          })) {
            var main = inferred(text,a);
            main.actions[0].variants = options;
            main.reviewName = true;
            return main;
          }
        }
        // A subsequent size can eliminate all other categories. Don't
        // assume it now or act until that same speaker actually says it.
        if (!prior && !p.size && a.opt === -1) {
          c.recognized = id;
          return question(text,c);
        }
        return;
      }
      return inferred(text,a);
    }
    // A pause can leave a size after a phonetic candidate ("鸡老面。小的").
    // Narrow that question, never apply the size to a different ticket line.
    function qualify(input,previous) {
      if (!previous || previous.role === 'staff' || previous.role === 'background') return;
      var complete = detail(previous,input);
      if (complete) return complete;
      if (previous.lemonades) return lemonade(previous,input);
      if (previous.packs) {
        var full = continuation(previous,input), options = full && suggest(full);
        if (!options) return;
        var pack = inferred(full,options.actions[options.ids[0]]);
        pack.joinedKey = previous.key;
        return pack;
      }
      if (previous.inferred) {
        var label = category(input);
        if (!label || !(previous.target >= 0)) return;
        var v = variants(previous.id).filter(function (o) {return o.label === label;});
        if (v.length !== 1) return question(input);
        return {text:input,actions:[{op:'update',target:previous.target,id:v[0].id,qty:0,opt:v[0].opt,
          zh:'',en:'',inferred:true,remember:false}],unmatched:[],nameMatch:true};
      }
      if (!previous.unsized) return;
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
      var phrase = previous.text + '，' + input;
      var result = c.ids.length === 1 && c.ids[0] === previous.recognized ?
        inferred(phrase,c.actions[c.ids[0]]) : question(phrase,c);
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
                (book.item(known.actions[0].id).zh === literal.part.raw ||
                 /^chicken (?:tender|finger)$/.test(literal.part.term) && known.actions[0].id === 'platter:8' ||
                 literal.part.term === 'plain rice' && book.item(known.actions[0].id).en === 'White Rice')) return known;
            var conflict = suggest(text,[known.actions[0].id,ai[0].id]);
            if (conflict) return question(text,conflict);
          }
        }
        return known;
      }
      if (!cloud || !ai.length) return question(text,suggest(text,suggestions));
      // Extra instructions must not bypass the short-name check. For
      // example, "tomato soup with ... " does not identify a seafood soup.
      var head = /^(.+?\b(?:soup|burgers?))\s+(?:with|topped|served|plus|without)\b/i.exec(text);
      if (head && ai.some(function (a) {return a.op === 'add' && /^(soup|steak):/.test(a.id);})) {
        var candidates = hints(head[1]);
        if (ai.some(function (a) {return a.op === 'add' && /^(soup|steak):/.test(a.id) &&
            candidates.indexOf(a.id) < 0;})) return question(text,suggest(head[1],candidates));
      }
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
    return {suggest:suggest,hints:hints,ranked:ranked,resolve:resolve,question:question,heardFries:heardFries,
      qualify:qualify,decide:decide,literal:literal,continuation:continuation,groups:Context && Context.groups};
  }
  var api = {create:create};
  if (common) module.exports = api;
  else window.WcwMatch = api;
})();
