import { describe, expect, test } from 'bun:test'
import { buildCapacityGanttModel, type CapacityGanttProjectInput } from '@/lib/projects/capacity-gantt'

const NOW_MS = Date.parse('2026-12-23T08:00:00Z')

function makeProject(overrides: Partial<CapacityGanttProjectInput> & { id: string; code: string; name: string }): CapacityGanttProjectInput {
  return {
    stage: 'purification',
    owner: '李京',
    methodGoal: 'Cryo-EM 单颗粒解析',
    startDate: '2026-12-15',
    dueDate: '2027-01-10',
    updatedAt: '2026-12-22T08:00:00Z',
    targetIds: ['P08637'],
    jobIds: ['job_1'],
    ...overrides,
  }
}

describe('Phase 9A: 产能排期甘特图与周度负荷热力带引擎', () => {
  test('按负责人分组计算泳道并发负荷与高风险排序', () => {
    const projects: CapacityGanttProjectInput[] = [
      makeProject({ id: 'p1', code: 'P001', name: 'GPCR-A', owner: '李京', startDate: '2026-12-14', dueDate: '2027-01-15' }),
      makeProject({ id: 'p2', code: 'P002', name: 'GPCR-B', owner: '李京', startDate: '2026-12-16', dueDate: '2026-12-20' }), // overdue -> high risk
      makeProject({ id: 'p3', code: 'P003', name: 'Kinase-C', owner: '李京', startDate: '2026-12-21', dueDate: '2027-01-18' }),
      makeProject({ id: 'p4', code: 'P004', name: 'Enzyme-D', owner: '王明', methodGoal: 'X-ray 晶体学', startDate: '2026-12-20', dueDate: '2027-01-05' }),
      makeProject({ id: 'p5', code: 'P005', name: 'Done-E', owner: '王明', stage: 'delivered', startDate: '2026-12-01', deliveredAt: '2026-12-18' }),
    ]

    const model = buildCapacityGanttModel(projects, {
      groupBy: 'owner',
      windowWeeks: 8,
      activeOnly: true,
      nowMs: NOW_MS,
    })

    // activeOnly 应过滤 delivered 项目 p5
    expect(model.totalVisible).toBe(4)
    expect(model.todayPct).not.toBeNull()
    expect(model.weeks.length).toBe(8)
    expect(model.lanes.length).toBe(2)

    // 李京有 1 个高风险超期项目，排在首位
    const firstLane = model.lanes[0]
    expect(firstLane.label).toBe('李京')
    expect(firstLane.highRiskCount).toBe(1)
    expect(firstLane.peakLoad).toBe(3)
    expect(firstLane.bars[0].status).toBe('overdue')
    // 3 并发触发单泳道 tight 预警
    expect(firstLane.weeklyLoads.some(w => w.loadLevel === 'tight')).toBe(true)
  })

  test('按技术路线分组并识别未填截止日的估算排期', () => {
    const projects: CapacityGanttProjectInput[] = [
      makeProject({ id: 'p1', code: 'P010', name: 'Cryo-1', methodGoal: 'Cryo-EM SPA', startDate: '2026-12-18', dueDate: null }),
      makeProject({ id: 'p2', code: 'P011', name: 'Xray-1', methodGoal: 'X-ray 共晶', startDate: '2026-12-22', dueDate: '2027-01-12' }),
    ]

    const model = buildCapacityGanttModel(projects, {
      groupBy: 'method',
      windowWeeks: 4,
      nowMs: NOW_MS,
    })

    expect(model.lanes.map(l => l.label).sort()).toEqual(['Cryo-EM 冷冻电镜', 'X-ray 晶体学'])
    const cryoBar = model.lanes.find(l => l.label === 'Cryo-EM 冷冻电镜')!.bars[0]
    expect(cryoBar.estimatedDue).toBe(true)
    expect(cryoBar.widthPct).toBeGreaterThan(0)
  })

  test('提取 Genius LIMS 节点里程碑并精准标记延期节点', () => {
    const projects: CapacityGanttProjectInput[] = [
      makeProject({
        id: 'p1',
        code: 'P020',
        name: 'BBOX-Cryo',
        startDate: '2026-12-15',
        dueDate: '2027-01-20',
        geniusMeta: {
          services: [
            {
              serviceId: 'svc-1',
              orderId: 'ord-1',
              code: 'SF20261201',
              contractNo: 'CT-01',
              name: '冷冻制样与数据收集',
              category: 'Cryo-EM',
              status: '进行中',
              sampleCount: 2,
              nodeCount: 2,
              reportCount: 1,
              nodes: [
                {
                  id: 'n1',
                  name: '蛋白纯化 QC',
                  status: '已完成',
                  cycleDescription: '7d',
                  plannedDueDate: '2026-12-18',
                  actualDeliveredDate: '2026-12-18',
                  varianceDays: 0,
                  deliverables: [],
                },
                {
                  id: 'n2',
                  name: '负染筛选',
                  status: '进行中',
                  cycleDescription: '5d',
                  plannedDueDate: '2026-12-21',
                  varianceDays: 2,
                  deliverables: [],
                },
              ],
            },
          ],
        },
      }),
    ]

    const model = buildCapacityGanttModel(projects, { groupBy: 'stage', windowWeeks: 8, nowMs: NOW_MS })
    expect(model.lanes.length).toBe(1)
    const markers = model.lanes[0].bars[0].nodeMarkers
    expect(markers.length).toBe(2)
    expect(markers[0].isDone).toBe(true)
    expect(markers[0].isDelayed).toBe(false)
    expect(markers[1].name).toBe('负染筛选')
    expect(markers[1].isDelayed).toBe(true)
    expect(markers[1].varianceDays).toBe(2)
  })
})
