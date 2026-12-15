'use strict';
var assert = require('assert');
var domino = require('../');
var ActiveFormattingElements = require('../lib/HTMLParser').ActiveFormattingElements;
var html5lib_tests = require('./html5lib-tests.json');

// These test cases are taken from the `html5lib/html5lib-tests` package
// on github, in the directory `tree-construction`.  The filename in that
// directory is the name of each suite of tests.

function cases(filename, tc) {
  return tc.filter(function(test) {
    // We don't support some of these test cases...
    if (test.fragment && test.fragment.ns) { return false; }
    // Scripting is always enabled in domino.
    if (test.script === 'off') { return false; }
    return true;
  }).reduce(function(r, test) {
    var input = test.data, expected = test.document.html,
        fragment = test.fragment && test.fragment.name;
    // Come up with a helpful name for the testcase.
    var trimmed = input, n, candidate;
    if (trimmed==='') { trimmed = '{no input}'; }
    if (fragment) { trimmed = fragment + ':' + trimmed; }
    if (r[trimmed]) {
      //console.warn("Duplicate test in "+filename+": "+trimmed);
    }
    for (n = 40; n < trimmed.length; n += 5) {
      candidate = trimmed.slice(0, n) + '...';
      if (!r[candidate]) { trimmed = candidate; break; }
    }
    if (/\n/.test(trimmed)) {
      candidate = trimmed.split(/\n/)[0] + '...';
      if (!r[candidate]) { trimmed = candidate; }
    }
    r[trimmed] = makeOneTest(fragment, input, expected);
    return r;
  }, {});
}

function makeOneTest(fragment, input, expected) {
  return function() {
    var doc, context;
    if (fragment) {
      doc = domino.createDocument();
      context = (fragment==='body') ? doc.body : doc.createElement(fragment);
      context.innerHTML = input;
      context.innerHTML.should.equal(expected);
    } else {
      doc = domino.createDocument(input, true);
      doc.outerHTML.should.equal(expected);
    }
  };
}

exports.parseAlgorithm = Object.keys(html5lib_tests).reduce(function(r, file) {
  r[file] = cases(file, html5lib_tests[file]);
  return r;
}, {});

// Some extra tests.

// https://github.com/html5lib/html5lib-tests/issues/20
exports.parseAlgorithm['github issue #20'] = {
  'test1': makeOneTest(
    'body', '<table><li><li></table>', '<li></li><li></li><table></table>'
  )
};

function createElement(doc, attrs, tag) {
  var element = doc.createElement(tag || 'b');
  attrs.forEach(function(attr) {
    element._setAttribute(attr[0], attr[1]);
  });
  return element;
}

function assertElements(actual, expected) {
  assert.strictEqual(actual.length, expected.length);
  expected.forEach(function(element, index) {
    assert.ok(actual[index] === element, 'unexpected formatting element at index ' + index);
  });
}

function assertEquivalentAttributes(attributeSets) {
  var doc = domino.createDocument();
  var afe = new ActiveFormattingElements();
  var elements = [];
  attributeSets.forEach(function(attrs) {
    var element = createElement(doc, attrs);
    elements.push(element);
    afe.push(element, attrs);
    assertElements(afe.list, elements.slice(-3));
    assert.deepStrictEqual(afe.attrs, attributeSets.slice(0, elements.length).slice(-3));
  });
}

