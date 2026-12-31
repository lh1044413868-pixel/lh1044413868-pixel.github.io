/* Conservative fallback for typed text and keyboard dictation. No fuzzy matches. */
(function () {
  'use strict';

  var numbers = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
  var tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
  var compound = new RegExp('\\b(' + tens.join('|') + ')(?:[ -]+(' + numbers.slice(1, 10).join('|') + '))?\\b', 'gi');
  var single = new RegExp('\\b(' + numbers.join('|') + ')\\b', 'g');
  var spokenRules = typeof module === 'object' && module.exports ? require('./spoken.js') : window.WcwSpoken;
  var countWord = '\\b(?:' + numbers.slice(1).join('|') + '|[1-9]\\d?)\\b';
  var countRun = new RegExp(countWord + '(?:[\\s,，]+' + countWord + ')+(?=\\s*[a-z\\u3400-\\u9fff])', 'gi');
  var repeatedUnit = new RegExp('(' + countWord + '\\s+(?:orders?|pieces?|bottles?|cups?|cans?)(?:\\s+of)?\\b)(?:[\\s,，]+\\1\\b)+', 'gi');
  var cnCount = '(?:[一两二三四五六七八九十]{1,3}|[1-9]\\d?)', cnUnit = '[只份个颗碗杯瓶罐听]';
  var unitRun = new RegExp('(^|[^一两二三四五六七八九十\\d])((?:' + cnCount + cnUnit +
    '?[\\s,，、]+)+' + cnCount + cnUnit + ')', 'g');
  var notes = [
    ['不要葱', 'No Scallions', /(?:不要(?:放)?葱(?:花)?|不[放加]葱(?:花)?|免葱|(?:no|without)(?:greenonions?|scallions?))$/],
    ['不要洋葱', 'No Onions', /(?:不要洋葱|不[放加]洋葱|(?:no|without)onions?)$/],
    ['少油', 'Less Oil', /(?:少油|少放油|lessoil|lightoil)$/],
    ['不要味精', 'No MSG', /(?:不要(?:放)?味精|不[放加]味精|(?:no|without)msg)$/],
    ['不要辣', 'Not Spicy', /(?:不要辣|不辣|不[放加]辣|notspicy|nospice)$/],
    ['少辣', 'Mild', /(?:少辣|微辣|lessspicy|mild)$/],
    ['加辣', 'Extra Spicy', /(?:加辣|特辣|extraspicy)$/],
    ['去冰', 'No Ice', /(?:去冰|不要冰块?|不加冰块?|免冰|无冰|noice|withoutice)$/, /冰|\bice\b/i, 'drink'],
    ['少冰', 'Less Ice', /(?:少冰|少放冰块?|lessice|lightice)$/, /冰|\bice\b/i, 'drink']
  ];

  // Match whole kitchen instructions before their shorter forms. The ingredient
  // check guards against appending e.g. “Extra Salt” to a “No Salt” ticket.
  var seasonings = [
    ['盐', 'Salt', '(?:食盐|盐|鹽|salt)'],
    ['胡椒', 'Pepper', '(?:胡椒粉?|pepper)'],
    ['番茄酱', 'Ketchup', '(?:(?:[番蕃]茄|西[红紅]柿)[酱醬]|(?:tomato)?ketchup|catsup)']
  ];
  var seasoning = '(?:' + seasonings.map(function (s) { return s[2]; }).join('|') + ')';
  var negative = '(?:不要[放加]?|[别不][加放]|免|no|without)';
  // “No salt and pepper” does not tell us unambiguously whether to add pepper.
  var unclearScope = new RegExp(negative + seasoning + '(?:和|&|or)?' + seasoning + '(?![a-z])');
  seasonings.forEach(function (ingredient) {
    var zh = ingredient[0], en = ingredient[1], name = ingredient[2], check = new RegExp(name, 'i');
    function add(cn, us, pattern) { notes.push([cn, us, new RegExp(pattern + '$'), check]); }
    add('不要' + zh, 'No ' + en, negative + name);
    add('少' + zh, 'Less ' + en, '(?:少[放加点]?|少一点|less|light|easyon)' + name);
    add('多放' + zh, 'Extra ' + en, '(?:多[放加点]?|多一点|extra|more)' + name);
    add(zh + '另放', en + ' on the Side', '(?:' + name + '(?:另放|单放|分开[放装]?|放旁边|on(?:the)?side|separately)|(?:另放|sideof)' + name + ')');
    add(zh, en, '(?:加上?|放|要|配)?' + name);
  });
  notes.push(['酱汁另放', 'Sauce on the Side', /(?:酱汁?另放|sauceontheside)$/]);

  function noteUpdate(line, target) {
    var a = action('update', target, '', -1, 0);
    var old = (line.note || '').trim(), slash = old.indexOf(' / ');
    if (slash > 0) {
      a.zh = old.slice(0, slash);
      a.en = old.slice(slash + 3);
    } else if (/[\u3400-\u9fff]/.test(old)) a.zh = old;
    else a.en = old;
    return a;
  }

  function appendNotes(a, found) {
    for (var i = 0; i < found.length; i++) {
      var note = found[i];
      if (note[3] && note[3].test(a.zh + ' ' + a.en)) {
        if (a.zh.split('、').indexOf(note[0]) >= 0 && a.en.split(', ').indexOf(note[1]) >= 0) continue;
        return false;
      }
      a.zh += (a.zh ? '、' : '') + note[0];
      a.en += (a.en ? ', ' : '') + note[1];
    }
    return true;
  }

  // Resolve the shop's spoken names before interpreting 七 or five as a quantity.
  function fries(text) {
    if (spokenRules && spokenRules.normalizeFries) text = spokenRules.normalizeFries(text);
    return text.replace(/([七分])[^\S\r\n]*five(?=\b|\d+[份个])/gi, function (_, kind) {
      return kind === '七' ? '芝士薯条' : '薯条';
    });
  }

  // Match the whole dish after removing known notes. A side on a kids' meal
  // or platter must never turn into a standalone order of cheese fries.
  function cheeseFriesOrder(s) {
    var dish = s.replace(/^(?:iwant|iwouldlike|idlike|illhave|giveme|letmeget|(?:can|could|may)i(?:get|have))(?:please)?/, '');
    var m = /^(\d+|an?)?([大小])?(orders?of)?(cheesefries[大小]?|[大小]cheesefries)$/.exec(dish);
    if (!m || (!m[1] && m[3] === 'ordersof') || (m[2] && /[大小]/.test(m[4]))) return s;
    var count = m[1] || (m[3] ? '1' : '');
    // The usual quantity parser expects “two orders of large ...”.
    return (/^an?$/.test(count) ? '1' : count) + (m[3] || '') + (m[2] || '') + m[4];
  }

  function numberWords(s) {
    return s.toLowerCase().replace(single, function (n) { return String(numbers.indexOf(n)); });
  }

  // Only collapse identical counts, never repeated dishes. Keep conflicting
  // counts together so the whole phrase can be reviewed, including the dish.
  function restarts(text) {
    return text.replace(/\bfour\s+seasons\b/gi, 'FourSeasons')
      .replace(compound, function (full, ten, unit) {
        return String((tens.indexOf(ten.toLowerCase()) + 2) * 10 + (unit ? numbers.indexOf(unit.toLowerCase()) : 0));
      })
      .replace(repeatedUnit, '$1')
      .replace(unitRun, function (full, prefix, run) {
        var parts = run.split(/[\s,，、]+/), last = parts.pop(), end = quantity(last);
        // “两份 十个洋葱圈” specifies two different levels of quantity.
        if (parts.length === 1 && /份$/.test(parts[0]) && /[只个颗]$/.test(last)) return prefix + parts[0] + last;
        var same = parts.every(function (part) {
          var q = quantity(part);
          return !q.rest && q.qty === end.qty && (!q.unit || q.unit === end.unit);
        });
        return prefix + (same ? last : run.replace(/[\s,，、]+/g, ' / '));
      })
      .replace(countRun, function (run) {
        var parts = numberWords(run).split(/[\s,，]+/);
        return parts.every(function (n) { return n === parts[0]; }) ? parts[0] : run.replace(/[,，]/g, ' ');
      });
  }

  function key(s) {
    var value = numberWords(s.replace(/\bfour\s+seasons\b/gi, 'FourSeasons'));
    // Retain a number boundary inside printed names like "Value #1: 3 …".
    // A real "22" still matches, but compacting "2 3" cannot create "23".
    return value
      .replace(/(\d)[\s'’()（）.:：-]+(?=\d)/g, '$1_')
      .replace(/\bw\.\s*/g, 'with').replace(/\band\b/g, '&')
      .replace(/\b(roll|wing|dumpling|nugget)s\b/g, '$1')
      .replace(/[\s'’()（）.:：-]/g, '')
      .replace(/(牛|鸡)肉(?=炒饭|捞面|米粉|炒面|芙蓉蛋)/g, '$1')
      .replace(/虾仁(?=炒饭|捞面|米粉|炒面|芙蓉蛋)/g, '虾')
      .replace(/馄饨|雲吞/g, '云吞').replace(/芥蓝/g, '芥兰').replace(/左宗棠鸡/g, '左宗鸡')
      .replace(/大份|大碗|large|quart/g, '大').replace(/小份|小碗|small|pint/g, '小')
      .replace(/套餐|combo/g, '套餐').replace(/午餐|lunch/g, '午餐');
  }

  // Whole names only. In particular, 百事可乐 is one drink, and lemonade
  // without a color cannot identify a menu item.
  var drinkNames = [
    '可口可乐|可乐|可口可樂|可樂|Coke|Coca Cola|Cola',
    '雪碧|Sprite',
    '激浪|激浪汽水|Mountain Dew|Mtn Dew|Mt Dew',
    '瓶装水|水|矿泉水|纯净水|Water|Bottled Water|Mineral Water',
    '加拿大干姜汽水|加拿大干姜|干姜汽水|姜汁汽水|姜汽水|干姜味汽水|姜味汽水|乾薑汽水|干姜水|Canada Dry|Ginger Ale|Canada Dry Ginger Ale',
    '瓶装百事|瓶装百事可乐|百事可乐|百事可樂|百事|Pepsi|Pepsi Cola|Bottled Pepsi|Pepsi Bottle|Pepsi Cola Bottle',
    '冰红茶|冰茶|Iced Tea|Ice Tea|Iced Black Tea',
    '粉色柠檬水|粉红色柠檬水|粉红柠檬水|粉柠檬水|Pink Lemonade',
    '蓝色柠檬水|蓝柠檬水|Blue Lemonade',
    '黄色柠檬水|黄柠檬水|Yellow Lemonade',
    '水果宾治|水果潘趣|水果宾治汁|Fruit Punch'
  ];
  var drinks = Object.create(null), longestDrink = 0;
  drinkNames.forEach(function (group, i) {
    function register(name) {
      var s = key(name);
      drinks[s] = 'drink:' + i;
      if (/[a-z]$/.test(s)) {
        s += /ch$/.test(s) ? 'es' : 's';
        drinks[s] = 'drink:' + i;
      }
      longestDrink = Math.max(longestDrink, s.length);
    }
    group.split('|').forEach(function (name) {
      register(name);
      if ([0, 1, 2, 4, 5].indexOf(i) < 0 || /水$/.test(name)) return;
      register(name + '汽水');
      register(name + ' Soda');
      register(name + ' Soft Drink');
    });
  });
  function drinkId(name) {
    return typeof name === 'string' ? drinks[key(name)] || '' : '';
  }
  var drinkPart = new RegExp(Object.keys(drinks).filter(function (s) { return s.length > 1; }).join('|'));
  function hasDrinkPart(name) {
    return typeof name === 'string' && drinkPart.test(key(name));
  }
  // A transcript pause can detach “Diet” or “no sugar” from a brand.
  // Look past ice instructions, but stop at another dish or drink.
  function sugarNearby(parts, i, step) {
    var restricted = /^(?:(?:无糖|無糖|零糖|少糖|低糖|不加糖|不要糖|零度|健怡)的?|diet|0(?:sugar)?|(?:no|less|without)sugar|sugarfree)$/;
    for (i += step; i >= 0 && i < parts.length; i += step) {
      var s = key(parts[i].trim().replace(/(?:\s+please|谢谢|吧)$/i, ''));
      if (!s) continue;
      if (restricted.test(s) || restricted.test(quantity(s).rest)) return true;
      var noteText = s.replace(/^with(?!out)/, '');
      if (!notes.some(function (n) { return n[4] === 'drink' && !noteText.replace(n[2], ''); })) break;
    }
    return false;
  }

  function mealNames(it) {
    var zh = it.zh.replace(/特惠餐盒$/, ''), en = it.en.replace(/ Meal Box$/, '');
    var names = [zh, en, en.replace(' with ', ' '), en.replace(' with ', ' and ')];
    var result = [];
    names.forEach(function (name) {
      ['特惠餐盒', '餐盒', 'Meal Box', 'Meal Boxes', 'Set'].forEach(function (box) {
        result.push(name + ' ' + box, box + ' ' + name);
      });
    });
    return result;
  }

  // The printed count belongs to the whole pack, including platter sides.
  function packSize(item) {
    var suffix = /\s+\((\d{1,2})\)$/.exec(item.en);
    return suffix ? +suffix[1] : 0;
  }

  function chineseNumber(n) {
    var digits = '零一二三四五六七八九';
    if (n < 10) return digits[n];
    return (n >= 20 ? digits[Math.floor(n / 10)] : '') + '十' + (n % 10 ? digits[n % 10] : '');
  }

  // Register pack labels in both spoken orders, including an outer quantity
  // such as “two orders of eight dumplings” or “两份十个洋葱圈”.
  function packNames(it, names) {
    var count = packSize(it);
    if (!count) return;
    var zh = it.zh.split('（')[0], en = it.en.replace(/\s+\(\d+\)$/, '');
    var units = /虾$/.test(zh) ? ['只', '个'] : /饺$/.test(zh) ? ['个', '颗'] : ['个'];
    var kinds = zh === '水饺' ? [zh, '蒸饺'] : zh === '蒸饺' ? [zh, '水饺'] : [zh];
    kinds.forEach(function (name) {
      if (name !== '水饺' || zh === name) names.push(name);
      [String(count), chineseNumber(count)].forEach(function (n) {
        names.push(name + n, n + name);
        units.forEach(function (unit) { names.push(name + n + unit, n + unit + name); });
      });
    });
    names.push(count + ' ' + en, count + ' pieces of ' + en, count + ' pieces ' + en,
      count + ' piece ' + en, count + ' count ' + en);
  }

  // Keep all matches until a spoken option or an existing ticket disambiguates them.
  function catalog(menu) {
    var map = Object.create(null);
    menu.forEach(function (cat) {
      cat.items.forEach(function (it, i) {
        var id = cat.id + ':' + i;
        function register(name, opt) {
          var s = key(name);
          if (s) (map[s] || (map[s] = [])).push({id:id, item:it, opt:opt});
        }
        var names = [it.zh, it.en];
        if (cat.id === 'drink') Object.keys(drinks).forEach(function (s) {
          if (drinks[s] === id) register(s, 0);
        });
        if (cat.id === 'meal') names = mealNames(it);
        if (it.o.length === 1) packNames(it, names);
        if (cat.id === 'kids' && /^儿童餐/.test(it.zh)) {
          var child = /^儿童餐\s*(\d+)\s*(.+)$/.exec(it.zh), kid = it.en.replace(/^Kids:\s*\d+\s*/, '');
          if (child) {
            var count = child[1], food = child[2], unit = food === '鸡翅' || food === '炸虾' ? '只' : '个';
            names.push('儿童餐' + food, '儿童' + food, '儿童' + food + '餐', '儿童餐' + count + unit + food,
              '儿童套餐' + food, food + '儿童餐', '儿童餐' + '零一两三四五'.charAt(+count) + unit + food,
              'Kids ' + kid, 'Kids Meal ' + kid, 'Kids Meal ' + count + ' ' + kid);
          }
        }
        if (/\(\d+\)$/.test(it.en)) names.push(it.en.replace(/\s*\(\d+\)$/, ''));
        if (/^Roast Pork /.test(it.en)) names.push(it.en.slice(6));
        if (/^House Special /.test(it.en)) names.push(it.en.replace('House Special', 'House'));
        if (it.en === 'Pepper Steak w. Onion') names.push('Pepper Steak');
        if (it.en === 'Chicken w. Broccoli') names.push('Chicken Broccoli');
        if (it.en === 'French Fries') names.push('fries');
        if (it.zh === '云吞汤') names.push('云吞', 'won ton soup');
        if (it.zh === '炸鸡翅') {
          names.push('鸡翅', 'chicken wing', 'wing');
          names.slice().forEach(function (name) { names.push(name + '套餐'); });
        }
        if (it.zh === '炸鸡翅（每只）') names.push('鸡翅每只', 'chicken wing each', 'wing each');
        if (it.zh === '捞面：虾（套餐）/ 鸡（午餐）') it.o.forEach(function (o, opt) {
          if (/^套餐/.test(o.l)) { register('虾捞面套餐', opt); register('shrimp lo mein combo', opt); }
          if (/^午餐/.test(o.l)) { register('鸡捞面午餐', opt); register('chicken lo mein lunch', opt); }
        });
        if (it.zh === '芙蓉蛋：虾（套餐）/ 叉烧（午餐）') it.o.forEach(function (o, opt) {
          if (/^套餐/.test(o.l)) { register('虾芙蓉蛋套餐', opt); register('shrimp egg foo young combo', opt); }
          if (/^午餐/.test(o.l)) { register('叉烧芙蓉蛋午餐', opt); register('pork egg foo young lunch', opt); }
        });
        if (cat.id === 'combo' && /午餐$/.test(it.zh) && it.o.length === 1) {
          var lunch = it.zh.slice(0, -2), nameEn = it.en.replace(/ Lunch$/, '');
          names.push('午餐' + lunch, 'Lunch ' + nameEn, nameEn + ' Lunch Special', 'Lunch Special ' + nameEn);
        }
        names.forEach(function (name) {
          register(name, it.o.length === 1 ? 0 : -1);
          it.o.forEach(function (o, opt) {
            var label = o.l.split(' ')[0];
            if (/^单点 [大小]$/.test(o.l)) label = o.l.slice(-1);
            if (!label) return;
            register(name + label, opt);
            if (/^[大小]$|^套餐$|^午餐$/.test(label)) register(label + name, opt);
            if (/^(套餐|午餐)$/.test(label)) register(name + ' with ' + label, opt);
            if (label === '单点') register(name + ' plain', opt);
            if (/^配/.test(label)) {
              var side = o.l.slice(label.length).trim().replace('F.R.', 'Fried Rice').replace('L.M.', 'Lo Mein');
              register(name + ' with ' + side, opt);
              if (label === '配薯条') register(name + ' with french fries', opt);
              if (label === '配芝士薯条') {
                register(name + ' with cheese fries', opt);
                register(name + ' with 芝士薯条', opt);
                register(name + ' 配 cheese fries', opt);
              }
              if (label === '配薯条' && side === 'FF') register(name + ' with fries', opt);
              if (label === '配炒饭' && side === 'FR') register(name + ' with fried rice', opt);
            }
          });
        });
      });
    });
    return map;
  }

  function quantity(s) {
    var m = /^(\d+|[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两])(只|份|个|碗|杯|[瓶罐](?!装)|听|(?:orders?|pieces?|(?:bottle(?!d)|can(?!ada)|cup)(?:s(?!prite))?)(?:of)?)?/.exec(s);
    if (!m) return {qty:0, rest:s, unit:''};
    var digits = '零一二三四五六七八九', n = m[1].replace('两', '二').split('十');
    var qty = n.length > 1 ? (digits.indexOf(n[0]) || 1) * 10 + digits.indexOf(n[1]) : Number(n[0]) || digits.indexOf(n[0]);
    return {qty:qty, rest:s.slice(m[0].length), unit:m[2] || ''};
  }

  // An unspecified soda needs a brand choice. Keep it outside the dish
  // catalog so older callers of parse() cannot turn it into a billable item.
  function soda(text) {
    if (typeof text !== 'string' || !/汽水|碳酸[饮飲]料|soda|soft[\s-]*drink/i.test(text)) return null;
    var value = restarts(text.trim().toLowerCase())
      .replace(/[\s。.!！]+$/, '')
      .replace(/(?:[\s,，]*(?:谢谢|吧|\bplease|\bthanks?|\bthank you))+$/, '')
        .replace(/^(?:(?:请|麻烦|再?帮我|再?给我|我要|还要|再来|再加|再要|来|要|加上?)\s*|(?:please|add|plus|give me|i['’]d like|i want|i['’]ll have)\s+)+/, '')
      .replace(/^(?:an?|another)\s+/, 'one ')
      .replace(/\bsoft-drink(s?)\b/g, 'soft drink$1');
    value = numberWords(value).replace(/\b(\d+)\s+more\s+/, '$1 ');
    if (/\d\s+\d|^0|[-−.。?？]/.test(value)) return null;
    var s = value.replace(/\s+/g, '');
    var name = /汽水[儿兒]?|碳酸[饮飲]料|sodapops?|sodas?|softdrinks?/.exec(s);
    if (!name) return null;
    var before = s.slice(0, name.index), after = s.slice(name.index + name[0].length);
    // “汽水两瓶去冰” is still one addition. A second count, or a number
    // without a measure after the name, cannot replace an earlier quantity.
    if (!before && after) {
      var tail = after.replace(/^[,，、]/, ''), post = quantity(tail);
      if (post.qty && !/^0/.test(tail) && /^(?:杯|瓶|罐|听|个|份|cans?|bottles?|cups?)$/.test(post.unit)) {
        before = tail.slice(0, tail.length - post.rest.length);
        after = post.rest;
      }
    }
    if (/^[杯瓶罐听个份]/.test(before)) before = '1' + before;
    var q = quantity(before);
    if (q.qty < 0 || q.qty > 99 || (!q.qty && q.rest !== before) || /^(?:只|碗|piece)/.test(q.unit)) return null;
    var result = {qty:q.qty || 1, zh:'', en:''};
    if (!after && !q.rest) return result;
    if (after && q.rest) return null;
    var ice = after ? after.replace(/^[,，、]?(?:with(?!out))?/, '') : q.rest.replace(/的$/, '');
    for (var i = 0; i < notes.length; i++) {
      var note = notes[i];
      if (note[4] === 'drink' && ice && !ice.replace(note[2], '')) {
        result.zh = note[0];
        result.en = note[1];
        return result;
      }
    }
    return null;
  }

  // Keep alternative word boundaries until the whole phrase matches. For
  // example "coke sprite" is not "cokes" followed by an unknown "prite".
  // Allow counted dishes next to drinks, never an arbitrary split of a dish.
  function joinedDrinks(s, map, personal) {
    if (!drinkPart.test(s) && s.indexOf('水') < 0) return;
    var reached = [{drink:false}], parts = [];
    for (var i = 0; i < s.length; i++) {
      if (!reached[i]) continue;
      var start = i + (/^[+&]$/.test(s.charAt(i)) && i ? 1 : 0);
      var tail = s.slice(start), q = quantity(tail);
      if (q.qty > 99 || (!q.qty && tail !== q.rest)) continue;
      var allowFood = q.qty && !drinkUnit(q.unit) && (!i || reached[i].drink);
      var limit = Math.min(q.rest.length, allowFood ? 48 : longestDrink);
      for (var n = limit; n > 0; n--) {
        var end = s.length - q.rest.length + n;
        if (reached[end]) continue;
        var name = q.rest.slice(0, n), drink = !!drinks[name];
        if (!drink) {
          if (!allowFood) continue;
          var dish = dishKey({qty:q.qty, unit:q.unit, rest:name});
          if (!map[dish] && !personal[dish]) continue;
        }
        reached[end] = {previous:i, start:start, drink:drink};
      }
    }
    if (!reached[s.length]) return;
    for (var at = s.length; at; at = reached[at].previous) parts.unshift(s.slice(reached[at].start, at));
    if (parts.length > 1) return parts;
  }

  function drinkUnit(unit) {
    return /^(?:瓶|罐|听|bottle|can|cup)/.test(unit);
  }

  // A piece and a platter have different prices, even when both are called "wings".
  function dishKey(q) {
    var wings = /^(?:炸?鸡翅|(?:fried)?(?:chicken)?wing)$/.test(q.rest);
    if (wings && /^(?:只|piece)/.test(q.unit)) return '炸鸡翅每只';
    // “Five chicken wings” counts individual wings; “five orders of chicken
    // wings” counts platters. An unqualified name still needs clarification.
    if (q.qty && !q.unit && /^(?:fried)?chickenwing$/.test(q.rest)) return '炸鸡翅每只';
    if (wings && !/^(?:份|order)/.test(q.unit)) return '';
    return q.rest;
  }

  // Only an explicit order unit can multiply a packed item's price. A bare
  // count on a platter with a named side must match its menu pack as well.
  function packChoices(q, choices) {
    if (!q.qty || /^(?:份|order)/.test(q.unit)) return choices;
    if (choices.some(function (m) { return packSize(m.item); })) {
      if (q.unit && !/^(?:只|个|piece)/.test(q.unit)) return [];
      var pieces = q.qty;
      var matches = choices.filter(function (m) { return packSize(m.item) === pieces; });
      if (matches.length) q.qty = 1;
      return matches;
    }
    if (/^(?:只|piece)/.test(q.unit)) {
      return choices.filter(function (m) { return m.item.zh === '炸鸡翅（每只）'; });
    }
    return choices;
  }

  function action(op, target, id, opt, qty) {
    return {op:op, target:target, id:id, opt:opt, qty:qty, zh:'', en:''};
  }

  function change(s, map, lines, personal, dictionary) {
    var size = /(?:换成?|改成?|变成?|to)([大小])的?$/.exec(s);
    var remove = /^(?:取消|去掉|删除|删掉|cancel|remove)|(?:取消|去掉|删掉|不要了)$/.exec(s);
    if (!size && !remove) return;
    var subject = s.replace(size ? size[0] : remove[0], '')
      .replace(/^(?:把|刚才|那个|那份|change|the)+/, '').replace(/(?:的那份|的那个|那份|的这份)$/, '');
    var q = map[subject] || personal[subject] ? {qty:0, rest:subject, unit:''} : quantity(subject);
    // A corrected name must refer to the same dish when it is cancelled.
    var dish = dishKey(q), alias = personal[dish];
    if (alias !== undefined) dictionary.matched = true;
    if (alias === false) return;
    var matches = packChoices(q, alias ? [alias] : map[dish] || []), targets = [];
    // “Cancel ten dumplings” removes one ten-piece pack, even when the
    // original ticket merged multiple packs into the same line.
    if (!q.qty && /[\d一两二三四五六七八九十]/.test(subject) &&
        matches.some(function (m) { return packSize(m.item); })) q.qty = 1;
    if (!q.rest || q.qty < 0 || q.qty > 99 || (!q.qty && q.rest !== subject)) return;
    lines.forEach(function (line, i) {
      var byName = matches.some(function (m) {
        if (drinkUnit(q.unit) && !/^drink:/.test(m.id)) return false;
        return m.item.en === line.en && m.item.zh === line.zh && (m.opt < 0 || m.item.o[m.opt].l === line.opt);
      });
      var byNote = notes.some(function (note) {
        // “Cancel ketchup” is not a request to remove a whole dish.
        if (note[3] && !/的(?:那份|这份|那个)/.test(s)) return false;
        return !q.rest.replace(note[2], '') && (line.note || '').split(/[,，、;；/]/).some(function (part) {
          return key(part) && !key(part).replace(note[2], '');
        });
      });
      if (byName || byNote) targets.push(i);
    });
    if (targets.length !== 1) return;
    var t = targets[0], old = lines[t];
    if (q.qty > old.n) return;
    if (!size) return action('remove', t, '', -1, q.qty);
    var variant = (map[key(old.zh) + size[1]] || []).filter(function (m) {
      return m.item.en === old.en && m.item.zh === old.zh && m.item.o.some(function (o) { return o.l === old.opt; });
    })[0];
    if (variant) return action('update', t, variant.id, variant.opt, q.qty);
  }

  function parse(menu, lines, text, dictionary) {
    var map = catalog(menu), actions = [], unmatched = [], pending, last, editing = false;
    var pendingDrink, lastDrink;
    var updatingNote = false, conflict = false;
    var personal = Object.create(null);
    // Only exact dish names can be substituted. Let the same parser handle
    // quantities, options, notes, editing context and sides for the whole order.
    if (dictionary) dictionary.rows.forEach(function (r) {
      var item = dictionary.item(r.id), name = key(r.alias);
      function register(s, opt) {
        var prev = personal[s];
        if (prev === false || (prev && (prev.id !== r.id || prev.opt !== opt))) personal[s] = false;
        else personal[s] = {id:r.id, item:item, opt:opt, bare:s === name};
      }
      register(name, item.o.length === 1 ? 0 : -1);
      item.o.forEach(function (o, i) {
        var size = o.l.split(' ')[0];
        if (size !== '大' && size !== '小') return;
        register(name + size, i);
        register(size + name, i);
        register(name + size + '的', i);
      });
    });
    function unknown(raw) {
      unmatched.push(raw);
      pending = last = pendingDrink = lastDrink = null;
    }
    function onlyTargetInDraft(drink) {
      var target = -1;
      for (var i = 0; i < lines.length; i++) {
        if (!!(drinkId(lines[i].zh) || drinkId(lines[i].en)) !== drink) continue;
        if (target !== -1) return -1;
        target = i;
      }
      return target;
    }
    function clause(raw) {
      raw = raw.trim();
      if (!raw) return;
      if (/[-−.]\s*\d|\d\s+\d/.test(raw)) return unknown(raw);
      var s = key(raw.replace(/^(?:请|帮我|我要|给我|来|加(?!辣|拿大)|再来|再加|再要|please\s+|add\s+|i'd like\s+)+/i, '')
        .replace(/^an?\s+/i, 'one ')
        .replace(/(?:\s+please|谢谢|吧)$/i, ''));
      if (/(?:取消|删除|去掉|删掉|不要了|换成?|改成?|cancel|remove|change)/.test(s)) editing = true;
      var edit = change(s, map, lines, personal, dictionary);
      if (edit) {
        actions.push(edit);
        pending = last = pendingDrink = lastDrink = null;
        return;
      }
      if (editing && !/^(?:再来|再加|再要|add\s+)/i.test(raw)) return unknown(raw);
      editing = false;
      var found = [], m;
      do {
        // Prefer the entire dish name, including a possible “Salt & Pepper”.
        if (map[s] || map[quantity(s).rest] || personal[s] || personal[quantity(s).rest]) break;
        m = notes.filter(function (note) { return note[2].test(s); })[0];
        if (m) {
          s = s.replace(m[2], '').replace(/(?:with|&)$/, '');
          found.unshift(m);
        }
      } while (m);
      if (s.indexOf('cheesefries') !== -1 && !map[s] && personal[s] === undefined &&
          personal[quantity(s).rest] === undefined) s = cheeseFriesOrder(s);
      if (/^[杯瓶罐听](?!装)/.test(s) && drinks[s.slice(1)]) s = '1' + s;
      var q = quantity(s.replace(/^(?:其中|另外|另)/, ''));
      if (map[s] || personal[s]) q = {rest:s, qty:0, unit:''}; // 四季、三样 are dish names.
      if (q.qty < 0 || q.qty > 99 || (!q.qty && q.rest !== s)) return unknown(raw);
      var a, iceNotes = found.filter(function (note) { return note[4] === 'drink'; });
      var ice = iceNotes.length > 0;
      var foodNotes = ice ? found.filter(function (note) { return note[4] !== 'drink'; }) : found;
      if (q.rest) {
        var dish = dishKey(q), alias = personal[dish];
        // "Three [learned name for fries] with cheese" uses the priced menu
        // item. Only a whole fries alias can qualify, never a platter side.
        if (dictionary && alias === undefined && !map[dish]) {
          var plain = personal[dish.replace(/(?:with|add|plus|加上?|配)(?:cheese|芝士|起司|奶酪)$/, '')];
          if (plain && plain.item.en === 'French Fries') {
            dictionary.matched = true;
            var size = plain.opt < 0 ? '' : plain.item.o[plain.opt].l.split(' ')[0];
            dish = size + 'cheesefries';
          }
        }
        if (alias === false) { dictionary.matched = true; return unknown(raw); }
        if (alias) dictionary.matched = true;
        var choices = packChoices(q, alias ? [alias] : (map[dish] || [])), first = choices[0];
        if (!first && !found.length) {
          var parts = joinedDrinks(s, map, personal);
          if (parts) return parts.forEach(clause);
        }
        if (!first || choices.some(function (c) {
          return c.opt !== first.opt || c.item.en !== first.item.en || c.item.zh !== first.item.zh ||
            (c.item !== first.item && JSON.stringify(c.item.o) !== JSON.stringify(first.item.o));
        })) return unknown(raw);
        // A learned name followed by a kitchen instruction can refer to a
        // previous portion. An explicit add, count or size still starts a dish.
        if (alias && alias.bare && !q.qty && found.length && key(raw).indexOf(dish) === 0) {
          var prior = -1;
          for (var j = 0; j < lines.length; j++) {
            var line = lines[j];
            if (line.id ? line.id !== first.id : line.zh !== first.item.zh || line.en !== first.item.en) continue;
            if (prior >= 0) return unknown(raw);
            prior = j;
          }
          if (prior >= 0) {
            if (/^drink:/.test(first.id) ? foodNotes.length : ice) return unknown(raw);
            if (lines[prior].note && found.some(function (note) { return !note[3]; })) return unknown(raw);
            a = noteUpdate(lines[prior], prior);
            if (lines[prior].pending) a.id = first.id;
            if (!appendNotes(a, found)) return unknown(raw);
            updatingNote = true;
            actions.push(a);
            return;
          }
        }
        a = action('add', -1, first.id, first.opt, q.qty || 1);
        if (/^drink:/.test(first.id)) {
          // A trailing kitchen instruction can skip a drink if its food
          // target is unique. Ice instructions belong only to the drink.
          var food = actions.filter(function (row) { return row.op === 'add' && !/^drink:/.test(row.id); });
          pending = null;
          last = food.length === 1 && !unmatched.length ? food[0] : null;
          if (foodNotes.length && !last) return unknown(raw);
          if ((foodNotes.length && !appendNotes(last, foodNotes)) || !appendNotes(a, iceNotes)) conflict = true;
          actions.push(a);
          lastDrink = a;
          pendingDrink = ice ? null : a;
          return;
        }
        if (ice || drinkUnit(q.unit)) return unknown(raw);
        pendingDrink = lastDrink = null;
        actions.push(a);
        pending = found.length ? null : a;
      } else {
        // “Two large beef fried rice, one no scallions, one less oil.”
        if (ice && foodNotes.length) return unknown(raw);
        a = ice ? (q.qty ? pendingDrink : lastDrink) : (q.qty ? pending : last);
        if (drinkUnit(q.unit) && !ice) return unknown(raw);
        if (!a && !q.qty && !actions.length && !unmatched.length &&
            found.length && found.every(function (note) { return note[3]; })) {
          var target = onlyTargetInDraft(ice);
          if (target < 0) return unknown(raw);
          updatingNote = true;
          a = noteUpdate(lines[target], target);
          actions.push(a);
        }
        if (!a || !found.length || q.qty > a.qty) return unknown(raw);
        if (q.qty && a.qty > q.qty) {
          a.qty -= q.qty;
          a = action('add', -1, a.id, a.opt, q.qty);
          actions.push(a);
        } else if (a === pending || a === pendingDrink) {
          actions.splice(actions.indexOf(a), 1);
          actions.push(a);
          if (ice) pendingDrink = null;
          else pending = null;
        }
      }
      if (!appendNotes(a, found)) conflict = true;
      if (ice) lastDrink = a;
      else last = a;
    }
    // A value meal can include several commas in its printed name.
    var spoken = restarts(fries(text))
      .replace(/(?:[\s.,，。!！]+(?:and\s+)?(?:that['’]?s (?:it|all)|thanks?|thank you|就这些|就这样))+[\s.,，。!！]*$/i, '')
      .replace(/(\bcheese fries\b[^,，。;；!?！？\r\n]*)(?:[,，][ \t]*|[ \t])please[.!?。！？\s]*$/i, '$1');
    var full = key(spoken), limited = /糖|零度|健怡|\b(?:diet|zero|sugar)\b/i.test(spoken);
    if (map[full] || map[quantity(full).rest]) clause(spoken);
    else if (unclearScope.test(full)) unknown(text);
    else spoken.replace(/(sweet|hot|rice|jack|chicken|shrimp)\s+and\s+(sour|spicy|gravy|jill|broccoli)/gi, '$1 & $2')
        .replace(/\bsalt\s+and\s+pepper\b/gi, 'salt & pepper')
        .replace(/([饭面汤卷翅鸡虾牛葱油辣盐精条椒酱放乐碧浪水事茶治盒餐饺只个颗冰圈角包口]|[a-z])\s*(?=(?:其中|另外|另)?(?:\d+|[一两二三四五六七八九十]+)[个颗份只碗杯罐听瓶])/gi,
          function (match, end, at, input) {
            return /蒸虾$|[水蒸煎]饺$|儿童餐$/.test(input.slice(0, at + 1)) &&
              /^(?:\d+|[一两二三四五六七八九十]+)[只个颗]/.test(input.slice(at + match.length)) ? match : end + '，';
          })
        .replace(/薯条\s*(?=(?:[大小]份?)?(?:芝士)?薯条)/g, '薯条，')
        .replace(/(再来|再加|再要|还有|然后)/g, '，$1').replace(/(还有|然后)/g, '')
        .split(/[，,、。；;！!？?\n]+|\band\b|和/gi).forEach(function (raw, i, parts) {
          if (limited && hasDrinkPart(raw) && (sugarNearby(parts, i, -1) || sugarNearby(parts, i, 1))) {
            unknown(raw.trim());
          } else clause(raw);
        });
    // A question mark is a clause boundary above, not evidence of an order.
    if (conflict || (dictionary && dictionary.matched && /[?？]/.test(text)) ||
        (updatingNote && (actions.length !== 1 || unmatched.length))) {
      return {text:text, actions:[], unmatched:[text]};
    }
    return {text:text, actions:actions, unmatched:unmatched};
  }

  var api = {parse:parse, fries:fries, drinkId:drinkId, hasDrinkPart:hasDrinkPart, soda:soda};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwLocal = api;
})();
