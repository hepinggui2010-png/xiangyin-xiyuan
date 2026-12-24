import { getPublicEntry } from './entries.js'

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

export default async function handler(request, response) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return response.status(405).end()
  const id = String(request.query?.id || '')
  try {
    const entry = await getPublicEntry(id)
    const url = `https://xiangyinxiyuan.com/word/${encodeURIComponent(id)}`
    const destination = `/?word=${encodeURIComponent(id)}`
    const title = `${entry.hanzi} · 乡音溪源`
    const description = String(entry.mandarin || '').slice(0, 180)
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(description)}"><meta property="og:type" content="article"><meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(description)}"><meta property="og:url" content="${escapeHtml(url)}"><meta http-equiv="refresh" content="0;url=${escapeHtml(destination)}"></head><body><a href="${escapeHtml(destination)}">打开词条：${escapeHtml(entry.hanzi)}</a></body></html>`
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=60')
    return response.status(200).send(html)
  } catch {
    return response.status(404).send('词条暂时无法打开，请返回乡音溪源词库。')
  }
}
