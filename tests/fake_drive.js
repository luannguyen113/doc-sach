// Bản giả của js/drive.js cho kiểm thử đồng bộ: "file trên Drive" nằm trong window.__remote.
window.__remote = window.__remote || { file: null, downloads: 0, writes: 0, seq: 0 };
const R = window.__remote;
const stamp = () => `2026-12-05T00:00:${String(++R.seq).padStart(2, '0')}.000Z`;

export async function readAppState(knownModified) {
  if (!R.file) return { fileId: null, data: null, modifiedTime: null };
  if (knownModified && R.file.modifiedTime === knownModified) return { fileId: R.file.id, data: null, unchanged: true, modifiedTime: R.file.modifiedTime };
  R.downloads += 1;
  return { fileId: R.file.id, data: JSON.parse(JSON.stringify(R.file.data)), modifiedTime: R.file.modifiedTime };
}

export async function writeAppState(fileId, data) {
  R.writes += 1;
  R.file = { id: fileId || 'f1', modifiedTime: stamp(), data: JSON.parse(JSON.stringify(data)) };
  return { id: R.file.id, modifiedTime: R.file.modifiedTime };
}

// Máy khác sửa file trên Drive
window.remoteEdit = (fn) => { fn(R.file.data); R.file.modifiedTime = stamp(); };
