'use strict';
var assert = require('assert');
var domino = require('../lib');

function deepTree(doc, depth, tag) {
  // Build detached fixtures without unrelated ancestor-cache invalidation work.
  var clock = doc.modclock;
  doc.modclock = 0;
  var root = doc.createElement(tag || 'div');
  var leaf = root;
  try {
    for (var i = 1; i < depth; i++) {
      var parent = tag === 'template' ? leaf.content : leaf;
      var child = parent.ownerDocument.createElement(tag || 'div');
      parent._appendChild(child);
      leaf = child;
    }
  } finally {
    doc.modclock = clock;
  }
  return {root: root, leaf: leaf};
}

exports.deepHTML = {
  'parses and serializes the nested Angular SSR sanitizer input': function() {
    var input = '<div>'.repeat(8000) + 'x<div></div>'.repeat(8000) + '</div>'.repeat(8000);
    var template = domino.createDocument().createElement('template');
    template.innerHTML = input;
    assert.strictEqual(template.innerHTML, input);
    assert.strictEqual(template.content.firstChild.ownerDocument, template.content.ownerDocument);
  },

  'parses and serializes deep children inside paragraph scope boundaries': function() {
    ['template', 'button'].forEach(function(tag) {
      var input = '<p><' + tag + '>' + '<div>'.repeat(8000) + 'text' +
        '</div>'.repeat(8000) + '</' + tag + '></p>';
      assert.strictEqual(domino.createDocument(input).body.innerHTML, input);
    });
  },

  'adopts a deep subtree without changing its former siblings': function() {
    var source = domino.createDocument();
    var target = source.implementation.createDocument(null, null, null);
    var tree = deepTree(source, 20000);
    var container = source.createElement('section');
    var before = source.createElement('span');
    var after = source.createElement('span');
    source.body.appendChild(container);
    before.id = 'before';
    after.id = 'after';
    container.appendChild(before);
    container.appendChild(after);
    assert.strictEqual(source.getElementById('after'), after);
    var afterId = after._nid;
    container.insertBefore(tree.root, after);
    assert.strictEqual(tree.root.nextSibling, after);
    assert.strictEqual(after._nid, afterId);
    assert.strictEqual(tree.root.tagName, 'DIV');
    assert.strictEqual(tree.leaf.tagName, 'DIV');
    tree.root.lastModTime;
    tree.leaf.lastModTime;

    assert.strictEqual(target.adoptNode(tree.root), tree.root);
    assert.strictEqual(tree.root.parentNode, null);
    assert.strictEqual(container.firstChild, before);
    assert.strictEqual(container.lastChild, after);
    assert.strictEqual(before.ownerDocument, source);
    assert.strictEqual(after.ownerDocument, source);
    assert.strictEqual(before.rooted, true);
    assert.strictEqual(after.rooted, true);
    assert.strictEqual(after._nid, afterId);
    assert.strictEqual(source.getElementById('before'), before);
    assert.strictEqual(source.getElementById('after'), after);
    for (var node = tree.root; node !== null; node = node.firstChild) {
      assert.strictEqual(node.ownerDocument, target);
      assert.strictEqual(node._lastModTime, undefined);
      assert.strictEqual(node.tagName, 'div');
    }
  },

  'does not read the subtree root sibling when visiting a leaf': function() {
    var source = domino.createDocument();
    var target = domino.createDocument();
    [source.createElement('span'), source.createTextNode('text'),
      source.createComment('comment')].forEach(function(node) {
      Object.defineProperty(node, 'nextSibling', {
        get: function() { throw new Error('a leaf traversal must not read its next sibling'); }
      });
      source.mutateInsert(node);
      assert.strictEqual(node.rooted, true);
      source.mutateRemove(node);
      assert.strictEqual(node.rooted, false);
      target.adoptNode(node);
      assert.strictEqual(node.ownerDocument, target);
    });
  },

  'roots and uproots a deep subtree while maintaining the id index': function() {
    var doc = domino.createDocument();
    var tree = deepTree(doc, 20000);
    tree.root.id = 'root';
    tree.leaf.id = 'leaf';
    assert.strictEqual(doc.getElementById('leaf'), null);
    doc.body.appendChild(tree.root);
    assert.strictEqual(doc.getElementById('root'), tree.root);
    assert.strictEqual(doc.getElementById('leaf'), tree.leaf);
    assert.strictEqual(tree.leaf.rooted, true);
    tree.root.remove();
    assert.strictEqual(doc.getElementById('root'), null);
    assert.strictEqual(doc.getElementById('leaf'), null);
    assert.strictEqual(tree.root.rooted, false);
    assert.strictEqual(tree.leaf.rooted, false);
    doc.body.appendChild(tree.root);
    assert.strictEqual(doc.getElementById('leaf'), tree.leaf);
  },

  'serializes deep children in order without leaving the requested subtree': function() {
    var doc = domino.createDocument();
    var tree = deepTree(doc, 20000);
    tree.leaf.textContent = 'a&b';
    var sibling = doc.createElement('span');
    sibling.textContent = 'end';
    tree.root.appendChild(sibling);
    var parent = doc.createElement('section');
    parent.appendChild(tree.root);
    parent.appendChild(doc.createElement('aside'));
    var expected = '<div>'.repeat(20000) + 'a&amp;b' + '</div>'.repeat(19999) +
      '<span>end</span></div>';
    assert.strictEqual(tree.root.outerHTML, expected);
    assert.strictEqual(tree.root.innerHTML, expected.slice(5, -6));
  },

  'serializes deeply nested template content': function() {
    var doc = domino.createDocument();
    var tree = deepTree(doc, 10000, 'template');
    tree.leaf.content.appendChild(tree.leaf.content.ownerDocument.createTextNode('a&b'));
    var expected = '<template>'.repeat(10000) + 'a&amp;b' + '</template>'.repeat(10000);
    assert.strictEqual(tree.root.outerHTML, expected);
    assert.strictEqual(tree.root.innerHTML, expected.slice(10, -11));
  },

  'preserves custom serializers, cached HTML, and void element behavior': function() {
    var doc = domino.createDocument();
    var root = doc.createElement('div');
    ['span', 'template'].forEach(function(tag) {
      var child = doc.createElement(tag);
      Object.defineProperty(child, 'serialize', {value: function() { return '<b>custom</b>'; }});
      root.appendChild(child);
    });
    var template = doc.createElement('template');
    Object.defineProperty(template.content, 'serialize', {
      value: function() { return '<mark>fragment</mark>'; }
    });
    root.appendChild(template);
    var cached = doc.createElement('section');
    cached.dangerouslySetInnerHTML = '<i>cached</i>';
    root.appendChild(cached);
    var img = doc.createElement('img');
    img.appendChild(doc.createElement('aside'));
    root.appendChild(img);
    assert.strictEqual(root.outerHTML, '<div><span><b>custom</b></span>' +
      '<template><b>custom</b></template><template><mark>fragment</mark></template>' +
      '<section><i>cached</i></section><img></div>');
  }
};

