import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/** "Auth Policies" -> "auth-policies" */
export const tabSlug = (label: string) =>
  label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Keeps a page's selected tab in the URL as `?tab=<slug>`, so a tab can be
 * linked to, survives a refresh, and shows up in the breadcrumbs. The first
 * tab is the default and leaves the URL clean.
 */
export default function useTabParam(
  labels: readonly string[],
): [number, (index: number) => void] {
  const [params, setParams] = useSearchParams();
  const found = labels.findIndex((l) => tabSlug(l) === params.get("tab"));
  const index = found === -1 ? 0 : found;

  const setIndex = useCallback(
    (next: number) => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next <= 0) p.delete("tab");
          else p.set("tab", tabSlug(labels[next]));
          return p;
        },
        { replace: true },
      );
    },
    // labels are module-level constants in every caller
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setParams],
  );

  return [index, setIndex];
}
