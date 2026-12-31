/* Split a single transcript, never a recording boundary. The caller resolves
   each clause against the evolving order and keeps the original for review. */
(function () {
  'use strict';

  var local = typeof module === 'object' && module.exports ? require('./local-order.js') : window.WcwLocal;
  var number = /^(\d+|[一二两三四五六七八九十]+|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)\s*(?:[份个只碗杯瓶罐听]|(?:orders?|pieces?|cups?|bottles?|cans?)\b(?:\s+of\b)?)?/i;
  var suffix = /^(?:(?:with\s+)?(?:combo|lunch)|meal\s+box|plain|large|small|pint|quart|套餐|午餐|(?:特惠)?餐盒|单点|[大小](?:份|碗)|配.+|with\s+.+|(?:加上?|add|plus|w\.?)\s*(?:cheese|芝士|起司|奶酪))$/i;
  var partial = /^(?:其中|另外?[一两二三四五六七八九十\d]|剩下|分别|一半|各[加放要]|\b(?:the\s+other|one\s+of|the\s+rest|half|each\s+with)\b)/i;
  var instruction = /^(?:不要|不放|不加|少放|多放|去冰|免|加(?!拿大)|另放|配|分开|改成|换成|[大小]的|\b(?:with|without|no|extra|less|light|mild|add|on the side)\b)/i;

  var sodaWord = /汽水|碳酸[饮飲]料|\b(?:sodas?|soda\s*pops?|soft[\s-]*drinks?)\b/i;
  var qualifier = /^(?:diet|zero(?:[\s-]*sugar)?|sugar[\s-]*free|sugarless|(?:no|without)\s+sugar|caffeine[\s-]*free|零度|零卡|健怡|[无無零低]糖(?:的)?|不加糖|不要糖)$/i;
  function soda(value) {
    if (local && local.soda) return local.soda(value);
    return /^(?:汽水|碳酸[饮飲]料|sodas?|soft[\s-]*drinks?)$/i.test(value.trim().replace(number, '').trim());
  }

  function protectFlavors(parts) {
    // Do not present the register with a billable "Coke" on its own when
    // the recognizer has inserted a pause between "Diet" and "Coke".
    function drink(p) {
      return p && (sodaWord.test(p.value) || !local || local.hasDrinkPart(p.value));
    }
    var out = [];
    parts.forEach(function (p, i) {
      var prev = out[out.length - 1], next = parts[i + 1];
      var short = p.value.replace(/^(?:(?:please|add|i['’]d like|an?)\s+|再来|再加|我要|来|加)+/i, '')
        .replace(number, '').replace(/(?:\s+please|谢谢)$/i, '').trim();
      if (qualifier.test(short)) {
        if (drink(next) && (!drink(prev) || soda(prev.value) || p.hard && !next.hard)) {
          next.value = p.value + ' ' + next.value;
          next.start = p.start;
          next.hard = p.hard;
          return;
        }
        if (drink(prev)) {
          prev.value += ' ' + p.value;
          prev.end = p.end;
          return;
        }
      }
      out.push(p);
    });
    return out;
  }

  function allocation(value) {
    if (/^(?:再[来加要]|还有|另加|另外再|\b(?:add|another|plus|also)\b)/i.test(value)) return false;
    // Reuse the register's bilingual beverage names. If its catalog is not
    // available, keep the possible allocation together for the caller.
    return !local || local.hasDrinkPart(value) || /^[一两二三四五六七八九十\d]+[瓶罐杯听]|\b(?:cans?|bottles?)\b/i.test(value);
  }

  function sodaParts(text, parts) {
    if (!sodaWord.test(text)) return parts;
    var out = [], total;
    parts.forEach(function (p) {
      if (total && !p.hard && (allocation(p.value) || /冰|\bice\b/i.test(p.value) && note(p.value))) {
        // Keep the total and all named portions in one request, including
        // the original commas. Pricing them separately would count both.
        total.value += text.slice(total.end, p.start) + p.value;
        total.end = p.end;
        return;
      }
      total = null;
      if (/[?？]|不要(?!冰)|取消|删除|换成|改成|\b(?:cancel|remove|instead|not|don't)\b/i.test(p.value)) {
        out.push(p);
        return;
      }
      // Speech often has no punctuation between a dish and a counted drink.
      // Keep the brand inside a name such as "加拿大干姜汽水".
      var appended = /[一二两三四五六七八九十\d]+\s*[瓶杯罐听]\s*(?:汽水|碳酸[饮飲]料)|\b(?:with|plus)\s+/i.exec(p.value);
      if (appended && appended.index > 0 && !soda(p.value)) {
        var dish = p.value.slice(0, appended.index).trim().replace(/加上?$/, '').trim();
        var drink = p.value.slice(appended.index).replace(/^(?:with|plus)\s+/i, '');
        if (dish && !/(?:和|还有|再|再来|再要|无糖|零度|不|别|\band)$/i.test(dish) &&
            !sodaWord.test(dish) && number.test(drink) && soda(drink)) {
          out.push({value:dish, hard:p.hard});
          total = {value:drink, hard:false, end:p.end};
          out.push(total);
          return;
        }
      }
      // Only break a conjunction adjacent to a complete soda request.
      // Keep internal conjunctions in dish names and brand lists intact.
      var words = p.value.split(/(\band\b|和|再来|再加|再要|还有)/i);
      for (var i = 0; i < words.length; i += 2) {
        if (!soda(words[i])) continue;
        var left = i ? words.slice(0, i - 1).join('').trim() : '';
        var start = i && /^再/.test(words[i - 1]) ? i - 1 : i;
        var right = words.slice(i + 2).join('').trim();
        if (left) out.push({value:left, hard:p.hard});
        if (right && number.test(right) && !allocation(right)) {
          out.push({value:words.slice(start, i + 1).join('').trim(), hard:!left && p.hard});
          out.push({value:right, hard:false});
        } else {
          total = {value:words.slice(start).join('').trim(), hard:!left && p.hard, end:p.end};
          out.push(total);
        }
        return;
      }
      out.push(p);
    });
    return out;
  }

  function note(value) {
    // Only whole kitchen instructions. "Pepper steak" and "ice cream" are dishes.
    if (!/盐|鹽|胡椒|酱|醬|冰|油|葱|辣|味精|\b(?:salt|pepper|ketchup|catsup|ice|oil|onions?|scallions?|spicy|msg|sauce)\b/i.test(value)) return false;
    return !value.replace(/不要|不放|不加|少放|多放|免|少|多|去|加|配|另放|和|食?盐|鹽|胡椒粉?|(?:番茄|蕃茄|西红柿)[酱醬]|冰块?|油|洋?葱花?|辣|味精|酱汁/g, '')
      .replace(/\b(?:with|and|without|no|extra|less|light|add|on|the|side|salt|pepper|tomato|ketchup|catsup|ice|oil|green|onions?|scallions?|spicy|msg|sauce)\b/gi, '')
      .replace(/[\s&+]/g, '');
  }

  // Only restore a pause inside a complete dish name. In particular, a
  // mozzarella cheese order followed by fries is still two separate items.
  var cheeseFirst = /^(?:chees[ey]|芝士|起司|奶酪)\s*(?:(?:french\s+)?fr(?:ies|ys?)\b|薯[条條])/i;
  var cheeseLast = /^(?:(?:french\s+)?fr(?:ies|ys?)\b|薯[条條])\s*(?:with\b|w\.?|add\b|plus\b|加上?|配)\s*(?:cheese\b|芝士|起司|奶酪)/i;
  function fryBody(value) {
    return value.replace(/^(?:(?:please|add|an?|i['’]d like)\s+|再来|再加|我要|来|请)+/i, '').trim()
      .replace(number, '').replace(/^(?:large\b|small\b|[大小]份?)\s*/i, '');
  }
  function fryName(value) {
    var dish = fryBody(value);
    var match = cheeseFirst.exec(dish) || cheeseLast.exec(dish);
    if (!match) return false;
    var rest = dish.slice(match[0].length).trim();
    return !rest || /^(?:please|谢谢|large|small|[大小]份?)$/i.test(rest) || note(rest);
  }

  function joinFries(text, parts) {
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var first = parts[i], value = first.value;
      out.push(first);
      // Keep an existing trailing size on the preceding dish. A new
      // sentence such as "Large, cheese fries" can start with its size.
      if (i && !first.hard && /^(?:large|small|[大小]份?)$/i.test(value)) continue;
      if (fryName(value)) continue;
      // Bounded look-ahead also handles "one large, cheese, fries" before
      // the general portion guard sees "one large" as a split serving.
      for (var j = i + 1; j < parts.length && j <= i + 3; j++) {
        if (parts[j].hard && parts[j].start != null &&
            /[\r\n;；!?！？]/.test(text.slice(parts[j - 1].end, parts[j].start))) break;
        value += ' ' + parts[j].value;
        if (!fryName(value)) continue;
        first.value = value;
        i = j;
        break;
      }
    }
    return out;
  }

  // The price-changing shorthand "fries, cheese" is local to one clause.
  // Never use it for a side, a separate sentence, or the beginning of the
  // next dish ("cheese, steak roll" or "cheese fries").
  function trailingCheese(previous, part, next) {
    if (!previous || part.hard || !/^cheese$/i.test(part.value)) return false;
    if (next && !next.hard && !number.test(next.value) && !note(next.value)) return false;
    return /^(?:(?:french\s+)?fries|薯[条條])$/i.test(fryBody(previous));
  }

  function platterSuffix(previous, part) {
    if (part.hard) return false;
    if (/(?:拼[盘盤]|\bplatters?)$/i.test(previous)) {
      return /^(?:(?:搭配|带)\s*(?:薯条|(?:鸡|虾|叉烧|牛)?(?:炒饭|捞面))|w\.\s*(?:(?:french\s+)?fries|(?:(?:shrimp|chicken|beef|pork)\s+)?(?:fried rice|lo mein)))$/i.test(part.value);
    }
    if (!/^(?:拼[盘盤](?:\s*配.+)?|platters?(?:\s+with\s+.+)?)$/i.test(part.value)) return false;
    // Do not reclassify a spoken piece count ("five chicken wings").
    return /^(?:(?:[一二两三四五六七八九十\d]+份)?炸?鸡翅|(?:fried\s+)?chicken\s+wings?)$/i.test(previous);
  }

  function portions(value) {
    value = value.replace(/^(?:and\s+|和|还有)\s*/i, '');
    var count = number.exec(value);
    if (partial.test(value)) return true;
    if (!count) return false;
    var tail = value.slice(count[0].length).trim();
    // "一份小的虾炒饭" names a dish. A bare "一份小的" or one
    // followed by a modifier or another count can still split a portion.
    var sized = /^[大小]的\s*(.+)$/.exec(tail);
    if (sized && !number.test(sized[1]) && !instruction.test(sized[1]) &&
        !partial.test(sized[1]) && !note(sized[1]) &&
        /(?:饭|麵|面|粉|汤|条|鸡|虾|牛|豆腐|芙蓉蛋|米线|rice|mein|soup|fries)$/i.test(sized[1])) return false;
    return instruction.test(tail) || note(tail) || /^(?:[大小](?:份|碗|号)?|small|large)$/i.test(tail);
  }

  function tokens(text) {
    var parts = [], mark = /[，,、；;。\r\n.!！…?？]/g, start = 0, hard = false, match;
    var sentence = 0, first = 0;
    function push(end) {
      var value = text.slice(start, end).trim();
      if (value) {
        var offset = start + text.slice(start, end).indexOf(value);
        parts.push({value:value, hard:hard, start:offset, end:offset + value.length});
      }
      return !!value;
    }
    while ((match = mark.exec(text))) {
      // A printed "w." or an initial in "F.R." belongs to the name.
      if (match[0] === '.' && /\b[a-z]$/i.test(text.slice(Math.max(start, match.index - 2), match.index))) continue;
      if (/[?？]/.test(match[0])) {
        // Keep the question with its read-back ("one Coke, right?") without
        // swallowing separate sentences before or after it.
        parts.length = first;
        start = sentence;
        push(mark.lastIndex);
      } else if (push(match.index)) hard = false;
      start = mark.lastIndex;
      if (/[；;。\r\n.!！…?？]/.test(match[0])) {
        hard = true;
        first = parts.length;
        sentence = start;
      }
    }
    push(text.length);
    return parts;
  }

  function split(text) {
    if (typeof text !== 'string' || !text.trim()) return [];
    text = text.trim();
    // These commas and decimal points carry meaning.
    if (/\bvalue\s*#?\s*\d+\s*[:：]|\d\.\d|\d[,，]\d{3}|(?:^|\s)\.\d/i.test(text)) return [text];
    var parts = sodaParts(text, protectFlavors(tokens(text))), result = [], lastWasNote = false;
    if (parts.length > 1 && /chees[ey]|芝士|起司|奶酪/i.test(text)) parts = joinFries(text, parts);
    if (parts.some(function (p, i) {
      // A stand-alone answer to a size question must not pull a whole
      // paragraph into the same scope as a split portion.
      if (p.hard && /^(?:一|1)(?:个|份|碗)[大小]的$/.test(p.value) &&
          (!parts[i + 1] || parts[i + 1].hard)) return false;
      return portions(p.value) || /^(?:不|不要|不加|别|不是|no|not|without|don't|do not)$/i.test(p.value);
    })) return [text];
    for (var i = 0; i < parts.length; i++) {
      var value = parts[i].value, next = parts[i + 1], count = number.exec(value);
      // A pause within a mixed-language alias need not turn either half
      // into a quantity. Limit this to a complete alias, never "five wings".
      if (next && /^[七分]$/.test(value) && /^five\b/i.test(next.value)) {
        if (!/^five$/i.test(next.value)) return [text];
        next.value = value + ' ' + next.value;
        continue;
      }
      if (next && /^(?:加上?|with|add|plus|配)$/i.test(value)) {
        next.value = value + ' ' + next.value;
        continue;
      }
      // An isolated count needs its noun. Repeating that same count before
      // the noun is a hesitation. Different counts may be a correction.
      if (count && count[0] === value) {
        // A final pack size belongs to the preceding dumplings or steamed
        // shrimp. Keep both phrases for the menu's package check.
        if (!next && result.length && /(?:蒸虾|水饺|水矫|煎饺|蒸饺|饺子|dumplings?|steamed shrimps?)$/i.test(result[result.length-1]) &&
            /^(?:(?:八|十|二十一|二十三|8|10|21|23)\s*[个颗只]|(?:eight|ten|twenty[ -](?:one|three)|8|10|21|23)\s*pieces?)$/i.test(value)) {
          result.push(value);
          continue;
        }
        if (!next) return [text];
        var again = number.exec(next.value);
        if (again) {
          if (again[0].trim().toLowerCase() === value.toLowerCase() ||
              again[1].toLowerCase() === value.toLowerCase()) continue;
          return [text];
        }
        if (note(next.value) || instruction.test(next.value)) return [text];
        next.value = value + ' ' + next.value;
        continue;
      }
      var isNote = note(value);
      var previous = result[result.length - 1];
      if (trailingCheese(previous, parts[i], next)) {
        result[result.length - 1] += ' with ' + value;
      } else if (previous && !/[?？]$/.test(previous) &&
          (suffix.test(value) || platterSuffix(previous, parts[i]) || isNote && (!parts[i].hard || lastWasNote))) {
        result[result.length - 1] += ' ' + value;
      } else {
        result.push(value);
      }
      lastWasNote = isNote;
    }
    return result;
  }

  var api = {split:split};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwClauses = api;
})();