exports.paragraphScope = {
  'does not scan a deep stack that has no HTML paragraph': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var stack = new Stack();
    var reads = 0;
    var element = {
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      get localName() { reads++; return 'div'; }
    };
    for (var i = 0; i < 10000; i++) stack.push(element);
    reads = 0;
    assert.strictEqual(stack.inButtonScope('p'), false);
    assert.ok(reads < 32, 'an absent paragraph should not require a scan of the deep stack');
  },

  'does not scan deep children when a paragraph is outside the button scope': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var doc = domino.createDocument();
    ['template', 'button'].forEach(function(tag) {
      var stack = new Stack();
      var reads = 0;
      var element = {
        namespaceURI: 'http://www.w3.org/1999/xhtml',
        get localName() { reads++; return 'div'; }
      };
      stack.push(doc.createElement('html'));
      stack.push(doc.createElement('p'));
      stack.push(doc.createElement(tag));
      for (var i = 0; i < 10000; i++) stack.push(element);
      reads = 0;
      assert.strictEqual(stack.paragraphs, 1);
      assert.strictEqual(stack.inButtonScope('p'), false);
      assert.ok(reads < 32, 'a paragraph outside ' + tag + ' must not scan the deep stack');
      stack.truncate(2);
      assert.strictEqual(stack.paragraphs, 1);
      assert.strictEqual(stack.inButtonScope('p'), true);
    });
  },

  'matches paragraph scope scans through mixed stack mutations': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var doc = domino.createDocument();
    var stack = new Stack();
    var html = 'http://www.w3.org/1999/xhtml';
    var svg = 'http://www.w3.org/2000/svg';
    var math = 'http://www.w3.org/1998/Math/MathML';
    var tags = [[html, 'p'], [html, 'p'], [html, 'div'], [html, 'button'],
      [html, 'template'], [html, 'table'], [html, 'span'], [svg, 'p'],
      [svg, 'foreignObject'], [math, 'mtext']];
    var boundaries = {};
    boundaries[html] = ['applet', 'caption', 'html', 'table', 'td', 'th',
      'marquee', 'object', 'template', 'button'];
    boundaries[svg] = ['foreignObject', 'desc', 'title'];
    boundaries[math] = ['mi', 'mo', 'mn', 'ms', 'mtext', 'annotation-xml'];
    var seed = 12345;
    function next(n) { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed >>> 16) % n; }
    for (var i = 0; i < 1000; i++) {
      var operation = next(6);
      if (operation < 3 || stack.elements.length === 0) {
        var tag = tags[next(tags.length)];
        stack.push(doc.createElementNS(tag[0], tag[1]));
      }
      else if (operation === 3) stack.pop();
      else if (operation === 4) stack.removeElement(stack.elements[next(stack.elements.length)]);
      else stack.truncate(next(stack.elements.length + 1));

      var paragraphs = 0;
      var expected = false;
      var found = false;
      for (var j = stack.elements.length-1; j >= 0; j--) {
        var element = stack.elements[j];
        var isParagraph = element.namespaceURI === html && element.localName === 'p';
        if (isParagraph) paragraphs++;
        if (!found) {
          if (isParagraph) { expected = true; found = true; }
          else if ((boundaries[element.namespaceURI] || []).indexOf(element.localName) !== -1) {
            found = true;
          }
        }
      }
      assert.strictEqual(stack.paragraphs, paragraphs, 'paragraph count after mutation ' + i);
      assert.strictEqual(stack.inButtonScope('p'), expected, 'paragraph scope after mutation ' + i);
    }
  },

  'preserves scopes after pushes, removals, and every truncation path': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var doc = domino.createDocument();
    var stack = new Stack();
    var p = doc.createElement('p');
    var other = doc.createElement('p');
    var div = doc.createElement('div');
    stack.push(doc.createElement('html'));
    stack.push(p);
    stack.push(other);
    stack.removeElement(p);
    assert.strictEqual(stack.paragraphs, 1);
    assert.strictEqual(stack.inButtonScope('p'), true);
    stack.pop();
    assert.strictEqual(stack.paragraphs, 0);
    assert.strictEqual(stack.inButtonScope('p'), false);
    stack.push(p);
    stack.push(doc.createElement('button'));
    assert.strictEqual(stack.inButtonScope('p'), false);
    stack.push(other);
    assert.strictEqual(stack.inButtonScope('p'), true);
    stack.popElement(other);
    assert.strictEqual(stack.paragraphs, 1);
    assert.strictEqual(stack.inButtonScope('p'), false);
    stack.clearToContext({'http://www.w3.org/1999/xhtml': {html: true}});
    assert.strictEqual(stack.paragraphs, 0);
    assert.strictEqual(stack.inButtonScope('p'), false);
    stack.push(p);
    stack.push(div);
    stack.popElementType(domino.impl.HTMLParagraphElement);
    assert.strictEqual(stack.paragraphs, 0);
    assert.strictEqual(stack.inButtonScope('p'), false);
    stack.push(p);
    stack.push(div);
    stack.popTag('div');
    assert.strictEqual(stack.paragraphs, 1);
    assert.strictEqual(stack.inButtonScope('p'), true);
    stack.generateImpliedEndTags();
    assert.strictEqual(stack.paragraphs, 0);
    assert.strictEqual(stack.inButtonScope('p'), false);
    stack.push(doc.createElementNS('http://www.w3.org/2000/svg', 'p'));
    assert.strictEqual(stack.inButtonScope('p'), false);
    assert.strictEqual(stack.inButtonScope('html'), true);
  }
};

