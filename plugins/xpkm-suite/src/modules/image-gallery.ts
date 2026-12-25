import { Modal, type App } from "obsidian";
import type { GalleryItem } from "../utils/gallery-items.ts";
import { GalleryViewport, type Point } from "../utils/gallery-viewport.ts";
import { div, el, halt, mkIconBtn, span } from "../utils/ui.ts";

export class ImageGallery extends Modal {
  readonly #view = new GalleryViewport();
  readonly #thumbs: HTMLButtonElement[] = [];
  readonly #items: GalleryItem[];
  readonly #dismiss: () => void;
  #index: number;
  #frame!: HTMLElement;
  #image!: HTMLImageElement;
  #counter!: HTMLElement;
  #caption!: HTMLElement;
  #percent!: HTMLElement;
  #tools!: HTMLElement;
  #previous?: HTMLButtonElement;
  #next?: HTMLButtonElement;
  #resize?: ResizeObserver;
  #hideZoom?: ReturnType<typeof setTimeout>;

  constructor(app: App, items: GalleryItem[], index: number, dismiss: () => void) {
    super(app);
    this.#items = items;
    this.#index = index;
    this.#dismiss = dismiss;
  }

  onOpen(): void {
    this.containerEl.addClass("xpkm-gallery-host");
    // Obsidian turns aria-label on the entire modal into a tooltip over the filmstrip.
    this.setTitle("正文图片画廊");
    this.titleEl.id = "xpkm-gallery-title";
    this.modalEl.setAttribute("role", "dialog");
    this.modalEl.setAttribute("aria-labelledby", this.titleEl.id);
    const root = this.contentEl;
    root.addClass("xpkm-suite", "xpkm-gallery");
    const multiple = this.#items.length > 1;
    root.classList.toggle("has-thumbs", multiple);

    const stage = div(root, "xpkm-gallery-stage");
    this.#frame = div(stage, "xpkm-gallery-frame");
    this.#percent = span(stage, "xpkm-gallery-glass xpkm-gallery-zoom");
    this.#percent.hidden = true;
    this.#counter = span(root, "xpkm-gallery-glass xpkm-gallery-count");
    this.#counter.setAttribute("aria-live", "polite");
    this.#counter.hidden = !multiple;

    const bar = div(root, "xpkm-gallery-bar");
    this.#tools = div(bar, "xpkm-gallery-glass xpkm-gallery-tools");
    const tool = (icon: string, label: string, fn: () => void) =>
      mkIconBtn(this.#tools, "xpkm-gallery-action", icon, label, fn);
    tool("zoom-in", "放大 (+)", () => this.#zoom(1.25));
    tool("zoom-out", "缩小 (−)", () => this.#zoom(0.8));
    tool("focus", "原始大小 (1:1)", () => this.#actualSize());
    tool("refresh-ccw", "重置并适应窗口 (0)", () => this.#fit());
    tool("rotate-ccw", "向左旋转 90°", () => this.#fit(this.#view.angle - 90));
    tool("rotate-cw", "向右旋转 90°", () => this.#fit(this.#view.angle + 90));
    const close = mkIconBtn(bar, "xpkm-gallery-glass xpkm-gallery-close", "x", "关闭画廊 (Esc)", () => this.close());

    const footer = div(root, "xpkm-gallery-footer");
    this.#caption = span(footer, "xpkm-gallery-glass xpkm-gallery-caption");
    this.#caption.setAttribute("role", "status");
    if (multiple) {
      this.#previous = mkIconBtn(root, "xpkm-gallery-glass xpkm-gallery-prev", "chevrons-left", "上一张 (←)", () => this.#select(this.#index - 1));
      this.#next = mkIconBtn(root, "xpkm-gallery-glass xpkm-gallery-next", "chevrons-right", "下一张 (→)", () => this.#select(this.#index + 1));
      this.#buildStrip(footer);
    }

    // Use Obsidian's modal keymap so the underlying editor never sees navigation keys.
    const key = (name: string, action: () => void) => this.scope.register([], name, () => {
      action();
      return false;
    });
    key("ArrowLeft", () => this.#select(this.#index - 1));
    key("ArrowRight", () => this.#select(this.#index + 1));
    key("Home", () => this.#select(0));
    key("End", () => this.#select(this.#items.length - 1));
    key("=", () => this.#zoom(1.25));
    this.scope.register(null, "+", () => { this.#zoom(1.25); return false; });
    key("-", () => this.#zoom(0.8));
    key("0", () => this.#fit());
    key("1", () => this.#actualSize());

    this.#bindGestures(stage);
    this.#select(this.#index);
    this.#resize = new ResizeObserver(() => this.#fit(this.#view.angle));
    this.#resize.observe(this.#frame);
    close.focus({ preventScroll: true });
  }

  #buildStrip(footer: HTMLElement): void {
    const strip = el(footer, "nav", "xpkm-gallery-strip", undefined, { "aria-label": "正文图片缩略图" });
    const track = div(strip, "xpkm-gallery-track");
    this.#items.forEach(({ src, alt }, i) => {
      const thumb = el(track, "button", "xpkm-gallery-thumb", undefined, {
        type: "button", "aria-label": `第 ${i + 1} 张 ${alt}`.trim(),
      });
      thumb.tabIndex = -1;
      el(thumb, "img", undefined, undefined, { loading: "lazy", decoding: "async", alt: "", draggable: "false", src });
      thumb.addEventListener("click", () => this.#select(i));
      this.#thumbs.push(thumb);
    });
    let last = -Infinity;
    strip.addEventListener("wheel", (e) => {
      halt(e, true);
      const delta = e.deltaX || e.deltaY;
      if (!delta || e.timeStamp - last < 200) return;
      last = e.timeStamp;
      this.#select(this.#index + Math.sign(delta));
    }, { passive: false });
  }

  #select(index: number): void {
    const item = this.#items[index];
    if (!item || (this.#image && index === this.#index)) return;
    const direction = Math.sign(index - this.#index);
    const last = this.#thumbs[this.#index];
    this.#index = index;
    this.#counter.setText(`${index + 1} / ${this.#items.length}`);
    const active = this.#thumbs[index];
    if (active && this.#previous && this.#next) {
      this.#previous.disabled = index === 0;
      this.#next.disabled = index === this.#items.length - 1;
      last.removeAttribute("aria-current");
      last.tabIndex = -1;
      active.setAttribute("aria-current", "true");
      active.tabIndex = 0;
      this.contentEl.style.setProperty("--gallery-index", String(index));
      if (last === last.ownerDocument.activeElement) active.focus({ preventScroll: true });
    }

    this.#frame.empty();
    this.#percent.hidden = true;
    this.#tools.inert = true;
    this.#view.width = this.#view.height = 0;
    this.#caption.setText(item.alt || "加载中…");
    const img = this.#image = el(this.#frame, "img", "xpkm-gallery-image", undefined, {
      alt: item.alt, draggable: "false",
    });
    img.hidden = true;
    img.onload = () => {
      if (img !== this.#image || !img.isConnected) return;
      this.#view.width = img.naturalWidth;
      this.#view.height = img.naturalHeight;
      const dimensions = `${this.#view.width} × ${this.#view.height}`;
      this.#caption.setText(item.alt ? `${item.alt} (${dimensions})` : dimensions);
      this.#tools.inert = false;
      img.hidden = false;
      this.#fit();
      if (direction && !img.win.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        this.#frame.animate([{ opacity: 0.25, translate: `${direction * 5}% 0` }, { opacity: 1, translate: "0 0" }],
          { duration: 280, easing: "cubic-bezier(.22,.68,0,1)" });
      }
    };
    img.onerror = () => {
      if (img !== this.#image) return;
      this.#caption.setText(item.alt ? `${item.alt} · 图片加载失败` : "图片加载失败");
    };
    img.src = item.src;
  }

  #fit(angle = 0): void {
    this.#view.reset(this.#frame.clientWidth, this.#frame.clientHeight, angle);
    this.#percent.hidden = true;
    this.#draw();
  }

  #actualSize(): void {
    this.#view.x = this.#view.y = 0;
    this.#view.scale = 1;
    this.#draw(true);
  }

  #zoom(factor: number, from?: Point, to?: Point): void {
    this.#view.zoom(this.#view.scale * factor, from, to);
    this.#draw(true);
  }

  #draw(showZoom = false): void {
    const v = this.#view;
    if (!v.width) return;
    v.constrain(this.#frame.clientWidth, this.#frame.clientHeight);
    this.#image.style.width = `${v.width * v.fit}px`;
    this.#image.style.height = `${v.height * v.fit}px`;
    this.#image.style.transform = `translate3d(${v.x}px,${v.y}px,0) rotate(${v.angle}deg) scale(${v.scale / v.fit})`;
    if (showZoom) {
      this.#percent.setText(`${Math.round(v.scale * 100)}%`);
      this.#percent.hidden = false;
      clearTimeout(this.#hideZoom);
      this.#hideZoom = setTimeout(() => { this.#percent.hidden = true; }, 850);
    }
  }

  #bindGestures(stage: HTMLElement): void {
    const point = (event: MouseEvent) => {
      const rect = this.#frame.getBoundingClientRect();
      return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
    };
    stage.addEventListener("wheel", (e) => {
      halt(e, true);
      const delta = e.deltaY * (e.deltaMode ? 16 : 1);
      this.#zoom(Math.exp(-Math.max(-240, Math.min(240, delta)) * 0.002), point(e));
    }, { passive: false });
    stage.addEventListener("dblclick", (e) => {
      if (e.button === 0) this.#view.scale === 1 ? this.#fit(this.#view.angle) : this.#actualSize();
    });

    const fingers = new Map<number, Point>();
    let start: Point;
    let mode: "background" | "pan" | "swipe" | "pinch";
    stage.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || fingers.size >= 2) return;
      stage.setPointerCapture(e.pointerId);
      start = point(e);
      fingers.set(e.pointerId, start);
      if (fingers.size === 2) mode = "pinch";
      else if (e.target !== this.#image) mode = "background";
      else if (e.pointerType === "touch" && this.#view.scale <= this.#view.fit && this.#items.length > 1) mode = "swipe";
      else mode = "pan";
    });
    stage.addEventListener("pointermove", (e) => {
      const old = fingers.get(e.pointerId);
      if (!old) return;
      const current = point(e);
      fingers.set(e.pointerId, current);
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()];
        const other = a === current ? b : a;
        const distance = (p: Point) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
        const middle = (p: Point) => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
        this.#zoom(distance(current) / distance(old), middle(old), middle(current));
      } else if (mode === "pan" || mode === "pinch") {
        this.#view.x += current.x - old.x;
        this.#view.y += current.y - old.y;
        this.#draw();
      }
    });
    stage.addEventListener("pointerup", (e) => {
      if (!fingers.delete(e.pointerId) || fingers.size) return;
      const end = point(e);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      if (mode === "background" && Math.hypot(dx, dy) < 6) this.close();
      else if ((mode === "swipe" || mode === "background") && Math.abs(dx) > Math.max(44, Math.abs(dy) * 1.4)) {
        this.#select(this.#index - Math.sign(dx));
      }
    });
    stage.addEventListener("lostpointercapture", (e) => fingers.delete(e.pointerId));
    stage.addEventListener("pointercancel", (e) => fingers.delete(e.pointerId));
  }

  onClose(): void {
    this.#resize?.disconnect();
    clearTimeout(this.#hideZoom);
    this.contentEl.empty();
    this.#dismiss();
  }
}
