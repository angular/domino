"use strict";
module.exports = {
  // NOTE: The `serializeOne()` function used to live on the `Node.prototype`
  // as a private method `Node#_serializeOne(child)`, however that requires
  // a megamorphic property access `this._serializeOne` just to get to the
  // method, and this is being done on lots of different `Node` subclasses,
  // which puts a lot of pressure on V8's megamorphic stub cache. So by
  // moving the helper off of the `Node.prototype` and into a separate
  // function in this helper module, we get a monomorphic property access
  // `NodeUtils.serializeOne` to get to the function and reduce pressure
  // on the megamorphic stub cache.
  // See https://github.com/fgnass/domino/pull/142 for more information.
  serializeOne: serializeOne,
  serializeChildren: serializeChildren,

  // Export util functions so that we can run extra test for them.
  // Note: we prefix function names with `ɵ`, similar to what we do
  // with internal functions in Angular packages.
  ɵescapeMatchingClosingTag: escapeMatchingClosingTag,
  ɵescapeClosingCommentTag: escapeClosingCommentTag,
  ɵescapeProcessingInstructionContent: escapeProcessingInstructionContent
};

var utils = require('./utils');
var NAMESPACE = utils.NAMESPACE;
var templateSerialize;
var nodeSerialize;

// `Node.prototype.serialize`, lazily required to avoid the module cycle.
function defaultNodeSerialize() {
  if (nodeSerialize === undefined) {
    nodeSerialize = require('./Node').prototype.serialize;
  }
  return nodeSerialize;
}

// The lookup tables below have no prototype, so that a tag name such as
// `constructor` or `toString` doesn't match an inherited property.
var hasRawContent = Object.assign(Object.create(null), {
  STYLE: true,
  SCRIPT: true,
  XMP: true,
  IFRAME: true,
  NOEMBED: true,
  NOSCRIPT: true,
  NOFRAMES: true,
  PLAINTEXT: true
});

var hasRawContentFallback = Object.assign(Object.create(null), {
  // Text in these fallback raw-content elements is inert for browser parsing,
  // but downstream SSR post-processing may reparse it without raw-text state.
  IFRAME: true,
  NOEMBED: true,
  NOSCRIPT: true,
  NOFRAMES: true
});

// HTML's *escapable raw text* elements (a.k.a. RCDATA). Unlike the raw-text
// elements above, their text content IS escaped for character references --
// but the element is still terminated only by its own closing tag. So any
// payload that we emit verbatim underneath one of them (comment data,
// processing-instruction data, or the serialization of a nested raw-content
// element) must have that closing tag escaped, or it breaks the element open.
// https://html.spec.whatwg.org/multipage/syntax.html#escapable-raw-text-elements
var hasEscapableRawContent = Object.assign(Object.create(null), {
  TEXTAREA: true,
  TITLE: true
});

var emptyElements = Object.assign(Object.create(null), {
  area: true,
  base: true,
  basefont: true,
  bgsound: true,
  br: true,
  col: true,
  embed: true,
  frame: true,
  hr: true,
  img: true,
  input: true,
  keygen: true,
  link: true,
  meta: true,
  param: true,
  source: true,
  track: true,
  wbr: true
});

const ESCAPE_REGEXP = /[&<>\u00A0]/g;
const ESCAPE_ATTR_REGEXP = /[&"<>\u00A0]/g;

function escape(s) {
  if (!ESCAPE_REGEXP.test(s)) {
    // nothing to do, fast path
    return s;
  }

  return s.replace(ESCAPE_REGEXP, (c) => {
    switch (c) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "\u00A0":
        return "&nbsp;";
    }
  });
}

function escapeAttr(s) {
  if (!ESCAPE_ATTR_REGEXP.test(s)) {
    // nothing to do, fast path
    return s;
  }

  return s.replace(ESCAPE_ATTR_REGEXP, (c) => {
    switch (c) {
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "&":
        return "&amp;";
      case '"':
        return "&quot;";
      case "\u00A0":
        return "&nbsp;";
    }
  });
}