exports.deepScope = {
  'compares a node with its direct parent and children': function() {
    var doc = domino.createDocument();
    var a = doc.createElement('div');
    var b = doc.createElement('span');
    var c = doc.createElement('i');
    var d = doc.createElement('b');
    doc.body.appendChild(a);
    a.appendChild(b);
    b.appendChild(c);
    doc.body.appendChild(d);
    // DOCUMENT_POSITION_FOLLOWING (4) + CONTAINED_BY (16),
    // DOCUMENT_POSITION_PRECEDING (2) + CONTAINS (8).
    assert.strictEqual(a.compareDocumentPosition(b), 4 + 16);
    assert.strictEqual(b.compareDocumentPosition(a), 2 + 8);
    assert.strictEqual(a.compareDocumentPosition(c), 4 + 16);
    assert.strictEqual(c.compareDocumentPosition(a), 2 + 8);
    assert.strictEqual(a.compareDocumentPosition(d), 4);
    assert.strictEqual(d.compareDocumentPosition(a), 2);
    assert.strictEqual(a.compareDocumentPosition(a), 0);
    assert.strictEqual(a.contains(c), true);
    assert.strictEqual(c.contains(a), false);
    assert.strictEqual(a.contains(d), false);
  },

  'compares every parent and child of a deep subtree': function() {
    var doc = domino.createDocument();
    var tree = deepTree(doc, 20000);
    doc.body.appendChild(tree.root);
    assert.strictEqual(tree.root.contains(tree.leaf), true);
    var parent = tree.root;
    var count = 0;
    while (parent.firstChild) {
      var child = parent.firstChild;
      // Without the parent/child fast path every check is O(depth), so this
      // walk is quadratic and exceeds the test timeout.
      assert.strictEqual(parent.compareDocumentPosition(child), 4 + 16);
      assert.strictEqual(child.compareDocumentPosition(parent), 2 + 8);
      parent = child;
      count++;
    }
    assert.strictEqual(count, 19999);
    assert.strictEqual(parent, tree.leaf);
  },

  'does not scan a deep stack for an HTML tag that is not open': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var stack = new Stack();
    var reads = 0;
    var element = {
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      get localName() { reads++; return 'rt'; }
    };
    for (var i = 0; i < 10000; i++) stack.push(element);
    reads = 0;
    assert.strictEqual(stack.inScope('ruby'), false);
    assert.ok(reads < 32, 'an absent tag must not scan the deep stack, read ' + reads);
  },

  'keeps open tag counts accurate across stack mutations': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var doc = domino.createDocument();
    var stack = new Stack();
    var html = doc.createElement('html');
    var ruby = doc.createElement('ruby');
    var rt = doc.createElement('rt');
    var svg = doc.createElementNS('http://www.w3.org/2000/svg', 'ruby');
    stack.push(html);
    assert.strictEqual(stack.inScope('ruby'), false);
    stack.push(svg);
    assert.strictEqual(stack.inScope('ruby'), false);
    stack.push(ruby);
    stack.push(rt);
    assert.strictEqual(stack.inScope('ruby'), true);
    assert.strictEqual(stack.contains('rt'), true);
    stack.removeElement(ruby);
    assert.strictEqual(stack.inScope('ruby'), false);
    assert.strictEqual(stack.contains('rt'), true);
    stack.push(ruby);
    assert.strictEqual(stack.inScope('ruby'), true);
    stack.truncate(2);
    assert.strictEqual(stack.inScope('ruby'), false);
    assert.strictEqual(stack.contains('rt'), false);
    stack.pop();
    assert.strictEqual(stack.inScope('html'), true);
    stack.popTag('html');
    assert.strictEqual(stack.contains('html'), false);
  },

  'parses deeply nested ruby annotation elements': function() {
    var depth = 16000;
    var doc = domino.createDocument('<rt>'.repeat(depth));
    assert.strictEqual(doc.body.innerHTML,
      '<rt>'.repeat(depth) + '</rt>'.repeat(depth));
    assert.strictEqual(
      domino.createDocument('<ruby><rb>a<rt>b<rtc>c</ruby>').body.innerHTML,
      '<ruby><rb>a</rb><rt>b</rt><rtc>c</rtc></ruby>'
    );
  }
};

