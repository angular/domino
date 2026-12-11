'use strict';
var domino = require('../lib');
var puppeteer = require('puppeteer');
var NodeUtils = require('../lib/NodeUtils');

exports = exports.xss = {};

// Tests for HTML serialization concentrating on possible "Mutation based
// XSS vectors"; see https://cure53.de/fp170.pdf

// If we change HTML serialization such that any of these tests fail, please
// review the change very carefully for potential XSS vectors!

async function alertFired(html) {
  let alerted = false;
  const page = await browser.newPage();
  page.on('dialog', async (dialog) => {
    alerted = true;
    await dialog.accept();
  });
  await page.goto('data:text/html,' + html, { waitUntil: 'load' });
  return alerted;
}

/** @type {puppeteer.Browser} */
let browser;

exports.before = async function () {
  browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--incognito'],
  });
};

exports.after = async function () {
  await browser.close();
};

exports.fp170_31 = function () {
  var document = domino.createDocument('<img src="test.jpg" alt="``onload=xss()" />');
  // In particular, ensure alt attribute is quoted, not: ...alt=``onload=xss()
  document.body.innerHTML.should.equal('<img src="test.jpg" alt="``onload=xss()">');
};

exports.fp170_32 = function () {
  var document = domino.createDocument('<article  xmlns="urn:img src=x onerror=xss()//">123');
  // XXX check XML serialization as well, once that's implemented
  // In particular, ensure that the xmlns string isn't used as an XML prefix
  // when serializing (and, of course, that attribute value is quoted)
  document.body.innerHTML.should.equal(
    '<article xmlns="urn:img src=x onerror=xss()//">123</article>',
  );
};

exports.fp170_33 = function () {
  var document = domino.createDocument(
    '<p style="font -family:\'ar\\27\\3bx\\3aexpression\\28xss\\28\\29\\29\\3bial\'"></p>',
  );
  // Be sure domino doesn't decode the backslash escapes
  // (especially in the future if we parse the CSS values more fully)
  document.body.innerHTML.should.equal(
    '<p style="font -family:\'ar\\27\\3bx\\3aexpression\\28xss\\28\\29\\29\\3bial\'"></p>',
  );
};

exports.fp170_34 = function () {
  var document = domino.createDocument(
    '<p style="font -family:\'ar&quot;;x=expression(xss())/*ial\'"></p>',
  );
  // Be sure domino re-encodes the entities correctly
  // (especially in the future if we parse the CSS values more fully)
  document.body.innerHTML.should.equal(
    '<p style="font -family:\'ar&quot;;x=expression(xss())/*ial\'"></p>',
  );
};

exports.fp170_35 = function () {
  var document = domino.createDocument(
    '<img style="font-fa\\22onload\\3dxss\\28\\29\\20mily:\'arial\'" src="test.jpg" />',
  );
  // Again, ensure domino doesn't decode the backslash escapes
  // (especially in the future if we parse the CSS values more fully)
  document.body.innerHTML.should.equal(
    '<img style="font-fa\\22onload\\3dxss\\28\\29\\20mily:\'arial\'" src="test.jpg">',
  );
};

exports.fp170_36 = function () {
  var document = domino.createDocument(
    "<style>*{font-family:'ar&lt;img src=&quot;test.jpg&quot; onload=&quot;xss()&quot;/&gt;ial'}</style>",
  );
  // Ensure that HTML entities are properly encoded inside <style>
  document.head.innerHTML.should.equal(
    "<style>*{font-family:'ar&lt;img src=&quot;test.jpg&quot; onload=&quot;xss()&quot;/&gt;ial'}</style>",
  );
};

exports.fp170_37 = function () {
  var document = domino.createDocument(
    "<p><svg><style>*{font-family:'&lt;&sol;style&gt;&lt;img/src=x&Tab;onerror=xss()&sol;&sol;'}</style></svg></p>",
  );
  // Ensure that HTML entities are properly encoded inside <style>
  document.body.innerHTML.should.equal(
    "<p><svg><style>*{font-family:'&lt;/style&gt;&lt;img/src=x\tonerror=xss()//'}</style></svg></p>",
  );
};

const HTML_ELEMENT = null;
const SVG = 'http://www.w3.org/2000/svg';
const MATHML = 'http://www.w3.org/1998/Math/MathML';

