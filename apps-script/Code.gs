/**
 * API lưu trữ serial — dán toàn bộ file này vào Apps Script của Google Sheet.
 * Chạy hàm caiDat() một lần, sau đó Triển khai dạng Ứng dụng web.
 */
var SHEET_NAME = 'Data_Serial';
var TIME_ZONE = 'Asia/Ho_Chi_Minh';
var HEADERS = ['Mã lô hàng', 'Ngày về', 'Mã SKU', 'Tên sản phẩm', 'Số lượng lô', 'Serial Number', 'Thời gian quét'];
var COL_SERIAL = 6;

/** Chạy một lần: tạo trang tính và khóa API bằng mật khẩu ngẫu nhiên. */
function caiDat() {
  // Ghi nhớ file Sheet để API luôn mở đúng file.
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', SpreadsheetApp.getActiveSpreadsheet().getId());
  getSheet_();
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('MAT_KHAU')) {
    props.setProperty('MAT_KHAU', Utilities.getUuid());
  }
  Logger.log('Đã cài đặt xong. Mở Google Sheet, chọn menu Quét Serial > Đặt mật khẩu truy cập.');
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Quét Serial')
    .addItem('Đặt mật khẩu truy cập', 'doiMatKhau')
    .addToUi();
}

function doiMatKhau() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('Đặt mật khẩu', 'Nhập mật khẩu mới (ít nhất 8 ký tự):', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var value = res.getResponseText().trim();
  if (value.length < 8) { ui.alert('Mật khẩu cần ít nhất 8 ký tự. Chưa thay đổi gì.'); return; }
  PropertiesService.getScriptProperties().setProperty('MAT_KHAU', value);
  ui.alert('Đã đặt mật khẩu. Mọi người cần nhập mật khẩu mới trên trang web.');
}

/** Mở link /exec bằng trình duyệt để kiểm tra API đã chạy. Không trả dữ liệu. */
function doGet() {
  return json_({ ok: true, message: 'API đang hoạt động' });
}

/** Mọi thao tác đều qua POST để mật khẩu không nằm trên đường link. */
function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    var password = PropertiesService.getScriptProperties().getProperty('MAT_KHAU');
    if (!password) return fail_('SETUP', 'Chưa chạy hàm caiDat() trong Apps Script.');
    if (String(req.password || '') !== password) return fail_('AUTH', 'Sai mật khẩu truy cập.');
    if (req.action === 'list') return json_({ ok: true, rows: readRows_(getSheet_()) });
    if (req.action === 'save') return save_(req);
    return fail_('ACTION', 'Yêu cầu không hợp lệ.');
  } catch (err) {
    return fail_('SERVER', 'Lỗi máy chủ: ' + err.message);
  }
}

function save_(req) {
  var batch = clean_(req.batch).toUpperCase();
  var date = clean_(req.date);
  var sku = clean_(req.sku).toUpperCase();
  var name = clean_(req.name);
  var quantity = Number(req.quantity);
  var serials = (Array.isArray(req.serials) ? req.serials : []).map(function (s) { return clean_(s).toUpperCase(); });

  if (!batch || !sku) return fail_('INPUT', 'Thiếu mã lô hàng hoặc mã SKU.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail_('INPUT', 'Ngày về không hợp lệ.');
  if (!serials.length || quantity !== serials.length) {
    return fail_('QUANTITY', 'Khai báo ' + quantity + ' nhưng nhận được ' + serials.length + ' serial. Chưa lưu.');
  }
  var seen = {};
  for (var i = 0; i < serials.length; i++) {
    if (!/^[A-Z0-9][A-Z0-9\-\/.]{3,39}$/.test(serials[i])) return fail_('INPUT', 'Serial không hợp lệ: ' + serials[i]);
    if (seen['$' + serials[i]]) return fail_('DUPLICATE', 'Serial bị lặp: ' + serials[i]);
    seen['$' + serials[i]] = true;
  }

  // Khóa để hai người bấm Lưu cùng lúc không ghi trùng.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail_('BUSY', 'Có người khác đang lưu. Hãy thử lại sau vài giây.');
  try {
    var sheet = getSheet_();
    var duplicates = readRows_(sheet).filter(function (r) { return seen['$' + String(r[5]).trim().toUpperCase()]; })
      .map(function (r) { return { serial: r[5], batch: r[0], sku: r[2] }; });
    if (duplicates.length) {
      return json_({ ok: false, code: 'DUPLICATE', message: duplicates.length + ' serial đã có trong Google Sheet. Chưa lưu.', duplicates: duplicates });
    }
    var now = Utilities.formatDate(new Date(), TIME_ZONE, 'dd/MM/yyyy HH:mm');
    var values = serials.map(function (s) {
      return [text_(batch), date, text_(sku), text_(name), quantity, s, now];
    });
    var start = sheet.getLastRow() + 1;
    var missing = start + values.length - 1 - sheet.getMaxRows();
    if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
    var range = sheet.getRange(start, 1, values.length, HEADERS.length);
    range.setNumberFormat('@'); // Dạng văn bản: serial kiểu 2320E12 không bị đổi thành số.
    range.setValues(values);
    SpreadsheetApp.flush();
    return json_({ ok: true, saved: values.length });
  } finally {
    lock.releaseLock();
  }
}

function getSheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  var file = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  var sheet = file.getSheetByName(SHEET_NAME) || file.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(COL_SERIAL, 180);
  }
  return sheet;
}

function readRows_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, HEADERS.length).getDisplayValues()
    .filter(function (r) { return r[COL_SERIAL - 1]; });
}

function clean_(v) { return String(v == null ? '' : v).trim().slice(0, 200); }

/** Không cho nội dung người dùng nhập biến thành công thức. */
function text_(v) { return /^[=+\-@']/.test(v) ? "'" + v : v; }

function fail_(code, message) { return json_({ ok: false, code: code, message: message }); }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
