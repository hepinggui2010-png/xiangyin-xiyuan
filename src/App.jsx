import {
  AudioLines,
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Heart,
  Loader2,
  Lock,
  LogOut,
  Mic,
  Pause,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  UserRound,
  Volume2,
  X,
} from 'lucide-react'
import React, { useEffect, useMemo, useRef, useState } from 'react'

const VILLAGES = [
  '桐荣村',
  '都团村',
  '溪源村',
  '东溪村',
  '大岭村',
  '鲇坑村',
  '蒋坊村',
  '楚尾村',
  '上坪村',
]

const EMPTY_FORM = {
  tags: [],
  tagInput: '',
  hanzi: '',
  mandarin: '',
  pinyin: '',
  village: VILLAGES[0],
  villageCustom: '',
  contributor: '',
}

const tabs = [
  { id: 'record', label: '录音', icon: Mic },
  { id: 'library', label: '词库', icon: BookOpen },
  { id: 'search', label: '搜索', icon: Search },
  { id: 'stats', label: '统计', icon: BarChart3 },
]

const palette = {
  page: '#0E0C09',
  panel: '#161208',
  panelSoft: '#1d170d',
  border: '#2a2310',
  gold: '#D4AF37',
  goldSoft: '#B8A070',
  text: '#F0E6C8',
  dim: '#9f8b63',
  brown: '#7a6a4a',
  ink: '#080705',
  jade: '#88b28a',
  red: '#c76f55',
}

function todayString(date = new Date()) {
  return date.toISOString().slice(0, 10)
}

function cleanText(value) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
}

function safeFilePart(value) {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|#%&{}$!'@+=`]/g, '')
    .replace(/\s+/g, '-')
  return encodeURIComponent(cleaned || 'entry').slice(0, 80)
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const result = String(reader.result || '')
      resolve(result.includes(',') ? result.split(',')[1] : result)
    }
    reader.onerror = () => reject(new Error('录音读取失败，请重录一次。'))
    reader.readAsDataURL(blob)
  })
}

async function fetchWithTimeout(url, options, timeoutMs = 25000) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('录音上传等待太久，请检查网络后再试。')
    }
    throw error
  } finally {
    window.clearTimeout(timeout)
  }
}

function withTimeout(promise, timeoutMs, message) {
  let timeoutId
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs)
  })

  return Promise.race([promise, timeoutPromise]).finally(() => {
    window.clearTimeout(timeoutId)
  })
}

function formatSeconds(seconds) {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function normalize(value) {
  return String(value || '').trim().toLowerCase()
}

function readLikedEntries() {
  try {
    return JSON.parse(localStorage.getItem('xiangyin-xiyuan-liked') || '[]')
  } catch {
    return []
  }
}

function playableAudioUrl(url) {
  try {
    const parsed = new URL(url)
    if (parsed.hostname.endsWith('.public.blob.vercel-storage.com')) {
      return parsed.pathname
    }
  } catch {}
  return url
}

function makeEntryPayload(form, audioUrl, createdAt = Date.now()) {
  const villageCustom = cleanText(form.villageCustom)
  const villageLabel = form.village === '其他' ? villageCustom : form.village

  return {
    tags: collectTags(form.tags, form.tagInput),
    hanzi: cleanText(form.hanzi),
    mandarin: cleanText(form.mandarin),
    pinyin: cleanText(form.pinyin),
    village: form.village,
    villageCustom,
    villageLabel,
    contributor: cleanText(form.contributor) || '匿名',
    audioUrl,
    likes: 0,
    timestamp: todayString(new Date(createdAt)),
    createdAt,
  }
}

function collectTags(tags, input = '') {
  const candidates = [...(Array.isArray(tags) ? tags : []), ...String(input).split(/[\s,，#]+/)]
  return [...new Set(candidates
    .filter((tag) => typeof tag === 'string')
    .map((tag) => tag.trim().replace(/^#+/, ''))
    .filter((tag) => tag && tag.length <= 60 && !tag.includes('#')))]
}

function useRecorder() {
  const [recording, setRecording] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)
  const [waveBars, setWaveBars] = useState(Array.from({ length: 24 }, () => 12))
  const [audioBlob, setAudioBlob] = useState(null)
  const [audioUrl, setAudioUrl] = useState('')
  const [error, setError] = useState('')

  const mediaRecorderRef = useRef(null)
  const mediaStreamRef = useRef(null)
  const chunksRef = useRef([])
  const intervalRef = useRef(null)
  const animationRef = useRef(null)
  const audioContextRef = useRef(null)
  const analyserRef = useRef(null)
  const audioUrlRef = useRef('')

  function setPreviewUrl(nextUrl) {
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
    audioUrlRef.current = nextUrl
    setAudioUrl(nextUrl)
  }

  function stopAudioGraph() {
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current)
      animationRef.current = null
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => undefined)
      audioContextRef.current = null
    }
    analyserRef.current = null
  }

  function setupAudioGraph(stream) {
    const AudioContext = window.AudioContext || window.webkitAudioContext
    if (!AudioContext) return

    const audioContext = new AudioContext()
    const source = audioContext.createMediaStreamSource(stream)
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 64
    source.connect(analyser)

    audioContextRef.current = audioContext
    analyserRef.current = analyser

    const data = new Uint8Array(analyser.frequencyBinCount)
    const animate = () => {
      analyser.getByteFrequencyData(data)
      const nextBars = Array.from({ length: 24 }, (_, index) => {
        const value = data[index % data.length] || 0
        return 8 + Math.round((value / 255) * 38)
      })
      setWaveBars(nextBars)
      animationRef.current = requestAnimationFrame(animate)
    }

    animate()
  }

  async function startRecording() {
    setError('')

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('当前浏览器不支持录音，请换用新版 Chrome、Edge 或 Safari。')
      return
    }

    try {
      setPreviewUrl('')
      setAudioBlob(null)
      setRecordSeconds(0)

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm'
      const recorder = new MediaRecorder(stream, { mimeType: preferredMime })
      chunksRef.current = []

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' })
        const previewUrl = URL.createObjectURL(blob)
        setAudioBlob(blob)
        setPreviewUrl(previewUrl)
        stream.getTracks().forEach((track) => track.stop())
        mediaStreamRef.current = null
        stopAudioGraph()
        setRecording(false)
      }

      mediaRecorderRef.current = recorder
      setupAudioGraph(stream)
      recorder.start()
      setRecording(true)

      intervalRef.current = setInterval(() => {
        setRecordSeconds((current) => current + 1)
      }, 1000)
    } catch (recordError) {
      setError(recordError.message || '无法打开麦克风，请检查浏览器权限。')
      setRecording(false)
      stopAudioGraph()
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
      mediaStreamRef.current = null
    }
  }

  function stopRecording() {
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    }
  }

  function clearRecording() {
    setPreviewUrl('')
    setAudioBlob(null)
    setRecordSeconds(0)
    setWaveBars(Array.from({ length: 24 }, () => 12))
    setError('')
  }

  useEffect(() => {
    return () => {
      stopAudioGraph()
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  return {
    recording,
    recordSeconds,
    waveBars,
    audioBlob,
    audioUrl,
    error,
    startRecording,
    stopRecording,
    clearRecording,
  }
}

async function uploadAudioBlob(audioBlob, hanzi) {
  const createdAt = Date.now()
  const base64Audio = await blobToBase64(audioBlob)
  const uploadResponse = await fetchWithTimeout('/api/upload-audio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pathname: `audio/${createdAt}-${safeFilePart(hanzi)}.webm`,
      contentType: 'audio/webm',
      data: base64Audio,
    }),
  })
  const uploadText = await uploadResponse.text()
  let uploadResult
  try {
    uploadResult = JSON.parse(uploadText)
  } catch {
    throw new Error('录音上传服务暂时无法响应（HTTP ' + uploadResponse.status + '），请稍后再试。')
  }

  if (!uploadResponse.ok || !uploadResult?.url) {
    throw new Error(uploadResult?.error || '录音上传失败')
  }

  return uploadResult.url
}

