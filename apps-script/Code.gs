/**
 * API lưu trữ serial — dán toàn bộ file này vào Apps Script của Google Sheet.
 * Chạy hàm caiDat() một lần, sau đó Triển khai dạng Ứng dụng web.
 */
// Mỗi hãng một trang tính. Đổi tên trang tính trong Sheet thì trang web tự đổi theo.
var BRAND_SHEETS = ['Focusrite', 'Neural DSP', '3', '4', '5', '6', '7', '8', '9', '10'];
var TIME_ZONE = 'Asia/Ho_Chi_Minh';
var HEADERS = ['Mã Shipment', 'Ngày về', 'Mã SKU', 'Tên sản phẩm', 'Số lượng lô', 'Serial Number', 'Thời gian quét'];
var COL_SERIAL = 6;
var HOME_LOCATION = 'Sweelee'; // Location của mã mới quét lần đầu

// Các cột thêm: [tên tiêu đề, vị trí mặc định]. API tìm theo tên tiêu đề, nên đừng đổi tên các tiêu đề này.
var EXTRA = {
  location: ['Location', 8],
  changed: ['Ngày sửa đổi', 9],
  upc: ['Mã UPC', 11],
  dataSku: ['Data SKU', 12],
  dataName: ['Tên mặc định', 13],
  dealer: ['Mã Dealer', 14]
};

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
  file.getSheets().forEach(function (sheet, index) { capNhatCot_(sheet, index === 0); });
  dienDuLieuThieu_(file);
  Logger.log('Đã cài đặt xong: ' + readBrands_(file).map(function (b) { return b.name; }).join(', '));
}

/** Thêm các tiêu đề còn thiếu. Không ghi đè tiêu đề hay dữ liệu đang có. */
function capNhatCot_(sheet, withDealer) {
  var width = Math.max(sheet.getLastColumn(), EXTRA.dealer[1]);
  if (sheet.getMaxColumns() < width) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  var header = sheet.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (h) { return h.trim(); });
  if (header[COL_SERIAL - 1] !== HEADERS[COL_SERIAL - 1]) return;
  if (header[0] === 'Mã lô hàng') sheet.getRange(1, 1).setValue(HEADERS[0]);
  Object.keys(EXTRA).forEach(function (key) {
    var name = EXTRA[key][0], col = EXTRA[key][1];
    if (header.indexOf(name) >= 0 || (key === 'dealer' && !withDealer)) return;
    if (header[col - 1]) throw new Error('Trang ' + sheet.getName() + ': cột ' + col + ' đang là "' + header[col - 1] + '", cần để trống cho "' + name + '".');
    sheet.getRange(1, col).setValue(name).setFontWeight('bold');
    header[col - 1] = name;
  });
}

/** Điền Location và tên sản phẩm cho các dòng cũ còn trống. */
function dienDuLieuThieu_(file) {
  var brands = readBrands_(file);
  var catalog = readCatalog_(brands);
  brands.forEach(function (b) {
    b.rows.forEach(function (r) {
      if (!r.location) b.sheet.getRange(r.row, b.col.location).setValue(HOME_LOCATION);
      var known = !r.cells[3] && findSku_(catalog, r.cells[2], b.id);
      if (known && known.name) b.sheet.getRange(r.row, 4).setValue(text_(known.name));
    });
  });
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
    if (req.action === 'move') return move_(req);
    return fail_('ACTION', 'Yêu cầu không hợp lệ.');
  } catch (err) {
    return fail_('SERVER', 'Lỗi máy chủ: ' + err.message);
  }
}

function withLock_(work) {
  // Khóa để hai người ghi cùng lúc không đè lên nhau.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail_('BUSY', 'Có người khác đang lưu. Hãy thử lại sau vài giây.');
  try { return work(); } finally { lock.releaseLock(); }
}

function now_() { return Utilities.formatDate(new Date(), TIME_ZONE, 'dd/MM/yyyy HH:mm'); }

function serialList_(list) {
  return (Array.isArray(list) ? list : []).map(function (s) { return clean_(s).toUpperCase(); });
}