exports.parseAlgorithm.activeFormattingElements = {
  'keeps only the three newest entries with bare empty attributes': function() {
    assertEquivalentAttributes([[['x']], [['x']], [['x']], [['x']]]);
  },

  'keeps the same limit for explicit empty attributes': function() {
    assertEquivalentAttributes([[['x', '']], [['x', '']], [['x', '']], [['x', '']]]);
  },

  'treats mixed empty attribute representations as equivalent': function() {
    assertEquivalentAttributes([[['x']], [['x', '']], [['x']], [['x', '']]]);
    assertEquivalentAttributes([[['x', '']], [['x']], [['x', '']], [['x']]]);
  },

  'compares multiple attributes independently of their order': function() {
    assertEquivalentAttributes([
      [['x'], ['title', 'note']],
      [['title', 'note'], ['x', '']],
      [['x', ''], ['title', 'note']],
      [['title', 'note'], ['x']]
    ]);
  },

  'preserves distinct names, values, attribute counts, and tags': function() {
    var doc = domino.createDocument();
    var afe = new ActiveFormattingElements();
    var attributeSets = [
      [['x']], [['x', '0']], [['x', 'false']], [['x', 'undefined']],
      [['x', ' ']], [['y']], [], [['x'], ['y']]
    ];
    var elements = attributeSets.map(function(attrs) {
      var element = createElement(doc, attrs);
      afe.push(element, attrs);
      return element;
    });
    var differentTag = createElement(doc, [['x']], 'i');
    afe.push(differentTag, [['x']]);
    elements.push(differentTag);
    assertElements(afe.list, elements);
    assert.deepStrictEqual(afe.attrs, attributeSets.concat([[['x']]]));
  },

  'does not count equivalent entries across a marker': function() {
    var doc = domino.createDocument();
    var afe = new ActiveFormattingElements();
    var before = [];
    for (var i = 0; i < 3; i++) {
      var element = createElement(doc, [['x']]);
      before.push(element);
      afe.push(element, [['x']]);
    }
    afe.insertMarker();
    var after = [];
    for (var j = 0; j < 4; j++) {
      var next = createElement(doc, [['x']]);
      after.push(next);
      afe.push(next, [['x']]);
    }
    assertElements(afe.list, before.concat([afe.MARKER], after.slice(-3)));
    assert.deepStrictEqual(afe.attrs, [
      [['x']], [['x']], [['x']], afe.MARKER, [['x']], [['x']], [['x']]
    ]);
    afe.clearToMarker();
    assertElements(afe.list, before);
    assert.deepStrictEqual(afe.attrs, [[['x']], [['x']], [['x']]]);
  },

  'compares saved attributes rather than later DOM mutations': function() {
    ['', 'changed'].forEach(function(value) {
      var doc = domino.createDocument();
      var afe = new ActiveFormattingElements();
      var elements = [];
      for (var i = 0; i < 3; i++) {
        var element = createElement(doc, [['x']]);
        elements.push(element);
        afe.push(element, [['x']]);
        element.setAttribute('x', 'changed');
      }
      var next = createElement(doc, [['x', value]]);
      elements.push(next);
      afe.push(next, [['x', value]]);
      assertElements(afe.list, value === '' ? elements.slice(-3) : elements);
      assert.strictEqual(afe.attrs.length, afe.list.length);
      assert.deepStrictEqual(afe.attrs[0], [['x']]);
    });
  },

  'applies the limit after entries are replaced with their saved attributes': function() {
    var doc = domino.createDocument();
    var afe = new ActiveFormattingElements();
    for (var i = 0; i < 3; i++) {
      afe.push(createElement(doc, [['x']]), [['x']]);
    }
    afe.list.slice().forEach(function(element, index) {
      var attrs = afe.attrs[index];
      afe.replace(element, createElement(doc, attrs), attrs);
    });
    var expected = afe.list.slice(1);
    var next = createElement(doc, [['x', '']]);
    expected.push(next);
    afe.push(next, [['x', '']]);
    assertElements(afe.list, expected);
    assert.deepStrictEqual(afe.attrs, [[['x']], [['x']], [['x', '']]]);
  },

  'keeps saved attributes when the tokenizer reuses its outer array': function() {
    var doc = domino.createDocument();
    var afe = new ActiveFormattingElements();
    var attrs = [['x']];
    afe.push(createElement(doc, attrs), attrs);
    attrs.length = 0;
    attrs.push(['y', 'next']);
    assert.deepStrictEqual(afe.attrs, [[['x']]]);
    for (var i = 0; i < 3; i++) {
      afe.push(createElement(doc, [['x']]), [['x']]);
    }
    assert.strictEqual(afe.list.length, 3);
    assert.deepStrictEqual(afe.attrs, [[['x']], [['x']], [['x']]]);
  },

  'preserves ordinary document and fragment parsing with empty attributes': function() {
    var expected = '<p><b data-note="">one</b><i title="0">two</i></p>';
    ['data-note', 'data-note=""', "data-note=''"].forEach(function(attribute) {
      var input = '<p><b ' + attribute + '>one</b><i title="0">two</i></p>';
      assert.strictEqual(domino.createDocument(input).body.innerHTML, expected);
      ['body', 'div', 'template'].forEach(function(tag) {
        var doc = domino.createDocument();
        var element = tag === 'body' ? doc.body : doc.createElement(tag);
        element.innerHTML = input;
        assert.strictEqual(element.innerHTML, expected);
      });
    });
  },

  'preserves empty attributes through formatting reconstruction and adoption': function() {
    [
      {
        input: '<p><b data-note>one</p>two',
        expected: '<p><b data-note="">one</b></p><b data-note="">two</b>'
      },
      {
        input: '<b data-note><p>one</b>two</p>',
        expected: '<b data-note=""></b><p><b data-note="">one</b>two</p>'
      }
    ].forEach(function(test) {
      assert.strictEqual(domino.createDocument(test.input).body.innerHTML, test.expected);
      var doc = domino.createDocument();
      doc.body.innerHTML = test.input;
      assert.strictEqual(doc.body.innerHTML, test.expected);
    });
  },

  'preserves empty attributes when parsing across chunk boundaries': function() {
    var input = '<p><b data-note>one</b><i title="0">two</i></p>';
    var expected = '<p><b data-note="">one</b><i title="0">two</i></p>';
    for (var split = 0; split <= input.length; split++) {
      var parser = domino.createIncrementalHTMLParser();
      parser.write(input.slice(0, split));
      parser.process();
      parser.end(input.slice(split));
      assert.strictEqual(parser.process(), false);
      assert.strictEqual(parser.document().body.innerHTML, expected);
    }
  }
};

