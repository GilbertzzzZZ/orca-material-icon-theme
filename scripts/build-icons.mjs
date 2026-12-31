/**
 * Generates Orca icon theme artifacts (icons/theme.json, icons/files/*.svg,
 * icons/folders/*.svg, and COVERAGE.md) from the pinned material-icon-theme
 * package.
 *
 * Usage:
 *   node scripts/build-icons.mjs          # write generated artifacts in repo
 *   node scripts/build-icons.mjs --check  # fail if committed artifacts drift
 */

import { generateManifest } from 'material-icon-theme';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const require = createRequire(import.meta.url);

// Verified Orca v1.4.327 icon-theme limits & SVG sanitizer allowlists.
export const MAX_MAPPINGS = 512;
export const MAX_UNIQUE_SVGS = 512;
export const MAX_THEME_JSON_BYTES = 64 * 1024;
export const MAX_SVG_BYTES = 64 * 1024;
export const MAX_THEME_SVG_TOTAL_BYTES = 4 * 1024 * 1024;
export const EXTENSION_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9+._-]{0,31}$/;
export const SVG_NS = 'http://www.w3.org/2000/svg';

export const ALLOWED_SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'title',
  'desc',
  'defs',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'stop',
]);

export const ALLOWED_SVG_ATTRS = new Set(
  (
    'id.viewBox.width.height.preserveAspectRatio.version.d.x.y.x1.y1.x2.y2.' +
    'cx.cy.r.rx.ry.fx.fy.fr.points.transform.fill.fill-rule.fill-opacity.' +
    'stroke.stroke-width.stroke-linecap.stroke-linejoin.stroke-miterlimit.' +
    'stroke-dasharray.stroke-dashoffset.stroke-opacity.opacity.color.' +
    'clip-path.clip-rule.mask.offset.stop-color.stop-opacity.' +
    'gradientUnits.gradientTransform.spreadMethod.clipPathUnits.' +
    'maskUnits.maskContentUnits.vector-effect.shape-rendering.style'
  ).split('.'),
);

const SHAPE_TAGS = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
]);

const MONOCHROME_DRAWABLE_TAGS = new Set([
  ...SHAPE_TAGS,
  'text',
  'use',
]);

const NON_RENDERED_CONTAINER_TAGS = new Set([
  'defs',
  'clipPath',
  'mask',
  'symbol',
]);

const PAINT_ATTRS = new Set([
  'fill',
  'stroke',
  'stop-color',
  'color',
]);

const STRIPPABLE_META_ATTRS = new Set([
  'class',
  'xml:space',
  'xmlns:xlink',
  'data-name',
  'data-mit-no-recolor',
  'aria-label',
  'paint-order',
  'image-rendering',
  'text-rendering',
]);

const FORBIDDEN_TAG_RE = /<(script|foreignObject|image|filter|fe\w+|text|tspan|iframe|object|embed|animate\w*|set)\b/i;

const XML_NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** Locale-independent code-unit comparator (immune to LANG / LC_ALL). */
export function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function hasControlChar(value) {
  return [...value].some((ch) => ch.charCodeAt(0) <= 31);
}

function isSafeEntryName(name) {
  return (
    name.length >= 1 &&
    name.length <= 128 &&
    !/[\\/]/.test(name) &&
    !hasControlChar(name)
  );
}

const CSS_PAINT_ATTRS = new Set([
  'style',
  'fill',
  'stroke',
  'stop-color',
  'color',
  'clip-path',
  'mask',
]);

