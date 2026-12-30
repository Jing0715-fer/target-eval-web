# TargetEval · 蛋白靶点结构解析可行性评估与知识库平台

<p>
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs" alt="Next.js 16">
  <img src="https://img.shields.io/badge/TypeScript-5-blue?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06b6d4?logo=tailwindcss" alt="Tailwind CSS 4">
  <img src="https://img.shields.io/badge/Prisma-SQLite_FTS5-2d3748?logo=prisma" alt="Prisma + SQLite FTS5">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="MIT">
</p>

**TargetEval** 是一款面向结构生物学研究与 CRO 团队的轻量级靶点可行性评估与知识沉淀工具。输入 **UniProt ID**、**氨基酸序列** 或 **Word 评估表（`.docx`）**，自动聚合 UniProt / RCSB PDB / PDBe / AlphaFold DB / ESMFold / PubChem / ChEMBL / PubMed & PMC / NCBI BLAST 多源数据，输出三方法可行性评分、期刊排版自包含 HTML 评估报告，并将全部原始证据与历史评估沉淀为支持 **Agentic Hybrid RAG** 的本地知识库。

> 如需包含全生命周期项目管理、Genius LIMS 双向同步、ExprAtlas V5 表达预测与构建体设计、电镜机时排期与 ROI 止损驾驶舱的完整操作系统版本，请前往 **[Jing0715-fer/StructOS](https://github.com/Jing0715-fer/StructOS)**。

<p align="center">
  <img src="docs/screenshots/home.png" alt="TargetEval 首页 — 输入视图" width="880">
</p>

---

## 核心能力

### 1. 靶点结构解析可行性评估（`/`）
- **多源灵活输入**：
  - **UniProt ID**：支持附带客户构建序列自动比对全长区间与截短边界。
  - **氨基酸序列**：支持 FASTA / 裸序列，内置五级靶点身份识别级联（FASTA 标识 → UniProt 精确检索 → PDB BLAST Entity 级映射 → 评估表蛋白名 → BLAST `nr` 兜底）。
  - **Word 评估表（`.docx` ≤ 20 MB）**：分块上传与后台异步解析；增强支持内联多编号序列、带前缀标签与 15–29 aa 短肽去重；AI 提取客户目标/科学问题/实验要点；自动提取 SDS-PAGE 胶图与 SEC 色谱图并由 VLM 识别关键读数；自动识别抗体序列并跳过无效 BLAST。
  - **高通量分组批量评估**：支持多组并发评估、同源家族（≥90%）共享 BLAST 与命中传播、断点续跑及汇总报告 ZIP 归档。
- **靶点关系判断与分层合并报告**：
  - 确定性同源检测（≥40% 一致性自动判定同源家族）+ 评估表序列全覆盖归属，生成含执行摘要、靶点关系分析、跨靶点对比矩阵、评估表要点逐条回应及各靶点独立子视图的合并 HTML 报告。
- **三方法评分与 AI 复核**：
  - X-ray / Cryo-EM / NMR 独立规则基线分（1–10），结合序列长度、跨膜特征、结构先例、覆盖率与同源度；支持 LLM 专家在 ±2 范围内有界微调并透明展示调整依据。
- **期刊排版 HTML 报告与阅读体验**：
  - 单文件自包含（内联 CSS、图片 Base64、A4 打印分页），内置 **AlphaFold / ESMFold 3D 交互视图**（pLDDT 着色、全屏缩放、离线磁盘缓存）、**配体五策略归一与 2D 化学结构式卡**（RCSB CCD 矢量 SVG / PubChem PNG + 计算性质）、覆盖率区段 SVG 与图片灯箱。
- **双模式无超时任务架构与永久保留**：
  - 支持常规异步作业轮询（`/api/evaluate`）与无状态 NDJSON 流式分段续跑（`/api/evaluate/sync`）；BLAST 拥堵时自动切换 RCSB `mmseqs2` 兜底；已完成评估任务支持永久保留。

### 2. 独立结构生物学知识库与 Hybrid RAG（`/kb`）
- **Raw Data Lake + 9 张实体表自愈建表**：
  - 评估产生的 UniProt / RCSB / PDBe / PubMed / PMC / BLAST / AlphaFold / ChEMBL 完整元数据自动 gzip 归档至 `db/kb/raw/*.json.gz`，支持离线重解析与全量回填。
- **Agentic Hybrid RAG 智能问答**：
  - 基于 SQLite FTS5 全文检索 + 可选向量混合检索，SSE 流式输出检索进度与可点击引用胶囊，支持按 **全部（`all`）/ 公共数据库（`public_db`）/ 内部实验记录（`internal_exp`）** 来源隔离问答。
- **扩展数据源与跨靶点分析**：
  - **PMC 全文 Methods 解析**：自动抓取开放获取文献实验方法章节。
  - **ChEMBL 与 AlphaFold 富集**：补充强效工具化合物（IC50/Ki）及 AlphaFold 逐残基 pLDDT 结构域划分。
  - **跨靶点聚合对比**：表达宿主与解析方法词表归一化统计、分辨率分布与高频配体聚合。
  - **内部实验记录导入 & SQLite 热备份**：支持手动录入或上传实验文档入库；基于 SQLite `VACUUM INTO` 一键生成零停机热备份。

### 3. 多供应商 LLM 引擎与多用户隔离
- 内置默认 Z.ai 引擎，顶栏可随时切换 OpenAI 兼容（OpenAI / DeepSeek / 通义千问 / 智谱 / Kimi / MiniMax / 豆包 / OpenRouter / Ollama 等）、Anthropic Claude 与 Google Gemini；API Key 仅存本地 SQLite 并在前端脱敏。
- 按来源 IP 哈希隔离个人评估作业与报告资源，内置全局并发队列与防 OOM 限流策略。

---

## 界面预览

<details>
<summary><b>展开查看评估工作流与报告截图</b></summary>

| Word 评估表解析 | 实时进度追踪 |
|:---:|:---:|
| <img src="docs/screenshots/upload.png" width="440"> | <img src="docs/screenshots/progress.png" width="440"> |

| 单靶点评估结果 | 多靶点合并报告 |
|:---:|:---:|
| <img src="docs/screenshots/result-top.png" width="440"> | <img src="docs/screenshots/merged-view.png" width="440"> |

</details>

---

## 快速开始

### 1. 安装依赖与初始化 SQLite

```bash
bun install
bun run db:generate
bun run db:push
```

### 2. 配置环境变量（`.env`）

```env
DATABASE_URL="file:./db/custom.db"

# 可选：知识库向量检索与自动富集配置
# KB_EMBEDDING_API_URL=""
# KB_EMBEDDING_API_KEY=""
# KB_EMBEDDING_MODEL=""
# KB_AUTO_PMC_METHODS="1"
# KB_AUTO_ENRICH="1"
# KB_MAX_BACKUPS="10"
```

### 3. 启动服务

```bash
# 开发模式（默认 http://localhost:3000）
bun run dev

# 生产构建与 Standalone 启动
bun run build
bun start
```

> 首次启动可直接使用内置 Z.ai 引擎；Word 评估表中的 EMF/WMF 矢量图转换需本机安装 LibreOffice（`soffice`），未安装时自动跳过不影响主流程。

---

## 核心 API 一览

| 模块 | 典型接口 | 说明 |
| :--- | :--- | :--- |
| **评估任务** | `POST /api/evaluate`、`POST /api/evaluate/sync` | 创建异步评估 / 无状态流式评估 |
| **评估表与合并** | `/api/evaluate/upload/{init,chunk,complete,status}`、`POST /api/evaluate/{insights,relation,batch-report}` | 分块上传解析、AI 要点提取、靶点关系判断与合并报告生成 |
| **作业与报告** | `GET /api/jobs`、`GET/DELETE /api/jobs/[id]`、`GET /api/jobs/[id]/report` | 作业列表、进度轮询、单靶点 HTML 报告与附件 |
| **知识库工作台** | `GET /api/kb/{stats,targets,structures,aggregate}`、`POST /api/kb/{search,chat,backfill,reindex,pmc,enrich,notes,backup}` | 实体查询、Hybrid RAG 问答、多源富集、内部实验笔记与热备份 |
| **模型引擎** | `GET/POST/DELETE /api/llm/config`、`POST /api/llm/{models,test}` | 多供应商 LLM 配置、模型列表拉取与连通性测试 |

---

## 项目结构

```text
src/
  app/
    page.tsx                 # / 靶点结构解析可行性评估主工作台
    kb/page.tsx              # /kb 独立结构生物学知识库与 RAG 工作台
    api/
      evaluate/              # 评估创建、无状态流式、分块上传、要点提取、关系判断与合并报告
      jobs/ & assets/        # 作业状态、HTML 报告与实验图片流
      kb/                    # 知识库检索、Hybrid RAG、多源富集、实验记录与热备份
      llm/                   # 多供应商 LLM 配置与测试
  components/eval/           # 输入面板、进度条、单/多靶点结果视图、历史与 KB 问答抽屉
  lib/eval/                  # 评估管线、UniProt/RCSB/PDBe/AlphaFold/ESMFold/PubChem/BLAST/PubMed 客户端与报告渲染
  lib/kb/                    # Raw Data Lake、FTS5+向量混合检索、Agentic RAG、PMC/ChEMBL 富集与热备份
prisma/
  schema.prisma              # 评估作业 + 知识库 9 张实体表 Schema
```

---

## 技术栈

Next.js 16（App Router）· React 19 · TypeScript 5 · Tailwind CSS 4 · shadcn/ui · Prisma + SQLite（WAL / FTS5）· mammoth（`.docx`）· sharp（图像处理）· 3Dmol（内嵌 3D 结构视图）
