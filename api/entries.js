const FIREBASE_API_KEY =
  process.env.FIREBASE_API_KEY ||
  process.env.VITE_FIREBASE_API_KEY ||
  'AIzaSyAMk9tkghG53XkSQYTcr57dJBs9fC2ren0'

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'xiyuan-dialect-archive'
const BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`

const ENTRY_FIELDS = [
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

function toFirestoreFields(entry) {
  return {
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

function fromFirestoreValue(value) {
  if (!value) return null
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

async function firestoreFetch(path, options = {}) {
  const separator = path.includes('?') ? '&' : '?'
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 15000)

  let response
  try {
    response = await fetch(`${BASE_URL}${path}${separator}key=${FIREBASE_API_KEY}`, {
      ...options,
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

function validateEntry(entry) {
  if (!stringValue(entry.hanzi)) return 'hanzi is required.'
  if (!stringValue(entry.mandarin)) return 'mandarin is required.'
  if (!stringValue(entry.villageLabel)) return 'villageLabel is required.'
  return ''
}

async function listEntries(response) {
  const body = await firestoreFetch('/entries?pageSize=200')
  const entries = (body.documents || [])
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
  const entryId = stringValue(bodyData.id)
  if (!entryId || entryId.includes('/')) {
    send(response, 400, { error: 'Invalid entry id.' })
    return
  }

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

export default async function handler(request, response) {
  try {
    if (request.method === 'GET') {
      await listEntries(response)
      return
    }

    if (request.method === 'POST') {
      const bodyData = parseBody(request.body)
      if (bodyData.action === 'like') {
        await likeEntry(request, response)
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
