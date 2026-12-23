import { afterAll, describe, expect, test } from 'bun:test'
import {
  appendKbChatMessage,
  compressChatHistory,
  createKbChatSession,
  deleteKbChatSession,
  formatSessionAsMarkdown,
  listKbChatSessions,
  renameKbChatSession,
} from '@/lib/kb/chat-history'
import type { RequestOwner } from '@/lib/eval/request-guard'

const ownerA: RequestOwner = { ip: '127.0.0.1', key: 'owner_p64_test_a', ipKey: 'ip_p64_a', mask: '127.0.0.*', source: 'cookie' }
const ownerB: RequestOwner = { ip: '127.0.0.2', key: 'owner_p64_test_b', ipKey: 'ip_p64_b', mask: '127.0.0.*', source: 'cookie' }
const createdIds: string[] = []

afterAll(async () => {
  for (const id of createdIds) {
    await deleteKbChatSession(id, ownerA).catch(() => {})
  }
})

describe('P6-4: KB session search, rename, export & long-history compression', () => {
  test('searches sessions by title or message content and renames with owner check', async () => {
    const s1 = await createKbChatSession({
      owner: ownerA,
      title: 'EGFR 冷冻电镜制样讨论',
      scopeKind: 'target',
      scopeId: 'P00533',
      scopeLabel: 'P00533 · EGFR',
    })
    createdIds.push(s1.id)

    await appendKbChatMessage(s1.id, {
      role: 'user',
      content: 'LMNG 与 GDN 去垢剂切换比例怎么选？',
    })
    await appendKbChatMessage(s1.id, {
      role: 'assistant',
      content: '建议先用 1% LMNG 增溶，再在 SEC 阶段切换至 0.006% GDN [PDB:7SYD]。',
    })

    const hitByContent = await listKbChatSessions(ownerA, { query: '0.006% GDN' })
    expect(hitByContent.some(s => s.id === s1.id)).toBe(true)

    const hitByTitle = await listKbChatSessions(ownerA, { query: '冷冻电镜制样' })
    expect(hitByTitle.some(s => s.id === s1.id)).toBe(true)

    const miss = await listKbChatSessions(ownerA, { query: '完全不存在的关键词XYZ999' })
    expect(miss.some(s => s.id === s1.id)).toBe(false)

    // Non-owner cannot rename
    const forbidden = await renameKbChatSession(s1.id, '恶意篡改标题', ownerB)
    expect(forbidden).toBeNull()

    // Owner can rename
    const renamed = await renameKbChatSession(s1.id, 'EGFR 膜蛋白去垢剂切换方案', ownerA)
    expect(renamed?.title).toBe('EGFR 膜蛋白去垢剂切换方案')
  })

  test('compresses long chat history while preserving recent turns and citation anchors', () => {
    const shortHistory = [
      { role: 'user' as const, content: '简短问题 1' },
      { role: 'assistant' as const, content: '简短回答 1' },
    ]
    const shortRes = compressChatHistory(shortHistory)
    expect(shortRes.summary).toBeNull()
    expect(shortRes.compressedCount).toBe(0)
    expect(shortRes.recent).toHaveLength(2)

    const longHistory = [
      { role: 'user' as const, content: '请介绍 P00533 的代表结构' },
      { role: 'assistant' as const, content: '代表结构为 [PDB:7SYD] 与 [PMID:34567890]，采用 HEK293F 表达。' },
      { role: 'user' as const, content: '它的去垢剂条件是什么？' },
      { role: 'assistant' as const, content: '内部复盘 [复盘:m_001] 建议优先采用 GDN 体系。' },
      { role: 'user' as const, content: '轮次 3 问题' },
      { role: 'assistant' as const, content: '轮次 3 回答' },
      { role: 'user' as const, content: '轮次 4 问题' },
      { role: 'assistant' as const, content: '轮次 4 回答' },
      { role: 'user' as const, content: '轮次 5 问题' },
      { role: 'assistant' as const, content: '轮次 5 回答' },
    ]
    const comp = compressChatHistory(longHistory, { keepRecent: 6 })
    expect(comp.compressedCount).toBe(4)
    expect(comp.recent).toHaveLength(6)
    expect(comp.summary).not.toBeNull()
    expect(comp.summary).toContain('[PDB:7SYD]')
    expect(comp.summary).toContain('[PMID:34567890]')
    expect(comp.summary).toContain('[复盘:m_001]')
  })

  test('formats conversation session into clean Markdown with citations', () => {
    const md = formatSessionAsMarkdown(
      { title: 'p53 表达条件排查', scopeLabel: 'P04637 · TP53' },
      [
        { role: 'user', content: '核心结构域怎么截断？' },
        {
          role: 'assistant',
          content: '推荐使用 94-312 aa 并在 E. coli 低温诱导 [PDB:2OCJ]。',
          engine: 'Gemini',
          citations: [{ anchor: '[PDB:2OCJ]', title: 'Crystal structure of p53', url: 'https://www.rcsb.org/structure/2OCJ' }],
        },
      ],
    )
    expect(md).toContain('# p53 表达条件排查')
    expect(md).toContain('## Q1：用户提问')
    expect(md).toContain('### 助手回答（Gemini）')
    expect(md).toContain('[PDB:2OCJ] Crystal structure of p53')
  })
})
