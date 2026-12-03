// Deterministic PDF builder for the synthetic decks: a minimal PDF 1.4 with one
// text page — no timestamps, no randomness, so the same deck lines always
// produce the same bytes (the content-addressed artifact store stays stable).
// unpdf extracts the text layer of exactly this shape (proven in
// packages/artifacts' extract tests with the same construction).
export function buildDeckPdf(lines: readonly string[]): Uint8Array {
  const escaped = lines.map((line) => line.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)"));
  // One show-text operator per line, advanced by a fixed leading between lines.
  const LINE_LEADING = 16;
  const body = `BT /F1 12 Tf 72 720 Td ${String(LINE_LEADING)} TL\n${escaped.map((line) => `(${line}) Tj T*`).join("\n")}\nET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${body.length + 1} >>\nstream\n${body}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((objectBody, index) => {
    offsets.push(pdf.length);
    pdf += `${String(index + 1)} 0 obj\n${objectBody}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xrefAt)}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}
