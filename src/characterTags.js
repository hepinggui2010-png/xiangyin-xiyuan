export function characterTagsFor(entries) {
  const singleCharacters = new Set(entries.map((entry) => String(entry.hanzi || '').trim())
    .filter((name) => /^\p{Script=Han}$/u.test(name)))

  return entries.map((entry) => [...new Set(Array.from(String(entry.hanzi || ''))
    .filter((character) => singleCharacters.has(character)))])
}

export function withCharacterTags(entries) {
  const automaticTags = characterTagsFor(entries)
  return entries.map((entry, index) => {
    const previous = new Set(Array.isArray(entry.characterTags) ? entry.characterTags : [])
    const manual = [...new Set((Array.isArray(entry.tags) ? entry.tags : [])
      .filter((tag) => !previous.has(tag)))]
    const single = /^\p{Script=Han}$/u.test(String(entry.hanzi || '').trim())
    const generated = [...automaticTags[index], ...(single ? ['單字/单字'] : [])]
      .filter((tag) => !manual.includes(tag))
    return { ...entry, tags: [...new Set([...manual, ...generated])], characterTags: generated }
  })
}

export function withTagAliases(entries, aliases = {}) {
  const displayTag = (tag) => Object.prototype.hasOwnProperty.call(aliases, tag) ? aliases[tag] : tag
  return entries.map((entry) => ({ ...entry, tags: [...new Set((entry.tags || []).map(displayTag))],
    characterTags: [...new Set((entry.characterTags || []).map(displayTag))] }))
}
