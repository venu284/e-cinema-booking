import sanitizeHtml from 'sanitize-html'

/**
 * Sanitize rich-text authored in the admin CKEditor before it is stored.
 *
 * Movie descriptions are rendered with dangerouslySetInnerHTML on the public movie page,
 * so unsanitized input is a stored-XSS vector for every visitor. Sanitizing on write keeps
 * the database clean; the render path additionally re-sanitizes on read.
 */
const ALLOWED_TAGS = [
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'blockquote',
  'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'a', 'figure', 'figcaption'
]

export function sanitizeRichText (html) {
  if (typeof html !== 'string' || html.length === 0) return ''

  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel']
    },
    // Block javascript:/data: URIs; permit only ordinary web links.
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', {
        rel: 'noopener noreferrer nofollow',
        target: '_blank'
      })
    },
    disallowedTagsMode: 'discard'
  })
}

/** Collapse any HTML to plain text — for values that should never carry markup. */
export function stripHtml (value) {
  if (typeof value !== 'string' || value.length === 0) return ''
  return sanitizeHtml(value, { allowedTags: [], allowedAttributes: {} }).trim()
}
