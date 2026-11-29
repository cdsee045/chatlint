/**
 * Replaces fenced code blocks with blank lines of identical line count
 * so regex rules skip quoted code while preserving accurate 1-based line numbers.
 */
export function stripFencedCodePreserveLines(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  return lines
    .map((line) => {
      const openMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (!inFence && openMatch) {
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        return "";
      }
      if (inFence) {
        const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
        if (closeRe.test(line)) {
          inFence = false;
          fenceChar = "";
          fenceLen = 0;
        }
        return "";
      }
      return line;
    })
    .join("\n");
}

export function stripInlineCode(line) {
  return String(line || "").replace(/`[^`\n]+`/g, " ");
}

export function findLineNumber(text, index) {
  if (index <= 0) return 1;
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

export function extractExcerpt(text, index, length) {
  const start = Math.max(0, index - 16);
  const end = Math.min(text.length, index + length + 24);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}
