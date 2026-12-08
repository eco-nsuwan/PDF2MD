import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { cleanThaiAndWhitespace } from './markdownFormatter.js';

/**
 * Local layout-aware PDF to Markdown extractor using pdfjs-dist.
 * Fast, 100% offline, zero API cost.
 */

function median(values) {
  if (!values.length) return 12;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function groupItemsIntoLines(items) {
  const valid = items
    .filter((item) => item && typeof item.str === 'string' && item.str.length > 0)
    .map((item) => {
      const tx = item.transform || [12, 0, 0, 12, 0, 0];
      const fontSize = Math.max(
        6,
        Math.hypot(tx[0], tx[1]) || Math.abs(tx[3]) || 12
      );
      return {
        str: item.str,
        x: tx[4] || 0,
        y: tx[5] || 0,
        width: item.width || 0,
        fontSize,
        hasEOL: Boolean(item.hasEOL),
      };
    });

  // Sort top-to-bottom (y descending), then left-to-right (x ascending)
  valid.sort((a, b) => {
    const yDiff = b.y - a.y;
    if (Math.abs(yDiff) > Math.min(a.fontSize, b.fontSize) * 0.45) {
      return yDiff;
    }
    return a.x - b.x;
  });

  const lines = [];
  for (const item of valid) {
    const lastLine = lines[lines.length - 1];
    if (
      lastLine &&
      Math.abs(lastLine.y - item.y) <= Math.max(lastLine.fontSize, item.fontSize) * 0.45
    ) {
      lastLine.items.push(item);
      lastLine.fontSize = Math.max(lastLine.fontSize, item.fontSize);
    } else {
      lines.push({
        y: item.y,
        fontSize: item.fontSize,
        items: [item],
      });
    }
  }

  // Sort items within each line left-to-right and build text + column cells
  return lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    let text = '';
    const cells = [];
    let currentCell = '';

    for (let i = 0; i < line.items.length; i++) {
      const cur = line.items[i];
      if (i > 0) {
        const prev = line.items[i - 1];
        const prevEnd = prev.x + (prev.width || prev.str.length * prev.fontSize * 0.45);
        const gap = cur.x - prevEnd;

        if (gap >= line.fontSize * 2.4) {
          cells.push(currentCell.trim());
          currentCell = '';
          text += '  ';
        } else if (
          gap >= line.fontSize * 0.2 &&
          !text.endsWith(' ') &&
          !cur.str.startsWith(' ')
        ) {
          text += ' ';
          currentCell += ' ';
        }
      }
      text += cur.str;
      currentCell += cur.str;
    }

    if (currentCell.trim()) {
      cells.push(currentCell.trim());
    }

    return {
      y: line.y,
      fontSize: line.fontSize,
      text: cleanThaiAndWhitespace(text),
      cells: cells.filter(Boolean),
    };
  });
}

function formatLineAsMarkdown(line, bodyFontSize) {
  const text = line.text.trim();
  if (!text) return '';

  // Bullet list normalization
  if (/^[•●▪◦‣⁃]\s*/.test(text)) {
    return `- ${text.replace(/^[•●▪◦‣⁃]\s*/, '')}`;
  }
  if (/^[-–—]\s+/.test(text)) {
    return `- ${text.replace(/^[-–—]\s+/, '')}`;
  }

  // Numbered list
  if (/^\d+[.)]\s+/.test(text)) {
    return text.replace(/^(\d+)\)\s+/, '$1. ');
  }

  // Heading detection by font size ratio (only for reasonably short heading lines)
  const ratio = line.fontSize / bodyFontSize;
  if (text.length <= 140) {
    if (ratio >= 1.45) return `# ${text}`;
    if (ratio >= 1.24) return `## ${text}`;
    if (ratio >= 1.12) return `### ${text}`;
  }

  return text;
}

function renderLinesWithTables(lines, bodyFontSize) {
  const output = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.text) {
      i++;
      continue;
    }

    // Check if consecutive lines form a simple multi-column table (>= 2 rows with same column count >= 2)
    if (line.cells.length >= 2) {
      const colCount = line.cells.length;
      let j = i + 1;
      while (j < lines.length && lines[j].cells.length === colCount) {
        j++;
      }
      const rowCount = j - i;
      if (rowCount >= 2) {
        const header = lines[i].cells.map((c) => c.replace(/\|/g, '\\|'));
        output.push(`| ${header.join(' | ')} |`);
        output.push(`| ${header.map(() => '---').join(' | ')} |`);
        for (let r = i + 1; r < j; r++) {
          const row = lines[r].cells.map((c) => c.replace(/\|/g, '\\|'));
          output.push(`| ${row.join(' | ')} |`);
        }
        output.push('');
        i = j;
        continue;
      }
    }

    const mdLine = formatLineAsMarkdown(line, bodyFontSize);
    if (mdLine.startsWith('#')) {
      if (output.length > 0 && output[output.length - 1] !== '') {
        output.push('');
      }
      output.push(mdLine);
      output.push('');
    } else {
      output.push(mdLine);
    }

    // Paragraph break if vertical gap to next line is large
    if (i + 1 < lines.length) {
      const next = lines[i + 1];
      const vGap = line.y - next.y;
      if (vGap > line.fontSize * 1.85 && output[output.length - 1] !== '') {
        output.push('');
      }
    }

    i++;
  }

  return output.join('\n').trim();
}

export async function convertPdfLocal(pdfBuffer) {
  const data = new Uint8Array(pdfBuffer);
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;

  const allPageLines = [];
  const fontSizes = [];
  let totalChars = 0;

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const lines = groupItemsIntoLines(textContent.items);
    allPageLines.push(lines);

    for (const line of lines) {
      if (line.text.length >= 4) {
        fontSizes.push(line.fontSize);
      }
      totalChars += line.text.replace(/\s+/g, '').length;
    }
  }

  await pdfDoc.destroy();

  const bodyFontSize = median(fontSizes);
  const pages = allPageLines.map((lines) => renderLinesWithTables(lines, bodyFontSize));

  const avgCharsPerPage = numPages > 0 ? totalChars / numPages : 0;
  const isLikelyScanned = numPages > 0 && avgCharsPerPage < 35;

  return {
    pages,
    numPages,
    isLikelyScanned,
    warning: isLikelyScanned
      ? 'ตรวจพบว่าไฟล์ PDF นี้มีข้อความน้อยมาก (อาจเป็นไฟล์สแกนหรือรูปภาพ) แนะนำให้ลองใช้โหมด AI Mode (Gemini) เพื่อผลลัพธ์ที่แม่นยำกว่าครับ'
      : null,
  };
}

