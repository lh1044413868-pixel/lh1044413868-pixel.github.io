// Store-specific phrases shared by the browser and Worker. Keep the scope
// narrow: a bare "five", a steak, and an explicit Cajun request are unchanged.
(function () {
  'use strict';
  var count = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[1-9][0-9]?)';
  var fries = '(?:(?:french\\s+)?fr(?:ies|ys|y)|five)';
  var cheese = '(?:with|add|plus|w\\.?|加上?|配)\\s*(?:cheese|芝士|起司|奶酪)';
  var repeated = new RegExp('\\b(' + count + ')[\\s,，]+\\1(?=\\s+(?:large\\s+|small\\s+)?' +
    fries + '\\s+' + cheese + '(?![a-z]))', 'gi');
  var counted = new RegExp('\\b(' + count + ')\\s+((?:large\\s+|small\\s+)?)' +
    fries + '\\s+' + cheese + '(?![a-z]|\\s*(?:steak|burger))', 'gi');
  var plain = new RegExp('(?:薯条|薯條|分\\s*five|\\b(?:french\\s+)?fries)\\s*[,，]?\\s*' +
    cheese + '(?![a-z]|\\s*(?:steak|burger))', 'gi');
  // Speech may use singular "fry" or put a pause inside the dish name.
  // Do not cross a line break or consume a count such as "five wings".
  var cheeseFirst = /\bchees[ey](?:[^\S\r\n]*[,，.。-][^\S\r\n]*|[^\S\r\n]+|(?=薯))(?:(?:french[^\S\r\n]+)?fr(?:ies|ys|y)\b(?!['’][a-z])|薯[条條])/gi;
  var cheeseFive = /\bcheese[^\S\r\n]+five\b(?=\s*(?:(?:(?:large|small)\b|[大小]份?)\s*)?(?:$|[，,。.!！?？;；、]|(?:please|and|with|without|no|less|extra|salt|pepper|ketchup|catsup)\b|和|再来|加|少|不要|盐|胡椒|番茄酱))/gi;
  var afterFries = new RegExp('^((?:' + count + '[ \\t]+)?(?:(?:large|small)[ \\t]+)?)(?:french[ \\t]+)?fries[ \\t]*[,，][ \\t]*cheese[.!。！]?$', 'i');
  function cheeseName(match, offset, input) {
    if (/(?:\b(?:no|without|grilled|mozzarella|mac (?:and|&))|不要|不加|免)\s*$/i.test(input.slice(0, offset))) return match;
    return 'cheese fries';
  }
  var sauces = /(?:\bsalt|盐|鹽)[\s,，、]+(?:pepper|胡椒)(?:[\s,，、]+(?:and\s+|和)?)?(?:cajun\b|卡真|卡津|卡珍)(?=\s*(?:[.,，、。!！]|$|that's\b|that’s\b))/gi;
  function normalizeFries(source) {
    if (typeof source !== 'string') return source;
    return source.replace(afterFries, '$1cheese fries').replace(repeated, '$1').replace(counted, '$1 $2cheese fries')
      .replace(plain, function (match, offset, input) {
        if (/(?:芝士|起司|奶酪|cheese)\s*$/i.test(input.slice(0, offset))) return match;
        return /^(?:薯|分)/.test(match) ? '芝士薯条' : 'cheese fries';
      }).replace(cheeseFirst, cheeseName).replace(cheeseFive, cheeseName);
  }
  function normalize(source) {
    if (typeof source !== 'string') return source;
    return normalizeFries(source).replace(sauces, function (match, offset, input) {
      if (/(?:no|without|less|extra|不要|多放|少放)\s*$/i.test(input.slice(0, offset))) return match;
      return 'salt pepper ketchup';
    });
  }
  var api = {normalize:normalize, normalizeFries:normalizeFries};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwSpoken = api;
})();
