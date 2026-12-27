/** Authored one-page PDF with real page tree, object offsets and xref. */
export function authoredPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\nendstream',
  ]
  let text = '%PDF-1.4\n'
  const offsets:number[] = []
  for (const [index,obj] of objects.entries()) {
    offsets.push(Buffer.byteLength(text))
    text += `${index+1} 0 obj\n${obj}\nendobj\n`
  }
  const xref = Buffer.byteLength(text)
  text += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n`
  for (const offset of offsets) text += `${String(offset).padStart(10,'0')} 00000 n \n`
  text += `trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(text))
}
