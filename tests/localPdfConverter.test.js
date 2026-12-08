import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { convertPdfLocal } from '../server/services/localPdfConverter.js';

async function createSamplePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const page1 = doc.addPage([600, 800]);
  page1.drawText('Project Overview', { x: 50, y: 740, size: 22, font });
  page1.drawText('This document explains the PDF to Markdown pipeline for AI.', {
    x: 50,
    y: 700,
    size: 12,
    font,
  });
  page1.drawText('- Fast local extraction', { x: 50, y: 675, size: 12, font });
  page1.drawText('- Optional Gemini AI mode', { x: 50, y: 655, size: 12, font });

  const page2 = doc.addPage([600, 800]);
  page2.drawText('Second Page Section', { x: 50, y: 740, size: 18, font });
  page2.drawText('Additional details on page two with enough text for testing.', {
    x: 50,
    y: 700,
    size: 12,
    font,
  });

  return Buffer.from(await doc.save());
}

async function createBlankPdf() {
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
  return Buffer.from(await doc.save());
}

test('convertPdfLocal extracts headings, bullets, and multiple pages', async () => {
  const pdfBuf = await createSamplePdf();
  const result = await convertPdfLocal(pdfBuf);

  assert.equal(result.numPages, 2);
  assert.equal(result.isLikelyScanned, false);
  assert.equal(result.warning, null);
  assert.match(result.pages[0], /# Project Overview/);
  assert.match(result.pages[0], /PDF to Markdown pipeline/);
  assert.match(result.pages[0], /- Fast local extraction/);
  assert.match(result.pages[1], /Second Page Section/);
});

test('convertPdfLocal detects likely scanned/empty PDF and returns a warning', async () => {
  const blankBuf = await createBlankPdf();
  const result = await convertPdfLocal(blankBuf);

  assert.equal(result.numPages, 1);
  assert.equal(result.isLikelyScanned, true);
  assert.ok(result.warning && result.warning.includes('AI Mode'));
});

