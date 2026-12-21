import { describe, expect, it } from 'bun:test'
import {
  computeProjectDedupeKeys,
  formatProjectDisplayMeta,
  normalizeProjectNameKey,
  stripRedundantCodeFromName,
} from '@/lib/projects/display'

describe('项目展示规范化与去重键', () => {
  it('自动剥离项目名中与编号重复的括号或前后缀片段', () => {
    expect(
      stripRedundantCodeFromName('李心怡-BBOX-结构解析 (RP2026120017)', 'PRJ-2026-019', 'RP2026120017'),
    ).toBe('李心怡-BBOX-结构解析')
    expect(
      stripRedundantCodeFromName('罗丹-负染表征（RP2026120007）', 'PRJ-2026-012', 'RP2026120007'),
    ).toBe('罗丹-负染表征')
    expect(
      stripRedundantCodeFromName('RP2026110043 - 吴克-CPT1', 'PRJ-2026-010', 'RP2026110043'),
    ).toBe('吴克-CPT1')
  })

  it('formatProjectDisplayMeta 去除冗余单位后缀、统一空值占位并去重胶囊', () => {
    const meta1 = formatProjectDisplayMeta({
      code: 'PRJ-2026-015',
      geniusCode: 'RP2026120011',
      name: '王振杰-结构解析-中国科学院杭州医学研究所 (RP2026120011)',
      clientOrg: '中国科学院杭州医学研究所',
      clientContact: '王振杰',
      owner: '李京',
      sampleNames: ['LRP', 'GSTs-LRP', 'lrp', 'RP2026120011'],
      targetIds: ['LRP', 'P12345'],
    }, 3)

    expect(meta1.displayCode).toBe('RP2026120011')
    expect(meta1.displayName).toBe('王振杰-结构解析')
    expect(meta1.orgLabel).toBe('中国科学院杭州医学研究所')
    expect(meta1.hasOrg).toBe(true)
    expect(meta1.ownerLabel).toBe('李京')
    expect(meta1.hasOwner).toBe(true)
    expect(meta1.pills).toEqual(['LRP', 'GSTs-LRP', 'P12345'])

    const metaEmpty = formatProjectDisplayMeta({
      code: 'PRJ-2026-021',
      geniusCode: 'RP2026110018',
      name: '吴克-CPT1A (RP2026110018)',
      clientOrg: null,
      clientContact: null,
      owner: null,
      sampleNames: ['CPT1A nanodisc', 'CPT1A'],
      targetIds: [],
    }, 2)

    expect(metaEmpty.displayName).toBe('吴克-CPT1A')
    expect(metaEmpty.orgLabel).toBe('未填写单位')
    expect(metaEmpty.hasOrg).toBe(false)
    expect(metaEmpty.ownerLabel).toBe('未分配')
    expect(metaEmpty.hasOwner).toBe(false)
    expect(metaEmpty.pills).toEqual(['CPT1A nanodisc', 'CPT1A'])
  })

  it('computeProjectDedupeKeys 对带编号与不带编号的同名项目生成一致查重键', () => {
    const keysA = computeProjectDedupeKeys({
      name: '李心怡-BBOX-结构解析 (RP2026120017)',
      code: 'PRJ-2026-019',
      geniusCode: 'RP2026120017',
      clientOrg: '中国中医科学院中药资源中心',
    })
    const keysB = computeProjectDedupeKeys({
      name: '李心怡-BBOX-结构解析',
      code: 'PRJ-2026-025',
      geniusCode: 'rp2026120017',
      clientOrg: '中国中医科学院中药资源中心',
    })

    expect(keysA).toContain('gcode:RP2026120017')
    expect(keysB).toContain('gcode:RP2026120017')
    expect(normalizeProjectNameKey('李心怡-BBOX-结构解析 (RP2026120017)', 'PRJ-2026-019', 'RP2026120017')).toBe(
      normalizeProjectNameKey('李心怡-BBOX-结构解析', 'PRJ-2026-025', 'RP2026120017'),
    )
    expect(keysA.some(k => keysB.includes(k))).toBe(true)
  })
})
