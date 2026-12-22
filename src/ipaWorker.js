import { AutoFeatureExtractor, Wav2Vec2ForCTC, env } from '@huggingface/transformers'

const modelId = 'qnighy/wav2vec2-xlsr-53-espeak-cv-ft-ONNX'
let resources
env.allowLocalModels = false
env.backends.onnx.wasm.numThreads = 1

async function load() {
  if (!resources) {
    resources = Promise.all([
      AutoFeatureExtractor.from_pretrained(modelId),
      Wav2Vec2ForCTC.from_pretrained(modelId, { dtype: 'q4', device: 'wasm' }),
      fetch(`https://huggingface.co/${modelId}/resolve/main/vocab.json`).then((response) => {
        if (!response.ok) throw new Error('无法加载音素表。')
        return response.json()
      }),
    ]).catch((error) => { resources = null; throw error })
  }
  return resources
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ status: 'loading' })
    const [extractor, model, vocab] = await load()
    self.postMessage({ status: 'recognizing' })
    const inputs = await extractor(data.samples)
    const { logits } = await model(inputs)
    const size = logits.dims.at(-1)
    const tokens = Object.fromEntries(Object.entries(vocab).map(([token, id]) => [id, token]))
    const result = []
    let previous = -1
    for (let offset = 0; offset < logits.data.length; offset += size) {
      let best = 0
      for (let i = 1; i < size; i++) if (logits.data[offset + i] > logits.data[offset + best]) best = i
      if (best !== previous && best !== 0 && tokens[best] && !tokens[best].startsWith('<')) result.push(tokens[best])
      previous = best
    }
    self.postMessage({ status: 'done', ipa: result.join('') })
  } catch (error) {
    self.postMessage({ status: 'error', error: error.message || '识别失败' })
  }
}
