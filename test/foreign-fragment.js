'use strict';
var assert = require('assert');
var domino = require('../lib');

function parseFragment(input, tag) {
  var el = domino.createDocument().createElement(tag || 'template');
  el.innerHTML = input;
  return el;
}

exports.foreignFragment = {
  'breaks out of foreign content when parsing fragment HTML': function() {
    [
      ['<svg><style><table>',
       '<svg><style></style></svg><table></table>'],
      ['<svg><style><span>x',
       '<svg><style></style></svg><span>x</span>'],
      ['<svg><style><img src=x>',
       '<svg><style></style></svg><img src="x">'],
      ['<math><style><b>x',
       '<math><style></style></math><b>x</b>'],
      ['<svg><style><table><form>x',
       '<svg><style></style></svg>x<table><form></form></table>'],
      ['<svg><style><font color=red>x',
       '<svg><style></style></svg><font color="red">x</font>'],
      ['<svg><g><table><tr><td>x',
       '<svg><g></g></svg><table><tbody><tr><td>x</td></tr></tbody></table>'],
      ['<math><mrow><p>x',
       '<math><mrow></mrow></math><p>x</p>'],
      ['<svg><style><div>a</div><p>b',
       '<svg><style></style></svg><div>a</div><p>b</p>']
    ].forEach(function(test) {
      assert.strictEqual(parseFragment(test[0]).innerHTML, test[1], test[0]);
      assert.strictEqual(parseFragment(test[0], 'div').innerHTML, test[1],
        'div: ' + test[0]);
    });
  },

  'leaves non-breakout and integration-point content nested': function() {
    [
      ['<svg><style><script>x</script></style></svg>',
       '<svg><style><script>x</script></style></svg>'],
      ['<svg><style><font>x</font></style></svg>',
       '<svg><style><font>x</font></style></svg>'],
      ['<svg><style><desc>x</desc></style></svg>',
       '<svg><style><desc>x</desc></style></svg>'],
      ['<svg><style><title>x</title></style></svg>',
       '<svg><style><title>x</title></style></svg>'],
      ['<svg><desc><table>x</table></desc></svg>',
       '<svg><desc>x<table></table></desc></svg>'],
      ['<svg><title><p>x</p></title></svg>',
       '<svg><title><p>x</p></title></svg>'],
      ['<math><mtext><span>x</span></mtext></math>',
       '<math><mtext><span>x</span></mtext></math>']
    ].forEach(function(test) {
      assert.strictEqual(parseFragment(test[0]).innerHTML, test[1], test[0]);
    });
  },

  'gives breakout elements the HTML namespace': function() {
    var template = parseFragment('<svg><style><table><tr><td>x');
    var svg = template.content.firstChild;
    var style = svg.firstChild;
    assert.strictEqual(svg.namespaceURI, 'http://www.w3.org/2000/svg');
    assert.strictEqual(style.namespaceURI, 'http://www.w3.org/2000/svg');
    assert.strictEqual(style.childNodes.length, 0);
    var table = svg.nextSibling;
    assert.strictEqual(table.namespaceURI, 'http://www.w3.org/1999/xhtml');
    assert.strictEqual(table.localName, 'table');
    assert.strictEqual(table.firstChild.namespaceURI,
      'http://www.w3.org/1999/xhtml');
  }
};
