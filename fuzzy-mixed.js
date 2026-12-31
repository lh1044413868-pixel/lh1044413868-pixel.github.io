// Whole-dish Chinese/English alternatives for the register's candidate search.
// The caller owns counts, prices, sizes and confirmation. Never fuzzy-match
// an arbitrary substring of a larger request or join two order clauses.
(function () {
  'use strict';
  var words = Object.create(null), pairs = Object.create(null), dishes = Object.create(null);
  function key(s) { return s.toLowerCase().replace(/[’]/g,"'").replace(/[ \t　]+/g,''); }
  function term(zh,en,other) {
    var word = {zh:zh,en:en};
    (zh + '|' + en + (other ? '|' + other : '')).split('|').forEach(function (name) {
      words[key(name)] = word;
    });
    return word;
  }
  function pair(a,b,zh,en,reverse) {
    var name = [zh || a.zh + b.zh, en || a.en + ' ' + b.en];
    pairs[a.zh + '/' + b.zh] = name;
    if (reverse) pairs[b.zh + '/' + a.zh] = name;
  }
  function alias(zh,en,other) {
    other.split('|').forEach(function (x) { dishes[key(x)] = [zh,en]; });
  }

  var chicken = term('鸡','chicken','雞|鸡肉|雞肉|鸡片|chiken|chickin|chikn|奇肯|吉肯');
  var beef = term('牛','beef','牛肉|比夫'), shrimp = term('虾','shrimp','蝦|虾仁|蝦仁|shrimps|shimp|srimp');
  var pork = term('叉烧','pork','叉燒|猪肉|豬肉|roast pork|char siu');
  var veg = term('杂菜','vegetable','蔬菜|杂蔬|雜菜|菜|vegetables|veg|veggie|veggies|mixed veg|mixed vegetables');
  var house = term('本楼','house special','本樓|招牌|house'), plain = term('净','plain','淨|清');
  var tofu = term('豆腐','tofu','bean curd'), broccoli = term('芥兰','broccoli','芥蓝|芥蘭|芥藍|西兰花|西蘭花|介兰|broc|brocoli|brocli|布洛克利');
  var rice = term('炒饭','fried rice','炒飯|抄饭|fry rice|fried饭|炒rice');
  var lo = term('捞面','lo mein','捞|撈麵|捞麵|老面|劳面|lo main|low mein|low main|low mane|lo mane|lao mian|lo面');
  var foo = term('芙蓉蛋','egg foo young','芙蓉|egg foo yung|foo young|foo yung|foo yong|fu rong');
  var mei = term('米粉','mei fun','炒米粉|mai fun|mei fan|rice noodles|rice noodle|mi fen');
  var chow = term('炒面','chow mein','炒麵|chow main|chao mian|chow面');
  var yat = term('酱汁面','yat gaw mein','汁面|酱面|yat mein|yat');
  var proteins = [chicken,beef,shrimp,pork];
  proteins.concat([house,veg,plain]).forEach(function (food) {
    pair(food,rice); pair(food,lo);
    if (food !== plain) { pair(food,foo); pair(food,mei); }
    if (food !== house && food !== veg) {
      var meat = food === pork ? '猪肉' : food === shrimp ? '虾仁' : food === plain ? '净' : food.zh + '肉';
      pair(food,yat,meat + '酱汁面');
      if (food !== plain) pair(food,chow);
    }
  });
  pair(term('星洲','singapore','新加坡'),mei);
  var garlic = term('鱼香','garlic sauce','魚香|蒜香|garlic|蒜蓉|鱼香汁');
  var hunan = term('湖南','hunan','湘味'), curry = term('咖喱','curry','咖哩');
  var szechuan = term('四川','szechuan','川味|sichuan|szechwan');
  var spicy = term('麻辣','hot spicy','hot and spicy|hot & spicy');
  proteins.forEach(function (food) {
    pair(broccoli,food,null,food.en + ' broccoli',true);
    pair(veg,food,null,food.en + ' mixed veg',true);
    pair(garlic,food,null,food.en + ' with garlic sauce',true);
    if (food !== pork) [hunan,curry,szechuan,spicy].forEach(function (style) { pair(style,food,null,null,true); });
  });
  pair(veg,tofu); pair(garlic,broccoli,'鱼香芥兰','broccoli with garlic sauce',true);
  var tso = term('左宗','general tso',"左宗棠|左中|左公|general tso's|general toes|general tsos|general sao|general so|general tao|tso");
  pair(tso,chicken); pair(tso,shrimp); pair(tso,tofu);
  pair(term('芝麻','sesame','seseme'),chicken);
  pair(term('甜酸','sweet and sour','酸甜|sweet & sour|sweet sour'),chicken);
  pair(term('宫保','kung pao','宫爆|宮保|kung pow|gong bao|gong bao style'),chicken);
  pair(term('陈皮','orange','橙皮|橙|陳皮'),chicken);
  pair(term('波本','bourbon','波旁'),chicken);
  pair(term('棒棒','bonbon','bun bun'),chicken);
  pair(chicken,term('杂碎','chop suey','雜碎'));
  pair(term('青椒','pepper steak'),beef,'青椒牛','pepper steak with onion');
  pair(shrimp,term('龙糊','lobster sauce','龙虾汁|龍糊'));

  var soup = term('汤','soup','湯'), wonton = term('云吞','wonton','雲吞|馄饨|混沌');
  [wonton,term('蛋花','egg drop','egg flower'),
    term('酸辣','hot and sour','hot & sour|hot sour'),term('海鲜','seafood','海鮮'),veg,house].forEach(function (f) {
    pair(f,soup);
  });
  var noodleSoup = term('面汤','noodle soup','面soup|noodle汤|麵湯');
  var riceSoup = term('饭汤','rice soup','饭soup|rice汤|飯湯');
  [chicken,shrimp].forEach(function (food) {
    pair(food,noodleSoup);
    pair(food,riceSoup);
  });
  var cheese = term('芝士','cheese','芝司|起司|奶酪|支士|奇士|chiz|cheez|cheesy');
  var fries = term('薯条','fries','薯條|fry|frys|frize|french fries|french fry|french薯条|french薯條|弗赖斯');
  alias('薯条','french fries','french薯条|french薯條|普通fries|原味fries|plain薯条|plain薯條');
  pair(cheese,fries,null,null,true);
  pair(cheese,term('牛肉堡','steak','牛堡|牛排堡|steak堡|steak汉堡|牛肉burger'));
  pair(cheese,term('汉堡','burger','汉堡包|堡|漢堡'));
  // The final 卷 changes a sandwich to a separately priced appetizer.
  pair(cheese,term('牛肉卷','steak roll','牛排卷|steak卷|steak捲|牛肉roll|牛排roll|steak rolls|steak蛋卷|steak egg卷|steak egg roll'));
  pair(cheese,term('条','sticks','棒|stick|条子|條'));
  pair(cheese,term('软饼','soft pretzel','pretzel'));
  pair(cheese,wonton,'蟹角','cheese wontons');
  alias('芝士条','mozzarella sticks','mozarella棒|mozzarella棒|mozzarella条|mozz棒|mozz条|mozzarella芝士|mozzarella芝士条|芝士mozz sticks');
  alias('长芝士牛肉堡','cheese steak hoagie','长cheese steak|长cheesesteak堡|芝士牛肉hoagie|芝士steak hoagie|芝士牛肉sub');
  alias('鱼堡','fish sandwich','fish堡|fish汉堡|鱼burger|鱼sandwich|比目鱼sandwich');
  alias('长鱼堡','fish hoagie','长fish堡|鱼hoagie|鱼sub');
  var roll = term('卷','roll','捲|rolls'), eggRoll = term('蛋卷','egg roll','egg rolls|egg卷|egg捲|蛋roll');
  pair(term('春','spring'),roll);
  alias('蛋卷','egg roll','egg卷|egg捲|蛋roll|蛋rolls');
  pair(shrimp,roll); pair(shrimp,eggRoll,'虾卷','shrimp egg roll');
  pair(pork,eggRoll,'叉烧蛋卷','pork egg roll');
  pair(term('披萨','pizza','比萨|披薩'),roll);
  pair(term('洋葱','onion','洋蔥'),term('圈','rings','ring'));
  pair(term('蟹','crab','蟹肉'),words['条'],'蟹柳','crab sticks');
  alias('蟹角','crab rangoon','crab角|蟹rangoon|crab云吞|蟹肉wonton|蟹wonton|crab芝士云吞');
  var teri = term('照烧','teriyaki','照燒|tayaki|teyaki|teryaki|terriyaki|taiyaki|铁板照烧');
  pair(teri,chicken,'照烧鸡','teriyaki chicken');
  // Keep both the appetizer and platter discoverable for a bare chicken
  // skewer. Only a spoken teriyaki qualifier specifies the latter.
  var stick = term('串','stick','skewer|skewers|on stick|on a stick|on the stick');
  var chickenStick = term('鸡串','chicken stick','雞串|chicken串|鸡肉串|鸡stick|chicken skewer');
  pair(chicken,stick,'鸡串','chicken on the stick');
  pair(teri,chickenStick,'照烧鸡串','teriyaki chicken');
  var baby = term('小虾','baby shrimp','baby虾|baby蝦|baby虾仁|小shrimp|贝比虾|贝比shrimp');
  pair(teri,baby,'小虾串','teriyaki baby shrimp');
  pair(teri,term('小虾串','baby shrimp stick','baby虾串|baby shrimp串|小shrimp串|baby shrimp skewer'),'小虾串','teriyaki baby shrimp');
  pair(baby,stick,'小虾串','baby shrimp stick');
  var jumbo = term('大虾','jumbo shrimp','jumbo虾|jumbo蝦|大shrimp');
  pair(teri,jumbo,'大虾串','teriyaki jumbo shrimp');
  pair(teri,term('大虾串','jumbo shrimp stick','jumbo虾串|jumbo shrimp串|大shrimp串|jumbo shrimp skewer'),'大虾串','teriyaki jumbo shrimp');
  pair(jumbo,stick,'大虾串','jumbo shrimp stick');
  alias('小虾串','baby shrimp','baby虾|baby蝦|小虾stick|baby虾串|baby shrimp串|贝比虾串');
  alias('大虾串','jumbo shrimp stick','大虾stick|jumbo虾串|jumbo shrimp串');
  var wings = term('鸡翅','chicken wings','鸡翼|雞翅|鸡wings|鸡wing|wing|wings|chicken wing|chicken翅');
  alias('鸡翅','chicken wings','鸡wings|鸡wing|chicken翅|chicken鸡翅');
  pair(term('辣','hot','buffalo|buffalo hot'),wings,'辣鸡翅','hot wings');
  pair(garlic,wings,'蒜蓉鸡翅','garlic wings');
  pair(term('烧烤','bbq','燒烤|barbecue'),wings,'烧烤鸡翅','bbq wings');
  pair(term('蜜糖','honey','蜂蜜|蜜汁'),wings,'蜜糖鸡翅','honey wings');
  var fried = term('炸','fried'), steamed = term('蒸','steamed','steam');
  pair(fried,wings); pair(fried,shrimp); pair(steamed,shrimp);
  pair(fried,term('鱼','fish','魚')); pair(fried,term('带子','scallops','扇贝|scallop'));
  pair(fried,jumbo); pair(steamed,jumbo);
  var dumplings = term('饺','dumplings','饺子|餃子|dumpling');
  pair(fried,dumplings,'煎饺','fried dumplings');
  pair(steamed,dumplings,'蒸饺','steamed dumplings');
  alias('煎饺','fried dumplings','煎dumplings|煎dumpling|pan fried饺子|pan fried饺|煎饺dumplings');
  alias('炸包','sugar biscuits','糖biscuits|sugar饼|sugar炸包|炸biscuits|炸donuts|炸donut');
  alias('炸鸡肾','chicken gizzards','chicken肾|鸡gizzards|鸡gizzard|炸gizzards|炸chicken gizzards|炸鸡gizzards|fried鸡胗|fried鸡肾');
  pair(term('爆米花','popcorn'),chicken,'鸡米花','popcorn chicken');
  alias('鸡米花','popcorn chicken','chicken米花|鸡popcorn');
  pair(chicken,term('块','nuggets','nugget')); pair(chicken,term('柳','fingers','finger|tenders'));
  pair(term('无骨','boneless','無骨'),term('排骨','spare ribs','ribs'));
  var lemonade = term('柠檬水','lemonade','檸檬水');
  [term('粉色','pink','粉|粉红色'),term('黄色','yellow','黄'),term('蓝色','blue','蓝')].forEach(function (c) {
    pair(c,lemonade);
  });
  pair(term('冰','iced'),term('红茶','tea','茶'),'冰红茶','iced tea');
  pair(term('白','white'),term('饭','rice','米饭|飯'));
  pair(term('水果','fruit'),term('宾治','punch','潘趣'));
  alias('瓶装百事','pepsi','瓶装pepsi|瓶裝pepsi|百事bottle');
  alias('瓶装水','water','瓶装water|瓶裝water|bottled水|bottle of水');
  var funnel = term('漏斗','funnel');
  pair(funnel,term('蛋糕','cake'));
  pair(funnel,term('蛋糕条','cake fries','cake条|cake棒|蛋糕fries|cake sticks|蛋糕棒|蛋糕條'));
  pair(term('彩虹','rainbow'),term('冰棒','popsicle','冰棍|ice pop|pop'));
  alias('冰淇淋','ice cream','ice淇淋|冰cream|ice激凌');

  // Only match an entire pair in the table. A repeated protein, an unknown
  // word or an extra instruction cannot disappear from the request.
  function dish(s) {
    if (dishes[s]) return dishes[s];
    var split = s.split('with');
    if (split.length === 2 && proteins.indexOf(words[split[0]]) >= 0 &&
        (words[split[1]] === broccoli || words[split[1]] === veg)) {
      return pairs[words[split[0]].zh + '/' + words[split[1]].zh];
    }
    for (var i=1; i<s.length; i++) {
      var a = words[s.slice(0,i)], b = words[s.slice(i)];
      if (a && b && pairs[a.zh + '/' + b.zh]) return pairs[a.zh + '/' + b.zh];
    }
  }
  var groups = [];
  [
    ['特惠餐盒','meal box','餐盒|盒饭|特惠盒|box'], ['拼盘','platter','拼盤|特色拼盘'],
    ['套餐','combo','combination'], ['午餐','lunch','午市|lunchspecial'],
    ['单点','entree','單點|alacarte'], ['儿童餐','kids','儿童|kidsmeal'],
    ['厨师精选','chef special',"chef'sspecial|chef's"], ['小吃','appetizer','']
  ].forEach(function (g) {
    (g[0] + '|' + key(g[1]) + '|' + g[2]).split('|').forEach(function (alias) {
      if (alias) groups.push({alias:alias,group:g});
    });
  });
  groups.sort(function (a,b) { return b.alias.length - a.alias.length; });
  function variants(text) {
    if (typeof text !== 'string' || text.length > 80 || /[\r\n\d]/.test(text)) return [];
    var raw = key(text), s = raw, group;
    if (!s) return [];
    groups.some(function (g) {
      var alias = g.alias;
      if (s.length <= alias.length) return false;
      if (s.slice(-alias.length) === alias) s = s.slice(0,-alias.length);
      else if (s.indexOf(alias) === 0) s = s.slice(alias.length);
      else return false;
      group = g.group;
      return true;
    });
    s = s.replace(/^[提特铁泰踢太][里力利莉拉瑞]?(?:亚|雅|呀|牙|压|ya)(?:奇|基|琪|其|ki|key)/,'teriyaki');
    var name = dish(s);
    if (!name) return [];
    var zh = name[0] + (group ? group[0] : ''), en = name[1] + (group ? ' ' + group[1] : '');
    if (key(zh) === raw || key(en) === raw) return [];
    return [zh,en];
  }
  var api = {variants:variants};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwFuzzyMixed = api;
})();
