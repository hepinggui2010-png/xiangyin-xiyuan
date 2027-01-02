import React, { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, ScrollText, Trash2 } from 'lucide-react'

const categories = ['故事', '顺口溜', '成语', '谚语', '歇后语', '其他']
const initialForm = { title: '', category: '故事', transcript: '', interpretation: '', village: '桐荣村', custom: '', contributor: '' }

async function request(action, data = {}) {
  const response = await fetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...data }) })
  let result
  try { result = await response.json() } catch { throw new Error('民俗服务暂时无法响应，请稍后重试。') }
  if (!response.ok) throw new Error(result.error || '操作失败，请稍后重试。')
  return result
}

async function uploadRecording(blob) {
  if (blob.size > 3 * 1024 * 1024) throw new Error('录音超过 3 MB，请分成较短的几段分别保存。')
  const reportedType = blob.type.split(';')[0].toLowerCase() || 'audio/webm'
  const type = reportedType === 'video/webm' ? 'audio/webm'
    : reportedType === 'video/mp4' ? 'audio/mp4' : reportedType
  if (!['audio/webm', 'audio/mp4', 'audio/ogg'].includes(type)) throw new Error('当前录音格式不支持上传，请换用其他浏览器。')
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('录音读取失败，请重试。'))
    reader.readAsDataURL(blob)
  })
  const response = await fetch('/api/upload-folklore-audio', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contentType: type, data }) })
  let result
  try { result = await response.json() } catch { throw new Error('录音上传服务暂时无法响应，请稍后重试。') }
  if (!response.ok || !result.url) throw new Error(result.error || '录音上传失败。')
  return result.url
}

