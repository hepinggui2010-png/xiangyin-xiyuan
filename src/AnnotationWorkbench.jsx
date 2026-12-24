import React, { useEffect, useMemo, useRef, useState } from 'react'
import IpaAssistant from './IpaAssistant'
import { annotationRequest } from './firebase'
import { matchesSearch } from './search'

const panel = { display: 'grid', gap: 12, padding: 14, border: '1px solid #25465e', background: '#11263a', borderRadius: 8 }
const input = { width: '100%', padding: 9, border: '1px solid #61859d', borderRadius: 6, background: '#0b1d30', color: '#e8f4ff' }
const label = { display: 'grid', gap: 5, color: '#a8c7d9' }
const button = { padding: '9px 12px', border: '1px solid #61859d', borderRadius: 6, background: '#173249', color: '#55e1db', cursor: 'pointer' }

function versionsFor(entry) {
  if (Array.isArray(entry.pronunciations) && entry.pronunciations.length) return entry.pronunciations
  return entry.audioUrl ? [{ id: `legacy-${entry.id}`, audioUrl: entry.audioUrl, villageLabel: entry.villageLabel || entry.village,
    contributor: entry.contributor, ipa: entry.ipa || '' }] : []
}

function playable(url) {
  try {
    const parsed = new URL(url)
    return parsed.hostname.endsWith('.public.blob.vercel-storage.com') ? parsed.pathname : url
  } catch { return url }
}

function PitchPlot({ source }) {
  const [points, setPoints] = useState([])
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    setPoints([]); setError('')
    async function analyze() {
      const context = new AudioContext()
      try {
        const response = await fetch(source)
        if (!response.ok) throw new Error('无法读取录音')
        const decoded = await context.decodeAudioData(await response.arrayBuffer())
        const samples = decoded.getChannelData(0)
        const rate = decoded.sampleRate
        const step = Math.max(1, Math.floor(rate / 8000))
        const signal = []
        for (let i = 0; i < samples.length; i += step) signal.push(samples[i])
        const sr = rate / step, size = Math.round(sr * 0.04), hop = Math.round(sr * 0.02)
        const result = []
        for (let start = 0; start + size < signal.length; start += hop) {
          let energy = 0
          for (let j = 0; j < size; j++) energy += signal[start + j] ** 2
          let best = 0, lag = 0
          if (energy / size > 0.0001) {
            for (let d = Math.floor(sr / 500); d <= Math.floor(sr / 65); d++) {
              let sum = 0, left = 0, right = 0
              for (let j = 0; j < size - d; j++) {
                const a = signal[start + j], b = signal[start + j + d]
                sum += a * b; left += a * a; right += b * b
              }
              const score = sum / Math.sqrt(left * right || 1)
              if (score > best) { best = score; lag = d }
            }
          }
          result.push({ t: (start + size / 2) / sr, hz: best > 0.75 && lag ? sr / lag : null })
        }
        if (!cancelled) setPoints(result)
      } catch (err) { if (!cancelled) setError(err.message || '音高分析失败') }
      finally { await context.close() }
    }
    if (source) analyze()
    return () => { cancelled = true }
  }, [source])
  const voiced = points.filter((p) => p.hz)
  if (error) return <small>{error}</small>
  if (!voiced.length) return <small>{points.length ? '未检测到稳定音高。' : '正在分析音高…'}</small>
  const min = Math.floor(Math.min(...voiced.map((p) => p.hz)) / 20) * 20 - 10
  const max = Math.ceil(Math.max(...voiced.map((p) => p.hz)) / 20) * 20 + 10
  const duration = points.at(-1).t || 1
  return <div>
    <svg viewBox="0 0 340 130" role="img" aria-label="录音音高曲线" style={{ width: '100%', background: '#0a1b2c' }}>
      <path d="M 42 10 V 108 H 330" fill="none" stroke="#61859d" />
      <text x="2" y="18" fill="#a8c7d9" fontSize="10">{max} Hz</text>
      <text x="2" y="108" fill="#a8c7d9" fontSize="10">{min} Hz</text>
      {voiced.map((p, i) => <circle key={i} cx={42 + p.t / duration * 288} cy={108 - (p.hz - min) / (max - min) * 98} r="2" fill="#55e1db" />)}
      <text x="275" y="123" fill="#a8c7d9" fontSize="10">{duration.toFixed(2)} 秒</text>
    </svg>
    <small>音高为自动估计，噪声、气声和入声可能导致误差；不能直接当作声调标注。</small>
  </div>
}

