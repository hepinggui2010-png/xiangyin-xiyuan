import crypto from 'node:crypto'
import { withCharacterTags } from '../src/characterTags.js'

const FIREBASE_API_KEY =
  process.env.FIREBASE_API_KEY ||
  process.env.VITE_FIREBASE_API_KEY ||
  'AIzaSyAMk9tkghG53XkSQYTcr57dJBs9fC2ren0'

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'xiyuan-dialect-archive'
const BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore'

const ENTRY_FIELDS = [
  'tags',
  'characterTags',
  'hanzi',
  'mandarin',
  'pinyin',
  'ipa',
  'village',
  'villageCustom',
  'villageLabel',
  'contributor',
  'audioUrl',
  'pronunciations',
  'likes',
  'timestamp',
  'createdAt',
]

const EDITABLE_FIELDS = [
  'tags',
  'hanzi',
  'mandarin',
  'pinyin',
  'ipa',
  'village',
  'villageCustom',
  'villageLabel',
  'contributor',
  'audioUrl',
  'timestamp',
]

let cachedAccessToken = null

function send(response, status, body) {
  response.status(status).json(body)
}

function parseBody(body) {
  if (!body) return {}
  if (typeof body !== 'string') return body

  try {
    return JSON.parse(body)
  } catch {
    return {}
  }
}

function stringValue(value, fallback = '') {
  return String(value ?? fallback).trim()
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

function readServiceAccount() {
  const raw =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    process.env.FIREBASE_SERVICE_ACCOUNT_BASE64

  if (!raw) return null

  try {
    const text = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64
      ? Buffer.from(raw, 'base64').toString('utf8')
      : raw
    return JSON.parse(text)
  } catch {
    throw new Error('Firebase service account is not valid JSON.')
  }
}

async function getAccessToken() {
  const now = Math.floor(Date.now() / 1000)

  if (cachedAccessToken && cachedAccessToken.expiresAt > now + 60) {
    return cachedAccessToken.token
  }

  const serviceAccount = readServiceAccount()
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    throw new Error('Admin service account is not configured.')
  }

  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64Url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: FIRESTORE_SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    }),
  )
  const unsignedToken = `${header}.${payload}`
  const privateKey = serviceAccount.private_key.replace(/\\n/g, '\n')
  const signature = crypto.createSign('RSA-SHA256').update(unsignedToken).sign(privateKey)
  const assertion = `${unsignedToken}.${base64Url(signature)}`

  const tokenResponse = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  const tokenBody = await tokenResponse.json().catch(() => ({}))

  if (!tokenResponse.ok) {
    throw new Error(tokenBody.error_description || tokenBody.error || 'Failed to get admin token.')
  }

  cachedAccessToken = {
    token: tokenBody.access_token,
    expiresAt: now + Number(tokenBody.expires_in || 3600),
  }

  return cachedAccessToken.token
}

function hasServiceAccount() {
  return Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
      process.env.FIREBASE_SERVICE_ACCOUNT ||
      process.env.FIREBASE_SERVICE_ACCOUNT_BASE64,
  )
}

function toFirestoreScalar(value, field) {
  if (field === 'tags') return toFirestoreTags(value)
  if (field === 'mandarin') return { stringValue: String(value ?? '').replace(/\r\n?/g, '\n').slice(0, 1600) }
  if (field === 'audioUrl') {
    return value ? { stringValue: stringValue(value) } : { nullValue: null }
  }

  if (field === 'likes' || field === 'createdAt') {
    return { integerValue: String(Number.isFinite(Number(value)) ? Number(value) : 0) }
  }

  return { stringValue: stringValue(value) }
}

function toFirestoreTags(value) {
  const tags = Array.isArray(value)
    ? [...new Set(value.filter((tag) => typeof tag === 'string')
      .map((tag) => tag.trim().replace(/^#+/, ''))
      .filter((tag) => tag && tag.length <= 60 && !/[#\s]/.test(tag)))]
    : []
  return { arrayValue: { values: tags.map((tag) => ({ stringValue: tag })) } }
}

function toFirestoreValue(value) {
  if (value == null) return { nullValue: null }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } }
  if (typeof value === 'object') {
    return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toFirestoreValue(item)])) } }
  }
  if (typeof value === 'number') return { integerValue: String(value) }
  return { stringValue: String(value) }
}

