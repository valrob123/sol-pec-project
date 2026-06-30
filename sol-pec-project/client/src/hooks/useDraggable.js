import { useRef, useState, useCallback } from "react";

// How many pixels of the modal must always remain visible/reachable
// within the viewport on every edge — prevents dragging the window so far
// that its header (and the only way to drag it back) disappears off-screen
// and becomes permanently unreachable.
const VISIBLE_MARGIN = 80;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * Makes a modal window draggable in any direction (left/right/up/down) by
 * its header, with the position clamped so it can never be dragged
 * completely off-screen. Returns:
 *  - containerRef: attach to the actual draggable modal element (needed to
 *    measure its size for clamping)
 *  - dragHandleProps: spread onto the header element that should be
 *    grabbable
 *  - modalStyle: apply to the modal element (translate transform on top of
 *    its normal flex-centered position)
 * Position resets to centered (0, 0) automatically whenever a modal is
 * freshly mounted, since each popup in this app is conditionally rendered
 * fresh on open.
 */
export function useDraggable() {
  const containerRef = useRef(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragState = useRef(null);

  const onPointerDown = useCallback(
    (e) => {
      // Ignore drags started on interactive elements inside the header
      // (e.g. the close button) so clicking × still works normally.
      if (e.target.closest("button, a, input, select, textarea")) return;
      const rect = containerRef.current ? containerRef.current.getBoundingClientRect() : null;
      dragState.current = {
        startX: e.clientX,
        startY: e.clientY,
        originX: offset.x,
        originY: offset.y,
        startRect: rect
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [offset]
  );

  const onPointerMove = useCallback((e) => {
    if (!dragState.current) return;
    const { startX, startY, originX, originY, startRect } = dragState.current;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!startRect) {
      // No measured rect (shouldn't normally happen) — fall back to an
      // unclamped drag rather than blocking movement entirely.
      setOffset({ x: originX + dx, y: originY + dy });
      return;
    }

    // Clamp so at least VISIBLE_MARGIN px of the modal stays within the
    // viewport on every side — the header (and its drag handle / close
    // button) can always be grabbed again, no matter how far it's dragged.
    const desiredLeft = startRect.left + dx;
    const desiredTop = startRect.top + dy;
    const minLeft = VISIBLE_MARGIN - startRect.width;
    const maxLeft = window.innerWidth - VISIBLE_MARGIN;
    const minTop = VISIBLE_MARGIN - startRect.height;
    const maxTop = window.innerHeight - VISIBLE_MARGIN;
    const clampedLeft = clamp(desiredLeft, minLeft, maxLeft);
    const clampedTop = clamp(desiredTop, minTop, maxTop);

    setOffset({
      x: originX + (clampedLeft - startRect.left),
      y: originY + (clampedTop - startRect.top)
    });
  }, []);

  const onPointerUp = useCallback((e) => {
    dragState.current = null;
    if (e.currentTarget.hasPointerCapture && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }, []);

  const dragHandleProps = {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    style: { cursor: "grab", touchAction: "none" }
  };

  const modalStyle = {
    transform: `translate(${offset.x}px, ${offset.y}px)`
  };

  return { containerRef, dragHandleProps, modalStyle };
}