function downloadJsonl(records) {
  const blob = new Blob([records.map((record) => JSON.stringify(record)).join('\n') + '\n'], { type: 'application/x-ndjson;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url; link.download = 'xiyuan-annotations.jsonl'; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function downloadCorpus(records) {
  const { zipSync, strToU8 } = await import('fflate')
  const files = {}, manifest = []
  for (const [index, record] of records.entries()) {
    const response = await fetch(playable(record.audioUrl))
    if (!response.ok) throw new Error(`第 ${index + 1} 份录音下载失败`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const type = response.headers.get('content-type') || ''
    const ext = type.includes('webm') ? 'webm' : type.includes('wav') ? 'wav' : type.includes('mpeg') ? 'mp3' : type.includes('mp4') ? 'm4a' : 'audio'
    const path = `audio/${String(index + 1).padStart(5, '0')}.${ext}`
    files[path] = [bytes, { level: 0 }]
    manifest.push({ ...record, audioPath: path })
  }
  files['annotations.jsonl'] = strToU8(manifest.map((row) => JSON.stringify(row)).join('\n') + '\n')
  const url = URL.createObjectURL(new Blob([zipSync(files)], { type: 'application/zip' }))
  const link = document.createElement('a')
  link.href = url; link.download = 'xiyuan-corpus.zip'; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function AnnotationWorkbench({ entries, password, onClose }) {
  const items = useMemo(() => entries.flatMap((entry) => versionsFor(entry).filter((v) => v.audioUrl).map((version) => ({ entry, version, key: `${entry.id}:${version.id}` }))), [entries])
  const [records, setRecords] = useState([])
  const [selected, setSelected] = useState('')
  const [form, setForm] = useState({ ipa: '', status: 'pending', reviewer: '', notes: '' })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [showPitch, setShowPitch] = useState(false)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const current = items.find((item) => item.key === selected)
  const recordFor = (item) => records.find((r) => r.entryId === item.entry.id && r.versionId === item.version.id)
  const visible = useMemo(() => items.filter((item) => {
    const record = recordFor(item)
    const statusMatches = filter === 'all' || (record?.status || 'pending') === filter
    return statusMatches && matchesSearch([item.entry.hanzi, item.entry.mandarin, item.entry.pinyin,
      item.version.pinyin, item.version.ipa, record?.ipa, item.version.villageLabel,
      item.version.contributor, ...(item.entry.tags || [])], query)
  }), [items, records, filter, query])

  useEffect(() => {
    let active = true
    annotationRequest('listAnnotations', password).then(({ annotations }) => { if (active) setRecords(annotations || []) })
      .catch((err) => { if (active) setMessage(`加载标注失败：${err.message}`) })
    return () => { active = false }
  }, [password])

  function select(item) {
    const record = recordFor(item)
    setSelected(item.key); setShowPitch(false); setMessage('')
    setForm({ ipa: record?.ipa ?? item.version.ipa ?? '', status: record?.status || 'pending', reviewer: record?.reviewer || '', notes: record?.notes || '' })
  }
  async function save(event) {
    event.preventDefault()
    if (!current) return
    setBusy(true); setMessage('')
    try {
      const { annotation } = await annotationRequest('saveAnnotation', password, { entryId: current.entry.id, versionId: current.version.id, annotation: form })
      setRecords((old) => [...old.filter((r) => r.id !== annotation.id), annotation])
      setMessage('标注已单独保存，未覆盖词条原音标。')
    } catch (err) { setMessage(`保存失败：${err.message}`) } finally { setBusy(false) }
  }
  function change(field, value) { setForm((old) => ({ ...old, [field]: value })) }
  const exports = records.filter((record) => record.ipa).map(({ entryId, versionId, hanzi, village, contributor, audioUrl, ipa, status, reviewer, notes }) =>
    ({ entryId, versionId, hanzi, village, contributor, audioUrl, ipa, status, reviewer, notes }))
  async function exportCorpus() {
    setExporting(true); setMessage('正在下载录音并打包…')
    try { await downloadCorpus(exports); setMessage('录音和标注已打包。') }
    catch (error) { setMessage(`导出失败：${error.message}`) }
    finally { setExporting(false) }
  }

  return <section style={panel}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <h2 style={{ margin: 0, color: '#e8f4ff', fontSize: 20 }}>方言音标标注工作台</h2>
      <button type="button" style={button} onClick={onClose}>关闭</button>
    </div>
    <small>不懂音标也可以先记录听感和疑问。自行整理不等于专业核对。</small>
    <span>录音 {items.length} 份 · 自行整理 {records.filter((r) => r.status === 'draft').length} · 专业核对 {records.filter((r) => r.status === 'reviewed').length}</span>
    <label style={label}>状态筛选<select style={input} value={filter} onChange={(e) => setFilter(e.target.value)}>
      <option value="all">全部</option><option value="pending">待核对</option><option value="draft">自行整理</option><option value="reviewed">专业核对</option>
    </select></label>
    <label style={label}>搜索录音
      <input type="search" style={input} value={query} maxLength={100} onChange={(e) => setQuery(e.target.value)}
        placeholder="汉字、释义、拼音、村名、贡献者、分类" />
    </label>
    <small>支持简繁互搜和模糊匹配，找到 {visible.length} 份录音。</small>
    <label style={label}>选择录音<select style={input} value={visible.some((i) => i.key === selected) ? selected : ''}
      onChange={(e) => { const item = items.find((i) => i.key === e.target.value); if (item) select(item) }}>
      <option value="">{visible.length ? '请选择词条录音' : '没有匹配的录音'}</option>
      {visible.map((item) => <option key={item.key} value={item.key}>{item.entry.hanzi} · {item.version.villageLabel || '未标注'} · {item.version.contributor || '匿名'}</option>)}
    </select></label>
    {current && <form style={panel} onSubmit={save}>
      <strong>{current.entry.hanzi} · {current.version.villageLabel} · {current.version.contributor}</strong>
      <span>原始录音</span><audio controls preload="none" src={playable(current.version.audioUrl)} style={{ width: '100%' }} />
      <button type="button" style={button} onClick={() => setShowPitch((v) => !v)}>{showPitch ? '隐藏音高曲线' : '查看音高曲线'}</button>
      {showPitch && <PitchPlot source={playable(current.version.audioUrl)} />}
      <label style={label}>标注 IPA（不确定可留空）<input style={input} maxLength={240} value={form.ipa} onChange={(e) => change('ipa', e.target.value)} /></label>
      <IpaAssistant source={playable(current.version.audioUrl)} value={form.ipa} onChange={(v) => change('ipa', v)} />
      <label style={label}>标注状态<select style={input} value={form.status} onChange={(e) => change('status', e.target.value)}>
        <option value="pending">待核对</option><option value="draft">自行整理（未专业核对）</option><option value="reviewed">专业核对</option>
      </select></label>
      {form.status === 'reviewed' && <label style={label}>专业核对者姓名<input style={input} maxLength={80} value={form.reviewer} onChange={(e) => change('reviewer', e.target.value)} required /></label>}
      <label style={label}>备注（听感、疑问或村庄差异）<textarea style={input} maxLength={3000} value={form.notes} onChange={(e) => change('notes', e.target.value)} /></label>
      <button style={button} disabled={busy} type="submit">{busy ? '保存中' : '保存标注'}</button>
    </form>}
    {message && <p role="status">{message}</p>}
    <button type="button" style={button} disabled={!exports.length} onClick={() => downloadJsonl(exports)}>导出有音标的标注（JSONL）</button>
    <button type="button" style={button} disabled={!exports.length || exporting} onClick={exportCorpus}>
      {exporting ? '正在打包' : '导出录音和标注（ZIP）'}
    </button>
    <small>导出包含状态和录音链接；训练前须筛选经专业核对且获授权的资料。</small>
  </section>
}