function App() {
  const [activeTab, setActiveTab] = useState('record')
  const [entries, setEntries] = useState([])
  const [loadingEntries, setLoadingEntries] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState(EMPTY_FORM)
  const [formError, setFormError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitStatus, setSubmitStatus] = useState('')
  const [searchText, setSearchText] = useState('')
  const [villageFilter, setVillageFilter] = useState('全部')
  const [contributorFilter, setContributorFilter] = useState('')
  const [likedIds, setLikedIds] = useState(() => new Set(readLikedEntries()))
  const [adminOpen, setAdminOpen] = useState(false)
  const [adminActive, setAdminActive] = useState(false)
  const [adminPassword, setAdminPassword] = useState('')
  const [adminError, setAdminError] = useState('')
  const [adminNotice, setAdminNotice] = useState('')
  const [adminVerifying, setAdminVerifying] = useState(false)
  const [adminEditing, setAdminEditing] = useState(null)
  const [deletingId, setDeletingId] = useState('')

  const recorder = useRecorder()

  useEffect(() => {
    let unsubscribe = () => undefined
    let cancelled = false

    import('./firebase')
      .then(({ subscribeToEntries }) => {
        if (cancelled) return
        unsubscribe = subscribeToEntries(
          (items) => {
            setEntries(items)
            setLoadingEntries(false)
            setLoadError('')
          },
          (error) => {
            setLoadError(error.message || '词库加载失败')
            setLoadingEntries(false)
          },
        )
      })
      .catch((error) => {
        if (cancelled) return
        setLoadError(error.message || '词库加载失败')
        setLoadingEntries(false)
      })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const stats = useMemo(() => {
    const villageCounts = new Map()
    const contributorCounts = new Map()
    const tagCounts = new Map()

    entries.forEach((entry) => {
      const village = entry.villageLabel || entry.village || '未标注'
      villageCounts.set(village, (villageCounts.get(village) || 0) + 1)

      const contributor = entry.contributor || '匿名'
      contributorCounts.set(contributor, (contributorCounts.get(contributor) || 0) + 1)
      collectTags(entry.tags).forEach((tag) => {
        tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
      })
    })

    return {
      total: entries.length,
      villageCovered: villageCounts.size,
      contributors: contributorCounts.size,
      villageCounts: Array.from(villageCounts.entries()).sort((a, b) => b[1] - a[1]),
      contributorsRank: Array.from(contributorCounts.entries()).sort((a, b) => b[1] - a[1]),
      tagCounts: Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')),
    }
  }, [entries])

  const tagOptions = useMemo(() => stats.tagCounts.map(([tag]) => tag), [stats])

  const contributorNames = useMemo(
    () =>
      Array.from(
        new Set(
          entries
            .map((entry) => cleanText(entry.contributor))
            .filter((name) => name && name !== '匿名'),
        ),
      ).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [entries],
  )

  const filteredEntries = useMemo(() => {
    const keyword = normalize(searchText)

    return entries.filter((entry) => {
      const villageLabel = entry.villageLabel || entry.village || ''
      const contributor = cleanText(entry.contributor) || '匿名'
      const textMatches =
        !keyword ||
        [entry.hanzi, entry.mandarin, entry.pinyin, villageLabel]
          .map(normalize)
          .some((value) => value.includes(keyword))
      const villageMatches = villageFilter === '全部' || villageLabel === villageFilter
      const contributorMatches = !contributorFilter || contributor === contributorFilter
      return textMatches && villageMatches && contributorMatches
    })
  }, [entries, searchText, villageFilter, contributorFilter])

  function updateForm(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setFormError('')
    setSuccessMessage('')
  }

  function handleSelectContributor(name) {
    setContributorFilter(name)
    setSearchText('')
    setVillageFilter('全部')
    setActiveTab('search')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setFormError('')
    setSuccessMessage('')
    setSubmitStatus('')

    const createdAt = Date.now()
    const payload = makeEntryPayload(form, null, createdAt)

    if (!payload.hanzi || !payload.mandarin || !payload.villageLabel) {
      setFormError('请填写汉字、普通话释义和村庄。')
      return
    }

    setSubmitting(true)

    try {
      let uploadedAudioUrl = null

      if (recorder.audioBlob) {
        setSubmitStatus('正在读取录音')
        setSubmitStatus('正在上传录音')
        uploadedAudioUrl = await uploadAudioBlob(recorder.audioBlob, payload.hanzi)
      }

      setSubmitStatus('正在保存词条')
      const { createEntry } = await import('./firebase')
      const createdEntry = await withTimeout(
        createEntry({ ...payload, audioUrl: uploadedAudioUrl }),
        25000,
        '词条保存等待太久，请检查 Firebase 权限后再试。',
      )
      setEntries((current) => [
        { ...payload, audioUrl: uploadedAudioUrl, id: createdEntry.id },
        ...current,
      ])

      setForm(EMPTY_FORM)
      recorder.clearRecording()
      setSubmitStatus('')
      setSuccessMessage('词条已保存到乡音溪源。')
      setActiveTab('library')
    } catch (error) {
      setFormError(error.message || '提交失败，请稍后再试。')
    } finally {
      setSubmitting(false)
      setSubmitStatus('')
    }
  }

  async function handleLike(entryId) {
    if (likedIds.has(entryId)) return

    try {
      const { likeEntry } = await import('./firebase')
      await likeEntry(entryId)
      const next = new Set(likedIds)
      next.add(entryId)
      setLikedIds(next)
      localStorage.setItem('xiangyin-xiyuan-liked', JSON.stringify(Array.from(next)))
    } catch (error) {
      setLoadError(error.message || '点赞失败')
    }
  }

  async function handleAdminLogin(event) {
    event.preventDefault()
    setAdminError('')
    setAdminNotice('')
    setAdminVerifying(true)

    try {
      const { verifyAdmin } = await import('./firebase')
      const result = await verifyAdmin(adminPassword)
      setAdminActive(true)
      setAdminOpen(false)
      setAdminNotice(result.serviceAccountReady ? '' : '管理服务账号还没配置，暂时不能修改或删除。')
    } catch (error) {
      setAdminError(error.message || '管理密码验证失败')
    } finally {
      setAdminVerifying(false)
    }
  }

  function handleAdminLogout() {
    setAdminActive(false)
    setAdminPassword('')
    setAdminNotice('')
    setAdminEditing(null)
  }

  async function handleSaveEditedEntry(nextEntry, audioBlob, removeAudio) {
    let audioUrl = removeAudio ? null : nextEntry.audioUrl || null

    if (audioBlob) {
      audioUrl = await uploadAudioBlob(audioBlob, nextEntry.hanzi)
    }

    const payload = {
      ...nextEntry,
      audioUrl,
      timestamp: nextEntry.timestamp || todayString(),
    }

    const { updateEntry } = await import('./firebase')
    const result = await updateEntry(nextEntry.id, payload, adminPassword)
    const savedEntry = result.entry || payload

    setEntries((current) =>
      current.map((entry) => (entry.id === nextEntry.id ? { ...entry, ...savedEntry, id: entry.id } : entry)),
    )
    setAdminEditing(null)
  }

  async function handleDeleteEntry(entry) {
    const confirmed = window.confirm(`确认删除「${entry.hanzi}」？`)
    if (!confirmed) return

    setDeletingId(entry.id)
    setLoadError('')

    try {
      const { deleteEntry } = await import('./firebase')
      await deleteEntry(entry.id, adminPassword)
      setEntries((current) => current.filter((item) => item.id !== entry.id))
    } catch (error) {
      setLoadError(error.message || '删除失败')
    } finally {
      setDeletingId('')
    }
  }

  return (
    <main style={styles.page}>
      <section style={styles.phoneFrame}>
        <header style={styles.header}>
          <div>
            <p style={styles.eyebrow}>溪源乡方言声音档案</p>
            <h1 style={styles.title}>乡音溪源</h1>
          </div>
          <button
            type="button"
            title={adminActive ? '管理模式已开启' : '管理模式'}
            onClick={() => setAdminOpen(true)}
            style={{ ...styles.headerSeal, ...(adminActive ? styles.headerSealActive : null) }}
          >
            <ShieldCheck size={24} />
          </button>
        </header>

        {adminNotice && <p style={styles.adminNotice}>{adminNotice}</p>}

        <div style={styles.content}>
          {activeTab === 'record' && (
            <RecordView
              form={form}
              formError={formError}
              successMessage={successMessage}
              submitting={submitting}
              submitStatus={submitStatus}
              recorder={recorder}
              contributorOptions={contributorNames}
              tagOptions={tagOptions}
              onChange={updateForm}
              onSubmit={handleSubmit}
            />
          )}

          {activeTab === 'library' && (
            <LibraryView
              entries={entries}
              loading={loadingEntries}
              loadError={loadError}
              likedIds={likedIds}
              adminActive={adminActive}
              deletingId={deletingId}
              onLike={handleLike}
              onEdit={setAdminEditing}
              onDelete={handleDeleteEntry}
            />
          )}

          {activeTab === 'search' && (
            <SearchView
              entries={filteredEntries}
              searchText={searchText}
              villageFilter={villageFilter}
              contributorFilter={contributorFilter}
              likedIds={likedIds}
              adminActive={adminActive}
              deletingId={deletingId}
              onSearch={setSearchText}
              onVillageFilter={setVillageFilter}
              onClearContributor={() => setContributorFilter('')}
              onLike={handleLike}
              onEdit={setAdminEditing}
              onDelete={handleDeleteEntry}
            />
          )}

          {activeTab === 'stats' && (
            <StatsView stats={stats} onSelectContributor={handleSelectContributor} />
          )}
        </div>

        <nav style={styles.tabBar} aria-label="主导航">
          {tabs.map((tab) => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                title={tab.label}
                onClick={() => setActiveTab(tab.id)}
                style={{ ...styles.tabButton, ...(active ? styles.tabButtonActive : null) }}
              >
                <Icon size={20} strokeWidth={active ? 2.5 : 2} />
                <span style={styles.tabLabel}>{tab.label}</span>
              </button>
            )
          })}
        </nav>

        {adminOpen && (
          <AdminPanel
            active={adminActive}
            password={adminPassword}
            error={adminError}
            verifying={adminVerifying}
            onPassword={setAdminPassword}
            onLogin={handleAdminLogin}
            onLogout={handleAdminLogout}
            onClose={() => setAdminOpen(false)}
          />
        )}

        {adminEditing && (
          <EditEntryDialog
            entry={adminEditing}
            contributorOptions={contributorNames}
            tagOptions={tagOptions}
            onSave={handleSaveEditedEntry}
            onClose={() => setAdminEditing(null)}
          />
        )}
      </section>
    </main>
  )
}

