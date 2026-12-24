/**
 * GET    /api/projects/center-settings — 读取中心自定义电镜机时单价与停滞阈值配置
 * PUT    /api/projects/center-settings — 校验并持久化中心自定义配置（需 admin + 可选管理员口令）
 * DELETE /api/projects/center-settings — 恢复系统默认估算口径（需 admin + 可选管理员口令）
 */
import { NextResponse } from 'next/server'
import {
  getCenterRoiConfig,
  resetCenterRoiConfig,
  saveCenterRoiConfig,
} from '@/lib/projects/center-settings'
import { CENTER_ROI_CONFIG_KEY, parseCenterRoiConfig } from '@/lib/projects/center-settings-schema'
import { recordAuditEvent } from '@/lib/projects/audit-log'
import { isAdminPasscodeConfigured, requireRoleGuard } from '@/lib/projects/role-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const record = await getCenterRoiConfig()
    return NextResponse.json({
      ok: true,
      ...record,
      adminPasscodeEnabled: isAdminPasscodeConfigured(),
    })
  } catch (err) {
    console.error('[GET /api/projects/center-settings] failed:', err)
    return NextResponse.json({ ok: false, error: '读取中心配置失败' }, { status: 500 })
  }
}

export async function PUT(req: Request) {
  try {
    const guard = requireRoleGuard(req, {
      allowed: ['admin'],
      requireAdminPasscode: true,
      actionLabel: '修改中心机时单价与停滞阈值',
      fallbackActor: '中心管理员',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const rawConfig = body && typeof body.config === 'object' && body.config !== null ? body.config : body
    const parsed = parseCenterRoiConfig(rawConfig)
    if (!parsed.ok) {
      return NextResponse.json(
        { ok: false, error: `配置参数校验失败：${parsed.error}` },
        { status: 400 },
      )
    }

    const updatedBy =
      body && typeof body.updatedBy === 'string' && body.updatedBy.trim()
        ? body.updatedBy.trim().slice(0, 60)
        : guard.actor

    const saved = await saveCenterRoiConfig(parsed.data, updatedBy)
    await recordAuditEvent({
      action: 'center_settings.update',
      resourceType: 'center_settings',
      resourceId: CENTER_ROI_CONFIG_KEY,
      actor: updatedBy,
      actorType: 'ui',
      summary: `更新中心机时单价与停滞阈值（Krios ¥${saved.config.kriosCostPerHourK}k/h · 筛网 ¥${saved.config.screeningCostPerHourK}k/h · 停滞 ${saved.config.staleDaysThreshold}天）`,
      diff: { ...saved.config },
    })
    return NextResponse.json({ ok: true, ...saved })
  } catch (err) {
    console.error('[PUT /api/projects/center-settings] failed:', err)
    return NextResponse.json({ ok: false, error: '保存中心配置失败' }, { status: 500 })
  }
}

export async function DELETE(req: Request) {
  try {
    const guard = requireRoleGuard(req, {
      allowed: ['admin'],
      requireAdminPasscode: true,
      actionLabel: '重置中心机时单价与停滞阈值',
      fallbackActor: '中心管理员',
    })
    if (!guard.ok) {
      return NextResponse.json(
        { ok: false, error: guard.error, reason: guard.reason },
        { status: guard.status },
      )
    }

    const reset = await resetCenterRoiConfig()
    await recordAuditEvent({
      action: 'center_settings.reset',
      resourceType: 'center_settings',
      resourceId: CENTER_ROI_CONFIG_KEY,
      actor: guard.actor,
      actorType: 'ui',
      summary: '将中心机时单价与停滞阈值恢复为系统默认口径',
      diff: { ...reset.config },
    })
    return NextResponse.json({ ok: true, ...reset })
  } catch (err) {
    console.error('[DELETE /api/projects/center-settings] failed:', err)
    return NextResponse.json({ ok: false, error: '重置中心配置失败' }, { status: 500 })
  }
}
