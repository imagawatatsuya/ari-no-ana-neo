import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ViewMasked } from './FootnoteRenderer';

// Detach protected DOM during revalidation without destroying in-progress form state.
export function ProtectedView({masked,children}:React.PropsWithChildren<{masked:boolean}>) {
  const mount = useRef<HTMLDivElement>(null);
  const [host] = useState(()=>document.createElement('div'));
  useLayoutEffect(()=>{
    if (!masked) mount.current?.appendChild(host);
    return ()=>host.remove();
  },[masked,host]);
  return <div ref={mount} style={{display:'contents'}}>{createPortal(<ViewMasked.Provider value={masked}>{children}</ViewMasked.Provider>,host)}</div>;
}