function RecordView({
  form,
  formError,
  successMessage,
  submitting,
  submitStatus,
  recorder,
  contributorOptions,
  tagOptions,
  onChange,
  onSubmit,
}) {
  return (
    <form onSubmit={onSubmit} style={styles.form}>
      <EntryFields form={form} onChange={onChange} contributorOptions={contributorOptions} tagOptions={tagOptions} />

      <RecorderPanel recorder={recorder} />

      {formError && <p style={styles.errorText}>{formError}</p>}
      {successMessage && <p style={styles.successText}>{successMessage}</p>}
      {submitting && submitStatus && <p style={styles.statusText}>{submitStatus}</p>}

      <button type="submit" disabled={submitting || recorder.recording} style={styles.submitButton}>
        {submitting ? <Loader2 size={18} style={styles.spinIcon} /> : <Send size={18} />}
        {submitting ? '保存中' : '保存词条'}
      </button>
    </form>
  )
}

function EntryFields({ form, onChange, contributorOptions = [], tagOptions = [] }) {
  return (
    <>
      <Field label="汉字" required>
        <input
          value={form.hanzi}
          onChange={(event) => onChange('hanzi', event.target.value)}
          placeholder="例：食饭"
          style={styles.input}
          maxLength={40}
        />
      </Field>

      <Field label="普通话释义" required>
        <textarea
          value={form.mandarin}
          onChange={(event) => onChange('mandarin', event.target.value)}
          placeholder="例：吃饭"
          style={{ ...styles.input, ...styles.textarea }}
          maxLength={160}
        />
      </Field>

      <div style={styles.twoColumn}>
        <Field label="村庄" required>
          <select
            value={form.village}
            onChange={(event) => onChange('village', event.target.value)}
            style={styles.input}
          >
            {VILLAGES.map((village) => (
              <option key={village}>{village}</option>
            ))}
            <option>其他</option>
          </select>
        </Field>

        <Field label="拼音 / 注音">
          <input
            value={form.pinyin}
            onChange={(event) => onChange('pinyin', event.target.value)}
            placeholder="可选"
            style={styles.input}
            maxLength={120}
          />
        </Field>
      </div>

      {form.village === '其他' && (
        <Field label="自然村名称" required>
          <input
            value={form.villageCustom}
            onChange={(event) => onChange('villageCustom', event.target.value)}
            placeholder="例：石坑自然村"
            style={styles.input}
            maxLength={60}
          />
        </Field>
      )}

      <Field label="贡献者姓名">
        <input
          value={form.contributor}
          onChange={(event) => onChange('contributor', event.target.value)}
          placeholder="留空则为匿名"
          style={styles.input}
          maxLength={40}
          list="contributor-name-options"
        />
        <datalist id="contributor-name-options">
          {contributorOptions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </Field>
      <TagField form={form} onChange={onChange} options={tagOptions} />
    </>
  )
}

function TagField({ form, onChange, options }) {
  const tags = Array.isArray(form.tags) ? form.tags : []
  function addTags() {
    onChange('tags', collectTags(tags, form.tagInput))
    onChange('tagInput', '')
  }
  return (
    <div style={styles.field}>
      <label style={styles.field}>
        <span style={styles.label}>标签</span>
        <input
          value={form.tagInput || ''}
          onChange={(event) => onChange('tagInput', event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              addTags()
            }
          }}
          placeholder="输入或选择标签"
          style={styles.input}
        />
      </label>
      <small style={styles.label}>使用#+標籤名為你要保存的詞條做標記，比如地名就寫「#地名」</small>
      {options.some((tag) => !tags.includes(tag)) && (
        <select
          value=""
          aria-label="选择已有标签"
          style={styles.input}
          onChange={(event) => onChange('tags', collectTags([...tags, event.target.value]))}
        >
          <option value="">选择已有标签</option>
          {options.filter((tag) => !tags.includes(tag)).map((tag) => (
            <option key={tag} value={tag}>#{tag}</option>
          ))}
        </select>
      )}
      <button type="button" onClick={addTags} disabled={!form.tagInput?.trim()} style={styles.secondaryButton}>
        添加标签
      </button>
      <div style={styles.tagList}>
        {tags.map((tag) => (
          <button key={tag} type="button" aria-label={'移除标签 ' + tag}
            onClick={() => onChange('tags', tags.filter((item) => item !== tag))}
            style={styles.tagChip}>
            #{tag} <X size={14} />
          </button>
        ))}
      </div>
    </div>
  )
}

