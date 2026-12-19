export const CONFIG = {
  version: '1.35.1',
  clientId: '878030336042-18q2nhn7ihp8i42galb3gljgtf45uib4.apps.googleusercontent.com',
  // Quyền bắt buộc để app chạy: đọc sách trên Drive + file ẩn đồng bộ.
  requiredScopes: [
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/drive.appdata',
  ].join(' '),
  // Xin thêm drive.file (chỉ chạm file do app tạo) để ghi "Nhật ký đọc" cho Claude Duet (v1.30.0); không cấp vẫn dùng app được.
  scopes: [
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/drive.appdata',
    'https://www.googleapis.com/auth/drive.file',
  ].join(' '),
  defaultRootFolder: 'Đọc sách',
  // Phiên đọc: không thao tác quá 2 phút thì dừng; phiên dưới 1 phút không tính.
  idleMs: 2 * 60 * 1000,
  minSessionSec: 60,
  // v1.34.0: bài Substack là proxy thời gian đọc: mỗi bài 3 phút (ngày lưu bài), mỗi đoạn hay 1 phút (ngày lưu đoạn).
  articleMin: 3,
  quoteMin: 1,
  // Streak: một ngày phải có tổng từ 5 phút (mọi kênh) mới tính.
  streakMin: 5,
  // Sách "đang đọc" = mở trong 14 ngày gần nhất, tối đa 3 cuốn.
  recentDays: 14,
  maxReading: 3,
  remoteChunk: 1 << 20, // 1 MB mỗi lần đọc từng phần qua mạng
  localChunk: 1 << 20,
  // Tải offline: chia file thành khối 8 MB, tải 4 khối song song.
  dlSegment: 8 << 20,
  dlParallel: 4,
};
