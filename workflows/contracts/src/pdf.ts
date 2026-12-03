// Deterministic PDF builder for the synthetic contracts: a minimal PDF 1.4 with
// one text page — no timestamps, no randomness, so the same contract lines always
// produce the same bytes (the content-addressed artifact store stays stable).
// Same construction the dealflow pack proved against unpdf's text layer
// (packages/artifacts' extract tests exercise the identical shape); each pack
// ships its own builder so packs stay self-contained (the M5 seam).
export function buildContractPdf(lines: readonly string[]): Uint8Array {
  const escaped = lines.map((line) => line.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)"));
  // One show-text operator per line, advanced by a fixed leading between lines.
  const leading = 14;
  const pageTop = 792 - 36;
  const textOps = escaped
    .map((line, index) => {
      const y = pageTop - index * leading;
      return `BT /F1 10 Tf 1 0 0 1 36 ${y} Tm (${line}) Tj ET`;
    })
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${textOps.length} >>\nstream\n${textOps}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefStart = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}
