/**
 * POST /api/genius/index-kb
 * - { projectId, fetchRemoteReports?: boolean }：将单个项目的 Genius 制样/电镜报告与已缓存 PDF/DOCX/PPTX 文本索引入 KbChunk
 * - { all: true, fetchRemoteReports?: boolean }：批量索引所有已绑定 Genius 的项目交付报告进知识库
 */
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { indexProjectGeniusToKb } from '@/lib/genius/kb-indexer'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({})) as {
      projectId?: string
      all?: boolean
      fetchRemoteReports?: boolean
    }
    const fetchRemoteReports = body.fetchRemoteReports !== false

    if (body.projectId?.trim()) {
      const result = await indexProjectGeniusToKb(body.projectId.trim(), {
        includeCachedFiles: true,
        fetchRemoteReports,
      })
      return NextResponse.json({ ok: true, result })
    }

    if (body.all) {
      const boundProjects = await db.project.findMany({
        where: { geniusServiceId: { not: null } },
        select: { id: true, code: true },
        take: 40,
      })
      let totalChunks = 0
      let totalFiles = 0
      const errors: string[] = []
      for (const p of boundProjects) {
        try {
          const r = await indexProjectGeniusToKb(p.id, {
            includeCachedFiles: true,
            fetchRemoteReports,
          })
          totalChunks += r.chunksUpserted
          totalFiles += r.fileChunks
        } catch (e) {
          errors.push(`${p.code}: ${e instanceof Error ? e.message : '索引失败'}`)
        }
      }
      return NextResponse.json({
        ok: true,
        projectsIndexed: boundProjects.length,
        totalChunks,
        totalFiles,
        errors,
      })
    }

    return NextResponse.json({ ok: false, error: '请提供 projectId 或 all: true' }, { status: 400 })
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : 'Genius 报告入库知识库失败' },
      { status: 500 },
    )
  }
}