function attrname(a) {
  var ns = a.namespaceURI;
  if (!ns)
    return a.localName;
  if (ns === NAMESPACE.XML)
    return 'xml:' + a.localName;
  if (ns === NAMESPACE.XLINK)
    return 'xlink:' + a.localName;

  if (ns === NAMESPACE.XMLNS) {
    if (a.localName === 'xmlns') return 'xmlns';
    else return 'xmlns:' + a.localName;
  }
  return a.name;
}

function serializedTagName(node) {
  var ns = node.namespaceURI;
  // Reads `_localName` directly: `localName` is a megamorphic getter here.
  return (ns === NAMESPACE.HTML || ns === NAMESPACE.SVG || ns === NAMESPACE.MATHML)
    ? node._localName
    : node.tagName;
}

// The fallback raw-content and escapable raw-text tags, as bits in a small
// integer mask. Tracking them as bits lets the serializer thread the set of
// raw-content ancestors through its recursion without allocating an array
// or lowercased tag names per node.
var RAWTAG_IFRAME = 1;
var RAWTAG_NOEMBED = 2;
var RAWTAG_NOFRAMES = 4;
var RAWTAG_NOSCRIPT = 8;
var RAWTAG_TEXTAREA = 16;
var RAWTAG_TITLE = 32;
var RAW_TAG_BITS = [
  RAWTAG_IFRAME, RAWTAG_NOEMBED, RAWTAG_NOFRAMES,
  RAWTAG_NOSCRIPT, RAWTAG_TEXTAREA, RAWTAG_TITLE
];
var RAW_TAG_NAMES = [
  'iframe', 'noembed', 'noframes', 'noscript', 'textarea', 'title'
];

// ASCII case-insensitive comparison of `name` against the all-lowercase
// ASCII `lower`, without allocating.
function asciiEqualsLowercase(name, lower) {
  if (name.length !== lower.length) return false;
  for (var i = 0; i < lower.length; i++) {
    if ((name.charCodeAt(i) | 32) !== lower.charCodeAt(i)) return false;
  }
  return true;
}

// The RAWTAG_* bit for a serialized tag name (any ASCII case), or 0.
function rawContentTagBit(name) {
  switch (name.length) {
    case 5:
      return asciiEqualsLowercase(name, 'title') ? RAWTAG_TITLE : 0;
    case 6:
      return asciiEqualsLowercase(name, 'iframe') ? RAWTAG_IFRAME : 0;
    case 7:
      return asciiEqualsLowercase(name, 'noembed') ? RAWTAG_NOEMBED : 0;
    case 8:
      if (asciiEqualsLowercase(name, 'noframes')) return RAWTAG_NOFRAMES;
      if (asciiEqualsLowercase(name, 'noscript')) return RAWTAG_NOSCRIPT;
      if (asciiEqualsLowercase(name, 'textarea')) return RAWTAG_TEXTAREA;
      return 0;
  }
  return 0;
}

// Whether `name` is the tag name of any raw-content or escapable raw-text
// element (the six above plus style, script, xmp, and plaintext), as an
// allocation-free gate for the rare escaping paths.
function isRawContentTagName(name) {
  if (rawContentTagBit(name) !== 0) return true;
  switch (name.length) {
    case 3:
      return asciiEqualsLowercase(name, 'xmp');
    case 5:
      return asciiEqualsLowercase(name, 'style');
    case 6:
      return asciiEqualsLowercase(name, 'script');
    case 9:
      return asciiEqualsLowercase(name, 'plaintext');
  }
  return false;
}

// The mask of raw-content tags in the element chain starting at `node`
// (inclusive) and walking up through `<template>` content fragments, in the
// same spirit as `hasForeignAncestor()`. Used to seed the serializer's
// ancestor tracking and as a fallback when `serializeOne()` is called
// standalone.
function fallbackRawContentMask(node) {
  var mask = 0;
  while (node) {
    if (node.nodeType === 1 /*ELEMENT_NODE*/) {
      var tagname = serializedTagName(node);
      if (tagname) mask |= rawContentTagBit(tagname);
      node = node.parentNode;
    } else if (node.nodeType === 11 /*DOCUMENT_FRAGMENT_NODE*/ && node._host) {
      node = node._host;
    } else {
      node = node.parentNode;
    }
  }
  return mask;
}

