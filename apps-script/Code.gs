/**
 * API lưu trữ serial — dán toàn bộ file này vào Apps Script của Google Sheet.
 * Chạy hàm caiDat() một lần, sau đó Triển khai dạng Ứng dụng web.
 */
// Mỗi hãng một trang tính. Đổi tên trang tính trong Sheet thì trang web tự đổi theo.
var BRAND_SHEETS = ['Focusrite', 'Neural DSP', '3', '4', '5', '6', '7', '8', '9', '10'];
var TIME_ZONE = 'Asia/Ho_Chi_Minh';
var HEADERS = ['Mã lô hàng', 'Ngày về', 'Mã SKU', 'Tên sản phẩm', 'Số lượng lô', 'Serial Number', 'Thời gian quét'];
var COL_SERIAL = 6;

/** Chạy một lần: tạo các trang tính hãng và khóa API bằng mật khẩu ngẫu nhiên. Chạy lại không mất dữ liệu. */
function caiDat() {
  // Ghi nhớ file Sheet để API luôn mở đúng file.
  var props = PropertiesService.getScriptProperties();
  var file = SpreadsheetApp.getActiveSpreadsheet();
  props.setProperty('SHEET_ID', file.getId());
  if (!props.getProperty('MAT_KHAU')) props.setProperty('MAT_KHAU', Utilities.getUuid());

  var old = file.getSheetByName('Data_Serial');
  if (old && !file.getSheetByName(BRAND_SHEETS[0])) old.setName(BRAND_SHEETS[0]);
  // Đếm theo số trang đã có, nên trang bạn đã đổi tên không bị tạo lại.
  for (var i = readBrands_(file).length; i < BRAND_SHEETS.length; i++) {
    if (file.getSheetByName(BRAND_SHEETS[i])) continue;
    var sheet = file.insertSheet(BRAND_SHEETS[i], file.getSheets().length);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(COL_SERIAL, 180);
  }
  Logger.log('Đã cài đặt xong: ' + readBrands_(file).map(function (b) { return b.name; }).join(', '));
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Lưu trữ Serial')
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
    if (req.action === 'list') return list_();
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
    var brands = readBrands_(openFile_());
    var brand = req.sheetId == null ? brands[0] : brands.filter(function (b) { return b.id === Number(req.sheetId); })[0];
    if (!brand) return fail_('SHEET', 'Không tìm thấy trang tính của hãng này. Hãy tải lại trang rồi chọn lại hãng.');
    var sheet = brand.sheet;
    // Kiểm tra trùng trên mọi hãng để bắt được trường hợp lưu nhầm hãng.
    var duplicates = [];
    brands.forEach(function (b) {
      b.rows.forEach(function (r) {
        if (seen['$' + String(r[5]).trim().toUpperCase()]) duplicates.push({ serial: r[5], batch: r[0], sku: r[2], brand: b.name });
      });
    });
    if (duplicates.length) {
      return json_({ ok: false, code: 'DUPLICATE', message: duplicates.length + ' serial đã có trong Google Sheet (' + duplicates[0].brand + ', lô ' + duplicates[0].batch + '). Chưa lưu.', duplicates: duplicates });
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
    return json_({ ok: true, saved: values.length, brand: brand.name });
  } finally {
    lock.releaseLock();
  }
}

function openFile_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

/** Các trang tính hãng, theo thứ tự tab. Trang không có cột "Serial Number" đúng chỗ thì bỏ qua. */
function readBrands_(file) {
  return file.getSheets().map(function (sheet) {
    var values = sheet.getDataRange().getDisplayValues();
    return { id: sheet.getSheetId(), name: sheet.getName(), sheet: sheet, header: values[0], rows: values.slice(1) };
  }).filter(function (b) {
    return b.header && String(b.header[COL_SERIAL - 1] || '').trim() === HEADERS[COL_SERIAL - 1];
  }).map(function (b) {
    b.rows = b.rows.filter(function (r) { return r[COL_SERIAL - 1]; }).map(function (r) { return r.slice(0, HEADERS.length); });
    return b;
  });
}

function list_() {
  var brands = readBrands_(openFile_());
  var rows = [];
  brands.forEach(function (b) { b.rows.forEach(function (r) { rows.push(r.concat(b.id)); }); });
  return json_({ ok: true, sheets: brands.map(function (b) { return { id: b.id, name: b.name }; }), rows: rows });
}

function clean_(v) { return String(v == null ? '' : v).trim().slice(0, 200); }

/** Không cho nội dung người dùng nhập biến thành công thức. */
function text_(v) { return /^[=+\-@']/.test(v) ? "'" + v : v; }

function fail_(code, message) { return json_({ ok: false, code: code, message: message }); }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