function toFirestoreFields(entry) {
  return {
    tags: toFirestoreTags(entry.tags),
    hanzi: { stringValue: stringValue(entry.hanzi).slice(0, 40) },
    mandarin: toFirestoreScalar(entry.mandarin, 'mandarin'),
    pinyin: { stringValue: stringValue(entry.pinyin).slice(0, 120) },
    ipa: { stringValue: stringValue(entry.ipa).slice(0, 240) },
    village: { stringValue: stringValue(entry.village).slice(0, 20) },
    villageCustom: { stringValue: stringValue(entry.villageCustom).slice(0, 60) },
    villageLabel: { stringValue: stringValue(entry.villageLabel).slice(0, 60) },
    contributor: { stringValue: stringValue(entry.contributor, '匿名').slice(0, 40) },
    audioUrl: entry.audioUrl ? { stringValue: stringValue(entry.audioUrl) } : { nullValue: null },
    likes: { integerValue: String(Number.isFinite(Number(entry.likes)) ? Number(entry.likes) : 0) },
    timestamp: { stringValue: stringValue(entry.timestamp) },
    createdAt: {
      integerValue: String(Number.isFinite(Number(entry.createdAt)) ? Number(entry.createdAt) : Date.now()),
    },
  }
}

function toEditableFirestoreFields(entry) {
  return EDITABLE_FIELDS.reduce((fields, field) => {
    fields[field] = toFirestoreScalar(entry[field], field)
    return fields
  }, {})
}

function fromFirestoreValue(value) {
  if (!value) return null
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(fromFirestoreValue)
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([key, item]) => [key, fromFirestoreValue(item)]))
  if ('stringValue' in value) return value.stringValue
  if ('integerValue' in value) return Number(value.integerValue)
  if ('doubleValue' in value) return Number(value.doubleValue)
  if ('booleanValue' in value) return Boolean(value.booleanValue)
  if ('nullValue' in value) return null
  return null
}

function fromFirestoreDocument(document) {
  const fields = document.fields || {}
  const entry = {
    id: document.name.split('/').pop(),
  }

  ENTRY_FIELDS.forEach((field) => {
    entry[field] = fromFirestoreValue(fields[field])
  })

  return entry
}

export async function getPublicEntry(id) {
  const entryId = validateEntryId(id)
  const document = await firestoreFetch(`/entries/${encodeURIComponent(entryId)}`)
  return fromFirestoreDocument(document)
}

async function firestoreFetch(path, options = {}, config = {}) {
  const useServiceAccount = Boolean(config.requireServiceAccount)
  if (config.requireServiceAccount && !hasServiceAccount()) {
    throw new Error('Admin service account is not configured.')
  }

  const separator = path.includes('?') ? '&' : '?'
  const url = useServiceAccount
    ? `${BASE_URL}${path}`
    : `${BASE_URL}${path}${separator}key=${FIREBASE_API_KEY}`
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 15000)
  const headers = { ...(options.headers || {}) }

  if (useServiceAccount) {
    headers.Authorization = `Bearer ${await getAccessToken()}`
  }

  let response
  try {
    response = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    })
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Firestore request took too long.')
    }
    throw error
  } finally {
    clearTimeout(timeoutId)
  }

  const body = await response.json().catch(() => ({}))

  if (!response.ok) {
    const message = body.error?.message || 'Firestore request failed.'
    throw new Error(message)
  }

  return body
}

function requireAdmin(body) {
  const expectedPassword = process.env.ADMIN_PASSWORD
  if (!expectedPassword) {
    throw new Error('Admin password is not configured.')
  }

  if (String(body.adminPassword || '') !== expectedPassword) {
    throw new Error('Admin password is incorrect.')
  }
}

