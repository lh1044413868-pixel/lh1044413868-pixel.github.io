// A spoken menu index, built from the current register. Prices, option
// positions and dish identities always come from the actual menu.
(function () {
  'use strict';

  // Common names which aren't literal substrings of the printed menu.
  // A shared name registers every matching category, never just the first.
  var also = {
    '芥兰鸡':'鸡芥兰|broccoli chicken', '芥兰牛':'牛芥兰|broccoli beef', '芥兰虾':'虾芥兰|broccoli shrimp',
    '芥兰叉烧':'叉烧芥兰', '白菜叉烧':'叉烧白菜', '白菜虾':'虾白菜',
    '杂菜叉烧':'叉烧杂菜|pork vegetables', '杂菜豆腐':'豆腐杂菜',
    '青椒牛':'pepper steak|steak peppers', '排骨尾':'骨尾|rib tips',
    '蘑菇鸡片':'蘑菇鸡|鸡片炒蘑菇|moo goo gai pan chicken|mushroom chicken',
    '宫保鸡':'宫保鸡丁', '棒棒鸡':'棒棒鸡丝', '陈皮鸡':'橙鸡|橙皮鸡',
    '甜酸鸡':'sweet sour', '左宗鸡':'左宗|general tso', '左宗豆腐':'general tso tofu',
    '麻辣虾':'辣虾|spicy shrimp', '麻辣鸡':'辣鸡|spicy chicken',
    '虾龙糊':'龙糊|龙虾汁虾|lobster sauce shrimp',
    '蒜蓉牛油青口':'蒜蓉青口|黄油蒜蓉青口|garlic mussels|garlic butter mussels',
    '豆豉青口':'豉汁青口|豆豉炒青口|black bean mussels',
    '炸鸡翅':'鸡翅|chicken wings|fried wings|wings', '炸虾':'炸虾仁|crispy shrimp',
    '炸鱼':'炸鱼片|fish', '炸鸡肾':'鸡胗|鸡肾|炸鸡胗|chicken gizzards',
    '炸带子':'带子|炸扇贝|扇贝|scallops', '鸡块':'炸鸡块|nuggets',
    '蟹柳':'蟹棒', '鸡柳':'炸鸡柳|鸡条|chicken tenders|tenders',
    '辣鸡翅':'辣翅|hot wings|buffalo wings|buffalo chicken wings',
    '蒜蓉鸡翅':'蒜香翅|蒜香鸡翅|garlic wings|garlic chicken wings',
    '烧烤鸡翅':'烤翅|bbq wings|barbecue wings', '蜜糖鸡翅':'蜜汁翅|蜜汁鸡翅|honey wings',
    '无骨排骨':'无骨排|boneless ribs', '鸡串':'鸡肉串',
    '春卷':'炸春卷|crispy spring roll', '披萨卷':'比萨卷',
    '叉烧蛋卷':'蛋卷|猪肉蛋卷|egg roll', '虾卷':'鲜虾蛋卷|虾蛋卷|shrimp egg roll',
    '芝士牛肉卷':'牛肉卷|芝士牛排卷|cheesesteak egg roll|steak roll',
    '蟹角':'芝士云吞|蟹肉云吞|crab rangoon|cheese wonton', '洋葱圈':'炸洋葱圈',
    '薯条':'普通薯条|原味薯条|plain fries', '芝士薯条':'cheesy fries',
    '芝士条':'芝士棒|炸芝士条|mozz sticks|mozzarella sticks|cheese sticks',
    '炸包':'糖包|炸糖包|炸馒头|chinese donuts|sugar donuts',
    '水饺':'蒸饺|steamed dumplings', '蒸饺':'水饺', '煎饺':'锅贴|pan fried dumplings|potstickers',
    '云吞汤':'云吞|wonton', '蛋花汤':'蛋花|鸡蛋花汤|egg drop|egg flower soup',
    '杂菜汤':'菜汤|vegetable soup', '本楼汤':'招牌汤|house soup',
    '白饭':'白米饭|plain rice|steamed rice',
    '芝士汉堡':'芝士堡|burger with cheese|burger', '牛肉堡':'牛堡|原味牛肉堡|steak sandwich|plain steak sandwich',
    '芝士牛肉堡':'芝士牛堡|cheesesteak sandwich', '鱼堡':'鱼汉堡|比目鱼堡|flounder sandwich|fish sandwich',
    '长鱼堡':'长条鱼堡|fish sub|long fish sandwich',
    '长芝士牛肉堡':'长芝士牛堡|长条芝士牛肉堡|cheesesteak sub',
    '芝士汉堡配薯条':'芝士堡薯条|芝士汉堡带薯条|burger fries|cheeseburger fries',
    '芝士牛肉堡配薯条':'芝士牛堡薯条|芝士牛肉堡带薯条|steak fries|cheesesteak fries',
    '冰红茶':'冰镇红茶|iced black tea', '瓶装水':'bottle of water',
    '水果宾治':'宾治|水果潘趣|punch|fruit punch drink',
    '冰淇淋':'雪糕|冰激凌', '混口味':'雪糕混合口味|冰淇淋混合口味|mixed flavors|mixed ice cream flavors',
    '芝士软饼':'芝士饼|芝士椒盐软饼|cheese pretzel|soft pretzel with cheese',
    '漏斗蛋糕':'漏斗糕|炸漏斗蛋糕|regular funnel cake', '漏斗蛋糕条':'漏斗条|漏斗糕条|funnel fries|funnel cake sticks',
    'Twix / Snickers 雪糕':'士力架|士力架雪糕|twix 雪糕|twix雪糕|snickers 雪糕|snickers雪糕|twix bar|snickers bar|twix ice cream bar|snickers ice cream bar',
    'Jack & Jill 雪糕 / 甜筒':'甜筒|坚果甜筒|jack and jill|nut cone',
    '彩虹冰棒':'彩虹冰棍|rainbow pop|rainbow ice pop'
  };
  var groups = {
    combo:'套餐|combo|combination', lunch:'午餐|午市|lunch special|lunch',
    meal:'特惠餐盒|特惠盒|餐盒|meal box|box|set', platter:'特色拼盘|拼盘|platter',
    chef:"厨师精选|招牌|chef's special|chef special|chef's", kids:'儿童餐|儿童|kids meal|kids|kid',
    app:'小吃|appetizer', side:'配菜|side of', main:'单点|单叫|a la carte|entree'
  };
  var groupRules = [];
  Object.keys(groups).forEach(function (group) {
    groups[group].split('|').forEach(function (word) {
      var space = /^[a-z]/.test(word) ? '\\s+' : '\\s*';
      groupRules.push({group:group, re:new RegExp('^(?:' + word + ')' + space + '|' + space + '(?:' + word + ')$','i')});
    });
  });
  function normal(s) {
    return s.toLowerCase().replace(/[’]/g,"'").replace(/\b(?:w\.|with\b|and\b|in\b|style\b)|&/g,' ')
      .replace(/\broast\s+pork\b/g,'pork')
      .replace(/\b(?:veggies?|vegs?|vegetables?)\b/g,'vegetable')
      .replace(/\b(?:chef|tso|kid)'s\b/g,function (x) { return x === "kid's" ? 'kids' : x.slice(0,-2); })
      .replace(/\b(bon bon|kung pow|sichuan|mai fun|rice noodles?|yung|cheese ?burger|cheese ?steak|b-b-q|broc)\b/g,function (s) {
        return {'bon bon':'bonbon','kung pow':'kung pao','sichuan':'szechuan','mai fun':'mei fun',
          'rice noodle':'mei fun','rice noodles':'mei fun','yung':'young','b-b-q':'bbq','broc':'broccoli'}[s] || s.replace(' ','');
      })
      .replace(/\b(wing|onion|dumpling|roll|stick|shrimp|noodle|nugget|rib|tip|finger|scallop|tender|gizzard|wonton|doughnut|donut|biscuit|mussel)s\b/g,'$1')
      .replace(/(?:西兰花|西蘭花|芥蓝)/g,'芥兰').replace(/牛肉(?!堡|卷)|鸡肉|虾仁/g,function (s) { return s.charAt(0); })
      .replace(/蔬菜|杂蔬/g,'杂菜').replace(/起司|奶酪/g,'芝士').replace(/左宗棠/g,'左宗')
      .replace(/川味/g,'四川').replace(/湘味/g,'湖南').replace(/湖南式/g,'湖南')
      .replace(/酸甜/g,'甜酸').replace(/海鲜烩/g,'海鲜荟').replace(/(叉烧|虾)炒(?=芥兰|白菜|青口)/g,'$1')
      .replace(/鸡片$/,'鸡').replace(/([粉黄蓝])色?的?(?=柠檬水)/g,'$1色')
      .replace(/[-\s]+/g,' ').trim();
  }

  function create(menu) {
    var exact = Object.create(null), rows = [], items = Object.create(null), duplicates = {}, seen = Object.create(null);
    function register(row, s, opt, note) {
      var name = normal(s);
      if (!name) return;
      var bucket = exact[name] || (exact[name] = []);
      if (!bucket.some(function (x) { return x.row === row && x.opt === opt && x.note === note; })) {
        bucket.push({row:row,opt:opt,note:note});
      }
    }
    menu.forEach(function (cat) {
      cat.items.forEach(function (dish,i) {
        var group = cat.id, id = group + ':' + i;
        var zh = dish.zh.replace(/（.*?）$/,'').replace(/(特惠餐盒|午餐)$/,'');
        var en = dish.en.replace(/\s*\((?:\d+|add|each|Bottle|Flounder)\)$/i,'').replace(/ (?:Meal Box|Lunch)$/,'');
        var row = {id:id, group:group, dish:dish, zh:normal(dish.zh), en:normal(dish.en.replace(/ \(\d+\)$/,''))};
        var signature = JSON.stringify([dish.zh,dish.en,dish.o]);
        if (seen[signature]) duplicates[id] = duplicates[seen[signature]] = true;
        seen[signature] = id;
        rows.push(row);
        items[id] = row;
        function add(s) { register(row,s); }
        function aliases(s) { if (s) s.split('|').forEach(add); }
        if (group === 'combo' && /：/.test(zh)) {
          // These two menu rows change protein between lunch and dinner.
          var lo = /^捞面/.test(zh);
          register(row,lo?'虾捞面':'虾芙蓉蛋',0);
          register(row,lo?'虾捞':'虾芙蓉',0);
          register(row,lo?'shrimp lo mein':'shrimp foo young',0);
          if (!lo) register(row,'shrimp egg foo young',0);
          register(row,lo?'鸡捞面':'叉烧芙蓉蛋',1);
          register(row,lo?'鸡捞':'叉烧芙蓉',1);
          register(row,lo?'chicken lo mein':'pork foo young',1);
          if (!lo) register(row,'pork egg foo young',1);
          return;
        }
        if (group === 'kids') {
          if (/^Value/.test(en)) {
            var number = en.match(/#(\d+)/)[1], digit = number === '1' ? '一' : '二';
            [number,digit,number === '1'?'one':'two'].forEach(function (n) {
              ['value ','value #','value meal ','value number ','value meal number '].forEach(function (w) { add(w+n); });
              add('超值'+n+'号'); add('超值餐'+n+'号'); add(n+'号超值餐');
            });
            return;
          }
          zh = zh.replace(/^儿童餐\s*\d+\s*/,'');
          en = en.replace(/^Kids:\s*\d+\s*/,'');
          if (zh === '鸡翅') add('wings');
          if (zh === '炸虾') add('shrimp');
        }
        if (group === 'wings') {
          aliases('散点鸡翅|单只鸡翅|按只卖的鸡翅|按只鸡翅|individual wings|chicken wings by the piece|wing each|鸡翅|chicken wings|wings');
        }
        add(zh); add(en); aliases(also[zh]);
        if (group === 'platter' && zh === '鸡串') aliases('照烧鸡|照烧鸡串|chicken teriyaki');
        if (zh === '棒棒鸡') add('bun bun');
        if (zh === '芥兰鸡') add('chicken broth');
        if (zh === '鸡面汤 / 鸡饭汤') add('chicken broth');
        if (zh === '芝士条') add('mo sticks');
        if (group === 'drink') { add(zh+'汽水'); add(en+' soda'); }
        if (group === 'ice' && zh === '冰淇淋') {
          row.dish.o.forEach(function (o,k) {
            var unit = o.l.split(' ').slice(1).join(' ').toLowerCase();
            if (!/^(cup|half pint|pint|quart)$/.test(unit)) return;
            register(row,unit + ' of ice cream',k);
            register(row,'ice cream ' + unit,k);
            if (unit === 'cup') ['杯装冰激凌','杯装冰淇淋'].forEach(function (n) {register(row,n,k);});
          });
        }
        if (group === 'soup' && /面汤 \//.test(zh)) {
          var meat = zh.charAt(0), protein = en.split(' ')[0];
          ['面','饭'].forEach(function (v,j) {
            var type = j ? 'Rice' : 'Noodle', note = {zh:v === '面'?'面':'米饭',en:type};
            register(row,meat+v+'汤',undefined,note);
            register(row,protein+' '+type+' soup',undefined,note);
            register(row,protein+' '+type,undefined,note);
          });
        }
        if (group === 'side' && /配汁$/.test(zh)) {
          var source = zh.replace(/饭配汁$/,'');
          add(source+'汁饭'); add(source+'饭浇汁'); add(en.split(' ')[0]+' gravy');
          if (source === '白') add('浇汁饭');
        }
        if (group === 'combo' || group === 'meal') {
          if (/捞面$|芙蓉蛋$/.test(zh)) {
            add(zh.slice(0,-1)); add(en.replace('Egg Foo','Foo'));
          }
        }
        var garlic = /^鱼香(.+)$/.exec(zh);
        if (garlic) {
          var main = en.split(' ')[0];
          add('garlic '+main); add(main+' garlic'); add('蒜香'+garlic[1]); add(garlic[1]+'配鱼香汁');
        }
        if (/^咖喱/.test(zh)) {
          var curry = en.replace(/^Curry\s+/i,'') + ' curry';
          add(curry); add(curry+' sauce'); add(en+' sauce');
        }
        if (/^湖南|^四川/.test(zh)) add(en.split(' ').reverse().join(' '));
        if (/^(?:fr|lm|efy|ygm|mf|cm)$/.test(group)) {
          var base = {fr:'炒饭',lm:'捞面',efy:'芙蓉蛋',ygm:'酱汁面',mf:'米粉',cm:'炒面'}[group];
          var food = zh.slice(0,-base.length), shortFood = {杂菜:'菜',叉烧:'叉',牛肉:'牛',鸡肉:'鸡',虾仁:'虾'}[food] || food;
          var title = {fr:'fried rice',lm:'lo mein',efy:'egg foo young',ygm:'yat gaw mein',mf:'mei fun',cm:'chow mein'}[group];
          var proteinName = normal(en).replace(title,'').trim();
          var shortName = proteinName.replace('house special','house');
          var suffix = {fr:'饭',lm:'捞',efy:'芙蓉',ygm:'汁面',mf:'米',cm:'炒'}[group];
          add(title+' '+proteinName);
          add(shortName+' '+title);
          add(shortFood+suffix); add(food+suffix); add(shortFood+base);
          if (food === '净') {add('清'+base);add('regular '+title);}
          if (food === '本楼') {add('招牌'+base);add('special '+title);}
          if (group === 'ygm') { add(food+'酱面'); add(shortName+' yat'); add(shortName+' yat mein'); }
          if (group === 'efy') {add(shortName+' foo young');if (food==='叉烧') add('猪肉芙蓉蛋');}
          if (group === 'cm' && food === '叉烧') add('猪肉炒面');
          // Plain rice is white rice. Only "plain fried rice" names 净炒饭.
          if (group === 'fr') {if (food !== '净') add(shortName+' rice'); add(shortFood+'炒');}
          if (group === 'lm') add(shortName+' noodles');
          if (group === 'mf') {add(food+'炒米粉');if (food==='星洲'){ add('新加坡米粉'); add('Singapore noodles'); }}
        }
      });
    });
    function readPart(text) {
      var s = text.trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ')
        .replace(/^(?:(?:can i (?:get|have)|give me|i want|i'd like|please|add|another|an?) |(?:再来|再加|请给我|来|我要|给我|请)\s*)/,'')
        .replace(/(?: please|谢谢)$/,'').trim();
      var group = '', size = '', qty = 1, unit = '', pack = 0;
      // Some menu names start with numbers. Look them up before interpreting
      // an outer count, and never treat a meal number as its quantity.
      var number = /^(?:([1-9]\d?)\s*(?!\d)|([一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两])|((?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty[ -](?:one|three))\b))\s*(份|个|只|颗|瓶|杯|碗|(?:pieces?|orders?|bottles?|cups?)\b(?: of\b)?)?\s*/;
      var count = number.exec(s);
      if (count && !/^(?:四川|四季|三样|four seasons?\b)/.test(s) && !exact[normal(s)] && !/^\d+\s*(?:炸带子|洋葱圈)\s*\+/.test(s)) {
        qty = amount(count);
        unit = count[4] || '';
        s = s.slice(count[0].length);
        if (!s || qty < 1 || qty > 99) return null;
      }
      var suffix = /(?:^|\s)(twenty[ -](?:one|three)|eight|ten|[1-9]\d?) pieces?$|([二十]{1,2}[一三]?|八|十|[1-9]\d?)\s*[只个颗]装?$/.exec(s);
      if (suffix) {
        var n = number.exec(suffix[1] || suffix[2]);
        if (!n || count && !/份|order/.test(unit)) return null;
        pack = amount(n);
        s = s.slice(0,suffix.index).trim();
      }
      // Qualifiers anchor the intended section. A partial name without one
      // can show several buttons, including the same name at different prices.
      groupRules.some(function (r) {
        if (!r.re.test(s)) return false;
        group = r.group;
        s = s.replace(r.re,'').trim();
        return true;
      });
      if (group === 'kids') s = s.replace(/ meal$/,'');
      if (group === 'chef' && /(?:饭|面|芙蓉蛋|米粉|汤)$/.test(s)) { s = '本楼' + s; group = ''; }
      var spec = /^(?:large|small|pint|quart)\s+|^[大小](?:份|碗|号|的)?\s*|\s+(?:large|small|pint|quart)$|[大小](?:份|碗|号|的)$/.exec(s);
      if (spec && !/^(?:(?:pint|quart) of ice cream|ice cream (?:half pint|pint|quart))$/.test(s) &&
          (!/^[大小](?:虾|蝦|吃|\s*shrimp\s*串)|^(?:大|小)$/i.test(s) ||
          /^[大小][虾蝦](?:[炒抄吵]饭|[捞老佬]面|米粉|炒面|芙蓉蛋)$/.test(s))) {
        size = /大|large|quart/.test(spec[0]) ? '大' : '小';
        s = s.replace(spec[0],'');
      }
      return {term:normal(s),raw:s,group:group,size:size,qty:qty,unit:unit,pack:pack};
    }
    function amount(n) {
      if (n[1]) return Number(n[1]);
      if (n[3]) return /^twenty/.test(n[3]) ? /one$/.test(n[3]) ? 21 : 23 :
        'zero one two three four five six seven eight nine ten eleven twelve'.split(' ').indexOf(n[3]);
      var digits = '零一二三四五六七八九', parts = n[2].replace('两','二').split('十');
      return parts.length === 1 ? digits.indexOf(parts[0]) :
        10 * (digits.indexOf(parts[0]) || 1) + digits.indexOf(parts[1]);
    }
    function variant(entry, part) {
      var row = entry.row, options = row.dish.o, g = part.group, has = row.group;
      if (g === 'main') {
        if (!/^(?:pork|ck|beef|sea|veg|fr|lm|mf|efy|cm|ygm|soup|app|steak|wings)$/.test(has)) return;
      } else if (g === 'combo' || g === 'lunch') {
        if (has !== 'combo') return;
      } else if (g && has !== g) return;
      if (/瓶|杯|bottle|cup/.test(part.unit) && has !== 'drink') return;
      if (part.unit === '碗' && !/^(soup|fr|lm|mf|cm|ygm)$/.test(has)) return;
      var size = part.size, opt = entry.opt, pack = /\s+\((\d+)\)$/.exec(row.dish.en);
      if (g === 'combo' || g === 'lunch' || size) {
        var label = size || (g === 'combo' ? '套餐' : '午餐');
        var pos = options.map(function (o) { return o.l.split(' ')[0]; }).indexOf(label);
        if (pos < 0 || opt != null && opt !== pos) return;
        opt = pos;
      }
      var qty = part.qty, explicit = /份|order/.test(part.unit);
      if (part.pack && (!pack || +pack[1] !== part.pack)) return;
      if (pack && !explicit && (qty > 1 || /个|只|颗|piece/.test(part.unit))) {
        if (+pack[1] !== qty) return;
        qty = 1;
      }
      if (!pack && /只|颗|piece/.test(part.unit) && has !== 'wings') return;
      if (has === 'kids' && !explicit && part.qty > 1) return;
      if (opt == null) opt = options.length === 1 ? 0 : -1;
      var a = {id:row.id, op:'add', target:-1, opt:opt, qty:qty, zh:'', en:''};
      if (entry.note) { a.zh = entry.note.zh; a.en = entry.note.en; }
      return a;
    }

    function lookup(text, strict, standalone) {
      if (!text || text.length > 90 || /[?？,，、;；！!\r\n]|[不免改换删去减别忌]|过敏|取消|不要|另放|\b(?:allerg\w*|no|not|without|instead|except|cancel|remove|change|hold|less|extra|diet|zero|sugar[ -]free)\b/i.test(text)) return;
      if (standalone && /^side of (?:french |cheese )?fries$/i.test(text)) {
        text = /cheese/i.test(text) ? 'cheese fries' : 'french fries';
      }
      var p = readPart(text);
      if (standalone && /^four$/i.test(text)) p = {term:'four',raw:text,qty:1,unit:'',size:'',group:''};
      if (!p || !p.term || !standalone && /^(?:cheese|芝士|ice|four|鸡|虾|牛)$/.test(p.term) ||
          /^(?:pepper|salt|sauce|ketchup|side|with|hot|sour|spicy|sweet|fresh|large|small|单点|加料|调料|胡椒|番茄|炒|加)$/.test(p.term)) return;
      var list = exact[p.term] || [], partial = !list.length;
      var broad = !p.group && /^(?:左宗|general tso|辣鸡|鸡米|fish|叉烧炒|牛炒|鸡炒|虾炒|叉炒|(?:pork|beef|shrimp|chicken) rice)$/.test(p.term);
      if (partial || broad && !strict) {
        var protein = standalone && /^(?:鸡|虾|牛)$/.test(p.term);
        if (strict || !protein && p.term.length < (/[\u3400-\u9fff]/.test(p.term) ? 2 : 3) || /^(?:with|and|from|on|for|to|the|order|if|is|of)\b/i.test(p.raw)) return;
        var hits = [];
        rows.forEach(function (r) {
          var value = /[\u3400-\u9fff]/.test(p.term) ? r.zh : r.en;
          var at = value === r.en ? (' '+value).indexOf(' '+p.term) : value.indexOf(p.term);
          if (at < 0) return;
          if (r.group === 'kids' && !/^(?:kid|儿童|value|超值|\d)/.test(p.term)) return;
          hits.push({row:r,rank:at === 0 ? 0 : 1,len:value.length});
        });
        hits.sort(function (a,b) {return a.rank-b.rank || a.len-b.len;});
        list = list.concat(hits);
      }
      if (!list.length) return;
      var ids = [], actions = {}, explicit = !!p.group;
      list.forEach(function (e) {
        var id = e.row.id;
        if (actions[id] || (!explicit && e.row.group === 'kids' && !/^(?:kid|儿童|超值|value|[一二\d]号|\d)/.test(p.term))) return;
        // Mixed-protein combo entries only have meaning with the matching
        // option. Do not bind an unrelated plain order to that option.
        if (e.row.group === 'combo' && /：/.test(e.row.dish.zh) && !explicit && !partial) return;
        var a = variant(e,p);
        if (!a) return;
        ids.push(id);actions[id] = a;
      });
      if (!ids.length) return;
      var item = items[ids[0]];
      var doubtful = /^(?:broccoli|broth|chicken broth|mo sticks?|bun bun|burger|steak fries|burger fries|fish|鸡饭|牛饭|虾饭|叉饭|粉|蓝|黄|pink|blue|yellow|punch|雪糕|海鲜|芝士|cheese|棒棒|蒜香虾|鸡米|虾米|蛋卷|辣鸡|甜酸|左宗|garlic|wings?|chicken wings?|鸡翅)$/.test(p.term);
      var strong = !partial && !broad && !doubtful && ids.length === 1 &&
        !/(?:burger|steak)\s+(?:and|&)\s+(?:french\s+)?fries/i.test(p.raw) &&
        !/^(?:egg drop|(?:beef|chicken|shrimp|pork) broc)$/.test(p.raw) &&
        (explicit || !/^(?:chef|combo|meal|ice)$/.test(item.group) ||
          item.group === 'ice' && actions[ids[0]].opt >= 0 && /\bice cream\b/.test(p.term)) &&
        !(p.term === 'teriyaki' || p.term === '鸡串' || p.term === '虾串');
      var choices = {ids:ids, qty:p.qty, size:p.size, servings:/份|order/.test(p.unit), actions:actions,
        name:partial ? p.term : ''};
      return {part:p, strong:strong, choices:choices, exact:!partial};
    }
    // Use only whole printed names to undo pauses, never the looser
    // prefix index. "Cheese steak. Roll." is one appetizer. A count,
    // order change or second speaker must still start a separate clause.
    var printed = Object.create(null), valueMeals = Object.create(null);
    function phraseKey(s) {
      return s.toLowerCase().replace(/\bw\.\s*/g,'with ').replace(/&/g,' and ')
        .replace(/[:：\s'’()（）\-]/g,'').replace(/\+/g,'加');
    }
    function remember(s) {
      if (s) printed[phraseKey(s)] = true;
    }
    rows.forEach(function (r) {
      var d = r.dish;
      if (/^Value #/.test(d.en)) {
        [d.zh,d.en].forEach(function (s) {
          valueMeals[phraseKey(s).replace(/[,，、。.]/g,'')] = d.en;
        });
      }
      remember(d.zh); remember(d.en);
      remember(d.zh.replace(/（.*?）/g,''));
      remember(d.en.replace(/\s*\((?:\d+|each|add|flounder|bottle)\)$/i,''));
    });
    ['Chicken noodle soup','Chicken rice soup','Shrimp noodle soup','Shrimp rice soup',
     '鸡面汤','鸡饭汤','虾面汤','虾饭汤','Shrimp lo mein','Chicken lo mein',
     'Pork egg foo young','Shrimp egg foo young','虾捞面','鸡捞面','虾芙蓉蛋','叉烧芙蓉蛋',
     'Bottled Pepsi','Twix 雪糕','Jack and Jill 雪糕','One Fried Chicken Wing'].forEach(remember);

    function repair(s) {
      if (s.length > 130 || /[?？!！\r\n]/.test(s)) return '';
      var value = valueMeals[phraseKey(s).replace(/[,，、。.]/g,'')];
      if (value) return value;
      if (!/[，,、。.…·]/.test(s) || /\d[.,，]\d/.test(s)) return '';
      var cleaned = s.replace(/\bw\.\s*/gi,'with ').replace(/[，,、。.…·]+/g,' ').trim()
        .replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,'$1').replace(/\s+/g,' ');
      return whole(cleaned) ? cleaned : '';
    }
    function whole(s) {
      if (s.length > 96 || /[?？\n]|(?:取消|改成|换成|再来|再加|不要|不放|少放|另加|过敏)|\b(?:no|without|extra|change|cancel|add|another|allergy)\b/i.test(s)) return false;
      var core = s.replace(/\s*(?:拼[盘盤]|套餐|午餐|\bplatter|\bcombo|\blunch)$/i,'').trim();
      if (printed[phraseKey(core)]) return true;
      core = core.replace(/^(?:(?:[1-9]\d?|[一两二三四五六七八九十]+)\s*(?:份|个|只|颗|碗|杯|瓶)?\s*|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:orders? of )?)/i,'')
        .replace(/^(?:[大小](?:份|碗|的)|large\b|small\b|quart\b|pint\b)\s*/i,'');
      return !!printed[phraseKey(core)];
    }
    function join(parts) {
      if (parts.length < 2) return parts;
      var out = [];
      for (var i=0; i<parts.length; i++) {
        var left = parts[i], right = parts[i+1];
        if (right && !/^(?:再|还有|另|然后|多|少|改|换|不要|\b(?:another|plus|also|add)\b)/i.test(right)) {
          var both = left + (/[\u3400-\u9fff]$/.test(left) && /^[\u3400-\u9fff]/.test(right) ? '' : ' ') + right;
          if (whole(both)) { left = both; i++; }
        }
        out.push(left);
      }
      return out;
    }
    // Two short names in a list may each need different candidates. Never
    // break up a menu name, a packaged meal, a possible side or a modifier.
    function list(s) {
      var parts = s.split(/\s+and\s+|\s*和\s*/i);
      if (parts.length !== 2 || whole(s) || lookup(s,true) ||
          /(?:配|加|换|改|去|免|不|少|另|过敏|\b(?:with|add|plus|instead|without|allerg\w*|extra|no|on the side)\b)/i.test(s)) return;
      var a = lookup(parts[0],true), b = lookup(parts[1],true);
      if (!a || !b || a.choices.ids.concat(b.choices.ids).some(function (id) {
        return /^(?:steak|platter|wings|kids|side|drink|ice):/.test(id);
      })) return;
      if (/^(?:sauce|rice|fried rice|lo mein|fries|french fries|薯条|饭|面|炒饭|捞面)$/.test(b.part.term)) return;
      return parts;
    }
    // A near match can only propose a real menu item with a compatible
    // category, pack count and size. The caller still needs a staff tap.
    function proposal(id,p) {
      var row = items[id];
      if (!row || !p || !p.term) return;
      if (row.group === 'combo' && /：/.test(row.dish.zh)) {
        if (!/^(combo|lunch)$/.test(p.group)) return;
        var shrimp = /虾|蝦|shrimp/i.test(p.term);
        if (shrimp !== (p.group === 'combo')) return;
      }
      if (row.group === 'kids' && p.group !== 'kids' && !/超值|value/i.test(p.term)) return;
      return variant({row:row},p);
    }
    return {lookup:lookup,join:join,list:list,whole:whole,repair:repair,duplicates:duplicates,
      readPart:readPart,proposal:proposal};
  }
  // Registers reuse the same immutable menu throughout each shift.
  var current, cache;
  function index(menu) {
    if (current !== menu) { cache = create(menu); current = menu; }
    return cache;
  }
  var api = {create:index};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwCatalog = api;
})();
