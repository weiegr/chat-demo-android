import { Zip, ZipDeflate, strToU8 } from 'fflate'

export type Cell =
  | string
  | number
  | undefined
  | { value: number; format: 'amount' | 'ratio' | 'date' }
export type Sheet = {
  name: string
  widths: number[]
  header: string[]
  rows: Iterable<Cell[]>
  filter?: boolean
}

const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const pkg = 'http://schemas.openxmlformats.org/package/2006'
const xml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

// The only text cells are application labels. Inline strings never become formulas.
const formats = { amount: 3, ratio: 4, date: 5 }
const styles = `<styleSheet xmlns="${ns}">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00#######"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF285994"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
${[3, 164, 10, 165].map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('')}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

const column = (i: number): string =>
  (i >= 26 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26))

const rowXml = (values: Cell[], index: number) => {
  let line = `<row r="${index}"${index === 1 ? ' ht="25" customHeight="1"' : ''}>`
  for (const [i, cell] of values.entries()) {
    if (cell === undefined) {
      continue
    }
    const ref = column(i) + index
    if (typeof cell === 'string') {
      line += `<c r="${ref}" s="${index === 1 ? 1 : 0}" t="inlineStr"><is><t>${xml(cell)}</t></is></c>`
    } else {
      const value = typeof cell === 'number' ? cell : cell.value
      if (!Number.isFinite(value)) {
        throw new Error('Invalid billing number')
      }
      const style = typeof cell === 'number' ? 2 : formats[cell.format]
      line += `<c r="${ref}" s="${style}"><v>${value}</v></c>`
    }
  }
  return line + '</row>'
}

// Compress rows incrementally so large histories never need a single uncompressed XML string.
export const workbook = async (sheets: Sheet[]) => {
  const chunks: Blob[] = []
  let complete = false
  const zip = new Zip((error, bytes, final) => {
    if (error) {
      throw error
    }
    if (bytes.length) {
      chunks.push(new Blob([bytes]))
    }
    complete = final
  })
  const member = (name: string, content?: string) => {
    const file = new ZipDeflate(name, { level: 3 })
    zip.add(file)
    if (content) {
      file.push(strToU8(content), true)
    }
    return file
  }
  const each = (part: (n: number, sheet: Sheet) => string) =>
    sheets.map((s, i) => part(i + 1, s)).join('')
  try {
    member(
      '[Content_Types].xml',
      `<Types xmlns="${pkg}/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="${mime}.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${each((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}
</Types>`
    )
    member(
      '_rels/.rels',
      `<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    )
    member(
      'xl/workbook.xml',
      `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${each((n, s) => `<sheet name="${xml(s.name)}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`
    )
    member(
      'xl/_rels/workbook.xml.rels',
      `<Relationships xmlns="${pkg}/relationships">
<Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/>
${each((n) => `<Relationship Id="rId${n}" Type="${rel}/worksheet" Target="worksheets/sheet${n}.xml"/>`)}
</Relationships>`
    )
    member('xl/styles.xml', styles)
    for (const [i, sheet] of sheets.entries()) {
      const file = member(`xl/worksheets/sheet${i + 1}.xml`)
      const cols = sheet.widths
        .map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`)
        .join('')
      let block =
        `<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${cols}</cols><sheetData>` +
        rowXml(sheet.header, 1)
      let index = 1
      let lastYield = performance.now()
      for (const row of sheet.rows) {
        if (++index > 1048576 || row.length !== sheet.header.length) {
          throw new Error('Invalid worksheet size')
        }
        block += rowXml(row, index)
        if (block.length > 128 * 1024) {
          file.push(strToU8(block))
          block = ''
          if (performance.now() - lastYield > 30) {
            await new Promise((resolve) => setTimeout(resolve, 0))
            lastYield = performance.now()
          }
        }
      }
      block += '</sheetData>'
      if (sheet.filter) {
        block += `<autoFilter ref="A1:${column(sheet.header.length - 1)}${index}"/>`
      }
      file.push(strToU8(block + '</worksheet>'), true)
    }
    zip.end()
    if (!complete) {
      throw new Error('Incomplete workbook')
    }
    return new Blob(chunks, { type: mime })
  } finally {
    zip.terminate()
  }
}
