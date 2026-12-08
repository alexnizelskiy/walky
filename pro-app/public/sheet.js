const motion = matchMedia('(prefers-reduced-motion: reduce)');

export function mountSheet(dialog) {
  let drag;
  let closing;

  function reset() {
    drag = undefined;
    dialog.style.removeProperty('--sheet-offset');
    dialog.classList.remove('dragging', 'settling');
  }

  function dismiss() {
    if (!dialog.open || closing) return;
    if (motion.matches) {
      dialog.close();
      return;
    }
    const offset = Number.parseFloat(dialog.style.getPropertyValue('--sheet-offset')) || 0;
    closing = dialog.animate([
      {transform: `translateY(${offset}px)`, opacity: 1},
      {transform: 'translateY(100%)', opacity: .8}
    ], {duration: 180, easing: 'ease-out', fill: 'forwards'});
    closing.onfinish = () => {
      closing.cancel();
      closing = undefined;
      reset();
      dialog.close();
    };
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener('close', () => {
    closing?.cancel();
    closing = undefined;
    reset();
  });
  dialog.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.sheet-grip');
    if (!handle || !event.isPrimary || event.button !== 0 || closing) return;
    handle.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, y: event.clientY, dy: 0};
    dialog.classList.remove('settling');
    dialog.classList.add('dragging');
  });
  dialog.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    drag.dy = Math.max(0, event.clientY - drag.y);
    dialog.style.setProperty('--sheet-offset', `${drag.dy}px`);
  });
  function release(event) {
    if (drag?.id !== event.pointerId) return;
    const dismissGesture = event.type === 'pointerup' && drag.dy > Math.min(110, dialog.offsetHeight / 3);
    drag = undefined;
    if (dismissGesture) dismiss();
    else {
      dialog.classList.replace('dragging', 'settling');
      dialog.style.removeProperty('--sheet-offset');
    }
  }
  dialog.addEventListener('pointerup', release);
  dialog.addEventListener('pointercancel', release);
  dialog.addEventListener('lostpointercapture', release);
  return dismiss;
}

export function mountBookingSwipe(track, confirm) {
  const handle = track.querySelector('button');
  let drag;
  const reset = () => {
    drag = undefined;
    track.style.removeProperty('--slide');
    track.classList.remove('dragging');
  };
  handle.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    handle.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId, start:event.clientX, max:Math.max(1,track.clientWidth-handle.offsetWidth-12), offset:0};
    track.classList.add('dragging');
  });
  function move(event) {
    if (drag?.id !== event.pointerId) return;
    drag.offset = Math.max(0, Math.min(drag.max, event.clientX-drag.start));
    track.style.setProperty('--slide', `${drag.offset}px`);
  }
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', event => {
    move(event);
    const complete = drag?.id === event.pointerId && drag.offset >= drag.max * .78;
    reset();
    if (complete) confirm();
  });
  handle.addEventListener('pointercancel', reset);
  handle.addEventListener('lostpointercapture', reset);
  handle.addEventListener('click', event => {
    if (event.detail === 0) confirm();
  });
}
