import { useCallback, useState } from "react";

/**
 * What was last open, kept while it fades out: something that has closed is still drawn
 * until it has gone. `gone` lets it go.
 */
export function useLastOpen<T>(open: T | null): [T | null, () => void] {
  const [last, setLast] = useState(open);
  if (open !== null && open !== last) setLast(open);
  const gone = useCallback(() => {
    setLast(null);
  }, []);
  return [open ?? last, gone];
}