function RecorderPanel({ recorder }) {
  return (
    <section style={styles.recorderPanel}>
      <div style={styles.recorderTop}>
        <div>
          <p style={styles.sectionKicker}>方言发音</p>
          <strong style={styles.timer}>{formatSeconds(recorder.recordSeconds)}</strong>
        </div>
        {recorder.recording ? (
          <button
            type="button"
            title="停止录音"
            onClick={recorder.stopRecording}
            style={{ ...styles.primaryButton, ...styles.stopButton }}
          >
            <Square size={18} fill="currentColor" />
            停止
          </button>
        ) : (
          <button type="button" title="开始录音" onClick={recorder.startRecording} style={styles.primaryButton}>
            <Mic size={18} />
            录音
          </button>
        )}
      </div>

      <div style={styles.waveWrap} aria-hidden="true">
        {recorder.waveBars.map((height, index) => (
          <span
            key={`${height}-${index}`}
            style={{
              ...styles.waveBar,
              height: `${recorder.recording ? height : recorder.audioUrl ? 18 + (index % 5) * 4 : 10}px`,
              opacity: recorder.recording || recorder.audioUrl ? 1 : 0.35,
            }}
          />
        ))}
      </div>

      {recorder.audioUrl && (
        <div style={styles.previewRow}>
          <audio src={recorder.audioUrl} controls style={styles.audioPlayer} />
          <button type="button" title="重录" onClick={recorder.clearRecording} style={styles.iconButton}>
            <RotateCcw size={18} />
          </button>
        </div>
      )}

      {recorder.error && <p style={styles.errorText}>{recorder.error}</p>}
    </section>
  )
}

function LibraryView({
  entries,
  loading,
  loadError,
  likedIds,
  adminActive,
  deletingId,
  onLike,
  onEdit,
  onDelete,
}) {
  if (loading) {
    return (
      <div style={styles.centerState}>
        <Loader2 size={24} style={styles.spinIcon} />
        <span>正在打开词库</span>
      </div>
    )
  }

  return (
    <section style={styles.stack}>
      <div style={styles.viewTitleRow}>
        <h2 style={styles.viewTitle}>词汇库</h2>
        <span style={styles.countPill}>{entries.length} 条</span>
      </div>
      {loadError && <p style={styles.errorText}>{loadError}</p>}
      {entries.length === 0 ? (
        <EmptyState text="还没有词条，先录下第一声乡音。" />
      ) : (
        entries.map((entry) => (
          <EntryCard
            key={entry.id}
            entry={entry}
            liked={likedIds.has(entry.id)}
            adminActive={adminActive}
            deleting={deletingId === entry.id}
            onLike={() => onLike(entry.id)}
            onEdit={() => onEdit(entry)}
            onDelete={() => onDelete(entry)}
          />
        ))
      )}
    </section>
  )
}

