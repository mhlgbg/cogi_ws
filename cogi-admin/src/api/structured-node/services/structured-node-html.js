const sanitizeHtml = require('sanitize-html')

const BODY_FORMAT_TEXT = 'text'
const BODY_FORMAT_HTML = 'html'
const BODY_FORMATS = [BODY_FORMAT_TEXT, BODY_FORMAT_HTML]
const HTML_ALLOWED_NODE_TYPES = new Set(['section', 'paragraph', 'group', 'content'])
const TEXT_ONLY_NODE_TYPES = new Set(['requirement', 'criterion'])

const COLOR_VALUE = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\(\s*[\d.%\s,/-]+\)|[a-z]+)$/i
const LENGTH_VALUE = /^(?:0|(?:-?\d+(?:\.\d+)?)(?:px|r?em|%|vh|vw|vmin|vmax|pt))$/i
const BOX_SPACING_VALUE = new RegExp(`^${LENGTH_VALUE.source}(?:\\s+${LENGTH_VALUE.source}){0,3}$`, 'i')
const BORDER_STYLE_VALUE = /^(?:none|solid|dashed|dotted|double)$/i
const BORDER_WIDTH_VALUE = /^(?:0|thin|medium|thick|(?:\d+(?:\.\d+)?)(?:px|r?em|pt))$/i
const SAFE_BORDER_VALUE = new RegExp(`^${BORDER_WIDTH_VALUE.source}\\s+${BORDER_STYLE_VALUE.source}(?:\\s+${COLOR_VALUE.source})?$`, 'i')

const STRUCTURED_ALLOWED_TAGS = [
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's',
  'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li',
  'div', 'span', 'blockquote', 'hr',
  'a',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'small', 'sup', 'sub',
]

const STRUCTURED_ALLOWED_ATTRIBUTES = {
  '*': ['class', 'style'],
  a: ['href', 'target', 'rel', 'title'],
  th: ['colspan', 'rowspan'],
  td: ['colspan', 'rowspan'],
}

const STRUCTURED_ALLOWED_STYLES = {
  '*': {
    color: [COLOR_VALUE],
    'background-color': [COLOR_VALUE],
    background: [COLOR_VALUE],
    padding: [BOX_SPACING_VALUE],
    margin: [BOX_SPACING_VALUE],
    border: [SAFE_BORDER_VALUE],
    'border-top': [SAFE_BORDER_VALUE],
    'border-right': [SAFE_BORDER_VALUE],
    'border-bottom': [SAFE_BORDER_VALUE],
    'border-left': [SAFE_BORDER_VALUE],
    'font-size': [LENGTH_VALUE],
    'font-weight': [/^(?:normal|bold|bolder|lighter|[1-9]00)$/i],
    'font-style': [/^(?:normal|italic|oblique)$/i],
    'text-align': [/^(?:left|right|center|justify)$/i],
    'text-decoration': [/^(?:none|underline|line-through|overline)$/i],
    width: [/^(?:auto|100%|[1-9]\d?%|0|(?:\d+(?:\.\d+)?)(?:px|r?em|vw|vh|vmin|vmax))$/i],
    'max-width': [/^(?:none|100%|[1-9]\d?%|0|(?:\d+(?:\.\d+)?)(?:px|r?em|vw|vh|vmin|vmax))$/i],
    'min-width': [/^(?:0|100%|[1-9]\d?%|(?:\d+(?:\.\d+)?)(?:px|r?em|vw|vh|vmin|vmax))$/i],
    'white-space': [/^(?:normal|nowrap|pre|pre-wrap|pre-line)$/i],
  },
}

function toText(value) {
  if (value === null || value === undefined) return ''
  return String(value)
}

function normalizeBodyFormat(value, fallback = BODY_FORMAT_TEXT) {
  const normalized = toText(value).trim().toLowerCase()
  if (!normalized) return fallback
  return BODY_FORMATS.includes(normalized) ? normalized : fallback
}

function normalizeNodeTypeCode(value) {
  return toText(value).trim().toLowerCase()
}

function isHtmlAllowedForNodeType(nodeTypeCode) {
  const normalized = normalizeNodeTypeCode(nodeTypeCode)
  if (!normalized) return true
  if (TEXT_ONLY_NODE_TYPES.has(normalized)) return false
  if (HTML_ALLOWED_NODE_TYPES.has(normalized)) return true
  return false
}

function normalizePositiveSpan(value) {
  const parsed = Number(toText(value).trim())
  if (!Number.isInteger(parsed) || parsed <= 0) return null
  return String(parsed)
}

function sanitizeStructuredNodeHtml(body) {
  return sanitizeHtml(toText(body), {
    allowedTags: STRUCTURED_ALLOWED_TAGS,
    allowedAttributes: STRUCTURED_ALLOWED_ATTRIBUTES,
    allowedStyles: STRUCTURED_ALLOWED_STYLES,
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesAppliedToAttributes: ['href'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    parseStyleAttributes: true,
    parser: { lowerCaseTags: true },
    transformTags: {
      a: (tagName, attribs) => {
        const href = toText(attribs?.href).trim()
        const title = toText(attribs?.title).trim()
        const nextAttribs = {}
        if (href) {
          nextAttribs.href = href
          nextAttribs.target = '_blank'
          nextAttribs.rel = 'noopener noreferrer'
        }
        if (title) nextAttribs.title = title
        return { tagName, attribs: nextAttribs }
      },
      th: (tagName, attribs) => {
        const nextAttribs = {}
        const colspan = normalizePositiveSpan(attribs?.colspan)
        const rowspan = normalizePositiveSpan(attribs?.rowspan)
        if (colspan) nextAttribs.colspan = colspan
        if (rowspan) nextAttribs.rowspan = rowspan
        return { tagName, attribs: nextAttribs }
      },
      td: (tagName, attribs) => {
        const nextAttribs = {}
        const colspan = normalizePositiveSpan(attribs?.colspan)
        const rowspan = normalizePositiveSpan(attribs?.rowspan)
        if (colspan) nextAttribs.colspan = colspan
        if (rowspan) nextAttribs.rowspan = rowspan
        return { tagName, attribs: nextAttribs }
      },
    },
  }).trim()
}

function sanitizeBodyByFormat(body, bodyFormat) {
  if (normalizeBodyFormat(bodyFormat) === BODY_FORMAT_HTML) {
    return sanitizeStructuredNodeHtml(body)
  }
  return toText(body)
}

function validateBodyFormatForNodeType(nodeTypeCode, bodyFormat) {
  const normalizedBodyFormat = normalizeBodyFormat(bodyFormat)
  if (normalizedBodyFormat !== BODY_FORMAT_HTML) return ''
  if (isHtmlAllowedForNodeType(nodeTypeCode)) return ''
  return `Node type "${nodeTypeCode}" does not allow bodyFormat=html in V1`
}

module.exports = {
  BODY_FORMAT_TEXT,
  BODY_FORMAT_HTML,
  BODY_FORMATS,
  normalizeBodyFormat,
  isHtmlAllowedForNodeType,
  sanitizeBodyByFormat,
  validateBodyFormatForNodeType,
}