/** Lưu serial mới. Mỗi nhóm là một SKU: {sku, name, quantity, serials}. */
function save_(req) {
  var batch = clean_(req.batch).toUpperCase();
  var date = clean_(req.date);
  var groups = (Array.isArray(req.groups) ? req.groups : [req]).map(function (g) {
    return { sku: clean_(g.sku).toUpperCase(), name: clean_(g.name), quantity: Number(g.quantity), serials: serialList_(g.serials) };
  });
  if (!batch) return fail_('INPUT', 'Thiếu mã shipment.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail_('INPUT', 'Ngày về không hợp lệ.');
  var seen = {};
  for (var g = 0; g < groups.length; g++) {
    var group = groups[g];
    if (!group.sku) return fail_('INPUT', 'Thiếu mã SKU.');
    if (!group.serials.length || group.quantity !== group.serials.length) {
      return fail_('QUANTITY', group.sku + ': khai báo ' + group.quantity + ' nhưng nhận được ' + group.serials.length + ' serial. Chưa lưu.');
    }
    for (var i = 0; i < group.serials.length; i++) {
      var s = group.serials[i];
      if (!/^[A-Z0-9][A-Z0-9\-\/.]{3,39}$/.test(s)) return fail_('INPUT', 'Serial không hợp lệ: ' + s);
      if (seen['$' + s]) return fail_('DUPLICATE', 'Serial bị lặp: ' + s);
      seen['$' + s] = true;
    }
  }

  return withLock_(function () {
    var brands = readBrands_(openFile_());
    var brand = req.sheetId == null ? brands[0] : brands.filter(function (b) { return b.id === Number(req.sheetId); })[0];
    if (!brand) return fail_('SHEET', 'Không tìm thấy trang tính của hãng này. Hãy tải lại trang rồi chọn lại hãng.');
    if (!brand.col.location) return fail_('SETUP', 'Trang ' + brand.name + ' chưa có cột Location. Hãy chạy hàm caiDat trong Apps Script.');
    // Kiểm tra trùng trên mọi hãng để bắt được trường hợp lưu nhầm hãng.
    var duplicates = [];
    brands.forEach(function (b) {
      b.rows.forEach(function (r) { if (seen['$' + r.serial]) duplicates.push({ serial: r.serial, batch: r.cells[0], brand: b.name }); });
    });
    if (duplicates.length) {
      return json_({ ok: false, code: 'DUPLICATE', message: duplicates.length + ' serial đã có trong Google Sheet (' + duplicates[0].brand + ', ' + duplicates[0].batch + '). Chưa lưu.', duplicates: duplicates });
    }

    var catalog = readCatalog_(brands);
    var now = now_();
    var values = [], places = [];
    groups.forEach(function (group) {
      var known = findSku_(catalog, group.sku, brand.id);
      var sku = known ? known.sku : group.sku;
      var name = known && known.name ? known.name : group.name;
      group.serials.forEach(function (serial) {
        values.push([text_(batch), date, text_(sku), text_(name), group.quantity, serial, now]);
        places.push([HOME_LOCATION]);
      });
    });
    // Tìm dòng cuối theo cột serial, vì danh sách SKU và dealer bên phải có thể dài hơn dữ liệu.
    var sheet = brand.sheet, start = brand.lastRow + 1;
    var missing = start + values.length - 1 - sheet.getMaxRows();
    if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
    var range = sheet.getRange(start, 1, values.length, HEADERS.length);
    range.setNumberFormat('@'); // Dạng văn bản: serial kiểu 2320E12 không bị đổi thành số.
    range.setValues(values);
    sheet.getRange(start, brand.col.location, places.length, 1).setNumberFormat('@').setValues(places);
    var learned = learnUpc_(brands, catalog, req.learn, brand.id);
    SpreadsheetApp.flush();
    return json_({ ok: true, saved: values.length, brand: brand.name, learned: learned });
  });
}

/** Ghi nhớ mã UPC cạnh SKU trong bảng Data SKU. Không bao giờ đổi một UPC đã ghi nhớ. */
function learnUpc_(brands, catalog, pairs, brandId) {
  var learned = [];
  (Array.isArray(pairs) ? pairs : []).forEach(function (pair) {
    var upc = upc_(pair.upc);
    var item = findSku_(catalog, clean_(pair.sku).toUpperCase(), brandId);
    if (!/^\d{8,14}$/.test(upc) || !item) return;
    if (catalog.some(function (c) { return c.upcs.indexOf(upc) >= 0; })) return;
    var brand = brands.filter(function (b) { return b.id === item.brandId; })[0];
    if (!brand.col.upc) return;
    item.upcs.push(upc);
    brand.sheet.getRange(item.row, brand.col.upc).setNumberFormat('@').setValue(item.upcs.join(', '));
    learned.push({ upc: upc, sku: item.sku });
  });
  return learned;
}

/** Chuyển Location của các serial đã có sang một dealer. Sai một mã là không đổi mã nào. */
function move_(req) {
  var wanted = clean_(req.dealer);
  var items = (Array.isArray(req.items) ? req.items : []).map(function (i) { return { serial: clean_(i.serial).toUpperCase(), from: clean_(i.from) }; });
  if (!items.length) return fail_('INPUT', 'Chưa có serial nào để cập nhật.');
  return withLock_(function () {
    var brands = readBrands_(openFile_());
    var dealer = readDealers_(brands).filter(function (d) { return d.toUpperCase() === wanted.toUpperCase(); })[0];
    if (!dealer) return fail_('DEALER', 'Mã dealer "' + wanted + '" không có trong cột Mã Dealer.');
    var index = {};
    brands.forEach(function (b) {
      b.rows.forEach(function (r) { (index['$' + r.serial] = index['$' + r.serial] || []).push({ brand: b, row: r }); });
    });
    var targets = [];
    for (var i = 0; i < items.length; i++) {
      var found = index['$' + items[i].serial];
      if (!found) return fail_('MISSING', 'Serial ' + items[i].serial + ' không còn trong Google Sheet. Chưa đổi mã nào.');
      for (var k = 0; k < found.length; k++) {
        var current = found[k].row.location || HOME_LOCATION;
        if (current.toUpperCase() !== items[i].from.toUpperCase()) {
          return fail_('CHANGED', 'Serial ' + items[i].serial + ' vừa được đổi sang ' + current + '. Chưa đổi mã nào, hãy kiểm tra lại.');
        }
        if (!found[k].brand.col.location || !found[k].brand.col.changed) return fail_('SETUP', 'Trang ' + found[k].brand.name + ' thiếu cột Location hoặc Ngày sửa đổi. Hãy chạy hàm caiDat.');
        targets.push(found[k]);
      }
    }
    var now = now_();
    targets.forEach(function (t) {
      t.brand.sheet.getRange(t.row.row, t.brand.col.location).setNumberFormat('@').setValue(text_(dealer));
      t.brand.sheet.getRange(t.row.row, t.brand.col.changed).setNumberFormat('@').setValue(now);
    });
    SpreadsheetApp.flush();
    return json_({ ok: true, moved: items.length, dealer: dealer, changed: now });
  });
}

function openFile_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

/** Các trang tính hãng, theo thứ tự tab. Trang không có cột "Serial Number" đúng chỗ thì bỏ qua. */
function readBrands_(file) {
  return file.getSheets().map(function (sheet) {
    var values = sheet.getDataRange().getDisplayValues();
    var header = values[0].map(function (h) { return String(h).trim(); });
    if (header[COL_SERIAL - 1] !== HEADERS[COL_SERIAL - 1]) return null;
    var col = {};
    Object.keys(EXTRA).forEach(function (key) { col[key] = header.indexOf(EXTRA[key][0]) + 1; });
    var brand = { id: sheet.getSheetId(), name: sheet.getName(), sheet: sheet, col: col, values: values, rows: [], lastRow: 1 };
    for (var i = 1; i < values.length; i++) {
      var cells = values[i].slice(0, HEADERS.length);
      if (cells.some(function (c) { return c; })) brand.lastRow = i + 1;
      var serial = String(cells[COL_SERIAL - 1]).trim().toUpperCase();
      if (!serial) continue;
      brand.rows.push({ row: i + 1, serial: serial, cells: cells, location: cell_(values[i], col.location), changed: cell_(values[i], col.changed) });
    }
    return brand;
  }).filter(function (b) { return b; });
}

function cell_(values, col) { return col ? String(values[col - 1] || '').trim() : ''; }

function upc_(v) { return String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+/, ''); }

