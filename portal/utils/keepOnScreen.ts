/**
 * Ref for small drop-down panels: slides the panel sideways so it always fits
 * inside the page area, whatever the screen size or the button's position.
 */
export const keepOnScreen = (el: HTMLElement | null) => {
  if (!el) return;
  const place = () => {
    if (!el.isConnected) {
      window.removeEventListener('resize', place);
      return;
    }
    el.style.translate = 'none';
    const area = (el.closest('main') || document.documentElement).getBoundingClientRect();
    const left = Math.max(area.left, 0) + 12;
    const right = Math.min(area.right, document.documentElement.clientWidth) - 12;
    const box = el.getBoundingClientRect();
    const shift = box.left < left ? left - box.left : box.right > right ? Math.max(right - box.right, left - box.left) : 0;
    if (shift) el.style.translate = `${Math.round(shift)}px 0`;
  };
  place();
  window.addEventListener('resize', place);
};
