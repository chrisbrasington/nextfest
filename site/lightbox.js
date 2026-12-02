// Shared full-screen image viewer.
//
//   Lightbox.open([{ src, caption }], startIndex, { onChange })
//   Lightbox.isOpen()
//   attachLightbox(rootEl)   // month pages: wire every <a href=image><img></a>
//
// Browse with arrow keys, mouse wheel, swipe or the on-screen buttons.
// Esc, the close button or a click on the backdrop closes it.
(function () {
  const IMAGE_LINK = /\.(jpe?g|png|gif|webp|avif)(\?.*)?$/i;

  let items = [];
  let index = 0;
  let opts = {};
  let lastFocus = null;
  let wheelLock = 0;

  const box = document.createElement("div");
  box.className = "lightbox";
  box.hidden = true;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", "Screenshot viewer");
  box.innerHTML =
    '<button class="lb-btn lb-close" type="button" aria-label="Close">✕</button>' +
    '<button class="lb-btn lb-prev" type="button" aria-label="Previous">‹</button>' +
    '<figure class="lb-figure"><img class="lb-img" alt=""><figcaption class="lb-caption"></figcaption></figure>' +
    '<button class="lb-btn lb-next" type="button" aria-label="Next">›</button>';

  const img = box.querySelector(".lb-img");
  const caption = box.querySelector(".lb-caption");
  const closeBtn = box.querySelector(".lb-close");

  function mount() {
    if (!box.isConnected) document.body.appendChild(box);
  }

  function show(i) {
    index = (i + items.length) % items.length;
    const item = items[index];
    img.src = item.src;
    img.alt = item.caption || "";
    caption.textContent = (item.caption ? item.caption + "  ·  " : "") +
      (index + 1) + " / " + items.length;
    [index - 1, index + 1].forEach(j => {
      const n = items[(j + items.length) % items.length];
      if (n) new Image().src = n.src;
    });
    if (opts.onChange) opts.onChange(index);
  }

  function open(list, i, options) {
    if (!list.length) return;
    mount();
    items = list;
    opts = options || {};
    lastFocus = document.activeElement;
    box.hidden = false;
    document.documentElement.classList.add("lb-open");
    show(i || 0);
    closeBtn.focus();
  }

  function close() {
    if (box.hidden) return;
    box.hidden = true;
    img.removeAttribute("src");
    document.documentElement.classList.remove("lb-open");
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    if (opts.onClose) opts.onClose(index);
  }

  function sectionTitle(el) {
    // Nearest heading above the link = the game it belongs to.
    let node = el.closest("p, div") || el;
    while (node && node !== document.body) {
      let prev = node.previousElementSibling;
      while (prev) {
        if (/^H[1-3]$/.test(prev.tagName)) return prev.textContent.trim();
        prev = prev.previousElementSibling;
      }
      node = node.parentElement;
    }
    return "";
  }

  window.Lightbox = { open, close, isOpen: () => !box.hidden };

  window.attachLightbox = function (root) {
    const list = [];
    root.querySelectorAll("a[href]").forEach(a => {
      if (!IMAGE_LINK.test(a.getAttribute("href")) || !a.querySelector("img")) return;
      const i = list.length;
      list.push({ src: a.getAttribute("href"), caption: sectionTitle(a) });
      a.addEventListener("click", e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // allow open-in-new-tab
        e.preventDefault();
        open(list, i);
      });
    });
  };

  box.querySelector(".lb-prev").addEventListener("click", () => show(index - 1));
  box.querySelector(".lb-next").addEventListener("click", () => show(index + 1));
  closeBtn.addEventListener("click", close);
  box.addEventListener("click", e => {
    if (e.target === box || e.target.classList.contains("lb-figure")) close();
  });

  document.addEventListener("keydown", e => {
    if (box.hidden) return;
    if (e.key === "Escape") close();
    else if (["ArrowRight", "ArrowDown", "d", "s"].includes(e.key)) { e.preventDefault(); show(index + 1); }
    else if (["ArrowLeft", "ArrowUp", "a", "w"].includes(e.key)) { e.preventDefault(); show(index - 1); }
    else if (e.key === "Tab") {
      const btns = [...box.querySelectorAll("button")];
      const at = btns.indexOf(document.activeElement);
      e.preventDefault();
      btns[(at + (e.shiftKey ? -1 : 1) + btns.length) % btns.length].focus();
    }
  });

  box.addEventListener("wheel", e => {
    e.preventDefault();
    const now = Date.now();
    if (now - wheelLock < 250 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 10) return;
    wheelLock = now;
    show(index + ((e.deltaY || e.deltaX) > 0 ? 1 : -1));
  }, { passive: false });

  let touchX = null, touchY = null;
  box.addEventListener("touchstart", e => {
    touchX = e.touches[0].clientX; touchY = e.touches[0].clientY;
  }, { passive: true });
  box.addEventListener("touchend", e => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    touchX = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) show(index + (dx < 0 ? 1 : -1));
    else if (dy > 80) close();  // swipe down to dismiss
  });
})();
