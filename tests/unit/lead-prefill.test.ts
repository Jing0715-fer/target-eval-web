import { describe, expect, test } from 'bun:test'
import {
  inferMethodGoalFromText,
  mapGeniusExperimentToFormValues,
  mapGeniusLeadToFormValues,
} from '@/lib/genius/lead-prefill'
import type {
  GeniusExperimentProjectSummary,
  GeniusLeadSummary,
} from '@/lib/genius/client'

describe('inferMethodGoalFromText', () => {
  test('infers Cryo-EM, X-ray, NMR, and expression goals', () => {
    expect(inferMethodGoalFromText(['冷冻电镜单颗粒结构解析'])).toBe('Cryo-EM')
    expect(inferMethodGoalFromText(['X-ray 晶体衍射结构'])).toBe('X-ray')
    expect(inferMethodGoalFromText(['溶液 NMR 构象分析'])).toBe('NMR')
    expect(inferMethodGoalFromText(['HEK293 蛋白表达纯化'])).toBe('蛋白表达纯化')
    expect(inferMethodGoalFromText(['常规商务沟通'])).toBe('')
  })
})

describe('mapGeniusLeadToFormValues', () => {
  const sampleLead: GeniusLeadSummary = {
    leadId: 'L-20260410',
    organization: '恒瑞医药',
    contactName: '张博士',
    statusCode: 'EVALUATING',
    statusName: '技术评估中',
    isWon: false,
    services: ['冷冻电镜单颗粒', '膜蛋白表达纯化'],
    owners: ['李BD', '王科学家'],
    uniprots: ['p00533', 'P04626'],
    feasibilityCount: 2,
    feasibilityExcerpt: '推荐 HEK293F 共表达，去垢剂筛选 DDM/CHS 与 GDN。',
    remark: '客户希望两周内出初评',
    attachments: [
      {
        id: 'att-1',
        fileName: 'eval.docx',
        filePath: '/uploads/eval.docx',
        fileSize: 20480,
        fileExtension: '.docx',
        source: 'feasibility',
        isEvalForm: true,
        uploadedAt: '2026-04-12T08:00:00Z',
      },
    ],
    hasEvalForm: true,
    updatedAt: '2026-04-12T08:00:00Z',
  }

  test('preserves lead stage when creating a new lead and fills leadMeta fields', () => {
    const res = mapGeniusLeadToFormValues(sampleLead, 'lead')
    expect(res.stage).toBe('lead')
    expect(res.name).toBe('恒瑞医药 P00533 意向评估')
    expect(res.clientOrg).toBe('恒瑞医药')
    expect(res.clientContact).toBe('张博士')
    expect(res.owner).toBe('李BD')
    expect(res.bdOwner).toBe('李BD、王科学家')
    expect(res.leadSource).toBe('Genius 商机同步')
    expect(res.winProbability).toBe('60')
    expect(res.methodGoal).toBe('Cryo-EM')
    expect(res.priority).toBe('high')
    expect(res.targetIds).toBe('P00533, P04626')
    expect(res.geniusCode).toBe('LEAD-L-20260410')
    expect(res.startDate).toBe('2026-04-12')
    expect(res.summary).toContain('可行性评估摘录')
    expect(res.leadNotes).toContain('含 .docx 评估表')
  })

  test('maps won lead to contracted when current stage is not lead', () => {
    const wonLead: GeniusLeadSummary = { ...sampleLead, isWon: true }
    const res = mapGeniusLeadToFormValues(wonLead, 'evaluating')
    expect(res.stage).toBe('contracted')
    expect(res.winProbability).toBe('90')
  })
})

describe('mapGeniusExperimentToFormValues', () => {
  const sampleProj: GeniusExperimentProjectSummary = {
    id: 'exp-99',
    code: 'SJ20260088',
    name: 'GLP-1R 复合物冷冻电镜解析',
    projectType: 'electron_microscopy',
    businessType: 'commercial',
    status: '进行中',
    customerOrg: '信达生物',
    customerName: '陈总监',
    creatorName: '赵PM',
    scientistNames: ['周科学家'],
    startDate: '2026-03-01T00:00:00Z',
    endDate: '2026-06-30T00:00:00Z',
    progressPercent: 65,
    experimentCount: 12,
    targetCount: 1,
    targetResolutionA: 2.8,
    emMethods: ['Cryo-EM SPA'],
    emResearchObject: 'GPCR-Gs 复合物',
    primaryTarget: {
      id: 't1',
      name: 'GLP-1R',
      uniprotId: 'P43220',
      proteinType: '膜蛋白 GPCR',
      expressionSystem: 'Sf9',
      expressionVector: 'pFastBac',
      expressionSequence: '',
      isPrimary: true,
    },
    updatedAt: '2026-04-10T00:00:00Z',
    suggestedStage: 'purification',
  }

  test('maps experiment project fields cleanly and respects lead stage', () => {
    const leadMode = mapGeniusExperimentToFormValues(sampleProj, 'lead')
    expect(leadMode.stage).toBe('lead')
    expect(leadMode.geniusCode).toBe('SJ20260088')
    expect(leadMode.targetIds).toBe('P43220')
    expect(leadMode.owner).toBe('周科学家')
    expect(leadMode.bdOwner).toBe('赵PM')
    expect(leadMode.leadSource).toBe('Genius 商机同步')
    expect(leadMode.startDate).toBe('2026-03-01')
    expect(leadMode.dueDate).toBe('2026-06-30')
    expect(leadMode.summary).toContain('2.8 Å')
    expect(leadMode.summary).toContain('膜蛋白 GPCR')

    const projMode = mapGeniusExperimentToFormValues(sampleProj, 'evaluating')
    expect(projMode.stage).toBe('purification')
  })
})
