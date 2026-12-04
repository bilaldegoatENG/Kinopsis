import { useState } from "react";
import { toIsoDate } from "./format";

/**
 * Today's date as yyyy-mm-dd, read once when the component mounts. Keeps render pure (React
 * must not call impure functions such as `new Date()` while rendering); a page left open past
 * midnight picks up the new date on its next mount.
 */
export function useToday() {
  const [today] = useState(() => toIsoDate(new Date()));
  return today;
}
