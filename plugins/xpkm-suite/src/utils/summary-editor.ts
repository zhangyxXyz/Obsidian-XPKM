/** Keep older WebViews in sync with CSS field-sizing, including programmatic draft changes. */
export function bindSummaryEditor(area: HTMLTextAreaElement): (draft: string) => void {
  const native = CSS.supports("field-sizing", "content");
  function fit() {
    if (!area.offsetWidth) return;
    const top = area.scrollTop;
    area.style.height = "auto";
    const borders = area.offsetHeight - area.clientHeight;
    area.style.height = `${area.scrollHeight + borders}px`;
    area.scrollTop = top;
  }
  if (!native) {
    area.addEventListener("input", fit);
    // Home mounts the card after setting its value. Also measure on reveal and split-pane resize.
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (!area.isConnected) return observer.disconnect();
      if (width === area.offsetWidth) return;
      width = area.offsetWidth;
      if (width) requestAnimationFrame(fit);
    });
    observer.observe(area);
  }
  return draft => {
    area.value = draft;
    if (!native) fit();
    area.scrollTop = 0;
  };
}
