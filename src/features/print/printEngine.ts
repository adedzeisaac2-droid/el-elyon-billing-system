// Plain-CSS printing with no third-party libraries.
//
// Each printable document is written into a hidden iframe together with its
// own @page rule. This lets A4 bills and 80mm thermal receipts use different
// paper sizes in the very same app without conflicting global styles.

const BASE_CSS = `
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: 'Inter', Arial, Helvetica, sans-serif;
    color: #0f172a;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  h1, h2, h3, h4 { margin: 0; }
  table { width: 100%; border-collapse: collapse; }
  .muted { color: #475569; }
  .text-right { text-align: right; }
  .text-center { text-align: center; }
  .bold { font-weight: 700; }
`

export function printDocument(bodyHtml: string, pageCss: string, title = 'Print'): void {
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  document.body.appendChild(iframe)

  const doc = iframe.contentWindow?.document
  if (!doc) {
    document.body.removeChild(iframe)
    return
  }

  doc.open()
  doc.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>` +
      `<style>${BASE_CSS}\n${pageCss}</style></head><body>${bodyHtml}</body></html>`
  )
  doc.close()

  let printed = false
  const runPrint = () => {
    if (printed) return
    printed = true
    try {
      iframe.contentWindow?.focus()
      iframe.contentWindow?.print()
    } finally {
      // Give the print dialog time to read the document before cleanup.
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
      }, 1000)
    }
  }

  const win = iframe.contentWindow
  if (win) {
    win.onload = () => setTimeout(runPrint, 300)
  }
  // Fallback for browsers that do not fire onload on written iframes.
  setTimeout(runPrint, 1200)
}

// A4 portrait page used by bills and printed lists.
export const A4_PAGE_CSS = `
  @page { size: A4 portrait; margin: 12mm; }
  .bill-page { page-break-after: always; }
  .bill-page:last-child { page-break-after: auto; }
`

// 80mm thermal receipt.
export const THERMAL_PAGE_CSS = `
  @page { size: 80mm auto; margin: 0; }
  body { width: 80mm; }
`
