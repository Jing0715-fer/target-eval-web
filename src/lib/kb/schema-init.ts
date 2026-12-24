/**
 * 知识库 SQLite 表与 FTS5 全文索引自愈初始化。
 *
 * 与项目中 ensureHtDashboardProgressColumn / ensurePinnedColumns 同口径：
 * 本地已部署的 SQLite 即使尚未执行 `bun run db:push`，首次访问 KB API 或
 * 评估完成自动入库时也能自动建表并初始化 FTS5 虚表，避免运行时缺表报错。
 */
import { db } from '@/lib/db'

let kbSchemaEnsured: Promise<{ fts5: boolean }> | null = null

const KB_DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS "KbTarget" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "uniprotId" TEXT,
    "entryName" TEXT,
    "proteinName" TEXT NOT NULL,
    "geneNamesJson" TEXT,
    "organism" TEXT,
    "sequenceLength" INTEGER,
    "sequence" TEXT,
    "functionText" TEXT,
    "subunitText" TEXT,
    "tissueSpecificity" TEXT,
    "subcellularJson" TEXT,
    "featuresJson" TEXT,
    "diseasesJson" TEXT,
    "catalyticJson" TEXT,
    "ptmNotesJson" TEXT,
    "isoformsJson" TEXT,
    "crossRefsJson" TEXT,
    "oligomerJson" TEXT,
    "mwAugmentJson" TEXT,
    "afSummaryJson" TEXT,
    "rawLakePath" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "KbTarget_uniprotId_key" ON "KbTarget"("uniprotId")`,
  `CREATE INDEX IF NOT EXISTS "KbTarget_proteinName_idx" ON "KbTarget"("proteinName")`,
  `CREATE INDEX IF NOT EXISTS "KbTarget_updatedAt_idx" ON "KbTarget"("updatedAt")`,

  `CREATE TABLE IF NOT EXISTS "KbStructure" (
    "pdbId" TEXT NOT NULL PRIMARY KEY,
    "method" TEXT,
    "resolution" REAL,
    "title" TEXT,
    "releaseDate" TEXT,
    "journal" TEXT,
    "doi" TEXT,
    "pubmedId" TEXT,
    "rWork" REAL,
    "rFree" REAL,
    "sourceOrganismsJson" TEXT,
    "hostOrganismsJson" TEXT,
    "mutationsJson" TEXT,
    "crystallizationJson" TEXT,
    "emInfoJson" TEXT,
    "assembliesJson" TEXT,
    "rawLakePath" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "KbStructure_method_resolution_idx" ON "KbStructure"("method", "resolution")`,
  `CREATE INDEX IF NOT EXISTS "KbStructure_pubmedId_idx" ON "KbStructure"("pubmedId")`,

  `CREATE TABLE IF NOT EXISTS "KbTargetStructure" (
    "targetId" TEXT NOT NULL,
    "pdbId" TEXT NOT NULL,
    "isDirect" BOOLEAN NOT NULL DEFAULT 1,
    "chainRanges" TEXT,
    "identity" REAL,
    "evalue" REAL,
    "queryCoverage" INTEGER,
    "queryFrom" INTEGER,
    "queryTo" INTEGER,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("targetId", "pdbId"),
    FOREIGN KEY ("targetId") REFERENCES "KbTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("pdbId") REFERENCES "KbStructure"("pdbId") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "KbTargetStructure_pdbId_idx" ON "KbTargetStructure"("pdbId")`,

  `CREATE TABLE IF NOT EXISTS "KbLigand" (
    "compId" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT,
    "formula" TEXT,
    "molecularWeight" REAL,
    "smiles" TEXT,
    "inchiKey" TEXT,
    "pubchemCid" TEXT,
    "propertiesJson" TEXT,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "KbLigand_name_idx" ON "KbLigand"("name")`,
  `CREATE INDEX IF NOT EXISTS "KbLigand_inchiKey_idx" ON "KbLigand"("inchiKey")`,

  `CREATE TABLE IF NOT EXISTS "KbStructureLigand" (
    "pdbId" TEXT NOT NULL,
    "compId" TEXT NOT NULL,
    "chainsJson" TEXT,
    PRIMARY KEY ("pdbId", "compId"),
    FOREIGN KEY ("pdbId") REFERENCES "KbStructure"("pdbId") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("compId") REFERENCES "KbLigand"("compId") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "KbStructureLigand_compId_idx" ON "KbStructureLigand"("compId")`,

  `CREATE TABLE IF NOT EXISTS "KbLiterature" (
    "pmid" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "journal" TEXT,
    "year" TEXT,
    "doi" TEXT,
    "pmcid" TEXT,
    "authorsJson" TEXT,
    "abstractFull" TEXT,
    "meshTermsJson" TEXT,
    "keywordsJson" TEXT,
    "methodsFull" TEXT,
    "methodsSectionsJson" TEXT,
    "pmcFetchedAt" DATETIME,
    "pmcStatus" TEXT,
    "rawLakePath" TEXT,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "KbLiterature_year_idx" ON "KbLiterature"("year")`,
  `CREATE INDEX IF NOT EXISTS "KbLiterature_pmcStatus_idx" ON "KbLiterature"("pmcStatus")`,

  `CREATE TABLE IF NOT EXISTS "KbTargetLiterature" (
    "targetId" TEXT NOT NULL,
    "pmid" TEXT NOT NULL,
    "fromPdb" BOOLEAN NOT NULL DEFAULT 0,
    "linkedPdbsJson" TEXT,
    PRIMARY KEY ("targetId", "pmid"),
    FOREIGN KEY ("targetId") REFERENCES "KbTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY ("pmid") REFERENCES "KbLiterature"("pmid") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "KbTargetLiterature_pmid_idx" ON "KbTargetLiterature"("pmid")`,

  `CREATE TABLE IF NOT EXISTS "KbProjectNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "ownerKey" TEXT,
    "goal" TEXT,
    "scientificQuestionsJson" TEXT,
    "experimentalSummary" TEXT,
    "sequenceNotes" TEXT,
    "keyConcernsJson" TEXT,
    "assetsJson" TEXT,
    "reportMarkdown" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("targetId") REFERENCES "KbTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "KbProjectNote_jobId_key" ON "KbProjectNote"("jobId")`,
  `CREATE INDEX IF NOT EXISTS "KbProjectNote_targetId_idx" ON "KbProjectNote"("targetId")`,
  `CREATE INDEX IF NOT EXISTS "KbProjectNote_ownerKey_idx" ON "KbProjectNote"("ownerKey")`,

  `CREATE TABLE IF NOT EXISTS "KbChunk" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "targetId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "section" TEXT,
    "citationAnchor" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "metadataJson" TEXT,
    "embeddingJson" TEXT,
    "embeddingModel" TEXT,
    "contentSha" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("targetId") REFERENCES "KbTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "KbChunk_targetId_sourceType_idx" ON "KbChunk"("targetId", "sourceType")`,
  `CREATE INDEX IF NOT EXISTS "KbChunk_entityType_entityId_idx" ON "KbChunk"("entityType", "entityId")`,
  `CREATE INDEX IF NOT EXISTS "KbChunk_contentSha_idx" ON "KbChunk"("contentSha")`,
  `CREATE INDEX IF NOT EXISTS "KbChunk_embeddingModel_idx" ON "KbChunk"("embeddingModel")`,

  `CREATE TABLE IF NOT EXISTS "Project" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "clientOrg" TEXT,
    "clientContact" TEXT,
    "owner" TEXT,
    "stage" TEXT NOT NULL DEFAULT 'evaluating',
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "methodGoal" TEXT,
    "targetIdsJson" TEXT,
    "jobIdsJson" TEXT,
    "batchReportId" TEXT,
    "summary" TEXT,
    "startDate" TEXT,
    "dueDate" TEXT,
    "deliveredAt" TEXT,
    "geniusServiceId" TEXT,
    "geniusOrderId" TEXT,
    "geniusCode" TEXT,
    "geniusLastSyncedAt" DATETIME,
    "unreadChanges" INTEGER NOT NULL DEFAULT 0,
    "shareToken" TEXT,
    "sharePasscode" TEXT,
    "shareExpiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "Project_code_key" ON "Project"("code")`,
  `CREATE INDEX IF NOT EXISTS "Project_stage_idx" ON "Project"("stage")`,
  `CREATE INDEX IF NOT EXISTS "Project_updatedAt_idx" ON "Project"("updatedAt")`,

  `CREATE TABLE IF NOT EXISTS "ProjectMilestone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_progress',
    "owner" TEXT,
    "paramsJson" TEXT,
    "notes" TEXT,
    "lessonsLearned" TEXT,
    "recordedAt" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "ProjectMilestone_projectId_createdAt_idx" ON "ProjectMilestone"("projectId", "createdAt")`,

  `CREATE TABLE IF NOT EXISTS "ProjectDeliverable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'other',
    "title" TEXT NOT NULL,
    "version" TEXT DEFAULT 'v1.0',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "fileRef" TEXT,
    "notes" TEXT,
    "deliveredAt" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "ProjectDeliverable_projectId_createdAt_idx" ON "ProjectDeliverable"("projectId", "createdAt")`,

  `CREATE TABLE IF NOT EXISTS "ProjectActivity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "actor" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "ProjectActivity_projectId_createdAt_idx" ON "ProjectActivity"("projectId", "createdAt")`,

  `CREATE TABLE IF NOT EXISTS "ProjectConstruct" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "targetId" TEXT,
    "range" TEXT,
    "mutation" TEXT,
    "vector" TEXT,
    "tag" TEXT,
    "host" TEXT,
    "status" TEXT NOT NULL DEFAULT 'designing',
    "expressionLevel" TEXT,
    "solubility" TEXT,
    "sequence" TEXT,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "ProjectConstruct_projectId_createdAt_idx" ON "ProjectConstruct"("projectId", "createdAt")`,

  `CREATE TABLE IF NOT EXISTS "KbChatSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerKey" TEXT,
    "title" TEXT NOT NULL,
    "scopeKind" TEXT NOT NULL DEFAULT 'global',
    "scopeId" TEXT,
    "scopeLabel" TEXT,
    "sourceScope" TEXT NOT NULL DEFAULT 'all',
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "KbChatSession_owner_updated_idx" ON "KbChatSession"("ownerKey", "updatedAt")`,
  `CREATE INDEX IF NOT EXISTS "KbChatSession_scope_updated_idx" ON "KbChatSession"("scopeKind", "scopeId", "updatedAt")`,

  `CREATE TABLE IF NOT EXISTS "KbChatMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "citationsJson" TEXT,
    "toolTraceJson" TEXT,
    "engine" TEXT,
    "durationMs" INTEGER,
    "isError" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("sessionId") REFERENCES "KbChatSession"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "KbChatMessage_session_created_idx" ON "KbChatMessage"("sessionId", "createdAt")`,

  `CREATE TABLE IF NOT EXISTS "CenterSetting" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "valueJson" TEXT NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,

  `CREATE TABLE IF NOT EXISTS "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "actor" TEXT,
    "actorType" TEXT NOT NULL DEFAULT 'ui',
    "summary" TEXT NOT NULL,
    "diffJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt")`,
  `CREATE INDEX IF NOT EXISTS "AuditLog_resource_idx" ON "AuditLog"("resourceType", "resourceId", "createdAt")`,

  `CREATE TABLE IF NOT EXISTS "BeamtimeSlot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "microscope" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "hoursAllocated" REAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "projectId" TEXT,
    "sampleReady" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "updatedBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "BeamtimeSlot_scope_idx" ON "BeamtimeSlot"("microscope", "weekStart")`,
  `CREATE INDEX IF NOT EXISTS "BeamtimeSlot_project_idx" ON "BeamtimeSlot"("projectId")`,
  `CREATE INDEX IF NOT EXISTS "BeamtimeSlot_status_idx" ON "BeamtimeSlot"("status")`,
]

