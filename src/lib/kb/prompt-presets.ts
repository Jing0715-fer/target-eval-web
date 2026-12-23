/**
 * 知识库问答内置结构化提示词模板（约束固定表格列与必含章节，避免输出不完整或格式漂移）。
 */

export interface KbPromptPreset {
  id: string
  label: string
  shortDesc: string
  prompt: string
}

export const KB_PROMPT_PRESETS: KbPromptPreset[] = [
  {
    id: 'structures_table',
    label: '结构与条件总表',
    shortDesc: '固定 7 列汇总 PDB/方法/分辨率/宿主/截断/缓冲液/PMID',
    prompt:
      '请汇总当前范围内所有代表性实验结构，严格按以下 Markdown 表格输出（不要省略行，未披露字段填“未披露”，并附可点击 [PDB:XXXX] 与 [PMID:xxxx] 锚点）：\n' +
      '| PDB ID | 方法 | 分辨率(Å) | 表达宿主 | 构体/截断与突变 | 配体/去垢剂/缓冲液 | 文献来源 |\n' +
      '表后请用 3 条要点总结：1）最优分辨率与主流表达体系；2）高频稳定化突变或共晶配体；3）关键实验注意事项。',
  },
  {
    id: 'expression_sop',
    label: '表达纯化 SOP',
    shortDesc: '按构体/宿主/缓冲液/纯化/避坑 5 节完整输出',
    prompt:
      '请基于知识库中的文献 Methods 与内部记录，输出一份可直接落地的蛋白表达与纯化推荐方案，必须完整包含以下 5 个部分（缺失信息明确标注“未披露”，每条参数后附 [PDB:XXXX] / [PMID:xxxx] / [PMC:PMCxxxx]）：\n' +
      '1. 推荐构体边界、标签与稳定化突变\n' +
      '2. 表达宿主、载体与培养诱导条件\n' +
      '3. 裂解/增溶及纯化缓冲液配方（用 Markdown 表格列出各步骤缓冲液成分、pH、盐浓度、添加剂/去垢剂）\n' +
      '4. 层析纯化路线（亲和 / 切标签 / 离子交换 / SEC）与预期产量/纯度\n' +
      '5. 主要失败风险与替代兜底策略',
  },
  {
    id: 'cryoem_grid',
    label: 'Cryo-EM 制样表',
    shortDesc: '汇总载网、去垢剂、Blot 参数与实测分辨率',
    prompt:
      '请整理当前范围内的冷冻电镜（Cryo-EM）制样与数据收集参数，优先列出本实验室内部 Genius 实测与项目复盘，再对照公开 PDB/EMDB 先例，严格按以下 Markdown 表格输出：\n' +
      '| 来源(内部/PDB) | 蛋白浓度与去垢剂/添加剂 | 载网类型 | 辉光放电与 Blot 参数 | 电镜/采集与分辨率(Å) | 关键现象与避坑 |\n' +
      '表后请给出针对本靶点的推荐起始制样条件与优势取向/解聚优化建议。',
  },
  {
    id: 'crystallization_table',
    label: '结晶筛选条件表',
    shortDesc: '整理沉淀剂、缓冲液、pH、温度与配体共晶条件',
    prompt:
      '请汇总当前范围内 X-ray 晶体结构的结晶与共晶条件，严格按以下 Markdown 表格输出（附 [PDB:XXXX] 与 [PMID:xxxx]）：\n' +
      '| PDB ID | 分辨率(Å) | 表达宿主与构体截断 | 沉淀剂 / 缓冲液 / pH | 温度与共晶配体 | 文献来源 |\n' +
      '表后请提炼 2–3 组最值得优先尝试的起始结晶筛选配方与蛋白浓度建议。',
  },
  {
    id: 'internal_vs_public',
    label: '内部复盘对照表',
    shortDesc: '内部实测/避坑记录 vs 公共库文献并排对比',
    prompt:
      '请将本实验室内部实测（Genius 报告、项目复盘与内部记录）与公共数据库/文献先例做并排对照，严格按以下 Markdown 表格输出：\n' +
      '| 对比维度 | 内部实测/复盘结论 | 公共库/文献报道 | 关键差异与下一步优化建议 |\n' +
      '维度必须覆盖：表达宿主与构体、去垢剂/缓冲液体系、制样/结晶表现、已踩坑点与避坑措施；所有事实后标注对应锚点。',
  },
  {
    id: 'methods_digest',
    label: '文献 Methods 速览',
    shortDesc: '逐篇梳理 PMID/PMC 实验体系与核心发现',
    prompt:
      '请梳理当前范围内关联文献的 Materials & Methods 实验要点，严格按以下 Markdown 表格逐篇汇总（必须附 [PMID:xxxx] 或 [PMC:PMCxxxx] 与对应 [PDB:XXXX]）：\n' +
      '| 文献来源 | 关联 PDB | 表达宿主与载体 | 关键纯化/去垢剂/缓冲液条件 | 核心结构与方法学结论 |\n' +
      '表后指出哪些文献提供了最详尽的可复现实验参数。',
  },
]
