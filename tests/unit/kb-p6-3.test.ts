import { describe, expect, test } from 'bun:test'
import * as zlib from 'node:zlib'
import { extractPdfTextPureJs } from '@/lib/kb/pdf-extract'
import { extractTextFromUploadedFile } from '@/lib/kb/notes'

function buildMinimalPdf(streams: Array<{ content: string; compress?: boolean }>): Buffer {
  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')]
  streams.forEach((s, idx) => {
    const raw = Buffer.from(s.content, 'latin1')
    const data = s.compress ? zlib.deflateSync(raw) : raw
    const header = s.compress
      ? `${idx + 1} 0 obj\n<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`
      : `${idx + 1} 0 obj\n<< /Length ${data.length} >>\nstream\n`
    chunks.push(Buffer.from(header, 'latin1'))
    chunks.push(data)
    chunks.push(Buffer.from('\nendstream\nendobj\n', 'latin1'))
  })
  chunks.push(Buffer.from('%%EOF\n', 'latin1'))
  return Buffer.concat(chunks)
}

describe('P6-3: Pure JS PDF text extraction', () => {
  test('extracts text from uncompressed and FlateDecode PDF streams', async () => {
    const pdf = buildMinimalPdf([
      { content: 'BT /F1 12 Tf (EGFR HEK293F expression buffer HEPES pH 7.5) Tj ET', compress: false },
      { content: 'BT /F1 12 Tf [(LMNG) -220 (0.01% detergent) -200 (cryo-EM grid)] TJ T* (Resolution 2.8 A) Tj ET', compress: true },
    ])

    const text = extractPdfTextPureJs(pdf)
    expect(text).toContain('EGFR HEK293F expression buffer HEPES pH 7.5')
    expect(text).toContain('LMNG')
    expect(text).toContain('0.01% detergent')
    expect(text).toContain('Resolution 2.8 A')

    const viaNotes = await extractTextFromUploadedFile('protocol.pdf', pdf)
    expect(viaNotes.ext).toBe('.pdf')
    expect(viaNotes.text).toContain('EGFR HEK293F')
  })

  test('decodes ToUnicode CMap hex strings for CJK characters', () => {
    const cmapStream = `
/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
2 beginbfchar
<0001> <53BB>
<0002> <57A2>
endbfchar
endcmap
`
    const contentStream = 'BT /F1 12 Tf <00010002> Tj ET'
    const pdf = buildMinimalPdf([
      { content: cmapStream, compress: true },
      { content: contentStream, compress: true },
    ])
    const text = extractPdfTextPureJs(pdf)
    expect(text).toContain('去垢')
  })

  test('returns empty string for non-PDF buffers', () => {
    expect(extractPdfTextPureJs(Buffer.from('plain text not a pdf'))).toBe('')
  })
})