async function annotationAction(data, response) {
  requireAdmin(data)
  const config = { requireServiceAccount: true }
  if (data.action === 'listAnnotations') {
    const documents = []
    let token = ''
    do {
      const query = new URLSearchParams({ pageSize: '200' })
      if (token) query.set('pageToken', token)
      const page = await firestoreFetch(`/annotations?${query}`, {}, config)
      documents.push(...(page.documents || []))
      token = page.nextPageToken || ''
    } while (token)
    send(response, 200, { annotations: documents.map((document) => ({
      id: document.name.split('/').pop(),
      ...Object.fromEntries(Object.entries(document.fields || {}).map(([key, value]) => [key, fromFirestoreValue(value)])),
    })) })
    return
  }
  const entryId = validateEntryId(data.entryId)
  const versionId = validateEntryId(data.versionId)
  const document = await firestoreFetch(`/entries/${encodeURIComponent(entryId)}`, {}, config)
  const entry = fromFirestoreDocument(document)
  const version = pronunciationsFor(entry).find((item) => item.id === versionId)
  if (!version?.audioUrl) throw new Error('该录音不存在，请重新加载词库。')
  const annotation = data.annotation || {}
  const status = ['pending', 'draft', 'reviewed'].includes(annotation.status) ? annotation.status : 'pending'
  const reviewer = stringValue(annotation.reviewer).slice(0, 80)
  if (status === 'reviewed' && !reviewer) throw new Error('专业核对状态需要填写核对者姓名。')
  const ipa = stringValue(annotation.ipa).slice(0, 240)
  if (status !== 'pending' && !ipa) throw new Error('请先填写音标，或选择待核对。')
  const record = {
    entryId, versionId, hanzi: entry.hanzi, village: version.villageLabel || '',
    contributor: version.contributor || '匿名', audioUrl: version.audioUrl,
    ipa, status, reviewer, notes: stringValue(annotation.notes).slice(0, 3000),
    updatedAt: Date.now(),
  }
  const id = crypto.createHash('sha256').update(`${entryId}:${versionId}`).digest('hex')
  await firestoreFetch(`/annotations/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(record).map(([key, value]) => [key, toFirestoreValue(value)])) }) }, config)
  send(response, 200, { annotation: { id, ...record } })
}

async function folkloreAction(data, response) {
  const config = { requireServiceAccount: true }
  if (data.action === 'listFolklore') {
    const documents = []
    let token = ''
    do {
      const query = new URLSearchParams({ pageSize: '100' })
      if (token) query.set('pageToken', token)
      const page = await firestoreFetch(`/folklore?${query}`, {}, config)
      documents.push(...(page.documents || []))
      token = page.nextPageToken || ''
    } while (token)
    const items = documents.map((doc) => ({ id: doc.name.split('/').pop(),
      ...Object.fromEntries(Object.entries(doc.fields || {}).map(([key, value]) => [key, fromFirestoreValue(value)])) }))
    items.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
    response.setHeader('Cache-Control', 'no-store')
    send(response, 200, { items })
    return
  }
  if (data.action === 'deleteFolklore') {
    requireAdmin(data)
    const id = validateEntryId(data.id)
    await firestoreFetch(`/folklore/${encodeURIComponent(id)}`, { method: 'DELETE' }, config)
    send(response, 200, { ok: true })
    return
  }
  const item = data.item || {}
  const title = stringValue(item.title)
  const transcript = String(item.transcript || '').trim().replace(/\r\n?/g, '\n')
  const interpretation = String(item.interpretation || '').trim().replace(/\r\n?/g, '\n')
  const village = stringValue(item.villageLabel)
  const contributor = stringValue(item.contributor) || '匿名'
  const categories = ['故事', '顺口溜', '成语', '谚语', '歇后语', '其他']
  if (!title || title.length > 100 || !transcript || transcript.length > 30000 ||
      interpretation.length > 30000 || !village || village.length > 60 || contributor.length > 40 ||
      !categories.includes(item.category)) throw new Error('请检查标题、文字记录、类别和村庄。')
  let audioUrl = ''
  if (item.audioUrl) {
    let url
    try { url = new URL(item.audioUrl) } catch { throw new Error('录音地址无效。') }
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.public.blob.vercel-storage.com') ||
        !url.pathname.includes('/audio/folklore/')) throw new Error('录音地址无效。')
    audioUrl = url.href
  }
  const record = { title, transcript, interpretation, category: item.category, villageLabel: village,
    contributor, audioUrl, createdAt: Date.now() }
  const saved = await firestoreFetch('/folklore', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(record).map(([key, value]) => [key, toFirestoreValue(value)])) }) }, config)
  send(response, 200, { item: { ...record, id: saved.name.split('/').pop() } })
}

function validateEntry(entry) {
  if (!stringValue(entry.hanzi)) return 'hanzi is required.'
  if (!stringValue(entry.mandarin)) return 'mandarin is required.'
  if (stringValue(entry.mandarin).length > 1600) return '普通话释义不能超过1600字。'
  if (!stringValue(entry.villageLabel)) return 'villageLabel is required.'
  if (entry.village === '其他' && stringValue(entry.villageCustom).length > 20) return '其他地点或方言名称不能超过20字。'
  return ''
}

function pronunciationsFor(entry) {
  if (Array.isArray(entry.pronunciations) && entry.pronunciations.length) return entry.pronunciations
  if (!entry.audioUrl && !entry.ipa) return []
  return [{
    id: `legacy-${entry.id}`, audioUrl: entry.audioUrl || null,
    villageLabel: entry.villageLabel || entry.village || '未标注',
    pinyin: entry.pinyin || '', ipa: entry.ipa || '', contributor: entry.contributor || '匿名',
    createdAt: Number(entry.createdAt) || 0,
  }]
}

async function patchVersions(document, fields) {
  const id = document.name.split('/').pop()
  const query = new URLSearchParams({ 'currentDocument.updateTime': document.updateTime })
  Object.keys(fields).forEach((field) => query.append('updateMask.fieldPaths', field))
  return firestoreFetch(`/entries/${encodeURIComponent(id)}?${query}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  }, { requireServiceAccount: true })
}

