import { handleUpload } from '@vercel/blob/client'

export default async function handler(request, response) {
  if (request.method !== 'POST') return response.status(405).json({ error: '只支持上传录音。' })
  try {
    const body = typeof request.body === 'string' ? JSON.parse(request.body) : request.body
    const result = await handleUpload({
      request,
      body,
      onBeforeGenerateToken: async (pathname) => {
        if (!/^audio\/folklore\/[a-zA-Z0-9_-]+\.(webm|mp4|ogg)$/.test(pathname)) {
          throw new Error('录音路径不正确。')
        }
        return {
          allowedContentTypes: ['audio/webm', 'audio/mp4', 'audio/ogg'],
          maximumSizeInBytes: 50 * 1024 * 1024,
          addRandomSuffix: true,
        }
      },
    })
    return response.status(200).json(result)
  } catch (error) {
    return response.status(400).json({ error: error.message || '录音上传失败。' })
  }
}