exports.parseAlgorithm.attributeNames = {
  'keeps the first value and attribute order across tokenizer paths': function() {
    var cases = [
      ['<div title="first" id=x title="second">', '<div title="first" id="x"></div>'],
      ['<div TITLE="first" id=x title="second">', '<div title="first" id="x"></div>'],
      ['<div title="first" id=x TITLE="second">', '<div title="first" id="x"></div>'],
      ['<div title="a&amp;b" title="second">', '<div title="a&amp;b"></div>'],
      ['<div title="first" title="a&amp;b">', '<div title="first"></div>'],
      ['<div title title="second">', '<div title=""></div>'],
      ['<div title="first" title>', '<div title="first"></div>'],
      ['<div title=first title=second >', '<div title="first"></div>']
    ];
    cases.forEach(function(test) {
      var doc = domino.createDocument(test[0]);
      assert.strictEqual(doc.body.innerHTML, test[1]);
      doc.body.innerHTML = test[0];
      assert.strictEqual(doc.body.innerHTML, test[1]);
    });
  },

  'accepts object property names and keeps their first values': function() {
    var input = '<div __proto__="first" constructor="first" toString="first" ' +
      'hasOwnProperty="first" __proto__="second" constructor="second" ' +
      'TOSTRING="second" hasownproperty="second">';
    var indexedPrefix = '';
    for (var i = 0; i < 25; i++) indexedPrefix += ' a' + i;
    ['', indexedPrefix].forEach(function(prefix) {
      var div = domino.createDocument(input.replace('<div', '<div' + prefix)).body.firstChild;
      ['__proto__', 'constructor', 'tostring', 'hasownproperty'].forEach(function(name) {
        assert.strictEqual(div.getAttribute(name), 'first');
      });
    });
  },

  'keeps first bare and valued attributes when the index is created': function() {
    [23, 24, 25].forEach(function(count) {
      var attrs = '';
      for (var i = 0; i < count; i++) attrs += ' a' + i;
      var doc = domino.createDocument('<div title' + attrs + ' title="second" ' +
        'id="first" ID="second"></div><div title="next"' + attrs + '></div>');
      assert.strictEqual(doc.body.firstChild.getAttribute('title'), '');
      assert.strictEqual(doc.body.firstChild.getAttribute('id'), 'first');
      assert.strictEqual(doc.body.firstChild.attributes.length, count + 2);
      assert.strictEqual(doc.body.lastChild.getAttribute('title'), 'next');
      assert.strictEqual(doc.body.lastChild.attributes.length, count + 1);
    });
  },

  'resets names between start, end, and self-closing tags': function() {
    var input = '<div title="first"></div title="ignored">' +
      '<input title="second"/><div title="third"></div>';
    assert.strictEqual(domino.createDocument(input).body.innerHTML,
      '<div title="first"></div><input title="second"><div title="third"></div>');
  },

  'resets the index after end tags with many attributes': function() {
    var attrs = '';
    for (var i = 0; i < 25; i++) attrs += ' a' + i + '="first"';
    var input = '<div' + attrs + '></div' + attrs + '>' +
      '<div' + attrs.replace(/first/g, 'next') + '></div>';
    var doc = domino.createDocument(input);
    assert.strictEqual(doc.body.innerHTML, '<div' + attrs + '></div>' +
      '<div' + attrs.replace(/first/g, 'next') + '></div>');
    assert.strictEqual(doc.body.lastChild.attributes.length, 25);
  },

  'resets the index after self-closing tags with many attributes': function() {
    var attrs = '';
    for (var i = 0; i < 25; i++) attrs += ' a' + i + '="first"';
    var input = '<img' + attrs + '/><img' + attrs.replace(/first/g, 'next') + '/>';
    var doc = domino.createDocument(input);
    assert.strictEqual(doc.body.innerHTML, '<img' + attrs + '>' +
      '<img' + attrs.replace(/first/g, 'next') + '>');
    assert.strictEqual(doc.body.lastChild.attributes.length, 25);
  },

  'preserves foreign attribute case and namespaces after duplicate removal': function() {
    var doc = domino.createDocument('<svg viewBox="first" VIEWBOX="second" ' +
      'xlink:href="first" XLINK:HREF="second"><g viewBox="next"/></svg>');
    var svg = doc.body.firstChild;
    assert.strictEqual(svg.attributes.length, 2);
    assert.strictEqual(svg.attributes[0].name, 'viewBox');
    assert.strictEqual(svg.getAttribute('viewBox'), 'first');
    assert.strictEqual(svg.getAttributeNS('http://www.w3.org/1999/xlink', 'href'), 'first');
    assert.strictEqual(svg.firstChild.getAttribute('viewBox'), 'next');
  },

  'keeps duplicate detection across every input split and one-character chunks': function() {
    var prefix = '';
    for (var i = 0; i < 25; i++) prefix += ' a' + i;
    var input = '<div' + prefix + ' title="first" TITLE="second" data-x="a&amp;b" data-x=last>' +
      '</div><div title="next"></div>';
    var expected = '<div' + prefix.replace(/a\d+/g, '$&=""') +
      ' title="first" data-x="a&amp;b"></div><div title="next"></div>';
    for (var split = 0; split <= input.length; split++) {
      var parser = domino.createIncrementalHTMLParser();
      parser.write(input.slice(0, split));
      parser.process();
      parser.end(input.slice(split));
      assert.strictEqual(parser.process(), false);
      assert.strictEqual(parser.document().body.innerHTML, expected);
    }
    var parser = domino.createIncrementalHTMLParser();
    input.split('').forEach(function(character) {
      parser.write(character);
      parser.process();
    });
    parser.end();
    assert.strictEqual(parser.process(), false);
    assert.strictEqual(parser.document().body.innerHTML, expected);
  },

  'preserves many distinct attributes through both tokenizer paths': function() {
    ['simple', 'general'].forEach(function(kind) {
      var names = [];
      var attrs = [];
      for (var i = 0; i < 10000; i++) {
        // SIMPLEATTR accepts lowercase letters and hyphens, but not digits.
        var name = kind === 'general' ? 'a' + i :
          'a-' + String.fromCharCode(97 + Math.floor(i / 676)) +
          String.fromCharCode(97 + Math.floor(i / 26) % 26) +
          String.fromCharCode(97 + i % 26);
        names.push(name);
        attrs.push(' ' + name + '="first"');
      }
      var div = domino.createDocument('<div' + attrs.join('') +
        attrs.join('').replace(/first/g, 'second') + '>').body.firstChild;
      assert.strictEqual(div.attributes.length, names.length);
      names.forEach(function(name, index) {
        assert.strictEqual(div.attributes[index].name, name);
        assert.strictEqual(div.attributes[index].value, 'first');
      });
    });
  }
};