export default function FolkloreView({ recorder, RecorderPanel, villages, styles, contributorOptions, adminActive, adminPassword, playableAudioUrl }) {
  const [form, setForm] = useState(initialForm)
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [listError, setListError] = useState('')
  const [selected, setSelected] = useState(null)

  useEffect(() => {
    let active = true
    request('listFolklore').then((result) => {
      if (!active) return
      setItems(result.items || [])
      const id = new URLSearchParams(window.location.search).get('folklore')
      if (id) setSelected((result.items || []).find((item) => item.id === id) || null)
    })
      .catch((err) => { if (active) setListError(err.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    function onPopState() {
      const id = new URLSearchParams(window.location.search).get('folklore')
      setSelected(items.find((item) => item.id === id) || null)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [items])

  function openItem(item) {
    const url = new URL(window.location.href)
    url.searchParams.set('folklore', item.id)
    window.history.pushState(null, '', url)
    setSelected(item); setError(''); window.scrollTo(0, 0)
  }

  function closeItem() {
    const url = new URL(window.location.href)
    url.searchParams.delete('folklore')
    window.history.replaceState(null, '', url)
    setSelected(null); setError('')
  }

  function change(key, value) {
    setForm((current) => ({ ...current, [key]: value }))
    setError('')
    setNotice('')
  }

  async function submit(event) {
    event.preventDefault()
    const villageLabel = form.village === '其他' ? form.custom.trim() || '其他' : form.village
    if (!form.title.trim() || !form.transcript.trim() || !villageLabel) {
      setError('请填写标题、文字记录和村庄。')
      return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      const audioUrl = recorder.audioBlob ? await uploadRecording(recorder.audioBlob) : ''
      const { item } = await request('createFolklore', { item: { ...form, villageLabel, audioUrl } })
      setItems((current) => [item, ...current])
      setForm(initialForm); recorder.clearRecording(); setNotice('民俗记录已保存。')
    } catch (err) { setError(err.message || '保存失败，请重试。') }
    finally { setBusy(false) }
  }

  async function remove(item) {
    if (!window.confirm(`确定删除“${item.title}”吗？此操作无法撤销。`)) return
    setBusy(true); setError('')
    try {
      await request('deleteFolklore', { id: item.id, adminPassword })
      setItems((current) => current.filter((entry) => entry.id !== item.id)); closeItem()
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  const field = (label, key, multiline = false, maxLength = 30000) => (
    <label style={styles.field}><span style={styles.label}>{label}</span>
      {multiline ? <textarea style={{ ...styles.input, ...styles.textarea, minHeight: 110 }} value={form[key]}
        maxLength={maxLength} onChange={(event) => change(key, event.target.value)} />
        : <input style={styles.input} value={form[key]} maxLength={maxLength} onChange={(event) => change(key, event.target.value)} />}
    </label>
  )

  if (selected) return <section style={styles.form}>
    <button type="button" style={styles.secondaryButton} onClick={closeItem}><ArrowLeft size={18} /> 返回民俗</button>
    <h2 style={styles.viewTitle}>{selected.title}</h2>
    <div style={styles.label}>{selected.category} · {selected.villageLabel} · {selected.contributor} · {new Date(selected.createdAt).toLocaleDateString('zh-CN')}</div>
    {selected.audioUrl && <audio src={playableAudioUrl(selected.audioUrl)} controls preload="none" style={{ width: '100%' }} />}
    <h3 style={styles.label}>文字记录</h3><div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8, overflowWrap: 'anywhere' }}>{selected.transcript}</div>
    <h3 style={styles.label}>解读与背景</h3><div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8, overflowWrap: 'anywhere' }}>{selected.interpretation || '暂无解读'}</div>
    {adminActive && <button type="button" disabled={busy} style={styles.secondaryButton} onClick={() => remove(selected)}><Trash2 size={16} /> 删除记录</button>}
    {error && <p style={styles.errorText}>{error}</p>}
  </section>

  return <section style={styles.form}>
    <h2 style={styles.viewTitle}>民俗记录</h2>
    <form style={styles.form} onSubmit={submit}>
      {field('标题（必填）', 'title', false, 100)}
      <label style={styles.field}><span style={styles.label}>类别</span><select style={styles.input} value={form.category}
        onChange={(event) => change('category', event.target.value)}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
      <label style={styles.field}><span style={styles.label}>村庄（必填）</span><select style={styles.input} value={form.village}
        onChange={(event) => change('village', event.target.value)}>{[...villages, '其他'].map((village) => <option key={village}>{village}</option>)}</select></label>
      {form.village === '其他' && field('其他地点或方言名称（可选，最多20字）', 'custom', false, 20)}
      <label style={styles.field}><span style={styles.label}>贡献者（可选）</span><input style={styles.input} list="folklore-contributors"
        value={form.contributor} maxLength={40} onChange={(event) => change('contributor', event.target.value)} placeholder="匿名" />
        <datalist id="folklore-contributors">{contributorOptions.map((name) => <option key={name} value={name} />)}</datalist></label>
      <RecorderPanel recorder={recorder} />
      {field('方言文字记录（必填）', 'transcript', true)}
      {field('解读与背景（可选）', 'interpretation', true)}
      {error && <p role="alert" style={styles.errorText}>{error}</p>}
      {notice && <p role="status" style={styles.successText}>{notice}</p>}
      <button type="submit" disabled={busy || recorder.recording} style={styles.submitButton}>{busy ? '保存中…' : '保存民俗记录'}</button>
    </form>
    <h2 style={styles.viewTitle}>已保存的民俗</h2>
    {loading && <p>正在加载…</p>}
    {listError && <p style={styles.errorText}>{listError}</p>}
    {!loading && !listError && !items.length && <p>还没有民俗记录。</p>}
    {items.map((item) => <button type="button" key={item.id} onClick={() => openItem(item)}
      style={{ display: 'grid', gap: 8, width: '100%', textAlign: 'left', background: '#11263a', color: 'inherit',
        border: '1px solid #25465e', borderRadius: 8, padding: 14, cursor: 'pointer', font: 'inherit' }}>
      <strong style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>{item.title}<ChevronRight size={18} /></strong>
      <span style={styles.label}><ScrollText size={14} style={{ verticalAlign: 'middle' }} /> {item.category} · {item.villageLabel} · {item.contributor}</span>
      <span style={{ fontSize: 14, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{item.transcript.slice(0, 80)}{item.transcript.length > 80 ? '…' : ''}</span>
      <span style={styles.label}>{item.audioUrl ? '有录音' : '无录音'}</span>
    </button>)}
  </section>
}