exports.deepScope2 = {
  'checks scopes and list stops without reading a deep stack': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var stack = new Stack();
    var reads = 0;
    function fake(name) {
      var element = {namespaceURI: 'http://www.w3.org/1999/xhtml'};
      Object.defineProperty(element, 'localName', {
        get: function() { reads++; return name; }
      });
      return element;
    }
    var html = fake('html');
    stack.push(html);
    var div = fake('div');
    for (var i = 0; i < 10000; i++) stack.push(div);
    reads = 0;
    assert.strictEqual(stack.contains('template'), false);
    assert.strictEqual(stack.inScope('body'), false);
    assert.strictEqual(stack.inScope('button'), false);
    assert.strictEqual(stack.inListItemScope('li'), false);
    assert.strictEqual(stack.inTableScope('table'), false);
    assert.strictEqual(stack.elementTypeInScope(domino.impl.HTMLHeadingElement), false);
    assert.strictEqual(stack.lastInsertionModeCandidate(), html);
    assert.strictEqual(stack.lastListItemStop(), html);
    assert.ok(reads < 32, 'scope checks read the deep stack ' + reads);
  },

  'keeps scope tracking accurate across mutations and barriers': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var doc = domino.createDocument();
    var stack = new Stack();
    var html = doc.createElement('html');
    var body = doc.createElement('body');
    var li = doc.createElement('li');
    var div = doc.createElement('div');
    var table = doc.createElement('table');
    var heading = doc.createElement('h1');
    var template = doc.createElement('template');
    var b = doc.createElement('b');
    stack.push(html);
    stack.push(body);
    stack.push(li);
    for (var i = 0; i < 1000; i++) stack.push(div);
    assert.strictEqual(stack.lastListItemStop(), li);
    assert.strictEqual(stack.inListItemScope('li'), true);
    assert.strictEqual(stack.inScope('body'), true);
    assert.strictEqual(stack.elementTypeInScope(domino.impl.HTMLHeadingElement), false);

    stack.push(table);
    assert.strictEqual(stack.lastListItemStop(), table);
    assert.strictEqual(stack.inListItemScope('li'), false);
    assert.strictEqual(stack.inScope('body'), false);
    assert.strictEqual(stack.lastInsertionModeCandidate(), table);
    stack.push(heading);
    assert.strictEqual(stack.elementTypeInScope(domino.impl.HTMLHeadingElement), true);
    stack.push(template);
    assert.strictEqual(stack.elementTypeInScope(domino.impl.HTMLHeadingElement), false);
    assert.strictEqual(stack.inScope('body'), false);

    stack.removeElement(template);
    assert.strictEqual(stack.elementTypeInScope(domino.impl.HTMLHeadingElement), true);
    assert.strictEqual(stack.lastListItemStop(), heading);
    stack.removeElement(table);
    assert.strictEqual(stack.inScope('body'), true);
    assert.strictEqual(stack.inListItemScope('li'), true);
    assert.strictEqual(stack.lastListItemStop(), heading);
    assert.strictEqual(stack.lastInsertionModeCandidate(), body);

    stack.insertElementAt(2, b);
    assert.strictEqual(stack.elements[2], b);
    assert.strictEqual(stack.contains('b'), true);
    assert.strictEqual(stack.inListItemScope('li'), true);
    stack.removeElement(b);
    assert.strictEqual(stack.contains('b'), false);
    assert.strictEqual(stack.elements[2], li);

    var dd = doc.createElement('dd');
    stack.push(dd);
    assert.strictEqual(stack.lastListItemStop(), dd);
    assert.strictEqual(stack.lastInsertionModeCandidate(), body);
    stack.pop();
    assert.strictEqual(stack.lastListItemStop(), heading);
    stack.pop(); // heading
    assert.strictEqual(stack.lastListItemStop(), li);
    stack.truncate(3);
    assert.strictEqual(stack.lastListItemStop(), li);
    assert.strictEqual(stack.lastInsertionModeCandidate(), body);
    assert.strictEqual(stack.inScope('body'), true);
  },

  'closes list items across deep address/div/p ancestors': function() {
    var doc = domino.createDocument(
      '<div>'.repeat(1000) + '<li>' + '<div>'.repeat(1000) + '<li>x');
    var items = doc.getElementsByTagName('li');
    assert.strictEqual(items.length, 2);
    assert.strictEqual(items[0].parentNode, items[1].parentNode);
    assert.strictEqual(items[0].nextSibling, items[1]);
    assert.strictEqual(items[1].textContent, 'x');
    var node = items[0].firstChild, depth = 0;
    while (node && node.tagName === 'DIV') {
      depth++;
      node = node.firstChild;
    }
    assert.strictEqual(depth, 1000);
    assert.strictEqual(node, null);
  }
};

