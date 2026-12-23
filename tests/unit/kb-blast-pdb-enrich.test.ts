import { describe, expect, it } from 'bun:test'
import {
  buildPdbConditionChunkInput,
  KB_LIGAND_JUNK,
  parseRcsbGraphqlEntry,
} from '@/lib/kb/pdb-enrich'
import { expandLigandAliases, matchesLigandTerms } from '@/lib/kb/query'

describe('BLAST 同源结构 RCSB 完整元数据与配体解析', () => {
  it('正确解析 RCSB GraphQL 节点中的配体（如 2F48 的 FBP）、宿主、结晶与引文，并过滤缓冲液', () => {
    const mockNode = {
      rcsb_id: '2f48',
      exptl: [{ method: 'X-RAY DIFFRACTION' }],
      rcsb_entry_info: { resolution_combined: [1.95] },
      struct: { title: 'Crystal structure of phosphofructokinase-2 in complex with fructose-1,6-bisphosphate' },
      rcsb_accession_info: { initial_release_date: '2006-05-16T00:00:00Z' },
      citation: [
        {
          id: 'primary',
          rcsb_is_primary: 'Y',
          pdbx_database_id_PubMed: 16647708,
          pdbx_database_id_DOI: '10.1016/j.jmb.2006.03.050',
          rcsb_journal_abbrev: 'J Mol Biol',
        },
      ],
      refine: [{ ls_R_factor_R_work: 0.192, ls_R_factor_R_free: 0.231 }],
      exptl_crystal_grow: [{ method: 'VAPOR DIFFUSION, HANGING DROP', pH: 7.5, temp: 293, pdbx_details: 'PEG 3350' }],
      polymer_entities: [
        {
          rcsb_entity_source_organism: [{ ncbi_scientific_name: 'Trypanosoma brucei' }],
          rcsb_entity_host_organism: [{ ncbi_scientific_name: 'Escherichia coli' }],
          entity_poly: { rcsb_mutation_count: 1 },
          rcsb_polymer_entity_feature: [{ type: 'MUTATION', name: 'D120A' }],
        },
      ],
      nonpolymer_entities: [
        {
          nonpolymer_entity_instances: [
            { rcsb_nonpolymer_entity_instance_container_identifiers: { auth_asym_id: 'A' } },
            { rcsb_nonpolymer_entity_instance_container_identifiers: { auth_asym_id: 'B' } },
          ],
          nonpolymer_comp: {
            rcsb_id: 'FBP',
            chem_comp: {
              name: 'BETA-FRUCTOSE-1,6-DIPHOSPHATE',
              formula: 'C6 H14 O12 P2',
              formula_weight: 340.116,
            },
            rcsb_chem_comp_descriptor: {
              SMILES_stereo: 'O[C@@H]1[C@@H](COP(O)(O)=O)O[C@](O)(COP(O)(O)=O)[C@@H]1O',
              InChIKey: 'RNBGYGVWRKECFJ-ARQDHWQXSA-N',
            },
          },
        },
        {
          nonpolymer_entity_instances: [
            { rcsb_nonpolymer_entity_instance_container_identifiers: { auth_asym_id: 'A' } },
          ],
          nonpolymer_comp: {
            rcsb_id: 'SO4',
            chem_comp: { name: 'SULFATE ION', formula: 'O4 S', formula_weight: 96.06 },
          },
        },
      ],
    }

    const parsed = parseRcsbGraphqlEntry(mockNode)
    expect(parsed).not.toBeNull()
    expect(parsed!.pdbId).toBe('2F48')
    expect(parsed!.method).toBe('X-RAY DIFFRACTION')
    expect(parsed!.resolution).toBe(1.95)
    expect(parsed!.releaseDate).toBe('2006-05-16')
    expect(parsed!.pubmedId).toBe('16647708')
    expect(parsed!.rWork).toBe(0.192)
    expect(parsed!.rFree).toBe(0.231)
    expect(parsed!.sourceOrganisms).toEqual(['Trypanosoma brucei'])
    expect(parsed!.hostOrganisms).toEqual(['Escherichia coli'])
    expect(parsed!.mutations).toEqual(['D120A'])
    expect(parsed!.crystallization?.pH).toBe(7.5)
    // SO4 被过滤，FBP 完整保留
    expect(KB_LIGAND_JUNK.has('SO4')).toBe(true)
    expect(KB_LIGAND_JUNK.has('FBP')).toBe(false)
    expect(parsed!.ligands.length).toBe(1)
    expect(parsed!.ligands[0].compId).toBe('FBP')
    expect(parsed!.ligands[0].name).toBe('BETA-FRUCTOSE-1,6-DIPHOSPHATE')
    expect(parsed!.ligands[0].chains).toEqual(['A', 'B'])

    const chunk = buildPdbConditionChunkInput({
      targetId: 'Q9FIK0',
      targetName: 'ATP-dependent 6-phosphofructokinase 2',
      meta: parsed!,
      link: { isDirect: false, identity: 38.5, queryCoverage: 78, queryFrom: 64, queryTo: 423 },
    })
    expect(chunk.id).toBe('Q9FIK0:pdb_conditions:2F48:main')
    expect(chunk.citationAnchor).toBe('[PDB:2F48]')
    expect(chunk.content).toContain('BLAST 同源结构')
    expect(chunk.content).toContain('38.5%')
    expect(chunk.content).toContain('FBP (BETA-FRUCTOSE-1,6-DIPHOSPHATE')
    expect(chunk.content).toContain('Escherichia coli')
    expect(chunk.content).toContain('PMID:16647708')
  })

  it('配体同义词扩展可互相命中 FBP 与 fructose-1,6-bisphosphate / diphosphate', () => {
    const fbpTerms = expandLigandAliases('FBP')
    expect(fbpTerms).toContain('fbp')
    expect(fbpTerms).toContain('fructose-1,6-bisphosphate')
    expect(fbpTerms).toContain('fructose-1,6-diphosphate')

    const bisTerms = expandLigandAliases('fructose-1,6-bisphosphate')
    expect(bisTerms).toContain('fbp')
    expect(matchesLigandTerms('FBP', 'BETA-FRUCTOSE-1,6-DIPHOSPHATE', bisTerms)).toBe(true)
    expect(matchesLigandTerms('ATP', 'ADENOSINE-5\'-TRIPHOSPHATE', bisTerms)).toBe(false)
  })
})