export function ensureKbSchema(): Promise<{ fts5: boolean }> {
  if (!kbSchemaEnsured) {
    kbSchemaEnsured = (async () => {
      for (const sql of KB_DDL_STATEMENTS) {
        await db.$executeRawUnsafe(sql)
      }
      // 自愈补列：已存在的本地 SQLite 升级时自动补齐 KbLiterature PMC Methods 字段
      const litCols = await db.$queryRawUnsafe<Array<{ name: unknown }>>(`PRAGMA table_info("KbLiterature")`)
      const litColSet = new Set(litCols.map(c => String(c.name)))
      const litMigrations: Array<[string, string]> = [
        ['methodsFull', 'TEXT'],
        ['methodsSectionsJson', 'TEXT'],
        ['pmcFetchedAt', 'DATETIME'],
        ['pmcStatus', 'TEXT'],
      ]
      for (const [col, colType] of litMigrations) {
        if (!litColSet.has(col)) {
          await db.$executeRawUnsafe(`ALTER TABLE "KbLiterature" ADD COLUMN "${col}" ${colType}`)
        }
      }
      // 自愈补列：已存在的本地 SQLite 升级时自动补齐 Project Genius LIMS 绑定字段
      const prjCols = await db.$queryRawUnsafe<Array<{ name: unknown }>>(`PRAGMA table_info("Project")`)
      const prjColSet = new Set(prjCols.map(c => String(c.name)))
      const prjMigrations: Array<[string, string]> = [
        ['geniusServiceId', 'TEXT'],
        ['geniusOrderId', 'TEXT'],
        ['geniusCode', 'TEXT'],
        ['geniusMetaJson', 'TEXT'],
        ['geniusLastSyncedAt', 'DATETIME'],
        ['unreadChanges', 'INTEGER NOT NULL DEFAULT 0'],
        ['shareToken', 'TEXT'],
        ['sharePasscode', 'TEXT'],
        ['shareExpiresAt', 'DATETIME'],
      ]
      for (const [col, colType] of prjMigrations) {
        if (!prjColSet.has(col)) {
          await db.$executeRawUnsafe(`ALTER TABLE "Project" ADD COLUMN "${col}" ${colType}`)
        }
      }
      // 自愈补列：KbTarget.experienceWeightsJson（Phase 14 复盘闭环经验权重）
      const tgtCols = await db.$queryRawUnsafe<Array<{ name: unknown }>>(`PRAGMA table_info("KbTarget")`)
      const tgtColSet = new Set(tgtCols.map(c => String(c.name)))
      if (!tgtColSet.has('experienceWeightsJson')) {
        await db.$executeRawUnsafe(`ALTER TABLE "KbTarget" ADD COLUMN "experienceWeightsJson" TEXT`)
      }
            // 自愈补列：ProjectConstruct.sequence（Phase 8）
      const pcCols = await db.$queryRawUnsafe<Array<{ name: unknown }>>(`PRAGMA table_info("ProjectConstruct")`)
      const pcColSet = new Set(pcCols.map(c => String(c.name)))
      if (!pcColSet.has('sequence')) {
        await db.$executeRawUnsafe(`ALTER TABLE "ProjectConstruct" ADD COLUMN "sequence" TEXT`)
      }
      let fts5 = false
      try {
        await db.$executeRawUnsafe(
          `CREATE VIRTUAL TABLE IF NOT EXISTS "KbChunkFts" USING fts5(
            "chunkId" UNINDEXED,
            "targetId" UNINDEXED,
            "sourceType" UNINDEXED,
            "citationAnchor" UNINDEXED,
            "title",
            "content",
            tokenize = 'unicode61'
          )`,
        )
        fts5 = true
      } catch {
        // 极少数 SQLite 构建未启用 FTS5 时自动回落 LIKE 检索
        fts5 = false
      }
      return { fts5 }
    })().catch((err: unknown) => {
      kbSchemaEnsured = null
      throw err
    })
  }
  return kbSchemaEnsured
}