function SearchView({
  entries,
  searchText,
  villageFilter,
  contributorFilter,
  likedIds,
  adminActive,
  deletingId,
  onSearch,
  onVillageFilter,
  onClearContributor,
  onLike,
  onEdit,
  onDelete,
}) {
  return (
    <section style={styles.stack}>
      <div style={styles.searchPanel}>
        <label style={styles.searchBox}>
          <Search size={18} />
          <input
            value={searchText}
            onChange={(event) => onSearch(event.target.value)}
            placeholder="汉字、释义、拼音、村名"
            style={styles.searchInput}
          />
        </label>
        <select
          value={villageFilter}
          onChange={(event) => onVillageFilter(event.target.value)}
          style={styles.input}
        >
          <option>全部</option>
          {VILLAGES.map((village) => (
            <option key={village}>{village}</option>
          ))}
        </select>
      </div>

      <div
        style={{
          ...styles.viewTitleRow,
          ...(contributorFilter ? styles.contributorViewTitleRow : null),
        }}
      >
        <h2
          style={{
            ...styles.viewTitle,
            ...(contributorFilter ? styles.contributorViewTitle : null),
          }}
        >
          {contributorFilter ? `${contributorFilter}的词条` : '搜索结果'}
        </h2>
        {contributorFilter && (
          <button
            type="button"
            onClick={onClearContributor}
            style={styles.clearFilterButton}
          >
            <X size={15} />
            显示全部
          </button>
        )}
        <span style={styles.countPill}>{entries.length} 条</span>
      </div>

      {entries.length === 0 ? (
        <EmptyState text="没有匹配的词条。" />
      ) : (
        entries.map((entry) => (
          <EntryCard
            key={entry.id}
            entry={entry}
            liked={likedIds.has(entry.id)}
            adminActive={adminActive}
            deleting={deletingId === entry.id}
            onLike={() => onLike(entry.id)}
            onEdit={() => onEdit(entry)}
            onDelete={() => onDelete(entry)}
          />
        ))
      )}
    </section>
  )
}

