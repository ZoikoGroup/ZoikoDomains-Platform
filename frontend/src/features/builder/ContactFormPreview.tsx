import React from 'react';

/**
 * What the contact form looks like on the page, for the builder's click-to-edit preview.
 * It is only a picture: nothing here can be typed into or sent. The real form works on the published website.
 */
export function ContactFormPreview({ accent }: { accent: string }) {
  const box = 'rounded-lg border border-neutral-300 bg-white px-3 py-2 text-[14px] text-neutral-400';
  return (
    <div aria-hidden="true" className="pointer-events-none mt-3 grid max-w-[520px] gap-3">
      <div className="grid gap-1 text-[14px] font-semibold">
        Your name
        <div className={box}>&nbsp;</div>
      </div>
      <div className="grid gap-1 text-[14px] font-semibold">
        Your email
        <div className={box}>&nbsp;</div>
      </div>
      <div className="grid gap-1 text-[14px] font-semibold">
        Message
        <div className={`${box} h-24`}>&nbsp;</div>
      </div>
      <div
        className="w-fit rounded-lg px-6 py-3 text-[15px] font-semibold text-white"
        style={{ backgroundColor: accent }}
      >
        Send message
      </div>
      <p className="text-[12px] text-neutral-500">
        Preview only. The form works on your published website, and messages go to your account email.
      </p>
    </div>
  );
}
