'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { LoaderCircle } from 'lucide-react'

/**
 * 兼容旧路由 /projects：自动保留 ?projectId / ?id 等查询参数并重定向至新主页 /。
 */
export default function LegacyProjectsRedirectPage() {
  const router = useRouter()

  useEffect(() => {
    const qs = typeof window !== 'undefined' ? window.location.search : ''
    router.replace(`/${qs}`)
  }, [router])

  return (
    <div className="flex min-h-dvh items-center justify-center gap-2 bg-background text-xs text-muted-foreground">
      <LoaderCircle className="size-4 animate-spin text-primary" />
      正在跳转至项目全周期工作台…
    </div>
  )
}
