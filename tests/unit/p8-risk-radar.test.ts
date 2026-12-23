import { describe, expect, it } from 'bun:test'
import {
  buildFallbackStandupBrief,
  buildRiskRadarItems,
  renderStandupOnePagerHtml,
  type RiskRadarProjectInput,
} from '@/lib/projects/risk-radar'

const NOW = Date.parse('2026-12-23T00:00:00.000Z')

describe('P8-4 risk radar & Monday standup one-pager', () => {
  it('excludes delivered/paused projects and ranks high-risk projects first', () => {
    const inputs: RiskRadarProjectInput[] = [
      {
        id: 'p-done',
        code: 'PRJ-DONE',
        name: '已交付项目',
        stage: 'delivered',
        dueDate: '2026-12-01',
        hasBlockedMilestone: true,
      },
      {
        id: 'p-low',
        code: 'PRJ-LOW',
        name: '待评估项目',
        stage: 'evaluating',
        owner: '王五',
        priority: 'normal',
        updatedAt: '2026-12-22T00:00:00.000Z',
        targetIds: ['P12345'],
        jobIds: [],
      },
      {
        id: 'p-high',
        code: 'PRJ-HIGH',
        name: '阻塞超期项目',
        stage: 'purification',
        owner: '李京',
        priority: 'high',
        dueDate: '2026-12-10',
        updatedAt: '2026-12-01T00:00:00.000Z',
        hasBlockedMilestone: true,
      },
    ]

    const { items, stats } = buildRiskRadarItems(inputs, 7, NOW)
    expect(stats.activeProjects).toBe(2)
    expect(stats.atRiskCount).toBe(2)
    expect(stats.highRiskCount).toBe(1)
    expect(stats.overdueCount).toBe(1)
    expect(stats.blockedCount).toBe(1)
    expect(stats.noEvalCount).toBe(1)
    expect(items[0]?.id).toBe('p-high')
    expect(items[0]?.riskScore).toBeGreaterThan(items[1]!.riskScore)
    expect(items.some(i => i.id === 'p-done')).toBe(false)
  })

  it('builds a healthy standup brief when no active project has risks', () => {
    const brief = buildFallbackStandupBrief(
      [
        {
          id: 'p-ok',
          code: 'PRJ-OK',
          name: '正常推进项目',
          stage: 'expression',
          owner: '李京',
          updatedAt: '2026-12-22T12:00:00.000Z',
          dueDate: '2027-01-20',
          jobIds: ['j1'],
          targetIds: ['P99999'],
        },
      ],
      7,
      NOW,
    )
    expect(brief.mode).toBe('fallback')
    expect(brief.portfolioHealth).toBe('healthy')
    expect(brief.radarItems.length).toBe(0)
    expect(brief.agenda.length).toBe(1)
    expect(brief.markdown).toContain('整体健康')
  })

  it('escapes HTML when rendering standup one-pager HTML', () => {
    const brief = buildFallbackStandupBrief(
      [
        {
          id: 'p-xss',
          code: 'PRJ-X',
          name: '蛋白 <script>alert(1)</script>',
          stage: 'purification',
          owner: '测试员',
          dueDate: '2026-12-10',
          hasBlockedMilestone: true,
        },
      ],
      7,
      NOW,
    )
    const html = renderStandupOnePagerHtml(brief)
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('STANDUP')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })
})
