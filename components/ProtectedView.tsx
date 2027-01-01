import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ViewMasked } from './FootnoteRenderer';

// Detach protected DOM during revalidation without destroying in-progress form state.
export function ProtectedView({masked,children}:React.PropsWithChildren<{masked:boolean}>) {
  const mount = useRef<HTMLDivElement>(null);
  const [host] = useState(()=>document.createElement('div'));
  const commentFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(()=>{
    if (masked) return;
    mount.current?.appendChild(host);
    // Only restore the very same comment control after successful revalidation.
    // Never find a replacement on a different work or in the admin editor.
    const previous = commentFocus.current;
    commentFocus.current = null;
    if (previous && host.contains(previous) && !document.hidden && document.activeElement === document.body) {
      previous.focus({preventScroll:true});
    }
    return ()=>{
      const focused = document.activeElement;
      host.remove();
      commentFocus.current = focused instanceof HTMLElement && host.contains(focused) &&
        focused.closest('.comment-form') ? focused : null;
    };
  },[masked,host]);
  return <div ref={mount} style={{display:'contents'}}>{createPortal(<ViewMasked.Provider value={masked}>{children}</ViewMasked.Provider>,host)}</div>;
}
