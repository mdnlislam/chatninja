import type { ReactNode } from 'react';

/**
 * A layout with no dashboard chrome.
 *
 * The widget preview must be a BLANK page — it is standing in for a customer's website, and
 * a sidebar and a nav bar inside the preview frame would be actively misleading about what
 * the visitor sees. A route group is how a page escapes `/app`'s shell without leaving the
 * authenticated part of the app.
 */
export default function PreviewLayout({ children }: { children: ReactNode }) {
  return children;
}
