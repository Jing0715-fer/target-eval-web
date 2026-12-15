/** 精致底部信息条（v2.86）：玻璃拟态 + 数据源 + LLM 引擎 + 数据隔离提示 */
import { ShieldCheck } from 'lucide-react'
import { APP_VERSION } from '@/lib/version'

export function AppFooter({ engineSummary }: { engineSummary?: string }) {
  return (
    <footer className="glass header-gradient-border relative mt-auto">
      {/* 顶边主色渐变描边（header-gradient-border::after）— 与顶栏呼应 */}
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-3 text-center sm:px-5 lg:px-6 xl:max-w-[1440px] 2xl:max-w-[1720px]">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[-0.01em] text-muted-foreground">
          <span
            aria-hidden
            className="size-1.5 rounded-[2px] bg-gradient-to-br from-[#6d74e0] to-[#7a5ce4] shadow-[0_0_8px_rgb(94_106_210/0.5)]"
          />
          TargetEval
          <span className="font-normal text-muted-foreground/50" aria-hidden>·</span>
          <span className="font-mono text-[10px] font-normal text-muted-foreground/85">{APP_VERSION}</span>
        </span>
        <span className="hidden h-3 w-px bg-border sm:block" aria-hidden />
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          数据源：UniProt · RCSB PDB · PDBe · PubMed · NCBI BLAST — LLM 分析仅供参考
          {engineSummary && (
            <>
              {' — '}
              <span className="font-mono text-[10px]">引擎：{engineSummary}</span>
            </>
          )}
        </p>
        <span className="hidden h-3 w-px bg-border sm:block" aria-hidden />
        <p
          className="flex items-center gap-1 text-[11px] text-muted-foreground"
          title="评估记录、报告与知识库数据永久保存在本地服务器数据库；报告生成完成时仍会自动下载 HTML 到本机下载目录"
        >
          <ShieldCheck className="size-3 text-emerald-600/80 dark:text-emerald-500/80" aria-hidden />
          记录仅本人可见 · 数据永久保存在本地服务器与知识库，重要报告可随时下载备份
        </p>
      </div>
    </footer>
  )
}
