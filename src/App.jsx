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
  Plus,
  GitMerge,
  Tag,
  ScrollText,
  Share2,
  X,
} from 'lucide-react'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { matchesSearch, searchTitleRank } from './search'
import { withCharacterTags, withTagAliases } from './characterTags'
import IpaAssistant from './IpaAssistant'
import AnnotationWorkbench from './AnnotationWorkbench'
import ShareDialog from './ShareDialog'
import FolkloreView from './FolkloreView'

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
  ipa: '',
  village: VILLAGES[0],
  villageCustom: '',
  contributor: '',
}

const tabs = [
  { id: 'record', label: '录音', icon: Mic },
  { id: 'library', label: '词库', icon: BookOpen },
  { id: 'folklore', label: '民俗', icon: ScrollText },
  { id: 'search', label: '搜索', icon: Search },
  { id: 'stats', label: '统计', icon: BarChart3 },
]

const palette = {
  page: '#081321',
  panel: '#11263a',
  panelSoft: '#173249',
  border: '#25465e',
  gold: '#55e1db',
  goldSoft: '#a8c7d9',
  text: '#e8f4ff',
  dim: '#86a8bf',
  brown: '#61859d',
  ink: '#08202c',
  jade: '#70d8b3',
  red: '#c76f75',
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

function pronunciationsFor(entry) {
  if (Array.isArray(entry.pronunciations) && entry.pronunciations.length) return entry.pronunciations
  if (!entry.audioUrl && !entry.ipa) return []
  return [{ id: `legacy-${entry.id}`, audioUrl: entry.audioUrl,
    villageLabel: entry.villageLabel || entry.village || '未标注',
    pinyin: entry.pinyin || '', ipa: entry.ipa || '', contributor: entry.contributor || '匿名', createdAt: entry.createdAt || 0 }]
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
  const villageCustom = form.village === '其他' ? cleanText(form.villageCustom) : ''
  const villageLabel = form.village === '其他' ? villageCustom || '其他' : form.village

  return {
    tags: collectTags(form.tags, form.tagInput),
    hanzi: cleanText(form.hanzi),
    mandarin: String(form.mandarin || '').replace(/\r\n?/g, '\n'),
    pinyin: cleanText(form.pinyin),
    ipa: cleanText(form.ipa),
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

function useRecorder({ flexibleMime = false } = {}) {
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

      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', ...(flexibleMime ? ['audio/mp4', 'audio/ogg'] : [])]
        .find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, preferredMime ? { mimeType: preferredMime } : undefined)
      chunksRef.current = []

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: flexibleMime ? (recorder.mimeType || 'audio/webm') : 'audio/webm' })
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
  const [sharedId] = useState(() => new URLSearchParams(window.location.search).get('word') || '')
  const [sharing, setSharing] = useState(null)
  const [activeTab, setActiveTab] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.has('word') ? 'shared' : params.has('folklore') ? 'folklore' : 'record'
  })
  const [storedEntries, setEntries] = useState([])
  const [tagAliases, setTagAliases] = useState({})
  const entries = useMemo(() => withTagAliases(withCharacterTags(storedEntries), tagAliases), [storedEntries, tagAliases])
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
  const [tagFilter, setTagFilter] = useState('')
  const [likedIds, setLikedIds] = useState(() => new Set(readLikedEntries()))
  const [adminOpen, setAdminOpen] = useState(false)
  const [workbenchOpen, setWorkbenchOpen] = useState(false)
  const [adminActive, setAdminActive] = useState(false)
  const [adminPassword, setAdminPassword] = useState('')
  const [adminError, setAdminError] = useState('')
  const [adminNotice, setAdminNotice] = useState('')
  const [adminVerifying, setAdminVerifying] = useState(false)
  const [adminEditing, setAdminEditing] = useState(null)
  const [pronunciationEntry, setPronunciationEntry] = useState(null)
  const [mergeTarget, setMergeTarget] = useState(null)
  const [deletingId, setDeletingId] = useState('')

  const recorder = useRecorder()

  useEffect(() => {
    let unsubscribe = () => undefined
    let cancelled = false

    import('./firebase')
      .then(({ subscribeToEntries }) => {
        if (cancelled) return
        unsubscribe = subscribeToEntries(
          (items, aliases) => {
            setEntries(items)
            setTagAliases(aliases || {})
            setLoadingEntries(false)
            setLoadError('')
          },
          (error) => {
            setLoadError('词库暂时无法连接，数据未必丢失。请稍后重试。' + (error.message ? `（${error.message}）` : ''))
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
      const contributor = entry.contributor || '匿名'
      const versions = pronunciationsFor(entry)
      new Set([village, ...versions.map((item) => item.villageLabel).filter(Boolean)]).forEach((name) =>
        villageCounts.set(name, (villageCounts.get(name) || 0) + 1))
      new Set([contributor, ...versions.map((item) => item.contributor || '匿名')]).forEach((name) =>
        contributorCounts.set(name, (contributorCounts.get(name) || 0) + 1))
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
            .flatMap((entry) => [entry.contributor, ...pronunciationsFor(entry).map((item) => item.contributor)])
            .map(cleanText)
            .filter((name) => name && name !== '匿名'),
        ),
      ).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [entries],
  )

  const filteredEntries = useMemo(() => {
    const results = entries.filter((entry) => {
      const villageLabel = entry.villageLabel || entry.village || ''
      const contributor = cleanText(entry.contributor) || '匿名'
      const versions = pronunciationsFor(entry)
      const textMatches = matchesSearch([entry.hanzi, entry.mandarin, entry.pinyin, entry.ipa, villageLabel,
        ...collectTags(entry.tags),
        ...versions.flatMap((item) => [item.pinyin, item.ipa, item.villageLabel])], searchText)
      const villageMatches = villageFilter === '全部' || villageLabel === villageFilter || versions.some((item) => item.villageLabel === villageFilter)
      const contributorMatches = !contributorFilter || contributor === contributorFilter || versions.some((item) => item.contributor === contributorFilter)
      const tagMatches = !tagFilter || collectTags(entry.tags).includes(tagFilter)
      return textMatches && villageMatches && contributorMatches && tagMatches
    })
    if (!searchText.trim()) return results
    return results
      .map((entry) => ({ entry, rank: searchTitleRank(entry.hanzi, searchText) }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ entry }) => entry)
  }, [entries, searchText, villageFilter, contributorFilter, tagFilter])

  function updateForm(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setFormError('')
    setSuccessMessage('')
  }

  function handleSelectContributor(name) {
    setContributorFilter(name)
    setTagFilter('')
    setSearchText('')
    setVillageFilter('全部')
    setActiveTab('search')
  }

  function handleSelectTag(tag) {
    setTagFilter(tag)
    setContributorFilter('')
    setSearchText('')
    setVillageFilter('全部')
    setActiveTab('search')
  }

  async function handleRenameTag(oldTag, newTag) {
    const { renameTag } = await import('./firebase')
    const result = await renameTag(oldTag, newTag, adminPassword)
    setTagAliases(result.aliases || {})
    if (tagFilter === oldTag) setTagFilter(newTag)
  }

  async function savePronunciation(entry, details, blob) {
    const audioUrl = await uploadAudioBlob(blob, entry.hanzi)
    const { addPronunciation } = await import('./firebase')
    const result = await addPronunciation(entry.id, { ...details, audioUrl })
    setEntries((current) => current.map((item) => item.id === entry.id ? result.entry : item))
    setPronunciationEntry(null)
  }

  async function handleMerge(sourceId) {
    const { mergeEntries } = await import('./firebase')
    const result = await mergeEntries(mergeTarget.id, sourceId, adminPassword)
    setEntries((current) => current.filter((item) => item.id !== sourceId)
      .map((item) => item.id === mergeTarget.id ? result.entry : item))
    setMergeTarget(null)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setFormError('')
    setSuccessMessage('')
    setSubmitStatus('')

    const createdAt = Date.now()
    const payload = makeEntryPayload(form, null, createdAt)

    if (!payload.hanzi || !payload.mandarin.trim() || !payload.villageLabel) {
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
    setWorkbenchOpen(false)
    setAdminPassword('')
    setAdminNotice('')
    setAdminEditing(null)
    setMergeTarget(null)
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
          <div aria-hidden="true" style={styles.headerWave}>
            {[12, 22, 36, 19, 44, 30, 16, 35, 22, 12].map((height, index) =>
              <span key={index} style={{ height, width: 3, borderRadius: 4, background: palette.gold, opacity: 0.35 + index * 0.055 }} />)}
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
        {adminActive && <button type="button" style={styles.secondaryButton} onClick={() => setWorkbenchOpen((open) => !open)}>
          {workbenchOpen ? '收起标注工作台' : '方言音标标注工作台'}
        </button>}
        {adminActive && workbenchOpen && <AnnotationWorkbench entries={storedEntries} password={adminPassword} onClose={() => setWorkbenchOpen(false)} />}

        <div style={styles.content}>
          {activeTab === 'shared' && (() => {
            const entry = entries.find((item) => item.id === sharedId)
            if (loadingEntries) return <p>正在打开词条…</p>
            if (!entry) return <p>{loadError || '词条不存在或暂时无法加载。'}</p>
            return <EntryCard entry={entry} liked={likedIds.has(entry.id)} adminActive={false}
              onLike={() => handleLike(entry.id)} onPronunciation={() => setPronunciationEntry(entry)}
              onSelectTag={handleSelectTag} onShare={() => setSharing(entry)} />
          })()}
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
              onEdit={(entry) => setAdminEditing(storedEntries.find((item) => item.id === entry.id) || entry)}
              onDelete={handleDeleteEntry}
              onPronunciation={setPronunciationEntry}
              onMerge={setMergeTarget}
              onSelectTag={handleSelectTag}
              onShare={setSharing}
            />
          )}

          {activeTab === 'search' && (
            <SearchView
              entries={filteredEntries}
              searchText={searchText}
              villageFilter={villageFilter}
              contributorFilter={contributorFilter}
              tagFilter={tagFilter}
              onRenameTag={handleRenameTag}
              likedIds={likedIds}
              adminActive={adminActive}
              deletingId={deletingId}
              onSearch={(value) => { setSearchText(value); setContributorFilter(''); setTagFilter('') }}
              onVillageFilter={(value) => { setVillageFilter(value); setContributorFilter(''); setTagFilter('') }}
              onClearContributor={() => { setContributorFilter(''); setTagFilter('') }}
              onLike={handleLike}
              onEdit={(entry) => setAdminEditing(storedEntries.find((item) => item.id === entry.id) || entry)}
              onDelete={handleDeleteEntry}
              onPronunciation={setPronunciationEntry}
              onMerge={setMergeTarget}
              onSelectTag={handleSelectTag}
              onShare={setSharing}
            />
          )}

          {activeTab === 'stats' && (
            <StatsView stats={stats} onSelectContributor={handleSelectContributor} onSelectTag={handleSelectTag}
              adminActive={adminActive} onRenameTag={handleRenameTag} />
          )}
          {activeTab === 'folklore' && <FolkloreSection contributorOptions={contributorNames}
            adminActive={adminActive} adminPassword={adminPassword} />}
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
                onClick={() => {
                  setActiveTab(tab.id)
                  const url = new URL(window.location.href)
                  if (url.searchParams.has('word') || url.searchParams.has('folklore')) {
                    url.searchParams.delete('word'); url.searchParams.delete('folklore')
                    window.history.replaceState(null, '', url)
                  }
                }}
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
        {sharing && <ShareDialog entry={sharing} onClose={() => setSharing(null)} />}

        {adminEditing && adminActive && (
          <EditEntryDialog
            entry={adminEditing}
            contributorOptions={contributorNames}
            tagOptions={tagOptions}
            onSave={handleSaveEditedEntry}
            onClose={() => setAdminEditing(null)}
          />
        )}
        {pronunciationEntry && <PronunciationDialog entry={pronunciationEntry}
          contributorOptions={contributorNames} onSave={savePronunciation} onClose={() => setPronunciationEntry(null)} />}
        {mergeTarget && adminActive && <MergeDialog target={mergeTarget} entries={entries}
          onSave={handleMerge} onClose={() => setMergeTarget(null)} />}
      </section>
    </main>
  )
}

