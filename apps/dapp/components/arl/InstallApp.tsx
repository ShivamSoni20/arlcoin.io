"use client";

import { useEffect, useState } from "react";

// Chrome and Edge fire beforeinstallprompt when the app can be installed; the button then opens
// the browser's own install dialog. It stays hidden in other browsers and once installed.
interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function InstallApp() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    };
    const onInstalled = () => {
      setPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (prompt === null) return null;
  return (
    <button
      type="button"
      className="btn btn-glass btn-sm hidden sm:inline-flex"
      onClick={() => {
        void prompt.prompt();
        void prompt.userChoice.then(() => {
          setPrompt(null);
        });
      }}
    >
      Install app
    </button>
  );
}
