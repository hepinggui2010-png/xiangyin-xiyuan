import { Converter } from 'opencc-js/t2cn'

const toSimplified = Converter({ from: 't', to: 'cn' })

function normalize(value) {
  return toSimplified(String(value || '').normalize('NFKC').toLowerCase()).replace(/\s+/g, '')
}

function fuzzyMatch(value, query) {
  if (value.includes(query)) return true
  if (query.length < 2) return false
  let position = 0
  for (const character of query) {
    position = value.indexOf(character, position)
    if (position < 0) break
    position++
  }
  if (position >= 0) return true
  if (query.length < 3) return false
  // Allow one mistyped character in a matching portion of the text.
  for (let start = 0; start < value.length; start++) {
    for (const length of [query.length - 1, query.length, query.length + 1]) {
      const part = value.slice(start, start + length)
      if (Math.abs(part.length - query.length) > 1) continue
      let i = 0, j = 0, edits = 0
      while (i < part.length && j < query.length && edits <= 1) {
        if (part[i] === query[j]) { i++; j++; continue }
        edits++
        if (part.length >= query.length) i++
        if (part.length <= query.length) j++
      }
      if (edits + (part.length - i) + (query.length - j) <= 1) return true
    }
  }
  return false
}

export function matchesSearch(values, query) {
  const terms = String(query || '').trim().split(/\s+/).map(normalize).filter(Boolean)
  if (!terms.length) return true
  const normalized = values.map(normalize)
  return terms.every((term) => normalized.some((value) => fuzzyMatch(value, term)))
}

// Prefer the entry name over matches found only in definitions or tags.
export function searchTitleRank(title, query) {
  const name = normalize(title)
  const fullQuery = normalize(query)
  if (!fullQuery) return 0
  if (name === fullQuery) return 0
  if (name.startsWith(fullQuery)) return 1
  if (name.includes(fullQuery)) return 2
  const terms = String(query || '').trim().split(/\s+/).map(normalize).filter(Boolean)
  if (terms.every((term) => name.includes(term))) return 3
  if (terms.every((term) => fuzzyMatch(name, term))) return 4
  return 5
}
