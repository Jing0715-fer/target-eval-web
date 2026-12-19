import { describe, expect, test } from 'bun:test'
import {
  formatProtocolsForReportContext,
  parseProtocolFromMethodsText,
  summarizeAutoVectorDesign,
} from '@/lib/eval/literature-protocol'

describe('literature-protocol Methods extractor & auto vector summary', () => {
  test('extracts membrane protein expression & purification protocol from Cryo-EM Methods text', () => {
    const methodsText = `
Protein expression and purification.
Human receptor residues 25-540 carrying mutation D123N was cloned into the pEG BacMam vector with a C-terminal HRV 3C protease cleavage site, mEGFP, and Twin-Strep tag.
Protein was expressed in Expi293F cells for 48 hours.
Cells were harvested and lysed in buffer containing 20 mM HEPES pH 7.5, 150 mM NaCl, 10% glycerol, and solubilized with 1% LMNG / 0.1% CHS for 2 h at 4°C.
The supernatant was bound to Strep-Tactin XT resin, washed with 0.005% GDN, and eluted with 50 mM biotin.
After HRV 3C cleavage, the sample was further polished on a Superose 6 Increase 10/300 GL column equilibrated in 20 mM HEPES pH 7.5, 150 mM NaCl, 0.005% GDN and concentrated to 6.5 mg/mL.
    `
    const proto = parseProtocolFromMethodsText({
      pmid: '39123456',
      pmcid: 'PMC11223344',
      title: 'Cryo-EM structure of human GPCR complex',
      journal: 'Nature',
      year: '2025',
      methodsText,
    })

    expect(proto).not.toBeNull()
    expect(proto?.host).toBe('HEK293F')
    expect(proto?.vector).toBe('pEG BacMam')
    expect(proto?.tags).toContain('Twin-Strep')
    expect(proto?.tags).toContain('GFP')
    expect(proto?.cleavageSite).toContain('3C')
    expect(proto?.constructRange).toBe('25-540')
    expect(proto?.mutations).toContain('D123N')
    expect(proto?.detergent).toContain('LMNG')
    expect(proto?.affinityStep).toContain('Strep-Tactin')
    expect(proto?.secColumn).toContain('Superose 6')
    expect(proto?.finalConcentration).toBe('6.5 mg/mL')
    expect(proto?.confidence).toBe('high')
  })

  test('extracts soluble E. coli protocol and summarizes consensus vector design', () => {
    const ecoliMethods = `
The kinase domain (residues 695-1022) was cloned into pET-28a with an N-terminal His6-SUMO tag and expressed in E. coli BL21(DE3) cells.
Cells were lysed by sonication in 50 mM Tris-HCl pH 8.0, 300 mM NaCl, 10 mM imidazole, and 1 mM TCEP.
Clarified lysate was loaded onto Ni-NTA resin, followed by ULP1 protease cleavage and gel filtration on a HiLoad 16/600 Superdex 200 pg column.
The purified protein was concentrated to 12 mg/mL.
    `
    const proto = parseProtocolFromMethodsText({
      pmid: '38001122',
      title: 'Crystal structure of kinase domain',
      year: '2024',
      methodsText: ecoliMethods,
    })

    expect(proto).not.toBeNull()
    expect(proto?.host).toBe('E. coli BL21(DE3)')
    expect(proto?.vector).toBe('pET-28a')
    expect(proto?.cleavageSite).toContain('ULP1')
    expect(proto?.affinityStep).toContain('Ni-NTA')

    const summary = summarizeAutoVectorDesign([proto!], { isMembrane: false })
    expect(summary.recommendedHost).toBe('E. coli BL21(DE3)')
    expect(summary.recommendedVector).toBe('pET-28a')
    expect(summary.protocolCount).toBe(1)

    const md = formatProtocolsForReportContext([proto!], summary)
    expect(md).toContain('自动载体与纯化方案推荐总结')
    expect(md).toContain('PMID 38001122')
    expect(md).toContain('pET-28a')
  })
})
