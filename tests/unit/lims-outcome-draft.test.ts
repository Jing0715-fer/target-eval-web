import { describe, expect, test } from 'bun:test'
import {
  buildOutcomeDraftFromReportSignals,
  extractLimsOutcomeDraftsFromMilestones,
} from '@/lib/genius/outcome-draft'
import { extractStructuredParamsFromGeniusReport } from '@/lib/genius/report-parser'
import { parseTargetOutcome } from '@/lib/projects/target-outcome-contract'

describe('Genius LIMS -> TargetOutcome L1 draft extractor', () => {
  test('extracts high-confidence Cryo-EM success draft from parsed Genius report', () => {
    const rawReport = {
      data: {
        summary: '300kV Krios 数据收集完成，获得 2.75 Å 高分辨率冷冻电镜结构',
        content: {
          data: {
            samples: {
              items: [
                {
                  name: 'TMC1-FL-LMNG',
                  buffer: '20 mM HEPES pH 7.5, 150 mM NaCl, 0.002% LMNG',
                  concentration: '3.2 mg/mL',
                },
              ],
            },
            cryo_sample_preparation: {
              grid_type: 'Quantifoil Au R1.2/1.3 300 mesh',
            },
            conclusion: 'HEK293F 表达纯化均一，Krios 收集达标，最终分辨率 2.75 Å',
          },
        },
      },
    }

    const parsed = extractStructuredParamsFromGeniusReport(rawReport)
    const draft = buildOutcomeDraftFromReportSignals({
      externalRunId: 'lims-ms-rep-001',
      sourceTitle: '[Genius 报告解析] Cryo-EM 数据收集终版报告',
      params: parsed.params,
      notes: parsed.highlights.join('\n'),
      sampleNames: parsed.sampleNames,
      targetId: 'Q8TDI8',
      recordedAt: '2026-12-20T10:00:00Z',
    })

    expect(draft).not.toBeNull()
    expect(draft!.confidence).toBe('high')
    expect(draft!.payload.stage).toBe('data_collect')
    expect(draft!.payload.verdict).toBe('success')
    expect(draft!.payload.finalResolutionA).toBe(2.75)
    expect(draft!.payload.expressionHost).toBe('HEK293F')
    expect(draft!.payload.detergent).toBe('LMNG')
    expect(draft!.payload.yieldMgPerL).toBeUndefined() // mg/mL 浓度不误判为 mg/L 产率

    const contractCheck = parseTargetOutcome(draft!.payload)
    expect(contractCheck.ok).toBe(true)
  })

  test('captures negative-sample cryo screening draft with failure taxonomy', () => {
    const draft = buildOutcomeDraftFromReportSignals({
      externalRunId: 'lims-ms-cryo-002',
      sourceTitle: '[Genius 报告解析] 200kV 冷冻筛网评估报告',
      params: {
        gridType: 'UltrAuFoil R1.2/1.3',
        detergent: 'DDM',
      },
      notes: '结论：颗粒存在明显优势取向，且边缘冰层过厚，建议换用 LMNG 或添加氟化去垢剂重筛。',
      targetId: 'P00533',
    })

    expect(draft).not.toBeNull()
    expect(draft!.payload.stage).toBe('cryo_screen')
    expect(draft!.payload.verdict).toBe('blocked')
    expect(draft!.payload.gridScreeningVerdict).toBe('preferred_orientation')
    expect(draft!.payload.failureTaxonomy).toContain('preferred_orientation')
    expect(draft!.payload.failureTaxonomy).toContain('ice_thickness')
    expect(parseTargetOutcome(draft!.payload).ok).toBe(true)
  })

  test('deduplicates already confirmed runIds and ignores non-Genius or signal-less milestones', () => {
    const drafts = extractLimsOutcomeDraftsFromMilestones(
      {
        stage: 'purification',
        owner: '张三',
        targetIds: ['P04637'],
        constructs: [{ name: 'p53-core', host: 'E. coli' }],
        milestones: [
          {
            id: 'ms_confirmed',
            stage: 'purification',
            title: '[Genius 报告解析] 已确认纯化报告',
            params: { detergent: 'GDN', purityPct: '95%' },
            notes: '纯化通过',
          },
          {
            id: 'ms_pending',
            stage: 'purification',
            title: '[Genius 报告解析] 新同步纯化报告',
            params: { detergent: 'LMNG', purityPct: '92%', yieldMgPerL: '4.5 mg/L' },
            notes: 'SEC 峰形均一，纯度 92%，通过质控',
            recordedAt: '2026-12-24',
          },
          {
            id: 'ms_noise',
            stage: 'purification',
            title: '[Genius 报告解析] 空壳占位报告',
            params: {},
            notes: '无参数说明',
          },
          {
            id: 'ms_manual',
            stage: 'purification',
            title: '普通人工里程碑',
            params: { detergent: 'DDM' },
          },
        ],
      },
      new Set(['lims-ms-ms_confirmed']),
    )

    expect(drafts).toHaveLength(1)
    expect(drafts[0].externalRunId).toBe('lims-ms-ms_pending')
    expect(drafts[0].payload.stage).toBe('purification')
    expect(drafts[0].payload.verdict).toBe('success')
    expect(drafts[0].payload.purityPct).toBe(92)
    expect(drafts[0].payload.yieldMgPerL).toBe(4.5)
    expect(drafts[0].payload.constructName).toBe('p53-core')
  })
})
