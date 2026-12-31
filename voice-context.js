// A menu section can corroborate the model's interpretation of a short name.
// Only literal neighbours supply evidence. Never propagate a guessed section.
(function () {
  'use strict';

  var count = /^(?!四川)(?:(?:[1-9]\d?|[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两])\s*(?:[份个杯瓶罐碗]|(?:orders?|cups?|bottles?)\s+of\s+)?|(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:(?:orders?|cups?|bottles?)\s+of\s+)?)/;
  function phrase(part) {
    if (!part || part.uncertain || part.chatter || part.stale ||
        (part.role !== undefined && part.role !== '' && part.role !== 'customer') || !Array.isArray(part.hints) ||
        (part.turn !== undefined && (typeof part.turn !== 'number' || part.turn < 0 || part.turn % 1 !== 0)) ||
        typeof part.text !== 'string' || part.text.length > 86 || /[?？,，、;；\r\n@]/.test(part.text)) return;
    var s = part.text.toLowerCase().trim().replace(/[.。]$/, '').replace(/\s+/g,' ')
      .replace(/^(?:请给我|给我|来|我要|再来|please |i'd like |i want )/, '').trim()
      .replace(count,'').trim().replace(/^(?:大份|小份|small |large )/,'').trim();
    var ids = part.hints.filter(function (id) { return typeof id === 'string' && /^[a-z]+:\d+$/.test(id); });
    if (!s || !ids.length) return;
    var tags = ids.map(function (id) {return id.split(':')[0];});
    var series = '', section = '';
    // Some names omit a colour's drink, a noodle's preparation or the
    // protein in a regional style. The rest of the words must stand alone.
    if (/^(?:pink|blue|yellow|punch|粉色|蓝色|黄色)$/.test(s)) series = 'colour';
    else if (/^(?:szechuan|sichuan|hunan|四川|湖南)$/.test(s)) series = 'style';
    else if (/^(?:sweet (?:and |& )?sour|general tso(?:'s)?|甜酸|左宗)$/.test(s)) series = 'chicken';
    else if (/^(?:(?:chicken|shrimp|beef) rice|(?:鸡|虾|牛)饭)$/.test(s)) series = 'rice';
    else if (/^(?:(?:chicken|shrimp|beef) noodles?|(?:鸡|虾|牛)面)$/.test(s)) series = 'noodle';
    else if (/^(?:seafood|海鲜)$/.test(s)) series = 'seafood';
    else if (/^(?:cola|coke|sprite|mountain dew|canada dry|ginger ale|pepsi|iced? tea|(?:bottled )?water|(?:(?:blue|pink|yellow) )?lemonade|fruit punch|可乐|雪碧|激浪|百事(?:可乐)?|冰茶|水|(?:蓝色|粉色|黄色)?柠檬水)$/.test(s)) section = 'drink';
    else if (/^(?:(?:wonton|won ton|egg drop|hot (?:and |& )?sour)(?: soup)?|(?:house(?: special)?|seafood|mixed veg|veggie|vegetable|(?:chicken|shrimp) (?:noodle|rice)) soup|(?:本楼|云吞|蛋花|酸辣|杂菜|海鲜|[鸡虾][面饭])汤)$/.test(s)) section = 'soup';
    else if (/^(?:(?:house(?: special)?|plain|veg(?:etable)?|(?:roast )?pork|chicken|beef|shrimp) fried rice|(?:本楼|净|菜|杂菜|叉烧|鸡肉?|牛肉?|虾仁?)炒饭)$/.test(s)) section = 'fr';
    else if (/^(?:(?:house(?: special)?|plain|veg(?:etable)?|(?:roast )?pork|chicken|beef|shrimp) lo mein|(?:本楼|净|菜|杂菜|叉烧|鸡肉?|牛肉?|虾仁?)捞面)$/.test(s)) section = 'lm';
    else if (/^(?:kung pao(?: chicken)?|moo goo(?: gai pan)?|bourbon(?: chicken)?|宫保鸡|蘑菇鸡片|波本鸡)$/.test(s)) section = 'ck';
    else {
      var meat = /^(?:(?:hot (?:and )?spicy|spicy|garlic|curry|szechuan|sichuan|hunan) (chicken|beef|shrimp)|(chicken|beef|shrimp) (?:curry|broccoli|mixed veg|with garlic sauce)|(?:鱼香|蒜蓉|咖喱|麻?辣|芥兰|杂菜|四川|湖南)(鸡|牛|虾))$/.exec(s);
      if (meat) section = {chicken:'ck',beef:'beef',shrimp:'sea',鸡:'ck',牛:'beef',虾:'sea'}[meat[1] || meat[2] || meat[3]];
    }
    if (!series && (!section || tags.indexOf(section) < 0)) return;
    return {series:series, section:section, tags:tags, role:part.role || '', turn:part.turn, text:s};
  }

  function groups(parts) {
    if (!Array.isArray(parts)) return [];
    var rows = parts.map(phrase);
    return rows.map(function (row,i) {
      if (!row || !row.series) return '';
      var kind = row.series;
      function scan(step) {
        var result = [], skipped = 0;
        for (var distance=1; distance<=5; distance++) {
          var item = rows[i + distance * step];
          if (!item || item.role !== row.role || item.turn !== row.turn) break;
          if (item.series) {
            // A trailing soup name may follow two abbreviated noodle soups.
            // Those words can be crossed but cannot vote for one another.
            if (item.series !== kind && !(kind === 'seafood' && item.series === 'noodle')) break;
            if (item.text === row.text || ++skipped > (kind === 'colour' ? 3 : 2)) break;
            continue;
          }
          // Food names end a run of drinks. They cannot be competing
          // readings of an explicit lemonade colour or fruit punch.
          if (kind === 'colour' && item.section !== 'drink') break;
          if (result.length && result[0] !== item.section) break;
          result.push(item.section);
          if (result.length === 2) break;
        }
        return result;
      }
      var left = scan(-1), right = scan(1), tag = left[0] || right[0];
      if (left.length + right.length < 2 || (left.length && right.length && left[0] !== right[0])) return '';
      // A spice style has no protein of its own. Require agreement on both
      // sides, especially at a transition between chicken, beef and shrimp.
      if (kind === 'style' && (!left.length || !right.length || !/^(ck|beef|sea)$/.test(tag))) return '';
      if (kind === 'chicken' && tag !== 'ck' || kind === 'colour' && tag !== 'drink' ||
          kind === 'seafood' && tag !== 'soup' || kind === 'rice' && !/^(fr|soup)$/.test(tag) ||
          kind === 'noodle' && !/^(lm|soup)$/.test(tag)) return '';
      return row.tags.indexOf(tag) >= 0 && row.tags.indexOf(tag) === row.tags.lastIndexOf(tag) ? tag : '';
    });
  }
  var api = {groups:groups};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwContext = api;
})();