/** Bảng SKU và tên mặc định của mọi hãng. */
function readCatalog_(brands) {
  var list = [];
  brands.forEach(function (b) {
    if (!b.col.dataSku) return;
    for (var i = 1; i < b.values.length; i++) {
      var sku = cell_(b.values[i], b.col.dataSku).toUpperCase();
      if (!sku) continue;
      list.push({ sku: sku, name: cell_(b.values[i], b.col.dataName), brandId: b.id, row: i + 1,
        upcs: cell_(b.values[i], b.col.upc).split(/[,;\s]+/).map(upc_).filter(function (u) { return u; }) });
    }
  });
  return list;
}

/** Nhãn ghi MOSC0033, danh sách ghi F15-MOSC0033: coi là một, ưu tiên khớp y hệt và cùng hãng. */
function findSku_(catalog, sku, brandId) {
  sku = String(sku || '').trim().toUpperCase();
  if (!sku) return null;
  var exact = catalog.filter(function (c) { return c.sku === sku; });
  var hits = exact.length ? exact : catalog.filter(function (c) { return c.sku.slice(-sku.length - 1) === '-' + sku; });
  return hits.filter(function (c) { return c.brandId === brandId; })[0] || hits[0] || null;
}

function readDealers_(brands) {
  var seen = {}, list = [];
  brands.forEach(function (b) {
    for (var i = 1; b.col.dealer && i < b.values.length; i++) {
      var code = cell_(b.values[i], b.col.dealer);
      if (code && !seen['$' + code.toUpperCase()]) { seen['$' + code.toUpperCase()] = true; list.push(code); }
    }
  });
  return list;
}

function list_() {
  var brands = readBrands_(openFile_());
  var rows = [];
  brands.forEach(function (b) { b.rows.forEach(function (r) { rows.push(r.cells.concat(b.id, r.location || HOME_LOCATION, r.changed)); }); });
  return json_({
    ok: true, home: HOME_LOCATION, rows: rows, dealers: readDealers_(brands),
    sheets: brands.map(function (b) { return { id: b.id, name: b.name }; }),
    catalog: readCatalog_(brands).map(function (c) { return { sku: c.sku, name: c.name, brandId: c.brandId, upcs: c.upcs }; })
  });
}

function clean_(v) { return String(v == null ? '' : v).trim().slice(0, 200); }

/** Không cho nội dung người dùng nhập biến thành công thức. */
function text_(v) { return /^[=+\-@']/.test(v) ? "'" + v : v; }

function fail_(code, message) { return json_({ ok: false, code: code, message: message }); }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
