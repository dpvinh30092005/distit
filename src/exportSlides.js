// Xuất slide ra PDF hoặc PPTX ngay trong trình duyệt, không gửi gì ra ngoài. Hai thư viện này
// nặng nên chỉ tải khi bấm xuất. Mỗi slide là một ảnh; link trong slide vẫn bấm được.
import { renderSlide, slideLinks } from "./slides.js";

const PIXELS = 2560;
const JPEG_QUALITY = 0.95;

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

const image = async (slide, scene) => {
  const canvas = await renderSlide(slide, scene, { maxWidth: PIXELS, maxHeight: PIXELS });
  return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
};

export async function exportPDF(slides, scene, name, onProgress) {
  const { jsPDF } = await import("jspdf");
  let doc = null;
  for (const [i, slide] of slides.entries()) {
    onProgress(i + 1, slides.length);
    const k = 960 / Math.max(slide.width, slide.height);
    const width = slide.width * k;
    const height = slide.height * k;
    const orientation = width >= height ? "landscape" : "portrait";
    if (doc) doc.addPage([width, height], orientation);
    else doc = new jsPDF({ unit: "pt", format: [width, height], orientation, compress: true });
    doc.addImage(await image(slide, scene), "JPEG", 0, 0, width, height);
    for (const l of slideLinks(slide, scene.elements, { clip: true })) {
      doc.link(l.left * width, l.top * height, l.width * width, l.height * height, { url: l.link });
    }
  }
  download(doc.output("blob"), `${name}.pdf`);
}

export async function exportPPTX(slides, scene, name, onProgress) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  const W = 13.333;
  const H = 7.5;
  pptx.defineLayout({ name: "WIDE", width: W, height: H });
  pptx.layout = "WIDE";
  pptx.title = name;
  // PowerPoint chỉ nhận mã màu 6 số; nền kiểu khác thì để trắng.
  const bg = /^#([0-9a-f]{6})$/i.exec(scene.appState.viewBackgroundColor || "")?.[1] || "FFFFFF";
  for (const [i, slide] of slides.entries()) {
    onProgress(i + 1, slides.length);
    const page = pptx.addSlide();
    page.background = { color: bg };
    const k = Math.min(W / slide.width, H / slide.height);
    const w = slide.width * k;
    const h = slide.height * k;
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    page.addImage({ data: await image(slide, scene), x, y, w, h, altText: slide.name });
    for (const l of slideLinks(slide, scene.elements, { clip: true })) {
      page.addShape("rect", {
        x: x + l.left * w,
        y: y + l.top * h,
        w: l.width * w,
        h: l.height * h,
        fill: { color: "FFFFFF", transparency: 100 },
        hyperlink: { url: l.link },
      });
    }
  }
  download(await pptx.write({ outputType: "blob" }), `${name}.pptx`);
}
