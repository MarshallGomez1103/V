/** Micrófono → PCM16 mono a 16 kHz, lo que espera `/api/live`. */

export const LIVE_RATE = 16_000

/**
 * Pasa audio en coma flotante a 16 kHz PCM16 por interpolación lineal. Guarda la
 * posición entre bloques, así que los cortes de bloque no se oyen.
 */
export class Downsampler {
  private readonly step: number
  private position = 0
  private last = 0

  constructor(fromRate: number) {
    this.step = fromRate / LIVE_RATE
  }

  push(input: Float32Array): Int16Array {
    const out: number[] = []
    // `position` cuenta desde la última muestra del bloque anterior (índice -1).
    while (this.position < input.length) {
      const index = Math.floor(this.position)
      const fraction = this.position - index
      const before = index < 0 ? this.last : (input[index] ?? 0)
      const after = input[index + 1] ?? before
      const value = before + (after - before) * fraction
      out.push(Math.max(-32768, Math.min(32767, Math.round(value * 32767))))
      this.position += this.step
    }
    this.position -= input.length
    this.last = input[input.length - 1] ?? this.last
    return Int16Array.from(out)
  }
}

export interface Microphone {
  stop(): void
}

export class MicrophoneError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.name = 'MicrophoneError'
    this.code = code
  }
}

/** Abre el micrófono y entrega PCM16 a 16 kHz; `stop()` lo suelta. */
export async function openMicrophone(onPcm: (pcm: Int16Array) => void): Promise<Microphone> {
  if (!window.isSecureContext || !('mediaDevices' in navigator)) {
    throw new MicrophoneError('insecure')
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    throw new MicrophoneError(name === 'NotAllowedError' ? 'denied' : 'unavailable')
  }
  const context = new AudioContext()
  try {
    await context.audioWorklet.addModule(new URL('./pcmCapture.worklet.js', import.meta.url))
  } catch {
    stream.getTracks().forEach((track) => {
      track.stop()
    })
    void context.close()
    throw new MicrophoneError('unavailable')
  }
  const source = context.createMediaStreamSource(stream)
  const capture = new AudioWorkletNode(context, 'pcm-capture')
  const downsampler = new Downsampler(context.sampleRate)
  capture.port.onmessage = (event: MessageEvent<Float32Array>) => {
    onPcm(downsampler.push(event.data))
  }
  source.connect(capture)
  return {
    stop() {
      capture.port.onmessage = null
      source.disconnect()
      capture.disconnect()
      stream.getTracks().forEach((track) => {
        track.stop()
      })
      void context.close()
    },
  }
}
