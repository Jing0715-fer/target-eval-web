/**
 * Genius LIMS 项目服务与风险告警领域类型定义。
 * 从 service.ts 拆出以保持核心服务精简，避免循环依赖。
 */

export interface ProjectGeniusServiceMeta {
  serviceId: string
  orderId: string
  code: string
  contractNo: string
  name: string
  category: string
  status: string
  sampleCount: number
  sampleNames?: string[]
  nodeCount: number
  reportCount: number
  updatedAt?: string
  samples?: Array<{
    sampleCode: string
    sampleName: string
    sampleType: string
    concentration: string
    volume: string
    molecularWeight: string
    bufferComposition: string
    preFreezeStorage: string
    longTermStorage: string
    technicalGoal: string
  }>
  nodes?: Array<{
    id: string
    name: string
    status: string
    cycleDescription: string
    cycleDays?: number | null
    cycleIsWorkdays?: boolean
    startedAt?: string
    endedAt?: string
    deadline?: string
    plannedStartDate?: string
    plannedDueDate?: string
    actualStartDate?: string
    actualDeliveredDate?: string
    varianceDays?: number | null
    deliverables: Array<{
      id: string
      name: string
      status: string
      category: string
      description: string
      submittedAt?: string
      attachmentCount: number
      attachments?: Array<{
        id: string
        fileName: string
        filePath: string
        fileSize: number
        fileType: string
        fileExtension: string
        uploadedAt: string
      }>
      updatedAt: string
    }>
  }>
  contract?: {
    id: string
    contractNo: string
    companyName: string
    unitName: string
    customerName: string
    salesName: string
    operatorNames: string[]
    totalAmount: string
    currency: string
    signDateStart: string
    signDateEnd: string
    status: string
    serviceTypes: string
    notes: string
  } | null
  molecularSieveRecords?: Array<{
    id: string
    title: string
    columnType: string
    buffer: string
    flowRate: string
    peakSummary: string
    recordedAt: string
    attachments: Array<{
      id: string
      fileName: string
      filePath: string
      fileSize: number
      fileType: string
      fileExtension: string
      uploadedAt: string
    }>
  }>
  cryoReports?: Array<{
    id: string
    prepDate: string
    experimenter: string
    boxCount: number
    sampleCount: number
  }>
  reports?: Array<{
    id: string
    title: string
    reportType: string
    status: string
    version: string
    deliveredAt: string
    summary: string
    fileUrl: string
  }>
  feeds?: Array<{
    id: string
    message: string
    actor: string
    createdAt: string
  }>
}

export type GeniusRiskAlertKind =
  | 'lims_node_delayed'
  | 'lims_due_collision'
  | 'lims_anomaly_report'
  | 'lims_stalled_service'

export interface ProjectGeniusRiskAlert {
  alertKey: string
  kind: GeniusRiskAlertKind
  severity: 'high' | 'medium'
  serviceCode: string
  title: string
  detail: string
  detectedAt: string
  acknowledgedAt?: string | null
}

export interface ProjectGeniusMeta {
  businessType?: string
  projectType?: string
  lastActivityAt?: string
  services?: ProjectGeniusServiceMeta[]
  riskAlerts?: ProjectGeniusRiskAlert[]
}
