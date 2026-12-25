"use client";

import { GooeyToaster, gooeyToast } from "goey-toast";
import "goey-toast/styles.css";
import { errorText } from "@/lib/client";

/** goey-toast, themed to OrByte. Mounted once in the root layout. */
export function Toaster() {
  return (
    <GooeyToaster
      position="bottom-right"
      theme="light"
      sound={false}
      showTimestamp={false}
      closeButton="top-right"
      duration={5000}
      preset="smooth"
    />
  );
}

/** One wording for action feedback across the app. */
export const notify = {
  ok: (title: string, description?: string) => gooeyToast.success(title, { description }),
  info: (title: string, description?: string) => gooeyToast.info(title, { description }),
  warn: (title: string, description?: string) => gooeyToast.warning(title, { description }),
  /** A result sentence: the first sentence is the title, the rest the detail. */
  done: (message: string) => {
    const [, title, rest] = message.match(/^(.+?)\.(?:\s+(.*))?$/s) ?? [, message, ""];
    return gooeyToast.success(title, { description: rest || undefined });
  },
  fail: (err: unknown, title = "That did not go through") => gooeyToast.error(title, { description: errorText(err), duration: 8000 }),
};
