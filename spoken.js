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
  var sauces = /(?:\bsalt|盐|鹽)[\s,，、]+(?:pepper|胡椒)(?:[\s,，、]+(?:and\s+|和)?)?(?:cajun\b|卡真|卡津|卡珍)(?=\s*(?:[.,，、。!！]|$|that's\b|that’s\b))/gi;
  function normalizeFries(source) {
    if (typeof source !== 'string') return source;
    return source.replace(repeated, '$1').replace(counted, '$1 $2cheese fries')
      .replace(plain, function (match, offset, input) {
        if (/(?:芝士|起司|奶酪|cheese)\s*$/i.test(input.slice(0, offset))) return match;
        return /^(?:薯|分)/.test(match) ? '芝士薯条' : 'cheese fries';
      });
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
