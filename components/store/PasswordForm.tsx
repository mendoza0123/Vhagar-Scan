"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { Eye, EyeOff } from "lucide-react";

// Email + password sign-in for staff an admin set up in IMS → Admin → Users.
// The action is a server action on the login page (it calls signIn("credentials")).
export default function PasswordForm({ action }: { action: (fd: FormData) => Promise<void> }) {
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="space-y-3">
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-medium text-store-ink">Work email</span>
        <input name="email" type="email" required autoComplete="username" inputMode="email" spellCheck={false}
               placeholder="name@vhagar.co"
               className="h-12 w-full rounded-xl border border-store-line bg-store-panel px-4 text-[15px] text-store-ink outline-none transition placeholder:text-store-muted/60 focus:border-store-nomad/50 focus:ring-4 focus:ring-store-nomad/15" />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] font-medium text-store-ink">Password</span>
        <span className="relative block">
          <input name="password" type={show ? "text" : "password"} required autoComplete="current-password" maxLength={200}
                 className="h-12 w-full rounded-xl border border-store-line bg-store-panel pl-4 pr-12 text-[15px] text-store-ink outline-none transition focus:border-store-nomad/50 focus:ring-4 focus:ring-store-nomad/15" />
          <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-store-muted transition hover:text-store-ink focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/15">
            {show ? <EyeOff className="h-[18px] w-[18px]" aria-hidden /> : <Eye className="h-[18px] w-[18px]" aria-hidden />}
          </button>
        </span>
      </label>
      <Submit />
    </form>
  );
}

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending}
            className="!mt-5 flex h-12 w-full items-center justify-center rounded-xl bg-store-nomad text-[15px] font-semibold text-white shadow-sm transition hover:bg-store-nomad-2 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-store-nomad/25 active:scale-[0.99] disabled:opacity-60">
      {pending ? "Signing in…" : "Sign in"}
    </button>
  );
}
