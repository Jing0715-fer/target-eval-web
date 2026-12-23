import { describe, expect, test } from 'bun:test'
import { deriveSessionTitle } from '@/lib/kb/chat-history'

describe('KB chat history helpers', () => {
  test('deriveSessionTitle cleans whitespace and truncates long questions', () => {
    expect(deriveSessionTitle('   ')).toBe('知识库新对话')
    expect(deriveSessionTitle('  对比\n\tEGFR 与 HER2 的表达宿主  ')).toBe('对比 EGFR 与 HER2 的表达宿主')
    const longQ = '请系统梳理该靶点在 HEK293 与 Sf9 表达系统中的糖基化差异、纯化缓冲液配方以及稳定化突变策略与冷冻电镜制样条件'
    const title = deriveSessionTitle(longQ)
    expect(title.endsWith('…')).toBe(true)
    expect(title.length).toBe(37)
  })
})
