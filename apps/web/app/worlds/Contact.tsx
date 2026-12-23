"use client";

import { useRef, useState, type FormEvent } from "react";

const panelId = "contact-panel";
const subjects = ["Running ShipGro", "Working with Raijuna", "A mistake on this site"];

export function ContactButton() {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => document.querySelector<HTMLDialogElement>(`#${panelId}`)?.showModal()}
    >
      Contact
    </button>
  );
}

/** The contact panel Raijuna's sites share. What was typed stays while it is closed. */
export function ContactPanel({ url, site, contact }: { url: string; site: string; contact: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<"ready" | "sending" | "sent">("ready");
  const [error, setError] = useState("");
  const close = () => dialog.current?.close();

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const notSent = `Your message was not sent. Please email ${contact}.`;
    setState("sending");
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...fields, site, page: location.origin + location.pathname }),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) return setState("sent");
      const answer: { error?: string } = await response.json();
      setError(answer.error ?? notSent);
    } catch {
      // No answer, or one that is not the route's own.
      setError(notSent);
    }
    setState("ready");
  };

  return (
    <dialog
      ref={dialog}
      id={panelId}
      className="contact w-tend"
      aria-labelledby="contact-title"
      // The content fills the dialog, so only a press on the dimmed page lands on the dialog itself.
      onMouseDown={(event) => event.target === event.currentTarget && close()}
    >
      <div>
        <header>
          <h2 className="h" id="contact-title">Talk to us</h2>
          <button type="button" className="contact-close" aria-label="Close contact panel" onClick={close}>×</button>
        </header>
        {state === "sent" ? (
          <>
            <p className="contact-sent" role="status" tabIndex={-1} ref={(sent) => sent?.focus()}>
              Your message was sent. We answer to the email address you typed.
            </p>
            <button type="button" className="btn" onClick={() => setState("ready")}>Send another message</button>
          </>
        ) : (
          <form onSubmit={send}>
            <p>Your message goes to Raijuna, who makes {site}. We answer by email.</p>
            <fieldset>
              <legend>What is it about?</legend>
              {subjects.map((subject) => (
                <label key={subject}><input type="radio" name="subject" value={subject} required /> {subject}</label>
              ))}
            </fieldset>
            <label>
              Your email
              <input name="email" type="email" autoComplete="email" maxLength={254} placeholder="name@example.com" required />
            </label>
            <label>
              Your message
              <textarea name="message" rows={5} maxLength={5000} required />
            </label>
            {/* People never see this field; programs that fill every field do. */}
            <div hidden><label>Leave this empty<input name="trap" tabIndex={-1} autoComplete="off" /></label></div>
            {error && <p className="contact-error" role="alert">{error}</p>}
            <button type="submit" className="btn" disabled={state === "sending"}>
              {state === "sending" ? "Sending…" : "Send message"}
            </button>
          </form>
        )}
        <p className="contact-foot">
          We use your address only to answer you. <a href="/privacy#messages" onClick={close}>Privacy</a>
          <br />
          Rather write an email? <a href={`mailto:${contact}`}>{contact}</a>
        </p>
      </div>
    </dialog>
  );
}
