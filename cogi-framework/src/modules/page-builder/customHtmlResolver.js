function toText(value) {
  return String(value || '').trim()
}

export function resolveCustomHtmlSource(config, params) {
  return toText(config?.source || params?.source || 'inline').toLowerCase() || 'inline'
}

export function resolveCustomHtmlSharedCode(config, params) {
  return toText(config?.sharedCode || params?.sharedCode || '')
}

export function resolveCustomHtmlInlineContent(config, params) {
  return toText(config?.html || params?.html || params?.contentHtml || '')
}

export function resolveCustomHtmlSharedContent(shared) {
  const direct = toText(shared?.html)
  if (direct) return direct
  const content = shared?.content
  if (content && typeof content === 'object') {
    const fromContent = toText(content.html || content.contentHtml || content.body)
    if (fromContent) return fromContent
  }
  return ''
}