exports.parseAlgorithm.activeFormattingReconstruction = {
  'bounds active formatting element reconstruction on mis-nested markup': function() {
    // Each <p> reconstructs the <b> left open by the previous one, so the tree
    // used to grow quadratically and exhaust the heap of a long-lived server.
    var html = '';
    for (var i = 0; i < 2000; i++) {
      html += '<p><b a' + i + '></p>';
    }
    var out = domino.createDocument(html).serialize();
    assert.ok(out.length < 2 * 1024 * 1024, 'bounded output, got ' + out.length);
    // Parsing still reaches the last paragraph.
    assert.ok(out.indexOf('<p><b a1999=""></b></p>') !== -1);

    // The same document parsed in chunks produces the same tree.
    var parser = domino.createIncrementalHTMLParser();
    for (var j = 0; j < html.length; j += 64) {
      parser.write(html.slice(j, j + 64));
    }
    parser.end();
    assert.strictEqual(parser.process(), false);
    assert.strictEqual(parser.document().serialize(), out);
  },

  'bounds the active formatting element list on unclosed formatting tags': function() {
    // <i /> is not self-closing, so every icon stays in the active formatting
    // list and every later <li> scans and clones it. A long list used to make
    // parsing quadratic in time even when the output was small.
    var html = '<ul>';
    for (var i = 0; i < 2000; i++) {
      html += '<li><i class="icon-' + i + '" /> Item ' + i + '</li>';
    }
    html += '</ul>';
    var out = domino.createDocument(html).serialize();
    assert.ok(out.length < 4 * 1024 * 1024, 'bounded output, got ' + out.length);
    assert.ok(out.indexOf('Item 1999') !== -1);

    // The list itself is capped: push() drops the oldest non-marker entry.
    var afe = new ActiveFormattingElements();
    for (var j = 0; j < 1000; j++) {
      afe.push({
        localName: 'i',
        _numattrs: 1,
        hasAttribute: function() { return false; },
        getAttribute: function() { return ''; },
      }, [['class', 'icon-' + j]]);
    }
    assert.strictEqual(afe.list.length, 256);
    assert.strictEqual(afe.attrs.length, 256);
  },

  'counts cloned attributes in the formatting reconstruction budget': function() {
    // One formatting element with many attributes, reconstructed once per
    // paragraph: the budget counts the copies, not only the elements.
    var attrs = '';
    for (var i = 0; i < 1500; i++) attrs += ' a' + i;
    var html = '<p><b' + attrs + '></p>';
    for (var j = 0; j < 750; j++) html += '<p>a</p>';
    var out = domino.createDocument(html).serialize();
    assert.ok(out.length < 2 * 1024 * 1024, 'bounded output, got ' + out.length);
  },

  'keeps active formatting element reconstruction for normal markup': function() {
    assert.strictEqual(
      domino.createDocument('<p><b>1</p><p>2').body.innerHTML,
      '<p><b>1</b></p><p><b>2</b></p>',
    );
    // A normal list of 150 items with <i class="icon-0" /> (not self-closing)
    // is fully reconstructed, as in a browser.
    var html = '<ul>';
    for (var i = 0; i < 150; i++) html += '<li><i class="icon-' + i + '" /> Item ' + i + '</li>';
    html += '</ul>';
    var out = domino.createDocument(html).body.innerHTML;
    var last = out.slice(out.lastIndexOf('<li>'));
    var count = last.split('<i ').length - 1;
    assert.strictEqual(count, 150, 'last item has 150 icons, got ' + count);
  }
};
