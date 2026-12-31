'use client';

import { useState } from 'react';

export function Checkout() {
  const [state, setState] = useState<'ready' | 'opening' | 'failed'>('ready');
  async function open() {
    setState('opening');
    try {
      const response = await fetch('/support/checkout', { method: 'POST' });
      if (!response.ok) return setState('failed');
      const { url } = await response.json();
      window.location.assign(url);
    } catch {
      setState('failed');
    }
  }
  return (
    <>
      <button className="btn" disabled={state === 'opening'} onClick={open}>
        {state === 'opening' ? 'Opening Stripe…' : 'Open Stripe test checkout'}
      </button>
      {state === 'failed' && <p role="alert">Couldn’t open test checkout. You can try again.</p>}
    </>
  );
}
