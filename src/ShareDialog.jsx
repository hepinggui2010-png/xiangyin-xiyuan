import React, { useEffect, useState } from 'react'
import { Copy, Download, Share2, X } from 'lucide-react'

export function shareUrl(id) {
  return `${window.location.origin}/word/${encodeURIComponent(id)}`
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return } catch {}
  }
  const field = document.createElement('textarea')
  field.value = text; field.style.position = 'fixed'; field.style.opacity = '0'
  document.body.appendChild(field); field.select()
  const copied = document.execCommand('copy'); field.remove()
  if (!copied) throw new Error('请长按链接手动复制。')
}

function wrap(ctx, text, x, y, width, lineHeight, maxLines) {
  const lines = []; let line = ''
  for (const char of Array.from(String(text || ''))) {
    if (char === '\n' || ctx.measureText(line + char).width > width) {
      lines.push(line); line = char === '\n' ? '' : char
    } else line += char
  }
  if (line) lines.push(line)
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] += '…' }
  lines.forEach((item, index) => ctx.fillText(item, x, y + index * lineHeight))
}

function drawCard(canvas, entry) {
  const ctx = canvas.getContext('2d')
  canvas.width = 900; canvas.height = 1100
  ctx.fillStyle = '#0c1b2b'; ctx.fillRect(0, 0, 900, 1100)
  ctx.strokeStyle = '#55e1db'; ctx.lineWidth = 3; ctx.strokeRect(35, 35, 830, 1030)
  const font = '"Noto Serif SC", SimSun, serif'
  ctx.fillStyle = '#a8c7d9'; ctx.font = `30px ${font}`; ctx.fillText('溪源乡方言声音档案', 75, 110)
  ctx.fillStyle = '#55e1db'; ctx.font = `bold 64px ${font}`; wrap(ctx, entry.hanzi, 75, 210, 750, 75, 3)
  ctx.fillStyle = '#a8c7d9'; ctx.font = `28px ${font}`
  wrap(ctx, [entry.villageLabel || entry.village, entry.pinyin].filter(Boolean).join(' · '), 75, 460, 750, 38, 2)
  ctx.fillStyle = '#e8f4ff'; ctx.font = `32px ${font}`; wrap(ctx, entry.mandarin, 75, 565, 750, 47, 8)
  ctx.fillStyle = '#55e1db'; ctx.font = `bold 32px ${font}`; ctx.fillText('乡音溪源', 75, 1005)
  ctx.fillStyle = '#a8c7d9'; ctx.font = `24px ${font}`; ctx.fillText('打开分享链接，试听村民原音', 75, 1042)
}

export default function ShareDialog({ entry, onClose }) {
  const [message, setMessage] = useState('')
  const [card, setCard] = useState('')
  const url = shareUrl(entry.id)
  useEffect(() => {
    let active = true, objectUrl = ''
    const canvas = document.createElement('canvas')
    drawCard(canvas, entry)
    canvas.toBlob((blob) => {
      if (!blob || !active) return
      objectUrl = URL.createObjectURL(blob); setCard(objectUrl)
    }, 'image/png')
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [entry])
  async function share() {
    try { await navigator.share({ title: `${entry.hanzi} · 乡音溪源`, text: entry.mandarin.slice(0, 100), url }) }
    catch (error) { if (error.name !== 'AbortError') setMessage('系统分享不可用，请复制链接。') }
  }
  async function copy() {
    try { await copyText(url); setMessage('链接已复制。') } catch (error) { setMessage(error.message) }
  }
  const button = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 12px', border: '1px solid #61859d', borderRadius: 6, background: '#173249', color: '#e8f4ff', cursor: 'pointer' }
  return <div style={{ position: 'fixed', inset: 0, zIndex: 30, background: '#080705bb', display: 'grid', placeItems: 'center', padding: 14 }}>
    <section role="dialog" aria-modal="true" aria-label="分享词条" style={{ width: '100%', maxWidth: 440, maxHeight: '90vh', overflow: 'auto', display: 'grid', gap: 12, background: '#11263a', border: '1px solid #25465e', borderRadius: 8, padding: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><strong>分享「{entry.hanzi}」</strong>
        <button type="button" style={button} title="关闭" onClick={onClose}><X size={18} /></button></div>
      {card && <img src={card} alt="词条分享卡片" style={{ width: '100%', maxHeight: 320, objectFit: 'contain' }} />}
      <input readOnly value={url} aria-label="词条链接" onFocus={(e) => e.target.select()} style={{ width: '100%', padding: 8, background: '#0b1d30', color: '#e8f4ff', border: '1px solid #61859d' }} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {typeof navigator.share === 'function' && <button type="button" style={button} onClick={share}><Share2 size={16} /> 系统分享</button>}
        <button type="button" style={button} onClick={copy}><Copy size={16} /> 复制链接</button>
        {card && <a style={button} href={card} download="xiangyin-card.png"><Download size={16} /> 保存卡片</a>}
      </div>
      <small>可将链接发到微信、QQ 或其他社交平台。</small>
      {message && <span role="status">{message}</span>}
    </section>
  </div>
}
