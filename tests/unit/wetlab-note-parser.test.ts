import { describe, expect, test } from 'bun:test'
import {
  parseWetlabNoteDeterministic,
  parseWetlabNoteToOutcomeDraft,
} from '@/lib/projects/wetlab-note-parser'
import { parseTargetOutcome } from '@/lib/projects/target-outcome-contract'

describe('L2 wetlab note parser', () => {
  test('extracts structured Cryo-EM fields from free-text Chinese weekly report deterministically', () => {
    const note =
      '本周完成 TMC1-dC 在 HEK293F 中的表达纯化，0.002% LMNG 体系，20 mM HEPES pH 7.5 150 mM NaCl 缓冲液，SEC 单体峰纯度 94%，产率 3.6 mg/L。Quantifoil Au R1.2/1.3 载网 300kV Krios 收集 18.5 万颗粒，最终分辨率 2.85 Å，成功达标。'

    const res = parseWetlabNoteDeterministic(note, {
      targetIds: ['Q8TDI8'],
      constructs: [
        { name: 'TMC1-FL', host: 'HEK293F' },
        { name: 'TMC1-dC', host: 'HEK293F' },
      ],
      owner: '李工',
    })

    expect(res.parserMode).toBe('deterministic')
    expect(res.draft.constructName).toBe('TMC1-dC')
    expect(res.draft.expressionHost).toBe('HEK293F')
    expect(res.draft.detergent).toBe('LMNG')
    expect(res.draft.purityPct).toBe(94)
    expect(res.draft.yieldMgPerL).toBe(3.6)
    expect(res.draft.oligomerState).toBe('monomer')
    expect(res.draft.finalResolutionA).toBe(2.85)
    expect(res.draft.particleCount).toBe(185_000)
    expect(res.draft.stage).toBe('data_collect')
    expect(res.draft.verdict).toBe('success')
    expect(parseTargetOutcome(res.draft).ok).toBe(true)
  })

  test('captures negative-sample failure tags and rescue action deterministically', () => {
    const note =
      'UltrAuFoil R1.2/1.3 冷冻筛网结果显示颗粒优势取向明显且冰层过厚，目前阶段受阻。建议换用 GDN 并添加 0.05% 氟化去垢剂重筛。'

    const res = parseWetlabNoteDeterministic(note, { targetIds: ['P00533'] })

    expect(res.draft.stage).toBe('cryo_screen')
    expect(res.draft.verdict).toBe('blocked')
    expect(res.draft.failureTaxonomy).toContain('preferred_orientation')
    expect(res.draft.failureTaxonomy).toContain('ice_thickness')
    expect(res.draft.rescueActionTaken).toContain('换用 GDN')
    expect(parseTargetOutcome(res.draft).ok).toBe(true)
  })

  test('uses LLM structured output when available and falls back cleanly on LLM error', async () => {
    const note = 'Expi293 表达纯化顺利，LMNG 体系，冷冻筛样颗粒均一，准备上 Krios。'

    const okRes = await parseWetlabNoteToOutcomeDraft(
      note,
      { targetIds: ['P04637'] },
      {
        llmFn: async () => ({
          ok: true,
          text: JSON.stringify({
            stage: 'cryo_screen',
            verdict: 'success',
            expressionHost: 'Expi293',
            detergent: 'LMNG',
            gridScreeningVerdict: 'pass',
            failureTaxonomy: [],
            notes: 'Expi293 表达纯化及冷冻筛样颗粒均一，具备上机条件。',
          }),
        }),
      },
    )

    expect(okRes.parserMode).toBe('llm')
    expect(okRes.draft.verdict).toBe('success')
    expect(okRes.draft.gridScreeningVerdict).toBe('pass')
    expect(parseTargetOutcome(okRes.draft).ok).toBe(true)

    const fallbackRes = await parseWetlabNoteToOutcomeDraft(
      note,
      { targetIds: ['P04637'] },
      {
        llmFn: async () => {
          throw new Error('simulated timeout')
        },
      },
    )

    expect(fallbackRes.parserMode).toBe('deterministic')
    expect(fallbackRes.draft.detergent).toBe('LMNG')
    expect(parseTargetOutcome(fallbackRes.draft).ok).toBe(true)
  })
})
