// Only guard the spot where a choice just moved out from under the finger.
// Keep keyboard activation, repeated +/- and taps elsewhere independent.
(function () {
  'use strict';

  function bind(sheet) {
    if (!sheet || sheet.wcwReviewTouchBound) return;
    var scroll = sheet.querySelector('#voiceScroll');
    var missed = sheet.querySelector('#unmatchedCount');
    if (!scroll || !missed) return;
    sheet.wcwReviewTouchBound = true;
    var previous, touch, expiry;
    var cards = '.rv-item,.unknown-line,.soda-question';
    var choices = '.rv-opt,[data-candidate-id],[data-separate-fries],[data-soda-id],[data-edit-suggestion]';

    function position(row) {
      scroll.scrollTop += row.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 8;
    }

    function tapped(event) {
      return event.target.closest && event.target.closest('button');
    }

    function clearSoon() {
      clearTimeout(expiry);
      expiry = setTimeout(function () { touch = previous = null; }, 350);
    }

    missed.addEventListener('click', function () {
      var row = sheet.querySelector('#unknownList .unknown-line');
      if (!row) return;
      var details = row.closest('details');
      if (details) details.open = true;
      var choice = row.querySelector('[data-candidate-id]:not(:disabled)') ||
        row.querySelector('.correct-name:not(:disabled)');
      if (choice) choice.focus({preventScroll:true});
      position(details || row);
    });

    // On old iPads the document touch handler calls button.click() for a
    // fast second tap. That synthetic click has no position of its own.
    sheet.addEventListener('touchend', function (event) {
      var point = event.changedTouches && event.changedTouches[0];
      if (!point) return;
      touch = {button:tapped(event), time:Date.now(),
        clientX:point.clientX, clientY:point.clientY};
      clearSoon();
    }, {capture:true, passive:true});

    sheet.addEventListener('click', function (event) {
      var button = tapped(event), now = Date.now();
      var point = event.detail ? event : null;
      if (!point && touch && touch.button === button && now - touch.time < 350) point = touch;
      touch = null;
      var row = button && button.closest(cards);
      var key = row && row.getAttribute('data-review-key');
      // A split soda group is redrawn after each brand choice. Its key
      // stays the same until the last bottle, even when its DOM changes.
      if (previous && row && point && now - previous.time < 300 &&
          row !== previous.row && (!key || key !== previous.key) &&
          Math.abs(point.clientX - previous.x) < 18 && Math.abs(point.clientY - previous.y) < 18 &&
          (!sheet.contains(previous.row) || previous.pending && !previous.row.classList.contains('rv-needs-size'))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      previous = null;
      if (!row || !button.matches(choices)) return;
      var pending = row.classList.contains('rv-needs-size');
      if (point) {
        previous = {time:now, row:row, key:key, pending:pending, x:point.clientX, y:point.clientY};
        clearSoon();
      }

      // A tall platter can collapse with the next dish's options midway
      // through the viewport, leaving its name above the visible area.
      if (!pending || !row.classList.contains('rv-platter') || row.offsetHeight <= scroll.clientHeight) return;
      var next = row.nextElementSibling;
      while (next && !next.classList.contains('rv-needs-size')) next = next.nextElementSibling;
      if (next) requestAnimationFrame(function () {
        if (!sheet.contains(next) || row.classList.contains('rv-needs-size') ||
            !next.classList.contains('rv-needs-size')) return;
        if (next.getBoundingClientRect().top < scroll.getBoundingClientRect().top) position(next);
      });
    }, true);
  }

  var api = {bind:bind};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwReviewTouch = api;
})();