// The ancestor mask for the children of `parent`: without a `ctx`, by
// walking `parent`'s element chain; with one, as the lazily seeded mask of
// the serialization root's chain OR-ed with the bits of the elements the
// walk descended into, so a serialization that never needs escaping never
// walks ancestors at all and one that does pays for the walk only once.
function rawContentMask(ctx, parent) {
  if (ctx === undefined) return fallbackRawContentMask(parent);
  if (ctx.seed === -1) ctx.seed = fallbackRawContentMask(ctx.root);
  return ctx.seed | ctx.bits;
}

/**
 * Whether a parser that re-reads our output may parse the content of `node`
 * as foreign (SVG or MathML) content.
 *
 * In foreign content, a parser reads the text of an HTML raw-text element such
 * as `<style>` as markup, so that text has to be escaped. Rather than track
 * where a parser leaves and re-enters foreign content, this conservatively
 * looks for any `svg` or `math` element around `node`, by the name that we
 * serialize, as `fallbackRawContentMask()` does for its tags. A detached
 * subtree is parsed in whatever namespace its root ends up in, so an SVG or
 * MathML root counts as well.
 */
function hasForeignAncestor(node) {
  var root = null;
  while (node) {
    if (node.nodeType === 1 /*ELEMENT_NODE*/) {
      if (isSvgOrMathTagName(serializedTagName(node))) return true;
      root = node;
      node = node.parentNode;
    } else if (node.nodeType === 11 /*DOCUMENT_FRAGMENT_NODE*/ && node._host) {
      node = node._host;
    } else {
      break;
    }
  }
  return root !== null &&
    (root.namespaceURI === NAMESPACE.SVG ||
     root.namespaceURI === NAMESPACE.MATHML);
}

// ASCII case-insensitive `svg` or `math`, as a parser reads the tag name,
// without allocating.
function isSvgOrMathTagName(name) {
  if (name.length === 3) {
    return (name.charCodeAt(0) | 32) === 115 &&
      (name.charCodeAt(1) | 32) === 118 &&
      (name.charCodeAt(2) | 32) === 103;
  }
  if (name.length === 4) {
    return (name.charCodeAt(0) | 32) === 109 &&
      (name.charCodeAt(1) | 32) === 97 &&
      (name.charCodeAt(2) | 32) === 116 &&
      (name.charCodeAt(3) | 32) === 104;
  }
  return false;
}

// Cached closing-tag regexps, keyed by lowercase tag name, so that no
// RegExp is built and no lowercase copy of the (potentially large) raw
// text is allocated per call. A closing tag only ends a raw-text element
// when the tag name is followed by an HTML end-of-tag delimiter — tab,
// line feed, form feed, carriage return, space, `/`, or `>` — so the
// lookahead keeps the closing tags of prefix-sharing custom elements
// (for example `</noscript-banner>` inside a `<noscript>`) intact.
// https://html.spec.whatwg.org/multipage/parsing.html#end-tag-open-state
var closingTagRegexps = Object.create(null);

function closingTagRegexp(parentTag) {
  const key = parentTag.toLowerCase();
  let re = closingTagRegexps[key];
  if (re === undefined) {
    re = new RegExp('</' + escapeRegExp(key) + '(?=[\\t\\n\\f\\r />])', 'ig');
    closingTagRegexps[key] = re;
  }
  return re;
}

/**
 * Escapes matching closing tag in a raw text.
 *
 * For example, given `<style>#text(</style><script></script>)</style>`,
 * the parent tag would by "style" and the raw text is
 * "</style><script></script>". If we come across a matching closing tag
 * (in out case `</style>`) - replace `<` with `&lt;` to avoid unexpected
 * and unsafe behavior after de-serialization.
 */
