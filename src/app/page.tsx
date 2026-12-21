'use client'

import { ProjectHubWorkspace } from '@/components/projects/project-hub-workspace'

/**
 * TargetEval Studio v3 主页（/）：以项目全周期（意向线索 → 靶点评估 → 在研执行 → 结题交付）为核心。
 * 原靶点评估单页已迁移至 /eval，原 /projects 自动重定向至此。
 */
export default function HomePage() {
  return <ProjectHubWorkspace />
}
