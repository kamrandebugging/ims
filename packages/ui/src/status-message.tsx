import type { ReactNode } from 'react';

/** Text that screen readers announce when it changes. Vyzor components join it from story 29. */
export function StatusMessage({ children }: { children: ReactNode }) {
  return <p role="status">{children}</p>;
}
