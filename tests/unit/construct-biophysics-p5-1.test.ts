import { describe, expect, it } from 'bun:test'
import {
  computeConstructBiophysics,
  formatConstructHandoverCsv,
  formatConstructHandoverMarkdown,
} from '@/lib/eval/construct-biophysics'
import type { ConstructProposal, SequenceTrackFeature } from '@/lib/agent/construct-designer-agent'

describe('P5-1 构建体理化参数计算与克隆交接包导出', () => {
  it('准确计算 MW、pI、280nm 消光系数（还原/氧化）、A280(0.1%) 与 GRAVY', () => {
    // 含 Trp(W)、Tyr(Y)、Cys(C) 以及碱性/酸性残基的确定性测试肽段
    const seq = 'MWYCCKKKKDDDDAAAAIIII'
    const bio = computeConstructBiophysics(seq, 1, seq.length)
    expect(bio).not.toBeNull()
    expect(bio!.lengthAa).toBe(21)
    // 1*W(5500) + 1*Y(1490) = 6990; 2 Cys → +125 = 7115
    expect(bio!.extCoeffReduced).toBe(6990)
    expect(bio!.extCoeffOxidized).toBe(7115)
    expect(bio!.cysCount).toBe(2)
    expect(bio!.mwKda).toBeGreaterThan(2.0)
    expect(bio!.mwKda).toBeLessThan(3.0)
    expect(bio!.abs01Percent).toBeGreaterThan(2.0)
    // 4K vs 4D 近似中性偏微碱
    expect(bio!.theoreticalPi).toBeGreaterThan(5.5)
    expect(bio!.theoreticalPi).toBeLessThan(9.5)
  })

  it('酸性肽段与碱性肽段的理论 pI 区分正确', () => {
    const acidic = computeConstructBiophysics('DDDDDDEEEEEEAAAAAA', 1, 18)!
    const basic = computeConstructBiophysics('KKKKKKRRRRRRAAAAAA', 1, 18)!
    expect(acidic.theoreticalPi).toBeLessThan(4.2)
    expect(basic.theoreticalPi).toBeGreaterThan(11.0)
  })

  it('精准识别 N-糖基化基序 N-X-[S/T]（排除 N-P-S/T）并触发宿主/边界预警', () => {
    // 位置(1-based): N2-A3-S4 (命中 N2), N6-P7-T8 (Pro 排除), N10-G11-T12 (命中 N10), 4个 Cys
    const seq = 'ANASPNPTANGTCCCCIIIIIIIIIIIIIIIIIIII'
    const features: SequenceTrackFeature[] = [
      { type: 'tm', label: 'TM1', begin: 15, end: 34 },
    ]
    // 截断区间 1-25 切入 TM1 (15-34)，且选用 E. coli
    const bio = computeConstructBiophysics(seq, 1, 25, features, 'E. coli BL21(DE3)')!
    expect(bio.nGlycoSites).toEqual([2, 10])
    expect(bio.cysCount).toBe(4)
    expect(bio.boundaryWarnings.some(w => w.includes('跨膜段'))).toBe(true)
    expect(bio.boundaryWarnings.some(w => w.includes('N-糖基化'))).toBe(true)
    expect(bio.boundaryWarnings.some(w => w.includes('半胱氨酸'))).toBe(true)
    expect(bio.boundaryWarnings.some(w => w.includes('GRAVY'))).toBe(true)
  })

  it('导出 CSV（含 UTF-8 BOM 与逗号转义）及 Markdown 湿实验交接单', () => {
    const constructs: ConstructProposal[] = [
      {
        name: 'ECD-Soluble',
        startAa: 22,
        endAa: 120,
        targetMethod: 'X-ray',
        host: 'HEK293F',
        vector: 'pCAG-Fc',
        tag: 'C-His8',
        rationale: '保留完整胞外域，去除跨膜段与柔性尾',
        detergentOrBuffer: '20 mM HEPES pH 7.4, 150 mM NaCl',
      },
    ]
    const fakeSeq = 'M'.repeat(21) + 'W'.repeat(10) + 'A'.repeat(89)
    const bio = computeConstructBiophysics(fakeSeq, 22, 120)

    const csv = formatConstructHandoverCsv('EGFR (P00533)', constructs, [bio])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('ECD-Soluble')
    expect(csv).toContain('22-120')
    expect(csv).toContain('"20 mM HEPES pH 7.4, 150 mM NaCl"')

    const md = formatConstructHandoverMarkdown('EGFR (P00533)', '优先胞外可溶域结晶', constructs, [bio])
    expect(md).toContain('# 湿实验构建体克隆交接单 — EGFR (P00533)')
    expect(md).toContain('ECD-Soluble')
    expect(md).toContain('A280 (0.1%)')
  })
})