function FolkloreSection(props) {
  const recorder = useRecorder({ flexibleMime: true })
  return <FolkloreView {...props} recorder={recorder} RecorderPanel={RecorderPanel}
    villages={VILLAGES} styles={styles} playableAudioUrl={playableAudioUrl} />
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
          maxLength={1600}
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

      <Field label="IPA国际音标">
        <input value={form.ipa || ''} onChange={(event) => onChange('ipa', event.target.value)}
          placeholder="可留空，之后补充" style={styles.input} maxLength={240} />
      </Field>

      {form.village === '其他' && (
        <Field label="其他地点或方言名称（可选，最多20字）">
          <input
            value={form.villageCustom}
            onChange={(event) => onChange('villageCustom', event.target.value)}
            placeholder="例：福州话、石坑自然村"
            style={styles.input}
            maxLength={20}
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
  const [tagSearch, setTagSearch] = useState('')
  const availableTags = options.filter((tag) => !tags.includes(tag))
  const matchingTags = availableTags.filter((tag) => matchesSearch([tag], tagSearch))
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
      {availableTags.length > 0 && (
        <div style={styles.field}>
          <label style={styles.field}>
            <span style={styles.label}>搜索已有标签</span>
            <input type="search" value={tagSearch} onChange={(event) => setTagSearch(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault() }}
              placeholder="输入标签名，支持简繁模糊搜索" style={styles.input} maxLength={60} />
          </label>
          <select value="" aria-label="选择已有标签" style={styles.input} disabled={!matchingTags.length}
            onChange={(event) => {
              if (!event.target.value) return
              onChange('tags', collectTags([...tags, event.target.value]))
              setTagSearch('')
            }}>
            <option value="">{matchingTags.length ? `选择已有标签（${matchingTags.length}）` : '没有匹配的标签'}</option>
            {matchingTags.map((tag) => <option key={tag} value={tag}>#{tag}</option>)}
          </select>
        </div>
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

const ENTRY_PAGE_SIZE = 40

// Render long entry lists in batches so phones (especially iOS WebKit)
// do not have to lay out and paint hundreds of cards at once.
function useIncrementalEntries(entries, resetKey) {
  const [visibleCount, setVisibleCount] = useState(ENTRY_PAGE_SIZE)
  const sentinelRef = useRef(null)

  useEffect(() => { setVisibleCount(ENTRY_PAGE_SIZE) }, [resetKey])

  const hasMore = visibleCount < entries.length
  const loadMore = () => setVisibleCount((count) => Math.min(count + ENTRY_PAGE_SIZE, entries.length))

  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(
      (records) => { if (records.some((record) => record.isIntersecting)) loadMore() },
      { rootMargin: '600px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, entries.length, visibleCount])

  return { visibleEntries: entries.slice(0, visibleCount), hasMore, loadMore, sentinelRef }
}

function LoadMoreEntries({ hasMore, remaining, onLoadMore, sentinelRef }) {
  if (!hasMore) return null
  return (
    <div ref={sentinelRef} style={{ display: 'grid', justifyItems: 'center', padding: '8px 0 4px' }}>
      <button type="button" style={styles.secondaryButton} onClick={onLoadMore}>
        加载更多（还剩 {remaining} 条）
      </button>
    </div>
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
  onPronunciation,
  onMerge,
  onSelectTag,
  onShare,
}) {
  const { visibleEntries, hasMore, loadMore, sentinelRef } = useIncrementalEntries(entries, 'library')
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
      {loadError && <div style={styles.versionList}>
        <p style={styles.errorText}>{loadError}</p>
        <button type="button" style={styles.secondaryButton} onClick={() => window.dispatchEvent(new Event('refresh-entries'))}>
          <RotateCcw size={16} /> 重新加载
        </button>
      </div>}
      {entries.length === 0 && loadError ? null : entries.length === 0 ? (
        <EmptyState text="还没有词条，先录下第一声乡音。" />
      ) : (
        visibleEntries.map((entry) => (
          <EntryCard
            key={entry.id}
            entry={entry}
            liked={likedIds.has(entry.id)}
            adminActive={adminActive}
            deleting={deletingId === entry.id}
            onLike={() => onLike(entry.id)}
            onEdit={() => onEdit(entry)}
            onDelete={() => onDelete(entry)}
            onPronunciation={() => onPronunciation(entry)}
            onMerge={() => onMerge(entry)}
            onSelectTag={onSelectTag}
            onShare={() => onShare(entry)}
          />
        ))
      )}
      <LoadMoreEntries hasMore={hasMore} remaining={entries.length - visibleEntries.length}
        onLoadMore={loadMore} sentinelRef={sentinelRef} />
    </section>
  )
}

function SearchView({
  entries,
  searchText,
  villageFilter,
  contributorFilter,
  tagFilter,
  onRenameTag,
  likedIds,
  adminActive,
  deletingId,
  onSearch,
  onVillageFilter,
  onClearContributor,
  onLike,
  onEdit,
  onDelete,
  onPronunciation,
  onMerge,
  onSelectTag,
  onShare,
}) {
  const searchInputRef = useRef(null)
  const { visibleEntries, hasMore, loadMore, sentinelRef } = useIncrementalEntries(
    entries, `${searchText}|${villageFilter}|${contributorFilter}|${tagFilter}`)
  const [editingTag, setEditingTag] = useState(false)
  const [newTag, setNewTag] = useState('')
  const [tagError, setTagError] = useState('')
  const [savingTag, setSavingTag] = useState(false)
  useEffect(() => { setEditingTag(false); setTagError('') }, [tagFilter])
  async function saveTag(event) {
    event.preventDefault()
    const value = newTag.trim().replace(/^#+/, '')
    if (!value || value.length > 60 || /[#\s]/.test(value)) {
      setTagError('请输入不含空格和 # 的标签名（最多60字）。')
      return
    }
    if (value === tagFilter) { setEditingTag(false); return }
    setSavingTag(true); setTagError('')
    try { await onRenameTag(tagFilter, value); setEditingTag(false) }
    catch (error) { setTagError(error.message || '修改失败，请重试。') }
    finally { setSavingTag(false) }
  }
  function releaseSearchFocus() {
    if (document.activeElement === searchInputRef.current) searchInputRef.current.blur()
  }
  return (
    <section style={styles.stack}>
      <div style={styles.searchPanel}>
        <label style={styles.searchBox}>
          <Search size={18} />
          <input
            ref={searchInputRef}
            value={searchText}
            onChange={(event) => onSearch(event.target.value)}
            maxLength={100}
            placeholder="汉字、释义、拼音、村名、分类"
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
          {contributorFilter ? `${contributorFilter}的词条` : tagFilter ? `#${tagFilter} 的词条` : '搜索结果'}
        </h2>
        {(contributorFilter || tagFilter) && (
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

      {adminActive && tagFilter && !contributorFilter && (editingTag ? (
        <form onSubmit={saveTag} style={styles.form}>
          <label style={styles.field}><span style={styles.label}>修改标签名称</span>
            <input style={styles.input} value={newTag} maxLength={60} onChange={(event) => setNewTag(event.target.value)} />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" disabled={savingTag} style={styles.primaryButton}>保存改名</button>
            <button type="button" onClick={() => setEditingTag(false)} style={styles.secondaryButton}>取消</button>
          </div>
          {tagError && <p role="alert" style={styles.errorText}>{tagError}</p>}
        </form>
      ) : <button type="button" style={styles.secondaryButton} onClick={() => {
        setNewTag(tagFilter); setTagError(''); setEditingTag(true)
      }}><Pencil size={16} /> 修改此标签</button>)}

      <div style={styles.stack} onPointerDownCapture={releaseSearchFocus} onPlayCapture={releaseSearchFocus}>
      {entries.length === 0 ? (
        <EmptyState text="没有匹配的词条。" />
      ) : (
        visibleEntries.map((entry) => (
          <EntryCard
            key={entry.id}
            entry={entry}
            liked={likedIds.has(entry.id)}
            adminActive={adminActive}
            deleting={deletingId === entry.id}
            onLike={() => onLike(entry.id)}
            onEdit={() => onEdit(entry)}
            onDelete={() => onDelete(entry)}
            onPronunciation={() => onPronunciation(entry)}
            onMerge={() => onMerge(entry)}
            onSelectTag={onSelectTag}
            onShare={() => onShare(entry)}
          />
        ))
      )}
      <LoadMoreEntries hasMore={hasMore} remaining={entries.length - visibleEntries.length}
        onLoadMore={loadMore} sentinelRef={sentinelRef} />
      </div>
    </section>
  )
}

function StatsView({ stats, onSelectContributor, onSelectTag, adminActive, onRenameTag }) {
  const [editingTag, setEditingTag] = useState('')
  const [newTag, setNewTag] = useState('')
  const [tagError, setTagError] = useState('')
  const [savingTag, setSavingTag] = useState(false)

  async function saveTag(event) {
    event.preventDefault()
    const value = newTag.trim().replace(/^#+/, '')
    if (!value || value.length > 60 || /[#\s]/.test(value)) {
      setTagError('请输入不含空格和 # 的标签名（最多60字）。')
      return
    }
    if (value === editingTag) { setEditingTag(''); return }
    setSavingTag(true); setTagError('')
    try { await onRenameTag(editingTag, value); setEditingTag('') }
    catch (error) { setTagError(error.message || '修改失败，请重试。') }
    finally { setSavingTag(false) }
  }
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
              <div key={tag} style={{ borderBottom: `1px solid ${palette.border}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button type="button" onClick={() => onSelectTag(tag)} aria-label={`查看${tag}标签的词条`}
                    style={{ ...styles.tagStatRow, flex: 1, background: 'transparent', border: 0, cursor: 'pointer', textAlign: 'left' }}>
                    <span style={{ ...styles.tagStatName, display: 'flex', alignItems: 'center', gap: 6 }}><Tag size={16} /> #{tag}</span>
                    <strong style={styles.rankCount}>{count} 条</strong>
                  </button>
                  {adminActive && <button type="button" title={`修改标签 ${tag}`} aria-label={`修改标签 ${tag}`}
                    style={styles.iconButton} onClick={() => { setEditingTag(tag); setNewTag(tag); setTagError('') }}><Pencil size={16} /></button>}
                </div>
                {adminActive && editingTag === tag && <form onSubmit={saveTag} style={styles.form}>
                  <input aria-label="新标签名称" value={newTag} maxLength={60} onChange={(event) => setNewTag(event.target.value)} style={styles.input} />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button disabled={savingTag} type="submit" style={styles.primaryButton}>保存改名</button>
                    <button type="button" onClick={() => setEditingTag('')} style={styles.secondaryButton}>取消</button>
                  </div>
                  {tagError && <p role="alert" style={styles.errorText}>{tagError}</p>}
                </form>}
              </div>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}

function EntryCard({ entry, liked, adminActive, deleting, onLike, onEdit, onDelete, onPronunciation, onMerge, onSelectTag, onShare }) {
  const [open, setOpen] = useState(false)
  const village = entry.villageLabel || entry.village || '未标注'
  const versions = pronunciationsFor(entry)
  const villageCounts = new Map()
  versions.forEach((item) => villageCounts.set(item.villageLabel, (villageCounts.get(item.villageLabel) || 0) + 1))

  return (
    <article style={styles.entryCard}>
      <div style={styles.entryTop}>
        <div style={styles.entryMain}>
          <div style={styles.entryTitleRow}>
            <h3 style={styles.entryTitle}>{entry.hanzi}</h3>
            <span style={styles.villageTag}>{village}</span>
          </div>
          {!versions.length && entry.pinyin && <p style={styles.pinyin}>{entry.pinyin}</p>}
          {!entry.audioUrl && !versions.some((item) => item.id === `legacy-${entry.id}`) &&
            <p style={styles.pinyin}>IPA：{entry.ipa || ''}</p>}
          <p style={styles.mandarin}>{entry.mandarin}</p>
          {collectTags(entry.tags).length > 0 && (
            <div style={styles.tagList}>
              {collectTags(entry.tags).map((tag) => (
                <button key={tag} type="button" onClick={() => onSelectTag(tag)}
                  aria-label={`查看${tag}标签的词条`} style={{ ...styles.tagChip, cursor: 'pointer' }}>#{tag}</button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div style={styles.versionList}>
        {versions.map((item, index) => (
          <div key={item.id || `${item.audioUrl}-${index}`} style={styles.versionRow}>
            <div style={styles.versionHeading}>
              <Volume2 size={16} />
              <strong>{item.villageLabel || '未标注'}</strong>
              {villageCounts.get(item.villageLabel) > 1 && <span>· {item.contributor || '匿名'}</span>}
            </div>
            {item.pinyin && <p style={styles.pinyin}>{item.pinyin}</p>}
            <p style={styles.pinyin}>IPA：{item.ipa || ''}</p>
            {item.audioUrl ? <audio controls preload="none" src={playableAudioUrl(item.audioUrl)} style={styles.audioPlayer} /> :
              <span style={styles.label}>暂无录音</span>}
          </div>
        ))}
        <button type="button" onClick={onPronunciation} style={styles.secondaryButton}>
          <Plus size={16} /> 提供新的发音
        </button>
      </div>

      <div style={styles.entryActions}>
        <button type="button" onClick={onShare} style={styles.detailButton} title="分享词条">
          <Share2 size={17} /> 分享
        </button>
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
          <button type="button" onClick={onMerge} style={styles.adminEntryButton}>
            <GitMerge size={16} /> 合并词条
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
          <span>发音录音：{versions.length} 份</span>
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
    tags: collectTags(entry.tags).filter((tag) => !(entry.characterTags || []).includes(tag)),
    tagInput: '',
    hanzi: entry.hanzi || '',
    mandarin: entry.mandarin || '',
    pinyin: entry.pinyin || '',
    ipa: entry.ipa || '',
    village: isOther ? '其他' : village,
    villageCustom: entry.villageCustom || (isOther ? entry.villageLabel || village : ''),
    contributor: entry.contributor || '',
    timestamp: entry.timestamp || todayString(),
  }
}

function PronunciationDialog({ entry, contributorOptions, onSave, onClose }) {
  const initialVillage = VILLAGES.includes(entry.village) ? entry.village : '其他'
  const [village, setVillage] = useState(initialVillage)
  const [custom, setCustom] = useState(initialVillage === '其他' ? entry.villageLabel || '' : '')
  const [pinyin, setPinyin] = useState('')
  const [ipa, setIpa] = useState('')
  const [contributor, setContributor] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const recorder = useRecorder()

  async function submit(event) {
    event.preventDefault()
    const villageLabel = village === '其他' ? cleanText(custom) || '其他' : village
    if (!villageLabel || !recorder.audioBlob) {
      setError('请填写村庄并录制发音。')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave(entry, { villageLabel, pinyin: cleanText(pinyin), ipa: cleanText(ipa), contributor: cleanText(contributor) || '匿名' }, recorder.audioBlob)
    } catch (err) {
      setError(err.message || '保存发音失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return <div style={styles.overlay}>
    <section style={styles.dialog} role="dialog" aria-modal="true" aria-label="提供新的发音">
      <div style={styles.dialogTop}>
        <h2 style={styles.dialogTitle}>为「{entry.hanzi}」提供发音</h2>
        <button type="button" onClick={onClose} disabled={saving} title="关闭" style={styles.iconButton}><X size={18} /></button>
      </div>
      <form onSubmit={submit} style={styles.form}>
        <Field label="村庄" required>
          <select value={village} onChange={(e) => setVillage(e.target.value)} style={styles.input}>
            {VILLAGES.map((name) => <option key={name}>{name}</option>)}<option>其他</option>
          </select>
        </Field>
        {village === '其他' && <Field label="其他地点或方言名称（可选，最多20字）">
          <input value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={20} placeholder="例：福州话" style={styles.input} />
        </Field>}
        <Field label="拼音 / 注音"><input value={pinyin} onChange={(e) => setPinyin(e.target.value)} maxLength={120} style={styles.input} placeholder="可选" /></Field>
        <Field label="IPA国际音标"><input value={ipa} onChange={(e) => setIpa(e.target.value)} maxLength={240} style={styles.input} placeholder="可留空，之后补充" /></Field>
        <Field label="贡献者姓名"><input value={contributor} onChange={(e) => setContributor(e.target.value)} maxLength={40} list="pronunciation-names" style={styles.input} placeholder="留空则为匿名" /></Field>
        <datalist id="pronunciation-names">{contributorOptions.map((name) => <option key={name} value={name} />)}</datalist>
        <RecorderPanel recorder={recorder} />
        {error && <p style={styles.errorText}>{error}</p>}
        <button type="submit" disabled={saving || recorder.recording} style={styles.submitButton}>
          {saving ? <Loader2 size={18} style={styles.spinIcon} /> : <Save size={18} />}{saving ? '保存中' : '保存发音'}
        </button>
      </form>
    </section>
  </div>
}

function MergeDialog({ target, entries, onSave, onClose }) {
  const [sourceId, setSourceId] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const source = entries.find((entry) => entry.id === sourceId)
  async function submit(event) {
    event.preventDefault()
    if (!source || !window.confirm(`将「${source.hanzi}」并入「${target.hanzi}」？被并入的词条会移除。`)) return
    setSaving(true)
    setError('')
    try { await onSave(sourceId) } catch (err) { setError(err.message || '合并失败，请刷新后重试。') }
    finally { setSaving(false) }
  }
  return <div style={styles.overlay}>
    <section style={styles.dialog} role="dialog" aria-modal="true" aria-label="合并词条">
      <div style={styles.dialogTop}><h2 style={styles.dialogTitle}>合并到「{target.hanzi}」</h2>
        <button type="button" onClick={onClose} disabled={saving} title="关闭" style={styles.iconButton}><X size={18} /></button></div>
      <form onSubmit={submit} style={styles.form}>
        <p style={styles.label}>保留当前词条的汉字和释义，将另一词条的发音和标签并入。请确认是同一个词。</p>
        <Field label="选择要并入的词条" required>
          <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} style={styles.input} required>
            <option value="">请选择词条</option>
            {entries.filter((entry) => entry.id !== target.id).map((entry) => <option key={entry.id} value={entry.id}>
              {entry.hanzi} · {entry.villageLabel || entry.village} · {entry.contributor || '匿名'} · {entry.timestamp || ''}
            </option>)}
          </select>
        </Field>
        {source && <p style={styles.mandarin}>{source.mandarin}</p>}
        {error && <p style={styles.errorText}>{error}</p>}
        <button type="submit" disabled={!sourceId || saving} style={styles.submitButton}>
          <GitMerge size={18} />{saving ? '合并中' : '确认合并'}
        </button>
      </form>
    </section>
  </div>
}

function EditEntryDialog({ entry, contributorOptions, tagOptions, onSave, onClose }) {
  const [form, setForm] = useState(() => makeEditForm(entry))
  const [versionIpa, setVersionIpa] = useState({})
  const [removeAudio, setRemoveAudio] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const recorder = useRecorder()

  useEffect(() => {
    setForm(makeEditForm(entry))
    setVersionIpa({})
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
    const villageCustom = form.village === '其他' ? cleanText(form.villageCustom) : ''
    const villageLabel = form.village === '其他' ? villageCustom || '其他' : form.village
    const nextEntry = {
      ...entry,
      tags: collectTags(form.tags, form.tagInput),
      hanzi: cleanText(form.hanzi),
      mandarin: String(form.mandarin || '').replace(/\r\n?/g, '\n'),
      pinyin: cleanText(form.pinyin),
      ipa: cleanText(form.ipa),
      versionIpa,
      village: form.village,
      villageCustom,
      villageLabel,
      contributor: cleanText(form.contributor) || '匿名',
      timestamp: cleanText(form.timestamp) || todayString(),
    }

    if (!nextEntry.hanzi || !nextEntry.mandarin.trim() || !nextEntry.villageLabel) {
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
          {Array.isArray(entry.pronunciations) && entry.pronunciations.length > 0 && (
            <div style={styles.versionList}>
              <span style={styles.label}>各版本 IPA 国际音标</span>
              {entry.pronunciations.filter((version) => version.id && version.id !== `legacy-${entry.id}` &&
                (!entry.audioUrl || version.audioUrl !== entry.audioUrl)).map((version) => (
                <Field key={version.id} label={`${version.villageLabel || '未标注'} · ${version.contributor || '匿名'}`}>
                  <input value={versionIpa[version.id] ?? version.ipa ?? ''} maxLength={240} style={styles.input}
                    placeholder="可留空" onChange={(event) => setVersionIpa((current) => ({ ...current, [version.id]: event.target.value }))} />
                  {version.audioUrl && <IpaAssistant source={playableAudioUrl(version.audioUrl)}
                    value={versionIpa[version.id] ?? version.ipa ?? ''}
                    onChange={(value) => setVersionIpa((current) => ({ ...current, [version.id]: value }))} />}
                </Field>
              ))}
            </div>
          )}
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
          <IpaAssistant source={recorder.audioBlob || (!removeAudio && entry.audioUrl ? playableAudioUrl(entry.audioUrl) : null)}
            value={form.ipa} onChange={(value) => updateField('ipa', value)} />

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
  versionList: { display: 'grid', gap: 8 },
  versionRow: { display: 'grid', gap: 5, padding: 10, border: `1px solid ${palette.border}`, borderRadius: 8 },
  versionHeading: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, color: palette.goldSoft, fontSize: 14 },
  tagStatRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    minHeight: 40,
    borderBottom: `1px solid ${palette.border}`,
  },
  tagStatName: {
    color: palette.gold,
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
    border: `1px solid ${palette.border}`,
    borderRadius: 8,
    background: palette.panelSoft,
    color: palette.gold,
    padding: '6px 10px',
    font: 'inherit',
    cursor: 'pointer',
  },
  page: {
    minHeight: '100vh',
    background: '#081321',
    color: palette.text,
    display: 'flex',
    justifyContent: 'center',
  },
  phoneFrame: {
    width: '100%',
    maxWidth: 640,
    minHeight: '100vh',
    background: '#0c1b2b',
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
    background: '#10283d',
    gap: 12,
  },
  headerWave: { display: 'flex', alignItems: 'center', gap: 3, height: 48, overflow: 'hidden', flex: '0 1 90px' },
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
    border: `1px solid ${palette.border}`,
    background: 'transparent',
    color: palette.gold,
    display: 'grid',
    placeItems: 'center',
    cursor: 'pointer',
  },
  headerSealActive: {
    background: 'rgba(85, 225, 219, 0.13)',
    boxShadow: '0 0 0 1px rgba(85, 225, 219, 0.18) inset',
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
    background: '#0b1d30',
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
    background: '#0a1b2c',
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
    background: `linear-gradient(135deg, ${palette.gold}, #75c7f2)`,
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
    background: '#11263a',
    color: palette.dim,
    display: 'grid',
    placeItems: 'center',
    alignContent: 'center',
    gap: 8,
    textAlign: 'center',
    padding: 18,
  },
  entryCard: {
    contentVisibility: 'auto',
    containIntrinsicSize: 'auto 180px',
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
    border: `1px solid ${palette.border}`,
    background: 'rgba(85, 225, 219, 0.09)',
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
    whiteSpace: 'pre-wrap',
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
    background: '#0a1b2c',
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
    background: '#0a1b2c',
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
    borderBottom: `1px solid ${palette.border}`,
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
    background: 'rgba(4, 14, 25, 0.78)',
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
    background: '#11263a',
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
    background: 'rgba(12, 27, 43, 0.98)',
    backdropFilter: 'blur(14px)',
    display: 'grid',
    gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
    gridTemplateRows: 'minmax(0, 1fr)',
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
    background: 'rgba(85, 225, 219, 0.12)',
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
