'use strict';
var assert = require('assert');
var domino = require('../lib');

exports.deepTemplates = {
  'closes deeply nested templates without overflowing the stack': function() {
    var depth = 8000;
    var doc = domino.createDocument('<template>'.repeat(depth));
    var expected = '<template>'.repeat(depth) + '</template>'.repeat(depth);
    assert.strictEqual(doc.head.innerHTML, expected);

    var template = domino.createDocument().createElement('template');
    template.innerHTML = '<template>'.repeat(depth) + 'x';
    assert.strictEqual(template.innerHTML,
      '<template>'.repeat(depth) + 'x' + '</template>'.repeat(depth));
  },

  'closes open templates in order at EOF': function() {
    assert.strictEqual(
      domino.createDocument('<template><div><template><span>x').serialize(),
      '<html><head><template><div><template><span>x</span></template>' +
      '</div></template></head><body></body></html>'
    );
    assert.strictEqual(
      domino.createDocument('<table><template><tr><td>x').serialize(),
      '<html><head></head><body><table><template><tr><td>x</td></tr>' +
      '</template></table></body></html>'
    );
    assert.strictEqual(
      domino.createDocument('<div><template><template>a</div>b').serialize(),
      '<html><head></head><body><div><template><template>ab</template>' +
      '</template></div></body></html>'
    );
  }
};
