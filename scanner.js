/* Đọc tất cả mã QR và mã vạch trong một ảnh, thử nhiều cách cho tới khi đủ. */
(function () {
  "use strict";
  ZXingWASM.prepareZXingModule({
    overrides: { locateFile: (path, prefix) => (path.endsWith(".wasm") ? new URL("vendor/zxing_reader.wasm", document.baseURI).href : prefix + path) },
  });

  const FORMATS = ["QRCode", "DataMatrix", "PDF417", "Code128", "Code39", "Code93", "EANUPC"];
  const MATRIX = new Set(["QRCode", "QRCodeModel1", "QRCodeModel2", "MicroQRCode", "DataMatrix", "PDF417"]);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  /** Cắt vùng (x,y,w,h) của ảnh, phóng tỉ lệ và xoay, rồi đọc mã. Tọa độ trả về theo ảnh gốc. */
  async function readRegion(bmp, x, y, w, h, scale, angle, options) {
    const rad = (angle * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
    canvas.width = Math.round((w * cos + h * sin) * scale);
    canvas.height = Math.round((w * sin + h * cos) * scale);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const m = new DOMMatrix().translate(canvas.width / 2, canvas.height / 2).rotate(angle).scale(scale).translate(-(x + w / 2), -(y + h / 2));
    ctx.setTransform(m);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const found = await ZXingWASM.readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), {
      formats: FORMATS, tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 255, ...options,
    });
    const back = m.inverse();
    return found.filter((r) => r.isValid && r.text).map((r) => ({
      text: r.text,
      matrix: MATRIX.has(r.format),
      format: r.format,
      points: ["topLeft", "topRight", "bottomRight", "bottomLeft"].map((k) => {
        const p = back.transformPoint(new DOMPoint(r.position[k].x, r.position[k].y));
        return [p.x, p.y];
      }),
    }));
  }

  /**
   * @param {Blob} file
   * @param {(codes) => boolean} isEnough  dừng sớm khi đã đủ
   */
  window.scanImage = async function (file, isEnough) {
    let bmp;
    try {
      bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (e) {
      throw new Error("Không mở được ảnh này. Hãy dùng ảnh JPG hoặc PNG.");
    }
    const W = bmp.width, H = bmp.height, long = Math.max(W, H);
    const fit = (len, target, max) => Math.min(target / len, max);
    const full = (target, angle = 0, opt = {}) => () => readRegion(bmp, 0, 0, W, H, fit(long, target, 3), angle, opt);
    const tiles = [];
    for (const fy of [0, 0.4]) for (const fx of [0, 0.4]) {
      tiles.push(() => readRegion(bmp, W * fx, H * fy, W * 0.6, H * 0.6, fit(long * 0.6, 2400, 3), 0, {}));
    }
    const tilted = (angle, target) => [0, 0.25, 0.5].flatMap((fy) => [0, 0.4].map((fx) =>
      () => readRegion(bmp, W * fx, H * fy, W * 0.6, H * 0.5, fit(long * 0.6, target, 2), angle, {})));
    const passes = [
      full(Math.min(long, 3000)),
      full(long < 1500 ? 2400 : 1600),
      ...tiles,
      // Ảnh chụp nghiêng: xoay từng phần ảnh để dòng quét dày hơn, thử hai cỡ.
      ...[-7, 7, -14, 14, -21, 21].flatMap((a) => tilted(a, 1700)),
      ...[-10, 10, -17, 17].flatMap((a) => tilted(a, 2400)),
      full(2600, 0, { binarizer: "GlobalHistogram" }),
      full(2600, 0, { tryDenoise: true }),
    ];
    const codes = new Map();
    try {
      for (const pass of passes) {
        for (const c of await pass()) {
          const key = (c.matrix ? "Q" : "B") + c.text;
          if (!codes.has(key)) codes.set(key, c);
        }
        if (isEnough([...codes.values()])) break;
        await new Promise((r) => setTimeout(r)); // Trả quyền cho giao diện
      }
    } finally {
      bmp.close();
    }
    return { width: W, height: H, codes: [...codes.values()] };
  };
})();
