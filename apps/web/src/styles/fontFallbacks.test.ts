/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const CARBON_STYLES = readFileSync(resolve(__dirname, 'index.scss'), 'utf8')
const M3_TYPE = readFileSync(resolve(__dirname, 'm3/_type.scss'), 'utf8')

const REQUIRED_FALLBACKS = [
  'Noto Sans',
  'PingFang SC',
  'Hiragino Sans',
  'Microsoft YaHei',
  'Noto Sans CJK SC',
  'Malgun Gothic',
  'Segoe UI',
]

describe('system font fallbacks for Cyrillic and CJK', () => {
  it.each(REQUIRED_FALLBACKS)('includes %s in Carbon and M3 font stacks', (font) => {
    expect(CARBON_STYLES).toContain(font)
    expect(M3_TYPE).toContain(font)
  })

  it('never loads remote font URLs', () => {
    expect(CARBON_STYLES).not.toMatch(/https?:\/\//)
    expect(M3_TYPE).not.toMatch(/https?:\/\//)
  })
})