function escapeMatchingClosingTag(rawText, parentTag) {
  const re = closingTagRegexp(parentTag);
  re.lastIndex = 0;
  if (!re.test(rawText)) {
    return rawText; // fast path
  }
  re.lastIndex = 0;
  // Replace via String.prototype.replace so we don't have to reconcile
  // UTF-16 code-unit offsets (match.index) with code-point indexing
  // (`[...rawText]`). Astral characters (e.g. emoji) before the match
  // would otherwise shift the replacement and leave a real `</tag>`
  // break-out in the output.
  return rawText.replace(re, (m) => '&lt;' + m.slice(1));
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Escapes the closing tags of every raw-content tag present in `mask`.
function escapeMatchingClosingTagMask(rawText, mask) {
  for (let i = 0; i < RAW_TAG_BITS.length; i++) {
    if (mask & RAW_TAG_BITS[i]) {
      rawText = escapeMatchingClosingTag(rawText, RAW_TAG_NAMES[i]);
    }
  }
  return rawText;
}

/**
 * Escapes `ss`, the serialized markup of the children of `element`, for the
 * closing tags that would end `element` or a raw-content ancestor of it
 * early when a parser re-reads the output.
 *
 * `serializeOne()` applies this to the children markup of every element it
 * serializes; `serializeChildren()` applies it to the output it returns so
 * that `innerHTML` and `serialize()` escape consistently with `outerHTML`
 * and `document.serialize()` (which reach this output without
 * `serializeOne()` ever seeing `parent`). `ctx` is the serializer's
 * ancestor-tracking context when called from `serializeChildNodes()`, and
 * `escapePlaintext` is false there because the content of a `<plaintext>`
 * element never closes it, so escaping would only corrupt the text.
 */
function escapeChildrenMarkup(ss, element, parent, ctx, escapePlaintext) {
  const tagname = serializedTagName(element);
  const upperTag = tagname.toUpperCase();

  if ((hasRawContent[upperTag] || hasEscapableRawContent[upperTag]) &&
      (escapePlaintext || upperTag !== 'PLAINTEXT') &&
      ss.includes('</')) {
    // The serialized markup of a nested element child contains the child's
    // own closing tag, and a nested element of the same tag name (e.g. a
    // <noscript> inside a <noscript>) ends the outer raw-text element
    // early when a parser re-reads the output.
    let escaped = escapeMatchingClosingTag(ss, tagname);
    // `element`'s own closing tag is escaped above already, so mask its
    // bit out of the ancestors instead of scanning for it twice.
    escaped = escapeMatchingClosingTagMask(
      escaped, rawContentMask(ctx, parent) & ~rawContentTagBit(tagname));
    // Read as foreign content, the end tags that this escapes are real
    // ones of nested elements; read as raw text, they would end it. The
    // text in it is escaped already, so escape all of its markup instead.
    ss = escaped !== ss && hasForeignAncestor(element) ?
      ss.replace(/</g, '&lt;') : escaped;
  }
  // Read as raw text, `<!--<script` puts a <script> in a state where its
  // end tag doesn't end it, so that it swallows the end tags of the
  // foreign elements around it.
  if (upperTag === 'SCRIPT' && ss.includes('<!--') && hasForeignAncestor(element)) {
    ss = ss.replace(/</g, '&lt;');
  }
  return ss;
}

/**
 * Escapes the text of a fallback raw-content element `parent`, such as
 * <noscript>, while it keeps complete HTML comments. `ctx` is the
 * serializer's ancestor-tracking context, or `undefined` standalone.
 */
function escapeFallbackRawText(rawText, parent, ctx) {
  let commentStart = rawText.indexOf('<!--');
  if (commentStart === -1) {
    return escape(rawText); // fast path, no ancestor walk
  }

  const mask = rawContentMask(ctx, parent);
  let result = '';
  let index = 0;

  while (index < rawText.length) {
    if (commentStart === -1) {
      result += escape(rawText.slice(index));
      break;
    }

    result += escape(rawText.slice(index, commentStart));

    const commentEnd = findCommentEnd(rawText, commentStart + 4);
    if (commentEnd === -1) {
      // An unterminated comment would stay open past the closing tag of the
      // element and swallow markup until a later `-->`, such as one in the
      // JSON of a <script>, which turns that raw text into live HTML.
      result += escape(rawText.slice(commentStart));
      break;
    }

    // A complete HTML comment remains inert if downstream tooling reparses
    // fallback raw text as normal HTML, so preserve its comment semantics.
    result += escapeMatchingClosingTagMask(rawText.slice(commentStart, commentEnd), mask);
    index = commentEnd;
    commentStart = rawText.indexOf('<!--', index);
  }

  return result;
}

/** Whether `node` is a Text or CDATA node, which serializes without markup. */
function isTextOrCDataNode(node) {
  return node !== null &&
    (node.nodeType === 3 /*TEXT_NODE*/ || node.nodeType === 4 /*CDATA_SECTION_NODE*/);
}

/**
 * Concatenates the data of the run of Text and CDATA nodes that `kid` starts,
 * and sets `run.end` to the last node of the run.
 *
 * Fallback raw text is escaped a run at a time, because the parser sees one
 * byte stream: `#text('<!--</nosc')` followed by `#text('ript ...')` contains
 * `</noscript` in neither node, but their serialized bytes do, which
 * terminates the surrounding <noscript>. A split comment delimiter hides the
 * comment state the same way. Every other node type serializes into markup
 * that starts with `<` (`<tag`, `<!--`, `<?`, `<!DOCTYPE`) and `</tag` only
 * contains `<` at its first position, so a run of Text and CDATA nodes is the
 * largest span such a token can be synthesized across.
 */
function coalesceTextRun(kid, run) {
  var data = kid.data;
  var last = kid;
  for (var next = kid.nextSibling; isTextOrCDataNode(next); next = next.nextSibling) {
    last = next;
    data += next.data;
  }
  run.end = last;
  return data;
}

/**
 * Serializes the Text or CDATA node `kid` of `parent`.
 *
 * With a `run` cursor, it serializes the run of adjacent Text and CDATA nodes
 * that `kid` starts in a fallback raw-content element, such as <noscript>, as
 * one string, see `coalesceTextRun()`, and sets `run.end` to the last node of
 * the run, where `serializeChildren()` continues. Otherwise, `run.end` is left
 * `null`. `serializeOne()` passes `null`, to serialize `kid` alone. `ctx` is
 * the serializer's ancestor-tracking context, or `undefined` standalone.
 */
function serializeText(kid, parent, run, ctx) {
  var parenttag;
  if (parent.nodeType === 1 /*ELEMENT_NODE*/ &&
    parent.namespaceURI === NAMESPACE.HTML)
    parenttag = parent.tagName;
  else
    parenttag = '';

  if (!hasRawContent[parenttag]) return escape(kid.data);
  // Read as foreign content, raw text is parsed as normal text.
  if (hasForeignAncestor(parent)) return escape(kid.data);
  if (!hasRawContentFallback[parenttag]) return kid.data;

  // Preserve actual child element markup in fallback elements such as
  // <noscript>, but do not emit text-node payloads as raw HTML.
  // An only child, which is its own `_nextSibling` in the circular sibling
  // list, has no run to coalesce.
  if (run === null || kid._nextSibling === kid) {
    return escapeFallbackRawText(kid.data, parent, ctx);
  }
  return escapeFallbackRawText(coalesceTextRun(kid, run), parent, ctx);
}

/**
 * Returns the end of the comment whose content starts at `index`, or -1 if a
 * parser may not end it.
 *
 * `--!>` ends a comment in the data state, but a <script> around the element,
 * as DOM manipulation can create, reads it as script data, whose escaped
 * states only leave the comment at `-->` (or the abrupt `<!-->` and
 * `<!--->`): there, `<!--<script>--!>` keeps the <script> open past its end
 * tag. So a comment that `--!>` ends counts as unterminated.
 */
function findCommentEnd(rawText, index) {
  if (rawText.charAt(index) === '>')
    return index + 1;
  if (rawText.charAt(index) === '-' && rawText.charAt(index + 1) === '>')
    return index + 2;

  const match = CLOSING_COMMENT_REGEXP.exec(rawText.slice(index));
  return match !== null && match[0] === '-->' ? index + match.index + 3 : -1;
}

const CLOSING_COMMENT_REGEXP = /--!?>/;

/**
 * Escapes a comment content that abruptly closes the comment.
 *
 * A comment can not carry content that starts with `>` or `->`: the parser
 * closes the comment as soon as it comes across such a sequence right after
 * `<!--` (the "abrupt-closing-of-empty-comment" parse error). For example,
 * `#comment('><img src=x onerror=alert(1)>')` would otherwise serialize into
 * `<!--><img src=x onerror=alert(1)>-->`, which de-serializes into an empty
 * comment followed by a live `<img>` element. Escaping the leading `>` keeps
 * the content inside the comment, where it stays inert.
 */
function escapeAbruptClosingCommentTag(rawContent) {
  if (rawContent.startsWith('>')) {
    return '&gt;' + rawContent.slice(1);
  }
  if (rawContent.startsWith('->')) {
    return '-&gt;' + rawContent.slice(2);
  }
  return rawContent; // fast path
}

/**
 * Escapes closing comment tag in a comment content.
 *
 * For example, given `#comment('-->')`, the content of a comment would be
 * updated to `--&gt;` to avoid unexpected and unsafe behavior after
 * de-serialization. Content that abruptly closes an empty comment is
 * escaped as well, see `escapeAbruptClosingCommentTag()`.
 */
function escapeClosingCommentTag(rawContent) {
  const content = escapeAbruptClosingCommentTag(rawContent);
  if (!CLOSING_COMMENT_REGEXP.test(content)) {
    return content; // fast path
  }
  return content.replace(/(--\!?)>/g, '$1&gt;');
}

/**
 * Escapes processing instruction content by replacing `>` with `&gt`.
 */
function escapeProcessingInstructionContent(rawContent) {
  return rawContent.includes('>')
    ? rawContent.replaceAll('>', '&gt;')
    : rawContent;
}

function serializeChildren(parent, serialize) {
  var s = parent._innerHTML ? parent._innerHTML : serializeChildNodes(parent, serialize);

  // `innerHTML` and `serialize()` reach this output without `serializeOne()`
  // ever seeing `parent`, so apply the same raw-content escaping here that
  // `serializeOne()` applies to this markup when the element is serialized
  // as part of a larger tree. The checks run cheapest-first: the tag check
  // is an allocation-free ASCII comparison, and the scan for `</` or `<!--`
  // runs only once `parent` is known to be an element whose markup needs it.
  if (parent.nodeType === 1 /*ELEMENT_NODE*/) {
    var parentTag = serializedTagName(parent);
    if (parentTag !== null && isRawContentTagName(parentTag) &&
        typeof s === 'string' &&
        (s.includes('</') || s.includes('<!--'))) {
      s = escapeChildrenMarkup(s, parent, parent.parentNode, undefined, false);
    }
  }
  return s;
}

function serializeChildNodes(parent, serialize) {
  var kid = parent.firstChild;
  if (kid === null) return '';

  // Keep custom serializers, including the template serializer's content root.
  if (templateSerialize === undefined) {
    templateSerialize = require('./htmlelts').elements.HTMLTemplateElement.prototype.serialize;
  }
  var stack = [];
  var s = '';
  // The last node of the text run `serializeText()` serialized, if any.
  var run = { end: null };
  // The ancestor-tracking context for this serialization: `bits` accumulates
  // the raw-content tags of the elements the walk descends into, and `seed`
  // lazily caches the mask of `root`'s own ancestor chain, computed by
  // `rawContentMask()` only when a node actually needs escaping.
  var ctx = { root: parent, seed: -1, bits: 0, serialize: serialize };
  while (true) {
    if (kid === null) {
      if (stack.length === 0) return s;
      var frame = stack.pop();
      s = frame.output + serializeOne(frame.kid, frame.parent, s, ctx);
      ctx.bits = frame.bits;
      parent = frame.parent;
      kid = frame.kid.nextSibling;
      continue;
    }

    var nodeType = kid.nodeType;
    var kidSerialize = nodeType === 1 ? kid.serialize : undefined;
    if (nodeType === 1 &&
        (kidSerialize === serialize ||
         (kidSerialize === templateSerialize && kid.content.serialize === serialize))) {
      var content = kidSerialize === templateSerialize ? kid.content : kid;
      if (!content._innerHTML && content.firstChild !== null &&
          !(kid.namespaceURI === NAMESPACE.HTML && emptyElements[serializedTagName(kid)])) {
        stack.push({kid: kid, parent: parent, output: s, bits: ctx.bits});
        ctx.bits |= rawContentTagBit(serializedTagName(kid));
        s = '';
        parent = content;
        kid = content.firstChild;
        continue;
      }
      s += serializeOne(kid, parent, content._innerHTML || '', ctx);
    }
    else if (nodeType === 3 /*TEXT_NODE*/ || nodeType === 4 /*CDATA_SECTION_NODE*/) {
      s += serializeText(kid, parent, run, ctx);
      if (run.end !== null) {
        kid = run.end;
        run.end = null;
      }
    }
    else {
      s += serializeOne(kid, parent, undefined, ctx);
    }
    kid = kid.nextSibling;
  }
}

// `ctx` carries the serializer's ancestor-tracking state ({ root, seed,
// bits, serialize }) when `serializeOne()` is called from
// `serializeChildNodes()`; standalone callers omit it and the raw-content
// ancestor mask is computed by walking ancestors only when escaping is
// actually needed.
function serializeOne(kid, parent, children, ctx) {
  var s = '';
  switch(kid.nodeType) {
    case 1: //ELEMENT_NODE
      var ns = kid.namespaceURI;
      var html = ns === NAMESPACE.HTML;
      var tagname = serializedTagName(kid);

      s += '<' + tagname;

      for(var j = 0, k = kid._numattrs; j < k; j++) {
        var a = kid._attr(j);
        s += ' ' + attrname(a);
        if (a.value !== undefined) s += '="' + escapeAttr(a.value) + '"';
      }
      s += '>';

      if (!(html && emptyElements[tagname])) {
        var ss = children;
        if (ss === undefined) {
          if (kid._innerHTML) {
            ss = kid._innerHTML;
          } else {
            // With the default serializer, serialize the children without
            // their closing-tag escaping: `escapeChildrenMarkup()` below
            // applies it along with the foreign-ancestor escaping that
            // `serializeChildren()` would already have folded into the
            // output of `kid.serialize()` (and scanning it twice).
            var nodeSerialize = ctx !== undefined ? ctx.serialize : defaultNodeSerialize();
            ss = kid.serialize === nodeSerialize ?
              serializeChildNodes(kid, nodeSerialize) : kid.serialize();
          }
        }
        // If an element can have raw content, this content may
        // potentially require escaping to avoid XSS.
        ss = escapeChildrenMarkup(ss, kid, parent, ctx, true);
        // Serialize children and add end tag for all others
        s += ss;
        s += '</' + tagname + '>';
      }
      break;
    case 3: //TEXT_NODE
    case 4: //CDATA_SECTION_NODE
      s += serializeText(kid, parent, null, ctx);
      break;
    case 8: //COMMENT_NODE
      let commentData = escapeClosingCommentTag(kid.data);
      if (commentData.includes('</')) {
        commentData = escapeMatchingClosingTagMask(
          commentData, rawContentMask(ctx, parent));
      }
      s += '<!--' + commentData + '-->';
      break;
    case 7: //PROCESSING_INSTRUCTION_NODE
      // Escape matching closing tags before the `>` escaping of the
      // processing-instruction content rewrites their end: afterwards,
      // `</noscript>` no longer satisfies the end-of-tag delimiter.
      let content = kid.data;
      if (content.includes('</')) {
        content = escapeMatchingClosingTagMask(
          content, rawContentMask(ctx, parent));
      }
      content = escapeProcessingInstructionContent(content);
      s += '<?' + kid.target + ' ' + content + '?>';
      break;
    case 10: //DOCUMENT_TYPE_NODE
      s += '<!DOCTYPE ' + kid.name + '>';
      break;
    default:
      utils.InvalidStateError();
  }
  return s;
}
