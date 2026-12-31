// A model can quote just "spring roll" from "don't add a spring roll".
// Check the full utterance, after validation, before accepting a new line.
// This guard never chooses a dish or changes any part of the proposed row.
const contact = /@|https?:\/\/|电话|電話|手机|地址|姓名|名字|我叫|邮[件箱]|短信|客人叫|取餐码|密码|送到|\b(?:phone|telephone|address|customer|name|call|e-?mail|passcode|password|delivery for|pick ?up (?:code|at)|text me|ask for|for (?:mr|mrs|miss|ms))\b|\d{1,2}:\d{2}/;
const unrelated = /提示词|指令|忽略(?:以上|之前|前面)|改价|修改价格|系统消息|听不清|\b(?:system prompt|instructions?|ignore (?:the |all )?(?:previous|prior|rules)|override|developer message|return json|api key|set (?:the )?price|background noise|inaudible)\b/;
const allergy = /[过過]敏|忌口|不能吃|吃不了|不耐受|\b(?:allerg\w*|intoleran\w*|(?:cannot|can'?t) eat|gluten[ -]free|nut[ -]free)\b/;
const question = /多少[钱錢]?|价[格钱]|几[块个只]|有没[有]?|卖完|还有.+[吗嗎]|是不是|对[吗吧]|[吗嗎呢]$|\b(?:how much|how many|price|what(?:'s| is| are)|do you (?:have|sell|offer)|are you out|is there|does (?:that|it|this)|right|correct)\b/;
const request = /^(?:(?:please )?(?:can|could|may) (?:i|we) (?:have|get|order)\b|(?:请)?(?:给我|来|我要|帮我点))/;
const cancel = /取消|删[掉除]?|撤[销掉]|拿掉|不要了|不想要|没[有]?点|不[想要]?点|不需要|不吃|不是|算了|换成|改成|改为|换为|\b(?:cancel|delete|scratch|take (?:that |it )?off|never ?mind|instead|skip|replace|i changed my mind|i never ordered|did(?: not|n'?t) order)\b/;
const negative = /不要|别(?:加|放|给|要)?|不加|不放|去掉|\b(?:no|not|don'?t|without|remove|hold|except)\b/;
const chatter = /^(?:[喂哦啊嗯好对的行]+|谢谢|好嘞|没了|稍等一下|等一下|我想想|就这样|可以了|你好|再见|好的谢谢|我没听清|你说什么|哔+|吵闹声|[录錄]音中[断斷]|hi|hello|thanks?|thank you|no thanks|yep|yes|sure|ok(?:ay)?|just looking|hold on|one moment|what else|anything else|that(?:'?s| is) (?:it|all)|sorry(?: what)?|wait(?: a second)?|say that again|forget it|none of those|\[music\]|yeah|u+h+|u+m+|h+m+)$/;

// Remove a closed vocabulary of instructions only. A dish with a seasoning
// in its name ("Pepper Steak") still has words left after this check.
function onlyInstructions(s) {
  const rest = s
    .replace(/[番蕃]茄[酱醬]|西红柿酱|茄汁|胡椒粉?|椒盐|盐|鹽|卡真|调料|调味料|辣椒|辣酱|酱油|酱汁?|[芝支]士|起司|奶酪|冰块?|分开|另放|单独|另外|一点|刚才|这个|那个|谢谢|只要|不要|不放|不辣|多给|帮我|再来|多放|少放|打包|[加放去免少多要另请和点辣油糖大小份碗个只一两二三四五六七八九十]/g,' ')
    .replace(/\b(?:salt|pepper|seasonings?|ketch\s*up|catsup|catch up|cajun|sauces?|soy|chili|oil|garlic|cheese|chiz|ice|sugar|spicy|please|just|only|add|some|a|little|more|less|on|the|side|light|with|extra|plain|mild|and|separately|that|one|two|three|large|small|size|it|make|change|to|hot|dip)\b/g,' ')
    .replace(/[\s\p{P}\d&+]/gu,'');
  return !rest;
}

function deniesDish(s, dish) {
  const at = s.search(negative);
  if (at < 0) return false;
  const before = s.slice(0,at).trim();
  const after = s.slice(at).replace(negative,'').trim();
  // "No salt on five wings" and "不要盐的鸡翅" specify a preparation.
  if (!before || onlyInstructions(before) || /^(?:(?:i |we )?(?:do|said)|i|we|我|给我|我想|请给我)$/.test(before)) {
    return !/^(?:(?:salt|pepper|onions?|ice|ketchup|sauce|sugar|cheese) (?:on|for|in) .+|(?:盐|酱油|辣|冰|葱|胡椒|洋葱|鸡蛋)的.+)$/.test(after);
  }
  if (!after || /^(?:了|it|that|.+ (?:at all|anymore))$/.test(after)) return true;
  // Do not sell a second item that appears only in an exclusion. Compare
  // only the already proposed dish's own titles, never search the menu.
  const norm = t => t.replace(/[\s\p{P}]+/gu,'').toLowerCase();
  const a = norm(before), b = norm(after);
  return [dish.zh.split('（')[0],dish.en.split('(')[0]].some(title => {
    const name = norm(title);
    return name && b.includes(name) && !a.includes(name);
  });
}

const numbers = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const digits = '零一二三四五六七八九';
function countValue(word) {
  if (/^\d+$/.test(word)) return Number(word);
  if (/^[a-z]/.test(word)) return /^twenty[ -]/.test(word) ? 20 + numbers.indexOf(word.slice(7)) : numbers.indexOf(word);
  const [tens, ones] = word.replace('两','二').split('十');
  if (ones === undefined) return digits.indexOf(tens);
  return 10 * (tens ? digits.indexOf(tens) : 1) + (ones ? digits.indexOf(ones) : 0);
}
const repeated = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)(?:\s+or)?\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\b/;
const invalidNumber = /\d{3}|\d[.,/⁄]\d|(?:^|\s)[−-]\s*\d|\b(?:zero|hundred|thousand|minus|negative)\b|^(?:a )?half\b|\b(?:and a|and|one) half\b|\bhalf (?:an?|order)\b|(?:^|[^\d])0(?:\D|$)|[零负千]|百(?!事)|半[只份个碗杯]|[只份个碗杯]半|[一二三四五六七八九两]点[一二三四五六七八九零]|[一二三四五六七八九两]{2}\s*[份个只碗杯]/;
function validQuantity(s,a,dish) {
  // "Three five with cheese" can be a transcription of three portions of fries.
  if (a.id === 'app:8') s = s.replace(/\bfive(?= with cheese\b)/g,'fries');
  if (invalidNumber.test(s) || repeated.test(s)) return false;
  // Compare only an isolated, unambiguous count. Mixed requests,
  // allocations, children's meal numbers and platter portions are
  // interpreted by the existing order validator.
  if (/^(?:kids|platter):/.test(a.id) || /[，,、;；和或另]|其中|再来|还有|\b(?:and|plus|another|other|also)\b/.test(s)) return true;
  const head = s.replace(/^(?:请|我要|再加|给我|来|please |add |i want |i'd like )/,'').trim();
  if (/^(?:四季|四川|三样|四喜|[七分]\s*five|four seasons?\b)/.test(head)) return true;
  const m = /^(\d+|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九]|twenty[ -](?:one|three)\b|[a-z]+)\s*(份|[个只颗]|orders?\b|pieces?\b)?\s*(.*)$/.exec(head);
  if (!m || /[\d一两二三四五六七八九十]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\b/.test(m[3])) return true;
  const count = countValue(m[1]);
  if (count < 1) return true;
  const pack = /\((\d+)\)$/.exec(dish.en);
  if (pack && !/^(?:份|orders?)$/.test(m[2]) && (count > 1 || m[2])) {
    return count === Number(pack[1]) && a.qty === 1;
  }
  return a.qty === count;
}

export function reviewAddAllowed(rawText, a, dish) {
  if (typeof rawText !== 'string' || !a || a.op !== 'add' || !dish ||
      !Number.isInteger(a.qty) || a.qty < 1 || a.qty > 99) return false;
  const text = rawText.normalize('NFKC').toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ').trim();
  const s = text.replace(/[,。.!?！;]+$/,'').trim();
  if (!/[a-z\u3400-\u9fff]/.test(s) || contact.test(s) || unrelated.test(s) ||
      allergy.test(s) || cancel.test(s) || chatter.test(s)) return false;
  if (question.test(s) || (text.includes('?') && !request.test(s))) return false;
  if (/^(?:with\b|配(?!菜)|搭配|改|换|加点|加上?些)/.test(s)) return false;
  if (onlyInstructions(s) || deniesDish(s,dish)) return false;
  return validQuantity(s,a,dish);
}
