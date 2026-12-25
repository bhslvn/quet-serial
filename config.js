// Cấu hình chung. KHÔNG ghi mật khẩu vào file này vì kho GitHub là công khai.
window.APP_CONFIG = {
  // Link ứng dụng web Apps Script (kết thúc bằng /exec). Điền sẵn thì mọi người chỉ cần nhập mật khẩu.
  API_URL: "https://script.google.com/macros/s/AKfycbxLJyuaSSUbuaw7jKTSj4x0ShiTaiXiSLKT5mJxjBM32-9a0-XEmzKI3r-66d7pE7Y/exec",

  // Dạng serial hợp lệ: 12-16 ký tự, có cả chữ và số. VD: S2320NX6548FB6
  SERIAL_PATTERN: "^(?=.*[A-Z])(?=.*\\d)[A-Z0-9]{12,16}$",

  // Dạng mã SKU trên nhãn. VD: MOSC0033
  SKU_PATTERN: "^[A-Z]{3,5}\\d{3,5}[A-Z]{0,3}$",
};
