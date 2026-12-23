import manifestUrl from '@spelling-creator/spellophone/espeak-ng-data/manifest.json?url'
import coreUrl from '@spelling-creator/spellophone/espeak-ng-data/core.bin.gz?url'
import englishUrl from '@spelling-creator/spellophone/espeak-ng-data/en_dict.gz?url'
import wasmUrl from '@spelling-creator/spellophone/wasm/espeak-ng.wasm?url'

export async function decodeRecording(source) {
  const response = source instanceof Blob ? null : await fetch(source)
  if (response && !response.ok) throw new Error('无法读取原始录音。')
  const bytes = await (source instanceof Blob ? source.arrayBuffer() : response.arrayBuffer())
  const context = new AudioContext()
  try {
    const decoded = await context.decodeAudioData(bytes)
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000)
    const node = offline.createBufferSource()
    node.buffer = decoded
    node.connect(offline.destination)
    node.start()
    return (await offline.startRendering()).getChannelData(0).slice()
  } finally { await context.close() }
}

// eSpeak accepts its own phoneme alphabet, not arbitrary IPA. Only map supported sounds.
const sounds = {
  'iː': 'i:', 'uː': 'u:', 'ɑː': 'A:', 'ɔː': 'O:', 'ɜː': '3:', 'ə': '@', 'ɪ': 'I', 'ʊ': 'U',
  'ɛ': 'E', 'æ': 'a', 'ɑ': 'A', 'ɔ': 'O', 'ʌ': 'V', 'ɜ': '3', 'ɐ': 'a', 'ɡ': 'g',
  'tʃ': 'tS', 'dʒ': 'dZ', 'ʃ': 'S', 'ʒ': 'Z', 'θ': 'T', 'ð': 'D', 'ŋ': 'N', 'ɹ': 'r',
  'ɾ': 'R', 'aɪ': 'aI', 'aʊ': 'aU', 'eɪ': 'eI', 'ɔɪ': 'OI', 'oʊ': 'oU',
  a: 'a', i: 'i', u: 'u', e: 'e', o: 'o', y: 'y', p: 'p', b: 'b', t: 't', d: 'd', k: 'k', g: 'g',
  m: 'm', n: 'n', f: 'f', v: 'v', s: 's', z: 'z', h: 'h', l: 'l', r: 'r', w: 'w', j: 'j', x: 'x',
}
const keys = Object.keys(sounds).sort((a, b) => b.length - a.length)
let synthesizer

// Serve the engine data from this deployment rather than relying on a third-party CDN.
function localSpeechData(url, options) {
  const file = new URL(url).pathname.split('/').pop()
  const assets = { 'manifest.json': manifestUrl, 'core.bin.gz': coreUrl, 'en_dict.gz': englishUrl }
  if (!assets[file]) throw new Error(`缺少合成数据：${file}`)
  return fetch(assets[file], options)
}

export async function synthesizeIpa(input) {
  let text = input.trim().replace(/[\[\]\/\s.]/g, '')
  if (!text) throw new Error('请先填写 IPA 音标。')
  const parts = []
  let omittedTone = false
  while (text) {
    if (/^[˥˦˧˨˩ˈˌ]/u.test(text)) { omittedTone = true; text = text.slice(1); continue }
    const key = keys.find((item) => text.startsWith(item))
    if (!key) throw new Error(`合成器暂不支持音标符号「${Array.from(text)[0]}」，请保留原音核对。`)
    parts.push(sounds[key]); text = text.slice(key.length)
  }
  if (!parts.length) throw new Error('没有可合成的音素。')
  if (!synthesizer) {
    synthesizer = import('@spelling-creator/spellophone/browser').then(({ createEspeak }) =>
      createEspeak({ wasmUrl: new URL(wasmUrl, window.location.href), dataUrl: 'https://speech-data.invalid/', fetch: localSpeechData }))
      .catch((error) => { synthesizer = null; throw error })
  }
  const engine = await synthesizer
  const result = engine.synthesize(`[[${parts.join('')}]]`, { voice: 'en-us', phonemes: true })
  if (!result.samples.length || !result.samples.some((sample) => Math.abs(sample) > 20)) {
    throw new Error('合成器没有生成可播放的声音，请保留原音核对。')
  }
  const { encodeWav } = await import('@spelling-creator/spellophone/browser')
  return { blob: new Blob([encodeWav(result.samples, result.sampleRate)], { type: 'audio/wav' }), omittedTone }
}