function StatsView({ stats, onSelectContributor }) {
  const maxVillageCount = Math.max(1, ...stats.villageCounts.map(([, count]) => count))

  return (
    <section style={styles.stack}>
      <div style={styles.metricsGrid}>
        <Metric label="词汇总数" value={stats.total} />
        <Metric label="覆盖村落" value={stats.villageCovered} />
        <Metric label="贡献者" value={stats.contributors} />
      </div>

      <section style={styles.flatPanel}>
        <h2 style={styles.viewTitle}>各村词汇</h2>
        {stats.villageCounts.length === 0 ? (
          <EmptyState text="统计会在第一条词汇后出现。" />
        ) : (
          <div style={styles.chartList}>
            {stats.villageCounts.map(([village, count]) => (
              <div key={village} style={styles.chartRow}>
                <span style={styles.chartLabel}>{village}</span>
                <div style={styles.chartTrack}>
                  <span
                    style={{
                      ...styles.chartFill,
                      width: `${Math.max(8, (count / maxVillageCount) * 100)}%`,
                    }}
                  />
                </div>
                <strong style={styles.chartValue}>{count}</strong>
              </div>
            ))}
          </div>
        )}
      </section>

      <section style={styles.flatPanel}>
        <h2 style={styles.viewTitle}>活跃贡献者</h2>
        {stats.contributorsRank.length === 0 ? (
          <EmptyState text="等待第一位贡献者。" />
        ) : (
          <div style={styles.rankList}>
            {stats.contributorsRank.slice(0, 8).map(([name, count], index) => (
              <div key={name} style={styles.rankRow}>
                <span style={styles.rankIndex}>{index + 1}</span>
                <button
                  type="button"
                  aria-label={`查看${name}贡献的词条`}
                  onClick={() => onSelectContributor(name)}
                  style={styles.rankName}
                >
                  <UserRound size={16} />
                  {name}
                </button>
                <strong style={styles.rankCount}>{count}</strong>
              </div>
            ))}
          </div>
        )}
      </section>

      <section style={styles.flatPanel}>
        <h2 style={styles.viewTitle}>标签词条统计</h2>
        {stats.tagCounts.length === 0 ? (
          <EmptyState text="还没有标签。" />
        ) : (
          <div style={styles.rankList}>
            {stats.tagCounts.map(([tag, count]) => (
              <div key={tag} style={styles.tagStatRow}>
                <span style={styles.tagStatName}>#{tag}</span>
                <strong style={styles.rankCount}>{count} 条</strong>
              </div>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}

function EntryCard({ entry, liked, adminActive, deleting, onLike, onEdit, onDelete }) {
  const [open, setOpen] = useState(false)
  const village = entry.villageLabel || entry.village || '未标注'

  return (
    <article style={styles.entryCard}>
      <div style={styles.entryTop}>
        <div style={styles.entryMain}>
          <div style={styles.entryTitleRow}>
            <h3 style={styles.entryTitle}>{entry.hanzi}</h3>
            <span style={styles.villageTag}>{village}</span>
          </div>
          {entry.pinyin && <p style={styles.pinyin}>{entry.pinyin}</p>}
          <p style={styles.mandarin}>{entry.mandarin}</p>
          {collectTags(entry.tags).length > 0 && (
            <div style={styles.tagList}>
              {collectTags(entry.tags).map((tag) => (
                <span key={tag} style={styles.tagChip}>#{tag}</span>
              ))}
            </div>
          )}
        </div>
        {entry.audioUrl ? (
          <a title="播放发音" href={playableAudioUrl(entry.audioUrl)} style={styles.playLink}>
            <Volume2 size={18} />
          </a>
        ) : (
          <span title="暂无音频" style={{ ...styles.playLink, ...styles.playLinkMuted }}>
            <Pause size={18} />
          </span>
        )}
      </div>

      <div style={styles.entryActions}>
        <button type="button" onClick={onLike} disabled={liked} style={styles.likeButton}>
          <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
          {entry.likes || 0}
        </button>
        <button type="button" onClick={() => setOpen((current) => !current)} style={styles.detailButton}>
          {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
          详情
        </button>
      </div>

      {adminActive && (
        <div style={styles.adminEntryActions}>
          <button type="button" onClick={onEdit} style={styles.adminEntryButton}>
            <Pencil size={16} />
            {entry.audioUrl ? '编辑' : '补录'}
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={deleting}
            style={{ ...styles.adminEntryButton, ...styles.dangerButton }}
          >
            {deleting ? <Loader2 size={16} style={styles.spinIcon} /> : <Trash2 size={16} />}
            删除
          </button>
        </div>
      )}

      {open && (
        <div style={styles.detailPanel}>
          <span>贡献者：{entry.contributor || '匿名'}</span>
          <span>日期：{entry.timestamp || '未记录'}</span>
          <span>音频：{entry.audioUrl ? '已收录' : '暂无'}</span>
          {entry.audioUrl && <audio controls src={playableAudioUrl(entry.audioUrl)} style={styles.audioPlayer} />}
        </div>
      )}
    </article>
  )
}

function AdminPanel({
  active,
  password,
  error,
  verifying,
  onPassword,
  onLogin,
  onLogout,
  onClose,
}) {
  return (
    <div style={styles.overlay}>
      <section style={styles.dialog}>
        <div style={styles.dialogTop}>
          <h2 style={styles.dialogTitle}>管理模式</h2>
          <button type="button" title="关闭" onClick={onClose} style={styles.iconButton}>
            <X size={18} />
          </button>
        </div>

        {active ? (
          <div style={styles.form}>
            <p style={styles.successText}>管理模式已开启</p>
            <button type="button" onClick={onLogout} style={styles.secondaryButton}>
              <LogOut size={18} />
              退出管理模式
            </button>
          </div>
        ) : (
          <form onSubmit={onLogin} style={styles.form}>
            <Field label="管理密码">
              <input
                value={password}
                onChange={(event) => onPassword(event.target.value)}
                type="password"
                placeholder="请输入管理密码"
                style={styles.input}
                autoFocus
              />
            </Field>
            {error && <p style={styles.errorText}>{error}</p>}
            <button type="submit" disabled={verifying || !password} style={styles.submitButton}>
              {verifying ? <Loader2 size={18} style={styles.spinIcon} /> : <Lock size={18} />}
              进入管理模式
            </button>
          </form>
        )}
      </section>
    </div>
  )
}

function makeEditForm(entry) {
  const village = entry.village || entry.villageLabel || VILLAGES[0]
  const isKnownVillage = VILLAGES.includes(village)
  const isOther = village === '其他' || !isKnownVillage

  return {
    tags: collectTags(entry.tags),
    tagInput: '',
    hanzi: entry.hanzi || '',
    mandarin: entry.mandarin || '',
    pinyin: entry.pinyin || '',
    village: isOther ? '其他' : village,
    villageCustom: entry.villageCustom || (isOther ? entry.villageLabel || village : ''),
    contributor: entry.contributor || '',
    timestamp: entry.timestamp || todayString(),
  }
}

function EditEntryDialog({ entry, contributorOptions, tagOptions, onSave, onClose }) {
  const [form, setForm] = useState(() => makeEditForm(entry))
  const [removeAudio, setRemoveAudio] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const recorder = useRecorder()

  useEffect(() => {
    setForm(makeEditForm(entry))
    setRemoveAudio(false)
    setError('')
    recorder.clearRecording()
  }, [entry.id])

  function updateField(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setError('')
  }

  async function handleSave(event) {
    event.preventDefault()
    const villageCustom = cleanText(form.villageCustom)
    const villageLabel = form.village === '其他' ? villageCustom : form.village
    const nextEntry = {
      ...entry,
      tags: collectTags(form.tags, form.tagInput),
      hanzi: cleanText(form.hanzi),
      mandarin: cleanText(form.mandarin),
      pinyin: cleanText(form.pinyin),
      village: form.village,
      villageCustom,
      villageLabel,
      contributor: cleanText(form.contributor) || '匿名',
      timestamp: cleanText(form.timestamp) || todayString(),
    }

    if (!nextEntry.hanzi || !nextEntry.mandarin || !nextEntry.villageLabel) {
      setError('请填写汉字、普通话释义和村庄。')
      return
    }

    setSaving(true)

    try {
      await onSave(nextEntry, recorder.audioBlob, removeAudio)
      recorder.clearRecording()
    } catch (saveError) {
      setError(saveError.message || '保存修改失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={styles.overlay}>
      <section style={styles.dialog}>
        <div style={styles.dialogTop}>
          <h2 style={styles.dialogTitle}>编辑词条</h2>
          <button type="button" title="关闭" onClick={onClose} style={styles.iconButton}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} style={styles.form}>
          <EntryFields
            form={form}
            onChange={updateField}
            contributorOptions={contributorOptions}
            tagOptions={tagOptions}
          />
          <Field label="日期">
            <input
              value={form.timestamp}
              onChange={(event) => updateField('timestamp', event.target.value)}
              style={styles.input}
              maxLength={20}
            />
          </Field>

          {entry.audioUrl && !removeAudio && !recorder.audioUrl && (
            <div style={styles.currentAudioBox}>
              <span style={styles.label}>当前录音</span>
              <audio src={playableAudioUrl(entry.audioUrl)} controls style={styles.audioPlayer} />
              <button type="button" onClick={() => setRemoveAudio(true)} style={styles.secondaryButton}>
                <Trash2 size={17} />
                移除录音
              </button>
            </div>
          )}

          {removeAudio && !recorder.audioUrl && (
            <button type="button" onClick={() => setRemoveAudio(false)} style={styles.secondaryButton}>
              <RotateCcw size={17} />
              保留原录音
            </button>
          )}

          <RecorderPanel recorder={recorder} />

          {error && <p style={styles.errorText}>{error}</p>}

          <button type="submit" disabled={saving || recorder.recording} style={styles.submitButton}>
            {saving ? <Loader2 size={18} style={styles.spinIcon} /> : <Save size={18} />}
            {saving ? '保存中' : '保存修改'}
          </button>
        </form>
      </section>
    </div>
  )
}

function Field({ label, required, children }) {
  return (
    <label style={styles.field}>
      <span style={styles.label}>
        {label}
        {required && <b style={styles.required}>*</b>}
      </span>
      {children}
    </label>
  )
}

function Metric({ label, value }) {
  return (
    <div style={styles.metric}>
      <strong style={styles.metricValue}>{value}</strong>
      <span style={styles.metricLabel}>{label}</span>
    </div>
  )
}

function EmptyState({ text }) {
  return (
    <div style={styles.emptyState}>
      <AudioLines size={28} />
      <span>{text}</span>
    </div>
  )
}

const styles = {
  tagStatRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    minHeight: 40,
    borderBottom: '1px solid #2a2310',
  },
  tagStatName: {
    color: '#D4AF37',
    overflowWrap: 'anywhere',
    minWidth: 0,
  },
  tagList: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
  },
  tagChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    border: '1px solid #2a2310',
    borderRadius: 8,
    background: '#1d170d',
    color: '#D4AF37',
    padding: '6px 10px',
    font: 'inherit',
    cursor: 'pointer',
  },
  page: {
    minHeight: '100vh',
    background:
      'radial-gradient(circle at 50% -10%, rgba(212,175,55,0.13), transparent 34%), linear-gradient(180deg, #0E0C09 0%, #080705 100%)',
    color: palette.text,
    display: 'flex',
    justifyContent: 'center',
  },
  phoneFrame: {
    width: '100%',
    maxWidth: 480,
    minHeight: '100vh',
    background:
      'linear-gradient(180deg, rgba(22,18,8,0.96), rgba(14,12,9,0.98)), repeating-linear-gradient(90deg, rgba(240,230,200,0.025) 0, rgba(240,230,200,0.025) 1px, transparent 1px, transparent 12px)',
    borderLeft: `1px solid ${palette.border}`,
    borderRight: `1px solid ${palette.border}`,
    position: 'relative',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '28px 20px 18px',
    borderBottom: `1px solid ${palette.border}`,
  },
  eyebrow: {
    margin: 0,
    color: palette.goldSoft,
    fontSize: 13,
    lineHeight: 1.4,
  },
  title: {
    margin: '4px 0 0',
    color: palette.text,
    fontSize: 34,
    lineHeight: 1.08,
    letterSpacing: 0,
    fontWeight: 700,
  },
  headerSeal: {
    width: 48,
    height: 48,
    borderRadius: 8,
    border: `1px solid ${palette.gold}`,
    background: 'transparent',
    color: palette.gold,
    display: 'grid',
    placeItems: 'center',
    cursor: 'pointer',
  },
  headerSealActive: {
    background: 'rgba(212, 175, 55, 0.13)',
    boxShadow: '0 0 0 1px rgba(212, 175, 55, 0.18) inset',
  },
  adminNotice: {
    margin: 0,
    padding: '10px 16px',
    color: '#f0a58d',
    background: 'rgba(199, 111, 85, 0.12)',
    borderBottom: `1px solid ${palette.border}`,
    fontSize: 13,
    lineHeight: 1.45,
  },
  content: {
    padding: '18px 16px 96px',
  },
  form: {
    display: 'grid',
    gap: 14,
  },
  twoColumn: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
    gap: 12,
  },
  field: {
    display: 'grid',
    gap: 7,
  },
  label: {
    color: palette.goldSoft,
    fontSize: 13,
    lineHeight: 1.2,
  },
  required: {
    color: palette.gold,
    marginLeft: 4,
  },
  input: {
    width: '100%',
    minHeight: 44,
    boxSizing: 'border-box',
    borderRadius: 8,
    border: `1px solid ${palette.border}`,
    background: '#100d08',
    color: palette.text,
    padding: '10px 12px',
    font: 'inherit',
    outline: 'none',
  },
  textarea: {
    minHeight: 78,
    resize: 'vertical',
    lineHeight: 1.55,
  },
  recorderPanel: {
    border: `1px solid ${palette.border}`,
    background: palette.panel,
    borderRadius: 8,
    padding: 14,
    display: 'grid',
    gap: 12,
  },
  recorderTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionKicker: {
    margin: 0,
    color: palette.dim,
    fontSize: 13,
  },
  timer: {
    display: 'block',
    color: palette.gold,
    fontSize: 28,
    lineHeight: 1.1,
    marginTop: 2,
  },
  primaryButton: {
    minHeight: 42,
    border: 0,
    borderRadius: 8,
    background: palette.gold,
    color: palette.ink,
    padding: '0 14px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    font: 'inherit',
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  secondaryButton: {
    minHeight: 42,
    border: `1px solid ${palette.border}`,
    borderRadius: 8,
    background: palette.panelSoft,
    color: palette.gold,
    padding: '0 12px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    font: 'inherit',
    cursor: 'pointer',
  },
  stopButton: {
    background: palette.red,
    color: palette.text,
  },
  waveWrap: {
    height: 56,
    borderRadius: 8,
    background: '#0d0a06',
    border: `1px solid ${palette.border}`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    padding: '0 10px',
    overflow: 'hidden',
  },
  waveBar: {
    width: 5,
    minHeight: 8,
    borderRadius: 5,
    background: `linear-gradient(180deg, ${palette.gold}, ${palette.goldSoft})`,
    transition: 'height 90ms ease',
  },
  previewRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  audioPlayer: {
    width: '100%',
    height: 38,
  },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 8,
    border: `1px solid ${palette.border}`,
    background: palette.panelSoft,
    color: palette.gold,
    display: 'grid',
    placeItems: 'center',
    cursor: 'pointer',
    flex: '0 0 auto',
  },
  errorText: {
    margin: 0,
    color: '#f0a58d',
    fontSize: 13,
    lineHeight: 1.45,
  },
  successText: {
    margin: 0,
    color: '#a7d59e',
    fontSize: 13,
    lineHeight: 1.45,
  },
  statusText: {
    margin: 0,
    color: palette.goldSoft,
    fontSize: 13,
    lineHeight: 1.45,
  },
  submitButton: {
    minHeight: 50,
    border: 0,
    borderRadius: 8,
    background: `linear-gradient(135deg, ${palette.gold}, #f1cf66)`,
    color: palette.ink,
    font: 'inherit',
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    cursor: 'pointer',
  },
  stack: {
    display: 'grid',
    gap: 14,
  },
  viewTitleRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  viewTitle: {
    margin: 0,
    color: palette.text,
    fontSize: 21,
    lineHeight: 1.2,
  },
  countPill: {
    border: `1px solid ${palette.border}`,
    color: palette.gold,
    background: palette.panel,
    borderRadius: 999,
    padding: '5px 10px',
    fontSize: 13,
  },
  centerState: {
    minHeight: 240,
    display: 'grid',
    placeItems: 'center',
    alignContent: 'center',
    gap: 10,
    color: palette.goldSoft,
  },
  emptyState: {
    minHeight: 150,
    borderRadius: 8,
    border: `1px dashed ${palette.border}`,
    background: 'rgba(22, 18, 8, 0.62)',
    color: palette.dim,
    display: 'grid',
    placeItems: 'center',
    alignContent: 'center',
    gap: 8,
    textAlign: 'center',
    padding: 18,
  },
  entryCard: {
    borderRadius: 8,
    border: `1px solid ${palette.border}`,
    background: palette.panel,
    padding: 14,
    display: 'grid',
    gap: 12,
  },
  entryTop: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
  },
  entryMain: {
    minWidth: 0,
    flex: 1,
  },
  entryTitleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  entryTitle: {
    margin: 0,
    color: palette.text,
    fontSize: 25,
    lineHeight: 1.18,
    wordBreak: 'break-word',
  },
  villageTag: {
    border: `1px solid rgba(212, 175, 55, 0.34)`,
    background: 'rgba(212, 175, 55, 0.09)',
    color: palette.gold,
    borderRadius: 999,
    padding: '4px 8px',
    fontSize: 12,
    lineHeight: 1,
  },
  pinyin: {
    margin: '7px 0 0',
    color: palette.goldSoft,
    fontSize: 14,
    lineHeight: 1.35,
    wordBreak: 'break-word',
  },
  mandarin: {
    margin: '7px 0 0',
    color: palette.text,
    fontSize: 15,
    lineHeight: 1.55,
    wordBreak: 'break-word',
  },
  playLink: {
    width: 40,
    height: 40,
    flex: '0 0 auto',
    borderRadius: 8,
    border: `1px solid ${palette.border}`,
    background: '#0d0a06',
    color: palette.gold,
    display: 'grid',
    placeItems: 'center',
    textDecoration: 'none',
  },
  playLinkMuted: {
    color: palette.brown,
  },
  entryActions: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  likeButton: {
    minHeight: 36,
    border: `1px solid ${palette.border}`,
    borderRadius: 8,
    background: palette.panelSoft,
    color: palette.gold,
    padding: '0 10px',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    font: 'inherit',
    cursor: 'pointer',
  },
  detailButton: {
    minHeight: 36,
    border: 0,
    borderRadius: 8,
    background: 'transparent',
    color: palette.goldSoft,
    padding: '0 4px',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    font: 'inherit',
    cursor: 'pointer',
  },
  adminEntryActions: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
    gap: 10,
  },
  adminEntryButton: {
    minHeight: 38,
    border: `1px solid ${palette.border}`,
    borderRadius: 8,
    background: palette.panelSoft,
    color: palette.gold,
    padding: '0 10px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    font: 'inherit',
    cursor: 'pointer',
  },
  dangerButton: {
    color: '#f0a58d',
  },
  detailPanel: {
    borderTop: `1px solid ${palette.border}`,
    paddingTop: 12,
    display: 'grid',
    gap: 8,
    color: palette.dim,
    fontSize: 13,
    lineHeight: 1.4,
  },
  searchPanel: {
    display: 'grid',
    gap: 10,
  },
  searchBox: {
    minHeight: 46,
    borderRadius: 8,
    border: `1px solid ${palette.border}`,
    background: palette.panel,
    color: palette.goldSoft,
    padding: '0 12px',
    display: 'flex',
    alignItems: 'center',
    gap: 9,
  },
  searchInput: {
    width: '100%',
    minWidth: 0,
    border: 0,
    background: 'transparent',
    color: palette.text,
    font: 'inherit',
    outline: 'none',
  },
  metricsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    gap: 10,
  },
  metric: {
    borderRadius: 8,
    border: `1px solid ${palette.border}`,
    background: palette.panel,
    padding: '14px 10px',
    display: 'grid',
    gap: 3,
    textAlign: 'center',
  },
  metricValue: {
    color: palette.gold,
    fontSize: 26,
    lineHeight: 1,
  },
  metricLabel: {
    color: palette.dim,
    fontSize: 12,
  },
  flatPanel: {
    borderTop: `1px solid ${palette.border}`,
    paddingTop: 16,
    display: 'grid',
    gap: 12,
  },
  chartList: {
    display: 'grid',
    gap: 10,
  },
  chartRow: {
    display: 'grid',
    gridTemplateColumns: '82px minmax(0, 1fr) 28px',
    alignItems: 'center',
    gap: 8,
  },
  chartLabel: {
    color: palette.goldSoft,
    fontSize: 13,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  chartTrack: {
    height: 10,
    borderRadius: 999,
    background: '#0d0a06',
    overflow: 'hidden',
    border: `1px solid ${palette.border}`,
  },
  chartFill: {
    display: 'block',
    height: '100%',
    borderRadius: 999,
    background: `linear-gradient(90deg, ${palette.gold}, ${palette.jade})`,
  },
  chartValue: {
    color: palette.text,
    fontSize: 13,
    textAlign: 'right',
  },
  rankList: {
    display: 'grid',
    gap: 9,
  },
  rankRow: {
    minHeight: 40,
    display: 'grid',
    gridTemplateColumns: '30px minmax(0, 1fr) 36px',
    alignItems: 'center',
    gap: 8,
    borderBottom: `1px solid rgba(42,35,16,0.72)`,
  },
  rankIndex: {
    color: palette.gold,
  },
  rankName: {
    minWidth: 0,
    color: palette.gold,
    border: 0,
    background: 'transparent',
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    font: 'inherit',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    textDecoration: 'underline',
    textUnderlineOffset: 3,
    cursor: 'pointer',
  },
  clearFilterButton: {
    minHeight: 34,
    border: `1px solid ${palette.border}`,
    borderRadius: 8,
    background: palette.panelSoft,
    color: palette.goldSoft,
    padding: '0 8px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    font: 'inherit',
    fontSize: 12,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  contributorViewTitleRow: {
    flexWrap: 'wrap',
  },
  contributorViewTitle: {
    minWidth: 0,
    flex: '1 1 100%',
    overflowWrap: 'anywhere',
  },
  rankCount: {
    color: palette.goldSoft,
    textAlign: 'right',
  },
  currentAudioBox: {
    border: `1px solid ${palette.border}`,
    background: palette.panel,
    borderRadius: 8,
    padding: 12,
    display: 'grid',
    gap: 10,
  },
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 20,
    background: 'rgba(8, 7, 5, 0.72)',
    display: 'grid',
    placeItems: 'end center',
    padding: '18px 12px',
  },
  dialog: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '86vh',
    overflow: 'auto',
    borderRadius: 8,
    border: `1px solid ${palette.border}`,
    background: '#100d08',
    padding: 16,
    boxShadow: '0 18px 48px rgba(0,0,0,0.45)',
  },
  dialogTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 14,
  },
  dialogTitle: {
    margin: 0,
    color: palette.text,
    fontSize: 21,
    lineHeight: 1.2,
  },
  tabBar: {
    position: 'fixed',
    left: '50%',
    bottom: 0,
    transform: 'translateX(-50%)',
    width: '100%',
    maxWidth: 480,
    height: 74,
    boxSizing: 'border-box',
    borderTop: `1px solid ${palette.border}`,
    background: 'rgba(14, 12, 9, 0.96)',
    backdropFilter: 'blur(14px)',
    display: 'grid',
    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    padding: '8px 8px 10px',
    zIndex: 5,
  },
  tabButton: {
    border: 0,
    borderRadius: 8,
    background: 'transparent',
    color: palette.dim,
    display: 'grid',
    placeItems: 'center',
    alignContent: 'center',
    gap: 3,
    font: 'inherit',
    cursor: 'pointer',
  },
  tabButtonActive: {
    color: palette.gold,
    background: 'rgba(212, 175, 55, 0.11)',
  },
  tabLabel: {
    fontSize: 12,
    lineHeight: 1,
  },
  spinIcon: {
    animation: 'spin 900ms linear infinite',
  },
}

export default App
