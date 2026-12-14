import { Downsampler } from './microphone'

describe('Downsampler', () => {
  it('keeps one sample in three from 48 kHz and scales to PCM16', () => {
    const input = Float32Array.from({ length: 9 }, (_, i) => i / 10)
    const out = new Downsampler(48_000).push(input)
    expect(Array.from(out)).toEqual([0, 9830, 19660])
  })

  it('continues across blocks as if the audio were one block', () => {
    const whole = Float32Array.from({ length: 4410 }, (_, i) => Math.sin(i / 7))
    const once = new Downsampler(44_100).push(whole)
    const split = new Downsampler(44_100)
    const parts = [split.push(whole.subarray(0, 1000)), split.push(whole.subarray(1000, 2333)), split.push(whole.subarray(2333))]
    const joined = Int16Array.from(parts.flatMap((part) => Array.from(part)))
    expect(joined.length).toBe(once.length)
    joined.forEach((value, i) => {
      expect(Math.abs(value - (once[i] ?? 0))).toBeLessThanOrEqual(1)
    })
  })

  it('clips values outside -1..1', () => {
    expect(Array.from(new Downsampler(16_000).push(Float32Array.from([2, -2])))).toEqual([32767, -32768])
  })
})