async function addPronunciation(request, response) {
  const data = parseBody(request.body)
  const id = validateEntryId(data.id)
  const item = data.pronunciation || {}
  const audioUrl = stringValue(item.audioUrl)
  let url
  try { url = new URL(audioUrl) } catch { throw new Error('录音地址无效。') }
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.public.blob.vercel-storage.com')) {
    throw new Error('录音地址无效。')
  }
  const villageLabel = stringValue(item.villageLabel)
  if (!villageLabel || villageLabel.length > 60) throw new Error('请填写有效的村庄。')
  const pronunciation = {
    id: crypto.randomUUID(), audioUrl, villageLabel,
    pinyin: stringValue(item.pinyin).slice(0, 120),
    ipa: stringValue(item.ipa).slice(0, 240),
    contributor: stringValue(item.contributor).slice(0, 40) || '匿名', createdAt: Date.now(),
  }
  // Compare the document version so simultaneous contributions cannot overwrite each other.
  for (let attempt = 0; attempt < 4; attempt++) {
    const document = await firestoreFetch(`/entries/${encodeURIComponent(id)}`, {}, { requireServiceAccount: true })
    const entry = fromFirestoreDocument(document)
    const versions = [...pronunciationsFor(entry), pronunciation]
    try {
      const saved = await patchVersions(document, { pronunciations: toFirestoreValue(versions) })
      send(response, 200, { entry: fromFirestoreDocument(saved) })
      return
    } catch (error) {
      if (attempt === 3 || !/precondition|conflict|aborted|version/i.test(error.message)) throw error
    }
  }
}

async function mergeEntries(request, response) {
  const data = parseBody(request.body)
  requireAdmin(data)
  const targetId = validateEntryId(data.targetId)
  const sourceId = validateEntryId(data.sourceId)
  if (targetId === sourceId) throw new Error('请选择不同的词条。')
  const [targetDoc, sourceDoc] = await Promise.all([targetId, sourceId].map((id) =>
    firestoreFetch(`/entries/${encodeURIComponent(id)}`, {}, { requireServiceAccount: true })))
  const target = fromFirestoreDocument(targetDoc)
  const source = fromFirestoreDocument(sourceDoc)
  const versions = [...pronunciationsFor(target), ...pronunciationsFor(source)]
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
  const tags = [...new Set([...(target.tags || []), ...(source.tags || [])])]
  const fields = {
    pronunciations: toFirestoreValue(versions), tags: toFirestoreTags(tags),
    likes: { integerValue: String(Number(target.likes || 0) + Number(source.likes || 0)) },
  }
  await firestoreFetch(':commit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: [
      { update: { name: targetDoc.name, fields }, updateMask: { fieldPaths: Object.keys(fields) }, currentDocument: { updateTime: targetDoc.updateTime } },
      { delete: sourceDoc.name, currentDocument: { updateTime: sourceDoc.updateTime } },
    ] }),
  }, { requireServiceAccount: true })
  send(response, 200, { entry: { ...target, pronunciations: versions, tags, likes: Number(target.likes || 0) + Number(source.likes || 0) } })
}

