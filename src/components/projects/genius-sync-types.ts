export interface GeniusConfigState {
  configured: boolean
  baseUrl?: string
  maskedToken?: string
  hasCookie?: boolean
  savedAt?: string
  profileName?: string
  roleLabel?: string
  experimentProjectCount?: number
  serviceCount?: number
  orderCount?: number
  leadCount?: number
}

export interface GeniusExperimentProjectItem {
  id: string
  code: string
  name: string
  projectType: string
  businessType: string
  status: string
  customerOrg: string
  customerName: string
  creatorName: string
  scientistNames: string[]
  startDate: string
  endDate: string
  progressPercent: number
  experimentCount: number
  targetCount: number
  targetResolutionA: number | null
  primaryTarget: {
    name: string
    uniprotId: string
    proteinType: string
    expressionSystem: string
    expressionVector: string
  } | null
  updatedAt: string
  suggestedStage: string
}

export interface GeniusServiceItem {
  serviceId: string
  orderId: string
  code: string
  contractNo: string
  name: string
  category: string
  status: string
  customer: string
  contactName: string
  owner: string
  sampleCount: number
  samples?: Array<{
    sampleCode: string
    sampleName: string
    sampleType: string
    concentration: string
    molecularWeight: string
    bufferComposition: string
  }>
  nodeCount: number
  experimentProjectCode: string
  experimentProjectName: string
  updatedAt: string
  suggestedStage: string
}

export interface GeniusLeadAttachment {
  id: string
  fileName: string
  filePath: string
  fileSize: number
  fileExtension: string
  source: 'lead' | 'feasibility'
  isEvalForm: boolean
  uploadedAt: string
}

export interface GeniusLeadItem {
  leadId: string
  organization: string
  contactName: string
  statusCode: string
  statusName: string
  isWon: boolean
  services: string[]
  owners: string[]
  uniprots: string[]
  feasibilityCount: number
  feasibilityExcerpt: string
  remark: string
  attachments: GeniusLeadAttachment[]
  hasEvalForm: boolean
  updatedAt: string
}

export type SyncTab = 'experiment_projects' | 'services' | 'leads' | 'config'
