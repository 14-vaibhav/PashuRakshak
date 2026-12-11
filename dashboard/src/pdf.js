// Reports as PDF files (cases list, village report). The PDF library is loaded only when a report is
// downloaded, so the dashboard itself stays fast. Reports are in English: the PDF's built-in font has no
// Hindi or Kannada letters.

const BRAND = [15, 96, 60]; // the dashboard's green
const nowText = () => new Date().toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// The built-in PDF font only has basic Latin letters: anything else (e.g. a Hindi village name) would print
// as junk, so it is replaced by "?" and the note under the title says so.
const LATIN = /^[\x20-\x7E -ÿ–—•’“”]*$/;
const clean = (v) => {
  const s = v === null || v === undefined || v === '' ? '-' : String(v);
  return LATIN.test(s) ? s : s.replace(/[^\x20-\x7E -ÿ–—•’“”]/g, '?');
};

/**
 * downloadPdf({ filename, title, subtitle, notes, header, rows, summary })
 * summary: [[label, value], ...] shown as small boxes above the table (optional).
 */
export async function downloadPdf({ filename, title, subtitle, notes = [], header, rows, summary = [] }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const landscape = header.length > 7;
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const M = 36;

  // Header band
  doc.setFillColor(...BRAND);
  doc.rect(0, 0, W, 58, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('PashuRakshak', M, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Made ${nowText()}`, W - M, 36, { align: 'right' });

  let y = 88;
  doc.setTextColor(19, 27, 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(clean(title), M, y);
  if (subtitle) {
    y += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(95, 111, 102);
    doc.text(clean(subtitle), M, y);
  }

  // Summary boxes
  if (summary.length) {
    y += 14;
    const gap = 8;
    const w = (W - 2 * M - gap * (summary.length - 1)) / summary.length;
    summary.forEach(([label, value], i) => {
      const x = M + i * (w + gap);
      doc.setFillColor(238, 248, 242);
      doc.roundedRect(x, y, w, 46, 6, 6, 'F');
      doc.setTextColor(19, 27, 22);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.text(clean(value), x + 10, y + 22);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(74, 88, 80);
      doc.text(clean(label), x + 10, y + 37, { maxWidth: w - 16 });
    });
    y += 46;
  }

  autoTable(doc, {
    startY: y + 14,
    head: [header.map(clean)],
    body: rows.length ? rows.map((r) => r.map(clean)) : [[{ content: 'Nothing to show for these filters.', colSpan: header.length }]],
    margin: { left: M, right: M, bottom: 48 },
    styles: { font: 'helvetica', fontSize: landscape ? 8 : 9, cellPadding: 4, textColor: [34, 44, 38], lineColor: [221, 229, 224], lineWidth: 0.5, overflow: 'linebreak' },
    headStyles: { fillColor: BRAND, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [245, 248, 246] },
  });

  // Notes under the table, then page numbers on every page.
  let ny = doc.lastAutoTable.finalY + 18;
  doc.setFontSize(8.5);
  doc.setTextColor(95, 111, 102);
  for (const n of notes) {
    if (ny > doc.internal.pageSize.getHeight() - 56) { doc.addPage(); ny = 48; }
    doc.text(clean(n), M, ny, { maxWidth: W - 2 * M });
    ny += 13;
  }
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(125, 140, 131);
    const H = doc.internal.pageSize.getHeight();
    doc.text('PashuRakshak - verdicts come from the vet-checked medicine list, never from AI.', M, H - 22);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 22, { align: 'right' });
  }
  doc.save(filename);
}
