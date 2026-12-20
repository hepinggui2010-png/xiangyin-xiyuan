import crypto from 'node:crypto'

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
  'hanzi',
  'mandarin',
  'pinyin',
  'village',
  'villageCustom',
  'villageLabel',
  'contributor',
  'audioUrl',
  'likes',
  'timestamp',
  'createdAt',
]

const EDITABLE_FIELDS = [
  'tags',
  'hanzi',
  'mandarin',
  'pinyin',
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

function toFirestoreFields(entry) {
  return {
    tags: toFirestoreTags(entry.tags),
    hanzi: { stringValue: stringValue(entry.hanzi).slice(0, 40) },
    mandarin: { stringValue: stringValue(entry.mandarin).slice(0, 160) },
    pinyin: { stringValue: stringValue(entry.pinyin).slice(0, 120) },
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

function validateEntry(entry) {
  if (!stringValue(entry.hanzi)) return 'hanzi is required.'
  if (!stringValue(entry.mandarin)) return 'mandarin is required.'
  if (!stringValue(entry.villageLabel)) return 'villageLabel is required.'
  return ''
}

function validateEntryId(entryId) {
  const id = stringValue(entryId)
  if (!id || id.includes('/')) {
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

  const entries = documents
    .map(fromFirestoreDocument)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))

  send(response, 200, { entries })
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

  const mask = EDITABLE_FIELDS.map((field) => `updateMask.fieldPaths=${field}`).join('&')
  const body = await firestoreFetch(
    `/entries/${encodeURIComponent(entryId)}?${mask}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toEditableFirestoreFields(entry) }),
    },
    { requireServiceAccount: true },
  )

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

      if (bodyData.action === 'verifyAdmin') {
        requireAdmin(bodyData)
        send(response, 200, { ok: true, serviceAccountReady: hasServiceAccount() })
        return
      }

      if (bodyData.action === 'like') {
        await likeEntry(request, response)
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