exports.deepScope3 = {
  'keeps indexes and top when a stack entry is replaced in place': function() {
    var Stack = require('../lib/HTMLParser').ElementStack;
    var doc = domino.createDocument();
    var stack = new Stack();
    var html = doc.createElement('html');
    var body = doc.createElement('body');
    var li = doc.createElement('li');
    var div = doc.createElement('div');
    var h2 = doc.createElement('h2');
    var span = doc.createElement('span');
    stack.push(html);
    stack.push(body);
    stack.push(li);
    for (var i = 0; i < 1000; i++) stack.push(div);
    stack.push(h2);
    assert.strictEqual(stack.top, h2);
    assert.strictEqual(stack.elementTypeInScope(domino.impl.HTMLHeadingElement), true);
    assert.strictEqual(stack.lastListItemStop(), h2);
    stack.replaceElementAt(stack.elements.length - 1, span);
    assert.strictEqual(stack.top, span);
    assert.strictEqual(stack.elements[stack.elements.length - 1], span);
    assert.strictEqual(stack.contains('h2'), false);
    assert.strictEqual(stack.contains('span'), true);
    assert.strictEqual(stack.elementTypeInScope(domino.impl.HTMLHeadingElement), false);
    assert.strictEqual(stack.lastListItemStop(), li);
    assert.strictEqual(stack.lastInsertionModeCandidate(), body);
    assert.strictEqual(stack.inListItemScope('li'), true);
    assert.strictEqual(stack.inScope('body'), true);
  }
};
