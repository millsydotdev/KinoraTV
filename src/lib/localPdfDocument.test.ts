// @vitest-environment node
import { describe, expect, it, vi, type Mock } from 'vitest'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFDocumentLoadingTask, PDFPageProxy } from 'pdfjs-dist'
import { localPdfDocumentOptions, validateLocalPdfDocument } from './localPdfDocument'

import { authoredPdf } from './testFixtures/localPdfFixture'

describe('real local PDF structural admission (actual locked PDF.js Node decoder, no browser rendering claim)',()=>{
  it('uses exact copied local bytes and rejects a syntactically present but invalid PDF header before admission', async()=>{
    const valid=authoredPdf(), original=valid.slice()
    const malformed=new TextEncoder().encode('%PDF-1.7\nAuthored invalid structure, no valid page.\n')
    const destroyed:Mock<()=>Promise<void>>[]=[]
    const opener=async(bytes:Uint8Array)=>{
      const options=localPdfDocumentOptions(bytes)
      expect(options).toEqual({data:bytes,useSystemFonts:true,useWorkerFetch:false,enableXfa:false,disableRange:true,disableStream:true,disableAutoFetch:true})
      expect(options.data).not.toBe(bytes)
      const task=getDocument(options)
      const actualDestroy=task.destroy.bind(task)
      const spy=vi.fn(actualDestroy)
      task.destroy=spy
      destroyed.push(spy)
      return task
    }
    await expect(validateLocalPdfDocument(valid,()=>true,opener)).resolves.toBeUndefined()
    expect(valid).toEqual(original)
    await expect(validateLocalPdfDocument(malformed,()=>true,opener)).rejects.toThrow('could not be decoded as a readable PDF document')
    expect(destroyed).toHaveLength(2)
    expect(destroyed.every(fn=>fn.mock.calls.length===1)).toBe(true)
  })
  it('aborts the exact actual decoder task while first page admission is held and ignores later rejection', async()=>{
    const controller=new AbortController()
    let reached!:()=>void
    const entered=new Promise<void>(resolve=>{reached=resolve})
    let rejectPage!:(reason:Error)=>void
    const held=new Promise<PDFPageProxy>((_resolve,reject)=>{rejectPage=reject})
    let destroyed:Mock<()=>Promise<void>>|null=null
    const opener=async(bytes:Uint8Array)=>{
      const task=getDocument(localPdfDocumentOptions(bytes))
      const actualDestroy=task.destroy.bind(task)
      destroyed=vi.fn(actualDestroy);task.destroy=destroyed
      const doc=await task.promise
      vi.spyOn(doc,'getPage').mockImplementationOnce(()=>{reached();return held})
      return task
    }
    const attempt=validateLocalPdfDocument(authoredPdf(),()=>true,opener,controller.signal)
    const refusal=expect(attempt).rejects.toThrow('could not be decoded')
    await entered
    controller.abort()
    expect(destroyed).toHaveBeenCalledTimes(1)
    await refusal
    rejectPage(new Error('retired first page failure'))
    await Promise.resolve()
    expect(destroyed).toHaveBeenCalledTimes(1)
  })
  it('does not publish a retired document after actual decoder admission and destroys the exact task',async()=>{
    let live=true
    let admitted:PDFDocumentLoadingTask|null=null
    let destroyed:Mock<()=>Promise<void>>|null=null
    const opening=async(bytes:Uint8Array)=>{
      const task=getDocument(localPdfDocumentOptions(bytes))
      const actualDestroy=task.destroy.bind(task)
      destroyed=vi.fn(actualDestroy);task.destroy=destroyed
      admitted=task
      // Let the actual parser finish before retiring this exact request.
      await task.promise
      live=false
      return task
    }
    await expect(validateLocalPdfDocument(authoredPdf(),()=>live,opening)).rejects.toThrow('could not be decoded')
    expect(admitted).not.toBeNull()
    expect(destroyed).toHaveBeenCalledTimes(1)
  })
})
