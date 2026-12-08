import test from 'node:test';
import assert from 'node:assert/strict';
import { extractDriveFileId } from '../server/services/googleDriveService.js';

test('extractDriveFileId parses standard Google Drive share URLs', () => {
  assert.equal(
    extractDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz123456'
  );
  assert.equal(
    extractDriveFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz123456'
  );
  assert.equal(
    extractDriveFileId('https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz123456'
  );
  assert.equal(
    extractDriveFileId('1AbCdEfGhIjKlMnOpQrStUvWxYz123456'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz123456'
  );
});

test('extractDriveFileId returns null for invalid URLs', () => {
  assert.equal(extractDriveFileId('https://example.com/file.pdf'), null);
  assert.equal(extractDriveFileId(''), null);
  assert.equal(extractDriveFileId(null), null);
});

