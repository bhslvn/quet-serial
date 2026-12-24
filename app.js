(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const CFG = window.APP_CONFIG || {};
  const SERIAL_RE = new RegExp(CFG.SERIAL_PATTERN);
  const SKU_RE = new RegExp(CFG.SKU_PATTERN);
  const MANUAL_RE = /^[A-Z0-9][A-Z0-9\-/.]{3,39}$/;

  function el(tag, props, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids.filter((k) => k != null));
    return n;
  }
  const setMsg = (node, text, kind = "") => { node.textContent = text; node.className = "msg " + kind; };
  const viDate = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : iso;

  /* ---------- Kết nối ---------- */
  const store = {
    get(k) { try { return localStorage.getItem("qs." + k) || ""; } catch { return ""; } },
    set(k, v) { try { v ? localStorage.setItem("qs." + k, v) : localStorage.removeItem("qs." + k); } catch { /* chế độ riêng tư */ } },
  };
  const conn = { url: CFG.API_URL || store.get("url"), password: store.get("password"), on: false };
  let rows = [];   // dữ liệu đã có trong Sheet
  let brands = []; // mỗi hãng là một trang tính: {id, name}

  class ApiError extends Error { constructor(code, message, data) { super(message); this.code = code; this.data = data; } }

  async function api(action, payload, c = conn) {
    let data;
    try {
      // Không đặt Content-Type: trình duyệt gửi text/plain, Apps Script nhận được mà không cần CORS preflight.
      const res = await fetch(c.url, { method: "POST", body: JSON.stringify({ action, password: c.password, ...payload }) });
      data = await res.json();
    } catch {
      throw new ApiError("NETWORK", "Không gọi được Apps Script. Kiểm tra mạng, link /exec, và quyền truy cập khi triển khai là “Bất kỳ ai”.");
    }
    if (!data.ok) throw new ApiError(data.code, data.message, data);
    return data;
  }
  const toRow = (r) => ({ batch: r[0], date: r[1], sku: r[2], name: r[3], qty: r[4], serial: String(r[5]).trim().toUpperCase(), time: r[6], brandId: String(r[7] ?? "") });
  const brandName = (id) => (brands.find((b) => b.id === String(id)) || {}).name || "";
  async function loadRows(c) {
    const data = await api("list", {}, c);
    rows = data.rows.map(toRow);
    brands = (data.sheets || []).map((s) => ({ id: String(s.id), name: s.name }));
    fillBrands();
    $("batchList").replaceChildren(...[...new Set(rows.map((r) => r.batch))].reverse().map((b) => el("option", { value: b })));
    setConn(true);
    renderPhotos();
    renderScan();
    renderLookup();
  }
  /** Nạp danh sách hãng, giữ hãng đang chọn. Mặc định là trang tính đầu tiên. */
  function fillBrands() {
    const pick = $("fBrand").value, look = $("lookBrand").value;
    const options = () => brands.map((b) => el("option", { value: b.id, textContent: b.name }));
    if (brands.length) $("fBrand").replaceChildren(...options());
    $("fBrand").disabled = !brands.length;
    $("lookBrand").replaceChildren(el("option", { value: "", textContent: "Tất cả hãng" }), ...options());
    if (brands.some((b) => b.id === pick)) $("fBrand").value = pick;
    if (brands.some((b) => b.id === look)) $("lookBrand").value = look;
  }
  function setConn(on) {
    conn.on = on;
    $("connBtn").classList.toggle("on", on);
    $("connBtn").lastElementChild.textContent = on ? "Đã kết nối" : "Chưa kết nối";
  }
  function openConn(msg = "") {
    $("cUrl").value = conn.url;
    $("cUrlRow").hidden = !!CFG.API_URL; // Link đã có trong config.js thì chỉ hỏi mật khẩu
    $("cPass").value = "";
    $("cLogout").hidden = !conn.password;
    setMsg($("connMsg"), msg, msg ? "bad" : "");
    if (!$("connDlg").open) $("connDlg").showModal();
    $(conn.url ? "cPass" : "cUrl").focus();
  }
  $("connBtn").onclick = () => openConn();
  $("cClose").onclick = () => $("connDlg").close();
  $("cLogout").onclick = () => {
    store.set("password", "");
    conn.password = ""; rows = []; $("fBrand").disabled = true;
    setConn(false); renderPhotos(); renderScan(); renderLookup();
    $("connDlg").close();
  };
  $("connForm").onsubmit = async (e) => {
    e.preventDefault();
    const next = { url: $("cUrl").value.trim(), password: $("cPass").value };
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(next.url)) {
      return setMsg($("connMsg"), "Link phải bắt đầu bằng https://script.google.com và kết thúc bằng /exec.", "bad");
    }
    $("cSubmit").disabled = true;
    setMsg($("connMsg"), "Đang kết nối…");
    try {
      await loadRows(next);
      Object.assign(conn, next);
      store.set("url", next.url); store.set("password", next.password);
      $("connDlg").close();
    } catch (err) {
      setMsg($("connMsg"), err.message, "bad");
    } finally { $("cSubmit").disabled = false; }
  };

  /* ---------- Quét ---------- */
  let photos = [];         // {id, name, url, status, error, width, height, codes}
  let manual = [];         // serial thêm tay
  let removed = new Set(); // serial người dùng đã xóa khỏi danh sách
  let nextId = 1, saving = false, skuTouched = false, nameTouched = false;
  let queue = Promise.resolve();

  const tokens = (text) => text.toUpperCase().split(/[\s,;|]+/).filter(Boolean);
  const serialsOf = (code) => tokens(code.text).filter((t) => SERIAL_RE.test(t));

  /** Số serial trong mã QR của một ảnh: nhãn ghi trọn danh sách trong QR nên đây là số lượng chuẩn. */
  const qrCount = (p) => new Set((p.codes || []).filter((c) => c.matrix).flatMap(serialsOf)).size;

  const barCount = (p) => new Set((p.codes || []).flatMap(serialsOf)).size;
  const usualCount = () => Math.max(0, ...photos.map(qrCount));

  function collect() {
    const list = new Map(), others = new Map(), skus = new Set(), warnings = [];
    const noQr = photos.filter((p) => p.status === "done" && p.codes.some((c) => serialsOf(c).length) && qrCount(p) < 2);
    const usual = usualCount();
    for (const p of noQr) {
      const n = barCount(p);
      warnings.push(n < usual
        ? `${p.name}: chỉ đọc được ${n} serial, trong khi ảnh khác có ${usual}. Có thể thiếu ${usual - n}, nên chụp lại hoặc gõ thêm.`
        : `${p.name}: không đọc được mã QR “SERIAL”, đếm được ${n} serial từ mã vạch. Hãy đếm lại với nhãn.`);
    }
    for (const p of photos) {
      const qr = new Set(), bar = new Set();
      for (const c of p.codes || []) {
        const found = serialsOf(c);
        found.forEach((s) => (c.matrix ? qr : bar).add(s));
        for (const t of tokens(c.text)) if (SKU_RE.test(t)) skus.add(t);
        if (!found.length && !tokens(c.text).every((t) => SKU_RE.test(t))) others.set(c.text, c.format);
      }
      const extra = qr.size > 1 ? [...bar].filter((s) => !qr.has(s)) : [];
      if (extra.length) warnings.push(`${p.name}: mã vạch ${extra.join(", ")} không có trong mã QR. Hãy đối chiếu với nhãn.`);
      for (const s of new Set([...qr, ...bar])) {
        if (removed.has(s)) continue;
        const item = list.get(s) || { serial: s, from: new Set(), photos: 0 };
        if (qr.has(s)) item.from.add("QR");
        if (bar.has(s)) item.from.add("mã vạch");
        item.photos++;
        list.set(s, item);
      }
    }
    for (const s of manual) {
      const item = list.get(s) || { serial: s, from: new Set(), photos: 0 };
      item.from.add("nhập tay");
      list.set(s, item);
    }
    const repeated = [...list.values()].filter((i) => i.photos > 1).length;
    if (repeated) warnings.push(`${repeated} serial xuất hiện ở nhiều ảnh, chỉ tính một lần. Có thể một thùng bị chụp hai lần.`);
    const dropped = new Set(photos.flatMap((p) => (p.codes || []).flatMap(serialsOf)).filter((s) => removed.has(s))).size;
    if (dropped) warnings.push(`Bạn đã xóa ${dropped} serial có trên nhãn khỏi danh sách.`);
    const sku = $("fSku").value.trim().toUpperCase();
    if (skus.size === 1 && sku && !skus.has(sku)) warnings.push(`Nhãn ghi SKU ${[...skus][0]} nhưng bạn đang khai ${sku}.`);
    const inSheet = new Map(rows.map((r) => [r.serial, r]));
    const items = [...list.values()].map((i) => ({ ...i, dup: inSheet.get(i.serial) }));
    return { items, others, skus, warnings };
  }

  function renderPhotos() {
    $("photoList").replaceChildren(...photos.map((p) => {
      let status = p.status === "wait" ? "Đang đọc mã…" : p.error, kind = p.status === "error" ? "bad" : "";
      if (p.status === "done") {
        const found = [...new Set(p.codes.flatMap(serialsOf))];
        const saved = found.filter((s) => rows.some((r) => r.serial === s)).length;
        status = found.length ? `${found.length} serial` : "Không đọc được serial";
        if (!found.length) kind = "bad";
        else if (saved) { status += `, ${saved} đã có trong Sheet`; kind = "bad"; }
        else if (qrCount(p) < 2) { status += found.length < usualCount() ? `, có thể thiếu ${usualCount() - found.length}` : ", thiếu mã QR"; kind = "warn"; }
      }
      const pic = el("div", { className: "pic" });
      if (p.status !== "error") pic.append(el("img", { src: p.url, alt: "Ảnh nhãn " + p.name }));
      if (p.codes) {
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", `0 0 ${p.width} ${p.height}`);
        for (const c of p.codes) {
          const poly = document.createElementNS(NS, "polygon");
          poly.setAttribute("points", c.points.map((q) => q.join(",")).join(" "));
          if (!serialsOf(c).length) poly.setAttribute("class", "other");
          svg.append(poly);
        }
        pic.append(svg);
      }
      const del = el("button", { type: "button", className: "x", textContent: "Bỏ ảnh", onclick() {
        URL.revokeObjectURL(p.url);
        photos = photos.filter((q) => q !== p);
        if (!skuTouched && !collect().skus.size) { $("fSku").value = ""; fillName(); }
        renderPhotos(); renderScan();
      } });
      del.setAttribute("aria-label", "Bỏ ảnh " + p.name);
      return el("article", { className: "photo " + kind }, el("header", {}, el("div", {}, el("b", { textContent: status }), el("span", { textContent: p.name, title: p.name })), del), pic);
    }));
  }

  function renderScan() {
    const { items, others, skus, warnings } = collect();
    const dups = items.filter((i) => i.dup).length;
    const waiting = photos.filter((p) => p.status === "wait").length, busy = waiting > 0;
    const unread = photos.filter((p) => p.status === "error" || (p.status === "done" && !p.codes.some((c) => serialsOf(c).length))).length;
    const n = items.length;

    let kind = "", msg = "Thêm ảnh nhãn để bắt đầu.";
    if (busy) msg = `Đang đọc ảnh ${photos.length - waiting + 1}/${photos.length}…`;
    else if (unread) { kind = "bad"; msg = `${unread} ảnh không đọc được. Bỏ ảnh đó hoặc chụp lại.`; }
    else if (skus.size > 1) { kind = "bad"; msg = `Có nhiều SKU: ${[...skus].join(", ")}. Mỗi lần chỉ lưu một SKU, hãy bỏ bớt ảnh.`; }
    else if (dups) { kind = "bad"; msg = `${dups} serial đã có trong Google Sheet. Bỏ ảnh viền đỏ.`; }
    else if (n) { kind = warnings.length ? "warn" : "ok"; msg = photos.length ? `serial từ ${photos.length} ảnh` : "serial nhập tay"; }
    const ready = kind === "ok" || kind === "warn";
    $("tally").className = "tally " + kind;
    $("tCount").textContent = n;
    $("tMsg").textContent = msg;

    $("warnings").replaceChildren(...warnings.map((w) => el("li", { textContent: w })));
    $("serialList").replaceChildren(...(n ? items.map((i) => {
      const del = el("button", { type: "button", className: "x", textContent: "Xóa", onclick() {
        manual = manual.filter((s) => s !== i.serial);
        removed.add(i.serial);
        renderScan();
      } });
      del.setAttribute("aria-label", "Xóa " + i.serial);
      return el("li", { className: i.dup ? "dup" : "" }, el("code", { textContent: i.serial }),
        el("small", { textContent: i.dup ? `Đã có: ${[brandName(i.dup.brandId), "lô " + i.dup.batch].filter(Boolean).join(", ")}` : [...i.from].join(" + ") }), del);
    }) : [el("li", { className: "empty", textContent: "Serial đọc được sẽ hiện ở đây để bạn rà soát trước khi lưu." })]));

    $("others").hidden = !others.size;
    $("others").firstElementChild.textContent = `${others.size} mã khác trên nhãn, không tính là serial`;
    $("others").lastElementChild.replaceChildren(...[...others].map(([text, format]) =>
      el("li", {}, el("code", { textContent: text }),
        MANUAL_RE.test(text.trim().toUpperCase())
          ? el("button", { type: "button", className: "x", textContent: "Tính là serial", onclick: () => addManual(text) })
          : el("small", { textContent: format }))));

    const filled = $("fBatch").value.trim() && $("fDate").value && $("fSku").value.trim();
    $("saveBtn").disabled = saving || busy || !ready || !filled;
    $("saveBtn").textContent = saving ? "Đang lưu…" : ready && !filled ? "Điền đủ lô hàng, ngày về và SKU để lưu" : ready ? `Lưu ${n} serial vào ${brandName($("fBrand").value) || "Google Sheet"}` : "Lưu vào Google Sheet";
  }

  function addFiles(files) {
    setMsg($("saveMsg"), "");
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      const p = { id: nextId++, name: file.name || "Ảnh dán", url: URL.createObjectURL(file), status: "wait" };
      photos.push(p);
      queue = queue.then(async () => {
        if (!photos.includes(p)) return;
        try {
          const result = await scanImage(file, (codes) => {
            // Có QR là có trọn danh sách. Mất QR thì lấy số serial của các ảnh khác làm mốc.
            if (qrCount({ codes }) > 1) return true;
            const usual = usualCount();
            return usual > 0 && barCount({ codes }) >= usual;
          });
          Object.assign(p, result, { status: "done" });
        } catch (err) {
          Object.assign(p, { status: "error", error: err.message });
        }
        if (!photos.includes(p)) return;
        const { skus } = collect();
        if (skus.size === 1 && !skuTouched) { $("fSku").value = [...skus][0]; fillName(); }
        renderPhotos(); renderScan();
      });
    }
    renderPhotos(); renderScan();
  }
  function addManual(value) {
    const s = value.trim().toUpperCase();
    if (!s) return;
    if (!MANUAL_RE.test(s)) return setMsg($("saveMsg"), `“${s}” không phải serial hợp lệ (chỉ chữ, số và dấu gạch).`, "bad");
    if (collect().items.some((i) => i.serial === s)) return setMsg($("saveMsg"), `${s} đã có trong danh sách.`, "bad");
    setMsg($("saveMsg"), SERIAL_RE.test(s) ? "" : `${s} khác dạng serial thường gặp. Hãy kiểm tra lại với nhãn.`, "bad");
    removed.delete(s);
    manual.push(s);
    renderScan();
  }
  function fillName() {
    if (nameTouched) return;
    const sku = $("fSku").value.trim().toUpperCase();
    const known = rows.findLast((r) => r.sku === sku && r.name);
    $("fName").value = known ? known.name : "";
  }

  for (const id of ["filePick", "fileCam"]) $(id).onchange = (e) => { addFiles([...e.target.files]); e.target.value = ""; };
  // Thả ảnh trượt ra ngoài khung cũng không làm trình duyệt rời trang.
  addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("over"); });
  addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("drop").classList.remove("over"); });
  addEventListener("drop", (e) => { e.preventDefault(); $("drop").classList.remove("over"); if (!$("tab-scan").hidden) addFiles([...e.dataTransfer.files]); });
  addEventListener("paste", (e) => { if (!$("tab-scan").hidden && e.clipboardData.files.length) { e.preventDefault(); addFiles([...e.clipboardData.files]); } });
  addEventListener("beforeunload", (e) => { if (photos.length || manual.length) e.preventDefault(); });

  $("addForm").onsubmit = (e) => { e.preventDefault(); addManual($("fAdd").value); $("fAdd").value = ""; $("fAdd").focus(); };
  $("lotForm").onsubmit = (e) => e.preventDefault();
  $("lotForm").oninput = (e) => {
    if (e.target.id === "fSku") { skuTouched = !!e.target.value; fillName(); }
    if (e.target.id === "fName") nameTouched = !!e.target.value;
    if (e.target.id === "fBatch") {
      const known = rows.findLast((r) => r.batch === e.target.value.trim().toUpperCase());
      if (known && !$("fDate").value) $("fDate").value = known.date;
    }
    renderScan();
  };

  $("saveBtn").onclick = async () => {
    if (!conn.on) return openConn("Hãy kết nối Google Sheet trước khi lưu. Danh sách vừa quét vẫn được giữ.");
    const { items, warnings } = collect();
    if (warnings.length && !confirm("Còn cảnh báo:\n\n" + warnings.join("\n") + "\n\nVẫn lưu?")) return;
    const serials = items.map((i) => i.serial);
    const batch = $("fBatch").value.trim().toUpperCase();
    const sheetId = $("fBrand").value, brand = brandName(sheetId);
    const payload = { sheetId: brands.length ? sheetId : undefined, batch, date: $("fDate").value, sku: $("fSku").value.trim().toUpperCase(), name: $("fName").value.trim(), quantity: serials.length, serials };
    saving = true; $("lotForm").inert = true; renderScan();
    setMsg($("saveMsg"), "");
    let saved = false;
    try {
      await api("save", payload);
      saved = true;
    } catch (err) {
      let text = err.message;
      if (err.code === "AUTH") { setConn(false); openConn(text); }
      if (["DUPLICATE", "NETWORK", "SHEET"].includes(err.code)) {
        // Mất mạng giữa chừng: đọc lại Sheet để biết chắc đã ghi hay chưa.
        try {
          await loadRows();
          if (err.code === "NETWORK") {
            const have = new Set(rows.filter((r) => r.batch === batch && r.brandId === sheetId).map((r) => r.serial));
            saved = serials.every((s) => have.has(s));
            text = "Mất kết nối khi lưu và dữ liệu chưa được ghi. Hãy bấm Lưu lại.";
          }
        } catch { text = "Mất kết nối, chưa rõ đã lưu hay chưa. Cứ bấm Lưu lại, serial đã ghi sẽ không bị ghi trùng."; }
      }
      if (!saved) setMsg($("saveMsg"), text, "bad");
    }
    saving = false; $("lotForm").inert = false;
    if (saved) {
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      photos = []; manual = []; removed = new Set(); skuTouched = nameTouched = false;
      for (const id of ["fSku", "fName"]) $(id).value = "";
      renderPhotos();
      setMsg($("saveMsg"), `Đã lưu ${serials.length} serial của ${payload.sku} vào ${brand}, lô ${batch}.`, "ok");
      loadRows().catch(() => {});
    }
    renderScan();
  };

  /* ---------- Tra cứu ---------- */
  let selBatch = "", selSku = "", shown = [];
  const groupBy = (list, key) => list.reduce((m, r) => (m.has(r[key]) ? m.get(r[key]).push(r) : m.set(r[key], [r]), m), new Map());

  function highlight(text, q) {
    const i = q ? text.toUpperCase().indexOf(q) : -1;
    return i < 0 ? [text] : [text.slice(0, i), el("mark", { textContent: text.slice(i, i + q.length) }), text.slice(i + q.length)];
  }
  function pickList(node, groups, selected, sub, onpick, q, empty) {
    node.replaceChildren(...(groups.size ? [...groups].map(([key, list]) => {
      const b = el("button", { type: "button", onclick: () => onpick(key) },
        el("span", {}, el("b", {}, ...highlight(key, q)), el("small", { textContent: sub(list) })), el("em", { textContent: list.length }));
      b.setAttribute("aria-pressed", key === selected);
      return el("li", {}, b);
    }) : [el("li", {}, el("p", { textContent: empty }))]));
  }
  function renderLookup() {
    const q = $("search").value.trim().toUpperCase();
    const brandId = $("lookBrand").value;
    const inBrand = brandId ? rows.filter((r) => r.brandId === brandId) : rows;
    const hit = q ? inBrand.filter((r) => [r.serial, r.sku, r.name, r.batch].some((v) => v.toUpperCase().includes(q))) : inBrand;
    const batches = new Map([...groupBy(hit, "batch")].sort((a, b) => (b[1][0].date + b[0]).localeCompare(a[1][0].date + a[0])));
    if (!batches.has(selBatch)) selBatch = q && batches.size ? [...batches.keys()][0] : "";
    const skus = groupBy(batches.get(selBatch) || [], "sku");
    if (!skus.has(selSku)) selSku = q && skus.size ? [...skus.keys()][0] : "";
    shown = skus.get(selSku) || [];

    pickList($("colBatch"), batches, selBatch, (l) => "Về " + [...new Set(l.map((r) => viDate(r.date)))].join(", "), (k) => { selBatch = k; selSku = ""; renderLookup(); }, q, "Không có lô hàng nào.");
    pickList($("colSku"), skus, selSku, (l) => [...new Set(l.map((r) => brandName(r.brandId)))].concat(l[0].name).filter(Boolean).join(" · "), (k) => { selSku = k; renderLookup(); }, q, "Chọn một lô hàng.");
    $("serialRows").replaceChildren(...(shown.length ? shown.map((r, i) => el("tr", {}, el("td", { textContent: i + 1 }), el("td", {}, el("code", {}, ...highlight(r.serial, q))), el("td", { textContent: r.time })))
      : [el("tr", {}, el("td", { colSpan: 3, textContent: "Chọn một SKU." }))]));
    $("copyBtn").disabled = $("csvBtn").disabled = !shown.length;
    setMsg($("lookMsg"), !conn.on ? "Chưa kết nối Google Sheet. Bấm “Chưa kết nối” ở góc trên để đăng nhập."
      : q && !hit.length ? `Không tìm thấy “${$("search").value.trim()}”.` : q ? `${hit.length} serial khớp.` : "");
  }
  $("search").oninput = $("lookBrand").onchange = renderLookup;
  $("reloadBtn").onclick = async () => {
    if (!conn.on) return openConn();
    $("reloadBtn").disabled = true;
    try { await loadRows(); } catch (err) { setMsg($("lookMsg"), err.message, "bad"); }
    $("reloadBtn").disabled = false;
  };
  $("copyBtn").onclick = async () => {
    try { await navigator.clipboard.writeText(shown.map((r) => r.serial).join("\n")); $("copyBtn").textContent = `Đã chép ${shown.length} serial`; }
    catch { $("copyBtn").textContent = "Không chép được"; }
    setTimeout(() => { $("copyBtn").textContent = "Sao chép"; }, 1800);
  };
  $("csvBtn").onclick = () => {
    const cell = (v) => { v = String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
    const lines = [["Hãng", "Mã lô hàng", "Ngày về", "Mã SKU", "Tên sản phẩm", "Số lượng lô", "Serial Number", "Thời gian quét"],
      ...shown.map((r) => [brandName(r.brandId), r.batch, r.date, r.sku, r.name, r.qty, r.serial, r.time])];
    const url = URL.createObjectURL(new Blob(["\ufeff" + lines.map((l) => l.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
    el("a", { href: url, download: `${selBatch}_${selSku}.csv`.replace(/[^\w.-]+/g, "_") }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  /* ---------- Chung ---------- */
  document.querySelectorAll("[data-tab]").forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll("[data-tab]").forEach((o) => {
        o === b ? o.setAttribute("aria-current", "page") : o.removeAttribute("aria-current");
        $("tab-" + o.dataset.tab).hidden = o !== b;
      });
    };
  });
  renderScan(); renderLookup();
  if (conn.url && conn.password) loadRows().catch((err) => { if (err.code === "AUTH") openConn(err.message); else setMsg($("lookMsg"), err.message, "bad"); });
  else if (conn.url) openConn();
})();
