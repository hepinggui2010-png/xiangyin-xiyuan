import React, { useEffect, useRef, useState } from 'react'
import { decodeRecording, synthesizeIpa } from './ipaTools'

export default function IpaAssistant({ source, value, onChange }) {
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState('')
  const [notice, setNotice] = useState('')
  const [audioUrl, setAudioUrl] = useState('')
  const [synthesizing, setSynthesizing] = useState(false)
  const audioUrlRef = useRef('')
  const listenId = useRef(0)
  const worker = useRef(null)
  const timer = useRef(null)

  function stop() {
    worker.current?.terminate()
    worker.current = null
    clearTimeout(timer.current)
  }
  useEffect(() => () => stop(), [])
  useEffect(() => {
    stop(); listenId.current++
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
    audioUrlRef.current = ''; setAudioUrl(''); setSynthesizing(false)
    setDraft(''); setStatus(''); setNotice('')
  }, [source])
  useEffect(() => () => { listenId.current++; if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current) }, [])

  async function recognize() {
    setStatus('正在读取录音'); setNotice('')
    try {
      const samples = await decodeRecording(source)
      if (samples.length > 16000 * 30) throw new Error('请使用不超过30秒的录音。')
      const instance = new Worker(new URL('./ipaWorker.js', import.meta.url), { type: 'module' })
      worker.current = instance
      timer.current = setTimeout(() => { stop(); setStatus(''); setNotice('识别超时，请检查网络后重试。') }, 300000)
      instance.onmessage = ({ data }) => {
        if (data.status === 'done') {
          stop(); setStatus(''); setDraft(data.ipa || '')
          setNotice(data.ipa ? '候选音标待核对，不会自动保存。模型可能遗漏声调及方言音素。' : '未识别到音素，请检查录音。')
        } else if (data.status === 'error') {
          stop(); setStatus(''); setNotice(`识别失败：${data.error}`)
        } else setStatus(data.status === 'loading' ? '正在加载模型（首次下载较大）' : '正在识别音素')
      }
      instance.onerror = () => { stop(); setStatus(''); setNotice('识别组件无法运行，请检查网络或换用电脑浏览器。') }
      instance.postMessage({ samples }, [samples.buffer])
    } catch (error) { stop(); setStatus(''); setNotice(error.message || '识别失败。') }
  }

  async function listen(text) {
    const id = ++listenId.current
    setSynthesizing(true)
    setNotice('正在准备合成音…')
    try {
      const { blob, omittedTone } = await synthesizeIpa(text)
      if (id !== listenId.current) return
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
      const url = URL.createObjectURL(blob)
      audioUrlRef.current = url; setAudioUrl(url)
      setNotice(omittedTone ? '合成音未还原声调或重音。请点击下方播放，仅供粗略对照。' : '请点击下方播放。合成音使用近似音素，不代表方言或音标准确。')
    } catch (error) { if (id === listenId.current) setNotice(error.message || '合成失败。') }
    finally { if (id === listenId.current) setSynthesizing(false) }
  }

  return <div style={{ display: 'grid', gap: 8, padding: 10, border: '1px solid #25465e', borderRadius: 8 }}>
    <strong style={{ color: '#a8c7d9', fontSize: 14 }}>音标辅助（实验）</strong>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button type="button" disabled={!source || Boolean(status)} onClick={recognize}>自动识别 IPA</button>
      {value && <button type="button" disabled={synthesizing} onClick={() => listen(value)}>试听已填音标</button>}
    </div>
    {status && <span style={{ color: '#a8c7d9' }}>{status}</span>}
    {draft && <>
      <label style={{ display: 'grid', gap: 5, color: '#a8c7d9' }}>候选 IPA（可修改）
        <input value={draft} maxLength={240} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" disabled={synthesizing} onClick={() => listen(draft)}>试听候选音标</button>
        <button type="button" onClick={() => { onChange(draft); setNotice('已填入 IPA 栏，请保存词条后生效。') }}>填入 IPA 栏</button>
      </div>
    </>}
    {audioUrl && <audio key={audioUrl} controls src={audioUrl} style={{ width: '100%' }} />}
    {notice && <span role="status" style={{ color: '#a8c7d9', fontSize: 13 }}>{notice}</span>}
    <small style={{ color: '#a8c7d9' }}>请以原音为准。识别可能漏掉方言音素，合成器不能还原声调，不适合据此确认音标。</small>
  </div>
}