function validateEntryId(entryId) {
  const id = stringValue(entryId)
  if (!/^[A-Za-z0-9_-]{1,1500}$/.test(id)) {
    throw new Error('Invalid entry id.')
  }
  return id
}

async function listEntries(response) {
  const documents = []
  let pageToken = ''
  do {
    const query = new URLSearchParams({ pageSize: '200' })
    if (pageToken) query.set('pageToken', pageToken)
    const body = await firestoreFetch('/entries?' + query.toString())
    documents.push(...(body.documents || []))
    pageToken = body.nextPageToken || ''
  } while (pageToken)

  // Reading the library must never write to or delete from Firestore.
  const entries = withCharacterTags(documents.map(fromFirestoreDocument))
  entries
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))

  // Only successful responses may be cached at the edge.
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120')
  let tagAliases = {}
  if (hasServiceAccount()) {
    try {
      const settings = await firestoreFetch('/settings/tagAliases', {}, { requireServiceAccount: true })
      tagAliases = fromFirestoreValue(settings.fields?.aliases) || {}
    } catch (error) {
      if (!/not found|not_found|does not exist/i.test(error.message)) throw error
    }
  }
  send(response, 200, { entries, tagAliases })
}

async function renameTag(data, response) {
  requireAdmin(data)
  const oldTag = stringValue(data.oldTag).replace(/^#+/, '')
  let newTag = stringValue(data.newTag).replace(/^#+/, '')
  if (![oldTag, newTag].every((tag) => tag && tag.length <= 60 && !/[#\s]/.test(tag))) {
    throw new Error('标签应为 1 至 60 个非空白字符，不能包含 #。')
  }
  const config = { requireServiceAccount: true }
  let document = null
  try { document = await firestoreFetch('/settings/tagAliases', {}, config) }
  catch (error) { if (!/not found|not_found|does not exist/i.test(error.message)) throw error }
  const aliases = { ...(fromFirestoreValue(document?.fields?.aliases) || {}) }
  if (Object.prototype.hasOwnProperty.call(aliases, newTag) && aliases[newTag] !== oldTag) newTag = aliases[newTag]
  if (oldTag === newTag) { send(response, 200, { aliases }); return }
  // Aliases are flattened so renaming back or merging existing labels stays predictable.
  for (const key of Object.keys(aliases)) {
    if (aliases[key] === oldTag) aliases[key] = newTag
  }
  delete aliases[newTag]
  if (oldTag !== newTag) aliases[oldTag] = newTag
  const query = document
    ? `?${new URLSearchParams({ 'currentDocument.updateTime': document.updateTime, 'updateMask.fieldPaths': 'aliases' })}`
    : `?${new URLSearchParams({ 'currentDocument.exists': 'false' })}`
  await firestoreFetch(`/settings/tagAliases${query}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { aliases: toFirestoreValue(aliases) } }) }, config)
  send(response, 200, { aliases })
}

async function createEntry(request, response) {
  const bodyData = parseBody(request.body)
  const error = validateEntry(bodyData)
  if (error) {
    send(response, 400, { error })
    return
  }

  const body = await firestoreFetch('/entries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFirestoreFields(bodyData) }),
  })

  send(response, 200, { id: body.name?.split('/').pop() || null })
}

async function likeEntry(request, response) {
  const bodyData = parseBody(request.body)
  const entryId = validateEntryId(bodyData.id)
  const document = await firestoreFetch(`/entries/${encodeURIComponent(entryId)}`)
  const currentLikes = Number(fromFirestoreValue(document.fields?.likes) || 0)

  await firestoreFetch(`/entries/${encodeURIComponent(entryId)}?updateMask.fieldPaths=likes`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        likes: { integerValue: String(currentLikes + 1) },
      },
    }),
  })

  send(response, 200, { likes: currentLikes + 1 })
}

async function updateEntry(request, response) {
  const bodyData = parseBody(request.body)
  requireAdmin(bodyData)

  const entryId = validateEntryId(bodyData.id)
  const entry = bodyData.entry || {}
  const error = validateEntry(entry)
  if (error) {
    send(response, 400, { error })
    return
  }

  const document = await firestoreFetch(`/entries/${encodeURIComponent(entryId)}`, {}, { requireServiceAccount: true })
  const current = fromFirestoreDocument(document)
  const fields = toEditableFirestoreFields(entry)
  if (Array.isArray(current.pronunciations) && current.pronunciations.length) {
    const versions = current.pronunciations.flatMap((version) => {
      const updated = { ...version }
      if (version.id && Object.prototype.hasOwnProperty.call(entry.versionIpa || {}, version.id)) {
        updated.ipa = stringValue(entry.versionIpa[version.id]).slice(0, 240)
      }
      const isPrimary = version.id === `legacy-${entryId}` || (current.audioUrl && version.audioUrl === current.audioUrl)
      if (!isPrimary) return [updated]
      if (!entry.audioUrl && !entry.ipa) return []
      return [{ ...updated, audioUrl: entry.audioUrl, villageLabel: entry.villageLabel,
        pinyin: entry.pinyin || '', ipa: stringValue(entry.ipa).slice(0, 240), contributor: entry.contributor || '匿名' }]
    })
    if (entry.audioUrl && !current.audioUrl && !versions.some((version) => version.id === `legacy-${entryId}`)) {
      versions.unshift({ id: crypto.randomUUID(), audioUrl: entry.audioUrl, villageLabel: entry.villageLabel,
        pinyin: entry.pinyin || '', ipa: stringValue(entry.ipa).slice(0, 240), contributor: entry.contributor || '匿名', createdAt: current.createdAt || Date.now() })
    }
    fields.pronunciations = toFirestoreValue(versions)
  }
  const body = await patchVersions(document, fields)

  send(response, 200, { entry: fromFirestoreDocument(body) })
}

async function deleteEntry(request, response) {
  const bodyData = parseBody(request.body)
  requireAdmin(bodyData)
  const entryId = validateEntryId(bodyData.id)

  await firestoreFetch(
    `/entries/${encodeURIComponent(entryId)}`,
    {
      method: 'DELETE',
    },
    { requireServiceAccount: true },
  )

  send(response, 200, { ok: true })
}

export default async function handler(request, response) {
  try {
    if (request.method === 'GET') {
      await listEntries(response)
      return
    }

    if (request.method === 'POST') {
      const bodyData = parseBody(request.body)

      if (bodyData.action === 'renameTag') {
        await renameTag(bodyData, response)
        return
      }

      if (['listFolklore', 'createFolklore', 'deleteFolklore'].includes(bodyData.action)) {
        await folkloreAction(bodyData, response)
        return
      }

      if (bodyData.action === 'listAnnotations' || bodyData.action === 'saveAnnotation') {
        await annotationAction(bodyData, response)
        return
      }

      if (bodyData.action === 'verifyAdmin') {
        requireAdmin(bodyData)
        send(response, 200, { ok: true, serviceAccountReady: hasServiceAccount() })
        return
      }

      if (bodyData.action === 'like') {
        await likeEntry(request, response)
        return
      }

      if (bodyData.action === 'addPronunciation') {
        await addPronunciation(request, response)
        return
      }

      if (bodyData.action === 'merge') {
        await mergeEntries(request, response)
        return
      }

      if (bodyData.action === 'update') {
        await updateEntry(request, response)
        return
      }

      if (bodyData.action === 'delete') {
        await deleteEntry(request, response)
        return
      }

      await createEntry(request, response)
      return
    }

    send(response, 405, { error: 'Method not allowed.' })
  } catch (error) {
    send(response, 500, { error: error.message || 'Firestore request failed.' })
  }
}