exports.htmlStyleTextMovedIntoForeignContentIsEscaped = function () {
  const payload =
    '--literal:"&copy;\u00A0";/*<img><script>alert("foreign-style-xss")</script>*/';
  const document = domino.createDocument('');
  const svg = document.createElementNS(SVG, 'svg');
  const group = document.createElementNS(SVG, 'g');
  const wrapper = document.createElement('g');
  const style = document.createElement('style');
  const marker = document.createElement('span');
  style.textContent = payload;
  marker.textContent = 'kept';
  style.appendChild(marker);
  wrapper.appendChild(style);
  svg.appendChild(group);
  document.body.appendChild(svg);
  document.body.appendChild(wrapper);
  document.serialize().should.containEql('<style>' + payload);
  group.appendChild(wrapper);

  const html = document.serialize();
  html.should.containEql(
    '--literal:"&amp;copy;&nbsp;";/*&lt;img&gt;&lt;script&gt;',
  );
  html.should.containEql('&lt;/script&gt;*/');
  html.should.containEql('<span>kept</span>');
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

const styleCss =
  '@media (width < 600px) { svg > g { --label: "&"; } }' +
  '/*<img><script>alert(1)</script>*/';
const serializedStyleCss =
  '@media (width &lt; 600px) { svg &gt; g { --label: "&amp;"; } }' +
  '/*&lt;img&gt;&lt;script&gt;alert(1)&lt;/script&gt;*/';
// Placeholder for a <style> with `styleCss` in `serializeStyleTree()` trees.
const STYLE = {};

// Appends the way Angular's DomRenderer does: the children of a <template> go
// to its content.
function append(parent, child) {
  (parent.localName === 'template' && parent.content ?
    parent.content : parent).appendChild(child);
}

function el(namespace, name, children = [], attributes = {}) {
  return { namespace, name, children, attributes };
}

function serializeStyleTree(tree) {
  const document = domino.createDocument('');
  let style;
  const build = (parent, node) => {
    if (node === STYLE) {
      style = document.createElement('style');
      style.textContent = styleCss;
      append(parent, style);
      return;
    }
    const element = node.namespace ?
      document.createElementNS(node.namespace, node.name) :
      document.createElement(node.name);
    for (const attribute in node.attributes) {
      element.setAttribute(attribute, node.attributes[attribute]);
    }
    append(parent, element);
    for (const child of node.children) {
      build(element, child);
    }
  };
  build(document.body, tree);
  return { html: document.serialize(), style };
}

function createStyleDocument(ancestors) {
  const document = domino.createDocument('');
  let parent = document.body;
  for (const [namespace, name, attributes = {}] of ancestors) {
    const element = namespace ?
      document.createElementNS(namespace, name) : document.createElement(name);
    for (const attribute in attributes) {
      element.setAttribute(attribute, attributes[attribute]);
    }
    append(parent, element);
    parent = element;
  }

  const style = document.createElement('style');
  style.textContent = styleCss;
  append(parent, style);
  return { document, style };
}

function assertStyleSerialization(ancestors, expected) {
  const { document, style } = createStyleDocument(ancestors);
  const serialized = '<style>' + expected + '</style>';
  document.body.serialize().should.containEql(serialized);
  style.outerHTML.should.equal(serialized);
}

exports.rawContentIsEscapedInsideSvgOrMath = function () {
  const escaped = [
    [[SVG, 'svg']],
    [[SVG, 'svg'], [HTML_ELEMENT, 'g']],
    [[SVG, 'svg'], [SVG, 'foreignObject'], [HTML_ELEMENT, 'svg']],
    [[SVG, 'svg'], [HTML_ELEMENT, 'div'], [SVG, 'svg']],
    [[MATHML, 'math'], [HTML_ELEMENT, 'mtext'], [HTML_ELEMENT, 'mglyph']],
    [[MATHML, 'math'],
      [MATHML, 'annotation-xml', { encoding: 'application/xml' }]],
    [[MATHML, 'math'], [SVG, 'foreignObject']],
    [[MATHML, 'math'], [HTML_ELEMENT, 'title']],
    [[SVG, 'svg'], [MATHML, 'mtext']],
    [[SVG, 'svg'],
      [HTML_ELEMENT, 'annotation-xml', { encoding: 'text/html' }]],
    // Integration points are not tracked: whether a parser reads their
    // content as HTML depends on what comes before it, so any `svg` or `math`
    // element around raw text gets it escaped.
    [[SVG, 'svg'], [SVG, 'foreignObject'], [HTML_ELEMENT, 'div']],
    [[SVG, 'svg'], [SVG, 'foreignObject'], [SVG, 'a']],
    [[MATHML, 'math'], [HTML_ELEMENT, 'mtext']],
    [[MATHML, 'math'],
      [MATHML, 'annotation-xml', { encoding: 'text/html' }]],
    [[MATHML, 'math'],
      [MATHML, 'annotation-xml', { encoding: 'application/xml' }],
      [HTML_ELEMENT, 'div']],
    // Template contents are serialized in place.
    [[SVG, 'svg'], [HTML_ELEMENT, 'template']],
    [[MATHML, 'math'], [HTML_ELEMENT, 'template']],
    // A parser reads tag names case-insensitively, whatever the namespace.
    [['http://www.w3.org/1999/xhtml', 'SvG']],
    [['urn:example', 'MATH']],
  ];
  const raw = [
    [],
    [[HTML_ELEMENT, 'div']],
    // Outside of an `svg` or `math` element, a parser reads these as HTML.
    [[SVG, 'g']],
    [[SVG, 'foreignObject']],
    [[MATHML, 'mtext']],
    [[HTML_ELEMENT, 'svgs'], [HTML_ELEMENT, 'mat']],
    [['urn:example', 'x:svg']],
  ];
  for (const ancestors of escaped) {
    assertStyleSerialization(ancestors, serializedStyleCss);
  }
  for (const ancestors of raw) {
    assertStyleSerialization(ancestors, styleCss);
  }
};

exports.rawContentIsEscapedOnceAParserMayLeaveTheTree = async function () {
  const icon = el(SVG, 'svg', [el(SVG, 'g', [el(HTML_ELEMENT, 'span')])]);
  const serialized = '<style>' + serializedStyleCss + '</style>';
  const trees = [
    // The <span> pops a parser out of the icon back to the <foreignObject>,
    // and the stray </svg> of the icon then closes the <svg> around it.
    el(SVG, 'svg', [el(SVG, 'svg', [el(SVG, 'foreignObject', [icon, STYLE])])]),
    // The ignored <tr> leaves a stray </tr> that closes the foreign <tr>.
    el(SVG, 'svg', [el(HTML_ELEMENT, 'tr', [el(SVG, 'foreignObject', [
      el(HTML_ELEMENT, 'tr'), STYLE])])]),
    // <tr> is ignored outside of a table, so <mglyph> stays MathML.
    el(MATHML, 'math', [el(MATHML, 'mtext', [
      el(HTML_ELEMENT, 'tr', [el(MATHML, 'mglyph', [STYLE])])])]),
    // <table> pops a parser out of the <svg>, so <math> starts MathML.
    el(SVG, 'svg', [el(HTML_ELEMENT, 'table'),
      el(MATHML, 'math', [el(HTML_ELEMENT, 'title', [STYLE])])]),
    // <div> closes the <p> and <textarea> is ended by the one inside it, so
    // <mglyph> is read at the <mtext>, where it stays MathML.
    el(MATHML, 'math', [el(MATHML, 'mtext', [el(HTML_ELEMENT, 'p', [
      el(HTML_ELEMENT, 'div'), el(MATHML, 'mglyph', [STYLE])])])]),
    // A <form> inside a form is ignored, its stray </form> closes the foreign
    // one.
    el(HTML_ELEMENT, 'form', [el(SVG, 'svg', [el(SVG, 'form', [
      el(SVG, 'foreignObject', [el(HTML_ELEMENT, 'form'), STYLE])])])]),
    // <b> pops the <mglyph> back to the <mtext>, and its stray </mglyph> then
    // closes the outer one.
    el(MATHML, 'math', [el(MATHML, 'mglyph', [el(MATHML, 'mtext', [
      el(MATHML, 'mglyph', [el(HTML_ELEMENT, 'b')]), STYLE])])]),
    // <div> closes the <p> and the <a> in it, so the stray </a> reaches the
    // <foreignObject> and closes the SVG <a> around it.
    el(SVG, 'svg', [el(SVG, 'a', [el(SVG, 'foreignObject', [
      el(HTML_ELEMENT, 'p', [el(HTML_ELEMENT, 'a', [el(HTML_ELEMENT, 'div')]),
        STYLE])])], { href: '/x' })]),
    // An <input> has no end tag, but it is not void in foreign content, so it
    // stays open: the stray </input> then closes it with the <foreignObject>
    // in it, and in <annotation-xml> it makes the <svg> after it MathML.
    el(SVG, 'svg', [el(HTML_ELEMENT, 'input'), el(SVG, 'foreignObject', [
      el(SVG, 'input'), STYLE])]),
    el(MATHML, 'math', [el(MATHML, 'annotation-xml', [
      el(HTML_ELEMENT, 'input'), el(SVG, 'svg', [el(SVG, 'foreignObject', [
        STYLE])])])]),
    // An <svg> in a table is foster parented, so the HTML at its <desc> is
    // parsed in the table insertion mode, where <table> pops up to the outer
    // table and the stray </desc></svg> then close the outer ones.
    el(SVG, 'svg', [el(SVG, 'svg', [el(SVG, 'desc', [
      el(HTML_ELEMENT, 'table', [el(SVG, 'svg', [el(SVG, 'desc', [
        el(HTML_ELEMENT, 'table')])])]), STYLE])])]),
    // As SVG, <td> leaves the parser in the table insertion mode.
    el(SVG, 'svg', [el(SVG, 'svg', [el(SVG, 'foreignObject', [
      el(HTML_ELEMENT, 'table', [el(SVG, 'svg', [el(SVG, 'td', [
        el(SVG, 'foreignObject', [el(HTML_ELEMENT, 'table')])])])]),
      STYLE])])]),
    el(MATHML, 'math', [el(MATHML, 'math', [el(MATHML, 'mtext', [
      el(HTML_ELEMENT, 'table', [el(MATHML, 'math', [el(MATHML, 'mtext', [
        el(HTML_ELEMENT, 'table')])])]), STYLE])])]),
    el(MATHML, 'math', [el(MATHML, 'math', [
      el(MATHML, 'annotation-xml', [el(HTML_ELEMENT, 'table', [
        el(MATHML, 'math', [el(MATHML, 'annotation-xml', [
          el(HTML_ELEMENT, 'table')], { encoding: 'text/html' })])]), STYLE],
      { encoding: 'text/html' })])]),
    // In a cell, <tr> and <table> pop the integration point and the <svg> in
    // it up to the outer table, and the stray </foreignObject></svg> then
    // close the outer ones.
    el(SVG, 'svg', [el(SVG, 'svg', [el(SVG, 'foreignObject', [
      el(HTML_ELEMENT, 'table', [el(HTML_ELEMENT, 'tr', [el(HTML_ELEMENT, 'td', [
        el(SVG, 'svg', [el(SVG, 'foreignObject', [el(HTML_ELEMENT, 'tr'),
          el(HTML_ELEMENT, 'table')])])])])]), STYLE])])]),
  ];
  for (const tree of trees) {
    const { html, style } = serializeStyleTree(tree);
    html.should.containEql(serialized);
    style.outerHTML.should.equal(serialized);
    (await alertFired(html)).should.be.false('alert fired for: ' + html);
  }

  // A nested <textarea> no longer ends the outer one: its closing tag is
  // escaped in the serialized children of the outer element, so a parser
  // reads all of it as raw text instead of breaking out of the element.
  {
    const { html } = serializeStyleTree(el(MATHML, 'math', [el(MATHML, 'mtext',
      [el(HTML_ELEMENT, 'textarea', [el(HTML_ELEMENT, 'textarea'),
        el(MATHML, 'mglyph', [STYLE])])])]));
    html.should.containEql('<textarea>&lt;textarea>&lt;/textarea>');
    (await alertFired(html)).should.be.false('alert fired for: ' + html);
  }

  // The same for a nested HTML <title> in an SVG one.
  {
    const { html } = serializeStyleTree(el(SVG, 'svg', [el(SVG, 'title', [
      el(HTML_ELEMENT, 'title', [el(HTML_ELEMENT, 'title')]), STYLE])]));
    html.should.containEql('&lt;title>&lt;title>&lt;/title>&lt;/title>');
    (await alertFired(html)).should.be.false('alert fired for: ' + html);
  }

  // And for a nested <noembed>, asserted in the context of its escaped
  // serialized children.
  {
    const { html } = serializeStyleTree(el(SVG, 'svg', [el(SVG, 'svg', [
      el(SVG, 'foreignObject', [
        el(HTML_ELEMENT, 'noembed', [el(SVG, 'svg', [
          el(HTML_ELEMENT, 'noembed')]), STYLE])])])]));
    html.should.containEql(
      '<noembed>&lt;svg>&lt;noembed>&lt;/noembed>&lt;/svg>&lt;style>');
    (await alertFired(html)).should.be.false('alert fired for: ' + html);
  }

  // <hr> pops the parser out of the <math>, so the <script> is raw text again,
  // and the text in it still must not end it.
  const document = domino.createDocument('');
  const math = document.createElementNS(MATHML, 'math');
  const script = document.createElement('script');
  const italic = document.createElement('i');
  const style = document.createElement('style');
  style.textContent = '</script><img src=x onerror=alert(1)>';
  italic.appendChild(style);
  script.appendChild(italic);
  math.appendChild(document.createElement('hr'));
  math.appendChild(script);
  document.body.appendChild(math);
  const html = document.serialize();
  html.should.containEql(
    '<script><i><style>&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;');
  (await alertFired(html)).should.be.false('alert fired for: ' + html);

  // Once the outermost <svg> is closed a parser follows the tree again.
  serializeStyleTree(el(HTML_ELEMENT, 'div', [trees[0], STYLE])).html
    .should.containEql('</svg></svg><style>' + styleCss + '</style>');
};

exports.rawTextReadAsForeignContentKeepsTheEndTagsInIt = async function () {
  // A parser reads this <style> as SVG, so the end tag of the HTML <style> in
  // its <desc> is real. Escaped as raw text, it would make the parser read
  // the </desc></svg> after it as text, stay in the inner <svg> and read the
  // next <style> as SVG.
  const style = el(SVG, 'style', [el(SVG, 'svg', [el(SVG, 'desc', [
    el(HTML_ELEMENT, 'style')])])]);
  const { html } = serializeStyleTree(el(HTML_ELEMENT, 'div', [
    el(SVG, 'svg', [style]), STYLE]));
  html.should.containEql('<svg><style>&lt;svg>&lt;desc>&lt;style>' +
    '&lt;/style>&lt;/desc>&lt;/svg></style></svg><style>' + styleCss +
    '</style>');
  (await alertFired(html)).should.be.false('alert fired for: ' + html);

  const document = domino.createDocument('');
  const svg = document.createElementNS(SVG, 'svg');
  const svgStyle = document.createElementNS(SVG, 'style');
  const desc = document.createElementNS(SVG, 'desc');
  desc.appendChild(document.createElement('style'));
  svgStyle.appendChild(document.createElementNS(SVG, 'svg')).appendChild(desc);
  svg.appendChild(svgStyle);
  svgStyle.outerHTML.should.equal('<style>&lt;svg>&lt;desc>&lt;style>' +
    '&lt;/style>&lt;/desc>&lt;/svg></style>');

  // The same for the end tag of an HTML <title> in an SVG <title>.
  serializeStyleTree(el(SVG, 'svg', [el(SVG, 'title', [el(SVG, 'svg', [
    el(SVG, 'style', [el(SVG, 'svg', [el(SVG, 'foreignObject', [
      el(HTML_ELEMENT, 'title')])])])])])])).html.should.containEql(
    '<style>&lt;svg>&lt;foreignObject>&lt;title>&lt;/title>' +
    '&lt;/foreignObject>&lt;/svg></style>');
};

exports.fallbackRawContentIsEscapedInForeignContent = function () {
  // In foreign content a kept comment opener comments out what follows, up to
  // a `-->` that may come from raw text further down.
  const document = domino.createDocument('');
  const svg = document.createElementNS(SVG, 'svg');
  const noembed = document.createElement('noembed');
  const style = document.createElement('style');
  noembed.textContent = '<!--';
  style.textContent = '--><img src=x onerror=alert(1)>';
  svg.appendChild(noembed);
  document.body.appendChild(svg);
  document.body.appendChild(style);

  const html = document.serialize();
  html.should.containEql('<noembed>&lt;!--</noembed>');
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.scriptDoubleEscapedStateIsEscapedInForeignContent = async function () {
  // Read as raw text, `<!--<script>` puts a <script> in a state where its end
  // tag doesn't end it. A <script> that a parser reads at an integration point
  // then swallows the end tags of the foreign elements around it, up to the
  // end tag of a later <script>, and the parser reads the <style> after them
  // as SVG.
  for (const setContent of [
    (script, data) => { script.textContent = data; },
    (script, data) => { script.dangerouslySetInnerHTML = data; },
  ]) {
    const document = domino.createDocument('');
    for (const [depth, data] of [[2, '<!--<script>'], [1, '-->']]) {
      let parent = document.body;
      for (let i = 0; i < depth; i++) {
        parent = parent.appendChild(document.createElementNS(SVG, 'svg'));
      }
      const script = parent
        .appendChild(document.createElementNS(SVG, 'foreignObject'))
        .appendChild(document.createElement('script'));
      setContent(script, data);
    }
    document.body.appendChild(document.createElement('style'))
      .textContent = '<img src=x onerror=alert(1)>';

    const html = document.serialize();
    html.should.containEql('<script>&lt;!--&lt;script');
    (await alertFired(html)).should.be.false('alert fired for: ' + html);
  }
};

exports.foreignRawContentIsEscapedByEverySerializer = async function () {
  const document = domino.createDocument('');
  const svg = document.createElementNS(SVG, 'svg');
  const style = svg.appendChild(document.createElement('style'));
  style.textContent = styleCss;
  const serialized = '<style>' + serializedStyleCss + '</style>';

  style.innerHTML.should.equal(serializedStyleCss);
  style.outerHTML.should.equal(serialized);
  svg.outerHTML.should.equal('<svg>' + serialized + '</svg>');
  const fragment = document.createDocumentFragment();
  fragment.appendChild(svg);
  fragment.innerHTML.should.equal('<svg>' + serialized + '</svg>');
  document.body.appendChild(fragment);
  document.serialize().should.containEql('<svg>' + serialized + '</svg>');

  // Content set with dangerouslySetInnerHTML is escaped as a whole when the
  // end tag in it would be.
  const raw = svg.appendChild(document.createElement('style'));
  raw.dangerouslySetInnerHTML = '</style><img src=x onerror=alert(1)>';
  const html = document.serialize();
  html.should.containEql(
    '<style>&lt;/style>&lt;img src=x onerror=alert(1)></style></svg>');
  (await alertFired(html)).should.be.false('alert fired for: ' + html);
};

exports.serializerLookupTablesIgnoreInheritedProperties = function () {
  const document = domino.createDocument('');
  for (const element of [
    document.createElement('constructor'),
    document.createElement('__proto__'),
    document.createElementNS('http://www.w3.org/1999/xhtml', 'toString'),
  ]) {
    element.textContent = 'kept';
    document.body.appendChild(element);
  }
  document.body.innerHTML.should.equal(
    '<constructor>kept</constructor><__proto__>kept</__proto__>' +
    '<toString>kept</toString>');
};

exports.detachedRawContentUsesSerializedRootContext = function () {
  for (const [namespace, name] of [
    [SVG, 'g'],
    [MATHML, 'mi'],
    [HTML_ELEMENT, 'svg'],
    ['http://www.w3.org/1999/xhtml', 'SvG'],
  ]) {
    const document = domino.createDocument('');
    const root = namespace ?
      document.createElementNS(namespace, name) : document.createElement(name);
    const style = document.createElement('style');
    style.textContent = styleCss;
    root.appendChild(style);
    root.outerHTML
      .should.containEql('<style>' + serializedStyleCss + '</style>');
  }
};

exports.serializedForeignStylePreservesCssSemantics = async function () {
  const html = createStyleDocument([[SVG, 'svg'], [SVG, 'g']]).document
    .serialize();
  const page = await browser.newPage();
  page.on('dialog', (dialog) => dialog.dismiss());
  await page.setContent(html);
  (await page.$eval('svg style', (element) => element.textContent))
    .should.equal(styleCss);
  await page.close();
};

exports.escapeAngleBracketsInDivAttr = function () {
  var document = domino.createDocument(
    `<div>You don't have JS! Click<a href="#" title="Search for </div><script>alert(1)</script> without JS">here</a> to go to the no-js website.</div>`,
  );
  document.body.innerHTML.should.equal(
    `<div>You don't have JS! Click<a href="#" title="Search for &lt;/div&gt;&lt;script&gt;alert(1)&lt;/script&gt; without JS">here</a> to go to the no-js website.</div>`,
  );
};

exports.escapeAngleBracketsInNoScriptAttr = function () {
  var document = domino.createDocument(
    `<div><noscript>You don't have JS! Click<a href="#" title="Search for </noscript><script>alert(1)</script> without JS">here</a> to go to the no-js website.</noscript></div>`,
  );
  document.body.innerHTML.should.equal(
    `<div><noscript>You don't have JS! Click<a href="#" title="Search for &lt;/noscript&gt;&lt;script&gt;alert(1)&lt;/script&gt; without JS">here</a> to go to the no-js website.</noscript></div>`,
  );
};

exports.styleMatchingClosingTagInRawText = function () {
  const document = domino.createDocument('');
  const style = document.createElement('style');
  style.textContent = 'abc</style><script>alert(1)</script>';
  document.body.appendChild(style);

  // Ensure that HTML entities are properly encoded inside <style>
  document.body.serialize().should.equal('<style>abc&lt;/style><script>alert(1)</script></style>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.styleMatchingClosingTagSkipsInsideCommentedContent = function () {
  const document = domino.createDocument('');
  const style = document.createElement('style');
  style.textContent = 'abc<!--</style>--><script>alert(1)</script>';
  document.body.appendChild(style);

  document.body
    .serialize()
    .should.equal('<style>abc<!--&lt;/style>--><script>alert(1)</script></style>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.styleMatchingClosingTagAfterClosingComment = function () {
  const document = domino.createDocument('');
  const style = document.createElement('style');
  style.textContent = 'abc--></style><script>alert(1)</script>';
  document.body.appendChild(style);

  // Ensure that HTML entities are properly encoded inside <style>
  document.body
    .serialize()
    .should.equal('<style>abc-->&lt;/style><script>alert(1)</script></style>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.styleMatchingClosingTagSkipsUnclosedCommentedContent = function () {
  const document = domino.createDocument('');
  const style = document.createElement('style');
  style.textContent = 'abc<!--</style><script>alert(1)</script>';
  document.body.appendChild(style);

  document.body
    .serialize()
    .should.equal('<style>abc<!--&lt;/style><script>alert(1)</script></style>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.noscriptMatchingClosingTagInRawText = function () {
  // <noscript> is a raw-text element on serialization and its text data
  // must have any `</noscript` closing-tag prefix escaped, otherwise an
  // attacker-controlled text payload can break out and inject a live
  // <script> sibling in the receiving browser.
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  noscript.textContent = 'abc</noscript><script>alert(1)</script>';
  document.body.appendChild(noscript);

  document.body
    .serialize()
    .should.equal('<noscript>abc&lt;/noscript&gt;&lt;script&gt;alert(1)&lt;/script&gt;</noscript>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.iframeMatchingClosingTagWithAstralPrefix = function () {
  // Astral characters (e.g. emoji) before a `</iframe>` inside iframe text
  // content must still trigger the closing-tag escape, otherwise the
  // payload breaks out and a sibling <script> executes in the browser.
  const document = domino.createDocument('<!doctype html><html><body><iframe></iframe></body></html>');
  const iframe = document.getElementsByTagName('iframe')[0];
  iframe.textContent =
    '\uD83D\uDE00'.repeat(20) +
    "</iframe><script>/*AAAAAAAAAAAAAAAAAAAAAAAAAAAA*/alert(1)</script>";

  const html = document.serialize();
  html.should.not.match(/<\/iframe><script>/);
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.iframeAncestorClosingTagEscaped = function () {
  const document = domino.createDocument('');
  const section = document.createElement('section');
  const iframe = document.createElement('iframe');
  iframe.textContent = '</section><script>alert("iframe_ancestor_close")//</script><section>';
  section.appendChild(iframe);
  document.body.appendChild(section);

  document.body
    .serialize()
    .should.equal(
      '<section><iframe>&lt;/section&gt;&lt;script&gt;alert("iframe_ancestor_close")//&lt;/script&gt;&lt;section&gt;</iframe></section>',
    );

  const reparsed = domino.createDocument('<body>' + iframe.serialize() + '</body>').body.innerHTML;
  reparsed.should.not.containEql('<script>');
  return alertFired(reparsed).should.eventually.be.false('alert fired after normal HTML reparse for: ' + reparsed);
};

exports.noscriptAncestorClosingTagEscaped = function () {
  const document = domino.createDocument('');
  const div = document.createElement('div');
  const noscript = document.createElement('noscript');
  noscript.textContent = '</div><script>alert("noscript_ancestor_close")//</script><div>';
  div.appendChild(noscript);
  document.body.appendChild(div);

  document.body
    .serialize()
    .should.equal(
      '<div><noscript>&lt;/div&gt;&lt;script&gt;alert("noscript_ancestor_close")//&lt;/script&gt;&lt;div&gt;</noscript></div>',
    );

  const reparsed = domino.createDocument('<body>' + noscript.serialize() + '</body>').body.innerHTML;
  reparsed.should.not.containEql('<script>');
  return alertFired(reparsed).should.eventually.be.false('alert fired after normal HTML reparse for: ' + reparsed);
};

exports.fallbackRawTextPreservesCommentSyntax = function () {
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  const iframe = document.createElement('iframe');
  const uppercaseNoscript = document.createElementNS('http://www.w3.org/1999/xhtml', 'NOSCRIPT');

  noscript.textContent = '<!-- fallback comment -->';
  iframe.textContent = '<!-- fallback comment -->';
  uppercaseNoscript.textContent = '<!-- fallback comment -->';
  document.body.appendChild(noscript);
  document.body.appendChild(iframe);
  document.body.appendChild(uppercaseNoscript);

  document.body
    .serialize()
    .should.equal(
      '<noscript><!-- fallback comment --></noscript><iframe><!-- fallback comment --></iframe><NOSCRIPT><!-- fallback comment --></NOSCRIPT>',
    );
};

exports.fallbackRawTextPreservesCommentNodes = function () {
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  noscript.appendChild(document.createComment('<noscript></noscript>'));
  document.body.appendChild(noscript);

  document.body
    .serialize()
    .should.equal('<noscript><!--<noscript>&lt;/noscript>--></noscript>');
};

exports.fallbackRawTextEscapesMarkupAfterComment = function () {
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  noscript.textContent = '<!-- fallback comment --><script>alert("comment_suffix")//</script>';
  document.body.appendChild(noscript);

  document.body
    .serialize()
    .should.equal(
      '<noscript><!-- fallback comment -->&lt;script&gt;alert("comment_suffix")//&lt;/script&gt;</noscript>',
    );

  const reparsedDocument = domino.createDocument('<body>' + noscript.serialize() + '</body>');
  reparsedDocument.getElementsByTagName('script').length.should.equal(0);

  const html = reparsedDocument.serialize();
  return alertFired(html).should.eventually.be.false('alert fired after normal HTML reparse for: ' + html);
};

exports.fallbackRawTextEscapesMarkupAfterAbruptCommentClose = async function () {
  const cases = [
    {
      tagName: 'iframe',
      payload: '<!--><script>alert("iframe_abrupt_comment")//</script>',
      expected:
        '<iframe><!-->&lt;script&gt;alert("iframe_abrupt_comment")//&lt;/script&gt;</iframe>',
    },
    {
      tagName: 'noscript',
      payload: '<!---><script>alert("noscript_abrupt_comment")//</script>',
      expected:
        '<noscript><!--->&lt;script&gt;alert("noscript_abrupt_comment")//&lt;/script&gt;</noscript>',
    },
    {
      tagName: 'iframe',
      payload: '<!--></section><script>alert("iframe_abrupt_ancestor")//</script><section>',
      expected:
        '<iframe><!-->&lt;/section&gt;&lt;script&gt;alert("iframe_abrupt_ancestor")//&lt;/script&gt;&lt;section&gt;</iframe>',
    },
    {
      tagName: 'noscript',
      payload: '<!---></div><script>alert("noscript_abrupt_ancestor")//</script><div>',
      expected:
        '<noscript><!--->&lt;/div&gt;&lt;script&gt;alert("noscript_abrupt_ancestor")//&lt;/script&gt;&lt;div&gt;</noscript>',
    },
  ];

  for (const testCase of cases) {
    const document = domino.createDocument('');
    const element = document.createElement(testCase.tagName);
    element.textContent = testCase.payload;
    document.body.appendChild(element);

    const html = document.body.serialize();
    html.should.equal(testCase.expected);
    html.should.not.containEql('<script>');

    const reparsed = domino.createDocument('<body>' + html + '</body>').body.innerHTML;
    reparsed.should.not.containEql('<script>');
    const alerted = await alertFired(reparsed);
    alerted.should.equal(false, 'alert fired after normal HTML reparse for: ' + reparsed);
  }
};

exports.fallbackRawTextEscapesDangerousCurrentCloseInsideComment = function () {
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  noscript.textContent = '<!--</noscript><script>alert("comment_breakout")//</script>-->';
  document.body.appendChild(noscript);

  const html = document.body.serialize();
  html.should.equal(
    '<noscript><!--&lt;/noscript><script>alert("comment_breakout")//</script>--></noscript>',
  );

  return alertFired(document.serialize()).should.eventually.be.false('alert fired for: ' + html);
};

exports.fallbackRawTextEscapesUppercaseCurrentCloseInsideComment = function () {
  const document = domino.createDocument('');
  const noscript = document.createElementNS('http://www.w3.org/1999/xhtml', 'NOSCRIPT');
  noscript.textContent = '<!--</NOSCRIPT><script>alert("uppercase_comment_breakout")//</script>-->';
  document.body.appendChild(noscript);

  const html = document.body.serialize();
  html.should.equal(
    '<NOSCRIPT><!--&lt;/NOSCRIPT><script>alert("uppercase_comment_breakout")//</script>--></NOSCRIPT>',
  );

  return alertFired(document.serialize()).should.eventually.be.false('alert fired for: ' + html);
};

exports.fallbackRawTextEscapesNonAncestorClosingTag = function () {
  const document = domino.createDocument('');
  const main = document.createElement('main');
  const noscript = document.createElement('noscript');
  const iframe = document.createElement('iframe');
  const payload = '</noscript><script>alert("noscript_iframe")//</script><noscript>';

  noscript.textContent = payload;
  iframe.textContent = payload;
  main.appendChild(noscript);
  main.appendChild(iframe);
  document.body.appendChild(main);

  const html = document.body.serialize();
  html.should.not.containEql('</noscript><script>');
  html.should.not.containEql('</script><noscript>');
  html.should.not.containEql('<script>');
  html.should.containEql(
    '<iframe>&lt;/noscript&gt;&lt;script&gt;alert("noscript_iframe")//&lt;/script&gt;&lt;noscript&gt;</iframe>',
  );

  const reparsed = domino.createDocument('<body>' + iframe.serialize() + '</body>').body.innerHTML;
  reparsed.should.not.containEql('<script>');
  return alertFired(reparsed).should.eventually.be.false('alert fired after normal HTML reparse for: ' + reparsed);
};

exports.scriptMatchingClosingTagInRawText = function () {
  const document = domino.createDocument('');
  const script = document.createElement('script');
  script.textContent = 'abc</script><script>alert(1)</script>';
  document.body.appendChild(script);

  // Ensure that HTML entities are properly encoded inside <script>
  // Note: the `</script>` is encoded in both places.
  document.body
    .serialize()
    .should.equal('<script>abc&lt;/script><script>alert(1)&lt;/script></script>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.oneRawTextTagInsideAnotherOne = function () {
  const document = domino.createDocument('');
  const xmp = document.createElement('xmp');
  const style = document.createElement('style');
  xmp.textContent = '</style><script>alert(1)</script>';
  style.appendChild(xmp);
  document.body.appendChild(style);

  document.body
    .serialize()
    .should.equal('<style><xmp>&lt;/style><script>alert(1)</script></xmp></style>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.xssInAttributeInsideRawTextTag = function () {
  const document = domino.createDocument('');
  const xmp = document.createElement('xmp');
  const div = document.createElement('div');
  div.title = '</xmp><script>alert(1)</script>';
  xmp.appendChild(div);
  document.body.appendChild(xmp);

  document.body
    .serialize()
    .should.equal(
      '<xmp><div title="&lt;/xmp&gt;&lt;script&gt;alert(1)&lt;/script&gt;"></div></xmp>',
    );

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.commentNodeInsideRawTextTag = function () {
  const document = domino.createDocument('');
  const xmp = document.createElement('xmp');
  const comment = document.createComment('</xmp><script>alert(1)</script>');
  xmp.appendChild(comment);
  document.body.appendChild(xmp);

  document.body.serialize().should.equal('<xmp><!--&lt;/xmp><script>alert(1)</script>--></xmp>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.alternativeEndTagForRawTextTag = function () {
  const document = domino.createDocument('');
  const style = document.createElement('style');
  style.textContent = '</style  /foobar><script>alert(1)</script>';
  document.body.appendChild(style);

  document.body
    .serialize()
    .should.equal('<style>&lt;/style  /foobar><script>alert(1)</script></style>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.badCommentNode = function () {
  const document = domino.createDocument('');
  const comment = document.createComment('--><script>alert(1)</script>');
  document.body.appendChild(comment);

  document.body.serialize().should.equal('<!----&gt;<script>alert(1)</script>-->');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.anotherBadCommentNode = function () {
  const document = domino.createDocument('');
  const comment = document.createComment('--!><script>alert(1)</script>');
  document.body.appendChild(comment);

  document.body.serialize().should.equal('<!----!&gt;<script>alert(1)</script>-->');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.badProcessingInstruction = function () {
  const document = domino.createDocument('');
  const pi = document.createProcessingInstruction('bad', '><script>alert(1)</script>');
  document.body.appendChild(pi);

  document.body.serialize().should.equal('<?bad &gt;<script&gt;alert(1)</script&gt;?>');

  const html = document.serialize();
  return alertFired(html).should.eventually.be.false('alert fired for: ' + html);
};

exports.verifyEscapeMatchingClosingTag = function () {
  const cases = [
    ['', 'style', ''], // no artifacts while processing an empty string
    ['abc', 'script', 'abc'], // no artifacts while processing a string without closing tags
    ['</style  /foobar>abc', 'style', '&lt;/style  /foobar>abc'],
    ['</xmp><script>alert(1)</script>', 'xmp', '&lt;/xmp><script>alert(1)</script>'],
    ['"</xmp>"', 'xmp', '"&lt;/xmp>"'],

    // Raw content element inside another raw content element.
    [
      '<xmp></style><script>alert(1)</script></xmp>',
      'style',
      '<xmp>&lt;/style><script>alert(1)</script></xmp>',
    ],

    [
      'abc</script><script>alert(1)&lt;/script>',
      'script',
      'abc&lt;/script><script>alert(1)&lt;/script>',
    ],

    // No changes to the content in case there are no matching closing tags.
    [
      '<xmp></style><script>alert(1)</script></xmp>',
      'iframe',
      '<xmp></style><script>alert(1)</script></xmp>',
    ],

    // Astral (non-BMP) characters before the closing tag must not shift
    // the position of the escape: regex `match.index` is a UTF-16 code-unit
    // offset while a code-point array would be off by one per astral char.
    [
      '\uD83D\uDE00'.repeat(20) + '</iframe><script>alert(1)</script>',
      'iframe',
      '\uD83D\uDE00'.repeat(20) + '&lt;/iframe><script>alert(1)</script>',
    ],
    [
      '\uD83D\uDE00</style><script>alert(1)</script>',
      'style',
      '\uD83D\uDE00&lt;/style><script>alert(1)</script>',
    ],
    [
      '</NOSCRIPT><script>alert(1)</script>',
      'NOSCRIPT',
      '&lt;/NOSCRIPT><script>alert(1)</script>',
    ],
  ];
  for (const [rawContent, parentTag, expected] of cases) {
    NodeUtils.ɵescapeMatchingClosingTag(rawContent, parentTag).should.equal(expected);
  }
};

exports.verifyEscapeClosingCommentTag = function () {
  const cases = [
    ['', ''], // no artifacts while processing an empty string
    ['abc', 'abc'], // no artifacts while processing a string without closing tags
    ['a-->bc-->', 'a--&gt;bc--&gt;'],
    ['a--!>bc--!>', 'a--!&gt;bc--!&gt;'],
    ['a- -> b c - ->', 'a- -> b c - ->'],
    ['a- -!> b c - -!>', 'a- -!> b c - -!>'],
    ['<!--a--!> <!--b--!>', '<!--a--!&gt; <!--b--!&gt;'],
    ['<!--a--> <!--b-->', '<!--a--&gt; <!--b--&gt;'],
    ['<!--a--&lt; <!--b--&lt;', '<!--a--&lt; <!--b--&lt;'],

    // A leading `>` or `->` abruptly closes an empty comment.
    ['>', '&gt;'],
    ['->', '-&gt;'],
    ['><script>alert(1)</script>', '&gt;<script>alert(1)</script>'],
    ['-><script>alert(1)</script>', '-&gt;<script>alert(1)</script>'],
    ['->a-->b', '-&gt;a--&gt;b'],
    ['--->', '---&gt;'],

    // A `>` that does not start the content does not close the comment.
    ['a>', 'a>'],
    ['-a>', '-a>'],
    [' >', ' >'],
    ['a->b', 'a->b'],
  ];
  for (const [rawContent, expected] of cases) {
    NodeUtils.ɵescapeClosingCommentTag(rawContent).should.equal(expected);
  }
};

exports.verifyEscapeProcessingInstructionContent = function () {
  const cases = [
    ['', ''], // no artifacts while processing an empty string
    ['abc', 'abc'], // no artifacts while processing a string without `>` chars
    ['>>>', '&gt;&gt;&gt;'],
    ['<<<', '<<<'],
    ['><script>alert(1)</script>', '&gt;<script&gt;alert(1)</script&gt;'],
    ['<!--a-->', '<!--a--&gt;'],
    ['">"', '"&gt;"'],
  ];
  for (const [rawContent, expected] of cases) {
    NodeUtils.ɵescapeProcessingInstructionContent(rawContent).should.equal(expected);
  }
};

exports.fallbackRawTextCommentNodeEscapesAncestorClosingTag = async function () {
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];

  for (const tag of fallbackTags) {
    // Comment node directly inside fallback raw-content element
    {
      const document = domino.createDocument('');
      const el = document.createElement(tag);
      const comment = document.createComment(`</${tag}><img src=x onerror=alert(1)>`);
      el.appendChild(comment);
      document.body.appendChild(el);

      const serialized = document.body.serialize();
      serialized.should.equal(`<${tag}><!--&lt;/${tag}><img src=x onerror=alert(1)>--></${tag}>`);

      const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
      const alerted = await alertFired(reparsed);
      alerted.should.equal(false, `alert fired after normal HTML reparse for comment in <${tag}>: ` + reparsed);
    }

    // Comment node inside a child element (descendant) of fallback raw-content element
    {
      const document = domino.createDocument('');
      const el = document.createElement(tag);
      const div = document.createElement('div');
      const comment = document.createComment(`</${tag}><img src=x onerror=alert(1)>`);
      div.appendChild(comment);
      el.appendChild(div);
      document.body.appendChild(el);

      const serialized = document.body.serialize();
      serialized.should.equal(`<${tag}><div><!--&lt;/${tag}><img src=x onerror=alert(1)>--></div></${tag}>`);

      const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for descendant comment in <${tag}>: ` + reparsed,
      );
    }

    // Regular comments without closing tags are unchanged
    {
      const document = domino.createDocument('');
      const el = document.createElement(tag);
      const comment = document.createComment(' normal comment ');
      el.appendChild(comment);
      document.body.appendChild(el);

      const serialized = document.body.serialize();
      serialized.should.equal(`<${tag}><!-- normal comment --></${tag}>`);
    }
  }
};

exports.fallbackRawTextNestedRawTextElementsEscapeAncestorClosingTag = async function () {
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];
  const rawTextTags = ['xmp', 'style', 'script', 'plaintext'];

  for (const fallbackTag of fallbackTags) {
    for (const rawTextTag of rawTextTags) {
      // Direct child non-fallback raw-text element inside fallback raw-content element
      {
        const document = domino.createDocument('');
        const fallbackEl = document.createElement(fallbackTag);
        const rawEl = document.createElement(rawTextTag);
        rawEl.textContent = `</${fallbackTag}><img src=x onerror=alert(1)>`;
        fallbackEl.appendChild(rawEl);
        document.body.appendChild(fallbackEl);

        const serialized = document.body.serialize();
        serialized.should.equal(
          `<${fallbackTag}><${rawTextTag}>&lt;/${fallbackTag}><img src=x onerror=alert(1)></${rawTextTag}></${fallbackTag}>`,
        );

        const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
        const alerted = await alertFired(reparsed);
        alerted.should.equal(
          false,
          `alert fired after normal HTML reparse for <${rawTextTag}> inside <${fallbackTag}>: ` + reparsed,
        );
      }

      // Descendant non-fallback raw-text element inside a child element of fallback raw-content element
      {
        const document = domino.createDocument('');
        const fallbackEl = document.createElement(fallbackTag);
        const div = document.createElement('div');
        const rawEl = document.createElement(rawTextTag);
        rawEl.textContent = `</${fallbackTag}><img src=x onerror=alert(1)>`;
        div.appendChild(rawEl);
        fallbackEl.appendChild(div);
        document.body.appendChild(fallbackEl);

        const serialized = document.body.serialize();
        serialized.should.equal(
          `<${fallbackTag}><div><${rawTextTag}>&lt;/${fallbackTag}><img src=x onerror=alert(1)></${rawTextTag}></div></${fallbackTag}>`,
        );

        const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
        const alerted = await alertFired(reparsed);
        alerted.should.equal(
          false,
          `alert fired after normal HTML reparse for <${rawTextTag}> inside div in <${fallbackTag}>: ` + reparsed,
        );
      }
    }
  }
};

exports.fallbackRawTextTextNodeEscapesAncestorClosingTag = async function () {
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];

  for (const tag of fallbackTags) {
    // Text node directly inside fallback raw-content element
    {
      const document = domino.createDocument('');
      const el = document.createElement(tag);
      el.textContent = `</${tag}><img src=x onerror=alert(1)>`;
      document.body.appendChild(el);

      const serialized = document.body.serialize();
      serialized.should.equal(`<${tag}>&lt;/${tag}&gt;&lt;img src=x onerror=alert(1)&gt;</${tag}>`);

      const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
      reparsed.should.not.containEql('<img');
      const alerted = await alertFired(reparsed);
      alerted.should.equal(false, `alert fired after normal HTML reparse for text in <${tag}>: ` + reparsed);
    }

    // Text node inside a child element (descendant) of fallback raw-content element
    {
      const document = domino.createDocument('');
      const el = document.createElement(tag);
      const div = document.createElement('div');
      div.textContent = `</${tag}><img src=x onerror=alert(1)>`;
      el.appendChild(div);
      document.body.appendChild(el);

      const serialized = document.body.serialize();
      serialized.should.equal(`<${tag}><div>&lt;/${tag}&gt;&lt;img src=x onerror=alert(1)&gt;</div></${tag}>`);

      const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
      reparsed.should.not.containEql('<img');
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for descendant text in <${tag}>: ` + reparsed,
      );
    }
  }
};

exports.fallbackRawTextForeignContentEscapesAncestorClosingTag = async function () {
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];

  for (const tag of fallbackTags) {
    // noscript/iframe/noembed/noframes > svg > foreignObject > xmp
    {
      const document = domino.createDocument('');
      const fallbackEl = document.createElement(tag);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const foreignObject = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
      const xmp = document.createElement('xmp');
      xmp.textContent = `</${tag}><img src=x onerror=alert(1)>`;
      foreignObject.appendChild(xmp);
      svg.appendChild(foreignObject);
      fallbackEl.appendChild(svg);
      document.body.appendChild(fallbackEl);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><svg><foreignObject><xmp>&lt;/${tag}&gt;&lt;img src=x onerror=alert(1)&gt;</xmp></foreignObject></svg></${tag}>`,
      );

      const reparsedDoc = domino.createDocument('<body>' + serialized + '</body>');
      reparsedDoc.getElementsByTagName('img').length.should.equal(0);

      const reparsed = reparsedDoc.body.innerHTML;
      reparsed.should.not.containEql(`</${tag}><img`);
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for SVG foreignObject xmp in <${tag}>: ` + reparsed,
      );
    }

    // noscript/iframe/noembed/noframes > svg > foreignObject > #comment
    {
      const document = domino.createDocument('');
      const fallbackEl = document.createElement(tag);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const foreignObject = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
      const comment = document.createComment(`</${tag}><img src=x onerror=alert(1)>`);
      foreignObject.appendChild(comment);
      svg.appendChild(foreignObject);
      fallbackEl.appendChild(svg);
      document.body.appendChild(fallbackEl);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><svg><foreignObject><!--&lt;/${tag}><img src=x onerror=alert(1)>--></foreignObject></svg></${tag}>`,
      );

      const reparsedDoc = domino.createDocument('<body>' + serialized + '</body>');
      reparsedDoc.getElementsByTagName('img').length.should.equal(0);

      const reparsed = reparsedDoc.body.innerHTML;
      reparsed.should.not.containEql(`</${tag}><img`);
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for SVG foreignObject comment in <${tag}>: ` + reparsed,
      );
    }

    // noscript/iframe/noembed/noframes > math > mtext > xmp
    {
      const document = domino.createDocument('');
      const fallbackEl = document.createElement(tag);
      const math = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math');
      const mtext = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'mtext');
      const xmp = document.createElement('xmp');
      xmp.textContent = `</${tag}><img src=x onerror=alert(1)>`;
      mtext.appendChild(xmp);
      math.appendChild(mtext);
      fallbackEl.appendChild(math);
      document.body.appendChild(fallbackEl);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><math><mtext><xmp>&lt;/${tag}&gt;&lt;img src=x onerror=alert(1)&gt;</xmp></mtext></math></${tag}>`,
      );

      const reparsedDoc = domino.createDocument('<body>' + serialized + '</body>');
      reparsedDoc.getElementsByTagName('img').length.should.equal(0);

      const reparsed = reparsedDoc.body.innerHTML;
      reparsed.should.not.containEql(`</${tag}><img`);
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for MathML mtext xmp in <${tag}>: ` + reparsed,
      );
    }

    // noscript/iframe/noembed/noframes > math > mtext > #comment
    {
      const document = domino.createDocument('');
      const fallbackEl = document.createElement(tag);
      const math = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math');
      const mtext = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'mtext');
      const comment = document.createComment(`</${tag}><img src=x onerror=alert(1)>`);
      mtext.appendChild(comment);
      math.appendChild(mtext);
      fallbackEl.appendChild(math);
      document.body.appendChild(fallbackEl);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><math><mtext><!--&lt;/${tag}><img src=x onerror=alert(1)>--></mtext></math></${tag}>`,
      );

      const reparsedDoc = domino.createDocument('<body>' + serialized + '</body>');
      reparsedDoc.getElementsByTagName('img').length.should.equal(0);

      const reparsed = reparsedDoc.body.innerHTML;
      reparsed.should.not.containEql(`</${tag}><img`);
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for MathML mtext comment in <${tag}>: ` + reparsed,
      );
    }
  }
};

exports.fallbackRawTextTemplateContentEscapesAncestorClosingTag = async function () {
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];

  for (const tag of fallbackTags) {
    // noscript/iframe/noembed/noframes > template > xmp
    {
      const document = domino.createDocument('');
      const fallbackEl = document.createElement(tag);
      const template = document.createElement('template');
      const xmp = document.createElement('xmp');
      xmp.textContent = `</${tag}><img src=x onerror=alert(1)>`;
      template.content.appendChild(xmp);
      fallbackEl.appendChild(template);
      document.body.appendChild(fallbackEl);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><template><xmp>&lt;/${tag}><img src=x onerror=alert(1)></xmp></template></${tag}>`,
      );

      const reparsedDoc = domino.createDocument('<body>' + serialized + '</body>');
      reparsedDoc.getElementsByTagName('img').length.should.equal(0);

      const reparsed = reparsedDoc.body.innerHTML;
      reparsed.should.not.containEql(`</${tag}><img`);
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for template xmp in <${tag}>: ` + reparsed,
      );
    }

    // noscript/iframe/noembed/noframes > template > #comment
    {
      const document = domino.createDocument('');
      const fallbackEl = document.createElement(tag);
      const template = document.createElement('template');
      const comment = document.createComment(`</${tag}><img src=x onerror=alert(1)>`);
      template.content.appendChild(comment);
      fallbackEl.appendChild(template);
      document.body.appendChild(fallbackEl);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><template><!--&lt;/${tag}><img src=x onerror=alert(1)>--></template></${tag}>`,
      );

      const reparsedDoc = domino.createDocument('<body>' + serialized + '</body>');
      reparsedDoc.getElementsByTagName('img').length.should.equal(0);

      const reparsed = reparsedDoc.body.innerHTML;
      reparsed.should.not.containEql(`</${tag}><img`);
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for template comment in <${tag}>: ` + reparsed,
      );
    }
  }
};

exports.fallbackRawTextProcessingInstructionEscapesAncestorClosingTag = async function () {
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];

  for (const tag of fallbackTags) {
    // noscript/iframe/noembed/noframes > ProcessingInstruction
    {
      const document = domino.createDocument('');
      const fallbackEl = document.createElement(tag);
      fallbackEl.appendChild(document.createProcessingInstruction('x', `</${tag}><img src=x onerror=alert(1)>`));
      document.body.appendChild(fallbackEl);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><?x &lt;/${tag}&gt;<img src=x onerror=alert(1)&gt;?></${tag}>`,
      );

      const reparsedDoc = domino.createDocument('<body>' + serialized + '</body>');
      reparsedDoc.getElementsByTagName('img').length.should.equal(0);

      const reparsed = reparsedDoc.body.innerHTML;
      reparsed.should.not.containEql(`</${tag}><img`);
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for PI in <${tag}>: ` + reparsed,
      );
    }

    // noscript/iframe/noembed/noframes > template > ProcessingInstruction
    {
      const document = domino.createDocument('');
      const fallbackEl = document.createElement(tag);
      const template = document.createElement('template');
      template.content.appendChild(document.createProcessingInstruction('x', `</${tag}><img src=x onerror=alert(1)>`));
      fallbackEl.appendChild(template);
      document.body.appendChild(fallbackEl);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><template><?x &lt;/${tag}&gt;<img src=x onerror=alert(1)&gt;?></template></${tag}>`,
      );

      const reparsedDoc = domino.createDocument('<body>' + serialized + '</body>');
      reparsedDoc.getElementsByTagName('img').length.should.equal(0);

      const reparsed = reparsedDoc.body.innerHTML;
      reparsed.should.not.containEql(`</${tag}><img`);
      const alerted = await alertFired(reparsed);
      alerted.should.equal(
        false,
        `alert fired after normal HTML reparse for template PI in <${tag}>: ` + reparsed,
      );
    }
  }
};

exports.fallbackRawTextProcessingInstructionUsesSerializedAncestorName = async function () {
  const cases = [
    {
      label: 'SVG noembed',
      namespace: 'http://www.w3.org/2000/svg',
      qualifiedName: 'noembed',
      serializedName: 'noembed',
    },
    {
      label: 'MathML noembed',
      namespace: 'http://www.w3.org/1998/Math/MathML',
      qualifiedName: 'noembed',
      serializedName: 'noembed',
    },
    {
      label: 'SVG iframe',
      namespace: 'http://www.w3.org/2000/svg',
      qualifiedName: 'iframe',
      serializedName: 'iframe',
    },
    {
      label: 'qualified HTML iframe',
      namespace: 'http://www.w3.org/1999/xhtml',
      qualifiedName: 'x:iframe',
      serializedName: 'iframe',
    },
  ];

  for (const testCase of cases) {
    const document = domino.createDocument('');
    const fallbackEl = document.createElementNS(
      testCase.namespace,
      testCase.qualifiedName,
    );

    fallbackEl.appendChild(
      document.createProcessingInstruction(
        'x',
        `</${testCase.serializedName} `,
      ),
    );

    const img = document.createElement('img');
    img.setAttribute('src', 'x');
    img.setAttribute('onerror', 'alert(1)');
    fallbackEl.appendChild(img);

    document.body.appendChild(fallbackEl);

    const serialized = document.body.serialize();

    serialized.should.containEql(
      `<?x &lt;/${testCase.serializedName} ?>`,
      `${testCase.label}: matching fallback closing tag was not escaped: ${serialized}`,
    );

    const alerted = await alertFired(serialized);
    alerted.should.equal(
      false,
      `alert fired for PI under ${testCase.label}: ${serialized}`,
    );
  }
};

exports.commentNodeEscapesAbruptClosingComment = async function () {
  // A comment content that starts with `>` or `->` is closed by the parser
  // right away (the "abrupt-closing-of-empty-comment" parse error), so the rest
  // of the content is parsed as live markup. An inert `Comment` node would
  // therefore turn into an XSS vector once an SSR response is parsed by the
  // browser, unless the leading `>` is escaped.
  const cases = [
    {
      data: '><img src=x onerror="alert(\'abrupt_comment\')">',
      expected: '<!--&gt;<img src=x onerror="alert(\'abrupt_comment\')">-->',
    },
    {
      data: '-><img src=x onerror="alert(\'abrupt_comment_dash\')">',
      expected: '<!---&gt;<img src=x onerror="alert(\'abrupt_comment_dash\')">-->',
    },
    {
      data: '></div><script>alert("abrupt_comment_markup")//</script>',
      expected: '<!--&gt;</div><script>alert("abrupt_comment_markup")//</script>-->',
    },
  ];

  for (const testCase of cases) {
    const document = domino.createDocument('');
    document.body.appendChild(document.createComment(testCase.data));

    const serialized = document.body.serialize();
    serialized.should.equal(testCase.expected);

    // The comment stays a single, inert comment node across the round trip.
    const reparsedDocument = domino.createDocument('<body>' + serialized + '</body>');
    reparsedDocument.getElementsByTagName('img').length.should.equal(0);
    reparsedDocument.getElementsByTagName('script').length.should.equal(0);
    reparsedDocument.body.childNodes.length.should.equal(1);
    reparsedDocument.body.childNodes[0].nodeType.should.equal(8 /* COMMENT_NODE */);

    const html = document.serialize();
    const alerted = await alertFired(html);
    alerted.should.equal(false, 'alert fired for: ' + html);
  }
};

exports.commentNodePreservesNonClosingAngleBrackets = function () {
  // Only a `>` that starts the content closes the comment, everything else
  // must be left untouched to keep the serialized comment readable.
  const document = domino.createDocument('');
  document.body.appendChild(document.createComment(' a > b -> c '));

  document.body.serialize().should.equal('<!-- a > b -> c -->');
};

exports.fallbackRawTextCommentNodeEscapesAbruptClosingComment = async function () {
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];

  for (const tag of fallbackTags) {
    // An abrupt comment close combined with an ancestor closing tag has to
    // escape both, otherwise the payload breaks out of the comment and out of
    // the fallback raw-content element.
    const document = domino.createDocument('');
    const el = document.createElement(tag);
    el.appendChild(document.createComment(`></${tag}><img src=x onerror=alert(1)>`));
    document.body.appendChild(el);

    const serialized = document.body.serialize();
    serialized.should.equal(`<${tag}><!--&gt;&lt;/${tag}><img src=x onerror=alert(1)>--></${tag}>`);

    const reparsedDocument = domino.createDocument('<body>' + serialized + '</body>');
    reparsedDocument.getElementsByTagName('img').length.should.equal(0);

    const reparsed = reparsedDocument.body.innerHTML;
    const alerted = await alertFired(reparsed);
    alerted.should.equal(
      false,
      `alert fired after normal HTML reparse for abrupt comment in <${tag}>: ` + reparsed,
    );
  }
};

// HTML's *escapable raw text* elements (RCDATA): <textarea> and <title>. Their
// text content is escaped for character references, but the element is still
// terminated only by its own closing tag -- so anything we emit verbatim
// underneath one of them must have that closing tag escaped, exactly as for the
// fallback raw-content elements above.
exports.escapableRawTextCommentNodeEscapesAncestorClosingTag = async function () {
  const escapableTags = ['textarea', 'title'];

  for (const tag of escapableTags) {
    // Comment node directly inside escapable raw-text element
    {
      const document = domino.createDocument('');
      const el = document.createElement(tag);
      const comment = document.createComment(`</${tag}><img src=x onerror=alert(1)>`);
      el.appendChild(comment);
      document.body.appendChild(el);

      const serialized = document.body.serialize();
      serialized.should.equal(`<${tag}><!--&lt;/${tag}><img src=x onerror=alert(1)>--></${tag}>`);

      const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
      const alerted = await alertFired(reparsed);
      alerted.should.equal(false, `alert fired after normal HTML reparse for comment in <${tag}>: ` + reparsed);
    }

    // Comment node inside a child element (descendant) of escapable raw-text element
    {
      const document = domino.createDocument('');
      const el = document.createElement(tag);
      const div = document.createElement('div');
      const comment = document.createComment(`</${tag}><img src=x onerror=alert(1)>`);
      div.appendChild(comment);
      el.appendChild(div);
      document.body.appendChild(el);

      const serialized = document.body.serialize();
      serialized.should.equal(
        `<${tag}><div><!--&lt;/${tag}><img src=x onerror=alert(1)>--></div></${tag}>`);

      const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
      const alerted = await alertFired(reparsed);
      alerted.should.equal(false, `alert fired after normal HTML reparse for descendant comment in <${tag}>: ` + reparsed);
    }
  }
};

exports.escapableRawTextProcessingInstructionEscapesAncestorClosingTag = async function () {
  const escapableTags = ['textarea', 'title'];

  for (const tag of escapableTags) {
    const document = domino.createDocument('');
    const el = document.createElement(tag);
    const pi = document.createProcessingInstruction('x', `</${tag}><img src=x onerror=alert(1)>`);
    el.appendChild(pi);
    document.body.appendChild(el);

    const serialized = document.body.serialize();
    serialized.should.containEql(`&lt;/${tag}`);
    serialized.should.not.containEql(`</${tag}><img`);

    const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
    const alerted = await alertFired(reparsed);
    alerted.should.equal(false, `alert fired after normal HTML reparse for PI in <${tag}>: ` + reparsed);
  }
};

exports.escapableRawTextNestedRawTextElementsEscapeAncestorClosingTag = async function () {
  const escapableTags = ['textarea', 'title'];

  for (const tag of escapableTags) {
    const document = domino.createDocument('');
    const el = document.createElement(tag);
    const style = document.createElement('style');
    style.appendChild(document.createTextNode(`</${tag}><img src=x onerror=alert(1)>`));
    el.appendChild(style);
    document.body.appendChild(el);

    const serialized = document.body.serialize();
    serialized.should.not.containEql(`</${tag}><img`);

    const reparsed = domino.createDocument('<body>' + serialized + '</body>').body.innerHTML;
    const alerted = await alertFired(reparsed);
    alerted.should.equal(false, `alert fired after normal HTML reparse for nested <style> in <${tag}>: ` + reparsed);
  }
};

// Adjacent Text nodes in fallback raw content, such as the ones an Angular
// `@for` over plain text interpolation creates, are escaped as one run.

/**
 * Creates a `tag` element in the body of a new document with one Text node
 * per piece, and returns it.
 */
function fallbackElementWithTextNodes(tag, pieces) {
  const document = domino.createDocument('');
  const element = document.createElement(tag);
  for (const piece of pieces) {
    element.appendChild(document.createTextNode(piece));
  }
  document.body.appendChild(element);
  return element;
}

exports.fallbackRawTextEscapesClosingTagSplitAcrossTextNodes = async function () {
  // Neither node contains `</noscript`, but their serialized bytes are
  // adjacent and reconstruct it, which would end the <noscript> and turn the
  // rest of the payload into live markup.
  const noscript = fallbackElementWithTextNodes('noscript', [
    '<!--</nosc',
    `ript <!--gate><script>alert('split_text_nodes')</script>`,
  ]);
  const html = noscript.ownerDocument.body.serialize();
  html.should.equal(
    `<noscript>&lt;!--&lt;/noscript &lt;!--gate&gt;&lt;script&gt;alert('split_text_nodes')&lt;/script&gt;</noscript>`,
  );

  const alerted = await alertFired(noscript.ownerDocument.serialize());
  alerted.should.equal(false, 'alert fired for: ' + html);

  // The same shape is reachable with splitText().
  const document = domino.createDocument('');
  const splitNoscript = document.createElement('noscript');
  const text = document.createTextNode(
    `<!--</noscript <!--gate><script>alert('split_text_nodes')</script>`,
  );
  splitNoscript.appendChild(text);
  document.body.appendChild(splitNoscript);
  text.splitText('<!--</nosc'.length);

  splitNoscript.childNodes.length.should.equal(2);
  document.body.serialize().should.equal(html);
};

exports.fallbackRawTextEscapesClosingTagInCommentSplitAcrossTextNodes = function () {
  for (const tag of ['noscript', 'iframe', 'noembed', 'noframes']) {
    // A complete comment keeps its raw bytes, so cut the closing tag in it at
    // every position: no cut may smuggle the closing tag through a node
    // boundary.
    const payload = `<!--</${tag} --><script>alert('${tag}_split')</script>`;
    const content = `<!--&lt;/${tag} -->&lt;script&gt;alert('${tag}_split')&lt;/script&gt;`;
    const expected = `<${tag}>${content}</${tag}>`;

    domino.createDocument('<body>' + expected + '</body>')
      .getElementsByTagName('script').length.should.equal(0);
    domino.createDocument('<body>' + content + '</body>')
      .getElementsByTagName('script').length.should.equal(0);

    const cuts = [payload.length];
    for (let cut = 0; cut <= ('<!--</' + tag).length; cut++) {
      cuts.push(cut);
    }
    for (const cut of cuts) {
      const element = fallbackElementWithTextNodes(tag, [payload.slice(0, cut), payload.slice(cut)]);
      element.ownerDocument.body.serialize().should.equal(expected);
    }

    // Three adjacent text nodes that cut the closing tag twice.
    const element = fallbackElementWithTextNodes(tag, [
      `<!--</${tag.slice(0, 2)}`,
      tag.slice(2),
      ` --><script>alert('${tag}_split')</script>`,
    ]);
    element.ownerDocument.body.serialize().should.equal(expected);
  }
};

exports.fallbackRawTextEscapesAncestorClosingTagSplitAcrossTextNodes = function () {
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];
  // Escapable raw text elements end at their closing tag as well.
  const ancestorTags = [...fallbackTags, 'textarea', 'title'];

  for (const ancestorTag of ancestorTags) {
    for (const tag of fallbackTags) {
      if (tag === ancestorTag) continue;

      // The split closing tag targets the ancestor, so the comment has to
      // escape it too.
      const payload = `<!--</${ancestorTag} --><script>alert('ancestor_split')</script>`;
      const expected =
        `<${ancestorTag}><${tag}><!--&lt;/${ancestorTag} -->` +
        `&lt;script&gt;alert('ancestor_split')&lt;/script&gt;</${tag}></${ancestorTag}>`;
      for (let cut = 0; cut <= ('<!--</' + ancestorTag).length; cut++) {
        const document = domino.createDocument('');
        const ancestor = document.createElement(ancestorTag);
        const element = document.createElement(tag);
        element.appendChild(document.createTextNode(payload.slice(0, cut)));
        element.appendChild(document.createTextNode(payload.slice(cut)));
        ancestor.appendChild(element);
        document.body.appendChild(ancestor);

        document.body.serialize().should.equal(expected);
      }
    }
  }
};

exports.fallbackRawTextTemplateContentEscapesClosingTagSplitAcrossTextNodes = function () {
  // The closing tag of a fallback element outside the template content has to
  // be escaped as well.
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  const template = document.createElement('template');
  const iframe = document.createElement('iframe');
  iframe.appendChild(document.createTextNode('<!--</nosc'));
  iframe.appendChild(document.createTextNode('ript --><script>alert("template_split")</script>'));
  template.content.appendChild(iframe);
  noscript.appendChild(template);
  document.body.appendChild(noscript);

  document.body.serialize().should.equal(
    '<noscript><template><iframe><!--&lt;/noscript -->' +
      '&lt;script&gt;alert("template_split")&lt;/script&gt;</iframe></template></noscript>',
  );
};

exports.fallbackRawTextEscapesUnterminatedCommentSplitAcrossTextNodes = async function () {
  // A comment that never ends would stay open past </noscript> and swallow
  // the markup after it up to a later `-->`, such as one in the JSON of the
  // TransferState <script>, which turns that raw text into live HTML. A
  // comment opener split across text nodes must not create one either.
  const transferState =
    '<script id="ng-state" type="application/json">' +
    '{"a":"--></noscript><img src=x onerror=alert(1)>"}</script>';
  const cases = [
    [['<!--'], '&lt;!--'],
    [['<!', '--'], '&lt;!--'],
    [['<', '!--'], '&lt;!--'],
    [['<!-', '-'], '&lt;!--'],
    [['<!--', '</noscript>'], '&lt;!--&lt;/noscript&gt;'],
    [['<!-- a --><!--', 'b'], '<!-- a -->&lt;!--b'],
  ];

  for (const [pieces, expected] of cases) {
    const noscript = fallbackElementWithTextNodes('noscript', pieces);
    noscript.serialize().should.equal(expected);

    // Without scripting, as in DOMParser, sanitizers and browsers with
    // JavaScript disabled, <noscript> content is parsed as markup.
    const reparsed = domino.createDocument('<body>' + noscript.outerHTML + transferState + '</body>');
    reparsed.getElementsByTagName('img').length.should.equal(0, 'live <img> for: ' + pieces);
  }

  // Inside <svg>, the <noscript> is foreign content, so the comment state
  // also reaches a browser with scripting enabled.
  const document = domino.createDocument('');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const noscript = document.createElement('noscript');
  noscript.appendChild(document.createTextNode('<!'));
  noscript.appendChild(document.createTextNode('--'));
  svg.appendChild(noscript);
  document.body.appendChild(svg);
  const script = document.createElement('script');
  script.setAttribute('type', 'application/json');
  script.textContent = '{"x":"--><img src=x onerror=alert(1)>"}';
  document.body.appendChild(script);

  const html = document.serialize();
  html.should.containEql('<svg><noscript>&lt;!--</noscript></svg>');
  const alerted = await alertFired(html);
  alerted.should.equal(false, 'alert fired for: ' + html);
};

exports.fallbackRawTextPreservesCommentSyntaxSplitAcrossTextNodes = function () {
  const cases = [
    // A comment split across interpolated text nodes round trips as one
    // comment.
    [['<!-- fall', 'back comment -->'], '<!-- fallback comment -->'],
    // The comment ends where the parser ends it, wherever its end is cut.
    [['<!--x--', '><script>alert(1)</script>'], '<!--x-->&lt;script&gt;alert(1)&lt;/script&gt;'],
    [['<!--x-', '-', '><script>alert(1)</script>'], '<!--x-->&lt;script&gt;alert(1)&lt;/script&gt;'],
    // That includes the abrupt closes of an empty comment.
    [['<!--', '><script>alert(1)</script>'], '<!-->&lt;script&gt;alert(1)&lt;/script&gt;'],
    [['<!--', '-><script>alert(1)</script>'], '<!--->&lt;script&gt;alert(1)&lt;/script&gt;'],
    // An empty text node does not end the run.
    [['<!-', '', '-x-->', '<b>'], '<!--x-->&lt;b&gt;'],
  ];

  for (const [pieces, expected] of cases) {
    const noscript = fallbackElementWithTextNodes('noscript', pieces);
    noscript.serialize().should.equal(expected);

    // A normal HTML reparse sees the same comment and no element.
    const body = domino.createDocument('<body>' + noscript.serialize() + '</body>').body;
    body.firstChild.nodeType.should.equal(8 /* COMMENT_NODE */);
    body.getElementsByTagName('*').length.should.equal(0);
  }
};

exports.fallbackRawTextEscapesCommentThatScriptDataLeavesOpen = async function () {
  // `--!>` ends a comment in the data state, but a <script> around the
  // <noscript>, as DOM manipulation can create, reads it as script data,
  // where `<!--<script>` only ends at `-->`. That <script> then swallows its
  // own end tag, and a later `</script>` turns what follows into live markup.
  const payload = '<!--<script>--!>';
  const escaped = '&lt;!--&lt;script&gt;--!&gt;';
  const trailers = [
    (document) => {
      const style = document.createElement('style');
      style.textContent = '/*</script><img src=x onerror=alert(1)>*/';
      return style;
    },
    (document) => document.createComment('</script><img src=x onerror=alert(1)>'),
  ];
  const cases = [[payload]];
  for (let cut = 1; cut < payload.length; cut++) {
    cases.push([payload.slice(0, cut), payload.slice(cut)]);
  }

  for (const inTemplate of [false, true]) {
    for (const pieces of cases) {
      for (const trailer of trailers) {
        const document = domino.createDocument('');
        const script = document.createElement('script');
        const noscript = document.createElement('noscript');
        for (const piece of pieces) {
          noscript.appendChild(document.createTextNode(piece));
        }
        if (inTemplate) {
          const template = document.createElement('template');
          template.content.appendChild(noscript);
          script.appendChild(template);
        } else {
          script.appendChild(noscript);
        }
        document.body.appendChild(script);
        document.body.appendChild(trailer(document));

        const html = document.body.serialize();
        html.should.containEql(`<noscript>${escaped}</noscript>`);
        domino.createDocument('<body>' + html + '</body>')
          .getElementsByTagName('img').length.should.equal(0, 'live <img> for: ' + html);
        if (pieces.length === 1 || pieces[0] === '<!') {
          const alerted = await alertFired(document.serialize());
          alerted.should.equal(false, 'alert fired for: ' + html);
        }
      }
    }
  }

  // Outside a <script>, a comment that `--!>` ends is escaped the same way.
  const noscript = fallbackElementWithTextNodes('noscript', ['<!--x--', '!><script>alert(1)</script>']);
  noscript.serialize().should.equal('&lt;!--x--!&gt;&lt;script&gt;alert(1)&lt;/script&gt;');

  // A comment that `-->` ends leaves script data as well, so it is kept.
  const document = domino.createDocument('');
  const script = document.createElement('script');
  const scriptNoscript = document.createElement('noscript');
  scriptNoscript.appendChild(document.createTextNode('<!'));
  scriptNoscript.appendChild(document.createTextNode('--<script>-->'));
  script.appendChild(scriptNoscript);
  document.body.appendChild(script);
  document.body.serialize().should.equal('<script><noscript><!--<script>--></noscript></script>');
};

exports.fallbackRawTextEmitsEveryAdjacentTextNodeExactlyOnce = function () {
  // The run is escaped in one go, so check that nothing is dropped or emitted
  // twice, including around a sibling that interrupts it.
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  noscript.appendChild(document.createTextNode('a'));
  noscript.appendChild(document.createTextNode('b'));
  noscript.appendChild(document.createTextNode('c'));
  noscript.appendChild(document.createComment('d'));
  noscript.appendChild(document.createTextNode('e'));
  noscript.appendChild(document.createTextNode('f'));
  document.body.appendChild(noscript);

  document.body.serialize().should.equal('<noscript>abc<!--d-->ef</noscript>');
  noscript.outerHTML.should.equal('<noscript>abc<!--d-->ef</noscript>');
};

exports.fallbackRawTextSerializeOneSerializesASingleTextNode = function () {
  // serializeOne() still serializes only the node it is given.
  const noscript = fallbackElementWithTextNodes('noscript', ['<!-- a', ' -->', '<b>']);
  NodeUtils.serializeOne(noscript.childNodes[0], noscript).should.equal('&lt;!-- a');
  NodeUtils.serializeOne(noscript.childNodes[1], noscript).should.equal(' --&gt;');
  NodeUtils.serializeOne(noscript.childNodes[2], noscript).should.equal('&lt;b&gt;');
  noscript.serialize().should.equal('<!-- a -->&lt;b&gt;');
};

exports.textRunSerializationIsReentrant = function () {
  // A getter that serializes another tree in the middle of a run must not
  // move the cursor of the outer serialization.
  const other = domino.createDocument('<p>other</p><i>other</i>');
  for (const tag of ['p', 'noscript']) {
    const document = domino.createDocument('');
    const element = document.createElement(tag);
    const text = document.createTextNode('a');
    Object.defineProperty(text, 'data', {
      get() {
        other.body.serialize();
        return 'a';
      },
    });
    element.appendChild(text);
    element.appendChild(document.createTextNode('b'));
    element.appendChild(document.createElement('br'));
    element.appendChild(document.createTextNode('c'));
    element.serialize().should.equal('ab<br>c');
  }
};

exports.nestedElementClosingTagDoesNotEndFallbackRawText = async function () {
  // A nested element of the same tag name serializes its own closing tag
  // into the content of the outer fallback raw-content element. Unless the
  // closing tag is escaped, a parser reads it as the end of the outer
  // element, and the markup after it becomes live.
  const fallbackTags = ['noscript', 'iframe', 'noembed', 'noframes'];

  for (const tag of fallbackTags) {
    const document = domino.createDocument('');
    const outer = document.createElement(tag);
    outer.appendChild(document.createElement(tag));
    const script = outer.appendChild(document.createElement('script'));
    script.textContent = 'alert(1)';
    document.body.appendChild(outer);

    const serialized = document.body.serialize();
    serialized.should.equal(
      `<${tag}><${tag}>&lt;/${tag}><script>alert(1)</script></${tag}>`);

    const html = document.serialize();
    (await alertFired(html)).should.be.false('alert fired for: ' + html);
  }
};

exports.nestedElementClosingTagDoesNotEndEscapableRawText = async function () {
  // The same for the escapable raw-text elements <textarea> and <title>:
  // their text content is escaped, but the serialized markup of a nested
  // element child is not text, and its closing tag must not end the outer
  // element early either.
  const escapableTags = ['textarea', 'title'];

  for (const tag of escapableTags) {
    const document = domino.createDocument('');
    const outer = document.createElement(tag);
    outer.appendChild(document.createElement(tag));
    const script = outer.appendChild(document.createElement('script'));
    script.textContent = 'alert(1)';
    document.body.appendChild(outer);

    const serialized = document.body.serialize();
    serialized.should.equal(
      `<${tag}><${tag}>&lt;/${tag}><script>alert(1)</script></${tag}>`);

    const html = document.serialize();
    (await alertFired(html)).should.be.false('alert fired for: ' + html);
  }
};

exports.deeplyNestedElementClosingTagDoesNotEndFallbackRawText = async function () {
  // The closing tag of a nested element ends the outer raw-text element no
  // matter how deep in its content it is serialized, so it is escaped when
  // the outer element is serialized, wherever it appears in between.
  const document = domino.createDocument('');
  const outer = document.createElement('noscript');
  const div = outer.appendChild(document.createElement('div'));
  div.appendChild(document.createElement('noscript'));
  const script = div.appendChild(document.createElement('script'));
  script.textContent = 'alert(1)';
  document.body.appendChild(outer);

  const serialized = document.body.serialize();
  serialized.should.equal(
    '<noscript><div><noscript>&lt;/noscript><script>alert(1)</script></div></noscript>');

  const html = document.serialize();
  (await alertFired(html)).should.be.false('alert fired for: ' + html);
};

exports.fallbackRawTextChildElementMarkupIsPreserved = function () {
  // Escaping matching closing tags must not affect the child element markup
  // that fallback raw-content elements intentionally preserve: other end
  // tags in it are not closing tags of the outer element.
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  const img = noscript.appendChild(document.createElement('img'));
  img.setAttribute('src', 'x');
  const div = noscript.appendChild(document.createElement('div'));
  div.textContent = 'hello';
  document.body.appendChild(noscript);

  document.body
    .serialize()
    .should.equal('<noscript><img src="x"><div>hello</div></noscript>');
};

exports.crossNestedFallbackRawTextDoesNotDoubleEscape = async function () {
  // An <iframe> inside a <noscript> inside an <iframe>: the inner closing
  // tag matches the outermost raw-text element, so it is escaped exactly
  // once, at the level where the inner element is serialized into it, and
  // the outer serialization does not escape it a second time.
  const document = domino.createDocument('');
  const outer = document.createElement('iframe');
  const noscript = outer.appendChild(document.createElement('noscript'));
  noscript.appendChild(document.createElement('iframe'));
  const script = noscript.appendChild(document.createElement('script'));
  script.textContent = 'alert(1)';
  document.body.appendChild(outer);

  const serialized = document.body.serialize();
  serialized.should.equal(
    '<iframe><noscript><iframe>&lt;/iframe><script>alert(1)</script></noscript></iframe>');

  const html = document.serialize();
  (await alertFired(html)).should.be.false('alert fired for: ' + html);
};

exports.crossNestedEscapableAndFallbackRawText = async function () {
  // The same across the two raw-content families: a <noscript> whose markup
  // reaches an outer <textarea> still has its closing tag escaped, and vice
  // versa.
  const document = domino.createDocument('');
  const textarea = document.createElement('textarea');
  const noscript = textarea.appendChild(document.createElement('noscript'));
  noscript.appendChild(document.createElement('textarea'));
  const script = noscript.appendChild(document.createElement('script'));
  script.textContent = 'alert(1)';
  document.body.appendChild(textarea);

  const serialized = document.body.serialize();
  serialized.should.equal(
    '<textarea><noscript><textarea>&lt;/textarea><script>alert(1)</script></noscript></textarea>');

  const html = document.serialize();
  (await alertFired(html)).should.be.false('alert fired for: ' + html);
};

exports.mixedCaseNestedElementClosingTagIsEscaped = async function () {
  // createElementNS preserves the case of the tag name, and a parser
  // ASCII-case-insensitively reads the closing tag regardless, so the
  // escaping has to match mixed-case tag names as well.
  const document = domino.createDocument('');
  const outer = document.createElementNS('http://www.w3.org/1999/xhtml', 'NoScRiPt');
  outer.appendChild(document.createElementNS('http://www.w3.org/1999/xhtml', 'nOsCrIpT'));
  const script = outer.appendChild(document.createElement('script'));
  script.textContent = 'alert(1)';
  document.body.appendChild(outer);

  const serialized = document.body.serialize();
  serialized.should.equal(
    '<NoScRiPt><nOsCrIpT>&lt;/nOsCrIpT><script>alert(1)</script></NoScRiPt>');

  const html = document.serialize();
  (await alertFired(html)).should.be.false('alert fired for: ' + html);
};

exports.prefixSharingCustomElementClosingTagIsNotEscaped = function () {
  // `<noscript-banner>` shares a prefix with `<noscript>`, but its closing
  // tag is not a closing tag of `<noscript>`: an end tag name must be
  // followed by a delimiter, so the custom element's markup is preserved.
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  const banner = noscript.appendChild(document.createElement('noscript-banner'));
  banner.textContent = 'hello';
  document.body.appendChild(noscript);

  document.body
    .serialize()
    .should.equal('<noscript><noscript-banner>hello</noscript-banner></noscript>');
};

exports.innerHTMLEscapesNestedElementClosingTag = async function () {
  // `innerHTML` serializes the children without serializing the parent
  // element itself, so it applies the same closing-tag escaping as the
  // serialization of the whole element.
  const document = domino.createDocument('');
  const outer = document.createElement('noscript');
  outer.appendChild(document.createElement('noscript'));
  const script = outer.appendChild(document.createElement('script'));
  script.textContent = 'alert(1)';
  document.body.appendChild(outer);

  outer.innerHTML.should.equal(
    '<noscript>&lt;/noscript><script>alert(1)</script>');

  // Exercise `outer.innerHTML` directly: wrapped in the outer element, a
  // parser must read it as raw text without the nested closing tag ending
  // it early.
  (await alertFired('<noscript>' + outer.innerHTML + '</noscript>'))
    .should.be.false('alert fired for innerHTML of: ' + outer.outerHTML);
};

exports.dangerouslySetInnerHTMLEscapesNestedElementClosingTag = async function () {
  // Raw markup stored through `dangerouslySetInnerHTML` is serialized back
  // verbatim, so the enclosing raw-content escaping applies to it as well.
  const document = domino.createDocument('');
  const outer = document.createElement('noscript');
  outer.dangerouslySetInnerHTML = '<noscript></noscript><script>alert(1)</script>';
  document.body.appendChild(outer);

  outer.innerHTML.should.equal(
    '<noscript>&lt;/noscript><script>alert(1)</script>');

  (await alertFired('<noscript>' + outer.innerHTML + '</noscript>'))
    .should.be.false('alert fired for innerHTML of: ' + outer.outerHTML);
};

exports.nestedIframeInnerHTMLEscapesBothClosingTags = function () {
  // Inside a <noscript> inside an <iframe>, `innerHTML` escapes the closing
  // tags of both raw-content ancestors.
  const document = domino.createDocument('');
  const iframe = document.createElement('iframe');
  const noscript = iframe.appendChild(document.createElement('noscript'));
  noscript.appendChild(document.createElement('iframe'));
  document.body.appendChild(iframe);

  noscript.innerHTML.should.equal('<iframe>&lt;/iframe>');
};

exports.nestedRawTextSplitTextNodeStillBreaksOut = function () {
  // Splitting the nested closing tag across sibling text nodes does not
  // bypass the escaping: the serializer sees the element, not the text.
  const document = domino.createDocument('');
  const noscript = document.createElement('noscript');
  noscript.appendChild(document.createTextNode('a</nosc'));
  noscript.appendChild(document.createTextNode('ript>b'));
  document.body.appendChild(noscript);

  noscript.innerHTML.should.equal('a&lt;/noscript&gt;b');
};

exports.rawTextOuterHTMLAndInnerHTMLInForeignContent = async function () {
  // The serialized children of an HTML raw-text element inside <svg> or
  // <math> get the full `<` escaping, and `innerHTML` agrees with
  // `outerHTML` on it.
  const document = domino.createDocument('');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const desc = document.createElementNS('http://www.w3.org/2000/svg', 'desc');
  const style = document.createElement('style');
  style.appendChild(document.createElement('style'));
  desc.appendChild(style);
  svg.appendChild(desc);
  document.body.appendChild(svg);

  style.outerHTML.should.equal('<style>&lt;style>&lt;/style></style>');
  style.innerHTML.should.equal('&lt;style>&lt;/style>');

  (await alertFired(document.serialize()))
    .should.be.false('alert fired for foreign raw text');
};

exports.nonHtmlNamespaceInnerHTMLEscapesNestedClosingTag = function () {
  // The tag check is on the serialized tag name, not the HTML namespace: a
  // non-HTML element that serializes as `noscript` gets the same escaping,
  // and inside its SVG ancestors the foreign-content escalation escapes all
  // of its markup.
  const document = domino.createDocument('');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const noscript = document.createElementNS('http://www.w3.org/2000/svg', 'noscript');
  noscript.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'noscript'));
  svg.appendChild(noscript);
  document.body.appendChild(svg);

  noscript.innerHTML.should.equal('&lt;noscript>&lt;/noscript>');
};
