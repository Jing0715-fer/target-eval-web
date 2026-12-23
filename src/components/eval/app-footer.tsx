/** 极简底部状态栏（Linear × Benchling 精密风格） */
import { ShieldCheck } from 'lucide-react'
import { APP_VERSION } from '@/lib/version'

export function AppFooter({ engineSummary }: { engineSummary?: string }) {
  return (
    <footer className="mt-auto border-t border-black/[0.05] bg-transparent dark:border-white/[0.05]">
      <div className="mx-auto flex w-full max-w-[1720px] flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-2.5 text-[11px] text-[#8b92a2] sm:px-6 lg:px-7 dark:text-zinc-500">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#52525b] dark:text-zinc-400">
          <span
            aria-hidden
            className="size-1.5 rounded-full bg-[#3b5bdb]/80 dark:bg-[#5c7cfa]/80"
          />
          TargetEval
          <span className="font-mono text-[10px] font-normal text-[#9ca3af] dark:text-zinc-500">{APP_VERSION}</span>
        </span>
        <p className="text-center leading-relaxed">
          数据源：UniProt · RCSB PDB · PDBe · PubMed · NCBI BLAST — LLM 分析仅供参考
          {engineSummary && (
            <>
              {' · '}
              <span className="font-mono text-[10px] text-[#71717a] dark:text-zinc-400">引擎：{engineSummary}</span>
            </>
          )}
        </p>
        <p
          className="inline-flex items-center gap-1"
          title="评估记录、报告与知识库数据永久保存在本地服务器数据库；报告生成完成时仍会自动下载 HTML 到本机下载目录"
        >
          <ShieldCheck className="size-3 text-emerald-600/75 dark:text-emerald-500/75" aria-hidden />
          <span>本地数据隔离存储 · 报告可随时下载备份</span>
        </p>
      </div>
    </footer>
  )
}
