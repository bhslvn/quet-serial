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
  let catalog = []; // cột Data SKU: {sku, name, brandId, upcs}
  let dealers = []; // cột Mã Dealer
  let home = "Sweelee";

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
  /** Nhãn ghi MOSC0033, danh sách ghi F15-MOSC0033: coi là một. Ưu tiên khớp y hệt, rồi cùng hãng. */
  function findSku(value, brandId = $("fBrand").value) {
    const sku = String(value || "").trim().toUpperCase();
    if (!sku) return undefined;
    const exact = catalog.filter((c) => c.sku === sku);
    const hits = exact.length ? exact : catalog.filter((c) => c.sku.endsWith("-" + sku));
    return hits.find((c) => c.brandId === brandId) || hits[0];
  }
  const canonical = (sku, brandId) => (findSku(sku, brandId) || { sku: String(sku || "").trim().toUpperCase() }).sku;
  const toRow = (r) => {
    const brandId = String(r[7] ?? ""), sku = canonical(r[2], brandId);
    return { batch: r[0], date: r[1], sku, name: r[3] || (findSku(sku, brandId) || {}).name || "", qty: r[4], serial: String(r[5]).trim().toUpperCase(), time: r[6], brandId, location: r[8] || home, changed: r[9] || "" };
  };
  const brandName = (id) => (brands.find((b) => b.id === String(id)) || {}).name || "";
  async function loadRows(c) {
    const data = await api("list", {}, c);
    home = data.home || home;
    dealers = data.dealers || [];
    catalog = (data.catalog || []).map((c) => ({ ...c, brandId: String(c.brandId) }));
    rows = data.rows.map(toRow);
    $("skuList").replaceChildren(...catalog.map((c) => el("option", { value: c.sku, label: c.name })));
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
    conn.password = ""; rows = []; catalog = []; dealers = []; $("fBrand").disabled = true;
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
  let photos = [];           // {id, name, url, status, error, width, height, codes}
  let manual = [];           // serial thêm tay
  let removed = new Set();   // serial người dùng đã xóa khỏi danh sách
  let handled = new Set();   // serial đã có trong Sheet mà người dùng đã xử lý xong
  let skuEdits = new Map();  // SKU đọc được -> SKU người dùng sửa ("" là chưa rõ SKU)
  let moved = new Map();     // serial -> SKU người dùng chọn lại
  let names = new Map();     // SKU chưa có trong Data SKU -> tên gõ tay
  let nextId = 1, saving = false;
  let queue = Promise.resolve();

  const tokens = (text) => text.toUpperCase().split(/[\s,;|]+/).filter(Boolean);
  const skuOfToken = (t) => (findSku(t) ? canonical(t) : SKU_RE.test(t) ? t : "");
  const serialsOf = (code) => tokens(code.text).filter((t) => SERIAL_RE.test(t) && !findSku(t));
  const upcOf = (code) => (/^(EAN|UPC)/.test(code.format) && code.text.length >= 12 ? code.text.replace(/\D/g, "").replace(/^0+/, "") : "");
  const skuOfUpc = (upc) => (catalog.find((c) => c.upcs.includes(upc)) || {}).sku || "";

  /** Số serial trong mã QR của một ảnh: nhãn ghi trọn danh sách trong QR nên đây là số lượng chuẩn. */
  const qrCount = (p) => new Set((p.codes || []).filter((c) => c.matrix).flatMap(serialsOf)).size;
  const barCount = (p) => new Set((p.codes || []).flatMap(serialsOf)).size;
  const usualCount = () => Math.max(0, ...photos.map(qrCount));

  /** Đọc một ảnh ra serial kèm SKU. Ảnh có nhiều nhãn khác SKU: serial đi với mã SKU nằm gần nó nhất. */
  function analyze(p) {
    const codes = p.codes || [], tags = [];
    for (const c of codes) for (const t of tokens(c.text)) { const sku = skuOfToken(t); if (sku) tags.push({ sku, c }); }
    const upcs = [...new Set(codes.map(upcOf).filter(Boolean))];
    const fromLabel = tags.length > 0;
    if (!fromLabel) for (const c of codes) { const sku = skuOfUpc(upcOf(c)); if (sku) tags.push({ sku, c }); }
    const skus = [...new Set(tags.map((t) => t.sku))];
    const center = (c) => [0, 1].map((k) => c.points.reduce((sum, q) => sum + q[k], 0) / c.points.length);
    const nearest = (c) => {
      if (skus.length < 2) return skus[0] || "";
      const [x, y] = center(c), far = (t) => { const [a, b] = center(t.c); return Math.hypot(a - x, b - y); };
      const ranked = skus.map((sku) => [Math.min(...tags.filter((t) => t.sku === sku).map(far)), sku]).sort((a, b) => a[0] - b[0]);
      return ranked[1][0] > ranked[0][0] * 1.6 ? ranked[0][1] : null; // Không đủ chắc thì để người dùng chọn
    };
    const serials = new Map();
    // Mã QR chứa cả danh sách nên xét trước, mã vạch từng dòng chỉ bổ sung.
    for (const c of [...codes].sort((a, b) => b.matrix - a.matrix)) {
      for (const s of serialsOf(c)) {
        const item = serials.get(s) || { sku: nearest(c), qr: false, bar: false };
        item[c.matrix ? "qr" : "bar"] = true;
        serials.set(s, item);
      }
    }
    return { serials, skus, upcs, fromLabel };
  }

  function collect() {
    const list = new Map(), others = new Map(), warnings = [];
    const usual = usualCount();
    for (const p of photos) {
      if (p.status !== "done") continue;
      const info = analyze(p), n = info.serials.size;
      if (n && qrCount(p) < 2) {
        warnings.push(n < usual
          ? `${p.name}: chỉ đọc được ${n} serial, trong khi ảnh khác có ${usual}. Có thể thiếu ${usual - n}, nên chụp lại hoặc gõ thêm.`
          : `${p.name}: không đọc được mã QR “SERIAL”, đếm được ${n} serial từ mã vạch. Hãy đếm lại với nhãn.`);
      }
      if (info.skus.length > 1) warnings.push(`${p.name}: có ${info.skus.length} SKU trong một ảnh (${info.skus.join(", ")}). Hãy kiểm tra từng serial nằm đúng nhóm SKU.`);
      if (info.fromLabel && info.skus.length === 1) {
        for (const u of info.upcs) if (skuOfUpc(u) && skuOfUpc(u) !== info.skus[0]) warnings.push(`${p.name}: nhãn ghi SKU ${info.skus[0]}, nhưng mã UPC ${u} đã ghi nhớ là ${skuOfUpc(u)}. Hãy kiểm tra lại.`);
      }
      for (const c of p.codes) {
        if (!serialsOf(c).length && !tokens(c.text).every(skuOfToken) && !skuOfUpc(upcOf(c))) others.set(c.text, c.format);
      }
      const extra = qrCount(p) > 1 && info.skus.length < 2 ? [...info.serials].filter(([, v]) => !v.qr).map(([s]) => s) : [];
      if (extra.length) warnings.push(`${p.name}: mã vạch ${extra.join(", ")} không có trong mã QR. Hãy đối chiếu với nhãn.`);
      for (const [s, v] of info.serials) {
        if (removed.has(s) || handled.has(s)) continue;
        const item = list.get(s) || { serial: s, from: new Set(), photos: 0, label: "" };
        if (v.qr) item.from.add("QR");
        if (v.bar) item.from.add("mã vạch");
        item.label = item.label || v.sku || "";
        if (v.sku === null) item.unsure = true;
        item.photos++;
        list.set(s, item);
      }
    }
    for (const s of manual) {
      if (handled.has(s)) continue;
      const item = list.get(s) || { serial: s, from: new Set(), photos: 0, label: "" };
      item.from.add("nhập tay");
      list.set(s, item);
    }
    const repeated = [...list.values()].filter((i) => i.photos > 1).length;
    if (repeated) warnings.push(`${repeated} serial xuất hiện ở nhiều ảnh, chỉ tính một lần. Có thể một thùng bị chụp hai lần.`);
    const dropped = new Set(photos.flatMap((p) => (p.codes || []).flatMap(serialsOf)).filter((s) => removed.has(s))).size;
    if (dropped) warnings.push(`Bạn đã xóa ${dropped} serial có trên nhãn khỏi danh sách.`);

    const inSheet = new Map(rows.map((r) => [r.serial, r]));
    // Serial không rõ SKU đi theo SKU duy nhất đọc được ở các ảnh khác, nếu chỉ có một.
    const known = new Set([...list.values()].filter((i) => !inSheet.has(i.serial)).map((i) => i.label).filter(Boolean));
    const only = known.size === 1 ? [...known][0] : "";
    const fresh = [], existing = [];
    for (const item of list.values()) {
      const row = inSheet.get(item.serial);
      if (row) { existing.push({ ...item, row }); continue; }
      const base = item.label || (item.unsure ? "" : only);
      fresh.push({ ...item, base, guessed: !item.label && !!base, sku: moved.get(item.serial) ?? skuEdits.get(base) ?? base });
    }
    const groups = new Map();
    for (const item of fresh) groups.has(item.sku) ? groups.get(item.sku).push(item) : groups.set(item.sku, [item]);
    for (const [sku, items] of groups) {
      const wrong = items.filter((i) => i.label && i.label !== sku);
      if (sku && wrong.length) warnings.push(`${wrong.length} serial có nhãn ghi SKU ${[...new Set(wrong.map((i) => i.label))].join(", ")} nhưng bạn đang khai ${sku}.`);
      const guess = items.filter((i) => i.guessed).length;
      if (guess && !moved.size) warnings.push(`${guess} serial không đọc được SKU trên nhãn, tạm xếp vào ${sku}. Hãy kiểm tra lại.`);
    }
    return { fresh, existing, groups, others, warnings };
  }

  const nameOf = (sku) => (findSku(sku) || {}).name || names.get(sku) || (rows.findLast((r) => r.sku === sku && r.name) || {}).name || "";

  function renderPhotos() {
    const inSheet = new Set(rows.map((r) => r.serial));
    $("photoList").replaceChildren(...photos.map((p) => {
      let status = p.status === "wait" ? "Đang đọc mã…" : p.error, kind = p.status === "error" ? "bad" : "", skus = "";
      if (p.status === "done") {
        const info = analyze(p), n = info.serials.size;
        const old = [...info.serials.keys()].filter((s) => inSheet.has(s)).length;
        skus = info.skus.join(", ");
        status = n ? `${n} serial` : "Không đọc được serial";
        if (!n) kind = "bad";
        else if (old) { status += old === n ? ", đã có trong Sheet" : `, ${old} đã có trong Sheet`; kind = "old"; }
        else if (qrCount(p) < 2) { status += n < usualCount() ? `, có thể thiếu ${usualCount() - n}` : ", thiếu mã QR"; kind = "warn"; }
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
        renderPhotos(); renderScan();
      } });
      del.setAttribute("aria-label", "Bỏ ảnh " + p.name);
      return el("article", { className: "photo " + kind }, el("header", {}, el("div", {}, el("b", { textContent: status }), el("span", { textContent: skus || p.name, title: p.name })), del), pic);
    }));
  }

  function dropButton(serial) {
    const del = el("button", { type: "button", className: "x", textContent: "Xóa", onclick() {
      manual = manual.filter((s) => s !== serial);
      removed.add(serial);
      renderScan();
    } });
    del.setAttribute("aria-label", "Xóa " + serial);
    return del;
  }

  /** Một thẻ cho mỗi SKU: đổi SKU, xem tên sản phẩm, và chuyển serial sang nhóm khác. */
  function groupCard(sku, items, allSkus) {
    const inList = findSku(sku), name = nameOf(sku);
    const skuInput = el("input", { value: sku, placeholder: "Chọn hoặc gõ mã SKU", onchange(e) {
      const next = canonical(e.target.value);
      for (const i of items) moved.has(i.serial) ? moved.set(i.serial, next) : skuEdits.set(i.base, next);
      renderScan();
    } });
    skuInput.setAttribute("list", "skuList");
    skuInput.dataset.key = "sku:" + sku;
    const nameInput = inList && inList.name ? el("p", { className: "pname", textContent: inList.name })
      : el("input", { value: name, placeholder: "Tên sản phẩm", disabled: !sku, onchange(e) { names.set(sku, e.target.value.trim()); renderScan(); } });
    nameInput.dataset.key = "name:" + sku;
    const note = !sku ? "Chưa đọc được SKU trên nhãn. Hãy chọn mã SKU." : inList ? "" : "SKU này chưa có trong cột Data SKU của Google Sheet.";
    return el("section", { className: "group" + (sku ? "" : " need") },
      el("div", { className: "ghead" },
        el("label", {}, "Mã SKU", skuInput),
        el(nameInput.tagName === "P" ? "div" : "label", { className: "gname" }, "Tên sản phẩm", nameInput),
        el("b", { className: "gcount", textContent: items.length })),
      note ? el("p", { className: "gnote", textContent: note }) : null,
      el("ol", { className: "serials" }, ...items.map((i) => {
        const pick = allSkus.length > 1 ? el("select", { title: "Chuyển sang SKU khác", onchange(e) { moved.set(i.serial, e.target.value); renderScan(); } },
          ...allSkus.map((k) => el("option", { value: k, textContent: k || "Chưa rõ SKU", selected: k === sku }))) : null;
        if (pick) pick.setAttribute("aria-label", "SKU của " + i.serial);
        return el("li", {}, el("code", { textContent: i.serial }), pick || el("small", { textContent: [...i.from].join(" + ") }), dropButton(i.serial));
      })));
  }

  function renderScan() {
    const { fresh, existing, groups, others, warnings } = collect();
    const waiting = photos.filter((p) => p.status === "wait").length, busy = waiting > 0;
    const unread = photos.filter((p) => p.status === "error" || (p.status === "done" && !p.codes.some((c) => serialsOf(c).length))).length;
    const n = fresh.length;

    let kind = "", msg = "Thêm ảnh nhãn để bắt đầu.";
    if (busy) msg = `Đang đọc ảnh ${photos.length - waiting + 1}/${photos.length}…`;
    else if (unread) { kind = "bad"; msg = `${unread} ảnh không đọc được. Bỏ ảnh đó hoặc chụp lại.`; }
    else if (n) { kind = warnings.length || groups.has("") ? "warn" : "ok"; msg = `serial mới, ${groups.size} SKU${photos.length ? `, ${photos.length} ảnh` : ""}`; }
    else if (existing.length) msg = "Không có serial mới.";
    $("tally").className = "tally " + kind;
    $("tCount").textContent = n;
    $("tMsg").textContent = msg;
    $("warnings").replaceChildren(...warnings.map((w) => el("li", { textContent: w })));

    // Thông báo serial đã tồn tại
    $("exists").hidden = busy || !existing.length;
    $("existsTitle").textContent = existing.length > 1 ? `${existing.length} mã serial đã tồn tại` : "Mã serial đã tồn tại";
    $("existsList").replaceChildren(...existing.map((i) => el("li", {}, el("code", { textContent: i.serial }),
      el("small", {}, `${i.row.name || i.row.sku} · `, el("b", { textContent: i.row.location })), dropButton(i.serial))));

    // Vẽ lại các nhóm nhưng giữ ô đang gõ dở
    const active = document.activeElement, key = $("groups").contains(active) && active.dataset.key, typed = key && active.value;
    const all = [...new Set([...groups.keys(), ...photos.filter((p) => p.status === "done").flatMap((p) => analyze(p).skus)])];
    $("groups").replaceChildren(...(n ? [...groups].map(([sku, items]) => groupCard(sku, items, all)) : existing.length ? [] : [el("p", { className: "empty", textContent: "Serial đọc được sẽ hiện ở đây, xếp theo từng SKU, để bạn rà soát trước khi lưu." })]));
    const again = key && [...$("groups").querySelectorAll("input")].find((x) => x.dataset.key === key);
    if (again) { again.value = typed; again.focus(); }

    $("others").hidden = !others.size;
    $("others").firstElementChild.textContent = `${others.size} mã khác trên nhãn, không tính là serial`;
    $("others").lastElementChild.replaceChildren(...[...others].map(([text, format]) =>
      el("li", {}, el("code", { textContent: text }),
        MANUAL_RE.test(text.trim().toUpperCase())
          ? el("button", { type: "button", className: "x", textContent: "Tính là serial", onclick: () => addManual(text) })
          : el("small", { textContent: format }))));

    const miss = [!$("fBatch").value.trim() && "mã shipment", !$("fDate").value && "ngày về", groups.has("") && "SKU"].filter(Boolean);
    const ready = !busy && !unread && n > 0;
    $("saveBtn").disabled = saving || !ready || existing.length > 0 || miss.length > 0;
    $("saveBtn").textContent = saving ? "Đang lưu…"
      : ready && existing.length ? "Trả lời thông báo serial đã tồn tại trước khi lưu"
      : ready && miss.length ? `Điền ${miss.join(", ")} để lưu`
      : ready ? `Lưu ${n} serial vào ${brandName($("fBrand").value) || "Google Sheet"}` : "Lưu vào Google Sheet";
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
            // Có QR là có trọn danh sách của một nhãn. Thấy nhiều nhãn trong ảnh thì mỗi nhãn phải có QR riêng.
            const lists = codes.filter((c) => c.matrix && serialsOf(c).length > 1).length;
            const labels = Math.max(1, new Set(codes.flatMap((c) => tokens(c.text)).map(skuOfToken).filter(Boolean)).size, new Set(codes.map(upcOf).filter(Boolean)).size);
            if (lists) return lists >= labels;
            const usual = usualCount();
            return usual > 0 && barCount({ codes }) >= usual;
          });
          Object.assign(p, result, { status: "done" });
        } catch (err) {
          Object.assign(p, { status: "error", error: err.message });
        }
        if (!photos.includes(p)) return;
        renderPhotos(); renderScan();
      });
    }
    renderPhotos(); renderScan();
  }
  function addManual(value) {
    const s = value.trim().toUpperCase();
    if (!s) return;
    if (!MANUAL_RE.test(s)) return setMsg($("saveMsg"), `“${s}” không phải serial hợp lệ (chỉ chữ, số và dấu gạch).`, "bad");
    const { fresh, existing } = collect();
    if ([...fresh, ...existing].some((i) => i.serial === s)) return setMsg($("saveMsg"), `${s} đã có trong danh sách.`, "bad");
    setMsg($("saveMsg"), SERIAL_RE.test(s) ? "" : `${s} khác dạng serial thường gặp. Hãy kiểm tra lại với nhãn.`, "bad");
    removed.delete(s); handled.delete(s);
    if (!manual.includes(s)) manual.push(s);
    renderScan();
  }
  function resetScan() {
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    photos = []; manual = [];
    removed = new Set(); handled = new Set(); skuEdits = new Map(); moved = new Map(); names = new Map();
    renderPhotos();
  }
  /** Đánh dấu đã xử lý các serial cũ. Không còn serial mới nào thì dọn luôn màn hình. */
  function settle(serials) {
    serials.forEach((s) => handled.add(s));
    const { fresh, existing } = collect();
    if (!fresh.length && !existing.length && !photos.some((p) => p.status === "wait")) resetScan();
    renderScan();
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
    if (e.target.id === "fBatch") {
      const known = rows.findLast((r) => r.batch.toUpperCase() === e.target.value.trim().toUpperCase());
      if (known && !$("fDate").value) $("fDate").value = known.date;
    }
    renderScan();
  };

  /** UPC trên nhãn đi với SKU nào, để lần sau nhãn không có mã SKU vẫn nhận ra. Chỉ học từ ảnh rõ ràng: một UPC, một SKU. */
  function upcToLearn(fresh) {
    const skuNow = new Map(fresh.map((i) => [i.serial, i.sku])), found = new Map();
    for (const p of photos) {
      if (p.status !== "done") continue;
      const info = analyze(p), skus = new Set([...info.serials.keys()].map((s) => skuNow.get(s)).filter(Boolean));
      if (info.upcs.length !== 1 || info.skus.length > 1 || skus.size !== 1) continue;
      const [upc] = info.upcs, [sku] = skus;
      if (skuOfUpc(upc) || !findSku(sku)) continue;
      found.set(upc, found.has(upc) && found.get(upc) !== sku ? "" : sku);
    }
    return [...found].filter(([, sku]) => sku).map(([upc, sku]) => ({ upc, sku }));
  }

  $("saveBtn").onclick = async () => {
    if (!conn.on) return openConn("Hãy đăng nhập trước khi lưu. Danh sách vừa quét vẫn được giữ.");
    const { fresh, groups, warnings } = collect();
    if (warnings.length && !confirm("Còn cảnh báo:\n\n" + warnings.join("\n") + "\n\nVẫn lưu?")) return;
    const serials = fresh.map((i) => i.serial);
    const batch = $("fBatch").value.trim().toUpperCase();
    const sheetId = $("fBrand").value, brand = brandName(sheetId);
    const payload = { sheetId, batch, date: $("fDate").value, learn: upcToLearn(fresh),
      groups: [...groups].map(([sku, items]) => ({ sku, name: nameOf(sku), quantity: items.length, serials: items.map((i) => i.serial) })) };
    saving = true; $("tab-scan").inert = true; renderScan();
    setMsg($("saveMsg"), "");
    let saved = false, learned = [];
    try {
      learned = (await api("save", payload)).learned || [];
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
    saving = false; $("tab-scan").inert = false;
    if (saved) {
      resetScan();
      setMsg($("saveMsg"), `Đã lưu ${serials.length} serial (${payload.groups.map((g) => `${g.sku}: ${g.quantity}`).join(", ")}) vào ${brand}, ${batch}, Location ${home}.`
        + (learned.length ? ` Đã ghi nhớ UPC ${learned.map((l) => `${l.upc} là ${l.sku}`).join(", ")}.` : ""), "ok");
      loadRows().catch(() => {});
    }
    renderScan();
  };

  /* ---------- Chuyển Location sang dealer ---------- */
  let moving = [];
  const nowText = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date()).replace(",", "");
  const sameText = (a, b) => a.trim().toUpperCase() === b.trim().toUpperCase();
  function moveStep(confirming) {
    $("mPick").hidden = confirming; $("mConfirm").hidden = !confirming;
    setMsg($("mMsg"), "");
  }
  $("existsNo").onclick = () => settle(collect().existing.map((i) => i.serial));
  $("existsYes").onclick = () => {
    if (!conn.on) return openConn();
    moving = collect().existing;
    $("mDealer").replaceChildren(el("option", { value: "", textContent: "Chọn mã dealer" }), ...dealers.map((d) => el("option", { value: d, textContent: d })));
    $("mPickNote").textContent = dealers.length ? `${moving.length} serial sẽ được cập nhật.` : "Cột Mã Dealer trong Google Sheet đang trống. Hãy thêm mã dealer rồi tải lại trang.";
    $("mNext").disabled = true;
    moveStep(false);
    $("moveDlg").showModal();
  };
  $("mDealer").onchange = () => { $("mNext").disabled = !$("mDealer").value; };
  $("mBack").onclick = () => moveStep(false);
  document.querySelectorAll(".mCancel").forEach((b) => { b.onclick = () => $("moveDlg").close(); });
  $("mNext").onclick = () => {
    const dealer = $("mDealer").value, change = moving.filter((i) => !sameText(i.row.location, dealer));
    if (!change.length) return setMsg($("mMsg"), `Các serial này đang ở ${dealer} rồi, không có gì để đổi.`, "bad");
    moveStep(true);
    const resold = change.filter((i) => !sameText(i.row.location, home)).length;
    $("mInfo").replaceChildren(...[["Mã Dealer", dealer], ["Ngày sửa đổi", nowText()], ["Số lượng", `${change.length} serial`]].flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })]));
    $("mWarn").hidden = !resold && change.length === moving.length;
    $("mWarn").textContent = [resold && `${resold} serial đang thuộc dealer khác, không phải ${home}. Hãy kiểm tra kỹ.`, change.length < moving.length && `${moving.length - change.length} serial đã ở ${dealer} sẵn, giữ nguyên.`].filter(Boolean).join(" ");
    $("mRows").replaceChildren(...change.map((i) => el("tr", {}, el("td", {}, el("code", { textContent: i.serial })), el("td", { textContent: i.row.name || i.row.sku }), el("td", { textContent: `${i.row.location} → ${dealer}` }))));
  };
  $("mOk").onclick = async () => {
    const dealer = $("mDealer").value, change = moving.filter((i) => !sameText(i.row.location, dealer));
    $("mOk").disabled = $("mBack").disabled = true;
    setMsg($("mMsg"), "Đang cập nhật…");
    let done = false, text = "";
    try {
      await api("move", { dealer, items: change.map((i) => ({ serial: i.serial, from: i.row.location })) });
      done = true;
    } catch (err) {
      text = err.message;
      if (err.code === "AUTH") { setConn(false); $("moveDlg").close(); openConn(text); }
      if (["NETWORK", "CHANGED", "MISSING", "DEALER"].includes(err.code)) {
        try {
          await loadRows();
          const at = new Map(rows.map((r) => [r.serial, r]));
          if (err.code === "NETWORK") { done = change.every((i) => at.has(i.serial) && sameText(at.get(i.serial).location, dealer)); text = "Mất kết nối và chưa cập nhật được. Hãy bấm OK lại."; }
          moving = moving.filter((i) => at.has(i.serial)).map((i) => ({ ...i, row: at.get(i.serial) }));
        } catch { text = "Mất kết nối, chưa rõ đã cập nhật hay chưa. Hãy thử lại khi có mạng."; }
      }
    }
    $("mOk").disabled = $("mBack").disabled = false;
    if (!done) return setMsg($("mMsg"), text, "bad");
    const serials = moving.map((i) => i.serial);
    $("moveDlg").close();
    try { await loadRows(); } catch { /* lần tải sau sẽ cập nhật */ }
    settle(serials);
    setMsg($("saveMsg"), `Đã chuyển ${change.length} serial sang ${dealer}.`, "ok");
  };

  /* ---------- Tra cứu ---------- */
  let selFirst = "", selSku = "", shown = [];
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
    const brandId = $("lookBrand").value, place = $("lookPlace").value;
    // Danh sách Location để lọc: Sweelee, các dealer, và nơi nào đang có trong dữ liệu
    const places = [...new Map([home, ...dealers, ...rows.map((r) => r.location)].map((d) => [d.toUpperCase(), d])).values()];
    $("lookPlace").replaceChildren(el("option", { value: "", textContent: "Tất cả Location" }), ...places.map((d) => el("option", { value: d, textContent: d })));
    if (places.includes(place)) $("lookPlace").value = place;

    const pool = rows.filter((r) => (!brandId || r.brandId === brandId) && (!$("lookPlace").value || sameText(r.location, place)));
    const hit = q ? pool.filter((r) => [r.serial, r.sku, r.name, r.batch, r.location].some((v) => v.toUpperCase().includes(q))) : pool;
    const byPlace = $("lookBy").value === "location";
    const first = new Map([...groupBy(hit, byPlace ? "location" : "batch")].sort((a, b) => byPlace
      ? sameText(b[0], home) - sameText(a[0], home) || a[0].localeCompare(b[0])
      : (b[1][0].date + b[0]).localeCompare(a[1][0].date + a[0])));
    if (!first.has(selFirst)) selFirst = (q || place) && first.size ? [...first.keys()][0] : "";
    const skus = groupBy(first.get(selFirst) || [], "sku");
    if (!skus.has(selSku)) selSku = (q || place) && skus.size ? [...skus.keys()][0] : "";
    shown = skus.get(selSku) || [];
    const count = (l) => [...groupBy(l, "location")].map(([k, v]) => `${k} ${v.length}`).join(", ");

    $("firstTitle").textContent = byPlace ? "Location" : "Shipment";
    pickList($("colBatch"), first, selFirst, (l) => (byPlace ? `${groupBy(l, "sku").size} SKU` : `Về ${[...new Set(l.map((r) => viDate(r.date)))].join(", ")} · ${count(l)}`), (k) => { selFirst = k; selSku = ""; renderLookup(); }, q, "Không có dữ liệu.");
    pickList($("colSku"), skus, selSku, (l) => [l[0].name, brandName(l[0].brandId)].filter(Boolean).join(" · "), (k) => { selSku = k; renderLookup(); }, q, byPlace ? "Chọn một Location." : "Chọn một shipment.");
    $("serialRows").replaceChildren(...(shown.length ? shown.map((r) => el("tr", {},
      el("td", {}, el("code", {}, ...highlight(r.serial, q)), el("small", { textContent: byPlace ? r.batch : `Quét ${r.time}` })),
      el("td", {}, el("b", { className: "place" + (sameText(r.location, home) ? "" : " sold") }, ...highlight(r.location, q)), r.changed ? el("small", { textContent: r.changed }) : null)))
      : [el("tr", {}, el("td", { colSpan: 2, textContent: "Chọn một SKU." }))]));
    $("copyBtn").disabled = !shown.length;
    $("csvBtn").disabled = !hit.length;
    $("csvBtn").textContent = shown.length ? "Xuất CSV" : `Xuất CSV cả ${hit.length} serial`;
    $("csvBtn").onclick = () => exportCsv(shown.length ? shown : hit, shown.length ? `${selFirst}_${selSku}` : [place, q, "serial"].filter(Boolean).join("_"));
    setMsg($("lookMsg"), !conn.on ? "Chưa đăng nhập. Bấm “Chưa kết nối” ở góc trên."
      : q && !hit.length ? `Không tìm thấy “${$("search").value.trim()}”.` : q || place ? `${hit.length} serial khớp: ${count(hit) || "không có"}.` : "");
  }
  $("search").oninput = $("lookBrand").onchange = $("lookPlace").onchange = renderLookup;
  $("lookBy").onchange = () => { selFirst = selSku = ""; renderLookup(); };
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
  function exportCsv(list, name) {
    const cell = (v) => { v = String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
    const lines = [["Hãng", "Mã Shipment", "Ngày về", "Mã SKU", "Tên sản phẩm", "Số lượng lô", "Serial Number", "Thời gian quét", "Location", "Ngày sửa đổi"],
      ...list.map((r) => [brandName(r.brandId), r.batch, r.date, r.sku, r.name, r.qty, r.serial, r.time, r.location, r.changed])];
    const url = URL.createObjectURL(new Blob(["\ufeff" + lines.map((l) => l.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
    el("a", { href: url, download: `${name}.csv`.replace(/[^\w.-]+/g, "_") }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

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
