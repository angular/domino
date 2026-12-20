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
const COMMENT_MARKUP_REGEXP = /[<>]/g;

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

function fallbackRawContentTags(node) {
  const tags = [];
  while (node) {
    if (node.nodeType === 1 /*ELEMENT_NODE*/) {
      const tagname = serializedTagName(node);
      if (tagname &&
          (hasRawContentFallback[tagname.toUpperCase()] ||
           hasEscapableRawContent[tagname.toUpperCase()])) {
        tags.push(tagname);
      }
      node = node.parentNode;
    } else if (node.nodeType === 11 /*DOCUMENT_FRAGMENT_NODE*/ && node._host) {
      node = node._host;
    } else {
      node = node.parentNode;
    }
  }
  return tags;
}

/**
 * Whether a parser that re-reads our output may parse the content of `node`
 * as foreign (SVG or MathML) content.
 *
 * In foreign content, a parser reads the text of an HTML raw-text element such
 * as `<style>` as markup, so that text has to be escaped. Rather than track
 * where a parser leaves and re-enters foreign content, this conservatively
 * looks for any `svg` or `math` element around `node`, by the name that we
 * serialize, as `fallbackRawContentTags()` does for its tags. A detached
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
  const parentClosingTag = ('</' + parentTag).toLowerCase();
  if (!rawText.toLowerCase().includes(parentClosingTag)) {
    return rawText; // fast path
  }
  // Replace via String.prototype.replace so we don't have to reconcile
  // UTF-16 code-unit offsets (match.index) with code-point indexing
  // (`[...rawText]`). Astral characters (e.g. emoji) before the match
  // would otherwise shift the replacement and leave a real `</tag>`
  // break-out in the output.
  return rawText.replace(
    new RegExp(escapeRegExp(parentClosingTag), 'ig'),
    (m) => '&lt;' + m.slice(1)
  );
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeCommentMarkupChar(c) {
  return c === '<' ? '&lt;' : '&gt;';
}

/**
 * Escapes `<` and `>` in the content of the comment that spans
 * `rawText.slice(start, end)`, and keeps its delimiters.
 */
function escapeCommentMarkup(rawText, start, end) {
  // `<!-->` and `<!--->` are empty comments; any other one ends at `-->`.
  const contentStart = start + 4;
  const contentEnd = end - contentStart < 3 ? contentStart : end - 3;
  const content = rawText.slice(contentStart, contentEnd);
  if (!content.includes('<') && !content.includes('>')) {
    return rawText.slice(start, end); // fast path
  }
  return '<!--' + content.replace(COMMENT_MARKUP_REGEXP, escapeCommentMarkupChar) +
    rawText.slice(contentEnd, end);
}

/**
 * Escapes the text of a fallback raw-content element, such as <noscript>,
 * while it keeps the delimiters of complete HTML comments.
 */
function escapeFallbackRawText(rawText) {
  let commentStart = rawText.indexOf('<!--');
  if (commentStart === -1) {
    return escape(rawText); // fast path
  }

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

    // A complete HTML comment stays a comment if downstream tooling reparses
    // fallback raw text as normal HTML, so keep its delimiters. Its content
    // is escaped: tooling that rewrites tags in the serialized HTML may not
    // skip comments, and a tag in there, or what is inserted next to it, can
    // end the element around the comment.
    result += escapeCommentMarkup(rawText, commentStart, commentEnd);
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
 * `null`. `serializeOne()` passes `null`, to serialize `kid` alone.
 */
function serializeText(kid, parent, run) {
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
    return escapeFallbackRawText(kid.data);
  }
  return escapeFallbackRawText(coalesceTextRun(kid, run));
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
  if (parent._innerHTML) return parent._innerHTML;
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
  while (true) {
    if (kid === null) {
      if (stack.length === 0) return s;
      var frame = stack.pop();
      s = frame.output + serializeOne(frame.kid, frame.parent, s);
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
        stack.push({kid: kid, parent: parent, output: s});
        s = '';
        parent = content;
        kid = content.firstChild;
        continue;
      }
      s += serializeOne(kid, parent, content._innerHTML || '');
    }
    else if (nodeType === 3 /*TEXT_NODE*/ || nodeType === 4 /*CDATA_SECTION_NODE*/) {
      s += serializeText(kid, parent, run);
      if (run.end !== null) {
        kid = run.end;
        run.end = null;
      }
    }
    else {
      s += serializeOne(kid, parent);
    }
    kid = kid.nextSibling;
  }
}

function serializeOne(kid, parent, children) {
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
        var ss = children === undefined ? kid.serialize() : children;
        // If an element can have raw content, this content may
        // potentially require escaping to avoid XSS.
        var upperTag = tagname.toUpperCase();
        if (hasRawContent[upperTag] && !hasRawContentFallback[upperTag] && ss.includes('</')) {
          var escaped = escapeMatchingClosingTag(ss, tagname);
          const fallbackTags = fallbackRawContentTags(parent);
          for (const fallbackTag of fallbackTags) {
            escaped = escapeMatchingClosingTag(escaped, fallbackTag);
          }
          // Read as foreign content, the end tags that this escapes are real
          // ones of nested elements; read as raw text, they would end it. The
          // text in it is escaped already, so escape all of its markup instead.
          ss = escaped !== ss && hasForeignAncestor(kid) ?
            ss.replace(/</g, '&lt;') : escaped;
        }
        // Read as raw text, `<!--<script` puts a <script> in a state where its
        // end tag doesn't end it, so that it swallows the end tags of the
        // foreign elements around it.
        if (upperTag === 'SCRIPT' && ss.includes('<!--') && hasForeignAncestor(kid)) {
          ss = ss.replace(/</g, '&lt;');
        }
        // Serialize children and add end tag for all others
        s += ss;
        s += '</' + tagname + '>';
      }
      break;
    case 3: //TEXT_NODE
    case 4: //CDATA_SECTION_NODE
      s += serializeText(kid, parent, null);
      break;
    case 8: //COMMENT_NODE
      let commentData = escapeClosingCommentTag(kid.data);
      if (commentData.includes('</')) {
        const fallbackTags = fallbackRawContentTags(parent);
        for (const fallbackTag of fallbackTags) {
          commentData = escapeMatchingClosingTag(commentData, fallbackTag);
        }
      }
      s += '<!--' + commentData + '-->';
      break;
    case 7: //PROCESSING_INSTRUCTION_NODE
      let content = escapeProcessingInstructionContent(kid.data);
      if (content.includes('</')) {
        const fallbackTags = fallbackRawContentTags(parent);
        for (const fallbackTag of fallbackTags) {
          content = escapeMatchingClosingTag(content, fallbackTag);
        }
      }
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
