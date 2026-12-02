import type { ReactNode } from "react";

/**
 * "Version history" on the settings pages, visibly secondary: a collapsed row under the editor,
 * not a full-size section competing with the settings themselves.
 */
export function VersionHistorySection({ children }: { children: ReactNode }) {
  return (
    <details className="group border-t border-dotted border-[#9A9A9A] pt-6">
      <summary className="cursor-pointer text-lg font-medium text-ink marker:text-soft">
        Version history
        <span className="ml-2 text-base font-normal text-soft">earlier saves · restore one as a new version</span>
      </summary>
      <div className="mt-5">{children}</div>
    </details>
  );
}
