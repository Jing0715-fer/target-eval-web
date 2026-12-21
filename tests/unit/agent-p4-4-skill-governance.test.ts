import { describe, expect, it } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  loadSkillGovernanceMap,
  saveSkillGovernanceOverride,
  synthesizeRetrospectiveSkills,
  type RetrospectiveSourceRecord,
} from '@/lib/agent/skills/retrospective-skills'
import type { ScoreReviewInput } from '@/lib/eval/score-llm'

const sampleInput: ScoreReviewInput = {
  sequenceLength: 907,
  features: [{ type: 'Transmembrane', description: 'TM1', begin: 540, end: 562 }],
  directPdbs: [],
  blastHits: [],
  coveragePercent: 0,
  targetName: 'LGR5',
  uniprotId: 'O75473',
}

describe('P4-4: 复盘技能人机审核治理（置顶 / 屏蔽 / 修订文案）', () => {
  it('屏蔽脏记录、置顶金标准并优先使用人工修订文案', () => {
    const records: RetrospectiveSourceRecord[] = [
      {
        milestoneId: 'ms-dirty',
        projectCode: 'PRJ-DIRTY',
        projectName: 'LGR5 脏数据',
        targetIds: ['O75473'],
        stage: 'purification',
        status: 'failed',
        title: '误操作污染',
        lessonsLearned: '不应进入 Agent 先验的偶发失误',
        disabled: true,
      },
      {
        milestoneId: 'ms-normal',
        projectCode: 'PRJ-NORM',
        projectName: 'LGR5 普通记录',
        targetIds: ['O75473'],
        stage: 'expression',
        status: 'succeeded',
        title: '常规表达',
        lessonsLearned: '普通表达记录',
      },
      {
        milestoneId: 'ms-gold',
        projectCode: 'PRJ-GOLD',
        projectName: 'GPCR 膜蛋白金标准',
        targetIds: ['P99999'],
        stage: 'purification',
        status: 'succeeded',
        title: 'GDN 置换',
        lessonsLearned: '旧版简短教训',
        editedLesson: '人工修订金标准：跨膜蛋白优先 LMNG/CHS 增溶并换液 0.01% GDN',
        pinned: true,
        params: { detergent: 'GDN' },
      },
    ]

    const skills = synthesizeRetrospectiveSkills(records, sampleInput, 2)
    expect(skills).toHaveLength(2)

    // 同靶点技能排除已屏蔽的 PRJ-DIRTY
    expect(skills[0].id).toBe('retro-direct-experience')
    expect(skills[0].instructions).toContain('[项目:PRJ-NORM')
    expect(skills[0].instructions).not.toContain('PRJ-DIRTY')

    // 膜蛋白类技能优先置顶 PRJ-GOLD 并使用人工修订文案
    expect(skills[1].id).toBe('retro-membrane-pitfalls')
    expect(skills[1].instructions).toContain('[项目:PRJ-GOLD｜置顶金标准')
    expect(skills[1].instructions).toContain('人工修订金标准：跨膜蛋白优先 LMNG/CHS 增溶并换液 0.01% GDN')
  })

  it('saveSkillGovernanceOverride 与 loadSkillGovernanceMap 完整持久化往返', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'te-skill-gov-'))
    const govFile = path.join(tmpDir, 'governance.json')
    try {
      const saved = await saveSkillGovernanceOverride(
        {
          milestoneId: 'ms-1',
          pinned: true,
          disabled: false,
          editedLesson: '精简后的膜蛋白避坑规则',
        },
        govFile,
      )
      expect(saved.pinned).toBe(true)
      expect(saved.editedLesson).toBe('精简后的膜蛋白避坑规则')

      // 部分更新仅修改 disabled，不丢失 pinned 与 editedLesson
      await saveSkillGovernanceOverride({ milestoneId: 'ms-1', disabled: true }, govFile)
      const loaded = await loadSkillGovernanceMap(govFile)
      expect(loaded['ms-1']?.disabled).toBe(true)
      expect(loaded['ms-1']?.pinned).toBe(true)
      expect(loaded['ms-1']?.editedLesson).toBe('精简后的膜蛋白避坑规则')
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
