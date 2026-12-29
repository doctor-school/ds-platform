import type { ReactNode } from "react";

/** The canvas's dashed empty block («школа готовится», empty events / reviews). */
export function EmptyBlock({ children }: { children: ReactNode }) {
  return (
    <div className="border-2 border-dashed border-hairline p-6 text-center sm:p-9">
      {children}
    </div>
  );
}
