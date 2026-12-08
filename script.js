/* ZioPDF landing page — tools search / filter only. */
(function () {
  'use strict';

  var input = document.getElementById('tool-search');
  var grid = document.getElementById('tools-grid');
  if (!input || !grid) return;

  var count = document.getElementById('tools-count');
  var empty = document.getElementById('tools-empty');
  var groups = Array.prototype.slice.call(grid.querySelectorAll('.tool-group'));
  var entries = Array.prototype.slice.call(grid.querySelectorAll('.tool-item')).map(function (item) {
    var group = item.closest('.tool-group');
    var groupName = group ? (group.getAttribute('data-group') || '') : '';
    var keywords = item.getAttribute('data-keywords') || '';
    return {
      item: item,
      group: group,
      text: (item.textContent + ' ' + groupName + ' ' + keywords).toLowerCase()
    };
  });
  var total = entries.length;

  function plural(n) {
    return n === 1 ? '1 tool' : n + ' tools';
  }

  function apply() {
    var terms = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    var visible = 0;
    var perGroup = new Map();

    entries.forEach(function (entry) {
      var match = terms.every(function (term) {
        return entry.text.indexOf(term) !== -1;
      });
      entry.item.hidden = !match;
      if (match) {
        visible += 1;
        perGroup.set(entry.group, (perGroup.get(entry.group) || 0) + 1);
      }
    });

    groups.forEach(function (group) {
      var n = perGroup.get(group) || 0;
      group.hidden = n === 0;
      var badge = group.querySelector('.group-count');
      if (badge) badge.textContent = plural(n);
    });

    count.textContent = terms.length ? visible + ' of ' + total + ' tools' : plural(total);
    empty.hidden = visible !== 0;
  }

  input.addEventListener('input', apply);
  input.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && input.value) {
      input.value = '';
      apply();
    }
  });

  apply();
})();
