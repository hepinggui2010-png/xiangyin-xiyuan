import { put } from '@vercel/blob'
import { randomUUID } from 'node:crypto'

const extensions = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg' }
const maxBytes = 3 * 1024 * 1024

export default async function handler(request, response) {
  if (request.method !== 'POST') return response.status(405).json({ error: '只支持上传录音。' })
  try {
    const body = typeof request.body === 'string' ? JSON.parse(request.body) : request.body
    const type = body?.contentType
    const extension = extensions[type]
    if (!extension || typeof body?.data !== 'string' || !body.data ||
        body.data.length > Math.ceil(maxBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.data)) {
      return response.status(400).json({ error: '录音格式或大小不正确，请使用不超过 3 MB 的录音。' })
    }
    const audio = Buffer.from(body.data, 'base64')
    if (!audio.length || audio.length > maxBytes) return response.status(413).json({ error: '录音超过 3 MB。' })
    const blob = await put(`audio/folklore/${Date.now()}-${randomUUID()}.${extension}`, audio, {
      access: 'public', contentType: type, addRandomSuffix: true,
    })
    return response.status(200).json({ url: blob.url })
  } catch (error) {
    return response.status(400).json({ error: error.message || '录音上传失败。' })
  }
}
