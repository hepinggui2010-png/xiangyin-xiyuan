async function readJson(response) {
  const text = await response.text()

  try {
    return text ? JSON.parse(text) : {}
  } catch {
    throw new Error('词条服务暂时无法响应（HTTP ' + response.status + '），请刷新词库确认是否已保存。')
  }
}

async function apiRequest(path, options = {}) {
  const response = await fetch(path, options)
  const body = await readJson(response)

  if (!response.ok) {
    throw new Error(body.error || body.message || 'Firebase request failed.')
  }

  return body
}

export function subscribeToEntries(onData, onError) {
  let cancelled = false
  let loading = false
  const cacheKey = 'xiangyin-xiyuan-public-entries-v1'

  async function loadEntries() {
    if (loading) return
    loading = true
    try {
      const result = await apiRequest('/api/entries')
      if (!Array.isArray(result.entries)) throw new Error('词库返回格式异常。')
      if (!cancelled) {
        onData(result.entries, result.tagAliases || {})
        try { localStorage.setItem(cacheKey, JSON.stringify({ entries: result.entries, tagAliases: result.tagAliases || {} })) } catch {}
      }
    } catch (error) {
      if (!cancelled) {
        try {
          const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null')
          if (Array.isArray(cached) && cached.length) onData(cached, {})
          else if (Array.isArray(cached?.entries)) onData(cached.entries, cached.tagAliases || {})
        } catch {}
        onError(error)
      }
    } finally {
      loading = false
    }
  }

  loadEntries()
  window.addEventListener('refresh-entries', loadEntries)

  return () => {
    cancelled = true
    window.removeEventListener('refresh-entries', loadEntries)
  }
}

export function renameTag(oldTag, newTag, adminPassword) {
  return apiRequest('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'renameTag', oldTag, newTag, adminPassword }) })
}

export function createEntry(entry) {
  return apiRequest('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  })
}

export function likeEntry(entryId) {
  return apiRequest('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'like', id: entryId }),
  })
}

export function verifyAdmin(adminPassword) {
  return apiRequest('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'verifyAdmin', adminPassword }),
  })
}

export function updateEntry(entryId, entry, adminPassword) {
  return apiRequest('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'update', id: entryId, entry, adminPassword }),
  })
}

export function deleteEntry(entryId, adminPassword) {
  return apiRequest('/api/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete', id: entryId, adminPassword }),
  })
}

export function addPronunciation(entryId, pronunciation) {
  return apiRequest('/api/entries', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'addPronunciation', id: entryId, pronunciation }),
  })
}

export function mergeEntries(targetId, sourceId, adminPassword) {
  return apiRequest('/api/entries', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'merge', targetId, sourceId, adminPassword }),
  })
}

export function annotationRequest(action, adminPassword, data = {}) {
  return apiRequest('/api/entries', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, action, adminPassword }),
  })
}
