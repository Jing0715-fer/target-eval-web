/**
 * P3-1 单元测试：主动证据补采工具（fetch_pdb_experimental_meta + search_pmc_methods）。
 * 覆盖：
 * 1. RCSB GraphQL 实验详情解析（表达宿主、突变体、结晶条件、Cryo-EM 参数）+ 缺失宿主显式防幻觉提示；
 * 2. 14 天本地磁盘缓存命中（二次调用零网络请求）；
 * 3. Europe PMC Open Access JATS XML Methods 段落抽取（过滤正文噪声，保留表达/去垢剂/载网关键句）；
 * 4. 单轮外部网络补采预算上限（maxCallsPerRun）护栏生效。
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  createExternalEvidenceTools,
  extractMethodsFromJatsXml,
  type FetchLike,
} from '@/lib/agent/tools/external-evidence-tools'

const tempDirs: string[] = []

async function makeTempCacheDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'te-ext-tools-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    await fs.rm(d, { recursive: true, force: true })
  }
})

describe('P3-1 主动证据补采工具（RCSB 实验详情 + Europe PMC Methods）', () => {
  test('fetch_pdb_experimental_meta 正确解析表达宿主/结晶/电镜参数并命中磁盘缓存', async () => {
    const cacheDir = await makeTempCacheDir()
    let fetchCount = 0
    const mockFetch: FetchLike = async () => {
      fetchCount += 1
      return new Response(
        JSON.stringify({
          data: {
            entries: [
              {
                rcsb_id: '9PRU',
                rcsb_entry_container_identifiers: { entry_id: '9PRU', emdb_ids: [] },
                exptl: [{ method: 'X-RAY DIFFRACTION' }],
                rcsb_entry_info: { resolution_combined: [1.9] },
                struct: { title: 'Crystal structure of CD16a' },
                exptl_crystal_grow: [{ method: 'VAPOR DIFFUSION, SITTING DROP', pH: 7.5, temp: 293, pdbx_details: '20% PEG 3350, 0.2M NaCl' }],
                polymer_entities: [
                  {
                    rcsb_polymer_entity: { pdbx_mutation: 'N162Q' },
                    rcsb_entity_host_organism: [{ ncbi_scientific_name: 'Homo sapiens' }],
                  },
                ],
                assemblies: [
                  { pdbx_struct_assembly: { oligomeric_details: 'monomeric' }, rcsb_struct_symmetry: [{ stoichiometry: ['A1'] }] },
                ],
              },
              {
                rcsb_id: '8XYZ',
                rcsb_entry_container_identifiers: { entry_id: '8XYZ', emdb_ids: ['EMD-12345'] },
                exptl: [{ method: 'ELECTRON MICROSCOPY' }],
                rcsb_entry_info: { resolution_combined: [3.1] },
                struct: { title: 'Cryo-EM structure of GPCR complex' },
                em_experiment: { aggregation_state: 'PARTICLE', reconstruction_method: 'SINGLE PARTICLE' },
                em_3d_reconstruction: [{ resolution: 3.1, num_particles: 245000 }],
                em_specimen: [{ concentration_mg_ml: 4.5, details: 'LMNG/CHS buffer' }],
                em_vitrification: [{ instrument: 'FEI VITROBOT MARK IV', cryogen_name: 'ETHANE', humidity: 100 }],
                polymer_entities: [],
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    const [pdbTool] = createExternalEvidenceTools({ cacheDir, fetchImpl: mockFetch, maxCallsPerRun: 2 })
    const first = await pdbTool.execute({ pdbIds: ['9pru', '8XYZ'] })
    expect(fetchCount).toBe(1)
    expect(first.hitCount).toBe(2)
    expect(first.text).toContain('Homo sapiens')
    expect(first.text).toContain('20% PEG 3350')
    expect(first.text).toContain('N162Q')
    expect(first.text).toContain('EMD-12345')
    expect(first.text).toContain('RCSB 未收录（勿臆测表达体系）')

    // 第二次查询同一批 PDB 应 100% 命中磁盘缓存，不再发起网络请求
    const second = await pdbTool.execute({ pdbIds: ['9PRU', '8XYZ'] })
    expect(fetchCount).toBe(1)
    expect(second.hitCount).toBe(2)
    expect(second.meta?.cacheHits).toBe(2)
  })

  test('search_pmc_methods 抽取开放获取论文 Methods 关键方案并命中缓存', async () => {
    const cacheDir = await makeTempCacheDir()
    let fetchCount = 0
    const sampleXml = `
      <article>
        <body>
          <sec sec-type="intro"><title>Introduction</title><p>This receptor is broadly studied in oncology and immunology.</p></sec>
          <sec sec-type="methods">
            <title>Materials and Methods</title>
            <p>The full-length receptor was expressed in Expi293F cells and solubilized in 1% LMNG and 0.1% CHS in 20 mM HEPES pH 7.5, 150 mM NaCl. Peak fractions from Superose 6 Increase SEC were applied to Quantifoil R1.2/1.3 Au grids and plunge-frozen using a Vitrobot Mark IV.</p>
          </sec>
        </body>
      </article>
    `
    const mockFetch: FetchLike = async url => {
      fetchCount += 1
      const s = String(url)
      if (s.includes('/search')) {
        return new Response(
          JSON.stringify({
            resultList: {
              result: [
                {
                  pmcid: 'PMC9991234',
                  pmid: '38123456',
                  title: 'Cryo-EM structure of membrane receptor',
                  journalTitle: 'Nature Structural & Molecular Biology',
                  pubYear: '2024',
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(sampleXml, { status: 200, headers: { 'Content-Type': 'application/xml' } })
    }

    const [, pmcTool] = createExternalEvidenceTools({ cacheDir, fetchImpl: mockFetch, maxCallsPerRun: 2 })
    const res = await pmcTool.execute({ query: 'GPCR cryo-EM LMNG', limit: 1 })
    expect(fetchCount).toBe(2) // 1 search + 1 fullTextXML
    expect(res.hitCount).toBe(1)
    expect(res.text).toContain('PMC9991234')
    expect(res.text).toContain('LMNG')
    expect(res.text).toContain('Quantifoil')
    expect(res.text).not.toContain('broadly studied in oncology')

    // 二次同查询命中缓存
    const res2 = await pmcTool.execute({ query: 'GPCR cryo-EM LMNG', limit: 1 })
    expect(fetchCount).toBe(2)
    expect(res2.meta?.cacheHit).toBe(true)
  })

  test('单轮外部网络补采预算上限（maxCallsPerRun=1）生效，不超额发起网络调用', async () => {
    const cacheDir = await makeTempCacheDir()
    let fetchCount = 0
    const mockFetch: FetchLike = async () => {
      fetchCount += 1
      return new Response(JSON.stringify({ data: { entries: [] } }), { status: 200 })
    }

    const [pdbTool, pmcTool] = createExternalEvidenceTools({ cacheDir, fetchImpl: mockFetch, maxCallsPerRun: 1 })
    await pdbTool.execute({ pdbIds: ['1ABC'] })
    expect(fetchCount).toBe(1)

    const blocked = await pmcTool.execute({ query: 'kinase crystallization' })
    expect(fetchCount).toBe(1)
    expect(blocked.hitCount).toBe(0)
    expect(blocked.text).toContain('外部网络补采上限')
  })

  test('extractMethodsFromJatsXml 优先保留含表达/去垢剂/制样关键词的句子', () => {
    const xml = `<sec sec-type="methods"><title>Methods</title><p>All reagents were purchased from commercial vendors. Protein was purified in 20 mM Tris pH 8.0 with 0.05% DDM and 0.01% CHS using Ni-NTA affinity resin.</p></sec>`
    const out = extractMethodsFromJatsXml(xml)
    expect(out).toContain('DDM')
    expect(out).toContain('Ni-NTA')
  })
})