function isValidXml10Char(code) {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

/**
 * Decodes XML 1.0 character references (&#...;, &#x...;) and the 5 predefined
 * entities while rejecting bare "&", unterminated references, unknown named
 * entities, and characters outside the XML 1.0 Char production.
 */
export function decodeXmlEntities(text, label = 'svg') {
  let out = '';
  for (let i = 0; i < text.length;) {
    const ch = text[i];
    if (ch === '&') {
      const semi = text.indexOf(';', i + 1);
      if (semi === -1) {
        throw new Error(`${label}: bare or unterminated "&" reference near "${text.slice(i, i + 16)}"`);
      }
      const body = text.slice(i + 1, semi);
      if (!body) {
        throw new Error(`${label}: empty XML entity "&;"`);
      }
      if (Object.hasOwn(XML_NAMED_ENTITIES, body)) {
        out += XML_NAMED_ENTITIES[body];
      } else if (body.startsWith('#x') || body.startsWith('#X')) {
        const hex = body.slice(2);
        if (!/^[0-9a-fA-F]+$/.test(hex)) {
          throw new Error(`${label}: malformed hex XML entity "&${body};"`);
        }
        const code = Number.parseInt(hex, 16);
        if (!Number.isInteger(code) || !isValidXml10Char(code)) {
          throw new Error(`${label}: invalid XML 1.0 character entity "&${body};"`);
        }
        out += String.fromCodePoint(code);
      } else if (body.startsWith('#')) {
        const dec = body.slice(1);
        if (!/^[0-9]+$/.test(dec)) {
          throw new Error(`${label}: malformed decimal XML entity "&${body};"`);
        }
        const code = Number.parseInt(dec, 10);
        if (!Number.isInteger(code) || !isValidXml10Char(code)) {
          throw new Error(`${label}: invalid XML 1.0 character entity "&${body};"`);
        }
        out += String.fromCodePoint(code);
      } else {
        throw new Error(`${label}: unsupported XML entity "&${body};"`);
      }
      i = semi + 1;
      continue;
    }
    const code = text.codePointAt(i);
    if (!isValidXml10Char(code)) {
      throw new Error(`${label}: invalid XML 1.0 character U+${code.toString(16).toUpperCase()}`);
    }
    out += String.fromCodePoint(code);
    i += code > 0xffff ? 2 : 1;
  }
  return out;
}

function parseAttributesStrict(attrString, label) {
  const attrs = [];
  const seen = new Set();
  let pos = 0;
  const len = attrString.length;
  while (pos < len) {
    while (pos < len && /\s/.test(attrString[pos])) pos += 1;
    if (pos >= len) break;
    const nameStart = pos;
    while (pos < len && /[^\s=/>"'<]/.test(attrString[pos])) pos += 1;
    const name = attrString.slice(nameStart, pos);
    if (!name || !/^[A-Za-z_][\w:.-]*$/.test(name)) {
      throw new Error(`${label}: malformed attribute name near "${attrString.slice(nameStart, nameStart + 20)}"`);
    }
    while (pos < len && /\s/.test(attrString[pos])) pos += 1;
    if (attrString[pos] !== '=') {
      throw new Error(`${label}: missing "=" for attribute "${name}"`);
    }
    pos += 1;
    while (pos < len && /\s/.test(attrString[pos])) pos += 1;
    const quote = attrString[pos];
    if (quote !== '"' && quote !== "'") {
      throw new Error(`${label}: unquoted value for attribute "${name}"`);
    }
    pos += 1;
    const valStart = pos;
    while (pos < len && attrString[pos] !== quote) {
      if (attrString[pos] === '<') {
        throw new Error(`${label}: unescaped "<" in attribute "${name}"`);
      }
      pos += 1;
    }
    if (pos >= len) {
      throw new Error(`${label}: unterminated quote for attribute "${name}"`);
    }
    const value = attrString.slice(valStart, pos);
    pos += 1;
    if (seen.has(name)) {
      throw new Error(`${label}: duplicate attribute "${name}"`);
    }
    seen.add(name);
    attrs.push({ name, value });
  }
  return attrs;
}

function parseAttributes(attrString) {
  const attrs = [];
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(attrString)) !== null) {
    attrs.push({ name: match[1], value: match[2] ?? match[3] ?? '' });
  }
  return attrs;
}

function formatAttributes(attrs) {
  if (attrs.length === 0) return '';
  return attrs.map(({ name, value }) => ` ${name}="${value}"`).join('');
}

function attrMapFromList(attrs) {
  const map = new Map();
  for (const { name, value } of attrs) map.set(name, value);
  return map;
}

/**
 * Validates that an SVG document is well-formed DTD-free XML, adheres strictly
 * to Orca's element and attribute allowlists after entity decoding, has unique
 * element IDs, valid internal url(#id) refs, root xmlns + numeric viewBox, and
 * at least one drawable shape.
 */
export function validateSvgXmlStructure(svg, label = 'svg') {
  const byteLength = Buffer.byteLength(svg, 'utf8');
  if (byteLength === 0) {
    throw new Error(`${label}: empty SVG`);
  }
  if (byteLength > MAX_SVG_BYTES) {
    throw new Error(`${label}: SVG exceeds ${MAX_SVG_BYTES} bytes (${byteLength})`);
  }
  if (/<!(?:DOCTYPE|ENTITY|\[CDATA\[)/i.test(svg)) {
    throw new Error(`${label}: DOCTYPE/ENTITY/CDATA declarations are forbidden`);
  }
  if (/<!--/.test(svg)) {
    throw new Error(`${label}: XML comments must be stripped`);
  }
  if (/<\?/.test(svg)) {
    throw new Error(`${label}: XML processing instructions must be stripped`);
  }

  const stack = [];
  const definedIds = new Set();
  const referencedIds = [];
  let rootCount = 0;
  let shapeCount = 0;
  let pos = 0;
  const len = svg.length;

  while (pos < len) {
    const lt = svg.indexOf('<', pos);
    if (lt === -1) {
      const trailing = svg.slice(pos).trim();
      if (trailing.length > 0) {
        throw new Error(`${label}: unexpected trailing text "${trailing.slice(0, 30)}"`);
      }
      break;
    }

    const textBefore = svg.slice(pos, lt);
    if (textBefore.includes(']]>')) {
      throw new Error(`${label}: forbidden "]]>" sequence in text content`);
    }
    if (stack.length === 0 && textBefore.trim().length > 0) {
      throw new Error(`${label}: unexpected text outside root element`);
    }
    if (textBefore.trim().length > 0) {
      const parent = stack[stack.length - 1];
      if (parent !== 'title' && parent !== 'desc') {
        throw new Error(`${label}: unexpected text inside <${parent}>`);
      }
      decodeXmlEntities(textBefore, label);
    }

    // Find tag end outside quoted attribute values.
    let i = lt + 1;
    let inQuote = null;
    while (i < len) {
      const ch = svg[i];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '<') {
        throw new Error(`${label}: unclosed tag before "<" at offset ${i}`);
      } else if (ch === '>') {
        break;
      }
      i += 1;
    }
    if (i >= len || svg[i] !== '>') {
      throw new Error(`${label}: unterminated tag starting at offset ${lt}`);
    }

    const rawTag = svg.slice(lt + 1, i);
    pos = i + 1;

    if (rawTag.startsWith('!') || rawTag.startsWith('?')) {
      throw new Error(`${label}: forbidden XML construct <${rawTag.slice(0, 20)}>`);
    }

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim();
      if (!/^[A-Za-z_][\w:.-]*$/.test(closeName)) {
        throw new Error(`${label}: malformed closing tag </${closeName}>`);
      }
      if (stack.length === 0) {
        throw new Error(`${label}: unexpected closing tag </${closeName}>`);
      }
      const expected = stack.pop();
      if (expected !== closeName) {
        throw new Error(`${label}: mismatched closing tag </${closeName}>, expected </${expected}>`);
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const tagBody = selfClosing ? rawTag.slice(0, -1) : rawTag;
    const nameMatch = tagBody.match(/^([A-Za-z_][\w:.-]*)(?:\s+([\s\S]*))?$/);
    if (!nameMatch) {
      throw new Error(`${label}: malformed opening tag <${rawTag.slice(0, 30)}>`);
    }
    const tagName = nameMatch[1];
    const attrString = nameMatch[2] ?? '';

    if (!ALLOWED_SVG_TAGS.has(tagName)) {
      throw new Error(`${label}: disallowed SVG element <${tagName}>`);
    }

    const isRoot = stack.length === 0;
    if (isRoot) {
      rootCount += 1;
      if (rootCount > 1) {
        throw new Error(`${label}: multiple root elements are forbidden`);
      }
      if (tagName !== 'svg') {
        throw new Error(`${label}: root element must be <svg>, got <${tagName}>`);
      }
    }

    if (SHAPE_TAGS.has(tagName)) {
      shapeCount += 1;
    }

    const attrs = parseAttributesStrict(attrString, label);
    let rootXmlns = null;
    let rootViewBox = null;

    for (const { name, value } of attrs) {
      if (/^on/i.test(name)) {
        throw new Error(`${label}: event handler attribute "${name}" is forbidden`);
      }
      if (tagName === 'svg' && name === 'xmlns') {
        const decodedNs = decodeXmlEntities(value, label);
        if (decodedNs !== SVG_NS) {
          throw new Error(`${label}: unexpected xmlns "${decodedNs}"`);
        }
        if (isRoot) rootXmlns = decodedNs;
        continue;
      }
      if (!ALLOWED_SVG_ATTRS.has(name)) {
        throw new Error(`${label}: disallowed SVG attribute "${name}" on <${tagName}>`);
      }

      const decodedValue = decodeXmlEntities(value, label);
      if (CSS_PAINT_ATTRS.has(name) && decodedValue.includes('\\')) {
        throw new Error(`${label}: CSS backslash escape in attribute "${name}" is forbidden`);
      }
      if (/javascript:|expression\s*\(|https?:|data:|[<>]/i.test(decodedValue)) {
        throw new Error(`${label}: unsafe value in attribute "${name}"`);
      }
      for (const um of decodedValue.matchAll(/url\s*\(([^)]*)\)/gi)) {
        const target = um[1].trim();
        if (!/^#[A-Za-z_][\w.-]*$/.test(target)) {
          throw new Error(`${label}: forbidden url() reference "${um[0]}"`);
        }
        referencedIds.push(target.slice(1));
      }
      if (name === 'id') {
        if (!decodedValue) {
          throw new Error(`${label}: empty id attribute on <${tagName}>`);
        }
        if (definedIds.has(decodedValue)) {
          throw new Error(`${label}: duplicate id "${decodedValue}"`);
        }
        definedIds.add(decodedValue);
      }
      if (isRoot && name === 'viewBox') {
        rootViewBox = decodedValue;
      }
    }

    if (isRoot) {
      if (rootXmlns !== SVG_NS) {
        throw new Error(`${label}: root <svg> missing xmlns="${SVG_NS}"`);
      }
      if (!rootViewBox) {
        throw new Error(`${label}: root <svg> missing viewBox`);
      }
      const vbParts = rootViewBox.trim().split(/[\s,]+/).map(Number);
      if (vbParts.length !== 4 || !vbParts.every(Number.isFinite) || vbParts[2] <= 0 || vbParts[3] <= 0) {
        throw new Error(`${label}: invalid viewBox "${rootViewBox}"`);
      }
    }

    if (!selfClosing) {
      stack.push(tagName);
    }
  }

  if (stack.length > 0) {
    throw new Error(`${label}: unclosed tag(s): ${stack.join(', ')}`);
  }
  if (rootCount !== 1) {
    throw new Error(`${label}: expected exactly one root <svg> element`);
  }
  if (shapeCount === 0) {
    throw new Error(`${label}: SVG contains no drawable shapes`);
  }
  for (const id of referencedIds) {
    if (!definedIds.has(id)) {
      throw new Error(`${label}: unresolved url(#${id}) reference`);
    }
  }
}

function walkSvgTags(svg, visitor) {
  const stack = [];
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>/g;
  let match;
  while ((match = tagRe.exec(svg)) !== null) {
    const [, closing, tag, rawAttrs = '', slash] = match;
    if (closing === '/') {
      while (stack.length > 0) {
        const popped = stack.pop();
        if (popped.tag === tag) break;
      }
      continue;
    }

    const parent = stack[stack.length - 1];
    const attrs = parseAttributes(rawAttrs);
    const inNonRendered =
      (parent?.inNonRendered ?? false) || NON_RENDERED_CONTAINER_TAGS.has(tag);
    const styleFillMatch = attrs
      .find((a) => a.name.toLowerCase() === 'style')
      ?.value.match(/(?:^|;)\s*fill\s*:\s*([^;]+)/i);
    const hasOwnFill =
      attrs.some((a) => a.name.toLowerCase() === 'fill') || Boolean(styleFillMatch);
    const hasFill = (parent?.hasFill ?? false) || hasOwnFill;

    visitor({ tag, attrs, hasFill, inNonRendered });

    if (slash !== '/') {
      stack.push({ tag, hasFill, inNonRendered });
    }
  }
}

/**
 * Mirrors Orca v1.4.327's renderer monochrome predicate (u_() / l_()):
 * returns true when the only non-"none" paint value across attributes and
 * inline style declarations is "currentColor" and every drawable shape outside
 * defs/clipPath/mask/symbol has a fill on itself or an ancestor.
 */
export function isOrcaMonochromeSvg(svg) {
  const colors = new Set();
  let hasUnfilledShape = false;

  walkSvgTags(svg, ({ tag, attrs, hasFill, inNonRendered }) => {
    for (const { name, value } of attrs) {
      const lowerName = name.toLowerCase();
      if (PAINT_ATTRS.has(lowerName)) {
        const decoded = decodeXmlEntities(value, 'monochrome').trim().toLowerCase();
        if (decoded && decoded !== 'none') colors.add(decoded);
      } else if (lowerName === 'style') {
        const decodedStyle = decodeXmlEntities(value, 'monochrome');
        for (const sm of decodedStyle.matchAll(/(?:^|;)\s*(fill|stroke|stop-color|color)\s*:\s*([^;]+)/gi)) {
          const paint = sm[2].trim().toLowerCase();
          if (paint && paint !== 'none') colors.add(paint);
        }
      }
    }

    if (MONOCHROME_DRAWABLE_TAGS.has(tag) && !inNonRendered && !hasFill) {
      hasUnfilledShape = true;
    }
  });

  return colors.size === 1 && colors.has('currentcolor') && !hasUnfilledShape;
}

function extractSingleSolidFill(svg) {
  if (/<(?:linear|radial)Gradient\b|\b(?:style|stroke|stop-color)\s*=|url\s*\(/i.test(svg)) {
    return null;
  }

  const fills = new Set();
  let shapeCount = 0;
  let hasUnfilledShape = false;

  walkSvgTags(svg, ({ tag, attrs, hasFill, inNonRendered }) => {
    for (const { name, value } of attrs) {
      if (name.toLowerCase() !== 'fill') continue;
      const paint = decodeXmlEntities(value, 'monochrome').trim().toLowerCase();
      if (paint && paint !== 'none') fills.add(paint);
    }
    if (MONOCHROME_DRAWABLE_TAGS.has(tag) && !inNonRendered) {
      shapeCount += 1;
      if (!hasFill) hasUnfilledShape = true;
    }
  });

  if (shapeCount === 0 || hasUnfilledShape || fills.size !== 1) return null;
  const [color] = [...fills];
  return /^#[0-9a-f]{3,8}$/i.test(color) ? color : null;
}

/**
 * Converts a single-solid-fill SVG pair whose dark and light upstream variants
 * differ into a single currentColor SVG so Orca automatically adapts it across
 * dark and light UI themes.
 */
export function adaptMonochromeSvg(darkSvg, lightSvg, label = 'svg') {
  const darkColor = extractSingleSolidFill(darkSvg);
  const lightColor = extractSingleSolidFill(lightSvg);
  if (darkColor && lightColor && darkColor !== lightColor) {
    const adapted = darkSvg.replace(
      /(\sfill\s*=\s*)(["'])([^"']+)\2/gi,
      (match, prefix, _quote, value) =>
        value.trim().toLowerCase() === darkColor ? `${prefix}"currentColor"` : match,
    );
    validateSvgXmlStructure(adapted, label);
    if (!isOrcaMonochromeSvg(adapted)) {
      throw new Error(`${label}: adapted currentColor SVG failed monochrome check`);
    }
    return { svg: adapted, monochrome: true };
  }
  return { svg: darkSvg, monochrome: false };
}

function inlineStyleRules(svg) {
  const orderedRules = [];
  const withoutStyle = svg.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css) => {
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const decl = body.trim().replace(/;?$/, ';');
      for (const selector of selectors.split(',')) {
        const trimmed = selector.trim();
        const classMatch = trimmed.match(/^\.([\w-]+)$/);
        if (!classMatch) {
          throw new Error(`Unsupported CSS selector in SVG <style>: ${trimmed}`);
        }
        orderedRules.push({ className: classMatch[1], decl });
      }
    }
    return '';
  });
  if (orderedRules.length === 0) return withoutStyle;

  return withoutStyle.replace(/<([\w:-]+)((?:\s+[^<>]*?)?)(\/?)>/g, (full, tag, rawAttrs, slash) => {
    if (tag.startsWith('/') || tag.startsWith('!') || tag.startsWith('?')) return full;
    const attrs = parseAttributes(rawAttrs);
    const classEntry = attrs.find((a) => a.name === 'class');
    if (!classEntry) return full;
    const elementClasses = new Set(classEntry.value.split(/\s+/).filter(Boolean));
    // Apply matched class rules in stylesheet declaration order (CSS cascade).
    const declarations = orderedRules
      .filter((rule) => elementClasses.has(rule.className))
      .map((rule) => rule.decl)
      .join('');
    const styleEntry = attrs.find((a) => a.name === 'style');
    const kept = attrs.filter((a) => a.name !== 'class' && a.name !== 'style');
    const mergedStyle = `${declarations}${styleEntry ? styleEntry.value.trim() : ''}`;
    if (mergedStyle) kept.push({ name: 'style', value: mergedStyle });
    return `<${tag}${formatAttributes(kept)}${slash}>`;
  });
}

function stripChildIds(fragment) {
  return fragment.replace(/\s+id\s*=\s*(?:"[^"]*"|'[^']*')/g, '');
}

function flattenGradientHrefs(svg, label) {
  const gradients = new Map();
  const gradRe = /<(linearGradient|radialGradient)\b([^<>]*?)(?:\s*\/>|>([\s\S]*?)<\/\1>)/gi;
  let match;
  while ((match = gradRe.exec(svg)) !== null) {
    const [, tag, rawAttrs = '', body = ''] = match;
    const attrs = parseAttributes(rawAttrs);
    const id = attrs.find((a) => a.name === 'id')?.value;
    if (id) gradients.set(id, { tag, attrs, body });
  }

  const resolveGradient = (tag, rawAttrs, body, seen = new Set()) => {
    const attrs = parseAttributes(rawAttrs);
    const hrefEntry = attrs.find((a) => a.name === 'xlink:href' || a.name === 'href');
    if (!hrefEntry) return null;
    if (!hrefEntry.value.startsWith('#')) {
      throw new Error(`${label}: external gradient href is forbidden: ${hrefEntry.value}`);
    }
    const targetId = hrefEntry.value.slice(1);
    if (seen.has(targetId)) {
      throw new Error(`${label}: cyclic gradient href #${targetId}`);
    }
    const parent = gradients.get(targetId);
    if (!parent) {
      throw new Error(`${label}: unresolved gradient href #${targetId}`);
    }
    const nextSeen = new Set(seen);
    nextSeen.add(targetId);
    const resolvedParent = resolveGradient(
      parent.tag,
      formatAttributes(parent.attrs),
      parent.body,
      nextSeen,
    );
    const parentBody = resolvedParent ? resolvedParent.body : parent.body;
    const parentAttrs = resolvedParent ? resolvedParent.attrs : parent.attrs;

    const mergedMap = attrMapFromList(parentAttrs);
    mergedMap.delete('id');
    mergedMap.delete('xlink:href');
    mergedMap.delete('href');
    const keptChild = attrs.filter((a) => a.name !== 'xlink:href' && a.name !== 'href');
    for (const { name, value } of keptChild) mergedMap.set(name, value);
    // Strip IDs on inherited stops so duplicating them never creates duplicate IDs.
    const mergedBody = body.trim() ? body : stripChildIds(parentBody);
    return {
      attrs: [...mergedMap.entries()].map(([name, value]) => ({ name, value })),
      body: mergedBody,
    };
  };

  return svg.replace(gradRe, (full, tag, rawAttrs = '', body = '') => {
    const resolved = resolveGradient(tag, rawAttrs, body);
    if (!resolved) return full;
    return `<${tag}${formatAttributes(resolved.attrs)}>${resolved.body}</${tag}>`;
  });
}

function inlineUseElements(svg, label) {
  if (!/<use\b/i.test(svg)) return svg;
  const defsElements = new Map();
  const defsRe = /<defs\b[^>]*>([\s\S]*?)<\/defs>/gi;
  const defItemRe = /<(path|rect|circle|ellipse|line|polyline|polygon|g)\b([^>]*?)\s*(\/?)>/gi;

  svg.replace(defsRe, (_, defsInner) => {
    let m;
    while ((m = defItemRe.exec(defsInner)) !== null) {
      const [, tag, rawAttrs, slash] = m;
      if (slash !== '/') continue;
      const attrs = parseAttributes(rawAttrs);
      const id = attrs.find((a) => a.name === 'id')?.value;
      if (id) defsElements.set(id, { tag, attrs });
    }
    return '';
  });

  const usedIds = new Set();
  const replaced = svg.replace(/<use\b([^>]*?)\/?>(?:<\/use>)?/gi, (_, rawAttrs) => {
    const attrs = parseAttributes(rawAttrs);
    const hrefEntry = attrs.find((a) => a.name === 'xlink:href' || a.name === 'href');
    if (!hrefEntry || !hrefEntry.value.startsWith('#')) {
      throw new Error(`${label}: unsupported <use> href: ${hrefEntry?.value ?? '(missing)'}`);
    }
    const targetId = hrefEntry.value.slice(1);
    const target = defsElements.get(targetId);
    if (!target) {
      throw new Error(`${label}: unresolved <use> target #${targetId}`);
    }
    usedIds.add(targetId);
    const x = attrs.find((a) => a.name === 'x')?.value;
    const y = attrs.find((a) => a.name === 'y')?.value;
    const wrapperAttrs = attrs.filter(
      (a) => a.name !== 'xlink:href' && a.name !== 'href' && a.name !== 'x' && a.name !== 'y',
    );
    if (x !== undefined || y !== undefined) {
      // Per SVG spec, x/y on <use> post-multiplies a translate(x, y) after <use>'s transform.
      const existing = wrapperAttrs.find((a) => a.name === 'transform');
      const shift = `translate(${x ?? '0'} ${y ?? '0'})`;
      if (existing) existing.value = `${existing.value} ${shift}`;
      else wrapperAttrs.push({ name: 'transform', value: shift });
    }
    const innerAttrs = target.attrs.filter((a) => a.name !== 'id');
    const innerTag = `<${target.tag}${formatAttributes(innerAttrs)}/>`;
    return wrapperAttrs.length > 0
      ? `<g${formatAttributes(wrapperAttrs)}>${innerTag}</g>`
      : innerTag;
  });

  let cleaned = replaced;
  for (const id of usedIds) {
    const stillReferenced =
      cleaned.includes(`url(#${id})`) ||
      new RegExp(`href="#${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(cleaned);
    if (stillReferenced) continue;
    cleaned = cleaned.replace(defsRe, (fullDefs, defsInner) => {
      const nextInner = defsInner.replace(defItemRe, (item, _tag, rawAttrs, slash) => {
        if (slash !== '/') return item;
        const attrs = parseAttributes(rawAttrs);
        return attrs.find((a) => a.name === 'id')?.value === id ? '' : item;
      });
      return nextInner.trim() ? `<defs>${nextInner}</defs>` : '';
    });
  }
  return cleaned;
}

export function sanitizeSvg(rawSvg, label) {
  let svg = rawSvg.replace(/^\uFEFF/, '').trim();
  if (/<!(?:DOCTYPE|ENTITY|\[CDATA\[)/i.test(svg)) {
    throw new Error(`${label}: DOCTYPE/ENTITY/CDATA declarations are forbidden`);
  }
  if (FORBIDDEN_TAG_RE.test(svg)) {
    const bad = svg.match(FORBIDDEN_TAG_RE)?.[1];
    throw new Error(`${label}: forbidden SVG element <${bad}>`);
  }

  svg = svg
    .replace(/^<\?xml[^>]*\?>\s*/i, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<metadata\b[\s\S]*?<\/metadata>/gi, '')
    .replace(/<sodipodi:namedview\b[\s\S]*?(?:\/>|<\/sodipodi:namedview>)/gi, '');

  svg = inlineStyleRules(svg);
  svg = flattenGradientHrefs(svg, label);
  svg = inlineUseElements(svg, label);

  // Strip disallowed metadata attributes on remaining tags.
  let seenRootSvg = false;
  svg = svg.replace(/<(\/?)([\w:-]+)([^<>]*?)(\/?)>/g, (full, closing, tag, rawAttrs, slash) => {
    if (closing === '/') {
      return `</${tag}>`;
    }
    const attrs = parseAttributesStrict(rawAttrs, label);
    const kept = [];
    const isRootSvg = tag === 'svg' && !seenRootSvg;
    if (isRootSvg) seenRootSvg = true;
    for (const { name, value } of attrs) {
      if (/^on/i.test(name)) {
        throw new Error(`${label}: event handler attribute "${name}" is forbidden`);
      }
      if (/^(?:sodipodi|inkscape):/i.test(name) || STRIPPABLE_META_ATTRS.has(name)) {
        continue;
      }
      kept.push({ name, value });
    }
    if (isRootSvg && !kept.some((a) => a.name === 'xmlns')) {
      kept.unshift({ name: 'xmlns', value: SVG_NS });
    }
    return `<${tag}${formatAttributes(kept)}${slash}>`;
  });

  // Derive viewBox from root width/height only if missing.
  const rootMatch = svg.match(/^<svg\b([^>]*)>/);
  if (!rootMatch) {
    throw new Error(`${label}: document does not start with <svg>`);
  }
  const rootAttrs = parseAttributesStrict(rootMatch[1], label);
  if (!rootAttrs.some((a) => a.name === 'xmlns')) {
    rootAttrs.unshift({ name: 'xmlns', value: SVG_NS });
  }
  if (!rootAttrs.some((a) => a.name === 'viewBox')) {
    const w = Number.parseFloat(rootAttrs.find((a) => a.name === 'width')?.value ?? '');
    const h = Number.parseFloat(rootAttrs.find((a) => a.name === 'height')?.value ?? '');
    if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
      rootAttrs.push({ name: 'viewBox', value: `0 0 ${w} ${h}` });
    } else {
      throw new Error(`${label}: missing valid viewBox`);
    }
  }
  svg = svg.replace(/^<svg\b[^>]*>/, `<svg${formatAttributes(rootAttrs)}>`);

  const normalized = svg.trim() + '\n';
  validateSvgXmlStructure(normalized, label);
  return normalized;
}

function lowercaseMap(source) {
  const out = Object.create(null);
  for (const [rawKey, value] of Object.entries(source ?? {})) {
    const key = rawKey.toLowerCase();
    if (!Object.hasOwn(out, key)) out[key] = value;
  }
  return out;
}

function buildCandidates(manifest, priority) {
  const extDark = lowercaseMap(manifest.fileExtensions);
  const extLight = lowercaseMap(manifest.light?.fileExtensions);
  const nameDark = lowercaseMap(manifest.fileNames);
  const nameLight = lowercaseMap(manifest.light?.fileNames);
  const folderDark = lowercaseMap(manifest.folderNames);
  const folderOpenDark = lowercaseMap(manifest.folderNamesExpanded);
  const folderLight = lowercaseMap(manifest.light?.folderNames);
  const folderOpenLight = lowercaseMap(manifest.light?.folderNamesExpanded);

  for (const [ext, icon] of Object.entries(priority.customExtensions ?? {})) {
    const key = ext.toLowerCase();
    if (!manifest.iconDefinitions?.[icon]?.iconPath) {
      throw new Error(`customExtensions.${ext}: upstream icon "${icon}" not found`);
    }
    extDark[key] = icon;
  }

  const resolveLightIcon = (darkKey, lightTable, key) => {
    const fromTable = Object.hasOwn(lightTable, key) ? lightTable[key] : undefined;
    if (fromTable && manifest.iconDefinitions?.[fromTable]?.iconPath) return fromTable;
    const fallback = `${darkKey}_light`;
    if (manifest.iconDefinitions?.[fallback]?.iconPath) return fallback;
    return darkKey;
  };

  const unique = new Map();
  let filteredIncompatibleCount = 0;

  for (const [key, icon] of Object.entries(extDark)) {
    if (!EXTENSION_KEY_RE.test(key)) {
      filteredIncompatibleCount += 1;
      continue;
    }
    if (!manifest.iconDefinitions?.[icon]?.iconPath) continue;
    const lightIcon = resolveLightIcon(icon, extLight, key);
    unique.set(`ext:${key}`, { kind: 'ext', key, icon, lightIcon, cost: 1 });
  }

  for (const [key, icon] of Object.entries(nameDark)) {
    if (!isSafeEntryName(key)) {
      filteredIncompatibleCount += 1;
      continue;
    }
    if (!manifest.iconDefinitions?.[icon]?.iconPath) continue;
    const lightIcon = resolveLightIcon(icon, nameLight, key);
    unique.set(`name:${key}`, { kind: 'name', key, icon, lightIcon, cost: 1 });
  }

  // Strictly pair closed + expanded folder entries (cost = 2 slots).
  for (const [key, closedIcon] of Object.entries(folderDark)) {
    if (!isSafeEntryName(key)) {
      filteredIncompatibleCount += 1;
      continue;
    }
    const openIcon = Object.hasOwn(folderOpenDark, key) ? folderOpenDark[key] : undefined;
    if (!openIcon) continue;
    if (!manifest.iconDefinitions?.[closedIcon]?.iconPath) continue;
    if (!manifest.iconDefinitions?.[openIcon]?.iconPath) continue;
    const closedLight = resolveLightIcon(closedIcon, folderLight, key);
    const openLight = resolveLightIcon(openIcon, folderOpenLight, key);
    unique.set(`folder:${key}`, {
      kind: 'folder',
      key,
      icon: closedIcon,
      openIcon,
      lightIcon: closedLight,
      openLightIcon: openLight,
      cost: 2,
    });
  }

  return { unique, filteredIncompatibleCount };
}

function selectMappings(unique, priority) {
  const budget = MAX_MAPPINGS - 3; // Reserve file, folder, folder-open slots.
  const selected = new Map();
  let used = 0;

  const tryTake = (id) => {
    if (selected.has(id)) return true;
    const candidate = unique.get(id);
    if (!candidate) return false;
    if (used + candidate.cost > budget) return false;
    selected.set(id, candidate);
    used += candidate.cost;
    return true;
  };

  for (const id of priority.essentials) {
    const normalizedId = id.toLowerCase();
    if (!unique.has(normalizedId)) {
      throw new Error(`priority.json essential "${id}" is not available in upstream manifest`);
    }
    tryTake(normalizedId);
  }

  // First pass: cover as many distinct file/extension icons as possible (cost 1).
  const byIcon = new Map();
  for (const candidate of unique.values()) {
    if (candidate.kind === 'folder') continue;
    if (!byIcon.has(candidate.icon)) byIcon.set(candidate.icon, []);
    byIcon.get(candidate.icon).push(candidate);
  }
  const sortedGroups = [...byIcon.entries()]
    .sort((a, b) => compareAscii(a[0], b[0]))
    .map(([icon, group]) => [
      icon,
      [...group].sort((a, b) => compareAscii(a.key, b.key) || compareAscii(a.kind, b.kind)),
    ]);

  const shownFileIcons = new Set(
    [...selected.values()].filter((c) => c.kind !== 'folder').map((c) => c.icon),
  );
  for (const [icon, sorted] of sortedGroups) {
    if (used >= budget) break;
    if (shownFileIcons.has(icon)) continue;
    if (tryTake(`${sorted[0].kind}:${sorted[0].key}`)) {
      shownFileIcons.add(icon);
    }
  }

  // Second pass: fill remaining budget round-robin across file/extension groups.
  for (let round = 0; used < budget; round += 1) {
    let added = false;
    for (const [, sorted] of sortedGroups) {
      if (used >= budget) break;
      if (sorted.length <= round) continue;
      const item = sorted[round];
      if (tryTake(`${item.kind}:${item.key}`)) added = true;
    }
    if (!added) break;
  }

  return { selected, usedSlots: used + 3 };
}

function generateArtifacts(outDir) {
  const pkgPath = require.resolve('material-icon-theme/package.json');
  const iconsSrcDir = join(dirname(pkgPath), 'icons');
  const upstreamPkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const lock = JSON.parse(readFileSync(join(rootDir, 'package-lock.json'), 'utf8'));
  const lockedMeta = lock.packages?.['node_modules/material-icon-theme'] ?? {};
  const priority = JSON.parse(readFileSync(join(rootDir, 'scripts/priority.json'), 'utf8'));
  const manifest = generateManifest();

  const { unique, filteredIncompatibleCount } = buildCandidates(manifest, priority);
  const { selected, usedSlots } = selectMappings(unique, priority);

  const svgCache = new Map();
  const writtenFiles = new Map(); // relPath -> sanitized svg text
  const monochromeIcons = new Set();

  const readUpstreamSvg = (iconKey) => {
    if (svgCache.has(iconKey)) return svgCache.get(iconKey);
    const def = manifest.iconDefinitions?.[iconKey];
    if (!def?.iconPath) throw new Error(`Missing iconDefinition for "${iconKey}"`);
    const fileName = def.iconPath.split('/').pop();
    const fullPath = join(iconsSrcDir, fileName);
    if (!existsSync(fullPath)) throw new Error(`Missing upstream SVG file: ${fileName}`);
    const sanitized = sanitizeSvg(readFileSync(fullPath, 'utf8'), fileName);
    svgCache.set(iconKey, sanitized);
    return sanitized;
  };

  const resolveSingleIcon = (darkKey, lightKey, bucket) => {
    const darkSvg = readUpstreamSvg(darkKey);
    let outputSvg = darkSvg;
    let monochrome = false;

    if (lightKey && lightKey !== darkKey && manifest.iconDefinitions?.[lightKey]?.iconPath) {
      const lightSvg = readUpstreamSvg(lightKey);
      const adapted = adaptMonochromeSvg(darkSvg, lightSvg, darkKey);
      outputSvg = adapted.svg;
      monochrome = adapted.monochrome;
    }

    const safeStem = darkKey.toLowerCase().replace(/[^a-z0-9._-]/g, '-');
    const relPath = `icons/${bucket}/${safeStem}.svg`;
    writtenFiles.set(relPath, outputSvg);
    if (monochrome) monochromeIcons.add(relPath);
    return { path: relPath, monochrome };
  };

  const defaultFile = resolveSingleIcon(manifest.file ?? 'file', `${manifest.file ?? 'file'}_light`, 'files');
  const defaultFolder = resolveSingleIcon(manifest.folder ?? 'folder', `${manifest.folder ?? 'folder'}_light`, 'folders');
  const defaultFolderOpen = resolveSingleIcon(
    manifest.folderExpanded ?? 'folder-open',
    `${manifest.folderExpanded ?? 'folder-open'}_light`,
    'folders',
  );

  const theme = {
    schemaVersion: 1,
    icons: {
      file: defaultFile.path,
      folder: defaultFolder.path,
      'folder-open': defaultFolderOpen.path,
    },
    fileNames: {},
    fileExtensions: {},
    folderNames: {},
    folderNamesExpanded: {},
  };

  const sortedEntries = [...selected.values()].sort(
    (a, b) => compareAscii(a.key, b.key) || compareAscii(a.kind, b.kind),
  );
  for (const item of sortedEntries) {
    if (item.kind === 'ext') {
      const resolved = resolveSingleIcon(item.icon, item.lightIcon, 'files');
      theme.fileExtensions[item.key] = resolved.path;
    } else if (item.kind === 'name') {
      const resolved = resolveSingleIcon(item.icon, item.lightIcon, 'files');
      theme.fileNames[item.key] = resolved.path;
    } else if (item.kind === 'folder') {
      const closed = resolveSingleIcon(item.icon, item.lightIcon, 'folders');
      const open = resolveSingleIcon(item.openIcon, item.openLightIcon, 'folders');
      theme.folderNames[item.key] = closed.path;
      theme.folderNamesExpanded[item.key] = open.path;
    }
  }

  const countRefs = (t) => [
    ...Object.values(t.icons),
    ...Object.values(t.fileNames),
    ...Object.values(t.fileExtensions),
    ...Object.values(t.folderNames),
    ...Object.values(t.folderNamesExpanded),
  ];

  const outputs = new Map();
  const themeName = 'icons/theme.json';
  const json = JSON.stringify(theme, null, 2) + '\n';
  const jsonBytes = Buffer.byteLength(json, 'utf8');
  const refs = countRefs(theme);
  const uniqueRefs = [...new Set(refs)];
  const totalSvgBytes = uniqueRefs.reduce(
    (sum, ref) => sum + Buffer.byteLength(writtenFiles.get(ref), 'utf8'),
    0,
  );
  if (jsonBytes > MAX_THEME_JSON_BYTES) {
    throw new Error(`${themeName} exceeds ${MAX_THEME_JSON_BYTES} bytes (${jsonBytes})`);
  }
  if (refs.length > MAX_MAPPINGS) {
    throw new Error(`${themeName} exceeds ${MAX_MAPPINGS} mappings (${refs.length})`);
  }
  if (uniqueRefs.length > MAX_UNIQUE_SVGS) {
    throw new Error(`${themeName} exceeds ${MAX_UNIQUE_SVGS} unique SVGs (${uniqueRefs.length})`);
  }
  if (totalSvgBytes > MAX_THEME_SVG_TOTAL_BYTES) {
    throw new Error(`${themeName} SVGs exceed ${MAX_THEME_SVG_TOTAL_BYTES} bytes (${totalSvgBytes})`);
  }
  outputs.set(themeName, json);

  for (const [relPath, svg] of writtenFiles.entries()) {
    outputs.set(relPath, svg);
  }

  const folderCount = Object.keys(theme.folderNames).length;
  const extCount = Object.keys(theme.fileExtensions).length;
  const nameCount = Object.keys(theme.fileNames).length;
  const uniqueCount = uniqueRefs.length;
  const monochromeList = [...monochromeIcons].sort(compareAscii);
  const omitted = [...unique.values()]
    .filter((c) => !selected.has(`${c.kind}:${c.key}`))
    .sort((a, b) => compareAscii(a.kind, b.kind) || compareAscii(a.key, b.key));
  const kindLabel = { ext: 'Extension', name: 'File name', folder: 'Folder name (paired)' };
  const omittedRows = omitted.map((c) => `| ${kindLabel[c.kind]} | \`${c.key}\` | \`${c.icon}\` |`);

  const coverage = [
    '# Coverage',
    '',
    `Generated by \`scripts/build-icons.mjs\` from [\`material-icon-theme\`](https://www.npmjs.com/package/material-icon-theme) \`${upstreamPkg.version}\`${lockedMeta.integrity ? ` (\`${lockedMeta.integrity.slice(0, 24)}…\`)` : ''}.`,
    '',
    `Orca allows at most ${MAX_MAPPINGS} mappings per icon theme. \`icons/theme.json\` provides a single theme with ${usedSlots} mappings that adapts automatically across dark and light UI modes:`,
    '',
    `- 3 generic slots: \`file\`, \`folder\`, \`folder-open\``,
    `- ${extCount} file extensions (including \`.canvas\` and \`.base\`)`,
    `- ${nameCount} exact file names`,
    `- ${folderCount} paired folder names (${folderCount * 2} slots: closed + expanded)`,
    `- ${uniqueCount} unique SVGs total`,
    `- ${monochromeList.length} monochrome \`currentColor\` auto-adaptive SVGs: ${monochromeList.map((p) => `\`${p}\``).join(', ')}`,
    '',
    `Note: The table below lists only Orca-compatible upstream candidates. Another ${filteredIncompatibleCount} upstream entries (such as directory-scoped paths containing \`/\` like \`.config/graphqlrc\`, or non-portable extension keys) are excluded beforehand by Orca's schema rules.`,
    '',
    `To adjust which names are kept within the ${MAX_MAPPINGS}-mapping budget, edit \`scripts/priority.json\` and run \`npm run build\`.`,
    '',
    `## Not mapped (${omitted.length})`,
    '',
    '| Kind | Name | Upstream icon |',
    '| --- | --- | --- |',
    ...omittedRows,
    '',
  ].join('\n');

  outputs.set('COVERAGE.md', coverage);

  const sortedOutputs = [...outputs.entries()].sort((a, b) => compareAscii(a[0], b[0]));
  for (const [relPath, content] of sortedOutputs) {
    const dest = join(outDir, relPath);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, 'utf8');
  }

  return {
    usedSlots,
    extCount,
    nameCount,
    folderCount,
    uniqueCount,
    monochromeCount: monochromeList.length,
    totalWrittenSvgs: writtenFiles.size,
    omittedCount: omitted.length,
    filteredIncompatibleCount,
    upstreamVersion: upstreamPkg.version,
  };
}

function listFilesRecursive(baseDir, subdir = '') {
  const full = subdir ? join(baseDir, subdir) : baseDir;
  if (!existsSync(full)) return [];
  const results = [];
  for (const entry of readdirSync(full).sort(compareAscii)) {
    const rel = subdir ? `${subdir}/${entry}` : entry;
    const st = statSync(join(baseDir, rel));
    if (st.isDirectory()) results.push(...listFilesRecursive(baseDir, rel));
    else results.push(rel);
  }
  return results;
}

function checkGenerated(expectedRoot) {
  const expectedIcons = listFilesRecursive(expectedRoot, 'icons');
  const actualIcons = listFilesRecursive(rootDir, 'icons');
  const expectedSet = new Set([...expectedIcons, 'COVERAGE.md']);
  const actualSet = new Set([
    ...actualIcons,
    ...(existsSync(join(rootDir, 'COVERAGE.md')) ? ['COVERAGE.md'] : []),
  ]);

  const diffs = [];
  for (const rel of expectedSet) {
    if (!actualSet.has(rel)) {
      diffs.push(`missing: ${rel}`);
      continue;
    }
    const a = readFileSync(join(rootDir, rel));
    const b = readFileSync(join(expectedRoot, rel));
    if (!a.equals(b)) diffs.push(`modified: ${rel}`);
  }
  for (const rel of actualSet) {
    if (!expectedSet.has(rel)) diffs.push(`unexpected: ${rel}`);
  }
  return diffs;
}

function main() {
  const args = process.argv.slice(2);
  const checkMode = args.includes('--check');

  if (checkMode) {
    const tempDir = mkdtempSync(join(tmpdir(), 'orca-material-icon-theme-check-'));
    try {
      const stats = generateArtifacts(tempDir);
      const diffs = checkGenerated(tempDir);
      if (diffs.length > 0) {
        console.error('Generated icon theme artifacts are out of sync:');
        for (const d of diffs.slice(0, 30)) console.error(`  - ${d}`);
        if (diffs.length > 30) console.error(`  ... and ${diffs.length - 30} more`);
        process.exit(1);
      }
      console.log(
        `Verified generated artifacts (${stats.usedSlots} mappings, ${stats.uniqueCount} unique SVGs, ${stats.monochromeCount} auto-adaptive monochrome icons).`,
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
    return;
  }

  rmSync(join(rootDir, 'icons'), { recursive: true, force: true });
  const stats = generateArtifacts(rootDir);
  console.log(
    `Built Orca Material Icon Theme from material-icon-theme@${stats.upstreamVersion}\n` +
      `  ${stats.usedSlots}/${MAX_MAPPINGS} mappings: 3 default + ${stats.extCount} extensions + ${stats.nameCount} file names + ${stats.folderCount} paired folders (${stats.folderCount * 2} slots)\n` +
      `  ${stats.totalWrittenSvgs} unique SVG files (${stats.monochromeCount} auto-adaptive currentColor monochrome icons)\n` +
      `  ${stats.omittedCount} Orca-compatible upstream mappings omitted, ${stats.filteredIncompatibleCount} incompatible upstream entries filtered (see ${relative(rootDir, join(rootDir, 'COVERAGE.md'))})`,
  );
}

const isEntry =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) main();
