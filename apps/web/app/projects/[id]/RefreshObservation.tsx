"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

export function RefreshObservation() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" className="proof-link" disabled={pending}
      onClick={() => start(() => router.refresh())}>
      {pending ? "Refreshing…" : "Refresh observation"}
    </button>
  );
}
