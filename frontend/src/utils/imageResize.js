// Shrinks a picked photo before it is uploaded for AI parsing.
//
// Phone photos are often 3-10 MB each. The vision model downsizes anything
// larger than ~1568px on the long edge anyway, so sending the full photo only
// costs upload time (and with 10 photos, could pass the upload limit). This
// also turns HEIC photos (iPhone) into JPEG, which the AI accepts.

export const MAX_IMAGE_EDGE = 1568;
const SKIP_BELOW_BYTES = 600 * 1024;
const AI_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Pure: target size that keeps the aspect ratio and fits maxEdge. */
export function fitWithin(width, height, maxEdge = MAX_IMAGE_EDGE) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w <= 0 || h <= 0) return { width: 0, height: 0 };
  const longest = Math.max(w, h);
  if (longest <= maxEdge) return { width: w, height: h };
  const scale = maxEdge / longest;
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
    img.src = url;
  });
}

/**
 * Returns a File ready to upload: the original when it is already small and
 * in a supported format, otherwise a JPEG at most MAX_IMAGE_EDGE px long.
 * Never throws: on any failure the original file is returned.
 */
export async function prepareImageForUpload(file) {
  try {
    if (!file || typeof document === 'undefined' || typeof URL === 'undefined') return file;
    const type = (file.type || '').toLowerCase();
    if (type === 'image/gif') return file; // keep animations as they are
    const supported = AI_TYPES.includes(type);
    const img = await loadImage(file);
    const { width, height } = fitWithin(img.naturalWidth || img.width, img.naturalHeight || img.height);
    if (!width || !height) return file;
    const needsResize = width !== (img.naturalWidth || img.width);
    if (supported && !needsResize && file.size <= SKIP_BELOW_BYTES) return file;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#ffffff'; // transparent PNG areas become white, not black
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) return file;
    if (supported && !needsResize && blob.size >= file.size) return file;
    const base = (file.name || 'image').replace(/\.[^.]+$/, '');
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
  } catch (e) {
    return file;
  }
}
