// Run: node --test src/utils/imageResize.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitWithin, MAX_IMAGE_EDGE, prepareImageForUpload } from './imageResize.js';

test('large photos shrink to the max edge and keep their shape', () => {
  assert.deepEqual(fitWithin(4032, 3024), { width: MAX_IMAGE_EDGE, height: 1176 });
  assert.deepEqual(fitWithin(3024, 4032), { width: 1176, height: MAX_IMAGE_EDGE });
});

test('small images are left as they are', () => {
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(0, 600), { width: 0, height: 0 });
});

test('without a browser the original file is returned untouched', async () => {
  const file = { name: 'a.jpg', type: 'image/jpeg', size: 10 };
  assert.equal(await prepareImageForUpload(file), file);
});
